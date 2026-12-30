/**
 * The runtime helpers of `mode: 'bigint'` on the JavaScript target (CE-715).
 *
 * Compiled code of the mode computes every integer as a JavaScript `bigint`.
 * The helpers below are added to the `_SYS` object of the JavaScript runtime
 * (`SYS_HELPERS` in `javascript-runtime.ts`), and only the code of the mode
 * calls them.
 *
 * Each helper takes and returns `bigint` values. A value that is not finite
 * (a "pole": `n!` at `n < 0`, a division by zero, `0^{-1}`) has no `bigint`
 * form, so the helper throws a `NonFiniteValue` that carries the `number`
 * the double mode gives for it: `Infinity` for the interpreter's `~oo`, and
 * `NaN` for its `NaN`. The compiled entry catches it and returns
 * that `number`. Every helper tests a zero divisor itself, so the native
 * `RangeError` of a `bigint` division by `0n` is never thrown.
 *
 * Two other cases throw a `RangeError`: a value that is not an integer,
 * where the interpreter gives a rational (`bexactDiv` with a remainder,
 * `bpow` of a negative exponent and a base other than `0` and `±1`), and a
 * result whose estimated size is above `MAX_EXACT_DIGITS` decimal digits,
 * the limit of the interpreter, which leaves such an expression unevaluated.
 *
 * The values at zero and at a pole are the table of §3.6 of
 * `docs/plans/2026-10-31-ce715-bigint-compile-mode.md`.
 */

import {
  estimatedBinomialDigits,
  estimatedFactorialDigits,
} from '../numerics/special-functions.js';
import {
  integerDigitCount,
  MAX_SHIFT_BITS,
  popCount,
  rotateBits,
  shiftBits,
} from '../numerics/bigint.js';
import {
  isCenteredSquareBigint,
  isOctahedralBigint,
  isSquareBigint,
  isTriangularBigint,
} from '../numerics/figurate-numbers.js';
import {
  ackermann,
  bellNumber,
  catalanNumber,
  digitsOf,
  digitSum,
  distinctPrimes,
  eulerianNumber,
  eulerPhi,
  factorization,
  isAbundant,
  isHappy,
  isPerfect,
  isPerfectPower,
  isSquareFree,
  lucasNumber,
  moebius,
  partitionCount,
  positiveDivisors,
  powerMod,
  primeAfter,
  sigma0,
  sigma1,
  stirlingSecondKind,
  subfactorial,
} from '../numerics/integer-functions.js';
import { jacobiSymbol } from '../numerics/factoring-arithmetic.js';
import { modularInverse } from '../numerics/numeric-bigint.js';
import { bigPrimeFactors, isPrimeBigint } from '../numerics/primes.js';
import { bigintSqrt, bitLength } from '../../big-decimal/utils.js';
import { numberToString } from '../numerics/strings.js';
import { MAX_MATRIX_POWER_EXPONENT } from '../numerics/value-scaled-caps.js';
import { TEXT_HELPERS } from './text-runtime.js';

/**
 * Thrown by a bigint helper at a pole. `value` is the `number` that the
 * compiled entry returns for it: `Infinity` or `NaN`. The compiled code of
 * the mode has no other way to give a value that is not finite: a `bigint`
 * cannot hold one, and the operators between the pole and the result must
 * not receive a `number`.
 */
export class NonFiniteValue extends Error {
  readonly value: number;
  constructor(value: number) {
    super(
      `The value is not finite (${String(value)}): it has no bigint representation`
    );
    this.name = 'NonFiniteValue';
    this.value = value;
  }
}

/**
 * The largest result, in decimal digits, that a guarded helper computes.
 * It is the limit of the interpreter (`MAX_EXACT_COMBINATORICS_DIGITS` in
 * `library/combinatorics.ts`, and `MAX_EXACT_POW_DIGITS` in
 * `boxed-expression/arithmetic-power.ts`): above it the interpreter leaves
 * the expression unevaluated, and the helper throws a `RangeError`.
 */
const MAX_EXACT_DIGITS = 1_000_000;

/** log10 of the golden ratio: `F(n)` has about `n · log10(φ)` digits. */
const LOG10_PHI = Math.log10((1 + Math.sqrt(5)) / 2);

/** The largest exponent of `bpow` for which a base of at most 19 decimal
 * digits (a 64-bit integer) is within `MAX_EXACT_DIGITS`. */
const MAX_EXPONENT_OF_64_BITS = BigInt(Math.floor(MAX_EXACT_DIGITS / 19));

function sizeLimitError(operation: string, digits: number): RangeError {
  return new RangeError(
    `${operation}: the result has about ${Number.isFinite(digits) ? Math.round(digits) : 'infinitely many'} decimal digits, more than the limit of ${MAX_EXACT_DIGITS} of the bigint mode`
  );
}

function abs(a: bigint): bigint {
  return a < 0n ? -a : a;
}

/** Throw the pole of a division of `a` by zero: `NaN` for `0/0`, and
 * `Infinity` for any other dividend. */
function divisionByZero(a: bigint): never {
  throw new NonFiniteValue(a === 0n ? NaN : Infinity);
}

// ---------------------------------------------------------------------------
// Divisions
// ---------------------------------------------------------------------------

/** `Floor(a / b)`. */
export function bfloorDiv(a: bigint, b: bigint): bigint {
  if (b === 0n) divisionByZero(a);
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
}

/** The absent value of a number (`If(c, n)` at a false `c`, `Max` of an
 *  empty list, a `Find` with no match): the interpreter's `NaN`, a pole. */
export function babsent(): never {
  throw new NonFiniteValue(NaN);
}

/** `a / b` where the code requires an integer: a quotient that is not an
 *  integer throws a `RangeError` (`(n^2 + n)/2` is computed as one quotient,
 *  so the check is on the whole value). */
export function bexactDiv(a: bigint, b: bigint): bigint {
  if (b === 0n) divisionByZero(a);
  if (a % b !== 0n)
    throw new RangeError(
      `The quotient ${String(a)}/${String(b)} is not an integer (the bigint mode)`
    );
  return a / b;
}

/** `Mod(a, b)`: the remainder with the sign of the divisor. */
export function bfloorMod(a: bigint, b: bigint): bigint {
  if (b === 0n) throw new NonFiniteValue(NaN);
  const r = a % b;
  return r !== 0n && r < 0n !== b < 0n ? r + b : r;
}

/**
 * `Remainder(a, b)`: `a − b·k`, where `k` is `a/b` rounded to the nearest
 * integer, a tie rounded toward `+∞`. This is the rule of the interpreter
 * (`exactRemainder` and `integerRemainder` in `library/arithmetic.ts`) and
 * of the double mode (`Math.round`): `Remainder(25, 15) = −5`,
 * `Remainder(5, 2) = −1`, `Remainder(−7, 3) = −1`, `Remainder(7, −3) = 1`.
 * `k = ⌊a/b + 1/2⌋ = ⌊(2a + b) / 2b⌋`.
 */
export function bremainder(a: bigint, b: bigint): bigint {
  if (b === 0n) throw new NonFiniteValue(NaN);
  return a - b * bfloorDiv(2n * a + b, 2n * b);
}

// ---------------------------------------------------------------------------
// Powers and roots
// ---------------------------------------------------------------------------

/**
 * `a^e` for `e ≥ 0`. `0^0` is `1n`. A base of absolute
 * value 1 or less has no size limit (`1^(10^7)` is `1n`). A negative
 * exponent is accepted for a base `±1` only; for a base `0` it is a pole
 * carrying `Infinity`, and for any other base the value is not an integer,
 * which throws a `RangeError`.
 */
export function bpow(a: bigint, e: bigint): bigint {
  if (e === 0n) return 1n;
  if (a === 0n) {
    if (e < 0n) throw new NonFiniteValue(Infinity);
    return 0n;
  }
  if (a === 1n) return 1n;
  if (a === -1n) return e % 2n === 0n ? 1n : -1n;
  if (e < 0n)
    throw new RangeError(
      `The power ${String(a)}^${String(e)} is not an integer`
    );
  // The estimate is the estimate of the interpreter (`integerDigitCount` in
  // `numerics/bigint.ts`, which `boxed-expression/arithmetic-power.ts`
  // uses): the count of decimal digits of `|a|` times `e`. It is larger
  // than the true size of `a^e`, and the helper must throw for each power
  // that the interpreter leaves unevaluated: `9^1000001` has 954,244
  // digits, but the estimate is 1,000,001. An estimate of `Infinity` or
  // `NaN` also throws.
  //
  // The count of digits converts `a` to decimal text, which costs more than
  // the power of a small exponent. Two bounds of the count give the same
  // decision without the text: a 64-bit `a` has at most 19 digits, and an
  // `a` of `b` bits at most `⌊b · log10(2)⌋ + 1` (one more is added for the
  // rounding of the product). The text is made only where a bound does not
  // decide.
  if (!(e <= MAX_EXPONENT_OF_64_BITS && BigInt.asIntN(64, a) === a)) {
    const exponent = Number(e);
    const bound = Math.floor(bitLength(a) * Math.LOG10E * Math.LN2) + 2;
    if (!(bound * exponent <= MAX_EXACT_DIGITS)) {
      const digits = integerDigitCount(a) * exponent;
      if (!(digits <= MAX_EXACT_DIGITS))
        throw sizeLimitError(`Power(${String(a)}, ${String(e)})`, digits);
    }
  }
  return a === 2n ? 1n << e : a ** e;
}

// ---------------------------------------------------------------------------
// Bit shifts
// ---------------------------------------------------------------------------

/**
 * `BitShiftLeft(a, k)`: `⌊a · 2^k⌋`, a shift to the right for `k < 0`, as
 * the interpreter's (`shiftBits`). A result above `MAX_SHIFT_BITS` bits,
 * which the interpreter leaves unevaluated, throws a `RangeError`.
 */
export function bshiftLeft(a: bigint, k: bigint): bigint {
  return shift('BitShiftLeft', a, k, k);
}

/** `BitShiftRight(a, k)`: `BitShiftLeft(a, -k)`. */
export function bshiftRight(a: bigint, k: bigint): bigint {
  return shift('BitShiftRight', a, k, -k);
}

/**
 * `BitGet(a, k)`: the bit `k` of `a` in two's complement, `0n` or `1n`. A
 * negative `k`, an error of the interpreter, throws a `RangeError`.
 */
export function bbitGet(a: bigint, k: bigint): bigint {
  if (k < 0n)
    throw new RangeError(
      `BitGet(${String(a)}, ${String(k)}): the index of a bit must not be negative`
    );
  return (a >> k) & 1n;
}

/**
 * `BitLength(a)`: the number of bits of `a`, 0 for `0n`; of a negative `a`,
 * the number of bits of `~a`, its two's complement without the sign bit.
 */
export function bbitLength(a: bigint): bigint {
  return BigInt(bitLength(a < 0n ? ~a : a));
}

/**
 * `BitCount(a)`: the number of 1 bits of `a`; of a negative `a`, the number
 * of 1 bits of `~a`, the bits of its two's complement that differ from the
 * sign bit.
 */
export function bbitCount(a: bigint): bigint {
  return BigInt(popCount(a));
}

/**
 * `BitRotateLeft(a, k, width)`: the `width` bits of `a` modulo `2^width`
 * rotated `k` places to the left, as the interpreter's (`rotateBits`). A
 * `width` that is not positive, an error of the interpreter, and a `width`
 * above `MAX_SHIFT_BITS`, which the interpreter leaves unevaluated, throw a
 * `RangeError`.
 */
export function brotateLeft(a: bigint, k: bigint, width: bigint): bigint {
  return rotate('BitRotateLeft', a, k, width, k);
}

/** `BitRotateRight(a, k, width)`: `BitRotateLeft(a, -k, width)`. */
export function brotateRight(a: bigint, k: bigint, width: bigint): bigint {
  return rotate('BitRotateRight', a, k, width, -k);
}

/** `rotateBits(a, left, width)`; the errors name the operator `name` and
 *  its operands `a`, `k` and `width`. */
function rotate(
  name: string,
  a: bigint,
  k: bigint,
  width: bigint,
  left: bigint
): bigint {
  const call = `${name}(${String(a)}, ${String(k)}, ${String(width)})`;
  if (width <= 0n)
    throw new RangeError(`${call}: the width must be a positive integer`);
  const result = rotateBits(a, left, width);
  if (result === undefined)
    throw new RangeError(
      `${call}: the width is more than the limit of ${MAX_SHIFT_BITS} bits of the bigint mode`
    );
  return result;
}

/** `⌊a · 2^left⌋`; the error past the size limit names the operator
 *  `name` and its operands `a` and `k`. */
function shift(name: string, a: bigint, k: bigint, left: bigint): bigint {
  const result = shiftBits(a, left);
  if (result === undefined)
    throw sizeLimitError(
      `${name}(${String(a)}, ${String(k)})`,
      (bitLength(a) + Number(left)) * Math.log10(2)
    );
  return result;
}

// ---------------------------------------------------------------------------
// Sign, extrema, divisors
// ---------------------------------------------------------------------------

export function babs(a: bigint): bigint {
  return abs(a);
}

export function bsign(a: bigint): bigint {
  return a > 0n ? 1n : a < 0n ? -1n : 0n;
}

// The code of the mode calls `bmin`, `bmax`, `bgcd` and `blcm` with two
// operands (`Min(a, b, c)` is two calls), in the body of a loop: they take
// no rest parameter, which would make an array at each call.

export function bmin(a: bigint, b: bigint): bigint {
  return b < a ? b : a;
}

export function bmax(a: bigint, b: bigint): bigint {
  return b > a ? b : a;
}

/** The greatest common divisor of the operands, non-negative:
 * `GCD(0, 0) = 0`, `GCD(0, 5) = 5`, `GCD(−4, 6) = 2`. */
export function bgcd(a: bigint, b: bigint): bigint {
  a = abs(a);
  b = abs(b);
  while (b !== 0n) {
    const r = a % b;
    a = b;
    b = r;
  }
  return a;
}

/** The least common multiple of the operands, non-negative:
 * `LCM(0, 5) = 0`, `LCM(−4, 6) = 12`. */
export function blcm(a: bigint, b: bigint): bigint {
  if (a === 0n || b === 0n) return 0n;
  return (abs(a) / bgcd(a, b)) * abs(b);
}

// ---------------------------------------------------------------------------
// Combinatorics
// ---------------------------------------------------------------------------

/** The product `lo · (lo + step) · … ` of the terms up to `hi`, split in
 * halves so that the operands of each multiplication have about the same
 * size, which is much faster than a product from left to right. */
function product(lo: bigint, hi: bigint, step: bigint): bigint {
  if (lo > hi) return 1n;
  const count = (hi - lo) / step + 1n;
  if (count <= 8n) {
    let r = 1n;
    for (let x = lo; x <= hi; x += step) r *= x;
    return r;
  }
  const mid = lo + (count / 2n) * step;
  return product(lo, mid - step, step) * product(mid, hi, step);
}

/** `0!` to `25!`, which `bfactorial` reads with no product (the factorial
 * of a digit, `Sum(Map(Factorial, IntegerDigits(n)))`, is the common
 * call). */
const FACTORIALS: readonly bigint[] = (() => {
  const table = [1n];
  for (let k = 1n; k <= 25n; k++) table.push(table[table.length - 1] * k);
  return table;
})();

/** `n!`. A negative `n` is a pole carrying `Infinity` (the interpreter
 * gives `~oo`). */
export function bfactorial(n: bigint): bigint {
  if (n < 0n) throw new NonFiniteValue(Infinity);
  if (n < 26n) return FACTORIALS[Number(n)];
  const digits = estimatedFactorialDigits(Number(n));
  if (!(digits <= MAX_EXACT_DIGITS))
    throw sizeLimitError(`Factorial(${String(n)})`, digits);
  return product(2n, n, 1n);
}

/**
 * `Binomial(n, k)`, extended to negative operands as the interpreter
 * extends it (`binomialBigint` in `library/combinatorics.ts`):
 * - `k < 0` gives `0`, except when `n` is a negative integer with `n ≥ k`,
 *   where the poles of `Γ` cancel: `(−1)^(n−k) · Binomial(−k−1, −n−1)`;
 * - `n < 0 ≤ k` gives `(−1)^k · Binomial(k − n − 1, k)`;
 * - `k > n ≥ 0` gives `0`.
 * For example `Binomial(−1, 2) = 1`, `Binomial(5, −1) = 0`,
 * `Binomial(5, 7) = 0`, `Binomial(−3, −5) = 6`.
 */
export function bbinomial(n: bigint, k: bigint): bigint {
  if (k < 0n) {
    if (n >= 0n || n < k) return 0n;
    const sign = (n - k) % 2n === 0n ? 1n : -1n;
    return sign * bbinomial(-k - 1n, -n - 1n);
  }
  if (n < 0n) {
    const sign = k % 2n === 0n ? 1n : -1n;
    return sign * bbinomial(k - n - 1n, k);
  }
  if (k > n) return 0n;
  const kk = k < n - k ? k : n - k;
  if (kk === 0n) return 1n;
  const digits = estimatedBinomialDigits(n, kk);
  if (!(digits <= MAX_EXACT_DIGITS))
    throw sizeLimitError(`Binomial(${String(n)}, ${String(k)})`, digits);
  let result = 1n;
  for (let i = 1n; i <= kk; i++) result = (result * (n - kk + i)) / i;
  return result;
}

/** The Fibonacci number `F(n)`, extended to a negative `n` by
 * `F(−n) = (−1)^(n+1) · F(n)` (`F(−3) = 2`), as the interpreter extends
 * it. Computed by the doubling formulas `F(2m) = F(m)·(2F(m+1) − F(m))` and
 * `F(2m+1) = F(m)² + F(m+1)²`. */
export function bfibonacci(n: bigint): bigint {
  const m = abs(n);
  const digits = Number(m) * LOG10_PHI;
  if (!(digits <= MAX_EXACT_DIGITS))
    throw sizeLimitError(`Fibonacci(${String(n)})`, digits);
  let a = 0n; // F(j)
  let b = 1n; // F(j + 1)
  for (const bit of m.toString(2)) {
    const c = a * (2n * b - a);
    const d = a * a + b * b;
    if (bit === '1') {
      a = d;
      b = c + d;
    } else {
      a = c;
      b = d;
    }
  }
  if (n < 0n && m % 2n === 0n) return -a;
  return a;
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

/**
 * The 0-based position of the 1-based index `i` in a list of `length`
 * elements: a positive index counts from the start, a negative one from the
 * end. An index `0`, an index beyond `±length` and any index of an empty
 * list have no element: a pole carrying `NaN`, the value that the double
 * mode gives for the absence marker of the interpreter.
 */
export function bindex(i: bigint, length: number): number {
  // The nearest double of `i`: exact up to 2^53 in absolute value, and
  // beyond that at least 2^53, which is more than any length. It is 0 for
  // `0n` only. The length is not converted to a `bigint` at each read.
  const k = Number(i);
  if (k === 0 || k > length || k < -length) throw new NonFiniteValue(NaN);
  return k > 0 ? k - 1 : length + k;
}

/** `At(list, i)`, `First(list)` (`i = 1`), `Last(list)` (`i = −1`). */
export function bat(list: ReadonlyArray<unknown>, i: bigint): unknown {
  return list[bindex(i, list.length)];
}

/** The position from 0 of the index `i` (from 1, from the end when
 * negative) of a list of `n` elements, for a read or a write: `wix` of
 * the double mode.
 * An index that is 0 or out of range throws, where the interpreter leaves
 * the form unevaluated. */
export function bwix(n: bigint, i: bigint): bigint {
  const k = i > 0n ? i - 1n : n + i;
  if (i !== 0n && k >= 0n && k < n) return k;
  throw new Error(`out-of-range: the index ${i} of a list of ${n} elements`);
}

/** The value of the key `k` of the dictionary `d` (an object of its
 *  keys), of integer values: a key that `d` does not own has no value, the
 *  interpreter's `NaN`, a pole. `lookup.integer` of the double mode
 *  (`_lookup` of `print-js.ts`) gives NaN there. */
export function blookup(
  d: Readonly<Record<string, bigint>>,
  k: unknown
): bigint {
  if (typeof k === 'string' && Object.hasOwn(d, k)) return d[k];
  throw new NonFiniteValue(NaN);
}

/** `Sort(list)` of integers: a sorted copy, ascending. */
export function bsort(list: ReadonlyArray<bigint>): bigint[] {
  return [...list].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** `Ordering(list)` of integers: the indices from 1 of the elements in
 *  ascending order, stable (`_ordering` of `print-js.ts`). */
export function bordering(list: ReadonlyArray<bigint>): bigint[] {
  return Array.from(list, (_, i) => i)
    .sort((i, j) => (list[i] < list[j] ? -1 : list[i] > list[j] ? 1 : 0))
    .map((i) => BigInt(i + 1));
}

/** The element count of the range `lo..hi` by `step`: `0` for a zero step
 * or a step whose sign does not agree with the direction from `lo` to `hi`.
 * The `bigint` form of `rangeCount` (`numerics/range-count.ts`), which is
 * exact at any size. */
export function brangeCount(lo: bigint, hi: bigint, step: bigint): bigint {
  if (step === 0n) return 0n;
  const q = bfloorDiv(hi - lo, step);
  return q < 0n ? 0n : q + 1n;
}

// ---------------------------------------------------------------------------
// Matrices
// ---------------------------------------------------------------------------

/**
 * `Determinant` of the square matrix of the order `order` whose entries,
 * row by row, are `cells`: the fraction-free elimination of Bareiss, in
 * which each division is exact, so that every intermediate value is an
 * integer (a minor of the matrix). A zero pivot is exchanged with the first
 * row below it whose entry in that column is not zero, which changes the
 * sign; a column with no such entry makes the matrix singular, 0. The
 * order 0 gives 1, the empty product.
 */
export function bdet(cells: ReadonlyArray<bigint>, order: bigint): bigint {
  const n = Number(order);
  const a = Array.from({ length: n }, (_, i) => cells.slice(i * n, i * n + n));
  let sign = 1n;
  let previous = 1n;
  for (let k = 0; k < n - 1; k++) {
    if (a[k][k] === 0n) {
      let p = k + 1;
      while (p < n && a[p][k] === 0n) p++;
      if (p === n) return 0n;
      [a[k], a[p]] = [a[p], a[k]];
      sign = -sign;
    }
    const pivot = a[k][k];
    for (let i = k + 1; i < n; i++) {
      const row = a[i];
      for (let j = k + 1; j < n; j++)
        row[j] = (row[j] * pivot - row[k] * a[k][j]) / previous;
    }
    previous = pivot;
  }
  return n === 0 ? 1n : sign * a[n - 1][n - 1];
}

/** The product of the square matrices `a` and `b`, each entry the sum of
 *  the products in the order of the inner index. */
function squareProduct(
  a: ReadonlyArray<ReadonlyArray<bigint>>,
  b: ReadonlyArray<ReadonlyArray<bigint>>
): bigint[][] {
  const n = a.length;
  return a.map((row) =>
    Array.from({ length: n }, (_, j) => {
      let s = 0n;
      for (let k = 0; k < n; k++) s += row[k] * b[k][j];
      return s;
    })
  );
}

/**
 * `MatrixPower(m, p)` of the square matrix `m` by an integer `p ≥ 0`, as
 * the interpreter computes it: the identity for 0, else the power by
 * squaring, with exact products. A matrix that is not square throws a
 * `RangeError`, the interpreter's `expected-square-matrix`. An exponent past
 * `MAX_MATRIX_POWER_EXPONENT`, where the interpreter keeps the power
 * unevaluated, is the pole `NaN`. A negative exponent throws a `RangeError`:
 * the interpreter's value is the inverse of the power, whose entries are
 * rationals unless the determinant is `±1`, and the mode computes no
 * inverse. A power with an entry above `MAX_EXACT_DIGITS` decimal digits
 * (also one of the squares that the computation makes) throws a
 * `RangeError`.
 */
export function bmatrixPower(
  m: ReadonlyArray<ReadonlyArray<bigint>>,
  p: bigint
): bigint[][] {
  const n = m.length;
  const name = `MatrixPower(m, ${String(p)}) of a matrix of order ${n}`;
  if (m.some((row) => row.length !== n))
    throw new RangeError(
      `expected-square-matrix: a matrix of ${n} rows and ${m[0].length} columns`
    );
  const cap = BigInt(MAX_MATRIX_POWER_EXPONENT);
  if (p > cap || p < -cap) throw new NonFiniteValue(NaN);
  if (p < 0n)
    throw new RangeError(
      `${name}: a negative exponent gives the inverse of a power, which the bigint mode does not compute`
    );
  const checked = (x: bigint[][]): bigint[][] => {
    let bits = 0;
    for (const row of x)
      for (const c of row) bits = Math.max(bits, bitLength(c));
    const digits = bits * Math.LOG10E * Math.LN2;
    if (!(digits <= MAX_EXACT_DIGITS)) throw sizeLimitError(name, digits);
    return x;
  };
  let result: bigint[][] | undefined;
  let base: ReadonlyArray<ReadonlyArray<bigint>> = m;
  for (let e = p; e > 0n; e >>= 1n) {
    if ((e & 1n) === 1n)
      result =
        result === undefined
          ? base.map((row) => row.slice())
          : checked(squareProduct(result, base));
    if (e > 1n) base = checked(squareProduct(base, base));
  }
  return (
    result ??
    Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => (i === j ? 1n : 0n))
    )
  );
}

// ---------------------------------------------------------------------------
// Predicates
// ---------------------------------------------------------------------------

/** `IsComposite(n)`: an integer above 1 that is not prime. */
export function bisComposite(n: bigint): boolean {
  return n > 3n && !isPrimeBigint(n);
}

/** `Divides(a, b)`: `b` is a multiple of `a`; 0 divides only 0. */
export function bdivides(a: bigint, b: bigint): boolean {
  return a === 0n ? b === 0n : b % a === 0n;
}

/** `Congruent(a, b, m)`: `m` divides `a − b`. The interpreter leaves a
 *  modulus of 0 unevaluated; a boolean has no such value, so it is a pole. */
export function bcongruent(a: bigint, b: bigint, m: bigint): boolean {
  if (m === 0n) throw new NonFiniteValue(NaN);
  return (a - b) % m === 0n;
}

// ---------------------------------------------------------------------------
// Exact functions of an integer
// ---------------------------------------------------------------------------

/** `f` with the pole `NaN` where the interpreter leaves the call
 *  unevaluated: an operand out of the domain, or a result too large to
 *  compute. */
const defined =
  <A extends bigint[], T>(f: (...args: A) => T | undefined | null) =>
  (...args: A): T => {
    const value = f(...args);
    if (value === undefined || value === null) throw new NonFiniteValue(NaN);
    return value;
  };

/** The functions of integers with an integer value, by the name of their
 *  operation. The mode calls them, and the double mode too, for operands in
 *  the safe integer range (`exactly()` of `javascript-runtime.ts`). */
export const INTEGER_FUNCTIONS = {
  integersqrt: defined((n: bigint) => (n < 0n ? undefined : bigintSqrt(n))),
  totient: (n: bigint): bigint => (n === 0n ? 0n : eulerPhi(abs(n))),
  moebiusmu: defined((n: bigint) => {
    const mu = moebius(n);
    return mu === undefined ? undefined : BigInt(mu);
  }),
  // `bigPrimeFactors(1n)` gives 1 as its own factor.
  primenu: defined((n: bigint) =>
    n === 0n ? undefined : BigInt(distinctPrimes(n).length)
  ),
  primeomega: defined((n: bigint) => {
    const m = abs(n);
    if (m <= 1n) return m === 0n ? undefined : 0n;
    let count = 0;
    for (const e of bigPrimeFactors(m).values()) count += e;
    return BigInt(count);
  }),
  sigma0: defined((n: bigint) => (n === 0n ? undefined : sigma0(abs(n)))),
  sigma1: defined((n: bigint) => (n === 0n ? undefined : sigma1(abs(n)))),
  nextprime: (n: bigint): bigint => nextPrime(n, 1n),
  nextprimek: (n: bigint, k: bigint): bigint => nextPrime(n, k),
  ackermann: defined(ackermann),
  lucas: defined((n: bigint) => lucasNumber(n)),
  catalan: defined((n: bigint) => catalanNumber(n)),
  subfactorial: defined((n: bigint) => subfactorial(n)),
  bell: defined((n: bigint) => bellNumber(n)),
  npartition: defined((n: bigint) => partitionCount(n)),
  stirling: defined((n: bigint, m: bigint) => stirlingSecondKind(n, m)),
  eulerian: defined((n: bigint, m: bigint) => eulerianNumber(n, m)),
  jacobi: defined((a: bigint, n: bigint) =>
    n <= 0n || n % 2n === 0n ? undefined : BigInt(jacobiSymbol(a, n))
  ),
  digitsum: defined((n: bigint, base: bigint) => digitSum(n, base)),
  digitsum10: defined((n: bigint) => digitSum(n, 10n)),
  powermod: defined((a: bigint, b: bigint, m: bigint) => powerMod(a, b, m)),
  modularinverse: defined((a: bigint, m: bigint) =>
    m === 0n ? undefined : m * m === 1n ? 0n : modularInverse(a, m)
  ),
};

const nextPrime = defined((n: bigint, k: bigint) => primeAfter(n, k));

/** The tests of an integer of any size, by the name of their operation; an
 *  integer out of the domain (0 for `ishappy`) is `false`. Both modes call
 *  them, as they do `INTEGER_FUNCTIONS`. */
export const INTEGER_TESTS = {
  iscenteredsquare: (n: bigint): boolean => isCenteredSquareBigint(n),
  isoctahedral: (n: bigint): boolean => isOctahedralBigint(n),
  ishappy: (n: bigint): boolean => isHappy(n),
  isperfect: (n: bigint): boolean => isPerfect(n),
  isabundant: (n: bigint): boolean => isAbundant(n),
  isperfectpower: (n: bigint): boolean => isPerfectPower(n),
  issquarefree: (n: bigint): boolean => isSquareFree(n),
};

/** The lists of integers: the digits of `|n|`, its divisors, its prime
 *  factors, and the pairs of a prime factor and its exponent. */
export const INTEGER_LISTS = {
  digits: defined((n: bigint, base: bigint, length?: bigint) =>
    digitsOf(n, base, length)
  ),
  divisors: defined((n: bigint) => positiveDivisors(n)),
  primefactors: defined((n: bigint) =>
    n === 0n ? undefined : distinctPrimes(n)
  ),
  factors: (n: bigint): [bigint, bigint][] =>
    factorization(n).map(([p, e]) => [p, BigInt(e)]),
};

/** `FromDigits(digits, base)`, by Horner's rule. */
export function bfromDigits(digits: readonly bigint[], base: bigint): bigint {
  return digits.reduce((sum, d) => sum * base + d, 0n);
}

// ---------------------------------------------------------------------------
// Text: the integers that a text operator prints or reads
// ---------------------------------------------------------------------------

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

/** `String(n)` of an integer: the interpreter's text of it, which
 *  `numberToString()` of `numerics/strings.ts` writes from the form in which
 *  the engine holds the integer, a machine number in the safe range and a
 *  `bigint` beyond it (`ExactNumericValue`). So an integer beyond the safe
 *  range with more than five trailing zeros has an exponent: `10^30` is
 *  `"1e+30"`, `1000003·10^15` is `"1000003e+15"`, and `10^15` is
 *  `"1000000000000000"`. */
export function bstr(n: bigint): string {
  return numberToString(n >= -MAX_SAFE && n <= MAX_SAFE ? Number(n) : n);
}

/** The base of `IntegerString` and `NumberFrom`: an integer from 2 to 36,
 *  else the error value of the interpreter (a throw). */
function textBase(head: string, base: bigint): number {
  if (base < 2n || base > 36n)
    throw new RangeError(`\`${head}\`: a base from 2 to 36`);
  return Number(base);
}

/** `IntegerString(n, base)`: the digits of `n` in `base`, with its sign,
 *  every digit written (`toString()` of a `bigint`, as the interpreter). */
export function bintstr(n: bigint, base: bigint): string {
  return n.toString(textBase('IntegerString', base));
}

/** `IntegerString(n, base, length)`: the digits of `|n|`, padded on the left
 *  with zeros or cut to the last `length`, after the sign of a negative `n`.
 *  A length that is not from 0 to 1,000,000, for which the interpreter
 *  leaves the call unevaluated, throws. */
export function bintstrw(n: bigint, base: bigint, length: bigint): string {
  if (length < 0n || length > 1_000_000n)
    throw new RangeError('`IntegerString`: a length from 0 to 1,000,000');
  const digits = bintstr(abs(n), base);
  const k = Number(length);
  return (
    (n < 0n ? '-' : '') +
    (digits.length >= k
      ? digits.slice(digits.length - k)
      : digits.padStart(k, '0'))
  );
}

/**
 * `NumberFrom(s)` where the code needs an integer: the exact integer of an
 * integer numeral, as the interpreter reads it (`bigint()` of
 * `numerics/bigint.ts`): an optional sign and decimal digits, then an
 * optional exponent from 0 to 1,000,000 (`"12e3"` is 12000), with Unicode
 * White_Space around it. A numeral with a decimal point, a negative
 * exponent or a larger one, which the interpreter reads as a decimal of its
 * precision, throws a `RangeError` (no value, never another value); `oo`,
 * `+oo`, `-oo` are the pole `±Infinity`, and `NaN`, `Indeterminate` the pole
 * `NaN`. Other text, an error value of the interpreter, throws as
 * `tnumfrom` does.
 */
export function bnumfrom(s: string): bigint {
  const t = TEXT_HELPERS.trimText(s, undefined, true, true);
  if (t === 'NaN' || t === 'Indeterminate') throw new NonFiniteValue(NaN);
  if (t === 'oo' || t === '+oo') throw new NonFiniteValue(Infinity);
  if (t === '-oo') throw new NonFiniteValue(-Infinity);
  if (/^[+-]?[0-9]+$/.test(t)) return BigInt(t);
  const m = /^([+-]?[0-9]+)[eE]([+-]?[0-9]+)$/.exec(t);
  if (m) {
    const exponent = Number.parseInt(m[2], 10);
    if (exponent >= 0 && exponent <= 1_000_000)
      return BigInt(m[1] + '0'.repeat(exponent));
  }
  TEXT_HELPERS.tnumfrom(s);
  throw new RangeError(
    `\`NumberFrom\`: "${s}" is not an integer numeral (the bigint mode)`
  );
}

/** `NumberFrom(s, base)` of a base from 2 to 36: the exact integer of the
 *  numeral `s` of that base, with an optional sign, as the interpreter
 *  reads it. Other text and another base throw, as `tnumfromb` does. */
export function bnumfromb(s: string, base: bigint): bigint {
  const b = textBase('NumberFrom', base);
  const t = TEXT_HELPERS.trimText(s, undefined, true, true);
  TEXT_HELPERS.tnumfromb(s, b);
  const digits = /^[+-]/.test(t) ? t.slice(1) : t;
  let magnitude = 0n;
  for (const c of digits)
    magnitude = magnitude * base + BigInt(Number.parseInt(c, 36));
  return t.startsWith('-') ? -magnitude : magnitude;
}

/** The helpers of the mode, as they are added to `_SYS`. */
export const BIGINT_HELPERS = {
  NonFiniteValue,
  babsent,
  bfloorDiv,
  bexactDiv,
  bfloorMod,
  bremainder,
  bpow,
  bshiftLeft,
  bshiftRight,
  bbitGet,
  bbitLength,
  bbitCount,
  brotateLeft,
  brotateRight,
  babs,
  bsign,
  bmin,
  bmax,
  bgcd,
  blcm,
  bfactorial,
  bbinomial,
  bfibonacci,
  bisPrime: isPrimeBigint,
  bisComposite,
  bisSquare: isSquareBigint,
  bisTriangular: isTriangularBigint,
  bdivides,
  bcongruent,
  bint: INTEGER_FUNCTIONS,
  btest: INTEGER_TESTS,
  blist: INTEGER_LISTS,
  bfromDigits,
  bstr,
  bintstr,
  bintstrw,
  bnumfrom,
  bnumfromb,
  bat,
  blookup,
  bsort,
  bordering,
  bwix,
  brangeCount,
  bdet,
  bmatrixPower,
};

/**
 * Where each helper of `BIGINT_HELPERS` can throw, which gives the effect of
 * an operation of the mode that calls it (`bigintRows()` of `print-js.ts`):
 * - `false`: never below the engine's BigInt size limit (V8: about 2^30
 *   bits; past it every operation throws a `RangeError`), and it ends in a
 *   time polynomial in the size of its operands;
 * - a number `k`: only where its operand `k` (from 0) is `0n`, the pole of a
 *   division by zero;
 * - `true`: at a pole, past the size limit, for a value that is not an
 *   integer, or for an index out of range; and the functions of `bint`,
 *   `btest` and `blist`, which can also run for a very long time (a factorization).
 */
export const HELPER_FAILURES: Readonly<
  Record<
    Exclude<keyof typeof BIGINT_HELPERS, 'NonFiniteValue'>,
    boolean | number
  >
> = {
  bfloorDiv: 1,
  bexactDiv: true,
  babsent: true,
  bfloorMod: 1,
  bremainder: 1,
  bpow: true,
  bshiftLeft: true,
  bshiftRight: true,
  bbitGet: true,
  bbitLength: false,
  bbitCount: false,
  brotateLeft: true,
  brotateRight: true,
  babs: false,
  bsign: false,
  bmin: false,
  bmax: false,
  bgcd: false,
  blcm: false,
  bfactorial: true,
  bbinomial: true,
  bfibonacci: true,
  bisPrime: false,
  bisComposite: false,
  bisSquare: false,
  bisTriangular: false,
  bdivides: false,
  bcongruent: 2,
  bint: true,
  btest: true,
  blist: true,
  bfromDigits: false,
  bstr: false,
  bintstr: true,
  bintstrw: true,
  bnumfrom: true,
  bnumfromb: true,
  bat: true,
  blookup: true,
  bsort: false,
  bordering: false,
  bwix: true,
  brangeCount: false,
  bdet: false,
  bmatrixPower: true,
};
