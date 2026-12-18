import { BoxedType } from '../../common/type/boxed-type.js';
import {
  bigBetaRegularized,
  bigGammaP,
  bigGammaQ,
  bigGammaQNegativeOrder,
  betaRegularized,
  gammaP,
  gammaQ,
  SPECIAL_FN_GUARD,
} from '../numerics/special-functions.js';
import { bignumPreferred } from '../boxed-expression/utils.js';
import { apply2, applyN, shouldNumericize } from '../boxed-expression/apply.js';
import {
  isAbsentSymbol,
  isAbsentValue,
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import {
  dataConstraintError,
  hasNonFiniteImaginaryPart,
  nonRealDataError,
  nonRealDatum,
} from './statistics-data.js';
import {
  floatIfFloatOperand,
  hasFloatOperand,
} from '../boxed-expression/float-result.js';
import { isSubtype } from '../../common/type/subtype.js';
import { exactOrder } from '../boxed-expression/compare.js';
import { nonNegativeSign, positiveSign } from '../boxed-expression/sgn.js';
import {
  infinitePoint,
  isNonPositiveIntegerLiteral,
  isRealLiteral,
} from '../boxed-expression/infinite-point.js';
import { parseType } from '../../common/type/parse.js';
import { rewriteWithBinders } from '../boxed-expression/binders.js';
import { shadowsLibraryName } from '../library-shadowing.js';
import {
  evaluateGammaBetween,
  evaluateRegularizedBetaBetween,
} from './generalized-special-forms.js';
import {
  type AccurateDiscreteCDF,
  bigRational,
  binomialQuantile,
  binomialQuantileExact,
  continuousQuantile,
  geometricCDF,
  geometricQuantile,
  geometricQuantileExact,
  hypergeometricCDFExact,
  hypergeometricQuantile,
  hypergeometricQuantileExact,
  hypergeometricSupport,
  negativeBinomialQuantile,
  negativeBinomialQuantileExact,
  poissonQuantile,
  poissonQuantileExact,
} from '../numerics/distributions.js';
import {
  betaDensity,
  binomialMass,
  chiSquareDensity,
  fRatioDensity,
  gammaDensity,
  negativeBinomialMass,
  poissonMass,
} from '../numerics/densities.js';
import type { BigNum } from '../numerics/types.js';
import { BigDecimal } from '../../big-decimal/index.js';
import { exactDecimalRational } from '../numerics/rationals.js';
import { asRational, asSmallInteger } from '../boxed-expression/numerics.js';
import {
  guardDigitsN,
  roundToWorkingPrecision,
} from './exact-operands-under-n.js';
import { isWalkableFiniteCollection } from '../collection-utils.js';
import type {
  Expression,
  SymbolDefinitions,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';

//
// Probability distributions (Phase 1).
//
// Distributions are first-class inert *values* built by constructor heads
// (`NormalDistribution`, …), Mathematica-style. The generic `PDF`/`CDF`/
// `Quantile` operators consume them and **lower to a closed form** — a plain
// expression in the remaining symbolic arguments — so display, `simplify`,
// `compile`, and plotting all work with no distribution-specific support.
// `D` and `Integrate` hold their operand, and replace each `PDF` and `CDF` of
// a continuous distribution by its closed form before they work
// (`continuousDistributionClosedForms`). See
// `docs/plans/2026-07-04-statistics-design.md`.
//
// The two regularized incomplete functions the discrete CDFs lower to
// (`GammaRegularized`, `BetaRegularized`) are exposed as first-class special
// functions here as well, following the `Erf` template in `library/statistics.ts`.
//

const DISTRIBUTION_HEADS = [
  'NormalDistribution',
  'BinomialDistribution',
  'PoissonDistribution',
  'UniformDistribution',
  'ExponentialDistribution',
  'StudentTDistribution',
  'ChiSquareDistribution',
  'FRatioDistribution',
  'GammaDistribution',
  'BetaDistribution',
  'GeometricDistribution',
  'NegativeBinomialDistribution',
  'HypergeometricDistribution',
];

/** True if `x` is one of the distribution constructor expressions. */
export function isDistributionExpression(x: Expression): boolean {
  return DISTRIBUTION_HEADS.includes(x.operator);
}

/**
 * Is a parameter of `dist` or the point `x` a float? A float operand gives a
 * float result (docs/ERROR-MODEL.md), so `PDF(NormalDistribution(0, 1), 0.5)`
 * is a float and not `0.6240 / √π`, exact on one side and float on the other.
 */
function hasFloat(dist: Expression, ...points: Expression[]): boolean {
  return hasFloatOperand([...distOps(dist), ...points]);
}

/** `r` as a float when a parameter of `dist` or `points` is a float: a
 * result that is an exact number (`0` off a support) is made a float too. */
function floatIfFloat(
  dist: Expression,
  x: Expression,
  r: Expression
): Expression {
  return floatIfFloatOperand([...distOps(dist), x], r) ?? r;
}

/** True for the distributions on the integers. */
function isDiscrete(dist: Expression): boolean {
  return (
    dist.operator === 'BinomialDistribution' ||
    dist.operator === 'PoissonDistribution' ||
    dist.operator === 'GeometricDistribution' ||
    dist.operator === 'NegativeBinomialDistribution' ||
    dist.operator === 'HypergeometricDistribution'
  );
}

/** Operands of a distribution expression (always a function). */
function distOps(dist: Expression): ReadonlyArray<Expression> {
  return isFunction(dist) ? dist.ops : [];
}

/**
 * True when `x` is a number literal at a finite point of the real line —
 * the carrier every distribution parameter declares. A `NaN`, a signed
 * infinity, `~oo` and a genuinely complex value all answer `false`.
 *
 * This is a question about the VALUE, so it never consults the machine
 * projection `x.re`: a finite bignum beyond the double range (`10^400`)
 * projects `re` to `Infinity` and is nonetheless a finite real.
 */
function isFiniteRealLiteral(x: Expression): boolean {
  return isNumber(x) && !x.isComplex && x.isFinite === true;
}

/**
 * The machine-comparable value of a number literal, or `undefined` when
 * there is none: a non-literal, a non-finite point, or a finite real whose
 * magnitude falls outside the double range — `10^400` projects `re` to
 * `Infinity`, and an exact `10^-400` projects it to `0`.
 *
 * A caller that gets `undefined` must fall through to the symbolic/exact
 * route, never treat the point as absent from the support: comparing the
 * `Infinity` projection of `10^400` against the support of
 * `UniformDistribution(0, 10^500)` answered `CDF = 1` instead of `10^-100`.
 */
function litVal(x: Expression): number | undefined {
  if (!isFiniteRealLiteral(x)) return undefined;
  const v = x.re;
  if (!Number.isFinite(v)) return undefined;
  // A nonzero magnitude that underflows the double range would compare equal
  // to the support bound `0` and lose the same way an overflow does.
  if (v === 0 && x.sgn !== 'zero') return undefined;
  return v;
}

/**
 * The order of two finite real number literals: `-1` for `x < y`, `0` for
 * `x = y`, `1` for `x > y`, and `undefined` when either operand is not such
 * a literal (a symbol, an infinity, `NaN`, a complex value).
 *
 * A support test asks this rather than comparing `litVal` doubles, because
 * a magnitude outside the double range has no double to compare: `10^400`
 * and `10^500` both project to `Infinity`, so `10^400 < 10^500` is not
 * decided by the projections. When either operand is off the double scale
 * the answer is read from the SIGN of the exact difference, which the
 * bignum arithmetic computes exactly.
 *
 * Two DISTINCT exact literals can also round to the SAME double — an exact
 * rational within an ulp of a support bound, such as `1 + 10^(-20)` against
 * `1` — so equal projections are not evidence of equality: they too fall
 * through to the exact difference. Reporting them equal put a point just
 * OUTSIDE a support at the boundary (`PDF(UniformDistribution(0, 1),
 * 1 + 10^(-20))` answered the density instead of 0).
 */
function litOrder(
  ce: ComputeEngine,
  x: Expression,
  y: Expression
): -1 | 0 | 1 | undefined {
  if (!isFiniteRealLiteral(x) || !isFiniteRealLiteral(y)) return undefined;
  const xv = litVal(x);
  const yv = litVal(y);
  if (xv !== undefined && yv !== undefined) {
    if (xv < yv) return -1;
    if (xv > yv) return 1;
    if (x.isSame(y)) return 0;
  }
  const s = ce.function('Subtract', [x, y]).evaluate().sgn;
  if (s === 'negative') return -1;
  if (s === 'positive') return 1;
  if (s === 'zero') return 0;
  return undefined;
}

/** Build an out-of-range error node for a bad literal parameter. */
function rangeError(ce: ComputeEngine, expected: string, x: Expression) {
  return ce.error(['out-of-range', expected, x.toString()]);
}

/**
 * The `incompatible-type` error a distribution constructor raises for a
 * parameter literal outside its declared carrier, in the shape the boxing
 * seam mints for an operand that fails signature validation. The location
 * names the constructor alongside the offending literal, as
 * `dataConstraintError` (`library/statistics-data.ts`) does for a datum: an
 * error read on its own has to say which head raised it.
 *
 * The five constructors keep this handler-side check for literal-specific
 * diagnostics (`out-of-range` and a constructor-qualified location). A
 * same-head result is also checked against the declared signature by
 * `applyOperatorDefinition`, which is what catches a symbol whose held value
 * violates a ranged carrier. The two checks therefore have distinct jobs:
 * the handler decides exact literal conditions before returning, and the
 * framework enforces the readable declaration on the surviving call.
 */
function carrierError(
  ce: ComputeEngine,
  name: string,
  expected: string,
  x: Expression
) {
  return ce.error(
    ['incompatible-type', expected, x.type.toString()],
    `${name}: ${x}`
  );
}

/**
 * True when `x` is a number literal that is not a finite real: `NaN`, a
 * signed infinity, the complex infinity `~oo`, or a genuinely complex value.
 * Every distribution parameter carries `real` (or a range below it), so such
 * a literal is off-carrier.
 *
 * A SYMBOL answers `false` here whatever it holds — canonicalization does not
 * read a symbol's value, so an off-carrier value reaching a parameter through
 * a symbol is not caught (the ROADMAP item "a distribution parameter held by
 * a symbol is not validated").
 *
 * Membership of the carrier is asked of the VALUE (`isFiniteRealLiteral`),
 * never of the machine projection: `NormalDistribution(0, 10^400)` has a
 * finite real standard deviation and is a valid distribution, even though
 * `10^400` has no double.
 */
function offRealCarrier(x: Expression): boolean {
  return isNumber(x) && !isFiniteRealLiteral(x);
}

/**
 * `1` for `+oo`, `-1` for `-oo`, `undefined` for anything else — including
 * `~oo`, whose imaginary part is infinite.
 *
 * The signed infinities are the only non-finite points the `PDF`/`CDF`
 * carrier `real | signed_infinity` admits, and every distribution here has
 * the same limits there: the density vanishes and the CDF reaches its
 * bounds.
 *
 * The classification is asked of `infinitePoint`, which reads the numeric
 * value, and never of the machine projection `x.re`: a FINITE bignum beyond
 * the double range (`10^400`) projects `re` to `Infinity`, and such a point
 * must reach the closed form rather than the limit.
 */
function signedInfinitySign(x: Expression): 1 | -1 | undefined {
  const p = infinitePoint(x);
  if (p === '+oo') return 1;
  if (p === '-oo') return -1;
  return undefined;
}

/**
 * The `canonical` handler of a constructor whose parameters are each a
 * positive finite real (`real<0<..>`), named `labels` in the diagnostics: a
 * literal off the real carrier is an `incompatible-type` error and a literal
 * that is not positive an `out-of-range` one, as for `PoissonDistribution`.
 */
function positiveParameters(
  name: string,
  labels: string[]
): (
  ops: ReadonlyArray<Expression>,
  options: { engine: ComputeEngine }
) => Expression | null {
  return (ops, { engine: ce }) => {
    if (ops.length !== labels.length) return null;
    return ce._fn(
      name,
      ops.map((op, i) => {
        const x = op.canonical;
        if (offRealCarrier(x)) return carrierError(ce, name, 'real', x);
        if (isFiniteRealLiteral(x) && x.isPositive !== true)
          return rangeError(ce, `${labels[i]} > 0`, x);
        return x;
      })
    );
  };
}

/**
 * A success probability `p` with `0 < p ≤ 1`, or the error for a literal
 * outside it. `[0, 1]` is the carrier, as for `BinomialDistribution`; `p = 0`
 * is a range error, since no trial then succeeds and the count of failures
 * has no distribution.
 */
function successProbability(
  ce: ComputeEngine,
  name: string,
  p: Expression
): Expression {
  if (
    offRealCarrier(p) ||
    (isFiniteRealLiteral(p) &&
      (p.isNegative === true || litOrder(ce, p, ce.One) === 1))
  )
    return carrierError(ce, name, 'real<0..1>', p);
  if (isFiniteRealLiteral(p) && p.isPositive !== true)
    return rangeError(ce, 'p > 0', p);
  return p;
}

/** The closed unit interval, the proven-domain claim for
 * `BetaRegularized`'s first operand (a literal `0.5` subtypes it; a bare
 * `real` symbol does not, and stays on the wide claim). */
const UNIT_INTERVAL = parseType('real<0..1>')!;

/**
 * Largest first operand for which `GammaRegularized(n, z)` expands to its
 * finite closed form `e^{−z}·Σ_{k<n} z^k/k!`. The sum has `n` terms, so a
 * large `n` would materialize a long expression for no benefit — above the
 * cap the numeric kernel answers instead (on the `z ≥ 0` half it covers).
 */
const MAX_GAMMA_Q_SERIES_ORDER = 20;

/** The same cap under `.N()` for z < 0, where the sum is evaluated at once
 * and the numeric kernel (which needs z ≥ 0) cannot answer. */
const MAX_GAMMA_Q_SERIES_ORDER_NUMERIC = 200;

/** Whether `x` is provably a positive, finite value. */
function isProvablyPositiveFinite(x: Expression): boolean {
  return x.isPositive === true && x.isFinite === true;
}

/**
 * Whether `x` is PROVABLY finite. An unproven operand answers `false`: a
 * symbol whose type admits an infinity (`real | signed_infinity`, or the
 * `complex | infinity` carrier the Γ-family slots declare) reports
 * `isFinite === undefined`, and folding on that would be irreversible.
 */
function isProvablyFinite(x: Expression): boolean {
  return x.isFinite === true;
}

/**
 * Is Γ(a) positive at a NEGATIVE NON-INTEGER real literal `a`? Γ alternates
 * sign between consecutive poles: it is negative on (−1, 0), positive on
 * (−2, −1), negative on (−3, −2), … — positive exactly when ⌊−a⌋ is odd.
 * Read from the sign rule, not from the machine `gamma(a)`, which underflows
 * to 0 past a ≈ −171 and would then report the wrong sign.
 */
function gammaIsPositiveAt(a: Expression): boolean {
  const big = a.bignumRe;
  const k =
    big !== undefined ? big.neg().floor().toNumber() : Math.floor(-a.re);
  return k % 2 === 1;
}

/**
 * The value of `GammaRegularized(a, z) = Γ(a, z)/Γ(a)` when at least one
 * operand is an infinite point, or `undefined` when both are finite. Exact,
 * so given on `evaluate()` and `.N()` alike. Each limit was verified against
 * an independent high-precision computation at 10², 10⁴ and 10⁶:
 *
 * - `Q(a, +∞) = 0` for every PROVABLY finite `a`: the `e^{−t}` tail of
 *   `Γ(a, z)` vanishes while `Γ(a)` stays put (`Q(2, 10⁶) = 10^(−434289)`),
 *   and where `Γ(a)` is a pole `Q` is identically 0 anyway. An `a` whose
 *   finiteness is NOT proven — a symbol whose type admits an infinity — stays
 *   symbolic, because the value at an infinite `a` is different
 *   (`NaN`) and
 *   the fold could not be taken back.
 * - `Q(+∞, z) = 1` for every provably finite `z`, negative `z` included
 *   (`Q(10⁶, −5) = 1`): the mass of `Γ(a, ·)` moves out past any fixed `z`.
 *   An unproven `z` stays symbolic, as above.
 * - `Q(n, −∞) = (−1)^{n−1}·∞` for a positive INTEGER `n`. The closed form
 *   `Q(n, z) = e^{−z}·Σ_{k<n} z^k/k!` has leading term `z^{n−1}/(n−1)!`, so
 *   at `z → −∞` the sum takes the sign `(−1)^{n−1}` while `e^{−z}` grows
 *   without bound. Measured at `z = −10²`, `−10⁴` and `−10⁶`: `n = 1` gives
 *   `+2.7·10^43`, `+8.8·10^4342`, `+3.0·10^434294`; `n = 2` gives
 *   `−2.7·10^45`, `−8.8·10^4346`, `−3.0·10^434300`; `n = 3` gives
 *   `+1.3·10^47`, `+4.4·10^4350`, `+1.5·10^434306`; `n = 4` gives
 *   `−4.3·10^48`, `−1.5·10^4354`, `−5.1·10^434311`.
 * - `Q(a, −∞) = 0` for a NON-POSITIVE integer `a`, where `1/Γ(a)` vanishes:
 *   the finite branch gives `Q(a, z) = 0` at every nonzero `z` there, so the
 *   limit is `0` too.
 * - `Q(a, −∞) = ~oo` for a real literal `a` that is provably not an
 *   integer: the value is complex on the negative half-line
 *   (`Q(0.5, −1) = 1 − 1.65i`) and its modulus grows without bound, so the
 *   limit is the complex infinity. Measured with mpmath: Q(½, −100) =
 *   −1.5·10⁴²·i, Q(−½, −100) = 1 − 7.7·10³⁹·i, Q(3/2, −1000) =
 *   +7.0·10⁴³⁵·i, Q(5/2, −1000) = −4.7·10⁴³⁸·i. An `a` that is not a
 *   literal stays SYMBOLIC — a symbol declared `integer` may hold a positive
 *   integer, whose value is `±∞` by the rows above, and `~oo` could not be
 *   taken back.
 * - `Q(−∞, z)`: `NaN`. `Q` is identically 0 at every negative integer `a`
 *   (a pole of `Γ(a)`) and diverges to `−∞` between consecutive poles
 *   (`Q(−10⁶−¼, 2) = −7·10^5264672`), so there is no limit.
 * - `~oo` in either slot, or two infinite operands: `NaN`.
 *
 * `Q(a, −∞)` for a
 * non-integer `a` is `~oo`, not `NaN`: there the value is complex
 * with an unbounded modulus, not a form with no value.
 */
function gammaRegularizedValueAtInfinity(
  a: Expression,
  z: Expression,
  ce: ComputeEngine
): Expression | undefined {
  const pa = infinitePoint(a);
  const pz = infinitePoint(z);
  if (pa === undefined && pz === undefined) return undefined;
  if (pa !== undefined && pz !== undefined) return ce.NaN;
  if (pz === '+oo') return isProvablyFinite(a) ? ce.Zero : undefined;
  if (pz === '-oo') {
    // Only a LITERAL `a` is classified. A symbol — declared `integer`, or
    // fresh — may later hold a positive integer, whose value here is `±∞`
    // rather than the `~oo` a blanket answer would freeze in, so it stays
    // symbolic.
    if (!isRealLiteral(a)) return undefined;
    if (a.isInteger === true && a.isPositive === true)
      return a.isOdd === true ? ce.PositiveInfinity : ce.NegativeInfinity;
    // `Q(a, z) = 0` at every non-positive integer `a` and every nonzero
    // finite `z` (`1/Γ(a)` vanishes at a pole of `Γ`), so the limit as
    // `z → −∞` is `0` as well.
    if (isNonPositiveIntegerLiteral(a)) return ce.Zero;
    // A `NaN` literal gives `NaN`, matching the `NaN` policy the framework
    // applies on the other routes.
    if (a.isNaN === true) return ce.NaN;
    // A real literal that is provably not an integer: `Q` is complex on the
    // negative half-line (`Q(0.5, −1) = 1 − 1.65i`) and its modulus grows
    // without bound: the complex infinity.
    if (a.isInteger === false) return ce.ComplexInfinity;
    return undefined;
  }
  if (pz !== undefined) return ce.NaN;
  if (pa === '+oo') return isProvablyFinite(z) ? ce.One : undefined;
  return ce.NaN;
}

/**
 * `GammaRegularized(n, z) = e^{−z}·Σ_{k<n} z^k/k!` for a positive integer
 * `n`. Repeated integration by parts of `∫_z^∞ t^{n−1}e^{−t} dt` gives this
 * finite sum, so it is an exact closed form and it holds on the whole real
 * line — for `z < 0` too, where the numeric kernel (which needs `z ≥ 0`) has
 * nothing to say. Checked against the kernel at `(2, 3)`, `(3, 2.5)` and
 * against a high-precision incomplete-gamma at `(2, −1) = 0`,
 * `(3, −1) = 1.359…`, `(4, −2) = −2.463…`, `(5, −10) = 6409701.5…`.
 */
function gammaRegularizedSeries(
  n: number,
  z: Expression,
  ce: ComputeEngine,
  numericApproximation: boolean | undefined
): Expression {
  const terms: Expression[] = [ce.One];
  let factorial = 1n;
  for (let k = 1; k < n; k++) {
    factorial *= BigInt(k);
    terms.push(
      ce.function('Divide', [
        ce.function('Power', [z, ce.number(k)]),
        ce.number(factorial),
      ])
    );
  }
  const r = ce.function('Multiply', [
    ce.function('Exp', [ce.function('Negate', [z])]),
    ce.function('Add', terms),
  ]);
  if (!numericApproximation) return r.evaluate();
  if (!bignumPreferred(ce)) return r.N();
  // Exp(−z) and the sum are each rounded at the working precision, and the
  // sum has terms of both signs for a negative z: evaluate with guard digits
  // and round once.
  const working = ce.precision;
  const value = ce._withTransientPrecision(working + SPECIAL_FN_GUARD, () =>
    r.N()
  );
  return roundToWorkingPrecision(value, working) ?? value;
}

/**
 * The value of `BetaRegularized(x, a, b) = I_x(a, b)` when at least one
 * operand is an infinite point, or `undefined` where nothing is established.
 * Exact, so given on `evaluate()` and `.N()` alike; verified against an
 * independent high-precision computation.
 *
 * The head answers on the region the incomplete beta integral converges on —
 * `x ∈ [0, 1]`, `a > 0`, `b > 0` — and at a finite real `x` outside [0, 1]
 * where the value is a finite sum (`betaRegularizedOutside`). Only the `+∞`
 * limits of `a` and `b` get a value here:
 *
 * - `I_x(a, +∞) = 1` for `0 < x ≤ 1` (`I_{0.001}(2, 10⁶) = 1`) and `0` at
 *   `x = 0`: the mass of the Beta(a, b) law concentrates at 0.
 * - `I_x(+∞, b) = 0` for `0 ≤ x < 1` (`I_{0.9}(10⁶, 3) = 10⁻⁴⁵⁷⁴⁸`) and `1`
 *   at `x = 1`: it concentrates at 1.
 * - Both `+∞`: `NaN` for a real literal `x` in the OPEN interval `(0, 1)`.
 *   The limit follows the ratio `a/(b+a)` rather than either operand —
 *   `I_{0.3}(R, R) → 0` while `I_{0.5}(R, R) = 0.5` for every R — so there is
 *   no single value. The two ENDPOINTS survive: `I_0(a, b) = 0` and
 *   `I_1(a, b) = 1` hold for every positive `a` and `b`, so they hold in the
 *   limit as well. Anywhere else — a symbolic `x`, a complex `x`, a real `x`
 *   outside `[0, 1]` — nothing is established and the answer stays symbolic.
 * - Every other infinite point (an infinite `x`; `−∞` or `~oo` in `a` or
 *   `b`; an unproven finite partner) is outside that
 *   region and stays SYMBOLIC, as the corresponding finite points do. A
 *   capability gap must not be reported as an indeterminate value: for
 *   integer `a` and `b`, `I_x(a, b)` is a polynomial in `x` with a perfectly
 *   good real limit at `±∞` (`I_x(2, 3) = 3x⁴ − 8x³ + 6x² → +∞`), which
 *   `NaN` would misreport.
 */
function betaRegularizedValueAtInfinity(
  x: Expression,
  a: Expression,
  b: Expression,
  ce: ComputeEngine
): Expression | undefined {
  const px = infinitePoint(x);
  const pa = infinitePoint(a);
  const pb = infinitePoint(b);
  if (px === undefined && pa === undefined && pb === undefined)
    return undefined;
  if (px !== undefined) return undefined;
  if (pa !== undefined && pb !== undefined) {
    if (pa !== '+oo' || pb !== '+oo') return undefined;
    // The endpoints of the unit interval keep their values where the
    // interior has none: `I_0(a, b) = 0` and `I_1(a, b) = 1` for every
    // positive `a` and `b`, so also in the limit.
    if (!isRealLiteral(x)) return undefined;
    if (x.isSame(0)) return ce.Zero;
    if (x.isSame(1)) return ce.One;
    // `NaN` is claimed ONLY in the open interval, the region where the
    // indeterminacy is established. A point outside `[0, 1]`, a complex `x`
    // and a symbolic `x` are all places the head has nothing to say at a
    // FINITE `a` and `b` either, so they stay symbolic: a capability gap
    // must not be reported as an indeterminate value.
    if (x.isPositive === true && x.isLess(1) === true) return ce.NaN;
    return undefined;
  }
  if (pa !== '+oo' && pb !== '+oo') return undefined;
  if (
    !isRealLiteral(x) ||
    x.isNonNegative !== true ||
    x.isLessEqual(1) !== true
  )
    return undefined;
  if (!isProvablyPositiveFinite(pa === '+oo' ? b : a)) return undefined;
  if (pa === '+oo') return x.isSame(1) ? ce.One : ce.Zero;
  return x.isSame(0) ? ce.Zero : ce.One;
}

/**
 * The largest a + b for which `BetaRegularized(x, a, b)` at positive integers
 * a and b is returned as an exact value; the sum has a + b − 1 terms whose
 * binomial coefficients and powers of the numerator and denominator of x
 * reach about (a + b) digits each.
 */
const BETA_REGULARIZED_EXACT_LIMIT = 64;

/**
 * I_x(a, b) = Σ_{j=a}^{a+b−1} C(a+b−1, j) xʲ (1 − x)^(a+b−1−j) (DLMF §8.17(ii))
 * for positive integers a and b with a + b ≤ `BETA_REGULARIZED_EXACT_LIMIT`:
 * an exact rational at an exact rational x in [0, 1], and, whatever x is, xᵃ at b = 1
 * and 1 − (1 − x)ᵇ at a = 1.
 */
function betaRegularizedClosedForm(
  ce: ComputeEngine,
  x: Expression,
  a: Expression,
  b: Expression
): Expression | undefined {
  const na = asSmallInteger(a);
  const nb = asSmallInteger(b);
  if (na === null || nb === null || na < 1 || nb < 1) return undefined;
  if (na + nb > BETA_REGULARIZED_EXACT_LIMIT) return undefined;
  if (isNumber(a) && !a.isExact) return undefined;
  if (isNumber(b) && !b.isExact) return undefined;
  const rx = asRational(x);
  if (rx !== undefined && isNumber(x) && x.isExact) {
    const p = BigInt(rx[0]);
    const q = BigInt(rx[1]);
    // Outside [0, 1] the numeric kernels give NaN, so the call stays as is.
    if (p < 0n || p > q) return undefined;
    const n = na + nb - 1;
    // Σ C(n, j) pʲ (q − p)^(n−j) / qⁿ
    let binomial = 1n;
    let numerator = 0n;
    for (let j = 0; j <= n; j++) {
      if (j >= na)
        numerator += binomial * p ** BigInt(j) * (q - p) ** BigInt(n - j);
      binomial = (binomial * BigInt(n - j)) / BigInt(j + 1);
    }
    return ce.number([numerator, q ** BigInt(n)]);
  }
  if (isNumber(x)) return undefined;
  if (nb === 1) return ce.function('Power', [x, ce.number(na)]);
  if (na === 1)
    return ce.One.sub(
      ce.function('Power', [
        ce.function('Subtract', [ce.One, x]),
        ce.number(nb),
      ])
    );
  return undefined;
}

export const DISTRIBUTIONS_LIBRARY: SymbolDefinitions[] = [
  {
    //
    // Regularized incomplete gamma / beta, following the `Erf` template:
    // exact special values fold in `evaluate()`; an inexact (float) argument
    // numericizes even under plain `evaluate()` (policy D2); `.N()` always
    // numericizes, dispatching machine vs. bignum via `shouldNumericize`.
    // Complex arguments stay symbolic (no complex kernel).
    //
    GammaRegularized: {
      description:
        'Regularized upper incomplete gamma function Q(a, z) = Γ(a, z)/Γ(a); with three arguments, Q(a, z0) − Q(a, z1)',
      examples: ['GammaRegularized(2, 1)', 'GammaRegularized(2, 1.0)'],
      parameters: [
        {
          description:
            'The parameter a; for a > 0 and z ≥ 0 the value is in [0, 1].',
          sample: '2',
        },
        {
          description:
            'The lower limit z of the integral; with three arguments, the first limit z0.',
          sample: '1',
        },
        {
          description:
            'The second limit z1: the result is Q(a, z0) − Q(a, z1).',
          sample: '3',
        },
      ],
      complexity: 7500,
      // Both slots take the Γ-family carrier: every finite complex point has
      // a value or a documented capability gap, and every infinity is in the
      // carrier with the values `gammaRegularizedValueAtInfinity` gives, so a
      // point with no limit answers `NaN` rather than a boxing error. `NaN`
      // propagates — stated explicitly because the carrier is not a subtype
      // of `complex`, so the policy derived from the signature alone would be
      // `reject`.
      signature:
        '(broadcastable<complex | infinity>, broadcastable<complex | infinity>, broadcastable<complex | infinity>?) -> number',
      nanBehavior: 'propagate',
      // A finite real ONLY on the proven domain a > 0, z ≥ 0 (there
      // Q(a, z) ∈ [0, 1]); outside it the value can be negative
      // (`Q(-0.5, 2) = -0.0085`) or complex (`Q(0.5, -1) = 1 - 1.65i`), so
      // the unconditional `real` this definition used to claim was unsound.
      // Both gates NARROW on `true`, so the descriptor sign channel errs on
      // the wide side: an unproven sign claims `number`.
      type: ([a, z, z1], context) => {
        // A provably-NaN operand DECLINES: a handler answer is never widened,
        // so answering `number` here would suppress any sharper claim the
        // framework can derive.
        if (
          (a && isSubtype(a.type, 'nan')) ||
          (z && isSubtype(z.type, 'nan')) ||
          (z1 && isSubtype(z1.type, 'nan'))
        )
          return undefined;
        // Q(a, z0) − Q(a, z1) is real where both terms are.
        const real = (x: typeof z) =>
          x !== undefined &&
          x.facts.finite === true &&
          isSubtype(x.type, 'real') &&
          nonNegativeSign(x.facts.sgn) === true;
        if (
          a !== undefined &&
          a.facts.finite === true &&
          isSubtype(a.type, 'real') &&
          positiveSign(a.facts.sgn) === true &&
          real(z) &&
          (z1 === undefined || real(z1))
        )
          return BoxedType.forResult('real', context.engine._typeResolver);
        return BoxedType.forResult('number', context.engine._typeResolver);
      },
      evaluate: guardDigitsN((ops, options) => {
        // Q(a, z0, z1) = Q(a, z0) − Q(a, z1).
        if (ops.length === 3) return evaluateGammaBetween(options, ops, true);
        const [a, z] = ops;
        const { numericApproximation, engine: ce } = options;
        if (!a || !z) return undefined;
        // The infinite points are exact, so they are answered on both routes
        // and BEFORE any kernel sees an `Infinity` argument.
        const infinite = gammaRegularizedValueAtInfinity(a, z, ce);
        if (infinite !== undefined) return infinite;

        // Q(1, z) = e^{−z} for any z, a symbolic one included.
        if (isNumber(a) && a.isSame(1)) {
          const r = ce.function('Exp', [ce.function('Negate', [z])]);
          return numericApproximation ? r.N() : r.evaluate();
        }

        // Q(a, 0) = Γ(a)/Γ(a) = 1 — but only where BOTH are finite, that is
        // a > 0. At a non-positive integer a both are poles, an ∞/∞ with no
        // value: `NaN`. At a negative non-integer a the value diverges
        // (Q(−0.5, 10⁻⁶) = −563, growing like sign(Γ(a))·z^a), and the whole
        // a < 0 region is a capability gap here, so it stays symbolic rather
        // than answer at this one point only.
        if (isNumber(z) && z.isSame(0)) {
          if (isProvablyPositiveFinite(a)) return ce.One;
          if (isNonPositiveIntegerLiteral(a)) return ce.NaN;
          // At a negative non-integer a the integral ∫₀^∞ t^{a−1}e^{−t} dt
          // diverges at 0 towards +∞ (a positive integrand), and Γ(a) is a
          // finite number of either sign, so Q(a, 0) is sign(Γ(a))·∞ — an
          // exact point, answered on both routes like the other infinities.
          if (isRealLiteral(a) && a.isNegative === true && a.isInteger !== true)
            return gammaIsPositiveAt(a)
              ? ce.PositiveInfinity
              : ce.NegativeInfinity;
          return undefined;
        }

        // 1/Γ(a) = 0 at every non-positive integer a, so Q(a, z) vanishes
        // there for every z ≠ 0 (checked: Q(−1, 2) = Q(0, 2) = Q(−2, 5) = 0).
        if (isNonPositiveIntegerLiteral(a)) return ce.Zero;

        // Q(n, z) for a positive integer n and a real z: the exact finite
        // closed form, which also covers the z < 0 half the kernel cannot.
        if (
          isRealLiteral(a) &&
          a.isInteger === true &&
          a.isPositive === true &&
          isRealLiteral(z) &&
          a.isLessEqual(
            // Under `.N()` the sum is evaluated, not kept as an expression,
            // so a larger order is affordable. The numeric kernel has no
            // answer for z < 0 (CE-197.2).
            numericApproximation && z.isNegative === true
              ? MAX_GAMMA_Q_SERIES_ORDER_NUMERIC
              : MAX_GAMMA_Q_SERIES_ORDER
          ) === true
        )
          return gammaRegularizedSeries(
            Number(a.re),
            z,
            ce,
            numericApproximation
          );

        // Q(1/2, z) = erfc(√z) (DLMF 8.4.6 over Γ(1/2) = √π) at a real z, as
        // `Gamma(1/2, z)` gives `√π·erfc(√z)`. For z < 0 both sides take the
        // principal branch, and the closed form also gives the numeric value,
        // which the real kernels below do not have; for z > 0 they give it.
        if (
          isRealLiteral(a) &&
          a.isSame(ce.Half) &&
          isRealLiteral(z) &&
          !shadowsLibraryName(ce, 'Erfc') &&
          !shadowsLibraryName(ce, 'Sqrt')
        ) {
          const closed = () => ce.function('Erfc', [ce.function('Sqrt', [z])]);
          if (!shouldNumericize(numericApproximation, a, z))
            return closed().evaluate();
          if (z.isNegative === true) {
            const value = closed().N();
            return isNumber(value) && value.isFinite === true
              ? value
              : undefined;
          }
        }

        if (!isNumber(a) || !isNumber(z)) return undefined;
        if (a.isComplex || z.isComplex) return undefined; // complex → symbolic

        // A negative non-integer a with z > 0: Q(a, z) = Γ(a, z)/Γ(a), both
        // finite — Γ(a) off its poles, and the upper incomplete gamma
        // converges for every z > 0 whatever the order. The machine kernel is
        // `gammaQ`, the same one the compiled code calls; the bignum kernel is
        // `bigGammaQNegativeOrder`. Both were checked against mpmath and a
        // direct quadrature of ∫_z^∞ t^{a−1}e^{−t} dt. When |Q| is outside
        // the normal double range, the machine kernel answers the IEEE result
        // (±Infinity, a signed 0 or a subnormal value; the compiled code
        // returns it as is), or NaN where it cannot tell. Q is never 0 or
        // infinite at such a point, so such a value is not representable at
        // machine precision, and the call stays symbolic there rather than
        // report an infinity, a 0 or a NaN at an interior point.
        if (
          a.isNegative === true &&
          a.isInteger !== true &&
          z.isPositive === true
        ) {
          if (!shouldNumericize(numericApproximation, a, z)) return undefined;
          const q = apply2(
            a,
            z,
            (a, z) => gammaQ(a, z),
            (a, z, prec) => bigGammaQNegativeOrder(ce, a, z, prec)
          );
          if (
            q !== undefined &&
            isNumber(q) &&
            q.bignumRe === undefined &&
            // 2.2250738585072014e-308: the smallest normal double
            !(
              Number.isFinite(q.re) && Math.abs(q.re) >= 2.2250738585072014e-308
            )
          )
            return undefined;
          return q;
        }

        // The regularized kernels are the series/continued-fraction pair for
        // a > 0, z > 0. A negative z is outside them: the value is complex
        // (`Q(1.5, −1) = 1 + 1.42i`) and there is no complex kernel, so it
        // stays SYMBOLIC; answering the kernel's `NaN` would report a defined
        // value as indeterminate.
        if (a.isPositive !== true || z.isPositive !== true) return undefined;
        if (!shouldNumericize(numericApproximation, a, z)) return undefined;
        return apply2(
          a,
          z,
          (a, z) => gammaQ(a, z),
          (a, z, prec) => bigGammaQ(ce, a, z, prec)
        );
      }),
    },

    BetaRegularized: {
      description:
        'Regularized incomplete beta function I_x(a, b); with four arguments, I_z1(a, b) − I_z0(a, b)',
      examples: ['BetaRegularized(1/2, 2, 3)', 'BetaRegularized(0.3, 2, 3)'],
      // By position: the four-argument form puts the two points first, so
      // a position means another argument there.
      parameters: [
        {
          description:
            'The point x, in [0, 1] for a value in [0, 1]; with four arguments, the lower point z0.',
          sample: '1/2',
        },
        {
          description:
            'The parameter a, positive; with four arguments, the upper point z1.',
          sample: '2',
        },
        {
          description:
            'The parameter b, positive; with four arguments, the parameter a.',
          sample: '3',
        },
        {
          description:
            'With four arguments, the parameter b: the result is I_z1(a, b) − I_z0(a, b).',
          sample: '3',
        },
      ],
      complexity: 7500,
      // The three slots take the Γ-family carrier, as `GammaRegularized`
      // does; `betaRegularizedValueAtInfinity` says which infinite points
      // have a value here. `NaN` propagates (explicit: the carrier is not a
      // subtype of `complex`).
      signature:
        '(broadcastable<complex | infinity>, broadcastable<complex | infinity>, broadcastable<complex | infinity>, broadcastable<complex | infinity>?) -> number',
      nanBehavior: 'propagate',
      // A finite real ONLY on the proven domain x ∈ [0, 1], a > 0, b > 0
      // (there I_x(a, b) ∈ [0, 1]); the unconditional `real` this
      // definition used to claim was unsound outside it. As for
      // `GammaRegularized` above, every gate narrows on `true`, so an
      // unproven fact claims the wide `number`.
      type: (ops, context) => {
        // The four-operand form `BetaRegularized(z0, z1, a, b)` has two
        // endpoints in front of the parameters.
        const [x, a, b] = ops.length === 4 ? [ops[0], ops[2], ops[3]] : ops;
        const x1 = ops.length === 4 ? ops[1] : undefined;
        // A provably-NaN operand declines, as `GammaRegularized` does.
        if (
          (x && isSubtype(x.type, 'nan')) ||
          (x1 && isSubtype(x1.type, 'nan')) ||
          (a && isSubtype(a.type, 'nan')) ||
          (b && isSubtype(b.type, 'nan'))
        )
          return undefined;
        if (
          x !== undefined &&
          a !== undefined &&
          b !== undefined &&
          isSubtype(x.type, UNIT_INTERVAL) &&
          (x1 === undefined || isSubtype(x1.type, UNIT_INTERVAL)) &&
          a.facts.finite === true &&
          b.facts.finite === true &&
          isSubtype(a.type, 'real') &&
          isSubtype(b.type, 'real') &&
          positiveSign(a.facts.sgn) === true &&
          positiveSign(b.facts.sgn) === true
        )
          return BoxedType.forResult('real', context.engine._typeResolver);
        return BoxedType.forResult('number', context.engine._typeResolver);
      },
      evaluate: guardDigitsN((ops, options) => {
        // I_z1(a, b) − I_z0(a, b).
        if (ops.length === 4)
          return evaluateRegularizedBetaBetween(options, ops);
        const [x, a, b] = ops;
        const { numericApproximation, engine: ce } = options;
        if (!x || !a || !b) return undefined;
        // The infinite points are exact, so they are answered on both routes
        // and BEFORE any kernel sees an `Infinity` argument.
        const infinite = betaRegularizedValueAtInfinity(x, a, b, ce);
        if (infinite !== undefined) return infinite;
        // I_0(a, b) = 0 and I_1(a, b) = 1 hold only where B(a, b) is finite
        // and the incomplete integral converges at the endpoint, that is
        // a > 0 and b > 0. Below zero the integral diverges at the endpoint
        // and the endpoint values are not 0 and 1 (I_1(−1, 3) is NaN,
        // I_1(2, −1) is NaN), so an unproven parameter stays symbolic
        // instead of folding.
        if (isProvablyPositiveFinite(a) && isProvablyPositiveFinite(b)) {
          if (isNumber(x) && x.isSame(0)) return ce.Zero;
          if (isNumber(x) && x.isSame(1)) return ce.One;
        }
        if (!numericApproximation) {
          const closed = betaRegularizedClosedForm(ce, x, a, b);
          if (closed !== undefined) return closed;
        }
        if (!isNumber(x) || !isNumber(a) || !isNumber(b)) return undefined;
        if (x.isComplex || a.isComplex || b.isComplex) return undefined;
        if (!shouldNumericize(numericApproximation, x, a, b)) return undefined;
        return applyN(
          [x, a, b],
          (x, a, b) => betaRegularized(x, a, b),
          (x, a, b) => bigBetaRegularized(ce, x, a, b, ce.precision)
        );
      }),
    },
  },

  {
    //
    // Distribution constructors: canonical but inert (no `evaluate`). They
    // validate arity, *literal* off-carrier parameters and *literal*
    // out-of-range parameters; symbolic parameters pass through untouched.
    //
    // Each parameter carries its mathematical domain (the finite reals, or a
    // range below them), so `NaN`, an infinity and a complex value are
    // contract violations rather than values to carry: `nanBehavior` is
    // `reject` in every slot — spelled out, though it is also the policy
    // derived from a carrier below `complex` with a non-numeric result. See
    // `carrierError` above for why literal diagnostics remain in the handler.
    // The boxing seam enforces the same carriers for non-literal evidence.
    // Literal range checks stay here for their specific `out-of-range`
    // diagnostics (and `a < b` is a cross-parameter condition no carrier can
    // express). Recorded in
    // `docs/plans/2026-08-30-error-model-implementation.md`, Phase F, the
    // distributions record.
    //
    NormalDistribution: {
      description:
        'Normal (Gaussian) distribution with mean μ and standard deviation σ.',
      examples: [
        'PDF(NormalDistribution(0, 1), 0)  // 1/sqrt(2 pi)',
        'CDF(NormalDistribution(0, 1), 1.96)  // 0.975',
      ],
      signature:
        '(mu: real, sigma: real<0<..>) -> expression<NormalDistribution>',
      parameters: {
        mu: {
          description: 'The mean, the center of the bell curve.',
          sample: '0',
        },
        sigma: {
          description: 'The standard deviation, greater than 0.',
          sample: '1',
        },
      },
      nanBehavior: 'reject',
      canonical: (ops, { engine: ce }) => {
        if (ops.length !== 2) return null;
        let mu = ops[0].canonical;
        let sigma = ops[1].canonical;
        if (offRealCarrier(mu))
          mu = carrierError(ce, 'NormalDistribution', 'real', mu);
        if (offRealCarrier(sigma))
          sigma = carrierError(ce, 'NormalDistribution', 'real', sigma);
        else {
          // `real<0..>` would admit σ = 0, a degenerate distribution with no
          // density, so the positivity check stays a range check. It is asked
          // of the literal's SIGN, not of its double, so a bignum beyond the
          // double range is still checked.
          if (isFiniteRealLiteral(sigma) && sigma.isPositive !== true)
            sigma = rangeError(ce, 'σ > 0', sigma);
        }
        return ce._fn('NormalDistribution', [mu, sigma]);
      },
    },

    BinomialDistribution: {
      description:
        'Binomial distribution: number of successes in n independent trials, ' +
        'each with success probability p.',
      examples: [
        'PDF(BinomialDistribution(10, 1/2), 5)',
        'Mean(BinomialDistribution(10, 0.3))',
      ],
      signature:
        '(n: integer<0..>, p: real<0..1>) -> expression<BinomialDistribution>',
      parameters: {
        n: { description: 'The number of trials.', sample: '10' },
        p: {
          description: 'The probability of success of each trial.',
          sample: '1/2',
        },
      },
      nanBehavior: 'reject',
      canonical: (ops, { engine: ce }) => {
        if (ops.length !== 2) return null;
        let n = ops[0].canonical;
        let p = ops[1].canonical;
        // A non-integer literal (`NaN`, `+oo` and `i` included) is off the
        // `integer` carrier; only the non-negativity is a range check. It is
        // asked of the literal's SIGN, never of its double, so a bignum
        // beyond the double range is still checked.
        if (isNumber(n) && n.isInteger !== true)
          n = carrierError(ce, 'BinomialDistribution', 'integer', n);
        else if (isNumber(n) && n.isNegative === true)
          n = rangeError(ce, 'n ∈ ℤ≥0', n);
        // The whole probability condition IS the carrier `real<0..1>`, so a
        // literal outside [0, 1] is a type violation, not a range one — the
        // `Rationalize` tolerance precedent (`library/arithmetic.ts`). The
        // upper bound goes through `litOrder`, which compares the exact
        // values: `isGreater` reads the double projections, where an exact
        // rational within an ulp of `1` compares equal to it.
        if (
          offRealCarrier(p) ||
          (isFiniteRealLiteral(p) &&
            (p.isNegative === true || litOrder(ce, p, ce.One) === 1))
        )
          p = carrierError(ce, 'BinomialDistribution', 'real<0..1>', p);
        return ce._fn('BinomialDistribution', [n, p]);
      },
    },

    PoissonDistribution: {
      description: 'Poisson distribution with rate parameter λ.',
      examples: [
        'PDF(PoissonDistribution(2), 3)  // 4/(3e^2)',
        'Variance(PoissonDistribution(3))  // 3',
      ],
      signature: '(real<0<..>) -> expression<PoissonDistribution>',
      parameters: [
        {
          description: 'The rate λ, the mean number of events, greater than 0.',
          sample: '3',
        },
      ],
      nanBehavior: 'reject',
      canonical: (ops, { engine: ce }) => {
        if (ops.length !== 1) return null;
        let lambda = ops[0].canonical;
        if (offRealCarrier(lambda))
          lambda = carrierError(ce, 'PoissonDistribution', 'real', lambda);
        else if (isFiniteRealLiteral(lambda) && lambda.isPositive !== true)
          lambda = rangeError(ce, 'λ > 0', lambda);
        return ce._fn('PoissonDistribution', [lambda]);
      },
    },

    UniformDistribution: {
      description:
        'Continuous uniform distribution on the interval [a, b]. `UniformDistribution([a, b])` is the same, and `UniformDistribution()` is on [0, 1].',
      examples: [
        'PDF(UniformDistribution(0, 4), 1)  // 1/4',
        'Mean(UniformDistribution(2, 6))  // 4',
      ],
      signature:
        '(lower: real, upper: real) -> expression<UniformDistribution>',
      parameters: {
        lower: { description: 'The lower end a of the interval.', sample: '0' },
        upper: {
          description: 'The upper end b of the interval, greater than `lower`.',
          sample: '4',
        },
      },
      nanBehavior: 'reject',
      canonical: (ops, { engine: ce }) => {
        // Wolfram's forms: `UniformDistribution()` is on [0, 1] and
        // `UniformDistribution([a, b])` is `UniformDistribution(a, b)`.
        if (ops.length === 0) ops = [ce.Zero, ce.One];
        else if (
          ops.length === 1 &&
          isFunction(ops[0]) &&
          ops[0].operator === 'List' &&
          ops[0].nops === 2
        )
          ops = ops[0].ops;
        if (ops.length !== 2) return null;
        let a = ops[0].canonical;
        let b = ops[1].canonical;
        if (offRealCarrier(a))
          a = carrierError(ce, 'UniformDistribution', 'real', a);
        if (offRealCarrier(b))
          b = carrierError(ce, 'UniformDistribution', 'real', b);
        else {
          // The order comes from `litOrder`, which compares the exact values.
          // `isLess` reads the double projections, and two bignums beyond the
          // double range both project to `Infinity`, so `10^400 < 10^500` was
          // not decided there and the valid pair was refused as `a >= b`. An
          // UNDECIDED order (a symbolic bound) is admitted, as before.
          const ord = litOrder(ce, a, b);
          if (ord !== undefined && ord !== -1) b = rangeError(ce, 'a < b', b);
        }
        return ce._fn('UniformDistribution', [a, b]);
      },
    },

    ExponentialDistribution: {
      description: 'Exponential distribution with rate parameter λ.',
      examples: [
        'CDF(ExponentialDistribution(2), 1)',
        'Variance(ExponentialDistribution(2))',
      ],
      signature: '(real<0<..>) -> expression<ExponentialDistribution>',
      parameters: [
        {
          description:
            'The rate λ, positive: the mean of the distribution is 1/λ.',
          sample: '2',
        },
      ],
      nanBehavior: 'reject',
      canonical: (ops, { engine: ce }) => {
        if (ops.length !== 1) return null;
        let lambda = ops[0].canonical;
        if (offRealCarrier(lambda))
          lambda = carrierError(ce, 'ExponentialDistribution', 'real', lambda);
        else if (isFiniteRealLiteral(lambda) && lambda.isPositive !== true)
          lambda = rangeError(ce, 'λ > 0', lambda);
        return ce._fn('ExponentialDistribution', [lambda]);
      },
    },

    StudentTDistribution: {
      description:
        "Student's t distribution with ν degrees of freedom (ν > 0, not necessarily an integer).",
      examples: [
        'PDF(StudentTDistribution(1), 0)  // 1/pi',
        'Variance(StudentTDistribution(5))  // 5/3',
      ],
      signature: '(real<0<..>) -> expression<StudentTDistribution>',
      parameters: [
        {
          description:
            'The degrees of freedom ν, greater than 0 and not necessarily an integer.',
          sample: '5',
        },
      ],
      nanBehavior: 'reject',
      canonical: positiveParameters('StudentTDistribution', ['ν']),
    },

    ChiSquareDistribution: {
      description:
        'Chi-square distribution with k degrees of freedom (k > 0, not necessarily an integer).',
      examples: [
        'CDF(ChiSquareDistribution(2), 1)',
        'Mean(ChiSquareDistribution(4))',
      ],
      signature: '(real<0<..>) -> expression<ChiSquareDistribution>',
      parameters: [
        {
          description: 'The number of degrees of freedom k, positive.',
          sample: '4',
        },
      ],
      nanBehavior: 'reject',
      canonical: positiveParameters('ChiSquareDistribution', ['k']),
    },

    FRatioDistribution: {
      description:
        "Snedecor's F distribution with d₁ degrees of freedom in the numerator and d₂ in the denominator.",
      examples: [
        'Mean(FRatioDistribution(2, 5))',
        'CDF(FRatioDistribution(2, 3), 1.0)',
      ],
      signature: '(real<0<..>, real<0<..>) -> expression<FRatioDistribution>',
      parameters: [
        {
          description: 'The degrees of freedom d₁ of the numerator, positive.',
          sample: '2',
        },
        {
          description:
            'The degrees of freedom d₂ of the denominator, positive.',
          sample: '5',
        },
      ],
      nanBehavior: 'reject',
      canonical: positiveParameters('FRatioDistribution', ['d₁', 'd₂']),
    },

    GammaDistribution: {
      description:
        'Gamma distribution with shape α and scale θ: the density is x^(α−1)·e^(−x/θ)/(Γ(α)·θ^α) for x > 0.',
      examples: [
        'Mean(GammaDistribution(2, 3))',
        'CDF(GammaDistribution(2, 1), 1)',
      ],
      signature:
        '(shape: real<0<..>, scale: real<0<..>) -> expression<GammaDistribution>',
      parameters: {
        shape: { description: 'The shape α, positive.', sample: '2' },
        scale: {
          description:
            'The scale θ, positive: the mean of the distribution is α·θ.',
          sample: '3',
        },
      },
      nanBehavior: 'reject',
      canonical: positiveParameters('GammaDistribution', ['α', 'θ']),
    },

    BetaDistribution: {
      description:
        'Beta distribution with shape parameters α and β, on the interval [0, 1].',
      examples: [
        'Mean(BetaDistribution(2, 3))',
        'CDF(BetaDistribution(2, 3), 1/2)',
      ],
      signature: '(real<0<..>, real<0<..>) -> expression<BetaDistribution>',
      parameters: [
        {
          description:
            'The shape α, positive: the density is proportional to x^(α−1)·(1−x)^(β−1).',
          sample: '2',
        },
        { description: 'The shape β, positive.', sample: '3' },
      ],
      nanBehavior: 'reject',
      canonical: positiveParameters('BetaDistribution', ['α', 'β']),
    },

    GeometricDistribution: {
      description:
        'Geometric distribution: the number of failures before the first success, each trial a success with probability p (0 < p ≤ 1). The support is {0, 1, 2, …}.',
      examples: [
        'PDF(GeometricDistribution(1/2), 2)',
        'Mean(GeometricDistribution(1/4))',
      ],
      signature: '(real<0..1>) -> expression<GeometricDistribution>',
      parameters: [
        {
          description:
            'The probability p of success of each trial; p = 0 is refused.',
          sample: '1/4',
        },
      ],
      nanBehavior: 'reject',
      canonical: (ops, { engine: ce }) => {
        if (ops.length !== 1) return null;
        return ce._fn('GeometricDistribution', [
          successProbability(ce, 'GeometricDistribution', ops[0].canonical),
        ]);
      },
    },

    NegativeBinomialDistribution: {
      description:
        'Negative binomial distribution: the number of failures before the n-th success (n a positive integer), each trial a success with probability p (0 < p ≤ 1). The support is {0, 1, 2, …}.',
      examples: [
        'PDF(NegativeBinomialDistribution(3, 1/2), 2)  // 3/16',
        'Mean(NegativeBinomialDistribution(3, 1/2))  // 3',
      ],
      signature:
        '(n: integer<1..>, p: real<0..1>) -> expression<NegativeBinomialDistribution>',
      parameters: {
        n: {
          description: 'The number of successes to reach, at least 1.',
          sample: '3',
        },
        p: {
          description:
            'The probability of success of each trial, greater than 0 and at most 1.',
          sample: '1/2',
        },
      },
      nanBehavior: 'reject',
      canonical: (ops, { engine: ce }) => {
        if (ops.length !== 2) return null;
        let n = ops[0].canonical;
        if (isNumber(n) && n.isInteger !== true)
          n = carrierError(ce, 'NegativeBinomialDistribution', 'integer', n);
        else if (isNumber(n) && n.isPositive !== true)
          n = rangeError(ce, 'n ∈ ℤ>0', n);
        const p = successProbability(
          ce,
          'NegativeBinomialDistribution',
          ops[1].canonical
        );
        return ce._fn('NegativeBinomialDistribution', [n, p]);
      },
    },

    HypergeometricDistribution: {
      description:
        'Hypergeometric distribution: the number of successes in n draws without replacement from a population of N items of which K are successes (0 ≤ n ≤ N, 0 ≤ K ≤ N).',
      examples: [
        'PDF(HypergeometricDistribution(5, 10, 20), 2)',
        'Mean(HypergeometricDistribution(5, 10, 20))',
      ],
      signature:
        '(draws: integer<0..>, successes: integer<0..>, population: integer<0..>) -> expression<HypergeometricDistribution>',
      parameters: {
        draws: {
          description: 'The number n of draws, at most the population.',
          sample: '5',
        },
        successes: {
          description:
            'The number K of successes in the population, at most the population.',
          sample: '10',
        },
        population: {
          description: 'The size N of the population.',
          sample: '20',
        },
      },
      nanBehavior: 'reject',
      canonical: (ops, { engine: ce }) => {
        if (ops.length !== 3) return null;
        const name = 'HypergeometricDistribution';
        const params = ops.map((x) => {
          const c = x.canonical;
          if (isNumber(c) && c.isInteger !== true)
            return carrierError(ce, name, 'integer', c);
          if (isNumber(c) && c.isNegative === true)
            return rangeError(ce, '∈ ℤ≥0', c);
          return c;
        });
        let [n, K] = params;
        const N = params[2];
        // n ≤ N and K ≤ N, decided on the exact values (`litOrder`).
        if (litOrder(ce, n, N) === 1) n = rangeError(ce, 'n ≤ N', n);
        if (litOrder(ce, K, N) === 1) K = rangeError(ce, 'K ≤ N', K);
        return ce._fn(name, [n, K, N]);
      },
    },
  },

  {
    //
    // `PDF`/`CDF`/`Quantile`: lower to the closed form for the distribution.
    // `evaluate` returns the exact/symbolic form; `.N()` numericizes it.
    //
    // None of the three has a `canonical` handler, so the boxing-time
    // signature validation IS their enforcement seam: an evaluation point
    // outside `real | signed_infinity` (`i`, `~oo`) and a probability
    // outside `[0, 1]` become `incompatible-type` errors there. The point
    // carrier admits the signed infinities because every one of these
    // distributions has a limit at ±∞ (density 0; CDF 0 and 1), and the
    // probability slot is the range type `real<0..1>` — the `Rationalize`
    // tolerance precedent (`library/arithmetic.ts`). A `NaN` point or
    // probability propagates to a `NaN` result, which the derived policy for
    // a distribution-shaped first slot would not give, hence the explicit
    // per-slot pairs. Recorded in
    // `docs/plans/2026-08-30-error-model-implementation.md`, Phase F, the
    // distributions record.
    //
    PDF: {
      description:
        'Probability density (continuous) or mass (discrete) function of a ' +
        'distribution, evaluated at x.',
      examples: [
        'PDF(NormalDistribution(0, 1), 0)  // 1/sqrt(2 pi)',
        'PDF(PoissonDistribution(2), 3)  // 4/(3e^2)',
      ],
      complexity: 7500,
      signature: '(distribution, real | signed_infinity) -> real<0..> | nan',
      parameters: [
        {
          description: 'The distribution.',
          sample: 'normalDistribution(0, 1)',
        },
        {
          description:
            'The point x; outside the support, and off the integers for a discrete distribution, the value is 0.',
          sample: '1',
        },
      ],
      nanBehavior: ['reject', 'propagate'],
      evaluate: ([dist, x], { numericApproximation, engine: ce }) => {
        if (!dist || !x || !isDistributionExpression(dist)) return undefined;
        // A discrete mass at a non-integer point is the exact `0`, even for a
        // float point or parameter (Wolfram: `PDF[PoissonDistribution[2.], 1/2]`).
        if (isDiscrete(dist) && isFiniteRealLiteral(x) && x.isInteger !== true)
          return ce.Zero;
        const numeric = !!numericApproximation || hasFloat(dist, x);
        const r = distributionPDF(ce, dist, x, numeric);
        if (!r) return undefined;
        // On the support (the closed form, not the `0` off it), in doubles:
        // the kernel, which has a value where a factor of the closed form
        // has none.
        const v =
          numeric && isFunction(r) ? machineDensity(ce, dist, x) : undefined;
        if (v !== undefined) return floatIfFloat(dist, x, ce.number(v));
        return floatIfFloat(dist, x, numeric ? r.N() : r.evaluate());
      },
    },

    CDF: {
      description:
        'Cumulative distribution function P(X ≤ x) of a distribution.',
      examples: [
        'CDF(NormalDistribution(0, 1), 0)',
        'CDF(BinomialDistribution(10, 1/2), 5)',
      ],
      parameters: [
        {
          description: 'The distribution.',
          sample: 'normalDistribution(0, 1)',
        },
        {
          description:
            'The point x; for a discrete distribution, a point that is not an integer is read as its floor.',
          sample: '1',
        },
      ],
      complexity: 7500,
      signature: '(distribution, real | signed_infinity) -> real<0..1> | nan',
      nanBehavior: ['reject', 'propagate'],
      evaluate: ([dist, x], { numericApproximation, engine: ce }) => {
        if (!dist || !x || !isDistributionExpression(dist)) return undefined;
        // A discrete CDF is a step function: a float point is read as its
        // floor, so `CDF(PoissonDistribution(2), 2.5)` is `5 / e^2` as in
        // Wolfram. Only a float parameter gives a float.
        let point = x;
        if (isDiscrete(dist) && isNumber(x) && !x.isExact) {
          const v = litVal(x);
          if (v !== undefined) point = ce.number(Math.floor(v));
        }
        const numeric = !!numericApproximation || hasFloat(dist, point);
        const r = distributionCDF(ce, dist, point, numeric);
        if (!r) return undefined;
        return floatIfFloat(dist, point, numeric ? r.N() : r.evaluate());
      },
    },

    Quantile: {
      description:
        'Quantile (inverse CDF) of a distribution: the least x with CDF(x) ≥ p, for p in [0, 1]. ' +
        'The first argument may also be a data collection. The quantile of n sorted data x₁ ≤ … ≤ xₙ then interpolates linearly between two of them: ' +
        'with h = (n − 1)·p + 1, it is x_⌊h⌋ + (h − ⌊h⌋)·(x_⌊h⌋₊₁ − x_⌊h⌋). ' +
        'This is method 7 of Hyndman and Fan, the default of numpy, R and Julia. ' +
        'At p = 1/2 it is the median. At 1/4 and 3/4 it can differ from `Quartiles`, which takes the medians of the two halves of the data. ' +
        'A list of probabilities returns one quantile per probability for the same sample or distribution.',
      complexity: 7500,
      examples: [
        'Quantile(NormalDistribution(0, 1), 0.975)  // 1.96',
        'Quantile([1, 2, 3, 4], [0.1, 0.5, 0.9])  // [1.3, 2.5, 3.7]',
        'Quantile([1, 2, 3, 4, 5], 1/4)  // 2',
        'Quantile([1, 2, 3], [0, 1/2, 1])  // [1, 2, 3]',
      ],
      signature:
        '(distribution | collection<number>, broadcastable<real<0..1>>) -> real | signed_infinity | nan',
      parameters: [
        {
          description:
            'The distribution, or a collection of numbers, whose quantile interpolates linearly between two sorted data (method 7 of Hyndman and Fan).',
          sample: 'normalDistribution(0, 1)',
        },
        {
          description:
            'The probability p, from 0 to 1; 0 and 1 give the ends of the support, or the least and the greatest datum.',
          sample: '0.975',
        },
      ],
      nanBehavior: ['reject', 'propagate'],
      evaluate: (
        [dist, p],
        { numericApproximation, engine: ce, expression }
      ) => {
        if (!dist || !p) return undefined;
        // No range check on `p` here: the whole condition `0 ≤ p ≤ 1` IS the
        // declared carrier `real<0..1>`, and this head has no `canonical`
        // handler, so both seams that could deliver an out-of-range value
        // refuse it before the handler runs — boxing for a literal, the
        // dispatch-time conformance re-test for the value a symbol holds.
        // Both answer `incompatible-type`, where this handler used to answer
        // `out-of-range` at evaluation.
        let pv = litVal(p);
        // Empirical quantile of a data collection (distinguished from a
        // distribution by the first argument's shape).
        if (!isDistributionExpression(dist)) {
          if (!isWalkableFiniteCollection(dist)) return undefined;
          const r = empiricalQuantile(ce, dist, p, pv);
          if (!r) return undefined;
          return numericApproximation ? r.N() : r.evaluate();
        }
        // A float operand makes the quantile a float, as for `.N()`: for a
        // discrete distribution, the float search (`distributionQuantile`).
        const numeric = !!numericApproximation || hasFloat(dist, p);
        const initialDist = dist;
        const initialP = p;
        // At machine precision the approximation may already be 1. Only
        // read the original probability again when it has no effects.
        if (numericApproximation && pv === 1 && isFunction(expression)) {
          // Keep a rational parameter such as 1/3. Its approximation has
          // a large denominator that can exhaust the exact search budget.
          const source = expression.op1;
          if (
            isDiscrete(dist) &&
            source.operator === dist.operator &&
            source.isPure === true
          ) {
            const exact = source.evaluate();
            if (exact.operator === dist.operator) dist = exact;
          }
          const original = expression.op2;
          if (original.isPure === true) {
            const exact = original.evaluate();
            if (isFiniteRealLiteral(exact)) {
              p = exact;
              pv = litVal(p);
            }
          }
        }
        const r = distributionQuantile(ce, dist, p, pv, numeric);
        if (!r) return undefined;
        return floatIfFloat(
          initialDist,
          initialP,
          numeric ? r.N() : r.evaluate()
        );
      },
    },
  },
];

//
// Closed-form lowering. All construction uses `ce.function('Add'|…)` (never the
// `.add()`/`.mul()` methods, which fold exact literal pairs to floats), and no
// handler calls `.simplify()`. The returned expression is evaluated by the
// caller (exact under `evaluate`, float under `.N()`).
//

/** The claim a declared index type must prove for the `k ≥ 0` clause of a
 * support guard to be left out. */
const NON_NEGATIVE_REAL_TYPE = parseType('real<0..>');

/**
 * The support guard of a discrete distribution at a SYMBOLIC index `k`: the
 * conjunction of `k` is an integer (`Floor(k) = k`), `k ≥ 0`, and — when the
 * support has a top — `k ≤ upper`; or `undefined` when no clause is needed.
 * The first two clauses are left out when the index's declared TYPE proves
 * them (`integer<0..>`); the `k ≤ upper` clause is always written, because
 * a top `n` has no spelling in the index's own type.
 *
 * The reads are on the index's TYPE, which is what a declaration says and,
 * while an assumption such as `x > 0` is active, what that assumption
 * narrows it to. A form built under an assumption keeps the shape the
 * assumption gave it after the assumption is forgotten — the same contract
 * every evaluation under an assumption has (`Abs(x)` evaluates to `x`
 * under `x > 0` and stays `x`), not a property of this guard.
 *
 * A LITERAL index is decided in the caller before the closed form is built
 * (the mass is `0` off the support). A symbolic index used to reach the bare
 * closed form, which then disagreed with the literal route once the symbol
 * was bound: `PDF(PoissonDistribution(2), x)` at `x = 0.5` answered the
 * continuous interpolation `0.216` where `PDF(PoissonDistribution(2), 0.5)`
 * answers `0`. The guard makes the two routes one value, at the cost of a
 * visible `Which` around the closed form. An index declared `integer<0..>`
 * keeps the bare form.
 */
function discreteSupportGuard(
  ce: ComputeEngine,
  k: Expression,
  upper?: Expression,
  lower?: Expression
): Expression | undefined {
  const clauses: Expression[] = [];
  if (!isSubtype(k.type.type, 'integer'))
    clauses.push(ce.function('Equal', [ce.function('Floor', [k]), k]));
  // A support whose bottom is above 0 (a hypergeometric one) writes its
  // `k ≥ lower` clause always, as for the top.
  if (lower !== undefined && !lower.is(0))
    clauses.push(ce.function('GreaterEqual', [k, lower]));
  else if (!isSubtype(k.type.type, NON_NEGATIVE_REAL_TYPE))
    clauses.push(ce.function('GreaterEqual', [k, ce.Zero]));
  if (upper !== undefined) clauses.push(ce.function('LessEqual', [k, upper]));
  if (clauses.length === 0) return undefined;
  return clauses.length === 1 ? clauses[0] : ce.function('And', clauses);
}

/**
 * The closed form of a discrete CDF at a SYMBOLIC point `x`, with the
 * support tests the literal route applies: `0` below the support, `1` at or
 * above its top (`upper`, when the support has one). The `x < 0` clause is
 * left out when the point's TYPE proves `x ≥ 0` (a declaration, or an
 * active assumption — see `discreteSupportGuard`), so a point declared
 * `integer<0..>` keeps the bare closed form for a Poisson CDF.
 */
function discreteCDFGuard(
  ce: ComputeEngine,
  x: Expression,
  closed: Expression,
  numericApproximation: boolean,
  upper?: Expression
): Expression {
  const clauses: Expression[] = [];
  if (!isSubtype(x.type.type, NON_NEGATIVE_REAL_TYPE))
    clauses.push(ce.function('Less', [x, ce.Zero]), ce.Zero);
  if (upper !== undefined)
    clauses.push(ce.function('GreaterEqual', [x, upper]), ce.One);
  if (clauses.length === 0) return closed;
  // The held arm is evaluated in the caller's mode — see `guardedMass`.
  return ce.function('Which', [
    ...clauses,
    ce.True,
    numericApproximation ? closed.N() : closed.evaluate(),
  ]);
}

/** `closed` on the support of a discrete pmf, `0` off it — see
 * `discreteSupportGuard`. */
function guardedMass(
  ce: ComputeEngine,
  guard: Expression | undefined,
  closed: Expression,
  numericApproximation: boolean
): Expression {
  if (guard === undefined) return closed;
  // `Which` holds its arms, so the caller's evaluation of the result would
  // leave the closed form as written; it is evaluated here, in the caller's
  // mode, so the guarded form reads as the bare form did.
  return ce.function('Which', [
    guard,
    numericApproximation ? closed.N() : closed.evaluate(),
    ce.True,
    ce.Zero,
  ]);
}

/** The probability of a particular sequence of trials includes a factor
 * of one for an outcome that occurs zero times, even if it is impossible:
 * `0^0` is `1`. A count of 0 gives `1` also for a probability whose
 * finiteness is not known, which the canonical power keeps. */
function trialPower(
  ce: ComputeEngine,
  probability: Expression,
  count: Expression
): Expression {
  if (isNumber(count) && count.isSame(0)) return ce.One;
  return ce.function('Power', [probability, count]);
}

function distributionPDF(
  ce: ComputeEngine,
  dist: Expression,
  x: Expression,
  numericApproximation: boolean
): Expression | undefined {
  const add = (a: Expression[]) => ce.function('Add', a);
  const mul = (a: Expression[]) => ce.function('Multiply', a);
  const sub = (a: Expression, b: Expression) => ce.function('Subtract', [a, b]);
  const div = (a: Expression, b: Expression) => ce.function('Divide', [a, b]);
  const pow = (a: Expression, b: Expression) => ce.function('Power', [a, b]);
  const neg = (a: Expression) => ce.function('Negate', [a]);
  const fn = (h: string, a: Expression[]) => ce.function(h, a);

  // Each density vanishes at ±∞ (a probability density is
  // integrable, so it has no mass at an infinite point). Decided here, before
  // the closed forms, which would otherwise evaluate `e^{+∞}` or a Poisson
  // pmf at an infinite index and answer `+∞` or `NaN`.
  if (signedInfinitySign(x) !== undefined) return ce.Zero;

  switch (dist.operator) {
    case 'NormalDistribution': {
      const [mu, sigma] = distOps(dist);
      const z = sub(x, mu);
      const num = fn('Exp', [
        neg(
          div(
            pow(z, ce.number(2)),
            mul([ce.number(2), pow(sigma, ce.number(2))])
          )
        ),
      ]);
      const den = mul([sigma, fn('Sqrt', [mul([ce.number(2), ce.Pi])])]);
      return div(num, den);
    }

    case 'BinomialDistribution': {
      const [n, p] = distOps(dist);
      // Discrete: the mass is 0 at a numeric non-integer point, and 0 off the
      // support `{0, …, n}`. The support test is explicit because the closed
      // form answers `NaN` above `n`: `Binomial(n, k)` is 0 there, but
      // `(1 − p)^(n − k)` is `+∞`, and `0 · ∞` is `NaN`.
      if (isFiniteRealLiteral(x)) {
        if (x.isInteger !== true || x.isNegative === true) return ce.Zero;
        if (litOrder(ce, x, n) === 1) return ce.Zero;
      }
      const k = x;
      const closed = mul([
        fn('Binomial', [n, k]),
        trialPower(ce, p, k),
        trialPower(ce, sub(ce.One, p).evaluate(), sub(n, k).evaluate()),
      ]);
      // A symbolic index takes the support guard the literal route decided
      // above (`discreteSupportGuard`).
      if (isFiniteRealLiteral(x)) return closed;
      return guardedMass(
        ce,
        discreteSupportGuard(ce, k, n),
        closed,
        numericApproximation
      );
    }

    case 'PoissonDistribution': {
      const [lambda] = distOps(dist);
      // The support is the NON-NEGATIVE integers; the mass is 0 at every
      // other numeric point. Without the sign test the closed form below
      // divides by `(−1)!`, which the engine reports as `~oo`.
      if (
        isFiniteRealLiteral(x) &&
        (x.isInteger !== true || x.isNegative === true)
      )
        return ce.Zero;
      // An index beyond the double range keeps the closed form off the
      // factorial: `Factorial(10^400)` has more digits than the exact cap
      // (`MAX_EXACT_FACTORIAL_DIGITS`, `library/arithmetic.ts`) and stays
      // symbolic, and the closed form's numeric reading is then the
      // indeterminate `∞ · 0 / ∞`. Under `.N()` the answer is the underflow
      // to `0`, which is the numeric route's honest reading — the mass is
      // below the smallest positive double for every rate this head can
      // hold. The EXACT route stays symbolic instead: `0` is not the value.
      // At `k = λ = 10^400` the mass is about `1/√(2πk)`, and an exact
      // result must not report a number the head did not compute.
      if (isFiniteRealLiteral(x) && litVal(x) === undefined)
        return numericApproximation ? ce.Zero : undefined;
      const k = x;
      const closed = div(
        mul([pow(lambda, k), fn('Exp', [neg(lambda)])]),
        fn('Factorial', [k])
      );
      // A symbolic index takes the support guard the literal route decided
      // above (`discreteSupportGuard`).
      if (isFiniteRealLiteral(x)) return closed;
      return guardedMass(
        ce,
        discreteSupportGuard(ce, k),
        closed,
        numericApproximation
      );
    }

    case 'UniformDistribution': {
      const [a, b] = distOps(dist);
      const density = div(ce.One, sub(b, a));
      // Numeric point outside the support has zero density.
      const lo = litOrder(ce, x, a);
      const hi = litOrder(ce, x, b);
      if (lo !== undefined && hi !== undefined)
        return lo < 0 || hi > 0 ? ce.Zero : density;
      // A point (or a support bound) that is not a literal: the density is
      // `1/(b − a)` on `[a, b]` and 0 outside, so the closed form is that
      // piecewise. Returning the density alone claimed `1/(b − a)` at EVERY
      // point, `PDF(UniformDistribution(0, 1), x)` included.
      return fn('Which', [
        fn('And', [fn('LessEqual', [a, x]), fn('LessEqual', [x, b])]),
        density,
        ce.True,
        ce.Zero,
      ]);
    }

    case 'ExponentialDistribution': {
      const [lambda] = distOps(dist);
      const density = mul([lambda, fn('Exp', [neg(mul([lambda, x]))])]);
      if (isFiniteRealLiteral(x))
        return x.isNegative === true ? ce.Zero : density;
      // As for the uniform above: the density is 0 on the negative half-line,
      // where `λe^{−λx}` grows without bound.
      return fn('Which', [fn('Less', [x, ce.Zero]), ce.Zero, ce.True, density]);
    }

    case 'StudentTDistribution': {
      // (ν/(ν + x²))^((ν+1)/2) / (√ν·B(ν/2, ½)), on the whole real line.
      const [nu] = distOps(dist);
      return div(
        pow(
          div(nu, add([nu, pow(x, ce.number(2))])),
          div(add([nu, ce.One]), ce.number(2))
        ),
        mul([fn('Sqrt', [nu]), fn('Beta', [half(nu), ce.Half])])
      );
    }

    case 'ChiSquareDistribution': {
      // x^(k/2 − 1)·e^(−x/2) / (2^(k/2)·Γ(k/2)) for x > 0.
      const [k] = distOps(dist);
      const density = div(
        mul([pow(x, sub(half(k), ce.One)), fn('Exp', [neg(half(x))])]),
        mul([pow(ce.number(2), half(k)), fn('Gamma', [half(k)])])
      );
      return onPositiveHalfLine(ce, x, density, numericApproximation);
    }

    case 'GammaDistribution': {
      // x^(α − 1)·e^(−x/θ) / (Γ(α)·θ^α) for x > 0.
      const [alpha, theta] = distOps(dist);
      const density = div(
        mul([pow(x, sub(alpha, ce.One)), fn('Exp', [neg(div(x, theta))])]),
        mul([fn('Gamma', [alpha]), pow(theta, alpha)])
      );
      return onPositiveHalfLine(ce, x, density, numericApproximation);
    }

    case 'FRatioDistribution': {
      // (d₁/d₂)^(d₁/2)·x^(d₁/2 − 1)·(1 + d₁x/d₂)^(−(d₁+d₂)/2) / B(d₁/2, d₂/2)
      // for x > 0.
      const [d1, d2] = distOps(dist);
      const density = div(
        mul([
          pow(div(d1, d2), half(d1)),
          pow(x, sub(half(d1), ce.One)),
          pow(add([ce.One, div(mul([d1, x]), d2)]), neg(half(add([d1, d2])))),
        ]),
        fn('Beta', [half(d1), half(d2)])
      );
      return onPositiveHalfLine(ce, x, density, numericApproximation);
    }

    case 'BetaDistribution': {
      // x^(α − 1)·(1 − x)^(β − 1) / B(α, β) for 0 < x < 1.
      const [a, b] = distOps(dist);
      const density = div(
        mul([pow(x, sub(a, ce.One)), pow(sub(ce.One, x), sub(b, ce.One))]),
        fn('Beta', [a, b])
      );
      const lo = litOrder(ce, x, ce.Zero);
      const hi = litOrder(ce, x, ce.One);
      if (lo !== undefined && hi !== undefined)
        return lo > 0 && hi < 0 ? density : ce.Zero;
      return fn('Which', [
        fn('And', [fn('Less', [ce.Zero, x]), fn('Less', [x, ce.One])]),
        heldArm(density, numericApproximation),
        ce.True,
        ce.Zero,
      ]);
    }

    case 'GeometricDistribution':
    case 'NegativeBinomialDistribution': {
      // Geometric(p) is NegativeBinomial(1, p): the mass at k ≥ 0 is
      // C(n + k − 1, k)·p^n·(1 − p)^k.
      const [n, p] =
        dist.operator === 'GeometricDistribution'
          ? [ce.One, distOps(dist)[0]]
          : distOps(dist);
      if (isFiniteRealLiteral(x) && x.isNegative === true) return ce.Zero;
      const k = x;
      const closed = mul([
        n.isSame(1) ? ce.One : fn('Binomial', [add([n, k, ce.NegativeOne]), k]),
        pow(p, n),
        trialPower(ce, sub(ce.One, p).evaluate(), k),
      ]);
      if (isFiniteRealLiteral(x)) return closed;
      return guardedMass(
        ce,
        discreteSupportGuard(ce, k),
        closed,
        numericApproximation
      );
    }

    case 'HypergeometricDistribution': {
      // C(K, k)·C(N − K, n − k) / C(N, n) on the support
      // max(0, n + K − N) ≤ k ≤ min(n, K). Only literal parameters: the
      // support of symbolic ones is a pair of `Max` and `Min`.
      const params = hypergeometricParameters(dist);
      if (params === undefined) return undefined;
      const [n, K, N] = params;
      const [lo, hi] = hypergeometricSupport(n, K, N);
      if (isFiniteRealLiteral(x)) {
        const v = litVal(x);
        if (v === undefined || v < lo || v > hi) return ce.Zero;
      }
      const k = x;
      const closed = div(
        mul([
          fn('Binomial', [ce.number(K), k]),
          fn('Binomial', [ce.number(N - K), sub(ce.number(n), k)]),
        ]),
        fn('Binomial', [ce.number(N), ce.number(n)])
      );
      if (isFiniteRealLiteral(x)) return closed;
      return guardedMass(
        ce,
        discreteSupportGuard(ce, k, ce.number(hi), ce.number(lo)),
        closed,
        numericApproximation
      );
    }
  }
  return undefined;
}

/** `x/2`. */
function half(x: Expression): Expression {
  return x.engine.function('Divide', [x, x.engine.number(2)]);
}

/** An arm of a `Which`, evaluated in the caller's mode: `Which` holds its
 * arms, so the caller's evaluation of the result would leave the arm as
 * written (see `guardedMass`). */
function heldArm(arm: Expression, numericApproximation: boolean): Expression {
  return numericApproximation ? arm.N() : arm.evaluate();
}

/** `density` for `x > 0` and `0` elsewhere: the density of a distribution
 * on the open half-line, which, as in Wolfram's convention, is `0` at the
 * point `0` itself. */
function onPositiveHalfLine(
  ce: ComputeEngine,
  x: Expression,
  density: Expression,
  numericApproximation: boolean
): Expression {
  if (isFiniteRealLiteral(x)) return x.isPositive === true ? density : ce.Zero;
  return ce.function('Which', [
    ce.function('Greater', [x, ce.Zero]),
    heldArm(density, numericApproximation),
    ce.True,
    ce.Zero,
  ]);
}

/** The parameters `[n, K, N]` of a hypergeometric distribution when each
 * is an integer literal (in the range of a double), or `undefined`. */
function hypergeometricParameters(
  dist: Expression
): [number, number, number] | undefined {
  const ops = distOps(dist);
  const r = ops.map((x) => asSmallInteger(x));
  if (r.length !== 3 || r.some((v) => v === null || v < 0)) return undefined;
  return r as [number, number, number];
}

function distributionCDF(
  ce: ComputeEngine,
  dist: Expression,
  x: Expression,
  numericApproximation: boolean
): Expression | undefined {
  const add = (a: Expression[]) => ce.function('Add', a);
  const mul = (a: Expression[]) => ce.function('Multiply', a);
  const sub = (a: Expression, b: Expression) => ce.function('Subtract', [a, b]);
  const div = (a: Expression, b: Expression) => ce.function('Divide', [a, b]);
  const fn = (h: string, a: Expression[]) => ce.function(h, a);

  // `P(X ≤ +∞) = 1` and `P(X ≤ −∞) = 0` for every distribution here. Decided
  // before the closed forms, and in particular before the discrete CDFs
  // delegate to `GammaRegularized`/`BetaRegularized`, which have no value at
  // an infinite parameter and left the application inert
  // (`BetaRegularized(0.5, −∞, +∞)`).
  const inf = signedInfinitySign(x);
  if (inf === 1) return ce.One;
  if (inf === -1) return ce.Zero;

  switch (dist.operator) {
    case 'NormalDistribution': {
      // `Erfc(−z) / 2` with `z = (x − μ) / (σ√2)`, not the equal
      // `(1 + Erf(z)) / 2`: in the lower tail `Erf(z)` is next to −1, and
      // the sum loses the digits of the value.
      const [mu, sigma] = distOps(dist);
      const arg = div(sub(mu, x), mul([sigma, fn('Sqrt', [ce.number(2)])]));
      return mul([ce.Half, fn('Erfc', [arg])]);
    }

    case 'BinomialDistribution': {
      const [n, p] = distOps(dist);
      // Numeric outside support: below 0 → 0, at/above n → 1.
      if (isFiniteRealLiteral(x) && x.isNegative === true) return ce.Zero;
      const rel = litOrder(ce, x, n);
      if (rel === 0 || rel === 1) return ce.One;
      // `⌊k⌋`: evaluated for a numeric non-integer point, written for a
      // symbolic one; an index proven integer passes through directly.
      const k = isFiniteRealLiteral(x)
        ? x.isInteger === true
          ? x
          : fn('Floor', [x]).evaluate()
        : isSubtype(x.type.type, 'integer')
          ? x
          : fn('Floor', [x]);
      // CDF(k) = I_{1−p}(n−k, k+1)
      const closed = fn('BetaRegularized', [
        sub(ce.One, p),
        sub(n, k),
        add([k, ce.One]),
      ]);
      if (rel === -1) return closed;
      // A symbolic point takes the support tests the literal route decided
      // above, so the two routes agree once the symbol is bound: `0` below
      // the support, `1` at or above its top.
      return discreteCDFGuard(ce, x, closed, numericApproximation, n);
    }

    case 'PoissonDistribution': {
      const [lambda] = distOps(dist);
      if (isFiniteRealLiteral(x) && x.isNegative === true) return ce.Zero;
      // `⌊k⌋` as in the binomial case above.
      const k = isFiniteRealLiteral(x)
        ? x.isInteger === true
          ? x
          : fn('Floor', [x]).evaluate()
        : isSubtype(x.type.type, 'integer')
          ? x
          : fn('Floor', [x]);
      // CDF(k) = Q(⌊k⌋+1, λ)
      const closed = fn('GammaRegularized', [add([k, ce.One]), lambda]);
      if (isFiniteRealLiteral(x)) return closed;
      return discreteCDFGuard(ce, x, closed, numericApproximation);
    }

    case 'UniformDistribution': {
      const [a, b] = distOps(dist);
      const ramp = div(sub(x, a), sub(b, a));
      const lo = litOrder(ce, x, a);
      const hi = litOrder(ce, x, b);
      if (lo !== undefined && lo <= 0) return ce.Zero;
      if (hi !== undefined && hi >= 0) return ce.One;
      if (lo !== undefined && hi !== undefined) return ramp;
      // A point (or a support bound) that is not a literal: the CDF is the
      // ramp CLAMPED to [0, 1]. The bare ramp was unbounded outside the
      // support, so `CDF(UniformDistribution(0, 1), x)` answered `x`.
      return fn('Which', [
        fn('LessEqual', [x, a]),
        ce.Zero,
        fn('GreaterEqual', [x, b]),
        ce.One,
        ce.True,
        ramp,
      ]);
    }

    case 'ExponentialDistribution': {
      const [lambda] = distOps(dist);
      const tail = sub(
        ce.One,
        fn('Exp', [ce.function('Negate', [mul([lambda, x])])])
      );
      if (isFiniteRealLiteral(x)) return x.isNegative === true ? ce.Zero : tail;
      // As for the uniform above: the CDF is 0 on the negative half-line,
      // where `1 − e^{−λx}` is negative.
      return fn('Which', [fn('Less', [x, ce.Zero]), ce.Zero, ce.True, tail]);
    }

    case 'StudentTDistribution': {
      // P(T ≤ x) = ½·I_{ν/(ν+x²)}(ν/2, ½) for x ≤ 0, and 1 minus that for
      // x > 0 (the distribution is symmetric about 0).
      const [nu] = distOps(dist);
      const lowerTail = mul([
        ce.Half,
        fn('BetaRegularized', [
          div(nu, add([nu, ce.function('Power', [x, ce.number(2)])])),
          half(nu),
          ce.Half,
        ]),
      ]);
      const upper = sub(ce.One, lowerTail);
      if (isFiniteRealLiteral(x))
        return x.isPositive === true ? upper : lowerTail;
      return fn('Which', [
        fn('LessEqual', [x, ce.Zero]),
        heldArm(lowerTail, numericApproximation),
        ce.True,
        heldArm(upper, numericApproximation),
      ]);
    }

    case 'ChiSquareDistribution':
    case 'GammaDistribution': {
      // P(X ≤ x) = 1 − Q(α, x/θ) for x > 0; ChiSquare(k) is Gamma(k/2, 2).
      const [alpha, theta] =
        dist.operator === 'ChiSquareDistribution'
          ? [half(distOps(dist)[0]), ce.number(2)]
          : distOps(dist);
      // A numeric value at a literal point comes from the lower-tail kernel
      // P(α, z) itself: `1 − Q` cancels where the CDF is small, the
      // lower-tail p-value (`CDF(GammaDistribution(2, 1), 10^−10)` is
      // `5·10^−21`, and `1 − Q` gave `0` at machine precision).
      if (
        numericApproximation &&
        isFiniteRealLiteral(x) &&
        x.isPositive === true
      ) {
        const z = div(x, theta).N();
        const a = alpha.N();
        if (isFiniteRealLiteral(a) && isFiniteRealLiteral(z)) {
          const r = apply2(
            a,
            z,
            (a, z) => gammaP(a, z),
            (a, z, prec) => bigGammaP(ce, a, z, prec)
          );
          if (r !== undefined) return r;
        }
      }
      const closed = sub(
        ce.One,
        fn('GammaRegularized', [alpha, div(x, theta)])
      );
      return cdfOnPositiveHalfLine(ce, x, closed, numericApproximation);
    }

    case 'FRatioDistribution': {
      // P(X ≤ x) = I_{d₁x/(d₁x + d₂)}(d₁/2, d₂/2) for x > 0.
      const [d1, d2] = distOps(dist);
      const closed = fn('BetaRegularized', [
        div(mul([d1, x]), add([mul([d1, x]), d2])),
        half(d1),
        half(d2),
      ]);
      return cdfOnPositiveHalfLine(ce, x, closed, numericApproximation);
    }

    case 'BetaDistribution': {
      const [a, b] = distOps(dist);
      const closed = fn('BetaRegularized', [x, a, b]);
      const lo = litOrder(ce, x, ce.Zero);
      const hi = litOrder(ce, x, ce.One);
      if (lo !== undefined && lo <= 0) return ce.Zero;
      if (hi !== undefined && hi >= 0) return ce.One;
      if (lo !== undefined && hi !== undefined) return closed;
      return fn('Which', [
        fn('LessEqual', [x, ce.Zero]),
        ce.Zero,
        fn('GreaterEqual', [x, ce.One]),
        ce.One,
        ce.True,
        heldArm(closed, numericApproximation),
      ]);
    }

    case 'GeometricDistribution':
    case 'NegativeBinomialDistribution': {
      // P(X ≤ k) = I_p(n, ⌊k⌋ + 1); for the geometric (n = 1) it is also
      // 1 − (1 − p)^(⌊k⌋ + 1).
      if (isFiniteRealLiteral(x) && x.isNegative === true) return ce.Zero;
      const k = floorIndex(ce, x);
      let closed: Expression;
      if (dist.operator === 'GeometricDistribution') {
        const [p] = distOps(dist);
        // A numeric value at a literal point: `1 − (1 − p)^(k+1)` cancels
        // when `p` or `k` is small (`CDF(GeometricDistribution(10^−15), 0)`
        // is `10^−15`).
        if (numericApproximation && isFiniteRealLiteral(k)) {
          const r = geometricCDFValue(ce, p, k);
          if (r !== undefined) return r;
        }
        closed = sub(
          ce.One,
          ce.function('Power', [sub(ce.One, p), add([k, ce.One])])
        );
      } else {
        const [n, p] = distOps(dist);
        closed = fn('BetaRegularized', [p, n, add([k, ce.One])]);
      }
      if (isFiniteRealLiteral(x)) return closed;
      return discreteCDFGuard(ce, x, closed, numericApproximation);
    }

    case 'HypergeometricDistribution': {
      // A finite sum of masses: computed exactly for literal parameters and
      // a literal point. A symbolic point stays symbolic.
      const params = hypergeometricParameters(dist);
      if (params === undefined || !isFiniteRealLiteral(x)) return undefined;
      const [lo, hi] = hypergeometricSupport(...params);
      if (litOrder(ce, x, ce.number(lo)) === -1) return ce.Zero;
      const top = litOrder(ce, x, ce.number(hi));
      if (top === 0 || top === 1) return ce.One;
      // `⌊x⌋` of the exact value: the double of `4 − 10^−30` is 4.
      const k = asSmallInteger(floorIndex(ce, x));
      if (k === null) return undefined;
      const r = hypergeometricCDFExact(...params, k, ce._deadline);
      if (r === undefined) return undefined;
      return ce.number([r[0], r[1]]);
    }
  }
  return undefined;
}

/**
 * The numeric `1 − (1 − p)^(k+1)` of a geometric CDF at a literal integer
 * `k ≥ 0`, or `undefined` when `p` or `k` has no double. At machine
 * precision it is `geometricCDF` (`−expm1((k + 1)·log1p(−p))`), the kernel
 * the float quantile search uses, so that `Quantile(CDF(k)) = k`. At a
 * higher precision the difference is evaluated with as many more digits as
 * it cancels, about `−log₁₀((k + 1)·p)`.
 */
function geometricCDFValue(
  ce: ComputeEngine,
  p: Expression,
  k: Expression
): Expression | undefined {
  const pv = litVal(p);
  const kv = litVal(k);
  if (pv === undefined || kv === undefined) return undefined;
  if (!bignumPreferred(ce)) return ce.number(geometricCDF(pv, kv));
  const small = (kv + 1) * pv;
  const cancelled = small < 1 ? Math.ceil(-Math.log10(small)) : 0;
  const working = ce.precision;
  const value = ce._withTransientPrecision(
    working + SPECIAL_FN_GUARD + cancelled,
    () =>
      ce
        .function('Subtract', [
          ce.One,
          ce.function('Power', [
            ce.function('Subtract', [ce.One, p]),
            ce.number(kv + 1),
          ]),
        ])
        .N()
  );
  return roundToWorkingPrecision(value, working) ?? value;
}

/**
 * The index `⌊x⌋` of a discrete CDF: evaluated for a numeric non-integer
 * point, written for a symbolic one; an index proven integer passes through.
 */
function floorIndex(ce: ComputeEngine, x: Expression): Expression {
  if (isFiniteRealLiteral(x))
    return x.isInteger === true ? x : ce.function('Floor', [x]).evaluate();
  return isSubtype(x.type.type, 'integer') ? x : ce.function('Floor', [x]);
}

/** `closed` for `x > 0` and `0` elsewhere: the CDF of a distribution on the
 * half-line `x > 0`. */
function cdfOnPositiveHalfLine(
  ce: ComputeEngine,
  x: Expression,
  closed: Expression,
  numericApproximation: boolean
): Expression {
  if (isFiniteRealLiteral(x)) return x.isPositive === true ? closed : ce.Zero;
  return ce.function('Which', [
    ce.function('LessEqual', [x, ce.Zero]),
    ce.Zero,
    ce.True,
    heldArm(closed, numericApproximation),
  ]);
}

/**
 * `expr` with each `PDF(dist, x)` and `CDF(dist, x)` of a continuous
 * distribution replaced by its closed form, or `expr` itself when it has
 * none. `Integrate` and `D` hold their operand, so these applications reach
 * them unevaluated, and the integration and the differentiation have no rule
 * for them: `∫_{−∞}^{+∞} PDF(NormalDistribution(0, 1), x) dx` stayed
 * unevaluated where the integral of the closed form is `1`.
 *
 * A discrete distribution keeps its applications. Its mass is `0` at every
 * point that is not an integer, so a rule for the closed form, which holds
 * at the integers only, would give a derivative that is not `0`. An
 * application whose operator is not the library `PDF` or `CDF` (a user
 * definition with the same name in a local scope) is kept too.
 *
 * A distribution held by a symbol (`d := NormalDistribution(0, 1)`) is read
 * from its value, as `PDF` reads it when it evaluates. A symbol in
 * `boundNames` (a variable of the integration or the differentiation) or
 * bound inside `expr` is not read: its value is not the value of the bound
 * variable.
 */
export function continuousDistributionClosedForms(
  expr: Expression,
  boundNames: readonly string[] = []
): Expression {
  if (!expr.has('PDF') && !expr.has('CDF')) return expr;
  const ce = expr.engine;
  const library = ce.contextStack[0]?.lexicalScope.bindings;
  return rewriteWithBinders(
    expr,
    (s) => s,
    undefined,
    false,
    undefined,
    (app, ops, shadowed) => {
      const name = app.operator;
      if ((name !== 'PDF' && name !== 'CDF') || ops.length !== 2)
        return undefined;
      const x = ops[1];
      let dist = ops[0];
      if (
        isSymbol(dist) &&
        !boundNames.includes(dist.symbol) &&
        !shadowed?.has(dist.symbol)
      )
        dist = dist.evaluate();
      if (!isDistributionExpression(dist) || isDiscrete(dist)) return undefined;
      const def = library?.get(name);
      if (
        def === undefined ||
        !('operator' in def) ||
        def.operator !== app.operatorDefinition
      )
        return undefined;
      return name === 'PDF'
        ? distributionPDF(ce, dist, x, false)
        : distributionCDF(ce, dist, x, false);
    }
  );
}

/** The double kernel (`numerics/densities.ts`) of the density or mass of
 * each distribution whose closed form (`distributionPDF()`) multiplies and
 * divides factors that leave the doubles at parameters of a few hundred,
 * where the value itself is ordinary: `λ^k e^(−λ) / k!`, the Poisson mass, is
 * 0.0326 at `λ = k = 150`, and `λ^k` is then above the largest double. The
 * operands are the point, then the parameters of the constructor. */
const DENSITY_KERNELS: Readonly<
  Record<string, (x: number, ...parameters: number[]) => number>
> = {
  PoissonDistribution: poissonMass,
  BinomialDistribution: binomialMass,
  NegativeBinomialDistribution: negativeBinomialMass,
  ChiSquareDistribution: chiSquareDensity,
  GammaDistribution: gammaDensity,
  BetaDistribution: betaDensity,
  FRatioDistribution: fRatioDensity,
};

/** The density or mass of `dist` at `x` from its double kernel, when the
 * engine computes in doubles and the point and the parameters are finite
 * real literals; `undefined` otherwise, and for a distribution with no
 * kernel. */
function machineDensity(
  ce: ComputeEngine,
  dist: Expression,
  x: Expression
): number | undefined {
  const kernel = DENSITY_KERNELS[dist.operator];
  if (kernel === undefined || bignumPreferred(ce)) return undefined;
  const operands: number[] = [];
  for (const op of [x, ...distOps(dist)]) {
    const v = litVal(op);
    if (v === undefined) return undefined;
    operands.push(v);
  }
  const v = kernel(operands[0], ...operands.slice(1));
  return Number.isNaN(v) ? undefined : v;
}

/** The distributions whose density or mass, as the closed form of
 * `distributionPDF()`, is computed in doubles with no factor outside them. */
const DENSITIES_IN_DOUBLES: readonly string[] = [
  'NormalDistribution',
  'UniformDistribution',
  'ExponentialDistribution',
  'GeometricDistribution',
  'StudentTDistribution',
];

/** As `DENSITIES_IN_DOUBLES`, for the closed form of `distributionCDF()`:
 * that of each distribution added here is one regularized incomplete gamma or
 * beta function. A hypergeometric CDF has no closed form at a symbolic
 * point. */
const CDFS_IN_DOUBLES: readonly string[] = [
  ...DENSITIES_IN_DOUBLES,
  'PoissonDistribution',
  'BinomialDistribution',
  'NegativeBinomialDistribution',
  'BetaDistribution',
  'FRatioDistribution',
];

/**
 * The expression that compiled code computes for `app`, a `PDF(dist, x)` or
 * a `CDF(dist, x)` of the library: the closed form that the application
 * evaluates to with its operands as they are (a parameter or a point that
 * holds no value stays a symbol), or `undefined` when the distribution is
 * not in `DENSITIES_IN_DOUBLES` or `CDFS_IN_DOUBLES`, or when the
 * application does not evaluate to a closed form. A distribution held by a
 * symbol is read from its value, as `PDF` reads it.
 *
 * The `PDF` of a distribution of `DENSITY_KERNELS` has no such closed form,
 * and the closed form of the `CDF` of one of `CDF_KERNELS` cancels: compiled
 * code calls a kernel (`distributionKernel()`).
 *
 * The closed form does not test the parameters: one outside the domain of
 * its distribution (`σ ≤ 0`) is an error of the interpreter that the type of
 * the application does not show.
 */
export function distributionFormInDoubles(
  app: Expression
): Expression | undefined {
  if (!isFunction(app) || app.nops !== 2) return undefined;
  const name = app.operator;
  if (name !== 'PDF' && name !== 'CDF') return undefined;
  const ce = app.engine;
  const x = app.ops[1];
  const dist = isSymbol(app.ops[0]) ? app.ops[0].evaluate() : app.ops[0];
  if (!isDistributionExpression(dist) || !dist.isValid) return undefined;
  const heads = name === 'PDF' ? DENSITIES_IN_DOUBLES : CDFS_IN_DOUBLES;
  if (!heads.includes(dist.operator)) return undefined;
  const closed = ce.function(name, [dist, x]).evaluate();
  return !closed.isValid || closed.has('PDF') || closed.has('CDF')
    ? undefined
    : closed;
}

/** The distributions whose `CDF` compiled code computes with a kernel
 * (`gammaCumulative()`): the closed form `1 − Q(α, x/θ)` cancels in the lower
 * tail, where `distributionCDF()` calls `gammaP` at a literal point. */
const CDF_KERNELS: readonly string[] = [
  'ChiSquareDistribution',
  'GammaDistribution',
];

/** The head of the distribution of `app` when compiled code computes `app`
 * with a kernel of that head: the `PDF` of a constructor of
 * `DENSITY_KERNELS`, or the `CDF` of one of `CDF_KERNELS`; `undefined`
 * otherwise. */
export function distributionKernel(app: Expression): string | undefined {
  if (!isFunction(app) || app.nops !== 2) return undefined;
  const dist = app.ops[0];
  if (!isFunction(dist)) return undefined;
  const kernel =
    app.operator === 'PDF'
      ? dist.operator in DENSITY_KERNELS
      : app.operator === 'CDF' && CDF_KERNELS.includes(dist.operator);
  return kernel && isDistributionExpression(dist) && dist.isValid
    ? dist.operator
    : undefined;
}

/** `PDF(dist, x)` or `CDF(dist, x)` for `app`, the same application of a
 * symbol `d` that holds the constructor `dist` of a distribution with a
 * kernel (`distributionKernel()`); `undefined` otherwise. The point is not
 * evaluated. */
export function heldDistributionKernel(
  app: Expression
): Expression | undefined {
  if (!isFunction(app) || app.nops !== 2 || !isSymbol(app.ops[0]))
    return undefined;
  const held = app.engine.function(app.operator, [
    app.ops[0].evaluate(),
    app.ops[1],
  ]);
  return distributionKernel(held) === undefined ? undefined : held;
}

/** Digits of the bignum CDF that confirms a float discrete quantile: enough
 * to resolve a few ulps of a double `p` relative to the tail that holds it,
 * since that tail is at least `2^−53` for a double `p` below 1. */
const ACCURATE_DISCRETE_CDF_DIGITS = 30;

/** The largest `λ` of a Poisson whose float quantile is confirmed with the
 * bignum CDF: `bigGammaQ` does not check the deadline, and its cost grows
 * with `λ` (about 50 ms at `10^7`, 500 ms at `10^9`). Above it the float
 * search uses the machine kernel alone. */
const ACCURATE_POISSON_MAX_LAMBDA = 1e7;

/**
 * The bignum CDF of a discrete distribution that `discreteQuantile` uses to
 * confirm its result (`AccurateDiscreteCDF`). `kernel(k, prec)` is
 * `P(X ≤ k)` at the integer `k`, computed with `prec` digits, NaN where it
 * has no value. Each `k` is computed once.
 */
function accurateDiscreteCDF(
  kernel: (k: number, prec: number) => BigNum
): AccurateDiscreteCDF {
  const values = new Map<number, BigNum>();
  const at = (k: number): BigNum => {
    let v = values.get(k);
    if (v === undefined) {
      v = kernel(k, ACCURATE_DISCRETE_CDF_DIGITS);
      values.set(k, v);
    }
    return v;
  };
  return {
    cdf: (k) => at(k).toNumber(),
    sf: (k) => BigDecimal.ONE.sub(at(k)).toNumber(),
  };
}

/** The value of the real expression `x` as a bignum with
 * `ACCURATE_DISCRETE_CDF_DIGITS` digits, NaN when it has none. */
function accurateBignum(ce: ComputeEngine, x: Expression): BigNum {
  const v = ce._withTransientPrecision(ACCURATE_DISCRETE_CDF_DIGITS, () =>
    x.N()
  );
  if (!isNumber(v) || v.im !== 0) return BigDecimal.NAN;
  return v.bignumRe ?? ce.bignum(v.re);
}

function distributionQuantile(
  ce: ComputeEngine,
  dist: Expression,
  p: Expression,
  pv: number | undefined,
  numericApproximation: boolean
): Expression | undefined {
  const add = (a: Expression[]) => ce.function('Add', a);
  const mul = (a: Expression[]) => ce.function('Multiply', a);
  const sub = (a: Expression, b: Expression) => ce.function('Subtract', [a, b]);
  const div = (a: Expression, b: Expression) => ce.function('Divide', [a, b]);
  const neg = (a: Expression) => ce.function('Negate', [a]);
  const fn = (h: string, a: Expression[]) => ce.function(h, a);

  // A double projection of 1 can stand for a probability below 1.
  // At that boundary use the rational search even in numeric mode.
  const atTop = pv === 1 && litOrder(ce, p, ce.One) === 0;
  const rounded = pv === 1 && !atTop;
  const rational = (x: Expression) => {
    const r = asRational(x);
    if (r || !rounded || !isFiniteRealLiteral(x)) return r;
    const decimal = exactDecimalRational(x.bignumRe ?? ce.bignum(x.re));
    return Array.isArray(decimal) ? decimal : undefined;
  };

  switch (dist.operator) {
    case 'NormalDistribution': {
      const [mu, sigma] = distOps(dist);
      if (pv === 0) return ce.NegativeInfinity;
      if (atTop) return ce.PositiveInfinity;
      // μ + σ·√2·ErfInv(2p − 1)
      const inner = fn('ErfInv', [sub(mul([ce.number(2), p]), ce.One)]);
      const result = add([mu, mul([sigma, fn('Sqrt', [ce.number(2)]), inner])]);
      if (!numericApproximation || !rounded) return result;
      // Keep the digits of 1 − p through the argument of the inverse erf.
      const tail = sub(ce.One, p).evaluate().re;
      if (!(tail > 0)) return undefined;
      const working = ce.precision;
      return roundToWorkingPrecision(
        ce._withTransientPrecision(
          working + SPECIAL_FN_GUARD + Math.ceil(-Math.log10(tail)),
          () => result.N()
        ),
        working
      );
    }

    case 'UniformDistribution': {
      const [a, b] = distOps(dist);
      if (pv === 0) return a;
      if (atTop) return b;
      // a + p·(b − a)
      return add([a, mul([p, sub(b, a)])]);
    }

    case 'ExponentialDistribution': {
      const [lambda] = distOps(dist);
      if (pv === 0) return ce.Zero;
      if (atTop) return ce.PositiveInfinity;
      // −ln(1 − p)/λ
      return div(neg(fn('Ln', [sub(ce.One, p)])), lambda);
    }

    case 'BinomialDistribution': {
      const [n, p0] = distOps(dist);
      if (pv === 0) return ce.Zero;
      // The support tops out at `n`, whatever its magnitude. An exact `p`
      // below 1 can round to the double `1` (`1 − 10^-400`): it goes to the
      // exact search below, which compares `p` itself.
      if (atTop) return n;
      // A discrete quantile has no closed form. Under `.N()` (or with a
      // float operand) it is the float search of `numerics/distributions.ts`,
      // which compares the machine CDF, and a bignum CDF (`accurate`),
      // against `p` with a tolerance (`10^−14` relative to the tail, and
      // `6·10^−16` absolute above ½) so that the `Quantile(CDF(k)) = k`
      // round trip survives round-off, and can therefore give a support
      // point too low when `p` is within that tolerance above a CDF jump
      // (`Quantile(Binomial(1, 1/2), 1/2 + 10^-15)`), several points of a
      // wide distribution when `1 − p` is near `10^−15`.
      // Under `evaluate()` with
      // exact operands it is the exact search, which decides each
      // `CDF(k) ≥ p` with bigint rationals; it gives no value (the
      // application stays symbolic) for an operand that is not rational or
      // a distribution too large for it.
      if (!numericApproximation || rounded) {
        const nr = rational(n);
        const p0r = rational(p0);
        const pr = rational(p);
        if (!nr || !p0r || !pr || BigInt(nr[1]) !== 1n) return undefined;
        const k = binomialQuantileExact(
          Number(nr[0]),
          bigRational(p0r),
          bigRational(pr),
          ce._deadline
        );
        return k === undefined ? undefined : ce.number(k);
      }
      const nn = litVal(n);
      const ppv = litVal(p0);
      if (nn === undefined || ppv === undefined || pv === undefined)
        return undefined;
      // CDF(k) = I_{1−p}(n−k, k+1), as `CDF` evaluates it at a precision
      // above machine.
      const q = accurateBignum(ce, sub(ce.One, p0));
      const accurate = accurateDiscreteCDF((k, prec) =>
        k >= nn
          ? BigDecimal.ONE
          : k < 0
            ? BigDecimal.ZERO
            : bigBetaRegularized(
                ce,
                q,
                ce.bignum(nn - k),
                ce.bignum(k + 1),
                prec
              )
      );
      return ce.number(binomialQuantile(nn, ppv, pv, ce._deadline, accurate));
    }

    case 'PoissonDistribution': {
      const [lambda] = distOps(dist);
      if (pv === 0) return ce.Zero;
      // An exact `p` below 1 can round to the double `1`: it goes to the
      // exact search (see the binomial above).
      if (atTop) return ce.PositiveInfinity;
      // See the binomial above: the float search under `.N()`, the exact one
      // under `evaluate()`.
      if (!numericApproximation || rounded) {
        const lr = rational(lambda);
        const pr = rational(p);
        if (!lr || !pr) return undefined;
        const k = poissonQuantileExact(
          bigRational(lr),
          bigRational(pr),
          ce._deadline
        );
        return k === undefined ? undefined : ce.number(k);
      }
      const lv = litVal(lambda);
      if (lv === undefined || pv === undefined) return undefined;
      // CDF(k) = Q(k+1, λ).
      let accurate: AccurateDiscreteCDF | undefined;
      if (lv <= ACCURATE_POISSON_MAX_LAMBDA) {
        const l = accurateBignum(ce, lambda);
        accurate = accurateDiscreteCDF((k, prec) =>
          k < 0 ? BigDecimal.ZERO : bigGammaQ(ce, ce.bignum(k + 1), l, prec)
        );
      }
      return ce.number(poissonQuantile(lv, pv, ce._deadline, accurate));
    }

    case 'StudentTDistribution':
    case 'ChiSquareDistribution':
    case 'GammaDistribution':
    case 'FRatioDistribution':
    case 'BetaDistribution': {
      // The bottom and the top of the support.
      const t = dist.operator === 'StudentTDistribution';
      if (pv === 0) return t ? ce.NegativeInfinity : ce.Zero;
      // A `p` below 1 can round to the double `1`, and its quantile is
      // finite: the test is on the exact value.
      if (atTop)
        return dist.operator === 'BetaDistribution'
          ? ce.One
          : ce.PositiveInfinity;
      // The t distribution is symmetric about 0.
      if (t && p.isSame(ce.Half)) return ce.Zero;
      // No closed form: a numeric value only.
      if (!numericApproximation) return undefined;
      return continuousQuantileValue(ce, dist, p);
    }

    case 'GeometricDistribution':
    case 'NegativeBinomialDistribution': {
      const geometric = dist.operator === 'GeometricDistribution';
      const [n, p0] = geometric ? [ce.One, distOps(dist)[0]] : distOps(dist);
      // At p₀ = 1 the mass is all at 0.
      if (pv === 0 || (isNumber(p0) && p0.isSame(1))) return ce.Zero;
      if (atTop) {
        if (isFiniteRealLiteral(p0)) return ce.PositiveInfinity;
        return fn('Which', [
          fn('Equal', [p0, ce.One]),
          ce.Zero,
          ce.True,
          ce.PositiveInfinity,
        ]);
      }
      const nn = asSmallInteger(n);
      if (nn === null) return undefined;
      // The float search under `.N()`, the exact one under `evaluate()`, as
      // for the binomial above.
      if (!numericApproximation || rounded) {
        const p0r = rational(p0);
        const pr = rational(p);
        if (!p0r || !pr) return undefined;
        const k = geometric
          ? geometricQuantileExact(
              bigRational(p0r),
              bigRational(pr),
              ce._deadline
            )
          : negativeBinomialQuantileExact(
              nn,
              bigRational(p0r),
              bigRational(pr),
              ce._deadline
            );
        return k === undefined ? undefined : ce.number(k);
      }
      const ppv = litVal(p0);
      if (ppv === undefined || pv === undefined) return undefined;
      const k = geometric
        ? geometricQuantile(ppv, pv, ce._deadline)
        : negativeBinomialQuantile(nn, ppv, pv, ce._deadline);
      return Number.isFinite(k) ? ce.number(k) : undefined;
    }

    case 'HypergeometricDistribution': {
      const params = hypergeometricParameters(dist);
      if (params === undefined) return undefined;
      const [lo, hi] = hypergeometricSupport(...params);
      if (pv === 0) return ce.number(lo);
      if (atTop) return ce.number(hi);
      if (!numericApproximation || rounded) {
        const pr = rational(p);
        if (!pr) return undefined;
        const k = hypergeometricQuantileExact(
          ...params,
          bigRational(pr),
          ce._deadline
        );
        return k === undefined ? undefined : ce.number(k);
      }
      if (pv === undefined) return undefined;
      return ce.number(hypergeometricQuantile(...params, pv, ce._deadline));
    }
  }
  return undefined;
}

/** The most Newton steps `continuousQuantileValue` takes from the machine
 * value: each step doubles the digits, so 12 reach far past any precision
 * the engine is set to. */
const MAX_QUANTILE_NEWTON_STEPS = 12;

/**
 * The numeric quantile of a continuous distribution with no closed-form
 * quantile, at a probability `p` in `(0, 1)`, or `undefined` when a
 * parameter is not a literal or no value is found.
 *
 * At machine precision the value is the bisection of the machine kernels
 * (`continuousQuantile`). At a higher precision it is refined by Newton's
 * method, `x ← x − (CDF(x) − p)/PDF(x)`, on the closed forms of the CDF and
 * the density evaluated at that precision. The closed forms write a CDF near
 * 0 or 1 as `1 − Q` or `1 − ½·I`, so `CDF(x) − p` cancels about
 * `−log₁₀(min(p, 1 − p))` digits: the steps carry that many guard digits
 * more.
 */
function continuousQuantileValue(
  ce: ComputeEngine,
  dist: Expression,
  p: Expression
): Expression | undefined {
  const params: number[] = [];
  for (const op of distOps(dist)) {
    const v = litVal(op);
    if (v === undefined) return undefined;
    params.push(v);
  }
  const pv = litVal(p);
  if (pv === undefined) return undefined;
  // The upper tail from the exact `p`: `1 − 10^−30` rounds to the double 1.
  const qv = ce.function('Subtract', [ce.One, p]).N().re;
  const x0 = continuousQuantile(dist.operator, params, pv, qv, ce._deadline);
  if (!Number.isFinite(x0)) return undefined;
  if (!bignumPreferred(ce)) return ce.number(x0);

  const working = ce.precision;
  const tail = Math.min(pv, qv);
  const cancelled =
    tail > 0 && Number.isFinite(tail) ? Math.ceil(-Math.log10(tail)) : 0;
  const tolerance = Math.pow(10, -(working + 2));
  const value = ce._withTransientPrecision(
    working + SPECIAL_FN_GUARD + Math.max(0, cancelled),
    () => {
      let x: Expression = ce.number(x0);
      for (let i = 0; i < MAX_QUANTILE_NEWTON_STEPS; i++) {
        const F = distributionCDF(ce, dist, x, true)?.N();
        const f = distributionPDF(ce, dist, x, true)?.N();
        if (!F || !f || !isNumber(F) || !isNumber(f)) return undefined;
        const step = ce
          .function('Divide', [ce.function('Subtract', [F, p]), f])
          .N();
        if (!isNumber(step) || step.isFinite !== true) return undefined;
        x = ce.function('Subtract', [x, step]).N();
        if (!isNumber(x) || x.isFinite !== true) return undefined;
        if (Math.abs(step.re) <= tolerance * Math.abs(x.re)) return x;
      }
      return undefined;
    }
  );
  return roundToWorkingPrecision(value, working) ?? value;
}

//
// Empirical quantile of a data collection: method 7 of Hyndman and Fan, the
// default of numpy, R, Julia and Excel's `PERCENTILE.INC`. With the n data
// sorted as x₀ ≤ … ≤ xₙ₋₁, h = (n − 1)·p and l = ⌊h⌋, the quantile is
// x_l + (h − l)·(x_l₊₁ − x_l). p = 0 gives the least datum, p = 1 the
// greatest, and p = ½ the median.
//
// `Quartiles` uses another rule (Moore–McCabe), so `Quantile` at ¼ and ¾
// can differ from it; both rules are in the descriptions of the operators.
//
// The weight h − l is built from `p` with integer coefficients, so exact data
// and an exact p give an exact result; the caller evaluates or numericizes
// the returned tree. A symbolic `p` (no literal value) stays symbolic.
//
function empiricalQuantile(
  ce: ComputeEngine,
  coll: Expression,
  p: Expression,
  pv: number | undefined
): Expression | undefined {
  if (pv === undefined) return undefined; // symbolic p: no closed form
  const data = [...coll.each()];
  const n = data.length;
  // An empty sample has no order statistics — the §3.C answer for input a
  // statistic cannot read (`docs/ERROR-MODEL.md`), and what the other
  // order-based heads answer for the same sample.
  if (n === 0) return ce.NaN;

  // Every element must be a NUMBER. The sort below orders by `.re`, which is
  // `NaN` for a non-numeric element, so the comparator returns `NaN`, the sort
  // is a silent no-op, and the `pv <= 0` / `>= 1` / `n === 1` exits return
  // `sorted[0]` — handing back the element itself. For a string source (an
  // indexed collection of characters) that meant returning a CHARACTER from a
  // handler whose signature says `-> real | signed_infinity | nan`.
  //
  // The three verdicts and their ranking (ERROR > ABSENT > INERT) are the
  // ones `collectData` (`library/statistics.ts`) applies for the whole
  // statistics family, so the same sample gets the same answer from
  // `Quantile` as from `Median`:
  //
  // - A datum whose own TYPE is disjoint from `number` — a string, a
  //   character, a boolean, a nested collection — can never be a number, so
  //   it is refused. The constraint names `number`, not `real`: the value is
  //   not a number AT ALL. The `real` rejection below is for a NUMERIC datum
  //   with no finite real reading.
  // - A `NaN` datum makes the whole aggregate `NaN`, and a `Missing`
  //   datum makes it `Missing` (`Missing` is a result only, and an operator
  //   over it gives `Missing`, `docs/ERROR-MODEL.md`). It also has to be
  //   caught before the
  //   sort, which a `NaN` comparator silently leaves unordered. The signed
  //   infinities are NOT absorbed — they are ordinary points of the extended
  //   real line and sort correctly.
  // - Anything else with no literal reading yet — a valueless symbol, a
  //   numeric expression such as `Sqrt(-2)` that stays symbolic — overlaps
  //   `number`, so the application stays INERT and a later assignment or a
  //   `.N()` can still answer it.
  let absent = false;
  let missing = false;
  let inert = false;
  for (const v of data) {
    // A refused datum later in the data still gives the error, which
    // outranks an absent datum, so `Missing` is answered after the walk.
    if (isAbsentSymbol(v)) missing = true;
    else if (isAbsentValue(v)) absent = true;
    else if (!isNumber(v)) {
      // An `error` datum is exempt from the refusal: it already speaks the
      // Error channel and the engine propagates it on its own.
      if (!v.type.matches('error') && v.type.isDisjointFrom('number'))
        return dataConstraintError(ce, 'Quantile', v, 'number');
      inert = true;
    }
  }
  if (missing) return ce.Missing;
  if (absent) return ce.NaN;
  if (inert) return undefined;

  // A quantile is an order statistic and the complex numbers have no
  // canonical order — the sort below reads `.re`, which for complex data
  // would silently answer the quantile of the real parts. Reject it with
  // the same error shape the statistics operators use.
  const nonReal = nonRealDatum(data);
  if (nonReal) return nonRealDataError(ce, 'Quantile', nonReal);

  // The complex infinity `~oo` is not complex DATA — it is the single point at
  // infinity — but it has no real value either, and the real part it reports
  // is an artifact of its spelling (`ComplexInfinity` reports `Infinity`,
  // `Complex(1, Infinity)` reports `1`). The statistics kernels project it to
  // `NaN` (`realProjection`, `library/statistics-data.ts`); a sort key cannot,
  // because a `NaN` comparator silently leaves the data unsorted and hands
  // back whatever element the ranks land on. So the whole quantile is `NaN`,
  // which is what the other order statistics answer for the same sample.
  if (data.some(hasNonFiniteImaginaryPart)) return ce.NaN;

  // The order of `.re`, and the exact order when two `.re` tie or overflow:
  // `10^400` and `3·10^400` both have the `.re` `Infinity`. Two data that
  // cannot be ordered leave the quantile unevaluated.
  let undecided = false;
  const sorted = [...data].sort((a, b) => {
    const d = a.re - b.re;
    if (d !== 0 && !Number.isNaN(d)) return d;
    const order = exactOrder(a, b);
    if (order === undefined) undecided = true;
    return order ?? 0;
  });
  if (undecided) return undefined;

  // The 0-based rank h = (n − 1)·p and l = ⌊h⌋, computed by the engine so
  // that an exact p gives an exact l: the float of a rational just below an
  // integer can round up to it (p = 1 − 10⁻³⁰ is not 1).
  const h = ce.function('Multiply', [ce.number(n - 1), p]).evaluate();
  const floor = ce.function('Floor', [h]).evaluate();
  if (!isNumber(h) || !isNumber(floor) || !Number.isFinite(floor.re))
    return undefined;
  // At an order statistic the datum is the answer, also when its neighbor
  // is infinite (`0·∞` would make it `NaN`): `Quantile([1, 2, +oo], 1/2)` is
  // 2, the median. A float p makes it a float, as the interpolation does.
  const datum = (x: Expression) => floatIfFloatOperand([p], x) ?? x;
  if (floor.re >= n - 1) return datum(sorted[n - 1]);
  if (floor.re < 0) return datum(sorted[0]);
  const lo = floor.re;
  if (h.isInteger === true) return datum(sorted[lo]);
  const xa = sorted[lo];
  const xb = sorted[lo + 1];
  const t = ce.function('Subtract', [h, ce.number(lo)]).evaluate();
  // Between an infinite datum and another one, the interpolation is that
  // infinity, and between −∞ and +∞ it has no value. The test reads the
  // datum, not `.re`: a finite `10^400` has the `.re` `Infinity`. The data
  // are sorted, so an infinite `xa` is −∞ unless `xb` is +∞ too.
  const aInf = xa.isInfinity === true;
  const bInf = xb.isInfinity === true;
  if (aInf && bInf) return xa.re === xb.re ? xa : ce.NaN;
  if (aInf) return xa;
  if (bInf) return xb;
  return ce.function('Add', [
    xa,
    ce.function('Multiply', [t, ce.function('Subtract', [xb, xa])]),
  ]);
}

//
// Distribution moments — consumed by the `Mean`/`Variance`/`StandardDeviation`
// overloads in `library/statistics.ts`. Exact/symbolic construction as above.
//

/** A moment as a float when a parameter it is computed from is: `Add` drops
 * a float `0.0`, so `Mean(UniformDistribution(0.0, 4))` would be exact. */
function floatMoment(
  used: ReadonlyArray<Expression>,
  r: Expression
): Expression {
  return floatIfFloatOperand(used, r) ?? r;
}

export function distributionMean(
  ce: ComputeEngine,
  dist: Expression
): Expression | undefined {
  const r = distributionMeanExact(ce, dist);
  return r && floatMoment(distOps(dist), r);
}

function distributionMeanExact(
  ce: ComputeEngine,
  dist: Expression
): Expression | undefined {
  const mul = (a: Expression[]) => ce.function('Multiply', a);
  const div = (a: Expression, b: Expression) => ce.function('Divide', [a, b]);
  const add = (a: Expression[]) => ce.function('Add', a);
  switch (dist.operator) {
    case 'NormalDistribution':
      return distOps(dist)[0].evaluate();
    case 'BinomialDistribution':
      return mul([distOps(dist)[0], distOps(dist)[1]]).evaluate();
    case 'PoissonDistribution':
      return distOps(dist)[0].evaluate();
    case 'UniformDistribution':
      return div(
        add([distOps(dist)[0], distOps(dist)[1]]),
        ce.number(2)
      ).evaluate();
    case 'ExponentialDistribution':
      return div(ce.One, distOps(dist)[0]).evaluate();
    case 'StudentTDistribution':
      // No mean for ν ≤ 1 (the Cauchy distribution at ν = 1).
      return momentAbove(ce, distOps(dist)[0], 1, ce.Zero, ce.NaN);
    case 'ChiSquareDistribution':
      return distOps(dist)[0].evaluate();
    case 'FRatioDistribution': {
      // d₂/(d₂ − 2) for d₂ > 2; the integral diverges to +∞ below.
      const d2 = distOps(dist)[1];
      return momentAbove(
        ce,
        d2,
        2,
        div(d2, ce.function('Subtract', [d2, ce.number(2)])),
        ce.PositiveInfinity
      );
    }
    case 'GammaDistribution':
      return mul([...distOps(dist)]).evaluate();
    case 'BetaDistribution': {
      const [a, b] = distOps(dist);
      return div(a, add([a, b])).evaluate();
    }
    case 'GeometricDistribution':
    case 'NegativeBinomialDistribution': {
      // n(1 − p)/p, with n = 1 for the geometric.
      const [n, p] =
        dist.operator === 'GeometricDistribution'
          ? [ce.One, distOps(dist)[0]]
          : distOps(dist);
      return div(mul([n, ce.function('Subtract', [ce.One, p])]), p).evaluate();
    }
    case 'HypergeometricDistribution': {
      // nK/N; N = 0 forces n = K = 0, and the count is 0.
      const [n, K, N] = distOps(dist);
      if (N.is(0)) return ce.Zero;
      return div(mul([n, K]), N).evaluate();
    }
  }
  return undefined;
}

/**
 * A moment that exists only when the parameter `x` is above `bound`: `r`
 * for a literal `x > bound`, `otherwise` for a literal `x ≤ bound`
 * (`NaN` when the moment has no value, `+∞` when its integral diverges),
 * and `undefined`, a decline, when the order of `x` is not known.
 */
function momentAbove(
  ce: ComputeEngine,
  x: Expression,
  bound: number,
  r: Expression,
  otherwise: Expression
): Expression | undefined {
  const order = litOrder(ce, x, ce.number(bound));
  if (order === undefined) return undefined;
  return order === 1 ? r.evaluate() : otherwise;
}

export function distributionVariance(
  ce: ComputeEngine,
  dist: Expression
): Expression | undefined {
  const r = distributionVarianceExact(ce, dist);
  if (!r) return r;
  // Only the parameters the variance depends on: it is `σ²` for a normal.
  const used =
    dist.operator === 'NormalDistribution'
      ? distOps(dist).slice(1)
      : distOps(dist);
  return floatMoment(used, r);
}

function distributionVarianceExact(
  ce: ComputeEngine,
  dist: Expression
): Expression | undefined {
  const mul = (a: Expression[]) => ce.function('Multiply', a);
  const div = (a: Expression, b: Expression) => ce.function('Divide', [a, b]);
  const sub = (a: Expression, b: Expression) => ce.function('Subtract', [a, b]);
  const pow = (a: Expression, b: Expression) => ce.function('Power', [a, b]);
  switch (dist.operator) {
    case 'NormalDistribution':
      return pow(distOps(dist)[1], ce.number(2)).evaluate();
    case 'BinomialDistribution': {
      const [n, p] = distOps(dist);
      return mul([n, p, sub(ce.One, p)]).evaluate();
    }
    case 'PoissonDistribution':
      return distOps(dist)[0].evaluate();
    case 'UniformDistribution': {
      const [a, b] = distOps(dist);
      return div(pow(sub(b, a), ce.number(2)), ce.number(12)).evaluate();
    }
    case 'ExponentialDistribution':
      return div(ce.One, pow(distOps(dist)[0], ce.number(2))).evaluate();
    case 'StudentTDistribution': {
      // ν/(ν − 2) for ν > 2, +∞ for 1 < ν ≤ 2, and no value for ν ≤ 1,
      // where there is no mean.
      const [nu] = distOps(dist);
      if (litOrder(ce, nu, ce.One) !== 1)
        return momentAbove(ce, nu, 1, ce.NaN, ce.NaN);
      return momentAbove(
        ce,
        nu,
        2,
        div(nu, sub(nu, ce.number(2))),
        ce.PositiveInfinity
      );
    }
    case 'ChiSquareDistribution':
      return mul([ce.number(2), distOps(dist)[0]]).evaluate();
    case 'FRatioDistribution': {
      // 2d₂²(d₁ + d₂ − 2) / (d₁(d₂ − 2)²(d₂ − 4)) for d₂ > 4, +∞ for
      // 2 < d₂ ≤ 4, and no value for d₂ ≤ 2, where the mean is +∞.
      const [d1, d2] = distOps(dist);
      if (litOrder(ce, d2, ce.number(2)) !== 1)
        return momentAbove(ce, d2, 2, ce.NaN, ce.NaN);
      return momentAbove(
        ce,
        d2,
        4,
        div(
          mul([
            ce.number(2),
            pow(d2, ce.number(2)),
            sub(ce.function('Add', [d1, d2]), ce.number(2)),
          ]),
          mul([
            d1,
            pow(sub(d2, ce.number(2)), ce.number(2)),
            sub(d2, ce.number(4)),
          ])
        ),
        ce.PositiveInfinity
      );
    }
    case 'GammaDistribution': {
      const [alpha, theta] = distOps(dist);
      return mul([alpha, pow(theta, ce.number(2))]).evaluate();
    }
    case 'BetaDistribution': {
      // αβ / ((α + β)²(α + β + 1))
      const [a, b] = distOps(dist);
      const s = ce.function('Add', [a, b]);
      return div(
        mul([a, b]),
        mul([pow(s, ce.number(2)), ce.function('Add', [s, ce.One])])
      ).evaluate();
    }
    case 'GeometricDistribution':
    case 'NegativeBinomialDistribution': {
      // n(1 − p)/p², with n = 1 for the geometric.
      const [n, p] =
        dist.operator === 'GeometricDistribution'
          ? [ce.One, distOps(dist)[0]]
          : distOps(dist);
      return div(mul([n, sub(ce.One, p)]), pow(p, ce.number(2))).evaluate();
    }
    case 'HypergeometricDistribution': {
      // nK(N − K)(N − n) / (N²(N − 1)); 0 when N ≤ 1, where the count is
      // fixed.
      const [n, K, N] = distOps(dist);
      const big = litOrder(ce, N, ce.One);
      if (big === 0 || big === -1) return ce.Zero;
      return div(
        mul([n, K, sub(N, K), sub(N, n)]),
        mul([pow(N, ce.number(2)), sub(N, ce.One)])
      ).evaluate();
    }
  }
  return undefined;
}

export function distributionStandardDeviation(
  ce: ComputeEngine,
  dist: Expression
): Expression | undefined {
  const div = (a: Expression, b: Expression) => ce.function('Divide', [a, b]);
  // Normal and Exponential have elementary standard deviations (σ and 1/λ);
  // the rest are the square root of the variance form.
  switch (dist.operator) {
    case 'NormalDistribution':
      return distOps(dist)[1].evaluate();
    case 'ExponentialDistribution':
      return div(ce.One, distOps(dist)[0]).evaluate();
    default: {
      const v = distributionVariance(ce, dist);
      if (!v) return undefined;
      return floatMoment([v], ce.function('Sqrt', [v]).evaluate());
    }
  }
}
