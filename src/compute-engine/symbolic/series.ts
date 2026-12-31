import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { foldZeroProducts } from '../boxed-expression/maybe-zero.js';

import { checkDeadline } from '../../common/interruptible.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { asSmallInteger, asRational } from '../boxed-expression/numerics.js';
import { bernoulliRational } from '../numerics/bernoulli.js';
import { differentiate, isEngineAuthoredDefinition } from './derivative.js';
import { trigToExp } from './trig-rewrite.js';
import {
  removablePointCoefficients,
  removablePointSlot,
} from './removable-points.js';
import { getFunctionProperties } from '../function-properties/index.js';
import {
  exactComplexParts,
  exactZeroVerdict,
  genericZeroVerdict,
} from './contour.js';
import { BigDecimal } from '../../big-decimal/index.js';
import {
  isLibraryConstant,
  isLibraryOperator,
  libraryFunction,
  shadowsLibraryName,
  withoutReplacedOperators,
} from '../library-shadowing.js';
import { expandOrthogonalPolynomials } from './orthogonal-expansion.js';
import { isLibraryConstantName, withVariableRenamed } from './solver-utils.js';
import {
  isExactConstantExpression,
  refineExactConstants,
} from '../boxed-expression/compare.js';

//
// This module implements `Series` — symbolic Taylor expansion at a regular
// point (or an asymptotic expansion at ±∞) — together with the inert remainder
// head `BigO` and the truncation verb `Normal`.
//
// The mathematics is standard: the coefficient of `(x − x0)^k` in the Taylor
// expansion of `f` is `f⁽ᵏ⁾(x0) / k!`. Two independent engines compute these
// exact coefficients:
//
//   1. `expandViaSeeds` — a dense-coefficient power-series engine. It expands
//      structurally (Add/Multiply/Divide/Power) and, for a function `F(arg)`,
//      composes the Taylor series of `F` (obtained on demand by differentiating
//      the *unary* `F` once per order at the inner constant term — this is the
//      "seed table", generalized to every differentiable unary function) with
//      the series of `arg` (polynomial substitution). This is the standard CAS
//      approach and is fast and precise for the common primitives and their
//      compositions (`e^{sin x}`, `ln(cos x)`, …).
//
//   2. `expandByDerivative` — the always-correct fallback: iterated symbolic
//      differentiation of the whole expression, evaluating each derivative at
//      `x0`. It covers everything the seed engine punts on, notably an
//      *undeclared* `f` (whose coefficients stay symbolic — `f(0) + f′(0)x + …`,
//      itself the textbook statement).
//
// Both engines produce the *unique* Taylor coefficients, so there is no
// correctness divergence; the seed engine is simply the fast path.
//
// When a coefficient value fails to evaluate *finitely* at `x0` the Taylor
// engines above give up (return `null`); the expansion is then retried by the
// **Laurent engine** (`expandLaurent`, Phase 2), a valuation-tagged version of
// the same dense-array arithmetic. A Laurent series `t^v · (c_0 + c_1 t + …)`
// (with `v < 0` for a pole of order `−v`) has a *finite principal part*, so the
// engine can carry it exactly. This covers meromorphic singularities — a pole
// of `g/h` (`1/sin x`, `cot x`, `1/(x²(1−x))`, `tan` at `π/2`), the special
// functions `Gamma`/`Digamma`/`Zeta` at their poles (leading Laurent data from
// closed-form generating series), and poles at `±∞` (via the `t = 1/x` path).
//
// The Laurent value also carries a ramification index `d ≥ 1`, extending it to
// **Puiseux** series with fractional powers `Σ c[i]·t^{(v+i)/d}`. This covers
// algebraic branch points — `√x`, `√(sin x)`, `x^{3/2}·e^x`, `Root(g, r)`,
// `Power(g, p/r)` — where the base vanishes (or has a pole) at the expansion
// point. Coefficients may additionally carry a literal `Ln(t)` atom, giving
// **log-aware** expansions — `ln(sin x)`, `ln(x²(1+x))`, `x^x`, `log_b(g)` —
// about a zero or pole of the logarithm's argument. On the `+∞` side the log
// atom is rewritten back to `x` (`Ln(s) = −Ln(x)`), so `ln x`, `ln(x²+x)` and
// the log-gamma Stirling asymptotic of `GammaLn(x)` and `LogGamma(x)` (a
// divergent asymptotic series, its `BigO` placed at the first omitted term)
// expand there.
//
// When the retained sum is *provably equal* to the whole function (verified by
// `.simplify()`, with a `Together` fallback for rational functions), the `BigO`
// remainder is dropped — `Series(√x, x) → √x`, `Series(1/(x−2), x, 2) → …`.
//
// Genuinely intractable points still defer, leaving `Series(...)` unevaluated
// rather than returning a partial or wrong expansion: an essential singularity
// (`e^{1/x}` at 0), an irrational/symbolic exponent (`x^π`), nested or
// reciprocal logarithms (`ln(ln x)`, `1/ln x`), and a log-of-negative at `−∞`.
//
// None of these functions are reachable from simplification rules; the `Series`
// operator handler is a lazy transformation verb (like `DSolve`/`TrigExpand`),
// so the internal `.simplify()`/`.evaluate()` calls here are safe.
//

/** Highest order we will ever compute, regardless of the requested `n`. */
const MAX_SERIES_ORDER = 100;

/**
 * How many orders past `n` we compute so we can report the *next nonzero* order
 * in the `BigO` remainder (e.g. `sin` skips the even orders, so the remainder
 * after `n = 5` is `O(x⁷)`, not `O(x⁶)`). Two orders cover the usual even/odd
 * gaps; a larger window is not worth the extra (potentially blow-up-prone)
 * differentiation — a wider gap just falls back to the conservative `O(t^{n+1})`.
 */
const BIGO_LOOKAHEAD = 2;

/** A truncated power series: `coeffs[k]` is the (exact) coefficient of `t^k`. */
type Coeffs = Expression[];

function factorialBig(k: number): bigint {
  let r = 1n;
  for (let i = 2n; i <= BigInt(k); i++) r *= i;
  return r;
}

// ─────────────────────────────────────────────────────────────────────────
//  Dense coefficient-array arithmetic (all truncated to order W = length − 1)
// ─────────────────────────────────────────────────────────────────────────

/**
 * Whether the coefficient `c` is 0: `true` when it is proved 0, `false` when
 * it is proved not 0, `undefined` when neither is proved.
 *
 * The coefficients are built without evaluation, and `evaluate()` does not
 * expand a power of a sum. So at x0 = 1 + √2 the constant coefficient of
 * x² − 3 − 2√2 is `(1 + √2)² − 3 − 2√2`, at x0 = 1 + π the constant
 * coefficient of x² − (1 + π)² is `(1 + π)² − 1 − 2π − π²`, and at x0 = π/2
 * the constant coefficient of x − π/2 is `π/2 − π/2`. Each one is 0, but it
 * is not the number 0. Read as a value that is not 0, such a coefficient makes
 * a pole look like a regular point, and a zero of order m look like a zero
 * of lower order.
 *
 * A number literal is decided by its value. A symbol is read as not 0. A
 * function of an unknown (a parameter such as `a`) is decided for generic
 * values of the unknown (`genericZeroVerdict()`), for which an expansion in a
 * parameter is valid. At x0 = 2, the constant coefficient of
 * `(x + c)·(x − c) − 4 + c²` is `(2 + c)·(2 − c) − 4 + c²`, which is 0. A
 * constant is decided by `exactZeroVerdict()`.
 *
 * During a call of `computeSeries()`, the verdicts are kept in the state of
 * that call (`ZeroTests`). A constant that calls only operators of the
 * standard library, and that is proved finite and not 0 by the enclosures of
 * its parts (`provedFiniteNonzero()`), is not evaluated. A constant with a
 * host call or an impure call (`Random()`), or a symbol whose value has one,
 * goes to `exactZeroVerdict()` at each test, as it does outside such a call,
 * and its verdict is not kept: the enclosure of a host call would run its
 * host code, a host operator that does not state its purity is pure by
 * default (`isPure`) although its value can change between two calls
 * (`host-handler-changes.ts`), and a draw must be made at each test.
 */
export function zeroVerdict(c: Expression): boolean | undefined {
  if (isNumber(c)) return c.isSame(0);
  if (!isFunction(c)) return false;
  const tests = activeZeroTests;
  if (c.unknowns.length > 0) {
    if (!callsOnlyPureLibraryOperators(c, new Set())) return false;
    return tests
      ? cachedByStructure(tests.verdicts, c, () => genericZeroVerdict(c))
      : genericZeroVerdict(c);
  }
  if (!tests || !c.isPure || !callsOnlyPureLibraryOperators(c, new Set()))
    return exactZeroVerdict(c);
  return cachedByStructure(tests.verdicts, c, () =>
    provedFiniteNonzero(c, tests) ? false : exactZeroVerdict(c)
  );
}

/**
 * Whether `c` is proved 0 (`zeroVerdict()`). The assembly of a result uses
 * this test to drop terms, so a coefficient that is an unfolded 0, such as
 * `sin(1)² + cos(1)² − 1`, is dropped at every call. The result does not
 * depend on the constants that the engine tested before.
 *
 * The test evaluates the coefficient. So it tests only a coefficient that
 * runs no host code and draws no random value: each call in it, and in the
 * value of each symbol it reads (`a := 1` in `sin(a) − sin(1)`), is a pure
 * call of an operator that the standard library defines
 * (`callsOnlyPureLibraryOperators()`). Another coefficient is not tested, and
 * stays in the result as it is: a host operator that does not state its
 * purity is pure by default (`isPure` is true), but its host code must not
 * run more often than the expression asks, and a value that draws must not
 * be drawn more often either.
 */
function isKnownZero(c: Expression): boolean {
  if (c.isSame(0)) return true;
  if (!c.isPure || !callsOnlyPureLibraryOperators(c, new Set())) return false;
  return zeroVerdict(c) === true;
}

/** An interval `[lo, hi]` that holds the exact value of a real constant. */
type Enclosure = [BigDecimal, BigDecimal];

/** Values computed for constants, in lists by `hash`. An entry matches a
 * constant by `isSame()`, so two nodes with the same structure share it. */
type StructureCache<T> = Map<number, { e: Expression; value: T }[]>;

/**
 * The state of the zero tests during one call of `computeSeries()`. The
 * call creates it and drops it when it returns (`activeZeroTests`), so no
 * verdict is kept from one call to the next: a coefficient that is an
 * unfolded 0 is tested, and dropped, at every call.
 *
 * In one call, the engines and the assembly test the same constants more
 * than once: the valuation of a Laurent value (`trueVal()`) and the test for
 * a pole (`reciprocalC()`) read the same constant term, and the assembly of
 * a Laurent value reads the coefficients past the cut twice. Each verdict is
 * computed once in the call.
 *
 * Most coefficients are not 0, and `exactZeroVerdict()` evaluates each one
 * before it computes an enclosure. The coefficients of one expansion are
 * built from a few constants (`sin(1)` and `cos(1)` in each coefficient of
 * `e^x·sin(x + 1)`). So `provedFiniteNonzero()` computes the enclosure of
 * each such constant once in the call, and decides most coefficients from
 * these enclosures, with no evaluation.
 */
interface ZeroTests {
  /** The result of `zeroVerdict()` for each constant tested in the call. */
  verdicts: StructureCache<boolean | undefined>;
  /** The enclosure of each constant computed in the call (`enclosureOf()`),
   * or `undefined` when the constant has none (a complex value, an
   * operator with no error bound). */
  enclosures: StructureCache<Enclosure | undefined>;
}

/** The state of the zero tests of the `computeSeries()` call that runs, or
 * `undefined` outside such a call. */
let activeZeroTests: ZeroTests | undefined;

/** Whether the expansion that runs must hold on both sides of the point: a
 * `Series` at a finite point, and `laurentData()` with `below` set. The
 * expansion at ±∞ (in `s` at `s = 0⁺`) and `laurentData()` without `below`
 * keep the expansion for `t > 0` (`puiseuxPower()`, `lnLaurent()`). */
let bothSides = false;

/** The value in `cache` for the constant `e`. When there is none, it is
 * computed by `compute()` and put in `cache`. */
function cachedByStructure<T>(
  cache: StructureCache<T>,
  e: Expression,
  compute: () => T
): T {
  const hit = cache.get(e.hash)?.find((entry) => entry.e.isSame(e));
  if (hit) return hit.value;
  const value = compute();
  const bucket = cache.get(e.hash);
  if (bucket) bucket.push({ e, value });
  else cache.set(e.hash, [{ e, value }]);
  return value;
}

/**
 * Whether the constant `e` is proved to be finite and not 0, with no
 * evaluation. `false` means that this test did not decide, not that `e` is 0.
 *
 * A product, a quotient, a negation, a square root, and a power with an exact
 * finite number-literal exponent, are finite and not 0 when each operand is
 * finite and not 0. A sum is decided from the enclosures of its terms
 * (`sumExcludesZero()`). Another constant (`sin(1)`, `π`, `ln 2`) is decided
 * by its enclosure (`enclosureOf()`): an enclosure is finite, and one that
 * excludes 0 proves that the value is not 0.
 */
function provedFiniteNonzero(e: Expression, tests: ZeroTests): boolean {
  // Only an exact number literal is decided by its value: the evaluation of
  // a product or a power of machine floats can underflow to 0 (`2^(-2000.5)`
  // evaluates to 0), and the verdict must agree with the evaluation.
  if (isNumber(e)) return e.isExact && e.isFinite === true && !e.isSame(0);
  if (isFunction(e)) {
    switch (e.operator) {
      case 'Negate':
      case 'Multiply':
      case 'Divide':
      case 'Sqrt':
        return e.ops.every((op) => provedFiniteNonzero(op, tests));
      case 'Power':
        if (isNumber(e.op2) && e.op2.isExact && e.op2.isFinite === true)
          return provedFiniteNonzero(e.op1, tests);
        break;
      case 'Add': {
        const sum = sumExcludesZero(e.ops, tests);
        if (sum !== undefined) return sum;
        break;
      }
    }
  }
  const enclosure = enclosureOf(e, tests);
  return enclosure !== undefined && excludesZero(enclosure);
}

function excludesZero([lo, hi]: Enclosure): boolean {
  return lo.gt(0) || hi.lt(0);
}

/**
 * Whether the sum of `terms` is proved not 0 by the enclosures of its
 * factors. Each term is read as `(p/q)·a`, with a rational number `p/q` and
 * a product `a` of constants (`a` is 1 for a rational term). With `Q` the
 * least common multiple of the denominators `q`, the sum has the sign of
 * `Σ (p·Q/q)·a`. The enclosure of this sum is computed from the enclosures
 * of the factors of each `a`. A big decimal times an integer is exact. The
 * sum of two big decimals is exact when the lowest digit of one operand and
 * the highest digit of the other are at most 10,000 decimal places apart
 * (`maxExactGap()` in `big-decimal.ts`; past that gap the smaller operand is
 * replaced by one unit at the limit). So each scaled end must be 0 or
 * between 10⁻⁴⁰⁰⁰ and 10⁴⁰⁰⁰ in magnitude (`exactlySummable()`): two such
 * values are at most about 8,000 places apart, and so is each partial sum
 * with the next end. Then the enclosure holds the exact value, and the sum
 * is not 0 when its enclosure excludes 0. `undefined` when a term is not of
 * this form, when a factor has no enclosure, or when an end is outside that
 * range.
 */
function sumExcludesZero(
  terms: ReadonlyArray<Expression>,
  tests: ZeroTests
): boolean | undefined {
  const parts: [bigint, bigint, Enclosure][] = [];
  let lcm = 1n;
  for (const term of terms) {
    const part = rationalTimesEnclosure(term, tests);
    if (part === undefined) return undefined;
    parts.push(part);
    const q = part[1];
    lcm = (lcm / gcdBig(lcm, q)) * q;
  }
  // The precision sets only the gap limits of `add()`: in the range of
  // `exactlySummable()` every sum below is exact at any precision.
  const prec = terms.length > 0 ? terms[0].engine.precision : 0;
  let lo = BigDecimal.ZERO;
  let hi = BigDecimal.ZERO;
  for (const [p, q, [termLo, termHi]] of parts) {
    const k = new BigDecimal((p * lcm) / q);
    const a = termLo.mul(k);
    const b = termHi.mul(k);
    if (!exactlySummable(a) || !exactlySummable(b)) return undefined;
    if (p >= 0n) {
      lo = lo.add(a, prec);
      hi = hi.add(b, prec);
    } else {
      lo = lo.add(b, prec);
      hi = hi.add(a, prec);
    }
  }
  return excludesZero([lo, hi]);
}

const EXACT_SUM_MIN = new BigDecimal('1e-4000');
const EXACT_SUM_MAX = new BigDecimal('1e4000');

/** Whether `x` is 0 or between 10⁻⁴⁰⁰⁰ and 10⁴⁰⁰⁰ in magnitude, so that its
 * sum with another such value is exact (`sumExcludesZero()`). */
function exactlySummable(x: BigDecimal): boolean {
  if (x.isZero()) return true;
  const magnitude = x.abs();
  return magnitude.gt(EXACT_SUM_MIN) && magnitude.lt(EXACT_SUM_MAX);
}

/** The term `t` as `[p, q, enclosure of a]`, where `t = (p/q)·a`, `q > 0`,
 * and `a` is a product of constants that each have an enclosure; or
 * `undefined` when `t` is not of this form. */
function rationalTimesEnclosure(
  t: Expression,
  tests: ZeroTests
): [bigint, bigint, Enclosure] | undefined {
  let p = 1n;
  let q = 1n;
  let enclosure: Enclosure = [BigDecimal.ONE, BigDecimal.ONE];
  let factors: ReadonlyArray<Expression> = [t];
  if (isFunction(t, 'Negate')) {
    p = -1n;
    factors = [t.op1];
  }
  if (isFunction(factors[0], 'Multiply')) factors = factors[0].ops;
  for (const factor of factors) {
    if (isNumber(factor)) {
      const r = asRational(factor);
      if (r === undefined) return undefined;
      p *= BigInt(r[0]);
      q *= BigInt(r[1]);
      continue;
    }
    const e = enclosureOf(factor, tests);
    if (e === undefined) return undefined;
    enclosure = multiplyEnclosures(enclosure, e);
  }
  if (q < 0n) [p, q] = [-p, -q];
  return [p, q, enclosure];
}

/** The enclosure of the product of two values from their enclosures: the
 * smallest and the largest of the four products of the ends. The products of
 * big decimals are exact. */
function multiplyEnclosures(
  [aLo, aHi]: Enclosure,
  [bLo, bHi]: Enclosure
): Enclosure {
  const products = [aLo.mul(bLo), aLo.mul(bHi), aHi.mul(bLo), aHi.mul(bHi)];
  let lo = products[0];
  let hi = products[0];
  for (const x of products) {
    if (x.lt(lo)) lo = x;
    if (x.gt(hi)) hi = x;
  }
  return [lo, hi];
}

function gcdBig(a: bigint, b: bigint): bigint {
  if (a < 0n) a = -a;
  if (b < 0n) b = -b;
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

/**
 * The enclosure of the exact real constant `e` at the first precision of
 * `refineExactConstants()`, computed from `e` as it is, with no evaluation.
 * `undefined` when `e` is not an exact constant expression or has no
 * enclosure. The enclosures are kept in `tests` for the rest of the call.
 */
function enclosureOf(e: Expression, tests: ZeroTests): Enclosure | undefined {
  return cachedByStructure(tests.enclosures, e, () =>
    isExactConstantExpression(e)
      ? refineExactConstants([e], ([bounds]) => bounds)
      : undefined
  );
}

/** Whether every call in `e`, and in the value of each symbol that `e`
 * reads, is a pure call of an operator that the standard library defines.
 * The value of a symbol is tested too because `isPure` of a node does not
 * follow the values of the symbols it reads: `Round(r)` with `r := Random()`
 * is pure by `isPure`, and its value changes at each evaluation (ROADMAP
 * CE-657). A symbol with no value passes: `zeroVerdict()` does not evaluate
 * a coefficient that has an unknown. A value that the host declared as a
 * function is computed by this read, once, as the evaluation would compute
 * it. `seen` holds the nodes and symbols already visited, so a node that the
 * expression uses at several places is visited once, and a value that reads
 * its own symbol ends the walk. */
export function callsOnlyPureLibraryOperators(
  e: Expression,
  seen: Set<Expression> = new Set()
): boolean {
  if (seen.has(e)) return true;
  seen.add(e);
  if (isSymbol(e)) {
    const value = e.valueDefinition?.value;
    return value === undefined || callsOnlyPureLibraryOperators(value, seen);
  }
  if (!isFunction(e)) return true;
  if (e.operatorDefinition?._standardLibrary !== true || e.isPure !== true)
    return false;
  return e.ops.every((op) => callsOnlyPureLibraryOperators(op, seen));
}

/** `c`, or the number 0 when `c` is proved 0 (`zeroVerdict()`). The value of
 * a function at a point is read from the point: `ln(b0)` at an unfolded zero
 * `b0` evaluates to a finite-looking `Ln(…)`, and `ln(0)` evaluates to `−∞`,
 * which is read as a singularity. */
function foldZeroCoeff(ce: ComputeEngine, c: Expression): Expression {
  return !c.isSame(0) && zeroVerdict(c) === true ? ce.Zero : c;
}

/**
 * Whether `f` holds a library `Hypergeometric2F1` whose argument is a real
 * number `≥ 1`, or is not finite, at the expansion point `x0`. At 1 the
 * function has a branch point (its series runs in `(1 − z)^(c − a − b)`,
 * with logarithms for an integer `c − a − b`), and past it lies the cut, so
 * the derivatives there are not Taylor coefficients (`₂F₁(1, 1; 3; z)` about
 * `z = 1`). An exact argument that is not a number literal (`π`) is decided
 * by its numeric value. An argument with no value at `x0` (NaN or not finite
 * after substitution, as `1/x` or `(1 − cos x)/x²` at 0) also declines, even
 * when its limit is inside the disk.
 */
function holdsHypergeometricOnCut(
  f: Expression,
  x: string,
  x0: Expression
): boolean {
  return f.getSubexpressions('Hypergeometric2F1').some((h) => {
    if (
      !isFunction(h) ||
      !isLibraryOperator(h, 'Hypergeometric2F1', { calculus: true }) ||
      h.nops !== 4 ||
      !h.ops[3].has(x)
    )
      return false;
    const at = h.ops[3].subs({ [x]: x0 });
    const z = at.evaluate();
    if (isNumber(z) && z.im === 0 && z.re >= 1) return true;
    const zN = at.N();
    if (zN.isNaN === true || zN.isFinite === false) return true;
    return isNumber(zN) && zN.im === 0 && zN.re >= 1;
  });
}

/** The longest terminating `Hypergeometric2F1` that is written out as a
 * polynomial. */
const MAX_TERMINATING_DEGREE = 64;

/**
 * `f` with each terminating `Hypergeometric2F1(a, b; c; z)` (`a` or `b` a
 * non-positive integer `−n`) written as its polynomial
 * `Σₖ₌₀ⁿ (a)ₖ(b)ₖ/((c)ₖ k!) zᵏ` (DLMF 15.2.4), so that the expansion about
 * any point is exact. `undefined` when a `c` that is a non-positive integer
 * `−m` meets a series that does not terminate at a degree `≤ m`: the function
 * is not defined there (the library's evaluation gives NaN), and the
 * expansion declines.
 */
function expandTerminatingHypergeometrics(
  ce: ComputeEngine,
  f: Expression,
  x: string
): Expression | undefined {
  if (!isFunction(f)) return f;
  let changed = false;
  const ops: Expression[] = [];
  for (const op of f.ops) {
    const r = expandTerminatingHypergeometrics(ce, op, x);
    if (r === undefined) return undefined;
    if (r !== op) changed = true;
    ops.push(r);
  }
  const g = changed ? ce.function(f.operator, ops) : f;
  if (
    !isLibraryOperator(f, 'Hypergeometric2F1', { calculus: true }) ||
    ops.length !== 4 ||
    !f.has(x)
  )
    return g;
  const [a, b, c, z] = ops;
  const isNonPositiveInteger = (e: Expression): boolean => {
    const k = asSmallInteger(e);
    return k !== null && k <= 0;
  };
  const degrees = [a, b]
    .filter(isNonPositiveInteger)
    .map((e) => -(asSmallInteger(e) as number));
  const n = degrees.length === 0 ? Infinity : Math.min(...degrees);
  if (isNonPositiveInteger(c) && n > -(asSmallInteger(c) as number))
    return undefined;
  if (n > MAX_TERMINATING_DEGREE) return g;
  const terms: Expression[] = [];
  let coeff: Expression = ce.One;
  for (let k = 0; k <= n; k++) {
    terms.push(
      k === 0
        ? ce.One
        : ce.function('Multiply', [
            coeff,
            ce.function('Power', [z, ce.number(k)]),
          ])
    );
    if (k < n)
      coeff = ce
        .function('Divide', [
          ce.function('Multiply', [
            coeff,
            ce.function('Add', [a, ce.number(k)]),
            ce.function('Add', [b, ce.number(k)]),
          ]),
          ce.function('Multiply', [
            ce.function('Add', [c, ce.number(k)]),
            ce.number(k + 1),
          ]),
        ])
        .evaluate();
  }
  return ce.function('Add', terms);
}

/** Whether `e` holds an `Add` or a `Subtract` at any depth. */
function holdsSum(e: Expression): boolean {
  if (!isFunction(e)) return false;
  if (e.operator === 'Add' || e.operator === 'Subtract') return true;
  return e.ops.some(holdsSum);
}

/**
 * Whether `val` holds a `Derivative` of a library function that the table of
 * derivatives does not know. `Apply(Derivative(₂F₁, 0, 0, 0, 1), 1, 1, 3, 1)`
 * is not the coefficient of `(x − 1)` in `₂F₁(1, 1; 3; x)`: the series about
 * `x = 1` runs in `(1 − x)^(c − a − b)` and logarithms, so that derivative is a
 * pole, and the engine cannot tell a pole from a value it has no rule for.
 * The Taylor engines decline. A function the engine does not define (`f`)
 * keeps its symbolic coefficients `f(0) + f′(0) x + …`.
 */
function holdsInertLibraryDerivative(val: Expression): boolean {
  return val
    .getSubexpressions('Derivative')
    .some(
      (d) =>
        isFunction(d) && isEngineAuthoredDefinition(d.op1, { calculus: true })
    );
}

/**
 * Whether the constant value `val` (the value of a function or of one of its
 * derivatives at the expansion point) divides by a value that is not proved
 * to be not 0 (`zeroVerdict()`), or applies a function with a branch point
 * at 0 (a root, a power with an exponent that is not an integer, a
 * logarithm) to such a value. `1/(x² − 3 − 2√2)` at x = 1 + √2 evaluates to
 * `1/((1 + √2)² − 3 − 2√2)`, which reads as finite but is `1/0`. Such a value
 * is a singularity: the Taylor engines must decline, and the Laurent engine
 * then expands the function. Only an operand that holds a sum is tested: an
 * operand without a sum that is 0 folds to the number 0 when `val` is
 * evaluated, and the value is then infinite or NaN.
 */
function hasHiddenSingularity(val: Expression): boolean {
  const notProvedNonzero = (e: Expression): boolean =>
    holdsSum(e) && zeroVerdict(e) !== false;
  const singularAt = (e: Expression): boolean => {
    if (!isFunction(e)) return false;
    const op = e.operator;
    if (op === 'Divide') return notProvedNonzero(e.op2);
    if (op === 'Power') {
      const k = asSmallInteger(e.op2);
      return (k === null || k < 0) && notProvedNonzero(e.op1);
    }
    if (op === 'Sqrt' || op === 'Root' || op === 'Ln' || op === 'Log')
      return notProvedNonzero(e.op1);
    return false;
  };
  if (!holdsSum(val)) return false;
  if (singularAt(val)) return true;
  return val
    .getSubexpressions('')
    .some((sub) => sub !== val && singularAt(sub));
}

function zeroCoeffs(ce: ComputeEngine, W: number): Coeffs {
  return Array.from({ length: W + 1 }, () => ce.Zero);
}

function constCoeffs(ce: ComputeEngine, value: Expression, W: number): Coeffs {
  const c = zeroCoeffs(ce, W);
  c[0] = value;
  return c;
}

// Zero operands are pruned throughout: the engine does not reliably fold
// `0·symbolic` (a `0·∞` guard), so composing with a series that has many zero
// coefficients would otherwise accumulate huge unfolded `0·X` trees.

function addC(ce: ComputeEngine, a: Coeffs, b: Coeffs): Coeffs {
  return a.map((ai, i) => {
    if (ai.isSame(0)) return b[i];
    if (b[i].isSame(0)) return ai;
    return ce.function('Add', [ai, b[i]]);
  });
}

function scaleC(ce: ComputeEngine, k: Expression, a: Coeffs): Coeffs {
  return a.map((ai) =>
    ai.isSame(0) ? ce.Zero : ce.function('Multiply', [k, ai])
  );
}

function mulC(ce: ComputeEngine, a: Coeffs, b: Coeffs, W: number): Coeffs {
  const c = zeroCoeffs(ce, W);
  for (let i = 0; i <= W; i++) {
    const terms: Expression[] = [];
    for (let j = 0; j <= i; j++) {
      if (a[j].isSame(0) || b[i - j].isSame(0)) continue;
      terms.push(ce.function('Multiply', [a[j], b[i - j]]));
    }
    c[i] =
      terms.length === 0
        ? ce.Zero
        : terms.length === 1
          ? terms[0]
          : ce.function('Add', terms);
  }
  return c;
}

function powIntC(
  ce: ComputeEngine,
  base: Coeffs,
  k: number,
  W: number
): Coeffs {
  let result = constCoeffs(ce, ce.One, W);
  for (let i = 0; i < k; i++) result = mulC(ce, result, base, W);
  return result;
}

/**
 * Compose `A(w)` where `A` is given by `outer` (coefficients in `w`) and `w` is
 * a series with *zero constant term*. Evaluated by Horner, truncated to order W.
 */
function composeC(
  ce: ComputeEngine,
  outer: Coeffs,
  w: Coeffs,
  W: number
): Coeffs {
  let result = constCoeffs(ce, outer[W] ?? ce.Zero, W);
  for (let k = W - 1; k >= 0; k--) {
    result = mulC(ce, result, w, W);
    result = addC(ce, result, constCoeffs(ce, outer[k] ?? ce.Zero, W));
  }
  return result;
}

/** Compose an outer coefficient series with an arbitrary inner series (its
 * constant term is subtracted first so the composition variable vanishes at
 * `t = 0`). */
function composeOuter(
  ce: ComputeEngine,
  outer: Coeffs,
  inner: Coeffs,
  W: number
): Coeffs {
  const w = inner.slice();
  w[0] = ce.Zero;
  // Fast path: when the inner series is the identity `t` (the argument is
  // exactly the expansion variable), `A(t) = outer` — skip the Horner loop.
  if (w[1]?.isSame(1) && w.every((c, i) => i === 1 || c.isSame(0)))
    return outer.slice(0, W + 1);
  return composeC(ce, outer, w, W);
}

// ─────────────────────────────────────────────────────────────────────────
//  Seed table: Taylor coefficients of a unary function around a point
// ─────────────────────────────────────────────────────────────────────────

/**
 * The exact Taylor coefficients `F⁽ᵏ⁾(b0)/k!` of a unary function `F` around the
 * point `b0`, computed by differentiating the single-variable `F` symbolically.
 * Returns `null` if `F` cannot be differentiated or is singular at `b0`.
 */
/** The hyperbolic functions, whose special values (`cosh 0 = 1`, `sinh 0 = 0`)
 * the engine does not reduce under `evaluate`. Their derivatives are cheap via
 * the derivative table, but a residual `cosh(0)`-style value is reduced by
 * rewriting it to exponential form (`e^0 = 1`) — see `unaryTaylor`. */
const HYPERBOLIC = new Set(['Sinh', 'Cosh', 'Tanh', 'Sech', 'Csch', 'Coth']);

const ALGEBRAIC_OPS = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Divide',
  'Power',
  'Root',
  'Sqrt',
  'Square',
]);

/**
 * Whether `val`, the value of a function or of one of its derivatives at the
 * expansion point, makes the Taylor engines decline: an invalid value, a
 * genuine singularity (pole, essential singularity, a division by the
 * number 0 that a parameter keeps unevaluated) or an unresolved `0^e`
 * indeterminate. An unknown symbolic value (`f(0)` for an undeclared `f`)
 * reports `isFinite === false` yet is not infinite, and is kept.
 */
function isUnusableTaylorValue(val: Expression): boolean {
  return (
    !val.isValid ||
    val.isNaN === true ||
    val.isInfinity === true ||
    hasIndeterminateZeroPower(val) ||
    dividesByZero(val) ||
    hasHiddenSingularity(val) ||
    holdsInertLibraryDerivative(val)
  );
}

/**
 * Whether `val` holds a `Divide` by the number 0. The evaluation folds
 * `1/0` to `ComplexInfinity`, but it keeps `√a/0` when `a` is a parameter
 * whose value can be 0, and such a value reports neither infinite nor NaN.
 * The derivative of `√(a·x)` at `x = 0` is `√a/0`: a branch point.
 */
function dividesByZero(val: Expression): boolean {
  const isDivideByZero = (e: Expression): boolean =>
    isFunction(e, 'Divide') && e.op2.isSame(0);
  return (
    isDivideByZero(val) || val.getSubexpressions('Divide').some(isDivideByZero)
  );
}

/** True when `e` is built only from numbers, symbols and `ALGEBRAIC_OPS`. */
function isAlgebraicIn(e: Expression): boolean {
  if (!isFunction(e)) return true;
  return ALGEBRAIC_OPS.has(e.operator) && e.ops.every(isAlgebraicIn);
}

/**
 * Taylor coefficients of `F = op(v)` around `b0`, by integrating the series of
 * `F'` term by term: `c0 = F(b0)` and `c(k+1) = d(k)/(k+1)`.
 *
 * Differentiating `F` W times is exponential in W when `F'` is a different
 * function (the unsimplified k-th derivative of `Arctan` is a rational
 * function that grows with k), whereas the series of `F'` costs a few
 * coefficient products. Applies only when `F'` is built from algebraic
 * operators (`Arctan`, `Arcsin`, `Arsinh`, `Ln`, …). A `F'` that calls another
 * function (`Sin`/`Cos` are each other's derivative, `Exp` its own) keeps the
 * derivative loop, which also keeps this from recursing into `unaryTaylor`.
 * Returns `null` (the caller falls back to the loop) when `F'` cannot be
 * expanded or `F(b0)` is not a usable value.
 */
function integrateDerivativeTaylor(
  ce: ComputeEngine,
  g: Expression,
  v: string,
  b0: Expression,
  W: number
): Coeffs | null {
  // `Sqrt`'s derivative calls `Sqrt`, which would recurse forever
  if (W < 1 || (isFunction(g) && ALGEBRAIC_OPS.has(g.operator))) return null;
  checkDeadline(ce._deadlineFrame);
  const gd = differentiate(g, v);
  if (gd === undefined) return null;
  const fp = gd.canonical;
  if (!isAlgebraicIn(fp)) return null;

  const c0 = g.subs({ [v]: b0 }).evaluate();
  if (isUnusableTaylorValue(c0)) return null;

  const d = expandViaSeeds(fp, v, b0, ce, W - 1);
  if (!d) return null;

  const coeffs: Coeffs = [ce.function('Divide', [c0, ce.One])];
  for (let k = 0; k < W; k++) {
    checkDeadline(ce._deadlineFrame);
    // Evaluated, as the derivative loop evaluates each value: the products
    // of `expandViaSeeds` are left as written (`0.64(-0.5 - 0.5)`)
    const dk = d[k]?.evaluate();
    if (!dk || isUnusableTaylorValue(dk)) return null;
    coeffs.push(ce.function('Divide', [dk, ce.number(k + 1)]));
  }
  return coeffs;
}

function unaryTaylor(
  ce: ComputeEngine,
  op: string,
  b0: Expression,
  W: number
): Coeffs | null {
  // A plain (non-wildcard) symbol that does not occur in `b0`. A leading
  // underscore would collide with the `_` hole convention in the
  // differentiation machinery, so it must be avoided.
  b0 = foldZeroCoeff(ce, b0);
  const v = ce.temporaryName('s', b0, op);
  const reduceHyp = HYPERBOLIC.has(op);
  let g: Expression = ce.function(op, [ce.symbol(v)]).canonical;
  const integrated = integrateDerivativeTaylor(ce, g, v, b0, W);
  if (integrated) return integrated;
  const coeffs: Coeffs = [];
  for (let k = 0; k <= W; k++) {
    checkDeadline(ce._deadlineFrame);
    let val = g.subs({ [v]: b0 }).evaluate();
    // The engine leaves e.g. `cosh(0)` unreduced; force it through the
    // exponential form so the coefficient is a clean number.
    if (reduceHyp && !isNumber(val)) val = trigToExp(val).evaluate();
    if (!val || isUnusableTaylorValue(val)) return null;
    coeffs.push(ce.function('Divide', [val, ce.number(factorialBig(k))]));
    if (k < W) {
      const gd = differentiate(g, v);
      if (gd === undefined) return null;
      g = gd.canonical;
      if (g.isSame(0)) {
        for (let j = k + 1; j <= W; j++) coeffs.push(ce.Zero);
        break;
      }
    }
  }
  return coeffs;
}

/** The binomial series coefficients of `(base)^a` around `base0 ≠ 0`, i.e. the
 * Taylor coefficients `C(a,k)·base0^{a−k}` of `y^a` around `base0`. */
function powerOuter(
  ce: ComputeEngine,
  a: Expression,
  base0: Expression,
  W: number
): Coeffs | null {
  if (zeroVerdict(base0) !== false) return null; // branch point — Phase 2
  const outer: Coeffs = [];
  for (let k = 0; k <= W; k++) {
    // C(a,k) = ∏_{i=0}^{k-1} (a − i) / k!
    const factors: Expression[] = [];
    for (let i = 0; i < k; i++)
      factors.push(ce.function('Subtract', [a, ce.number(i)]));
    const binom =
      factors.length === 0
        ? ce.One
        : ce.function('Divide', [
            ce.function('Multiply', factors),
            ce.number(factorialBig(k)),
          ]);
    const pow = ce.function('Power', [
      base0,
      ce.function('Subtract', [a, ce.number(k)]),
    ]);
    const c = ce.function('Multiply', [binom, pow]).evaluate();
    if (!c.isValid || c.isFinite === false) return null;
    outer.push(c);
  }
  return outer;
}

/** Reciprocal `1/b` of a series `b` with nonzero constant term. */
function reciprocalC(ce: ComputeEngine, b: Coeffs, W: number): Coeffs | null {
  const b0 = b[0];
  if (zeroVerdict(b0) !== false) return null; // pole — Phase 2
  // Taylor of 1/y around b0: a_k = (−1)^k / b0^{k+1}
  const outer: Coeffs = [];
  for (let k = 0; k <= W; k++) {
    const num = k % 2 === 0 ? ce.One : ce.NegativeOne;
    const c = ce
      .function('Divide', [num, ce.function('Power', [b0, ce.number(k + 1)])])
      .evaluate();
    if (!c.isValid || c.isFinite === false) return null;
    outer.push(c);
  }
  return composeOuter(ce, outer, b, W);
}

// ─────────────────────────────────────────────────────────────────────────
//  Seed engine: structural expansion + composition
// ─────────────────────────────────────────────────────────────────────────

function expandViaSeeds(
  expr: Expression,
  x: string,
  x0: Expression,
  ce: ComputeEngine,
  W: number
): Coeffs | null {
  checkDeadline(ce._deadlineFrame);

  if (isNumber(expr)) return constCoeffs(ce, expr, W);

  if (isSymbol(expr)) {
    if (expr.symbol === x) {
      const c = zeroCoeffs(ce, W);
      c[0] = x0;
      if (W >= 1) c[1] = ce.One;
      return c;
    }
    // A symbol independent of x (a constant or free parameter).
    return constCoeffs(ce, expr, W);
  }

  if (!isFunction(expr)) return null;

  // A subexpression independent of x is a constant coefficient.
  if (!expr.has(x)) return constCoeffs(ce, expr, W);

  const op = expr.operator;
  const ops = expr.ops;

  // The named cases are the series of the library operators. A call bound
  // to a user definition of a library name takes the default path, which
  // differentiates the call as `D` does.
  switch (isLibraryOperator(expr, op, { calculus: true }) ? op : '') {
    case 'Add': {
      let acc = zeroCoeffs(ce, W);
      for (const t of ops) {
        const s = expandViaSeeds(t, x, x0, ce, W);
        if (!s) return null;
        acc = addC(ce, acc, s);
      }
      return acc;
    }
    case 'Negate': {
      const s = expandViaSeeds(ops[0], x, x0, ce, W);
      return s ? scaleC(ce, ce.NegativeOne, s) : null;
    }
    case 'Subtract': {
      const a = expandViaSeeds(ops[0], x, x0, ce, W);
      const b = expandViaSeeds(ops[1], x, x0, ce, W);
      if (!a || !b) return null;
      return addC(ce, a, scaleC(ce, ce.NegativeOne, b));
    }
    case 'Multiply': {
      let acc = constCoeffs(ce, ce.One, W);
      for (const t of ops) {
        const s = expandViaSeeds(t, x, x0, ce, W);
        if (!s) return null;
        acc = mulC(ce, acc, s, W);
      }
      return acc;
    }
    case 'Divide': {
      const a = expandViaSeeds(ops[0], x, x0, ce, W);
      const b = expandViaSeeds(ops[1], x, x0, ce, W);
      if (!a || !b) return null;
      const r = reciprocalC(ce, b, W);
      return r ? mulC(ce, a, r, W) : null;
    }
    case 'Power':
      return powerSeries(expr, x, x0, ce, W);
    case 'Root': {
      const m = asSmallInteger(ops[1]);
      if (m === null || m === 0) return null;
      const bs = expandViaSeeds(ops[0], x, x0, ce, W);
      if (!bs) return null;
      const outer = powerOuter(ce, ce.number(1).div(ce.number(m)), bs[0], W);
      return outer ? composeOuter(ce, outer, bs, W) : null;
    }
    default: {
      // A special function at a point where the closed form of its
      // derivative is `0/0` (`K′(m)` at `m = 0`): the coefficients come from
      // its series there (`removablePointCoefficients()`).
      const slot = removablePointSlot(expr);
      if (slot !== undefined && ops.every((o, i) => i === slot || !o.has(x))) {
        const inner = expandViaSeeds(ops[slot], x, x0, ce, W);
        if (!inner) return null;
        const outer = removablePointCoefficients(
          expr,
          foldZeroCoeff(ce, inner[0]),
          W
        );
        if (outer) return composeOuter(ce, outer, inner, W);
        if (ops.length !== 1) return null;
        const unary = unaryTaylor(ce, op, inner[0], W);
        return unary ? composeOuter(ce, unary, inner, W) : null;
      }
      if (ops.length === 1) {
        const inner = expandViaSeeds(ops[0], x, x0, ce, W);
        if (!inner) return null;
        const outer = unaryTaylor(ce, op, inner[0], W);
        return outer ? composeOuter(ce, outer, inner, W) : null;
      }
      return null;
    }
  }
}

function powerSeries(
  expr: Expression,
  x: string,
  x0: Expression,
  ce: ComputeEngine,
  W: number
): Coeffs | null {
  if (!isFunction(expr)) return null;
  const [base, expo] = expr.ops;
  const baseHasX = base.has(x);
  const expHasX = expo.has(x);

  if (!baseHasX && !expHasX) return constCoeffs(ce, expr, W);

  if (baseHasX && !expHasX) {
    const bs = expandViaSeeds(base, x, x0, ce, W);
    if (!bs) return null;
    const k = asSmallInteger(expo);
    if (k !== null && k >= 0) return powIntC(ce, bs, k, W);
    if (k !== null && k < 0) {
      const p = powIntC(ce, bs, -k, W);
      return reciprocalC(ce, p, W);
    }
    // Non-integer constant exponent: binomial series around base0 ≠ 0.
    const outer = powerOuter(ce, expo, bs[0], W);
    return outer ? composeOuter(ce, outer, bs, W) : null;
  }

  // The exponent depends on x: base^{expo} = exp(expo·ln base). For base = e
  // this is just exp(expo) — use it directly, since `ln(e)` does not reduce to
  // 1 in the engine and would pollute the coefficients. The base 0 has no
  // logarithm.
  if (!baseHasX && zeroVerdict(base) === true) return null;
  const g0 = base.isSame(ce.E)
    ? expo
    : ce.function('Multiply', [expo, ce.function('Ln', [base])]);
  const inner = expandViaSeeds(g0, x, x0, ce, W);
  if (!inner) return null;
  const outer = unaryTaylor(ce, 'Exp', inner[0], W);
  return outer ? composeOuter(ce, outer, inner, W) : null;
}

// ─────────────────────────────────────────────────────────────────────────
//  Fallback engine: iterated differentiation of the whole expression
// ─────────────────────────────────────────────────────────────────────────

/**
 * True when a coefficient value contains an unresolved `0^e` power. Such a
 * term is an indeterminate the engine declined to decide (e.g. `0^{π−1}` from
 * differentiating `x^π` at 0) — it reports neither NaN nor infinite, yet is
 * not a usable value, so the expansion must defer. A genuinely symbolic
 * coefficient (`f(0)` for an undeclared `f`) contains no zero-base power and
 * is unaffected.
 */
function hasIndeterminateZeroPower(val: Expression): boolean {
  const isZeroPower = (e: Expression): boolean =>
    isFunction(e, 'Power') && e.op1.isSame(0);
  return isZeroPower(val) || val.getSubexpressions('Power').some(isZeroPower);
}

/**
 * Iterated differentiation of `expr` with respect to `varName`, evaluating each
 * derivative at `at`. `resolve` supplies a value when the value from direct
 * substitution is not usable (`isUnusableTaylorValue()`; used for the ±∞
 * expansion, where a coefficient is a limit).
 * Returns `null` (defer) on a genuine singularity.
 */
function expandByDerivative(
  expr: Expression,
  varName: string,
  at: Expression,
  ce: ComputeEngine,
  W: number,
  resolve?: (g: Expression, k: number) => Expression | null
): Coeffs | null {
  let g = expr.canonical;
  const coeffs: Coeffs = [];
  for (let k = 0; k <= W; k++) {
    checkDeadline(ce._deadlineFrame);
    let val: Expression | undefined = g.subs({ [varName]: at }).evaluate();
    if (!val || isUnusableTaylorValue(val)) {
      val = resolve ? (resolve(g, k) ?? undefined) : undefined;
      if (!val) return null;
    }
    coeffs.push(ce.function('Divide', [val, ce.number(factorialBig(k))]));
    if (k < W) {
      const gd = differentiate(g, varName);
      if (gd === undefined) return null;
      g = gd.canonical;
      if (g.isSame(0)) {
        for (let j = k + 1; j <= W; j++) coeffs.push(ce.Zero);
        break;
      }
    }
  }
  return coeffs;
}

// ─────────────────────────────────────────────────────────────────────────
//  Assembly
// ─────────────────────────────────────────────────────────────────────────

/** True if `expr` is a polynomial in `x` (so a finite expansion is exact). */
function isPolynomialInVar(expr: Expression, x: string): boolean {
  if (isNumber(expr)) return true;
  if (isSymbol(expr)) return true;
  if (!isFunction(expr)) return false;
  const op = expr.operator;
  if (op === 'Add' || op === 'Multiply' || op === 'Subtract' || op === 'Negate')
    return expr.ops.every((o) => isPolynomialInVar(o, x));
  if (op === 'Power') {
    const k = asSmallInteger(expr.ops[1]);
    return k !== null && k >= 0 && isPolynomialInVar(expr.ops[0], x);
  }
  return !expr.has(x);
}

/**
 * The coefficient `c` of a retained term, evaluated, so that the products
 * and sums that the coefficient arithmetic builds are folded: `π·π·π·(−1/π²)`
 * is `−π`. A coefficient that does not pass the test of `isKnownZero()` (a
 * host call or an impure call) stays as it is: its evaluation would run host
 * code or draw a value that the expression does not ask for. The caller runs
 * in the value shield of the `Series` handler, so a symbol of the formula
 * keeps its name.
 */
function foldRetainedCoeff(c: Expression): Expression {
  if (isNumber(c) || isSymbol(c)) return c;
  if (!c.isPure || !callsOnlyPureLibraryOperators(c, new Set())) return c;
  return c.evaluate();
}

/**
 * The term `c·pw` of a result, for a coefficient `c` and a basis power `pw`.
 * A negative power with a coefficient other than 1 is written as a quotient,
 * `c/t^k`, so that a pole term reads as the same expression parsed from
 * `−π²/(3z)`, not as the product `−1/3 · 1/z · π²`. With the coefficient 1,
 * the term is the power `pw` itself (`x^(-3)`).
 */
function retainedTerm(
  ce: ComputeEngine,
  c: Expression,
  pw: Expression
): Expression {
  if (c.isSame(1)) return pw;
  if (isFunction(pw, 'Divide') && pw.op1.isSame(1))
    return ce.function('Divide', [c, pw.op2]);
  if (isFunction(pw, 'Power') && isNumber(pw.op2) && pw.op2.isNegative)
    return ce.function('Divide', [
      c,
      ce.function('Power', [pw.op1, pw.op2.neg()]),
    ]);
  return ce.function('Multiply', [c, pw]);
}

/**
 * Build the result expression from the coefficient array. `power(k)` produces
 * the k-th basis expression (`(x − x0)^k`, or `x^{−k}` at ∞). `exact` is true
 * when the expansion is known to terminate (a polynomial), in which case no
 * `BigO` remainder is emitted.
 */
function assemble(
  ce: ComputeEngine,
  coeffs: Coeffs,
  n: number,
  W: number,
  power: (k: number) => Expression,
  exact: boolean
): Expression {
  const terms: Expression[] = [];
  for (let k = 0; k <= n && k < coeffs.length; k++) {
    const c = foldRetainedCoeff(coeffs[k]);
    if (isKnownZero(c)) continue;
    if (k === 0) {
      terms.push(c);
    } else {
      terms.push(retainedTerm(ce, c, power(k)));
    }
  }

  if (!exact) {
    // The BigO remainder is at the next nonzero order past n; if none is found
    // within the lookahead window, fall back to the conservative O(t^{n+1}).
    let m = n + 1;
    for (let k = n + 1; k <= W && k < coeffs.length; k++) {
      if (!isKnownZero(foldRetainedCoeff(coeffs[k]))) {
        m = k;
        break;
      }
    }
    terms.push(ce.function('BigO', [power(m)]));
  }

  if (terms.length === 0) return ce.Zero;
  return terms.length === 1 ? terms[0] : ce.function('Add', terms);
}

// ─────────────────────────────────────────────────────────────────────────
//  Laurent engine (valuation-tagged coefficient arithmetic)
// ─────────────────────────────────────────────────────────────────────────
//
// A `Laurent` value is `t^v · (c[0] + c[1]·t + …)`: `c[i]` is the (exact)
// coefficient of `t^{v+i}`, and `v` (which may be negative) is the index of the
// first stored coefficient. `hi` is the highest power for which the coefficient
// is *complete* — every power `p ≤ hi` is fully known; powers above `hi` are
// unknown (they become the `BigO` remainder). A regular expansion has `hi = W`;
// an expansion whose data is reliable only up to some order (e.g. a Stirling
// asymptotic expansion at infinity, or a polygamma pole expansion, where each
// differentiation consumes one order) has a smaller `hi`, and that boundary
// propagates through the arithmetic so the remainder is never overstated.

// A `Laurent` carries a ramification index `d ≥ 1` so it can represent
// **Puiseux** series (fractional powers): `Σ c[i]·t^{(v+i)/d}`. `v` and `hi`
// are in *numerator units* (the represented power of `t` is `p/d`). An ordinary
// (integer-power) Laurent series has `d = 1`; every legacy constructor sets it.
interface Laurent {
  v: number;
  d: number;
  c: Coeffs;
  hi: number;
}

function gcdInt(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a || 1;
}

function lcmInt(a: number, b: number): number {
  return (a / gcdInt(a, b)) * b;
}

/** Re-express `L` over the common denominator `D` (a multiple of `L.d`): the
 * powers are stretched by `k = D/d`, with `k−1` zeros inserted between the
 * stored coefficients. A no-op when `L.d === D`. */
function withDenom(ce: ComputeEngine, L: Laurent, D: number): Laurent {
  if (L.d === D) return L;
  const k = D / L.d;
  const c: Coeffs = [];
  for (let i = 0; i < L.c.length; i++) {
    if (i > 0) for (let z = 0; z < k - 1; z++) c.push(ce.Zero);
    c.push(L.c[i]);
  }
  return { v: L.v * k, d: D, c, hi: L.hi * k };
}

/** Coefficient of `t^{p/d}` in `L` (Zero outside the stored window); `p` is in
 * numerator units. */
function coeffAt(ce: ComputeEngine, L: Laurent, p: number): Expression {
  const i = p - L.v;
  return i >= 0 && i < L.c.length ? L.c[i] : ce.Zero;
}

/** The valuation (lowest power with a nonzero coefficient), or `null` if every
 * stored coefficient is zero, or when the first coefficient that is not
 * proved 0 is not proved nonzero either (`zeroVerdict()`): the valuation is
 * then not known, and each caller declines. */
function trueVal(L: Laurent): number | null {
  for (let i = 0; i < L.c.length; i++) {
    const zero = zeroVerdict(L.c[i]);
    if (zero === true) continue;
    return zero === false ? L.v + i : null;
  }
  return null;
}

/** The lowest power whose coefficient is not proved 0, or `null` if every
 * stored coefficient is proved 0. It is a lower bound of the valuation. */
function lowestPossibleVal(L: Laurent): number | null {
  for (let i = 0; i < L.c.length; i++)
    if (zeroVerdict(L.c[i]) !== true) return L.v + i;
  return null;
}

function lConst(ce: ComputeEngine, value: Expression, W: number): Laurent {
  return { v: 0, d: 1, c: constCoeffs(ce, value, W), hi: W };
}

/** A Taylor series (valuation ≥ 0) as a Laurent value. */
function lFromTaylor(c: Coeffs, hi: number): Laurent {
  return { v: 0, d: 1, c, hi };
}

/** A Laurent value with valuation ≥ 0 as a dense Taylor array of length W+1. */
function laurentToTaylor(ce: ComputeEngine, L: Laurent, W: number): Coeffs {
  const c: Coeffs = [];
  for (let k = 0; k <= W; k++) c.push(coeffAt(ce, L, k));
  return c;
}

function addLaurent(
  ce: ComputeEngine,
  a: Laurent,
  b: Laurent,
  W: number
): Laurent {
  const D = lcmInt(a.d, b.d);
  a = withDenom(ce, a, D);
  b = withDenom(ce, b, D);
  const Wn = W * D; // numerator-unit bound
  const v = Math.min(a.v, b.v);
  const c: Coeffs = [];
  for (let p = v; p <= Wn; p++) {
    const ai = coeffAt(ce, a, p);
    const bi = coeffAt(ce, b, p);
    c.push(
      ai.isSame(0) ? bi : bi.isSame(0) ? ai : ce.function('Add', [ai, bi])
    );
  }
  return { v, d: D, c, hi: Math.min(a.hi, b.hi) };
}

function scaleLaurent(ce: ComputeEngine, k: Expression, a: Laurent): Laurent {
  return {
    v: a.v,
    d: a.d,
    c: a.c.map((ai) =>
      ai.isSame(0) ? ce.Zero : ce.function('Multiply', [k, ai])
    ),
    hi: a.hi,
  };
}

function mulLaurent(
  ce: ComputeEngine,
  a: Laurent,
  b: Laurent,
  W: number
): Laurent {
  const D = lcmInt(a.d, b.d);
  a = withDenom(ce, a, D);
  b = withDenom(ce, b, D);
  const Wn = W * D; // numerator-unit bound
  const v = a.v + b.v;
  const len = Math.max(0, Wn - v + 1);
  const terms: Expression[][] = Array.from({ length: len }, () => []);
  for (let i = 0; i < a.c.length; i++) {
    if (a.c[i].isSame(0)) continue;
    for (let j = 0; j < b.c.length; j++) {
      if (b.c[j].isSame(0)) continue;
      const idx = i + j + (a.v + b.v) - v; // = i + j
      if (idx >= len) break; // powers only grow with j
      terms[idx].push(ce.function('Multiply', [a.c[i], b.c[j]]));
    }
  }
  const c = terms.map((t) =>
    t.length === 0 ? ce.Zero : t.length === 1 ? t[0] : ce.function('Add', t)
  );
  // Completeness: power p is complete iff every needed a_i (i ≤ p − val(b)) is
  // known (p ≤ a.hi + val(b)) and every needed b_j is known (p ≤ b.hi + val(a)).
  // A lower bound of a valuation gives a lower `hi`, which is safe.
  // An operand whose stored coefficients are all proved 0 (`sin t − t` in a
  // window of 2) can start right after its last complete power.
  const la = Math.min(lowestPossibleVal(a) ?? Infinity, a.hi + 1);
  const lb = Math.min(lowestPossibleVal(b) ?? Infinity, b.hi + 1);
  const hi = Math.min(a.hi + lb, b.hi + la, Wn);
  return { v, d: D, c, hi };
}

/** Termwise derivative `d/dt` of a Laurent value: `Σ cᵢ t^{v+i}` →
 * `Σ (v+i)·cᵢ t^{v+i−1}`. Each differentiation consumes one order of
 * reliability (`hi` drops by 1). Used for the polygamma ladder
 * (ψ⁽ᵐ⁾ = dᵐ/dtᵐ ψ), where the pole data of `Digamma` generates the rest. */
function diffLaurent(ce: ComputeEngine, a: Laurent): Laurent {
  // Only used by the polygamma ladder, whose seeds are integer-power (d = 1).
  console.assert(a.d === 1, 'diffLaurent: fractional (Puiseux) input');
  const c = a.c.map((ci, i) => {
    const p = a.v + i;
    if (p === 0 || ci.isSame(0)) return ce.Zero;
    return ce.function('Multiply', [ce.number(p), ci]);
  });
  return { v: a.v - 1, d: 1, c, hi: a.hi - 1 };
}

function powLaurent(
  ce: ComputeEngine,
  base: Laurent,
  k: number,
  W: number
): Laurent {
  let result = lConst(ce, ce.One, W);
  for (let i = 0; i < k; i++) result = mulLaurent(ce, result, base, W);
  return result;
}

/** `1/b` to upper power `W`. The caller must have expanded `b` to a high enough
 * order that its unit part reaches `W + val(b)` (see `reciprocalOfExpr`). */
function reciprocalLaurent(
  ce: ComputeEngine,
  b: Laurent,
  W: number
): Laurent | null {
  const m = trueVal(b);
  if (m === null) return null; // 1/0
  // Unit part U (a series in `s = t^{1/d}`, U[0] = coeff of t^{m/d} ≠ 0).
  // `1/b = t^{-m/d}·(1/U)`, and to reach integer power W (numerator W·d) in the
  // result we need 1/U to index W·d + m.
  const targetIdx = Math.max(0, W * b.d + m);
  const U: Coeffs = [];
  for (let k = 0; k <= targetIdx; k++) U.push(coeffAt(ce, b, m + k));
  const recU = reciprocalC(ce, U, targetIdx);
  if (!recU) return null;
  return { v: -m, d: b.d, c: recU, hi: Math.min(b.hi - 2 * m, W * b.d) };
}

// ─────────────────────────────────────────────────────────────────────────
//  Special-function pole data
// ─────────────────────────────────────────────────────────────────────────
//
// Closed-form leading Laurent data for the meromorphic special functions,
// computed from their generating series so the coefficients stay exact and
// symbolic. The pole *location* is gated on the analytic-property store's
// `Poles` record (the same store `residue`/`applyPoleOverride` consult); the
// coefficient *data* lives here, because the store records only the pole set,
// not Laurent coefficients.

const SPECIAL_POLE_FNS = new Set([
  'Gamma',
  'Digamma',
  'Trigamma',
  'PolyGamma',
  'Zeta',
]);

/** Confirm `point` is a recorded pole of `op` per the analytic-property store. */
function isRecordedPole(
  ce: ComputeEngine,
  op: string,
  point: Expression
): boolean {
  // The polygamma ladder ψ⁽ᵐ⁾ shares ψ's pole set exactly (differentiation
  // introduces no new poles); the store records the set under `Digamma`.
  if (op === 'Trigamma' || op === 'PolyGamma') op = 'Digamma';
  const poles = getFunctionProperties(ce, op)?.poles;
  if (!poles) return false;
  try {
    return ce.function('Element', [point, poles]).evaluate().valueOf() === true;
  } catch {
    return false;
  }
}

/** `ζ(k)` in its exact evaluated form: `π²/6`-style closed forms for even
 * `k` (exact `Zeta` evaluation via Bernoulli rationals), symbolic `Zeta(k)`
 * for odd `k`. */
function zetaAt(ce: ComputeEngine, k: number): Expression {
  return ce.function('Zeta', [ce.number(k)]).evaluate();
}

/** The generalized harmonic number `Hₙ⁽ˢ⁾ = Σ_{m=1}^{n} 1/mˢ` as an exact
 * rational expression. */
function harmonicExpr(ce: ComputeEngine, n: number, s: number): Expression {
  if (n === 0) return ce.Zero;
  const terms: Expression[] = [];
  for (let m = 1; m <= n; m++)
    terms.push(
      ce.function('Divide', [ce.One, ce.number(BigInt(m) ** BigInt(s))])
    );
  return (terms.length === 1 ? terms[0] : ce.function('Add', terms)).evaluate();
}

/**
 * Taylor coefficients `g₀ … g_W` of `Γ(1+u)` via the exp-of-log recurrence
 * `k·gₖ = Σ_{j=1}^{k} sⱼ·g_{k−j}` with `s₁ = −γ`, `sⱼ = (−1)ʲ ζ(j)` (j ≥ 2)
 * — the log-derivative form of `Γ(1+u) = exp(−γu + Σ_{k≥2} (−1)^k ζ(k)/k·uᵏ)`.
 * Exact, and far cheaper than generic symbolic series composition of the
 * `exp` (the previous implementation, which cost seconds per order).
 */
function gammaShiftCoeffs(ce: ComputeEngine, W: number): Coeffs {
  const s: Expression[] = [ce.Zero, ce.symbol('EulerGamma').neg()];
  for (let j = 2; j <= W; j++)
    s.push(j % 2 === 0 ? zetaAt(ce, j) : zetaAt(ce, j).neg());
  const g: Coeffs = [ce.One];
  for (let k = 1; k <= W; k++) {
    const terms: Expression[] = [];
    for (let j = 1; j <= k; j++) {
      if (s[j].isSame(0) || g[k - j].isSame(0)) continue;
      terms.push(ce.function('Multiply', [s[j], g[k - j]]));
    }
    const sum =
      terms.length === 0
        ? ce.Zero
        : terms.length === 1
          ? terms[0]
          : ce.function('Add', terms);
    g.push(ce.function('Divide', [sum, ce.number(k)]).evaluate());
  }
  return g;
}

/** Series-divide Taylor coefficients by the linear factor `(u − j)`, `j ≠ 0`:
 * `b_k = −(1/j)·Σ_{i=0}^{k} a_i/j^{k−i}` (exact convolution). */
function divideByLinear(ce: ComputeEngine, a: Coeffs, j: number): Coeffs {
  const b: Coeffs = [];
  for (let k = 0; k < a.length; k++) {
    const terms: Expression[] = [];
    for (let i = 0; i <= k; i++) {
      if (a[i].isSame(0)) continue;
      terms.push(
        ce.function('Divide', [a[i], ce.number(BigInt(j) ** BigInt(k - i))])
      );
    }
    const sum =
      terms.length === 0
        ? ce.Zero
        : terms.length === 1
          ? terms[0]
          : ce.function('Add', terms);
    b.push(ce.function('Divide', [sum, ce.number(-j)]).evaluate());
  }
  return b;
}

/**
 * Leading Laurent data of a recognized special function `op` about its pole at
 * `point`, returned as a `Laurent` in the local variable `t = x − point`, or
 * `null` when `point` is not a pole of `op`. Coefficients are exact/symbolic
 * (using `EulerGamma`, `Pi`, `Zeta(k)`).
 */
function specialLaurent(
  ce: ComputeEngine,
  op: string,
  point: Expression,
  W: number
): Laurent | null {
  if (point.im !== 0) return null;
  // ψ₁ = dψ/dx: differentiate the Digamma pole data (the PolyGamma general
  // order goes through `polygammaLaurent` from its own `expandLaurent` case).
  if (op === 'Trigamma') return polygammaLaurent(ce, 1, point, W);
  if (!isRecordedPole(ce, op, point)) return null;

  if (op === 'Zeta') {
    // ζ(s) = 1/(s−1) + Σ_{k≥0} (−1)^k·γ_k/k!·(s−1)^k (DLMF 25.2.4), where γ_k
    // is the k-th Stieltjes constant and γ_0 is Euler's constant. The engine
    // has `StieltjesGamma(k)` as an exact symbolic constant, so every order of
    // the Laurent series is available. Its numeric evaluation covers orders up
    // to `STIELTJES_MAX_ORDER` (30, `numerics/stieltjes.ts`): past that order,
    // the series is still exact, but `N()` leaves the constant symbolic.
    if (point.re !== 1) return null;
    const c: Coeffs = [ce.One, ce.symbol('EulerGamma')];
    let factorial = 1n;
    for (let k = 1; k <= W; k++) {
      factorial *= BigInt(k);
      const gk = withoutReplacedOperators(ce, () =>
        libraryFunction(ce, 'StieltjesGamma', [ce.number(k)])
      );
      if (gk === undefined) return null;
      c.push(
        ce
          .function('Divide', [
            k % 2 === 0 ? gk : gk.neg(),
            ce.number(factorial),
          ])
          .evaluate()
      );
    }
    return { v: -1, d: 1, c, hi: W };
  }

  const re = point.re;
  if (!Number.isInteger(re) || re > 0) return null;
  const n = -re;

  if (op === 'Gamma') {
    // Γ(−n+u) = (1/u)·R(u) with R(u) = Γ(1+u)/∏_{j=1}^{n}(u−j): the exact
    // Γ(1+u) Taylor coefficients divided by each linear factor in turn.
    // R(0) = (−1)ⁿ/n! ≠ 0, so R is analytic. Laurent powers −1..W.
    let R = gammaShiftCoeffs(ce, W + 1);
    for (let j = 1; j <= n; j++) R = divideByLinear(ce, R, j);
    return { v: -1, d: 1, c: R, hi: W };
  }

  if (op === 'Digamma') {
    // ψ(−n+u) = −1/u + (−γ + Hₙ) + Σ_{k≥1} ((−1)^{k+1} ζ(k+1) + Hₙ⁽ᵏ⁺¹⁾)·uᵏ
    // — from ψ(x) = ψ(1+x+n) − Σ_{j=0}^{n} 1/(x+j) and the ψ(1+u) Taylor
    // series; verified at 30 digits with mpmath (n = 0, 1, 3).
    const c: Coeffs = [
      ce.NegativeOne,
      ce
        .function('Add', [
          ce.symbol('EulerGamma').neg(),
          harmonicExpr(ce, n, 1),
        ])
        .evaluate(),
    ];
    for (let k = 1; k <= W; k++) {
      const zk = k % 2 === 1 ? zetaAt(ce, k + 1) : zetaAt(ce, k + 1).neg();
      c.push(ce.function('Add', [zk, harmonicExpr(ce, n, k + 1)]).evaluate());
    }
    return { v: -1, d: 1, c, hi: W };
  }

  return null;
}

/**
 * Laurent data of the order-`m` polygamma ψ⁽ᵐ⁾ about a (recorded) pole of ψ:
 * the `Digamma` data differentiated termwise `m` times. Each differentiation
 * consumes one reliable order, so the base expansion is computed `m` orders
 * deeper. `m = 0` is ψ itself.
 */
function polygammaLaurent(
  ce: ComputeEngine,
  m: number,
  point: Expression,
  W: number
): Laurent | null {
  const base = specialLaurent(
    ce,
    'Digamma',
    point,
    Math.min(W + m, MAX_SERIES_ORDER)
  );
  if (!base) return null;
  let L = base;
  for (let i = 0; i < m; i++) L = diffLaurent(ce, L);
  return L;
}

/** Compose a Laurent outer series (in `u`) with an inner composition variable
 * `w` of valuation ≥ 1 (so `u = w`). Handles the common case `w = t` (identity)
 * directly; otherwise substitutes term by term (negative powers via reciprocal). */
function composeSpecial(
  ce: ComputeEngine,
  outer: Laurent,
  w: Laurent,
  W: number
): Laurent | null {
  // Fast path: `w` is exactly the monomial `t` (arg is the plain shifted
  // variable) — the outer series already IS the answer in `t`. In numerator
  // units the monomial `t` has valuation `w.d`.
  const wv = trueVal(w);
  if (
    wv === w.d &&
    coeffAt(ce, w, w.d).isSame(1) &&
    w.c.every((c, i) => i === w.d - w.v || c.isSame(0))
  )
    return outer;

  if (wv === null || wv < 1) return null; // composition variable must vanish
  let result = lConst(ce, ce.Zero, W);
  for (let p = outer.v; p <= outer.hi; p++) {
    const cp = coeffAt(ce, outer, p);
    if (cp.isSame(0)) continue;
    let wp: Laurent | null;
    if (p >= 0) wp = powLaurent(ce, w, p, W);
    else wp = reciprocalLaurent(ce, powLaurent(ce, w, -p, W), W);
    if (!wp) return null;
    result = addLaurent(ce, result, scaleLaurent(ce, cp, wp), W);
  }
  return { ...result, hi: Math.min(result.hi, outer.hi) };
}

// ─────────────────────────────────────────────────────────────────────────
//  Laurent structural expansion
// ─────────────────────────────────────────────────────────────────────────

/** The numerator (`undefined` for 1) and the denominator of the quotient of
 * entire functions that each pole-carrying trig/hyperbolic function is equal
 * to (`cot a = cos a / sin a`). */
const POLE_QUOTIENT: ReadonlyMap<
  string,
  readonly [numerator: string | undefined, denominator: string]
> = new Map([
  ['Tan', ['Sin', 'Cos']],
  ['Cot', ['Cos', 'Sin']],
  ['Sec', [undefined, 'Cos']],
  ['Csc', [undefined, 'Sin']],
  ['Tanh', ['Sinh', 'Cosh']],
  ['Coth', ['Cosh', 'Sinh']],
  ['Sech', [undefined, 'Cosh']],
  ['Csch', [undefined, 'Sinh']],
]);

/** A call of the library operator `Tan`, `Cot`, `Sec`, `Csc`, or of one of
 * their hyperbolic counterparts, as a quotient of entire functions, whose
 * poles are the zeros of the denominator. `undefined` for another expression,
 * and when the current scope gives one of the names of the quotient another
 * definition: `unaryTaylor()` expands a call by its name in that scope. */
export function asPoleQuotient(e: Expression): Expression | undefined {
  if (!isFunction(e) || e.nops !== 1) return undefined;
  const quotient = POLE_QUOTIENT.get(e.operator);
  if (!quotient || !isLibraryOperator(e, e.operator, { calculus: true }))
    return undefined;
  const ce = e.engine;
  const [numerator, denominator] = quotient;
  const shadowed = (name: string) =>
    shadowsLibraryName(ce, name, { calculus: true });
  if (shadowed('Divide') || shadowed(denominator)) return undefined;
  if (numerator && shadowed(numerator)) return undefined;
  return ce.function('Divide', [
    numerator ? ce.function(numerator, [e.op1]) : ce.One,
    ce.function(denominator, [e.op1]),
  ]);
}

/** `1/subExpr` as a Laurent value. Detects the denominator's valuation `m`; for
 * a pole (`m > 0`) it re-expands the denominator to order `W + 2m` so the unit
 * reciprocal has enough terms to be exact to power `W`. */
function reciprocalOfExpr(
  sub: Expression,
  x: string,
  x0: Expression,
  ce: ComputeEngine,
  W: number
): Laurent | null {
  const probe = expandLaurent(sub, x, x0, ce, W);
  if (!probe) return null;
  const m = trueVal(probe);
  if (m === null) return null; // sub ≡ 0
  // A log-carrying leading coefficient (e.g. `1/ln x`) has no Laurent
  // reciprocal — defer.
  if (coeffAt(ce, probe, m).has(x)) return null;
  if (m <= 0) return reciprocalLaurent(ce, probe, W);
  const Wb = Math.min(W + 2 * m, MAX_SERIES_ORDER);
  const boosted = Wb === W ? probe : expandLaurent(sub, x, x0, ce, Wb);
  if (!boosted) return null;
  return reciprocalLaurent(ce, boosted, W);
}

/** A literal *non-integer* rational exponent `p/r` (reduced, `r > 0`, `r ≤ 12`),
 * or `null` for an integer, an irrational/symbolic exponent, or a denominator
 * beyond the cap. */
function asSmallNonIntegerRational(
  expo: Expression
): { p: number; r: number } | null {
  const rat = asRational(expo);
  if (!rat) return null;
  let p = Number(rat[0]);
  let r = Number(rat[1]);
  if (!Number.isFinite(p) || !Number.isFinite(r) || r === 0) return null;
  if (r < 0) {
    p = -p;
    r = -r;
  }
  if (r === 1) return null; // integer — handled elsewhere
  if (r > 12) return null; // ramification cap
  return { p, r };
}

/**
 * Whether the Puiseux step `(t^m·U)^{p/r} = t^{m·p/r}·U^{p/r}` of
 * `puiseuxPower()` holds for `t < 0` too. `bs` is the expansion of the base,
 * `m` its valuation and `U0` its leading coefficient. The step always holds
 * for `t > 0`.
 *
 * With an even `r`, `u^{p/r}` and `t^{m·p/r}` are principal powers. For
 * `t < 0` and a real `U0 ≠ 0`, `t^m·U` has the argument `π·(m − 2k)` with
 * `k = ⌊m/2⌋` when `U0 > 0` and `k = ⌈m/2⌉` when `U0 < 0`, so the two sides
 * differ by the factor `e^{2iπ·k·p/r}`: the step holds when `k·p/r` is an
 * integer. `√(x²)` (`k·p/r = 1/2`) is `|x|`, not `x`; `√(x⁴)` is `x²`; `√x`
 * (`k = 0`) holds; `√(−x)` (`k = 1`) is `√|x|`, not `i·√x`.
 *
 * With an odd `r`, the engine takes the real root of a negative real number
 * (`(−8)^{1/3} = −2`), which is multiplicative on the reals: the step holds
 * when the base is real for every real `t` (`realBase`, `isRealAlongAxis()`).
 *
 * When `U0 < 0`, `U` stays on the negative real axis, the cut of `u^{p/r}`,
 * only when the base is real for every real `t` and has no fractional power:
 * `√(−x⁴ + i·x⁵)` crosses the cut at `x = 0`. The coefficients of the window
 * do not show a term of a higher order that is not real (`√(−1 − i·x²⁰)`). A
 * leading coefficient that is not a real number of known sign, and a base
 * with a fractional power (`bs.d > 1`) that vanishes at the point, do not
 * hold.
 */
function puiseuxHoldsBelow(
  realBase: boolean,
  bs: Laurent,
  m: number,
  U0: Expression,
  p: number,
  r: number
): boolean {
  const positive = U0.isPositive === true;
  if (!positive && U0.isNegative !== true) return false;
  const real = bs.d === 1 && realBase;
  if (!positive && !real) return false;
  if (m === 0) return true;
  if (bs.d !== 1) return false;
  if (r % 2 !== 0) return real;
  const k = positive ? Math.floor(m / 2) : Math.ceil(m / 2);
  return (k * p) % r === 0;
}

/**
 * Puiseux expansion of `base^{p/r}` (`r ≥ 2`) about `x0`. Factors the base as
 * `G = t^{m/d}·U` with unit part `U` (leading coefficient `≠ 0`); the result is
 * `t^{m·p/(d·r)}·U^{p/r}`, a Laurent value with ramification `d·r` (`U^{p/r}`
 * via the binomial `powerOuter` machinery). Returns `null` (defer) at a genuine
 * branch obstruction: a base that vanishes identically, a log-carrying leading
 * coefficient, or a window that would exceed `MAX_SERIES_ORDER`. Every
 * expansion defers when `U0` is negative, or near the negative real axis
 * (`isNearNegativeReal()`), and the base is not real for every real `t`
 * (`isRealAlongAxis()`); a `Series` at a finite point defers when the step
 * holds for `t > 0` only (`puiseuxHoldsBelow()`).
 */
function puiseuxPower(
  ce: ComputeEngine,
  base: Expression,
  x: string,
  x0: Expression,
  p: number,
  r: number,
  W: number
): Laurent | null {
  const bs = expandLaurent(base, x, x0, ce, W);
  if (!bs) return null;
  const m = trueVal(bs);
  if (m === null) return null; // base ≡ 0 → 0^{p/r}
  if (m > bs.hi) return null; // leading term past the reliable window
  const U0 = coeffAt(ce, bs, m);
  if (U0.isSame(0) || U0.has(x)) return null; // log-carrying leading coeff
  // With `U0 < 0`, `U` is on the cut of `u^{p/r}` for `t > 0` too, and a term
  // that is not real puts it on one side: `√(−1 − i·x²⁰)` is `−i + …`, not
  // `i + …`. With an odd `r`, the real root of `U0` does not apply either.
  const realBase = isRealAlongAxis(base, x, x0);
  if (!realBase && isNearNegativeReal(U0)) return null;
  if (bothSides && !puiseuxHoldsBelow(realBase, bs, m, U0, p, r)) return null;
  const dB = bs.d;
  const D = dB * r;
  if (W * D > MAX_SERIES_ORDER) return null; // window too large — defer
  const vNew = m * p;
  const Wnum = W * D;
  // `U^{p/r}` is a series in `s = t^{1/dB}`; its k-th term lands at numerator
  // power `vNew + k·r` (in the denom-`D` result). Compute enough of them.
  const Wu = Math.max(0, Math.floor((Wnum - vNew) / r));
  const Uarr: Coeffs = [];
  for (let k = 0; k <= Wu; k++) Uarr.push(coeffAt(ce, bs, m + k));
  const outer = powerOuter(ce, ce.number([p, r]), U0, Wu);
  if (!outer) return null;
  const Upow = composeOuter(ce, outer, Uarr, Wu);
  const c: Coeffs = [];
  for (let k = 0; k <= Wu; k++) {
    const idx = k * r;
    while (c.length < idx) c.push(ce.Zero);
    c[idx] = Upow[k];
  }
  if (c.length === 0) c.push(ce.Zero);
  const hi = Math.min(vNew + (bs.hi - m) * r, Wnum);
  return { v: vNew, d: D, c, hi };
}

/**
 * Whether the step `ln(c₀·t^m·(1 + h)) = m·ln(t) + ln(c₀) + log1p(h)` of
 * `lnLaurent()` holds for `t < 0` too. `inner` is the expansion of the
 * argument, `m` its valuation and `c0` its leading coefficient.
 *
 * For `t < 0` and a real `c₀ ≠ 0`, `c₀·t^m` has the argument `π·(m − 2k)`
 * with `k = ⌊m/2⌋` when `c₀ > 0` and `k = ⌈m/2⌉` when `c₀ < 0` (the count of
 * `puiseuxHoldsBelow()`), and `m·ln(t) + ln(c₀)` has the imaginary part
 * `π·m`, or `π·(m + 1)` when `c₀ < 0`: the two sides differ by `2πi·k`, and
 * the step holds when `k = 0`. `ln(x)`, `ln(sin x)` (`m = 1`) and `ln(−1/x)`
 * hold; `ln(x²)` is `2·ln|x|`, not `2·ln(x)`; `ln(−x)` is `ln|x|`, not
 * `ln(x) + iπ`; `ln(1/x)` is `−ln|x| + iπ`, not `−ln(x)`.
 *
 * The argument is positive on both sides only when `c₀ > 0` and `m = 0`
 * (`ln(1 + √x)`). In the other cases it is on the negative real axis, the cut
 * of `ln`, on one side or on both, and it stays there only when it is real
 * for every real `x` (`isRealOnRealAxis()`) and has no fractional power:
 * `ln(x − i·x²)` crosses the cut at `x = 0`, and `ln(∛x)` is `ln(−∛|x|)`, not
 * `ln(x)/3`. The coefficients of the window do not show a term of a higher
 * order that is not real (`ln(x − i·x¹⁰)`). A leading coefficient that is not
 * a real number of known sign does not hold.
 */
function lnHoldsBelow(
  arg: Expression,
  x: string,
  inner: Laurent,
  m: number,
  c0: Expression
): boolean {
  const positive = c0.isPositive === true;
  if (!positive && c0.isNegative !== true) return false;
  if (positive && m === 0) return true;
  if (inner.d !== 1) return false;
  const k = positive ? Math.floor(m / 2) : Math.ceil(m / 2);
  return k === 0 && isRealOnRealAxis(arg, x);
}

/** Operators that are real for one real operand, where they are defined, and
 * are not in `ANALYTIC_OPERATORS`. With two operands, `Gamma` is the
 * incomplete gamma function, which is not real for a negative operand. */
const REAL_UNARY_OPERATORS = new Set(['Arctan', 'Arsinh', 'Erf', 'Gamma']);

/**
 * Whether `e` is real for every real `x` where it is defined: `x`, a real
 * number, a symbol whose type is real, a constant whose numeric value is
 * real (`√2`), or an operator of `ANALYTIC_OPERATORS` or
 * `REAL_UNARY_OPERATORS` applied to such operands. A power qualifies with an
 * integer exponent, or with a positive constant for its base (`e^x`). A
 * root, a logarithm and an inverse function with a cut on the real axis
 * (`Arcsin`) of an operand that is not a constant do not:
 * `x + x¹⁰·√(x − 1)` is not real near 0. The static type of a constant is
 * not read: `Gamma(1/2, -1)` has the type `real` and a complex value.
 */
function isRealOnRealAxis(e: Expression, x: string): boolean {
  if (isSymbol(e)) return e.symbol === x || e.type.matches('real');
  if (isNumber(e)) return e.im === 0;
  if (!isFunction(e)) return false;
  if (!e.has(x) && e.unknowns.length === 0) return realValue(e) !== undefined;
  const op = e.operator;
  if (op === 'Power') {
    const positiveBase = !e.op1.has(x) && e.op1.isPositive === true;
    if (asSmallInteger(e.op2) === null && !positiveBase) return false;
  } else if (
    REAL_UNARY_OPERATORS.has(op) ? e.nops !== 1 : !ANALYTIC_OPERATORS.has(op)
  )
    return false;
  return e.ops.every((operand) => isRealOnRealAxis(operand, x));
}

/**
 * Whether `e` is real at `x = x0 + t` for every real `t`: `e` is real for
 * every real `x` (`isRealOnRealAxis()`) and `x0` is real. At a complex point
 * the base `x² + 1` is not real: at `2i` it is `−3 + 4i·t + t²`, which is
 * above the cut of the root for `t > 0` and below it for `t < 0`.
 */
function isRealAlongAxis(e: Expression, x: string, x0: Expression): boolean {
  return x0.type.matches('real') && isRealOnRealAxis(e, x);
}

/**
 * Log-aware Laurent expansion of `ln(g)` about `x0`. Writing
 * `g = c₀·t^{m/d}·(1 + h)` (leading coefficient `c₀ ≠ 0`, `h` of valuation ≥ 1),
 *
 *   `ln(g) = (m/d)·ln(t) + ln(c₀) + log1p(h)`,
 *
 * where the first two pieces are constant (power-0) coefficients — one carrying
 * a literal `Ln(t)` atom — and `log1p(h) = h − h²/2 + h³/3 − …` is an ordinary
 * Taylor series. Returns `null` (defer) when `g` vanishes identically (`ln 0`),
 * carries a log atom in its leading coefficient (`ln(ln x)`), or the window
 * would exceed `MAX_SERIES_ORDER`. Because the Taylor engines already handle
 * regular points, this only fires at a genuine zero or pole of `g`. A `Series`
 * at a finite point defers when the identity holds for `t > 0` only
 * (`lnHoldsBelow()`). Every expansion defers when `c₀` is negative, or near
 * the negative real axis (`isNearNegativeReal()`), and `g` is not real for
 * every real `x` (`isRealOnRealAxis()`): `g` can then be below
 * the cut of `ln` for `t > 0`, where the constant term of `ln(g)` is
 * `ln|c₀| − iπ`, not `ln(c₀) = ln|c₀| + iπ`.
 *
 * With `forGammaLn`, `arg` is `Γ(u)` and the expansion is the one of
 * `GammaLn(u)`. `GammaLn(u)` is `ln|Γ(u)|` for a real `u`, which is
 * `ln(Γ(u)) − iπ` where `Γ(u) < 0`, so the expansion defers unless `c₀` is
 * known to be positive: `GammaLn(x)` at −1, where `Γ(x)` is about
 * `−1/(x + 1)`, `GammaLn(x − 1/2)/x` at 0, where `Γ(−1/2) = −2√π`, and
 * `x·GammaLn(1/x − 1/3)` at +∞, where the sign of `Γ(−1/3)` is not known.
 */
function lnLaurent(
  ce: ComputeEngine,
  arg: Expression,
  x: string,
  x0: Expression,
  W: number,
  forGammaLn = false
): Laurent | null {
  // `ln(Γ(g))` with `g → ∞` is the log-Γ Stirling asymptotic; delegate so that
  // parsed `\ln\Gamma(x)` behaves like `GammaLn(x)`. Fall through if it declines.
  if (isFunction(arg, 'Gamma')) {
    const gArg = arg.ops[0];
    const gL = expandLaurent(gArg, x, x0, ce, W);
    const gm = gL ? trueVal(gL) : null;
    if (gm !== null && gm < 0) {
      const viaStirling = gammaLnLaurent(ce, gArg, x, x0, W);
      if (viaStirling) return viaStirling;
    }
  }

  const inner = expandLaurent(arg, x, x0, ce, W);
  if (!inner) return null;
  const m = trueVal(inner);
  if (m === null) return null; // ln 0
  if (m > inner.hi) return null; // leading term past the reliable window
  const c0 = coeffAt(ce, inner, m);
  if (c0.has(x)) return null; // log-carrying leading coeff (e.g. ln(ln x))
  if (forGammaLn && c0.isPositive !== true) return null;
  // With `c₀ < 0`, `c₀·t^m` is on the cut of `ln` for `t > 0`, and a term of
  // `h` that is not real puts `1 + h` on one side of it: `−x − i` at +∞ is
  // below the cut, where `ln` is `ln(x) − iπ + …`, not `ln(x) + iπ + …`.
  if (!isRealOnRealAxis(arg, x) && isNearNegativeReal(c0)) return null;
  if (bothSides && !lnHoldsBelow(arg, x, inner, m, c0)) return null;
  const d = inner.d;
  if (W * d > MAX_SERIES_ORDER) return null; // window too large — defer
  const Wn = W * d;

  // h = U/c₀ − 1 (a series in `s = t^{1/d}`, valuation ≥ 1).
  const hArr: Coeffs = [ce.Zero];
  for (let k = 1; k <= Wn; k++) {
    const Uk = coeffAt(ce, inner, m + k);
    hArr.push(Uk.isSame(0) ? ce.Zero : ce.function('Divide', [Uk, c0]));
  }
  // log1p outer coefficients: [0, 1, −1/2, 1/3, −1/4, …].
  const log1p: Coeffs = [ce.Zero];
  for (let k = 1; k <= Wn; k++)
    log1p.push(ce.number([k % 2 === 1 ? 1 : -1, k]));
  const series = composeOuter(ce, log1p, hArr, Wn);

  // Constant coefficient: (m/d)·Ln(t) + Ln(c₀). (`series[0]` is 0.)
  const tExpr = x0.isSame(0)
    ? ce.symbol(x)
    : ce.function('Subtract', [ce.symbol(x), x0]);
  const constTerms: Expression[] = [];
  if (m !== 0)
    constTerms.push(
      ce.function('Multiply', [ce.number([m, d]), ce.function('Ln', [tExpr])])
    );
  const lnC0 = ce.function('Ln', [c0]).evaluate();
  if (!lnC0.isSame(0)) constTerms.push(lnC0);
  const c = series.slice();
  c[0] =
    constTerms.length === 0
      ? ce.Zero
      : constTerms.length === 1
        ? constTerms[0]
        : ce.function('Add', constTerms);

  return { v: 0, d, c, hi: Math.min(inner.hi - m, Wn) };
}

/**
 * Stirling's asymptotic expansion of `GammaLn(u) = ln Γ(u)` where `u → ∞` at
 * the expansion point (its expansion has a pole there, `valuation < 0`) and its
 * leading coefficient is a positive real (Stirling holds for `u → +∞`):
 *
 *   `ln Γ(u) = (u − ½)·ln u − u + ½·ln(2π) + Σ_{k≥1} B_{2k}/(2k(2k−1))·u^{1−2k}`.
 *
 * The rewrite is expanded through the existing machinery (`ln u` rides
 * `lnLaurent`, `u^{1−2k}` rides the reciprocal path) and contains no `GammaLn`,
 * so the recursion terminates. The series is *divergent* (asymptotic): term `k`
 * has valuation `mu·(2k−1)` (`mu = |val u|`), so only terms below the requested
 * window are kept and the reliable `hi` is capped at the first omitted term —
 * the `BigO` then lands at the true remainder order.
 */
function gammaLnLaurent(
  ce: ComputeEngine,
  u: Expression,
  x: string,
  x0: Expression,
  W: number
): Laurent | null {
  const uL = expandLaurent(u, x, x0, ce, W);
  if (!uL) return null;
  const m = trueVal(uL);
  if (m === null || m >= 0) return null; // Stirling only for u → ∞
  const c0 = coeffAt(ce, uL, m);
  if (c0.has(x)) return null; // log-free leading coefficient required
  if (c0.isPositive !== true) return null; // valid only for u → +∞
  const mu = -m; // |valuation of u|, in numerator units of dR
  const dR = uL.d;

  // Honest truncation: keep Bernoulli terms strictly below the requested order
  // window `nEff·dR` (the divergent tail is not trustworthy), then place the
  // BigO at the first omitted term. `nEff` is the requested order recovered
  // from the internal working order `W = nEff + BIGO_LOOKAHEAD`.
  const nEff = Math.max(0, W - BIGO_LOOKAHEAD);
  let K = 0;
  while (mu * (2 * (K + 1) - 1) < nEff * dR) K++;

  const half = ce.function('Divide', [ce.One, ce.number(2)]);
  const terms: Expression[] = [
    // (u − ½)·ln u
    ce.function('Multiply', [
      ce.function('Subtract', [u, half]),
      ce.function('Ln', [u]),
    ]),
    // − u
    ce.function('Negate', [u]),
    // ½·ln(2π)
    ce.function('Multiply', [
      half,
      ce.function('Ln', [ce.function('Multiply', [ce.number(2), ce.Pi])]),
    ]),
  ];
  for (let k = 1; k <= K; k++) {
    // B_{2k}/(2k(2k−1)). Numerators grow past 2^53, so build the rational from
    // bigints (never via `ce.number([Number, Number])`).
    const [bn, bd] = bernoulliRational(2 * k);
    const denom = bd * BigInt(2 * k) * BigInt(2 * k - 1);
    const coeff = ce
      .function('Divide', [ce.number(bn), ce.number(denom)])
      .evaluate();
    terms.push(
      ce.function('Multiply', [
        coeff,
        ce.function('Power', [u, ce.number(1 - 2 * k)]),
      ])
    );
  }

  const stirling = expandLaurent(ce.function('Add', terms), x, x0, ce, W);
  if (!stirling) return null;
  // Cap `hi` at the first omitted Bernoulli term (valuation `mu·(2K+1)`).
  return { ...stirling, hi: Math.min(stirling.hi, mu * (2 * K + 1) - 1) };
}

function powerSeriesLaurent(
  expr: Expression,
  x: string,
  x0: Expression,
  ce: ComputeEngine,
  W: number
): Laurent | null {
  if (!isFunction(expr)) return null;
  const [base, expo] = expr.ops;
  const baseHasX = base.has(x);
  const expHasX = expo.has(x);
  if (!baseHasX && !expHasX) return lConst(ce, expr, W);

  if (baseHasX && !expHasX) {
    const k = asSmallInteger(expo);
    if (k !== null && k >= 0) {
      const bs = expandLaurent(base, x, x0, ce, W);
      return bs ? powLaurent(ce, bs, k, W) : null;
    }
    if (k !== null && k < 0)
      return reciprocalOfExpr(
        ce.function('Power', [base, ce.number(-k)]),
        x,
        x0,
        ce,
        W
      );
    // Literal non-integer rational exponent: a Puiseux series (fractional
    // powers). This subsumes the vanishing-base branch point the previous
    // `base0 = 0` guard deferred.
    const rat = asSmallNonIntegerRational(expo);
    if (rat) return puiseuxPower(ce, base, x, x0, rat.p, rat.r, W);
    // Irrational/symbolic exponent: binomial series around base0 ≠ 0. A
    // vanishing base is a branch point — defer.
    const bs = expandLaurent(base, x, x0, ce, W);
    if (!bs || bs.v < 0 || bs.d !== 1) return null;
    const base0 = coeffAt(ce, bs, 0);
    if (base0.has(x) || zeroVerdict(base0) !== false) return null;
    const outer = powerOuter(ce, expo, base0, W);
    if (!outer) return null;
    return lFromTaylor(
      composeOuter(ce, outer, laurentToTaylor(ce, bs, W), W),
      bs.hi
    );
  }

  // Exponent depends on x: base^{expo} = exp(expo·ln base). A pole in the
  // exponent is an essential singularity (e.g. e^{1/x}) — defer. The base 0 has
  // no logarithm: `0^x` is 0 for `x > 0`, and not `1 − ∞·x + …`.
  if (!baseHasX && zeroVerdict(base) === true) return null;
  const g0 = base.isSame(ce.E)
    ? expo
    : ce.function('Multiply', [expo, ce.function('Ln', [base])]);
  const inner = expandLaurent(g0, x, x0, ce, W);
  if (!inner || inner.hi < 0) return null;
  // The stored window of (1/x)*ln(1+x) starts at -1, but its pole
  // coefficient vanishes. Require proof that no negative powers remain.
  if (inner.v < 0 && (trueVal(inner) ?? -1) < 0) return null;
  const b0 = coeffAt(ce, inner, 0);
  // The exp is composed at the constant term `b0`; a log-carrying `b0` has no
  // elementary composition (e.g. `x^{ln x}`) — defer. (For `x^x` the constant
  // term is 0, so the `x·ln x` log atoms live only in higher coefficients,
  // which compose fine.)
  if (b0.has(x)) return null;
  // Compose in numerator units so a Puiseux exponent (`e^{√x}`) composes like
  // an integer-power one; for `d = 1` this is exactly the Taylor path.
  const d = inner.d;
  const Wn = W * d;
  if (Wn > MAX_SERIES_ORDER) return null; // window too large — defer
  const a: Coeffs = [];
  for (let i = 0; i <= Wn; i++) a.push(coeffAt(ce, inner, i));
  const outer = unaryTaylor(ce, 'Exp', b0, Wn);
  if (!outer) return null;
  return {
    v: 0,
    d,
    c: composeOuter(ce, outer, a, Wn),
    hi: Math.min(inner.hi, Wn),
  };
}

/**
 * Laurent expansion of `expr` in `x` about `x0` to upper power `W`. Returns
 * `null` (defer) on an essential singularity, a branch point, or an operator
 * the engine cannot expand. This is the singular-case counterpart of
 * `expandViaSeeds`: it is tried only after the Taylor engines give up.
 */
function expandLaurent(
  expr: Expression,
  x: string,
  x0: Expression,
  ce: ComputeEngine,
  W: number
): Laurent | null {
  checkDeadline(ce._deadlineFrame);
  if (W < 0) return null;

  if (isNumber(expr)) return lConst(ce, expr, W);

  if (isSymbol(expr)) {
    if (expr.symbol === x) {
      const c = zeroCoeffs(ce, W);
      c[0] = x0;
      if (W >= 1) c[1] = ce.One;
      return { v: 0, d: 1, c, hi: W };
    }
    return lConst(ce, expr, W);
  }

  if (!isFunction(expr)) return null;
  if (!expr.has(x)) return lConst(ce, expr, W);

  const op = expr.operator;
  const ops = expr.ops;

  // The named cases, the pole data and the pole quotients are the series of
  // the library operators. A call bound to a user definition of a library
  // name gets none of them: it takes the regular composition of the default
  // path, which differentiates the call as `D` does.
  const library = isLibraryOperator(expr, op, { calculus: true });

  // `LogGamma`, the continuous branch of ln Γ, is `GammaLn` where the
  // argument goes to +∞ (a positive real), so it has the same Stirling
  // series there. On the negative axis the two differ by a multiple of iπ,
  // so `LogGamma` does not take the `ln(Γ(u))` path of `GammaLn` at a pole:
  // it keeps the generic path below.
  if (library && op === 'LogGamma' && ops.length === 1) {
    const stirling = gammaLnLaurent(ce, ops[0], x, x0, W);
    if (stirling) return stirling;
  }

  switch (library ? op : '') {
    case 'Add': {
      let acc = lConst(ce, ce.Zero, W);
      for (const t of ops) {
        const s = expandLaurent(t, x, x0, ce, W);
        if (!s) return null;
        acc = addLaurent(ce, acc, s, W);
      }
      return acc;
    }
    case 'Negate': {
      const s = expandLaurent(ops[0], x, x0, ce, W);
      return s ? scaleLaurent(ce, ce.NegativeOne, s) : null;
    }
    case 'Subtract': {
      const a = expandLaurent(ops[0], x, x0, ce, W);
      const b = expandLaurent(ops[1], x, x0, ce, W);
      if (!a || !b) return null;
      return addLaurent(ce, a, scaleLaurent(ce, ce.NegativeOne, b), W);
    }
    case 'Multiply': {
      let acc = lConst(ce, ce.One, W);
      for (const t of ops) {
        const s = expandLaurent(t, x, x0, ce, W);
        if (!s) return null;
        acc = mulLaurent(ce, acc, s, W);
      }
      return acc;
    }
    case 'Divide': {
      const rec = reciprocalOfExpr(ops[1], x, x0, ce, W);
      if (!rec) return null;
      const Wa = Math.min(W + Math.max(0, -rec.v), MAX_SERIES_ORDER);
      const aL = expandLaurent(ops[0], x, x0, ce, Wa);
      if (!aL) return null;
      return mulLaurent(ce, aL, rec, W);
    }
    case 'Power':
      return powerSeriesLaurent(expr, x, x0, ce, W);
    case 'PolyGamma': {
      // ψ⁽ᵐ⁾(g(x)) for a literal integer order m ≥ 0: the ψ pole data
      // differentiated m times, composed with the inner series. (The binary
      // shape cannot ride the unary default path below; a symbolic or
      // x-dependent order defers.)
      const m = asSmallInteger(ops[0]);
      if (m === null || m < 0 || ops[0].has(x)) return null;
      const inner = expandLaurent(ops[1], x, x0, ce, W);
      if (!inner || inner.d !== 1) return null;
      const b0 = foldZeroCoeff(ce, coeffAt(ce, inner, 0));
      if (b0.has(x)) return null;
      const outer = polygammaLaurent(ce, m, b0, W);
      if (!outer) return null;
      const w = addLaurent(ce, inner, lConst(ce, b0.neg(), W), W);
      return composeSpecial(ce, outer, w, W);
    }
    case 'Beta': {
      // B(a, b) = Γ(a)·Γ(b)/Γ(a+b) — a meromorphic identity valid wherever
      // either side is defined, so the Γ pole machinery (specialLaurent and
      // the quotient arithmetic) serves Beta's poles through the rewrite
      // (7c follow-up rung; the binary shape cannot ride the unary default
      // path below). `GammaLn` remains a non-goal: logarithmic branch
      // point, not meromorphic.
      if (ops.length !== 2) return null;
      return expandLaurent(
        ce.function('Divide', [
          ce.function('Multiply', [
            ce.function('Gamma', [ops[0]]),
            ce.function('Gamma', [ops[1]]),
          ]),
          ce.function('Gamma', [ce.function('Add', [ops[0], ops[1]])]),
        ]),
        x,
        x0,
        ce,
        W
      );
    }
    case 'Root': {
      // `Root(g, r) = g^{1/r}` — a Puiseux expansion via the unit-part
      // factorization (subsumes the former "defer when base vanishes" branch).
      const r = asSmallInteger(ops[1]);
      if (r === null || r === 0 || Math.abs(r) > 12) return null;
      return r > 0
        ? puiseuxPower(ce, ops[0], x, x0, 1, r, W)
        : puiseuxPower(ce, ops[0], x, x0, -1, -r, W);
    }
    case 'Sqrt':
      // `√g = g^{1/2}` — Puiseux (branch point at a zero of `g`).
      return puiseuxPower(ce, ops[0], x, x0, 1, 2, W);
    case 'Ln':
      return lnLaurent(ce, ops[0], x, x0, W);
    case 'GammaLn': {
      // Stirling's log-Γ asymptotic when the argument → ∞ at the point.
      const stirling = gammaLnLaurent(ce, ops[0], x, x0, W);
      if (stirling) return stirling;
      // Otherwise expand as `ln(Γ(u))` through the log-aware path, where
      // `Γ(u) > 0` for `t > 0`: `GammaLn(1/x)` at +∞ → `ln x − γ/x + …`. A
      // `Series` at a finite pole of Γ defers: `ln|Γ(u)|` holds a multiple of
      // `ln|t|`, which is not `ln(t)` for `t < 0`.
      // No recursion loop: `lnLaurent` only delegates back here when the
      // argument → ∞, which `gammaLnLaurent` just declined.
      return lnLaurent(ce, ce.function('Gamma', [ops[0]]), x, x0, W, true);
    }
    case 'Log': {
      // `Log(g)` = `Ln(g)/Ln(10)`; `Log(g, b)` (base is the 2nd operand,
      // independent of x) = `Ln(g)/Ln(b)`; otherwise defer.
      const base = ops.length === 2 ? ops[1] : ce.number(10);
      if (ops.length === 2 && base.has(x)) return null;
      return expandLaurent(
        ce.function('Divide', [
          ce.function('Ln', [ops[0]]),
          ce.function('Ln', [base]),
        ]),
        x,
        x0,
        ce,
        W
      );
    }
    default: {
      if (ops.length !== 1) return null;
      const inner = expandLaurent(ops[0], x, x0, ce, W);
      if (!inner) return null;
      const b0 = foldZeroCoeff(ce, coeffAt(ce, inner, 0));

      // A log-carrying argument (e.g. `sin(ln x)`, `Γ(ln x)`) has no
      // elementary composition — defer.
      if (b0.has(x)) return null;

      // The composition is carried out in *numerator units* (`Wn = W·d`), so a
      // Puiseux argument (`cos(√x)`, `sin(√x)`, `e^{√x}`, …) composes just like
      // an integer-power one; for `d = 1` this is exactly the Taylor path.
      const d = inner.d;
      const Wn = W * d;
      if (Wn > MAX_SERIES_ORDER) return null; // window too large — defer

      // Special-function pole: expand `Op` about the pole `b0` and compose.
      // `composeSpecial` operates in numerator units, so a Puiseux argument
      // (`Γ(√x)` → `1/√x − γ + …`) rides the same path.
      if (library && SPECIAL_POLE_FNS.has(op)) {
        const special = specialLaurent(ce, op, b0, W);
        if (special) {
          const w = addLaurent(ce, inner, lConst(ce, b0.neg(), W), W);
          const composed = composeSpecial(ce, special, w, W);
          if (composed) return composed;
        }
      }

      // Regular composition needs a pole-free argument.
      if (inner.v >= 0) {
        // The inner series as a dense numerator-unit array (`a[i]` is the
        // coefficient of `t^{i/d}`), composed with the order-`Wn` Taylor
        // series of `Op` at `b0`.
        const a: Coeffs = [];
        for (let i = 0; i <= Wn; i++) a.push(coeffAt(ce, inner, i));
        const outer = unaryTaylor(ce, op, b0, Wn);
        if (outer)
          return {
            v: 0,
            d,
            c: composeOuter(ce, outer, a, Wn),
            hi: Math.min(inner.hi, Wn),
          };
      }

      // Pole-carrying trig/hyperbolic: rewrite to a quotient and retry. The
      // quotient's reciprocal path is denominator-aware, so a Puiseux argument
      // (`csc(√x)` → `1/√x + √x/6 + …`) works too.
      const quotient = asPoleQuotient(expr);
      return quotient ? expandLaurent(quotient, x, x0, ce, W) : null;
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────
//  Laurent data accessor (the 7c pole-asymptotics API)
// ─────────────────────────────────────────────────────────────────────────

/**
 * Exact local Laurent data of a function about a finite point — the shared
 * accessor behind the limit engine's pole handling and `Residue` (Strategic
 * item 7c).
 * Coefficients are exact/symbolic and reliable only inside `[v, hi]`.
 */
export interface LaurentData {
  /** True valuation: the lowest power with a (known-)nonzero coefficient. */
  v: number;
  /** Highest reliable power; coefficients beyond `hi` are truncation noise. */
  hi: number;
  /** Exact coefficient of `(x − x0)^p`, reliable for `v ≤ p ≤ hi`. */
  coeff: (p: number) => Expression;
}

/**
 * Laurent-expand `f` in `x` about the finite point `x0`. Returns `null` when
 * the kernel declines (branch point, essential singularity, unexpandable
 * operator) or when the reliable window is exhausted (every retained
 * coefficient is zero — cancellation past `hi` cannot be distinguished from
 * an exact zero). `null` always means "defer", never "zero".
 *
 * The expansion of a root or a logarithm is the one for `x > x0`, unless
 * `below` is set: then an expansion that does not hold for `x < x0` too
 * declines. The kernel reads `|u|`, `sgn u` and a step at their value at
 * `x0`, also on a kink or a jump. A caller that needs the values of `f` near
 * the point uses `laurentDataNear()`.
 */
export function laurentData(
  f: Expression,
  x: string,
  x0: Expression,
  ce: ComputeEngine,
  W = 6,
  below = false
): LaurentData | null {
  // `isFinite` is not known for some finite constants (`1 + ln 2`). A
  // constant whose exact real and imaginary parts can be computed has a
  // finite enclosure, so it is finite.
  if (
    x0.isFinite !== true &&
    (x0.unknowns.length > 0 || exactComplexParts(x0) === undefined)
  )
    return null;
  const outerSides = bothSides;
  bothSides = below;
  let L: Laurent | null;
  try {
    L = expandLaurent(f, x, x0, ce, Math.min(W, MAX_SERIES_ORDER));
  } finally {
    bothSides = outerSides;
  }
  if (!L) return null;
  const v = trueVal(L);
  if (v === null || v > L.hi) return null; // window exhausted — undecidable

  // (a) A log-carrying coefficient in the reliable window is not a Laurent
  // datum — defer (protects `limit`/`residue` from `Ln`-atom coefficients).
  for (let p = v; p <= L.hi; p++) if (coeffAt(ce, L, p).has(x)) return null;

  // (b) A Puiseux value (d > 1): if any nonzero reliable power is not a
  // multiple of d, there is no integer-power Laurent datum — defer. Otherwise
  // present the integer view (power P reads the numerator power P·d), so
  // `limit`/`residue` see exactly what they did before.
  if (L.d > 1) {
    for (let p = v; p <= L.hi; p++)
      if (p % L.d !== 0 && zeroVerdict(coeffAt(ce, L, p)) !== true) return null;
    return {
      v: v / L.d,
      hi: Math.floor(L.hi / L.d),
      coeff: (p: number) => coeffAt(ce, L, p * L.d),
    };
  }

  return { v, hi: L.hi, coeff: (p: number) => coeffAt(ce, L, p) };
}

/**
 * The leading term `c·(x − x0)^p` of `f` as `x → x0` from above, or
 * `undefined`. `p` is a fraction for a Puiseux series (`1/2` for `√x + x`).
 * The window is widened only when every complete coefficient is proved 0, not
 * when there is no series.
 *
 * `undefined` for a step, `|·|` or a branch cut at `x0`: the series reads it at
 * the point itself, which need not be its value beside the point.
 */
export function leadingTermAbove(
  f: Expression,
  x: string,
  x0: Expression,
  ce: ComputeEngine
): { p: number; c: Expression } | undefined {
  if (!isSmoothAt(f, x, x0) || crossesCutAt(f, x, x0)) return undefined;
  for (let W = 3; W <= 18; W = 2 * W + 2) {
    const L = expandLaurent(f, x, x0, ce, W);
    if (!L) return undefined;
    const low = lowestPossibleVal(L);
    if (low === null || low > L.hi) continue;
    const c = coeffAt(ce, L, low);
    if (zeroVerdict(c) !== false || c.has(x)) return undefined;
    return { p: low / L.d, c };
  }
  return undefined;
}

/**
 * `laurentData()` of `f` when it gives the values of `f` near `x0` on the
 * side `dir`: above the point (`1`), below it (`-1`) or on both sides (`0`).
 * `null` when `f` has a kink, a jump or a cut at the point, and when the
 * expansion of a root or a logarithm does not hold on that side:
 * `√(x² + x³)/x` is `1 + x/2 + …` for `x > 0` only. The guards are those of
 * `computeSeries()` at a finite point.
 */
export function laurentDataNear(
  f: Expression,
  x: string,
  x0: Expression,
  dir: number,
  ce: ComputeEngine,
  W = 6
): LaurentData | null {
  if (!isSmoothAt(f, x, x0) || crossesCutAt(f, x, x0)) return null;
  if (holdsHypergeometricOnCut(f, x, x0)) return null;
  return laurentData(f, x, x0, ce, W, dir !== 1);
}

/**
 * Build the result expression from a Laurent value. `power(p)` produces the
 * `p`-th basis expression. The retained terms run from the valuation up to
 * `min(n, hi)`; the `BigO` remainder is placed at the first unretained nonzero
 * (reliable) power, or at `hi + 1` when every reliable power beyond the cut is
 * zero.
 */
function assembleLaurent(
  ce: ComputeEngine,
  L: Laurent,
  n: number,
  power: (p: number, d: number) => Expression,
  f: Expression
): Expression {
  const d = L.d;
  // Retain powers `p/d ≤ n`, i.e. numerator `p ≤ n·d`, up to the reliable `hi`.
  const top = Math.min(n * d, L.hi);
  const terms: Expression[] = [];
  for (let p = L.v; p <= top; p++) {
    const c = foldRetainedCoeff(coeffAt(ce, L, p));
    if (isKnownZero(c)) continue;
    if (p === 0) {
      terms.push(c);
    } else {
      terms.push(retainedTerm(ce, c, power(p, d)));
    }
  }

  // Exact-expansion detection: when the requested order is fully inside the
  // reliable window (`hi ≥ n·d`) and every reliable coefficient past the cut is
  // zero, the retained sum *might* equal `f` exactly. Prove it symbolically
  // (`.simplify()` is safe here — top-level verb, never reached from expansion
  // internals) and, if proven, drop the `BigO` remainder. The cheap gates run
  // first so genuinely-truncated series (`1/sin x`, `Γ(x)`, `ζ` at 1) never pay
  // for the `simplify`.
  // A coefficient past the cut is folded as a retained one, so that a
  // symbolic 0 (`a·a·(−1/a²) + 1`) does not read as a nonzero term. Each one
  // is folded once: both loops below read it.
  const zeroPastCut = new Map<number, boolean>();
  const isZeroPastCut = (p: number): boolean => {
    let zero = zeroPastCut.get(p);
    if (zero === undefined) {
      zero = isKnownZero(foldRetainedCoeff(coeffAt(ce, L, p)));
      zeroPastCut.set(p, zero);
    }
    return zero;
  };
  if (L.hi >= n * d && terms.length >= 1) {
    let tailZero = true;
    for (let p = top + 1; p <= L.hi; p++)
      if (!isZeroPastCut(p)) {
        tailZero = false;
        break;
      }
    if (tailZero) {
      const candidate =
        terms.length === 1 ? terms[0] : ce.function('Add', terms);
      const diff = ce.function('Subtract', [f, candidate]);
      // `.simplify()` proves most cases; a rational function needs a common
      // denominator (`Together`) before its numerator folds to 0.
      let proven = diff.simplify().isSame(0);
      if (!proven) {
        try {
          proven = ce
            .function('Together', [diff])
            .evaluate()
            .simplify()
            .isSame(0);
        } catch {
          proven = false;
        }
      }
      if (proven) return candidate;
    }
  }

  let m = L.hi + 1;
  for (let p = top + 1; p <= L.hi; p++) {
    if (!isZeroPastCut(p)) {
      m = p;
      break;
    }
  }
  terms.push(ce.function('BigO', [power(m, d)]));

  if (terms.length === 0) return ce.Zero;
  return terms.length === 1 ? terms[0] : ce.function('Add', terms);
}

// ─────────────────────────────────────────────────────────────────────────
//  Top-level entry points
// ─────────────────────────────────────────────────────────────────────────

function taylorCoeffs(
  f: Expression,
  x: string,
  x0: Expression,
  ce: ComputeEngine,
  W: number
): Coeffs | null {
  return expandViaSeeds(f, x, x0, ce, W) ?? expandByDerivative(f, x, x0, ce, W);
}

/**
 * A limit resolver with the shape of `symbolicLimit` (symbolic/limit.ts).
 * `computeSeries` receives it as a parameter instead of importing it — the
 * limit engine imports this module's `laurentData` (the 7c pole-asymptotics
 * wiring), so a static import here would be a cycle. The single caller
 * (`library/calculus.ts`, one layer up) injects the real function.
 */
export type LimitResolver = (
  body: Expression,
  x: string,
  point: Expression,
  dir: number | undefined,
  ce: ComputeEngine
) => Expression | undefined;

/**
 * Compute the series expansion of `f` in the variable `x` about `x0` to order
 * `n` (the highest retained power). Returns the expansion expression, or
 * `undefined` if the expansion cannot be computed (a pole, essential
 * singularity, or non-differentiable operand), in which case the caller leaves
 * `Series(...)` unevaluated.
 *
 * `resolveLimit` is consulted only by the ±∞ path (one-sided coefficient
 * limits); when absent those coefficients defer, so pass it whenever
 * expansions at infinity should resolve (see `LimitResolver`).
 */
export function computeSeries(
  f: Expression,
  x: string,
  x0: Expression,
  n: number,
  ce: ComputeEngine,
  resolveLimit?: LimitResolver
): Expression | undefined {
  if (isLibraryConstantName(ce, x))
    return withVariableRenamed(
      f,
      x,
      (f, x) => computeSeries(f, x, x0, n, ce, resolveLimit),
      x0
    );
  // A call made while another one runs (a coefficient whose evaluation
  // expands a series) gets its own state, and the state of the outer call is
  // put back when it returns.
  const outer = activeZeroTests;
  const outerSides = bothSides;
  activeZeroTests = { verdicts: new Map(), enclosures: new Map() };
  bothSides = false;
  try {
    f = foldZeroProducts(f, [x]);
    return computeSeriesInCall(f, x, x0, n, ce, resolveLimit);
  } finally {
    activeZeroTests = outer;
    bothSides = outerSides;
  }
}

/**
 * The Taylor coefficients `c₀ … cₙ` of `f` in `x` about the finite point
 * `x0`, unevaluated, when `f` has a Taylor series there on both sides of the
 * point, and `undefined` otherwise: a pole, a branch point, a cut that the
 * point is on, a Laurent or a Puiseux series, or an operand that the Taylor
 * engines of `computeSeries()` cannot expand. The guards are those of
 * `computeSeries()` at a finite point.
 *
 * `n!·cₙ` is the derivative of order `n` of `f` at `x0`, also where the
 * closed form of that derivative is `0/0` (`K′(m)` at `m = 0`).
 */
export function taylorCoefficientsAt(
  f: Expression,
  x: string,
  x0: Expression,
  n: number,
  ce: ComputeEngine
): Expression[] | undefined {
  if (!Number.isInteger(n) || n < 0 || n > MAX_SERIES_ORDER) return undefined;
  if (x0.isFinite !== true || x0.isNaN === true) return undefined;
  const outer = activeZeroTests;
  const outerSides = bothSides;
  activeZeroTests = { verdicts: new Map(), enclosures: new Map() };
  bothSides = false;
  try {
    const expanded = expandTerminatingHypergeometrics(
      ce,
      expandOrthogonalPolynomials(f, x),
      x
    );
    if (expanded === undefined) return undefined;
    if (holdsHypergeometricOnCut(expanded, x, x0)) return undefined;
    if (!isSmoothAt(expanded, x, x0)) return undefined;
    if (crossesCutAt(expanded, x, x0)) return undefined;
    if (specialPoleInvolved(expanded, x, x0, ce)) return undefined;
    bothSides = true;
    return taylorCoeffs(expanded, x, x0, ce, n) ?? undefined;
  } finally {
    activeZeroTests = outer;
    bothSides = outerSides;
  }
}

/** The work of `computeSeries()`, with the state of its zero tests set. */
function computeSeriesInCall(
  f: Expression,
  x: string,
  x0: Expression,
  n: number,
  ce: ComputeEngine,
  resolveLimit?: LimitResolver
): Expression | undefined {
  n = Math.max(0, Math.min(n, MAX_SERIES_ORDER));
  const W = Math.min(n + BIGO_LOOKAHEAD, MAX_SERIES_ORDER);
  const expanded = expandTerminatingHypergeometrics(
    ce,
    expandOrthogonalPolynomials(f, x),
    x
  );
  if (expanded === undefined) return undefined;
  f = expanded;

  // Expansion at ±∞: substitute x = 1/s and expand at s = 0⁺ (or 0⁻).
  // `DirectedInfinity(±1)` is ±∞ written as a call. `ComplexInfinity` reports
  // a real part of ∞ too, so the sign is read from the point itself.
  const direction = infinityDirection(x0, ce);
  if (direction === 'complex') {
    // ~∞, i∞: the expansion in 1/x is the one at +∞ and at −∞ when they are
    // the same (`1/(x + 1)`); `exp(x)` has none, and `√x` and `ln x` have a
    // branch point there. `|x|²` is `x²` on the real axis only, so `f` must
    // be built from analytic operations of `x`.
    if (!isAnalyticIn(f, x)) return undefined;
    const up = seriesAtInfinity(f, x, 1, n, W, ce, resolveLimit);
    if (up === undefined || holdsBranch(up)) return undefined;
    const down = seriesAtInfinity(f, x, -1, n, W, ce, resolveLimit);
    return down !== undefined && down.isSame(up) ? up : undefined;
  }
  if (direction !== undefined)
    return seriesAtInfinity(f, x, direction, n, W, ce, resolveLimit);

  // A non-finite, non-±∞ point (NaN, unsigned ∞): cannot expand.
  if (x0.isNaN) return undefined;
  if (holdsHypergeometricOnCut(f, x, x0)) return undefined;
  // The expansion is a series in `x − x0` on both sides of the point.
  if (!isSmoothAt(f, x, x0)) return undefined;
  if (crossesCutAt(f, x, x0)) return undefined;
  bothSides = true;

  const xExpr = ce.symbol(x);
  const t = x0.isSame(0) ? xExpr : ce.function('Subtract', [xExpr, x0]);
  // `power(p, d)` is the basis element `t^{p/d}`. For `d = 1` (the Taylor and
  // integer-power Laurent paths) this is the plain integer power; for `d > 1`
  // (Puiseux) the fractional exponent renders `t^{1/2}` as `√t`, etc.
  const power = (p: number, d = 1): Expression => {
    if (d === 1) return p === 1 ? t : ce.function('Power', [t, ce.number(p)]);
    return ce.function('Power', [t, ce.number([p, d])]);
  };

  // Regular point: the Taylor engines. A `null` here means a singularity was
  // hit (or the operator is not differentiable) — retry with the Laurent engine
  // before giving up.
  //
  // Exception: a special function at a recorded pole (e.g. `Digamma(x)` at 0)
  // is expanded by the Laurent engine *first*, because its value there
  // (`Digamma(0)`) stays symbolic-yet-finite rather than reporting as infinite,
  // so the Taylor engines would otherwise return a spurious regular expansion.
  if (!specialPoleInvolved(f, x, x0, ce)) {
    const coeffs = taylorCoeffs(f, x, x0, ce, W);
    if (coeffs) {
      const exact = isPolynomialInVar(f, x) && allZeroBeyond(coeffs, n, W);
      return assemble(ce, coeffs, n, W, power, exact);
    }
  }

  const laurent = expandLaurent(f, x, x0, ce, W);
  if (!laurent) return undefined;
  return assembleLaurent(ce, laurent, n, power, f);
}

/** Whether `e` holds a root, a logarithm or a power with an exponent that is
 * not an integer: a branch point at ∞, whose value depends on the direction. */
function holdsBranch(e: Expression): boolean {
  if (!isFunction(e)) return false;
  if (['Sqrt', 'Root', 'Ln', 'Log'].includes(e.operator)) return true;
  if (e.operator === 'Power' && asSmallInteger(e.op2) === null) return true;
  return e.ops.some(holdsBranch);
}

/**
 * Whether a logarithm, a root or a power with an exponent that is not an
 * integer in `f` has, at `x = x0`, an argument (the base of a root or a
 * power) that is a negative real number and that is not real at `x0 + t` for
 * every real `t` (`isRealAlongAxis()`). Such an argument can cross the negative real
 * axis, the cut of `ln` and of the principal root, at the point, where the
 * function has a jump, so no series holds on both sides: `ln(−1 − i·x)` at 0
 * is `iπ + i·x + …` for `x < 0` and `−iπ + i·x + …` for `x > 0`. The Taylor
 * engines would give `ln(−1) + i·x + …` on both sides. An argument such as
 * `−1 − i·x²⁰` is below the cut on both sides: `√(−1 − i·x²⁰)` is
 * `−i + …`, not `√(−1) = i`, and the real root `∛(−1) = −1` does not apply to
 * it. At ±∞, `f` is the function of `s` at `s = 0`, and the expansion holds
 * for `s > 0` only, which is below the cut for `ln(−1 − i·s)`. The argument
 * of `ln(x − 1)` stays on the cut, where the imaginary part of `ln` is `π`;
 * the argument of `ln(x² + 1)` at `2i` crosses it.
 *
 * The test is simple and sound, and it declines some expansions that hold:
 * `ln(−1 + i·s)`, which is above the cut for `s > 0`, and an argument that is
 * real near the point only, such as `ln(√x − 1)` and `√(√x − 1)` at 1/4,
 * `ln(ln x)` at 1/2 and `√(1 − √x)` at +∞ (`isRealOnRealAxis()` is false for
 * a root or a logarithm of `x`).
 *
 * The same test applies to the operators of `CUTS`, with the cut of each:
 * `arcsin(2 + i·x)` at 0 is `arcsin(2) + …` for `x < 0` and
 * `π − arcsin(2) + …` for `x > 0`, and the constant term of
 * `GammaLn(−1/2 + i·x)` is `ln|Γ(−1/2)|`, the value on the real axis, which
 * is on neither side.
 */
function crossesCutAt(f: Expression, x: string, x0: Expression): boolean {
  if (!isFunction(f) || !f.has(x)) return false;
  const op = f.operator;
  let args: ReadonlyArray<Expression> = [];
  let onCut: (u: Expression) => boolean = isNearNegativeReal;
  const cut = CUTS.get(op);
  if (op === 'Ln' || op === 'Log') args = f.ops;
  else if (op === 'Sqrt' || op === 'Root') args = [f.op1];
  else if (op === 'Power' && asSmallInteger(f.op2) === null) args = [f.op1];
  else if (
    cut !== undefined &&
    f.nops === (cut.operand ?? 0) + 1 &&
    isLibraryOperator(f, op, { calculus: true })
  ) {
    args = [f.ops[cut.operand ?? 0]];
    onCut = (u) => isNearCut(u, cut);
  }
  for (const arg of args) {
    if (!arg.has(x) || isRealAlongAxis(arg, x, x0)) continue;
    if (onCut(arg.subs({ [x]: x0 }).evaluate())) return true;
  }
  return f.ops.some((operand) => crossesCutAt(operand, x, x0));
}

/** The cut of an operator (`CUTS`). */
type Cut = { imaginary?: true; on: (s: number) => boolean; operand?: number };

/**
 * The cut of an operator other than a root and a logarithm: it is on the real
 * axis, or on the imaginary axis when `imaginary` is set, at the points whose
 * coordinate `s` on that axis passes `on`. The end points are included: they
 * are branch points. `operand` is the index of the operand that has the cut
 * (0 when it is not given); the operator has no other operand after it. The
 * cuts are the ones of the numeric evaluation: `Arccot` is `π/2 − arctan`,
 * with the cut of `arctan`, and `GammaLn` and `LogGamma` have their cut on
 * the negative real axis. `LogIntegral` does not evaluate for a complex
 * operand; its cut is the one of `Ei(ln z)`.
 */
const CUTS: ReadonlyMap<string, Cut> = new Map<string, Cut>([
  ['Arcsin', { on: (s) => Math.abs(s) >= 1 }],
  ['Arccos', { on: (s) => Math.abs(s) >= 1 }],
  ['Artanh', { on: (s) => Math.abs(s) >= 1 }],
  ['Arcsec', { on: (s) => Math.abs(s) <= 1 }],
  ['Arccsc', { on: (s) => Math.abs(s) <= 1 }],
  ['Arcoth', { on: (s) => Math.abs(s) <= 1 }],
  ['Arcosh', { on: (s) => s <= 1 }],
  ['Arsech', { on: (s) => s <= 0 || s >= 1 }],
  ['Arctan', { imaginary: true, on: (s) => Math.abs(s) >= 1 }],
  ['Arccot', { imaginary: true, on: (s) => Math.abs(s) >= 1 }],
  ['Arsinh', { imaginary: true, on: (s) => Math.abs(s) >= 1 }],
  ['Arcsch', { imaginary: true, on: (s) => Math.abs(s) <= 1 }],
  ['GammaLn', { on: (s) => s <= 0 }],
  ['LogGamma', { on: (s) => s <= 0 }],
  ['ExpIntegralEi', { on: (s) => s <= 0 }],
  ['CosIntegral', { on: (s) => s <= 0 }],
  ['CoshIntegral', { on: (s) => s <= 0 }],
  ['LogIntegral', { on: (s) => s <= 0 }],
  ['EllipticK', { on: (s) => s >= 1 }],
  ['EllipticE', { on: (s) => s >= 1 }],
  ['LambertW', { on: (s) => s <= -Math.exp(-1) }],
  ['PolyLog', { on: (s) => s >= 1, operand: 1 }],
]);

/** Whether the constant `u` is on `cut` (`CUTS`), or at a distance from it
 * below `SMOOTH_POINT_TOLERANCE`, relative to `|s|` above 1, as in
 * `isNearNegativeReal()`. An end point that is close to the cut but not on
 * it counts as on it. */
function isNearCut(u: Expression, cut: Cut): boolean {
  const n = u.N();
  if (!isNumber(n) || !Number.isFinite(n.re) || !Number.isFinite(n.im))
    return false;
  const [s, off] = cut.imaginary ? [n.im, n.re] : [n.re, n.im];
  const tol = SMOOTH_POINT_TOLERANCE * Math.max(1, Math.abs(s));
  if (Math.abs(off) > tol) return false;
  return cut.on(s) || cut.on(s - tol) || cut.on(s + tol);
}

/** Whether the constant `u` is a negative real number, or a number whose
 * distance to the negative real axis is below `SMOOTH_POINT_TOLERANCE`
 * (relative to its real part above 1): at a floating-point point (`3.14159…`
 * for `π`), `e^{i·x}` is `−1` plus a rounding error in its imaginary part. */
function isNearNegativeReal(u: Expression): boolean {
  if (u.isNegative === true) return true;
  if (u.isNonNegative === true) return false;
  const n = u.N();
  if (!isNumber(n) || !Number.isFinite(n.re) || n.re >= 0) return false;
  return Math.abs(n.im) <= SMOOTH_POINT_TOLERANCE * Math.max(1, -n.re);
}

/** Operators that are analytic off the real axis, where they are defined. */
const ANALYTIC_OPERATORS = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Divide',
  'Square',
  'Power',
  'Exp',
  'Sin',
  'Cos',
  'Tan',
  'Cot',
  'Sec',
  'Csc',
  'Sinh',
  'Cosh',
  'Tanh',
  'Coth',
  'Sech',
  'Csch',
]);

/** Whether every operation of `e` that depends on `x` is in
 * `ANALYTIC_OPERATORS`: not `Abs`, `Re`, `Floor` or `Sign`, whose expansion at
 * ±∞ does not hold in the other directions. */
function isAnalyticIn(e: Expression, x: string): boolean {
  if (!isFunction(e) || !e.has(x)) return true;
  if (!ANALYTIC_OPERATORS.has(e.operator)) return false;
  return e.ops.every((op) => isAnalyticIn(op, x));
}

/**
 * `1` or `-1` when `x0` is `PositiveInfinity`, `NegativeInfinity` or a
 * `DirectedInfinity` of a real direction, `'complex'` for any other infinity
 * (`ComplexInfinity`, `DirectedInfinity(i)`) and `undefined` for a point at a
 * finite distance. `Series(f, x, DirectedInfinity(1))` would otherwise be
 * expanded as a Taylor series with `f(∞)` for its coefficients.
 */
function infinityDirection(
  x0: Expression,
  ce: ComputeEngine
): 1 | -1 | 'complex' | undefined {
  if (isFunction(x0, 'DirectedInfinity')) {
    const d = x0.op1;
    if (x0.nops === 1 && d?.isSame(1)) return 1;
    if (x0.nops === 1 && d?.isSame(-1)) return -1;
    return 'complex';
  }
  if (!x0.isInfinity) return undefined;
  if (x0.isSame(ce.PositiveInfinity)) return 1;
  if (x0.isSame(ce.NegativeInfinity)) return -1;
  return 'complex';
}

/** True when `f` applies a pole-carrying special function to an argument that
 * lands on one of its recorded poles at `x0` — the signal to prefer the Laurent
 * engine (see `computeSeries`). */
function specialPoleInvolved(
  f: Expression,
  x: string,
  x0: Expression,
  ce: ComputeEngine
): boolean {
  for (const op of SPECIAL_POLE_FNS) {
    for (const sub of f.getSubexpressions(op)) {
      if (!isFunction(sub)) continue;
      // PolyGamma carries the order first; the function argument is last.
      const arg = sub.ops[op === 'PolyGamma' ? 1 : 0];
      if (!arg) continue;
      const at = arg.subs({ [x]: x0 }).evaluate();
      if (isRecordedPole(ce, op, at)) return true;
    }
  }
  // Beta rides the Γ-quotient rewrite (see expandLaurent): a pole can only
  // arise where Γ(a) or Γ(b) has one (Γ(a+b) sits in the denominator), so
  // check both arguments against Γ's recorded pole set. Over-detection is
  // safe — it only routes the expansion Laurent-first, which is exact
  // either way; under-detection would let the Taylor engine emit a
  // spurious regular expansion with inert `Beta(pole, ·)` coefficients.
  for (const sub of f.getSubexpressions('Beta')) {
    if (!isFunction(sub)) continue;
    for (const arg of sub.ops) {
      const at = arg.subs({ [x]: x0 }).evaluate();
      if (isRecordedPole(ce, 'Gamma', at)) return true;
    }
  }
  return false;
}

function allZeroBeyond(coeffs: Coeffs, n: number, W: number): boolean {
  for (let k = n + 1; k <= W && k < coeffs.length; k++)
    if (!isKnownZero(coeffs[k])) return false;
  return true;
}

/** Whether `e` is positive for every `s > 0`: `s`, a positive constant, or a
 * product, a quotient, a root or a power with a real number exponent of
 * such terms (`1/s`, `2s`, `√s`, `s³`). */
function isPositiveForPositive(e: Expression, s: string): boolean {
  if (!e.has(s)) return e.isPositive === true;
  if (isSymbol(e)) return e.symbol === s;
  if (!isFunction(e)) return false;
  switch (e.operator) {
    case 'Multiply':
    case 'Divide':
      return e.ops.every((op) => isPositiveForPositive(op, s));
    case 'Sqrt':
      return isPositiveForPositive(e.op1, s);
    case 'Root':
    case 'Power':
      return (
        isNumber(e.op2) && e.op2.im === 0 && isPositiveForPositive(e.op1, s)
      );
  }
  return false;
}

/** Rewrite each `Abs(u)` in `e` to `u` when `u` is positive for `s > 0`
 * (`isPositiveForPositive()`), for a variable `s` that is positive where `e`
 * is expanded. Rebuilds a function node only when a child changed. */
function absOfVariable(
  ce: ComputeEngine,
  e: Expression,
  s: string
): Expression {
  if (isFunction(e, 'Abs') && isPositiveForPositive(e.op1, s)) return e.op1;
  if (!isFunction(e) || !e.has(s)) return e;
  let changed = false;
  const ops = e.ops.map((op) => {
    const r = absOfVariable(ce, op, s);
    if (r !== op) changed = true;
    return r;
  });
  return changed ? ce.function(e.operator, ops) : e;
}

/** Rewrite the exact atom `Ln(<s>)` to `Negate(Ln(x))` throughout `e` (the ∞
 * substitution `x = 1/s` gives `Ln(s) = −Ln(x)`, which does not fold via
 * `.subs()`). Rebuilds a function node only when a child actually changed. */
function rewriteLnAtom(
  ce: ComputeEngine,
  e: Expression,
  s: string,
  xExpr: Expression
): Expression {
  if (isFunction(e, 'Ln') && isSymbol(e.ops[0]) && e.ops[0].symbol === s)
    return ce.function('Negate', [ce.function('Ln', [xExpr])]);
  if (isFunction(e)) {
    let changed = false;
    const ops = e.ops.map((op) => {
      const r = rewriteLnAtom(ce, op, s, xExpr);
      if (r !== op) changed = true;
      return r;
    });
    return changed ? ce.function(e.operator, ops) : e;
  }
  return e;
}

/** Operators that are not smooth on the real axis: a step, a kink or a
 * choice by a condition. Their expansion at ±∞ is the one of the function
 * `1/s` is put in, at `s = 0`, where the derivative of a step is 0 and the
 * derivative of `|s|` is `Sign(0) = 0`: `1/|x|` at +∞ would lose its term
 * `1/x`. At a finite point, `isSmoothAt()` tells whether each of them is
 * smooth near the point. */
const NON_SMOOTH_OPERATORS = new Set([
  'Abs',
  'Sign',
  'Floor',
  'Ceil',
  'Round',
  'Truncate',
  'Fract',
  'Re',
  'Im',
  'Argument',
  'Conjugate',
  'Max',
  'Min',
  'Supremum',
  'Clamp',
  'Chop',
  'Rationalize',
  'GCD',
  'LCM',
  'Mod',
  'Remainder',
  'Heaviside',
  'PrimePi',
  'NextPrime',
  'Boole',
  'KroneckerDelta',
  'If',
  'Which',
]);

/** Whether an operator of `NON_SMOOTH_OPERATORS` applies to an operand that
 * depends on `x` in `e`. */
function holdsNonSmooth(e: Expression, x: string): boolean {
  if (!isFunction(e) || !e.has(x)) return false;
  if (NON_SMOOTH_OPERATORS.has(e.operator)) return true;
  return e.ops.some((op) => holdsNonSmooth(op, x));
}

/** Operators of `NON_SMOOTH_OPERATORS` with a kink or a jump where their
 * operand is 0. */
const KINK_AT_ZERO = new Set(['Abs', 'Sign', 'Heaviside']);

/** Steps of `NON_SMOOTH_OPERATORS`, with the offset of their jumps from the
 * integers: `Round` jumps at the half-integers. `Truncate` does not jump at
 * 0 (`stepJumpsAt()`). */
const STEP_JUMP_OFFSET: Record<string, number> = {
  Floor: 0,
  Ceil: 0,
  Fract: 0,
  Truncate: 0,
  Round: 0.5,
};

/**
 * Whether each operator of `NON_SMOOTH_OPERATORS` in `f` whose operand
 * depends on `x` is smooth near the finite point `x0`. The Taylor engines
 * differentiate `|u|` to `Sign(u)·u′` and a step to 0, and read the
 * derivatives at `x0`, where `Sign(0) = 0`: `|x|` at 0 would give `O(x⁴)`, and
 * `⌊x⌋` at 1 would give `1`, which is `0` for `x < 1`.
 *
 * `Abs`, `Sign` and `Heaviside` are smooth when their operand at `x0` is a
 * real number that is not 0, and the operand holds no number that is not
 * real (`|1 + i·x|` is `1 + x²/2`, not `1 + i·x`). A step is smooth when its
 * operand at `x0` is a real number away from its jumps. Every other operator
 * of the set (`Max`, `Mod`, `If`, …) is not.
 */
function isSmoothAt(f: Expression, x: string, x0: Expression): boolean {
  if (!isFunction(f) || !f.has(x)) return true;
  if (NON_SMOOTH_OPERATORS.has(f.operator)) {
    const op = f.operator;
    const kink = KINK_AT_ZERO.has(op);
    if (!kink && STEP_JUMP_OFFSET[op] === undefined) return false;
    if (holdsNonRealNumber(f.op1)) return false;
    let u = f.op1.subs({ [x]: x0 }).evaluate();
    if (f.nops === 2 && !kink) {
      // A step with a constant step `s` jumps where its operand divided by
      // `|s|` is at a jump of the step without one (`Floor(x, -2)` is
      // `Floor(x, 2)`).
      const s = f.op2;
      if (s.has(x) || holdsNonRealNumber(s)) return false;
      const step = s.evaluate();
      if (!isRealNonzero(step)) return false;
      u = f.engine.function('Divide', [u, step.abs()]).evaluate();
    } else if (f.nops !== 1) return false;
    if (kink ? !isRealNonzero(u) : !stepIsSmoothAt(op, u)) return false;
  }
  return f.ops.every((op) => isSmoothAt(op, x, x0));
}

/** Whether `e` holds a number literal that is not real, or `i`. */
function holdsNonRealNumber(e: Expression): boolean {
  if (isNumber(e)) return e.im !== 0;
  if (isSymbol(e)) return isLibraryConstant(e, 'ImaginaryUnit');
  return isFunction(e) && e.ops.some(holdsNonRealNumber);
}

/** A value whose distance to a point of a jump or a kink is below this
 * tolerance (relative above 1) is read as at that point. */
const SMOOTH_POINT_TOLERANCE = 1e-9;

/** The value of the constant `u` as a real machine number, or `undefined`
 * when it is not a real number. */
function realValue(u: Expression): number | undefined {
  const n = u.N();
  if (!isNumber(n) || n.im !== 0 || !Number.isFinite(n.re)) return undefined;
  return n.re;
}

/** Whether the constant `u` is a finite real number that is not 0. A number
 * literal is decided exactly, another constant by its numeric value. */
function isRealNonzero(u: Expression): boolean {
  if (isNumber(u)) return u.im === 0 && u.isFinite === true && !u.isSame(0);
  const v = realValue(u);
  return v !== undefined && Math.abs(v) > SMOOTH_POINT_TOLERANCE;
}

/** Whether the step `op` (a key of `STEP_JUMP_OFFSET`) is smooth at its
 * operand value `u`, a constant. */
function stepIsSmoothAt(op: string, u: Expression): boolean {
  const v = realValue(u);
  if (v === undefined) return false;
  const w = v - STEP_JUMP_OFFSET[op];
  const nearest = Math.round(w);
  // `Truncate` is constant (0) on (−1, 1).
  if (op === 'Truncate' && nearest === 0) return true;
  const rat = asRational(u);
  if (rat) {
    // An exact rational: a step jumps where `u` is an integer, and `Round`
    // where `2u` is an odd integer.
    const scale = BigInt(op === 'Round' ? 2 : 1);
    const num = BigInt(rat[0]) * scale;
    const den = BigInt(rat[1]);
    if (num % den !== BigInt(0)) return true;
    return op === 'Round' && (num / den) % BigInt(2) === BigInt(0);
  }
  return (
    Math.abs(w - nearest) > SMOOTH_POINT_TOLERANCE * Math.max(1, Math.abs(w))
  );
}

/** Whether `f` holds a quotient, or a power with a negative number as
 * exponent, whose divisor is 0 at `x = x0`. */
function holdsDivisorZeroAt(f: Expression, x: string, x0: Expression): boolean {
  if (!isFunction(f) || !f.has(x)) return false;
  const divisor =
    f.operator === 'Divide'
      ? f.op2
      : f.operator === 'Power' && isNumber(f.op2) && f.op2.isNegative === true
        ? f.op1
        : undefined;
  if (divisor?.has(x) && isKnownZero(divisor.subs({ [x]: x0 }).evaluate()))
    return true;
  return f.ops.some((op) => holdsDivisorZeroAt(op, x, x0));
}

/**
 * The expansion of `f` at +∞ (`sign = 1`) or −∞ (`sign = -1`), in powers of
 * `1/x`. It puts `x = sign/s` in `f` and expands at `s = 0⁺` in both
 * directions, because a root, a fractional power and a logarithm of `s` are
 * expanded for `s > 0` only: at −∞, `√(x²)` is `−x`, and `√(1/s²) = 1/s`
 * holds for `s = −1/x` but not for `s = 1/x`. A power `s^q` is mapped back to
 * `(−1)^q·x^{−q}` for an integer `q`, and to `(−x)^{−q}` otherwise.
 */
function seriesAtInfinity(
  f: Expression,
  x: string,
  sign: number,
  n: number,
  W: number,
  ce: ComputeEngine,
  resolveLimit?: LimitResolver
): Expression | undefined {
  if (holdsNonSmooth(f, x)) return undefined;
  const s = ce.temporaryName('s', f, x);
  // g(s) = f(sign/s); simplify to expose rational cancellations (e.g.
  // (x+1)/x → 1 + s). Safe here (top-level verb, not a simplification rule).
  // At −∞, `f(−x)` is simplified first, so that an odd function gives
  // `−arctan(1/s)`: the derivatives of `arctan(−1/s)` do not simplify, and
  // their limits at 0 are not found.
  const reflectedF =
    sign > 0
      ? f
      : f.subs({ [x]: ce.function('Negate', [ce.symbol(x)]) }).simplify();
  // The simplification can write `√(1/s²)` as `1/|s|`: the expansion is at
  // `s = 0⁺`, where `|s| = s`.
  const g = absOfVariable(
    ce,
    reflectedF
      .subs({ [x]: ce.function('Divide', [ce.One, ce.symbol(s)]) })
      .simplify(),
    s
  );
  if (holdsNonSmooth(g, s)) return undefined;
  if (crossesCutAt(g, s, ce.Zero)) return undefined;

  // Coefficients are evaluated at s = 0. When direct substitution is
  // non-finite, the coefficient is a one-sided limit: c_0 is lim_{x→±∞} f, and
  // higher coefficients are limits of the substituted derivatives as s → 0⁺.
  // Without an injected limit resolver these coefficients defer.
  const resolve = (gk: Expression, k: number): Expression | null => {
    if (!resolveLimit) return null;
    if (k === 0) {
      const inf = sign > 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
      const L = resolveLimit(f, x, inf, undefined, ce);
      if (L && L.isFinite !== false && L.isValid) return L;
    }
    const L2 = resolveLimit(gk, s, ce.Zero, 1, ce);
    return L2 && L2.isFinite !== false && L2.isValid ? L2 : null;
  };

  const xExpr = ce.symbol(x);
  // `x` at +∞, `−x` at −∞: the positive variable that `s` is the inverse of.
  const base = sign > 0 ? xExpr : ce.function('Negate', [xExpr]);
  // Map s^{p/d} back to x^{−p/d} (a negative s-power — a pole at ∞ — becomes a
  // positive power of x, i.e. the polynomial part of the asymptotic expansion).
  // At −∞ an integer power of `−x` is written as a power of `x`, and
  // `reflected()` gives its coefficient the sign `(−1)^{p/d}`.
  const power = (p: number, d = 1): Expression => {
    if (p === 0) return ce.One;
    if (p % d === 0) return ce.function('Power', [xExpr, ce.number(-p / d)]);
    return ce.function('Power', [base, ce.number([-p, d])]);
  };
  const reflected = (c: Expression, p: number, d: number): Expression =>
    sign < 0 && p % d === 0 && (p / d) % 2 !== 0 ? c.neg() : c;

  // When `g` holds a quotient with a divisor of 0 at s = 0 (`1/(1/s + 1)`),
  // each coefficient of the differentiation path is the limit of a derivative
  // that grows with the order. The Laurent series of `g` gives the same
  // coefficients without them, so it comes first, unless a coefficient holds
  // a logarithm of `s`.
  let laurent = holdsDivisorZeroAt(g, s, ce.Zero)
    ? expandLaurent(g, s, ce.Zero, ce, W)
    : undefined;
  if (!laurent || laurent.c.some((c) => c.has(s))) {
    let coeffs = expandByDerivative(g, s, ce.Zero, ce, W, resolve);
    if (coeffs) {
      const exact = isPolynomialInVar(g, s) && allZeroBeyond(coeffs, n, W);
      coeffs = coeffs.map((c, k) => reflected(c, k, 1));
      return assemble(ce, coeffs, n, W, power, exact);
    }
  }

  // A pole at ∞ (e.g. x²/(x−1)): `g` has a pole at s = 0 that the
  // differentiation path cannot carry — expand it as a Laurent series in s.
  if (laurent === undefined) laurent = expandLaurent(g, s, ce.Zero, ce, W);
  if (!laurent) return undefined;

  // Log-carrying coefficients hold exact `Ln(s)` atoms (from `lnLaurent`).
  const logCarrying = laurent.c.some((c) => c.has(s));
  if (logCarrying) {
    // For +∞, `s = 1/x` so `Ln(s) = −Ln(x)`: rewrite the atom back to `x`. For
    // −∞ (x < 0) the logarithm's argument is negative — no real expansion — so
    // keep deferring.
    if (sign < 0) return undefined;
    laurent = {
      ...laurent,
      c: laurent.c.map((c) => (c.has(s) ? rewriteLnAtom(ce, c, s, xExpr) : c)),
    };
    // Safety net: never leak the fresh variable `s`.
    for (let p = laurent.v; p <= laurent.hi; p++)
      if (coeffAt(ce, laurent, p).has(s)) return undefined;
  }

  const { v, d } = laurent;
  laurent = {
    ...laurent,
    c: laurent.c.map((c, i) => reflected(c, v + i, d)),
  };
  return assembleLaurent(ce, laurent, n, power, f);
}

// ─────────────────────────────────────────────────────────────────────────
//  Normal — strip BigO remainder terms
// ─────────────────────────────────────────────────────────────────────────

/**
 * Remove every `BigO(...)` term from `expr`, yielding the compilable/plottable
 * truncated polynomial. Idempotent; a passthrough on `BigO`-free input.
 */
export function normalStrip(expr: Expression): Expression {
  const ce = expr.engine;
  if (isFunction(expr, 'BigO')) return ce.Zero;
  if (isFunction(expr)) {
    return ce.function(
      expr.operator,
      expr.ops.map((op) => normalStrip(op))
    );
  }
  return expr;
}
