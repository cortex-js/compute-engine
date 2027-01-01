import { cacheOff } from '../../common/cache-switches.js';
import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';

import {
  limitFromAsymptoticExpansion,
  signFromAsymptoticExpansion,
} from './asymptotic-expansion.js';
import { differentiate } from './derivative.js';
import {
  polynomialDegree,
  getPolynomialCoefficients,
} from '../boxed-expression/polynomials.js';
import { beginStoreGuard } from '../boxed-expression/store-guard.js';
import {
  memoDepsStillValid,
  snapshotMemoDeps,
  type MemoDeps,
} from '../boxed-expression/collection-element-memo.js';
import {
  reduceTransformerHead,
  userFunctionLiteral,
  withValueShield,
} from '../boxed-expression/utils.js';
import { functionLiteralParameterNames } from '../boxed-expression/function-literal.js';
import { multiClauseState } from '../multi-clause.js';
import { withZeroProductsKept } from '../boxed-expression/hidden-values.js';
import { foldZeroProducts } from '../boxed-expression/maybe-zero.js';
import { implicitCompile } from '../implicit-compile.js';
import {
  callsOnlyPureLibraryOperators,
  zeroVerdict,
  leadingTermAbove,
  laurentDataNear,
} from './series.js';
import { expandOrthogonalPolynomials } from './orthogonal-expansion.js';
import { isLibraryConstantName, withVariableRenamed } from './solver-utils.js';
import { freeParts, mapFreeParts } from '../boxed-expression/binders.js';
import { expand, expandAll } from '../boxed-expression/expand.js';
import { contextAssumptions } from '../boxed-expression/constraint-subject.js';
import { rationalPartsAsWritten } from '../boxed-expression/rational-body.js';
import { isTransitivelyPure } from '../boxed-expression/transitive-purity.js';
import {
  asExactSmallInteger,
  exactRationalExponent,
} from '../boxed-expression/numerics.js';
import {
  combinedExponents,
  nestedExponents,
} from '../boxed-expression/branch-exponents.js';
import { add as rationalAdd } from '../numerics/rationals.js';
import { lcm } from '../numerics/numeric-bigint.js';
import type { Rational } from '../numerics/types.js';
import {
  limit as numericLimit,
  LIMIT_PROBE_ITERATION_BUDGET,
} from '../numerics/numeric.js';
import {
  checkDeadline,
  CancellationError,
  isIterationLimitCancellation,
} from '../../common/interruptible.js';
import {
  isFunction,
  isNumber,
  isSymbol,
  sym,
} from '../boxed-expression/type-guards.js';
import { isLibraryConstant, isLibraryOperator } from '../library-shadowing.js';
import {
  type UnitEnvironment,
  sameUnitEnvironmentStamp,
  unitEnvironmentStamp,
} from '../binding-unit.js';
import {
  exactlyEqual,
  exactZeroVerdict,
  expandedTermCount,
  hasIrrationalAlgebraic,
  isUnfoldedZero,
} from './contour.js';

// The base `Expression` type exposes operands only after a type-guard narrows it
// to a function (`isFunction`). Internally we always hold real boxed expressions
// whose `op1`/`op2`/`op3`/`ops` getters are always present (returning `Nothing`
// / `[]` for non-functions), so read them through these thin typed accessors.
const o1 = (e: Expression): Expression =>
  (e as unknown as { op1: Expression }).op1;
const o2 = (e: Expression): Expression =>
  (e as unknown as { op2: Expression }).op2;
const oo = (e: Expression): ReadonlyArray<Expression> =>
  (e as unknown as { ops: ReadonlyArray<Expression> | null }).ops ?? [];

/**
 * Symbolic limit evaluation.
 *
 * A best-effort *symbolic* companion to the numeric (Richardson) limit path:
 * given the body of a `Limit`, it tries to produce an **exact closed form**
 * (`lim_{x→2} x²+1 = 5`, `lim_{x→0} sin x/x = 1`, `lim_{x→∞} (3ˣ+5ˣ)^{1/x} = 5`).
 * It returns `undefined` whenever it cannot determine the limit, so the caller
 * falls back to the numeric path — the symbolic path is purely additive and
 * cannot regress existing behavior.
 *
 * Strategies, in rough order of application:
 *  - constant (body free of the variable);
 *  - finite point: direct substitution (continuous case), then algebraic
 *    cancellation, then L'Hôpital for 0/0 and ∞/∞ (reuses `differentiate`);
 *  - infinite point: the asymptotic expansion (`limitByExpansionAtInfinity()`),
 *    then a "leading-order" rewrite that replaces every sum with its
 *    asymptotically-dominant term(s) (a Gruntz-lite — `3ˣ+5ˣ → 5ˣ`,
 *    `sin x+ln x → ln x`), then a structural evaluation of the simplified form
 *    (polynomial/rational growth, exp/ln, products, `f^g` via `exp(g·ln f)`,
 *    bounded `sin`/`cos`/`arctan`).
 *
 * @param body     the function body, e.g. `Divide(Sin(x), x)`
 * @param x        the limit variable name
 * @param point    the limit point (a number, or ±∞)
 * @param dir      +1 (from the right), −1 (from the left), 0/undefined (both)
 * @param genericParameters  use the limit at infinity of a rational function
 *   for generic values of its parameters. Set it only when no parameter has a
 *   value that is hidden: the limit at that value can be another one.
 */
export function symbolicLimit(
  body: Expression,
  x: string,
  point: Expression,
  dir: number | undefined,
  ce: ComputeEngine,
  genericParameters = false
): Expression | undefined {
  // The strategies find the variable by its name. A variable with the name of a
  // library constant (`ExponentialE`) gets another name, because the body can
  // hold the constant too: the base that `Exp` makes.
  if (isLibraryConstantName(ce, x))
    return withVariableRenamed(
      body,
      x,
      (body, x) => {
        const r = symbolicLimit(body, x, point, dir, ce, genericParameters);
        return r?.has(x) ? undefined : r;
      },
      point
    );
  // A `Function` literal wraps its body in a `Block` (`(x) ↦ {body}`); unwrap
  // it so the structural strategies see the actual operator (Divide, Power…).
  while (body.operator === 'Block' && oo(body)?.length === 1) body = o1(body);
  // The strategies read the value of a call at the point.
  const written = body;
  const isLimit = callMayJump(body, [x])
    ? (r: Expression) => agreesWithSamples(r, written, x, point, dir, ce)
    : () => true;
  // A product `0·x` of the body is 0 at each finite `x`. The products that the
  // strategies build with the limit point (`0·f(0)`) are kept below.
  body = foldZeroProducts(body, [x]);
  // The fold keeps a divisor `0·x²`, which the comparison of growths would
  // read as `x²`
  if (
    isLibraryOperator(body, 'Divide') &&
    o1(body).type.matches('number') &&
    !isNumber(o2(body)) &&
    foldZeroProducts(o2(body), [x]).isSame(0)
  )
    return foldZeroProducts(o1(body), [x]).isSame(0)
      ? ce.NaN
      : ce.ComplexInfinity;
  const savedGeneric = allowGenericParameters;
  allowGenericParameters = genericParameters;
  // Each call has its own cache of growth comparisons: a nested call (the
  // limit at a symbolic point, a bound of an integral) can run in another
  // scope, where the same names have other declarations. The budget of
  // comparisons is shared with the outermost call, so that nested calls do
  // not multiply the cost.
  const savedCache = growthCache;
  const savedDiffs = growthDiffs;
  const savedFailures = growthFailures;
  const ownsBudget = growthBudget === undefined;
  growthCache = new Map();
  growthDiffs = new Map();
  growthFailures = new Map();
  if (ownsBudget) growthBudget = { left: MAX_GROWTH_COMPARISONS };
  const ownsLHopitalBudget = lHopitalStepsLeft === undefined;
  if (ownsLHopitalBudget) lHopitalStepsLeft = MAX_LHOPITAL_STEPS;
  try {
    const r = withZeroProductsKept(() =>
      symbolicLimitUncached(body, x, point, dir, ce)
    );
    return r !== undefined && isLimit(r) ? r : undefined;
  } finally {
    allowGenericParameters = savedGeneric;
    growthCache = savedCache;
    growthDiffs = savedDiffs;
    growthFailures = savedFailures;
    if (ownsBudget) growthBudget = undefined;
    if (ownsLHopitalBudget) lHopitalStepsLeft = undefined;
  }
}

function symbolicLimitUncached(
  body: Expression,
  x: string,
  point: Expression,
  dir: number | undefined,
  ce: ComputeEngine
): Expression | undefined {
  try {
    let b = body;

    // A `Return` ends the function literal with its value, so a body that is
    // `Return(v)` has the limit of `v`. This code substitutes into the body
    // and never runs it, so a `Return` anywhere else (a statement block, a
    // branch) cannot be read here: decline and let the caller fall back
    // (CE-400).
    if (b.operator === 'Return' && oo(b)?.length === 1) b = o1(b);
    else if (b.has('Return')) return undefined;

    // A transformer head (`Limit(Simplify(f), …)`, e.g. from the pipeline
    // `f |> Simplify |> Limit`) is a computation step: reduce it so the
    // structural strategies see the transformed expression rather than an
    // opaque `Simplify` node. Shield the limit variable while reducing: the
    // `Simplify` operator evaluates its argument, so a value-bound limit
    // variable (`x := 5`) would fold `Simplify(x²)` to `25` before the limit
    // is taken. It is a bound variable — its assigned value must not apply.
    b = withValueShield(ce, [x], () => reduceTransformerHead(b, [x]));

    // Soundness guard for special-function poles. The structural strategies
    // (notably direct substitution) don't model the poles of Gamma/Digamma/…,
    // so `(x+1)·Digamma(x)` at -1 substitutes `Digamma(-1)` as a finite symbol
    // and returns a WRONG 0. If a special function provably blows up at the
    // finite limit point, resolve the limit from the exact Laurent expansion
    // about the point instead (item 7c: the constant term is exactly the
    // quantity a leading-term rewrite gets wrong — `lim_{x→0} Gamma(x) − 1/x
    // = −γ`, not 0). When the Laurent kernel declines (branch point,
    // essential singularity, exhausted window) or the expansion has a pole
    // (negative valuation), defer (return undefined) so the caller falls back
    // rather than risk a wrong value — two-sided pole limits stay inert
    // engine-wide (`lim 1/x²` at 0), and this path keeps that convention.
    // Detection uses the pole-aware `N()` store (item 7), so it covers any
    // argument that lands on a pole.
    if (point.isFinite === true && b.has(SPECIAL_POLE_FNS)) {
      for (const fn of SPECIAL_POLE_FNS) {
        for (const s of b.getSubexpressions(fn)) {
          const at = s.subs({ [x]: point }).N();
          if (at.isNaN === true || at.isFinite !== true) {
            // W = 3: only the constant term is consulted, and the kernel
            // deepens internally where a denominator demands it.
            // Negative valuation: a genuine pole — resolve to a signed
            // infinity when the direction/parity allows (see
            // signedPoleInfinity); otherwise defer as before. Never fall
            // through to the structural strategies: direct substitution
            // does not model these poles (that is this guard's purpose).
            const L = laurentDataNear(b, x, point, dir ?? 0, ce, 3);
            return L ? limitOfLaurent(L, x, dir ?? 0, ce) : undefined;
          }
        }
      }
    }

    // A complex approach has no preferred ray. Only the degree comparison
    // of a rational function applies independently of the direction.
    if (point.isSame(ce.ComplexInfinity)) {
      const r = rationalLimitAtInfinity(b, x, ce);
      return r?.isInfinity ? ce.ComplexInfinity : r;
    }
    if (hasIndeterminateProduct(b, x, point, ce)) return undefined;
    // At infinity, the expansion comes first: it computes the terms that decide
    // the limit, also when the largest ones cancel, and it is faster than the
    // comparisons of growth. The strategies of `limitDispatch()` are for the
    // functions outside its scale, and for a coefficient whose zero or sign it
    // does not prove (a sum of decimal numbers that cancel).
    const limitOf = (b: Expression): Expression | undefined =>
      limitByExpansionAtInfinity(b, x, point, ce) ??
      limitDispatch(b, x, point, dir ?? 0, ce, 0);
    let r = limitOf(b);
    // The strategies do not know the growth of an orthogonal polynomial, so
    // at infinity a call of a literal degree is written out when they give no
    // answer. At a finite point it is not: the polynomial of a high degree
    // evaluated at a float loses its digits to cancellation, and the call
    // does not.
    if (r === undefined && point.isInfinity === true) {
      const expanded = withValueShield(ce, [x], () =>
        expandOrthogonalPolynomials(b, x)
      );
      if (expanded !== b) {
        b = expanded;
        r = limitOf(b);
      }
    }
    if (r === undefined) return limitAtSymbolicPoint(b, x, point, dir, ce);
    if (r.isNaN === true) return undefined;
    // A limit in terms of a parameter is the GENERIC answer: `1/a` for
    // `lim_{x→a} 1/x`, although the limit does not exist at `a = 0`. The one
    // exception is an answer with a jump at a value the parameter can take:
    // `|a|/a` for `lim_{x→a} |x|/x` is `1` or `−1`, and it is not the limit
    // at `a = 0` from either side.
    if (limitResultHasJump(r, b)) return undefined;
    return r;
  } catch (e) {
    // A deadline/interrupt must unwind to the public evaluate boundary rather
    // than be swallowed as "couldn't determine the limit" (which would then
    // launch the numeric fallback and blow the budget a second time). Only
    // genuine internal errors are absorbed into an `undefined` (defer) result.
    if (e instanceof CancellationError) throw e;
    return undefined;
  }
}

/** True when `body` has a product of an infinite coefficient and a factor that is 0, or
 * has no value, at `point`: `∞·x` at 0 is infinite for each other `x`, and the
 * strategies would read `0·∞` as 0. */
function hasIndeterminateProduct(
  body: Expression,
  x: string,
  point: Expression,
  ce: ComputeEngine
): boolean {
  if (!body.has('Multiply')) return false;
  return body.getSubexpressions('Multiply').some((product) => {
    const factors = oo(product) ?? [];
    if (!product.has(x) || !factors.some((f) => isNumber(f) && f.isInfinity))
      return false;
    const at = ce
      .function(
        'Multiply',
        factors.filter((f) => !isNumber(f))
      )
      .subs({ [x]: point })
      .N();
    return at.isSame(0) || (at.unknowns.length === 0 && at.isFinite !== true);
  });
}

/** The tests of the coefficients of an asymptotic expansion. */
const EXPANSION_TESTS = {
  isZero: (c: Expression) => isIdenticallyZero(c) === true,
  isNonZero: (c: Expression) =>
    isKnownNonZero(c) || isIdenticallyZero(c) === false,
  sign: constantSign,
};

/**
 * The limit at an infinite point from the asymptotic expansion of `body`
 * (`limitFromAsymptoticExpansion()`), which computes the terms that remain when
 * the largest ones cancel.
 *
 * As in `parametricRationalLimitAtPosInf()`, a body with parameters needs
 * `allowGenericParameters`: a coefficient with a parameter is read as not 0,
 * and the caller of `symbolicLimit()` computes the limit with the values of the
 * parameters when there is no limit in their symbols.
 *
 * `ComplexInfinity` is not a point here: the expansion holds only for a real
 * variable that goes to one end of the real line.
 */
export function limitByExpansionAtInfinity(
  body: Expression,
  x: string,
  point: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!point.isSame(ce.PositiveInfinity) && !point.isSame(ce.NegativeInfinity))
    return undefined;
  if (!allowGenericParameters && body.unknowns.some((name) => name !== x))
    return undefined;
  const g =
    point.isNegative === true ? body.subs({ [x]: ce.symbol(x).neg() }) : body;
  const limit = limitFromAsymptoticExpansion(g, x, EXPANSION_TESTS);
  if (limit === undefined) return undefined;
  return limit.isInfinity === true || isDefiniteValue(limit, x)
    ? limit
    : undefined;
}

/**
 * The limit of `body` as `x → point` when the point is not a number literal
 * (a symbol `a`, or an expression such as `a + 1` or `π`), from the limit at
 * the number literal 0: `lim_{x→a} f(x) = lim_{t→0} f(a + t)`, with the same
 * direction. The strategies that resolve a pole, a logarithm or a jump read
 * the Laurent expansion of the body about the point, and that expansion
 * needs a point that is known to be finite: a symbol `a` is not, so
 * `lim_{x→a⁺} 1/(x − a)` stayed unevaluated while `lim_{x→0⁺} 1/x` is `+∞`.
 * After the shift, the point is 0 and `1/(x − a)` is `1/t`.
 *
 * The shift is exact, so a limit that depends on the sign of a parameter
 * still declines: `1/(x² − a²)` at `a⁺` is `1/(2at + t²)`, whose leading
 * coefficient `2a` has no known sign. The point is read as generic, as
 * direct substitution already reads it (`lim_{x→a} x² = a²`).
 *
 * Canonicalization does not collect like terms, so the substitution gives
 * `1/(a − a + t)`: each sum that contains `t` is evaluated again, which
 * collects the terms (`1/t`). Only the sums are evaluated, so the structure
 * that the strategies read (a quotient, a product) is kept.
 *
 * The fresh variable `t` is declared `real` in a temporary scope, so it has
 * no binding outside this function. A result that still contains it is
 * discarded. Returns `undefined` when the point is a number literal, an
 * infinity, contains `x`, or when the limit at 0 is not found.
 */
function limitAtSymbolicPoint(
  body: Expression,
  x: string,
  point: Expression,
  dir: number | undefined,
  ce: ComputeEngine
): Expression | undefined {
  if (isNumber(point) || !point.isValid) return undefined;
  if (point.isInfinity === true || point.isFinite === false) return undefined;
  if (point.has(x)) return undefined;
  const t = ['t', 's', 'u', 'w', 'q', 'tau', 'xi', 'eta'].find(
    (name) => name !== x && !body.has(name) && !point.has(name)
  );
  if (t === undefined) return undefined;
  ce.pushScope();
  try {
    ce.declare(t, 'real');
    const collect = (e: Expression): Expression => {
      if (!isFunction(e) || !e.has(t)) return e;
      const rebuilt = ce.function(e.operator, e.ops.map(collect));
      return rebuilt.operator === 'Add' ? rebuilt.evaluate() : rebuilt;
    };
    const shifted = collect(
      body.subs({ [x]: ce.function('Add', [point, ce.symbol(t)]) })
    );
    const r = symbolicLimit(shifted, t, ce.Zero, dir, ce);
    if (r === undefined || r.has(t)) return undefined;
    return r;
  } finally {
    ce.popScope();
  }
}

// Special functions whose poles the structural limit strategies don't model.
// Elementary functions (ln, sin, …) are handled by the dispatch and excluded —
// listing them here would needlessly defer limits like `lim x·ln x`.
const SPECIAL_POLE_FNS = [
  'Gamma',
  'Digamma',
  'Trigamma',
  'PolyGamma',
  'Zeta',
  'Beta',
  'GammaLn',
];

const MAX_DEPTH = 14;

/**
 * The number of L'Hôpital steps at a finite point during the outermost
 * `symbolicLimit()` call. `MAX_DEPTH` bounds one chain, but each step can take
 * the limits of several quotients, and the derivatives of `e^{−1/x}/x` do not
 * become simpler. Most limits that are found use fewer than 15 steps, and a
 * few use 40. Without a step left, the limit stays unevaluated.
 */
const MAX_LHOPITAL_STEPS = 48;
let lHopitalStepsLeft: number | undefined;

function limitDispatch(
  e: Expression,
  x: string,
  point: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number
): Expression | undefined {
  if (depth > MAX_DEPTH) return undefined;
  // The symbolic recursion (leading-order rewrites, L'Hôpital differentiation of
  // exp/log towers) can grind for many minutes on hard Gruntz-class limits.
  // When the host sets a time limit, the evaluation deadline bounds it, and
  // the throw unwinds to the public boundary; with no time limit,
  // `checkDeadline()` does nothing. The nested limits of the growth
  // comparisons have a bound of their own (`MAX_GROWTH_COMPARISONS`).
  checkDeadline(ce._deadlineFrame);
  if (!e.has(x)) return e.evaluate();

  if (point.isInfinity === true) {
    // Map x → −∞ onto x → +∞ via the substitution x ↦ −x.
    const g =
      point.isNegative === true ? e.subs({ [x]: ce.symbol(x).neg() }) : e;
    return limitAtPosInfPrepared(g, x, ce, depth);
  }

  return limitAtFinite(e, x, point, dir, ce, depth);
}

/**
 * The limit of `g` as x → +∞, after the rewrites and checks that every
 * limit at infinity needs before `limitAtPosInf()`. Both a limit of the
 * caller and the nested limit of a growth comparison
 * (`logMagnitudeCompare()`) start here: without these steps, the nested
 * limit of `√(x + x^{0.9}) − √x` went to the leading-order rewrite, which
 * replaces both terms by `√x`, and gave 0, not `+∞`.
 */
function limitAtPosInfPrepared(
  g0: Expression,
  x: string,
  ce: ComputeEngine,
  depth: number
): Expression | undefined {
  checkDeadline(ce._deadlineFrame);
  if (!g0.has(x)) return g0.evaluate();
  g0 = removeEventualCaps(g0, x);
  const bounded = boundedRemainderRatio(g0, x, ce);
  if (bounded !== undefined) return bounded;
  let g = withoutJumpsAtPosInf(g0, x, ce, depth);
  if (!g.has(x)) return limitOfConstant(g);
  // The written degree can include a term with a zero coefficient.
  if (
    g.has('Multiply') &&
    g
      .getSubexpressions('Multiply')
      .some((p) =>
        oo(p).some(
          (c) =>
            c.isSame(0) ||
            (isSymbol(c) &&
              c.symbol !== x &&
              c.valueDefinition?.value?.isSame(0))
        )
      )
  ) {
    const r = rationalLimitAtInfinity(g, x, ce);
    if (r !== undefined) return r;
  }
  // Combine cancellation-prone `ln`/`√` differences BEFORE any leading-order
  // or growth ranking: co-dominant pairs like `ln(x+1) − ln x` (~1/x) defeat
  // the asymptotic pass, which ranked them by their (cancelling) leading
  // terms and produced wrong finite limits — `x·(ln(x+1) − ln x)` → 0
  // instead of 1 (CORRECTNESS_FINDINGS P0-3). The combined forms
  // (`ln((x+1)/x)`, conjugate quotients) are handled exactly by the
  // existing strategies.
  g = combineCancellingPairs(g, x, ce);
  // The strategies at infinity read the SIGN of a term to choose between
  // `+∞` and `−∞`, which has no meaning for a complex value: `i·x` was
  // read as `+∞`, so `e^{ix}` gave `+∞` and `Erf(ix)` gave `1`. An
  // expression with a non-real constant is resolved through its real and
  // imaginary parts instead, or declined. This test comes before the
  // numeric stability test below, whose probes read a complex value as
  // `NaN`.
  if (hasNonRealConstant(g)) return complexLimitAtPosInf(g, x, ce, depth);
  // Bail *before* simplify (which can distribute and mangle the structure) if
  // any subexpression cancels catastrophically or overflows at the probes —
  // the symbolic pass can't rank such a form, so defer to the numeric limit.
  // A term with a parameter (`m·x`) has no value at a probe and reads as an
  // overflow. A rational function needs no probe: its leading terms decide.
  if (numericallyUnstable(g, x, ce, 0))
    return parametricRationalLimitAtPosInf(g, x, ce);
  // `simplify` is otherwise helpful at infinity (the leading-order rewrite
  // handles sums); at a finite point it can distribute a quotient into a sum
  // and defeat L'Hôpital, so the finite path keeps the structure instead.
  const s = g.simplify();
  const bySum = sumOfTermLimitsAtPosInf(s, x, ce, depth);
  if (bySum !== undefined) return bySum;
  const r = limitAtPosInf(s, x, ce, depth);
  if (r !== undefined) return r;
  // The strategies at infinity read the growth of the terms, and they do
  // not see a product such as `x·(e^{1/x} − 1)`, whose factors go to `+∞`
  // and to 0. The series of the function with `x = 1/u` at `u = 0` gives
  // its exact limit (1) when that series has no negative power.
  return constantTermAtInfinity(g, x, ce);
}

/** Beyond a finite cap, Min(x, c) is exactly c. Restrict the walk to
 * arithmetic and rounding, so it never crosses a variable binding. */
export function removeEventualCaps(e: Expression, x: string): Expression {
  if (!isFunction(e) || !e.has('Min') || !e.has(x) || !isLibraryOperator(e))
    return e;
  if (e.operator === 'Min' && e.nops === 2) {
    const c = isSymbol(e.op1, x)
      ? e.op2
      : isSymbol(e.op2, x)
        ? e.op1
        : undefined;
    if (c && isNumber(c) && c.isFinite && c.im === 0) return c;
  }
  if (
    ![
      'Add',
      'Multiply',
      'Divide',
      'Power',
      'Negate',
      'Floor',
      'Ceil',
      'Round',
      'Truncate',
    ].includes(e.operator)
  )
    return e;
  const ops = e.ops.map((op) => removeEventualCaps(op, x));
  return ops.every((op, i) => op === e.ops[i])
    ? e
    : e.engine.function(e.operator, ops);
}

/**
 * A bounded remainder divided by a growing denominator vanishes. The
 * numeric ladder can miss this when all its samples are integers.
 */
export function boundedRemainderRatio(
  e: Expression,
  x: string,
  ce: ComputeEngine
): Expression | undefined {
  if (!isFunction(e, 'Divide') || !isLibraryOperator(e)) return undefined;
  const { op1: n, op2: d } = e;
  if (!isFunction(n) || !isLibraryOperator(n)) return undefined;
  const rounded = (f: Expression) =>
    isFunction(f) &&
    f.nops === 1 &&
    ['Floor', 'Ceil', 'Round', 'Truncate'].includes(f.operator) &&
    isLibraryOperator(f);
  const variable = (f: Expression) => isSymbol(f, x);
  // A polynomial in `floor(x)` grows as the same polynomial in `x`.
  const rounding = n
    .getSubexpressions('Floor')
    .concat(...['Ceil', 'Round', 'Truncate'].map((h) => n.getSubexpressions(h)))
    .find((f) => rounded(f) && isFunction(f) && variable(f.op1));
  if (rounding && polynomialDegree(d, x) > 0) {
    const name = ce.temporaryName(x, e);
    const at = (f: Expression): Expression =>
      f.isSame(rounding)
        ? ce.symbol(name)
        : isFunction(f) && f.has(x)
          ? ce.function(f.operator, f.ops.map(at))
          : f;
    const p = at(n);
    if (!p.has(x) && polynomialDegree(p, name) > 0)
      return rationalLimitAtInfinity(p.subs({ [name]: x }).div(d), x, ce);
  }
  // An additive real constant disappears along with the rounding error.
  // Only remove it for the growth and equality checks.
  const withoutOffset = (f: Expression) => {
    if (!isFunction(f, 'Add') || !isLibraryOperator(f)) return f;
    const rest = f.ops.filter(
      (t) => !(isNumber(t) && t.isFinite && t.im === 0)
    );
    return rest.length === 1 ? rest[0] : f;
  };
  const u = withoutOffset(d);
  const grows =
    variable(u) ||
    (isFunction(u, 'Sqrt') && isLibraryOperator(u) && variable(u.op1)) ||
    (isFunction(u, 'Power') &&
      isLibraryOperator(u) &&
      ((variable(u.op1) &&
        isNumber(u.op2) &&
        u.op2.isPositive === true &&
        u.op2.isFinite === true) ||
        (isLibraryConstant(u.op1, 'ExponentialE') && variable(u.op2))));
  if (!grows) return undefined;
  if (rounded(n) && withoutOffset(n.op1).isSame(u)) return ce.One;
  if (
    rounded(n) &&
    n.op1.unknowns.every((name) => name === x) &&
    callsOnlyPureLibraryOperators(n.op1) &&
    isRealWherever(n.op1, x)
  )
    return rationalLimitAtInfinity(n.op1.div(d), x, ce);
  if (
    ['Mod', 'Remainder'].includes(n.operator) &&
    variable(n.op1) &&
    isNumber(n.op2) &&
    n.op2.isFinite &&
    n.op2.im === 0 &&
    !n.op2.is(0)
  )
    return ce.Zero;
  if (n.operator === 'Add' && allowGenericParameters && n.has(['Sin', 'Cos'])) {
    const rest = n.ops.filter(
      (term) =>
        !(
          ['Sin', 'Cos'].includes(term.operator) &&
          isLibraryOperator(term) &&
          variable(o1(term))
        )
    );
    if (rest.length > 0 && rest.length < n.nops)
      return rationalLimitAtInfinity(ce.function('Add', rest).div(d), x, ce);
  }
  return undefined;
}

/** The `genericParameters` argument of the active `symbolicLimit()` call. */
let allowGenericParameters = false;

/** The largest number of terms that `parametricRationalLimitAtPosInf()`
 * expands. A larger power of a sum takes seconds. */
const MAX_RATIONAL_LIMIT_TERMS = 1024;

/**
 * The limit as x → +∞ of a rational function of `x` whose coefficients hold
 * a parameter, from its leading terms `a·x^n / (b·x^d)`: 0 when `n < d`,
 * `a/b` when `n = d`, and the infinity with the sign of `a/b` when `n > d`.
 * `undefined` when `e` is not such a function or when the sign is not known.
 *
 * The limit is the one for generic values of the parameters, as `1/(c·x)`
 * gives 0 although it has no value at `c = 0`. But `b` must not be 0 for all
 * values: `x/(((c + 1)² − c² − 2c − 1)·x² + 1)` is `x`. A leading coefficient
 * that is proved 0 is dropped, and one that is not decided is refused in the
 * denominator. In the numerator it is not a problem: for `n ≤ d` the result
 * is correct when `a` is 0, and for `n > d` a sign proves that `a` is not 0.
 */
function parametricRationalLimitAtPosInf(
  e: Expression,
  x: string,
  ce: ComputeEngine
): Expression | undefined {
  if (!allowGenericParameters || !e.unknowns.some((name) => name !== x))
    return undefined;
  return rationalLimitAtInfinity(e, x, ce);
}

function rationalLimitAtInfinity(
  e: Expression,
  x: string,
  ce: ComputeEngine
): Expression | undefined {
  if (!allowGenericParameters && e.unknowns.some((name) => name !== x))
    return undefined;
  if (hasInfinitySubterm(e) || !isTransitivelyPure(e)) return undefined;
  const parts = rationalPartsAsWritten(e, x);
  if (parts === undefined) return undefined;
  // The coefficients are a dense array: the degree is bounded too.
  if (
    parts.some(
      (p) =>
        expandedTermCount(p) > MAX_RATIONAL_LIMIT_TERMS ||
        polynomialDegree(p, x) > MAX_RATIONAL_LIMIT_TERMS
    )
  )
    return undefined;
  const num = getPolynomialCoefficients(parts[0], x);
  const den = getPolynomialCoefficients(parts[1], x);
  if (num === null || den === null) return undefined;
  // A matrix or a list is not a coefficient of this quotient.
  if (
    ![...num, ...den].every((c) => c.type.isUnknown || c.type.matches('number'))
  )
    return undefined;

  let d = den.length - 1;
  while (d >= 0 && isIdenticallyZero(den[d]) === true) d -= 1;
  if (d < 0 || isIdenticallyZero(den[d]) !== false) return undefined;
  let n = num.length - 1;
  while (n > d && isIdenticallyZero(num[n]) === true) n -= 1;
  if (n < d) return ce.Zero;

  const ratio = ce.function('Divide', [num[n], den[d]]).simplify().evaluate();
  if (!isDefiniteValue(ratio, x)) return undefined;
  if (n === d) return ratio;
  const sign = constantSign(ratio);
  if (sign === 0) return undefined;
  return sign > 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
}

/**
 * Whether the coefficient `c` is 0 for all values of its unknowns: `true`
 * when it is proved 0, `false` when it is proved not 0 for generic values
 * (`isGenericallyNonzero()`), and `undefined` when this is not decided.
 */
function isIdenticallyZero(c: Expression): boolean | undefined {
  if (c.unknowns.length === 0) return exactZeroVerdict(c);
  const v = expandAll(c).evaluate().simplify();
  if (isNumber(v)) return v.isSame(0);
  if (v.isPositive === true || v.isNegative === true) return false;
  // The unknowns must be independent: with `a + b = 1` assumed, `a + b − 1`
  // is 0. Strict inequalities keep an interval of real values, but can leave
  // one integer (`0 < a < 2`). An inequality that is not strict can be an
  // equality, with another one, with the declared type (`a ≤ 1` for a
  // `real<1..>`) or alone (`a² ≤ 0`). A single bound such as `a ≥ 0` keeps a
  // half-line of values.
  const hasInteger = v.unknowns.some((name) =>
    c.engine.symbol(name).type.matches('integer')
  );
  const facts = [...contextAssumptions(c.engine).entries()].map(([f]) => f);
  for (const fact of facts) {
    if (fact.operator === 'NotEqual' || isSingleBound(fact, facts)) continue;
    if (!hasInteger && ['Less', 'Greater'].includes(fact.operator)) continue;
    if (v.unknowns.some((name) => fact.has(name))) return undefined;
  }
  return isGenericallyNonzero(v) ? false : undefined;
}

/** Whether `fact` is a bound of one unknown, linear in it (`2a − 3 ≤ 0`), that
 * no other fact names and whose declared type has no bound. */
function isSingleBound(
  fact: Expression,
  facts: ReadonlyArray<Expression>
): boolean {
  if (!['Less', 'LessEqual', 'Greater', 'GreaterEqual'].includes(fact.operator))
    return false;
  if (fact.unknowns.length !== 1) return false;
  const name = fact.unknowns[0];
  const { type } = fact.engine.symbol(name);
  return (
    (type.isUnknown || typeof type.type === 'string') &&
    oo(fact).every((side) => {
      const degree = polynomialDegree(side, name);
      return degree === 0 || degree === 1;
    }) &&
    facts.every((f) => f === fact || !f.has(name))
  );
}

/**
 * Whether the form of `v` proves that it is not 0 for generic values of its
 * unknowns. The proof uses no numeric sample: `⌊a⌋` and `√(a²) + a` are not 0
 * at a sample, but they are 0 on an interval.
 *
 * - A symbol, and `e^u`.
 * - A product, a quotient, a power, a root or an absolute value of such parts.
 * - A sum that is a polynomial with rational coefficients and does not expand
 *   to 0. It can still be 0 on a finite set, so an unknown with a type such
 *   as `integer<0..1>` proves nothing.
 * - The sine or cosine of such a polynomial, when no unknown is an integer:
 *   `sin(2π·k)` is 0 for each integer `k`.
 */
function isGenericallyNonzero(v: Expression): boolean {
  if (v.unknowns.length === 0) return exactZeroVerdict(v) === false;
  // A type such as `integer<0..0>` proves that a symbol is 0.
  if (isSymbol(v)) return v.isEqual(0) !== true;
  switch (v.operator) {
    case 'Negate':
    case 'Multiply':
    case 'Divide':
      return oo(v).every(isGenericallyNonzero);
    case 'Sqrt':
    case 'Root':
    case 'Abs':
    case 'Power':
      return isGenericallyNonzero(o1(v));
    case 'Exp':
      return true;
    case 'Add':
      return (
        isNonzeroRationalPolynomial(v) &&
        v.unknowns.every((name) => hasInfiniteDomain(v.engine.symbol(name)))
      );
    case 'Sin':
    case 'Cos': {
      const u = o1(v);
      return (
        isNonzeroRationalPolynomial(u) &&
        u.unknowns
          .map((name) => v.engine.symbol(name))
          .every((s) => hasInfiniteDomain(s) && !s.type.matches('integer'))
      );
    }
    default:
      return false;
  }
}

/** Whether the type of the symbol `s` is a numeric type with infinitely many
 * values, or is not known. */
function hasInfiniteDomain(s: Expression): boolean {
  if (s.type.isUnknown) return true;
  if (!s.type.matches('number')) return false;
  const t = s.type.type;
  if (typeof t === 'string') return true;
  if (t.kind !== 'numeric') return false;
  if (!Number.isFinite(t.lower ?? NaN) || !Number.isFinite(t.upper ?? NaN))
    return true;
  return !s.type.matches('integer') && t.lower !== t.upper;
}

/** Whether `e` is a polynomial in its unknowns with rational coefficients that
 * depends on one of them once it is expanded. The expansion collects the like
 * terms only when the coefficients are rational: `ln 6·a − ln 3·a − ln 2·a` is
 * a sum of three terms. */
function isNonzeroRationalPolynomial(e: Expression): boolean {
  const isPolynomial = (p: Expression): boolean => {
    if (isNumber(p)) return p.isExact && p.isRational === true;
    if (isSymbol(p)) return p.unknowns.length > 0;
    if (p.operator === 'Power') {
      const k = asExactSmallInteger(o2(p));
      return k !== null && k >= 0 && isPolynomial(o1(p));
    }
    if (p.operator === 'Divide') return isPolynomial(o1(p)) && isNumber(o2(p));
    return (
      ['Add', 'Multiply', 'Negate'].includes(p.operator) &&
      oo(p).every(isPolynomial)
    );
  };
  return isPolynomial(e) && expandAll(e).evaluate().unknowns.length > 0;
}

/**
 * The limit of a sum as x → +∞ from the limits of its terms, before the
 * leading-order rewrite: the sum of the limits when each one is finite, and
 * `+∞` (or `−∞`) when each limit is finite or that infinity. Returns
 * `undefined` when `e` is not a sum, when a term has no limit here, and for
 * `∞ − ∞`; `limitAtPosInf()` then decides.
 *
 * The leading-order rewrite compares the growth of each pair of terms, and
 * a comparison that the growth levels do not settle computes the limit of a
 * log difference. For the antiderivative of `y^{3/2}·e^{−y/2}`, whose terms
 * are an `Erf` term and two terms that decay, these comparisons took about
 * 1.2 s, while the limit of each term takes a few milliseconds.
 *
 * Only a limit outside a growth comparison (`growthNesting` is 0) takes
 * this path. In a comparison, the sum is a log difference whose terms
 * usually tend to `+∞` and `−∞`, so the limits of its terms are computed
 * for nothing.
 */
function sumOfTermLimitsAtPosInf(
  e: Expression,
  x: string,
  ce: ComputeEngine,
  depth: number
): Expression | undefined {
  if (e.operator !== 'Add' || growthNesting > 0 || depth >= MAX_DEPTH)
    return undefined;
  const limits = termLimitsAtPosInf(oo(e), x, ce, depth);
  if (limits === undefined) return undefined;
  const { finite, infinite } = limits;
  if (infinite.length === 0) {
    // An `Add` expression, not `.add()`: `.add()` changes a sum of exact
    // numbers such as `√3 + √5` to a float.
    return ce.function('Add', finite).evaluate();
  }
  const sign = infinite[0].sign;
  if (sign === 0 || infinite.some((t) => t.sign !== sign)) return undefined;
  return sign > 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
}

/**
 * The limits of the terms of a sum as x → +∞: the finite limits, and each
 * term whose limit is an infinity, with the sign of that infinity (0 when it
 * has no sign). `undefined` when a term has no limit here, or a limit that
 * is not a definite value.
 */
function termLimitsAtPosInf(
  terms: ReadonlyArray<Expression>,
  x: string,
  ce: ComputeEngine,
  depth: number
):
  | {
      finite: Expression[];
      infinite: { term: Expression; sign: 1 | -1 | 0 }[];
    }
  | undefined {
  const finite: Expression[] = [];
  const infinite: { term: Expression; sign: 1 | -1 | 0 }[] = [];
  for (const term of terms) {
    const l = limitAtPosInf(term, x, ce, depth + 1);
    if (l === undefined) return undefined;
    if (l.isInfinity === true) {
      const sign = l.isPositive === true ? 1 : l.isNegative === true ? -1 : 0;
      infinite.push({ term, sign });
    } else if (isDefiniteValue(l)) finite.push(l);
    else return undefined;
  }
  return { finite, infinite };
}

// ──────────────────────────────────────────────────────────────────────────
// Finite point
// ──────────────────────────────────────────────────────────────────────────

/**
 * Sign of `c_v·(x − a)^v` (the leading Laurent term) as `x → a` from `dir`
 * (+1 right, −1 left, 0 two-sided), or `undefined` when indeterminate:
 * a two-sided approach with odd `|v|` (the two sides disagree), or a
 * leading coefficient whose sign the engine cannot decide.
 */
function laurentSignNear(
  L: { v: number; coeff: (p: number) => Expression },
  dir: number
): 1 | -1 | undefined {
  const odd = Math.abs(L.v) % 2 === 1;
  if (dir === 0 && odd) return undefined;
  const c = L.coeff(L.v).evaluate();
  if (!c.isValid || c.isNaN === true) return undefined;
  let s: 1 | -1;
  if (c.isPositive === true) s = 1;
  else if (c.isNegative === true) s = -1;
  else return undefined;
  // From the left, x − a = −t (t > 0): odd powers flip the sign.
  if (dir === -1 && odd) s = s === 1 ? -1 : 1;
  return s;
}

/**
 * Signed-infinity resolution of a pole (negative-valuation Laurent
 * expansion) — the 2026-07-10 convention decision: a *directional* limit at
 * a pole resolves to `±∞` from the sign of the leading coefficient and the
 * parity of the valuation; a *two-sided* limit resolves only when both
 * sides agree (even valuation, `lim 1/x² = +∞`). An odd-valuation two-sided
 * limit (`lim 1/x` at 0) stays inert — the engine does not produce
 * `ComplexInfinity` limits.
 */
function signedPoleInfinity(
  L: { v: number; coeff: (p: number) => Expression },
  dir: number,
  ce: ComputeEngine
): Expression | undefined {
  if (L.v >= 0) return undefined;
  const s = laurentSignNear(L, dir);
  if (s === undefined) return undefined;
  return s > 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
}

/**
 * The limit of a function from its Laurent expansion about the point: 0 for a
 * positive valuation, the constant term for the valuation 0, and the signed
 * infinity of a pole (`signedPoleInfinity`) for a negative one. The poles of
 * the terms of a sum cancel in the expansion: `1/sin x − 1/x` is `x/6 + …`,
 * with the limit 0. `L` must hold on the side `dir` (`laurentDataNear`).
 */
function limitOfLaurent(
  L: { v: number; coeff: (p: number) => Expression },
  x: string,
  dir: number,
  ce: ComputeEngine
): Expression | undefined {
  if (L.v < 0) return signedPoleInfinity(L, dir, ce);
  // The leading coefficient can be infinite: `∞·x` has the valuation 1.
  const c = L.coeff(L.v).evaluate();
  if (!c.isValid || !isDefiniteValue(c, x)) return undefined;
  return L.v > 0 ? ce.Zero : c;
}

/**
 * Operator heads with JUMP discontinuities: piecewise-constant-like
 * functions whose value changes discontinuously as their argument crosses a
 * threshold. Direct substitution is unsound for a subterm of one of these
 * sitting ON its jump: the value AT the point is not the limit from either
 * side (`sgn(0) = 0`, but `lim_{x→0⁻} sgn x = −1`). The strategies replace
 * such a subterm on each side of the point first — see `withoutJumps()`, and
 * `jumpAt()` for each head. Kink-continuous heads (`Abs`) do not belong
 * here: their value at the point IS the two-sided limit.
 */
const JUMP_FNS = [
  'Sign',
  'Heaviside',
  'Floor',
  'Ceil',
  'Round',
  'Truncate',
  'Fract',
  'Mod',
  'Remainder',
  'Argument',
  'PrimePi',
  'NextPrime',
];

/** A constant that is not a number literal (`π`, `ln 2`) is on a jump, or not
 * known to be off it, when its numeric value is this close to the jump. */
const JUMP_TOLERANCE = 1e-9;

/**
 * A `JUMP_FNS` application whose operand tends to a number:
 *
 * - `offset`: `undefined` when the number is not on a jump. Otherwise an
 *   expression whose sign near the point tells the side of the jump;
 * - `near(s)`: an expression that is equal to the application near the point,
 *   on the side where `offset` has the sign `s` (any `s` when there is no
 *   offset). It is not only equal in the limit: `Fract(u)` gives `u − n`, so
 *   that `(Fract(x) − 1)/(x − 1)` at 1⁻ is read as `(x − 1)/(x − 1)`.
 *   `undefined` when there is no such expression.
 */
type Jump = {
  offset: Expression | undefined;
  near: (s: 1 | -1) => Expression | undefined;
};

/**
 * Where `sub` (a `JUMP_FNS` application) stands relative to its jumps when its
 * first operand tends to `at`. `undefined` when this is not known: the caller
 * must then not read the value of `sub` at the point as its limit. This is the
 * case for a value that is not a real number, for an arity that has other jumps
 * (`Round(u, precision)`), and for a modulus that is not a constant. `isReal`
 * tells whether the operand is known to be real near the point.
 *
 * A double past 2^53 cannot be told from its neighbors, so such a value is not
 * known to be on a jump or off it.
 */
function jumpAt(
  sub: Expression,
  x: string,
  at: Expression,
  isReal: (u: Expression) => boolean,
  ce: ComputeEngine
): Jump | undefined {
  const op = sub.operator;
  if (!isLibraryOperator(sub, op)) return undefined;
  const [u, m] = oo(sub);
  const hasModulus = op === 'Mod' || op === 'Remainder';
  const arity = oo(sub).length;
  if (arity !== (hasModulus ? 2 : 1) && !(op === 'NextPrime' && arity === 2))
    return undefined;
  if (m?.has(x)) return undefined;

  // The number of a constant such as `π`, whose decimal value is not exact.
  const numberOf = (e: Expression): Expression =>
    isNumber(e) || e.unknowns.length > 0 ? e : e.N();
  let isLiteral = isNumber(at);
  const value = numberOf(at);
  if (!isNumber(value) || !value.isValid || value.isFinite !== true)
    return undefined;

  const isComplex = op === 'Argument' ? !isReal(u) : hasNonRealConstant(u);
  if (isComplex || value.im !== 0) {
    // The argument of a complex number jumps on the negative real axis and
    // at 0 only. `−1 − √x` tends to −1 from below that axis when `x < 0`.
    const isSmooth = value.im !== 0 || value.re > JUMP_TOLERANCE;
    return op === 'Argument' && isSmooth
      ? { offset: undefined, near: () => undefined }
      : undefined;
  }

  if (op === 'Sign' || op === 'Heaviside' || op === 'Argument') {
    const isZero = isLiteral && value.is(0);
    if (!isLiteral && Math.abs(value.re) <= JUMP_TOLERANCE) return undefined;
    return {
      offset: isZero ? u : undefined,
      near: (s) =>
        ce
          .function(op, [ce.number(isZero ? s : Math.sign(value.re))])
          .evaluate(),
    };
  }

  // The other functions are `n` or `u − n·m`, where the integer `n` jumps
  // when `u/m` is an integer, or half an odd integer for a nearest integer.
  const modulus = hasModulus ? m.evaluate() : ce.One;
  const size = numberOf(modulus);
  if (!isNumber(size) || size.isFinite !== true || size.im !== 0 || size.is(0))
    return undefined;
  isLiteral &&= isNumber(modulus);
  const ratio = value.div(size).evaluate();
  if (!isNumber(ratio)) return undefined;
  const r = ratio.re;
  const isNearest = op === 'Round' || op === 'Remainder';
  if (!(Math.abs(r) < (isNearest ? 2 ** 52 : 2 ** 53))) return undefined;
  const floor = Math.floor(r);
  const jumpsAt = isNearest ? 0.5 : 0;
  let isJump = r - floor === jumpsAt;
  // An exact number, such as `1 − 10⁻³⁰`, can have the double of a jump.
  const onLattice = isNearest ? ratio.mul(ce.number(2)) : ratio;
  if (isJump && onLattice.isInteger === false) return undefined;
  if (!isLiteral) {
    const distance = Math.abs(r - jumpsAt - Math.round(r - jumpsAt));
    // `0/π` is exactly 0.
    if (distance <= JUMP_TOLERANCE && !ratio.isSame(0)) return undefined;
  }
  if (op === 'Truncate' && r === 0) isJump = false;
  // These two change at a prime number only. They are read between `n` and
  // `n + 1`, because the previous prime (`NextPrime(u, −1)`) at `n` is not the
  // one above `n`.
  const ofPrimes = op === 'PrimePi' || op === 'NextPrime';
  const valueAfter = (n: number) =>
    ce
      .function(op, [ce.number([2 * n + 1, 2]), ...oo(sub).slice(1)])
      .evaluate();
  if (ofPrimes && isJump)
    isJump = !valueAfter(floor).isSame(valueAfter(floor - 1));

  return {
    offset: isJump
      ? // The evaluation cancels the float 2.5 and the exact 5/2.
        ce.function('Subtract', [u, exactAnchor(value, ce)]).evaluate()
      : undefined,
    near: (s) => {
      let n = isNearest && r - floor >= 0.5 ? floor + 1 : floor;
      // `u/m` is below the jump when `u − at` and `m` have opposite signs.
      if (isJump && s * Math.sign(size.re) < 0) n -= 1;
      if (op === 'Ceil' || (op === 'Truncate' && r < 0)) n += 1;
      if (ofPrimes) return valueAfter(n);
      if (op === 'Fract' || hasModulus)
        return ce.function('Subtract', [u, ce.number(n).mul(modulus)]);
      return ce.number(n);
    },
  };
}

/** The operators that choose what to compute: the value of a function that
 * holds one can jump where the choice changes. */
const CHOICE_FNS = new Set([
  ...JUMP_FNS,
  'If',
  'Which',
  'Match',
  'Boole',
  'KroneckerDelta',
]);

/**
 * Whether `e` calls a function of the program that can choose what to compute
 * from the value of one of the variables `names`. Such a function can jump,
 * and its value at a point is then not its limit: with
 * `r(x) = if x < 1 { 0 } else { r(x - 1) + 1 }`, `r(2)` is 2 and the limit
 * from below is 1. A call that the limit replaced by the body of the function
 * is not in `e`: what is left is a function that calls itself, or one with
 * several clauses.
 *
 * The variables are followed through the arguments of the calls and through
 * the assignments. `r(x, 3)` with `r(x, n) = if n == 0 { 1 } else
 * { x * r(x, n - 1) }` tests `n` only, so it does not jump.
 */
function callMayJump(
  e: Expression,
  names: string[],
  seen: Map<Expression, Set<string>> = new Map()
): boolean {
  if (!isFunction(e) || e._numericStore !== undefined || !e.has(names))
    return false;
  if (e.ops.some((op) => callMayJump(op, names, seen))) return true;

  const clauses = multiClauseState(
    e.operatorDefinition && { operator: e.operatorDefinition }
  )?.clauses;
  // A function literal that cannot be replaced by its body is an `Apply`.
  const isApply = e.operator === 'Apply' && isFunction(e.op1, 'Function');
  const literal = isApply ? e.op1 : userFunctionLiteral(e);
  const literals = clauses?.map((c) => c.literal) ?? (literal ? [literal] : []);
  if (literals.length === 0) return false;
  const args = isApply ? e.ops.slice(1) : e.ops;
  const reached = args.flatMap((arg, i) => (arg.has(names) ? [i] : []));

  // The clauses are chosen by the parameters whose types differ.
  if (
    clauses?.some((c) =>
      reached.some(
        (i) =>
          JSON.stringify(c.signature.args?.[i]?.type) !==
          JSON.stringify(clauses[0].signature.args?.[i]?.type)
      )
    )
  )
    return true;

  return literals.some((literal) => {
    if (!isFunction(literal, 'Function')) return true;
    const parameters = literal.ops.slice(1);
    // An argument of a rest parameter, or of a call with more arguments.
    if (reached.some((i) => parameters[i] === undefined)) return true;
    const inner = new Set(
      reached.flatMap((i) => functionLiteralParameterNames(parameters[i]))
    );
    const read = seen.get(literal) ?? new Set();
    const key = [...inner].join();
    if (read.has(key)) return false;
    seen.set(literal, read.add(key));
    const body = literal.op1;
    addAssignedNames(body, inner);
    return choosesBy(body, [...inner]) || callMayJump(body, [...inner], seen);
  });
}

/**
 * Whether the samples of `e` on each side of the finite point `a` that `dir`
 * reads tend to `value`. Where the function jumps, the samples stay as far
 * from the value at the point, however near they are. Where it does not, they
 * come nearer. A name with no value is sampled at a number. `false` when a
 * sample is not a number.
 */
function agreesWithSamples(
  value: Expression,
  e: Expression,
  x: string,
  a: Expression,
  dir: number | undefined,
  ce: ComputeEngine
): boolean {
  const names = new Set([value, e, a].flatMap((u) => [...u.unknowns]));
  names.delete(x);
  const numbers = Object.fromEntries(
    [...names].map((name, i) => [name, ce.number(1.37 + 0.71 * i)])
  );
  const numeric = (u: Expression): number =>
    (names.size > 0 ? u.N().subs(numbers) : u).N().re;
  const limit = numeric(value);
  const at = numeric(a);
  if (!Number.isFinite(limit) || !Number.isFinite(at)) return false;

  const scale = Math.max(1, Math.abs(at));
  const rounding = 1e-7 * Math.max(1, Math.abs(limit));
  return (dir ? [Math.sign(dir)] : [-1, 1]).every((side) => {
    const sample = (h: number) => {
      const near = at + side * h * scale;
      // A function that `e` calls can read the name too: its value holds it.
      return names.size > 0
        ? numeric(e.subs({ [x]: ce.number(near) }))
        : numericAt(e, x, near, ce);
    };
    // Two samples remove the term in `h`: a steep function comes nearer
    // although it jumps (`10^6 x + ⌊x⌋`).
    const gap = (h: number) => Math.abs(2 * sample(h / 2) - sample(h) - limit);
    const near = gap(1e-7);
    return near <= rounding || near <= gap(1e-4) / 2;
  });
}

/** Add to `names` the variables that `body` gives a value that depends on
 * `names`. */
function addAssignedNames(body: Expression, names: Set<string>): void {
  const writes = [
    ...body.getSubexpressions('Assign'),
    ...body.getSubexpressions('Declare'),
  ].filter((e) => isFunction(e));
  for (let size = -1; size !== names.size;) {
    size = names.size;
    for (const { op1, ops } of writes)
      if (ops.slice(1).some((value) => value.has([...names])))
        for (const name of op1.symbols) names.add(name);
  }
}

/** Whether a choice in `e` reads one of `names`: the condition of an `If`, or
 * any operand of another operator of `CHOICE_FNS`. */
function choosesBy(e: Expression, names: string[]): boolean {
  if (!isFunction(e) || !e.has(names)) return false;
  const tested =
    e.operator === 'If' || e.operator === 'Match'
      ? [e.op1]
      : e.operator === 'Which'
        ? e.ops.filter((_, i) => i % 2 === 0)
        : CHOICE_FNS.has(e.operator)
          ? e.ops
          : [];
  return (
    tested.some((op) => op.has(names)) ||
    e.ops.some((op) => choosesBy(op, names))
  );
}

/** Whether `e` holds a `JUMP_FNS` application that depends on `x`. The index
 * of a sum can have the name `x` too, and it is another variable. */
function holdsJump(e: Expression, x: string): boolean {
  if (!isFunction(e) || !e.has(x) || !e.has(JUMP_FNS)) return false;
  const free = freeParts(e, x);
  return JUMP_FNS.includes(e.operator)
    ? free.some((op) => op.has(x))
    : free.some((op) => holdsJump(op, x));
}

/**
 * `e` with its `JUMP_FNS` applications that depend on `x` replaced by
 * expressions that are equal to them near the point (`jumpAt()`): as
 * `x → +∞`, `⌊1 − 1/x⌋` by 0, although `⌊1⌋` is 1. The inner ones are replaced
 * first, because the operand of the outer ones is read after that.
 *
 * `isReal` tells whether an operand is known to be real near the point,
 * `limitOf` gives its limit, and `signOf` the sign of an offset near the point,
 * or 0 when it is not known.
 *
 * An application stays as it is when its operand has no finite limit, or tends
 * to a jump from a side that is not known. `isResolved` is then false, and the
 * value of the expression at the point is not its limit.
 */
function withoutJumps(
  e: Expression,
  x: string,
  ce: ComputeEngine,
  isReal: (u: Expression) => boolean,
  limitOf: (u: Expression) => Expression | undefined,
  signOf: (offset: Expression) => number
): { e: Expression; isResolved: boolean } {
  let isResolved = true;
  const unresolved = (e: Expression): Expression => {
    isResolved = false;
    return e;
  };
  const visit = (e: Expression): Expression => {
    if (!isFunction(e) || !holdsJump(e, x)) return e;
    if (e.operator === 'Function') return unresolved(e);
    const ops = mapFreeParts(e, x, visit);
    const f = ops.every((op, i) => op === e.ops[i])
      ? e
      : ce.function(e.operator, ops);
    if (!isFunction(f) || !JUMP_FNS.includes(f.operator) || !f.has(x)) return f;
    // The operand is not read again when it holds a jump that is not known:
    // the cost would double with each level.
    const at = holdsJump(f.op1, x) ? undefined : limitOf(f.op1);
    const jump = at && jumpAt(f, x, at, isReal, ce);
    if (!jump) return unresolved(f);
    if (jump.offset === undefined) return jump.near(1) ?? f;
    const s = signOf(jump.offset);
    if (s === 0) return unresolved(f);
    return jump.near(s > 0 ? 1 : -1) ?? unresolved(f);
  };
  return { e: visit(e), isResolved };
}

/** `withoutJumps()` as `x → +∞`. */
function withoutJumpsAtPosInf(
  g: Expression,
  x: string,
  ce: ComputeEngine,
  depth: number
): Expression {
  if (depth > MAX_DEPTH || !g.has(JUMP_FNS)) return g;
  return withoutJumps(
    g,
    x,
    ce,
    (u) => isRealWherever(u, x) || eventualSignAtInf(u, x, ce) !== 0,
    (u) =>
      limitByExpansionAtInfinity(u, x, ce.PositiveInfinity, ce) ??
      limitAtPosInfPrepared(u, x, ce, depth + 1),
    (offset) =>
      signFromAsymptoticExpansion(offset, x, EXPANSION_TESTS) ||
      eventualSignAtInf(offset, x, ce)
  ).e;
}

/** `withoutJumps()` at the finite point `a` from the side `dir`. With
 * `dir = 0`, an operand on a jump is not resolved: the caller reads each side
 * by itself. */
function withoutJumpsNear(
  e: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number
): { e: Expression; isResolved: boolean } {
  if (!e.has(JUMP_FNS)) return { e, isResolved: true };
  return withoutJumps(
    e,
    x,
    ce,
    (u) =>
      dir === 0
        ? isRealWherever(u, x)
        : isRealNear(u, x, a, dir, ce, depth + 1),
    (u) => {
      const at = u.subs({ [x]: a }).evaluate();
      // The operand can have a limit where it has no value: `sin(x)/x` at 0.
      return isNumber(at) && at.isFinite !== true
        ? limitDispatch(u, x, a, dir, ce, depth + 1)
        : at;
    },
    (offset) => {
      if (dir === 0) return 0;
      const L = laurentDataNear(offset, x, exactAnchor(a, ce), dir, ce, 3);
      return (L && laurentSignNear(L, dir)) ?? 0;
    }
  );
}

/** The value of an expression that has no variable after `withoutJumps()`:
 * `1/⌊1 − 1/x⌋` is `1/0` for every large `x`, which is not a limit. */
function limitOfConstant(e: Expression): Expression | undefined {
  const value = e.evaluate();
  return isDefiniteValue(value) ? value : undefined;
}

/**
 * The value of `e` at `x = a`, when it can be the limit of `e`. The value of an
 * expression that holds a `JUMP_FNS` application on its jump is not
 * (`sgn(0) = 0`), so the value is the one of the expression that is equal to
 * `e` on the side `dir` of the point (`withoutJumpsNear()`). `undefined` when
 * that expression is not known.
 */
function substituteAtFinitePoint(
  e: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number
): Expression | undefined {
  const near = withoutJumpsNear(e, x, a, dir, ce, depth);
  if (!near.isResolved) return undefined;
  // A substitution can land an operand outside a Contract B carrier — at
  // `x = 0`, `Ln(1/x²)` substitutes to `Ln(~oo)` (division by zero folds
  // to the unsigned pole), which is an incompatible-type Error since the
  // complex-extension carrier flips. An invalid substitute is NOT the
  // limit's answer: the LIMIT can still exist through the directed
  // strategies (the inner limit of `1/x²` is `+∞`, and `Ln(+∞) = +∞`),
  // so decline and let the caller fall through to them.
  //
  // A subterm whose value at the point is 0, although that value does not
  // fold to the number literal 0 (see `isUnfoldedZero`), is replaced by 0
  // before the substitution. Otherwise `1/(x³ + 1)` at x = 1/2 + (√3/2)i
  // substitutes to `1/(1 + (1/2 + (√3/2)i)³)`, which reads as a finite value
  // but is `1/0`, and `(x − a)/(x³ + 1)` substitutes to `0`, although it is
  // `0/0`. With the replacement they give `~∞` and `NaN`, which are not read
  // as a limit, and the caller uses L'Hôpital or the pole resolution.
  //
  // A power or a root whose base is 0 at the point, and whose exponent or
  // degree is not known to be positive there, declines the substitution
  // (see `hasPowerOfZeroAt`). The check runs before the evaluation, which
  // folds `0 · 0^m` to 0 and would hide the term.
  if (
    hasPowerOfZeroAt(near.e, x, a) ||
    hasZeroOverZeroAt(near.e, x, a) ||
    hasIndeterminateFormAt(near.e, x, a)
  )
    return undefined;
  const at = replaceExactZeros(near.e, x, a, ce)
    .subs({ [x]: a })
    .evaluate();
  return at.isValid ? at : undefined;
}

/**
 * The point `a` as an anchor of a Laurent expansion: exact when it is an
 * integer or a half-integer. A machine-float point (`0.5` parsed from the
 * limit) mixed with an exact subtrahend leaves an unfoldable `−1/2 + 0.5`
 * constant term in the series (machine floats are excluded from canonical
 * `Add` folding), a broken datum whose sign read declines. Integers and
 * half-integers, the anchors of the jump offsets, exactify losslessly. Past
 * 2^52 the double reading can be another number than an exact point (the
 * integer 2^53 + 1 reads as 2^53), so such a point is kept as it is.
 */
function exactAnchor(a: Expression, ce: ComputeEngine): Expression {
  const ar = a.re;
  if (
    !Number.isFinite(ar) ||
    Math.abs(ar) >= 2 ** 52 ||
    !Number.isInteger(ar * 2)
  )
    return a;
  return Number.isInteger(ar)
    ? ce.number(ar)
    : ce.box(['Rational', Math.round(ar * 2), 2]);
}

/**
 * The limit at the finite point `a` of an expression that holds a `Which`, an
 * `If` or a `Boole` whose condition reads `x`, or `'none'` when it holds no
 * such term. A term of these heads that reads `x` in a form that
 * `piecewiseConditions` does not read gives `undefined`.
 *
 * The substitution `x = a` gives the value of the branch that holds AT the
 * point, which is not the limit when the point is on the boundary of a
 * condition: `If(x < 0, 1, 2)` is 2 at 0, but its limit from the left is 1.
 * So:
 *
 * - from one side (`dir = ±1`), the outermost such term
 *   (`freePiecewiseTerm`) is replaced by the
 *   branch that holds on that side of the point, near the point
 *   (`piecewiseBranchNear`), and the limit of the rewritten expression is
 *   taken. The expression equals the rewritten one on that side, so the two
 *   limits are equal;
 * - with no direction, the limits from the two sides are taken, and the
 *   limit is their common value. Different or unknown sides give
 *   `undefined`.
 *
 * When the branch is not known, the result is `undefined`: the other
 * strategies substitute the point, and their value would be the value at
 * the point.
 */
function piecewiseLimitAtFinite(
  e: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number
): Expression | undefined | 'none' {
  const outermost = freePiecewiseTerm(e, x);
  if (outermost === 'none' || outermost === undefined) return outermost;
  if (depth > MAX_DEPTH) return undefined;
  if (dir === 0) {
    const below = limitAtFinite(e, x, a, -1, ce, depth + 1);
    if (below === undefined) return undefined;
    const above = limitAtFinite(e, x, a, 1, ce, depth + 1);
    return above !== undefined && below.isSame(above) ? below : undefined;
  }
  const branch = piecewiseBranchNear(outermost, x, a, dir, ce, depth);
  if (branch === undefined) return undefined;
  return limitDispatch(
    replaceFreeSubterm(e, outermost, branch, x),
    x,
    a,
    dir,
    ce,
    depth + 1
  );
}

/** The heads of a function defined by cases. `Boole(c)` is `If(c, 1, 0)`. */
const PIECEWISE_FNS = ['Which', 'If', 'Boole'];

/**
 * The first outermost `PIECEWISE_FNS` term of `e` whose condition reads `x`
 * where `x` is free (`freeParts()`): the `x` that a `Sum` or a `Function`
 * binds is another variable. A term inside a selected branch is read after the
 * rewrite, and a term inside a condition by the limit of the condition, so
 * a term in a branch that does not hold is never read.
 *
 * `'none'` when there is no such term, `undefined` when a term of these heads
 * that reads `x` has a form that `piecewiseConditions` does not read.
 */
function freePiecewiseTerm(
  e: Expression,
  x: string
): Expression | undefined | 'none' {
  if (!isFunction(e) || !e.has(x)) return 'none';
  if (PIECEWISE_FNS.includes(e.operator)) {
    const conditions = piecewiseConditions(e);
    if (conditions === undefined) return undefined;
    if (conditions.some((c) => c.has(x))) return e;
    // The conditions do not read `x`: when they select a branch, only that
    // branch is the value near the point.
    const selected = constantBranch(e);
    if (selected !== undefined) return freePiecewiseTerm(selected, x);
  }
  for (const part of freeParts(e, x)) {
    const found = freePiecewiseTerm(part, x);
    if (found !== 'none') return found;
  }
  return 'none';
}

/** The value operand of a `PIECEWISE_FNS` term that its conditions select,
 * when each condition up to the selected one evaluates to `True` or `False`;
 * otherwise `undefined`. */
function constantBranch(e: Expression): Expression | undefined {
  const ops = oo(e);
  const pairs: [Expression, Expression | undefined][] =
    e.operator === 'If'
      ? [
          [ops[0], ops[1]],
          [e.engine.True, ops[2]],
        ]
      : e.operator === 'Boole'
        ? []
        : ops.flatMap((c, i) =>
            i % 2 === 0
              ? [[c, ops[i + 1]] as [Expression, Expression | undefined]]
              : []
          );
  for (const [c, v] of pairs) {
    const t = sym(c.evaluate());
    if (t === 'True') return v;
    if (t !== 'False') return undefined;
  }
  return undefined;
}

/** `e` with each occurrence of `target` (by `isSame`) where `x` is free
 * replaced by `replacement`. */
function replaceFreeSubterm(
  e: Expression,
  target: Expression,
  replacement: Expression,
  x: string
): Expression {
  if (e.isSame(target)) return replacement;
  if (!isFunction(e)) return e;
  const next = mapFreeParts(e, x, (part) =>
    replaceFreeSubterm(part, target, replacement, x)
  );
  return next.every((op, i) => op === e.ops[i])
    ? e
    : e.engine.function(e.operator, next);
}

/** The conditions of a `PIECEWISE_FNS` term, or `undefined` for a form that
 * this file does not read (an `If` with fewer than two or more than three
 * operands, a `Which` with an odd number of operands). */
function piecewiseConditions(e: Expression): Expression[] | undefined {
  const ops = oo(e);
  if (e.operator === 'If')
    return ops.length === 2 || ops.length === 3 ? [ops[0]] : undefined;
  if (e.operator === 'Boole') return ops.length === 1 ? [ops[0]] : undefined;
  if (ops.length === 0 || ops.length % 2 !== 0) return undefined;
  return ops.filter((_, i) => i % 2 === 0);
}

/**
 * The branch of `pw` (a `PIECEWISE_FNS` term) that holds at each point near
 * `a` on the side `dir` (±1), not counting `a` itself, or `undefined` when
 * the conditions do not decide it.
 */
function piecewiseBranchNear(
  pw: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number
): Expression | undefined {
  const ops = oo(pw);
  // An `If` with no `else` branch has no value where its condition is false:
  // no branch, and the limit is not known.
  const pairs: [Expression, Expression][] =
    pw.operator === 'If'
      ? ops.length === 3
        ? [
            [ops[0], ops[1]],
            [ce.True, ops[2]],
          ]
        : [[ops[0], ops[1]]]
      : pw.operator === 'Boole'
        ? [
            [ops[0], ce.One],
            [ce.True, ce.Zero],
          ]
        : ops.flatMap((c, i) =>
            i % 2 === 0 ? [[c, ops[i + 1]] as [Expression, Expression]] : []
          );
  for (const [c, v] of pairs) {
    const t = conditionNear(c, x, a, dir, ce, depth);
    if (t === undefined) return undefined;
    if (t) return v;
  }
  return undefined;
}

/**
 * The truth value of the condition `c` at each point near `a` on the side
 * `dir` (±1), not counting `a` itself, or `undefined` when it is not known
 * or not the same at all these points.
 *
 * A comparison reads the sign of the difference of its two sides near the
 * point: the sign of its limit, or, when that limit is 0, the sign of the
 * leading term of its Laurent expansion. That sign is not 0, so `x ≤ 0` and
 * `x < 0` have the same value near 0, and `x = 0` is false there.
 */
function conditionNear(
  c: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number
): boolean | undefined {
  if (!c.has(x)) {
    const v = sym(c.evaluate());
    if (v === 'True') return true;
    if (v === 'False') return false;
    return undefined;
  }
  const op = c.operator;
  const ops = oo(c);
  if (op === 'Not' && ops.length === 1) {
    const t = conditionNear(ops[0], x, a, dir, ce, depth);
    return t === undefined ? undefined : !t;
  }
  if (op === 'And' || op === 'Or') {
    // A false conjunct makes the `And` false, a true disjunct makes the
    // `Or` true, whatever the other operands are.
    const decisive = op === 'Or';
    let known = true;
    for (const operand of ops) {
      const t = conditionNear(operand, x, a, dir, ce, depth);
      if (t === decisive) return decisive;
      if (t === undefined) known = false;
    }
    return known ? !decisive : undefined;
  }
  const holds: Record<string, (s: 1 | -1) => boolean> = {
    Less: (s) => s < 0,
    LessEqual: (s) => s < 0,
    Greater: (s) => s > 0,
    GreaterEqual: (s) => s > 0,
    Equal: () => false,
    NotEqual: () => true,
  };
  const test = holds[op];
  if (test === undefined || ops.length < 2) return undefined;
  if (!ops.every((v) => isRealWherever(v, x))) return undefined;
  // A chain `a < b < c` holds when each consecutive pair does.
  for (let i = 0; i + 1 < ops.length; i++) {
    const s = signNear(
      ce.function('Subtract', [ops[i], ops[i + 1]]),
      x,
      a,
      dir,
      ce,
      depth
    );
    if (s === undefined) return undefined;
    if (!test(s)) return false;
  }
  return true;
}

/** The sign of `d` at each point near `a` on the side `dir` (±1), not
 * counting `a` itself, or `undefined` when it is not known. */
function signNear(
  d: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number
): 1 | -1 | undefined {
  const l = limitDispatch(d, x, a, dir, ce, depth + 1);
  if (l === undefined || !l.isValid || l.isNaN === true) return undefined;
  let s: 1 | -1 | undefined;
  if (l.isPositive === true) s = 1;
  else if (l.isNegative === true) s = -1;
  else if (l.is(0) === true) {
    const L = laurentDataNear(d, x, exactAnchor(a, ce), dir, ce, 3);
    s = L ? laurentSignNear(L, dir) : undefined;
    if (s === undefined && depth <= MAX_DEPTH)
      s = signNearFromParts(d, x, a, dir, ce, depth);
  }
  return s;
}

/** Whether `d`, whose limit from `dir` is `limit`, is known to be positive at
 * each point near `a` on the side `dir`, or on both sides when `dir` is 0. */
function isPositiveNear(
  d: Expression,
  limit: Expression | undefined,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number
): boolean {
  if (limit?.isPositive === true) return true;
  return (dir === 0 ? [-1, 1] : [dir]).every(
    (side) => signNear(d, x, a, side, ce, depth) === 1
  );
}

/**
 * The sign of `d` near `a` on the side `dir` (±1) from the signs of its
 * parts, for a function that tends to 0 and has no Laurent expansion there:
 * the product or the quotient of the signs (`−x·ln x` at 0⁺ is positive), and
 * `1` for a real power or a real root of a positive base (`√x`).
 */
function signNearFromParts(
  d: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number
): 1 | -1 | undefined {
  const op = d.operator;
  if (op === 'Negate' || op === 'Multiply' || op === 'Divide') {
    let sign: 1 | -1 = op === 'Negate' ? -1 : 1;
    for (const part of oo(d)) {
      const s = signNear(part, x, a, dir, ce, depth + 1);
      if (s === undefined) return undefined;
      if (s === -1) sign = sign === 1 ? -1 : 1;
    }
    return sign;
  }
  if (op === 'Add') return signOfRadicalSumNear(d, x, a, dir, ce);
  const power = asPower(d, ce);
  if (
    power !== undefined &&
    isRealWherever(power.exponent, x) &&
    signNear(power.base, x, a, dir, ce, depth + 1) === 1
  )
    return 1;
  return undefined;
}

/** `e` with each `|u|` replaced by `u` or `−u`, where the sign of `u` near `a`
 * on the side `dir` (±1) is known. */
function withoutAbs(
  e: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number
): Expression {
  if (!isFunction(e) || !e.has(x) || !e.has('Abs')) return e;
  if (e.operator === 'Function' || e.operatorDefinition?.scoped) return e;
  if (isLibraryOperator(e, 'Abs')) {
    // A real leading term does not make the whole operand real. Dropping
    // the modulus of 1/x + i*x would expose a spurious imaginary term.
    if (!a.type.matches('real')) return e;
    if (!isRealNear(e.op1, x, a, dir, ce, depth)) {
      if (
        !hasNonRealConstant(e.op1) ||
        (ce.angularUnit !== 'rad' && e.op1.has(['Exp', 'ExponentialE']))
      )
        return e;
      const parts = realAndImaginaryParts(e.op1, x, ce, depth);
      if (!parts || !parts.every((p) => isRealNear(p, x, a, dir, ce, depth)))
        return e;
      const [re, im] = parts;
      return ce.function('Sqrt', [re.pow(2).add(im.pow(2))]);
    }
    const sign = signNear(e.op1, x, a, dir, ce, depth);
    if (sign !== undefined) return sign === 1 ? e.op1 : e.op1.neg();
  }
  const ops = e.ops.map((op) => withoutAbs(op, x, a, dir, ce, depth));
  if (ops.every((op, i) => op === e.ops[i])) return e;
  return ce.function(e.operator, ops);
}

/** `e` read as a power: `√u` is `u^{1/2}` and `Root(u, n)` is `u^{1/n}`.
 * `undefined` for any other expression, also a call of a host function that
 * has one of these names. */
function asPower(
  e: Expression,
  ce: ComputeEngine
): { base: Expression; exponent: Expression } | undefined {
  if (!isLibraryOperator(e)) return undefined;
  if (e.operator === 'Power') return { base: o1(e), exponent: o2(e) };
  if (e.operator === 'Sqrt') return { base: o1(e), exponent: ce.Half };
  if (e.operator === 'Root')
    return { base: o1(e), exponent: ce.function('Divide', [ce.One, o2(e)]) };
  return undefined;
}

/**
 * The sign near `a`, on the side `dir` (±1), of a sum with fractional powers
 * of the distance to `a`, such as `x − x^(3/2)`, which has no Laurent
 * expansion in `x`. With `x = a + dir·t^n`, for `n` a common denominator of
 * the exponents, the sum has an expansion in `t` at 0, from above.
 */
function signOfRadicalSumNear(
  d: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine
): 1 | -1 | undefined {
  if (!callsOnlyPureLibraryOperators(d)) return undefined;
  // The denominators of nested powers are multiplied: `√(x + √x)` is
  // `t·√(1 + t²)` with `x = t⁴`
  const denominator = (u: Expression): bigint => {
    if (!isFunction(u) || !u.has(x)) return 1n;
    const n = u.ops.map(denominator).reduce(lcm, 1n);
    const power = asPower(u, ce);
    const r = power && exactRationalExponent(power.exponent);
    return r ? n * BigInt(r[1]) : n;
  };
  const n = denominator(d);
  if (n <= 1n || n > 100n) return undefined;

  // `x` is the name of `t` in the result
  const t = ce.symbol(x);
  const point = exactAnchor(a, ce).add(t.pow(ce.number(n)).mul(ce.number(dir)));
  // The exponent of `u`, a multiple of an integer power of `t`
  const degree = (u: Expression): number | undefined => {
    if (!u.has(x)) return 0;
    if (isSymbol(u)) return 1;
    if (u.operator === 'Negate') return degree(o1(u));
    if (u.operator === 'Power' && isSymbol(o1(u), x))
      return asExactSmallInteger(o2(u)) ?? undefined;
    if (u.operator !== 'Multiply') return undefined;
    const factors = oo(u).filter((v) => v.has(x));
    return factors.length === 1 ? degree(factors[0]) : undefined;
  };
  // `u` as `t^k·rest`, where `rest` does not go to 0 with a power of `t`
  const factorT = (u: Expression): { k: number; rest: Expression } => {
    const terms = u.operator === 'Add' ? oo(u) : [u];
    const degrees = terms.map(degree);
    if (degrees.some((k) => k === undefined)) return { k: 0, rest: u };
    const k = Math.min(...(degrees as number[]));
    if (k === 0) return { k, rest: u };
    const scale = t.pow(-k);
    const rest = ce.function(
      'Add',
      terms.map((v) => v.mul(scale))
    );
    return { k, rest: rest.evaluate() };
  };
  const inT = (u: Expression): Expression => {
    if (!u.has(x)) return u;
    if (isSymbol(u)) return point;
    if (!isFunction(u)) return u;
    const power = asPower(u, ce);
    const r = power && exactRationalExponent(power.exponent);
    if (power && r) {
      // `(t^k·rest)^r` is `t^(k·r)·rest^r`, because `t` is positive
      const { k, rest } = factorT(inT(power.base).evaluate());
      return t
        .pow(ce.number(k).mul(ce.number(r)))
        .mul(ce.function('Power', [rest, power.exponent]));
    }
    return ce.function(u.operator, u.ops.map(inT));
  };
  const { rest } = factorT(inT(d).evaluate());
  if (!rest.has(x)) return laurentSignNear({ v: 0, coeff: () => rest }, 1);
  const L = laurentDataNear(rest, x, ce.Zero, 1, ce, 8);
  return L ? laurentSignNear(L, 1) : undefined;
}

/**
 * Whether `e` is known to be real at each point near `a` on the side `dir`
 * (±1): `isRealWherever()`, and also a logarithm or a power of a base that is
 * positive there, and a power of a real base whose exponent has an odd
 * denominator, such as `∛x`.
 */
function isRealNear(
  e: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number
): boolean {
  if (isRealWherever(e, x)) return true;
  if (!isFunction(e) || !isLibraryOperator(e)) return false;
  const power = asPower(e, ce);
  const r = power && exactRationalExponent(power.exponent);
  if (r && BigInt(r[1]) % 2n === 1n)
    return isRealNear(o1(e), x, a, dir, ce, depth);
  if (power || (e.operator === 'Ln' && e.nops === 1))
    return (
      (power === undefined || isRealWherever(power.exponent, x)) &&
      signNear(o1(e), x, a, dir, ce, depth + 1) === 1 &&
      isRealNear(o1(e), x, a, dir, ce, depth)
    );
  return (
    REAL_CLOSED_FNS.has(e.operator) &&
    e.ops.every((u) => isRealNear(u, x, a, dir, ce, depth))
  );
}

/**
 * `e` with one power in place of the powers of one base in each product and
 * quotient whose exponents cannot be added for a base of unknown sign:
 * `√x/∛x` (`combinedExponents()`). Near `a`, on the side `dir` (±1), the sign
 * of the base can be known: for a positive `u` the power is `u^(1/6)`, and for
 * a negative one it is a constant times `(-u)^(1/6)`. Without this step, the
 * quotient is a form `0/0` that a derivative does not resolve. Return `e`
 * when there is no such product, or when the sign of the base is not known.
 * Powers and logarithms approaching the negative real axis also need
 * the argument on that side. Decline if the side cannot be determined.
 */
function combinePowersNear(
  e: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number
): Expression | undefined {
  if (!isFunction(e) || !isLibraryOperator(e) || !e.has(x)) return e;
  // The variable of a binder is not a point near `a`. A comparison has the
  // value near `a`, not the one of the limits of its operands.
  if (e.operator === 'Function' || e.operatorDefinition?.scoped) return e;
  if (e.type.matches('boolean')) return e;
  const ops: Expression[] = [];
  for (const op of e.ops) {
    const part = combinePowersNear(op, x, a, dir, ce, depth);
    if (part === undefined) return undefined;
    ops.push(part);
  }
  const f = ops.every((op, i) => op === e.ops[i])
    ? e
    : ce.function(e.operator, ops);
  // At a real pole use atan(u) = +/- pi/2 - atan(1/u). Retaining the
  // second term matters when atan(u) occurs in a base tending to one.
  if (
    f.operator === 'Arctan' &&
    ops.length === 1 &&
    a.type.matches('real') &&
    isRealWherever(o1(f), x)
  ) {
    const u = o1(f);
    const pole = laurentDataNear(u, x, a, dir, ce, 3);
    if (pole && pole.v < 0) {
      const sign = laurentSignNear(pole, dir);
      if (sign) {
        const end = sign === 1 ? ce.PositiveInfinity : ce.NegativeInfinity;
        const angle = ce.function('Arctan', [end]).evaluate();
        return angle.sub(ce.function('Arctan', [ce.One.div(u)]));
      }
    }
  }
  // In an open half-plane ln(z) = ln(-z) +/- i*pi. Keep the variable
  // in -z so the identity also holds inside a difference quotient.
  const power = asPower(f, ce);
  const log = f.operator === 'Ln' || f.operator === 'Log';
  // A varying logarithm base can cross the cut independently.
  const radix = log ? oo(f)[1] : undefined;
  if (radix?.has(x) && hasNonRealConstant(radix))
    return ce.function('Ln', [o1(f)]).div(ce.function('Ln', [radix]));
  const base = log ? o1(f) : power?.base;
  if (
    base?.has(x) &&
    power?.exponent.isInteger !== true &&
    a.type.matches('real') &&
    !isRealWherever(base, x)
  ) {
    // A removable singularity such as -sin(x)/x + i*x has no value
    // at the point. Resolve the inner limit before choosing the branch.
    const at = base.subs({ [x]: a }).evaluate();
    const endpoint =
      at.isFinite !== true && at.isNegative !== true && hasNonRealConstant(base)
        ? limitDispatch(base, x, a, dir, ce, depth + 1)
        : at;
    if (
      endpoint?.isNegative === true &&
      !isRealNear(base, x, a, dir, ce, depth)
    ) {
      const parts = realAndImaginaryParts(base, x, ce, depth);
      if (!parts || !parts.every((p) => isRealNear(p, x, a, dir, ce, depth)))
        return undefined;
      const side = signNear(parts[1], x, a, dir, ce, depth);
      if (!side) return undefined;
      const offset = ce.I.mul(ce.Pi).mul(side);
      if (power) {
        const phase = ce.E.pow(offset.mul(power.exponent));
        return phase.mul(base.neg().pow(power.exponent));
      }
      const natural = ce.function('Ln', [base.neg()]).add(offset);
      if (f.operator === 'Ln' && !radix) return natural;
      return natural.div(ce.function('Ln', [radix ?? ce.number(10)]));
    }
  }
  if (f.operator !== 'Multiply' && f.operator !== 'Divide') return f;

  // The terms of `(√x − ∛x)/∛x` are combined one by one. Their operands are
  // combined already, so only the factors of each quotient are read.
  if (f.operator === 'Divide' && o1(f).operator === 'Add') {
    const terms = oo(o1(f)).map((t) => ce.function('Divide', [t, o2(f)]));
    const combined = terms.map((t) =>
      combineFactorsNear(t, x, a, dir, ce, depth)
    );
    if (combined.some((t, i) => t !== terms[i]))
      return ce.function('Add', combined).evaluate();
  }
  return combineFactorsNear(f, x, a, dir, ce, depth);
}

/** `combinePowersNear()` for the factors of the product or quotient `f`. The
 * operands of the factors are not changed. */
function combineFactorsNear(
  f: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number
): Expression {
  // The factors `(base^inner)^outer` of `f`, with an integer `outer`
  type Factor = { base: Expression; inner: Rational; outer: number };
  const groups: Factor[][] = [];
  const others: Expression[] = [];
  const visit = (u: Expression, outer: number): void => {
    if (u.operator === 'Multiply') oo(u).forEach((v) => visit(v, outer));
    else if (u.operator === 'Divide') {
      visit(o1(u), outer);
      visit(o2(u), -outer);
    } else {
      const power = u.has(x) ? asPower(u, ce) : undefined;
      const n = power && asExactSmallInteger(power.exponent);
      if (power && typeof n === 'number' && asPower(power.base, ce)) {
        visit(power.base, outer * n);
        return;
      }
      const inner = power && exactRationalExponent(power.exponent);
      const factor: Factor =
        power && inner
          ? { base: power.base, inner, outer }
          : { base: u, inner: [1, 1], outer };
      if (!u.has(x)) {
        others.push(outer === 1 ? u : u.pow(outer));
        return;
      }
      const group = groups.find((g) => g[0].base.isSame(factor.base));
      if (group) group.push(factor);
      else groups.push([factor]);
    }
  };
  visit(f, 1);

  let changed = false;
  for (const group of groups) {
    const { base } = group[0];
    const exponents = group.flatMap(
      ({ inner, outer }) => nestedExponents(inner, [outer, 1]) ?? []
    );
    const needsSign = combinedExponents(exponents).length > 1;
    const side = needsSign ? signNear(base, x, a, dir, ce, depth) : undefined;
    // A base that is not real has the principal value for each power, also
    // when its limit is on the negative axis
    if (
      side === undefined ||
      (side === -1 && !isRealNear(base, x, a, dir, ce, depth))
    ) {
      for (const { inner, outer } of group)
        others.push(base.pow(ce.number(inner)).pow(outer));
      // Only unresolved mixed powers warrant a shorter chain. Ordinary
      // factors also reach this path, even in x^6 * ln(x) / x^5.
      if (needsSign && lHopitalStepsLeft !== undefined)
        lHopitalStepsLeft = Math.min(lHopitalStepsLeft, 4);
      continue;
    }
    changed = true;
    const sum = ce.number(exponents.reduce((r, s) => rationalAdd(r, s)));
    others.push((side === 1 ? base : base.neg()).pow(sum));
    if (side === -1)
      for (const { inner, outer } of group)
        others.push(
          ce.function('Power', [
            ce.function('Power', [ce.NegativeOne, ce.number(inner)]),
            ce.number(outer),
          ])
        );
  }
  return changed ? ce.function('Multiply', others).evaluate() : f;
}

/** The heads whose value is real, where it is defined, when their operands
 * are real. */
const REAL_CLOSED_FNS = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Divide',
  'Square',
  'Abs',
  'Sign',
  'Heaviside',
  'Floor',
  'Ceil',
  'Round',
  'Max',
  'Min',
  'Exp',
  'Sin',
  'Cos',
  'Tan',
  'Arctan',
  'Sinh',
  'Cosh',
  'Tanh',
]);

/**
 * Whether `e` is real at each real value of `x` where it is defined, read
 * from its form: a real constant, `x`, a power with an integer exponent, a
 * `REAL_CLOSED_FNS` application or a case of real operands. A comparison
 * of values that are not real is false (`√x < √x + 1` for `x < 0`), so a
 * comparison is read near the point only when its operands pass this test.
 * Any other form (`√x`, `ln x`) is not known to be real.
 */
function isRealWherever(e: Expression, x: string): boolean {
  if (!e.has(x)) {
    if (e.type.matches('real')) return true;
    const v = e.N();
    return isNumber(v) && v.im === 0;
  }
  if (isSymbol(e)) return e.symbol === x;
  if (!isFunction(e)) return false;
  const op = e.operator;
  if (op === 'Power')
    return (
      isNumber(e.op2) && e.op2.isInteger === true && isRealWherever(e.op1, x)
    );
  if (op === 'Boole') return true;
  if (op === 'If' || op === 'Which') {
    const values =
      op === 'If' ? e.ops.slice(1) : e.ops.filter((_, i) => i % 2 === 1);
    return values.every((v) => isRealWherever(v, x));
  }
  return REAL_CLOSED_FNS.has(op) && e.ops.every((v) => isRealWherever(v, x));
}

/**
 * `e` with each largest subterm that contains `x` and whose value at
 * `x = a` is an exact zero that does not fold to the number literal 0 (see
 * `isUnfoldedZero`) replaced by 0. `e` itself when there is no such
 * subterm.
 *
 * When the point is a rational number literal or a float and `e` holds no
 * constant other than rational number literals and no radical
 * (`hasNonRationalConstant`, `hasIrrationalAlgebraic`),
 * `e` is returned at once, without the walk (which evaluates each
 * subterm). There, the value of a polynomial or a rational function folds
 * to a number literal. With a radical, `i`, a constant symbol such as `π`,
 * or a function of constants such as `ln 2`, the walk is necessary:
 * `(x + 1)² − 3 − 2√2` does not fold at √2, and
 * `(1 + π + t)² − 1 − 2π − π²` does not fold at t = 0 (the limit at a point
 * that is a sum is taken at 0 after a shift), because `evaluate()` does not
 * expand a power of a sum.
 */
function replaceExactZeros(
  e: Expression,
  x: string,
  a: Expression,
  ce: ComputeEngine
): Expression {
  if (
    isNumber(a) &&
    (a.isRational === true || !a.isExact) &&
    !hasIrrationalAlgebraic(a) &&
    !hasIrrationalAlgebraic(e) &&
    !hasNonRationalConstant(e, x)
  )
    return e;
  return replaceExactZerosWalk(e, x, a, ce);
}

/**
 * Whether `e` holds a constant other than a rational number literal: an
 * exact number literal that is not rational, a constant symbol (`π`, `e`,
 * `i`), or a function of constants (`√2`, `ln 2`, `sin 1`). A float literal is not such a constant: a float operand makes
 * the value a float, and a float is not tested for an exact zero. The test
 * reads the structure only; it evaluates nothing.
 */
function hasNonRationalConstant(e: Expression, x: string): boolean {
  if (isNumber(e)) return e.isExact && e.isRational !== true;
  if (isSymbol(e)) return e.symbol !== x && e.isConstant === true;
  if (!isFunction(e)) return false;
  if (!e.has(x)) return e.unknowns.length === 0;
  return e.ops.some((op) => hasNonRationalConstant(op, x));
}

function replaceExactZerosWalk(
  e: Expression,
  x: string,
  a: Expression,
  ce: ComputeEngine
): Expression {
  if (!isFunction(e) || !e.has(x)) return e;
  if (isUnfoldedZero(e.subs({ [x]: a }).evaluate())) return ce.Zero;
  const ops = e.ops.map((op) => replaceExactZerosWalk(op, x, a, ce));
  if (ops.every((op, i) => op === e.ops[i])) return e;
  // The canonical form of `0/x` is 0, but its value at 0 is not.
  return ce._fn(e.operator, ops);
}

/**
 * Whether `e` is an entire function of `x`: a polynomial in `x`, or a
 * function built from `x` and constants with `+`, `×`, powers with a
 * nonnegative integer exponent, `exp`, `sin`, `cos`, `sinh` and `cosh`.
 * Such a function is analytic at each point, so its Taylor coefficients at
 * a point are the values of its derivatives there, and the order of a zero
 * is the number of derivatives that are 0 at the point.
 */
export function isEntireIn(e: Expression, x: string): boolean {
  if (!e.has(x)) return true;
  if (isSymbol(e)) return true;
  if (!isFunction(e)) return false;
  const op = e.operator;
  if (op === 'Power') {
    if (isLibraryConstant(e.op1, 'ExponentialE')) return isEntireIn(e.op2, x);
    const k = e.op2;
    return (
      !k.has(x) &&
      isNumber(k) &&
      k.isInteger === true &&
      k.isNonNegative === true &&
      isEntireIn(e.op1, x)
    );
  }
  if (!ENTIRE_HEADS.has(op)) return false;
  return e.ops.every((arg) => isEntireIn(arg, x));
}

const ENTIRE_HEADS = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Exp',
  'Sin',
  'Cos',
  'Sinh',
  'Cosh',
]);

/**
 * The leading Laurent term of `n0 / den` at `x = a`, where `n0` is the
 * nonzero limit of the numerator and `den` is an entire function of `x`
 * (`isEntireIn`) that is 0 at the point. The order `k`
 * of the zero of `den` is the smallest `k` with a nonzero `den⁽ᵏ⁾(a)`, so
 * `n0 / den` is `n0 · k! / den⁽ᵏ⁾(a) · (x − a)⁻ᵏ + …`. This decides the pole
 * when the Laurent kernel declines the point: the kernel declines a point
 * that is a sum (`1 + √2`, `1/2 + (√3/2)i`), because `evaluate()` does not
 * fold the coefficients that are 0 there.
 *
 * Each derivative value must be decided exactly: a value that is 0 must be
 * the number 0 or an exact zero (`isUnfoldedZero`), and the first value
 * that is not 0 must be proved nonzero (`exactlyEqual()`) and be finite.
 * `undefined` otherwise, and when the order is greater than 8.
 */
function leadingPoleTerm(
  n0: Expression,
  den: Expression,
  x: string,
  a: Expression,
  ce: ComputeEngine
): { v: number; coeff: (p: number) => Expression } | undefined {
  let g = den;
  let factorial = 1;
  for (let k = 1; k <= 8; k++) {
    const dg = differentiate(g, x);
    if (dg === undefined) return undefined;
    g = dg;
    factorial *= k;
    const c = g.subs({ [x]: a }).evaluate();
    if (!c.isValid || c.isNaN === true || c.isInfinity === true)
      return undefined;
    if (c.isSame(0) || isUnfoldedZero(c)) continue;
    if (!isNumber(c) && exactlyEqual(c, ce.Zero) !== false) return undefined;
    const lead = ce
      .function('Divide', [
        ce.function('Multiply', [n0, ce.number(factorial)]),
        c,
      ])
      .evaluate();
    return { v: -k, coeff: () => lead };
  }
  return undefined;
}

/**
 * Whether the limit `r` of `body` has a jump at a value that its parameters
 * can take, so that `r` is not the limit for that value:
 *
 * - a `JUMP_FNS` application in `r` that did not evaluate (`Sign(a)`,
 *   `Floor(a)`): its argument can be on the jump;
 * - a quotient `|w|/w` or `w/|w|` in `r` (the sign of `w`), when `w` is not
 *   known to be nonzero from its sign or from an assumption such as `a ≠ 0`.
 *   `√(w²)` is read as `|w|` for a real `w`.
 *   `|x|/x` at `a` gives `|a|/a`, which is `1` or `−1` and has a jump at
 *   `a = 0`. A power of either factor (`|w|³/w³`) is the same quotient.
 *
 * A subexpression that is in `body` too, unchanged, is not a result of the
 * limit: the body `x + |a|/a` has the limit `|a|/a` at 0 for each `a`, and
 * that limit has no other answer.
 */
function limitResultHasJump(r: Expression, body: Expression): boolean {
  if (!isFunction(r)) return false;
  const inBody = (e: Expression): boolean =>
    body.getSubexpressions(e.operator).some((s) => s.isSame(e));
  for (const head of JUMP_FNS)
    for (const sub of r.getSubexpressions(head)) if (!inBody(sub)) return true;

  // The factors of a product, with integer powers read as their base.
  const factors = (e: Expression, into: Expression[]): void => {
    if (e.operator === 'Multiply') oo(e).forEach((f) => factors(f, into));
    else if (e.operator === 'Negate') factors(o1(e), into);
    else if (
      e.operator === 'Power' &&
      isNumber(o2(e)) &&
      o2(e).isInteger === true &&
      o2(e).isPositive === true
    )
      factors(o1(e), into);
    else into.push(e);
  };
  const quotients = [
    ...r.getSubexpressions('Divide'),
    ...r.getSubexpressions('Multiply'),
  ];
  if (isFunction(r, 'Divide') || isFunction(r, 'Multiply')) quotients.push(r);
  for (const q of quotients) {
    const num: Expression[] = [];
    const den: Expression[] = [];
    if (q.operator === 'Divide') {
      factors(o1(q), num);
      factors(o2(q), den);
    } else {
      for (const f of oo(q)) {
        const k = o2(f);
        if (f.operator === 'Power' && isNumber(k) && k.isNegative === true) {
          if (k.isInteger !== true) continue;
          factors(o1(f), den);
        } else factors(f, num);
      }
    }
    const isSign = (abs: Expression[], other: Expression[]): boolean =>
      abs.some((f) => {
        const w = absoluteValueArgument(f);
        if (w === undefined || inBody(f)) return false;
        if (isKnownNonZero(w)) return false;
        const minusW = w.neg();
        return other.some((g) => g.isSame(w) || g.isSame(minusW));
      });
    if (isSign(num, den) || isSign(den, num)) return true;
  }
  return false;
}

/** The `w` of `|w|`, or of `√(w²)`, which is `|w|` for a real `w`;
 * `undefined` for any other expression. */
function absoluteValueArgument(e: Expression): Expression | undefined {
  if (e.operator === 'Abs') return o1(e);
  if (e.operator === 'Sqrt' && o1(e).operator === 'Power') {
    const k = o2(o1(e));
    if (isNumber(k) && k.is(2) && o1(o1(e)).type.matches('real'))
      return o1(o1(e));
  }
  return undefined;
}

/** `e` is known not to be 0: by its sign, by its value, or by an assumption
 * such as `a ≠ 0`. */
function isKnownNonZero(e: Expression): boolean {
  return (
    e.isPositive === true || e.isNegative === true || e.isEqual(0) === false
  );
}

/** A sine or cosine with a real pole in its argument is bounded by one.
 * A complex argument can give exponential growth instead. */
function isBoundedTrig(
  f: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine
): boolean {
  if (!isFunction(f) || (f.operator !== 'Sin' && f.operator !== 'Cos'))
    return false;
  if (!a.type.matches('real') || !isRealWherever(f.op1, x)) return false;
  const phase = laurentDataNear(f.op1, x, a, dir, ce, 3);
  return phase !== null && phase.v < 0;
}

function limitAtFinite(
  e: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number,
  expandFirst = true
): Expression | undefined {
  // 0. A `Which`, an `If` or a `Boole` whose condition reads `x`: the
  //    branch that holds on each side of the point
  //    (`piecewiseLimitAtFinite`). The steps below substitute the point, and
  //    would give the value AT the point.
  const piecewise = piecewiseLimitAtFinite(e, x, a, dir, ce, depth);
  if (piecewise !== 'none') return piecewise;

  // The steps below differentiate and expand `e`, so the functions with jumps
  // are replaced on each side of the point. When they cannot be, the steps
  // that substitute the point decline.
  const near = withoutJumpsNear(e, x, a, dir, ce, depth);
  if (near.isResolved && near.e !== e)
    return near.e.has(x)
      ? limitDispatch(near.e, x, a, dir, ce, depth + 1)
      : limitOfConstant(near.e);

  // 0'. Two powers of one base whose exponents cannot be added, as in `√x/∛x`:
  //     one power on each side of the point. A two-sided limit is the common
  //     limit of the two sides. The steps below do not read the sign of the
  //     base, so they are not used when the combined form has no answer:
  //     `√x·∛x/x^(5/6)` is 1 above 0 and `(-1 + i√3)/2` below 0.
  if (callsOnlyPureLibraryOperators(e)) {
    const sides = dir === 0 ? [1, -1] : [dir];
    const forms = sides.map((side) =>
      combinePowersNear(e, x, a, side, ce, depth)
    );
    if (!forms.every((form) => form !== undefined)) return undefined;
    if (forms.some((form) => form !== e)) {
      const [r, below] = forms.map((form, i) =>
        limitDispatch(form, x, a, sides[i], ce, depth + 1)
      );
      return dir !== 0 || (r && below?.isSame(r)) ? r : undefined;
    }
  }

  // The dominant term alone cannot justify crossing a branch cut. For
  // example, exp(-1/x^2) * sqrt(x) has no real values to the left of 0.
  const realBranches = () =>
    ['Sqrt', 'Root', 'Ln', 'Power'].every((op) =>
      e.getSubexpressions(op).every((term) => {
        const base = o1(term);
        if (!base.has(x) || (op === 'Power' && o2(term).isInteger === true))
          return true;
        if (isFunction(base, 'Abs') && isSymbol(base.op1, x)) return true;
        return isPositiveNear(base, undefined, x, a, dir, ce, depth);
      })
    );
  // With x = 1/t or -1/t the expansion at infinity compares an exponential
  // with every power of t at once. Differentiating exp(-1/x)/x^k only
  // increases the pole order. The expansion also compares logarithmic
  // terms in sums, products and quotients, including ln(x) + 1/x.
  if (
    a.isSame(0) &&
    (e.operator === 'Divide' ||
      e.operator === 'Multiply' ||
      (e.operator === 'Add' && e.has('Ln'))) &&
    callsOnlyPureLibraryOperators(e) &&
    (e.has('Ln') || (e.has('ExponentialE') && hasEssentialSingularity(e, x, a)))
  ) {
    if (realBranches()) {
      const side = (sign: number) =>
        limitByExpansionAtInfinity(
          e.subs({ [x]: ce.number(sign).div(ce.symbol(x)) }),
          x,
          ce.PositiveInfinity,
          ce
        );
      const r = side(dir || 1);
      if (r && (dir !== 0 || (r.isFinite === true && side(-1)?.isSame(r))))
        return r;
    } else if (
      e.operator === 'Multiply' ||
      (e.has('ExponentialE') && hasEssentialSingularity(e, x, a))
    ) {
      // A quotient with a regular denominator can still use substitution.
      return undefined;
    }
  }

  // A difference of square roots at zero can lose its leading term.
  // The substitution x = t^2 turns half-integer powers into integer powers.
  if (
    dir === 1 &&
    a.isSame(0) &&
    e.operator === 'Divide' &&
    o2(e).operator === 'Add' &&
    o2(e).has('Sqrt') &&
    callsOnlyPureLibraryOperators(e)
  ) {
    const squared = e.subs({ [x]: ce.symbol(x).pow(2) });
    const L = expansionNear(forPositiveVariable(squared, x, ce), x, a, dir, ce);
    const r = L && limitOfLaurent(L, x, dir, ce);
    if (r) return r;
  }

  // 1. Direct substitution (continuous case) — through the jump-aware
  //    substitution, which resolves a `JUMP_FNS` subterm sitting on its
  //    jump per direction instead of reading its value AT the point
  //    (`sgn(0) = 0` is not a limit of `sgn`). Computed ONCE and shared
  //    with the two-sided combine below.
  const direct = substituteAtFinitePoint(e, x, a, dir, ce, depth);
  if (direct !== undefined && isDefiniteValue(direct, x)) return direct;

  // 1'. A product or a quotient that holds an indeterminate form of functions
  //     with an expansion at the point, such as `x³·(1/x + 1)²`: the
  //     expansion decides, and L'Hôpital would differentiate it many times. A
  //     logarithm has no expansion.
  if (
    direct === undefined &&
    (e.operator === 'Multiply' || e.operator === 'Divide') &&
    !e.has('Ln') &&
    hasIndeterminateFormAt(e, x, a)
  ) {
    // Above 0, `√(1/x²)` is `1/x`, which has an expansion.
    const f = dir === 1 && a.isSame(0) ? forPositiveVariable(e, x, ce) : e;
    const L = expansionNear(f, x, a, dir, ce);
    const r = L ? limitOfLaurent(L, x, dir, ce) : undefined;
    if (r !== undefined) return r;
  }

  // 1a. A TWO-SIDED limit whose substitution declined and that contains a
  //     jump head: resolve each direction independently and combine —
  //     equal sides are the limit (`sgn(x)²` → 1), unequal or undecided
  //     sides fall THROUGH to the remaining strategies (a jump that
  //     `jumpAt()` cannot classify declines substitution too, and the later
  //     steps may still resolve such a limit; `sgn(x)` and `|x|/x` end
  //     inert). For Abs, substitution may also give NaN or an infinity,
  //     as in ln(|x|) at zero.
  //     The directional recursions carry `dir = ±1`, so they never
  //     re-enter this combine. Gated on the presence of a jump head — the
  //     `SPECIAL_POLE_FNS` idiom — so ordinary limits skip it.
  const hasAbs = e.has('Abs') && callsOnlyPureLibraryOperators(e);
  if (dir === 0 && (hasAbs || (direct === undefined && e.has(JUMP_FNS)))) {
    const below = limitAtFinite(e, x, a, -1, ce, depth + 1);
    if (below !== undefined) {
      const above = limitAtFinite(e, x, a, 1, ce, depth + 1);
      if (above !== undefined && below.isSame(above)) return below;
    }
  }

  //     From one side, `|u|` is `u` or `−u`, which has derivatives and an
  //     expansion at the point.
  if (dir !== 0 && hasAbs) {
    const signed = withoutAbs(e, x, a, dir, ce, depth);
    if (signed !== e) return limitDispatch(signed, x, a, dir, ce, depth + 1);
  }

  // 1b. Fallback: a simplified form may cancel a removable singularity
  //     ((x²−1)/(x−1) → x+1) — try substituting into it too.
  const es = e.simplify();
  if (!es.isSame(e)) {
    const direct2 = substituteAtFinitePoint(es, x, a, dir, ce, depth);
    if (direct2 !== undefined && isDefiniteValue(direct2, x)) return direct2;
  }

  // Sine and cosine are continuous at every finite argument. In particular
  // the inner limit may exist even when substitution gives 0^0 or 0*ln(0).
  if (
    (e.operator === 'Sin' || e.operator === 'Cos') &&
    callsOnlyPureLibraryOperators(e)
  ) {
    const inner = limitDispatch(o1(e), x, a, dir, ce, depth + 1);
    if (inner?.isValid && isDefiniteValue(inner, x))
      return ce.function(e.operator, [inner]).evaluate();
  }

  // 1c. The opposite of an expression that has a limit.
  if (e.operator === 'Negate') {
    const l = limitDispatch(o1(e), x, a, dir, ce, depth + 1);
    if (l?.isPositive === true && l.isInfinity === true)
      return ce.NegativeInfinity;
    if (l?.isNegative === true && l.isInfinity === true)
      return ce.PositiveInfinity;
    if (l !== undefined && isDefiniteValue(l, x)) return l.neg().evaluate();
  }

  // 2. L'Hôpital for a quotient that is 0/0 or ∞/∞ (use the original structure,
  //    which preserves the quotient that `simplify` would distribute away).
  const ratio = asRatio(e, ce);
  if (ratio) {
    const r = limitOfQuotientAtFinite(
      ratio.num,
      ratio.den,
      x,
      a,
      dir,
      ce,
      depth,
      expandFirst
    );
    if (r !== undefined) return r;
  }

  // The limits of the parts of a sum, a product or a power, computed once
  // for steps 2a, 2b and 2c. A root is read as a power.
  const power = asPower(e, ce);
  const parts = power
    ? [power.base, power.exponent]
    : e.operator === 'Multiply' || e.operator === 'Add'
      ? oo(e)
      : [];
  const partLimits = parts.map((part) =>
    limitDispatch(part, x, a, dir, ce, depth + 1)
  );

  // 2a. The arithmetic of the limits of the parts, when each part has a
  //     limit that is a definite value or a signed infinity: the terms of
  //     `t·ln t − t` at 0⁺ tend to 0 and 0 (the substitution gave
  //     `0·(−∞) − 0`), so the sum does; `2·ln t − 1` tends to `−∞`;
  //     `ln²t` to `+∞`. Indeterminate combinations (`∞ − ∞`, `0·∞`, which
  //     step 2b handles for a product) are left to the strategies below.
  const combined = combineLimitsOfParts(e, power, partLimits, x, ce);
  if (combined !== undefined) return combined;

  // An even numerator over an odd denominator can turn opposite poles
  // into a common limit, as in (1/x)^(2/3).
  if (
    power &&
    dir === 0 &&
    !partLimits[0] &&
    callsOnlyPureLibraryOperators(e)
  ) {
    const r = exactRationalExponent(power.exponent);
    if (
      r &&
      BigInt(r[1]) > 1n &&
      BigInt(r[0]) % 2n === 0n &&
      BigInt(r[1]) % 2n === 1n
    ) {
      const right = limitDispatch(e, x, a, 1, ce, depth + 1);
      if (right && limitDispatch(e, x, a, -1, ce, depth + 1)?.isSame(right))
        return right;
    }
  }

  // A bounded oscillation times a vanishing product tends to zero.
  // Keep all the other factors together: x*ln(x) tends to zero, even
  // though the two limits cannot be multiplied.
  if (
    e.operator === 'Multiply' &&
    partLimits.includes(undefined) &&
    callsOnlyPureLibraryOperators(e)
  ) {
    const rest = parts.filter((t) => !isBoundedTrig(t, x, a, dir, ce));
    if (rest.length && rest.length < parts.length) {
      const factor = ce.function('Multiply', rest);
      const l = limitDispatch(factor, x, a, dir, ce, depth + 1);
      if (l?.isSame(0)) return ce.Zero;
      // `0·k` does not fold when a variable `k` of the current scope has a
      // value, also for another `k` that has none. It is 0 for a generic value.
      if (
        allowGenericParameters &&
        l?.type.matches('number') &&
        zeroVerdict(l) === true
      )
        return ce.Zero;
    }
  }

  // 2b. A product with a factor that tends to 0 and a factor that does not
  //     (`t·ln t` at 0⁺, where the substitution gives `0·(−∞)`): L'Hôpital
  //     on the quotient `(other factors) / (1 / zero factor)`, as
  //     `limitProductAtPosInf` does at infinity. The quotient is handed to
  //     the L'Hôpital step as two parts, not as a `Divide` node, which
  //     canonicalization would fold back into the product.
  if (e.operator === 'Multiply') {
    const zero: Expression[] = [];
    const rest: Expression[] = [];
    oo(e).forEach((f, i) => {
      const l = partLimits[i];
      if (l !== undefined && l.is(0)) zero.push(f);
      else rest.push(f);
    });
    if (zero.length > 0 && rest.length > 0) {
      // The factors with an expansion at the point are replaced by the first
      // term of their product: `x·cot(x)·ln(x)` has the limit of `ln(x)`.
      const reduced = withLeadingTerm(e, x, a, dir, ce);
      if (reduced !== undefined)
        return limitDispatch(reduced, x, a, dir, ce, depth + 1);
      // A factor `ln u` that tends to 0 has `u → 1`, and `ln u / (u − 1)`
      // tends to 1, so `u − 1` replaces it. The derivatives of the reciprocal
      // of a logarithm grow without end. The factors `1/v` of the rest go to
      // the divisor for the same reason: `(1/√x)·ln(sin x / x)` becomes
      // `(sin x / x − 1)/√x`.
      if (zero.some((f) => f.operator === 'Ln')) {
        const num = zero.map((f) =>
          f.operator === 'Ln' ? ce.function('Subtract', [o1(f), ce.One]) : f
        );
        const den: Expression[] = [];
        for (const f of rest) {
          const ratio = asRatio(f, ce);
          num.push(ratio ? ratio.num : f);
          if (ratio) den.push(ratio.den);
        }
        const product = ce.function('Multiply', num);
        return limitDispatch(
          den.length === 0
            ? product
            : ce.function('Divide', [product, ce.function('Multiply', den)]),
          x,
          a,
          dir,
          ce,
          depth + 1
        );
      }
      const num = rest.length === 1 ? rest[0] : ce.function('Multiply', rest);
      const reciprocal = (f: Expression) =>
        ce.function('Power', [f, ce.number(-1)]);
      const den =
        zero.length === 1
          ? reciprocal(zero[0])
          : ce.function('Multiply', zero.map(reciprocal));
      const r = limitOfQuotientAtFinite(num, den, x, a, dir, ce, depth);
      if (r !== undefined) return r;
      // `1/x` has no two-sided limit, so `x·ln(x²)` is read on each side.
      if (dir === 0) {
        const below = limitDispatch(e, x, a, -1, ce, depth + 1);
        if (below === undefined) return undefined;
        const above = limitDispatch(e, x, a, 1, ce, depth + 1);
        if (above !== undefined && below.isSame(above)) return below;
      }
    }
  }

  // 2c. A power `f^g` whose base and exponent both contain `x`, in an
  //     indeterminate form (`0^0`, `1^∞`, `∞^0`): `f^g` is `e^{g·ln f}`, so
  //     its limit is `e` to the limit of `g·ln f` (`x^x` at 0⁺ is `e^0`).
  //     The base must be positive near the point, on each side that `dir`
  //     names: `x^x` is not real below 0, so its two-sided limit at 0 stays
  //     unevaluated, as the one of `ln x` does.
  if (
    power?.base.isSame(0) &&
    callsOnlyPureLibraryOperators(power.exponent) &&
    isPositiveNear(power.exponent, partLimits[1], x, a, dir, ce, depth)
  )
    return ce.Zero;
  if (power && power.base.has(x) && power.exponent.has(x)) {
    let base = power.base;
    if (partLimits[1]?.isSame(0)) {
      // A positive base bounded away from zero and infinity has bounded
      // logarithm. The strict inequality excludes 1 + sin(1/x).
      if (isFunction(base, 'Add') && callsOnlyPureLibraryOperators(base)) {
        const rest = base.ops.filter((t) => !isBoundedTrig(t, x, a, dir, ce));
        const count = base.ops.length - rest.length;
        if (
          count > 0 &&
          rest.length === 1 &&
          !rest[0].has(x) &&
          rest[0].isFinite === true &&
          rest[0].isGreater(count) === true
        )
          return ce.One;
      }
      // For real u tending to zero, sin(u)/u tends to a positive
      // constant. Raising that ratio to a vanishing exponent gives 1.
      const arg = base.operator === 'Negate' ? o1(base) : base;
      if (
        isFunction(arg, 'Sin') &&
        callsOnlyPureLibraryOperators(arg) &&
        isRealNear(arg.op1, x, a, dir, ce, depth) &&
        limitDispatch(arg.op1, x, a, dir, ce, depth + 1)?.isSame(0)
      )
        base = arg === base ? arg.op1 : arg.op1.neg();
    }
    if (!isPositiveNear(base, partLimits[0], x, a, dir, ce, depth))
      return undefined;
    const g = ce.function('Multiply', [
      power.exponent,
      ce.function('Ln', [base]),
    ]);
    return expOfLimit(limitDispatch(g, x, a, dir, ce, depth + 1), ce);
  }

  // 3. Pole resolution (7c follow-up; the 2026-07-10 convention decision —
  //    directional limits at poles resolve to ±∞, two-sided only when both
  //    sides agree).
  //
  // 3a. Logarithmic divergence: `ln`/`log` of an argument approaching 0⁺ is
  //     −∞, and of one blowing up to +∞ is +∞. The Laurent kernel declines
  //     `Ln` itself (logarithmic branch point), but the *argument*'s
  //     expansion decides the approach. An argument approaching 0⁻ or −∞
  //     leaves the real logarithm undefined — defer. (A two-sided
  //     `lim ln x` at 0 also stays inert: resolving it would be a
  //     domain-restricted-limit convention, not taken here; `ln(x²)`
  //     two-sided does resolve — the argument approaches 0⁺ from both
  //     sides.)
  const op = e.operator;
  if (op === 'Ln' || op === 'Log') {
    const eOps = oo(e);
    // A base between zero and one reverses the sign. For a varying
    // positive base, compare the two natural logarithms.
    if (op === 'Log' && eOps.length === 2 && callsOnlyPureLibraryOperators(e)) {
      const [arg, radix] = eOps;
      if (radix.has(x)) {
        if (
          isPositiveNear(radix, undefined, x, a, dir, ce, depth) &&
          isPositiveNear(arg, undefined, x, a, dir, ce, depth)
        ) {
          const ln = (v: Expression) => ce.function('Ln', [v]);
          return limitDispatch(
            ln(arg).div(ln(radix)),
            x,
            a,
            dir,
            ce,
            depth + 1
          );
        }
      } else if (radix.isPositive === true && radix.isLess(1) === true) {
        const inverse = ce.function('Log', [arg, ce.One.div(radix)]);
        return limitDispatch(inverse, x, a, dir, ce, depth + 1)?.neg();
      }
    }
    const baseOk =
      op === 'Ln' ||
      eOps.length < 2 ||
      (!eOps[1].has(x) && eOps[1].isGreater(1) === true);
    if (baseOk && eOps[0]) {
      const Li = laurentDataNear(eOps[0], x, a, dir, ce, 3);
      if (Li && laurentSignNear(Li, dir) === 1) {
        if (Li.v > 0) return ce.NegativeInfinity; // argument → 0⁺
        if (Li.v < 0) return ce.PositiveInfinity; // argument → +∞
      }
      // An argument with no Laurent expansion (`√x`, `−ln x`, `x^x`): its
      // limit decides, with its sign near the point when the limit is 0.
      const l = limitDispatch(eOps[0], x, a, dir, ce, depth + 1);
      if (l === undefined) return undefined;
      if (l.isInfinity === true)
        return l.isPositive === true ? ce.PositiveInfinity : undefined;
      if (l.isSame(0))
        return isPositiveNear(eOps[0], l, x, a, dir, ce, depth)
          ? ce.NegativeInfinity
          : undefined;
      if (l.isPositive === true && isDefiniteValue(l, x))
        return ce.function(op, [l, ...eOps.slice(1)]).evaluate();
    }
    return undefined;
  }

  // 3b. The Laurent expansion about the point: the signed infinity of a pole
  //     (elementary poles like 1/x² reach here after direct substitution and
  //     L'Hôpital decline; special-function poles are intercepted earlier by
  //     the soundness guard in `symbolicLimit`), or the constant term when
  //     the poles of the terms cancel (`1/sin x − 1/x`).
  const L = laurentDataNear(e, x, a, dir, ce, 3);
  return L ? limitOfLaurent(L, x, dir, ce) : undefined;
}

/** Whether `e` holds an exponential with a constant base whose exponent is
 * infinite at `x = a` (`e^{1/x}` at 0). */
function hasEssentialSingularity(
  e: Expression,
  x: string,
  a: Expression
): boolean {
  if (!isFunction(e) || !e.has(x)) return false;
  if (
    e.operator === 'Power' &&
    !e.op1.has(x) &&
    isUnbounded(e.op2.subs({ [x]: a }).evaluate())
  )
    return true;
  return e.ops.some((op) => hasEssentialSingularity(op, x, a));
}

/**
 * The Laurent expansion of `e` near `a` (`laurentDataNear`), with a second try
 * for the functions whose poles use up the 3 terms that are read first
 * (`x⁸·(1/x + 1/x²)⁴`). `null` at once for an exponential whose exponent has a
 * pole at the point, which has no expansion.
 */
function expansionNear(
  e: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine
): ReturnType<typeof laurentDataNear> {
  if (hasEssentialSingularity(e, x, a)) return null;
  return (
    laurentDataNear(e, x, a, dir, ce, 3) ??
    laurentDataNear(e, x, a, dir, ce, 16)
  );
}

/**
 * The product `e` with its factors that have a Laurent expansion at `a`
 * replaced by the leading term `c·(x − a)^v` of the expansion of their
 * product. The quotient of the two tends to 1, so the limit is the same, and
 * the derivatives that L'Hôpital needs are smaller. `undefined` when no factor
 * has an expansion, when all of them have one, and when the replacement
 * changes nothing.
 */
function withLeadingTerm(
  e: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine
): Expression | undefined {
  const smooth: Expression[] = [];
  const others: Expression[] = [];
  for (const f of oo(e))
    (!f.has('Ln') && expansionNear(f, x, a, dir, ce) ? smooth : others).push(f);
  if (others.length === 0 || !smooth.some((f) => f.has(x))) return undefined;
  const product = ce.function('Multiply', smooth);
  const L = expansionNear(product, x, a, dir, ce);
  if (!L) return undefined;
  const c = L.coeff(L.v).evaluate();
  if (!c.isValid || !isDefiniteValue(c, x) || c.is(0)) return undefined;
  const power = ce.function('Power', [
    ce.function('Subtract', [ce.symbol(x), a]),
    ce.number(L.v),
  ]);
  const term = ce.function('Multiply', [c, power]);
  if (term.isSame(product)) return undefined;
  const result = ce.function('Multiply', [term, ...others]);
  return result.isSame(e) ? undefined : result;
}

/**
 * The limit at the finite point `a` of a sum, a product or a power from the
 * limits of its parts, when those combine without an indeterminate form:
 *
 * - a sum: the sum of definite limits; a signed infinity when every
 *   infinite term has that sign (`2·ln t − 1 → −∞`); `undefined` for
 *   infinities of both signs;
 * - a product: the product of definite limits; a signed infinity when some
 *   factor is infinite and the product of the finite factors has a decided
 *   nonzero sign (`−ln t / 2 → +∞`); `undefined` when that product is 0 or
 *   of unknown sign;
 * - a power with a constant real exponent and an infinite base limit:
 *   zero for a negative exponent. For a positive exponent, a positive
 *   pole gives positive infinity. A negative pole of a real base needs
 *   an exact rational exponent with odd denominator. The parity of the
 *   numerator then determines the sign.
 * - a power whose base and exponent have definite limits `u` and `k`: `u^k`
 *   when `u` is positive, and 0 when `u` is 0 and `k` is positive.
 *
 * `power` is `e` read as a power (`asPower`), if it is one. `partLimits` are
 * the limits of the base and the exponent of a power, and of the operands of
 * a sum or a product, in order. `undefined` when a part has no limit, or when
 * `e` is none of these.
 */
function combineLimitsOfParts(
  e: Expression,
  power: { base: Expression; exponent: Expression } | undefined,
  partLimits: ReadonlyArray<Expression | undefined>,
  x: string,
  ce: ComputeEngine
): Expression | undefined {
  const op = e.operator;
  if (op !== 'Add' && op !== 'Multiply' && power === undefined)
    return undefined;
  const limits: Expression[] = [];
  for (const l of partLimits) {
    if (l === undefined) return undefined;
    if (!isDefiniteValue(l, x) && l.isInfinity !== true) return undefined;
    limits.push(l);
  }
  const infinite = limits.filter((l) => l.isInfinity === true);
  const finite = limits.filter((l) => l.isInfinity !== true);
  if (infinite.some((l) => l.isPositive !== true && l.isNegative !== true))
    return undefined;

  if (op === 'Add') {
    if (infinite.length === 0) return ce.function('Add', finite).evaluate();
    const positive = infinite.every((l) => l.isPositive === true);
    const negative = infinite.every((l) => l.isNegative === true);
    if (positive) return ce.PositiveInfinity;
    if (negative) return ce.NegativeInfinity;
    return undefined;
  }

  if (op === 'Multiply') {
    const product =
      finite.length === 0 ? ce.One : ce.function('Multiply', finite).evaluate();
    if (infinite.length === 0) return product;
    let sign =
      product.isPositive === true ? 1 : product.isNegative === true ? -1 : 0;
    if (sign === 0) return undefined;
    for (const l of infinite) if (l.isNegative === true) sign = -sign;
    return sign > 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
  }

  // Power
  if (power === undefined) return undefined;
  const [u, k] = limits;
  if (infinite.length === 0) {
    if (u.isPositive === true) return ce.function('Power', [u, k]).evaluate();
    return u.isSame(0) && k.isPositive === true ? ce.Zero : undefined;
  }
  // A constant real base `b > 0`, `b ≠ 1`, and an exponent that tends to a
  // signed infinity: `b^k` tends to `+∞` or to 0, from the side of 1 the base
  // is on (`e^{−1/t}` at 0⁺ is 0, at 0⁻ it is `+∞`). A base whose position
  // relative to 1 is not known gives no limit here.
  const { base, exponent } = power;
  if (!base.has(x) && k.isInfinity === true) {
    if (base.isGreater(1) === true)
      return k.isPositive === true ? ce.PositiveInfinity : ce.Zero;
    if (base.isPositive === true && base.isLess(1) === true)
      return k.isPositive === true ? ce.Zero : ce.PositiveInfinity;
    return undefined;
  }
  if (u.isInfinity !== true || exponent.has(x) || k.isFinite !== true)
    return undefined;
  if (k.isNegative === true) return ce.Zero;
  if (k.isPositive !== true) return undefined;
  if (u.isPositive === true) return ce.PositiveInfinity;
  const r = exactRationalExponent(k);
  if (!r || BigInt(r[1]) % 2n === 0n) return undefined;
  if (BigInt(r[1]) !== 1n && !isRealWherever(base, x)) return undefined;
  return BigInt(r[0]) % 2n === 0n ? ce.PositiveInfinity : ce.NegativeInfinity;
}

/**
 * The order-three expansion can miss both powers in (exp(x)-1)^9/x^9.
 * Expand the bases instead. If u starts with c*t^k, then u^m starts
 * with c^m*t^(km). Only the leading term is needed for a quotient.
 */
function leadingTermOfPowerRatio(
  num: Expression,
  den: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine
): { v: number; coeff: () => Expression } | undefined {
  if (!isFunction(num, 'Power') || !isFunction(den, 'Power')) return undefined;
  const m = asExactSmallInteger(num.op2);
  const n = asExactSmallInteger(den.op2);
  if (m === null || n === null || m < 1 || n < 1) return undefined;
  // Bound exact coefficient powers to the range of derivative chains
  // this shortcut replaces.
  if (Math.max(m, n) > MAX_LHOPITAL_STEPS) return undefined;
  const u = laurentDataNear(num.op1, x, a, dir, ce, 3);
  if (!u || u.v <= 0) return undefined;
  const w = laurentDataNear(den.op1, x, a, dir, ce, 3);
  if (!w || w.v <= 0) return undefined;
  const c = u.coeff(u.v);
  const d = w.coeff(w.v);
  if (!isNumber(c) || !c.isExact || !c.isFinite) return undefined;
  if (!isNumber(d) || !d.isExact || !d.isFinite) return undefined;
  return { v: m * u.v - n * w.v, coeff: () => c.pow(m).div(d.pow(n)) };
}

/**
 * The limit of the quotient `num / den` at the finite point `a`: when the
 * limits of the parts are `0/0` or `∞/∞`, the Laurent expansion of the
 * quotient, then L'Hôpital (differentiate both and take the limit of the new
 * quotient, through `limitAtFinite`, which can apply the rule again); the
 * quotient of the limits when both are definite values and the denominator's
 * is not 0. `undefined` otherwise.
 *
 * `expandFirst` is false for a quotient of derivatives: when the first
 * quotient of the chain has no expansion, trying each longer one costs much
 * and rarely succeeds. It is true again for the first quotient with no
 * logarithm.
 */
function limitOfQuotientAtFinite(
  num: Expression,
  den: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine,
  depth: number,
  expandFirst = true
): Expression | undefined {
  // A limit with a parameter can be 0 and not fold to 0: `c² − 4 + (2 + c)(2 − c)`.
  // One that is not decided is not used.
  const foldZero = (v: Expression | undefined): Expression | undefined => {
    if (!v || v.unknowns.length === 0) return v;
    const zero = zeroVerdict(v);
    return zero === true ? ce.Zero : zero === false ? v : undefined;
  };
  const n0 = foldZero(limitDispatch(num, x, a, dir, ce, depth + 1));
  const d0 = foldZero(limitDispatch(den, x, a, dir, ce, depth + 1));
  if (n0 && d0 && isIndeterminateRatio(n0, d0)) {
    // The Laurent expansion first: L'Hôpital does not end for a root of a
    // function that is 0 at the point (the quotient of the derivatives of
    // `√(x² + x³)` and `x` is again `0/0`, with a longer numerator).
    if (expandFirst) {
      const quotient = ce.function('Divide', [num, den]);
      const L =
        laurentDataNear(quotient, x, a, dir, ce, 3) ??
        leadingTermOfPowerRatio(num, den, x, a, dir, ce);
      if (L) {
        const r = limitOfLaurent(L, x, dir, ce);
        if (r !== undefined) return r;
        // The sides of an odd pole disagree. Differentiating the
        // quotient repeatedly cannot produce a common limit.
        if (dir === 0 && L.v < 0 && L.v % 2 !== 0) return undefined;
      }
      // A denominator that is 0 everywhere: the quotient has no value, and
      // each quotient of derivatives is `0/0` again.
      if (den.evaluate().isSame(0)) return undefined;
    }
    if (lHopitalStepsLeft !== undefined) {
      if (lHopitalStepsLeft <= 0) return undefined;
      lHopitalStepsLeft -= 1;
    }
    const dn = differentiate(num, x);
    const dd = differentiate(den, x);
    if (dn && dd) {
      const next = ce.function('Divide', [dn, dd]);
      // A logarithm that has no expansion at the point can be gone after the
      // derivation: `ln(cot x)/ln x` gives `−x·csc²x/cot x`.
      const lostLn =
        (num.has('Ln') || den.has('Ln')) && !dn.has('Ln') && !dd.has('Ln');
      return limitAtFinite(next, x, a, dir, ce, depth + 1, lostLn);
    }
  }
  // Determinate quotient: n0 / d0 when d0 ≠ 0 and both finite.
  if (n0 && d0 && !d0.is(0) && isDefiniteValue(n0, x) && isDefiniteValue(d0, x))
    return n0.div(d0).evaluate();
  // A finite value over an infinite one: `e^{−1/x²}/ln(x)` at 0⁺.
  if (n0 && d0 && isDefiniteValue(n0, x) && d0.isInfinity === true)
    return ce.Zero;
  // A nonzero numerator over a denominator that tends to 0 with a known sign
  // near the point: a signed infinity (`1/√t` at 0⁺ is `+∞`). The step 3b
  // pole resolution reads the sign of a Laurent expansion, and a root such as
  // `√t` has none (it is a Puiseux series), so it is decided here.
  if (n0 && d0 && d0.is(0) && isDefiniteValue(n0, x)) {
    const sn = n0.isPositive === true ? 1 : n0.isNegative === true ? -1 : 0;
    let sd = rootSignNear(den, x, a, dir, ce);
    // A product such as x*sqrt(x) can mix roots and regular factors.
    if (
      sd === undefined &&
      dir !== 0 &&
      d0.isSame(0) &&
      den.operator === 'Multiply' &&
      callsOnlyPureLibraryOperators(den) &&
      isRealNear(den, x, a, dir, ce, depth)
    )
      sd = signNearFromParts(den, x, a, dir, ce, depth);
    if (sn !== 0 && sd !== undefined)
      return sn * sd > 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
  }
  // A nonzero numerator over an entire denominator (`isEntireIn`) that is
  // exactly 0 at the point: a pole, whose order and leading coefficient come
  // from the derivatives of the denominator (`leadingPoleTerm`). It resolves
  // to a signed infinity under the same rule as the Laurent pole resolution
  // (`signedPoleInfinity`).
  if (
    n0 &&
    d0 &&
    d0.isSame(0) &&
    isDefiniteValue(n0, x) &&
    !n0.isSame(0) &&
    isEntireIn(den, x)
  ) {
    const L = leadingPoleTerm(n0, den, x, a, ce);
    if (L) {
      const inf = signedPoleInfinity(L, dir, ce);
      if (inf) return inf;
    }
  }
  return undefined;
}

/**
 * The sign, near the point `a` from `dir`, of a root or a positive power of
 * an argument `u` that tends to 0 from above: `√u`, `Root(u, n)` or `u^r`
 * with a real number `r > 0`. Each is a positive real number when `u` is, so
 * the sign is `1` when the Laurent expansion of `u` shows that `u` is
 * positive near the point. A product of such factors and of constants of
 * known sign (`(3/2)·√t`, which L'Hôpital gives for `t^{3/2}`) has the sign
 * of the product. `undefined` for any other expression, and when `u` can be
 * negative near the point (where the root is not real).
 */
function rootSignNear(
  e: Expression,
  x: string,
  a: Expression,
  dir: number,
  ce: ComputeEngine
): 1 | -1 | undefined {
  const op = e.operator;
  if (op === 'Multiply') {
    let sign: 1 | -1 = 1;
    let roots = 0;
    for (const f of oo(e)) {
      if (!f.has(x)) {
        if (f.isNegative === true) sign = sign === 1 ? -1 : 1;
        else if (f.isPositive !== true) return undefined;
        continue;
      }
      if (rootSignNear(f, x, a, dir, ce) !== 1 || f.operator === 'Multiply')
        return undefined;
      roots += 1;
    }
    return roots > 0 ? sign : undefined;
  }
  if (op === 'Power') {
    const r = o2(e);
    if (!isNumber(r) || r.isComplex || !(r.re > 0)) return undefined;
  } else if (op !== 'Sqrt' && op !== 'Root') return undefined;
  const L = laurentDataNear(o1(e), x, a, dir, ce, 3);
  if (L === null || L.v <= 0) return undefined;
  return laurentSignNear(L, dir) === 1 ? 1 : undefined;
}

// ──────────────────────────────────────────────────────────────────────────
// Infinite point (x → +∞)
// ──────────────────────────────────────────────────────────────────────────

function limitAtPosInf(
  e0: Expression,
  x: string,
  ce: ComputeEngine,
  depth: number
): Expression | undefined {
  if (depth > MAX_DEPTH) return undefined;
  checkDeadline(ce._deadlineFrame);
  // Rewrite to leading asymptotic order (drop negligible additive terms), which
  // often collapses the expression to something a structural pass can finish.
  const e = forPositiveVariable(
    leadingOrder(e0, x, ce, depth).simplify(),
    x,
    ce
  );
  if (!e.has(x)) return e.evaluate();

  // Polynomial in x → signed infinity by leading coefficient.
  const deg = polynomialDegree(e, x);
  if (deg > 0) {
    const coeffs = getPolynomialCoefficients(e, x);
    const lead = coeffs?.[deg];
    // A leading coefficient with no decided sign (a symbol `a` with no
    // assumption) has no decided limit: `a·x` goes to `+∞`, to `−∞` or stays
    // at `0`, depending on `a`. A constant such as `ln 6 − ln 3` has the
    // sign of its numeric value (`constantSign()`).
    if (lead) {
      const s = constantSign(lead);
      if (s < 0) return ce.NegativeInfinity;
      if (s > 0) return ce.PositiveInfinity;
      return undefined;
    }
  }

  const op = e.operator;

  if (op === 'Negate') {
    const l = limitAtPosInf(o1(e), x, ce, depth + 1);
    if (!l) return undefined;
    if (l.isInfinity === true)
      return l.isNegative === true ? ce.PositiveInfinity : ce.NegativeInfinity;
    if (isDefiniteValue(l)) return l.neg().evaluate();
    return undefined;
  }

  // `|u|` is continuous, and it goes to `+∞` when `u` goes to `+∞` or to
  // `−∞`. This rule is necessary for a radical: the leading order of
  // `√(x² + 1)` is `√(x²)`, which simplifies to `|x|`.
  if (op === 'Abs') {
    const l = limitAtPosInf(o1(e), x, ce, depth + 1);
    if (!l) return undefined;
    if (l.isInfinity === true)
      return l.isPositive === true || l.isNegative === true
        ? ce.PositiveInfinity
        : undefined;
    if (isDefiniteValue(l)) return ce.function('Abs', [l]).evaluate();
    return undefined;
  }

  // `Sign(u)` is constant on each side of 0: it tends to `±1` when `u` tends
  // to `±∞` or to a limit with a proved sign. A limit of 0 (or one with no
  // proved sign) gives no value: `u` can approach 0 from either side or
  // reach it.
  if (op === 'Sign' && isLibraryOperator(e, 'Sign')) {
    const l = limitAtPosInf(o1(e), x, ce, depth + 1);
    if (!l) return undefined;
    const s =
      l.isInfinity === true
        ? l.isPositive === true
          ? 1
          : l.isNegative === true
            ? -1
            : 0
        : isDefiniteValue(l)
          ? constantSign(l)
          : 0;
    return s === 0 ? undefined : ce.number(s);
  }

  if (op === 'Add') {
    // After the leading-order rewrite the surviving terms are co-dominant
    // (e.g. 1/x + 1/x², both → 0); sum their individual limits.
    // The finite limits are added with an `Add` expression, not with the
    // `.add()` method: `.add()` changes a sum of exact numbers such as
    // `√3 + √5` to a float.
    const limits = termLimitsAtPosInf(oo(e), x, ce, depth);
    if (limits === undefined) return undefined;
    const { finite } = limits;
    // An infinity with no sign counts as `+∞` here.
    const infinite = limits.infinite.map(({ term, sign }) => ({
      term,
      sign: sign < 0 ? -1 : 1,
    }));
    const posInf = infinite.filter((t) => t.sign > 0).length;
    const negInf = infinite.length - posInf;
    const firstInfinite = infinite[0];
    // ∞ − ∞: the terms that tend to infinity have the same order (the
    // leading-order rewrite dropped the others), as in `(ln(x + 1))^{11/10}
    // − 2·(ln x)^{11/10}`. With `t` the first such term, the sum is
    // `t·Σ(sᵢ/t)`, and each `sᵢ/t` has a finite limit `cᵢ` (0 for a term
    // with a finite limit). When `Σcᵢ` has a proved sign, the sum tends to
    // the infinity of `t` with that sign. When `Σcᵢ` is 0 or its sign is not
    // proved, the terms cancel to a lower order: decline.
    if (posInf > 0 && negInf > 0) {
      if (depth >= MAX_DEPTH || firstInfinite === undefined) return undefined;
      const ratios: Expression[] = [];
      for (const s of oo(e)) {
        if (s === firstInfinite.term) {
          ratios.push(ce.One);
          continue;
        }
        const c = limitRatioAtPosInf(s, firstInfinite.term, x, ce, depth + 1);
        if (c === undefined || !isDefiniteValue(c, x)) return undefined;
        ratios.push(c);
      }
      const total = ce.function('Add', ratios).evaluate();
      const sign = constantSign(total);
      if (sign === 0) return undefined;
      return sign * firstInfinite.sign > 0
        ? ce.PositiveInfinity
        : ce.NegativeInfinity;
    }
    if (posInf > 0) return ce.PositiveInfinity;
    if (negInf > 0) return ce.NegativeInfinity;
    if (finite.length === 0) return ce.Zero;
    return ce.function('Add', finite).evaluate();
  }

  if (op === 'Divide') return limitRatioAtPosInf(o1(e), o2(e), x, ce, depth);

  if (op === 'Power') return limitPowerAtPosInf(o1(e), o2(e), x, ce, depth);

  // √u and ⁿ√u (canonical forms of u^{1/2}, u^{1/n}): monotone for a real
  // radicand, so they carry the argument's limit. A radicand → −∞ heads to an
  // imaginary infinity — deferred (undefined) rather than resolved.
  // These rules are correct only for a degree that is a constant known to be
  // positive. Any other degree (`Root(x, x) = x^{1/x}`, which tends to 1, or
  // a degree with an unknown sign) goes to the rule for `u^{1/n}`.
  if (op === 'Root' && !(!o2(e).has(x) && o2(e).isPositive === true))
    return limitPowerAtPosInf(
      o1(e),
      ce.function('Divide', [ce.One, o2(e)]),
      x,
      ce,
      depth
    );
  if (op === 'Sqrt' || op === 'Root') {
    const inner = limitAtPosInf(o1(e), x, ce, depth + 1);
    if (!inner) return undefined;
    if (inner.isInfinity === true)
      return inner.isPositive === true ? ce.PositiveInfinity : undefined;
    if (isDefiniteValue(inner)) {
      const rest = op === 'Root' ? [inner, o2(e)] : [inner];
      return ce.function(op, rest).evaluate();
    }
    return undefined;
  }

  if (op === 'Exp') {
    const inner = limitAtPosInf(o1(e), x, ce, depth + 1);
    return expOfLimit(inner, ce);
  }

  if (op === 'Ln') {
    const inner = limitAtPosInf(o1(e), x, ce, depth + 1);
    return lnOfLimit(inner, ce);
  }

  // `Log(u)` is the logarithm in base 10 and `Log(u, b)` the logarithm in
  // base `b`. Both are `ln u / ln b`: `log₁₀((2x + 1)/x)` tends to
  // `ln 2 / ln 10`, not to `ln 2`.
  // When `ln b` tends to a constant `L` whose sign is known (a constant base
  // other than 1, or a base such as `2 + 1/x`), the limit is the limit of
  // `ln u` divided by `L`, and an infinite limit of `ln u` changes its sign
  // when `L < 0`. In each other case (`ln b` tends to 0 or to infinity, or
  // `L` has no known sign, as for a symbol `a`), the quotient rule finds the
  // limit of `ln u / ln b`: for `log_{x/(x+1)}(x)`, the denominator tends to
  // 0 from below, and the limit is −∞.
  if (op === 'Log') {
    const lnU = ce.function('Ln', [o1(e)]);
    const lnB = ce.function('Ln', [oo(e).length > 1 ? o2(e) : ce.number(10)]);
    const lb = limitAtPosInf(lnB, x, ce, depth + 1);
    const sb = lb !== undefined && isDefiniteValue(lb) ? constantSign(lb) : 0;
    if (lb !== undefined && sb !== 0) {
      const lu = limitAtPosInf(lnU, x, ce, depth + 1);
      if (lu === undefined) return undefined;
      if (lu.isInfinity === true) {
        if (lu.isPositive === true)
          return sb > 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
        if (lu.isNegative === true)
          return sb > 0 ? ce.NegativeInfinity : ce.PositiveInfinity;
        return undefined;
      }
      if (isDefiniteValue(lu))
        return ce.function('Divide', [lu, lb]).evaluate();
      return undefined;
    }
    // The quotient rule compares the growth of its two parts, and it reads
    // a constant part as bounded. A constant `ln u` or `ln b` with no finite
    // value (the argument or the base is 0) is not bounded: `log_x(0)` is
    // `−∞` for each `x > 1`, and the quotient rule gave 0. With a constant
    // base of 0 the quotient is not defined. So an infinite constant `ln u`
    // gives a result only when `ln b` tends to a signed infinity, and each
    // other such case declines.
    if (!lnB.has(x) && (lb === undefined || !isDefiniteValue(lb)))
      return undefined;
    if (!lnU.has(x)) {
      const lu = lnU.evaluate();
      if (!isDefiniteValue(lu)) {
        const signOfInfinity = (v: Expression | undefined): number =>
          v?.isInfinity !== true
            ? 0
            : v.isPositive === true
              ? 1
              : v.isNegative === true
                ? -1
                : 0;
        const su = signOfInfinity(lu);
        const sbInf = signOfInfinity(lb);
        if (su === 0 || sbInf === 0) return undefined;
        return su * sbInf > 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
      }
    }
    return limitRatioAtPosInf(lnU, lnB, x, ce, depth + 1);
  }

  if (op === 'Multiply') return limitProductAtPosInf(oo(e), x, ce, depth);

  if (op === 'Arctan') {
    const inner = limitAtPosInf(o1(e), x, ce, depth + 1);
    if (inner?.isInfinity === true)
      return inner.isNegative === true ? ce.Pi.div(-2) : ce.Pi.div(2);
    if (inner && isDefiniteValue(inner))
      return ce.function('Arctan', [inner]).evaluate();
    return undefined;
  }

  if (op === 'Sin' || op === 'Cos' || op === 'Tan') {
    const inner = limitAtPosInf(o1(e), x, ce, depth + 1);
    if (inner && isDefiniteValue(inner))
      return ce.function(op, [inner]).evaluate();
    return undefined; // oscillatory
  }

  if (op === 'Tanh') {
    const inner = limitAtPosInf(o1(e), x, ce, depth + 1);
    if (inner?.isInfinity === true)
      return inner.isNegative === true ? ce.number(-1) : ce.One;
    if (inner && isDefiniteValue(inner))
      return ce.function('Tanh', [inner]).evaluate();
    return undefined;
  }

  // Gamma grows without bound at `+∞`. At `−∞` it has no limit (a pole at
  // each negative integer).
  if (op === 'Gamma' && oo(e).length === 1) {
    if (!isRealValuedAtProbe(o1(e), x, ce)) return undefined;
    const inner = limitAtPosInf(o1(e), x, ce, depth + 1);
    if (inner?.isInfinity === true && inner.isPositive === true)
      return ce.PositiveInfinity;
    return undefined;
  }

  // Erf saturates: Erf(+∞) = 1, Erf(−∞) = −1. Erfc = 1 − Erf: Erfc(+∞) = 0,
  // Erfc(−∞) = 2. (The argument's own limit decides which end applies.)
  if (op === 'Erf' || op === 'Erfc') {
    const inner = limitAtPosInf(o1(e), x, ce, depth + 1);
    if (!inner) return undefined;
    if (inner.isInfinity === true) {
      // Only a *signed* real infinity saturates. A directionless infinity
      // (e.g. ComplexInfinity) has neither `isPositive` nor `isNegative` set —
      // stay symbolic rather than defaulting to the +∞ branch (mirrors the
      // Sqrt/Root guard above).
      if (inner.isPositive === true) return op === 'Erf' ? ce.One : ce.Zero;
      if (inner.isNegative === true)
        return op === 'Erf' ? ce.number(-1) : ce.number(2);
      return undefined;
    }
    if (isDefiniteValue(inner)) return ce.function(op, [inner]).evaluate();
    return undefined;
  }

  return undefined;
}

function limitRatioAtPosInf(
  num: Expression,
  den: Expression,
  x: string,
  ce: ComputeEngine,
  depth: number
): Expression | undefined {
  checkDeadline(ce._deadlineFrame);
  // Bail on a numerator/denominator that suffers catastrophic cancellation or
  // overflow at the probe points (e.g. e^stuff − eˣ, whose huge terms cancel to
  // a far smaller value): neither the asymptotic nor the numeric pass can rank
  // it reliably, so defer to the numeric limit (which has its own guard).
  if (hasCancellation(num, x, ce) || hasCancellation(den, x, ce))
    return undefined;

  const n = forPositiveVariable(
    leadingOrder(num, x, ce, depth).simplify(),
    x,
    ce
  );
  const d = forPositiveVariable(
    leadingOrder(den, x, ce, depth).simplify(),
    x,
    ce
  );

  // A quotient in a part has no growth level: `√x/ln(x)` gives `+∞` from
  // the levels (a polynomial grows faster than a logarithm), and
  // `1/(ln(x)/√x)` gets the same result from this rewrite. The rewrite
  // `(a/b)/(c/d) = (a·d)/(b·c)` is exact where the four parts are defined
  // and `b`, `c` and `d` are not 0, which is where the quotient is defined.
  // The rewritten ratio replaces the original one: the rules below would
  // give it no other result, and a second try with the parts as they are
  // would double the recursion at each depth.
  if (
    depth < MAX_DEPTH &&
    (n.operator === 'Divide' || d.operator === 'Divide')
  ) {
    const [a, b] = n.operator === 'Divide' ? [o1(n), o2(n)] : [n, ce.One];
    const [c, dd] = d.operator === 'Divide' ? [o1(d), o2(d)] : [d, ce.One];
    return limitRatioAtPosInf(
      ce.function('Multiply', [a, dd]),
      ce.function('Multiply', [b, c]),
      x,
      ce,
      depth + 1
    );
  }

  // Compare growth *first*. (Simplifying the quotient first can re-expand it
  // back into the original product and loop — e.g. x/(1/ln(1+a/x)).)
  const cmp = compareGrowth(n, d, x, ce);
  if (cmp !== undefined) {
    if (cmp < 0) return ce.Zero; // numerator grows slower → 0
    if (cmp > 0) {
      // The sign of each term is read from numeric probes at three growing
      // points. When the probes give no sign (a symbolic coefficient, as in
      // `x/e^{q·x}`, or a value that underflows to 0, as `e^{x − x²}` does),
      // use the sign that the engine can prove (`e^g` is always positive).
      // If the sign is still not known (`a·eˣ/x` with `a` unknown, or
      // `√x − 50`, which is negative at 120 and positive at 10⁴), the sign
      // of the infinity is undecided: decline.
      const sn = stableSignAtInf(n, x, ce) || provenSignAtInf(n, x, ce);
      const sd = stableSignAtInf(d, x, ce) || provenSignAtInf(d, x, ce);
      if (sn === 0 || sd === 0) return undefined;
      return sn !== sd ? ce.NegativeInfinity : ce.PositiveInfinity;
    }
    // Same growth order → ratio of leading coefficients.
    const r = n.div(d).simplify();
    if (!r.has(x)) return r.evaluate();
    // A same-order result can come from a comparison that does not see a
    // very small power (`x^(1 + 10^-30)` and `x`). When the exact quotient
    // is `k·x^c` with constants `k` and `c`, the signs of `k` and `c` give
    // the limit.
    const [k, p] =
      r.operator === 'Multiply' && oo(r).length === 2 && !o1(r).has(x)
        ? [o1(r), o2(r)]
        : [ce.One, r];
    const base = o1(p);
    if (
      p.operator === 'Power' &&
      isSymbol(base) &&
      base.symbol === x &&
      !o2(p).has(x)
    ) {
      const c = o2(p);
      if (c.isNegative === true) return ce.Zero;
      if (c.isPositive === true) {
        if (k.isPositive === true) return ce.PositiveInfinity;
        if (k.isNegative === true) return ce.NegativeInfinity;
      }
    }
    // Same growth order but no ratio of leading coefficients (`ln(3x)` and
    // `ln(x^π)`: both are logarithmic, and neither is a monomial): L'Hôpital
    // below (CE-147). L'Hôpital applies only to an indeterminate form, so
    // both parts must be shown to tend to infinity (or both to 0). A part
    // that oscillates, as in `(2 + sin x)/(3 + sin x)`, has a leading order
    // of the same growth as the other part but no limit: decline.
    const lc = leadingCoefficientRatio(n, d, x, ce);
    if (lc !== undefined) return lc;
    const ln_ = limitAtPosInf(num, x, ce, depth + 1);
    const ld = limitAtPosInf(den, x, ce, depth + 1);
    const bothInfinite = ln_?.isInfinity === true && ld?.isInfinity === true;
    const bothZero = ln_?.is(0) === true && ld?.is(0) === true;
    if (!bothInfinite && !bothZero) return undefined;
  }

  // Growth comparison inconclusive: a genuine 0/0 or ∞/∞ that the asymptotic
  // pass couldn't rank → L'Hôpital (differentiate top and bottom, recurse).
  // L'Hôpital's rule holds when `|d| → ∞`, or when both parts tend to 0;
  // the same-order branch above has proved one of these. Otherwise it is
  // checked here: for `(2 + sin t)/(3 + sin t)`, which has no limit, the
  // quotient of the derivatives is `cos t/cos t = 1`.
  // The nested limit of a growth comparison (`logMagnitudeCompare()`) does
  // not use L'Hôpital's rule: each derivative is a larger expression whose
  // terms are compared again, and the cost grows with each step. The
  // comparison is then not known, and the caller declines.
  if (
    depth < MAX_DEPTH &&
    growthNesting === 0 &&
    // A staircase has derivative zero between jumps, even when the
    // staircase itself grows as fast as the denominator.
    ![n, d].some((part) => part.has(x) && part.has(JUMP_FNS)) &&
    (cmp !== undefined || lHopitalApplies(n, d, x, ce, depth))
  ) {
    const dn = differentiate(n, x);
    const dd = differentiate(d, x);
    if (dn && dd && !dd.is(0)) {
      const lh = limitRatioAtPosInf(dn, dd, x, ce, depth + 1);
      if (lh) return lh;
    }
  }
  return undefined;
}

/**
 * The sign of a constant `c` (an expression with no variable): `1`, `−1`,
 * or `0` when it is not known or `c` may be 0. The sign that the engine
 * proves comes first. Else a real numeric value with a magnitude above
 * `10⁻⁹` gives the sign: `1 − ln 3/ln 6` is `0.386…`. The numeric value of
 * a constant has an error near the working precision, so a value closer
 * to 0 is not read: such a constant may be exactly 0.
 */
function constantSign(c: Expression): number {
  if (c.isPositive === true) return 1;
  if (c.isNegative === true) return -1;
  if (c.isNaN === true || c.isFinite !== true) return 0;
  const v = c.N();
  if (!isNumber(v) || v.im !== 0) return 0;
  const re = v.re;
  if (!Number.isFinite(re) || Math.abs(re) <= 1e-9) return 0;
  return re > 0 ? 1 : -1;
}

/**
 * Whether L'Hôpital's rule applies to `n/d` as x → +∞: `|d| → ∞`, or both
 * `n` and `d` tend to 0. A limit is 0 only when it is exactly the number 0:
 * `.is(0)` accepts a value within the engine tolerance, and the limit of
 * `10^{-30} + e^{-100x}` is not 0.
 */
function lHopitalApplies(
  n: Expression,
  d: Expression,
  x: string,
  ce: ComputeEngine,
  depth: number
): boolean {
  if (tendsToInfinity(d, x, ce) === true) return true;
  const isExactZero = (l: Expression | undefined): boolean =>
    l !== undefined && isNumber(l) && l.isSame(0);
  if (!isExactZero(limitAtPosInf(d, x, ce, depth + 1))) return false;
  return isExactZero(limitAtPosInf(n, x, ce, depth + 1));
}

function limitPowerAtPosInf(
  base: Expression,
  expo: Expression,
  x: string,
  ce: ComputeEngine,
  depth: number
): Expression | undefined {
  const baseHasX = base.has(x);
  const expoHasX = expo.has(x);

  // Constant exponent: bⁿ.
  if (!expoHasX) {
    const b = limitAtPosInf(base, x, ce, depth + 1);
    if (!b) return undefined;
    if (b.isInfinity === true) {
      if (expo.isNegative === true) return ce.Zero;
      if (expo.isPositive !== true) return undefined;
      if (b.isPositive === true) return ce.PositiveInfinity;
      // A base that goes to `−∞`: an integer exponent gives a signed
      // infinity by its parity. Any other exponent gives a complex value
      // (`(−x)^{3/2} = −i·x^{3/2}`), which has no signed limit.
      // `isInteger` is read first: the exact `2 + 10^-30` has the double
      // value 2, but it is not an integer.
      if (
        b.isNegative === true &&
        isNumber(expo) &&
        expo.im === 0 &&
        expo.isInteger === true
      ) {
        const n = expo.re;
        if (Number.isSafeInteger(n))
          return n % 2 === 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
      }
      return undefined;
    }
    // A base that goes to 0 with an exponent that is not known to be
    // positive. `0^{expo}` evaluates to `ComplexInfinity` for a negative
    // exponent, which is not the limit of a real function: `(1/x)^{1/n}`
    // with `n < 0` is real and positive and goes to `+∞`. With a negative
    // exponent, a base that is proved positive for large `x` gives `+∞`. A
    // base that is proved negative gives a signed infinity by the parity of
    // an exact integer exponent (`(−1/x)^{−3} = −x³`), and a complex value
    // for any other exponent. The sign must be proved from the form of the
    // base: `(130 − x)/x²` is positive at `x = 120` but negative for
    // `x > 130`. Any other case (a sign that is not proved, or an exponent
    // with an unknown sign) is declined. The test for 0 is exact: `is(0)`
    // accepts a value within the engine tolerance, and the limit of
    // `10^{-30} + 1/x` is not 0.
    if (isNumber(b) && b.isSame(0) && expo.isPositive !== true) {
      if (expo.isNegative !== true) return undefined;
      const s = eventualSignAtInf(base, x, ce);
      if (s === 1) return ce.PositiveInfinity;
      const k = asExactSmallInteger(expo);
      if (s === -1 && k !== null)
        return k % 2 === 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
      return undefined;
    }
    if (isDefiniteValue(b)) return ce.function('Power', [b, expo]).evaluate();
    return undefined;
  }

  // Constant base: cˣ.
  if (!baseHasX) {
    if (base.isGreater?.(ce.One) === true) {
      // > 1: cˣ → ±∞ depending on the exponent's limit
      const el = limitAtPosInf(expo, x, ce, depth + 1);
      if (el?.isInfinity === true)
        return el.isNegative === true ? ce.Zero : ce.PositiveInfinity;
    }
  }

  // General fᵍ → exp(g · ln f), provided the base is proved positive for
  // large `x` (see `eventuallyPositive()`), or is real with a positive finite
  // limit, which makes it positive for large `x`. The form of `arctan x` or
  // `2 + tanh x` proves no sign, but its limit does.
  const hasPositiveLimit = (): boolean => {
    if (!isRealWherever(base, x)) return false;
    const b = limitAtPosInf(base, x, ce, depth + 1);
    return b !== undefined && isDefiniteValue(b) && constantSign(b) > 0;
  };
  if (
    base.isNonNegative === true ||
    base.isPositive === true ||
    eventuallyPositive(base, x, ce) ||
    hasPositiveLimit()
  ) {
    const g = expo.mul(ce.function('Ln', [base]));
    const inner = limitAtPosInf(g, x, ce, depth + 1);
    const r = expOfLimit(inner, ce);
    if (r) return r;
  }
  return undefined;
}

function limitProductAtPosInf(
  factors: ReadonlyArray<Expression>,
  x: string,
  ce: ComputeEngine,
  depth: number
): Expression | undefined {
  // Move every decaying factor (→ 0) into a denominator as its reciprocal, then
  // evaluate the resulting quotient — this resolves the 0·∞ race directly
  // (x·e^{−x} → x/eˣ → 0) via the growth comparison in `limitRatioAtPosInf`.
  const numer: Expression[] = [];
  const denom: Expression[] = [];
  for (const f of factors) {
    const l = limitAtPosInf(f, x, ce, depth + 1);
    if (l && l.is(0)) denom.push(ce.function('Power', [f, ce.number(-1)]));
    else numer.push(f);
  }
  if (denom.length > 0) {
    const num =
      numer.length === 0
        ? ce.One
        : numer.length === 1
          ? numer[0]
          : ce.function('Multiply', numer);
    const den = denom.length === 1 ? denom[0] : ce.function('Multiply', denom);
    return limitRatioAtPosInf(num, den, x, ce, depth + 1);
  }

  // No decaying factors: a straightforward product of the factor limits.
  let result: Expression = ce.One;
  let infinities = 0;
  let infinitySign = 1;
  for (const f of factors) {
    const l = limitAtPosInf(f, x, ce, depth + 1);
    if (!l) return undefined;
    if (l.isInfinity === true) {
      infinities++;
      if (l.isNegative === true) infinitySign = -infinitySign;
    } else if (isDefiniteValue(l)) {
      result = result.mul(l);
    } else return undefined;
  }
  if (infinities > 0) {
    // The finite part must have a decided, non-zero sign: an unknown factor
    // can turn the infinity, and `0·∞` has no value.
    if (result.isNegative !== true && result.isPositive !== true)
      return undefined;
    const s = (result.isNegative === true ? -1 : 1) * infinitySign;
    return s < 0 ? ce.NegativeInfinity : ce.PositiveInfinity;
  }
  return result.evaluate();
}

// ──────────────────────────────────────────────────────────────────────────
// Complex-valued expressions at an infinite point
// ──────────────────────────────────────────────────────────────────────────

/**
 * True when `e` contains a number literal with a non-zero imaginary part, or
 * the constant `ImaginaryUnit`. Such an expression can take complex values for
 * a real argument, so the sign-based strategies do not apply to it.
 */
export function hasNonRealConstant(e: Expression): boolean {
  if (isNumber(e)) return e.im !== 0;
  if (isLibraryConstant(e, 'ImaginaryUnit')) return true;
  return oo(e).some((op) => hasNonRealConstant(op));
}

/**
 * True when `e` has a real numeric value at two large values of `x`. The
 * rules for `Gamma` need a real operand, and an expression with no non-real
 * constant can still take complex values: `(−x)^{3/2}` is `−i·x^{3/2}`. A
 * complex or missing value at a probe reads as `NaN` (see `numericAt`).
 */
function isRealValuedAtProbe(
  e: Expression,
  x: string,
  ce: ComputeEngine
): boolean {
  return [60, 120].every((xv) => !Number.isNaN(numericAt(e, x, xv, ce)));
}

/**
 * Limit as `x → +∞` of an expression that contains a non-real constant.
 *
 * The limit variable is real. The limit exists when the real part and the
 * imaginary part both have a finite limit, and it is then `re + i·im`. A
 * limit that is not finite is declined (`undefined`): the engine has no
 * directed complex infinity, and a limit never answers `ComplexInfinity`.
 */
function complexLimitAtPosInf(
  e: Expression,
  x: string,
  ce: ComputeEngine,
  depth: number
): Expression | undefined {
  if (depth > MAX_DEPTH) return undefined;
  checkDeadline(ce._deadlineFrame);
  if (!e.has(x)) return e.evaluate();

  const finite = (l: Expression | undefined): l is Expression =>
    l !== undefined && isDefiniteValue(l, x) && l.isFinite !== false;

  // The limit of a part that has no non-real constant, by the real
  // strategies. The numeric stability test of `limitDispatch` applies to
  // each part: a part whose terms cancel catastrophically at the probes is
  // declined, because the leading-order rewrite gives a wrong finite value
  // for it. A rational function with a parameter is decided exactly.
  const realLimit = (part: Expression): Expression | undefined =>
    numericallyUnstable(part, x, ce, 0)
      ? parametricRationalLimitAtPosInf(part, x, ce)
      : limitAtPosInf(part.simplify(), x, ce, depth + 1);

  if (!hasNonRealConstant(e)) {
    const l = realLimit(e);
    return finite(l) ? l : undefined;
  }

  // `Gamma(σ + i·y)` goes to 0 when `y → ±∞` with `σ` fixed: its modulus is
  // asymptotic to `√(2π)·|y|^(σ − 1/2)·e^(−π|y|/2)` (DLMF 5.11.9).
  if (e.operator === 'Gamma' && oo(e).length === 1) {
    const parts = realAndImaginaryParts(o1(e), x, ce, 0);
    if (parts && !parts[0].has(x) && isRealValuedAtProbe(parts[1], x, ce)) {
      const im = realLimit(parts[1]);
      if (im?.isInfinity === true) return ce.Zero;
    }
    return undefined;
  }

  // These heads are continuous: they carry a finite limit of their operand.
  if (
    (e.operator === 'Abs' ||
      e.operator === 'Negate' ||
      e.operator === 'Real' ||
      e.operator === 'Imaginary' ||
      e.operator === 'Conjugate') &&
    oo(e).length === 1
  ) {
    const inner = complexLimitAtPosInf(o1(e), x, ce, depth + 1);
    return finite(inner)
      ? ce.function(e.operator, [inner]).evaluate()
      : undefined;
  }

  // A sum or a product of terms that each have a finite limit.
  if (e.operator === 'Add' || e.operator === 'Multiply') {
    const limits = oo(e).map((t) => complexLimitAtPosInf(t, x, ce, depth + 1));
    if (limits.every(finite)) return ce.function(e.operator, limits).evaluate();
  }

  if (e.operator === 'Multiply' || e.operator === 'Divide') {
    const l = gammaDominatedLimit(e, x, ce, realLimit);
    if (l) return l;
  }

  const parts = realAndImaginaryParts(e, x, ce, 0);
  if (!parts) return undefined;
  const re = realLimit(parts[0]);
  if (!finite(re)) return undefined;
  const im = realLimit(parts[1]);
  if (!finite(im)) return undefined;
  return ce
    .function('Add', [re, ce.function('Multiply', [ce.I, im])])
    .evaluate();
}

/**
 * `0` when `e` is a product `Γ(σ + i·y)·R` (or a quotient with such a
 * numerator) whose modulus goes to 0 as `x → +∞`, otherwise `undefined`.
 *
 * For a constant real `σ` and a real `y → ±∞`, `|Γ(σ + i·y)|` is asymptotic
 * to `√(2π)·|y|^(σ − 1/2)·e^(−π|y|/2)` (DLMF 5.11.9), so it is less than
 * twice that bound for large `x`. When the real part and the imaginary part
 * of `R`, each multiplied by `|y|^(σ − 1/2)·e^(−π|y|/2)`, go to 0 by the
 * real strategies, the modulus of `e` goes to 0, and so does `e`. A factor
 * `R` that grows faster than the bound decays, or that cannot be separated
 * into its parts, gives `undefined`.
 */
function gammaDominatedLimit(
  e: Expression,
  x: string,
  ce: ComputeEngine,
  realLimit: (part: Expression) => Expression | undefined
): Expression | undefined {
  // A factor `−f` has the modulus of `f`.
  const unsigned = (f: Expression): Expression =>
    f.operator === 'Negate' ? unsigned(o1(f)) : f;
  let factors: Expression[];
  if (e.operator === 'Multiply') factors = oo(e).map(unsigned);
  else {
    const num = unsigned(o1(e));
    factors = num.operator === 'Multiply' ? oo(num).map(unsigned) : [num];
    factors.push(ce.function('Divide', [ce.One, o2(e)]));
  }
  const k = factors.findIndex(
    (f) =>
      f.operator === 'Gamma' &&
      isLibraryOperator(f) &&
      oo(f).length === 1 &&
      f.has(x)
  );
  if (k < 0) return undefined;
  const gamma = factors[k];
  const rest = factors.filter((_, i) => i !== k);
  const r =
    rest.length === 0
      ? ce.One
      : rest.length === 1
        ? rest[0]
        : ce.function('Multiply', rest);

  const arg = realAndImaginaryParts(o1(gamma), x, ce, 0);
  if (!arg) return undefined;
  const [sigma, y] = arg;
  if (sigma.has(x)) return undefined;
  const sn = sigma.N();
  if (!isNumber(sn) || sn.im !== 0 || !Number.isFinite(sn.re)) return undefined;
  if (!isRealValuedAtProbe(y, x, ce)) return undefined;
  const yLimit = realLimit(y);
  if (yLimit?.isInfinity !== true) return undefined;
  const absY =
    yLimit.isPositive === true
      ? y
      : yLimit.isNegative === true
        ? ce.function('Negate', [y])
        : undefined;
  if (!absY) return undefined;
  const bound = ce.function('Multiply', [
    ce.function('Power', [
      absY,
      ce.function('Subtract', [sigma, ce.number([1, 2])]),
    ]),
    ce.function('Exp', [
      ce.function('Multiply', [
        ce.function('Divide', [ce.Pi, ce.number(-2)]),
        absY,
      ]),
    ]),
  ]);

  const rParts = realAndImaginaryParts(r, x, ce, 0);
  if (!rParts) return undefined;
  for (const part of rParts) {
    if (part.isSame(0)) continue;
    if (part.has(x) && !isRealValuedAtProbe(part, x, ce)) return undefined;
    const l = realLimit(ce.function('Multiply', [part, bound]));
    if (l === undefined || !l.isSame(0)) return undefined;
  }
  return ce.Zero;
}

/**
 * The real part and the imaginary part of `e`, as two expressions with no
 * non-real constant, for a real limit variable `x`. A subexpression with no
 * non-real constant is taken as real-valued, which is the assumption of all
 * the strategies at infinity. `undefined` when `e` has an operator that this
 * function cannot separate (only sums, products, quotients, integer powers
 * and the exponential are separated).
 */
function realAndImaginaryParts(
  e: Expression,
  x: string,
  ce: ComputeEngine,
  depth: number
): [re: Expression, im: Expression] | undefined {
  if (depth > MAX_DEPTH) return undefined;
  if (!hasNonRealConstant(e)) return [e, ce.Zero];
  if (!e.has(x)) {
    const re = ce.function('Real', [e]).evaluate();
    const im = ce.function('Imaginary', [e]).evaluate();
    if (hasNonRealConstant(re) || hasNonRealConstant(im)) return undefined;
    return [re, im];
  }

  type Parts = [Expression, Expression];
  const fn = (name: string, ops: Expression[]): Expression =>
    ce.function(name, ops);
  // A product with the literal `0` is written `0`: the canonical form keeps
  // `0·x` (the value of `x` could be infinite), and the part would then
  // depend on the limit variable when it does not.
  const times = (a: Expression, b: Expression): Expression =>
    a.isSame(0) || b.isSame(0) ? ce.Zero : fn('Multiply', [a, b]);
  const mul = ([a, b]: Parts, [c, d]: Parts): Parts => [
    fn('Subtract', [times(a, c), times(b, d)]),
    fn('Add', [times(a, d), times(b, c)]),
  ];
  const div = ([a, b]: Parts, [c, d]: Parts): Parts => {
    // (a + ib)/(c + id) = ((ac + bd) + i(bc − ad)) / (c² + d²)
    const den = fn('Add', [times(c, c), times(d, d)]);
    return [
      fn('Divide', [fn('Add', [times(a, c), times(b, d)]), den]),
      fn('Divide', [fn('Subtract', [times(b, c), times(a, d)]), den]),
    ];
  };
  const partsOf = (op: Expression): Parts | undefined =>
    realAndImaginaryParts(op, x, ce, depth + 1);

  const op = e.operator;
  if (op === 'Negate') {
    const p = partsOf(o1(e));
    return p && [fn('Negate', [p[0]]), fn('Negate', [p[1]])];
  }
  if (op === 'Add' || op === 'Multiply') {
    const all: Parts[] = [];
    for (const t of oo(e)) {
      const p = partsOf(t);
      if (!p) return undefined;
      all.push(p);
    }
    if (op === 'Add')
      return [
        fn(
          'Add',
          all.map((p) => p[0])
        ),
        fn(
          'Add',
          all.map((p) => p[1])
        ),
      ];
    return all.reduce(mul);
  }
  if (op === 'Divide') {
    const n = partsOf(o1(e));
    const d = partsOf(o2(e));
    return n && d && div(n, d);
  }
  if (
    op === 'Exp' ||
    (op === 'Power' && isLibraryConstant(o1(e), 'ExponentialE'))
  ) {
    // e^(a + ib) = e^a·cos b + i·e^a·sin b
    const p = partsOf(op === 'Exp' ? o1(e) : o2(e));
    if (!p) return undefined;
    const modulus = fn('Exp', [p[0]]);
    return [
      times(modulus, fn('Cos', [p[1]])),
      times(modulus, fn('Sin', [p[1]])),
    ];
  }
  if (op === 'Power') {
    const n = o2(e);
    if (!isNumber(n) || !Number.isInteger(n.re) || n.im !== 0) return undefined;
    const k = Math.abs(n.re);
    if (k === 0 || k > 8) return undefined;
    const base = partsOf(o1(e));
    if (!base) return undefined;
    let result = base;
    for (let i = 1; i < k; i++) result = mul(result, base);
    return n.re < 0 ? div([ce.One, ce.Zero], result) : result;
  }
  return undefined;
}

// ──────────────────────────────────────────────────────────────────────────
// Leading-order rewrite + growth ordering (Gruntz-lite)
// ──────────────────────────────────────────────────────────────────────────

/** Replace every sum in `e` with its asymptotically-dominant term(s). */
function leadingOrder(
  e: Expression,
  x: string,
  ce: ComputeEngine,
  depth: number
): Expression {
  if (depth > MAX_DEPTH || !e.has(x)) return e;
  checkDeadline(ce._deadlineFrame);
  const op = e.operator;

  if (op === 'Add') {
    const operands = oo(e);
    const terms = operands.map((t) => leadingOrder(t, x, ce, depth + 1));
    // No term changed, and a term is dropped only when a dominant term is
    // unbounded: the growth comparison below can then only return `e`.
    // Skipping it saves a nested limit per sum.
    if (
      terms.every((t, i) => t.isSame(operands[i])) &&
      !terms.some((t) => tendsToInfinity(t, x, ce) === true)
    )
      return e;
    const dom = dominantTerms(terms, x, ce);
    // Each rewritten term is the original term times `1 + o(1)`. A sum of
    // such terms keeps the leading order of the original sum only when the
    // dominant terms do not cancel. `√(x + x^{0.9}) − √x` tends to `+∞`,
    // but its rewritten terms are `√x − √x = 0`. When the sum of the
    // dominant terms is not proved to have their order, the terms may
    // cancel, and a dominated term may then decide the limit: the sum keeps
    // its original terms. A rewrite that changes each term by an amount that
    // tends to 0 is not enough either: `ln(x − 1) − ln x` and `ln x − ln x`
    // both tend to 0, but under a product `x·(ln(x − 1) − ln x)` tends to
    // −1, and `x·0` to 0. A difference of logarithms is combined before
    // this rewrite (`combineCancellingPairs()`).
    if (dom.length > 1) {
      // `simplify()` writes `√(x²)` as `|x|`, which would leave `x + |x|` for
      // the growth comparison to rank; for `x → +∞`, `|x|` is `x`.
      const s = forPositiveVariable(ce.function('Add', dom).simplify(), x, ce);
      // Each dominant term is compared, not only the first: when
      // `dominantTerms()` cannot order the terms, it returns all of them,
      // and they need not have the same order.
      if (!s.has(x) || dom.some((t) => compareGrowth(s, t, x, ce) !== 0))
        return e;
    }
    // Only drop dominated terms when the dominant one is *unbounded*. If the sum
    // tends to a finite constant (1 + 1/x → 1), the vanishing terms are
    // essential to any function applied to it — ln(1+1/x) ~ 1/x, not ln(1) = 0.
    if (
      dom.length < terms.length &&
      dom.some((t) => tendsToInfinity(t, x, ce) === true)
    )
      return dom.length === 1 ? dom[0] : ce.function('Add', dom);
    return terms.length === 1 ? terms[0] : ce.function('Add', terms);
  }

  // Rewrite INSIDE an argument only under a head that is insensitive to a
  // dominated additive term there: for these heads `f(x + o(x))` has the same
  // leading order as `f(x)` (`ln(x+1) ~ ln x`, `(x+1)² ~ x²`, `√(x+1) ~ √x`).
  // Every other head keeps its argument intact. Under an exponential-class
  // head the dropped term changes the VALUE, not just a lower order:
  // `Fibonacci(n+1)/Fibonacci(n)` → φ, `Γ(x+1)/(x·Γ(x))` → 1, `(1+1/x)^x`
  // → e; rewriting `n+1` to `n` inside those made each ratio collapse to 1
  // (or `x^x/x^x`) — a wrong finite answer. An unknown function `f(n+1)` is
  // in the same class: nothing is known about how fast it varies.
  if (op === 'Power') {
    const expo = o2(e);
    if (expo.has(x)) return e;
    return ce.function('Power', [leadingOrder(o1(e), x, ce, depth + 1), expo]);
  }
  if (LEADING_ORDER_TRANSPARENT_HEADS.has(op) && oo(e) && oo(e).length > 0) {
    const newOps = oo(e).map((o) => leadingOrder(o, x, ce, depth + 1));
    // `ln u = ln u' + ln(u/u')`, where `u'` is the rewritten argument and
    // `u/u' → 1`. So `ln u'` has the leading order of `ln u` only when
    // `ln u'` grows without bound, that is when `u'` tends to `∞` or to 0.
    // When `u'` tends to a constant, the rewrite loses the value:
    // `(x − 1)/(x + 1)` becomes `x/x = 1`, and `x·ln((x − 1)/(x + 1))`,
    // which tends to −2, became `x·ln 1 = 0`. The argument is then kept.
    // A logarithm with a base keeps its operands: the base can depend on
    // `x`, and its leading order can tend to 1 (`(x + 1)/x` becomes 1).
    if (op === 'Log' && oo(e).length > 1) return e;
    if ((op === 'Ln' || op === 'Log') && !newOps[0].isSame(o1(e))) {
      const c = compareGrowth(newOps[0], ce.One, x, ce);
      if (c !== 1 && c !== -1) return e;
    }
    return ce.function(op, newOps);
  }
  return e;
}

/** Heads whose argument may be replaced by its leading order — see
 * `leadingOrder`. `Add` and `Power` are handled inline there. */
const LEADING_ORDER_TRANSPARENT_HEADS = new Set([
  'Multiply',
  'Divide',
  'Negate',
  'Ln',
  'Log',
  'Sqrt',
  'Root',
  'Abs',
]);

/** From a list of terms, return those of maximal growth as x → +∞ (ties kept). */
function dominantTerms(
  terms: ReadonlyArray<Expression>,
  x: string,
  ce: ComputeEngine
): Expression[] {
  if (terms.length <= 1) return [...terms];
  let best = [terms[0]];
  for (let i = 1; i < terms.length; i++) {
    const c = compareGrowth(terms[i], best[0], x, ce);
    if (c === undefined) return [...terms]; // can't order → keep everything (safe)
    if (c > 0) best = [terms[i]];
    else if (c === 0) best.push(terms[i]);
  }
  return best;
}

/**
 * Compare the magnitudes of `a` and `b` as x → +∞.
 * Returns 1 when `|a/b| → +∞`, −1 when `|a/b| → 0`, 0 when `|a/b|` tends to
 * a finite value that is not 0, and `undefined` when this is not proved.
 *
 * First a coarse symbolic growth level (bounded < log < poly < exp < …)
 * settles a comparison between two classes. When the levels are equal or not
 * known, the limit of `ln|a| − ln|b|` decides (`logMagnitudeCompare()`).
 * Numeric samples never decide: the samples at `x = 8, 30, 120` ranked
 * `x⁵` above `e^{√x}` (the crossover is near `x ≈ 2·10⁴`), and the limit of
 * `e^{√x}/x⁵` was 0, not `+∞`.
 */
function compareGrowth(
  a: Expression,
  b: Expression,
  x: string,
  ce: ComputeEngine
): number | undefined {
  const la = growthLevel(a, x, ce, 0);
  const lb = growthLevel(b, x, ce, 0);
  if (la !== undefined && lb !== undefined && la !== lb)
    return la < lb ? -1 : 1;
  return logMagnitudeCompare(a, b, x, ce);
}

/**
 * The number of `logMagnitudeCompare()` calls that are active. Each call
 * computes a limit, and that limit can compare the growth of its own terms,
 * so the calls nest. The count limits the nesting, and thus the cost: past
 * `MAX_GROWTH_NESTING`, the comparison is not known.
 */
let growthNesting = 0;
const MAX_GROWTH_NESTING = 4;

/**
 * The depth at which the limit of a log difference starts. It leaves
 * `MAX_DEPTH − GROWTH_LIMIT_DEPTH` levels of recursion to each nested
 * limit, so that a comparison stays cheap; a deeper limit is not known, and
 * the comparison declines.
 */
const GROWTH_LIMIT_DEPTH = 7;

/**
 * The results of `logMagnitudeCompare()` during one `symbolicLimit()` call,
 * keyed by the variable and the MathJSON of the two terms. The same pair is
 * compared many times: by each sum of the leading-order rewrite, by
 * `tendsToInfinity()` and by each nested limit. The assumptions and
 * definitions do not change during the call, so a result stays valid until
 * the call returns. A nested `symbolicLimit()` call has a cache of its own.
 */
let growthCache: Map<string, number | undefined> | undefined;

/**
 * The comparisons that gave no result, keyed as `growthCache`, with the
 * `growthNesting` at which they failed. A comparison that failed with this
 * much recursion room fails again with the same or less room, so it is not
 * computed again; a shallower caller still tries it.
 */
let growthFailures: Map<string, number> | undefined;

/**
 * The log differences `ln|a| − ln|b|` that `logMagnitudeCompareUncached()`
 * built during one `symbolicLimit()` call, with the keys of `growthCache`.
 * A comparison that gives no result in a nested limit is kept in
 * `growthFailures`, not `growthCache`, so the same pair is not compared again
 * with the same nesting. The difference is then the same expression object,
 * and the compiled probes of the difference and of its terms are read from the
 * probe cache, which is keyed by the object (`compiledProbe()`). A new
 * difference for each comparison
 * compiled the same probes again (51 compilations for the limit of
 * `ln(ln x)/ln x`).
 */
let growthDiffs: Map<string, Expression> | undefined;

/**
 * The number of comparisons from the logarithms (`logMagnitudeCompare()`)
 * that the outermost `symbolicLimit()` call can still compute. Each one
 * computes a nested limit, whose sums compare their own terms. Without a
 * budget, a form whose comparisons all decline (`6^x/(3^x·2^x)`, where the
 * exponent `x·(ln 6 − ln 2 − ln 3)` is not proved to be 0) took minutes, as
 * the engine sets no time limit by default. When the budget is spent, a
 * comparison is not known, and the limit declines.
 */
let growthBudget: { left: number } | undefined;
const MAX_GROWTH_COMPARISONS = 48;

/**
 * Compare the magnitudes of `a` and `b` as x → +∞ from the limit `L` of
 * `ln|a| − ln|b|`: `L = +∞` gives 1, `L = −∞` gives −1, and a finite `L`
 * gives 0 (then `|a/b|` tends to `e^L`). Any other result, or no limit,
 * gives `undefined`.
 *
 * The logarithm lowers the growth level by one, so the terms of the
 * difference are often in different levels: for `e^{√x}` and `x⁵` the
 * difference is `√x − 5·ln x`, and `√x` (a power) dominates `ln x`. The
 * logarithms are expanded from the form of each part (`logAbs()`), so a
 * degree such as `(((ln x)^{11/10})^{11/10})^{100/121}` is the exact
 * rational product of its exponents.
 */
function logMagnitudeCompare(
  a: Expression,
  b: Expression,
  x: string,
  ce: ComputeEngine
): number | undefined {
  if (growthNesting >= MAX_GROWTH_NESTING) return undefined;
  const key =
    growthCache === undefined
      ? undefined
      : `${x}\u0000${JSON.stringify(a.json)}\u0000${JSON.stringify(b.json)}`;
  if (key !== undefined && growthCache!.has(key)) return growthCache!.get(key);
  if (
    key !== undefined &&
    (growthFailures!.get(key) ?? Infinity) <= growthNesting
  ) {
    // A remembered failure still costs a comparison, to limit how much further
    // the search runs than it did without the memory.
    if (growthBudget !== undefined && growthBudget.left > 0)
      growthBudget.left -= 1;
    return undefined;
  }
  if (growthBudget !== undefined) {
    if (growthBudget.left <= 0) return undefined;
    growthBudget.left -= 1;
  }
  const result = logMagnitudeCompareUncached(a, b, x, ce, key);
  if (key !== undefined && result === undefined)
    growthFailures!.set(key, growthNesting);
  // A result found past the nesting limit, or after the budget ran out, can
  // be `undefined` only because of that limit; it is not kept, so that a
  // call with less nesting tries again.
  if (
    key !== undefined &&
    (result !== undefined ||
      (growthNesting === 0 && (growthBudget?.left ?? 1) > 0))
  )
    growthCache!.set(key, result);
  return result;
}

function logMagnitudeCompareUncached(
  a: Expression,
  b: Expression,
  x: string,
  ce: ComputeEngine,
  key: string | undefined
): number | undefined {
  const bySeries = seriesGrowthCompare(a, b, x, ce);
  if (bySeries !== undefined) return bySeries;
  const cachedDiff = key === undefined ? undefined : growthDiffs?.get(key);
  // The logarithms are built before the nesting count goes up; the
  // difference is simplified after it, inside the `try` block.
  let terms: [Expression, Expression] | undefined;
  if (cachedDiff === undefined) {
    const la = logAbs(a, x, ce);
    if (la === undefined) return undefined;
    const lb = logAbs(b, x, ce);
    if (lb === undefined) return undefined;
    terms = [la, lb];
  }
  growthNesting += 1;
  try {
    // Simplify first, so that equal logarithms cancel before the
    // leading-order rewrite compares the terms of the difference.
    let diff = cachedDiff;
    if (diff === undefined) {
      if (terms === undefined) return undefined;
      const [la, lb] = terms;
      diff = ce.function('Add', [la, lb.neg()]).simplify();
      if (key !== undefined) growthDiffs?.set(key, diff);
    }
    if (!diff.has(x)) {
      const v = diff.evaluate();
      return isDefiniteValue(v) && v.isFinite === true ? 0 : undefined;
    }
    const l = limitAtPosInfPrepared(diff, x, ce, GROWTH_LIMIT_DEPTH);
    if (l === undefined) return undefined;
    if (l.isInfinity === true) {
      if (l.isPositive === true) return 1;
      if (l.isNegative === true) return -1;
      return undefined;
    }
    return isDefiniteValue(l, x) && l.isFinite === true ? 0 : undefined;
  } finally {
    growthNesting -= 1;
  }
}

/**
 * Compare the magnitudes of `a` and `b` as x → +∞ from the Laurent series
 * of `a/b` with `x = 1/u` at `u = 0`: a series that starts at a negative
 * power of `u` gives 1, one that starts at a positive power gives −1, and
 * one that starts at the power 0 gives 0. `undefined` when there is no
 * such series (an essential singularity such as `e^{1/u}`, a branch
 * point).
 *
 * The series is exact, and it is cheaper than the limit of a log
 * difference for a factor that tends to a constant: the log difference of
 * `x·ln(1 + 1/x)` and 1 holds `ln(ln(1 + 1/x))`.
 *
 * A quotient that simplifies to a constant that is not 0 gives 0 at once,
 * with no nested limit: `e^{x+1}/eˣ` simplifies to `e`.
 */
function seriesGrowthCompare(
  a: Expression,
  b: Expression,
  x: string,
  ce: ComputeEngine
): number | undefined {
  const ratio = a.div(b).simplify();
  if (!ratio.has(x)) return constantSign(ratio) !== 0 ? 0 : undefined;
  const t = leadingTermAtInfinity(ratio, x, ce);
  if (t === undefined) return undefined;
  if (t.p !== 0) return t.p < 0 ? 1 : -1;
  return t.c.isFinite === true && t.c.is(0) === false ? 0 : undefined;
}

/**
 * The leading term `c·x^(−p)` of `e` as x → +∞, from its series with `x = 1/u`
 * at `u = 0`, or `undefined` when there is no such series.
 */
function leadingTermAtInfinity(
  e: Expression,
  x: string,
  ce: ComputeEngine
): { p: number; c: Expression } | undefined {
  // The series reads a function with jumps at its value at `u = 0`. The jumps
  // that remain here are those that `withoutJumpsAtPosInf()` cannot read.
  if (holdsJump(e, x)) return undefined;
  const u = ['u', 'w', 's', 't', 'q', 'tau', 'xi', 'eta'].find(
    (name) => name !== x && !e.has(name)
  );
  if (u === undefined) return undefined;
  ce.pushScope();
  try {
    ce.declare(u, 'real');
    const f = reflectArctanAtInfinity(e, x, ce).subs({
      [x]: ce.function('Divide', [ce.One, ce.symbol(u)]),
    });
    const t = leadingTermAbove(f, u, ce.Zero, ce);
    if (t === undefined) return undefined;
    const c = t.c.evaluate();
    if (!c.isValid || c.isNaN === true || c.has(u) || c.has(x))
      return undefined;
    return { p: t.p, c };
  } finally {
    ce.popScope();
  }
}

/**
 * An expression whose difference with `ln|e|` tends to 0 as x → +∞ (it is
 * equal to `ln|e|` for large real `x` in every case below), or `undefined`
 * when `e` is a constant that may be 0.
 *
 * - `ln|c·d| = ln|c| + ln|d|` and `ln|c/d| = ln|c| − ln|d|`.
 * - `ln|b^k| = k·ln|b|` for a real constant `k`, and `ln|√b| = ln|b|/2`.
 * - `ln|e^g| = g` and `ln|c^g| = g·ln c` for a constant `c > 0`, when `g`
 *   is real. A non-real constant in `g` gives `undefined`.
 * - `ln|b^g| = g·ln b` when `b` is proved positive for large `x`.
 * - `ln|x| = ln x`, because `x > 0`.
 * - For any other form, `ln|e|` as it is.
 */
function logAbs(
  e: Expression,
  x: string,
  ce: ComputeEngine
): Expression | undefined {
  checkDeadline(ce._deadlineFrame);
  if (!e.has(x)) {
    if (e.is(0) === true || e.isFinite === false) return undefined;
    return ce.function('Ln', [ce.function('Abs', [e])]);
  }
  if (isSymbol(e) && e.symbol === x) return ce.function('Ln', [e]);
  const op = e.operator;
  if (op === 'Negate' || op === 'Abs') return logAbs(o1(e), x, ce);
  if (op === 'Multiply') {
    const parts: Expression[] = [];
    for (const f of oo(e)) {
      const l = logAbs(f, x, ce);
      if (l === undefined) return undefined;
      parts.push(l);
    }
    return ce.function('Add', parts);
  }
  if (op === 'Divide') {
    const n = logAbs(o1(e), x, ce);
    const d = n === undefined ? undefined : logAbs(o2(e), x, ce);
    if (n === undefined || d === undefined) return undefined;
    return ce.function('Add', [n, d.neg()]);
  }
  if (op === 'Sqrt') {
    const l = logAbs(o1(e), x, ce);
    return l === undefined ? undefined : l.div(2);
  }
  if (op === 'Root') {
    const k = o2(e);
    if (
      !k.has(x) &&
      k.type.matches('finite_real') &&
      (k.isPositive === true || k.isNegative === true)
    ) {
      const l = logAbs(o1(e), x, ce);
      return l === undefined ? undefined : l.div(k);
    }
  }
  if (op === 'Exp') {
    const g = o1(e);
    return hasNonRealConstant(g) ? undefined : g;
  }
  if (op === 'Power') {
    const b = o1(e);
    const k = o2(e);
    if (!k.has(x) && k.type.matches('finite_real')) {
      const l = logAbs(b, x, ce);
      return l === undefined ? undefined : l.mul(k);
    }
    if (!hasNonRealConstant(k)) {
      if (!b.has(x) && b.isPositive === true)
        return k.mul(ce.function('Ln', [b]));
      if (eventuallyPositive(b, x, ce)) {
        const l = logAbs(b, x, ce);
        return l === undefined ? undefined : ce.function('Multiply', [k, l]);
      }
    }
  }
  // When the sign of `e` is proved, `ln e` or `ln(−e)` has no `Abs`, whose
  // derivative (a `Sign` factor) makes each L'Hôpital step of the nested
  // limit larger.
  const sign = eventualSignAtInf(e, x, ce);
  if (sign > 0) return ce.function('Ln', [e]);
  if (sign < 0) return ce.function('Ln', [e.neg()]);
  return ce.function('Ln', [ce.function('Abs', [e])]);
}

/**
 * Coarse order-of-growth level of `e` as x → +∞:
 * 0 bounded/decaying · 1 logarithmic · 2 polynomial · 3 exponential ·
 * 4+ iterated exponential. `undefined` when the form can't be classified
 * (the caller then compares from the logarithms, `logMagnitudeCompare()`).
 *
 * Two terms of different levels compare as their levels: each term of level
 * 1 is between `ln x` and a power `(ln x)^K`, each term of level 2 is
 * between `x^ε` and `x^K` for constants `ε, K > 0`, and each term of level
 * 3 or more is at least `e^{x^ε}`.
 */
function growthLevel(
  e: Expression,
  x: string,
  ce: ComputeEngine,
  depth: number
): number | undefined {
  if (depth > MAX_DEPTH) return undefined;
  checkDeadline(ce._deadlineFrame);
  if (!e.has(x)) return 0;
  const op = e.operator;

  if (
    op === 'Sin' ||
    op === 'Cos' ||
    op === 'Arctan' ||
    op === 'Arccot' ||
    op === 'Tanh'
  )
    return 0;

  const deg = polynomialDegree(e, x);
  if (deg > 0) return 2;
  if (deg === 0) return 0;

  if (op === 'Negate' || op === 'Abs')
    return growthLevel(o1(e), x, ce, depth + 1);

  // A root keeps the growth class of its radicand: `√x` is polynomial,
  // `√(eˣ) = e^{x/2}` is exponential, `√(ln x)` is logarithmic. With this
  // level, `√x` dominates the constant in `√x − 50`, and `(√x − 50)/ln x`
  // gives `+∞`. This is true only for a degree that is a constant known to be positive
  // (`Sqrt` has degree 2). A constant negative degree gives a root that
  // decays (level 0) only when the radicand tends to infinity. When the
  // radicand decays, the root grows: `Root(1/x, -2) = (1/x)^{-1/2} = √x`.
  // Level 0 then ranked it below `ln x`, and a dominant term was dropped. So
  // in every other case the level is not known, and the comparison from the
  // logarithms decides. This includes a radicand with a non-zero finite limit
  // (`Root(2 + 1/x, -2)` tends to `2^{-1/2}`): its level is 0, but this
  // code does not show that the limit is not 0. Any other degree has no
  // level here: `Root(x, x)` is `x^{1/x}`, which tends to 1, and is not
  // polynomial.
  if (op === 'Sqrt') return growthLevel(o1(e), x, ce, depth + 1);
  if (op === 'Root') {
    const n = o2(e);
    if (n.has(x)) return undefined;
    if (n.isPositive === true) return growthLevel(o1(e), x, ce, depth + 1);
    if (n.isNegative === true && tendsToInfinity(o1(e), x, ce) === true)
      return 0;
    return undefined;
  }

  // The level of a logarithm is read from its argument only: a base that
  // depends on `x` has no level here (`log_{x+1}(x)` tends to 1).
  if (op === 'Log' && oo(e).length > 1 && o2(e).has(x)) return undefined;
  if (op === 'Ln' || op === 'Log') {
    const gl = growthLevel(o1(e), x, ce, depth + 1);
    if (gl === undefined || gl <= 0) return undefined;
    return gl <= 2 ? 1 : gl - 1; // ln(poly)→log; ln(expᴸ)→L−1
  }

  // `e^g` and `b^g` (constant `b > 1`) grow only when `g → +∞`. When `g` is
  // bounded or negative they are bounded (level 0). When it is not known
  // whether `g` grows, or with which sign (`e^{a·x}` with `a` unknown, or
  // `e^{√x}`, which `tendsToInfinity` does not classify), the level is not
  // known: reading it as 0 ranked `e^{√x}` below `x`, and `x/e^{√x}` gave
  // `+∞` instead of `0`.
  if (op === 'Exp') return exponentialLevel(o1(e), x, ce, depth);

  if (op === 'Power') {
    const base = o1(e);
    const expo = o2(e);
    if (!base.has(x) && expo.has(x)) {
      if (base.isGreater?.(ce.One) === true)
        return exponentialLevel(expo, x, ce, depth);
      if (base.isPositive === true && base.isLess?.(ce.One) === true) return 0;
      return undefined;
    }
    if (base.has(x) && !expo.has(x)) {
      if (expo.isNegative === true) {
        if ((growthLevel(base, x, ce, depth + 1) ?? 0) > 0) return 0;
        const t = leadingTermAtInfinity(base, x, ce);
        return t === undefined ? undefined : t.p > 0 ? 2 : 0;
      }
      return growthLevel(base, x, ce, depth + 1); // (ln x)^k→1, (eˣ)^k→3
    }
    return undefined;
  }

  if (op === 'Multiply') {
    // Dominated by the fastest-growing factor — but a decaying factor (→0) can
    // pull the product down, so the level is not known if one is present.
    let lvl = 0;
    for (const f of oo(e)) {
      const g = growthLevel(f, x, ce, depth + 1);
      if (g === undefined) return undefined;
      if (g === 0 && f.has(x)) return undefined; // possibly decaying
      lvl = Math.max(lvl, g);
    }
    return lvl;
  }

  if (op === 'Add') {
    const levels: number[] = [];
    for (const t of oo(e)) {
      const g = growthLevel(t, x, ce, depth + 1);
      if (g === undefined) return undefined;
      levels.push(g);
    }
    const maxL = Math.max(...levels);
    // Two or more terms at the top level may cancel (e^stuff − eˣ → −e²x), so
    // the net growth is not known, rather than a (possibly spurious)
    // exponential order.
    if (levels.filter((l) => l === maxL).length > 1) return undefined;
    return maxL;
  }

  return undefined; // Divide and anything else → logMagnitudeCompare()
}

/**
 * The growth level of `b^g` for a constant `b > 1` (`e^g` included), or
 * `undefined` when it is not known.
 *
 * - `g` bounded, or `g → −∞`: level 0.
 * - `g → +∞` with the level of a power of `x` or higher (`√x`, `x·ln x`,
 *   `eˣ`): `g ≥ x^ε` for some `ε > 0` and every large `x`, so `b^g` grows
 *   faster than every power of `x`: level 3, or one more than the level of
 *   `g`.
 * - `g → +∞` with the level of a logarithm: not known. `e^{2·ln x} = x²` is
 *   a power, and `e^{(ln x)²}` grows faster than every power of `x`.
 *   `logMagnitudeCompare()` compares such a term from its exponent.
 */
function exponentialLevel(
  g: Expression,
  x: string,
  ce: ComputeEngine,
  depth: number
): number | undefined {
  const t = exponentialTendsToInfinity(g, x, ce);
  if (t !== true) return t === false ? 0 : undefined;
  const gl = growthLevel(g, x, ce, depth + 1);
  if (gl === undefined || gl < 2) return undefined;
  return Math.max(3, gl + 1);
}

/**
 * Whether `|e| → ∞` as x → +∞, from `compareGrowth(e, 1)`: `true` when
 * `|e| → +∞`, `false` when `|e|` tends to a finite value, and `undefined`
 * when this is not proved.
 */
function tendsToInfinityByGrowth(
  e: Expression,
  x: string,
  ce: ComputeEngine
): boolean | undefined {
  const c = compareGrowth(e, ce.One, x, ce);
  if (c === undefined) return undefined;
  return c > 0;
}

/**
 * Does |e| → ∞ as x → +∞?  `true`, `false` (`|e|` is bounded for large `x`)
 * or `undefined` (not proved). The answer comes from the form of `e`, never
 * from numeric samples.
 */
function tendsToInfinity(
  e: Expression,
  x: string,
  ce: ComputeEngine
): boolean | undefined {
  if (!e.has(x)) return false;
  checkDeadline(ce._deadlineFrame);
  const op = e.operator;

  // Bounded functions, regardless of argument.
  if (
    op === 'Sin' ||
    op === 'Cos' ||
    op === 'Arctan' ||
    op === 'Arccot' ||
    op === 'Tanh'
  )
    return false;

  const deg = polynomialDegree(e, x);
  if (deg > 0) return true;
  if (deg === 0) return false;

  if (op === 'Exp') return exponentialTendsToInfinity(o1(e), x, ce);
  // A base that depends on `x` can tend to 1: `log_{x+1}(x)` tends to 1.
  if (op === 'Log' && oo(e).length > 1 && o2(e).has(x)) return undefined;
  if (op === 'Ln' || op === 'Log') {
    if (tendsToInfinity(o1(e), x, ce) === true) return true;
    return tendsToInfinityByGrowth(e, x, ce);
  }

  // `ⁿ√u` with a constant degree `n > 0` grows without bound exactly when
  // `u` does (`√x`, `∛(x² + 1)`). With a constant degree `n < 0`, it tends
  // to 0 when `u` grows without bound.
  if (op === 'Sqrt') return tendsToInfinity(o1(e), x, ce);
  if (op === 'Root' && !o2(e).has(x)) {
    const n = o2(e);
    if (n.isPositive === true) return tendsToInfinity(o1(e), x, ce);
    if (n.isNegative === true && tendsToInfinity(o1(e), x, ce) === true)
      return false;
    return tendsToInfinityByGrowth(e, x, ce);
  }

  if (op === 'Power') {
    const base = o1(e);
    const expo = o2(e);
    if (!expo.has(x)) {
      const bi = tendsToInfinity(base, x, ce);
      if (expo.isPositive === true) return bi;
      if (expo.isNegative === true) {
        if (bi === true) return false;
        const t = leadingTermAtInfinity(base, x, ce);
        if (t !== undefined) return t.p > 0;
      }
    }
    if (!base.has(x)) {
      if (base.isGreater?.(ce.One) === true)
        return exponentialTendsToInfinity(expo, x, ce);
      if (base.isPositive === true && base.isLess?.(ce.One) === true)
        return false;
    }
    return tendsToInfinityByGrowth(e, x, ce);
  }

  if (op === 'Add') {
    // → ∞ if at least one term → ∞ and the dominant term(s) don't cancel.
    const dom = dominantTerms(oo(e), x, ce);
    const domInf = dom.map((t) => tendsToInfinity(t, x, ce));
    if (domInf.some((t) => t === true)) {
      if (dom.length === 1) return true;
      // The dominant terms decide only when their sum keeps their order.
      // When they cancel (`e^{2·ln x} − x² + √x`), a dominated term can
      // still grow without bound: the answer is not known.
      const reduced = ce.function('Add', dom).simplify();
      if (reduced.has(x) && compareGrowth(reduced, dom[0], x, ce) === 0)
        return tendsToInfinityByGrowth(reduced, x, ce);
      return undefined;
    }
    // The sum is bounded only when each dominant term is bounded. A dominant
    // term that is not classified leaves the answer unknown.
    return domInf.every((t) => t === false) ? false : undefined;
  }

  return tendsToInfinityByGrowth(e, x, ce);
}

/**
 * Does `b^g` → ∞ as x → +∞, for a constant base `b > 1` (`e^g` included)?
 * `true` when `|g|` → ∞ and `g` is positive, `false` when `g` is bounded
 * (then `b^g` is bounded) or negative (then `b^g` is in `(0, 1)`), and
 * `undefined` otherwise.
 *
 * The sign of `g` is proved from its form (`eventualSignAtInf()`), then from
 * the form of its leading order (`√x − 50` has the leading order `√x`).
 * Numeric probes do not decide it: `x^{1/10} − 10` is negative at
 * `x = 10⁸` and positive for `x > 10¹⁰`. A polynomial `g` takes the sign of
 * its leading coefficient, when that sign is known (`a > 0` assumed).
 * Otherwise the sign is not known: `a·x` goes to `+∞` or to `−∞` depending
 * on `a`, so the answer is `undefined`, not `true`.
 */
function exponentialTendsToInfinity(
  g: Expression,
  x: string,
  ce: ComputeEngine
): boolean | undefined {
  const t = tendsToInfinity(g, x, ce);
  if (t === false) return false;
  let sign = eventualSignAtInf(g, x, ce);
  if (sign === 0 && t === true)
    sign = eventualSignAtInf(leadingOrder(g, x, ce, 0), x, ce);
  if (sign === 0) {
    const deg = polynomialDegree(g, x);
    const lead = deg > 0 ? getPolynomialCoefficients(g, x)?.[deg] : undefined;
    if (lead?.isPositive === true) sign = 1;
    else if (lead?.isNegative === true) sign = -1;
  }
  if (sign < 0) return false;
  if (sign > 0 && t === true) return true;
  return undefined;
}

// ──────────────────────────────────────────────────────────────────────────
// Numeric probes. They decline a form whose terms cancel at the probe points
// (`hasCancellation()`), read a sign (`stableSignAtInf()`) and recover a
// finite ratio (`leadingCoefficientRatio()`). They do not rank the growth of
// two terms: `compareGrowth()` and `tendsToInfinity()` are symbolic.
// ──────────────────────────────────────────────────────────────────────────

// Compiled machine-float probe functions, keyed by the probed expression.
// The probes read a sign, a cancellation or an approximate ratio (the
// returned value is exact, or no value), so machine precision suffices — and, crucially, a compiled
// tower overflows cleanly to ±Infinity instead of grinding. `null` marks an
// expression that could not be compiled (fall back to interpreted `.N()`).
// An entry is for one expression and one variable: the variable is part of
// the entry, and a probe of the same expression in another variable
// replaces it. The compiled code can hold the values of the symbols of the
// expression and the definitions in force at the time of the compilation,
// so an entry is valid while the dependencies of the expression
// (`snapshotMemoDeps()`), the world and definition versions of the engine,
// and the visibility of the assumptions are unchanged. The cache generation
// (`ce._cacheGeneration()`) is not a usable stamp: each probe builds a
// function literal, whose parameter declaration moves the generation, so a
// generation stamp never matched. A probe whose compilation ran host code
// that does not state its purity is not kept (`host-handler-changes.ts`).
type ProbeEntry = {
  x: string;
  fn: ((x: number) => number) | null;
  worldVersion: number;
  definitionVersion: number;
  factsHidden: boolean;
  deps: MemoDeps;
  /** The environments that the types
   * of the free names of the expression read, each with its counter
   * (`unitEnvironmentStamp()`). A compilation reads these types, so a write
   * in one of these environments gives a new probe (rule 9 of
   * `docs/plans/2026-11-09-binding-units-slice-1-spec.md`). */
  units: Map<UnitEnvironment, number> | undefined;
};
const probeCache = new WeakMap<object, ProbeEntry>();

/** The number of probes that `compiledProbe()` compiled, in this process.
 * For tests. */
export let limitProbeCompileCount = 0;

function compiledProbe(
  e: Expression,
  x: string,
  ce: ComputeEngine
): ((x: number) => number) | null {
  const key = e as unknown as object;
  const cached = cacheOff('limitprobe') ? undefined : probeCache.get(key);
  const units = unitEnvironmentStamp(ce._boxingState.currentOperation(), [e]);
  if (
    cached !== undefined &&
    cached.x === x &&
    cached.worldVersion === ce._worldVersion &&
    cached.definitionVersion === ce._definitionVersion &&
    cached.factsHidden === ce._factsHidden() &&
    sameUnitEnvironmentStamp(cached.units, units) &&
    memoDepsStillValid(e, cached.deps)
  )
    return cached.fn;
  const worldVersion = ce._worldVersion;
  const definitionVersion = ce._definitionVersion;
  const factsHidden = ce._factsHidden();
  const deps = snapshotMemoDeps(e);
  let fn: ((x: number) => number) | null = null;
  const guard = beginStoreGuard();
  limitProbeCompileCount += 1;
  try {
    const lit = ce.function('Function', [e, ce.symbol(x)]);
    // Budgeted so a probe of a Sum/Product with a variable-dependent (or
    // infinite) bound stays cheap — over-budget calls read as NaN, which the
    // callers of the probes treat as "unreliable, bail".
    const compiled = implicitCompile(ce, lit, 'limit-probe', {
      iterationBudget: LIMIT_PROBE_ITERATION_BUDGET,
    }) as { run?: (x: number) => number } | undefined;
    if (typeof compiled?.run === 'function') fn = compiled.run;
  } catch {
    fn = null;
  }
  if (deps === undefined || !guard.allowsStore()) return fn;
  probeCache.set(key, {
    x,
    fn,
    worldVersion,
    definitionVersion,
    factsHidden,
    deps,
    // Read after the compilation: its own requirements are written in the
    // environment of the operation in progress.
    units: unitEnvironmentStamp(ce._boxingState.currentOperation(), [e]),
  });
  return fn;
}

function numericAt(
  e: Expression,
  x: string,
  xv: number,
  ce: ComputeEngine
): number {
  checkDeadline(ce._deadlineFrame);
  // Prefer a compiled MACHINE-float evaluation over arbitrary-precision `.N()`.
  // On iterated-exponential (Gruntz-class) forms the interpreted BigDecimal path
  // builds astronomically large intermediates and burns minutes of CPU per
  // probe; the compiled path overflows to ±Infinity immediately. The growth
  // oracles only read magnitude/trend, so this does not change any decision they
  // could reliably make — and it matches the numeric-limit fallback's own
  // machine-float behaviour. See CORRECTNESS_FINDINGS #28.
  const fn = compiledProbe(e, x, ce);
  if (fn) {
    try {
      const v = fn(xv);
      return typeof v === 'number' ? v : NaN;
    } catch (err) {
      // A compiled `Loop` throws over the budget of the probe, where a `Sum`
      // gives `NaN`. Both read as `NaN`: the host did not set this budget, so
      // the throw does not reach it. Any other cancellation is the caller's.
      if (isIterationLimitCancellation(err)) return NaN;
      if (err instanceof CancellationError) throw err;
      return NaN;
    }
  }
  // Fallback: interpreted arbitrary-precision (only when compilation fails).
  try {
    return e.subs({ [x]: ce.number(xv) }).N().re;
  } catch (err) {
    // A deadline interrupt must propagate; only genuine evaluation failures
    // (overflow, domain) degrade to NaN so probing can bail gracefully.
    if (err instanceof CancellationError) throw err;
    return NaN;
  }
}

// ──────────────────────────────────────────────────────────────────────────
// Small helpers
// ──────────────────────────────────────────────────────────────────────────

/** Split `e` into a numerator/denominator if it is a quotient. */
function asRatio(
  e: Expression,
  ce: ComputeEngine
): { num: Expression; den: Expression } | undefined {
  if (e.operator === 'Divide') return { num: o1(e), den: o2(e) };
  // b⁻ᵏ form: canonicalization writes `1/(x² − 2)²` as `(x² − 2)^(−2)`,
  // and the quotient strategies read it as `1 / (x² − 2)²`.
  if (e.operator === 'Power' && o2(e).isNegative === true)
    return { num: ce.One, den: ce.function('Power', [o1(e), o2(e).neg()]) };
  // a · b⁻¹ form
  if (e.operator === 'Multiply') {
    const num: Expression[] = [];
    const den: Expression[] = [];
    for (const f of oo(e)) {
      if (f.operator === 'Power' && o2(f).isNegative === true) {
        den.push(ce.function('Power', [o1(f), o2(f).neg()]));
      } else num.push(f);
    }
    if (den.length > 0) {
      return {
        num:
          num.length === 0
            ? ce.One
            : num.length === 1
              ? num[0]
              : ce.function('Multiply', num),
        den: den.length === 1 ? den[0] : ce.function('Multiply', den),
      };
    }
  }
  return undefined;
}

function isIndeterminateRatio(n0: Expression, d0: Expression): boolean {
  if (n0.is(0) && d0.is(0)) return true; // 0/0
  if (n0.isInfinity === true && d0.isInfinity === true) return true; // ∞/∞
  return false;
}

/**
 * A resolved, usable limit value: free of the limit variable, and neither
 * (complex) infinity nor NaN. Crucially this accepts finite *symbolic*
 * constants (`ln 5`, `π/4`, `e`), whose `.isFinite` is `undefined` because the
 * engine hasn't numericized them.
 *
 * A value that holds a quotient by the number 0 is not a limit value. The
 * quotient is kept when its numerator may be zero (`a/0` with `a` a free
 * symbol is `0/0` when `a` is 0, and `ComplexInfinity` otherwise), so the
 * substitution `x = a` into `x/(x − a)` gives `a/0`, which the pole
 * strategies must resolve.
 */
function isDefiniteValue(e: Expression, x?: string): boolean {
  if (e.isNaN === true) return false;
  if (e.isInfinity === true) return false;
  if (x !== undefined && e.has(x)) return false;
  if (hasQuotientByZero(e)) return false;
  if (hasRootOfZeroWithUnknownSign(e)) return false;
  if (hasInfinitySubterm(e)) return false;
  return true;
}

/**
 * Whether `e` holds `Root(0, k)` or `Power(0, k)`, with the number 0 as
 * base, where `k` is not known to be positive. Such a term is not a limit
 * value. When `k < 0`, the root `Root(t, k) = t^{1/k}` and the power `t^k`
 * grow without bound as `t` tends to 0 from above. When the sign of `k` is
 * not known, the limit can be 0 or infinite. The evaluation does not fold
 * these terms when `k` is a symbol. A term with `k > 0` is 0 and stays a
 * valid value. The base must be the number 0 exactly: a base such as
 * `10^{-30}` is not 0, although it is within the tolerance of `.is(0)`.
 */
function hasRootOfZeroWithUnknownSign(e: Expression): boolean {
  if (!isFunction(e)) return false;
  if (
    (e.operator === 'Root' || e.operator === 'Power') &&
    isNumber(e.op1) &&
    e.op1.isSame(0) &&
    e.op2.isPositive !== true
  )
    return true;
  return e.ops.some(hasRootOfZeroWithUnknownSign);
}

/**
 * Whether `e` holds an infinity in a position where it is an argument of a
 * computation. A value such as `e^{-∞ · m}`, `√(-∞ · m)` or `∛(-∞ · m)`, with
 * `m` of unknown sign, is not settled: `e^{-∞ · m}` is 0 for `m > 0` and
 * infinite for `m < 0`. `e` itself being an infinity is checked by the
 * caller.
 *
 * The search does not enter the heads in `HEADS_WITH_INFINITE_PARTS`, where
 * an infinity is part of a finite value: the bound of
 * `Integrate(f(t), [t, 0, +∞])` or of `Sum(f(k), [k, 1, +∞])`, the end of an
 * interval, a condition. It enters every other head, so a function that the
 * list does not name is checked, and the check can only decline a limit.
 */
function hasInfinitySubterm(e: Expression): boolean {
  if (!isFunction(e) || HEADS_WITH_INFINITE_PARTS.has(e.operator)) return false;
  return e.ops.some((op) => op.isInfinity === true || hasInfinitySubterm(op));
}

const HEADS_WITH_INFINITE_PARTS = new Set([
  'Integrate',
  'Sum',
  'Product',
  'Limits',
  'Interval',
  'Range',
  'Element',
  'Condition',
  'Which',
  'If',
  'Hold',
  'Function',
]);

/**
 * Whether `e` holds a `Power` or a `Root` whose base or exponent contains
 * `x`, whose base is the number 0 at `x = a`, and whose exponent or degree
 * at `x = a` is not known to be positive. The substitution `x = a` into such
 * a term gives `0^k`, which is the limit only when `k > 0`: when `k < 0`,
 * `t^k` grows without bound as `t` tends to 0. For example, with `n < 0`,
 * `Root(x, n)` at `x = 0` gives `Root(0, n)`, while the limit from the right
 * is `+∞`. When `k = 0`, the value `0^0 = 1` is not the limit either: `0^0`
 * is an indeterminate form there (`0^x` at `0⁺` is 0, `x^x` is 1). The check
 * is on the expression before the substitution is evaluated, because the
 * evaluation folds a product with a zero factor: `x · x^m` at 0 evaluates to
 * `0 · 0^m = 0`, which is wrong for `m < −1`.
 */
function hasPowerOfZeroAt(e: Expression, x: string, a: Expression): boolean {
  if (!isFunction(e) || !e.has(x)) return false;
  if (e.operator === 'Power' || e.operator === 'Root') {
    const base = e.op1.subs({ [x]: a }).evaluate();
    // `isUnfoldedZero` finds a base that is 0 but does not fold to the
    // number 0, such as `(1 + π)² − 1 − 2π − π²`. The substitution replaces
    // such a base by 0 (`replaceExactZeros`), so the check must see it too.
    if ((isNumber(base) && base.isSame(0)) || isUnfoldedZero(base)) {
      const k = e.op2.has(x) ? e.op2.subs({ [x]: a }).evaluate() : e.op2;
      if (k.isPositive !== true) return true;
    }
  }
  return e.ops.some((op) => hasPowerOfZeroAt(op, x, a));
}

/**
 * Whether `e` holds a `Divide` that is `0/0` at `x = a`. The substitution
 * `x = 1` into `(x − 1)/(c·x − c)` gives `0/(c − c)`, which folds to 0 before
 * the divisor does, and the limit is `1/c`. The evaluation does not expand a
 * product: at `x = k`, the divisor of `(x − k)/(x² − (3 + k)·x + 3k)` is
 * `k² − (3 + k)·k + 3k`, which is 0. A part whose zero is not decided counts
 * as 0 (`zeroVerdict()`). A divisor of 0 with another
 * numerator is not a reason to decline: `1/(1 + 1/x)` at 0 is 0.
 */
function hasZeroOverZeroAt(e: Expression, x: string, a: Expression): boolean {
  if (!isFunction(e) || !e.has(x)) return false;
  // Only a divisor with a parameter folds too late. An operand that calls a
  // host function or `Random()` is not evaluated here: the substitution
  // evaluates it again, and the second value can be another one. Such a
  // numerator over a divisor of 0 counts as 0.
  if (
    e.operator === 'Divide' &&
    e.op2.has(x) &&
    e.op2.unknowns.some((name) => name !== x) &&
    callsOnlyPureLibraryOperators(e.op2)
  ) {
    const isZeroAt = (u: Expression): boolean => {
      const v = u.subs({ [x]: a }).evaluate();
      return zeroVerdict(v) !== false;
    };
    if (
      isZeroAt(e.op2) &&
      (!callsOnlyPureLibraryOperators(e.op1) || isZeroAt(e.op1))
    )
      return true;
  }
  return e.ops.some((op) => hasZeroOverZeroAt(op, x, a));
}

/**
 * Whether `e` holds an indeterminate form `∞/∞`, `0·∞` or `1^∞` at `x = a`,
 * where a part with no value counts as infinite (`isUnbounded`). The substitution can
 * fold such a form to a number that is not the limit, before the infinite part
 * is evaluated: at 0, `ln(1/x)/ln(x)` folds to 0 (the limit is −1),
 * `x·cot(x)` to 0 and `(1 + x)^{cot(x)}` to 1 (the limits are 1 and `e`). The
 * parts are evaluated separately here.
 */
function hasIndeterminateFormAt(
  e: Expression,
  x: string,
  a: Expression
): boolean {
  if (!isFunction(e) || !e.has(x)) return false;
  const op = e.operator;
  // As in `hasZeroOverZeroAt`, an operand that is not pure is not evaluated.
  if (
    (op === 'Add' || op === 'Divide' || op === 'Multiply' || op === 'Power') &&
    e.ops.filter((part) => part.has(x)).length > 1 &&
    callsOnlyPureLibraryOperators(e)
  ) {
    const values = e.ops.map((part) => part.subs({ [x]: a }).evaluate());
    const isLiteralAt = (v: Expression, n: number): boolean =>
      isNumber(v) && v.isSame(n);
    if (op === 'Add') {
      if (values.filter(isUnbounded).length > 1) return true;
    } else if (op === 'Multiply') {
      if (values.some((v) => isLiteralAt(v, 0)) && values.some(isUnbounded))
        return true;
    } else if (op === 'Divide') {
      if (values.every(isUnbounded)) return true;
    } else if (isLiteralAt(values[0], 1) && isUnbounded(values[1])) return true;
  }
  return e.ops.some((part) => hasIndeterminateFormAt(part, x, a));
}

/** Whether the value `v` of an expression at a point is infinite or has no
 * value, also inside a term with a parameter: `m/x + 1` at 0 is `m/0 + 1`. */
function isUnbounded(v: Expression): boolean {
  return (
    v.isInfinity === true ||
    v.isNaN === true ||
    !v.isValid ||
    hasQuotientByZero(v) ||
    hasInfinitySubterm(v)
  );
}

/** Whether `e` holds a `Divide` whose divisor is the number 0. */
function hasQuotientByZero(e: Expression): boolean {
  if (!isFunction(e)) return false;
  if (e.operator === 'Divide' && isNumber(e.op2) && e.op2.isSame(0))
    return true;
  return e.ops.some(hasQuotientByZero);
}

function expOfLimit(
  inner: Expression | undefined,
  ce: ComputeEngine
): Expression | undefined {
  if (!inner) return undefined;
  if (inner.isInfinity === true) {
    if (inner.isNegative === true) return ce.Zero;
    // The unsigned `~oo` gives no limit.
    return inner.isPositive === true ? ce.PositiveInfinity : undefined;
  }
  if (isDefiniteValue(inner)) return ce.function('Exp', [inner]).evaluate();
  return undefined;
}

function lnOfLimit(
  inner: Expression | undefined,
  ce: ComputeEngine
): Expression | undefined {
  if (!inner) return undefined;
  if (inner.isInfinity === true && inner.isNegative !== true)
    return ce.PositiveInfinity;
  if (inner.is(0)) return ce.NegativeInfinity; // ln 0⁺
  if (inner.isPositive === true && isDefiniteValue(inner))
    return ce.function('Ln', [inner]).evaluate();
  return undefined;
}

/** The values of `x` where `stableSignAtInf` and `provenSignAtInf` probe. */
const SIGN_PROBE_POINTS = [120, 1e4, 1e8];

/**
 * The sign of `e` as `x → +∞`, read from numeric probes at `x = 120`, `10⁴`
 * and `10⁸`: `1` or `−1` when the three probes have values of that sign,
 * `0` when a probe has no value or is zero, or when the probes disagree (a
 * term that changes sign past the first probe, `√x − 50`). A single probe
 * at 120 read `x/(√x − 50)` as `−∞`.
 */
function stableSignAtInf(e: Expression, x: string, ce: ComputeEngine): number {
  let sign = 0;
  for (const point of SIGN_PROBE_POINTS) {
    const v = numericAt(e, x, point, ce);
    if (Number.isNaN(v) || v === 0) return 0;
    const s = v < 0 ? -1 : 1;
    if (sign === 0) sign = s;
    else if (s !== sign) return 0;
  }
  return sign;
}

/**
 * The sign of `e` for large positive `x`, when it can be proved without a
 * numeric probe: `1` or `−1`, else `0`.
 *
 * The engine does not know that the limit variable `x` is real, so it cannot
 * prove that `e^{q·x}` is positive. This function proves it from the form:
 * `e^g` and `b^g` (a constant `b > 0`) are positive when `g` is real. `g` is
 * taken as real when its type is real with `x` replaced by each of the
 * three probe points of `stableSignAtInf` (`q·x` with `q` declared real).
 * This is a check at three points, not a proof for all large `x`: it
 * rejects `√(200 − x)`, which is real at 120 and imaginary past 200, but
 * it does not reject an exponent that is real at the three points and
 * not real between them. A product or a quotient takes the
 * product of the signs of its parts. Any other form uses the sign that the
 * engine proves for it.
 */
function provenSignAtInf(e: Expression, x: string, ce: ComputeEngine): number {
  if (e.isPositive === true) return 1;
  if (e.isNegative === true) return -1;
  const op = e.operator;
  if (op === 'Negate') return -provenSignAtInf(o1(e), x, ce);
  if (op === 'Multiply' || op === 'Divide') {
    let sign = 1;
    for (const f of oo(e)) sign *= provenSignAtInf(f, x, ce);
    return sign;
  }
  let g: Expression | undefined;
  if (op === 'Exp') g = o1(e);
  else if (op === 'Power' && !o1(e).has(x) && o1(e).isPositive === true)
    g = o2(e);
  if (
    g !== undefined &&
    !hasNonRealConstant(g) &&
    SIGN_PROBE_POINTS.every((point) =>
      g!.subs({ [x]: ce.number(point) }).type.matches('real')
    )
  )
    return 1;
  return 0;
}

function leadingCoefficientRatio(
  n: Expression,
  d: Expression,
  x: string,
  ce: ComputeEngine
): Expression | undefined {
  // Same growth order ⟹ the limit is a finite constant (the ratio of leading
  // coefficients). First try the exact value from a series: with `x = 1/u`,
  // the limit as `x → +∞` is the constant term of the series of the ratio
  // at `u = 0` (`x·ln(1 + π/x)` is `ln(1 + π·u)/u = π − π²·u/2 + …`).
  const ratio = n.div(d);
  const exact = constantTermAtInfinity(ratio, x, ce);
  if (exact !== undefined) return exact;
  // Else recover it with Richardson extrapolation — which converges even for
  // slow approaches such as x·ln(1+1/x) → 1 that a single large probe would
  // under-shoot — then recognize an integer or a simple fraction. Any other
  // value is not known exactly, and a float is not a result of `evaluate()`
  // (the exactness contract): return `undefined`, so that `evaluate()` keeps
  // the limit unevaluated and `.N()` uses the numeric limit.
  // Shift the probe ladder a little past x = 1: forms like x·ln(1−1/x) are
  // singular there (ln 0), which would poison the extrapolation. The shift
  // leaves the x → ∞ limit unchanged.
  const v = numericLimit(
    (xv) => numericAt(ratio, x, xv + 2, ce),
    Infinity,
    1,
    ce._deadline
  );
  if (!Number.isFinite(v)) return undefined;
  const rounded = Math.round(v);
  if (Math.abs(v - rounded) < 1e-7) return ce.number(rounded);
  for (let q = 2; q <= 24; q++) {
    const p = Math.round(v * q);
    if (Math.abs(v - p / q) < 1e-9) return ce.number(p).div(ce.number(q));
  }
  return undefined;
}

/**
 * The limit of `e` as `x → +∞` from the series of `e` with `x = 1/u` at
 * `u = 0`: the constant term when the series starts at the power 0, and 0
 * when it starts at a positive power. `undefined` when there is no such
 * series (a branch point, an essential singularity, a power of `u` with a
 * negative exponent) or when the value still contains `u`.
 *
 * The fresh variable `u` is declared `real` in a temporary scope, so it has
 * no binding outside this function.
 */
function constantTermAtInfinity(
  e: Expression,
  x: string,
  ce: ComputeEngine
): Expression | undefined {
  const t = leadingTermAtInfinity(e, x, ce);
  if (t === undefined) return undefined;
  if (t.p > 0) return ce.Zero;
  if (t.p === 0) return t.c;
  const sign = constantSign(t.c);
  if (sign === 0) return undefined;
  return sign > 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
}

/**
 * `e` with each `arctan(v)`, where `v → ±∞` as `x → +∞`, replaced by
 * `±π/2 − arctan(1/v)`. The two are equal when `v` is real with the sign of
 * its limit. `arctan` has no series about an infinite argument, and `1/v`
 * tends to 0, where it has one: `x·(π/2 − arctan x)` becomes
 * `x·arctan(1/x)`, which tends to 1.
 *
 * Also `|v|` replaced by `v` or `−v` where `eventualSignAtInf()` proves the
 * sign of `v`: the series engines read `|·|` at the point itself, so
 * `leadingTermAbove()` declines a series that keeps one.
 */
function reflectArctanAtInfinity(
  e: Expression,
  x: string,
  ce: ComputeEngine
): Expression {
  if (!isFunction(e) || !e.has(x) || !(e.has('Arctan') || e.has('Abs')))
    return e;
  // The variable of a binder is not the variable of the limit.
  if (e.operator === 'Function' || e.operatorDefinition?.scoped) return e;
  const ops = e.ops.map((op) => reflectArctanAtInfinity(op, x, ce));
  const f = ops.every((op, i) => op === e.ops[i])
    ? e
    : ce.function(e.operator, ops);
  if (f.operator === 'Abs') {
    const sign = eventualSignAtInf(o1(f), x, ce);
    return sign === 0 ? f : sign > 0 ? o1(f) : o1(f).neg();
  }
  if (f.operator !== 'Arctan' || ops.length !== 1) return f;
  const v = o1(e);
  // `√x` is not real for every real `x`, but it is for large `x`.
  if (!isRealWherever(v, x) && !eventuallyPositive(v, x, ce)) return f;
  const l = limitAtPosInf(v, x, ce, 0);
  if (l?.isInfinity !== true) return f;
  if (l.isPositive !== true && l.isNegative !== true) return f;
  const end = l.isPositive === true ? ce.Pi.div(2) : ce.Pi.div(-2);
  return end.sub(ce.function('Arctan', [ce.One.div(o1(f))]));
}

/**
 * `e` with each `|x|` replaced by `x`, and each `√(x^m)` and `ⁿ√(x^m)`
 * (a real constant `m`, an exact integer degree `n ≥ 2`) replaced by
 * `x^(m/n)`. A radicand `1/x` or `1/x^m` gives `x^(-1/n)` or `x^(-m/n)`.
 * As `x → +∞`, `x` is positive for large values, so these forms
 * are equal there. The leading-order rewrite gives such terms: the leading order of
 * `√(2x² + 1)/x` is `√2·√(x²)/x`. Without this step, the ratio still
 * contains `x`, and `leadingCoefficientRatio()` reads its value from
 * numeric probes: the result was the float `1.414…`, not `√2`.
 */
function forPositiveVariable(
  e: Expression,
  x: string,
  ce: ComputeEngine
): Expression {
  if (!isFunction(e) || !e.has(x)) return e;
  const isX = (u: Expression): boolean => isSymbol(u) && u.symbol === x;
  if (e.operator === 'Abs' && isX(e.op1)) return e.op1;
  if (e.operator === 'Sqrt' || e.operator === 'Root') {
    // The exponent `m` is kept as an expression, and the new exponent is the
    // `Divide` expression `m/n`. The double value of `m` is not read: the
    // exact `2 + 10^-30` has the double value `2`, but `√(x^(2 + 10^-30))`
    // is not `x`. A float exponent stays a float. The degree must be an
    // exact integer, for the same reason.
    // A radicand `1/x` or `1/x^m` is `x^(-1)` or `x^(-m)`, so `√(1/x)` is
    // `x^(-1/2)`. Without this case, `√(1/x)` had no growth level, and
    // `1/(ln(x)·√(1/x))` (the canonical form of `Root(1/x, -2)/ln(x)`, which
    // tends to `+∞`) had no limit.
    const r = e.op1;
    const isReciprocal =
      r.operator === 'Divide' && isNumber(o1(r)) && o1(r).isSame(1);
    const u = isReciprocal ? o2(r) : r;
    const p = isX(u)
      ? ce.One
      : u.operator === 'Power' && isX(o1(u))
        ? o2(u)
        : undefined;
    if (p !== undefined && (isReciprocal || u.operator === 'Power')) {
      const m = isReciprocal ? p.neg() : p;
      const n = e.operator === 'Sqrt' ? 2 : asExactSmallInteger(e.op2);
      if (n !== null && n >= 2 && !p.has(x) && p.type.matches('finite_real'))
        return ce.function('Power', [
          isX(u) ? u : o1(u),
          ce.function('Divide', [m, ce.number(n)]),
        ]);
    }
  }
  const ops = e.ops.map((op) => forPositiveVariable(op, x, ce));
  if (ops.every((op, k) => op === e.ops[k])) return e;
  return ce.function(e.operator, ops);
}

/**
 * True when `eventualSignAtInf()` proves from the form of `e` that `e` is
 * positive for every large enough positive `x`. Else false.
 *
 * A numeric value at one point is not a proof: `130 − x` is positive at
 * `x = 120` and negative for `x > 130`, and `sin(x) + 0.9` is positive at
 * `x = 120` but changes sign again and again. With such a test,
 * `ln(x) − ln(130 − x)` was combined to `ln(x/(130 − x))`, with the limit
 * `ln(−1) = iπ`, but its limit is `−iπ`. A limit of `e` that is `+∞` or a
 * positive number is not a proof either, because the limit computation can
 * read a sign from numeric probes: `x/(1/2 + sin(2πx))` is positive at each
 * probe and its limit was read as `+∞`, but it changes sign.
 */
function eventuallyPositive(
  e: Expression,
  x: string,
  ce: ComputeEngine
): boolean {
  return eventualSignAtInf(e, x, ce) === 1;
}

/**
 * The sign of `e` for every large enough positive `x`, proved from its form
 * with no numeric probe: `1` or `−1`, else `0`.
 *
 * - A constant has the sign that the engine proves for it, and `x` is
 *   positive.
 * - A product or a quotient has the product of the signs of its parts.
 * - A power `b^c` with a real constant `c` is positive when `b` is
 *   positive. When `b` is negative and `c` is an exact integer, the parity
 *   of `c` gives the sign.
 * - A root `ⁿ√b` with a real constant degree that is not 0 is positive when
 *   `b` is positive.
 * - A sum of terms `k·x^m` (a constant `k`, an exact integer `m`) has the
 *   sign of the terms of highest degree `m`, when they have the same sign:
 *   that degree dominates for large `x`. `130 − x` is negative.
 * - Another sum has a sign when all its terms have that sign.
 * - `e^g`, and `b^g` with a constant `b > 0`, are positive when the sign of
 *   `g` is proved.
 * - `ln b` is positive when `b − 1` is positive, and negative when `b` is
 *   positive and `b − 1` is negative.
 * - `cos(k·x^m)` with `m < 0` is positive, and `sin(k·x^m)` has the sign
 *   of `k`.
 *
 * Any other form, for example `sin(x)` or `√x − 50`, gives `0`. A numeric
 * probe at one point is not a proof: `(130 − x)/x²` is positive at
 * `x = 120` and negative for `x > 130`.
 */
function eventualSignAtInf(
  e: Expression,
  x: string,
  ce: ComputeEngine
): number {
  if (!e.has(x)) {
    if (e.isPositive === true) return 1;
    if (e.isNegative === true) return -1;
    return 0;
  }
  if (isSymbol(e) && e.symbol === x) return 1;
  const op = e.operator;
  if (op === 'Negate') return -eventualSignAtInf(o1(e), x, ce);
  if (op === 'Multiply' || op === 'Divide') {
    let sign = 1;
    for (const f of oo(e)) sign *= eventualSignAtInf(f, x, ce);
    return sign;
  }
  if (op === 'Power' && !o2(e).has(x)) {
    // `x^i = e^{i·ln x}` turns on the unit circle: a constant exponent that
    // is not real gives no sign.
    if (!o2(e).type.matches('finite_real')) return 0;
    const s = eventualSignAtInf(o1(e), x, ce);
    if (s === 1) return 1;
    const k = asExactSmallInteger(o2(e));
    if (s === -1 && k !== null) return k % 2 === 0 ? 1 : -1;
    return 0;
  }
  if (op === 'Sqrt') return eventualSignAtInf(o1(e), x, ce) === 1 ? 1 : 0;
  if (op === 'Root') {
    // The degree must be a real constant that is not 0: `Root(b, 0)` has no
    // value.
    const k = o2(e);
    if (
      k.has(x) ||
      !k.type.matches('finite_real') ||
      (k.isPositive !== true && k.isNegative !== true)
    )
      return 0;
    return eventualSignAtInf(o1(e), x, ce) === 1 ? 1 : 0;
  }
  if (op === 'Add') {
    let top = -Infinity;
    let sign = 0;
    let monomials = true;
    for (const t of oo(e)) {
      const term = monomialAtInf(t, x, ce);
      if (term === undefined) {
        monomials = false;
        break;
      }
      if (term.degree > top) {
        top = term.degree;
        sign = term.sign;
      } else if (term.degree === top && term.sign !== sign) return 0;
    }
    if (monomials) return sign;
    // A sum whose terms all have the same proved sign has that sign.
    const first = eventualSignAtInf(o1(e), x, ce);
    if (first === 0) return 0;
    return oo(e).every((t) => eventualSignAtInf(t, x, ce) === first)
      ? first
      : 0;
  }
  // `e^g`, or `b^g` with a constant `b > 0`, is positive when `g` is real.
  // `g` is real when its sign is proved (a proved sign is the sign of a real
  // value). `e^{√(130 − x)}` is not real for `x > 130`.
  if (
    op === 'Exp' ||
    (op === 'Power' && !o1(e).has(x) && o1(e).isPositive === true)
  ) {
    const g = op === 'Exp' ? o1(e) : o2(e);
    return eventualSignAtInf(g, x, ce) === 0 ? 0 : 1;
  }
  // `ln b` is positive when `b − 1` is positive, and negative when `b` is
  // positive and `b − 1` is negative.
  if (op === 'Ln') {
    const b = o1(e);
    const s = eventualSignAtInf(b.sub(ce.One), x, ce);
    if (s === 1) return 1;
    if (s === -1 && eventualSignAtInf(b, x, ce) === 1) return -1;
    return 0;
  }
  // `sin(g)` and `cos(g)` when `g = k·x^m` with a finite constant `k` and
  // `m < 0`: `g` tends to 0, so `cos(g)` is positive and `sin(g)` has the
  // sign of `k`. This proves that `cos(1/x)` is positive.
  if ((op === 'Sin' || op === 'Cos') && !hasInfinitySubterm(o1(e))) {
    const g = monomialAtInf(o1(e), x, ce);
    if (g === undefined || g.degree >= 0) return 0;
    return op === 'Cos' ? 1 : g.sign;
  }
  return 0;
}

/**
 * The sign of the constant `k` and the exact integer degree `m` of a term
 * `k·x^m`, or `undefined` when the term does not have this form or the sign
 * of `k` is not proved. See `eventualSignAtInf()`.
 */
function monomialAtInf(
  e: Expression,
  x: string,
  ce: ComputeEngine
): { sign: number; degree: number } | undefined {
  if (!e.has(x)) {
    const sign = eventualSignAtInf(e, x, ce);
    return sign === 0 ? undefined : { sign, degree: 0 };
  }
  if (isSymbol(e) && e.symbol === x) return { sign: 1, degree: 1 };
  const op = e.operator;
  if (op === 'Negate') {
    const t = monomialAtInf(o1(e), x, ce);
    return t && { sign: -t.sign, degree: t.degree };
  }
  const b = o1(e);
  if (op === 'Power' && isSymbol(b) && b.symbol === x) {
    const m = asExactSmallInteger(o2(e));
    return m === null ? undefined : { sign: 1, degree: m };
  }
  if (op === 'Multiply' || op === 'Divide') {
    let sign = 1;
    let degree = 0;
    for (const [i, f] of oo(e).entries()) {
      const t = monomialAtInf(f, x, ce);
      if (t === undefined) return undefined;
      sign *= t.sign;
      degree += op === 'Divide' && i > 0 ? -t.degree : t.degree;
    }
    return { sign, degree };
  }
  return undefined;
}

/**
 * Combine cancellation-prone pairs inside sums, recursively over the whole
 * expression:
 *
 *   ln u − ln v   →  ln(u/v)              (u, v eventually positive)
 *   √u − √v       →  (u − v)/(√u + √v)    (u, v eventually positive)
 *   √u − q        →  (u − q²)/(√u + q)    (u, q eventually positive, and √u
 *                                          and q grow at the same rate)
 *
 * Differences of co-dominant terms like these lose their magnitude to
 * cancellation, so neither the leading-order rewrite nor the growth
 * comparison can rank them (they see the individual terms, not the ~1/x
 * difference). The combined forms are mathematically identical on the
 * eventually-positive domain and are handled exactly by the existing
 * strategies.
 *
 * The radical rules also apply to a root of an integer degree `n` from 2 to
 * `MAX_CONJUGATE_DEGREE` (`Root(u, n)`), with the identity
 * `a − b = (aⁿ − bⁿ)/(aⁿ⁻¹ + aⁿ⁻²·b + … + bⁿ⁻¹)`. The identity is true when
 * the denominator is not zero, and the denominator is positive when `a` and
 * `b` are positive. The numerator `aⁿ − bⁿ` is expanded, so that its leading
 * terms cancel: `√(x² + x) − x` gives `(x² + x − x²)/(√(x² + x) + x)`, which
 * is `x/(√(x² + x) + x)`. Without the expansion the numerator stays
 * `x² + x − x²` (canonical forms do not collect like terms), and the
 * leading-order rewrite reads it as `x² − x²`. The radicands `u`, `v` and
 * the term `q` must be polynomials in `x`: the expansion cancels the leading
 * terms of polynomials only.
 *
 * A radical term can have a number coefficient: `2√u − 2√v` is
 * `2·(√u − √v)` and `2√u − x` is `2·(√u − x/2)`. A logarithm pair must have
 * unit coefficients. The rule `√u − q` applies only when `√u` and `q` grow
 * at the same rate (their difference then cancels at leading order); any
 * other sum is left untouched (and remains protected by the fail-closed
 * instability guards).
 */
function combineCancellingPairs(
  e: Expression,
  x: string,
  ce: ComputeEngine
): Expression {
  const eOps = oo(e);
  if (eOps.length === 0 || !e.has(x)) return e;

  // Rewrite operands first so nested sums (e.g. inside a product or an
  // exponential) are covered.
  const ops = eOps.map((op) => combineCancellingPairs(op, x, ce));
  let changed = ops.some((op, k) => op !== eOps[k]);

  if (e.operator !== 'Add') {
    if (!changed) return e;
    return ce.function(e.operator, ops);
  }

  // `k·ⁿ√u` → `{ k, root: ⁿ√u, u, n }`, where `k` is a non-zero real number
  // literal (1 when the term has no coefficient). `undefined` when the term
  // is not a radical of an integer degree from 2 to `MAX_CONJUGATE_DEGREE`.
  const radicalTerm = (
    t: Expression
  ):
    | { k: Expression; root: Expression; u: Expression; n: number }
    | undefined => {
    let k: Expression = ce.One;
    let r = t;
    if (r.operator === 'Negate') {
      k = ce.NegativeOne;
      r = o1(r);
    }
    if (r.operator === 'Multiply' && oo(r).length === 2) {
      const c = o1(r);
      if (
        !isNumber(c) ||
        c.im !== 0 ||
        (c.isPositive !== true && c.isNegative !== true)
      )
        return undefined;
      k = k.mul(c);
      r = o2(r);
    }
    if (r.operator === 'Sqrt') return { k, root: r, u: o1(r), n: 2 };
    if (r.operator === 'Root') {
      // An exact integer degree only: the exact `3 + 10^-30` projects to the
      // double `3`, but `Root(u, 3 + 10^-30)` is not a cube root.
      const d = asExactSmallInteger(o2(r));
      if (d === null || d < 2 || d > MAX_CONJUGATE_DEGREE) return undefined;
      return { k, root: r, u: o1(r), n: d };
    }
    return undefined;
  };

  // `k·(a − b)` written as `k·(aⁿ − bⁿ)/(aⁿ⁻¹ + aⁿ⁻²·b + … + bⁿ⁻¹)`.
  const rootDifference = (
    k: Expression,
    a: Expression,
    aN: Expression,
    b: Expression,
    bN: Expression,
    n: number
  ): Expression => {
    const pow = (base: Expression, m: number): Expression =>
      m === 0
        ? ce.One
        : m === 1
          ? base
          : ce.function('Power', [base, ce.number(m)]);
    const terms: Expression[] = [];
    for (let m = 0; m < n; m++)
      terms.push(ce.function('Multiply', [pow(a, n - 1 - m), pow(b, m)]));
    const q = ce.function('Divide', [
      expand(ce.function('Subtract', [aN, bN])),
      ce.function('Add', terms),
    ]);
    return k.isSame(1) ? q : ce.function('Multiply', [k, q]);
  };

  // Each rewrite below needs operands that are positive for every large
  // enough `x`, proved by `eventuallyPositive()`.
  const positive = (u: Expression): boolean => eventuallyPositive(u, x, ce);

  // The rewrite `a − b → (aⁿ − bⁿ)/(…)` is used only when `aⁿ` and `bⁿ` are
  // polynomials in `x`. Then `expand()` cancels their leading terms. With
  // another function, such as `x²·cos²(1/x)`, the expanded numerator keeps
  // terms that cancel only at leading order (`x² − x²·cos²(1/x)`), and the
  // leading-order rewrite drops the smaller terms that give the limit:
  // `√(x² + x) − x·cos(1/x)` gave 0, but its limit is 1/2.
  const isPolynomial = (p: Expression): boolean => polynomialDegree(p, x) >= 0;

  const used = ops.map(() => false);
  // The combined form of a pair, at the index of one of its two terms (the
  // first term of a pair of the same kind, the radical of a pair of a
  // radical and another term). The terms of a sum can be in any order.
  const combinedAt: (Expression | undefined)[] = ops.map(() => undefined);

  // `k·ln u` → `{ k, u }` and `k·ln|u|` → `{ k, u, abs: true }`, where `k`
  // is a non-zero real number literal (`±1` for `ln u` and `−ln u`).
  // `undefined` for any other term.
  const logTerm = (
    t: Expression
  ): { k: Expression; u: Expression; abs: boolean } | undefined => {
    let k: Expression = ce.One;
    let r = t;
    if (r.operator === 'Negate') {
      k = ce.NegativeOne;
      r = o1(r);
    }
    if (r.operator === 'Multiply' && oo(r).length === 2) {
      const c = o1(r);
      if (
        !isNumber(c) ||
        c.im !== 0 ||
        (c.isPositive !== true && c.isNegative !== true)
      )
        return undefined;
      k = k.mul(c);
      r = o2(r);
    }
    if (r.operator !== 'Ln' || oo(r).length !== 1) return undefined;
    const u = o1(r);
    if (u.operator === 'Abs') return { k, u: o1(u), abs: true };
    return { k, u, abs: false };
  };

  // Pairs of logarithms, and pairs of radicals of the same degree.
  for (let i = 0; i < ops.length; i++) {
    if (used[i]) continue;
    const li = logTerm(ops[i]);
    const ri = radicalTerm(ops[i]);
    if (li === undefined && ri === undefined) continue;
    for (let j = i + 1; j < ops.length; j++) {
      if (used[j]) continue;
      let combined: Expression | undefined = undefined;
      if (li !== undefined) {
        // `k·ln u − k·ln v = k·ln(u/v)` when `u` and `v` are positive, and
        // `k·ln|u| − k·ln|v| = k·ln|u/v|` when they are not 0.
        const lj = logTerm(ops[j]);
        if (lj === undefined || lj.abs !== li.abs || !lj.k.isSame(li.k.neg()))
          continue;
        // (u, v) so that the pair is `k·(ln u − ln v)` with `k > 0`.
        const [a, b] = li.k.isPositive === true ? [li, lj] : [lj, li];
        let q: Expression = ce.function('Divide', [a.u, b.u]);
        if (a.abs) q = ce.function('Abs', [q]);
        else if (!positive(a.u) || !positive(b.u)) continue;
        const lnq = ce.function('Ln', [q]);
        combined = a.k.isSame(1) ? lnq : ce.function('Multiply', [a.k, lnq]);
      } else if (ri !== undefined) {
        const rj = radicalTerm(ops[j]);
        if (rj === undefined || rj.n !== ri.n || !rj.k.isSame(ri.k.neg()))
          continue;
        // A pair of constants, such as `√3 − √2`, does not need a rewrite.
        if (!ri.root.has(x) && !rj.root.has(x)) continue;
        if (!isPolynomial(ri.u) || !isPolynomial(rj.u)) continue;
        // (a, b) so that the pair is `k·(a − b)` with `k > 0`.
        const [a, b] = ri.k.isPositive === true ? [ri, rj] : [rj, ri];
        if (!positive(a.u) || !positive(b.u)) continue;
        combined = rootDifference(a.k, a.root, a.u, b.root, b.u, ri.n);
      }
      if (combined === undefined) continue;
      combinedAt[i] = combined;
      used[i] = used[j] = true;
      changed = true;
      break;
    }
  }

  // A radical and another term that grows at the same rate, as in
  // `√(x² + x) − x`: `k·ⁿ√u + t` is `k·(ⁿ√u − q)` with `q = −t/k`.
  for (let i = 0; i < ops.length; i++) {
    if (used[i]) continue;
    const ri = radicalTerm(ops[i]);
    if (ri === undefined || !ri.root.has(x) || !isPolynomial(ri.u)) continue;
    if (!positive(ri.u)) continue;
    for (let j = 0; j < ops.length; j++) {
      if (j === i || used[j]) continue;
      const t = ops[j];
      const q = ri.k.isSame(1)
        ? t.neg()
        : ce.function('Divide', [t.neg(), ri.k]);
      if (!isPolynomial(q)) continue;
      if (!positive(q)) continue;
      if (compareGrowth(ri.root, q, x, ce) !== 0) continue;
      combinedAt[i] = rootDifference(
        ri.k,
        ri.root,
        ri.u,
        q,
        ce.function('Power', [q, ce.number(ri.n)]),
        ri.n
      );
      used[i] = used[j] = true;
      changed = true;
      break;
    }
  }

  if (!changed) return e;
  const out: Expression[] = [];
  for (let i = 0; i < ops.length; i++) {
    const c = combinedAt[i];
    if (c !== undefined) out.push(c);
    else if (!used[i]) out.push(ops[i]);
  }
  if (out.length === 1) return out[0];
  return ce.function('Add', out);
}

/** The largest root degree that `combineCancellingPairs` rewrites: the
 * rewrite of `ⁿ√u − ⁿ√v` has a denominator of `n` terms. */
const MAX_CONJUGATE_DEGREE = 6;

/**
 * Does the sum `e` lose most of its magnitude to cancellation (or overflow) at
 * the probe points? A genuine sum keeps a value comparable to its largest term;
 * `e^stuff − eˣ` collapses to ~0 (or NaN past the fp horizon) while each term is
 * astronomically large — a case no black-box numeric pass can rank.
 */
function hasCancellation(e: Expression, x: string, ce: ComputeEngine): boolean {
  if (e.operator !== 'Add' || !oo(e) || oo(e).length < 2) return false;
  for (const xv of [60, 120]) {
    const sum = Math.abs(numericAt(e, x, xv, ce));
    let maxTerm = 0;
    for (const t of oo(e)) {
      const tv = Math.abs(numericAt(t, x, xv, ce));
      if (!Number.isFinite(tv)) return true; // a term overflowed
      maxTerm = Math.max(maxTerm, tv);
    }
    if (maxTerm > 0 && sum < 1e-6 * maxTerm) return true;
  }
  return false;
}

/** Recursive `hasCancellation`: true if `e` or any subexpression cancels/overflows. */
function numericallyUnstable(
  e: Expression,
  x: string,
  ce: ComputeEngine,
  depth: number
): boolean {
  if (depth > MAX_DEPTH || !e.has(x)) return false;
  if (hasCancellation(e, x, ce)) return true;
  if (oo(e))
    for (const o of oo(e))
      if (numericallyUnstable(o, x, ce, depth + 1)) return true;
  return false;
}
