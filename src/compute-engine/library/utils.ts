import { foldZeroProducts } from '../boxed-expression/maybe-zero.js';
import type {
  BoxedValueDefinition,
  EvaluateOptions,
  Expression,
  IComputeEngine as ComputeEngine,
  OperandDescriptor,
  Scope,
} from '../global-types.js';
import type { PureEngineView } from '../types-definitions.js';
import { resolvesToSystemBinding } from '../boxed-expression/operand-descriptor.js';
import type { EffectHandlers } from '../types-effects.js';
import { runWithEvaluationEffects } from '../effects-registry.js';
import { advanceIterationScope } from '../engine-scope.js';
import { isLibraryOperator, isQualifiedName } from '../library-shadowing.js';

import {
  isNumber,
  isDictionary,
  isSymbol,
  isFunction,
  isFreeName,
  isFreeCallHead,
} from '../boxed-expression/type-guards.js';
import type { Type } from '../../common/type/types.js';
import {
  collectionElementType,
  numericMissingSlot,
  resolveTypeForCompilation,
} from '../../common/type/utils.js';
import {
  conditionalValue,
  wholeRestriction,
} from '../boxed-expression/conditional-value.js';
import { asFloat } from '../boxed-expression/float-result.js';
import { selectionOverValues } from '../boxed-expression/literal-selection.js';
import {
  getPolynomialCoefficients,
  polynomialDegree,
} from '../boxed-expression/polynomials.js';
import {
  hasInexactLiteral,
  hasIntegerRootFrom,
  machineCoefficients,
  matchesRationalPattern,
  rationalPartsAsWritten,
  reducedRationalBody,
  repeatedLinearFactor,
  sameRationalFunction,
} from '../boxed-expression/rational-body.js';
import { isTransitivelyPure } from '../boxed-expression/transitive-purity.js';
import { noteKindTypeDeclaration } from '../boxed-expression/residue-class.js';
import { symbolicLimit } from '../symbolic/limit.js';
import { constantProductOverInfiniteRange } from '../symbolic/simplify-product.js';
import {
  boundIsNotInteger,
  limitsHaveInfinitelyManyTerms,
} from '../symbolic/simplify-sum.js';
import {
  atCapturingPoint,
  closedValuesFor,
  keepWrittenFormulas,
} from '../function-utils.js';
import { isFormulaHead } from '../boxed-expression/quotation.js';
import { implicitCompileNumeric } from '../implicit-compile.js';
import {
  bignumPreferred,
  assignedVariableNames,
  collectBinderNames,
} from '../boxed-expression/utils.js';
import { scaledPNorm } from '../numerics/linear-algebra.js';
import {
  flatLimitsSpan,
  parenthesizedTupleOperands,
} from '../boxed-expression/binding-sites.js';
import {
  binderBindingOf,
  rewriteWithBinders,
  sameBindingDef,
} from '../boxed-expression/binders.js';
import { numericValueOf } from '../boxed-expression/numerics.js';
import { exactIntegerValue } from '../numeric-value/exact-integer-value.js';
import {
  isOperatorDef,
  isValueDef,
} from '../boxed-expression/definition-guards.js';
import { isFunctionLiteralParameter } from '../boxed-expression/function-literal.js';

import { checkDeadline, isThenable } from '../../common/interruptible.js';
import { couldMatch, isSubtype } from '../../common/type/subtype.js';
import { EXTENDED_REAL_TYPE } from '../../common/type/primitive.js';
import { parseType } from '../../common/type/parse.js';
import { MACHINE_PRECISION, MAX_ITERATION } from '../numerics/numeric.js';
import { extrapolate } from '../numerics/richardson.js';
import { appliesJumpFunction } from '../jump-functions.js';
import {
  reduceCollection,
  enumerationDeclinedAfterWalk,
} from './collections.js';
import { orderIndependentSource } from './order-wrappers.js';
import { extractFiniteDomainWithReason } from './logic-analysis.js';
import {
  isSubstitutedPairList,
  readDomainsByElements,
} from '../boxed-expression/element-domains.js';
import {
  canonicalValueOperand,
  isUntypedAtCollectionSlot,
} from '../boxed-expression/validate.js';
import { enterFunctionBody, exitFunctionBody } from '../statement-position.js';
import {
  broadcastingComponentKind,
  isPossiblyCollectionTyped,
  isTupleShapedType,
  isValuelessCollectionTyped,
  unionMayHoldACollection,
  isWalkableFiniteCollection,
} from '../collection-utils.js';

/** The element descriptors of a tuple or list literal, or the child
 * descriptors of an application; `undefined` for a symbol, a literal or a
 * function literal. */
export function operandChildren(
  d: OperandDescriptor
): ReadonlyArray<OperandDescriptor> | undefined {
  const s = d.structureOf?.();
  if (s === undefined) return undefined;
  if (s.kind === 'tuple' || s.kind === 'list-literal') return s.elements;
  if (s.kind === 'application') return s.children;
  return undefined;
}

/** The component descriptors of a point written out as a `Tuple` literal or
 * as a call of the library `PointList`, whose arguments are its components
 * (`PointList(3, 4)` is the point `(3, 4)`); `undefined` for any other
 * operand. A `PointList` with a list argument is a list of points, not a
 * point, and its callers do not read it here: they read a tuple-typed
 * operand only. A function of the user named `PointList` is not the library
 * operator, and its arguments say nothing about the point it returns. The
 * test reads the binding of the name in the current scope, not the binding
 * of the call: a library `PointList` boxed before a scope that defines a
 * `PointList` of the user, and read inside that scope, keeps the wide type
 * of its tuple, which is sound.
 * Another tuple-typed application (`At(LQ, -1)`, `First(LQ)`) is not
 * written out: its children are the arguments of the call, not the
 * components of the point: its broadcast is read from its tuple type, and
 * its scalar norm type stays the wide `number`. */
export function pointLiteralComponents(
  d: OperandDescriptor,
  engine: PureEngineView
): ReadonlyArray<OperandDescriptor> | undefined {
  const s = d.structureOf?.();
  if (s?.kind === 'tuple') return s.elements;
  if (
    s?.kind === 'application' &&
    s.head === 'PointList' &&
    resolvesToSystemBinding(engine, 'PointList')
  )
    return s.children;
  return undefined;
}

/** Is this operand's TYPE a tuple — the bare `tuple` primitive or a composite
 * `tuple<…>` — the descriptor half of `isTuple` (`collection-utils.ts`)? The
 * value half of that predicate — a symbol whose HELD value is a tuple behind
 * a scalar declaration — has no descriptor channel, so a tuple hidden that
 * way is read as a scalar here. */
export function isTupleTypedOperand(d: OperandDescriptor): boolean {
  return isTupleShapedType(d.type);
}

/**
 * Does this point operand carry a component that is itself an indexed
 * collection, so that the norm zips into one result per element?
 *
 * `‖(x+[0.5, 1], y)‖` is one norm per element, so the honest type is
 * `list<number>`, not `number` (Tycho item 74: a `number`-typed expression
 * evaluating to a `List` breaks consumers that dispatch on the declared type).
 *
 * A tuple-typed component is NOT a broadcasting collection (tuples are indexed
 * collections in the type lattice but bind atomically): the norm of
 * `((3,4), 12)` takes the inner point's norm and stays scalar.
 *
 * A point that is not written out (a tuple-TYPED symbol or parameter, or a
 * call such as `At(L, i)`) has no
 * components to walk — its declared element types are inspected instead, so
 * `p: tuple<list<real>, real>` reports the same broadcast its evaluation
 * produces.
 */
export function pointNormBroadcasts(
  d: OperandDescriptor,
  engine: PureEngineView
): boolean {
  return pointNormBroadcastKind(d, engine) !== undefined;
}

/**
 * The broadcast reading of the point `d` (see `pointNormBroadcasts`):
 * `'list'` when a component is a list, `'gated-list'` when a component is a
 * list that may be absent (a restricted list, typed `list<…> | missing`, see
 * `broadcastingComponentKind`), and `undefined` when the point does not
 * broadcast.
 */
function pointNormBroadcastKind(
  d: OperandDescriptor,
  engine: PureEngineView
): 'list' | 'gated-list' | undefined {
  const children = pointLiteralComponents(d, engine);
  const kinds =
    children !== undefined
      ? children.map((c) =>
          isTupleTypedOperand(c) ? undefined : broadcastingComponentKind(c.type)
        )
      : typeof d.type !== 'string' && d.type.kind === 'tuple'
        ? d.type.elements.map((el) => broadcastingComponentKind(el.type))
        : [];
  if (kinds.includes('gated-list')) return 'gated-list';
  if (kinds.includes('list')) return 'list';
  return undefined;
}

/**
 * The result type of a Euclidean norm/distance over `components` — the scalar
 * `√(Σ|xᵢ|²)`.
 *
 * **A norm is REAL whatever its components are**: `|z|²` is real for a complex
 * `z`, so `‖(3+4i, 0)‖ = 5`. Claiming the wide `number` (which includes
 * complex) instead is not merely imprecise — it is refused by every
 * `real`-declared slot in the library, so `Hypot(‖p‖, ‖q‖)` reported
 * `incompatible-type('real', 'number')` on a value real by construction.
 *
 * The claim demands PROVEN finiteness of every component, because `real`
 * itself means finite. The proof comes from the value channel
 * (`facts.finite`) or from the type: bare `complex` contains only finite
 * values, so membership in it is itself a finiteness test.
 *
 * How far an unproven component demotes depends on what the components can
 * be:
 *
 * - Every component on the EXTENDED real line (a finite real, `+∞` or
 *   `−∞`) gives `real | +oo`. A norm is non-negative, so `+∞` is the only
 *   infinite value it can take, and no such component set can produce NaN.
 *   This is the same carrier and the same result type the `Hypot`
 *   signature declares. Note that the STORED type of an application prints
 *   `real | signed_infinity`: every type-handler result passes through
 *   `widenValueTypes` (`common/type/widen-value.ts`), which widens a lone
 *   signed infinity to the pair on purpose, so that a contract inferred
 *   from one observed `+∞` cannot reject a later `−∞`.
 * - Anything else numeric — a component that may be NaN or `~∞`, or a
 *   non-finite complex — keeps the wide `number`: those component sets can
 *   make the norm NaN, which `real | +oo` excludes.
 *
 * A component that is not provably numeric at all — a matrix ROW, a string, an
 * `unknown`-typed element — keeps `number` too, ahead of both: those have no
 * norm for this claim to be about.
 *
 * `real` is the claim for every other component set, complex components
 * included. No narrower tier is: unlike `|·|` of a scalar, a norm does not
 * preserve the integer or rational tier — `‖(1, 1)‖ = √2`.
 */
export function euclideanNormType(
  components: ReadonlyArray<OperandDescriptor>
): string {
  if (components.length === 0) return 'number';
  if (!components.every((c) => isSubtype(c.type, 'number'))) return 'number';
  if (
    components.every(
      (c) => c.facts.finite === true || isSubtype(c.type, 'complex')
    )
  )
    return 'real';
  if (components.every((c) => isSubtype(c.type, EXTENDED_REAL_TYPE)))
    return 'real | +oo';
  return 'number';
}

/**
 * Result type of the Euclidean norm of a fixed-arity point (`Tuple` operand of
 * `Norm`/`Abs`): the scalar norm type, unless the point broadcasts. Only a
 * point whose components the structural view exposes carries the scalar
 * claim; a point-TYPED symbol keeps the wide `number`.
 */
export function pointNormType(
  d: OperandDescriptor,
  engine: PureEngineView
): string {
  // A list component that may be absent gives one norm per element when it
  // is present, and `NaN` (the norm of a point with an absent coordinate)
  // when it is absent.
  const broadcast = pointNormBroadcastKind(d, engine);
  if (broadcast === 'gated-list') return 'list<number> | nan';
  if (broadcast === 'list') return 'list<number>';
  const children = pointLiteralComponents(d, engine);
  if (children === undefined) return 'number';
  return euclideanNormType(children);
}

/**
 * The p-norm `(Σ |xᵢ|^p)^(1/p)` (`p > 1`) of the number literals `elements`,
 * scaled by a power of 2 so that it does not overflow or underflow at
 * machine precision. This is the norm that `Norm` (a vector, the Frobenius
 * norm of a matrix or of a tensor) and `Hypot` (its legs) compute.
 *
 * At machine precision, those handlers add the squares (or the p-th powers)
 * of the components in machine floats. When the largest magnitude `m` is
 * very small or very large, a square is below the normal doubles or
 * overflows, and `‖(3e-200, 4e-200)‖` was 0 and `‖(3e200, 4e200)‖` was
 * `+∞`. Above machine precision, the big decimals hold these squares, and
 * the result is correct.
 *
 * The result is `undefined` (the caller keeps its own computation, which
 * gives the same values as before, bit for bit) when any of these is true:
 * - the engine computes with big decimals;
 * - an element is not a number literal, or has a NaN or infinite part (the
 *   caller decides these elements);
 * - every element is exact and `numericApproximation` is not set: the
 *   caller keeps the exact result, such as `√(2·10⁶⁰⁰)`;
 * - `m` is in the range where the plain formula is safe (`pNormIsSafe()`,
 *   `[2⁻⁵⁰⁰, 2⁵⁰⁰]` for `p = 2`), or `m` is 0.
 *
 * A complex element enters through its modulus, `Math.hypot(re, im)`, which
 * does not overflow or underflow.
 */
export function machineScaledNorm(
  ce: ComputeEngine,
  elements: ReadonlyArray<Expression>,
  p: number,
  numericApproximation: boolean | undefined
): Expression | undefined {
  if (bignumPreferred(ce)) return undefined;
  const magnitudes: number[] = [];
  let inexact = false;
  for (const el of elements) {
    if (!isNumber(el)) return undefined;
    const re = el.re;
    const im = el.im;
    if (!Number.isFinite(re) || !Number.isFinite(im)) return undefined;
    if (!el.isExact) inexact = true;
    magnitudes.push(im === 0 ? Math.abs(re) : Math.hypot(re, im));
  }
  if (!inexact && numericApproximation !== true) return undefined;
  const norm = scaledPNorm(magnitudes, p);
  return norm === undefined ? undefined : ce.number(norm);
}

/**
 * EL-4: Convert known infinite integer sets to their equivalent Limits bounds.
 * Returns undefined if the set cannot be converted to a Limits form.
 *
 * Mappings:
 * - NonNegativeIntegers (ℕ₀) → [0, ∞)
 * - PositiveIntegers (ℤ⁺) → [1, ∞)
 * - NegativeIntegers (ℤ⁻) → Not supported (would need negative direction)
 * - Integers (ℤ) → Not supported (bidirectional)
 * - Other sets (Reals, Complexes, etc.) → Not supported (non-integer)
 */
export function convertInfiniteSetToLimits(
  domainSymbol: string
): { lower: number; upper: number; isFinite: false } | undefined {
  switch (domainSymbol) {
    case 'NonNegativeIntegers':
      // ℕ₀ = {0, 1, 2, 3, ...}
      return { lower: 0, upper: MAX_ITERATION, isFinite: false };
    case 'PositiveIntegers':
      // ℤ⁺ = {1, 2, 3, ...}
      return { lower: 1, upper: 1 + MAX_ITERATION, isFinite: false };
    default:
      // NegativeIntegers, Integers, Reals, Complexes, etc. cannot be
      // converted to a simple forward iteration
      return undefined;
  }
}

/**
 * Whether an indexing set of a `Sum` or `Product` is a `Limits` clause with
 * exactly one bound: a lower bound and no upper bound (`\sum_{k=1} f`,
 * `Limits(k, 1, Nothing)`) or an upper bound and no lower bound
 * (`\sum_{k}^{10} f`, `Limits(k, Nothing, 10)`). Such a sum or product has no
 * value, and no default is chosen for the missing bound, so the operator
 * stays unevaluated, under `evaluate()` and `N()` alike, as an integral with
 * only one bound does. A clause with no bounds at all
 * (`Limits(k, Nothing, Nothing)`, the iteration over the default domain) and
 * an `Element` clause are not one-sided.
 */
export function hasOneSidedLimits(indexes: ReadonlyArray<Expression>): boolean {
  return indexes.some(
    (idx) =>
      isFunction(idx, 'Limits') &&
      isSymbol(idx.op2, 'Nothing') !== isSymbol(idx.op3, 'Nothing')
  );
}

/**
 * The indexing sets of a `Sum` or `Product`, with the default bounds put in
 * place of a clause that has no bounds. A sum or product written with no
 * bounds (`\sum_k f`, `Limits(k, Nothing, Nothing)`) runs over
 * `k = 1, 2, 3, …`, so the clause is read as `Limits(k, 1, +∞)`, and the
 * operator gives the same result as `\sum_{k=1}^{\infty} f` under
 * `evaluate()`, `N()` and `simplify()` (user decision 2026-10-20). The
 * numeric iteration in `normalizeIndexingSet()` already used these defaults.
 *
 * The canonical form keeps the clause with no bounds: the defaults apply only
 * when the operator is evaluated or simplified. The index symbol of the
 * clause is kept as it is, so it keeps its binding in the scope of the
 * operator. A clause with one bound only (see `hasOneSidedLimits()`), a
 * clause with no index (`Limits(Nothing, Nothing, Nothing)`) and an
 * `Element` clause are returned unchanged.
 */
export function withDefaultBigOpBounds(
  ce: ComputeEngine,
  indexes: ReadonlyArray<Expression>
): Expression[] {
  return indexes.map((idx) =>
    isFunction(idx, 'Limits') &&
    isSymbol(idx.op1) &&
    idx.op1.symbol !== 'Nothing' &&
    isSymbol(idx.op2, 'Nothing') &&
    isSymbol(idx.op3, 'Nothing')
      ? ce._fn('Limits', [idx.op1, ce.One, ce.PositiveInfinity])
      : idx
  );
}

/**
 * A `Sum` or `Product` with several indexing clauses where a clause names the
 * index of another, written as nested operators: the clause that depends on
 * no other index is the outermost one. A `Limits` clause depends on the
 * indexes that its bounds name (`Sum(k, Limits(n, 1, 10), Limits(k, 1, n))`,
 * CE-115). An `Element` clause depends on the indexes that its set or its
 * condition names (`Sum(i*j, Limits(i, 1, 3), Element(j, Range(1, i)))`,
 * CE-1190): the walk over all the clauses at once reads each set before any
 * index has a value. Returns `undefined` when no clause names another index,
 * when a clause has no index symbol, or when the dependencies form a cycle;
 * the caller then evaluates the clauses as one multi-index walk.
 * The result is not evaluated.
 */
export function nestDependentLimits(
  kind: 'Sum' | 'Product',
  body: Expression,
  clauses: ReadonlyArray<Expression>,
  ce: ComputeEngine
): Expression | undefined {
  if (clauses.length < 2) return undefined;
  const names: string[] = [];
  // `ranges[i]`: the bounds of a `Limits` clause, or the set and the
  // condition of an `Element` clause.
  const ranges: Expression[][] = [];
  for (const c of clauses) {
    if (!isFunction(c) || !isSymbol(c.op1)) return undefined;
    if (c.operator !== 'Limits' && c.operator !== 'Element') return undefined;
    names.push(c.op1.symbol);
    ranges.push(c.ops.slice(1));
  }
  // `after[i]`: the indexes that clause `i` must be inside of.
  const after = clauses.map((_, i) =>
    names.filter((n, j) => j !== i && ranges[i].some((b) => b.has(n)))
  );
  if (after.every((a) => a.length === 0)) return undefined;
  // Order the clauses from the outermost to the innermost.
  const order: number[] = [];
  const placed = new Set<string>();
  while (order.length < clauses.length) {
    const next = clauses.findIndex(
      (_, i) => !order.includes(i) && after[i].every((n) => placed.has(n))
    );
    if (next < 0) return undefined;
    order.push(next);
    placed.add(names[next]);
  }
  // The nested operators are built from the boxed operands, not from their
  // JSON: a round trip through `.json` would drop the callable bindings a
  // body captured (`f(k)` could then resolve a later declaration of `f`) and
  // turn an embedded object into a snapshot of it.
  let nested: Expression = body;
  for (let i = order.length - 1; i >= 0; i--)
    nested = ce.function(kind, [nested, clauses[order[i]]]);
  return nested;
}

/**
 * The value of a `Sum` or `Product` with one indexing set over an infinite
 * domain, when its body does not depend on the index. A sum of 0 is 0, and
 * a product of a constant `c` is the limit of `cⁿ`: 1 for `c = 1`, 0 for
 * `|c| < 1` and +∞ for `c > 1` (`constantProductOverInfiniteRange()`).
 * Otherwise undefined, and the caller carries on: a sum of a nonzero
 * constant is ±∞ by `divergentInfiniteSum()`, and a product of `c ≤ −1`
 * has no limit. `simplify()` gives the same values.
 */
export function constantBigOpOverInfiniteDomain(
  kind: 'Sum' | 'Product',
  body: Expression | undefined,
  indexes: ReadonlyArray<Expression>
): Expression | undefined {
  if (!body || indexes.length !== 1) return undefined;
  const idx = indexes[0];
  if (!isFunction(idx) || !isSymbol(idx.op1)) return undefined;
  body = foldZeroProducts(body, [idx.op1.symbol]);
  if (body.symbols.includes(idx.op1.symbol)) return undefined;
  // The range must have infinitely many terms. An empty range
  // (`Limits(k, +∞, 5)`) gives the identity, 0 or 1, through the usual
  // evaluation, not the limit of a constant. An `Element` clause reaches
  // here only over ℕ or ℤ⁺ (`classifyBigopDomain()`).
  if (isFunction(idx, 'Limits') && !limitsHaveInfinitelyManyTerms(idx))
    return undefined;
  // An impure body (a random draw, a call with effects) is not the same
  // value in each term: it is not compared, so it is not evaluated here.
  if (!isTransitivelyPure(body)) return undefined;
  if (kind === 'Sum') return body.isSame(0) ? body.engine.Zero : undefined;
  return constantProductOverInfiniteRange(body);
}

/**
 * EL-4 (revised): Classify a big-op (`Sum`/`Product`) domain.
 *
 * An infinite integer domain — `n ∈ ℤ⁺`, `n ∈ ℕ₀`, or a `Limits` range with an
 * infinite bound — is iterated up to `MAX_ITERATION` terms, so its value is only
 * a *truncated numeric approximation*, never a closed form. Per the exactness
 * contract, exact `evaluate()` therefore stays symbolic on ANY non-finite
 * domain; only `.N()` (`numericApproximation`) may truncate-iterate, and only
 * when the body is numeric.
 *
 * Returns:
 *   - `'finite'`   — enumerable exactly; evaluate normally under either mode.
 *   - `'numeric'`  — infinite domain with a numeric body: exact evaluate stays
 *                    symbolic; `.N()` accumulates floats (honest about the
 *                    truncation).
 *   - `'symbolic'` — never enumerable, under either mode: a free (symbolic)
 *                    bound (e.g. `Σ_{k=1}^{n}`), or a body with free variables
 *                    beyond the index (e.g. `Σ xⁿ` over ℤ⁺), where a truncated
 *                    partial value would be meaningless.
 */
/**
 * The machine value of a big-operator bound (`Limits`' lower/upper operand).
 *
 * A bound is consumed as a machine number in three places — `symbolicBound`
 * below, `normalizeIndexingSet`, and the compiler's loop lowering — all of
 * which read `.re` on the bound AS WRITTEN. That reads `NaN` for an
 * unevaluated function expression, so `Σ_{j=1}^{Length(P)} P[j]` classified as
 * a symbolic domain and the whole operator stayed inert, even though
 * `Length(P)` on its own evaluates to a number (Tycho item 125 — a common
 * Desmos spelling; `length(P)`, `count(P)` and the dot form `P.length` all
 * parse to this same `Length` node, so they are one bug, not three).
 *
 * A bound is read only when its VALUE is closed — it has no free symbols. A
 * genuinely free bound (`n` in `Σ_{k=1}^{n}`) keeps reading `NaN` and so keeps
 * classifying as symbolic: that is the guard which stops `Sum(k, [k, 1, n])`
 * from being read as if `n` were the default iteration window (→ 50015001).
 * A bound with a free symbol can still have a closed value, so it is
 * evaluated too: `D(x, x)` has `x` free (the derivative is taken at `x`), but
 * its value is the constant 1, so `Σ_{k=1}^{D(x, x) + 2} k` is 6.
 *
 * Only a PURE bound is evaluated. Closed does not imply safe to evaluate
 * repeatedly: this is consulted once by classification and again by
 * normalization (and normalization runs again to drive the reduction), so an
 * effectful bound would be re-drawn each time and could classify against one
 * trip count and iterate another. An impure bound keeps reading `NaN` and
 * stays symbolic, which is what it already did before closed bounds were
 * evaluated at all.
 *
 * Deliberately at evaluate time, never at canonicalization: `Length(P)` must
 * see the value `P` holds when the operator RUNS, not when it was parsed.
 */
export function bigopBoundValue(bound: Expression): number {
  // A bound with a NONZERO imaginary part has no iteration count. Reading its
  // real part alone silently drops the imaginary part, and for the imaginary
  // unit that real part is `0` — so `Σ_{n=1}^{i} n` folded to an empty range
  // and answered `0` instead of staying symbolic.
  if (hasNonZeroImaginaryPart(bound)) return NaN;
  const r = bound.re;
  if (!Number.isNaN(r)) return r;
  // A free symbol has no value to read.
  if (isSymbol(bound) && bound.unknowns.length > 0) return r;
  if (!bound.isPure) return r;
  const value = bound.evaluate({ numericApproximation: true });
  // A value with a free symbol (`n − 1`, or `2x` for `D(x^2, x)`) has no
  // value to read.
  if (value.unknowns.length > 0) return NaN;
  if (hasNonZeroImaginaryPart(value)) return NaN;
  // A bound with a free symbol whose value is an infinity
  // (`D(x, x) + ∞`) is not read: the series rules for an infinite domain
  // read the bound as written, and they recognize only an infinity, so the
  // operator stays symbolic instead.
  if (bound.unknowns.length > 0 && !Number.isFinite(value.re)) return NaN;
  return value.re;
}

/** Whether `expr` has a KNOWN imaginary part that is not zero. */
function hasNonZeroImaginaryPart(expr: Expression): boolean {
  const im = expr.im;
  return !Number.isNaN(im) && im !== 0;
}

/**
 * Whether a `Limits` bound is ABSENT: the `Missing` symbol itself, or a pure
 * expression that evaluates to it — a piecewise with no default arm whose
 * conditions all fail, `Σ_{x=g(3)}^{3} x` with `g(t) := {0.5 if t < 1}`.
 * Such a bound is not symbolic (nothing is left to resolve), so the big
 * operator does not stay unevaluated: a numeric slot normalizes an absence to
 * `NaN` (`docs/ERROR-MODEL.md` §3), and `classifyBigopDomain` reports it as
 * its own verdict so the operator can answer `NaN`. A bound with a free
 * symbol is evaluated too, as in `bigopBoundValue()`: `g(D(x, x) + 2)` is
 * `g(3)`, which is absent. A bound whose condition reads a free symbol
 * (`g(n)`) evaluates to a `Which`, not to `Missing`. An impure bound is left
 * to the symbolic classification.
 */
function absentBigopBound(bound: Expression): boolean {
  if (isSymbol(bound, 'Missing')) return true;
  if (!isFunction(bound)) return false;
  if (!bound.isPure) return false;
  return isSymbol(bound.evaluate(), 'Missing');
}

export function classifyBigopDomain(
  body: Expression | undefined,
  indexes: ReadonlyArray<Expression>,
  ce: ComputeEngine
): 'finite' | 'numeric' | 'symbolic' | 'absent' {
  let infinite = false;
  const indexNames = new Set<string>();

  for (const idx of indexes) {
    if (!isFunction(idx)) continue;
    const indexSym = isSymbol(idx.op1) ? idx.op1.symbol : undefined;
    if (indexSym !== undefined) indexNames.add(indexSym);

    if (idx.operator === 'Element') {
      // Only ℕ₀ / ℤ⁺ are converted to a forward iteration (see
      // `convertInfiniteSetToLimits`); other infinite sets stay symbolic on
      // their own, so they don't need the numeric treatment here. The values
      // are not read: a call domain is not evaluated (the fold evaluates it).
      const r = extractFiniteDomainWithReason(idx, ce, 'integers', false);
      if (
        r.status === 'non-enumerable' &&
        r.reason === 'infinite-domain' &&
        r.domain &&
        isSymbol(r.domain) &&
        convertInfiniteSetToLimits(r.domain.symbol)
      )
        infinite = true;
    } else if (idx.operator === 'Limits') {
      // A bound that is neither numeric nor ±∞/`Nothing` — e.g. an unbound
      // symbol `n`, or `n − 1` — cannot be enumerated: the domain is
      // symbolic. Without this check `normalizeIndexingSet` silently
      // substitutes its default iteration window for the unusable bound, so
      // `Sum(k, [k, 1, n])` evaluated as if `n` were 10001 (→ 50015001).
      // An absent bound is decided before the symbolic test: its numeric
      // reading is `NaN` too, which the symbolic test would mistake for an
      // unresolved symbol and leave the operator unevaluated.
      if (absentBigopBound(idx.op2) || absentBigopBound(idx.op3))
        return 'absent';
      const symbolicBound = (b: Expression) =>
        !(isSymbol(b) && b.symbol === 'Nothing') &&
        Number.isNaN(bigopBoundValue(b));
      if (symbolicBound(idx.op2) || symbolicBound(idx.op3)) return 'symbolic';
      if (!normalizeIndexingSet(idx).isFinite) infinite = true;
    }
  }

  if (!infinite) return 'finite';

  // The body is numeric iff its only free variables are the index variables.
  // (`unknowns` already excludes constants like `Pi` and any name bound to a
  // value, and function heads are not counted as free variables.)
  const numericBody = (body?.unknowns ?? []).every((s) => indexNames.has(s));
  return numericBody ? 'numeric' : 'symbolic';
}

/**
 * Shift a body's index `k → k + 1`, returning the substituted expression.
 */
function shiftIndex(
  expr: Expression,
  index: string,
  ce: ComputeEngine
): Expression {
  return expr.subs({ [index]: ce.box(['Add', ce.symbol(index), 1]) });
}

/**
 * Decompose a telescoping body `Add(a, b)` (exactly two terms, exactly one a
 * `Negate`) into its positive and negative parts and the orientation:
 *   - forward: body = t(k+1) − t(k)  (with `t = neg`), sums to t(b+1) − t(a)
 *   - mirror:  body = t(k) − t(k+1)  (with `t = pos`), sums to t(a) − t(b+1)
 * Both parts must depend on the index. Returns undefined if the body is not a
 * `k → k+1` shift pair.
 */
function telescopingParts(
  body: Expression,
  index: string,
  ce: ComputeEngine
): { pos: Expression; neg: Expression; forward: boolean } | undefined {
  if (!isFunction(body, 'Add') || body.ops.length !== 2) return undefined;

  let pos: Expression | undefined;
  let neg: Expression | undefined;
  for (const t of body.ops) {
    if (isFunction(t, 'Negate')) {
      if (neg) return undefined; // two negated terms → not a telescoping pair
      neg = t.op1;
    } else pos = t;
  }

  // A canonical difference often has no `Negate` term: the sign is in a
  // coefficient (`1/(k+x) − 1/(k+x+1)` is `Add(1/(k+x), −1/(k+x+1))`). Then
  // try each term as the negative part: with `neg = −b`, the body `a + b` is
  // `a − neg`, whichever term is chosen, and the shift test below decides
  // (CE-142.4).
  // The two choices give the same value; the one with the lower cost is tried
  // first, so that `1/(k+x) − 1/(k+x+1)` gives `1/(x+1) − …` and not
  // `−(−1/(x+1)) …`.
  const pairs: [Expression, Expression][] =
    pos && neg
      ? [[pos, neg]]
      : (
          [
            [body.ops[0], body.ops[1].neg()],
            [body.ops[1], body.ops[0].neg()],
          ] as [Expression, Expression][]
        ).sort(
          ([p1, n1], [p2, n2]) =>
            ce.costFunction(p1) +
            ce.costFunction(n1) -
            ce.costFunction(p2) -
            ce.costFunction(n2)
        );

  for (const [p, n] of pairs) {
    // Both parts must reference the index (guards against degenerate
    // matches).
    if (!new Set(p.unknowns).has(index)) continue;
    if (!new Set(n.unknowns).has(index)) continue;

    // forward: neg shifted by k→k+1 equals pos  ⇒ body = neg(k+1) − neg(k)
    if (shiftIndex(n, index, ce).isSame(p))
      return { pos: p, neg: n, forward: true };
    // mirror: pos shifted by k→k+1 equals neg  ⇒ body = pos(k) − pos(k+1)
    if (shiftIndex(p, index, ce).isSame(n))
      return { pos: p, neg: n, forward: false };
  }

  return undefined;
}

/**
 * Strictly SYNTACTIC equality of two big-op bounds: same operator and operand
 * shape, symbols compared by NAME, number literals by value. Unlike `isSame`
 * it never dereferences a symbol's assigned value.
 *
 * That distinction is load-bearing at canonicalization: `isSame` follows a
 * symbol's value when comparing a symbol against a non-symbol, so with
 * `a := 5` it reports `Σ_{i=a}^{5}` degenerate and the fold is baked into the
 * canonical form PERMANENTLY — a later `a := 3` cannot undo it. Canonical form
 * must not depend on the values symbols happen to hold.
 *
 * Anything that is not a symbol, number literal or function expression
 * compares false (conservative: "not provably the same point").
 */
function sameBoundStructure(a: Expression, b: Expression): boolean {
  if (a === b) return true;
  if (isSymbol(a) || isSymbol(b))
    return isSymbol(a) && isSymbol(b) && a.symbol === b.symbol;
  if (isNumber(a) || isNumber(b))
    return isNumber(a) && isNumber(b) && a.isSame(b);
  if (isFunction(a) && isFunction(b))
    return (
      a.operator === b.operator &&
      a.nops === b.nops &&
      a.ops.every((op, i) => sameBoundStructure(op, b.ops[i]))
    );
  return false;
}

/**
 * A big operator is DEGENERATE when its lower and upper bounds are the same
 * point (`Σ_{i=a}^{a}`): the domain is the single point `i = a`, so the
 * operator has exactly one term — no enumeration required, even when `a` is
 * symbolic.
 *
 * `structural` selects how "the same" is decided, and the two callers differ:
 *   - canonicalization (`isVacuousIndexingSet`) passes `true` and gets the
 *     purely syntactic `sameBoundStructure` — a canonical form may not depend
 *     on the values symbols currently hold;
 *   - evaluation (`degenerateBigOpTerm`) passes `false` and gets `isSame`,
 *     which follows those values: reading them is exactly what evaluate does.
 *
 * Declines when the bound is not provably a point: `±∞` and `NaN` bounds keep
 * whatever behavior they already had (`Σ_{i=∞}^{∞}` is an infinite-domain
 * question, not a one-term one). An invalid bound (an error expression) is not
 * a point either. Neither is an IMPURE one: two occurrences of
 * `RandomInteger(1, 6)` look alike but are independent draws, so a
 * same-spelling test would read two different endpoints as one. A FREE bound
 * (`d`) IS treated as a point, consistent with the engine's other
 * generic-symbol folds (`x/x → 1`).
 *
 * A `Nothing` bound is not a point either. `Limits(k, Nothing, Nothing)` is
 * the clause of a sum or product written with no bounds (`\sum_k x^k`): it
 * runs over the default domain, not over a single point, even though its two
 * bounds are the same symbol.
 */
function isDegenerateBounds(
  lower: Expression | undefined,
  upper: Expression | undefined,
  structural: boolean
): boolean {
  if (!lower || !upper) return false;
  if (isSymbol(lower, 'Nothing') || isSymbol(upper, 'Nothing')) return false;
  if (lower.isNaN === true || upper.isNaN === true) return false;
  if (lower.isInfinity === true || upper.isInfinity === true) return false;
  if (!lower.isValid || !upper.isValid) return false;
  if (!lower.isPure || !upper.isPure) return false;
  // A bound that may not be a number is not a point: with `x: number |
  // string`, `Sum(1, Limits(n, x, x))` folded to 1 even when `x` is a string.
  if (boundMayNotBeNumber(lower) || boundMayNotBeNumber(upper)) return false;
  return structural ? sameBoundStructure(lower, upper) : lower.isSame(upper);
}

/**
 * `degenerateBigOpTerm` recognized a degenerate operator but declined its
 * one-term substitution as capture-unsafe.
 *
 * Distinct from `undefined` ("not degenerate, carry on") because the callers'
 * next move is the symbolic closed forms, and those substitute the bound for
 * the index with NO capture guard of their own
 * (`symbolicSumClosedForm`/`symbolicProductClosedForm`), and `subs` does not
 * rename a capturing binder in the cases that `subsIfCaptureFree()`
 * (`boxed-expression/subs-capture-mode.ts`) lists. On this sentinel the
 * caller keeps the expression symbolic, so a degenerate operator that this
 * guard declines is not given a value by another route.
 */
export const DEGENERATE_CAPTURE_UNSAFE = Symbol('degenerate-capture-unsafe');

/**
 * Reduce a degenerate big operator (`Σ_{i=a}^{a} f(i)`, `Π_{i=a}^{a} f(i)`) to
 * its single term `f(a)`, for a bound `a` the domain classifier could not
 * enumerate (a free symbol, e.g. `Σ_{i=x}^{x} i² = x²`). One point needs no
 * enumeration, so this runs ahead of the closed-form attempts on the
 * `'symbolic'` path.
 *
 * The index is substituted rather than ASSIGNED (as the numeric iteration in
 * `reduceBigOp` does): the index is declared `integer` by the `clause`
 * role of `Sum` and `Product`, so `ce.assign(i, x)` for a bound of
 * unknown type throws `TypeCompatibilityError` — a symbolic bound is exactly
 * the case that cannot go through the assign. The neighbouring symbolic
 * closed forms substitute for the same reason. `subs` replaces only the free
 * occurrences of the index, and renames an inner binder that would capture
 * a symbol of the bound, except in the cases that `subsIfCaptureFree()`
 * (`boxed-expression/subs-capture-mode.ts`) lists. The substitution is still
 * guarded the way lambda inlining is (`collectBinderNames`), which is
 * stricter: if any binder inside the body binds the index or a symbol of
 * the bound, decline and stay symbolic.
 *
 * Returns undefined (caller carries on) when the indexing set is not a
 * degenerate `Limits`, and `DEGENERATE_CAPTURE_UNSAFE` when it IS degenerate
 * but the substitution would not be capture-safe — see that sentinel for why
 * the two outcomes cannot share a return value.
 */
export function degenerateBigOpTerm(
  body: Expression | undefined,
  limits: Expression,
  numericApproximation: boolean | undefined
): Expression | typeof DEGENERATE_CAPTURE_UNSAFE | undefined {
  if (!body || !isFunction(limits, 'Limits') || limits.ops.length < 3)
    return undefined;
  const index = isSymbol(limits.op1) ? limits.op1.symbol : undefined;
  if (index === undefined) return undefined;
  const lower = limits.op2;
  // An index-less bounds pair (`Limits(Nothing, a, a)`) has no index to
  // substitute: its body is already the single term. So has a clause with no
  // index and no bounds (`Limits(Nothing, Nothing, Nothing)`), which
  // `isDegenerateBounds()` rejects because of its `Nothing` bounds. Reached on
  // the STRUCTURAL route (`ce.function('Sum', …, { form: 'structural' })`),
  // which bypasses `canonicalBigop` — and so its dropping of vacuous indexing
  // sets.
  const noBounds =
    isSymbol(lower, 'Nothing') && isSymbol(limits.op3, 'Nothing');
  if (index === 'Nothing' && noBounds)
    return body.evaluate({ numericApproximation });
  if (!isDegenerateBounds(lower, limits.op3, false)) return undefined;
  if (index === 'Nothing') return body.evaluate({ numericApproximation });

  const binders = collectBinderNames(body);
  if (binders.size > 0) {
    if (binders.has(index)) return DEGENERATE_CAPTURE_UNSAFE;
    for (const s of lower.symbols)
      if (binders.has(s)) return DEGENERATE_CAPTURE_UNSAFE;
  }

  return body.subs({ [index]: lower }).evaluate({ numericApproximation });
}

/** Whether `e` is, or holds at any depth, an infinite number literal. */
function holdsInfinity(e: Expression): boolean {
  return isNumber(e)
    ? e.isInfinity === true
    : isFunction(e) && e.ops.some(holdsInfinity);
}

/**
 * The difference `hi − lo` of the two ends of a telescoping sum. An infinity
 * minus a term that holds no infinity is that infinity (the sum diverges),
 * which `evaluate()` would not fold from the structural `Subtract`. The term
 * at the finite bound must be provably finite: a substitution at a finite
 * bound is returned unevaluated, so it can still be a pole (`Gamma(0)`), and
 * `∞ − pole` has no value. When it is not provably finite, the result is
 * `undefined` and the caller keeps the sum unevaluated.
 */
function telescopingDifference(
  hi: Expression,
  lo: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (isNumber(hi) && hi.isInfinity === true && !holdsInfinity(lo))
    return isProvablyFinite(lo) ? hi : undefined;
  if (isNumber(lo) && lo.isInfinity === true && !holdsInfinity(hi))
    return isProvablyFinite(hi) ? lo.neg() : undefined;
  // A term that tends to 0 at an infinite bound is not written as `− 0`.
  if (isNumber(lo) && lo.isSame(0)) return hi;
  if (isNumber(hi) && hi.isSame(0)) return lo.neg();
  return ce.function('Subtract', [hi, lo], { form: 'structural' });
}

/**
 * Whether `e` evaluates to something that is not known to be a pole, NaN, an
 * infinity, or an error. A term with a free symbol (`(x + 1)²`) has no known
 * finiteness (`isFinite` is `undefined`), and it must still pass, so only a
 * value known to be non-finite is refused: `Gamma(0)` evaluates to `~oo`.
 */
function isProvablyFinite(e: Expression): boolean {
  const v = e.evaluate();
  if (v.isNaN === true || v.isFinite === false) return false;
  return !holdsError(v);
}

function holdsError(e: Expression): boolean {
  return (
    e.operator === 'Error' ||
    (isSymbol(e) && e.symbol === 'Missing') ||
    (isFunction(e) && e.ops.some(holdsError))
  );
}

/**
 * `term` with the index replaced by `bound`, for a closed form that substitutes
 * a bound. At an infinite bound, the substitution is the limit of `term` only
 * when it folds to a number: `1/(k+1)` at `+∞` is `0`, and `(x+k+1)²` is `+∞`.
 * A result that still holds an infinity inside a larger expression (`x·∞`)
 * is not a limit, so the closed form is not used (`undefined`) and the caller
 * keeps the sum or product unevaluated (CE-142.1).
 */
function termAtBound(
  term: Expression,
  index: string,
  bound: Expression
): Expression | undefined {
  const value = term.subs({ [index]: bound });
  if (bound.isInfinity !== true) return value;
  const folded = value.evaluate();
  // A term that folds to a number with a value at the infinite bound is that
  // number (its limit): `−1/(x + 1 + ∞)` is `0`, and the closed form must not
  // keep the infinity in an unfolded quotient. A term that folds to
  // `NaN` (`(∞ + x)/(∞ + x + 1)` is `∞/∞`) has no limit by
  // substitution: its limit is read from the degrees of its numerator and
  // denominator when it is a rational function of the index.
  if (isNumber(folded)) {
    if (folded.isNaN !== true) return folded;
    return rationalLimitAtInfinity(term, index);
  }
  if (!holdsInfinity(folded)) return value;
  return rationalLimitAtInfinity(term, index);
}

/**
 * The limit of `term` as `index` tends to `+∞` or `−∞`, when `term` is a
 * rational function `p/q` of `index` whose denominator has a leading
 * coefficient that is an exact nonzero number. The other coefficients may be
 * symbolic. With `p` of degree `dp` and `q` of degree `dq`, the limit is `0`
 * when `dp < dq` and the ratio of the leading coefficients when `dp = dq`; it
 * is the same at both infinities. Undefined otherwise (`dp > dq`, where the
 * term grows without bound, or a term that is not rational in `index`).
 */
function rationalLimitAtInfinity(
  term: Expression,
  index: string
): Expression | undefined {
  const ce = term.engine;
  const parts = rationalPartsAsWritten(term);
  if (!parts) return undefined;
  const p = getPolynomialCoefficients(parts[0], index);
  const q = getPolynomialCoefficients(parts[1], index);
  if (!p || !q) return undefined;
  // The coefficients are evaluated, so that a coefficient such as `1 − 1` is
  // the literal `0` and is not taken as the leading one.
  const trim = (c: Expression[]): Expression[] => {
    const e = c.map((x) => x.evaluate());
    let n = e.length;
    while (n > 1 && isNumber(e[n - 1]) && e[n - 1].isSame(0)) n -= 1;
    return e.slice(0, n);
  };
  const pe = trim(p);
  const qe = trim(q);
  const ql = qe[qe.length - 1];
  if (!isNumber(ql) || !ql.isExact || ql.isSame(0)) return undefined;
  if (pe.length < qe.length) return ce.Zero;
  if (pe.length > qe.length) return undefined;
  const limit = ce.function('Divide', [pe[pe.length - 1], ql]).evaluate();
  return holdsInfinity(limit) || limit.isNaN === true ? undefined : limit;
}

/**
 * The method that asks for the closed form of a series.
 *   - `'evaluate'`: the closed forms of the geometric series and of the
 *     first-moment and logarithmic series are simplified, so that a radical
 *     ratio gives its simplest exact form (`Σ_{k≥0} (1/√2)ᵏ` is `2 + √2`,
 *     not `1/(1 − √2/2)`).
 *   - `'simplify'`: the closed form is a step of a simplification rule
 *     (`bigOpClosedForm()`), and a simplification rule must not call
 *     `simplify()`: a nested call starts a new recursion context that the
 *     guards of the outer call do not see. The closed form is evaluated
 *     instead. The outer `simplify()` then reduces a closed form with no
 *     condition (`1/(1 − √2/2)` to `2 + √2`), but it does not reduce the
 *     value inside the `If` that holds the condition `|r| < 1`: without the
 *     evaluation, `Σ_k x^(k−1)` gave `If(|x| < 1, (x·(1/x))/(1 − x))`.
 */
type SeriesClosedFormCaller = 'evaluate' | 'simplify';

/** The closed form `value` of a series, simplified when the caller is
 * `'evaluate'`, and evaluated when it is `'simplify'`
 * (`SeriesClosedFormCaller`). */
function simplifiedClosedForm(
  value: Expression,
  caller: SeriesClosedFormCaller
): Expression {
  return caller === 'evaluate' ? value.simplify() : value.evaluate();
}

/**
 * Attempt a symbolic closed form for `Sum(body, [index, lower, upper])` when the
 * domain is symbolic (free bounds or a body with free variables beyond the
 * index). Handles:
 *   - telescoping sums `Σ_{k=a}^{b} (g(k+1) − g(k)) = g(b+1) − g(a)` (and the
 *     mirror orientation);
 *   - the geometric series `Σ_{k=n₀}^∞ c·rᵏ` in a free ratio `r` (infinite upper
 *     bound), emitting `If(|r| < 1, c·r^{n₀}/(1 − r))`, and the named series
 *     in a free variable (`Σ xᵏ/k`).
 * `caller` tells which method asks for the closed form
 * (`SeriesClosedFormCaller`).
 * Returns undefined when no closed form applies (caller keeps it symbolic).
 */
export function symbolicSumClosedForm(
  body: Expression | undefined,
  limits: Expression,
  ce: ComputeEngine,
  caller: SeriesClosedFormCaller = 'evaluate'
): Expression | undefined {
  if (!body || !isFunction(limits, 'Limits')) return undefined;
  const index = isSymbol(limits.op1) ? limits.op1.symbol : undefined;
  const lower = limits.op2;
  const upper = limits.op3;
  if (!index || !lower || !upper) return undefined;
  body = foldZeroProducts(body, [index]);
  // A `Nothing` bound is not a value, and the closed forms below substitute
  // the bounds into the body, so such a sum stays symbolic. The `Sum`
  // handlers put the default bounds 1 and +∞ in place of a clause with no
  // bounds before they call this (`withDefaultBigOpBounds()`), and they keep
  // a clause with one bound unevaluated, so this test only guards other
  // callers.
  if (isSymbol(lower, 'Nothing') || isSymbol(upper, 'Nothing'))
    return undefined;
  // A bound that may not be a number (`boundMayNotBeNumber()`) is not
  // substituted either: its value may be a string or a tuple.
  if (boundMayNotBeNumber(lower) || boundMayNotBeNumber(upper))
    return undefined;
  if (body.isSame(0)) return ce.Zero;
  // A bound proved not to be an integer is not substituted: the enumeration
  // rounds it down, and the closed form would not (`boundIsNotInteger()`).
  if (boundIsNotInteger(lower) || boundIsNotInteger(upper)) return undefined;

  // Geometric series `Σ_{k=n₀}^∞ c·rᵏ` in a free ratio (infinite upper
  // bound), and the named families that admit a free variable (exponential
  // `Σ xᵏ/k!`, first-moment `Σ k·xᵏ`, logarithmic `Σ xᵏ/k`).
  // Under the caller `'simplify'`, a body that holds an operator with a scope
  // of its own gets no geometric or named closed form: these closed forms
  // evaluate the factors of the body that do not depend on the index, which
  // computes such an operator (see `bigOpClosedForm()`).
  if (
    upper.isInfinity === true &&
    upper.isPositive === true &&
    !(caller === 'simplify' && holdsScopedOperator(body))
  ) {
    const geo =
      geometricSumClosedForm(body, index, lower, ce, caller) ??
      namedSeriesClosedForm(body, index, lower, ce, caller);
    if (geo) return geo;
  }

  const tele = telescopingParts(body, index, ce);
  if (tele) {
    const { pos, neg, forward } = tele;
    // Build a structural `Subtract` so the closed form stays readable
    // (`g(b+1) − g(a)`) instead of folding to `Add(g(b+1), Negate(g(a)))`.
    if (forward) {
      // Σ (t(k+1) − t(k)) = t(b+1) − t(a), where t = neg (so pos = t(k+1)).
      const hi = termAtBound(pos, index, upper);
      const lo = termAtBound(neg, index, lower);
      if (hi === undefined || lo === undefined) return undefined;
      return telescopingDifference(hi, lo, ce);
    }
    // Σ (t(k) − t(k+1)) = t(a) − t(b+1), where t = pos (so neg = t(k+1)).
    const hi = termAtBound(pos, index, lower);
    const lo = termAtBound(neg, index, upper);
    if (hi === undefined || lo === undefined) return undefined;
    return telescopingDifference(hi, lo, ce);
  }

  return undefined;
}

/** Whether `e` holds, at any depth, a call of a function defined with a
 * body (`f(t) := a^t`), whose evaluation reads the expressions of that
 * body. */
function callsFunctionWithBody(e: Expression): boolean {
  if (!isFunction(e)) return false;
  if (e.operatorDefinition?.lambda !== undefined) return true;
  return e.ops.some(callsFunctionWithBody);
}

/** Whether `e` holds, at any depth, an operator with a scope of its own
 * (`Sum`, `Product`, `Integrate`, a function literal). */
function holdsScopedOperator(e: Expression): boolean {
  if (!isFunction(e)) return false;
  return e.isScoped || e.ops.some(holdsScopedOperator);
}

/**
 * The closed form of a `Sum` or a `Product` with one `Limits` clause, for
 * `simplify()`. It uses the closed forms that the exact `evaluate()` uses, so
 * that the two methods agree:
 *   - a sum over a symbolic domain (a free bound, or a body with a free
 *     variable other than the index): the closed forms of
 *     `symbolicSumClosedForm()`, the telescoping sums
 *     (`Σ_{k=1}^{n} (1/(k+x) − 1/(k+x+1)) = 1/(x+1) − 1/(n+x+1)`) and the
 *     geometric and named series in a free variable
 *     (`Σ_{k≥0} xᵏ = If(|x| < 1, 1/(1 − x))`);
 *   - a sum over an infinite domain with a body that has no free variable:
 *     the closed forms of `infiniteSumClosedForm()`
 *     (`Σ_{k≥1} 1/k² = π²/6`);
 *   - a product over a symbolic domain: the closed forms of
 *     `symbolicProductClosedForm()` (`Π_{k=1}^{n} k = n!`, the telescoping
 *     products);
 *   - a product over an infinite domain with a body that has no free
 *     variable: the known products (`Π_{k≥1} (1 + 1/k²) = sinh(π)/π`), and
 *     the limit 0 or ±∞ of a product that does not converge to a finite
 *     nonzero value (`Π_{k≥1} k/(k+1) = 0`).
 *
 * The sum closed forms are asked for with the caller `'simplify'`
 * (`SeriesClosedFormCaller`): they do not call `simplify()`, which a
 * simplification rule must not call, and give a canonical form that the
 * outer `simplify()` reduces. The value `±∞` of a divergent sum
 * (`divergentInfiniteSum()`, `Σ_{k≥1} 1/k = +∞` under `evaluate()`) is not
 * used: its proof computes a symbolic limit, which calls `simplify()`.
 * `simplify()` keeps such a sum as written.
 *
 * Returns undefined, and `simplify()` keeps the operator as written, when:
 *   - the operator has more than one indexing clause, or a clause with one
 *     bound only (which has no value);
 *   - the two bounds are the same point: `evaluate()` substitutes the bound
 *     into the body only when no binder in the body can capture a symbol of
 *     the bound, and the closed forms do not check this;
 *   - the operator holds a symbol with an assigned value, other than its
 *     index: `simplify()` does not read values (`assignedVariableNames()`),
 *     and the closed forms evaluate the term at an infinite bound, which
 *     reads them. The test runs in the parent scope of the operator, where
 *     the closed forms read the values: public `simplify()` hides each
 *     assigned value in a scope of its own, but the scope of the operator
 *     has the original scope as its parent, not that one. The index is left
 *     out of the test: in the scope of the operator it is the operator's own
 *     variable, and a value of the same name outside is not read;
 *   - the operator calls a function that has a body (`f(t) := a^t`): the
 *     body can read an assigned value that the test above does not see,
 *     since it reads only the symbols of the operator;
 *   - the body or a bound is not pure. A body with a random draw has terms
 *     that are not the values of one function of the index, so they do not
 *     cancel, and a random bound put into the closed form in two places
 *     gives two independent draws. A call of a function whose purity is not
 *     known (an undeclared `f`) is not pure either, so
 *     `Σ_{k=a}^{b} (f(k+1) − f(k))` keeps its form, while `evaluate()` gives
 *     `f(b+1) − f(a)`;
 *   - the body of a sum holds an operator with a scope of its own (a `Sum`
 *     or an `Integrate`), and the closed form is a geometric or named
 *     series, or an infinite sum with no free variable. These closed forms
 *     evaluate the factors of the body that do not depend on the index, and
 *     the evaluation computes such an operator, which `evaluate()` of the
 *     outer sum keeps: `Σ_{k≥0} xᵏ · Σ_{j≥1} 1/j` gave
 *     `If(|x| < 1, +∞/(1 − x))`. The computation can also call `simplify()`
 *     (the proof that `Σ 1/j` diverges computes a symbolic limit). The
 *     telescoping sums are still used for such a body.
 *
 * A clause with no bounds runs over `1..+∞`, as under `evaluate()`
 * (`withDefaultBigOpBounds()`). The `Sum` and `Product` simplification rules
 * (`symbolic/simplify-sum.ts`, `symbolic/simplify-product.ts`) call this
 * function through `registerBigOpClosedForm()`, since `symbolic/` does not
 * import from `library/`.
 */
export function bigOpClosedForm(x: Expression): Expression | undefined {
  if (!isFunction(x) || x.nops !== 2) return undefined;
  const kind = x.operator;
  if (kind !== 'Sum' && kind !== 'Product') return undefined;
  const ce = x.engine;
  const body = x.op1;
  if (!isTransitivelyPure(body) || !isTransitivelyPure(x.op2)) return undefined;
  if (callsFunctionWithBody(x)) return undefined;
  const clause = x.op2;
  const index =
    isFunction(clause) && isSymbol(clause.op1) ? clause.op1.symbol : undefined;
  const outer = x.localScope?.parent ?? undefined;
  const assigned = ce._inScope(outer, () => assignedVariableNames(x));
  if (assigned.some((name) => name !== index)) return undefined;
  const [limits] = withDefaultBigOpBounds(ce, [x.op2]);
  if (!isFunction(limits, 'Limits') || hasOneSidedLimits([limits]))
    return undefined;
  if (isDegenerateBounds(limits.op2, limits.op3, false)) return undefined;
  const mode = classifyBigopDomain(body, [limits], ce);
  // The closed forms run in the scope of the operator, as under
  // `evaluate()`: the index of the body is bound in that scope, and the
  // telescoping test compares the body with a copy shifted by `k → k + 1`
  // whose index is boxed in the current scope. Outside the scope of the
  // operator, the two `k` are different symbols and the test fails.
  return ce._inScope(x.localScope, () => {
    if (kind === 'Sum') {
      if (mode === 'symbolic')
        return symbolicSumClosedForm(body, limits, ce, 'simplify');
      if (mode === 'numeric' && !holdsScopedOperator(body))
        return infiniteSumClosedForm(body, limits, ce, 'simplify');
      return undefined;
    }
    if (mode === 'symbolic') return symbolicProductClosedForm(body, limits, ce);
    if (mode === 'numeric')
      return (
        infiniteProductClosedForm(body, limits, ce) ??
        divergentInfiniteProduct(body, limits, ce)
      );
    return undefined;
  });
}

/**
 * Combine an expression into a single fraction `{ num, den }` without simplifying
 * (safe to call from evaluate). Handles `Divide`, `Negate`, `Add`, `Multiply`;
 * any other expression is returned as `expr / 1`.
 */
function asSingleFraction(
  expr: Expression,
  ce: ComputeEngine
): { num: Expression; den: Expression } {
  if (isFunction(expr, 'Divide')) return { num: expr.op1, den: expr.op2 };

  if (isFunction(expr, 'Negate')) {
    const f = asSingleFraction(expr.op1, ce);
    return { num: ce.function('Negate', [f.num]), den: f.den };
  }

  if (isFunction(expr, 'Add')) {
    let acc: { num: Expression; den: Expression } | undefined;
    for (const t of expr.ops) {
      const f = asSingleFraction(t, ce);
      if (!acc) acc = f;
      else {
        // n1/d1 + n2/d2 = (n1·d2 + n2·d1)/(d1·d2)
        acc = {
          num: ce.function('Add', [
            ce.function('Multiply', [acc.num, f.den]),
            ce.function('Multiply', [f.num, acc.den]),
          ]),
          den: ce.function('Multiply', [acc.den, f.den]),
        };
      }
    }
    if (acc) return acc;
  }

  if (isFunction(expr, 'Multiply')) {
    let num: Expression = ce.One;
    let den: Expression = ce.One;
    for (const t of expr.ops) {
      const f = asSingleFraction(t, ce);
      num = ce.function('Multiply', [num, f.num]);
      den = ce.function('Multiply', [den, f.den]);
    }
    return { num, den };
  }

  return { num: expr, den: ce.One };
}

/**
 * Attempt a symbolic closed form for `Product(body, [index, lower, upper])` when
 * the domain is symbolic (free bounds). Handles:
 *   - Π_{k=1}^{n} k = n!
 *   - the Wallis-like product Π_{k=a}^{n} (1 − 1/k²) = (a−1)(n+1)/(a·n)
 *   - telescoping products: Π_{k=a}^{b} h(k+1)/h(k) = h(b+1)/h(a)
 *     (and the mirror orientation Π h(k)/h(k+1) = h(a)/h(b+1)).
 * Returns undefined when no closed form applies (caller keeps it symbolic).
 */
export function symbolicProductClosedForm(
  body: Expression | undefined,
  limits: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!body || !isFunction(limits, 'Limits')) return undefined;
  const index = isSymbol(limits.op1) ? limits.op1.symbol : undefined;
  const lower = limits.op2;
  const upper = limits.op3;
  if (!index || !lower || !upper) return undefined;
  // A `Nothing` bound is not a value, and the closed forms below substitute
  // the bounds into the body, so such a product stays symbolic. The
  // `Product` handlers put the default bounds 1 and +∞ in place of a clause
  // with no bounds before they call this (`withDefaultBigOpBounds()`), and
  // they keep a clause with one bound unevaluated, so this test only guards
  // other callers.
  if (isSymbol(lower, 'Nothing') || isSymbol(upper, 'Nothing'))
    return undefined;
  // A bound that may not be a number (`boundMayNotBeNumber()`) is not
  // substituted either: `Π_{k=1}^{y} k = y!` with a tuple `y` gave a tuple,
  // since `Factorial` maps over a collection.
  if (boundMayNotBeNumber(lower) || boundMayNotBeNumber(upper))
    return undefined;
  // A bound proved not to be an integer is not substituted: the enumeration
  // rounds it down, and the closed form would not (`Π_{k=1}^{y} k = y!`
  // with `y: real` gave `Γ(3.5) ≈ 3.32` at `y = 2.5`, the enumeration `2`;
  // see `boundIsNotInteger()`).
  if (boundIsNotInteger(lower) || boundIsNotInteger(upper)) return undefined;

  // Π_{k=1}^{n} k = n!  (bare index, lower bound 1).
  if (isSymbol(body) && body.symbol === index && lower.isSame(1))
    return ce.function('Factorial', [upper]);

  const from =
    lower.isInteger && Number.isSafeInteger(lower.re) ? lower.re : -Infinity;

  // A float literal in the body, or a float lower bound (`k = 2.0`), makes
  // the closed form a float, as the other closed forms of this file do: a
  // numeric value through `asFloat` (`.N()` alone keeps an integer value
  // exact), and a symbolic form through float coefficients (`coefficient`),
  // since `asFloat` leaves a symbolic expression as it is.
  const inexact =
    hasInexactLiteral(body) || (isNumber(lower) && !lower.isExact);
  const result = (value: Expression): Expression =>
    inexact ? asFloat(value.N()) : value;
  const coefficient = (v: number): Expression =>
    inexact ? ce.number(ce._inexactNumericValue(v)) : ce.number(v);

  // Wallis-like product: Π_{k=a}^{n} (1 − 1/k²) = (a−1)(n+1)/(a·n). Each
  // factor is (k−1)(k+1)/k², the product of the two telescoping ratios
  // (k−1)/k and (k+1)/k, whose products from a to n are (a−1)/n and
  // (n+1)/a. The body is compared as a rational function, so `1 − 1/k²`,
  // `(k² − 1)/k²` and `(k−1)(k+1)/k²` are all recognized. The guard
  // `from >= 1` declines a lower bound that is not a positive integer: k = 0
  // is a pole of the body, and a symbolic lower bound could reach it.
  // Checked against the finite products: a = 2, n = 10 gives 11/20; a = 3,
  // n = 10 gives 11/15; a = 5, n = 7 gives 32/35; a = 1 gives 0, as the
  // first factor does. Mathematica gives the same closed form under
  // evaluation.
  if (from >= 1) {
    const wallis = ce.box([
      'Divide',
      ['Subtract', ['Square', ce.symbol(index)], 1],
      ['Square', ce.symbol(index)],
    ]);
    if (matchesRationalPattern(body, wallis, index, from)) {
      // From a = 1 the first factor is 0 (the folded form `0·(n+1)/n` would
      // keep the product open, since `n` is not known to be finite).
      if (from === 1) return result(ce.Zero);
      // The coefficients are built from the integer value of the lower
      // bound: a float bound `2.0` would leave `-1 + 2` unfolded.
      return result(
        ce.function('Divide', [
          ce.function('Multiply', [
            coefficient(from - 1),
            ce.function('Add', [upper, ce.One]),
          ]),
          ce.function('Multiply', [coefficient(from), upper]),
        ])
      );
    }
  }

  // Telescoping product: body = h(k+1)/h(k). The body is first reduced to
  // lowest terms when that is safe (`(k² + k)/k²` is `(k + 1)/k`), and the
  // shifted part is compared with the other as a rational function, so the
  // spelling of `h` does not matter.
  const reduced = reducedRationalBody(body, index, from);
  const parts = reduced ? rationalPartsAsWritten(reduced) : undefined;
  const { num, den } = parts
    ? { num: parts[0], den: parts[1] }
    : asSingleFraction(body, ce);
  // A body the reduction declined (impure, not rational, a pole in the
  // domain) is compared structurally only: the algebraic comparison
  // evaluates its operands.
  const same = (x: Expression, y: Expression): boolean =>
    parts ? sameRationalFunction(x, y, index) : x.isSame(y);
  if (new Set(num.unknowns).has(index) && new Set(den.unknowns).has(index)) {
    // forward: den shifted by k→k+1 equals num ⇒ body = h(k+1)/h(k), h = den.
    if (same(shiftIndex(den, index, ce), num)) {
      const hi = termAtBound(num, index, upper);
      const lo = termAtBound(den, index, lower);
      if (hi === undefined || lo === undefined) return undefined;
      // `∞/(x+1)` has the sign of `x + 1`: no value without it. `∞/0` is a
      // pole and `∞/(negative)` is `−∞`, so the divisor must be positive.
      if (
        upper.isInfinity === true &&
        !(isNumber(lo) && lo.isPositive === true)
      )
        return undefined;
      return result(ce.function('Divide', [hi, lo]));
    }
    // mirror: num shifted by k→k+1 equals den ⇒ body = h(k)/h(k+1), h = num.
    if (same(shiftIndex(num, index, ce), den)) {
      const hi = termAtBound(num, index, lower);
      const lo = termAtBound(den, index, upper);
      if (hi === undefined || lo === undefined) return undefined;
      // An infinite numerator needs a positive divisor (see above), and an
      // infinite divisor needs a numerator that is provably finite (not a pole).
      if (
        isNumber(hi) &&
        hi.isInfinity === true &&
        !(isNumber(lo) && lo.isPositive === true)
      )
        return undefined;
      if (isNumber(lo) && lo.isInfinity === true && !isProvablyFinite(hi))
        return undefined;
      return result(ce.function('Divide', [hi, lo]));
    }
  }

  return undefined;
}

/**
 * The telescoping closed form of `Product(body, [index, lower, upper])`,
 * evaluated, when the bounds have exact integer values with `lower < upper`
 * and the body has a free variable other than the index:
 * `Π_{n=1}^{1000} (x + n + 1)/(x + n) = (x + 1001)/(x + 1)`.
 *
 * Such a product has a finite domain, so `evaluate()` multiplies its terms
 * one by one. The fold does not cancel a factor of one term against a factor
 * of the next, so the product above became a quotient of two polynomials of
 * degree 1000 and took minutes. The closed form gives the same rational
 * function, reduced. It comes from `symbolicProductClosedForm()`, which
 * compares the body with a copy shifted by `index → index + 1`, and which
 * returns undefined when the body does not telescope.
 *
 * Returns undefined, and the terms are multiplied, when:
 *   - the body has no free variable other than the index: the terms are
 *     numbers, and their exact product is cheap;
 *   - the range has one term or none: the empty product is 1, which the
 *     closed form does not give;
 *   - the body is not pure (a random draw), or calls a function that has a
 *     body: the terms are not the values of one function of the index, or
 *     the function can read an assigned value, so they need not cancel;
 *   - the body is not a rational function of the index, or the denominator
 *     of a term can be zero for every value of the free variables (see
 *     the test below).
 */
export function finiteTelescopingProduct(
  body: Expression | undefined,
  limits: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!body || !isFunction(limits, 'Limits') || limits.nops !== 3)
    return undefined;
  const index = isSymbol(limits.op1) ? limits.op1.symbol : undefined;
  if (!index) return undefined;
  body = foldZeroProducts(body, [index]);
  // A bound that is not a number literal (a symbol with a value, `2 + 3`)
  // is read through its exact value, as the fold reads it.
  const integer = (bound: Expression): number | undefined => {
    const b = isNumber(bound) || !bound.isPure ? bound : bound.evaluate();
    return isNumber(b) && b.isExact && b.isInteger && Number.isSafeInteger(b.re)
      ? b.re
      : undefined;
  };
  const lower = integer(limits.op2);
  const upper = integer(limits.op3);
  if (lower === undefined || upper === undefined || lower >= upper)
    return undefined;
  const free = body.unknowns.filter((name) => name !== index);
  if (free.length === 0) return undefined;
  if (!isTransitivelyPure(body) || callsFunctionWithBody(body))
    return undefined;
  // A term whose denominator is zero for every value of the free variables
  // has no value, and neither has the product, but the closed form can have
  // one: `Π_{n=-1}^{2} x(n+1)/(x·n)` is undefined at `n = 0`, and
  // `h(3)/h(-1)` with `h(n) = x·n` is `-3`. The denominator is read with a
  // sample number in place of each free variable. When it has no integer
  // root at or above the lower bound for this sample, no denominator of a
  // term is zero for every value of the free variables. Otherwise (a root,
  // or a root that is not known), or when the body is not a rational
  // function of the index with such coefficients, the terms are multiplied.
  const parts = rationalPartsAsWritten(body);
  if (!parts) return undefined;
  const sample = parts[1].subs(
    Object.fromEntries(
      free.map((name, i) => [name, ce.number(0.5772156649 + i / 7)])
    )
  );
  const coefficients = machineCoefficients(sample, index);
  if (!coefficients || hasIntegerRootFrom(coefficients, lower) !== false)
    return undefined;
  // The closed form gets the bounds as integer literals, since it puts them
  // into the body. It is built by substitution and is not evaluated, so it
  // is evaluated here: the fold evaluates each term, which reads the value of
  // an assigned symbol of the body (`a` in `(x + a + n + 1)/(x + a + n)`).
  const literalLimits = ce._fn('Limits', [
    limits.op1,
    ce.number(lower),
    ce.number(upper),
  ]);
  return symbolicProductClosedForm(body, literalLimits, ce)?.evaluate();
}

/**
 * Reformat an evaluated closed form so a rational multiple of a symbolic factor
 * reads as a fraction: `Multiply(Rational(p, q), R)` → `Divide(p·R, q)` (and
 * `Divide(R, q)` when `p = 1`). Mirrors the readability intent of the
 * telescoping `Subtract` above (`π²/6` instead of `(1/6)·π²`). Any other shape
 * is returned unchanged.
 */
function asReadableFraction(z: Expression, ce: ComputeEngine): Expression {
  if (!isFunction(z, 'Multiply')) return z;
  let coeff: Expression | undefined;
  const rest: Expression[] = [];
  for (const op of z.ops) {
    if (coeff === undefined && isNumber(op) && !op.isComplex) coeff = op;
    else rest.push(op);
  }
  if (coeff === undefined || rest.length === 0) return z;
  const [num, den] = coeff.numeratorDenominator;
  if (den.isSame(1)) return z;
  const restExpr =
    rest.length === 1
      ? rest[0]
      : ce.function('Multiply', rest, { form: 'structural' });
  const numExpr = num.isSame(1)
    ? restExpr
    : ce.function('Multiply', [num, restExpr], { form: 'structural' });
  return ce.function('Divide', [numExpr, den], { form: 'structural' });
}

/**
 * Closed form of a p-series term `Σ_{k=a}^∞ k^{-s}` for an exact real `s > 1`
 * and a positive integer lower bound `a`. Uses
 * `ζ(s) − Σ_{k=1}^{a−1} k^{-s}`. Even integer `s` reduce to a `π`-power
 * fraction (`ζ(2) = π²/6`); odd `s ≥ 3` stay as `Zeta(s)`.
 */
function pSeriesClosedForm(
  body: Expression,
  index: string,
  lower: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!lower.isInteger || lower.isPositive !== true) return undefined;
  const lowerValue = lower.re;
  if (!Number.isSafeInteger(lowerValue) || lowerValue > 10_000)
    return undefined;
  if (!isFunction(body, 'Power')) return undefined;
  const base = body.op1;
  const exp = body.op2;
  if (!(isSymbol(base) && base.symbol === index)) return undefined;
  if (!isNumber(exp) || exp.isComplex) return undefined;
  const r = exp.re;
  // s = −exp must be a real > 1 for absolute convergence (s = 1 is the
  // harmonic/ζ(1) pole; s ≤ 1 diverges).
  if (!(Number.isFinite(r) && r < -1)) return undefined;
  const s = exp.neg();
  const z = ce.function('Zeta', [s]).evaluate();
  if (lowerValue === 1) return asReadableFraction(z, ce);

  const terms: Expression[] = [z];
  for (let k = 1; k < lowerValue; k++)
    terms.push(
      body
        .subs({ [index]: k })
        .evaluate()
        .neg()
    );
  return asReadableFraction(ce.function('Add', terms).evaluate(), ce);
}

/**
 * Closed form of a geometric series `Σ_{k=n₀}^∞ c·rᵏ = c·r^{n₀}/(1 − r)`, valid
 * for `|r| < 1` (conditional-values design, Phase 3a). `r` must be free of the
 * index `k`; `n₀` is an integer-literal lower bound; an index-free constant
 * factor `c` is allowed (`c·rᵏ`).
 *
 * The convergence condition `|r| < 1` is routed through the `conditionalValue`
 * chokepoint:
 *   - numeric `r` with `|r| < 1`  → the bare exact value (per the exactness
 *     contract: `Σ(1/2)ᵏ → 2`, not `2.`);
 *   - numeric `r` with `|r| ≥ 1`  → `undefined` (decidable-divergent: caller
 *     keeps the sum symbolic, mirroring the p-series entry);
 *   - symbolic `r`                → `If(|r| < 1, c·r^{n₀}/(1 − r))`.
 *
 * Scope is deliberately just this family: no x-dependent ratios (`Σ n·xⁿ`),
 * symbolic start indices, or derivative-of-geometric shapes.
 */
function geometricSumClosedForm(
  body: Expression,
  index: string,
  lower: Expression,
  ce: ComputeEngine,
  caller: SeriesClosedFormCaller
): Expression | undefined {
  if (!lower.isInteger) return undefined;
  const n0 = lower.re;
  if (!Number.isSafeInteger(n0)) return undefined;

  // Separate an optional index-free constant factor `c` from the `rᵏ` power.
  let coeff: Expression = ce.One;
  let power: Expression = body;
  if (isFunction(body, 'Multiply')) {
    const consts: Expression[] = [];
    const varying: Expression[] = [];
    for (const f of body.ops) (f.has(index) ? varying : consts).push(f);
    if (varying.length !== 1) return undefined;
    power = varying[0];
    if (consts.length > 0) coeff = ce.function('Multiply', consts);
  }

  if (!isFunction(power, 'Power')) return undefined;
  const base = power.op1;
  const exp = power.op2;
  // The exponent must be the summation index, and the ratio free of it. A
  // NEGATED index is the reciprocal ratio: `2^(−k)`, the canonical form of
  // `1/2^k`, is `(1/2)^k` (it was not recognized, so `Σ 2^(−k)` stayed
  // symbolic while `Σ (1/2)^k` was 2).
  const isIndex = (e: Expression): boolean => isSymbol(e) && e.symbol === index;
  const negatedIndex =
    (isFunction(exp, 'Negate') && isIndex(exp.op1)) ||
    (isFunction(exp, 'Multiply') &&
      exp.nops === 2 &&
      exp.op1.isSame(-1) &&
      isIndex(exp.op2));
  if (!isIndex(exp) && !negatedIndex) return undefined;
  if (base.has(index)) return undefined;
  const r = negatedIndex
    ? ce.function('Divide', [ce.One, base]).evaluate()
    : base;
  return geometricValue(coeff, r, n0, ce, caller);
}

/**
 * The value of the geometric series `Σ_{k=n₀}^∞ c·rᵏ = c·r^{n₀}/(1 − r)`,
 * guarded by `|r| < 1` through the `conditionalValue` chokepoint: the bare
 * value for a numeric ratio inside the unit disk, undefined for a numeric
 * ratio outside it (the caller keeps the sum symbolic), and a restriction for a
 * symbolic ratio.
 */
function geometricValue(
  coeff: Expression,
  r: Expression,
  n0: number,
  ce: ComputeEngine,
  caller: SeriesClosedFormCaller
): Expression | undefined {
  const rPow = n0 === 0 ? ce.One : ce.function('Power', [r, ce.number(n0)]);
  const numerator = coeff.isSame(1)
    ? rPow
    : rPow.isSame(1)
      ? coeff
      : ce.function('Multiply', [coeff, rPow]);
  // Under `evaluate()`, the quotient is simplified, so that a radical ratio
  // gives its simplest exact form (`Σ(1/√2)ᵏ → 2 + √2`, not
  // `1/(1 − √2/2)`); a symbolic ratio keeps the readable `1/(1 − r)`.
  const value = simplifiedClosedForm(
    ce.function('Divide', [numerator, ce.function('Subtract', [ce.One, r])]),
    caller
  );

  const guard = ce.function('Less', [ce.function('Abs', [r]), ce.One]);
  return conditionalValue(ce, value, guard) ?? undefined;
}

/**
 * Multiplicative decomposition of a series body `f(k)` into the features the
 * named-series recognizers dispatch on. The body is flattened across
 * `Divide`/`Multiply`/`Negate`/integer-`Power` into factors, each classified
 * as one of:
 *   - an index-free constant (folded into `coeff`),
 *   - a geometric factor `rᵏ` or `r^(k+m)` (`m` an integer literal; `r^m`
 *     folds into `coeff`, `r` accumulates into `ratio` — a denominator
 *     `1/rᵏ` contributes ratio `1/r`),
 *   - a power of the bare index `k^p` (`kPower` accumulates signed `p`),
 *   - a denominator factor `(2k + b)^s` with integer `b`, `s ≥ 1` (`linear`),
 *   - a denominator `k!` (`factorialDen`).
 * Any other factor makes the decomposition fail (`undefined`).
 */
type SeriesBodyParts = {
  coeff: Expression;
  ratio: Expression | undefined;
  kPower: number;
  linear: { b: number; s: number } | undefined;
  factorialDen: boolean;
};

function decomposeSeriesBody(
  body: Expression,
  index: string,
  ce: ComputeEngine
): SeriesBodyParts | undefined {
  const coeffNum: Expression[] = [];
  const coeffDen: Expression[] = [];
  const ratioNum: Expression[] = [];
  const ratioDen: Expression[] = [];
  let kPower = 0;
  let linear: { b: number; s: number } | undefined = undefined;
  let factorialDen = false;

  // `expr` is the exponent of a geometric factor: `±k` or `±k + m` (integer
  // literal `m`). Returns the sign of the index and `m`, or undefined if
  // not of that shape. A negated index is the reciprocal ratio: `2^(−k−1)`,
  // the canonical form of `1/2^(k+1)`, is `(1/2)·(1/2)^k`.
  const geometricShift = (
    expr: Expression
  ): { sign: 1 | -1; m: number } | undefined => {
    const signedIndex = (e: Expression): 1 | -1 | undefined => {
      if (isSymbol(e) && e.symbol === index) return 1;
      if (isFunction(e, 'Negate') && isSymbol(e.op1) && e.op1.symbol === index)
        return -1;
      if (
        isFunction(e, 'Multiply') &&
        e.nops === 2 &&
        e.op1.isSame(-1) &&
        isSymbol(e.op2) &&
        e.op2.symbol === index
      )
        return -1;
      return undefined;
    };
    const bare = signedIndex(expr);
    if (bare !== undefined) return { sign: bare, m: 0 };
    if (isFunction(expr, 'Add') && expr.nops === 2) {
      for (const [a, b] of [
        [expr.op1, expr.op2],
        [expr.op2, expr.op1],
      ] as const) {
        const sign = signedIndex(a);
        if (sign !== undefined && isNumber(b) && b.isInteger)
          return { sign, m: b.re };
      }
    }
    return undefined;
  };

  // `2k + b` with integer literal `b` → `b`.
  const oddLinearShift = (expr: Expression): number | undefined => {
    if (!isFunction(expr, 'Add') || expr.nops !== 2) return undefined;
    for (const [t, other] of [
      [expr.op1, expr.op2],
      [expr.op2, expr.op1],
    ] as const) {
      if (
        isFunction(t, 'Multiply') &&
        t.nops === 2 &&
        t.op1.isSame(2) &&
        isSymbol(t.op2) &&
        t.op2.symbol === index &&
        isNumber(other) &&
        other.isInteger
      )
        return other.re;
    }
    return undefined;
  };

  // `inDen`: this factor sits in the denominator.
  const addFactor = (f: Expression, inDen: boolean): boolean => {
    // A library constant that has the name of the index is a coefficient.
    if (!f.has(index) || isQualifiedName(f)) {
      (inDen ? coeffDen : coeffNum).push(f);
      return true;
    }
    if (isSymbol(f) && f.symbol === index) {
      kPower += inDen ? -1 : 1;
      return true;
    }
    if (isFunction(f, 'Negate')) {
      coeffNum.push(ce.NegativeOne);
      return addFactor(f.op1, inDen);
    }
    if (isFunction(f, 'Factorial')) {
      if (!inDen || factorialDen) return false;
      if (!(isSymbol(f.op1) && f.op1.symbol === index)) return false;
      factorialDen = true;
      return true;
    }
    // `Γ(k + 1)` is `k!`.
    if (isFunction(f, 'Gamma')) {
      if (!inDen || factorialDen) return false;
      if (!ce.box(['Add', ce.symbol(index), 1]).isSame(f.op1)) return false;
      factorialDen = true;
      return true;
    }
    // A bare linear `2k + b` denominator is `(2k + b)^1` (the s = 1 case,
    // e.g. the Leibniz series `Σ (−1)ᵏ/(2k+1)`).
    if (inDen) {
      const b = oddLinearShift(f);
      if (b !== undefined) {
        if (linear !== undefined) return false;
        linear = { b, s: 1 };
        return true;
      }
    }
    if (isFunction(f, 'Divide'))
      return addFactor(f.op1, inDen) && addFactor(f.op2, !inDen);
    if (isFunction(f, 'Multiply'))
      return f.ops.every((op) => addFactor(op, inDen));
    if (isFunction(f, 'Power')) {
      const base = f.op1;
      const exp = f.op2;
      // Geometric factor r^(±k+m), index-free base.
      if (!base.has(index)) {
        const shift = geometricShift(exp);
        if (shift === undefined) return false;
        const { sign, m } = shift;
        const reciprocal = sign < 0 !== inDen;
        (reciprocal ? ratioDen : ratioNum).push(base);
        if (m !== 0)
          (inDen ? coeffDen : coeffNum).push(
            ce.function('Power', [base, ce.number(m)])
          );
        return true;
      }
      // Index-dependent base with integer-literal exponent.
      if (!(isNumber(exp) && exp.isInteger)) return false;
      const p = exp.re;
      if (!Number.isSafeInteger(p)) return false;
      if (isSymbol(base) && base.symbol === index) {
        kPower += inDen ? -p : p;
        return true;
      }
      const b = oddLinearShift(base);
      if (b !== undefined) {
        // Only a single denominator factor (2k + b)^s is recognized.
        const s = inDen ? p : -p;
        if (s < 1 || linear !== undefined) return false;
        linear = { b, s };
        return true;
      }
      return false;
    }
    return false;
  };

  if (!addFactor(body, false)) return undefined;

  const build = (nums: Expression[], dens: Expression[]): Expression => {
    const num =
      nums.length === 0
        ? ce.One
        : nums.length === 1
          ? nums[0]
          : ce.function('Multiply', nums);
    if (dens.length === 0) return num;
    const den = dens.length === 1 ? dens[0] : ce.function('Multiply', dens);
    return ce.function('Divide', [num, den]);
  };

  const coeff = build(coeffNum, coeffDen).evaluate();
  const ratio =
    ratioNum.length === 0 && ratioDen.length === 0
      ? undefined
      : build(ratioNum, ratioDen).evaluate();
  return { coeff, ratio, kPower, linear, factorialDen };
}

/** `expr` is exactly the integer literal −1. */
function isNegativeOne(expr: Expression | undefined): boolean {
  return expr !== undefined && isNumber(expr) && expr.isSame(-1);
}

/** Largest moment `n` and lower bound expanded by `touchardSeries()`. */
const TOUCHARD_LIMIT = 200;

/**
 * `Σ_{k=a}^∞ c·kⁿ·rᵏ/k! = c·(eʳ·Tₙ(r) − Σ_{k=1}^{a−1} kⁿ·rᵏ/k!)` for an integer
 * `n ≥ 1`: the Touchard polynomial `Tₙ(r) = Σⱼ S(n, j)·rʲ` (Stirling numbers of
 * the second kind) is the exponential generating function of the moments, and
 * `r = 1` is Dobiński's formula `Σ kⁿ/k! = e·Bₙ` (`Bₙ` the Bell number,
 * `Σ k³/k! = 5e`). The `k = 0` term is 0 for `n ≥ 1`. The sum is entire in `r`,
 * so there is no convergence guard. Past `TOUCHARD_LIMIT` the sum is not expanded.
 */
function touchardSeries(
  coeff: Expression,
  ratio: Expression | undefined,
  n: number,
  a: number,
  ce: ComputeEngine
): Expression | undefined {
  if (n > TOUCHARD_LIMIT || a > TOUCHARD_LIMIT) return undefined;
  const r = ratio ?? ce.One;

  // Stirling numbers S(n, j), j = 0..n, by S(m, j) = j·S(m−1, j) + S(m−1, j−1).
  let row: bigint[] = [1n];
  for (let m = 1; m <= n; m++) {
    const next: bigint[] = new Array<bigint>(m + 1).fill(0n);
    for (let j = 1; j <= m; j++)
      next[j] = BigInt(j) * (row[j] ?? 0n) + (row[j - 1] ?? 0n);
    row = next;
  }
  const poly = ce.function(
    'Add',
    row.map((s, j) =>
      j === 0 || s === 0n
        ? ce.Zero
        : ce.function('Multiply', [
            ce.number(s),
            ce.function('Power', [r, ce.number(j)]),
          ])
    )
  );
  const terms: Expression[] = [
    ce.function('Multiply', [ce.function('Exp', [r]), poly]),
  ];
  // The terms below the lower bound: k^n·r^k/k! for k = 1..a−1.
  for (let k = 1, fact = 1n; k < a; k++) {
    fact *= BigInt(k);
    terms.push(
      ce
        .function('Divide', [
          ce.function('Multiply', [
            ce.number(BigInt(k) ** BigInt(n)),
            ce.function('Power', [r, ce.number(k)]),
          ]),
          ce.number(fact),
        ])
        .evaluate()
        .neg()
    );
  }
  const value = ce.function('Add', terms).evaluate();
  return coeff.isSame(1)
    ? value
    : asReadableFraction(
        ce.function('Multiply', [coeff, value]).evaluate(),
        ce
      );
}

/**
 * Closed forms for the named series families beyond the plain p-series and
 * geometric entries (each identity numerically verified — see
 * `test/compute-engine/calculus/infinite-series.test.ts`):
 *
 *   - alternating p-series `Σ_{k=1}^∞ (−1)^{k+m}/k^s = ±η(s)` with
 *     `η(1) = ln 2`, `η(s) = (1 − 2^{1−s})·ζ(s)` for `s > 1`;
 *   - odd p-series `Σ (2k+b)^{−s} = λ(s) = (1 − 2^{−s})·ζ(s)` for `s > 1`,
 *     when the odd denominators start at 1 (`2·lower + b = 1`);
 *   - Dirichlet beta `Σ (−1)^{k+m}/(2k+b)^s = ±β(s)` for
 *     `s ∈ {1, 2, 3, 5}`: `β(1) = π/4`, `β(2) = G` (Catalan),
 *     `β(3) = π³/32`, `β(5) = 5π⁵/1536`;
 *   - exponential series `Σ_{k=a}^∞ c·rᵏ/k! = c·(e^r − Σ_{j<a} r^j/j!)`
 *     (entire — no convergence guard; symbolic `r` allowed);
 *   - first-moment geometric `Σ_{k∈{0,1}}^∞ c·k·rᵏ = c·r/(1−r)²` for
 *     `|r| < 1` (guard routed through `conditionalValue`, like the
 *     geometric entry);
 *   - logarithmic series `Σ_{k=1}^∞ c·rᵏ/k = −c·ln(1−r)` for `|r| < 1`.
 *
 * `caller` tells which method asks for the closed form
 * (`SeriesClosedFormCaller`).
 * Returns undefined when no family matches (caller keeps the sum symbolic).
 */
function namedSeriesClosedForm(
  body: Expression,
  index: string,
  lower: Expression,
  ce: ComputeEngine,
  caller: SeriesClosedFormCaller
): Expression | undefined {
  if (!lower.isInteger) return undefined;
  const a = lower.re;
  if (!Number.isSafeInteger(a)) return undefined;

  const parts = decomposeSeriesBody(body, index, ce);
  if (!parts) return undefined;
  const { coeff, ratio, kPower, linear, factorialDen } = parts;

  const times = (v: Expression): Expression =>
    coeff.isSame(1)
      ? v
      : asReadableFraction(ce.function('Multiply', [coeff, v]).evaluate(), ce);

  // Exponential series: c·rᵏ/k! (kPower = 0, no linear factor), and its
  // moments c·kⁿ·rᵏ/k!.
  if (factorialDen) {
    if (linear !== undefined || a < 0) return undefined;
    if (kPower !== 0)
      return kPower > 0
        ? touchardSeries(coeff, ratio, kPower, a, ce)
        : undefined;
    const r = ratio ?? ce.One;
    let value: Expression = ce.function('Exp', [r]);
    if (a > 0) {
      const terms: Expression[] = [value];
      // The term for j = 0 is 1, as in the power series of `e^r`. Written
      // `r^0`, it would stay `r^0` for a free `r` whose finiteness is not
      // known (`∞^0` is `NaN`), and `Σ_{k=1}^∞ x^k/k!` gave
      // `e^x − x^0` instead of `e^x − 1`.
      for (let j = 0, fact = 1; j < a; fact *= ++j)
        terms.push(
          ce
            .function('Divide', [
              j === 0 ? ce.One : ce.function('Power', [r, ce.number(j)]),
              ce.number(fact),
            ])
            .evaluate()
            .neg()
        );
      value = ce.function('Add', terms);
    }
    return times(value.evaluate());
  }

  // Odd-denominator families: a single (2k+b)^{−s} factor, no kᵖ.
  if (linear !== undefined) {
    if (kPower !== 0) return undefined;
    const { b, s } = linear;
    // The odd denominators must start at 1 (scope: the textbook shapes
    // `Σ_{k=1} (2k−1)^{−s}` and `Σ_{k=0} (2k+1)^{−s}`).
    if (2 * a + b !== 1) return undefined;

    if (ratio === undefined) {
      // λ(s) = (1 − 2^{−s})·ζ(s), s > 1 (s = 1 diverges).
      if (s <= 1) return undefined;
      const z = ce.function('Zeta', [ce.number(s)]).evaluate();
      const scaledZ = ce
        .box(['Multiply', ['Subtract', 1, ['Power', 2, -s]], z.json as any])
        .evaluate();
      return times(asReadableFraction(scaledZ, ce));
    }

    if (isNegativeOne(ratio)) {
      // Dirichlet beta: the first term (k = a) has sign (−1)^a.
      const table: Record<number, Expression> = {
        1: ce.function('Divide', [ce.Pi, ce.number(4)]),
        2: ce.symbol('CatalanConstant'),
        3: ce.function('Divide', [
          ce.function('Power', [ce.Pi, ce.number(3)]),
          ce.number(32),
        ]),
        5: ce.function('Divide', [
          ce.function('Multiply', [
            ce.number(5),
            ce.function('Power', [ce.Pi, ce.number(5)]),
          ]),
          ce.number(1536),
        ]),
      };
      const beta = table[s];
      if (!beta) return undefined;
      const signed = a % 2 === 0 ? beta : beta.neg();
      return times(signed);
    }
    return undefined;
  }

  // Alternating p-series: c·(−1)ᵏ·k^{−s} from k = 1 → −c·η(s).
  if (isNegativeOne(ratio) && kPower <= -1) {
    if (a !== 1) return undefined;
    const s = -kPower;
    const eta: Expression =
      s === 1
        ? ce.function('Ln', [ce.number(2)])
        : asReadableFraction(
            ce
              .box([
                'Multiply',
                ['Subtract', 1, ['Power', 2, 1 - s]],
                ce.function('Zeta', [ce.number(s)]).evaluate().json as any,
              ])
              .evaluate(),
            ce
          );
    // First term (k = 1) has sign −1: Σ (−1)ᵏ/kˢ = −η(s).
    return times(eta.neg());
  }

  if (ratio === undefined) return undefined;

  // Geometric: c·rᵏ with the ratio assembled from several factors
  // (`3ᵏ/6ᵏ`, `2^(−k−1)`); the single-power spelling is recognized earlier
  // by `geometricSumClosedForm`.
  if (kPower === 0) return geometricValue(coeff, ratio, a, ce, caller);

  // First-moment geometric: c·k·rᵏ → c·r/(1−r)², valid for |r| < 1.
  if (kPower === 1 && (a === 0 || a === 1)) {
    const value = times(
      simplifiedClosedForm(
        ce.function('Divide', [
          ratio,
          ce.function('Power', [ce.function('Subtract', [ce.One, ratio]), 2]),
        ]),
        caller
      )
    );
    const guard = ce.function('Less', [ce.function('Abs', [ratio]), ce.One]);
    return conditionalValue(ce, value, guard) ?? undefined;
  }

  // Logarithmic series: c·rᵏ/k → −c·ln(1−r), valid for |r| < 1.
  if (kPower === -1 && a === 1) {
    const value = times(
      simplifiedClosedForm(
        ce.function('Negate', [
          ce.function('Ln', [ce.function('Subtract', [ce.One, ratio])]),
        ]),
        caller
      )
    );
    const guard = ce.function('Less', [ce.function('Abs', [ratio]), ce.One]);
    return conditionalValue(ce, value, guard) ?? undefined;
  }

  return undefined;
}

/**
 * Attempt a closed form for `Sum(body, [index, lower, +∞])` on an infinite
 * upper domain. Handles:
 *   - p-series `Σ_{k=a}^∞ k^{-s} = ζ(s) − Σ_{k=1}^{a−1} k^{-s}`
 *     (exact real `s > 1`, positive-integer `a`);
 *   - geometric series `Σ_{k=n₀}^∞ c·rᵏ = c·r^{n₀}/(1 − r)` for numeric
 *     `|r| < 1` (divergent numeric ratios stay symbolic);
 *   - term-wise splitting `Σ (f + g) = Σ f + Σ g`, applied ONLY when every
 *     summand individually has a known closed form (each piece's convergence is
 *     then established by that closed form's own validity — absolute
 *     convergence for the p-series pieces).
 * `caller` tells which method asks for the closed form
 * (`SeriesClosedFormCaller`).
 * Returns undefined when no closed form applies (caller keeps it symbolic).
 */
export function infiniteSumClosedForm(
  body: Expression | undefined,
  limits: Expression,
  ce: ComputeEngine,
  caller: SeriesClosedFormCaller = 'evaluate'
): Expression | undefined {
  if (!body || !isFunction(limits, 'Limits')) return undefined;
  const index = isSymbol(limits.op1) ? limits.op1.symbol : undefined;
  const lower = limits.op2;
  const upper = limits.op3;
  if (!index || !lower || !upper) return undefined;
  body = foldZeroProducts(body, [index]);
  if (!(upper.isInfinity === true && upper.isPositive === true))
    return undefined;

  if (isFunction(body, 'Add')) {
    const pieces: Expression[] = [];
    let complete = true;
    for (const term of body.ops) {
      const cf = pSeriesClosedForm(term, index, lower, ce);
      // A piece without a closed form: the sum is tried whole, below.
      if (!cf) {
        complete = false;
        break;
      }
      pieces.push(cf);
    }
    if (complete) return ce.function('Add', pieces, { form: 'structural' });
  }

  const attempt = (b: Expression, from: Expression): Expression | undefined =>
    pSeriesClosedForm(b, index, from, ce) ??
    geometricSumClosedForm(b, index, from, ce, caller) ??
    namedSeriesClosedForm(b, index, from, ce, caller) ??
    rationalSumClosedForm(b, index, from, ce);

  const direct = attempt(body, lower);
  if (direct) return direct;

  // A polynomial over k!, `Σ (k² + k)/k!`: each term is a moment series. The
  // sum is entire, so the pieces add with no convergence condition.
  if (
    isFunction(body, 'Divide') &&
    isFunction(body.op1, 'Add') &&
    isFunction(body.op2, 'Factorial') &&
    isSymbol(body.op2.op1) &&
    body.op2.op1.symbol === index
  ) {
    const pieces: Expression[] = [];
    for (const term of body.op1.ops) {
      const piece = attempt(ce.function('Divide', [term, body.op2]), lower);
      if (!piece) return undefined;
      pieces.push(piece);
    }
    return ce.function('Add', pieces).evaluate();
  }

  // The recognizers read one spelling of each body. A body spelled another
  // way is normalized to that spelling and tried once more.
  if (!lower.isInteger) return undefined;
  const a = lower.re;
  if (!Number.isSafeInteger(a)) return undefined;
  const normalized = normalizedSeriesBody(body, index, a, ce);
  if (!normalized || normalized.body.isSame(body)) return undefined;
  const value = attempt(normalized.body, ce.number(normalized.lower));
  if (!value) return undefined;
  // The normalization rebuilds the body from exact parts; a float literal
  // in the ORIGINAL body still makes the result a float.
  return hasInexactLiteral(body) ? asFloat(value.N()) : value;
}

/**
 * The compiled body `f` of a series, as a function of the index `index`, or
 * `undefined` when the body does not compile.
 *
 * The index is mapped to the argument of the compiled function (the `vars`
 * compile option). Without this mapping, the compiler replaces a symbol that
 * has a value by that value, and the walk of a series runs in an activation
 * where the index has the value of the current term.
 */
function compiledSeriesTerm(
  ce: ComputeEngine,
  body: Expression,
  index: string
): ((vars: Record<string, number>) => number) | undefined {
  return implicitCompileNumeric(ce, body, 'series', {
    vars: { [index]: `_[${JSON.stringify(index)}]` },
  });
}

/**
 * `+∞` or `−∞` when the series `Σ_{k=n₀}^{∞} f(k)` provably diverges to that
 * infinity; `undefined` when it converges, when its divergence is not
 * established, or when it has no value (an oscillating series such as
 * `Σ (−1)^k`, or a term that is not a finite real number).
 *
 * The certificate is the limit comparison with the harmonic series. Let
 * `L = lim_{k→∞} k·f(k)`. When `L > 0` or `L = +∞`, the terms are positive
 * for every large `k` and `f(k) ≥ c/k` for some `c > 0`, so the sum is `+∞`
 * because `Σ 1/k` is. When `L < 0` or `L = −∞`, the sum is `−∞`. `L = 0` is
 * inconclusive (`Σ 1/k²` converges, `Σ 1/(k ln k)` diverges). Then the
 * limit comparison with `Σ 1/(k ln k)`, which diverges, is tried: the same
 * rules apply to `L' = lim_{k→∞} k·ln(k)·f(k)`. This certifies
 * `Σ 1/(k (ln k)^p)` for `p ≤ 1`. When `L' = 0` too (`p > 1`), the sum
 * stays symbolic.
 *
 * Three guards keep the verdict cheap and sound:
 *
 * - The body must be pure: the samples below evaluate it at indices the sum
 *   never reaches, which must not be observable (`Σ (k + Random())` stays
 *   symbolic).
 * - A numeric prefilter samples `k·f(k)` at `k = 10³, 10⁴, 10⁵, 10⁶` and at
 *   the odd neighbour `k + 1` of each (scaled up when `n₀` is larger), with
 *   the compiled body. When a sample is not a number (`6^k/3^k` at
 *   `k = 1000` is `∞/∞` in doubles), the nearer ladder `k = 10, 30, 100,
 *   300` is tried instead; a ladder whose samples have both signs or decay
 *   declines without a second try. A body that does not compile is sampled
 *   with the interpreter, on the nearer ladder only, and only for
 *   `n₀ ≤ 100` and a body that binds no variable (no nested `Sum`). A
 *   sample that throws is not a number. The samples must be real, of one sign,
 *   and not decaying, or the symbolic limit (which can cost hundreds of
 *   milliseconds) is not run. The sign of the symbolic verdict must agree
 *   with the samples.
 * - Every term must be a finite real number, by the structure of the body
 *   (`termsDefinedFrom`): each denominator has no zero at an integer at or
 *   above `n₀`, and each root or logarithm has a positive argument there. A
 *   body this proof does not cover (`1/(ln k − ln 1000)`, whose `k = 1000`
 *   term is a division by zero) is not certified, whatever its samples say.
 *
 * `indexSymbol` is the bound index as it appears in `body` (the first operand
 * of the `Limits`), so that the limit variable is that binding and not the
 * library symbol of the same name.
 */
export function divergentInfiniteSum(
  body: Expression,
  indexSymbol: Expression,
  lower: Expression,
  ce: ComputeEngine
): Expression | undefined {
  const index = isSymbol(indexSymbol) ? indexSymbol.symbol : undefined;
  if (!index) return undefined;
  if (!lower.isInteger) return undefined;
  const n0 = lower.re;
  if (!Number.isSafeInteger(n0) || n0 < 0 || n0 > 10_000) return undefined;
  if (body.unknowns.some((u) => u !== index)) return undefined;
  if (!isTransitivelyPure(body)) return undefined;

  // The machine value of `f(k)` from the compiled body: `±Infinity` for a
  // value beyond the double range or at a pole, `NaN` for a complex or
  // undefined value. Machine arithmetic keeps a sample cheap: `f(10⁶)` for
  // `f(k) = k!` is an overflow in doubles where the exact `.N()` is a
  // million bignum multiplications. A body that does not compile (no
  // compilation target, or `ce.jit = 'off'`) is sampled with the
  // interpreter, on the near ladder only, so that no sample is beyond
  // `k = 301` and the cost of a term such as `k!` stays small: the value of
  // `.N()` of the body with the index replaced by `k`, or `NaN` when that
  // value is not a finite real number. A body that binds a variable (a
  // nested `Sum`, a function literal) is not sampled with the interpreter:
  // a nested sum whose bound grows with `k` costs a loop of `k³` terms in
  // each sample of `Σ_k Σ_{j=1}^{k³} 1/j²`, and `subs()` would also replace
  // a bound variable of the name of the index. A sample that throws (a
  // compiled loop of more than 2³² iterations) is `NaN`, so that the series
  // is not certified; a cancellation of the evaluation still propagates.
  const compiled = compiledSeriesTerm(ce, body, index);
  if (compiled === undefined && (n0 > 100 || collectBinderNames(body).size > 0))
    return undefined;
  const termAt = (k: number): number => {
    try {
      return compiled !== undefined
        ? compiled({ [index]: k })
        : (numericValueOf(body.subs({ [index]: k }).N()) ?? NaN);
    } catch (e) {
      if (e instanceof Error && e.name === 'CancellationError') throw e;
      return NaN;
    }
  };

  // Prefilter: `k·f(k)` at four large indices, and at the odd neighbour of
  // each (a period-2 body such as `(−1)^k` has one sign on even indices),
  // must be real, of one sign, and not decaying. When `L` is a number other
  // than 0 the samples settle near `L`, and when `L = ±∞` they grow; a
  // convergent series with monotone terms has `k·f(k) → 0`, and `Σ 1/k^p`
  // with `p > 1` falls by a factor `10^{p−1}` per decade of `k`. The last
  // sample must be at least a quarter of the first. `'nan'` reports a
  // sample that is not a number (an overflow in doubles), `0` a ladder with
  // samples of both signs, or that decays.
  // `weight(k)` is the factor that multiplies `f(k)`: `k` for the
  // comparison with the harmonic series, `k·ln k` for the comparison with
  // `Σ 1/(k ln k)` below.
  const sampleSign = (
    ladder: readonly number[],
    weight: (k: number) => number = (k) => k
  ): number | 'nan' => {
    let sign = 0;
    let first = 0;
    let last = 0;
    for (const base of ladder) {
      const k0 = Math.max(base, n0 * Math.max(1, base / 100));
      for (const k of [k0, k0 + 1]) {
        const scaled = weight(k) * termAt(k);
        if (Number.isNaN(scaled)) return 'nan';
        if (scaled === 0) return 0;
        const s = Math.sign(scaled);
        if (sign === 0) sign = s;
        else if (s !== sign) return 0;
        if (first === 0) first = Math.abs(scaled);
        last = Math.abs(scaled);
      }
    }
    return last >= first / 4 ? sign : 0;
  };
  const ladder = (weight?: (k: number) => number): number | 'nan' => {
    const near = [10, 30, 100, 300];
    if (compiled === undefined) return sampleSign(near, weight);
    const sign = sampleSign([1e3, 1e4, 1e5, 1e6], weight);
    return sign === 'nan' ? sampleSign(near, weight) : sign;
  };
  const sign = ladder();
  if (sign === 'nan' || sign === 0) return undefined;

  // The symbolic limit of `factors·f(k)` at `+∞`, read as a signed verdict:
  // `±1` for a limit that is a number other than 0 or an infinity, `0` for a
  // limit of 0, `undefined` when the limit is not known.
  const limitSign = (factors: Expression[]): number | undefined => {
    const limit = symbolicLimit(
      ce.function('Multiply', [...factors, body]),
      index,
      ce.PositiveInfinity,
      undefined,
      ce
    );
    if (limit === undefined) return undefined;
    if (limit.isInfinity === true) {
      if (limit.isPositive === true) return 1;
      if (limit.isNegative === true) return -1;
      return undefined;
    }
    const l = numericValueOf(limit);
    return l === undefined ? undefined : Math.sign(l);
  };
  let verdict = limitSign([indexSymbol]);
  // `lim k·f(k) = 0` is inconclusive. The comparison with `Σ 1/(k ln k)`,
  // which diverges (by the Cauchy condensation test, `Σ 2^j f(2^j)` is then
  // `Σ 1/(j ln 2)`), decides the series that diverge more slowly than the
  // harmonic series: when `L' = lim k·ln(k)·f(k)` is a number other than 0
  // or an infinity, `f(k)` has the sign of `L'` for every large `k`, and
  // `|f(k)| ≥ c/(k ln k)` for some `c > 0`, so the sum is the infinity of
  // that sign. This covers `Σ 1/(k (ln k)^p)` for `p ≤ 1`. For `p > 1`,
  // which converges, `L' = 0`, and the sum is not certified. The samples of
  // `k·ln(k)·f(k)` must pass the same prefilter as those of `k·f(k)`.
  if (verdict === 0 && ladder((k) => k * Math.log(k)) === sign)
    verdict = limitSign([indexSymbol, ce.function('Ln', [indexSymbol])]);
  if (verdict !== sign) return undefined;

  // Every term must be a finite real number.
  if (!termsDefinedFrom(body, index, n0)) return undefined;

  return sign > 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
}

/**
 * The domain of a series index: the integers at or above `from`, at or
 * below `to`, or all of them.
 */
type IndexDomain = { from: number } | { to: number } | 'all';

/**
 * Does the polynomial `poly` in `index`, with numeric coefficients, have an
 * integer root in `domain`? `undefined` when the root scan of
 * `hasIntegerRootFrom` is too long to run; `'not-polynomial'` when `poly`
 * is not such a polynomial. A domain bounded above is reflected
 * (`k → −k` negates the odd coefficients), so that the one scan serves both
 * directions.
 */
function polynomialIntegerRootIn(
  poly: Expression,
  index: string,
  domain: IndexDomain
): boolean | undefined | 'not-polynomial' {
  const c = machineCoefficients(poly, index);
  if (!c) return 'not-polynomial';
  if (domain === 'all') return hasIntegerRootFrom(c, -Infinity);
  if ('from' in domain) return hasIntegerRootFrom(c, domain.from);
  const reflected = c.map((a, i) => (i % 2 === 0 ? a : -a));
  return hasIntegerRootFrom(reflected, -domain.to);
}

/**
 * Every denominator of `expr`, as written: the second operand of each
 * `Divide`, and the base of each `Power` with a negative integer exponent,
 * at any depth.
 */
function denominatorsOf(expr: Expression): Expression[] {
  const result: Expression[] = [];
  const visit = (e: Expression): void => {
    if (!isFunction(e)) return;
    if (e.operator === 'Divide' && e.op2) result.push(e.op2);
    if (
      e.operator === 'Power' &&
      isNumber(e.op2) &&
      e.op2.isInteger &&
      e.op2.re < 0
    )
      result.push(e.op1);
    for (const op of e.ops) visit(op);
  };
  visit(expr);
  return result;
}

/**
 * Is `f(k)` a finite real number at every integer `k ≥ n0`, by the
 * structure of `body`? A sufficient proof, from these rules:
 *
 * - A finite real number, a symbol with such a value (`Pi`), and the index
 *   are defined. A sum, a product, a negation and the functions `Exp`,
 *   `Sin`, `Cos`, `Sinh`, `Cosh`, `Tanh`, `Arctan`, `Abs` of defined
 *   operands are defined.
 * - `a / b` and `b^p` with a negative integer `p` need `b` nonvanishing:
 *   a number other than 0; a polynomial with no integer root at or above
 *   `n0` (`hasIntegerRootFrom`); a product of nonvanishing factors; `c^g`
 *   with a number `c ≠ 0` (never zero, whatever `g`); `b^p` with a
 *   nonvanishing `b` and a number `p`; `exp(x)`; `x!` of a defined
 *   argument; `ln x` with `x ≥ 2` by the positivity rule.
 * - `√x`, `x^p` with a number `p` that is not an integer, `c^g` with a
 *   non-numeric exponent, and `ln x` need a positive argument: a number
 *   `> 0`; a polynomial whose coefficients are all `≥ 0` with a positive
 *   value at `n0` (it then grows with `k ≥ n0 ≥ 0`); a product of positive
 *   factors; `exp(x)`, `√x` and `x!` of a defined (positive, for the root)
 *   argument; `c^g` with `c > 0`; `b^p` with a positive `b` and a number
 *   `p`; `ln x` with `x ≥ 2` by the polynomial rule (`ln(ln n)` from 2).
 * - `x!` needs `x ≥ 0`: a polynomial whose coefficients are all `≥ 0`.
 *
 * Any other shape is not proved, and the series is not certified.
 */
function termsDefinedFrom(
  body: Expression,
  index: string,
  n0: number
): boolean {
  const isIndex = (e: Expression) => isSymbol(e) && e.symbol === index;
  const finiteNumber = (e: Expression): number | undefined => {
    if (e.has(index)) return undefined;
    return numericValueOf(e);
  };
  // `poly` evaluated at `n0`, when its coefficients are all at least 0 (so
  // that it is positive at every `k ≥ n0` when it is positive at `n0`).
  const nonNegativePolynomialAt = (poly: Expression): number | undefined => {
    const c = machineCoefficients(poly, index);
    if (!c || c.some((a) => a < 0)) return undefined;
    let value = 0;
    for (let i = c.length - 1; i >= 0; i--) value = value * n0 + c[i];
    return value;
  };
  const positive = (e: Expression): boolean => {
    const n = finiteNumber(e);
    if (n !== undefined) return n > 0;
    const at = nonNegativePolynomialAt(e);
    if (at !== undefined) return at > 0;
    if (!isFunction(e)) return false;
    switch (e.operator) {
      case 'Multiply':
        return e.ops.every(positive);
      case 'Exp':
        return defined(e.op1);
      case 'Sqrt':
        return positive(e.op1);
      case 'Power': {
        const c = finiteNumber(e.op1);
        if (c !== undefined) return c > 0 && defined(e.op2);
        return finiteNumber(e.op2) !== undefined && positive(e.op1);
      }
      case 'Factorial':
        return defined(e);
      case 'Ln': {
        // `ln x > 0` needs `x > 1`: `x ≥ 2` at `n0`, growing with `k`.
        const arg = nonNegativePolynomialAt(e.op1);
        return e.nops === 1 && arg !== undefined && arg >= 2;
      }
      default:
        return false;
    }
  };
  const nonvanishing = (e: Expression): boolean => {
    const n = finiteNumber(e);
    if (n !== undefined) return n !== 0;
    if (polynomialIntegerRootIn(e, index, { from: n0 }) === false) return true;
    if (!isFunction(e)) return false;
    switch (e.operator) {
      case 'Multiply':
        return e.ops.every(nonvanishing);
      case 'Negate':
        return nonvanishing(e.op1);
      case 'Power': {
        const base = e.op1;
        const exponent = e.op2;
        const c = finiteNumber(base);
        if (c !== undefined) return c !== 0 && defined(exponent);
        return finiteNumber(exponent) !== undefined && nonvanishing(base);
      }
      case 'Sqrt':
        return nonvanishing(e.op1);
      case 'Exp':
        return defined(e.op1);
      case 'Factorial':
        return defined(e);
      case 'Ln': {
        const at = nonNegativePolynomialAt(e.op1);
        return at !== undefined && at >= 2;
      }
      default:
        return false;
    }
  };
  const defined = (e: Expression): boolean => {
    if (isIndex(e)) return true;
    if (finiteNumber(e) !== undefined) return true;
    if (!isFunction(e)) return false;
    switch (e.operator) {
      case 'Add':
      case 'Multiply':
        return e.ops.every(defined);
      case 'Negate':
      case 'Subtract':
      case 'Exp':
      case 'Sin':
      case 'Cos':
      case 'Sinh':
      case 'Cosh':
      case 'Tanh':
      case 'Arctan':
      case 'Abs':
        return e.ops.every(defined);
      case 'Divide':
        return defined(e.op1) && defined(e.op2) && nonvanishing(e.op2);
      case 'Power': {
        const base = e.op1;
        const exponent = e.op2;
        if (!defined(base) || !defined(exponent)) return false;
        const p = finiteNumber(exponent);
        if (p === undefined) return positive(base);
        if (Number.isInteger(p)) return p >= 0 || nonvanishing(base);
        return positive(base);
      }
      case 'Sqrt':
        return defined(e.op1) && positive(e.op1);
      case 'Ln':
        return e.nops === 1 && defined(e.op1) && positive(e.op1);
      case 'Factorial': {
        const at = nonNegativePolynomialAt(e.op1);
        return at !== undefined;
      }
      default:
        return false;
    }
  };
  return defined(body);
}

/**
 * Closed forms of infinite sums of a rational body that telescopes:
 *   `Σ_{k=a}^∞ 1/(k(k+1)) = 1/a`         for a ≥ 1
 *   `Σ_{k=a}^∞ 1/(k(k−1)) = 1/(a − 1)`   for a ≥ 2
 * (partial fractions `1/k − 1/(k+1)`; the terms cancel in pairs and the
 * tail tends to 0). The body is compared with each pattern as a rational
 * function (`matchesRationalPattern`), so `1/(k² + k)` and `1/k − 1/(k+1)`
 * are recognized too, under the guards of `reducedRationalBody` (pure, no
 * pole or `0/0` in the domain). A float literal in the body gives a float.
 */
function rationalSumClosedForm(
  body: Expression,
  index: string,
  lower: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!lower.isInteger) return undefined;
  const a = lower.re;
  if (!Number.isSafeInteger(a) || a < 1) return undefined;
  const table: {
    pattern: Expression;
    minLower: number;
    value: () => Expression;
  }[] = [
    {
      pattern: ce.box([
        'Divide',
        1,
        ['Multiply', ce.symbol(index), ['Add', ce.symbol(index), 1]],
      ]),
      minLower: 1,
      value: () => ce.function('Divide', [ce.One, ce.number(a)]),
    },
    {
      pattern: ce.box([
        'Divide',
        1,
        ['Multiply', ce.symbol(index), ['Add', ce.symbol(index), -1]],
      ]),
      minLower: 2,
      value: () => ce.function('Divide', [ce.One, ce.number(a - 1)]),
    },
  ];
  for (const entry of table) {
    if (a < entry.minLower) continue;
    if (!matchesRationalPattern(body, entry.pattern, index, a)) continue;
    const value = entry.value();
    return hasInexactLiteral(body) ? asFloat(value.N()) : value;
  }
  return undefined;
}

/**
 * The body of a series rewritten into the spelling the recognizers read,
 * with the lower bound that goes with it. The factors of the body that are
 * rational in the index are combined and reduced to lowest terms
 * (`k/k³ → k⁻²`, `(1/k − 1/(k+1)) → 1/(k(k+1))`), under the guards of
 * `reducedRationalBody`; the other factors (`rᵏ`, `(−1)ᵏ`, `k!`) are kept.
 * A denominator that is a power of one linear factor, `c·(k − r)^s`, is
 * then spelled as the recognizers expect:
 *   - integer `r`: the index is shifted, `Σ_{k=a} f(k − r)·g(k) =
 *     Σ_{j=a−r} f(j)·g(j + r)`, so `1/(k+1)²` from 1 is `1/j²` from 2;
 *   - half-odd `r` (`b = −2r` odd): `c·(k − r)^s = (c/2^s)·(2k + b)^s`, so
 *     `1/(4k² + 4k + 1)` is `1/(2k + 1)²`.
 * Undefined when the body has no rational factor, or the reduction is not
 * safe.
 */
function normalizedSeriesBody(
  body: Expression,
  index: string,
  lower: number,
  ce: ComputeEngine
): { body: Expression; lower: number } | undefined {
  type Factor = { e: Expression; inDen: boolean };
  const rational: Factor[] = [];
  const other: Factor[] = [];
  const collect = (e: Expression, inDen: boolean): void => {
    if (isFunction(e, 'Multiply')) {
      for (const f of e.ops) collect(f, inDen);
      return;
    }
    if (isFunction(e, 'Divide')) {
      collect(e.op1, inDen);
      collect(e.op2, !inDen);
      return;
    }
    const parts = rationalPartsAsWritten(e);
    const isRational =
      parts !== undefined &&
      polynomialDegree(parts[0], index) >= 0 &&
      polynomialDegree(parts[1], index) >= 0;
    (isRational ? rational : other).push({ e, inDen });
  };
  collect(body, false);
  if (rational.length === 0) return undefined;

  const build = (factors: Factor[]): Expression => {
    const nums = factors.filter((f) => !f.inDen).map((f) => f.e);
    const dens = factors.filter((f) => f.inDen).map((f) => f.e);
    const num = nums.length === 0 ? ce.One : ce.function('Multiply', nums);
    if (dens.length === 0) return num;
    return ce.function('Divide', [num, ce.function('Multiply', dens)]);
  };

  const reduced = reducedRationalBody(build(rational), index, lower);
  if (!reduced) return undefined;
  let rest = other.length === 0 ? undefined : build(other);
  let normalized = reduced;
  let shift = 0;

  const parts = rationalPartsAsWritten(reduced);
  if (parts && !parts[0].has(index) && polynomialDegree(parts[1], index) >= 1) {
    const [num, den] = parts;
    const linear = repeatedLinearFactor(den, index);
    if (linear && Number.isInteger(2 * linear.r)) {
      const { c, r, s } = linear;
      if (Number.isInteger(r)) {
        shift = -r;
        normalized = ce.function('Divide', [
          num,
          ce.function('Multiply', [c, ce.box(['Power', ce.symbol(index), s])]),
        ]);
        if (rest)
          rest = rest.subs({ [index]: ce.box(['Add', ce.symbol(index), r]) });
      } else {
        normalized = ce.function('Divide', [
          num,
          ce.function('Multiply', [
            ce.function('Divide', [c, ce.number(2 ** s)]),
            ce.box([
              'Power',
              ['Add', ['Multiply', 2, ce.symbol(index)], -2 * r],
              s,
            ]),
          ]),
        ]);
      }
    }
  }

  const result = rest
    ? ce.function('Multiply', [rest, normalized])
    : normalized;
  return { body: result, lower: lower + shift };
}

/**
 * Attempt a closed form for `Product(body, [index, a, +∞])` on an infinite
 * upper domain. The table of known products:
 *   `Π_{k=a}^∞ (1 − 1/k²) = (a − 1)/a`        for integer a ≥ 2
 *   `Π_{k=1}^∞ (1 − 1/(2k)²) = 2/π`           (Wallis)
 *   `Π_{k=1}^∞ (1 − 1/(2k+1)²) = π/4`         (odd-index Wallis analog)
 *   `Π_{k=1}^∞ (1 + 1/k²) = sinh(π)/π`
 * The body is compared ALGEBRAICALLY with each pattern, not only
 * structurally: `(4k² − 1)/(4k²)`, `1 − 1/(4k²)` and `1 − 1/(2k)²` are the
 * same Wallis body spelled three ways, and a structural `isSame` sees only
 * the last. The reciprocal of a known body is recognized too, with the
 * reciprocal value: `Π 4k²/(4k² − 1) = π/2` (GitHub issue #323). Returns
 * undefined when nothing matches (the caller keeps the product symbolic).
 *
 * The algebraic comparison (`sameRationalFunction`,
 * `boxed-expression/rational-body.ts`) is restricted to a pure rational
 * body whose denominator, as written, is zero at no integer index of the
 * domain. A zero there is a pole or a `0/0` factor
 * (`(k − 5)(k² − 1) / ((k − 5)k²)` is undefined at k = 5), and the
 * cancellation that proves the equality would also remove it. Such a body
 * stays symbolic, as does an impure body (`k + Random()`), whose sampling
 * would run its effects. A body with a float literal (`1 − 0.25/k²`)
 * numericizes: a float operand gives a float result, as everywhere else.
 */
export function infiniteProductClosedForm(
  body: Expression | undefined,
  limits: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!body || !isFunction(limits, 'Limits')) return undefined;
  const index = isSymbol(limits.op1) ? limits.op1.symbol : undefined;
  const lower = limits.op2;
  const upper = limits.op3;
  if (!index || !lower || !upper) return undefined;
  body = foldZeroProducts(body, [index]);
  if (!(upper.isInfinity === true && upper.isPositive === true))
    return undefined;
  if (!lower.isInteger) return undefined;
  const a = lower.re;
  if (!Number.isSafeInteger(a) || a < 1) return undefined;

  // Each entry: the body pattern built on the bound index, the lower bounds
  // the identity holds for, the closed-form value, and the value of the
  // reciprocal product (spelled directly so that `Π 1/f` prints as `4/π`,
  // not `1/(π/4)`). The patterns are boxed once per call because they
  // depend on the index name.
  type LowerBoundRule = { exactly: number } | { atLeast: number };
  const table: {
    pattern: Expression;
    lowerBound: LowerBoundRule;
    value: () => Expression;
    inverse: () => Expression;
  }[] = [
    // Telescoping: (k−1)(k+1)/k², verified numerically (a = 2 → 1/2,
    // a = 3 → 2/3). From a = 1 the first factor is 0, so the family does
    // not apply there: that product is 0, handled before the table.
    {
      pattern: ce.box([
        'Subtract',
        1,
        ['Divide', 1, ['Power', ce.symbol(index), 2]],
      ]),
      lowerBound: { atLeast: 2 },
      value: () => ce.function('Divide', [ce.number(a - 1), ce.number(a)]),
      inverse: () => ce.function('Divide', [ce.number(a), ce.number(a - 1)]),
    },
    {
      pattern: ce.box([
        'Subtract',
        1,
        ['Divide', 1, ['Power', ['Multiply', 2, ce.symbol(index)], 2]],
      ]),
      lowerBound: { exactly: 1 },
      value: () => ce.function('Divide', [ce.number(2), ce.Pi]),
      inverse: () => ce.function('Divide', [ce.Pi, ce.number(2)]),
    },
    {
      pattern: ce.box([
        'Subtract',
        1,
        [
          'Divide',
          1,
          ['Power', ['Add', ['Multiply', 2, ce.symbol(index)], 1], 2],
        ],
      ]),
      lowerBound: { exactly: 1 },
      value: () => ce.function('Divide', [ce.Pi, ce.number(4)]),
      inverse: () => ce.function('Divide', [ce.number(4), ce.Pi]),
    },
    // From the sine product formula at z = i.
    {
      pattern: ce.box([
        'Add',
        1,
        ['Divide', 1, ['Power', ce.symbol(index), 2]],
      ]),
      lowerBound: { exactly: 1 },
      value: () => ce.function('Divide', [ce.function('Sinh', [ce.Pi]), ce.Pi]),
      inverse: () =>
        ce.function('Divide', [ce.Pi, ce.function('Sinh', [ce.Pi])]),
    },
  ];

  // Π_{k=1}^{∞} (1 − 1/k²) = 0: the first factor is 0, as for the finite
  // product from 1 (`symbolicProductClosedForm`); Mathematica gives 0 too.
  // The reciprocal, Π k²/(k² − 1), has a pole at k = 1 and is declined by
  // the pole check of `reducedRationalBody` below.
  if (a === 1) {
    const wallis = ce.box([
      'Subtract',
      1,
      ['Divide', 1, ['Power', ce.symbol(index), 2]],
    ]);
    if (matchesRationalPattern(body, wallis, index, 1))
      return hasInexactLiteral(body) ? asFloat(ce.Zero.N()) : ce.Zero;
  }

  // An identity with an exact lower bound holds for that bound only; a
  // larger lower bound is a different product (a tail). The telescoping
  // family holds from any bound at or above its minimum, as a function of
  // `a`.
  const applies = (rule: LowerBoundRule): boolean =>
    'atLeast' in rule ? a >= rule.atLeast : a === rule.exactly;
  const entries = table.filter((entry) => applies(entry.lowerBound));

  // Structural match first: free, and the spelling the parser produces for
  // the patterns as written.
  for (const entry of entries)
    if (entry.pattern.isSame(body)) return entry.value();

  // The algebraic route is for a pure rational body whose denominator, as
  // written, is zero at no integer index in the domain (see the function
  // comment): `reducedRationalBody` checks that and cancels.
  const reduced = reducedRationalBody(body, index, a);
  if (!reduced) return undefined;

  // A float literal in the body makes the result a float (`asFloat`: `.N()`
  // alone keeps an integer value exact).
  const result = (value: Expression): Expression =>
    hasInexactLiteral(body) ? asFloat(value.N()) : value;

  const reciprocal = ce.function('Divide', [ce.One, reduced]);
  for (const entry of entries) {
    if (sameRationalFunction(reduced, entry.pattern, index))
      return result(entry.value());
    if (sameRationalFunction(reciprocal, entry.pattern, index))
      return result(entry.inverse());
  }

  return undefined;
}

/**
 * The limit of the partial products of `Product(r(k), [k, a, +∞])`, for an
 * exact rational body `r` with no pole at an integer `k ≥ a`, when that
 * limit is `0` or an infinity (CE-142.2, CE-142.7). With `L` the limit of
 * `r(k)` as `k → ∞`:
 *   - a factor that is `0` at an integer `k ≥ a`: the partial products are
 *     eventually `0`, so the limit is `0`;
 *   - `|L| < 1`, whatever the sign of `L` (a denominator of higher degree
 *     included): the factors are eventually below a constant less than 1
 *     in magnitude, so the limit is `0` (`Π −k/(2k+1)` is `0`);
 *   - `L > 1` (a numerator of higher degree with a positive leading ratio
 *     included): the magnitude grows without bound, and the factors are
 *     eventually positive, so the limit is the sign of the partial product
 *     up to the last sign change times `+∞` (`Π k` is `+∞`);
 *   - `L = 1`, with `r(k) = 1 + c/k + O(1/k²)`: `ln r(k)` is about `c/k`,
 *     whose sum diverges, so the limit is that sign times `+∞` for `c > 0`
 *     (`Π (k+1)/k`) and `0` for `c < 0` (`Π k/(k+1)`).
 * A zero factor is confirmed with exact arithmetic: a machine value within
 * rounding of zero (`k − 0.9999999999999` at `k = 1`) is only a candidate.
 * Otherwise undefined: `L ≤ −1` (the signs alternate and the magnitude does
 * not tend to 0), `L = 1` with `c = 0` (the product converges to a finite
 * value, which only a closed form gives), an `L` or a `c` that is not an
 * exact number, a body with a float literal, or a body that is not rational
 * with numeric coefficients. The sign scan stops at the Cauchy bound of the
 * roots of the numerator and the denominator, past which neither changes
 * sign; it is declined when more than 10 000 integers are below that bound.
 */
export function divergentInfiniteProduct(
  body: Expression | undefined,
  limits: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!body || !isFunction(limits, 'Limits')) return undefined;
  const index = isSymbol(limits.op1) ? limits.op1.symbol : undefined;
  const lower = limits.op2;
  const upper = limits.op3;
  if (!index || !lower || !upper) return undefined;
  body = foldZeroProducts(body, [index]);
  if (!(upper.isInfinity === true && upper.isPositive === true))
    return undefined;
  if (!isNumber(lower) || !lower.isInteger) return undefined;
  const a = lower.re;
  if (!Number.isSafeInteger(a)) return undefined;
  if (hasInexactLiteral(body)) return undefined;
  if (!body.symbols.includes(index)) return undefined;

  // `reducedRationalBody` declines a pole (or a `0/0` factor) at an integer
  // `k ≥ a`, so every factor of the product has a value.
  const reduced = reducedRationalBody(body, index, a);
  if (!reduced) return undefined;
  const parts = rationalPartsAsWritten(reduced);
  if (!parts) return undefined;
  const p = getPolynomialCoefficients(parts[0], index);
  const q = getPolynomialCoefficients(parts[1], index);
  const pm = machineCoefficients(parts[0], index);
  const qm = machineCoefficients(parts[1], index);
  if (!p || !q || !pm || !qm) return undefined;
  const trim = <T>(c: T[], isZero: (x: T) => boolean): T[] => {
    let n = c.length;
    while (n > 1 && isZero(c[n - 1])) n -= 1;
    return c.slice(0, n);
  };
  // The coefficients are evaluated, as `machineCoefficients` does, so that
  // a coefficient such as `1 − 1` is the literal `0`.
  const pe = trim(
    p.map((x) => x.evaluate()),
    (x) => x.isSame(0)
  );
  const qe = trim(
    q.map((x) => x.evaluate()),
    (x) => x.isSame(0)
  );
  const pn = trim(pm, (x) => x === 0);
  const qn = trim(qm, (x) => x === 0);
  if (pe.length !== pn.length || qe.length !== qn.length) return undefined;
  const dp = pe.length - 1;
  const dq = qe.length - 1;

  // The value of the polynomial with the exact coefficients `c` (constant
  // term first) at the integer `k`, computed with exact arithmetic.
  const exactValueAt = (c: Expression[], k: number): Expression =>
    ce
      .function(
        'Add',
        c.map((x, i) =>
          ce.function('Multiply', [
            x,
            ce.function('Power', [ce.number(k), ce.number(i)]),
          ])
        )
      )
      .evaluate();

  // A zero factor at an integer `k ≥ a`. `hasIntegerRootFrom` counts a
  // machine value within rounding of zero as a root, so a `true` answer only
  // says that candidates exist: each integer where the machine value is near
  // zero is checked with the exact coefficients. A candidate whose exact
  // value is not a number literal cannot be decided, and the product is
  // declined.
  const zero = hasIntegerRootFrom(pn, a);
  if (zero === undefined) return undefined;
  if (zero) {
    const n = pn.length - 1;
    const lead = Math.abs(pn[n]);
    let bound = 0;
    for (let i = 0; i < n; i++) bound = Math.max(bound, Math.abs(pn[i]) / lead);
    const top = Math.floor(1 + bound);
    for (let k = Math.max(a, -top); k <= top; k++) {
      let value = pn[n];
      let scale = Math.abs(pn[n]);
      for (let i = n - 1; i >= 0; i--) {
        value = value * k + pn[i];
        scale = scale * Math.abs(k) + Math.abs(pn[i]);
      }
      if (Math.abs(value) > 1e-12 * Math.max(1, scale)) continue;
      const exact = exactValueAt(pe, k);
      if (!isNumber(exact) || !exact.isExact) return undefined;
      if (exact.isSame(0)) return ce.Zero;
    }
  }

  // An exact number, or undefined: `ratio` and `c` below decide the branch
  // with exact tests (`isSame(1)`, `isLess(1)`, the sign of `c`), which a
  // float such as `1.0000000000000002` would answer wrongly.
  const exactNumber = (x: Expression): Expression | undefined =>
    isNumber(x) && x.isExact ? x : undefined;
  // The limit of the factors, exactly: `ratio` is `L` when the degrees are
  // equal.
  const ratio = exactNumber(ce.function('Divide', [pe[dp], qe[dq]]).evaluate());
  const lowerOrder = (): Expression | undefined => {
    // `r(k) − 1 = (p(k) − q(k))/q(k)`; with `p` and `q` of degree `d` and
    // the same leading coefficient `ℓ`, it is `c/k + O(1/k²)` with
    // `c = (p_{d−1} − q_{d−1})/ℓ`.
    if (dp === 0) return undefined;
    return exactNumber(
      ce
        .function('Divide', [
          ce.function('Subtract', [pe[dp - 1], qe[dq - 1]]),
          qe[dq],
        ])
        .evaluate()
    );
  };

  let grows: boolean;
  if (dp < dq) grows = false;
  else if (dp > dq) {
    if (ratio?.isPositive !== true) return undefined;
    grows = true;
  } else {
    if (!ratio) return undefined;
    // `|L| < 1`, whatever the sign of `L`: the magnitude of the partial
    // products tends to 0.
    if (ratio.isLess(1) === true && ratio.isGreater(-1) === true) grows = false;
    else if (ratio.isPositive !== true) return undefined;
    else if (ratio.isGreater(1) === true) grows = true;
    else if (ratio.isSame(1)) {
      const c = lowerOrder();
      if (c === undefined) return undefined;
      if (c.isPositive === true) grows = true;
      else if (c.isNegative === true) grows = false;
      else return undefined;
    } else return undefined;
  }
  if (!grows) return ce.Zero;

  // The sign of the partial product: the factors past the Cauchy bound of
  // the roots of both polynomials are positive (their limit is positive).
  const cauchy = (c: readonly number[]): number => {
    const n = c.length - 1;
    let m = 0;
    for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(c[i] / c[n]));
    return Math.floor(1 + m);
  };
  const top = Math.max(cauchy(pn), cauchy(qn));
  if (!Number.isSafeInteger(top) || top - a > 10_000) return undefined;
  const signAt = (
    c: readonly number[],
    exact: Expression[],
    k: number
  ): number | undefined => {
    let value = c[c.length - 1];
    let scale = Math.abs(value);
    for (let i = c.length - 2; i >= 0; i--) {
      value = value * k + c[i];
      scale = scale * Math.abs(k) + Math.abs(c[i]);
    }
    // A machine value within rounding of zero has no reliable sign: the
    // sign is read from the exact value.
    if (Math.abs(value) <= 1e-12 * Math.max(1, scale)) {
      const v = exactValueAt(exact, k);
      if (v.isPositive === true) return 1;
      if (v.isNegative === true) return -1;
      return undefined;
    }
    return Math.sign(value);
  };
  let sign = 1;
  for (let k = a; k <= top; k++) {
    const sp = signAt(pn, pe, k);
    const sq = signAt(qn, qe, k);
    if (sp === undefined || sq === undefined) return undefined;
    sign *= sp * sq;
  }
  return sign > 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
}

/**
 * Normalize an infinite indexing set into a SCHEDULE WALK for series
 * acceleration: `termIndexAt(j)` maps the schedule position `j = 0, 1, 2, …`
 * onto the series index to evaluate, walking the infinite tail from its
 * finite anchor. Covers the infinite spellings `classifyBigopDomain` admits:
 *
 * - `Limits(i, a, +∞)` — and the default-domain `Nothing` bounds (a bare
 *   `Sum(f, i)` index canonicalizes to `Limits(i, Nothing, Nothing)`,
 *   meaning `1..+∞`): forward walk `a, a+1, …`;
 * - `Limits(i, −∞, b)` with finite `b`: reflected walk `b, b−1, …` (the
 *   tail decays toward −∞, so the finite anchor is the UPPER bound);
 * - `Limits(i, −∞, +∞)`: symmetric outward walk — `doubly` is set, and one
 *   schedule step contributes the PAIR `f(j) + f(−j)` (`f(0)` alone at
 *   `j = 0`);
 * - `Element(i, ℕ₀ | ℤ⁺)`: the forward walk of the converted range
 *   (`convertInfiniteSetToLimits`).
 *
 * Returns `undefined` for anything else (a finite range, a symbolic bound, a
 * non-convertible set) — the caller then declines acceleration.
 */
function infiniteSeriesWalk(limits: Expression):
  | {
      index: string;
      termIndexAt: (j: number) => number;
      doubly: boolean;
    }
  | undefined {
  if (isFunction(limits, 'Element')) {
    const index = isSymbol(limits.op1) ? limits.op1.symbol : undefined;
    const domain = limits.op2;
    if (!index || !isSymbol(domain)) return undefined;
    const converted = convertInfiniteSetToLimits(domain.symbol);
    if (converted === undefined) return undefined;
    const a = converted.lower;
    return { index, termIndexAt: (j) => a + j, doubly: false };
  }
  if (!isFunction(limits, 'Limits')) return undefined;
  const index = isSymbol(limits.op1) ? limits.op1.symbol : undefined;
  const lower = limits.op2;
  const upper = limits.op3;
  if (!index || !lower || !upper) return undefined;
  const upperIsInfinite =
    (upper.isInfinity === true && upper.isPositive === true) ||
    isSymbol(upper, 'Nothing');
  const lowerIsNegInfinite =
    lower.isInfinity === true && lower.isNegative === true;
  if (lowerIsNegInfinite && upperIsInfinite)
    return { index, termIndexAt: (j) => j, doubly: true };
  if (lowerIsNegInfinite) {
    const b = Math.round(upper.re);
    if (!Number.isFinite(b)) return undefined;
    return { index, termIndexAt: (j) => b - j, doubly: false };
  }
  if (!upperIsInfinite) return undefined;
  const a = isSymbol(lower, 'Nothing') ? 1 : Math.round(lower.re);
  if (!Number.isFinite(a)) return undefined;
  return { index, termIndexAt: (j) => a + j, doubly: false };
}

/**
 * The partial sums of a series after the step of index 2ᵏ (`main[k]`, a sum
 * of 2ᵏ + 1 terms, since the steps are numbered from 0) and after the step
 * of index 2ᵏ + 1 (`shifted[k]`), recorded while the partial sums are
 * accumulated. `record(i, sum)` is called with the running sum after step
 * `i`. The constant offset of one term does not change the exponents of the
 * tail expansion, so the extrapolation reads the samples as taken at N = 2ᵏ.
 */
class DoublingSamples {
  readonly main: number[] = [];
  readonly shifted: number[] = [];
  record(i: number, sum: number): void {
    if (i >= 1 && (i & (i - 1)) === 0) this.main[31 - Math.clz32(i)] = sum;
    const h = i - 1;
    if (h >= 1 && (h & (h - 1)) === 0) this.shifted[31 - Math.clz32(h)] = sum;
  }
}

/**
 * Richardson extrapolation to h → 0 of the samples `x[k] = F(h₀·2^−k)`,
 * where `F(h) = F(0) + Σⱼ cⱼ·h^eⱼ` with the KNOWN exponent sequence
 * `exponents` (`e₁ ≤ e₂ ≤ …`). Level `j` of the tableau removes the
 * `h^eⱼ` term. An exponent that appears twice also removes an
 * `h^e·ln(h)` term: one elimination with the factor `2^e` turns that term
 * into a plain `h^e` term, and the second elimination removes it.
 *
 * Returns the tableau entry with the smallest error estimate, and that
 * estimate: the larger of its distance to the previous entry of the same
 * level and to the entry of the previous level.
 */
function extrapolateWithExponents(
  x: readonly number[],
  exponents: readonly number[]
): [value: number, error: number] {
  let best: [number, number] = [NaN, Infinity];
  let prev = x.slice();
  for (let j = 1; j < x.length && j <= exponents.length; j++) {
    const c = Math.pow(2, exponents[j - 1]);
    const cur: number[] = [];
    for (let i = 0; i + 1 < prev.length; i++)
      cur.push(prev[i + 1] + (prev[i + 1] - prev[i]) / (c - 1));
    if (cur.length >= 2) {
      const v = cur[cur.length - 1];
      const e = Math.max(
        Math.abs(v - cur[cur.length - 2]),
        Math.abs(v - prev[prev.length - 1])
      );
      if (Number.isFinite(v) && e < best[1]) best = [v, e];
    }
    prev = cur;
  }
  return best;
}

/**
 * The limit of the partial sums `S(N)` of a series whose tail
 * `S(∞) − S(N)` has an asymptotic expansion in the powers
 * `N^−γ, N^−(γ+1), N^−(γ+2), …` for a real `γ > 0`, possibly each with a
 * `ln(N)` factor. The `Σ 1/n^p` tail is `N^(1−p)/(p−1) + …`, so `γ = p − 1`
 * is not an integer for a non-integer `p`, and the integer-power tableau of
 * `extrapolate()` does not converge on it.
 *
 * Tail exponent: the differences `d_k = S(2^(k+1)) − S(2^k)` decrease as
 * `2^(−kγ)`, so `γ_k = log2(d_k / d_(k+1))` tends to `γ`, with corrections in
 * integer powers of `2^−k` for a pure power tail. Two kinds of candidates
 * are tried:
 *
 * 1. `γ` from an extrapolation of the `γ_k`, when that extrapolation
 *    converges (a pure power tail), with the exponents of
 *    `powerTailExponents(γ)`;
 * 2. otherwise (a tail with a `ln(N)` factor, where `γ_k` converges only as
 *    `1/k`, from below), the multiples of 1/2 nearest to the last `γ_k` and
 *    to the last `γ_k + 1/4`, with the same exponents, then with each
 *    exponent repeated to remove the `ln(N)` factor.
 *
 * A candidate is accepted only when its tableau certifies the value to
 * `fittedTolerance()`, and the samples of the other parity (after 2ᵏ + 1
 * steps) certify the same value. A divergent series cannot pass:
 * `γ ≤ 0` (`Σ 1/n`, `Σ 1/√n`, `Σ n`) is rejected before any extrapolation —
 * with `γ = −1/2` the tableau converges to ζ(1/2), the analytic
 * continuation, which is not a sum — and a slower divergence
 * (`Σ 1/(n·ln n)`) has no power expansion, so no candidate certifies. A
 * series whose terms alternate without tending to 0 has `d_k = 0` and no
 * `γ_k`.
 *
 * Returns undefined when no candidate is accepted.
 */
function fittedExponentLimit(samples: DoublingSamples): number | undefined {
  const main = fittedExponentExtrapolation(samples.main);
  if (main === undefined) return undefined;
  const shifted = fittedExponentExtrapolation(samples.shifted);
  if (shifted === undefined) return undefined;
  return Math.abs(main - shifted) <= 10 * fittedTolerance(main)
    ? main
    : undefined;
}

/**
 * The error estimate a fitted-exponent extrapolation must reach. It is 100
 * times tighter than the acceptance of the integer-power tableau: with a
 * wrong exponent model (a missing exponent, or an inexact fitted `γ`) the
 * tableau still settles, to an error of ~1e-9 that its estimate
 * underestimates. With the right model the estimate is below ~1e-13.
 */
function fittedTolerance(value: number): number {
  return Math.max(1e-12, 1e-11 * Math.abs(value));
}

/**
 * The first `count` exponents of the tail of `Σ g(n^−p)` for a `g` analytic
 * at 0 with `g(0) = 0` (`n^−p`, `1/(n^p + 1)`, `ln(1 + n^−p)`), where
 * `γ = p − 1`: the power `n^−mp` of `g`'s Taylor series contributes the tail
 * exponents `mp − 1 + j`, `j = 0, 1, 2, …` (Euler–Maclaurin). The sorted
 * union over `m ≥ 1`, without duplicates. An exponent whose coefficient is 0
 * costs one level of the tableau and nothing else.
 */
function powerTailExponents(gamma: number, count: number): number[] {
  const p = gamma + 1;
  const result: number[] = [];
  for (let m = 1; m * p - 1 < gamma + count; m++)
    for (let j = 0; j < count; j++) result.push(m * p - 1 + j);
  result.sort((a, b) => a - b);
  const unique = result.filter((e, i) => i === 0 || e - result[i - 1] > 1e-9);
  return unique.slice(0, count);
}

function fittedExponentExtrapolation(x: readonly number[]): number | undefined {
  // A pure power tail with a tiny γ amplifies the round-off by 1/(2^γ − 1),
  // and `Σ 1/n` has γ = 0 up to round-off: keep a margin above 0.
  const MIN_GAMMA = 0.05;
  if (x.length < 8 || !x.every((v) => Number.isFinite(v))) return undefined;
  const gammas: number[] = [];
  for (let k = 0; k + 2 < x.length; k++) {
    const r = (x[k + 1] - x[k]) / (x[k + 2] - x[k + 1]);
    gammas.push(r > 0 && Number.isFinite(r) ? Math.log2(r) : NaN);
  }
  // The first samples are far from the asymptotic regime: skip them.
  const tail = x.slice(2);
  const accept = ([v, e]: [number, number]): number | undefined =>
    Number.isFinite(v) && e <= fittedTolerance(v) ? v : undefined;

  // 1. A pure power tail: γ_k = γ + O(2^−k).
  const fitted = gammas.slice(3);
  if (fitted.every((g) => Number.isFinite(g))) {
    const [gamma, gammaErr] = extrapolateWithExponents(
      fitted,
      fitted.map((_, i) => i + 1)
    );
    if (Number.isFinite(gamma) && gammaErr <= 1e-6 && gamma > MIN_GAMMA) {
      const v = accept(
        extrapolateWithExponents(tail, powerTailExponents(gamma, tail.length))
      );
      if (v !== undefined) return v;
    }
  }

  // 2. The fit of γ did not converge. γ_k converges more slowly than
  //    `2^−k` when the tail has a ln(N) factor (γ_k = γ − O(1/k), from
  //    below) or when the corrections to the leading power are not integer
  //    powers of `2^−k` (`Σ 1/(n^1.5 + 1)`). Try the multiples of 1/2 nearest
  //    to γ_k and to γ_k + 1/4, first with the exponents of a power tail,
  //    then with each exponent repeated to remove a ln(N) factor.
  //    Two structural guards keep a divergent series out of this branch,
  //    where the acceptance would otherwise rest on the tableau's error
  //    estimate alone (which underestimates the error of a wrong model):
  //    the last three γ_k must have settled (a series whose decay rate still
  //    drifts, `Σ ln(ln n)/n`, or oscillates, `Σ sin(n)/√n`, has not reached
  //    an asymptotic regime the model describes), and a candidate must be
  //    within 0.3 of the observed γ_k, the most a ln(N) or ln²(N) factor
  //    lowers γ_k below γ at N = 2¹⁵ (about 1/ln N per power of the log).
  const n = gammas.length;
  const last = gammas[n - 1];
  if (!(last > MIN_GAMMA)) return undefined;
  if (
    n < 3 ||
    !(Math.abs(last - gammas[n - 2]) <= 0.05) ||
    !(Math.abs(gammas[n - 2] - gammas[n - 3]) <= 0.05)
  )
    return undefined;
  const candidates = new Set([
    Math.round(2 * last) / 2,
    Math.round(2 * (last + 0.25)) / 2,
  ]);
  for (const gamma of candidates) {
    if (gamma < 0.5 || Math.abs(gamma - last) > 0.3) continue;
    const exponents = powerTailExponents(gamma, tail.length);
    const v =
      accept(extrapolateWithExponents(tail, exponents)) ??
      accept(
        extrapolateWithExponents(
          tail,
          exponents.flatMap((e) => [e, e])
        )
      );
    if (v !== undefined) return v;
  }
  return undefined;
}

/**
 * Accelerated `.N()` of a convergent infinite sum `Σ_{k=a}^∞ f(k)` — or the
 * reflected `Σ_{k=−∞}^{b}` and doubly-infinite `Σ_{k=−∞}^{∞}` forms, and the
 * `Element(k, ℕ₀ | ℤ⁺)` spelling (see `infiniteSeriesWalk`).
 *
 * A plain truncation of a smooth monotone-decay series is off by ~ the tail
 * `∫_N^∞ f` (e.g. `Σ 1/k²` truncated at 10⁴ terms is ~1e-4 low). Instead we
 * Richardson-extrapolate the partial sums `S(N) → S(∞)`: the sequence
 * `S(1), S(2), S(4), …, S(2ᵐ)` (exact doubling, so every sample index is an
 * exact integer) has an asymptotic expansion in `1/N` that the Neville tableau
 * eliminates term by term, reaching near machine precision from ~2⁹ evaluated
 * terms.
 *
 * Returns undefined — the caller then keeps the sum UNEVALUATED (never a
 * truncated partial) — when the domain isn't one of the recognized infinite
 * spellings, the body isn't real-numeric, or the extrapolation does not
 * converge within the evaluation budget (divergent or slowly/non-smoothly
 * decaying series). A tail in non-integer powers of `1/N` (`Σ 1/n^1.5`),
 * possibly with a `ln(N)` factor (`Σ ln(n)/n²`), is extrapolated with a
 * fitted exponent (`fittedExponentLimit`) when the integer-power tableau
 * does not converge.
 *
 * The walk can evaluate up to 2¹⁵ terms. The interpreter costs from about
 * 30 µs (`1/k²`) to about 1 ms (a body with `ln`) per term, so a series that
 * does not converge took up to 30 s to decline. When the body compiles, the
 * walk first runs with the machine values of the compiled body, which costs
 * milliseconds. When a compiled term is not a finite number of at least the
 * smallest normal double (an overflow or an underflow in doubles, or a term
 * that is 0), the walk runs again with the interpreter, which gives the
 * result. Else, when the compiled walk declines, the sum declines, except
 * above machine precision when the error estimate of the compiled walk was
 * near its tolerance (`NEAR_MISS_FACTOR`): then the interpreter walk gives
 * the result. When the compiled walk
 * accepts a value and the precision is above machine precision, the walk
 * runs again with the interpreter, and its value is the result: the
 * interpreter rounds a correctly computed value to a machine float, and the
 * compiled body can lose digits (`ln(1 + 1/k²)` computes `1 + 1/k²` in
 * doubles), so the result keeps the digits it had. At machine precision,
 * the interpreter also computes in doubles, and the value of the compiled
 * walk is the result.
 * The compiled body is used only when the body has no other free variable
 * and no side effect, as in `divergentInfiniteSum()`, and applies no
 * function of `JUMP_FUNCTIONS` (`jump-functions.ts`). (CE-326.)
 * The interpreter walk stops from 512 steps when the series seems not to
 * converge (`seemsDivergent()`), or at once when a partial sum is not a
 * finite number. (CE-1301.)
 */
export function acceleratedInfiniteSum(
  body: Expression | undefined,
  limits: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!body) return undefined;
  const walk = infiniteSeriesWalk(limits);
  if (walk === undefined) return undefined;
  return acceleratedInfiniteSumWalk(body, limits, ce, walk.index);
}

/** The walks of `acceleratedInfiniteSum()`. */
function acceleratedInfiniteSumWalk(
  body: Expression,
  limits: Expression,
  ce: ComputeEngine,
  index: string
): Expression | undefined {
  // A body that applies a function whose result jumps at a point (`Floor`,
  // a comparison, ...) is not compiled. Its compiled term rounds the operand
  // of that function to a double first, and a value near a jump can then
  // be on the wrong side of it: the interpreter gives 0 for
  // `Floor(1 − 10^−30/k)`, the compiled term gives 1.
  const compiled =
    body.unknowns.every((u) => u === index) &&
    isTransitivelyPure(body) &&
    !appliesJumpFunction(ce, body)
      ? compiledSeriesTerm(ce, body, index)
      : undefined;
  if (compiled === undefined)
    return extrapolatedInfiniteSum(body, limits, ce, undefined);
  const fast: FastWalkReport = { unreliable: false, miss: Infinity };
  const value = extrapolatedInfiniteSum(body, limits, ce, compiled, fast);
  if (fast.unreliable)
    return extrapolatedInfiniteSum(body, limits, ce, undefined);
  if (ce.precision <= MACHINE_PRECISION) return value;
  if (value === undefined && fast.miss > NEAR_MISS_FACTOR) return undefined;
  return extrapolatedInfiniteSum(body, limits, ce, undefined);
}

/**
 * What the compiled walk of `extrapolatedInfiniteSum()` reports to
 * `acceleratedInfiniteSum()`. `unreliable` is true when a compiled term is
 * not a finite number of at least the smallest normal double. `miss` is the
 * factor by which the error estimate of the first acceptance was above its
 * tolerance when that acceptance failed: 0 to 1 when the error estimate was
 * within the tolerance and the check of the other parity failed, `Infinity`
 * when the value of the extrapolation was not a finite number or the walk
 * reached its term limit.
 */
type FastWalkReport = { unreliable: boolean; miss: number };

/**
 * Above machine precision, a decline of the compiled walk is final only when
 * its error estimate missed the tolerance by more than this factor. A
 * compiled term can lose most of its digits to cancellation in doubles
 * (`k(√(k² + 1) − k) − 1/2` subtracts two values near `k²`), and then the
 * error estimate of a convergent series is above the tolerance by a few
 * orders of magnitude, while the interpreter walk, which computes each term
 * at the working precision, accepts the series. A divergent or oscillating
 * series misses the tolerance by a larger factor, and declines without the
 * slower interpreter walk.
 */
const NEAR_MISS_FACTOR = 1e6;

/**
 * The number of steps from which the interpreter walk of
 * `extrapolatedInfiniteSum()` tests at each power of two that the series
 * converges (`seemsDivergent()`). A term of the interpreter can cost more as
 * the index grows: the exact `k!` of `(k + k!)/k!` has about 130,000
 * digits at `k = 2¹⁵`, and a walk of that divergent series to `MAX_TERMS`
 * did not end in minutes. The compiled walk overflows at `k = 171` and
 * gives the series to the interpreter walk. With the test, the interpreter
 * walk declines after 512 steps. (CE-1301.)
 */
const DIVERGENCE_TEST_FROM = 512;

/**
 * What the interpreter walk of `extrapolatedInfiniteSum()` records for
 * window `m`, the steps after `2^(m−1)` up to `2^m`: `max[m]` is the largest
 * absolute value of a step of the window, `sign[m]` the sign of every step
 * of the window (0 when the signs differ or a step is 0), and `index[m]` the
 * index of the series at the first step of the window whose absolute value
 * is `max[m]` (`j` on the doubly-infinite walk; `NaN` when every step of the
 * window is 0 or not a number).
 */
type WindowRecord = { max: number[]; sign: number[]; index: number[] };

/**
 * True when the series of `record` seems to have no sum after window `m`.
 *
 * The slope of window `t` is `ln(max[t]/max[t − 1]) / ln(|index[t]| /
 * |index[t − 1]|)`: for terms like `c·k^p`, it is near `p`. The test is true
 * when the slopes of windows `m − 2`, `m − 1` and `m` differ by at most 0.05,
 * and each is at least −0.05, or each is at least −1.05 and every step of
 * the three windows has the same sign. Then the terms do not tend to 0
 * (`Σ (k + k!)/k!`, `Σ (−1)^k`), or they are of one sign and fall about as
 * fast as `c/k` or slower (`Σ 1/k`, `Σ (k + 1)/k²`, whose slope is
 * `−1 − 1/(k + 1)`), and the series diverges, if the slopes stay as they
 * are. The margin of 0.05 below −1 declines `Σ 1/k^p` for `1 < p ≤ 1.05`,
 * which converges too slowly for the walk to give its value anyway.
 *
 * The test reads only finitely many terms, so it can be true for a series
 * that converges. That is a decline, never a wrong value. Terms that rise and
 * then fall, as those of `Σ k²·0.99^k` do, have slopes that change from one
 * window to the next, and do not fail the test; terms like `k²·r^k` with `r`
 * nearer to 1 than about 0.9999 do, from 512 steps. The slopes of an
 * alternating series whose terms tend to 0, such as `Σ (−1)^k/√k` or
 * `Σ (−1)^k/ln(k)`, are below −0.05. A window whose largest step is 0 or
 * not a number, or whose indexes do not grow by a factor of at least 1.01
 * in absolute value, gives no slope, and the test is false.
 */
function seemsDivergent(record: WindowRecord, m: number): boolean {
  const { max, sign, index } = record;
  const slopes: number[] = [];
  for (let t = m - 2; t <= m; t++) {
    const a = Math.abs(index[t - 1]);
    const b = Math.abs(index[t]);
    if (
      !(a > 0 && b >= 1.01 * a) ||
      Math.sign(index[t]) !== Math.sign(index[t - 1])
    )
      return false;
    if (!(max[t - 1] > 0 && max[t] > 0)) return false;
    const slope = Math.log(max[t] / max[t - 1]) / Math.log(b / a);
    if (!Number.isFinite(slope)) return false;
    slopes.push(slope);
  }
  const low = Math.min(...slopes);
  if (Math.max(...slopes) - low > 0.05) return false;
  if (low >= -0.05) return true;
  if (low < -1.05) return false;
  const s = sign[m];
  return s !== 0 && sign[m - 1] === s && sign[m - 2] === s;
}

/**
 * The number of steps from which the check of absolute convergence of
 * `extrapolatedInfiniteSum()` accepts absolute partial sums that settled
 * over the last three doublings. A series that diverges as
 * slowly as `Σ 1/(k·ln k)` adds about 0.2 per doubling at 64 steps, far
 * above the tolerance of 1e-8.
 */
const ABSOLUTE_SETTLED_FROM = 64;

/** The smallest positive normal double, `2^−1022`. */
const MIN_NORMAL_DOUBLE = 2.2250738585072014e-308;

/**
 * The walk and the extrapolation of `acceleratedInfiniteSum()`. A term is
 * the value of `compiled` at the index when `compiled` is defined, else the
 * value of `body` from the interpreter.
 *
 * A compiled term that is not a finite number of at least the smallest
 * normal double sets `fast.unreliable`, and the result is then not used.
 * Such a term can be wrong in doubles where the interpreter is right: an
 * overflow gives `Infinity` or `NaN` (`2^k/k!` at `k = 1100`); an
 * intermediate value that overflows in a denominator gives 0
 * (`2^k/(k²(2^k + 1))` at `k = 1010` divides by `Infinity`), and with
 * these zeros the walk declined a convergent series; a term that underflows
 * has lost digits. A term that is 0 in exact arithmetic sets the flag too,
 * and the interpreter walk then gives the result.
 *
 * On the doubly-infinite walk, the symmetric pairs cancel, so a divergent
 * series can have settled partial sums (`Σ k` over ℤ pairs to 0 at every
 * step: the Cauchy principal value, not a sum). Only an absolutely
 * convergent series has a sum over ℤ that does not depend on the order of
 * its terms, so an accepted value is returned only when the absolute series
 * converges too. When every term walked before the acceptance has one sign,
 * the absolute series is the series, up to its sign, and it converges.
 * Else the partial sums of the absolute series after 1, 2, 4, … steps,
 * recorded during the walk, must extrapolate with the tolerance of the
 * first acceptance below, or settle over the last doubling windows: their
 * values after n/4, n/2 and n steps differ by at most 1e-8 of the last, for
 * some power of two n from `ABSOLUTE_SETTLED_FROM` to 2¹⁵. That test walks
 * further by doublings, from the steps already taken, until the sums settle
 * or the walk reaches 2¹⁵ steps; during it a compiled term
 * that is finite and below the smallest normal double does not set
 * `fast.unreliable`: the value was accepted before the test, and such a
 * term does not change the absolute sum by more than its tolerance.
 * (CE-1285: the walk to 2¹⁵ steps ran for every sum over ℤ, and the
 * compiled `2^−|k|` underflows there, so the interpreter walked 2¹⁶ terms.)
 */
function extrapolatedInfiniteSum(
  body: Expression,
  limits: Expression,
  ce: ComputeEngine,
  compiled: ((vars: Record<string, number>) => number) | undefined,
  fast: FastWalkReport = { unreliable: false, miss: Infinity }
): Expression | undefined {
  const walk = infiniteSeriesWalk(limits);
  if (walk === undefined) return undefined;
  const { index, termIndexAt, doubly } = walk;

  // A polynomial denominator with a zero at an integer index of the domain
  // makes the sum undefined. The walk below evaluates at most 2¹⁵ terms
  // (`MAX_TERMS`), so a pole beyond them (`Σ_{k≥1} 1/(k² − 10¹²)`, pole at
  // k = 10⁶) is never seen, and the extrapolation would return a finite
  // number for a sum that has none. The domain follows the walk: upward
  // from the lower bound, downward from the upper bound, or all integers. A
  // denominator whose root scan is too long to run is not proved pole-free,
  // and declines too.
  const domain: IndexDomain = doubly
    ? 'all'
    : termIndexAt(1) > termIndexAt(0)
      ? { from: termIndexAt(0) }
      : { to: termIndexAt(0) };
  for (const den of denominatorsOf(body)) {
    const root = polynomialIntegerRootIn(den, index, domain);
    if (root === true || root === undefined) return undefined;
  }

  // Set during the walk by doublings of the check of absolute convergence
  // (see the doc comment).
  let absoluteWalk = false;
  // Numeric value of the body at integer index `k` (real series only).
  const term = (k: number): number => {
    if (compiled !== undefined) {
      const v = compiled({ [index]: k });
      if (
        !Number.isFinite(v) ||
        (Math.abs(v) < MIN_NORMAL_DOUBLE && !absoluteWalk)
      )
        fast.unreliable = true;
      return v;
    }
    assignLoopIndex(ce, index, k);
    return numericValueOf(body) ?? NaN;
  };
  // One schedule step contributes one series term — or, on the symmetric
  // doubly-infinite walk, the pair `f(j) + f(−j)` (`f(0)` alone at j = 0).
  // `absAccum` is the partial sum of the absolute series, and `signs` has
  // bit 1 set after a positive term, bit 2 after a negative term.
  let absAccum = 0;
  let signs = 0;
  const addTerm = (t: number): number => {
    absAccum += Math.abs(t);
    if (t > 0) signs |= 1;
    else if (t < 0) signs |= 2;
    return t;
  };
  const termAt = doubly
    ? (j: number): number =>
        j === 0 ? addTerm(term(0)) : addTerm(term(j)) + addTerm(term(-j))
    : (j: number): number => addTerm(term(termIndexAt(j)));
  // `absAccum` after each step whose number is a power of two.
  const absAt: number[] = [];

  // Partial sum over schedule steps 0..J, accumulated across the strictly
  // increasing (doubling) schedule `extrapolate` samples. Bound total work: on
  // overflow the sequence stops changing, which would masquerade as
  // convergence, so record it and reject below.
  // Cap total term evaluations near the historical truncation budget:
  // convergent smooth series reach machine precision from ~2¹⁰ terms, well
  // under this, while a divergent/non-converging series stops here, trips
  // `overflow`, and is rejected below without a runaway grind.
  const MAX_TERMS = 1 << 15; // 32768
  let cachedJ = -1;
  let cachedSum = 0;
  let overflow = false;
  // The partial sums after 2ᵏ and 2ᵏ + 1 steps, for the fitted-exponent
  // extrapolation that runs when the two acceptances below fail.
  const tailSamples = new DoublingSamples();
  // The windows of the interpreter walk, for its divergence test
  // (`seemsDivergent`), and the largest step and the sign of the steps of
  // the current window (`NaN` before its first step).
  const windows: WindowRecord = { max: [], sign: [], index: [] };
  let windowMax = 0;
  let windowMaxIndex = NaN;
  let windowSign = NaN;
  // Set when the walk stops before its end, and the sum declines.
  let declined = false;
  const partialSum = (x: number): number => {
    if (declined) return NaN;
    let j = Math.round(x);
    if (j < 0) return 0;
    if (j > MAX_TERMS) {
      j = MAX_TERMS;
      overflow = true;
    }
    // The schedule is monotone increasing; guard defensively anyway.
    if (j < cachedJ) {
      cachedJ = -1;
      cachedSum = 0;
      absAccum = 0;
    }
    for (let i = cachedJ + 1; i <= j; i++) {
      const step = termAt(i);
      cachedSum += step;
      tailSamples.record(i, cachedSum);
      if ((i & (i - 1)) === 0) absAt[i] = absAccum;
      // The walk to `MAX_TERMS` honors the engine deadline (the extrapolation
      // does through its `deadline` option, this loop must on its own).
      if ((i & 0xff) === 0) checkDeadline(ce._deadlineFrame);
      // A partial sum that is not a finite number stays so, and every
      // acceptance below then declines: the walk stops. A term at a pole
      // (`(k + 1)!/(k!·k²)` at `k = 0`) made the interpreter walk run to
      // `MAX_TERMS` before it declined.
      if (!Number.isFinite(cachedSum)) {
        declined = true;
        return NaN;
      }
      // The interpreter walk stops when the series does not converge
      // (`DIVERGENCE_TEST_FROM`).
      if (compiled === undefined) {
        if (Math.abs(step) > windowMax) {
          windowMax = Math.abs(step);
          windowMaxIndex = doubly ? i : termIndexAt(i);
        }
        const s = Math.sign(step);
        windowSign = Number.isNaN(windowSign) || windowSign === s ? s : 0;
        if (i >= 1 && (i & (i - 1)) === 0) {
          const m = 31 - Math.clz32(i);
          windows.max[m] = windowMax;
          windows.sign[m] = windowSign;
          windows.index[m] = windowMaxIndex;
          windowMax = 0;
          windowMaxIndex = NaN;
          windowSign = NaN;
          if (i >= DIVERGENCE_TEST_FROM && seemsDivergent(windows, m)) {
            declined = true;
            return NaN;
          }
        }
      }
    }
    cachedJ = j;
    return cachedSum;
  };

  // `contract: 0.5` samples S at exact powers of two (see doc comment);
  // `power: 1` matches the integer-power `1/N` tail expansion.
  const [val, err] = extrapolate(partialSum, Infinity, {
    contract: 0.5,
    step: 1,
    power: 1,
    atol: 1e-14,
    rtol: 1e-12,
    maxeval: 64,
    deadline: ce._deadline,
  });
  if (declined) return undefined;

  // The partial sum of the absolute series after `x` steps, for `x` a
  // power of two: recorded when the walk passed it, else walked to.
  const absPartialSum = (x: number): number => {
    const j = Math.round(x);
    if (j > MAX_TERMS) return NaN;
    if (j > cachedJ) partialSum(j);
    return declined ? NaN : (absAt[j] ?? NaN);
  };
  // True when the absolute series converges (see the doc comment).
  const absolutelyConvergent = (): boolean => {
    if (signs !== 3) return true;
    const [absVal, absErr] = extrapolate(absPartialSum, Infinity, {
      contract: 0.5,
      step: 1,
      power: 1,
      atol: 1e-14,
      rtol: 1e-12,
      maxeval: 64,
      deadline: ce._deadline,
    });
    if (declined) return false;
    if (
      Number.isFinite(absVal) &&
      absErr <= Math.max(1e-10, 1e-9 * Math.abs(absVal))
    )
      return true;
    // The absolute sums after `n/4`, `n/2` and `n` steps differ by at most
    // 1e-8 of the last.
    const settledAt = (n: number): boolean => {
      const a1 = absAt[n / 4];
      const a2 = absAt[n / 2];
      const a3 = absAt[n];
      const absTol = 1e-8 * Math.max(1, a3);
      return Number.isFinite(a3) && a3 - a2 <= absTol && a2 - a1 <= absTol;
    };
    const walked = 2 ** Math.floor(Math.log2(Math.max(1, cachedJ)));
    absoluteWalk = true;
    try {
      for (
        let n = Math.max(walked, ABSOLUTE_SETTLED_FROM);
        n <= MAX_TERMS;
        n *= 2
      ) {
        partialSum(n);
        if (declined) return false;
        if (settledAt(n)) return true;
      }
    } finally {
      absoluteWalk = false;
    }
    return false;
  };
  // The result for an accepted value `v`. A decline for a series that does
  // not converge absolutely is final: the interpreter walk does not run
  // again (`acceleratedInfiniteSum()`).
  const accept = (v: number): Expression | undefined => {
    if (!doubly || absolutelyConvergent()) return ce.number(v);
    fast.miss = Infinity;
    return undefined;
  };

  // Require genuine convergence (a divergent or non-smooth series stalls with
  // a large error estimate) before trusting the accelerated value.
  //
  // The schedule samples the partial sums after 1, 2, 4, 8, … steps only,
  // so every sample has the same parity. A series whose terms do not tend to
  // 0 but alternate with period 2 then looks converged: every sample of
  // `Σ_{k≥1} (−1)^k` is −1, and `.N()` returned −1 for a series that has no
  // sum. So the partial sums one step later (the other parity) must not
  // extrapolate to another value. When their extrapolation does not
  // converge, the second and third acceptances decide, and each checks the
  // other parity. That schedule starts at 2 steps
  // (`step: 2`), so its samples are at 3, 5, 9, 17, … steps and all share
  // one parity; starting at 1 would put the first sample (2 steps) at the
  // other parity and spoil the extrapolation of a convergent alternating
  // series (`Σ (−1)^k / k`).
  if (!overflow && Number.isFinite(val)) {
    const tol = Math.max(1e-10, 1e-9 * Math.abs(val));
    if (err <= tol) {
      const [shifted, shiftedErr] = extrapolate(
        (x) => partialSum(x + 1),
        Infinity,
        {
          contract: 0.5,
          step: 2,
          power: 1,
          atol: 1e-14,
          rtol: 1e-12,
          maxeval: 64,
          deadline: ce._deadline,
        }
      );
      if (
        !overflow &&
        Number.isFinite(shifted) &&
        shiftedErr <= tol &&
        Math.abs(shifted - val) <= 10 * tol
      )
        return accept(val);
      if (overflow || declined || !Number.isFinite(shifted)) return undefined;
      fast.miss = Math.max(
        shiftedErr / tol,
        Math.abs(shifted - val) / (10 * tol)
      );
      // The extrapolation of the other parity converged to another value:
      // the partial sums alternate (`Σ_{k≥1} (−1)^k`), and the series has
      // no sum. When it did not converge, it can have stopped on its
      // `breaktol` after a few samples, as for `Σ_{n≥0} n·2^−n`, whose
      // first term is 0: the second acceptance below decides. (CE-1766.)
      if (shiftedErr <= tol) return undefined;
    } else fast.miss = err / tol;
  }

  // Second acceptance, for OSCILLATING absolutely-convergent series
  // (`Σ sinc³(n)` over ℤ): their partial sums settle but have no smooth
  // `1/N` expansion, so the Neville tableau above cannot certify them.
  // Accept the deepest partial sum when the last DOUBLING windows are
  // Cauchy — each window's contribution ≤ ~1e-8 of the total. A divergent
  // series cannot pass: even `Σ 1/(n·ln n)` (divergence slower than any
  // p-series) adds ~3e-2 per doubling at this depth, orders of magnitude
  // over the tolerance, and anything slower still fails the window test
  // rather than sneaking through as "settled".
  // The windows end at the same parity, so the last step must be small as
  // well: a series whose terms alternate without tending to 0
  // (`Σ cos(πk)`) has settled windows and no sum.
  const s1 = partialSum(MAX_TERMS / 4);
  const s2 = partialSum(MAX_TERMS / 2);
  const s0 = partialSum(MAX_TERMS - 1);
  const s3 = partialSum(MAX_TERMS);
  if (!Number.isFinite(s3)) return undefined;
  const tol = 1e-8 * Math.max(1, Math.abs(s3));
  if (
    Math.abs(s3 - s2) <= tol &&
    Math.abs(s2 - s1) <= tol &&
    Math.abs(s3 - s0) <= tol
  )
    return accept(s3);

  // Third acceptance, for a smooth tail that is not an expansion in integer
  // powers of 1/N: `Σ 1/n^1.5` (tail ~ N^−0.5) and `Σ ln(n)/n²` (tail
  // ~ ln(N)/N). The walk above reached MAX_TERMS, so every sample is present.
  const fitted = fittedExponentLimit(tailSamples);
  return fitted === undefined ? undefined : accept(fitted);
}

/**
 * Accelerated `.N()` of a convergent infinite product
 * `Π_{k=a}^∞ f(k)`. For positive real factors, accumulate
 * `L(N) = Σ log(f(k))` and Richardson-extrapolate `L(N)` using the same
 * doubling schedule as infinite sums, then return `exp(L(∞))`.
 *
 * Restricting factors to finite positive reals avoids branch/sign ambiguity;
 * a zero-crossing or oscillatory product declines, and the caller keeps the
 * expression unevaluated (never a truncated partial product).
 */
export function acceleratedInfiniteProduct(
  body: Expression | undefined,
  limits: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!body) return undefined;
  // Same walk normalization as `acceleratedInfiniteSum` (forward, reflected,
  // and `Element` spellings). The symmetric doubly-infinite walk is declined:
  // its per-step PAIRING has no log-domain analog worth the branch risk.
  const walk = infiniteSeriesWalk(limits);
  if (walk === undefined || walk.doubly) return undefined;
  return acceleratedInfiniteProductWalk(body, walk, ce);
}

/** The walk of `acceleratedInfiniteProduct()`. */
function acceleratedInfiniteProductWalk(
  body: Expression,
  walk: { index: string; termIndexAt: (j: number) => number },
  ce: ComputeEngine
): Expression | undefined {
  const { index, termIndexAt } = walk;

  let invalid = false;
  const logTerm = (k: number): number => {
    assignLoopIndex(ce, index, k);
    const value = numericValueOf(body);
    if (value === undefined || !(value > 0)) {
      invalid = true;
      return NaN;
    }
    return Math.log(value);
  };

  const MAX_TERMS = 1 << 15;
  let cachedJ = -1;
  let cachedLogSum = 0;
  let overflow = false;
  const tailSamples = new DoublingSamples();
  const partialLogSum = (x: number): number => {
    if (invalid) return NaN;
    let j = Math.round(x);
    if (j < 0) return 0;
    if (j > MAX_TERMS) {
      j = MAX_TERMS;
      overflow = true;
    }
    if (j < cachedJ) {
      cachedJ = -1;
      cachedLogSum = 0;
    }
    for (let i = cachedJ + 1; i <= j; i++) {
      cachedLogSum += logTerm(termIndexAt(i));
      // The product is then declined: the walk stops, as the sum's does. The
      // factor `1/k!` is 0 as a double from `k = 171`, and the walk computed
      // the exact factorials up to `MAX_TERMS`.
      if (invalid) return NaN;
      tailSamples.record(i, cachedLogSum);
      // The walk to `MAX_TERMS` honors the engine deadline, as the sum's does.
      if ((i & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    }
    cachedJ = j;
    return cachedLogSum;
  };

  const [logValue, error] = extrapolate(partialLogSum, Infinity, {
    contract: 0.5,
    step: 1,
    power: 1,
    atol: 1e-14,
    rtol: 1e-12,
    maxeval: 64,
    deadline: ce._deadline,
  });

  if (invalid) return undefined;
  const tol = Math.max(1e-10, 1e-9 * Math.abs(logValue));
  if (overflow || !Number.isFinite(logValue) || !(error <= tol)) {
    // A log tail that is not an expansion in integer powers of 1/N
    // (`Π (1 + 1/k^1.5)`): extrapolate with a fitted exponent, as
    // `acceleratedInfiniteSum` does. That check includes the parity check.
    partialLogSum(MAX_TERMS);
    if (invalid) return undefined;
    const fitted = fittedExponentLimit(tailSamples);
    if (fitted === undefined) return undefined;
    const value = Math.exp(fitted);
    return Number.isFinite(value) ? ce.number(value) : undefined;
  }
  // The same parity check as `acceleratedInfiniteSum`: the samples after 1,
  // 2, 4, … steps share one parity, so a product whose factors alternate
  // without tending to 1 looks converged (`Π 2^((−1)^k)` is 0.5 at every
  // sample and has no limit). The partial products one step later must
  // extrapolate to the same value.
  const [shifted, shiftedError] = extrapolate(
    (x) => partialLogSum(x + 1),
    Infinity,
    {
      contract: 0.5,
      step: 2,
      power: 1,
      atol: 1e-14,
      rtol: 1e-12,
      maxeval: 64,
      deadline: ce._deadline,
    }
  );
  if (
    invalid ||
    overflow ||
    !Number.isFinite(shifted) ||
    !(shiftedError <= tol) ||
    Math.abs(shifted - logValue) > 10 * tol
  )
    return undefined;
  const value = Math.exp(logValue);
  return Number.isFinite(value) ? ce.number(value) : undefined;
}

export type IndexingSet = {
  index: string | undefined;
  lower: number;
  upper: number;
  isFinite: boolean;
  /**
   * The floor of the exact value of each bound, read only for a finite range
   * with a bound beyond `Number.MAX_SAFE_INTEGER`, where `lower` and `upper`
   * can be rounded (`2^60 + 3` reads `2^60`). Absent when a bound has no
   * exact value to read.
   */
  exactLower?: bigint;
  exactUpper?: bigint;
};

/**
 * IndexingSet is an expression describing an index variable
 * and a range of values for that variable.
 *
 * Note that when this function is called the indexing set is assumed to be canonical: 'Hold' has been handled, the indexing set is a tuple, and the bounds are canonical.
 *
 * This can take several valid forms:
 * - a symbol, e.g. `n`, the upper and lower bounds are assumed ot be infinity
 * - a tuple, e.g. `["Pair", "n", 1]` or `["Tuple", "n", 1, 10]` with one
 *   or two bounds
 *
 * The result is a normalized version that includes the index, the lower and
 * upper bounds of the range, and a flag indicating whether the range is finite.
 * @param indexingSet
 * @returns
 */
export function normalizeIndexingSet(indexingSet: Expression): IndexingSet {
  console.assert(indexingSet?.operator === 'Limits');
  console.assert(
    isFunction(indexingSet),
    'Indexing set must be a function expression'
  );

  let lower = 1;
  let upper = lower + MAX_ITERATION;
  let index: string | undefined = undefined;
  let isFinite = true;

  // We've asserted it's a function above; narrow the type
  const fn = indexingSet as Expression &
    import('../global-types.js').FunctionInterface;
  const op1 = fn.op1;
  index = isSymbol(op1) ? op1.symbol : undefined;
  console.assert(index !== undefined, 'Indexing set must have an index');
  // `bigopBoundValue`, not `.re`: a closed bound expression (`Length(P)`) has
  // no machine value until it is evaluated. See item 125 there.
  lower = Math.floor(bigopBoundValue(fn.op2));
  if (isNaN(lower)) lower = 1;

  if (!Number.isFinite(lower)) isFinite = false;

  const op3 = fn.op3;
  const op3Sym = isSymbol(op3) ? op3.symbol : undefined;
  if (op3Sym === 'Nothing' || op3.isInfinity) {
    isFinite = false;
    upper = Infinity;
  } else {
    const op3Value = bigopBoundValue(op3);
    if (!isNaN(op3Value)) upper = Math.floor(op3Value);
    if (!Number.isFinite(upper)) isFinite = false;
  }

  // Truncate infinite ranges to a finite iteration window so `lower` and
  // `upper` are always usable as loop bounds:
  // - (lower..∞)  → lower .. lower + MAX_ITERATION
  // - (−∞..upper) → upper − MAX_ITERATION .. upper
  // - (−∞..∞)    → symmetric window around 0 (previously this produced an
  //   empty range, so e.g. Σ_{n=−∞}^{∞} sinc³(n) evaluated to 0)
  if (!isFinite) {
    if (!Number.isFinite(lower) && !Number.isFinite(upper)) {
      lower = -MAX_ITERATION / 2;
      upper = lower + MAX_ITERATION;
    } else if (!Number.isFinite(lower)) {
      lower = upper - MAX_ITERATION;
    } else {
      upper = lower + MAX_ITERATION;
    }
  }

  if (
    isFinite &&
    (Math.abs(lower) > Number.MAX_SAFE_INTEGER ||
      Math.abs(upper) > Number.MAX_SAFE_INTEGER)
  ) {
    const exactLower = exactIntegerBound(fn.op2);
    const exactUpper = exactIntegerBound(op3);
    // Exact bounds in reverse order are an empty range, even when they round
    // to the same double (`2^60 + 3` and `2^60`): `-Infinity` makes it empty
    // for every reader of `upper`.
    if (
      exactLower !== undefined &&
      exactUpper !== undefined &&
      exactUpper < exactLower
    )
      upper = -Infinity;
    return { index, lower, upper, isFinite, exactLower, exactUpper };
  }

  return { index, lower, upper, isFinite };
}

/**
 * The floor of the exact value of a big-op bound, or `undefined` when the
 * bound has no value that can be read exactly: a bound with a free symbol, an
 * impure bound, or a value that is not a machine double or an exact integer
 * (an exact rational, a big float).
 *
 * A machine double is its own exact value. The bound is evaluated without
 * `numericApproximation`, so `2^60 + 3` keeps the digits that
 * `bigopBoundValue` rounds away. As in `bigopBoundValue`, an impure bound is
 * not evaluated.
 */
function exactIntegerBound(bound: Expression): bigint | undefined {
  let value = bound;
  if (!isNumber(value)) {
    if (!bound.isPure) return undefined;
    value = bound.evaluate();
    if (!isNumber(value)) return undefined;
  }
  const num = value.numericValue;
  if (typeof num === 'number')
    return Number.isFinite(num) ? BigInt(Math.floor(num)) : undefined;
  return exactIntegerValue(num) ?? undefined;
}

export function normalizeIndexingSets(
  ops: ReadonlyArray<Expression>
): IndexingSet[] {
  return ops.map((op) => normalizeIndexingSet(op));
}

/**
 * Return the first indexing set whose bounds cannot be faithfully enumerated
 * at `number` precision, or `undefined` if they all can.
 *
 * Above `Number.MAX_SAFE_INTEGER` the spacing between representable values is
 * greater than 1, so `current + 1` rounds back to `current` and the odometer
 * wheel can never walk the range: the reduction would silently yield a single
 * term for bounds that nominally describe many. An empty range
 * (`upper < lower`) is not affected: the rounding to a double does not
 * reverse the order of two values, so the exact range is empty too, and
 * `normalizeIndexingSet` sets `upper` to `-Infinity` for exact bounds in
 * reverse order that round to the same double.
 *
 * A range that is DEGENERATE at `number` precision (`lower === upper`) has
 * one term only when the exact bounds are equal and the double is their exact
 * value: `2^60 + 3` and `2^60` are the same double, and the one term the loop
 * gives for `Σ_{j=2^60}^{2^60+3} j` is wrong. So such a range is accepted only
 * when `exactLower`, `exactUpper` and `lower` are the same integer.
 *
 * Only the magnitude of the bounds is considered, not their integrality: a
 * fractional bound (`Σ_{n=1}^{10.5}`) enumerates fine and must keep doing so.
 */
export function nonEnumerableIndexingSet(
  indexingSets: IndexingSet[]
): IndexingSet | undefined {
  return indexingSets.find(
    ({ lower, upper, isFinite, exactLower, exactUpper }) => {
      const hi = !isFinite ? lower + MAX_ITERATION : upper;
      if (hi < lower) return false;
      if (
        Math.abs(lower) <= Number.MAX_SAFE_INTEGER &&
        Math.abs(hi) <= Number.MAX_SAFE_INTEGER
      )
        return false;
      if (hi > lower) return true;
      return !(
        exactLower !== undefined &&
        exactLower === exactUpper &&
        exactLower === BigInt(lower)
      );
    }
  );
}

/**
 * Stream the cartesian product of the indexing sets, one index tuple at a
 * time, instead of materializing it.
 *
 * A big-op with a large *finite* bound (`Σ_{i=1}^{10⁸}`) used to allocate one
 * one-element array per index value *before* the reducer ran a single step,
 * so the process died of heap exhaustion before any deadline could be
 * consulted. Streaming keeps allocation O(number of indexes) and lets the
 * caller check the deadline between terms.
 *
 * The yielded array is REUSED between iterations: consumers must read the
 * values out (as `reduceBigOp` does when assigning the loop indexes) and must
 * not retain it.
 *
 * Yields the full n-dimensional product: for `k` indexing sets every tuple has
 * length `k`, and the last index varies fastest (odometer order). (A previous
 * fold-based implementation collapsed every tuple to length 2 for three or
 * more indexing sets, dropping all but the last two dimensions.)
 *
 * Callers are expected to have rejected bounds that cannot be walked at
 * `number` precision — see `nonEnumerableIndexingSet`.
 */
export function* indexingSetCartesianProductIterator(
  indexingSets: IndexingSet[]
): Generator<number[]> {
  console.assert(indexingSets.length > 0, 'Indexing sets must not be empty');

  const bounds = indexingSets.map(({ lower, upper, isFinite }) => ({
    lower,
    upper: !isFinite ? lower + MAX_ITERATION : upper,
  }));

  // An empty range in any dimension makes the whole product empty.
  if (bounds.some(({ lower, upper }) => upper < lower)) return;

  const n = bounds.length;
  const current = bounds.map((x) => x.lower);
  const tuple = new Array<number>(n);

  while (true) {
    for (let i = 0; i < n; i++) tuple[i] = current[i];
    yield tuple;

    // Odometer increment: the last index varies fastest.
    let i = n - 1;
    while (i >= 0) {
      // Above `Number.MAX_SAFE_INTEGER`, `+ 1` rounds back to the same value:
      // the wheel can never reach its upper bound, so treat a non-advancing
      // increment as an exhausted wheel instead of spinning forever.
      const next = current[i] + 1;
      if (next <= bounds[i].upper && next !== current[i]) {
        current[i] = next;
        break;
      }
      current[i] = bounds[i].lower;
      i -= 1;
    }
    if (i < 0) return; // All the odometer wheels wrapped: we're done.
  }
}

/** Given a sequence of arguments, return an array of Limits:
 *
 * - ["Range", 1, 10] -> ["Limits", "Nothing", 1, 10]
 * - [Tuple, "x", 1, 10] -> ["Limits", "x", 1, 10]
 * - "x", 0, "Pi" -> ["Limits", "x", 0, "Pi"]
 * - "x", 10 -> ["Limits", "x", "Nothing", 10]
 * - "x", "y" -> ["Limits", "x", "Nothing", "Nothing"],
 *   ["Limits", "y", "Nothing", "Nothing"]
 * - an operand of any other form is an `incompatible-type` error; an
 *   operand that is already an `Error` is kept as it is.
 *
 */
export function canonicalLimitsSequence(
  ops: ReadonlyArray<Expression>,
  options: { engine: ComputeEngine }
): Expression[] {
  const ce = options.engine;
  const result: Expression[] = [];
  // An operand that is not a limit is an error: leaving it out would make the
  // integral indefinite (`(x, 0, 1, 2)` has a step, which bounds have no
  // slot for; `x in 0..1` is the discrete range {0, 1}; a set has no order).
  const notALimit = (op: Expression) =>
    ce.typeError(parseType('tuple<symbol, any, any>'), undefined, op);
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    // A parenthesized tuple parsed from LaTeX (`\mathrm{Integrate}(x, (x, 0,
    // 1))`) is still `Delimiter(Sequence(x, 0, 1), "(,)")` in the held
    // operand. It is read as the `Tuple(x, 0, 1)` it denotes, with the same
    // arity rule. Before, no branch below matched it, and the operand was
    // dropped without a diagnostic: the integral became indefinite.
    const tuple = parenthesizedTupleOperands(op);
    if (tuple !== undefined) {
      result.push(
        tuple.length >= 1 && tuple.length <= 3
          ? (canonicalLimits(tuple, options) ?? ce.error('missing'))
          : notALimit(op)
      );
      continue;
    }
    if (op.operator === 'Range') {
      // ["Range", 1, 10]
      const rangeFn = op as Expression &
        import('../global-types.js').FunctionInterface;
      result.push(
        canonicalLimits([ce.Nothing, rangeFn.op1, rangeFn.op2], options) ??
          ce.error('missing')
      );
    } else if (
      op.operator &&
      ['Limits', 'Tuple', 'Triple', 'Pair', 'Single', 'Hold'].includes(
        op.operator
      )
    ) {
      // ["Tuple", "n", 1, 10]
      // ["Limits", "n", 1, 10]
      // ["Hold", "x"]
      const fnOp = op as Expression &
        import('../global-types.js').FunctionInterface;
      // A 4-operand spec `(x, lo, hi, step)` is a *stepped* iterator, and
      // integration bounds have no step slot: it is an error. Read by
      // `canonicalLimits`'s arity chain, it would leave `index`/`lower` at
      // `Nothing` and `upper` at its `ops[1]` initializer, the nonsense
      // `Limits(Nothing, Nothing, lo)` (and a sign-flipped result).
      result.push(
        fnOp.ops.length <= 3
          ? (canonicalLimits(fnOp.ops, options) ?? ce.error('missing'))
          : notALimit(op)
      );
    } else if (isSymbol(op)) {
      // The flat spelling: a variable, optionally followed by its bounds.
      // `"x", "y", "z"` is the triple indefinite integral in `x`, `y` and
      // `z`; `"x", 0, "b"` is `x` from 0 to `b`; `"x", 10` is `x` up to 10.
      // `flatLimitsSpan()` (`boxed-expression/binding-sites.ts`) has the
      // complete rules.
      const span = flatLimitsSpan(ops, i);
      if (span === 3) {
        // "n", 1, 10
        result.push(
          canonicalLimits([op, ops[i + 1], ops[i + 2]], options) ??
            ce.error('missing')
        );
        i += 2;
      } else if (span === 2) {
        // "n", 10
        result.push(
          canonicalLimits([op, ops[i + 1]], options) ?? ce.error('missing')
        );
        i += 1;
      } else {
        // "x"
        result.push(canonicalLimits([op], options) ?? ce.error('missing'));
      }
    } else result.push(op.operator === 'Error' ? op : notALimit(op));
  }

  return result;
}

export function canonicalLimits(
  ops: ReadonlyArray<Expression>,
  { engine: ce }: { engine: ComputeEngine }
): Expression | null {
  if (ops.length === 1) {
    // ["Limits", "n"]
    // ["Limits", ["Hold", "n"]]
    // ["Limits", "10"] --> ???
    const op = ops[0];
    if (isSymbol(op)) return ce._fn('Limits', [op, ce.Nothing, ce.Nothing]);
    if (isFunction(op, 'Hold')) return canonicalLimits(op.ops, { engine: ce });

    // We didn't find a symbol, so we can't create a Limits expression
    return ce._fn('Limits', [ce.typeError('symbol', undefined, op)]);
  } else if (ops.length > 1) {
    let index: Expression = ce.Nothing;
    let lower: Expression | null = ce.Nothing;
    let upper: Expression | null = ops[1].canonical;
    if (ops.length === 2) {
      // ["Limits", "n", 10]
      // ["Limits", ["Hold", "n"], 10]]
      // ["Limits", 0, 10]
      if (isFunction(ops[0], 'Hold')) {
        index = ops[0].op1;
        upper = ops[1].canonical;
      } else if (isSymbol(ops[0])) {
        index = ops[0];
        upper = ops[1].canonical;
      } else {
        index = ce.Nothing;
        lower = ops[0].canonical;
        upper = ops[1].canonical;
      }
    } else if (ops.length === 3 || ops.length === 4) {
      index = ops[0] ?? ce.Nothing;
      lower = ops[1]?.canonical ?? ce.Nothing;
      upper = ops[2]?.canonical ?? ce.Nothing;
    }
    if (isFunction(index, 'Hold')) index = index.op1;

    if (!isSymbol(index)) index = ce.typeError('symbol', index.type, index);

    // `["Limits", "i", 1, 10, 2]`: the fourth operand is the step, as in the
    // Wolfram iterator `{i, imin, imax, di}`. A big operator reads a stepped
    // clause as `Element(i, Range(1, 10, 2))` (`canonicalIndexingSet()`).
    if (ops.length === 4)
      return ce._fn('Limits', [index, lower, upper, ops[3].canonical]);
    return ce._fn('Limits', [index, lower, upper]);
  }
  return null;
}

/** Return a limit/indexing set in canonical form as a `Limits` expression
 * with:
 * - `index` (a symbol), `Nothing` if none is present
 * - `lower` (a number), `Nothing` if none is present
 * - `upper` (a number), `Nothing` if none is present
 *
 * Or, for Element expressions, preserve them in canonical form.
 *
 * Assume we are in the context of a big operator
 * (i.e. `pushScope()` has been called)
 */
/**
 * A summation/product limit (lower or upper bound) must be numeric. Accept a
 * `Nothing` sentinel (an open bound), an already-invalid operand, and anything
 * that could evaluate to a number (a number literal, a numeric expression, or
 * an unknown symbol). Reject a *provably* non-numeric bound (a string, a
 * boolean) with a type error so the enclosing big-op stays symbolic instead of
 * silently coercing it — e.g. `Sum(x, (x, "lo", 10))` must not read "lo" as 1
 * and evaluate to 55.
 *
 * A bound that may be ABSENT is accepted too: a piecewise expression with no
 * default arm — a `Which` with no literal-`True` clause, or an `If` with no
 * else branch — types `missing | real`, which is not provably non-numeric.
 * Its present values are numbers, and when it is absent the numeric slot
 * normalizes the absence to `NaN` at evaluation (`docs/ERROR-MODEL.md` §3);
 * a type error at boxing would blame the bound instead.
 *
 * A bound WRITTEN as an absence is different: the literal `NaN` and the
 * symbol `Missing` are never a usable bound, so both are rejected here, at
 * boxing, as the string is — a program defect with an early diagnostic, not
 * a run-time value to propagate. (Ruled 2026-09-09: a literal `NaN` bound
 * used to be accepted and then left the operator symbolic, while a literal
 * `Missing` bound erred; a bound that only EVALUATES to an absence, such as
 * a piecewise call, keeps the run-time reading and the operator answers
 * `NaN`.)
 *
 * A bound whose type only COULD be a number is accepted too: a union with a
 * number arm (`broadcastable<number | tuple>`, `number | string`) or a top
 * type such as `value` or `expression` (`couldMatch`), as the bound of an
 * integral, or the operand of `Mod` or `Max`, accepts it. Such a bound was
 * refused (Tycho row 421), and `f(x) = Σ_{n=1}^{x} n²` over that declaration
 * never registered. It is a bound that may not be a number
 * (`boundMayNotBeNumber()`): no closed form substitutes it, and two equal
 * ones are not folded to one term, so a sum or product with a symbol of
 * that type as a bound evaluates only when the symbol's value is a number.
 * A call that substitutes a value that is not a number into the bound
 * (`s("a")`, `s((3, 4))`) is refused here, as a literal string is.
 */
function checkBound(bound: Expression | null): Expression | null {
  if (bound === null) return null;
  if (isSymbol(bound) && bound.symbol === 'Nothing') return bound;
  if (!bound.isValid) return bound;
  if (isNumber(bound) && bound.isNaN === true)
    return bound.engine.typeError('number', bound.type, bound);
  if (bound.isNumber) return bound;
  const t = bound.type;
  if (isNumericBoundType(t) || couldMatch(t.type, 'number')) return bound;
  return bound.engine.typeError('number', t, bound);
}

/**
 * Whether the type of a bound says it is a number: a numeric type, a numeric
 * slot that may be absent (`missing | real`, see `checkBound`), or a type
 * that says nothing (`unknown`, `any`), which keeps the reading the engine
 * gives an undeclared symbol.
 */
function isNumericBoundType(t: Expression['type']): boolean {
  return (
    t.isUnknown ||
    t.type === 'any' ||
    t.matches('number') ||
    numericMissingSlot(t.type)
  );
}

/**
 * Whether a bound that `checkBound` accepted may hold a value that is not a
 * number: its type is a union with a number arm, or a top type such as
 * `value` (`x: number | string`, `x: broadcastable<number | tuple>`). Such a
 * bound is not substituted by a closed form (`Π_{k=1}^{y} k = y!` with a
 * tuple `y` gave a tuple, since `Factorial` maps over a collection) and is
 * not a point when the two bounds are the same (`Σ_{n=x}^{x} 1` folded to 1
 * with a string `x`).
 */
function boundMayNotBeNumber(bound: Expression): boolean {
  if (isSymbol(bound) && bound.symbol === 'Nothing') return false;
  return !isNumericBoundType(bound.type);
}

/**
 * Type the fresh binding of a loop or big-operator index from the collection
 * it iterates, as a CONTRACT rather than a guess.
 *
 * The binder hook declares an `Element` index as an inferred `unknown`
 * binding; `._infer(…, 'narrow')` accepts that binding and carries the
 * machinery a raw `def.type` write skips (the resolve-only guard, the
 * inference state event, the same-type no-op that preserves `BoxedType`
 * identity).
 *
 * Callers: `canonicalIndexingSet` below (a `Sum`/`Product` `Element` clause)
 * and `canonicalLoopLike` (`library/control-structures.ts`, a `Loop` or
 * `Comprehension` clause).
 */
export function bindIndexAuthoritatively(
  ce: ComputeEngine,
  binding: Expression,
  type: Type
): void {
  // An element type with a kind arm (`residue`, a nominal kind `gf8`) makes
  // the index a symbol that holds a kind value. The recognition of such a
  // symbol in the body reads the declared types of the symbols only when the
  // declaration gate of the engine is open (`residue-class.ts`), and a
  // narrowing by `_infer()` does not open it, as a declaration does. Without
  // this, the body of `Sum(k/k, Element(k, [c1, c2]))` was canonicalized
  // with an index typed `residue` that was not recognized, `k/k` folded to
  // `1`, and the sum was the integer `2`.
  noteKindTypeDeclaration(ce, type);
  binding._infer(() => type, 'narrow');
}

/**
 * Rewrite the flat spelling of the indexing sets of `Sum` and `Product` as
 * `Limits` clauses: `Sum(body, k, 1, 10)` is `Sum(body, Limits(k, 1, 10))`,
 * `Sum(body, k, 10)` is `Sum(body, Limits(k, Nothing, 10))`. The flat
 * spelling is read with the same rules as the one of `Integrate`
 * (`flatLimitsSpan()`, `boxed-expression/binding-sites.ts`). An index with no
 * bounds after it, and every other operand (`Limits`, `Element`, a `Tuple`),
 * is left as it is. The `Limits` clauses are not canonical:
 * `canonicalIndexingSet()` canonicalizes them.
 */
export function canonicalFlatIndexingSets(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression[] {
  const result: Expression[] = [];
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    const span = isSymbol(op) ? flatLimitsSpan(ops, i) : 1;
    if (span === 1) result.push(op);
    else {
      const [lower, upper] =
        span === 3 ? [ops[i + 1], ops[i + 2]] : [ce.Nothing, ops[i + 1]];
      result.push(ce._fn('Limits', [op, lower, upper], { canonical: false }));
      i += span - 1;
    }
  }
  return result;
}

export function canonicalIndexingSet(expr: Expression): Expression | undefined {
  const ce = expr.engine;
  let index: Expression;
  let upper: Expression | null = null;
  let lower: Expression | null = null;

  // A parenthesized tuple parsed from LaTeX (`\mathrm{Sum}(i, (i, 1, 10))`)
  // is still `Delimiter(Sequence(i, 1, 10), "(,)")` in the held operand. It
  // is read as the `Tuple(i, 1, 10)` it denotes. The binder hook declares its
  // index (`indexingSetSite`, `boxed-expression/binding-sites.ts`), so the
  // index is not the imaginary unit.
  const tuple = parenthesizedTupleOperands(expr);
  if (tuple !== undefined)
    expr = ce._fn('Tuple', [...tuple], { canonical: false });

  // Handle Element expressions - preserve them in canonical form
  // e.g., ["Element", "n", ["Set", 1, 2, 3]]
  // or with condition: ["Element", "n", ["Set", 1, 2, 3], ["Greater", "n", 0]]
  if (isFunction(expr, 'Element')) {
    const indexExpr = expr.op1;
    const collection = expr.op2;
    const condition = expr.op3; // Optional condition (EL-3)
    if (!isSymbol(indexExpr)) return undefined;
    // Guarded like every other branch below: the binder hook may already have
    // declared the index in this scope, and `ce.declare` throws on a redeclare.
    // The index of an `Element` clause is NOT pinned to `integer` the way a
    // range index is: it takes the collection's element type, below. The
    // fallback declaration is therefore an inferred `unknown`, the same
    // binding the binder hook (`indexingSetSite`, `binding-sites.ts`) makes.
    if (
      indexExpr.symbol !== 'Nothing' &&
      !ce.context.lexicalScope.bindings.has(indexExpr.symbol)
    )
      ce.declare(indexExpr.symbol, { type: 'unknown', inferred: true });
    const canonicalCollection = collection.canonical;
    // The index is the binding THIS scope holds for the name. A clause that
    // is already canonical (a `Sum` rebuilt from its canonical operands,
    // which `evaluate()` does when the sum stays symbolic) keeps its index
    // symbol bound to the scope of the ORIGINAL sum: narrowing that symbol
    // below left the new scope's index `unknown`, the body then typed it
    // `number` from `k²` (the held `Sum(k², Element(k, [1, 2, 3]))` was typed
    // `number` where the original was `integer`), and the clause and the body
    // denoted two different bindings of one index.
    const indexCanonical = indexExpr.canonical;
    const canonicalIndex = isSymbol(indexCanonical)
      ? (ce._bindingSymbol(indexCanonical.symbol, ce.context.lexicalScope) ??
        indexCanonical)
      : indexCanonical;
    // Narrow the index to the collection's ELEMENT type when it is known,
    // before the body canonicalizes against it: `Sum(chi(n), Element(chi,
    // G))` over `G: set<function>` needs `chi` bound as a function for the
    // body's application to type, and `Sum(2x, Element(x, [0.5, 1.5]))`
    // needs `x` real for the per-iteration assignment to accept `0.5`. The
    // `Element` canonical handler does not do this for a binder's index (its
    // own inference is confined to function parameters, `library/sets.ts`).
    // Read fact-blind: the collection's EFFECTIVE type can be narrowed by an
    // assumption, and the binding written here is a contract the next
    // statement must not be able to retract. An element type that is unknown
    // leaves the index `unknown`, to be typed by its use in the body.
    if (isSymbol(canonicalIndex) && canonicalIndex.symbol !== 'Nothing')
      ce._withoutFacts(() => {
        const elt = collectionElementType(
          resolveTypeForCompilation(canonicalCollection.type.type)
        );
        if (elt === undefined || elt === 'any' || elt === 'unknown') return;
        bindIndexAuthoritatively(ce, canonicalIndex, elt);
      });
    if (condition) {
      return ce.function('Element', [
        canonicalIndex,
        canonicalCollection,
        condition.canonical,
      ]);
    }
    return ce.function('Element', [canonicalIndex, canonicalCollection]);
  }

  // If this is already a canonical Limits expression, return it (after
  // canonicalizing its operands) so re-canonicalization paths (like `subs`)
  // preserve the bounds.
  if (isFunction(expr, 'Limits')) {
    // A stepped clause, `Limits(i, lo, hi, step)`, is the `Range` form, as
    // the stepped `Tuple` spelling below is.
    if (expr.nops === 4) return steppedIndexingSet(expr.ops);
    // Explicitly declare the index BEFORE canonicalizing the bounds.
    // This ensures the index lands in the current (BigOp) scope even when
    // noAutoDeclare is set, so bounds like 'M' (which are free variables)
    // are correctly promoted to the parent scope via noAutoDeclare.
    const rawIndex = expr.op1;
    if (isSymbol(rawIndex) && rawIndex.symbol !== 'Nothing') {
      if (!ce.context.lexicalScope.bindings.has(rawIndex.symbol))
        ce.declare(rawIndex.symbol, 'integer');
    }
    const canonicalIndex = expr.op1.canonical;
    const canonicalLower =
      checkBound(expr.op2?.canonical ?? null) ?? ce.Nothing;
    const canonicalUpper =
      checkBound(expr.op3?.canonical ?? null) ?? ce.Nothing;
    if (!isSymbol(canonicalIndex))
      return ce.function('Limits', [
        ce.typeError('symbol', undefined, canonicalIndex),
      ]);
    return ce.function('Limits', [
      canonicalIndex,
      canonicalLower,
      canonicalUpper,
    ]);
  }

  // A set is not an iterator: its elements have no order. The error says
  // what the clause must be, as for a bound of `Integrate`.
  if (isFunction(expr, 'Set')) return ce.typeError('tuple', undefined, expr);

  if (
    expr.operator === 'Tuple' ||
    expr.operator === 'Triple' ||
    expr.operator === 'Pair' ||
    expr.operator === 'Single'
  ) {
    if (!isFunction(expr)) return undefined;
    // The iterator tuple: `(i, n)` (`i` from 1 to `n`), `(i, lo, hi)` and,
    // with a step, `(i, lo, hi, step)`. The step is read here: a clause read
    // from its first three operands only would sum `(k, 1, 10, 2)` over
    // every integer from 1 to 10. A set is not an iterator: its elements
    // have no order.
    const tupleOps = expr.ops;
    if (tupleOps.length > 4) return undefined;
    // With a step, use the Range/Element form, as for a stepped `Limits`.
    if (tupleOps.length === 4) return steppedIndexingSet(tupleOps);
    index = expr.op1;
    if (
      tupleOps.length === 2 &&
      !isSymbol(tupleOps[0], 'Nothing') &&
      !isSymbol(tupleOps[1], 'Nothing')
    ) {
      // `(i, n)` is `i` from 1 to `n`: the upper bound alone gives
      // `Limits(i, 1, n)` below.
      // A `Nothing` (no index, or no bound) keeps the reading of the
      // operands as they are.
      upper = checkBound(expr.ops[1].canonical);
    } else {
      lower = checkBound(expr.ops[1]?.canonical ?? null);
      upper = checkBound(expr.ops[2]?.canonical ?? null);
    }
  } else index = expr;

  if (isFunction(index, 'Hold')) index = index.op1;

  // A clause with no index (`\sum_1^9 f`, `\sum^{10} f`) holds the `Nothing`
  // of the engine. The held operand is an unbound `Nothing`, which
  // `isSame()` does not match with the engine's `Nothing`, so a sum rebuilt
  // by `evaluate()` was not the same as the original.
  if (isSymbol(index, 'Nothing')) index = ce.Nothing;

  if (!isSymbol(index)) return undefined;

  if (
    index.symbol !== 'Nothing' &&
    !ce.context.lexicalScope.bindings.has(index.symbol)
  )
    ce.declare(index.symbol, 'integer');

  if (upper && lower) return ce.function('Limits', [index, lower, upper]);
  if (upper) return ce.function('Limits', [index, ce.One, upper]);
  if (lower) return ce.function('Limits', [index, lower]);
  return ce.function('Limits', [index]);
}

/**
 * The canonical form of the stepped clause whose operands are
 * `[index, lower, upper, step]` (`Limits(i, 1, 10, 2)` or
 * `Tuple(i, 1, 10, 2)`): the `Element` clause
 * `Element(i, Range(1, 10, 2))`, canonicalized as `canonicalIndexingSet()`
 * canonicalizes an `Element` clause. Its index takes the element type of the
 * range, so a step that is not an integer (`Range(1, 4, 0.5)`) gives a real
 * index. The binder hook leaves such an index untyped
 * (`rangeIndexType()`, `boxed-expression/binding-sites.ts`). `undefined` when
 * the index is not a symbol.
 */
function steppedIndexingSet(
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  let idx = ops[0];
  if (isFunction(idx, 'Hold')) idx = idx.op1;
  if (!isSymbol(idx)) return undefined;
  const ce = idx.engine;
  return canonicalIndexingSet(
    ce._fn(
      'Element',
      [idx, ce._fn('Range', [ops[1], ops[2], ops[3]], { canonical: false })],
      { canonical: false }
    )
  );
}

export function canonicalBigop(
  bigOp: string,
  body: Expression,
  indexingSets: Expression[],
  scope: Scope | undefined
): Expression | null {
  const ce = body.engine;

  // The scope, its `noAutoDeclare` flag, the push/pop around this handler and
  // the declaration of each index are all provided by the binder hook in
  // `box.ts`: `Sum`/`Product` declare their index operands with the role
  // `{ kind: 'clause', type: 'integer' }`. What that buys, beyond deleting
  // this prologue, is that the index is bound in the operator's OWN scope on
  // every route — see `docs/SCOPING-MODEL.md`.
  //
  // A defensive fallback for a caller that did not come through the hook.
  const bigOpScope: Scope = scope ?? {
    parent: ce.context.lexicalScope,
    bindings: new Map(),
  };

  // The body is an expression evaluated once per index value, not a
  // statement block of the enclosing function, so a `Return` in it, or in a
  // bound, has no function to end. Evaluated, it stayed in the value:
  // `Sum(1 + Return("q"), (k, 1, 2))` was `2 + 2Return("q")`. It is an error
  // (user decision of 2026-10-23, ROADMAP CE-96). The operands are read
  // before they are canonicalized, which can fold a `Return` away
  // (`0·2·Return(k)` is 0). See `hasEscapingReturn()`.
  const returnError = ce.error(['return-in-expression-body', bigOp]);
  if (body !== undefined && hasEscapingReturn(body)) body = returnError;
  indexingSets = indexingSets.map((x) =>
    hasEscapingReturn(x) ? returnError : x
  );

  // Canonicalize indexes first: `canonicalIndexingSet` still declares an index
  // the hook did not see (a reshaped operand), and the body may reference it.
  const indexes: Expression[] = indexingSets.map(
    (x) =>
      canonicalIndexingSet(x) ?? (x === returnError ? x : ce.error('missing'))
  );
  // The body is a value: a bare `N` or `D` there is a variable, not the
  // library operator (it was a type error, `Σ_{k=1}^{3} N`).
  // The body is evaluated once for each index value, so a block there
  // declares its own locals, also when the operator is in a branch: the
  // count of branches starts again at zero for the body, as for the body of
  // a function literal (`enterFunctionBody()`, `statement-position.ts`).
  enterFunctionBody();
  try {
    body = canonicalValueOperand(ce, body) ?? ce.error('missing');
  } finally {
    exitFunctionBody();
  }
  // The canonical body is read too: a parse form that holds no `Return`
  // node before it is canonicalized can hold one after.
  if (hasEscapingReturn(body)) body = returnError;

  // A function-literal body (e.g. `Sum(n ↦ n, (n, 1, 3))`) is not a valid
  // summand/factor: reducing lambdas produces a mistyped `k·λ`. Reject it with
  // a type error so the big-op stays symbolic rather than silently evaluating
  // to nonsense.
  const bodyType = body.type.type;
  if (typeof bodyType !== 'string' && bodyType.kind === 'signature')
    body = ce.typeError('number', body.type, body);

  // The no-index COLLECTION-REDUCE form: `Sum([1, 2, 3])` is the sum of the
  // collection's elements. Gated on there being no indexing set — an INDEXED
  // big op over a collection-valued body (`Σ_{k=0}^{2} [k, 2]`) is a different
  // operator entirely: it iterates the index and accumulates element-wise
  // (`[0+1+2, 2+2+2]`). Rewriting THAT to `Reduce` silently DISCARDED the
  // indexing set, so `Σ_{k=0}^{2} [k, 2]` answered `k + 2` — the range gone,
  // the bound index leaking out free (Tycho item 121, witness check 5: it is
  // what let a Sum body reach the emitters with its index unbound, hence
  // `NaN + "ab"`).
  //
  // A no-index big op over a SYMBOL with no type evidence yet reads the
  // symbol as the collection it reduces: `Sum(L)` is a use of `L` at a
  // collection slot, as `Length(L)` is, and a valueless symbol is narrowed by
  // its uses (the asymmetric inference rule, `docs/INFERENCE_ROADMAP.md`).
  // Without this `f(L) := Sum(L)` left `L` typed `unknown` — the body slot
  // of `Sum` is `any` — and `f([1, 2, 3])` broadcast the call over the list
  // (an unknown parameter is scalar by default), answering `[1, 2, 3]`. A
  // symbol that already carries evidence (`x + 1` before `Sum(x)`, a declared
  // type) is not touched: narrowing `number` by `collection` would empty it,
  // and `Sum(x)` over a scalar is the identity spelling. Ruled 2026-09-08
  // (option A2: use-site evidence, not a new default for `unknown`).
  //
  if (
    indexes.length === 0 &&
    isSymbol(body) &&
    !body.isCollection &&
    isUntypedAtCollectionSlot(body)
  )
    body._infer(() => 'collection');

  // A variable that can be assigned a value that is not a collection is not
  // rewritten: its `isCollection` reads its CURRENT value, and the canonical
  // form outlives that value. With `x: any` and `x := [1, 2]`, the rewrite
  // boxed `Product(x)` as `Reduce(x, Multiply, 1)`, and after `x := 5` that
  // form gave an `incompatible-type` error where a `Product(x)` boxed then
  // gives `5`. Such a variable keeps the `Product` head, and its `evaluate`
  // handler reads the value at evaluation time, as it does for a variable
  // that holds a list only after the boxing. An inferred type is not a
  // sound test: the type of a variable with no declaration changes with its
  // value. A constant, or a variable DECLARED with a collection type (every
  // assignment is checked against it), always holds a collection, so it is
  // still rewritten.
  const valueCanStopBeingCollection =
    isSymbol(body) &&
    !body.isConstant &&
    ((body.valueDefinition?.inferredType ?? true) ||
      !body.type.matches('collection'));
  if (
    indexes.length === 0 &&
    body.isCollection &&
    !valueCanStopBeingCollection
  ) {
    if (bigOp === 'Sum') return ce.expr(['Reduce', body, 'Add', 0]);

    return ce.expr(['Reduce', body, 'Multiply', 1]);
  }

  // A degenerate indexing set (`Σ_{i=d}^{d}`) describes the single point
  // `i = d`, so every term of the operator is the body. When the index does
  // not occur in the body, the set carries no information at all and is
  // dropped; if that leaves none, the operator IS its body — the "identity
  // wrapper" spelling `\sum_{i=d}^{d} f(x)` folds to `f(x)`. Same family as
  // the other generic-symbol folds (`x/x → 1`) done at canonicalization.
  //
  // The occurrence test is by NAME, so a shadowing inner binder of the same
  // name reads as an occurrence and the fold is declined — conservative in
  // the safe direction. A body that DOES use the index keeps its indexing
  // set; the evaluate path reduces it (`degenerateBigOpTerm`).
  const usedIndexes =
    indexes.length === 0
      ? indexes
      : indexes.filter((x) => !isVacuousIndexingSet(x, body, indexes));
  if (usedIndexes.length === 0 && indexes.length > 0) return body;

  return ce._fn(bigOp, [body, ...usedIndexes], { scope: bigOpScope });
}

/**
 * Whether `e` holds a `Return` statement that has no function to end in an
 * operand of `Sum`, `Product`, `Integrate`, `D`, `ND`, `NIntegrate`,
 * `Limit` or `NLimit`. Their operands are expressions, not statement blocks
 * of the enclosing function, so these operators report the
 * `return-in-expression-body` error (ROADMAP CE-96).
 *
 * `e` may be canonical or not: the canonical handlers read their operands
 * before they canonicalize them. So the definitions are found by name in
 * the current scope, not read from the bindings of `e`. The walk does not
 * enter:
 * - a function literal (`Function`), whose `Return` ends that function;
 * - the operand of a quoting operator (`holdClass: 'quote'`, such as
 *   `Hold`), which is data and is not run.
 *
 * A call of a function value named `Return` is not the statement, as in
 * `earlyReturnTypes()` (`boxed-expression/effects-inference.ts`): the name
 * is bound to a value, or to a definition with a declared type
 * (`ce.declare("Return", "() -> real")`). A parameter of an enclosing
 * function literal named `Return`, with or without a type, is not the
 * statement either: the parameter shadows `Return`, and evaluation calls
 * it. While the body of the literal is canonicalized, the parameter is not
 * yet declared in a scope: its name is only on the stack of shadowed
 * parameters of the engine (`_isShadowedParameter()`), which is read here.
 * In a canonical operand, the call is bound to the definition of the
 * parameter, which `isFunctionLiteralParameter()` recognizes.
 */
export function hasEscapingReturn(e: Expression): boolean {
  const ce = e.engine;
  // A subexpression shared by several operands is visited once.
  const seen = new Set<Expression>();
  const visit = (x: Expression): boolean => {
    if (!isFunction(x) || x.operator === 'Function' || seen.has(x))
      return false;
    seen.add(x);
    const def = ce.lookupDefinition(x.operator);
    if (isOperatorDef(def) && def.operator.holdClass === 'quote') return false;
    // The LaTeX parser reads `\operatorname{Return}(k)` as
    // `InvisibleOperator(Return, Delimiter(k))`, which becomes `Return(k)`
    // only when it is canonicalized.
    const isReturnCall =
      x.operator === 'Return' ||
      (x.operator === 'InvisibleOperator' &&
        x.nops === 2 &&
        isSymbol(x.op1, 'Return') &&
        isFunction(x.op2, 'Delimiter'));
    if (
      isReturnCall &&
      !ce._isShadowedParameter('Return') &&
      !isFunctionLiteralParameter(x.valueDefinition)
    ) {
      const returnDef = ce.lookupDefinition('Return');
      const callsValue =
        isValueDef(returnDef) &&
        (returnDef.value.value !== undefined || !returnDef.value.inferredType);
      if (!callsValue) return true;
    }
    return x.ops.some(visit);
  };
  return visit(e);
}

/**
 * The canonical form of `name(...ops)` when an operand holds a `Return`
 * that has no function to end (`hasEscapingReturn()`): that operand is
 * replaced by the `return-in-expression-body` error, so the expression is
 * invalid. `undefined` when no operand holds one. A canonical handler calls
 * it first, on its operands as it receives them.
 */
export function canonicalWithEscapingReturn(
  ce: ComputeEngine,
  name: string,
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  if (!ops.some(hasEscapingReturn)) return undefined;
  return ce._fn(
    name,
    ops.map((op) =>
      hasEscapingReturn(op)
        ? ce.error(['return-in-expression-body', name])
        : op.canonical
    )
  );
}

/**
 * Is this indexing set a degenerate `Limits(i, a, a)` whose index `i` is
 * referenced nowhere? Such a set contributes nothing: it can be dropped from
 * the big operator (see `canonicalBigop`).
 *
 * "Nowhere" means neither in `body` NOR in an operand, other than the index,
 * of any SIBLING indexing set: `Σ_{i=5}^{5} Σ_{j=i}^{10} j` reads `i` in the
 * second set's lower bound, and `Sum(j, Limits(i, 2, 2), Element(j, Range(1,
 * i)))` reads it in the collection of the second set, so dropping the first
 * would strand that `i` free. The sibling test is
 * deliberately conservative — every other set is checked, not just the ones
 * that survive — since a set retained only by this check can itself keep
 * another alive.
 */
function isVacuousIndexingSet(
  set: Expression,
  body: Expression,
  siblings: ReadonlyArray<Expression>
): boolean {
  if (!isFunction(set, 'Limits') || set.ops.length < 3) return false;
  // A clause with no index and no bounds (`Limits(Nothing, Nothing,
  // Nothing)`) describes nothing, so it is dropped. It is tested here
  // because `isDegenerateBounds()` rejects `Nothing` bounds: with a real
  // index, `Limits(k, Nothing, Nothing)` runs over the default domain.
  if (
    isSymbol(set.op1, 'Nothing') &&
    isSymbol(set.op2, 'Nothing') &&
    isSymbol(set.op3, 'Nothing')
  )
    return true;
  if (!isDegenerateBounds(set.op2, set.op3, true)) return false;
  if (!isSymbol(set.op1)) return false;
  const index = set.op1.symbol;
  if (index === 'Nothing') return true;
  if (body.has(index)) return false;
  // An index with the name of a parameter of an enclosing function literal
  // is kept. In a hold function, a call replaces a `bind` parameter by the
  // caller's symbol everywhere, also in this index, and replaces each held
  // parameter of the body by the caller's expression, which can read that
  // symbol: with `hold s(body, bind i, n) = Sum(body, (i, n, n))`, the body
  // of `s(k, k, 2)` is `Sum(k, (k, 2, 2))`, which is 2, not `k`. The
  // parameter of a lifted body (an integrand) is never replaced so.
  const ce = set.engine;
  if (
    ce._isFunctionLiteralParameter(index) &&
    !ce._isLiftedBodyParameter(index)
  )
    return false;
  for (const other of siblings) {
    if (other === set) continue;
    // A sibling that is not a function has no index operand to skip.
    if (!isFunction(other)) {
      if (other.has(index)) return false;
      continue;
    }
    // Skip the sibling's own index operand: every other operand can
    // reference us, the bounds of a `Limits` and the collection or the
    // condition of an `Element` (`Element(j, Range(1, i))`).
    if (other.ops.slice(1).some((x) => x.has(index))) return false;
  }
  return true;
}

/**
 * A special symbol used to signal that a BigOp could not be evaluated
 * because the domain is non-enumerable (e.g., infinite set, unknown symbol).
 * When this is returned, the Sum/Product should keep the expression symbolic
 * rather than returning NaN.
 */
export const NON_ENUMERABLE_DOMAIN = Symbol('non-enumerable-domain');

/**
 * The result of `reduceBigOp()` for a body with no indexing set whose value
 * is not a collection and has a free variable (`\sum x^k`), or is a
 * collection under a condition that is not decided (`Sum(f(x))` with
 * `f(t) = If(t > 0, [1, 2])`). No index is
 * given, so the operator stays unevaluated. It holds the evaluated body,
 * and the caller returns the operator over that value: the lazy `Sum` and
 * `Product` hold their operands, so a handler that returns `undefined`
 * makes the engine rebuild the node from the held operand, and the
 * evaluation of the body is lost (`Sum(a + x)` with `a := 2` kept `a`).
 */
export class UnindexedBody {
  constructor(readonly value: Expression) {}
}

/**
 * The result of `reduceBigOp()` when the value of the operator is known
 * without a fold. The caller returns `value`.
 *
 * - A body with no indexing set whose value is a tuple (`Sum(At(L, 1))` with
 *   `L: any` holding `[(1, 2), (3, 4)]`): a tuple is a value, not a
 *   collection, and the reductions refuse it with `incompatible-type`
 *   (`docs/plans/2026-11-29-tuple-as-value.md`, decision D2).
 * - An index over an absent collection (`Sum(k, Element(k, Missing))`): the
 *   value is `Missing`, as it is for `Sum(Missing)`.
 */
export class DecidedReduction {
  constructor(readonly value: Expression) {}
}

/**
 * A special symbol used to signal that a BigOp has bounds that cannot be
 * enumerated at `number` precision (see `nonEnumerableIndexingSet`). Unlike
 * `NON_ENUMERABLE_DOMAIN` this is NOT a "stay symbolic" outcome: the bounds
 * describe a definite, finite range that the engine simply cannot walk, so
 * the caller must surface an error rather than silently returning a
 * truncated result. Use `bigOpBoundsError()` to build it.
 */
export const NON_ENUMERABLE_BOUNDS = Symbol('non-enumerable-bounds');

/**
 * Build the error expression a Sum/Product returns when `reduceBigOp` reports
 * `NON_ENUMERABLE_BOUNDS`. `indexes` are the raw (un-normalized) indexing set
 * operands, as the evaluate handlers have them. Only the `Limits` clauses are
 * read: an `Element` clause is not a range.
 */
export function bigOpBoundsError(
  ce: ComputeEngine,
  indexes: ReadonlyArray<Expression>
): Expression {
  const set = nonEnumerableIndexingSet(
    normalizeIndexingSets(indexes.filter((x) => x.operator === 'Limits'))
  );
  return ce.error([
    'out-of-range',
    `a bound with magnitude at most ${Number.MAX_SAFE_INTEGER}`,
    set
      ? `${set.exactLower ?? set.lower}..${set.exactUpper ?? set.upper}`
      : 'unknown',
  ]);
}

/**
 * Result type for reduceBigOp that includes reason for failure
 */
export type BigOpResult<T> =
  | { status: 'success'; value: T }
  | { status: 'non-enumerable'; reason: string; domain?: Expression }
  | { status: 'error'; reason: string };

/**
 * Assign a big-op loop index as an EPHEMERAL write: it bumps `_anyVersion`
 * and the index definition's `_writeVersion` (so anything that actually
 * references the index still invalidates), but not `ce._semanticVersion`
 * — an interleaved `Sum`/`Product` evaluation must not invalidate
 * mutation-keyed caches (the `Comprehension` element memo) of expressions
 * that never mention its index (Tycho item 38). Only the assign itself is
 * wrapped: any side effect of evaluating the BODY still bumps normally.
 */
export function assignLoopIndex(
  ce: ComputeEngine,
  index: string,
  value: Expression | number
): void {
  // Each iteration has its own activation: a function value made in an
  // earlier iteration keeps the value of the index in that iteration.
  advanceIterationScope(ce, index);
  ce._ephemeralWriteDepth += 1;
  try {
    // A function literal (an element of `[a ↦ a + 1]`) is stored as the
    // VALUE of the index binding. `ce.assign()` would convert the value
    // definition of the index into an operator definition in place. The
    // binder then loses track of the index: a `Comprehension` reads the
    // values of its indexes from their value definitions to substitute them
    // into each element (`ComprehensionIndexFrame`), so an element such as
    // `Map(q, [1])` kept the name `q`, which has no value outside the
    // comprehension, and its cells were `q(1)`. A value definition that
    // holds a function literal is callable, so `q(1)` in the body still
    // applies it.
    const def =
      typeof value !== 'number' && isFunction(value, 'Function')
        ? ce.lookupDefinition(index)
        : undefined;
    if (def !== undefined && isValueDef(def) && !def.value.isConstant)
      ce._setSymbolValue(index, value);
    else ce.assign(index, value);
  } finally {
    ce._ephemeralWriteDepth -= 1;
  }
}

/**
 * Fold `collection` with `fn`, reporting `NON_ENUMERABLE_DOMAIN` when the
 * collection's iterator DECLINED — it claims to have elements but produced
 * none, so the fold would silently answer the bare initial value (`Sum → 0`).
 *
 * The decline is read off THIS walk rather than probed before it. Probing
 * means enumerating the collection a second time to look for a first element,
 * which re-runs the element callback of a lazy `Map`/`Filter` once more than
 * there are elements; with mutation in the language, that extra run is
 * observable. `enumerationDeclinedAfterWalk` (`library/collections.ts`) turns
 * the element count into the verdict.
 */
function* reduceCollectionOrDecline<T>(
  collection: Expression,
  fn: (acc: T, x: Expression) => T | null | PromiseLike<T | null>,
  initial: T
): Generator<
  T | undefined | PromiseLike<T | null>,
  T | typeof NON_ENUMERABLE_DOMAIN | undefined,
  T | null
> {
  let walked = 0;
  const result = yield* reduceCollection(
    collection,
    (acc: T, x: Expression) => {
      walked += 1;
      return fn(acc, x);
    },
    initial
  );
  if (enumerationDeclinedAfterWalk(collection, walked))
    return NON_ENUMERABLE_DOMAIN;
  return result;
}

/**
 * The index bindings in force for ONE term of an indexed big operator: each
 * index name with the value `reduceBigOp`/`reduceElementIndexingSets` has
 * just assigned to it, in indexing-set order.
 */
export type BigOpIndexBindings = ReadonlyArray<
  readonly [index: string, value: Expression | number]
>;

/**
 * The per-term callback of a big-operator fold (`reduceBigOp`). It receives
 * the accumulator, the (unevaluated) body and the index bindings in force,
 * and answers the next accumulator, `null` to stop the fold, or a PROMISE of
 * either: an asynchronous callback (one that awaits `evaluateBigOpTermAsync`)
 * is yielded by the generator to the `runAsync` driver, which awaits it and
 * hands the settled value back, so the term is evaluated while its index
 * assignment is still in force. The synchronous `run` driver never receives
 * a promise, because a synchronous callback never returns one.
 */
export type BigOpTermCallback<T> = (
  acc: T,
  x: Expression,
  bindings?: BigOpIndexBindings
) => T | null | PromiseLike<T | null>;

/**
 * The per-term step of an indexed big operator (`Sum`/`Product` over `Limits`
 * or `Element` indexing sets): evaluate `body` for the CURRENT index values,
 * which the loop has just assigned, and repair a term that came back with an
 * index still FREE in it.
 *
 * The loop binds each index by ASSIGNMENT (`assignLoopIndex`), so a body
 * whose evaluation reads every index resolves on its own. A body can come
 * back with an index unresolved when a lazy operator inside it holds an
 * operand and then declines: `Which(x < k, k, True, 0)` under `k := 1`
 * evaluates its condition to `x < 1`, finds it undecided, and returns
 * `undefined` — the framework then keeps the ORIGINAL node, so both the
 * condition and the held arm still spell `k` (`If` behaves the same). Every
 * term of `Σ_{k=1}^{3} Which(x < k, k, True, 0)` was therefore the SAME
 * expression, and the sum answered `Which(x < k, 9, True, 0)`: three copies
 * of one arm, `3k` re-evaluated at the last index value, and the bound `k`
 * leaked into the result (measured 2026-08-16; the honest value is
 * `Which(x < 1, 1, True, 0) + Which(x < 2, 2, True, 0) + Which(x < 3, 3,
 * True, 0)`, and that is what this now yields). Substituting the index
 * values into the evaluated term is a no-op for a body that already resolved
 * them — the same repair `comprehensionStream`
 * (`library/control-structures.ts`) applies to each comprehension element,
 * where a captured function literal would otherwise share one `i`.
 *
 * The substitution is BINDER-AWARE (`substituteFreeNames`, on the
 * `rewriteWithBinders` walk): a term whose own binders rebind an index name —
 * a nested `Σ_{k}` inside a held arm — keeps that inner binding, and only the
 * FREE occurrences (the ones the loop's assignment was meant to reach) take
 * the value. Plain `subs` rewrites through binders by name and would capture
 * them.
 *
 * Returns `undefined` — DECLINE, the caller must keep the whole operator
 * symbolic rather than accumulate this term — when the substitution would
 * not be capture-safe in the other direction: a replacement VALUE (an
 * `Element`-domain element can be an arbitrary expression) whose own free
 * symbols collide with a binder inside the term would have those symbols
 * captured once inserted (`k → t` substituted into a held `t ↦ k + t`).
 * Shadow-narrowing cannot repair that, and substituting anyway is a silent
 * wrong value — the same decline the degenerate-bounds substitution applies
 * (`DEGENERATE_CAPTURE_UNSAFE` above). `Limits` indices are plain numbers
 * (no free symbols), so they never decline.
 *
 * Cost note: the `has` screen below runs once per term. For a term that is a
 * number literal — the common case in a large numeric loop — `has` is O(1);
 * it is term-proportional only for symbolic terms, which are exactly the
 * ones the repair exists for.
 */
export function evaluateBigOpTerm(
  body: Expression,
  bindings: BigOpIndexBindings | undefined,
  numericApproximation: boolean | undefined
): Expression | undefined {
  const term = body.evaluate({ numericApproximation });
  if (bindings === undefined || bindings.length === 0) return term;
  const leaked = bindings.filter(([name]) => term.has(name));
  if (leaked.length === 0) return term;
  const repaired = substituteIndexBindings(term, leaked);
  if (repaired === undefined) return undefined;
  return repaired === term ? term : repaired.evaluate({ numericApproximation });
}

/**
 * The asynchronous twin of `evaluateBigOpTerm`: the body is awaited with
 * `evaluateAsync`, so an ASYNCHRONOUS-ONLY application in it (an operator
 * with only an `evaluateAsync` handler) is evaluated, where `evaluate()`
 * keeps it as it is. Same leak repair, same capture-unsafe decline
 * (`undefined`). It is called from the per-term callback of a
 * `reduceBigOp` fold driven by `runAsync`, while the loop's index
 * assignment is in force — the generator yields the promise to the driver
 * and receives the value back.
 */
export async function evaluateBigOpTermAsync(
  body: Expression,
  bindings: BigOpIndexBindings | undefined,
  numericApproximation: boolean | undefined,
  signal?: AbortSignal,
  effects?: EffectHandlers,
  contextStack?: EvaluateOptions['_contextStack'],
  precisionWindow?: EvaluateOptions['_precisionWindow']
): Promise<Expression | undefined> {
  // `effects` is the host capability registry the enclosing asynchronous
  // evaluation captured, and `contextStack` its evaluation-context stack,
  // which holds the scope of the loop index. The term and its repair must
  // run with the same ones: the term reads the index through that scope.
  const term = await body.evaluateAsync({
    numericApproximation,
    signal,
    _effects: effects,
    _contextStack: contextStack,
    _precisionWindow: precisionWindow,
  });
  if (bindings === undefined || bindings.length === 0) return term;
  // The repair runs after the `await` above. It finds the binding of the
  // index through the current lexical scope, which is the scope of the
  // index only when the context stack of this evaluation is in place. Else
  // an occurrence of the index in the term is taken for a global and left
  // symbolic.
  const ce = body.engine;
  const repair = () => {
    const leaked = bindings.filter(([name]) => term.has(name));
    if (leaked.length === 0) return term;
    return substituteIndexBindings(term, leaked);
  };
  const repaired =
    effects === undefined && contextStack === undefined
      ? repair()
      : runWithEvaluationEffects(
          ce,
          effects ?? ce._evaluationEffects ?? ce.effects,
          repair,
          contextStack,
          precisionWindow
        );
  if (repaired === undefined) return undefined;
  return repaired === term
    ? term
    : repaired.evaluateAsync({
        numericApproximation,
        signal,
        _effects: effects,
        _contextStack: contextStack,
        _precisionWindow: precisionWindow,
      });
}

/**
 * Replace every FREE occurrence of the index names in `bindings` by the
 * bound value — the substitution step of `evaluateBigOpTerm`, on its own.
 * Returns the expression itself when nothing was replaced, and `undefined`
 * when the substitution is not capture-safe: a replacement VALUE whose own
 * free symbols collide with a binder inside `expr` (see the capture guard in
 * the doc comment of `evaluateBigOpTerm`).
 */
function substituteIndexBindings(
  expr: Expression,
  bindings: BigOpIndexBindings
): Expression | undefined {
  const ce = expr.engine;
  const subs: Record<string, Expression> = {};
  let anyExpressionValue = false;
  for (const [name, value] of bindings) {
    if (typeof value === 'number') subs[name] = ce.number(value);
    else {
      subs[name] = value;
      anyExpressionValue = true;
    }
  }
  // Capture guard (see `evaluateBigOpTerm`): a replacement value's free
  // symbols must not collide with any binder inside the expression. Only
  // expression-valued bindings can trip this, so the binder collection is
  // skipped entirely for the numeric (`Limits`) case.
  if (anyExpressionValue) {
    const binders = collectBinderNames(expr);
    if (binders.size > 0)
      for (const name of Object.keys(subs))
        for (const sym of subs[name].symbols)
          if (binders.has(sym)) return undefined;
  }
  return substituteBinderValues(expr, subs);
}

/**
 * Replace every occurrence that DENOTES a binder's variable named in `subs`
 * by the value the binder currently holds for it.
 *
 * Two kinds of occurrence are left alone. One is an occurrence bound by a
 * binder INSIDE `expr` (a `Function` literal's parameter, a
 * `Sum`/`Product`/`Block`/… scope): it is not free, so the outer binder's
 * value is not its value. The other — ruled 2026-09-21 — is a free
 * occurrence that denotes a binding OUTSIDE the binder, typically a global
 * that a stored symbol value refers to. With `a := n + 1`, the term of
 * `Σ_{n=1}^{3} a` evaluates to `n + 1` whose `n` is the global, so the sum
 * is `3n + 3`; substituting it by name gave `2 + 3 + 4 = 9` and captured a
 * name the writer of `a` never offered. An occurrence carrying no binding at
 * all is still substituted: it names nothing in particular, and the index
 * value is the best answer for it.
 *
 * `scopeOf` supplies the binder's own scope for a name when the caller holds
 * it. A comprehension substitutes into a finished element AFTER its scope
 * has left the ambient chain, so without it no occurrence would be
 * recognized. The big-operator fold substitutes while the index assignment
 * is still in force and passes nothing.
 *
 * Built on `rewriteWithBinders` (`boxed-expression/binders.ts`), which owns
 * the three behaviors a hand-rolled walk gets wrong: it tracks shadowing
 * through binder nodes, it descends into DICTIONARY values (not function
 * operands, so a plain `ops` recursion never reaches them), and a rebuilt
 * scoped node keeps its original `localScope` and form — a bare
 * `ce.function` rebuild would mint a fresh empty scope, leaving untouched
 * operands bound to the old scope while the node advertises a new one (a
 * `Sum` whose body no longer resolves its index). Returns `expr` itself when
 * nothing was replaced.
 *
 * A function node for which `keep` is true is not changed.
 */
export function substituteBinderValues(
  expr: Expression,
  subs: Readonly<Record<string, Expression>>,
  scopeOf?: (name: string) => Scope | undefined,
  keep?: (node: Expression) => boolean
): Expression {
  const ce = expr.engine;
  const close = closedValuesFor(expr);
  subs = Object.fromEntries(
    Object.entries(subs).map(([name, value]) => [name, close(name, value)])
  );
  // The binder binding of each substituted name, resolved once.
  const bindings = new Map<string, BoxedValueDefinition | undefined>();
  for (const name of Object.keys(subs))
    bindings.set(
      name,
      binderBindingOf(ce, name, scopeOf?.(name) ?? ce.context.lexicalScope)
    );

  function replace(
    sym: Expression & { symbol: string },
    shadowed: ReadonlySet<string> | undefined
  ): Expression {
    const name = sym.symbol;
    if (shadowed?.has(name)) return sym;
    const value = subs[name];
    if (value === undefined) return sym;
    const own = sym.valueDefinition;
    // A free name (`isFreeName()`, `binding-unit.ts`) has no binding, but
    // it never denotes the variable of a binder: it was not inside the
    // binder when it was boxed. It is kept.
    if (own === undefined) return isFreeName(sym) ? sym : value;
    const binding = bindings.get(name);
    return binding !== undefined && sameBindingDef(binding, own) ? value : sym;
  }

  // A derivative with an indexed variable waits for the enclosing sum or
  // product to supply its index. The walk has replaced the index in the
  // formula. The variable is shadowed there, and its subscript reads the
  // index here.
  function indexedName(
    op: Expression,
    shadowed: ReadonlySet<string> | undefined
  ): Expression | undefined {
    if (
      !isFunction(op, 'Subscript') ||
      op.nops !== 2 ||
      !isSymbol(op.op1) ||
      !isLibraryOperator(op, 'Subscript')
    )
      return undefined;
    const index = isFunction(op.op2, 'Delimiter') ? op.op2.op1 : op.op2;
    const value = isSymbol(index)
      ? replace(index, shadowed)
      : rewriteWithBinders(index, replace, shadowed).evaluate();
    if (!isNumber(value) || value.isInteger !== true) return undefined;
    return ce.function('Subscript', [op.op1, value]);
  }

  const closed = new Set<Expression>();
  // A number has no name that a binder could capture.
  const capturable = Object.values(subs).some(
    (value) =>
      isSymbol(value) ||
      isDictionary(value) ||
      (isFunction(value) && !value._isLiteralData())
  );

  // The function value of a call of the variable, or `undefined` when the
  // call is not an occurrence of it.
  function calledValue(app: Expression): Expression | undefined {
    const name = app.operator;
    const value = subs[name];
    if (value === undefined || !value.type.matches('function'))
      return undefined;
    if (app.operatorDefinition !== undefined) return undefined;
    // A free call head (`isFreeCallHead()`) never denotes the variable of
    // a binder, as a free name does not.
    if (isFreeCallHead(app)) return undefined;
    const own = app.valueDefinition;
    if (own === undefined) return value;
    const binding = bindings.get(name);
    return binding !== undefined && sameBindingDef(binding, own)
      ? value
      : undefined;
  }

  return rewriteWithBinders(
    expr,
    replace,
    undefined,
    false,
    undefined,
    // A call of the variable, when the variable holds a function, is an
    // occurrence too: `f(x)` becomes `Apply(value, x)`. Without it, in
    // `[[f(x) for x in [1, 2]] for f in [a ↦ a + 1]]` the inner
    // comprehension, which is lazy, kept the call `f(x)` and read `f` when
    // its cells were read, after the outer comprehension had left its scope:
    // the cells were `f(1)` and `f(2)`. A call bound to an operator
    // definition is a call of another function of the same name, and is
    // kept.
    (app, ops, shadowed) => {
      const name = app.operator;
      if (
        name === 'D' &&
        scopeOf === undefined &&
        app.isCanonical &&
        ops.some((op, i) => i > 0 && isFunction(op, 'Subscript')) &&
        isLibraryOperator(app, 'D')
      ) {
        const variables = ops
          .slice(1)
          .map((v) => indexedName(v, shadowed) ?? v);
        if (variables.every((v, i) => v === ops[i + 1])) return undefined;
        return ce.function('D', [ops[0], ...variables], {
          scope: app.localScope,
        });
      }
      if (shadowed?.has(name)) return undefined;
      // Where the variable was the domain of an `Element` clause, its value is
      // read by its elements, not as a written range (`substituteElement()`).
      const read = readDomainsByElements(app, ops, isSubstitutedPairList);
      if (read !== undefined) return read;
      const value = calledValue(app);
      if (value === undefined) return selectionOverValues(app, ops, shadowed);
      return ce.function('Apply', [value, ...ops], {
        form: app.isCanonical ? 'canonical' : 'raw',
      });
    },
    (node, shadowed) =>
      capturable || isFormulaHead(node.operator)
        ? atCapturingPoint(
            node,
            shadowed,
            (sym) => {
              const value = replace(sym, undefined);
              return value === sym ? undefined : value;
            },
            calledValue,
            closed
          )
        : undefined,
    undefined,
    {
      capture: true,
      keep,
      copied: keepWrittenFormulas(Object.keys(subs), (sym) => {
        const value = replace(sym, undefined);
        return value === sym ? undefined : value;
      }),
    }
  );
}

/**
 * Process an expression of the form
 * - ['Operator', body, ['Tuple', index1, lower, upper]]
 * - ['Operator', body, ['Tuple', index1, lower, upper], ['Tuple', index2, lower, upper], ...]
 * - ['Operator', body, ['Element', index, collection]]
 * - ['Operator', body]
 * - ['Operator', collection]
 *
 * `fn()` is the processing done on each element
 * Apply the function `fn` to the body of a big operator, according to the
 * indexing sets.
 *
 * Returns either the reduced value, or `typeof NON_ENUMERABLE_DOMAIN` if the
 * domain cannot be enumerated (in which case the expression should remain symbolic).
 */
export function* reduceBigOp<T>(
  body: Expression,
  indexes: ReadonlyArray<Expression>,
  fn: BigOpTermCallback<T>,
  initial: T,
  options?: {
    /** Folds an evaluated collection body as a whole, or answers
     * `undefined` to have its elements folded one by one. */
    foldValue?: (collection: Expression) => T | undefined;
    /** The route of the enclosing evaluation. Under a numeric evaluation a
     * body with no indexing set is first evaluated on the numeric route,
     * which computes doubles for a whole list (`Exp(L)` over machine numbers
     * has such a route under `N()` only), and that value is used when
     * `foldValue` folds it. Otherwise the body is evaluated exactly, as
     * always: a value the numeric route overflows to an infinity or a `NaN`
     * (`1e308 · K`), or a pole (`1/X` with a zero in `X`), must keep the
     * exact route's answer. What can change is the last digit of a sum whose
     * body the numeric route computes with another rounding (`L / 3` is
     * `v / 3` per element under `evaluate()` and `0.333… · v` under `N()`),
     * which is accepted for the performance (user decision, 2026-09-21). */
    numericApproximation?: boolean;
  }
): Generator<
  | T
  | typeof NON_ENUMERABLE_DOMAIN
  | typeof NON_ENUMERABLE_BOUNDS
  | UnindexedBody
  | DecidedReduction
  | undefined
  | PromiseLike<T | null>,
  any,
  T | null
> {
  // If the body is a collection AND there is no indexing set, reduce it
  // i.e. Sum({1, 2, 3}) = 6.
  //
  // With an indexing set the operator is the INDEXED form and the collection
  // is its summand, accumulated element-wise once per index value
  // (`Σ_{k=0}^{2} [k, 2]` = `[3, 6]`) — the loop below already does that, and
  // does it today for a body that is a list-valued CALL (`Σ_{k} a(k)`, whose
  // `isCollection` is false before evaluation). Reducing here instead
  // discarded the indexing set and left the index free, so the literal-body
  // spelling answered `k + 2` where the call spelling answered `[3, 6]`
  // (Tycho item 121).
  if (indexes.length === 0 && body.isCollection) {
    // The fold does not depend on the order of the elements, so a view over
    // a `Sort` that could not order them (`Reverse(Sort([3, x, 1]))`) is
    // read as the source of the `Sort`.
    const collection = orderIndependentSource(body.evaluate());
    if (wholeRestriction(collection)) return new UnindexedBody(collection);
    // A collection whose iterator declines (e.g. symbolic elements or
    // bounds) would fold to the bare initial value: keep it symbolic.
    return yield* reduceCollectionOrDecline(collection, fn, initial);
  }

  // With no indexing set, a body with no free variable is one term:
  // `Sum(3)` is `3`. A body with a free variable is declined below.
  if (indexes.length === 0) {
    // A body that is not *structurally* a collection may still evaluate to
    // one — e.g. a broadcast chain over a list literal,
    // `Sum(mod(floor(7/2^[0...10]), 2))`. Reduce the value; returning
    // `fn(initial, body)` would fold the broadcast list in whole (`0 + [...]`)
    // and hand back the list unchanged.
    if (options?.numericApproximation && options.foldValue !== undefined) {
      const numeric = body.evaluate({ numericApproximation: true });
      if (
        numeric.isCollection &&
        !wholeRestriction(numeric) &&
        isWalkableFiniteCollection(numeric)
      ) {
        const folded = options.foldValue(numeric);
        if (folded !== undefined) return folded;
      }
    }
    // The fold does not depend on the order of the elements, so a `Sort`
    // that could not order them (`Sort([3, x, 1])`) is read as its source.
    const value = orderIndependentSource(body.evaluate());
    if (wholeRestriction(value)) return new UnindexedBody(value);
    if (value.isCollection) {
      if (!isWalkableFiniteCollection(value)) return NON_ENUMERABLE_DOMAIN;
      const folded = options?.foldValue?.(value);
      if (folded !== undefined) return folded;
      return yield* reduceCollectionOrDecline(value, fn, initial);
    }
    // A tuple is a value, not a collection: see `DecidedReduction`.
    if (isFunction(value, 'Tuple'))
      return new DecidedReduction(
        value.engine.typeError('collection', value.type, value)
      );
    // A body that is DEFINITELY collection-typed but carries no value — a
    // symbol declared `list<number>`, or a call whose head returns one — is
    // not the scalar this fall-through assumes. Accumulating it treats the
    // whole collection as one term, so `Sum(L)` answered `0 + L` = `L`, a
    // plausible-looking value that the same expression contradicts once `L`
    // is assigned (`Sum(L)` → 6 for `L := [1,2,3]`). DECLINE instead, which
    // leaves the big op symbolic until the value arrives.
    //
    // Declining is not interchangeable with widening the `isCollection` test
    // above: that would send the valueless body into `reduceCollection`,
    // which walks zero elements and folds to the bare `initial` — `Sum(L)`
    // → 0, a WORSE wrong answer than `L` because it is indistinguishable
    // from a correct sum over an empty collection. This is the same
    // resolution the 2026-08-11 ruling gave `ListFrom`/`SetFrom`/`TupleFrom`
    // for the same operand class.
    //
    // A body whose type is a UNION of a scalar branch and a branch this fold
    // would ENUMERATE — a valueless `u: number | list<number>`, or the `2u`
    // that lifts over it — carries exactly the same hazard: it MAY hold a
    // collection, so folding it as one term answers `Sum(2u)` → `2u` where
    // `u := [1, 2]` makes the same expression `6`. Such a union does not
    // `match('collection')` (the scalar branch defeats the match), so
    // `isValuelessCollectionTyped` alone misses it and the fall-through
    // accumulated it as a scalar. The test is the ENUMERATION-side
    // `unionMayHoldACollection`, not the broadcast-side
    // `scalarOrCollectionUnionBranches`: the branches that never broadcast
    // still sum (`number | vector<2>`, `number | set<number>`) and so do the
    // ones a broadcast treats as atomic (`number | tuple<number, number>`,
    // whose `Sum` refuses the tuple once it arrives, as a tuple is not a
    // collection: see `DecidedReduction`; `number | string`).
    //
    // A body that MIGHT become a collection is declined for the same reason:
    // a `broadcastable<T>`-typed body (`2 + h(x)` for a not-yet-defined `h`,
    // or a symbol declared `broadcastable<number>`) and an application whose
    // head is undeclared (top-typed) both fold to a scalar term today, yet
    // `Sum(2 + h(x))` evaluated to `h(x) + 2` re-evaluates to `[5, 8]` once
    // `h := x ↦ [x, 2x]` and `x := 3`, where the sum is `13`. A symbol
    // DECLARED `any` or `value` is declined: it may hold a list, so `Sum(a)`
    // stays unevaluated until `a` has a value (user decision 2026-10-17,
    // Tycho ledger row 379).
    //
    // A scalar body with a free variable is declined too. `\sum x^k` is a
    // sum with no index: no rule tells which of `x` and `k` is the index, so
    // the single term `x^k` is not its value, and an unevaluated `Sum(x^k)`
    // shows that the index is missing. A body with no free variable is one
    // term and is its own sum: `Sum(5)` is `5` and `Sum(Pi)` is `Pi`. The
    // same applies to `Product`. The evaluated body is returned in an
    // `UnindexedBody`, so that the caller keeps it (see that class). (User
    // decision 2026-11-06, CE-961.)
    //
    // The library symbol `Missing` is the absent value, not a variable that
    // can be an index, and `unknowns` does not list it. The fold below gives
    // `Missing` for `Sum(Missing)` and `Product(Missing)`, as an aggregate
    // over an absent value is absent (`docs/ERROR-MODEL.md`, "`Missing` is a
    // result only").
    if (
      isValuelessCollectionTyped(value) ||
      isPossiblyCollectionTyped(value) ||
      unionMayHoldACollection(value.type.type)
    )
      return NON_ENUMERABLE_DOMAIN;
    if (value.unknowns.length > 0) return new UnindexedBody(value);
    // A term that cannot be a number is not its own sum:
    // `Sum(Subset(5, [1, 3, 4]))` answered the `Subset`. `Missing` folds to itself.
    // `Nothing` is folded too, and the fold gives the `incompatible-type`
    // error that `Add` and `Multiply` give for it (`docs/ERROR-MODEL.md`,
    // "`Nothing` is the value of an empty block", item 3).
    if (
      !value.type.matches('number') &&
      !isSymbol(value, 'Missing') &&
      !isSymbol(value, 'Nothing')
    )
      return NON_ENUMERABLE_DOMAIN;
    let folded = fn(initial, value);
    if (isThenable(folded)) folded = yield folded;
    return folded ?? undefined;
  }

  const ce = body.engine;

  // Check for Element-based indexing sets
  const elementSets = indexes.filter((x) => x.operator === 'Element');
  if (elementSets.length > 0) {
    // Handle Element-based indexing sets using extractFiniteDomainWithReason
    // Use the internal generator that returns detailed results
    const gen = reduceElementIndexingSets(body, indexes, fn, initial, true);

    // `yield*` re-yields each intermediate accumulator, so a wrapping
    // `run()` / `runAsync()` can enforce the engine deadline *between*
    // iterations, and gives the return value of the inner generator. The
    // value the driver hands back for a re-yielded promise (the settled
    // value of an asynchronous callback) goes to the inner generator, which
    // is waiting for it. When the driver closes this generator before the
    // end (a timeout), `yield*` closes the inner one too.
    const finalResult = yield* gen;

    // Check the final result type
    if (
      finalResult &&
      typeof finalResult === 'object' &&
      'status' in finalResult
    ) {
      const typedResult = finalResult as ReduceElementResult<T>;
      if (typedResult.status === 'success') {
        return typedResult.value;
      }
      if (typedResult.status === 'non-enumerable') {
        if (typedResult.reason === 'absent-domain')
          return new DecidedReduction(ce.Missing);
        // Signal that the domain is non-enumerable
        return NON_ENUMERABLE_DOMAIN;
      }
      if (typedResult.status === 'non-enumerable-bounds') {
        return NON_ENUMERABLE_BOUNDS;
      }
      // Error case - return undefined (will become NaN)
      return undefined;
    }

    return finalResult as T | undefined;
  }

  //
  // We have one or more Limits indexing sets, i.e. `["Limits", index, lower, upper]`
  // Create a cartesian product of the indexing sets.
  //
  const indexingSets = normalizeIndexingSets(indexes);

  // Bounds beyond the safe-integer range cannot be walked by the odometer
  // below: it would terminate the wheel after a single term, silently
  // truncating a result the caller asked for. Report it so the caller can
  // surface an error instead.
  if (nonEnumerableIndexingSet(indexingSets)) return NON_ENUMERABLE_BOUNDS;

  // @todo: special case when there is only one index

  // Stream the index tuples rather than materializing the whole product: a
  // large *finite* bound (`Σ_{i=1}^{10⁸}`) otherwise exhausted the heap
  // before the first `yield`, so neither `run()`/`runAsync()` nor the
  // deadline below ever got a chance to cancel it.
  const cartesianArray = indexingSetCartesianProductIterator(indexingSets);

  //
  // Iterate over the cartesian product and evaluate the body
  //
  let result: T | undefined = initial;
  let count = 0;
  for (const element of cartesianArray) {
    // `run()`/`runAsync()` enforce the deadline between yields, but
    // `reduceBigOp` is also driven directly (and a single body evaluation
    // can be slow), so check the engine deadline here too. Amortize
    // `Date.now()` with a stride.
    if ((++count & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    // An index-less bounds pair (`Limits(Nothing, 1, 9)`) iterates a
    // constant body: there is no index variable to assign.
    const bindings: Array<readonly [string, number]> = [];
    indexingSets.forEach((x, i) => {
      if (x.index && x.index !== 'Nothing') {
        assignLoopIndex(ce, x.index, element[i]);
        bindings.push([x.index, element[i]]);
      }
    });
    let next = fn(result, body, bindings);
    if (isThenable(next)) next = yield next;
    result = next ?? undefined;
    yield result;
    if (result === undefined) break;
  }

  return result ?? undefined;
}

/**
 * Result type for reduceElementIndexingSets to distinguish between
 * successful evaluation, non-enumerable domains (keep symbolic), and errors.
 */
export type ReduceElementResult<T> =
  | { status: 'success'; value: T }
  | { status: 'non-enumerable'; reason: string; domain?: Expression }
  | { status: 'non-enumerable-bounds' }
  | { status: 'error'; reason: string };

/**
 * Handle Element-based indexing sets by extracting finite domains
 * and iterating over their values.
 *
 * Returns a detailed result to distinguish between:
 * - Success: domain was enumerated and reduced
 * - Non-enumerable: domain is valid but cannot be enumerated (keep expression symbolic)
 * - Error: invalid indexing expression
 */
function* reduceElementIndexingSets<T>(
  body: Expression,
  indexes: ReadonlyArray<Expression>,
  fn: BigOpTermCallback<T>,
  initial: T,
  returnReason = false
  // Yields only accumulator values (`T | undefined`) between iterations —
  // and the promise of an asynchronous callback, for the driver to await;
  // the detailed `ReduceElementResult` classification is delivered as the
  // *return* value. Splitting yield/return types lets `reduceBigOp` re-yield
  // each accumulator (for deadline checks) without widening its own yield
  // type.
): Generator<
  T | undefined | PromiseLike<T | null>,
  T | ReduceElementResult<T> | undefined,
  T | null
> {
  const ce = body.engine;

  // Separate Element and Limits indexing sets. Each dimension of the product
  // gives its value at a position: a `Limits` range makes the value when the
  // position is reached, so a long range (`j` from 1 to 10⁸) allocates no
  // list before the first term.
  const elementDomains: Array<{
    variable: string;
    length: number;
    at: (i: number) => Expression;
  }> = [];
  const limitsSets: IndexingSet[] = [];

  for (const idx of indexes) {
    if (idx.operator === 'Element') {
      const domainResult = extractFiniteDomainWithReason(idx, ce);

      if (domainResult.status === 'error') {
        // Invalid indexing expression - return error
        if (returnReason) {
          return {
            status: 'error',
            reason: domainResult.reason,
          } as ReduceElementResult<T>;
        }
        return undefined;
      }

      if (domainResult.status === 'non-enumerable') {
        // EL-4: Check if this is a known infinite integer set that can be
        // converted to Limits form for iteration
        if (
          domainResult.reason === 'infinite-domain' &&
          domainResult.domain &&
          isSymbol(domainResult.domain)
        ) {
          const limits = convertInfiniteSetToLimits(domainResult.domain.symbol);
          if (limits) {
            // Convert to Limits and continue with iteration
            limitsSets.push({
              index: domainResult.variable,
              ...limits,
            });
            continue; // Process next index, don't return early
          }
        }

        // Domain exists but cannot be enumerated - keep expression symbolic
        if (returnReason) {
          return {
            status: 'non-enumerable',
            reason: domainResult.reason,
            domain: domainResult.domain,
          } as ReduceElementResult<T>;
        }
        return undefined;
      }

      // Success - domain was extracted
      const values = domainResult.values;
      elementDomains.push({
        variable: domainResult.variable,
        length: values.length,
        at: (i) => values[i],
      });
    } else {
      limitsSets.push(normalizeIndexingSet(idx));
    }
  }

  // If we have mixed Element and Limits sets, we need to handle both
  if (limitsSets.length > 0) {
    // Above `Number.MAX_SAFE_INTEGER`, `lower + i` does not give distinct
    // integers. Report the bounds as the path with only `Limits` clauses
    // does.
    if (nonEnumerableIndexingSet(limitsSets)) {
      if (returnReason)
        return {
          status: 'non-enumerable-bounds',
        } as ReduceElementResult<T>;
      return undefined;
    }
    // Mixed case: combine Element domains with Limits ranges. The bounds
    // are finite (`normalizeIndexingSet` caps an infinite bound at
    // `MAX_ITERATION` terms; an empty range has an upper bound below its
    // lower bound). A one-term range above the safe-integer range
    // (`2^60..2^60`) passes the check above and has length 1.
    for (const { index, lower, upper } of limitsSets) {
      elementDomains.push({
        variable: index!,
        length: upper < lower ? 0 : upper - lower + 1,
        at: (i) => ce.number(lower + i),
      });
    }
  }

  // Generate Cartesian product indices
  const indices = elementDomains.map(() => 0);
  const lengths = elementDomains.map((d) => d.length);

  // Check for empty domains
  if (lengths.some((l) => l === 0)) {
    if (returnReason) {
      return { status: 'success', value: initial } as ReduceElementResult<T>;
    }
    return initial;
  }

  let result: T | undefined = initial;

  let count = 0;
  while (true) {
    // A driver checks the deadline between yields, but `reduceBigOp`, which
    // delegates to this generator, is also driven directly, so check it here
    // too, with a stride (as the path with only `Limits` clauses does).
    if ((++count & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    // Apply current combination of assignments
    const bindings: Array<readonly [string, Expression]> = [];
    for (let i = 0; i < elementDomains.length; i++) {
      const value = elementDomains[i].at(indices[i]);
      assignLoopIndex(ce, elementDomains[i].variable, value);
      bindings.push([elementDomains[i].variable, value]);
    }

    // Evaluate and accumulate. An asynchronous callback's promise is
    // yielded to the driver, which awaits it and hands the value back.
    let next = fn(result, body, bindings);
    if (isThenable(next)) next = yield next;
    result = next ?? undefined;
    yield result;
    if (result === undefined) break;

    // Move to next combination
    let dim = elementDomains.length - 1;
    while (dim >= 0) {
      indices[dim]++;
      if (indices[dim] < lengths[dim]) break;
      indices[dim] = 0;
      dim--;
    }
    if (dim < 0) break; // Exhausted all combinations
  }

  if (returnReason) {
    return { status: 'success', value: result as T } as ReduceElementResult<T>;
  }
  return result ?? undefined;
}
