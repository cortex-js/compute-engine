/**
 * The exact functions of an integer, on `bigint` values: the divisors and the
 * prime factors, the digits, and the numbers of a recurrence (Lucas, Catalan,
 * Bell, ...). The interpreter (`library/number-theory.ts`,
 * `library/combinatorics.ts`) and the runtime of compiled JavaScript
 * (`compilation/bigint-runtime.ts`) call them.
 *
 * A function gives `undefined` where the interpreter leaves the call
 * unevaluated: an operand out of the domain, or a result too large to
 * compute. A loop whose length depends on the value of an operand reads
 * `deadline`, and has a limit of its own when there is none.
 */

import {
  CancellationError,
  checkDeadline,
  type DeadlineFrame,
} from '../../common/interruptible.js';
import { bitLength } from '../../big-decimal/utils.js';
import { extGcd } from './numeric-bigint.js';
import { bigPrimeFactors, isPrimeBigint, modPow } from './primes.js';
import { estimatedFactorialDigits } from './special-functions.js';

type Deadline = number | DeadlineFrame | undefined;

/**
 * Iteration budget for the number-theory loops whose length scales with the
 * *value* of their operand rather than its size (`PrimePi`, which has no
 * closed form to fall back on, and `PrimitiveRoot`'s search loop, bounded by
 * the smallest primitive root — small in practice but unbounded worst-case;
 * the divisor/totient functions are computed from the prime factorization
 * instead, in ~O(√n)).
 *
 * Without it such a loop is bounded only by the evaluation deadline, so a
 * call made with no deadline armed runs unbounded. This is deliberately a
 * dedicated constant and NOT `engine.iterationLimit`: that cap defaults to
 * 1024 and governs collection/iterator length, a different budget entirely
 * (mirrors the dedicated-epsilon convention in `GCD`/`LCM` on reals).
 *
 * 10⁷ keeps `PrimePi(10⁷)` (~1s) working while bounding the no-deadline case.
 */
export const MAX_VALUE_SCALED_ITERATIONS = 1e7;

/**
 * The step backstop of a loop whose length scales with an operand VALUE.
 * Call it once per iteration with the running step count: every 1024 steps
 * it polls the deadline, and past `MAX_VALUE_SCALED_ITERATIONS` it throws
 * `iteration-limit-exceeded` — the same answer `NextPrime` and `PrimePi`
 * give inline. Without it such a loop is bounded only by the deadline, and a
 * call made with no deadline armed (the compile-time constant fold, a plain
 * `evaluate()`) runs unbounded.
 */
export function valueScaledStep(
  head: string,
  steps: number,
  deadline: number | DeadlineFrame | undefined
): void {
  if ((steps & 0x3ff) !== 0) return;
  checkDeadline(deadline);
  if (steps > MAX_VALUE_SCALED_ITERATIONS)
    throw new CancellationError({
      message: `${head}: exceeded ${MAX_VALUE_SCALED_ITERATIONS} iterations`,
      cause: 'iteration-limit-exceeded',
    });
}

/**
 * Above this much estimated work — recurrence states times result digits —
 * an exact recurrence value (`Eulerian`, `Stirling`, `StirlingS1`,
 * `NPartition`, `BernoulliB`) stays symbolic. Each state is one big-integer
 * operation on a value of up to the result's size, so the product is the
 * running time; a step cap alone is not enough, because the work per step
 * grows with the operands (`Stirling(4000, 2000)` is a few million steps on
 * integers of ten thousand digits). Measured: `BernoulliB(800)` is 6·10⁸
 * digit-steps in 0.28 s and `Stirling(1000, 500)` is 7·10⁸ in 0.04 s, so
 * 10⁹ digit-steps is under a second. A dedicated per-file constant, as for
 * `MAX_VALUE_SCALED_ITERATIONS`.
 */
const MAX_EXACT_RECURRENCE_WORK = 1e9;

/** An upper bound on the decimal digits of `n!` (Stirling's formula). */
export function log10Factorial(n: number): number {
  if (n < 2) return 1;
  return n * Math.log10(n / Math.E) + 0.5 * Math.log10(2 * Math.PI * n) + 1;
}

/** Does a recurrence over `states` states, each on an integer of at most
 * `digits` decimal digits, exceed `MAX_EXACT_RECURRENCE_WORK`? A non-finite
 * count — an operand too large for a `number` — is too large. */
export function exactRecurrenceTooLarge(
  states: number,
  digits: number
): boolean {
  if (!Number.isFinite(states) || !Number.isFinite(digits)) return true;
  return states * Math.max(digits, 1) > MAX_EXACT_RECURRENCE_WORK;
}

/**
 * The number of states a one-row-at-a-time walk over a triangle visits: row
 * `r` has `min(r, m)` cells, so the total over `n` rows is the full
 * triangle up to row `m` plus a band of width `m` below it.
 */
export function triangleWalkStates(n: number, m: number): number {
  if (m >= n) return (n * (n + 1)) / 2;
  return (m * (m + 1)) / 2 + (n - m) * m;
}

/**
 * Above this many decimal digits, an exact sequence value (`LucasL`,
 * `CatalanNumber`, `BellNumber`, `Subfactorial`) is impractical to
 * materialize — the loop's bigint operands grow with every iteration, so a
 * STEP cap cannot bound the work. Stay symbolic above it instead. The same
 * value as `MAX_EXACT_COMBINATORICS_DIGITS` of `library/combinatorics.ts`.
 */
export const MAX_EXACT_RESULT_DIGITS = 1_000_000;

/** log10(φ): L(n), like F(n), has ≈ n·log10(φ) decimal digits. */
const LOG10_GOLDEN_RATIO = Math.log10((1 + Math.sqrt(5)) / 2);

/** log10(4): the Catalan number C(n) ~ 4^n/n^{3/2} has ≈ n·log10(4) digits. */
const LOG10_4 = Math.log10(4);

/**
 * Above this many digits (in the target base), materializing or iterating an
 * integer's digit representation (`IntegerDigits`, `DigitCount`, `DigitSum`)
 * is impractical — stay symbolic instead (mirrors `MAX_EXACT_POW_DIGITS` in
 * `boxed-expression/arithmetic-power.ts` and
 * `MAX_EXACT_COMBINATORICS_DIGITS` in `library/combinatorics.ts`). See
 * WP-2.18 / P0-19 residual: `DigitSum(2^1000000)` (a real 301,030-digit
 * bigint, itself under the exact-power guard) used to hang because the
 * naive repeated mod/divide loop is O(digits²) — quadratic enough to turn
 * that into a 30s+ hang.
 */
export const MAX_DIGIT_ITERATION_DIGITS = 1_000_000;

/**
 * Is the divisor scan of `m` (O(√m) steps, `divisorsAscending`) within
 * `MAX_VALUE_SCALED_ITERATIONS`? Decided from the cheap bit length: √m fits
 * the budget when m has at most twice the budget's bits (10⁷ ≈ 2²³·², so
 * m < 2⁴⁸ passes and m ≥ 2⁵² does not; the band between is admitted, which
 * costs at most 2⁶ times the budget in the worst case before the backstop).
 */
export function withinDivisorScanBudget(m: bigint): boolean {
  return (
    approximateBitLength(m) <= 2 * Math.log2(MAX_VALUE_SCALED_ITERATIONS) + 4
  );
}

/**
 * Cheap (O(digits), not O(digits²)) approximate bit length of a bigint's
 * magnitude, via its hex string: each hex digit is a fixed-width
 * reinterpretation of the underlying binary limbs (no arithmetic, unlike
 * base-10 conversion), so this stays linear even for huge inputs.
 */
export function approximateBitLength(m: bigint): number {
  if (m === 0n) return 0;
  const h = (m < 0n ? -m : m).toString(16);
  return h.length * 4;
}

/**
 * Approximate digit count of `m`'s magnitude in the given `base`, derived
 * from the cheap bit-length estimate above. Used as a pre-check — before
 * materializing a digit array or summing digits — so a pathologically large
 * input stays symbolic rather than grinding through an O(digits) (or worse)
 * loop.
 */
export function approximateDigitCount(m: bigint, base: bigint): number {
  const bits = approximateBitLength(m);
  if (bits === 0) return 1;
  return Math.ceil((bits * Math.LN2) / Math.log(Number(base))) + 1;
}

/** Decimal value of a base-36 digit character ('0'-'9', 'a'-'z'). */
function charToDigit(code: number): bigint {
  return BigInt(code <= 57 ? code - 48 : code - 87);
}

/**
 * Decompose `|m|` into digits in the given `base`, least-significant first.
 *
 * For base 2..36 this delegates to bigint's native `toString(base)` — a
 * linear-time, digit-by-digit reinterpretation of the binary representation
 * — instead of the naive repeated-mod-and-divide loop, which is O(digits²):
 * quadratic enough to turn a several-hundred-thousand-digit input into a
 * many-second hang (WP-2.18). For base > 36 (not supported by `toString`),
 * falls back to the mod/divide loop, guarded by `checkDeadline`.
 */
export function bigintDigitsLSB(
  m: bigint,
  base: bigint,
  deadline: number | undefined
): bigint[] {
  if (m === 0n) return [0n];
  if (base <= 36n) {
    const s = m.toString(Number(base));
    const digits = new Array<bigint>(s.length);
    for (let i = 0; i < s.length; i++) {
      if ((i & 0xffff) === 0) checkDeadline(deadline);
      digits[s.length - 1 - i] = charToDigit(s.charCodeAt(i));
    }
    return digits;
  }
  const digits: bigint[] = [];
  let x = m;
  // Unlike the base<=36 loop above, each step here is a bigint mod/div
  // against an arbitrary (possibly itself huge) `base` — its cost is not a
  // fixed small constant, so check the deadline every iteration rather than
  // amortizing over a stride.
  while (x > 0n) {
    checkDeadline(deadline);
    digits.push(x % base);
    x /= base;
  }
  return digits;
}

/**
 * Sum of the digits of `|m|` in the given base, in a single O(digits) pass
 * (via native `toString(base)` for base 2..36, else a `checkDeadline`-
 * guarded mod/divide loop for larger bases) — see `bigintDigitsLSB` for the
 * same base-36 cutoff rationale. Avoids materializing an intermediate digit
 * array since `DigitSum` only needs the running total.
 */
export function bigintDigitSum(
  m: bigint,
  base: bigint,
  deadline: number | undefined
): bigint {
  if (m === 0n) return 0n;
  if (base <= 36n) {
    const s = m.toString(Number(base));
    let sum = 0n;
    for (let i = 0; i < s.length; i++) {
      if ((i & 0xffff) === 0) checkDeadline(deadline);
      sum += charToDigit(s.charCodeAt(i));
    }
    return sum;
  }
  let sum = 0n;
  let x = m;
  // Same rationale as bigintDigitsLSB's fallback loop: check every
  // iteration since `base` (and thus the per-step cost) is unbounded here.
  while (x > 0n) {
    checkDeadline(deadline);
    sum += x % base;
    x /= base;
  }
  return sum;
}

/**
 * The sorted ascending list of positive divisors of `m ≥ 1`. Divisor pairs
 * `(i, m/i)` are collected by trial division up to √m: the small divisors come
 * out ascending and the large ones descending, so reversing the latter yields
 * a single ascending list. An `m` in the safe-integer range is divided as a
 * `number` (exact there, and about ten times faster than `bigint`
 * operations); each divisor is converted once.
 */
function divisorsAscending(
  m: bigint,
  deadline: number | DeadlineFrame | undefined
): bigint[] {
  const small: bigint[] = [];
  const large: bigint[] = [];
  let steps = 0;
  if (m <= BigInt(Number.MAX_SAFE_INTEGER)) {
    const x = Number(m);
    for (let i = 1; i * i <= x; i++) {
      valueScaledStep('Divisors', ++steps, deadline);
      if (x % i === 0) {
        small.push(BigInt(i));
        const j = x / i;
        if (j !== i) large.push(BigInt(j));
      }
    }
    large.reverse();
    return [...small, ...large];
  }
  // O(√m) in the operand VALUE: bounded by the step budget, not only by the
  // deadline, so a call with no deadline armed cannot run unbounded.
  for (let i = 1n; i * i <= m; i++) {
    valueScaledStep('Divisors', ++steps, deadline);
    if (m % i === 0n) {
      small.push(i);
      const j = m / i;
      if (j !== i) large.push(j);
    }
  }
  large.reverse();
  return [...small, ...large];
}

/**
 * Sorted divisors of `m ≥ 1` from its prime factorization: cost is the
 * divisor count, not `√m`. The count, ∏ (eᵢ+1), is known before anything is
 * built; past `MAX_VALUE_SCALED_ITERATIONS` the result is `undefined` (the
 * call stays unevaluated) rather than a list of millions of bigints that
 * the step backstop would reject only once it is built.
 */
function divisorsFromFactorization(
  factors: Map<bigint, number>,
  deadline: number | DeadlineFrame | undefined
): bigint[] | undefined {
  let count = 1;
  for (const e of factors.values()) {
    count *= e + 1;
    if (count > MAX_VALUE_SCALED_ITERATIONS) return undefined;
  }
  let divisors = [1n];
  let steps = 0;
  for (const [p, e] of factors) {
    const next: bigint[] = [];
    let power = 1n;
    for (let i = 0; i <= e; i++) {
      for (const d of divisors) {
        valueScaledStep('Divisors', ++steps, deadline);
        next.push(d * power);
      }
      power *= p;
    }
    divisors = next;
  }
  divisors.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return divisors;
}

/**
 * Number of positive divisors σ₀(n) = ∏ (aᵢ+1) over n = ∏ pᵢ^aᵢ (`n ≥ 1`).
 *
 * The `n <= 1n` guard is load-bearing: `bigPrimeFactors(1n)` reports `{1: 1}`
 * (its `n <= 3` fast path returns the operand as its own factor), which would
 * otherwise yield 2.
 */
export function sigma0(n: bigint, deadline?: number | DeadlineFrame): bigint {
  if (n <= 1n) return 1n;
  let result = 1n;
  for (const e of bigPrimeFactors(n, deadline).values())
    result *= BigInt(e + 1);
  return result;
}

/**
 * Sum of positive divisors σ₁(n) = ∏ (pᵢ^(aᵢ+1) − 1)/(pᵢ − 1) (`n ≥ 1`).
 * Each factor is the exact geometric sum 1 + p + … + p^a, so the division is
 * always exact. See `sigma0` for the `n <= 1n` guard.
 */
export function sigma1(n: bigint, deadline?: number | DeadlineFrame): bigint {
  if (n <= 1n) return 1n;
  let result = 1n;
  for (const [p, e] of bigPrimeFactors(n, deadline))
    result *= (p ** BigInt(e + 1) - 1n) / (p - 1n);
  return result;
}

/** Euler's totient φ(n) computed from the prime factorization (`n ≥ 1`). */
export function eulerPhi(n: bigint, deadline?: number | DeadlineFrame): bigint {
  if (n <= 1n) return 1n;
  let result = n;
  for (const p of bigPrimeFactors(n, deadline).keys())
    result = (result / p) * (p - 1n);
  return result;
}

/**
 * Rough estimate of the decimal digit count of the Bell number B(n), via the
 * leading terms of the de Bruijn asymptotic: ln B(n) ≈ n·ln(n) − n·ln(ln(n)) − n.
 */
function estimatedBellDigits(n: number): number {
  if (!Number.isFinite(n) || n < 0) return Infinity;
  if (n < 3) return 1;
  const lnN = Math.log(n);
  const lnB = n * lnN - n * Math.log(lnN) - n;
  return lnB > 0 ? lnB / Math.LN10 : 1;
}

const abs = (n: bigint): bigint => (n < 0n ? -n : n);

const ascending = (a: bigint, b: bigint): number =>
  a < b ? -1 : a > b ? 1 : 0;

/** The prime factors of `n`, each with its exponent, in ascending order,
 *  after `[-1, 1]` for a negative `n`. 0, 1 and −1 give the one pair
 *  `[n, 1]`, as in Mathematica. */
export function factorization(
  n: bigint,
  deadline?: Deadline
): [bigint, number][] {
  if (n >= -1n && n <= 1n) return [[n, 1]];
  const factors = [...bigPrimeFactors(abs(n), deadline)];
  factors.sort(([p], [q]) => ascending(p, q));
  return n < 0n ? [[-1n, 1], ...factors] : factors;
}

/** The distinct prime factors of `n ≠ 0`, in ascending order. */
export function distinctPrimes(n: bigint, deadline?: Deadline): bigint[] {
  return [...bigPrimeFactors(abs(n), deadline).keys()]
    .filter((p) => p !== 1n)
    .sort(ascending);
}

/** The positive divisors of `n`, in ascending order; `undefined` for 0,
 *  and past the budget of the factorization or of the count of divisors. */
export function positiveDivisors(
  n: bigint,
  deadline?: Deadline
): bigint[] | undefined {
  const m = abs(n);
  if (m === 0n) return undefined;
  // Within budget, the O(√n) scan is cheapest.
  if (withinDivisorScanBudget(m)) return divisorsAscending(m, deadline);
  try {
    return divisorsFromFactorization(bigPrimeFactors(m, deadline), deadline);
  } catch (e) {
    if (
      e instanceof CancellationError &&
      e.cause === 'iteration-limit-exceeded'
    )
      return undefined;
    throw e;
  }
}

/** The Möbius function: 0 for a multiple of a square, else 1 or −1 for an
 *  even or an odd number of prime factors; `undefined` for 0. */
export function moebius(n: bigint, deadline?: Deadline): number | undefined {
  const m = abs(n);
  if (m === 0n) return undefined;
  if (m === 1n) return 1;
  const factors = bigPrimeFactors(m, deadline);
  for (const e of factors.values()) if (e > 1) return 0;
  return factors.size % 2 === 0 ? 1 : -1;
}

/** The `k`-th prime after `n`, or the `−k`-th one before it for `k < 0`;
 *  `undefined` for `k = 0` and when there is none. */
export function primeAfter(
  n: bigint,
  k: bigint,
  deadline?: Deadline
): bigint | undefined {
  if (k === 0n) return undefined;
  const direction = k > 0n ? 1n : -1n;
  // No prime is below 2, and a search from below starts there.
  let p = direction === 1n && n < 1n ? 1n : n;
  let steps = 0;
  for (let left = abs(k); left > 0n; left--)
    do {
      p += direction;
      valueScaledStep('NextPrime', ++steps, deadline);
      if (direction === -1n && p < 2n) return undefined;
    } while (!isPrimeBigint(p));
  return p;
}

/** `a^b mod m` from 0 to `m − 1`, with the inverse of `a` for `b < 0`;
 *  `undefined` for `m < 1` and when `a` has no inverse. */
export function powerMod(a: bigint, b: bigint, m: bigint): bigint | undefined {
  if (m < 1n) return undefined;
  if (m === 1n) return 0n;
  if (b >= 0n) return modPow(a, b, m);
  const [g, s] = extGcd(((a % m) + m) % m, m);
  if (g !== 1n) return undefined;
  return modPow(((s % m) + m) % m, -b, m);
}

/** The sum of the digits of `|n|` in `base`; `undefined` for a base below
 *  2 and past `MAX_DIGIT_ITERATION_DIGITS` digits. */
export function digitSum(
  n: bigint,
  base: bigint,
  deadline?: number
): bigint | undefined {
  if (base < 2n) return undefined;
  const m = abs(n);
  if (approximateDigitCount(m, base) > MAX_DIGIT_ITERATION_DIGITS)
    return undefined;
  return bigintDigitSum(m, base, deadline);
}

/** The digits of `|n|` in `base`, the most significant one first, padded
 *  with zeros or cut on the left to `length` when it is given; `undefined`
 *  for a base below 2, a length below 0, and past
 *  `MAX_DIGIT_ITERATION_DIGITS` digits. */
export function digitsOf(
  n: bigint,
  base: bigint,
  length?: bigint,
  deadline?: number
): bigint[] | undefined {
  if (base < 2n) return undefined;
  const m = abs(n);
  if (approximateDigitCount(m, base) > MAX_DIGIT_ITERATION_DIGITS)
    return undefined;
  const digits = bigintDigitsLSB(m, base, deadline).reverse();
  if (length === undefined) return digits;
  if (length < 0n || length > MAX_DIGIT_ITERATION_DIGITS) return undefined;
  const size = Number(length);
  if (digits.length > size) return digits.slice(digits.length - size);
  // A spread into `unshift()` passes each zero as an argument and overflows
  // the stack past about 100,000 of them.
  return [...Array<bigint>(size - digits.length).fill(0n), ...digits];
}

const MAX_BINARY_EXPONENT = BigInt(
  Math.floor(MAX_EXACT_RESULT_DIGITS / Math.log10(2))
);

/**
 * Knuth's a ↑^k b. For a ≥ 2, the smallest towers past the digit limit
 * are 2 ↑↑ 6, 2 ↑↑↑ 4 and 2 ↑↑↑↑ 3. With b = 2 the only exception
 * at high ranks is 2 ↑^k 2 = 4, since 3 ↑↑↑↑ 2 = 3 ↑↑↑ 3.
 * These bounds leave at most five iterations and two levels of descent.
 */
export function knuthUpArrow(
  a: bigint,
  k: bigint,
  b: bigint
): bigint | undefined {
  if (a < 1n || k < 1n || b < 0n) return undefined;
  if (b === 0n || a === 1n) return 1n;
  if (b === 1n) return a;
  if (a === 2n && b === 2n) return 4n;
  if (k === 1n) {
    if (b > MAX_BINARY_EXPONENT) return undefined;
    if (a === 2n) return 1n << b;
    // For bases beyond the double range the bit length gives a safe
    // upper bound on log2(a), without converting to decimal.
    const bits = Math.log2(Number(a));
    const size = Number(b) * (Number.isFinite(bits) ? bits : bitLength(a));
    if (size > MAX_EXACT_RESULT_DIGITS / Math.log10(2)) return undefined;
    return a ** b;
  }
  if (k > 3n || b > (k === 2n ? 5n : 3n)) return undefined;
  let result = a;
  for (let i = 1n; i < b; i++) {
    const next = knuthUpArrow(a, k - 1n, result);
    if (next === undefined) return undefined;
    result = next;
  }
  return result;
}

/** A Conway chain is one operation on the whole sequence. A 1 ends
 * the effective prefix, and a chain beginning 2 → 2 always gives 4.
 * Keep other chains longer than three symbolic, without recursive expansion. */
export function conwayChain(chain: readonly bigint[]): bigint | undefined {
  if (chain.length === 0 || chain.some((x) => x < 1n)) return undefined;
  const one = chain.indexOf(1n);
  const length = one < 0 ? chain.length : one;
  if (length <= 1) return chain[0];
  const [a, b, k] = chain;
  if (a === 2n && b === 2n) return 4n;
  if (length > 3) return undefined;
  return knuthUpArrow(a, length === 2 ? 1n : k, b);
}

// The only large materializable tower in rows 4 and above. Retain its
// immutable 8 KiB bigint on first use, never a boxed value or an engine.
let ackermann42: bigint | undefined;

/**
 * Ackermann–Péter on nonnegative integers. The defining recursion gives
 * A(m+1, 0) = A(m, 1) and A(m+1, n+1) = A(m, A(m+1, n)).
 * Rows 0–2 grow at most linearly in the input. Bound the exponential
 * row before shifting, even when n itself would not fit a machine word.
 */
export function ackermann(m: bigint, n: bigint): bigint | undefined {
  if (m < 0n || n < 0n) return undefined;
  if (m === 0n) return n + 1n;
  if (m === 1n) return n + 2n;
  if (m === 2n) return 2n * n + 3n;
  if (m === 3n) {
    if (n > MAX_BINARY_EXPONENT - 3n) return undefined;
    return (1n << (n + 3n)) - 3n;
  }

  // A(4,n) + 3 is a tower of n+3 twos. The first three exponents
  // are 4, 16 and 65536. The next exponent alone has 19729 digits.
  // A(5,0) = A(4,1). By monotonicity A(5,1) and A(6,0) are too large.
  if (m === 5n && n === 0n) return 65533n;
  if (m !== 4n || n > 2n) return undefined;
  if (n === 0n) return 13n;
  if (n === 1n) return 65533n;
  return (ackermann42 ??= (1n << 65536n) - 3n);
}

/** The Lucas number `L(n)`; `L(−n) = (−1)ⁿ L(n)`. */
export function lucasNumber(
  n: bigint,
  deadline?: Deadline
): bigint | undefined {
  const k = abs(n);
  if (Number(k) * LOG10_GOLDEN_RATIO > MAX_EXACT_RESULT_DIGITS)
    return undefined;
  let a = 2n;
  let b = 1n;
  let steps = 0;
  for (let i = 0n; i < k; i++) {
    if ((++steps & 0xfff) === 0) checkDeadline(deadline);
    [a, b] = [b, a + b];
  }
  return n < 0n && k % 2n === 1n ? -a : a;
}

/** The Catalan number of `n ≥ 0`. */
export function catalanNumber(
  n: bigint,
  deadline?: Deadline
): bigint | undefined {
  if (n < 0n || Number(n) * LOG10_4 > MAX_EXACT_RESULT_DIGITS) return undefined;
  let c = 1n;
  let steps = 0;
  for (let i = 0n; i < n; i++) {
    if ((++steps & 0xfff) === 0) checkDeadline(deadline);
    c = (c * 2n * (2n * i + 1n)) / (i + 2n);
  }
  return c;
}

/** The number of derangements of `n ≥ 0` items, by the recurrence
 *  `!0 = 1`, `!m = m·!(m−1) + (−1)^m`. */
export function subfactorial(
  n: bigint,
  deadline?: Deadline
): bigint | undefined {
  // `!n` is the integer nearest to `n!/e`.
  if (n < 0n || estimatedFactorialDigits(Number(n)) > MAX_EXACT_RESULT_DIGITS)
    return undefined;
  let result = 1n;
  let sign = 1n;
  for (let i = 1n; i <= n; i++) {
    if ((i & 0xffffn) === 0n) checkDeadline(deadline);
    sign = -sign;
    result = i * result + sign;
  }
  return result;
}

/** The Bell number of `n ≥ 0`, the first entry of the row `n` of the Bell
 *  triangle. */
export function bellNumber(
  n: number | bigint,
  deadline?: Deadline
): bigint | undefined {
  const k = Number(n);
  if (k < 0 || estimatedBellDigits(k) > MAX_EXACT_RESULT_DIGITS)
    return undefined;
  let row: bigint[] = [1n];
  let steps = 0;
  for (let i = 1; i <= k; i++) {
    const next: bigint[] = [row[row.length - 1]];
    for (let j = 0; j < row.length; j++) {
      if ((++steps & 0xffff) === 0) checkDeadline(deadline);
      next.push(next[j] + row[j]);
    }
    row = next;
  }
  return row[0];
}

/** The number of partitions of the integer `n`, 0 for `n < 0` (the
 *  convention of the pentagonal recurrence and of Mathematica). */
export function partitionCount(
  n: bigint,
  deadline?: Deadline
): bigint | undefined {
  if (n < 0n) return 0n;
  // Euler's pentagonal recurrence, bottom-up:
  // p(m) = Σ_{k≥1} (−1)^{k+1} (p(m − k(3k−1)/2) + p(m − k(3k+1)/2)),
  // with p(0) = 1 and p(j) = 0 for j < 0: O(n√n) steps on integers of about
  // π√(2n/3)/ln 10 digits (the Hardy–Ramanujan size of p(n)).
  const N = Number(n);
  const digits = (Math.PI * Math.sqrt((2 * N) / 3)) / Math.LN10 + 1;
  if (exactRecurrenceTooLarge(N * (2 * Math.sqrt(N) + 2), digits))
    return undefined;
  const P: bigint[] = new Array(N + 1);
  P[0] = 1n;
  let steps = 0;
  for (let m = 1; m <= N; m++) {
    let total = 0n;
    for (let k = 1; ; k++) {
      valueScaledStep('NPartition', ++steps, deadline);
      const pent1 = (k * (3 * k - 1)) / 2;
      const pent2 = (k * (3 * k + 1)) / 2;
      if (pent1 > m) break;
      const sign = k % 2 === 0 ? -1n : 1n;
      total += sign * P[m - pent1];
      if (pent2 <= m) total += sign * P[m - pent2];
    }
    P[m] = total;
  }
  return P[N];
}

/** The last row of a triangle of `n` rows, cut after the column `m`, from
 *  its first row `[1]` at `first`: `entry(r, j, above, left)` is the cell
 *  `j ≥ 1` of the row `r`, of the cells `j` and `j − 1` of the row before. */
function triangleCell(
  head: string,
  [first, n, m]: [number, number, number],
  start: (r: number) => bigint,
  width: (r: number) => number,
  entry: (r: number, j: number, above: bigint, left: bigint) => bigint,
  deadline: Deadline
): bigint {
  let row: bigint[] = [1n];
  let steps = 0;
  for (let r = first + 1; r <= n; r++) {
    const next = [start(r)];
    for (let j = 1; j <= Math.min(width(r), m); j++) {
      valueScaledStep(head, ++steps, deadline);
      next.push(entry(r, j, row[j] ?? 0n, row[j - 1] ?? 0n));
    }
    row = next;
  }
  return row[m] ?? 0n;
}

/** The Stirling number of the second kind `S(n, m)` of `n, m ≥ 0`: the
 *  recurrence `S(r, j) = j·S(r−1, j) + S(r−1, j−1)`. */
export function stirlingSecondKind(
  n: bigint,
  m: bigint,
  deadline?: Deadline
): bigint | undefined {
  if (n < 0n || m < 0n) return undefined;
  if (m > n) return 0n;
  // The constant columns, before the work estimate, so that a large `n` does
  // not hide them.
  if (n === 0n) return 1n;
  if (m === 0n) return 0n;
  if (m === 1n || m === n) return 1n;
  const [N, M] = [Number(n), Number(m)];
  // S(n, m) ≤ mⁿ.
  const digits = N * Math.log10(M);
  if (exactRecurrenceTooLarge(triangleWalkStates(N, M), digits))
    return undefined;
  return triangleCell(
    'Stirling',
    [0, N, M],
    () => 0n,
    (r) => r,
    (_r, j, above, left) => BigInt(j) * above + left,
    deadline
  );
}

/** The Eulerian number `A(n, m)` of `n, m ≥ 0`: the recurrence
 *  `A(r, j) = (j+1)·A(r−1, j) + (r−j)·A(r−1, j−1)`. */
export function eulerianNumber(
  n: bigint,
  m: bigint,
  deadline?: Deadline
): bigint | undefined {
  if (n < 0n || m < 0n) return undefined;
  // The one permutation of 0 elements has 0 ascents, and no permutation of
  // `n ≥ 1` elements has `n` or more.
  if (n === 0n) return m === 0n ? 1n : 0n;
  if (m >= n) return 0n;
  // Before the work estimate, so that a large `n` does not hide it.
  if (m === 0n) return 1n;
  const [N, M] = [Number(n), Number(m)];
  if (exactRecurrenceTooLarge(triangleWalkStates(N - 1, M), log10Factorial(N)))
    return undefined;
  return triangleCell(
    'Eulerian',
    [1, N, M],
    () => 1n,
    (r) => r - 1,
    (r, j, above, left) => BigInt(j + 1) * above + BigInt(r - j) * left,
    deadline
  );
}

/** Floor of the integer `b`-th root of `n ≥ 0`, `b ≥ 2`: Newton's iteration
 *  from a power of 2 above the root, which decreases to it. */
function iroot(n: bigint, b: number): bigint {
  if (n < 2n) return n;
  const k = BigInt(b);
  let x = 1n << BigInt(Math.ceil(bitLength(n) / b));
  for (;;) {
    const y = ((k - 1n) * x + n / x ** (k - 1n)) / k;
    if (y >= x) return x;
    x = y;
  }
}

/**
 * Is `m ≥ 4` a perfect power `a^b` with `b ≥ 2`? When `oddOnly` is set (the
 * argument was negative) only odd exponents are admissible. Testing every
 * exponent up to `log2(m)` is sufficient (and the redundant composite
 * exponents are cheap).
 */
function isPowerOf(m: bigint, oddOnly: boolean, deadline: Deadline): boolean {
  const bits = bitLength(m);
  for (let b = oddOnly ? 3 : 2; b <= bits; b++) {
    if (oddOnly && b % 2 === 0) continue;
    checkDeadline(deadline);
    const r = iroot(m, b);
    if (r >= 2n && r ** BigInt(b) === m) return true;
  }
  return false;
}

/** `n` is a perfect power `a^b` of integers `a` and `b ≥ 2`. The powers 0,
 *  1 and -1 do not count, and a negative `n` needs an odd `b`. */
export function isPerfectPower(n: bigint, deadline?: Deadline): boolean {
  const m = abs(n);
  return m >= 4n && isPowerOf(m, n < 0n, deadline);
}

/** No square above 1 divides `n`, whose sign is ignored. Every square
 *  divides 0. */
export function isSquareFree(n: bigint, deadline?: Deadline): boolean {
  if (n === 0n) return false;
  for (const e of bigPrimeFactors(abs(n), deadline).values())
    if (e > 1) return false;
  return true;
}

/** `n ≥ 1` is the sum of its proper divisors: σ₁(n) = 2n. */
export function isPerfect(n: bigint, deadline?: Deadline): boolean {
  return n >= 1n && sigma1(n, deadline) === 2n * n;
}

/** `n ≥ 1` is less than the sum of its proper divisors: σ₁(n) > 2n. */
export function isAbundant(n: bigint, deadline?: Deadline): boolean {
  return n >= 1n && sigma1(n, deadline) > 2n * n;
}

/** `n ≥ 1` reaches 1 when it is replaced again and again by the sum of the
 *  squares of its decimal digits. Every other `n ≥ 1` reaches the cycle
 *  that holds 4. */
export function isHappy(n: bigint): boolean {
  if (n < 1n) return false;
  let k = 0;
  for (const d of n.toString()) k += Number(d) ** 2;
  while (k !== 1 && k !== 4) {
    let sum = 0;
    for (; k > 0; k = Math.floor(k / 10)) sum += (k % 10) ** 2;
    k = sum;
  }
  return k === 1;
}
