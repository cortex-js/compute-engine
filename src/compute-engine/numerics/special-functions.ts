import { Complex } from 'complex.js';
import type { IComputeEngine as ComputeEngine } from '../global-types.js';
import type { BigNum } from './types.js';
import { BigDecimal } from '../../big-decimal/index.js';
import { fromRaw } from '../../big-decimal/big-decimal.js';
import { fromFixedPoint, sinCos } from '../../big-decimal/transcendentals.js';
import { bitLength, fpln, lnTwoFixed, pow10 } from '../../big-decimal/utils.js';
import { checkDeadline } from '../../common/interruptible.js';
import { bigStieltjesGamma, STIELTJES_MAX_ORDER } from './stieltjes.js';
import { erf, erfc } from './error-functions.js';
import {
  betaRegularizedOutside,
  bigBetaRegularizedOutside,
} from './beta-continuation.js';
import { lambertWNearBranchPoint } from './lambert-w-complex.js';

// The machine kernels of the error functions live in their own module; they
// are re-exported here, where the other special-function kernels are.
export { erf, erfc, erfi, dawson } from './error-functions.js';
// Likewise for the kernels of Ei, li, Si, Ci, Shi and Chi.
export {
  expIntegralEi,
  logIntegral,
  sinIntegral,
  cosIntegral,
  sinhIntegral,
  coshIntegral,
} from './exponential-integrals.js';
import {
  type DD,
  ddAdd,
  ddDiv,
  ddDivD,
  ddMul,
  ddMulD,
  quickTwoSum,
  twoProd,
  twoSum,
} from './double-double.js';
import {
  HURWITZ_MAX_PASSED_TERMS,
  hurwitzZetaComplex,
  hypergeometric2F1Complex,
  polygammaComplex,
  POLYGAMMA_MAX_ORDER,
  POLYLOG_SERIES_MIN_ORDER,
  zetaGeneralizedComplex,
} from './numeric-complex.js';
import {
  bernoulliPolynomialInteger,
  hurwitzZetaNegativeIntegerGaussianParts,
} from './bernoulli.js';

const gammaG = 7;
const lanczos_7_c = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028,
  771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

// const gammaGLn = 607 / 128;
// const gammaPLn = [
//   0.999999999999997, 57.156235665862923, -59.59796035547549, 14.13609797474174,
//   -0.4919138160976202, 0.3399464998481188e-4, 0.4652362892704857e-4,
//   -0.9837447530487956e-4, 0.1580887032249125e-3, -0.21026444172410488e-3,
//   0.2174396181152126e-3, -0.16431810653676389e-3, 0.8441822398385274e-4,
//   -0.261908384015814e-4, 0.3689918265953162e-5,
// ];

export function gammaln(z: number): number {
  // Lanczos (g = 7, 9 coefficients — same table as `gamma()` below) taken in
  // log form:
  //   ln Γ(z) = ln(2π)/2 + (z − 1/2)·ln(t) − t + ln(A(z)),  t = z + g − 1/2
  // Accurate to ~1–2 ulp for all z > 0 (verified against mpmath.loggamma at
  // z ∈ {1.5, 10, 50, 100, 170, 300}). The previous implementation used a
  // 3-term Stirling series after a shift to z ≥ 10, which was only good for
  // ~10.5 digits (Gamma(10) came out as 362880.0000000015), degrading
  // machine gamma(z > 100) and beta for large arguments. (CORRECTNESS P2 #19)
  if (z < 0) return NaN;

  // Exact zeros of ln Γ: Γ(1) = Γ(2) = 1.
  if (z === 1 || z === 2) return 0;

  // Near 0, 1 and 2 the Lanczos form loses digits: it forms z − 1 + i, so a
  // small z loses its low digits (ln Γ(1e−10) had 8 correct digits), and
  // near the zeros at 1 and 2 its absolute error of about 1e−16 is a large
  // relative one. There the Taylor series about 1 is used, with z − 1 and
  // z − 2 exact (Sterbenz):
  //   ln Γ(z) = ln Γ(1 + z) − ln z            (0 < z ≤ ½)
  //   ln Γ(z) = ln Γ(1 + (z − 1))              (½ < z ≤ 3/2)
  //   ln Γ(z) = ln Γ(1 + (z − 2)) + ln(z − 1)  (3/2 < z ≤ 5/2)
  //   ln Γ(z) = ln Γ(1 + (z − 3)) + ln((z − 1)(z − 2))  (5/2 < z ≤ 7/2)
  if (z <= 0.5) return lnGamma1p(z) - Math.log(z);
  if (z <= 1.5) return lnGamma1p(z - 1);
  if (z <= 2.5) return lnGamma1p(z - 2) + Math.log1p(z - 2);
  if (z <= 3.5) {
    const e = z - 3;
    return lnGamma1p(e) + Math.log1p(e) + Math.log(2 + e);
  }

  const zz = z - 1;
  let x = lanczos_7_c[0];
  for (let i = 1; i < gammaG + 2; i++) x += lanczos_7_c[i] / (zz + i);
  const t = zz + gammaG + 0.5;
  return (
    0.5 * Math.log(2 * Math.PI) + (zz + 0.5) * Math.log(t) - t + Math.log(x)
  );
}

/** ζ(k) − 1 for k = 2 … `LN_GAMMA_1P_TERMS`, built on first use. */
let zetaMinusOneTable: number[] | undefined;

/** Terms of `lnGamma1p`: (½)ᵏ/k is below 1e−17 past k = 50. */
const LN_GAMMA_1P_TERMS = 56;

/**
 * ln Γ(1 + e) for |e| ≤ ½, from the Taylor series about 1 (DLMF 5.7.3),
 *   ln Γ(1 + e) = −γe + Σ_{k≥2} (−1)ᵏ ζ(k) eᵏ / k,
 * with ζ(k) = 1 + (ζ(k) − 1) and the 1s summed in closed form,
 * Σ_{k≥2} (−1)ᵏ eᵏ / k = e − ln(1 + e), so the remaining terms shrink like
 * (|e|/2)ᵏ. Accurate to a few ulps relative, also as e → 0.
 */
function lnGamma1p(e: number): number {
  if (zetaMinusOneTable === undefined) {
    zetaMinusOneTable = [0, 0];
    for (let k = 2; k <= LN_GAMMA_1P_TERMS; k++)
      // The direct sum Σ_{n≥2} n^{−k} keeps the relative accuracy that
      // forming ζ(k) − 1 from ζ(k) loses as k grows.
      zetaMinusOneTable.push(zetaMinusOneDirect(k));
  }
  let sum = 0;
  let power = -e; // (−e)ᵏ, from k = 2 after the first step
  for (let k = 2; k <= LN_GAMMA_1P_TERMS; k++) {
    power *= -e;
    const term = (zetaMinusOneTable[k] * power) / k;
    sum += term;
    if (Math.abs(term) < 1e-18 * Math.abs(sum)) break;
  }
  return (1 - EULER_MASCHERONI) * e - Math.log1p(e) + sum;
}

/** ζ(k) − 1 = Σ_{n≥2} n^{−k} in doubles for an integer k ≥ 2, with the tail by Euler–Maclaurin. */
function zetaMinusOneDirect(k: number): number {
  // Σ_{n=2}^{N−1} n^{−k} + N^{1−k}/(k−1) + N^{−k}/2 + k·N^{−k−1}/12
  //   − k(k+1)(k+2)·N^{−k−3}/720 + …; at N = 50 the first term left out,
  // B₈/8!·k(k+1)⋯(k+6)·N^{−k−7}, is below 1e−17 relative for every k ≥ 2.
  const N = 50;
  let sum = 0;
  for (let n = N - 1; n >= 2; n--) sum += Math.pow(n, -k);
  const t = Math.pow(N, -k);
  sum +=
    (N * t) / (k - 1) +
    t / 2 +
    (k * t) / (12 * N) -
    (k * (k + 1) * (k + 2) * t) / (720 * N ** 3) +
    (k * (k + 1) * (k + 2) * (k + 3) * (k + 4) * t) / (30240 * N ** 5);
  return sum;
}

/**
 * Rough estimate of the decimal digit count of `n!`, via `lgamma(n+1)`. A
 * non-finite or negative `n` estimates `Infinity` (there is no exact
 * factorial to size), so a caller that caps exact factorials by their digit
 * count must handle a negative operand before asking.
 */
export function estimatedFactorialDigits(n: number): number {
  if (!Number.isFinite(n) || n < 0) return Infinity;
  if (n < 2) return 1;
  const digits = gammaln(n + 1) / Math.LN10;
  return Number.isFinite(digits) ? digits : Infinity;
}

/**
 * The estimated count of decimal digits of `Binomial(n, k)`, for
 * `0 ≤ k ≤ n − k`. The interpreter (`binomialBigint` in
 * `library/combinatorics.ts`) and the `bigint` compile mode (`bbinomial` in
 * `compilation/bigint-runtime.ts`) both use this function, so that they make
 * the same decision at their size limit.
 *
 * For `n < 2^21` the estimate is `lnΓ(n+1) − lnΓ(k+1) − lnΓ(n−k+1)`. The
 * terms are less than about `3·10^7`, so the subtraction loses almost no
 * precision.
 *
 * For a larger `n`, the subtraction `lnΓ(n+1) − lnΓ(n−k+1)` of two nearly
 * equal values loses precision. When `n > 2^53` and `k` is small, it loses
 * all of it: for `n = 10^100` and `k = 30000` the two terms are equal in
 * double precision and the estimate is about 0, but the result has about
 * 2,878,713 digits. In this range the function uses the Stirling series in
 * a form with no subtraction of nearly equal values. With `m = n − k`:
 * `lnΓ(n+1) − lnΓ(m+1) ≈ (m + 1/2)·(−ln(1 − k/n)) + k·ln(n) − k`, where
 * `ln(1 − k/n)` is computed by `Math.log1p`. The error of this form is less
 * than `1/(12m)`, and `m ≥ n/2 ≥ 2^20`.
 *
 * When `n` is beyond the double range (about `1.8·10^308`) and `k` is not,
 * the function uses the bound `Binomial(n, k) ≤ n^k / k!`, with `ln(n)`
 * computed from the decimal digits of `n`. The bound is an upper bound, and
 * it is larger than the true value by a factor of at most `exp(k²/n)`, which
 * is 1 in double precision in this range: `Binomial(10^400, 1)` estimates
 * 401 digits. A value of `k` beyond the double range estimates `Infinity`.
 */
export function estimatedBinomialDigits(n: bigint, k: bigint): number {
  const nf = Number(n);
  const kf = Number(k);
  if (!Number.isFinite(kf)) return Infinity;
  if (!Number.isFinite(nf)) {
    // `ln(n)` from the count of decimal digits of `n` and its first 15
    // digits, which a double holds exactly.
    const s = n.toString();
    const lnN =
      (s.length - 15 + Math.log10(Number(s.slice(0, 15)))) * Math.LN10;
    const digits = (kf * lnN - gammaln(kf + 1)) / Math.LN10;
    return Number.isFinite(digits) ? digits : Infinity;
  }
  const lnC =
    nf < 2 ** 21
      ? gammaln(nf + 1) - gammaln(kf + 1) - gammaln(nf - kf + 1)
      : (nf - kf + 0.5) * -Math.log1p(-kf / nf) +
        kf * Math.log(nf) -
        kf -
        gammaln(kf + 1);
  const digits = lnC / Math.LN10;
  return Number.isFinite(digits) ? digits : Infinity;
}

const GAMMA_OVERFLOW_THRESHOLD = 171.6243769563027;

/**
 * Taylor coefficients of the entire function 1/Γ(1 + x) = Σ cₖ xᵏ (DLMF
 * 5.7.1, shifted by one): c₀ = 1, c₁ = γ, … The terms up to x²⁶ bring the
 * remainder below 2e−18 for |x| ≤ 1. Each coefficient is the double nearest
 * the coefficient of the exponential of the series
 * ln(1/Γ(1 + x)) = γx + Σₖ≥₂ (−1)ᵏ⁺¹ ζ(k) xᵏ/k (DLMF 5.7.3), computed with
 * ζ(k) and γ to 70 digits.
 */
const RECIPROCAL_GAMMA_1P = [
  1, 0.5772156649015329, -0.6558780715202539, -0.04200263503409524,
  0.16653861138229148, -0.04219773455554433, -0.009621971527876973,
  0.0072189432466631, -0.0011651675918590652, -0.00021524167411495098,
  0.0001280502823881162, -0.00002013485478078824, -0.0000012504934821426706,
  0.000001133027231981696, -2.056338416977607e-7, 6.116095104481416e-9,
  5.002007644469223e-9, -1.18127457048702e-9, 1.0434267116911005e-10,
  7.782263439905071e-12, -3.696805618642206e-12, 5.100370287454476e-13,
  -2.0583260535665066e-14, -5.348122539423018e-15, 1.2267786282382608e-15,
  -1.1812593016974588e-16, 1.1866922547516004e-18,
];

/**
 * Γ(z) for ½ ≤ z < 2, as 1/P(z − 1), with P the Taylor polynomial of
 * 1/Γ(1 + x). z − 1 is exact (Sterbenz), and the error is below 2.5 ulp
 * (maximum near z = 1.97, mean 0.5 ulp). The Lanczos form (g = 7) that this
 * replaces was up to 16 ulp off, from the roundings of its power and
 * exponential.
 */
function gammaHalfToTwo(z: number): number {
  const x = z - 1;
  const c = RECIPROCAL_GAMMA_1P;
  let p = c[c.length - 1];
  for (let k = c.length - 2; k >= 0; k--) p = p * x + c[k];
  return 1 / p;
}

function gammaBalancedProduct(start: number, count: number): number {
  if (count <= 0) return 1;
  if (count === 1) return start;

  const leftCount = count >>> 1;
  return (
    gammaBalancedProduct(start, leftCount) *
    gammaBalancedProduct(start + leftCount, count - leftCount)
  );
}

export function gamma(z: number): number {
  // Γ has a pole at every non-positive integer, and the reflection formula
  // below cannot see it: `Math.sin(Math.PI * z)` is not exactly 0 there
  // (`sin(-2π)` computes as ≈2.4e-16), so Γ(−2) came back as the finite
  // 6413262697001887 instead of a pole. A pole has no real value, which the
  // real lane spells `NaN` — the same projection `_SYS.factorial` already
  // applies at a negative integer, and the same one the interpreter's `~oo`
  // takes when it reaches a real-emitting compile target.
  if (z <= 0 && Number.isInteger(z)) return NaN;
  // `sinPi()`, not `Math.sin(Math.PI * z)`: near a negative integer the
  // rounding of the product is a large relative error of the small sine
  // (Γ(−10.000000001) was off by 1.5e-7).
  if (z < 0.5) {
    const g = gamma(1 - z);
    // Γ(1 − z) overflows past z ≈ −170.6 while Γ(z) can still be a normal
    // double (Γ(−170.9999) = −8.06e-306 came out as −0): take it in log form.
    if (g === Infinity) {
      const [lnAbs, sign] = lnGammaSigned(z);
      return sign * Math.exp(lnAbs);
    }
    return Math.PI / (sinPi(z) * g);
  }
  if (z > GAMMA_OVERFLOW_THRESHOLD) return Infinity;
  // Positive integer: Γ(z) = (z-1)!, exact as a product of doubles
  // (bit-exact through 18!, correctly rounded beyond).
  if (Number.isInteger(z)) return gammaBalancedProduct(1, z - 1);
  if (z >= 2) {
    const shift = Math.floor(z) - 1;
    const residue = z - shift;
    const gammaResidue = gammaHalfToTwo(residue);
    const product = gammaBalancedProduct(residue, shift);
    if (Number.isFinite(product)) return gammaResidue * product;
    // Near the threshold the product `residue·…·(z − 1)` can overflow while
    // Γ(z) does not, because Γ(residue) < 1 for a residue in (1, 2):
    // Γ(171.624) ≈ 1.794e308 but the product is ≈ 2.0e308. Apply Γ(residue)
    // before the last factor. The first `shift − 1` factors are at most
    // Γ(z)/(Γ(residue)·(z − 1)) < 1.2e306, so they do not overflow.
    return gammaResidue * gammaBalancedProduct(residue, shift - 1) * (z - 1);
  }
  return gammaHalfToTwo(z);
}

/**
 * The binomial coefficient `C(n, k) = Γ(n+1)/(Γ(k+1)·Γ(n−k+1))` for machine
 * numbers. It gives the same values as the interpreter's `Binomial`
 * (`evaluateBinomial()` in `library/combinatorics.ts`) on the real line:
 *
 * - Integer `n` and `k`, any sign:
 *   - `k < 0` gives `0`, because `1/Γ(k+1)` is `0` at a pole of `Γ`. The
 *     exception is a negative `n` with `n ≥ k`: there `Γ(n+1)` is a pole too,
 *     the two poles cancel, and the value is `(−1)^(n−k)·C(−k−1, −n−1)`
 *     (`C(−3, −5) = 6`).
 *   - `n < 0 ≤ k` gives `(−1)^k·C(k−n−1, k)` (`C(−3, 2) = 6`).
 *   - `0 ≤ n < k` gives `0`.
 *   The product loop divides out a common factor at each step, so the result
 *   is exact while it is below 2^53. The loop stops when the value overflows
 *   to `Infinity`, so a large `n` does not make it run long.
 * - A non-integer operand: `0` when a denominator factor is on a pole
 *   (`k` or `n − k` a negative integer), `Infinity` when only the numerator
 *   `Γ(n+1)` is on a pole (the float spelling of the interpreter's `~oo`,
 *   the same spelling `_SYS.gamma` uses), otherwise the Γ ratio. When the
 *   ratio overflows, it is computed in log form with the sign of each Γ
 *   factor.
 * - An infinite operand gives the interpreter's limit: `C(±∞, 0) = 1`,
 *   `C(+∞, k>0) = +∞`, `C(+∞, k<0) = 0`, `C(−∞, k) = (−1)^k·∞` for an integer
 *   `k ≥ 1`, `C(n, ±∞) = 0` for `n > −1`. A form with no limit, and a `NaN`
 *   operand, give `NaN`.
 */
export function binomial(n: number, k: number): number {
  if (Number.isNaN(n) || Number.isNaN(k)) return NaN;
  // A negative integer `k` makes `C(n, k)` zero for every non-integer `n`,
  // infinite ones included. Integer `n` is handled below, where the poles of
  // `Γ(n+1)` can cancel.
  if (Number.isInteger(k) && k < 0 && !Number.isInteger(n)) return 0;

  const nFinite = Number.isFinite(n);
  const kFinite = Number.isFinite(k);
  if (!nFinite || !kFinite) {
    if (!nFinite && !kFinite) return NaN;
    if (!nFinite) {
      if (k === 0) return 1;
      if (n > 0) return k > 0 ? Infinity : 0;
      // `−∞`: only an integer `k ≥ 1` has a limit (the polynomial branch).
      if (!Number.isInteger(k)) return NaN;
      return k % 2 === 0 ? Infinity : -Infinity;
    }
    // `k` is infinite.
    return n > -1 ? 0 : NaN;
  }

  if (Number.isInteger(n) && Number.isInteger(k)) {
    // The two branches below compute `C(m, j)` as `C(m, min(j, m − j))`,
    // with `j` and `m − j` both formed from `n` and `k`, not from `m`: past
    // 2⁵³ the sum `m` is rounded, and `C(m, j)` with a rounded `m` and
    // `j = m` is 1, where `C(−2, 10²⁰) = C(10²⁰ + 1, 10²⁰) = 10²⁰ + 1`.
    if (k < 0) {
      if (n >= 0 || n < k) return 0;
      const inner = binomial(-k - 1, Math.min(-n - 1, n - k));
      // The parity of n − k from those of n and k, which `%` gives exactly:
      // n − k itself can be rounded to an even double (−3 − (−10²⁰)).
      return Math.abs(n % 2) === Math.abs(k % 2) ? inner : -inner;
    }
    if (n < 0) {
      const inner = binomial(k - n - 1, Math.min(k, -n - 1));
      return k % 2 === 0 ? inner : -inner;
    }
    if (k > n) return 0;
    const kk = Math.min(k, n - k);
    // After step `i`, `result` is `C(n − kk + i, i)`, an integer. The steps
    // run in two stages over the same `i`.
    let result = 1;
    let i = 1;
    // First stage: `result · (n − kk + i)` is `i · C(n − kk + i, i)`, so `i`
    // divides it, and both the product and the quotient are exact while the
    // product is a safe integer. A true product of 2⁵³ or more rounds to 2⁵³
    // or more, so the test below never lets an inexact product through.
    for (; i <= kk; i++) {
      const p = result * (n - kk + i);
      if (p > Number.MAX_SAFE_INTEGER) break;
      result = p / i;
    }
    // Second stage, once the product is past 2⁵³: dividing `i` by
    // `g = gcd(result, i)` first keeps the product at the size of the next
    // value, so no intermediate exceeds the final value.
    for (; i <= kk; i++) {
      let a = result;
      let b = i;
      while (b !== 0) [a, b] = [b, a % b];
      const g = a;
      result = (result / g) * ((n - kk + i) / (i / g));
      if (!Number.isFinite(result)) return result;
    }
    return result;
  }

  // At least one non-integer operand: first the poles of the Γ factors.
  // A negative integer `n` is tested before `n − k`: with an integer `n` the
  // operand `k` is not an integer, so `n − k` is not one either, but for
  // |n| ≥ 2^53 the float subtraction `n − k` rounds to an integer.
  if (Number.isInteger(k) && k < 0) return 0;
  if (Number.isInteger(n) && n < 0) return Infinity;
  // With an integer `k` and a non-integer `n`, `n − k` is not an integer: a
  // rounded `n − k` that is one is not a pole (`C(−51.999999999999986, 87)`
  // came out as `0`, for −2.1e38).
  if (!Number.isInteger(k) && Number.isInteger(n - k) && n - k < 0) return 0;
  // A small non-negative integer `k`: the falling factorial
  // `n(n−1)⋯(n−k+1)/k!`, which is what the interpreter and the GPU targets
  // expand to. It has no pole, and it is more accurate than the Γ ratio
  // for a negative `n`, where `Γ` goes through the reflection formula.
  if (Number.isInteger(k) && k <= 100) {
    let product = 1;
    for (let i = 0; i < k; i++) product *= (n - i) / (i + 1);
    return product;
  }
  // The Γ ratio, when each factor is a finite, non-zero double. A factor
  // that overflows to `Infinity` or underflows to `0` makes the quotient
  // `NaN`, `±Infinity` or a false `0` (`C(51.19, −162.95)` ≈ 3.1e-54 came out
  // as `0`: `Γ(215.1)` overflows while `Γ(−161.95)` does not).
  // Only for three positive Γ arguments: a negative one is reflected, and
  // `n − k + 1` is the rounded difference, so near a pole its distance to
  // the pole has no correct digits (`C(−15.000000000000016, 141)` was off by
  // 78%). The reflected forms below take the sines from exact remainders.
  const positiveArguments = n + 1 > 0 && k + 1 > 0 && n - k + 1 > 0;
  const gN = positiveArguments ? gamma(n + 1) : NaN;
  const gK = positiveArguments ? gamma(k + 1) : NaN;
  const gNK = positiveArguments ? gamma(n - k + 1) : NaN;
  const usable = (g: number) => Number.isFinite(g) && Math.abs(g) > 1e-280;
  if (usable(gN) && usable(gK) && usable(gNK)) {
    // The product of the two denominator factors can overflow although each
    // factor is finite (`Γ(0.5)·Γ(171.6)` for `C(170.1, −0.5)` ≈ 0.0432).
    // The quotient is then a false `0`, so the log form below is used. A
    // quotient that underflows to `0` also goes to the log form.
    const d = gK * gNK;
    const r = gN / d;
    if (Number.isFinite(d) && Number.isFinite(r) && r !== 0) return r;
  }
  // A negative non-integer `n + 1`: `Γ(n+1)` and one of the two denominator
  // factors are reflected (`Γ(x) = π/(sin(πx)·Γ(1−x))`), which gives a
  // coefficient whose `Γ` arguments are positive, as `bigBinomialLogForm()`
  // does:
  // - for `k > n + 1`, `C(n, k) = sin(π(n−k))/sin(πn) · C(k−n−1, k)`;
  // - for `k < n + 1`, `C(n, k) = sin(πk)/sin(πn) · C(−k−1, n−k)`.
  // The sum `lnΓ(n+1) − lnΓ(k+1) − lnΓ(n−k+1)` of the three log-Γ values
  // cancelled: two of them are near `|n|·ln|n|`, so for `|n| ≈ 10¹⁵` the
  // result lost all but three digits (`C(−10¹⁵ − 0.5, 0.25)` was 2980.96,
  // for 4386.96…). The positive coefficient pairs its log-Γ values without
  // cancellation (`lnGammaRatio()`). The sines are computed from exact
  // remainders (`sinPi()`, `sinPiOfDifference()`).
  if (n + 1 < 0) {
    // `k = n + 1`: `Γ(n−k+1) = Γ(0)` is a pole, and `C(n, k)` is `0`.
    if (!(k > n + 1) && !(k < n + 1)) return 0;
    const [ratio, m, j] =
      k > n + 1
        ? [sinPiOfDifference(n, k) / sinPi(n), k - n - 1, k]
        : [sinPi(k) / sinPi(n), -k - 1, n - k];
    const inner = binomial(m, j);
    if (Number.isFinite(inner) && Math.abs(inner) >= MIN_NORMAL)
      return ratio * inner;
    // The positive coefficient overflowed (or underflowed) while the
    // product with the sine ratio can be in range: |sin(πn)| is as small as
    // 1e-14 near an integer n. Combine them in log form
    // (`C(−426.1545291590769, 635.8454312348206)` = −1.18e305 came out as
    // −Infinity).
    const [factor, log] = binomialLogForm(m, j);
    const scale = ratio * factor;
    return Math.sign(scale) * Math.exp(log + Math.log(Math.abs(scale)));
  }
  const [factor, log] = binomialLogForm(n, k);
  return factor * Math.exp(log);
}

/**
 * `C(n, k)` as `factor·exp(log)` for `n + 1 > 0`, off the poles of the
 * denominator factors, with `|factor| ≤ 1`. The caller multiplies the two,
 * or combines them in log form when `exp(log)` is outside the double range.
 */
function binomialLogForm(n: number, k: number): [number, number] {
  // `Γ(n+1) > 0`. A negative `j`, where `j` is `k` or `n − k` (not an
  // integer; `C(n, k) = C(n, n − k)`), uses the reflection formula
  // `1/Γ(j+1) = sin(π(j+1))·Γ(−j)/π`, as `bigBinomialLogForm()` does, so
  // that `C(n, k) = sin(π(j+1))/π · Γ(n+1)·Γ(−j)/Γ(n−j+1)`. The three `Γ`
  // arguments are positive, and `n − j + 1` is the sum of the other two: it
  // is paired with the larger of them (`lnGammaRatio()`). The reflection of
  // `Γ(j+1)` alone took the sine of the rounded product `π·(j+1)`, which
  // has no correct digits for a large `|j|` (`C(0.5, −10¹⁵ − 0.25)` and
  // `C(0.5, 10¹⁵ + 0.75)` were 3 times their value), and the pairing with
  // `Γ(j+1)` rounded `j/(n+1−j)` to `−1`. The sine is computed from exact
  // remainders (`sinPi()`, `sinPiOfDifference()`).
  if (k < 0 || n - k < 0) {
    const j = k < 0 ? k : n - k;
    const sine = k < 0 ? sinPi(k) : sinPiOfDifference(n, k);
    // `n − j + 1`, formed without the rounded `n − k`.
    const sum = k < 0 ? n - k + 1 : k + 1;
    const small = Math.min(n + 1, -j);
    return [-sine / Math.PI, gammaln(small) - lnGammaRatio(sum, small)];
  }
  // The numerator is paired with the larger denominator argument, because
  // their log-Γ values are close and their difference must be computed
  // without cancellation (`lnGammaRatio()`).
  const [small, large] = k < n - k ? [k, n - k] : [n - k, k];
  const [lnSmall, signSmall] = lnGammaSigned(small + 1);
  const logValue = lnGammaRatio(n + 1, small) - lnSmall;
  return [signSmall * gammaSign(large + 1), logValue];
}

/**
 * `sin(πx)` for a finite double `x`, computed from the remainder
 * `r = x − m`, where `m` is the integer nearest to `x`:
 * `sin(πx) = (−1)^m·sin(πr)`, with `|r| ≤ ½`. The subtraction is exact for
 * every double, so the result has correct digits for any `|x|`, and it is
 * exactly `0` at an integer. `Math.sin(Math.PI·x)` has an absolute error of
 * about `10⁻¹⁶·|x|` (the rounding of the product), which is a large relative
 * error of a small result. The parity of `m` is exact: `%` is exact, and
 * every double above 2⁵³ is even.
 */
export function sinPi(x: number): number {
  const m = Math.round(x);
  const s = Math.sin(Math.PI * (x - m));
  return m % 2 === 0 ? s : -s;
}

/**
 * `sin(π(a − b))` for finite doubles `a` and `b`, computed from their exact
 * remainders `ra = a − ma` and `rb = b − mb` (see `sinPi()`):
 * `sin(π(a − b)) = (−1)^(ma − mb)·sin(π(ra − rb))`. The difference `a − b`
 * is rounded when `|a|` or `|b|` is large, and its sine then has no correct
 * digits. The difference `ra − rb` is exact when it is small, which is
 * where the sine is small.
 */
function sinPiOfDifference(a: number, b: number): number {
  const ma = Math.round(a);
  const mb = Math.round(b);
  const s = sinPi(a - ma - (b - mb));
  return (ma % 2 === 0) === (mb % 2 === 0) ? s : -s;
}

/** The sign of `Γ(x)` for a real `x` that is not a pole. */
function gammaSign(x: number): number {
  if (x > 0) return 1;
  // For x < 0, Γ(x) is negative on (−1, 0), positive on (−2, −1), and so on.
  return Math.floor(x) % 2 === 0 ? 1 : -1;
}

/**
 * `[ln|Γ(x)|, sign(Γ(x))]` for a real `x` that is not a pole. A negative `x`
 * uses the reflection formula `Γ(x) = π / (sin(πx)·Γ(1 − x))`.
 */
function lnGammaSigned(x: number): [number, number] {
  if (x > 0) return [gammaln(x), 1];
  const s = sinPi(x);
  return [
    Math.log(Math.PI) - Math.log(Math.abs(s)) - gammaln(1 - x),
    gammaSign(x),
  ];
}

/**
 * `ln|Γ(x)|` for a real `x`: `GammaLn` on the real axis. `gammaln` alone
 * is NaN for x < 0; a negative x reflects (`lnGammaSigned`), and a
 * non-positive integer is a pole, where ln|Γ| is `+∞`. NaN stays NaN.
 */
export function lnAbsGamma(x: number): number {
  if (x === 0) return Infinity;
  if (x > 0 || Number.isNaN(x)) return gammaln(x);
  if (x === -Infinity) return NaN;
  if (x === Math.floor(x)) return Infinity;
  return lnGammaSigned(x)[0];
}

/**
 * `ln|Γ(a)| − ln|Γ(a − d)|` for `a > 0`, where the result's sign factor
 * `sign(Γ(a − d))` is applied by the caller (`gammaSign()`).
 *
 * When `a` and `a − d` are both large, the two log-Γ values are nearly equal,
 * and subtracting them loses most digits (for `a = 10⁶`, `d = 0.5` the
 * result is off in the 10th digit; for `a = 10³⁰⁰` it is `0`, because `a` and
 * `a − d` are the same double). The Stirling series of the difference avoids
 * this. With `b = a − d`:
 *
 *   `lnΓ(a) − lnΓ(b) = (b − ½)·ln(1 + d/b) + d·(ln a − 1) + S(a) − S(b)`
 *
 * where `S` is `stirlingCorrection`. `d` enters directly, never as the rounded
 * difference `a − b`.
 */
function lnGammaRatio(a: number, d: number): number {
  const b = a - d;
  if (a >= STIRLING_MIN && b >= STIRLING_MIN)
    return (
      (b - 0.5) * Math.log1p(d / b) +
      d * (Math.log(a) - 1) +
      stirlingCorrection(a) -
      stirlingCorrection(b)
    );
  return gammaln(a) - lnGammaSigned(b)[0];
}

/** The smallest argument of `stirlingCorrection`. */
const STIRLING_MIN = 100;

/**
 * `S(x) = lnΓ(x) − [(x − ½)·ln x − x + ½·ln 2π]`, the Stirling correction, for
 * `x ≥ STIRLING_MIN`: `1/(12x) − 1/(360x³) + 1/(1260x⁵)`. The truncation error
 * is below 1/(1680·x⁷), under 1e-17.
 */
function stirlingCorrection(x: number): number {
  const x2 = x * x;
  return (1 / 12 - (1 / 360 - 1 / (1260 * x2)) / x2) / x;
}

/** `pochhammer()` multiplies the factors for an integer `k` with `|k|` up to
 *  this bound, the cap of the interpreter's explicit product
 *  (`SYMBOLIC_EXPANSION_CAP` of `library/combinatorics.ts`). Past it both take
 *  the Γ ratio, which has no value where `a` and `a + k` are both poles. */
const POCHHAMMER_PRODUCT_LIMIT = 20;

/**
 * `Γ(a + k)/Γ(a)` for finite reals, neither argument a pole of Γ.
 *
 * The quotient of the two values, when each is a finite double that has not
 * underflowed. Otherwise the exponential of the difference of the two log-Γ
 * values: two negative arguments are reflected first
 * (`Γ(x) = π/(sin(πx)·Γ(1 − x))`), and two arguments from 100 take the
 * Stirling series of the difference (`lnGammaRatio()`), so neither case
 * subtracts two large logarithms. In the remaining case (one argument below
 * 100, and the other past the range of `gamma()`) the relative error is about
 * `|ln Γ|·2⁻⁵³`: 1e-13 where the larger argument is 200.
 */
function gammaShiftQuotient(a: number, k: number): number {
  const s = a + k;
  const gs = gamma(s);
  const ga = gamma(a);
  const usable = (g: number) => Number.isFinite(g) && Math.abs(g) > 1e-280;
  if (usable(gs) && usable(ga)) return gs / ga;
  if (s < 0 && a < 0)
    return (sinPi(a) / sinPi(s)) * gammaShiftQuotient(1 - s, k);
  if (s >= 100 && a >= 100)
    return Math.exp(k > 0 ? lnGammaRatio(s, k) : -lnGammaRatio(a, -k));
  const [lnS, signS] = lnGammaSigned(s);
  const [lnA, signA] = lnGammaSigned(a);
  return signS * signA * Math.exp(lnS - lnA);
}

/**
 * The rising factorial `(a)_k = Γ(a + k)/Γ(a)` of reals, the interpreter's
 * `Pochhammer` on doubles (`evaluatePochhammer()` of
 * `library/combinatorics.ts`):
 * - an integer `k` with `|k| ≤ 20`: the product `a(a + 1)⋯(a + k − 1)`, or
 *   `1/((a − 1)(a − 2)⋯(a + k))` for `k < 0`; +∞ where a factor of the
 *   denominator is 0;
 * - otherwise the Γ ratio: 0 where `a` is a pole of Γ (a non-positive
 *   integer), +∞ where `a + k` is one (the interpreter's unsigned `~oo`), and
 *   NaN where both are (the interpreter leaves the call unevaluated);
 * - an infinite operand: the limits of `pochhammerValueAtInfinity()`, NaN
 *   where there is none.
 */
export function pochhammer(a: number, k: number): number {
  if (Number.isNaN(a) || Number.isNaN(k)) return NaN;
  if (!Number.isFinite(a) || !Number.isFinite(k)) {
    if (!Number.isFinite(a) && !Number.isFinite(k)) return NaN;
    if (!Number.isFinite(a)) {
      if (k === 0) return 1;
      if (a > 0) return k > 0 ? Infinity : 0;
      if (!Number.isInteger(k)) return NaN;
      if (k < 0) return 0;
      return k % 2 === 0 ? Infinity : -Infinity;
    }
    if (a <= 0 && Number.isInteger(a)) return 0;
    if (k < 0) return NaN;
    return gammaSign(a) * Infinity;
  }
  if (Number.isInteger(k) && Math.abs(k) <= POCHHAMMER_PRODUCT_LIMIT) {
    let product = 1;
    for (let i = 0; i < k; i++) product *= a + i;
    if (k >= 0) return product;
    for (let i = 1; i <= -k; i++) product *= a - i;
    return product === 0 ? Infinity : 1 / product;
  }
  const aPole = a <= 0 && Number.isInteger(a);
  const sPole = a + k <= 0 && Number.isInteger(a + k);
  if (aPole) return sPole ? NaN : 0;
  if (sPole) return Infinity;
  return gammaShiftQuotient(a, k);
}

/**
 * Exponential integral E₁(z) = Γ(0, z) = ∫_z^∞ e^{−t}/t dt, for real z > 0.
 *
 * Power series (DLMF 6.6.2) for small z, Legendre continued fraction
 * (NR §6.3, the n = 1 case of Eₙ) for z ≳ 1.5. Returns NaN for z ≤ 0
 * (E₁ is complex on the negative real axis — the complex kernel handles it).
 */
function e1Real(z: number): number {
  if (z <= 0) return NaN;
  if (z < 1.5) {
    // E₁(z) = −γ − ln z − Σ_{k≥1} (−z)^k/(k·k!)
    let sum = 0;
    let term = 1; // (−z)^k/k!, updated in the loop
    for (let k = 1; k < 200; k++) {
      term *= -z / k;
      const add = -term / k;
      sum += add;
      if (Math.abs(add) < 1e-18) break;
    }
    return -EULER_GAMMA - Math.log(z) + sum;
  }
  // E₁(z) = e^{−z}·CF,  CF = 1/(z+1 − 1²/(z+3 − 2²/(z+5 − …)))  (Lentz)
  const tiny = 1e-300;
  let b = z + 1;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 200; i++) {
    const a = -i * i;
    b += 2;
    d = a * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + a / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-16) break;
  }
  return h * Math.exp(-z);
}

/** Lower incomplete gamma γ(s, z), real, z > 0, s NOT a non-positive integer.
 *  Tricomi series: γ(s,z) = z^s e^{−z} Σ_{k≥0} z^k / (s)_{k+1}. */
function lowerGammaSeriesReal(s: number, z: number): number {
  let term = 1 / s; // k = 0 term
  let sum = term;
  for (let k = 1; k < 1000; k++) {
    term *= z / (s + k);
    sum += term;
    if (Math.abs(term) < Math.abs(sum) * 1e-17) break;
  }
  return Math.exp(s * Math.log(z) - z) * sum;
}

/** Consecutive Lentz factors within `GAMMA_CF_EPSILON` of 1 that end the
 *  Legendre continued fraction. One factor near 1 can be a lull before the
 *  fraction moves again; three in a row cannot. */
const GAMMA_CF_CONSECUTIVE = 3;

/** A Lentz factor this close to 1 adds nothing the double carries (4 ulp). */
const GAMMA_CF_EPSILON = 4 * Number.EPSILON;

/** Iteration cap of the Legendre continued fraction. It needs on the order of
 *  √s iterations near z = s + 1 (about 300 at s = 10⁵), so the cap covers
 *  s ≲ 10⁶; past it the fraction declines (NaN) instead of answering with a
 *  value that has not converged. */
const GAMMA_CF_MAX_ITERATIONS = 5000;

/** The Legendre continued fraction of the upper incomplete gamma (DLMF 8.9.2,
 *  modified Lentz): Γ(s, z) = z^s e^{−z} · (this value), with
 *    1 / (z+1−s − 1·(1−s) / (z+3−s − 2·(2−s) / (z+5−s − …))).
 *  Converges for every real s and z > 0, and it keeps the tail's relative
 *  precision where Γ(s) − γ(s, z) and 1 − P(s, z) cancel: Q(500, 911.6) =
 *  1e-50 is 1 − P to no digit at all. NaN when the cap is reached. */
function upperGammaCFValue(s: number, z: number): number {
  let b = z + 1 - s;
  let c = 1 / GAMMA_FPMIN;
  let d = 1 / b;
  let h = d;
  let settled = 0;
  for (let i = 1; i <= GAMMA_CF_MAX_ITERATIONS; i++) {
    const an = -i * (i - s);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < GAMMA_FPMIN) d = GAMMA_FPMIN;
    c = b + an / c;
    if (Math.abs(c) < GAMMA_FPMIN) c = GAMMA_FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    settled = Math.abs(del - 1) < GAMMA_CF_EPSILON ? settled + 1 : 0;
    if (settled >= GAMMA_CF_CONSECUTIVE) return h;
  }
  return NaN;
}

/** Upper incomplete gamma Γ(s, z), real, via the Legendre continued
 *  fraction (NR §6.2 gcf); valid for z ≳ s and any real s. */
function upperGammaCFReal(s: number, z: number): number {
  return Math.exp(s * Math.log(z) - z) * upperGammaCFValue(s, z);
}

/** Upper incomplete gamma Γ(s, z) for s a non-positive integer, real z > 0,
 *  via downward recurrence Γ(s−1,z) = (Γ(s,z) − z^{s−1} e^{−z})/(s−1) seeded
 *  by Γ(0, z) = E₁(z). The Γ(s) − γ(s,z) split is unusable here (Γ(s) is a
 *  pole), and the continued fraction converges slowly for small z. */
function upperGammaNegIntReal(s: number, z: number): number {
  let g = e1Real(z); // Γ(0, z)
  const emz = Math.exp(-z);
  for (let cur = 0; cur > s; cur--)
    g = (g - Math.pow(z, cur - 1) * emz) / (cur - 1);
  return g;
}

/** Below this z the Legendre continued fraction does not converge in its
 *  iteration cap for a non-integer s < −1 (Γ(−1.5, 10⁻³) was off by 1e-5), and
 *  Γ(s) − γ(s, z) is not available either (z < s + 1 fails for s < −1), so
 *  Γ(s, z) is shifted up to −1 < s < 0 instead. At z ≥ 1 the fraction is
 *  accurate, and the shift would subtract nearly equal terms. */
const UPPER_GAMMA_SHIFT_LIMIT = 1;

/** The shift to −1 < s < 0 runs floor(−s) steps, so it is used only up to
 *  this order. Past the cap the Legendre continued fraction answers as
 *  before. For such orders the value overflows the double range for z below
 *  about 0.8, and the fraction is accurate above it: measured against mpmath
 *  at s = −4096.5, z = 0.9, 0.99, 0.999, the relative error is below 1e-14. */
const UPPER_GAMMA_SHIFT_MAX_ORDER = 4096;

/** Upper incomplete gamma Γ(s, z), real, non-integer s < −1 and
 *  0 < z < UPPER_GAMMA_SHIFT_LIMIT. Starts from Γ(s + n, z) with
 *  −1 < s + n < 0 and applies Γ(a − 1, z) = (Γ(a, z) − z^{a−1} e^{−z})/(a − 1)
 *  (DLMF 8.8.2) n times. For z < 1 the subtracted term z^{a−1}e^{−z} exceeds
 *  Γ(a, z) ≈ z^{a}/(−a), so there is no cancellation. The base Γ(s + n, z)
 *  keeps its precision also next to the poles 0 and −1 of Γ (the small-order
 *  and the a + 1 recurrence branches of `incompleteGammaUpper`); the complex
 *  kernel that answered within 0.05 of a pole returned NaN for large orders.
 *  Measured against mpmath on 2,423 points within 0.05 of a pole, s down to
 *  −301, 10⁻¹² ≤ z < 1: relative error below 7.4e-14, and every overflow is
 *  +Infinity. */
function upperGammaShiftedReal(s: number, z: number): number {
  const n = Math.floor(-s);
  let a = s + n;
  let g = incompleteGammaUpper(a, z);
  const emz = Math.exp(-z);
  for (let k = 0; k < n; k++) {
    const t = Math.pow(z, a - 1) * emz;
    // z^{a−1}·e^{−z} can overflow while Γ(a − 1, z) = (t − Γ(a, z))/(1 − a)
    // is still a double (Γ(−86.00000000000747, 2.58e-4) = 4.2e306): divide
    // by 1 − a inside the exponential.
    g = Number.isFinite(t)
      ? (g - t) / (a - 1)
      : Math.exp((a - 1) * Math.log(z) - z - Math.log(1 - a)) - g / (1 - a);
    // Γ(s, z) > 0 for real s and z > 0: a non-finite value is an overflow
    if (!Number.isFinite(g)) return Infinity;
    a -= 1;
  }
  return g;
}

/**
 * Upper incomplete gamma function Γ(s, z) = ∫_z^∞ t^{s−1} e^{−t} dt, for
 * real s and real z ≥ 0. (This is Mathematica/Rubi's `Gamma[s, z]`.)
 *
 * Returns NaN for z < 0, where Γ(s, z) is generally complex (z^s with a
 * non-integer s) — the caller's complex kernel handles that branch.
 *
 * Regime split (NR §6.2), plus an E₁-seeded recurrence for the
 * non-positive-integer s where the Γ(s) − γ(s,z) decomposition is invalid:
 *   - s a non-positive integer → Legendre continued fraction for z ≥ 1,
 *     downward recurrence from Γ(0,z) = E₁(z) for z < 1
 *   - z < s + 1                → Γ(s,z) = Γ(s) − γ(s,z) (lower Tricomi series)
 *   - z ≥ s + 1                → Legendre continued fraction
 */
export function incompleteGammaUpper(s: number, z: number): number {
  if (Number.isNaN(s) || Number.isNaN(z)) return NaN;
  if (z < 0) return NaN; // complex result — defer to the complex kernel
  if (z === 0) return gamma(s); // Γ(s,0) = Γ(s) (∞ at non-positive integer s)
  // Γ(s, +∞) = 0 for every finite s; the continued fraction would form 0·∞.
  if (z === Infinity) return Number.isFinite(s) ? 0 : NaN;

  // For a non-positive integer s, the downward recurrence from E₁(z)
  // subtracts two nearly equal numbers once z is more than a few units (at
  // s = −15, z = 60 the relative error was 3e-2). The continued fraction is
  // accurate there: measured against mpmath for s from 0 to −30 and
  // 1 ≤ z ≤ 200 (and at s = −100 for z = 1, 3, 50), the relative error is
  // below 4e-14. The recurrence stays
  // for z < 1, where it is accurate and the fraction converges slowly. The
  // recurrence runs −s steps, so past `UPPER_GAMMA_SHIFT_MAX_ORDER` the
  // fraction answers, as for a non-integer order (Γ(−1e300, 0.5) did not end).
  if (Number.isInteger(s) && s <= 0)
    return z < 1 && -s <= UPPER_GAMMA_SHIFT_MAX_ORDER
      ? upperGammaNegIntReal(s, z)
      : upperGammaCFReal(s, z);
  if (
    s < -1 &&
    z < UPPER_GAMMA_SHIFT_LIMIT &&
    Number.isFinite(s) &&
    Math.floor(-s) <= UPPER_GAMMA_SHIFT_MAX_ORDER
  )
    return upperGammaShiftedReal(s, z);
  // For a small |s|, Γ(s) ≈ 1/s and γ(s, z) are both large, and Γ(s) −
  // γ(s, z) lost about −log₁₀|s| digits (Γ(±10⁻⁹, 0.9) had 6 correct
  // digits). Γ(s)·Q(s, z) has no cancellation (`gammaQSmallOrder`).
  if (Math.abs(s) <= GAMMA_Q_SMALL_ORDER && z < s + 1)
    return Math.abs(s) < GAMMA_TINY_ORDER
      ? e1Real(z)
      : gamma(s) * gammaQSmallOrder(s, z);
  // −1 < s < −½ and z < 1: from Γ(s + 1, z) = s·Γ(s, z) + z^s·e^{−z}
  // (DLMF 8.8.2), with 0 < s + 1 < ½ exact. The continued fraction below
  // needed more than its iteration cap for z ≲ 0.01 (Γ(−0.9999, 0.001) was
  // NaN) and lost digits just above (1.8e-12 at z = 0.01). For z < 1 the
  // subtracted term is at most about 4 times the result.
  if (s > -1 && s < -GAMMA_Q_SMALL_ORDER && z < 1) {
    const e = s + 1;
    return (
      (Math.exp(s * Math.log(z) - z) - gamma(e) * gammaQSmallOrder(e, z)) / -s
    );
  }
  if (z < s + 1) return gamma(s) - lowerGammaSeriesReal(s, z);
  return upperGammaCFReal(s, z);
}

/** The interpreter leaves `ExpIntegralE(n, x)` unevaluated past this order. */
const EXP_INTEGRAL_E_MAX_ORDER = 10_000;

/**
 * The generalized exponential integral `Eₙ(x) = x^(n−1)·Γ(1 − n, x)` of a
 * real order `n` and a real `x ≥ 0`, the interpreter's `ExpIntegralE` on
 * doubles. `Eₙ(+∞)` is 0. At `x = 0`: +∞ for `n = 1`, `1/(n − 1)` for
 * `n > 1`, +∞ at another integer order (the interpreter's unsigned `~oo`),
 * and NaN at a fractional order below 1, where the interpreter has no value.
 * NaN for `x < 0`, where the value is complex or the order is not an
 * integer, and for an order past 10,000 in size.
 *
 * With `s = 1 − n`: where `incompleteGammaUpper()` takes its continued
 * fraction (`x ≥ 1` and `x ≥ s + 1`), the factor `x^s·e^(−x)` of Γ cancels
 * `x^(−s)`, and the value is `e^(−x)` times the fraction. Elsewhere it is the
 * product `x^(−s)·Γ(s, x)`. A factor of that product can leave the range of
 * a double when the value does not (`E₁₀₀₀(0.3)`, `E₅₀(10⁻⁶)`, `E₋₂₀₀(10)`):
 * - for `s < 0`, `x < 1` and `x^(n−1)` is below the doubles, so the value is
 *   its power series without the term in `x^(n−1)` (DLMF 8.19.10, 8.19.8),
 *   `Σ (−x)^k/(k!·(n − 1 − k))` over `k ≠ n − 1`;
 * - for `s > 0`, `Q(s, x)·exp(ln Γ(s) − s·ln x)`, with a relative error of
 *   about `|ln Γ(s)|·2⁻⁵³`.
 */
export function expIntegralE(n: number, x: number): number {
  if (Number.isNaN(n) || Number.isNaN(x) || !Number.isFinite(n)) return NaN;
  if (x === Infinity) return 0;
  if (x < 0) return NaN;
  if (x === 0) {
    if (n === 1) return Infinity;
    if (n > 1) return 1 / (n - 1);
    return Number.isInteger(n) ? Infinity : NaN;
  }
  if (Math.abs(n) > EXP_INTEGRAL_E_MAX_ORDER) return NaN;
  const s = 1 - n;
  if (x >= 1 && x >= s + 1) return Math.exp(-x) * upperGammaCFValue(s, x);
  const g = incompleteGammaUpper(s, x);
  const scale = Math.pow(x, -s);
  const usable = (v: number) => Number.isFinite(v) && Math.abs(v) > 1e-280;
  if (usable(g) && usable(scale)) return g * scale;
  if (s > 0) return gammaQ(s, x) * Math.exp(gammaln(s) - s * Math.log(x));
  let sum = 0;
  let power = 1;
  for (let k = 0; k < 200; k++, power *= -x / k) {
    if (k === -s) continue;
    const term = power / (-s - k);
    sum += term;
    if (Math.abs(term) < Math.abs(sum) * 1e-17) break;
  }
  return sum;
}

// ---------------------------------------------------------------------------
// Regularized incomplete gamma P(a,x)/Q(a,x) and beta I_x(a,b).
//
// Machine kernels follow Numerical Recipes (gammp/gammq/betacf): a power
// series for the lower function when x < a+1, a Lentz continued fraction for
// the upper function otherwise, sharing the prefactor x^a·e^{−x}/Γ(a)
// (`gammaPrefactor`). Both need about √a terms near x = a, so past
// `GAMMA_UNIFORM_MIN_ORDER` a uniform expansion of fixed length answers
// instead. The regularized beta uses the betacf continued fraction plus the
// symmetry I_x(a,b) = 1 − I_{1−x}(b,a) so the CF is evaluated in its
// fast-converging half, except when that symmetric value is below
// `BETA_SYMMETRIC_MIN`: there it has cancelled digits, and the direct fraction,
// slower past the boundary, is used instead. Per the project policy on
// wrong-digit kernels, inputs outside the validated domain return NaN rather
// than an inaccurate value.
// ---------------------------------------------------------------------------

/** Underflow floor for the machine Lentz continued fractions below. */
const GAMMA_FPMIN = 1e-300;

/**
 * ln(1 + m) − m, which is ≤ 0, to a few ulps relative for m > −1. The caller
 * gives 1 + m as `ratio`, which keeps its digits when m is next to −1.
 *
 * For |m| ≤ ½ the two terms nearly cancel. With r = m/(2 + m),
 * ln(1 + m) = 2·artanh(r) and 2r − m = −r·m, so the value is
 * r·(2·(r²/3 + r⁴/5 + …) − m), where |r| ≤ 1/3.
 */
function log1pMinus(m: number, ratio: number): number {
  if (Math.abs(m) > 0.5) return Math.log(ratio) - m;
  const r = m / (2 + m);
  const r2 = r * r;
  let sum = 0;
  let power = r2;
  for (let k = 3; k < 60; k += 2, power *= r2) {
    const next = sum + power / k;
    if (next === sum) break;
    sum = next;
  }
  return r * (2 * sum - m);
}

/**
 * The prefactor x^a·e^{−x}/Γ(a) of the regularized incomplete gamma, for
 * a > 0 and x > 0.
 *
 * Near x = a, the three terms of a·ln x − x − ln Γ(a) are of the size of
 * a·ln a and nearly cancel, so the form loses that many units of rounding
 * (five digits at a = 10⁴). With ln Γ(a) from its Stirling formula and
 * m = (x − a)/a, the large terms cancel exactly:
 *   x^a·e^{−x}/Γ(a) = √(a/2π)·exp(a·(ln(1 + m) − m) − S(a)).
 */
function gammaPrefactor(a: number, x: number): number {
  if (a < STIRLING_MIN) return Math.exp(a * Math.log(x) - x - gammaln(a));
  return (
    Math.sqrt(a / (2 * Math.PI)) *
    Math.exp(a * log1pMinus((x - a) / a, x / a) - stirlingCorrection(a))
  );
}

/** Lower regularized gamma P(a,x) via its power series (NR gser); valid for
 *  0 < x < a+1, where the series converges fastest, and 0 < a <
 *  `GAMMA_UNIFORM_MIN_ORDER`. It needs at most about 8.6·√a terms (2,700 at
 *  that order), and is NaN if it does not converge in its cap. */
function gammaPSeries(a: number, x: number): number {
  let ap = a;
  let del = 1 / a;
  let sum = del;
  for (let n = 0; n < GAMMA_CF_MAX_ITERATIONS; n++) {
    ap += 1;
    del *= x / ap;
    sum += del;
    if (Math.abs(del) < Math.abs(sum) * 1e-16)
      return sum * gammaPrefactor(a, x);
  }
  return NaN;
}

/** Upper regularized gamma Q(a,x) via the Legendre continued fraction
 *  (`upperGammaCFValue`); valid for x ≥ a+1. a > 0, x > 0. */
function gammaQContinuedFraction(a: number, x: number): number {
  return gammaPrefactor(a, x) * upperGammaCFValue(a, x);
}

/** From this order, `gammaUniform` gives P(a,x) and Q(a,x). */
const GAMMA_UNIFORM_MIN_ORDER = 1e5;

/** Past this value of a·η²/2 the smaller of P(a,x) and Q(a,x) is below the
 *  smallest double (e^{−750} = 2e-326). */
const GAMMA_UNIFORM_MAX_EXPONENT = 750;

/** The Taylor coefficients in η of c₀, c₁ and c₂ in `gammaUniform`, from the
 *  recurrence of DLMF 8.12.11 in rational arithmetic. */
const GAMMA_UNIFORM_C0 = [
  -1 / 3,
  1 / 12,
  -2 / 135,
  1 / 864,
  1 / 2835,
  -139 / 777600,
  1 / 25515,
  -571 / 261273600,
  -281 / 151559100,
  163879 / 197522841600,
];
const GAMMA_UNIFORM_C1 = [-1 / 540, -1 / 288, 1 / 378, -77 / 77760, 1 / 4860];
const GAMMA_UNIFORM_C2 = [25 / 6048, -139 / 51840, 1 / 1296];

/**
 * P(a,x) (`upper` false) or Q(a,x) (`upper` true) for
 * a ≥ `GAMMA_UNIFORM_MIN_ORDER` and finite x > 0, from the uniform asymptotic
 * expansion of N. M. Temme (DLMF 8.12.3, 8.12.4, 8.12.7):
 *   Q = ½·erfc(η·√(a/2)) + R,   P = ½·erfc(−η·√(a/2)) − R,
 *   R = e^{−a·η²/2}/√(2πa)·(c₀(η) + c₁(η)/a + c₂(η)/a² + …),
 * where η²/2 = m − ln(1 + m), m = (x − a)/a, and η has the sign of m.
 *
 * Where a·η²/2 ≤ `GAMMA_UNIFORM_MAX_EXPONENT`, |η| ≤ 0.123, and the terms left
 * out are below 1e-14 relative to R/e^{−a·η²/2}·√(2πa).
 */
function gammaUniform(a: number, x: number, upper: boolean): number {
  const m = (x - a) / a;
  const halfEta2 = -log1pMinus(m, x / a);
  const exponent = a * halfEta2;
  const above = m > 0;
  if (exponent > GAMMA_UNIFORM_MAX_EXPONENT) return above === upper ? 0 : 1;
  const eta = (above ? 1 : -1) * Math.sqrt(2 * halfEta2);
  const t = (above ? 1 : -1) * Math.sqrt(exponent);
  const series =
    horner(GAMMA_UNIFORM_C0, eta) +
    (horner(GAMMA_UNIFORM_C1, eta) + horner(GAMMA_UNIFORM_C2, eta) / a) / a;
  const r = (Math.exp(-exponent) / Math.sqrt(2 * Math.PI * a)) * series;
  return upper ? erfc(t) / 2 + r : erfc(-t) / 2 - r;
}

/** c[0] + c[1]·x + c[2]·x² + … */
function horner(c: readonly number[], x: number): number {
  let sum = 0;
  for (let i = c.length - 1; i >= 0; i--) sum = sum * x + c[i];
  return sum;
}

/** The smallest positive normal double. Below it a double has fewer than 53
 *  significant bits. */
const MIN_NORMAL = 2.2250738585072014e-308;

/** `gammaQSmallOrder` is used for 0 < |a| ≤ this bound, the domain of
 *  `lnGamma1p`. */
const GAMMA_Q_SMALL_ORDER = 0.5;

/** Below this |a|, Γ(a, x) = E₁(x) and Q(a, x) = a·E₁(x) for x < 1, to a
 *  relative error below 1e-17: the first-order terms are a·ψ(1) from
 *  Γ(1 + a) and a·∫_x^∞ ln t·e^{−t}/t dt / E₁(x), at most a·|ln x| ≤ 7.1e-18
 *  for x ≥ 1e-308. The general forms divide by a or by Γ(a) ≈ 1/a, which
 *  overflows for a subnormal a (Γ(1e-309, 0.5) was Infinity), and lose
 *  digits in subnormal arithmetic. */
const GAMMA_TINY_ORDER = 1e-20;

/**
 * Upper regularized gamma Q(a,x) for 0 < |a| ≤ ½ and 0 < x < a + 1.
 *
 * As a → 0, Q(a,x) ≈ a·E₁(x) is small, while P(a,x) ≈ 1 and Γ(a) ≈ 1/a are
 * large: 1 − P and Γ(a) − γ(a,x) lose about −log₁₀|a| digits (Q(10⁻⁹, 0.99)
 * and Q(−10⁻⁹, 0.99) had 5 and 6 correct digits). From the power series
 * γ(a,x) = Σ_{k≥0} (−1)^k x^{a+k} / (k!·(a+k)),
 *   P(a,x) = x^a/Γ(1+a) · (1 + a·S),   S = Σ_{k≥1} (−x)^k / (k!·(a+k)),
 * so with t = a·ln x − ln Γ(1+a) the 1 cancels exactly:
 *   Q(a,x) = −expm1(t) − e^t·a·S.
 * `lnGamma1p` keeps the relative precision of ln Γ(1+a) as a → 0, where
 * Γ(1 + a) would round a away.
 */
function gammaQSmallOrder(a: number, x: number): number {
  if (Math.abs(a) < GAMMA_TINY_ORDER) return a * e1Real(x);
  const t = a * Math.log(x) - lnGamma1p(a);
  let sum = 0;
  let term = 1; // (−x)^k / k!
  for (let k = 1; k < 1000; k++) {
    term *= -x / k;
    const add = term / (a + k);
    sum += add;
    if (Math.abs(add) < 1e-17 * Math.abs(sum)) break;
  }
  return -Math.expm1(t) - Math.exp(t) * a * sum;
}

/**
 * Upper regularized gamma Q(a,x) = Γ(a,x)/Γ(a) for a negative non-integer a
 * and x > 0. A |Q| outside the double range is the IEEE result: ±Infinity
 * with the sign of Q when it overflows, a signed 0 or a subnormal value when
 * it underflows. NaN only where the value is not known: a kernel that does
 * not converge, or Γ(a,x) itself outside the normal double range in the
 * quotient.
 *
 * For −½ ≤ a < 0 and x < a + 1, `gammaQSmallOrder` answers; for −1 < a < −½
 * and x < 1, the recurrence from a + 1 (comment in the code).
 *
 * Elsewhere, where `incompleteGammaUpper` uses the Legendre continued
 * fraction, Q is taken in log form, as `gammaQContinuedFraction` does for
 * a > 0:
 *   Q = sign(Γ(a))·exp(a·ln x − x − ln|Γ(a)| + ln(CF)).
 * The quotient Γ(a,x)/Γ(a) forms x^a·e^{−x} first, which underflows to 0
 * while Q is representable: Q(−150.5, 120) = −7.65e-105 came out as 0.
 * Γ(a,x) > 0 for every real a and x > 0, so ln(CF) is real.
 *
 * In the remaining regime (x < 1 for −4097 < a < −1, the shift of
 * `incompleteGammaUpper`) Γ(a,x) is large and the quotient is accurate while
 * Γ(a) is a normal double. Past a ≈ −170.6, Γ(a) is subnormal or 0, and the
 * log form is used instead.
 *
 * ln|Γ(a)| = ln π − ln|sin(πa)| − ln Γ(1 − a) (`lnGammaSigned()`).
 */
function gammaQNegativeOrder(a: number, x: number): number {
  const [lnAbsGammaA, sign] = lnGammaSigned(a);
  let q: number;
  // The same regime split as `incompleteGammaUpper`.
  const shifted =
    a < -1 &&
    x < UPPER_GAMMA_SHIFT_LIMIT &&
    Math.floor(-a) <= UPPER_GAMMA_SHIFT_MAX_ORDER;
  if (a >= -GAMMA_Q_SMALL_ORDER && x < a + 1) {
    q = gammaQSmallOrder(a, x);
  } else if (a > -1 && a < -GAMMA_Q_SMALL_ORDER && x < 1) {
    // −1 < a < −½: Q(a,x) = Q(a+1,x) − x^a·e^{−x}/Γ(a+1), with e = a + 1
    // exact (Sterbenz) and 0 < e < ½. For −½ ≤ a < 0 the two terms cancel
    // (Q(−1e-10, 0.99999999995) lost 6 digits): the continued fraction
    // below answers there. The continued fraction needs more than its
    // iteration cap below x ≈ 0.01 (Q(−0.9999, 0.001) was NaN) and lost
    // digits just above (1.8e-12 at x = 0.01). For x < 1 the subtracted
    // term is at most about 4 times |Q(a,x)|.
    const e = a + 1;
    q =
      gammaQSmallOrder(e, x) -
      Math.exp(a * Math.log(x) - x - lnGamma1p(e) + Math.log(e));
  } else if (!shifted && x >= a + 1) {
    q =
      sign *
      Math.exp(
        a * Math.log(x) - x - lnAbsGammaA + Math.log(upperGammaCFValue(a, x))
      );
  } else {
    const g = incompleteGammaUpper(a, x);
    // An overflowed Γ(a,x) gives an overflowed Q when |Γ(a)| ≤ 1. Otherwise
    // an overflowed or underflowed Γ(a,x) does not give the magnitude of Q.
    if (g === Infinity && lnAbsGammaA <= 0) return sign * Infinity;
    if (!(g >= MIN_NORMAL && g < Infinity)) return NaN;
    const gammaA = gamma(a);
    q =
      Math.abs(gammaA) >= MIN_NORMAL
        ? g / gammaA
        : sign * Math.exp(Math.log(g) - lnAbsGammaA);
  }
  return q;
}

/**
 * Lower regularized incomplete gamma P(a,x) = γ(a,x)/Γ(a), for real a > 0 and
 * x ≥ 0. Returns NaN outside that domain.
 */
export function gammaP(a: number, x: number): number {
  if (Number.isNaN(a) || Number.isNaN(x)) return NaN;
  if (a <= 0 || x < 0) return NaN;
  if (x === 0) return 0;
  // P(a, +∞) = 1. The continued fraction would form 0·∞ there.
  if (x === Infinity) return Number.isFinite(a) ? 1 : NaN;
  if (a >= GAMMA_UNIFORM_MIN_ORDER) return gammaUniform(a, x, false);
  if (x < a + 1) return gammaPSeries(a, x);
  return 1 - gammaQContinuedFraction(a, x);
}

/**
 * Upper regularized incomplete gamma Q(a,x) = Γ(a,x)/Γ(a), for real x ≥ 0.
 * Returns NaN for x < 0, where Q is complex.
 *
 * For a > 0 it is 1 − P(a,x), with the continued fraction used directly for
 * x ≥ a+1 so the tail keeps full relative precision, and `gammaQSmallOrder`
 * for a ≤ ½ and x < a+1, where 1 − P cancels. From
 * a = `GAMMA_UNIFORM_MIN_ORDER`, `gammaUniform` answers.
 *
 * For a ≤ 0: Q(a,x) = 0 at a non-positive integer (1/Γ(a) = 0) for x > 0,
 * and NaN at x = 0 (∞/∞). At a negative non-integer a and x = 0 it is
 * sign(Γ(a))·∞, since Γ(a,x) diverges like x^a (Q(−1.5, 10⁻³) = 8894.8…).
 * Otherwise `gammaQNegativeOrder` answers.
 *
 * At every order, a |Q| outside the double range is the IEEE result of the
 * exact value (±Infinity, a signed 0 or a subnormal value), never a 0 from an
 * intermediate underflow.
 */
export function gammaQ(a: number, x: number): number {
  if (Number.isNaN(a) || Number.isNaN(x)) return NaN;
  if (x < 0) return NaN;
  // Q(a, +∞) = 0 for every finite a, approached with the sign of Γ(a) at a
  // negative non-integer a (a signed 0, as for an underflow below).
  if (x === Infinity) {
    if (!Number.isFinite(a)) return NaN;
    return a < 0 && !Number.isInteger(a) ? gammaSign(a) * 0 : 0;
  }
  if (a <= 0) {
    if (!Number.isFinite(a)) return NaN;
    if (Number.isInteger(a)) return x === 0 ? NaN : 0;
    if (x === 0) return Math.floor(-a) % 2 === 1 ? Infinity : -Infinity;
    return gammaQNegativeOrder(a, x);
  }
  if (x === 0) return 1;
  if (a >= GAMMA_UNIFORM_MIN_ORDER) return gammaUniform(a, x, true);
  if (x < a + 1)
    return a <= GAMMA_Q_SMALL_ORDER
      ? gammaQSmallOrder(a, x)
      : 1 - gammaPSeries(a, x);
  return gammaQContinuedFraction(a, x);
}

/** Continued fraction for the regularized incomplete beta (NR betacf),
 *  evaluated with Lentz's algorithm (DLMF 8.17.22). Converges rapidly for
 *  x < (a+1)/(a+b+2) and still converges beyond it, more slowly. Ends as the
 *  gamma fraction does (`GAMMA_CF_CONSECUTIVE` factors within
 *  `GAMMA_CF_EPSILON` of 1) and is NaN at the iteration cap. */
function betaContinuedFraction(a: number, b: number, x: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < GAMMA_FPMIN) d = GAMMA_FPMIN;
  d = 1 / d;
  let h = d;
  let settled = 0;
  for (let m = 1; m <= GAMMA_CF_MAX_ITERATIONS; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < GAMMA_FPMIN) d = GAMMA_FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < GAMMA_FPMIN) c = GAMMA_FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < GAMMA_FPMIN) d = GAMMA_FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < GAMMA_FPMIN) c = GAMMA_FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    settled = Math.abs(del - 1) < GAMMA_CF_EPSILON ? settled + 1 : 0;
    if (settled >= GAMMA_CF_CONSECUTIVE) return h;
  }
  return NaN;
}

/** Past x = (a+1)/(a+b+2) I_x(a, b) is 1 − I_{1−x}(b, a); below this value
 *  that difference has lost more than two digits, so I_x comes from its own
 *  fraction instead. The bound is not higher because the fraction loses more
 *  past the boundary at a large order: 4 to 5 digits at a = 10⁵, b = ½, and
 *  6 at a = 10⁶, b = 0.1. */
const BETA_SYMMETRIC_MIN = 0.01;

/** The smallest value of 1 − I_{1−x}(b, a) kept when the direct fraction
 *  declines. The symmetric fraction and its prefactor carry about 4e-16
 *  relative error, and the subtraction divides that by the value, so at this
 *  floor the kept value is right to about 4e-10, near the engine's default
 *  tolerance of 1e-10. (I_x(1, 1e-6) at x = 1 − 1e-10 is 2.3e-5; the direct
 *  fraction is too slow that close to 1, and the symmetric value is within
 *  1.6e-11 of mpmath there.) */
const BETA_SYMMETRIC_FALLBACK_MIN = 1e-6;

/**
 * The prefactor x^a·(1 − x)^b/B(a, b) of the regularized incomplete beta, for
 * a > 0, b > 0 and 0 < x < 1.
 *
 * The logarithms of the three Γ values and of the two powers are of the size
 * of n·ln n, with n = a + b, and nearly cancel where x is near a/n. When a
 * and b are both large, with each ln Γ from its Stirling formula and
 * d = x·n − a, the large terms cancel exactly:
 *   √(ab/(2πn))·exp(a·f(d/a) + b·f(−d/b) + S(n) − S(a) − S(b)),
 * where f(m) = ln(1 + m) − m ≤ 0. `d` is formed from the exact sum a + b and
 * the exact product x·n, because it is much smaller than them where x is
 * near a/n, and their rounding would be a large relative error of it. When
 * only one is large, ln Γ(n) − ln Γ of the large one
 * comes from `lnGammaRatio`.
 */
function betaPrefactor(x: number, a: number, b: number): number {
  const n = a + b;
  if (a >= STIRLING_MIN && b >= STIRLING_MIN) {
    const [nHi, nLo] = twoSum(a, b);
    const [p, e] = twoProd(x, nHi);
    // Past about 1e300 the split of `twoProd` overflows, and its error term
    // is NaN.
    const d = p - a + (Number.isNaN(e) ? 0 : e + x * nLo);
    return (
      Math.sqrt((a / n) * (b / (2 * Math.PI))) *
      Math.exp(
        a * log1pMinus(d / a, x * (n / a)) +
          b * log1pMinus(-d / b, (1 - x) * (n / b)) +
          stirlingCorrection(n) -
          stirlingCorrection(a) -
          stirlingCorrection(b)
      )
    );
  }
  const small = Math.min(a, b);
  const large = Math.max(a, b);
  const lnGammaQuotient =
    large >= STIRLING_MIN
      ? lnGammaRatio(n, small)
      : gammaln(n) - gammaln(large);
  return Math.exp(
    lnGammaQuotient - gammaln(small) + a * Math.log(x) + b * Math.log1p(-x)
  );
}

/**
 * Regularized incomplete beta I_x(a,b) (Mathematica's BetaRegularized[x,a,b]),
 * for real a > 0, b > 0 and 0 ≤ x ≤ 1, and for an x outside it where the value
 * is real and a finite sum (`betaRegularizedOutside`). Returns NaN elsewhere,
 * and the exact endpoints 0 (x=0) and 1 (x=1).
 */
export function betaRegularized(x: number, a: number, b: number): number {
  if (Number.isNaN(x) || Number.isNaN(a) || Number.isNaN(b)) return NaN;
  if (a <= 0 || b <= 0) return NaN;
  if (x < 0 || x > 1) return betaRegularizedOutside(x, a, b);
  if (x === 0) return 0;
  if (x === 1) return 1;
  const bt = betaPrefactor(x, a, b);
  if (x < (a + 1) / (a + b + 2))
    return (bt * betaContinuedFraction(a, b, x)) / a;
  const r = 1 - (bt * betaContinuedFraction(b, a, 1 - x)) / b;
  if (r >= BETA_SYMMETRIC_MIN) return r;
  // A small I_x past the boundary is 1 minus a number near 1 here and keeps no
  // digits (I_0.9003(3, 1e-100) = 1e-100 came out as 1.4e-14); the direct
  // fraction is slower there but exact in relative terms. If it declines, the
  // symmetric value is still returned while it keeps ten digits.
  const direct = (bt * betaContinuedFraction(a, b, x)) / a;
  if (!Number.isNaN(direct)) return direct;
  return r >= BETA_SYMMETRIC_FALLBACK_MIN ? r : NaN;
}

/**
 * Winitzki's approximation for the inverse error function, accurate to
 * ~2e-3 relative over (-1, 1). Used as the Newton seed for `erfInv()` and
 * `bigErfInv()`.
 */
function erfInvApprox(x: number): number {
  const a = 0.147;
  const ln1mx2 = Math.log(1 - x * x);
  const b = 2 / (Math.PI * a) + ln1mx2 / 2;
  return Math.sign(x) * Math.sqrt(Math.sqrt(b * b - ln1mx2 / a) - b);
}

/**
 * Inverse Error Function, accurate to full machine (double) precision.
 *
 * Winitzki's approximation (~3 correct digits) refined with Newton's
 * method on the full-precision `erf()`:
 *    y ← y − (erf(y) − x)·(√π/2)·e^{y²}
 * Each iteration doubles the number of correct digits, so 4 iterations
 * reach machine precision.
 *
 * (Previously used a 6-term truncated Maclaurin series, which was only
 * ~4-digit accurate at x = 0.5 and diverged badly for |x| → 1.)
 */
export function erfInv(x: number): number {
  if (Number.isNaN(x) || x < -1 || x > 1) return NaN;
  if (x === 0) return 0;
  if (x === 1) return Infinity;
  if (x === -1) return -Infinity;

  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);

  let y = erfInvApprox(ax);
  const c = Math.sqrt(Math.PI) / 2;

  // Newton on f(y) = erf(y) − ax, with step (erf(y) − ax)·(√π/2)·e^{y²}.
  // Near ax = 1, erf(y) ≈ 1 ≈ ax, so the residual erf(y) − ax cancels
  // catastrophically (only ~5 correct digits at ax = 1 − 1e-12). Rewrite it via
  // the complementary function, which has no cancellation for large y:
  //   erf(y) − ax = (1 − erfc(y)) − ax = (1 − ax) − erfc(y),
  // computing 1 − ax once (exact) and erfc(y) directly (Cody's rational
  // approximation in `error-functions.ts`, with no cancellation for large y).
  // (NU-P1-9)
  const q = 1 - ax; // complementary input, exact
  const useComplement = ax > 0.9;
  for (let i = 0; i < 5; i++) {
    const residual = useComplement ? q - erfc(y) : erf(y) - ax;
    y -= residual * c * Math.exp(y * y);
  }

  return sign * y;
}

/**
 * Run `fn` at the precision `prec` raised by `guard` extra digits (its
 * argument), then round its result to `prec` digits.
 *
 * Series/acceleration kernels below accumulate rounding error across many
 * operations (and, for ζ, work with intermediates far larger than the result).
 * Computing at exactly the requested precision therefore loses the last
 * several digits. Evaluating with guard digits and rounding once at the end
 * restores a fully-accurate result.
 */
export function withGuardDigits(
  prec: number,
  guard: number,
  fn: (prec: number) => BigNum
): BigNum {
  return fn(prec + guard).toPrecision(prec);
}

/** Working-precision guard (extra digits) for the bignum Gamma/Zeta kernels. */
export const SPECIAL_FN_GUARD = 24;

/**
 * Above this exact positive integer (or half-integer) argument, computing
 * n! via a counting loop of bigint multiplications is too slow — and the
 * result (an astronomically large exact integer) isn't any more useful than
 * the general Stirling-series float anyway. Fall through to the
 * precision-scaled, magnitude-independent general path instead of grinding.
 * (`checkDeadline` calls in the loops below are a backstop for whatever
 * slips under this threshold on a slow host.)
 * See WP-2.11 / EX-14: `Gamma(1e300).N()`, `GammaLn(1e300).N()`, and
 * `Gamma(1e7).N()` at high precision all hung in these loops.
 */
const MAX_EXACT_FACTORIAL_N = 20_000;

/**
 * Above this even, positive Zeta argument, the exact closed form (which
 * needs the Bernoulli number B_s — itself an O(k²)-ish computation in the
 * Bernoulli index k = s/2) is too slow. Beyond the cap, `zetaCore` falls
 * through to the general Cohen–Villegas–Zagier series (precision-scaled,
 * magnitude-independent). Also used as the magnitude cutoff for the
 * trivial-zero shortcut on huge negative even integers (see `zetaCore`).
 */
const MAX_EXACT_ZETA_EVEN_N = 500;

/**
 * Bignum log-Gamma via Stirling asymptotic series with runtime-computed
 * Bernoulli numbers.  Precision scales with `prec`.
 *
 * Uses reflection for z < 0.5, exact formulas for positive integers and
 * half-integers, and for the general case shifts z upward so the asymptotic
 * series converges rapidly.
 */
export function bigGammaln(ce: ComputeEngine, z: BigNum, prec: number): BigNum {
  if (!z.isFinite()) return BigDecimal.NAN;
  return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) =>
    gammalnCore(ce, z, prec)
  );
}

/** Cache identity and cancellation state for the arbitrary-precision Gamma kernel. */
export type GammaContext = Pick<ComputeEngine, '_deadline' | '_deadlineFrame'>;

function gammalnCore(ce: GammaContext, z: BigNum, prec: number): BigNum {
  const parts = gammalnParts(ce, z, prec);
  if (parts.shift === undefined) return parts.value;
  const { value, restFp, shift, bits } = parts;
  return value.add(
    fromFixedPoint(restFp - fpln(shift, bits), bits, prec),
    prec
  );
}

/**
 * `ln Γ(z)`, in parts when the general branch shifted `z` upward:
 * `ln Γ(z) = value + restFp / 2^bits − ln(shift / 2^bits)`, where
 * `shift / 2^bits` is in [1, 2). `restFp` holds the Stirling series minus the
 * logarithm of the power of two of the shift product. `Γ` divides by
 * `shift / 2^bits` and skips its logarithm.
 */
type GammalnParts =
  | { value: BigNum; shift?: undefined }
  | { value: BigNum; restFp: bigint; shift: bigint; bits: number };

/** `ln(2π)/2` for the latest precision. */
let lnSqrtTwoPiCache: { prec: number; value: BigNum } | undefined;

function lnSqrtTwoPi(prec: number): BigNum {
  if (lnSqrtTwoPiCache?.prec !== prec) {
    const value = BigDecimal.pi(prec)
      .mul(BigDecimal.TWO)
      .ln(prec)
      .div(BigDecimal.TWO, prec);
    lnSqrtTwoPiCache = { prec, value };
  }
  return lnSqrtTwoPiCache.value;
}

function gammalnParts(ce: GammaContext, z: BigNum, prec: number): GammalnParts {
  const done = (value: BigNum): GammalnParts => ({ value });
  if (!z.isFinite()) return done(BigDecimal.NAN);

  // Reflection: ln(Gamma(z)) = ln(pi) - ln(|sin(pi*z)|) - ln(Gamma(1-z))
  if (z.lt(BigDecimal.HALF)) {
    // `sin(π·z)` from the distance of z to the nearest integer
    // (`bigSinPi`): the sine of the product π·z loses digits near a
    // negative integer.
    const pi = BigDecimal.pi(prec);
    const sinPiZ = bigSinPi(z, prec).abs();
    if (sinPiZ.isZero()) return done(BigDecimal.NAN);
    return done(
      pi
        .ln(prec)
        .sub(sinPiZ.ln(prec), prec)
        .sub(gammalnCore(ce, BigDecimal.ONE.sub(z, prec), prec), prec)
    );
  }

  // Exact: positive integer z -> ln((z-1)!). Beyond MAX_EXACT_FACTORIAL_N,
  // skip the O(n) factorial loop and fall through to the general Stirling
  // path below (checkDeadline is a backstop under the threshold).
  if (z.isInteger() && z.isPositive()) {
    const n = z.toNumber();
    if (n <= 1) return done(BigDecimal.ZERO);
    if (n <= MAX_EXACT_FACTORIAL_N) {
      let fact = 1n;
      let steps = 0;
      for (let i = 2; i < n; i++) {
        if ((++steps & 0xfff) === 0) checkDeadline(ce._deadlineFrame);
        fact *= BigInt(i);
      }
      return done(new BigDecimal(fact.toString()).ln(prec));
    }
  }

  // Exact: half-integer z = n + 1/2 -> ln((2n)! * sqrt(pi) / (4^n * n!))
  const zMinusHalf = z.sub(BigDecimal.HALF, prec);
  if (zMinusHalf.isInteger() && !zMinusHalf.isNegative()) {
    const n = zMinusHalf.toNumber();
    if (n === 0) {
      // Gamma(1/2) = sqrt(pi), so ln(Gamma(1/2)) = ln(sqrt(pi)) = ln(pi)/2
      return done(BigDecimal.pi(prec).ln(prec).div(BigDecimal.TWO, prec));
    }
    if (n <= MAX_EXACT_FACTORIAL_N) {
      let steps = 0;
      let fact2n = 1n;
      for (let i = 2; i <= 2 * n; i++) {
        if ((++steps & 0xfff) === 0) checkDeadline(ce._deadlineFrame);
        fact2n *= BigInt(i);
      }
      let factN = 1n;
      for (let i = 2; i <= n; i++) {
        if ((++steps & 0xfff) === 0) checkDeadline(ce._deadlineFrame);
        factN *= BigInt(i);
      }
      const fourN = 4n ** BigInt(n);
      return done(
        new BigDecimal(fact2n.toString())
          .ln(prec)
          .add(BigDecimal.pi(prec).ln(prec).div(BigDecimal.TWO, prec), prec)
          .sub(new BigDecimal(fourN.toString()).ln(prec), prec)
          .sub(new BigDecimal(factN.toString()).ln(prec), prec)
      );
    }
  }

  // General: Stirling series with upward shift.
  //
  // The Stirling asymptotic series for ln Γ(w) reaches its smallest term near
  // k ≈ π·w, of size ≈ e^{−2πw}. Shifting only to w ≈ 0.37·p puts that floor
  // right at the target tolerance, so the series never converges early and runs
  // its full ≈π·w terms — each an expensive division by a large Bernoulli
  // rational. Shifting to w ≈ p instead drops the floor far below tolerance, so
  // the tol break fires after only ≈0.4·p terms (a measured 3–5× fewer), at the
  // cost of more — but cheap — shift multiplications. (See ROADMAP B1.)
  const p = prec;
  const guard = 10;
  const shiftTarget = Math.ceil(p);
  const zNum = z.toNumber();
  const m = Math.max(0, Math.ceil(shiftTarget - zNum));

  // Stirling: (w − 1/2)·ln(w) − w + ln(2π)/2 + the series, with w = z + m.
  const w = z.add(new BigDecimal(m), prec);
  const leading = w
    .sub(BigDecimal.HALF, prec)
    .mul(w.ln(prec))
    .sub(w, prec)
    .add(lnSqrtTwoPi(prec), prec);

  // For w ≥ 10^((p + guard)/2 + 1) (then m = 0), the terms after the first,
  // 1/(12w), are below 10^−(p+guard) of the result, which exceeds w. The
  // grid below would hold w as an integer of about log2(w) bits, so such a
  // w stays in decimal.
  if (z.exponent + z._digitCount() - 1 > Math.ceil((p + guard) / 2)) {
    return done(
      leading.add(BigDecimal.ONE.div(w.mul(new BigDecimal(12)), prec), prec)
    );
  }

  // ln Γ(z) = ln Γ(w) − ln∏_{i=0}^{m-1}(z+i). The shift
  // product and the series run on a base-2 fixed-point grid of `bits`
  // fractional bits, where a rounding is a shift (a rounding to p decimal
  // digits divides by a power of ten). The grid carries the guard digits of
  // the series, then 64 bits for the truncation of the m + 0.6·p steps
  // (each loses at most one unit of the grid).
  const bits = Math.ceil((p + guard) * Math.log2(10)) + 64;
  const B = BigInt(bits);
  const one = 1n << B;
  let wFp = toGridBits(z, B);

  // Group four factors from a long shift. For x = z+i, the factor
  // x(x+1)(x+2)(x+3) is quartic, so forward differences at stride four
  // form a recurrence of additions. Write the quartic as y(y+2) with
  // y = x(x+3). Its stride-four increment is 8x+28, exact on the grid,
  // so rounding the initial y down changes every later y by the same
  // fraction of a grid unit. Using this y to initialize the group and
  // its first two differences gives a quadratic error in the group index,
  // while the group itself grows quartically. The last two differences
  // are exact.
  const grouped = m >= 16;
  const groupedEnd = grouped ? m - (m % 4) : 0;
  let group = 0n;
  let difference = 0n;
  let secondDifference = 0n;
  let thirdDifference = 0n;
  const fourthDifference = 6144n * one;
  if (grouped) {
    const x = wFp;
    const y = (x * (x + 3n * one)) >> B;
    const step = 8n * x + 28n * one;
    group = (y * (y + 2n * one)) >> B;
    difference = (step * (2n * y + step + 2n * one)) >> B;
    secondDifference = 192n * y + 1536n * x + 6240n * one;
    thirdDifference = 1536n * x + 11520n * one;
  }

  // The product is `mant · 2^exp`. Trim in shorter blocks on the grouped
  // path so the larger factors multiply a narrower mantissa. Keep the
  // cancellation check every 256 original factors, including a final
  // ungrouped factor at a block boundary.
  let mant = one << 32n;
  let exp = -(bits + 32);
  const keep = bits + 32;
  const blockSize = grouped ? 32 : 256;
  for (let start = 0; start < m; start += blockSize) {
    if ((start & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    const excess = bitLength(mant) - keep;
    if (excess > 512) {
      mant >>= BigInt(excess);
      exp += excess;
    }

    const end = Math.min(start + blockSize, m);
    const groupsStop = Math.min(end, groupedEnd);
    let i = start;
    for (; i < groupsStop; i += 4) {
      mant = (mant * group) >> B;
      group += difference;
      difference += secondDifference;
      secondDifference += thirdDifference;
      thirdDifference += fourthDifference;
    }
    if (i < end) {
      let factor = wFp + (BigInt(i) << B);
      for (; i < end; i++) {
        mant = (mant * factor) >> B;
        factor += one;
      }
    }
  }
  wFp += BigInt(m) << B;
  const seriesFp = stirlingSeriesFixed(ce, wFp, bits, p, guard, 'gammaln');
  if (m === 0)
    return done(leading.add(fromFixedPoint(seriesFp, bits, prec), prec));
  // ln(mant · 2^exp) = ln(mant / 2^(len−1)) + (exp + len − 1)·ln 2, with
  // mant / 2^(len−1) in [1, 2).
  const len = bitLength(mant);
  const top = len - 1 - bits;
  return {
    value: leading,
    restFp: seriesFp - BigInt(exp + len - 1) * lnTwoFixed(bits),
    shift: top >= 0 ? mant >> BigInt(top) : mant << BigInt(-top),
    bits,
  };
}

/** Stirling correction for positive w ≥ p, with w and the result scaled by 2^bits.
 * Digamma subtracts the returned sum. Trigamma adds it after scaling by 1/w.
 * A numeric series selects the polygamma derivative order, with the leading
 * signed (n−1)!/wⁿ already factored out and w ≥ p + order. */
function stirlingSeriesFixed(
  ce: GammaContext,
  wFp: bigint,
  bits: number,
  p: number,
  guard: number,
  series: 'gammaln' | 'digamma' | 'trigamma' | number
): bigint {
  // At w ≈ p the series needs about 0.4·p terms. Keep a larger safety cap
  // and stop when the next term falls below the tolerance.
  // The higher derivatives can need more terms than digamma/trigamma.
  const maxTerms = Math.max(
    20,
    Math.ceil((typeof series === 'number' ? 0.8 : 0.6) * p) + 20
  );
  // A wider cached coefficient grid needs a corresponding shift in each term.
  const table = stirlingCoefficientsFixed(ce, bits);
  const coeffShift = table.bits - bits;

  // Each series advances by multiplying its powers by u = 1/w². A power
  // falls below the grid while its coefficient grows past 10^p, so keep
  // each power as a binary float `pwM · 2^(−pwE)` with at least K significant
  // bits. The coefficients and the sum stay on the grid.
  const B = BigInt(bits);
  // At high precision, shifting to [p, p+1) requires a long series.
  // Larger arguments can stop earlier. Keep Ramanujan for those and for
  // long cached prefixes, which it can extend without rebuilding a column.
  const tangentRationals =
    series === 'gammaln' &&
    p >= 4000 &&
    wFp < BigInt(p + 1) << B &&
    (bernoulliCache.get(ce)?.length ?? 0) <= p / 5
      ? tangentBernoulliProvider(ce)
      : undefined;
  const K = bits + 32;
  const K1 = BigInt(K - 1);
  const wBits = bitLength(wFp) - bits; // ⌈log2 w⌉ or one less
  let pwE = K + wBits;
  let pwM = (1n << BigInt(pwE + bits)) / wFp; // 2^pwE / w: K or K+1 bits
  // 1/w² = uM · 2^(−uE), with uM of exactly K bits. A step multiplies by
  // uM and drops K − 1 bits, so pwM gains at most one bit; it is trimmed
  // back every 64 steps.
  const square = pwM * pwM;
  const uShift = bitLength(square) - K;
  const uM = square >> BigInt(uShift);
  const uE = 2 * pwE - uShift;
  // Digamma and the factored trigamma correction both start at w⁻².
  if (series !== 'gammaln') {
    pwM = uM;
    pwE = uE;
  }

  const tol = (1n << B) / pow10(p + guard);
  const narrow = typeof series !== 'number' && p >= 170;
  // For the derivatives the multiplier grows to at most (2N−1) or
  // (2N−1)(2N), where N is maxTerms. Reserve its bits in the coefficient
  // truncation even when using a wider cached grid.
  const multiplierBits =
    narrow && series !== 'gammaln'
      ? bitLength(
          BigInt(2 * maxTerms - 1) *
            BigInt(series === 'trigamma' ? 2 * maxTerms : 1)
        )
      : 0;
  const toleranceBits = narrow ? bitLength(tol) : 0;
  const widthGuard = narrow ? 2 * Math.ceil(Math.log2(maxTerms)) + 16 : 0;
  // Leave room for the narrowing error when testing the first omitted term.
  const stop = narrow ? tol - (tol >> 8n) : tol;
  let width = K;
  let ratio = uM;
  let ratioShift = K1;
  let seriesFp = 0n;
  const order = typeof series === 'number' ? BigInt(series) : 0n;
  let binomial = 1n;
  for (let k = 0; k < maxTerms; k++) {
    if ((k & 0x3f) === 0) {
      checkDeadline(ce._deadlineFrame);
      if (!narrow) {
        const excess = bitLength(pwM) - (K + 1);
        if (excess > 0) {
          pwM >>= BigInt(excess);
          pwE -= excess;
        }
      }
    }
    if (k === table.coeffs.length) {
      // Extend in short batches to amortize setting up the Bernoulli
      // recurrence. At large w the tolerance can stop the series in the
      // first batch, long before the precision-based cap. Higher orders
      // convert the cached Bernoulli rationals to this grid on demand.
      const batch = order === 0n ? 16 : 1;
      const end = Math.min(maxTerms, k + batch);
      extendStirlingCoefficients(ce, table, end, tangentRationals);
    }
    // Recover B₂ⱼ/(2j) for digamma and B₂ⱼ for trigamma.
    let power = pwM;
    if (series !== 'gammaln') power *= BigInt(2 * k + 1);
    if (series === 'trigamma' || order !== 0n) power *= BigInt(2 * k + 2);
    if (order !== 0n) {
      const m = BigInt(2 * (k + 1));
      binomial =
        (binomial * (order + m - 2n) * (order + m - 1n)) / ((m - 1n) * m);
      power *= binomial;
    }
    const c = table.coeffs[k];
    const termShift = pwE + coeffShift;
    // The power gains at most one bit per update between normalizations.
    // Leave room for the entire block and the derivative multiplier, so
    // truncating either coefficient sign costs less than one grid unit
    // before rounding. Use termShift so this also holds on a wider cache.
    const drop = narrow
      ? Math.max(0, termShift - width - 17 - multiplierBits)
      : 0;
    const coefficient = drop === 0 ? c : c >> BigInt(drop);
    const term = (coefficient * power) >> BigInt(termShift - drop);
    if (k > 0 && (term < 0n ? -term : term) < stop) break;
    seriesFp += term;

    if (narrow && (k & 0xf) === 0) {
      // At w ≥ p the true term magnitudes decrease throughout maxTerms.
      // Their consecutive ratios are below (2j)(2j−1)/(2πw)² for log Gamma,
      // (2j+1)(2j)/(2πw)² for digamma, and (2j+2)(2j+1)/(2πw)² for trigamma.
      // The largest numerator is at most (2N)² for N = maxTerms.
      // Three spare bits cover the rounding to the result grid and the
      // power's relative error (less than 1/2 even at minimum width).
      const termBits = bitLength(term) + 3;
      width = Math.min(
        width,
        widthGuard + Math.max(0, termBits - toleranceBits)
      );
      // Fewer than 4·maxTerms power roundings, each with relative error
      // < 2^(1−width), can each affect at most maxTerms terms. All affected
      // term magnitudes are below 2^termBits, so widthGuard bounds the
      // cumulative absolute error well below the stopping margin.
      const powerDrop = bitLength(pwM) - width;
      pwM >>= BigInt(powerDrop);
      pwE -= powerDrop;
      ratio = uM >> BigInt(K - width);
      ratioShift = BigInt(width - 1);
    }
    pwM = (pwM * ratio) >> ratioShift;
    pwE += uE - (K - 1);
  }

  return seriesFp;
}

/** `x · 2^bits` truncated to an integer (`x` finite). */
function toGridBits(x: BigNum, B: bigint): bigint {
  if (x.exponent >= 0) return (x.significand * pow10(x.exponent)) << B;
  return (x.significand << B) / pow10(-x.exponent);
}

/**
 * The coefficients `B_{2k} / (2k(2k−1)) · 2^b` of the Stirling series of
 * ln Γ. Digamma and trigamma reuse these by cancelling factors of the
 * denominator. Each engine keeps the widest grid it has used.
 */
type StirlingTable = { bits: number; coeffs: bigint[] };
const stirlingCoefficientCache = new WeakMap<GammaContext, StirlingTable>();

function stirlingCoefficientsFixed(
  ce: GammaContext,
  bits: number
): StirlingTable {
  let entry = stirlingCoefficientCache.get(ce);
  if (entry === undefined || entry.bits < bits) {
    // A multiple of 256 bits: a small rise of the precision keeps the table.
    entry = { bits: Math.ceil(bits / 256) * 256, coeffs: [] };
    stirlingCoefficientCache.set(ce, entry);
  }
  return entry;
}

function extendStirlingCoefficients(
  ce: GammaContext,
  table: StirlingTable,
  end: number,
  tangentRationals?: BernoulliProvider
): void {
  const rationals = tangentRationals?.(end) ?? getBernoulliRationals(ce, end);
  const B = BigInt(table.bits);
  for (let k = table.coeffs.length; k < end; k++) {
    // Each step divides numbers of up to tens of thousands of bits at a high
    // precision. A throw leaves a valid prefix of the table.
    if ((k & 0x3f) === 0) checkDeadline(ce._deadlineFrame);
    const twoK = BigInt(2 * (k + 1));
    const [num, den] = rationals[k];
    // `den` is positive (`computeBernoulliEven`); round to nearest.
    const d = den * twoK * (twoK - 1n);
    const n = num << B;
    table.coeffs.push((n + (n < 0n ? -d : d) / 2n) / d);
  }
}

/**
 * `ln Γ(a) − ln Γ(a − d)` for big numbers, with `a` and `a − d` large and
 * positive. When both are large, the two log-Γ values are nearly equal and
 * their difference loses about `log10(a)` digits: for `a = 10³⁰⁰` all of
 * them. The Stirling series of the difference avoids that. With
 * `b = a − d`:
 *
 *   `ln Γ(a) − ln Γ(b) = (b − ½)·ln(1 + d/b) + d·(ln a − 1) + S(a) − S(b)`
 *
 * where `S(w) = Σ B₂ⱼ / (2j(2j−1)·w^(2j−1))` is the Stirling correction. For
 * `w` at least the working precision `p`, the series reaches `10^−(p+10)`
 * in about `0.4·p` terms (the same choice as `gammalnCore()`).
 *
 * Returns `undefined` when `a` or `a − d` is below that size; the caller
 * then uses `bigGammaln()` for both, where the cancellation is small.
 */
export function bigLnGammaRatio(
  ce: ComputeEngine,
  a: BigNum,
  d: BigNum,
  prec: number
): BigNum | undefined {
  const p = prec;
  const b = a.sub(d, prec);
  const minimum = new BigDecimal(Math.max(p, 20));
  if (a.lt(minimum) || b.lt(minimum)) return undefined;
  return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) => {
    const q = prec;
    const main = b
      .sub(BigDecimal.HALF, prec)
      .mul(d.div(b, prec).log1p(prec))
      .add(d.mul(a.ln(prec).sub(BigDecimal.ONE, prec)), prec);
    const maxTerms = Math.max(20, Math.ceil(0.6 * q) + 20);
    const bernoulliRationals = getBernoulliRationals(ce, maxTerms);
    const tol = new BigDecimal(10).pow(-(q + 10), prec);
    const stirling = (w: BigNum): BigNum => {
      const inv = BigDecimal.ONE.div(w, prec);
      const u = inv._mulToPrecision(inv, q);
      let pw = inv;
      let sum = BigDecimal.ZERO;
      const nTerms = Math.min(maxTerms, bernoulliRationals.length);
      for (let k = 0; k < nTerms; k++) {
        const twoK = 2 * (k + 1);
        const [bNum, bDen] = bernoulliRationals[k];
        const coeff = new BigDecimal(bNum.toString()).div(
          new BigDecimal((bDen * BigInt(twoK) * BigInt(twoK - 1)).toString()),
          prec
        );
        const term = coeff._mulToPrecision(pw, q);
        if (k > 0 && term.abs().lt(tol)) break;
        sum = sum.add(term, prec);
        pw = pw._mulToPrecision(u, q);
      }
      return sum;
    };
    return main.add(stirling(a), prec).sub(stirling(b), prec);
  });
}

/**
 * `C(n, k) = Γ(n+1)/(Γ(k+1)·Γ(n−k+1))` for big numbers in log form, for
 * `n + 1 > 0` and `n − k + 1 > 0`. This is for the arguments where a `Γ`
 * value overflows (from about `n = 10²⁰`) and the plain quotient is `NaN`,
 * and for a negative non-integer `k`, where the quotient has no correct
 * digits when `|k|` is large (see the reflection below). The numerator is
 * paired with the larger denominator argument, whose log-Γ value is close
 * to its own (`bigLnGammaRatio()`). Returns `undefined` outside that domain.
 */
export function bigBinomialLogForm(
  ce: ComputeEngine,
  n: BigNum,
  k: BigNum,
  prec: number
): BigNum | undefined {
  const value = bigBinomialLogFormCore(ce, n, k, prec);
  // `exp()` saturates to `+Infinity` or `0` past the BigDecimal exponent
  // range, but the coefficient is finite and nonzero there: decline.
  return value !== undefined && !value.isFinite() ? undefined : value;
}

function bigBinomialLogFormCore(
  ce: ComputeEngine,
  n: BigNum,
  k: BigNum,
  prec: number
): BigNum | undefined {
  const nPlus1 = n.add(BigDecimal.ONE, prec);
  const nk = n.sub(k, prec);
  // A negative non-integer `n + 1`: `Γ(n+1)` and one of the two denominator
  // factors are reflected (`Γ(x) = π/(sin(πx)·Γ(1−x))`), which gives a
  // coefficient whose `Γ` arguments are positive:
  // - for `k > n + 1`, `Γ(n−k+1)` is reflected too, and
  //   `C(n, k) = sin(π(n−k+1))/sin(π(n+1)) · C(k−n−1, k)`;
  // - for `k < n + 1`, `Γ(k+1)` is reflected too, and
  //   `C(n, k) = sin(π(k+1))/sin(π(n+1)) · C(−k−1, n−k)`.
  // The quotient of the `Γ` values was `0/0` where both underflow
  // (`C(−10¹⁵ − 0.5, 0.25)` ≈ 4386.96 was `NaN`). A negative integer `n` is
  // a pole of `Γ(n+1)`, handled by the caller. The sines are computed from
  // exact fractional parts (`bigSinPi()`): with an integer `k` their ratio
  // is exactly `±1`, and with `n − k + 1` a non-positive integer the
  // numerator sine is exactly `0`.
  if (nPlus1.isNegative()) {
    if (n.isInteger()) return undefined;
    if (k.gt(nPlus1)) {
      const c = bigBinomialLogFormCore(ce, k.sub(nPlus1, prec), k, prec);
      if (c === undefined) return undefined;
      return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) =>
        bigSinPi(nk.add(BigDecimal.ONE, prec), prec)
          .div(bigSinPi(nPlus1, prec), prec)
          .mul(c)
      );
    }
    if (k.lt(nPlus1)) {
      const c = bigBinomialLogFormCore(
        ce,
        k.neg().sub(BigDecimal.ONE, prec),
        nk,
        prec
      );
      if (c === undefined) return undefined;
      return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) =>
        bigSinPi(k.add(BigDecimal.ONE, prec), prec)
          .div(bigSinPi(nPlus1, prec), prec)
          .mul(c)
      );
    }
    // `k = n + 1`: `Γ(n−k+1) = Γ(0)` is a pole, and `C(n, k)` is `0`.
    return BigDecimal.ZERO;
  }
  if (!nPlus1.isPositive() || !nk.add(BigDecimal.ONE, prec).isPositive())
    return undefined;
  // The logarithm is computed with guard digits: `exp` turns its absolute
  // error into a relative error of the result, and the logarithm of a large
  // coefficient has many digits before the decimal point.
  return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) => {
    // A negative `k` uses the reflection formula
    // `1/Γ(k+1) = sin(π(k+1))·Γ(−k)/π`, so that
    // `C(n, k) = sin(π(k+1))/π · Γ(n+1)·Γ(−k)/Γ(n−k+1)`. The three `Γ`
    // arguments are positive, and `n − k + 1` is the sum of the other two:
    // `Γ(n−k+1)` is paired with the larger of them, whose log-Γ value is
    // close to its own (`bigLnGammaRatio()`), and the quotient `d/b` it
    // forms is at most 1. The pairing below, with `Γ(k+1)` for a large
    // `|k|`, rounded `k/(n+1−k)` to `−1` and `ln(1 + k/(n+1−k))` to `−∞`.
    // The sine is computed from the fractional part of `k`, which the
    // subtraction `k − ⌊k⌋` gives exactly: the sine of the rounded product
    // `π·(k+1)` has no correct digits for a large `|k|`.
    if (k.isNegative()) {
      // A negative integer `k` is a pole of `Γ(k+1)`, and `Γ(n+1)` is finite.
      if (k.sub(k.floor(), prec).isZero()) return BigDecimal.ZERO;
      const minusK = k.neg();
      const [small, large] = nPlus1.lt(minusK)
        ? [nPlus1, minusK]
        : [minusK, nPlus1];
      const sum = nk.add(BigDecimal.ONE, prec);
      const lnRatio =
        bigLnGammaRatio(ce, sum, small, prec) ??
        bigGammaln(ce, sum, prec).sub(bigGammaln(ce, large, prec), prec);
      const sine = bigSinPi(k.add(BigDecimal.ONE, prec), prec);
      const magnitude = bigGammaln(ce, small, prec)
        .sub(lnRatio, prec)
        .exp(prec);
      if (magnitude.isZero()) return BigDecimal.NAN;
      return magnitude.mul(sine).div(BigDecimal.pi(prec), prec);
    }
    const small = k.lt(nk) ? k : nk;
    const large = k.lt(nk) ? nk : k;
    const lnRatio =
      bigLnGammaRatio(ce, nPlus1, small, prec) ??
      bigGammaln(ce, nPlus1, prec).sub(
        bigGammaln(ce, large.add(BigDecimal.ONE, prec), prec),
        prec
      );
    const smallPlus1 = small.add(BigDecimal.ONE, prec);
    // Γ is positive for a positive argument; on (−m−1, −m) its sign is
    // (−1)^(m+1).
    // The parity is read as a bigint: `toNumber()` rounds a floor above
    // 2^53 to an even double.
    const negativeGamma =
      smallPlus1.isNegative() &&
      BigInt(smallPlus1.floor().toFixed(0)) % 2n !== 0n;
    const value = lnRatio.sub(bigGammaln(ce, smallPlus1, prec), prec).exp(prec);
    // A zero from a finite logarithm is an underflow, not a value
    if (value.isZero()) return BigDecimal.NAN;
    return negativeGamma ? value.neg() : value;
  });
}

/**
 * `sin(πx)` for a big number `x`, computed from its distance to the nearest
 * integer: `sin(πx) = (−1)^m·sin(πf)` with `x = m + f`, `m` the integer
 * nearest to `x` and |f| ≤ 1/2. The subtraction `x − m` is exact, so the
 * result has correct digits for any `|x|`, also near an integer, and it is
 * exactly `0` at an integer. (With `m = ⌊x⌋`, `f` is near 1 just below an
 * integer, and `sin(πf)` then subtracts nearly equal numbers.) The parity of
 * `m` is read as a bigint: `toNumber()` rounds an integer above 2^53 to an
 * even double.
 */
function bigSinPi(x: BigNum, prec: number): BigNum {
  const m = x.round();
  const f = x.sub(m, prec);
  if (f.isZero()) return BigDecimal.ZERO;
  const s = BigDecimal.pi(prec).mul(f).sin(prec);
  return BigInt(m.toFixed(0)) % 2n !== 0n ? s.neg() : s;
}

/**
 * Bignum Gamma function.  Precision scales with `prec`.
 *
 * Reflection for z < 0.5; general case delegates to exp(bigGammaln(z)).
 * Note: integer fast paths are in bigGammaln (returning exact ln(n!)).
 * bigGamma goes through exp(ln(...)) so the result is a full-precision float.
 */
export function bigGamma(ce: GammaContext, z: BigNum, prec: number): BigNum {
  // Exact: positive integer → (z-1)! (precision-independent, skip the
  // guard). Beyond MAX_EXACT_FACTORIAL_N, fall through to the general path.
  if (z.isInteger() && z.isPositive()) {
    const n = z.toNumber();
    if (n <= MAX_EXACT_FACTORIAL_N) {
      let fact = 1n;
      let steps = 0;
      for (let i = 2; i < n; i++) {
        if ((++steps & 0xfff) === 0) checkDeadline(ce._deadlineFrame);
        fact *= BigInt(i);
      }
      return new BigDecimal(fact.toString());
    }
  }
  const result = withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) =>
    gammaCore(ce, z, prec)
  );
  // Γ has no zero at a finite argument. A zero result means the value is
  // smaller than the smallest representable number (from about z = −10^15, by
  // reflection), so answer NaN, not a value that a caller could use (CE-180.3).
  if (result.isZero() && z.isFinite()) return BigDecimal.NAN;
  return result;
}

function gammaCore(ce: GammaContext, z: BigNum, prec: number): BigNum {
  // Reflection for z < 0.5: Gamma(z) = pi / (sin(pi*z) * Gamma(1-z))
  if (z.lt(BigDecimal.HALF)) {
    // `sin(π·z)` from the distance of z to the nearest integer
    // (`bigSinPi`). Computed as the sine of the product π·z, it lost about
    // −log10|z − round(z)| digits near a negative integer:
    // Γ(−1.(45 nines)) at 50 digits had 33 correct digits.
    const pi = BigDecimal.pi(prec);
    const sinPiZ = bigSinPi(z, prec);
    if (sinPiZ.isZero()) return BigDecimal.NAN;
    return pi.div(
      sinPiZ.mul(gammaCore(ce, BigDecimal.ONE.sub(z, prec), prec)),
      prec
    );
  }

  // General case. `exp()` saturates to ±Infinity past the BigDecimal exponent
  // range (a decimal exponent beyond 2^53), but Γ(z) is finite there: decline
  // with NaN instead of returning a value a caller could use.
  // Γ(z) = exp(ln Γ(z + m) − k·ln 2) / (∏(z+i) / 2^k): a division by the
  // shift product, not the subtraction of its logarithm.
  const parts = gammalnParts(ce, z, prec);
  let value: BigNum;
  if (parts.shift === undefined) value = parts.value.exp(prec);
  else {
    const { restFp, shift, bits } = parts;
    value = parts.value
      .add(fromFixedPoint(restFp, bits, prec), prec)
      .exp(prec)
      .div(fromFixedPoint(shift, bits, prec), prec);
  }
  return value.isFinite() ? value : BigDecimal.NAN;
}

function gcdBigint(a: bigint, b: bigint): bigint {
  while (b !== 0n) {
    const t = b;
    b = a % b;
    a = t;
  }
  return a;
}

function absBigint(x: bigint): bigint {
  return x < 0n ? -x : x;
}

/**
 * Compute B_2, B_4, ..., B_{2n} as reduced exact rationals.
 *
 * Ramanujan's recurrence uses only earlier indices congruent to m mod 6:
 * C(m+3, 3) B_m = A_m - sum_{k=m-6,m-12,...} C(m+3, k) B_k,
 * where A_m is (m+3)/3 for residues 0 and 2, and -(m+3)/6 for residue 4.
 * See https://flintlib.org/doc/algorithms/number-theory/bernoulli.html.
 */
export function computeBernoulliEven(
  n: number,
  deadline?: number
): [bigint, bigint][] {
  return extendBernoulliEven([], n, deadline);
}

function extendBernoulliEven(
  prefix: [bigint, bigint][],
  n: number,
  deadline?: number
): [bigint, bigint][] {
  const result = prefix.slice();
  // One common denominator per residue class, including the denominator of A_m.
  const denominators = [6n, 6n, 6n];
  // Store each numerator on its residue class’s common denominator so the
  // inner binomial sum needs only one multiplication per earlier term.
  const scaled: bigint[] = [];

  for (let j = 0; j < prefix.length; j++) {
    if ((j & 255) === 0) checkDeadline(deadline);
    const residue = (j + 1) % 3;
    const common = denominators[residue];
    const den = prefix[j][1];
    denominators[residue] = (common / gcdBigint(common, den)) * den;
  }

  for (let j = 0; j < prefix.length; j++) {
    if ((j & 255) === 0) checkDeadline(deadline);
    const [num, den] = prefix[j];
    scaled.push(num * (denominators[(j + 1) % 3] / den));
  }

  // Products of six consecutive integers for the binomial updates.
  const falling = [0n, 0n, 0n, 0n, 0n, 0n];

  for (let i = prefix.length + 1; i <= n; i++) {
    checkDeadline(deadline);
    const m = 2 * i;
    const upper = m + 3;
    const upperBig = BigInt(upper);
    for (let j = falling.length; j <= upper; j++) {
      const x = BigInt(j);
      falling.push(x * (x - 1n) * (x - 2n) * (x - 3n) * (x - 4n) * (x - 5n));
    }
    const residue = i % 3;
    const commonDen = denominators[residue];
    const constant = residue === 2 ? -1n : 2n;
    let sum = constant * upperBig * (commonDen / 6n);
    const firstBinom = (upperBig * (upperBig - 1n) * (upperBig - 2n)) / 6n;
    let binom = firstBinom;

    // Move from C(m+3, k+6) to C(m+3, k) in one exact division.
    for (let k = m - 6; k > 0; k -= 6) {
      binom = (binom * falling[k + 6]) / falling[upper - k];
      sum -= binom * scaled[k / 2 - 1];
    }
    // The final term in residue class 0 is C(m+3, 0) B_0 = 1.
    if (residue === 0) sum -= commonDen;

    const den = firstBinom * commonDen;
    const divisor = gcdBigint(absBigint(sum), den);
    const reducedDen = den / divisor;
    const numerator = sum / divisor;
    result.push([numerator, reducedDen]);
    const growth = reducedDen / gcdBigint(commonDen, reducedDen);
    const nextDen = commonDen * growth;
    if (growth !== 1n) {
      // The current index is i - 1; its preceding class member is i - 4.
      for (let j = i - 4; j >= 0; j -= 3) scaled[j] *= growth;
      denominators[residue] = nextDen;
    }
    scaled.push(numerator * (nextDen / reducedDen));
  }

  return result;
}

/**
 * Engine-scoped, monotonically-growing cache of even Bernoulli rationals.
 *
 * This deliberately bypasses `ce._cache`/`EngineCacheStore`. That mechanism
 * only captures the `build`/`purge` callbacks passed on the *first* call that
 * ever constructs a given named entry (`EngineCacheStore.getOrBuild` returns
 * the cached value as-is on every later call, and `purgeValues()` — invoked
 * on every `ce.precision` change — re-invokes only that *original*, now-stale
 * closure). For a precision-driven size like this one, that means: build the
 * table once at a low precision, then raise precision, and every later call
 * silently keeps serving the too-short table forever (the per-call
 * `minTerms` closure is never seen again). Verified with a probe: precision
 * 20 → 300 followed by `Gamma(1.23456789)` produced digits that diverged from
 * a fresh precision-300 engine starting at digit ~170 of a 300-digit result —
 * a genuine correctness bug, not just a performance one. A `WeakMap` keyed on
 * the engine instance is extended when a caller needs more terms, so it
 * can never go stale; the entry is reclaimed automatically when the engine is
 * garbage-collected (mirrors `factIndexCache` in
 * `boxed-expression/constraint-subject.ts`).
 */
const bernoulliCache = new WeakMap<GammaContext, [bigint, bigint][]>();

export function getBernoulliRationals(
  ce: GammaContext,
  minTerms: number
): [bigint, bigint][] {
  const existing = bernoulliCache.get(ce);
  if (existing && existing.length >= minTerms) return existing;

  const buildTerms = bernoulliBuildTerms(minTerms);
  const table = extendBernoulliEven(existing ?? [], buildTerms, ce._deadline);
  bernoulliCache.set(ce, table);

  // Each caller bounds its own series, so the full table can be shared.
  return table;
}

function bernoulliBuildTerms(minTerms: number): number {
  // Leave room for a small precision increase. Building a larger table costs
  // more per term as the exact numerators grow, so cap the extra work.
  return minTerms + Math.min(32, Math.ceil(minTerms / 2));
}

type BernoulliProvider = (minTerms: number) => [bigint, bigint][];

function tangentBernoulliProvider(ce: GammaContext): BernoulliProvider {
  // The coefficient requests of one Stirling series share this recurrence
  // state. Only completed rational tables survive the evaluation.
  const column: bigint[] = [];
  const factors = [0n];
  return (minTerms) => {
    const prefix = bernoulliCache.get(ce) ?? [];
    if (prefix.length >= minTerms) return prefix;
    const end = bernoulliBuildTerms(minTerms);
    const rationals = prefix.slice();

    // Brent and Harvey's recurrence by columns. Column k starts at (k-1)!
    // and ends at the (2k-1)th derivative T_k of tan(x) at zero.
    // See https://arxiv.org/abs/1108.0286, equations (14) and (24).
    for (let k = column.length + 1; k <= end; k++) {
      checkDeadline(ce._deadlineFrame ?? ce._deadline);
      const index = BigInt(k);
      factors.push(index);
      let tangent = k === 1 ? 1n : column[0] * factors[k - 1];
      column[0] = tangent;
      for (let row = 2; row < k; row++) {
        const difference = k - row;
        tangent =
          factors[difference] * column[row - 1] +
          factors[difference + 2] * tangent;
        column[row - 1] = tangent;
      }
      if (k > 1) tangent *= 2n;
      column[k - 1] = tangent;

      // Reconstruct any earlier columns without converting cached rationals.
      if (k <= prefix.length) continue;
      // |B_(2k)| = k T_k / (2^(2k-1) (2^(2k) - 1)).
      const power = 1n << (2n * index);
      const numerator = index * tangent;
      const denominator = (power >> 1n) * (power - 1n);
      const divisor = gcdBigint(numerator, denominator);
      const absNumerator = numerator / divisor;
      rationals.push([
        k % 2 === 1 ? absNumerator : -absNumerator,
        denominator / divisor,
      ]);
    }

    bernoulliCache.set(ce, rationals);
    return rationals;
  };
}

/** Maximum extra digits for cancellation near a real zero of digamma. */
const DIGAMMA_MAX_GUARD = SPECIAL_FN_GUARD + 500;

/**
 * Bignum Digamma function ψ(z) = d/dz ln(Γ(z))
 * Same algorithm as machine `digamma`: reflection for negative z,
 * recurrence to shift z > 7, then asymptotic expansion with Bernoulli numbers.
 *
 * Near a zero, cancellation can require extra working digits. An exact expression
 * can supply a fresh approximation through `readAgain`; a decimal input
 * retains its original digits. An unresolved cancellation returns NaN.
 */
export function bigDigamma(
  ce: ComputeEngine,
  z: BigNum,
  prec: number,
  readAgain?: (digits: number) => BigNum | undefined
): BigNum {
  if (!z.isFinite()) return BigDecimal.NAN;
  if (z.isNegative()) return digammaNegative(ce, z, prec, readAgain);
  let guard = SPECIAL_FN_GUARD;
  let result = digammaCore(ce, z, prec + guard);
  if (
    !result.isFinite() ||
    !result.lt(1e-6) ||
    !result.gt(-1e-6) ||
    !z.gt(1) ||
    !z.lt(2)
  )
    return result.toPrecision(prec);

  // In (1, 2) the recurrence cancels a term of order log(prec).
  // Estimate the lost digits from the magnitude of the remainder. The
  // estimate can itself be affected by rounding, so reevaluate it after
  // each increase in precision.
  let first = true;
  for (;;) {
    const lost = result.isZero()
      ? prec + guard
      : 2 - (result.exponent + result._digitCount() - 1);
    const needsMoreDigits = lost > guard - 8;
    if (needsMoreDigits) {
      if (guard === DIGAMMA_MAX_GUARD) return BigDecimal.NAN;
      guard = Math.min(
        DIGAMMA_MAX_GUARD,
        Math.max(guard * 2, lost + SPECIAL_FN_GUARD)
      );
    } else if (!first || readAgain === undefined) {
      return result.toPrecision(prec);
    }
    const working = prec + guard;
    checkDeadline(ce._deadlineFrame ?? ce._deadline);
    const operand = readAgain?.(working);
    if (!needsMoreDigits && operand === undefined)
      return result.toPrecision(prec);
    result = digammaCore(ce, operand ?? z, working);
    first = false;
  }
}

function digammaNegative(
  ce: ComputeEngine,
  z: BigNum,
  prec: number,
  readAgain: ((digits: number) => BigNum | undefined) | undefined
): BigNum {
  if (z.isInteger()) return BigDecimal.NAN; // pole
  let guard = SPECIAL_FN_GUARD;
  let operand = z;
  for (;;) {
    const working = prec + guard;
    // ψ(z) = ψ(1−z) − π·cot(πf), with f = z − round(z). Reducing
    // modulo 1 before multiplying by π preserves f near a pole.
    const f = operand.sub(operand.round(), working);
    const pi = BigDecimal.pi(working);
    const [sinPiF, cosPiF] = sinCos(pi.mul(f), working);
    const reflected = pi.mul(cosPiF.div(sinPiF, working));
    const positive = digammaCore(
      ce,
      BigDecimal.ONE.sub(operand, working),
      working
    );
    const result = positive.sub(reflected, working);
    if (!result.isFinite()) return result;

    // The decimal orders bound the digits lost in the subtraction.
    const lost = result.isZero()
      ? working
      : Math.max(decimalOrder(positive), decimalOrder(reflected)) -
        decimalOrder(result) +
        1;
    // A relative error in z grows by order |z/f| in the cotangent term.
    // The initial approximation already has extra digits for a nearby pole,
    // but only ten guard digits for the integer part and cancellation.
    const operandGuard =
      readAgain === undefined
        ? 0
        : Math.max(0, decimalOrder(operand) - decimalOrder(f) + 2);
    const operandFits =
      readAgain === undefined ||
      (guard === SPECIAL_FN_GUARD
        ? lost + Math.max(0, decimalOrder(z)) <= 6
        : lost + operandGuard <= guard - 8);
    if (lost <= guard - 8 && operandFits) return result.toPrecision(prec);
    if (guard === DIGAMMA_MAX_GUARD) return BigDecimal.NAN;
    guard = Math.min(
      DIGAMMA_MAX_GUARD,
      Math.max(guard * 2, lost + operandGuard + SPECIAL_FN_GUARD)
    );

    checkDeadline(ce._deadlineFrame ?? ce._deadline);
    if (readAgain !== undefined) {
      const reread = readAgain(prec + guard);
      if (
        reread === undefined ||
        !reread.isFinite() ||
        reread.isInteger() ||
        !reread.ceil().eq(z.ceil())
      )
        return BigDecimal.NAN;
      operand = reread;
    }
  }
}

function decimalOrder(x: BigNum): number {
  return x.isZero() ? -Infinity : x.exponent + x._digitCount() - 1;
}

function digammaCore(ce: ComputeEngine, z: BigNum, prec: number): BigNum {
  if (z.isZero()) return BigDecimal.NAN; // pole

  const p = prec;
  const guard = 10;
  // Shift to w ≈ p (not the old 0.37·p, which left the asymptotic series' floor
  // at the target tolerance, forcing it to run its full ≈π·w terms). The larger
  // shift converges the series in ≈0.4·p terms; see the note in `gammalnCore`.
  const shift = Math.max(7, Math.ceil(p));

  // Recurrence: ψ(z + 1) = ψ(z) + 1/z. Shift z up until w ≥ shift.
  let result = BigDecimal.ZERO;
  let w = z;
  if (w.lt(shift)) {
    // Preserve the magnitude of the first reciprocal for a tiny argument.
    if (w.lt(1)) {
      result = BigDecimal.ONE.div(w, prec).neg();
      w = w.add(BigDecimal.ONE, prec);
    }

    const steps = shift - w.floor().toNumber();
    // Once w ≥ 1, each reciprocal is at most one. The point rounding
    // changes each reciprocal by at most 10^(1 - digits); the integer
    // division discards less than 10^(-digits) per term. Their sum is
    // therefore accurate to within 2 × 10^(-prec - 4) in absolute error.
    const digits = prec + Math.ceil(Math.log10(steps)) + 5;
    let sum = 0n;
    const point = w.toPrecision(digits);
    const fractionalDigits = Math.max(0, -point.exponent);
    const increment = pow10(fractionalDigits);
    let denominator = point.significand * pow10(Math.max(0, point.exponent));
    const numerator = pow10(digits + fractionalDigits);
    for (let k = 0; k < steps; k++) {
      if ((k & 0x3f) === 0) checkDeadline(ce._deadlineFrame);
      sum += numerator / denominator;
      denominator += increment;
    }
    result = result.sub(fromRaw(sum, -digits), prec);
    w = w.add(steps, prec);
  }

  result = result.add(w.ln(prec), prec).sub(BigDecimal.HALF.div(w, prec), prec);

  // The omitted correction has magnitude at most 1/(12w²).
  if (w.exponent + w._digitCount() - 1 >= Math.ceil((p + guard) / 2))
    return result;

  const bits = Math.ceil((p + guard) * Math.log2(10)) + 64;
  const wFp = toGridBits(w, BigInt(bits));
  const seriesFp = stirlingSeriesFixed(ce, wFp, bits, p, guard, 'digamma');
  return result.sub(fromFixedPoint(seriesFp, bits, prec), prec);
}

/**
 * Bignum Trigamma function ψ₁(z) = d/dz ψ(z) = d²/dz² ln(Γ(z))
 * Same recurrence/asymptotic structure as digamma but for the second derivative.
 */
export function bigTrigamma(
  ce: ComputeEngine,
  z: BigNum,
  prec: number
): BigNum {
  if (!z.isFinite()) return BigDecimal.NAN;
  return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) =>
    trigammaCore(ce, z, prec)
  );
}

function trigammaCore(ce: ComputeEngine, z: BigNum, prec: number): BigNum {
  // Reflection formula: ψ₁(1-z) + ψ₁(z) = π²/sin²(πz)
  if (z.isNegative()) {
    if (z.isInteger()) return BigDecimal.NAN;
    // `sin(π·z)` from the distance of z to the nearest integer
    // (`bigSinPi`): the sine of the product π·z loses digits near a
    // negative integer.
    const pi = BigDecimal.pi(prec);
    const s = bigSinPi(z, prec);
    return pi
      .mul(pi)
      .div(s.mul(s), prec)
      .sub(trigammaCore(ce, BigDecimal.ONE.sub(z, prec), prec), prec);
  }

  if (z.isZero()) return BigDecimal.NAN; // pole

  const p = prec;
  const guard = 10;
  // Shift to w ≈ p so the asymptotic series converges in ≈0.4·p terms rather
  // than running its full ≈π·w (see `gammalnCore`).
  const shift = Math.max(7, Math.ceil(p));

  // Recurrence: ψ₁(z+1) = ψ₁(z) - 1/z²
  let result = BigDecimal.ZERO;
  let w = z;
  if (w.lt(shift)) {
    // For w < 1 the reciprocal square can be arbitrarily large.
    if (w.lt(1)) {
      result = BigDecimal.ONE.div(w.mul(w), prec);
      w = w.add(BigDecimal.ONE, prec);
    }

    // For w ≥ 1, rounding w to d significant digits changes each reciprocal
    // square by at most 10^(1-d). Truncating a reciprocal to d decimal places
    // changes its square by less than 2 × 10^(-d). There are at most shift
    // terms, and ψ₁(z) ≥ 1/z > 1/shift here.
    const digits = prec + 2 * Math.ceil(Math.log10(shift)) + 5;
    const point = w.toPrecision(digits);
    const steps = shift - point.floor().toNumber();
    const fractionalDigits = Math.max(0, -point.exponent);
    const increment = pow10(fractionalDigits);
    let denominator = point.significand * pow10(Math.max(0, point.exponent));
    let sum = 0n;
    if (2 * fractionalDigits >= digits) {
      // Divide before squaring to keep the divisions on smaller integers.
      // Each reciprocal has scale 10^(-digits), so the sum of their squares
      // can be converted once at scale 10^(-2 * digits).
      const numerator = pow10(digits + fractionalDigits);
      for (let k = 0; k < steps; k++) {
        if ((k & 0x3f) === 0) checkDeadline(ce._deadlineFrame);
        const reciprocal = numerator / denominator;
        sum += reciprocal * reciprocal;
        denominator += increment;
      }
      result = result.add(fromRaw(sum, -2 * digits), prec);
    } else {
      const numerator = pow10(digits + 2 * fractionalDigits);
      for (let k = 0; k < steps; k++) {
        if ((k & 0x3f) === 0) checkDeadline(ce._deadlineFrame);
        sum += numerator / (denominator * denominator);
        denominator += increment;
      }
      result = result.add(fromRaw(sum, -digits), prec);
    }
    w = point.add(steps, prec);
  }

  // Factoring out 1/w makes the remainder bound relative to ψ₁(w).
  // After the first two terms, the remainder is at most 1/(6w³).
  const inverse = BigDecimal.ONE.div(w, prec);
  let factor = BigDecimal.ONE.add(inverse.mul(BigDecimal.HALF), prec);
  if (w.exponent + w._digitCount() - 1 < Math.ceil((p + guard) / 2)) {
    const bits = Math.ceil((p + guard) * Math.log2(10)) + 64;
    const wFp = toGridBits(w, BigInt(bits));
    const seriesFp = stirlingSeriesFixed(ce, wFp, bits, p, guard, 'trigamma');
    factor = factor.add(fromFixedPoint(seriesFp, bits, prec), prec);
  }
  return result.add(inverse._mulToPrecision(factor, prec), prec);
}

/**
 * Bignum Polygamma function ψₙ(z) = dⁿ/dzⁿ ψ(z)
 * Delegates to bigDigamma/bigTrigamma for n=0,1.
 * For n ≥ 2, uses recurrence + asymptotic expansion.
 *
 * An order above `POLYGAMMA_MAX_ORDER` answers NaN (the caller keeps the
 * expression symbolic): the cost grows with the order, and without a limit
 * an order of 10⁵ runs for minutes. The complex kernel `polygammaComplex`
 * uses the same limit.
 *
 * For an even order and a negative argument, terms of opposite sign cancel
 * (near a negative half-integer, the terms at ±(k + ½) nearly cancel in
 * pairs). The number of digits lost is the decimal order of the largest
 * term minus that of the result, at most. When it uses more than the guard
 * digits, the evaluation runs again with more guard digits, and the value is
 * accepted when the loss fits the new guard digits or, at an exact
 * half-integer, when the two values agree past the requested precision.
 * When neither holds at
 * `POLYGAMMA_MAX_GUARD` guard digits, the answer is NaN.
 */
export function bigPolygamma(
  ce: ComputeEngine,
  n: BigNum,
  z: BigNum,
  prec: number
): BigNum {
  const nNum = n.toNumber();
  if (!Number.isInteger(nNum) || nNum < 0 || nNum > POLYGAMMA_MAX_ORDER)
    return BigDecimal.NAN;
  if (nNum === 0) return bigDigamma(ce, z, prec); // already guarded
  if (nNum === 1) return bigTrigamma(ce, z, prec); // already guarded
  if (!z.isFinite() || z.isZero()) return BigDecimal.NAN;
  // `mul()` is exact. Only at an exact half-integer do the terms at ±(k + ½)
  // cancel exactly. Near one, two evaluations can agree because each rounds
  // away the distance to the half-integer (−1.5 − 10⁻²⁰⁰ at a precision of
  // 100), so agreement is not accepted there.
  const halfInteger = z.mul(2).isInteger();
  let guard = SPECIAL_FN_GUARD;
  let previous: BigNum | undefined;
  for (;;) {
    const working = prec + guard;
    const [result, largest] = polygammaCore(ce, nNum, z, working);
    if (!result.isFinite()) return result;
    const lost = result.isZero() ? working : largest - decimalOrder(result) + 1;
    if (lost <= guard - 8) return result.toPrecision(prec);
    // At an exact half-integer, the estimate is too high: two evaluations
    // with different guard digits that agree past the requested precision
    // are accepted.
    if (
      halfInteger &&
      previous !== undefined &&
      !result.isZero() &&
      decimalOrder(previous.sub(result, working)) <
        decimalOrder(result) - prec - 1
    )
      return result.toPrecision(prec);
    if (guard === POLYGAMMA_MAX_GUARD) return BigDecimal.NAN;
    // At an exact half-integer, the first increase is small: it is enough to
    // confirm the exact cancellation. Every other increase covers the
    // estimated loss.
    guard = Math.min(
      POLYGAMMA_MAX_GUARD,
      halfInteger && previous === undefined
        ? guard * 2
        : Math.max(guard * 2, lost + SPECIAL_FN_GUARD)
    );
    previous = result;
    checkDeadline(ce._deadlineFrame ?? ce._deadline);
  }
}

/** Maximum guard digits for cancellation in `bigPolygamma`. */
const POLYGAMMA_MAX_GUARD = SPECIAL_FN_GUARD + 500;

/**
 * The value of ψₙ(z) at `prec` digits, and the decimal order of the largest
 * term added to it, which bounds the digits lost to cancellation.
 */
function polygammaCore(
  ce: ComputeEngine,
  nNum: number,
  z: BigNum,
  prec: number
): [value: BigNum, largest: number] {
  const p = prec;
  const guard = 10;

  // The ratio of consecutive asymptotic terms is about
  // ((n + 2k)/(2πw))². Both the working precision and order contribute
  // to the shift so the high-order series reaches the tolerance.
  const shift = Math.ceil(p) + nNum;

  let w = z;
  let result = BigDecimal.ZERO;
  let largest = -Infinity;
  if (w.isNegative() && w.isInteger()) return [BigDecimal.NAN, largest];

  // Form (n−1)! once; round it before using it in powers and divisions.
  let factorial = 1n;
  for (let i = 2; i < nNum; i++) {
    if ((i & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    factorial *= BigInt(i);
  }
  const signedFactNm1 = new BigDecimal(
    nNum % 2 === 0 ? -factorial : factorial
  ).toPrecision(prec);
  const signedFactN = signedFactNm1._mulToPrecision(nNum, prec);
  const order = nNum + 1;

  // ψ⁽ⁿ⁾(z) = ψ⁽ⁿ⁾(z+1) + (−1)^{n+1} n!/z^{n+1}.
  // Sum negative-argument shifts in order so equal and opposite terms
  // can cancel before adding the much smaller terms farther from a pole.
  // For positive arguments, only an initial denominator below one needs
  // to keep its own scale.
  const decimalShift = w.isNegative() ? shift : 1;
  let decimalSteps = 0;
  while (w.lt(decimalShift)) {
    if ((decimalSteps++ & 0x3f) === 0) checkDeadline(ce._deadlineFrame);
    const term = signedFactN.div(w.pow(order, prec), prec);
    largest = Math.max(largest, decimalOrder(term));
    result = result.add(term, prec);
    // Adding one exactly also preserves the distance from the next pole.
    w = w.add(BigDecimal.ONE, prec);
  }

  const bits = Math.ceil((p + guard) * Math.log2(10)) + 64;
  const B = BigInt(bits);
  if (w.lt(shift)) {
    const steps = shift - w.floor().toNumber();
    const [sum, complete] = polygammaShift(ce, w, steps, order, bits);
    const shifted = signedFactN
      .div(w.pow(order, prec), prec)
      ._mulToPrecision(fromFixedPoint(sum, bits, prec), prec);
    largest = Math.max(largest, decimalOrder(shifted));
    result = result.addBounded(shifted, prec);
    if (!complete) return [result, largest];
    w = w.add(steps, prec);
  }

  // Factor out the leading (signed) (n−1)!/wⁿ. The series on the binary
  // grid then adds B₂ₖ·C(n+2k−1, 2k)/w²ᵏ without loss of relative scale.
  const leading = signedFactNm1.div(w.pow(nNum, prec), prec);
  let correction = new BigDecimal(nNum).div(w.mul(2), prec);
  // The first omitted term has magnitude n(n+1)/(12w²). For large w,
  // avoid forming a fixed-point integer whose width depends on |w|.
  if (w.exponent + w._digitCount() - 1 < Math.ceil((p + guard) / 2) + 4) {
    const series = stirlingSeriesFixed(
      ce,
      toGridBits(w, B),
      bits,
      p,
      guard,
      nNum
    );
    correction = correction.add(fromFixedPoint(series, bits, prec), prec);
  }
  const tail = leading._mulToPrecision(
    BigDecimal.ONE.add(correction, prec),
    prec
  );
  largest = Math.max(largest, decimalOrder(tail));
  return [result.addBounded(tail, prec), largest];
}

/** Sum ((w/(w+i))^order) for 0 ≤ i < steps on the 2^bits grid. */
function polygammaShift(
  ce: GammaContext,
  w: BigNum,
  steps: number,
  order: number,
  bits: number
): [sum: bigint, complete: boolean] {
  const B = BigInt(bits);
  const one = 1n << B;
  // For a short decimal point and a small order, form the denominator
  // powers exactly. The divisions are cheaper than computing the powers
  // of the ratios on the full-width grid.
  if (
    (w._digitCount() + Math.ceil(Math.log10(steps + 1))) * order <=
    bits / 4
  ) {
    const increment = pow10(Math.max(0, -w.exponent));
    let denominator = w.significand * pow10(Math.max(0, w.exponent));
    const power = BigInt(order);
    const numerator = (denominator ** power) << B;
    let sum = one;
    for (let i = 1; i < steps; i++) {
      if ((i & 0x3f) === 0) checkDeadline(ce._deadlineFrame);
      denominator += increment;
      sum += numerator / denominator ** power;
    }
    return [sum, true];
  }

  let denominator = toGridBits(w, B);
  const numerator = denominator << B;
  let sum = one;
  for (let i = 1; i < steps; i++) {
    if ((i & 0x3f) === 0) checkDeadline(ce._deadlineFrame);
    denominator += one;
    let base = numerator / denominator;
    let term = one;
    let exponent = order;
    while (exponent > 0) {
      if (exponent & 1) term = (term * base) >> B;
      exponent >>= 1;
      if (exponent > 0) base = (base * base) >> B;
    }
    // The integral bound on the remaining sum is the first omitted power
    // times 1 + (w+i)/(order−1). Its size and the order-amplified grid
    // truncation are covered by the 64 spare bits.
    if (term === 0n) return [sum, false];
    sum += term;
  }
  return [sum, true];
}

/**
 * Bignum Beta function B(a, b) = Γ(a)Γ(b)/Γ(a+b)
 * Uses bigGamma directly. The poles of Γ(a + b) are answered as in `beta()`.
 */
export function bigBeta(
  ce: ComputeEngine,
  a: BigNum,
  b: BigNum,
  prec: number
): BigNum {
  if (a.isInteger() && b.isInteger()) {
    const [n, m] =
      !a.isPositive() && b.isPositive()
        ? [a.neg(), b]
        : !b.isPositive() && a.isPositive()
          ? [b.neg(), a]
          : [];
    if (n !== undefined && m !== undefined) {
      if (n.lt(m)) return BigDecimal.NAN;
      const r = bigBeta(ce, m, n.sub(m, prec).add(BigDecimal.ONE, prec), prec);
      return m.toBigInt() % 2n === 0n ? r : r.neg();
    }
  }
  // `add()` is exact, so an integer sum is a pole of Γ(a + b).
  const s = a.add(b, prec);
  if (s.isInteger() && !s.isPositive() && !a.isInteger() && !b.isInteger())
    return BigDecimal.ZERO;
  const direct = withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) =>
    gammaCore(ce, a, prec)
      .mul(gammaCore(ce, b, prec))
      .div(gammaCore(ce, a.add(b, prec), prec), prec)
  );
  if (direct.isFinite()) return direct;
  // A Γ past the exponent range makes the quotient NaN while B(a, b) may be
  // representable. With `large` the larger operand and `small` the other (of
  // either sign, `large + small > 0`), B = Γ(small)·exp(−(ln Γ(large + small)
  // − ln Γ(large))), where the difference is `bigLnGammaRatio()`.
  const [large, small] = a.gte(b) ? [a, b] : [b, a];
  const sum = large.add(small, prec);
  if (!large.isPositive() || !sum.isPositive()) return BigDecimal.NAN;
  return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) => {
    const ratio = bigLnGammaRatio(ce, sum, small, prec);
    if (ratio === undefined) return BigDecimal.NAN;
    // `small` is not a pole (an integer pair is reduced above)
    const head = small.isPositive() ? undefined : gammaCore(ce, small, prec);
    const value = (
      head === undefined
        ? gammalnCore(ce, small, prec).sub(ratio, prec)
        : ratio.neg()
    ).exp(prec);
    const result = head === undefined ? value : value.mul(head);
    return result.isFinite() && !result.isZero() ? result : BigDecimal.NAN;
  });
}

// ---------------------------------------------------------------------------
// Bignum regularized incomplete gamma P(a,x)/Q(a,x) and beta I_x(a,b). Same
// algorithms as the machine kernels above (series for the lower gamma when
// x < a+1, Lentz continued fractions otherwise, beta reflection symmetry),
// carried out in BigDecimal at the working precision plus SPECIAL_FN_GUARD
// guard digits. The prefactor uses `gammalnCore` (already inside the raised
// precision). Convergence loops are capped and `checkDeadline`-guarded; inputs
// outside the validated domain return a NaN BigNum rather than wrong digits.
// ---------------------------------------------------------------------------

/** Lower regularized gamma P(a,x) via the power series, in BigDecimal. Must be
 *  called inside the guard-digit context with a > 0, 0 < x < a+1. */
/** The power series Σ xⁿ / (a(a+1)…(a+n)) of the lower incomplete gamma,
 *  without its prefactor: γ(a, x) = xᵃ e⁻ˣ · (this sum). Converges for every
 *  real `a` that is not a non-positive integer and every x ≥ 0. */
function bigGammaPSeriesSum(
  ce: ComputeEngine,
  a: BigNum,
  x: BigNum,
  prec: number
): BigNum {
  const p = prec;
  const tol = new BigDecimal(10).pow(-p, prec);
  let ap = a;
  let del = BigDecimal.ONE.div(a, prec);
  let sum = del;
  const maxTerms = 2000 + 20 * Math.ceil(Math.abs(x.toNumber())) + 20 * p;
  for (let n = 0; n < maxTerms; n++) {
    if ((n & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    ap = ap.add(BigDecimal.ONE, prec);
    del = del.mul(x).div(ap, prec);
    sum = sum.add(del, prec);
    if (del.abs().lt(sum.abs().mul(tol))) break;
  }
  return sum;
}

function bigGammaPSeries(
  ce: ComputeEngine,
  a: BigNum,
  x: BigNum,
  prec: number
): BigNum {
  const prefactor = a
    .mul(x.ln(prec))
    .sub(x, prec)
    .sub(gammalnCore(ce, a, prec), prec)
    .exp(prec);
  return bigGammaPSeriesSum(ce, a, x, prec).mul(prefactor);
}

/** Upper regularized gamma Q(a,x) = Γ(a, x)/Γ(a) for x > 0 and an order
 *  that is not a pole of Γ, in BigDecimal, with Γ(a, x) from
 *  `bigIncompleteGammaUpper`. That kernel uses the Legendre continued
 *  fraction only where it converges in a reasonable number of terms, and
 *  the series elsewhere. At a small x the fraction converges slowly (the
 *  error falls about like exp(−4·√(n·x)) after n terms) and reaches its
 *  iteration cap: Q(0.5, 3) at 300 digits and Q(−1.5, 0.1) at 50 digits
 *  were NaN. Called inside the guard-digit context.
 *
 *  Where the fraction is used, Q is its value times the prefactor
 *  xᵃ e⁻ˣ / Γ(a), computed as one exponential, exp(a·ln x − x − ln Γ(a)),
 *  for a > 0: Γ(a, x) and Γ(a) can each be out of the BigDecimal exponent
 *  range when Q is not (Q(10¹⁵, 2.1·10¹⁵) ≈ 2.08·10⁻¹⁵⁵⁵⁰⁴⁶³⁵³⁵⁹⁶⁶⁶, while
 *  Γ(10¹⁵) is about 10^(1.4·10¹⁶)). */
function bigGammaQUpperTail(
  ce: ComputeEngine,
  a: BigNum,
  x: BigNum,
  prec: number
): BigNum {
  const fraction = bigUpperGammaFraction(ce, a, x, prec);
  if (fraction !== undefined) {
    const prefactor = a.isPositive()
      ? a
          .mul(x.ln(prec))
          .sub(x, prec)
          .sub(gammalnCore(ce, a, prec), prec)
          .exp(prec)
      : a
          .mul(x.ln(prec))
          .sub(x, prec)
          .exp(prec)
          .div(bigGamma(ce, a, prec), prec);
    return prefactor.mul(fraction);
  }
  return bigUpperGammaBySubtraction(ce, a, x, prec).div(
    bigGamma(ce, a, prec),
    prec
  );
}

/** The Legendre continued fraction of the upper incomplete gamma (Lentz),
 *  without its prefactor: Γ(a, x) = xᵃ e⁻ˣ · (this value). Converges for
 *  every real `a` and every x > 0; ends on `GAMMA_CF_CONSECUTIVE` factors in a
 *  row within 10⁻ᵖ of 1, and is NaN when the iteration cap is reached. */
function bigGammaQContinuedFractionValue(
  ce: ComputeEngine,
  a: BigNum,
  x: BigNum,
  prec: number
): BigNum {
  const p = prec;
  const tol = new BigDecimal(10).pow(-p, prec);
  const tiny = new BigDecimal(10).pow(-(2 * p), prec);
  let b = x.add(BigDecimal.ONE, prec).sub(a, prec);
  let c = BigDecimal.ONE.div(tiny, prec);
  let d = BigDecimal.ONE.div(b, prec);
  let h = d;
  let settled = 0;
  const maxTerms = 2000 + 20 * p;
  for (let i = 1; i < maxTerms; i++) {
    if ((i & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    const an = new BigDecimal(i).sub(a, prec).mul(-i); // −i·(i−a)
    b = b.add(BigDecimal.TWO, prec);
    d = an.mul(d).add(b, prec);
    if (d.abs().lt(tiny)) d = tiny;
    c = b.add(an.div(c, prec), prec);
    if (c.abs().lt(tiny)) c = tiny;
    d = BigDecimal.ONE.div(d, prec);
    const del = d.mul(c);
    // A product of BigDecimal values is exact, so without the rounding the
    // digits of `h` grew by about 2p at each term: 1.9 million digits after
    // the 1963 terms of Γ(10⁴, 10001) at 524 digits, which took 4 s.
    h = h.mul(del).toPrecision(p);
    settled = del.sub(BigDecimal.ONE, prec).abs().lt(tol) ? settled + 1 : 0;
    if (settled >= GAMMA_CF_CONSECUTIVE) return h;
  }
  return BigDecimal.NAN;
}

/** The incomplete gamma kernels in BigDecimal do not use their series and
 *  continued fractions for an argument x below 10^(this value). Their sums
 *  then add numbers whose exponents differ by about −log10 x digits or
 *  more, which the exact BigDecimal addition aligns with a bigint of that
 *  many digits: at x = 10⁻¹⁰⁰⁰⁰⁰⁰⁰⁰⁰, `Gamma(5.5, x)` and
 *  `GammaRegularized(0.5, x)` ran 8 s, then threw "Maximum BigInt size
 *  exceeded". At x = 10⁻¹⁰⁰⁰⁰⁰ they take a few milliseconds. Below it, the
 *  regularized kernels use the leading term of the series
 *  (`tinyGammaPLeadingTerm`), and the other kernels decline (they are NaN,
 *  and the caller uses the machine kernel). */
const INCOMPLETE_GAMMA_MIN_MAGNITUDE = -100_000;

/**
 * The leading term of the lower regularized gamma P(a, x) = γ(a, x)/Γ(a)
 * at a tiny x > 0, as `{ log, negative }`: P is about x^a/Γ(a + 1), with
 * `log` = a·ln x − ln|Γ(a + 1)| and `negative` the sign of Γ(a + 1). Called
 * inside the guard-digit context, for a real `a` that is not a
 * non-positive integer. Returns `undefined` when the terms after the
 * leading one are not below the working precision.
 *
 * From the series γ(a, x) = xᵃ e⁻ˣ Σ_{n≥0} xⁿ/(a(a+1)…(a+n)),
 * P = xᵃ/Γ(a + 1) · e⁻ˣ · (1 + x/(a+1) + x²/((a+1)(a+2)) + …). With d the
 * smallest |a + k| for k ≥ 1, and x ≤ d/2, the relative difference from the
 * leading term is at most about x·(1 + 2/d). The leading term is used when
 * that bound is below 10^−(precision + 1).
 */
function tinyGammaPLeadingTerm(
  ce: ComputeEngine,
  a: BigNum,
  x: BigNum,
  prec: number
): { log: BigNum; negative: boolean } | undefined {
  const a1 = a.add(BigDecimal.ONE, prec);
  // For a > −1 the smallest |a + k| is a + 1. Below, it is the distance of
  // `a` to the nearest integer, which is then −k for a k ≥ 1.
  const d = a.gt(BigDecimal.NEGATIVE_ONE)
    ? a1
    : a.sub(a.floor(), prec).lt(a.ceil().sub(a, prec))
      ? a.sub(a.floor(), prec)
      : a.ceil().sub(a, prec);
  if (d.isZero()) return undefined;
  const bound = decimalMagnitude(x) + Math.max(0, 1 - decimalMagnitude(d)) + 1;
  if (bound > -prec - 1) return undefined;
  const log = a.mul(x.ln(prec)).sub(gammalnOnePlus(ce, a, prec), prec);
  // For a + 1 < 1/2, Γ(a + 1) = π/(sin(π(a + 1))·Γ(−a)) with Γ(−a) > 0, so
  // its sign is the sign of sin(π(a + 1)). Above, Γ(a + 1) is positive.
  const negative = a1.lt(BigDecimal.HALF) && bigSinPi(a1, prec).isNegative();
  return { log, negative };
}

/**
 * ln Γ(1 + a), with a relative error near the working precision also when
 * |a| is tiny.
 *
 * ln Γ(1 + a) is about −γ·a near a = 0, but `gammalnCore` computes it with
 * an absolute error near 10^−precision: at a = 10⁻¹⁰⁰ and 45 digits it gave
 * −1.2·10⁻⁴³ for −5.8·10⁻¹⁰¹. For |a| < 1, the log-gamma is computed with
 * about −log10|a| more digits (`1 + a` is exact, because the BigDecimal
 * addition is exact). When that would be more digits than the working
 * precision (|a| < 10^−precision), the Taylor series
 * ln Γ(1 + a) = −γ·a + ζ(2)/2·a² − ζ(3)/3·a³ + … is used with its first two
 * terms: the first term left out is below 10^(−2·precision) relative to the
 * sum.
 */
function gammalnOnePlus(ce: ComputeEngine, a: BigNum, prec: number): BigNum {
  if (a.isZero()) return BigDecimal.ZERO;
  const mag = decimalMagnitude(a);
  const a1 = a.add(BigDecimal.ONE, prec);
  if (mag > 0) return gammalnCore(ce, a1, prec);
  if (-mag > prec) {
    // ζ(2)/2 = π²/12
    const halfZeta2 = BigDecimal.pi(prec)
      .mul(BigDecimal.pi(prec))
      .div(12, prec);
    return a.mul(a.mul(halfZeta2).sub(BigDecimal.eulerGamma(prec), prec));
  }
  return gammalnCore(ce, a1, prec - mag + 2).toPrecision(prec);
}

/** The upper regularized gamma Q(a, x) = 1 − P(a, x) from the leading term
 *  of P at a tiny x (`tinyGammaPLeadingTerm`), or NaN when that term is not
 *  enough. Q = −expm1(log) when Γ(a + 1) is positive, so that a value of P
 *  close to 1 (a tiny order) does not lose digits to the subtraction, and
 *  Q = 1 + exp(log) when it is negative. Called inside the guard-digit
 *  context. */
function tinyGammaQ(
  ce: ComputeEngine,
  a: BigNum,
  x: BigNum,
  prec: number
): BigNum {
  const term = tinyGammaPLeadingTerm(ce, a, x, prec);
  if (term === undefined) return BigDecimal.NAN;
  return term.negative
    ? BigDecimal.ONE.add(term.log.exp(prec), prec)
    : term.log.expm1(prec).neg();
}

/**
 * Bignum upper regularized incomplete gamma Q(a, x) = Γ(a, x)/Γ(a) for a
 * NEGATIVE NON-INTEGER order `a` and x > 0, where Γ(a) is finite and of
 * either sign (`bigGammaQUpperTail`). Precision scales with
 * `prec`. Returns NaN outside that domain.
 */
export function bigGammaQNegativeOrder(
  ce: ComputeEngine,
  a: BigNum,
  x: BigNum,
  prec: number
): BigNum {
  if (a.isNaN() || x.isNaN()) return BigDecimal.NAN;
  if (!a.isFinite() || !x.isFinite()) return BigDecimal.NAN;
  if (!a.isNegative() || a.isInteger()) return BigDecimal.NAN;
  if (!x.isPositive()) return BigDecimal.NAN;
  if (decimalMagnitude(x) < INCOMPLETE_GAMMA_MIN_MAGNITUDE)
    return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) =>
      tinyGammaQ(ce, a, x, prec)
    );
  return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) => {
    const tail = bigGammaQUpperTail(ce, a, x, prec);
    // A tiny order at a small x: the upper tail declines, and the leading
    // term of P gives Q when x is small enough (`bigGammaQ`).
    return tail.isNaN() ? tinyGammaQ(ce, a, x, prec) : tail;
  });
}

/**
 * Bignum lower regularized incomplete gamma P(a,x) = γ(a,x)/Γ(a), for a > 0
 * and x ≥ 0. Precision scales with `prec`. Returns a NaN
 * BigNum outside the validated domain.
 */
export function bigGammaP(
  ce: ComputeEngine,
  a: BigNum,
  x: BigNum,
  prec: number
): BigNum {
  if (a.isNaN() || x.isNaN()) return BigDecimal.NAN;
  if (!a.isFinite() || !x.isFinite()) return BigDecimal.NAN;
  if (!a.isPositive()) return BigDecimal.NAN;
  if (x.isNegative()) return BigDecimal.NAN;
  if (x.isZero()) return BigDecimal.ZERO;
  if (decimalMagnitude(x) < INCOMPLETE_GAMMA_MIN_MAGNITUDE)
    return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) => {
      const term = tinyGammaPLeadingTerm(ce, a, x, prec);
      return term === undefined ? BigDecimal.NAN : term.log.exp(prec);
    });
  // Series when x < 2a+2, 1 − Q otherwise (Q is then small, so the
  // subtraction loses nothing; `bigGammaQUpperTail`). The band just above
  // the machine boundary x = a+1 is where the continued fraction converges
  // slowest (linearly, ~x/digit near x = a+1) — at high precision the power
  // series, which needs only ≈(x−a)+O(p) terms there, is far cheaper, so this
  // boundary is pushed out well past NR's machine-precision x = a+1.
  return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) =>
    x.lt(a.mul(2).add(BigDecimal.TWO, prec))
      ? bigGammaPSeries(ce, a, x, prec)
      : BigDecimal.ONE.subBounded(bigGammaQUpperTail(ce, a, x, prec), prec)
  );
}

/** Below this, 1 − P(a, x) is too small to take from the series: it would lose
 *  `-log10` of it digits of the `SPECIAL_FN_GUARD` guard digits (Q(500, 911.6)
 *  = 1e-50 came out as −7e-43 at 21 digits). Six digits leave eighteen. */
const BIG_GAMMA_Q_SERIES_MIN = new BigDecimal('1e-6');

/** The smallest cancelled value (1 − P from the series, or 1 − I_{1−x}(b, a)
 *  from the symmetric beta fraction) that the bignum kernels keep when the
 *  direct continued fraction declines at its iteration cap. The subtraction
 *  loses `-log10` of the value digits out of the `SPECIAL_FN_GUARD` guard
 *  digits; at this floor four guard digits remain for the series' own
 *  rounding, so the result still carries every requested digit. (Q(1e-10,
 *  1e-10) = 2.2e-9 and I_x(1, 1e-6) = 2.3e-5 at x = 1 − 1e-10 are such cases:
 *  the fraction is too slow at a tiny x, or that close to 1, and the
 *  cancelled value is right to the requested precision.) */
const BIG_CANCELLED_MIN = new BigDecimal(`1e-${SPECIAL_FN_GUARD - 4}`);

/**
 * Bignum upper regularized incomplete gamma Q(a,x) = Γ(a,x)/Γ(a) = 1 − P(a,x),
 * for a > 0 and x ≥ 0. Precision scales with `prec`. Below
 * x = 2a+2 the series is cheaper (see bigGammaP), and Q = 1 − P is taken from
 * it while Q is at least `BIG_GAMMA_Q_SERIES_MIN`; a smaller Q, and every
 * x ≥ 2a+2, comes from Γ(a, x)/Γ(a) directly (`bigGammaQUpperTail`) so the
 * tail keeps its relative precision. When that declines (it is NaN when its
 * computation would need more guard digits than its limit), the series value
 * is kept while it is at least `BIG_CANCELLED_MIN`. Returns a NaN BigNum
 * outside the validated domain.
 */
export function bigGammaQ(
  ce: ComputeEngine,
  a: BigNum,
  x: BigNum,
  prec: number
): BigNum {
  if (a.isNaN() || x.isNaN()) return BigDecimal.NAN;
  if (!a.isFinite() || !x.isFinite()) return BigDecimal.NAN;
  if (!a.isPositive()) return BigDecimal.NAN;
  if (x.isNegative()) return BigDecimal.NAN;
  if (x.isZero()) return BigDecimal.ONE;
  if (decimalMagnitude(x) < INCOMPLETE_GAMMA_MIN_MAGNITUDE)
    return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) =>
      tinyGammaQ(ce, a, x, prec)
    );
  return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) => {
    let q: BigNum | undefined;
    if (x.lt(a.mul(2).add(BigDecimal.TWO, prec))) {
      q = BigDecimal.ONE.sub(bigGammaPSeries(ce, a, x, prec), prec);
      if (q.gte(BIG_GAMMA_Q_SERIES_MIN)) return q;
    }
    const tail = bigGammaQUpperTail(ce, a, x, prec);
    if (!tail.isNaN()) return tail;
    if (q !== undefined && q.gte(BIG_CANCELLED_MIN)) return q;
    // A tiny order at a small x (a = 10⁻¹⁰⁰, x = 10⁻¹⁰⁰⁰): Q is about
    // −a·ln x, the subtraction 1 − P loses every digit, and the upper tail
    // declines. The leading term of P gives Q without the subtraction when
    // x is small enough (it is NaN otherwise).
    return tinyGammaQ(ce, a, x, prec);
  });
}

/** The decimal order of magnitude of `x` (floor(log10 |x|) + 1), and
 *  −Infinity for 0. */
function decimalMagnitude(x: BigNum): number {
  return x.isZero() ? -Infinity : x.exponent + x._digitCount();
}

/** The value of the upper incomplete gamma that `bigUpperGammaBySeries` or
 *  `bigUpperGammaNonPositiveInteger` computes, and the number of decimal
 *  digits that the subtractions in the computation lost. The value is NaN
 *  and `lost` is Infinity when the kernel declines: its estimated cost is
 *  above `UPPER_GAMMA_MAX_WORK`, or its loop did not converge. */
type UpperGammaResult = { value: BigNum; lost: number };

const UPPER_GAMMA_DECLINED: UpperGammaResult = {
  value: BigDecimal.NAN,
  lost: Infinity,
};

/** The series and the recurrence of the upper incomplete gamma decline
 *  (their result is NaN, and the caller uses the machine kernel) when the
 *  number of their terms times the number of digits is estimated above this
 *  value. A term costs about 1 µs at 74 digits (measured: the 18 000 terms
 *  of Γ(10⁶, 999 999) at precision 50 took 20 ms), so the limit is about
 *  0.3 s at that precision. Without it, Γ(10¹², 10¹² + 1) at precision 50
 *  ran its series for about 1.8·10⁷ terms (14 s). */
const UPPER_GAMMA_MAX_WORK = 2e7;

/**
 * An upper estimate of the number of terms of the series of
 * `bigUpperGammaBySeries` at `digits` digits, or Infinity when it is above
 * `maxTerms`.
 *
 * For s < z the terms first grow, while s + n < z: at most z − s terms.
 * After that, from m₀ = max(s, z), each term is the previous one times
 * z/(m₀ + j), and the terms fall by `digits` (plus 4) decimal digits after
 * N terms when N·ln(m₀/z) + N²/(2(m₀ + N)) ≥ (digits + 4)·ln 10, a lower
 * bound of Σ_{j≤N} ln((m₀ + j)/z) (from ln(1 + u) ≥ u/(1 + u)). N is found
 * by doubling. Near s ≈ z, N is about √(2·z·digits·ln 10).
 */
function upperGammaSeriesTerms(
  s: number,
  z: number,
  digits: number,
  maxTerms: number
): number {
  const rising = s < z ? Math.ceil(z - s) : 0;
  if (!(rising <= maxTerms)) return Infinity;
  const m0 = Math.max(s, z);
  const target = (digits + 4) * Math.LN10;
  const fall = (n: number) => n * Math.log(m0 / z) + (n * n) / (2 * (m0 + n));
  let n = 1;
  while (fall(n) < target) {
    n *= 2;
    if (rising + n / 2 > maxTerms) return Infinity;
  }
  return rising + n;
}

/**
 * An upper bound, in decimal digits, of the growth of the terms of
 * `bigUpperGammaBySeries` while s + n crosses (−z, z), for s < −z (the
 * crossing is then still to come). The factors larger than 1 are z/|x| for
 * the points x = k + f in (−z, z), with k an integer and f = s − ⌊s⌋ in
 * (0, 1). The points with |x| ≥ 1 add at most 2z (natural logarithm): on
 * each side, Σ ln(z/|x|) ≤ ∫₀^z ln(z/x) dx = z, since ln(z/x) decreases.
 * The two points with |x| < 1, f and f − 1, are added one by one, with
 * log10 from the BigDecimal exponents: f can be smaller than the smallest
 * double (s = −2 + 10⁻⁴⁰⁰) or round to 0 in a double (s = −10²⁰ − 0.5, where
 * a loop over s + n in doubles found a factor z/0).
 */
function upperGammaCrossingGain(s: BigNum, z: BigNum, prec: number): number {
  const f = s.sub(s.floor(), prec);
  let gain = (2 * z.toNumber()) / Math.LN10;
  for (const x of [f, BigDecimal.ONE.sub(f, prec)])
    if (x.lt(z)) gain += decimalMagnitude(z) + 1 - decimalMagnitude(x);
  return gain;
}

/**
 * Γ(s, z) = Γ(s) − γ(s, z) for real s that is not a non-positive integer
 * and real z > 0, with the lower function from its Tricomi series
 * γ(s, z) = zˢ e⁻ᶻ Σ_{n≥0} zⁿ / (s)_{n+1}. Called inside the guard-digit
 * context of `bigUpperGammaBySubtraction`.
 *
 * The series converges for every such s. Each term is the previous one
 * times z/(s + n), a factor larger than 1 only where |s + n| < z. So for a
 * negative s the terms can decrease, then grow while s + n crosses
 * (−z, z), then decrease again. The loop stops at a term below the
 * tolerance when s + n > z, or when s + n < −z and the term times the
 * growth of the crossing (`upperGammaCrossingGain`) is below the
 * tolerance. The digits lost are those of the largest of Γ(s) and the
 * terms, relative to the result.
 *
 * The series declines when it would be slow (`upperGammaSeriesTerms`,
 * `UPPER_GAMMA_MAX_WORK`): near s ≈ z it needs about √(2·z·D) terms for D
 * digits, and it is used for a large z only when the continued fraction
 * has reached its cap or s > z − 1.
 */
function bigUpperGammaBySeries(
  ce: ComputeEngine,
  s: BigNum,
  z: BigNum,
  prec: number
): UpperGammaResult {
  const p = prec;
  const zNum = z.toNumber();
  const estimate = upperGammaSeriesTerms(
    s.toNumber(),
    zNum,
    p,
    UPPER_GAMMA_MAX_WORK / p
  );
  if (!Number.isFinite(estimate)) return UPPER_GAMMA_DECLINED;
  const tol = new BigDecimal(10).pow(-p, prec);
  let ap = s;
  let term = BigDecimal.ONE.div(s, prec);
  let sum = term;
  let largest = decimalMagnitude(term);
  const minusZ = z.neg();
  // The decimal digits that the factors z/(s + n) larger than 1 add, for
  // the n with |s + n| < z that are still to come (used only for s < −z)
  const crossingGain = s.lt(minusZ) ? upperGammaCrossingGain(s, z, prec) : 0;
  // The estimate does not count the digits that the sum loses to the
  // alternating signs of the terms for s < 0 (they are found after the
  // loop, and the computation is then made again with more digits).
  const maxTerms =
    2000 + 20 * p + 2 * estimate + 20 * Math.ceil(Math.min(zNum, estimate));
  let converged = false;
  for (let n = 0; n < maxTerms; n++) {
    if ((n & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    ap = ap.add(BigDecimal.ONE, prec);
    term = term.mul(z).div(ap, prec);
    sum = sum.add(term, prec);
    largest = Math.max(largest, decimalMagnitude(term));
    if (ap.gt(z) && term.abs().lt(sum.abs().mul(tol))) {
      converged = true;
      break;
    }
    if (
      ap.lt(minusZ) &&
      decimalMagnitude(term) + crossingGain < decimalMagnitude(sum) - p - 1
    ) {
      converged = true;
      break;
    }
  }
  if (!converged) return UPPER_GAMMA_DECLINED;
  const prefactor = s.mul(z.ln(prec)).sub(z, prec).exp(prec);
  const gammaS = bigGamma(ce, s, prec);
  const value = gammaS.subBounded(prefactor.mul(sum), prec);
  if (value.isZero()) return { value, lost: Infinity };
  const top = Math.max(
    decimalMagnitude(gammaS),
    decimalMagnitude(prefactor) + Math.max(largest, decimalMagnitude(sum))
  );
  return { value, lost: Math.max(0, top - decimalMagnitude(value)) };
}

/** `bigUpperGammaNonPositiveInteger` declines above this order |s|: its
 *  recurrence takes |s| steps (Γ(−10⁶, 1) at precision 50 took 870 ms). For
 *  −s at least the number of digits, the continued fraction is used first
 *  (`bigUpperGammaFraction`), and it converges in few terms there, so the
 *  recurrence runs for a larger |s| only when that fraction reached its
 *  cap. */
const UPPER_GAMMA_MAX_RECURRENCE = 10_000;

/**
 * Γ(−n, z) for an integer n ≥ 0 and real z > 0, from
 * Γ(0, z) = E₁(z) = −γ − ln z + Σ_{k≥1} (−1)^{k+1} zᵏ / (k·k!) and the
 * downward recurrence Γ(a − 1, z) = (Γ(a, z) − z^{a−1} e⁻ᶻ)/(a − 1)
 * (DLMF 8.8.2), applied n times. Called inside the guard-digit context of
 * `bigUpperGammaBySubtraction`. The split Γ(s) − γ(s, z) is not available
 * here: Γ(s) is a pole. The digits lost in the alternating sum and in each
 * subtraction of the recurrence are added up. Declines for
 * n > `UPPER_GAMMA_MAX_RECURRENCE`, and when the series of E₁, which needs
 * more than e·z terms, is estimated above `UPPER_GAMMA_MAX_WORK`.
 */
function bigUpperGammaNonPositiveInteger(
  ce: ComputeEngine,
  n: number,
  z: BigNum,
  prec: number
): UpperGammaResult {
  const p = prec;
  const zNum = z.toNumber();
  if (n > UPPER_GAMMA_MAX_RECURRENCE) return UPPER_GAMMA_DECLINED;
  if (!((3 * zNum + 2 * p) * p <= UPPER_GAMMA_MAX_WORK))
    return UPPER_GAMMA_DECLINED;
  const tol = new BigDecimal(10).pow(-p, prec);
  const eulerGamma = BigDecimal.eulerGamma(prec);
  const lnZ = z.ln(prec);
  // zᵏ/k!, then the term zᵏ/(k·k!) with its sign
  let power = BigDecimal.ONE;
  let sum = BigDecimal.ZERO;
  let largest = Math.max(decimalMagnitude(eulerGamma), decimalMagnitude(lnZ));
  const maxTerms = 2000 + 20 * Math.ceil(zNum) + 20 * p;
  let converged = false;
  for (let k = 1; k < maxTerms; k++) {
    if ((k & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    power = power.mul(z).div(k, prec);
    const term = power.div(k, prec);
    sum = k % 2 === 1 ? sum.add(term, prec) : sum.sub(term, prec);
    largest = Math.max(largest, decimalMagnitude(term));
    if (k > zNum && term.lt(sum.abs().mul(tol))) {
      converged = true;
      break;
    }
  }
  if (!converged) return UPPER_GAMMA_DECLINED;
  let g = sum.sub(eulerGamma, prec).sub(lnZ, prec);
  if (g.isZero()) return { value: g, lost: Infinity };
  let lost = Math.max(0, largest - decimalMagnitude(g));
  // z^{a−1} e⁻ᶻ, divided by z at each step
  let t = z.neg().exp(prec).div(z, prec);
  for (let a = 0; a > -n; a--) {
    if ((a & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    if (a < 0) t = t.div(z, prec);
    const difference = g.subBounded(t, prec);
    if (difference.isZero()) return { value: difference, lost: Infinity };
    lost += Math.max(
      0,
      Math.max(decimalMagnitude(g), decimalMagnitude(t)) -
        decimalMagnitude(difference)
    );
    g = difference.div(a - 1, prec);
  }
  return { value: g, lost };
}

/** The guard digits of `bigUpperGammaBySubtraction` stay below this multiple
 *  of the working precision (plus `SPECIAL_FN_GUARD`). A computation that
 *  would need more answers NaN, and the caller uses the machine kernel. */
const UPPER_GAMMA_MAX_GUARD_FACTOR = 8;

/**
 * The Legendre continued fraction of Γ(s, z) without its prefactor zˢ e⁻ᶻ
 * (`bigGammaQContinuedFractionValue`) at the current precision D, where it
 * is used first, and undefined elsewhere or when it reaches its iteration
 * cap. Called inside a guard-digit context, with z > 0. The fraction
 * converges for every real s and z > 0; it is used:
 *
 * - for s ≤ −D, at any z > 0. There it converges in at most about 3.3·D
 *   terms, and in fewer for a larger −s (measured against mpmath, at
 *   D = 74, 144 and 524, for −s from D to 3D and z from 10⁻³⁰⁰ to D/4: all
 *   correct to D − 1 digits; 17 terms for Γ(−10⁶, 1) at D = 74). The
 *   recurrence of `bigUpperGammaNonPositiveInteger` takes −s steps, and the
 *   series of `bigUpperGammaBySeries` loses digits to Γ(s), which is tiny.
 * - for z ≥ D/4, and also z ≥ s + 1 for a positive s. For a small s it
 *   converges in about 0.33·D²/z terms (measured), so it is not used for a
 *   small z. In the band s + 1 ≤ z < 2s + 2 it needs more terms than for a
 *   larger z (about 2000 terms at s = 10⁴, z = s + 1, D = 524), but the
 *   series there subtracts nearly equal numbers: Γ(s, z) is a small part of
 *   Γ(s) (at s = 10⁴, z = 1.5·10⁴ about 800 digits are lost).
 */
function bigUpperGammaFraction(
  ce: ComputeEngine,
  s: BigNum,
  z: BigNum,
  prec: number
): BigNum | undefined {
  const digits = prec;
  const applies =
    s.lte(-digits) ||
    (z.gte(digits / 4) &&
      (!s.isPositive() || z.gte(s.add(BigDecimal.ONE, prec))));
  if (!applies) return undefined;
  const fraction = bigGammaQContinuedFractionValue(ce, s, z, prec);
  return fraction.isNaN() ? undefined : fraction;
}

/**
 * Γ(s, z) for real s and z > 0, by a computation that subtracts: E₁ and the
 * downward recurrence for a non-positive integer s
 * (`bigUpperGammaNonPositiveInteger`), Γ(s) − γ(s, z) otherwise
 * (`bigUpperGammaBySeries`). They subtract nearly equal numbers when the
 * result is small compared to the terms. The kernels return the number of
 * digits lost, and when it is more than the guard digits, the computation
 * is made again with that many more guard digits. NaN when a kernel
 * declines.
 */
function bigUpperGammaBySubtraction(
  ce: ComputeEngine,
  s: BigNum,
  z: BigNum,
  prec: number
): BigNum {
  const p = prec;
  const nonPositiveInteger = s.isInteger() && !s.isPositive();
  if (nonPositiveInteger && !Number.isSafeInteger(s.toNumber()))
    return BigDecimal.NAN;
  let guard = SPECIAL_FN_GUARD;
  const maxGuard = UPPER_GAMMA_MAX_GUARD_FACTOR * p + SPECIAL_FN_GUARD;
  while (guard <= maxGuard) {
    let lost = 0;
    const value = withGuardDigits(prec, guard, (prec) => {
      const result = nonPositiveInteger
        ? bigUpperGammaNonPositiveInteger(ce, -s.toNumber(), z, prec)
        : bigUpperGammaBySeries(ce, s, z, prec);
      lost = result.lost;
      return result.value;
    });
    // Keep at least 8 of the guard digits after the loss.
    if (lost <= guard - 8) return value;
    if (!Number.isFinite(lost)) return BigDecimal.NAN;
    guard = Math.ceil(lost) + SPECIAL_FN_GUARD;
  }
  return BigDecimal.NAN;
}

/** `bigIncompleteGammaUpper` declines (it is NaN, and the caller uses the
 *  machine kernel) above this z. The continued fraction then works on
 *  numbers with as many digits as z has before its decimal point (it adds
 *  2 to z + 1 − s at each term): Γ(2, 10¹⁰⁰⁰⁰⁰) took 1.7 s, and gave 0, as
 *  e⁻ᶻ is out of the BigDecimal exponent range there. Above 10¹⁸, the
 *  value is in that range only in a narrow band of s near
 *  z / (ln z) (0.434·z is the base-10 exponent of eᶻ, above 4·10¹⁷). */
const UPPER_GAMMA_MAX_Z = new BigDecimal('1e18');

/**
 * Bignum upper incomplete gamma Γ(s, z) = ∫_z^∞ t^{s−1} e^{−t} dt, for real s
 * and real z > 0, at the working precision `prec`. Returns
 * NaN for z ≤ 0 (the value is then complex in general, and the caller uses
 * the complex kernel), for a non-finite operand, and where no kernel is
 * fast and correct (the caller then uses the machine kernel).
 *
 * The Legendre continued fraction, Γ(s, z) = zˢ e⁻ᶻ · (the fraction), is
 * used where it converges in few terms (`bigUpperGammaFraction`). Elsewhere,
 * and where it reaches its iteration cap, the value is from a computation
 * that subtracts (`bigUpperGammaBySubtraction`).
 */
export function bigIncompleteGammaUpper(
  ce: ComputeEngine,
  s: BigNum,
  z: BigNum,
  prec: number
): BigNum {
  if (s.isNaN() || z.isNaN()) return BigDecimal.NAN;
  if (!s.isFinite() || !z.isFinite()) return BigDecimal.NAN;
  if (!z.isPositive()) return BigDecimal.NAN;
  if (decimalMagnitude(z) < INCOMPLETE_GAMMA_MIN_MAGNITUDE)
    return BigDecimal.NAN;
  if (z.gt(UPPER_GAMMA_MAX_Z)) return BigDecimal.NAN;
  // A tiny |s|: Γ(s, z) = E₁(z) = Γ(0, z) to a relative error of about
  // |s|·(|ln z| + 1), below 10^−(p+6) here, since |ln z| < 10⁶ in the domain
  // above. The subtraction route loses about −log₁₀|s| digits and declined
  // (NaN), and the machine kernel answered with its 16 digits.
  if (!s.isZero() && decimalMagnitude(s) < -(prec + 12))
    return bigIncompleteGammaUpper(ce, BigDecimal.ZERO, z, prec);
  let usedFraction = false;
  const value = withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) => {
    const fraction = bigUpperGammaFraction(ce, s, z, prec);
    if (fraction === undefined) return BigDecimal.NAN;
    usedFraction = true;
    return s.mul(z.ln(prec)).sub(z, prec).exp(prec).mul(fraction);
  });
  return usedFraction ? value : bigUpperGammaBySubtraction(ce, s, z, prec);
}

/** `bigIncompleteGammaUpperNegative` declines above |s| = this order, and
 *  above the work (terms × digits) that `UPPER_GAMMA_MAX_WORK` allows. */
const UPPER_GAMMA_NEGATIVE_MAX_ORDER = 10_000;

/** Up to this positive integer order, Γ(n, z) at z < 0 is the exact
 *  polynomial (n − 1)! Σ_{k<n} zᵏ/k! times e⁻ᶻ, with no cancellation and an
 *  exact 0 at the roots of the polynomial (Γ(2, −1) = 0). */
const UPPER_GAMMA_NEGATIVE_POLYNOMIAL_ORDER = 64;

type UpperGammaNegativeResult = {
  re: BigNum;
  im: BigNum;
  lost: number;
};

const UPPER_GAMMA_NEGATIVE_DECLINED: UpperGammaNegativeResult = {
  re: BigDecimal.NAN,
  im: BigDecimal.NAN,
  lost: Infinity,
};

/**
 * Σ_{k≥0} xᵏ / (k!·(s + k)) for x > 0 and s not a non-positive integer
 * (the series of γ(s, −x) = (−x)ˢ·Σ, DLMF 8.7.1 with 8.2.1), or, with
 * `s = undefined`, Σ_{k≥1} xᵏ / (k·k!) (the series of Ei, DLMF 6.6.1). Called
 * inside a guard-digit context. For k + 1 ≥ 2x (and k + s > 0) each term is
 * at most half of the previous one, so the tail is below the last term: the
 * loop stops after `GAMMA_CF_CONSECUTIVE` such terms in a row below the
 * tolerance. `largest` is the decimal magnitude of the largest term (the
 * terms with k + s < 0 have the other sign). The sum is NaN when the loop
 * reaches its cap.
 */
function bigExponentialSeries(
  ce: ComputeEngine,
  s: BigNum | undefined,
  x: BigNum,
  prec: number
): { sum: BigNum; largest: number } {
  const p = prec;
  const xNum = x.toNumber();
  const tol = new BigDecimal(10).pow(-p, prec);
  const maxTerms =
    2000 +
    20 * p +
    4 * Math.ceil(xNum) +
    (s !== undefined && s.isNegative() ? Math.ceil(-s.toNumber()) : 0);
  let power = BigDecimal.ONE; // xᵏ/k!
  let sum = BigDecimal.ZERO;
  let largest = -Infinity;
  let settled = 0;
  for (let k = s === undefined ? 1 : 0; k < maxTerms; k++) {
    if ((k & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    if (k > 0) power = power.mul(x).div(k, prec);
    const term = power.div(s === undefined ? k : s.add(k, prec), prec);
    sum = sum.add(term, prec);
    largest = Math.max(largest, decimalMagnitude(term));
    const decreasing =
      k + 1 >= 2 * xNum && (s === undefined || s.add(k).isPositive());
    settled = decreasing && term.abs().lt(sum.abs().mul(tol)) ? settled + 1 : 0;
    if (settled >= GAMMA_CF_CONSECUTIVE) return { sum, largest };
  }
  return { sum: BigDecimal.NAN, largest };
}

/** Γ(s, −x) for a positive integer s = n ≤ `UPPER_GAMMA_NEGATIVE_POLYNOMIAL_ORDER`:
 *  the polynomial in exact arithmetic, then the factor eˣ (DLMF 8.4.8). */
function bigUpperGammaNegativePolynomial(
  n: number,
  x: BigNum,
  prec: number
): UpperGammaNegativeResult {
  const z = x.neg();
  // Horner on the integer coefficients (n − 1)!/k!
  const coefficients: bigint[] = [];
  let c = 1n;
  for (let k = n - 1; k >= 0; k--) {
    coefficients[k] = c;
    c *= BigInt(Math.max(k, 1));
  }
  let poly = new BigDecimal(coefficients[n - 1].toString());
  for (let k = n - 2; k >= 0; k--)
    poly = poly.mul(z).add(new BigDecimal(coefficients[k].toString()));
  if (poly.isZero()) return { re: poly, im: BigDecimal.ZERO, lost: 0 };
  return {
    re: poly.mul(x.exp(prec)),
    im: BigDecimal.ZERO,
    lost: 0,
  };
}

/**
 * Γ(−m, −x) for an integer m ≥ 0 and x > 0. Γ(0, −x) = E₁(−x) =
 * −Ei(x) − iπ, with Ei from its series (all terms positive), and the
 * downward recurrence Γ(a − 1, z) = (Γ(a, z) − zᵃ⁻¹ e⁻ᶻ)/(a − 1)
 * (DLMF 8.8.2) m times: the imaginary part is −π(−1)ᵐ/m!, and the
 * subtractions in the real part are added up in `lost`.
 */
function bigUpperGammaNegativeNonPositiveInteger(
  ce: ComputeEngine,
  m: number,
  x: BigNum,
  prec: number
): UpperGammaNegativeResult {
  const { sum, largest } = bigExponentialSeries(ce, undefined, x, prec);
  if (sum.isNaN()) return UPPER_GAMMA_NEGATIVE_DECLINED;
  const lnX = x.ln(prec);
  const eulerGamma = BigDecimal.eulerGamma(prec);
  let g = BigDecimal.ZERO.sub(eulerGamma, prec).sub(lnX, prec).sub(sum, prec);
  if (g.isZero()) return UPPER_GAMMA_NEGATIVE_DECLINED;
  let im = BigDecimal.pi(prec).neg();
  let lost = Math.max(
    0,
    Math.max(largest, decimalMagnitude(eulerGamma), decimalMagnitude(lnX)) -
      decimalMagnitude(g)
  );
  // zᵃ⁻¹ e⁻ᶻ = (−1)ᵃ⁻¹ xᵃ⁻¹ eˣ, from a = 0: −eˣ/x, then divided by −x
  let t = x.exp(prec).div(x, prec).neg();
  for (let a = 0; a > -m; a--) {
    if ((a & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    if (a < 0) t = t.div(x.neg(), prec);
    const difference = g.sub(t, prec);
    if (difference.isZero()) return UPPER_GAMMA_NEGATIVE_DECLINED;
    lost += Math.max(
      0,
      Math.max(decimalMagnitude(g), decimalMagnitude(t)) -
        decimalMagnitude(difference)
    );
    g = difference.div(a - 1, prec);
    im = im.div(a - 1, prec);
  }
  return { re: g, im, lost };
}

/**
 * Γ(s, −x) = Γ(s) − γ(s, −x) for a non-integer s and x > 0, with
 * γ(s, −x) = (−x)ˢ Σ_{k≥0} xᵏ/(k!(s + k)) and (−x)ˢ = xˢ e^{iπs} on the
 * principal branch (arg(−x) = π): Re = Γ(s) − xˢ cos(πs)·S and
 * Im = −xˢ sin(πs)·S. The sum has one sign for s > 0, so the digits lost
 * are those of Γ(s) against the first term, and for s < 0 those of the
 * terms with k < −s.
 */
function bigUpperGammaNegativeBySeries(
  ce: ComputeEngine,
  s: BigNum,
  x: BigNum,
  prec: number
): UpperGammaNegativeResult {
  const { sum, largest } = bigExponentialSeries(ce, s, x, prec);
  if (sum.isNaN() || sum.isZero()) return UPPER_GAMMA_NEGATIVE_DECLINED;
  const xs = s.mul(x.ln(prec)).exp(prec);
  const cosPi = bigSinPi(s.add(BigDecimal.HALF), prec);
  const sinPi = bigSinPi(s, prec);
  const gammaS = bigGamma(ce, s, prec);
  const scaled = xs.mul(sum);
  const re = gammaS.sub(scaled.mul(cosPi), prec);
  const im = scaled.mul(sinPi).neg();
  if (re.isZero() || (im.isZero() && !sinPi.isZero()))
    return UPPER_GAMMA_NEGATIVE_DECLINED;
  const size = decimalMagnitude(xs) + Math.max(largest, decimalMagnitude(sum));
  const lostRe =
    Math.max(
      decimalMagnitude(gammaS),
      cosPi.isZero() ? -Infinity : size + decimalMagnitude(cosPi)
    ) - decimalMagnitude(re);
  const lostIm = im.isZero()
    ? 0
    : size + decimalMagnitude(sinPi) - decimalMagnitude(im);
  return { re, im, lost: Math.max(0, lostRe, lostIm) };
}

/**
 * Bignum upper incomplete gamma Γ(s, z) at a real z < 0, on the principal
 * branch (arg z = π), at the working precision `prec`. The value is complex
 * unless s is a positive integer; `re` and `im` are each rounded to `prec`
 * digits. Returns `undefined`, and the caller leaves the call unevaluated,
 * when a part cannot be vouched for: |s| or |z| past the work budget, a part
 * that cancels to zero, or the digits lost to cancellation past
 * `UPPER_GAMMA_MAX_GUARD_FACTOR`.
 */
export function bigIncompleteGammaUpperNegative(
  ce: ComputeEngine,
  s: BigNum,
  z: BigNum,
  prec: number
): { re: BigNum; im: BigNum } | undefined {
  if (s.isNaN() || z.isNaN() || !s.isFinite() || !z.isFinite())
    return undefined;
  if (!z.isNegative()) return undefined;
  if (decimalMagnitude(z) < INCOMPLETE_GAMMA_MIN_MAGNITUDE) return undefined;
  if (s.abs().gt(UPPER_GAMMA_NEGATIVE_MAX_ORDER)) return undefined;
  const x = z.neg();
  if (!((4 * x.toNumber() + 2 * prec + 2000) * prec <= UPPER_GAMMA_MAX_WORK))
    return undefined;
  const integer = s.isInteger();
  const order = integer ? s.toNumber() : NaN;
  let guard = SPECIAL_FN_GUARD;
  const maxGuard = UPPER_GAMMA_MAX_GUARD_FACTOR * prec + SPECIAL_FN_GUARD;
  while (guard <= maxGuard) {
    const working = prec + guard;
    const r =
      integer && order >= 1 && order <= UPPER_GAMMA_NEGATIVE_POLYNOMIAL_ORDER
        ? bigUpperGammaNegativePolynomial(order, x, working)
        : integer && order <= 0
          ? bigUpperGammaNegativeNonPositiveInteger(ce, -order, x, working)
          : bigUpperGammaNegativeBySeries(ce, s, x, working);
    if (r.re.isNaN()) return undefined;
    // Keep at least 8 of the guard digits after the loss.
    if (r.lost <= guard - 8)
      return { re: r.re.toPrecision(prec), im: r.im.toPrecision(prec) };
    if (!Number.isFinite(r.lost)) return undefined;
    guard = Math.ceil(r.lost) + SPECIAL_FN_GUARD;
  }
  return undefined;
}

/** Continued fraction for the regularized incomplete beta (NR betacf, Lentz),
 *  in BigDecimal. Must be called inside the guard-digit context with a,b > 0
 *  and 0 < x < 1; fast for x < (a+1)/(a+b+2), slower beyond it. NaN at the
 *  iteration cap. */
function bigBetaContinuedFraction(
  ce: ComputeEngine,
  a: BigNum,
  b: BigNum,
  x: BigNum,
  prec: number
): BigNum {
  const p = prec;
  const tol = new BigDecimal(10).pow(-p, prec);
  const tiny = new BigDecimal(10).pow(-(2 * p), prec);
  const qab = a.add(b, prec);
  const qap = a.add(BigDecimal.ONE, prec);
  const qam = a.sub(BigDecimal.ONE, prec);
  let c = BigDecimal.ONE;
  let d = BigDecimal.ONE.sub(qab.mul(x).div(qap, prec), prec);
  if (d.abs().lt(tiny)) d = tiny;
  d = BigDecimal.ONE.div(d, prec);
  let h = d;
  let settled = 0;
  const maxTerms = 1000 + 10 * p;
  for (let m = 1; m < maxTerms; m++) {
    if ((m & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    const m2 = 2 * m;
    // m·(b−m)·x / ((a−1+2m)·(a+2m))
    let aa = b
      .sub(m, prec)
      .mul(m)
      .mul(x)
      .div(qam.add(m2, prec).mul(a.add(m2, prec)), prec);
    d = BigDecimal.ONE.add(aa.mul(d), prec);
    if (d.abs().lt(tiny)) d = tiny;
    c = BigDecimal.ONE.add(aa.div(c, prec), prec);
    if (c.abs().lt(tiny)) c = tiny;
    d = BigDecimal.ONE.div(d, prec);
    // Rounded: a product of BigDecimal values is exact, and the digits of
    // `h` would otherwise grow at each term.
    h = h.mul(d).mul(c).toPrecision(p);
    // −(a+m)·(a+b+m)·x / ((a+2m)·(a+1+2m))
    aa = a
      .add(m, prec)
      .mul(qab.add(m, prec))
      .mul(x)
      .neg()
      .div(a.add(m2, prec).mul(qap.add(m2, prec)), prec);
    d = BigDecimal.ONE.add(aa.mul(d), prec);
    if (d.abs().lt(tiny)) d = tiny;
    c = BigDecimal.ONE.add(aa.div(c, prec), prec);
    if (c.abs().lt(tiny)) c = tiny;
    d = BigDecimal.ONE.div(d, prec);
    const del = d.mul(c);
    h = h.mul(del).toPrecision(p);
    settled = del.sub(BigDecimal.ONE, prec).abs().lt(tol) ? settled + 1 : 0;
    if (settled >= GAMMA_CF_CONSECUTIVE) return h;
  }
  return BigDecimal.NAN;
}

/**
 * Bignum regularized incomplete beta I_x(a,b) (Mathematica's
 * BetaRegularized[x,a,b]), for a > 0, b > 0 and 0 ≤ x ≤ 1. Precision scales
 * with `prec`. Returns the exact endpoints 0/1, and a NaN
 * BigNum outside the validated domain.
 */
export function bigBetaRegularized(
  ce: ComputeEngine,
  x: BigNum,
  a: BigNum,
  b: BigNum,
  prec: number
): BigNum {
  if (x.isNaN() || a.isNaN() || b.isNaN()) return BigDecimal.NAN;
  if (!x.isFinite() || !a.isFinite() || !b.isFinite()) return BigDecimal.NAN;
  if (!a.isPositive() || !b.isPositive()) return BigDecimal.NAN;
  if (x.isNegative() || x.gt(BigDecimal.ONE))
    return bigBetaRegularizedOutside(x, a, b, prec);
  if (x.isZero()) return BigDecimal.ZERO;
  if (x.eq(BigDecimal.ONE)) return BigDecimal.ONE;
  return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) => {
    const bt = gammalnCore(ce, a.add(b, prec), prec)
      .sub(gammalnCore(ce, a, prec), prec)
      .sub(gammalnCore(ce, b, prec), prec)
      .add(a.mul(x.ln(prec)), prec)
      .add(b.mul(BigDecimal.ONE.sub(x, prec).ln(prec)), prec)
      .exp(prec);
    const boundary = a
      .add(BigDecimal.ONE, prec)
      .div(a.add(b, prec).add(BigDecimal.TWO, prec), prec);
    if (x.lt(boundary))
      return bt.mul(bigBetaContinuedFraction(ce, a, b, x, prec)).div(a, prec);
    const r = BigDecimal.ONE.sub(
      bt
        .mul(
          bigBetaContinuedFraction(ce, b, a, BigDecimal.ONE.sub(x, prec), prec)
        )
        .div(b, prec),
      prec
    );
    // See betaRegularized: a small I_x is taken from its own fraction. The
    // thresholds differ from the machine kernel's because this one works with
    // `SPECIAL_FN_GUARD` guard digits: the symmetric value keeps every
    // requested digit down to `BIG_GAMMA_Q_SERIES_MIN` (six lost of 24), so
    // the slower direct fraction is only tried below that; and when the direct
    // fraction declines, the symmetric value is kept down to
    // `BIG_CANCELLED_MIN`.
    if (r.gte(BIG_GAMMA_Q_SERIES_MIN)) return r;
    const direct = bt
      .mul(bigBetaContinuedFraction(ce, a, b, x, prec))
      .div(a, prec);
    if (!direct.isNaN()) return direct;
    return r.gte(BIG_CANCELLED_MIN) ? r : BigDecimal.NAN;
  });
}

/**
 * Bignum Riemann zeta function ζ(s).
 *
 * Positive nonintegers use Euler–Maclaurin at a = 1 when its error bound
 * fits the working-precision limit. The fallback accelerates the alternating
 * Dirichlet eta series with the Cohen–Villegas–Zagier algorithm.
 */
export function bigZeta(ce: ComputeEngine, s: BigNum, prec: number): BigNum {
  if (!s.isFinite()) return BigDecimal.NAN;
  if (s.eq(1)) return new BigDecimal(Infinity); // pole
  // ζ(s) = −1/2 − s·ln(2π)/2 + O(s²): within 10^−(prec+2) of 0 the value is
  // −1/2 to every digit asked for, however small s is.
  if (s.abs().lt(new BigDecimal(`1e-${prec + 2}`)))
    return BigDecimal.HALF.neg();
  const extra = zetaNearIntegerGuard(s);
  if (extra === undefined) return BigDecimal.NAN;
  return withGuardDigits(prec, SPECIAL_FN_GUARD + extra, (working) =>
    zetaCore(ce, s, working, prec)
  );
}

/**
 * The most guard digits `bigZeta` adds for an `s` near a pole or a trivial
 * zero; farther than that it declines (`zetaNearIntegerGuard`).
 */
const ZETA_NEAR_INTEGER_MAX_GUARD = 500;

/**
 * The extra guard digits that `bigZeta(s)` needs for the relative accuracy of
 * its result, or `undefined` when they pass `ZETA_NEAR_INTEGER_MAX_GUARD`.
 *
 * Next to the pole at 1 and the zeros at 0 and −2, −4, … (ζ(0) is finite, but
 * by the functional equation it is the product of the zero of the sine and
 * the pole ζ(1 − s)), the value is a product or quotient of a factor of
 * size 10^−j (the distance δ = |s − m| to the integer m, j = ⌈−log₁₀ δ⌉) with
 * its rounding error absolute at the working precision: j digits of the
 * result are lost, however small the result (ζ(−2 − 10⁻³⁰) ≈ 3.0·10⁻³²
 * lost five digits of 30 to the 24 fixed guard digits). So the guard grows by
 * j. Elsewhere (an odd negative integer, any integer above 1) no factor
 * vanishes and the fixed guard is enough.
 */
export function zetaNearIntegerGuard(s: BigNum): number | undefined {
  if (s.isInteger() || s.gt(1.5)) return 0;
  const m = s.round();
  // Odd negative integers: the sine is ±1, no cancellation.
  if (m.isNegative() && BigInt(m.toFixed(0)) % 2n !== 0n) return 0;
  // `s − m` is exact: the working precision covers every digit of `s`.
  const delta = s.sub(m, s._digitCount() + Math.abs(s.exponent) + 2).abs();
  const j = Math.max(0, -(delta._digitCount() + delta.exponent)) + 1;
  return j > ZETA_NEAR_INTEGER_MAX_GUARD ? undefined : j;
}

function zetaCore(
  ce: ComputeEngine,
  s: BigNum,
  prec: number,
  requested = prec
): BigNum {
  // Special value: ζ(0) = -1/2
  if (s.isZero()) return BigDecimal.HALF.neg();

  // From the integral bound on the tail after k = 2, ζ(s) − 1 is
  // at most 2^(−s)·(1 + 2/(s−1)). At this order ζ(s) rounds
  // to one at the working precision, including for noninteger s.
  if (s.gt((prec + 10) * 3.33)) return BigDecimal.ONE;

  if (s.isInteger() && s.isPositive()) {
    const sn = s.toNumber();
    if (sn === 3) return zetaThree(ce, prec);
    if (sn >= prec) {
      // At s ≥ prec (which includes 24 guard digits), 16^s exceeds
      // 10^(prec+4). Fewer than 16 terms each lose less than one scale unit.
      // After the first zero term k, the tail is at most k^(1−s)/(s−1),
      // less than one more unit since k ≤ 16 < s−1.
      const digits = prec + 4;
      const scale = pow10(digits);
      const order = s.toBigInt();
      let sum = scale;
      for (let k = 2n; ; k++) {
        checkDeadline(ce._deadlineFrame);
        const term = scale / k ** order;
        if (term === 0n) break;
        sum += term;
      }
      return fromRaw(sum, -digits).toPrecision(prec);
    }
    // ζ(2k) = |B₂ₖ| (2π)^(2k) / (2 (2k)!). For larger indices the
    // Bernoulli table costs more than the precision-scaled series below.
    if (sn % 2 === 0 && sn >= 2 && sn <= MAX_EXACT_ZETA_EVEN_N) {
      const k = sn / 2;
      const bernoulli = getBernoulliRationals(ce, k);
      const [bNum, bDen] = bernoulli[k - 1];
      const bernAbs = new BigDecimal(absBigint(bNum).toString()).div(
        new BigDecimal(bDen.toString()),
        prec
      );
      const twoPi = BigDecimal.pi(prec).mul(2);
      let factVal: BigNum = BigDecimal.ONE;
      let steps = 0;
      for (let i = 2; i <= sn; i++) {
        if ((++steps & 0xfff) === 0) checkDeadline(ce._deadlineFrame);
        factVal = factVal.mul(i);
      }
      return bernAbs.mul(twoPi.pow(sn, prec)).div(factVal.mul(2), prec);
    }
  }

  // Trivial zeros: ζ(−2n) = 0 exactly for every negative even integer.
  // The functional equation below does NOT produce an exact zero: its
  // sin(πs/2) factor is computed from a rounded π, leaving a ~10^-(P+26)
  // residue (ζ(−2) returned ~2.7e-76 at precision 50). And for huge |s|
  // that near-zero meets an infinite Γ(1−s) (past MAX_EXACT_FACTORIAL_N —
  // see bigGamma) and the 0·∞ product rounds to NaN. Short-circuit
  // unconditionally, with an exact `.mod` parity check (not `.toNumber()`,
  // which loses precision at large magnitude). (CORRECTNESS P2 #18)
  if (s.isNegative() && s.isInteger() && s.mod(BigDecimal.TWO).isZero())
    return BigDecimal.ZERO;

  // Functional equation for s < 0:
  // ζ(s) = 2^s π^{s-1} sin(πs/2) Γ(1-s) ζ(1-s)
  if (s.isNegative()) {
    const pi = BigDecimal.pi(prec);
    return new BigDecimal(2)
      .pow(s, prec)
      .mul(pi.pow(s.sub(1, prec), prec))
      .mul(pi.mul(s).div(2, prec).sin(prec))
      .mul(gammaCore(ce, BigDecimal.ONE.sub(s, prec), prec))
      .mul(zetaCore(ce, BigDecimal.ONE.sub(s, prec), prec));
  }

  const wp = prec;

  // Euler–Maclaurin supplies its own guard digits. Giving a Bernoulli
  // correction the cost of one direct term balances the first call (when
  // the coefficients must be built) against calls that reuse the table.
  if (!s.isInteger()) {
    const em = bigHurwitzZetaEM(ce, s, BigDecimal.ONE, requested, 'riemann');
    if (em !== undefined) return em;
  }

  // General case (Re(s) > 0, s ≠ 1): Cohen–Villegas–Zagier Algorithm 1.
  // Accelerates the Dirichlet eta series η(s) = Σ_{k≥0} (−1)^k/(k+1)^s with
  // error bounded by (3+√8)^{−n} ≈ 5.83^{−n} (≈0.766 digits/term), then
  // ζ(s) = η(s)/(1−2^{1−s}). The recurrence is numerically stable — partial
  // sums stay O(d) without catastrophic cancellation — so the caller's
  // working-precision guard alone secures the full requested precision.
  // (The earlier binomial-partial-sum form converged only as 2^{−n}, so the
  // 1.3·p term budget delivered only ~0.4·p correct digits.)
  const n = Math.max(22, Math.ceil(1.32 * wp) + 3);
  if (s.isInteger()) {
    const order = s.toNumber();
    // Limit log2(k^order) to 4·wp so the exact divisors stay comparable
    // in size to the weights. Larger orders use precision-limited powers.
    if (
      order >= 3 &&
      order % 2 === 1 &&
      order * Math.ceil(Math.log2(n)) <= 4 * wp
    )
      return zetaPositiveOddInteger(ce, order, n, wp);
  }
  const alpha = new BigDecimal(3).add(new BigDecimal(8).sqrt(prec), prec); // 3 + √8
  const alphaN = alpha.pow(n, prec);
  const d = alphaN.add(BigDecimal.ONE.div(alphaN, prec), prec).div(2, prec); // ½((3+√8)ⁿ+(3−√8)ⁿ)
  let b = BigDecimal.NEGATIVE_ONE;
  let c = d.neg();
  let sum = BigDecimal.ZERO;
  for (let k = 0; k < n; k++) {
    if ((k & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    c = b.sub(c, prec);
    sum = sum.add(c.div(new BigDecimal(k + 1).pow(s, prec), prec), prec);
    // b_{k+1} = (k+n)(k−n) / ((k+½)(k+1)) · b_k
    b = b
      .mul(new BigDecimal(k + n).mul(k - n))
      .div(new BigDecimal(k).add(BigDecimal.HALF, prec).mul(k + 1), prec);
  }
  const eta = sum.div(d, prec);
  return eta.div(
    BigDecimal.ONE.sub(
      new BigDecimal(2).pow(BigDecimal.ONE.sub(s, prec), prec),
      prec
    ),
    prec
  );
}

/**
 * ζ(3) by the Amdeberhan–Zeilberger series
 * (https://doi.org/10.37236/1318, formula (**)).
 */
function zetaThree(ce: ComputeEngine, prec: number): BigNum {
  // Each factorial factor (k!)¹⁰/(64·((2k+1)!)⁵) is less than 1/1024 of its
  // predecessor. Its accumulated truncation is < 2 grid units, and zero
  // is reached before `digits` steps. The polynomial multiplier satisfies
  // P(k+1) < 7P(k), so the omitted tail at zero is below 3P(k) grid units.
  // Together the errors are bounded by
  // (2·digits + 3)P(digits) < 10⁴(prec + 10)³ grid units.
  const digits = prec + 3 * Math.ceil(Math.log10(prec + 10)) + 5;
  let factor = pow10(digits) >> 6n;
  let sum = 0n;
  for (let k = 0; factor !== 0n; k++) {
    if ((k & 0x3f) === 0) checkDeadline(ce._deadlineFrame);
    const i = BigInt(k);
    const term = factor * (i * (205n * i + 250n) + 77n);
    sum += k % 2 === 0 ? term : -term;
    factor = (factor * (i + 1n) ** 5n) / (4n * i + 6n) ** 5n;
  }
  return fromRaw(sum, -digits).toPrecision(prec);
}

/** CVZ Algorithm 1 for a positive odd integer with bounded exact powers. */
function zetaPositiveOddInteger(
  ce: ComputeEngine,
  order: number,
  n: number,
  prec: number
): BigNum {
  const degree = BigInt(n);
  const power = BigInt(order);
  // The positive integer Chebyshev summands t_k equal
  // n·(n+k−1)!·4^k/((n−k)!·(2k)!). Start at t_n = 2^(2n−1)
  // and walk backward so each weight is the running tail t_k + … + t_n.
  let coefficient = 1n << (2n * degree - 1n);
  let weight = 0n;
  let sum = 0n;
  // d = 1 + t_1 + … + t_n ≥ (3+√8)^n / 2 > 10^prec since n ≥ 1.32·prec+3.
  // Each term division loses less than one integer unit. Scaling by 100·n
  // bounds the resulting error in eta by 1/(100·d).
  const scale = degree * 100n;
  for (let k = n; k >= 1; k--) {
    if (k === n || (k & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    const i = BigInt(k);
    weight += coefficient;
    const term = (scale * weight) / i ** power;
    sum += k % 2 === 1 ? term : -term;
    coefficient =
      (coefficient * (2n * i - 1n) * (2n * i)) /
      (4n * (degree + i - 1n) * (degree - i + 1n));
  }
  // Divide by the eta normalization and by 1 − 2^(1−order) together.
  const twoPower = 1n << (power - 1n);
  return new BigDecimal(sum * twoPower).div(
    new BigDecimal(scale * (weight + 1n) * (twoPower - 1n)),
    prec
  );
}

//
// ---------------- Bignum Hurwitz / generalized zeta (real) --------------
//
// Euler-Maclaurin (DLMF 25.11.9), real s and a only — `evaluateHurwitzZeta`
// / `evaluateGeneralizedZeta` (library/arithmetic.ts) reach this kernel
// only on their real branch; a complex operand stays on the double
// `hurwitzZetaComplex` kernel (the complex special-function kernels run at
// machine precision at every engine precision).
//
//   ζ(s,a) = Σ_{k<N} (k+a)^{-s} + z^{1-s}/(s-1) + ½z^{-s}
//            + Σ_{j=1}^{M} B₂ⱼ/(2j)! (s)₂ⱼ₋₁ z^{-s-2j+1},   z = N + a.
//
// The planner sizes N and M for an ABSOLUTE error, but the caller wants
// RELATIVE precision: a result near 1e-200 needs 200 more absolute digits
// than a result near 1, and a result near 1e549 (far left, s ≪ 0) needs
// 549 fewer. So `bigHurwitzZetaEM` first estimates log10|ζ(s,a)| from
// doubles (`hurwitzLog10Estimate`), sizes the absolute target from that
// estimate, then reads the magnitude of the result it got and repeats with
// a corrected target until the result carries the requested significant
// digits, or declines after `HURWITZ_BIG_MAX_PASSES` passes.
//
// Left of Re(s) = 0 the direct terms grow like N^(−s) and cancel; Hurwitz's
// a ≠ 1 has no single reflection point the way ζ(s) = ζ(s,1) does (see
// `zetaCore` above), so instead the working precision is raised by the
// digits the cancellation costs (the planner's `largest`, relative to the
// absolute target).

/** Past this many working digits, the cancellation left of the strip costs
 * more than it is worth; the kernel declines. */
const HURWITZ_BIG_MAX_WORKING_DIGITS = 1200;

/** At ζ(1.2), 2048 working digits need 3028 direct terms and 630 Bernoulli
 * pairs. At 2236 digits the plan exceeds the 4096-term power cache. */
const RIEMANN_ZETA_MAX_WORKING_DIGITS = 2048;

/** Cap the cost of building exact Bernoulli pairs. Past this count the
 * planner uses more direct terms, and a value that cannot do
 * without more pairs (s < −1279, where the remainder bound needs
 * s + 2M − 1 > 0) is declined. */
const HURWITZ_BIG_MAX_PAIRS = 640;

/** Euler-Maclaurin passes `bigHurwitzZetaEM` makes to reach the requested
 * relative precision before it declines. The first pass is sized from a
 * double estimate of the result's magnitude; each later pass is sized from
 * the magnitude the previous pass measured. */
const HURWITZ_BIG_MAX_PASSES = 4;

/** Past this many terms k + a < 0, `bigZetaFront` sums them as the
 * difference of two Hurwitz values instead of one by one, so its cost does
 * not grow with |a| (one by one, 10⁶ terms take about a second at 50 digits,
 * and 10⁸ terms would take minutes). */
const HURWITZ_BIG_DIRECT_FRONT = 10_000;

/**
 * A real operand of the bignum Hurwitz kernels: a BigDecimal, or an exact
 * rational `[numerator, denominator]` with a positive denominator. The
 * kernels convert a rational to a BigDecimal only after they raise the
 * working precision, so it carries every digit a pass needs. Converting it
 * at the engine's precision first (1/3 → 0.333…3 with `ce.precision`
 * digits) would put a rounding error in the last digit of the operand, and
 * that error reaches the last digit of the result.
 */
export type HurwitzOperand = BigNum | readonly [bigint, bigint];

function isRationalOperand(x: HurwitzOperand): x is readonly [bigint, bigint] {
  return Array.isArray(x);
}

/** The operand as a BigDecimal, at the precision `prec`. */
function hurwitzOperandBig(x: HurwitzOperand, prec: number): BigNum {
  if (!isRationalOperand(x)) return x;
  return new BigDecimal(x[0]).div(new BigDecimal(x[1]), prec);
}

/** The operand as an exact rational: a BigDecimal is sig·10^exp exactly. */
function hurwitzOperandRational(x: HurwitzOperand): [bigint, bigint] {
  if (isRationalOperand(x)) return [x[0], x[1]];
  return x.exponent >= 0
    ? [x.significand * 10n ** BigInt(x.exponent), 1n]
    : [x.significand, 10n ** BigInt(-x.exponent)];
}

/** The operand as a double (planning only). */
function hurwitzOperandNumber(x: HurwitzOperand, prec: number): number {
  return hurwitzOperandBig(x, prec).toNumber();
}

export function hurwitzOperandIsInteger(x: HurwitzOperand): boolean {
  return isRationalOperand(x) ? x[0] % x[1] === 0n : x.isInteger();
}

export function hurwitzOperandIsNegative(x: HurwitzOperand): boolean {
  return isRationalOperand(x) ? x[0] < 0n : x.isNegative();
}

/** True when x = 1/2 exactly. */
function hurwitzOperandIsHalf(x: HurwitzOperand): boolean {
  return isRationalOperand(x) ? 2n * x[0] === x[1] : x.eq(BigDecimal.HALF);
}

/** x + k, exact. */
function hurwitzOperandAddInt(
  x: HurwitzOperand,
  k: bigint,
  prec: number
): HurwitzOperand {
  return isRationalOperand(x)
    ? [x[0] + k * x[1], x[1]]
    : x.add(new BigDecimal(k), prec);
}

/** 1 − x, exact. */
function hurwitzOperandOneMinus(
  x: HurwitzOperand,
  prec: number
): HurwitzOperand {
  return isRationalOperand(x)
    ? [x[1] - x[0], x[1]]
    : BigDecimal.ONE.sub(x, prec);
}

interface HurwitzEMPlan {
  /** Direct terms Σ_{k<N} (k+a)^{-s}. */
  terms: number;
  /** Euler-Maclaurin Bernoulli-pair corrections. */
  pairs: number;
  /** log10 of the largest single term — how many digits the sum cancels. */
  largest: number;
}

/** ln|(k+a)^{-s}| for real k+a, s. */
function lnAbsHurwitzTerm(w: number, s: number): number {
  return -s * Math.log(Math.abs(w));
}

/**
 * Choose N (direct terms) and M (Bernoulli pairs) so the Euler-Maclaurin
 * tail's first omitted term is below 10^(−digits), from doubles only —
 * this sizes the sum, it does not compute it. `sRe`/`aRe` are the real
 * s, a as doubles; the actual sum is taken in `BigNum` by `hurwitzZetaBigEM`.
 *
 * `digits` is an absolute target and is negative when the result is very
 * large. `relDigits` (the significant digits the caller wants) bounds how
 * many pairs the search may try in that case. `pairWeight` is the estimated
 * cost of a Bernoulli correction in units of one direct series term.
 *
 * `log10DistToOne` is log₁₀|s − 1|, from the exact operand (the double of
 * s is 1 within 1.1e-16 of the pole). `lnDist` is ln|s − round(s)|, taken from
 * the exact operand. The Pochhammer
 * factor (s + m) closest to zero is read from it, not from `sRe + m`: for
 * s = −2 + 10⁻³⁰, `sRe` rounds to −2 and `sRe + 2 = 0` would end the
 * correction series as if s were the integer −2, whose Pochhammer symbol
 * is zero from that factor on.
 */
function hurwitzZetaBigPlan(
  sRe: number,
  lnDist: number,
  aRe: number,
  digits: number,
  relDigits: number,
  log10DistToOne: number,
  pairWeight: number
): HurwitzEMPlan | undefined {
  const LN_2PI = Math.log(2 * Math.PI);
  const target = -digits * Math.LN10 - Math.LN10;
  const n0 = Math.max(0, Math.ceil(1 - aRe)); // z = a + n ≥ 1
  // The remainder bound needs s + 2M − 1 > 0 (see below), so far left of
  // the strip the pairs start at (1 − s)/2.
  const minPairs = Math.max(0, Math.ceil((1 - sRe) / 2));
  if (minPairs > HURWITZ_BIG_MAX_PAIRS) return undefined;
  const maxPairs = Math.min(
    HURWITZ_BIG_MAX_PAIRS,
    4 * Math.max(digits, relDigits) + 50 + minPairs
  );
  const sNearest = Math.round(sRe);
  const lnFactor = (m: number): number =>
    sNearest + m === 0 ? lnDist : Math.log(Math.abs(sRe + m));
  let best: HurwitzEMPlan | undefined;
  let bestCost = Infinity;
  let firstN = -1;
  for (
    let n = n0;
    firstN < 0 || n <= 2 * firstN + 8;
    n += Math.max(1, Math.ceil((n - n0) / 16))
  ) {
    if (n > n0 + 1e6) break;
    const z = aRe + n;
    const lnZ = Math.log(Math.abs(z));
    const lnZs = lnAbsHurwitzTerm(z, sRe); // ln |z^{-s}|
    let lnPoch = lnFactor(0); // ln |(s)_1|
    let largest = lnZs + lnZ - log10DistToOne * Math.LN10; // z^{1-s}/(s-1)
    let prev = Infinity;
    let pairs = -1;
    for (let j = 1; j <= maxPairs; j++) {
      // |B₂ⱼ/(2j)!| ≈ 2/(2π)^{2j}; z^{-s-2j+1} = z^{-s}·z^{1-2j}
      const t = Math.LN2 - 2 * j * LN_2PI + lnPoch + lnZs - (2 * j - 1) * lnZ;
      // The first omitted term bounds the remainder only once s + 2j − 1 > 0:
      // before that, the Pochhammer factors are negative and the later terms
      // can grow far past a small one (s = −400.5 at z = 1.3: the j = 1 term
      // is near 10^43, the terms near j = 200 near 10^600). An exact
      // termination (a zero factor) ends the series anywhere.
      if (t === -Infinity || (t < target && sRe + 2 * j - 1 > 0)) {
        pairs = j - 1;
        break;
      }
      if (t > prev) break; // past the smallest term: this N can't get there
      largest = Math.max(largest, t);
      prev = t;
      lnPoch += lnFactor(2 * j - 1) + lnFactor(2 * j);
    }
    if (pairs < 0) continue;
    if (firstN < 0) firstN = n;
    for (let k = 0; k < n; k++) {
      const w = aRe + k;
      if (w === 0) continue;
      largest = Math.max(largest, lnAbsHurwitzTerm(w, sRe));
    }
    const cost = n + pairs * pairWeight;
    if (cost < bestCost) {
      bestCost = cost;
      best = { terms: n, pairs, largest: largest / Math.LN10 };
    }
  }
  return best;
}

/**
 * A cheap estimate of log10|ζ(s,a)| for real s ≠ 1 and a ≥ 0, from doubles.
 * It sizes the first Euler-Maclaurin pass only: `bigHurwitzZetaEM` measures
 * the magnitude of each result and repeats when the estimate was too high,
 * and an estimate that is too low only costs extra digits.
 *
 * - s > 1: every term is positive, so ζ(s,a) is at least its first term
 *   w^(−s) (w = a, or 1 when a = 0 because the k + a = 0 term is dropped)
 *   and at least ∫_w^∞ x^(−s) dx = w^(1−s)/(s − 1).
 * - s < 0: the larger of the value at a ≤ 1, whose size is about
 *   2·Γ(1 − s)/(2π)^(1 − s) (from Hurwitz's Fourier series for ζ(s,a)),
 *   and the leading term |a^(1−s)/(s − 1)| of the expansion for large a.
 * - 0 ≤ s < 1: the leading term for large a, and at least 1.
 */
function hurwitzLog10Estimate(
  sRe: number,
  aRe: number,
  log10DistToOne: number
): number {
  const w = aRe > 0 ? aRe : 1;
  const leading = (1 - sRe) * Math.log10(w) - log10DistToOne;
  if (sRe > 1) return Math.max(-sRe * Math.log10(w), leading);
  if (sRe < 0) {
    const reflected =
      (Math.LN2 + gammaln(1 - sRe) - (1 - sRe) * Math.log(2 * Math.PI)) /
      Math.LN10;
    return Math.max(reflected, leading);
  }
  return Math.max(0, leading);
}

/** B₂ⱼ/(2j)!, cached at the most digits any call has wanted so far and
 * downsampled to fewer when asked. */
let hurwitzEmCoeffCache: BigNum[] = [];
let hurwitzEmCoeffDigits = 0;
/** (2·index)!, advanced one step at a time: the coefficients are filled in
 * order j = 1, 2, 3, …, so each needs two more multiplications, not a
 * factorial from scratch. */
let hurwitzEmFactIndex = 0;
let hurwitzEmFact = 1n;
function hurwitzEmCoeff(
  bernoulli: [bigint, bigint][],
  j: number,
  digits: number
): BigNum {
  if (digits > hurwitzEmCoeffDigits) {
    hurwitzEmCoeffCache = [];
    hurwitzEmCoeffDigits = digits;
  }
  if (hurwitzEmCoeffCache[j] === undefined) {
    if (j < hurwitzEmFactIndex) {
      hurwitzEmFactIndex = 0;
      hurwitzEmFact = 1n;
    }
    while (hurwitzEmFactIndex < j) {
      hurwitzEmFactIndex += 1;
      hurwitzEmFact *=
        BigInt(2 * hurwitzEmFactIndex - 1) * BigInt(2 * hurwitzEmFactIndex);
    }
    const [num, den] = bernoulli[j - 1]; // B₂ⱼ
    hurwitzEmCoeffCache[j] = new BigDecimal(num).div(
      new BigDecimal(den * hurwitzEmFact),
      hurwitzEmCoeffDigits
    );
  }
  return digits === hurwitzEmCoeffDigits
    ? hurwitzEmCoeffCache[j]
    : hurwitzEmCoeffCache[j].toPrecision(digits);
}

/** Smallest prime factor of each composite up to `terms`; zero otherwise. */
function zetaCompositeFactors(terms: number): Uint16Array {
  const factors = new Uint16Array(terms + 1);
  for (let p = 2; p * p <= terms; p++) {
    if (factors[p] !== 0) continue;
    for (let k = p * p; k <= terms; k += p)
      if (factors[k] === 0) factors[k] = p;
  }
  return factors;
}

/**
 * Euler-Maclaurin sum for a `plan`, at the precision `workDigits`. Every
 * intermediate is rounded to `workDigits`: `add` and `mul` are exact and
 * unrounded (see `BigDecimal.mul`'s doc comment), so an accumulating
 * product (`poch`, `zPow`) left unrounded would grow its significand every
 * step.
 */
function hurwitzZetaBigEM(
  ce: ComputeEngine,
  s: BigNum,
  a: BigNum,
  plan: HurwitzEMPlan,
  workDigits: number
): BigNum {
  const rnd = (x: BigNum): BigNum => x.toPrecision(workDigits);
  const negS = s.neg();
  // For ζ(s,1), (pq)^(−s) = p^(−s)q^(−s). Cache only the powers
  // that can be proper factors. The limit bounds the cache to 2048 powers
  // and each product to at most 12 prime factors, including repetitions.
  const powerCache =
    plan.terms >= 8 && plan.terms <= 4096 && a.eq(1) && !s.isInteger()
      ? {
          powers: new Array<BigNum>(Math.floor(plan.terms / 2) + 1),
          factors: zetaCompositeFactors(plan.terms),
        }
      : undefined;
  let sum = BigDecimal.ZERO;
  // Every sum is rounded to the working digits with `addRounded`, which
  // drops a term below the last working digit without the exact addition:
  // the exact sum of a = 1e−200000 and k = 1 has a 200 000-digit
  // significand (the logarithm inside `pow` of it takes seconds), and so
  // has the sum of the first term (1e−200000)^(−2.5) = 1e500000 and 1.
  for (let k = 0; k < plan.terms; k++) {
    if ((k & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    if (powerCache) {
      const { powers, factors } = powerCache;
      const n = k + 1;
      const factor = factors[n];
      const term =
        factor === 0
          ? rnd(new BigDecimal(n).pow(negS, workDigits))
          : rnd(powers[factor].mul(powers[n / factor]));
      if (n < powers.length) powers[n] = term;
      sum = addRounded(sum, term, workDigits);
      continue;
    }
    const w = addRounded(a, new BigDecimal(k), workDigits);
    if (w.isZero()) continue; // Wolfram's HurwitzZeta drops the (k+a) = 0 term
    sum = addRounded(sum, rnd(w.pow(negS, workDigits)), workDigits);
  }
  const z = addRounded(a, new BigDecimal(plan.terms), workDigits);
  const zNegS = rnd(z.pow(negS, workDigits));
  sum = addRounded(
    sum,
    rnd(zNegS.mul(z).div(s.sub(1, workDigits), workDigits)),
    workDigits
  ); // z^{1-s}/(s-1)
  sum = addRounded(sum, rnd(zNegS.mul(BigDecimal.HALF)), workDigits); // ½z^{-s}
  if (plan.pairs === 0) return sum;
  const bernoulli = getBernoulliRationals(ce, plan.pairs);
  const zInv2 = rnd(BigDecimal.ONE.div(z.mul(z), workDigits));
  let zPow = rnd(zNegS.div(z, workDigits)); // z^{-s-2j+1}, starting from j = 1
  let poch = s; // (s)_{2j-1}
  for (let j = 1; j <= plan.pairs; j++) {
    if ((j & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    sum = addRounded(
      sum,
      rnd(rnd(poch.mul(zPow)).mul(hurwitzEmCoeff(bernoulli, j, workDigits))),
      workDigits
    );
    poch = rnd(
      rnd(poch.mul(s.add(2 * j - 1, workDigits))).mul(s.add(2 * j, workDigits))
    );
    zPow = rnd(zPow.mul(zInv2));
  }
  return sum;
}

/**
 * Bignum Hurwitz zeta ζ(s,a) for real s ≠ 1 and a ≥ 0, via Euler-Maclaurin,
 * with the requested number of significant digits (see the section comment
 * for how the passes are sized). Drops a (k+a) = 0 term. Returns
 * `undefined` when reaching the precision would need more than
 * the working-digit limit for the selected sum or more than
 * `HURWITZ_BIG_MAX_PASSES` passes.
 */
function bigHurwitzZetaEM(
  ce: ComputeEngine,
  s: HurwitzOperand,
  a: HurwitzOperand,
  requested: number,
  mode: 'hurwitz' | 'riemann' = 'hurwitz'
): BigNum | undefined {
  const sInteger = hurwitzOperandIsInteger(s);
  const sRe = hurwitzOperandNumber(s, requested);
  const aRe = hurwitzOperandNumber(a, requested);
  if (!Number.isFinite(sRe) || !Number.isFinite(aRe)) return undefined;
  if (sInteger && sRe === 1) return undefined; // pole; caller special-cases s = 1

  // s = −n, an integer ≤ 0: ζ(−n, a) = −Bₙ₊₁(a)/(n + 1), a polynomial in a.
  // The series below terminates there too, but its rounding leaves a
  // residue where the polynomial is zero (ζ(−2, 1/2) = 0), and the
  // relative-precision check can never accept a residue.
  if (sInteger && sRe <= 0 && sRe >= -100)
    return bigHurwitzZetaNegativeInteger(ce, -sRe, a, requested);

  const relative = requested + SPECIAL_FN_GUARD;
  const maxWorkingDigits =
    mode === 'riemann'
      ? RIEMANN_ZETA_MAX_WORKING_DIGITS
      : HURWITZ_BIG_MAX_WORKING_DIGITS;
  if (relative > maxWorkingDigits) return undefined;

  let lnDist = -Infinity;
  // log₁₀|s − 1|, from the operand and not its double: within 1.1e-16 of 1
  // the double is exactly 1 and the estimate would be infinite.
  let log10DistToOne = Math.log10(Math.abs(sRe - 1));
  if (!sInteger) {
    const sBig = hurwitzOperandBig(s, relative);
    // Read the logarithm before converting to double: a nonzero distance
    // such as 1e-330 still contributes to a 350-digit result.
    const distance = sBig.sub(sBig.round(), relative);
    if (!distance.isZero()) lnDist = bigLog10Abs(distance) * Math.LN10;
    const toOne = sBig.sub(BigDecimal.ONE, relative).abs();
    if (toOne.isZero()) return undefined;
    log10DistToOne = toOne._digitCount() + toOne.exponent - 1;
    // As `bigZeta` does: past 10^-500 of the pole, decline. Such an operand
    // has often been rounded before it reached the kernel.
    if (log10DistToOne < -ZETA_NEAR_INTEGER_MAX_GUARD) return undefined;
  }

  const estimate = hurwitzLog10Estimate(sRe, aRe, log10DistToOne);
  if (!Number.isFinite(estimate)) return undefined;
  let absolute = relative - Math.floor(estimate);
  for (let pass = 0; pass < HURWITZ_BIG_MAX_PASSES; pass++) {
    const plan = hurwitzZetaBigPlan(
      sRe,
      lnDist,
      aRe,
      absolute,
      relative,
      log10DistToOne,
      mode === 'riemann' ? 1 : 1 / 8
    );
    if (plan === undefined) return undefined;
    // Rounding each intermediate (at most 10^plan.largest) to `working`
    // digits leaves an error near 10^(plan.largest − working): keep it 12
    // digits below the absolute target.
    const working = Math.max(relative, absolute + Math.ceil(plan.largest) + 12);
    if (working > maxWorkingDigits) return undefined;

    const r = hurwitzZetaBigEM(
      ce,
      hurwitzOperandBig(s, working),
      hurwitzOperandBig(a, working),
      plan,
      working
    );
    if (!r.isFinite()) return undefined;

    // The error is about 10^(−absolute). Accept once the result is large
    // enough that this leaves `requested` digits plus half the guard; when
    // the result is not clearly above the error, its magnitude is unknown
    // and the target widens by a full `relative` step.
    const magnitude = r.isZero() ? -Infinity : Math.floor(bigLog10Abs(r));
    if (magnitude > 2 - absolute) {
      if (absolute + magnitude >= requested + SPECIAL_FN_GUARD / 2)
        return r.toPrecision(requested);
      absolute = relative - magnitude;
    } else absolute += relative;
  }
  return undefined;
}

/**
 * The largest size, in decimal digits, of the exact evaluation of ζ(−n, a)
 * in `bigHurwitzZetaNegativeInteger`: (n + 1) times the digit count of the
 * numerator and the denominator of the exact rational `a`, which is about
 * the digit count of the integers in that evaluation. At this size the
 * evaluation and its one division take about 10 ms.
 */
const HURWITZ_EXACT_DIGIT_LIMIT = 120_000;

/**
 * ζ(−n, a) = −Bₙ₊₁(a)/(n + 1) for an integer 0 ≤ n ≤ 100 and a real a ≥ 0,
 * rounded to `requested` digits. The (k + a) = 0 term is dropped: at a = 0
 * the value is the one at a = 1.
 *
 * When the exact rational of `a` is small enough
 * (`HURWITZ_EXACT_DIGIT_LIMIT`), the polynomial is evaluated exactly in
 * integers (`hurwitzZetaNegativeIntegerGaussianParts`) and rounded once.
 * The integers grow like (n + 1) times the digits of `a`: at n = 50 and
 * a = 1e−200000 they would have ten million digits. Past the limit, the
 * polynomial is evaluated by Horner's rule in big decimals instead
 * (`bigBernoulliPolynomialHorner`), with guard digits for the cancellation
 * between its terms.
 */
function bigHurwitzZetaNegativeInteger(
  ce: ComputeEngine,
  n: number,
  a: HurwitzOperand,
  requested: number
): BigNum | undefined {
  let x = hurwitzOperandRational(a);
  if (x[0] === 0n) x = [1n, 1n]; // the k + a = 0 term is dropped
  const bits = (v: bigint) => (v < 0n ? -v : v).toString(2).length;
  const work = (n + 1) * (bits(x[0]) + bits(x[1])) * Math.log10(2);
  if (work <= HURWITZ_EXACT_DIGIT_LIMIT) {
    const { re, den } = hurwitzZetaNegativeIntegerGaussianParts(n, {
      re: x,
      im: [0n, 1n],
    });
    return bigDecimalQuotient(re, den, requested);
  }
  const xBig = isRationalOperand(a) || a.isZero() ? undefined : a;
  let guard = 10;
  for (let attempt = 0; attempt < 2; attempt++) {
    const wp = requested + guard;
    const point = xBig ?? new BigDecimal(x[0]).div(new BigDecimal(x[1]), wp); // a ≠ 0 here
    const r = bigBernoulliPolynomialHorner(n + 1, point, wp);
    if (r === undefined) return undefined;
    if (r.lost <= guard - 5) {
      return r.value
        .div(n + 1, wp)
        .neg()
        .toPrecision(requested);
    }
    // A result of 0 at the working precision leaves the loss unknown.
    if (!Number.isFinite(r.lost)) return undefined;
    guard = Math.ceil(r.lost) + 10;
  }
  return undefined;
}

/**
 * B_N(x) by Horner's rule in big decimals at the precision `prec`, with
 * the number of digits lost to cancellation: the log10 of the largest term
 * eⱼxʲ/D minus the log10 of the result (`lost` is `Infinity` when the
 * result is 0). For an x with an extreme exponent the terms decrease (tiny
 * |x|) or increase (huge |x|) steadily and nothing cancels; the loss is
 * large only for a moderate |x| and a large N (about 50 digits at N = 101,
 * x = 2.7), and the caller then repeats the evaluation with that many more
 * guard digits.
 */
function bigBernoulliPolynomialHorner(
  N: number,
  x: BigNum,
  prec: number
): { value: BigNum; lost: number } | undefined {
  if (!x.isFinite()) return undefined;
  const { e, d } = bernoulliPolynomialInteger(N);
  let acc = new BigDecimal(e[N]);
  for (let j = N - 1; j >= 0; j--)
    acc = addRounded(acc.mul(x).toPrecision(prec), new BigDecimal(e[j]), prec);
  const value = acc.div(new BigDecimal(d), prec);
  const log10x = bigLog10Abs(x);
  let largest = -Infinity;
  for (let j = 0; j <= N; j++) {
    if (e[j] === 0n) continue;
    largest = Math.max(largest, bigLog10Abs(new BigDecimal(e[j])) + j * log10x);
  }
  largest -= bigLog10Abs(new BigDecimal(d));
  const lost = value.isZero() ? Infinity : largest - bigLog10Abs(value);
  return { value, lost };
}

/**
 * u + v rounded to `prec` digits. When one term is below the last digit of
 * the other by more than 5 guard digits, it is dropped without the
 * addition: `BigDecimal.add` aligns the two significands first, which for
 * 1e−200000 + 1 builds a 200 000-digit integer.
 */
function addRounded(u: BigNum, v: BigNum, prec: number): BigNum {
  if (u.isZero()) return v.toPrecision(prec);
  if (v.isZero()) return u.toPrecision(prec);
  const magnitude = (w: BigNum) => w.exponent + w._digitCount();
  const mu = magnitude(u);
  const mv = magnitude(v);
  if (mu < mv - prec - 5) return v.toPrecision(prec);
  if (mv < mu - prec - 5) return u.toPrecision(prec);
  return u.add(v, prec).toPrecision(prec);
}

/**
 * num/den, with den > 0, as a big decimal rounded to `digits` significant
 * digits. `new BigDecimal(den).div(...)` would first strip the trailing
 * decimal zeros of `den` one small division at a time, which takes seconds
 * for a 30 000-digit power of 10. Here the quotient is formed once, with 10
 * guard digits, from the bit lengths of `num` and `den`.
 */
export function bigDecimalQuotient(
  num: bigint,
  den: bigint,
  digits: number
): BigNum {
  if (num === 0n) return BigDecimal.ZERO;
  const bits = (x: bigint) => (x < 0n ? -x : x).toString(2).length;
  // 10^k·num/den has at least `digits + 10` digits.
  const k =
    digits + 10 + Math.ceil((bits(den) - bits(num) + 1) * Math.log10(2));
  const q =
    k >= 0 ? (num * 10n ** BigInt(k)) / den : num / (den * 10n ** BigInt(-k));
  return new BigDecimal(`${q}e${-k}`).toPrecision(digits);
}

/**
 * ζ(s,a) for real s and a < 0, as `sign`·F + ζ(s, a + m), where m is the
 * number of k ≥ 0 with k + a < 0 and F = Σ_{k<m} |k + a|^(−s) sums the
 * terms off the positive axis. A (k+a) = 0 term is dropped.
 *
 * The |k + a| are f, f + 1, …, f + m − 1 with f = 1 − (a + m), so for a
 * large m, F is taken as ζ(s, f) − ζ(s, f + m) and the cost does not grow
 * with |a|. The parts can cancel (odd `sign` terms against the tail, or
 * the two Hurwitz values near s = 1), so they are computed with guard
 * digits and the guard is raised once by the digits the sum lost. One
 * raise is enough wherever the parts cancel to a value the operands
 * determine: the digits lost are about the digits of the operand's
 * distance to the point of cancellation, which the operand's own digits
 * bound.
 *
 * At an odd s with a + m = 1/2 (a half-integer a), the front terms are
 * the negatives of the first m terms of ζ(s, 1/2), so the value is
 * ζ(s, f + m) = ζ(s, 1 − a), a sum of positive terms with nothing to
 * cancel; it is answered directly. At s = 101, a = −20.5 the two parts
 * are about 2¹⁰¹ and the value 2.7e−135: the sum lost 165 digits, a raise
 * of the guard by the digits lost at 45 working digits (all of them) did
 * not reach it, and the kernel declined.
 */
function bigZetaFront(
  ce: ComputeEngine,
  s: HurwitzOperand,
  a: HurwitzOperand,
  sign: 1 | -1,
  requested: number
): BigNum | undefined {
  // m = ⌈−a⌉ ≥ 1, the number of k ≥ 0 with k + a < 0
  const m = isRationalOperand(a)
    ? (-a[0] + a[1] - 1n) / a[1]
    : a.neg().ceil().toBigInt();
  const rest = hurwitzOperandAddInt(a, m, requested); // in [0, 1)
  const f = hurwitzOperandOneMinus(rest, requested); // in (0, 1]
  if (sign < 0 && hurwitzOperandIsHalf(rest))
    return bigHurwitzZetaEM(
      ce,
      s,
      hurwitzOperandAddInt(f, m, requested),
      requested
    );
  let guard = SPECIAL_FN_GUARD;
  for (let attempt = 0; attempt < 2; attempt++) {
    const wp = requested + guard;
    const parts: BigNum[] = [];
    const tail = bigHurwitzZetaEM(ce, s, rest, wp);
    if (tail === undefined) return undefined;
    parts.push(tail);
    if (m <= BigInt(HURWITZ_BIG_DIRECT_FRONT)) {
      const negS = hurwitzOperandBig(s, wp).neg();
      const fBig = hurwitzOperandBig(f, wp);
      const count = Number(m);
      let front = BigDecimal.ZERO;
      for (let j = 0; j < count; j++) {
        if ((j & 0xff) === 0) checkDeadline(ce._deadlineFrame);
        front = front.add(fBig.add(j, wp).pow(negS, wp), wp).toPrecision(wp);
      }
      parts.push(sign < 0 ? front.neg() : front);
    } else {
      const head = bigHurwitzZetaEM(ce, s, f, wp);
      if (head === undefined) return undefined;
      const shifted = bigHurwitzZetaEM(
        ce,
        s,
        hurwitzOperandAddInt(f, m, wp),
        wp
      );
      if (shifted === undefined) return undefined;
      parts.push(sign < 0 ? head.neg() : head);
      parts.push(sign < 0 ? shifted : shifted.neg());
    }
    let sum = BigDecimal.ZERO;
    for (const p of parts) sum = sum.add(p, wp);
    let largest = -Infinity;
    for (const p of parts)
      if (!p.isZero()) largest = Math.max(largest, bigLog10Abs(p));
    if (largest === -Infinity) return BigDecimal.ZERO;
    const lost = sum.isZero() ? Infinity : largest - bigLog10Abs(sum);
    if (lost <= guard - 8) return sum.toPrecision(requested);
    if (!Number.isFinite(lost)) return undefined;
    guard = Math.ceil(lost) + SPECIAL_FN_GUARD;
  }
  return undefined;
}

/**
 * Bignum Hurwitz zeta ζ(s,a) for real s and a, with `ce.precision`
 * significant digits. Drops the (k+a) = 0 term (Wolfram's `HurwitzZeta`
 * convention, matching `hurwitzZetaComplex`) rather than diverging there —
 * the caller decides pole vs. finite for a non-positive integer `a` itself.
 * For a < 0 the value is real only for an integer s; the caller does not
 * reach this function otherwise, and it returns `undefined` there.
 *
 * Pass an exact rational operand as `[numerator, denominator]` (see
 * `HurwitzOperand`). Returns `undefined` when the kernel cannot reach the
 * requested precision within its working-digit and pass limits; the caller
 * then falls back to the double `hurwitzZetaComplex` kernel.
 *
 * Contributed in GitHub PR #360.
 */
export function bigHurwitzZeta(
  ce: ComputeEngine,
  s: HurwitzOperand,
  a: HurwitzOperand,
  prec: number
): BigNum | undefined {
  if (!hurwitzOperandIsNegative(a)) return bigHurwitzZetaEM(ce, s, a, prec);
  if (!hurwitzOperandIsInteger(s)) return undefined; // complex value
  // (k + a)^(−s) = (−1)^s·|k + a|^(−s) for k + a < 0 and integer s
  const odd = isRationalOperand(s)
    ? (s[0] / s[1]) % 2n !== 0n
    : !s.mod(BigDecimal.TWO).isZero();
  return bigZetaFront(ce, s, a, odd ? -1 : 1, prec);
}

/**
 * Bignum generalized zeta Zeta(s,a) in Wolfram's convention (see
 * `zetaGeneralizedComplex`), for real s, a: the terms with k+a < 0 as
 * |k+a|^(-s) — always real, since |k+a| > 0 — then the Hurwitz ζ from
 * the first k with k+a ≥ 0, dropping a k+a = 0 there rather than treating
 * it as a pole.
 */
export function bigZetaGeneralized(
  ce: ComputeEngine,
  s: HurwitzOperand,
  a: HurwitzOperand,
  prec: number
): BigNum | undefined {
  if (!hurwitzOperandIsNegative(a)) return bigHurwitzZetaEM(ce, s, a, prec);
  return bigZetaFront(ce, s, a, 1, prec);
}

/**
 * The principal-branch value ζ(s, a) for a real a < 0 and a real,
 * non-integer s, which is complex: each front term is
 * (k + a)^(−s) = e^(−iπs)·|k + a|^(−s), so
 *
 *   ζ(s, a) = e^(−iπs)·F + ζ(s, a + m),
 *
 * with m = ⌈−a⌉ and F = Σ_{k<m} |k + a|^(−s) (see `bigZetaFront`). The real
 * part, F·cos πs + ζ(s, a + m), can cancel, and F as a difference of two
 * Hurwitz values (m large) can too: both are computed with guard digits,
 * raised once by the digits lost, and the kernel declines when that is not
 * enough. The imaginary part, −F·sin πs, is as accurate as F.
 */
export function bigHurwitzZetaComplex(
  ce: ComputeEngine,
  s: HurwitzOperand,
  a: HurwitzOperand,
  prec: number
): { re: BigNum; im: BigNum } | undefined {
  if (!hurwitzOperandIsNegative(a) || hurwitzOperandIsInteger(s))
    return undefined;
  const m = isRationalOperand(a)
    ? (-a[0] + a[1] - 1n) / a[1]
    : a.neg().ceil().toBigInt();
  const rest = hurwitzOperandAddInt(a, m, prec); // in [0, 1)
  const f = hurwitzOperandOneMinus(rest, prec); // in (0, 1]
  const sMagnitude = Math.max(
    0,
    Math.ceil(Math.log10(Math.abs(hurwitzOperandNumber(s, prec)) + 1))
  );
  let guard = SPECIAL_FN_GUARD;
  for (let attempt = 0; attempt < 2; attempt++) {
    // |s| digits more: π·s is rounded at the working precision
    const wp = prec + guard + sMagnitude;
    const tail = bigHurwitzZetaEM(ce, s, rest, wp);
    if (tail === undefined) return undefined;

    let front: BigNum;
    let frontLargest = -Infinity;
    if (m <= BigInt(HURWITZ_BIG_DIRECT_FRONT)) {
      const negS = hurwitzOperandBig(s, wp).neg();
      const fBig = hurwitzOperandBig(f, wp);
      const count = Number(m);
      front = BigDecimal.ZERO;
      for (let j = 0; j < count; j++) {
        if ((j & 0xff) === 0) checkDeadline(ce._deadlineFrame);
        front = front.add(fBig.add(j, wp).pow(negS, wp), wp).toPrecision(wp);
      }
      frontLargest = front.isZero() ? -Infinity : bigLog10Abs(front);
    } else {
      const head = bigHurwitzZetaEM(ce, s, f, wp);
      const shifted = bigHurwitzZetaEM(
        ce,
        s,
        hurwitzOperandAddInt(f, m, wp),
        wp
      );
      if (head === undefined || shifted === undefined) return undefined;
      front = head.sub(shifted, wp);
      for (const p of [head, shifted])
        if (!p.isZero()) frontLargest = Math.max(frontLargest, bigLog10Abs(p));
    }
    if (front.isZero() || !front.isFinite()) return undefined;
    const frontLost = frontLargest - bigLog10Abs(front);

    const sBig = hurwitzOperandBig(s, wp);
    const sin = bigSinPi(sBig, wp);
    const cos = bigSinPi(sBig.add(BigDecimal.HALF, wp), wp);
    if (sin.isZero()) return undefined; // s is within the working precision of an integer
    const head = front.mul(cos).toPrecision(wp);
    const re = head.add(tail, wp);
    const im = front.mul(sin).neg().toPrecision(wp);
    let reLargest = -Infinity;
    for (const p of [head, tail])
      if (!p.isZero()) reLargest = Math.max(reLargest, bigLog10Abs(p));
    const reLost =
      reLargest === -Infinity
        ? 0
        : re.isZero()
          ? Infinity
          : reLargest - bigLog10Abs(re);
    const lost = Math.max(frontLost, reLost);
    if (lost <= guard - 8) {
      if (!re.isFinite() || !im.isFinite()) return undefined;
      return { re: re.toPrecision(prec), im: im.toPrecision(prec) };
    }
    if (!Number.isFinite(lost)) return undefined;
    guard = Math.ceil(lost) + SPECIAL_FN_GUARD;
  }
  return undefined;
}

/**
 * ln Γ(x) on the principal branch (the one continuous from the upper half
 * plane, so Im = −π⌈−x⌉) at a finite non-integer real x < 0:
 * ln|Γ(x)| from `bigLnAbsGammaNegative` and the exact multiple of π,
 * rounded to `prec` digits. Declines (`undefined`) past |x| = 10^100, where
 * the multiple of π needs hundreds of digits of π.
 */
export function bigLogGammaNegative(
  ce: ComputeEngine,
  x: BigNum,
  prec: number,
  readAgain?: (digits: number) => BigNum | undefined
): { re: BigNum; im: BigNum } | undefined {
  if (!x.isFinite() || !x.isNegative() || x.isInteger()) return undefined;
  if (x.lt(LOG_GAMMA_MIN_NEGATIVE)) return undefined;
  const m = new BigDecimal(x.neg().ceil().toBigInt());
  const re = bigLnAbsGammaNegative(ce, x, prec, readAgain);
  if (re === undefined) return undefined;
  const digits = prec + 4 + Math.ceil(Math.log10(Number(m.toNumber()) + 1));
  return { re, im: BigDecimal.pi(digits).mul(m).neg().toPrecision(prec) };
}

/**
 * ln|Γ(x)| at a finite non-integer real x < 0, rounded to `prec` digits,
 * or `undefined` when the cancellation near a zero of ln|Γ| is not
 * resolved.
 *
 * `readAgain`, when given, approximates the exact value of x at a number of
 * digits. Near a zero of ln|Γ| the result is far below the rounding error
 * of x, so the retry that raises the precision reads x again at that
 * precision: with x as given, it computes ln|Γ| of the rounded x exactly.
 */
export function bigLnAbsGammaNegative(
  ce: ComputeEngine,
  x: BigNum,
  prec: number,
  readAgain?: (digits: number) => BigNum | undefined
): BigNum | undefined {
  if (!x.isFinite() || !x.isNegative() || x.isInteger()) return undefined;
  // ln|Γ(x)| = ln π − ln|sin πx| − ln Γ(1−x) cancels near its zeros (x ≈
  // −2.457, −3.144, …): the digits lost are the log10 of the largest term
  // over the result. Raise the guard once by that many; decline if still short.
  const sizeOf = (v: BigNum) => (v.isZero() ? 0 : bigLog10Abs(v));
  const largest = Math.max(
    0.5, // ln π
    sizeOf(bigGammaln(ce, BigDecimal.ONE.sub(x, 20), 20)),
    sizeOf(bigSinPi(x, 20).abs().ln(20))
  );
  let guard = SPECIAL_FN_GUARD;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0 && readAgain !== undefined) {
      // A value with another multiple of π is not the same operand: keep x.
      const v = readAgain(prec + guard);
      if (
        v !== undefined &&
        v.isFinite() &&
        !v.isInteger() &&
        v.ceil().eq(x.ceil())
      )
        x = v;
    }
    const r = bigGammaln(ce, x, prec + guard);
    if (!r.isFinite() || r.isZero()) return undefined;
    const lost = Math.max(0, largest + 1 - bigLog10Abs(r));
    if (lost <= guard - 8) return r.toPrecision(prec);
    guard = Math.ceil(lost) + SPECIAL_FN_GUARD;
  }
  return undefined;
}

const LOG_GAMMA_MIN_NEGATIVE = new BigDecimal('-1e100');

// --- Dirichlet eta and beta, arbitrary precision ---------------------------
//   η(s) = (1 − 2^{1−s}) ζ(s)                  (DLMF 25.2.3)
//   β(s) = 4^{−s} (ζ(s, ¼) − ζ(s, ¾))          (DLMF 25.15.1, χ the odd character mod 4)
// Both are entire. Near s = 1 each factor carries ζ's pole and the product
// cancels it, losing log10(1/|s − 1|) digits; the kernels add that many guard
// digits instead of switching series.

/**
 * Most digits the kernels will add to cancel the pole at s = 1: η(1 + 10⁻⁵⁰⁰)
 * stays unevaluated rather than computing at 500 extra digits.
 */
const DIRICHLET_POLE_GUARD_LIMIT = 400;

/** Extra working digits for the cancellation at the pole s = 1, or undefined past the limit. */
function dirichletGuard(s: BigNum, prec: number): number | undefined {
  const d = s.sub(BigDecimal.ONE, prec).abs();
  if (d.isZero()) return undefined;
  const lost = d.lt(BigDecimal.ONE) ? Math.ceil(-Math.log10(d.toNumber())) : 0;
  if (!Number.isFinite(lost) || lost > DIRICHLET_POLE_GUARD_LIMIT)
    return undefined;
  return SPECIAL_FN_GUARD + lost;
}

/**
 * Bignum η(s) for real s ≠ 1, with `ce.precision` significant digits.
 * Returns `undefined` when s is within 10⁻⁴⁰⁰ of the pole of ζ (η(1) = ln 2
 * is the caller's closed form).
 */
export function bigDirichletEta(
  ce: ComputeEngine,
  s: BigNum,
  prec: number
): BigNum | undefined {
  if (!s.isFinite()) return undefined;
  const guard = dirichletGuard(s, prec);
  if (guard === undefined) {
    // Closer to s = 1 than the guard digits reach. η is entire with
    // |η′(1)| = |γ ln 2 − ln²2 / 2| < 0.2, so when |s − 1| is below
    // 10^−(precision + 2) the value is ln 2 to every digit asked for.
    const d = s.sub(BigDecimal.ONE, prec).abs();
    if (d.isZero() || d.gte(new BigDecimal(`1e-${prec + 2}`))) return undefined;
    return withGuardDigits(prec, SPECIAL_FN_GUARD, (prec) =>
      BigDecimal.TWO.ln(prec)
    );
  }
  const value = withGuardDigits(prec, guard, (prec) => {
    // 1 − 2^{1−s}
    const factor = BigDecimal.ONE.sub(
      BigDecimal.TWO.pow(BigDecimal.ONE.sub(s, prec), prec),
      prec
    );
    return factor.mul(bigZeta(ce, s, prec));
  });
  // A finite η(s) past the exponent range: Γ(1 − s) in ζ(s) declined.
  return value.isFinite() ? value : undefined;
}

/**
 * Bignum L(s, χ) = k^{−s} Σ_{r=1}^{k} χ(r) ζ(s, r/k) (DLMF 25.15.1) for real
 * s ≠ 1 and a real character χ mod k, given as its values `chi[r − 1]` ∈
 * {−1, 0, 1}, with `ce.precision` significant digits. Within about 10⁻¹⁵ of
 * s = 1, where the ζ(s, r/k) cancel their poles, and wherever the Hurwitz
 * kernel cannot reach the digits, the Laurent series at s = 1 takes over
 * (`bigDirichletLNearOne`). Returns `undefined` when neither reaches the
 * digits, or when the Laurent series would cost more than
 * `DIRICHLET_LAURENT_MAX_COST`.
 */
export function bigDirichletL(
  ce: ComputeEngine,
  s: BigNum,
  k: number,
  chi: readonly number[],
  prec: number
): BigNum | undefined {
  if (!s.isFinite()) return undefined;
  const guard = dirichletGuard(s, prec); // undefined at s = 1, where the caller has the closed form
  // The Hurwitz kernel plans its working digits from s as a double. When that
  // double is 1 (|s − 1| below about 10⁻¹⁶), the plan sees the pole and the
  // kernel throws, so the Laurent series is the only option.
  if (guard === undefined || s.toNumber() === 1)
    return bigDirichletLNearOne(ce, s, k, chi, prec);
  const wp = prec + guard;
  // Closer to the pole than about 10⁻¹⁵ the Hurwitz kernel's own working-digit
  // plan fails (it throws).
  // Not seeded with 0: adding a value of exponent 10⁶ to ZERO is slow.
  let sum: BigNum | undefined;
  for (let r = 1; r <= k; r++) {
    if ((r & 0x3f) === 0) checkDeadline(ce._deadlineFrame);
    const c = chi[r - 1];
    if (c === 0) continue;
    let zeta: BigNum | undefined;
    try {
      zeta = bigHurwitzZeta(ce, s, [BigInt(r), BigInt(k)], wp);
    } catch {
      zeta = undefined;
    }
    if (zeta === undefined) return bigDirichletLNearOne(ce, s, k, chi, prec);
    const term = c > 0 ? zeta : zeta.neg();
    sum = sum === undefined ? term : sum.add(term, wp);
  }
  if (sum === undefined) return undefined;
  const scale = new BigDecimal(k).pow(s.neg(), wp); // k^{−s}
  return scale.mul(sum).toPrecision(prec);
}

/**
 * Below this |s − 1| a real character's L(s, χ) can be summed from its
 * Laurent series at s = 1 (`bigDirichletLNearOne`).
 */
const DIRICHLET_LAURENT_RADIUS = new BigDecimal('1e-6');

/**
 * Digits added past `ce.precision` to each order of the Laurent series in
 * `bigDirichletLNearOne`. They absorb the sum of the errors of up to
 * `STIELTJES_MAX_ORDER` orders, each kept below 10^−(precision + guard) of
 * the sum, and the factor of 2 of the tail bound.
 */
const DIRICHLET_LAURENT_GUARD = 5;

/**
 * Most work `bigDirichletLNearOne` takes on, in the units of
 * `stieltjesCallCost` (0.17 to 0.26 µs each when measured): about one
 * second. Past it L(s, χ) stays unevaluated. For the quadratic character
 * mod k at s = 1 + 10⁻²⁰ the plan costs 3.7·10⁵ units at k = 101 and
 * 3.7·10⁶ at k = 997 at precision 30; 5.3·10⁶ at k = 101 and 5.3·10⁷ at
 * k = 997 at precision 100.
 */
const DIRICHLET_LAURENT_MAX_COST = 6e6;

/**
 * The cost of one `bigStieltjesGamma` call at `digits` digits, in the units of
 * `DIRICHLET_LAURENT_MAX_COST`: a fit of the measured time at orders 1 to 5
 * and 10 to 320 digits.
 */
const stieltjesCallCost = (digits: number): number =>
  (digits + 30) ** 2 * (1 + digits / 160);

/**
 * Bignum L(s, χ) for real s within `DIRICHLET_LAURENT_RADIUS` of 1, s ≠ 1,
 * and a non-principal real character χ mod k (values `chi[r − 1]`), from
 *   L(s, χ) = k^{−s} Σₙ (−1)ⁿ (s − 1)ⁿ / n! · Gₙ,  Gₙ = Σ_r χ(r) γₙ(r/k),
 * the Laurent series of ζ(s, r/k) at s = 1 with its pole cancelled by
 * Σ_r χ(r) = 0 (DLMF 25.11.4). Used where the Hurwitz form cannot reach the
 * digits: there the ζ(s, r/k) cancel their poles, and they lose
 * log₁₀(1/|s − 1|) digits.
 *
 * G₀ = −Σ_r χ(r) ψ(r/k), since γ₀(a) = −ψ(a), from the bignum digamma. The
 * other Gₙ come from `bigStieltjesGamma`, which certifies its digits, each at
 * only the digits its term needs. From ζ(s, a) = a^{−s} + ζ(s, 1 + a),
 *   γₙ(a) = lnⁿ(a)/a + γₙ(1 + a),
 * and |γₙ(b)| < 0.6 for 1 ≤ b ≤ 2 and n ≤ 30 (mpmath, on a grid of 65
 * points). So |Gₙ| ≤ Sₙ = Σ_{χ(r) ≠ 0} (|ln(r/k)|ⁿ k/r + 1), and the term of
 * order n is at most Bₙ = |s − 1|ⁿ/n! · Sₙ. A term computed to D digits is
 * off by at most Bₙ·10^−D, so it takes the D that puts this below
 * 10^−(precision + guard) of the sum. Since |ln(r/k)| ≤ ln k, each Bₙ is at
 * most |s − 1|·max(1, ln k) ≤ 1/2 times the one before it, so the series
 * stops at the first Bₙ below that tolerance: the terms after it add at most
 * the same again.
 *
 * The work is planned before any bignum is computed, and when the plan costs
 * more than `DIRICHLET_LAURENT_MAX_COST` the result is `undefined` (the head
 * stays unevaluated). `undefined` also when a Stieltjes constant cannot be
 * certified or the order passes `STIELTJES_MAX_ORDER`. The loops check the
 * engine's deadline.
 */
function bigDirichletLNearOne(
  ce: ComputeEngine,
  s: BigNum,
  k: number,
  chi: readonly number[],
  prec: number
): BigNum | undefined {
  const d = s.sub(BigDecimal.ONE, prec);
  if (d.isZero() || d.abs().gt(DIRICHLET_LAURENT_RADIUS)) return undefined;
  // G₀ cancels by up to log₁₀ k digits (|ψ(r/k)| < k/r + 1).
  const working = prec + SPECIAL_FN_GUARD + Math.ceil(Math.log10(k + 1));

  // The plan, in doubles: the size of G₀ from the double digamma, then the
  // digits of each order n ≥ 1 from its bound Bₙ.
  const logs: number[] = []; // |ln(r/k)|, for χ(r) ≠ 0
  const weights: number[] = []; // k/r, for χ(r) ≠ 0
  let g0Estimate = 0;
  for (let r = 1; r <= k; r++) {
    if (chi[r - 1] === 0) continue;
    logs.push(Math.log(k / r));
    weights.push(k / r);
    g0Estimate -= chi[r - 1] * digamma(r / k);
  }
  const calls = logs.length;
  if (calls === 0 || !(Math.abs(g0Estimate) > 0)) return undefined;
  const logD = bigLog10Abs(d);
  // log₁₀ of the tolerance on each term: 10^−(precision + guard)·|G₀|
  const logTolerance =
    Math.log10(Math.abs(g0Estimate)) - prec - DIRICHLET_LAURENT_GUARD;
  const digits: number[] = []; // digits of Gₙ, from n = 1
  let logFactorial = 0;
  let cost = (calls * stieltjesCallCost(working)) / 8; // the digamma is ~8× cheaper
  for (let n = 1; ; n++) {
    if (n > STIELTJES_MAX_ORDER) return undefined;
    logFactorial += Math.log10(n);
    let bound = 0; // Sₙ
    for (let i = 0; i < calls; i++) bound += logs[i] ** n * weights[i] + 1;
    const need = Math.ceil(
      n * logD - logFactorial + Math.log10(bound) - logTolerance
    );
    if (need <= 0) break;
    // At least 10 digits: below that a Stieltjes call costs no less.
    digits.push(Math.max(10, need));
    cost += calls * stieltjesCallCost(digits[n - 1]);
  }
  if (cost > DIRICHLET_LAURENT_MAX_COST) return undefined;

  const frame = ce._deadlineFrame;
  // G₀ = −Σ χ(r) ψ(r/k)
  let sum = BigDecimal.ZERO;
  for (let r = 1; r <= k; r++) {
    if ((r & 0x3f) === 0) checkDeadline(frame);
    const c = chi[r - 1];
    if (c === 0) continue;
    const psi = bigDigamma(ce, new BigDecimal(r).div(k, working), working);
    sum = c > 0 ? sum.sub(psi, working) : sum.add(psi, working);
  }
  let factor = BigDecimal.ONE; // (−1)ⁿ (s − 1)ⁿ / n!
  for (let n = 1; n <= digits.length; n++) {
    factor = factor.mul(d.neg()).div(n, working);
    let g = BigDecimal.ZERO;
    for (let r = 1; r <= k; r++) {
      const c = chi[r - 1];
      if (c === 0) continue;
      const gamma = bigStieltjesGamma(
        n,
        [BigInt(r), BigInt(k)],
        digits[n - 1],
        frame
      );
      if (gamma === undefined) return undefined;
      g = c > 0 ? g.add(gamma, working) : g.sub(gamma, working);
    }
    sum = sum.add(factor.mul(g), working);
  }
  return new BigDecimal(k).pow(s.neg(), working).mul(sum).toPrecision(prec);
}

/**
 * Bignum β(s) for real s ≠ 1: the L-function of the odd character mod 4,
 * 4^{−s} (ζ(s, ¼) − ζ(s, ¾)).
 */
export const bigDirichletBeta = (
  ce: ComputeEngine,
  s: BigNum,
  prec: number
): BigNum | undefined => bigDirichletL(ce, s, 4, [1, 0, -1, 0], prec);

// --- LerchPhi / PolyLog, arbitrary precision -------------------------------
// cortex-js/compute-engine#374: `LerchPhi` and `PolyLog` answer in doubles
// at any engine precision, unlike `HurwitzZeta` above. For real z, s, a
// inside the series' disk of convergence (|z| < 1), `bigLerchPhi` sums
// Φ(z,s,a) = Σ zᵏ(k+a)^(−s) directly on `BigNum`, to the requested digits.
// Outside that disk, or for a complex operand, the callers keep the
// existing double kernels (`lerchPhiComplex`, `polylogOrderComplex`) — the
// continuation those use (`lerch-phi-continuation.ts`) is a machine-only
// path this series does not need to widen.

/** Past this many terms, `bigLerchPhi` declines rather than keep summing:
 * at 50 requested digits and |z| = 0.99, the series needs about 17,000
 * terms ((digits + `SPECIAL_FN_GUARD`)·ln 10 / −ln|z|), so this leaves
 * headroom for a guard-digit retry pass without letting z closer to the
 * rim (`|z| = 0.9999` needs past 1.7 million) run unbounded. */
const LERCH_BIG_MAX_TERMS = 30_000;

/** `bigLerchPhi` accepts its analytic tail bound (see the function's doc
 * comment) only once it has held for this many consecutive terms: a
 * single term passing the bound is not proof the series has entered its
 * decreasing regime — a negative order makes earlier terms grow first. */
const LERCH_BIG_CONSECUTIVE = 3;

/**
 * Φ(z, s, a) = Σ_{k≥0} zᵏ(k+a)^(−s) at `requested` significant
 * digits, for real z, s, a with |z| < 1 — the arbitrary-precision twin of
 * `numerics/lerch-phi.ts`'s double series (`lerchPhiComplex`), for the
 * same disk of convergence. `PolyLog` rides on it at a = 1, via
 * `bigPolyLog`: Liₛ(z) = z·Φ(z, s, 1).
 *
 * The ratio between consecutive terms is z·((k+a)/(k+1+a))^s. For s ≥ 0
 * it is at most |z|; for s < 0 it is bounded by |z|·e^{−s/(k+a)} (since
 * (k+1+a)/(k+a) = 1 + 1/(k+a) ≤ e^{1/(k+a)}), which still falls toward |z|
 * as k grows. Once that bound R is below 1, the tail after term k is at
 * most |term_k|·R/(1−R); `bigLerchPhi` sums until `LERCH_BIG_CONSECUTIVE`
 * consecutive terms clear that bound at the requested precision, or
 * declines after `LERCH_BIG_MAX_TERMS`.
 *
 * A (k+a) = 0 term is `w.pow(−s)`: 0^0 = 1 (only k = 0, a = 0), 0^positive
 * = 0 (s < 0), and 0^negative is a pole (s > 0) — `bigLerchPhi` declines
 * there, the same way `bigHurwitzZeta`'s caller decides pole vs. finite
 * for `HurwitzZeta` at a non-positive integer base point. A negative w (a
 * a negative integer; a non-integer a would need k + a ≥ 0 before k = 0)
 * needs an integer s to stay real — `BigDecimal.pow` answers NaN
 * otherwise, and `bigLerchPhi` declines there too.
 *
 * The result is `undefined` where the series does not apply (|z| ≥ 1, a
 * pole, a complex value), and `null` where it applies but cannot vouch for
 * the requested digits: z so close to the rim that it needs more than
 * `LERCH_BIG_MAX_TERMS` terms, or a cancellation it cannot make up. A caller
 * above machine precision leaves the expression unevaluated on `null`; the
 * double kernels would answer about 15 digits.
 *
 * Pass an exact rational operand as `[numerator, denominator]` (see
 * `HurwitzOperand`) so it converts only once the working precision below
 * is raised — the same reason `hurwitzOperand` gives for `HurwitzZeta`.
 */
export function bigLerchPhi(
  ce: ComputeEngine,
  z: HurwitzOperand,
  s: HurwitzOperand,
  a: HurwitzOperand,
  requested: number
): BigNum | undefined | null {
  const zd = hurwitzOperandNumber(z, requested);
  const sd = hurwitzOperandNumber(s, requested);
  const ad = hurwitzOperandNumber(a, requested);
  if (!(Math.abs(zd) < 1) || !Number.isFinite(sd) || !Number.isFinite(ad))
    return undefined;

  let guard = SPECIAL_FN_GUARD;
  for (let attempt = 0; attempt < 2; attempt++) {
    const working = requested + guard;
    const r = lerchPhiSeries(
      ce,
      hurwitzOperandBig(z, working),
      hurwitzOperandBig(s, working),
      hurwitzOperandBig(a, working),
      zd,
      sd,
      ad,
      working
    );
    if (r === undefined) return undefined;
    if (r === null) return null;
    if (r.sum.isZero()) return r.sum.toPrecision(requested);
    // Terms larger than the sum cancel (an alternating series, z < 0): if
    // that ate into the guard, redo with the digits it ate added.
    const lost = Math.ceil(r.largest - bigLog10Abs(r.sum));
    if (lost <= guard - 8) return r.sum.toPrecision(requested);
    if (!Number.isFinite(lost)) return null;
    guard = lost + SPECIAL_FN_GUARD;
  }
  return null;
}

/** The series at the precision `working` (raised by the caller),
 * with log10 of its largest term — how many digits the sum cancelled, if
 * it ended up much smaller. `zd`/`sd`/`ad` are the operands as doubles,
 * sizing the tail-bound estimate before paying for the exact `BigNum`
 * check (see `bigLerchPhi`'s doc comment). */
function lerchPhiSeries(
  ce: ComputeEngine,
  z: BigNum,
  s: BigNum,
  a: BigNum,
  zd: number,
  sd: number,
  ad: number,
  working: number
): { readonly sum: BigNum; readonly largest: number } | undefined | null {
  const rnd = (x: BigNum): BigNum => x.toPrecision(working);
  const negS = s.neg();
  const growth = Math.max(0, -sd); // max(0, −s), the ratio bound's growth term
  if (!lerchPhiSeriesFits(working, zd, growth, ad)) return null;
  let sum = BigDecimal.ZERO;
  let zPow = BigDecimal.ONE; // zᵏ
  let largest = -Infinity;
  let confirmed = 0; // consecutive terms that cleared the tail bound
  for (let k = 0; k < LERCH_BIG_MAX_TERMS; k++) {
    if ((k & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    const w = a.add(k, working);
    const power = rnd(w.pow(negS, working));
    if (power.isNaN()) return undefined; // w < 0, non-integer s: complex
    if (!power.isFinite()) return undefined; // w = 0, s > 0: a pole
    const term = rnd(zPow.mul(power));
    const termLog = term.isZero() ? -Infinity : bigLog10Abs(term);
    // `BigDecimal.add` aligns the two numbers exactly, and its cost grows
    // with the difference of their exponents: at a large order the second
    // term is tiny (about 10^−752575 times the first for Li_{2500000}(0.3)),
    // and adding it takes seconds. A term below 10^(−2·working) of the sum
    // is not added. At most `LERCH_BIG_MAX_TERMS` terms are skipped, so
    // together they change the sum by less than 10^(−1.5·working) of it,
    // far below its last digit.
    if (sum.isZero() || termLog >= bigLog10Abs(sum) - 2 * working)
      sum = rnd(sum.add(term, working));
    // Past k = 0, zᵏ = 0 (z = 0) makes every later term zero too, so the
    // sum is complete. A zero term is not enough: (k + a)^(−s) is 0 at
    // k = −a for a negative integer a and s < 0, and the terms after it are
    // not (Φ(1/2, −3, −1) = 12, not the −1 of its first term).
    if (zPow.isZero() && k > 0) return { sum, largest };
    largest = Math.max(largest, termLog);

    // The tail bound is compared on base-10 exponents, never on doubles: a
    // term or a sum outside the double range (above 1.8e308, or below
    // 1e-308) would convert to Infinity or 0 and pass or fail the test for
    // the wrong reason.
    const base = ad + k;
    const estimate = base > 0 ? zd * Math.exp(growth / base) : Infinity;
    const ratio = Math.abs(estimate);
    if (ratio < 1 && termLog > -Infinity) {
      const tailLog = termLog + Math.log10(ratio / (1 - ratio));
      const sumLog = sum.isZero() ? 0 : bigLog10Abs(sum);
      if (tailLog < sumLog - working) {
        confirmed += 1;
        if (confirmed >= LERCH_BIG_CONSECUTIVE) return { sum, largest };
        zPow = rnd(zPow.mul(z));
        continue;
      }
    }
    confirmed = 0;
    zPow = rnd(zPow.mul(z));
  }
  return null;
}

/**
 * Whether `lerchPhiSeries` can meet its tail bound at `digits` significant
 * digits within `LERCH_BIG_MAX_TERMS` terms. This is an estimate made before
 * the sum starts, so that a case the series cannot finish declines at once
 * instead of after summing to the cap.
 *
 * With L = −ln|z| and g = max(0, −s), the term magnitude is about
 * |z|ᵏ(k+a)^g. It is largest near k* = g/L − a, and after that it falls. The
 * sum stops when the tail after term N is below 10^(−digits) of the sum,
 * and the sum is at least of the order of the largest term (a cancelling
 * alternating sum is handled by `bigLerchPhi`'s guard-digit retry). So the
 * series fits when, at N = `LERCH_BIG_MAX_TERMS`,
 *
 *   N·L − g·ln((N+a)/(k*+a)) − k*·L ≥ digits·ln 10 + ln(1/(1 − |z|)),
 *
 * where the last term is the factor R/(1 − R) of the tail bound. The left
 * side increases with N past k*, so one evaluation at the cap decides.
 * For s > 0 the (k+a)^(−s) factor makes the terms fall faster than |z|ᵏ;
 * the estimate ignores that, so it can only overstate the terms needed.
 */
function lerchPhiSeriesFits(
  digits: number,
  zd: number,
  growth: number,
  ad: number
): boolean {
  const absZ = Math.abs(zd);
  if (absZ === 0) return true;
  if (!(absZ < 1)) return false;
  const L = -Math.log(absZ);
  const n = LERCH_BIG_MAX_TERMS;
  const peak = Math.max(0, growth / L - ad);
  if (peak >= n) return false;
  const lhs =
    n * L -
    growth * Math.log(Math.max(1, n + ad) / Math.max(1, peak + ad)) -
    peak * L;
  return lhs >= digits * Math.LN10 - Math.log(1 - absZ);
}

/**
 * PolyLog's arbitrary-precision route: Liₛ(z) = z·Φ(z, s, 1) on
 * `bigLerchPhi`, at `requested` significant digits — the same
 * identity the double kernel (`polylogOrderReal`/`polylogOrderComplex`)
 * uses, but exact for a rational z or s and answering the requested
 * digits above machine precision.
 */
export function bigPolyLog(
  ce: ComputeEngine,
  s: HurwitzOperand,
  z: HurwitzOperand,
  requested: number
): BigNum | undefined | null {
  // Φ is returned with 3 digits more than requested: rounding Φ to the
  // requested digits first, then rounding the product z·Φ again, can move
  // the last requested digit of Liₛ(z) by more than one unit. (`bigLerchPhi`
  // keeps its own guard digits while it sums; these 3 only protect the
  // final product, so they add few terms to the series.)
  const phi = bigLerchPhi(ce, z, s, [1n, 1n], requested + 3);
  if (phi === undefined || phi === null) return phi;
  return hurwitzOperandBig(z, requested + 3)
    .mul(phi)
    .toPrecision(requested);
}

/** Halley refinement of a BigDecimal Lambert W estimate `w` toward the root of
 *  w·e^w = x (branch-independent), rounded to working precision. `tol` is the
 *  convergence tolerance. */
function bigLambertWHalley(
  w: BigNum,
  x: BigNum,
  tol: BigNum,
  prec: number
): BigNum {
  // Halley's method: converges cubically
  for (let i = 0; i < 100; i++) {
    const ew = w.exp(prec);
    const wew = w.mul(ew);
    const f = wew.sub(x, prec);
    const fp = ew.mul(w.add(1, prec));
    const fpp = ew.mul(w.add(2, prec));
    const delta = f.div(fp.sub(f.mul(fpp).div(fp.mul(2), prec), prec), prec);
    w = w.sub(delta, prec);
    if (delta.abs().lt(tol.mul(w.abs().add(1, prec)))) break;
  }

  // Round to working precision: `sub`/`mul` in the Halley loop don't round, so
  // `w` carries digits beyond `prec` that are not converged.
  // (NU-P1-10)
  return w.toPrecision(prec);
}

/**
 * Bignum W₀ (`sign` = 1) or W₋₁ (`sign` = −1) at an x next to the branch
 * point, 0 ≤ x + 1/e < 0.05. Returns `undefined` for an x outside that
 * interval.
 *
 * With p = ±√(2(e·x + 1)), W = −1 + p − p²/3 + 11p³/72 − 43p⁴/540 +
 * 769p⁵/17280 − 221p⁶/8505 + … (Corless et al., "On the Lambert W function",
 * 1996, eq. 4.22; the coefficients were checked against mpmath). When p⁷ is
 * below the working precision, these seven terms are the value. Otherwise
 * they are the start of Halley's iteration, which runs with about
 * log₁₀(1/|p|) extra digits: its step divides by e^w·(w + 1), and w + 1 is
 * about p.
 *
 * When x + 1/e is within a few units of 10^−precision of 0, x is −1/e
 * rounded to the working precision, and W = −1.
 */
function bigLambertWNearBranchPoint(
  x: BigNum,
  sign: 1 | -1,
  prec: number
): BigNum | undefined {
  const invE = BigDecimal.ONE.div(BigDecimal.ONE.exp(prec), prec);
  const d0 = x.add(invE, prec);
  // x is −1/e to the working precision when x + 1/e is below the rounding
  // error of x and of 1/e (a few units of 10^−precision): x is then −1/e
  // rounded, and W = −1. A larger negative x + 1/e is outside the real
  // domain: the caller uses the complex kernel.
  if (d0.abs().lt(new BigDecimal(10).pow(1 - prec, prec)))
    return BigDecimal.NEGATIVE_ONE;
  if (d0.isNegative() || d0.gte(0.05)) return undefined;
  const requested = prec;
  return withGuardDigits(prec, 10, (prec) => {
    const e = BigDecimal.ONE.exp(prec);
    const d = x.add(BigDecimal.ONE.div(e, prec), prec);
    let p = d.mul(e).mul(2).sqrt(prec);
    if (sign < 0) p = p.neg();
    // |p| is between 10^(magnitude − 1) and 10^magnitude.
    const magnitude = p.exponent + p._digitCount();
    const coefficients: [number, number][] = [
      [-1, 1],
      [1, 1],
      [-1, 3],
      [11, 72],
      [-43, 540],
      [769, 17280],
      [-221, 8505],
    ];
    let w: BigNum = BigDecimal.ZERO;
    let power: BigNum = BigDecimal.ONE;
    for (const [num, den] of coefficients) {
      w = w.add(power.mul(num).div(den, prec), prec);
      power = power.mul(p);
    }
    if (-7 * (magnitude - 1) > requested + 15) return w;
    const extra = Math.max(0, -magnitude) + 10;
    const wp = prec + extra;
    return bigLambertWHalley(w, x, new BigDecimal(10).pow(-wp, wp), wp);
  });
}

/**
 * Bignum Lambert W function W_k(x) satisfying W(x)·e^{W(x)} = x.
 *
 * `branch` selects the real branch (0 = principal W₀, defined for x ≥ −1/e;
 * −1 = the second real branch W₋₁, defined for −1/e ≤ x < 0). Any other (or
 * non-integer) branch index returns NaN — the complex branches are out of
 * scope for this real kernel. Uses Halley's method with adaptive precision.
 */
export function bigLambertW(
  ce: ComputeEngine,
  x: BigNum,
  branch: number,
  prec: number
): BigNum {
  if (!x.isFinite()) return x; // ±Infinity, NaN

  const invE = BigDecimal.ONE.div(BigDecimal.ONE.exp(prec), prec); // 1/e
  const negInvE = invE.neg();

  // The convergence tolerance is the *working* precision (`prec`),
  // not `ce.precision`: everything else in this iteration rounds to
  // `prec`, and reading a looser `ce.precision` here let Halley
  // stop early (or, when the working precision was higher, left a garbage tail
  // beyond the true precision). (NU-P1-10)
  const tol = new BigDecimal(10).pow(-prec, prec);

  if (branch === 0) {
    if (x.isZero()) return new BigDecimal(0);

    const near = bigLambertWNearBranchPoint(x, 1, prec);
    if (near !== undefined) return near;

    // W₀ is defined for x >= -1/e
    if (x.lt(negInvE)) return BigDecimal.NAN;

    // Initial guess using machine precision
    let w: BigNum;
    const xNum = x.toNumber();
    if (xNum < 0) {
      const p = Math.sqrt(2 * (Math.E * xNum + 1));
      w = new BigDecimal(-1 + p - (p * p) / 3 + (11 / 72) * p * p * p);
    } else if (xNum <= 1) {
      w = new BigDecimal(xNum * (1 - xNum * (1 - 1.5 * xNum)));
    } else if (xNum < 100) {
      const lnx = Math.log(xNum);
      w = new BigDecimal(lnx - Math.log(lnx));
    } else {
      const l1 = x.ln(prec);
      const l2 = l1.ln(prec);
      w = l1.sub(l2, prec).add(l2.div(l1, prec), prec);
    }
    return bigLambertWHalley(w, x, tol, prec);
  }

  if (branch === -1) {
    const near = bigLambertWNearBranchPoint(x, -1, prec);
    if (near !== undefined) return near;

    // W₋₁ is real only on -1/e <= x < 0
    if (x.lt(negInvE) || x.gte(0)) return BigDecimal.NAN;

    // Initial guess using machine precision (mirror of the W₀ series near the
    // branch point; log asymptotic near 0⁻).
    let w: BigNum;
    const xNum = x.toNumber();
    if (xNum < -0.27) {
      const p = Math.sqrt(2 * (Math.E * xNum + 1));
      w = new BigDecimal(-1 - p - (p * p) / 3 - (11 / 72) * p * p * p);
    } else {
      const l1 = Math.log(-xNum);
      w = new BigDecimal(l1 - Math.log(-l1));
    }
    return bigLambertWHalley(w, x, tol, prec);
  }

  // Other (complex) branches are out of scope for the real kernel.
  return BigDecimal.NAN;
}

// Euler-Mascheroni constant
const EULER_MASCHERONI = 0.5772156649015329;

// Bernoulli numbers B_{2k} for k=1..10 (used in asymptotic expansions)
export const BERNOULLI_2K = [
  1 / 6, // B_2
  -1 / 30, // B_4
  1 / 42, // B_6
  -1 / 30, // B_8
  5 / 66, // B_10
  -691 / 2730, // B_12
  7 / 6, // B_14
  -3617 / 510, // B_16
  43867 / 798, // B_18
  -174611 / 330, // B_20
];

/**
 * Digamma function ψ(x) = d/dx ln(Γ(x)) = Γ'(x)/Γ(x)
 * Uses recurrence to shift x > 7 then asymptotic expansion.
 */
export function digamma(x: number): number {
  if (!isFinite(x)) return NaN;

  // Reflection formula for negative values: ψ(1-x) = ψ(x) + π·cot(πx)
  if (x < 0) {
    if (Number.isInteger(x)) return NaN; // poles at non-positive integers
    // cot(πx) has period 1, so it is taken at the exact remainder
    // r = x − round(x), |r| ≤ ½: `Math.tan(Math.PI * x)` has an absolute
    // error of about 1e-16·|x|, a large relative error of a small tangent
    // near an integer (ψ(−10.000000001) was off by 1.5e-7).
    const r = x - Math.round(x);
    return digamma(1 - x) - Math.PI / Math.tan(Math.PI * r);
  }

  // Special value
  if (x === 0) return NaN; // pole

  // Recurrence: ψ(x+1) = ψ(x) + 1/x — shift x up until x > 7
  let result = 0;
  let z = x;
  while (z < 7) {
    result -= 1 / z;
    z += 1;
  }

  // Asymptotic expansion: ψ(z) ~ ln(z) - 1/(2z) - Σ B_{2k}/(2k·z^{2k})
  result += Math.log(z) - 1 / (2 * z);
  let z2k = z * z; // z^2
  for (let k = 0; k < BERNOULLI_2K.length; k++) {
    result -= BERNOULLI_2K[k] / (2 * (k + 1) * z2k);
    z2k *= z * z;
  }

  return result;
}

/**
 * Trigamma function ψ₁(x) = d/dx ψ(x) = d²/dx² ln(Γ(x))
 * Uses recurrence + asymptotic expansion.
 */
export function trigamma(x: number): number {
  if (!isFinite(x)) return NaN;

  // Reflection formula: ψ₁(1-x) + ψ₁(x) = π²/sin²(πx)
  if (x < 0) {
    if (Number.isInteger(x)) return NaN;
    // `sinPi()`, not `Math.sin(Math.PI * x)`, which loses relative
    // precision near an integer (ψ₁(−10.000000001) was off by 3e-7).
    const s = sinPi(x);
    return (Math.PI * Math.PI) / (s * s) - trigamma(1 - x);
  }

  if (x === 0) return NaN; // pole

  // Recurrence: ψ₁(x+1) = ψ₁(x) - 1/x²
  let result = 0;
  let z = x;
  while (z < 7) {
    result += 1 / (z * z);
    z += 1;
  }

  // Asymptotic: ψ₁(z) ~ 1/z + 1/(2z²) + Σ B_{2k}/z^{2k+1}
  result += 1 / z + 1 / (2 * z * z);
  let z2kp1 = z * z * z; // z^3
  for (let k = 0; k < BERNOULLI_2K.length; k++) {
    result += BERNOULLI_2K[k] / z2kp1;
    z2kp1 *= z * z;
  }

  return result;
}

/**
 * Polygamma function ψₙ(x) = dⁿ/dxⁿ ψ(x)
 * PolyGamma(0, x) = Digamma(x), PolyGamma(1, x) = Trigamma(x)
 * For n ≥ 2, uses recurrence + asymptotic expansion.
 */
export function polygamma(n: number, x: number): number {
  // The same order limit as `polygammaComplex` and `bigPolygamma`.
  if (!Number.isInteger(n) || n < 0 || n > POLYGAMMA_MAX_ORDER) return NaN;
  if (n === 0) return digamma(x);
  if (n === 1) return trigamma(x);
  if (!isFinite(x) || x === 0) return NaN;

  // Poles at x = 0, −1, −2, … (x === 0 is rejected above)
  if (x < 0 && Number.isInteger(x)) return NaN;

  // Recurrence (from ψ(x+1) = ψ(x) + 1/x differentiated n times, DLMF 5.15.5):
  //   ψ⁽ⁿ⁾(x) = ψ⁽ⁿ⁾(x+1) + (−1)^{n+1} n!/x^{n+1}
  // Shift upward (this also lifts negative non-integer x past the poles)
  // until z ≥ n + 10, where the 10-term Bernoulli tail below reaches full
  // double precision: the first omitted term, |B₂₂|·(n+21)!/(22!·(n−1)!·z²²)
  // relative to the leading (n−1)!/zⁿ, is ≲ 1e−17 for z ≥ n + 10 (n ≲ 20).
  let result = 0;
  let z = x;
  const factN = factorial(n);
  const sign = n % 2 === 0 ? -1 : 1; // (−1)^{n+1}
  const zMin = n + 10;
  while (z < zMin) {
    result += (sign * factN) / Math.pow(z, n + 1);
    z += 1;
  }

  // `n!/z^(n+1)` with a power that overflows to `Infinity` is a false `0`,
  // and the result can then be `0` although the value is representable
  // (ψ⁽¹⁵⁰⁾(300) ≈ −1.31·10⁻¹¹¹, where `300^150` overflows and `149!` does
  // not). The largest power below is `z^(n+2)`, at the `z` reached by the
  // recurrence, and the largest factorial is `(n+1)!`. When one of them
  // overflows, the terms below are about `(n−1)!/zⁿ` in size: when that is
  // less than `e^−40` of the sum of the recurrence, they do not change it
  // (ψ⁽¹⁵⁰⁾(12.5)). Otherwise `polygammaComplex` gives the value from
  // scaled forms.
  if (
    !Number.isFinite(Math.pow(z, n + 2)) ||
    !Number.isFinite(factN * (n + 1))
  ) {
    const logTail = gammaln(n) - n * Math.log(z);
    if (
      result !== 0 &&
      Number.isFinite(result) &&
      logTail < Math.log(Math.abs(result)) - 40
    )
      return result;
    return polygammaComplex(n, x).re;
  }

  // Asymptotic expansion (DLMF 5.15.9, extended to general n — obtained by
  // differentiating DLMF 5.11.2 n times):
  //   ψ⁽ⁿ⁾(z) ~ (−1)^{n−1} [ (n−1)!/zⁿ + n!/(2z^{n+1})
  //             + Σ_{k≥1} B₂ₖ·(2k+n−1)!/((2k)!·z^{2k+n}) ]
  const signA = n % 2 === 0 ? -1 : 1; // (−1)^{n−1}
  result += (signA * factorial(n - 1)) / Math.pow(z, n);
  result += (signA * factN) / (2 * Math.pow(z, n + 1));

  // Bernoulli tail. The k-th factor fₖ = (2k+n−1)!/((2k)!·z^{2k+n}) is built
  // incrementally: f₁ = (n+1)!/(2!·z^{n+2}),
  //   f_{k+1} = fₖ·(2k+n)(2k+n+1)/((2k+1)(2k+2)·z²).
  // (A previous version used n(n+1)⋯(n+2k−1)/(2k)! — a factor (n−1)! too
  // small; only n ≤ 2 was unaffected since 1! = 0! = 1.)
  let f = (factN * (n + 1)) / (2 * Math.pow(z, n + 2));
  let prevAbs = Infinity;
  for (let k = 1; k <= BERNOULLI_2K.length; k++) {
    const term = BERNOULLI_2K[k - 1] * f;
    // The expansion is divergent: stop at the smallest term
    if (Math.abs(term) >= prevAbs) break;
    result += signA * term;
    prevAbs = Math.abs(term);
    const m = 2 * k;
    f *= ((m + n) * (m + n + 1)) / ((m + 1) * (m + 2) * z * z);
  }

  // A result that is not finite comes from an intermediate that overflows a
  // double (n! for n > 170, or a power of a small x), even when the value
  // itself is representable (ψ⁽²⁰⁰⁾(300) ≈ −2.03·10⁻¹²³). `polygammaComplex`
  // carries n! and the powers in scaled form: it gives the value, or NaN
  // when the value is outside the range of a double.
  if (!Number.isFinite(result)) return polygammaComplex(n, x).re;
  return result;
}

function factorial(n: number): number {
  if (n <= 1) return 1;
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

/**
 * Beta function B(a, b) = Γ(a)Γ(b)/Γ(a+b)
 * Uses gamma directly for small args (more accurate) and gammaln for large.
 */
export function beta(a: number, b: number): number {
  // An integer pair −n, m with n ≥ m > 0: the poles of Γ(−n) and Γ(m − n)
  // cancel, and B(−n, m) = (m − 1)!/(−n(1 − n)…(m − 1 − n)) =
  // (−1)^m B(m, n − m + 1). For n < m, Γ(m − n) is finite and B is a pole.
  // The product is used up to m = 100, as in the interpreter: the
  // reflection loses n − m + 1 to rounding for a large n (B(−1e20, 1)).
  if (Number.isInteger(a) && Number.isInteger(b)) {
    const [n, m] = a <= 0 && b > 0 ? [-a, b] : b <= 0 && a > 0 ? [-b, a] : [];
    if (n !== undefined && m !== undefined) {
      if (n < m) return NaN;
      if (m <= 100) {
        let r = -1 / n;
        for (let k = 1; k < m; k++) r *= k / (k - n);
        return r;
      }
      const r = beta(m, n - m + 1);
      return m % 2 === 0 ? r : -r;
    }
  }
  // Γ(a + b) is a pole where a + b is a non-positive integer −k. When neither
  // a nor b is an integer, Γ(a) and Γ(b) are finite and B(a, b) = 0. When
  // the rounded sum is −k but the exact sum is −k + e (the two-sum error,
  // as for the doubles nearest −0.1 and −1.9), Γ is not evaluated at its
  // pole: 1/Γ(−k + e) ≈ (−1)^k k! e, the first term of its series at −k.
  // Above k = 170, k! is not a double, and the value is NaN.
  const s = a + b;
  if (
    Number.isInteger(s) &&
    s <= 0 &&
    !Number.isInteger(a) &&
    !Number.isInteger(b)
  ) {
    const bv = s - a;
    const e = a - (s - bv) + (b - bv);
    if (e === 0) return 0;
    const k = -s;
    if (k > 170) return NaN;
    return gamma(a) * gamma(b) * (k % 2 === 0 ? 1 : -1) * factorial(k) * e;
  }
  // For large arguments, use gammaln to avoid overflow
  if (a > 100 || b > 100 || a + b > 100) {
    return Math.exp(gammaln(a) + gammaln(b) - gammaln(a + b));
  }
  // Direct computation: more accurate for small arguments
  return (gamma(a) * gamma(b)) / gamma(a + b);
}

/**
 * Riemann zeta function ζ(s) = Σ_{n=1}^∞ 1/n^s
 *
 * Uses the Cohen–Rodríguez Villegas–Zagier acceleration of the alternating
 * Dirichlet eta series (same algorithm as `bigZeta`), direct summation for
 * large s, and the functional equation for s < 0.
 */
export function zeta(s: number): number {
  if (!isFinite(s)) return NaN;
  if (s === 1) return Infinity; // pole

  // Special values for small positive even integers (DLMF 25.6.1)
  if (s === 0) return -0.5;
  if (s === 2) return (Math.PI * Math.PI) / 6;
  if (s === 4) return Math.PI ** 4 / 90;
  if (s === 6) return Math.PI ** 6 / 945;
  if (s === 8) return Math.PI ** 8 / 9450;

  // Negative integers (DLMF 25.6.3): ζ(−n) = −B_{n+1}/(n+1).
  // Even −n are the trivial zeros (odd Bernoulli numbers vanish); for odd −n
  // down to −19 the closed form is exact to ≤1 ulp, avoiding the Γ and π-power
  // roundings of the functional equation.
  if (s < 0 && Number.isInteger(s)) {
    if (s % 2 === 0) return 0;
    const np1 = 1 - s; // n + 1, even
    if (np1 / 2 <= BERNOULLI_2K.length) return -BERNOULLI_2K[np1 / 2 - 1] / np1;
  }

  // Functional equation for Re(s) < 0 (DLMF 25.4.2):
  // ζ(s) = 2^s π^{s-1} sin(πs/2) Γ(1-s) ζ(1-s)
  // Two factors are small near a point where the result needs full relative
  // accuracy, and each gets an exact reduction:
  // - ζ(1 − s) is near its pole when s is near 0. The rounded 1 − s carries
  //   an absolute error of up to 1.1e−16, a relative error of 1.1e−16/|s|
  //   in the pole term (8e−8 at s = −1e−9), so the exact distance to the
  //   pole, (1 − s) − 1 = −s, is passed along with it.
  // - sin(πs/2) is near 0 when s is near an even integer. s/2 − n for the
  //   nearest integer n is exact, and sin(π(t + n)) = (−1)ⁿ sin(πt).
  if (s < 0) {
    const half = s / 2;
    const n = Math.round(half);
    const sinHalfPiS = (n % 2 === 0 ? 1 : -1) * Math.sin(Math.PI * (half - n));
    return (
      Math.pow(2, s) *
      Math.pow(Math.PI, s - 1) *
      sinHalfPiS *
      gamma(1 - s) *
      zetaRightOfZero(1 - s, -s)
    );
  }
  return zetaRightOfZero(s, s - 1);
}

/**
 * ζ(s) for s > 0, s ≠ 1. `sMinusOne` is s − 1: the reflection in `zeta`
 * passes it exactly when s = 1 − σ was rounded (see there); the pole term
 * 1/(1 − 2^{1−s}) is computed from it.
 */
function zetaRightOfZero(s: number, sMinusOne: number): number {
  // Large s: the Dirichlet series 1 + 2^{−s} + 3^{−s} + … converges to full
  // double precision in ≤ ~10^{18/s} terms (tail Σ_{m>M} m^{−s} < M^{1−s}/(s−1)).
  if (s >= 12) {
    let sum = 1;
    for (let m = 2; m <= 128; m++) {
      const t = Math.pow(m, -s);
      sum += t;
      if (t < sum * 1e-18) break;
    }
    return sum;
  }

  // 0 < s < 12, s ≠ 1: Borwein's alternating-series acceleration
  // (P. Borwein, "An efficient algorithm for the Riemann zeta function",
  // CMS Conf. Proc. 27 (2000), Proposition 1; equivalently Cohen–Rodríguez
  // Villegas–Zagier, Exp. Math. 9 (2000), Algorithm 1 — the same algorithm
  // `zetaCore` uses for the bignum lane):
  //   ζ(s) = [Σ_{k=0}^{n−1} (−1)^k (d_n − d_k)/(k+1)^s] / (d_n·(1 − 2^{1−s}))
  // with error ≤ 3·(3+√8)^{−n}·|1−2^{1−s}|^{−1}: n = 28 gives ≈ 1e−21, so
  // double rounding dominates. The weights d_n − d_k are exact integers,
  // precomputed by `zetaBorweinWeights` and correctly rounded to doubles, and
  // the sum is Kahan-compensated, leaving only the per-term Math.pow
  // rounding (≲2 ulp total). (A previous version used binomial partial sums
  // for d_k, which converge only as 2^{−n} ≈ 2.4e−7.)
  const [ek, dn] = zetaBorweinWeights();
  let sum = 0;
  let comp = 0; // Kahan compensation
  for (let k = 0; k < ZETA_BORWEIN_N; k++) {
    const t = (k % 2 === 0 ? ek[k] : -ek[k]) * Math.pow(k + 1, -s);
    const y = t - comp;
    const u = sum + y;
    comp = u - sum - y;
    sum = u;
  }
  // 1 − 2^{1−s} = −expm1((1−s)·ln 2), computed without cancellation near s = 1
  return sum / dn / -Math.expm1(-sMinusOne * Math.LN2);
}

/**
 * Real Hurwitz zeta ζ(s,a) = Σ (k+a)^(−s), for the compiled (JS) real-scalar
 * path. Re(s) ≪ 0 with a ≠ 1 needs the same Taylor-shift the complex kernel
 * uses to avoid cancellation (see there), so this delegates to
 * `hurwitzZetaComplex` rather than repeating a simpler, cancellation-prone
 * version.
 *
 * The values match the interpreter's `HurwitzZeta`: `+Infinity` (the float
 * encoding of the undirected infinity) at the pole s = 1 and at a
 * non-positive integer a with s > 0, where the (k + a) = 0 term diverges;
 * ζ(0, a) = 1/2 − a (the (k + a) = 0 term counts as 0⁰ = 1 there, which the
 * kernel drops). A term (k + a)^(−s) with k + a < 0 is complex for a
 * non-integer s, so the value is real only when a ≥ 0 or s is an integer;
 * elsewhere this returns NaN, never the real part alone.
 */
export function hurwitzZeta(s: number, a: number): number {
  if (Number.isNaN(s) || Number.isNaN(a)) return NaN;
  if (s === 1) return Infinity;
  if (s === Infinity && Number.isFinite(a) && a > 0)
    return a > 1 ? 0 : a === 1 ? 1 : Infinity;
  if (a === Infinity && Number.isFinite(s)) return s > 1 ? 0 : NaN;
  if (!Number.isFinite(s) || !Number.isFinite(a)) return NaN;
  if (a <= 0 && Number.isInteger(a) && s > 0) return Infinity;
  if (s === 0) return 0.5 - a;
  if (a < 0 && !Number.isInteger(s)) return NaN;
  return hurwitzZetaComplex(new Complex(s, 0), new Complex(a, 0)).re;
}

/**
 * Real generalized zeta `Zeta(s, a)` in Wolfram's convention, for the
 * compiled (JS) real-scalar path: the same as `hurwitzZeta` for a > 0; for
 * a ≤ 0 the terms with k + a < 0 are |k + a|^(−s) (always real), the
 * (k + a) = 0 term is dropped, and the rest is a Hurwitz ζ at a positive
 * base point. So Zeta(s, 0) = ζ(s), and the only pole is s = 1. This is the
 * real form of `zetaGeneralizedComplex` (`numeric-complex.ts`), which the
 * interpreter uses.
 */
export function zetaGeneralized(s: number, a: number): number {
  if (Number.isNaN(s) || Number.isNaN(a)) return NaN;
  if (s === 1) return Infinity;
  // At s = 0 every term is 1 and the omitted one counts: 1/2 − a for every a.
  if (s === 0 && Number.isFinite(a)) return 0.5 - a;
  if (a > 0) return hurwitzZeta(s, a);
  if (a === 0) return zeta(s);
  if (!Number.isFinite(s) || !Number.isFinite(a)) return NaN;
  // Far left of the axis the loop below would add one term per unit of −a
  // (10¹² of them at a = −10¹² − 1/2). The complex kernel answers an even
  // order there by the polygamma reflection and declines (NaN) otherwise,
  // as the interpreter does.
  if (-a > HURWITZ_MAX_PASSED_TERMS)
    return zetaGeneralizedComplex(new Complex(s, 0), new Complex(a, 0)).re;
  let sum = 0;
  let cur = a;
  while (cur < 0) {
    sum += Math.pow(-cur, -s);
    cur += 1;
  }
  return sum + hurwitzZeta(s, cur === 0 ? 1 : cur);
}

const ZETA_BORWEIN_N = 28;
let ZETA_BORWEIN_CACHE: [number[], number] | null = null;

/** Chebyshev weights for Borwein's ζ algorithm (Proposition 1):
 *    d_k = n·Σ_{i=0}^{k} (n+i−1)!·4^i / ((n−i)!·(2i)!),   n = ZETA_BORWEIN_N.
 *  Returns [e, d_n] with e[k] = d_n − d_k for k = 0..n−1.
 *
 *  The summands t_i = n·(n+i−1)!·4^i/((n−i)!·(2i)!) (t_0 = 1) satisfy
 *    t_{i+1} = t_i · 4(n+i)(n−i) / ((2i+1)(2i+2)),
 *  and are evaluated in 2^64-scaled bigint fixed point, so each weight is
 *  exact to ~64 bits (≫ the 53 the doubles keep). Computed once, cached. */
function zetaBorweinWeights(): [number[], number] {
  if (ZETA_BORWEIN_CACHE) return ZETA_BORWEIN_CACHE;
  const n = ZETA_BORWEIN_N;
  const SCALE = 1n << 64n;
  let t = SCALE; // t_0 = 1, scaled
  let d = SCALE; // d_0 = 1, scaled
  const dk: bigint[] = [d];
  for (let i = 0; i < n; i++) {
    t = (t * BigInt(4 * (n + i) * (n - i))) / BigInt((2 * i + 1) * (2 * i + 2));
    d += t;
    dk.push(d);
  }
  const dn = dk[n];
  const scale = Math.pow(2, 64);
  const e: number[] = [];
  for (let k = 0; k < n; k++) e.push(Number(dn - dk[k]) / scale);
  ZETA_BORWEIN_CACHE = [e, Number(dn) / scale];
  return ZETA_BORWEIN_CACHE;
}

/** Direct series Liₙ(z) = Σ_{k≥1} zᵏ/kⁿ for real z, |z| ≲ 1/2. */
function polylogSeriesReal(n: number, z: number): number {
  let sum = 0;
  let zk = 1;
  for (let k = 1; k < 500; k++) {
    zk *= z;
    const term = zk / Math.pow(k, n);
    sum += term;
    if (Math.abs(term) < 1e-17 * (1 + Math.abs(sum))) break;
  }
  return sum;
}

/** Crandall's ln-expansion about z = 1 for real z ∈ (1/2, 1) (all real):
 *  Liₙ(z) = L^{n−1}/(n−1)!·(H_{n−1} − ln(−L)) + Σ_{k≥0,k≠n−1} ζ(n−k) Lᵏ/k!,
 *  L = ln z < 0. Converges for |L| < 2π. */
function polylogLnExpReal(n: number, z: number): number {
  const L = Math.log(z);
  let H = 0;
  for (let j = 1; j < n; j++) H += 1 / j;
  const lnNegL = Math.log(-L); // −L > 0 for z < 1
  let sum = 0;
  let coef = 1; // Lᵏ/k!
  for (let k = 0; k < 200; k++) {
    const term = k === n - 1 ? coef * (H - lnNegL) : coef * zeta(n - k);
    sum += term;
    // ζ vanishes at the negative even integers (every other term is 0); break
    // only on a small *non-zero* term.
    const a = Math.abs(term);
    if (k > n && a !== 0 && a < 1e-16 * (1 + Math.abs(sum))) break;
    coef = (coef * L) / (k + 1);
  }
  return sum;
}

/**
 * Polylogarithm Liₙ(z) = Σ_{k≥1} zᵏ/kⁿ for integer order n ≥ 2 and real z.
 *
 * Returns a real value on the real-valued domain z ≤ 1 (fast paths for
 * z ∈ [−1/2, 1], and for z ∈ [−1, 1] from the order
 * `POLYLOG_SERIES_MIN_ORDER` on); returns NaN for z > 1 (genuinely
 * complex — on the branch cut), for real z outside the fast-path range
 * (z < −1/2, where ln z is complex), and for non-integer/order < 2. In
 * every NaN case the caller (`applyN`) cascades to `polylogComplex`, which
 * yields the correct value (real, with a negligible imaginary part, for
 * real z < 1).
 */
export function polylog(n: number, z: number): number {
  if (!Number.isInteger(n) || n < 2) return NaN;
  if (Number.isNaN(z)) return NaN;
  if (z === 0) return 0;
  if (z === 1) return zeta(n);
  if (z >= -0.5 && z <= 0.5) return polylogSeriesReal(n, z);
  if (n >= POLYLOG_SERIES_MIN_ORDER && z >= -1 && z < 1)
    return polylogSeriesReal(n, z);
  if (z > 0.5 && z < 1) return polylogLnExpReal(n, z);
  return NaN; // |z| > 1 or z < −1/2 → complex kernel
}

/** Halley refinement of a Lambert W estimate `w` toward the root of
 *  w·e^w = x (branch-independent: the same equation on every branch). */
function lambertWHalley(w: number, x: number): number {
  // Halley's method: converges cubically. The correction term f·f''/(2f')
  // is written f·(w + 2)/(2(w + 1)), with no e^w: the product f·f'' is
  // about x·e^w, which overflows for x above about 1e154. For w > 0, f and
  // f' are divided by e^w, as w·e^w can overflow next to the largest double.
  for (let i = 0; i < 30; i++) {
    const scaled = w > 0;
    const ew = scaled ? 1 : Math.exp(w);
    const f = scaled ? w - x * Math.exp(-w) : w * ew - x;
    const delta = f / (ew * (w + 1) - (f * (w + 2)) / (2 * (w + 1)));
    w -= delta;
    if (Math.abs(delta) < 1e-15 * (1 + Math.abs(w))) break;
  }
  return w;
}

/**
 * Lambert W function W_k(x) satisfying W(x)·e^{W(x)} = x.
 *
 * `branch` selects the real branch:
 *   - 0 (default): principal branch W₀, defined for x ≥ −1/e.
 *   - −1: the second real branch W₋₁, defined for −1/e ≤ x < 0.
 * Any other (or non-integer) branch index returns NaN — the complex branches
 * are out of scope for this real kernel.
 *
 * Uses Halley's method with branch-appropriate initial guesses.
 */
export function lambertW(x: number, branch = 0): number {
  if (!isFinite(x)) return x; // ±Infinity, NaN

  const e1 = 1 / Math.E; // 1/e ≈ 0.3679

  if (branch === 0) {
    if (x === 0) return 0;

    // Next to the branch point −1/e, Halley's step loses digits: the series
    // about −1/e gives the value directly.
    const near = lambertWNearBranchPoint(x, 1);
    if (near !== undefined) return near;

    // W₀ is defined for x >= -1/e
    if (x < -e1) return NaN;

    // Initial guess
    let w: number;
    if (x < 0) {
      // Near -1/e: use series expansion around branch point
      const p = Math.sqrt(2 * (Math.E * x + 1));
      w = -1 + p - (p * p) / 3 + (11 / 72) * p * p * p;
    } else if (x <= 1) {
      w = x * (1 - x * (1 - 1.5 * x)); // Padé-like initial guess for small x
    } else if (x < 100) {
      const lnx = Math.log(x);
      w = lnx - Math.log(lnx);
    } else {
      const l1 = Math.log(x);
      const l2 = Math.log(l1);
      w = l1 - l2 + l2 / l1;
    }
    return lambertWHalley(w, x);
  }

  if (branch === -1) {
    const near = lambertWNearBranchPoint(x, -1);
    if (near !== undefined) return near;

    // W₋₁ is real only on -1/e <= x < 0
    if (x < -e1 || x >= 0) return NaN;

    // Initial guess. Near the branch point use the series around -1/e (the
    // mirror of the W₀ series: MINUS p); near 0⁻ use the log asymptotic
    // w ~ ln(-x) - ln(-ln(-x)).
    let w: number;
    if (x < -0.27) {
      const p = Math.sqrt(2 * (Math.E * x + 1));
      w = -1 - p - (p * p) / 3 - (11 / 72) * p * p * p;
    } else {
      const l1 = Math.log(-x);
      w = l1 - Math.log(-l1);
    }
    return lambertWHalley(w, x);
  }

  // Other (complex) branches are out of scope for the real kernel.
  return NaN;
}

/**
 * Bessel function of the first kind J_n(x) for integer order n.
 *
 * Uses the power series for |x| ≤ 2, the Hankel asymptotic expansion for
 * |x| > 25 + n²/2, and Miller's backward recurrence between.
 *
 * Measured against mpmath at orders 0 to 80 and x up to 240: the error is
 * at most 5·10⁻¹⁵ of max(|J_n(x)|, √(2/(πx))), and the relative error is at
 * most 5·10⁻¹⁵ where J_n(x) is small because n > x.
 *
 * Reference: Abramowitz & Stegun, Ch. 9; NIST DLMF 10.2, 10.17
 */
export function besselJ(n: number, x: number): number {
  if (!isFinite(x) || !Number.isInteger(n)) return NaN;
  if (x === 0) return n === 0 ? 1 : 0;

  // J_{-n}(x) = (-1)^n J_n(x) for integer n
  if (n < 0) {
    n = -n;
    return n % 2 === 0 ? besselJ(n, x) : -besselJ(n, x);
  }

  // J_n(-x) = (-1)^n J_n(x)
  if (x < 0) return n % 2 === 0 ? besselJ(n, -x) : -besselJ(n, -x);

  // For large x, use asymptotic expansion
  if (x > 25 + (n * n) / 2) return besselJAsymptotic(n, x);

  // The series alternates: for a larger x its terms grow before they
  // decrease, and their sum loses digits.
  if (x <= 2) return besselJSeries(n, x);

  // Intermediate: Miller's backward recurrence
  return besselJMiller(n, x);
}

/** Power series: J_n(x) = (x/2)^n Σ_{k=0}^∞ (-x²/4)^k / (k! (n+k)!) */
function besselJSeries(n: number, x: number): number {
  const halfX = x / 2;
  const negQuarter = -(x * x) / 4;
  let term = 1;
  // Compute 1/n! as initial denominator factor
  for (let i = 1; i <= n; i++) term /= i;

  let sum = term;
  for (let k = 1; k <= 60; k++) {
    term *= negQuarter / (k * (n + k));
    sum += term;
    if (Math.abs(term) < Math.abs(sum) * 1e-16) break;
  }
  return sum * Math.pow(halfX, n);
}

/** Hankel asymptotic expansion for large x.
 *  Computes the P and Q polynomials used by both J_n and Y_n asymptotics.
 *  P(n,x) = 1 - (μ-1)(μ-9)/(2!(8x)²) + ...
 *  Q(n,x) = (μ-1)/(1!(8x)) - (μ-1)(μ-9)(μ-25)/(3!(8x)³) + ...
 *  where μ = 4n²
 */
function hankelPQ(n: number, x: number): [number, number] {
  const mu = 4 * n * n;
  let P = 1;
  let Q = 0;

  // a_k = Π_{j=1}^{k} (μ - (2j-1)²)
  let ak = 1;
  const e8x = 8 * x;
  for (let k = 1; k <= 20; k++) {
    ak *= mu - (2 * k - 1) * (2 * k - 1);
    // Denominators: k! * (8x)^k
    const denom = factorial(k) * Math.pow(e8x, k);
    const contrib = ak / denom;
    if (k % 2 === 1) Q += (k % 4 === 1 ? 1 : -1) * contrib;
    else P += (k % 4 === 2 ? -1 : 1) * contrib;
    if (Math.abs(contrib) < 1e-15) break;
  }
  return [P, Q];
}

/**
 * [cos χ, sin χ] for χ = x − (2n+1)·π/4, the phase of the Hankel expansions.
 *
 * χ is not computed: x − (2n+1)π/4 rounds to the unit in the last place of
 * x, and an error of 6·10⁻¹⁴ at x = 1000 shows in the result. Instead
 * cos(x − φ) and sin(x − φ) are expanded, with cos φ and sin φ equal to
 * ±√2/2 (φ is an odd multiple of π/4), and `Math.cos`/`Math.sin` reduce x
 * itself exactly.
 */
function hankelPhase(n: number, x: number): [number, number] {
  const h = Math.SQRT1_2;
  // (2n + 1)·π/4 modulo 2π: k = (2n + 1) mod 8 is 1, 3, 5 or 7.
  const k = (((2 * n + 1) % 8) + 8) % 8;
  const cosPhi = k === 1 || k === 7 ? h : -h;
  const sinPhi = k === 1 || k === 3 ? h : -h;
  const c = Math.cos(x);
  const s = Math.sin(x);
  return [c * cosPhi + s * sinPhi, s * cosPhi - c * sinPhi];
}

/** J_n(x) ~ sqrt(2/(πx)) [P cos(χ) - Q sin(χ)] where χ = x - nπ/2 - π/4 */
function besselJAsymptotic(n: number, x: number): number {
  const [cosChi, sinChi] = hankelPhase(n, x);
  const [P, Q] = hankelPQ(n, x);
  return Math.sqrt(2 / (Math.PI * x)) * (P * cosChi - Q * sinChi);
}

/**
 * Miller's backward recurrence for J_n(x), x > 0: start from J_{M+1} = 0 and
 * J_M = 1 at an index M where J_M(x) is negligible, recur downward with
 * J_{k−1} = (2k/x)·J_k − J_{k+1}, then normalize with
 * J_0 + 2·(J_2 + J_4 + …) = 1 (DLMF 10.12.4).
 *
 * J_k(x) decreases quickly once k is past x, so M = max(n, x) +
 * √(160·max(n, x)) + 10 gives full double precision (the start of Numerical
 * Recipes `bessj`, there for n > x only, extended here to x > n). The values
 * grow while k decreases past x: they are scaled down when they pass
 * 10²⁵⁰, so they cannot overflow.
 */
function besselJMiller(n: number, x: number): number {
  const top = Math.max(n, x);
  let M = Math.ceil(top + Math.sqrt(160 * top)) + 10;
  if (M % 2 === 1) M += 1;
  let jp1 = 0; // J_{k+1}
  let jk = 1; // J_k (arbitrary nonzero start at k = M)
  let sum = 0; // 2·(J_2 + J_4 + …), unnormalized
  let result = 0;
  for (let k = M; k >= 1; k--) {
    const jm1 = ((2 * k) / x) * jk - jp1;
    jp1 = jk;
    jk = jm1;
    if (Math.abs(jk) > 1e250) {
      jk *= 1e-250;
      jp1 *= 1e-250;
      sum *= 1e-250;
      result *= 1e-250;
    }
    // jk is now J_{k−1}
    if (k - 1 === n) result = jk;
    if (k - 1 > 0 && (k - 1) % 2 === 0) sum += 2 * jk;
  }
  // jk is J_0
  return result / (sum + jk);
}

/**
 * Bessel function of the second kind Y_n(x) for integer order n.
 *
 * Y_0 and Y_1 come from the Neumann series for x ≤ 2, from Steed's method
 * for 2 < x ≤ 30 (`besselY0Y1Steed()`), and from the Hankel asymptotic
 * expansion for x > 30. Higher orders use the forward recurrence
 * Y_{k+1}(x) = (2k/x)·Y_k(x) − Y_{k−1}(x), which is stable because Y_k grows
 * with k. For x > 25 + n²/2 the asymptotic expansion of Y_n is used directly.
 * The Neumann series alone loses about x/2.3 digits to cancellation, so it is
 * not used past 2.
 *
 * Measured against mpmath at orders 0 to 30 and x up to 200: the error is at
 * most 1·10⁻¹⁴ of max(|Y_n(x)|, √(2/(πx))).
 *
 * Reference: NIST DLMF 10.8, 10.17
 */
export function besselY(n: number, x: number): number {
  if (!isFinite(x) || !Number.isInteger(n)) return NaN;
  if (x <= 0) return NaN; // Y_n is undefined for x <= 0 (real-valued)

  // Y_{-n}(x) = (-1)^n Y_n(x) for integer n
  if (n < 0) {
    n = -n;
    return n % 2 === 0 ? besselY(n, x) : -besselY(n, x);
  }

  if (x > 25 + (n * n) / 2) return besselYAsymptotic(n, x);

  let y0: number;
  let y1: number;
  if (x <= 2) {
    y0 = besselY0(x);
    y1 = besselY1(x);
  } else if (x <= 30) {
    [y0, y1] = besselY0Y1Steed(x);
  } else {
    y0 = besselYAsymptotic(0, x);
    y1 = besselYAsymptotic(1, x);
  }
  if (n === 0) return y0;
  if (n === 1) return y1;

  let ym1 = y0;
  let yk = y1;
  for (let k = 1; k < n; k++) {
    const yp1 = ((2 * k) / x) * yk - ym1;
    // Past an overflow the next step is ∞ − ∞ = NaN. |Y_k| grows with k
    // from here and keeps its sign, so Y_n overflows with the same sign.
    if (!Number.isFinite(yp1)) return yp1;
    ym1 = yk;
    yk = yp1;
  }
  return yk;
}

/**
 * [Y_0(x), Y_1(x)] for x ≥ 2, by Steed's method (Numerical Recipes `bessjy`
 * at order 0; DLMF 10.10.1 for the continued fraction of J_ν′/J_ν):
 * - CF1 gives f = J_0′(x)/J_0(x) (modified Lentz);
 * - CF2 gives p + iq = (H_0⁽¹⁾)′(x)/H_0⁽¹⁾(x) (Steed's algorithm, in complex
 *   arithmetic written out in real and imaginary parts);
 * - the Wronskian J_0·Y_0′ − J_0′·Y_0 = 2/(πx) then gives J_0, Y_0 and
 *   Y_0′ = −Y_1.
 * CF1 takes about x steps, CF2 a number of steps that decreases with x.
 * The error grows slowly with x: at most 5·10⁻¹⁴ of max(|Y|, √(2/(πx))) at
 * x = 50, which is why `besselY` uses it up to 30 only.
 */
function besselY0Y1Steed(x: number): [number, number] {
  const EPS = 1e-16;
  const FPMIN = 1e-300;
  const xi = 1 / x;
  const xi2 = 2 * xi;
  const w = xi2 / Math.PI;

  // CF1: f = J_0′/J_0. `isign` tracks the sign of J_0.
  let isign = 1;
  let h = FPMIN;
  let b = 0;
  let d = 0;
  let c = h;
  for (let i = 1; i <= 10_000; i++) {
    b += xi2;
    d = b - d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b - 1 / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = c * d;
    h *= del;
    if (d < 0) isign = -isign;
    if (Math.abs(del - 1) < EPS) break;
  }
  const f = h;

  // CF2: p + iq
  let a = 0.25;
  let p = -0.5 * xi;
  let q = 1;
  const br = 2 * x;
  let bi = 2;
  let fact = (a * xi) / (p * p + q * q);
  let cr = br + q * fact;
  let ci = bi + p * fact;
  let den = br * br + bi * bi;
  let dr = br / den;
  let di = -bi / den;
  let dlr = cr * dr - ci * di;
  let dli = cr * di + ci * dr;
  let temp = p * dlr - q * dli;
  q = p * dli + q * dlr;
  p = temp;
  for (let i = 2; i <= 10_000; i++) {
    a += 2 * (i - 1);
    bi += 2;
    dr = a * dr + br;
    di = a * di + bi;
    if (Math.abs(dr) + Math.abs(di) < FPMIN) dr = FPMIN;
    fact = a / (cr * cr + ci * ci);
    cr = br + cr * fact;
    ci = bi - ci * fact;
    if (Math.abs(cr) + Math.abs(ci) < FPMIN) cr = FPMIN;
    den = dr * dr + di * di;
    dr /= den;
    di /= -den;
    dlr = cr * dr - ci * di;
    dli = cr * di + ci * dr;
    temp = p * dlr - q * dli;
    q = p * dli + q * dlr;
    p = temp;
    if (Math.abs(dlr - 1) + Math.abs(dli) < EPS) break;
  }

  const gam = (p - f) / q;
  const j0Magnitude = Math.sqrt(w / ((p - f) * gam + q));
  const j0 = isign < 0 ? -j0Magnitude : j0Magnitude;
  const y0 = j0 * gam;
  const y0Prime = y0 * (p + q / gam);
  return [y0, -y0Prime];
}

/** Y_0(x) via Neumann series:
 *  Y_0(x) = (2/π)[J_0(x)(ln(x/2)+γ) + Σ_{k=1}^∞ (-1)^{k+1} H_k (x/2)^{2k} / (k!)²]
 *  where H_k = 1 + 1/2 + ... + 1/k
 */
function besselY0(x: number): number {
  const halfX = x / 2;
  const x2over4 = halfX * halfX;
  const j0 = besselJ(0, x);
  let sum = 0;
  let term = 1;
  let Hk = 0;
  for (let k = 1; k <= 60; k++) {
    Hk += 1 / k;
    term *= -x2over4 / (k * k);
    sum -= term * Hk; // (-1)^{k+1} = -(-1)^k
    if (Math.abs(term * Hk) < Math.abs(sum) * 1e-16) break;
  }
  return (2 / Math.PI) * (j0 * (Math.log(halfX) + EULER_MASCHERONI) + sum);
}

/** Y_1(x) via DLMF 10.8.3 for n=1:
 *  Y_1(x) = -2/(πx) + (2/π) ln(x/2) J_1(x)
 *           - (x/2)/π Σ_{k=0}^∞ (-1)^k [ψ(k+1)+ψ(k+2)] (x²/4)^k / (k!(k+1)!)
 *  where ψ(n) = -γ + H_{n-1}
 */
function besselY1(x: number): number {
  const halfX = x / 2;
  const x2over4 = halfX * halfX;
  const j1 = besselJ(1, x);

  let sum = 0;
  let x2k = 1; // (x²/4)^k
  let factK = 1; // k!
  for (let k = 0; k <= 60; k++) {
    if (k > 0) {
      factK *= k;
      x2k *= x2over4;
    }
    const factKp1 = factK * (k + 1);
    // ψ(k+1) = -γ + H_k, ψ(k+2) = -γ + H_{k+1}
    let Hk = 0;
    for (let j = 1; j <= k; j++) Hk += 1 / j;
    const Hkp1 = Hk + 1 / (k + 1);
    const psiKp1 = -EULER_MASCHERONI + Hk;
    const psiKp2 = -EULER_MASCHERONI + Hkp1;
    const sign = k % 2 === 0 ? 1 : -1;
    const termVal = (sign * (psiKp1 + psiKp2) * x2k) / (factK * factKp1);
    sum += termVal;
    if (k > 3 && Math.abs(termVal) < 1e-16 * Math.abs(sum)) break;
  }

  return (
    -2 / (Math.PI * x) +
    (2 / Math.PI) * Math.log(halfX) * j1 -
    (halfX / Math.PI) * sum
  );
}

/** Y_n(x) ~ sqrt(2/(πx)) [P sin(χ) + Q cos(χ)] where χ = x - nπ/2 - π/4 */
function besselYAsymptotic(n: number, x: number): number {
  const [cosChi, sinChi] = hankelPhase(n, x);
  const [P, Q] = hankelPQ(n, x);
  return Math.sqrt(2 / (Math.PI * x)) * (P * sinChi + Q * cosChi);
}

/**
 * Modified Bessel function of the first kind I_n(x) for integer order n.
 *
 * I_n(x) = i^{-n} J_n(ix) — uses power series for small |x|,
 * scaled Miller's recurrence for intermediate, asymptotic for large |x|.
 *
 * Reference: NIST DLMF 10.25, 10.40
 */
export function besselI(n: number, x: number): number {
  if (!isFinite(x) || !Number.isInteger(n)) return NaN;
  if (x === 0) return n === 0 ? 1 : 0;

  // I_{-n}(x) = I_n(x) for integer n
  if (n < 0) n = -n;

  // I_n(-x) = (-1)^n I_n(x)
  if (x < 0) return n % 2 === 0 ? besselI(n, -x) : -besselI(n, -x);

  // For large x (and order small enough that the expansion's early terms
  // aₖ(ν)/x^k decrease), use the asymptotic — its optimal-truncation error
  // ~e^{−2x} ≤ e^{−40} is far below double ε for x > 20. Otherwise the
  // all-positive power series is exact (no cancellation), just slower (its
  // term recurrence accumulates ~½ ulp per term, so shorter is better).
  if (x > 20 && x >= n * n) return besselIAsymptotic(n, x);

  // Power series: I_n(x) = (x/2)^n Σ_{k=0}^∞ (x²/4)^k / (k! (n+k)!)
  return besselISeries(n, x);
}

/** Power series (DLMF 10.25.2): I_n(x) = (x/2)^n Σ (x²/4)^k / (k!(n+k)!).
 *  All terms are positive — no cancellation at any x. Kahan-compensated:
 *  near x = 30 the ~60 accumulations otherwise cost ~5 ulp. */
function besselISeries(n: number, x: number): number {
  const halfX = x / 2;
  const quarter = (x * x) / 4;
  let term = 1;
  for (let i = 1; i <= n; i++) term /= i;

  let sum = term;
  let comp = 0; // Kahan compensation
  for (let k = 1; k <= 500; k++) {
    term *= quarter / (k * (n + k));
    const y = term - comp;
    const u = sum + y;
    comp = u - sum - y;
    sum = u;
    if (Math.abs(term) < Math.abs(sum) * 1e-17) break;
  }
  return sum * Math.pow(halfX, n);
}

/** Asymptotic expansion for large argument (DLMF 10.40.1):
 *    I_ν(z) ~ e^z/√(2πz) · Σ_{k≥0} (−1)^k aₖ(ν)/z^k,
 *    aₖ(ν) = (4ν²−1²)(4ν²−3²)⋯(4ν²−(2k−1)²)/(k!·8^k)
 *  Note the (−1)^k: the aₖ are the same as for K_ν (DLMF 10.40.2) but the
 *  I series alternates them. (A previous version reused the K signs — every
 *  odd term flipped, ~1/(4z) relative error.) The expansion is divergent:
 *  truncate at the smallest term (~e^{−2z} relative, ≪ ε for z > 20). */
function besselIAsymptotic(n: number, x: number): number {
  const mu = 4 * n * n;
  let term = 1;
  let sum = 1;
  let prevAbs = Infinity;
  for (let k = 1; k <= 40; k++) {
    const f = mu - (2 * k - 1) * (2 * k - 1);
    term *= -f / (k * 8 * x); // (−1)^k aₖ(ν)/z^k
    if (Math.abs(term) >= prevAbs) break; // divergent tail: stop at min term
    sum += term;
    prevAbs = Math.abs(term);
    if (Math.abs(term) < 1e-17 * Math.abs(sum)) break;
  }
  return (Math.exp(x) / Math.sqrt(2 * Math.PI * x)) * sum;
}

/**
 * Modified Bessel function of the second kind K_n(x) for integer order n.
 *
 * K_0 and K_1 computed via series, higher orders via forward recurrence:
 * K_{n+1}(x) = (2n/x)K_n(x) + K_{n-1}(x).
 *
 * Reference: NIST DLMF 10.31, 10.40
 */
export function besselK(n: number, x: number): number {
  if (!isFinite(x) || !Number.isInteger(n)) return NaN;
  if (x <= 0) return NaN; // K_n only defined for x > 0

  // K_{-n}(x) = K_n(x) for integer n
  if (n < 0) n = -n;

  // Compute K_0 and K_1, then recur upward (stable: K_n grows with n).
  // Three regimes for K_0/K_1:
  // - x < 1.5: ascending series (DLMF 10.31.2); its e^{2x}-scale cancellation
  //   is still benign here (< ~1 digit lost).
  // - 1.5 ≤ x < 20: Steed's continued fraction CF2 (relative accuracy ~ε; the
  //   series would lose ~0.87·x digits to cancellation in this range, and
  //   CF2 stops converging below x ≈ 1.2).
  // - x ≥ 20: asymptotic expansion (DLMF 10.40.2), optimal-truncation error
  //   ~e^{−2x} ≤ e^{−40}, far below double ε.
  let k0: number;
  let k1: number;
  if (x >= 20) {
    k0 = besselKAsymptotic(0, x);
    if (n === 0) return k0;
    k1 = besselKAsymptotic(1, x);
  } else if (x >= 1.5) {
    [k0, k1] = besselK01CF2(x);
    if (n === 0) return k0;
  } else {
    k0 = besselK0(x);
    if (n === 0) return k0;
    k1 = besselK1(x);
  }
  if (n === 1) return k1;

  // Forward recurrence (DLMF 10.29.1): K_{n+1} = (2n/x) K_n + K_{n-1}
  let km1 = k0;
  let kk = k1;
  for (let k = 1; k < n; k++) {
    const kp1 = ((2 * k) / x) * kk + km1;
    km1 = kk;
    kk = kp1;
  }
  return kk;
}

/**
 * K_0(x) and K_1(x) for x ≥ 1.5 via Steed's continued fraction CF2, evaluated
 * with the Thompson–Barnett recurrences (I.J. Thompson & A.R. Barnett,
 * J. Comput. Phys. 64 (1986) 490; this is the `bessik` algorithm of
 * Numerical Recipes §6.7, specialized to order μ = 0):
 *    K_μ(x) = √(π/(2x))·e^{−x} / S,     K_{μ+1}(x) = K_μ(x)·(μ + x + ½ − h)/x
 * where S and h are the CF2 sums, both accumulated with Kahan compensation
 * (near x = 2 the ~100 iterations otherwise accumulate ~5–7 ulp of rounding).
 * Converges for x ≳ 1.2 (~ε relative accuracy, no cancellation — unlike the
 * ascending series); the iteration count grows as x decreases.
 */
function besselK01CF2(x: number): [number, number] {
  const a1 = 0.25; // ¼ − μ² with μ = 0
  let b = 2 * (1 + x);
  let d = 1 / b;
  let h = d;
  let delh = d;
  let q1 = 0;
  let q2 = 1;
  let a = -a1;
  let c = a1;
  let q = a1;
  let s = 1 + q * delh;
  let compS = 0; // Kahan compensation for s
  let compH = 0; // Kahan compensation for h
  for (let i = 2; i <= 10000; i++) {
    a -= 2 * (i - 1);
    c = (-a * c) / i;
    const qnew = (q1 - b * q2) / a;
    q1 = q2;
    q2 = qnew;
    q += c * qnew;
    b += 2;
    d = 1 / (b + a * d);
    delh = (b * d - 1) * delh;
    let y = delh - compH;
    let u = h + y;
    compH = u - h - y;
    h = u;
    const dels = q * delh;
    y = dels - compS;
    u = s + y;
    compS = u - s - y;
    s = u;
    if (Math.abs(dels) < 1e-18 * Math.abs(s)) break;
  }
  h = a1 * h;
  const k0 = (Math.sqrt(Math.PI / (2 * x)) * Math.exp(-x)) / s;
  const k1 = (k0 * (x + 0.5 - h)) / x; // μ = 0
  return [k0, k1];
}

/** K_0(x) = -(ln(x/2) + γ) I_0(x) + Σ_{k=1}^∞ H_k (x/2)^{2k} / (k!)² */
function besselK0(x: number): number {
  const halfX = x / 2;
  const x2over4 = halfX * halfX;
  const i0 = besselI(0, x);
  let sum = 0;
  let term = 1;
  let Hk = 0;
  for (let k = 1; k <= 60; k++) {
    Hk += 1 / k;
    term *= x2over4 / (k * k);
    sum += term * Hk;
    if (Math.abs(term * Hk) < Math.abs(sum) * 1e-16 && k > 3) break;
  }
  return -(Math.log(halfX) + EULER_MASCHERONI) * i0 + sum;
}

/** K_1(x) via DLMF 10.31.2 for n=1:
 *  K_1(x) = 1/x + (ln(x/2)+γ) I_1(x) [with sign correction]
 *           + (x/2) Σ_{k=0}^∞ [ψ(k+1)+ψ(k+2)] (x²/4)^k / (2 k!(k+1)!)
 *  We use the Wronskian: I_0(x)K_1(x) + I_1(x)K_0(x) = 1/x
 *  => K_1(x) = (1/x - I_1(x)K_0(x)) / I_0(x)
 */
function besselK1(x: number): number {
  const i0 = besselI(0, x);
  const i1 = besselI(1, x);
  const k0 = besselK0(x);
  return (1 / x - i1 * k0) / i0;
}

/** Asymptotic expansion for large argument (DLMF 10.40.2):
 *    K_ν(z) ~ √(π/(2z))·e^{−z} · Σ_{k≥0} aₖ(ν)/z^k,
 *    aₖ(ν) = (4ν²−1²)(4ν²−3²)⋯(4ν²−(2k−1)²)/(k!·8^k)
 *  The expansion is divergent: truncate at the smallest term (~e^{−2z}
 *  relative, below double ε for z ≥ 20). */
function besselKAsymptotic(n: number, x: number): number {
  const mu = 4 * n * n;
  let term = 1;
  let sum = 1;
  let prevAbs = Infinity;
  for (let k = 1; k <= 40; k++) {
    const f = mu - (2 * k - 1) * (2 * k - 1);
    term *= f / (k * 8 * x);
    if (Math.abs(term) >= prevAbs) break; // divergent tail: stop at min term
    sum += term;
    prevAbs = Math.abs(term);
    if (Math.abs(term) < 1e-17 * Math.abs(sum)) break;
  }
  return Math.sqrt(Math.PI / (2 * x)) * Math.exp(-x) * sum;
}

// ────────────────────────────────────────────────────────────────
// Double-double helpers (compensated arithmetic)
//
// The primitives are in `double-double.ts`. A value is an unevaluated sum
// hi + lo with |lo| ≤ ½ ulp(hi), carrying ~32 significant digits. Used
// below where a defining series suffers catastrophic cancellation (the
// Airy Maclaurin series) or where an exponent/phase needs absolute
// accuracy beyond one ulp (Airy asymptotics).
// ────────────────────────────────────────────────────────────────

function ddNeg(a: DD): DD {
  return [-a[0], -a[1]];
}

/** √x as a double-double: one Newton correction of Math.sqrt,
 *  √x ≈ s + (x − s²)/(2s) with x − s² computed exactly. */
function ddSqrtD(x: number): DD {
  const s = Math.sqrt(x);
  const [p, e] = twoProd(s, s);
  return quickTwoSum(s, (x - p - e) / (2 * s));
}

// ────────────────────────────────────────────────────────────────
// Airy functions
// ────────────────────────────────────────────────────────────────

// Ai(0) = 3^{−2/3}/Γ(2/3) and −Ai′(0) = 3^{−1/3}/Γ(1/3) (DLMF 9.2.3–9.2.6),
// √3 and π/4, all correctly rounded to double-double (via mpmath @ 60 digits)
const AIRY_C1: DD = [0.3550280538878172, 2.05233632436212e-17];
const AIRY_C2: DD = [0.2588194037928068, -2.522243111610832e-17];
const SQRT3_DD: DD = [1.7320508075688772, 1.0035084221806903e-16];
const PI_OVER_4_DD: DD = [0.7853981633974483, 3.061616997868383e-17];

/**
 * Maclaurin series for the Airy functions (DLMF 9.4.1/9.4.3):
 *   Ai(x) = c₁·f(x) − c₂·g(x),   Bi(x) = √3·(c₁·f(x) + c₂·g(x))
 * with termF_k = termF_{k−1}·x³/((3k−1)·3k) (f₀ = 1) and
 * termG_k = termG_{k−1}·x³/(3k·(3k+1)) (g₀ = x).
 *
 * Everything is accumulated in double-double: the combinations cancel
 * catastrophically — for x < 0 the partial sums reach ~e^{0.83ξ}·|result|
 * and for Ai(x > 0) ~e^{2ξ}·|result| (ξ = ⅔|x|^{3/2}), which at |x| = 9
 * (ξ = 18) costs up to ~16 of the 32 double-double digits, still leaving a
 * full double. (In plain doubles, Ai(−10) had only 1.6 correct digits and
 * Ai(5) only 8.9.)
 */
function airySeriesFG(x: number): [f: DD, g: DD] {
  // x³ in double-double (exact products of the input double)
  const x3 = ddMulD(twoProd(x, x), x);
  let f: DD = [1, 0];
  let g: DD = [x, 0];
  let termF: DD = [1, 0];
  let termG: DD = [x, 0];
  for (let k = 1; k <= 200; k++) {
    const k3 = 3 * k;
    termF = ddDivD(ddMul(termF, x3), (k3 - 1) * k3);
    termG = ddDivD(ddMul(termG, x3), k3 * (k3 + 1));
    f = ddAdd(f, termF);
    g = ddAdd(g, termG);
    if (
      Math.abs(termF[0]) + Math.abs(termG[0]) <
      1e-34 * (Math.abs(f[0]) + Math.abs(g[0]))
    )
      break;
  }
  return [f, g];
}

/** ξ = ⅔·x^{3/2} in double-double. The exponent/phase must carry an
 *  ABSOLUTE error ≲1e−17: a one-ulp relative error in ξ alone shifts
 *  e^{∓ξ} — and the oscillatory phase — by ~ξ·2⁻⁵³, i.e. ~20 ulp of the
 *  result at |x| = 10. */
function airyXi(x: number): DD {
  const x32 = ddMulD(ddSqrtD(x), x); // x^{3/2} = √x·x
  return ddDivD(ddMulD(x32, 2), 3);
}

/** One factor of the u_k recurrence (DLMF 9.7.2):
 *  u₀ = 1, u_k = u_{k−1}·(6k−5)(6k−3)(6k−1)/(216·k·(2k−1)) — so
 *  u_k/ξ^k = (u_{k−1}/ξ^{k−1})·uRatio(k)/ξ. */
function airyURatio(k: number): number {
  return ((6 * k - 5) * (6 * k - 3) * (6 * k - 1)) / (216 * k * (2 * k - 1));
}

/** P/Q phase sums shared by Ai(−x) and Bi(−x), x > 9 (DLMF 9.7.9/9.7.11):
 *    Ai(−x) = [cos(ξ−π/4)·P(ξ) + sin(ξ−π/4)·Q(ξ)] / (√π·x^{1/4})
 *    Bi(−x) = [−sin(ξ−π/4)·P(ξ) + cos(ξ−π/4)·Q(ξ)] / (√π·x^{1/4})
 *    P(ξ) = Σ (−1)^k u_{2k}/ξ^{2k},   Q(ξ) = Σ (−1)^k u_{2k+1}/ξ^{2k+1}
 *  The u_j/ξ^j sequence is truncated at its smallest term (the expansions
 *  are divergent; optimal truncation error ~e^{−2ξ} of the modulus, below
 *  double ε for ξ ≥ 18, i.e. x ≥ 9). The phase ξ−π/4 is computed in
 *  double-double, and cos/sin are corrected to first order in its low part.
 */
function airyNegParts(
  x: number
): [P: number, Q: number, cosA: number, sinA: number, pref: number] {
  const xi = airyXi(x);
  const xiHi = xi[0];
  const A = ddAdd(xi, ddNeg(PI_OVER_4_DD)); // ξ − π/4
  const c0 = Math.cos(A[0]);
  const s0 = Math.sin(A[0]);
  const cosA = c0 - s0 * A[1];
  const sinA = s0 + c0 * A[1];
  let P = 1; // j = 0 term
  let Q = 0;
  let t = 1; // u_j/ξ^j
  let prevAbs = Infinity;
  for (let j = 1; j <= 60; j++) {
    t *= airyURatio(j) / xiHi;
    const at = Math.abs(t);
    if (at >= prevAbs) break; // divergent tail: stop at smallest term
    prevAbs = at;
    // sign (−1)^k for u_{2k} in P and u_{2k+1} in Q → +,+,−,− over j mod 4
    const st = j % 4 === 0 || j % 4 === 1 ? t : -t;
    if (j % 2 === 0) P += st;
    else Q += st;
    if (at < 1e-18) break;
  }
  const pref = 1 / (Math.sqrt(Math.PI) * Math.pow(x, 0.25));
  return [P, Q, cosA, sinA, pref];
}

/**
 * Airy function of the first kind Ai(x).
 *
 * - x > 9: asymptotic expansion (DLMF 9.7.5)
 * - x < −9: oscillatory asymptotic P/Q form (DLMF 9.7.9)
 * - |x| ≤ 9: Maclaurin series in double-double (DLMF 9.4.1)
 *
 * Reference: NIST DLMF 9.2, 9.4, 9.7
 */
export function airyAi(x: number): number {
  if (!isFinite(x)) return NaN;

  if (x > 9) {
    // Ai(x) ~ e^{−ξ}/(2√π·x^{1/4}) Σ (−1)^k u_k/ξ^k  (DLMF 9.7.5)
    const xi = airyXi(x);
    const xiHi = xi[0];
    if (!Number.isFinite(xiHi)) return 0; // e^{−ξ} underflows long before
    let sum = 1;
    let t = 1;
    let prevAbs = Infinity;
    for (let k = 1; k <= 60; k++) {
      t *= airyURatio(k) / xiHi;
      if (t >= prevAbs) break; // divergent tail: stop at smallest term
      sum += k % 2 === 0 ? t : -t;
      prevAbs = t;
      if (t < 1e-18 * sum) break;
    }
    // e^{−ξ} = e^{−hi}·e^{−lo} ≈ e^{−hi}·(1 − lo)
    const expNegXi = Math.exp(-xiHi) * (1 - xi[1]);
    return (expNegXi / (2 * Math.sqrt(Math.PI) * Math.pow(x, 0.25))) * sum;
  }

  if (x < -9) {
    const [P, Q, cosA, sinA, pref] = airyNegParts(-x);
    return pref * (cosA * P + sinA * Q); // DLMF 9.7.9
  }

  const [f, g] = airySeriesFG(x);
  return ddAdd(ddMul(AIRY_C1, f), ddNeg(ddMul(AIRY_C2, g)))[0];
}

/**
 * Airy function of the second kind Bi(x).
 *
 * - x > 9: asymptotic expansion (DLMF 9.7.7)
 * - x < −9: oscillatory asymptotic P/Q form (DLMF 9.7.11)
 * - |x| ≤ 9: Maclaurin series in double-double (DLMF 9.4.3)
 *
 * Reference: NIST DLMF 9.2, 9.4, 9.7
 */
export function airyBi(x: number): number {
  if (!isFinite(x)) return NaN;

  if (x > 9) {
    // Bi(x) ~ e^{ξ}/(√π·x^{1/4}) Σ u_k/ξ^k  (DLMF 9.7.7; all terms positive)
    const xi = airyXi(x);
    const xiHi = xi[0];
    if (!Number.isFinite(xiHi)) return Infinity; // e^{ξ} overflows first
    let sum = 1;
    let t = 1;
    let prevAbs = Infinity;
    for (let k = 1; k <= 60; k++) {
      t *= airyURatio(k) / xiHi;
      if (t >= prevAbs) break; // divergent tail: stop at smallest term
      sum += t;
      prevAbs = t;
      if (t < 1e-18 * sum) break;
    }
    // e^{ξ} = e^{hi}·e^{lo} ≈ e^{hi}·(1 + lo)
    const expXi = Math.exp(xiHi) * (1 + xi[1]);
    return (expXi / (Math.sqrt(Math.PI) * Math.pow(x, 0.25))) * sum;
  }

  if (x < -9) {
    const [P, Q, cosA, sinA, pref] = airyNegParts(-x);
    return pref * (-sinA * P + cosA * Q); // DLMF 9.7.11
  }

  const [f, g] = airySeriesFG(x);
  return ddMul(SQRT3_DD, ddAdd(ddMul(AIRY_C1, f), ddMul(AIRY_C2, g)))[0];
}

/**
 * Termwise derivatives of the DLMF 9.4.1 series (companion to
 * `airySeriesFG`): returns f′(x) and g′(x), where
 *   f(x) = Σ_{k≥0} a_k x^{3k},  a_0 = 1, a_k = a_{k−1}/((3k−1)·3k)
 *   g(x) = Σ_{k≥0} b_k x^{3k+1}, b_0 = 1, b_k = b_{k−1}/(3k·(3k+1))
 * so, differentiating each monomial,
 *   f′(x) = Σ_{k≥1} 3k·a_k x^{3k−1}   (first term = x²/2)
 *   g′(x) = Σ_{k≥0} (3k+1)·b_k x^{3k} (constant term = 1)
 * The term ratios collapse to
 *   dtermF_{k+1}/dtermF_k = x³/(3k·(3k+2)),
 *   dtermG_k/dtermG_{k−1} = x³/((3k−2)·3k),
 * accumulated in double-double with the same convergence idiom.
 */
function airySeriesFGPrime(x: number): [fp: DD, gp: DD] {
  const x2 = twoProd(x, x); // x²
  const x3 = ddMulD(x2, x); // x³
  let dtermF: DD = ddDivD(x2, 2); // f′ term at k = 1: 3·a_1·x² = x²/2
  let dtermG: DD = [1, 0]; // g′ term at k = 0: (3·0+1)·b_0 = 1
  let fp: DD = dtermF;
  let gp: DD = dtermG;
  for (let k = 1; k <= 200; k++) {
    const k3 = 3 * k;
    // advance f′ term from index k to k+1, g′ term from index k−1 to k
    dtermF = ddDivD(ddMul(dtermF, x3), k3 * (k3 + 2));
    dtermG = ddDivD(ddMul(dtermG, x3), (k3 - 2) * k3);
    fp = ddAdd(fp, dtermF);
    gp = ddAdd(gp, dtermG);
    if (
      Math.abs(dtermF[0]) + Math.abs(dtermG[0]) <
      1e-34 * (Math.abs(fp[0]) + Math.abs(gp[0]))
    )
      break;
  }
  return [fp, gp];
}

/** P/Q phase sums for Ai′(−x) and Bi′(−x), x > 9 (DLMF 9.7.10/9.7.12),
 *  built from the v-coefficients v_k = u_k·(6k+1)/(1−6k):
 *    Ai′(−x) = (x^{1/4}/√π)·[ sin(ξ−π/4)·P(ξ) − cos(ξ−π/4)·Q(ξ)]
 *    Bi′(−x) = (x^{1/4}/√π)·[ cos(ξ−π/4)·P(ξ) + sin(ξ−π/4)·Q(ξ)]
 *    P(ξ) = Σ (−1)^k v_{2k}/ξ^{2k},   Q(ξ) = Σ (−1)^k v_{2k+1}/ξ^{2k+1}
 *  Same optimal-truncation and phase machinery as `airyNegParts`; the u_j/ξ^j
 *  running term is converted to v_j/ξ^j by the (6j+1)/(1−6j) factor. */
function airyNegPartsPrime(
  x: number
): [P: number, Q: number, cosA: number, sinA: number, pref: number] {
  const xi = airyXi(x);
  const xiHi = xi[0];
  const A = ddAdd(xi, ddNeg(PI_OVER_4_DD)); // ξ − π/4
  const c0 = Math.cos(A[0]);
  const s0 = Math.sin(A[0]);
  const cosA = c0 - s0 * A[1];
  const sinA = s0 + c0 * A[1];
  let P = 1; // j = 0 term: v_0 = 1
  let Q = 0;
  let t = 1; // u_j/ξ^j
  let prevAbs = Infinity;
  for (let j = 1; j <= 60; j++) {
    t *= airyURatio(j) / xiHi;
    const v = (t * (6 * j + 1)) / (1 - 6 * j); // v_j/ξ^j
    const av = Math.abs(v);
    if (av >= prevAbs) break; // divergent tail: stop at smallest term
    prevAbs = av;
    // sign (−1)^k for v_{2k} in P and v_{2k+1} in Q → +,+,−,− over j mod 4
    const sv = j % 4 === 0 || j % 4 === 1 ? v : -v;
    if (j % 2 === 0) P += sv;
    else Q += sv;
    if (av < 1e-18) break;
  }
  const pref = Math.pow(x, 0.25) / Math.sqrt(Math.PI);
  return [P, Q, cosA, sinA, pref];
}

/**
 * Derivative of the Airy function of the first kind, Ai′(x).
 *
 * - x > 9: asymptotic expansion (DLMF 9.7.6)
 * - x < −9: oscillatory asymptotic P/Q form (DLMF 9.7.10)
 * - |x| ≤ 9: termwise-differentiated Maclaurin series (DLMF 9.4.2)
 *
 * Reference: NIST DLMF 9.2, 9.4, 9.7
 */
export function airyAiPrime(x: number): number {
  if (!isFinite(x)) return NaN;

  if (x > 9) {
    // Ai′(x) ~ −x^{1/4} e^{−ξ}/(2√π) Σ (−1)^k v_k/ξ^k  (DLMF 9.7.6)
    const xi = airyXi(x);
    const xiHi = xi[0];
    if (!Number.isFinite(xiHi)) return 0; // e^{−ξ} underflows long before
    let sum = 1;
    let t = 1; // u_k/ξ^k
    let prevAbs = Infinity;
    for (let k = 1; k <= 60; k++) {
      t *= airyURatio(k) / xiHi;
      const v = (t * (6 * k + 1)) / (1 - 6 * k); // v_k/ξ^k
      const av = Math.abs(v);
      if (av >= prevAbs) break; // divergent tail: stop at smallest term
      sum += k % 2 === 0 ? v : -v;
      prevAbs = av;
      if (av < 1e-18 * Math.abs(sum)) break;
    }
    // e^{−ξ} = e^{−hi}·e^{−lo} ≈ e^{−hi}·(1 − lo)
    const expNegXi = Math.exp(-xiHi) * (1 - xi[1]);
    return (-(expNegXi * Math.pow(x, 0.25)) / (2 * Math.sqrt(Math.PI))) * sum;
  }

  if (x < -9) {
    const [P, Q, cosA, sinA, pref] = airyNegPartsPrime(-x);
    return pref * (sinA * P - cosA * Q); // DLMF 9.7.10
  }

  const [fp, gp] = airySeriesFGPrime(x);
  return ddAdd(ddMul(AIRY_C1, fp), ddNeg(ddMul(AIRY_C2, gp)))[0];
}

/**
 * Derivative of the Airy function of the second kind, Bi′(x).
 *
 * - x > 9: asymptotic expansion (DLMF 9.7.8)
 * - x < −9: oscillatory asymptotic P/Q form (DLMF 9.7.12)
 * - |x| ≤ 9: termwise-differentiated Maclaurin series (DLMF 9.4.4)
 *
 * Reference: NIST DLMF 9.2, 9.4, 9.7
 */
export function airyBiPrime(x: number): number {
  if (!isFinite(x)) return NaN;

  if (x > 9) {
    // Bi′(x) ~ x^{1/4} e^{ξ}/√π Σ v_k/ξ^k  (DLMF 9.7.8)
    const xi = airyXi(x);
    const xiHi = xi[0];
    if (!Number.isFinite(xiHi)) return Infinity; // e^{ξ} overflows first
    let sum = 1;
    let t = 1; // u_k/ξ^k
    let prevAbs = Infinity;
    for (let k = 1; k <= 60; k++) {
      t *= airyURatio(k) / xiHi;
      const v = (t * (6 * k + 1)) / (1 - 6 * k); // v_k/ξ^k
      const av = Math.abs(v);
      if (av >= prevAbs) break; // divergent tail: stop at smallest term
      sum += v;
      prevAbs = av;
      if (av < 1e-18 * Math.abs(sum)) break;
    }
    // e^{ξ} = e^{hi}·e^{lo} ≈ e^{hi}·(1 + lo)
    const expXi = Math.exp(xiHi) * (1 + xi[1]);
    return ((expXi * Math.pow(x, 0.25)) / Math.sqrt(Math.PI)) * sum;
  }

  if (x < -9) {
    const [P, Q, cosA, sinA, pref] = airyNegPartsPrime(-x);
    return pref * (cosA * P + sinA * Q); // DLMF 9.7.12
  }

  const [fp, gp] = airySeriesFGPrime(x);
  return ddMul(SQRT3_DD, ddAdd(ddMul(AIRY_C1, fp), ddMul(AIRY_C2, gp)))[0];
}

// ──────────────────────────────────────────────────────────────────
// Fresnel integrals
//
// S(x) = ∫₀ˣ sin(π t²/2) dt
// C(x) = ∫₀ˣ cos(π t²/2) dt
//
// Rational Chebyshev approximation from Cephes / scipy.
// Three regions: |x|<1.6, 1.6≤|x|<36, |x|≥36.
// ──────────────────────────────────────────────────────────────────

// Region 1 (|x| < 1.6): S(x) = x³ P(x⁴)/Q(x⁴)
// Coefficients from Cephes (π/2 factor is baked into the coefficients)
const SN = [
  -2.99181919401019853726e3, 7.08840045257738576863e5,
  -6.29741486205862506537e7, 2.54890880573376359104e9,
  -4.42979518059697779103e10, 3.18016297876567817986e11,
];
const SD = [
  1.0, 2.81376268889994315696e2, 4.55847810806532581675e4,
  5.1734388877009640073e6, 4.19320245898111231129e8, 2.2441179564534092094e10,
  6.07366389490084914091e11,
];

// Region 1 (|x| < 1.6): C(x) = x P(x⁴)/Q(x⁴)
const CN = [
  -4.98843114573573548651e-8, 9.50428062829859605134e-6,
  -6.45191435683965050962e-4, 1.88843319396703850064e-2,
  -2.05525900955013891793e-1, 9.99999999999999998822e-1,
];
const CD = [
  3.99982968972495980367e-12, 9.15439215774657478799e-10,
  1.25001862479598821474e-7, 1.22262789024179030997e-5,
  8.68029542941784300606e-4, 4.12142090722199792936e-2, 1.00000000000000000118,
];

// Region 2 (1.6 ≤ |x| < 36): auxiliary f(x), g(x) as rational approx of u=1/(π²x⁴)
const FN = [
  4.21543555043677546506e-1, 1.43407919780758885261e-1,
  1.15220955073585758835e-2, 3.450179397825740279e-4, 4.63613749287867322088e-6,
  3.05568983790257605827e-8, 1.02304514164907233465e-10,
  1.72010743268161828879e-13, 1.34283276233062758925e-16,
  3.76329711269987889006e-20,
];
const FD = [
  1.0, 7.51586398353378947175e-1, 1.16888925859191382142e-1,
  6.44051526508858611005e-3, 1.55934409164153020873e-4,
  1.8462756734893054587e-6, 1.12699224763999035261e-8,
  3.60140029589371370404e-11, 5.8875453362157841001e-14,
  4.52001434074129701496e-17, 1.25443237090011264384e-20,
];

// Region 2: auxiliary g(x)
const GN = [
  5.04442073643383265887e-1, 1.97102833525523411709e-1,
  1.87648584092575249293e-2, 6.84079380915393090172e-4,
  1.15138826111884280931e-5, 9.82852443688422223854e-8,
  4.45344415861750144738e-10, 1.08268041139020870318e-12,
  1.37555460633261799868e-15, 8.36354435630677421531e-19,
  1.86958710162783235106e-22,
];
const GD = [
  1.0, 1.47495759925128324529, 3.37748989120019970451e-1,
  2.53603741420338795122e-2, 8.14679107184306179049e-4,
  1.27545075667729118702e-5, 1.04314589657571990585e-7,
  4.60680728146520428211e-10, 1.10273215066240270757e-12,
  1.38796531259578871258e-15, 8.39158816283118707363e-19,
  1.86958710162783236342e-22,
];

/** Horner form polynomial evaluation (highest degree coefficient first) */
function polevl(x: number, coef: number[]): number {
  let ans = coef[0];
  for (let i = 1; i < coef.length; i++) ans = ans * x + coef[i];
  return ans;
}

// Asymptotic cutoff for the Fresnel integrals: beyond this the oscillating
// correction |f·cos + g·sin|/(πx) ≤ 1/(πx) < 5.3e-17 is below half an ulp of
// 0.5, so S, C round to exactly ±1/2. (The previous Cephes-inherited cutoff
// of 36974 — where the *naive* phase πx²/2 exhausts a double — was ~2000×
// too early, an 8.6e-6 error cliff. The phase is now reduced exactly, see
// `fresnelPhase`, so the asymptotic expansion stays usable to the cutoff
// below. Also, 6e15 < 2^53, keeping the Dekker split exact.)
// (CORRECTNESS P2 #19)
const FRESNEL_ASYMPTOTIC_CUTOFF = 6e15;

/**
 * The Fresnel phase πx²/2 reduced mod 2π, computed as (π/2)·(x² mod 4).
 *
 * `x² mod 4` is computed exactly: x is Dekker-split into xh + xl so the
 * partial products xh², xh·xl, xl² are each exactly representable, and the
 * JS `%` operator on doubles is exact. A naive `(Math.PI / 2) * x * x`
 * loses the phase progressively for x ≳ 1e5 (cos of it was 0.99999999 at
 * x = 1e6, 0.88 at x = 7.5e7).
 *
 * Requires |x| < 2^53 (guaranteed by FRESNEL_ASYMPTOTIC_CUTOFF).
 */
function fresnelPhase(x: number): number {
  const split = 134217729; // 2^27 + 1 (Veltkamp)
  const t = split * x;
  const xh = t - (t - x);
  const xl = x - xh;
  // x² = xh² + 2·xh·xl + xl², each product exact (Dekker).
  // 2·(xh·xl) mod 4 = 2·((xh·xl) mod 2), keeping the doubled term exact too.
  let r = ((xh * xh) % 4) + 2 * ((xh * xl) % 2) + ((xl * xl) % 4);
  r %= 4;
  if (r < 0) r += 4;
  return (Math.PI / 2) * r;
}

/**
 * Fresnel sine integral: S(x) = ∫₀ˣ sin(π t²/2) dt
 *
 * S is odd, S(∞) → 1/2.
 */
export function fresnelS(x: number): number {
  if (!isFinite(x)) {
    if (x !== x) return NaN; // NaN
    return x > 0 ? 0.5 : -0.5; // ±Infinity
  }
  const sign = x < 0 ? -1 : 1;
  x = Math.abs(x);

  if (x < 1.6) {
    const x2 = x * x;
    const t = x2 * x2; // x⁴
    return (sign * x * x2 * polevl(t, SN)) / polevl(t, SD);
  }

  if (x < FRESNEL_ASYMPTOTIC_CUTOFF) {
    const x2 = x * x;
    const t = Math.PI * x2; // πx²
    const u = 1 / (t * t); // 1/(π²x⁴)
    const f = 1 - (u * polevl(u, FN)) / polevl(u, FD);
    const g = ((1 / t) * polevl(u, GN)) / polevl(u, GD);
    const z = fresnelPhase(x); // πx²/2 mod 2π, exactly reduced
    const c = Math.cos(z);
    const s = Math.sin(z);
    return sign * (0.5 - (f * c + g * s) / (Math.PI * x));
  }

  // Beyond the cutoff the oscillation is below half an ulp of 1/2.
  return sign * 0.5;
}

/**
 * Fresnel cosine integral: C(x) = ∫₀ˣ cos(π t²/2) dt
 *
 * C is odd, C(∞) → 1/2.
 */
export function fresnelC(x: number): number {
  if (!isFinite(x)) {
    if (x !== x) return NaN; // NaN
    return x > 0 ? 0.5 : -0.5; // ±Infinity
  }
  const sign = x < 0 ? -1 : 1;
  x = Math.abs(x);

  if (x < 1.6) {
    const x2 = x * x;
    const t = x2 * x2; // x⁴
    return (sign * x * polevl(t, CN)) / polevl(t, CD);
  }

  if (x < FRESNEL_ASYMPTOTIC_CUTOFF) {
    const x2 = x * x;
    const t = Math.PI * x2; // πx²
    const u = 1 / (t * t); // 1/(π²x⁴)
    const f = 1 - (u * polevl(u, FN)) / polevl(u, FD);
    const g = ((1 / t) * polevl(u, GN)) / polevl(u, GD);
    const z = fresnelPhase(x); // πx²/2 mod 2π, exactly reduced
    const c = Math.cos(z);
    const s = Math.sin(z);
    return sign * (0.5 + (f * s - g * c) / (Math.PI * x));
  }

  // Beyond the cutoff the oscillation is below half an ulp of 1/2.
  return sign * 0.5;
}

/** Unnormalized cardinal sine: sinc(x) = sin(x)/x, sinc(0) = 1. */
export function sinc(x: number): number {
  return x === 0 ? 1 : Math.sin(x) / x;
}

//
// ---------------- Bignum kernels (REVIEW.md B23) ----------------
//
// Precision policy: like the other bignum kernels in this file (bigGammaln,
// bigDigamma, ...), convergence tolerances use the precision `prec` plus
// ~10 guard digits. Unlike those kernels, the series below can suffer
// subtractive cancellation (1 − erf for erfc, the alternating Fresnel
// Taylor series), so the working precision itself is temporarily raised by
// the cancellation budget and the result is rounded back to the caller's
// precision.
//
// BigDecimal exp/ln regimes (REVIEW.md D6): the kernels below only call
// `exp` with arguments of magnitude ≲ 2.3·(precision + guard) (from the
// e^{−x²} factors — the series/asymptotic switchovers naturally bound the
// argument), well inside the verified range. `sin`/`cos` argument reduction
// uses the engine's 1100-digit π, so the Fresnel phase πx²/2 is reduced
// accurately for |x²| up to ~10^(1000−precision).
//

const LOG10E = Math.LOG10E; // log10(e) ≈ 0.4343

/**
 * Run `fn` at the precision `prec` raised by `extra` digits (its argument).
 */
function withExtraPrecision(
  prec: number,
  extra: number,
  fn: (prec: number) => BigNum
): BigNum {
  return fn(prec + Math.max(0, Math.ceil(extra)));
}

/**
 * Maclaurin series for erf (DLMF 7.6.2):
 *    erf(x) = (2/√π) e^{−x²} Σ_{n≥0} (2x²)ⁿ x / (1·3·5···(2n+1))
 * All terms are positive, so there is no subtractive cancellation: the
 * relative error tracks the working precision. Must be called with x > 0.
 *
 * `tolDigits` is the relative truncation tolerance (10^−tolDigits).
 */
function bigErfSeries(x: BigNum, tolDigits: number, prec: number): BigNum {
  const x2 = x.mul(x);
  const twoX2 = x2.mul(2);
  let term = x;
  let sum = x;
  const tol = new BigDecimal(10).pow(-tolDigits, prec);
  // Terms decay once 2n+1 > 2x²; generous cap (the loop breaks on tol)
  const maxTerms = 1000 + 10 * Math.ceil(x2.toNumber()) + 10 * tolDigits;
  for (let n = 1; n <= maxTerms; n++) {
    term = term.mul(twoX2).div(2 * n + 1, prec);
    sum = sum.add(term, prec);
    if (term.lt(sum.mul(tol))) break;
  }
  return sum
    .mul(2)
    .mul(x2.neg().exp(prec))
    .div(BigDecimal.pi(prec).sqrt(prec), prec);
}

/**
 * Asymptotic series for erfc (DLMF 7.12.1):
 *    erfc(x) = e^{−x²}/(x√π) · Σ_{m≥0} (−1)^m (2m−1)!! / (2x²)^m
 * The minimum term is ~e^{−x²} relative, so the series can deliver about
 * x²·log10(e) digits — callers must only use it when that exceeds the
 * requested tolerance. Must be called with x > 0.
 */
function bigErfcAsymptotic(x: BigNum, tolDigits: number, prec: number): BigNum {
  const twoX2 = x.mul(x).mul(2);
  let term: BigNum = BigDecimal.ONE;
  let sum: BigNum = BigDecimal.ONE;
  let prev = term.abs();
  const tol = new BigDecimal(10).pow(-tolDigits, prec);
  for (let m = 1; m <= 100000; m++) {
    term = term
      .mul(2 * m - 1)
      .div(twoX2, prec)
      .neg();
    const tAbs = term.abs();
    // Divergence guard: stop at the smallest term of the asymptotic series
    if (tAbs.gt(prev)) break;
    prev = tAbs;
    sum = sum.add(term, prec);
    if (tAbs.lt(tol)) break;
  }
  return x
    .mul(x)
    .neg()
    .exp(prec)
    .div(x.mul(BigDecimal.pi(prec).sqrt(prec)), prec)
    .mul(sum);
}

/**
 * Bignum error function. Precision scales with `prec`.
 *
 * - |x| ≤ √((p+10)·ln 10): Maclaurin series (DLMF 7.6.2), no cancellation.
 * - beyond: erf(x) rounds to ±1 at the working precision
 *   (erfc(x) < e^{−x²} ≤ 10^{−(p+10)}).
 */
export function bigErf(ce: ComputeEngine, x: BigNum, prec: number): BigNum {
  if (x.isNaN()) return BigDecimal.NAN;
  if (!x.isFinite())
    return x.isNegative() ? BigDecimal.NEGATIVE_ONE : BigDecimal.ONE;
  if (x.isZero()) return BigDecimal.ZERO;
  if (x.isNegative()) return bigErf(ce, x.neg(), prec).neg();

  const p = prec;
  const guard = 10;

  const xN = x.toNumber();
  if (xN * xN * LOG10E >= p + guard) return BigDecimal.ONE;

  return withExtraPrecision(prec, guard, (prec) =>
    bigErfSeries(x, p + guard, prec)
  ).toPrecision(p);
}

/**
 * Bignum imaginary error function, Maclaurin series. The series has only
 * positive terms (no cancellation), so the relative error tracks the working
 * precision. Precision scales with `prec`. It needs about
 * e·x² terms, so `bigErfi()` uses it only for a moderate x.
 */
function bigErfiSeries(x: BigNum, tolDigits: number, prec: number): BigNum {
  const x2 = x.mul(x);
  let term = x; // n = 0
  let sum = x;
  const tol = new BigDecimal(10).pow(-tolDigits, prec);
  const maxTerms = 1000 + 10 * Math.ceil(x2.toNumber()) + 10 * tolDigits;
  for (let n = 1; n <= maxTerms; n++) {
    // tₙ = tₙ₋₁ · x²·(2n−1) / (n·(2n+1))
    term = term
      .mul(x2)
      .mul(2 * n - 1)
      .div(n * (2 * n + 1), prec);
    sum = sum.add(term, prec);
    if (term.lt(sum.mul(tol))) break;
  }
  return sum.mul(2).div(BigDecimal.pi(prec).sqrt(prec), prec);
}

export function bigErfi(ce: ComputeEngine, x: BigNum, prec: number): BigNum {
  if (x.isNaN()) return BigDecimal.NAN;
  if (!x.isFinite())
    return x.isNegative()
      ? BigDecimal.NEGATIVE_INFINITY
      : BigDecimal.POSITIVE_INFINITY;
  if (x.isZero()) return BigDecimal.ZERO;
  if (x.isNegative()) return bigErfi(ce, x.neg(), prec).neg();

  const p = prec;
  const guard = 10;
  // The asymptotic series is accurate to about e^{−x²} relative, enough once
  // x²·log₁₀(e) ≥ p + guard. The Maclaurin series needs about e·x² terms,
  // too many for a large x (a million for x = 1000).
  const xN = x.toNumber();
  if (xN * xN * LOG10E >= p + guard)
    return withExtraPrecision(prec, guard, (prec) =>
      bigErfiAsymptotic(x, p + guard, prec)
    ).toPrecision(p);
  return withExtraPrecision(prec, guard, (prec) =>
    bigErfiSeries(x, p + guard, prec)
  ).toPrecision(p);
}

/**
 * Asymptotic series of erfi for a large positive x (from DLMF 7.12.1 with
 * erfi(x) = −i·erf(ix)):
 *    erfi(x) ~ e^{x²}/(x√π) · Σ_{m≥0} (1·3·5···(2m−1)) / (2x²)^m
 * The terms are positive and decrease while 2m − 1 < 2x², then grow: the sum
 * stops at the smallest term, about e^{−x²} relative to the sum, or when a
 * term is below 10^−tolDigits of it.
 *
 * Past the exponent range of a big decimal (x² larger than about 2·10¹⁶),
 * e^{x²} is infinite and so is the result.
 */
function bigErfiAsymptotic(x: BigNum, tolDigits: number, prec: number): BigNum {
  const x2 = x.mul(x);
  // Checked first: for a very large x the terms are so small that adding
  // one to the sum would build a number with billions of digits.
  const scale = x2.exp(prec);
  if (!scale.isFinite()) return scale;
  const twoX2 = x2.mul(2);
  let term: BigNum = BigDecimal.ONE;
  let sum: BigNum = BigDecimal.ONE;
  const tol = new BigDecimal(10).pow(-tolDigits, prec);
  for (let m = 1; m <= 100000; m++) {
    const next = term.mul(2 * m - 1).div(twoX2, prec);
    if (next.gt(term) || next.lt(tol)) break;
    term = next;
    sum = sum.add(term, prec);
  }
  return scale.div(x.mul(BigDecimal.pi(prec).sqrt(prec)), prec).mul(sum);
}

const EULER_GAMMA = 0.5772156649015328606; // Euler–Mascheroni constant γ

/**
 * Bignum complementary error function.
 * Precision scales with `prec`.
 *
 * - x² log10(e) ≤ p+10: computed as 1 − erf(x) with the working precision
 *   raised by the x²·log10(e) digits lost to cancellation.
 * - beyond: the asymptotic series (DLMF 7.12.1), which by construction of
 *   the switchover delivers ≥ p+10 digits there.
 */
export function bigErfc(ce: ComputeEngine, x: BigNum, prec: number): BigNum {
  if (x.isNaN()) return BigDecimal.NAN;
  if (!x.isFinite()) return x.isNegative() ? BigDecimal.TWO : BigDecimal.ZERO;
  if (x.isZero()) return BigDecimal.ONE;
  if (x.isNegative())
    return BigDecimal.TWO.sub(bigErfc(ce, x.neg(), prec), prec);

  const p = prec;
  const guard = 10;

  const xN = x.toNumber();
  const cancellation = xN * xN * LOG10E; // digits lost in 1 − erf(x)

  if (cancellation <= p + guard) {
    return withExtraPrecision(prec, cancellation + guard, (prec) =>
      BigDecimal.ONE.sub(
        bigErfSeries(x, p + Math.ceil(cancellation) + guard, prec),
        prec
      )
    ).toPrecision(p);
  }

  return withExtraPrecision(prec, guard, (prec) =>
    bigErfcAsymptotic(x, p + guard, prec)
  ).toPrecision(p);
}

/**
 * Bignum inverse error function: y such that erf(y) = x, for x ∈ [−1, 1].
 * Precision scales with `prec`.
 *
 * Newton iteration on `bigErf`:
 *    y ← y − (erf(y) − x)·(√π/2)·e^{y²}
 * seeded from the machine-precision Winitzki estimate (~3 digits; each
 * iteration doubles the digits). Note that erfInv is intrinsically
 * ill-conditioned as |x| → 1 (|dy/dx| = (√π/2)e^{y²}): the result is the
 * best possible for the given input, but tiny perturbations of x near ±1
 * produce large changes in y.
 */
export function bigErfInv(ce: ComputeEngine, x: BigNum, prec: number): BigNum {
  if (x.isNaN()) return BigDecimal.NAN;
  if (x.abs().gt(BigDecimal.ONE)) return BigDecimal.NAN;
  if (x.isZero()) return BigDecimal.ZERO;
  if (x.eq(BigDecimal.ONE)) return new BigDecimal(Infinity);
  if (x.eq(BigDecimal.NEGATIVE_ONE)) return new BigDecimal(-Infinity);
  if (x.isNegative()) return bigErfInv(ce, x.neg(), prec).neg();

  const p = prec;
  const guard = 15;

  return withExtraPrecision(prec, guard, (prec) => {
    // Seed: machine Winitzki estimate; if 1−x² underflows in double
    // (x within ~1e−17 of 1), use the leading asymptotic √(−ln(1−x²))
    let y: BigNum;
    const xN = x.toNumber();
    if (1 - xN * xN > 0) y = new BigDecimal(erfInvApprox(xN));
    else y = BigDecimal.ONE.sub(x.mul(x), prec).ln(prec).neg().sqrt(prec);

    const halfSqrtPi = BigDecimal.pi(prec).sqrt(prec).div(2, prec);
    const tol = new BigDecimal(10).pow(-(p + 5), prec);
    for (let i = 0; i < 100; i++) {
      const delta = bigErf(ce, y, prec)
        .sub(x, prec)
        .mul(halfSqrtPi)
        .mul(y.mul(y).exp(prec));
      y = y.sub(delta, prec);
      if (delta.abs().lt(y.abs().mul(tol))) break;
    }
    return y;
  }).toPrecision(p);
}

/**
 * Bignum unnormalized cardinal sine: sinc(x) = sin(x)/x, sinc(0) = 1.
 * Precision scales with `prec` (sin uses the engine's
 * 1100-digit π for argument reduction).
 */
export function bigSinc(x: BigNum, prec: number): BigNum {
  if (x.isNaN()) return BigDecimal.NAN;
  if (!x.isFinite()) return BigDecimal.ZERO; // lim sinc(±∞) = 0
  if (x.isZero()) return BigDecimal.ONE;
  return x.sin(prec).div(x, prec);
}

/**
 * Taylor series for the Fresnel integrals:
 *    S(x) = Σ (−1)ⁿ (π/2)^{2n+1} x^{4n+3} / ((2n+1)!·(4n+3))
 *    C(x) = Σ (−1)ⁿ (π/2)^{2n}   x^{4n+1} / ((2n)!·(4n+1))
 * Alternating with largest term ~e^{πx²/2}: the caller must raise the
 * working precision by the (πx²/2)·log10(e) digits lost to cancellation.
 * Must be called with x > 0. `tolDigits` is an absolute tolerance.
 */
function bigFresnelTaylor(
  x: BigNum,
  kind: 's' | 'c',
  tolDigits: number,
  prec: number
): BigNum {
  const h = BigDecimal.pi(prec).div(2, prec);
  const h2 = h.mul(h);
  const x4 = x.mul(x).mul(x).mul(x);
  const h2x4 = h2.mul(x4);

  // c_n = (π/2)^{2n+1} x^{4n+3}/(2n+1)!  (S)  or  (π/2)^{2n} x^{4n+1}/(2n)!  (C)
  let c: BigNum;
  let sum: BigNum;
  if (kind === 's') {
    c = h.mul(x).mul(x).mul(x);
    sum = c.div(3, prec);
  } else {
    c = x;
    sum = x;
  }

  const tol = new BigDecimal(10).pow(-tolDigits, prec);
  const uN = (Math.PI / 2) * x.toNumber() ** 2;
  // Terms decay once 2n > πx²/2; generous cap (the loop breaks on tol)
  const maxTerms = 100 + 2 * Math.ceil(uN) + 2 * tolDigits;
  for (let n = 1; n <= maxTerms; n++) {
    const d = kind === 's' ? 2 * n * (2 * n + 1) : (2 * n - 1) * (2 * n);
    c = c.mul(h2x4).div(d, prec).neg();
    const t = c.div(kind === 's' ? 4 * n + 3 : 4 * n + 1, prec);
    sum = sum.add(t, prec);
    if (t.abs().lt(tol)) break;
  }
  return sum;
}

/**
 * Asymptotic expansion for the Fresnel integrals (DLMF 7.5.3–4, 7.12.2–3),
 * with u = πx²/2:
 *    f(x) ~ (1/πx) Σ (−1)^m (1/2)_{2m}   / u^{2m}
 *    g(x) ~ (1/πx) Σ (−1)^m (1/2)_{2m+1} / u^{2m+1}
 *    S(x) = 1/2 − f·cos u − g·sin u,   C(x) = 1/2 + f·sin u − g·cos u
 * Minimum term ~e^{−u} relative, so usable only when u·log10(e) exceeds
 * the requested digits (guaranteed by the switchover in bigFresnel).
 * Must be called with x > 0.
 */
function bigFresnelAsymptotic(
  x: BigNum,
  kind: 's' | 'c',
  tolDigits: number,
  prec: number
): BigNum {
  const pi = BigDecimal.pi(prec);
  const u = pi.mul(x).mul(x).div(2, prec);
  const fourU2 = u.mul(u).mul(4);
  const piX = pi.mul(x);

  // Pochhammer ratios: (1/2)_{2m}/(1/2)_{2m−2} = (4m−3)(4m−1)/4
  //                    (1/2)_{2m+1}/(1/2)_{2m−1} = (4m−1)(4m+1)/4
  let fTerm: BigNum = BigDecimal.ONE;
  let gTerm: BigNum = BigDecimal.HALF.div(u, prec);
  let fSum = fTerm;
  let gSum = gTerm;
  let prev = fTerm.abs();
  const tol = new BigDecimal(10).pow(-tolDigits, prec);
  for (let m = 1; m <= 100000; m++) {
    fTerm = fTerm
      .mul((4 * m - 3) * (4 * m - 1))
      .div(fourU2, prec)
      .neg();
    gTerm = gTerm
      .mul((4 * m - 1) * (4 * m + 1))
      .div(fourU2, prec)
      .neg();
    const fAbs = fTerm.abs();
    // Divergence guard: stop at the smallest term of the asymptotic series
    if (fAbs.gt(prev)) break;
    prev = fAbs;
    fSum = fSum.add(fTerm, prec);
    gSum = gSum.add(gTerm, prec);
    if (fAbs.lt(tol) && gTerm.abs().lt(tol)) break;
  }
  const f = fSum.div(piX, prec);
  const g = gSum.div(piX, prec);
  const sinU = u.sin(prec);
  const cosU = u.cos(prec);

  if (kind === 's')
    return BigDecimal.HALF.sub(f.mul(cosU), prec).sub(g.mul(sinU), prec);
  return BigDecimal.HALF.add(f.mul(sinU), prec).sub(g.mul(cosU), prec);
}

/**
 * log10|x| for any non-zero finite BigDecimal, read off its own representation
 * (`|x| = |significand|·10^exponent`, so log10|x| = exponent + log10|significand|).
 * Going through `toNumber()` instead saturates to +Infinity for every finite
 * value past the double range (|x| ≳ 1.8e308), which would make magnitude tests
 * on such arguments answer "infinitely large" regardless of the actual value.
 * Must be called with a finite, non-zero x.
 */
function bigLog10Abs(x: BigNum): number {
  const sig = x.significand < 0n ? -x.significand : x.significand;
  const digits = sig.toString().length;
  // Keep the leading 15 digits (a double carries ~15.95 of them): the bigint
  // division by 10^(digits−15) is exact and its quotient converts without
  // overflowing, so log10|significand| = shift + log10(leading digits).
  const shift = Math.max(0, digits - 15);
  const lead = Number(shift > 0 ? sig / 10n ** BigInt(shift) : sig);
  return x.exponent + shift + Math.log10(lead);
}

function bigFresnel(x: BigNum, kind: 's' | 'c', prec: number): BigNum {
  if (x.isNaN()) return BigDecimal.NAN;
  if (!x.isFinite())
    return x.isNegative() ? BigDecimal.HALF.neg() : BigDecimal.HALF;
  if (x.isZero()) return BigDecimal.ZERO;
  if (x.isNegative()) return bigFresnel(x.neg(), kind, prec).neg(); // odd

  const p = prec;
  const guard = 10;

  const xN = x.toNumber();
  const uN = (Math.PI / 2) * xN * xN; // phase πx²/2
  const cancellation = uN * LOG10E; // digits lost in the Taylor series
  // Magnitude of x on a log10 scale. Derived from the BigDecimal's own
  // (significand, exponent) pair rather than `toNumber()`, which saturates at
  // +Infinity for a finite x past the double range: that made the 1/2 shortcut
  // below fire at every working precision for such an argument (discarding a
  // correction that IS representable at high precision — at 500 digits
  // S(10^400) − 1/2 ≈ −1/(π·10^400)) and left the `log10U` derivation that
  // follows unreachable for them.
  const log10X = bigLog10Abs(x);

  if (cancellation <= p + 2 * guard) {
    return withExtraPrecision(prec, cancellation + guard, (prec) =>
      bigFresnelTaylor(x, kind, p + guard, prec)
    ).toPrecision(p);
  }

  // Both S(x) and C(x) approach 1/2 with an oscillating correction that is
  // O(1/(πx)). Once that correction sits below the working tolerance
  // 10^−(p+guard) the answer IS 1/2 in every digit we carry, so return it
  // without running the series. (x is positive here: the negative branch
  // above recursed on |x| and negated the result.)
  if (log10X > p + guard) return BigDecimal.HALF;

  // Asymptotic regime: truncation error ~e^{−u} < 10^{−(p+20)} here.
  // Extra digits also cover the absolute phase accuracy of sin/cos(πx²/2).
  // log10(πx²/2) is derived from log10(x) when the phase itself overflows
  // the double: `Math.log10(Infinity)` made `extra` — and hence the
  // precision that `withExtraPrecision` passes — Infinity, which sent the
  // Chudnovsky π binary splitting into unbounded recursion ("Maximum call stack size exceeded"). The 1/2 shortcut above
  // does not cover this on its own: at a working precision above ~150 digits
  // an x whose phase overflows still needs the series.
  const log10U = Number.isFinite(uN)
    ? Math.log10(uN)
    : 2 * log10X + Math.log10(Math.PI / 2);
  const extra = guard + Math.ceil(Math.max(0, log10U));
  return withExtraPrecision(prec, extra, (prec) =>
    bigFresnelAsymptotic(x, kind, p + guard, prec)
  ).toPrecision(p);
}

/**
 * Bignum Fresnel sine integral S(x). Precision scales with
 * `prec`: Taylor series for πx²/2·log10(e) ≤ p+20 (with
 * raised working precision to absorb the alternating-series cancellation),
 * asymptotic expansion beyond (where it delivers ≥ p+10 digits).
 */
export function bigFresnelS(x: BigNum, prec: number): BigNum {
  return bigFresnel(x, 's', prec);
}

/**
 * Bignum Fresnel cosine integral C(x). Same switchover as `bigFresnelS`.
 */
export function bigFresnelC(x: BigNum, prec: number): BigNum {
  return bigFresnel(x, 'c', prec);
}

//
// ---------------- Arithmetic-geometric mean ----------------
//

/**
 * Arithmetic-geometric mean of two non-negative reals.
 * Quadratic convergence: ~6 iterations at machine precision.
 */
export function agm(a: number, b: number): number {
  if (Number.isNaN(a) || Number.isNaN(b)) return NaN;
  if (a < 0 || b < 0) return NaN;
  if (a === 0 || b === 0) return 0;
  if (!isFinite(a) || !isFinite(b)) return Infinity;
  for (let i = 0; i < 64 && Math.abs(a - b) > 1e-17 * Math.abs(a); i++) {
    const an = 0.5 * (a + b);
    b = Math.sqrt(a * b);
    a = an;
  }
  return 0.5 * (a + b);
}

/**
 * Bignum arithmetic-geometric mean of two non-negative reals, at the
 * precision `prec` (callers should raise it for guard digits).
 */
export function bigAgm(a: BigNum, b: BigNum, prec: number): BigNum {
  if (a.isNaN() || b.isNaN() || a.isNegative() || b.isNegative())
    return BigDecimal.NAN;
  if (a.isZero() || b.isZero()) return BigDecimal.ZERO;
  const tol = new BigDecimal(10).pow(-(prec - 2), prec);
  for (let i = 0; i < 200 && a.sub(b, prec).abs().gt(tol.mul(a.abs())); i++) {
    const an = a.add(b, prec).div(BigDecimal.TWO, prec);
    b = a.mul(b).sqrt(prec);
    a = an;
  }
  return a.add(b, prec).div(BigDecimal.TWO, prec);
}

//
// ---------------- Complete elliptic integrals (parameter m = k²) ----------------
//
// Convention: K(m) = ∫₀^{π/2} dθ/√(1 − m·sin²θ) (Legendre/Fungrim parameter
// convention, m = k², matching `EllipticK(m)` in the Fungrim corpus).
//

/**
 * Complete elliptic integral of the first kind K(m), parameter convention.
 * Valid for m ≤ 1 (K(1) = ∞; for m > 1 the value is complex — handled by
 * the complex kernel).
 */
export function ellipticK(m: number): number {
  if (Number.isNaN(m)) return NaN;
  if (m === 1) return Infinity;
  if (m > 1) return NaN; // complex value: route to the complex kernel
  // K(m) = π / (2·agm(1, √(1−m)))  [Fungrim e15f43]
  return Math.PI / (2 * agm(1, Math.sqrt(1 - m)));
}

/**
 * Complete elliptic integral of the second kind E(m), parameter convention.
 * Valid for m ≤ 1 (for m > 1 the value is complex — handled by the complex
 * kernel). Uses the AGM with the cₙ-sum (Abramowitz & Stegun 17.6.3/17.6.4):
 * E = K·(1 − Σₙ 2^{n−1}·cₙ²) with c₀² = m, cₙ = (aₙ₋₁ − bₙ₋₁)/2.
 */
export function ellipticE(m: number): number {
  if (Number.isNaN(m)) return NaN;
  if (m === 1) return 1;
  if (m > 1) return NaN; // complex value: route to the complex kernel
  let a = 1;
  let b = Math.sqrt(1 - m);
  let sum = 0.5 * m; // 2^{−1}·c₀²
  let pow2 = 0.5;
  for (let i = 0; i < 64 && Math.abs(a - b) > 1e-17 * a; i++) {
    const c = 0.5 * (a - b);
    const an = 0.5 * (a + b);
    b = Math.sqrt(a * b);
    a = an;
    pow2 *= 2;
    sum += pow2 * c * c;
  }
  const K = Math.PI / (2 * a);
  return K * (1 - sum);
}

/** Bignum K(m) for m < 1 (parameter convention). */
export function bigEllipticK(
  ce: ComputeEngine,
  m: BigNum,
  prec: number
): BigNum {
  if (m.isNaN() || m.gte(BigDecimal.ONE)) return BigDecimal.NAN;
  const p = prec;
  const guard = 10;
  return withExtraPrecision(prec, guard, (prec) =>
    BigDecimal.pi(prec).div(
      BigDecimal.TWO.mul(
        bigAgm(BigDecimal.ONE, BigDecimal.ONE.sub(m, prec).sqrt(prec), prec)
      ),
      prec
    )
  ).toPrecision(p);
}

/** Bignum E(m) for m < 1 (parameter convention). */
export function bigEllipticE(
  ce: ComputeEngine,
  m: BigNum,
  prec: number
): BigNum {
  if (m.isNaN() || m.gt(BigDecimal.ONE)) return BigDecimal.NAN;
  if (m.eq(BigDecimal.ONE)) return BigDecimal.ONE;
  const p = prec;
  const guard = 10;
  return withExtraPrecision(prec, guard, (prec) => {
    const tol = new BigDecimal(10).pow(-(prec - 2), prec);
    let a = BigDecimal.ONE;
    let b = BigDecimal.ONE.sub(m, prec).sqrt(prec);
    let sum = m.div(BigDecimal.TWO, prec); // 2^{−1}·c₀²
    let pow2 = BigDecimal.HALF;
    for (let i = 0; i < 200 && a.sub(b, prec).abs().gt(tol.mul(a)); i++) {
      const c = a.sub(b, prec).div(BigDecimal.TWO, prec);
      const an = a.add(b, prec).div(BigDecimal.TWO, prec);
      b = a.mul(b).sqrt(prec);
      a = an;
      pow2 = pow2.mul(BigDecimal.TWO);
      sum = sum.add(pow2.mul(c).mul(c), prec);
    }
    const K = BigDecimal.pi(prec).div(BigDecimal.TWO.mul(a), prec);
    return K.mul(BigDecimal.ONE.sub(sum, prec));
  }).toPrecision(p);
}

//
// ---------------- Carlson symmetric elliptic integrals (machine real) ----------------
//
// Duplication-theorem algorithms (Carlson 1995; same series tails as
// mpmath's elliprf/elliprc/elliprj). Real domains:
//   RF(x,y,z): x,y,z ≥ 0, at most one zero
//   RC(x,y):   x ≥ 0; y < 0 returns the Cauchy principal value
//   RJ(x,y,z,p): x,y,z ≥ 0, at most one zero; p ≠ 0 (p < 0 returns the
//                Cauchy principal value via DLMF 19.20.14)
//   RD(x,y,z) = RJ(x,y,z,z)
// Outside these domains the kernels return NaN so `applyN` cascades to the
// complex implementations.
//

// Relative error target for the duplication loops. The series tail is
// O(r): pushing well below double epsilon makes the truncation error
// negligible against roundoff (each factor-of-10⁶ here costs one extra
// duplication step).
const CARLSON_TOL = 1e-24;

/** Carlson R_C(x, y) = R_F(x, y, y), machine real, PV for y < 0. */
export function carlsonRC(x: number, y: number): number {
  if (Number.isNaN(x) || Number.isNaN(y) || x < 0) return NaN;
  if (y === 0) return Infinity;
  if (x === 0) return Math.PI / (2 * Math.sqrt(y));
  // Cauchy principal value for y < 0 (DLMF 19.2.20)
  if (y < 0) return Math.sqrt(x / (x - y)) * carlsonRC(x - y, -y);
  if (x === y) return 1 / Math.sqrt(x);
  // Near-degenerate y ≈ x: the acos/acosh forms below lose half the
  // digits (the inverse functions are evaluated at arguments → 1, where
  // they are infinitely steep; mpmath compensates with extra working
  // precision). Use RC(x, x(1+e)) = x^{−1/2}·Σₖ (−e)ᵏ/(2k+1) instead —
  // this path is hot in R_J, whose duplication sum evaluates RC(1, 1+em)
  // with em → 0.
  const e = (y - x) / x;
  if (Math.abs(e) < 0.01) {
    let sum = 0;
    let term = 1;
    for (let k = 0; k < 10; k++) {
      sum += term / (2 * k + 1);
      term *= -e;
    }
    return sum / Math.sqrt(x);
  }
  const a = Math.sqrt(x / y);
  return x < y
    ? Math.acos(a) / Math.sqrt(y - x)
    : Math.acosh(a) / Math.sqrt(x - y);
}

/** Carlson R_F(x, y, z), machine real. */
export function carlsonRF(x: number, y: number, z: number): number {
  if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z)) return NaN;
  if (x < 0 || y < 0 || z < 0) return NaN;
  if ((x === 0 ? 1 : 0) + (y === 0 ? 1 : 0) + (z === 0 ? 1 : 0) > 1)
    return Infinity;
  // Degenerate cases reduce to R_C
  if (y === z) return carlsonRC(x, y);
  if (x === z) return carlsonRC(y, x);
  if (x === y) return carlsonRC(z, x);

  const A0 = (x + y + z) / 3;
  const Q =
    Math.pow(3 * CARLSON_TOL, -1 / 6) *
    Math.max(Math.abs(A0 - x), Math.abs(A0 - y), Math.abs(A0 - z));
  // The correction terms use the ORIGINAL x,y,z — iterate on copies
  let [xm, ym, zm] = [x, y, z];
  let A = A0;
  let pow4 = 1;
  for (let i = 0; i < 64 && pow4 * Q >= Math.abs(A); i++) {
    const sx = Math.sqrt(xm);
    const sy = Math.sqrt(ym);
    const sz = Math.sqrt(zm);
    const lm = sx * sy + sx * sz + sy * sz;
    A = (A + lm) / 4;
    xm = (xm + lm) / 4;
    ym = (ym + lm) / 4;
    zm = (zm + lm) / 4;
    pow4 /= 4;
  }
  // Series correction terms: X = (A0 − x)·4^{−m}/Aₘ (mpmath RF_calc)
  const t = pow4 / A;
  const Xc = (A0 - x) * t;
  const Yc = (A0 - y) * t;
  const Zc = -Xc - Yc;
  const E2 = Xc * Yc - Zc * Zc;
  const E3 = Xc * Yc * Zc;
  return (
    (Math.pow(A, -0.5) *
      (9240 - 924 * E2 + 385 * E2 * E2 + 660 * E3 - 630 * E2 * E3)) /
    9240
  );
}

/**
 * Carlson R_J(x, y, z, p), machine real. For p < 0 returns the Cauchy
 * principal value (DLMF 19.20.14, as in Boost's ellint_rj).
 */
export function carlsonRJ(x: number, y: number, z: number, p: number): number {
  if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z) || Number.isNaN(p))
    return NaN;
  if (x < 0 || y < 0 || z < 0) return NaN;
  if (p === 0) return Infinity;
  if ((x === 0 ? 1 : 0) + (y === 0 ? 1 : 0) + (z === 0 ? 1 : 0) > 1)
    return Infinity;

  if (p < 0) {
    // Cauchy principal value, DLMF 19.20.14. Requires x ≤ y ≤ z.
    const [a, b, c] = [x, y, z].sort((u, v) => u - v);
    const q = -p;
    const pn = (c * (a + b + q) - a * b) / (c + q);
    let v = (pn - c) * carlsonRJ(a, b, c, pn);
    v -= 3 * carlsonRF(a, b, c);
    v +=
      3 *
      Math.sqrt((a * b * c) / (a * b + pn * q)) *
      carlsonRC(a * b + pn * q, pn * q);
    return v / (c + q);
  }

  const A0 = (x + y + z + 2 * p) / 5;
  const delta = (p - x) * (p - y) * (p - z);
  const Q =
    Math.pow(0.25 * CARLSON_TOL, -1 / 6) *
    Math.max(
      Math.abs(A0 - x),
      Math.abs(A0 - y),
      Math.abs(A0 - z),
      Math.abs(A0 - p)
    );
  // The correction terms use the ORIGINAL x,y,z — iterate on copies
  let [xm, ym, zm, pm] = [x, y, z, p];
  let A = A0;
  let pow4 = 1;
  let S = 0;
  for (let i = 0; i < 64; i++) {
    const sx = Math.sqrt(xm);
    const sy = Math.sqrt(ym);
    const sz = Math.sqrt(zm);
    const sp = Math.sqrt(pm);
    const lm = sx * sy + sx * sz + sy * sz;
    const A1 = (A + lm) / 4;
    xm = (xm + lm) / 4;
    ym = (ym + lm) / 4;
    zm = (zm + lm) / 4;
    pm = (pm + lm) / 4;
    const dm = (sp + sx) * (sp + sy) * (sp + sz);
    const em = (delta * pow4 * pow4 * pow4) / (dm * dm);
    if (pow4 * Q < Math.abs(A)) break;
    S += (carlsonRC(1, 1 + em) * pow4) / dm;
    pow4 /= 4;
    A = A1;
  }
  const t = pow4 / A;
  const X = (A0 - x) * t;
  const Y = (A0 - y) * t;
  const Z = (A0 - z) * t;
  const P = (-X - Y - Z) / 2;
  const E2 = X * Y + X * Z + Y * Z - 3 * P * P;
  const E3 = X * Y * Z + 2 * E2 * P + 4 * P * P * P;
  const E4 = (2 * X * Y * Z + E2 * P + 3 * P * P * P) * P;
  const E5 = X * Y * Z * P * P;
  const series =
    (24024 -
      5148 * E2 +
      2457 * E2 * E2 +
      4004 * E3 -
      4158 * E2 * E3 -
      3276 * E4 +
      2772 * E5) /
    24024;
  return pow4 * Math.pow(A, -1.5) * series + 6 * S;
}

/** Carlson R_D(x, y, z) = R_J(x, y, z, z), machine real. */
export function carlsonRD(x: number, y: number, z: number): number {
  return carlsonRJ(x, y, z, z);
}

//
// ---------------- Incomplete elliptic integrals (machine real) ----------------
//
// Legendre forms in the Mathematica/parameter convention (second argument
// is the PARAMETER m = k²):
//   F(φ|m) = ∫₀^φ dθ/√(1 − m sin²θ)
//   E(φ|m) = ∫₀^φ √(1 − m sin²θ) dθ
//   Π(n; φ|m) = ∫₀^φ dθ/((1 − n sin²θ)·√(1 − m sin²θ))
// computed through the Carlson forms (DLMF 19.25.5, 19.25.9, 19.25.14),
// with the quasi-periodic extension for |φ| > π/2. When 1 − m sin²φ < 0
// the value is complex: return NaN so `applyN` cascades to the complex
// kernel.
//

/** Incomplete elliptic integral of the first kind F(φ|m). */
export function ellipticF(phi: number, m: number): number {
  if (Number.isNaN(phi) || Number.isNaN(m)) return NaN;
  // F(φ|0) = φ for every φ, ±∞ included (DLMF 19.6.1)
  if (m === 0) return phi;
  if (Math.abs(phi) > Math.PI / 2) {
    // F(φ + kπ|m) = F(φ|m) + 2k·K(m)
    const k = Math.round(phi / Math.PI);
    const K = ellipticK(m);
    if (!Number.isFinite(K)) return NaN;
    return 2 * k * K + ellipticF(phi - k * Math.PI, m);
  }
  const s = Math.sin(phi);
  const c = Math.cos(phi);
  // For m ≤ 1, 1 − m·sin²φ is written cos²φ + (1 − m)·sin²φ, a sum of
  // two non-negative terms: near φ = ±π/2, sin φ rounds to 1 and
  // 1 − m·sin²φ loses every digit (F(φ|1) was off by ln 2). For m > 1 both
  // forms cancel near the branch point, and the direct one gives 0 there.
  const y = m <= 1 ? c * c + (1 - m) * s * s : 1 - m * s * s;
  if (y < 0) return NaN; // complex value
  return s * carlsonRF(c * c, y, 1);
}

/** Incomplete elliptic integral of the second kind E(φ|m). */
export function ellipticEIncomplete(phi: number, m: number): number {
  if (Number.isNaN(phi) || Number.isNaN(m)) return NaN;
  // E(φ|0) = φ for every φ, ±∞ included (DLMF 19.6.1)
  if (m === 0) return phi;
  if (Math.abs(phi) > Math.PI / 2) {
    // E(φ + kπ|m) = E(φ|m) + 2k·E(m)
    const k = Math.round(phi / Math.PI);
    const E = ellipticE(m);
    if (!Number.isFinite(E)) return NaN;
    return 2 * k * E + ellipticEIncomplete(phi - k * Math.PI, m);
  }
  const s = Math.sin(phi);
  const y = 1 - m * s * s;
  if (y < 0) return NaN; // complex value
  const c = Math.cos(phi);
  const s3 = s * s * s;
  return s * carlsonRF(c * c, y, 1) - (m / 3) * s3 * carlsonRD(c * c, y, 1);
}

/** Complete elliptic integral of the third kind Π(n|m). */
export function ellipticPiComplete(n: number, m: number): number {
  if (Number.isNaN(n) || Number.isNaN(m)) return NaN;
  if (n === 1 || m === 1) return Infinity;
  if (m > 1) return NaN; // complex value
  // Π(n|m) = R_F(0, 1−m, 1) + (n/3)·R_J(0, 1−m, 1, 1−n)
  return carlsonRF(0, 1 - m, 1) + (n / 3) * carlsonRJ(0, 1 - m, 1, 1 - n);
}

/** Incomplete elliptic integral of the third kind Π(n; φ|m). */
export function ellipticPiIncomplete(
  n: number,
  phi: number,
  m: number
): number {
  if (Number.isNaN(n) || Number.isNaN(phi) || Number.isNaN(m)) return NaN;
  // Π(0; φ|m) = F(φ|m), ±∞ included (DLMF 19.6.1)
  if (n === 0) return ellipticF(phi, m);
  if (Math.abs(phi) > Math.PI / 2) {
    // Π(n; φ + kπ|m) = Π(n; φ|m) + 2k·Π(n|m)
    const k = Math.round(phi / Math.PI);
    const P = ellipticPiComplete(n, m);
    if (!Number.isFinite(P)) return NaN;
    return 2 * k * P + ellipticPiIncomplete(n, phi - k * Math.PI, m);
  }
  const s = Math.sin(phi);
  const c = Math.cos(phi);
  // The form of 1 − m·sin²φ without cancellation for m ≤ 1 (see ellipticF)
  const y = m <= 1 ? c * c + (1 - m) * s * s : 1 - m * s * s;
  if (y < 0) return NaN; // complex value
  const s3 = s * s * s;
  // 1 − n sin²φ < 0 → R_J returns the Cauchy principal value; = 0 → pole
  const p = 1 - n * s * s;
  if (p === 0) return Infinity;
  return s * carlsonRF(c * c, y, 1) + (n / 3) * s3 * carlsonRJ(c * c, y, 1, p);
}

//
// ---------------- Hypergeometric functions ----------------
//

function isNonPositiveInteger(x: number): boolean {
  return Number.isInteger(x) && x <= 0;
}

/**
 * The Gauss series Σ (a)ₙ(b)ₙ/((c)ₙ n!)·zⁿ and `big`, the magnitude of its
 * largest term. The sum is NaN when the series has not converged within
 * `maxTerms` terms, unless `polynomial` (the last of `maxTerms` terms is
 * then the last term). A small term ends the sum only from the index
 * `gauss2F1SeriesStart` on, since before it the terms can grow again.
 */
function gauss2F1SeriesBig(
  a: number,
  b: number,
  c: number,
  z: number,
  maxTerms = 10_000,
  polynomial = false
): { sum: number; big: number } {
  const start = gauss2F1SeriesStart(a, b, c, z);
  let term = 1;
  let sum = 1;
  let big = 1;
  for (let n = 0; n < maxTerms; n++) {
    const ratio = ((a + n) * (b + n) * z) / ((c + n) * (n + 1));
    term *= ratio;
    // A term of exactly 0 ends a polynomial (a + n or b + n is 0); any
    // other 0 is an underflow, which ends the sum only from `start` on.
    if (term === 0) {
      const ends = a + n === 0 || b + n === 0 || n >= start;
      return { sum: ends ? sum : NaN, big };
    }
    big = Math.max(big, Math.abs(term));
    sum += term;
    // A small term ends the sum only while the terms decrease: just after
    // n = −c the terms can grow again from a very small value.
    if (
      n >= start &&
      Math.abs(ratio) < 1 &&
      Math.abs(term) <= Number.EPSILON * Math.abs(sum)
    )
      return { sum, big };
  }
  return { sum: polynomial ? sum : NaN, big };
}

// The largest ratio of the largest term to the result that the machine
// ₂F₁ kernel accepts. A result with more cancellation is evaluated by
// `hypergeometric2F1Complex` instead, which tries other transformations
// and returns NaN when none is accurate. A series with more cancellation
// than GAUSS_2F1_DD_LOSS is summed in double-double, with relative
// rounding errors of about 1e-32 per term, which this ratio multiplies.
// The ratio is measured with the sum in doubles, whose own error is
// about 1e-16 times the largest term: at a ratio of 1e10 that sum still
// has about 6 correct digits, so the measured ratio is close to the true
// one. For ₂F₁(−10.48, −10.24; 11.27; −1.215) every real form has a ratio
// of at least 5e7; with a bound of 1e6 the relative error of the result
// was 2.1e-13.
const GAUSS_2F1_MAX_LOSS = 1e10;

// The largest ratio of the largest term to the result for which the sum
// in doubles is kept. The rounding errors of the terms are multiplied by
// this ratio: a ratio of 3.7e5 gave a relative error of 3.7e-11. Above
// this ratio the series is summed again in double-double (about 32
// digits), which keeps the error near one unit in the last place up to
// GAUSS_2F1_MAX_LOSS.
const GAUSS_2F1_DD_LOSS = 1e2;

// The largest ratio of a part of the connection formula at 1−z to the
// result (made larger by the errors of its arguments, `connection2F1`)
// that `connectionOrSeries2F1` accepts when the series in z give no value
// (no series ends within its terms, or each one cancels more than
// GAUSS_2F1_MAX_LOSS). GAMMA_2F1_MAX_ERROR is derived from it.
const CONNECTION_2F1_MAX_LOSS = 1e3;

/**
 * The Gauss series Σ (a)ₙ(b)ₙ/((c)ₙ n!)·zⁿ summed in double-double, with
 * parameters given in double-double, rounded to a double. It ends as
 * `gauss2F1SeriesBig` does, with a 16 times smaller relative size of the
 * last term. For z > 0 the size that ends it is the bound of the terms
 * that follow, as said below. NaN when the series has not converged
 * within `maxTerms` terms, unless `polynomial`.
 */
function gauss2F1SeriesDD(
  a: DD,
  b: DD,
  c: DD,
  z: DD,
  maxTerms: number,
  polynomial: boolean
): number {
  const start = gauss2F1SeriesStart(a[0], b[0], c[0], z[0]);
  let term: DD = [1, 0];
  let sum: DD = [1, 0];
  for (let n = 0; n < maxTerms; n++) {
    const an = ddAdd(a, [n, 0]);
    const bn = ddAdd(b, [n, 0]);
    const ratio = ddDiv(
      ddMul(ddMul(an, bn), z),
      ddMulD(ddAdd(c, [n, 0]), n + 1)
    );
    term = ddMul(term, ratio);
    if (term[0] === 0) {
      const ends = an[0] === 0 || bn[0] === 0 || n >= start;
      return ends ? sum[0] + sum[1] : NaN;
    }
    sum = ddAdd(sum, term);
    // For z > 0 the terms after `start` have one sign, and the ratio of
    // two terms tends to z, so the terms that follow add up to at most
    // about |term|·q/(1 − q), with q the larger of the ratio and z. Near
    // z = 1 this is many times |term|: for ₂F₁(10.155, −1.982; 1.149;
    // 0.995), a sum that ended at the first small term had a relative
    // error of 4.9e-14. For z < 0 the terms alternate, and the terms that
    // follow add up to less than |term|.
    const q = Math.max(Math.abs(ratio[0]), z[0]);
    const tail = z[0] > 0 ? q / (1 - q) : 1;
    if (
      n >= start &&
      q < 1 &&
      Math.abs(term[0]) * tail <= (Number.EPSILON / 16) * Math.abs(sum[0])
    )
      return sum[0] + sum[1];
  }
  return polynomial ? sum[0] + sum[1] : NaN;
}

/**
 * The value of a Gauss series from its sum in doubles and its largest
 * term `big`, both from `gauss2F1SeriesBig` on the high parts of
 * `params` (a, b, c and z in double-double). NaN when the sum is NaN or
 * when `big` is more than GAUSS_2F1_MAX_LOSS times the sum. When `big` is
 * more than `ddLoss` times the sum, the series is summed again in
 * double-double, so that the cancellation does not reach the result.
 */
function gauss2F1Value(
  sum: number,
  big: number,
  params: [a: DD, b: DD, c: DD, z: DD],
  maxTerms: number,
  polynomial: boolean,
  ddLoss = GAUSS_2F1_DD_LOSS
): number {
  if (Number.isNaN(sum)) return NaN;
  const scale = sum === 0 ? 1 : Math.abs(sum);
  if (big > GAUSS_2F1_MAX_LOSS * scale) return NaN;
  if (big <= ddLoss * scale) return sum;
  // The sum in double-double ends at a smaller term than the sum in
  // doubles, and for z near 1 the terms decrease slowly, so it gets twice
  // the terms of a series that does not end by itself: ₂F₁ with an
  // integer c − a − b gives `maxTerms` for the sum in doubles only.
  const accurate = gauss2F1SeriesDD(
    ...params,
    polynomial ? maxTerms : 2 * maxTerms,
    polynomial
  );
  if (Number.isFinite(accurate)) return accurate;
  // The sum in double-double did not end within `maxTerms` terms (it ends
  // at a smaller term than the sum in doubles) or overflowed. The sum in
  // doubles is kept only when it cancels little: with a largest term
  // 1e10 times the sum, its relative error can be 1e-6.
  return big <= GAUSS_2F1_DD_LOSS * scale ? sum : NaN;
}

// The smallest positive normal double, 2⁻¹⁰²².
const MIN_NORMAL_DOUBLE = 2.2250738585072014e-308;

/**
 * (1 − z)^p with 1 − z formed exactly as s + e (`twoSum`), so that a large
 * p does not multiply the rounding error of 1 − z: with p = −2⁵⁶ and
 * z = −2⁻⁵⁴, 1 − z rounds to 1, but (1 − z)^p is about e⁻⁴.
 */
function oneMinusZPow(z: number, p: number): number {
  const [s, e] = twoSum(1, -z);
  return Math.pow(s, p) * Math.exp(p * Math.log1p(e / s));
}

// The relative error of a Γ quotient of `gammaQuotient` in its direct
// form: Γ of large arguments has relative errors of up to about 100ε.
const GAMMA_QUOTIENT_ERROR = 100 * Number.EPSILON;

// The largest relative error that the machine ₂F₁ kernel accepts for a
// result from a Γ quotient: the error of a direct quotient multiplied by
// the largest cancellation of the connection formula at 1 − z.
const GAMMA_2F1_MAX_ERROR = CONNECTION_2F1_MAX_LOSS * GAMMA_QUOTIENT_ERROR;

/**
 * The quotient Γ(p)·Γ(q)/(Γ(r)·Γ(t))·base^exponent. `times(x)` multiplies
 * x by it, and `error` is an estimate of its relative error. It gives the
 * factors of the Gauss summation at z = 1 and of the connection formula at
 * 1 − z in `hypergeometric2F1Real`.
 *
 * The quotient is taken directly when each Γ value, each partial product
 * and the quotient are normal doubles (finite and at least 2⁻¹⁰²² in
 * size). Otherwise each factor and the argument are kept as a mantissa
 * and a separate power of 2, so that no partial product overflows or
 * underflows. Then the result is correct when the quotient is out of
 * range of a double but its product with the argument is not. For
 * ₂F₁(−75.504, 20.616; 69.652; 0.5708) the product Γ(145.156)·Γ(49.036)
 * is about 1e311 and overflows: the direct factor was 0, and the value was
 * −1.5e-50 instead of 1.7e-5.
 *
 * A factor that is a normal double is split exactly, so the error is about
 * that of the direct form, GAMMA_QUOTIENT_ERROR. A Γ value or a power that
 * is itself out of range (Γ(x) for x > 171.6) comes from its log. The log
 * has an absolute error of a few units in its last place, so the factor
 * has a relative error of about |ln|·ε, and this error has no upper bound:
 * Γ(1e10) has ln ≈ 2.2e11, and ₂F₁(0.5, 0.5; 1e10; 1) came out as
 * 0.99996 instead of 1.000000000025. `error` adds 4ε·|ln| for each such
 * factor. The measured error was 2ε·|ln| or less (5.2e-13 for
 * ₂F₁(117.59, −138.902; 137.701; 1), where ln Γ(276.603) ≈ 1275). The
 * caller compares `error` with GAMMA_2F1_MAX_ERROR.
 *
 * `times` returns NaN when p, q, r or t is a pole of Γ, as `gamma()`
 * does. `base` must be positive.
 */
function gammaQuotient(
  p: number,
  q: number,
  r: number,
  t: number,
  base = 1,
  exponent = 0
): { times: (x: number) => number; error: number } {
  const gp = gamma(p);
  const gq = gamma(q);
  const gr = gamma(r);
  const gt = gamma(t);
  if ([gp, gq, gr, gt].some(Number.isNaN))
    return { times: () => NaN, error: GAMMA_QUOTIENT_ERROR };
  const num = gp * gq;
  const den = gr * gt;
  const pow = Math.pow(base, exponent);
  const direct = (num / den) * pow;
  if ([gp, gq, gr, gt, num, den, pow, direct].every(isNormalDouble))
    return { times: (x) => direct * x, error: GAMMA_QUOTIENT_ERROR };
  // The quotient is mant·2^exp2. A factor that is a normal double is split
  // exactly into a mantissa and a power of 2. A factor that is not (a Γ
  // value or a power that overflowed or underflowed) is split from its
  // log in base 2.
  let mant = 1;
  let exp2 = 0;
  let error = GAMMA_QUOTIENT_ERROR;
  const factors: [value: number, log2: () => number, sign: number][] = [
    [gp, () => lnGammaSigned(p)[0] / Math.LN2, gammaSign(p)],
    [gq, () => lnGammaSigned(q)[0] / Math.LN2, gammaSign(q)],
    [1 / gr, () => -lnGammaSigned(r)[0] / Math.LN2, gammaSign(r)],
    [1 / gt, () => -lnGammaSigned(t)[0] / Math.LN2, gammaSign(t)],
    [pow, () => exponent * Math.log2(base), 1],
  ];
  for (const [value, log2, sign] of factors) {
    let m: number;
    let e: number;
    if (isNormalDouble(value)) [m, e] = splitPow2(value);
    else {
      const l = log2();
      e = Math.floor(l);
      m = sign * 2 ** (l - e);
      error += 4 * Number.EPSILON * Math.abs(l) * Math.LN2;
    }
    mant *= m;
    exp2 += e;
  }
  const times = (x: number): number => {
    if (x === 0) return 0;
    if (!Number.isFinite(x)) return Math.sign(mant) * x;
    const [m, e] = splitPow2(x);
    return scalePow2(mant * m, exp2 + e);
  };
  return { times, error };
}

/** True when `v` is finite and at least 2⁻¹⁰²² in size. */
function isNormalDouble(v: number): boolean {
  return Number.isFinite(v) && Math.abs(v) >= MIN_NORMAL_DOUBLE;
}

/**
 * A finite nonzero `v` as `[m, e]` with v = m·2^e exactly and |m| near 1
 * (0.5 ≤ |m| < 4, because `Math.log2` can round across an integer).
 * The scaling is in two steps, because 2^−e alone overflows for a
 * subnormal v (e < −1023).
 */
function splitPow2(v: number): [number, number] {
  const e = Math.floor(Math.log2(Math.abs(v)));
  const h = Math.trunc(e / 2);
  return [v * 2 ** -h * 2 ** -(e - h), e];
}

/**
 * m·2^e for a mantissa m of moderate size. The scaling is in two steps, so
 * that a result in range is not lost when 2^e alone is out of range.
 */
function scalePow2(m: number, e: number): number {
  const h = Math.trunc(e / 2);
  return m * 2 ** h * 2 ** (e - h);
}

/** The Gauss series, or NaN when it did not converge or cancels too much. */
function gauss2F1Series(
  a: number,
  b: number,
  c: number,
  z: number,
  maxTerms = 10_000,
  polynomial = false
): number {
  const { sum, big } = gauss2F1SeriesBig(a, b, c, z, maxTerms, polynomial);
  return gauss2F1Value(
    sum,
    big,
    [
      [a, 0],
      [b, 0],
      [c, 0],
      [z, 0],
    ],
    maxTerms,
    polynomial
  );
}

/**
 * The value of the form `factor`·₂F₁(a, b; c; z) whose Gauss series has
 * the smallest ratio of its largest term to its sum, among the forms
 * `[factor, a, b, c, z]` of one value (a, b, c and z in double-double).
 * The forms are tried in order, and a form with a ratio of at most
 * `ddLoss` ends the search. The value of the chosen form comes from
 * `gauss2F1Value`, which sums it in double-double when its ratio is more
 * than `ddLoss`. NaN when no series converged within its terms, or when
 * the smallest ratio is more than GAUSS_2F1_MAX_LOSS.
 */
function leastLossGauss2F1(
  forms: [factor: number, a: DD, b: DD, c: DD, z: DD][],
  ddLoss = GAUSS_2F1_DD_LOSS
): number {
  let best: { factor: number; params: [DD, DD, DD, DD] } | undefined;
  let bestSum = NaN;
  let bestBig = NaN;
  let bestLoss = Infinity;
  for (const [factor, a, b, c, z] of forms) {
    // A factor that overflowed, or that underflowed to 0 or to a
    // subnormal number, would give a wrong value: for ₂F₁(50, 1100; 100;
    // −1) the factor 2⁻¹¹⁰⁰ of the b-form is 0, and the value is 4.1e-60.
    if (!(Math.abs(factor) >= MIN_NORMAL_DOUBLE) || !Number.isFinite(factor))
      continue;
    const { sum, big } = gauss2F1SeriesBig(a[0], b[0], c[0], z[0]);
    if (Number.isNaN(sum)) continue;
    const loss = big / (sum === 0 ? 1 : Math.abs(sum));
    if (!(loss < bestLoss)) continue;
    best = { factor, params: [a, b, c, z] };
    bestSum = sum;
    bestBig = big;
    bestLoss = loss;
    if (loss <= ddLoss) break;
  }
  if (best === undefined) return NaN;
  return (
    best.factor *
    gauss2F1Value(bestSum, bestBig, best.params, 10_000, false, ddLoss)
  );
}

/**
 * Gauss hypergeometric function ₂F₁(a, b; c; z) for real arguments and
 * z < 1 (plus the Gauss summation point z = 1 when it converges).
 *
 * - a or b a non-positive integer: terminating polynomial, any z.
 * - z < 0: Pfaff transformation z → z/(z−1).
 * - 0.5 < z < 1 (and z < −1 after the Pfaff transformation): linear
 *   connection at 1−z when its two parts cancel little, else the series
 *   in z in double-double (generic case; for integer c−a−b falls back to
 *   the direct series, which converges for z < 1).
 * - z > 1: on/over the branch cut — complex value, returns NaN (the
 *   complex kernel handles it when applicable).
 */
export function hypergeometric2F1(
  a: number,
  b: number,
  c: number,
  z: number
): number {
  const r = hypergeometric2F1Real(a, b, c, z);
  if (!Number.isNaN(r) || [a, b, c, z].some(Number.isNaN) || z >= 1) return r;
  // The real formulas declined (no convergence, or too much cancellation):
  // the complex kernel tries the other transformations, and its value is
  // real for real parameters and z < 1.
  const v = hypergeometric2F1Complex(
    new Complex(a, 0),
    new Complex(b, 0),
    new Complex(c, 0),
    new Complex(z, 0)
  );
  return v.im === 0 ? v.re : NaN;
}

function hypergeometric2F1Real(
  a: number,
  b: number,
  c: number,
  z: number
): number {
  if ([a, b, c, z].some(Number.isNaN)) return NaN;

  // Terminating cases: a or b ∈ {0, −1, −2, …} → polynomial of degree −a/−b
  const aTerm = isNonPositiveInteger(a) ? -a : Infinity;
  const bTerm = isNonPositiveInteger(b) ? -b : Infinity;
  const nTerms = Math.min(aTerm, bTerm);
  if (isNonPositiveInteger(c)) {
    // Pole at c unless the series terminates before reaching it
    if (nTerms === Infinity || nTerms > -c) return NaN;
  }
  if (nTerms !== Infinity)
    return nTerms > 1_000_000 ? NaN : gauss2F1Series(a, b, c, z, nTerms, true);

  if (z === 0) return 1;
  if (z === 1) {
    // Gauss summation: Γ(c)Γ(c−a−b)/(Γ(c−a)Γ(c−b)), requires c−a−b > 0
    const s = c - a - b;
    if (s <= 0) return s === 0 ? Infinity : NaN;
    const g = gammaQuotient(c, s, c - a, c - b);
    return g.error <= GAMMA_2F1_MAX_ERROR ? g.times(1) : NaN;
  }
  if (z > 1) return NaN; // complex value (branch cut [1, ∞))

  if (z < 0) {
    // For z < −1 the a-form below takes the smaller of a and b as a, so
    // that its factor (1 − z)^(−a) does not underflow while the result is
    // a normal double: ₂F₁(4.886, 0.926; −2.7; −1.271e67) ≈ −7.78e-63, and
    // (1 − z)^(−4.886) is 0 in doubles, so the result was −0.
    if (z < -1 && a > b) return hypergeometric2F1Real(b, a, c, z);
    // Pfaff:₂F₁(a,b;c;z) = (1−z)^{−a}·₂F₁(a, c−b; c; z/(z−1))
    //                     = (1−z)^{−b}·₂F₁(c−a, b; c; z/(z−1)),
    // which map z < 0 to w = z/(z−1) in (0, 1).
    //
    // The two Pfaff series and the direct series are three forms of the
    // same value, and their cancellation can differ by orders of
    // magnitude. For ₂F₁(−6.937, −4.123; 4.354; −0.662) the largest term
    // is 3.7e5 times the sum with the a-form, 4.4e4 times with the b-form
    // and 4.4e3 times with the direct series. `leastLossGauss2F1` uses the
    // form with the least cancellation. The parameters c−a, c−b and w are
    // in double-double, because a rounding error in them is multiplied by
    // the cancellation as well when the series is summed in double-double.
    const exact = (x: number): DD => [x, 0];
    const w = ddDiv(exact(z), twoSum(z, -1));
    const pfaffA = oneMinusZPow(z, -a);
    const cMinusB = twoSum(c, -b);
    const forms: [number, DD, DD, DD, DD][] = [
      [pfaffA, exact(a), cMinusB, exact(c), w],
      [oneMinusZPow(z, -b), twoSum(c, -a), exact(b), exact(c), w],
    ];
    if (z >= -1) {
      // w ≤ 0.5. The direct series is tried last, and only when it can
      // converge within its terms (`convergingForms`): near z = −1 it
      // would run every term and give NaN.
      return leastLossGauss2F1([
        ...forms,
        ...convergingForms([[1, exact(a), exact(b), exact(c), exact(z)]]),
      ]);
    }
    // z < −1, so w is in (0.5, 1) and the direct series diverges. The
    // Pfaff a-form is evaluated as for 0.5 < z < 1: the connection formula
    // at 1 − w when its parts cancel little, else the two Pfaff series
    // (the Euler form of the a-form is the b-form). The connection formula
    // takes c − b and 1 − w = 1/(1 − z) in double-double, because 1 − w
    // rounded from w has a relative error of up to about |z|·ε.
    //
    // ₂F₁ is symmetric in a and b, and a ≤ b here (see the start of this
    // branch), so the factor (1 − z)^(−a) is about the size of the result
    // for a large |z|, and s = c − a − (c − b) = b − a ≥ 0.
    const cb = cMinusB[0];
    const wd = z / (z - 1);
    const integerS = Number.isInteger(c - a - cb);
    if (!integerS && Number.isFinite(w[0])) {
      const oneMinusW = ddDiv(exact(1), twoSum(1, -z));
      const v = connectionOrSeries2F1(a, cMinusB, c, oneMinusW, pfaffA, forms);
      if (!Number.isNaN(v) || wd < 1) return v;
    }
    if (wd === 1) {
      // The double-double forms gave no value for a very large |z|: below
      // about −1e108 a term of the series in 1 − w underflows to 0 before
      // the index where the series may end, and below about −1.3e300 the
      // double-double quotient w overflows.
      //
      // z < −2⁵³ or so: w rounds to 1. The Gauss summation at w = 1 gives
      // the first term (1 − z)^(−a)·Γ(c)Γ(b − a)/(Γ(c − a)Γ(b)) of the
      // expansion of ₂F₁ at z = −∞ (DLMF 15.8.2). The expansion has two
      // parts. The first part is (−z)^(−a)·₂F₁(a, a − c + 1; a − b + 1;
      // 1/z), whose next term is about a(a − c + 1)/((b − a − 1)·z) times
      // the first term. The second part is about |z|^(−(b−a)) times the
      // first term (times ln|z| for an integer b − a). The first term is
      // the value when both are less than ε. Otherwise the result is NaN:
      // ₂F₁(0.25, 0.26; 1.3; −1e150) has a first term 3% too large,
      // ₂F₁(10, 12; −200.3; −2e16) one with a relative error of 3.7e-13,
      // and for a = b the Gauss summation is a pole.
      // ₂F₁(0.25, 0.75; 1.3; −1e150) ≈ 4.2167e-38 is the first term.
      const firstPart = Math.abs((a * (a - c + 1)) / ((b - a - 1) * z));
      return (b - a) * Math.log(-z) >= 40 && firstPart < Number.EPSILON
        ? pfaffA * hypergeometric2F1Real(a, cb, c, 1)
        : NaN;
    }
    // An integer b − a: a Pfaff form at w, whose connection formula needs
    // a logarithmic limit (see the case of an integer c − a − b below).
    // The two forms cancel by different amounts, and each one can give
    // NaN where the other gives the value: ₂F₁(−3.792, −13.792; 6.225;
    // −77.343) ≈ 2.7669e17 comes from the b-form only. So the b-form is
    // tried when the a-form gives NaN.
    const viaA = pfaffA * hypergeometric2F1Real(a, cb, c, wd);
    if (!Number.isNaN(viaA)) return viaA;
    return oneMinusZPow(z, -b) * hypergeometric2F1Real(b, c - a, c, wd);
  }

  if (z <= 0.5) return gauss2F1Series(a, b, c, z);

  // z ∈ (0.5, 1): connection formula at 1−z (DLMF 15.8.4), generic case
  const s = c - a - b;
  if (Number.isInteger(s)) {
    // Degenerate case (the connection formula needs a logarithmic limit): the
    // direct series still converges for z < 1 (radius of convergence 1), just
    // slowly near 1. The nth term decays ~zⁿ, so ⌈17 / −log10 z⌉ terms reach
    // machine precision; use the series whenever that count is within a bound
    // that keeps rounding accumulation acceptable, and stay symbolic (NaN)
    // beyond it rather than returning a low-precision answer. Extends the
    // former z ≤ 0.95 gate to ~0.999, closing the integer-(c−a−b) gap for
    // z ∈ (0.95, 1) and its Pfaff images z ≲ −19. (NU-P1-2)
    //
    // The count starts where the terms stop growing (`gauss2F1SeriesStart`,
    // about 900 for ₂F₁(102, 1; 2; 0.9)); from twice that index on, the
    // ratio of consecutive terms is at most about (1+z)/2. Counting from
    // n = 0 with the rate z instead stopped ₂F₁(102, 1; 2; 0.9) after
    // about 400 terms, at 1.15e87 instead of 1.10e99.
    if (z < 1) {
      const termsNeeded =
        Math.ceil(2 * gauss2F1SeriesStart(a, b, c, z)) +
        Math.ceil(17 / -Math.log10((1 + z) / 2));
      if (termsNeeded <= 400_000)
        return gauss2F1Series(a, b, c, z, termsNeeded + 10);
    }
    return NaN;
  }
  // The series in z: the direct series and its Euler form
  // (1−z)^(c−a−b)·₂F₁(c−a, c−b; c; z). The factor of the Euler form takes
  // c − a − b in double-double. 1 − z is exact for 0.5 ≤ z ≤ 2.
  const exact = (x: number): DD => [x, 0];
  const cMinusA = twoSum(c, -a);
  const sDD = ddAdd(cMinusA, exact(-b));
  const euler = oneMinusZPow(z, sDD[0]) * Math.exp(sDD[1] * Math.log1p(-z));
  return connectionOrSeries2F1(a, exact(b), c, exact(1 - z), 1, [
    [1, exact(a), exact(b), exact(c), exact(z)],
    [euler, cMinusA, twoSum(c, -b), exact(c), exact(z)],
  ]);
}

/**
 * factor·₂F₁(a, b; c; z) for 0.5 < z < 1 and a c − a − b that is not an
 * integer, where b and y = 1 − z are given in double-double, and `forms`
 * are Gauss series in z of the same value (each `[factor, a, b, c, z]`,
 * with its own factor).
 *
 * The connection formula at 1 − z (`connection2F1`) is used when its two
 * parts are at most CONNECTION_2F1_SERIES_LOSS times its value. When they
 * cancel more, the series of `forms` that end within their terms are
 * used: `leastLossGauss2F1` sums the series with the least cancellation,
 * always in double-double. A z near 1 needs several hundred terms, and
 * the rounding errors of the term recurrence in doubles add up even when
 * the terms do not cancel: summed in doubles, ₂F₁(6.874, 4.243; −9.907;
 * 0.834) had a relative error of 1.0e-14, where the connection formula
 * had 4.4e-15. For ₂F₁(2.461, 6.281; 8.033; 0.718) the parts are about
 * 750 times the result: the connection formula gave a relative error of
 * 3.5e-12, and the series gives 3e-17. When no series ends, the
 * connection formula is used up to CONNECTION_2F1_MAX_LOSS; above, the
 * result is NaN (and the complex kernel is tried).
 */
function connectionOrSeries2F1(
  a: number,
  b: DD,
  c: number,
  y: DD,
  factor: number,
  forms: [factor: number, a: DD, b: DD, c: DD, z: DD][]
): number {
  // A factor that underflowed or overflowed would make the product 0 or
  // infinite while the result is a normal double: the connection formula
  // is then not used (`leastLossGauss2F1` skips such a form as well).
  const connection = isNormalDouble(factor)
    ? connection2F1(a, b, c, y)
    : { value: NaN, loss: NaN };
  if (connection.loss <= CONNECTION_2F1_SERIES_LOSS)
    return factor * connection.value;
  const series = leastLossGauss2F1(convergingForms(forms), 0);
  if (!Number.isNaN(series)) return series;
  return connection.loss <= CONNECTION_2F1_MAX_LOSS
    ? factor * connection.value
    : NaN;
}

// The largest ratio of a part of the connection formula at 1 − z to the
// result (made larger by the errors of its arguments, `connection2F1`)
// for which `connectionOrSeries2F1` keeps the connection formula without
// a try of the series in z. A Γ value usually has an error of a few ε
// (up to about 100ε for large arguments, GAMMA_QUOTIENT_ERROR), so the
// prefactors have about 10ε, and the cancellation multiplies this error;
// the series in double-double has an error of a few ε, but costs more
// time. Over 12,000 random points with −10 < z < 1 and parameters up to
// 40 in size, a bound of 4 gave 150 relative errors above 1e-14, a bound
// of 2 gave 41 and a bound of 1 gave 20. In one run, the bound 4 took
// about 0.7 times the time of the bound 2, and the bound 1 about 1.5
// times.
const CONNECTION_2F1_SERIES_LOSS = 2;

/**
 * The forms `[factor, a, b, c, z]` of `forms` whose Gauss series ends
 * within the 10,000 terms of `gauss2F1SeriesBig` and `gauss2F1SeriesDD`.
 * A form with |z| ≥ 1 (a w = z/(z − 1) that rounds to 1) is not kept.
 *
 * The ratio of two terms is about z·(1 + k/n) with k = a + b − c − 1.
 * For k ≤ 0, after the index `gauss2F1SeriesStart` the terms decrease at
 * least as |z|ⁿ. For k > 0 they grow up to about that index, and from
 * twice that index on, the ratio is at most (1 + |z|)/2 in size. The
 * count is the number of terms after that index at that rate that reach
 * the relative size ε/16 at which `gauss2F1SeriesDD` ends (a log of
 * about 39), and for z > 0 also the size of the terms that follow, about
 * 1/(1 − z) times the last term. For the Euler form ₂F₁(17.278, 11.834;
 * 5.445; 0.991) of ₂F₁(−11.833, −6.389; 5.445; 0.991), a count at the
 * rate |z| from the index (about 2500) admitted a series that had not
 * ended after 10,000 terms. A series that does not end
 * would run every term before `leastLossGauss2F1` skips it.
 */
function convergingForms(
  forms: [factor: number, a: DD, b: DD, c: DD, z: DD][]
): [factor: number, a: DD, b: DD, c: DD, z: DD][] {
  return forms.filter(([, a, b, c, z]) => {
    const zAbs = Math.abs(z[0]);
    if (!(zAbs < 1)) return false;
    const logSize = 39 + (z[0] > 0 ? -Math.log1p(-zAbs) : 0);
    const start = gauss2F1SeriesStart(a[0], b[0], c[0], z[0]);
    const grows = a[0] + b[0] - c[0] - 1 > 0;
    const rate = grows ? (1 + zAbs) / 2 : zAbs;
    return (grows ? 2 * start : start) + logSize / -Math.log(rate) < 10_000;
  });
}

/**
 * The connection formula at 1 − z (DLMF 15.8.4) for 0.5 < z < 1 and a
 * c − a − b that is not an integer, and `loss`, the ratio of its larger
 * part to its value (NaN or Infinity when the value is 0 or NaN), made
 * larger by the errors of its prefactors as said below.
 */
function connection2F1(
  a: number,
  [b, bError]: DD,
  c: number,
  [y, yError]: DD
): { value: number; loss: number } {
  const s = c - a - b;
  // The formula is evaluated with doubles: b, y = 1 − z, and the rounded
  // Γ arguments c − a, c − b and s = c − a − b. The rounding error δ of
  // an argument x of Γ changes Γ(x) by a relative error of about ψ(x)·δ.
  // Near a pole this is much more than the error of Γ itself: the Pfaff
  // form of ₂F₁(1.603, 10.27; −6.402; −6.998) has c − a ≈ −8.005, and the
  // relative error of the result was 2.3e-13, with parts only 2.3 times
  // the result. The relative error δ of y changes (1 − z)^s by about s·δ:
  // for the Pfaff form of ₂F₁(−39.57, −8.011; 10.13; −8.463), 1 − w
  // rounded from w = z/(z − 1) had a relative error of up to about 8ε,
  // s ≈ 31.6, and the relative error of the result was 1.6e-13. With
  // `rounding`, both are evaluated by the series. `rounding` is the sum
  // of the relative errors that the errors of the arguments give; b and y
  // are given in double-double, and the other errors come from `twoSum`.
  // For s, only the part of ψ(±s) without a pole, about ln(1 + |s|), is
  // counted: near an integer s the poles of Γ(s) and Γ(−s) are in both
  // parts and cancel in their sum. With ψ(±s) in full, the result of
  // ₂F₁(7.714, 15.714; −2.349; −591717.618), whose Pfaff form has
  // s = 8.000000000000002, was NaN, and the connection formula gives it
  // with a relative error of 7e-16.
  const cMinusA = twoSum(c, -a);
  const cMinusB = ddAdd(twoSum(c, -b), [-bError, 0]);
  const sDD = ddAdd(ddAdd(cMinusA, [-b, 0]), [-bError, 0]);
  const sError = sDD[0] - s + sDD[1];
  const argumentError = (x: number, error: number): number =>
    error === 0 ? 0 : Math.abs(error * digamma(x));
  const rounding =
    argumentError(c - a, cMinusA[1]) +
    argumentError(c - b, cMinusB[0] - (c - b) + cMinusB[1]) +
    argumentError(b, bError) +
    2 * Math.abs(sError) * (1 + Math.log1p(Math.abs(s))) +
    Math.abs(sError * Math.log(y)) +
    Math.abs((s * yError) / y);
  // A part is measured by the larger of its largest term and its sum:
  // when the terms have one sign, the sum is many times the largest term,
  // and the cancellation is between the two sums. The prefactors (Γ of
  // large arguments, (1−z)^s) have relative errors of up to about 100ε
  // (GAMMA_QUOTIENT_ERROR), and the cancellation multiplies those errors
  // too. A prefactor with a larger error (`gammaQuotient` from logs)
  // counts its part as larger in the same ratio, and so does `rounding`,
  // so that the caller's bound CONNECTION_2F1_MAX_LOSS keeps the estimated
  // error of the result within GAMMA_2F1_MAX_ERROR.
  const g1 = gammaQuotient(c, s, c - a, c - b);
  const g2 = gammaQuotient(c, -s, a, b, y, s);
  const s1 = gauss2F1SeriesBig(a, b, 1 - s, y);
  const s2 = gauss2F1SeriesBig(c - a, c - b, 1 + s, y);
  const value = g1.times(s1.sum) + g2.times(s2.sum);
  const big = Math.max(
    (g1.error / GAMMA_QUOTIENT_ERROR) *
      Math.abs(g1.times(Math.max(s1.big, Math.abs(s1.sum)))),
    (g2.error / GAMMA_QUOTIENT_ERROR) *
      Math.abs(g2.times(Math.max(s2.big, Math.abs(s2.sum))))
  );
  return {
    value,
    loss: (big / Math.abs(value)) * (1 + rounding / GAMMA_QUOTIENT_ERROR),
  };
}

/** Direct Kummer series Σ (a)ₙ/((b)ₙ n!) zⁿ — converges for all z. */
function kummer1F1Series(
  a: number,
  b: number,
  z: number,
  maxTerms = 20_000
): number {
  let term = 1;
  let sum = 1;
  for (let n = 0; n < maxTerms; n++) {
    term *= ((a + n) * z) / ((b + n) * (n + 1));
    if (term === 0) return sum;
    sum += term;
    if (n > 2 && Math.abs(term) <= Number.EPSILON * Math.abs(sum)) return sum;
  }
  return sum;
}

/**
 * Kummer confluent hypergeometric function ₁F₁(a; b; z) for real arguments.
 * Entire in z; uses the Kummer transformation e^z·₁F₁(b−a; b; −z) for z < 0
 * to avoid catastrophic cancellation in the alternating series.
 */
export function hypergeometric1F1(a: number, b: number, z: number): number {
  if ([a, b, z].some(Number.isNaN)) return NaN;
  const aTerm = isNonPositiveInteger(a) ? -a : Infinity;
  if (isNonPositiveInteger(b)) {
    // Pole at b unless the series terminates before reaching it
    if (aTerm === Infinity || aTerm > -b) return NaN;
  }
  if (aTerm !== Infinity) return kummer1F1Series(a, b, z, aTerm + 1);
  if (z < 0) return Math.exp(z) * hypergeometric1F1(b - a, b, -z);
  return kummer1F1Series(a, b, z);
}

/**
 * Appell hypergeometric function F₁(a; b₁, b₂; c; x, y) by the double
 * Pochhammer series
 *
 *   F₁ = Σₘ Σₙ (a)ₘ₊ₙ (b₁)ₘ (b₂)ₙ / ((c)ₘ₊ₙ m! n!) xᵐ yⁿ
 *
 * Convergence domain |x| < 1 and |y| < 1, except a series that terminates
 * in an index (b₁ or b₂ a non-positive integer) converges for any value of
 * the corresponding variable. Outside the domain returns NaN (the
 * expression stays symbolic).
 */
export function appellF1(
  a: number,
  b1: number,
  b2: number,
  c: number,
  x: number,
  y: number
): number {
  if ([a, b1, b2, c, x, y].some(Number.isNaN)) return NaN;
  if (isNonPositiveInteger(c)) return NaN; // pole (ignoring the terminating nuance)

  const xConverges = Math.abs(x) < 1 || isNonPositiveInteger(b1);
  const yConverges = Math.abs(y) < 1 || isNonPositiveInteger(b2);
  if (!xConverges || !yConverges) return NaN;

  const MAX_ROWS = 10_000;
  const MAX_COLS = 10_000;
  let sum = 0;
  // rowLead = (a)ₘ (b₁)ₘ / ((c)ₘ m!) xᵐ — the n = 0 term of row m
  let rowLead = 1;
  let negligibleRows = 0;
  for (let m = 0; m < MAX_ROWS; m++) {
    // Inner sum over n with term ratio ((a+m+n)(b₂+n) / ((c+m+n)(n+1))) y
    let term = rowLead;
    let rowSum = term;
    for (let n = 0; n < MAX_COLS; n++) {
      term *= ((a + m + n) * (b2 + n) * y) / ((c + m + n) * (n + 1));
      if (term === 0) break; // terminated in n
      rowSum += term;
      if (Math.abs(term) <= Number.EPSILON * (1 + Math.abs(rowSum))) break;
    }
    sum += rowSum;
    if (Math.abs(rowSum) <= Number.EPSILON * (1 + Math.abs(sum))) {
      // Require a few consecutive negligible rows: with alternating signs
      // a single small row does not imply convergence
      if (++negligibleRows >= 3) return sum;
    } else negligibleRows = 0;

    rowLead *= ((a + m) * (b1 + m) * x) / ((c + m) * (m + 1));
    if (rowLead === 0) return sum; // terminated in m
  }
  return sum;
}

function bigIsNonPositiveInteger(x: BigNum): boolean {
  return x.isInteger() && !x.isPositive();
}

/** Real argument of the generalized hypergeometric series. */
export function bigHypergeometricPFQ(
  ce: Pick<ComputeEngine, '_deadlineFrame'>,
  upper: readonly BigNum[],
  lower: readonly BigNum[],
  z: BigNum,
  precision: number
): BigNum | undefined {
  return bigHypergeometricPFQComplex(
    ce,
    upper,
    lower,
    { re: z, im: BigDecimal.ZERO },
    precision
  )?.re;
}

/** Generalized hypergeometric series with real upper and positive lower
 * parameters. Decline outside the disk of convergence, on excessive
 * cancellation, or if the tail cannot be bounded within the term budget. */
export function bigHypergeometricPFQComplex(
  ce: Pick<ComputeEngine, '_deadlineFrame'>,
  upper: readonly BigNum[],
  lower: readonly BigNum[],
  z: { re: BigNum; im: BigNum },
  precision: number
): { re: BigNum; im: BigNum } | undefined {
  if (
    !z.re.isFinite() ||
    !z.im.isFinite() ||
    upper.some((a) => !a.isFinite()) ||
    lower.some((b) => !b.isFinite() || !b.isPositive())
  )
    return undefined;
  const one = BigDecimal.ONE;
  const complex = !z.im.isZero();
  if ((!complex && z.re.isZero()) || upper.some((a) => a.isZero()))
    return { re: one, im: BigDecimal.ZERO };
  const p = precision + 16;
  const radius = complex
    ? z.re.mul(z.re).add(z.im.mul(z.im), p).sqrt(p)
    : z.re.abs();
  const denom = [one, ...lower];
  const terminating = upper.some(bigIsNonPositiveInteger);
  if (
    !terminating &&
    (upper.length > denom.length ||
      (upper.length === denom.length && radius.gte(one)))
  )
    return undefined;

  const tolerance = new BigDecimal(10).pow(-precision - 5, p);
  let term = one;
  let termIm = BigDecimal.ZERO;
  let sum = one;
  let sumIm = BigDecimal.ZERO;
  let magnitude = one;
  for (let k = 0; k < Math.max(10000, 40 * p); k++) {
    if ((k & 63) === 0) checkDeadline(ce._deadlineFrame);
    const n = new BigDecimal(k);
    // Only z rotates a term. Form the real Pochhammer ratio once.
    let ratio = complex ? one : z.re;
    for (let i = 0; i < Math.max(upper.length, denom.length); i++) {
      if (i < upper.length)
        ratio = ratio.mul(upper[i].add(n, p)).toPrecision(p);
      if (i < denom.length) ratio = ratio.div(denom[i].add(n, p), p);
    }
    if (complex) {
      const re = term.mul(z.re).sub(termIm.mul(z.im), p);
      const im = term.mul(z.im).add(termIm.mul(z.re), p);
      term = re;
      termIm = im.mul(ratio).toPrecision(p);
      if (!termIm.isFinite()) return undefined;
      sumIm = sumIm.add(termIm, p);
    }
    term = term.mul(ratio).toPrecision(p);
    if (!term.isFinite()) return undefined;
    sum = sum.add(term, p);
    // Bound |term| from above and |sum| from below without a square
    // root at each step. On the imaginary axis every other term is real.
    const size = complex ? term.abs().add(termIm.abs(), p) : term.abs();
    const scale =
      complex && sumIm.abs().gt(sum.abs()) ? sumIm.abs() : sum.abs();
    magnitude = magnitude.add(size, p);
    if (!size.isZero()) {
      if (terminating || size.gt(tolerance.mul(scale))) continue;
      // Each |(a+n)/(b+n)| is bounded for later n by the larger of
      // its current value and 1. Unpaired reciprocal factors decrease.
      let bound = radius;
      for (let i = 0; i < denom.length; i++) {
        const d = denom[i].add(n, p);
        if (i >= upper.length) bound = bound.div(d, p);
        else {
          const a = upper[i].add(n, p).abs();
          if (a.gt(d)) bound = bound.mul(a).div(d, p);
        }
      }
      if (
        bound.gte(one) ||
        size.gt(tolerance.mul(scale).mul(one.sub(bound, p)))
      )
        continue;
    }
    if (magnitude.gt(scale.mul(new BigDecimal(1e7)))) return undefined;
    return { re: sum.toPrecision(precision), im: sumIm.toPrecision(precision) };
  }
  return undefined;
}

/**
 * The first index from which a small term of the Gauss series
 * Σ (a)ₙ(b)ₙ/((c)ₙ n!)·zⁿ (|z| < 1) can end the sum. Before it the terms can
 * shrink and then grow again: a negative c makes them grow near n = −c,
 * and the ratio of consecutive terms, about |z|·(1 + (a+b−c−1)/n) for a
 * large n, is above 1 until n is about |z|·|a+b−c−1|/(1−|z|). For
 * ₂F₁(102, 1; 2; 0.9) the terms grow until n ≈ 900.
 */
function gauss2F1SeriesStart(a: number, b: number, c: number, z: number) {
  const zAbs = Math.abs(z);
  if (!(zAbs < 1)) return Infinity;
  return Math.max(3, -c, (zAbs * Math.abs(a + b - c - 1)) / (1 - zAbs));
}

/**
 * Bignum Gauss series at the current precision; tolerance from precision.
 * Returns NaN when the series has not converged within `maxTerms` terms,
 * unless `polynomial` (the last of `maxTerms` terms is then the last term).
 * When the largest term exceeds the sum by more than 8 digits (the callers
 * add 10 guard digits), the sum is computed again with that many more
 * digits, so that the cancellation does not reach the result; beyond 1000
 * lost digits it is NaN.
 */
function bigGauss2F1Series(
  ce: ComputeEngine,
  a: BigNum,
  b: BigNum,
  c: BigNum,
  z: BigNum,
  maxTerms: number,
  prec: number,
  polynomial = false,
  retried = false
): BigNum {
  const tol = new BigDecimal(10).pow(-(prec + 2), prec);
  const start = gauss2F1SeriesStart(
    a.toNumber(),
    b.toNumber(),
    c.toNumber(),
    z.toNumber()
  );
  let term: BigNum = BigDecimal.ONE;
  let sum: BigNum = BigDecimal.ONE;
  let big: BigNum = BigDecimal.ONE;
  let done = polynomial;
  for (let n = 0; n < maxTerms; n++) {
    if ((n & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    const nn = new BigDecimal(n);
    const previous = term;
    term = term
      .mul(a.add(nn, prec))
      .mul(b.add(nn, prec))
      .mul(z)
      .div(c.add(nn, prec).mul(new BigDecimal(n + 1)), prec);
    if (term.isZero()) {
      done = true;
      break;
    }
    if (term.abs().gt(big)) big = term.abs();
    sum = sum.add(term, prec);
    // A small term ends the sum only while the terms decrease: just after
    // n = −c the terms can grow again from a very small value.
    if (
      n >= start &&
      term.abs().lt(previous.abs()) &&
      term.abs().lt(tol.mul(sum.abs().add(BigDecimal.ONE, prec)))
    ) {
      done = true;
      break;
    }
  }
  if (!done) return BigDecimal.NAN;
  if (!retried && !sum.isZero()) {
    const lost = Math.log10(big.div(sum.abs(), prec).toNumber());
    // More than 1000 lost digits: the sum is not computed.
    if (!(lost <= 1000)) return BigDecimal.NAN;
    if (lost > 8)
      return withExtraPrecision(prec, lost + 2, (prec) =>
        bigGauss2F1Series(ce, a, b, c, z, maxTerms, prec, polynomial, true)
      );
  }
  return sum;
}

/**
 * Bignum ₂F₁(a, b; c; z) for real arguments, z < 1. Same algorithm as the
 * machine kernel; the degenerate integer-c−a−b connection case returns NaN
 * (stays symbolic) rather than computing the logarithmic limit.
 */
export function bigHypergeometric2F1(
  ce: ComputeEngine,
  a: BigNum,
  b: BigNum,
  c: BigNum,
  z: BigNum,
  prec: number
): BigNum {
  if (a.isNaN() || b.isNaN() || c.isNaN() || z.isNaN()) return BigDecimal.NAN;

  const p = prec;
  const guard = 10;
  const maxTerms = Math.max(10_000, 40 * (p + guard));

  const aTerm = bigIsNonPositiveInteger(a) ? -a.toNumber() : Infinity;
  const bTerm = bigIsNonPositiveInteger(b) ? -b.toNumber() : Infinity;
  const nTerms = Math.min(aTerm, bTerm);
  if (bigIsNonPositiveInteger(c)) {
    if (nTerms === Infinity || nTerms > -c.toNumber()) return BigDecimal.NAN;
  }
  if (nTerms !== Infinity && nTerms < maxTerms) {
    return withExtraPrecision(prec, guard, (prec) =>
      bigGauss2F1Series(ce, a, b, c, z, nTerms, prec, true)
    ).toPrecision(p);
  }

  if (z.isZero()) return BigDecimal.ONE;
  const one = BigDecimal.ONE;
  if (z.eq(one)) {
    const s = c.sub(a, prec).sub(b, prec);
    if (!s.isPositive()) return BigDecimal.NAN; // divergent (or pole at s = 0)
    return withExtraPrecision(prec, guard, (prec) =>
      bigGamma(ce, c, prec)
        .mul(bigGamma(ce, s, prec))
        .div(
          bigGamma(ce, c.sub(a, prec), prec).mul(
            bigGamma(ce, c.sub(b, prec), prec)
          ),
          prec
        )
    ).toPrecision(p);
  }
  if (z.gt(one)) return BigDecimal.NAN; // complex value

  if (z.isNegative()) {
    // Pfaff: (1−z)^{−a}·₂F₁(a, c−b; c; z/(z−1))
    return withExtraPrecision(prec, guard, (prec) => {
      const oneMinusZ = one.sub(z, prec);
      const factor = a.neg().mul(oneMinusZ.ln(prec)).exp(prec); // (1−z)^{−a}
      return factor.mul(
        bigHypergeometric2F1(
          ce,
          a,
          c.sub(b, prec),
          c,
          z.div(z.sub(one, prec), prec),
          prec
        )
      );
    }).toPrecision(p);
  }

  if (z.lte(BigDecimal.HALF)) {
    return withExtraPrecision(prec, guard, (prec) =>
      bigGauss2F1Series(ce, a, b, c, z, maxTerms, prec)
    ).toPrecision(p);
  }

  // z ∈ (0.5, 1): connection formula at 1−z, generic case
  const s = c.sub(a, prec).sub(b, prec);
  if (s.isInteger()) {
    // Degenerate case (the connection formula needs a logarithmic limit): the
    // direct series still converges for z < 1 (radius 1), just slowly near 1.
    // ⌈(p+guard) / −log10 z⌉ terms reach the working precision; the `guard`
    // digits absorb the summation's rounding accumulation. Use the series when
    // that count is within a bound, else stay symbolic (NaN) rather than
    // return a low-precision answer. Extends the former z ≤ 0.95 gate,
    // closing the integer-(c−a−b) gap for z ∈ (0.95, 1) and its Pfaff images
    // z ≲ −19. (NU-P1-2)
    //
    // The count starts where the terms stop growing (`gauss2F1SeriesStart`,
    // about 900 for ₂F₁(102, 1; 2; 0.9)); from twice that index on, the
    // ratio of consecutive terms is at most about (1+z)/2, which sets the
    // number of further terms. Counting from n = 0 with the rate z instead
    // stopped ₂F₁(102, 1; 2; 0.9) after 1020 terms, at 2.05e98 instead of
    // 1.10e99.
    const zNum = z.toNumber();
    if (zNum < 1) {
      const start = gauss2F1SeriesStart(
        a.toNumber(),
        b.toNumber(),
        c.toNumber(),
        zNum
      );
      const slowMax =
        Math.ceil(2 * start) +
        Math.ceil((p + guard + 2) / -Math.log10((1 + zNum) / 2)) +
        100;
      if (slowMax <= 2_000_000)
        return withExtraPrecision(prec, guard, (prec) =>
          bigGauss2F1Series(ce, a, b, c, z, slowMax, prec)
        ).toPrecision(p);
    }
    return BigDecimal.NAN; // too slow: stays symbolic
  }
  // The two parts t1 and t2 of the connection formula can cancel. The
  // number of digits lost is log10(max(|t1|, |t2|)/|t1 + t2|). When it is
  // more than the guard digits can absorb, the formula is evaluated again
  // with that many more digits; beyond 1000 lost digits the result is NaN.
  const connection = (extra: number): { value: BigNum; lost: number } => {
    let lost = Infinity;
    const value = withExtraPrecision(prec, extra, (prec) => {
      const oneMinusZ = one.sub(z, prec);
      const t1 = bigGamma(ce, c, prec)
        .mul(bigGamma(ce, s, prec))
        .div(
          bigGamma(ce, c.sub(a, prec), prec).mul(
            bigGamma(ce, c.sub(b, prec), prec)
          ),
          prec
        )
        .mul(
          bigGauss2F1Series(
            ce,
            a,
            b,
            one.sub(s, prec),
            oneMinusZ,
            maxTerms,
            prec
          )
        );
      const t2 = bigGamma(ce, c, prec)
        .mul(bigGamma(ce, s.neg(), prec))
        .div(bigGamma(ce, a, prec).mul(bigGamma(ce, b, prec)), prec)
        .mul(s.mul(oneMinusZ.ln(prec)).exp(prec)) // (1−z)^s
        .mul(
          bigGauss2F1Series(
            ce,
            c.sub(a, prec),
            c.sub(b, prec),
            one.add(s, prec),
            oneMinusZ,
            maxTerms,
            prec
          )
        );
      const sum = t1.add(t2, prec);
      const big = t1.abs().gt(t2.abs()) ? t1.abs() : t2.abs();
      if (!sum.isZero()) lost = Math.log10(big.div(sum.abs(), prec).toNumber());
      return sum;
    });
    return { value, lost };
  };
  let r = connection(guard);
  if (r.lost > guard - 2) {
    if (!(r.lost <= 1000)) return BigDecimal.NAN;
    r = connection(guard + r.lost + 2);
  }
  return r.value.toPrecision(p);
}

/** Bignum Kummer series at current precision. */
function bigKummer1F1Series(
  ce: ComputeEngine,
  a: BigNum,
  b: BigNum,
  z: BigNum,
  maxTerms: number,
  prec: number
): BigNum {
  const tol = new BigDecimal(10).pow(-(prec + 2), prec);
  let term: BigNum = BigDecimal.ONE;
  let sum: BigNum = BigDecimal.ONE;
  for (let n = 0; n < maxTerms; n++) {
    if ((n & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    const nn = new BigDecimal(n);
    term = term
      .mul(a.add(nn, prec))
      .mul(z)
      .div(b.add(nn, prec).mul(new BigDecimal(n + 1)), prec);
    if (term.isZero()) return sum;
    sum = sum.add(term, prec);
    if (n > 2 && term.abs().lt(tol.mul(sum.abs().add(BigDecimal.ONE, prec))))
      return sum;
  }
  return sum;
}

/** Bignum ₁F₁(a; b; z) for real arguments. */
export function bigHypergeometric1F1(
  ce: ComputeEngine,
  a: BigNum,
  b: BigNum,
  z: BigNum,
  prec: number
): BigNum {
  if (a.isNaN() || b.isNaN() || z.isNaN()) return BigDecimal.NAN;

  const p = prec;
  const guard = 10;
  const maxTerms = Math.max(20_000, 40 * (p + guard));

  const aTerm = bigIsNonPositiveInteger(a) ? -a.toNumber() : Infinity;
  if (bigIsNonPositiveInteger(b)) {
    if (aTerm === Infinity || aTerm > -b.toNumber()) return BigDecimal.NAN;
  }
  if (aTerm !== Infinity && aTerm < maxTerms) {
    return withExtraPrecision(prec, guard, (prec) =>
      bigKummer1F1Series(ce, a, b, z, aTerm + 1, prec)
    ).toPrecision(p);
  }
  if (z.isNegative()) {
    // Kummer transformation: e^z·₁F₁(b−a; b; −z) — all-positive series
    return withExtraPrecision(prec, guard, (prec) =>
      z
        .exp(prec)
        .mul(bigHypergeometric1F1(ce, b.sub(a, prec), b, z.neg(), prec))
    ).toPrecision(p);
  }
  return withExtraPrecision(prec, guard, (prec) =>
    bigKummer1F1Series(ce, a, b, z, maxTerms, prec)
  ).toPrecision(p);
}
