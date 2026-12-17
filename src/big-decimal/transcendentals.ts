/**
 * Transcendental / irrational operations for BigDecimal.
 *
 * This module attaches `sqrt()` and `cbrt()` to BigDecimal.prototype
 * via declaration merging. It is imported for side effects in index.ts.
 */

import { BigDecimal, decimalSqrt, fromRaw } from './big-decimal.js';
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

  // The upper binary exponent estimates the decimal decade to within
  // one. Keep at least one extra digit, truncating the magnitude so a
  // value just below a midpoint cannot round onto it (CE-3384).
  const decade = Math.floor((bitLength(absFp) - bits) * LOG10_2);
  const places = targetPrecision + 1 - decade;
  const scaled =
    places >= 0
      ? (absFp * pow10(places)) >> B
      : absFp / (pow10(-places) << B);

  // The discarded fraction cannot change which side of the integer
  // half-divisor we are on. Round once, with ties away from zero.
  const drop = bigintDigits(scaled) - targetPrecision;
  const divisor = pow10(drop);
  const rounded = (scaled + divisor / 2n) / divisor;
  return fromRaw(negative ? -rounded : rounded, drop - places);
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
 * The base guard is 15 digits. The conversion in `fromFixedPoint` needs
 * one extra decimal digit. Keep at least 10 guard digits and let the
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
// logarithm runs only when a higher precision is requested.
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
  return decimalSqrt(this, targetPrec, 'nearest');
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

  // Split off the multiple of three before adjusting for precision.
  // Use % for the remainder since 3 * third can be outside the safe
  // integer range even when the input exponent is safe.
  const third = Math.floor(this.exponent / 3);
  const remainder = ((this.exponent % 3) + 3) % 3;
  const offset = Math.ceil((this._digitCount() + remainder) / 3) - targetPrec;
  const scale = remainder - 3 * offset;

  // On the result grid, floor(2 cbrt(x)) = floor(cbrt(floor(8x))).
  // Its low bit decides rounding, including exact ties, without ever
  // approximating the input on a binary fixed-point grid.
  const eight = bigintAbs(this.significand) << 3n;
  const n = scale >= 0 ? eight * pow10(scale) : eight / pow10(-scale);
  const a = approximateCubeRoot(n, bitLength(n));
  const twice = a * a * a > n ? a - 1n : a;
  const root = (twice + 1n) >> 1n;
  return fromRaw(this.significand < 0n ? -root : root, third + offset);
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
  // Avoid computing ln(10) on a cold cache for inputs in [1, 10).
  let resultFp = fpln(mFp, bits);
  if (e !== 0) resultFp += BigInt(e) * ln10Fixed(bits);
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
 * Resolve the requested components on a shared fixed-point grid. Tangent
 * needs both because its relative error is governed by the smaller component.
 * Return undefined if the π-digit budget cannot resolve the result.
 */
function fixedPointSinCos(
  x: BigDecimal,
  e: number,
  targetPrec: number,
  components: 'sin' | 'cos' | 'both'
): [sin: bigint, cos: bigint, bits: number] | undefined {
  // Small arguments lose −e digits in sine when converted to fixed-point.
  // The initial compensation suffices for scalar sine when |x| < 1.
  const smallArg = components === 'cos' ? 0 : Math.max(0, -e);
  const checkSin = components === 'both' || (components === 'sin' && e >= 0);
  const checkCos = components !== 'sin';
  const basePrec = targetPrec + 15 + smallArg;
  // Reduction of a large argument needs about e extra digits of π.
  const maxExtra = MAX_PI_DIGITS - e - 30 - basePrec;
  let extra = 0;
  while (extra <= maxExtra) {
    const [fp, bits] = toFixedPoint(x, basePrec + extra);
    const [sinFp, cosFp] = fpsincos(fp, bits);

    // A finite nonzero decimal cannot be a root of either function.
    // If a requested component is zero on the grid, its size is unknown.
    let nextExtra = extra + targetPrec + 30;
    if ((!checkSin || sinFp !== 0n) && (!checkCos || cosFp !== 0n)) {
      const loss = Math.max(
        checkSin ? cancellationLoss(sinFp, bits) : 0,
        checkCos ? cancellationLoss(cosFp, bits) : 0
      );
      if (loss <= smallArg + extra + TRIG_GUARD_SLACK)
        return [sinFp, cosFp, bits];
      nextExtra = loss - smallArg + 5;
    }
    if (extra === maxExtra) break;
    extra = Math.min(maxExtra, Math.max(2 * extra, nextExtra));
  }
  return undefined;
}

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

  const result = fixedPointSinCos(x, e, targetPrec, 'both');
  if (!result) return [BigDecimal.NAN, BigDecimal.NAN];
  const [sinFp, cosFp, bits] = result;
  return [
    fromFixedPoint(sinFp, bits, targetPrec),
    fromFixedPoint(cosFp, bits, targetPrec),
  ];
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

  const result = fixedPointSinCos(this, e, targetPrec, 'sin');
  if (!result) return BigDecimal.NAN;
  const [sinFp, , bits] = result;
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

  const result = fixedPointSinCos(
    this,
    decimalExponent(this),
    targetPrec,
    'cos'
  );
  if (!result) return BigDecimal.NAN;
  const [, cosFp, bits] = result;
  return fromFixedPoint(cosFp, bits, targetPrec);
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

  const result = fixedPointSinCos(this, e, targetPrec, 'both');
  if (!result) return BigDecimal.NAN;
  const [sinFp, cosFp, bits] = result;
  const tanFp = (sinFp << BigInt(bits)) / cosFp;
  return fromFixedPoint(tanFp, bits, targetPrec);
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
    const piHalf = BigDecimal.pi(targetPrec + 10).div(
      BigDecimal.TWO,
      targetPrec
    );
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

  // Stay on the fixed-point path while 1 − x² loses at most 16 bits.
  // Closer to either endpoint, use acos(|x|), whose half-angle formula
  // takes the square root of the decimal gap before converting to fixed point.
  if (oneMinusX2 < scale >> 16n) {
    const work = targetPrec + 10;
    const piHalf = BigDecimal.pi(work).div(BigDecimal.TWO, work);
    const result = piHalf.sub(absThis.acos(work), work).toPrecision(targetPrec);
    return this.significand > 0n ? result : result.neg();
  }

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

/** An integer strictly within one unit of the cube root of positive n. */
function approximateCubeRoot(n: bigint, bits: number): bigint {
  // The root fits in 42 bits, leaving ample precision for rounding.
  if (bits <= 126) return BigInt(Math.round(Math.cbrt(Number(n))));

  // Drop 3k low bits. Restoring them gives x = a·2^k within 2^k of
  // y = cbrt(n), since the integer bounds (a ± 1)^3 still bracket n
  // after scaling. The high root is at least 2^(k+1), so x >= 2^(2k+1).
  // One Newton step overshoots by (x-y)^2 (2+y/x)/(3x) < 1.
  // Floor that step, dividing by a² instead of the full x².
  const k = Math.floor((bits - 4) / 6);
  const a = approximateCubeRoot(n >> BigInt(3 * k), bits - 3 * k);
  return ((a << BigInt(k + 1)) + (n >> BigInt(2 * k)) / (a * a)) / 3n;
}
