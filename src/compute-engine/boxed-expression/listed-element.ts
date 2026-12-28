import { recursionLimitError } from '../engine-runtime-state.js';
import type {
  Expression,
  EvaluateOptions,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import {
  CancellationError,
  isIterationLimitCancellation,
} from '../../common/interruptible.js';
import { EventLoopPacer } from '../../common/cooperative-steps.js';
import { isDebugHookFailure } from '../../common/debug-hook.js';
import { isDictionary, isFunction, isNumber, isSymbol } from './type-guards.js';
import { mapToValues, recordPendingValues } from './pending-values.js';
import {
  collectionSourceOperands,
  effectWalkLimit,
  impureCountIsReadByWalk,
  isBroadcastableCollection,
  isWalkedInOrder,
  isRecordShapedType,
  isTupleOrTupleUnionShapedType,
  isWalkableFiniteCollection,
  listedByOneWalk,
  operandOfOneWalk,
  setProducesSetHook,
} from '../collection-utils.js';
import {
  isAbstractCollectionTypeOf,
  isKindOpenOperandType,
  sourceValueDecidesKind,
} from './broadcast-lift-type.js';
import { hasAsyncOnlyApplication } from './async-only-descendants.js';
import {
  isTransitivelyPure,
  repeatsWithoutEffect,
} from './transitive-purity.js';
import {
  MeasuredWalk,
  incompleteWalkCount,
  missedElementsSince,
  takeBackIncompleteWalks,
  withUndecidedElements,
} from './incomplete-walks.js';
import { inLazyViewContext } from './lazy-view-context.js';
import { beginStoreGuard } from './store-guard.js';
import {
  beginObjectDeps,
  endObjectDeps,
  mergeObjectDeps,
  objectDepsValid,
  type ObjectDeps,
} from './object-deps.js';
import { isSubtype } from '../../common/type/subtype.js';
import {
  BARE_SET_STRUCTURAL_TYPE,
  DICTIONARY_SHAPE_TYPE,
} from '../../common/type/primitive.js';

//
// The listing of a finite lazy collection that a VALUE holds as an element:
// an element of a list or tuple literal, an element that a spread operand
// of a list literal enumerates (`snapshotListJoin` in
// `library/collections.ts`), and a cell that a broadcast collects into its
// result list (`boxed-function.ts`). Each such element is replaced by the
// list (or the set) of its elements, within one budget of
// `ce.maxCollectionSize` elements. The kind tests `producesSet` and
// `producesKeyed` are here because the budget check needs `producesSet`;
// `library/collections.ts` imports them from here.
//

/**
 * The number of elements that a snapshot of a `ListJoin` has created, at
 * every depth, and the most that it can create (`ce.maxCollectionSize`).
 * The elements that a walk created before it stopped stay counted, so the
 * work of the whole snapshot is bounded by `max`.
 */
export type SnapshotBudget = { used: number; max: number };

/**
 * Count the views on the way to a nested element. In `x + v`, where
 * `v = map(f, 1..oo)` and `f(x) = x + v`, each element adds another
 * Map over the same source. Reading it runs the whole chain again.
 * The callbacks return before we expand the element, so their ordinary
 * recursion check never sees this nesting (CE-3507, CE-3591).
 */
export function listingDepth(view: Expression, depth: number): number {
  if (depth === 0) return 1;
  // Keep the native stack bounded even when user recursion is unlimited.
  const limit = Math.min(view.engine.recursionLimit, 256);
  while (isFunction(view, 'Map') && isFunction(view.op2, 'Map')) {
    if (++depth >= limit) throw recursionLimitError();
    view = view.op2;
  }
  if (depth >= limit) throw recursionLimitError();
  return depth + 1;
}

/**
 * True when the `count` of the collection `x` is known without a walk of its
 * elements: a collection that is not lazy (a `List`, a `Set`, a string), a
 * `Range`, a `Linspace`, a `Tabulate` whose dimensions are pure, or a
 * list-producing `Map` whose sources have such a count. Any other lazy
 * collection can have a count that walks its elements
 * and calls its callbacks: the count of a `Filter` calls the predicate on
 * each element, and the count of a set-producing `Map` (a `Map` over a
 * `Set`) counts the DISTINCT results by walking `each()`, which calls the
 * callback on every element (`distinctCount`). Reading such a count before
 * the walk would call the callback twice per element, and a callback with a
 * side effect, such as a random draw, would take effect twice.
 */
export function hasConstantTimeCount(x: Expression): boolean {
  if (!x.isLazyCollection) return true;
  if (isFunction(x, 'Range') || isFunction(x, 'Linspace')) return true;
  // The count of a `Tabulate` is its outer dimension (`tabulateCount()`,
  // `library/collections.ts`), and reading it never calls the callback. That
  // count evaluates a dimension that is not a number literal (`n` in
  // `tabulate(f, n)`), so each dimension must be transitively pure: the walk
  // evaluates it again. Without this case, a `Tabulate` whose callback has
  // an effect (`[tabulate(i => random(), 3)]`) had no callback-free bound
  // (`listingCountUpperBound`) and stayed a view inside a list literal,
  // printed as its recipe.
  if (isFunction(x, 'Tabulate') && x.nops >= 2)
    return x.ops.slice(1).every((dimension) => isTransitivelyPure(dimension));
  if (isFunction(x, 'Map') && x.nops >= 2)
    return (
      !producesSet(x) &&
      x.ops.slice(1).every((source) => hasConstantTimeCount(source))
    );
  // The count of a list-kind join is the sum of the counts of its operands
  // (a tuple operand is one element), so it is constant-time when each of
  // them is. A set-kind or keyed join counts distinct elements by a walk.
  // Without this, the accumulator of a fold that had grown past the
  // collection size cap (`Join(acc, 1..100)` with `acc` a list of more than
  // `maxCollectionSize` elements) was walked up to the cap and then kept as
  // a view, at every later step.
  if (isFunction(x, 'Join') || isFunction(x, 'ListJoin'))
    return (
      x.isIndexedCollection === true &&
      !producesKeyed(x) &&
      x.ops.every(
        (op) =>
          isTupleOrTupleUnionShapedType(op.type.type) ||
          hasConstantTimeCount(op)
      )
    );
  return false;
}

/** An upper bound on emitted cells that does not enumerate a view or call
 * its callback. Filters and set maps can shrink their sources. An unknown
 * bound stays unknown; it must not be obtained by reading a filter's count.
 * One exception: a clause domain of a comprehension that has no bound as it
 * is written is evaluated when it is transitively pure
 * (`domainValueCountUpperBound()`).
 * `root` is the collection that is to be listed: `x`, or a collection that
 * has `x` as a source. */
export function listingCountUpperBound(
  x: Expression,
  memo = new Map<Expression, number | undefined>(),
  root: Expression = x
): number | undefined {
  if (memo.has(x)) return memo.get(x);
  // Mark an active node too, so symbols whose values form a cycle stop.
  memo.set(x, undefined);
  let count: number | undefined;
  if (isSymbol(x)) {
    const value = x.value;
    if (value !== undefined) count = listingCountUpperBound(value, memo, root);
  } else if (isFunction(x, 'Map') && x.nops >= 2) {
    const bounds = x.ops
      .slice(1)
      .map((op) => listingCountUpperBound(op, memo, root));
    const known = bounds.filter((n): n is number => n !== undefined);
    if (known.length > 0) count = Math.min(...known);
  } else if (
    isFunction(x) &&
    ['Zip', 'Slice', 'RotateLeft', 'RotateRight', 'Differences'].includes(
      x.operator
    )
  ) {
    // A view with no effect needs no bound: its walk counts the elements it
    // gives. A listing reserves the bound, and a bound larger than the count
    // (a rotation of a `Filter`) would leave less budget for the elements of
    // nested collections.
    if (!isTransitivelyPure(root)) {
      const bounds = (x.operator === 'Zip' ? x.ops : [x.op1]).map((op) =>
        listingCountUpperBound(op, memo, root)
      );
      // The shortest operand ends the walk of a `Zip`.
      const known = bounds.filter((n): n is number => n !== undefined);
      const source = known.length > 0 ? Math.min(...known) : undefined;
      count =
        x.operator === 'Slice' ? sliceCountUpperBound(x.ops, source) : source;
    }
  } else if (
    isFunction(x) &&
    [
      'Filter',
      'Dedup',
      'Unique',
      'TakeWhile',
      'DropWhile',
      'Drop',
      'Rest',
      'Most',
      'Reverse',
      'Scan',
    ].includes(x.operator)
  ) {
    count = listingCountUpperBound(x.op1, memo, root);
  } else if (isFunction(x, 'Take') && isNumber(x.op2)) {
    const n = x.op2.re;
    if (Number.isSafeInteger(n)) {
      const source = listingCountUpperBound(x.op1, memo, root);
      count = Math.min(Math.abs(n), source ?? Infinity);
    }
  } else if (isFunction(x, 'Join') || isFunction(x, 'ListJoin')) {
    // A join emits at most the sum of the cells of its operands: a set-kind
    // or keyed join deduplicates, which only shrinks. A tuple operand is ONE
    // element, whatever its own count (an empty tuple counts zero cells but
    // is still emitted). Without this case an impure join (`Join(acc,
    // Map(u ↦ Random(), 1..2))`, the accumulator of a fold) had no
    // callback-free bound and stayed a view.
    let total = 0;
    for (const op of x.ops) {
      const bound = isTupleOrTupleUnionShapedType(op.type.type)
        ? 1
        : listingCountUpperBound(op, memo, root);
      if (bound === undefined) {
        total = -1;
        break;
      }
      total += bound;
    }
    if (total >= 0) count = total;
  } else if (isFunction(x, 'Append') && x.nops >= 1) {
    // Each appended operand is one element.
    const source = listingCountUpperBound(x.op1, memo, root);
    if (source !== undefined) count = source + x.nops - 1;
  } else if (isFunction(x, 'Comprehension') && x.nops >= 2) {
    // A comprehension emits at most one element for each combination of the
    // elements of its clause domains: a guard and a `Nothing` body only
    // remove elements. The bound reads the domains, never the body. Without
    // this case, a comprehension whose body is impure (a body that assigns a
    // local, `[do { t = k * 2; t } for k in 1..3]`) had no callback-free
    // bound and stayed a view inside a list literal, printed as its recipe.
    const clauses = x.ops.slice(1);
    const indices: string[] = [];
    // An impure body, guard or domain can change a symbol that a later
    // clause domain reads (`[do { n = n + 1; j } for i in 1..3, j in 1..n]`,
    // or a guard that appends to `xs` before a later clause `j in xs`), so a
    // bound read before the walk says nothing about the domains of the later
    // iterations. Only the domain of the first clause is read once, before
    // any of them runs.
    const allPure =
      isTransitivelyPure(x.op1) &&
      clauses.every(
        (clause) =>
          !isFunction(clause) ||
          clause.ops.slice(1).every((op) => isTransitivelyPure(op))
      );
    // A clause with a guard or a destructuring index can emit one error cell
    // for a combination of the elements of the clauses up to it, instead of
    // the combinations of the later clauses (a guard that evaluates to an
    // error, an element that does not match the pattern). The walk then does
    // not read the later domains for that combination, so an empty later
    // domain does not remove that cell.
    const canFail = (clause: Expression): boolean =>
      isFunction(clause, 'Element') &&
      ((clause.nops > 2 && !isSymbol(clause.ops[2], 'Nothing')) ||
        isFunction(clause.ops[0], 'Tuple'));
    let dependent = false;
    let product = 1;
    // The number of error cells that the clauses with a guard or a
    // destructuring index can emit: for each such clause, the product of
    // the bounds of the clauses up to it and including it.
    let failed = 0;
    for (const clause of clauses) {
      if (!isFunction(clause, 'Element') || clause.nops < 2) {
        product = -1;
        break;
      }
      const domain = clause.ops[1];
      if (
        !allPure &&
        indices.length > 0 &&
        domain.symbols.some((s) => !indices.includes(s))
      ) {
        product = -1;
        break;
      }
      // A domain that names the index of an earlier clause
      // (`for i in 1..3, j in 1..i`) has no bound of its own: the index can
      // keep the value of an earlier walk, and that value says nothing about
      // the other iterations. The bound of a dependent comprehension is
      // computed after this loop; the loop continues only to collect the
      // indices for the purity test above.
      if (dependent || (indices.length > 0 && domain.has(indices))) {
        dependent = true;
        indices.push(...clause.ops[0].symbols);
        continue;
      }
      let bound = listingCountUpperBound(domain, memo, root);
      // An impure body can change what a function called in the domain of a
      // later clause reads, so that domain has no value before the walk.
      if (bound === undefined && (allPure || indices.length === 0))
        bound = domainValueCountUpperBound(x, domain, memo, root);
      if (bound === undefined) {
        product = -1;
        break;
      }
      product *= bound;
      if (canFail(clause)) failed += product;
      // The index is a symbol or a destructuring pattern (`for (p, q) in
      // pairs`): each symbol of it is an index.
      indices.push(...clause.ops[0].symbols);
    }
    // The walk of the copy below reads each clause domain. A domain such as
    // `Filter(Range(1, i), keep)` calls `keep` during that walk, before the
    // listing checks the purity of the comprehension or the budget. So the
    // copy is counted only when each clause domain is transitively pure.
    // The copy has no guards, so for a combination where a guard evaluates
    // to an error it counts the combinations of the later clauses, and that
    // count can be 0 where the walk emits one error cell. A guard on the
    // last clause does not change the count: there the error cell takes the
    // place of the one element of the combination. A destructuring index is
    // kept in the copy, so its error cells are counted.
    const domainsArePure = clauses.every(
      (clause) => !isFunction(clause) || isTransitivelyPure(clause.ops[1])
    );
    const earlierGuard = clauses
      .slice(0, -1)
      .some(
        (clause) =>
          isFunction(clause, 'Element') &&
          clause.nops > 2 &&
          !isSymbol(clause.ops[2], 'Nothing')
      );
    if (dependent && product >= 0 && domainsArePure && !earlierGuard) {
      // A dependent comprehension is counted by a walk of its domains
      // (`comprehensionEnumeratedCount`, `library/control-structures.ts`).
      // The walk is done on a copy that has no guards and a `Nothing` body,
      // so it runs no guard and no body. A guard can only remove elements,
      // so the count of the copy is an upper bound whatever the guards do,
      // even when a guard reads a value that the body changes. The copy
      // uses the scope of the comprehension, so a dependent domain still
      // resolves the earlier indices.
      const unguarded = x.engine._fn(
        'Comprehension',
        [
          x.engine.Nothing,
          ...clauses.map((clause) =>
            isFunction(clause) && clause.nops > 2
              ? x.engine._fn('Element', clause.ops.slice(0, 2))
              : clause
          ),
        ],
        { scope: x.localScope }
      );
      // The count is read as a preview reads it: on an engine with no
      // iteration limit, the walk stops after `maxCollectionSize`
      // iterations (more elements than the listing can hold), and the count
      // is then not known.
      // Without the bound, the listing of `[p + q for p in 1..oo, q in
      // 1..p]` did not end (CE-3847).
      const n = x.engine._withBoundedWalk(() => unguarded.count);
      if (n !== undefined && Number.isFinite(Number(n))) count = Number(n);
    } else if (!dependent && product >= 0) {
      // The cells are the elements of the full combinations (at most
      // `product`) and the error cells (at most `failed`). An error cell of
      // the last clause takes the place of the element of its combination,
      // and `failed` then already holds `product` for that clause.
      const last = clauses[clauses.length - 1];
      count = canFail(last) ? failed : product + failed;
    }
  } else if (hasConstantTimeCount(x)) {
    const n = x.count;
    if (n !== undefined) count = Number(n);
  }
  memo.set(x, count);
  return count;
}

/**
 * An upper bound on the number of elements of the clause domain `domain` of
 * the comprehension `x`, from the value of the domain.
 *
 * A comprehension holds its domains as they are written, so the count of a
 * domain such as `1..Length(es)` is not known before the domain is evaluated.
 * The walk evaluates the domain again, so the domain must be transitively
 * pure. The domain can name a local of the function that made the
 * comprehension: it is evaluated in the activation of `x`, as the walk does.
 *
 * A view with no effect needs no bound (its walk counts the elements it
 * gives), so its domains are not evaluated here.
 *
 * A domain with no effect can still search without end (`First` of a filter
 * that rejects every element of an infinite range). On an engine with no
 * iteration limit, its evaluation stops at the bound of a preview, and the
 * number of elements is then not known.
 */
function domainValueCountUpperBound(
  x: Expression,
  domain: Expression,
  memo: Map<Expression, number | undefined>,
  root: Expression
): number | undefined {
  if (isTransitivelyPure(root)) return undefined;
  return inLazyViewContext(x, () => {
    if (!isTransitivelyPure(domain)) return undefined;
    try {
      return x.engine._withBoundedWalk(() => {
        const value = domain.evaluate();
        return value === domain
          ? undefined
          : listingCountUpperBound(value, memo, root);
      });
    } catch (e) {
      if (isIterationLimitCancellation(e)) return undefined;
      throw e;
    }
  });
}

/**
 * An upper bound on the number of elements of a `Slice` with the operands
 * `ops` (`Slice(xs, start, end)` or `Slice(xs, start..end)`), where `source`
 * is an upper bound on the count of `xs`, if one is known. The answer is
 * `undefined` when an index is not an integer literal, or when the length
 * depends on a source with no finite bound.
 *
 * The bound follows the indices, not the source alone: with the count of the
 * source, a short slice of a long or infinite source would be over the budget
 * of a listing.
 */
function sliceCountUpperBound(
  ops: ReadonlyArray<Expression>,
  source: number | undefined
): number | undefined {
  const span = ops[1];
  // The third operand of a `Range` is its step, which is 1 in a span.
  const indices = isFunction(span, 'Range')
    ? span.ops.slice(0, 2)
    : ops.slice(1);
  if (indices.length !== 2) return undefined;
  const [start, end] = indices.map((i) =>
    isNumber(i) && i.isInteger ? i.re : NaN
  );
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end))
    return undefined;
  const n = source ?? Infinity;
  let count: number;
  if (start < 0) {
    // From `start` to the end of the source there are at most `-start`
    // elements, whatever its count.
    count = end < 0 ? end - start + 1 : Math.min(-start, end);
  } else {
    const last = end < 0 ? n + end + 1 : Math.min(end, n);
    count = last - Math.max(start, 1) + 1;
  }
  count = Math.max(0, Math.min(count, n));
  return Number.isFinite(count) ? count : undefined;
}

/**
 * Whether the only effect, on a walk of the collection `x`, of an element
 * that the predicate of a `Filter` does not decide is that the element is
 * not given. It is so for a `Filter`, and for a view that pulls the elements
 * of such a source in order (`Take(Filter(…), 2)`).
 *
 * Any other operator can end its walk with no element and no record of it:
 * `Sort(Filter(…))` stays unevaluated, and a read by position
 * (`BoxedFunction.at()`) gives `undefined`. A listing of
 * `Take(Sort(Filter(…)), 2)` would then be `[]`. So for an operator that is
 * not in the table, the answer is `true` only when no `Filter` is below it.
 *
 * No callback runs for this answer: the walk of `x` already applied them,
 * and a callback can change a variable. Each view is examined in the
 * activation it was made in, as a walk reads it: a view that a function
 * returned can name a local variable of that function.
 */
function leavesOutUndecidedElements(x: Expression): boolean {
  return inLazyViewContext(x, () => sourceLeavesOutUndecided(symbolValue(x)));
}

/** See `leavesOutUndecidedElements()`. */
function sourceLeavesOutUndecided(x: Expression): boolean {
  if (!canHoldFilter(x)) return true;
  if (!isFunction(x)) return false;
  switch (x.operator) {
    case 'Filter':
    case 'TakeWhile':
    case 'DropWhile':
      return leavesOutUndecidedElements(x.op1);
    // The elements of several mapped collections are paired.
    case 'Map':
      return x.nops === 2 && leavesOutUndecidedElements(x.op2);
    // A source with a count is read by position (`takeCells()`,
    // `library/collections.ts`).
    case 'Take':
    case 'Drop':
    case 'Rest': {
      const source = symbolValue(x.op1);
      return (
        leavesOutUndecidedElements(source) &&
        // Last: the count of a source that is not in the table can apply a
        // callback.
        isWalkedInOrder(source)
      );
    }
    // The other operands of `Append` are elements.
    case 'Append':
      return leavesOutUndecidedElements(x.op1);
    case 'Join':
    case 'ListJoin':
      return x.ops.every(leavesOutUndecidedElements);
  }
  return false;
}

/** The value of `x` when `x` is a symbol that has one, also when that value
 * is a symbol; otherwise `x`. */
export function symbolValue(x: Expression): Expression {
  const seen = new Set<Expression>();
  while (isSymbol(x) && x.value !== undefined && !seen.has(x)) {
    seen.add(x);
    x = x.value;
  }
  return x;
}

/**
 * Whether the evaluation of `x` can walk a `Filter`: there is one in `x`, in
 * the value of a symbol in `x`, or in the body of a user function that `x`
 * names. It is also `true` for a symbol that stands for a collection or a
 * function that cannot be read here.
 */
function canHoldFilter(
  x: Expression,
  seen: Set<Expression> = new Set()
): boolean {
  if (seen.has(x)) return false;
  seen.add(x);
  const visit = (e: Expression | undefined): boolean =>
    e !== undefined && inLazyViewContext(e, () => canHoldFilter(e, seen));
  if (isDictionary(x)) return x.values.some(visit);
  if (!isFunction(x) && !isSymbol(x)) return false;
  if ((isSymbol(x) ? x.symbol : x.operator) === 'Filter') return true;
  const def = x.operatorDefinition;
  const value = isSymbol(x) ? x.value : x.valueDefinition?.value;
  if (isSymbol(x) && value === undefined && def === undefined)
    return x.type.matches('collection<any>') || x.type.matches('function');
  // A function with several clauses has no single body (see
  // `containsAsyncOnly()`, `async-only-descendants.ts`).
  const clauses = (
    def as
      | {
          _multiClauseFunction?: {
            clauses?: ReadonlyArray<{ literal: Expression }>;
          };
        }
      | undefined
  )?._multiClauseFunction?.clauses;
  return (
    visit(def?._lambdaLiteral) ||
    visit(def?.lambda?.body) ||
    visit(value) ||
    (clauses?.some((c) => visit(c.literal)) ?? false) ||
    (isFunction(x) && x._numericStore === undefined && x.ops.some(visit))
  );
}

/**
 * An element of a `ListJoin` operand, as the snapshot of the literal holds
 * it: a finite lazy collection is replaced by the list (or the set) of its
 * elements, at every depth, and any other element is returned unchanged.
 * Each element that the listing creates uses one unit of `budget`.
 *
 * The rows of `take(iterate(nextRow, [1]), 4)` are lazy `Map` views. Kept
 * as views inside the `List`, they print as their recipes
 * (`[[1], Map((p) => …, Zip(…)), …]`), and each one reads the variables of
 * its callback again at each later read.
 *
 * An element is kept as it is when it is not known to be finite, when its
 * elements cannot be computed, when it is neither indexed nor a set (a
 * keyed view, see below), when it is a held conditional (`Which`, `If`: a
 * restricted collection, not a view), when its elements would use more
 * than the rest of the budget, when the walk misses elements
 * (`incomplete-walks.ts`), or when the walk throws. Two exceptions of the
 * walk are thrown again: a cancellation other than an iteration limit, and
 * the exception of a debugger hook (`isDebugHookFailure()`).
 *
 * A keyed view (a view typed as a dictionary or a record, such as a `Filter`
 * of a dictionary, or a `Join` or an `Append` that adopts the keyed kind of
 * an operand, `producesKeyed`) is listed into a `Dictionary` of the entries
 * its iterator yields in two cases:
 *
 * - it has an effect. Kept as a view, it would make the effect again at each
 *   read, wherever it is: an argument, an element of a literal, an element of
 *   another view;
 * - with `admitKeyed`. The accumulator of a fold is listed this way
 *   (`settledAccumulator`, `library/collections.ts`): it is the whole value
 *   of a step, so each kind of view it can be must have a literal.
 *
 * Any other keyed view stays a view.
 */
export function listedElement(
  ce: ComputeEngine,
  x: Expression,
  budget: SnapshotBudget,
  allowImpure = true,
  admitKeyed = false,
  admitRange = false,
  depth = 0
): Expression {
  if (!x.isValid || !x.isLazyCollection) return x;
  if (isFunction(x, 'Which') || isFunction(x, 'If')) return x;
  // A `Range` element stays a range. Its static type is `range` (or
  // `list<integer>`, `list<real>`), and a range is a value: it reads no
  // variable again at a later read, as a `Map` view can. If it were listed,
  // the value of `Tuple(Range(1, 3))` would be `([1, 2, 3])`, typed
  // `tuple<vector<integer^3>>`, which is not in the static type
  // `tuple<range>`, and a variable declared `list<range>` would hold
  // `[[1, 2, 3]]` (user decision 2026-10-25, ROADMAP CE-39.3). With
  // `admitRange`, the argument of a function of the host, a range is listed
  // (`listedHostArguments()`); a range inside it is not.
  if (isFunction(x, 'Range') && !admitRange) return x;
  // A view whose callback applies an operator that has only an
  // `evaluateAsync` handler stays lazy: the walk below is synchronous and
  // would store the applications unevaluated (`holdsAsyncOnlyOperator`).
  if (holdsAsyncOnlyOperator(x)) return x;

  const elements: Expression[] = [];
  let isSet = false;
  let isKeyed = false;
  let reserved: number | undefined;
  try {
    const bound = listingCountUpperBound(x);
    const pure = isTransitivelyPure(x);
    // An impure view with no callback-free bound is never listed. Return it
    // before the finiteness test, because that test can walk the domains of
    // the view and call their callbacks: the finiteness of a dependent
    // comprehension `[i for i in 1..3, j in Filter(1..i, keep)]` is found by
    // a walk that calls `keep`.
    if (!pure && (!allowImpure || bound === undefined)) return x;
    // The finiteness is read as a preview reads it: on an engine with no
    // iteration limit, a walk that decides it stops at the bound of a
    // preview (`_withBoundedWalk()`), and the finiteness is then not known.
    // Without the bound, the listing of `[j for i in 1..3, j in i..oo]` did
    // not end (CE-3847).
    if (!x.engine._withBoundedWalk(() => isWalkableFiniteCollection(x)))
      return x;
    // A set by its type, or by the value of its source when its type leaves
    // the kind open (`producesSet`: `Filter(d, p)` with `d` declared `any`).
    isSet = !x.isIndexedCollection && producesSet(x);
    isKeyed =
      !isSet &&
      !x.isIndexedCollection &&
      (admitKeyed || !pure) &&
      producesKeyed(x);
    if (!isSet && !isKeyed && !x.isIndexedCollection) return x;
    const fits = bound !== undefined && bound <= budget.max - budget.used;
    if (!pure && (!allowImpure || !fits)) return x;
    if (!fits && bound !== undefined && hasConstantTimeCount(x)) return x;
    // Reserve the parent's cells before listing children. A child that
    // uses the remaining budget must not force this walk to discard effects.
    if (bound !== undefined && fits) {
      reserved = bound;
      budget.used += bound;
    }
    // A walk that missed elements (`incomplete-walks.ts`) does not list `x`:
    // `Map(f, Most(xs))` over a source `xs` that cannot be read by position
    // yields nothing, and its value is not `[]`. An element for which the
    // predicate of a `Filter` is neither true nor false is not missed: it is
    // not in the list, when `leavesOutUndecidedElements(x)`. Only the steps
    // of the walk of `x` are measured: a child that stays a view keeps its
    // place.
    const childDepth = listingDepth(x, depth);
    const complete = withUndecidedElements(() => {
      let walks = incompleteWalkCount();
      let leavesOut: boolean | undefined;
      const missed = (): boolean =>
        incompleteWalkCount() !== walks &&
        (missedElementsSince(walks) ||
          !(leavesOut ??= leavesOutUndecidedElements(x)));
      for (const y of x.each()) {
        if (missed()) return false;
        if (reserved === undefined) {
          if (budget.used >= budget.max) return false;
          budget.used += 1;
        }
        elements.push(
          listedElement(
            ce,
            y,
            budget,
            allowImpure && reserved !== undefined,
            false,
            false,
            childDepth
          )
        );
        walks = incompleteWalkCount();
      }
      return !missed();
    });
    if (!complete) return x;
  } catch (e) {
    if (
      e instanceof CancellationError &&
      e.cause !== 'iteration-limit-exceeded'
    )
      throw e;
    // A debugger command that unwinds the evaluation from a hook of a
    // statement of the callback is not a failure of the walk.
    if (isDebugHookFailure(e)) throw e;
    return x;
  } finally {
    if (reserved !== undefined) budget.used -= reserved - elements.length;
  }
  // The entries of a keyed view are `(key, value)` tuples, which the
  // `Dictionary` constructor reads as entries, as the display materialization
  // does (`materialize`, `boxed-function.ts`).
  if (isKeyed) return ce.function('Dictionary', elements);
  if (isSet) return ce.function('Set', elements);
  // The listing turns the view into a list. A `Nothing` element is kept, as
  // in a list literal: with `m` the view `Map(x ↦ If(x > 1, Nothing, x),
  // [1, 2])`, `[m]` is `[[1, Nothing]]`.
  return ce._fn('List', elements);
}

/**
 * The elements of a `List`, `Tuple` or `Set` literal after they were evaluated,
 * with each finite lazy element replaced by the list (or the set) of its
 * elements, or `undefined` when no element was replaced.
 *
 * A literal is a value. Without this, an element that evaluates to a lazy
 * collection stays a live view inside the literal: with `xs = [1, 2]`,
 * `[map(x => x + 1, xs)]` held the `Map`, printed as its recipe, and read
 * `xs` again at each later read. With this, it is `[[2, 3]]`, as a spread
 * of the same element (`snapshotListJoin`) already gives. A `Range` element
 * is not listed: `[1..3, 4]` stays `[1..3, 4]` (see `listedElement`).
 *
 * Each element is listed with `listedElement`, so the rules are those of a
 * spread: an element is kept as it is when it is not known to be finite
 * (`filter(1..oo, p)`), when it is neither indexed nor typed as a set (a
 * view over a dictionary) and has no effect, when it is a held conditional,
 * or when the walk throws. An indexed element becomes a `List`, an element
 * typed as a set becomes a `Set`, and a view over a dictionary that has an
 * effect becomes a `Dictionary`.
 *
 * One budget of `ce.maxCollectionSize` elements is shared by all the
 * elements of the literal, at every depth. It counts only the elements
 * that the listing creates: the elements of the literal itself exist
 * already. An element whose elements would use more than the rest of the
 * budget stays lazy. When its count is cheap (`hasConstantTimeCount`), it
 * is compared with the budget before any walk, so no callback runs.
 * An impure view is listed only when a callback-free upper bound fits. Its
 * outer cells are reserved before nested elements are listed, so the walk
 * does not discard effects when a nested element uses the remaining budget.
 * A pure view with an unknown count uses the bounded walk instead.
 *
 * Under a numeric approximation, a listed element is approximated too, as
 * `List` approximates each of its elements.
 *
 * An element that holds an application of an operator with only an
 * `evaluateAsync` handler, or that names such an operator as a callback
 * (`holdsAsyncOnlyOperator`), stays as it is, on both routes: the listing is
 * synchronous, and the listed elements would hold that application
 * unevaluated.
 */
export function listedLiteralElements(
  ce: ComputeEngine,
  elements: ReadonlyArray<Expression>,
  numericApproximation: boolean
): Expression[] | undefined {
  let result: Expression[] | undefined;
  let budget: SnapshotBudget | undefined;
  for (let i = 0; i < elements.length; i++) {
    const x = elements[i];
    let listed = x;
    if (x.isValid && x.isLazyCollection) {
      budget ??= { used: 0, max: ce.maxCollectionSize };
      listed = listedElement(ce, x, budget);
      if (listed !== x && numericApproximation)
        listed = listed.evaluate({ numericApproximation });
    }
    if (listed !== x && result === undefined) result = elements.slice(0, i);
    if (result !== undefined) result.push(listed);
  }
  return result;
}

/**
 * The evaluated values `values` that an operator stores in a list or a
 * dictionary that it builds (`Repeat`, `Insert`, `ReplaceAt`, `Append`), with
 * each finite lazy collection replaced by the list (or the set) of its
 * elements, as a list literal does (`listedLiteralElements()`). It is `values`
 * itself when no value is replaced. Such a result is not evaluated again, so a
 * view left in it stays a view.
 *
 * A value whose walk misses elements stays a view, and an element that a
 * `Filter` cannot decide is left out, so the answer is correct in both
 * cases. The incomplete walks of the listing are taken back, because
 * otherwise the evaluator would discard the result of the operator. The
 * evaluation of a list literal takes them back too.
 */
export function listedStoredValues(
  ce: ComputeEngine,
  values: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined
): ReadonlyArray<Expression> {
  const walks = incompleteWalkCount();
  const listed = listedLiteralElements(
    ce,
    values,
    numericApproximation ?? false
  );
  takeBackIncompleteWalks(walks);
  return listed ?? values;
}

/**
 * The arguments `ops` of a call of a function of the host
 * (`isHostFunctionDefinition()`), after they were evaluated, with each
 * argument that is a finite lazy indexed collection (a `Range`, a
 * `Linspace`, a `Reverse`, a `Map`, a `Filter`, a `Take`, a comprehension)
 * replaced by the `List` of its elements, or `ops` itself when no argument
 * was replaced. Compiled JavaScript passes the `List` that it builds from
 * its array at the same call, so both pass the same value
 * (`docs/COMPILATION-MODEL.md`, "Functions of the host").
 *
 * The listing is `listedElement()`, with a budget of
 * `ce.maxCollectionSize` elements for each argument, and a `Range` is
 * listed too. An argument stays as it is when it is not a lazy collection,
 * when it is not indexed (a set, a dictionary), when it is not known to be
 * finite or its count is not known, when its elements would use more than
 * the budget, and in the other cases where `listedElement()` keeps a view.
 * A view nested in the argument, or in a `List` or `Tuple` argument, is
 * listed by the rules of `listedElement()`: a nested `Range` stays a range.
 * Under a numeric approximation, a listed argument is approximated, as an
 * element of a list literal is (`listedLiteralElements()`).
 *
 * With `effectsOnly`, the arguments of a call of a function of the program
 * (a function literal, a function of several clauses), only an argument
 * that has an effect (`hasListingEffect()`) is listed, an indexed one, a set
 * or a view of a dictionary: the function reads its parameter as one value,
 * so the effects of its elements happen once, at the call, and not again at
 * each read in the body (CE-3190). An argument with no effect stays lazy. `Print` lists its
 * operands in the same way.
 */
export function listedHostArguments(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean,
  effectsOnly = false
): ReadonlyArray<Expression> {
  let result: Expression[] | undefined;
  for (let i = 0; i < ops.length; i++) {
    const x = ops[i];
    let listed = x;
    if (
      x.isValid &&
      x.isLazyCollection &&
      (effectsOnly ? hasListingEffect(x) : x.isIndexedCollection === true)
    ) {
      const budget = { used: 0, max: ce.maxCollectionSize };
      listed = listedElement(ce, x, budget, true, false, true);
      if (listed !== x && numericApproximation)
        listed = listed.evaluate({ numericApproximation });
    }
    if (listed !== x && result === undefined) result = ops.slice(0, i);
    if (result !== undefined) result.push(listed);
  }
  return result ?? ops;
}

/**
 * Whether the lazy collection `x` has an effect that a computation of its
 * elements makes again at each read: its function assigns a variable
 * outside itself, prints, draws a random number, or calls a function that
 * does. Such a collection is listed when it is assigned
 * (`listedAssignedValue()` of `library/core.ts`) or passed to a function of
 * the program or to `Print` (`listedHostArguments()`), so that its effects
 * happen once (CE-3190).
 *
 * The effects of the node (`isPure`) are cached on it, so a collection with
 * no effect costs that read only. A node that is not pure is checked again
 * by `isTransitivelyPure()`, which accepts the writes of a function that
 * stay in its call.
 */
export function hasListingEffect(x: Expression): boolean {
  return x.isPure !== true && !isTransitivelyPure(x);
}

/** Whether `xs`, or the value of the symbol `xs`, is a lazy collection that
 * has an effect at each walk. */
export function hasLazyEffect(xs: Expression): boolean {
  const view = symbolValue(xs);
  return view.isLazyCollection === true && hasListingEffect(view);
}

/**
 * The operand `xs` of an operator that reads its elements more than once
 * (`Dedup`, a comparison), listed when it is a lazy collection with an effect
 * (`hasListingEffect()`: its function assigns a variable outside itself,
 * prints or draws a random number). Listed, the operand runs its effects once
 * for each element.
 *
 * `listedElement()` does not list a collection with an effect whose length has
 * no bound before the walk. A `FlatMap` is one: it is listed here when its own
 * source is known to have at most `ce.maxCollectionSize` elements. That walk
 * has no limit on its length, because a walk that stopped early would have run
 * effects that the next walk runs again. Any other collection that is not
 * listed (no known end, no bound, as a `Map` over `Permutations`, too many
 * elements) is returned as it is.
 *
 * A symbol is read through its value: the host can assign a lazy collection
 * with an effect to it (`ce.assign()` does not list it).
 */
export function listedRereadOperand(
  xs: Expression,
  numericApproximation: boolean
): Expression {
  if (!hasLazyEffect(xs)) return xs;
  const ce = xs.engine;
  const budget = { used: 0, max: ce.maxCollectionSize };
  const view = symbolValue(xs);
  let listed = listedElement(ce, view, budget, true, true);
  if (
    listed === view &&
    isFunction(view, 'FlatMap') &&
    view.isIndexedCollection &&
    !holdsAsyncOnlyOperator(view) &&
    (listingCountUpperBound(view.op1) ?? Infinity) <= ce.maxCollectionSize &&
    isWalkableFiniteCollection(view)
  ) {
    const walk = new MeasuredWalk(() => view.each());
    let elements: Expression[];
    try {
      elements = [...walk];
    } catch (e) {
      // A long run of elements that a `Filter` rejects decides nothing.
      if (
        e instanceof CancellationError &&
        e.cause === 'iteration-limit-exceeded'
      )
        return xs;
      throw e;
    }
    if (walk.complete)
      listed = ce._fn(
        'List',
        listedLiteralElements(ce, elements, numericApproximation) ?? elements
      );
  }
  if (listed === view) return xs;
  return numericApproximation
    ? listed.evaluate({ numericApproximation })
    : listed;
}

/**
 * The evaluated operands `ops` of a comparison, with each finite lazy
 * collection that has an effect listed (`listedRereadOperand()`). A comparison
 * reads the elements of a collection more than once, and the effects must
 * happen once. The elements keep their exact value, also under `.N()`, because
 * a comparison near a tie reads it.
 *
 * The listing of a `Filter` leaves out an element whose condition is not
 * decided. A comparison with that list could be decided where the comparison
 * with the view is not, so the view is kept, and `isUndecided` is true.
 */
export function listedComparisonOperands(ops: ReadonlyArray<Expression>): {
  values: Expression[];
  isUndecided: boolean;
} {
  let isUndecided = false;
  const values = ops.map((x) => {
    const listed = completelyListedOperand(x);
    if (listed === undefined) isUndecided = true;
    return listed ?? x;
  });
  return { values, isUndecided };
}

/** The operand `x` listed (`listedRereadOperand()`), with exact elements, or
 * `undefined` when the listing left out an element: the condition of a `Filter`
 * is not decided for it, so the length of the collection is not known. */
export function completelyListedOperand(x: Expression): Expression | undefined {
  const walks = incompleteWalkCount();
  const listed = listedRereadOperand(x, false);
  return incompleteWalkCount() === walks ? listed : undefined;
}

/**
 * The operand `xs` of an operator that reads its elements, its count or a
 * membership in it more than once, and that accepts a list, a set or a
 * dictionary: the literal of its elements, read by one walk, when `xs` has an
 * effect, and `xs` itself otherwise. The answer is `undefined` when the walk
 * does not give every element (see `completelyListedOperand()` and
 * `operandOfOneWalk()`).
 */
export function collectionOfOneWalk(xs: Expression): Expression | undefined {
  const listed = completelyListedOperand(xs);
  if (listed !== xs) return listed;
  // A `Filter` of a source with more than `maxCollectionSize` elements is not
  // listed above, also when it keeps a few elements: the walk decides.
  if (
    xs.isIndexedCollection !== true &&
    impureCountIsReadByWalk(xs) &&
    isWalkableFiniteCollection(xs)
  ) {
    const kind = producesSet(xs)
      ? 'Set'
      : producesKeyed(xs)
        ? 'Dictionary'
        : undefined;
    if (kind === undefined) return xs;
    const elements = listedByOneWalk(xs, Infinity, effectWalkLimit(xs.engine));
    return elements && xs.engine.function(kind, elements);
  }
  return operandOfOneWalk(xs);
}

/**
 * The operands `ops` of an element-wise application, with each operand that
 * supplies cells listed (`listedRereadOperand()`) when it has an effect and its
 * count is read by a walk of its elements (`impureCountIsReadByWalk()`: a
 * `Filter`, a `TakeWhile`, a `Map` over one of them). The broadcast reads the
 * count and then the elements, and each read of such a collection calls its
 * function again, which can give another count. The answer is `ops` itself when
 * nothing is listed.
 *
 * Any other operand with an effect stays a view, because the cells read the
 * operands in step: with `t` a function that counts its calls,
 * `map(t, [1, 2]) + map(t, [1, 2])` is `[3, 7]`.
 *
 * The elements of a list literal that supplies cells can still be unevaluated.
 * They are evaluated before the listing, so that they do not read a variable
 * that it changes, as a scalar operand is. A list for which `isHeld` is true
 * stays as written.
 *
 * A listing leaves out an element whose condition is not decided. Beside another
 * operand that supplies cells, the lengths can then not be compared, so that
 * collection is kept, and the application stays a view.
 *
 * The elements keep their exact value, also under `.N()`: the application
 * approximates its cells.
 */
export function listedBroadcastOperands(
  ops: ReadonlyArray<Expression>,
  suppliesCells: (
    x: Expression,
    i: number
  ) => boolean = isBroadcastableCollection,
  isHeld: (i: number) => boolean = () => false
): ReadonlyArray<Expression> {
  const isReread = (x: Expression, i: number): boolean =>
    (isFunction(x) || isSymbol(x)) &&
    impureCountIsReadByWalk(symbolValue(x)) &&
    suppliesCells(x, i);
  if (!ops.some(isReread)) return ops;
  const values = ops.map((x, i) =>
    suppliesCells(x, i) && !isHeld(i) ? evaluatedListOperand(x) : x
  );
  const isOnlySource = ops.filter(suppliesCells).length === 1;
  for (const [i, x] of values.entries()) {
    if (!isReread(x, i)) continue;
    values[i] = isOnlySource
      ? listedRereadOperand(x, false)
      : (completelyListedOperand(x) ?? x);
  }
  return values;
}

/** The list literal `x` with its elements evaluated, or `x` itself when it is
 * not a list literal or its value is not a list. */
export function evaluatedListOperand(x: Expression): Expression {
  if (!isFunction(x, 'List')) return x;
  const value = x.evaluate();
  return isFunction(value, 'List') ? value : x;
}

/**
 * Splice the `Sequence` operands of a list literal into the list.
 *
 * A collection operand (lazy or eager) is ONE element of the list, and stays
 * one element: `List(Range(1, 3))` has the count 1, so materializing it gives
 * `[[1, 2, 3]]`, not `[1, 2, 3]`. The caller materializes each element with
 * the same options. This is also what `Tuple` and `Set` do with a collection
 * element.
 */
function enlist(xs: ReadonlyArray<Expression>): Expression[] {
  const result: Expression[] = [];
  for (const x of xs) {
    // One push per operand: a spread of a long sequence would pass more
    // arguments than a call accepts.
    if (isFunction(x, 'Sequence'))
      for (const y of enlist(x.ops)) result.push(y);
    else result.push(x);
  }
  return result;
}

/**
 * The value of the `List` literal with the operands `ops`: each element is
 * evaluated, and each finite lazy element is listed (`listedLiteralElements`). Under a
 * materialization, the `Sequence` operands are spliced first (`enlist`), and
 * no element is listed: the materialization of each element does it.
 *
 * An element for which `keepsCell` is true stays as it is, and is not
 * evaluated. The handler of `List` gives no `keepsCell`. A `List` literal
 * that holds a failed cell gives one, so that the failed cell is not
 * replaced by the error that its evaluation bubbles (`_frozenListValue()` in
 * `boxed-function.ts`).
 */
export function evaluatedListLiteral(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  options: Partial<EvaluateOptions>,
  keepsCell?: (cell: Expression) => boolean
): Expression {
  const { numericApproximation, materialization } = options;
  // The frame of the enclosing literal, when this literal is the node of one
  // of its elements. A literal that starts a frame keeps no value of its own
  // in it: no element can evaluate the same literal again.
  let frame = joinedListFrame(ops, options);
  const memoized = frame !== undefined && keepsCell === undefined;
  if (memoized) {
    const hit = sharedListValue(ce, frame!, ops);
    if (hit !== undefined) return hit;
  }
  const value = (op: Expression) => {
    if (keepsCell?.(op)) return op;
    const pending = listNodeOps(op);
    if (pending === undefined)
      return op.evaluate({ numericApproximation, materialization });
    frame ??= newListFrame(ce, options);
    pendingListFrame = { frame, ops: pending };
    try {
      return op.evaluate({ numericApproximation, materialization });
    } finally {
      pendingListFrame = undefined;
    }
  };
  const compute = (): Expression => {
    // An element can evaluate to a `Sequence` (`Tail(u)`), which is spliced
    // too.
    if (materialization)
      return ce._fn('List', enlist(mapToValues(ce, enlist(ops), value)));
    const elements = mapToValues(ce, ops, value);
    // A literal is a value: each finite lazy element is listed.
    return ce.function(
      'List',
      listedLiteralElements(ce, elements, numericApproximation ?? false) ??
        elements
    );
  };
  if (!memoized) return compute();

  const generation = ce._anyVersion;
  const epoch = ce._worldVersion;
  const guard = beginStoreGuard();
  // The fields of mutable objects that the evaluation reads: a store to a
  // field moves no version of the engine (`object-deps.ts`).
  beginObjectDeps();
  let result: Expression;
  let objectDeps: ObjectDeps | undefined;
  try {
    result = compute();
  } finally {
    objectDeps = endObjectDeps();
  }
  // Not kept when the evaluation wrote a value or changed a definition: a
  // second evaluation would start from another state.
  if (
    guard.allowsStore() &&
    ce._anyVersion === generation &&
    ce._worldVersion === epoch
  )
    frame!.values.set(ops, {
      value: result,
      generation,
      epoch,
      scope: ce.context?.lexicalScope,
      factsHidden: ce._factsHidden(),
      objectDeps,
    });
  return result;
}

/**
 * The values of the `List` literals that one evaluation of a `List` literal
 * computed, by the operands of each literal, with the options of that
 * evaluation.
 *
 * A value can hold the same `List` node at several positions: after
 * `t = [t, t]`, the value of `t` holds the previous value twice. When the
 * evaluation of such a node gives a new node (the node holds a call that
 * stays unevaluated, `sinn(0)`, or a mutable array), each position got its
 * own copy, so the value of `t` was a tree with one node for each path, and
 * the time and the memory doubled at each `t = [t, t]`. With this map, the
 * evaluation of a literal evaluates each `List` node that it reaches once,
 * and the result holds one node for each distinct node: a value with 2^depth
 * paths keeps its depth + 1 distinct nodes.
 *
 * A value is given again only when a second evaluation would give it
 * (`repeatsWithoutEffect()`): no expression of the literal states an
 * effect, such as a random draw. This is checked when the value is asked
 * for again, so a literal that is not shared pays nothing for it. `checked`
 * holds the expressions found free of effects in the generation
 * `checkedGeneration`.
 */
type SharedListFrame = {
  numericApproximation: boolean;
  materialization: Partial<EvaluateOptions>['materialization'];
  values: Map<ReadonlyArray<Expression>, SharedListValue>;
  checked: Set<unknown>;
  checkedGeneration: number;
};

/** A value of a {@link SharedListFrame}, with the state of the engine that
 * it was computed in. It is given again only in the same state: no value was
 * written (`_anyVersion`), no definition or assumption changed
 * (`_worldVersion`), the names resolve in the same lexical scope, and the
 * facts are hidden or shown as they were, and no field of a mutable object
 * that the evaluation read was written since (`objectDeps`). It is stored
 * only when the store guard allows it (no host code ran, and no answer was
 * provisional, `store-guard.ts`), and when the evaluation wrote no value and
 * changed no definition.
 *
 * The frame lives for one evaluation of the outermost literal, so a value
 * that holds a mutable object keeps the object no longer than that
 * evaluation does. */
type SharedListValue = {
  value: Expression;
  generation: number;
  epoch: number;
  scope: unknown;
  factsHidden: boolean;
  objectDeps: ObjectDeps | undefined;
};

/**
 * The frame that the evaluation of an element of a list literal gives to the
 * evaluation of the `List` node of that element, and the operands of that
 * node. It is set only while the element is evaluated.
 *
 * The frame goes to that node only: the evaluation of the element can
 * evaluate other literals first (the body of a function that a call
 * applies, with its parameters bound to other values at each call), and the
 * value of such a literal can differ at each evaluation. The first
 * `evaluatedListLiteral()` call reached takes the frame and clears it, and
 * joins the frame only when its operands are those of the node. A call that
 * does not join starts a frame of its own.
 *
 * A module-level slot rather than a parameter: the evaluation of the element
 * reaches the handler of the node through `evaluate()`, which takes no such
 * parameter. The evaluation is synchronous, so no other evaluation reads the
 * slot meanwhile.
 */
let pendingListFrame:
  { frame: SharedListFrame; ops: ReadonlyArray<Expression> } | undefined =
  undefined;

/** The frame of the enclosing literal when the literal with the operands
 * `ops` is the node of the element that it evaluates, with the same options;
 * otherwise `undefined`. */
function joinedListFrame(
  ops: ReadonlyArray<Expression>,
  options: Partial<EvaluateOptions>
): SharedListFrame | undefined {
  const pending = pendingListFrame;
  pendingListFrame = undefined;
  if (
    pending !== undefined &&
    pending.ops === ops &&
    pending.frame.numericApproximation ===
      (options.numericApproximation ?? false) &&
    pending.frame.materialization === options.materialization
  )
    return pending.frame;
  return undefined;
}

/** A new frame, for the evaluation of a literal with the options
 * `options`. */
function newListFrame(
  ce: ComputeEngine,
  options: Partial<EvaluateOptions>
): SharedListFrame {
  return {
    numericApproximation: options.numericApproximation ?? false,
    materialization: options.materialization,
    values: new Map(),
    checked: new Set(),
    checkedGeneration: ce._anyVersion,
  };
}

/** The value that `frame` holds for the literal with the operands `ops`, when
 * the engine is in the state in which it was computed and a second
 * evaluation of the literal would give it. */
function sharedListValue(
  ce: ComputeEngine,
  frame: SharedListFrame,
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  const entry = frame.values.get(ops);
  if (
    entry === undefined ||
    entry.generation !== ce._anyVersion ||
    entry.epoch !== ce._worldVersion ||
    entry.scope !== ce.context?.lexicalScope ||
    entry.factsHidden !== ce._factsHidden() ||
    !objectDepsValid(entry.objectDeps)
  )
    return undefined;
  // A value written since the expressions were checked can give a symbol
  // that they read another value.
  if (frame.checkedGeneration !== ce._anyVersion) {
    frame.checked.clear();
    frame.checkedGeneration = ce._anyVersion;
  }
  if (!repeatsWithoutEffect(ops, frame.checked)) return undefined;
  // A hit reads no field: the computations that enclose this one record the
  // fields that the value was read from.
  mergeObjectDeps(entry.objectDeps);
  return entry.value;
}

/**
 * The operands of the `List` node that the evaluation of the element `op`
 * evaluates: those of `op` when it is a `List`, those of the value of `op`
 * when it is a symbol whose value is a `List`, otherwise `undefined`.
 */
function listNodeOps(op: Expression): ReadonlyArray<Expression> | undefined {
  if (isFunction(op, 'List')) return op.ops;
  if (isSymbol(op) && op.operatorDefinition === undefined) {
    const value = op.value;
    if (value !== undefined && isFunction(value, 'List')) return value.ops;
  }
  return undefined;
}

/**
 * The async twin of `evaluatedListLiteral`. `options` holds the host
 * capability registry, the context stack and the working precision of the
 * evaluation, and each element is evaluated with them.
 *
 * Elements are awaited one at a time, in order, so an impure element's
 * effects happen in the same order as on the sync route. An `await` gives a
 * turn to the microtasks only, so the loop waits for a macrotask about every
 * 8 ms (`EventLoopPacer`): a timer can then run while a large literal is
 * evaluated, and an abort of the signal stops the loop there. An element
 * that `keepsCell` keeps counts as a step of the loop too.
 */
export async function evaluatedListLiteralAsync(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  options: Partial<EvaluateOptions>,
  keepsCell?: (cell: Expression) => boolean
): Promise<Expression> {
  const evaluated = async (
    xs: ReadonlyArray<Expression>
  ): Promise<Expression[]> => {
    const result: Expression[] = [];
    const pacer = new EventLoopPacer();
    const endRecord = recordPendingValues(ce, result, {
      stack: options._contextStack,
    });
    try {
      for (const op of xs) {
        result.push(keepsCell?.(op) ? op : await op.evaluateAsync(options));
        if (pacer.due) {
          await pacer.pace();
          if (options.signal?.aborted)
            throw new CancellationError({ cause: options.signal.reason });
        }
      }
    } finally {
      endRecord?.();
    }
    return result;
  };
  if (options.materialization)
    return ce._fn('List', enlist(await evaluated(enlist(ops))));
  // As on the sync route, each finite lazy element is listed.
  const elements = await evaluated(ops);
  // The listing runs after the `await` above, and it evaluates with the
  // synchronous `evaluate()`: the callbacks of a lazy element, and the
  // listed element under a numeric approximation. The engine keeps the
  // capability registry and the context stack of this evaluation in place
  // only until the first `await`, so put them in place again.
  return ce.withEvaluationContext(options, () =>
    ce.function(
      'List',
      listedLiteralElements(
        ce,
        elements,
        options.numericApproximation ?? false
      ) ?? elements
    )
  );
}

/**
 * True when the operands `ops` of a `Set` are those of a set comprehension
 * (`Set(body, Element(v, domain))`, `Set(body, Condition(…))`, …): every
 * form that `parseSetComprehension()` in `library/collections.ts` reads has
 * two operands, and the second one is an `Element` or a `Condition`.
 *
 * This test admits more than the comprehensions: it is true also for a
 * literal set of two elements whose second element is an `Element`
 * expression. Such a literal is then treated as a comprehension by the
 * callers that only need to know that the operands are certainly not those
 * of a comprehension.
 */
export function mayBeSetComprehension(ops: ReadonlyArray<Expression>): boolean {
  return (
    ops.length === 2 &&
    (isFunction(ops[1], 'Element') || isFunction(ops[1], 'Condition'))
  );
}

/**
 * Whether `x` is a list, set or tuple literal with an element that can
 * evaluate to a `Sequence`: `[Tail(u)]`, or `[g(u)]` with a function `g`
 * that returns `Tail(e)`.
 *
 * The evaluation of the literal splices a `Sequence` element, so the literal
 * has one element for each operand of the sequence. The collection handlers
 * read the operands as written, and a lazy operator over the literal read
 * the call as one element: `Map(w ↦ 2w, [g(u)])` gave the product of the
 * operands of `u`. So the literal is evaluated once before it is walked, as
 * an eager source is.
 *
 * A call can give a `Sequence` when its type admits any collection (`Tail`
 * is typed `collection`), also when the type says nothing (`any`,
 * `unknown`): a function read from a list, `[fs[1](u)]`. The evaluation runs
 * every element of the literal, also for a read of the first one
 * (`First(Map(f, [g(1), g(2)]))`). A call with a more precise type (a number,
 * a list) is one element, and the literal is then read as written. A symbol
 * gives a `Sequence` when it holds one (`s := Tail(u)`). The operands of a set
 * comprehension are not elements.
 *
 * A `ListJoin` is the canonical form of a list literal with a spread, and
 * `[...Tail(u)]` spreads the operands of the sequence.
 */
export function isLiteralWithSequenceElement(x: Expression): boolean {
  if (
    !isFunction(x) ||
    !['List', 'Set', 'Tuple', 'ListJoin'].includes(x.operator)
  )
    return false;
  if (x._numericStore !== undefined) return false;
  if (x.operator === 'Set' && mayBeSetComprehension(x.ops)) {
    // `Set(body, Element(k, S))` with no `k` in the body is a literal of two
    // elements, as in `parseSetComprehension()`.
    const [body, spec] = x.ops;
    const isLiteral =
      isFunction(spec, 'Element') &&
      !(isSymbol(spec.op1) && body.has(spec.op1.symbol));
    if (!isLiteral) return false;
  }
  return x.ops.some((op) => {
    if (isSymbol(op)) {
      const value = op.value;
      return value !== undefined && isFunction(value, 'Sequence');
    }
    return (
      isFunction(op) &&
      !op.isCollection &&
      isSubtype('collection', op.type.type)
    );
  });
}

/**
 * The value of the `Set` literal (not a comprehension) with the operands
 * `ops`: each element is evaluated, and each finite lazy element is listed
 * (`listedLiteralElements`), so `{Map(f, [1, 2])}` holds the list of the
 * results. The canonical `Set` merges the elements that are then equal.
 *
 * An element for which `keepsCell` is true stays as it is, and is not
 * evaluated (see `evaluatedListLiteral`).
 */
export function evaluatedSetLiteral(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  options: Partial<EvaluateOptions>,
  keepsCell?: (cell: Expression) => boolean
): Expression {
  const { numericApproximation, materialization } = options;
  const elements = mapToValues(ce, ops, (op) =>
    keepsCell?.(op)
      ? op
      : op.evaluate({ numericApproximation, materialization })
  );
  return ce.function(
    'Set',
    listedLiteralElements(ce, elements, numericApproximation ?? false) ??
      elements
  );
}

/**
 * The async twin of `evaluatedSetLiteral`. The elements are awaited one at a
 * time, in order, and the listing runs with the capability registry and the
 * context stack of this evaluation put in place again after the `await`
 * (see `evaluatedListLiteralAsync`).
 */
export async function evaluatedSetLiteralAsync(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  options: Partial<EvaluateOptions>,
  keepsCell?: (cell: Expression) => boolean
): Promise<Expression> {
  const elements: Expression[] = [];
  const endRecord = recordPendingValues(ce, elements, {
    stack: options._contextStack,
  });
  try {
    for (const op of ops)
      elements.push(keepsCell?.(op) ? op : await op.evaluateAsync(options));
  } finally {
    endRecord?.();
  }
  return ce.withEvaluationContext(options, () =>
    ce.function(
      'Set',
      listedLiteralElements(
        ce,
        elements,
        options.numericApproximation ?? false
      ) ?? elements
    )
  );
}

/**
 * Whether the lazy view `x` holds an application of an operator that has
 * only an `evaluateAsync` handler (a user-declared asynchronous operator), or
 * names such an operator as a symbol. The synchronous iterator of the view
 * cannot run that operator: it applies the callback of `Map(AsyncOnly, xs)`
 * and gets `AsyncOnly(1)`, `AsyncOnly(2)` unevaluated. A listing would then
 * hold these applications unevaluated, so the view must stay lazy.
 *
 * `hasAsyncOnlyApplication` finds the applications only. This also finds a
 * callback given by name: a symbol whose operator definition has only an
 * `evaluateAsync` handler, and a symbol that holds a function literal (a
 * user function, or a value that is a `Function`) whose body holds or names
 * such an operator. Each clause of a multi-clause user function is examined
 * as such a body. Helper application bodies and stored values are followed
 * transitively. Shared nodes and recursive helpers are visited once. An
 * operand that an operator quotes (`Hold`) is data and is not examined.
 */
export function holdsAsyncOnlyOperator(x: Expression): boolean {
  return hasAsyncOnlyApplication(x, true);
}

/** Does this node promise a SET?
 *
 * Three operators reach here, by two different mechanisms: `Join` and
 * `Append` ADOPT the set kind from a set operand (`joinResultType`,
 * `appendResultType`), while `Map` PRESERVES its source's kind
 * (`mapResultType`). Either way the answer is read off the node's OWN type
 * rather than re-derived from the operands, so the two mechanisms need no
 * distinction here.
 *
 * The distinction does matter to the callers, and in one place: `Join`/
 * `Append` pass their operands' elements through UNCHANGED, so an infinite
 * SET operand keeps infinitely many distinct elements, whereas `Map` applies
 * a callback that may collapse them all onto one value. See the infinite-
 * operand branches of their `count`/`isFinite` handlers.
 *
 * A node typed with an ABSTRACT collection type (`collection<T>`: not
 * indexed, not a set, not keyed) is built over a source whose type admits
 * several kinds, such as a symbol declared `collection<number>`. Its kind is
 * then the kind of the values its SOURCES hold now (the operands in the
 * source positions of the operator, `collectionSourceOperands`: the appended
 * elements of an `Append` and the seed of a `Scan` are not sources), the
 * rule `BoxedFunction.isIndexedCollection` applies. The node is indexed when
 * every such source holds an indexed value. It is keyed when one of them
 * holds a dictionary or a record (see `producesKeyed`). Otherwise it is a
 * set when one of them holds a set, or a lazy view over one
 * (`heldKind`). This is the precedence the static type of `Join` and
 * `Append` gives to the kinds of their operands (`joinResultTypeD`): a keyed
 * operand before a set operand, a set operand before a list. Without this,
 * `Join(P, [5, 3])` with `P` holding `Set(3, 1)` enumerated the repeated `3`
 * although its value is the set `Set(3, 1, 5)`.
 *
 * A `Map` over a dictionary or a record is neither keyed (its elements are
 * the results of the callback, not entries) nor a set: it has one element for
 * each entry, also when two results are equal. `Map(x ↦ 1, d)` with `d`
 * declared `collection` and holding three entries has three elements, as the
 * same `Map` over the dictionary literal has.
 *
 * A source that holds no value yet (a valueless symbol, which cannot be
 * enumerated) does not make the node a set: its kind is not known, and the
 * facts the handlers derive then are the ones that hold for a list. The
 * count of `Join(Range(1, ∞), xs)` stays `∞`, which is true whatever `xs`
 * holds.
 *
 * A `Filter` or a `Dedup` keeps the kind of its source, also when its type
 * says nothing (`any`, the type of `Filter(d, p)` with `d` declared `any`):
 * its kind is then the kind of the value its source holds
 * (`kindFollowsHeldSources`). */
export function producesSet(expr: Expression): boolean {
  if (expr.type.matches(BARE_SET_STRUCTURAL_TYPE)) return true;
  if (!kindFollowsHeldSources(expr) || expr.isIndexedCollection) return false;
  if (producesKeyed(expr)) return false;
  return collectionSourceOperands(expr).some(
    (op) =>
      sourceValueDecidesKind(op) &&
      op.isCollection &&
      op.isEnumerableCollection !== false &&
      op.isIndexedCollection === false &&
      heldKind(op, new Map()) === 'set'
  );
}

setProducesSetHook(producesSet);

/**
 * What a collection holds now: a `set`, a dictionary or a record (`keyed`), a
 * view without positions that can repeat elements (`repeating`: a `Map` over a
 * dictionary), or an `indexed` collection.
 */
type HeldKind = 'set' | 'keyed' | 'repeating' | 'indexed';

/**
 * The kind of the value that the collection `op` holds now.
 *
 * A symbol answers from its value. A view whose type leaves the kind open
 * answers from its sources, with the precedence that `producesSet` states. A
 * collection that is not indexed and has no source of another kind (an
 * operator of the host typed `collection<T>`) counts as a set.
 *
 * `isIndexedCollection` descends through the sources of a view itself, so it
 * is read only where the descent of this function ends: read at each view, it
 * makes a chain of `n` views cost `n` times more.
 *
 * `kinds` holds the kind of each node already visited, so that a shared
 * operand is read once. A node that is being read has the kind `indexed`,
 * which decides nothing, so a cycle of symbols ends.
 */
function heldKind(op: Expression, kinds: Map<Expression, HeldKind>): HeldKind {
  const known = kinds.get(op);
  if (known !== undefined) return known;
  kinds.set(op, 'indexed');
  const kind = computedHeldKind(op, kinds);
  kinds.set(op, kind);
  return kind;
}

/** The body of `heldKind`, for a node that is not visited yet. */
function computedHeldKind(
  op: Expression,
  kinds: Map<Expression, HeldKind>
): HeldKind {
  if (op.type.matches(BARE_SET_STRUCTURAL_TYPE)) return 'set';
  if (
    isRecordShapedType(op.type.type) ||
    op.type.matches(DICTIONARY_SHAPE_TYPE)
  )
    return 'keyed';
  if (isSymbol(op)) {
    const value = op.value;
    if (value !== undefined) return heldKind(value, kinds);
  } else if (sourceValueDecidesKind(op)) {
    const found = new Set<HeldKind>();
    for (const x of collectionSourceOperands(op))
      if (x.isCollection) found.add(heldKind(x, kinds));
    if (found.has('keyed') && adoptsKeyedKind(op)) return 'keyed';
    if (found.has('set')) return 'set';
    if (found.has('keyed') || found.has('repeating')) return 'repeating';
  }
  return op.isIndexedCollection === false ? 'set' : 'indexed';
}

/** Whether `expr` is a view that is keyed when a source is: its elements are
 * the entries of the source. */
function adoptsKeyedKind(expr: Expression): boolean {
  return (
    isFunction(expr, 'Join') ||
    isFunction(expr, 'Append') ||
    isFunction(expr, 'Filter') ||
    isFunction(expr, 'Dedup')
  );
}

/**
 * Whether the kind of `expr` (a set, or a collection of another kind) is not
 * known now, so that `producesSet(expr) === false` does not mean "not a set".
 * An equality test then declines where the two kinds would decide it.
 *
 * The kind is not known for a symbol whose type leaves the kind open
 * (`isKindOpenOperandType`: an abstract collection type, `any`, `unknown`,
 * `value`) and that holds no value yet, or that holds a value whose kind is
 * not known; for another expression of such a type whose kind does not
 * follow its sources (an unresolved call `f(x)`); and for a node whose kind
 * follows its held sources (`kindFollowsHeldSources`) when it is not a set,
 * not keyed and not indexed now, and one of its sources has a kind that is
 * not known, or none of its operands is a source that decides the kind (an
 * unresolved call typed `collection`). With `d` declared `collection` and no
 * value,
 * `Filter(d, p)` is not a set now, but it is one when `d` is later assigned a
 * set, so `Filter(d, p) == Set(6)` stays unevaluated.
 *
 * The kind is not known either for a `Map` over a source that holds a
 * dictionary or a record: it is not a set, but it materializes as one when its
 * elements are distinct, so its comparison with a set is not decided, as for a
 * `Map` over a dictionary literal.
 */
export function collectionKindUnknown(expr: Expression): boolean {
  return collectionKindUnknownAt(expr, 0);
}

function collectionKindUnknownAt(x: Expression, depth: number): boolean {
  // A chain this deep is not decided: declining is the sound answer.
  if (depth > 16) return true;
  if (producesSet(x) || producesKeyed(x)) return false;
  if (isSymbol(x)) {
    if (!isKindOpenOperandType(x.type.type)) return false;
    const value = x.value;
    return value === undefined || collectionKindUnknownAt(value, depth + 1);
  }
  if (!kindFollowsHeldSources(x)) return isKindOpenOperandType(x.type.type);
  if (x.isIndexedCollection === true) return false;
  const sources = collectionSourceOperands(x).filter(sourceValueDecidesKind);
  // No source decides the kind: the node is an unresolved call typed with an
  // abstract collection type (`f(1)` with `f: integer -> collection`), whose
  // value can be a set.
  if (sources.length === 0) return true;
  return sources.some(
    (op) =>
      holdsKeyedValue(op, depth + 1) || collectionKindUnknownAt(op, depth + 1)
  );
}

/** Does this node promise a KEYED collection — a `record` or a `dictionary`?
 *
 * `Join` and `Append` adopt those kinds from an operand exactly as they adopt
 * `set` (`joinResultType`, `appendResultType`), and a keyed collection owes
 * its keys the same distinctness a set owes its elements.
 *
 * A `Join` or an `Append` typed with an ABSTRACT collection type (see
 * `producesSet`) is keyed when one of its abstract-typed sources holds a
 * dictionary or a record now. The node then enumerates merged entries, and
 * its `elttype` handler answers the entry tuple, so that `materialize()`
 * rebuilds a `Dictionary`. Without this, `Join(a, b)` with `a` and `b`
 * declared `collection` and holding dictionaries was a dictionary when
 * evaluated (the evaluation rebuilds the join over the values, whose type is
 * a dictionary), but a `Set` of entry tuples when evaluated with
 * `materialization: true`. The rule reads the held values of `Join` and
 * `Append`, which adopt the kind of their operands, and of `Filter` and
 * `Dedup`, which keep the kind of their source (`kindFollowsHeldSources`).
 * With `d` declared `any` and holding `{a: 1, b: 6}`, `Filter(d, p)` is typed
 * `any`, and it is a dictionary of the kept entries. */
export function producesKeyed(expr: Expression): boolean {
  return producesKeyedAt(expr, 0);
}

/**
 * Whether the kind of `expr` (a list, a set or a dictionary) is the kind of
 * the values its sources hold now, and not the kind its type states: a node
 * typed with an abstract collection type, or a `Filter` or a `Dedup` whose
 * type leaves the kind open (`isKindOpenOperandType`: an abstract
 * collection type, `any`, `unknown` or `value`). The type of `Filter` and
 * `Dedup` echoes the type of the source (`filterResultType`,
 * `dedupResultType`), so a source declared `any` gives a result typed
 * `any`.
 */
function kindFollowsHeldSources(expr: Expression): boolean {
  if (isFunction(expr, 'Filter') || isFunction(expr, 'Dedup'))
    return isKindOpenOperandType(expr.type.type);
  return isAbstractCollectionTypeOf(expr.type.type);
}

/** `producesKeyed` at a depth of the descent through the values of symbols
 * and nested views (see `holdsKeyedValue`). */
function producesKeyedAt(expr: Expression, depth: number): boolean {
  if (
    isRecordShapedType(expr.type.type) ||
    expr.type.matches(DICTIONARY_SHAPE_TYPE)
  )
    return true;
  if (!adoptsKeyedKind(expr) || !kindFollowsHeldSources(expr)) return false;
  return collectionSourceOperands(expr).some(
    (op) => sourceValueDecidesKind(op) && holdsKeyedValue(op, depth + 1)
  );
}

/** Whether `op` holds a keyed collection (a dictionary or a record) now: its
 * type is keyed, or it is a symbol whose value holds one, or it is a `Join`,
 * an `Append`, a `Filter` or a `Dedup` that is keyed by the values its own
 * sources hold. The descent through symbol values and nested views is
 * bounded: a chain deeper
 * than the bound, or a cycle of symbols that hold each other
 * (`a := Append(b, 1)` with `b := a`), answers `false`. */
function holdsKeyedValue(op: Expression, depth: number): boolean {
  if (depth > 16) return false;
  if (isRecordShapedType(op.type.type) || op.type.matches('dictionary<any>'))
    return true;
  if (isSymbol(op)) {
    const value = op.value;
    return value !== undefined && holdsKeyedValue(value, depth + 1);
  }
  return producesKeyedAt(op, depth + 1);
}

/**
 * The cells that an eager broadcast collected into its result list (or into
 * its result tuple, for a map over the components of a tuple), with
 * each finite lazy cell replaced by its listing (`listedLiteralElements`,
 * one budget of `ce.maxCollectionSize` elements for the whole result).
 *
 * The result of a broadcast is a value, as a list literal is. With
 * `f(s) = [q + 1 for q in [1, 2]]`, each cell of `f([0, 1])` is a lazy
 * comprehension. Kept as it is, the result printed as
 * `[Comprehension(…), Comprehension(…)]`; listed, it is `[[2, 3], [2, 3]]`,
 * the value of the literal `[f(0), f(1)]`.
 */
export function listedBroadcastCells(
  ce: ComputeEngine,
  cells: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined
): ReadonlyArray<Expression> {
  return (
    listedLiteralElements(ce, cells, numericApproximation ?? false) ?? cells
  );
}
