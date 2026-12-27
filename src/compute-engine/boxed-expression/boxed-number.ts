import { Complex } from 'complex.js';
import { BigDecimal } from '../../big-decimal/index.js';
import { roundSignificantToward } from '../numerics/interval-arithmetic.js';

import type {
  MathJsonExpression,
  MathJsonNumberObject,
} from '../../math-json.js';

import { mul, div } from './arithmetic-mul-div.js';
import {
  isLibraryConstant,
  libraryFn,
  libraryFunction,
  qualifyHiddenHeads,
} from '../library-shadowing.js';
import { isApplicableDef } from '../function-utils.js';

import { canonicalInteger, gcd, SMALL_INTEGER } from '../numerics/numeric.js';
import { primeFactors } from '../numerics/primes.js';
import type { Rational, SmallInteger } from '../numerics/types.js';
import { bigint } from '../numerics/bigint.js';

import {
  ExactNumericValueData,
  NumericValue,
  NumericValueData,
} from '../numeric-value/types.js';
import {
  ExactNumericValue,
  orderExactAgainstInexact,
} from '../numeric-value/exact-numeric-value.js';

import { replace, type InternalReplaceOptions } from './rules.js';
import { simplifyFromOutside } from './simplify.js';
import { explainExpression } from './explain.js';
import { solveExpression, type Solution } from './solve-method.js';

import { _BoxedExpression } from './abstract-boxed-expression.js';
import { inBroadcastCell } from './broadcast-cell-widening.js';
import { digest128, hashCode } from './utils.js';
import { match } from './match.js';
import { same } from './compare.js';
import { add } from './arithmetic-add.js';
import { pow, root } from './arithmetic-power.js';
import { isSubtype } from '../../common/type/subtype.js';
import {
  positiveSign,
  nonNegativeSign,
  negativeSign,
  nonPositiveSign,
} from './sgn.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import {
  immutableNumericType,
  immutableNumericValueType,
} from '../../common/type/immutable.js';
import type { Type } from '../../common/type/types.js';
import { COMPLEX_INFINITY_VALUE } from '../../common/type/types.js';
import {
  positiveRangeType,
  negativeRangeType,
} from '../../common/type/utils.js';
import type {
  BoxedRuleSet,
  BoxedSubstitution,
  EvaluateOptions,
  IComputeEngine as ComputeEngine,
  Metadata,
  Rule,
  Sign,
  Expression,
  PatternMatchOptions,
  ReplaceOptions,
  SimplifyOptions,
  ExplainOperation,
  ExplainOptions,
  Explanation,
  ExpressionInput,
  NumberLiteralInterface,
} from '../global-types.js';
import {
  isAbsentArithmeticOperand,
  isAbsentSymbol,
  isNumber,
} from './type-guards.js';
import { isKindValue } from './kind-compare.js';
import { machineNumberOf, isExactNonInteger } from './machine-number.js';
import { asFloat, hasFloatOperand } from './float-result.js';
import {
  logarithmAtExceptionalPoint,
  logOperandMayThread,
} from './logarithm.js';

/** Is the exact rational `r` equal to the double `re` under the engine's
 * DECIMAL reading of doubles? A double stands for the decimal number its
 * shortest representation spells (`0.2` means 2/10, not the nearby dyadic
 * value — the same convention `isSame` uses to equate `1/5` with `0.2`),
 * so the comparison parses that representation into an exact decimal
 * fraction and cross-multiplies in bigints. Precision-independent: unlike
 * a comparison through the working-precision `bignumRe` projection, it
 * cannot equate a value with a merely NEARBY double — `(10³⁰−1)/10³⁰` is
 * not `1` at any precision. */
function rationalEqualsDecimal(r: Rational, re: number): boolean {
  if (!Number.isFinite(re)) return false;
  // An integer (denominator 1 — denominators are positive by convention)
  // equals the double exactly when the double is that integer. Every fresh
  // integer literal reaches here, so the decimal-string route below is
  // reserved for the fractional case.
  if (r[1] === 1 || r[1] === 1n) {
    if (!Number.isInteger(re)) return false;
    return typeof r[0] === 'bigint' ? r[0] === BigInt(re) : r[0] === re;
  }
  // Shortest decimal representation: [-]ddd[.ddd][e±k]
  const m = re.toString().match(/^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/);
  if (m === null) return false;
  const digits = BigInt(m[2] + (m[3] ?? ''));
  const num = m[1] === '-' ? -digits : digits;
  const exp =
    (m[4] !== undefined ? parseInt(m[4], 10) : 0) - (m[3]?.length ?? 0);
  // num·10^exp == r[0]/r[1]  (denominators are positive by convention)
  const rn = BigInt(r[0]);
  const rd = BigInt(r[1]);
  if (exp >= 0) return num * 10n ** BigInt(exp) * rd === rn;
  return num * rd === rn * 10n ** BigInt(-exp);
}

/** How many significant digits an enclosing literal range keeps. Two is the
 * compactness/precision trade the literal types use: `1/3` encloses as
 * `rational<0.33..0.34>`, `√2` as `real<1.4..1.5>`. */
const ENCLOSURE_DIGITS = 2;

/** Relative padding applied around the decimal approximation before the
 * bounds are rounded outward. It must dominate BOTH error sources at once:
 * the approximation error of `bignumRe` for an exact value (a few ulps at
 * the working precision — never below ~15 significant digits, so relative
 * error ≤ ~10⁻¹³), and the ~10⁻¹⁶ relative rounding of the final
 * nearest-double projection of each bound (see the comment at the
 * projection — this is what lets the projection skip any outward
 * correction step). Do NOT shrink the padding with higher working
 * precision: a pad below 10⁻¹⁶ reopens the projection hole, and a
 * BigDecimal-vs-double comparison cannot detect the crossing (doubles
 * compare through their shortest decimal string). The cost of the fixed
 * pad is that a value within 10⁻⁶ (relative) of a two-digit grid point
 * takes the next notch out — a one-notch-looser enclosure, still sound. */
const ENCLOSURE_PADDING = 1e-6;

/** The smallest NORMAL double, `2⁻¹⁰²²`. Below it the doubles are
 * subnormal: their spacing is the ABSOLUTE constant `5·10⁻³²⁴`, so the
 * "nearest-double projection errs by at most ~10⁻¹⁶ RELATIVE" argument the
 * enclosure relies on stops holding — near the very bottom both padded
 * bounds of `7·10⁻³²⁴` project to the same double `5·10⁻³²⁴`, an unsound
 * SINGLETON below the value. A bound that lands in the subnormal range
 * therefore forfeits the enclosure (sign-range fallback). */
const MIN_NORMAL_DOUBLE = 2.2250738585072014e-308;

const COMPLEX_INFINITY_TYPE: Type = Object.freeze({
  kind: 'value',
  value: COMPLEX_INFINITY_VALUE,
});

/**
 * A compact CLOSED interval, on the literal's tier, that provably contains
 * the value: `rational<0.33..0.34>` for `1/3`, `real<1.4..1.5>` for `√2`.
 * Both bounds are rounded OUTWARD (padding, then directed rounding to
 * `ENCLOSURE_DIGITS` significant digits), so the interval never claims a
 * value the literal does not have — in particular `1 - 10⁻³⁰` encloses as `<0.99..1.1>` (the value sits
 * within the padding of the grid point 1, so both neighboring notches
 * appear), which admits but does not assert the artanh pole at 1.
 *
 * `undefined` when no sound compact enclosure exists as doubles — the
 * magnitude is outside the NORMAL double range (an overflow like `10⁴⁰⁰`,
 * or a subnormal underflow — see `MIN_NORMAL_DOUBLE`), or a bound lands on
 * the wrong side of zero and would lose the literal's sign fact. Callers
 * fall back to the sign-only range there.
 *
 * When the machine projection `re` of the value is a finite, normal,
 * nonzero double, the enclosure is a function of `re`, `tier` and `sign`
 * only (see the double route of `computeLiteralEnclosureType()`), and it is
 * kept in `ENCLOSURE_MEMOS`. A literal is boxed again at each construction
 * of an expression (`√6` each time `√6x + √2x` is built), and the two
 * directed roundings and the key of the shared range type cost about 3 % of
 * that boxing (measured 2026-11-07).
 */
function literalEnclosureType(
  v: NumericValue,
  tier: 'integer' | 'rational' | 'real',
  sign: 'positive' | 'negative',
  prec: number
): Type | undefined {
  const re = v.re;
  if (!Number.isFinite(re) || re === 0 || Math.abs(re) < MIN_NORMAL_DOUBLE)
    return computeLiteralEnclosureType(v, tier, sign, prec);
  const memo = ENCLOSURE_MEMOS[tier][sign];
  const known = memo.get(re);
  if (known !== undefined) return known ?? undefined;
  const result = computeLiteralEnclosureType(v, tier, sign, prec);
  if (memo.size >= ENCLOSURE_MEMO_MAX_SIZE) memo.clear();
  memo.set(re, result ?? null);
  return result;
}

/** The most entries of each map of `ENCLOSURE_MEMOS`. A full map is
 * emptied, as the table of shared range types is (`immutableNumericType()`). */
const ENCLOSURE_MEMO_MAX_SIZE = 4096;

/** The enclosures that the double route of `computeLiteralEnclosureType()`
 * gave, by tier, by sign, and by the double `re` of the value. `null` is an
 * enclosure that does not exist. Each type is a shared frozen type
 * (`immutableNumericType()`), so it can be given to more than one literal. */
const ENCLOSURE_MEMOS: Record<
  'integer' | 'rational' | 'real',
  Record<'positive' | 'negative', Map<number, Type | null>>
> = {
  integer: { positive: new Map(), negative: new Map() },
  rational: { positive: new Map(), negative: new Map() },
  real: { positive: new Map(), negative: new Map() },
};

function computeLiteralEnclosureType(
  v: NumericValue,
  tier: 'integer' | 'rational' | 'real',
  sign: 'positive' | 'negative',
  prec: number
): Type | undefined {
  // The enclosure is two significant digits wide behind a relative padding
  // of 10⁻⁶ (`ENCLOSURE_PADDING`), so the machine projection `re` — within a
  // few ulps of the value, about 10⁻¹⁶ relative, for every value kind — is
  // precise enough to derive it, in double arithmetic, with no bignum work
  // at all. The working-precision projection `bignumRe` derived it before,
  // and for an exact radical that projection is a square root at working
  // precision computed on every boxing of the literal (`√6` each time
  // `√6x + √2x` is built) — one of the causes of the symbolic slowdown
  // between 0.118.2 and 0.122.0 recorded in `ROADMAP.md` (entry P1). The
  // bignum projection is still read where the double cannot stand in: a
  // projection that is not finite (a rational whose numerator and
  // denominator both overflow a double), zero, or subnormal, where the
  // bignum value decides whether a sound enclosure exists at all — and there
  // the decimal route answers exactly as before.
  //
  // Soundness of the double route: the padded values `re ∓ pad` are at
  // least ~10⁻⁶ (relative) clear of the value, their own rounding error is
  // one ulp (~10⁻¹⁶), and the directed two-digit rounding only ever moves a
  // bound further out — so neither bound can cross the value, and the
  // rounded bound is the double nearest to a two-digit decimal, which prints
  // compactly (`1.1`, not `1.0999999999999999`).
  let lower: number;
  let upper: number;
  const re = v.re;
  // `re` is `±Infinity` only for a value past the double range (an infinite
  // literal is classified before this point), and both padded bounds would
  // then have to be finite doubles: there is no enclosure. The bignum
  // projection below would round a 200 000-digit integer to the working
  // precision, ~20 ms, to reach the same answer.
  if (re === Infinity || re === -Infinity) return undefined;
  if (Number.isFinite(re) && re !== 0 && Math.abs(re) >= MIN_NORMAL_DOUBLE) {
    const pad = Math.abs(re) * ENCLOSURE_PADDING;
    const lo = re - pad;
    const hi = re + pad;
    // A padded bound that overflows has no finite enclosure (the largest
    // doubles).
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return undefined;
    lower = roundSignificantToward(lo, ENCLOSURE_DIGITS, 'floor');
    upper = roundSignificantToward(hi, ENCLOSURE_DIGITS, 'ceiling');
  } else {
    const d = v.bignumReAt(prec);
    // Defensive, currently unreachable: every NumericValue kind that can
    // reach the non-machine-exact fallback defines `bignumRe` (Exact and
    // Big values always do; a Machine value without one is always
    // machine-exact and takes the exact branch instead).
    if (d === undefined) return undefined;
    if (!d.isFinite() || d.isZero()) return undefined;
    const pad = d.abs().mul(ENCLOSURE_PADDING);
    const loDec = d.sub(pad, prec).toPrecisionToward(ENCLOSURE_DIGITS, 'floor');
    const hiDec = d
      .add(pad, prec)
      .toPrecisionToward(ENCLOSURE_DIGITS, 'ceiling');
    // Project each decimal bound onto a double. `toNumber()` rounds to
    // nearest, which can land INSIDE the interval — but for a NORMAL double
    // at most ~10⁻¹⁶ relative away, while the padding keeps each decimal
    // bound at least ~10⁻⁶ (relative) clear of the value (and the directed
    // two-digit rounding only ever moves a bound further out), so the
    // projected double can never cross the value. Skipping an outward
    // ulp-step here is what keeps the bound's shortest decimal
    // representation compact: the double nearest to `9.9e29` prints as
    // `9.9e+29`, its ulp-neighbor as `9.899999999999999e+29`.
    lower = loDec.toNumber();
    upper = hiDec.toNumber();
  }

  // Both bounds must be NORMAL doubles: an overflow to ±∞ has no finite
  // bound, and a subnormal projection has ABSOLUTE (not relative) rounding
  // error, which breaks the no-crossing argument above — see
  // `MIN_NORMAL_DOUBLE`.
  if (!Number.isFinite(lower) || Math.abs(lower) < MIN_NORMAL_DOUBLE)
    return undefined;
  if (!Number.isFinite(upper) || Math.abs(upper) < MIN_NORMAL_DOUBLE)
    return undefined;
  // The range replaces a `& !0` sign range, so it must keep the sign fact.
  if (sign === 'positive' ? lower <= 0 : upper >= 0) return undefined;

  return immutableNumericType(tier, lower, upper);
}

/**
 * BoxedNumber
 *
 */

export class BoxedNumber
  extends _BoxedExpression
  implements NumberLiteralInterface
{
  override readonly _kind = 'number';

  // The value of a BoxedNumber is either a small integer or a NumericValue
  protected readonly _value: SmallInteger | NumericValue;

  private _hash: number | undefined;
  private _digest: string | undefined;

  /** Memo for `_literalType` (`null` = computed, not eligible). The value
   * of a literal never changes, so the memo never invalidates. */
  private _literalTypeMemo: Type | null | undefined = undefined;

  /** Memo for the public `.type` when it is the literal type. Immutable
   * singleton types share a box within the same resolver; repeated reads
   * retain its identity, used by the display projection (`typeToDisplayString`). Never invalidates, for the same reason `_literalTypeMemo`
   * never does. */
  private _publicTypeMemo: BoxedType | undefined = undefined;

  /**
   * By the time the constructor is called, the `value` should have been
   * screened for cases where it's a well-known value (0, NaN, +Infinity,
   * etc...) or non-normal (complex number with im = 0, rational with
   * denom = 1, etc...).
   *
   * This is done in `ce.number()`. In general, use `ce.number()` rather
   * than calling this constructor directly.
   *
   * We may store as a machine number if a Decimal is passed that is in machine
   * range
   */
  constructor(
    ce: ComputeEngine,
    value:
      SmallInteger | NumericValueData | ExactNumericValueData | NumericValue,
    options?: { metadata?: Metadata }
  ) {
    super(ce, options?.metadata);
    // An exact value whose factory is not the one of this engine (see
    // `_numericValue()`) is made again with the factory of the engine, so
    // that its float value follows the precision of the engine.
    if (
      value instanceof ExactNumericValue &&
      value.factory !== ce._inexactNumericValue
    )
      this._value = ce._numericValue(value);
    else if (value instanceof NumericValue || typeof value === 'number')
      this._value = value;
    else this._value = ce._numericValue(value);
  }

  get hash(): number {
    // A function of the numeric VALUE, never of its spelling: `isSame`
    // compares two number literals by exact numeric equality, so the exact
    // rational `1/2` and the float `0.5` are the same literal and must share
    // a hash — `toString()` spells them `1/2` and `0.5`. The machine parts
    // are equal whenever the exact values are (and coincide for some values
    // that are not exactly equal, `1/3` and `0.333…`: a collision, which the
    // hash contract allows). `-0` and `0` are `isSame` and spell alike here;
    // every NaN spells `NaN`. The imaginary part is hashed from its double,
    // not from `bignumIm`: `bignumIm` of a radical is rounded to the working
    // precision, so two equal `√2·i` literals hashed at different precisions
    // would get different hashes.
    this._hash ??= hashCode(`${this.re}:${this.im}`);
    return this._hash;
  }

  get digest(): string {
    // The lossless MathJSON of the value — every stored digit, no rounding
    // to the working precision — so two literals digest alike exactly when
    // they serialize alike (see the `digest` contract: a key of the
    // serialized structure, so `1/2` and `0.5` digest apart even though
    // they are `isSame`). The MathJSON is the one with bare heads, not the
    // `.json` of the current scope, which qualifies a head that a user
    // function hides (CE-1935): the digest is memoized, and the digest of a
    // call does not depend on the scope either.
    const value = this._value;
    this._digest ??= digest128(
      `N\u001f${JSON.stringify(typeof value === 'number' ? this.json : value.toJSON())}`
    );
    return this._digest;
  }

  override _unshared(): BoxedNumber {
    // Small integers and other well-known values are interned by `ce.number()`;
    // return a fresh copy so parse-time metadata does not leak onto the shared
    // instance.
    return new BoxedNumber(this.engine, this._value, {
      metadata: {
        latex: this.verbatimLatex,
        sourceOffsets: this.sourceOffsets,
      },
    });
  }

  get json(): MathJsonExpression {
    // `.json` is the lossless data-interchange serialization (see
    // cortexjs.io/docs/compute-engine/12-guide-numerical-evaluations.md). It emits the value exactly, with no
    // rounding to the working precision:
    //  - exact values (integers, rationals, radicals, complex) serialize to
    //    their exact MathJSON form (e.g. `(1/2)·√3` → the Multiply/Rational
    //    form via `NumericValue.toJSON()`), which re-folds to the same number
    //    literal when re-boxed — `ce.expr(x.json).isSame(x)` holds (RT-P1-1);
    //  - machine floats serialize as JSON numbers, big floats keep every stored
    //    digit, and non-finite values map to `NaN`/`PositiveInfinity`/
    //    `NegativeInfinity`. An integer-valued float has a fraction part
    //    (`{ num: "2.0" }`), so that it is read back as a float.
    // (Historically this path could emit a rounded numeric approximation; the
    // P0-32/P0-33 fidelity fixes made it lossless.)

    const value = this._value;
    if (typeof value === 'number') {
      if (Number.isNaN(value)) return 'NaN';
      if (!Number.isFinite(value))
        return value > 0 ? 'PositiveInfinity' : 'NegativeInfinity';
      return value;
    }

    // In a scope where the user defines `Divide`, the head of
    // `["Divide", ["Sqrt", 2], 2]` is written `["Apply", ["Module",
    // "Divide"], …]`, so that the MathJSON boxed again in that scope is
    // this number, not a call of the user function.
    return qualifyHiddenHeads(
      this.engine,
      value.toJSON(),
      isApplicableDef,
      (name, call) => [
        'Apply',
        ['Module', name],
        ...(call as unknown[]).slice(1),
      ]
    ) as MathJsonExpression;
  }

  get operator(): string {
    // Handle plain JavaScript numbers
    if (typeof this._value === 'number') {
      if (Number.isNaN(this._value)) return 'NaN';
      if (!Number.isFinite(this._value))
        return this._value > 0 ? 'PositiveInfinity' : 'NegativeInfinity';
      return Number.isInteger(this._value) ? 'Integer' : 'Real';
    }

    // Handle NumericValue objects
    if (this._value.isNaN) return 'NaN';
    if (this._value.isPositiveInfinity) return 'PositiveInfinity';
    if (this._value.isNegativeInfinity) return 'NegativeInfinity';

    // Check for complex numbers (non-zero imaginary part)
    if (this._value.isComplex) return 'Complex';

    // Map the type property to operator string
    const type = this._value.type;
    if (type === 'integer') return 'Integer';
    if (type === 'rational') return 'Rational';
    if (type === 'real' || type === 'imaginary' || type === 'complex')
      return 'Real';
    // Both spellings of "infinite": the signed pair and the tier that also
    // holds the unsigned `~oo`. Neither is reachable here (a signed infinity
    // was answered above and `~oo` has an infinite imaginary part), but the
    // arm must recognize every string the type getters return for an infinite
    // value, or a future route reaching it would silently fall through to
    // `Number`.
    if (type === 'infinity') return 'Infinity';

    // Fallback for any other numeric type
    return 'Number';
  }

  get isPure(): boolean {
    return true;
  }

  get isCanonical(): boolean {
    return true;
  }
  set isCanonical(val: boolean) {}

  get complexity(): number {
    return 1;
  }

  /**
   *
   * Return a JavaScript number when possible (most cases); else return a
   * string representation of the number (ComplexInfinity and complex numbers
   * for example).
   *
   * When a JavaScript number is returned, it may have fewer digits than the
   * original number, but it will be a close approximation.
   *
   * @returns {number | string} The value of the number.
   */

  valueOf(): number | string {
    if (typeof this._value === 'number') return this._value;
    const prec = this.engine.precision;
    return this._value.N(prec).valueOf(prec);
  }

  get numericValue(): number | NumericValue {
    return this._value;
  }

  get isNumberLiteral(): true {
    return true;
  }

  get re(): number {
    if (typeof this._value === 'number') return this._value;
    return this._value.re;
  }

  get im(): number {
    if (typeof this._value === 'number') return 0;
    return this._value.im;
  }

  /** True if the imaginary part of this number is not zero.
   *
   * `im` is the double nearest the imaginary part, a projection for
   * computations in doubles: it is `0` for an imaginary part too small for a
   * double (the exact `10^{-800}·i`). `isComplex` is read from the numeric
   * value's own representation, which holds the imaginary part without loss,
   * so it is `true` for that value. Use `isComplex`, not `im !== 0`, to
   * decide whether a number is complex. A number stored as a plain
   * JavaScript number is never complex. */
  get isComplex(): boolean {
    if (typeof this._value === 'number') return false;
    return this._value.isComplex;
  }

  get bignumRe(): BigDecimal | undefined {
    if (typeof this._value === 'number') return undefined;
    return this._value.bignumReAt(this.engine.precision);
  }

  get bignumIm(): BigDecimal | undefined {
    if (typeof this._value === 'number') return BigDecimal.ZERO;
    // Prefer the numeric value's own bignum imaginary part (exact lane):
    // the machine-float projection `.im` overflows for huge components.
    return (
      this._value.bignumImAt(this.engine.precision) ??
      this.engine.bignum(this._value.im)
    );
  }

  neg(): Expression {
    const n = this._value;
    if (n === 0) return this;

    if (typeof n === 'number') return this.engine.number(-n);

    return this.engine.number(n.neg());
  }

  inv(): Expression {
    if (typeof this._value === 'number') {
      if (Math.abs(this._value) === 1) return this;
      if (!Number.isInteger(this._value))
        return this.engine.number(1 / this._value);
      return this.engine.number(
        this.engine._numericValue({ rational: [1, this._value] })
      );
    }
    if (Math.abs(this.re) === 1 && !this.isComplex) return this;
    return this.engine.number(this._value.inv(this.engine.precision));
  }

  abs(): Expression {
    if (this.isPositive) return this;
    if (typeof this._value === 'number')
      return this.engine.number(-this._value);

    return this.engine.number(this._value.abs(this.engine.precision));
  }

  add(rhs: number | Expression): Expression {
    const ce = this.engine;
    // `∞ + (−∞)` is the indeterminate form, as in the `Add` fold (`Terms`):
    // `NaN`. The broadcast and
    // matrix kernels compute their cells with this method, so
    // `[∞, 1] + [−∞, 2]` depends on it. (`~oo` plus anything is `~oo`, as
    // in the fold, which the arithmetic below already answers.)
    if (this.isInfinity === true && !this.isComplex) {
      const other = typeof rhs === 'number' ? ce.number(rhs) : rhs;
      if (
        isNumber(other) &&
        other.isInfinity === true &&
        !other.isComplex &&
        other.isPositive !== this.isPositive
      )
        return ce.NaN;
    }
    // A real infinity plus a finite complex number is that infinity, as in
    // the `Add` fold: `(1 + i) + ∞` is `+∞` (the direction of `x + i` as
    // `x → ∞` is the positive real axis). The numeric-value arithmetic below
    // would answer the complex number `∞ + i`, and the `Sum` fold of a
    // collection adds its terms with this method, so `Sum([1 + i, +∞])` was
    // `∞ + i`. The finite complex number must have a finite real part: a
    // value such as `∞ + πi` (the limit `Arcosh(−∞)`) reports
    // `isFinite === true`, and `(∞ + πi) + (−∞)` must stay the arithmetic's
    // answer.
    const finiteComplex = (x: Expression) =>
      isNumber(x) &&
      x.isComplex &&
      x.isFinite === true &&
      Number.isFinite(x.re);
    const realInfinity = (x: Expression) =>
      isNumber(x) && x.isInfinity === true && !x.isComplex;
    if (typeof rhs === 'number') {
      if ((rhs === Infinity || rhs === -Infinity) && finiteComplex(this))
        return ce.number(rhs);
    } else if (isNumber(rhs)) {
      if (realInfinity(this) && finiteComplex(rhs)) return this;
      if (realInfinity(rhs) && finiteComplex(this)) return rhs;
    }
    // `0 + x` is `x`, and `0 + Missing` is `Missing`: arithmetic with an
    // absent operand is `Missing` (`docs/ERROR-MODEL.md`, "`Missing` is a
    // result only", rule 3). A negation or product of an absent value
    // (`-Missing`, `Missing·L`) goes to `add()`, which gives `Missing` too,
    // except when the term may be a collection: then the sum stays inert, so
    // that the absence can later land in each cell.
    if (this.isSame(0) && typeof rhs !== 'number') {
      if (isAbsentSymbol(rhs)) return ce.Missing;
      if (isAbsentArithmeticOperand(rhs)) return add(this, rhs.canonical);
    }
    // Only an exact 0 is an identity here. A float 0 (the literal `0.0`)
    // makes the sum numeric, as any other float term does: `0.0 + (-2)` is
    // the float `-2`, and `0.0 + x` stays a sum.
    if (this.isSame(0) && this.isExact) return ce.expr(rhs);
    if (typeof rhs === 'number') {
      // @fastpath
      if (rhs === 0) return this;
      if (typeof this._value === 'number') return ce.number(this._value + rhs);

      return ce.number(this._value.add(rhs, ce.precision));
    }
    if (isNumber(rhs)) {
      // @fastpath
      if (typeof this._value === 'number') {
        if (typeof rhs.numericValue === 'number')
          return ce.number(this._value + rhs.numericValue);
        return ce.number(rhs.numericValue.add(this._value, ce.precision));
      }

      return ce.number(this._value.add(rhs.numericValue, ce.precision));
    }
    return add(this, rhs.canonical);
  }

  mul(rhs: NumericValue | number | Expression): Expression {
    // `1 · x` is `x` and `-1 · x` is `-x`, and a product with an absent
    // operand is `Missing` (see `add()`). A negation or product of an absent
    // value goes to `mul()`, which gives `Missing` too, except when a factor
    // may be a collection (the product then stays inert).
    if (
      (this.isSame(1) || this.isSame(-1)) &&
      typeof rhs !== 'number' &&
      !(rhs instanceof NumericValue)
    ) {
      if (isAbsentSymbol(rhs)) return this.engine.Missing;
      if (isAbsentArithmeticOperand(rhs)) return mul(this, rhs);
    }
    // Only an exact 1 or -1 is an identity here. A float 1 (the literal
    // `1.0`) makes the product numeric, as any other float factor does.
    if (this.isExact) {
      if (this.isSame(1)) return this.engine.expr(rhs);
      if (this.isSame(-1)) return this.engine.expr(rhs).neg();
    }

    const ce = this.engine;

    // @fastpath
    if (typeof rhs === 'number') {
      if (rhs === 1) return this;
      // A zero factor annihilates only a FINITE cofactor: 0·±∞ and 0·~oo
      // are the indeterminate form, and 0·NaN is `NaN` (`isFinite === false`
      // covers all four non-finite values), matching the canonical
      // `Multiply` fold and `Product.mul`. The form is `NaN`.
      if (rhs === 0) return this.isFinite === false ? ce.NaN : this.engine.Zero;
      // A float 0 times a finite number is the float 0 (`0.0 · 3`).
      if (this.isSame(0))
        return Number.isFinite(rhs)
          ? this.isExact
            ? this.engine.Zero
            : this
          : ce.NaN;
      if (rhs === -1) return this.neg();
      return ce.number(
        typeof this._value === 'number'
          ? this._value * rhs
          : this._value.mul(rhs, ce.precision)
      );
    }

    if (typeof this._value === 'number' && typeof rhs === 'number')
      return ce.number(this._value * rhs);

    if (rhs instanceof NumericValue) {
      if (this.isExact && this.isSame(1)) return ce.number(rhs);
      if (this.isExact && this.isSame(-1)) return ce.number(rhs.neg());
      // Same indeterminate-form guard as the JS-number fastpath above:
      // `NumericValue.mul` answers 0 for a zero times a non-finite value.
      if (this.isSame(0) && !rhs.isZero) {
        if (rhs.isNaN) return this.engine.NaN;
        if (
          rhs.isPositiveInfinity ||
          rhs.isNegativeInfinity ||
          rhs.isComplexInfinity
        )
          return ce.NaN;
      } else if (rhs.isZero && this.isFinite === false) return ce.NaN;
      const product = rhs.mul(this._value, ce.precision);
      // As for a number literal below: an exact product with no exact value
      // stays a product.
      if (
        this.isExact &&
        rhs.isExact &&
        keepsExactProduct(
          product,
          this.isFinite !== false && isFiniteNumericValue(rhs)
        )
      )
        return libraryFunction<Expression>(ce, 'Multiply', [
          this,
          ce.number(rhs),
        ]);
      return ce.number(product);
    }

    if (isNumber(rhs)) {
      // Same indeterminate-form guard as the fastpaths above.
      if (
        (this.isSame(0) && rhs.isFinite === false) ||
        (rhs.isSame(0) && this.isFinite === false)
      )
        return ce.NaN;
      // An exact 0 times a finite number is the exact 0, in both operand
      // orders, as the `Multiply` operator answers (`2.5 · 0` is `0`, not
      // `0.0`).
      if ((this.isExact && this.isSame(0)) || (rhs.isExact && rhs.isSame(0)))
        return ce.Zero;
      const product = ce
        ._numericValue(this._value)
        .mul(rhs.numericValue, ce.precision);
      // The product of two exact numbers can have no exact value: an exact
      // value holds one radical, and `√1009·√1013` has no radicand up to
      // 10⁶. It stays a product, as the `Multiply` operator keeps it.
      if (
        this.isExact &&
        rhs.isExact &&
        keepsExactProduct(
          product,
          this.isFinite !== false && rhs.isFinite !== false
        )
      )
        return libraryFunction<Expression>(ce, 'Multiply', [this, rhs]);
      return ce.number(product);
    }

    return mul(this, rhs);
  }

  div(rhs: number | Expression): Expression {
    return div(this, rhs);
  }

  pow(exp: number | Expression): Expression {
    // A float exponent makes the power a float, also when its value is an
    // integer: `2.pow(2.0)` is the float `4`, not the exact `4`.
    return pow(this, exp, {
      numericApproximation:
        typeof exp !== 'number' && isNumber(exp) && !exp.isExact,
    });
  }

  root(exp: number | Expression): Expression {
    if (typeof exp === 'number') {
      if (exp === 0) return this.engine.NaN;
      if (exp === 1) return this;
      if (exp === -1) return this.inv();
      if (exp === 2) return this.sqrt();
      // An odd root of a negative value is real: −(|x|^(1/n)). An even root
      // of a negative value is NOT |x|^(1/n) (∜(−16) is √2 + √2·i, not 2):
      // `root()` returns its exact principal value or keeps the `Root`.
      if (this.isNegative) {
        // `Math.abs`: in JavaScript `-3 % 2` is `-1`, so a negative odd index
        // would fail a bare `exp % 2 === 1` test.
        if (Math.abs(exp) % 2 === 1) return this.neg().root(exp).neg();
        if (exp % 2 === 0)
          return root(this, this.engine.number(exp), {
            numericApproximation: false,
          });
      }
    } else {
      exp = exp.canonical;
      // A float index makes the root a float, also when its value is an
      // integer: `2.root(2.0)` is `1.414…`, not the exact `√2`, and
      // `8.root(3.0)` is the float `2`.
      if (isNumber(exp) && !exp.isExact)
        return root(this, exp, { numericApproximation: true });
      if (exp.isSame(0)) return this.engine.NaN;
      if (exp.isSame(1)) return this;
      if (exp.isSame(-1)) return this.inv();
      if (exp.isSame(2)) return this.sqrt();
      if (this.isNegative) {
        if (exp.isOdd) return this.neg().root(exp).neg();
        if (exp.isEven) return root(this, exp, { numericApproximation: false });
      }
    }

    const n = typeof exp === 'number' ? exp : exp.re;

    // A negative root index denotes a reciprocal; normalize to `1/Root(a, n)`
    // rather than the nonstandard `Root(a, -n)` (#13). Placed before the
    // numeric computation below, which is defined for positive indices only.
    if (typeof n === 'number' && n < 0 && Number.isInteger(n))
      return libraryFn(this.engine, 'Divide', [this.engine.One, this.root(-n)]);

    if (Number.isInteger(n)) {
      if (typeof this._value === 'number') {
        const r = this._value ** (1 / n);
        if (Number.isInteger(r)) return this.engine.number(r);
      } else {
        const r = this._value.root(n, this.engine.precision);
        if (isSubtype(r.type, 'integer')) return this.engine.number(r);
      }
    }
    return libraryFn(this.engine, 'Root', [this, this.engine.expr(exp)]);
  }

  sqrt(): Expression {
    const ce = this.engine;
    // Non-finite radicands, decided by the modulus (ruled 2026-09-01):
    // `√(+∞) = +∞`; `√(−∞) = i·∞`, the direction-less `~oo`; and
    // `√(~oo) = ~oo` — the modulus grows without bound in every direction
    // of approach, so the square root has a genuine value at the point at
    // infinity (the value `Power(~oo, 1/2)` already answers). `NaN`
    // propagates. The generic numeric-value `sqrt` below answered NaN for
    // `~oo`.
    if (this.isNaN) return this;
    if (this.isInfinity === true)
      return this.isPositive === true ? this : ce.ComplexInfinity;
    // @fastpath
    if (typeof this._value === 'number') {
      const v = this._value;
      if (v === 0 || v === 1) return this;
      if (v === -1) return ce.I;

      if (Number.isInteger(v)) {
        const n = Math.abs(v);
        // Exact radical for small magnitudes (auto-reduces perfect-square
        // parts, e.g. √999999 → 3√111111).
        if (n < SMALL_INTEGER) {
          const r = ce.number(ce._numericValue({ radical: n }));
          if (v >= 0) return r;
          // Negative argument = i·√n. Fold a perfect square to an exact
          // Gaussian integer (`√-4 → 2i`); otherwise stay symbolic (`√-2`).
          // (A symbolic `i·√2` would carry a too-wide `number` type and
          // break the static-type soundness contract; `.N()` still gives the
          // complex float.)
          return r.isInteger === true
            ? ce.number(
                ce._numericValue({ rational: [0, 1], imRational: [r.re, 1] })
              )
            : libraryFn<Expression>(ce, 'Sqrt', [this]);
        }
        // Large integer: exact only when it is a perfect square; otherwise
        // stay symbolic (never numericize an exact argument — the exactness
        // contract; `.N()` still produces the float).
        const root = Math.sqrt(n);
        if (Number.isInteger(root))
          return v < 0
            ? ce.number(
                ce._numericValue({ rational: [0, 1], imRational: [root, 1] })
              )
            : ce.number(root);
        return libraryFn<Expression>(ce, 'Sqrt', [this]);
      }

      // Inexact machine float: numericize (inexact in → inexact out).
      return ce.number(ce._numericValue(v).sqrt(ce.precision));
    }
    if (this.isSame(0) || this.isSame(1)) return this;

    // Exact NumericValue (rational / radical / complex): if the value is
    // exact but its square root is not, stay symbolic rather than numericize
    // (`√(√2)`, `√(-3/2)` → symbolic; `√(1/4)` → 1/2 stays exact).
    // The test is on the numeric value, BEFORE boxing: an exact square root
    // is an `ExactNumericValue`, and any other value is a float
    // approximation. Boxing an approximation with an integer value makes an
    // exact integer literal, so a test on the boxed result let a rounded
    // root pass as exact (`√(10^30 + 1)` answered `10^15`).
    const root = this._value.sqrt(ce.precision);
    if (this.isExact && !(root instanceof ExactNumericValue))
      return libraryFn<Expression>(ce, 'Sqrt', [this]);
    return ce.number(root);
  }

  ln(semiBase?: number | Expression): Expression {
    const ce = this.engine;
    const base = semiBase ? ce.expr(semiBase) : undefined;

    // The exceptional points — 0, 1, the infinities and NaN, in the
    // argument or the base — follow the quotient `Ln(x) / Ln(base)` under
    // extended arithmetic (`logarithmAtExceptionalPoint`): `ln 0 = −∞`,
    // `ln 1 = 0`, `ln(−∞) = +∞`, `Log(8, 1) = ~oo`, `Log(0, 1/2) = +∞`, and
    // so on.
    const special = logarithmAtExceptionalPoint(ce, this, base);
    if (special !== undefined) return special;

    // A base that could be a collection is threaded element-wise when the
    // logarithm is evaluated, so none of the scalar reductions below apply.
    if (base !== undefined && logOperandMayThread(base))
      return ce._fn('Log', [this, base]);

    // A float argument or base makes the result a float, even when its value
    // is an integer (`\log_{10}(100.0)` is the float `2`): the exact
    // reductions below apply only to exact operands.
    const float = hasFloatOperand([this, base]);
    if (float) return asFloat(this._lnOfFloat(base));

    if (base && this.isSame(base)) return ce.One;
    if (
      (!base || isLibraryConstant(base, 'ExponentialE')) &&
      isLibraryConstant(this, 'ExponentialE')
    )
      return ce.One;

    // log_b(a) exact rational reduction: when the argument `a` and the base
    // `b` are both integer powers of a common integer base c (e.g. 2 = 2^1 and
    // 8 = 2^3), then log_b(a) = p/q is exact. Handles both orders —
    // log_2(8) = 3, log_8(2) = 1/3, log_4(8) = 3/2 — and stays symbolic when
    // the bases have different prime support (log_8(10)). The argument must
    // be real: `this.re` alone would read `log_2(2 + 3i)` as `log_2(2) = 1`.
    if (
      base !== undefined &&
      isNumber(base) &&
      base.isInteger &&
      this.im === 0
    ) {
      const a = this.re;
      const b = base.re;
      if (
        Number.isInteger(a) &&
        a > 1 &&
        a < Number.MAX_SAFE_INTEGER &&
        Number.isInteger(b) &&
        b > 1 &&
        b < Number.MAX_SAFE_INTEGER
      ) {
        const r = integerLogRational(a, b);
        if (r !== null) {
          const [p, q] = r;
          return q === 1
            ? ce.number(p)
            : ce.number(ce._numericValue({ rational: [p, q] }));
        }
      } else if (this.isInteger && Number.isInteger(b) && b > 1) {
        // The argument is an integer beyond the safe range (for example
        // 10^20 or 2^100). The reduction above cannot factor it, so find the
        // smallest integer root c of the base (b = c^q) and count how many
        // times c divides the argument, in bigint arithmetic.
        const v = this._value;
        const r =
          v instanceof ExactNumericValue && v.radical === 1 && !v.isComplex
            ? bigIntegerLogRational(v.rational, b)
            : null;
        if (r !== null) {
          const [p, q] = r;
          return q === 1
            ? ce.number(p)
            : ce.number(ce._numericValue({ rational: [p, q] }));
        }
      }
    }

    // The reciprocal of such a power: log_b(1/q) = −log_b(q), so
    // `log(1/8, 2)` is `−3` and `log(1/100)` is `−2`, as `log(8, 2)` is `3`.
    if (base !== undefined && isNumber(base) && base.isInteger) {
      const v = this._value;
      const b = base.re;
      if (
        v instanceof ExactNumericValue &&
        v.radical === 1 &&
        !v.isComplex &&
        v.rational[0] === 1 &&
        Number.isInteger(b) &&
        b > 1 &&
        b < Number.MAX_SAFE_INTEGER
      ) {
        const q = Number(v.rational[1]);
        const r =
          q > 1 && q < Number.MAX_SAFE_INTEGER
            ? integerLogRational(q, b)
            : null;
        if (r !== null) {
          const [p, d] = r;
          return d === 1
            ? ce.number(-p)
            : ce.number(ce._numericValue({ rational: [-p, d] }));
        }
      }
    }

    // `ln(a·b²) = ln a + 2 ln b` for a positive integer. The argument must be
    // real: `this.re` alone would read `ln(9 + 9i)` as `ln 9 = 2 ln 3`.
    const f = this.re;
    if (this.im === 0 && Number.isInteger(f) && f > 0) {
      let [factor, root] = canonicalInteger(f, 3);
      if (factor !== 1)
        return ce.number(factor).ln(base).mul(3).add(ce.number(root).ln(base));
      [factor, root] = canonicalInteger(f, 2);
      if (factor !== 1)
        return ce.number(factor).ln(base).mul(2).add(ce.number(root).ln(base));
    }

    // No exact closed form. When BOTH the argument and the base are exact, stay
    // symbolic: `ln(2)` is an exact constant just like `√2`, so `evaluate()`
    // keeps it as `Ln(2)`/`Log(2, b)` and only `.N()` produces a float. If
    // either the argument or the base is INEXACT (a float, e.g. `log_2.5(8)`)
    // there is no exactness to preserve, so numericize — mirroring `√2.5 →
    // 1.58…`.
    // A base is "inexact" only when it is an actual float literal (e.g.
    // `log_2.5(8)`). A symbolic constant base (`π`, or any symbol/expression)
    // is exact, so `log_π(2)` stays symbolic under `evaluate()` and only
    // `.N()` numericizes — matching the argument side. Previously a symbol
    // base failed the `isNumber(base)` test and was wrongly treated as inexact.
    const baseExact =
      base === undefined ||
      isLibraryConstant(base, 'ExponentialE') ||
      !(isNumber(base) && base.isExact === false);
    if (this.isExact && baseExact) {
      if (base === undefined || isLibraryConstant(base, 'ExponentialE'))
        return ce._fn('Ln', [this]);
      return ce._fn('Log', [this, base]);
    }

    return this._lnOfFloat(base);
  }

  /** The logarithm of this number in `base` (the natural logarithm when
   * `base` is `undefined`), computed numerically. */
  private _lnOfFloat(base: Expression | undefined): Expression {
    const ce = this.engine;
    // Inexact argument or base: numericize. A negative real argument has a
    // complex principal logarithm (`ln x = ln|x| + iπ`); route it through the
    // complex path so `evaluate()` agrees with `.N()` (which already returns
    // the complex value) rather than returning NaN. The NumericValue lane
    // relies on the numeric-value `ln` handling the negative-real branch.
    if (typeof this._value === 'number') {
      const lnBase = base !== undefined ? Math.log(base.re) : 1;
      if (this._value < 0) {
        // A float, even when both its parts are integers
        const z = ce.complex(this._value).log().div(lnBase);
        return ce.number(ce._inexactNumericValue({ re: z.re, im: z.im }));
      }
      // A base of 10 or 2 uses its own primitive, as the `N()` route and
      // `MachineNumericValue.ln()` do: `Math.log(1000) / Math.log(10)` is
      // `2.9999999999999996`, `Math.log10(1000)` is `3`.
      if (base !== undefined && base.im === 0 && base.re === 10)
        return ce.number(Math.log10(this._value));
      if (base !== undefined && base.im === 0 && base.re === 2)
        return ce.number(Math.log2(this._value));
      const l = Math.log(this._value);
      return ce.number(base !== undefined ? l / lnBase : l);
    }
    return ce.number(
      base !== undefined
        ? this._value.ln(base.re, ce.precision)
        : this._value.ln(undefined, ce.precision)
    );
  }

  get value(): Expression {
    return this;
  }

  get type(): BoxedType {
    // A number literal's public type IS its literal type (ruling O9,
    // second half, 2026-08-23): `ce.box(21).type` is `21`, `ce.box(0.5)
    // .type` is `0.5`, an exact rational keeps its tier through a
    // singleton range (`rational<0.5..0.5>`), and a value no machine number
    // holds exactly is enclosed in a compact outward range on its tier
    // (`real<1.4..1.5>` for `√2`). The literal type lives at EXPRESSION
    // positions only — every storage position widens it back to its tier:
    // an inferred declaration (`inferTypeFromValue`), a
    // solved type variable (`solveArm`), a derived function-literal
    // signature (`functionLiteralSignatureType`) and a stored handler
    // result (`widenValueTypes` in `boxed-function.ts`).
    // NaN, ±∞ and `~oo` are literals like any other: their literal type is
    // the singleton that names exactly that value, so `ce.box(Infinity).type`
    // is the `+oo` singleton and `ce.box(NaN).type` is the `NaN` singleton.
    // Other complex literals have no literal type (`_literalType` is
    // undefined there — the tier already says everything) and keep the tier
    // answer below.
    // Inside a broadcast cell the literal type is withheld and the bare tier
    // answers instead (user ruling 2026-08-27 — see
    // `broadcast-cell-widening.ts`). Returned WITHOUT touching
    // `_publicTypeMemo`: the memo must keep holding the precise O9 answer, so
    // that a read of this same literal after the drain — the caller's own
    // classification of a resolved element — is unaffected by whether the
    // interpreter happened to ask first.
    if (!inBroadcastCell(this.engine)) {
      const lit = this._literalType;
      if (lit !== undefined) {
        this._publicTypeMemo ??= BoxedType.from(lit, this.engine._typeResolver);
        return this._publicTypeMemo;
      }
    }

    if (typeof this._value === 'number') {
      // The TIER answers, not the singleton: this fallback is what a read
      // inside a broadcast cell gets, where the literal type is withheld.
      //
      // A signed `±∞` reports the pair `+oo | -oo` here, which is NARROWER
      // than what the value-node projections and the kernel give for the
      // same literal: `widenValueTypes`, `stripNumericRanges` and
      // `NumericValue.type` all send a `±∞` to `infinity`, the tier that
      // also admits the unsigned `~oo`. The difference is deliberate — this
      // window knows the value is one of the signed pair, so it reports the
      // more informative claim. A consumer that classifies both spellings
      // (for example the tensor dtype switch in `tensor/tensor-fields.ts`)
      // must therefore accept `infinity` and `+oo | -oo` alike.
      if (Number.isNaN(this._value)) return BoxedType.nan;
      if (!Number.isFinite(this._value)) return BoxedType.signed_infinity;
      return Number.isInteger(this._value) ? BoxedType.integer : BoxedType.real;
    }

    // A signed-infinity KERNEL value claims its value singleton, exactly
    // like the machine-literal window above: the kernel's own `.type`
    // answers the tier `infinity` (no primitive names the signed pair),
    // and letting that tier through here made membership in the extended
    // sets representation-dependent — an NV-backed `+∞` failed
    // `⊑ +oo | -oo` while the same value as a plain machine number
    // succeeded.
    if (this._value.isPositiveInfinity)
      return BoxedType.from(immutableNumericValueType(Infinity));
    if (this._value.isNegativeInfinity)
      return BoxedType.from(immutableNumericValueType(-Infinity));
    return BoxedType.from(this._value.type, this.engine._typeResolver);
  }

  /** The handler-visible type of this literal (ruling O9 first half,
   * 2026-08-22 — `docs/plans/2026-08-22-type-handlers-on-types.md` §4.3,
   * §6): a type that carries the literal's VALUE when a machine number
   * holds it exactly — a value type (`21`, `0.5`), or a singleton range
   * (`rational<0.5..0.5>`) when the lattice's value node would lose the tier
   * (a bare numeric value is not `<: rational`) — and otherwise a compact
   * ENCLOSURE: a closed range on the literal's tier whose bounds are rounded
   * outward to two significant digits (`real<1.4..1.5>` for `√2`,
   * `rational<0.33..0.34>` for `1/3`), or, when the magnitude is outside the
   * double range, at least the sign as a sign-carrying range
   * (`integer<0..> & !0` for `10⁴⁰⁰`). `undefined` when the public type says
   * everything (NaN, `±∞`, a complex literal).
   *
   * Read by type handlers through `handlerTypeOf()`
   * (`library/type-handlers.ts`), and since ruling O9's second half
   * (2026-08-23) also the PUBLIC `.type` of the literal — see the `type`
   * getter. Handler RESULTS are still widened back to ordinary types
   * before they are stored (`widenValueTypes`). */
  override get _literalType(): Type | undefined {
    // `undefined` = not yet computed; `null` = computed, not eligible —
    // the explicit check (not `??=`, which would treat the stored `null`
    // as missing and recompute on every read) is what makes the negative
    // result stick.
    if (this._literalTypeMemo === undefined)
      this._literalTypeMemo = this._computeLiteralType() ?? null;
    return this._literalTypeMemo ?? undefined;
  }

  private _computeLiteralType(): Type | undefined {
    const v = this._value;
    if (typeof v === 'number') {
      // A machine number holds NaN and ±∞ exactly, so each is its own
      // singleton value type — the same treatment every other exactly-held
      // literal gets. The `v === 0` test normalizes `-0` to `0`; NaN and the
      // infinities fail it and pass through unchanged.
      return immutableNumericValueType(v);
    }
    // The three named infinite/undefined singletons. Each names exactly one
    // value, so the value type says everything the tier would and more:
    // `nan`, `+oo`, `-oo` and `~oo` widen back to `nan`/`infinity` at every
    // storage position (`widenValueTypes`).
    if (v.isNaN) return immutableNumericValueType(NaN);
    if (v.isPositiveInfinity) return immutableNumericValueType(Infinity);
    if (v.isNegativeInfinity) return immutableNumericValueType(-Infinity);
    if (v.isComplexInfinity) return COMPLEX_INFINITY_TYPE;
    // Any OTHER complex literal has no singleton spelling — a value node
    // carries one JavaScript number, and `∞ + i` needs two — so its tier
    // answers on its own.
    if (v.isComplex) return undefined;
    const tier = v.type;
    if (tier !== 'integer' && tier !== 'rational' && tier !== 'real')
      return undefined;

    // Does a machine number hold this value EXACTLY? `re` alone cannot
    // answer: it is a rounding (`(1 - 10⁻³⁰).re === 1`, and a bignum
    // beyond ±2⁵³ rounds to a nearby double), and claiming a value the
    // literal does not have would let a handler classify `artanh(1-10⁻³⁰)`
    // as the pole at 1.
    const re = v.re;
    let exact = false;
    if (Number.isFinite(re)) {
      const ex = v.asExact;
      if (ex !== undefined) {
        // An EXACT value (a rational, possibly with a radical). A radical
        // is never held by a double. A rational is compared with the
        // precision-independent decimal comparison. Comparing through
        // `bignumRe` here was a soundness hole: it is a WORKING-PRECISION
        // projection, so a value within 10⁻ᴾ of a double compared "equal"
        // to it — at default precision `(10³⁰−1)/10³⁰` projected to 1.0
        // and the literal claimed the VALUE type `1` for a value provably
        // ≠ 1 (the artanh-pole class this test exists to prevent).
        //
        // The bignum projection is not read on this branch in the common
        // case. For a radical it is a square root at working precision, and
        // a literal is boxed afresh on every construction (`√6` each time
        // `√6x + √2x` is built), so that root ran on every boxing of every
        // exact literal and the comparison never used it. One comparator
        // serves every value kind: the machine and bignum kinds expose an
        // exact form only for an INTEGER, and on an integer the decimal
        // reading of a double agrees with its dyadic value.
        //
        // Beyond ±2⁵³ the comparison is refused for a value that has a
        // bignum projection (an exact or bignum kind, whose `re` is a
        // ROUNDING: `1e40` compares "equal" to `10⁴⁰`, a value the double
        // does not hold), while a machine-backed integer IS its double and
        // stays exact at any magnitude — the projection is read only there,
        // to tell the two apart, which is rare.
        const ev = ex as ExactNumericValue;
        exact =
          ev.radical === 1 &&
          (Math.abs(re) < 2 ** 53
            ? rationalEqualsDecimal(ev.rational, re)
            : !(v instanceof ExactNumericValue) && v.bignumRe === undefined);
      } else {
        const big = v.bignumRe;
        if (big === undefined) {
          // A machine-backed non-integer float: `re` IS the stored value.
          exact = true;
        } else {
          // An INEXACT bignum: the stored decimal IS the value, and `eq`
          // compares it exactly against the double read by its printed
          // digits — the value the author wrote. Beyond ±2⁵³ a rounded
          // double can still compare "equal" to a decimal it does not
          // represent (`1e40` vs `10⁴⁰`), so the whole span is refused.
          exact = Math.abs(re) < 2 ** 53 && big.eq(re);
        }
      }
    }

    if (exact) {
      if (tier === 'rational' && !Number.isInteger(re))
        // The lattice deliberately does not class a bare numeric value as
        // rational (`0.5 <: rational` is false), so an exact rational keeps
        // its tier through a singleton range instead.
        return immutableNumericType(tier, re, re);
      return immutableNumericValueType(re);
    }

    // No machine number holds the value (`√2`, `1/3`, a bigint beyond
    // ±2⁵³): enclose it in a compact closed range on its tier
    // (`rational<0.33..0.34>`, `real<1.4..1.5>`) — strictly narrower than
    // the sign range it replaces, and its bounds exclude zero, so
    // `signOfType` still reads the sign off it. When no sound
    // enclosure exists as doubles (magnitude outside the double range),
    // fall back to carrying the sign alone. The zero case cannot reach
    // here — an exact zero is machine-representable.
    const s = this.sgn;
    if (s !== 'positive' && s !== 'negative') return undefined;
    const enclosure = literalEnclosureType(v, tier, s, this.engine.precision);
    if (enclosure !== undefined) return enclosure;
    return s === 'positive' ? positiveRangeType(tier) : negativeRangeType(tier);
  }

  get sgn(): Sign | undefined {
    if (this._value === 0) return 'zero';

    let s: number | undefined;
    if (typeof this._value === 'number') s = Math.sign(this._value);
    else s = this._value.sgn();

    // If undefined, it's a complex number. Return 'unsigned'
    if (s === undefined) return 'unsigned';

    if (Number.isNaN(s)) return 'unsigned';

    // It's a real number
    if (s === 0) return 'zero';
    if (s > 0) return 'positive';
    return 'negative';
  }

  get numerator(): Expression {
    if (typeof this._value === 'number') return this;
    return this.engine.number(this._value.numerator);
  }

  get denominator(): Expression {
    if (typeof this._value === 'number') return this.engine.One;
    return this.engine.number(this._value.denominator);
  }

  get numeratorDenominator(): [Expression, Expression] {
    if (typeof this._value === 'number') return [this, this.engine.One];
    const ce = this.engine;
    return [
      ce.number(this._value.numerator),
      ce.number(this._value.denominator),
    ];
  }

  toRational(): [number, number] | null {
    if (typeof this._value === 'number') {
      if (!Number.isFinite(this._value)) return null;
      if (Number.isInteger(this._value)) return [this._value, 1];
      return null;
    }
    // NumericValue — check it's a pure rational (no radical, no imaginary)
    if (this._value.isComplex) return null;
    const exact = this._value.asExact;
    if (!exact) return null;
    const ev = exact as ExactNumericValue;
    if (ev.radical !== 1) return null;
    const r = ev.rational;
    const num = Number(r[0]);
    const den = Number(r[1]);
    if (!Number.isFinite(num) || !Number.isFinite(den)) return null;
    return [num, den];
  }

  // `subs()` is the inherited one, which returns the number. A number holds
  // no symbol, and a substitution does not replace the head of a function.
  // The structural form of an exact number (`Divide(Sqrt(2), 2)` for `√2/2`)
  // is not rebuilt: boxed by name, its heads would bind to a user function
  // that shadows the library operator, such as a user `Divide`.

  replace(
    rules: BoxedRuleSet | Rule | Rule[],
    options?: Partial<ReplaceOptions>
  ): Expression | null {
    // Apply the replace on the structural version of the number.
    // This will allow transformations to be applied on ["Rational", 3, 4]
    // for example. A replacement of the structural form takes the form of
    // the number (`√2` with `Sqrt(_a) → _a + 1` is `3`), which is always
    // canonical, except for a number inside an operand of a canonical call
    // of a lazy operator, whose replacement is left as written
    // (`contextForm: 'held'`).
    const internal: InternalReplaceOptions = {
      contextForm: 'canonical',
      ...options,
    };
    const result =
      replace(this.structural, rules, internal).at(-1)?.value ?? null;
    // A rule whose replacement boxes to this number (`√(-1) → i`, both
    // `Complex(0, 1)`) changes only the form of the structural subject, which
    // `replace()` counts as a step. Relative to the number, it is no change.
    if (
      isNumber(result) &&
      result.isCanonical === this.isCanonical &&
      result.isSame(this)
    )
      return null;
    return result;
  }
  match(
    pattern: string | ExpressionInput,
    options?: PatternMatchOptions
  ): BoxedSubstitution | null {
    return match(this.structural, pattern, options);
  }

  /** x > 0, same as `isGreater(0)` */
  get isPositive(): boolean | undefined {
    if (typeof this._value === 'number')
      return !Number.isNaN(this._value) && this._value > 0;

    return positiveSign(this.sgn);
  }

  /** x >= 0, same as `isGreaterEqual(0)` */
  get isNonNegative(): boolean | undefined {
    if (typeof this._value === 'number')
      return !Number.isNaN(this._value) && this._value >= 0;

    return nonNegativeSign(this.sgn);
  }

  /** x < 0, same as `isLess(0)` */
  get isNegative(): boolean | undefined {
    if (typeof this._value === 'number')
      return !Number.isNaN(this._value) && this._value < 0;

    return negativeSign(this.sgn);
  }

  /** x <= 0, same as `isLessEqual(0)` */
  get isNonPositive(): boolean | undefined {
    if (typeof this._value === 'number')
      return !Number.isNaN(this._value) && this._value <= 0;

    return nonPositiveSign(this.sgn);
  }

  get isOdd(): boolean | undefined {
    if (this.isSame(1) || this.isSame(-1)) return true;
    if (this.isSame(0)) return false;

    if (!this.isFinite || !this.isInteger) return undefined;

    if (typeof this._value === 'number') return this._value % 2 !== 0;

    // Parity must come from an exact integer channel. The machine-float
    // projection `.re` rounds any magnitude past 2^53 — the double nearest
    // 9007199254740993 is the even 9007199254740992 — so reading it reported
    // the parity of the rounded double, not of the value. The `isInteger`
    // guard above means the denominator is 1 and the radical is 1, so the
    // whole value lives in the rational's numerator.
    const v = this._value;
    if (v instanceof ExactNumericValue) {
      const p = v.rational[0];
      return typeof p === 'bigint' ? p % 2n !== 0n : p % 2 !== 0;
    }

    // A bignum integer: `bignumRe` is the stored `BigDecimal` itself (unlike
    // `ExactNumericValue.bignumRe`, which re-divides at the working
    // precision), so its exact integer reading is faithful.
    const b = v.bignumRe;
    if (b !== undefined) {
      // A BigDecimal is `significand · 10^exponent` with the significand
      // normalized (no trailing zeros), so parity is read off that pair
      // without ever materializing the integer:
      //  - exponent > 0 → the value is a multiple of 10, hence even;
      //  - exponent = 0 → the value IS the significand.
      // Materializing instead (`BigInt(b.toFixed(0))`) costs a decimal string
      // as long as the value: ~20 ms and ~1 MB for a million digits, and past
      // ~5e8 digits `toFixed(0)` throws a RangeError ("Invalid string length")
      // out of this getter, which no caller expects to throw — while
      // `ce.bignum('1e600000000')` is perfectly constructible and reports
      // `isInteger`.
      if (b.exponent > 0) return false;
      if (b.exponent === 0) return b.significand % 2n !== 0n;
      // A negative exponent is not an integer in normalized form; fall back for
      // any un-normalized value that still happens to be one (`bigint` returns
      // null when it is not).
      const i = bigint(b);
      if (i !== null) return i % 2n !== 0n;
    }

    // A machine numeric value: the double IS the value, so `% 2` is exact.
    return v.re % 2 !== 0;
  }

  get isEven(): boolean | undefined {
    const odd = this.isOdd;
    return odd !== undefined ? !odd : undefined;
  }

  get isInfinity(): boolean {
    if (typeof this._value === 'number')
      return !Number.isFinite(this._value) && !Number.isNaN(this._value);

    // Complex infinity? Ask the numeric value, not the machine-float
    // projection `.im`: an exact value with a huge imaginary component
    // (e.g. (2+3i)^1000) overflows the projection to ±Infinity while
    // remaining finite.
    if (this._value.isComplexInfinity) return true;

    // Real infinity?
    return this._value.isPositiveInfinity || this._value.isNegativeInfinity;
  }

  get isNaN(): boolean {
    if (typeof this._value === 'number') return Number.isNaN(this._value);

    return this._value.isNaN;
  }

  get isFinite(): boolean {
    return this.isInfinity === false && this.isNaN === false;
  }

  get isNumber(): true {
    return true;
  }

  get isInteger(): boolean {
    if (typeof this._value === 'number') return Number.isInteger(this._value);

    return isSubtype(this._value.type, 'integer');
  }

  get isRational(): boolean {
    if (typeof this._value === 'number') return Number.isInteger(this._value);
    // Every integer is also a rational
    return isSubtype(this._value.type, 'rational');
  }

  get isExtendedReal(): boolean {
    // A machine float is on the extended real line unless it is NaN: the two
    // machine infinities ARE `±∞`. NaN is excluded here so that this route
    // agrees with the NumericValue route below, where a NaN value carries the
    // type `nan`, which is below neither `real` nor `+oo | -oo`.
    if (typeof this._value === 'number') return !Number.isNaN(this._value);

    // If it's 'complex', it has an imaginary part, otherwise it's real
    //    complex :> real :> rational :> integer
    // A signed infinity is admitted explicitly: the bare name `real`
    // denotes the FINITE reals, and this predicate means "on the EXTENDED
    // real line". The sign is read off the VALUE, not the type: the
    // kernel's `.type` claims `infinity` for the unsigned `~∞` and for
    // mixed infinite complex values too, and neither of those is on the
    // extended real line.
    return (
      isSubtype(this._value.type, 'real') ||
      this._value.isPositiveInfinity ||
      this._value.isNegativeInfinity
    );
  }

  /**
   * Is this number a machine number, exactness included — does
   * `engine.number(x)` of its machine value reproduce it? `true` for a
   * float with a fraction part or past the safe integers (machine or
   * bignum, when the double is the same value), for an exact safe integer
   * (`3`), for `NaN` and the infinities. `false` for a float with a
   * safe-integer value (`2.0`), which re-boxes as the exact `2`. `false` for an exact
   * non-integer, even one a double holds: `1/2` re-boxes as the float `0.5`,
   * which computes as a float where `1/2` computes exactly. `false` for an
   * exact integer past the safe integers (`2^70`), which re-boxes as a float
   * for the same reason. `false` for a radical and a complex number.
   * This is the per-element rule of `BoxedFunction.isMachineNumeric`.
   */
  get isMachineNumeric(): boolean {
    const x = machineNumberOf(this);
    if (x === undefined || isExactNonInteger(this, x)) return false;
    // A float with a safe-integer value (`2.0`) re-boxes as the exact
    // integer `2`.
    return this.isExact || !Number.isSafeInteger(x);
  }

  get isExact(): boolean {
    const n = this._value;
    if (typeof n === 'number') {
      // `NaN` is NOT exact. It is a machine float with no exact value to
      // preserve, so under the exactness contract a numeric function of a
      // `NaN` argument numericizes under plain `evaluate()` — `sin(NaN)`
      // answers `NaN` instead of staying inert, which ERROR-MODEL §1 forbids
      // as a terminal answer to a decidable question. The two other storage
      // lanes for the same value already answer `false` here
      // (`MachineNumericValue`/`BigNumericValue` both test `isInteger`, which
      // `NaN` fails), so without this arm one mathematical value reports two
      // different exactness answers depending on how it happens to be stored.
      //
      // The signed infinities stay exact, on the other side of that argument:
      // an infinity IS an exact value of the extended real line, with nothing
      // approximated about it, so there is no float residue to disown. The
      // `isInteger` test in the two `NumericValue` lanes answers `false` for
      // them and therefore DISAGREES with this line. That divergence is not
      // observable through `ce.number()`: `fromNumericValue` (`box.ts`) maps a
      // lane value of infinite magnitude to the `PositiveInfinity` /
      // `NegativeInfinity` constants before any `BoxedNumber` is built, so no
      // expression ever carries an infinity in a lane whose answer would
      // differ. Aligning the lanes would change their own contracts, which is
      // why it is left alone rather than done here.
      if (Number.isNaN(n)) return false;
      return !Number.isFinite(n) || Number.isInteger(n);
    }
    return n.isExact;
  }

  is(
    other: Expression | number | bigint | boolean | string,
    tolerance?: number
  ): boolean {
    if (this.isSame(other)) return true;

    // A value of a value kind makes the comparison (`kindIs()`), as
    // `.is()` is symmetric.
    if (other instanceof _BoxedExpression && isKindValue(other))
      return other.is(this, tolerance);

    // An exact value (a rational, a radical, an exact complex, a large
    // integer) is compared with a number, a bigint or another exact value
    // through their EXACT difference. The doubles of the two operands can be
    // the same when the values are not: `2^53` and the bigint `2^53 + 1`
    // both round to the double `2^53`, but their difference is 1.
    if (this._value instanceof ExactNumericValue) {
      let otherValue: NumericValue | undefined = undefined;
      if (typeof other === 'number' || typeof other === 'bigint') {
        if (typeof other === 'number' && !Number.isFinite(other)) return false;
        // An integer is converted to an exact integer, also when it is not a
        // safe integer: as a float value, the subtraction rounds the exact
        // operand (at machine precision, `2^53 + 1 - 2^53` is then 0).
        otherValue = this.engine._numericValue(
          typeof other === 'number' && Number.isInteger(other)
            ? BigInt(other)
            : other
        );
      } else if (
        other instanceof _BoxedExpression &&
        isNumber(other) &&
        other.numericValue instanceof ExactNumericValue
      )
        otherValue = other.numericValue;
      if (otherValue !== undefined) {
        const tol = tolerance ?? this.engine.tolerance;
        const d = this._value.sub(otherValue, this.engine.precision);
        const re = d.re;
        // The double of an exact rational divides the double of its
        // numerator by the double of its denominator. When both are above
        // the largest double, this is `∞/∞ = NaN`, also for a small value
        // (`1/3 - (10^400 + 1)/(3·10^400 + 10^390)` is about `1.1e-11`).
        // The big-decimal values do not have this limit.
        const reWithin = Number.isFinite(re)
          ? Math.abs(re) <= tol
          : !!d.bignumReAt(this.engine.precision)?.abs().lte(tol);
        if (!reWithin) return false;
        if (!d.isComplex) return true;
        // The imaginary part of a complex difference is read from its big
        // decimal: its double is `0` for `10^{-800}` (which is within the
        // tolerance, as it must be) and `Infinity` for `10^{800}`.
        const bigIm = d.bignumImAt(this.engine.precision);
        return bigIm !== undefined
          ? bigIm.abs().lte(tol)
          : Math.abs(d.im) <= tol;
      }
    }

    // Primitive with explicit tolerance: direct numeric comparison
    if (tolerance !== undefined) {
      if (typeof other === 'number') {
        return (
          Math.abs(this.re - other) <= tolerance &&
          imaginaryPartWithin(this, tolerance)
        );
      }
      if (typeof other === 'bigint') {
        return (
          Math.abs(this.re - Number(other)) <= tolerance &&
          imaginaryPartWithin(this, tolerance)
        );
      }
    }

    // A machine number compared with a primitive, without an explicit
    // tolerance, keeps the strict answer of `isSame`
    // (`ce.number(1e-17).is(0)` is false). An exact value compared with a
    // primitive was compared within the tolerance above: `isSame` compares
    // the two EXACTLY (a double is a dyadic rational), so `1/3` is not the
    // same as the double `1/3`, but `.is()` is the tolerant check.
    if (!(other instanceof _BoxedExpression)) return false;

    // Expression: evaluate other side and compare numerically
    if (other.freeVariables.length > 0) return false;
    const nOther = other.N();
    if (!isNumber(nOther)) return false;
    const tol = tolerance ?? this.engine.tolerance;
    return (
      Math.abs(this.re - nOther.re) <= tol &&
      imaginaryPartsWithin(this, nOther, tol, this.engine.precision)
    );
  }

  isSame(other: Expression | number | bigint | boolean | string): boolean {
    if (typeof other === 'number') {
      const v = this._value;
      if (typeof v === 'number') {
        // `===` treats +0 and -0 as equal (both normalize to +0 per the
        // documented negative-zero convention), unlike `Object.is`; the
        // explicit NaN check restores `NaN ~ NaN` so `isSame` stays reflexive
        // on NaN and remains an equivalence relation (#15).
        if (v === other) return true;
        return Number.isNaN(v) && Number.isNaN(other);
      }
      if (v.isNaN) return Object.is(other, NaN);
      // Delegate to the same `NumericValue` comparison as the boxed path
      // (`same()`), so the primitive and boxed overloads agree — e.g.
      // `Rational(1,2).isSame(0.5)` matches `.isSame(ce.number(0.5))` (#15).
      // The fast integer path of `NumericValue.eq(number)` is tried first so
      // hot `.isSame(0)`/`.isSame(1)` checks allocate nothing.
      if (v.eq(other, this.engine.precision)) return true;
      // The fallback below boxes `other` into a `NumericValue` (a BigDecimal
      // round-trip at default precision) purely to catch a *non-integer exact*
      // value — a rational or radical whose `eq(number)` overload
      // conservatively returns `false` even when it equals the float (e.g.
      // `Rational(1,2)` vs `0.5`). For an integer `ExactNumericValue`, and for
      // `Machine`/`BigNumericValue` (whose `eq(number)` overload is already a
      // complete, allocation-free float comparison), the check above is
      // definitive — so skip the construction. This removes the ~7
      // `isSame(0.5)`-driven BigDecimal builds per `d/dx xⁿ` iteration
      // (integer exponents repeatedly probed against `0.5` in `canonicalPower`).
      // (#15 / perf review)
      // A non-integer exact value (a rational, a radical) is compared with
      // the double EXACTLY: a double is a dyadic rational, and the exact
      // value equals it only when the two rationals are the same. The former
      // `eq` compared at the working precision, so the rational
      // `(5·10^29 + 1)/10^30` was the same as `0.5` at 21 digits, and
      // `2^{1/2 + 10^-30}` canonicalized to `√2`. A radical (`√2`) is never
      // a double, so only the rational part is compared.
      if (v instanceof ExactNumericValue && v.type !== 'integer')
        return (
          !v.isComplex &&
          v.radical === 1 &&
          orderExactAgainstInexact(v, other) === 0
        );
      return false;
    }
    if (typeof other === 'bigint') {
      if (typeof this._value === 'number') return bigint(this._value) === other;
      return this._value.eq(
        this.engine._numericValue(other),
        this.engine.precision
      );
    }
    if (typeof other === 'boolean' || typeof other === 'string') return false;
    return same(this, other);
  }

  get canonical(): Expression {
    return this;
  }

  get isStructural(): boolean {
    if (typeof this._value === 'number') return true;
    if (this.type.matches('rational')) return true;
    if (this._value instanceof ExactNumericValue) return false;
    return true;
  }

  get structural(): Expression {
    if (this.isStructural) return this;
    const json = (this._value as NumericValue).toJSON();
    // In a scope where the user defines a function named by a head of the
    // MathJSON (`Divide` in `["Divide", ["Sqrt", 2], 2]`), the boxing of the
    // MathJSON by name would call that function. The structural form is then
    // the number itself, so `simplify()`, `explain()`, `replace()` and
    // `match()` work on the number, with no simplification of its parts.
    if (
      qualifyHiddenHeads(this.engine, json, isApplicableDef, () => null) !==
      json
    )
      return this;
    return this.engine.expr(json as MathJsonExpression, { form: 'structural' });
  }

  toNumericValue(): [NumericValue, Expression] {
    const v = this._value;
    if (typeof v === 'number')
      return [this.engine._numericValue(v), this.engine.One];

    return [v, this.engine.One];
  }

  simplify(options?: Partial<SimplifyOptions>): Expression {
    const structural = this.structural;
    const results = simplifyFromOutside(structural, options);
    const result = results.at(-1)?.value;
    if (result === undefined) return this;
    // The structural form of an exact complex literal is a `Complex(re, im)`
    // FUNCTION (`√2·(1+i)` is `Complex(√2, √2)`), and the simplification of
    // that function can return a `Complex(…)` function again (with its
    // operands folded to number literals, which `isSame` does not match with
    // the structural `Sqrt(2)`). When that function is the same value as
    // this literal, the answer is the literal, not a `Complex` head.
    if (
      result.operator === 'Complex' &&
      this.engine.expr(result.json).isSame(this)
    )
      return this;
    return result;
  }

  explain(operation?: ExplainOperation, options?: ExplainOptions): Explanation {
    // Mirror `simplify()`: it runs on the structural form
    return explainExpression(this.structural, operation, options);
  }

  /** The equation `this = 0`, which has no unknown. */
  solve(
    vars?: Iterable<string> | string | Expression | Iterable<Expression>
  ): Solution {
    return solveExpression(this, vars);
  }

  evaluate(options?: Partial<EvaluateOptions>): Expression {
    if (options?.numericApproximation) return this.N();
    return this;
  }

  N(): Expression {
    const v = this._value;
    if (typeof v === 'number') return this;
    // NumericValue
    const n = v.N(this.engine.precision);
    // Often, 'evaluating' a numeric-value yields the same result, but sometimes may result in a
    // different representation: e.g. some cases of Exact -> Big
    if (v === n) return this;
    return this.engine.number(n);
  }
}

/**
 * If integers `a > 1` and `b > 1` are both integer powers of a common integer
 * base `c` (i.e. a = c^p, b = c^q), return the reduced rational `[p, q]` so
 * that `log_b(a) = p/q`. Otherwise return `null`.
 *
 * Two integers are powers of a common base iff they share the same set of
 * prime factors and their prime-exponent vectors are proportional; the ratio
 * of exponents is then p/q.
 */
function integerLogRational(a: number, b: number): [number, number] | null {
  const fa = primeFactors(a);
  const fb = primeFactors(b);
  const primesA = Object.keys(fa);
  const primesB = Object.keys(fb);
  // Both must share exactly the same set of prime factors.
  if (primesA.length !== primesB.length) return null;
  let num = 0;
  let den = 0;
  for (const p of primesA) {
    const pn = Number(p);
    const eb = fb[pn];
    if (eb === undefined) return null; // prime not a factor of `b`
    const ea = fa[pn];
    if (num === 0 && den === 0) {
      num = ea;
      den = eb;
    } else if (ea * den !== num * eb) {
      // Exponent ratios differ → not powers of a common base.
      return null;
    }
  }
  if (den === 0) return null;
  const g = gcd(num, den);
  return [num / g, den / g];
}

/**
 * Exact `log_b(a)` for an integer argument `a` beyond the safe range and a
 * safe integer base `b > 1`. Let c be the smallest integer with b = c^q (the
 * q-th root of b, where q is the gcd of the exponents of the prime factors of
 * b). When a = c^p, the result is p/q in lowest terms. Otherwise the result
 * is `null` and the logarithm stays symbolic.
 *
 * `a` is the exact rational of the argument. Its big-decimal value is not
 * used, because that value is rounded to the engine precision.
 */
function bigIntegerLogRational(
  a: Rational,
  b: number
): [number, number] | null {
  if (BigInt(a[1]) !== 1n) return null;
  let n = BigInt(a[0]);
  if (n <= 1n) return null;
  const fb = primeFactors(b);
  let q = 0;
  for (const e of Object.values(fb)) q = q === 0 ? e : gcd(q, e);
  if (q === 0) return null;
  let c = 1n;
  for (const [prime, e] of Object.entries(fb))
    c *= BigInt(prime) ** BigInt(e / q);
  if (c <= 1n) return null;
  let p = 0;
  while (n % c === 0n) {
    n /= c;
    p += 1;
  }
  if (n !== 1n) return null;
  const g = gcd(p, q);
  return [p / g, q / g];
}

/** A number literal, as read by `imaginaryPartWithin()` and
 * `imaginaryPartsWithin()`. */
type ImaginaryPartOperand = {
  readonly isComplex: boolean;
  readonly bignumIm: BigDecimal | undefined;
  readonly im: number;
};

/** True if the imaginary part of the number literal `x` is at most `tol` in
 * magnitude.
 *
 * The imaginary part of a complex value is read from its big decimal
 * (`bignumIm`): its double `im` is `0` for `10^{-800}` and `Infinity` for
 * `10^{800}`. */
function imaginaryPartWithin(x: ImaginaryPartOperand, tol: number): boolean {
  if (!x.isComplex) return true;
  const big = x.bignumIm;
  return big !== undefined ? big.abs().lte(tol) : Math.abs(x.im) <= tol;
}

/** True if the imaginary parts of the number literals `a` and `b` differ by
 * at most `tol`.
 *
 * When either value is complex, the imaginary parts are read from their big
 * decimals (`bignumIm`): the double `im` is `0` for `10^{-800}` and
 * `Infinity` for `10^{800}`, so the difference of the doubles of two equal
 * values `10^{800}·i` is `NaN`. */
function imaginaryPartsWithin(
  a: ImaginaryPartOperand,
  b: ImaginaryPartOperand,
  tol: number,
  prec: number
): boolean {
  if (!a.isComplex && !b.isComplex) return true;
  const x = a.bignumIm;
  const y = b.bignumIm;
  if (x === undefined || y === undefined) return Math.abs(a.im - b.im) <= tol;
  return x.sub(y, prec).abs().lte(tol);
}

/**
 * Whether the product `product` of two exact numbers is kept as a
 * `Multiply`: it has no exact value (`√1009·√1013`), and both factors are
 * finite. The factors decide, not the product: the approximate product of
 * two finite factors can overflow (`10^{200}√1009 · 10^{200}√1013` at
 * machine precision), and it still stays a product. With a non-finite
 * factor, the product is the number (`i·∞` is `~oo`).
 */
function keepsExactProduct(
  product: NumericValue,
  finiteFactors: boolean
): boolean {
  return finiteFactors && !product.isExact && !product.isNaN;
}

/** Whether the numeric value `v` is finite. */
function isFiniteNumericValue(v: NumericValue): boolean {
  return (
    !v.isNaN &&
    !v.isPositiveInfinity &&
    !v.isNegativeInfinity &&
    !v.isComplexInfinity
  );
}

/**
 * A complex value whose real part is infinite and whose imaginary part is
 * finite (`∞ + i`, or the machine value `∞ + πi` of `Arcosh(−∞)`) is the
 * real infinity of the sign of its real part: return `+Infinity` or
 * `-Infinity` for it, and `undefined` for every other value.
 *
 * Such a value has no finite magnitude, but it has a direction: its argument
 * goes to `0` (or `π`) as the real part grows. A literal that kept the
 * finite imaginary part reported `isFinite === true`, and gave `0` for
 * `0·(∞ + i)` and `NaN` for `2·(∞ + i)`. `Add` gives `+∞` for `∞ + i`, and
 * Mathematica gives `∞` for `ArcCosh[-∞]`.
 *
 * A complex with an infinite imaginary part is complex infinity (`~oo`),
 * whatever its real part: this function does not change it.
 */
function infiniteRealPart(
  value: NumericValue,
  prec: number
): number | undefined {
  if (!value.isComplex || value.isComplexInfinity) return undefined;
  if (Number.isNaN(value.im)) return undefined;
  // Read the real part from its big decimal when it has one: the double is
  // `Infinity` for the finite `10^{800}`.
  const bignumRe = value.bignumReAt(prec);
  if (bignumRe !== undefined) {
    if (bignumRe.isFinite() || bignumRe.isNaN()) return undefined;
    return bignumRe.isPositive() ? +Infinity : -Infinity;
  }
  const re = value.re;
  if (Number.isFinite(re) || Number.isNaN(re)) return undefined;
  return re;
}

export function canonicalNumber(
  ce: ComputeEngine,
  value:
    | number
    | bigint
    | string
    | BigDecimal
    | Complex
    | Rational
    | NumericValue
    | MathJsonNumberObject
): number | NumericValue {
  if (value === undefined || value === null) return NaN;

  // If the value is already a NumericValue, we're done, except for a complex
  // value with an infinite real part and a finite imaginary part (see
  // `infiniteRealPart()`)
  if (value instanceof NumericValue)
    return infiniteRealPart(value, ce.precision) ?? value;

  // If the value is a machine number, check if it's a small integer
  // or a non-finite value
  if (typeof value === 'number') {
    if (
      Number.isInteger(value) &&
      value >= -SMALL_INTEGER &&
      value <= SMALL_INTEGER
    )
      return value;
    if (!Number.isFinite(value)) return value;
    return ce._numericValue(value);
  }

  if (value instanceof BigDecimal) {
    const n = value.toNumber();
    // A big decimal given to `ce.number()` or `ce.box()` is exact when it is
    // integer-valued, at any magnitude: a small integer becomes a plain
    // integer, a larger one an exact bigint. A big decimal with a fraction
    // part is a float. A numeric computation that produces a big decimal must
    // not come through here, because its result is inexact even when it is
    // integer-valued: it uses `boxBignumResult()` (`boxed-expression/utils.ts`)
    // instead. An exponent too large to write out as digits stays a float, as
    // in `canonicalNumberString()`.
    if (value.isInteger()) {
      if (Math.abs(n) <= SMALL_INTEGER) return n;
      if (value.exponent <= 1_000_000)
        return canonicalNumber(ce, value.toBigInt());
    }
    if (value.isNaN()) return NaN;
    if (!value.isFinite()) return n > 0 ? +Infinity : -Infinity;
    return ce._numericValue(value);
  }

  if (typeof value === 'bigint') {
    if (value >= -SMALL_INTEGER && value <= SMALL_INTEGER) return Number(value);
    return ce._numericValue(value);
  }

  // Is it a Complex?
  if (value instanceof Complex) {
    if (value.isNaN()) return NaN;
    // A signed infinity is a value of the extended real line, not a float.
    // This is also the value of a complex with an infinite real part and a
    // finite imaginary part (see `infiniteRealPart()`).
    if (Number.isFinite(value.im) && !Number.isFinite(value.re))
      return value.re;

    // A float, also when both parts are integers: a `Complex` holds two
    // doubles (see `_numericValue()`).
    return ce._numericValue(value);
  }

  if (typeof value === 'object' && 'num' in value) {
    // Technically, num.num as a number is not valid MathJSON: it should be a
    // string, but we'll allow it.
    // i.e. `{num: 1}` is the same as `{num: "1"}`
    if (typeof value.num === 'number') return canonicalNumber(ce, value.num);

    if (typeof value.num !== 'string')
      throw new Error('MathJSON `num` property should be a string of digits');
    return canonicalNumberString(ce, value.num);
  }

  if (typeof value === 'string') return canonicalNumberString(ce, value);

  //
  // It's a rational (or a `{re, im}`/`{rational}`-style object that the
  // `_numericValue()` fall-through below understands)
  //
  // Guard: an array must be a [numerator, denominator] pair of numbers or
  // bigints. Anything else (e.g. the MathJSON expression
  // `['Rational', 1, 2]`, a common mixup) used to spin forever downstream.
  if (
    Array.isArray(value) &&
    (value.length !== 2 ||
      !(typeof value[0] === 'number' || typeof value[0] === 'bigint') ||
      !(typeof value[1] === 'number' || typeof value[1] === 'bigint'))
  ) {
    throw new Error(
      `ce.number(): expected a number, bigint, string, Complex, BigDecimal, NumericValue, MathJSON number object or [numerator, denominator] pair, but got ${JSON.stringify(
        value
      )}. To box a MathJSON expression, use ce.expr() instead.`
    );
  }

  // a/0 -> NaN
  if (value[1] == 0) return NaN;
  // a/±oo
  if (typeof value[1] === 'number' && !Number.isFinite(value[1])) {
    // ±oo/±oo
    if (!Number.isFinite(value[0])) return NaN;
    return 0;
  }
  // ±oo/a  (the denominator is finite and non-zero here)
  if (typeof value[0] === 'number' && !Number.isFinite(value[0])) {
    if (Number.isNaN(value[0])) return NaN;
    // The sign of the result is the product of the numerator and
    // denominator signs.
    const positive = value[0] > 0 === value[1] > 0;
    return positive ? +Infinity : -Infinity;
  }

  return ce._numericValue(value);
}

/**
 * Convert a repeating-decimal num string component into an exact rational
 * `NumericValue`.
 *
 * The string was matched as `body(repeat)trail?` where `body` is the
 * (optionally signed) `W.F` part, `repeat` is the repetend digits, and `trail`
 * is an optional exponent suffix (`e±n`).
 *
 * For `W.F(R)` with fixed-fraction length `f` and repetend length `r`:
 *   value = sign · (WFR − WF) / (10^(f+r) − 10^f)
 * where `WFR` and `WF` are the base-10 integers formed by concatenating the
 * digit groups. A trailing `e±n` scales the result by `10^±n`.
 *
 * Returns `null` (so the caller falls back to digit expansion) when:
 * - `body` is not a `[sign]W.F` decimal,
 * - `trail` is present but not a well-formed exponent suffix,
 * - the repetend is all zeros (`(0)`), which denotes a plain terminating
 *   decimal and must box like one.
 */
function repeatingDecimalToRational(
  ce: ComputeEngine,
  body: string,
  repeat: string,
  trail: string | undefined
): NumericValue | null {
  if (body === undefined || repeat === undefined) return null;

  // Parse an optional exponent trail (e.g. `e2`, `e-3`).
  let exp = BigInt(0);
  if (trail !== undefined) {
    const em = trail.match(/^e([+-]?[0-9]+)$/);
    if (!em) return null;
    exp = BigInt(em[1]);
  }

  // Parse `body` into sign, integer digits (W) and fixed fraction digits (F).
  const bm = body.match(/^([+-]?)([0-9]*)\.([0-9]*)$/);
  if (!bm) return null;
  const sign = bm[1] === '-' ? BigInt(-1) : BigInt(1);
  const W = bm[2];
  const F = bm[3];
  const R = repeat;

  // A `(0)` repetend is a terminating decimal; let the fallback handle it so
  // it boxes identically to the plain decimal.
  if (/^0+$/.test(R)) return null;

  const f = BigInt(F.length);
  const r = BigInt(R.length);
  const WFR = BigInt(W + F + R || '0');
  const WF = BigInt(W + F || '0');
  let numerator = sign * (WFR - WF);
  let denominator = BigInt(10) ** (f + r) - BigInt(10) ** f;

  // Apply the exponent trail (scale by 10^exp).
  if (exp > BigInt(0)) numerator *= BigInt(10) ** exp;
  else if (exp < BigInt(0)) denominator *= BigInt(10) ** -exp;

  return ce._numericValue({ rational: [numerator, denominator] });
}

function canonicalNumberString(
  ce: ComputeEngine,
  s: string
): number | NumericValue {
  s = s.toLowerCase();

  // Remove trailing "n" or "d" letter (from legacy version of MathJSON spec)
  if (/[0-9][nd]$/.test(s)) s = s.slice(0, -1);

  // Remove any whitespace:
  // Tab, New Line, Vertical Tab, Form Feed, Carriage Return, Space, Non-Breaking Space
  s = s.replace(/[\u0009-\u000d\u0020\u00a0]/g, '');

  // Special case some common values to share boxed instances
  if (s === 'nan') return NaN;
  if (s === 'infinity' || s === '+infinity' || s === 'oo' || s === '+oo')
    return Number.POSITIVE_INFINITY;
  if (s === '-infinity' || s === '-oo') return Number.NEGATIVE_INFINITY;
  if (s === '0') return 0;
  if (s === '1') return 1;
  if (s === '-1') return -1;

  // Do we have repeating digits?
  if (/\([0-9]+\)/.test(s)) {
    const [_, body, repeat, trail] = s.match(/(.+)\(([0-9]+)\)(.+)?$/) ?? [];
    // A repeating decimal denotes an exact rational. Convert it exactly
    // (per the exactness contract) rather than expanding to a truncated float.
    const exact = repeatingDecimalToRational(ce, body, repeat, trail);
    if (exact !== null) return exact;
    // Fallback for degenerate/malformed forms: expand the repetend.
    // @todo we probably shouldn't be using the ce.precision since it may change later
    s =
      body +
      repeat.repeat(Math.ceil(ce.precision / repeat.length)) +
      (trail ?? '');
  }

  // Does this look like an integer?
  const n = bigint(s);
  if (n !== null) {
    if (n >= -SMALL_INTEGER && n <= SMALL_INTEGER) return Number(n);
    return ce._numericValue(n);
  }

  // A scientific form whose exponent is too large to materialize as digits
  // (integer forms make bigint() bail, see numerics/bigint.ts; decimal
  // mantissas never reach bigint() at all): it has no exact representation
  // and a BigDecimal built from it would crash on serialization ("Invalid
  // string length" through the public API). Fall back to the machine float
  // (±∞), matching the ±∞ reading of the value.
  const expMatch = s.match(/^[+-]?[0-9]+(?:\.[0-9]*)?e([0-9]+)$/);
  if (expMatch && parseInt(expMatch[1]) > 1_000_000)
    return ce._numericValue(Number(s));

  return ce._numericValue(ce.bignum(s));
}
