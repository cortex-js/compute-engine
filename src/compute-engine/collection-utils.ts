import { factsOf } from '../common/type/facts.js';
import {
  isLibraryOperator,
  libraryFn,
  libraryFunction,
} from './library-shadowing.js';
import {
  isAssignedParameter,
  isOpenIterationVariable,
} from './boxed-expression/declared-local.js';
import {
  widenAll,
  broadcastCellType,
  broadcastElementType,
  broadcastShapedResultType,
  cellTypeMayCarryDimensions,
  collectionElementType,
  functionResult,
  typeElementCount,
  resolveTypeForCompilation as resolveType,
  resolveTypeAlias,
  stripMissingFromType,
  topTypeBesideAbsence,
  openDepthScalarArms,
  blockLocalTypeMayHoldList,
  isPointElementType,
  unfoldAliasOnDescent,
  recordUnfoldOnDescent,
  descendIntoConstructor,
  isBareCutOnDescent,
  isCutOnDescent,
  MAX_CELL_DEPTH,
  type AliasDescent,
} from '../common/type/utils.js';
import {
  isInferredTypedParameter,
  markInferredTypeOperand,
} from './boxed-expression/inferred-annotations.js';
import {
  broadcastCollectionArm,
  cannotHoldAList,
  couldMatch,
  isSubtype,
  provablyDisjoint,
  resolveTypeReference,
} from '../common/type/subtype.js';
import { declarationOf } from '../common/type/reference.js';
import { parseType } from '../common/type/parse.js';
import { mapsElementsOf } from './boxed-expression/maps-elements.js';
import {
  awaitsPossibleList,
  readsPossibleList,
} from './boxed-expression/tensor-view.js';
import { reduceType, typesOverlap } from '../common/type/reduce.js';
import {
  BARE_SET_STRUCTURAL_TYPE,
  COLLECTION_SHAPE_TYPE,
  INDEXED_COLLECTION_SHAPE_TYPE,
} from '../common/type/primitive.js';
import {
  numberLiteralTierType,
  numericStoreTiers,
} from './boxed-expression/literal-tier.js';
import {
  boxStoreElement,
  machineNumberOf,
} from './boxed-expression/machine-number.js';
import {
  replacedProgramConstant,
  withBorrowedBinding,
} from './boxed-expression/binders.js';
import { machineBroadcast } from './boxed-expression/machine-broadcast.js';
import {
  isFiniteCount,
  normalizeCount,
  smallCount,
} from './boxed-expression/collection-count.js';
import {
  isOperatorDef,
  isValueDef,
} from './boxed-expression/definition-guards.js';
import { typeToString } from '../common/type/serialize.js';
import { ListType, Type } from '../common/type/types.js';
import type { EvaluateOptions, Scope } from './types-evaluation.js';
import {
  CancellationError,
  checkAllocation,
  checkDeadline,
  DEFAULT_ITERATION_LIMIT,
} from '../common/interruptible.js';
import {
  incompleteWalkCount,
  skippedPrefixWalkCount,
  takeBackIncompleteWalks,
  withPrefixWalks,
} from './boxed-expression/incomplete-walks.js';
import {
  isTransitivelyPure,
  writesNoVariable,
} from './boxed-expression/transitive-purity.js';
import { elementMemoCanKeep } from './boxed-expression/collection-element-memo.js';
import {
  appliesAsyncOnlyOperator,
  emptinessAppliesAsyncOnlyOperator,
  walksAsynchronously,
} from './boxed-expression/async-only-descendants.js';
import {
  withErrorFrames,
  type ErrorFrame,
} from './boxed-expression/error-value.js';
import {
  Expression,
  CollectionHandlers,
  FunctionInterface,
  Sign,
  StaticShape,
} from './global-types.js';
import type { IComputeEngine as ComputeEngine } from './global-types.js';
import type { ViewFacts } from './types-definitions.js';
import type { MathJsonExpression } from '../math-json/types.js';
import {
  isAbsentArithmeticOperand,
  isAbsentSymbol,
  isFunction,
  isNaNPointValue,
  isNumber,
  isString,
  isSymbol,
  sym,
  hasInferredType as hasInferredNameType,
} from './boxed-expression/type-guards.js';
import { restrictionParts } from './boxed-expression/conditional-value.js';
import {
  holdsIndexReadTuple,
  isIndexReadTuple,
} from './boxed-expression/index-read-tuple.js';
import {
  optionalParameterTarget,
  parseTypeOperand,
  resolvedTypeOperand,
} from './boxed-expression/function-literal.js';
import {
  callbackParameterNames,
  readsOtherBindings,
  someNameRead,
} from './boxed-expression/names-read.js';
import { isSameValue } from './boxed-expression/same-value.js';

/** `list<number>`, parsed once when the module loads, so the predicates that
 * test against it do not parse the string on each call. */
const LIST_OF_NUMBER_TYPE = parseType('list<number>');

/** If a collection has fewer than this many elements, eagerly evaluate it.
 *
 * For example, evaluate the Union of two sets with 10 elements each will
 * result in a set with 20 elements.
 *
 * If the sum of the sizes of the two sets is greater than
 * `MAX_SIZE_EAGER_COLLECTION`, the result is a Union expression
 *
 */
export const MAX_SIZE_EAGER_COLLECTION = 100;

/**
 * True when `col` is a finite indexed collection whose elements can be
 * walked. A finite collection whose elements cannot be computed (see
 * {@link isWalkableFiniteCollection}) is excluded, because most callers of
 * this predicate read the elements with `at()` or `each()`, and they would
 * read such a collection as empty.
 *
 * Some callers do not walk `col` when this predicate is `false`: they keep
 * `col` as one element instead (`flattenToDepth()` keeps a scalar as a
 * leaf). Such a caller must not keep a finite collection with no computable
 * elements as a leaf, because it would give a list with the wrong elements
 * and the wrong count. It must test for that case itself and decline.
 */
export function isFiniteIndexedCollection(col: Expression): boolean {
  return isWalkableFiniteCollection(col) && col.isIndexedCollection;
}

/**
 * True when `col` is a finite collection whose elements can be walked.
 *
 * A finite collection can know its size and still have no computable
 * elements. `Linspace(a, 1, 3)` with a symbolic `a` has `count` 3 and
 * `isFiniteCollection === true`, but its elements are not numbers yet, so it
 * has no iterator and `isEnumerableCollection === false`. The ring
 * `QuotientRing(Integers, 5)` (ℤ/5ℤ) is the same: it has 5 elements, but they
 * are residue classes that the engine does not list. For such a collection
 * `each()` yields nothing, `at()` returns `undefined` and `tally()` is empty.
 * A consumer that gates only on `isFiniteCollection` and then walks the
 * elements reads the collection as EMPTY and gives a wrong answer with no
 * diagnostic (`Union(Linspace(a, 1, 3), Set(1))` gave `Set(1)`).
 *
 * Use this predicate, not `isFiniteCollection`, before a walk of the
 * elements (`each()`, `tally()`, an `at()` loop, a spread, a
 * materialization). When it is `false`, the operator must decline (stay
 * unevaluated). An `isEnumerableCollection` of `undefined` (an eager
 * collection operator that is not evaluated yet) does not decline: the walk
 * evaluates the source itself, which is the behavior these consumers always
 * had.
 *
 * A finite collection that is provably empty (`isEmptyCollection === true`)
 * is always walkable, even if `isEnumerableCollection` is `false`: the walk
 * yields no elements, and that is the correct answer. `Linspace(a, 1, 0)`
 * with a symbolic `a` has no elements, so `Union(Linspace(a, 1, 0), Set(1))`
 * is `Set(1)`.
 *
 * `isEmptyCollection` is read only when `isEnumerableCollection` is `false`.
 * For a lazy view, `isEmptyCollection` can compute the first element: the
 * `isEmpty` handler of `Filter` applies the predicate until one element
 * passes. This predicate is called while an expression is canonicalized
 * (`isFiniteIndexedCollection`, from the argument checks of a numeric
 * operator), where a predicate over a symbol without a value cannot answer
 * and throws. With `C := [1, 2, 3]`, the definition
 * `s(n) := Filter(C, Z ↦ n < |Z|) + s(n - 1)` then did not canonicalize.
 * A collection that cannot be enumerated (`Linspace(a, 1, 3)`) has no
 * elements to compute, so its `isEmptyCollection` is read from its count.
 *
 * The answer is `false` for a prefix whose end only a walk finds,
 * `TakeWhile(Range(1, ∞), x ↦ x^2 < 50)`: a reader that needs every element
 * accepts it with {@link isWalkableWhenCounted}.
 *
 * This predicate is different from {@link isEnumerableSource}. This
 * predicate is cheap: it reads the `isFiniteCollection`,
 * `isEnumerableCollection` and, for a collection that cannot be enumerated,
 * `isEmptyCollection` flags, and never evaluates. It accepts an
 * `isEnumerableCollection` of `undefined`. `isEnumerableSource` evaluates
 * the source to decide that `undefined` case, so it can tell
 * `Characters("abc")` from `Characters(s)` with a valueless `s`. Use this
 * predicate in an evaluate handler, where the operands are already evaluated
 * and a walk of the source evaluates it again. Use `isEnumerableSource` in a
 * lazy collection handler, where the source can still be unevaluated and an
 * incorrect `true` gives an incorrect value.
 */
export function isWalkableFiniteCollection(col: Expression): boolean {
  if (col.isFiniteCollection !== true) return false;
  if (col.isEnumerableCollection !== false) return true;
  return col.isEmptyCollection === true;
}

/**
 * The count of `col`, with a walk of a prefix whose end only a walk finds:
 * the count of `TakeWhile(Range(1, ∞), x ↦ x^2 < 50)` is 7, and `col.count`
 * is `undefined`. The walk applies the predicate to every element of the
 * prefix, up to a bound (`takeWhilePrefixCount()`, `library/collections.ts`),
 * so use this function, {@link isFiniteWhenCounted} and
 * {@link isWalkableWhenCounted} only in a reader that needs every element or
 * the number of elements, and not while an expression is canonicalized. The
 * facet memo keeps the count: a later read of `col.count` gives it.
 */
export function countWithPrefixWalk(
  col: Expression
): number | bigint | undefined {
  return withPrefixWalks(Infinity, () => col.count);
}

/**
 * The counts of two collections that are compared element by element, or
 * `undefined` for a count that is not known. A prefix whose end only a walk
 * finds ({@link countWithPrefixWalk}) is searched no further than the
 * comparison needs: against a collection of `n` elements, at most `n + 1`
 * elements of the prefix are read, and `n + 1` stands for the count of a
 * longer prefix.
 */
export function countsForComparison(
  a: Expression,
  b: Expression
): [number | bigint | undefined, number | bigint | undefined] {
  const mark = skippedPrefixWalkCount();
  const ca = a.count;
  const aIsPrefix = ca === undefined && skippedPrefixWalkCount() !== mark;
  const markB = skippedPrefixWalkCount();
  const cb = b.count;
  const bIsPrefix = cb === undefined && skippedPrefixWalkCount() !== markB;
  if (aIsPrefix && bIsPrefix)
    return a.isSame(b)
      ? [undefined, undefined]
      : [countWithPrefixWalk(a), countWithPrefixWalk(b)];
  if (aIsPrefix && cb !== undefined) return [prefixCountAgainst(a, cb), cb];
  if (bIsPrefix && ca !== undefined) return [ca, prefixCountAgainst(b, ca)];
  return [ca, cb];
}

/** The count of the prefix `xs`, or `n + 1` when it has more than `n`
 * elements ({@link countsForComparison}). */
function prefixCountAgainst(
  xs: Expression,
  n: number | bigint
): number | bigint | undefined {
  if (typeof n === 'bigint' || !Number.isSafeInteger(n + 1))
    return countWithPrefixWalk(xs);
  const count = withPrefixWalks(Math.max(n, 1), () => xs.count);
  if (count !== undefined || !xs.isIndexedCollection) return count;
  try {
    const next = xs.engine._withBoundedWalk(() => xs.at(n + 1));
    return next === undefined ? undefined : n + 1;
  } catch (e) {
    if (
      e instanceof CancellationError &&
      e.cause === 'iteration-limit-exceeded'
    )
      return undefined;
    throw e;
  }
}

/** Whether `col` is known to be finite, by its `isFiniteCollection` or, when
 * that is not known, by a count that is a number
 * ({@link countWithPrefixWalk}). A collection whose elements cannot be read
 * is not accepted by its count: a symbol declared `vector<2>` with no value
 * has a count of 2. Nor is an impure collection: its count can be an
 * evaluation apart from the walk of its elements. */
export function isFiniteWhenCounted(col: Expression): boolean {
  return (
    col.isFiniteCollection ??
    (col.isPure &&
      col.isEnumerableCollection !== false &&
      isFiniteCount(countWithPrefixWalk(col)))
  );
}

/** {@link isWalkableFiniteCollection}, for a reader that needs every element:
 * true also for a prefix whose end a walk finds
 * ({@link countWithPrefixWalk}). */
export function isWalkableWhenCounted(col: Expression): boolean {
  if (col.isFiniteCollection === undefined) return isFiniteWhenCounted(col);
  return isWalkableFiniteCollection(col);
}

/**
 * The collection type that the type `t` promises, or `undefined`. A
 * `missing`, `nothing` or `never` arm of a union is an absence of the whole
 * value, not another shape, so it is set aside: `list<real> | nothing`
 * promises `list<real>`. A type that is only an absence (a bare `never`, the
 * result of `RuntimeError`) promises nothing: `never` is a subtype of every
 * type, so a subtype test alone would read it as a collection. A union of
 * two shapes (`list<real> | integer`, `list<real> | set<real>`) promises
 * nothing, and so does a string type (a string literal type included): a
 * string is a collection of its characters by its own value, not a
 * collection of elements that a type names.
 *
 * Used by `Expression.staticShape` (`BoxedSymbol`, `BoxedFunction`).
 */
export function collectionTypeBesideAbsence(
  t: Readonly<Type>
): Type | undefined {
  const r = resolveTypeAlias(t);
  let shape: Type | undefined;
  if (typeof r !== 'string' && r.kind === 'union') {
    for (const branch of r.types) {
      const b = resolveTypeAlias(branch);
      if (b === 'missing' || b === 'nothing' || b === 'never') continue;
      if (shape !== undefined) return undefined;
      shape = b;
    }
  } else shape = r;
  if (shape === undefined || shape === 'never') return undefined;
  if (isSubtype(shape, 'string')) return undefined;
  if (typeof shape !== 'string' && shape.kind === 'union') return undefined;
  // A tuple is not a collection, but it has a shape of the same kind: a
  // fixed number of components (`docs/plans/2026-11-29-tuple-as-value.md`).
  return isSubtype(shape, 'collection') || isSubtype(shape, 'tuple')
    ? shape
    : undefined;
}

/**
 * True when the type `t` is only an absence: `missing`, `nothing`, `never`,
 * or a union whose every arm is one of these. A selection arm of such a type
 * gives no value, so the shape of the selection is read from its other arms.
 */
export function isAbsenceOnlyType(t: Readonly<Type>): boolean {
  const r = resolveTypeAlias(t);
  if (r === 'missing' || r === 'nothing' || r === 'never') return true;
  if (typeof r === 'string' || r.kind !== 'union') return false;
  return r.types.every((branch) => {
    const b = resolveTypeAlias(branch);
    return b === 'missing' || b === 'nothing' || b === 'never';
  });
}

const INDEXED_COLLECTION_OR_TUPLE_SHAPE: Type = {
  kind: 'union',
  types: [INDEXED_COLLECTION_SHAPE_TYPE, 'tuple'],
};

/**
 * The static shape that the collection type `t` names: indexed when `t` is
 * an indexed collection type (a list, vector, matrix, tuple), the length it
 * names (`vector<T^n>`, the arity of a tuple) and its element type. `t` is a
 * result of `collectionTypeBesideAbsence()`.
 */
export function staticShapeOfType(t: Readonly<Type>): StaticShape {
  return {
    // A tuple is not an indexed collection, but its components are read by
    // position, as `StaticShape.indexed` documents.
    indexed: isSubtype(t, INDEXED_COLLECTION_OR_TUPLE_SHAPE),
    count: typeElementCount(t),
    elementType: collectionElementType(t),
  };
}

/**
 * True when `mapped`, the result of the callback of a `FlatMap` for one
 * element, is a collection (or a symbol of a collection type) that cannot be
 * walked now, so that splicing it would miss elements. A string is one
 * element, and a scalar is one element. A collection that is provably empty
 * contributes nothing, and that is correct.
 */
export function innerCollectionCannotBeWalked(mapped: Expression): boolean {
  if (isString(mapped)) return false;
  if (!mapped.isCollection && !mapped.type.matches('collection<any>'))
    return false;
  if (mapped.isEnumerableCollection !== false) return false;
  return mapped.isEmptyCollection !== true;
}

/**
 * Whether a walk of `xs` is allowed to answer a read that needs the count of
 * `xs`: `xs` is known to be finite, and its elements can be enumerated.
 *
 * Some finite collections have no `count`. The count of
 * `FlatMap([1, 2, 3], x ↦ [x, x])` is known only after the callback is
 * applied to each element, and the `count` and `at` facets do not apply a
 * callback. A read that needs the count (`Count`, `Length`, `IsEmpty`,
 * `Last`, a negative index, and the views that read their source from the
 * end: `Reverse`, `Most`, `RotateLeft`, `RotateRight`) walks such a
 * collection instead, outside the facets.
 *
 * This is done only when the count is unknown because it waits for a
 * callback (`countWaitsForCallback()`). A finite collection can also have no
 * count because the count is too large to compute
 * (`Permutations(Permutations(Range(1, 10000)), 10000)`): such a collection
 * has many more than `maxCollectionSize` elements, so a walk cannot give an
 * answer, and only its cost is certain.
 *
 * The walk is synchronous. A `FlatMap` whose source applies an operator that
 * has only an `evaluateAsync` handler is not walked, as in
 * {@link listedFlatMapView}: the walk would read the unevaluated calls of the
 * source, and a `Map` over a set does not merge two such calls that give one
 * value. `FlatMap(Map(slowF, Set(1, 2)), x ↦ 1..2)` has `2` elements when
 * `slowF(1) = slowF(2)`, not `4`. The asynchronous route counts it with its
 * asynchronous walk (`awaitedViewRead()`, `boxed-function.ts`).
 */
function walkCanAnswerCount(xs: Expression): boolean {
  return (
    xs.isFiniteCollection === true &&
    xs.isEnumerableCollection === true &&
    countWaitsForCallback(xs) &&
    !readsFlatMapOverAsyncOnlySource(xs)
  );
}

/** Whether the collection `xs` is, or reads from, a `FlatMap` whose source
 * applies an operator that has only an `evaluateAsync` handler
 * (`appliesAsyncOnlyOperator()`). Only the operands that are collections are
 * read, as in `countWaitsForCallback()`. */
function readsFlatMapOverAsyncOnlySource(xs: Expression): boolean {
  if (!xs.engine._hasAsyncOnlyOperator || !isFunction(xs)) return false;
  if (xs.operator === 'FlatMap') return appliesAsyncOnlyOperator(xs.op1);
  return xs.ops.some(
    (op) => op.isCollection && readsFlatMapOverAsyncOnlySource(op)
  );
}

/**
 * Whether the domain or the guard of a clause of a comprehension is not
 * transitively pure: it can draw a random number (`Random()`) or run another
 * side effect, so two evaluations of it can give two different results.
 */
export function comprehensionClausesAreImpure(
  clauses: ReadonlyArray<Expression>
): boolean {
  return clauses.some(
    (clause) =>
      isFunction(clause, 'Element') &&
      clause.ops
        .slice(1, 3)
        .some((op) => sym(op) !== 'Nothing' && !isTransitivelyPure(op))
  );
}

/**
 * Whether `xs` is a comprehension whose count is not read by an element
 * read: a clause domain or guard is not pure, and the finiteness of `xs` is
 * not known.
 *
 * The count of such a comprehension evaluates its domains in an evaluation
 * of its own, apart from the walk that gives the elements, so the count can
 * differ from the number of elements of the walk, and each read of the
 * count or of the emptiness evaluates the domains again: with
 * `L = [b for a in [1], b in (do { c = c + 1; [c] })]`, each read adds 1 to
 * `c`. And `at()` reads no position from the end of a collection whose
 * finiteness is not known, so its miss there is not a proof that the
 * position is outside `xs`.
 *
 * So an element read of `xs` reads no count:
 * - a read at a position from the end, or with a mask, lists `xs` by one
 *   walk (`listImpureComprehension()`), and stays unevaluated when the
 *   walk cannot list it;
 * - a read at a position that the walk does not reach gives the absence
 *   marker only when the elements of `xs` can be enumerated (the walk then
 *   gave all of them), and stays unevaluated otherwise.
 *
 * A read at a position that the walk reaches gives the element: `L[1]` is
 * `6`, and `c` is then `6`.
 */
export function countIsApartFromWalk(xs: Expression): boolean {
  return (
    isFunction(xs, 'Comprehension') &&
    comprehensionClausesAreImpure(xs.ops.slice(1)) &&
    xs.isFiniteCollection === undefined
  );
}

/**
 * Whether the collection `xs` is, or reads from, a `FlatMap`: the collection
 * operator whose count is known only after its callback is applied to each
 * element. A view over it (`Take`, `Map`, `Reverse`, …) has no count for the
 * same reason. Only the operands that are collections are read.
 */
function countWaitsForCallback(xs: Expression): boolean {
  if (!isFunction(xs)) return false;
  if (xs.operator === 'FlatMap') return true;
  return xs.ops.some((op) => op.isCollection && countWaitsForCallback(op));
}

/**
 * The elements of the finite collection `xs`, listed by ONE walk, for a read
 * that needs the count of `xs` when the `count` facet gives no answer (see
 * `walkCanAnswerCount()`). Each callback of the collection is applied once for
 * each element of the walk. A read that needs elements from the end of the
 * collection (`Reverse`) lists it with this function once, and then reads the
 * list. It does not read one index from the end at a time, because each such
 * read would walk the collection again.
 *
 * The answer is `undefined`, and the read stays unevaluated, when:
 * - `xs` is not known to be finite, or its elements cannot be enumerated;
 * - `xs` has more than `engine.maxCollectionSize` elements;
 * - the walk gives up with `iteration-limit-exceeded` (a `Filter` with a long
 *   run of rejected elements);
 * - the walk met an inner collection that it could not walk
 *   (`incomplete-walks.ts`), so the list would miss elements.
 *
 * An empty list is a correct answer: an enumerable collection whose walk is
 * complete and yields nothing is empty.
 *
 * A `FlatMap` over a finite source whose finiteness is not known is listed
 * by {@link listedFlatMapView}. When one of its inner results is infinite,
 * the answer is `undefined`.
 */
export function listFiniteUncountedCollection(
  xs: Expression
): Expression[] | undefined {
  if (!walkCanAnswerCount(xs)) {
    const listed = listedFlatMapView(xs);
    return isFunction(listed, 'List') ? [...listed.ops] : undefined;
  }
  return listedByOneWalk(xs);
}

/**
 * The elements of `xs`, a comprehension whose count is not read
 * (`countIsApartFromWalk()`), or a collection whose count is read by a walk
 * and that is not pure (`impureCountIsReadByWalk()`), listed by one walk, for
 * a read that needs its count: a position from the end, a mask. The list
 * gives the count and the elements of one evaluation of the domains, or of
 * one application of the callbacks.
 *
 * The answer is `undefined`, and the read stays unevaluated, when the
 * elements of `xs` cannot be enumerated (a domain whose form does not show
 * that it can be walked, such as `do { c = c + 1; [c] }`), and for the
 * reasons of {@link listFiniteUncountedCollection}. The finiteness of `xs`
 * is not known, so the walk can stop at `engine.maxCollectionSize`
 * elements.
 */
export function listImpureComprehension(
  xs: Expression
): Expression[] | undefined {
  if (xs.isEnumerableCollection !== true) return undefined;
  return listedByOneWalk(xs);
}

/**
 * The elements of `xs`, a comprehension whose count is not read
 * (`countIsApartFromWalk()`), at the positive `positions`, read by one walk,
 * for a gather of several positions. The gather reads all its positions from
 * the elements of one evaluation of the domains. The walk stops at the
 * largest position, and keeps only the elements at `positions`. A collection
 * whose count is read by a walk and that is not pure
 * (`impureCountIsReadByWalk()`) is read the same way, also at one position,
 * because the count that would prove a miss is a second walk.
 *
 * `onElement` is called with each element of the walk, in order.
 *
 * A position that is not in the answer is outside `xs`: the walk ended
 * before it, and the elements of `xs` can be enumerated, so the walk gave
 * every element. The answer is `undefined`, and the read stays unevaluated,
 * when the walk ends before the largest position and the elements of `xs`
 * cannot be enumerated (the walk can then miss elements), when it stops at
 * the iteration limit, or when it misses elements (`incomplete-walks.ts`).
 */
export function impureComprehensionElementsAt(
  xs: Expression,
  positions: ReadonlySet<number>,
  onElement?: (x: Expression) => void
): Map<number, Expression> | undefined {
  let last = 0;
  for (const k of positions) if (k > last) last = k;
  const before = incompleteWalkCount();
  const found = new Map<number, Expression>();
  let i = 0;
  try {
    if (last > 0)
      for (const x of xs.each()) {
        i += 1;
        onElement?.(x);
        if (positions.has(i)) found.set(i, x);
        if (i >= last) break;
      }
  } catch (e) {
    if (
      e instanceof CancellationError &&
      e.cause === 'iteration-limit-exceeded'
    )
      return undefined;
    throw e;
  }
  if (incompleteWalkCount() !== before) return undefined;
  if (i < last && xs.isEnumerableCollection !== true) return undefined;
  return found;
}

/**
 * The elements of `xs`, listed by one walk, or `undefined` when the walk
 * passes `cap` elements (`engine.maxCollectionSize` by default), stops at the
 * iteration limit, or misses elements (`incomplete-walks.ts`). With `prefix`,
 * at least 1, the walk ends after `prefix` elements.
 */
export function listedByOneWalk(
  xs: Expression,
  prefix = Infinity,
  cap = xs.engine.maxCollectionSize
): Expression[] | undefined {
  const before = incompleteWalkCount();
  const elements: Expression[] = [];
  try {
    for (const x of xs.each()) {
      if (elements.length >= cap) return undefined;
      elements.push(x);
      if (elements.length >= prefix) break;
    }
  } catch (e) {
    if (
      e instanceof CancellationError &&
      e.cause === 'iteration-limit-exceeded'
    )
      return undefined;
    throw e;
  }
  if (incompleteWalkCount() !== before) return undefined;
  return elements;
}

/**
 * The value of the view `xs` listed by one bounded walk, when `xs` is a
 * `FlatMap` over a finite source and its `isFiniteCollection` is not known,
 * or `undefined` otherwise.
 *
 * The `isFinite` handler of `FlatMap` answers `true` only when the type of
 * the callback result shows that each inner result is finite. The handler
 * does not apply the callback, so `FlatMap([1, 2], x ↦ Range(1, x))`, whose
 * callback result is typed `list<integer>`, has no known finiteness, and a
 * consumer that needs every element (`ListFrom`, `Count`, `Sum`) declined.
 * Such a consumer calls this function instead. The walk is the one of
 * `evaluate({ materialization: true })` of the view, the `evaluate` handler
 * of `FlatMap`:
 * - the value is a `List` when every inner result is listed and the result
 *   has at most `engine.maxCollectionSize` elements;
 * - the value is the `out-of-range` error "a finite collection" when an
 *   inner result is provably infinite (`x ↦ Range(1, ∞)`). The view is then
 *   infinite, and {@link isInfiniteListing} is `true` for the value. Only
 *   `ListFrom` answers with it; the other consumers do what they do for any
 *   infinite collection (`Count` answers `+∞`, `Sum` stays unevaluated);
 * - the value is another error when the evaluation of the view gives one: a
 *   callback symbol that holds an error value (`w` holding the error of
 *   `Ln("a")`) makes the view evaluate to that error before the walk. Every
 *   consumer answers with that error, as for an operand whose value is an
 *   error;
 * - the value is `undefined` when the walk stops for another reason: too
 *   many elements, an inner result that cannot be walked, or the
 *   `iteration-limit-exceeded` cancellation of a `Filter` with a long run of
 *   rejected elements. Every other exception (a deadline, an abort) is
 *   thrown again.
 *
 * The callback is applied once for each element of the source. Only a
 * consumer that reads the whole collection calls this function: a view that
 * reads a prefix (`Take`, `First`) stays lazy and applies the callback only
 * to the elements that it reads.
 *
 * `frame` names the consumer and the position of `xs` in it. It is added to
 * the trace of an error value, as for an operand whose value is an error.
 *
 * The walk is synchronous. A view whose evaluation applies an operator with
 * only an `evaluateAsync` handler is not listed: the answer is then
 * `undefined` (`appliesAsyncOnlyOperator()`, which examines the source and
 * the callback). The callback is then not applied. A function symbol counts
 * as applied at every position except one known to hold data, such as an
 * element of a `List` in the callback result: there it is not applied, and
 * the view is listed:
 * `Count(FlatMap([1, 2], x ↦ [x, slowF]))` is `4`. An `evaluateAsync` handler
 * calls {@link listedFlatMapViewAsync} instead.
 */
export function listedFlatMapView(
  xs: Expression,
  frame?: ErrorFrame
): Expression | undefined {
  if (!isFlatMapOverFiniteSource(xs)) return undefined;
  const memo = currentListingMemo();
  const known = memo !== undefined ? takeListing(memo, xs) : undefined;
  let value: Expression | null;
  if (known !== undefined && !(known instanceof Promise)) value = known;
  else {
    if (appliesAsyncOnlyOperator(xs)) return undefined;
    try {
      value = xs.evaluate({ materialization: true });
    } catch (e) {
      if (!isIterationLimit(e)) throw e;
      value = null;
    }
  }
  if (memo !== undefined) keepListing(memo, xs, value);
  return value === null ? undefined : listedValue(value, frame);
}

/**
 * The views that one call of a handler listed or walked, kept for a second
 * call of the handler.
 *
 * A handler that lists or walks a view and then declines (`ListFrom` with a
 * valueless operand, `Max` of an infinite view) is called again over the
 * listed views (`declinedOverListedFlatMaps()`, `boxed-function.ts`). The
 * listing of the views for the second call, and the second call itself,
 * REPLAY what the first call did, so that each callback of a view runs once
 * for each element of its source in the evaluation of the application, and
 * in the order of the first call:
 * - `listings` holds, for each `FlatMap` node, the values of the listings
 *   that the first call made, in order ({@link listedFlatMapView},
 *   {@link listedFlatMapViewAsync}): a value of
 *   `evaluate({ materialization: true })`, `null` when the walk stopped
 *   with `iteration-limit-exceeded`, or the promise of one of these. During
 *   the replay, each listing of the node takes the first value that is left,
 *   so a node that occurs at two positions is listed twice, as without the
 *   memo. A value that is not a list is kept for the second call, which
 *   meets the same view again.
 * - `walks` holds, for each operand position, the operand that the first
 *   call walked and its elements ({@link walkedElements}). The second call
 *   reads them for the same operand at the same position. A walk that missed
 *   elements or failed is not kept. The first call walks every operand
 *   itself, so the same view at two positions is walked twice, and the
 *   callbacks of the views run from left to right.
 *
 * The memo of a handler call is put in place by {@link pushListingMemo},
 * before the synchronous call, and removed by {@link popListingMemo}, after
 * it. {@link beginReplay} starts the replay. Each call of a handler has its
 * own memo, so a view whose bindings change between two calls (the body of
 * a loop) is listed again in the next call. The stack is empty whenever no
 * synchronous handler call runs, in particular after an `await`: code that
 * resumes after an `await` reads and writes no memo of another evaluation.
 *
 * Limit: a listing that an `evaluateAsync` handler makes after its first
 * `await` finds no memo in place, and is not kept: the replay lists the
 * view again, and its callback runs a second time. No handler that is
 * called again lists a view after an `await` today: the handlers that do
 * (`Sum`, `Reduce`, `MaxBy`) are `lazy`, and a `lazy` handler is not called
 * again; the handler of `Max`, `Min`, `Supremum` and `Infimum`
 * (`evaluateMinMaxAsync()`, `library/arithmetic.ts`) never answers
 * `undefined`, so it is not called again. A new handler of an operator that
 * is not `lazy` must list its views before its first `await`.
 */
export type ListingMemo = {
  replay: boolean;
  listings: Map<Expression, ListingValue[]>;
  walks: Map<
    number,
    { operand: Expression; elements: ReadonlyArray<Expression> }
  >;
};

type ListingValue = Expression | null | Promise<Expression | null>;

const listingMemoStack: (ListingMemo | undefined)[] = [];

/** A new memo, for a first call of a handler (see {@link ListingMemo}). */
export function newListingMemo(): ListingMemo {
  return { replay: false, listings: new Map(), walks: new Map() };
}

/** Put in place the memo of one synchronous handler call: `memo`, the memo
 * of the first call for a second call, or else a new memo (see
 * {@link ListingMemo}). The call must end with {@link popListingMemo}. */
export function pushListingMemo(memo?: ListingMemo): void {
  listingMemoStack.push(memo);
}

/** Remove the memo that {@link pushListingMemo} put in place, and return
 * it, or `undefined` when the call listed and walked no view. */
export function popListingMemo(): ListingMemo | undefined {
  return listingMemoStack.pop();
}

/** Start the replay of `memo`, or of the memo in place: the listings for
 * the second call of the handler, and that call (see {@link ListingMemo}). */
export function beginReplay(memo?: ListingMemo): void {
  const m = memo ?? currentListingMemo();
  if (m !== undefined) m.replay = true;
}

/** The memo in place, created when it does not exist yet, or `undefined`
 * when no handler call runs. */
function currentListingMemo(): ListingMemo | undefined {
  const top = listingMemoStack.length - 1;
  if (top < 0) return undefined;
  return (listingMemoStack[top] ??= newListingMemo());
}

/** During the replay of `memo`, the first value left of a listing of `xs`
 * by the first call, removed from `memo`; else `undefined`. */
function takeListing(
  memo: ListingMemo,
  xs: Expression
): ListingValue | undefined {
  if (!memo.replay) return undefined;
  return memo.listings.get(xs)?.shift();
}

/** Keep the value of a listing of `xs` in `memo`: every value in the first
 * call, at the end of the queue of `xs`, and a value that is not a list
 * during the replay, back at the front of the queue, where the replay took
 * it, so that the next consumer of `xs` reads it and not the value of
 * another listing. */
function keepListing(
  memo: ListingMemo,
  xs: Expression,
  value: Expression | null
): void {
  if (memo.replay && value !== null && isFunction(value, 'List')) return;
  const values = memo.listings.get(xs);
  if (values === undefined) memo.listings.set(xs, [value]);
  else if (memo.replay) values.unshift(value);
  else values.push(value);
}

/**
 * The elements of the finite collection `xs`, the operand at `position` of
 * the handler that calls this function. In the second call of the handler
 * (see {@link ListingMemo}), they are the elements that the first call
 * walked for the same operand at the same position. Otherwise `xs` is
 * walked, and, in the first call, its elements are kept when the walk is
 * complete.
 */
export function walkedElements(
  xs: Expression,
  position: number
): ReadonlyArray<Expression> {
  const memo = currentListingMemo();
  if (memo?.replay) {
    const walk = memo.walks.get(position);
    if (walk !== undefined && walk.operand === xs) return walk.elements;
  }
  const before = incompleteWalkCount();
  const elements: Expression[] = [];
  // The collection made from the walk is charged to the allocation limit of
  // a run only when it is made (`AllocationBudget`): the array is checked
  // against the limit as it grows, so that it cannot exhaust the memory
  // first.
  const frame = xs.engine._allocationFrame;
  if (frame === undefined) for (const x of xs.each()) elements.push(x);
  else
    for (const x of xs.each())
      if ((elements.push(x) & 0x3ff) === 0)
        checkAllocation(frame, elements.length);
  if (memo !== undefined && !memo.replay && incompleteWalkCount() === before)
    memo.walks.set(position, { operand: xs, elements });
  return elements;
}

/**
 * The count of the finite collection `xs` that a handler reads before it
 * lists `xs` with one walk (`ListFrom`, `ArrayFrom`), or `undefined` when
 * only that walk gives the count.
 *
 * The count of a `Filter`, a `TakeWhile` and a `DropWhile` is read by a
 * walk that applies the predicate, the count of a `Dedup` is read by a walk
 * that computes the elements of its source, and the count of a comprehension
 * whose domain or guard is not pure evaluates its domains and its guards.
 * When a callback changes a variable, the element memo does not keep that
 * walk, and the walk that lists `xs` applies the callbacks a second time:
 * `[i for i in filter(1..3, keep)]` called `keep` six times. The count of
 * a `Map` whose value is a set (`producesSet()`) is read by a walk that
 * applies its callback: it counts the distinct results. A `Map` also reads
 * the count of each of its sources, and its count is at most the count of
 * each source (`map((x) => 2x, filter(1..3, keep))`), and so does a view
 * whose count follows the one of its source (`take(filter(1..3, keep), 5)`),
 * whose count is at most one more than the count of its source. A `Join`
 * reads the count of each of its operands, and an `Append` the count of the
 * collection it extends (`join(filter(1..3, keep), [9])`). Such a count is
 * never a `bigint` (a walk counts its elements in a number, a comprehension
 * reads a `bigint` domain count as unknown, the count of a `Map` or of such
 * a view is unknown when the count of a source is unknown, and the count of
 * a `Join` or of an `Append` is a number), so the handler loses no test of
 * size. It loses only the
 * allocation test before the walk of `ArrayFrom`; the walk is tested as it
 * grows.
 */
export function countBeforeListing(
  xs: Expression
): number | bigint | undefined {
  return countIsReadByWalk(xs) ? undefined : xs.count;
}

/** The facts that the definition of the lazy view `x` states, or `undefined`
 * when `x` is not a lazy view of the library. */
export function viewFacts(x: Expression): ViewFacts | undefined {
  return isFunction(x) ? x.operatorDefinition?.collection?.view : undefined;
}

/** Whether the count of the view `xs` itself is read by a walk that
 * evaluates all that a walk of its elements evaluates. A view that states
 * `positionWalks` gives its count, or no count, without a walk. */
function countWalksElements(xs: Expression): boolean {
  const facts = viewFacts(xs);
  return facts?.count === 'walk' && !facts.positionWalks;
}

/** See {@link countBeforeListing}. */
function countIsReadByWalk(xs: Expression): boolean {
  // A view of the host with the name of a library view has its own count.
  const facts = viewFacts(xs);
  if (facts === undefined || !isFunction(xs)) return false;
  if (countWalksElements(xs)) return true;
  switch (xs.operator) {
    case 'Comprehension':
      return comprehensionClausesAreImpure(xs.ops.slice(1));
    case 'Map':
      // A `Map` whose value is a set counts its distinct results by a walk
      // that applies the callback (its `count` handler).
      return (
        producesSetHook?.(xs) === true ||
        xs.ops.slice(1).some(countIsReadByWalk)
      );
    case 'Join':
    case 'ListJoin':
    case 'Zip':
      return xs.ops.some(countIsReadByWalk);
    case 'Append':
    case 'Scan':
      return countIsReadByWalk(xs.op1);
  }
  // The count of a view that reads its source by position (`SlidingWindow`,
  // `Differences`) is computed from the count of the source too.
  if (facts.count === 'source' || facts.reads !== undefined)
    return countIsReadByWalk(xs.op1);
  return false;
}

/** Whether a read of one position of `xs` walks it from its start although
 * a read of its count makes no walk (`ViewFacts.positionWalks`): `xs` is such
 * a view, or a view that reads one. */
function positionIsReadByWalk(xs: Expression): boolean {
  const facts = viewFacts(xs);
  if (facts === undefined || !isFunction(xs)) return false;
  if (facts.positionWalks) return true;
  switch (xs.operator) {
    case 'Map':
      return xs.ops.slice(1).some(positionIsReadByWalk);
    case 'Join':
    case 'ListJoin':
    case 'Zip':
      return xs.ops.some(positionIsReadByWalk);
    case 'Append':
      return positionIsReadByWalk(xs.op1);
  }
  return (
    (facts.count === 'source' || facts.reads !== undefined) &&
    positionIsReadByWalk(xs.op1)
  );
}

/**
 * Whether a view that reads several elements of `xs` must read them from one
 * walk of `xs`, not by position: each read by position would walk `xs` again
 * from its start. It is so for:
 * - a collection whose count is read by a walk and that is not transitively
 *   pure ({@link impureCountIsReadByWalk}). The element memo keeps the walk
 *   of a pure one, which stays under its view;
 * - a `Scan` or an `Iterate`, pure or not, and a view that reads one. The
 *   reads by position of a pure `Scan` take a time that is quadratic in its
 *   length. When the reducer changes a variable, they also mix the elements
 *   of different walks: `take(scan([1, 2, 3], f, 0), 3)` was `[1, 5, 15]`
 *   where one walk gives `[1, 3, 6]`.
 *
 * A collection with no count (`FlatMap`) gives `false`: its readers test the
 * count themselves ({@link listFiniteUncountedCollection}). So does one that
 * gives an asynchronous walk, as in {@link impureCountIsReadByWalk}.
 */
export function isReadByOneWalk(xs: Expression): boolean {
  if (impureCountIsReadByWalk(xs)) return true;
  return (
    positionIsReadByWalk(xs) &&
    !walksAsynchronously(xs) &&
    // Last: no callback that is not pure runs for this count.
    xs.count !== undefined
  );
}

/** Whether `xs` must be read by one walk ({@link isReadByOneWalk}), and that
 * walk can make a list: `xs` is finite, can be enumerated, and is not known to
 * have more than `maxCollectionSize` elements.
 *
 * The finiteness of a `Scan` is read from its count, not from its `isFinite`
 * facet: a view that reads two facets of its source, each of which reads the
 * same two facets one level down, takes a time that doubles at each level of a
 * chain of views. */
function canListByOneWalk(xs: Expression): boolean {
  if (impureCountIsReadByWalk(xs))
    return xs.isFiniteCollection === true && xs.isEnumerableCollection === true;
  return (
    isReadByOneWalk(xs) &&
    xs.count! <= xs.engine.maxCollectionSize &&
    Number.isFinite(Number(xs.count)) &&
    xs.isEnumerableCollection === true
  );
}

/** Whether `Take`, `Drop` and `Rest` read the lazy collection `xs` with one
 * walk, in order, and not by position: `xs` has no count, or its count is
 * read by a walk ({@link countBeforeListing}), or {@link isReadByOneWalk} is
 * true. */
export function isWalkedInOrder(xs: Expression): boolean {
  return (
    xs.isLazyCollection === true &&
    (countBeforeListing(xs) === undefined || isReadByOneWalk(xs))
  );
}

let producesSetHook: ((expr: Expression) => boolean) | undefined;

/** Install `producesSet()` (`boxed-expression/listed-element.ts`), the test
 * of the `count` handler of `Map` for a count read by a walk. That module
 * imports this one, so an import of it here would make a cycle of imports. */
export function setProducesSetHook(f: (expr: Expression) => boolean): void {
  producesSetHook = f;
}

/**
 * For a collection whose count is read by a walk (`countBeforeListing()`):
 * whether that walk evaluates all that a walk of the elements of `xs`
 * evaluates. It does for a `Filter`, a `TakeWhile`, a `DropWhile` and a
 * `Dedup`, for a view whose count follows such a source, and for a `Join` or
 * an `Append` whose every operand is such a collection or is transitively pure. A walk
 * of the elements of a `Map` also applies its callback, and one of a
 * comprehension evaluates its body.
 */
export function countWalkEvaluatesElements(xs: Expression): boolean {
  if (!isFunction(xs)) return false;
  if (countWalksElements(xs)) return true;
  switch (xs.operator) {
    case 'Join':
    case 'Append':
      return xs.ops.every(
        (op) => countWalkEvaluatesElements(op) || isTransitivelyPure(op)
      );
  }
  return (
    viewFacts(xs)?.count === 'source' && countWalkEvaluatesElements(xs.op1)
  );
}

/**
 * Whether the count of `xs` is read by a walk (`countBeforeListing()`) and
 * `xs` is not transitively pure, so that the element memo may not keep the
 * walk (a callback that changes a variable): each read of the count or of
 * an element by position then walks `xs` again. A reader that needs the
 * count and the elements lists such a collection by one walk instead
 * ({@link viewCanListSource}, `eagerElementsOf()` in
 * `library/collections.ts`).
 *
 * The answer is `false` for a collection that gives an asynchronous walk
 * (`walksAsynchronously()`), because that listing is synchronous: it would
 * hold the unevaluated calls of an operator with only an `evaluateAsync`
 * handler where the asynchronous walk of the view awaits them
 * (`Reverse(Map(x ↦ String(AsyncOnly(x)), Filter(…)))`), and it would read
 * a collection of the host with its synchronous handlers where the
 * asynchronous route uses its `asyncIterator` or `atAsync`.
 */
export function impureCountIsReadByWalk(xs: Expression): boolean {
  return (
    countIsReadByWalk(xs) && !isTransitivelyPure(xs) && !walksAsynchronously(xs)
  );
}

/**
 * The operand `xs` of an operator that reads the count (or the emptiness) of
 * a finite indexed collection and also its elements, as a `List` made by one
 * walk when each of these reads would apply a callback that is not pure
 * ({@link impureCountIsReadByWalk}): a second walk could give elements that
 * the first one refused. Otherwise `xs` itself.
 *
 * With `prefix`, only the first `prefix` elements are read, for an operator
 * that needs no element after them: a list with fewer elements holds the whole
 * collection.
 *
 * The answer is `undefined`, and the operator stays unevaluated, when the walk
 * does not give every element: the predicate of a `Filter` is not decided for
 * one of them, or there are more than {@link effectWalkLimit} elements.
 */
export function operandOfOneWalk(
  xs: Expression,
  prefix = Infinity
): Expression | undefined {
  if (
    !impureCountIsReadByWalk(xs) ||
    xs.isIndexedCollection !== true ||
    !isWalkableFiniteCollection(xs)
  )
    return xs;
  const elements = listedByOneWalk(xs, prefix, effectWalkLimit(xs.engine));
  return elements && xs.engine.function('List', elements);
}

/** True when `xs` is a `Filter` whose source is a list, set or range literal. */
function isFilterOfLiteral(xs: Expression): boolean {
  if (!isFunction(xs, 'Filter')) return false;
  const source = xs.op1;
  return (
    isFunction(source, 'List') ||
    isFunction(source, 'Set') ||
    isFunction(source, 'Range')
  );
}

/**
 * The collection `xs` in which a membership test (`Contains`, `Element`)
 * searches `value`: the `List` of its elements (the `Set`, when `xs` is not
 * indexed), read by one walk, when `xs` is a finite list or set whose walk
 * applies a callback that is not pure
 * ({@link impureCountIsReadByWalk}), and `xs` itself otherwise. The `contains`
 * handler of `Filter` applies the predicate to the searched value only, so a
 * predicate that counts its calls could refuse an element of the collection.
 *
 * When the walk stops early (more than {@link effectWalkLimit} elements), an
 * element that it gave still decides that `value` is a member. The same holds
 * when the walk missed an element, if `xs` is a `Filter` of a literal
 * collection. In another view the missed element can change the others:
 * `take(filter([x, 1], p), 1)` does not have the element 1 when `p(x)` is true.
 * In every other case the answer is `undefined`: the membership is not decided,
 * and the predicate is not applied again.
 */
export function membershipSource(
  xs: Expression,
  value: Expression
): Expression | undefined {
  if (
    !impureCountIsReadByWalk(xs) ||
    !(xs.isIndexedCollection || xs.type.matches('set<any>')) ||
    !isWalkableFiniteCollection(xs)
  )
    return xs;
  const limit = effectWalkLimit(xs.engine);
  const walks = incompleteWalkCount();
  const elements: Expression[] = [];
  let isComplete = true;
  try {
    for (const x of xs.each()) {
      // The predicate accepted this element too, so it can be the one searched.
      elements.push(x);
      if (elements.length > limit) {
        isComplete = false;
        break;
      }
    }
  } catch (e) {
    if (
      !(e instanceof CancellationError) ||
      e.cause !== 'iteration-limit-exceeded'
    )
      throw e;
    isComplete = false;
  }
  const listed = xs.engine.function(
    xs.isIndexedCollection ? 'List' : 'Set',
    elements
  );
  const missed = incompleteWalkCount() !== walks;
  if (isComplete && !missed) {
    // A range compares numbers, so it does not decide the membership of a symbol
    // with no value. A `List` compares the written forms, and would answer no. The
    // source of the filters is asked: this does not apply their predicates.
    if (value.unknowns.length === 0 || listed.contains(value) === true)
      return listed;
    let source = xs;
    while (isFunction(source, 'Filter')) source = source.op1;
    const isUndecided =
      source !== xs && source.isPure && source.contains(value) === undefined;
    return isUndecided ? undefined : listed;
  }
  if (missed && !isFilterOfLiteral(xs)) return undefined;
  if (listed.contains(value) !== true) return undefined;
  // The elements that the walk missed do not change the answer.
  takeBackIncompleteWalks(walks);
  return listed;
}

/**
 * The most elements that one walk lists of a collection whose count is not
 * read because it applies a callback that is not pure. The count of a `Filter`
 * is known up to `iterationLimit` elements, so the limit is that one when it is
 * larger than `maxCollectionSize`: an operator that reads the count of a pure
 * collection has an answer up to there.
 */
export function effectWalkLimit(ce: ComputeEngine): number {
  return Math.max(ce.maxCollectionSize, ce.iterationLimit);
}

/**
 * The asynchronous form of {@link listedFlatMapView}, for an `evaluateAsync`
 * handler, or `undefined` when `xs` is not such a view. The view is
 * evaluated with `evaluateAsync()` and the options of the handler (`signal`,
 * `_effects`, `_contextStack`, `_precisionWindow`), so that the callback
 * runs in the context of that evaluation: its effects, its deadline and its
 * `signal`.
 *
 * The `evaluateAsync` handler of `FlatMap` awaits each application of the
 * callback, so a callback that applies an operator with only an
 * `evaluateAsync` handler gives the awaited values:
 * `Sum(FlatMap([1, 2], x ↦ slowRange(x)))` is the sum of the elements of
 * `slowRange(1)` and `slowRange(2)`.
 *
 * Two more kinds of view are handled here and not in
 * {@link listedFlatMapView}:
 * - A `FlatMap` that is known to be finite, over a source that can be
 *   walked, whose walk applies such an operator
 *   (`appliesAsyncOnlyOperator()`). A consumer reads the elements of a finite
 *   view with the synchronous `each()`, which does not await the callback:
 *   `Max(FlatMap([1, 2], x ↦ [x, slowF(x)]))` was
 *   `max(2, slowF(1), slowF(2))`. Listed here, the elements are the awaited
 *   values.
 * - Not listed: a view whose source applies such an operator and has no
 *   asynchronous walk that awaits it (a `Reverse` of a `Filter`). The `FlatMap`
 *   handler then keeps the view (`flatMapListingWalk()`), the answer is
 *   `undefined`, and the consumer does what it does for a view that is not
 *   listed.
 */
export function listedFlatMapViewAsync(
  xs: Expression,
  options: Partial<EvaluateOptions>,
  frame?: ErrorFrame,
  memo?: ListingMemo
): Promise<Expression | undefined> | undefined {
  // The answer is `undefined`, not a promise, when `xs` is not listed, so
  // that the caller does not await: code after an `await` runs in a later
  // task, and every evaluation of an operand that does not hold such a view
  // then lost the bindings of the caller.
  if (!isFlatMapOverFiniteSource(xs) && !isFiniteFlatMapWithAsyncOnly(xs))
    return undefined;
  if (!isFunction(xs)) return undefined;
  // The listings of this handler call (see `ListingMemo`): the memo given by
  // a caller that resumed after an `await`, or else the memo of the
  // synchronous handler call that runs now.
  const m = memo ?? currentListingMemo();
  const known = m !== undefined ? takeListing(m, xs) : undefined;
  let pending: Promise<Expression | null>;
  if (known !== undefined) pending = Promise.resolve(known);
  else {
    pending = xs
      .evaluateAsync({
        ...options,
        // The registry of effects of this evaluation, named so that the
        // nested evaluation keeps it if the spread above is ever changed.
        _effects: options._effects,
        numericApproximation: false,
        materialization: true,
      })
      .then(
        (value) => value,
        (e: unknown) => {
          if (isIterationLimit(e)) return null;
          throw e;
        }
      );
  }
  if (m !== undefined) {
    // The first call keeps the promise, so that a replay that starts while
    // the listing is pending reads it. The replay keeps a value that is not
    // a list, once it is known; this runs before the caller reads it.
    if (!m.replay) {
      const values = m.listings.get(xs);
      if (values === undefined) m.listings.set(xs, [pending]);
      else values.push(pending);
    } else
      void pending.then(
        (value) => keepListing(m, xs, value),
        () => undefined
      );
  }
  return pending.then((value) => {
    // The asynchronous walk of `FlatMap` reads the signal between two of its
    // steps only (`runWalkAsync()`, `library/collections.ts`), so a signal
    // aborted while the last callback ran (a host callback that aborts) is
    // not seen by the walk. It is honored here, before a consumer reads the
    // list: the evaluation is canceled.
    const signal = options.signal;
    if (signal?.aborted)
      throw new CancellationError({ cause: signal.reason as unknown });
    return value === null ? undefined : listedValue(value, frame);
  });
}

/** The answer of {@link listedFlatMapView} for the materialized `value`. */
function listedValue(
  value: Expression,
  frame: ErrorFrame | undefined
): Expression | undefined {
  if (isFunction(value, 'List')) return value;
  if (!isFunction(value, 'Error')) return undefined;
  if (frame === undefined) return value;
  const framed = withErrorFrames(value, [frame]);
  return isInfiniteListing(value) ? markInfiniteListing(framed) : framed;
}

/**
 * The error values that the `evaluate` handler of `FlatMap` gives when an
 * inner result is provably infinite, and the same errors with the frame of a
 * consumer added by {@link listedFlatMapView}. The set holds the expression
 * objects themselves: an error with the same code that comes from another
 * evaluation is not in it, so the listing helpers tell "the view is
 * infinite" from "the evaluation of the view is an error" without reading
 * the text of the error.
 */
const INFINITE_LISTINGS = new WeakSet<Expression>();

/** Record that the error value `err` proves that a `FlatMap` view is
 * infinite (see {@link isInfiniteListing}), and return it. */
export function markInfiniteListing(err: Expression): Expression {
  INFINITE_LISTINGS.add(err);
  return err;
}

/** Whether `x`, an answer of {@link listedFlatMapView}, is the error that
 * proves that the view is infinite. */
export function isInfiniteListing(x: Expression | undefined): boolean {
  return x !== undefined && INFINITE_LISTINGS.has(x);
}

function isIterationLimit(e: unknown): boolean {
  return (
    e instanceof CancellationError && e.cause === 'iteration-limit-exceeded'
  );
}

/**
 * The number of elements of a finite collection with no count, found by a
 * walk (`listFiniteUncountedCollection()`), for `Count` and `Length`. A
 * `FlatMap` whose walk finds an infinite inner result is infinite: the
 * answer is `Infinity`, as the count of any other infinite collection is.
 * When the evaluation of the view is another error, the answer is that
 * error, with `frame`. The answer is `undefined` when the walk gives no
 * answer.
 */
export function uncountedCollectionCount(
  xs: Expression,
  frame: ErrorFrame
): number | Expression | undefined {
  if (!walkCanAnswerCount(xs)) {
    const listed = listedFlatMapView(xs, frame);
    if (listed === undefined) return undefined;
    if (isFunction(listed, 'List')) return listed.nops;
    return isInfiniteListing(listed) ? Infinity : listed;
  }
  return listFiniteUncountedCollection(xs)?.length;
}

/** Whether `xs` is a valid `FlatMap` whose finiteness is not known, over a
 * source that is finite and can be walked: its elements can be listed by one
 * walk of the source (see {@link listedFlatMapView}). */
function isFlatMapOverFiniteSource(xs: Expression): boolean {
  return (
    isFunction(xs, 'FlatMap') &&
    xs.isValid &&
    xs.isFiniteCollection === undefined &&
    isWalkableFiniteCollection(xs.op1)
  );
}

/** Whether `xs` is a valid `FlatMap` that is known to be finite, over a
 * source that can be walked, whose walk applies an operator that has only an
 * `evaluateAsync` handler: its elements are known on the asynchronous route
 * only when it is listed (see {@link listedFlatMapViewAsync}). */
function isFiniteFlatMapWithAsyncOnly(xs: Expression): boolean {
  return (
    isFunction(xs, 'FlatMap') &&
    xs.isValid &&
    xs.isFiniteCollection === true &&
    isWalkableFiniteCollection(xs.op1) &&
    appliesAsyncOnlyOperator(xs)
  );
}

/**
 * Rebuild the application `x` over the operands `ops`, keeping the operator
 * definition that `x` is bound to (`BoxedFunction._withSameBinding()`). The
 * caller gives it, because this module cannot import `boxed-function.ts`.
 */
export type RebuildWithSameBinding = (
  x: Expression,
  ops: ReadonlyArray<Expression>
) => Expression;

/**
 * The operands of an application of `operator`, with each `FlatMap` over a
 * finite source whose finiteness is not known replaced by the list of its
 * elements ({@link listedFlatMapView}), for a second call of a handler that
 * declined on the operands `ops`.
 *
 * Most consumers of a collection need a collection that is known to be
 * finite (`isWalkableFiniteCollection()`), and decline on
 * `FlatMap([1, 2], x ↦ Range(1, x))`, whose finiteness is known only after
 * the callback is applied. They also decline on a view over such a
 * `FlatMap` (`Reverse`, `Union`, `Drop`, ...): the finiteness of the view is
 * the one of its source. With the operands listed, `Mean`, `Sort` or
 * `ListFrom(Reverse(...))` give their value on the listed elements:
 * `ListFrom(Reverse(FlatMap([1, 2], x ↦ Range(1, x))))` is `[2, 1, 1]`, the
 * value of `ListFrom(Reverse([1, 1, 2]))`.
 *
 * A `FlatMap` is looked for in an operand, and in the collection operands of
 * a view over it, at any depth. The search does not enter:
 * - a callback, or another operand that is not a collection;
 * - an element of a literal `List`, `Set` or `Tuple`: an element is data;
 * - a view that is finite and can be walked (`isWalkableFiniteCollection()`),
 *   such as `Take(FlatMap(...), 2)`: its source is not the cause of the
 *   decline, and the view reads only the elements that it needs.
 *
 * A `FlatMap` that the handler listed in its first call is not walked again:
 * the listings of one handler call are kept ({@link pushListingMemo}), and
 * read here. The rebuilt views keep their bindings (`rebuild`). The answer
 * is:
 * - the new operands, when at least one `FlatMap` was listed;
 * - an error value, when the evaluation of one `FlatMap` is an error that
 *   does not prove it infinite (see {@link listedFlatMapView}). The trace of
 *   the error has the frame of `operator` and of the position of the
 *   operand;
 * - `undefined` otherwise: no such `FlatMap`, or none can be listed. A
 *   `FlatMap` with an inner result that is provably infinite
 *   (`x ↦ Range(1, ∞)`), with more than `engine.maxCollectionSize`
 *   elements, or whose walk applies an operator that has only an
 *   `evaluateAsync` handler, is not listed, and the walk that tells this
 *   stops: it does not run without end. The handler then keeps its decline.
 */
export function operandsWithListedFlatMaps(
  operator: string,
  ops: ReadonlyArray<Expression>,
  rebuild: RebuildWithSameBinding
): ReadonlyArray<Expression> | Expression | undefined {
  if (!ops.some(holdsFlatMapView)) return undefined;
  let changed = false;
  const result: Expression[] = [];
  for (const [i, op] of ops.entries()) {
    const listed = withListedFlatMaps(op, { operator, index: i + 1 }, rebuild);
    if (listed !== op) {
      if (isFunction(listed, 'Error')) return listed;
      changed = true;
    }
    result.push(listed);
  }
  return changed ? result : undefined;
}

/**
 * The asynchronous form of {@link operandsWithListedFlatMaps}, for a handler
 * that declined under `evaluateAsync()`. Each `FlatMap` is listed by
 * {@link listedFlatMapViewAsync}, with the options of that evaluation
 * (`signal`, `_effects`, `_contextStack`, `_precisionWindow`). `memo` holds
 * the listings of the first call of the handler ({@link popListingMemo}),
 * and gets the new ones.
 */
export async function operandsWithListedFlatMapsAsync(
  operator: string,
  ops: ReadonlyArray<Expression>,
  options: Partial<EvaluateOptions>,
  memo: ListingMemo,
  rebuild: RebuildWithSameBinding
): Promise<ReadonlyArray<Expression> | Expression | undefined> {
  if (!ops.some(holdsFlatMapView)) return undefined;
  let changed = false;
  const result: Expression[] = [];
  for (const [i, op] of ops.entries()) {
    const listed = await withListedFlatMapsAsync(
      op,
      { operator, index: i + 1 },
      options,
      memo,
      rebuild
    );
    if (listed !== op) {
      if (isFunction(listed, 'Error')) return listed;
      changed = true;
    }
    result.push(listed);
  }
  return changed ? result : undefined;
}

/** The operators of the literal collections, whose operands are elements:
 * the search of {@link operandsWithListedFlatMaps} does not enter them. */
const LITERAL_COLLECTIONS = new Set(['List', 'Set', 'Tuple']);

/** Whether {@link withListedFlatMaps} enters `x`: `x` is a collection
 * application that is not a literal collection and is not a walkable finite
 * view. */
function searchEnters(x: Expression): boolean {
  return (
    isFunction(x) &&
    !LITERAL_COLLECTIONS.has(x.operator) &&
    x.isCollection &&
    !isWalkableFiniteCollection(x)
  );
}

/** Whether `x` is a `FlatMap`, or a collection application with a `FlatMap`
 * in one of its collection operands at any depth, outside a literal
 * collection. The test does not read the finiteness of any node. It is the
 * cheap test made before the search of {@link operandsWithListedFlatMaps}. */
function holdsFlatMapView(x: Expression): boolean {
  if (!isFunction(x)) return false;
  if (x.operator === 'FlatMap') return true;
  if (LITERAL_COLLECTIONS.has(x.operator)) return false;
  return x.isCollection && x.ops.some(holdsFlatMapView);
}

/**
 * `x` with each `FlatMap` that {@link listedFlatMapView} lists replaced by
 * its list (see {@link operandsWithListedFlatMaps}), or `x` itself when none
 * is listed, or the error of a listing that is an error and does not prove
 * the view infinite. Each node is visited once.
 */
function withListedFlatMaps(
  x: Expression,
  frame: ErrorFrame,
  rebuild: RebuildWithSameBinding
): Expression {
  if (!searchEnters(x) || !isFunction(x)) return x;
  // The operands first: the source of a `FlatMap` can be a view over
  // another `FlatMap`, whose list makes the source finite. The callback of a
  // `FlatMap` is not a collection, and is not entered.
  let changed = false;
  const ops: Expression[] = [];
  for (const op of x.ops) {
    const listed = withListedFlatMaps(op, frame, rebuild);
    if (listed !== op) {
      if (isFunction(listed, 'Error')) return listed;
      changed = true;
    }
    ops.push(listed);
  }
  const y = changed ? rebuild(x, ops) : x;
  if (y.operator !== 'FlatMap') return y;
  const listed = listedFlatMapView(y, frame);
  if (listed === undefined || isInfiniteListing(listed)) return y;
  return listed;
}

/** The asynchronous form of {@link withListedFlatMaps}. */
async function withListedFlatMapsAsync(
  x: Expression,
  frame: ErrorFrame,
  options: Partial<EvaluateOptions>,
  memo: ListingMemo,
  rebuild: RebuildWithSameBinding
): Promise<Expression> {
  if (!searchEnters(x) || !isFunction(x)) return x;
  let changed = false;
  const ops: Expression[] = [];
  for (const op of x.ops) {
    const listed = await withListedFlatMapsAsync(
      op,
      frame,
      options,
      memo,
      rebuild
    );
    if (listed !== op) {
      if (isFunction(listed, 'Error')) return listed;
      changed = true;
    }
    ops.push(listed);
  }
  const y = changed ? rebuild(x, ops) : x;
  if (y.operator !== 'FlatMap') return y;
  const listed = await listedFlatMapViewAsync(y, options, frame, memo);
  if (listed === undefined || isInfiniteListing(listed)) return y;
  return listed;
}

/**
 * The emptiness of the finite collection `xs`, decided by a walk, for an
 * `IsEmpty` read when the `isEmpty` facet gives no answer (see
 * `walkCanAnswerCount()`). The walk stops at the first element: the
 * collection is then not empty. A walk that ends with no element decides that
 * the collection is empty, because a collection that claims to be enumerable
 * yields all its elements, also when the count of its source is not known
 * (the contract of the views is stated at `BufferedSteps.decidesEmptiness()`,
 * `boxed-expression/boxed-function.ts`).
 *
 * The answer is `undefined` when the walk met an inner collection that it
 * could not walk (`incomplete-walks.ts`), also when it found an element: the
 * iterator of `FlatMap` gives a symbol of a collection type with no value as
 * one element, and that symbol can hold an empty collection.
 */
export function finiteUncountedIsEmpty(xs: Expression): boolean | undefined {
  // A `FlatMap` over a finite source with no known finiteness is walked too:
  // the walk stops at the first element, so an infinite inner result
  // (`x ↦ Range(1, ∞)`) is not listed, and the view is not empty. The walk
  // is synchronous, so a view whose walk applies an operator with only an
  // `evaluateAsync` handler is not walked, as in `listedFlatMapView()`. A
  // function symbol that the callback gives as data (`x ↦ [x, slowF]`) is
  // not applied, and the view is walked. The callback of a `Map` in the
  // callback result does not change the emptiness of the view either
  // (`emptinessAppliesAsyncOnlyOperator()`): `x ↦ Map(slowF, Range(1, x))`
  // is walked.
  if (
    !walkCanAnswerCount(xs) &&
    (!isFlatMapOverFiniteSource(xs) || emptinessAppliesAsyncOnlyOperator(xs))
  )
    return undefined;
  const before = incompleteWalkCount();
  let empty = true;
  try {
    for (const _ of xs.each()) {
      empty = false;
      break;
    }
  } catch (e) {
    if (
      e instanceof CancellationError &&
      e.cause === 'iteration-limit-exceeded'
    )
      return undefined;
    throw e;
  }
  return incompleteWalkCount() === before ? empty : undefined;
}

/**
 * True when `expr` is a view that reads its source by a position computed
 * from the count of the source (`ViewFacts.reads` is `'from-count'`), and its
 * source is a finite indexed collection whose walk can list it, and that:
 * - has no count (see `walkCanAnswerCount()`);
 * - or has a count that a walk reads and is not transitively pure
 *   ({@link impureCountIsReadByWalk}, a `Filter`);
 * - or is a `Scan`, or another source that must be read by one walk
 *   ({@link isReadByOneWalk}), under a view that reads it in another order
 *   (`ViewFacts.outOfOrder`, `Reverse`). The other views compute their
 *   positions from the count of the `Scan` and walk it in order.
 *
 * Such a view reads its elements from the list of the source
 * ({@link viewOverListedSource}). The test does not walk the source.
 *
 * A source whose count a walk reads is listed when it is not transitively
 * pure because each read of its count and of an element by position walks
 * it again, and the element memo does not keep a walk whose callback
 * changes a variable: `reverse(filter(1..3, keep))` called `keep` 54 times
 * when `keep` counted its calls. The memo keeps the walk of a pure source,
 * and such a view stays over its source.
 */
export function viewCanListSource(expr: Expression): boolean {
  if (!isFunction(expr) || expr.nops === 0) return false;
  if (viewFacts(expr)?.reads !== 'from-count') return false;
  // A user function of the same name is not such a view.
  if (!isLibraryOperator(expr, expr.operator)) return false;
  const source = expr.op1;
  if (
    impureCountIsReadByWalk(source) ||
    (viewFacts(expr)?.outOfOrder && isReadByOneWalk(source))
  )
    return canListByOneWalk(source) && source.isIndexedCollection === true;
  if (source.count !== undefined) return false;
  if (!walkCanAnswerCount(source)) return false;
  return source.isIndexedCollection === true;
}

/**
 * For the materialization of a view that reads its source by a position
 * computed from the count of the source (`ViewFacts.reads`:
 * `Reverse`, `Most`, `RotateLeft`, `RotateRight`, `Insert`, `DeleteAt`,
 * `ReplaceAt`, `Cycle`), over a finite indexed source with no count: the same view
 * over the LIST of the elements of the source, listed once by
 * `listFiniteUncountedCollection()`. So
 * `Reverse(FlatMap([1, 2, 3], x ↦ [x, x]))` materializes as
 * `Reverse([1, 1, 2, 2, 3, 3])`, which is `[3, 3, 2, 2, 1, 1]`. The other
 * sources of {@link viewCanListSource} are listed the same way.
 *
 * The answer is `undefined` when `expr` is not such a view, or when its source
 * can be read by position (the view then reads its source itself). It
 * is `null` when the source cannot be listed (see
 * `listFiniteUncountedCollection()`): the view must then stay in its lazy
 * form.
 */
export function viewOverListedSource(
  expr: Expression
): Expression | null | undefined {
  if (!viewCanListSource(expr) || !isFunction(expr)) return undefined;
  const listed = isReadByOneWalk(expr.op1)
    ? listedByOneWalk(
        expr.op1,
        Infinity,
        // The view over a source with an effect that is not listed would walk
        // it again.
        impureCountIsReadByWalk(expr.op1)
          ? effectWalkLimit(expr.engine)
          : undefined
      )
    : listFiniteUncountedCollection(expr.op1);
  if (listed === undefined) return null;
  const ce = expr.engine;
  // The library operators, also where a user function shadows the name of the
  // view or of `List`: `ce._fn()` binds the name in the current scope.
  return libraryFn(ce, expr.operator, [
    libraryFn(ce, 'List', listed),
    ...expr.ops.slice(1),
  ]);
}

/**
 * For the walk of a library view that reads its source by position
 * (`ViewFacts.reads`), when the source (`op1`) is an
 * eager producer that draws when it is evaluated (`RandomShuffle(xs)`): the
 * same view over the VALUE of the source, evaluated once for this walk. So
 * `Take(RandomShuffle([1, 2, 3, 4, 5]), 2)` walks two elements of one
 * shuffle.
 *
 * Such a source has no `at` handler, and its `at()` refuses to read a
 * cached evaluation (`BoxedFunction._materializedAt`), because reads in
 * different generations would mix the elements of different draws. A view
 * that reads its source by position (`Take`, `Reverse`, `Most`, …) then read
 * no element, and a consumer of the walk (the zip of `Take(…, 2) + 10`) read
 * an empty collection. One evaluation for each walk gives one draw for each
 * walk, as the walk of the source itself does (`BoxedFunction.each()`).
 *
 * The source can be at the end of a chain of such views, through the `op1`
 * of each one: `Take(Reverse(RandomShuffle(xs)), 2)` reads `Reverse` by
 * position, which reads `RandomShuffle` by position. The chain is rebuilt
 * over the value of the source.
 *
 * The answer is `undefined` when `expr` is not such a view, or when the
 * evaluation of the source does not give a collection with an `at` handler:
 * the walk then reads the source as before. Each rebuilt view keeps the
 * definition that its node is bound to (`rebuild`), so a qualified library
 * call (`std::Take`) is not rebuilt as a user function of the same name.
 */
export function viewOverDrawnSource(
  expr: Expression,
  rebuild: RebuildWithSameBinding
): Expression | undefined {
  if (!isFunction(expr) || expr.nops === 0) return undefined;
  if (viewFacts(expr)?.reads === undefined) return undefined;
  if (!isLibraryOperator(expr, expr.operator)) return undefined;
  const value =
    valueOfDrawingSource(expr.op1) ?? viewOverDrawnSource(expr.op1, rebuild);
  if (value === undefined) return undefined;
  return rebuild(expr, [value, ...expr.ops.slice(1)]);
}

/**
 * Whether {@link viewOverDrawnSource} can give a view for `expr`, decided
 * without evaluating the source: `expr` is a chain of views that read their
 * source by position, over an eager producer that may draw. `false` means
 * that it gives none. `true` is also the answer when the evaluation of the
 * source would show that it gives none.
 */
export function mayReadDrawnSource(expr: Expression): boolean {
  if (!isFunction(expr) || expr.nops === 0) return false;
  if (viewFacts(expr)?.reads === undefined) return false;
  if (!isLibraryOperator(expr, expr.operator)) return false;
  return mayBeDrawingSource(expr.op1) || mayReadDrawnSource(expr.op1);
}

/** The tests of {@link valueOfDrawingSource} that come before the
 * evaluation of `source`. */
function mayBeDrawingSource(source: Expression): boolean {
  if (!isFunction(source) || !source.isValid) return false;
  const def = source.operatorDefinition;
  if (def === undefined || def.collection !== undefined) return false;
  if (!typeCouldBeUnkeyedCollection(source.type.type)) return false;
  return !isDrawFreeBroadcast(source);
}

/**
 * The value of `source` when it is an eager producer that draws when it is
 * evaluated (see {@link viewOverDrawnSource}), and the value is a collection
 * that can be read by position; `undefined` otherwise.
 */
function valueOfDrawingSource(source: Expression): Expression | undefined {
  if (!mayBeDrawingSource(source)) return undefined;
  const value = source.evaluate();
  if (
    value === source ||
    !isFunction(value) ||
    value.operatorDefinition?.collection?.at === undefined
  )
    return undefined;
  return value;
}

/**
 * True when `xs`'s elements can actually be ENUMERATED — so that a walk of it
 * that yields nothing means the collection is EMPTY, rather than that there
 * was nothing to walk.
 *
 * `each()` answers with an empty sequence for a source it cannot see into: a
 * symbol with no value (`ce.declare('xs', 'list<integer>')` and no assignment,
 * or an undeclared symbol), and an application of an unknown operator
 * (`f(x)`). Neither has collection handlers, and neither is distinguishable
 * from an empty collection by the walk alone. Concluding from that walk is how
 * `Filter(xs, p)` used to answer `[]`, `Any(xs, p)` `False`, `All(xs, p)`
 * `True`, `Find(xs, p)` `Nothing` and `IndexWhere(xs, p)` `0` for such a
 * source — answers a later `xs := [1, 5]` contradicts, and which the rest of
 * the library (`Length`, `Total`, `Sort`, `Map`, `CountIf`, …) has always
 * declined to give by staying inert.
 *
 * An EAGER collection operator (`Characters(s)`, `Divisors(n)`, `Eigenvalues`,
 * … — 73 of them, against 47 with collection handlers) has no collection
 * handlers either until it is evaluated, and is the one case
 * `isEnumerableCollection` reports `undefined` for. The evaluated form is
 * consulted for exactly that case — off the hot path, since a source that is
 * already a collection answers on the first test.
 *
 * **On the discarded evaluation** (measured 2026-08-09, don't re-litigate):
 * the fallback fires only for a source that is not already a collection, and
 * only at the LEAF of a chain — an inner `Filter`/`Map`/`Take` answers `true`
 * on the first test. Measured at nesting depth 6 over `Characters(400)`: 12
 * calls, 2 fallbacks; it does not compound with depth. The evaluated form is
 * also what the subsequent walk materializes, and the lazy-collection evaluate
 * memo keeps that second pass cheap. One case compounds: a chain of views over
 * an eager source that stays unevaluated (`Reverse(Reverse(Sort([3, x, 1])))`)
 * is evaluated again at each level, because each level decides its source by
 * an evaluation. The number of evaluations of the source grows with the
 * square of the depth (measured 2026-11-29 with an eager operator that
 * declines: 12 calls at depth 2, 49 at depth 4, 207 at depth 8, about 7 ms).
 * This path declines, and a source that evaluates to elements answers at the
 * first level.
 *
 * **Why the dedicated facet, and not the emptiness ones.**
 * `isEmptyCollection`/`count` are HONEST about a valueless leaf (both
 * `undefined`), and so is a wrapper over one (`Take(xs, 2)`, `Reverse(xs)`),
 * where `isCollection` answers `true`. But reading them from here is
 * **exponential**: `Filter.isEmpty` would call this, which reads the source's
 * `isEmptyCollection`, which is the inner `Filter.isEmpty`, which calls this
 * again — measured at exactly 2^(d+1) − 2 calls (6/14/30/62/126/254 at depths
 * 2–7), the double-read shape-query class. `isEnumerableCollection` is the
 * O(1) propagating facet that answers instead: a wrapper reads only its
 * source's enumerability (never its own emptiness), so a depth-d chain costs
 * d calls.
 *
 * **On evaluating an IMPURE source.** The fallback evaluates `xs` and throws
 * the result away, so an eager IMPURE producer (`RandomShuffle`) runs one
 * extra time. That is a pre-existing property of these paths rather than
 * something this predicate introduced: counting handler invocations for a
 * 5-element source, `Map(f, RandomShuffle(xs))` — which never reaches this
 * function — evaluates the shuffle **8** times, `Filter(RandomShuffle(xs), p)`
 * 5 (of which this contributes 1), `Any(…)` 2. The results stay correct (a
 * filtered shuffle is still a filtered shuffle); what is not reproducible is
 * the number of draws consumed. Tracked in `ROADMAP.md` as its own defect —
 * fixing it here alone would not make the path reproducible.
 *
 * **Asymmetry with {@link isBroadcastableCollection}** — deliberate. That
 * predicate has no such fallback because it answers a different question at a
 * different place: it is consulted on operands that have ALREADY been
 * evaluated (the broadcast gates run post-evaluation), and it fails CLOSED —
 * a `false` means "do not broadcast", which leaves the expression symbolic.
 * This one is consulted inside LAZY collection handlers, where the source may
 * still be raw, and a wrong answer produces a definite wrong VALUE. Accuracy
 * is worth an evaluation here and is not needed there.
 */
export function isEnumerableSource(xs: Expression): boolean {
  // The facet answers structurally for everything that can be decided without
  // evaluating: a leaf collection (`true`), a symbolic-bounds `Range` or a
  // valueless symbol (`false`), and a wrapper over either (propagated).
  const enumerable = xs.isEnumerableCollection;
  if (enumerable !== undefined) return enumerable;

  // Undecidable structurally: an EAGER collection operator has no collection
  // handlers until it is evaluated, and its declared result type is the same
  // whether or not the elements are reachable — `Characters("abc")` and
  // `Characters(s)` for a valueless `s` are both `list<string>` with no
  // handlers.
  //
  // This evaluation does NOT enable the subsequent walk: `each()` materializes
  // such a source by itself, so dropping this branch still gives
  // `Filter(Characters("aab"), p)` the right answer. What it buys is
  // ATTRIBUTION — `each()` yields nothing for `Characters(s)` and three
  // elements for `Characters("abc")`, and never says which case it was in.
  // Without it, `Filter(Characters(s), p)` answers `[]` and
  // `Any(Divisors(n), p)` `False` (probed 2026-08-10), the very bug class this
  // predicate exists to prevent.
  //
  // It is the only branch that pays for an evaluation — see the note above on
  // its measured cost, and on the impure source it duplicates a draw for
  // (`each()` is about to evaluate the same expression again; computing the
  // evaluated form once and threading it through is the ROADMAP follow-up).
  const value = xs.evaluate();
  if (value.isCollection !== true) return false;
  if (!isFunction(value)) return true;
  const enumerableValue = value.isEnumerableCollection;
  if (enumerableValue !== undefined) return enumerableValue;

  // The value is a lazy view whose enumerability is still `undefined`: the
  // view propagates that state from a source that is an eager operator. The
  // source can be one that does not evaluate to a collection: `Sort([3, x,
  // 1])` cannot order `x` and stays unevaluated, so `Reverse(Sort([3, x, 1]))`
  // walks no element, and `Any` over it gave `False`. A view can also hold
  // its source unevaluated (`Map` does), so each such operand is decided the
  // same way, by its own evaluation, and not by its form.
  return value.ops.every(
    (op) => op.isEnumerableCollection !== undefined || isEnumerableSource(op)
  );
}

/**
 * Resolve an eager producer's operand for a `canEnumerate` handler, WITHOUT
 * evaluating — the tri-state at the heart of the adoption recipe
 * (`docs/COLLECTIONS-MODEL.md`):
 *
 * - an `Expression`: the operand's cheaply-readable ground form — a literal,
 *   or a symbol's assigned value (a symbol dereference is a scope lookup,
 *   not an evaluation).
 * - `null`: definitively unavailable NOW — a missing operand, or a valueless
 *   (or undeclared) symbol: evaluation would receive the bare symbol and
 *   decline. This is the state that maps to `canEnumerate: false`.
 * - `undefined`: undecidable without evaluating — an unevaluated compound
 *   (`Divisors(n + 1)`, `f(x)`) or a symbol whose assigned value is one.
 *   Evaluation may still produce a value, so a `canEnumerate` handler MUST
 *   answer `undefined` here, never `false`.
 *
 * The asymmetry with the evaluate handler's own guard is deliberate: that
 * guard sees the EVALUATED operand, where a still-compound value is a
 * definitive decline; this helper sees the CANONICAL operand, where it is
 * merely not-yet-known.
 */
export function groundEnumerationOperand(
  op: Expression | undefined
): Expression | null | undefined {
  if (op === undefined) return null;
  if (isSymbol(op)) {
    if (op.symbol === 'Nothing') return op; // an explicit "absent" operand
    const value = op.value;
    if (value === undefined) return null;
    return isFunction(value) ? undefined : value;
  }
  if (isFunction(op)) return undefined;
  return op; // a literal: number, string, tensor, dictionary
}

/**
 * The standard `canEnumerate` body for an eager producer with ONE
 * value-shaped operand: resolve the operand ({@link
 * groundEnumerationOperand}), then apply the operator's own acceptance test
 * — the same predicate that guards its `evaluate` handler — to the ground
 * form. Keeps the two handlers on a single source of truth (the
 * `hasSymbolicRangeBounds` pattern).
 */
export function canEnumerateOperand(
  op: Expression | undefined,
  isAcceptable: (ground: Expression) => boolean | undefined
): boolean | undefined {
  const ground = groundEnumerationOperand(op);
  if (ground === undefined) return undefined;
  if (ground === null) return false;
  return isAcceptable(ground);
}

/**
 * Conservative `canEnumerate` for an eager operator that CONSUMES a finite
 * collection source at `op1` (`Sort`, `Ordering`, `Unique`, `Tally`):
 * provable declines only. Their evaluate handlers require a finite, walkable
 * source — so a source that is definitively unwalkable or infinite decides
 * `false` — but success ALSO depends on work that is not cheaply decidable
 * (`sortedIndices`, the element walk), so per the `canEnumerate` contract
 * this never answers `true`; the `undefined` tier resolves by evaluating,
 * exactly as before adoption.
 */
export function canEnumerateFiniteSource(
  expr: Expression
): boolean | undefined {
  if (!isFunction(expr)) return undefined;
  const xs = expr.op1;
  if (xs === undefined) return undefined;
  if (xs.isEnumerableCollection === false) return false;
  if (xs.isFiniteCollection === false) return false;
  return undefined;
}

/**
 * The `elementCount` handler of a LENGTH-PRESERVING eager operator over a
 * finite source at `op1` (`Sort`, `Ordering`, `RandomShuffle`): its result has
 * exactly as many elements as its source.
 *
 * Gated on the source being a definitively FINITE collection, mirroring the
 * finiteness part of those operators' evaluate guards: on an infinite or
 * unknown-finiteness source they decline (or error), so there is no result to
 * count and the honest answer is `undefined` — not the source's `Infinity`
 * (Tycho item-169 ruling: a count nobody can walk is worse than no count).
 *
 * The evaluate guards also require that the elements can be walked
 * ({@link isWalkableFiniteCollection}), but this handler does not. A count
 * does not depend on the elements, so the count of a source whose elements
 * cannot be computed (`Linspace(a, 1, 3)` with a symbolic `a`) is still
 * correct.
 *
 * Evaluation-free and draw-free: `RandomShuffle` uses it without touching the
 * random stream.
 */
export function elementCountOfFiniteSource(
  expr: Expression
): number | undefined {
  if (!isFunction(expr)) return undefined;
  const xs = expr.op1;
  if (xs === undefined) return undefined;
  if (xs.isFiniteCollection !== true) return undefined;
  return smallCount(xs);
}

/**
 * The `isEnumerable` handler of a collection operator that wraps ONE source
 * collection at `op1` (`Take`, `Filter`, `Reverse`, `Map`, …): it can produce
 * elements exactly when its source can.
 *
 * This is the propagation step that keeps enumerability O(depth): it reads the
 * source's `isEnumerableCollection` only — never its own `count`/`isEmpty`,
 * which would re-enter this operator's emptiness handler (see
 * {@link isEnumerableSource}).
 */
export function enumerableFromSource(expr: Expression): boolean | undefined {
  if (!isFunction(expr)) return undefined;
  return expr.op1.isEnumerableCollection;
}

/**
 * The `isEnumerable` handler of a collection operator that draws from SEVERAL
 * sources (`Zip`, `Join`, `Union`, …): every collection-typed operand must be
 * enumerable. Three-valued — one `false` decides, an `undefined` with no
 * `false` leaves the verdict unknown. An operand for which `oneElement` is
 * true contributes one element, always available.
 */
export function enumerableFromAllSources(
  expr: Expression,
  oneElement?: (op: Expression) => boolean
): boolean | undefined {
  if (!isFunction(expr)) return undefined;
  let unknown = false;
  for (const op of expr.ops) {
    // Skip non-collection operands (a `Join` may mix scalars in): they
    // contribute themselves as a single element, always available.
    if (!op.isCollection && !typeCouldBeCollection(op.type.type)) continue;
    if (oneElement?.(op) === true) continue;
    const e = op.isEnumerableCollection;
    if (e === false) return false;
    if (e === undefined) unknown = true;
  }
  return unknown ? undefined : true;
}

/**
 * A broadcast-eligible indexed-collection operand: an indexed collection that
 * is not text (a tuple is not a collection). Unlike
 * `isFiniteIndexedCollection`, this covers finite, unknown-length AND infinite
 * indexed collections — the element-wise operators (`Add`/`Multiply`, `Sin`, a
 * lambda with a `broadcastable<T>` parameter) broadcast over all of them; the
 * known-finite vs.
 * unknown/infinite split (below) decides eager materialization vs. the lazy
 * `Map` form.
 *
 * Purely structural, with no evaluated-form fallback, where
 * {@link isEnumerableSource} has one — see the note there. In short: every
 * caller of this consults it on an already-evaluated operand, and a `false`
 * answer only declines to broadcast (the expression stays symbolic), so an
 * un-evaluated eager collection operand costs nothing here.
 */
export function isBroadcastableCollection(x: Expression): boolean {
  return x.isIndexedCollection === true && !isTextAtom(x);
}

/**
 * True when `expr` is TEXT — a `string` value, or an expression whose static
 * type is `string`.
 *
 * A string is an indexed collection of its grapheme clusters, so `string` now
 * matches `indexed_collection` and a `string`-typed SYMBOL reports
 * `isIndexedCollection === true`. But a string stays ATOMIC under broadcast
 * and threading: `f(s) = s < "m"` applied to `"a"` must compare the whole
 * string, not map over one character (`docs/STRING_ROADMAP.md`, design
 * constraint 5).
 *
 * Matches on the static TYPE as well as the value kind, and — again mirroring
 * {@link isTuple} — follows a symbol's runtime value binding. Both extra hops
 * are load-bearing. A `string`-typed symbol or an application returning
 * `string` is not a `BoxedString` node, so the value-level `isString` guard
 * alone lets it through. And a lambda parameter left `unknown` by inference
 * (`w(c) = c == " "`) is not `string`-TYPED either, yet it HOLDS a string at
 * call time — without the value hop, `w(" ")` broadcast the body over the one
 * grapheme cluster of `" "` and answered `["True"]` instead of `True`.
 */
export function isTextAtom(expr: Expression): boolean {
  if (isString(expr)) return true;
  if (expr.type.matches('string')) return true;
  if (isSymbol(expr)) {
    const v = expr.value;
    if (v !== undefined && !isSymbol(v)) return isString(v);
  }
  return false;
}

/**
 * A broadcast participant of KNOWN-FINITE length: the operands an eager,
 * element-wise broadcast zips over.
 *
 * This is `isFiniteIndexedCollection` narrowed by the same atomicity
 * exclusion {@link isBroadcastableCollection} applies — strings are atomic
 * under broadcast (an element-wise operator applied to a string must
 * receive the WHOLE string, never one grapheme cluster at a time;
 * `docs/STRING_ROADMAP.md`
 * design constraint 5). It exists so that rule lives in ONE place instead of
 * being re-spelled at every eager broadcast site.
 */
export function isFiniteBroadcastParticipant(x: Expression): boolean {
  return isFiniteIndexedCollection(x) && !isTextAtom(x);
}

/**
 * A materialized TUPLE: a tuple literal, or a symbol whose value is one.
 *
 * The companion of {@link isFiniteBroadcastParticipant}, which excludes
 * tuples because a tuple is ONE value (a point or a vector), spliced whole
 * into every cell. Only the point arithmetic combines the components of
 * tuples (`(1, 2) · 3`); every other function refuses a tuple at a
 * parameter that does not admit one (`evaluatedTupleRefusal`,
 * `boxed-function.ts`; `docs/plans/2026-12-10-tuple-is-a-point.md`).
 */
export function isTupleBroadcastParticipant(x: Expression): boolean {
  // The collection test first: an application that is not a collection
  // (`Equal(d(m), n)` in `And(m != n, d(m) == n)`, whose operands a lazy
  // operator sees unevaluated) answers it without its type, which `isTuple`
  // reads. The type of an application in a function body is derived again
  // at each call of the function.
  return tupleComponents(x) !== undefined;
}

/**
 * A broadcast-eligible operand whose length is NOT a known-finite number: an
 * infinite collection (`Cycle`, whose `count` is `Infinity`), or one whose
 * count is statically unknown (`Filter`, or a symbolic-length `Range` whose
 * `isFiniteCollection` is `undefined`). These cannot be eagerly zipped or
 * materialized — the eager `zip`/`at` loops would truncate to a single element
 * (`zip` treats an undefined count as `1`) — so a broadcast over them must
 * produce the lazy `Map` form. Note that `Filter` reports `isFiniteCollection
 * === true` yet `count === undefined`, so the `count === undefined` clause is
 * load-bearing, not redundant. A finite collection whose elements cannot be
 * walked (`Linspace(a, 1, 3)` with a symbolic `a`, see
 * {@link isWalkableFiniteCollection}) is in this class too: it has a count,
 * but the eager loops would read it as empty.
 */
export function isUnknownLengthBroadcast(x: Expression): boolean {
  return (
    isBroadcastableCollection(x) &&
    (!isWalkableFiniteCollection(x) || x.count === undefined)
  );
}

/**
 * Length agreement across the operands that supply the CELLS of an element-wise
 * broadcast.
 *
 * RULING (user-ratified 2026-07-24): a length mismatch is an ERROR, never a
 * truncation. Zipping to the shortest operand silently dropped the tail of the
 * longer one (`Less([1,2,3],[2,2])` → `[True, False]`), which is the same data
 * loss whether it happens in the eager zip, in `broadcastOverIndexedCollections`,
 * or lazily inside the variadic `Map`. All three use this comparison of
 * counts, so a shape cannot answer differently depending on which path it
 * takes — the bug the first implementation shipped, where `Add(Filter(…), L)`
 * truncated while `Less` on the same shape errored. This check treats a tuple
 * as a lift: beside a list, a tuple is repeated whole in each cell
 * ({@link liftsTuples}). A broadcast whose collection operands can all be
 * tuples uses {@link zipLengthMismatch} instead.
 *
 * Participation is `isBroadcastableCollection`, so an INFINITE operand counts
 * too: `count` is `Infinity` there, which mismatches any finite length (the
 * ruling's "an unbounded operand against a finite one errors on the count
 * comparison"). A scalar is a LIFT, not a participant, and never mismatches; an
 * operand whose count is not yet known (`undefined` — a `Filter` before
 * evaluation, a symbolic-length `Range`) is skipped, since there is nothing to
 * compare until it resolves.
 *
 * Returns the error expression, or `undefined` when the lengths agree.
 */
export function broadcastLengthMismatch(
  ce: Expression['engine'],
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  return lengthMismatch(ce, ops, isBroadcastableCollection);
}

/**
 * The length check of a broadcast that gets its cells from {@link zip} and
 * whose collection operands can all be tuples: a user function or a handler
 * operator with `broadcastable<T>` slots.
 * When every collection operand is a tuple, {@link zip} reads each one by
 * position, and two tuples of different lengths are `incompatible-dimensions`.
 * Beside a list, a tuple is repeated whole in each cell ({@link liftsTuples}),
 * and the check is {@link broadcastLengthMismatch}, which skips tuples.
 *
 * A symbol with no value and a tuple type is not compared. {@link zip} does not
 * read it by position, and its count can come from an inferred type, which the
 * next assignment can replace.
 */
export function zipLengthMismatch(
  ce: Expression['engine'],
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  if (liftsTuples(ops)) return broadcastLengthMismatch(ce, ops);
  return lengthMismatch(ce, ops, (x) => isTuple(x) && zipParticipates(x));
}

/**
 * Whether {@link zip} repeats each tuple of `items` whole in each cell: some
 * item that supplies cells is not a tuple (a list, a tensor, a `Range`, a lazy
 * collection). A tuple never pairs its components with the elements of a list,
 * so `(1, 2) · [3, 4]` is `[(3, 6), (4, 8)]`: each cell is the operator
 * applied to the whole tuple and one element, and the operator then treats
 * the tuple as it does beside scalars (a head that does not admit a tuple
 * refuses it in each cell). The length of the tuple is
 * never compared with the length of a list. The lazy `Map` of a broadcast
 * repeats a tuple whole in the same way (`lazyBroadcastMap`).
 */
export function liftsTuples(items: ReadonlyArray<Expression>): boolean {
  return items.some((x) => zipParticipates(x) && !isTuple(x));
}

/**
 * The `incompatible-dimensions` error for the first operand for which
 * `participates` is true and whose count differs from the count of the
 * operands before it, or `undefined` when the counts agree.
 */
function lengthMismatch(
  ce: Expression['engine'],
  ops: ReadonlyArray<Expression>,
  participates: (x: Expression) => boolean
): Expression | undefined {
  // A count can be a `bigint` (a finite count that is not a safe integer).
  // `!==` and the message template give the correct result for a `bigint`,
  // so such an operand takes part in the check like any other.
  let first: number | bigint | undefined;
  for (const op of ops) {
    if (!participates(op)) continue;
    const n = op.count;
    if (n === undefined || n < 0) continue;
    // The count of a prefix whose end only a walk finds is known only when a
    // reader asked for the walk (`countWithPrefixWalk()`), and the facet memo
    // then keeps it. It takes no part in the check, so that the value of
    // `t + [1, 2, 3]` is the same before and after `Length(t)`.
    if (op.isFiniteCollection === undefined) continue;
    if (first === undefined) first = n;
    else if (n !== first)
      return ce.error('incompatible-dimensions', `${first} vs ${n}`);
  }
  return undefined;
}

/**
 * A broadcast-eligible operand whose finiteness is **statically settled** —
 * either provably finite (`isFiniteCollection === true`, including the uncountable
 * `Filter`) or provably infinite (`isFiniteCollection === false`, e.g. `Cycle`).
 * A collection whose `isFiniteCollection` is `undefined` is deliberately
 * EXCLUDED: that is a not-yet-resolved collection expression whose length only
 * becomes known at evaluation — a symbolic-length `Range` before its bound
 * resolves, or a raw operand held unevaluated by a lazy operator (e.g.
 * `Reverse(Characters(s))` held by `Equal`). Broadcasting such an operand now
 * would freeze its unresolved form into the lazy `Map` and rob the operator of
 * the chance to fold it (a whole-collection `Equal`) once its operands
 * evaluate.
 *
 * Used to gate the POST-evaluation broadcast (`_computeValue` step 4b /
 * `_computeValueAsync` step 4b), whose `tail` may still hold raw operands for a
 * lazy operator. The pre-evaluation sites (step 2/2b) instead gate on
 * `isFiniteIndexedCollection` (settled-finite only); the value-path arithmetic
 * (`add`/`mul`) operates on already-evaluated operands and uses the wider
 * `isUnknownLengthBroadcast` so a genuinely symbolic-length `Range` lazifies.
 */
export function isKnownFinitenessBroadcast(x: Expression): boolean {
  return isBroadcastableCollection(x) && x.isFiniteCollection !== undefined;
}

/**
 * Does an element-wise broadcast over `ops` have a NON-participant operand
 * that is collection-SHAPED but carries no collection value yet — a symbol
 * declared `list<number>` and not assigned, or an application such as
 * `PointX(P)` over a valueless `P: list<tuple<number, number>>`?
 *
 * Such an operand fails every participant predicate, because they all read
 * `isIndexedCollection` — the "can I enumerate this NOW" CAPABILITY, which is
 * `false` when there is nothing to walk (see
 * {@link isValuelessCollectionTyped}). The broadcast would therefore splice it
 * whole into every cell, as if it were a scalar, and commit an answer the SAME
 * expression contradicts once the symbol is assigned. With
 * `A = Map(_ ↦ _/n, Range(0, n))` and a valueless `s: list<number>`,
 * `Multiply(A, s)` stored `Map(_ ↦ _·s, A)` and materialized as the outer
 * product `[[0,0,0],[5,10,15],[10,20,30]]` once `s := [10,20,30]`, where a
 * fresh evaluation of the same product zips to `[0,10,30]`.
 *
 * RULING (Tycho item 221): a collection-typed operand that is not yet a
 * collection VALUE must zip, or stay symbolic — never be captured as a
 * per-element scalar. Zipping is impossible without a value, so the broadcast
 * gates consult this predicate and DECLINE, leaving the operator inert until
 * the operand resolves; re-evaluating the inert form then zips.
 *
 * Tuples and strings are exempt: they are atomic under broadcast in the first
 * place (the two exclusions {@link isBroadcastableCollection} applies), so
 * splicing them whole is their correct treatment, with a value or without.
 *
 * An operand that reads a symbol with no value whose declared type admits a number
 * and a list (`awaitsPossibleList()`) also holds the operation: with `x: any`,
 * `[x + 5, x + 6]` is the value of `x + [5, 6]` only when `x` is a number. This
 * applies to a tuple too: `x * (5, 6)` is a list of points when `x` is a list.
 *
 * The veto requires an actual participant — with no collection to broadcast
 * over there is no splice to prevent, and an ordinary symbolic product such as
 * `2·s` must keep folding. That test runs first, so a scalar application pays
 * only the participant sweep it was already paying.
 */
export function hasUnresolvedCollectionOperand(
  ops: ReadonlyArray<Expression>,
  isParticipant: (x: Expression, i: number) => boolean
): boolean {
  if (!ops.some((x, i) => isParticipant(x, i))) return false;
  return ops.some(
    (x, i) =>
      !isParticipant(x, i) &&
      (isUnresolvedCollectionOperand(x) || awaitsPossibleList(x))
  );
}

/**
 * True when an element-wise dispatch over `ops` would compute now a value
 * that each evaluation must compute again: an operand is a finite collection
 * that the dispatch walks, and an operand is not transitively pure
 * (`isTransitivelyPure()`: it calls an operator declared `pure: false`, or
 * it is a symbol whose value does). The walk evaluates each cell, so
 * `Repeat(Tick(), 3).add(1)`, with `Tick` an impure operator, held the
 * numbers of one walk, and each later evaluation gave the same numbers. The
 * functions `add()` and `mul()` keep such a sum or product as written: its
 * evaluation walks the collection again at each evaluation.
 *
 * A call of a function whose effects are not known (an undeclared `f(x)`,
 * or a function declared without a body) is not pure, so
 * `[1, 2].add(f(x))` stays as written too. Its value is the same list.
 *
 * The cached `isPure` is tested first, so the walk of
 * `isTransitivelyPure()` runs only when every operand is pure.
 */
export function walksImpureCollection(ops: ReadonlyArray<Expression>): boolean {
  return (
    ops.some((x) => isFiniteBroadcastParticipant(x)) &&
    (ops.some((x) => !x.isPure) || ops.some((x) => !isTransitivelyPure(x)))
  );
}

/**
 * One operand's half of {@link hasUnresolvedCollectionOperand}: collection-
 * shaped — outright, or through a type that merely ADMITS a collection (see
 * {@link mayHoldAnIndexedCollection}) — valueless, and not one of the two
 * atomic-under-broadcast kinds (tuples, including a tuple reached through a
 * bare `tuple` declaration or an alias, and strings). Call this directly at a
 * site where the operand that
 * would be spliced is already singled out — the condition of a restriction, say — and the
 * sweep over a whole operand list has nothing to add.
 *
 * The symbol's VALUE is consulted when its own type does not say
 * "collection" — the same hop {@link isTuple} and {@link isTextAtom} make, and
 * for the same reason: a lambda PARAMETER bound to a valueless `list<number>`
 * symbol is itself typed `number`, because the body's use (`a + b`) narrowed
 * it while there was no value to check against. Reading only the parameter's
 * type made `g([1,2,3], s)` bind `s` as a per-element scalar and answer
 * `[s+1, s+2, s+3]`, the very splice this veto exists to prevent.
 *
 * The hop is a single step, never a walk: a chain of symbols each holding the
 * next is not a shape this needs to see through, and one step cannot spin on a
 * symbol that holds itself.
 */
export function isUnresolvedCollectionOperand(x: Expression): boolean {
  if (isUnresolvedCollectionShape(x)) return true;
  if (!isSymbol(x)) return false;
  const v = x.value;
  if (v === undefined || isSymbol(v, x.symbol)) return false;
  return isUnresolvedCollectionShape(v);
}

/**
 * Whether `x` is a symbol with no value whose type admits a point and is not
 * a point type: `any`, `value`, `expression` or a union with a tuple arm.
 * Such a symbol can hold a number now and a point after an assignment, and
 * the product with a point has a different form for each: `(1, 2)·X` scales
 * the point when `X` is a number and is an error when `X` is a point. An
 * operator that chose one form while `X` has no value keeps that form after
 * the assignment, so it keeps the application as written instead.
 *
 * With `declaredOnly`, a type inferred from the uses of the symbol does not
 * count (`hasInferredNameType()`): a free `x` keeps the scalar reading of
 * `2·(1, 2)·x`, which gives `(2x, 4x)`. Only a symbol counts: the value of
 * a call does not change after the evaluation.
 */
export function mayHoldAPointLater(
  x: Expression,
  declaredOnly: boolean
): boolean {
  if (!isSymbol(x) || x.value !== undefined || isTuple(x)) return false;
  if (declaredOnly && hasInferredNameType(x)) return false;
  const t = x.type.type;
  if (isTupleOrTupleUnionShapedType(t)) return false;
  return isSubtype('tuple', t) || typeCouldBeNumericTuple(t);
}

/** Whether `x`, or an operand that it maps over, is an element-wise application to
 * a list and to another operand that can be a list once it has a value:
 * `x * [5, 6]` with `x: any`, and `Round(x * [5, 6])`. It is not when no other
 * operand can be a list: `[1, 2] * length(p)`, or `2p` with a list at `p`. */
function pairsListWithPossibleList(x: Expression): boolean {
  if (!isFunction(x) || !isListValued(x)) return false;
  const mapped = x.ops.filter((_, i) => mapsElementsOf(x, i));
  const others = mapped.filter((op) => !isListValued(op));
  return (
    (others.length < mapped.length && others.some(readsPossibleList)) ||
    mapped.some(pairsListWithPossibleList)
  );
}

/**
 * The shape half of {@link isUnresolvedCollectionOperand}, applied to ONE
 * expression with no symbol-value hop: collection-shaped, carrying no
 * collection value, and not one of the two kinds that are atomic under
 * broadcast.
 *
 * The tuple exclusion is asked of the RESOLVED static type as well as of
 * `isTuple`: `isTuple` sees the bare `tuple` primitive and a transparent
 * alias for a tuple (`type pt = tuple<number, number>`), but it does not
 * unfold a NOMINAL reference to a tuple type, which `resolveTypeReference`
 * does. Without the second test, a symbol declared with such a nominal type
 * — which is a collection, so it satisfies `isValuelessCollectionTyped` —
 * would be vetoed, and `[1, 2, 3] · r` would stop scaling the list by the
 * tuple component-wise the way it does for a tuple that has a value.
 *
 * An element-wise application to a list has the shape of a list whatever its type
 * is (`isListValued()`): with `x: any`, `x * [5, 6]` stays as written until `x` has
 * a value, and `x * [5, 6] + [1, 1]` must wait too, not add the whole product to
 * each 1 (`pairsListWithPossibleList()`).
 */
function isUnresolvedCollectionShape(x: Expression): boolean {
  if (isTuple(x) || isTextAtom(x)) return false;
  const t = x.type.type;
  const resolved = resolveTypeReference(t) ?? t;
  // A union whose every arm is a tuple (`tuple<integer> | tuple<integer,
  // missing>`) holds a tuple, so it is atomic too.
  if (isTupleOrTupleUnionShapedType(resolved)) return false;
  if (isValuelessCollectionTyped(x)) return true;
  if (x.isCollection) return false;
  return (
    mayHoldAnIndexedCollection(resolved) ||
    (!hasInferredType(x) && declaredUnionMayHoldACollection(resolved)) ||
    pairsListWithPossibleList(x)
  );
}

/**
 * Whether the type of `x` was inferred from its uses rather than declared: a
 * symbol whose value definition says so, or an application whose operator
 * signature was inferred. `Mean(q)` infers `q` as
 * `collection<any> | distribution | number`, from the parameter of `Mean`,
 * and such a type does not say that `q` will hold a collection.
 */
function hasInferredType(x: Expression): boolean {
  if (isSymbol(x)) return hasInferredNameType(x);
  if (isFunction(x)) return x.operatorDefinition?.inferredSignature === true;
  return false;
}

/**
 * Whether the DECLARED type `t` is a union with an arm that is a collection
 * of any kind other than a tuple or a string: an indexed collection, an
 * abstract `collection<T>`, a set or a dictionary. A tuple and a string are
 * used whole by a broadcast, so they are excluded, as in
 * {@link mayHoldAnIndexedCollection}.
 *
 * {@link mayHoldAnIndexedCollection} counts only the indexed arms, which a
 * broadcast would map over. But an abstract arm can hold a list, and a set
 * or a dictionary arm makes a broadcast an error, so a per-element
 * expansion made while the operand has no value is wrong for these arms too.
 * With `P` declared `number | collection<number>`, `P < [1, 2]` expanded to
 * `[P < 1, P < 2]`; after `P := [5, 6]` that gave lists of lists. With `T`
 * declared `number | set<number>`, `T < [1, 2]` expanded the same way, and
 * after `T := Set(5, 6)` a fresh evaluation is an `incompatible-type` error.
 * Only a declaration counts (see `hasInferredType`): the statistics
 * operators infer such a union for a free symbol that they read, and a later
 * `q + [1, 2]` must still broadcast as it does for any free symbol.
 */
function declaredUnionMayHoldACollection(
  t: Type,
  seen?: AliasDescent
): boolean {
  if (typeof t === 'string' || t.kind !== 'union') return false;
  return t.types.some((branch) => {
    let next = seen;
    if (typeof branch === 'object' && branch.kind === 'reference') {
      next = recordUnfoldOnDescent(declarationOf(branch), seen);
      if (next === undefined) return false;
    }
    const b = resolveTypeReference(branch) ?? branch;
    if (isTupleShapedType(b) || isSubtype(b, 'string')) return false;
    return (
      isSubtype(b, COLLECTION_SHAPE_TYPE) ||
      declaredUnionMayHoldACollection(b, next)
    );
  });
}

/**
 * Does this type ADMIT a value an element-wise broadcast would map over,
 * without saying outright that it is a collection — the `list<number>` inside
 * `number | list<number>`, or the collection half of `broadcastable<number>`?
 *
 * Neither spelling `matches` `collection<any>`, because that match asks
 * whether the type DEFINITELY is a collection and the scalar alternative
 * defeats it — so {@link isValuelessCollectionTyped} misses both. But
 * assigning the collection alternative is exactly the future value that
 * contradicts a per-element splice: `Add([1, 2], u)` for a valueless
 * `u: number | list<number>` stored `[u + 1, u + 2]`, which becomes the outer
 * product `[[11,21],[12,22]]` once `u := [10, 20]`, where evaluating the same
 * sum fresh zips to `[11, 22]`. Holding is right under either resolution: a
 * later `u := 5` re-evaluates the held sum to the lift `[6, 7]`.
 *
 * Alternatives that are atomic under broadcast are not counted — a tuple and a
 * string are spliced whole, which is their correct treatment — mirroring the
 * two exclusions {@link isBroadcastableCollection} applies. Nor is a top-typed
 * (`unknown`/`any`) operand reached from here: a union with a top branch
 * reduces to the top, which is neither a union nor an `indexed_collection`
 * subtype, so the deliberate exclusion of every undeclared symbol documented
 * on {@link isValuelessCollectionTyped} is preserved. A `broadcastable<T>`
 * that arises mid-expression rather than from a declaration is likewise
 * untouched in practice: canonical flattening dissolves it, so
 * `[1,2] + (2 + h(x))` still broadcasts to `[h(x) + 3, h(x) + 4]`.
 */
function mayHoldAnIndexedCollection(t: Type, seen?: AliasDescent): boolean {
  if (typeof t === 'string') return false;
  if (t.kind === 'broadcastable') return true;
  if (t.kind !== 'union') return false;
  return t.types.some((branch) => {
    // A reference — alias OR nominal, since a nominal collection type may
    // hold an indexed collection too — is unfolded under the descent guard:
    // a self-referential declaration (`type alias cyc = cyc | 0`) reaches
    // itself through a bare arm, and that occurrence contributes no members
    // (`recordUnfoldOnDescent`).
    let next = seen;
    if (typeof branch === 'object' && branch.kind === 'reference') {
      next = recordUnfoldOnDescent(declarationOf(branch), seen);
      if (next === undefined) return false;
    }
    const b = resolveTypeReference(branch) ?? branch;
    if (isTupleShapedType(b) || isSubtype(b, 'string')) return false;
    return (
      isSubtype(b, INDEXED_COLLECTION_SHAPE_TYPE) ||
      mayHoldAnIndexedCollection(b, next)
    );
  });
}

/**
 * Whether evaluating `expr` to read its elements by index is **draw-free** —
 * the evaluation itself cannot consume randomness, so a cached evaluation
 * serves `at()` reads that stay coherent with `each()` across generations.
 *
 * True for any pure expression. Also true for a broadcasting operator
 * (`operatorDefinition._mapsEveryOperand`) whose impurity is confined to SCALAR
 * (lifted) operands: the distribute is structural — the random family is
 * inert under `evaluate()` (draws happen at the consumer, `.N()` or compiled
 * code), so `[1, 2] + RandomInteger(1, 10)` evaluates to
 * `[1 + RandomInteger(1, 10), 2 + RandomInteger(1, 10)]` without a draw, and
 * re-evaluation yields the identical structure. An impure collection
 * PARTICIPANT (`RandomShuffle(xs) + 1`) fails the test: its evaluation draws
 * a fresh permutation each time, so per-index reads spanning generations
 * could mix draw sets — the incoherence `_materializedAt`'s purity gate
 * exists to prevent. (A whole `each()` walk is one evaluation and stays
 * coherent within itself, which is why the walk is not gated on this.)
 *
 * Tycho item-169 ruling (2026-08-12): this is the delivery precondition that
 * lets `isEnumerableCollection` answer `true` for a broadcast — `true` is a
 * promise every access route must honor, including `at()`.
 */
export function isDrawFreeBroadcast(expr: Expression): boolean {
  if (expr.isPure) return true;
  if (!isFunction(expr)) return false;
  if (expr.operatorDefinition?._mapsEveryOperand !== true) return false;
  return expr.ops.every(
    (op) => !typeCouldBeCollection(op.type.type) || isDrawFreeBroadcast(op)
  );
}

/** Operators that construct a tuple. All canonicalize to `Tuple`. */
const TUPLE_OPERATORS = new Set(['Tuple', 'Pair', 'Triple', 'Single']);

/**
 * Heads whose application has a tuple-shaped TYPE only when one of its
 * operands has one: the arithmetic and elementary numeric heads.
 *
 * Each of them declares a scalar result. The only way the type derivation
 * of such an application (`type()` in `boxed-function.ts`) produces a tuple
 * is the head's own component-wise handler (`Add`, `Multiply`, `Negate`,
 * `Subtract` and `Divide` combine points in their type handlers; every
 * other head refuses a tuple, `tupleOperandRefused`), and it finds the
 * tuple by reading the operand TYPES — a transparent alias unfolded, a
 * nominal reference left opaque, which is also how `isTupleShapedType`
 * reads them. A list operand lifts the
 * result to a `list`, a possibly-collection operand to a `broadcastable`;
 * neither is tuple-shaped.
 *
 * `isTuple` and `isNumericTuple` use this to answer `false` for such an
 * application WITHOUT deriving its type when no operand can be a tuple: the
 * `Add`/`Multiply` canonicalization asks the question of every operand it
 * builds, and a derivation costs a descriptor per operand, the facts and the
 * interval fold of the handler — a quarter of a `simplify` call was spent
 * deriving the types of intermediate products and sums that only this
 * question ever read.
 *
 * A head is listed here only if its type handler never builds a tuple from
 * non-tuple operands. A head that constructs tuples (`Tuple`, `Pair`) or
 * reads one out of a collection (`At`, `First`) must stay off the list, as
 * must user functions, which may return a tuple from a scalar. The name
 * alone is not the test: a user definition may shadow a built-in name
 * (`ce.declare('Sin', { signature: '(number) -> tuple<number, number>' })`
 * makes `Sin(1)` a tuple), so `isScalarLiftApplication` also requires the
 * node's definition to be the engine's own, by identity with the
 * system-scope binding.
 */
const SCALAR_LIFT_HEADS: ReadonlySet<string> = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Divide',
  'Power',
  'Sqrt',
  'Root',
  'Square',
  'Exp',
  'Ln',
  'Log',
  'Lb',
  'Lg',
  'Abs',
  'Sin',
  'Cos',
  'Tan',
  'Cot',
  'Sec',
  'Csc',
  'Arcsin',
  'Arccos',
  'Arctan',
  'Sinh',
  'Cosh',
  'Tanh',
  'Arsinh',
  'Arcosh',
  'Artanh',
]);

/** True when `name` is one of the `SCALAR_LIFT_HEADS`. A type handler, which
 * reads an operand descriptor and not a boxed node, cannot test the identity
 * of the definition that `isScalarLiftApplication` tests, so a host operator
 * that replaces `Negate` passes this test too. The one caller
 * (`descriptorHoldsIndexReadTuple`, `library/arithmetic.ts`) can only remove
 * a rejection with it, and the evaluation still rejects a real point. */
export function isScalarLiftHead(name: string): boolean {
  return SCALAR_LIFT_HEADS.has(name);
}

/**
 * How many levels of `SCALAR_LIFT_HEADS` applications
 * `operandTypeCannotBeTuple` descends before it reads a type. A derived type
 * is memoized per node, so reading it keeps a shared subtree (`(x+x)+(x+x)`,
 * nested) linear; the structural descent has no memo and would visit a
 * shared node once per path. The budget bounds that at 2⁴ visits.
 */
export const SCALAR_LIFT_DESCENT = 4;

/**
 * Is `expr` an application of a `SCALAR_LIFT_HEADS` head resolved to the
 * engine's OWN definition of it? A definition declared by the user under
 * the same name — in any scope (`ce.loadLibrary()` included, which installs
 * into the global scope), or through the constructor's `libraries` option,
 * which installs into the system scope and is recorded in
 * `_customLibraryOperators` — is a different object from the system-scope
 * binding and answers `false`, so its application is typed by derivation.
 * The same identity test gates the compiler's built-in callbacks
 * (`builtinOperatorDefinition`, `compilation/builtin-callback.ts`).
 */
function isScalarLiftApplication(
  expr: Expression
): expr is Expression & FunctionInterface {
  if (!isFunction(expr)) return false;
  const name = expr.operator;
  if (!SCALAR_LIFT_HEADS.has(name)) return false;
  const engine = expr.engine;
  if (engine._customLibraryOperators.has(name)) return false;
  const binding = engine.contextStack[0]?.lexicalScope.bindings.get(name);
  return (
    binding !== undefined &&
    'operator' in binding &&
    binding.operator === expr.operatorDefinition
  );
}

/**
 * True when the TYPE of `expr` is provably not tuple-shaped, decided without
 * deriving the type of a `SCALAR_LIFT_HEADS` application: a number literal
 * never is, such an application is not when none of its operands is, and
 * any other expression is read off its type (a symbol's type is a definition
 * lookup, an unlisted head's type is the derivation itself).
 */
function operandTypeCannotBeTuple(expr: Expression, depth: number): boolean {
  if (isNumber(expr)) return true;
  if (depth > 0 && isScalarLiftApplication(expr))
    return expr.ops.every((x) => operandTypeCannotBeTuple(x, depth - 1));
  return !isTupleShapedType(expr.type.type);
}

/**
 * A **numeric tuple** is a `Tuple`/`Pair`/`Triple` — type `tuple<number,…>` —
 * whose every element type is a subtype of `number`. These are treated as
 * points/vectors in ℝⁿ, semantically distinct from Lists (see
 * `docs/plans/2026-07-07-tuple-point-semantics.md`).
 *
 * Type-based, so it covers literal tuples AND symbols declared with a numeric
 * tuple type (e.g. `z: tuple<number, number>`).
 */
export function isNumericTuple(expr: Expression): boolean {
  // A number literal is never a tuple, and its `.type` is the literal type,
  // synthesized on first read (`BoxedNumber._literalType`) — a cost the
  // `Add`/`Multiply` canonicalization, which asks this of every operand,
  // need not pay to learn the answer. An arithmetic application over
  // operands that cannot be tuples is not one either, and its type
  // derivation is skipped for the same reason (`SCALAR_LIFT_HEADS`).
  if (isNumber(expr)) return false;
  if (
    isScalarLiftApplication(expr) &&
    operandTypeCannotBeTuple(expr, SCALAR_LIFT_DESCENT)
  )
    return false;
  // See `typeCouldBeNumericCollection` on why a transparent alias is unfolded
  // here and a nominal reference is not.
  const t = resolveTypeAlias(expr.type.type);
  if (typeof t === 'string') return false;
  if (t.kind !== 'tuple') return false;
  return t.elements.every((el) => isSubtype(el.type, 'number'));
}

/** Is `t` — already alias-resolved — a parameterized tuple whose every
 *  component type is a subtype of `number`? */
function isNumericTupleType(t: Type): boolean {
  if (typeof t === 'string') return false;
  if (t.kind !== 'tuple') return false;
  return t.elements.every((el) => isSubtype(el.type, 'number'));
}

/**
 * True when the type of `expr` holds a tuple that index reads only made
 * (`holdsIndexReadTuple()`), or when `expr` is an arithmetic application
 * (`SCALAR_LIFT_HEADS`) over such an operand, to `SCALAR_LIFT_DESCENT`
 * levels. The type of `-L` or `2L` is a new tuple object, which has no mark,
 * but it is a tuple only when `L` is one: `L ↦ L[1] - L` on the list
 * `[3, 4]` is `[0, -1]`.
 */
export function operandHoldsIndexReadTuple(
  expr: Expression,
  depth = SCALAR_LIFT_DESCENT
): boolean {
  if (holdsIndexReadTuple(expr.type.type)) return true;
  if (depth <= 0 || !isScalarLiftApplication(expr)) return false;
  return expr.ops.some((op) => operandHoldsIndexReadTuple(op, depth - 1));
}

/**
 * `isNumericTuple`, read through an absence arm and across a union of tuple
 * spellings: true when every value the operand can take, other than the
 * absent one, is a numeric tuple. `q: missing | tuple<number, number>` (a
 * gated point) and `w: tuple<integer, number> | tuple<number, integer>` are
 * both numeric tuples in every non-absent case, so `q + 2` and `w + 2` are
 * the same `scalar + tuple` mistake `p + 2` is for `p: tuple<number, number>`.
 * Used by the `canonicalAdd` rejection only; `isNumericTuple` itself keeps
 * its exact reading for the callers that build tuple arithmetic from
 * `t.elements`.
 */
export function isNumericTupleCarrier(expr: Expression): boolean {
  // The two early exits of `isNumericTuple`, for the reasons given there: a
  // number literal is never a tuple, and neither is a scalar-lift application
  // over operands that cannot be tuples.
  if (isNumber(expr)) return false;
  if (
    isScalarLiftApplication(expr) &&
    operandTypeCannotBeTuple(expr, SCALAR_LIFT_DESCENT)
  )
    return false;
  // The alias is unfolded BEFORE the absence arm is stripped:
  // `stripMissingFromType` leaves a reference node as it is, so an alias of
  // `missing | tuple<number, number>` would keep its `missing` arm and fail
  // the tuple test below, admitting the very `scalar + tuple` case this
  // predicate exists to reject.
  const t = resolveTypeAlias(
    stripMissingFromType(resolveTypeAlias(expr.type.type))
  );
  // An operand typed `missing` alone has no non-absent value to be a tuple.
  if (t === 'never') return false;
  if (typeof t === 'string') return false;
  if (operandHoldsIndexReadTuple(expr)) return false;
  if (t.kind === 'tuple') return isNumericTupleType(t);
  if (t.kind === 'union')
    return (
      t.types.length > 0 &&
      t.types.every((branch) => isNumericTupleType(resolveTypeAlias(branch)))
    );
  return false;
}

/**
 * True when `expr`'s TYPE is a tuple that **could** be a numeric tuple
 * (point/vector in ℝⁿ) at runtime: every element type could be numeric —
 * including `unknown`/`any` elements (e.g. `(S(x,y,0), S(x,y,1))` with
 * `S: (…) -> unknown`, typed `tuple<unknown, unknown>`) and numeric-collection
 * elements (a Desmos-style point-list component like `(-6, n)` with `n` a
 * list).
 *
 * COULD-semantics, delegating to `typeCouldBeNumericTuple` — the SAME
 * predicate `checkNumericArgs` (`validate.ts`) uses for operand admission,
 * so the two layers cannot diverge: the `Add`/`Multiply` type handlers and
 * the invisible-operator multiply-vs-`Tuple` gate use this so an
 * unknown-component tuple keeps its honest tuple type through arithmetic
 * instead of collapsing to `number` (Tycho item 30). It must NOT be used where
 * a *provable* numeric tuple is required (the `scalar + tuple` rejection guards
 * use the strict `isNumericTuple`: an unknown element is retractable evidence,
 * not proof).
 */
export function couldBeNumericTuple(expr: Expression): boolean {
  return typeCouldBeNumericTuple(expr.type.type);
}

/**
 * A tuple/collection element type that **could** be numeric at runtime:
 * `any`/`unknown`, a subtype or supertype of `number`, or itself a
 * could-be-numeric collection or tuple (a Desmos-style point-list component
 * like `(-6, n)` with `n` a list, or a nested point). A provably non-numeric
 * element (`string`, `list<string>`, …) does not qualify.
 *
 * Fixed-shape (dimensioned) collection elements — `vector<n>`, `matrix` —
 * DO qualify, matching what `checkNumericArgs` has always admitted (a
 * `tuple<matrix, integer>` operand participates in tuple arithmetic and keeps
 * its tuple type; pinned in `points-arithmetic.test.ts`). This deliberately
 * differs from `dimensionlessIndexedElement`, which excludes fixed shapes
 * because *broadcast* (not element-could-be-numeric) semantics leave those to
 * tensor typing.
 */
function couldBeNumericElement(el: Type, seen?: AliasDescent): boolean {
  // An alias element is judged by the body it names, so a union alias is
  // taken arm by arm below: `type alias nz = 0 | list<nz>` has numeric
  // elements because of its `0` arm, which only the unfold reveals. Under
  // the descent guard, a self-referential occurrence that has spent its
  // allowance contributes no members (`unfoldAliasOnDescent`).
  const unfolded = unfoldAliasOnDescent(el, seen);
  if (unfolded === undefined) return false;
  el = unfolded.type;
  seen = unfolded.seen;
  // A union element COULD be numeric if any arm could (COULD-semantics).
  if (typeof el !== 'string' && el.kind === 'union')
    return el.types.some((t) => couldBeNumericElement(t, seen));
  // Note: `signature`-kind elements deliberately do NOT qualify — a function
  // value is not a numeric component, and blessing its collection here would
  // leak numeric broadcast/tuple result types through the shared
  // `Add`/`Multiply` type handlers. The lenient treatment of a function
  // SYMBOL in numeric position (`2·N` stays symbolic) lives in
  // `checkNumericArgs`'s eager element walk instead (validate.ts).
  return (
    el === 'any' ||
    el === 'unknown' ||
    // An absent component (`Missing`) does not stop the tuple from being a
    // point: the arithmetic computes each component, and an operator over
    // `Missing` gives `Missing`, so `-(1, Missing)` is `(-1, Missing)` and
    // `(3, 4) - (1, Missing)` is `(2, Missing)`. Without this both stayed
    // inert.
    el === 'missing' ||
    isSubtype(el, 'number') ||
    isSubtype('number', el) ||
    typeCouldBeNumericCollection(el, seen) ||
    typeCouldBeNumericTuple(el, seen)
  );
}

/**
 * Return true if a type could be a collection — of ANY kind — at runtime.
 * `dictionary` and `record` qualify: both are subtypes of `collection` (a
 * dictionary is a collection of key–value pairs), even though neither is
 * indexed.
 *
 * This is the predicate for consumers that must not mistake an unresolved
 * collection-typed operand for a scalar datum: the eager materializers'
 * inertness gates (`ListFrom`/`SetFrom`/`TupleFrom` stay inert on a
 * collection-TYPED operand with no value yet, USER-RULED 2026-08-11) and the
 * enumerability probes over multi-source operators
 * (`enumerableFromAllSources`, `canEnumerateCollectionOperands`).
 *
 * For threadable/broadcast admission use `typeCouldBeUnkeyedCollection`
 * instead: the keyed collections (`dictionary`, `record`) hold key–value
 * pairs, not elements, so in a scalar position they get a loud
 * `incompatible-type` error rather than admission.
 */
export function typeCouldBeCollection(
  type: Type,
  seen?: AliasDescent
): boolean {
  // See `typeCouldBeNumericCollection` on why a transparent alias is unfolded
  // here and a nominal reference is not.
  // The unfold runs under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | 0`,
  // `type alias nest = list<nest>`) stops at its first repeat, and that arm
  // contributes no members.
  const unfolded = unfoldAliasOnDescent(type, seen);
  if (unfolded === undefined) return false;
  type = unfolded.type;
  seen = unfolded.seen;
  if (typeof type === 'string') {
    return (
      type === 'collection' ||
      type === 'indexed_collection' ||
      type === 'list' ||
      // An index span is an indexed collection of integers.
      type === 'range' ||
      // A string is an indexed collection of its grapheme clusters. Admitted
      // HERE (this is the "do not mistake an unresolved collection-typed
      // operand for a scalar datum" predicate, and a valueless `string`-typed
      // symbol is exactly such a case) but deliberately NOT in
      // `typeCouldBeUnkeyedCollection` below, which is broadcast/threading
      // admission — strings are broadcast-atomic.
      type === 'string' ||
      type === 'set' ||
      type === 'tuple' ||
      type === 'dictionary' ||
      type === 'record' ||
      type === 'any'
    );
  }
  if (
    type.kind === 'collection' ||
    type.kind === 'indexed_collection' ||
    type.kind === 'list' ||
    type.kind === 'set' ||
    type.kind === 'tuple' ||
    type.kind === 'dictionary' ||
    type.kind === 'record' ||
    // A `broadcastable<T>` operand COULD be an indexed collection at runtime.
    type.kind === 'broadcastable'
  )
    return true;
  if (type.kind === 'union')
    return type.types.some((t) => typeCouldBeCollection(t, seen));
  return false;
}

/**
 * Return true if a type could be an UNKEYED collection at runtime — a
 * collection whose members are elements (`list`, `set`, a bare
 * `collection`), as opposed to the KEYED collections (`dictionary`,
 * `record`) whose members are key–value pairs. This is the admission
 * question for threadable/broadcastable functions accepting an argument in
 * a scalar position (e.g. `number | list`).
 *
 * The keyed/unkeyed line is the admission boundary, not indexability: a
 * `set` cannot be indexed, yet a set operand is deliberately admitted — it
 * binds WHOLE under generic lift admission and the call stays typed
 * symbolic (`Conjugate(Set(1, 2))` types as `set<integer>`; §5.3
 * D10, pinned in `generic-function-literals.test.ts` and
 * `type-variables-linalg.test.ts`), keeping image-of-a-set semantics
 * available. A keyed collection in a scalar position is instead a loud
 * `incompatible-type` error: its members are pairs, so element-wise or
 * image semantics do not apply. A tuple is not a collection: it is one value
 * (a point), and no function maps over it
 * (`docs/plans/2026-12-10-tuple-is-a-point.md`).
 *
 * Unions qualify per-arm: `number | list` is admitted because its `list`
 * arm could broadcast. A union with NO unkeyed-collection arm
 * (`number | dictionary`) is not admitted here even though its scalar arm
 * is viable at runtime — such an operand's fate rests entirely with
 * ordinary argument validation. (Unchanged from before the keyed/unkeyed
 * split; recorded so the asymmetry is a documented choice, not an
 * accident.)
 */
export function typeCouldBeUnkeyedCollection(
  type: Type,
  seen?: AliasDescent
): boolean {
  // See `typeCouldBeNumericCollection` on why a transparent alias is unfolded
  // here and a nominal reference is not.
  // The unfold runs under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | 0`,
  // `type alias nest = list<nest>`) stops at its first repeat, and that arm
  // contributes no members.
  const unfolded = unfoldAliasOnDescent(type, seen);
  if (unfolded === undefined) return false;
  type = unfolded.type;
  seen = unfolded.seen;
  if (typeof type === 'string') {
    return (
      type === 'collection' ||
      type === 'indexed_collection' ||
      type === 'list' ||
      // An index span is unkeyed and indexed — it broadcasts like a list.
      type === 'range' ||
      type === 'set' ||
      type === 'any'
    );
  }
  if (
    type.kind === 'collection' ||
    type.kind === 'indexed_collection' ||
    type.kind === 'list' ||
    type.kind === 'set' ||
    // A `broadcastable<T>` operand COULD be an indexed collection at runtime.
    type.kind === 'broadcastable'
  )
    return true;
  if (type.kind === 'union')
    return type.types.some((t) => typeCouldBeUnkeyedCollection(t, seen));
  return false;
}

/**
 * Whether a value of the type `type` could be read by position: an unkeyed
 * collection (`typeCouldBeUnkeyedCollection`) or a tuple, also as an arm of
 * a union (`tuple<real, real> | tuple<real, real, real>`,
 * `tuple<real, real> | list<real>`). A tuple is not a collection, and no
 * function maps over it, but its components are positional: `at()` and the
 * count of an application read them (`_materializedAt`, `_broadcastCount`,
 * `boxed-function.ts`).
 */
export function typeCouldBePositional(
  type: Type,
  seen?: AliasDescent
): boolean {
  if (typeCouldBeUnkeyedCollection(type, seen)) return true;
  const unfolded = unfoldAliasOnDescent(type, seen);
  if (unfolded === undefined) return false;
  const t = unfolded.type;
  if (typeof t === 'string') return t === 'tuple';
  if (t.kind === 'tuple') return true;
  if (t.kind === 'union')
    return t.types.some((arm) => typeCouldBePositional(arm, unfolded.seen));
  return false;
}

/**
 * A threadable operand that broadcasting or lift admission may consume as a
 * collection: either the *value* is an actual finite indexed collection
 * (regardless of how precise its static type is), or the static *type*
 * admits an UNKEYED collection at runtime (`list`, `number | list`, `set`,
 * `broadcastable<T>`, …) even though no value is materialized. Neither
 * check subsumes the other. Such an operand is admitted as-is and excluded
 * from scalar parameter-type inference. The KEYED collections
 * (`dictionary`, `record`) are deliberately NOT admitted — see
 * `typeCouldBeUnkeyedCollection` for the keyed/unkeyed rationale.
 *
 * Lives here, beside the sibling COULD-semantics predicates, so that argument
 * validation (`boxed-expression/validate.ts`), overload resolution
 * (`boxed-expression/overload.ts`) and result typing
 * (`boxed-expression/boxed-function.ts`) all share ONE definition. A private
 * copy in `validate.ts` would let the resolution used for validation and the
 * resolution used for result typing admit different arms.
 */
export function couldBeUnkeyedCollectionOperand(op: Expression): boolean {
  // A STRING never qualifies. This is threadable/broadcast admission, and
  // strings are broadcast-atomic: admitting one here would let a string
  // literal through EVERY scalar position of a threadable operator on the
  // strength of "it could be broadcast", which is exactly what must not
  // happen — `f(c: character)` has to refuse `"ab"`. The type half
  // (`typeCouldBeUnkeyedCollection`) already excludes `string` for the same
  // reason; this is the value half of the same rule.
  if (isTextAtom(op)) return false;
  // The type is read first: the finiteness of a lazy view can evaluate its
  // source (the count of `Range(1, Length(L))` evaluates `L`), and a view
  // whose type admits a collection does not need it.
  return (
    typeCouldBeUnkeyedCollection(op.type.type) || isFiniteIndexedCollection(op)
  );
}

/**
 * Return true if a type could be a numeric collection at runtime — a `list`,
 * `set`, `collection`, or `indexed_collection` whose elements could be
 * numeric, or a `broadcastable<S>` with a numeric-ish element. COULD-
 * semantics: bare kinds (`list`, `collection`, …) and `any`/`unknown`
 * elements qualify; a statically non-numeric element type (`list<string>`)
 * does not.
 *
 * SINGLE SOURCE OF TRUTH shared by `checkNumericArgs` (`validate.ts`, the
 * operand-admission gate) and — via `couldBeNumericTuple` — the
 * `Add`/`Multiply` type handlers and the invisible-operator gate. The two
 * layers must never diverge: an operand admitted by validation but missed by
 * the type handlers collapses to `number` through the `isFinite === false`
 * path and lets the `Add` scalar-plus-tuple guard bake `incompatible-type`
 * (Tycho item 30).
 */
export function typeCouldBeNumericCollection(
  type: Type,
  seen?: AliasDescent
): boolean {
  // A TRANSPARENT alias IS its definition, so unfold one before asking about
  // its kind: `isSubtype` unfolds an alias reference on both sides, and a
  // gate that reads `type.kind` directly must agree with it or an alias of a
  // collection is admitted at one layer and refused at the other. A NOMINAL
  // reference is left alone — it is deliberately not a subtype of its
  // definition, so it must keep failing this gate.
  // The unfold runs under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | 0`,
  // `type alias nest = list<nest>`) stops at its first repeat, and that arm
  // contributes no members.
  const unfolded = unfoldAliasOnDescent(type, seen);
  if (unfolded === undefined) return false;
  type = unfolded.type;
  seen = unfolded.seen;
  if (typeof type === 'string') {
    return (
      type === 'list' ||
      type === 'set' ||
      type === 'collection' ||
      type === 'indexed_collection' ||
      // An index span is a collection of integers, so it is admissible
      // wherever a numeric collection is. Omitting it made a symbol DECLARED
      // `range` fail `checkNumericArgs` with `incompatible-type` in a numeric
      // broadcast (`Multiply(r, 2)` for `r: range`), while the equivalent
      // `indexed_collection<integer>` declaration passed — a literal `Range`
      // call was rescued by the later finite-collection branch, so only the
      // declared-symbol route showed it.
      type === 'range'
    );
  }
  if (
    type.kind === 'collection' ||
    type.kind === 'indexed_collection' ||
    type.kind === 'list' ||
    type.kind === 'set'
  )
    return couldBeNumericElement(type.elements, seen);
  // A `broadcastable<S>` operand COULD be a numeric indexed collection at
  // runtime. `broadcastable<any>`/`broadcastable<unknown>` qualify too; a
  // plainly non-numeric element (e.g. `broadcastable<string>`) does not.
  //
  // Decided by the SAME element predicate the collection kinds above use, for
  // the same reason: the base `S` is whatever the un-lifted expression typed,
  // and `broadcastable<S>` means "an `S`, or a list of `S`", so
  // such an operand broadcasts elementwise exactly as a collection of `S`
  // does. This arm used to hand-roll a weaker copy of `couldBeNumericElement`
  // that tested only for a numeric SCALAR base, which had two consequences: a
  // collection or tuple base (`broadcastable<vector<n>>` — what applying a
  // vector-valued function to a declared-but-not-yet-assigned callee produces)
  // was refused, so a `Divide` numerator's parse validity depended on whether
  // its callees had been assigned yet (Tycho item 188, pinned in
  // `test/compute-engine/collections/tycho-item-188-broadcastable-vector-divide.test.ts`);
  // and a mixed union base (`integer | string`) was refused here while
  // the identical `list<integer | string>` was admitted. Delegating
  // keeps this kind in lockstep with every other collection kind by
  // construction.
  if (type.kind === 'broadcastable')
    return couldBeNumericElement(type.elements, seen);
  if (type.kind === 'union')
    return type.types.some((t) => typeCouldBeNumericCollection(t, seen));
  return false;
}

/**
 * Return true when a type is a collection whose element type is **concrete and
 * provably non-numeric** — e.g. `indexed_collection<string>`,
 * `list<string>`, `broadcastable<boolean>`. This is the strict complement of
 * {@link typeCouldBeNumericCollection} restricted to concrete-element
 * collections: a bare kind (`list`) or an `any`/`unknown` element is NOT
 * provably non-numeric (it *could* be numeric at runtime), so it does not
 * qualify.
 *
 * Companion to {@link typeCouldBeNumericCollection}, kept next to it so the two
 * stay in lockstep. Used by `validateThreadableOperand` (`validate.ts`) to
 * reject a statically non-numeric collection operand of a threadable numeric
 * operator (`Add`/`Multiply`/`Ln`/…) at boxing *without walking its
 * elements* — the element type already disproves numericity.
 */
export function typeIsProvablyNonNumericCollection(
  type: Type,
  seen?: AliasDescent
): boolean {
  // See `typeCouldBeNumericCollection` on why a transparent alias is unfolded
  // here and a nominal reference is not.
  // The unfold runs under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | 0`,
  // `type alias nest = list<nest>`) stops at its first repeat, and that arm
  // contributes no members, so
  // it is vacuously non-numeric.
  const unfolded = unfoldAliasOnDescent(type, seen);
  if (unfolded === undefined) return true;
  type = unfolded.type;
  seen = unfolded.seen;
  if (typeof type === 'string') return false; // bare kind: could be numeric
  if (
    type.kind === 'collection' ||
    type.kind === 'indexed_collection' ||
    type.kind === 'list' ||
    type.kind === 'set'
  ) {
    const el = type.elements;
    if (el === 'any' || el === 'unknown') return false;
    return !couldBeNumericElement(el, seen);
  }
  // Expressed as the exact negation of the companion so the two cannot drift:
  // the companion's broadcastable arm already returns `true` for
  // `any`/`unknown` elements and for a collection- or tuple-typed base.
  if (type.kind === 'broadcastable')
    return !typeCouldBeNumericCollection(type, seen);
  // A union is provably non-numeric only if EVERY member is (any could-be-
  // numeric member keeps the whole union admissible).
  if (type.kind === 'union')
    return type.types.every((t) => typeIsProvablyNonNumericCollection(t, seen));
  return false;
}

/**
 * Return true if a type *could* be a numeric tuple (point/vector in ℝⁿ) at
 * runtime — a `tuple` whose every element could be numeric (see
 * `couldBeNumericElement`; an `any`/`unknown` element, e.g. `(w.x, w.y)` on
 * an undeclared `w`, qualifies). Shared by `checkNumericArgs` and the
 * arithmetic type handlers — see `typeCouldBeNumericCollection` on why the
 * two layers must not diverge.
 */
export function typeCouldBeNumericTuple(
  type: Type,
  seen?: AliasDescent
): boolean {
  // See `typeCouldBeNumericCollection` on why a transparent alias is unfolded
  // here and a nominal reference is not.
  // The unfold runs under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | 0`,
  // `type alias nest = list<nest>`) stops at its first repeat, and that arm
  // contributes no members.
  const unfolded = unfoldAliasOnDescent(type, seen);
  if (unfolded === undefined) return false;
  type = unfolded.type;
  seen = unfolded.seen;
  if (typeof type === 'string') return type === 'tuple';
  if (type.kind === 'tuple')
    return type.elements.every((el) => couldBeNumericElement(el.type, seen));
  if (type.kind === 'union') {
    // The open form `R | tuple | list<R | tuple | list<any>>`
    // (`openDepthScalarArms`), the type of an element-wise application over
    // an operand of type `unknown`, is read as a possible collection
    // (`isPossiblyCollectionTyped`), not as a point: its `tuple` arm only
    // records that the operand of the application can be a point.
    if (openDepthScalarArms(type) !== undefined) return false;
    return type.types.some((t) => typeCouldBeNumericTuple(t, seen));
  }
  return false;
}

/**
 * Return true if a type is an INDEXABLE COLLECTION whose ELEMENTS could be
 * numeric tuples at runtime — a point LIST such as
 * `list<tuple<number, number>>`, the shape a Desmos document carries for a
 * set of points.
 *
 * Only `list` and `indexed_collection` kinds qualify, plus the generic
 * `collection` kind: the elements of an unordered `set` are not scaled
 * position-wise by the arithmetic handlers, and a bare kind name (`'list'`)
 * carries no element type to inspect. A union qualifies when any arm does
 * (COULD-semantics, matching `typeCouldBeNumericTuple`).
 *
 * `broadcastable<…>` deliberately does NOT qualify: the `Divide` type handler
 * has a dedicated branch for a broadcast-lifted shaped numerator that must
 * keep the lift in the result, and blessing it here would strip it.
 */
export function typeCouldBeNumericTupleCollection(
  type: Type,
  seen?: AliasDescent
): boolean {
  // See `typeCouldBeNumericCollection` on why a transparent alias is unfolded
  // here and a nominal reference is not.
  // The unfold runs under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | 0`,
  // `type alias nest = list<nest>`) stops at its first repeat, and that arm
  // contributes no members.
  const unfolded = unfoldAliasOnDescent(type, seen);
  if (unfolded === undefined) return false;
  type = unfolded.type;
  seen = unfolded.seen;
  if (typeof type === 'string') return false;
  // The open form (`openDepthScalarArms`) is read as a possible collection
  // of numbers, as in `typeCouldBeNumericTuple`: the `tuple` arm of its
  // elements only records that the operand of the application can hold
  // points.
  if (openDepthScalarArms(type) !== undefined) return false;
  if (type.kind === 'union')
    return type.types.some((t) => typeCouldBeNumericTupleCollection(t, seen));
  if (
    type.kind === 'list' ||
    type.kind === 'indexed_collection' ||
    type.kind === 'collection'
  )
    return typeCouldBeNumericTuple(type.elements, seen);
  return false;
}

/**
 * {@link typeCouldBeNumericTupleCollection}, read through the rows of a
 * nested collection too: a list of rows of points
 * (`list<list<tuple<number, number>>>`) qualifies, at any depth up to a
 * bound. The `Divide` type handler reads it: a quotient of such a list by a
 * scalar divides each point, so its cells stay points.
 */
export function typeCouldBeNestedNumericTupleCollection(
  type: Type,
  seen?: AliasDescent,
  depth = 0
): boolean {
  if (typeCouldBeNumericTupleCollection(type, seen)) return true;
  if (depth >= 8) return false;
  const unfolded = unfoldAliasOnDescent(type, seen);
  if (unfolded === undefined) return false;
  const t = unfolded.type;
  if (typeof t === 'string') return false;
  if (t.kind === 'union')
    return t.types.some((m) =>
      typeCouldBeNestedNumericTupleCollection(m, unfolded.seen, depth + 1)
    );
  if (
    t.kind === 'list' ||
    t.kind === 'indexed_collection' ||
    t.kind === 'collection'
  )
    return typeCouldBeNestedNumericTupleCollection(
      t.elements,
      descendIntoConstructor(unfolded.seen),
      depth + 1
    );
  return false;
}

/**
 * True when `expr`'s TYPE is a matrix/vector/list-style collection (a `list`,
 * `collection`, or `indexed_collection` kind) — i.e. the kind of collection
 * that participates in linear-algebra arithmetic (`Add`/`Multiply`). Numeric
 * tuples (points/vectors typed `tuple<…>`) are deliberately EXCLUDED: they are
 * handled separately (component-wise) by `isNumericTuple`.
 *
 * Used by the `Add`/`Multiply` type handlers so that a product or sum with a
 * declared-matrix (or -vector, -list) operand carries the collection type
 * instead of collapsing to a numeric type. Type-based, so it covers literal
 * collections AND symbols declared with a collection type (e.g. `X: matrix`).
 */
export function isLinearAlgebraCollection(expr: Expression): boolean {
  return typeIsLinearAlgebraCollection(expr.type.type);
}

/**
 * The type-level test behind `isLinearAlgebraCollection`, for a caller that
 * holds a TYPE rather than an expression — the invisible-operator gate reads
 * an operand's type with its absence marker stripped (`missing | list<…>`
 * scales as `list<…>` does).
 */
export function typeIsLinearAlgebraCollection(type: Readonly<Type>): boolean {
  // See `typeCouldBeNumericCollection` on why a transparent alias is unfolded
  // here and a nominal reference is not.
  const t = resolveTypeAlias(type);
  if (
    t === 'list' ||
    t === 'collection' ||
    t === 'indexed_collection' ||
    // An index span is a sequence of numbers, so it participates in linear
    // algebra exactly as it did before the `range` type existed (when a
    // qualifying `Range` typed as `indexed_collection<integer>`).
    t === 'range'
  )
    return true;
  return (
    typeof t !== 'string' &&
    (t.kind === 'list' ||
      t.kind === 'collection' ||
      t.kind === 'indexed_collection')
  );
}

/**
 * True when `expr`'s TYPE is a **fixed-shape (dimensioned)** list — a
 * `vector<n>`, `matrix`, or higher-rank tensor: a `list`-kind type carrying
 * `dimensions`. These are the un-evaluated linear-algebra intermediates (e.g.
 * `10^4·[1,2,3]` typed `vector<3>`) that broadcast to a `List` at evaluation,
 * but whose static type is not a plain dimensionless `list<E>` — so they are
 * NOT caught by `isBroadcastCollectionType` (which excludes fixed shapes) and
 * need their own trigger in the broadcast-typing arm.
 *
 * Deliberately NARROWER than `isLinearAlgebraCollection`: it does NOT match the
 * generic `collection`/`indexed_collection` kinds (nor a bare `list`). A
 * generic `collection<E>` operand may be a non-indexed `set` at runtime, which
 * the evaluator's broadcast paths (all `isFiniteIndexedCollection`-gated) never
 * broadcast — so admitting it here would type a `list<E>` the value path never
 * produces.
 */
export function isFixedShapeCollection(expr: Expression): boolean {
  // A transparent alias of a fixed shape IS that shape (see
  // `typeCouldBeNumericCollection`): a symbol declared with an alias of
  // `vector<2>` broadcasts exactly like one declared `vector<2>`, so the
  // trigger must see the shape, not the reference node.
  //
  // A tensor of unknown rank (`tensor<U>`, whose `dimensions` is `null`)
  // has no fixed shape: it broadcasts like an abstract collection, through
  // `isBroadcastCollectionType`, and never reaches a tensor handler.
  const t = resolveTypeAlias(expr.type.type);
  return typeof t !== 'string' && t.kind === 'list' && !!t.dimensions;
}

/**
 * Whether a list whose cells are of type `cell` may carry a dimension list,
 * that is, be typed as a `vector`, a `matrix` or a tensor rather than as a
 * plain list (or nested plain lists) of its elements. The rule is the type
 * system's (`cellTypeMayCarryDimensions`, `common/type/primitive.ts`): the
 * cells of a list with dimensions cannot be lists. So booleans, strings and
 * tuples keep their lengths: `[True, False]` is a `list<boolean^2>`, `M < 3`
 * over a 2×2 matrix `M` is a `matrix<boolean^(2x2)>`, and
 * `Map((x) => x > 1, [1, 2, 3])` is a `list<boolean^3>`. The names
 * `vector<U>`, `matrix<U>` and `tensor<U>` take the same cells, any cell
 * that cannot hold a list. Every site of the engine that attaches dimensions to a type it
 * builds asks here, so a change of the rule (for example to numeric cells
 * only, the rule of decision D3 in
 * `docs/plans/2026-10-21-list-element-tensor-cell.md`, which was measured
 * and not applied) is a change of this one function.
 */
export function mayCarryDimensions(cell: Readonly<Type>): boolean {
  return cellTypeMayCarryDimensions(cell as Type);
}

/**
 * The type one level toward the leaves of the collection type `t`, for a
 * walk that reads every level down to the scalar cells: the cells `U` of a
 * tensor of unknown rank (`tensor<U>`, whose `dimensions` is `null`), and
 * `collectionElementType(t)` for any other type. The element type of such
 * a tensor is `U | tensor<U>` (what one index returns: a cell, or a tensor
 * of lower rank), an element that contains the tensor itself, so a walk
 * that descended through it would never reach the cells.
 */
export function leafwardElementType(t: Readonly<Type>): Type | undefined {
  const r = resolveTypeAlias(t);
  if (typeof r !== 'string' && r.kind === 'list' && r.dimensions === null)
    return r.elements;
  return collectionElementType(t);
}

/**
 * The number of coordinates of a point type: a tuple whose elements are all
 * numbers (`tuple<real, real>`), or a union of such tuples of one length
 * (`tuple<nan, nan, integer> | tuple<real, real, real>`, the type of a point
 * whose coordinates can be `NaN`). `undefined` for any other type. The
 * `missing` arm of the type is ignored. A transparent type alias is unfolded,
 * with the cycle guard of `resolveTypeAlias()`; a nominal type stays folded,
 * so it is not a point, because a structural `(NaN, NaN)` is not a value of
 * the nominal type. `depth` limits the walk through nested unions: an alias
 * whose union has no arm other than itself (`c = c | c`) stays a union of
 * references after `resolveTypeAlias()`, and the walk would not end. The
 * walk stops at the first arm that is not a point of the first arm's
 * arity, so it is linear in `depth`.
 * The interpreter (`unmatchedCell()` in `library/control-structures.ts`) and
 * the compiler both read a point here, so a position that a selection does
 * not select is the same `NaN` point in both.
 */
export function pointArity(t: Readonly<Type>, depth = 0): number | undefined {
  if (depth > 8) return undefined;
  const present = resolveTypeAlias(stripMissingFromType(resolveTypeAlias(t)));
  if (typeof present === 'string') return undefined;
  if (present.kind === 'union') {
    let n: number | undefined;
    for (const arm of present.types) {
      const k = pointArity(arm, depth + 1);
      if (k === undefined || (n !== undefined && k !== n)) return undefined;
      n = k;
    }
    return n;
  }
  if (present.kind !== 'tuple' || present.elements.length === 0)
    return undefined;
  return present.elements.every((x) => {
    const el = stripMissingFromType(x.type);
    return el !== 'never' && isSubtype(el, 'number');
  })
    ? present.elements.length
    : undefined;
}

/** The arities of the point types that `param` accepts: the arity of
 * `param` when it is a point type (`pointArity()`), else the arity of each
 * arm of a union that is a point type. Empty for any other type. */
function pointArmArities(param: Readonly<Type>): number[] {
  const n = pointArity(param);
  if (n !== undefined) return [n];
  const present = resolveTypeAlias(
    stripMissingFromType(resolveTypeAlias(param))
  );
  if (typeof present === 'string' || present.kind !== 'union') return [];
  return present.types
    .map((arm) => pointArity(arm))
    .filter((k): k is number => k !== undefined);
}

/**
 * Whether the point of `n` coordinates that are all `NaN` is accepted at the
 * parameter type `param` of a user function: `param` is a point type of
 * arity `n` (`pointArity()`), or a union with an arm that is a point type of
 * arity `n`, such as `tuple<real, real> | string` for `n = 2`. That point is
 * the value of a read past the end of a list of points, and it is accepted
 * where a point of its arity is, as `NaN` is at a numeric parameter.
 */
export function acceptsNaNPointAt(param: Readonly<Type>, n: number): boolean {
  return pointArmArities(param).includes(n);
}

/**
 * Whether a parameter of a user function annotated `param` accepts, without
 * a check against the annotation, a value of the type `t`: `NaN` (the type
 * `nan`) and the absent value (`missing`) at a numeric parameter, the absent
 * value at a point parameter (`pointArity()`), and a `NaN` point (a tuple
 * whose coordinates are all `nan`) at a parameter with a point arm of its
 * arity (`acceptsNaNPointAt()`). At a parameter declared `broadcastable<T>`
 * the value is read as a `T`.
 *
 * A record or a tuple is accepted when the parameter accepts it with each
 * field or element that this rule accepts read as the type that the
 * parameter declares for it (`acceptsAbsentOrNaNComponentsAt()`): the record
 * `{a: NaN}` at `record{a: real}`, as `NaN` is at `real` and an element
 * `NaN` is at `list<real>` (`listElementsAdmitted()`). A record is accepted
 * the same way at `dictionary<V>`, each field read at `V`: the record
 * `{a: NaN}` at `dictionary<real>`.
 *
 * Each route reads the admission here: the validation of a call at boxing
 * and of the evaluated arguments (`acceptsNaNArgument()`,
 * `boxed-expression/validate.ts`; `makeLambda()`, `function-utils.ts`)
 * through {@link acceptsAbsentOrNaNValueAt}, and the type of a call
 * (`literalAnnotationsRefuse()`, `boxed-expression/boxed-function.ts`) on
 * the type of the argument. `depth` limits the walk through the arms and
 * components of `param`, as in `pointArity()`.
 */
export function acceptsAbsentOrNaNTypeAt(
  t: Type,
  param: Type,
  depth = 0
): boolean {
  if (typeof param === 'object' && param.kind === 'broadcastable')
    param = param.elements;
  const r = resolveTypeAlias(t);
  if (isSubtype(param, 'number')) return r === 'missing' || isSubtype(r, 'nan');
  if (r === 'missing') return pointArity(param) !== undefined;
  if (
    typeof r !== 'string' &&
    r.kind === 'tuple' &&
    r.elements.length > 0 &&
    r.elements.every((x) => isSubtype(x.type, 'nan')) &&
    acceptsNaNPointAt(param, r.elements.length)
  )
    return true;
  return acceptsAbsentOrNaNComponentsAt(r, param, depth);
}

/**
 * Whether the record or tuple type `r` is accepted at the parameter type
 * `param` (or at an arm of it) once each field or element of `r` that the
 * parameter refuses, and that {@link acceptsAbsentOrNaNTypeAt} accepts at
 * the type the parameter declares for it, is read as that type. The type
 * that `dictionary<V>` declares for each field of a record is `V`. At least one
 * component must be read so: a type that the parameter accepts as it is
 * needs no admission. The other components, the keys and the length are
 * checked by subtyping, so `{a: NaN, b: "x"}` stays refused at
 * `record{a: real, b: real}`.
 */
function acceptsAbsentOrNaNComponentsAt(
  r: Type,
  param: Type,
  depth: number
): boolean {
  if (depth > 8 || typeof r === 'string') return false;
  if (r.kind !== 'record' && r.kind !== 'tuple') return false;
  const p = resolveTypeAlias(param);
  if (typeof p === 'string') return false;
  if (p.kind === 'union')
    return p.types.some((arm) =>
      acceptsAbsentOrNaNComponentsAt(r, arm, depth + 1)
    );
  // The type that the parameter declares for a component, when the
  // component's own type is refused there and the rule accepts it.
  const readAs = (ct: Type, pt: Type | undefined): Type | undefined =>
    pt !== undefined &&
    !isSubtype(ct, pt) &&
    acceptsAbsentOrNaNTypeAt(ct, pt, depth + 1)
      ? pt
      : undefined;
  if (r.kind === 'record' && (p.kind === 'record' || p.kind === 'dictionary')) {
    let read = false;
    // No prototype: a field named `__proto__` is an own key, as in the
    // record types that `isSubtype()` compares.
    const elements: Record<string, Type> = Object.create(null);
    for (const [key, ct] of Object.entries(r.elements)) {
      const pt =
        p.kind === 'dictionary'
          ? p.values
          : Object.prototype.hasOwnProperty.call(p.elements, key)
            ? p.elements[key]
            : undefined;
      const as = readAs(ct, pt);
      if (as !== undefined) read = true;
      elements[key] = as ?? ct;
    }
    return read && isSubtype({ ...r, elements }, p);
  }
  if (
    r.kind === 'tuple' &&
    p.kind === 'tuple' &&
    r.elements.length === p.elements.length
  ) {
    let read = false;
    const elements = r.elements.map((x, i) => {
      const as = readAs(x.type, p.elements[i].type);
      if (as === undefined) return x;
      read = true;
      return { ...x, type: as };
    });
    return read && isSubtype({ ...r, elements }, p);
  }
  return false;
}

/** Whether `param` is a record, a tuple or a dictionary type, or a union
 * with such an arm: the parameter types where
 * `acceptsAbsentOrNaNComponentsAt()` can accept a value. */
export function hasComponentArm(param: Type, depth = 0): boolean {
  if (depth > 8) return false;
  const p = resolveTypeAlias(param);
  if (typeof p === 'string') return false;
  if (p.kind === 'record' || p.kind === 'tuple' || p.kind === 'dictionary')
    return true;
  return (
    p.kind === 'union' && p.types.some((arm) => hasComponentArm(arm, depth + 1))
  );
}

/** {@link acceptsAbsentOrNaNTypeAt} for the argument `op`: its value is read
 * too, so a `NaN` number and a `NaN` point are accepted whatever their
 * static type. */
export function acceptsAbsentOrNaNValueAt(
  op: Expression,
  param: Type
): boolean {
  const p =
    typeof param === 'object' && param.kind === 'broadcastable'
      ? param.elements
      : param;
  if (isSubtype(p, 'number')) {
    if (op.isNaN === true || isAbsentSymbol(op)) return true;
  } else if (
    isNaNPointValue(op) &&
    isFunction(op) &&
    acceptsNaNPointAt(p, op.nops)
  )
    return true;
  if (acceptsAbsentOrNaNTypeAt(op.type.type, p)) return true;
  // A symbol that holds a record or a tuple is read through its value, as
  // `op.isNaN` reads it for a number: the type of `t` in
  // `let t = (1, NaN)` is widened to `tuple<number, number>`, which no
  // longer shows the `NaN` element.
  if (isSymbol(op) && hasComponentArm(p)) {
    const v = op.value;
    if (v !== undefined && !isSymbol(v)) return acceptsAbsentOrNaNValueAt(v, p);
  }
  return false;
}

/**
 * The point of `n` coordinates that are all `NaN`: the absent value of the
 * domain of a point of arity `n` (`pointArity()`), which a read out of
 * range, a false restriction and an unselected position give for a point.
 */
export function nanPoint(ce: ComputeEngine, n: number): Expression {
  return ce._fn(
    'Tuple',
    Array.from({ length: n }, () => ce.NaN)
  );
}

/**
 * `'boolean'` when every value of type `t` is a boolean (a relation, a
 * region of a plot), `'color'` when every value is a colour, `undefined`
 * otherwise. A position of a list that a selection or a restriction by a
 * list of conditions does not select holds `False` for a boolean and
 * `Rgb(NaN, NaN, NaN)` for a colour, not `Missing`. The interpreter
 * (`unmatchedCell()` in `library/control-structures.ts`) and the compiler
 * both read the kind here, so they give the same cell. A type with no value
 * (`never`, `nothing`) is neither.
 */
export function unmatchedCellKind(
  t: Readonly<Type>
): 'boolean' | 'color' | undefined {
  if (t === 'never' || t === 'nothing') return undefined;
  if (isSubtype(t as Type, 'boolean')) return 'boolean';
  if (isSubtype(t as Type, 'color')) return 'color';
  return undefined;
}

/**
 * The type `t` with each `range` element of a collection replaced by
 * `list<integer>`, at any depth; `t` itself (the same object) when it has no
 * such element. A `range` is a list of integers, but the name does not show
 * the list level: `[1..3, 4..6]` is typed `list<range>`, and the lift read
 * it as a list of rank 1 whose cells are `range` values. So `Negate` of it
 * was typed `list<range>` and `Sqrt` of it `list<number>`, while the value is
 * a list of lists of numbers. Read as `list<list<integer>>`, the operand has
 * the shape of its value, and its cells are typed as they are for the
 * sum `[1..3, 4..6] + [1..3, 4..6]` (`absorbScalarsIntoCell()`,
 * `arithmetic-add.ts`, reads a `range` cell the same way). A `range` at the
 * top level is not replaced: the readers read it as a list of integers
 * already. The broadcast lift (`broadcastLiftType()`) and the type of
 * `Sum(L)` and `Product(L)` (`bigOpResultType()`) read their operands
 * through this function. (ROADMAP CE-496.)
 *
 * A transparent alias is unfolded before its constructors are read, under
 * the descent guard (`unfoldAliasOnDescent()`), so a self-referential alias
 * stops the walk. Thus `Rows` declared as an alias of `list<range>` is read
 * as `list<list<integer>>`. When the alias holds no `range` element, the
 * alias itself is returned. A nominal type is not unfolded: its name is the
 * contract.
 */
export function rangeElementsAsLists(
  t: Type,
  depth = 0,
  isElement = false,
  seen?: AliasDescent
): Type {
  if (typeof t === 'object' && t.kind === 'reference' && t.alias === true) {
    const unfolded = unfoldAliasOnDescent(t, seen);
    if (unfolded === undefined || unfolded.type === t) return t;
    const r = rangeElementsAsLists(
      unfolded.type,
      depth + 1,
      isElement,
      unfolded.seen
    );
    return r === unfolded.type ? t : r;
  }
  // An element `range` is read as a list, also as an arm of a union
  // element (`list<integer | range>` for `[1..3, 5]`).
  if (t === 'range')
    return isElement ? { kind: 'list', elements: 'integer' } : t;
  if (typeof t === 'string' || depth > MAX_CELL_DEPTH) return t;
  if (t.kind === 'union') {
    const arms = t.types.map((x) =>
      rangeElementsAsLists(x, depth + 1, isElement, seen)
    );
    return arms.every((x, i) => x === t.types[i])
      ? t
      : reduceType({ kind: 'union', types: arms });
  }
  if (
    (t.kind === 'list' && t.dimensions === undefined) ||
    t.kind === 'set' ||
    t.kind === 'collection' ||
    t.kind === 'indexed_collection'
  ) {
    const el = rangeElementsAsLists(
      t.elements,
      depth + 1,
      true,
      descendIntoConstructor(seen)
    );
    return el === t.elements ? t : { ...t, elements: el };
  }
  return t;
}

/**
 * The cell type a broadcast maps over for an operand of type `t`: the
 * operand's own type for a scalar, its cells for a collection of any rank
 * (`broadcastCellType`, `common/type/utils.ts`), read first for the two
 * spellings whose element type is not their cell type. A `broadcastable<T>`
 * is a `T` or a tensor of `T` cells, and a tensor of unknown rank
 * `tensor<U>` has `U` cells; for both, `collectionElementType` answers what
 * one index returns, `T | tensor<T>`, a union that the walk of
 * `broadcastCellType` cannot descend, so the cell it reported kept a
 * `tensor` arm (`2h(x) - 1` with `h: (number) -> unknown` was typed
 * `broadcastable<number | tensor>` instead of `broadcastable<number>`). A
 * union is read arm by arm and the arms are joined, as
 * `broadcastElementType` joins them.
 *
 * The alias unfold runs under the descent guard (`unfoldAliasOnDescent`,
 * `common/type/utils.ts`): an alias that names itself, as a union arm
 * (`type alias lcyc = lcyc | list<integer>`) or inside a cell type, is
 * returned unchanged at its first repeat on a path, and the cell type of
 * that occurrence is then read by `broadcastCellType`, which has its own
 * guard. Without the guard, each recursive call unfolded the alias again and
 * the walk never stopped.
 */
export function broadcastCellTypeOf(
  t: Readonly<Type>,
  seen?: AliasDescent
): Type {
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return broadcastCellType(t);
  const r = unfolded.type;
  if (typeof r !== 'string') {
    if (
      r.kind === 'broadcastable' ||
      (r.kind === 'list' && r.dimensions === null)
    )
      return broadcastCellTypeOf(r.elements, unfolded.seen);
    if (r.kind === 'union') {
      const arms = r.types.map((x) => broadcastCellTypeOf(x, unfolded.seen));
      if (arms.some((x, i) => x !== r.types[i])) return widenAll(arms) as Type;
    }
  }
  return broadcastCellType(t);
}

/**
 * The per-element type a broadcastable operator's answer contributes to
 * its broadcast result, ONE rank unwrapped (`broadcastElementType`,
 * `common/type/utils.ts`), with the same two spellings read first as in
 * `broadcastCellTypeOf`: a `broadcastable<S>` answer contributes `S`, and a
 * tensor of unknown rank contributes its cells. Through
 * `collectionElementType` both would contribute `S | tensor<S>`, and the
 * lift then wrapped that into `broadcastable<S | tensor<S>>`.
 *
 * The alias unfold runs under the descent guard (`unfoldAliasOnDescent`,
 * `common/type/utils.ts`): an alias that names itself as a union arm
 * (`type alias lcyc = lcyc | list<integer>`) is returned unchanged at its
 * first repeat on a path, as `broadcastElementType` returns it. Without the
 * guard, each union arm unfolded the alias again and the walk never stopped.
 */
export function broadcastElementTypeOf(
  t: Readonly<Type>,
  seen?: AliasDescent
): Type {
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return t as Type;
  const r = unfolded.type;
  if (typeof r !== 'string') {
    if (
      r.kind === 'broadcastable' ||
      (r.kind === 'list' && r.dimensions === null)
    )
      return r.elements;
    if (r.kind === 'union') {
      const arms = r.types.map((x) => broadcastElementTypeOf(x, unfolded.seen));
      if (arms.some((x, i) => x !== r.types[i])) return widenAll(arms) as Type;
    }
  }
  return broadcastElementType(t);
}

/**
 * The plain-list spelling of a list of rank `rank` whose cells are `cell`:
 * `rank` list levels around the cell, with no dimension list. It is the
 * type of a shaped value whose cells cannot carry dimensions
 * (`mayCarryDimensions`), that is, cells that may be lists: a 2 by 2
 * arrangement of `list<integer>` cells is a `list<list<list<integer>>>`.
 * Booleans, strings and tuples carry dimensions (`matrix<boolean^(2x2)>`).
 */
export function nestedPlainListType(cell: Type, rank: number): Type {
  let t: Type = cell;
  for (let k = 0; k < Math.max(rank, 1); k++) t = { kind: 'list', elements: t };
  return t;
}

/**
 * The type of a shaped list whose cells are `cell` and whose dimensions are
 * `dims` (`null` for a tensor of unknown rank): the dimensioned form when
 * the cells may carry dimensions (they cannot be lists: numbers, booleans,
 * strings, tuples), the nested plain form otherwise. A comparison over a
 * tensor of unknown rank is therefore a `tensor<boolean>`. For an unknown
 * rank with cells that may be lists there is no exact spelling (the depth
 * of the nesting is not known). An element of such a value is a cell (rank
 * 1) or a list (rank 2 or more), so the answer is `list<cell | list<any>>`.
 * The rank-1 reading, the plain `list<cell>`, does not hold a value of rank
 * 2 or more.
 */
export function shapedOrPlainListType(
  cell: Type,
  dims: ReadonlyArray<number> | null
): Type {
  if (mayCarryDimensions(cell))
    return {
      kind: 'list',
      elements: cell,
      dimensions: dims === null ? null : [...dims],
    };
  if (dims === null)
    return {
      kind: 'list',
      elements: reduceType({
        kind: 'union',
        types: [cell, { kind: 'list', elements: 'any' }],
      }),
    };
  return nestedPlainListType(cell, dims.length);
}

/**
 * The type of the elements `elements` of a list value under the list type
 * `t`, in an array of one type, or an empty array when the length of `t` is
 * not the number of elements. The element of a tensor of rank 2 or more is a tensor
 * of the remaining axes: a row of a `matrix<integer^(2x3)>` is a
 * `vector<integer^3>`. An open length of a row is the length of the first
 * row, so that the rows have one length: `[[1], [2, 3]]` is not
 * a `matrix<integer>`. A tensor of unknown rank whose first element is a
 * list has rows of the shape of that element; otherwise it gives its cell
 * type, which is the element type at rank 1.
 */
export function listElementType(
  t: ListType,
  elements: ReadonlyArray<Expression>
): Type[] {
  const dims = t.dimensions;
  if (dims === undefined || (dims !== null && dims.length === 0))
    return [t.elements];
  // The lengths of the axes of the first row, along its first elements.
  const firstRowShape: number[] = [];
  for (
    let row: Expression | undefined = elements[0];
    row !== undefined && isFunction(row, 'List');
    row = row.ops[0]
  )
    firstRowShape.push(row.nops);
  if (dims === null)
    return firstRowShape.length === 0
      ? [t.elements]
      : [{ kind: 'list', elements: t.elements, dimensions: firstRowShape }];
  if (dims[0] !== -1 && dims[0] !== elements.length) return [];
  if (dims.length === 1) return [t.elements];
  const rowDims = dims
    .slice(1)
    .map((d, i) => (d === -1 ? (firstRowShape[i] ?? -1) : d));
  return [{ kind: 'list', elements: t.elements, dimensions: rowDims }];
}

/**
 * `t` with every dimension list whose cells cannot carry one
 * (`mayCarryDimensions`) rewritten as nested plain lists
 * (`shapedOrPlainListType`). The walk enters unions and the elements of
 * lists; it stops at any other node.
 */
export function withoutUnspellableDimensions(t: Type): Type {
  if (typeof t === 'string') return t;
  if (t.kind === 'union') {
    const arms = t.types.map(withoutUnspellableDimensions);
    return arms.every((x, i) => x === t.types[i])
      ? t
      : { kind: 'union', types: arms };
  }
  if (t.kind !== 'list') return t;
  const elements = withoutUnspellableDimensions(t.elements);
  if (t.dimensions === undefined)
    return elements === t.elements ? t : { kind: 'list', elements };
  if (mayCarryDimensions(elements))
    return elements === t.elements ? t : { ...t, elements };
  return shapedOrPlainListType(elements, t.dimensions);
}

/**
 * The shape-aware result type of a broadcast (`broadcastShapedResultType`,
 * `common/type/utils.ts`) under the rule that the cells of a list with
 * dimensions cannot be lists (`mayCarryDimensions`): a broadcast over a
 * matrix keeps the matrix shape when its cells come out numbers
 * (`Sin(M)` is a `matrix<2x2>`), booleans (`M < 3` is a
 * `matrix<boolean^(2x2)>`) or tuples, and is spelled as nested plain lists
 * when its cells may be lists.
 */
export function shapedBroadcastResultType(
  operandTypes: ReadonlyArray<Readonly<Type>>,
  elementType: Readonly<Type>,
  absentCell?: Readonly<Type>
): Type {
  const shaped = broadcastShapedResultType(
    operandTypes,
    elementType,
    absentCell
  );
  return withoutUnspellableDimensions(shaped);
}

/**
 * True when `expr`'s TYPE is an **unbounded (dimensionless) 1-D** list or
 * indexed-collection — the exact shape the `Add`/`Multiply` value path folds
 * into a plain `List` (`broadcastOverIndexedCollections`, and the step-2/4b
 * broadcast in `_computeValue`) and materializes at evaluation. This is the
 * *type-level* companion to `isFiniteIndexedCollection` (a value-level check):
 * it catches operands that are not yet a materialized collection but whose
 * declared type guarantees they will broadcast once evaluated — a
 * symbolic-length `Range` (`indexed_collection<…>`, whose `isFiniteCollection`
 * is `undefined`) or an un-evaluated broadcast result (`R^2`, typed
 * `list<number>`).
 *
 * Fixed-shape tensors (`matrix` = `list` with `dimensions`, `vector<n>` = `[n]`)
 * are EXCLUDED: they carry dedicated component-wise typing via
 * `addTensors`/`mulTensors` and their operators' own handlers. Numeric tuples
 * (points/vectors typed `tuple<…>`) are likewise not matched — they are
 * handled component-wise by `isNumericTuple`.
 */
export function isBroadcastCollectionType(expr: Expression): boolean {
  return broadcastCollectionElementType(expr) !== undefined;
}

/**
 * The element type of a broadcast collection operand (see
 * `isBroadcastCollectionType`), or `undefined` when `expr`'s type is not an
 * unbounded 1-D list / indexed-collection. Descends into a union (an operand
 * typed `scalar | list<E>`) and returns the first collection branch's element.
 */
export function broadcastCollectionElementType(
  expr: Expression
): Type | undefined {
  return dimensionlessIndexedElement(expr.type.type);
}

/**
 * Whether a union has a branch that is a GENUINE scalar under broadcast: not
 * collection-shaped, not a tuple, not a string — a number, a boolean, a
 * symbol type. (A tuple and a string are atomic under broadcast and count on
 * the scalar side of `scalarOrCollectionUnionBranches`, but they are not
 * what a fixed-shape list branch broadcasts AGAINST — see
 * `dimensionlessIndexedElement`.) A non-union answers `false`.
 */
export function unionHasGenuineScalarBranch(t: Readonly<Type>): boolean {
  const u = resolveTypeAlias(t);
  if (typeof u === 'string' || u.kind !== 'union') return false;
  return u.types.some((branch) => {
    const b = resolveTypeAlias(branch);
    if (b === 'unknown' || b === 'any' || b === 'value' || b === 'never')
      return false;
    if (b === 'string' || isTupleShapedType(b)) return false;
    if (typeof b !== 'string' && b.kind === 'broadcastable') return false;
    return !isSubtype(b, COLLECTION_SHAPE_TYPE);
  });
}

/**
 * The element type of a broadcast-collection type: an unbounded 1-D `list`
 * or `indexed_collection`, a `range`, or a UNION holding such a branch.
 *
 * `inUnion` marks a call on one BRANCH of a union that has a GENUINE scalar
 * branch (`unionHasGenuineScalarBranch`). A fixed shape (`vector<n>`,
 * `matrix`) on its own is not a broadcast trigger — the tensor handlers type
 * it component-wise — but INSIDE such a union (`integer | vector<integer^2>`,
 * the type of a `Which` returning a 2-element list or `-1`) no tensor
 * handler ever sees it: the union is not a tensor type, so arithmetic over
 * it fell through to the scalar tiers and typed `2·u` and `sin(u)` as
 * `number` for a value that may be a vector. A dimensioned list branch of
 * such a union therefore counts, and contributes its element type; the
 * branch keeps its dimensions when it is re-wrapped
 * (`rewrapCollectionBranch`). A union with NO genuine scalar branch
 * (`tuple<number, number> | vector<number^2>`, `vector<2> | vector<3>`) is
 * left as it was: its fixed-shape branches do not broadcast against a
 * scalar, and typing them through the scalar lift would describe a tuple
 * value by a scalar cell.
 */
export function dimensionlessIndexedElement(
  t: Type,
  seen?: AliasDescent,
  inUnion = false
): Type | undefined {
  // A transparent alias of a list IS that list (see
  // `typeCouldBeNumericCollection`), so the trigger reads the body it
  // names. A nominal reference stays opaque and is not a broadcast trigger.
  // The unfold runs under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | 0`) stops at its first
  // repeat, and that arm is not a broadcast trigger.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return undefined;
  t = unfolded.type;
  seen = unfolded.seen;
  if (t === 'list' || t === 'indexed_collection') return 'any';
  // An index span is dimensionless and its elements are finite positive
  // integers — a known element type, unlike the bare types above.
  if (t === 'range') return 'integer';
  if (typeof t === 'string') return undefined;
  if (t.kind === 'indexed_collection') return t.elements;
  // A `list` broadcasts only when it is unbounded/dimensionless (a plain
  // `list<E>`). A fixed shape (`vector<n>`, `matrix`) carries `dimensions` and
  // is left to tensor typing — except as a branch of a union beside a
  // genuine scalar, see above. A tensor of unknown rank (`tensor<U>`, whose
  // `dimensions` is `null`) has no fixed shape for the tensor handlers to
  // read, so it broadcasts here too, over its cells `U`: `Sin(T)` maps
  // every cell of `T` whatever its rank.
  if (t.kind === 'list')
    return !t.dimensions || inUnion ? t.elements : undefined;
  if (t.kind === 'union') {
    const scalarSibling = unionHasGenuineScalarBranch(t);
    for (const b of t.types) {
      const e = dimensionlessIndexedElement(b, seen, scalarSibling);
      if (e !== undefined) return e;
    }
  }
  return undefined;
}

/**
 * The type a broadcast operand contributes when an element-wise `Add`/
 * `Multiply` widens its collection operands together. For every type but one
 * this is `t` itself; the exception is a UNION of a scalar branch and a
 * dimensionless collection branch (a symbol or call result typed
 * `number | list<number>`), which collapses to a single collection type whose
 * element widens each branch's per-CELL contribution — a collection branch
 * contributes its elements, a scalar branch contributes itself. So
 * `number | list<number>` contributes `list<number>` and
 * `integer | list<real>` contributes `list<real>`.
 *
 * The branches describe what the operand may be at RUNTIME, and every one of
 * them lands in the same cells: paired with a collection operand, the scalar
 * branch folds into every cell and the collection branch zips element-wise. So
 * the sum of `[1, 2]` with a `number | list<number>` operand has `number`
 * cells whichever branch holds. Widening the raw union into the result instead
 * pushes the collection branch INTO the cells (`list<number | list<number>>`,
 * a type no evaluated value has), and a scalar-plus-collection union also
 * makes `type.matches('collection')` answer a confident `false` on a value
 * that is always a collection.
 *
 * Only a DIMENSIONLESS list/indexed-collection branch collapses, and the
 * result keeps that branch's own kind: a fixed shape (`vector<n>`, `matrix`)
 * is typed component-wise by the tensor handlers, and an operand that may be a
 * non-list `indexed_collection` at runtime must not be claimed a `list`.
 */
export function broadcastSiblingType(t: Readonly<Type>): Type {
  // A transparent alias is unfolded so the sibling contributes the
  // collection type it names: the broadcast result is typed by the structure
  // it builds, never by an operand's alias name (the alias policy of the
  // broadcast lift, `test/compute-engine/collections/alias-broadcast-lift.test.ts`).
  t = resolveTypeAlias(t);
  if (typeof t === 'string' || t.kind !== 'union') return t as Type;
  const scalarSibling = unionHasGenuineScalarBranch(t);
  const branches = t.types.filter(
    (b) =>
      dimensionlessIndexedElement(b, undefined, scalarSibling) !== undefined
  );
  if (branches.length === 0) return t as Type;
  const elements = broadcastElementType(t);
  if (branches.length === 1)
    return rewrapCollectionBranch(branches[0], elements);
  // Several collection branches: `indexed_collection` is the common spelling
  // that admits them all.
  return { kind: 'indexed_collection', elements };
}

/**
 * Re-wrap a dimensionless collection branch around a new element type,
 * preserving the branch's own collection KIND: a `list` branch stays a `list`,
 * an `indexed_collection` branch stays an `indexed_collection`. A branch whose
 * element type is baked into its NAME (`range`, whose members are integers by
 * definition) cannot carry a rewritten element, so it — like the bare
 * `indexed_collection` — becomes an `indexed_collection<elements>`.
 *
 * `elements` replaces the `elements` field of the branch: for a branch with
 * no dimensions it is the type of one element of the result, for a branch
 * with dimensions the type of one cell. A caller with the result for one
 * leaf of a plain list whose elements are lists (`list<list<integer>>`)
 * shapes it with `shapedBroadcastResultType` instead (see
 * `loneUnionBroadcastResultType`).
 */
function rewrapCollectionBranch(branch: Type, elements: Type): Type {
  // An alias branch is re-wrapped as the collection kind it names.
  branch = resolveTypeAlias(branch);
  if (branch === 'list') return { kind: 'list', elements };
  // A tensor of unknown rank (`tensor<U>`, whose `dimensions` is `null`)
  // keeps its unknown rank when the new cells cannot be lists, and is a
  // list of any depth otherwise (`shapedOrPlainListType`): a tensor whose
  // cells are lists has no spelling.
  if (
    typeof branch !== 'string' &&
    branch.kind === 'list' &&
    branch.dimensions === null
  )
    return shapedOrPlainListType(elements, null);
  if (
    typeof branch !== 'string' &&
    (branch.kind === 'list' || branch.kind === 'indexed_collection')
  )
    return { ...branch, elements };
  return { kind: 'indexed_collection', elements };
}

/**
 * The dimensionless list / indexed-collection branches of a type that is a
 * union of at least one branch a broadcast treats as a SCALAR and at least one
 * such collection branch — the type of a symbol declared `number | list<number>`
 * and left valueless. `undefined` for every other type, including a union whose
 * non-collection branches are themselves collection-shaped (a fixed-shape
 * `vector<n>`, typed component-wise by the tensor handlers).
 *
 * This is the BROADCAST-side classification, so "scalar" here means "not lifted
 * element-wise", not "not a collection": a `tuple` branch and a `string` branch
 * are ATOMIC under broadcast — `2u` scales a tuple component-wise as one value
 * and never lifts over a string — and count on the scalar side rather than
 * disqualifying the union. Both nonetheless ENUMERATE, so an enumeration gate
 * (a big op folding its body) must ask `unionMayHoldACollection` instead.
 *
 * A `broadcastable<T>` branch is both halves at once — the operand may be the
 * scalar `T` or a list of `T` — so it contributes a
 * `list<T>` collection branch AND the scalar side. Keeping only
 * the scalar reading would let `list<T> | broadcastable<T>` type as a definite
 * list although it may hold a bare `T`.
 *
 * A value of such a type is not known to be a collection and not known to be a
 * scalar, so a gate that must decide "IS this a collection" cannot read the
 * presence of a collection branch as a yes.
 */
export function scalarOrCollectionUnionBranches(
  t: Readonly<Type>
): Type[] | undefined {
  // An alias of such a union is classified like the union it names, so a
  // valueless `j: json` (`type alias json = list<json> | integer`) carries
  // its scalar arm through the lift instead of claiming a definite list.
  t = resolveTypeAlias(t);
  if (typeof t === 'string' || t.kind !== 'union') return undefined;
  const collections: Type[] = [];
  let hasScalarBranch = false;
  const scalarSibling = unionHasGenuineScalarBranch(t);
  for (const b of t.types) {
    if (dimensionlessIndexedElement(b, undefined, scalarSibling) !== undefined)
      collections.push(b);
    else if (typeof b !== 'string' && b.kind === 'broadcastable') {
      // The collection half of `broadcastable<T>` is a tensor of any rank
      // for a numeric `T` and a plain `list<T>` otherwise
      // (`broadcastCollectionArm`, `common/type/subtype.ts`).
      collections.push(broadcastCollectionArm(b.elements));
      hasScalarBranch = true;
    } else if (isTupleShapedType(b) || b === 'string') hasScalarBranch = true;
    else if (isSubtype(b, COLLECTION_SHAPE_TYPE)) return undefined;
    else hasScalarBranch = true;
  }
  if (collections.length === 0 || !hasScalarBranch) return undefined;
  return collections;
}

/**
 * True when `t` is a UNION with at least one branch that a big op would
 * ENUMERATE rather than fold as a single term: a collection-shaped branch
 * (including the fixed shapes and the non-indexed `set`, which never
 * broadcast but do sum), a `tuple` branch, a `string` branch (a string
 * enumerates as its characters), or a `broadcastable<T>` branch, whose
 * collection half is a list of `T`.
 *
 * Such a union answers a confident `false` to `matches('collection<any>')` —
 * the scalar branch defeats the match — so a gate that reads only that match
 * takes its scalar path for an operand that may well hold a collection, and
 * commits an answer the same expression contradicts once the symbol is
 * assigned: `Sum(u)` folded to `u` for a valueless
 * `u: number | tuple<number, number>`, while `u := (1, 2)` makes the identical
 * expression `3`.
 *
 * This is deliberately WIDER than `scalarOrCollectionUnionBranches`, which
 * answers the BROADCAST-side question — where a tuple and a string are atomic
 * and a fixed shape is left to the tensor handlers.
 */
export function unionMayHoldACollection(t: Readonly<Type>): boolean {
  const resolved = resolveTypeAlias(t);
  if (typeof resolved === 'string' || resolved.kind !== 'union') return false;
  return resolved.types.some((branch) => {
    const b = resolveTypeAlias(branch);
    return (
      isTupleShapedType(b) ||
      b === 'string' ||
      (typeof b !== 'string' && b.kind === 'broadcastable') ||
      isSubtype(b, COLLECTION_SHAPE_TYPE)
    );
  });
}

/**
 * The result type of a broadcastable operator whose ONLY broadcast triggers
 * are scalar-or-collection unions — `2u` with `u` declared
 * `number | list<number>` and left valueless.
 *
 * Such an operand is not a collection: it is a symbol that may hold either a
 * scalar or a list, so typing the application as the definite `list<E>` states
 * something the very same expression contradicts once the symbol is assigned
 * (`u := 5` makes `2u` evaluate to the scalar `10`). The honest answer carries
 * the union through: the per-element result `E` unioned with `E` wrapped back
 * in each operand's collection branches, so `2u` types
 * `number | list<number>`. The declared union is carried through
 * rather than recruited into the `broadcastable<T>` family, which is reserved
 * for operands whose collection-ness is not statically visible at all.
 *
 * Returns `undefined` — leaving the definite `list<E>` typing in place — as
 * soon as any broadcasting operand is a DEFINITE collection. Paired with a
 * definite collection sibling (`Add([1, 2], u)`) every branch of the union
 * lands in that sibling's cells: the scalar branch folds into each cell and
 * the collection branch zips element-wise, so the result is a collection
 * whichever branch holds.
 */
export function loneUnionBroadcastResultType(
  operandTypes: ReadonlyArray<Type>,
  element: Type
): Type | undefined {
  const wrapped: Type[] = [];
  for (const t of operandTypes) {
    const branches = scalarOrCollectionUnionBranches(t);
    if (branches === undefined) return undefined;
    for (const b of branches) {
      // When no value of `element` is a list, `element` is the result for
      // one CELL (a leaf) of the branch. A list branch whose elements are
      // lists (`list<list<integer>>`, a matrix, a ragged
      // `list<vector<integer^1> | vector<integer^2>>`) holds its cells below
      // the first level, so the result is shaped from the structure of the
      // branch: `Sin u` with `u: integer | list<list<integer>>` is
      // `number | list<list<number>>`. One list level around the cell result
      // would not hold the nested value. An `element` that can be a list
      // (`integer | list<integer>`, the answer of a handler that types the
      // collection itself, as `Add` does) already describes one element of
      // the branch, and takes one list level. A branch of another kind
      // (`indexed_collection`, `range`) keeps its kind, with `element` as
      // its element.
      const r = resolveTypeAlias(b);
      wrapped.push(
        typeof r !== 'string' && r.kind === 'list' && cannotHoldAList(element)
          ? shapedBroadcastResultType([r], element)
          : rewrapCollectionBranch(b, element)
      );
    }
  }
  if (wrapped.length === 0) return undefined;
  return reduceType({ kind: 'union', types: [element, ...wrapped] });
}

/**
 * The type of one CELL of a broadcast over a scalar-or-list union operand: the
 * union of its scalar branches and the element types of its list branches.
 * With `u: real | signed_infinity | list<real>`, `2u` is either `2·u` for a
 * scalar `u` or `[2·u₁, 2·u₂, …]` for a list, so every value the operator
 * sees in one cell is `real | signed_infinity`. A type handler given that
 * cell type answers a narrow per-element result (`real | signed_infinity`),
 * where it answers `number` for the whole union, which is not a number type
 * (`loneUnionBroadcastResultType` then wraps the cell result).
 *
 * Only a union whose branches are extended numbers (`number`, `infinity`,
 * `nan`) or dimensionless lists of them qualifies. `undefined` otherwise,
 * in particular for a point-or-point-list union, which the arithmetic
 * handlers type branch by branch (see `broadcastLiftType`).
 */
export function scalarOrListUnionCellType(t: Readonly<Type>): Type | undefined {
  if (scalarOrCollectionUnionBranches(t) === undefined) return undefined;
  const resolved = resolveTypeAlias(t);
  if (typeof resolved === 'string' || resolved.kind !== 'union')
    return undefined;
  const isExtendedNumber = (x: Type): boolean =>
    x !== 'never' &&
    (isSubtype(x, 'number') || isSubtype(x, 'infinity') || isSubtype(x, 'nan'));
  const cells: Type[] = [];
  for (const branch of resolved.types) {
    const b = resolveTypeAlias(branch);
    const element = dimensionlessIndexedElement(b, undefined, true);
    const cell = element ?? b;
    if (!isExtendedNumber(cell)) return undefined;
    cells.push(cell);
  }
  return reduceType({ kind: 'union', types: cells });
}

/** One arm of a scalar-or-collection union operand, for an arm-by-arm
 * typing (`armwiseUnionBroadcastResultType`): the type the operator sees in
 * one cell when the value holds this arm, and how the per-cell result is
 * shaped back when the arm is a collection (`undefined` for a scalar arm). */
type UnionArm = {
  cell: Type;
  rewrap: ((element: Type) => Type) | undefined;
  /** The number of list levels `rewrap` puts around a cell, when it is more
   * than one (`2` for the cell `number` of `list<list<number>>`). */
  levels?: number;
  /** Set on the arms split from ONE collection branch's element union: the
   * elements of one list each pick their arm on their own (`[1, (1, 2)]`
   * is one `list<number | tuple<…>>`), so the answers of these arms are
   * joined BEFORE the branch is wrapped back, where the arms of a union
   * OPERAND (one value, one arm) are wrapped apart. Shared by identity. */
  group?: object;
};

/** The most levels of nested lists `collectionBranchArms` descends to find
 * the cell of a collection branch. */
const MAX_ARM_NESTING = 8;

/** The arms of a collection branch `b` whose element type is `element`: one
 * arm per arm of the element (a `missing` arm, an absent cell of the list,
 * is not an arm; it is put back by the wrap), all in one group, all wrapped
 * back as the branch. `undefined` when an arm of the element is itself a
 * collection beside another arm (`list<tuple<…> | list<integer> | integer>`):
 * the broadcast maps into that cell, so the handler's answer for the cell is
 * not the result cell, and the caller types the list by its shape
 * (`broadcastShapedResultType`, which mirrors each arm of a ragged cell).
 * An element that is one dimensionless collection is not a cell: the arms
 * are those of its element, `depth` levels down. */
function collectionBranchArms(
  b: Type,
  element: Type,
  depth = 0
): UnionArm[] | undefined {
  // Only a `missing` ARM of the element is an absent cell. A `missing` arm
  // inside a tuple component (`tuple<number | missing, number>`, a point
  // with an absent coordinate) is a present point, and stays in its cell.
  const e = resolveTypeAlias(element);
  const members =
    typeof e !== 'string' && e.kind === 'union'
      ? e.types.map((m) => resolveTypeAlias(m))
      : [e];
  const cells = members.filter((m) => m !== 'missing');
  if (
    cells.length > 1 &&
    cells.some(
      (m) => !isSubtype(m, 'string') && isSubtype(m, COLLECTION_SHAPE_TYPE)
    )
  )
    return undefined;
  const group = {};
  // An element that is `missing` and nothing else (`list<missing>`, a list
  // of absent cells) is one arm as it stands, so the branch survives: with
  // no present cell there is nothing to split, and the handler answers for
  // the absent cell as it did before the split.
  if (cells.length === 0)
    return [{ cell: e, rewrap: (r) => rewrapCollectionBranch(b, r), group }];
  const absent = cells.length < members.length;
  const wrap = (r: Type): Type =>
    rewrapCollectionBranch(
      b,
      absent ? reduceType({ kind: 'union', types: [r, 'missing'] }) : r
    );
  // An element that is itself a dimensionless collection (the `list<number>`
  // of `list<list<number>>`) is not a cell: the broadcast maps into it, so
  // the arms are those of its own element, wrapped back as both levels.
  // Without this, `Divide` typed the cell `list<number>` as a number, and
  // `p / 2` with `p: tuple<number, number> | list<list<number>>` lost a
  // level (`list<number> | tuple<…>`). The branch is not armed (the caller
  // keeps its one-cell typing) when the descent finds no cell that it can
  // count the levels to: more than `MAX_ARM_NESTING` levels (an alias
  // `type t = list<t>`), or a cell that can hold a list (the `any` of
  // `list<list>`, a `vector<2>`), whose depth is not known.
  if (cells.length === 1) {
    const inner = dimensionlessIndexedElement(cells[0]);
    if (inner !== undefined) {
      if (depth >= MAX_ARM_NESTING) return undefined;
      const innerArms = collectionBranchArms(cells[0], inner, depth + 1);
      if (
        innerArms === undefined ||
        innerArms.some((arm) => !cannotHoldAList(arm.cell))
      )
        return undefined;
      return innerArms.map((arm) => ({
        cell: arm.cell,
        rewrap: (r: Type): Type => wrap(arm.rewrap?.(r) ?? r),
        levels: (arm.levels ?? 1) + 1,
        group,
      }));
    }
  }
  // A cell that can hold a list whose length the type does not fix (the
  // `any` of a bare `list`): the broadcast maps into such a cell to a depth
  // that the type does not give, so the handler's answer for the cell is
  // not the result cell, and the branch is not armed. With
  // `p: tuple<number, number> | list`, `p / 2` is `[[1/2, 1]]` for
  // `p := [[1, 2]]`, which `list<number>` does not hold. A list of a fixed
  // shape (`vector<2>`) is a cell whose levels the caller counts.
  if (
    cells.some((c) => {
      const cr = resolveTypeAlias(c);
      if (
        typeof cr !== 'string' &&
        cr.kind === 'list' &&
        cr.dimensions != null &&
        cr.dimensions.every((d) => d >= 0)
      )
        return false;
      return !cannotHoldAList(cr);
    })
  )
    return undefined;
  // A tensor of an open rank (`tensor<real>`, a list whose `dimensions` is
  // `null`) has as many list levels as its value: its wrap, a tensor of the
  // same open rank, takes over the wrap of an arm of a fixed number of
  // levels. With `w: tensor<real>` and `p: tuple<real, real> |
  // list<list<real>>`, `w + p` is a `tensor<real>`: a list of lists would
  // not hold the value for a `w` of rank 3.
  const r = resolveTypeAlias(b);
  const levels =
    typeof r !== 'string' && r.kind === 'list' && r.dimensions === null
      ? Infinity
      : undefined;
  return cells.map((cell) => ({ cell, rewrap: wrap, group, levels }));
}

/**
 * A union of broadcast-SCALAR arms, one of them a tuple, with no collection
 * arm: the type of a symbol declared `number | tuple<number, number>` (a
 * number or a 2-D point) and left valueless, or the element of a
 * `broadcastable<number | tuple>` operand. Such an operand is typed arm by
 * arm (`armwiseUnionBroadcastResultType`): a head of point arithmetic applied
 * to its tuple arm answers a tuple, which the handler's one answer for the
 * whole union lost (`2u` is `number | tuple<number, number>`). A union with
 * a collection arm is classified by
 * `scalarOrCollectionUnionBranches` instead; a union with a `broadcastable`
 * arm is neither.
 */
export function isScalarUnionWithTupleArm(t: Readonly<Type>): boolean {
  const resolved = resolveTypeAlias(t);
  if (typeof resolved === 'string' || resolved.kind !== 'union') return false;
  let tupleArm = false;
  for (const branch of resolved.types) {
    const b = resolveTypeAlias(branch);
    if (isTupleShapedType(b)) tupleArm = true;
    else if (typeof b !== 'string' && b.kind === 'broadcastable') return false;
    else if (isSubtype(b, COLLECTION_SHAPE_TYPE)) return false;
  }
  return tupleArm;
}

/**
 * A union whose every branch is a list or an indexed collection, and at
 * least one branch has no dimensions (`list<number> | list<tuple>`,
 * `indexed_collection<number> | list<tuple^2>`): the value is one of these
 * collections, and its cells are the cells of the branch that holds. Such an
 * operand is typed arm by arm, one group of arms per branch, and a branch
 * with dimensions keeps them (`armwiseUnionBroadcastResultType`): `Sin` of a
 * list of points is a list of points, which one cell for the whole union
 * (the element of its first branch, `number`) did not describe. A union of
 * fixed shapes only (`vector<2> | vector<3>`) is not one: it is left to the
 * typing of fixed shapes (`dimensionlessIndexedElement`). Nor is a union
 * with a branch that names a union (an alias of `list<integer> | list<tuple>`):
 * `dimensionlessIndexedElement` reads only the first branch of that union.
 * Nor is a union with a branch of a rank higher than 1 (`matrix<2x2>`): the
 * arm-by-arm typing shapes a combination by one branch, which does not give
 * the rank of the other operands.
 */
export function isCollectionOnlyUnion(t: Readonly<Type>): boolean {
  const resolved = resolveTypeAlias(t);
  if (typeof resolved === 'string' || resolved.kind !== 'union') return false;
  let dimensionless = false;
  for (const branch of resolved.types) {
    const b = resolveTypeAlias(branch);
    if (typeof b !== 'string' && b.kind === 'union') return false;
    if (
      typeof b !== 'string' &&
      b.kind === 'list' &&
      b.dimensions != null &&
      b.dimensions.length !== 1
    )
      return false;
    if (dimensionlessIndexedElement(b, undefined, true) === undefined)
      return false;
    if (dimensionlessIndexedElement(b) !== undefined) dimensionless = true;
  }
  return dimensionless;
}

/** The arms of a union operand, or of a one-arm operand, for
 * `armwiseUnionBroadcastResultType`; `undefined` when the type is not armed.
 * A scalar-or-collection union is classified as
 * `scalarOrCollectionUnionBranches` classifies it, and a `broadcastable<T>`
 * arm of it is two arms, the scalar `T` and a list of `T`. A
 * union of scalar arms with a tuple arm (`isScalarUnionWithTupleArm`) is one
 * arm per branch. A type that is not a union is one arm: a tuple (the
 * element of `broadcastable<tuple<number, number>>`) or a scalar (`number`,
 * the element of a `broadcastable<number>` operand beside a union trigger).
 * A collection type is not an arm: a collection operand is typed by the
 * visible-collection lift, never arm by arm. */
function unionArms(t: Readonly<Type>): UnionArm[] | undefined {
  const resolved = resolveTypeAlias(t);
  if (typeof resolved === 'string' || resolved.kind !== 'union') {
    // A dimensionless list or indexed collection (`list<number | tuple<…>>`;
    // a `broadcastable<E>` operand that holds a list now, read as `list<E>`)
    // is one arm per arm of its element, each shaped back as the list.
    const element = dimensionlessIndexedElement(resolved);
    if (element !== undefined) return collectionBranchArms(resolved, element);
    if (isSubtype(resolved, COLLECTION_SHAPE_TYPE)) return undefined;
    return [{ cell: resolved, rewrap: undefined }];
  }
  const collectionOnly = isCollectionOnlyUnion(resolved);
  if (
    scalarOrCollectionUnionBranches(resolved) === undefined &&
    !isScalarUnionWithTupleArm(resolved) &&
    !collectionOnly
  )
    return undefined;
  // A branch with dimensions is an arm of its own beside a genuine scalar
  // branch, or beside the other branches of a union of collections
  // (`isCollectionOnlyUnion`).
  const inUnion = unionHasGenuineScalarBranch(resolved) || collectionOnly;
  const arms: UnionArm[] = [];
  for (const branch of resolved.types) {
    const b = resolveTypeAlias(branch);
    const element = dimensionlessIndexedElement(b, undefined, inUnion);
    if (element !== undefined) {
      const branchArms = collectionBranchArms(b, element);
      if (branchArms === undefined) return undefined;
      arms.push(...branchArms);
    } else if (typeof b !== 'string' && b.kind === 'broadcastable') {
      arms.push({ cell: b.elements, rewrap: undefined });
      arms.push({
        cell: b.elements,
        // The collection half of `broadcastable<T>`: a tensor of any rank
        // for a result that cannot be a list (a number, a boolean, a
        // tuple), a plain list otherwise (`broadcastCollectionArm`,
        // `common/type/subtype.ts`).
        rewrap: (e) => broadcastCollectionArm(e),
      });
    } else arms.push({ cell: b, rewrap: undefined });
  }
  return arms;
}

/** Whether `armwiseUnionBroadcastResultType` can type an operand of type
 * `t` arm by arm: see `unionArms`. */
export function isArmedOperandType(t: Readonly<Type>): boolean {
  return unionArms(t) !== undefined;
}

/** The most arm combinations `armwiseUnionBroadcastResultType` types: each
 * combination is one call of the type handler. Beyond it the caller keeps
 * its one-cell typing. Two operands of the Desmos parameter shape (a
 * number, a list of numbers, a 2-D point or a 3-D point: four arms each)
 * are sixteen combinations. */
const MAX_UNION_ARM_COMBINATIONS = 64;

/**
 * The result type of a broadcastable operator whose ONLY broadcast triggers
 * are scalar-or-collection unions, typed ARM BY ARM: the type handler is
 * called once per combination of arms, with each trigger typed as the cell
 * of its arm (the arm itself for a scalar arm, the element type for a list
 * arm), and the answer is wrapped back in the list arm's collection kind
 * when a list arm was taken. The result is the union of these answers.
 *
 * `loneUnionBroadcastResultType` types such an operand set from ONE cell,
 * the union of every arm's cell, and wraps that one answer in each list
 * arm. That is exact when every arm's cell is a number
 * (`scalarOrListUnionCellType`): the handler's answer is then one number
 * type. It is not when a scalar arm is a tuple: the arithmetic handlers
 * type a tuple-bearing cell arm by arm and answer a union, so the wrap put a
 * list around an answer that was already the lifted union, and a symbol
 * declared `tuple<number, number> | list<number>` typed `2V` as
 * `list<list<number> | tuple<…>> | list<number> | tuple<…>`; each further
 * operator added a list level (`b - c` over two symbols declared
 * `number | list<number> | tuple<number, number> | tuple<number, number,
 * number>`, the shape of a Desmos parameter that may hold a number, a point
 * or a list of either, nested three deep). Typed arm by arm, `2V` is
 * `list<number> | tuple<number, number>` and `b - c` keeps one list level.
 *
 * `operandTypes[i]` is the type of trigger `i`, or `undefined` for an
 * operand that is not a trigger (a number literal, a declared scalar): that
 * operand is described to the handler as for the main call. `cellResult`
 * calls the handler with the cells (`abstractCellResult` of
 * `broadcastLiftType`). `undefined` when some trigger is not a
 * scalar-or-collection union, when the combinations exceed
 * `MAX_UNION_ARM_COMBINATIONS`, or when the handler declines a combination:
 * the caller then keeps its one-cell typing. A combination the handler
 * answers `error` or `never` for (a point beside a number under `Add`,
 * which boxing rejects) contributes no arm: the value never holds it. When
 * every combination is such an answer, the application is `error`.
 *
 * A tuple arm is a cell of its own, and the handler's answer for it stands
 * as it is: an operator whose handler types a tuple operand (`Add`,
 * `Multiply`, `Divide`: the `'tuples'` broadcast exemption) answers a point,
 * and any other operator refuses a tuple (no function maps over a tuple).
 */
export function armwiseUnionBroadcastResultType(
  operandTypes: ReadonlyArray<Type | undefined>,
  cellResult: (cells: ReadonlyArray<Type | undefined>) => Type | undefined
): Type | undefined {
  const armsPerOperand: (UnionArm[] | undefined)[] = [];
  let combinations = 1;
  for (const t of operandTypes) {
    if (t === undefined) {
      armsPerOperand.push(undefined);
      continue;
    }
    const arms = unionArms(t);
    if (arms === undefined) return undefined;
    combinations *= arms.length;
    if (combinations > MAX_UNION_ARM_COMBINATIONS) return undefined;
    armsPerOperand.push(arms);
  }
  if (armsPerOperand.every((a) => a === undefined)) return undefined;
  const results: Type[] = [];
  // The answers of the combinations that differ only in GROUPED arms (the
  // arms of one collection branch's element), keyed by the other arms
  // chosen: the elements of one list pick their arms on their own, so these
  // answers are one element type, joined before the wrap.
  const grouped = new Map<
    string,
    { rewrap: (e: Type) => Type; types: Type[] }
  >();
  let rejected = 0;
  const cells: (Type | undefined)[] = operandTypes.map(() => undefined);
  const chosen: string[] = [];
  const visit = (
    i: number,
    rewrap: UnionArm['rewrap'],
    levels: number
  ): boolean => {
    if (i === operandTypes.length) {
      // An arm of more than one list level beside a cell that can hold a
      // list (`list<vector<2>>` read as the cell `vector<2>`): the levels of
      // the two operands do not line up, and the wrap of the deeper arm
      // would put the shaped answer one level too deep. Not armed.
      if (
        levels > 1 &&
        cells.some((c) => c !== undefined && !cannotHoldAList(c))
      )
        return false;
      const r0 = cellResult(cells);
      if (r0 === undefined) return false;
      const r = r0;
      if (r === 'never' || r === 'error') {
        rejected += 1;
        return true;
      }
      if (rewrap === undefined) results.push(r);
      else {
        const key = chosen.join('|');
        const entry = grouped.get(key);
        if (entry === undefined) grouped.set(key, { rewrap, types: [r] });
        else entry.types.push(r);
      }
      return true;
    }
    const arms = armsPerOperand[i];
    if (arms === undefined) return visit(i + 1, rewrap, levels);
    for (let j = 0; j < arms.length; j += 1) {
      const arm = arms[j];
      cells[i] = arm.cell;
      // A grouped arm is keyed by its group (one key for all the arms of
      // that element, and a different key for each collection branch of the
      // operand, so two list branches are not merged under the first one's
      // wrap); any other arm by its index.
      chosen[i] =
        arm.group === undefined
          ? `${i}:${j}`
          : `${i}:g${arms.findIndex((a) => a.group === arm.group)}`;
      // The first list arm taken gives the result its collection kind: two
      // list arms zip into one collection. A deeper list arm takes over
      // (`[1, 2] + [[1, 2], [3, 4]]` is a list of lists).
      const armLevels = arm.rewrap === undefined ? 0 : (arm.levels ?? 1);
      const takes = armLevels > levels;
      if (
        !visit(i + 1, takes ? arm.rewrap : rewrap, takes ? armLevels : levels)
      )
        return false;
    }
    cells[i] = undefined;
    chosen[i] = '';
    return true;
  };
  if (!visit(0, undefined, 0)) return undefined;
  for (const { rewrap, types } of grouped.values())
    results.push(rewrap(reduceType({ kind: 'union', types })));
  if (results.length === 0) return rejected > 0 ? 'error' : undefined;
  return reduceType({ kind: 'union', types: results });
}

/** The options of {@link isPossiblyCollectionTyped}. */
export type PossiblyCollectionTypedOptions = {
  /** `false` reads a symbol declared `any` or `value` as a scalar, and a
   * library element-wise application over scalars with it (the compiled
   * lanes; see the function's comment). */
  declaredSymbols?: boolean;
  /** The memo of one call's walk through library applications, keyed by
   * expression (a DAG is walked once per node). Set by the function. */
  seen?: Map<Expression, boolean>;
};

/**
 * Is `expr` a `Block` local whose type is a top type, so that it may hold a
 * list (`blockLocalTypeMayHoldList`)? A `Block` creates such a binding for a
 * `let` or for an assignment that introduces a local (`_blockLocal`).
 *
 * An iteration variable whose type is fixed to `unknown` by the collection
 * that supplies its values is read as such a local too
 * (`isOpenIterationVariable`, set by `canonicalLoopLike`).
 * A parameter of a function literal that the body assigns, with no type
 * annotation, is read as such a local too (`isAssignedParameter`): its type
 * is `unknown` for good (the canonical `Function`, `function-utils.ts`), and
 * the assignment can give it a list (`x ↦ Block(Assign(x, [0, 0]), K(x))`).
 *
 * A global with an assigned value, a free variable and any other parameter
 * are not locals, and are read by the rules of `isPossiblyCollectionTyped`.
 */
export function isTopTypedBlockLocal(expr: Expression): boolean {
  if (!isSymbol(expr)) return false;
  const def = expr.valueDefinition;
  if (def === undefined) return false;
  if (def._blockLocal === true || isOpenIterationVariable(def))
    return blockLocalTypeMayHoldList(
      expr.type.type,
      def._fixedInitializationType === true
    );
  return (
    isAssignedParameter(def) && resolveTypeAlias(expr.type.type) === 'unknown'
  );
}

/**
 * True when `expr`'s collection-ness is **not statically visible**, so an
 * element-wise numeric operator (`Add`/`Multiply`) over it must produce a
 * `broadcastable<T>` result — the operand might broadcast at runtime (a
 * list-returning call) or stay scalar. The three triggering shapes are:
 *
 * - an **application** (function expression) with a top type
 *   (`unknown`/`any`/`value`) — a call whose collection-ness is entirely
 *   unknown (e.g. an undeclared function call `h(x)`);
 * - an already-`broadcastable<…>` type — propagation through nested arithmetic
 *   (`Add(Multiply(2, h(x)), -1)`), including a symbol *declared*
 *   `broadcastable<…>`; or
 * - a **union with a `broadcastable<…>` branch** (`number |
 *   broadcastable<number>`) — the operand may hold the collection half of
 *   the lift at runtime, so the scalar reading is not safe. A union whose
 *   collection branch is statically visible (`number | list<number>`) is
 *   NOT this predicate's case: the dedicated union lift
 *   (`scalarOrCollectionUnionBranches`) already types it per branch, more
 *   precisely than a `broadcastable` wrapper could.
 *
 * A bare **symbol** with a top type is admitted only when the user DECLARED
 * it `any` or `value` (user decision 2026-10-17, Tycho ledger row 379): such
 * a symbol is never refined by inference, and its value may be a list, a
 * point or a matrix (`2·(1, 2, 3)` evaluates to `(2, 4, 6)`), so an
 * element-wise operator over it answers the symbol's own type (the lift
 * reduces `broadcastable<any>` to `any`). An undeclared symbol is EXCLUDED:
 * it types `unknown` only until the surrounding arithmetic's
 * `checkNumericArgs` infers it scalar-numeric, so treating it as
 * possibly-a-collection would be order-dependent (`2x` on a cold engine would
 * type `broadcastable<number>` while a warm one gives `number`) and would
 * mis-route the invisible-operator multiply-vs-Tuple gate (`6n`,
 * `(abc)(xyz)`). An application's top-typed result is never refined by
 * inference, so it genuinely may resolve to a collection at runtime. The
 * predicate also excludes an inferred-`number` symbol: `Add(2, x)` stays
 * `number` and `Multiply(2, x)` stays `number` (see the "non-interference
 * with scalars" pins in `list-broadcast-typing.test.ts`). Statically-visible
 * collection/tuple/tensor operands are handled by the dedicated branches that
 * fire before this predicate is consulted.
 *
 * `options.declaredSymbols: false` restores the scalar reading of a declared
 * `any`/`value` symbol, and reads a top-typed application of a LIBRARY
 * element-wise operator through its operands (`2a + 1` with `a: any` is
 * typed `any` because `a` is, and is read as a scalar here). The compiled
 * lanes pass it: compiled code reads such a symbol as a scalar (`Abs(z)`
 * with `z: any` compiles to `_SYS.absAny(z)`, not to a broadcast of it), and
 * a consumer that declares every parameter `any` would otherwise pay a
 * broadcast wrapper at every arithmetic site. A call of a user function
 * typed `any` keeps its reading: its body may build a list.
 *
 * A top-typed SELECTION (`If`, `Which`) is as collection-shaped as its arms:
 * its value is the value of one arm, and its type is `unknown` as soon as
 * one arm is an undeclared symbol (the `If` type handler does not drop an
 * `unknown` branch from the join). So `If(d < 0, a, 5)` with an undeclared
 * `a` is read through its arms, `a` and `5`, as the bare `a` would be, and
 * `If(d < 0, a, 5) + z` still compiles.
 */
export function isPossiblyCollectionTyped(
  expr: Expression,
  options?: PossiblyCollectionTypedOptions
): boolean {
  // Resolve a transparent alias BEFORE the top-type test, so an alias whose
  // body is a top type takes the application check like the bare spelling.
  // An application typed by a top type beside absence markers only
  // (`missing | unknown`, an index into a `list<unknown>`) is read as that
  // top type (`topTypeBesideAbsence`): its present value may be a list.
  const resolved = resolveTypeAlias(expr.type.type);
  const t =
    (isFunction(expr) ? topTypeBesideAbsence(resolved) : undefined) ?? resolved;
  // A `Block` local is read by the value assigned to it, also with
  // `declaredSymbols: false`: no host passes the value of a local.
  if (isTopTypedBlockLocal(expr)) return true;
  if ((t === 'any' || t === 'value') && isSymbol(expr))
    return (
      options?.declaredSymbols !== false &&
      expr.valueDefinition !== undefined &&
      expr.valueDefinition.inferredType !== true
    );
  if (
    (t === 'any' || t === 'value') &&
    options?.declaredSymbols === false &&
    isLibraryBroadcastableApplication(expr)
  ) {
    // The walk is memoized per call: the operands form a DAG (a shared
    // subexpression is one node reached from several parents), and without
    // the memo a chain `t₀ = a, tₙ = Beta(tₙ₋₁, tₙ₋₁)` was walked once per
    // path, which is exponential in its depth.
    const seen = options.seen ?? new Map<Expression, boolean>();
    const memo = seen.get(expr);
    if (memo !== undefined) return memo;
    const withSeen =
      options.seen === undefined ? { ...options, seen } : options;
    const result = expr.ops.some(
      (op) =>
        op.type.matches(COLLECTION_SHAPE_TYPE) ||
        unionMayHoldACollection(op.type.type) ||
        isPossiblyCollectionTyped(op, withSeen)
    );
    seen.set(expr, result);
    return result;
  }
  if (t === 'unknown' || t === 'any' || t === 'value') {
    if (!isFunction(expr)) return false;
    const arms = selectionArms(expr);
    return (
      arms === undefined ||
      arms.some((arm) => selectionArmMayBeCollection(arm, options))
    );
  }
  if (typeof t === 'string') return false;
  if (t.kind === 'broadcastable') return true;
  // The open form `R | tuple | list<R | tuple | list<any>>` (`openDepthScalarArms`)
  // is the type of an element-wise application over an operand of type
  // `unknown`. Like a `broadcastable<R>`, its value is a scalar or a
  // collection that only the run-time value decides.
  if (openDepthScalarArms(t) !== undefined) return true;
  // A `broadcastable<…>` branch inside a union hides its collection-ness the
  // same way a bare `broadcastable<…>` does: a valueless `b: number |
  // broadcastable<number>` may hold a list at runtime, so `2b` typed as a
  // plain scalar was a lie (the enumeration side was already honest —
  // `Sum(b)` stays inert through `unionMayHoldACollection`). Only the
  // `broadcastable` branches count here: a statically-visible collection
  // branch (`number | list<number>`) is typed per branch by the dedicated
  // union lift instead, which is the sharper answer.
  if (t.kind !== 'union') return false;
  return t.types.some((branch) => {
    const b = resolveTypeAlias(branch);
    return typeof b !== 'string' && b.kind === 'broadcastable';
  });
}

/** An application of a `broadcastable` operator bound in the engine's
 * system scope (a library operator such as `Add`, `Sin` or `Abs`, not a
 * user function or a replaced library operator): its value over scalar
 * operands is a scalar, whatever its static type says. */
function isLibraryBroadcastableApplication(
  expr: Expression
): expr is Expression & FunctionInterface {
  if (!isFunction(expr)) return false;
  const def = expr.operatorDefinition;
  if (def === undefined || !def._mapsEveryOperand) return false;
  const engine = expr.engine;
  if (engine._customLibraryOperators.has(expr.operator)) return false;
  const binding = engine.contextStack[0]?.lexicalScope.bindings.get(
    expr.operator
  );
  return (
    binding !== undefined && 'operator' in binding && binding.operator === def
  );
}

/** True when an arm of a top-typed selection may be a collection: an arm
 * that IS one (a list literal, a symbol declared `list<number>`), an arm
 * whose type is a union with a collection member (`number | list<number>`),
 * or an arm that is possibly a collection by the rule of
 * `isPossiblyCollectionTyped` (a top-typed application, a symbol declared
 * `any` or `value`, a `broadcastable` type). An undeclared top-typed symbol
 * is excluded, as that rule excludes it. */
function selectionArmMayBeCollection(
  arm: Expression,
  options?: PossiblyCollectionTypedOptions
): boolean {
  if (arm.isCollection || arm.type.matches(COLLECTION_SHAPE_TYPE)) return true;
  if (unionMayHoldACollection(arm.type.type)) return true;
  return isPossiblyCollectionTyped(arm, options);
}

/** The arms of a selection, or `undefined` when `expr` is not one: the two
 * branches of an `If` (`If(c, a, b)`), and the values of a `Which`
 * (`Which(c1, v1, c2, v2, …)`), which are its operands at the odd positions. */
function selectionArms(
  expr: Expression & FunctionInterface
): ReadonlyArray<Expression> | undefined {
  if (expr.operator === 'If') return expr.ops.slice(1, 3);
  if (expr.operator === 'Which') return expr.ops.filter((_, i) => i % 2 === 1);
  return undefined;
}

/**
 * True when `expr` is **definitely collection-shaped but carries no value
 * yet**: a symbol declared `list<number>`/`vector<2>` that has not been
 * assigned, or an application whose head returns a collection (`L(1)` under
 * `L: (number) -> vector<2>`).
 *
 * `isCollection` answers a CAPABILITY question — "can I enumerate this NOW" —
 * and is `false` for such an operand because there is nothing to walk. A site
 * that uses `isCollection` to ask the different question "is this operand
 * collection-SHAPED" therefore takes its scalar path for an operand that is
 * not a scalar, and commits an answer that the same expression contradicts
 * once the symbol is assigned. Reducing `Sum(L)` to `L`, promoting `L` to the
 * singleton `Set(L)` inside a `Union`, and excluding nothing for a `SetMinus`
 * whose exclusion operand is `L` are all that mistake.
 *
 * The test is `type.matches('collection')` — the type DEFINITELY is a
 * collection — not `typesOverlap(…, 'collection')`, which would also catch a
 * top-typed (`unknown`/`any`) operand. Widening that far reclassifies every
 * undeclared symbol and is a different, much larger change; the narrow test is
 * the one the comparison operators (`undecidedCollectionComparison`,
 * `library/relational-operator.ts`) and the compiled paths already use, so
 * this keeps one convention across the interpreter and the emitters.
 *
 * A caller that also wants the possibly-collection operands should spell it
 * `isValuelessCollectionTyped(x) || isPossiblyCollectionTyped(x)`.
 */
export function isValuelessCollectionTyped(expr: Expression): boolean {
  return !expr.isCollection && expr.type.matches(COLLECTION_SHAPE_TYPE);
}

/**
 * True when `expr` is provably a **scalar** number — a subtype of `number`
 * that is not a numeric tuple — established by one of three shapes:
 *
 * - a number **literal**; or
 * - a **symbol** with an explicitly DECLARED (non-inferred) number type; or
 * - a **function call** whose operator has a declared (non-inferred) numeric
 *   result.
 *
 * The `isSubtype(…, 'number')` gate already excludes list-broadcast results:
 * a broadcastable operator over a finite indexed collection (e.g.
 * `Multiply([0,0,1], x)`) is now honestly typed `list<…>` / `vector<n>` (see
 * `docs/COLLECTIONS-MODEL.md`), so it is not a
 * subtype of `number` and never reaches the function-call clause.
 *
 * Everything else stays symbolic (the guards defer to evaluation). Inferred
 * types are deliberately treated as *not* proof: a symbol or user function
 * whose numeric type was merely *inferred* from earlier use might still turn
 * out to be a tuple (Desmos forward references make this common).
 */
export function isDeclaredScalarNumber(expr: Expression): boolean {
  if (isNumericTuple(expr)) return false;
  if (!isSubtype(expr.type.type, 'number')) return false;

  // A number literal is unconditionally a provable scalar.
  if (isNumber(expr)) return true;

  // A symbol counts only when its number type was explicitly declared, not
  // merely inferred from earlier use.
  // A free name (`binding-unit.ts`) has a type from the requirements of its
  // unit, which is inferred (`hasInferredNameType()`).
  if (isSymbol(expr)) return !hasInferredNameType(expr);

  // A function call counts only when its operator has a declared (non-inferred)
  // numeric result. A genuinely scalar-typed call (e.g. `Length([1,2])`)
  // qualifies even with a collection operand; a list-broadcast call is already
  // excluded by the `isSubtype(…, 'number')` gate above (its type is `list<…>`).
  if (isFunction(expr)) {
    const opDef = expr.operatorDefinition;
    if (opDef) return !opDef.inferredSignature;

    // A head declared with a function TYPE rather than a signature —
    // `ce.declare('H', '(number) -> number')` — carries a VALUE definition, so
    // there is no operator definition to consult. The declaration is proof
    // just the same; a function type merely INFERRED from earlier use
    // (`inferredType`) is not, matching the `inferredSignature` rule above.
    // Read the definition this call was BOUND to, not a fresh lookup of the
    // name: `_bind()` resolves the head through `lookupApplicable`, which can
    // walk past an inner non-applicable shadow, and the call may carry its own
    // local scope. Re-resolving in the engine's current scope could read
    // `inferredType` off a different binding entirely.
    const valueDef = expr.valueDefinition;
    return valueDef !== undefined && !valueDef.inferredType;
  }

  return false;
}

/**
 * Is `expr` PROVABLY a scalar number — proof enough to REJECT a sum of it
 * with a tuple at canonicalization, where the error is baked into the
 * expression for good?
 *
 * `isDeclaredScalarNumber` is the typing-grade reading: a call whose operator
 * declares a numeric result counts, whatever its operands, which is what the
 * `Multiply` type handler wants when it combines a scalar factor's tier into
 * a tuple's component types (an inferred tier there is harmless — if the
 * inference is later retracted the product is invalid anyway). Rejection
 * needs more. A BROADCASTABLE operator maps over a tuple operand
 * component-wise (`Negate((1, 2))` is `(-1, -2)`, `2·(1, 2)` is `(2, 4)`),
 * so its declared `number` result describes only the scalar reading, and the
 * call is proven scalar exactly when every operand is. `Negate(q)` with `q`
 * an untyped function-literal parameter is not: rejecting `-q + (1, 2)` at
 * boxing committed `q` to a number on evidence the enclosing sum contradicts,
 * while `q + (1, 2)` stayed symbolic and bound (Tycho item 241).
 */
export function isProvablyScalarNumber(expr: Expression): boolean {
  return isProvablyScalarNumberIn(expr, new Set());
}

/** The walk of `isProvablyScalarNumber()`. `seen` holds the nodes already
 * walked: a false answer ends the whole walk, so each of them gave true, and
 * a node shared by several operands is walked once. */
function isProvablyScalarNumberIn(
  expr: Expression,
  seen: Set<Expression>
): boolean {
  if (seen.has(expr)) return true;
  if (!isDeclaredScalarNumber(expr)) return false;
  if (isFunction(expr) && expr.operatorDefinition?._mapsEveryOperand) {
    seen.add(expr);
    return expr.ops.every((op) => isProvablyScalarNumberIn(op, seen));
  }
  return true;
}

/**
 * Is `expr` PROVABLY a non-empty list of scalar numbers — proof enough to
 * REJECT a sum of it with a point at canonicalization?
 *
 * A sum of a point and a list broadcasts the point over the elements, so
 * `(0, 1) + [10, 20, 30]` is `[(0,1) + 10, (0,1) + 20, (0,1) + 30]`, and
 * each element is the `tuple + number` mistake `canonicalAdd` rejects. Desmos
 * rejects the whole sum ("Cannot add a point and a list of numbers"), also
 * when the list or the point is restricted.
 *
 * Recognized: a `List` literal whose every element is a provable scalar
 * (`isProvablyScalarNumber`), the same list restricted by a condition
 * (`If(c, [10, 20, 30])`: an absent element is `Missing`, and a present one
 * is a number), and a symbol whose DECLARED (not inferred) type, without its
 * absence arm, is a list of numbers. Anything else — an unknown-typed operand,
 * a list of points, a list whose element type was only inferred — is not
 * proof.
 *
 * A list of rows of numbers counts too: a `List` literal whose every element
 * is a provable scalar or a provable list of numbers (`[[1, 2], [3]]`), and a
 * symbol declared `list<list<number>>`. Arithmetic maps over the rows to each
 * number, so a point (or a list of points) beside such a list makes every
 * element of the sum the `tuple + number` mistake, as with a flat list.
 */
export function isProvablyNumberList(expr: Expression): boolean {
  if (isFunction(expr, 'List'))
    return (
      expr.nops > 0 &&
      expr.ops.every(
        (op) => isProvablyScalarNumber(op) || isProvablyNumberList(op)
      )
    );
  const restriction = restrictionParts(expr);
  if (restriction !== undefined) return isProvablyNumberList(restriction.value);
  // The negation of a list of numbers is a list of numbers. A difference is
  // canonicalized to a sum with the negated subtrahend, so without this
  // `(1, 2) - [1, 2]` was not rejected while `(1, 2) + [1, 2]` was.
  if (isFunction(expr, 'Negate')) return isProvablyNumberList(expr.op1);
  if (isSymbol(expr)) {
    const def = expr.valueDefinition;
    if (def === undefined || def.inferredType) return false;
    return isNumberListType(
      stripMissingFromType(resolveTypeAlias(expr.type.type))
    );
  }
  return false;
}

/** True when `t` is a list whose elements are numbers, or lists (at any
 * depth) whose elements are numbers. An element type `never` (the empty
 * list) is not a list of numbers.
 *
 * A recursive alias such as `R = list<R>` resolves its element type to the
 * same list type again. `visited` holds the list types met on the current
 * descent, and a list type met a second time is not proof (it holds no
 * number at any depth), so the walk stops there instead of overflowing the
 * stack. */
function isNumberListType(t: Type, visited?: Set<Type>): boolean {
  if (typeof t === 'string' || t.kind !== 'list') return false;
  if (visited?.has(t)) return false;
  const el = resolveTypeAlias(t.elements);
  if (el === 'never') return false;
  if (isSubtype(el, 'number')) return true;
  visited ??= new Set();
  visited.add(t);
  return isNumberListType(el, visited);
}

/**
 * Is `expr` PROVABLY a number or a list of numbers, without saying which —
 * proof enough to REJECT a sum of it with a point at canonicalization?
 *
 * Recognized: a symbol whose DECLARED (not inferred) type, without its
 * absence arm, is a union whose every arm is a number or a list of numbers,
 * with at least one list arm (`u: number | list<number>`), and the negation
 * of such an operand. A point plus a number is an `incompatible-type` error,
 * and so is a point plus a list of numbers (`isProvablyNumberList`), so the
 * sum is an error whichever arm the value holds. The definite cases are
 * `isProvablyScalarNumber` and `isProvablyNumberList`.
 */
export function isProvablyNumberOrNumberList(expr: Expression): boolean {
  if (isFunction(expr, 'Negate')) return isProvablyNumberOrNumberList(expr.op1);
  if (!isSymbol(expr)) return false;
  const def = expr.valueDefinition;
  if (def === undefined || def.inferredType) return false;
  const t = resolveTypeAlias(
    stripMissingFromType(resolveTypeAlias(expr.type.type))
  );
  if (typeof t === 'string' || t.kind !== 'union') return false;
  let list = false;
  for (const arm0 of t.types) {
    const arm = resolveTypeAlias(arm0);
    if (arm === 'never') return false;
    if (typeof arm !== 'string' && arm.kind === 'list') {
      const el = resolveTypeAlias(arm.elements);
      if (el === 'never' || !isSubtype(el, 'number')) return false;
      list = true;
      continue;
    }
    if (!isSubtype(arm, 'number')) return false;
  }
  return list;
}

/**
 * The shape of `expr` (its dimensions, outermost first) when its type proves
 * it: a `List` literal, a symbol whose type is declared, not inferred, the
 * negation of such an operand, or its product with provable scalar numbers
 * (`2q`, `isProvablyScalarNumber`). A product of two lists is not read: it
 * can be a matrix product. The type must be a list type with dimensions
 * (`list<real^2>`, `matrix<real^(2x3)>`); a dimension of unknown size
 * (`matrix<real^(2x?)>`) is `-1`, and is not compared. Otherwise
 * `undefined`: `list<real>` has no length, an inferred type can change at the
 * next assignment, and a union (`real | list<real^2>`, or the
 * `missing | list<real^2>` of a restricted list) has values that are not
 * lists. The empty `List` literal has the shape `[0]`, although its type
 * states no length.
 *
 * `List`, `Negate` and `Multiply` are read only when they are the library
 * operators (`isLibraryOperator`): a user function of that name need not keep
 * the shape of its operand.
 *
 * A declared type is read as fixed, as `isProvablyScalarNumber` reads it: a
 * sum built before a change of the declared type of its symbol keeps its
 * error.
 *
 * `memo` holds the answer of each `Negate` and `Multiply` node already read
 * (`null` for no shape), so a factor shared by several operands is read
 * once, not once per path.
 */
function provenListShape(
  expr: Expression,
  memo: Map<Expression, readonly number[] | null>
): readonly number[] | undefined {
  if (
    isFunction(expr) &&
    (expr.operator === 'Negate' || expr.operator === 'Multiply')
  ) {
    const known = memo.get(expr);
    if (known !== undefined) return known ?? undefined;
    const shape = provenProductShape(expr, memo);
    memo.set(expr, shape ?? null);
    return shape;
  }
  return provenOperandShape(expr);
}

/** The shape of a `Negate` or a `Multiply` (`provenListShape()`). */
function provenProductShape(
  expr: Expression & FunctionInterface,
  memo: Map<Expression, readonly number[] | null>
): readonly number[] | undefined {
  if (!isLibraryOperator(expr)) return undefined;
  if (expr.operator === 'Negate') return provenListShape(expr.op1, memo);
  // The factor with a shape is found first: a type that proves a shape is
  // not a number type, so it is the one factor that is not provably scalar.
  // The other factors are walked only when there is one, which a product of
  // numbers (`sin(A)·cos(A)`, with `A` a large tree) does not have.
  let shape: readonly number[] | undefined;
  let index = -1;
  for (const [i, op] of expr.ops.entries()) {
    const s = provenListShape(op, memo);
    if (s === undefined) continue;
    if (shape !== undefined) return undefined;
    shape = s;
    index = i;
  }
  if (shape === undefined) return undefined;
  return expr.ops.every((op, i) => i === index || isProvablyScalarNumber(op))
    ? shape
    : undefined;
}

/** The shape of an operand that is not a `Negate` or a `Multiply`
 * (`provenListShape()`). */
function provenOperandShape(expr: Expression): readonly number[] | undefined {
  if (isFunction(expr)) {
    if (!isLibraryOperator(expr)) return undefined;
    if (expr.operator !== 'List') return undefined;
    if (expr.nops === 0) return [0];
  } else if (isSymbol(expr)) {
    if (expr.valueDefinition === undefined || hasInferredNameType(expr))
      return undefined;
  } else return undefined;
  const t = resolveTypeAlias(expr.type.type);
  if (typeof t === 'string' || t.kind !== 'list' || !t.dimensions)
    return undefined;
  if (t.dimensions.length === 0) return undefined;
  return t.dimensions;
}

/**
 * The `incompatible-dimensions` error of an element-wise sum whose operand
 * shapes are proven different by their types (`provenListShape`), or
 * `undefined`. Two shapes agree when one is a prefix of the other: the sum
 * adds element `i` of a vector to row `i` of a matrix, so
 * `[1, 2] + [[1, 2, 3], [4, 5, 6]]` is valid. Shapes that differ on a common
 * axis (`[2]` and `[3]`, `[3]` and `[2, 2]`, `[2, 2]` and `[2, 3]`) have no
 * sum, and the evaluation gives the same error. An axis of unknown size is
 * not compared: `matrix<real^(2x?)>` and `matrix<real^(3x?)>` differ on the
 * first axis. The message has the form of the evaluation's: `2 vs 3`,
 * `2x2 vs 2x3`, with `?` for an axis of unknown size.
 *
 * Each axis keeps the first known size and the shape that gave it, so the
 * check is linear in the number of operands.
 */
export function provenShapeMismatch(
  ce: Expression['engine'],
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  const sizes: number[] = [];
  const sources: (readonly number[])[] = [];
  const show = (shape: readonly number[]): string =>
    shape.map((n) => (n < 0 ? '?' : `${n}`)).join('x');
  const memo = new Map<Expression, readonly number[] | null>();
  for (const op of ops) {
    const shape = provenListShape(op, memo);
    if (shape === undefined) continue;
    for (let j = 0; j < shape.length; j++) {
      const n = shape[j];
      if (n < 0) continue;
      if (sizes[j] === undefined) {
        sizes[j] = n;
        sources[j] = shape;
      } else if (sizes[j] !== n)
        return ce.error(
          'incompatible-dimensions',
          `${show(sources[j])} vs ${show(shape)}`
        );
    }
  }
  return undefined;
}

/**
 * Is `x` an operand that makes an application ELEMENT-WISE, read from its
 * TYPE rather than its value — so the answer is known before the operand is
 * evaluated, and a `list<boolean>`-typed call, a symbol bound to a list, and a
 * literal list all answer the same way (as does a declared but still
 * valueless `list<T>` symbol). A tuple is not a collection, so it is not
 * collection-shaped. An `unknown`/`any`-typed operand (an undeclared
 * function call) is NOT collection-shaped: `unknown` does not match
 * `collection`.
 *
 * Used by the short-circuit operators (`And`/`Or`/`Nand`/`Nor`/`Implies` in
 * `library/logic.ts`, the relational chains in
 * `library/relational-operator.ts`) to decide, before evaluating anything,
 * whether the application is element-wise — in which case every operand is
 * evaluated once and the result is a list — or scalar, in which case
 * evaluation stops at the first deciding operand.
 */
export function isCollectionShaped(x: Expression): boolean {
  return x.type.matches(COLLECTION_SHAPE_TYPE);
}

/**
 * True when the value of `x` is a collection by its type, or by its structure:
 * the application of an element-wise library operator to such an operand. The
 * type of `x * [5, 6]` with `x: any` is `any`, and so is the type of its sine,
 * but the value of both is a list.
 *
 * An operand typed `any` or `unknown` is not enough: `sin(f(x))` with `f`
 * undeclared is a scalar in almost every program. A string operand is not
 * enough either: an element-wise operator reads it whole, so `Symbol("x1")` is
 * not a list. Only its type is read, not the value of a symbol (`isTextAtom()`),
 * which can call a function of the host.
 */
export function isListValued(x: Expression): boolean {
  // A shared operand is visited once.
  let seen: Set<Expression> | undefined;
  const visit = (e: Expression): boolean => {
    if (e.type.facts.collection === false) return false;
    if (isCollectionShaped(e)) return true;
    if (!isFunction(e) || seen?.has(e) || !isLibraryOperator(e)) return false;
    seen ??= new Set();
    seen.add(e);
    return e.ops.some(
      (op, i) => mapsElementsOf(e, i) && !op.type.matches('string') && visit(op)
    );
  };
  return visit(x);
}

/**
 * True when `x` is a collection by its type and has no collection value yet
 * (`L` or `L + 1` with `L: list<real>`). A zero times such an operand keeps the
 * operand: `0·L` is a list of zeros of the length of `L`, and the length is
 * known only when `L` has a value.
 *
 * `isUnresolvedCollectionOperand()` alone is too wide for this decision. It also
 * accepts a type that only may hold a collection: `Sin(f(x))` with `f` undeclared
 * has a union type with a list member, and is a scalar in almost every program.
 * There a false positive of that test only holds a broadcast. Here it would stop
 * `sin(f(x)) - sin(f(x))` from folding to `0`.
 *
 * An element-wise application with a list as an operand is a list whatever its
 * type is (`isListValued()`): the type of `x * [5, 6]` with `x: any` is `any`.
 */
export function isUnresolvedList(x: Expression): boolean {
  if (isCollectionShaped(x)) return isUnresolvedCollectionOperand(x);
  return isListValued(x);
}

/**
 * True when a simplification rule can replace `original` by `result`, as far
 * as the lists of `original` are concerned. The value of an element-wise
 * expression has one element for each element of the lists it is computed
 * from, so the result must be computed from the same lists: `cos(L)` can
 * replace `cos(L)³ + cos(L)·sin(L)²`, and the number 1 cannot replace
 * `sin(L)² + cos(L)²`, whose value is a list of ones.
 *
 * As for `isUnresolvedList()`, a type that only may hold a collection does not
 * count: `sin(f(x))² + cos(f(x))²` with `f` undeclared is 1.
 */
export function keepsCollections(
  result: Expression,
  original: Expression
): boolean {
  if (!isListValued(original)) return true;
  const kept = elementSources(result);
  return elementSources(original).every((x) => kept.some((y) => y.isSame(x)));
}

/** The collections that the elements of `x` are computed from: `L` for
 * `2sin(L) + 1`, and `Rest(L)` for `Rest(L) + Length(L)`. The operands of an
 * operator that is not element-wise are not searched, because its value does
 * not have one element for each element of them. Neither are those of an
 * operator that gives a list for each element: `PrimeFactors(L)` is a list of
 * lists. */
function elementSources(x: Expression): Expression[] {
  if (!isListValued(x)) return [];
  const def = x.operatorDefinition;
  if (!isFunction(x) || def?._mapsEveryOperand !== true) return [x];
  const cell = functionResult(def.signature.type);
  if (cell !== undefined && isSubtype(cell, COLLECTION_SHAPE_TYPE)) return [x];
  const sources = x.ops.flatMap(elementSources);
  return sources.length > 0 ? sources : [x];
}

/**
 * Is this type a TUPLE, structurally — the bare `tuple` primitive or any
 * composite tuple, regardless of its slot types?
 *
 * This checks tuple kind directly, including transparent aliases. Bare
 * `tuple` admits every arity and slot type; `tuple<any>` is a one-slot tuple.
 */
export function isTupleShapedType(t: Type): boolean {
  // A transparent alias of a tuple IS a tuple (see
  // `typeCouldBeNumericCollection`); a nominal reference stays opaque.
  return factsOf(t).tupleShaped;
}

/**
 * Is this type a TUPLE, structurally, or a union whose every arm is one
 * (`tuple<integer> | tuple<integer, missing>`)? Every value of such a type
 * is a tuple, whatever its slot types.
 *
 * This is the shape twin of `matches('tuple')` for a gate that treats a
 * tuple as one atomic value (a spread operand, a `Join` operand, a listed
 * element): `matches('tuple')` admits a union of value-slotted tuples but
 * rejects an absence-slotted tuple, and {@link isTupleShapedType} admits an
 * absence-slotted tuple but does not see the arms of a union.
 */
export function isTupleOrTupleUnionShapedType(
  t: Type,
  seen?: AliasDescent
): boolean {
  return everyArmIsShaped(t, isTupleShapedType, seen);
}

/**
 * Is every cell of a value of the type `t` a tuple, at some depth of
 * nesting? True for `list<tuple<real, real>>`, `set<tuple>`,
 * `list<list<tuple<integer, integer>>>` and a union of such types; an
 * absence arm of the cells or of `t` aside. A collection with no cells
 * (`list<never>`) is not. A tuple is a value that no function maps over
 * (`docs/plans/2026-12-10-tuple-is-a-point.md`), so the broadcast of a
 * function over such a collection applies it to tuples in every cell, and a
 * function whose parameter does not admit a tuple refuses the collection
 * when it is boxed.
 */
export function collectionCellsAreTuples(
  t: Type,
  seen?: AliasDescent
): boolean {
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const type = stripMissingFromType(unfolded.type);
  seen = unfolded.seen;
  if (typeof type === 'string') return false;
  if (type.kind === 'union')
    return type.types.every((x) => collectionCellsAreTuples(x, seen));
  if (
    type.kind !== 'list' &&
    type.kind !== 'set' &&
    type.kind !== 'collection' &&
    type.kind !== 'indexed_collection'
  )
    return false;
  const cell = stripMissingFromType(type.elements);
  if (cell === 'never') return false;
  return (
    isTupleOrTupleUnionShapedType(cell, seen) ||
    collectionCellsAreTuples(cell, seen)
  );
}

/**
 * Is this type a RECORD, structurally, or a union whose every arm is one
 * (`record{a: integer} | record{b: integer}`), possibly through a
 * transparent alias? Every value of such a type is a record, whatever its
 * field types. {@link isRecordShapedType} does not see the arms of a union,
 * and `isSubtype(t, 'record')` rejects a record with an absence-typed
 * field: a gate that excludes records needs both.
 */
export function isRecordOrRecordUnionShapedType(
  t: Type,
  seen?: AliasDescent
): boolean {
  return everyArmIsShaped(t, isRecordShapedType, seen);
}

/**
 * True when `shaped` holds for `t` or, when `t` is a union (directly or
 * through a transparent alias), for every arm of it. An intersection has the
 * shape when one of its members that is not a negation has it: every value of
 * `tuple<integer, integer> & !tuple<0, 0>` is a tuple. A negation member
 * establishes nothing (`!list<integer>` is not a list).
 *
 * The alias unfolds under the descent guard (`unfoldAliasOnDescent`), so a
 * self-referential alias (`type alias cyc = cyc | tuple<number, number>`)
 * stops when it reaches itself again. An arm cut there contributes no
 * members of its own: the values of `cyc` are the values of its other arms.
 * So the cut arm answers `true`, the neutral answer for "every arm", and the
 * union is decided by its other arms. Without the guard each recursive call
 * unfolds the alias again and the walk overflows the stack.
 */
function everyArmIsShaped(
  t: Type,
  shaped: (t: Type) => boolean,
  seen: AliasDescent
): boolean {
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return true;
  const r = unfolded.type;
  if (typeof r === 'object' && r.kind === 'union')
    return (
      r.types.length > 0 &&
      r.types.every((arm) => everyArmIsShaped(arm, shaped, unfolded.seen))
    );
  // A cut member of an intersection is skipped: the neutral answer of "some
  // member" is `false`.
  if (
    typeof r === 'object' &&
    r.kind === 'intersection' &&
    r.types.some(
      (member) =>
        (typeof member !== 'object' || member.kind !== 'negation') &&
        !isCutOnDescent(member, unfolded.seen) &&
        everyArmIsShaped(member, shaped, unfolded.seen)
    )
  )
    return true;
  return shaped(r);
}

/**
 * Could a value of type `t` be a TUPLE? True for a tuple type (whatever its
 * slot types, so `tuple<integer, missing>` too), for a union with an arm
 * that could be one, and for a type whose values include tuples: a top type
 * (`unknown`, `any`, `value`, `expression`) and `broadcastable<T>`. A
 * reference to a type that is not declared yet is opaque, so it could be a
 * tuple as well. False for a type that excludes every tuple: a scalar,
 * `missing`, a collection (a tuple is a value, not a collection,
 * `docs/plans/2026-11-29-tuple-as-value.md`), a list, a set, a string, a
 * dictionary, a record, a function, and a NOMINAL type. A value of a nominal type is tagged with its type name,
 * even when the declaration is a tuple (`type point = tuple<x: number, y:
 * number>`), so it is never equal to the structural tuple with the same
 * components: `point(1, 2) = (1, 2)` is `False` (pinned in
 * `test/compute-engine/types/declarations/type-constructors.test.ts`).
 *
 * `couldMatch(t, 'tuple')` is not this test: it accepts `tuple<integer,
 * missing>` (the bare `tuple` admits every arity and slot type).
 *
 * The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
 * self-referential alias stops when it reaches itself again, and that arm
 * contributes no members (`false`), so the union is decided by its other
 * arms.
 */
export function typeCouldBeTuple(t: Type, seen?: AliasDescent): boolean {
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  if (typeof r === 'string') return couldMatch(r, 'tuple');
  switch (r.kind) {
    case 'union':
      return r.types.some((arm) => typeCouldBeTuple(arm, unfolded.seen));
    case 'intersection':
      // A value of an intersection is a value of every member that is not a
      // negation, so each of them must be able to hold a tuple.
      return r.types.every(
        (member) =>
          (typeof member === 'object' && member.kind === 'negation') ||
          typeCouldBeTuple(member, unfolded.seen)
      );
    case 'variable':
    case 'negation':
      // A type variable can be bound to a tuple type, and a negation holds
      // every value outside a type: both could be a tuple.
      return true;
    case 'reference':
      return r.def === undefined;
    case 'tuple':
    case 'broadcastable':
      return true;
    case 'collection':
    case 'indexed_collection':
      return false;
    default:
      return couldMatch(r, 'tuple');
  }
}

/**
 * Could a value of type `t` be a LIST, that is an indexed collection that
 * is not a tuple and not a string? True for a list type (a vector, a matrix,
 * a `range`), for a union with an arm that could be one, and for a type
 * whose values include lists: a top type (`unknown`, `any`, `value`,
 * `expression`), the bare or composite `collection` and
 * `indexed_collection`, and `broadcastable<T>`. A reference to a type that
 * is not declared yet is opaque, so it could be a list as well. False for a
 * type that excludes every list: a scalar, `missing`, a tuple (whatever its
 * slot types), a set, a string, a dictionary, a record, a function, and a
 * NOMINAL type, whose values are tagged with the type name (see
 * {@link typeCouldBeTuple}).
 *
 * A string is excluded because a string is never equal to a collection of
 * another kind (`eq()`, `boxed-expression/compare.ts`).
 *
 * The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
 * self-referential alias stops when it reaches itself again, and that arm
 * contributes no members (`false`), so the union is decided by its other
 * arms.
 */
export function typeCouldBeList(t: Type, seen?: AliasDescent): boolean {
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  if (typeof r === 'string') return couldMatch(r, 'list');
  switch (r.kind) {
    case 'union':
      return r.types.some((arm) => typeCouldBeList(arm, unfolded.seen));
    case 'intersection':
      // A value of an intersection is a value of every member that is not a
      // negation, so each of them must be able to hold a list.
      return r.types.every(
        (member) =>
          (typeof member === 'object' && member.kind === 'negation') ||
          typeCouldBeList(member, unfolded.seen)
      );
    case 'variable':
    case 'negation':
      // A type variable can be bound to a list type, and a negation holds
      // every value outside a type: both could be a list.
      return true;
    case 'reference':
      return r.def === undefined;
    case 'list':
    case 'collection':
    case 'indexed_collection':
    case 'broadcastable':
      return true;
    default:
      return couldMatch(r, 'list');
  }
}

/**
 * How a component of type `t` of a point takes part in the norm of the
 * point:
 *
 * - `'list'`: the component is an indexed collection that is not a tuple
 *   (a list), so the point is one point per element and its norm is one
 *   number per element: `‖(x + [1, 2], y)‖` is two norms.
 * - `'gated-list'`: the component is a list or the absent value. This is
 *   the type `list<real> | missing` of a restricted list `L {c}`. When the
 *   list is present, the norm is one number per element, as for `'list'`.
 *   When it is absent, the component is an absent coordinate and the norm
 *   is `NaN`.
 * - `undefined`: the component is not a list. It is a number, a nested
 *   point (a tuple is an indexed collection in the type lattice, but a
 *   point is one coordinate of the norm), or a value with no list arm.
 *
 * The `missing` arm is removed before the shape test. Without this, the
 * union `list<real> | missing` is not a subtype of the collection top, and
 * a restricted list read as a scalar coordinate: the compiled norm put the
 * whole list into one vector and answered one number where the interpreter
 * answers one number per element.
 */
export function broadcastingComponentKind(
  t: Type
): 'list' | 'gated-list' | undefined {
  const present = stripMissingFromType(t);
  if (present === 'never' || isTupleShapedType(present)) return undefined;
  if (!isSubtype(present, INDEXED_COLLECTION_SHAPE_TYPE)) return undefined;
  return isSubtype(t, INDEXED_COLLECTION_SHAPE_TYPE) ? 'list' : 'gated-list';
}

/**
 * Is this type a RECORD, structurally — the bare `record` primitive or any
 * composite record, regardless of its field types? Same rationale as
 * {@link isTupleShapedType}: `record<any>` is not a spellable type, so a
 * record shape gate cannot be widened the way the `dictionary<any>` gates
 * were, and `matches('record')` wrongly excludes a record with an
 * absence-typed field.
 */
export function isRecordShapedType(t: Type): boolean {
  t = resolveTypeAlias(t);
  return t === 'record' || (typeof t === 'object' && t.kind === 'record');
}

/**
 * Whether the type `t`, or any arm of it when it is a union, is a TUPLE (a
 * point) or a STRING. A value of such a type can be one atomic value under a
 * restriction by a list of conditions, which never aligns its components
 * with the conditions. A tuple and a string are indexed collections in the
 * type lattice, so a union such as `tuple<number, number> |
 * list<tuple<number, number>>` (a point or a point list) is a subtype of
 * `indexed_collection<any>` although the value it holds can be a point:
 * reading that union as an ordered collection would split the point into
 * its coordinates. `isTupleShapedType` alone does not see the arms of a
 * union, so a gate that must exclude such values tests this predicate.
 *
 * Used by the restriction `If(c, v)` (`isOrderedCarrierType`,
 * `library/control-structures.ts`) and by the JavaScript compilation of a
 * restriction, which declines such a union.
 */
export function hasTupleOrStringArm(t: Type, seen?: AliasDescent): boolean {
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | list<integer>`) stops
  // when it reaches itself again, and that arm contributes no members
  // (`false`), so the union is decided by its other arms.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  if (typeof r !== 'string' && r.kind === 'union')
    return r.types.some((arm) => hasTupleOrStringArm(arm, unfolded.seen));
  return isTupleShapedType(r) || (r !== 'never' && isSubtype(r, 'string'));
}

/**
 * True when a type statically carries a SHAPE an arithmetic result must
 * preserve: a tuple, a list/collection kind, or a broadcast lift of one.
 * `broadcastable<number>` is NOT shaped — its runtime value may be a plain
 * scalar, which is precisely why the lift exists. A transparent alias is
 * unfolded first: it IS its definition, so an alias of a list is shaped. A
 * nominal reference stays opaque and is not shaped.
 *
 * Used by the `Divide` type handler on both sides — a shaped (or
 * broadcast-lifted shaped) NUMERATOR keeps its structure with widened
 * components, while a shaped or possibly-shaped DENOMINATOR disqualifies that
 * claim — and by {@link typeMayCarryQuotientShape}, the gate of the
 * degenerate-divisor rules in `arithmetic-mul-div.ts`.
 */
export function isShapedNumericType(t: Type, seen?: AliasDescent): boolean {
  // The unfold runs under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | 0`) stops at its first
  // repeat, and that arm carries no shape.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  t = unfolded.type;
  seen = unfolded.seen;
  if (typeof t === 'string')
    return (
      t === 'tuple' ||
      t === 'list' ||
      t === 'collection' ||
      t === 'indexed_collection' ||
      t === 'set'
    );
  if (t.kind === 'union')
    return t.types.some((a) => isShapedNumericType(a, seen));
  if (t.kind === 'broadcastable') return isShapedNumericType(t.elements, seen);
  return (
    t.kind === 'tuple' ||
    t.kind === 'list' ||
    t.kind === 'collection' ||
    t.kind === 'indexed_collection' ||
    t.kind === 'set'
  );
}

/**
 * `t` with a transparent alias of a SHAPE unfolded, and every other type
 * unchanged.
 *
 * This is the alias policy of the broadcast lift and of the handlers that
 * scale or negate a collection cell by cell: a result built from an aliased
 * shaped operand is typed by the structure it builds (`Negate(L)` for
 * `L: nums`, an alias of `list<number>`, is `list<number>`), never by the
 * operand's alias name — the evaluated value carries the structure and no
 * name either. A SCALAR alias is a different case and keeps its name: `-m`
 * for `m: meters` (an alias of `number`) is the same kind of value as `m`,
 * and the scalar arithmetic handlers echo it (`m + 1` is `meters`); an alias
 * whose definition carries a range is reflected by `negateNumericType()`
 * instead (`-b` for `b: Byte`, an alias of `integer<0..255>`, is
 * `integer<-255..0>`). The
 * split lets a handler that echoes its operand's type (`Negate`) apply the
 * lift policy to shaped operands only. A nominal reference is never
 * unfolded ({@link resolveTypeAlias}).
 *
 * Pinned in `test/compute-engine/collections/alias-broadcast-lift.test.ts`.
 */
export function resolveShapedTypeAlias(t: Type): Type {
  const resolved = resolveTypeAlias(t);
  return resolved !== t && isShapedNumericType(resolved) ? resolved : t;
}

/**
 * True when a numerator of this type must be EXEMPT from the scalar
 * degenerate-divisor rules (`a/0 = ~oo`, `a/∞ = 0`) in `canonicalDivide` and
 * `div()` (`arithmetic-mul-div.ts`): the type either IS a shape
 * ({@link isShapedNumericType}) or MAY present an indexed collection at
 * runtime without promising one — the collection half of
 * `broadcastable<number>`, or the `list<number>` branch of
 * `number | list<number>`.
 *
 * In either case the quotient stays an inert `Divide` instead of collapsing
 * to one scalar at canonicalization. Once a value is present, evaluation
 * settles it: a collection value broadcasts the division over its elements
 * (`[1,2]/0` answers `[~oo, ~oo]`, like `[1,2]·(1/0)`), while a scalar value
 * reaches `div()` again and takes the scalar degenerate answer there.
 * Collapsing earlier would destroy the collection alternative before the
 * value is seen.
 */
export function typeMayCarryQuotientShape(t: Type): boolean {
  const resolved = resolveTypeAlias(t);
  return isShapedNumericType(resolved) || mayHoldAnIndexedCollection(resolved);
}

/**
 * True when `x` is a SCALAR absent term of a sum or product: an absence symbol
 * (`Missing`), or a negation, product, quotient or power of one
 * (`-Missing`, `2·Missing`) whose type cannot be a collection. Beside a point,
 * such a term makes the whole point absent (`Missing`). A term that may be a
 * collection (`Missing·L`, with `L` a list) is not a scalar absence: it
 * broadcasts, and the absence lands in each cell.
 */
export function isAbsentScalarTerm(x: Expression): boolean {
  if (isAbsentSymbol(x)) return true;
  return (
    isAbsentArithmeticOperand(x) && !typeMayCarryQuotientShape(x.type.type)
  );
}

/**
 * True when `expr` is a `tuple` — a point/vector in ℝⁿ *or* a Desmos-style
 * point-list (a tuple with a finite-collection component, e.g. `(-6, n)` with
 * `n` a list). Broader than `isNumericTuple`, which requires every element to
 * be a subtype of `number`: `isTuple` also matches a tuple whose components
 * include lists/collections. Used by the `Add`/`Multiply` dispatch and the
 * broadcast steps so a tuple is treated as an **atomic** value (scaled/added
 * component-wise, never broadcast as a list); the transpose to a `List` of
 * point-tuples happens at evaluation (the `Tuple` evaluate handler), not here.
 *
 * Matches on the static type first, then — mirroring the value-level
 * `isFiniteIndexedCollection` — follows a symbol's runtime value binding. A
 * lambda parameter inferred scalar (`number`) from its body (`2x`) but applied
 * to a point has type `number` yet a tuple *value*; without the value check the
 * body's arithmetic would broadcast the point into a list.
 */
export function isTuple(expr: Expression): boolean {
  // A number literal is never a tuple (see `isNumericTuple` on why the type
  // is not read for one), and neither is an arithmetic application over
  // operands that cannot be tuples (`SCALAR_LIFT_HEADS`): an application
  // has no value binding of its own, so the symbol arm below does not apply
  // to it, and its type arm is what the pre-check decides.
  if (isNumber(expr)) return false;
  if (
    isScalarLiftApplication(expr) &&
    operandTypeCannotBeTuple(expr, SCALAR_LIFT_DESCENT)
  )
    return false;
  // The bare `tuple` primitive counts: a symbol declared `w: tuple` has no
  // component types to read, but every value it can hold IS a tuple, so a
  // product `2w` must be scaled component-wise and typed as a tuple, never
  // as a scalar. `isTupleShapedType` is the same test on a type alone.
  if (isTupleShapedType(expr.type.type)) return true;
  if (isSymbol(expr)) {
    const v = expr.value;
    if (v !== undefined && !isSymbol(v)) return isTupleShapedType(v.type.type);
  }
  return false;
}

/**
 * The components of a tuple value: the operands of a `Tuple` literal, or of
 * the `Tuple` literal that a symbol holds as its value. `undefined` for any
 * other expression, including a symbol declared with a tuple type and no
 * value.
 *
 * A tuple is a value, not a collection
 * (`docs/plans/2026-11-29-tuple-as-value.md`): `At`, the element-wise
 * functions and `zip` read its components through this function.
 */
export function tupleComponents(
  x: Expression
): ReadonlyArray<Expression> | undefined {
  if (isFunction(x, 'Tuple')) return x.ops;
  if (isSymbol(x)) {
    const v = x.value;
    if (v !== undefined && isFunction(v, 'Tuple')) return v.ops;
  }
  return undefined;
}

/**
 * `isTuple`, read through an absence arm and across a union of tuple
 * spellings: true when every value the operand can take, other than the
 * absent one, is a tuple. A restricted point `If(c, (0, 1))` is typed
 * `tuple<…>`, and a `Which` with point branches and no default is typed
 * `missing | tuple<…>`: when present they are points, and when absent they
 * are `Missing`. So a product of two of them, or a division by one, is the
 * same mistake it is for a bare point, and the `Multiply` and `Divide`
 * canonical forms reject it with the same error. This matches Desmos, which
 * rejects `P Q`, `t/P` and `P/Q` for a restricted `P = (0,1)\{0<t\}` whatever
 * the value of the condition.
 *
 * `isTuple` itself keeps its exact reading for the callers that scale or add
 * tuples component-wise, which need a value that is a tuple, not one that may
 * be absent.
 */
export function isTupleCarrier(expr: Expression): boolean {
  if (isTuple(expr)) return true;
  // The early exits of `isTuple`, for the reasons given there.
  if (isNumber(expr)) return false;
  if (
    isScalarLiftApplication(expr) &&
    operandTypeCannotBeTuple(expr, SCALAR_LIFT_DESCENT)
  )
    return false;
  if (tupleCarrierType(expr.type.type)) return true;
  if (isSymbol(expr)) {
    const v = expr.value;
    if (v !== undefined && !isSymbol(v)) return tupleCarrierType(v.type.type);
  }
  return false;
}

/**
 * The component count of an operand typed `missing | tuple<…>` (a restricted
 * point), read from the tuple arm, or `undefined` when the type without its
 * absence arm is not a single parameterized tuple.
 */
export function tupleCarrierArity(expr: Expression): number | undefined {
  const s = resolveTypeAlias(
    stripMissingFromType(resolveTypeAlias(expr.type.type))
  );
  if (typeof s === 'string' || s.kind !== 'tuple') return undefined;
  return s.elements.length;
}

/** Is every non-absent arm of `t` a tuple? A type that is `missing` alone
 *  has no non-absent arm and does not qualify. */
function tupleCarrierType(t: Type): boolean {
  // The alias is unfolded BEFORE the absence arm is stripped, as in
  // `isNumericTupleCarrier`: `stripMissingFromType` leaves a reference node
  // as it is.
  const s = resolveTypeAlias(stripMissingFromType(resolveTypeAlias(t)));
  if (s === 'never') return false;
  if (typeof s === 'object' && s.kind === 'union')
    return s.types.length > 0 && s.types.every((arm) => isTupleShapedType(arm));
  return isTupleShapedType(s);
}

/**
 * Is `expr` PROVABLY a list of points — proof enough to REJECT, at
 * canonicalization, the arithmetic shapes that have no meaning for a list of
 * points?
 *
 * Arithmetic with a list of points applies to each point, so a product of a
 * list of points and a point (`[(1,2),(3,4)]·(1,1)`) is a list of
 * point-by-point products, and a division by a list of points
 * (`2/[(1,2),(3,4)]`) is a list of divisions by a point. Each element is then
 * the same mistake as for a single point. Desmos rejects the whole
 * expression ("Cannot multiply a list of points by a point", "Cannot divide a
 * number by a list of points", "Cannot add a list of points and a number")
 * whatever the value of a condition on the list, so `Multiply`, `Divide` and
 * `Add` reject it with the error of the single-point case.
 *
 * Recognized from the TYPE, without its absence arm: a list whose every
 * element, other than an absent one, is a tuple. This includes a list
 * literal of points (`list<tuple<…>>`), a restricted list of points
 * (`If(c, [(0,1),(4,5)])`, typed `list<tuple<…>>`, or
 * `list<missing | tuple<…>>` when the condition is a list), and a symbol
 * declared or assigned such a list (through its value, as `isTupleCarrier`
 * does). A list literal whose elements are all `isTupleCarrier` also
 * qualifies, whatever its inferred type. A type that only MAY be a list of
 * points (`unknown`, `list<any>`, `list<number | tuple<…>>`) is not proof.
 *
 * A tuple whose components are lists (`(-6, n)` with `n` a list) is a
 * `tuple`, not a list, and does not qualify here.
 */
export function isPointListCarrier(expr: Expression): boolean {
  if (isNumber(expr)) return false;
  if (isFunction(expr, 'List'))
    if (expr.nops > 0 && expr.ops.every((op) => isTupleCarrier(op)))
      return true;
  if (pointListElementType(expr.type.type) !== undefined) return true;
  if (isSymbol(expr)) {
    const v = expr.value;
    if (v !== undefined && !isSymbol(v))
      return pointListElementType(v.type.type) !== undefined;
  }
  return false;
}

/**
 * The component count of the points of a list of points
 * (`isPointListCarrier`), or `undefined` when it is not statically known.
 */
export function pointListCarrierArity(expr: Expression): number | undefined {
  let el = pointListElementType(expr.type.type);
  if (el === undefined && isSymbol(expr)) {
    const v = expr.value;
    if (v !== undefined && !isSymbol(v)) el = pointListElementType(v.type.type);
  }
  if (el === undefined && isFunction(expr, 'List') && expr.nops > 0)
    el = expr.ops[0].type.type;
  if (el === undefined) return undefined;
  const s = resolveTypeAlias(stripMissingFromType(resolveTypeAlias(el)));
  if (typeof s === 'string' || s.kind !== 'tuple') return undefined;
  return s.elements.length;
}

/**
 * When `t`, without its absence arm, is a list whose every non-absent
 * element is a tuple, the element type. Otherwise `undefined`.
 *
 * A list whose every non-absent element is itself such a list (a list of
 * rows of points, `list<list<tuple<…>>>`, or rows of different types,
 * `list<list<tuple<…>^1> | list<tuple<…>^2>>`) counts too, and the result
 * is then the type of the points: arithmetic maps over the rows to each
 * point, so a sum of such a list and a number is a sum of a point and a
 * number for each point, as for a flat list of points. A dimensioned list
 * of points (`matrix<tuple<…>>`) already has tuple elements. `depth` bounds
 * the walk, which also stops a self-referential alias.
 */
function pointListElementType(t: Type, depth = 0): Type | undefined {
  const s = resolveTypeAlias(stripMissingFromType(resolveTypeAlias(t)));
  if (typeof s === 'string' || s.kind !== 'list') return undefined;
  if (tupleCarrierType(s.elements)) return s.elements;
  if (depth >= 8) return undefined;
  const rows = resolveTypeAlias(
    stripMissingFromType(resolveTypeAlias(s.elements))
  );
  if (typeof rows === 'string') return undefined;
  if (rows.kind === 'list') return pointListElementType(rows, depth + 1);
  if (rows.kind !== 'union' || rows.types.length === 0) return undefined;
  const points: Type[] = [];
  for (const arm of rows.types) {
    const p = pointListElementType(arm, depth + 1);
    if (p === undefined) return undefined;
    points.push(p);
  }
  // Rows of one point type (`list<tuple<…>^1> | list<tuple<…>^2>`) give that
  // point type once, so a reader of a single tuple (`pointListCarrierArity`)
  // finds its arity.
  return reduceType({ kind: 'union', types: points });
}

/**
 * The element type that a test for a list of points reads from the
 * collection type `t`: the `T` of a `broadcastable<T>`, and
 * `collectionElementType(t)` for any other type.
 *
 * `broadcastable<T>` is `T` or a tensor of `T` cells, so its element type
 * through `collectionElementType` is `T | tensor<T>`. For a point `T`
 * (`broadcastable<tuple<number, number>>`, a point or a list of points)
 * that union is not a point type, and every point-list test that read it
 * answered "not a list of points", where the operand is read as a point or
 * a list of points everywhere else. The broadcast reads the cells of the
 * operand, and the cells are `T`.
 */
export function pointCollectionElementType(
  t: Readonly<Type>
): Type | undefined {
  const r = resolveTypeAlias(t);
  if (typeof r !== 'string' && r.kind === 'broadcastable') return r.elements;
  return collectionElementType(t);
}

/**
 * True when `t` is `broadcastable<P>` and `P` is a point type (a tuple, or a
 * union of tuples). A value of that type is ONE point, or a tensor of points
 * of any rank (`broadcastable<P>` is `P | tensor<P>`). The type does not say
 * which, so a consumer that reads points (`PointX`, `Norm`, `Abs`, `Dot`)
 * must decide at the value: reading the operand as a list of points is wrong
 * for one point. {@link pointCollectionElementType} reads such a type by its
 * `P`, which is right for the element of a list of points only.
 */
export function isBroadcastablePointType(t: Readonly<Type>): boolean {
  const r = resolveTypeAlias(t);
  return (
    typeof r !== 'string' &&
    r.kind === 'broadcastable' &&
    isPointElementType(resolveTypeAlias(r.elements))
  );
}

/**
 * True when `t` is a collection of points at more than one level, or at a
 * number of levels the type does not fix: a tensor whose cells are points,
 * of unknown rank (`tensor<tuple<number, number>>`) or of rank 2 or more
 * (`matrix<tuple<number, number>^(2x2)>`), or a list whose elements are such
 * collections or lists of points (`list<list<tuple<number, number>>>`). A
 * list of points of rank 1 (`list<tuple<…>>`, `list<tuple<…>^3>`) answers
 * `false`.
 *
 * The point accessors map over the points of such a value at every level
 * (`pointComponentAt`, `library/collections.ts`), so a consumer compiled
 * for a list of points of rank 1 (a per-point map) is wrong for it, and a
 * consumer that reads it as a matrix is wrong too: its cells are points,
 * not numbers. An alias is unfolded under the descent guard.
 */
export function isNestedPointCollectionType(
  t: Readonly<Type>,
  seen?: AliasDescent
): boolean {
  return nestedPointCollection(t, true, seen);
}

function nestedPointCollection(
  t: Readonly<Type>,
  top: boolean,
  seen: AliasDescent
): boolean {
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  if (typeof r === 'string') return false;
  if (!top && r.kind === 'union')
    return r.types.every((arm) =>
      nestedPointCollection(arm, false, unfolded.seen)
    );
  if (r.kind !== 'list') return false;
  const dims = r.dimensions;
  if (dims !== undefined) {
    if (!isPointElementType(resolveTypeAlias(r.elements))) return false;
    return !top || dims === null || dims.length >= 2;
  }
  if (isPointElementType(resolveTypeAlias(r.elements))) return !top;
  return nestedPointCollection(
    r.elements,
    false,
    descendIntoConstructor(unfolded.seen)
  );
}

/**
 * True when `expr` is a LIST OF POINTS — a finite indexed collection whose
 * elements are tuples (`[(0,0),(3,4)]`).
 *
 * Used where a point binds ATOMICALLY inside a collection, so the operation
 * applies per POINT rather than per coordinate: `Norm`/`Abs` of a point list
 * is the list of point norms, on both the evaluate and the compile route
 * (Tycho item 138).
 *
 * DELIBERATELY NARROW: a list of numeric LISTS (`[[0,0],[3,4]]`) is a MATRIX
 * here, and the matrix semantics of `Norm` (Frobenius) and `Abs`
 * (element-wise) win over the point reading. The point-ONLY operators
 * (`Distance`, `PointX`/`PointY`/`PointZ`) admit that spelling too — they
 * have no competing matrix meaning — through their own predicates.
 */
export function isPointListValue(expr: Expression): boolean {
  // A nominal `type`/`type alias` for a point list is a point list.
  // A `broadcastable<T>` is read by its `T` (`pointCollectionElementType`).
  const elt = pointCollectionElementType(resolveType(expr.type.type));
  // The bare `tuple` (what a `list<tuple>` declaration reports), a
  // parameterized tuple, and a union of tuple spellings (what a list literal
  // of two differently typed points infers) all read as a point element —
  // the same test the point accessors use (`isPointElementType`), so `Abs`
  // over a point list and `PointX` over it agree on what a point list is.
  // A point cell that may be absent, `missing | tuple<…>`, is a point cell:
  // a list of points restricted by a list of conditions is typed
  // `list<missing | tuple<…>>` (`restrictionType()`,
  // `library/control-structures.ts`), and a symbol
  // declared `list<missing | tuple<…>>` with no value is a point list too.
  // Without this `Dot(R, (1, 1))` for such a symbol was an `incompatible-type`
  // error at evaluation, where a valueless point list stays symbolic.
  if (elt !== undefined && isPointElementType(stripMissingFromType(elt)))
    return true;
  // A literal collection is often mis-typed (a list of 2-tuples types as a
  // matrix), so fall back to the runtime evidence of its first element.
  if (expr.isFiniteCollection === true && expr.isIndexedCollection === true) {
    for (const first of expr.each()) return isTuple(first);
  }
  return false;
}

/** The element count of a tuple-typed expression when statically known. */
export function numericTupleArity(expr: Expression): number | undefined {
  const t = expr.type.type;
  if (typeof t === 'string' || t.kind !== 'tuple') return undefined;
  return t.elements.length;
}

/**
 * True when `expr` is a literal tuple expression whose components are directly
 * accessible as operands, so component-wise arithmetic can be computed now. A
 * tuple-typed *symbol* has no accessible components and must stay symbolic.
 */
export function hasAccessibleComponents(expr: Expression): boolean {
  return (
    isFunction(expr) &&
    TUPLE_OPERATORS.has(expr.operator) &&
    (expr.ops?.length ?? 0) > 0
  );
}

/**
 * Broadcast an element-wise `operator` (`Add`/`Multiply`/…) over the finite
 * indexed-collection operands in `xs` — e.g. the `List` a broadcast `Power`
 * produced (`L^2`), or a lazy `Range`. Every *other* operand — scalars AND
 * numeric tuples (which carry point/vector semantics, not collection
 * semantics) — is kept whole and repeated across the elements. So
 * `Multiply(Range(-2,2), Tuple(2,3))` broadcasts the range and yields a `List`
 * of 5 `Tuple`s, mirroring the eager-`List` (`mulTensors`) behavior.
 *
 * Returns the eager `List` of per-element results, or `undefined` when there is
 * no finite indexed collection to broadcast over, when a broadcastable
 * operand's length is not statically known, or when the walk of a broadcast
 * operand misses elements (`noteIncompleteWalk()`); the caller then stays
 * inert. This is the
 * post-evaluation counterpart to the pre-evaluation broadcast in
 * `BoxedFunction._computeValue` (step 2): the lazy `Add`/`Multiply` operators
 * only see their collection-shaped operands *after* evaluating them, so their
 * `evaluate` handlers dispatch through here to keep `evaluate` idempotent.
 */
export function broadcastOverIndexedCollections(
  ce: Expression['engine'],
  operator: string,
  xs: ReadonlyArray<Expression>,
  numericApproximation: boolean,
  allowLazy = false,
  strictLengths = true
): Expression | undefined {
  const isBroadcast = (x: Expression): boolean =>
    isFiniteBroadcastParticipant(x);

  const cols = xs.filter(isBroadcast);
  if (cols.length === 0) return undefined;

  // Length-mismatch ruling (2026-07-24), applied here as well as at the
  // `BoxedFunction` broadcast steps: `Add`/`Multiply` reach their element-wise
  // path through this function, so without it a mismatch that `addTensors`
  // does not catch (a `Filter` source, say — not a tensor value) would still
  // zip-to-shortest, and the SAME shape would error under `Less` but truncate
  // under `Add`.
  //
  // `strictLengths: false` is the deliberate exception, not a default:
  // strictness governs an operator LIFTED over collections, while an explicit
  // PAIRING constructor (`Zip`, the variadic `Map`, the `PointList`
  // construction) defines its length as the shortest input — see
  // `docs/BROADCAST-MODEL.md` (ruling 2026-07-27). `PointList` is the one
  // caller that opts out; its shortest-zip is a ratified consumer contract
  // (Tycho item 52, `PointList([1,2,3],[10,20])` → 2 points). The default is
  // strict so a future caller inherits the ruling instead of silently
  // truncating.
  if (strictLengths) {
    const mismatch = broadcastLengthMismatch(ce, xs);
    if (mismatch) return mismatch;
  }

  // Broadcast length = the participating collections' common length. Bail
  // (stay inert) if any length is not statically known.
  // The lengths are kept: a walk that gives `n` elements is finished at the
  // end (`finishWalks`).
  const lengths = xs.map((x) => (isBroadcast(x) ? smallCount(x) : undefined));
  let n = Infinity;
  for (let k = 0; k < xs.length; k++) {
    if (!isBroadcast(xs[k])) continue;
    const len = lengths[k];
    if (len === undefined || len < 0) return undefined;
    if (len < n) n = len;
  }
  if (!Number.isFinite(n)) return undefined;

  // Hybrid laziness (OPT-IN via `allowLazy`): past the eager threshold, return
  // the lazy `Map` form instead of materializing the whole result. `Add(Range(
  // 1,1e8), 1)` becomes `Map(_1 ↦ Add(_1, 1), Range(1,1e8))` — consumable via
  // `at`/`Take`/`count` without building 1e8 elements. Below/at the threshold
  // the eager loop below runs unchanged, so small collections stay
  // byte-identical. Callers that require an eager `List` shape at any finite
  // size (e.g. `PointList`, whose `List<Tuple>` shape is a consumer contract)
  // leave `allowLazy` false and always get the eager materialization.
  if (allowLazy && n > MAX_SIZE_EAGER_COLLECTION) {
    // Lists of machine numbers are computed at once, on doubles, as in
    // `lazyBroadcastMapIfNeeded`.
    const eager = machineBroadcast(ce, operator, xs, numericApproximation);
    if (eager !== undefined) return eager;
    return lazyBroadcastMap(
      ce,
      operator,
      xs,
      isBroadcast,
      numericApproximation,
      strictLengths
    );
  }

  // No cell: the shortest operand of a pairing is empty
  // (`PointList([], xs)`). No iterator is made, so a walk of another operand
  // that would miss elements does not make the result unknown.
  if (n === 0) return ce._fn('List', []);

  const options = { numericApproximation };
  // Stream the broadcast operands with hoisted `each()` iterators instead of
  // indexing `x.at(i)` per element: `at()` re-resolves the accessor chain on
  // every call — for a lazy `Map` source it re-instantiates the mapping
  // lambda per access — so an n-element zip paid O(n) lambda constructions
  // and O(n·ops) collection-type checks (Tycho item 52: a 4001-element
  // `PointList` transpose ground for ~300 ms per consumer).
  //
  // A walk that misses elements (`noteIncompleteWalk()`) answers `undefined`:
  // `Reverse(Sort([3, x, 1]))` has 3 elements, but `Sort` cannot order `x`,
  // so the walk of the view yields nothing, and each cell held `Nothing`.
  const broadcast = xs.map((x) => isBroadcast(x));
  const started = incompleteWalkCount();
  const iters = xs.map((x, k) => (broadcast[k] ? x.each() : undefined));
  if (incompleteWalkCount() !== started) return undefined;
  const results: Expression[] = [];
  for (let i = 1; i <= n; i++) {
    const args: Expression[] = [];
    for (let k = 0; k < xs.length; k++) {
      const it = iters[k];
      if (it === undefined) {
        args.push(xs[k]);
        continue;
      }
      const before = incompleteWalkCount();
      const { value, done } = it.next();
      if (incompleteWalkCount() !== before) return undefined;
      args.push(done || value === undefined ? ce.Nothing : value);
    }
    results.push(ce._fn(operator, args).evaluate(options));
  }
  finishWalks(
    iters,
    lengths.map((len) => len === n)
  );
  return ce._fn('List', results);
}

/**
 * The collection that the operand `x` of a broadcast stands for: the value of
 * a local of a block whose type does not say that it holds a collection, and
 * `x` itself otherwise.
 *
 * In `(v) => { let w = 2v; w + 1 }`, the type of `w` is `number`, the scalar
 * reading of `v`, and `w` holds a list when `v` does. A `Map` over the symbol
 * would be refused for that type, and once the block has ended nothing would
 * say that the `Map` is a collection.
 */
function localCollectionValue(x: Expression): Expression {
  if (!isSymbol(x) || x.valueDefinition?._blockLocal !== true) return x;
  if (x.type.matches('collection<any>')) return x;
  const value = x.value;
  return value?.isCollection ? value : x;
}

/**
 * Build the lazy `Map` form of an element-wise broadcast of `operator` over the
 * broadcast operands of `ops` (those for which `isBroadcastOperand` is true).
 * Every broadcast operand becomes a source collection of the `Map` and a fresh,
 * non-capturing parameter in the mapping-function body; every other operand
 * (scalars, tuples) is spliced whole into the body. So:
 * - `Add(Range(1,N), 1)` → `Map(_1 ↦ Add(_1, 1), Range(1,N))`
 * - `Add(Range(1,N), Range(1,N))` → `Map((_1,_2) ↦ Add(_1,_2), Range(1,N), Range(1,N))`
 * - `Multiply(Range(1,N), Tuple(2,3))` → `Map(_1 ↦ Multiply(_1, Tuple(2,3)), Range(1,N))`
 *
 * The mapping function is a proper canonical `Function` literal (position-bound
 * by `Map`), so the shortest-input / `at` / `count` / lazy-iterator semantics of
 * the multi-collection `Map` carry through. Parameter names are chosen to avoid
 * every free symbol of a spliced operand, so a spliced scalar can never be
 * captured by a parameter.
 *
 * Length-mismatch ruling (`docs/BROADCAST-MODEL.md`): this is the lazify
 * funnel, and the `addN`/`mulN` value paths reach it DIRECTLY (the
 * `isUnknownLengthBroadcast` branch), with no earlier mismatch check — so
 * without the check here, `Add([1,2,3], Cycle(5,6))` zipped to the shortest
 * while `Less` on the same operands errored `3 vs Infinity`. An INFINITE
 * operand has a KNOWN count (`Infinity`) that agrees with no finite sibling;
 * only a count that is genuinely `undefined` is skipped (nothing to compare
 * until it resolves — the ROADMAP "broadcast semantics residue").
 * `strictLengths: false` is for pairing callers only (`PointList`, via
 * `broadcastOverIndexedCollections`), whose shortest-zip is their contract.
 *
 * `callee` is the one-rank ARREST hook for a DECLARED `broadcastable<T>`
 * parameter whose `T` can hold a list
 * (`docs/plans/2026-11-28-parameter-binding-model.md`, section 2b): the body
 * becomes `ApplyWhole(⟨literal⟩, …)` instead of `operator(…)`, and
 * `ApplyWhole` binds every argument WHOLE — so a nested-collection element is
 * passed to the function intact instead of re-entering the broadcast gate by
 * name and descending another rank. (`Apply` would not do: it maps a function
 * literal over a collection argument at its `broadcastable<T>` parameters.)
 * Without it a lazified declared broadcast would disagree with the eager one
 * purely because of the source's SIZE.
 *
 * `paramTypes` is the per-element contract of the same declaration: the mapping
 * function's parameter for operand `i` is DECLARED that type (`_1: number`),
 * so the ordinary application check rejects a violating element loudly —
 * eagerly at the `Map`'s own element evaluation, lazily at access. The check
 * must live on the PARAMETER, not inside the body: an `incompatible-type`
 * raised inside the spliced `Apply(…)` is swallowed by the surrounding
 * application (it degrades to `NaN`/`Missing`), while a parameter violation
 * surfaces as the element's value.
 */
export function lazyBroadcastMap(
  ce: Expression['engine'],
  operator: string,
  ops: ReadonlyArray<Expression>,
  isBroadcastOperand: (x: Expression, i: number) => boolean,
  numericApproximation = false,
  strictLengths = true,
  callee?: Expression,
  paramTypes?: (i: number) => Type | undefined
): Expression {
  if (strictLengths) {
    const mismatch = broadcastLengthMismatch(ce, ops);
    if (mismatch) return mismatch;
  }
  // Parameter names must not shadow a free symbol of a spliced (whole) operand
  // once the body is canonicalized in the function-literal scope.
  const avoid = new Set<string>();
  for (const [k, x] of ops.entries())
    if (!isBroadcastOperand(x, k)) for (const s of x.symbols) avoid.add(s);
  if (callee) for (const s of callee.symbols) avoid.add(s);

  const cols: Expression[] = [];
  const params: Expression[] = [];
  const bodyArgs: Expression[] = [];
  let i = 0;
  for (const [k, x] of ops.entries()) {
    if (isBroadcastOperand(x, k)) {
      let name: string;
      do {
        i += 1;
        name = `_${i}`;
      } while (avoid.has(name));
      const p = ce.symbol(name, { canonical: false });
      const t = paramTypes?.(k);
      if (t === undefined) params.push(p);
      else {
        // The engine, not an author, wrote this annotation (the element type
        // of the source at this call), so it is marked as inferred and left
        // out of the serialized form, exactly as a callback annotation the
        // element-type inference writes (`annotateFunctionLiteralParams`).
        const typeOperand = resolvedTypeOperand(ce, typeToString(t), t);
        markInferredTypeOperand(typeOperand);
        params.push(ce._fn('Typed', [p, typeOperand], { canonical: false }));
      }
      bodyArgs.push(p);
      cols.push(localCollectionValue(x));
    } else {
      bodyArgs.push(x);
    }
  }

  // The per-element call of a `callee` binds its element WHOLE (the one-rank
  // arrest): `ApplyWhole`, since `Apply` maps a function literal over a
  // collection element at its `broadcastable<T>` parameters
  // (`applyLiteralMaps`, `library/core.ts`).
  let body = callee
    ? ce._fn('ApplyWhole', [callee, ...bodyArgs], { canonical: false })
    : ce._fn(operator, bodyArgs, { canonical: false });
  // When a numeric approximation was requested (`.N()`), wrap each element's
  // body in the numeric marker `NumericApproximation(…)` so it floats on
  // access — otherwise a lazy element would evaluate EXACTLY (e.g.
  // `Sin(Range(1,1e8)).N()` element 1 → symbolic `sin(1)` instead of
  // `0.841…`). The marker is not the `N` operator: it gives the result of the
  // `.N()` method, which keeps an integer exact, while `N` makes it a float.
  // The body is built fresh here, so there is no risk of double-wrapping on
  // re-evaluation of the returned `Map`.
  if (numericApproximation)
    body = ce._fn('NumericApproximation', [body], { canonical: false });
  // A bare parameter (no `paramTypes` annotation) is pre-declared at the
  // element type of its source, as an INFERRED type. Canonicalizing the body
  // otherwise declares the parameter `unknown` and its use narrows it (a
  // value-type inference), and the deferred settling of that inference
  // advances the `any` axis once per lazy map, which retires the cached
  // type of every expression in the engine: the lazy maps that one
  // evaluation builds re-typed the trees it held once per map (about twenty
  // advances per level of the chain of Tycho ledger row 380). The element
  // type of the source is what the use would have inferred, so the literal
  // and its printed form are unchanged; an inferred type is not an
  // annotation, nothing is enforced at apply time. A source whose element
  // type says nothing (`unknown`, `any`), or is the bottom `never`, keeps the
  // inference.
  const inferredParamTypes = new Map<string, Type>();
  for (const [j, p] of params.entries()) {
    if (!isSymbol(p)) continue;
    const t = collectionElementType(cols[j].type.type);
    if (t === undefined || t === 'unknown' || t === 'any' || t === 'never')
      continue;
    inferredParamTypes.set(p.symbol, t);
  }
  // The canonicalizer is called directly to pass the hint. On the box route
  // (`ce.function`) a `canonical` handler that throws is caught, logged, and
  // the literal boxed non-canonical; the direct call has no such catch, so a
  // throw falls back to the box route, and both routes then give the same
  // literal for the same body.
  let fn: Expression | undefined;
  if (inferredParamTypes.size > 0) {
    try {
      fn = ce._canonicalFunctionLiteralOperands([body, ...params], {
        inferredParamTypes,
      });
    } catch {
      fn = undefined;
    }
  }
  fn ??= ce.function('Function', [body, ...params]);
  if (callee === undefined) {
    const positions: number[] = [];
    for (const [k, x] of ops.entries())
      if (isBroadcastOperand(x, k)) positions.push(k + 1);
    LAZY_OPERATOR_BROADCASTS.set(fn, { operator, positions });
  }
  return ce.function('Map', [fn, ...cols]);
}

/**
 * Return the lazy `Map` form ({@link lazyBroadcastMap}) of the element-wise
 * broadcast of `operator` over `ops` (broadcast operands identified by
 * `isBroadcastOperand`) when the broadcast should be lazified, otherwise
 * `undefined` so the caller runs its existing eager loop. It is lazified when
 * either:
 * - some broadcast operand is of **unknown or infinite** length (`Cycle`,
 *   `Filter`, a symbolic-length `Range`): these cannot be eagerly zipped —
 *   `zip` would truncate to a single element — so the lazy `Map` is the only
 *   sound result; or
 * - every broadcast operand is known-finite but the **shortest** length is
 *   past `MAX_SIZE_EAGER_COLLECTION`: materialize lazily instead of building
 *   the whole result.
 *
 * When every broadcast operand is known-finite and small (≤ threshold), returns
 * `undefined` so the caller's eager loop runs byte-identically. If any operand
 * is unknown/infinite, `isBroadcastOperand` MUST admit finite operands too
 * (e.g. `isBroadcastableCollection`), so a mixed finite+infinite broadcast maps
 * all collections as `Map` sources and the variadic `Map` enforces
 * shortest-input semantics at iteration time.
 *
 * `origin` is recorded for the lazy `Map` (`lazyBroadcastOrigin()`), so that
 * a failed cell has the error of the eager loop of the caller.
 */
export function lazyBroadcastMapIfNeeded(
  ce: Expression['engine'],
  operator: string,
  ops: ReadonlyArray<Expression>,
  isBroadcastOperand: (x: Expression, i: number) => boolean,
  numericApproximation = false,
  options?: {
    strictLengths?: boolean;
    callee?: Expression;
    paramTypes?: (i: number) => Type | undefined;
    origin?: LazyBroadcastOrigin;
  }
): Expression | undefined {
  let minKnown = Infinity;
  let hasBroadcast = false;
  let hasUnknownOrInfinite = false;
  // Beside a list, a tuple is a value repeated in each cell, not a source of
  // the `Map` (item 6 of `docs/plans/2026-11-29-tuple-as-value.md`).
  const outer = isBroadcastOperand;
  if (ops.some((x, k) => outer(x, k) && !isTupleBroadcastParticipant(x)))
    isBroadcastOperand = (x, k) =>
      outer(x, k) && !isTupleBroadcastParticipant(x);
  // A broadcast over tuples only stays eager at every size: a tuple is a
  // value of a fixed size, and the value of the broadcast is a tuple, which
  // the lazy `Map` (a list) is not.
  let tuplesOnly = true;
  for (const [k, x] of ops.entries()) {
    if (!isBroadcastOperand(x, k)) continue;
    hasBroadcast = true;
    if (!isTupleBroadcastParticipant(x)) tuplesOnly = false;
    const c = x.count;
    // A finite collection whose elements cannot be walked
    // (`Linspace(a, 1, 3)` with a symbolic `a`) counts as unknown: the eager
    // zip would read it as empty, so the broadcast takes the lazy form.
    if (
      isWalkableFiniteCollection(x) &&
      typeof c === 'number' &&
      Number.isFinite(c) &&
      c >= 0
    )
      minKnown = Math.min(minKnown, c);
    else hasUnknownOrInfinite = true;
  }
  if (!hasBroadcast || tuplesOnly) return undefined;
  if (!hasUnknownOrInfinite && minKnown <= MAX_SIZE_EAGER_COLLECTION)
    return undefined;
  // Lists of machine numbers are in memory already: their element-wise
  // arithmetic is computed at once, on doubles, when that gives the values
  // the interpreter gives (`machineBroadcast`). The lazy form below is for a
  // source that is itself lazy, or that is not made of machine numbers. A
  // declared function (`callee`) has its own element function and is never
  // computed this way.
  if (!hasUnknownOrInfinite && options?.callee === undefined) {
    const eager = machineBroadcast(ce, operator, ops, numericApproximation);
    if (eager !== undefined) return eager;
  }
  const lazy = lazyBroadcastMap(
    ce,
    operator,
    ops,
    isBroadcastOperand,
    numericApproximation,
    options?.strictLengths ?? true,
    options?.callee,
    options?.paramTypes
  );
  // A length mismatch gives an error, which is not a map.
  if (options?.origin !== undefined && isFunction(lazy, 'Map'))
    LAZY_BROADCAST_ORIGINS.set(lazy.op1, options.origin);
  return lazy;
}

/**
 * The record of each element function of a lazy `Map` that is the
 * element-wise application of an operator (`lazyBroadcastMap()` with no
 * `callee`): the operator, and for each source of the `Map`, the position
 * from 1 of its operand in the application. A map with a
 * `LazyBroadcastOrigin` has the error of its own eager loop instead, and
 * `lazyOperatorBroadcastFrame()` ignores this record for it.
 *
 * The eager loop evaluates the operator on each row: an element that is an
 * error is the value of the cell, with the frame of the operator and the
 * position of the operand (`Add(<error>, 1)`). The element function of the
 * lazy `Map` is a function literal, which gives an error argument back as it
 * is (`firstErrorArg()` in `function-utils.ts`, `rowError()` in
 * `library/map-lowering.ts`). The routes of the cell read this record and add
 * the frame (`lazyOperatorBroadcastFrame()`), so the error of a cell does not
 * depend on the size of the source. The key is the element function, as for
 * `LAZY_BROADCAST_ORIGINS`.
 */
const LAZY_OPERATOR_BROADCASTS = new WeakMap<
  Expression,
  { operator: string; positions: ReadonlyArray<number> }
>();

/**
 * The frame of the operator of the lazy `Map` `expr` (`LAZY_OPERATOR_BROADCASTS`)
 * for an error element of its source `k` (from 0), or `undefined` when `expr`
 * is not the lazy map of an operator. A `Map` that a user wrote has no
 * operator to name.
 */
export function lazyOperatorBroadcastFrame(
  expr: Expression,
  k: number
): ErrorFrame | undefined {
  if (!isFunction(expr, 'Map') || LAZY_BROADCAST_ORIGINS.has(expr.op1))
    return undefined;
  const record = LAZY_OPERATOR_BROADCASTS.get(expr.op1);
  const index = record?.positions[k];
  return index === undefined
    ? undefined
    : { operator: record!.operator, index };
}

/**
 * The element-wise application of a user function that a lazy `Map` stands
 * for. The eager loop of such an application gives a failed cell the frame
 * of the call and an `ErrorBroadcast` entry with the position of the element
 * (`annotateBroadcastErrors()` in `boxed-expression/boxed-function.ts`). The
 * lazy `Map` computes a cell with its element function, which knows neither
 * the call nor the position. The cell handlers of `Map` read this record and
 * give a failed cell the error of the eager loop (`lazyBroadcastCell()` in
 * `library/collections.ts`), so the error does not depend on the size of the
 * source.
 */
export type LazyBroadcastOrigin = {
  /** The function that the `ErrorBroadcast` entry names. */
  operator: string;
  /**
   * The error that the eager loop gives for the cell of `items`, one element
   * per source of the `Map` in the order of the sources, when it refuses one
   * of them before the function is applied; `undefined` when it refuses
   * none.
   */
  refusal?: (items: ReadonlyArray<Expression>) => Expression | undefined;
};

/**
 * The record of each element function of a lazy `Map` that is an
 * element-wise application. The key is the element function, not the `Map`:
 * the evaluation of a `Map` makes a new `Map` expression with the same
 * element function, so a map read through a symbol that holds it, or through
 * a view such as `Take`, keeps its record.
 *
 * The record is kept beside the expression and not in it, so the MathJSON of
 * the map and the values of its cells are those of the same `Map` written by
 * hand. A `Map` made again from that MathJSON has no record, and its failed
 * cells have the error of its element function alone.
 */
const LAZY_BROADCAST_ORIGINS = new WeakMap<Expression, LazyBroadcastOrigin>();

/** The element-wise application that the lazy `Map` `expr` stands for
 * (`LazyBroadcastOrigin`), or `undefined` for any other expression. */
export function lazyBroadcastOrigin(
  expr: Expression
): LazyBroadcastOrigin | undefined {
  return isFunction(expr, 'Map')
    ? LAZY_BROADCAST_ORIGINS.get(expr.op1)
    : undefined;
}

/**
 * `.N()` of an already-evaluated lazy `Map` — typically the hybrid-laziness
 * broadcast form (`Sin(Range(1, 10^8)).evaluate()`) — would otherwise be an
 * identity: the `Map` is already evaluated, it has no `evaluate` handler, and
 * without one the `numericApproximation` flag never reaches the elements, so
 * `each()`/`at()` keep producing EXACT values (`sin(1)`, `sin(2)`, …). This
 * breaks the `x.evaluate().N()` ≡ `x.N()` contract (`lazyBroadcastMap` wraps
 * the body in the numeric marker `NumericApproximation` only when the
 * broadcast is CONSTRUCTED under `.N()`).
 *
 * For a pure map, return a `Map` over the same sources with its mapping
 * function's body wrapped in `NumericApproximation(…)`, so every element
 * numericizes on access — laziness preserved. The marker gives the result of
 * the `.N()` method (an integer stays exact), not of the `N` operator.
 * Returns `undefined` when `expr` is not such a `Map`, or its body is already
 * wrapped in the marker or in `N` (idempotence: `x.N().N()` must not grow the
 * wrapping; a body in `N` is already numeric).
 *
 * An impure map whose walk can be kept supplies its own elements, so that
 * readers of a completed sample share the original map's draws.
 *
 * The rewrap is **memoized per original instance**: repeated `.N()` calls on
 * one logical `Map` return the *same* rewrapped instance, so any per-instance
 * state keyed on the rewrapped `Map` (the auto-compile cache in
 * `library/map-auto-compile.ts`) survives across top-level drains. The rewrap
 * depends on whether the reader needs the original sample, which can change when a name
 * is reassigned. A rewrap whose callback is the function literal a symbol
 * holds at this moment (see `boundLiteral` below) depends on the frame it was made
 * in, and is not memoized. The body `Map(h, [1, 2, 3])` of `f(h) := …` is one
 * instance for every application of `f`; a memoized rewrap would map the
 * callback of the first application in all later ones. Per-instance
 * semantics stay as item 40 ratified: a `subs()` or re-boxed copy is a new
 * original and runs cold.
 */
const lazyMapNRewraps = new WeakMap<
  Expression,
  { shareSample: boolean; value: Expression }
>();

/** A literal collection with fewer elements is searched element by element:
 * an index costs more than it saves. */
const ELEMENTS_BY_HASH_MIN_SIZE = 32;

/** The index of each large literal collection, built the first time a
 * membership is asked. An expression does not change, so the index stays
 * valid. */
const ELEMENTS_BY_HASH = new WeakMap<Expression, Map<number, Expression[]>>();

/**
 * The elements of the literal collection `expr`, grouped by their hash. Two
 * `isSame` elements always have the same hash, so a membership test by
 * `isSameValue()` reads only the elements that have the hash of the target:
 * its cost does not grow with the size of the collection, where a comparison
 * with every element made a walk that asks for the membership of each
 * element of another collection (the elements of a held `Union`) quadratic.
 */
function elementsByHash(
  expr: Expression & { ops: ReadonlyArray<Expression> }
): Map<number, Expression[]> {
  let index = ELEMENTS_BY_HASH.get(expr);
  if (index === undefined) {
    index = new Map();
    for (const op of expr.ops) {
      const bucket = index.get(op.hash);
      if (bucket === undefined) index.set(op.hash, [op]);
      else bucket.push(op);
    }
    ELEMENTS_BY_HASH.set(expr, index);
  }
  return index;
}

/**
 * The MathJSON of the body of the function literal `fn`, without the `Block`
 * of its canonical form when that block has one statement. It is read in the
 * MathJSON of the literal: written alone, a library constant that a parameter
 * hides (the base of `Exp(ExponentialE)` for a parameter `ExponentialE`) has
 * no `Module` qualifier, and a literal made again from it reads the parameter.
 */
export function literalBodyJson(
  fn: Expression
): MathJsonExpression | undefined {
  const json = fn.json;
  if (!isFunction(fn, 'Function') || !Array.isArray(json)) return undefined;
  const body = json[1] as MathJsonExpression;
  if (!isFunction(fn.op1, 'Block') || fn.op1.nops !== 1) return body;
  return Array.isArray(body) && body[0] === 'Block'
    ? (body[1] as MathJsonExpression)
    : undefined;
}

export function lazyMapNumericApproximation(
  ce: Expression['engine'],
  expr: Expression
): Expression | undefined {
  if (!isFunction(expr, 'Map')) return undefined;
  const fn = expr.op1;
  if (!isSymbol(fn) && !(isFunction(fn, 'Function') && fn.nops >= 1))
    return undefined;
  // A callback that writes to an enclosing scope cannot share a stored
  // walk. Keep the numeric marker on that callback so the compiler checks
  // its effects. The write test can be conservative about unknown effects,
  // so check the memo before giving up a sample (CE-5205).
  const shareSample =
    !expr.isPure && (writesNoVariable(fn) || elementMemoCanKeep(expr));
  const memo = lazyMapNRewraps.get(expr);
  if (memo?.shareSample === shareSample) return memo.value;

  // Wrap the body INSIDE the canonical `Block` wrapper: `Block` evaluates its
  // result without propagating the approximation flag, so `N(Block(sin(_)))`
  // stays exact — the `N` must sit directly on the returned expression.
  let body: Expression | undefined = undefined;
  if (isFunction(fn, 'Function')) {
    body = fn.op1;
    if (isFunction(body, 'Block') && body.nops === 1) body = body.op1;
    // Idempotence: the body already numericizes.
    if (body.operator === 'NumericApproximation' || body.operator === 'N')
      return undefined;
  }

  // Rebuilding an impure callback would give it a second element memo.
  // Read the original map first, then approximate each result (CE-5205).
  if (shareSample) {
    const rounded = mapNumericElements(expr);
    if (rounded !== expr && readsOnlyGlobalBindings(ce, expr))
      lazyMapNRewraps.set(expr, { shareSample, value: rounded });
    return rounded;
  }

  // A type that inference wrote for a parameter of the callback (the type of
  // the elements of the source) can be violated only by an assignment to
  // that parameter in the body. Each argument is an element of the source,
  // so it always has that type. An assignment makes the body impure (an
  // effect on its scope). So the rebuilt callback keeps the inferred types
  // only when the body is impure, as the exact route checks them on each
  // assignment. For a pure body they are left out: a typed parameter makes
  // an application evaluate its argument exactly before the call, where a
  // bare parameter lets the numeric marker read the argument as written
  // (`applyMarkerBody`, `function-utils.ts`).
  const keepInferredTypes = isFunction(fn, 'Function') && !fn.op1.isPure;

  let wrappedFn: Expression;
  // The function literal a value-bound symbol callback holds in the current
  // frame, when that is what the rewrap applies (closure branch below).
  let boundLiteral: Expression | undefined = undefined;
  // A bare symbol bound in the GLOBAL scope (`h` declared with
  // `ce.declare`, or assigned at the top level) survives every frame: its
  // name resolves to the same definition wherever the lazy result is read.
  // It takes the symbol branch below, whose callback APPLIES THE NAME, so
  // the application is checked against the definition's declared parameter
  // types (`h` declared `(x: integer) -> integer`: `Map(h, [1, 2.5])` under
  // `.N()` answered `[2, 5]` through the literal the symbol holds, which
  // carries no annotation, where `evaluate()` answers an error at the second
  // element) and broadcasts a collection element as a direct application
  // does. The closure branch is for a callback bound in a frame that the
  // reader of the lazy result does not see (a parameter, a block local).
  //
  // The same branch applies to a constant that a later program declared again
  // (`replacedConstant`): the name is boxed with the constant that the symbol
  // is bound to.
  const replacedConstant = replacedProgramConstant(fn);
  const globalCallback =
    isSymbol(fn) &&
    (replacedConstant !== undefined || isGlobalBinding(ce, fn.symbol));
  if (!globalCallback && readsOtherBindings(ce, fn)) {
    // A callback that reads a name that the current scope binds to another
    // definition (a closure, such as `x ↦ x/c` for a `c` local to a `Block`)
    // is not made again from MathJSON: a callback made again reads `c` in
    // the current scope. The new callback applies the callback as it is:
    // `(_1, …, _k) ↦ NumericApproximation(Apply(f, _1, …, _k))`. Its
    // parameters are not symbols of `f`, so that they do not bind a symbol
    // that `f` reads.
    //
    // A parameter type that inference wrote (`isInferredTypedParameter()`)
    // is the type of the exact elements of the source (`rational` for a
    // source of halves), and the marker applies `f` to the numeric
    // approximation of each element (`0.5` for `1/2`). So that type is
    // removed from `f`, or, when the body of `f` is impure, replaced by the
    // type of that approximation (`withApproximatedInferredParams()`). The
    // body of `f` is kept as it is, with its scope.
    //
    // A bare symbol callback that the current scope binds to a VALUE that is
    // a function literal (the parameter `h` of `f(h) := Map(h, [1, 2, 3])`
    // while `f` is applied, or a local `h := z ↦ 2z` of a `Block`) is
    // replaced by that literal. The elements of the lazy result are read
    // after the frame that binds `h` is gone, and the symbol does not
    // survive the canonicalization of the new callback as an operand:
    // `Apply(h, _1)` canonicalizes to the application `h(_1)`, whose head is
    // a NAME, resolved in the scope of the reader (a global function of the
    // same name, or nothing). The parameter substitution that runs when the
    // application returns rewrites symbol operands only
    // (`bindingKeyedSubs`, `function-utils.ts`), so it does not reach that
    // head either. The literal itself has no name to lose.
    //
    // The assignment of a function literal to a local of a `Block` can make
    // an OPERATOR definition, which keeps the literal it applies
    // (`_lambdaLiteral`). That literal is read too: without it,
    // `Block(h := x ↦ 2·Numerator(x), Map(h, [3/7])).N()` was
    // `[h(3/7)]`, where `evaluate()` gives `[6]`. A literal that is not
    // canonical (an `evaluate` handler written in MathJSON) is not read: it
    // is not bound to the scope where it was defined.
    boundLiteral = (() => {
      if (!isSymbol(fn)) return undefined;
      const def = ce.lookupDefinition(fn.symbol);
      const value = isValueDef(def)
        ? def.value.value
        : isOperatorDef(def) && def.operator._lambdaLiteral?.isCanonical
          ? def.operator._lambdaLiteral
          : undefined;
      return value !== undefined && isFunction(value, 'Function')
        ? value
        : undefined;
    })();
    const callee = isFunction(fn, 'Function')
      ? withApproximatedInferredParams(ce, fn)
      : (boundLiteral ?? fn);
    const symbols = new Set(fn.symbols);
    const params: Expression[] = [];
    let k = 0;
    for (let i = 1; i < expr.nops; i++) {
      do k += 1;
      while (symbols.has(`_${k}`));
      params.push(ce.symbol(`_${k}`, { canonical: false }));
    }
    const applied = ce._fn(
      'NumericApproximation',
      [ce._fn('Apply', [callee, ...params], { canonical: false })],
      { canonical: false }
    );
    wrappedFn = ce.function('Function', [applied, ...params]);
  } else if (isSymbol(fn)) {
    // A bare symbol callback (`Map(Sin, xs)`, `Map(f, xs, ys)`) has no body
    // to wrap. Build the function literal
    // `(_1, …, _k) ↦ NumericApproximation(f(_1, …, _k))` instead, with one
    // parameter per source, so that the elements numericize on access as
    // they do for a function literal callback.
    const params = expr.ops.slice(1).map((_, i) => `_${i + 1}`);
    const wrap = (): Expression =>
      ce.box([
        'Function',
        ['NumericApproximation', [fn.symbol, ...params]],
        ...params,
      ] as MathJsonExpression);
    wrappedFn =
      replacedConstant === undefined
        ? wrap()
        : withBorrowedBinding(ce, fn.symbol, replacedConstant, wrap);
  } else {
    // Rebuild the function literal from MathJSON rather than re-hosting the
    // canonical body: a canonical body is bound into the ORIGINAL literal's
    // parameter scope, and grafting it under a new `Function` would split
    // the bindings between the old and new scopes. The callback reads no
    // name that the current scope binds to another definition
    // (`readsOtherBindings()`), so the literal made again reads the same
    // definitions.
    //
    // When the body is impure (`keepInferredTypes`), the literal is left RAW
    // here. The MathJSON of a parameter does not include a type that the
    // element-type inference wrote (such as `Typed(q, "integer")` for a
    // source `Range(1, 3)`), so the literal made again has a bare parameter.
    // The canonicalization of the new `Map` below writes that type again
    // from the same source, but only on a raw literal. Canonicalized before,
    // the parameter was typed by its use in the body (`number`), and the
    // body could assign a value that the inferred type refuses: under
    // `.N()`, `q := q + 0.5` gave `[2.5, 3.5, 4.5]`, where `evaluate()`
    // gives an `incompatible-type` error for each element.
    const fnJson = fn.json;
    if (body === undefined || !Array.isArray(fnJson)) return undefined;
    const bodyJson = literalBodyJson(fn);
    if (bodyJson === undefined) return undefined;
    const json = [
      'Function',
      ['NumericApproximation', bodyJson],
      ...fnJson.slice(2),
    ] as MathJsonExpression;
    wrappedFn = keepInferredTypes
      ? ce.expr(json, { form: 'raw' })
      : ce.box(json);
  }
  if (wrappedFn.isCanonical && !wrappedFn.isValid) return undefined;
  const rewrapped = ce.function('Map', [wrappedFn, ...expr.ops.slice(1)]);
  if (!isFunction(rewrapped, 'Map') || !rewrapped.op1.isValid) return undefined;
  // The rewrap has the sources of `expr`, in the same order, and its element
  // function approximates the one of `expr`, so it stands for the same
  // element-wise application.
  const origin = lazyBroadcastOrigin(expr);
  if (origin !== undefined) LAZY_BROADCAST_ORIGINS.set(rewrapped.op1, origin);
  const operatorBroadcast = LAZY_OPERATOR_BROADCASTS.get(expr.op1);
  if (operatorBroadcast !== undefined)
    LAZY_OPERATOR_BROADCASTS.set(rewrapped.op1, operatorBroadcast);
  // A rewrap around the literal a symbol holds NOW is valid for this frame
  // only (see the memo note in the JSDoc). So is a rewrap of a `Map` that
  // reads a name bound in a scope other than the global scope: a `Map` in
  // the body of a callback or of a function is one expression for every
  // application, and the rewrap made in the first application read the
  // values of that application in all later ones.
  // `Map(k ↦ Map(j ↦ k + j, [10, 20]), [1, 2])` under `.N()` gave
  // `[[11, 21], [11, 21]]`, not `[[11, 21], [12, 22]]`.
  if (boundLiteral === undefined && readsOnlyGlobalBindings(ce, expr))
    lazyMapNRewraps.set(expr, { shareSample, value: rewrapped });
  return rewrapped;
}

/** Whether `expr` evaluates a body for its elements: an operand is a function,
 * or the operator has a scope (`Comprehension`). */
export function hasCallback(expr: Expression & FunctionInterface): boolean {
  return (
    expr.operatorDefinition?.scoped === true ||
    expr.ops.some((x) => x.type.matches('function'))
  );
}

/** Whether `value` is a lazy view that only selects or moves the elements of
 * its operands, such as `Reverse(xs)`. */
export function isViewWithoutCallback(
  value: Expression & FunctionInterface
): boolean {
  return value.isLazyCollection && !hasCallback(value);
}

/** The lazy operators whose elements are computed exactly when they are read,
 * also under a numeric request: a predicate must read the exact element, and
 * the statements of a comprehension run exactly. */
const EXACT_ELEMENT_OPERATORS: ReadonlySet<string> = new Set([
  'Comprehension',
  'DropWhile',
  'Filter',
  'ParallelComprehension',
  'TakeWhile',
]);

/**
 * Whether the lazy collection `xs` gives exact elements after an evaluation
 * under a numeric request: a `Filter` or a comprehension, or a view over one
 * (`Reverse(Filter(xs, p))`), or the exact list that `withExactElements()`
 * gives. False when each element is its own approximation (an integer, a
 * string, a boolean).
 */
export function givesExactElements(xs: Expression): boolean {
  if (EXACT_COLLECTIONS.has(xs)) return true;
  if (!isFunction(xs) || !xs.isLazyCollection || !isLibraryOperator(xs))
    return false;
  if (!EXACT_ELEMENT_OPERATORS.has(xs.operator))
    return isViewWithoutCallback(xs) && xs.ops.some(givesExactElements);
  const element = collectionElementType(xs.type.type);
  return (
    element === undefined ||
    element === 'never' ||
    !(
      isSubtype(element, 'integer') ||
      isSubtype(element, 'string') ||
      isSubtype(element, 'boolean')
    )
  );
}

/** The collection of the exact elements, for each value recorded with
 * `recordExactElements()`. */
const EXACT_ELEMENTS = new WeakMap<Expression, Expression>();

/** The collections that are not lazy among the values of `EXACT_ELEMENTS`. */
const EXACT_COLLECTIONS = new WeakSet<Expression>();

/** Record that `approximated` holds the approximations of the elements of
 * `exact` (`Sort(Filter(xs, p))` under a numeric request), and return it. */
export function recordExactElements(
  approximated: Expression,
  exact: Expression
): Expression {
  if (approximated === exact) return exact;
  EXACT_ELEMENTS.set(approximated, exact);
  if (!exact.isLazyCollection) EXACT_COLLECTIONS.add(exact);
  return approximated;
}

/**
 * The lazy collection of the numeric approximations of the elements of `xs`,
 * a collection for which `givesExactElements()` is true. It is the value of
 * `xs` under a numeric request: `Map(_1 ↦ NumericApproximation(_1), xs)`.
 *
 * An operator that has this value as an operand reads `xs` in its place
 * (`withExactElements()`), because its function must get the exact elements.
 *
 * `xs` itself when it has no elements to read yet (a source or a predicate that
 * reads a symbol with no value), or when it has keys, which a `Map` does not
 * keep.
 */
export function approximatedElements(xs: Expression): Expression {
  if (
    xs.isEnumerableCollection === false ||
    xs.type.matches('dictionary') ||
    (isFunction(xs) &&
      xs.ops.some((x) => x.type.matches('function') && x.unknowns.length > 0))
  )
    return xs;
  return mapNumericElements(xs);
}

/** Round the original elements lazily. A map can return a formula with
 * free names and still have a numeric part to approximate. */
function mapNumericElements(xs: Expression): Expression {
  const ce = xs.engine;
  const symbols = new Set(xs.symbols);
  let k = 1;
  while (symbols.has(`_${k}`)) k += 1;
  const param = ce.symbol(`_${k}`, { canonical: false });
  // The literal is not canonical: `Map` gives its parameter the type of the
  // elements of `xs`.
  const fn = ce._fn(
    'Function',
    [ce._fn('NumericApproximation', [param], { canonical: false }), param],
    { canonical: false }
  );
  const result = libraryFunction(ce, 'Map', [fn, xs]);
  return isFunction(result, 'Map') && result.isValid
    ? recordExactElements(result, xs)
    : xs;
}

/** The exact element, for each number that an operator read from a selection
 * and approximated. */
const EXACT_READS = new WeakMap<Expression, Expression>();

/** The number `value`, the approximation of `exact`, an element read from a
 * selection (`Last(Filter(xs, p))` under a numeric request), with `exact`
 * recorded for it. The result is a new object: `value` can be shared (the
 * infinity of the engine, the float that `Pi` keeps), and a record on it would
 * apply to every other use of that object. */
export function recordExactRead(
  value: Expression,
  exact: Expression
): Expression {
  if (value === exact || !isNumber(value)) return value;
  // With metadata, `number()` does not give a shared constant.
  const read = value.engine.number(value.numericValue, { metadata: {} });
  EXACT_READS.set(read, exact);
  return read;
}

/** The argument `arg` of a function that is applied under a numeric request:
 * the exact element, or the collection of the exact elements, when it is
 * recorded, and `arg` otherwise. The request applies to the value of the
 * function, which can jump (`x ↦ Floor(x^2)`). */
export function withExactRead(arg: Expression): Expression {
  return EXACT_READS.get(arg) ?? withExactElements(arg);
}

/** The number `value` without the exact element that is recorded for it: a
 * value of the operator `N` is a float. */
export function withoutExactRead(value: Expression): Expression {
  return EXACT_READS.has(value) && isNumber(value)
    ? value.engine.number(value.numericValue)
    : value;
}

/** The collection of the exact elements of `xs`, when they are recorded
 * (`recordExactElements()`), and `xs` otherwise. */
export function withExactElements(xs: Expression): Expression {
  return EXACT_ELEMENTS.get(xs) ?? xs;
}

/**
 * True when each name that the `Map` expression `expr` reads (a symbol, or
 * the function of a call, such as `h` in `Map(j ↦ h(j), xs)` for a
 * parameter `h` of a function), other than a parameter of its callback, is
 * bound in the global scope, or in no scope of the current chain. The value
 * that such a name gives does not depend on the frame where `expr` is
 * evaluated. A name of a scope inside the callback (the index of a `Sum`, a
 * local of a `Block`) can make the result `false`, which is safe: the
 * rewrap of `expr` is then not kept.
 */
function readsOnlyGlobalBindings(
  ce: Expression['engine'],
  expr: Expression
): boolean {
  if (!isFunction(expr)) return false;
  const params = callbackParameterNames(expr.op1);
  return !someNameRead(
    expr,
    (name) =>
      !params.has(name) &&
      ce.lookupDefinition(name) !== undefined &&
      !isGlobalBinding(ce, name)
  );
}

/**
 * The function literal `fn`, made again for an application to the numeric
 * approximation of each of its arguments (the closure branch of
 * `lazyMapNumericApproximation()`, and the `N` operator over a lazy `Map`,
 * `elementOf()` in `library/core.ts`). `fn` is returned as it is when no
 * parameter has a type that inference wrote (`isInferredTypedParameter()`).
 *
 * Such a type is the type of the exact elements of the source (`rational`
 * for a source of halves), and the approximation of an element can have
 * another type (`0.5` for `1/2`). When the body of `fn` is pure, the type
 * is removed: the body cannot assign the parameter, so the type can only
 * refuse an argument. When the body is impure, it can assign the
 * parameter, and the exact route refuses an assignment that the type does
 * not admit (`q := q + 0.5` with `q` inferred `integer` from
 * `Range(1, 3)`). The type is then replaced by the type of the approximation
 * (`numericApproximationParamType()`), or removed when there is no such
 * simple type. The body of `fn` is kept as it is, with its scope.
 */
export function withApproximatedInferredParams(
  ce: Expression['engine'],
  fn: Expression
): Expression {
  if (!isFunction(fn, 'Function')) return fn;
  // A parameter with a default value is read inside its `Optional`, which
  // keeps its default operand.
  if (
    !fn.ops
      .slice(1)
      .some((p) => isInferredTypedParameter(optionalParameterTarget(p)))
  )
    return fn;
  const keepTypes = !fn.op1.isPure;
  const approximated = (p: Expression): Expression => {
    if (!isFunction(p) || !isInferredTypedParameter(p)) return p;
    const t =
      keepTypes && isString(p.op2)
        ? numericApproximationParamType(
            parseTypeOperand(p.op2) ?? parseType(p.op2.string, ce._typeResolver)
          )
        : undefined;
    if (t === undefined) return p.op1;
    const typeOperand = resolvedTypeOperand(ce, typeToString(t), t);
    markInferredTypeOperand(typeOperand);
    return ce._fn('Typed', [p.op1, typeOperand], { canonical: false });
  };
  return ce._fn('Function', [
    fn.op1,
    ...fn.ops.slice(1).map((p) =>
      isFunction(p, 'Optional')
        ? ce._fn('Optional', [approximated(p.op1), ...p.ops.slice(1)], {
            canonical: false,
          })
        : approximated(p)
    ),
  ]);
}

/**
 * The type of the numeric approximation of a value of type `t`, for a
 * callback parameter whose argument is approximated before the call. A
 * numeric approximation keeps an integer exact, so an integer type is kept.
 * A non-integer exact number becomes a float: a subtype of `real` gives
 * `real`, of `complex` gives `complex`, of `number` gives `number`. A
 * `string` or `boolean` type is kept: the approximation does not change such
 * a value. Any other type (a collection, a union with a collection) gives
 * `undefined`: the parameter is then left without a type.
 */
function numericApproximationParamType(t: Type): Type | undefined {
  if (isSubtype(t, 'integer')) return t;
  if (isSubtype(t, 'real')) return 'real';
  if (isSubtype(t, 'complex')) return 'complex';
  if (isSubtype(t, 'number')) return 'number';
  if (isSubtype(t, 'string') || isSubtype(t, 'boolean')) return t;
  return undefined;
}

/**
 * True when `name` is bound in the GLOBAL scope of `ce` as seen from the
 * current scope: the scope that binds it is the root of the scope chain
 * (the library's definitions) or the root's child (the engine's global
 * scope, where `ce.declare` and a top-level assignment bind). A parameter
 * of an enclosing function or a local of a block is bound in a scope below
 * those, which a reader outside the frame does not see.
 */
function isGlobalBinding(ce: Expression['engine'], name: string): boolean {
  let scope: Scope | null = ce.context.lexicalScope;
  let holder: Scope | null = null;
  let top: Scope | null = scope;
  while (scope) {
    if (holder === null && scope.bindings.has(name)) holder = scope;
    top = scope;
    scope = scope.parent;
  }
  if (holder === null || top === null) return false;
  return holder === top || holder.parent === top;
}

/**
 * Window geometry extracted from a windowing operator expression by
 * {@link windowedCollectionOps}.
 * - `src`: the source collection being windowed.
 * - `size`: window length.
 * - `step`: distance between consecutive window starts.
 * - `keepPartial`: whether the trailing partial window is emitted (chunk form)
 *   or dropped (complete-windows-only form).
 */
export interface WindowedParams {
  src: Expression;
  size: number;
  step: number;
  keepPartial: boolean;
}

/**
 * A parameterized builder for the geometric `collection` handlers shared by
 * the windowing operators — `Partition` (chunk form `Partition(xs, n)` and
 * sliding-window form `Partition(xs, n, step)`) and `SlidingWindow(xs, k,
 * step?)`. `getParams(expr)` extracts the window geometry from a given operator
 * expression, or returns `undefined` for a form that has no lazy view (e.g.
 * `Partition`'s predicate form) or has invalid parameters (`size <= 0`,
 * `step <= 0`, non-integer) — in which case EVERY facet returns `undefined`,
 * leaving the expression fully inert.
 *
 * Forms (mirror the eager evaluate paths exactly):
 * - Chunk (`Partition(xs, n)`): consecutive size-`n` chunks; the trailing
 *   partial chunk is KEPT → `size = step = n`, `keepPartial = true`.
 * - Sliding window (`Partition(xs, n, step)`, `SlidingWindow(xs, k, step?)`):
 *   only COMPLETE windows are emitted → `keepPartial = false`.
 *
 * The `at` and `iterator` handlers, which read the source, are added by
 * `stringAwareWindowedCollectionOps()` (`library/collections.ts`), with the
 * asynchronous walk that shares their code.
 */
export function windowedCollectionOps(
  getParams: (collection: Expression) => WindowedParams | undefined
): Omit<CollectionHandlers, 'at' | 'iterator'> {
  // Number of windows produced from a source of length `n`.
  const windowCount = (p: WindowedParams, n: number): number => {
    if (!Number.isFinite(n)) return Infinity;
    if (p.keepPartial) return Math.ceil(n / p.size);
    return n >= p.size ? Math.floor((n - p.size) / p.step) + 1 : 0;
  };

  return {
    isLazy: () => true,
    count: (expr) => {
      const p = getParams(expr);
      if (p === undefined) return undefined;
      const n = smallCount(p.src);
      if (n === undefined) return undefined;
      return windowCount(p, n);
    },
    isFinite: (expr) => {
      const p = getParams(expr);
      if (p === undefined) return undefined;
      return p.src.isFiniteCollection;
    },
    isEnumerable: (expr) => {
      const p = getParams(expr);
      if (p === undefined) return undefined;
      // Windows are cut from the source's elements: no source walk, no
      // windows (`count` reports 0 for an unknown-length source, which a
      // consumer would otherwise read as an empty result).
      return p.src.isEnumerableCollection;
    },
    isEmpty: (expr) => {
      const p = getParams(expr);
      if (p === undefined) return undefined;
      const n = smallCount(p.src);
      if (n === undefined) return undefined;
      return windowCount(p, n) === 0;
    },
  };
}

export function repeat(
  value: Expression,
  count?: number
): Iterator<Expression> {
  if (typeof count === 'number') {
    if (count < 0) count = 0;
    return {
      next() {
        if (count === 0) return { done: true, value: undefined };
        count!--;
        return { done: false, value };
      },
    };
  }
  // Infinite iterator
  return {
    next() {
      return { done: false, value };
    },
  };
}

/**
 * Does `x` supply CELLS to a zip, or is it lifted whole into every cell?
 *
 * A collection supplies cells; anything else is repeated. A STRING is the
 * exception: it is an indexed collection of its characters, yet it stays
 * ATOMIC under broadcast, so `String("x=", [1, 2])` must lift `"x="` into both
 * cells rather than pair `"x"` with `1` and `"="` with `2`. Same rule as
 * `isBroadcastableCollection`, applied at the zip.
 *
 * Wider than `isBroadcastableCollection` in one respect: it accepts a
 * collection that is not INDEXED, such as a set, which that predicate rejects.
 * A broadcast arm that decides which operands supply cells and then hands the
 * operands to `zip` must therefore gate on THIS predicate, or an operand it
 * meant to lift whole silently supplies cells instead.
 *
 * A finite collection whose elements cannot be walked (`QuotientRing(Integers,
 * 5)`, see {@link isWalkableFiniteCollection}) does not supply cells either:
 * it would supply none, and the zip would end at once with no rows. It is
 * lifted whole instead.
 */
export function zipParticipates(x: Expression): boolean {
  if (x.isFiniteCollection === true && !isWalkableFiniteCollection(x))
    return false;
  // A tuple is not a collection, but `zip` reads its components
  // (`tupleComponents()`), by position or whole beside a list.
  if (tupleComponents(x) !== undefined) return true;
  return x.isCollection && !isTextAtom(x);
}

/**
 * True when `x` is a collection that is not indexed: a set, an interval, a
 * dictionary, or a symbol whose value is one of these. Such a collection has
 * no positions, so the element-wise broadcast of a built-in operator must not
 * pair its elements with the cells of a list. {@link zip} accepts it (see
 * {@link zipParticipates}), so a broadcast arm must test for it before it
 * calls {@link zip}.
 *
 * When such an operand is at a number parameter, the broadcast arm declines,
 * and the evaluate handler of the operator gets the whole operand, as it does
 * when the other operands are scalars. A numeric operator then answers the
 * `incompatible-type` error for the set: `Power([1, 2, 3], Set(1, 2))` is the
 * same error as `Power(Set(1, 2), 2)`. At another parameter, the operand is
 * used whole in every cell (`String([1, 2], Set(3, 4))`).
 *
 * The test reads the value of `x`, not its type: an eager producer that is
 * not evaluated yet (`Unique([1, 2])`) has `isCollection === false`, so it
 * is not refused here, and it broadcasts when it is evaluated to a list.
 */
export function isUnindexedCollectionOperand(x: Expression): boolean {
  return x.isCollection === true && x.isIndexedCollection === false;
}

/**
 * Whether `x` is a collection without positions by its value: a set or a
 * dictionary, written or held by a symbol of a wider declared type
 * (`collection<integer>`, `unknown`), or a view over such a collection: a
 * `Map`, a `Filter`, a `Dedup`, a `Join` or an `Append`.
 *
 * The test reads the type of the VALUE: a restricted list (`If(c, L)`, typed
 * as the list `L` and an indexed collection) is not such a collection. Its
 * value is a list when it is present.
 *
 * A `Map` or a `Filter` keeps the positions of its source, so over a source
 * without positions it has none. Its type does not show it: the `Map` of a
 * dictionary is typed `collection<…>`, which an indexed collection also
 * matches. A `Map` with several sources pairs their elements in the order of
 * the walk, so it has no positions when one of its sources has none. A `Map`
 * over a source that has no value yet (`Map(f, x)`) is not such a
 * collection: its value can have positions.
 *
 * A `Dedup` keeps the elements of its source in the order of its walk, as a
 * `Filter` does (`Take(Dedup(Map(f, d)), 1)` was `[1]`). A `Join` with one
 * operand without positions is a set, a dictionary, or a collection that can
 * repeat elements (`Join(Map(f, d), [1])`), so it has no positions either:
 * `Take(Join(Map(f, d), Map(f, d)), 2)` was `[1, 6]`. An `Append` keeps the
 * kind of the collection that it extends, its first operand. The other
 * operands are elements: a set among them does not decide.
 *
 * `seen` holds the views already read: two symbols can hold views of each
 * other (`a := Filter(b, p)`, `b := Filter(a, p)`), and such a cycle has no
 * value, so the answer for it is `false`.
 */
export function hasNoPositionsByValue(
  x: Expression,
  seen?: Set<Expression>
): boolean {
  if (!x.isCollection || x.isIndexedCollection) return false;
  const value = isSymbol(x) ? (x.value ?? x) : x;
  if (provablyDisjoint(value.type.type, INDEXED_COLLECTION_SHAPE_TYPE))
    return true;
  if (value === x && isSymbol(x)) return false;
  seen ??= new Set();
  if (seen.has(value)) return false;
  seen.add(value);
  // A symbol can hold another symbol (`t := u`), whose value is read in turn.
  if (isSymbol(value)) return hasNoPositionsByValue(value, seen);
  if (!isFunction(value)) return false;
  const sources =
    value.operator === 'Map'
      ? value.ops.slice(1)
      : value.operator === 'Join'
        ? value.ops
        : value.operator === 'Filter' ||
            value.operator === 'Dedup' ||
            value.operator === 'Append'
          ? value.ops.slice(0, 1)
          : [];
  return sources.some((s) => hasNoPositionsByValue(s, seen));
}

/**
 * Whether `expr` is a `Map` with several sources, one of which has no
 * positions by its value ({@link hasNoPositionsByValue}). Such a `Map` pairs
 * the elements of its sources by position (`Map(f, xs, ys) = [f(x1, y1), …]`),
 * so it has no value: its evaluation is an `incompatible-type` error, and its
 * elements cannot be read. A `Map` with one source pairs nothing.
 */
export function pairsUnindexedSource(expr: Expression): boolean {
  return (
    isFunction(expr, 'Map') &&
    expr.nops > 2 &&
    expr.ops.some((x, i) => i > 0 && hasNoPositionsByValue(x))
  );
}

/**
 * True when the type of `x` is a set or a string. Then `|x|` (the operator
 * `Abs`) is the number of elements of `x`, that is `Count(x)`: the
 * cardinality of a set, and the length of a string.
 *
 * Examples of such operands: a `Set` literal, `EmptySet`, an `Interval`, a
 * number set such as `Integers`, `QuotientRing(Integers, 5)`, `Union(A, B)`,
 * a symbol declared as a set, a string literal.
 *
 * The test reads the TYPE, so that a set-typed symbol with no value (`S`
 * declared as `set<integer>`) is a cardinality too. A list, a tuple or a
 * dictionary is not: `Abs` of a list or a tuple is the absolute value of each
 * element or the norm of a point, and `Abs` of a dictionary is an error.
 */
export function isCardinalityOperand(x: Expression): boolean {
  const type = x.type;
  return type.matches(BARE_SET_STRUCTURAL_TYPE) || type.matches('string');
}

/**
 * The rows of a broadcast over `items`: the items for which `participates`
 * is true are zipped (shortest length wins, as in {@link zip}), and every
 * other item is repeated WHOLE in each row, a set or a tuple included, even
 * when no list sits beside it. `participates` reads the item and its
 * position.
 */
export function zipBroadcast(
  items: ReadonlyArray<Expression>,
  participates: (x: Expression, i: number) => boolean
): Iterator<Expression[]> {
  const columns = items.filter(participates);
  const inner = zip(columns);
  return {
    next() {
      const { done, value } = inner.next();
      if (done) return { done: true, value: undefined };
      let k = 0;
      return {
        done: false,
        value: items.map((x, i) => (participates(x, i) ? value[k++] : x)),
      };
    },
  };
}

/**
 * Pull once more from each iterator of `iters` for which `full[k]` is true:
 * the caller has taken from it as many elements as the count of its
 * collection. The pull lets the walk observe its end, and a walk that
 * observes its end commits its elements as the element memo of the
 * collection (`collection-element-memo.ts`). Without it the walk stays
 * suspended, and the next read of the same collection walks it again: for a
 * collection of random draws, `Add(h, 10)` and a later read of `h` then used
 * different draws. An iterator of a longer or unknown-length collection is
 * left as it is, so a shortest-zip consumer does not compute an element that
 * it does not use.
 */
function finishWalks(
  iters: ReadonlyArray<Iterator<Expression> | undefined>,
  full: ReadonlyArray<boolean>
): void {
  for (let k = 0; k < iters.length; k++) if (full[k]) iters[k]?.next();
}

/**
 * Zips together multiple collections into a single iterator.
 *
 * Example:
 * ```typescript
 * const a = ce.expr(['List', 1, 2, 3]);
 * const b = ce.expr(['List', 4, 5, 6]);
 * const zipped = zip([a, b]);
 * for (const [x, y] of zipped) {
 *   console.log(x, y); // 1 4, 2 5, 3 6
 * }
 * ```
 *
 * An item that is not a collection, or that is a string, is repeated in each
 * row. A tuple is read by position only when no item that supplies cells is a
 * list; beside a list it is repeated whole ({@link liftsTuples}).
 */
export function zip(items: ReadonlyArray<Expression>): Iterator<Expression[]> {
  if (items.length === 0) {
    return {
      next() {
        return { done: true, value: undefined };
      },
    };
  }

  if (items.length === 1) {
    const item = items[0];
    // A STRING is atomic under broadcast — see `zipParticipates` above.
    const iter = zipParticipates(item) ? item.each() : undefined;
    if (!iter) {
      // Return the value, then be done
      let done = false;
      return {
        next() {
          if (done) return { done, value: undefined };
          done = true;
          return { done: false, value: [item] };
        },
      };
    }
    return {
      next() {
        const next = iter.next();
        if (next.done) return { done: true, value: undefined };
        return { done: false, value: [next.value] };
      },
    };
  }

  // Get the length of the shortest collection. A count can be a `bigint` (a
  // finite count that is not a safe integer), so the minimum uses `<`, which
  // compares a `bigint` and a `number` correctly; `Math.min()` throws for a
  // `bigint`. Reading such a count as unknown gave it the fallback length 1,
  // and the zip stopped after one row.
  // Beside a list, a tuple is repeated whole in each cell (`liftsTuples`).
  const tuplesLifted = liftsTuples(items);
  const cells = (x: Expression): boolean =>
    zipParticipates(x) && !(tuplesLifted && isTuple(x));
  const counts = items.map((x) => (cells(x) ? x.count : Infinity));
  const shortest = counts.reduce<number | bigint>((min, n) => {
    const m = n ?? 1;
    return m < min ? m : min;
  }, Infinity);

  // When no item supplies cells, every item is repeated and the zip would
  // never end. Yield one row that holds each item whole, as for a single
  // item that does not supply cells.
  if (shortest === Infinity) {
    let done = false;
    return {
      next() {
        if (done) return { done, value: undefined };
        done = true;
        return { done: false, value: [...items] };
      },
    };
  }

  // If the shortest collection is empty, return an empty iterator
  if (shortest === 0) {
    return {
      next() {
        return { done: true, value: undefined };
      },
    };
  }

  // Get iterators for each item
  // If an item is not a collection, repeat it
  const iterators = items.map((x) => (cells(x) ? x.each() : repeat(x)));
  let count = 0;

  // Return an iterator that zips the items
  return {
    next() {
      if (count >= shortest) {
        return { done: true, value: undefined };
      }
      const values = iterators.map((x) => x.next());
      // An iterator that runs dry BEFORE the advertised `shortest` — a lazy
      // view whose `count` is knowable while its `at`/`iterator` cannot answer
      // (a `RotateLeft` with an unresolved offset) — ends the zip here. The
      // previous `x.value!` trusted `count` and spliced `undefined` into the
      // result, building a `List` whose cells were `undefined`: every later
      // reader of that list (`.toString()` first) crashed on a raw
      // `TypeError`, far from the cause. Ending early is the documented
      // shortest-zip semantics and cannot change a well-formed zip, where
      // every iterator yields `shortest` elements.
      if (values.some((x) => x.done === true || x.value === undefined))
        return { done: true, value: undefined };
      count += 1;
      // The last row: an item whose known count is `shortest` has given
      // every element, so its walk is finished (see `finishWalks`). A
      // `bigint` count is above `Number.MAX_SAFE_INTEGER`, so a zip with
      // such a `shortest` never reaches its last row.
      if (count === shortest)
        finishWalks(
          iterators,
          counts.map((n) => n === shortest)
        );
      return { done: false, value: values.map((x) => x.value!) };
    },
  };
}

/**
 * Describes a collection that contains EVERY value of an element type that
 * satisfies a sign constraint. The mathematical number sets are all of this
 * shape: `Integers` is every value of type `integer` with no sign
 * constraint, `PositiveNumbers` every value of type `real` whose sign is
 * `positive`, and so on.
 *
 * Saturation is what makes the shape usable for inclusion: because such a set
 * omits no value of its description, any collection whose own element type and
 * sign fit inside the description is a subset of it — no enumeration, and the
 * answer holds for an infinite or oversized candidate subset too. A collection
 * that merely HAPPENS to have those elements (`Set(1, 2)`, whose element type
 * is also `integer`) carries no such guarantee, which is why membership
 * in this table is declared, not inferred from `elttype`/`eltsgn`.
 */
export interface TypeSaturatedSet {
  /** The type every value of the set has, and every value of which is in it */
  elementType: Type;
  /** The sign every element has, or `undefined` for no sign constraint */
  sign: Sign | undefined;
}

/**
 * The type-saturated sets, keyed by the symbol that names them. Populated by
 * `declareTypeSaturatedSet()` as the number-set definitions are built
 * (`library/sets.ts`), so the table cannot drift from the definitions it
 * describes.
 */
const TYPE_SATURATED_SETS = new Map<string, TypeSaturatedSet>();

/**
 * Record that the set named `name` contains every value matching `shape`, and
 * return the shape so a definition can keep using it. See
 * {@linkcode TypeSaturatedSet}.
 */
export function declareTypeSaturatedSet(
  name: string,
  shape: TypeSaturatedSet
): TypeSaturatedSet {
  TYPE_SATURATED_SETS.set(name, shape);
  return shape;
}

/** The shape of `expr` if it is a declared type-saturated set, else `undefined` */
export function typeSaturatedShape(
  expr: Expression
): TypeSaturatedSet | undefined {
  const name = sym(expr);
  if (name === undefined) return undefined;
  return TYPE_SATURATED_SETS.get(name);
}

/**
 * Does the sign constraint `a` IMPLY the sign constraint `b` — i.e. is every
 * value whose sign is `a` also of sign `b`?
 *
 * `undefined` means "no constraint" on the `b` side (everything implies it)
 * and "constraint unknown" on the `a` side (it implies nothing but the absence
 * of a constraint). Both readings coincide with the lattice order, so one
 * function serves both.
 */
function signImplies(a: Sign | undefined, b: Sign | undefined): boolean {
  if (b === undefined) return true;
  if (a === undefined) return false;
  if (a === b) return true;
  if (a === 'zero') return b === 'non-negative' || b === 'non-positive';
  if (a === 'positive') return b === 'non-negative' || b === 'not-zero';
  if (a === 'negative') return b === 'non-positive' || b === 'not-zero';
  // `unsigned` is NOT the top of this lattice: it is the specific claim that a
  // value has an imaginary part or is NaN (`Sign` in `types-definitions.ts`),
  // so no real-signed constraint implies it. "No constraint" is spelled
  // `undefined`, handled above.
  return false;
}

/**
 * Is every value described by `a` also described by `b`? Both describe a set
 * of values as an element type plus a sign constraint — see
 * {@linkcode TypeSaturatedSet}.
 */
export function shapeIncludedIn(
  a: TypeSaturatedSet,
  b: TypeSaturatedSet
): boolean {
  return isSubtype(a.elementType, b.elementType) && signImplies(a.sign, b.sign);
}

/**
 * The `subsetOf` handler shared by every type-saturated set: decides
 * `self ⊆ other` by comparing descriptions, with no enumeration.
 *
 * Answering `false` (rather than "undecided") when the descriptions do not fit
 * is sound because these sets are non-empty: if `self`'s element type is not a
 * subtype of `other`'s, or its sign constraint is looser, then `self` holds a
 * value `other` does not.
 */
export function typeSaturatedSubsetOf(
  self: TypeSaturatedSet
): (
  collection: Expression,
  other: Expression,
  strict: boolean
) => boolean | undefined {
  return (_collection, other, strict) => {
    const target = typeSaturatedShape(other);
    if (target === undefined) {
      // `other` is described some other way. A type-saturated set is infinite
      // — every element type these sets are built on has infinitely many
      // values — so a FINITE `other` demonstrably cannot contain it. For an
      // infinite `other` the descriptions cannot be compared and the relation
      // is left undecided: a collection with an element type wide enough may
      // still omit values (the even integers omit the odd ones), so a `false`
      // here would be a claim this handler cannot support.
      return other.isFiniteCollection === true ? false : undefined;
    }
    if (!shapeIncludedIn(self, target)) return false;
    // A strict subset must not be the same set. Two descriptions denote the
    // same set exactly when each includes the other.
    if (strict && shapeIncludedIn(target, self)) return false;
    return true;
  };
}

/**
 * Default `subsetOf` handler: decide `a ⊆ b` by testing every element of `a`
 * for membership in `b`.
 *
 * Per the handler contract (`types-definitions.ts`), the receiver is the
 * candidate SUBSET.
 */
export function collectionSubset(
  a: Expression,
  b: Expression,
  strict: boolean
): boolean | undefined {
  // Fast path: when `b` contains every value of an element type and sign, `a`
  // is a subset of it as soon as `a`'s own element type and sign fit that
  // description — no walk, so it also answers for an infinite or oversized
  // `a` (`Range(1, 10^9) ⊆ Integers`).
  const bShape = typeSaturatedShape(b);
  if (bShape) {
    const handlers = a.baseDefinition?.collection;
    // The `elttype` handler is preferred over the type: it is never wider
    // than the type, and it can be narrower where the head knows more than
    // its declared element type says. The type is the fallback for a
    // collection with no such handler, and is an upper bound on the elements
    // either way. (A `Range` types `indexed_collection<integer>` and its
    // handler reports `integer`; the two now denote the same set,
    // since the bare name `integer` is itself finite and an infinite
    // endpoint marks extent rather than naming a member.)
    const elementType =
      handlers?.elttype?.(a) ?? collectionElementType(a.type.type);
    if (
      elementType !== undefined &&
      elementType !== 'unknown' &&
      shapeIncludedIn({ elementType, sign: handlers?.eltsgn?.(a) }, bShape)
    ) {
      // `b` is infinite (see `typeSaturatedSubsetOf`), so a finite `a` is a
      // proper subset. An infinite `a` may still equal `b`, so leave `strict`
      // to the walk below.
      if (!strict || a.isFiniteCollection === true) return true;
    }
    // A miss proves nothing: `elttype`/`eltsgn` are widenings of what `a`
    // actually holds. Fall through to the elementwise walk.
  }

  if (!isWalkableFiniteCollection(a)) return undefined;
  // Walking an enormous `a` (`Range(1, 10^9)`) would cost more than the answer
  // is worth; leave it undecided rather than spend unbounded time.
  const aSize = a.count;
  if (aSize === undefined || aSize > MAX_SIZE_EAGER_COLLECTION)
    return undefined;

  // All elements of a must be in b
  for (const x of a.each()) {
    const inB = b.contains(x);
    if (inB === undefined) return undefined;
    if (inB === false) return false;
  }

  // A strict subset (a ⊂ b) must have at least one element of `b` that is not
  // in `a`.
  if (strict) {
    // An infinite `b` cannot be exhausted by a finite `a`.
    if (b.isFiniteCollection === false) return true;
    if (!isWalkableFiniteCollection(b)) return undefined;
    const bSize = b.count;
    if (bSize === undefined || bSize > MAX_SIZE_EAGER_COLLECTION)
      return undefined;
    // Look for that element rather than comparing SIZES. A collection's
    // elements may repeat — `List` admits duplicates where `Set` does not — so
    // size is not a stand-in for extensional equality in either direction:
    // `List(1, 1)` and `List(1)` have different sizes and the same elements,
    // while `List(1, 1)` and `List(1, 2)` have the same size and different
    // ones.
    for (const y of b.each()) {
      const inA = a.contains(y);
      if (inA === undefined) return undefined;
      if (inA === false) return true;
    }
    return false;
  }
  return true;
}

/** Whether a literal has a `Tail` element, by literal: a read at one index
 * would otherwise scan the operands. */
const HAS_TAIL_ELEMENT = new WeakMap<Expression, boolean>();

/**
 * The literal that a direct read of `expr` reads (`.count`, `.at()`,
 * `.each()` of a literal that is not evaluated), when `expr` has a `Tail`
 * element (`[Tail(u)]`): the literal with the operands of `u` in its place. The canonical `Tail` has a symbol or a value as its operand,
 * so its evaluation runs no function. Any other call that can give a
 * `Sequence` is read as written here: a direct read must not run it. The
 * evaluation of a lazy operator does not depend on this function
 * (`isLiteralWithSequenceElement()`).
 */
function literalWithTailOperands(expr: Expression): Expression {
  if (!isFunction(expr)) return expr;
  return expr.engine.function(
    expr.operator,
    expr.ops.map((x) => (isTailCall(x) ? x.evaluate() : x))
  );
}

/**
 * Whether the call of `head` with `nops` operands, the first of type `base`,
 * reads one element of an indexed collection or a tuple. Such an element is
 * never a `Sequence`, so the read is one element of a literal, whatever its
 * type. The default of `First(xs, default)` can be a `Sequence`, and so can a
 * value of a dictionary, which is stored as it is. `At` with several indices
 * can end in a dictionary (`rows[1]["a"]`), so it is not such a read.
 */
export function readsOneElement(
  head: string,
  nops: number,
  base: Type | undefined
): boolean {
  if (base === undefined) return false;
  if (head === 'At')
    return (
      nops === 2 &&
      (isSubtype(base, 'indexed_collection<any>') || isSubtype(base, 'tuple'))
    );
  return nops === 1 && ['First', 'Second', 'Third', 'Last'].includes(head);
}

/** Whether `x`, an element of a literal, is a call typed `collection`, which
 * can evaluate to a `Sequence`. */
function mayGiveSequence(x: Expression): boolean {
  if (!isFunction(x)) return false;
  const t = x.type.type;
  // A point or a row: no subtype test for each element of a long list.
  if (typeof t !== 'string' && (t.kind === 'tuple' || t.kind === 'list'))
    return false;
  return (
    t !== 'any' &&
    t !== 'unknown' &&
    isSubtype('collection', t) &&
    !x.isCollection &&
    !readsOneElement(x.operator, x.nops, x.ops[0]?.type.type)
  );
}

function isTailCall(x: Expression): boolean {
  return isFunction(x, 'Tail') && x.nops === 1 && isLibraryOperator(x, 'Tail');
}

/** `handlers`, the handlers of a literal, with each read of the elements
 * made on `literalWithTailOperands()`. `holdsElements` is false for an
 * application whose operands are not its elements (a set comprehension). */
export function readingTailOperands(
  handlers: CollectionHandlers,
  holdsElements: (expr: Expression) => boolean = () => true
): CollectionHandlers {
  const { count, isEmpty, contains, iterator, at, indexWhere, elttype } =
    handlers;
  const hasTail = (x: Expression): boolean => {
    if (!isFunction(x) || x._numericStore !== undefined) return false;
    let result = HAS_TAIL_ELEMENT.get(x);
    if (result === undefined) {
      result = x.ops.some(isTailCall) && holdsElements(x);
      HAS_TAIL_ELEMENT.set(x, result);
    }
    return result;
  };
  const read = (x: Expression) => (hasTail(x) ? literalWithTailOperands(x) : x);
  return {
    ...handlers,
    // The types of the operands of `u` are not known before the evaluation.
    elttype: elttype && ((x) => (hasTail(x) ? 'unknown' : elttype(x))),
    count: (x) => count(read(x)),
    isEmpty: isEmpty && ((x) => isEmpty(read(x))),
    contains: contains && ((x, target) => contains(read(x), target)),
    iterator: iterator && ((x) => iterator(read(x))),
    // An element before the first `Tail` does not need the operands of `u`.
    at:
      at &&
      ((x, index) =>
        !hasTail(x) ||
        (typeof index === 'number' &&
          index > 0 &&
          isFunction(x) &&
          index <= x.nops &&
          !x.ops.slice(0, index).some(isTailCall))
          ? at(x, index)
          : at(read(x), index)),
    indexWhere: indexWhere && ((x, test) => indexWhere(read(x), test)),
  };
}

function basicCollectionIndexWhere(
  expr: Expression,
  predicate: (element: Expression) => boolean
): number | undefined {
  if (!isFunction(expr)) return undefined;
  const store = expr._numericStore;
  if (store !== undefined) {
    for (let i = 0; i !== store.length; i += 1)
      if (
        predicate(
          boxStoreElement(expr.engine, store[i], expr._numericStoreFloats)
        )
      )
        return i + 1;
    return undefined;
  }
  for (let i = 0; i !== expr.nops; i += 1)
    if (predicate(expr.ops[i]!)) return i + 1;

  return undefined;
}

function collectionIndexWhere(
  expr: Expression,
  predicate: (element: Expression) => boolean
): number | undefined {
  if (expr.isIndexedCollection !== true) return undefined;

  // Stream via `each()` rather than probing `at(1), at(2), …`: for a lazy
  // collection with an O(n) `at()` (e.g. `Comprehension`) the repeated-`at`
  // walk is O(k²); a single stream is linear. A deadline checkpoint (strided
  // to amortize `Date.now()`) means an unbounded search — `IndexOf` of a
  // never-matching value in an infinite collection — aborts at the active
  // `withTimeLimit` span deadline, if any
  // with the usual timeout `CancellationError` instead of hanging forever.
  //
  // The walk over a source that is not known to be finite is capped at
  // `ce.iterationLimit` elements, with or without a deadline (the deadline is
  // a wall-clock backstop, the cap bounds the work), and reports the
  // `iteration-limit-exceeded` cancellation, as the `Filter` iterator does:
  // `IndexOf(Repeat(6), 5)` walked forever (found 2026-09-29 with issue
  // #368). The index-search operators turn that cancellation into "no
  // answer" (`searchIndex`, `library/collections.ts`); the other consumer of
  // this handler, the default `contains`, only reaches it for a finite
  // source. A finite source is never capped, since the default limit (1024)
  // is far below an ordinary list or range (`IndexOf(Range(1, 5000), 4000)`
  // must answer).
  const deadline = expr.engine._deadline;
  const limit =
    expr.isFiniteCollection === true ? Infinity : expr.engine.iterationLimit;
  let i = 0;
  for (const op of expr.each()) {
    i += 1;
    if ((i & 0x3ff) === 0) checkDeadline(deadline);
    if (predicate(op)) return i;
    if (i >= limit)
      throw new CancellationError({
        cause: 'iteration-limit-exceeded',
        message: `Iteration limit of ${limit} exceeded while searching ${expr.operator}()`,
      });
  }

  return undefined;
}

/**
 * The default `contains` facet: whether an element of a finite collection
 * that can be walked is the same value as `target` (`isSameValue()`), by a
 * walk of the collection. A collection with its own `contains` facet calls
 * it when the facet cannot answer without a walk.
 */
export function collectionContains(
  expr: Expression,
  target: Expression
): boolean | undefined {
  if (!isWalkableFiniteCollection(expr)) return undefined;

  // For indexed collections, we can use the indexWhere method
  if (expr.isIndexedCollection)
    return expr.indexWhere((x) => isSameValue(x, target)) !== undefined;

  // For non-indexed collections, we check if the element is in the collection
  for (const x of expr.each()) if (isSameValue(x, target)) return true;

  return false;
}

/**
 * Default collection handlers suitable for collections that store their
 * elements as operands.
 *
 * This is the case for List, Tuple, etc.
 */
export function basicIndexedCollectionHandlers(): CollectionHandlers {
  // A `List` built by `ce.list()` carries a numeric store instead of boxed
  // operands (`FunctionInterface._numericStore`). The handlers below answer
  // from the store when there is one, and box only the element they hand
  // out, so a 40 000-element list is never boxed whole by a count, an
  // indexed read or an iteration. Only a `List` can carry a store, so the
  // `Set` and `Tuple` definitions that share this factory never take these
  // branches. `nops` itself is store-aware on `BoxedFunction`.
  //
  // The handlers read the operands as written. A literal with an element that
  // can evaluate to a `Sequence` (`[Tail(u)]`) has the elements of the
  // sequence only in its value: a lazy operator evaluates such a source once
  // before it reads it (`isLiteralWithSequenceElement()`).
  return {
    isLazy: (_expr) => false,

    count: (expr) => {
      return isFunction(expr) ? expr.nops : 0;
    },

    isEmpty: (expr) => {
      return !isFunction(expr) || expr.nops === 0;
    },

    isFinite: (_expr) => true,

    contains: (expr, target) => {
      if (!isFunction(expr)) return false;
      const store = expr._numericStore;
      if (store !== undefined) {
        const x = machineNumberOf(target);
        if (x !== undefined) return storeContains(store, x);
      }
      if (expr.nops < ELEMENTS_BY_HASH_MIN_SIZE)
        return expr.ops.some((x) => isSameValue(x, target));
      return (
        elementsByHash(expr)
          .get(target.hash)
          ?.some((x) => isSameValue(x, target)) === true
      );
    },

    iterator: (expr) => {
      if (!isFunction(expr))
        return { next: () => ({ value: undefined, done: true as const }) };
      let index = 1;
      const last = expr.nops;
      const store = expr._numericStore;

      return {
        next: () => {
          if (index === last + 1)
            return { value: undefined, done: true as const };
          index += 1;
          const i = index - 1 - 1;
          return {
            value:
              store !== undefined
                ? boxStoreElement(
                    expr.engine,
                    store[i],
                    expr._numericStoreFloats
                  )
                : expr.ops[i],
            done: false as const,
          };
        },
      };
    },

    subsetOf: collectionSubset,

    at: (expr: Expression, index: number | string): undefined | Expression => {
      // A fractional or `NaN` index names no element: the operand array read
      // below gives `undefined` for it, and the store branch must give the
      // same rather than box `store[NaN]`.
      if (
        typeof index !== 'number' ||
        !Number.isInteger(index) ||
        !isFunction(expr)
      )
        return undefined;
      if (index < 0) index = expr.nops + index + 1;
      if (index < 1 || index > expr.nops) return undefined;
      const store = expr._numericStore;
      if (store !== undefined)
        return boxStoreElement(
          expr.engine,
          store[index - 1],
          expr._numericStoreFloats
        );
      return expr.ops[index - 1];
    },

    indexWhere: basicCollectionIndexWhere,

    eltsgn: (_expr) => undefined,

    elttype: (expr) => {
      if (!isFunction(expr) || expr.nops === 0) return 'unknown';
      // The elements of a call that can give several values are not known
      // (`mayGiveSequenceD()`, `library/collections.ts`).
      if (expr._numericStore === undefined && expr.ops.some(mayGiveSequence))
        return 'unknown';
      if (expr.operator === 'Tuple')
        return collectionElementType(expr.type.type) ?? 'unknown';
      const store = expr._numericStore;
      if (store !== undefined) {
        // Parity with the operand walk below: one element answers its own
        // literal type; more widen their tiers. The operand walk below also
        // joins the tiers of several number literals (not their literal
        // types, which keep a `nan` arm apart: `[NaN, 1]` would join to
        // `1 | NaN`), so both routes give one element type. The tiers are
        // collected once (`numericStoreTiers`) instead of boxing a literal
        // per element.
        if (store.length === 1) return expr.engine.number(store[0]).type.type;
        return widenAll(numericStoreTiers(store));
      }
      if (expr.nops === 1) return expr.ops[0].type.type;
      // Several elements join their TIERS, as the numeric store above does:
      // a number literal is typed by its value (`{ kind: 'value', value: 1 }`),
      // and `widen` keeps a `nan` arm as a union, so the literal types of
      // `[NaN, 1]` joined to `1 | NaN`, while the store of the same numbers
      // gave `integer | nan`. `numberLiteralTierType` is the rule that
      // `machineNumberTierType` applies to a stored element.
      return widenAll(
        expr.ops.map((op) =>
          isNumber(op) ? numberLiteralTierType(op) : op.type.type
        )
      );
    },
  };
}

/** Membership of a machine number in a numeric store: `NaN` is found by a
 * `NaN` entry (as `isSame` finds it), any other value by `===`. */
function storeContains(store: readonly number[], x: number): boolean {
  if (Number.isNaN(x)) return store.some((v) => Number.isNaN(v));
  return store.includes(x);
}

/**
 * Call a collection's `count` handler, treating an `iteration-limit-exceeded`
 * cancellation as "unknown count" (`undefined`) rather than letting it escape.
 * Any other cancellation (deadline/timeout) or error propagates.
 *
 * Used by the synthesized `isEmpty`/`isFinite` defaults: those derive their
 * answer from `count`, whose walk may enforce `ce.iterationLimit` on a large
 * source and throw during canonicalization.
 */
function countOrUndefinedOnIterationLimit(
  count: (expr: Expression) => number | bigint | undefined,
  expr: Expression
): number | bigint | undefined {
  try {
    // The handler result is not normalized yet: a handler can return a small
    // `bigint` such as `0n`, which would fail the `=== 0` test below.
    return normalizeCount(count(expr));
  } catch (e) {
    if (
      e instanceof CancellationError &&
      e.cause === 'iteration-limit-exceeded'
    )
      return undefined;
    throw e;
  }
}

export function defaultCollectionHandlers(
  def: undefined | CollectionHandlers
): CollectionHandlers | undefined {
  if (!def) return undefined;

  if (!def.count || !def.iterator)
    throw new Error(
      'A collection must have at least an `iterator` and a `count` handler'
    );

  if (def.indexWhere && def.at === undefined) {
    throw new Error(
      'A collection with an `indexWhere` handler must also have an `at` handler'
    );
  }

  if (def.atAsync && def.at === undefined) {
    throw new Error(
      'A collection with an `atAsync` handler must also have an `at` handler'
    );
  }

  const result: CollectionHandlers = {
    iterator: def.iterator,
    count: def.count,
    contains: def.contains ?? collectionContains,
    isEmpty:
      def.isEmpty ??
      ((expr) => {
        const count = countOrUndefinedOnIterationLimit(def.count, expr);
        if (count === undefined) return undefined;
        return count === 0;
      }),
    isFinite:
      def.isFinite ??
      ((expr) => {
        const count = countOrUndefinedOnIterationLimit(def.count, expr);
        if (count === undefined) return undefined;
        return isFiniteCount(count);
      }),
    subsetOf: def.subsetOf ?? collectionSubset,
  };
  if (def.isCollection) result.isCollection = def.isCollection;
  if (def.isEnumerable) result.isEnumerable = def.isEnumerable;
  if (def.isLazy) result.isLazy = def.isLazy;
  if (def.elementMemo) result.elementMemo = def.elementMemo;
  if (def.callsCallbackOnRead)
    result.callsCallbackOnRead = def.callsCallbackOnRead;
  if (def.view) result.view = def.view;
  if (def.walkSteps) result.walkSteps = def.walkSteps;
  if (def.asyncIterator) result.asyncIterator = def.asyncIterator;
  if (def.containsAsync) result.containsAsync = def.containsAsync;
  if (def.eltsgn) result.eltsgn = def.eltsgn;
  if (def.elttype) result.elttype = def.elttype;
  if (def.countOf) result.countOf = def.countOf;
  if (def.at) {
    result.at = def.at;
    result.indexWhere = def.indexWhere ?? collectionIndexWhere;
    if (def.atBigint) result.atBigint = def.atBigint;
    if (def.indexOf) result.indexOf = def.indexOf;
    if (def.atSteps) result.atSteps = def.atSteps;
    if (def.atAsync) result.atAsync = def.atAsync;
  }
  return result;
}

/**
 * Whether an operand of a parenthesized LaTeX list `(a, b, …)` makes that
 * list a LIST OF POINTS rather than one point: the operand is a finite indexed
 * collection (a list, a vector, a `Range`) whose elements are NUMBERS. The
 * decision reads the operand's TYPE, so a symbol declared or assigned a
 * `list<real>` counts and a symbol of unknown type does not.
 *
 * A `missing` arm is removed from the operand's type and from its element
 * type first: a restricted list `A\{0 < t\}` (typed `list<real> | missing`)
 * is a source, and its absence makes the whole point list absent (see the
 * `PointList` evaluate handler).
 *
 * - A tuple or a string operand is one coordinate, never a source: the same
 *   exclusions as the `PointList` type handler.
 * - A collection whose elements are not known to be numbers is not a source:
 *   a matrix, a list of points, a list of strings or of booleans, and a list
 *   whose element type is `unknown` or `any` (a symbol declared a bare
 *   `list`, which could later hold a matrix). The list stays a plain `Tuple`.
 * - A collection known to be infinite (`Range(1, +oo)`) is not a source: a
 *   point list of it has no value.
 *
 * The test evaluates nothing: the serializer and the canonical form call it.
 * A `Range` is infinite when a bound is written as an infinity. The count
 * of a `Range` is not read, because it evaluates a bound that is not a
 * number literal: `Range(1, Length(L))` computed `L` each time a point with
 * that coordinate was written as LaTeX (CE-2295).
 */
export function isPointListCoordinateSource(op: Expression): boolean {
  if (!isListCoordinateType(op.type.type)) return false;
  if (isFunction(op, 'Range'))
    return !op.ops.some((x) => x.re === Infinity || x.re === -Infinity);
  return op.isFiniteCollection !== false;
}

/**
 * The type-level half of {@link isPointListCoordinateSource}: whether `type`,
 * with its `missing` arm removed, is a finite-shaped indexed collection (not a
 * tuple, not a string) whose element type, with its `missing` arm removed, is
 * a subtype of `number`.
 */
export function isListCoordinateType(type: Type): boolean {
  const stripped = stripMissingFromType(type);
  const t = resolveTypeReference(stripped) ?? stripped;
  if (t === 'string' || t === 'never') return false;
  if (typeof t !== 'string' && t.kind === 'tuple') return false;
  if (!isSubtype(t, INDEXED_COLLECTION_SHAPE_TYPE)) return false;
  const element = collectionElementType(t);
  if (element === undefined) return false;
  const e = stripMissingFromType(element);
  if (e === 'never') return false;
  return isSubtype(e, 'number');
}

/**
 * Whether the operands of a parenthesized LaTeX list `(a, b, …)` make it a
 * LIST OF POINTS: at least one operand is a list coordinate
 * ({@link isPointListCoordinateSource}), and every other operand is a number
 * coordinate. A number coordinate is an operand whose type, with its
 * `missing` arm removed, is a subtype of `number`, or is `unknown` (a symbol
 * with no declared type, which may hold a number).
 *
 * A list with another coordinate, such as a string, a set, a boolean or a
 * matrix (`(A, "hi")`, `(A, {1, 2})`), stays a plain `Tuple`: it has no
 * reading as a list of points.
 *
 * `readsListParameter`, when given, tells whether an operand reads a
 * parameter of the enclosing function that may receive a list (its
 * declared type is `unknown` or admits a list). Such an operand is a list
 * coordinate too when its type may be a number or a list of numbers
 * ({@link mayBePointCoordinateType}): `(t, t^2)` in the body of `t ↦ …`,
 * or when it is the parameter itself and the parameter has no declared type
 * ({@link isUntypedParameterRead}): `(t, Sum(t))`.
 */
export function isPointListReading(
  ops: ReadonlyArray<Expression>,
  readsListParameter?: (op: Expression) => boolean
): boolean {
  let source = false;
  for (const op of ops) {
    if (isPointListCoordinateSource(op)) {
      source = true;
      continue;
    }
    const t = stripMissingFromType(op.type.type);
    if (
      readsListParameter?.(op) === true &&
      (mayBePointCoordinateType(t) ||
        isUntypedParameterRead(op) ||
        isOpenUserFunctionCall(op, t))
    ) {
      source = true;
      continue;
    }
    if (t !== 'unknown' && !isSubtype(t, 'number')) return false;
  }
  return source;
}

/**
 * Whether `op` is a call of a user function whose type `t` is the open form
 * of a numeric result (`number | tuple | list<…>`, `openDepthScalarArms`):
 * the function passes an argument on to another function, so its result
 * type says only that the value is a number when the arguments are numbers,
 * and a list of numbers when one is a list. With
 * `R(x, θ) := (R_X(x, θ), R_Y(x, θ))` and `R_X(x, θ) := r(q(x), θ)`,
 * `R(1, [1, 2])` is a list of two points. An operator of the library with
 * that type (`s·PointX(p)`) is not read so: `PointX` reads a point, and a
 * list of points there gives one list for each coordinate.
 */
function isOpenUserFunctionCall(op: Expression, t: Type): boolean {
  if (!isFunction(op)) return false;
  const open = openDepthScalarArms(t);
  if (open === undefined || !isSubtype(open, 'number')) return false;
  return (
    op.valueDefinition !== undefined ||
    (op.operatorDefinition as { _lambdaLiteral?: Expression } | undefined)
      ?._lambdaLiteral !== undefined
  );
}

/**
 * Whether `op` is a read of a symbol whose type is inferred, not declared:
 * at an operand that reads a parameter that may receive a list, the
 * parameter of no declared type itself. Its type in the body is inferred
 * from the operators that read it (`collection` in `(t, Sum(t))`,
 * `dictionary<any> | indexed_collection<any>` in `(t, t[1])`), which types
 * the body only: the parameter receives its argument whole (P1 of
 * `docs/plans/2026-11-28-parameter-binding-model.md`), so the coordinate is
 * the argument, a list of numbers or a number.
 */
function isUntypedParameterRead(op: Expression): boolean {
  return isSymbol(op) && op.valueDefinition?.inferredType === true;
}

/**
 * Whether a value of the type `t` may be a coordinate of a list of points:
 * a number, a list of numbers ({@link isListCoordinateType}), a type that
 * says nothing (`unknown`, `any`, `expression`, `value`), a
 * `broadcastable<T>` or a union whose every arm is one of these.
 */
function mayBePointCoordinateType(t: Type, depth = 0): boolean {
  if (depth > 8) return false;
  const r = resolveTypeAlias(stripMissingFromType(t));
  if (r === 'unknown' || r === 'any' || r === 'expression' || r === 'value')
    return true;
  if (isSubtype(r, 'number') || isListCoordinateType(r)) return true;
  if (typeof r === 'string') return false;
  if (r.kind === 'broadcastable')
    return mayBePointCoordinateType(r.elements, depth + 1);
  if (r.kind === 'union')
    return r.types.every((x) => mayBePointCoordinateType(x, depth + 1));
  return false;
}

/**
 * Whether `x` is a `Tuple` with at least one LIST coordinate: a coordinate
 * that {@link isPointListCoordinateSource} accepts (a finite indexed
 * collection of scalars, such as `([1, 2, 3], [10, 20, 30])`).
 *
 * Such a tuple is data: operators such as `Tally`, `Eigen` and `LU`, and Epsil
 * tuple literals, use it to hold several results side by side. It is not a
 * point, and it is not a list of points either (a list of points is written
 * `PointList(A, B)`, or `(A, B)` in LaTeX). So arithmetic over it (`+`, `-`,
 * `·`, `/`, negation, a power) has no value any consumer can use, and the
 * arithmetic operators report an error for it instead of combining the lists
 * coordinate by coordinate. Operators that only read the tuple (`PointX`,
 * `Norm`, `Dot`, `Length`) are not affected.
 *
 * Only a literal `Tuple` expression is recognized, which is what an
 * evaluated operand is. A coordinate that is a matrix or a list of points is
 * not a list coordinate (see `isPointListCoordinateSource`).
 */
export function isTupleWithListCoordinate(x: Expression): boolean {
  return isFunction(x, 'Tuple') && x.ops.some(isPointListCoordinateSource);
}

/**
 * The type-level twin of {@link isTupleWithListCoordinate}: whether `type`,
 * with its `missing` arm removed, is a tuple type with at least one LIST
 * coordinate ({@link isListCoordinateType}), such as
 * `tuple<list<real>, list<real>>`.
 *
 * A value of such a type evaluates to a `Tuple` with a list coordinate, so
 * arithmetic over it, and every function that applies to each coordinate of
 * a tuple, always evaluates to an `incompatible-type` error. The static type
 * of such an application is `error` for the same reason. A union with another
 * arm (`tuple<list<real>, real> | real`) is not recognized: it may hold a
 * value that is not such a tuple.
 */
export function isListCoordinateTupleType(type: Type): boolean {
  // Stripping the `missing` arms changes a union only, and leaves the kind
  // of any other type as it is: a type that is not a tuple, a union or a
  // reference (`integer`, `real<0..>`, a literal type, a list) is answered
  // before the strip.
  if (
    typeof type === 'string' ||
    (type.kind !== 'tuple' &&
      type.kind !== 'union' &&
      type.kind !== 'reference')
  )
    return false;
  const stripped = stripMissingFromType(type);
  const t = resolveTypeReference(stripped) ?? stripped;
  if (typeof t === 'string' || t.kind !== 'tuple') return false;
  return t.elements.some((el) => isListCoordinateType(el.type));
}

/** The arithmetic operators whose evaluate handlers report an error for a
 * `Tuple` operand with a list coordinate (`listCoordinateTupleOperandError`
 * in `boxed-expression/validate.ts`). */
const LIST_COORDINATE_TUPLE_ARITHMETIC = new Set([
  'Add',
  'Subtract',
  'Multiply',
  'Divide',
  'Negate',
  'Power',
  'Sqrt',
  'Root',
]);

/**
 * Whether an application of `operator` to operands of the types
 * `operandTypes` always evaluates to an error, so that its static type is
 * `error`. This is true for the arithmetic operators, and for an
 * element-wise operator (`elementWise`, the `isElementWiseHead` predicate
 * of `boxed-function.ts`: `Sin`, `Ln`, `Floor`, …), when an operand is:
 * - a tuple with a list coordinate ({@link isListCoordinateTupleType}): the
 *   application evaluates to an `incompatible-type` error;
 * - typed `error`, such as `Sin(Tuple(A, B))` with `A`, `B` lists: the
 *   operand evaluates to an error, and the numeric-argument check lets that
 *   operand through unchanged (`checkNumericArgs` in `validate.ts`), so the
 *   application evaluates to that same error. Without this rule, the type of
 *   the enclosing application depended on the operator: `1 + E` was
 *   `error | integer`, `2E` was `number` and `-E` was `error`.
 */
export function appliesToListCoordinateTuple(
  operator: string,
  elementWise: boolean,
  operandTypes: ReadonlyArray<Type> | (() => ReadonlyArray<Type>)
): boolean {
  if (!elementWise && !LIST_COORDINATE_TUPLE_ARITHMETIC.has(operator))
    return false;
  const types =
    typeof operandTypes === 'function' ? operandTypes() : operandTypes;
  return types.some((t) => t === 'error' || isListCoordinateTupleType(t));
}

/**
 * Whether a sum (`Add`, `Subtract`) of operands of the types `operandTypes`
 * always evaluates to a collection of `incompatible-type` errors, so that its
 * static type is `error`. This is true when one operand is a point (a type
 * whose every non-absent arm is a tuple) or a list of points, and another
 * operand is a collection of numbers ({@link isNumberCollectionType}).
 *
 * The sum maps over the collection of numbers, and each element of the map is
 * the sum of a number and a point, which evaluates to an `incompatible-type`
 * error. For example, with `L := [0, 1, 2, 3]`, `L + (1, 1)` evaluates to a
 * list of four such errors. Without this rule, its type was the union
 * `tuple<integer, integer> | vector<integer^4>`, which says that the value is
 * a point or a list of integers, and no evaluation gives either.
 *
 * `canonicalAdd` (`boxed-expression/arithmetic-add.ts`) rejects the same sums
 * when the list is a list literal or a symbol with a DECLARED list type. It
 * does not reject a symbol whose type is only inferred or comes from its
 * value, because a later assignment can make it a list of points. The type is
 * read again after such an assignment, so this rule reads the operand types
 * as they are now.
 *
 * The static type is `error`, not `list<error>`: it is the type that the sum
 * of a list literal and a string (`[1, 2] + "a"`) has.
 */
export function addsPointToNumberCollection(
  operator: string,
  operandTypes: ReadonlyArray<Type> | (() => ReadonlyArray<Type>)
): boolean {
  if (operator !== 'Add' && operator !== 'Subtract') return false;
  const types =
    typeof operandTypes === 'function' ? operandTypes() : operandTypes;
  let point = false;
  let numbers = false;
  for (const t of types) {
    if (tupleCarrierType(t) || pointListElementType(t) !== undefined)
      point = true;
    else if (isNumberCollectionType(t)) numbers = true;
  }
  return point && numbers;
}

/**
 * Whether an application of `operator` to operands of `operandTypes` is one
 * of the point-arithmetic mistakes that `canonicalAdd` and `canonicalDivide`
 * reject at boxing, read from the operand types: a sum or difference of a
 * point (or a list of points) and a SCALAR number (`(1, 2) + 3` is an
 * `incompatible-type` error), and a quotient whose divisor is a point or a
 * list of points (`3 / (1, 2)` is the `no-division-by-point` error).
 *
 * Canonicalization rejects a scalar only when it is provably a number (a
 * literal or a declared symbol, not an inferred one), so the caller says
 * which operands count as scalars (`isScalar`). Used by the derivation from
 * argument types (`deriveApplicationType`), which types an application it
 * never canonicalizes and so must give the refusal that canonicalization
 * gives.
 */
export function isPointArithmeticError(
  operator: string,
  operandTypes: ReadonlyArray<Type>,
  isScalar: (i: number) => boolean
): boolean {
  const isPointOrPointList = (t: Type) =>
    tupleCarrierType(t) || pointListElementType(t) !== undefined;
  if (operator === 'Divide')
    return operandTypes.slice(1).some(isPointOrPointList);
  if (operator !== 'Add' && operator !== 'Subtract') return false;
  return (
    operandTypes.some(isPointOrPointList) &&
    operandTypes.some((t, i) => !isPointOrPointList(t) && isScalar(i))
  );
}

/**
 * Whether `type`, with its `missing` arm removed, is a list or an indexed
 * collection whose leaf elements are numbers: `list<integer>`,
 * `vector<integer^4>`, `matrix<real^(2x2)>`, `list<list<number>>` or
 * `indexed_collection<integer>`. A collection whose elements can be a tuple
 * (`list<number | tuple<…>>`), are unknown, or are `never` (an empty list)
 * does not qualify.
 */
function isNumberCollectionType(type: Type, seen?: AliasDescent): boolean {
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | tuple<number, number>`,
  // `type alias nest = list<nest>`) stops when it reaches itself again.
  // Where the walk is cut it answers `false`, except for a union arm that
  // reaches its alias as a bare arm, with no constructor entered since the
  // alias was last unfolded: that arm is left out of the union, since its
  // values are those of the other arms. Without the guard the walk
  // overflows the stack.
  const unfolded = unfoldAliasOnDescent(type, seen);
  if (unfolded === undefined) return false;
  return isPresentNumberCollectionType(
    stripMissingFromType(unfolded.type, 'strip', unfolded.seen),
    unfolded.seen
  );
}

/**
 * {@link isNumberCollectionType} for a type `s` whose `missing` arms are
 * already removed. The walk below does not strip again: the strip unfolds
 * an alias with a `missing` arm in place, so a type stripped again at each
 * step of the walk would unfold a self-referential alias anew at each step,
 * and the descent guard would never count it. Only an alias reference that
 * the strip left in place is unfolded (and stripped) again, under the
 * guard.
 */
function isPresentNumberCollectionType(s: Type, seen: AliasDescent): boolean {
  if (typeof s === 'object' && s.kind === 'reference' && s.alias === true)
    return isNumberCollectionType(s, seen);
  // A type that is only `missing` leaves `never` once the `missing` arm is
  // removed. `never` is a subtype of every type, `list<number>` included, so
  // it must be excluded here: `Missing - (1, 2)` is an absent operand beside a
  // point, typed `missing | tuple<…>`, not a list of numbers beside a point.
  if (s === 'never') return false;
  // A union of numbers and collections of numbers with at least one
  // collection arm (`number | list<number>`): beside a point, every arm is
  // an error (a point plus a number, or a point plus a collection of
  // numbers), so the union counts. A union with no collection arm is a
  // plain number, which this predicate does not cover.
  if (typeof s === 'object' && s.kind === 'union') {
    const arms = s.types.filter((arm) => !isBareCutOnDescent(arm, seen));
    return (
      arms.some((arm) => isPresentNumberCollectionType(arm, seen)) &&
      arms.every(
        (arm) =>
          isPresentNumberCollectionType(arm, seen) ||
          (resolveTypeAlias(arm) !== 'never' && isSubtype(arm, 'number'))
      )
    );
  }
  // A bare spelling that names a list of numbers (`range`, a subtype of
  // `list<integer>`; not the bare `list`, whose elements are unknown).
  if (typeof s === 'string') return isSubtype(s, LIST_OF_NUMBER_TYPE);
  if (s.kind !== 'list' && s.kind !== 'indexed_collection') return false;
  const element = unfoldAliasOnDescent(
    s.elements,
    descendIntoConstructor(seen)
  );
  if (element === undefined) return false;
  let el = stripMissingFromType(element.type, 'strip', element.seen);
  let elSeen = element.seen;
  // The strip keeps an alias with no `missing` arm by its name
  // (`lst | missing` strips to `lst`): read its definition.
  if (typeof el === 'object' && el.kind === 'reference' && el.alias === true) {
    const named = unfoldAliasOnDescent(el, elSeen);
    if (named === undefined) return false;
    el = named.type;
    elSeen = named.seen;
  }
  if (el === 'never') return false;
  if (
    typeof el !== 'string' &&
    (el.kind === 'list' || el.kind === 'indexed_collection')
  )
    return isPresentNumberCollectionType(el, elSeen);
  return isSubtype(el, 'number');
}

/**
 * Whether `param`, the declared type of a user-function parameter, declares a
 * POINT: a plain tuple type such as `tuple<real, real>` or
 * `tuple<broadcastable<number>, broadcastable<number>>`. A union (`tuple<…> |
 * list<tuple<…>>`) is not a point parameter: it already says what it admits.
 */
export function isPointParameterType(param: Type): boolean {
  const t = resolveTypeReference(param) ?? param;
  return typeof t !== 'string' && t.kind === 'tuple';
}

/**
 * Whether a call maps over a list of points at the parameter of type
 * `param`: a point parameter (`isPointParameterType()`), except a tuple that
 * only the index reads of a bare parameter made (`h(v) = v[1] + v[2]`,
 * `isIndexReadTuple()`). An indexed parameter takes its argument whole
 * (user decision 2026-11-14), so `h` given a list of points reads the list
 * by index; a written `v: tuple<number, number>` maps.
 */
function mapsOverPoints(param: Type): boolean {
  return isPointParameterType(param) && !isIndexReadTuple(param);
}

/**
 * Whether a point of type `t` is accepted at the user-function parameter
 * declared as the point type `param`, by the rule that the argument check
 * uses for one point given as the whole argument: `t` is a subtype of
 * `param`, or `t` is a tuple type that shares a value with `param`
 * (`typesOverlap`). In the second case the evaluation checks the value of
 * each point when it binds it to the parameter.
 *
 * For example, with `E = real | signed_infinity | nan`, a point typed
 * `tuple<number, number>` is accepted at `tuple<E, E>`: a component typed
 * `number` can hold a real value. A point typed `tuple<integer, string>`
 * is not: no string is a member of `E`.
 *
 * The functions that recognize a list or a tensor of points use this rule
 * for each point, so that a list of points is accepted exactly when one of
 * its points is accepted as the whole argument. Before, they required a
 * subtype, and with `g: (tuple<E, E>) -> unknown`, `g(T)` was accepted for
 * `T: tuple<number, number>` while `g(L)` was an `incompatible-type` error
 * for `L: list<tuple<number, number>>`.
 *
 * A union of tuple types is accepted when each of its arms is accepted
 * alone. The evaluation of a call that maps over a list of points uses the
 * same rule for each point it binds (`fitsPointSlot()` in
 * `boxed-expression/boxed-function.ts`), so that a point accepted by the
 * argument check is not refused when it is bound.
 */
export function pointFitsParameter(t: Type, param: Type): boolean {
  // `never` is a subtype of every type, but it is not a point. A union of
  // tuple types that is a subtype of `param` is accepted.
  if (t === 'never') return false;
  if (isSubtype(t, param)) return true;
  let r = resolveTypeAlias(t);
  // A `NaN` point (a tuple whose coordinates are all `nan`, the type of a
  // read past the end of a list of points) is accepted at a point parameter
  // of its arity, as the scalar `NaN` point is (`acceptsNaNArgument()`,
  // `boxed-expression/validate.ts`): the cell of the map binds it and the
  // body runs with it. So `list<tuple<integer, integer> | tuple<nan, nan>>`
  // maps over `tuple<real, real>`. The other arms are checked as usual.
  const arity = pointArity(param);
  const isNaNPointArm = (x: Type): boolean => {
    const a = resolveTypeAlias(x);
    return (
      typeof a !== 'string' &&
      a.kind === 'tuple' &&
      a.elements.length === arity &&
      a.elements.every((el) => isSubtype(el.type, 'nan'))
    );
  };
  if (arity !== undefined) {
    if (isNaNPointArm(r)) return true;
    if (typeof r !== 'string' && r.kind === 'union') {
      const rest = r.types.filter((x) => !isNaNPointArm(x));
      if (rest.length === 0) return true;
      if (rest.length < r.types.length) {
        const present: Type =
          rest.length === 1 ? rest[0] : { kind: 'union', types: rest };
        if (isSubtype(present, param)) return true;
        r = resolveTypeAlias(present);
      }
    }
  }
  // A union of point types is accepted when each of its arms is a point
  // that is accepted alone. The literal list `[(a, b, 0), (1, a, b)]`, with
  // `a` and `b` not declared, has the element type
  // `tuple<unknown, unknown, integer> | tuple<integer, unknown, unknown>`.
  // The union as a whole is not a tuple type, so the overlap test refused
  // it, while each of its points was accepted as the whole argument.
  //
  // An arm that is an alias of a union is entered too. A NaN point can be
  // an arm of such an inner union, so the walk accepts it at each level.
  // The walk stops at `MAX_POINT_UNION_DEPTH` levels and then refuses the
  // arm: a self-referential alias such as `type A = A | tuple<…>` cannot
  // make it recurse without end.
  const fits = (x: Type, depth: number): boolean => {
    const a = resolveTypeAlias(x);
    if (typeof a !== 'string' && a.kind === 'union')
      return (
        depth < MAX_POINT_UNION_DEPTH &&
        a.types.every((y) => fits(y, depth + 1))
      );
    if (arity !== undefined && isNaNPointArm(a)) return true;
    return (
      (a === 'tuple' || (typeof a !== 'string' && a.kind === 'tuple')) &&
      typesOverlap(a, param)
    );
  };
  return fits(r, 0);
}

/** The number of nested unions that `pointFitsParameter()` enters. */
const MAX_POINT_UNION_DEPTH = 8;

/**
 * Whether an argument of type `arg` is a LIST OF POINTS that a user function
 * whose parameter is declared as the point type `param` maps over: `arg` is a
 * finite-shaped indexed collection (a list, not a tuple) whose element type is
 * a point accepted at `param` (`pointFitsParameter`). For example,
 * `list<tuple<real, real>>` (the type of `PointList(x, y)` with `x` a list of
 * reals and `y` a real) conforms to the parameter `tuple<real, real>`, and so
 * does `list<tuple<number, number>>`.
 *
 * Such a call answers the list of the function's values at each point: the
 * application maps over the points, and each point is bound whole to the
 * parameter (user decision 2026-09-25). A list whose elements are not known
 * to be points (`list<real>`, `list<unknown>`) does not conform, and neither
 * does a type alone of `list<never>`: a list whose elements are not known
 * to be points is bound whole. An operand typed `list<never>` (the literal
 * `[]`, or a symbol declared `list<never>` that holds it) is recognized
 * separately by argument validation, the typing and evaluation
 * (`isEmptyListArgumentType`): it maps to an empty result without invoking
 * the function.
 *
 * A `missing` arm is removed from `arg` and from its element type first, as
 * the broadcast typing does: a restricted list of points (`(A, B)\{0 < t\}`,
 * typed `list<tuple<real, real>> | missing`) and a list that holds a
 * restricted point (`[(3, 4)\{0 < t\}, (6, 8)]`, typed
 * `list<missing | tuple<integer, integer>>`) conform. The map absorbs the
 * absence: an absent list makes the call `Missing`, and an absent point makes
 * that cell `Missing`.
 *
 * `seen` is the descent guard of the union arms (`recordUnfoldOnDescent`):
 * the declarations this walk already unfolded on the current path.
 */
export function isPointListArgumentType(
  arg: Type,
  param: Type,
  seen?: AliasDescent
): boolean {
  if (!mapsOverPoints(param)) return false;
  const stripped = stripMissingFromType(arg);
  const a = resolveTypeAlias(stripped);
  if (typeof a === 'string') return false;
  if (a.kind === 'tuple') return false;
  // A union of lists of points (`list<P^1> | list<P^2>`, the type of an
  // element of a ragged list of lists of points) is a list of points when
  // each of its arms is one: the call maps over the points of the value,
  // whichever arm it is in. Before, the union was refused, though each
  // of its arms maps.
  //
  // An arm that is a reference (alias or nominal) is unfolded under the
  // descent guard. A self-referential declaration such as
  // `type A = A | list<tuple<number, number>>` reaches itself through a bare
  // arm, because this walk never enters a constructor. When that arm has
  // spent its unfolds, it adds no value that the other arms do not hold, so
  // the walk ignores it. Without the guard, the walk did not stop.
  if (a.kind === 'union') {
    const arms: [Type, AliasDescent][] = [];
    for (const x of a.types) {
      if (x === 'missing') continue;
      let next = seen;
      if (typeof x === 'object' && x.kind === 'reference') {
        next = recordUnfoldOnDescent(declarationOf(x), seen);
        if (next === undefined) continue;
      }
      arms.push([x, next]);
    }
    return (
      arms.length > 0 &&
      arms.every(([x, next]) => isPointListArgumentType(x, param, next))
    );
  }
  if (!isSubtype(a, INDEXED_COLLECTION_SHAPE_TYPE)) return false;
  // A `broadcastable<T>` is read by its `T` (`pointCollectionElementType`).
  const element = pointCollectionElementType(a);
  if (element === undefined) return false;
  const e = stripMissingFromType(element);
  if (e === 'never') return hasOnlyAbsentElements(arg);
  return pointFitsParameter(e, param);
}

/**
 * Whether an argument of type `arg` is the empty list at a user-function
 * parameter declared as the point type `param`: `arg`, without its
 * `missing` arms, is `list<never>`, the type of the literal `[]`. A value
 * of that type can only be `[]`, and the evaluation maps `[]` to `[]`
 * without a call of the function, so the call is typed as a map, `list<R>`.
 * Before, a symbol declared `list<never>` that holds `[]` was refused with
 * an `incompatible-type` error, while the literal `[]` was accepted, and
 * `k([])` was typed `R` (ROADMAP CE-506).
 */
export function isEmptyListArgumentType(arg: Type, param: Type): boolean {
  if (!mapsOverPoints(param)) return false;
  const t = resolveTypeAlias(stripMissingFromType(arg));
  if (typeof t === 'string' || t.kind !== 'list' || t.elements !== 'never')
    return false;
  const dims = t.dimensions;
  return dims === undefined || (dims?.length === 1 && dims[0] === 0);
}

/**
 * Whether an argument of type `arg` is a TENSOR OF POINTS of rank 2 or more,
 * or of a rank that the type does not give, at a user-function parameter
 * declared as the point type `param`: a matrix of points
 * (`matrix<tuple<real, real>^(2x2)>`), a list of lists of points
 * (`list<list<tuple<real, real>>>`), or a tensor of points of unknown rank
 * (`tensor<tuple<real, real>>`). The point cells must be accepted at
 * `param` (`pointFitsParameter`). A list of points of rank 1 is
 * `isPointListArgumentType`, and this predicate answers `false` for it.
 *
 * Such a call maps to the points at every depth and answers a collection of
 * the same shape (user decision 2026-10-25, ROADMAP CE-448), as `PointX` and
 * `Abs` do. Before, the call was an `incompatible-type` error.
 *
 * The `missing` arms of `arg` are ignored at every level, as in
 * `isPointListArgumentType`. A row or a tensor whose elements are all absent
 * (`matrix<missing^(1x1)>`, the type of `[[Missing]]`, or
 * `list<list<missing^1> | list<tuple<…>^2>>`) is a collection of absent
 * points: each of its cells in the result is `Missing`, as for a list of
 * points of rank 1 (`hasOnlyAbsentElements`). Before, such a value was
 * refused with an `incompatible-type` error.
 *
 * A recursive alias whose self-reference is inside a constructor, such as
 * `type A = list<A> | list<tuple<number, number>>`, gives no fixed rank:
 * a value of `A` can be a list of points, a list of lists of points, and
 * so on. Such a type is a tensor of points when every arm that the walk
 * reads is a nesting of lists of points (`recursivePointNesting`): the
 * call maps over it, and the evaluation reads the depth of each point from
 * the value (user decision 2026-10-26, ROADMAP CE-489). Before, the call
 * was an `incompatible-type` error.
 *
 * A list whose elements can be a point or a list (`list<P | list<P>>`,
 * `type B = list<B> | P`) is accepted in the same way. The type cannot tell
 * such a declaration from the type of a value that mixes points and lists
 * in one list (`[(1, 2), [(3, 4)]]`), which the call refuses: the argument
 * validation and the evaluation read the value for that
 * (`listMixesPointsAndLists`), and the type of the call has an `error` arm
 * (`pointArgumentMayMixDepths`, ROADMAP CE-505).
 */
export function isPointTensorArgumentType(arg: Type, param: Type): boolean {
  if (!mapsOverPoints(param)) return false;
  if (pointTensorOf(arg, param, 0)) return true;
  if (pointArmsOfMixedRanks(arg, param)) return true;
  return isRecursivePointNesting(arg, param, undefined);
}

/**
 * Whether `t` is a nesting of lists of points whose depth the type does not
 * fix (`recursivePointNesting`): the walk accepts `t`, it read at least one
 * point (`state.leaf`), and it met a self-reference inside a constructor
 * (`state.cut`, a recursive alias) or a list whose elements can be a point
 * or a list (`state.mixed`, `list<P | list<P>>`). Without a point, a type
 * such as `type A = list<A>` holds only nested empty lists, and its values
 * have no point to map to.
 */
function isRecursivePointNesting(
  t: Type,
  param: Type,
  seen: AliasDescent
): boolean {
  const state = { cut: false, leaf: false, mixed: false };
  return recursivePointNesting(t, param, 0, seen, state) === true
    ? state.leaf && (state.cut || state.mixed)
    : false;
}

/**
 * Whether an argument of type `arg`, at a user-function parameter declared
 * as the point type `param`, is a nesting of points
 * (`isPointTensorArgumentType`) in which a list can hold both points and
 * lists: with `list<P | list<P>>`, `type A = list<A | P>` or
 * `type B = list<B> | P`, a value can be `[(1, 2), [(3, 4)]]`. The call maps
 * over a value whose elements at each level are all points or all lists,
 * and the evaluation refuses any other value with an `incompatible-type`
 * error, as it refuses a literal of that shape
 * (`listMixesPointsAndLists`). So the type of the call has an `error` arm,
 * and the compiled call gives `NaN` for such a value (ROADMAP CE-505).
 */
export function pointArgumentMayMixDepths(arg: Type, param: Type): boolean {
  if (!mapsOverPoints(param)) return false;
  const state = { cut: false, leaf: false, mixed: false };
  return (
    recursivePointNesting(arg, param, 0, undefined, state) === true &&
    state.mixed
  );
}

/**
 * Whether the value `x` is a `List` in which one list, at any depth, holds
 * both a point and a list: `[(1, 2), [(3, 4)]]` or
 * `[[(1, 2)], [(1, 2), [(3, 4)]]]`. The type of such a value
 * (`list<list<P^1> | P>`) is also the type of a declaration whose values
 * may mix depths, such as `list<P | list<P>>`, which the call accepts
 * (`pointArgumentMayMixDepths`). The value itself is refused at a point
 * parameter: a row of a tensor of points must be a list. So the argument
 * validation and the evaluation read the value with this predicate.
 *
 * Each element is a known point (a `Tuple`, or an operand typed as a
 * tuple), a known list (a `List`, or an operand typed as a list), or not
 * known (an absent element, or an operand whose type can be either). Only
 * a known point beside a known list is a mix: with `r` typed
 * `list<tuple<number, number>>`, `[r, [(3, 4)]]` holds two lists. An
 * element that is not known is decided at evaluation, where its value is
 * read. Only a `List` literal is entered.
 */
export function listMixesPointsAndLists(x: Expression): boolean {
  if (!isFunction(x, 'List')) return false;
  let lists = false;
  let points = false;
  for (const e of x.ops) {
    if (isSymbol(e, 'Missing')) continue;
    if (isFunction(e, 'List')) {
      lists = true;
      if (listMixesPointsAndLists(e)) return true;
      continue;
    }
    if (isTuple(e)) {
      points = true;
      continue;
    }
    const t = resolveTypeAlias(stripMissingFromType(e.type.type));
    if (typeof t === 'string') continue;
    if (t.kind === 'tuple') points = true;
    else if (t.kind === 'list') lists = true;
  }
  return lists && points;
}

/**
 * `t` without its literal `missing` arms: `P | missing` gives `P`, and
 * `missing` gives `never`. A reference is kept as it is, and is not
 * unfolded, so that a walk with a descent guard meets the reference and
 * counts it. `stripMissingFromType` unfolds an alias with a `missing` arm in
 * place, and a self-referential alias then is never met again by the walk.
 */
function withoutMissingArms(t: Type): Type {
  if (t === 'missing') return 'never';
  if (typeof t === 'string' || t.kind !== 'union') return t;
  if (!t.types.includes('missing')) return t;
  const arms = t.types.filter((x) => x !== 'missing');
  if (arms.length === 0) return 'never';
  return arms.length === 1 ? arms[0] : { kind: 'union', types: arms };
}

/**
 * Whether `arg` is a union whose arms are each a list of points
 * (`isPointListArgumentType`) or a tensor of points (`pointTensorOf`), of
 * different ranks: `list<tuple<number, number>> |
 * list<list<tuple<number, number>>>`. A value of such a type has one depth,
 * and the evaluation reads it from the value, so the call maps over the
 * value to its points. The type of the call is the union of the result of
 * each arm (`list<R> | list<list<R>>`). Before, the call was an
 * `incompatible-type` error, though each arm maps (ROADMAP CE-489).
 *
 * This applies to the arms of a union only. A list whose ELEMENTS can be a
 * point or a list of points (`list<tuple<number, number> |
 * list<tuple<number, number>>>`) is read by `isRecursivePointNesting`: the
 * call maps over a value whose lists do not mix points and lists, and the
 * evaluation refuses any other value (`pointArgumentMayMixDepths`).
 *
 * An arm that is a reference is unfolded under the descent guard `seen`, as
 * in `isPointListArgumentType`. An arm that has spent its unfolds is
 * ignored. An arm that is itself such a union is read again.
 */
function pointArmsOfMixedRanks(
  arg: Type,
  param: Type,
  seen?: AliasDescent
): boolean {
  // Only the literal `missing` arms are removed: `stripMissingFromType`
  // unfolds an alias with a `missing` arm in place, and the walk below would
  // then not meet the reference under its descent guard.
  const a = withoutMissingArms(resolveTypeAlias(withoutMissingArms(arg)));
  if (typeof a === 'string' || a.kind !== 'union') return false;
  // `deep` is set by an arm of rank 2 or more. A union of points and lists
  // of points of rank 1 only is not a tensor of points: it is
  // `isPointListArgumentType` or `isPointOrPointListArgumentType`.
  let deep = false;
  for (const x of a.types) {
    if (x === 'missing') continue;
    let next = seen;
    if (typeof x === 'object' && x.kind === 'reference') {
      next = recordUnfoldOnDescent(declarationOf(x), seen);
      if (next === undefined) continue;
    }
    // One point: the call binds it whole.
    const r = resolveTypeAlias(x);
    if (pointFitsParameter(r, param)) continue;
    if (
      isPointListArgumentType(x, param) ||
      isPointOrPointListArgumentType(x, param)
    )
      continue;
    // An arm that is a recursive alias (`type A = list<A> | list<P>`) is read
    // by `recursivePointNesting`. It receives the descent before the unfold
    // of `x`, since it records that unfold itself.
    if (
      pointTensorOf(x, param, 0) ||
      pointArmsOfMixedRanks(x, param, next) ||
      isRecursivePointNesting(x, param, seen)
    )
      deep = true;
    else return false;
  }
  return deep;
}

/**
 * Whether `t` is a nesting of lists of points of type `param`, read through
 * a recursive alias (see `isPointTensorArgumentType`): a list whose elements
 * are points, or a list whose elements are such nestings. A list whose
 * elements can be a point or a list (`list<A | tuple<number, number>>`) is
 * accepted, and sets `state.mixed`: the evaluation refuses a value of such
 * a list whose elements mix points and lists (`pointArgumentMayMixDepths`).
 *
 * The answer is `true`, `false`, or `undefined` for an arm that the walk
 * drops: an alias that reaches itself as a bare arm of its own union adds
 * no value that the other arms do not hold. An alias that reaches itself
 * through a constructor (a list element) stands for the values deeper in
 * the structure, which the walk already reads at the outer level. The walk
 * accepts such an occurrence and sets `state.cut`: the rank is then not
 * fixed by the type, and the evaluation reads it from the value. A type
 * that does not set `state.cut` is decided by `pointTensorOf` and
 * `isPointListArgumentType` alone, so this walk does not change their
 * answers for a type that is not recursive.
 *
 * The walk sets `state.leaf` when it reads a point: a list whose elements
 * are points, or a point at the top of the argument, which the call binds
 * whole.
 *
 * A nominal type is not a subtype of its definition, so the walk does not
 * unfold it, and answers `false`.
 */
function recursivePointNesting(
  t: Type,
  param: Type,
  depth: number,
  seen: AliasDescent,
  state: { cut: boolean; leaf: boolean; mixed?: boolean }
): boolean | undefined {
  if (depth > 16) return false;
  if (typeof t === 'object' && t.kind === 'reference') {
    if (t.alias !== true || t.def === undefined) return false;
    const next = recordUnfoldOnDescent(declarationOf(t), seen);
    if (next === undefined) {
      if (isBareCutOnDescent(t, seen)) return undefined;
      state.cut = true;
      return true;
    }
    seen = next;
  }
  const a = resolveTypeAlias(t);
  if (typeof a === 'string') return false;
  if (a.kind === 'union') {
    let any = false;
    for (const x of a.types) {
      if (x === 'missing') continue;
      const answer = recursivePointNesting(x, param, depth, seen, state);
      if (answer === false) return false;
      if (answer === true) any = true;
    }
    return any ? true : undefined;
  }
  // One point at the top of the argument, as an arm of its union
  // (`P | A`): the call binds it whole.
  //
  // A point below the top is an arm of the union that is the element type
  // of a list (a list whose elements are all points is read by the list
  // check below). With `list<P | list<P>>`, or `type B = list<B> | P`, a
  // list can hold both points and lists. The call maps by the depth of the
  // value, and the evaluation refuses a list whose elements mix points and
  // lists (`[(1, 2), [(3, 4)]]`) with an `incompatible-type` error, so the
  // walk sets `state.mixed`, and the type of the call gets an `error` arm
  // (ROADMAP CE-505). Before, such a type was refused, though its values
  // whose elements do not mix depths map.
  if (a.kind === 'tuple' && pointFitsParameter(a, param)) {
    state.leaf = true;
    if (depth > 0) state.mixed = true;
    return true;
  }
  if (a.kind !== 'list') return false;
  // Only the literal `missing` arms are removed (`withoutMissingArms`): an
  // element type such as `A | missing` keeps the reference `A`, so that the
  // descent guard meets it and the walk stops there.
  const e = withoutMissingArms(a.elements);
  if (e === 'never') return true;
  const point = pointFitsParameter(e, param);
  if (point) state.leaf = true;
  if (point || a.dimensions !== undefined) return point;
  return (
    recursivePointNesting(
      e,
      param,
      depth + 1,
      descendIntoConstructor(seen),
      state
    ) === true
  );
}

/**
 * Whether an argument of type `arg` is `broadcastable<P>`, with `P` a point
 * accepted at the point type `param` (`pointFitsParameter`): one point, or a
 * tensor of points of any rank. A call of a user function whose parameter is
 * declared as the point `param` maps over such a value at every depth when it
 * is a list, and binds it whole when it is one point (user decision 2026-10-25, ROADMAP CE-448). The
 * `missing` arms are removed from `arg` first.
 */
export function isBroadcastablePointArgumentType(
  arg: Type,
  param: Type
): boolean {
  if (!isPointParameterType(param)) return false;
  const stripped = stripMissingFromType(arg);
  const a = resolveTypeAlias(stripped);
  if (typeof a === 'string' || a.kind !== 'broadcastable') return false;
  const e = stripMissingFromType(a.elements);
  return e !== 'never' && pointFitsParameter(e, param);
}

function pointTensorOf(
  t: Type,
  param: Type,
  depth: number,
  seen?: AliasDescent
): boolean {
  // A deep nesting of lists is read up to a fixed depth only.
  if (depth > 8) return false;
  const a = resolveTypeAlias(t);
  if (typeof a === 'string') return false;
  // An arm that is a reference is unfolded under the descent guard, as in
  // `isPointListArgumentType`: a self-referential declaration reaches itself
  // through a bare arm at the same depth, and when that arm has spent its
  // unfolds, the walk ignores it. The rows below start a new descent: the
  // depth limit already stops the walk through the list elements.
  if (a.kind === 'union') {
    const arms: [Type, AliasDescent][] = [];
    for (const x of a.types) {
      if (x === 'missing') continue;
      let next = seen;
      if (typeof x === 'object' && x.kind === 'reference') {
        next = recordUnfoldOnDescent(declarationOf(x), seen);
        if (next === undefined) continue;
      }
      arms.push([x, next]);
    }
    return (
      arms.length > 0 &&
      arms.every(([x, next]) => pointTensorOf(x, param, depth, next))
    );
  }
  if (a.kind !== 'list') return false;
  const dims = a.dimensions;
  if (dims === null || (dims !== undefined && dims.length >= 2)) {
    const stripped = stripMissingFromType(a.elements);
    const cell = resolveTypeAlias(stripped);
    // All the cells are absent (`matrix<missing^(1x1)>`), or there is no
    // cell: a list of empty rows (`matrix<never^(1x0)>`, the type of
    // `[[]]`). The map gives a list of the same shape, of empty lists.
    if (cell === 'never')
      return (
        a.elements === 'missing' ||
        (a.elements === 'never' && dims !== null && dims.includes(0))
      );
    return pointFitsParameter(cell, param);
  }
  // A list with one dimension (`list<P^3>`) holds its cells as elements: it
  // is a list of points of rank 1, not a tensor of points.
  if (dims !== undefined) return false;
  // The rows: lists of points, tensors of points, or, for a ragged list,
  // a union of the two (a row whose points are all absent,
  // `list<missing^1>`, beside a row of points).
  const row = (x: Type) =>
    isPointListArgumentType(x, param) || pointTensorOf(x, param, depth + 1);
  if (row(a.elements)) return true;
  const e = resolveTypeAlias(a.elements);
  if (typeof e === 'string' || e.kind !== 'union') return false;
  const arms = e.types.filter((x) => x !== 'missing');
  return arms.length > 0 && arms.every(row);
}

/**
 * Whether `arg` is the type of a non-empty list whose elements are all
 * absent (`list<missing^2>`, the type of `[Missing, Missing]`), with or
 * without a `missing` arm of its own. At a parameter declared as a point,
 * such a list is a list of absent points: each element of the result is
 * `Missing`, as for a list where only some of the points are absent (user
 * decision 2026-10-24, ROADMAP CE-420). Before, the list was refused with an
 * `incompatible-type` error.
 */
function hasOnlyAbsentElements(arg: Type): boolean {
  const r = resolveTypeAlias(arg);
  if (typeof r === 'string') return false;
  if (r.kind === 'union') {
    const arms = r.types.filter((x) => x !== 'missing');
    return arms.length > 0 && arms.every((x) => hasOnlyAbsentElements(x));
  }
  return r.kind === 'list' && r.elements === 'missing';
}

/**
 * Whether an argument of type `arg` is ONE POINT OR A LIST OF POINTS at a
 * user-function parameter declared as the point type `param`, and the type
 * does not say which. Two spellings give such a type:
 *
 * - a union whose arms are points (tuple types accepted at `param`,
 *   `pointFitsParameter`) and lists of points (`isPointListArgumentType`),
 *   with at least one arm of each kind: `tuple<number, number> |
 *   list<tuple<number, number>>`;
 * - `broadcastable<P>` with `P` accepted at `param`. It is `P` or a tensor
 *   of `P` cells.
 *
 * The interpreter decides at the value: it binds a point whole and maps the
 * call over a list of points. So the call is typed `R | list<R>` for the
 * declared result `R`, and a compiled call must test the value at run time.
 * `isPointListArgumentType` also answers `true` for `broadcastable<P>`
 * (it reads such a type by its `P`), so a site that must tell a list of
 * points from this case asks this predicate first.
 *
 * A `missing` arm is removed from `arg` first, as in
 * `isPointListArgumentType`.
 */
export function isPointOrPointListArgumentType(
  arg: Type,
  param: Type
): boolean {
  if (!mapsOverPoints(param)) return false;
  const stripped = stripMissingFromType(arg);
  const a = resolveTypeAlias(stripped);
  if (typeof a === 'string') return false;
  if (a.kind === 'broadcastable') {
    const e = stripMissingFromType(a.elements);
    return e !== 'never' && pointFitsParameter(e, param);
  }
  if (a.kind !== 'union') return false;
  let point = false;
  let list = false;
  for (const arm of a.types) {
    const r = resolveTypeAlias(arm);
    if (pointFitsParameter(r, param)) point = true;
    else if (isPointListArgumentType(r, param)) list = true;
    else return false;
  }
  return point && list;
}

/**
 * True when `x` is a conditional value (`Which`, `If`), or a `List`,
 * `Tuple` or `Set` that holds one at any depth.
 *
 * The search operators (`Contains`, `IndexOf`, `Count`, `Element`,
 * `NotElement`) use it on the value they search for. If that value holds a
 * conditional value whose condition is not decided, the search stays
 * unevaluated, and gives the correct answer once the condition is decided
 * (user decision 2026-09-26). An `If` stays in an evaluated value only when
 * its condition is not decided, as a `Which` does. Before `If` was
 * included, `IndexOf([1, 2], If(0 < t, 1, 3))` with `t` not known compared
 * the `If` node with the elements and gave `0`, and stayed `0` when `t`
 * became positive.
 */
export function holdsConditionalValue(x: Expression): boolean {
  if (!isFunction(x)) return false;
  const h = x.operator;
  if (h === 'Which' || h === 'If') return true;
  if (h !== 'List' && h !== 'Tuple' && h !== 'Set') return false;
  return x.ops.some((op) => holdsConditionalValue(op));
}

/**
 * True when a "not a member" answer about `value` and the collection `xs` is
 * not settled yet, because an unknown could still make them match: `x ∈
 * [1, 2]` is true when `x` becomes 1. A structural match is always settled,
 * and an absent element (`Missing`) matches only the same
 * marker, which is a structural match, so it never keeps the answer open.
 *
 * - A literal `List`, `Set` or `Tuple`: an element that is not the same
 *   expression as `value`, where either side has unknowns, keeps the answer
 *   open.
 * - A set named by a symbol (`EmptySet`, `Integers`), a `Range`, an
 *   `Interval`, a `MatrixSpace` and a `VectorSpace` answer membership
 *   mathematically, so their "not a member" is settled.
 * - Any other collection (a lazy view such as `Take`, `Reverse`, `Filter`)
 *   compares structurally, so the answer stays open while `value` or the
 *   collection expression has unknowns (`1 ∈ Reverse([x, 2])`). Its elements
 *   are not read: walking a lazy collection again would run its callbacks
 *   again.
 *
 * This is for mathematical membership (`Element`). The search operators
 * `Contains`, `IndexOf` and `Count` compare structurally, like `===`, so an
 * unknown there is simply a different expression.
 */
export function searchMayStillMatch(
  xs: Expression,
  value: Expression
): boolean {
  if (
    isFunction(xs, 'List') ||
    isFunction(xs, 'Set') ||
    isFunction(xs, 'Tuple')
  )
    return xs.ops.some(
      (x) =>
        !isAbsentElement(x) &&
        !x.isSame(value) &&
        (x.unknowns.length > 0 || value.unknowns.length > 0)
    );
  if (
    isSymbol(xs) ||
    isFunction(xs, 'Range') ||
    isFunction(xs, 'Interval') ||
    isFunction(xs, 'MatrixSpace') ||
    isFunction(xs, 'VectorSpace')
  )
    return false;
  // The unknowns of the collection expression are read from its structure;
  // the view is not walked.
  return value.unknowns.length > 0 || xs.unknowns.length > 0;
}

function isAbsentElement(x: Expression): boolean {
  return isSymbol(x, 'Missing');
}

/**
 * The operands of `expr` that are the SOURCES of the collection it produces:
 * the operands whose elements become (or decide) the elements of the result.
 * The other operands are not collections the result is built from: the
 * appended ELEMENTS of `Append`, the callback of `Map`, the predicate of
 * `Filter`, the callback and the seed of `Scan`.
 *
 * When the static type of a node is an abstract collection
 * (`collection<T>`, which admits a list, a set and a range), the kind of the
 * value of the node follows the values its abstract-typed SOURCES hold now.
 * Two predicates read that: `BoxedFunction.isIndexedCollection` (through
 * `abstractSourcesHoldIndexedValues`, `boxed-function.ts`) and the kind
 * predicates of `Join` and `Append` (`producesSet` and `producesKeyed`,
 * `boxed-expression/listed-element.ts`). They must read the same operands, so the
 * source positions are stated once (`ViewFacts.sources`). For example `Append(acc, s)` with
 * `acc` holding `[[1], [1]]` and `s` holding `Set(2, 3)` is a list with the
 * set as its last element: `s` is an element, not a source, so it must not
 * make the result a set.
 *
 * An operator that does not state them has every operand as a source. This
 * is correct for `Join` and `ListJoin`: every operand that is not atomic is
 * spliced, and an atomic (tuple) operand is typed as a tuple, never as an
 * abstract collection, so it is never read by the predicates.
 */
export function collectionSourceOperands(
  expr: Expression
): ReadonlyArray<Expression> {
  if (!isFunction(expr)) return [];
  switch (viewFacts(expr)?.sources) {
    // The other operands are elements (`Append`), a predicate (`Filter`), or
    // the callback and the seed (`Scan`).
    case 'first':
      return expr.ops.slice(0, 1);
    // Every operand of `Map` after the callback is a mapped collection.
    case 'after-callback':
      return expr.ops.slice(1);
    // `Reduce` and `Fold` do not state their sources: their value is the
    // final accumulator, whose kind the collection they walk does not decide.
    default:
      return expr.ops;
  }
}

/**
 * Append `x` to `elements` unless an element of the same value
 * (`isSameValue()`) is already there, and return whether it was appended.
 * `kept` groups the elements by hash and belongs to the same loop as
 * `elements`. Two `isSame` expressions always
 * have the same hash, so `x` is compared only with the kept elements that
 * have its hash, not with every kept element (CE-316).
 *
 * `isMergeable` is the predicate `isMergeable()` of
 * `boxed-expression/effects-of.ts`, passed in because that module imports
 * this one. An element that is not mergeable (`Random()`, a call of a
 * function declared with the `random` effect) is a draw: two occurrences of
 * it are two draws, not one value, so it is always appended, and it is not
 * put in `kept`, so a long run of the same draw does not make each later
 * element scan a long bucket.
 */
export function pushDistinct(
  elements: Expression[],
  kept: Map<number, Expression[]>,
  x: Expression,
  isMergeable: (x: Expression) => boolean
): boolean {
  if (!isMergeable(x)) {
    elements.push(x);
    return true;
  }
  const bucket = kept.get(x.hash);
  if (bucket === undefined) kept.set(x.hash, [x]);
  else if (bucket.some((e) => isSameValue(e, x))) return false;
  else bucket.push(x);
  elements.push(x);
  return true;
}

/**
 * The most elements since the last element found that a walk of an endless
 * source can leave undecided (the test is neither true nor false, or the
 * later domain is not a collection). One more, and the walk stops with
 * `iteration-limit-exceeded`. It is the iteration limit of the engine, or the
 * default limit on an engine with none (the engine of an Epsil program).
 *
 * In `take([m for m in 1..oo if m > x], 3)` with `x` that has no value, no
 * element is ever accepted, so without this limit one pull of the walk does
 * not return.
 */
export function undecidedRunLimit(ce: ComputeEngine): number {
  return Number.isFinite(ce.iterationLimit)
    ? ce.iterationLimit
    : DEFAULT_ITERATION_LIMIT;
}
