import { BigDecimal } from '../../big-decimal/index.js';

import { Rational, SmallInteger } from '../numerics/types.js';
import {
  canonicalInteger,
  gcd,
  isOutsideNormalDoubleRange,
  MACHINE_PRECISION,
  SMALL_INTEGER,
} from '../numerics/numeric.js';
import { bigintNthRoot } from '../numerics/bigint.js';
import {
  isOne,
  isZero,
  reducedRational,
  smallestStorage,
  neg,
  isPositive,
  isInteger,
  isNegativeOne,
  rationalAsFloat,
  add,
  mul,
  isMachineRational,
  rationalGcd,
  inverse,
} from '../numerics/rationals.js';
import {
  ExactNumericValueData,
  NumericValue,
  NumericValueFactory,
} from './types.js';
import { MathJsonExpression } from '../../math-json/types.js';
import { numberToExpression } from '../numerics/expression.js';
import { numberToString } from '../numerics/strings.js';
import { NumericPrimitiveType } from '../../common/type/types.js';

// Shared frozen zero imaginary component: real values (the overwhelmingly
// common case) all point to this singleton, so no per-instance allocation is
// made for the imaginary part. NEVER mutate its elements (it is frozen; the
// fields referencing it are only ever *reassigned* by `normalize()`).
const ZERO_IM_RATIONAL: Rational = Object.freeze([0, 1]) as unknown as Rational;

/** Construction-time writable view of `ExactNumericValue`'s `readonly` value
 * fields. The `readonly` markers are compile-time-only, so this cast erases
 * to nothing: the private normalization methods use it to mutate in place
 * (no intermediate object on the per-instance hot path) while every other
 * assignment site in the codebase is a compile error. Do NOT export or use
 * outside the constructor-called normalization methods. */
type WritableExact = {
  rational: Rational;
  radical: number;
  im: number;
  imRational: Rational;
  imRadical: number;
};

/** An exact component: a rational multiple of the square root of a positive
 * integer. Used for the per-component arithmetic of complex exact values. */
type ExactComponent = { rat: Rational; rad: number };

/**
 * The number of digits of the big decimal of a root (`√7`, `2√3/5`, `√2.5`) at
 * the working precision `prec`: four digits more, and at least 25.
 *
 * A root is often a factor of a product. With the working precision only, the
 * last digit of the product would depend on the order of the factors: at 60
 * digits, `0.1·2·√7·(1/3)` and `0.2·√7·(1/3)` would be two values. The digits
 * are added to the root, not where a product is computed, so that every route
 * (`evaluate()`, `.N()`, a call that returns `√7`) reads the same decimal. The
 * root of a float has them too, so that `√2 − √2.0` is 0.
 *
 * At least 25, because a machine-precision engine has the working precision
 * 15, and a root rounded to 15 digits before its `.toNumber()` conversion is a
 * wrong double (√175 came out 265 ulp off). 25 digits keep the double exact
 * (17 are needed).
 */
export function rootDigits(prec: number): number {
  return Math.max(prec + 4, 25);
}

/**
 * `x`, a root computed with more than `rootDigits(prec)` digits, rounded to
 * `rootDigits(prec)` digits.
 *
 * The result is rounded again, to `prec` digits, when it is printed or
 * compared, and that gives the correct last digit: when the first rounding
 * gives the middle of two decimals of `prec` digits (`…8|50003` rounded to
 * `…8|5000`), the result is moved by one unit of its last digit, toward the
 * root.
 *
 * `side(y)` is the sign of `y` minus the root. Give it when it can be computed
 * without rounding: `x` itself can be such a middle when the root is not one
 * (`√1.00000000000000000003` at 21 digits).
 */
export function roundRoot(
  x: BigDecimal,
  prec: number,
  side: (y: BigDecimal) => number = (y) => y.cmp(x)
): BigDecimal {
  const digits = rootDigits(prec);
  const y = x.toPrecision(digits);
  const below = y.toPrecisionToward(prec, 'floor');
  const above = y.toPrecisionToward(prec, 'ceiling');
  if (below.eq(above) || !below.add(above).eq(y.mul(2))) return y;
  const unit = above.sub(below).mul(new BigDecimal(`1e${prec - digits}`));
  const s = side(y);
  if (s === 0) return y;
  return s > 0 ? y.sub(unit) : y.add(unit);
}

/** Whether `n` is an odd number divided by 2, such as `1/2` or `-3/2`. */
export function isHalfInteger(n: BigDecimal): boolean {
  return n.isFinite() && !n.isInteger() && n.mul(2).isInteger();
}

/** The power `xⁿ` of a real number. With a half-integer exponent it is a root
 * (`5^(3/2)` is `5√5`) and has `rootDigits(prec)` digits. */
export function bigPower(
  x: BigDecimal,
  n: BigDecimal | number,
  prec: number
): BigDecimal {
  const e = new BigDecimal(n);
  if (!x.isPositive() || !x.isFinite() || !isHalfInteger(e))
    return x.pow(n, prec);
  const digits = rootDigits(prec) + 10;
  if (e.eq(0.5)) return roundRoot(x.sqrt(digits), prec, (y) => y.mul(y).cmp(x));
  if (e.eq(-0.5))
    return roundRoot(x.pow(e, digits), prec, (y) => y.mul(y).mul(x).cmp(1));
  return roundRoot(x.pow(e, digits), prec);
}

/**
 * An ExactNumericValue is the sum of two components, each the product of a
 * rational number and a square root of an integer:
 *
 *     (a/b)·√c + (k/l)·√m · i   where a, b, c, k, l, m are integers
 *
 * The representable set is one radical times a Gaussian rational,
 * `√c·(p + q·i)` with `p`, `q` rationals (see `ExactNumericValueData`):
 * - real values: any `(a/b)·√c` (the imaginary component is 0);
 * - pure-imaginary values: the real component is 0 (e.g. `√2·i`);
 * - both components non-zero: the two radicals are EQUAL, `c = m` (e.g.
 *   `2+3i`, where `c = m = 1`, or `√2 + √2·i = √2·(1 + i)`).
 *
 * This set is closed under multiplication, division, inversion, negation
 * and conjugation, but not under addition, as the real set is not
 * (`√2 + √3` has no exact form). A value that would need two DIFFERENT
 * radicals on its non-zero components (e.g. `1 + √2·i`) is NOT
 * representable: operations whose result leaves the set fall back to the
 * (inexact) float lane via `factory`, as real radical operations do when
 * radicals are incompatible.
 *
 * Each value has one stored form: a zero real component stores `radical`
 * 1, a zero imaginary component stores `imRadical` 1, both radicals are
 * square-free and both rationals are reduced with a positive denominator.
 * So two values are equal exactly when their fields are equal (`eq()`).
 *
 * Note that ExactNumericValue does not "know" about BigNumericValue, but
 * BigNumericValue "knows" about ExactNumericValue.
 *
 */
export class ExactNumericValue extends NumericValue {
  declare __brand: 'ExactNumericValue';

  // NOTE (perf review, P2-5B): instances are immutable post-construction,
  // and since 2026-07-18 the compiler enforces it: the value fields are
  // `readonly`, and the only writers besides the constructor are the
  // construction-time `private` normalization methods (`normalize`,
  // `_normalizeIm`, `_clearIm`), which mutate in place through a localized
  // `WritableExact` cast rather than building an intermediate object (the
  // constructor is on the hot path of every exact number). Any new
  // assignment site — or any post-construction `normalize()` call — is now
  // a compile error instead of a convention violation. (The `im` field IS a
  // cached derived value, written only by those same construction-time
  // paths.) `bignumRe` below still deliberately stays uncached — see the
  // note there before memoizing it.
  //
  // Hidden-class note: all fields are initialized for every instance in the
  // same order (field initializers + constructor), so all instances share a
  // single shape regardless of whether they are real or complex.
  readonly rational: Rational;
  readonly radical: number; // An integer > 0

  // Cached machine value of the imaginary part (0 for real values): the
  // read path of `.im` is a plain data-field load, never a conversion.
  readonly im: number = 0;

  // The exact imaginary component: imRational · √imRadical.
  // For real values these stay at the shared frozen defaults (no
  // per-instance allocation on the real path).
  readonly imRational: Rational = ZERO_IM_RATIONAL;
  readonly imRadical: number = 1; // An integer > 0

  factory: NumericValueFactory;

  /** The caller is responsible to make sure the input is valid, i.e.
   * - rational is a fraction of integers (but it may not be reduced)
   * - radical is an integer
   * - the value is in the representable set (one radical times a Gaussian
   *   rational — see the class comment)
   *
   * `reduced` states that `rational` is in lowest terms, with a positive
   * denominator, and that `radical` is square-free. The GCD is then skipped:
   * its time grows with the square of the number of digits, and it reads no
   * deadline.
   */
  constructor(
    value: number | bigint | ExactNumericValueData,
    factory: NumericValueFactory,
    reduced = false
  ) {
    super();
    this.factory = factory;

    if (typeof value === 'number') {
      console.assert(!Number.isFinite(value) || Number.isInteger(value));
      // The symmetric half of the bigint normalization below (the Tycho item
      // 178(b) residual): an integer-valued machine number BEYOND the safe
      // range is stored as a bigint — the storage the parse route produces —
      // so one exact integer has ONE storage form on either side of 2^53
      // (machine below, bigint above) and `isSame ⇒ equal hash` holds across
      // construction routes (`ce.box(1e16)` vs the parse of its own
      // serialization hashed differently; `2^53` itself was clean). The
      // conversion is exact: every integer-valued float64 converts to BigInt
      // losslessly. Serialization follows the storage, so such literals now
      // format with the bigint compaction (`1e+16`, not `10000000000000000`).
      if (Number.isFinite(value) && !Number.isSafeInteger(value)) {
        this.rational = [BigInt(value), BigInt(1)];
        this.radical = 1;
        return;
      }
      this.rational = [value, 1];
      this.radical = 1;
      return;
    }

    if (typeof value === 'bigint') {
      // Store a bigint that fits the safe-integer range as a MACHINE integer.
      // This is the same normalization `reducedRational()` already applies
      // (`numerics/rationals.ts`), and one exact integer must not have two
      // storage forms: `numberToString()` compacts a bigint with more than
      // five trailing zeros to an exponent (`1e+11`) while formatting the
      // identical machine integer in full (`100000000000`), and
      // `BoxedNumber.hash` hashes that string. Without this, `ce.box(1e11)`
      // (machine) and `ce.parse("100\,000\,000\,000")` (bigint) were `isSame`
      // yet hashed differently, breaking the documented `isSame ⇒ equal hash`
      // contract. Reported by the Tycho team as item 178(b). Magnitudes beyond
      // the safe range stay bigint, so bignum results keep their compact
      // exponent form.
      if (
        value <= BigInt(Number.MAX_SAFE_INTEGER) &&
        value >= BigInt(Number.MIN_SAFE_INTEGER)
      ) {
        this.rational = [Number(value), 1];
        this.radical = 1;
        return;
      }
      this.rational = [value, BigInt(1)];
      this.radical = 1;
      return;
    }

    console.assert(typeof value !== 'object' || !('im' in value));

    const decimal: bigint | number = 1;

    console.assert(typeof decimal !== 'number' || Number.isInteger(decimal));

    if (decimal == 0) {
      this.rational = [0, 1];
      this.radical = 1;
      return;
    }

    let rational: Rational = value.rational
      ? ([...value.rational] as Rational)
      : ([1, 1] as const);
    if (decimal != 1) {
      if (typeof decimal === 'bigint')
        rational = mul(rational, [decimal, BigInt(1)]);
      else rational = mul(rational, [decimal as number, 1]);
    }
    this.rational = rational;

    this.radical = value.radical ?? 1;
    console.assert(this.radical <= SMALL_INTEGER && this.radical >= 1);

    if (value.imRational !== undefined || value.imRadical !== undefined) {
      this.imRational = value.imRational
        ? ([...value.imRational] as Rational)
        : ([1, 1] as const);
      this.imRadical = value.imRadical ?? 1;
      console.assert(this.imRadical <= SMALL_INTEGER && this.imRadical >= 1);
    }

    this.normalize(reduced);
  }

  get type(): NumericPrimitiveType {
    if (this.isNaN) return 'nan';
    // A signed real infinity claims `infinity` — since the retirement of
    // the one-word signed-pair name (ruling L5, 2026-08-31) there is no
    // narrower PRIMITIVE to claim. A consumer that needs the "infinite AND
    // real AND signed" guarantee reads the VALUE's sign
    // (`isPositiveInfinity`/`isNegativeInfinity`), or tests against the
    // union `+oo | -oo` at the type level.
    if (this.isPositiveInfinity || this.isNegativeInfinity) return 'infinity';
    // a/b√c -> real number (c can't be a perfect square)
    if (this.isComplex) return isZero(this.rational) ? 'imaginary' : 'complex';
    if (this.radical !== 1) {
      console.assert(!isZero(this.rational));
      return 'real';
    }
    return isInteger(this.rational) ? 'integer' : 'rational';
  }

  get isExact(): boolean {
    return true;
  }

  get asExact(): NumericValue | undefined {
    return this;
  }

  toJSON(): MathJsonExpression {
    if (this.isNaN) return 'NaN';
    if (this.isPositiveInfinity) return 'PositiveInfinity';
    if (this.isNegativeInfinity) return 'NegativeInfinity';
    if (this.isZero) return 0;
    if (this.isOne) return 1;
    if (this.isNegativeOne) return -1;

    // Complex exact value: serialize as `['Complex', re, im]` where each
    // component uses the same exact shapes as the real serialization below.
    // This is lossless: boxing `['Complex', …]` with exact components
    // reconstructs the same exact value (see the `Complex` handling in
    // `box.ts`), so `ce.expr(x.json).isSame(x)` holds.
    if (this.isComplex)
      return [
        'Complex',
        isZero(this.rational)
          ? 0
          : componentToExpression(this.rational, this.radical),
        componentToExpression(this.imRational, this.imRadical),
      ];

    return componentToExpression(this.rational, this.radical);
  }

  /** For `reduced`, see the constructor. */
  clone(
    value: number | ExactNumericValueData,
    reduced = false
  ): ExactNumericValue {
    return new ExactNumericValue(value, this.factory, reduced);
  }

  /** Object.toString() */
  toString(): string {
    if (this.isZero) return '0';
    if (this.isOne) return '1';
    if (this.isNegativeOne) return '-1';

    if (this.isComplex) {
      // Complex exact value
      const imStr = componentToString(this.imRational, this.imRadical, true);
      if (isZero(this.rational)) return imStr;
      const rePart = componentToString(this.rational, this.radical);
      if (imStr.startsWith('-')) return `(${rePart} - ${imStr.slice(1)})`;
      return `(${rePart} + ${imStr})`;
    }

    return componentToString(this.rational, this.radical);
  }

  get sign(): -1 | 0 | 1 {
    if (isZero(this.rational)) return 0;
    if (isPositive(this.rational)) return 1;
    return -1;
  }

  get re(): number {
    return rationalAsFloat(this.rational) * Math.sqrt(this.radical);
  }

  // NOT memoized (perf review, P2-5B): this recomputes `new
  // BigDecimal(p).div(q)` on every access, which is real but small
  // repeated-conversion overhead. The field-immutability precondition is
  // now compiler-enforced (`rational`/`radical` are `readonly` as of
  // 2026-07-18), but a memo has a SECOND staleness axis: the result depends
  // on the working precision (a root has `rootDigits(prec)` digits, see
  // `_bignumComponent`). A naive lazy cache would serve a low-precision value
  // after `ce.precision` is raised — or cache an inflated value if first
  // accessed inside a guard-digits window.
  // Any memo must therefore store `{value, precision}` and recompute on
  // mismatch. Instrumented (2026-07-18) across representative workloads
  // (solve/integrate/Gaussian/simplify/Γ at 21d; ζ/Γ, Σ1/n², radical and
  // rational-matrix arithmetic at 50d): `_bignumComponent` runs 0–54 times
  // per *operation* (ζ and Σ folds: zero — the numeric kernels do BigDecimal
  // math directly and never convert through here), the integer shape
  // (radical = 1, denominator = 1, the one precision-independent, safely
  // cacheable case) is 0–15% of calls (small integers live as machine
  // numbers in BoxedNumber, not here), and NO instance was ever read twice —
  // a memo has no repeat accesses to serve and would only retain extra
  // memory. This is a cold path; it stays uncached.
  get bignumRe(): BigDecimal {
    return this._re(BigDecimal.precision);
  }

  /** bignum version of `.im` — exact even when the imaginary component
   * overflows the machine-float projection (e.g. `(2+3i)^1000`). */
  get bignumIm(): BigDecimal {
    return this._im(BigDecimal.precision);
  }

  bignumReAt(prec: number): BigDecimal {
    return this._re(prec);
  }

  bignumImAt(prec: number): BigDecimal {
    return this._im(prec);
  }

  /** The real part as a big decimal at the working precision `prec`. */
  private _re(prec: number): BigDecimal {
    return this._bignumComponent(this.rational, this.radical, prec);
  }

  /** The imaginary part as a big decimal at the working precision `prec`. */
  private _im(prec: number): BigDecimal {
    return this._bignumComponent(this.imRational, this.imRadical, prec);
  }

  private _bignumComponent(
    r: Rational,
    radical: number,
    prec: number
  ): BigDecimal {
    if (radical === 1) {
      // A machine-precision engine has the working precision
      // `MACHINE_PRECISION` (15), fewer than the 17 significant digits a
      // double carries, so a quotient rounded at that precision and then
      // converted with `.toNumber()` (the machine lane's `N()`, and every
      // `factory(bignumRe)` below) is a wrong double: `1/6` came out as
      // `0.166666666666667`, and `(1/6)·π` nine units in the last place from
      // `Math.PI / 6`. In machine mode the quotient is computed at 25 digits,
      // the floor the radical branch uses. At any other precision the working
      // precision is kept: a big-decimal engine prints exactly its digits,
      // and an engine below machine precision (`precision: 3`) numericizes
      // to that coarse precision by design (`6000001/2000000` is `3`).
      const p = doubleDigits(prec);
      if (r[1] === 1 || r[1] === 1n) return new BigDecimal(r[0]).toPrecision(p);
      return isMachineRational(r)
        ? new BigDecimal(r[0]).div(r[1], p)
        : new BigDecimal(r[0]).div(new BigDecimal(r[1]), p);
    }
    // rational × √radical: compute the two rounded factors with ten more
    // digits than the result, then round their exact product. The unrounded
    // product has a tail of about `prec` wrong digits, and a product of two
    // factors rounded at the digits of the result is off by up to ~2.5 ulp.
    const digits = rootDigits(prec) + 10;
    const quotient = isMachineRational(r)
      ? new BigDecimal(r[0]).div(r[1], digits)
      : new BigDecimal(r[0]).div(new BigDecimal(r[1]), digits);
    return roundRoot(quotient.mul(new BigDecimal(radical).sqrt(digits)), prec);
  }

  get numerator(): ExactNumericValue {
    // A complex value is its own numerator (mirrors MachineNumericValue)
    if (this.isComplex) return this;
    if (this.rational[1] == 1) return this;
    return this.clone({
      rational: isMachineRational(this.rational)
        ? [this.rational[0], 1]
        : [this.rational[0], BigInt(1)],
      radical: this.radical,
    });
  }

  get denominator(): ExactNumericValue {
    if (this.isComplex) return this.clone(1);
    if (isMachineRational(this.rational)) return this.clone(this.rational[1]);
    return this.clone({ rational: [this.rational[1], BigInt(1)] });
  }

  /** The float-lane representation of this value (used when an operation
   * result leaves the exact representable set). */
  private _toFloat(prec: number): NumericValue {
    if (!this.isComplex) return this.factory(this._re(prec));
    // The imaginary part is passed as a big decimal: its double `im` is `0`
    // for `10^{-800}` and `Infinity` for `10^{800}`, and it has only 16
    // digits.
    return this.factory({ re: this._re(prec), im: this._im(prec) });
  }

  private normalize(reduced: boolean): void {
    const w = this as WritableExact;
    console.assert(
      Number.isInteger(this.radical) &&
        this.radical > 0 &&
        Number.isFinite(this.radical)
    );

    //
    // 0/ Normalize the imaginary component. Real values (the common case)
    // exit on a single pointer comparison against the shared zero singleton.
    //
    if (this.imRational !== ZERO_IM_RATIONAL || this.imRadical !== 1)
      this._normalizeIm();

    //
    // Note: the order of the operations is significant
    //

    //
    // 1/ Propagate NaN
    //
    if (isNaN(this.radical)) {
      w.rational = [NaN, 1];
      w.radical = 1;
      if (this.isComplex) this._clearIm();
      return;
    }
    const [n, d] = this.rational;
    // a/0 is a pole: the signed infinity with the sign of `a` when `a ≠ 0`.
    // 0/0 has no value: NaN. A value with a non-zero imaginary part is NaN
    // too, because the exact lane has no representation of a complex
    // infinity.
    // Use double equal to catch both number and bigint
    if (d == 0) {
      w.rational =
        n == 0 || Number.isNaN(n) || this.isComplex
          ? [NaN, 1]
          : [n > 0 ? Infinity : -Infinity, 1];
      w.radical = 1;
      if (this.isComplex) this._clearIm();
      return;
    }
    // An infinite or NaN real part has no radical factor: `∞·√2` is `∞`.
    // The infinity is stored as `[±Infinity, 1]`. The value is `n / d`, so
    // the sign of a negative denominator applies (`[∞, -2]` is `−∞`), and an
    // infinite denominator gives NaN (`[∞, ∞]`). This test runs before the
    // sign of the denominator is normalized below. A bigint denominator is
    // converted to a double, as `nonFiniteValue()` in `numerics/rationals.ts`
    // does. Because `n` is not finite and `d` is not zero, `v` is never
    // finite.
    if (typeof n === 'number' && !Number.isFinite(n)) {
      const v = n / Number(d);
      w.rational = [Number.isNaN(v) ? NaN : v, 1];
      w.radical = 1;
      if (Number.isNaN(v) && this.isComplex) this._clearIm();
      return;
    }

    //
    // 2/ Is the rational or radical zero?
    //
    if (this.radical === 0 || n === 0) {
      w.rational = [0, 1];
      w.radical = 1;
      return;
    }

    //
    // 3/ If sqrt is a product of exact square, simplify
    // sqrt(75) = sqrt(25 * 3) = 5 * sqrt(3)
    //
    if (this.radical >= 4) {
      const [factor, root] = canonicalInteger(this.radical, 2);
      if (factor !== 1) w.rational = mul(this.rational, [factor, 1]);
      w.radical = root;
    }

    //
    // 3/ Reduce rational
    //

    w.rational = reduced
      ? smallestStorage(this.rational)
      : reducedRational(this.rational);

    // Representable-set invariant: a value with BOTH non-zero components
    // carries the same radical on both. (Callers must check before
    // constructing.)
    // The assert is gated on `isComplex` so the real-value hot path pays
    // nothing for it in from-source (assert-live) runs: for a real value the
    // invariant holds vacuously. The gate reads the exact imaginary part, not
    // the double `im`, which is `0` for an imaginary part too small for a
    // double (`10^{-800}`).
    if (this.isComplex)
      console.assert(
        !Number.isFinite(this.rational[0] as number) ||
          this.radical === this.imRadical
      );
  }

  /** Reset the imaginary component to (the shared) zero. */
  private _clearIm(): void {
    const w = this as WritableExact;
    w.imRational = ZERO_IM_RATIONAL;
    w.imRadical = 1;
    w.im = 0;
  }

  /** Normalize the imaginary component (`imRational · √imRadical`) and cache
   * its machine value in `im`. A NaN/non-finite imaginary component makes the
   * whole value NaN (the exact lane has no complex-infinity representation).
   */
  private _normalizeIm(): void {
    const w = this as WritableExact;
    console.assert(
      Number.isInteger(this.imRadical) &&
        this.imRadical >= 0 &&
        Number.isFinite(this.imRadical)
    );
    const [n, d] = this.imRational;
    // NaN or non-finite components propagate to NaN
    if (
      isNaN(this.imRadical) ||
      d == 0 ||
      (typeof n === 'number' && !Number.isFinite(n))
    ) {
      w.rational = [NaN, 1];
      w.radical = 1;
      this._clearIm();
      return;
    }
    if (this.imRadical === 0 || n === 0) {
      this._clearIm();
      return;
    }
    if (this.imRadical >= 4) {
      const [factor, root] = canonicalInteger(this.imRadical, 2);
      if (factor !== 1) w.imRational = mul(this.imRational, [factor, 1]);
      w.imRadical = root;
    }
    w.imRational = reducedRational(this.imRational);
    w.im =
      rationalAsFloat(this.imRational) *
      (this.imRadical === 1 ? 1 : Math.sqrt(this.imRadical));
  }

  get isNaN(): boolean {
    return Number.isNaN(this.rational[0]);
  }

  get isPositiveInfinity(): boolean {
    return this.rational[0] == Infinity;
  }

  get isNegativeInfinity(): boolean {
    return this.rational[0] == -Infinity;
  }

  get isComplexInfinity(): boolean {
    return false;
  }

  /** True if the exact imaginary part `imRational · √imRadical` is not zero.
   *
   * It is read from the exact rational, never from the cached double `im`:
   * `im` is `0` for an imaginary part too small for a double (the exact
   * `10^{-800}·i`), and that value is complex all the same. */
  get isComplex(): boolean {
    return !isZero(this.imRational);
  }

  get isZero(): boolean {
    return !this.isComplex && isZero(this.rational);
  }

  get isOne(): boolean {
    if (this.rational[0] !== this.rational[1]) return false;
    if (this.radical !== 1) return false;
    return !this.isComplex;
  }

  get isNegativeOne(): boolean {
    if (this.rational[0] !== -this.rational[1]) return false;
    if (this.radical !== 1) return false;
    return !this.isComplex;
  }

  sgn(): -1 | 0 | 1 | undefined {
    // The sign of a complex value is undefined
    if (this.isComplex) return undefined;
    if (Number.isNaN(this.rational[0])) return undefined;
    if (isZero(this.rational)) return 0;
    return isPositive(this.rational) ? 1 : -1;
  }

  N(prec: number = BigDecimal.precision): NumericValue {
    if (this.isZero || this.isOne || this.isNegativeOne) return this;
    if (!this.isComplex) {
      if (this.rational[1] == 1 && this.radical === 1) {
        // An integer stays exact, except in the machine lane (a factory
        // value with no big-decimal part) when its double is ±∞: `.N()`
        // promises a float, so an integer above the largest double
        // (`10^{800}`) gives the float +∞, as `10^{800}` written as a power
        // does. An integer that has a finite double stays exact. In the
        // big-decimal lane, the value is kept.
        if (!Number.isFinite(Number(this.rational[0]))) {
          const approx = this.factory(this._re(prec));
          if (approx.bignumRe === undefined) return approx;
        }
        return this;
      }
      return this.factory(this._re(prec));
    }
    // Every complex value goes to the float lane, a Gaussian integer
    // (`1 + i`) too: under `.N()` a complex value is always inexact. A float
    // complex value stays inexact when it meets an exact value in `add`,
    // `mul` or `div`, also when its parts are integers.
    return this._toFloat(prec);
  }

  neg(): ExactNumericValue {
    if (!this.isComplex) {
      if (this.isZero) return this;
      return this.clone({
        rational: neg(this.rational),
        radical: this.radical,
      });
    }
    return this.clone({
      rational: isZero(this.rational) ? this.rational : neg(this.rational),
      radical: this.radical,
      imRational: neg(this.imRational),
      imRadical: this.imRadical,
    });
  }

  inv(_prec: number = BigDecimal.precision): NumericValue {
    // Guard non-finite values before the bigint conversions below — otherwise
    // `BigInt(NaN)` / `BigInt(Infinity)` throw a RangeError.
    if (this.isNaN) return this;
    if (this.isPositiveInfinity || this.isNegativeInfinity)
      return this.clone(0); // 1/±∞ = 0
    if (this.isZero) return this.clone(Infinity); // 1/0 = ∞

    if (this.isOne) return this;
    if (this.isNegativeOne) return this;

    if (this.isComplex) {
      if (isZero(this.rational)) {
        // Pure imaginary: 1/(q√r·i) = −(1/(q·r))·√r·i
        const [a, b] = this.imRational;
        return this.clone({
          rational: [0, 1],
          imRational: neg(
            mul(
              [BigInt(b), BigInt(1)],
              inverse([BigInt(a) * BigInt(this.imRadical), BigInt(1)])
            )
          ),
          imRadical: this.imRadical,
        });
      }
      // One radical times a Gaussian rational (both components carry the
      // radical r by the set invariant):
      // 1/(√r·(a+bi)) = √r·(a − bi)/(r·(a² + b²))
      const a = this.rational;
      const b = this.imRational;
      const r = this.radical;
      const invNorm = inverse(mul(add(mul(a, a), mul(b, b)), [r, 1]));
      return this.clone({
        rational: mul(a, invNorm),
        radical: r,
        imRational: neg(mul(b, invNorm)),
        imRadical: r,
      });
    }

    // inv(a/b√c) = b/(a√c) = (b√c)/(ac) = (b/ac)√c

    return this.clone(
      {
        rational: mul(
          [BigInt(this.rational[1]), BigInt(1)],
          inverse([BigInt(this.rational[0]) * BigInt(this.radical), BigInt(1)])
        ),
        radical: this.radical,
      },
      // `b/a` is in lowest terms when `a/b` is, but `c` can divide `b`.
      this.radical === 1
    );
  }

  add(
    other: number | NumericValue,
    prec: number = BigDecimal.precision
  ): NumericValue {
    if (typeof other === 'number') {
      if (other === 0) return this;
      if (!this.isComplex) {
        if (Number.isInteger(other) && this.radical === 1)
          return this.clone({
            rational: add(this.rational, [other, 1]),
          });
        return this.factory(this._re(prec)).add(other, prec);
      }
      // Complex + machine number: exact only for an integer added to a
      // Gaussian rational (an integer next to a pure-imaginary radical would
      // put a radical-free real component beside an im radical — that IS in
      // the set only when imRadical is 1, which the check covers).
      if (Number.isInteger(other) && this.radical === 1 && this.imRadical === 1)
        return this.clone({
          rational: add(this.rational, [other, 1]),
          imRational: this.imRational,
          imRadical: 1,
        });
      return this._toFloat(prec).add(other, prec);
    }
    // Only an exact 0 is an identity: a float 0 makes the sum a float
    // (`-2 + 0.0` is the float `-2`), which the float lane below computes.
    if (other.isZero && other.isExact) return this;
    if (this.isZero) return other;

    // An inexact operand makes the sum inexact, also a float complex value
    // whose parts are integers (`1/2 + 1.0i` is a float)
    if (!(other instanceof ExactNumericValue)) return other.add(this, prec);

    if (!this.isComplex && !other.isComplex) {
      // Can we keep a rational result?
      // Yes, if both numbers are rational and have the same radical

      if (this.radical === other.radical) {
        return this.clone({
          rational: add(this.rational, other.rational),
          radical: this.radical,
        });
      }

      return this.factory(this._re(prec)).add(other, prec);
    }

    // At least one operand is complex: combine per-component; fall back to
    // the float lane when a component pair is incompatible or the result
    // leaves the representable set (mirroring the real radical rule above).
    const re = addComponents(
      { rat: this.rational, rad: this.radical },
      { rat: other.rational, rad: other.radical }
    );
    if (re !== null) {
      const im = addComponents(
        { rat: this.imRational, rad: this.imRadical },
        { rat: other.imRational, rad: other.imRadical }
      );
      if (im !== null && componentsInSet(re, im))
        return this.clone({
          rational: re.rat,
          radical: re.rad,
          imRational: im.rat,
          imRadical: im.rad,
        });
    }
    return this._toFloat(prec).add(other, prec);
  }

  sub(other: NumericValue, prec: number = BigDecimal.precision): NumericValue {
    return this.add(other.neg(), prec);
  }

  mul(
    other: number | BigDecimal | NumericValue,
    prec: number = BigDecimal.precision
  ): NumericValue {
    if (other === 0) {
      if (this.isPositiveInfinity || this.isNegativeInfinity || this.isNaN)
        return this.clone(NaN);
      return this.clone(0);
    }
    if (other === 1) return this;
    if (other === -1) return this.neg();
    if (typeof other === 'number') {
      if (Number.isInteger(other)) {
        if (!this.isComplex)
          return this.clone({
            rational: mul(this.rational, [other, 1]),
            radical: this.radical,
          });
        // Integer scaling stays in the representable set
        return this.clone({
          rational: mul(this.rational, [other, 1]),
          radical: this.radical,
          imRational: mul(this.imRational, [other, 1]),
          imRadical: this.imRadical,
        });
      }
      if (!this.isComplex) {
        const approx = this.factory(this._re(prec));
        // In the machine lane (a factory value with no big-decimal part),
        // a value whose double underflows to 0, overflows to ±∞ or is
        // subnormal loses its value or its digits before the product.
        // Multiply the big-decimal values first: `1e300 · 1/10^400` is then
        // `1e-100`, not 0. A big-decimal product is exact.
        if (
          approx.bignumRe === undefined &&
          isOutsideNormalDoubleRange(approx.re) &&
          Number.isFinite(other)
        )
          return this.factory(this._re(prec).mul(other));
        return approx.mul(other, prec);
      }
      return this._toFloat(prec).mul(other, prec);
    }
    if (other instanceof BigDecimal) return this.factory(other).mul(this, prec);
    // An inexact complex value makes the product inexact, also when its
    // parts are integers (`3·1.0i` is a float). It knows how to multiply by
    // `this`; an exact complex `other` is handled by the exact section below.
    if (other.isComplex && !(other instanceof ExactNumericValue))
      return other.mul(this, prec);

    if (other.isZero) {
      if (this.isPositiveInfinity || this.isNegativeInfinity || this.isNaN)
        return this.clone(NaN);
      return other;
    }
    // Only an exact ±1 is an identity: a float ±1 makes the product a float
    if (other.isExact && other.isOne) return this;
    if (other.isExact && other.isNegativeOne) return this.neg();
    if (other.isNaN) return other;

    if (this.isZero) {
      if (
        other.isPositiveInfinity ||
        other.isNegativeInfinity ||
        other.isComplexInfinity ||
        other.isNaN
      )
        return this.clone(NaN);
      return this;
    }
    if (this.isOne) return other;
    if (this.isNegativeOne) return other.neg();

    if (!(other instanceof ExactNumericValue)) return other.mul(this, prec);

    if (!this.isComplex && !other.isComplex) {
      const radical = BigInt(this.radical) * BigInt(other.radical);
      if (radical > BigInt(SMALL_INTEGER)) {
        // A radicand above 10⁶ is not stored. Take its square factors out
        // first: `√17·√323323 = √5496491 = 17√19019` stays exact. The value
        // becomes a float only when the square-free part is still above 10⁶.
        const parts = exactSqrtParts(radical, 1n);
        if (parts === null)
          return this.factory(this._re(prec)).mul(other, prec);
        return this.clone({
          rational: mul(mul(this.rational, other.rational), parts.rational),
          radical: parts.radical,
        });
      }

      return this.clone({
        rational: mul(this.rational, other.rational),
        radical: Number(radical),
      });
    }

    // At least one operand is complex:
    // (A + B·i)(C + D·i) = (AC − BD) + (AD + BC)·i, per-component.
    // Falls back to the float lane when a component product or sum is not
    // representable (incompatible radicals / radical too large), mirroring
    // the real radical rule above.
    const A: ExactComponent = { rat: this.rational, rad: this.radical };
    const B: ExactComponent = { rat: this.imRational, rad: this.imRadical };
    const C: ExactComponent = { rat: other.rational, rad: other.radical };
    const D: ExactComponent = { rat: other.imRational, rad: other.imRadical };

    const AC = mulComponents(A, C);
    const BD = mulComponents(B, D);
    const AD = mulComponents(A, D);
    const BC = mulComponents(B, C);
    if (AC !== null && BD !== null && AD !== null && BC !== null) {
      const re = addComponents(AC, negComponent(BD));
      const im = addComponents(AD, BC);
      if (re !== null && im !== null && componentsInSet(re, im))
        return this.clone({
          rational: re.rat,
          radical: re.rad,
          imRational: im.rat,
          imRadical: im.rad,
        });
    }
    return this._toFloat(prec).mul(other, prec);
  }

  div(
    other: SmallInteger | NumericValue,
    prec: number = BigDecimal.precision
  ): NumericValue {
    if (typeof other === 'number') {
      if (other === 1) return this;
      if (other === -1) return this.neg();
      if (other === 0) {
        // The same answers as for an exact 0 divisor below: `0/0` and
        // `NaN/0` are NaN, a complex value over 0 is the complex infinity,
        // and a real value over 0 is the infinity with the sign of the
        // value (`5/0 = ∞`, `−5/0 = −∞`).
        if (this.isNaN || this.isZero) return this.clone(NaN);
        if (this.isComplex) return this.factory({ im: Infinity });
        return this.clone(this.sign * Infinity);
      }
      if (!this.isComplex)
        return this.clone({
          rational: mul(this.rational, [1, other]),
          radical: this.radical,
        });
      // Integer scaling stays in the representable set
      return this.clone({
        rational: mul(this.rational, [1, other]),
        radical: this.radical,
        imRational: mul(this.imRational, [1, other]),
        imRadical: this.imRadical,
      });
    }

    if (this.isNaN) return this;
    // Only an exact ±1 is an identity: a float ±1 makes the quotient a float
    if (other.isExact && other.isOne) return this;
    if (other.isExact && other.isNegativeOne) return this.neg();
    if (this.isZero) {
      if (other.isZero) return this.clone(NaN);
      return other.isNaN ? other : this;
    }
    if (other.isNaN) return other;
    if (other.isZero) {
      if (this.isComplex) return this.factory({ im: Infinity }); // complex/unsigned ∞
      return this.clone(this.sign * Infinity);
    }

    let exactOther: ExactNumericValue;
    if (other instanceof ExactNumericValue) exactOther = other;
    else {
      // An inexact divisor makes the quotient inexact, also a float complex
      // value whose parts are integers (`3/1.0i` is a float)
      const approx = this._toFloat(prec);
      // In the machine lane (a factory value with no big-decimal part),
      // a real value whose double underflows to 0, overflows to ±∞ or is
      // subnormal loses its value or its digits before the quotient.
      // Divide the big-decimal values first: `(1/10^400) / 1e-300` is then
      // `1e-100`, not `0 / 1e-300`.
      if (
        !this.isComplex &&
        !other.isComplex &&
        approx.bignumRe === undefined &&
        isOutsideNormalDoubleRange(approx.re) &&
        Number.isFinite(other.re)
      ) {
        const divisor = other.re;
        return this.factory(this._re(prec).div(divisor, doubleDigits(prec)));
      }
      // The same with a complex value: `10^{309} / 10.0i` is `-1e308i`, not
      // the `~oo` of `∞ / 10i`.
      if (
        approx.bignumRe === undefined &&
        (this.isComplex || other.isComplex) &&
        Number.isFinite(other.re) &&
        Number.isFinite(other.im) &&
        hasExactPartOutsideDoubleRange(this, prec)
      )
        return this.factory(
          bigComplexQuotient(
            this._re(prec),
            this.isComplex ? this._im(prec) : new BigDecimal(0),
            new BigDecimal(other.re),
            new BigDecimal(other.im),
            prec
          )
        );
      return approx.div(other, prec);
    }

    if (this.isComplex || exactOther.isComplex) {
      // z/w = z · (1/w): the inverse of an exact value in the representable
      // set is itself exactly representable (conjugate/norm for a Gaussian
      // rational; a pure-imaginary radical inverts to one), and `mul` handles
      // the (possible) fallback to the float lane.
      const oi = exactOther.inv(prec);
      if (oi instanceof ExactNumericValue) return this.mul(oi, prec);
      return this._toFloat(prec).div(exactOther, prec);
    }

    // A finite value over ±∞ is 0, and ±∞/±∞ has no value. The code below
    // converts the parts of the divisor to bigints, which throws for an
    // infinite part.
    if (exactOther.isPositiveInfinity || exactOther.isNegativeInfinity)
      return this.clone(
        this.isPositiveInfinity || this.isNegativeInfinity ? NaN : 0
      );

    // (a/b √c) / (d/e √f) = (ae/bdf) * √(cf)
    const rational = mul(this.rational, [
      BigInt(exactOther.rational[1]),
      BigInt(exactOther.rational[0]) * BigInt(exactOther.radical),
    ]);

    const radical = BigInt(this.radical) * BigInt(exactOther.radical);
    if (radical > BigInt(SMALL_INTEGER)) {
      // As in `mul`: take the square factors out of the radicand before the
      // value becomes a float.
      const parts = exactSqrtParts(radical, 1n);
      if (parts === null)
        return this.factory(this._re(prec)).div(exactOther, prec);
      return this.clone({
        rational: mul(rational, parts.rational),
        radical: parts.radical,
      });
    }

    return this.clone({ rational, radical: Number(radical) });
  }

  pow(
    exponent: number | NumericValue | { re: number; im: number },
    prec: number = BigDecimal.precision
  ): NumericValue {
    console.assert(!Array.isArray(exponent));
    // if (Array.isArray(exponent)) exponent = exponent[0] / exponent[1];

    if (this.isNaN) return this;
    if (typeof exponent === 'number' && isNaN(exponent)) return this.clone(NaN);
    // `1^r` is the exact `1` for every finite exponent. Without this early
    // return a rational exponent goes through the big-number route and comes
    // back as an INEXACT `1`, which then makes every product it is folded
    // into a float: `(1/3)·(x²+1)^(−2/3)` evaluated to
    // `0.333…/(x²+1)^(2/3)` because the coefficient of `(x²+1)` is `1` and
    // `Product.mul` raises it to the term's exponent (found 2026-09-27).
    if (this.isOne) {
      const finite =
        typeof exponent === 'number'
          ? Number.isFinite(exponent)
          : exponent instanceof NumericValue
            ? !exponent.isNaN && Number.isFinite(exponent.re)
            : Number.isFinite(exponent.re) && Number.isFinite(exponent.im);
      if (finite) return this;
    }

    if (exponent instanceof NumericValue) {
      if (exponent.isNaN) return this.clone(NaN);
      if (exponent.isZero) return this.clone(1);
      if (exponent.isOne) return this;
      if (exponent.isComplex) {
        exponent = { re: exponent.re, im: exponent.im };
      } else {
        if (exponent instanceof ExactNumericValue) {
          // Exponent 1/n (numerator rational[0] === 1) ⇒ n-th root, where n is
          // the denominator rational[1] (not the numerator).
          if (exponent.radical === 1 && exponent.rational[0] == 1)
            return this.root(Number(exponent.rational[1]), prec);
          // Exponent p/q with p ≠ 1 ⇒ the q-th root, then the integer power
          // p (a negative p inverts). The result is exact when the root is
          // exact: 8^(2/3) = 4, (1/8)^(−2/3) = 4, (−8)^(2/3) = 4 (the real
          // root of a negative value, as `root()` gives). When the root is
          // not exact, the float result below is used.
          if (exponent.radical === 1 && exponent.rational[1] != 1) {
            const p = Number(exponent.rational[0]);
            const q = Number(exponent.rational[1]);
            if (Number.isSafeInteger(p) && Number.isSafeInteger(q)) {
              const root = this.root(q, prec);
              if (root.isExact) {
                const result = root.pow(p, prec);
                if (result.isExact) return result;
              }
            }
          }
        }
        exponent = exponent.re;
      }
    }

    // Special case square root, where we try to preserve the rational part
    if (exponent === 0.5) return this.sqrt(prec);

    //
    // For the special cases we implement the same (somewhat arbitrary) results
    // as sympy. See https://docs.sympy.org/1.6/modules/core.html#pow
    //

    // If the exponent is a complex number, we use the formula:
    // z^w = (r^w) * (cos(wθ) + i * sin(wθ)),
    // where z = r * (cos(θ) + i * sin(θ))

    // Complex Exponent -> float result, use factory
    if (typeof exponent === 'object' && ('re' in exponent || 'im' in exponent))
      return this._toFloat(prec).pow(exponent, prec);

    if (this.isPositiveInfinity) {
      if (exponent === -1) return this.clone(0);
      if (exponent === Infinity) return this.clone(Infinity);
      if (exponent === -Infinity) return this.clone(0);
    } else if (this.isNegativeInfinity && exponent === Infinity)
      return this.clone(NaN);

    if (
      (exponent === Infinity || exponent === -Infinity) &&
      (this.isOne || this.isNegativeOne)
    )
      return this.clone(NaN);

    if (exponent === 1) return this;
    if (exponent === -1) return this.inv(prec);

    if (exponent === 0) return this.clone(1);

    if (this.isZero) {
      if (exponent > 0) return this; // 0^x = 0 when x > 0
      if (exponent < 0) return this.factory({ im: Infinity }); // Complex/unsigned infinity
    }

    if (exponent < 0) return this.pow(-exponent, prec).inv(prec);

    // Complex base: an integer power stays exact (binary exponentiation via
    // the exact `mul`, which falls back to the float lane if an intermediate
    // leaves the representable set — a value in the set never does: values
    // `√r·(a + bi)` are closed under multiplication, unless the radical of
    // an intermediate product is too large to store). A non-integer
    // exponent has no exact closed form here: use the float lane.
    if (this.isComplex) {
      if (Number.isInteger(exponent) && exponent <= 1024) {
        let result: NumericValue = this.clone(1);
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        let base: NumericValue = this;
        let k = exponent;
        while (k > 0) {
          if (k % 2 === 1) result = result.mul(base, prec);
          k = Math.floor(k / 2);
          if (k > 0) base = base.mul(base, prec);
        }
        return result;
      }
      return this._toFloat(prec).pow(exponent, prec);
    }

    // Is it a multiple of square root?
    // Decompose to try to preserve the rational part
    if (exponent % 1 === 0.5)
      return this.pow(Math.floor(exponent), prec).mul(this.sqrt(prec), prec);

    // If the parts (rational or radical) are too large, we convert to float
    if (
      this.radical > SMALL_INTEGER ||
      this.rational[0] > SMALL_INTEGER ||
      this.rational[0] < -SMALL_INTEGER ||
      this.rational[1] > SMALL_INTEGER
    )
      return this.factory(this._re(prec)).pow(exponent, prec);

    if (this.sign < 0) {
      if (Number.isInteger(exponent)) {
        const sign = exponent % 2 === 0 ? 1 : -1;
        const bigExp = BigInt(exponent);
        // (q·√r)^n = q^n·r^⌊n/2⌋·√r^(n mod 2). The radicand of the result
        // is `r` or `1`, so the result is always exact, also when `r^n` is
        // above 10⁶: `(√1009)^2` is `1009`, not a float.
        const factor = BigInt(this.radical) ** BigInt(Math.floor(exponent / 2));
        return this.clone(
          {
            rational: [
              BigInt(sign) * (-BigInt(this.rational[0])) ** bigExp * factor,
              BigInt(this.rational[1]) ** bigExp,
            ],
            radical: exponent % 2 === 0 ? 1 : this.radical,
          },
          // The power of a fraction in lowest terms is in lowest terms. The
          // factor `r^⌊n/2⌋` can have a divisor of the denominator.
          this.radical === 1
        );
      }
      return this.factory({ im: (-this.re) ** exponent });
    } else {
      if (Number.isInteger(exponent)) {
        const bigExp = BigInt(exponent);
        // (q·√r)^n = q^n·r^⌊n/2⌋·√r^(n mod 2), as above
        const factor = BigInt(this.radical) ** BigInt(Math.floor(exponent / 2));
        return this.clone(
          {
            rational: [
              BigInt(this.rational[0]) ** bigExp * factor,
              BigInt(this.rational[1]) ** bigExp,
            ],
            radical: exponent % 2 === 0 ? 1 : this.radical,
          },
          // The power of a fraction in lowest terms is in lowest terms. The
          // factor `r^⌊n/2⌋` can have a divisor of the denominator.
          this.radical === 1
        );
      }
    }
    return this.factory(this._re(prec)).pow(exponent, prec);
  }

  root(exponent: number, prec: number = BigDecimal.precision): NumericValue {
    if (exponent === 0) return this.clone(NaN);

    if (this.isNaN) return this;
    if (this.isZero) return this;
    if (exponent === 1) return this;
    if (exponent === -1) return this.inv(prec);

    // Complex base: roots leave the representable set — float lane
    if (this.isComplex) return this._toFloat(prec).root(exponent, prec);

    if (exponent < 0) return this.root(-exponent, prec).inv(prec);

    // Half-integer exponent n + 1/2: x^(1/(n+1/2)) = x^(2/(2n+1)) =
    // (x²)^(1/(2n+1)), and x² is exact for an ExactNumericValue.
    // (The previous decomposition, `root(⌊exponent⌋).sqrt()`, computed
    // x^(1/(2n)) — mathematically wrong: root(x, 2.5) returned x^(1/4)
    // instead of x^(2/5).) (CORRECTNESS P2 #20)
    if (exponent % 1 === 0.5) return this.pow(2, prec).root(2 * exponent, prec);

    // Odd root of a negative value: real-root convention,
    // (-x)^(1/n) = -(x^(1/n)), preserving exactness (e.g. (-8)^(1/3) = -2)
    if (this.sign < 0 && Number.isInteger(exponent) && exponent % 2 === 1)
      return this.neg().root(exponent, prec).neg();

    // Even root of a negative value: the value is the principal root, which
    // is not real. The index 2 is the exact square root (√(−4) = 2i). For
    // the index 4, ∜(−a) = √(√(−a)) with principal square
    // roots: the argument goes from π to π/2 to π/4, the argument of the
    // principal fourth root. The result is exact when both square roots stay
    // in the representable set: ∜(−1) = (√2/2)(1 + i), ∜(−4) = 1 + i,
    // ∜(−9) = (√6/2)(1 + i). Otherwise (another even index, or ∜(−2), whose
    // value 2^(1/4)·(√2/2)(1 + i) has no exact form here) the float lane
    // answers, and it answers NaN for an even root of a negative real.
    if (this.sign < 0 && Number.isInteger(exponent) && exponent % 2 === 0) {
      if (exponent === 2) return this.sqrt(prec);
      if (exponent === 4) {
        const r = this.sqrt(prec).sqrt(prec);
        if (r instanceof ExactNumericValue) return r;
      }
      return this.factory(this._re(prec)).root(exponent, prec);
    }

    if (this.radical === 1) {
      if (this.sign > 0 && Number.isInteger(exponent)) {
        // Exact n-th root of a rational: snap when both the numerator and
        // the denominator are perfect exponent-th powers. Round-then-verify
        // with exact bigint arithmetic, so float dust in Math.pow can
        // neither cause a miss (64^(1/3) = 3.9999999999999996 previously
        // leaked the exact 4 to the float lane) nor a false snap on a
        // near-power (e.g. (10¹⁰+1)² read back through an inexact float).
        // (CORRECTNESS P2 #20)
        const [n, d] = this.rational;
        const rootN = integerNthRoot(n, exponent);
        if (rootN !== null) {
          const rootD = integerNthRoot(d, exponent);
          if (rootD !== null) {
            // A `Rational` holds two numbers or two bigints, never a mix.
            if (typeof rootN === 'number' && typeof rootD === 'number')
              return this.clone({ rational: [rootN, rootD] });
            return this.clone({ rational: [BigInt(rootN), BigInt(rootD)] });
          }
        }
      }
      return this.factory(this._re(prec)).root(exponent, prec);
    }

    if (this.sign < 0)
      return this.factory({ im: Math.pow(-this.re, 1 / exponent) });

    // A radical (≠ 1) never yields an exact n-th root for n ≥ 2 (√radical is
    // already irrational after normalize()), so the value cannot stay exact:
    // use the float lane. (The previous code checked only the numerator for
    // a perfect power and, on a hit, dropped the radical entirely:
    // (8√3)^(1/3) returned 2 instead of 2·3^(1/6) ≈ 2.4019.)
    // (CORRECTNESS P2 #20)
    return this.factory(this._re(prec)).root(exponent, prec);
  }

  sqrt(prec: number = BigDecimal.precision): NumericValue {
    if (this.isZero || this.isOne) return this;

    // Complex operand: √(a+bi) = x + y·i with x = √((|z|+a)/2) and
    // y = sign(b)·√((|z|−a)/2). The root is exact when |z| is rational and
    // x, y are exact values with the SAME radical, which keeps the result in
    // the representable set: √(3+4i) = 2+i, √(2i) = 1+i, and
    // √(4i) = √2 + √2·i = √2·(1+i). Otherwise the root leaves the
    // representable set: float lane (`BoxedNumber.sqrt` keeps an exact
    // argument symbolic in that case).
    //
    // `±i` itself reduces too: `√i = (√2/2)·(1+i)` and
    // `√(−i) = (√2/2)·(1−i)`, the same shape as `√(i/4)` and `√(4i)`
    // (user decision, 2026-09-25).
    if (this.isComplex) {
      if (this.radical === 1 && this.imRadical === 1) {
        const a = this.rational;
        const b = this.imRational;
        const modulus = this.clone({
          rational: add(mul(a, a), mul(b, b)),
        }).sqrt(prec);
        if (
          modulus instanceof ExactNumericValue &&
          !modulus.isComplex &&
          modulus.radical === 1
        ) {
          const half: Rational = [1, 2];
          const x = this.clone({
            rational: mul(add(a, modulus.rational), half),
          }).sqrt(prec);
          const y = this.clone({
            rational: mul(add(modulus.rational, neg(a)), half),
          }).sqrt(prec);
          // `y` is not zero (`b ≠ 0`, so |z| > a). `x` is zero when `a = −|z|`,
          // which cannot happen for `b ≠ 0` either, but a zero `x` would
          // carry no radical and is accepted with any radical of `y`.
          if (
            x instanceof ExactNumericValue &&
            !x.isComplex &&
            y instanceof ExactNumericValue &&
            !y.isComplex &&
            (x.isZero || x.radical === y.radical)
          )
            return this.clone({
              rational: x.rational,
              radical: x.isZero ? 1 : x.radical,
              imRational: isPositive(b) ? y.rational : neg(y.rational),
              imRadical: y.radical,
            });
        }
      }
      return this._toFloat(prec).sqrt(prec);
    }

    // Can we preserve the rational?
    // If radical ≠ 1, we know that √radical is not an integer, or it would
    // have been normalized to the rational part
    if (this.radical === 1) {
      // √(n/d) = √(n/d) = √(nd) / d
      // (if nd is a perfect square, or a product of perfect squares it
      // will get normalized to the rational numerator)
      if (isMachineRational(this.rational)) {
        const [n, d] = this.rational;
        if (Math.abs(n * d) > SMALL_INTEGER) {
          // Too large for the `radical` field, but the root is still exact
          // when it is rational (√(10^12/9) = 10^6/3).
          const exact = exactRationalSqrt(BigInt(Math.abs(n)), BigInt(d));
          if (exact) return this._fromExactSqrt(exact, n < 0);
          return this.factory(this._re(prec)).sqrt(prec);
        }
        if (n > 0) return this.clone({ radical: n * d, rational: [1, d] });

        //
        // Negative Rational: exact imaginary square root,
        // √(−n/d) = (√(n·d)/d)·i (e.g. √(−4) = 2i, √(−1/2) = (√2/2)·i)
        //
        return this.clone({
          rational: [0, 1],
          imRational: [1, d],
          imRadical: -n * d,
        });
      } else {
        // Big rational: the radical part can't hold a value this large, but a
        // rational root is still exact (√(10^402) = 10^201). Deciding this
        // with bigint arithmetic keeps the reduction independent of the
        // engine's precision setting.
        const [n, d] = this.rational as [bigint, bigint];
        const exact = exactRationalSqrt(n < 0n ? -n : n, d);
        if (exact) return this._fromExactSqrt(exact, n < 0n);

        // Irrational root: the float lane. Narrowing the radicand to the
        // engine's numeric format comes first, because that lane's own square
        // root is the more accurate one (`Math.sqrt` on a double beats a
        // BigDecimal root taken at machine precision). But the narrowing can
        // destroy a radicand a machine-precision engine cannot hold — 10^402
        // overflows to +∞, 10^-402 underflows to 0 — and the root of that is
        // no approximation of anything. Fall back to the bignum lane, where
        // the radicand is still finite and non-zero, only in those cases.
        // (`n > 0n` here, so the value itself is neither zero nor negative.)
        const approx = this.factory(this._re(prec));
        if (n > 0n && (approx.isPositiveInfinity || approx.isZero))
          return this.factory(this._re(prec).sqrt(prec));
        return approx.sqrt(prec);
      }
    }

    // Here the radical is not 1, so the value is `q·√r` with a rational `q`
    // and a square-free integer `r > 1`. Its square root is irrational, so it
    // has no exact form. (A test for an integer machine root was here, but
    // it could only be true by rounding: every double above 2^53 is an
    // integer, so `√(10^40·√2)` answered an exact integer.)
    return this.factory(this._re(prec)).sqrt(prec);
  }

  /**
   * Assemble a `sqrt()` result from the exact rational square root of the
   * magnitude: `√(n/d)` when the value was non-negative, `(√(n/d))·i` when it
   * was negative (`√(−10^12/9) = (10^6/3)·i`).
   */
  private _fromExactSqrt(root: Rational, negative: boolean): NumericValue {
    if (!negative) return this.clone({ rational: root });
    return this.clone({ rational: [0, 1], imRational: root, imRadical: 1 });
  }

  gcd(other: NumericValue): NumericValue {
    if (!(other instanceof ExactNumericValue)) return other.gcd(this);
    if (this.isOne || this.isComplex || other.isComplex || other.isOne)
      return this.clone(1);

    // Calculate the GCD of the rational parts
    const rational = rationalGcd(this.rational, other.rational);
    const radical = gcd(this.radical, other.radical);
    return this.clone({ rational, radical });
  }

  abs(prec: number = BigDecimal.precision): NumericValue {
    if (this.isComplex) {
      // Pure imaginary: |q√r·i| = |q|√r
      if (isZero(this.rational)) {
        const im = this.imRational;
        return this.clone({
          rational: isPositive(im) ? im : neg(im),
          radical: this.imRadical,
        });
      }
      // One radical times a Gaussian rational (both components carry the
      // radical r by the set invariant): |√r·(a+bi)| = √(r·(a²+b²)). The
      // root is taken in ONE step, of the exact rational r·(a²+b²), with
      // bigint arithmetic (`exactSqrtParts`). Two steps (`√(a²+b²)`, then a
      // product with `√r`) sent a norm that is not a perfect square to the
      // float lane before the product with `√r` could make it one:
      // `|√2·(1000+1000i)|` = `√(2·2000000)` = 2000 came out as
      // 1999.999…976. When the root is not one exact value, the result is
      // the float of the same one-step root. `Abs` does not use that float
      // under `evaluate()`: it stays symbolic for an exact argument.
      const a = this.rational;
      const b = this.imRational;
      const norm = reducedRational(
        mul([this.radical, 1], add(mul(a, a), mul(b, b)))
      );
      const parts = exactSqrtParts(BigInt(norm[0]), BigInt(norm[1]));
      if (parts) return this.clone(parts);
      return this.factory(this.clone({ rational: norm })._re(prec)).sqrt(prec);
    }
    return this.sign === -1 ? this.neg() : this;
  }

  ln(base?: number, prec: number = BigDecimal.precision): NumericValue {
    if (this.isZero) return this.clone(NaN);
    if (this.isPositiveInfinity) return this.clone(Infinity);

    if (this.isComplex) return this._toFloat(prec).ln(base, prec);

    if (this.sign < 0) return this.clone(NaN);
    if (this.isOne) return this.clone(0);
    if (this.isNegativeOne) return this.factory({ im: Math.PI });

    return this.factory(this._re(prec)).ln(base, prec);
  }

  exp(prec: number = BigDecimal.precision): NumericValue {
    if (this.isNaN) return this.clone(NaN);
    if (this.isZero) return this.clone(1);
    if (this.isComplex) return this._toFloat(prec).exp(prec);
    if (this.isNegativeInfinity) return this.clone(0);
    if (this.isPositiveInfinity) return this.clone(Infinity);
    return this.factory(this._re(prec)).exp(prec);
  }

  /**
   * Floor/ceil/round of a pure rational (`radical === 1`) computed exactly with
   * bigints. Routing through `this.re` (a float) would lose digits for
   * integers/rationals larger than 2^53.
   */
  private _integerPart(mode: 'floor' | 'ceil' | 'round'): ExactNumericValue {
    let n = BigInt(this.rational[0]);
    let d = BigInt(this.rational[1]);
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    let q: bigint;
    if (mode === 'round') {
      // Round half toward +∞ (matches JS `Math.round`): floor((2n + d) / (2d)).
      const m = 2n * n + d;
      const dd = 2n * d;
      q = m / dd;
      if (m % dd !== 0n && m < 0n) q -= 1n;
    } else {
      q = n / d; // bigint division truncates toward zero
      const r = n % d;
      if (r !== 0n) {
        if (mode === 'floor' && n < 0n) q -= 1n;
        if (mode === 'ceil' && n > 0n) q += 1n;
      }
    }
    return this.clone({ rational: [q, BigInt(1)], radical: 1 });
  }

  // An exact value is an integer iff it has no radical part and a unit
  // denominator.
  floor(): NumericValue {
    if (this.isNaN || this.isComplex) return this.clone(NaN);
    if (this.radical === 1 && isInteger(this.rational)) return this;
    if (this.radical === 1) return this._integerPart('floor');
    return this.clone(Math.floor(this.re));
  }

  ceil(): NumericValue {
    if (this.isNaN || this.isComplex) return this.clone(NaN);
    if (this.radical === 1 && isInteger(this.rational)) return this;
    if (this.radical === 1) return this._integerPart('ceil');
    return this.clone(Math.ceil(this.re));
  }

  round(): NumericValue {
    if (this.isNaN || this.isComplex) return this.clone(NaN);
    if (this.radical === 1 && isInteger(this.rational)) return this;
    if (this.radical === 1) return this._integerPart('round');
    return this.clone(Math.round(this.re));
  }

  eq(other: number | NumericValue, prec?: number): boolean {
    if (typeof other === 'number')
      return (
        !this.isComplex &&
        this.radical === 1 &&
        isInteger(this.rational) &&
        this.rational[0] == other
      );
    if (other instanceof ExactNumericValue) {
      return (
        this.radical === other.radical &&
        this.rational[0] == other.rational[0] &&
        this.rational[1] == other.rational[1] &&
        this.imRadical === other.imRadical &&
        this.imRational[0] == other.imRational[0] &&
        this.imRational[1] == other.imRational[1]
      );
    }
    // Compare against a non-exact `NumericValue` (e.g. a `BigNumericValue`) at
    // working precision via `bignumRe`, mirroring `BigNumericValue.eq`. The
    // previous `other.re === this.re` downcast both operands to a machine float,
    // which made `eq` precision-dependent and *asymmetric* with the bignum path
    // (`1/3` equalled a 30-digit `0.333…` in one direction only) and broke
    // transitivity — isSame is a dedup/matching key, so it must be an
    // equivalence relation (CM-P1-2 / SYMBOLIC P1-9).
    // The imaginary parts follow the same rule. They are not compared as
    // doubles: the exact `10^{-800}·i` has the double `im` `0`, and compared
    // that way it was equal to an inexact `0`. So first both values must be
    // complex or both real (`isComplex` reads the exact imaginary part), then
    // the imaginary parts compare at working precision through `bignumIm`,
    // as the real parts do.
    //
    // The comparison is made at the precision of the inexact operand. A
    // machine value (no `bignumRe`) is a double, so the pair compares as
    // doubles: `bignumRe` has 25 digits at machine precision, and the exact
    // `1/3` against the double `0.3333333333333333` compared unequal at 25
    // digits. A projection that lost the value (a finite non-zero part whose
    // double is `0` or `±Infinity`, such as `10^{-400}` or `10^{400}`) is not
    // the double it projects to, so such a pair is unequal.
    if (this.isComplex !== other.isComplex) return false;
    if (other.bignumRe === undefined) {
      const reInfinite = isInfiniteEncoding(this.rational);
      if (!sameAsDouble(isZero(this.rational), reInfinite, this.re, other.re))
        return false;
      if (!this.isComplex) return true;
      return sameAsDouble(false, false, this.im, other.im);
    }
    // The working precision is read only here, where it is used.
    prec ??= BigDecimal.precision;
    if (!this._re(prec).eq(other.bignumRe)) return false;
    if (!this.isComplex) return true;
    return this._im(prec).eq(other.bignumIm ?? other.im);
  }

  /**
   * The order of this value against `other`, both real: `-1`, `0` or `1`,
   * or `undefined` when the pair is unordered (a complex operand, a NaN).
   *
   * Two exact values compare EXACTLY. The former `this.re < other.re` read
   * the machine projections, and a magnitude outside the double range has
   * no double to compare: `10^400` and `10^500` both project to `Infinity`,
   * so `10^400 < 10^500` was `false` and `10^500 > 10^400` was `false` too,
   * and two distinct rationals within an ulp of each other (`1 + 10^(-20)`
   * against `1`) compared equal. The order of `(a/b)√c` and `(d/e)√f` is
   * decided from the signs first, then — both non-zero and of one sign —
   * from the squares, `a²·c·e²` against `d²·f·b²` in bigint, which is exact
   * for every representable value. Machine rationals without a radical take
   * a cross-multiplication in doubles when both products are safe integers,
   * so the hot integer and small-rational comparisons allocate no bigint.
   *
   * A `number` operand that is a safe integer compares exactly through the
   * same path. Any other operand (a float, the inexact lanes) compares at
   * working precision through `bignumRe`, as `eq()` does: the pair is
   * inexact on one side already, and the bignum projection keeps the
   * exponent range the double projection loses.
   */
  private _order(
    other: number | NumericValue,
    prec: number | undefined
  ): -1 | 0 | 1 | undefined {
    if (this.isComplex) return undefined;
    // Whether THIS value is infinite is read from the stored encoding
    // (`[±Infinity, 1]`), never from the projection `this.re`: a finite
    // `10^400` projects to `Infinity` as well, and reading the projection
    // ordered it EQUAL to `+oo`.
    const infinite = isInfiniteEncoding(this.rational);
    if (typeof other !== 'number') {
      if (other.isComplex || other.isNaN) return undefined;
      if (other instanceof ExactNumericValue) return orderExact(this, other);
      // The other lane's infiniteness is read from its own flags, never
      // from its projection: a finite `BigNumericValue` holding `10^400`
      // projects `.re` to `Infinity` while `bignumRe` keeps its value.
      if (infinite || other.isPositiveInfinity || other.isNegativeInfinity)
        return orderAgainstInfinite(
          infinite ? this.re : undefined,
          other.isPositiveInfinity
            ? Infinity
            : other.isNegativeInfinity
              ? -Infinity
              : 0
        );
      const otherRe = other.re;
      return (
        orderFromProjections(this.re, otherRe) ??
        orderBignum(
          this._re(prec ?? BigDecimal.precision),
          other.bignumRe ?? otherRe
        )
      );
    }
    if (Number.isNaN(other)) return undefined;
    if (infinite || !Number.isFinite(other))
      return orderAgainstInfinite(infinite ? this.re : undefined, other);
    if (Number.isSafeInteger(other)) return orderExactVsInteger(this, other);
    return (
      orderFromProjections(this.re, other) ??
      orderBignum(this._re(prec ?? BigDecimal.precision), other)
    );
  }

  lt(other: number | NumericValue, prec?: number): boolean | undefined {
    // Complex values are unordered: any non-real operand → indeterminate.
    // A NaN operand is unordered too: every comparison with it is `false`,
    // as in IEEE 754 and the inexact lanes.
    if (this.isNaN) return false;
    const o = this._order(other, prec);
    if (o === undefined) return this._unorderedAnswer(other);
    return o < 0;
  }

  lte(other: number | NumericValue, prec?: number): boolean | undefined {
    if (this.isNaN) return false;
    const o = this._order(other, prec);
    if (o === undefined) return this._unorderedAnswer(other);
    return o <= 0;
  }

  gt(other: number | NumericValue, prec?: number): boolean | undefined {
    if (this.isNaN) return false;
    const o = this._order(other, prec);
    if (o === undefined) return this._unorderedAnswer(other);
    return o > 0;
  }

  gte(other: number | NumericValue, prec?: number): boolean | undefined {
    if (this.isNaN) return false;
    const o = this._order(other, prec);
    if (o === undefined) return this._unorderedAnswer(other);
    return o >= 0;
  }

  /** The answer of an ordering test whose pair `_order()` could not order:
   * `undefined` for a complex operand (the documented "indeterminate"), and
   * `false` for a NaN operand (IEEE 754: every comparison with NaN fails,
   * which is what `this.re < NaN` used to answer). */
  private _unorderedAnswer(other: number | NumericValue): boolean | undefined {
    if (this.isComplex) return undefined;
    if (typeof other === 'number')
      return Number.isNaN(other) ? false : undefined;
    return other.isNaN ? false : undefined;
  }

  // When using add(), inexact values propagate, i.e. '1.2 + 1/4' -> '1.45'
  // This may not be desirable when adding many values, i.e. '1.2 - 1.2 + 1/4' -> '1/4'
  // Furthermore we may want to keep track of rational and square rational parts
  // i.e. '1.2 + 1/4 + √5 + √7' -> '3/4 + √5 + √7'
  // '1.2 + 1/4 + √5 + √5' -> '3/4 + 2√5'
  static sum(
    values: NumericValue[],
    factory: NumericValueFactory,
    prec: number
  ): NumericValue[] {
    if (values.length === 1) return values;

    // If we have some inexact values, the sum is a float. A float complex
    // value is inexact also when its parts are integers (`1/2 + 1.0i` is a
    // float); the exact imaginary unit `i` is an `ExactNumericValue`.
    // The exact values are added first, exactly, and their sum is then
    // added to the floats: rounding each exact value to the precision as it
    // meets the float sum loses the difference of two exact values that
    // nearly cancel (`(10^30 + 1) − 10^30 + 1.5` gave `1.5`).
    if (values.some((x) => !x.isExact)) {
      if (values.length === 2) return [values[0].add(values[1], prec)];
      const exact = values.filter((x) => x.isExact);
      let sum = factory(0);
      if (exact.length > 0)
        for (const value of ExactNumericValue.sum(exact, factory, prec))
          sum = sum.add(value, prec);
      for (const value of values)
        if (!value.isExact) sum = sum.add(value, prec);
      return [sum];
    }

    //
    // We have only exact values, we need to sum rational, radical and
    // imaginary parts. The imaginary side mirrors the real side: a rational
    // sum plus per-radical buckets. Components that cannot merge stay as
    // separate values in the returned array (the caller keeps them as
    // separate terms), so exactness is never lost here.
    //
    let imRationalSum: Rational = [0, 1];
    const imRadicals: { multiple: Rational; radical: number }[] = [];
    let rationalSum: Rational = [0, 1];
    const radicals: { multiple: Rational; radical: number }[] = [];

    const addToBuckets = (
      buckets: { multiple: Rational; radical: number }[],
      rational: Rational,
      radical: number
    ) => {
      const index = buckets.findIndex((x) => x.radical === radical);
      if (index === -1) buckets.push({ multiple: rational, radical });
      else buckets[index].multiple = add(buckets[index].multiple, rational);
    };

    for (const value of values) {
      if (value.isNaN) return [new ExactNumericValue(NaN, factory)];
      if (value.isZero) continue;

      // We have a rational or a radical
      if (value instanceof ExactNumericValue) {
        const rational = value.rational;
        if (value.radical === 1) {
          // Just a fraction, add it to the sum
          rationalSum = add(rationalSum, rational);
        } else if (!isZero(rational)) {
          // We have a rational and a radical, e.g. 2√5 or (1/3)√7 or √2
          addToBuckets(radicals, rational, value.radical);
        }
        // Imaginary component (exact)
        if (value.isComplex) {
          if (value.imRadical === 1)
            imRationalSum = add(imRationalSum, value.imRational);
          else addToBuckets(imRadicals, value.imRational, value.imRadical);
        }
      }
    }

    const hasIm = !isZero(imRationalSum) || imRadicals.length > 0;

    if (!hasIm) {
      // ── Real-only sum ──
      // A radical whose multiples cancel (`√2/4 − √2/4`) adds nothing. If
      // it stayed in the result, the sum was the two values `0·√2` and `0`,
      // and the caller built the term `0·x` instead of dropping it.
      for (let i = radicals.length - 1; i >= 0; i--)
        if (isZero(radicals[i].multiple)) radicals.splice(i, 1);
      // If we add no additional rational or radical,
      if (isZero(rationalSum) && radicals.length === 0)
        return [new ExactNumericValue(0, factory)];

      const result: NumericValue[] = [];
      if (radicals.length === 0)
        result.push(new ExactNumericValue({ rational: rationalSum }, factory));
      else {
        // If we have a rational, merge it with the radicals
        radicals.push({ multiple: rationalSum, radical: 1 });
        result.push(
          ...radicals.map(
            (x) =>
              new ExactNumericValue(
                { rational: x.multiple, radical: x.radical },
                factory
              )
          )
        );
      }
      return result;
    }

    // ── Sum with an imaginary part ──
    const result: NumericValue[] = [];
    // Gaussian rational core: rationalSum + imRationalSum·i (a single exact
    // value — this is what keeps `2 + 3i` exact)
    if (!isZero(rationalSum) || !isZero(imRationalSum))
      result.push(
        new ExactNumericValue(
          { rational: rationalSum, imRational: imRationalSum },
          factory
        )
      );
    // Real radicals (each exact, kept separate). A real radical and an
    // imaginary radical with the same radicand make ONE exact value
    // `√r·(p + q·i)`, so `√2 + √2·i` has the same form as the product
    // `√2·(1 + i)`.
    for (const x of radicals) {
      if (isZero(x.multiple)) continue;
      const index = imRadicals.findIndex(
        (y) => y.radical === x.radical && !isZero(y.multiple)
      );
      if (index >= 0) {
        result.push(
          new ExactNumericValue(
            {
              rational: x.multiple,
              radical: x.radical,
              imRational: imRadicals[index].multiple,
              imRadical: x.radical,
            },
            factory
          )
        );
        imRadicals.splice(index, 1);
      } else
        result.push(
          new ExactNumericValue(
            { rational: x.multiple, radical: x.radical },
            factory
          )
        );
    }
    // Imaginary radicals (each an exact pure-imaginary value)
    for (const x of imRadicals)
      if (!isZero(x.multiple))
        result.push(
          new ExactNumericValue(
            { rational: [0, 1], imRational: x.multiple, imRadical: x.radical },
            factory
          )
        );

    if (result.length === 0) return [new ExactNumericValue(0, factory)];
    return result;
  }
}

//
// ── Exact component arithmetic ─────────────────────────────────────────
//
// Helpers for the complex (Gaussian) arithmetic: each component of an exact
// complex value is `rat · √rad`. They return `null` when the result is not
// representable as a single such component (incompatible radicals, or a
// radical too large) — the caller then falls back to the float lane, exactly
// as the real radical operations do.
//

/** Sum of two components: exact iff either is zero or the radicals match. */
function addComponents(
  x: ExactComponent,
  y: ExactComponent
): ExactComponent | null {
  if (isZero(x.rat)) return y;
  if (isZero(y.rat)) return x;
  if (x.rad === y.rad) return { rat: add(x.rat, y.rat), rad: x.rad };
  return null;
}

/** Product of two components: `(a√r)·(b√s) = ab·√(rs)`, with the square part
 * of `rs` extracted into the rational. `null` if the radical is too large. */
function mulComponents(
  x: ExactComponent,
  y: ExactComponent
): ExactComponent | null {
  if (isZero(x.rat) || isZero(y.rat)) return { rat: [0, 1], rad: 1 };
  const bigRad = BigInt(x.rad) * BigInt(y.rad);
  let rat = mul(x.rat, y.rat);
  let rad: number;
  if (bigRad > BigInt(SMALL_INTEGER)) {
    // Take the square factors out first, as the product of two real values
    // does: `√1009·i · √1009` is `1009i`.
    const parts = exactSqrtParts(bigRad, 1n);
    if (parts === null) return null;
    rat = mul(rat, parts.rational);
    rad = parts.radical;
  } else rad = Number(bigRad);
  if (rad >= 4) {
    const [factor, root] = canonicalInteger(rad, 2);
    if (factor !== 1) rat = mul(rat, [factor, 1]);
    rad = root;
  }
  return { rat, rad };
}

function negComponent(x: ExactComponent): ExactComponent {
  if (isZero(x.rat)) return x;
  return { rat: neg(x.rat), rad: x.rad };
}

/** True if one part of an exact value, whose double projection is
 * `projection`, is the double `other`. `isZeroPart` and `isInfinitePart`
 * say whether the exact part is zero or infinite (an infinite exact real
 * part is stored as `±Infinity` and projects to itself). A non-zero part
 * whose projection is `0`, and a finite part whose projection is
 * `±Infinity`, lost its value in the projection and is not equal to any
 * double. */
function sameAsDouble(
  isZeroPart: boolean,
  isInfinitePart: boolean,
  projection: number,
  other: number
): boolean {
  if (projection !== other) return false;
  if (projection === 0) return isZeroPart;
  if (!Number.isFinite(projection)) return isInfinitePart;
  return true;
}

/** Is a (re, im) component pair inside the representable set?
 * — real, pure-imaginary, or one radical times a Gaussian rational (both
 * components carry the same radical). */
function componentsInSet(re: ExactComponent, im: ExactComponent): boolean {
  if (isZero(im.rat)) return true; // real
  if (isZero(re.rat)) return true; // pure imaginary
  return re.rad === im.rad; // √c·(p + q·i)
}

/**
 * String form of one exact component `rational · √radical`, times `i` when
 * `imaginary` is true: `3/2`, `3sqrt(2)/2`, `3i/2`, `3sqrt(2)/2 * i`.
 *
 * Epsil reads each form as the value. An implicit product binds tighter than
 * `/`, so the denominator is last: `3/2i` reads as `3/(2i)` and `3/2sqrt(2)`
 * as `3/(2sqrt(2))`. Epsil does not read `sqrt(2)i`, so the product of a
 * radical and `i` has a sign.
 */
function componentToString(
  rational: Rational,
  radical: number,
  imaginary = false
): string {
  const numerator = numberToString(rational[0]);
  const denominator = isInteger(rational)
    ? ''
    : `/${numberToString(rational[1])}`;

  let factor = '';
  if (radical !== 1) factor = `sqrt(${numberToString(radical)})`;
  else if (imaginary) factor = 'i';
  if (factor === '') return `${numerator}${denominator}`;

  // 1√b = √b, -1√b = -√b, 1i = i
  let coefficient = numerator;
  if (numerator === '1') coefficient = '';
  else if (numerator === '-1') coefficient = '-';

  const sign = imaginary && radical !== 1 ? ' * i' : '';
  return `${coefficient}${factor}${denominator}${sign}`;
}

/** Serialize one exact component `rational · √radical` to MathJSON (the
 * shapes historically produced by `ExactNumericValue.toJSON()` for real
 * values). */
/** The order of two doubles (`-1`, `0`, `1`); NaN is the caller's job. */
function orderDoubles(a: number, b: number): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The order of a bignum against a bignum or a double, at the working
 * precision of the bignum operand. */
function orderBignum(a: BigDecimal, b: BigDecimal | number): -1 | 0 | 1 {
  return a.lt(b) ? -1 : a.gt(b) ? 1 : 0;
}

/** Whether a rational carries the non-finite encoding (`[±Infinity, 1]`;
 * the NaN encoding `[NaN, 1]` is the caller's job). A bigint rational is
 * always finite. */
function isInfiniteEncoding(r: Rational): boolean {
  const n = r[0];
  return typeof n === 'number' && !Number.isFinite(n) && !Number.isNaN(n);
}

/**
 * The order of a pair of which at least one side is infinite. `a` is this
 * value's double when it is the infinite encoding, `undefined` when it is
 * finite (its projection may still overflow, which is why it is not
 * passed); `b` is the other side's double, finite or not.
 */
function orderAgainstInfinite(a: number | undefined, b: number): -1 | 0 | 1 {
  if (a === undefined) return b > 0 ? -1 : 1; // finite against ±∞
  if (!Number.isFinite(b)) return orderDoubles(a, b); // ±∞ against ±∞
  return a > 0 ? 1 : -1; // ±∞ against a finite
}

/**
 * The order of two values decided from their double projections when the
 * projections are far enough apart to be trusted, `undefined` otherwise.
 *
 * An exact value's projection (`rationalAsFloat(r) · √radical`) carries up
 * to a few ulps of rounding error, and it underflows to `0` or a denormal
 * (with far less precision) or overflows to `Infinity` outside the double
 * range. So the projections decide the order only when both are finite,
 * normal magnitudes and differ by more than the accumulated error — an
 * eight-ulp relative margin, comfortably above the two roundings, one
 * division, one square root and one product that build the projection.
 * Every other pair falls through to the exact or bignum comparison. This
 * is the fast path of the exact-against-inexact comparisons, which are
 * far more frequent than the pairs that need the `BigDecimal` division.
 */
function orderFromProjections(a: number, b: number): -1 | 1 | undefined {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return undefined;
  const scale = Math.max(Math.abs(a), Math.abs(b));
  if (scale < 1e-300) return undefined;
  if (Math.abs(a - b) <= 8 * Number.EPSILON * scale) return undefined;
  return a < b ? -1 : 1;
}

/**
 * The exact order of a REAL exact value `x = (a/b)√c` against a safe
 * integer `n`, without allocating an `ExactNumericValue` for `n` (a
 * comparison against a small integer literal is the most frequent shape).
 * `x` may carry the non-finite encodings, which the caller has handled.
 */
function orderExactVsInteger(x: ExactNumericValue, n: number): -1 | 0 | 1 {
  const [a, b] = x.rational;
  const sa = a < 0 ? -1 : a > 0 ? 1 : 0;
  const sn = n < 0 ? -1 : n > 0 ? 1 : 0;
  if (sa !== sn) return sa < sn ? -1 : 1;
  if (sa === 0) return 0;
  const c = x.radical;
  if (c === 1 && typeof a === 'number') {
    const q = Math.abs(n) * (b as number);
    if (Number.isSafeInteger(q)) {
      const o = orderDoubles(Math.abs(a), q);
      return sa > 0 ? o : (-o as -1 | 0 | 1);
    }
  }
  // |a|²·c against n²·b², in bigint.
  const A = BigInt(a);
  const B = BigInt(b);
  const N = BigInt(n);
  const o = bigSign(A * A * BigInt(c) - N * N * B * B);
  return sa > 0 ? o : (-o as -1 | 0 | 1);
}

/** The sign of a bigint as `-1 | 0 | 1`. */
function bigSign(n: bigint): -1 | 0 | 1 {
  return n < 0n ? -1 : n > 0n ? 1 : 0;
}

/**
 * The exact order of two REAL exact values `x = (a/b)√c` and `y = (d/e)√f`.
 * See `ExactNumericValue._order()` for the contract and the reason the
 * double projections cannot decide it.
 *
 * Both values are finite unless their rational carries the `[±Infinity, 1]`
 * encoding, which has a faithful double projection and compares as such.
 */
function orderExact(x: ExactNumericValue, y: ExactNumericValue): -1 | 0 | 1 {
  const [a, b] = x.rational;
  const [d, e] = y.rational;
  // The infinite encodings compare as doubles against each other, and
  // against a finite value by their sign alone — the finite value's own
  // projection may overflow to the same `Infinity`.
  if (isInfiniteEncoding(x.rational))
    return orderAgainstInfinite(
      a as number,
      isInfiniteEncoding(y.rational) ? (d as number) : 0
    );
  if (isInfiniteEncoding(y.rational))
    return orderAgainstInfinite(undefined, d as number);

  // Signs first: the denominators are positive, so the sign of each value
  // is the sign of its numerator.
  const sa = a < 0 ? -1 : a > 0 ? 1 : 0;
  const sd = d < 0 ? -1 : d > 0 ? 1 : 0;
  if (sa !== sd) return sa < sd ? -1 : 1;
  if (sa === 0) return 0;

  const c = x.radical;
  const f = y.radical;

  // Fast path: no radical, machine rationals. `|a|·e` against `|d|·b` in
  // doubles is exact while both products are safe integers.
  if (c === 1 && f === 1 && typeof a === 'number' && typeof d === 'number') {
    const p = Math.abs(a) * (e as number);
    const q = Math.abs(d) * (b as number);
    if (Number.isSafeInteger(p) && Number.isSafeInteger(q)) {
      const o = orderDoubles(p, q);
      return sa > 0 ? o : (-o as -1 | 0 | 1);
    }
  }

  // General path: compare the squares of the magnitudes in bigint,
  // `a²·c·e²` against `d²·f·b²`. Squaring is monotone on non-negative
  // reals, so the order of the magnitudes is the order of the squares; for
  // two negative values that order is reversed.
  const A = BigInt(a);
  const B = BigInt(b);
  const D = BigInt(d);
  const E = BigInt(e);
  const lhs = A * A * BigInt(c) * E * E;
  const rhs = D * D * BigInt(f) * B * B;
  const o = bigSign(lhs - rhs);
  return sa > 0 ? o : (-o as -1 | 0 | 1);
}

/**
 * The exact rational value `[numerator, denominator]` of a finite double or
 * big decimal. A double is a binary fraction `m·2^-k`, and a big decimal is
 * `significand·10^exponent`, so both are exact rationals; `undefined` for a
 * value that is not finite.
 */
export function exactRationalOfInexact(
  y: number | BigDecimal
): [bigint, bigint] | undefined {
  if (typeof y === 'number') {
    if (!Number.isFinite(y)) return undefined;
    // Doubling a double is exact until it is an integer (at most 1074 steps
    // for the smallest subnormal).
    let m = y;
    let k = 0;
    while (!Number.isInteger(m)) {
      m *= 2;
      k += 1;
    }
    return [BigInt(m), 2n ** BigInt(k)];
  }
  if (!y.isFinite()) return undefined;
  const e = y.exponent;
  return e >= 0
    ? [y.significand * 10n ** BigInt(e), 1n]
    : [y.significand, 10n ** BigInt(-e)];
}

/**
 * The EXACT order of the exact value `x` against a finite real value `y`
 * that is inexact (a double or the big decimal of an inexact numeric value),
 * both read as the exact rationals they hold: `-1`, `0` or `1`, or
 * `undefined` when `x` is not a finite real value or `y` is not finite.
 *
 * `ExactNumericValue.lt`/`gt` compare such a pair at working precision
 * (`orderBignum`), which is the right reading for an ordinary comparison
 * but rounds `1/3` before it is compared with the 22-digit decimal
 * `0.3333333333333333333333` (a wrong sign). An order that must never
 * decide a sign from rounding (`exactOrder`) uses this function instead.
 */
export function orderExactAgainstInexact(
  x: ExactNumericValue,
  y: number | BigDecimal
): -1 | 0 | 1 | undefined {
  if (x.isComplex || isInfiniteEncoding(x.rational)) return undefined;
  const r = exactRationalOfInexact(y);
  if (r === undefined) return undefined;
  const [D, E] = r;
  const [a, b] = x.rational;
  const A = BigInt(a);
  const B = BigInt(b);
  const sa = bigSign(A);
  const sd = bigSign(D);
  if (sa !== sd) return sa < sd ? -1 : 1;
  if (sa === 0) return 0;
  // Compare the squares of the magnitudes, `a²·c·E²` against `D²·b²`
  // (`x = (a/b)√c`, `y = D/E`, both of one sign); for negative values the
  // order is reversed.
  const lhs = A * A * BigInt(x.radical) * E * E;
  const rhs = D * D * B * B;
  const o = bigSign(lhs - rhs);
  return sa > 0 ? o : (-o as -1 | 0 | 1);
}

function componentToExpression(
  rational: Rational,
  radical: number
): MathJsonExpression {
  const rationalExpr = (r: Rational) => {
    if (isInteger(r)) return numberToExpression(r[0]);
    return [
      'Rational',
      numberToExpression(r[0]),
      numberToExpression(r[1]),
    ] as MathJsonExpression;
  };

  // Only have a rational
  if (radical === 1) return rationalExpr(rational);

  // Only have a radical
  if (isOne(rational)) return ['Sqrt', radical];
  if (isNegativeOne(rational)) return ['Negate', ['Sqrt', radical]];

  // Have both a radical and a rational

  if (rational[0] == 1)
    return ['Divide', ['Sqrt', radical], numberToExpression(rational[1])];
  if (rational[0] == -1)
    return [
      'Negate',
      ['Divide', ['Sqrt', radical], numberToExpression(rational[1])],
    ];

  return ['Multiply', rationalExpr(rational), ['Sqrt', radical]];
}

/**
 * The exact square root of the rational `n/d` (`n ≥ 0`, `d > 0`, in lowest
 * terms), or `null` when that root is irrational. Because the fraction is
 * reduced, `√(n/d)` is rational exactly when `n` and `d` are both perfect
 * squares.
 *
 * Everything is done in bigint arithmetic: the answer is then exact for
 * radicands far beyond a double's range, and does not depend on the engine's
 * precision setting (converting the radicand to a machine float first made
 * `√(10^402)` overflow to +∞ instead of reducing to 10^201).
 */
function exactRationalSqrt(n: bigint, d: bigint): Rational | null {
  const rn = perfectSquareRoot(n);
  if (rn === null) return null;
  const rd = perfectSquareRoot(d);
  if (rd === null) return null;
  return [rn, rd];
}

/**
 * The exact square root of the rational `n/d` (`n ≥ 0`, `d > 0`, in lowest
 * terms) as a rational times a square-free radical, `{ rational, radical }`,
 * or `null` when the radical does not fit the `radical` field
 * (`≤ SMALL_INTEGER`).
 *
 * `√(n/d) = √(n·d)/d`. The square factors of `m = n·d` come out of the root:
 * first by trial division with every `k ≤ 1000`, then by a perfect-square
 * test of what is left. A remainder `≤ SMALL_INTEGER` (10^6) that has no
 * factor `≤ 1000` is square-free, because a square `p²` of a prime `p > 1000`
 * is greater than 10^6. So the result is either exact and in normal form, or
 * `null`. Everything is in bigint arithmetic, so the answer does not depend
 * on the engine's precision (`√(2·10^60)` is `10^30·√2`).
 */
function exactSqrtParts(
  n: bigint,
  d: bigint
): { rational: Rational; radical: number } | null {
  let m = n * d;
  if (m === 0n) return { rational: [0, 1], radical: 1 };
  let factor = 1n;
  if (m > BigInt(SMALL_INTEGER)) {
    for (let k = 2n; k <= 1000n; k += 1n) {
      const k2 = k * k;
      while (m % k2 === 0n) {
        m /= k2;
        factor *= k;
      }
    }
    const root = perfectSquareRoot(m);
    if (root !== null) {
      factor *= root;
      m = 1n;
    }
    if (m > BigInt(SMALL_INTEGER)) return null;
  }
  // The constructor takes the square factors out of a radical `≤ 10^6` and
  // reduces the rational.
  return { rational: [factor, d], radical: Number(m) };
}

/**
 * `√n` when the non-negative bigint `n` is a perfect square, `null` otherwise.
 * Newton's method from an upper bound (half the bit length, rounded up)
 * converges to `⌊√n⌋`; a float `Math.sqrt` seed would be unusable here, since
 * it loses the low digits of any value past 2^53.
 */
function perfectSquareRoot(n: bigint): bigint | null {
  if (n < 0n) return null;
  if (n < 2n) return n;
  let x = 1n << ((BigInt(n.toString(2).length) + 1n) / 2n);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) break;
    x = y;
  }
  return x * x === n ? x : null;
}

/**
 * Exact integer n-th root: returns the integer r with rⁿ = v exactly, or
 * `null` when v is not a perfect n-th power (or is too large to verify
 * exactly). The float `Math.pow` estimate is only a seed — it and its two
 * neighbors are verified with exact bigint arithmetic, so float rounding can
 * neither cause a miss (Math.pow(64, 1/3) = 3.9999999999999996) nor a false
 * snap on a near-power. (CORRECTNESS P2 #20)
 */
function integerNthRoot(v: number | bigint, n: number): number | bigint | null {
  if (typeof v === 'bigint') {
    if (v < 0n) return null;
    // Past the safe integers a double cannot seed the root exactly: use the
    // all-integer root, so `(10^60)^(1/3)` is the exact `10^20`.
    if (v > BigInt(Number.MAX_SAFE_INTEGER))
      return v > 1n ? bigintNthRoot(v, n) : null;
    v = Number(v);
  }
  if (!Number.isSafeInteger(v) || v <= 0) return null;
  if (v === 1) return 1;
  // v ≤ 2^53, so a perfect n-th power with base ≥ 2 requires n ≤ 53 (and
  // this also bounds the bigint exponentiation below).
  if (n > 53) return null;
  const est = Math.round(Math.pow(v, 1 / n));
  const bn = BigInt(n);
  const bv = BigInt(v);
  for (const candidate of [est, est - 1, est + 1]) {
    if (candidate < 2) continue;
    if (BigInt(candidate) ** bn === bv) return candidate;
  }
  return null;
}

/**
 * Whether `v` is a finite exact value with a part that is not zero and whose
 * double is 0, ±∞ or subnormal (`isOutsideNormalDoubleRange()`). In the
 * machine lane, such a part loses its value or its digits when it is
 * converted to a double before a product or a quotient with a complex
 * float, although the result can be in the double range: `10^{309} / 10.0i`
 * is `-1e308i`, not `~oo`.
 */
export function hasExactPartOutsideDoubleRange(
  v: NumericValue,
  prec: number
): boolean {
  if (!(v instanceof ExactNumericValue)) return false;
  if (
    v.isNaN ||
    v.isPositiveInfinity ||
    v.isNegativeInfinity ||
    v.isComplexInfinity
  )
    return false;
  // A part that is an integer with a safe-integer numerator is 0 or a normal
  // double (its magnitude is at least 1), and needs no big decimal. Without
  // this test, each product of a float with the exact `i` made two big
  // decimals.
  const smallInteger = (r: Rational, radical: number) =>
    radical === 1 &&
    r[1] === 1 &&
    typeof r[0] === 'number' &&
    Number.isSafeInteger(r[0]);
  if (
    smallInteger(v.rational, v.radical) &&
    smallInteger(v.imRational, v.imRadical)
  )
    return false;
  const outside = (big: BigDecimal) =>
    !big.isZero() && isOutsideNormalDoubleRange(big.toNumber());
  return (
    outside(v.bignumReAt(prec)) || (v.isComplex && outside(v.bignumImAt(prec)))
  );
}

/**
 * The product (p + q·i)·(c + d·i) of two complex values given by their parts
 * as big decimals, at the digits of a double (`doubleDigits()`) for the
 * working precision `prec`.
 */
export function bigComplexProduct(
  p: BigDecimal,
  q: BigDecimal,
  c: BigDecimal,
  d: BigDecimal,
  prec: number
): { re: BigDecimal; im: BigDecimal } {
  const digits = doubleDigits(prec);
  return {
    re: p.mul(c).sub(q.mul(d), digits),
    im: p.mul(d).add(q.mul(c), digits),
  };
}

/**
 * The quotient (p + q·i)/(c + d·i) of two complex values given by their
 * parts as big decimals, at the digits of a double (`doubleDigits()`) for
 * the working precision `prec`. The divisor is not zero.
 */
export function bigComplexQuotient(
  p: BigDecimal,
  q: BigDecimal,
  c: BigDecimal,
  d: BigDecimal,
  prec: number
): { re: BigDecimal; im: BigDecimal } {
  const digits = doubleDigits(prec);
  const denominator = () => c.mul(c).add(d.mul(d), digits);
  return {
    re: p.mul(c).add(q.mul(d), digits).div(denominator(), digits),
    im: q.mul(c).sub(p.mul(d), digits).div(denominator(), digits),
  };
}

/**
 * The digits of a computation whose result is converted to a double, at the
 * working precision `prec`: 25 when `prec` is the machine precision. A
 * machine-precision engine has the working precision 15, which is fewer than
 * the 17 digits a double needs, so a quotient rounded at that precision and
 * then converted to a double can give a wrong double. At any other precision
 * the working precision is kept: an engine below the machine precision
 * (`precision: 3`) computes to that coarse precision by design, as
 * `_bignumComponent()` does.
 */
export function doubleDigits(prec: number): number {
  return prec === MACHINE_PRECISION ? 25 : prec;
}
