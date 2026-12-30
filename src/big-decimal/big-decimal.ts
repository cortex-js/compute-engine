/**
 * BigDecimal: an arbitrary-precision decimal type.
 *
 * Value = significand * 10^exponent
 *
 * The representation is always normalized: trailing zeros in the significand
 * are stripped and the exponent adjusted accordingly.
 *
 * Special values:
 *  - NaN:       { significand: 0n, exponent: NaN }
 *  - +Infinity: { significand: 1n, exponent: Infinity }
 *  - -Infinity: { significand: -1n, exponent: Infinity }
 */

import {
  bigintDigits,
  pow10,
  PI_DIGITS,
  piChudnovskyDecimal,
  bigintSqrt,
} from './utils.js';

/** Directed rounding direction: toward −∞ (`floor`) or +∞ (`ceiling`). */
export type RoundDir = 'floor' | 'ceiling';

export { PI_DIGITS };

// NaN typed as a cmp result. NaN fails all === checks, so callers that do
// cmp(x) === 0, === -1, === 1 naturally get false without special handling.
const NAN_CMP = NaN as unknown as -1 | 0 | 1;

export class BigDecimal {
  /** Working precision (significant digits) for inexact operations like division. */
  static precision: number = 50;

  // ---------- Static constants ----------

  static readonly ZERO: BigDecimal = Object.freeze(
    Object.assign(Object.create(BigDecimal.prototype), {
      _digits: 1, // single-digit significand; pre-seeded so `_digitCount` needs no frozen-guard
      significand: 0n,
      exponent: 0,
    })
  );
  static readonly ONE: BigDecimal = Object.freeze(
    Object.assign(Object.create(BigDecimal.prototype), {
      _digits: 1, // single-digit significand; pre-seeded so `_digitCount` needs no frozen-guard
      significand: 1n,
      exponent: 0,
    })
  );
  static readonly TWO: BigDecimal = Object.freeze(
    Object.assign(Object.create(BigDecimal.prototype), {
      _digits: 1, // single-digit significand; pre-seeded so `_digitCount` needs no frozen-guard
      significand: 2n,
      exponent: 0,
    })
  );
  static readonly NEGATIVE_ONE: BigDecimal = Object.freeze(
    Object.assign(Object.create(BigDecimal.prototype), {
      _digits: 1, // single-digit significand; pre-seeded so `_digitCount` needs no frozen-guard
      significand: -1n,
      exponent: 0,
    })
  );
  static readonly HALF: BigDecimal = Object.freeze(
    Object.assign(Object.create(BigDecimal.prototype), {
      _digits: 1, // single-digit significand; pre-seeded so `_digitCount` needs no frozen-guard
      significand: 5n,
      exponent: -1,
    })
  );
  static readonly NAN: BigDecimal = Object.freeze(
    Object.assign(Object.create(BigDecimal.prototype), {
      _digits: 1, // single-digit significand; pre-seeded so `_digitCount` needs no frozen-guard
      significand: 0n,
      exponent: NaN,
    })
  );
  static readonly POSITIVE_INFINITY: BigDecimal = Object.freeze(
    Object.assign(Object.create(BigDecimal.prototype), {
      _digits: 1, // single-digit significand; pre-seeded so `_digitCount` needs no frozen-guard
      significand: 1n,
      exponent: Infinity,
    })
  );
  static readonly NEGATIVE_INFINITY: BigDecimal = Object.freeze(
    Object.assign(Object.create(BigDecimal.prototype), {
      _digits: 1, // single-digit significand; pre-seeded so `_digitCount` needs no frozen-guard
      significand: -1n,
      exponent: Infinity,
    })
  );

  /** Full-precision PI (1100+ digits) */
  private static _piFullPrecision: BigDecimal | null = null;
  /** PI rounded to working precision */
  private static _piCache: BigDecimal | null = null;
  private static _piCachePrecision: number = 0;
  /** The value of π with the most digits that the Chudnovsky computation
   *  gave (beyond the length of `PI_DIGITS`), not rounded, or `null`, and
   *  the number of digits that it was computed for. The number is stored:
   *  the digit count of the value is smaller when its last digits are 0. */
  private static _piComputed: BigDecimal | null = null;
  private static _piComputedDigits: number = 0;

  /** Euler–Mascheroni constant γ, computed on demand (see EULER_GAMMA). */
  private static _eulerGammaCache: BigDecimal | null = null;
  private static _eulerGammaCachePrecision: number = 0;

  /** π to the working precision: `pi(BigDecimal.precision)`. */
  static get PI(): BigDecimal {
    return BigDecimal.pi(BigDecimal.precision);
  }

  /**
   * π to `prec` significant digits (default `BigDecimal.precision`), plus 4
   * guard digits for intermediate computations.
   */
  static pi(prec: number = BigDecimal.precision): BigDecimal {
    // Return PI with guard digits for intermediate computation accuracy.
    if (BigDecimal._piCache !== null && BigDecimal._piCachePrecision === prec)
      return BigDecimal._piCache;

    const need = prec + 4; // guard digits
    let pi: BigDecimal;
    if (need + 1 <= PI_DIGITS.length) {
      // Fast path: the hardcoded table covers this precision.
      if (BigDecimal._piFullPrecision === null) {
        BigDecimal._piFullPrecision = new BigDecimal(
          PI_DIGITS[0] + '.' + PI_DIGITS.slice(1)
        );
      }
      pi = BigDecimal._piFullPrecision.toPrecision(need);
    } else if (
      BigDecimal._piComputed !== null &&
      BigDecimal._piComputedDigits >= need + 4
    ) {
      // A value computed earlier with at least as many digits. The cache
      // above keeps one precision only, and the special-function kernels
      // read π at the working precision and at the working precision plus
      // their guard digits by turns: without this value, each change of the
      // precision computed π again. The value is kept as the computation
      // gave it, not rounded, so it is rounded only once here.
      pi = BigDecimal._piComputed.toPrecision(need);
    } else {
      // Beyond the table: compute on demand via Chudnovsky binary splitting.
      const extra = need + 4;
      const computed = fromRaw(piChudnovskyDecimal(extra), -extra);
      BigDecimal._piComputed = computed;
      BigDecimal._piComputedDigits = extra;
      pi = computed.toPrecision(need);
    }
    BigDecimal._piCache = pi;
    BigDecimal._piCachePrecision = prec;
    return pi;
  }

  /** γ to the working precision: `eulerGamma(BigDecimal.precision)`. */
  static get EULER_GAMMA(): BigDecimal {
    return BigDecimal.eulerGamma(BigDecimal.precision);
  }

  /**
   * The Euler–Mascheroni constant γ to `prec` significant digits (default
   * `BigDecimal.precision`).
   *
   * Computed on demand via the Brent–McMillan algorithm (see
   * `computeEulerGamma`) and cached at the highest precision requested; lower
   * requests round the cached value down. Unlike a hardcoded digit literal,
   * this honors any precision (the prior 858-digit literal capped
   * γ-dependent results — see ROADMAP B12).
   */
  static eulerGamma(prec: number = BigDecimal.precision): BigDecimal {
    if (
      BigDecimal._eulerGammaCache !== null &&
      BigDecimal._eulerGammaCachePrecision >= prec
    )
      return BigDecimal._eulerGammaCache.toPrecision(prec);

    const g = computeEulerGamma(prec);
    BigDecimal._eulerGammaCache = g;
    BigDecimal._eulerGammaCachePrecision = prec;
    return g;
  }

  readonly significand: bigint;
  readonly exponent: number;

  /** Lazily-cached decimal digit count of |significand| (see `_digitCount`). */
  private _digits?: number;

  /**
   * Number of decimal digits in |significand|, computed once and cached on this
   * immutable value. `toPrecision`, `cmp`, `div`, `pow`, `ln` etc. all re-derive
   * the order of magnitude from the (unchanging) significand; caching turns the
   * O(log n) bigint `bigintDigits` count into an O(1) reuse.
   *
   * The frozen static constants (`ZERO`, `ONE`, …) can't take the cache write,
   * so they recompute — trivially, since they are all single-digit.
   * @internal
   */
  _digitCount(): number {
    // The frozen static constants pre-seed `_digits` (see their definitions), so
    // the cache-write below is only ever reached on non-frozen, mutable
    // instances — no `Object.isFrozen` guard needed on this hot miss path.
    return this._digits ?? (this._digits = bigintDigits(this.significand));
  }

  constructor(value: string | number | bigint | BigDecimal) {
    if (value instanceof BigDecimal) {
      this.significand = value.significand;
      this.exponent = value.exponent;
      return;
    }

    if (typeof value === 'bigint') {
      [this.significand, this.exponent] = normalize(value, 0);
      return;
    }

    if (typeof value === 'number') {
      [this.significand, this.exponent] = fromNumber(value);
      return;
    }

    // string
    [this.significand, this.exponent] = fromString(value);
  }

  // ---------- State checks ----------

  /** True when this value represents NaN. */
  isNaN(): boolean {
    return Number.isNaN(this.exponent);
  }

  /** True when significand is 0 and the value is not NaN. */
  isZero(): boolean {
    // Normalized zero is always {0n, 0}. NaN has sig=0n but exp=NaN,
    // so checking exp===0 excludes NaN without a separate isNaN() call.
    return this.exponent === 0 && this.significand === 0n;
  }

  /** True when the exponent is finite (not NaN, not +/-Infinity). */
  isFinite(): boolean {
    return Number.isFinite(this.exponent);
  }

  /** True when the value represents a mathematical integer (exponent >= 0) and is finite. */
  isInteger(): boolean {
    return this.isFinite() && this.exponent >= 0;
  }

  /** True when significand > 0 (including positive infinity). */
  isPositive(): boolean {
    return this.significand > 0n;
  }

  /** True when significand < 0 (including negative infinity). */
  isNegative(): boolean {
    return this.significand < 0n;
  }

  // ---------- Comparison methods ----------

  /**
   * Compare this value with another.
   * Returns -1 if this < other, 0 if equal, 1 if this > other, NaN if either is NaN.
   */
  cmp(other: BigDecimal | number): -1 | 0 | 1 {
    if (typeof other === 'number') {
      if (Number.isNaN(other)) return NAN_CMP;
      const thisExp = this.exponent;
      if (Number.isNaN(thisExp)) return NAN_CMP;
      if (other === 0) {
        if (this.significand === 0n) return 0;
        return this.significand > 0n ? 1 : -1;
      }
      if (!Number.isFinite(thisExp)) {
        if (other === Infinity) return this.significand > 0n ? 0 : -1;
        if (other === -Infinity) return this.significand < 0n ? 0 : 1;
        return this.significand > 0n ? 1 : -1;
      }
      if (this.significand === 0n) return other > 0 ? -1 : 1;
      // Fast-path: other is ±Infinity, this is finite and non-zero
      if (other === Infinity) return -1;
      if (other === -Infinity) return 1;
      // Different signs
      if (this.significand > 0n !== other > 0)
        return this.significand > 0n ? 1 : -1;
      // Small safe integer with non-negative exponent: compare directly
      if (Number.isInteger(other) && thisExp >= 0 && thisExp <= 15) {
        const thisVal = this.significand * pow10(thisExp);
        const otherVal = BigInt(other);
        if (thisVal < otherVal) return -1;
        if (thisVal > otherVal) return 1;
        return 0;
      }
      other = new BigDecimal(other);
    }

    // Fast path: both finite, non-NaN, non-zero (the overwhelmingly common case)
    const thisExp = this.exponent;
    const otherExp = other.exponent;
    const thisSig = this.significand;
    const otherSig = other.significand;

    // NaN check — exponent is NaN only for NaN values
    if (thisExp !== thisExp || otherExp !== otherExp) return NAN_CMP;

    // Finite check (handles both Infinity and NaN exponents)
    if (!Number.isFinite(thisExp) || !Number.isFinite(otherExp)) {
      if (!Number.isFinite(thisExp) && !Number.isFinite(otherExp)) {
        if (thisSig === otherSig) return 0;
        return thisSig > otherSig ? 1 : -1;
      }
      if (!Number.isFinite(thisExp)) return thisSig > 0n ? 1 : -1;
      return otherSig > 0n ? -1 : 1;
    }

    // Zero checks
    if (thisSig === 0n) {
      if (otherSig === 0n) return 0;
      return otherSig > 0n ? -1 : 1;
    }
    if (otherSig === 0n) return thisSig > 0n ? 1 : -1;

    // Different signs
    if (thisSig > 0n && otherSig < 0n) return 1;
    if (thisSig < 0n && otherSig > 0n) return -1;

    // Same exponent: direct significand comparison (avoids bigintDigits)
    if (thisExp === otherExp) {
      if (thisSig < otherSig) return -1;
      if (thisSig > otherSig) return 1;
      return 0;
    }

    // Same sign, different exponent: compare by order of magnitude
    const thisDigits = this._digitCount();
    const otherDigits = other._digitCount();

    const thisMag = thisDigits + thisExp;
    const otherMag = otherDigits + otherExp;

    if (thisMag !== otherMag) {
      const sign = thisSig > 0n ? 1 : -1;
      return (thisMag > otherMag ? sign : -sign) as -1 | 0 | 1;
    }

    // Same order of magnitude: align exponents and compare significands
    let aSig = thisSig;
    let bSig = otherSig;
    const diff = Math.abs(thisExp - otherExp);

    if (diff > 1000) {
      const aDigits = thisDigits; // already computed above
      const bDigits = otherDigits;
      const target = Math.max(aDigits, bDigits) + 1;
      if (aDigits < target) aSig = aSig * pow10(target - aDigits);
      if (bDigits < target) bSig = bSig * pow10(target - bDigits);
    } else if (thisExp < otherExp) {
      bSig = bSig * pow10(diff);
    } else {
      aSig = aSig * pow10(diff);
    }

    if (aSig < bSig) return -1;
    if (aSig > bSig) return 1;
    return 0;
  }

  /**
   * Returns true if this value equals other.
   * NaN === NaN → false (standard NaN semantics).
   */
  eq(other: BigDecimal | number): boolean {
    if (typeof other === 'number') {
      // The 0/1/-1 fast paths use exponent===0 which excludes NaN (exp=NaN).
      if (other === 0) return this.significand === 0n && this.exponent === 0;
      if (other === 1) return this.significand === 1n && this.exponent === 0;
      if (other === -1) return this.significand === -1n && this.exponent === 0;
      // Integer fast path: compare directly when possible
      if (
        Number.isInteger(other) &&
        Number.isFinite(this.exponent) &&
        this.exponent >= 0 &&
        this.exponent <= 15
      ) {
        return this.significand * pow10(this.exponent) === BigInt(other);
      }
      // cmp returns NaN for NaN inputs, so NaN === 0 → false (correct)
      return this.cmp(other) === 0;
    }
    // Both normalized → equal values have identical (significand, exponent)
    // NaN: exponent is NaN, and NaN !== NaN, so the === check returns false
    return (
      this.significand === other.significand && this.exponent === other.exponent
    );
  }

  /** Returns true if this value is strictly less than other. */
  lt(other: BigDecimal | number): boolean {
    return this.cmp(other) === -1;
  }

  /** Returns true if this value is less than or equal to other. */
  lte(other: BigDecimal | number): boolean {
    // cmp returns NaN for NaN inputs; NaN !== -1 and NaN !== 0, so result is false
    const c = this.cmp(other);
    return c === -1 || c === 0;
  }

  /** Returns true if this value is strictly greater than other. */
  gt(other: BigDecimal | number): boolean {
    return this.cmp(other) === 1;
  }

  /** Returns true if this value is greater than or equal to other. */
  gte(other: BigDecimal | number): boolean {
    // cmp returns NaN for NaN inputs; NaN !== 1 and NaN !== 0, so result is false
    const c = this.cmp(other);
    return c === 1 || c === 0;
  }

  // ---------- Arithmetic methods ----------

  /**
   * Add this value to another.
   * Aligns exponents, adds significands. The result is exact while the
   * smaller operand is at most `maxAlignedGap()` digits (a million, or more
   * at a very high working precision) below the last digit of the larger
   * one. Past that gap the exact sum needs a significand of the size of the
   * gap, which a bigint cannot hold for `1 + 10^(−10¹⁵)` ("Maximum BigInt
   * size exceeded"), so the sum is then the bounded sum of `addBounded()`:
   * it rounds as the exact sum does at every precision up to the limit of
   * `addBounded()` (at least 10,000 digits and 4 times the working
   * precision). For a value that is an approximation at the working
   * precision, `addBounded()` avoids building a significand of the size of
   * the exponent gap. The working precision of these limits is `prec`
   * (default `BigDecimal.precision`).
   */
  add(other: BigDecimal | number, prec?: number): BigDecimal {
    if (typeof other === 'number') other = new BigDecimal(other);

    const thisExp = this.exponent;
    const otherExp = other.exponent;

    // NaN/Infinity: exponents are NaN or ±Infinity; finite exponents go to fast path
    if (Number.isFinite(thisExp) && Number.isFinite(otherExp)) {
      // A zero has the exponent 0: aligning it with `10^n` would build an
      // n-digit significand.
      if (other.significand === 0n) return this;
      if (this.significand === 0n) return other;
      if (thisExp === otherExp)
        return fromRaw(this.significand + other.significand, thisExp);
      prec ??= BigDecimal.precision;
      return alignedSum(this, other, maxAlignedGap(prec), maxExactGap(prec));
    }

    // Slow path: handle NaN, Infinity
    if (thisExp !== thisExp || otherExp !== otherExp) return BigDecimal.NAN;

    const thisInf = !Number.isFinite(thisExp);
    const otherInf = !Number.isFinite(otherExp);
    if (thisInf && otherInf) {
      if (this.significand !== other.significand) return BigDecimal.NAN;
      return this.significand > 0n
        ? BigDecimal.POSITIVE_INFINITY
        : BigDecimal.NEGATIVE_INFINITY;
    }
    if (thisInf)
      return this.significand > 0n
        ? BigDecimal.POSITIVE_INFINITY
        : BigDecimal.NEGATIVE_INFINITY;
    return other.significand > 0n
      ? BigDecimal.POSITIVE_INFINITY
      : BigDecimal.NEGATIVE_INFINITY;
  }

  /**
   * Subtract other from this.
   * Aligns exponents, subtracts significands. The result is exact up to the
   * exponent gap of `add()`, and bounded as in `add()` past it (`prec` as in
   * `add()`).
   */
  sub(other: BigDecimal | number, prec?: number): BigDecimal {
    if (typeof other === 'number') other = new BigDecimal(other);

    const thisExp = this.exponent;
    const otherExp = other.exponent;

    if (Number.isFinite(thisExp) && Number.isFinite(otherExp)) {
      if (other.significand === 0n) return this;
      if (this.significand === 0n) return other.neg();
      if (thisExp === otherExp)
        return fromRaw(this.significand - other.significand, thisExp);
      prec ??= BigDecimal.precision;
      return alignedSum(
        this,
        other.neg(),
        maxAlignedGap(prec),
        maxExactGap(prec)
      );
    }

    // Slow path: handle NaN, Infinity
    if (thisExp !== thisExp || otherExp !== otherExp) return BigDecimal.NAN;

    const thisInf = !Number.isFinite(thisExp);
    const otherInf = !Number.isFinite(otherExp);
    if (thisInf && otherInf) {
      if (this.significand === other.significand) return BigDecimal.NAN;
      return this.significand > 0n
        ? BigDecimal.POSITIVE_INFINITY
        : BigDecimal.NEGATIVE_INFINITY;
    }
    if (thisInf)
      return this.significand > 0n
        ? BigDecimal.POSITIVE_INFINITY
        : BigDecimal.NEGATIVE_INFINITY;
    return other.significand > 0n
      ? BigDecimal.NEGATIVE_INFINITY
      : BigDecimal.POSITIVE_INFINITY;
  }

  /**
   * The sum `this + other` for values that are approximations at the working
   * precision. It is `add()`, except when the smaller operand is more than
   * `maxExactGap()` digits below the last digit of the larger one: then the
   * exact sum would need a significand of the size of that gap (a billion
   * digits for `10^(10⁹) + 1`, more than a bigint can hold), and
   * `alignedSum()` gives a sum that rounds as the exact one does at every
   * precision up to that gap. Not for a caller that needs the exact digits
   * of a sum: `(10^20000 + 1) − 10^20000` with `addBounded`/`subBounded` is
   * not `1`.
   */
  addBounded(
    other: BigDecimal | number,
    prec: number = BigDecimal.precision
  ): BigDecimal {
    if (typeof other === 'number') other = new BigDecimal(other);
    if (
      !Number.isFinite(this.exponent) ||
      !Number.isFinite(other.exponent) ||
      this.significand === 0n ||
      other.significand === 0n ||
      this.exponent === other.exponent
    )
      return this.add(other, prec);
    return alignedSum(this, other, maxExactGap(prec));
  }

  /** `this − other`, with the bound of `addBounded()`. */
  subBounded(
    other: BigDecimal | number,
    prec: number = BigDecimal.precision
  ): BigDecimal {
    if (typeof other === 'number') other = new BigDecimal(other);
    return this.addBounded(other.neg(), prec);
  }

  /**
   * Multiply this value by another.
   * Multiplies significands, adds exponents. The result is exact: unlike
   * `div`/`sqrt`, `mul` does NOT round to `BigDecimal.precision`, so the
   * product's significand is as wide as the sum of the operands' significands.
   *
   * This exactness is relied upon by the integer/rational/polynomial paths
   * (e.g. `factorial2`, the `MPoly` resultant/GCD work) and must not change.
   *
   * Footgun: an *accumulating* product or running power in a
   * precision-bounded loop (`acc = acc.mul(x)`, `pw = pw.mul(x)`) grows its
   * significand ~p digits per step, turning an O(n) loop into O(n²). Such
   * loops MUST round each step with `.toPrecision(p)` (see the Gamma/digamma
   * series kernels in `numerics/special-functions.ts`). Series whose term
   * recurrence already ends in `.div()`/`.sqrt()` are rounded for free.
   */
  mul(other: BigDecimal | number): BigDecimal {
    if (typeof other === 'number') other = new BigDecimal(other);

    const thisExp = this.exponent;
    const otherExp = other.exponent;

    // Fast path: both finite (excludes NaN and Infinity in one check)
    if (Number.isFinite(thisExp) && Number.isFinite(otherExp))
      return fromRaw(this.significand * other.significand, thisExp + otherExp);

    // Slow path: NaN or Infinity
    if (thisExp !== thisExp || otherExp !== otherExp) return BigDecimal.NAN;

    // At least one is Infinity
    // Infinity * 0 → NaN, 0 * Infinity → NaN
    if (this.significand === 0n || other.significand === 0n)
      return BigDecimal.NAN;

    // Infinity * Infinity or Infinity * finite (non-zero)
    const signA = this.significand > 0n ? 1n : -1n;
    const signB = other.significand > 0n ? 1n : -1n;
    return signA * signB > 0n
      ? BigDecimal.POSITIVE_INFINITY
      : BigDecimal.NEGATIVE_INFINITY;
  }

  /**
   * Fused multiply-then-round: equivalent to `this.mul(other).toPrecision(prec)`
   * but skips the intermediate normalize of the full-width product and the
   * `bigintDigits` re-scan that `toPrecision` would otherwise run on it — the
   * same double-work class the `div` fix eliminated.
   *
   * The product of a `da`-digit and a `db`-digit significand has exactly
   * `da+db-1` or `da+db` decimal digits, so the raw product's digit count is
   * *derived* from the operands' (cached) `_digitCount`s with a single
   * cached-pow10 boundary compare instead of a fresh full-width scan. When the
   * product already fits in `prec` digits the normalized product is returned
   * (matching `toPrecision`'s `digits <= n` short-circuit); otherwise it rounds
   * straight from the raw (un-normalized) product via the shared
   * `roundToPrecKnownDigits`.
   *
   * Byte-identical to `mul(other).toPrecision(prec)` for finite, nonzero
   * operands: as in `div`, rounding a raw significand of `rawDigits` digits
   * yields the same (significand, exponent) as rounding the normalized one —
   * stripping z trailing zeros scales the significand, the rounding divisor, and
   * the round-half-even tie point all by 10^z. And when `rawDigits > prec` while
   * the *normalized* count `≤ prec` (so plain `toPrecision` would short-circuit),
   * the raw round divides out exactly to `normSig·10^(prec−normDigits)`, which
   * `fromRaw` re-normalizes back to the normalized product — identical either
   * way. Falls back to the plain composition for NaN/Infinity/zero.
   * @internal
   */
  _mulToPrecision(other: BigDecimal | number, prec: number): BigDecimal {
    if (typeof other === 'number') other = new BigDecimal(other);

    const thisExp = this.exponent;
    const otherExp = other.exponent;
    const thisSig = this.significand;
    const otherSig = other.significand;

    // Fast path: both finite and nonzero (the product is a plain integer
    // multiply whose digit count is derivable from the operand sizes).
    if (
      thisSig !== 0n &&
      otherSig !== 0n &&
      Number.isFinite(thisExp) &&
      Number.isFinite(otherExp)
    ) {
      const productSig = thisSig * otherSig;
      const productExp = thisExp + otherExp;
      // da+db-1 ≤ digits(|a·b|) ≤ da+db; one cached-pow10 compare resolves ±1.
      const lo = this._digitCount() + other._digitCount() - 1;
      const absProd = productSig < 0n ? -productSig : productSig;
      const rawDigits = absProd >= pow10(lo) ? lo + 1 : lo;
      if (rawDigits <= prec) return fromRaw(productSig, productExp);
      return rawUnnormalized(productSig, productExp).roundToPrecKnownDigits(
        prec,
        rawDigits
      );
    }

    // Slow path: NaN, Infinity, or a zero operand — defer to the plain path.
    return this.mul(other).toPrecision(prec);
  }

  /**
   * The product `this · other` for values that are approximations at the
   * working precision. It is `mul()`, rounded to `maxProductDigits()`
   * digits when the exact product has more. The bound is well above the
   * working precision, so the guard digits that the operands carry are
   * kept, as `mul()` keeps them. Without the bound, a value that is
   * multiplied by itself at each step of a loop doubles its digits at each
   * step: the logistic map `x ↦ 2.8·x·(1 − x)` held more than 100,000
   * digits after 15 steps. Not for a caller that needs the exact digits of
   * a product: use `mul()`.
   */
  mulBounded(
    other: BigDecimal | number,
    prec: number = BigDecimal.precision
  ): BigDecimal {
    return this._mulToPrecision(other, maxProductDigits(prec));
  }

  /**
   * This value rounded to the bound of `mulBounded()`, when it has more
   * digits. For a sum of exact products, such as a part of a complex
   * product `ac − bd`: each product must stay exact until the sum is made,
   * because a product rounded first can lose a small part that the sum
   * cancels down to (`(10⁴⁰ + 1)(10⁴⁰ − 1) − 10⁸⁰` is `−1`, and is `0` when
   * the first product is rounded to 62 digits).
   */
  roundToProductBound(prec: number = BigDecimal.precision): BigDecimal {
    return this.toPrecision(maxProductDigits(prec));
  }

  /**
   * Negate this value. Zero.neg() → Zero.
   */
  neg(): BigDecimal {
    const sig = this.significand;
    if (sig === 0n) return this; // covers both zero ({0n,0}) and NaN ({0n,NaN})
    if (Number.isFinite(this.exponent)) return fromRaw(-sig, this.exponent);
    // Infinity
    return sig > 0n
      ? BigDecimal.NEGATIVE_INFINITY
      : BigDecimal.POSITIVE_INFINITY;
  }

  /**
   * Absolute value. If already non-negative, returns this.
   */
  abs(): BigDecimal {
    // NaN has sig=0n (>=0n), so `return this` handles it correctly.
    // +Infinity has sig=1n (>0n), so `return this` handles it too.
    if (this.significand >= 0n) return this;
    // -Infinity
    if (!Number.isFinite(this.exponent)) return BigDecimal.POSITIVE_INFINITY;
    return fromRaw(-this.significand, this.exponent);
  }

  /**
   * Round toward -Infinity.
   * `3.7` → `3`, `-3.7` → `-4`.
   * For integers returns this. NaN/Infinity → return this.
   */
  floor(): BigDecimal {
    const exp = this.exponent;
    if (exp >= 0) return this; // integer (also handles zero since exp=0)
    // NaN or Infinity — return as-is (NaN→NaN, ±Inf→±Inf)
    if (!Number.isFinite(exp)) return this;
    const [q, r] = splitAtPoint(this);
    return fromRaw(r < 0n ? q - 1n : q, 0);
  }

  /**
   * Round toward +Infinity.
   * `3.2` → `4`, `-3.2` → `-3`.
   * For integers returns this. NaN/Infinity → return this.
   */
  ceil(): BigDecimal {
    const exp = this.exponent;
    if (exp >= 0) return this; // integer (also handles zero since exp=0)
    // NaN or Infinity — return as-is
    if (!Number.isFinite(exp)) return this;
    const [q, r] = splitAtPoint(this);
    return fromRaw(r > 0n ? q + 1n : q, 0);
  }

  /**
   * Round half away from zero (standard math rounding).
   * `3.5` → `4`, `-3.5` → `-4`, `3.4` → `3`, `3.6` → `4`.
   * For integers returns this. NaN/Infinity → return this.
   */
  round(): BigDecimal {
    const exp = this.exponent;
    if (exp >= 0) return this; // integer (also handles zero since exp=0)
    // NaN or Infinity — return as-is
    if (!Number.isFinite(exp)) return this;
    const [q, r, unit] = splitAtPoint(this);
    // |fractional part| ≥ 1/2: one more unit away from zero. Without `unit`,
    // |this| < 0.1.
    if (unit === undefined) return fromRaw(0n, 0);
    const twiceR = r < 0n ? -2n * r : 2n * r;
    if (twiceR < unit) return fromRaw(q, 0);
    return fromRaw(this.significand < 0n ? q - 1n : q + 1n, 0);
  }

  /**
   * Truncate toward zero, removing the fractional part.
   * For integers (exponent >= 0) returns this.
   * NaN → NaN, +/-Infinity → +/-Infinity.
   */
  trunc(): BigDecimal {
    const exp = this.exponent;
    if (exp >= 0) return this; // integer (also handles zero since exp=0)
    // NaN or Infinity — return as-is
    if (!Number.isFinite(exp)) return this;
    return fromRaw(splitAtPoint(this)[0], 0);
  }

  /**
   * Divide this value by another, rounded to `prec` significant digits
   * (default `BigDecimal.precision`).
   *
   * Special cases:
   *  - NaN / x → NaN, x / NaN → NaN
   *  - nonzero / 0 → +/-Infinity (matching Decimal.js behavior)
   *  - 0 / 0 → NaN
   *  - Inf / finite → Inf (correct sign)
   *  - finite / Inf → 0
   *  - Inf / Inf → NaN
   */
  div(
    other: BigDecimal | number,
    prec: number = BigDecimal.precision
  ): BigDecimal {
    if (typeof other === 'number') other = new BigDecimal(other);

    const thisExp = this.exponent;
    const otherExp = other.exponent;
    const thisSig = this.significand;
    const otherSig = other.significand;

    // Fast path: both finite
    if (Number.isFinite(thisExp) && Number.isFinite(otherExp)) {
      // Division by zero
      if (otherSig === 0n) {
        if (thisSig === 0n) return BigDecimal.NAN; // 0/0 → NaN
        return thisSig > 0n
          ? BigDecimal.POSITIVE_INFINITY
          : BigDecimal.NEGATIVE_INFINITY;
      }
      // 0 / nonzero → 0
      if (thisSig === 0n) return fromRaw(0n, 0);

      // General case
      const guard = 10;
      const dividendDigits = this._digitCount();
      const divisorDigits = other._digitCount();
      const totalScale =
        prec + guard + Math.max(0, divisorDigits - dividendDigits);
      const scale = pow10(totalScale);
      const quotient = (thisSig * scale) / otherSig;
      const resultExp = thisExp - otherExp - totalScale;
      // The quotient carries `prec + guard` digits (guard = 10), so rounding it
      // to `prec` always happens — it can never hit the `digits <= n → return
      // this` short-circuit. Two economies over `…toPrecision(prec)`:
      //
      // 1. Skip normalizing the (large) quotient: stripping z trailing zeros
      //    scales the significand, the rounding divisor, and the round-half-even
      //    tie point all by 10^z, so the rounded significand/exponent is
      //    byte-identical either way, and the rounding re-normalizes its own
      //    (smaller) result. Saves one full-width normalize per division.
      // 2. Derive the quotient's digit count instead of recomputing it with a
      //    `bigintDigits` bit-length scan. The numerator `thisSig·10^totalScale`
      //    has exactly `dividendDigits + totalScale` digits; dividing by an
      //    `otherSig` of `divisorDigits` digits yields a quotient of exactly
      //    `lo` or `lo + 1` digits (integer division of an a-digit by a b-digit
      //    value gives a−b or a−b+1 digits). Resolve the ±1 with one cached-pow10
      //    boundary compare. `lo ≥ prec + guard > prec`, so it always rounds.
      const absQuot = quotient < 0n ? -quotient : quotient;
      const lo = dividendDigits + totalScale - divisorDigits;
      const quotientDigits = absQuot >= pow10(lo) ? lo + 1 : lo;
      return rawUnnormalized(quotient, resultExp).roundToPrecKnownDigits(
        prec,
        quotientDigits
      );
    }

    // Slow path: NaN or Infinity
    if (thisExp !== thisExp || otherExp !== otherExp) return BigDecimal.NAN;

    const thisInf = !Number.isFinite(thisExp);
    const otherInf = !Number.isFinite(otherExp);
    if (thisInf && otherInf) return BigDecimal.NAN;
    if (thisInf) {
      const signA = thisSig > 0n ? 1n : -1n;
      const signB = otherSig > 0n ? 1n : otherSig < 0n ? -1n : 1n;
      return signA * signB > 0n
        ? BigDecimal.POSITIVE_INFINITY
        : BigDecimal.NEGATIVE_INFINITY;
    }
    // finite / Inf → 0
    return fromRaw(0n, 0);
  }

  /**
   * Multiplicative inverse: 1 / this, rounded to `prec` significant digits
   * (default `BigDecimal.precision`).
   */
  inv(prec: number = BigDecimal.precision): BigDecimal {
    return fromRaw(1n, 0).div(this, prec);
  }

  /**
   * Division with **directed rounding** to `prec` significant digits (default
   * `BigDecimal.precision`): `'floor'` rounds toward −∞, `'ceiling'` toward
   * +∞. This is the rigorous primitive for interval arithmetic —
   * `[a.divToward(b,'floor'), a.divToward(b,'ceiling')]` brackets the true
   * quotient. (`+`, `−`, `×` are
   * exact in BigDecimal, so they need no directed variant.)
   */
  divToward(
    other: BigDecimal | number,
    direction: RoundDir,
    prec: number = BigDecimal.precision
  ): BigDecimal {
    if (typeof other === 'number') other = new BigDecimal(other);
    const thisExp = this.exponent;
    const otherExp = other.exponent;
    const thisSig = this.significand;
    const otherSig = other.significand;

    // Non-finite / zero cases carry no rounding — defer to `div`.
    if (
      !Number.isFinite(thisExp) ||
      !Number.isFinite(otherExp) ||
      otherSig === 0n ||
      thisSig === 0n
    )
      return this.div(other, prec);

    const negative = thisSig < 0n !== otherSig < 0n;
    const absDividend = thisSig < 0n ? -thisSig : thisSig;
    const absDivisor = otherSig < 0n ? -otherSig : otherSig;
    const guard = 10;
    const totalScale =
      prec + guard + Math.max(0, other._digitCount() - this._digitCount());
    const num = absDividend * pow10(totalScale);
    const q = num / absDivisor; // ≥ 1 given the guard digits
    const inexact = num % absDivisor !== 0n;
    const resultExp = thisExp - otherExp - totalScale;

    // Derive q's digit count from the operand sizes (same identity as `div`):
    // the numerator `absDividend·10^totalScale` has `dividendDigits+totalScale`
    // digits, and dividing by a `divisorDigits`-digit divisor yields a quotient
    // of `lo` or `lo+1` digits (one cached-pow10 compare resolves the ±1). This
    // skips the full-width `bigintDigits` scan `roundMagnitudeToward` would run.
    const lo = this._digitCount() + totalScale - other._digitCount();
    const qDigits = q >= pow10(lo) ? lo + 1 : lo;

    // 'floor' rounds the true value toward −∞: round the magnitude away from
    // zero for negatives, toward zero for positives. 'ceiling' is the mirror.
    const up = negative ? direction === 'floor' : direction === 'ceiling';
    const [m, e] = roundMagnitudeToward(
      q,
      inexact,
      resultExp,
      prec,
      up,
      qDigits
    );
    return fromRaw(negative ? -m : m, e);
  }

  /**
   * Square root with **directed rounding** to `prec` significant digits
   * (default `BigDecimal.precision`; `'floor'` ≤ true ≤ `'ceiling'`).
   * Computed from an exact integer `bigintSqrt`, so the bracket is rigorous.
   * Returns NaN for negatives.
   */
  sqrtToward(
    direction: RoundDir,
    prec: number = BigDecimal.precision
  ): BigDecimal {
    return decimalSqrt(this, prec, direction);
  }

  /**
   * Modulo (remainder after truncating division).
   * Defined as: this - trunc(this / other) * other
   *
   * The sign of the result matches the sign of the dividend (this),
   * consistent with JavaScript's % operator and Decimal.js.
   */
  mod(other: BigDecimal | number): BigDecimal {
    if (typeof other === 'number') other = new BigDecimal(other);

    const thisExp = this.exponent;
    const otherExp = other.exponent;

    // Fast path: both finite
    if (Number.isFinite(thisExp) && Number.isFinite(otherExp)) {
      if (other.significand === 0n) return BigDecimal.NAN; // x mod 0 → NaN
      if (this.significand === 0n) return fromRaw(0n, 0); // 0 mod x → 0

      // Compute trunc(this / other) EXACTLY with bigints. Using the
      // precision-bounded `div` here would round the quotient before
      // truncating, producing a wrong remainder whenever |this / other|
      // exceeds the working precision (e.g. `1e60 mod 3`).
      //   this / other = (s₁ · 10^(e₁−e₂)) / s₂
      const ediff = thisExp - otherExp;
      const num =
        ediff >= 0 ? this.significand * pow10(ediff) : this.significand;
      const den =
        ediff >= 0 ? other.significand : other.significand * pow10(-ediff);
      // The remainder num − q·den, with q = trunc(num / den), is `num % den`
      // (bigint `%` has the sign of the dividend), in units of the smaller
      // exponent.
      return fromRaw(num % den, Math.min(thisExp, otherExp));
    }

    // Slow path: NaN or Infinity
    if (thisExp !== thisExp || otherExp !== otherExp) return BigDecimal.NAN;
    if (!Number.isFinite(thisExp)) return BigDecimal.NAN; // Inf mod x → NaN
    // finite mod Inf → this
    return new BigDecimal(this);
  }

  /**
   * Raise to a power. A result that is not exact is rounded to `prec`
   * significant digits (default `BigDecimal.precision`).
   *
   * - Integer exponent: exact result via repeated squaring
   * - Zero exponent: 1 (for any non-NaN base)
   * - Negative integer exponent: pow(abs(n)).inv() (uses precision)
   * - Non-integer exponent on positive base: square root and integer powers
   *   for half-integers when the exponent and coefficient permit it,
   *   otherwise exp(n * ln(this)) with more guard digits until the rounding
   *   is certain
   * - Non-integer exponent on negative base: NaN (real-valued result doesn't exist)
   *
   * Special cases:
   *  - NaN base or exponent → NaN
   *  - Infinite exponent → NaN
   *  - 0^0 → 1 (mathematical convention)
   *  - 0^positive → 0
   *  - 0^negative → Infinity
   */
  pow(n: BigDecimal | number, prec: number = BigDecimal.precision): BigDecimal {
    if (typeof n === 'number') n = new BigDecimal(n);
    // NaN propagation
    if (this.isNaN() || n.isNaN()) return BigDecimal.NAN;

    // Infinite exponent → NaN
    if (!n.isFinite()) return BigDecimal.NAN;

    // Integer exponent path (exact via repeated squaring). The exponent is
    // expanded to a bigint only after the magnitude of the result is known to
    // be in range: `4e369693099` has more digits than a bigint can hold, and
    // no time limit can stop the conversion.
    if (n.isInteger()) {
      // x^0 → 1
      if (n.significand === 0n) return fromRaw(1n, 0);

      const positive = n.significand > 0n;
      // A multiple of 10 is even.
      const odd = n.exponent > 0 ? false : n.toBigInt() % 2n !== 0n;

      // Handle infinity base
      if (!this.isFinite()) {
        if (positive) {
          // Inf^positive: sign depends on parity
          if (this.significand < 0n && odd) return BigDecimal.NEGATIVE_INFINITY;
          return BigDecimal.POSITIVE_INFINITY;
        }
        // Inf^negative → 0
        return fromRaw(0n, 0);
      }

      // 0^n
      if (this.isZero()) {
        if (positive) return fromRaw(0n, 0); // 0^positive → 0
        // 0^negative → Infinity (like Decimal.js: 1/0^|n| = 1/0 = Infinity)
        return BigDecimal.POSITIVE_INFINITY;
      }

      // Negative exponent: compute positive power then invert
      if (!positive) {
        return this.pow(n.neg(), prec).inv(prec);
      }

      const absSig =
        this.significand < 0n ? -this.significand : this.significand;

      // (±1)^n → ±1, without a squaring for each bit of the exponent
      if (absSig === 1n && this.exponent === 0)
        return fromRaw(this.significand < 0n && odd ? -1n : 1n, 0);

      // Check if the result would overflow (exponent magnitude > 9e15)
      // Estimate: log10(result) ≈ n * log10(|this|)
      // log10(|significand|), NOT its digit count: `bigintDigits` returns
      // floor(log10)+1, overestimating by up to a full order of magnitude.
      // Multiplied by a large exponent this falsely overflows — e.g.
      // `1^1e16` (digits=1, log10=0) was estimated at 1e16 > 9e15 → Infinity.
      // Use the leading ~15 digits for an accurate float log10 (avoids Number
      // overflow when the significand has more digits than a double can hold).
      const sigDigits = this._digitCount();
      const dropped = sigDigits > 15 ? sigDigits - 15 : 0;
      const lead =
        dropped > 0 ? Number(absSig / 10n ** BigInt(dropped)) : Number(absSig);
      const thisLog10 = Math.log10(lead) + dropped + this.exponent;
      // Use Number for the estimate — safe since we only need a rough magnitude.
      // Near 1 the double logarithm has few correct digits, or is 0: use the
      // first-order term `(|x| − 1)/ln 10`.
      const resultLog10 =
        Math.abs(thisLog10) < 1e-8
          ? this.abs().sub(BigDecimal.ONE).mul(n).toNumber() / Math.LN10
          : n.toNumber() * thisLog10;
      if (resultLog10 > 9e15) {
        // Result is too large to represent
        return this.significand < 0n && odd
          ? BigDecimal.NEGATIVE_INFINITY
          : BigDecimal.POSITIVE_INFINITY;
      }
      if (resultLog10 < -9e15) {
        return fromRaw(0n, 0);
      }

      // Positive integer exponent: repeated squaring, truncated to a *working*
      // precision after each multiply to prevent exponential significand growth.
      // The square-and-multiply ladder chains ~2·log2(n) roundings, each adding
      // up to ~1 ulp; truncating to the user precision after every step
      // therefore accumulated ~n/2 ulp of error (e.g. 0.999999999999^1e6 at
      // precision 34 was wrong from digit ~28). Carry ~2·log2(n) guard digits
      // through the ladder and round once at the end. (NU-P1-4)
      let exp = n.toBigInt();
      const ladderSteps = exp.toString(2).length; // ≈ log2(n) + 1
      const guard = Math.min(2 * ladderSteps + 5, 100);
      const workPrec = prec + guard;
      let result: BigDecimal = fromRaw(1n, 0);
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      let base: BigDecimal = this;

      while (exp > 0n) {
        if (exp & 1n) {
          result = result._mulToPrecision(base, workPrec);
        }
        exp >>= 1n;
        if (exp > 0n) {
          base = base._mulToPrecision(base, workPrec);
        }
      }

      return result.toPrecision(prec);
    }

    // Handle infinity base with non-integer exponent
    if (!this.isFinite()) {
      // +Inf ^ positive non-integer → +Inf
      // +Inf ^ negative non-integer → 0
      // -Inf ^ non-integer → NaN (not well-defined in reals)
      if (this.significand < 0n) return BigDecimal.NAN;
      if (n.significand > 0n) return BigDecimal.POSITIVE_INFINITY;
      return BigDecimal.ZERO;
    }

    // 0 ^ non-integer positive → 0, 0 ^ non-integer negative → Infinity
    if (this.isZero()) {
      if (n.significand > 0n) return BigDecimal.ZERO;
      return BigDecimal.POSITIVE_INFINITY;
    }

    // Negative base with non-integer exponent → NaN (not real-valued)
    if (this.significand < 0n) return BigDecimal.NAN;

    const baseDigits = this._digitCount();
    const decExpBase = this.exponent + baseDigits - 1;
    if (n.exponent === -1 && n.significand % 5n === 0n) {
      // Normalization removes trailing zeros, so n = odd / 2 exactly.
      const odd = Number(n.significand / 5n);
      const magnitude = Math.abs(odd);
      // Leave saturation near the exponent limits to exp().
      if (
        Math.abs(this.exponent * magnitude) < 8e15 &&
        (Math.abs(decExpBase) + 1) * magnitude < 8e15
      ) {
        const power = BigInt(magnitude);
        const reciprocal = odd < 0;
        // A short exact coefficient is cheaper than two rounded power bounds.
        if (baseDigits * magnitude <= Math.max(1024, 4 * prec)) {
          return roundedPowerRoot(
            this.significand ** power,
            this.exponent * magnitude,
            reciprocal,
            prec
          );
        }

        // A short coefficient raised to a power that stays near one can
        // use the logarithm path without running two squaring ladders.
        const useLog =
          baseDigits <= prec &&
          this.exponent < 0 &&
          (decExpBase === -1 || decExpBase === 0) &&
          powerStaysNearOne(this, power);
        if (useLog) {
          const rounded = roundedEnclosure(
            fractionalPowerEstimate(this, n, decExpBase, prec + 6),
            prec
          );
          if (rounded !== undefined) return rounded;
        }

        // Round both ends of an enclosing interval. Agreement proves the
        // rounding of the exact result, even for a reciprocal. Refinement
        // eventually represents the full integer power if needed. At an exact
        // midpoint this needs at most twice the midpoint's significant digits.
        const guard = 16 + Math.ceil(Math.log10(magnitude));
        for (let work = prec + guard; ; work *= 2) {
          const lo = positivePowerToward(this, power, work, 'floor');
          const hi = positivePowerToward(this, power, work, 'ceiling');
          const fromLo = roundedPowerRoot(
            lo.significand,
            lo.exponent,
            reciprocal,
            prec
          );
          const fromHi = roundedPowerRoot(
            hi.significand,
            hi.exponent,
            reciprocal,
            prec
          );
          if (fromLo.eq(fromHi)) return fromLo;
        }
      }
    }

    return roundedFractionalPower(this, n, decExpBase, prec);
  }

  // ---------- Conversion methods ----------

  /** Convert to a JavaScript number. May lose precision for large values. */
  toNumber(): number {
    if (!Number.isFinite(this.exponent)) {
      // NaN (exp=NaN) or ±Infinity (exp=Infinity)
      if (this.exponent !== this.exponent) return NaN;
      return this.significand > 0n ? Infinity : -Infinity;
    }
    if (this.significand === 0n) return 0;

    // For exponent === 0, just convert significand directly
    if (this.exponent === 0) return Number(this.significand);

    // A long significand (thousands of digits after a chain of exact big-
    // decimal sums and products) makes the string conversion below expensive:
    // it prints every digit. Divide in binary instead, keeping only about 70
    // bits of the quotient.
    const digits = this._digitCount();
    const adjustedExp = digits + this.exponent - 1;
    if (digits > 40 && adjustedExp > -300 && adjustedExp < 300)
      return longSignificandToNumber(
        this.significand,
        this.exponent,
        adjustedExp
      );

    // For non-zero exponents, parse the string representation to avoid
    // double-rounding errors from `Number(sig) * 10**exp`
    // (e.g., 184 * 0.1 = 18.400000000000002, not 18.4)
    return Number(this.toString());
  }

  /**
   * Reconstruct a decimal string from significand and exponent.
   *
   * For normal-range exponents, produces a clean decimal string.
   * For very large (> 20) or very small (< -6) adjusted exponents,
   * uses scientific notation like `'1.5e+25'`.
   */
  toString(): string {
    if (!Number.isFinite(this.exponent)) {
      if (this.exponent !== this.exponent) return 'NaN';
      return this.significand > 0n ? 'Infinity' : '-Infinity';
    }
    if (this.significand === 0n) return '0';

    const negative = this.significand < 0n;
    const absStr = (negative ? -this.significand : this.significand).toString();
    const numDigits = absStr.length;

    // adjustedExp: exponent of the leading digit in scientific notation
    // value = 0.absStr * 10^(numDigits + exponent)
    // leading digit position: numDigits + exponent - 1
    const adjustedExp = numDigits + this.exponent - 1;
    const sign = negative ? '-' : '';

    // Use scientific notation for very large or very small adjusted exponents
    if (adjustedExp > 20 || adjustedExp < -6) {
      // Scientific notation: d.ddd...e+/-N
      const sciStr =
        numDigits === 1 ? absStr : absStr[0] + '.' + absStr.slice(1);
      const expSign = adjustedExp >= 0 ? '+' : '';
      return `${sign}${sciStr}e${expSign}${adjustedExp}`;
    }

    // Plain decimal string
    if (this.exponent >= 0) {
      // Integer: significand followed by exponent zeros
      return sign + absStr + '0'.repeat(this.exponent);
    }

    // exponent < 0: we need to place a decimal point
    const decimalDigits = -this.exponent; // number of digits after the point

    if (decimalDigits < numDigits) {
      // Decimal point falls within the digit string
      const intPart = absStr.slice(0, numDigits - decimalDigits);
      const fracPart = absStr.slice(numDigits - decimalDigits);
      return `${sign}${intPart}.${fracPart}`;
    }

    // decimalDigits >= numDigits: need leading zeros after "0."
    const leadingZeros = decimalDigits - numDigits;
    return `${sign}0.${'0'.repeat(leadingZeros)}${absStr}`;
  }

  /**
   * Format with a fixed number of decimal places.
   *
   * Rounds to the specified number of digits after the decimal point
   * using round-half-to-even (banker's rounding) for the tie-breaking case.
   * If `digits` is undefined, behaves like toFixed(0).
   */
  toFixed(digits?: number): string {
    const d = digits ?? 0;
    if (!Number.isFinite(this.exponent)) {
      if (this.exponent !== this.exponent) return 'NaN';
      return this.significand > 0n ? 'Infinity' : '-Infinity';
    }

    const negative = this.significand < 0n;
    const absSig = negative ? -this.significand : this.significand;

    // We need to round so that there are exactly `d` fractional digits.
    // The value is absSig * 10^exponent.
    // We want: roundedInt = round(absSig * 10^(exponent + d))
    // Then the result is roundedInt with `d` decimal places.

    const shift = this.exponent + d;
    let roundedStr: string;
    let roundedIsZero: boolean;
    if (shift >= 0) {
      // No rounding needed — we have enough (or more than enough) precision.
      // Build the digit string directly (significand digits followed by
      // `shift` zeros) instead of materializing `absSig * 10^shift` as a
      // bigint and converting *that* back to a string: for a huge `shift`
      // (a bignum result with a multi-million-digit exponent, e.g.
      // `Gamma(1e7).N()` at precision 500) that round-trip — computing
      // `10n ** BigInt(shift)` and then stringifying the resulting
      // multi-million-digit product — dominates wall-clock time (multiple
      // seconds, WP-2.18), even though the string form is a trivial
      // O(digits) concatenation. Mirrors the equivalent, already-efficient
      // branch in `toString()` ("Integer: significand followed by exponent
      // zeros").
      roundedIsZero = absSig === 0n;
      roundedStr = roundedIsZero ? '0' : absSig.toString() + '0'.repeat(shift);
    } else {
      // Need to divide (and potentially round)
      const divisor = pow10(-shift);
      const quotient = absSig / divisor;
      const remainder = absSig % divisor;

      // Round half-to-even
      const half = divisor / 2n;
      let rounded: bigint;
      if (remainder > half) {
        rounded = quotient + 1n;
      } else if (remainder < half) {
        rounded = quotient;
      } else {
        // Exact half: round to even
        if (divisor % 2n !== 0n) {
          // Odd divisor: remainder can't exactly equal half, but handle defensively
          rounded = quotient;
        } else if (quotient % 2n === 0n) {
          rounded = quotient;
        } else {
          rounded = quotient + 1n;
        }
      }
      roundedIsZero = rounded === 0n;
      roundedStr = rounded.toString();
    }

    const sign = negative && !roundedIsZero ? '-' : '';

    if (d === 0) {
      return `${sign}${roundedStr}`;
    }

    // Insert decimal point: roundedStr should have `d` fractional digits
    if (roundedStr.length <= d) {
      // Need leading zeros in fractional part
      const padded = roundedStr.padStart(d, '0');
      return `${sign}0.${padded}`;
    }

    const intPart = roundedStr.slice(0, roundedStr.length - d);
    const fracPart = roundedStr.slice(roundedStr.length - d);
    return `${sign}${intPart}.${fracPart}`;
  }

  /**
   * Round to n significant digits, returning a new BigDecimal.
   * Uses round-half-to-even for tie-breaking.
   * If the value already has n or fewer significant digits, returns this.
   */
  toPrecision(n: number): BigDecimal {
    // NaN ({0n,NaN}), zero ({0n,0}), ±Inf all return as-is
    if (this.significand === 0n || !Number.isFinite(this.exponent)) return this;

    const digits = this._digitCount();

    if (digits <= n) return this; // already within precision

    return this.roundToPrecKnownDigits(n, digits);
  }

  /**
   * Round to `n` significant digits (round-half-to-even) given a *precomputed*
   * decimal digit count of |significand|. Precondition: the value is finite and
   * nonzero and `digits === _digitCount() > n` (so it always rounds). Callers
   * that already know the digit count (e.g. `div`, whose quotient digit count is
   * derivable from the operand sizes) use this to skip the `bigintDigits` scan
   * that `toPrecision` would otherwise run. Byte-identical to `toPrecision(n)`
   * whenever `digits` equals the true digit count.
   * @internal
   */
  private roundToPrecKnownDigits(n: number, digits: number): BigDecimal {
    const absSig = this.significand < 0n ? -this.significand : this.significand;

    const shift = digits - n;
    const divisor = pow10(shift);
    let rounded = absSig / divisor;
    // remainder = absSig % divisor, but reuse the quotient (a multiply, ~0.1µs)
    // instead of a second full-width bigint division (~0.45µs). Both operands
    // are non-negative, so this equals the modulo exactly.
    const remainder = absSig - rounded * divisor;

    // Round half-to-even
    const half = divisor / 2n;
    if (remainder > half || (remainder === half && rounded % 2n !== 0n)) {
      rounded += 1n;
    }

    const sig = this.significand < 0n ? -rounded : rounded;
    return fromRaw(sig, this.exponent + shift);
  }

  /**
   * Round to `n` significant digits with DIRECTED rounding: `'floor'` rounds
   * toward −∞, `'ceiling'` toward +∞. The result therefore bounds the value
   * from the requested side (`x.toPrecisionToward(n, 'floor') <= x`), which
   * is what the construction of an enclosing interval needs — `toPrecision`
   * rounds half-to-even and can land on either side.
   * If the value already has `n` or fewer significant digits, returns this.
   */
  toPrecisionToward(n: number, direction: RoundDir): BigDecimal {
    if (this.significand === 0n || !Number.isFinite(this.exponent)) return this;

    const digits = this._digitCount();
    if (digits <= n) return this;

    // `roundMagnitudeToward` rounds a magnitude away from zero when `up` is
    // set: ceiling of a positive value and floor of a negative one both
    // point away from zero, hence the sign-conditional `up`.
    const negative = this.significand < 0n;
    const [mant, exp] = roundMagnitudeToward(
      negative ? -this.significand : this.significand,
      false,
      this.exponent,
      n,
      (direction === 'ceiling') !== negative,
      digits
    );
    return fromRaw(negative ? -mant : mant, exp);
  }

  /**
   * Truncate fractional part and return a bigint.
   * Throws if the value is NaN or Infinity.
   */
  toBigInt(): bigint {
    if (!Number.isFinite(this.exponent)) {
      if (this.exponent !== this.exponent)
        throw new RangeError('Cannot convert NaN to BigInt');
      throw new RangeError('Cannot convert Infinity to BigInt');
    }

    if (this.exponent >= 0) {
      // Integer or scaled integer
      return this.significand * pow10(this.exponent);
    }

    // exponent < 0: truncate fractional digits
    const divisor = pow10(-this.exponent);
    // BigInt division truncates toward zero (which is what we want)
    return this.significand / divisor;
  }
}

// ================================================================
// Internal helpers
// ================================================================

// Most-recent ln cache for `pow`'s non-integer branch (`exp(n·ln base)`). A
// repeated base — kˣ with a constant k, e.g. 2ˣ / 10ˣ evaluated in a loop —
// would otherwise recompute ln(k), a full high-precision logarithm, on every
// call. Keyed by the exact significand, exponent, and working precision, so a
// hit returns the identical value a fresh `base.ln()` would (byte-identical);
// only a same-base, same-precision repeat hits. Fixed small size, oldest
// evicted — bounded memory, and a never-repeating base just cycles through.
const POW_LN_CACHE_SIZE = 8;
const _powLnCache: {
  sig: bigint;
  exp: number;
  prec: number;
  ln: BigDecimal;
}[] = [];

function cachedBaseLn(base: BigDecimal, prec: number): BigDecimal {
  const sig = base.significand;
  const exp = base.exponent;
  // Scan most-recent-first: the hot repeated base is the last inserted.
  for (let i = _powLnCache.length - 1; i >= 0; i--) {
    const e = _powLnCache[i];
    if (e.prec === prec && e.exp === exp && e.sig === sig) return e.ln;
  }
  const ln = base.ln(prec);
  _powLnCache.push({ sig, exp, prec, ln });
  if (_powLnCache.length > POW_LN_CACHE_SIZE) _powLnCache.shift();
  return ln;
}

/**
 * An estimate of a fractional power and a bound of its error: the exact
 * power lies within `|value| · 10^errorExponent` of `value`.
 */
type PowerEstimate = { value: BigDecimal; errorExponent: number };

function fractionalPowerEstimate(
  base: BigDecimal,
  n: BigDecimal,
  decExpBase: number,
  prec: number
): PowerEstimate {
  // Positive base, non-integer exponent: exp(n · ln(base)).
  //
  // ln() is computed to `precision` *relative* digits, so its absolute
  // error scales with |ln(base)|; multiplied by n it becomes the result's
  // relative error — losing ~log10(|n·ln(base)|) digits (e.g. 10^100.5
  // was correct to only ~47 of 50 digits). Temporarily carry that many
  // extra digits, capped at 20: beyond |n·ln(base)| ≈ 10^17 the result's
  // decimal exponent exceeds the representable bound and exp() saturates
  // to 0/Infinity anyway.
  //
  // |ln(base)| ≤ (|decExpBase| + 1)·ln(10), so `argMag` bounds
  // log10(|n·ln(base)|) from above.
  const decExpN = n.exponent + n._digitCount() - 1;
  const argMag = Math.ceil(
    decExpN + Math.log10(Math.abs(decExpBase) * 2.303 + 3) + 1
  );
  const extra = Math.min(20, Math.max(2, argMag + 2));
  const work = prec + extra;

  // ln(base) is memoized: kˣ with a repeated base (e.g. 2ˣ, 10ˣ in a loop)
  // would otherwise recompute a full high-precision logarithm every call.
  const lnBase = cachedBaseLn(base, work);
  // ln and exp are each within one unit of their last place, a relative
  // 10^(1 − work). The error of ln(base), scaled by n, is an absolute error
  // of the argument of exp, below 10^(argMag + 1 − work), and is the
  // relative error that it gives the result. Two more digits cover the
  // rounding constants.
  return {
    value: n.mul(lnBase).exp(work),
    errorExponent: Math.max(argMag, 0) + 3 - work,
  };
}

/**
 * Round an estimate to `prec` digits when both ends of its error interval
 * round to the same value; otherwise `undefined`, also for a saturated
 * estimate (zero or infinite).
 */
function roundedEnclosure(
  estimate: PowerEstimate,
  prec: number
): BigDecimal | undefined {
  const { value, errorExponent } = estimate;
  if (value.isZero() || !value.isFinite()) return undefined;
  // |value| < 10^(exponent + digits), so the radius 10^radiusExponent is at
  // least |value| · 10^errorExponent.
  const radiusExponent = value.exponent + value._digitCount() + errorExponent;
  const exponent = Math.min(value.exponent, radiusExponent);
  const center = value.significand * pow10(value.exponent - exponent);
  const radius = pow10(radiusExponent - exponent);
  const lo = fromRaw(center - radius, exponent).toPrecision(prec);
  const hi = fromRaw(center + radius, exponent).toPrecision(prec);
  return lo.eq(hi) ? lo : undefined;
}

/**
 * Round `base^n` (base > 0, n not an integer) to `prec` digits. The estimate
 * is computed with more guard digits until its error interval rounds to one
 * value. An exact power that is a midpoint never separates from it, so once
 * the guard digits exceed the digits of such a midpoint, an exact test
 * resolves it.
 */
function roundedFractionalPower(
  base: BigDecimal,
  n: BigDecimal,
  decExpBase: number,
  prec: number
): BigDecimal {
  // A power that is not a midpoint separates from it after a number of
  // guard digits that grows with the size of the inputs. When the exact
  // test proves that the power is not a midpoint, the loop ends without a
  // cap. When the test is too large to run, the cap stops the loop and the
  // last estimate is rounded as it is.
  const maxGuard = 8 * (prec + base._digitCount() + n._digitCount()) + 256;
  let midpoint: BigDecimal | 'none' | 'untested' | undefined;
  for (let guard = 6; ; guard *= 2) {
    const estimate = fractionalPowerEstimate(base, n, decExpBase, prec + guard);
    // The guard digits can move the exponent of the coefficient past its
    // bound when the result is near it. Saturation is then decided at the
    // requested precision, as without guard digits.
    if (estimate.value.isZero() || !estimate.value.isFinite())
      return fractionalPowerEstimate(
        base,
        n,
        decExpBase,
        prec
      ).value.toPrecision(prec);
    const rounded = roundedEnclosure(estimate, prec);
    if (rounded !== undefined) return rounded;
    if (midpoint === undefined && guard > prec + 16) {
      midpoint = exactMidpointPower(base, n, estimate.value, prec);
      if (midpoint instanceof BigDecimal) return midpoint.toPrecision(prec);
    }
    if (midpoint !== 'none' && guard > maxGuard)
      return estimate.value.toPrecision(prec);
  }
}

/**
 * The midpoint between two `prec`-digit values nearest to `estimate` when
 * it is exactly `base^n`; `'none'` when the power is not a midpoint, and
 * `'untested'` when the exact test would need more than about 10^5 digits.
 * The estimate is within a small fraction of a unit of the last of
 * `prec + 1` digits of `base^n`.
 */
function exactMidpointPower(
  base: BigDecimal,
  n: BigDecimal,
  estimate: BigDecimal,
  prec: number
): BigDecimal | 'none' | 'untested' {
  const m = estimate.toPrecision(prec + 1);
  if (m._digitCount() !== prec + 1 || m.significand % 10n !== 5n) return 'none';

  // n = p/q in lowest terms. q divides a power of ten, as n is a decimal.
  let p = n.significand;
  let q = pow10(-n.exponent);
  for (const f of [2n, 5n]) {
    while (p % f === 0n && q % f === 0n) {
      p /= f;
      q /= f;
    }
  }
  const absP = p < 0n ? -p : p;
  // base^p = m^q is the test. The sizes of the two sides limit its cost.
  const LIMIT = 100_000;
  if (
    q > BigInt(LIMIT) ||
    absP > BigInt(LIMIT) ||
    Number(q) * (prec + 1) + Number(absP) * base._digitCount() > LIMIT
  )
    return 'untested';
  // The exponents of the powers can exceed the safe integers: use bigints.
  const baseExponent = BigInt(base.exponent) * absP;
  const midpointExponent = BigInt(m.exponent) * q;
  const basePower = base.significand ** absP;
  const midpointPower = m.significand ** q;
  if (p > 0n) {
    return basePower === midpointPower && baseExponent === midpointExponent
      ? m
      : 'none';
  }
  // base^(−|p|) = m^q  ⟺  base^|p| · m^q = 1.
  const product = basePower * midpointPower;
  const digits = bigintDigits(product);
  return product === pow10(digits - 1) &&
    baseExponent + midpointExponent + BigInt(digits - 1) === 0n
    ? m
    : 'none';
}

/**
 * Compute the Euler–Mascheroni constant γ to `digits` significant decimal
 * digits via the (basic) Brent–McMillan algorithm:
 *
 *     γ = A(n)/B(n) − ln(n),     with truncation error  < π·e^{−4n}
 *
 * where, with H₀ = 0 and Hₖ = Hₖ₋₁ + 1/k,
 *     B(n) = Σ_{k≥0} (nᵏ/k!)²            (= I₀(2n), a modified Bessel value)
 *     A(n) = Σ_{k≥0} (nᵏ/k!)² · Hₖ
 *
 * n is chosen so the truncation error sits below the working tolerance:
 * π·e^{−4n} < 10^{−work} ⇒ n ≳ work·ln10/4. The running term, A and B are each
 * rounded back to `work` significant digits per step (the accumulating-product
 * convention — see `mul`); A and B are individually ~e^{2n} but their ratio is
 * O(1), so `work` relative digits on each suffices for A/B. The only
 * transcendental needed is ln(n).
 */
function computeEulerGamma(digits: number): BigDecimal {
  const work = digits + 20 + Math.ceil(Math.log10(digits + 10));
  // Truncation bound π·e^{−4n} < 10^{−work} ⇒ n ≥ (work·ln10 + lnπ)/4, plus a
  // small margin.
  const n = Math.ceil((work * Math.LN10) / 4) + 5;
  const nBig = new BigDecimal(n);
  const n2 = nBig.mul(nBig); // n² (exact small integer)

  let term = BigDecimal.ONE; // (nᵏ/k!)² at k = 0
  let B = BigDecimal.ONE; // Σ term
  let A = BigDecimal.ZERO; // Σ term·Hₖ  (k = 0 contributes 0 since H₀ = 0)
  let H = BigDecimal.ZERO; // Hₖ

  // A term no longer affects the work-digit A/B once it is ~10^{−work} below
  // B. The term grows until k ≈ n then decreases monotonically, so this
  // terminates (near k ≈ 4n in practice); maxK is only a safety backstop.
  const relTol = BigDecimal.ONE.div(new BigDecimal(10).pow(work, work), work);
  const maxK = 6 * n + 100;

  for (let k = 1; k <= maxK; k++) {
    const k2 = new BigDecimal(k).mul(k);
    term = term.mul(n2).div(k2, work).toPrecision(work); // ·(n/k)²  (.div rounds)
    H = H.add(BigDecimal.ONE.div(k, work), work).toPrecision(work);
    B = B.add(term, work).toPrecision(work);
    A = A.add(term.mul(H), work).toPrecision(work);
    if (k > n && term.lt(B.mul(relTol))) break;
  }

  return A.div(B, work).sub(nBig.ln(work), work).toPrecision(digits);
}

/**
 * Create a BigDecimal directly from significand + exponent, normalizing.
 * Avoids the constructor's string/number parsing overhead.
 */
export function fromRaw(sig: bigint, exp: number): BigDecimal {
  const [normSig, normExp] = normalize(sig, exp);
  // Use Object.create to avoid re-parsing; set readonly fields directly
  const bd = Object.create(BigDecimal.prototype) as BigDecimal;
  (bd as { significand: bigint }).significand = normSig;
  (bd as { exponent: number }).exponent = normExp;
  return bd;
}

/**
 * The integer part `q` (truncated toward zero) and the fractional part `r`
 * of a finite value with a negative exponent, both as bigints: the value is
 * `q + r / unit`, and `r` has the sign of the value. When all the digits of
 * the value are past the decimal point and at least one zero follows the
 * point (`|x| < 0.1`), `q` is `0n`, `r` is the significand and `unit` is
 * `undefined` (it would be `10^(−exponent)`, which can be too large for a
 * bigint). Exact, and independent of any working precision.
 */
function splitAtPoint(x: BigDecimal): [bigint, bigint, bigint | undefined] {
  const shift = -x.exponent;
  if (shift > x._digitCount()) return [0n, x.significand, undefined];
  const unit = pow10(shift);
  return [x.significand / unit, x.significand % unit, unit];
}

/**
 * The largest number of digits, below the last digit of the larger operand,
 * at which `addBounded` and `subBounded` still place the smaller operand
 * exactly. At least 10,000 digits, and 4 times the working precision plus
 * 100 above that.
 */
function maxExactGap(prec: number): number {
  return Math.max(10_000, 4 * prec + 100);
}

/**
 * The largest number of significant digits of a product of `mulBounded`:
 * twice the precision `prec` plus 20. A product of two values of at most
 * this many digits has at most twice as many, so a loop that multiplies a
 * value by itself keeps a bounded size instead of doubling it at each step.
 */
function maxProductDigits(prec: number): number {
  return 2 * prec + 20;
}

/**
 * The largest number of digits, below the last digit of the larger operand,
 * at which `add` and `sub` still place the smaller operand exactly: a
 * million digits (aligning them takes about 30 ms), and never less than the
 * limit of `addBounded`. A sum with a larger gap is the bounded sum of
 * `addBounded`, since its exact significand could have more digits than a
 * bigint can hold.
 */
function maxAlignedGap(prec: number): number {
  return Math.max(1_000_000, maxExactGap(prec));
}

/**
 * The sum of two finite, nonzero values with different exponents.
 *
 * The exact sum aligns the significands: the one with the larger exponent is
 * multiplied by 10^(difference of the exponents). For `10^(10⁹) + 1` that is
 * a significand of a billion digits, which a JavaScript bigint cannot hold.
 *
 * When ALL the digits of the smaller operand are more than `limit` digits
 * below the last digit of the larger one, the smaller operand is replaced by
 * a value of the same sign, `±1` at `place` digits below that last digit
 * (`place` is at most `limit`, and is `limit` when not given). The exact sum
 * and this sum are both strictly between the larger operand and its
 * neighbour one digit above that position, so they round to the same value
 * at any precision lower than the number of digits of the larger operand
 * plus `place − 1`. Otherwise the sum is exact.
 */
function alignedSum(
  a: BigDecimal,
  b: BigDecimal,
  limit: number,
  place: number = limit
): BigDecimal {
  const high = a.exponent > b.exponent ? a : b;
  let low = high === a ? b : a;
  if (high.exponent - (low.exponent + low._digitCount()) > limit)
    low = fromRaw(low.significand > 0n ? 1n : -1n, high.exponent - place);
  return fromRaw(
    high.significand * pow10(high.exponent - low.exponent) + low.significand,
    low.exponent
  );
}

/**
 * Construct a BigDecimal WITHOUT normalizing (trailing zeros not stripped).
 * The result may violate the normalized-uniqueness invariant, so it must be
 * consumed only by an operation that re-normalizes its own output (e.g.
 * `toPrecision`, which rounds and then calls `fromRaw`). Used by `div` to avoid
 * a redundant full-width normalize of the large pre-rounding quotient.
 * @internal
 */
function rawUnnormalized(sig: bigint, exp: number): BigDecimal {
  const bd = Object.create(BigDecimal.prototype) as BigDecimal;
  (bd as { significand: bigint }).significand = sig;
  (bd as { exponent: number }).exponent = exp;
  return bd;
}

/** Bound x^power within [3/4, 4/3] using power·|x − 1| ≤ 1/4. */
function powerStaysNearOne(x: BigDecimal, power: bigint): boolean {
  const one = pow10(-x.exponent);
  const delta = x.significand - one;
  return 4n * power * (delta < 0n ? -delta : delta) <= one;
}

/**
 * A positive decimal `significand · 10^exponent` that is not normalized, with
 * `digits` the exact digit count of its significand.
 */
type RawPositive = { significand: bigint; exponent: number; digits: number };

/**
 * A bound of `x^power` (x > 0, power ≥ 1) of at most `prec` significant
 * digits: below the exact power for `'floor'`, above it for `'ceiling'`, and
 * equal to it when no product of the ladder has more than `prec` digits.
 * Every product is rounded outward.
 */
function positivePowerToward(
  x: BigDecimal,
  power: bigint,
  prec: number,
  direction: RoundDir
): RawPositive {
  const up = direction === 'ceiling';
  // A truncation of the significand with the digit count known from the
  // factors: one division, with no digit scan and no normalization, as
  // these dominate the cost of a product at a precision of a few hundred
  // digits.
  const round = (value: RawPositive): RawPositive => {
    if (value.digits <= prec) return value;
    const drop = value.digits - prec;
    const divisor = pow10(drop);
    let significand = value.significand / divisor;
    let exponent = value.exponent + drop;
    if (up && significand * divisor !== value.significand) {
      significand += 1n;
      // A carry to 10^prec keeps `prec` digits: 10^(prec − 1) · 10.
      if (significand === pow10(prec)) {
        significand = pow10(prec - 1);
        exponent += 1;
      }
    }
    return { significand, exponent, digits: prec };
  };
  const multiply = (a: RawPositive, b: RawPositive): RawPositive => {
    const significand = a.significand * b.significand;
    // The product has `a.digits + b.digits` digits or one fewer.
    const low = a.digits + b.digits - 1;
    return round({
      significand,
      exponent: a.exponent + b.exponent,
      digits: significand >= pow10(low) ? low + 1 : low,
    });
  };

  let base = round({
    significand: x.significand,
    exponent: x.exponent,
    digits: x._digitCount(),
  });
  // The lowest set bit of `power` gives the first factor of the result.
  while ((power & 1n) === 0n) {
    base = multiply(base, base);
    power >>= 1n;
  }
  let result = base;
  power >>= 1n;
  while (power > 0n) {
    base = multiply(base, base);
    if (power & 1n) result = multiply(result, base);
    power >>= 1n;
  }
  return result;
}

/** Shared decimal square root. The ordinary sqrt rounds halfway cases up. */
export function decimalSqrt(
  value: BigDecimal,
  prec: number,
  rounding: RoundDir | 'nearest'
): BigDecimal {
  const { significand, exponent } = value;
  if (significand < 0n || value.isNaN()) return BigDecimal.NAN;
  if (significand === 0n) return BigDecimal.ZERO;
  if (!Number.isFinite(exponent)) return BigDecimal.POSITIVE_INFINITY;

  // Split off the even exponent first. The scale depends only on the
  // number of digits and parity, even at the safe-integer exponent limits.
  const half = Math.floor(exponent / 2);
  const parity = exponent - 2 * half;
  const offset = Math.ceil((value._digitCount() + parity) / 2) - prec;
  const scale = parity - 2 * offset;
  const resultExponent = half + offset;
  if (scale >= 0)
    return fromRaw(
      bigintSqrt(significand * pow10(scale), rounding),
      resultExponent
    );

  // For R = significand / 10^(-scale), floor(sqrt(R)) ignores the
  // fractional part of R. For nearest, retain one more binary digit of
  // the root so floor(2 sqrt(R)) distinguishes even an exact half.
  const divisor = pow10(-scale);
  if (rounding === 'nearest') {
    const twice = bigintSqrt((significand << 2n) / divisor);
    return fromRaw((twice + 1n) >> 1n, resultExponent);
  }
  // A normalized significand has no trailing zero, so R is nonintegral.
  const lower = bigintSqrt(significand / divisor);
  return fromRaw(rounding === 'ceiling' ? lower + 1n : lower, resultExponent);
}

/** Round the square root or reciprocal square root of a positive decimal. */
function roundedPowerRoot(
  coefficient: bigint,
  powerExponent: number,
  reciprocal: boolean,
  prec: number
): BigDecimal {
  const exponent = reciprocal ? -powerExponent : powerExponent;
  const digits = bigintDigits(coefficient);
  // The reciprocal's leading digit lies one decade below the negation of the
  // coefficient's leading decade, except for a power of ten, which a bound
  // of `positivePowerToward` can be (it is not normalized).
  const decade = reciprocal
    ? exponent - (coefficient === pow10(digits - 1) ? digits - 1 : digits)
    : exponent + digits - 1;
  const resultExponent = Math.floor(decade / 2) + 1 - prec;
  const scale = exponent - 2 * resultExponent;
  let numerator = reciprocal ? 1n : coefficient;
  let denominator = reciprocal ? coefficient : 1n;
  if (scale >= 0) numerator *= pow10(scale);
  else denominator *= pow10(-scale);

  // The scaled result is sqrt(numerator / denominator). Compare its exact
  // square to the square of the midpoint above the integer root.
  const lower = bigintSqrt(numerator / denominator);
  const midpointTwice = 2n * lower + 1n;
  const midpointSquared = denominator * midpointTwice * midpointTwice;
  const squareTimesFour = 4n * numerator;
  const roundUp =
    squareTimesFour > midpointSquared ||
    (squareTimesFour === midpointSquared && (lower & 1n) !== 0n);
  return fromRaw(roundUp ? lower + 1n : lower, resultExponent);
}

/**
 * Round a magnitude `mant · 10^exp` (mant ≥ 0) to `prec` significant digits.
 * `inexact` flags a nonzero discarded tail below mant's last digit. `up` rounds
 * the magnitude away from zero (otherwise toward zero / truncate). Returns the
 * rounded [mantissa, exponent]. Used by directed division.
 */
function roundMagnitudeToward(
  mant: bigint,
  inexact: boolean,
  exp: number,
  prec: number,
  up: boolean,
  knownDigits?: number
): [bigint, number] {
  if (mant === 0n) return [up && inexact ? 1n : 0n, exp];
  // `knownDigits`, when supplied, must equal `bigintDigits(mant)` exactly (the
  // caller derived it from operand sizes — e.g. `divToward`, whose quotient
  // digit count follows from the dividend/divisor digit counts). It lets us
  // skip the full-width `bigintDigits` scan of the pre-round mantissa.
  const digits = knownDigits ?? bigintDigits(mant);
  if (digits <= prec) return [up && inexact ? mant + 1n : mant, exp];
  const drop = digits - prec;
  const divisor = pow10(drop);
  let q = mant / divisor;
  const hasTail = inexact || mant % divisor !== 0n;
  if (up && hasTail) q += 1n;
  return [q, exp + drop];
}

/**
 * Strip trailing zeros from the significand and adjust the exponent.
 * Zero always normalizes to { 0n, 0 }.
 */
const _1e3 = 1000n;

function normalize(sig: bigint, exp: number): [bigint, number] {
  if (sig === 0n) return [0n, 0];

  // Fast exits for the common case of no trailing decimal zero (a trailing zero
  // needs both a factor of 2 and a factor of 5). Odd significands can't have
  // one — a single bit test, no bigint division. Even significands not divisible
  // by 10 (ending in 2/4/6/8) can't either. Both short-circuit the mod loops
  // below with identical output; ~half of all significands are odd.
  if ((sig & 1n) !== 0n) return [sig, exp];
  if (sig % 10n !== 0n) return [sig, exp];

  // The zeros are removed in blocks of 9 digits, then of 18, 36, … digits
  // while the block divides the significand, then of half the size at each
  // step down to 9. One division per 9 digits took a time quadratic in the
  // number of zeros: about 0.4 s for the exact integer 10^100000.
  let k = 9;
  while (sig % pow10(k) === 0n) {
    sig /= pow10(k);
    exp += k;
    k *= 2;
  }
  while (k > 9) {
    k /= 2;
    if (sig % pow10(k) === 0n) {
      sig /= pow10(k);
      exp += k;
    }
  }
  while (sig % _1e3 === 0n) {
    sig /= _1e3;
    exp += 3;
  }
  while (sig % 10n === 0n) {
    sig /= 10n;
    exp += 1;
  }
  return [sig, exp];
}

/**
 * Construct (significand, exponent) from a JavaScript number.
 * Handles NaN, +/-Infinity, integers, and floats.
 */
function fromNumber(value: number): [bigint, number] {
  if (Number.isNaN(value)) return [0n, NaN];
  if (value === Infinity) return [1n, Infinity];
  if (value === -Infinity) return [-1n, Infinity];

  // Integer fast-path (avoids toString round-trip for safe integers). A
  // double past the safe integers takes the general case, so `1e200` is the
  // decimal `1e200` (the shortest digits that round-trip), not the binary
  // value of the double (`99999999999999996973…`), as for any other float.
  if (Number.isSafeInteger(value)) return normalize(BigInt(value), 0);

  // General case: use the string representation produced by the engine.
  // This avoids hand-rolling binary-to-decimal conversion and gives us
  // exactly the digits that `Number.prototype.toString()` guarantees.
  return fromString(value.toString());
}

/**
 * Parse a decimal string into (significand, exponent).
 *
 * Accepted formats:
 *   "123", "-42", "0"                    — integers
 *   "123.456", "-0.001", ".5"            — decimal point
 *   "1.5e10", "1.5E-3", "-2.5e+4"       — scientific notation
 *   "00123.4500"                         — leading/trailing zeros
 */
function fromString(s: string): [bigint, number] {
  s = s.trim();
  if (s === '' || s === 'NaN') return [0n, NaN];
  if (s === 'Infinity' || s === '+Infinity') return [1n, Infinity];
  if (s === '-Infinity') return [-1n, Infinity];

  // Split off scientific-notation exponent if present
  let mantissa: string;
  let explicitExp = 0;

  const eIdx = s.search(/[eE]/);
  if (eIdx !== -1) {
    mantissa = s.slice(0, eIdx);
    explicitExp = Number(s.slice(eIdx + 1));
    if (!Number.isFinite(explicitExp)) return [0n, NaN]; // malformed exponent
  } else {
    mantissa = s;
  }

  // Determine sign
  let negative = false;
  if (mantissa.startsWith('-')) {
    negative = true;
    mantissa = mantissa.slice(1);
  } else if (mantissa.startsWith('+')) {
    mantissa = mantissa.slice(1);
  }

  // Split at decimal point
  const dotIdx = mantissa.indexOf('.');
  let intPart: string;
  let fracPart: string;

  if (dotIdx === -1) {
    intPart = mantissa;
    fracPart = '';
  } else {
    intPart = mantissa.slice(0, dotIdx);
    fracPart = mantissa.slice(dotIdx + 1);
  }

  // Remove leading zeros from intPart (but keep at least one digit)
  intPart = intPart.replace(/^0+/, '') || '0';

  // Combine into a single digit string (no decimal point)
  const digits = intPart + fracPart;

  if (digits.length === 0 || !/^\d+$/.test(digits)) return [0n, NaN];

  let sig = BigInt(digits);
  if (negative) sig = -sig;

  // The implicit exponent from the fractional digits
  const implicitExp = -fracPart.length;

  return normalize(sig, implicitExp + explicitExp);
}

/**
 * The double nearest to `significand · 10^exponent`, rounded to nearest with
 * ties to even, exactly as `Number()` rounds the decimal string of the value.
 * `adjustedExp` is the decimal exponent of the leading digit; the caller
 * keeps it in (−300, 300), so the result is a normal double (no overflow, no
 * subnormal).
 *
 * The value is scaled by 2^s so that the integer quotient `q` has about 70
 * bits. When the division leaves a remainder, the lowest bit of `q` is set (a
 * "sticky" bit): `q` then has more than 54 bits, so this bit is below the
 * rounding position and only tells `Number(q)` that the true value is above
 * `q`. A value exactly half-way between two doubles thus rounds to even, and a
 * value just above or below it rounds away from it, as with the exact
 * decimal. `Number(q)` rounds correctly, and the final scaling by a power of
 * two is exact for a normal double.
 */
function longSignificandToNumber(
  significand: bigint,
  exponent: number,
  adjustedExp: number
): number {
  const negative = significand < 0n;
  let num = negative ? -significand : significand;
  let den = 1n;
  if (exponent >= 0) num *= pow10(exponent);
  else den = pow10(-exponent);
  // |value| is in [10^adjustedExp, 10^(adjustedExp+1)): a scale of 2^s gives
  // a quotient between about 2^66 and 2^74.
  const s = 70 - Math.floor(adjustedExp * 3.321928094887362); // log2(10)
  if (s > 0) num <<= BigInt(s);
  else if (s < 0) den <<= BigInt(-s);
  let q = num / den;
  if (q * den !== num) q |= 1n;
  // Scale by 2^−s in two steps: a single 2^−s can overflow or underflow.
  const half = Math.trunc(-s / 2);
  const result = Number(q) * 2 ** half * 2 ** (-s - half);
  return negative ? -result : result;
}
