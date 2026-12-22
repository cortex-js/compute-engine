import { extrapolate } from './richardson.js';
import { primeFactors } from './primes.js';
import type { RoundingTies } from '../types-definitions.js';
import {
  checkDeadline,
  getAmbientDeadline,
  type DeadlineFrame,
} from '../../common/interruptible.js';

// Number of significant digits for Decimal
// The Decimal implementation groups digits by 7
export const DEFAULT_PRECISION = 21;

// IEEE 754 double precision floating point numbers have 53 bits of precision
export const MACHINE_PRECISION_BITS = 53;
export const MACHINE_PRECISION = Math.floor(
  Math.log10(Math.pow(2, MACHINE_PRECISION_BITS))
); // ≈ 15.95 = 15 number of digits of precision

// Number of digits at the end of the number that are ignored for sameness
// evaluation, 7-bit ≈ 2.10721 digits.
// export const MACHINE_TOLERANCE_BITS = 7;
// export const MACHINE_TOLERANCE = Math.pow(
//   2,
//   -(MACHINE_PRECISION_BITS - MACHINE_TOLERANCE_BITS)
// );

// Mathematica has a default tolerance of 10^-10
// Numpy has a default absolute tolerance of 1e-8 (1e-5 for relative)
export const DEFAULT_TOLERANCE = 1e-10;

// Scale of IEEE-754 roundoff dust from a machine-precision kernel (e.g. the
// residual imaginary part of `Complex(0.5, 0).asin()`, ~5.6e-17). Used to
// chop kernel dust at creation — a property of the arithmetic, deliberately
// independent of the user-facing `ce.tolerance`. See ARCHITECTURE.md
// § "Chopping and the `im === 0` convention".
export const ROUNDOFF_TOLERANCE = 1e-14;

/**
 * Whether the double `x` is outside the normal double range: 0, ±∞, NaN, or
 * a subnormal value (below `2.2250738585072014e-308` in magnitude, where a
 * double keeps fewer than 17 significant digits).
 *
 * The double of an exact value that is not zero is like this when the value
 * is too small or too large for a double (`1/10^400`, `10^400`), or when its
 * double is computed as `∞/∞` (a rational with a numerator and a denominator
 * above the largest double). An operation with such a value must then use
 * its exact value or its big-decimal value. The test is one comparison, so
 * it can guard a frequent operation.
 */
export function isOutsideNormalDoubleRange(x: number): boolean {
  return !(
    Math.abs(x) >= 2.2250738585072014e-308 && Math.abs(x) <= Number.MAX_VALUE
  );
}

// When applying simplifications, only considers integers whose absolute value
// is less than SMALL_INTEGER. This avoid loss of precision by preventing
// simplification for `1e199 + 1`.
// Note: SMALL_INTEGER ≈ 10^(MACHINE_PRECISION / 2)
// so that the product of two small integers does not lose precision
export const SMALL_INTEGER = 1000000;

/** The largest number of digits of a bigint */
export const MAX_BIGINT_DIGITS = 1024;

// When doing a calculation via iteration (e.g. to calculate a sum)
// do not iterate more than this value
// Reduced from 1,000,000 to 10,000 for better test performance
// while still being sufficient for most practical calculations
export const MAX_ITERATION = 10000;

// When doing a symbolic calculations using multiple terms, do
// not expand beyond this many terms
export const MAX_SYMBOLIC_TERMS = 200;

/**
 * Returns the smallest floating-point number greater than x.
 * Denormalized values may not be supported.
 */

export function nextUp(x: number): number {
  if (x !== x) return x;
  if (x === -1 / 0) return -Number.MAX_VALUE;
  if (x === 1 / 0) return +1 / 0;
  if (x === Number.MAX_VALUE) return +1 / 0;
  let y = x * (x < 0 ? 1 - Number.EPSILON / 2 : 1 + Number.EPSILON);
  if (y === x)
    y =
      Number.MIN_VALUE * Number.EPSILON > 0
        ? x + Number.MIN_VALUE * Number.EPSILON
        : x + Number.MIN_VALUE;
  if (y === +1 / 0) y = +Number.MAX_VALUE;
  const b = x + (y - x) / 2;
  if (x < b && b < y) y = b;
  const c = (y + x) / 2;
  if (x < c && c < y) y = c;
  return y === 0 ? -0 : y;
}

export function nextDown(x: number): number {
  return -nextUp(-x);
}

/**
 * Whether `Round` of a value exactly halfway between two integers (a tie)
 * takes the integer that is farther from zero.
 *
 * The two candidates are the truncated value `t` (the integer nearer to
 * zero) and the integer one step farther from zero. `negative` is the sign
 * of the value, and `truncatedIsEven` tells whether `t` is even. For
 * `-2.5`, `t` is `-2` (even), and the integer farther from zero is `-3`.
 *
 * The same decision serves the machine lane (`roundToInteger()`), the
 * big-decimal lane (`bigRoundToInteger()` in `numeric-bignum.ts`) and the
 * exact `bigint` lane of the evaluation of `Round`, so that all of them
 * answer the same integer for a tie.
 */
export function tieRoundsAway(
  ties: RoundingTies,
  negative: boolean,
  truncatedIsEven: boolean
): boolean {
  switch (ties) {
    case 'away-from-zero':
      return true;
    case 'toward-zero':
      return false;
    case 'to-even':
      return !truncatedIsEven;
    case 'toward-positive-infinity':
      return !negative;
    case 'toward-negative-infinity':
      return negative;
  }
}

/**
 * Round a machine double to the nearest integer. A value exactly halfway
 * between two integers is rounded with the rule `ties` (see
 * `tieRoundsAway()`): with `'away-from-zero'`, `roundToInteger(-0.5)` is
 * `-1` and `roundToInteger(2.5)` is `3`; with `'to-even'`,
 * `roundToInteger(2.5)` is `2`.
 *
 * JavaScript `Math.round` rounds a half toward `+∞`, so it is not used.
 * The distance to the truncated value, `|x − trunc(x)|`, is computed with
 * no rounding error (`x` and `trunc(x)` have the same sign and differ by
 * less than 1), so the comparison with `0.5` is exact. The form
 * `floor(x + 0.5)` is not: `x + 0.5` is rounded when `|x| ≥ 2⁵²`, and
 * `floor(2⁵² + 1 + 0.5)` is `2⁵² + 2`. The form `x − floor(x)` is not
 * either: for `x = −(0.5 − 2⁻⁵⁴)` it is `0.5 + 2⁻⁵⁴`, which rounds to the
 * tie `0.5`.
 *
 * A non-finite value is returned unchanged.
 */
export function roundToInteger(x: number, ties: RoundingTies): number {
  if (!Number.isFinite(x)) return x;
  const t = Math.trunc(x);
  const d = Math.abs(x - t);
  if (d < 0.5) return t;
  const away = x < 0 ? t - 1 : t + 1;
  if (d > 0.5) return away;
  return tieRoundsAway(ties, x < 0, t % 2 === 0) ? away : t;
}

/**
 * Accurate real n-th root of a non-negative machine double.
 *
 * `Math.pow(x, 1/n)` is not correctly rounded — the reciprocal `1/n` is itself
 * rounded, so e.g. `Math.pow(64, 1/3)` = 3.9999999999999996 and
 * `Math.pow(1000, 1/3)` = 9.999999999999998. Refine with one Newton step on
 * `f(r) = rⁿ − x`, i.e. `r ← ((n−1)·r + x/r^{n−1}) / n`, then snap to the exact
 * integer root when `x` is a perfect n-th power (so `Root(64,3).N()` prints 4,
 * not 3.999…). A negative integer degree `n` gives `1 / machineNthRoot(x, −n)`.
 * Callers handle the sign of a negative radicand. (NU-P1-7)
 */
export function machineNthRoot(x: number, n: number): number {
  if (n === 1) return x;
  if (n === 2) return Math.sqrt(x);
  if (n === 3) return Math.cbrt(x);
  // Newton correction and integer snapping only make sense for an integer
  // degree; a non-integer degree is just a power.
  if (!Number.isInteger(n)) return Math.pow(x, 1 / n);
  // A negative degree is the reciprocal of the root of degree `-n`. The
  // Newton step below would compute `r^(n-1)`, which underflows to 0 or
  // overflows for a large or small radicand (`x = 1e300, n = -3`).
  if (n < 0) return 1 / machineNthRoot(x, -n);
  if (x === 0 || !Number.isFinite(x) || x < 0) return Math.pow(x, 1 / n);

  let r = Math.pow(x, 1 / n);
  if (!Number.isFinite(r) || r === 0) return r;

  // One Newton correction step (the seed is already ~15 digits, so a single
  // step reaches full double precision).
  r = ((n - 1) * r + x / Math.pow(r, n - 1)) / n;

  // Snap to an exact integer root: if `x` is a perfect n-th power, return the
  // integer exactly rather than a value one ulp away.
  const ri = Math.round(r);
  if (ri > 0 && Math.abs(r - ri) <= 8 * Number.EPSILON * ri && ri ** n === x)
    return ri;

  return r;
}

/* @todo Consider https://cp-algorithms.com/algebra/factorization.html */

/** Return `[factor, root]` such that
 * pow(n, 1/exponent) = factor * pow(root, 1/exponent)
 *
 * canonicalInteger(75, 2) -> [5, 3] = 5^2 * 3
 *
 */
export function canonicalInteger(
  n: number,
  exponent: number
): readonly [factor: number, root: number] {
  if (n >= Number.MAX_SAFE_INTEGER) return [1, n];
  if (n === 0) return [0, 0];
  if (n === 1) return [1, 1];
  // @todo: handle negative n
  console.assert(Number.isInteger(n) && n > 0 && n < Number.MAX_SAFE_INTEGER);
  if (exponent === 2) {
    const result = (
      [
        [0, 0],
        [1, 1],
        [1, 2],
        [1, 3],
        [2, 1],
        [1, 5],
        [1, 6],
        [1, 7],
        [2, 2], // √8 = 2√2
        [3, 1],
        [1, 10],
        [1, 11],
        [2, 3],
        [1, 13],
        [1, 14],
        [1, 15],
        [4, 1],
        [1, 17],
        [3, 2],
        [1, 19],
        [2, 5], // √20 = 2√5
      ] as const
    )[n];
    if (result) return result;
  }
  const factors = primeFactors(n);
  let f = BigInt(1);
  let r = BigInt(1);
  for (const k of Object.keys(factors)) {
    const v = BigInt(parseInt(k));
    const exponentBase = BigInt(exponent);
    f = f * v ** (BigInt(factors[Number(k)]) / exponentBase);
    r = r * v ** (BigInt(factors[Number(k)]) % exponentBase);
  }
  return [Number(f), Number(r)];
}

export function gcd(a: number, b: number): number {
  if (a === 0) return b;
  if (b === 0) return a;
  if (a === b) return a;
  //https://github.com/Yaffle/bigint-gcd/blob/main/gcd.js
  if (!Number.isInteger(a) || !Number.isInteger(b)) return NaN;
  while (b !== 0) [a, b] = [b, a % b];
  return a < 0 ? -a : a;
}
/* 
  Consider implementing a Binary GCD algorithm.
  Performance is not necessarily better, so benchmark before adopting.

var gcd = function (a, b) {
    if (a === 0) return b;
    if (b === 0) return a;
    if (a === b) return a;
    // remove even divisors
    var sa = 0;
    while (!(a & 1)) sa++, a >>= 1;
    var sb = 0;
    while (!(b & 1)) sb++, b >>= 1;
    var p = sa < sb ? sa : sb; // Power part of 2^p Common Divisor
    // euclidean algorithm: limited only odd numbers
    while (a !== b) {// both a and b should be odd
        if (b > a) [a,  b] = [b, a]
        a -= b; // a is even because of odd - odd
        do a >>= 1; while (!(a & 1)); // a become odd
    }
    return a << p; // Odd-Common-Divisor * 2^p
};
*/

export function lcm(a: number, b: number): number {
  // As `gcd`, the least common multiple is defined for integers only. A
  // non-integer or a non-finite operand (an earlier `lcm` that overflowed the
  // double range to `Infinity`) gives `NaN` instead of a `RangeError` from
  // `BigInt(Infinity)`, with a zero operand too.
  if (!Number.isInteger(a) || !Number.isInteger(b)) return NaN;
  if (a === 0 || b === 0) return 0;
  // The least common multiple is non-negative by convention, regardless of the
  // signs of the operands.
  let res = (BigInt(a) * BigInt(b)) / BigInt(gcd(a, b));
  if (res < 0n) res = -res;
  // Beyond the double range the result is `Infinity`; a caller that needs
  // the exact value uses the bigint `lcm` of `numeric-bigint.ts`.
  return Number(res);
}

/**
 * Relative tolerance for the real (non-integer) GCD/LCM — the ε of the tolerant
 * floating Euclidean algorithm (two reals are "commensurate" when a remainder
 * falls below `ε · max(|a|, |b|)`). Deliberately its OWN constant, NOT tied to
 * `ce.tolerance`: this ε governs float-commensurability, a different (and much
 * looser) notion than the engine's numeric-equality tolerance — coupling them
 * would force a consumer to corrupt every comparison in the engine to tune the
 * GCD. `1e-6` is the de-facto float-GCD value (Desmos uses it). The result is
 * inherently discontinuous in the inputs, so this is meaningful only for
 * numeric approximation (`.N()`, compiled plots), never as a symbolic identity.
 */
export const REAL_GCD_TOLERANCE = 1e-6;

/**
 * Whether one of the magnitudes `a` and `b` is above 2^53 − 1. A double above
 * that bound has no unit digit: it can be the rounded value of an integer
 * that has other factors, so the integer GCD or LCM computed from it is a
 * wrong number, and {@linkcode realGcd} and {@linkcode realLcm} give NaN for
 * two integers instead. With a non-integer operand the tolerant float GCD
 * applies as before: every double above the bound is a multiple of `0.5`, so
 * `realGcd(1e30, 0.5)` is `0.5` whatever digits were lost.
 * The fold of `Reduce(1..100, LCM).N()` at machine precision gave 3.1·10¹⁰¹
 * where the value is 7.0·10⁴⁰ (CE-1774); the NaN sends it to the exact fold
 * (`withExactFoldFallback()` in `library/collections.ts`). Under `N`, an
 * operand of the interpreter's `GCD` or `LCM` that can be evaluated exactly
 * takes the bigint path (`exactIntegerOriginals()`). A call with a float
 * operand passes every operand to these functions as a double, an exact one
 * too: `\gcd(3^{40}, 3.0)` is NaN, as is `\gcd(2^{60}, 4.0)`, whose double
 * happens to be exact.
 */
function beyondExactIntegers(a: number, b: number): boolean {
  return a > Number.MAX_SAFE_INTEGER || b > Number.MAX_SAFE_INTEGER;
}

/**
 * GCD extended to non-integer reals via a tolerant floating Euclidean
 * algorithm — the standard "float GCD" (repeated `a mod b`, terminating at a
 * small `|b|` relative to the input scale rather than exact zero). Integer
 * inputs take an exact path (no tolerance), so this never regresses integer
 * GCD. This is an inherently discontinuous, tolerance-parameterized operation:
 * it is meaningful for numeric approximation (`.N()`, compiled plots), not as a
 * symbolic identity.
 */
export function realGcd(
  a: number,
  b: number,
  eps = REAL_GCD_TOLERANCE
): number {
  a = Math.abs(a);
  b = Math.abs(b);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  if (a === 0) return b;
  if (b === 0) return a;
  // Exact integer path: preserves large-integer correctness, no tolerance.
  if (Number.isInteger(a) && Number.isInteger(b)) {
    if (beyondExactIntegers(a, b)) return NaN;
    while (b !== 0) [a, b] = [b, a % b];
    return a;
  }
  // Tolerant floating Euclidean algorithm for non-integer reals.
  const mn = Math.min(a, b);
  const tol = eps * Math.max(a, b);
  // Bounded loop: Euclid converges fast; the cap guards against a pathological
  // float residue that never dips below `tol`.
  for (let i = 0; i < 10000 && b > tol; i++) [a, b] = [b, a % b];
  // Scale-mismatch guard: when the operands differ in magnitude by more than
  // 1/ε, the smaller starts below `tol` and Euclid terminates holding the
  // LARGER operand — which would violate gcd ≤ min(|a|,|b|). Return the smaller
  // operand instead (it divides the larger to within tolerance).
  return a > mn ? mn : a;
}

/**
 * LCM extended to non-integer reals, consistent with {@linkcode realGcd}:
 * `lcm(a, b) = |a·b| / gcd(a, b)`. Integer inputs go through the exact integer
 * {@linkcode lcm}; non-integer inputs use the tolerant float GCD.
 */
export function realLcm(
  a: number,
  b: number,
  eps = REAL_GCD_TOLERANCE
): number {
  if (a === 0 || b === 0) return 0;
  if (Number.isInteger(a) && Number.isInteger(b))
    return beyondExactIntegers(Math.abs(a), Math.abs(b)) ? NaN : lcm(a, b);
  const g = realGcd(a, b, eps);
  if (!Number.isFinite(g) || g === 0) return NaN;
  return Math.abs((a * b) / g);
}

export function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0) return NaN;
  // 171! ≈ 1.24e309 overflows a double, but 170! ≈ 7.26e306 is representable
  // — the historical `n >= 170` cap saturated the largest representable
  // factorial to Infinity by one.
  if (n > 170) return Infinity;
  let val = 1;
  for (let i = 2; i <= n; i++) val = val * i;
  return val;
}

/**
 * The double factorial `n!!` of an integer `n`, as a double. A non-integer
 * is `NaN`.
 *
 * A negative integer takes the value of the recurrence `n!! = n·(n-2)!!`
 * run backwards from `1!! = 1`: for an odd `n < 0`,
 * `n!! = (-1)^((|n|-1)/2) / (|n|-2)!!` (`(-1)!! = 1`, `(-3)!! = -1`,
 * `(-5)!! = 1/3`). An even `n < 0` is a pole and is `NaN` here, as for
 * `factorial()` and `gamma()`; the compiled JavaScript runtime spells that
 * pole `Infinity`.
 */
export function factorial2(n: number): number {
  if (!Number.isInteger(n)) return NaN;
  if (n < 0) {
    if (n % 2 === 0) return NaN;
    const m = -n;
    // `±1 / (m-2)!!` is formed by dividing by `3, 5, …, m-2` one at a time,
    // not as the reciprocal of `(m-2)!!`: that product overflows to
    // `Infinity` from `m = 303`, and its reciprocal is then `0` although the
    // true value is a representable subnormal down to about `m = 315`. Each
    // quotient is larger in magnitude than the final value, so no step
    // underflows before the result does. Once the quotient is `±0`, every
    // later quotient is `±0` too, and the loop stops there: this bounds it
    // to about 170 steps whatever `m` is.
    let result = ((m - 1) / 2) % 2 === 0 ? 1 : -1;
    for (let k = 3; k <= m - 2 && result !== 0; k += 2) result /= k;
    return result;
  }
  if (n <= 1) return 1;

  let result = n;
  while (n > 2) {
    n -= 2;
    result *= n;
    // The product overflows to `Infinity` near n = 300 and every later
    // step multiplies `Infinity`: leaving the loop there bounds it to a
    // few hundred steps instead of `n/2` (`factorial2(1e15)` spun for
    // 5·10^14 steps to answer the same `Infinity`).
    if (!Number.isFinite(result)) return result;
  }

  return result;
}

/**
 * The relative rounding error of a machine-precision angle that the pole
 * rule of `Tan`, `Cot`, `Sec` and `Csc` allows: 100 ulps, `100·2⁻⁵³` (about
 * `1.1·10⁻¹⁴`). `2⁻⁵³` is half an ulp of a double relative to its
 * magnitude, the largest relative error of one rounding. The factor 100 is
 * two decimal digits of guard, as in the big-decimal rule, whose allowed
 * error is `10^(2 − precision)` (`dustScale` in
 * `boxed-expression/trigonometry.ts`).
 */
export const TRIG_POLE_EPSILON = 100 * 2 ** -53;

/**
 * The largest magnitude of the argument that the pole rule of `Tan`, `Cot`,
 * `Sec` and `Csc` uses to scale its allowed error: `2⁴⁰` (about
 * `1.1·10¹²`). Above it, the allowed error stays
 * `2⁴⁰·TRIG_POLE_EPSILON`, about `1.2·10⁻²` radians. Without this cap the
 * allowed error of a huge argument would be a large fraction of `π`, and
 * every double above about `10¹⁴` would be a pole. A double that large
 * cannot resolve a multiple of `π`, so its finite value is the answer.
 */
export const TRIG_POLE_ARGUMENT_CAP = 2 ** 40;

/**
 * Is the machine value `y` of `Tan`, `Cot`, `Sec` or `Csc` at the angle `x`
 * (in radians) the unsigned pole `~oo`? Near a pole `p`, the magnitude of
 * the value is about `1/|x − p|`. The value is a pole when `x` is within its
 * own rounding error of a pole, that is when
 * `|y|·min(|x|, TRIG_POLE_ARGUMENT_CAP)·TRIG_POLE_EPSILON ≥ 1`. The allowed
 * error is relative to the argument, because the rounding error of a double
 * is relative to its magnitude: the double nearest to `kπ` is a pole of
 * `cot` for `k = 1` and for `k = 10⁹` alike. The pole at 0 is exact, so
 * `cot(10⁻¹³)` is `10¹³`, not a pole. The cap keeps the allowed error small
 * for a huge argument: `cot(10²²)` is about `−0.61`, not a pole. An
 * infinite value (`1/sin(0)`) is a pole, and `NaN` is not.
 *
 * The big-decimal rule (`bigPoleDust`) uses `min(1, |x|)` instead: there a
 * large argument can be an exact integer that is reduced exactly, and
 * `sin(10²²)` must keep its value. A double has no such exact reduction.
 *
 * Examples: `tan(1.5707963267948966)` (the double nearest to `π/2`) is
 * `1.6·10¹⁶` and is a pole; `tan(1.5707954)` is `1078987.38…` and is not.
 * This is the machine counterpart of `bigPoleDust`
 * (`boxed-expression/trigonometry.ts`).
 */
export function isMachineTrigPole(y: number, x: number): boolean {
  if (y === Infinity || y === -Infinity) return true;
  const ax = Math.abs(x);
  return (
    Math.abs(y) *
      (ax < TRIG_POLE_ARGUMENT_CAP ? ax : TRIG_POLE_ARGUMENT_CAP) *
      TRIG_POLE_EPSILON >=
    1
  );
}

/**
 * The machine-precision values of `Tan`, `Cot`, `Sec` and `Csc`, with the
 * interpreter's pole rule (`isMachineTrigPole`): when the argument is within
 * its rounding error of a pole, the value is `Infinity`, the double that
 * stands for the unsigned pole `~oo`. Without this rule, a float near `π/2`
 * gives a large finite number (`Math.tan(π/2)` is `16331239353195370`). The
 * formulas and the rule are the ones of the interpreter
 * (`boxed-expression/trigonometry.ts`), so that compiled code and `.N()` give
 * the same value.
 */
function trigPole(y: number, x: number): number {
  // A value that overflows a double at a finite nonzero angle below `π/2`
  // in magnitude is not a pole: it is `csc` or `cot` of an angle so small
  // that its reciprocal is above the largest double (`csc(5·10⁻³²⁴)` is
  // about `2·10³²³`). On `(−π/2, π/2)` the sign of `csc x` and of `cot x`
  // is the sign of `x`, so the value keeps its sign: `-Infinity` is the
  // compiled spelling of `-oo`, as the interpreter answers (`poleDust`,
  // `boxed-expression/trigonometry.ts`). The pole at 0 itself stays
  // `Infinity`.
  if (
    (y === Infinity || y === -Infinity) &&
    x !== 0 &&
    Math.abs(x) < Math.PI / 2
  )
    return y;
  return isMachineTrigPole(y, x) ? Infinity : y;
}

/**
 * The floored remainder of two doubles, the value of `Mod(a, b)`: the sign
 * of the result follows the divisor. The divisor is added to the truncated
 * remainder `a % b` only when the remainder is not zero and its sign differs
 * from the sign of the divisor. The formula `((a % b) + b) % b` always adds
 * the divisor, and that sum is rounded when it is larger than 2^53:
 * `((2 % N) + N) % N` is `1`, not `2`, for `N = 2^53 - 1`.
 *
 * The trailing `% b` after the correction maps a sum that rounds to exactly
 * `b` (a tiny negative remainder, `-1e-20 % 1`) back to `0`, inside the
 * range of the floored modulo; it is exact everywhere else. A non-finite
 * operand gives the value of the old formula (`NaN` for an infinite
 * divisor). The interpreter (`Mod` in `library/arithmetic.ts`) and the
 * compiled JavaScript (`_SYS.floorMod`) both use this function.
 */
export function floorModDouble(a: number, b: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return ((a % b) + b) % b;
  const r = a % b;
  if (r === 0) return 0;
  return r < 0 !== b < 0 ? (r + b) % b : r;
}

/**
 * True when the double `x` is outside the range where every integer has an
 * exact double, `±(2^53 − 1)` (`Number.MAX_SAFE_INTEGER`): a finite value
 * beyond that range, or an infinity. `NaN` answers `false`.
 *
 * Every double beyond the range is an integer, but it is the rounding of
 * the value that produced it: `2^60 + 1` is held as `2^60`. An operation
 * that reads the prime factors of its operand (`Totient`, `MoebiusMu`,
 * `PrimeNu`, `PrimeOmega`) answers a different number for such an operand
 * than for the value the interpreter holds, so the compiled code refuses
 * the operand instead (`integerOperand` in
 * `compilation/javascript-runtime.ts`). A compiled remainder or common
 * divisor (`Mod`, `Remainder`, `GCD`, `LCM`) has no such check.
 */
export function isBeyondSafeInteger(x: number): boolean {
  return x > Number.MAX_SAFE_INTEGER || x < -Number.MAX_SAFE_INTEGER;
}

export const tanWithPole = (x: number): number => trigPole(Math.tan(x), x);
export const cotWithPole = (x: number): number => trigPole(1 / Math.tan(x), x);
export const secWithPole = (x: number): number => trigPole(1 / Math.cos(x), x);
export const cscWithPole = (x: number): number => trigPole(1 / Math.sin(x), x);

export function chop(n: number, tolerance = DEFAULT_TOLERANCE): 0 | number {
  if (typeof n === 'number' && Math.abs(n) <= tolerance) return 0;
  return n;
}

/**
 * An 8th-order centered difference approximation can be used to get a highly
 * accurate approximation of the first derivative of a function.
 * The formula for the 8th-order centered difference approximation for the
 * first derivative is given by:
 *
 * $$ f'(x) \approx \frac{1}{280h} \left[ -f(x-4h) + \frac{4}{3}f(x-3h) - \frac{1}{5}f(x-2h) + \frac{8}{5}f(x-h) - \frac{8}{5}f(x+h) + \frac{1}{5}f(x+2h) - \frac{4}{3}f(x+3h) + f(x+4h) \right]$$
 *
 * Note: Mathematica uses an 8th order approximation for the first derivative
 *
 * f: the function
 * x: the point at which to approximate the derivative
 * h: the step size
 *
 * See https://en.wikipedia.org/wiki/Finite_difference_coefficient
 */
/**
 * Numeric n-th derivative by COMPOSING the 8th-order centered-difference
 * stencil: the order-k derivative is the stencil applied to the numeric
 * order-(k-1) derivative; accuracy degrades with order (roughly 1e-10
 * relative at order 1, ~1e-4 at order 3 with the default step). The step
 * is halved until the stencils of successive steps settle
 * (`settledValue`), so that the window holds no jump of `f`; the value is
 * `NaN` when they never settle (at a jump). Each value of `f` is computed
 * once, and the stencils of two steps share samples: a smooth function
 * costs 12, 44, 67 and 154 calls of `f` at orders 1 to 4 (8, 64, 512 and
 * 4096 for one stencil without the cache), and a point at a jump, where
 * every halving runs, 72, 230, 514 and 914.
 *
 * This is the SHARED numeric-differentiation route of the item-177
 * derivative fallback: the interpreter (`Apply` of an unresolved
 * `Derivative` under `N()`, `ND`) and the emitted JavaScript
 * (`_SYS.nd`, injected from this same export) both call this one
 * function, so the two routes produce bit-identical results by
 * construction — required by Tycho's route-parity net (their D-209
 * sweep compares compiled vs interpreted at 1e-12).
 */
export function centeredDiffHigherOrder(
  f: (x: number) => number,
  x: number,
  order: number,
  h = 0.1
): number {
  if (!Number.isFinite(order) || order <= 0) return f(x);
  const k = Math.floor(order);
  // A value of `f` is computed once per point: the stencils of two steps
  // share samples. The samples in the window of the two stencils give the
  // size of `f` that `settledValue` reads.
  const values = new Map<number, number>();
  const g = (t: number): number => {
    let v = values.get(t);
    if (v === undefined) {
      v = f(t);
      values.set(t, v);
    }
    return v;
  };
  // Scale the per-level step so the TOTAL sampling width (k levels × 4·step
  // on each side) stays 4h — the same window the order-1 stencil uses.
  // Without this, the composed window grows to k·4h and steps outside the
  // function's domain near a boundary (√(x + √(x + …)) is real only for
  // x ≥ −1/4: an order-2 stencil at x = 0.5 with h = 0.1 sampled x − 0.8,
  // returning NaN where the derivative is perfectly finite).
  let step = h / k;
  const steps = [composedCenteredDiff(g, x, k, step)];
  for (let n = 0; n < MAX_STENCIL_HALVINGS; n++) {
    step /= 2;
    steps.push(composedCenteredDiff(g, x, k, step));
    const size = sampleSize(values, x, 8 * k * step, (v) => v);
    const value = settledValue(steps, size, k, step);
    if (value !== undefined) return value;
  }
  return NaN;
}

/**
 * The number of times `centeredDiffHigherOrder` halves its step before it
 * answers `NaN`: the narrowest window is 2⁻¹⁶ of the first one, `±6 · 10⁻⁶`
 * around the point for the default step of 0.1.
 */
const MAX_STENCIL_HALVINGS = 16;

/** The size of the values of `f` in a window (see `sampleSize`). */
type SampleSize = { magnitude: number; spread: number };

/**
 * The size of the finite values of `f` sampled within `radius` of `x`: the
 * largest magnitude, and the spread, the largest less the smallest. The
 * radius is the window of the coarser of the two stencils compared, `4 k`
 * of its steps; a sample of a wider window does not count, since it can be
 * much larger than any in the window (`exp(1000 t)` at 0.4 reaches 10³⁴⁷,
 * an overflow, at the edge of the first window, and 10²⁶⁰ at the edge of
 * the second, where the derivative is 5 · 10¹⁷⁶). A sample that is not
 * finite (outside the domain, an overflow) does not count either.
 */
function sampleSize<T>(
  values: ReadonlyMap<number, T>,
  x: number,
  radius: number,
  read: (v: T) => number | undefined
): SampleSize {
  let lo = Infinity;
  let hi = -Infinity;
  let magnitude = 0;
  for (const [t, value] of values) {
    if (Math.abs(t - x) > radius) continue;
    const v = read(value);
    if (v === undefined || !Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
    magnitude = Math.max(magnitude, Math.abs(v));
  }
  return { magnitude, spread: hi >= lo ? hi - lo : 0 };
}

/**
 * The value of the derivative of order `k` from the stencils of successive
 * steps, each half the one before (`steps`, the coarsest first), once the
 * last of them have settled; `undefined` while they have not. They have
 * settled when the step is small enough that the window holds no jump of
 * the function and no feature narrower than it.
 *
 * The window of the stencil reaches 4 steps on each side of the point (0.4
 * for the default step of 0.1), and every sample in it enters the value. A
 * jump of the function in the window enters it with a weight of up to
 * `1/(280 · step)`, so the value at x = 1.9 of the derivative of
 * `Σ_{i=1}^{⌊x⌋} cos(i x)` read the jump at 2 and was −5.3, where the
 * derivative is −0.95 (Tycho row 420). Halving the step changes that
 * weight, so the two values disagree; the window narrows until the jump is
 * outside it, or, at the jump itself, the values never agree and the
 * derivative is `NaN`. The same test narrows the window for a smooth
 * function that varies faster than the first step resolves (`cos(20 x)`,
 * whose value at a step of 0.1 is off by 14%), and for a point within 0.4
 * of the edge of the domain (a sample outside it is `NaN`).
 *
 * Only finite values settle: an overflowed sample makes a value infinite,
 * and `∞ ≤ ∞` must not pass. The values have settled in one of two ways:
 *
 * - The last two agree: they differ by less than a relative part of the
 *   larger, plus the rounding of the two stencils. The value is that of
 *   the coarser step, so a smooth function, whose first two steps agree,
 *   keeps the value of the first stencil bit for bit. The relative part
 *   is 10⁻⁶ at order 1, and 100 times larger for each order above, up to
 *   0.1: a smooth function agrees to about 10⁻¹¹ at order 1, and each
 *   order multiplies the rounding of the stencil by `1/step`.
 * - The last three converge as the stencil does: the difference of the
 *   last two is 64 to 4096 times smaller than the one before (the error
 *   of the 8th-order stencil shrinks 256 times at each halving, 1024 times
 *   where its first term is 0). Then the error of the last value is the
 *   last difference over that ratio less 1. When that error is within the
 *   relative part of the last value, the value is the last one. When it is
 *   not, but the limit the values approach, the last value plus that
 *   error, is 0 to within the relative part, the value is that limit: this
 *   settles a derivative that is 0 (`t⁹` at 0), which the values approach,
 *   256 times closer at each halving, without ever agreeing to a part of
 *   each other. The limit is read from the values only, not from the size
 *   of `f` over a window, which can be far larger than the derivative at
 *   the point (`exp(1000 t)` at 0.4 reaches 10³⁰⁴ in the first window,
 *   where the derivative is 5 · 10¹⁷⁶). A jump in the window does not
 *   settle this way: its weight grows as the step shrinks, so the
 *   differences grow, and when it leaves the window the difference drops
 *   far more than 4096 times.
 *
 * The rounding of one stencil is `ε · magnitude · 2.1ᵏ / stepᵏ`, with the
 * largest finite sample in the window of the two stencils compared
 * (`sampleSize`): 2.1 is the sum of the magnitudes of the coefficients of
 * the 8th-order stencil, 2.08. Without it the 4th derivative of `10⁶ x³`
 * and the 2nd derivative of `sin` at 0, both 0, would compare two values
 * that are rounding only, never settle, and be `NaN`. The size is read from
 * the samples, not from `f(x)`, which the stencil of order 1 does not
 * sample: `sin(t)/t` has no value at 0, and its derivative there is 0.
 */
function settledValue(
  steps: ReadonlyArray<number>,
  size: SampleSize,
  k: number,
  fineStep: number
): number | undefined {
  const n = steps.length;
  const [coarse, fine] = [steps[n - 2], steps[n - 1]];
  if (!Number.isFinite(coarse) || !Number.isFinite(fine)) return undefined;
  if (coarse === fine) return coarse;
  const relative = Math.min(0.1, 1e-6 * 100 ** (k - 1));
  const rounding = (Number.EPSILON * size.magnitude * 2.1 ** k) / fineStep ** k;
  const near = Math.abs(coarse - fine);
  if (
    near <=
    relative * Math.max(Math.abs(coarse), Math.abs(fine)) + 2 * rounding
  )
    return coarse;
  if (n < 3 || !Number.isFinite(steps[n - 3])) return undefined;
  const ratio = Math.abs(steps[n - 3] - coarse) / near;
  if (ratio < 64 || ratio > 4096) return undefined;
  if (near / (ratio - 1) <= relative * Math.abs(fine) + 2 * rounding)
    return fine;
  const limit = fine + (fine - coarse) / (ratio - 1);
  return Math.abs(limit) <= relative * Math.abs(fine) ? limit : undefined;
}

function composedCenteredDiff(
  f: (x: number) => number,
  x: number,
  k: number,
  step: number
): number {
  if (k <= 1) return centeredDiff8thOrder(f, x, step);
  return centeredDiff8thOrder(
    (y) => composedCenteredDiff(f, y, k - 1, step),
    x,
    step
  );
}

/**
 * `centeredDiffHigherOrder` for a function whose value is a VECTOR of
 * machine numbers — a point, or a list of numbers — evaluated ONCE per
 * stencil sample. The coefficients, the order of the additions and the
 * composition for a higher order are exactly those of the scalar stencil,
 * so every component agrees bit-for-bit with the scalar stencil applied to
 * that component alone. The component count is read from the first sample;
 * a sample of the first step that is not an array of that length, or a
 * function that answers no array, makes the result `undefined`.
 */
export function centeredDiffHigherOrderVector(
  f: (x: number) => ReadonlyArray<number> | undefined,
  x: number,
  order: number,
  h = 0.1
): number[] | undefined {
  if (!Number.isFinite(order) || order <= 0) {
    const v = f(x);
    return v === undefined ? undefined : [...v];
  }
  const k = Math.floor(order);
  // The step is halved as in `centeredDiffHigherOrder`. Each component
  // keeps the value at which its stencils settle (`settledValue`, with the
  // size of that component's samples), the value the scalar stencil gives
  // for that component alone; a component that never settles is `NaN`
  // (`√t` at `t = 0`), and the others keep their values. A step with a
  // sample that is not an array of the length ends the halving, with the
  // components that settled so far.
  const values = new Map<number, ReadonlyArray<number> | undefined>();
  const g = (t: number): ReadonlyArray<number> | undefined => {
    if (values.has(t)) return values.get(t);
    const v = f(t);
    values.set(t, v);
    return v;
  };
  let step = h / k;
  const first = composedCenteredDiffVector(g, x, k, step);
  if (first === undefined) return undefined;
  // The values of each component at each step.
  const steps: number[][] = first.map((c) => [c]);
  const settled: (number | undefined)[] = first.map(() => undefined);
  for (let n = 0; n < MAX_STENCIL_HALVINGS; n++) {
    step /= 2;
    const next = composedCenteredDiffVector(g, x, k, step);
    if (next === undefined || next.length !== first.length) break;
    for (let i = 0; i < next.length; i++) {
      if (settled[i] !== undefined) continue;
      steps[i].push(next[i]);
      const size = sampleSize(values, x, 8 * k * step, (v) => v?.[i]);
      settled[i] = settledValue(steps[i], size, k, step);
    }
    if (settled.every((c) => c !== undefined)) return settled as number[];
  }
  return settled.map((c) => c ?? NaN);
}

function composedCenteredDiffVector(
  f: (x: number) => ReadonlyArray<number> | undefined,
  x: number,
  k: number,
  step: number
): number[] | undefined {
  if (k <= 1) return centeredDiff8thOrderVector(f, x, step);
  return centeredDiff8thOrderVector(
    (y) => composedCenteredDiffVector(f, y, k - 1, step),
    x,
    step
  );
}

function centeredDiff8thOrderVector(
  f: (x: number) => ReadonlyArray<number> | undefined,
  x: number,
  h: number
): number[] | undefined {
  const samples = [
    f(x - 4 * h),
    f(x - 3 * h),
    f(x - 2 * h),
    f(x - h),
    f(x + h),
    f(x + 2 * h),
    f(x + 3 * h),
    f(x + 4 * h),
  ];
  const first = samples[0];
  if (first === undefined) return undefined;
  const n = first.length;
  if (samples.some((v) => v === undefined || v.length !== n)) return undefined;
  const s = samples as ReadonlyArray<ReadonlyArray<number>>;
  const out: number[] = new Array(n);
  for (let i = 0; i < n; i++)
    out[i] =
      (s[0][i] / 280 -
        (4 * s[1][i]) / 105 +
        s[2][i] / 5 -
        (4 * s[3][i]) / 5 +
        (4 * s[4][i]) / 5 -
        s[5][i] / 5 +
        (4 * s[6][i]) / 105 -
        s[7][i] / 280) /
      h;
  return out;
}

export function centeredDiff8thOrder(
  f: (x: number) => number,
  x: number,
  h = 0.1
) {
  return (
    (f(x - 4 * h) / 280 -
      (4 * f(x - 3 * h)) / 105 +
      f(x - 2 * h) / 5 -
      (4 * f(x - h)) / 5 +
      (4 * f(x + h)) / 5 -
      f(x + 2 * h) / 5 +
      (4 * f(x + 3 * h)) / 105 -
      f(x + 4 * h) / 280) /
    h
  );
}

/**
 *
 * @param f
 * @param x
 * @param dir Direction of approach: > 0 for right, < 0 for left, 0 for both
 * @returns
 */
/**
 * Probe the geometric sample ladder that `extrapolate()` uses for a numeric
 * limit and report how many leading samples are *trustworthy*.
 *
 * `clean` is `Infinity` when the ladder is well-behaved (the common case — no
 * cap needed), or a finite count when the function crosses a floating-point
 * "horizon" before the samples settle:
 *  - a non-finite sample (overflow / `Inf − Inf`): `noValue` is then true, or
 *  - catastrophic cancellation: the magnitude grows to an interior peak and
 *    then collapses to ~0.
 *
 * Beyond that horizon the samples are floating-point garbage. Left unchecked,
 * a collapse to a run of identical `0`s makes `extrapolate` report `err = 0`
 * (perfect "convergence") and return a spurious value — e.g.
 * `lim_{x→∞} (e^{x·e^{−x}/…} − eˣ)/x = −e²`, whose two `eˣ` terms cancel to 0
 * around x ≈ 40 and overflow to `NaN` past x ≈ 710, yielding a wrong `0`.
 * Capping `extrapolate`'s `maxeval` to the clean prefix makes it report
 * non-convergence instead, so `limit()` returns `NaN` (not-evaluable).
 *
 * The schedule here must mirror `extrapolate()` (default `contract = 0.125`,
 * and the `x = 1/u` change of variables for an infinite target).
 */
function reliableLimitSamples(
  f: (x: number) => number,
  x0: number,
  step: number,
  deadline?: number | DeadlineFrame
): { clean: number; noValue: boolean } {
  const CONTRACT = 0.125; // must match extrapolate()'s default contract
  const MAX = 60;
  const inf = !Number.isFinite(x0);
  // The actual argument passed to `f` for a given step `h` (with the `x = 1/u`
  // change of variables for an infinite target, matching extrapolate()).
  const arg = (h: number) => (inf ? 1 / h : x0 + h);

  // A run of (nearly) identical samples can be a real limit, or a
  // floating-point artifact: a function whose numerically-meaningful window is
  // narrower than the ladder spacing reads as a constant because every ladder
  // point lands in an overflow/underflow region (e.g. a denominator with a
  // triple exponential overflows for all x ≳ 2, so f ≈ 0 at x = 1, 8, 64 …
  // while the true value lives near x ≈ 1.5). Corroborate by probing a few
  // points *between* the two ladder steps; the settle is real only if they all
  // match.
  const settleIsReal = (hA: number, hB: number, v: number): boolean => {
    // A generous tolerance: we are separating real fp noise (a converging
    // sequence such as (1+1/x)^x is noisy to ~x·ε near its limit) from a
    // genuinely skipped window (an overflow artifact's true value differs by an
    // O(1) amount, not a few ulps).
    const tol = 1e-2 * Math.max(1, Math.abs(v));
    for (let i = 1; i <= 5; i++) {
      checkDeadline(deadline);
      const y = f(arg(hA * Math.pow(hB / hA, i / 6)));
      if (!Number.isFinite(y) || Math.abs(y - v) > tol) return false;
    }
    return true;
  };

  let h = inf ? 1 / step : step;
  let peak = 0;
  let grew = false;
  let prev = NaN;
  let prev2 = NaN;
  let prevH = NaN;
  for (let k = 1; k <= MAX; k++) {
    // Each rung multiplies the argument by 1/CONTRACT = 8×, so a rung can be
    // arbitrarily expensive (e.g. a compiled Sum with a variable bound):
    // check the evaluation deadline between rungs, like extrapolate() does.
    checkDeadline(deadline);
    const y = f(arg(h));
    if (!Number.isFinite(y)) return { clean: k - 1, noValue: true };
    const a = Math.abs(y);
    if (k === 1) {
      peak = a;
      prev = a;
      prevH = h;
      h *= CONTRACT;
      continue;
    }
    // Settled onto a stable value: trust extrapolate only if a denser probe
    // agrees; otherwise the ladder skipped a narrow window -> not-evaluable.
    if (Math.abs(a - prev) <= 1e-10 * Math.max(1, a)) {
      const clean = settleIsReal(prevH, h, y) ? Infinity : 0;
      return { clean, noValue: false };
    }
    // Grew to an interior peak, then collapsed to ~0: catastrophic cancellation.
    // A regular decay is not a cancellation: `7t/(t²+9)` rises to 0.77, then
    // falls by a near-constant factor at each rung (the `7/t` tail). A
    // cancellation collapses in an irregular way (a jump, a noise value or an
    // exact 0), so it fails the constant-ratio test.
    if (grew && peak > 1e-6 && a < 1e-8 * peak) {
      const r1 = a / prev;
      const r0 = prev / prev2;
      const regular = a > 0 && r1 < 1 && r1 / r0 > 0.5 && r1 / r0 < 2;
      if (!regular) return { clean: k - 1, noValue: false };
    }
    if (a > peak) {
      grew = true;
      peak = a;
    }
    prev2 = prev;
    prev = a;
    prevH = h;
    h *= CONTRACT;
  }
  return { clean: Infinity, noValue: false };
}

/**
 * `iterationBudget` used when compiling an expression for the numeric limit
 * ladder (here and in the symbolic-limit growth probes). The ladder samples
 * at geometrically increasing arguments (8^k up to 8^60 for a limit at ∞), so
 * a compiled `Sum`/`Product` whose bound depends on the limit variable would
 * otherwise run an astronomically long — or, for an infinite bound, endless —
 * uninterruptible loop inside a single sample (the Stage-2 corpus-audit
 * deadline escape: `γ = lim (Hₙ − ln n)` ran unbounded because a compiled
 * sample carries no engine handle, so no enclosing `withTimeLimit` span
 * deadline reaches it — this iteration budget is its only bound). Over-budget
 * samples evaluate to NaN, the ladder's existing
 * "horizon" signal: `reliableLimitSamples` caps the rungs to the clean prefix
 * and Richardson extrapolation converges from those (γ still comes out
 * correct to ~1e-10 from the ≤ 8⁶-term rungs).
 *
 * A compiled `Sum` or `Product` gives that NaN itself. A compiled `Loop` has no
 * value to replace, and throws a `CancellationError`, so the two callers of this
 * budget (`numericLimitValue()` and `numericAt()`) read that error as NaN for a
 * compiled sample. A host that sets the `iterationBudget` compile option itself
 * gets the throw.
 */
export const LIMIT_PROBE_ITERATION_BUDGET = 1e6;

/**
 * The number of starts that `limit()` tries for a target of 0 or ±∞. The last
 * one is 8^20, about 1e18 (its inverse for a target of 0): the limit of a
 * function that varies on a larger scale (`x/(10²⁰ + x)`) is NaN.
 */
const LIMIT_STARTS = 21;

/** A compiled integer operation cannot read its argument exactly. */
export class UnsafeIntegerError extends RangeError {}

/**
 * The limit of `f` at `x`, from above (`dir` > 0), from below (`dir` < 0) or
 * from both sides (0), or `NaN` when the samples do not give one.
 *
 * `accurate` says that each finite sample of `f` is correct to about the last
 * digit of a double, and that a sample which is not is `NaN`. No estimate then
 * needs the tolerance for the samples before a `NaN` that `isConfirmed()` has
 * for machine arithmetic, and only the first 3 starts are tried, because such
 * a sample is expensive.
 */
export function limit(
  f: (x: number) => number,
  x: number,
  dir = 1,
  deadline?: number | DeadlineFrame,
  accurate = false
): number {
  // A call reached through compiled code (`_SYS.limit`) has no deadline of
  // its own: inherit the ambient one (see interruptible.ts).
  deadline ??= getAmbientDeadline();
  if (dir === 0) {
    // Approach from both sides
    const left = limit(f, x, -1, deadline, accurate);
    const right = limit(f, x, 1, deadline, accurate);
    // Two infinite limits agree when they have the same sign.
    if (!Number.isFinite(left) || !Number.isFinite(right))
      return left === right ? left : NaN;
    // Each side is accepted with a relative error of up to 1e-6, so the two
    // sides of a large limit can differ by twice that.
    const magnitude = Math.max(Math.abs(left), Math.abs(right));
    if (Math.abs(left - right) > Math.max(1e-5, 2e-6 * magnitude)) return NaN;
    return (left + right) / 2;
  }

  // The ladder starts at distance 1 from the target. A function that varies on
  // a scale larger than 1 (for example `7t/(t²+9)`, which peaks near t = 3)
  // breaks the Richardson tableau on its first rungs, which lie outside the
  // region where the asymptotic expansion holds. When the estimate is
  // rejected, retry with a start 8 times closer to the target, up to
  // `LIMIT_STARTS` starts. For a finite target other than 0, only 3 starts:
  // closer ones reach the distances where `x + h` rounds to `x`. For 0 and ±∞,
  // the later starts can reach the distances where the terms of the function
  // round, so an estimate from them must also pass `hasNoSuddenDrop()`, and
  // `shiftedStartAgrees()` in every case, because a damped oscillation has more
  // starts to give an estimate by chance.
  // No retry when the first ladder hit a floating-point horizon (overflow or
  // cancellation): a later start would only sample the garbage region.
  // One exception: the function has no finite value at the first or the second
  // sample. That sample can be a pole away from the target (`x^(1/ln x)` at
  // x = 1, for the limit at 0) or outside the domain (`√(1/2 − x)` at x = 1),
  // so the samples closer to the target can still be good. The estimate from
  // these samples has less support, so it must pass `approachesGradually()`.
  // Every other estimate must pass `isConfirmed()`, which is less strict.
  //
  // The ladders and the confirmations share many samples, and a sample can be
  // expensive (an interpreted function, a long sum): each is computed once.
  const samples = new Map<number, number>();
  const sampled = (t: number): number => {
    let y = samples.get(t);
    if (y === undefined) {
      y = f(t);
      samples.set(t, y);
    }
    return y;
  };
  let afterNoValue = false;
  const starts = accurate || (Number.isFinite(x) && x !== 0) ? 3 : LIMIT_STARTS;
  for (let k = 0; k < starts; k++) {
    const scale = 8 ** k;
    const result = limitFromStart(sampled, x, dir, scale, deadline);
    const { value, horizon } = result;
    // Machine samples can stop early, so `isConfirmed()` accepts less.
    const early = horizon && !accurate;
    if (
      !Number.isNaN(value) &&
      (afterNoValue
        ? approachesGradually(sampled, x, dir, value, deadline)
        : isConfirmed(sampled, x, dir, scale, value, early, deadline)) &&
      (k < 3 ||
        (shiftedStartAgrees(sampled, x, dir, scale, value, deadline) &&
          hasNoSuddenDrop(sampled, x, dir, value, deadline)))
    )
      return value;
    if (result.noValueNearStart) afterNoValue = true;
    else if (horizon) return NaN;
  }
  return NaN;
}

/**
 * The ratio between the distances to the target of two consecutive samples in
 * `isConfirmed()` and `approachesGradually()`. No power of it is a power of 8,
 * so these samples are not those of `extrapolate()`.
 */
const CONFIRMATION_FACTOR = 1.9;

/** The number of consecutive samples that must be near the estimate. */
const CONFIRMATION_RUN = 5;

/**
 * Every double from 2^53 up is an even integer, so a function of the parity or
 * of the fractional part of x (`(-1)^⌊x⌋`) is constant on the samples of a
 * limit at ∞ from there.
 */
const INTEGER_HORIZON = 2 ** 53;

/**
 * True when the errors of `f` from the estimate `value` of a limit at ∞ on
 * the side `side` do not drop at the integer horizon. At the distances of
 * `isConfirmed()`, take the last 5 samples below 2^53 and the first one
 * above. Either the error of each sample below is at most 1000 times the
 * error of the sample above, or the errors decrease at each sample by factors
 * that are within a factor of 2 of each other. Errors at the level of rounding
 * count as equal.
 *
 * A run of near samples that ends above the integer horizon can be an
 * oscillation that the doubles there no longer show: `(-1)^⌊x⌋·(1 + 1/√x)`
 * has no limit, but is `1 + 1/√x` on each sample above 2^53. Below the
 * horizon, the error of each sample with an odd `⌊x⌋` is about 2, and above
 * it the error is 1e-8. The error of a function that converges as a power
 * `x^(-p)` decreases by a factor of 1.9^(5p) over these samples, so a limit
 * that converges as `1/x` or slower, also with a damped oscillation
 * (`1 + (2 + (-1)^⌊x⌋)·x^(-1/10)`), keeps its value; a faster power
 * (`(2^60/x)^4`) decreases by the same factor at each sample. An oscillation
 * that is small next to the slow term (`1 + 10⁻⁵·(-1)^⌊x⌋ + x^(-1/4)`) passes
 * these tests, so `oscillationDecreases()` must also accept it.
 */
function settlesBelowIntegerHorizon(
  f: (x: number) => number,
  side: number,
  value: number,
  deadline?: number | DeadlineFrame
): boolean {
  const WINDOW = 5;
  const floor = Math.max(1e-12 * Math.abs(value), Number.MIN_VALUE);
  const sampleError = (k: number): number => {
    checkDeadline(deadline);
    const y = f(side * Math.pow(CONFIRMATION_FACTOR, k));
    return Number.isFinite(y) ? Math.max(Math.abs(y - value), floor) : NaN;
  };
  const first = Math.ceil(
    Math.log(INTEGER_HORIZON) / Math.log(CONFIRMATION_FACTOR)
  );
  if (!oscillationDecreases(f, side, value, deadline)) return false;
  const errors: number[] = [];
  for (let k = first - WINDOW; k <= first; k++) errors.push(sampleError(k));
  // A NaN error, a sample with no value, fails each comparison.
  const above = errors[WINDOW];
  if (errors.slice(0, WINDOW).every((e) => e <= 1000 * above)) return true;
  const ratios = errors.slice(1).map((e, i) => e / errors[i]);
  const smallest = Math.min(...ratios);
  const largest = Math.max(...ratios);
  return largest < 1 && largest <= 2 * smallest;
}

/**
 * True when the oscillation of `f` between neighboring arguments decreases
 * from about 2^18.5 or from about 2^32 to about 2^48 on the side `side` of a
 * limit at ∞, decreases steadily across the last three samples, or is at
 * the level of rounding near 2^48.
 *
 * The oscillation at t is the second difference `f(t) − 2f(t + 1/2) +
 * f(t + 1)`. At each of three samples x, it is computed at t = x, x + 1/2,
 * …, x + 3, and the largest size is kept. A jump of `f` between t and t + 1
 * gives a second difference of the size of the jump, so a jump of ⌊x⌋, of
 * ⌊x/4⌋ or of the fractional part of x is seen: the samples above 2^53 do
 * not show them. The second difference of a smooth function is about
 * `f''(t)/4`, so the slow term of `1 + 10⁻⁸·(-1)^⌊x⌋ + x^(-1/5)` does not
 * hide its jumps, as a first difference would.
 *
 * For a longer period, a second size is the largest of the differences
 * `D(s) − 4·D(s/2)`, with `D(s) = f(x) − 2f(x + s) + f(x + 2s)` and the
 * steps s = 4, 8, 16, … up to |x|/4096. Each step is one more sample. Each
 * of the two sizes must pass the tests below on its own. The term
 * `f''(x)·s²` of a smooth function cancels, and the rest is about
 * `f'''(x)·s³/2`: a second difference would let the slow term of
 * `1 + 10⁻⁵·(-1)^⌊x/16⌋ + 10⁶·x^(-1/4)` at the longest steps near 2^18.5
 * hide the jumps. When `f` takes only two
 * values a and b at the four samples, the size is 0 or at least |a − b|.
 * For a jump of period P (`(-1)^⌊x/16⌋`), it is not 0 at the step P when P
 * is a power of 2. The longest step is 2^6 to 2^8 at the first group of
 * samples, 2^20 to 2^22 at the second and 2^34 to 2^36 at the last, so a
 * period longer than 2^37 can be missed.
 *
 * The rest `f'''(x)·s³/2` of a smooth function whose error `|f(x) − value|` is
 * A is about `3A·(s/x)³` for `1/x`, and more for a higher power. It increases
 * with x up to the scale of the function, which can be near 2^48
 * (`x/(10¹⁴ + x)`), so a size of at most `1024A·(s/x)³` at the step s counts as
 * 0. A jump of period P is also seen at a step near P, where this bound is far
 * below it.
 *
 * The oscillation of a function with a limit goes to 0.
 * `1 + 10⁻⁵·(-1)^⌊x⌋ + x^(-1/4)` has an
 * oscillation of 2·10⁻⁵ at each x, and no limit. A damped oscillation
 * (`1 + (2 + (-1)^⌊x⌋)·x^(-1/10)`) decreases by a factor of about 7 over
 * this range, and `(-1)^⌊x⌋/ln(ln x)` to about 0.74 of its value. Near 2^48
 * the doubles are 1/16 apart, so x + 1/2, …, x + 4 and x + 2s are exact.
 */
function oscillationDecreases(
  f: (x: number) => number,
  side: number,
  value: number,
  deadline?: number | DeadlineFrame
): boolean {
  // 1.9^20 is about 2^18.5, 1.9^35 about 2^32.4 and 1.9^52 about 2^48.2.
  // The sizes at the step 1/2 (`short`) and at the longer steps (`long`) of
  // each of the three samples of a group.
  type Group = { short: number[]; long: number[]; noise: number };
  // A sample with no finite value is NaN, so that each size and the noise
  // computed from it are NaN, and each test fails: an infinite noise would
  // pass `size <= noise`.
  const sample = (t: number): number => {
    const y = f(t);
    return Number.isFinite(y) ? y : NaN;
  };
  const oscillation = (k: number): Group => {
    const short: number[] = [];
    const long: number[] = [];
    let noise = Math.max(1e-12 * Math.abs(value), Number.MIN_VALUE);
    for (let j = k; j < k + 3; j++) {
      const x = side * Math.pow(CONFIRMATION_FACTOR, j);
      const y: number[] = [];
      for (let m = 0; m <= 8; m++) {
        checkDeadline(deadline);
        y.push(sample(x + m / 2));
        noise = Math.max(noise, 1e-12 * Math.abs(y[m]));
      }
      let size = 0;
      for (let m = 0; m + 2 <= 8; m++) {
        // Two first differences, so that 2·f(t + 1/2) does not overflow.
        const d = y[m] - y[m + 1] - (y[m + 1] - y[m + 2]);
        // A sample with no value gives a NaN size, which fails the test.
        size = Math.max(size, Math.abs(d));
      }
      short.push(size);
      // The longer steps s = 4, 8, 16, … up to |x|/4096:
      // −3f(x) + 8f(x + s/2) − 6f(x + s) + f(x + 2s). Each step needs one
      // more sample, f(x + 2s). Written with first differences, so that
      // 8·f(x + s/2) does not overflow.
      let longSize = 0;
      let half = y[4];
      let near = y[8];
      for (let step = 4; step <= Math.abs(x) / 4096; step *= 2) {
        checkDeadline(deadline);
        const far = sample(x + 2 * step);
        noise = Math.max(noise, 1e-12 * Math.abs(far));
        const d = far - near - 5 * (near - half) + 3 * (half - y[0]);
        const smooth =
          1024 * Math.abs(y[0] - value) * Math.pow(step / Math.abs(x), 3);
        // A NaN difference is not smooth: it must reach `longSize`.
        if (!(Math.abs(d) <= smooth))
          longSize = Math.max(longSize, Math.abs(d));
        half = near;
        near = far;
      }
      long.push(longSize);
      if (Number.isNaN(size) || Number.isNaN(longSize)) break;
    }
    return { short, long, noise };
  };
  const groups = new Map<number, Group>();
  const group = (k: number): Group => {
    let g = groups.get(k);
    if (g === undefined) {
      g = oscillation(k);
      groups.set(k, g);
    }
    return g;
  };
  // Each of the two sizes must decrease on its own: a smooth term that
  // decreases at the longer steps (`10¹⁸/(10¹⁰ + x)`) does not hide a
  // constant jump at the step 1/2.
  const decreases = (sizes: (g: Group) => number[]): boolean => {
    const high = group(50);
    const size = Math.max(...sizes(high));
    if (size <= high.noise) return true;
    if (size < 0.9 * Math.max(...sizes(group(20)))) return true;
    if (size < 0.9 * Math.max(...sizes(group(35)))) return true;
    // The amplitude x^0.9/(10¹¹ + x) peaks at 9·10¹¹, past both earlier
    // groups. Require a drop at both steps of the last group and the same
    // 10% drop overall. A missed jump or rounding noise is not evidence.
    const [a, b, c] = sizes(high);
    return c > high.noise && c < b && b < a && c < 0.9 * a;
  };
  return decreases((g) => g.short) && decreases((g) => g.long);
}

/**
 * True when samples at other distances than those of `extrapolate()` confirm
 * the estimate `value`, which `limitFromStart()` found from `scale`.
 *
 * This test rejects an estimate that comes from an oscillation with the same
 * phase at each power of 8 (`(x+1)·cos(πx)/x` at ∞), or from a convergence too
 * slow for the extrapolation (`10 + 1/(ln x − 1)` at 0).
 *
 * Several consecutive samples near the estimate confirm it. "Near" is relative
 * to the variation of the function (the largest distance between a sample and
 * the estimate), because an oscillation can be small next to the value:
 * `10⁵ + (x+1)·cos(πx)/x`.
 *
 * Rounding, an overflow or an iteration budget can leave too few near samples
 * for a correct estimate. An extrapolation from a start that is not a power of
 * 8 then confirms it. Two extrapolations of a logarithmic convergence agree on
 * the same wrong value, so without a horizon this also needs a sample close to
 * the estimate. The samples go as far as those of `extrapolate()`: a small
 * power (`1 + x^0.1` at 0) comes close to its limit, but a smaller one
 * (`1 + x^0.05`) is rejected, as a logarithm is.
 */
function isConfirmed(
  f: (x: number) => number,
  x: number,
  dir: number,
  scale: number,
  value: number,
  horizon: boolean,
  deadline?: number | DeadlineFrame
): boolean {
  const SAMPLES = 195; // 1.9^194 is about 8^60, the last sample of the ladder
  const close = 1e-4 * Math.max(1, Math.abs(value));
  const rounding = 4 * Number.EPSILON * Math.abs(value);
  const side = dir > 0 ? 1 : -1;

  let variation = 0;
  let nearCount = 0;
  let noValueCount = 0;
  let hasValue = false;
  let hasCloseSample = false;
  for (let k = 0; k < SAMPLES; k++) {
    checkDeadline(deadline);
    const distance = Math.pow(CONFIRMATION_FACTOR, k);
    const y = f(Number.isFinite(x) ? x + side / distance : side * distance);
    if (!Number.isFinite(y)) {
      nearCount = 0;
      // After an overflow or an exhausted iteration budget, the samples closer
      // to the target have no value either, and each one can be expensive.
      noValueCount += 1;
      if (hasValue && noValueCount === CONFIRMATION_RUN) break;
      continue;
    }
    hasValue = true;
    noValueCount = 0;
    const error = Math.abs(y - value);
    variation = Math.max(variation, error);
    // For a function with a large scale (`2^200·x` at 0), no sample is close,
    // but the error becomes very small next to the variation.
    if (error <= Math.max(close, 1e-6 * variation)) hasCloseSample = true;
    // Before a horizon the samples can stop early: a sum of n² terms with a
    // budget of 10⁶ stops at n = 1000, where an error of 1/n is still 1e-3.
    // This larger tolerance does not see an oscillation below 2% of the
    // variation.
    const near = horizon ? 2e-2 * variation : Math.min(1e-3 * variation, close);
    nearCount = error <= Math.max(near, rounding) ? nearCount + 1 : 0;
    if (nearCount === CONFIRMATION_RUN) {
      if (!horizon && (x === 0 || !Number.isFinite(x))) {
        // A plateau can end well after the first run. A gradual departure
        // across several scales distinguishes a second transition from an
        // abrupt loss of precision such as (1 + 1/x)^x at the integer horizon.
        const deviation = (j: number) => {
          checkDeadline(deadline);
          const h = CONFIRMATION_FACTOR ** j;
          return f(x === 0 ? side / h : side * h) - value;
        };
        // Cover the remaining ladder sparsely. Fill in the intervening
        // samples only if the function has moved away from the estimate.
        const stride = 8;
        let last: number | undefined;
        for (let j = k + stride; j < SAMPLES; j += stride) {
          const far = deviation(j);
          if (!Number.isFinite(far)) break;
          // A few samples within rounding distance do not establish a
          // plateau if the signal still varies by several ulps.
          if (
            variation <= 1e-4 * Math.abs(value) &&
            Math.abs(far) > Math.max(rounding, near) &&
            Math.abs(far) <= variation
          )
            return false;
          // A damped oscillation can pass near the estimate by chance.
          // Two widely separated samples agreeing to roundoff on a
          // different value contradict that estimate.
          if (
            last !== undefined &&
            Math.abs(far) > close / 100 &&
            Math.abs(far) <= 100 * close &&
            Math.abs(far - last) <= rounding
          )
            return false;
          last = far;
          if (Math.abs(far) <= 100 * close) continue;
          let rising = 0;
          const start = Math.max(k, j - stride - CONFIRMATION_RUN);
          let previous = deviation(start);
          for (let i = start + 1; i <= j; i++) {
            const delta = deviation(i);
            const ratio = delta / previous;
            rising = ratio > 1 && ratio <= 3 ? rising + 1 : 0;
            if (Math.abs(delta) > 100 * close) {
              if (rising >= CONFIRMATION_RUN) return false;
              break;
            }
            previous = delta;
          }
          break;
        }
      }
      return (
        Number.isFinite(x) ||
        distance < INTEGER_HORIZON ||
        settlesBelowIntegerHorizon(f, side, value, deadline)
      );
    }
  }

  if (!hasCloseSample && !horizon) return false;
  // Below the absolute tolerance even unrelated extrapolations agree.
  // With a full ladder available, a small signal must settle relative to
  // its own variation, including when it rides on a constant offset.
  if (
    !horizon &&
    noValueCount === 0 &&
    variation <= close &&
    (x === 0 || !Number.isFinite(x))
  )
    return false;
  // When the first samples are tiny, two unrelated extrapolations can
  // agree within the absolute tolerance. Require support on the tail.
  if (!horizon && (x === 0 || !Number.isFinite(x)) && Math.abs(value) < 1e-6) {
    checkDeadline(deadline);
    const distance = CONFIRMATION_FACTOR ** (SAMPLES - 1);
    const tail = f(x === 0 ? side / distance : side * distance);
    if (
      Number.isFinite(tail) &&
      variation <= 2 * Math.max(1e-5, Math.min(1, Math.abs(tail))) &&
      Math.abs(tail - value) > Math.max(1e-12, 1e-3 * Math.abs(value))
    )
      return false;
  }
  return shiftedStartAgrees(f, x, dir, scale, value, deadline);
}

/**
 * True when an extrapolation from a start next to `scale` gives the estimate
 * `value` again, within its tolerance. The start moves by a factor with no
 * rational power, so that a function of a power of x does not have the same
 * phase again.
 */
function shiftedStartAgrees(
  f: (x: number) => number,
  x: number,
  dir: number,
  scale: number,
  value: number,
  deadline?: number | DeadlineFrame
): boolean {
  const shifted = limitFromStart(f, x, dir, (scale * Math.E) / 2, deadline);
  return Math.abs(shifted.value - value) <= 1e-6 * Math.max(1, Math.abs(value));
}

/**
 * True when samples of `f` toward `x` come near `value` gradually and stay
 * near it for several samples in a row.
 *
 * The samples are not at the powers of 8 that `extrapolate()` uses, so this
 * test rejects an estimate that comes from:
 *  - an oscillation that has the same phase at each power of 8
 *    (`cos(πx)·x/(x−1)` at ∞);
 *  - a convergence too slow for the extrapolation (`5 + 1/ln x` at 0), where
 *    no sample comes near the estimate;
 *  - a cancellation, where the samples jump to the estimate:
 *    `ln(1 + e^(−x))/e^(−x)` goes to 1, but its samples are 0 from x ≈ 37.
 *
 * The test is conservative: a function that converges very fast can be
 * rejected too.
 */
function approachesGradually(
  f: (x: number) => number,
  x: number,
  dir: number,
  value: number,
  deadline?: number | DeadlineFrame
): boolean {
  const SAMPLES = 120;
  const size = Math.max(1, Math.abs(value));
  const near = 1e-5 * size;
  // After a cancellation, the samples equal the estimate to the last digits.
  // A gradual approach does not go from `near` to this level in one sample.
  const rounding = 1e-12 * size;
  const side = dir > 0 ? 1 : -1;

  let previous: number | undefined;
  let count = 0;
  for (let k = 0; k < SAMPLES; k++) {
    checkDeadline(deadline);
    const distance = Math.pow(CONFIRMATION_FACTOR, k);
    const y = f(Number.isFinite(x) ? x + side / distance : side * distance);
    // The samples before the first value are outside the domain.
    if (!Number.isFinite(y) && previous === undefined) continue;
    const error = Number.isFinite(y) ? Math.abs(y - value) : Infinity;
    if (error <= near) {
      const entering = previous !== undefined && previous > near;
      if (entering && error <= rounding) return false;
      count += 1;
      if (count === CONFIRMATION_RUN)
        return (
          Number.isFinite(x) ||
          distance < INTEGER_HORIZON ||
          settlesBelowIntegerHorizon(f, side, value, deadline)
        );
    } else count = 0;
    previous = error;
  }
  return false;
}

/**
 * True when the errors of `f` from the estimate `value` do not drop suddenly at
 * the distances where the terms of `f` can round.
 *
 * Far enough toward the target, `1 + x` rounds to 1 at 0 and `x + 5` to x at ∞.
 * Every sample is then near the same wrong number, 0 for `(eˣ − 1)/x` at 0 and
 * for `(x + 5) − x` at ∞, and an extrapolation from there gives this number. At
 * the distance where the rounding starts to hide the term, the error from this
 * number drops in one step, to 0 or to the size of another term of `f`.
 *
 * The samples go from 1 to about 2^90, with a factor of 1.083 between two of
 * them: `1 + x⁴` rounds to 1 from about 2^13, `cos x` from about 2^26 and
 * `1 + x` from about 2^53. A sudden drop is:
 *  - a change from one sample to the next of more than a quarter of the largest
 *    error on the 40 samples before (a factor of 25 in the distance). For a
 *    smooth function the change is smaller: at most `p/50` for `1/(1 + x^p)`,
 *    and 7% for `exp(-x²)`;
 *  - after which the largest error on 24 samples is below 55% of the
 *    largest error on the preceding 3. A damped oscillation also changes
 *    by large steps, but some of the 24 samples keep a large error.
 */
function hasNoSuddenDrop(
  f: (x: number) => number,
  x: number,
  dir: number,
  value: number,
  deadline?: number | DeadlineFrame
): boolean {
  const PER_FACTOR = 8;
  const WINDOW = 5 * PER_FACTOR;
  const side = dir > 0 ? 1 : -1;
  const rounding = 1e-12 * Math.max(1, Math.abs(value));
  // Signed, so that a change across the estimate has its full size.
  const errors: number[] = [];
  for (let i = 0; i <= 98 * PER_FACTOR; i++) {
    checkDeadline(deadline);
    const distance = Math.pow(CONFIRMATION_FACTOR, i / PER_FACTOR);
    const y = f(Number.isFinite(x) ? x + side / distance : side * distance);
    if (Number.isFinite(y)) errors.push(y - value);
    // Near distance 1, the sample can be a pole or outside the domain.
    else if (distance > 2 ** 20) return false;
  }
  const largest = (from: number, to: number): number =>
    Math.max(...errors.slice(Math.max(0, from), to).map(Math.abs));
  // A second scale can take the function away from an apparent limit.
  // The last samples must still support the estimate.
  if (
    largest(errors.length - 24, errors.length) >
    1e-4 * Math.max(1, Math.abs(value))
  )
    return false;
  for (let i = PER_FACTOR; i < errors.length; i++) {
    const change = Math.abs(errors[i] - errors[i - 1]);
    if (change <= rounding) continue;
    // A pole away from the target gives a narrow peak with opposite
    // signs on its two sides. Rounding loses a term without such a peak.
    const peak = largest(i - 3, i + 2);
    if (
      i + PER_FACTOR < errors.length &&
      errors[i - PER_FACTOR] * errors[i + PER_FACTOR] < 0 &&
      peak >
        3 *
          Math.max(
            Math.abs(errors[i - PER_FACTOR]),
            Math.abs(errors[i + PER_FACTOR])
          )
    )
      continue;
    const before = largest(i - 3, i);
    const after = largest(i, i + 24);
    // A large earlier term can mask the last step into an exact plateau.
    if (after <= rounding && change > before / 2) return false;
    if (change > largest(i - WINDOW, i) / 4 && after < 0.55 * before)
      return false;
  }
  return true;
}

/**
 * The number of rungs of the ladder of `extrapolate()` (`reliableLimitSamples()`
 * probes as many). `limitFromStart()` moves its start toward the target by at
 * most this number of rungs.
 */
const LADDER_RUNGS = 60;

/**
 * The estimate of the limit of `f` at `x` by an extrapolation from the
 * samples at the distances `1/scale`, `1/(8·scale)`, … of `x` (`scale`,
 * `8·scale`, … for an infinite `x`).
 *
 * Each sample has a rounding error of about `ε·|f(t)|`, which the error
 * estimate of `extrapolate()` does not count: it measures only the change
 * between two estimates. When the samples are large next to the limit, the
 * rounding can remove the limit from them, and the rounded samples can be an
 * exact power series with another limit: `1 + 2^60/x` is exactly `2^60/x` at
 * x = 1, 8, 64, …, and the extrapolation gives `0` with an error of `0`. So
 * an estimate is accepted only when `4ε·max|f|` on the samples of the
 * extrapolation is at most `1e-6·max(1, |value|)`, the tolerance of the
 * estimate. Otherwise the start moves to the rung after the last sample that
 * is too large, and the extrapolation runs again from there, `moved` rungs
 * from the first start in total. At more than `LADDER_RUNGS` rungs, there is
 * no estimate.
 */
function limitFromStart(
  f: (x: number) => number,
  x: number,
  dir: number,
  scale: number,
  deadline?: number | DeadlineFrame,
  moved = 0
): { value: number; horizon: boolean; noValueNearStart?: boolean } {
  // `extrapolate()` inverts the step for an infinite target, so a larger step
  // moves the start closer to ∞ and a smaller step closer to a finite target.
  const unit = dir > 0 ? 1 : -1;
  const step = Number.isFinite(x) ? unit / scale : unit * scale;
  // Don't let floating-point overflow/cancellation past the numeric horizon
  // feed `extrapolate` garbage that masquerades as convergence (see
  // `reliableLimitSamples`).
  const { clean, noValue } = reliableLimitSamples(f, x, step, deadline);
  const horizon = Number.isFinite(clean);
  // An extrapolation needs at least two trustworthy samples.
  if (clean < 2) return { value: NaN, horizon, noValueNearStart: noValue };

  const { value, samples } = extrapolateFrom(f, x, step, clean, deadline);
  if (!Number.isFinite(value)) return { value, horizon };

  const noise = (4 * Number.EPSILON) / (1e-6 * Math.max(1, Math.abs(value)));
  let last = -1;
  for (let i = 0; i < samples.length; i++)
    if (noise * Math.abs(samples[i]) > 1) last = i;
  if (last < 0) return { value, horizon };
  // Rounding can hide the limit: extrapolate again, from the rung after the
  // last sample that is too large.
  if (moved + last + 1 > LADDER_RUNGS) return { value: NaN, horizon };
  return limitFromStart(
    f,
    x,
    dir,
    scale * 8 ** (last + 1),
    deadline,
    moved + last + 1
  );
}

/**
 * The estimate of `limitFromStart()` from the samples at `step`, `step/8`, …
 * of `x` (`step`, `8·step`, … for an infinite `x`), of which the first `clean`
 * are trustworthy. `samples` holds the finite samples of the extrapolation that
 * gave `value`, in the order of its rungs: `extrapolate()` evaluates `f` once at
 * each rung, from the start.
 */
function extrapolateFrom(
  f: (x: number) => number,
  x: number,
  step: number,
  clean: number,
  deadline: number | DeadlineFrame | undefined
): { value: number; samples: number[] } {
  const scale = Number.isFinite(x) ? 1 / Math.abs(step) : Math.abs(step);
  let samples: number[] = [];
  const run = (atol?: number): [val: number, err: number] => {
    samples = [];
    return extrapolate(
      (t) => {
        const y = f(t);
        if (Number.isFinite(y)) samples.push(y);
        return y;
      },
      x,
      {
        step,
        deadline,
        ...(atol !== undefined ? { atol } : {}),
        ...(Number.isFinite(clean) ? { maxeval: clean } : {}),
      }
    );
  };
  const [val, err] = run();
  // Reject low-confidence estimates: for an oscillatory or non-convergent
  // function (e.g. sinc at ∞) Richardson extrapolation returns a small but
  // meaningless value with an error estimate of the same order. Converged
  // limits report err ≲ 1e-10 relative; require 1e-6.
  if (!Number.isFinite(val) || err > 1e-6 * Math.max(1, Math.abs(val)))
    return { value: NaN, samples };
  // An accepted estimate whose magnitude is below its own error estimate may
  // be rounding noise around 0 (`7t/(t²+9)` at ∞ gives -2e-22 with an error
  // of 7e-17), or a small limit that the extrapolation did not refine,
  // because its error was already below the default absolute tolerance of
  // `extrapolate()` (1e-16): `1e-20·(1 + 2/t)` gives 1e-20 with an error of
  // 2e-20 after one step. The error measures the change between two
  // estimates, not the rounding noise, so it cannot tell the two apart.
  // Extrapolate again with an absolute tolerance tied to the magnitude of
  // the estimate. If the refined estimate is still below its own error, it
  // has no significant digit: return 0, which is within the error bar of the
  // true limit. Otherwise return the refined estimate (CE-184).
  //
  // The absolute tolerance can also stop the extrapolation of a function with
  // small values (`1e-17·(10 + 2/t)`) before the estimates agree next to the
  // variation of the samples: extrapolate again in this case too.
  //
  // At the first 3 starts of `limit()`, estimates that do not agree are rejected
  // only when `f` leaves its first samples: they can also differ by the noise of
  // a constant. The later starts can be where rounding replaces the value of
  // `f`, so their estimates must agree.
  const agree = (value: number, error: number): boolean =>
    estimatesAgree(samples, value, error) ||
    (scale < 8 ** 3 && !leavesFirstSamples(f, x, step, deadline));
  if (Math.abs(val) < err || !agree(val, err)) {
    const [refined, refinedErr] = run(
      Math.max(Math.abs(val) * 1e-3, Number.MIN_VALUE)
    );
    if (!Number.isFinite(refined)) return { value: 0, samples };
    if (!agree(refined, refinedErr)) return { value: NaN, samples };
    return { value: Math.abs(refined) < refinedErr ? 0 : refined, samples };
  }
  return { value: val, samples };
}

/**
 * True when `f` leaves its first samples: from the first to the third sample of
 * the extrapolation, it only increases or only decreases, and it changes at
 * least as much from the second to the third as from the first to the second.
 *
 * `x/(10¹⁵ + x)` at ∞ does this, and `ln x`. A function that converges changes
 * less and less. The samples of a constant that a cancellation makes noisy
 * (`(1 − cos 2x)/sin²x` at 0) can change more and more, but not in one direction
 * on 9 points.
 */
function leavesFirstSamples(
  f: (x: number) => number,
  x: number,
  step: number,
  deadline?: number | DeadlineFrame
): boolean {
  const POINTS = 4; // the intervals between two samples of the extrapolation
  const values: number[] = [];
  for (let i = 0; i <= 2 * POINTS; i++) {
    checkDeadline(deadline);
    const factor = Math.pow(8, i / POINTS);
    values.push(f(Number.isFinite(x) ? x + step / factor : step * factor));
  }
  const [first, second, third] = [0, POINTS, 2 * POINTS].map((i) => values[i]);
  const direction = Math.sign(third - first);
  let changes = 0;
  for (let i = 1; i < values.length; i++) {
    const change = (values[i] - values[i - 1]) * direction;
    // A NaN change is not in the direction.
    if (!(change >= 0)) return false;
    if (change > 0) changes += 1;
  }
  // The rounding of a function that varies slowly can hide some of the changes.
  if (changes <= POINTS) return false;
  return Math.abs(third - second) >= 0.9 * Math.abs(second - first);
}

/**
 * True when the error estimate `err` of `extrapolate()` is small next to the
 * variation of its `samples`, or at the level of their rounding.
 *
 * The error is the change between two estimates, so an error that is small
 * next to 1 says nothing about a function whose samples are all small, or all
 * close to each other: at x = 1, 8, 64, the values of `x/(10¹⁵ + x)` are
 * 1e-15, 8e-15 and 6.4e-14, the estimates diverge, and the best one, 9e-15, has
 * an error of 8e-15. The limit is 1.
 *
 * An estimate from the first two samples has an error of 8/7 of their
 * difference for every function. When the estimates diverge it is the best one,
 * and the later samples can be much larger (`x³/(10⁴⁵ + x³)`), so it is
 * compared with these two samples only.
 *
 * The factor 1e-3 is below 1/341: the error for `ln x` is its increase from one
 * rung to the next, and a double has a finite value on at most 341 rungs.
 */
function estimatesAgree(samples: number[], value: number, err: number) {
  const [first, second] = samples;
  const fromTwoSamples =
    value === second + (second - first) / 7 && err === Math.abs(value - first);
  const used = fromTwoSamples ? [first, second] : samples;
  const smallest = Math.min(...used);
  const largest = Math.max(...used);
  const rounding =
    4 * Number.EPSILON * Math.max(Math.abs(smallest), Math.abs(largest));
  return err <= Math.max(1e-3 * (largest - smallest), rounding);
}

/**
 * Every rational number exactly once, as a reduced fraction
 * `[numerator, denominator]` with a positive denominator: `0`, then for each
 * height `s = |n| + d` from 2 up, the fractions of that height with their
 * negatives: `0, 1, -1, 1/2, -1/2, 2, -2, 1/3, …`.
 */
export function* cantorEnumerateRationals(): Generator<[number, number]> {
  yield [0, 1];

  for (let s = 2; ; s++) {
    // s = sum of numerator + denominator. The numerator starts at 1: the
    // only fraction with a numerator 0 is `0/1`, which is yielded first.
    for (let n = 1; n < s; n++) {
      const d = s - n;

      // Reduce fraction by skipping if not coprime
      if (gcd(n, d) !== 1) continue;

      yield [n, d];
      yield [-n, d];
    }
  }
}

/**
 * Every non-negative rational number exactly once, as a reduced fraction
 * `[numerator, denominator]`: `0, 1, 1/2, 2, 1/3, 3, …`. The first value is
 * `0`, so a caller that skips the first value enumerates the positive
 * rational numbers.
 */
export function* cantorEnumeratePositiveRationals(): Generator<
  [number, number]
> {
  yield [0, 1];

  for (let s = 2; ; s++) {
    // s = sum of numerator + denominator
    for (let n = 1; n < s; n++) {
      const d = s - n;

      // Reduce fraction by skipping if not coprime
      if (gcd(n, d) !== 1) continue;

      yield [n, d];
    }
  }
}

/**
 * Every complex number with rational real and imaginary parts exactly once,
 * as a pair `[re, im]` of reduced fractions `[numerator, denominator]`.
 *
 * The pairs are enumerated along the diagonals of the grid of indexes of
 * `cantorEnumerateRationals()`: the pair `(r_i, r_j)` comes at the diagonal
 * `i + j`. So every pair of rationals is reached, and none twice:
 * `0, i, 1, -i, 1+i, -1, i/2, 1-i, -1+i, 1/2, …`.
 */
export function* cantorEnumerateComplexNumbers(): Generator<
  [[number, number], [number, number]]
> {
  const rationals: [number, number][] = [];
  const source = cantorEnumerateRationals();
  const rational = (k: number): [number, number] => {
    while (rationals.length <= k) rationals.push(source.next().value!);
    return rationals[k];
  };

  for (let k = 0; ; k++) {
    for (let i = 0; i <= k; i++) yield [rational(i), rational(k - i)];
  }
}

export function* cantorEnumerateIntegers(): Generator<number> {
  yield 0;

  for (let n = 1; ; n++) {
    yield n;
    yield -n;
  }
}

export function* cantorEnumerateNaturalNumbers(): Generator<number> {
  for (let n = 0; ; n++) yield n;
}
