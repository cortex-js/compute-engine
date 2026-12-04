/**
 * Transcendental / irrational operations for BigDecimal.
 *
 * This module attaches `sqrt()` and `cbrt()` to BigDecimal.prototype
 * via declaration merging. It is imported for side effects in index.ts.
 */

import { BigDecimal, fromRaw } from './big-decimal.js';
import {
  bigintAbs,
  bitLength,
  fpmul,
  fpdiv,
  fpsqrt,
  fpexp,
  fpln,
  fpsincos,
  fpatan,
  bigintDigits,
  pow10,
} from './utils.js';

// ---------- Declaration merging ----------

// Each operation rounds its result to `prec` significant digits, by default
// `BigDecimal.precision`. With `prec` given, an operation does not read
// `BigDecimal.precision`: it passes its own precision, or the precision plus
// its guard digits, to every operation that it calls.

declare module './big-decimal.js' {
  interface BigDecimal {
    /** Square root. Returns NaN for negative values. */
    sqrt(prec?: number): BigDecimal;
    /** Cube root. Supports negative values. */
    cbrt(prec?: number): BigDecimal;
    /** Exponential: e^this. */
    exp(prec?: number): BigDecimal;
    /** Natural logarithm. Returns NaN for negative values, -Infinity for zero. */
    ln(prec?: number): BigDecimal;
    /** Logarithm with specified base. */
    log(base: BigDecimal | number, prec?: number): BigDecimal;
    /** Sine. Returns NaN for NaN/Infinity inputs. */
    sin(prec?: number): BigDecimal;
    /** Cosine. Returns NaN for NaN/Infinity inputs. */
    cos(prec?: number): BigDecimal;
    /** Tangent. Returns NaN for NaN/Infinity inputs. */
    tan(prec?: number): BigDecimal;
    /** Inverse sine (arcsine). Returns NaN for |x| > 1. */
    asin(prec?: number): BigDecimal;
    /** Inverse cosine (arccosine). Returns NaN for |x| > 1. */
    acos(prec?: number): BigDecimal;
    /** Inverse tangent (arctangent). */
    atan(prec?: number): BigDecimal;
    /** Hyperbolic sine. */
    sinh(prec?: number): BigDecimal;
    /** Hyperbolic cosine. */
    cosh(prec?: number): BigDecimal;
    /** Hyperbolic tangent. */
    tanh(prec?: number): BigDecimal;
    /** Inverse hyperbolic sine. */
    asinh(prec?: number): BigDecimal;
    /** Inverse hyperbolic cosine. Returns NaN for values < 1. */
    acosh(prec?: number): BigDecimal;
    /** Inverse hyperbolic tangent. Returns NaN for |x| > 1, ±Infinity at ±1. */
    atanh(prec?: number): BigDecimal;
    /** exp(this) − 1, accurate for small arguments. */
    expm1(prec?: number): BigDecimal;
    /** ln(1 + this), accurate for small arguments. */
    log1p(prec?: number): BigDecimal;
    /** nth root. Supports negative values for odd n. */
    nthRoot(n: number, prec?: number): BigDecimal;
  }

  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace BigDecimal {
    function sqrt(x: BigDecimal, prec?: number): BigDecimal;
    function cbrt(x: BigDecimal, prec?: number): BigDecimal;
    function exp(x: BigDecimal, prec?: number): BigDecimal;
    function ln(x: BigDecimal, prec?: number): BigDecimal;
    function log10(x: BigDecimal, prec?: number): BigDecimal;
    function log2(x: BigDecimal, prec?: number): BigDecimal;
    function sin(x: BigDecimal, prec?: number): BigDecimal;
    function cos(x: BigDecimal, prec?: number): BigDecimal;
    function tan(x: BigDecimal, prec?: number): BigDecimal;
    function asin(x: BigDecimal, prec?: number): BigDecimal;
    function acos(x: BigDecimal, prec?: number): BigDecimal;
    function atan(x: BigDecimal, prec?: number): BigDecimal;
    function atan2(
      y: BigDecimal | number,
      x: BigDecimal,
      prec?: number
    ): BigDecimal;
    function sinh(x: BigDecimal, prec?: number): BigDecimal;
    function cosh(x: BigDecimal, prec?: number): BigDecimal;
    function tanh(x: BigDecimal, prec?: number): BigDecimal;
    function asinh(x: BigDecimal, prec?: number): BigDecimal;
    function acosh(x: BigDecimal, prec?: number): BigDecimal;
    function atanh(x: BigDecimal, prec?: number): BigDecimal;
    function expm1(x: BigDecimal, prec?: number): BigDecimal;
    function log1p(x: BigDecimal, prec?: number): BigDecimal;
    function nthRoot(x: BigDecimal, n: number, prec?: number): BigDecimal;
  }
}

// ---------- Helpers: BigDecimal <-> fixed-point ----------

// The internal fixed-point kernel works on a *binary* grid (scale = 2^bits)
// because rescaling by the radix is then a bit-shift rather than a division —
// 2–4× faster than a base-10 grid at identical accuracy (see
// `utils.ts` header and ROADMAP item 17.1). The decimal<->binary conversion
// is paid once here, at the boundary; the cost is dominated by the kernel's
// inner-loop savings (validated end-to-end in the kernel benchmark).
const LOG2_10 = Math.log2(10); // ≈ 3.321928
const LOG10_2 = Math.log10(2); // ≈ 0.30103
/** Extra binary guard beyond the requested decimal working precision. */
const GUARD_BITS = 16;

/**
 * Safety cap on the number of π digits the trig mod-2π reduction will compute
 * on demand (via Chudnovsky in `fppi`). The hardcoded table is ~2370 digits;
 * beyond that π is computed on the fly, so the only limit is this cap, which
 * exists to keep an absurd argument (e.g. sin(1e2000000)) from triggering an
 * unbounded computation. Returns NaN past it.
 */
const MAX_PI_DIGITS = 1_000_000;

/**
 * Convert a BigDecimal to a base-2 fixed-point bigint.
 *
 * Returns [fp, bits] where fp / 2^bits represents the same value.
 * `precision` is the requested number of significant *decimal* digits; the
 * binary grid is sized to hold them with a small guard.
 */
function toFixedPoint(x: BigDecimal, precision: number): [bigint, number] {
  const bits = Math.ceil(precision * LOG2_10) + GUARD_BITS;
  const B = BigInt(bits);
  // value · 2^bits = significand · 10^exponent · 2^bits
  if (x.exponent >= 0) return [(x.significand * pow10(x.exponent)) << B, bits];
  // exponent < 0: divide by 10^(-exponent) after shifting in the binary scale
  // (loses digits below the precision window, as before).
  return [(x.significand << B) / pow10(-x.exponent), bits];
}

/**
 * Convert a base-2 fixed-point bigint (value = fp / 2^bits) back to a
 * BigDecimal, rounding to `targetPrecision` significant decimal digits.
 */
export function fromFixedPoint(
  fp: bigint,
  bits: number,
  targetPrecision: number
): BigDecimal {
  if (fp === 0n) return BigDecimal.ZERO;

  const negative = fp < 0n;
  const absFp = negative ? -fp : fp;
  const B = BigInt(bits);

  // Step 1: render value = absFp / 2^bits as an integer N ≈ value · 10^P,
  // carrying a few more than targetPrecision significant digits. The decimal
  // exponent is estimated from the bit length (±1 is absorbed by the
  // significant-digit rounding in step 2, which has ≥4 guard digits).
  const valueBits = bitLength(absFp) - bits; // ≈ log2(value)
  const decExp = Math.floor(valueBits * LOG10_2); // ≈ floor(log10 value)
  const P = targetPrecision + 4 - decExp; // decimal places to keep

  let N: bigint;
  let valueExp: number; // value ≈ N · 10^valueExp
  if (P >= 0) {
    const num = absFp * pow10(P);
    N = (num + (1n << (B - 1n))) >> B; // round(num / 2^bits)
    valueExp = -P;
  } else {
    const denom = pow10(-P) << B; // 2^bits · 10^(-P)
    N = (absFp + denom / 2n) / denom; // round(absFp / denom)
    valueExp = -P;
  }
  if (N === 0n) return BigDecimal.ZERO;

  // Step 2: round N to targetPrecision significant digits.
  const nDigits = bigintDigits(N);
  if (nDigits > targetPrecision) {
    const drop = nDigits - targetPrecision;
    const divisor = pow10(drop);
    const half = divisor / 2n;
    const remainder = N % divisor;
    N = N / divisor;
    if (remainder >= half) N += 1n;
    valueExp += drop;
  }

  return fromRaw(negative ? -N : N, valueExp);
}

// ---------- Range-reduction helpers ----------

/**
 * Decimal exponent of a finite, non-zero value: |x| ∈ [10^e, 10^(e+1)).
 *
 * The fixed-point bridge (`toFixedPoint`) is an *absolute*-precision grid:
 * values below 10^-workingPrec truncate to 0n and values far from 1 lose
 * leading digits. Every transcendental that wants full *relative* precision
 * factors this decimal exponent out of its argument (or compensates for it
 * in the working precision) before crossing the bridge.
 */
function decimalExponent(x: BigDecimal): number {
  return x.exponent + x._digitCount() - 1;
}

/**
 * Number of leading decimal digits lost to cancellation for an O(1)
 * fixed-point magnitude `fp / 2^bits` that is much smaller than 1 — i.e. how
 * many decimal digits the fixed-point (absolute-precision) grid must carry
 * *beyond* the target before the value has full relative precision.
 *
 * For a value ≈ 10^-m the grid resolves it to `workingPrec − m` significant
 * digits, so a caller near a trig zero/pole sizes its guard to this `m`.
 * Returns 0 for magnitudes of order 1; the caller handles `fp === 0` (the
 * value underflowed the grid) separately.
 */
function cancellationLoss(fp: bigint, bits: number): number {
  if (fp === 0n) return 0;
  const absFp = fp < 0n ? -fp : fp;
  // −log10(|fp| / 2^bits) = bits·log10(2) − log10(|fp|)
  const loss = bits * LOG10_2 - (bigintDigits(absFp) - 1);
  return loss > 0 ? Math.ceil(loss) : 0;
}

/**
 * How much of the trig base guard (`targetPrec + 15`) we are willing to spend
 * absorbing cancellation loss *before* recomputing at a wider precision.
 *
 * The base guard is 15 digits. Correct rounding of the fixed→decimal bridge in
 * `fromFixedPoint` needs only a handful of guard digits (it carries 4 internal
 * guard digits), so we keep a minimum of 10 retained guard digits and let the
 * first `TRIG_GUARD_SLACK = 5` digits of measured loss be soaked up by the base
 * guard instead of forcing a second `fpsincos` pass.
 *
 * Why this is sound (accuracy-neutral vs. the fixed-guard behaviour it replaces
 * and strictly better than it near cancellation):
 *  - An O(1) result (|cos|, |sin| ∈ [10⁻⁵, 1]) has `cancellationLoss ≤ 5`, so it
 *    is accepted on the first pass — the *same* single computation at
 *    `targetPrec + 15` the pre-adaptive build did, restoring its speed.
 *  - A genuinely cancelling result (|value| < 10⁻⁵, `loss ≥ 6`) still escalates,
 *    so every accepted result carries ≥ 10 guard digits beyond target — never
 *    fewer than the previously-correct benign path, and far more than the
 *    fixed-guard build gave near a zero/pole (where it silently lost digits).
 */
const TRIG_GUARD_SLACK = 5;

/**
 * The exponent of a BigDecimal is a JS number, so the largest decimal
 * exponent that is exactly representable is Number.MAX_SAFE_INTEGER.
 * Results whose exponent would exceed it saturate to ±Infinity / 0.
 */
const MAX_SAFE_EXPONENT = BigInt(Number.MAX_SAFE_INTEGER);

// ---------- Range-reduction constant: ln(10) in fixed-point ----------

// `exp`/`ln` factor the decimal exponent out of their argument using ln(10).
// Cache its fixed-point value, keyed by the scale (working precision), so the
// Newton iteration in `fpln` runs at most once per precision change.
let _ln10Cache: { bits: number; value: bigint } | null = null;
function ln10Fixed(bits: number): bigint {
  // "Compute high, downshift for lower." ln() and exp() reduce at slightly
  // different working precisions (targetPrec + 20 + eDigits vs + magnitude), so
  // a cache keyed by exact bits would thrash when both run (e.g. inside pow =
  // ln then exp), recomputing this full ln each call. Caching the highest bits
  // seen and right-shifting for any lower request avoids that.
  if (_ln10Cache !== null) {
    if (_ln10Cache.bits === bits) return _ln10Cache.value;
    if (_ln10Cache.bits > bits)
      return _ln10Cache.value >> BigInt(_ln10Cache.bits - bits);
  }
  // ln(10) · 2^bits, computed from the fixed-point value 10·2^bits = 10 << bits.
  // 10 is O(1), so this is well-conditioned and never hits the underflow path
  // it exists to fix.
  const value = fpln(10n << BigInt(bits), bits);
  _ln10Cache = { bits, value };
  return value;
}

// ---------- sqrt ----------

BigDecimal.prototype.sqrt = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // Special cases
  if (this.isNaN()) return BigDecimal.NAN;
  if (this.isZero()) return BigDecimal.ZERO;

  if (!this.isFinite()) {
    // sqrt(+Inf) = +Inf, sqrt(-Inf) = NaN
    if (this.significand > 0n) return BigDecimal.POSITIVE_INFINITY;
    return BigDecimal.NAN;
  }

  // sqrt of negative → NaN
  if (this.significand < 0n) return BigDecimal.NAN;

  // Working precision with guard digits
  const workingPrec = targetPrec + 10;

  // Range reduction: write x = m·10^(2k) with m ∈ [1, 100), so
  // sqrt(x) = sqrt(m)·10^k. The fixed-point kernel only ever sees m, an
  // O(1) value — a tiny x (e.g. 1e-100) no longer underflows the
  // absolute-precision fixed-point grid to 0, and the bridge keeps full
  // relative precision for any decimal exponent.
  const e = decimalExponent(this);
  const k = Math.floor(e / 2);
  const m = fromRaw(this.significand, this.exponent - 2 * k); // m ∈ [1, 100)

  const [fp, bits] = toFixedPoint(m, workingPrec);

  // Compute fixed-point sqrt
  const sqrtFp = fpsqrt(fp, bits);

  // Reattach the decimal exponent: sqrt(m)·10^k.
  const root = fromFixedPoint(sqrtFp, bits, targetPrec);
  return fromRaw(root.significand, root.exponent + k);
};

// ---------- cbrt ----------

BigDecimal.prototype.cbrt = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // Special cases
  if (this.isNaN()) return BigDecimal.NAN;
  if (this.isZero()) return BigDecimal.ZERO;

  if (!this.isFinite()) {
    // cbrt(+Inf) = +Inf, cbrt(-Inf) = -Inf
    if (this.significand > 0n) return BigDecimal.POSITIVE_INFINITY;
    return BigDecimal.NEGATIVE_INFINITY;
  }

  // cbrt of negative: negate, compute cbrt, negate result
  if (this.significand < 0n) {
    return this.neg().cbrt(targetPrec).neg();
  }

  // Working precision with guard digits
  const workingPrec = targetPrec + 10;

  // Range reduction: write x = m·10^(3k) with m ∈ [1, 1000), so
  // cbrt(x) = cbrt(m)·10^k. As for sqrt, the fixed-point kernel only sees
  // the O(1) mantissa m, so tiny/huge decimal exponents neither underflow
  // the absolute-precision grid nor inflate the working bigints.
  const e = decimalExponent(this);
  const k = Math.floor(e / 3);
  const m = fromRaw(this.significand, this.exponent - 3 * k); // m ∈ [1, 1000)

  const [fp, bits] = toFixedPoint(m, workingPrec);

  // Newton iteration for cube root in fixed-point:
  // We want cbrt(v) where v = fp / scale (scale = 2^bits).
  //
  // Work with the recurrence directly:
  // x_{n+1} = (2 * x + C / x^2) / 3
  //
  // where x represents cbrt(fp/scale) * scale.
  // Derivation:
  //   We want y such that y/scale = cbrt(fp/scale)
  //   i.e., y^3 = fp * scale^2  (since (y/scale)^3 = fp/scale → y^3 = fp * scale^2)
  //
  //   Newton on f(y) = y^3 - fp*scale^2:
  //   y_{n+1} = y - f(y)/f'(y) = y - (y^3 - C) / (3*y^2)
  //           = (2*y + C / y^2) / 3
  //   where C = fp * scale^2 = fp << (2·bits)

  const C = fp << BigInt(2 * bits);

  // Seed from floating-point approximation (m ∈ [1, 1000) is always finite).
  // Number(2^bits) overflows beyond ~1023 bits, so use the bit-based seed there.
  let x: bigint;
  const numVal = m.toNumber();
  if (bits <= 1000 && Number.isFinite(numVal) && numVal > 0) {
    const scaleNum = Number(1n << BigInt(bits));
    const approx = Math.cbrt(numVal);
    if (Number.isFinite(approx) && approx > 0) {
      // Convert to fixed-point
      x = BigInt(Math.floor(approx * scaleNum));
      if (x === 0n) x = 1n;
    } else {
      x = cbrtSeed(C);
    }
  } else {
    x = cbrtSeed(C);
  }

  // Newton iteration: x_{n+1} = (2*x + C / x^2) / 3
  let prev: bigint;
  do {
    prev = x;
    const x2 = x * x;
    if (x2 === 0n) {
      x = 1n;
      break;
    }
    x = (2n * x + C / x2) / 3n;
  } while (bigintAbs(x - prev) > 1n);

  // One more iteration to refine
  {
    const next = (2n * x + C / (x * x)) / 3n;
    // Pick the value whose cube is closest to C
    const diffX = bigintAbs(x * x * x - C);
    const diffNext = bigintAbs(next * next * next - C);
    if (diffNext < diffX) x = next;
  }

  // Reattach the decimal exponent: cbrt(m)·10^k.
  const root = fromFixedPoint(x, bits, targetPrec);
  return fromRaw(root.significand, root.exponent + k);
};

// ---------- Static methods ----------

(
  BigDecimal as unknown as {
    sqrt: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).sqrt = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.sqrt(prec);
};

(
  BigDecimal as unknown as {
    cbrt: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).cbrt = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.cbrt(prec);
};

// ---------- exp ----------

BigDecimal.prototype.exp = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // Special cases
  if (this.isNaN()) return BigDecimal.NAN;

  if (!this.isFinite()) {
    // exp(+Inf) = +Inf, exp(-Inf) = 0
    if (this.significand > 0n) return BigDecimal.POSITIVE_INFINITY;
    return BigDecimal.ZERO;
  }

  // exp(0) = 1
  if (this.isZero()) return BigDecimal.ONE;

  // Fast saturation for astronomically large arguments: |x| ≥ 1e17 implies
  // |x / ln 10| > Number.MAX_SAFE_INTEGER (≈ 9.0e15), so the decimal
  // exponent of the result is not representable (see MAX_SAFE_EXPONENT).
  // Checking early avoids sizing the working precision by the magnitude.
  if (decimalExponent(this) >= 17)
    return this.significand > 0n
      ? BigDecimal.POSITIVE_INFINITY
      : BigDecimal.ZERO;

  // Range reduction: exp(x) = exp(r) · 10^k with x = k·ln(10) + r and
  // r ∈ [0, ln(10)). This keeps the value handed to the fixed-point kernel
  // O(1), so the *result* never underflows the absolute-precision grid —
  // exp(-200) ≈ 1.38e-87 is recovered as exp(0.32)·10⁻⁸⁷ instead of rounding
  // to 0. The reduction is done in exact bigint fixed-point (no cancellation).
  const magnitude = Math.max(0, this.exponent + this._digitCount());

  // The √-depth argument reduction (and its guard bits) now live inside the
  // `fpexp` kernel, so exp() is a thin caller again: pick the working precision
  // for the mod-ln(10) reduction and hand the O(1) remainder to fpexp.
  const workingPrec = targetPrec + 20 + magnitude;

  const [xFp, bits] = toFixedPoint(this, workingPrec);
  const l10 = ln10Fixed(bits);

  // k = floor(x / ln(10)); r = x − k·ln(10) ∈ [0, ln(10)).
  let k = xFp / l10;
  let rFp = xFp - k * l10;
  if (rFp < 0n) {
    k -= 1n;
    rFp += l10;
  }

  // Saturation policy: the decimal exponent of the result is k (plus an
  // O(1) correction), and the class stores exponents as JS numbers, which
  // are exact only up to Number.MAX_SAFE_INTEGER. Beyond that bound the
  // result is not representable: saturate to +Infinity (k > 0) or 0 (k < 0),
  // consistent with the exp(±Infinity) limits.
  if (k > MAX_SAFE_EXPONENT || k < -MAX_SAFE_EXPONENT)
    return k > 0n ? BigDecimal.POSITIVE_INFINITY : BigDecimal.ZERO;

  const expR = fromFixedPoint(fpexp(rFp, bits), bits, targetPrec);

  // Multiply by 10^k by shifting the decimal exponent.
  const newExp = expR.exponent + Number(k);
  if (!Number.isSafeInteger(newExp))
    return k > 0n ? BigDecimal.POSITIVE_INFINITY : BigDecimal.ZERO;
  return fromRaw(expR.significand, newExp);
};

// ---------- ln ----------

BigDecimal.prototype.ln = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // Special cases
  if (this.isNaN()) return BigDecimal.NAN;

  if (!this.isFinite()) {
    // ln(+Inf) = +Inf, ln(-Inf) = NaN
    if (this.significand > 0n) return BigDecimal.POSITIVE_INFINITY;
    return BigDecimal.NAN;
  }

  // ln(0) = -Infinity
  if (this.isZero()) return BigDecimal.NEGATIVE_INFINITY;

  // ln(negative) = NaN
  if (this.significand < 0n) return BigDecimal.NAN;

  // ln(1) = 0
  if (this.eq(1)) return BigDecimal.ZERO;

  // Range reduction: write x = m · 10^e with m ∈ [1, 10) and
  // ln(x) = ln(m) + e·ln(10). The fixed-point kernel only ever sees m, an
  // O(1) value, so a tiny x (e.g. 1e-100) no longer underflows its
  // fixed-point input to 0 — which used to return −∞ (and previously hung in
  // the sqrt-reduction loop, `fpsqrt(0) = 0`).
  const sig = this.significand; // positive and finite here
  const digits = this._digitCount();
  const e = this.exponent + digits - 1;
  const m = fromRaw(sig, -(digits - 1)); // m ∈ [1, 10)

  const eDigits = Math.abs(e).toString().length;

  // Near-1 relative-precision guard. For x → 1, ln(x) ≈ (x−1) is tiny, so the
  // result has ≈ −log10|x−1| leading zeros. The fixed-point kernel is an
  // *absolute*-precision grid (and for x just below 1 the value emerges as the
  // cancelling difference ln(m) − |e|·ln10, both ≈ ln10), so without extra
  // working precision those leading zeros eat the guard and the small result
  // loses digits — ln(1 − 1e−29) at 60 digits kept only ~57 (pre-existing,
  // present in 0.66.0 too). Size the guard to the closeness. Only x ∈ [0.1, 10)
  // can be near 1, so the extra subtraction is skipped for every other x.
  let nearOneGuard = 0;
  if (e === 0 || e === -1) {
    const xm1 = this.sub(BigDecimal.ONE, targetPrec);
    if (!xm1.isZero()) {
      const de = decimalExponent(xm1); // ≈ floor(log10|x − 1|)
      if (de < 0) nearOneGuard = -de;
    }
  }
  const workingPrec = targetPrec + 20 + eDigits + nearOneGuard;

  const [mFp, bits] = toFixedPoint(m, workingPrec);
  const l10 = ln10Fixed(bits);

  // ln(x)·scale = ln(m)·scale + e·ln(10)·scale (exact bigint arithmetic).
  const resultFp = fpln(mFp, bits) + BigInt(e) * l10;
  return fromFixedPoint(resultFp, bits, targetPrec);
};

// ---------- log(base) ----------

BigDecimal.prototype.log = function (
  base: BigDecimal | number,
  prec: number = BigDecimal.precision
): BigDecimal {
  // log_b(x) = ln(x) / ln(b)
  //
  // Computed with guard digits: each ln() rounds to the working precision,
  // and the division rounds a third time — without the guard the result was
  // off by up to ~3 ulp, and exactly-representable cases missed their exact
  // value (log10(1e-7) at precision 50 returned −6.99…97 instead of −7).
  // With the guard, an exact result at 10^-(P+8) relative error rounds to
  // the exact value. (CORRECTNESS P2 #17)
  const b = base instanceof BigDecimal ? base : new BigDecimal(base);
  const work = prec + 10;
  return this.ln(work).div(b.ln(work), work).toPrecision(prec);
};

// ---------- Static methods: exp, ln, log10 ----------

(
  BigDecimal as unknown as {
    exp: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).exp = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.exp(prec);
};

(
  BigDecimal as unknown as {
    ln: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).ln = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.ln(prec);
};

(
  BigDecimal as unknown as {
    log10: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).log10 = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.log(10, prec);
};

(
  BigDecimal as unknown as {
    log2: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).log2 = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.log(2, prec);
};

/**
 * Compute sine and cosine with one fixed-point conversion and reduction per
 * pass. Each component is rounded to `targetPrec` significant digits.
 * @internal
 */
export function sinCos(
  x: BigDecimal,
  targetPrec: number
): [sin: BigDecimal, cos: BigDecimal] {
  if (!x.isFinite()) return [BigDecimal.NAN, BigDecimal.NAN];
  if (x.isZero()) return [BigDecimal.ZERO, BigDecimal.ONE];

  const e = decimalExponent(x);
  // For tiny x, both corrections (relative for sin) are of order x².
  if (e < 0 && -2 * e >= targetPrec + 4)
    return [x.toPrecision(targetPrec), BigDecimal.ONE];

  let extra = Math.max(0, -e);
  for (let pass = 0; ; pass++) {
    const workingPrec = targetPrec + 15 + extra;
    if (e + workingPrec + 30 > MAX_PI_DIGITS)
      return [BigDecimal.NAN, BigDecimal.NAN];

    const [fp, bits] = toFixedPoint(x, workingPrec);
    const [sinFp, cosFp] = fpsincos(fp, bits);
    if (pass < 3) {
      // A component near a zero needs more absolute precision to retain its
      // significant digits. If it underflowed, its size is still unknown.
      if (sinFp === 0n || cosFp === 0n) {
        extra += targetPrec + 30;
        continue;
      }
      const loss = Math.max(
        cancellationLoss(sinFp, bits),
        cancellationLoss(cosFp, bits)
      );
      if (loss > extra + TRIG_GUARD_SLACK) {
        extra = loss + 5;
        continue;
      }
    }
    return [
      fromFixedPoint(sinFp, bits, targetPrec),
      fromFixedPoint(cosFp, bits, targetPrec),
    ];
  }
}

// ---------- sin ----------

BigDecimal.prototype.sin = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // Special cases
  if (this.isNaN()) return BigDecimal.NAN;
  if (!this.isFinite()) return BigDecimal.NAN; // sin(±Inf) = NaN
  if (this.isZero()) return BigDecimal.ZERO;

  const e = decimalExponent(this);

  // sin(x) = x·(1 − x²/6 + …): for tiny x the relative correction
  // (< x² < 10^(2e+2)) is below the precision target — the answer *is* x.
  // Without this, the absolute-precision bridge would underflow tiny x to
  // an exact (and wrong) 0.
  if (e < 0 && -2 * e >= targetPrec + 4) return this.toPrecision(targetPrec);

  // Small (but not tiny) arguments lose −e leading digits crossing the
  // absolute-precision bridge: compensate in the working precision.
  const workingPrec = targetPrec + 15 + (e < 0 ? -e : 0);

  // Huge arguments are reduced mod 2π inside fpsincos at extended precision,
  // which needs ~e extra digits of π. π is computed on demand (Chudnovsky)
  // beyond the stored table, so this only caps truly absurd magnitudes.
  if (e + workingPrec + 30 > MAX_PI_DIGITS) return BigDecimal.NAN;

  const [fp, bits] = toFixedPoint(this, workingPrec);
  const [sinFp] = fpsincos(fp, bits);
  // Near a nonzero multiple of π, reduction can cost more than the guard.
  if (e >= 0 && (sinFp === 0n || cancellationLoss(sinFp, bits) > TRIG_GUARD_SLACK))
    return sinCos(this, targetPrec)[0];
  return fromFixedPoint(sinFp, bits, targetPrec);
};

// ---------- cos ----------

BigDecimal.prototype.cos = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // Special cases
  if (this.isNaN()) return BigDecimal.NAN;
  if (!this.isFinite()) return BigDecimal.NAN; // cos(±Inf) = NaN
  if (this.isZero()) return BigDecimal.ONE;

  // π-digit budget for the mod-2π reduction of huge arguments (see sin).
  // (Tiny arguments are fine here: the result is O(1), and a fixed-point
  // input that truncates to 0 yields cos = 1, the correctly rounded value.)
  const e = decimalExponent(this);

  // Adaptive guard: near a zero of cos (x ≈ (k+½)π) the result is tiny while
  // the fixed-point grid carries only absolute precision, so the relative
  // precision is workingPrec − (−log10|cos|). A fixed 15-digit guard lost the
  // rest of the digits (cos of a 40-digit-π/2 argument @ 50 had ~22 correct);
  // instead size the guard to the measured cancellation. (NU-P1-6)
  let extra = 0;
  for (let pass = 0; ; pass++) {
    const workingPrec = targetPrec + 15 + extra;
    if (e + workingPrec + 30 > MAX_PI_DIGITS) return BigDecimal.NAN;
    const [fp, bits] = toFixedPoint(this, workingPrec);
    const [, cosFp] = fpsincos(fp, bits);
    if (cosFp === 0n) {
      // cos underflowed the grid: the argument is a zero to within the current
      // working precision. Grow the guard and retry (bounded); if it stays 0,
      // the value is below what target precision can distinguish from 0.
      if (pass >= 3) return BigDecimal.ZERO;
      extra += targetPrec + 30;
      continue;
    }
    const loss = cancellationLoss(cosFp, bits);
    if (loss <= extra + TRIG_GUARD_SLACK || pass >= 3)
      return fromFixedPoint(cosFp, bits, targetPrec);
    extra = loss + 5;
  }
};

// ---------- tan ----------

BigDecimal.prototype.tan = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // Special cases
  if (this.isNaN()) return BigDecimal.NAN;
  if (!this.isFinite()) return BigDecimal.NAN; // tan(±Inf) = NaN
  if (this.isZero()) return BigDecimal.ZERO;

  const e = decimalExponent(this);

  // tan(x) = x·(1 + x²/3 + …): tiny x rounds to x (see sin).
  if (e < 0 && -2 * e >= targetPrec + 4) return this.toPrecision(targetPrec);

  // Compensate small arguments; cap huge ones by the π-digit budget (see sin).
  const smallArg = e < 0 ? -e : 0;

  // Adaptive guard: tan cancels both near its zeros (x ≈ kπ, sin → 0) and near
  // its poles (x ≈ (k+½)π, cos → 0). In either case the relative error is
  // governed by the smaller of |sin|, |cos|, losing −log10(that) digits. A
  // fixed 15-digit guard lost the rest (tan of a 40-digit-π/2 argument @ 50 had
  // ~20 correct); size the guard to the measured cancellation instead. (NU-P1-6)
  let extra = 0;
  for (let pass = 0; ; pass++) {
    const workingPrec = targetPrec + 15 + smallArg + extra;
    if (e + workingPrec + 30 > MAX_PI_DIGITS) return BigDecimal.NAN;

    const [fp, bits] = toFixedPoint(this, workingPrec);
    const [sinFp, cosFp] = fpsincos(fp, bits);

    // tan = sin / cos; cos = 0 means we're at a pole (π/2 + nπ) → ±Infinity.
    if (cosFp === 0n) {
      // cos underflowed the grid; grow the guard to confirm it is a genuine
      // pole rather than merely a near-pole before committing to ±Infinity.
      if (pass >= 3)
        return sinFp > 0n
          ? BigDecimal.POSITIVE_INFINITY
          : BigDecimal.NEGATIVE_INFINITY;
      extra += targetPrec + 30;
      continue;
    }

    const loss = Math.max(
      sinFp === 0n ? 0 : cancellationLoss(sinFp, bits),
      cancellationLoss(cosFp, bits)
    );
    if (loss <= extra + TRIG_GUARD_SLACK || pass >= 3) {
      // Fixed-point division: (sinFp << bits) / cosFp
      const tanFp = (sinFp << BigInt(bits)) / cosFp;
      return fromFixedPoint(tanFp, bits, targetPrec);
    }
    extra = loss + 5;
  }
};

// ---------- atan ----------

BigDecimal.prototype.atan = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // Special cases
  if (this.isNaN()) return BigDecimal.NAN;
  if (this.isZero()) return BigDecimal.ZERO;

  if (!this.isFinite()) {
    // atan(+Inf) = π/2, atan(-Inf) = -π/2
    const piHalf = BigDecimal.pi(targetPrec).div(BigDecimal.TWO, targetPrec);
    if (this.significand > 0n) return piHalf;
    return piHalf.neg();
  }

  const e = decimalExponent(this);

  // atan(x) = x·(1 − x²/3 + …): tiny x rounds to x (see sin).
  if (e < 0 && -2 * e >= targetPrec + 4) return this.toPrecision(targetPrec);

  // Compensate small arguments crossing the absolute-precision bridge.
  // (Huge arguments are fine: fpatan reduces via atan(x) = π/2 − atan(1/x).)
  const workingPrec = targetPrec + 15 + (e < 0 ? -e : 0);

  const [fp, bits] = toFixedPoint(this, workingPrec);
  const atanFp = fpatan(fp, bits);
  return fromFixedPoint(atanFp, bits, targetPrec);
};

// ---------- asin ----------

BigDecimal.prototype.asin = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // Special cases
  if (this.isNaN()) return BigDecimal.NAN;
  if (!this.isFinite()) return BigDecimal.NAN; // asin(±Inf) = NaN
  if (this.isZero()) return BigDecimal.ZERO;

  // Check |x| > 1 → NaN
  const absThis = this.abs();
  const one = BigDecimal.ONE;
  if (absThis.gt(one)) return BigDecimal.NAN;

  // asin(1) = π/2, asin(-1) = -π/2
  if (absThis.eq(one)) {
    const piHalf = BigDecimal.pi(targetPrec).div(BigDecimal.TWO, targetPrec);
    return this.significand > 0n ? piHalf : piHalf.neg();
  }

  const e = decimalExponent(this);

  // asin(x) = x·(1 + x²/6 + …): tiny x rounds to x (see sin).
  if (e < 0 && -2 * e >= targetPrec + 4) return this.toPrecision(targetPrec);

  // asin(x) = atan(x / sqrt(1 - x²))
  // Compute entirely in fixed-point to avoid precision loss from chaining
  // BigDecimal operations at user-visible precision. Small arguments lose
  // −e leading digits crossing the bridge: compensate.
  const workingPrec = targetPrec + 20 + (e < 0 ? -e : 0);

  const [xFp, bits] = toFixedPoint(this, workingPrec);
  const scale = 1n << BigInt(bits); // 1.0 on the binary grid

  // x² in fixed-point
  const x2 = fpmul(xFp, xFp, bits);

  // 1 - x² in fixed-point
  const oneMinusX2 = scale - x2;

  // sqrt(1 - x²) in fixed-point
  const sqrtVal = fpsqrt(oneMinusX2, bits);

  // x / sqrt(1 - x²) in fixed-point
  const ratio = fpdiv(xFp, sqrtVal, bits);

  // atan(ratio) in fixed-point
  const result = fpatan(ratio, bits);

  return fromFixedPoint(result, bits, targetPrec);
};

// ---------- acos ----------

BigDecimal.prototype.acos = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // Special cases
  if (this.isNaN()) return BigDecimal.NAN;
  if (!this.isFinite()) return BigDecimal.NAN; // acos(±Inf) = NaN

  // Check |x| > 1 → NaN
  const absThis = this.abs();
  if (absThis.gt(BigDecimal.ONE)) return BigDecimal.NAN;

  // acos(1) = 0
  if (this.eq(1)) return BigDecimal.ZERO;

  // acos(-1) = π
  if (this.eq(-1)) return BigDecimal.pi(targetPrec);

  // The naive `acos(x) = π/2 − asin(x)` cancels catastrophically as x → ±1:
  // both terms are ≈ π/2 while the result → 0, losing −log10(result) digits
  // (acos(1−1e-40) had ~19 of 50 correct digits). Use the half-angle identity
  //   acos(x) = 2·asin(√((1−x)/2))        (x ≥ 0)
  //   acos(x) = π − 2·asin(√((1+x)/2))    (x < 0)
  // which keeps the asin argument in [0, √½] — well away from asin's own ±1
  // singularity — and computes the small result directly (no cancellation).
  // `1∓x` is an *exact* BigDecimal subtraction, so it loses nothing even when
  // x matches 1 to the full working precision. (NU-P1-5)
  const work = targetPrec + 10;
  const two = BigDecimal.TWO;
  if (this.significand >= 0n) {
    const t = BigDecimal.ONE.sub(this, work)
      ._mulToPrecision(BigDecimal.HALF, work)
      .sqrt(work);
    // Fused multiply-and-round (single rounding at targetPrec; the previous
    // mul-then-toPrecision double-rounded through the +10 guard — battery-
    // verified identical).
    return two._mulToPrecision(t.asin(work), targetPrec);
  }
  const t = BigDecimal.ONE.add(this, work)
    ._mulToPrecision(BigDecimal.HALF, work)
    .sqrt(work);
  return BigDecimal.pi(work)
    .sub(two.mul(t.asin(work)), work)
    .toPrecision(targetPrec);
};

// ---------- Static methods: sin, cos, tan, asin, acos, atan, atan2 ----------

(
  BigDecimal as unknown as {
    sin: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).sin = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.sin(prec);
};

(
  BigDecimal as unknown as {
    cos: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).cos = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.cos(prec);
};

(
  BigDecimal as unknown as {
    tan: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).tan = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.tan(prec);
};

(
  BigDecimal as unknown as {
    asin: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).asin = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.asin(prec);
};

(
  BigDecimal as unknown as {
    acos: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).acos = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.acos(prec);
};

(
  BigDecimal as unknown as {
    atan: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).atan = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.atan(prec);
};

(
  BigDecimal as unknown as {
    atan2: (y: BigDecimal | number, x: BigDecimal, prec?: number) => BigDecimal;
  }
).atan2 = function (
  y: BigDecimal | number,
  x: BigDecimal,
  prec: number = BigDecimal.precision
): BigDecimal {
  const yBd = y instanceof BigDecimal ? y : new BigDecimal(y);

  // NaN propagation
  if (yBd.isNaN() || x.isNaN()) return BigDecimal.NAN;

  const pi = BigDecimal.pi(prec);
  const piHalf = pi.div(BigDecimal.TWO, prec);

  // x = 0 cases
  if (x.isZero()) {
    if (yBd.isZero()) return BigDecimal.ZERO; // atan2(0, 0) = 0 (convention)
    if (yBd.significand > 0n) return piHalf; // atan2(+, 0) = π/2
    return piHalf.neg(); // atan2(-, 0) = -π/2
  }

  const ratio = yBd.div(x, prec);

  if (x.significand > 0n) {
    // x > 0 (including +Infinity): atan(y/x)
    return ratio.atan(prec);
  }

  // x < 0
  if (yBd.significand >= 0n) {
    // y >= 0: atan(y/x) + π
    return ratio.atan(prec).add(pi, prec);
  }

  // y < 0: atan(y/x) - π
  return ratio.atan(prec).sub(pi, prec);
};

// ---------- sinh ----------

BigDecimal.prototype.sinh = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // Special cases
  if (this.isNaN()) return BigDecimal.NAN;
  if (this.isZero()) return BigDecimal.ZERO;

  if (!this.isFinite()) {
    // sinh(+Inf) = +Inf, sinh(-Inf) = -Inf
    if (this.significand > 0n) return BigDecimal.POSITIVE_INFINITY;
    return BigDecimal.NEGATIVE_INFINITY;
  }

  const e = decimalExponent(this);

  if (e < 0) {
    // sinh(x) = x·(1 + x²/6 + …): tiny x rounds to x (see sin).
    if (-2 * e >= targetPrec + 4) return this.toPrecision(targetPrec);

    // Small x: exp(x) − exp(−x) cancels the leading 1, losing ~−e digits.
    // Raise the precision to compensate, then round back.
    const work = targetPrec - e + 5;
    const expX = this.exp(work);
    // ×HALF is exact in decimal (0.5 = 5·10⁻¹), so this is value-identical
    // to ÷2 while replacing the division machinery with a trivial ×5n; the
    // fused round also skips the intermediate normalize.
    return expX
      .sub(expX.inv(work), work)
      ._mulToPrecision(BigDecimal.HALF, targetPrec);
  }

  // Large |x|: exp(−x) is below the rounding grid once 2|x| > (p+3)·ln 10,
  // so sinh(x) = ±exp(|x|)/2 correctly rounded. Short-circuit — subtracting
  // exp(−x) from exp(x) would align exponents ~2|x|/ln 10 apart and build
  // astronomically large significands (sinh(1e9) would attempt a
  // ~10⁹-digit bigint subtraction).
  if (Math.abs(this.toNumber()) > 1.16 * (targetPrec + 3)) {
    const h = this.abs().exp(targetPrec).div(BigDecimal.TWO, targetPrec);
    return this.significand > 0n ? h : h.neg();
  }

  // sinh(x) = (exp(x) - 1/exp(x)) / 2
  // Use inv() instead of exp(-x) — a single division vs a full Taylor+squaring
  const expX = this.exp(targetPrec);
  const expNegX = expX.inv(targetPrec);
  return expX.sub(expNegX, targetPrec).div(BigDecimal.TWO, targetPrec);
};

// ---------- cosh ----------

BigDecimal.prototype.cosh = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // Special cases
  if (this.isNaN()) return BigDecimal.NAN;
  if (this.isZero()) return BigDecimal.ONE;

  if (!this.isFinite()) {
    // cosh(+Inf) = +Inf, cosh(-Inf) = +Inf (even function)
    return BigDecimal.POSITIVE_INFINITY;
  }

  // Large |x|: cosh(x) = exp(|x|)/2 correctly rounded (see sinh — avoids
  // aligning exponents ~2|x|/ln 10 apart in the addition below).
  if (Math.abs(this.toNumber()) > 1.16 * (targetPrec + 3))
    return this.abs().exp(targetPrec).div(BigDecimal.TWO, targetPrec);

  // cosh(x) = (exp(x) + 1/exp(x)) / 2
  // Use inv() instead of exp(-x) — a single division vs a full Taylor+squaring
  const expX = this.exp(targetPrec);
  const expNegX = expX.inv(targetPrec);
  return expX.add(expNegX, targetPrec).div(BigDecimal.TWO, targetPrec);
};

// ---------- tanh ----------

BigDecimal.prototype.tanh = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // Special cases
  if (this.isNaN()) return BigDecimal.NAN;
  if (this.isZero()) return BigDecimal.ZERO;

  if (!this.isFinite()) {
    // tanh(+Inf) = 1, tanh(-Inf) = -1
    if (this.significand > 0n) return BigDecimal.ONE;
    return BigDecimal.NEGATIVE_ONE;
  }

  const e = decimalExponent(this);

  if (e < 0) {
    // tanh(x) = x·(1 − x²/3 + …): tiny x rounds to x (see sin).
    if (-2 * e >= targetPrec + 4) return this.toPrecision(targetPrec);

    // Small x: exp(2x) − 1 cancels the leading 1, losing ~−e digits.
    // Raise the precision to compensate, then round back.
    const work = targetPrec - e + 5;
    const exp2x = this.mul(BigDecimal.TWO).exp(work);
    return exp2x
      .sub(BigDecimal.ONE, work)
      .div(exp2x.add(BigDecimal.ONE, work), work)
      .toPrecision(targetPrec);
  }

  // Large |x|: 1 − |tanh(x)| = 2e^(−2|x|)(1 + …) is below the rounding grid
  // once 2|x| > (p+3)·ln 10, so the result rounds to ±1. Short-circuit —
  // exp(2x) ∓ 1 would align exponents ~2|x|/ln 10 apart and build
  // astronomically large significands (tanh(1e9) would attempt a
  // ~10⁹-digit bigint subtraction).
  if (Math.abs(this.toNumber()) > 1.16 * (targetPrec + 3))
    return this.significand > 0n ? BigDecimal.ONE : BigDecimal.NEGATIVE_ONE;

  // Use (exp(2x) - 1) / (exp(2x) + 1) for better numerical stability with large x
  const exp2x = this.mul(BigDecimal.TWO).exp(targetPrec);
  return exp2x
    .sub(BigDecimal.ONE, targetPrec)
    .div(exp2x.add(BigDecimal.ONE, targetPrec), targetPrec);
};

// ---------- Static methods: sinh, cosh, tanh ----------

(
  BigDecimal as unknown as {
    sinh: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).sinh = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.sinh(prec);
};

(
  BigDecimal as unknown as {
    cosh: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).cosh = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.cosh(prec);
};

(
  BigDecimal as unknown as {
    tanh: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).tanh = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.tanh(prec);
};

// ---------- expm1 ----------

BigDecimal.prototype.expm1 = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // exp(this) − 1, accurate for small arguments (where exp(x) − 1 would lose
  // the leading digits to cancellation with 1).
  if (this.isNaN()) return BigDecimal.NAN;
  if (!this.isFinite())
    return this.significand > 0n
      ? BigDecimal.POSITIVE_INFINITY
      : BigDecimal.NEGATIVE_ONE; // expm1(−∞) = −1
  if (this.isZero()) return BigDecimal.ZERO;

  const e = decimalExponent(this);

  // expm1(x) = x + x²/2 + …: tiny x rounds to x (relative error ~x/2 ~ 10^e).
  if (e < 0 && -e >= targetPrec + 2) return this.toPrecision(targetPrec);

  if (e < 0) {
    // Small x: exp(x) ≈ 1 + x, so exp(x) − 1 cancels ~−e leading digits.
    // Raise the precision to compensate, then round back.
    const work = targetPrec - e + 5;
    return this.exp(work).sub(BigDecimal.ONE, work).toPrecision(targetPrec);
  }

  // |x| ≳ 1: the result is O(1) or larger, no cancellation.
  return this.exp(targetPrec).sub(BigDecimal.ONE, targetPrec);
};

// ---------- log1p ----------

BigDecimal.prototype.log1p = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // ln(1 + this), accurate for small arguments (where 1 + x ≈ 1).
  if (this.isNaN()) return BigDecimal.NAN;
  if (!this.isFinite())
    return this.significand > 0n
      ? BigDecimal.POSITIVE_INFINITY
      : BigDecimal.NAN;
  if (this.isZero()) return BigDecimal.ZERO;

  // 1 + x ≤ 0 → outside the domain.
  const onePlus = BigDecimal.ONE.add(this, targetPrec);
  if (onePlus.isZero()) return BigDecimal.NEGATIVE_INFINITY; // x = −1
  if (onePlus.significand < 0n) return BigDecimal.NAN; // x < −1

  const e = decimalExponent(this);

  // log1p(x) = x − x²/2 + …: tiny x rounds to x.
  if (e < 0 && -e >= targetPrec + 2) return this.toPrecision(targetPrec);

  if (e < 0) {
    // Small x: ln(1 + x) ≈ x but 1 + x ≈ 1, so ln loses ~−e leading digits.
    // (Forming 1 + x is exact; the loss is in resolving ln near 1.) Compensate.
    const work = targetPrec - e + 5;
    return BigDecimal.ONE.add(this, work).ln(work).toPrecision(targetPrec);
  }

  return BigDecimal.ONE.add(this, targetPrec).ln(targetPrec);
};

// ---------- asinh ----------

BigDecimal.prototype.asinh = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // asinh(x) = sign(x) · ln(|x| + sqrt(x² + 1)). Odd function; |x| keeps the
  // logarithm's argument ≥ 1 so the sum never cancels.
  if (this.isNaN()) return BigDecimal.NAN;
  if (this.isZero()) return BigDecimal.ZERO;
  if (!this.isFinite())
    return this.significand > 0n
      ? BigDecimal.POSITIVE_INFINITY
      : BigDecimal.NEGATIVE_INFINITY;

  const negative = this.significand < 0n;
  const t = this.abs();
  const e = decimalExponent(this);

  // asinh(x) = x − x³/6 + …: tiny x rounds to x.
  if (e < 0 && -2 * e >= targetPrec + 4) return this.toPrecision(targetPrec);

  const compute = (p: number): BigDecimal =>
    t.add(t.mul(t).add(BigDecimal.ONE, p).sqrt(p), p).ln(p);

  let result: BigDecimal;
  if (e < 0) {
    // Small x: ln(|x| + sqrt(x²+1)) = ln(1 + x + …) ≈ x near 1 — compensate.
    result = compute(targetPrec - e + 5).toPrecision(targetPrec);
  } else {
    result = compute(targetPrec);
  }
  return negative ? result.neg() : result;
};

// ---------- acosh ----------

BigDecimal.prototype.acosh = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // acosh(x) = 2·asinh(sqrt((x−1)/2)) for x ≥ 1. This form is stable near x = 1
  // (the naive ln(x + sqrt(x²−1)) loses precision there); asinh supplies its
  // own small/large-argument handling.
  if (this.isNaN()) return BigDecimal.NAN;
  if (!this.isFinite())
    return this.significand > 0n
      ? BigDecimal.POSITIVE_INFINITY
      : BigDecimal.NAN;

  // Domain: x ≥ 1.
  if (this.lt(BigDecimal.ONE)) return BigDecimal.NAN;
  if (this.eq(1)) return BigDecimal.ZERO;

  const t = this.sub(BigDecimal.ONE, targetPrec)
    .div(BigDecimal.TWO, targetPrec)
    .sqrt(targetPrec);
  return BigDecimal.TWO.mul(t.asinh(targetPrec));
};

// ---------- atanh ----------

BigDecimal.prototype.atanh = function (
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // atanh(x) = ½·ln((1+x)/(1−x)) for |x| < 1.
  if (this.isNaN()) return BigDecimal.NAN;
  if (!this.isFinite()) return BigDecimal.NAN; // |±∞| > 1
  if (this.isZero()) return BigDecimal.ZERO;

  const abs = this.abs();
  if (abs.eq(1))
    return this.significand > 0n
      ? BigDecimal.POSITIVE_INFINITY
      : BigDecimal.NEGATIVE_INFINITY;
  if (abs.gt(BigDecimal.ONE)) return BigDecimal.NAN;

  const e = decimalExponent(this); // < 0 since |x| < 1

  // atanh(x) = x + x³/3 + …: tiny x rounds to x.
  if (-2 * e >= targetPrec + 4) return this.toPrecision(targetPrec);

  // ln((1+x)/(1−x)) ≈ 2x near 1 for small x — compensate the cancellation.
  const work = targetPrec - e + 5;
  const ratio = BigDecimal.ONE.add(this, work).div(
    BigDecimal.ONE.sub(this, work),
    work
  );
  // ×HALF (exact in decimal) replaces ÷2; fused single round to targetPrec.
  return ratio.ln(work)._mulToPrecision(BigDecimal.HALF, targetPrec);
};

// ---------- nthRoot ----------

BigDecimal.prototype.nthRoot = function (
  n: number,
  targetPrec: number = BigDecimal.precision
): BigDecimal {
  // x^(1/n) for integer n. Negative x is allowed when n is odd.
  if (this.isNaN() || !Number.isInteger(n) || n === 0) return BigDecimal.NAN;
  if (n === 1) return this;
  if (n === 2) return this.sqrt(targetPrec);
  if (n === 3) return this.cbrt(targetPrec);
  if (n < 0) return this.nthRoot(-n, targetPrec).inv(targetPrec);

  // n ≥ 4 (positive integer)
  if (this.isZero()) return BigDecimal.ZERO;
  if (!this.isFinite()) {
    if (this.significand > 0n) return BigDecimal.POSITIVE_INFINITY;
    return n % 2 === 0 ? BigDecimal.NAN : BigDecimal.NEGATIVE_INFINITY;
  }
  if (this.significand < 0n) {
    if (n % 2 === 0) return BigDecimal.NAN; // even root of a negative
    return this.neg().nthRoot(n, targetPrec).neg();
  }

  // Positive base: x^(1/n) = exp(ln(x)/n), with a few guard digits.
  const work = targetPrec + 8;
  const r = this.ln(work).div(new BigDecimal(n), work).exp(work);
  return r.toPrecision(targetPrec);
};

// ---------- Static methods: asinh, acosh, atanh, expm1, log1p, nthRoot ----------

(
  BigDecimal as unknown as {
    asinh: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).asinh = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.asinh(prec);
};

(
  BigDecimal as unknown as {
    acosh: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).acosh = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.acosh(prec);
};

(
  BigDecimal as unknown as {
    atanh: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).atanh = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.atanh(prec);
};

(
  BigDecimal as unknown as {
    expm1: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).expm1 = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.expm1(prec);
};

(
  BigDecimal as unknown as {
    log1p: (x: BigDecimal, prec?: number) => BigDecimal;
  }
).log1p = function (x: BigDecimal, prec?: number): BigDecimal {
  return x.log1p(prec);
};

(
  BigDecimal as unknown as {
    nthRoot: (x: BigDecimal, n: number, prec?: number) => BigDecimal;
  }
).nthRoot = function (x: BigDecimal, n: number, prec?: number): BigDecimal {
  return x.nthRoot(n, prec);
};

// ---------- Internal helpers ----------

/**
 * Bit-based seed for cbrt: approximate the integer cube root of `C`
 * (= fp · scale², the Newton target) when Number(C) overflows to Infinity.
 *
 * Extract the top ~51 bits of C, compute cbrt in float64, then scale the
 * result back by 2^(shift/3).
 */
function cbrtSeed(C: bigint): bigint {
  const bl = bitLength(C);
  if (bl <= 1023) {
    const s = Math.cbrt(Number(C));
    if (Number.isFinite(s) && s >= 1) return BigInt(Math.floor(s));
  }
  // C ≈ lead · 2^shift with lead ~51-bit. cbrt(C) ≈ cbrt(lead) · 2^(shift/3).
  const shift = bl - 51; // > 0 here
  const lead = Number(C >> BigInt(shift));
  let fs = Math.cbrt(lead);
  const third = Math.floor(shift / 3);
  const remainder = shift % 3;
  if (remainder === 1) fs *= 1.2599210498948732; // 2^(1/3)
  if (remainder === 2) fs *= 1.5874010519681994; // 2^(2/3)
  const seed = BigInt(Math.round(fs)) << BigInt(third);
  return seed > 0n ? seed : 1n;
}
