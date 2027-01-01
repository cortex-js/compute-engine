import type { Expression, FunctionInterface } from '../global-types.js';
import { CancellationError } from '../../common/interruptible.js';
import {
  isDictionary,
  isFunction,
  isNumber,
  isString,
  isSymbol,
} from './type-guards.js';

/**
 * Structural containers whose contents are DATA, not the structure of a
 * failing computation, and which carry NO `collection` handler block (so
 * `isCollectionHead()` cannot derive them from the definition):
 *
 * - `Dictionary` has no operator definition at all — a dictionary literal
 *   canonicalizes to the engine's compact `BoxedDictionary` representation;
 * - `KeyValuePair` canonicalizes to a `Tuple` when both operands are valid, so
 *   the only `KeyValuePair` NODES that survive are the invalid ones — exactly
 *   the case this set has to cover.
 */
const STRUCTURAL_CONTAINERS = new Set(['Dictionary', 'KeyValuePair']);

/**
 * True if `expr`'s head denotes a COLLECTION — a container whose operands are
 * elements, not the structure of a computation.
 *
 * Derived from the DEFINITION (the `collection` handler block the engine uses
 * to decide collection-ness everywhere else), not from a name list; the
 * literal set above only fills in the two structural containers that have no
 * such block. Deliberately NOT `expr.isCollection`, which is `false` for
 * most invalid expressions (all but the literals of
 * `isIterableWithFailedCells()`) — the only case that reaches here.
 *
 * An operator that selects among its operands (`selectsOperands`) is not a
 * collection head, also when it has a `collection` handler block. `If` has
 * one, because a held single-branch `If(c, L)` over a list presents as the
 * collection of its restricted cells. But its operands are a condition and
 * the arms it selects, not elements: an error in an arm that is not selected
 * must not bubble, and an error in the selected arm is the value of the `If`
 * (`defersErrorAbsorption()`). If `If` counted as a collection head, every
 * `If` would keep an error of an operand in place instead:
 * `If(False, 1 + "a", 2)` would stay unevaluated instead of giving `2`, and
 * `Sin(If(False, 1 + "a", 2))` would give the error instead of `sin(2)`.
 */
export function isCollectionHead(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  if (STRUCTURAL_CONTAINERS.has(expr.operator)) return true;
  if (expr.baseDefinition?.collection === undefined) return false;
  return expr.operatorDefinition?.selectsOperands !== true;
}

/**
 * True when `expr` is a `List` or a `Set` literal. Such a literal is a
 * collection that can be iterated also when it holds a failed cell (an
 * element that is, or embeds, an `Error`): the error is a failure of that
 * element, not of the container (`docs/ERROR-MODEL.md` §3). Its count is the
 * number of its operands, and a walk of its elements gives the failed cell as
 * the value of that element. A loop body, a `Map` callback or a comprehension
 * body then receives an `Error` value, and the ordinary error rules apply to
 * what it computes with it.
 *
 * The tree stays invalid (`isValid` is `false`, and `.errors` lists the
 * error), so this is a test of the HEAD only: the caller has already found
 * the tree invalid. A `Tuple` is not included: a tuple is one value (a
 * point). Its coordinates can be read by position; the tuple is not iterable.
 */
export function isIterableWithFailedCells(expr: Expression): boolean {
  return (
    isFunction(expr) && (expr.operator === 'List' || expr.operator === 'Set')
  );
}

/**
 * True when `expr` is an invalid tree that is not a collection value: an
 * operator that reads `expr` as a collection must decline (or keep the error
 * in place), as for any other invalid operand.
 *
 * `false` for a valid tree, for a `List` or `Set` literal that holds a failed
 * cell (`isIterableWithFailedCells()`), and for a collection operator (a view
 * such as `Map`, `Take` or `Reverse`) whose only errors sit in the cells of
 * such literals: these are collections that can be iterated, and their
 * elements give the failed cell as a value.
 */
export function isInvalidNonCollection(expr: Expression): boolean {
  if (expr.isValid || isIterableWithFailedCells(expr) || isDictionary(expr))
    return false;
  return !(isCollectionHead(expr) && failedCellsAreIterable(expr));
}

/**
 * True when a function literal does not run its body for the argument `arg`:
 * an invalid tree that is not a value the body can read.
 *
 * `false` for a valid tree, for a collection value with a failed cell
 * (`isInvalidNonCollection()`), and for a `Dictionary` with a failed entry:
 * its entries are independent of each other, so `d ↦ d["b"]` gives the value
 * of `b` when another entry holds an error. A tuple likewise lets the body
 * read its successful coordinates (`docs/ERROR-MODEL.md` §3).
 */
export function isFrozenArgument(arg: Expression): boolean {
  if (
    isDictionary(arg) ||
    isFunction(arg, 'Dictionary') ||
    isFunction(arg, 'Tuple')
  )
    return false;
  return isInvalidNonCollection(arg);
}

/**
 * True when `expr` is an invalid tree that is not canonical. `.canonical`
 * returns an invalid tree as it is, so an element of a list literal that
 * embeds an error (`[If(0 < x, Error("bad"), 0), 1]`), or an operand that a
 * lazy operator reads, stays in this form.
 *
 * The arithmetic that combines canonical operands cannot read such a tree:
 * the caller keeps the operation as written.
 */
export function isInvalidNonCanonical(expr: Expression): boolean {
  return !expr.isCanonical && !expr.isStructural && !expr.isValid;
}

/**
 * True when every `Error` in the operands of `expr` sits in a cell of a
 * list, set or tuple literal, so that an
 * operator can read such an operand as a collection value: `Length([1, err,
 * 3])` counts it, `Map(f, [1, err, 3])` applies `f` to each cell.
 *
 * An error under a SELECTING operator (`If`, `Which`, `And`, …:
 * `defersErrorAbsorption()`) counts the same way: it is the value of an
 * element only when the selection demands it. So the view
 * `Map(u ↦ If(u = 2, 1/"a", u), Range(1, 5))` is a collection whose second
 * element is the error, as it is when the callback calls a function that
 * fails at run time. Before, such a view was neither a collection nor an
 * error: `Sum` over it answered the view itself, and `Length` stayed
 * unevaluated.
 *
 * Read only when the error walks have found no error that bubbles: the
 * errors that remain are inside collection literals or under a selecting
 * operator. A tuple or dictionary is a value whose part can be read the
 * same way. A malformed `KeyValuePair` keeps the failed value in place.
 *
 * The walk uses an explicit stack and visits a shared operand once: the
 * `canonical` getter calls it on any invalid tree, which can be as deep as the
 * input is long.
 */
export function failedCellsAreIterable(expr: Expression): boolean {
  const seen = new Set<Expression>([expr]);
  const seenInBody = new Set<Expression>();
  const stack: [Expression, boolean][] = [[expr, false]];
  while (stack.length > 0) {
    const [node, inFunction] = stack.pop()!;
    // A callback's body is code. A selection can defer its failure until
    // the callback runs, but an unconditional error in its code, even in a
    // tuple or in the dictionary holding a declaration, prevents binding.
    const body = inFunction || isFunction(node, 'Function');
    const ops = isFunction(node)
      ? node.ops
      : body && isDictionary(node)
        ? node.values
        : undefined;
    if (ops === undefined) return false;
    let found = false;
    for (const op of ops) {
      if (op.isValid) continue;
      found = true;
      if (defersErrorAbsorption(op)) continue;
      if (
        !body &&
        (isIterableWithFailedCells(op) ||
          isDictionary(op) ||
          isFunction(op, 'Dictionary') ||
          isFunction(op, 'Tuple'))
      )
        continue;
      if (
        isFunction(op, 'Error') ||
        (!body && COLLECTION_OPERATORS.has(op.operator))
      )
        return false;
      const visited = body ? seenInBody : seen;
      if (visited.has(op)) continue;
      visited.add(op);
      stack.push([op, body]);
    }
    // An invalid node with no invalid operand has an error of its own.
    if (!found) return false;
  }
  return true;
}

/**
 * True when the `canonical` getter binds the invalid tree `expr`, as it binds
 * a valid one: `expr` is a `List` or `Set` literal that holds a failed cell,
 * a `Tuple` or `Dictionary` with a failed part (the operators that read a part
 * need the bound form, also when the dictionary is an element of a list), or an
 * application whose only errors sit in the cells of such literals. The
 * getter returns any other invalid tree as it is, except a `Program`: it binds
 * an invalid one whatever its errors are, because a statement that fails does
 * not stop the next one.
 */
export function isBoundWithFailedCells(expr: Expression): boolean {
  // Let a raw selector choose its branch and a raw observer inspect its
  // operand before treating an embedded error as the value of the call.
  if (isFunction(expr) && !expr.isCanonical) {
    const def = expr.engine.lookupDefinition(expr.operator);
    if (
      def &&
      'operator' in def &&
      (def.operator.selectsOperands || def.operator.inspectsErrors)
    )
      return true;
  }
  return (
    isIterableWithFailedCells(expr) ||
    isFunction(expr, 'Dictionary') ||
    isFunction(expr, 'Tuple') ||
    failedCellsAreIterable(expr)
  );
}

/**
 * Operators that read only the number of cells of their one operand, never
 * the value of a cell: over a `List` or `Set` literal that holds a failed
 * cell they answer a value (`Length([1, <error>, 3])` is `3`,
 * `docs/ERROR-MODEL.md` §3). `Count` with a predicate applies the predicate
 * to each cell, so only its one-operand form is in this set.
 */
const CELL_COUNT_OPERATORS = new Set(['Length', 'Count', 'IsEmpty']);

/**
 * Whether `x` is a collection view that keeps or drops cells by their
 * position, never by their value: the number of cells of the view does not
 * depend on the value of a failed cell. It is so for a `Join`, a `Map`, and a
 * view whose count follows from the count of its source (`ViewFacts.count`:
 * `Take`, `Reverse`, `Insert`). A view that compares cells to get its cells (`Dedup`, `Union`,
 * `Intersection`, `Difference`, `Sort`, …) or applies a predicate to them
 * (`Filter`) is not one: over a failed cell, its count, and so the
 * value of `Length` over it, can be the error of that cell.
 *
 * `Map` keeps one cell for each cell of a list, but a `Map` over a set
 * removes the duplicate values of the callback, which compares them. So a
 * `Map` is accepted only when the literals under it are lists
 * (`countsCellsWithoutValues()`).
 */
function isPositionalView(x: Expression): boolean {
  if (!isFunction(x)) return false;
  return (
    x.operator === 'Join' ||
    x.operator === 'Map' ||
    x.operatorDefinition?.collection?.view?.count === 'source'
  );
}

/**
 * True when the number of cells of the collection value `expr` does not
 * depend on the value of a failed cell: `expr` is valid, or a `List` or
 * `Set` literal, or a view (`isPositionalView()`) whose operands are such
 * values. When `listsOnly` is true, a `Set` literal gives `false`.
 */
function countsCellsWithoutValues(
  expr: Expression,
  listsOnly = false
): boolean {
  if (expr.isValid) return true;
  if (isIterableWithFailedCells(expr))
    return !listsOnly || expr.operator === 'List';
  if (!isFunction(expr) || !isPositionalView(expr)) return false;
  const lists = listsOnly || expr.operator === 'Map';
  return expr.ops.every((op) => countsCellsWithoutValues(op, lists));
}

/**
 * True when the value of the invalid application `expr` does not depend on
 * the value of a failed cell, so the evaluate handler answers the value it
 * gives over valid cells. The caller has already found that every error of
 * `expr` sits in a cell of a collection value (`failedCellsAreIterable()`).
 *
 * Each invalid operand must be one of:
 * - a collection value that holds a failed cell, read by an operator of
 *   `CELL_COUNT_OPERATORS` with one operand. The value must be a `List` or
 *   `Set` literal, or a view that keeps cells by position
 *   (`countsCellsWithoutValues()`). A view that compares the cells, such as
 *   `Length(Dedup([1, <error>, 3]))`, gives `false`: its count can be the
 *   error of the failed cell;
 * - an application for which this function is `true`, such as the
 *   `Length([1, <error>])` of `Length([1, <error>]) + 1`.
 *
 * An `Error` operand, or an operand under a selecting operator
 * (`defersErrorAbsorption()`), gives `false`. So does an operator that reads
 * the cells (`Sum([1, <error>])`, `First([1, <error>])`): its value can be
 * the error of a failed cell or a valid value, so `type()` in
 * `boxed-function.ts` types it `unknown`, or, for a broadcastable operator
 * whose result is a list (`Sin([1, <error>])`), as the list over the valid
 * cells.
 *
 * The walk uses an explicit stack and visits a shared operand once, as in
 * `failedCellsAreIterable()`: `type` reads it for a tree of any depth.
 */
export function answersWithoutFailedCells(expr: Expression): boolean {
  const seen = new Set<Expression>([expr]);
  const stack: Expression[] = [expr];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (!isFunction(node)) return false;
    const countsCells =
      node.nops === 1 && CELL_COUNT_OPERATORS.has(node.operator);
    for (const op of node.ops) {
      if (op.isValid) continue;
      if (!isInvalidNonCollection(op)) {
        if (!countsCells || !countsCellsWithoutValues(op)) return false;
        continue;
      }
      if (isFunction(op, 'Error') || defersErrorAbsorption(op)) return false;
      if (seen.has(op)) continue;
      seen.add(op);
      stack.push(op);
    }
  }
  return true;
}

/**
 * The error of a failed cell: the first `Error` at any depth of `cell`, or
 * `undefined` when `cell` is valid. An operator that demands the value of a
 * cell (`Sum`, `Max`, `Mean`, `Sort`) answers this error.
 *
 * Unlike `errorValue()`, this walk also goes into collection literals: the
 * cell `[1, <error>]` of the list of lists `[[1, <error>], 2]` gives
 * `<error>`. It never gives the cell itself, so `Mean([[1, <error>], 2])` is
 * the error, not the inner list. An error found by `errorValue()` keeps the
 * breadcrumb that `errorValue()` builds. With `demandedOnly`, an error in
 * a branch awaiting selection does not count as a failure of the cell.
 */
export function failedCellError(
  cell: Expression,
  demandedOnly = false
): Expression | undefined {
  if (cell.isValid) return undefined;
  const err = errorValue(cell);
  if (err !== undefined) return err;
  const parts = isDictionary(cell)
    ? cell.values
    : isFunction(cell) && COLLECTION_OPERATORS.has(cell.operator)
      ? cell.ops
      : undefined;
  if (parts !== undefined) {
    for (const op of parts) {
      const inner = failedCellError(op, demandedOnly);
      if (inner !== undefined) return inner;
    }
  }
  return demandedOnly ? undefined : cell.errors[0];
}

/**
 * The error of the first failed element of the collection `xs` (an element
 * that is, or holds, an `Error`: `failedCellError()`), `undefined` when `xs`
 * has none or cannot be walked, or `'incomplete'` when the walk stopped
 * before the end.
 *
 * An operator whose answer depends on the value of an element that it did
 * not match answers this error when no valid element decides the answer:
 * `Element(2, [1, <error>])` is the error (the failed cell could be `2`),
 * while `Element(1, [1, <error>])` is `True`. On `'incomplete'`, a failed
 * element may come after the elements that were read, so a definite answer
 * such as `False` is not known.
 *
 * Only a finite `xs` that can hold a failed element is walked
 * (`mayHoldFailedElement()`). A `List` or `Set` literal holds its elements
 * in memory and is walked in full. Any other collection (a lazy view) is
 * walked at most `maxCollectionSize` elements, and a walk that reaches that
 * bound or the iteration limit is `'incomplete'`. A collection that cannot
 * hold a failed element (a valid list literal, a `Range`, an `Interval`) is
 * not walked, so an arithmetic membership test such as
 * `Element(0.5, Range(1, 10^6))` stays a test with no walk.
 */
export function firstFailedElementError(
  xs: Expression
): Expression | 'incomplete' | undefined {
  if (!mayHoldFailedElement(xs) || xs.isFiniteCollection !== true)
    return undefined;
  const literal =
    (isFunction(xs, 'List') || isFunction(xs, 'Set')) &&
    xs.isLazyCollection !== true;
  const cap = xs.engine.maxCollectionSize;
  let n = 0;
  try {
    for (const x of xs.each()) {
      const failed = failedCellError(x);
      if (failed !== undefined) return failed;
      if (!literal && ++n >= cap) return 'incomplete';
    }
  } catch (e) {
    if (
      e instanceof CancellationError &&
      e.cause === 'iteration-limit-exceeded'
    )
      return 'incomplete';
    throw e;
  }
  return undefined;
}

/**
 * True when an element of the collection `xs` can be a failed cell:
 *
 * - `xs` is invalid: a `List` or `Set` literal that holds a failed cell, or
 *   a view over one (`Reverse([1, <error>])`);
 * - `xs` is a lazy view that computes its elements by evaluating something
 *   for each element (`Map`, `Filter`, a comprehension: the operators that
 *   set the `elementMemo` flag of their collection handlers), or a view
 *   over one (`Take(Map(h, xs), 2)`). With `h(2)` an error, `Map(h, [1, 2])`
 *   is valid but its second element is that error;
 * - `xs` is a symbol whose value is one of these, or a view over such a
 *   symbol or over a literal that has such a symbol as a cell
 *   (`Reverse([1, s])` with `s` an error): the symbol itself is valid,
 *   whatever its value holds.
 *
 * A view that only reads the elements of valid sources (`Range`,
 * `Interval`, `Take`, `Reverse` over a valid list) cannot. A second walk of
 * an `elementMemo` view reads the memoized elements: it does not apply the
 * function again.
 */
export function mayHoldFailedElement(xs: Expression): boolean {
  return canHoldFailedElement(xs, new Set());
}

/** `mayHoldFailedElement()`. `seen` holds the symbols whose value is being
 * read, so that a value that names its own symbol ends the walk. */
function canHoldFailedElement(xs: Expression, seen: Set<string>): boolean {
  if (!xs.isValid) return true;
  if (isSymbol(xs)) {
    const value = xs.value;
    if (value === undefined || seen.has(xs.symbol)) return false;
    seen.add(xs.symbol);
    return canHoldFailedElement(value, seen);
  }
  if (!isFunction(xs)) return false;
  if (xs.baseDefinition?.collection?.elementMemo === true) return true;
  return xs.ops.some(
    (op) =>
      ((op.isLazyCollection === true || isSymbol(op)) &&
        canHoldFailedElement(op, seen)) ||
      ((isFunction(op, 'List') || isFunction(op, 'Set')) &&
        op._numericStore === undefined &&
        op.ops.some((x) => isSymbol(x) && canHoldFailedElement(x, seen)))
  );
}

/**
 * Collection heads whose contents are DATA, not the structure of a failing
 * computation. `firstEmbeddedError()` does not descend into them, except in the walk
 * `'all'` of a function literal (`literalErrorValue()`).
 *
 * This is deliberately the rung-2 list, NOT `isCollectionHead()`: it governs
 * descent into an APPLICATION's arguments (`f([1, err])`), a landed contract,
 * whereas `isCollectionHead()` governs the rung-3 rule about a node bubbling
 * its OWN operands. The latter is a superset (it also covers `Take`, `Map`, …,
 * which produce collections); widening the descent set would silently change
 * rung-2 behavior.
 */
const COLLECTION_OPERATORS = new Set([
  'List',
  'Set',
  'Tuple',
  'Dictionary',
  'KeyValuePair',
]);

/**
 * True when `expr` is headed by an operator that DECIDES AT EVALUATION which
 * of its held operands to evaluate (`selectsOperands` — `If`, `Which`,
 * `And`/`Or`, `Coalesce`, …).
 *
 * An `Error` inside such a subtree is only POTENTIALLY a failure: it becomes
 * the value of the node when the operator selects that operand, and is dead
 * code when it does not (`docs/ERROR-MODEL.md` §3, the demanded-operands
 * rule). Nothing outside the node can tell which, so the error walks below
 * treat the whole subtree as opaque and let it evaluate; what its evaluation
 * RETURNS is what bubbles.
 *
 * Excluded, matching the absorption rungs in `boxed-function.ts`: an observer
 * (`inspectsErrors`), which is entitled to see the error and answer about it,
 * and a collection head, whose failed cell is frozen in place rather than
 * bubbled at all.
 */
export function defersErrorAbsorption(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  let def = expr.operatorDefinition;
  if (def === undefined && !expr.isCanonical) {
    const binding = expr.engine.lookupDefinition(expr.operator);
    if (binding && 'operator' in binding) def = binding.operator;
  }
  if (def === undefined || def.selectsOperands !== true) return false;
  if (def.inspectsErrors) return false;
  return !isCollectionHead(expr);
}

/**
 * One breadcrumb frame: the error sat in operand `index` (1-based) of an
 * application of `operator`.
 */
export type ErrorFrame = { operator: string; index: number };

/**
 * The error carried by a value, per `docs/LANGUAGE-MODEL.md`:
 *
 * - an `Error`-headed value **is** its own error;
 * - an INVALID value — a frozen tree that *embeds* a validation error, e.g.
 *   the canonical form of `"a" + 1` — yields its **first** embedded `Error`
 *   subexpression;
 * - anything else yields `undefined`.
 *
 * The returned error carries a **breadcrumb** (§2a): the chain of
 * `(operator, operand index)` frames from the failure site outwards, walked
 * here plus the optional `frame` describing the hop that CONSUMED `expr` (the
 * bubbling node itself). Frames already on the error — from an earlier hop —
 * are kept, with the new ones appended (innermost first).
 *
 * **Collections are not descended into.** An error inside a collection
 * literal is an error in one ELEMENT, not a failure of the collection: making
 * `f([1, "a" + 1])` bubble would discard the whole list (and every valid
 * element in it) to report one cell. Such an application reads the cells of
 * a `List` or `Set` literal (`failedCellsAreIterable()`), and freezes over a
 * `Tuple`, `Dictionary` or `KeyValuePair` literal. An invalid non-collection
 * tree (`Error(…) + 1`) still bubbles its first error. This is why the walk
 * here is a bounded mirror of `.errors`
 * (`getSubexpressions('Error')`, which descends everywhere) rather than a
 * call to it.
 *
 * **Selecting subtrees are not descended into either**, at any depth
 * including the root: an error under an `If`/`And`/`Coalesce` may be dead
 * code, and only that node's own evaluation can say
 * (`defersErrorAbsorption`). So `Sin(If(True, 5, <error>))` carries no error
 * value, while the `<error>` that `If(False, 5, <error>)` RETURNS does — it
 * is then an ordinary `Error` value in the operand position, and this walk
 * finds it there.
 *
 * `isValid` is `false` exactly when a tree contains an `Error` node (only
 * `BoxedFunction` overrides it), so the walk runs only on values already known
 * to carry one, and prunes on it at every level.
 *
 * A leaf module (types + type guards only): `boxed-function.ts`,
 * `function-utils.ts` and `library/core.ts` all need it, and it must sit
 * upstream of `function-utils.ts`.
 */
export function errorValue(
  expr: Expression | undefined | null,
  frame?: ErrorFrame
): Expression | undefined {
  if (!expr || expr.isValid) return undefined;
  const path: ErrorFrame[] = [];
  const err = firstEmbeddedError(expr, path, 'demanded');
  if (err === undefined) return undefined;
  // `path` is collected outermost-first on the way down; the breadcrumb reads
  // innermost (failure site) first.
  path.reverse();
  if (frame !== undefined) path.push(frame);
  return withErrorFrames(err, path);
}

/**
 * The first error of the function literal `literal`, with the breadcrumb that
 * `errorValue()` builds, also when the error is under a selecting operator,
 * or `undefined`.
 *
 * A definition reads it. The definition does not evaluate the body, so an
 * error under an `If` does not wait for a selection: the engine refuses to
 * install a body that holds an error (`Invalid function`). For example, the
 * condition `n` of `function h() { while n { break } }`, with `n` a number,
 * holds the `incompatible-type` error that the static check put in place,
 * under the `If` of the loop.
 *
 * For the same reason, the walk descends into a collection literal
 * (`[1, if n { 1 } else { 2 }]`), which `errorValue()` does not.
 */
export function literalErrorValue(
  literal: Expression,
  frame: ErrorFrame
): Expression | undefined {
  if (literal.isValid) return undefined;
  const path: ErrorFrame[] = [];
  const err = firstEmbeddedError(literal, path, 'all');
  if (err === undefined) return undefined;
  path.reverse();
  path.push(frame);
  return withErrorFrames(err, path);
}

/**
 * The `Error` node that `errorValue(expr)` reads, as it is in the tree of
 * `expr`, with no breadcrumb frame added, or `undefined` when `errorValue()`
 * gives `undefined`. A caller uses it to find the record of the evaluation
 * that returned this node (`errorEvaluatedFrom` in `boxed-function.ts`): the
 * error that `errorValue()` returns is a new node when it adds a frame.
 */
export function embeddedErrorNode(
  expr: Expression | undefined | null
): Expression | undefined {
  if (!expr || expr.isValid) return undefined;
  return firstEmbeddedError(expr, [], 'demanded');
}

/**
 * The error `expr` MIGHT answer with once every selecting operator inside it
 * has decided — the answer `errorValue()` would give if the
 * demanded-operands rule did not exist.
 *
 * Its first use is to tell the two reasons `errorValue()` can decline apart.
 * That happens both for a tree whose errors are all under selecting heads
 * (where the node must be EVALUATED, because a selection may still demand the
 * failing operand) and for a tree whose errors are all inside collection
 * literals (where the node freezes with the failed cell in place). This walk
 * answers only the first of those, so the caller can pick the right one.
 *
 * Its second use is to locate the operand a returned error came from, for the
 * breadcrumb: the operand still holds the error as authored, whereas the copy
 * the handler returned may have grown frames on its way out.
 *
 * No breadcrumb is built here — the frames a caller wants are the ones on the
 * RETURNED error, not the ones this walk happens to cross.
 */
export function potentialErrorValue(expr: Expression): Expression | undefined {
  if (expr.isValid) return undefined;
  return firstEmbeddedError(expr, [], 'potential');
}

/** The first `Error` node in `expr`. With `walk` `'demanded'`, the walk does
 * not descend into a collection value, nor into a subtree whose evaluation
 * decides for itself whether that error is demanded
 * (`defersErrorAbsorption`); with `'potential'`, it descends into such a
 * subtree; with `'all'`, it descends into every operand. `path` accumulates
 * the frames traversed to reach it, outermost first. */
function firstEmbeddedError(
  expr: Expression,
  path: ErrorFrame[],
  walk: 'demanded' | 'potential' | 'all'
): Expression | undefined {
  // The `Error` test comes first: a selecting operator that RETURNS the error
  // of an operand it demanded is answering with an error value, not hiding
  // one, and that value must be seen even though its own head defers.
  if (isFunction(expr, 'Error')) return expr;
  if (!isFunction(expr)) return undefined;
  if (walk !== 'all' && COLLECTION_OPERATORS.has(expr.operator))
    return undefined;
  if (walk === 'demanded' && defersErrorAbsorption(expr)) return undefined;
  const ops = expr.ops;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op === undefined || op.isValid) continue;
    path.push({ operator: expr.operator, index: i + 1 });
    const err = firstEmbeddedError(op, path, walk);
    if (err !== undefined) return err;
    path.pop();
  }
  return undefined;
}

/**
 * The error that `errorValue()` would give for `expr` if each node for which
 * `errorOf` gives an error were replaced by that error, or `undefined`.
 *
 * `expr` is a valid tree. A node of it can stand for an error that the tree
 * does not hold yet: a call that was valid when it was boxed and that the
 * same boxing refuses now. The caller finds, with this function, whether
 * such an error would be the value of `expr`, without building the tree
 * that holds the error.
 *
 * The walk is the walk that `errorValue()` makes (`firstEmbeddedError()`
 * with selecting subtrees skipped), and the two must follow the same rule:
 * the first such node in operand order, not below a collection literal
 * (`COLLECTION_OPERATORS`) and not below a selecting operator
 * (`defersErrorAbsorption()`), where the error can be in an operand that is
 * not demanded. The error gets the breadcrumb frames from the node up to
 * `expr`, innermost first.
 *
 * This walk cannot prune on `isValid`, so it visits each node of `expr`
 * once: it uses an explicit stack, because a valid tree can be as deep as
 * its input is long, and a shared subtree is visited only on the first path
 * that reaches it. The answer for a subtree does not depend on the path.
 */
export function errorValueWhere(
  expr: Expression,
  errorOf: (node: Expression) => Expression | undefined
): Expression | undefined {
  type Entry = {
    node: Expression;
    parent: Entry | undefined;
    index: number;
  };
  const visited = new Set<Expression>();
  const stack: Entry[] = [{ node: expr, parent: undefined, index: 0 }];
  while (stack.length > 0) {
    const entry = stack.pop()!;
    const node = entry.node;
    if (!isFunction(node) || visited.has(node)) continue;
    visited.add(node);
    const err = errorOf(node);
    if (err !== undefined) {
      const frames: ErrorFrame[] = [];
      for (let e = entry; e.parent !== undefined; e = e.parent)
        frames.push({ operator: e.parent.node.operator, index: e.index });
      return withErrorFrames(err, frames);
    }
    if (COLLECTION_OPERATORS.has(node.operator)) continue;
    if (defersErrorAbsorption(node)) continue;
    // The operands are pushed last to first, so that they are popped, and
    // visited, in operand order.
    const ops = node.ops;
    for (let i = ops.length - 1; i >= 0; i--)
      stack.push({ node: ops[i], parent: entry, index: i + 1 });
  }
  return undefined;
}

//
// ─── Breadcrumb (design §2a) ──────────────────────────────────────────────
//
// `["Error", code, where?, ["ErrorTrace", ["ErrorFrame", "'Add'", 2], …]]`
//
// The trace is the LAST operand and is identified by its `ErrorTrace` HEAD,
// never by position: an `Error` without a breadcrumb keeps its historical
// 1- and 2-operand shape byte for byte. Read `where` with `errorWhere()`.
//

/** The `ErrorTrace` operand of an `Error` value, if it carries one. */
export function errorTrace(
  err: Expression
): (Expression & FunctionInterface) | undefined {
  if (!isFunction(err, 'Error')) return undefined;
  const last = err.ops[err.nops - 1];
  return isFunction(last, 'ErrorTrace') ? last : undefined;
}

/** The breadcrumb frames of an `Error` value, innermost (failure site) first. */
export function errorFrames(err: Expression): ErrorFrame[] {
  const trace = errorTrace(err);
  if (trace === undefined) return [];
  const frames: ErrorFrame[] = [];
  for (const f of trace.ops) {
    if (!isFunction(f, 'ErrorFrame')) continue;
    const operator = isString(f.op1) ? f.op1.string : undefined;
    const index = isNumber(f.op2) ? f.op2.re : undefined;
    if (
      operator === undefined ||
      index === undefined ||
      !Number.isFinite(index)
    )
      continue;
    frames.push({ operator, index });
  }
  return frames;
}

/** The `Error` operands that are not the breadcrumb — `[code]` or
 * `[code, where]`, i.e. the historical shape. */
export function errorOpsWithoutTrace(
  err: Expression
): ReadonlyArray<Expression> {
  if (!isFunction(err)) return [];
  const ops = err.ops;
  if (ops.length === 0) return ops;
  const last = ops[ops.length - 1];
  return isFunction(last, 'ErrorTrace') ? ops.slice(0, -1) : ops;
}

/** The context/location operand of an `Error` (`["Error", code, where]`),
 * skipping a breadcrumb that may occupy the same position. */
export function errorWhere(err: Expression): Expression | undefined {
  return errorOpsWithoutTrace(err)[1];
}

/**
 * The errors that an `evaluate` handler made for its own node with the frame
 * of that node already in the breadcrumb, each mapped to that node.
 *
 * The evaluation of a SELECTING operator (`If`, `Which`, `And`, …) adds a
 * frame to an `Error` that its handler returns (`_resultError()` in
 * `boxed-function.ts`): it looks for the operand whose evaluation returned
 * the error, then for the operand that holds it, and when neither is found,
 * it records operand 1. That is wrong for an error
 * that the handler made about another operand and that already names it, such
 * as the `unexpected-argument` error of {@link surplusOperandError}. A handler
 * records such an error here with its own node, and the evaluation of that
 * node then adds no frame. The record is for one node only: when the error
 * goes up through an enclosing node (an `If` in the condition of another
 * `If`), the enclosing node is a different node and adds its frame as usual.
 * The map holds its keys weakly, so a record goes away with its error.
 */
const errorsFramedByNode = new WeakMap<Expression, Expression>();

/** Record that `err`, an error that the `evaluate` handler of `node` made,
 * already has the frame of `node` in its breadcrumb. See
 * {@link errorsFramedByNode}. */
export function markErrorFramedByNode(err: Expression, node: Expression): void {
  errorsFramedByNode.set(err, node);
}

/** True if the `evaluate` handler of `node` made `err` with the frame of
 * `node` already in its breadcrumb ({@link markErrorFramedByNode}). The
 * evaluation of `node` must then not add another frame. */
export function isErrorFramedByNode(
  err: Expression,
  node: Expression
): boolean {
  return errorsFramedByNode.get(err) === node;
}

/**
 * The errors that the `evaluate` handler of a lazy operator made for the
 * value of one of its operands, each mapped to that operand as written.
 *
 * The handler of `Add` or `Multiply` evaluates its operands itself. When an
 * operand evaluates to a valid value of the wrong type, the handler returns
 * a type error that names that value, and the error has no breadcrumb:
 * `w[1]·Cos(x)` with `w = ["a"]` gives the error "expected `number`, got
 * `string`" with the value `"a"`. Only the handler knows which operand gave
 * the value. It records the operand here ({@link recordRefusedOperand}),
 * and the evaluation of the node then adds the frame of that operand
 * (`_operandValueTypeError()` in `boxed-function.ts`).
 *
 * The map holds its keys weakly, so a record goes away with its error.
 */
const refusedOperands = new WeakMap<Expression, Expression>();

/**
 * Record the operand of `ops` whose value the error `result` names, and
 * return `result`. `ops` are the operands of the node as written, and
 * `evaluated` holds the value of each operand, in the same order. See
 * {@link refusedOperands}.
 *
 * Nothing is recorded when `result` is not an `Error` without breadcrumb,
 * when `result` is the value of an operand (an error that an operand
 * returned, which the handler passed through), when no value is the value
 * that the error names, or when the operand with that value is its own
 * value. The value is found by identity first, then by `isSame()`. When
 * several operands have the value, the first one is recorded: the handler
 * checks the operands in order.
 */
export function recordRefusedOperand(
  result: Expression | undefined,
  ops: ReadonlyArray<Expression>,
  evaluated: ReadonlyArray<Expression>
): Expression | undefined {
  if (
    result === undefined ||
    !isFunction(result, 'Error') ||
    ops.length !== evaluated.length ||
    evaluated.includes(result) ||
    errorTrace(result) !== undefined
  )
    return result;
  const where = errorWhere(result);
  if (where === undefined) return result;
  let index = evaluated.indexOf(where);
  if (index < 0) index = evaluated.findIndex((x) => x.isSame(where));
  if (index < 0) return result;
  // An operand that is its own value, such as the string `"a"`, is not
  // recorded. Canonicalization refuses such an operand in a sum or product
  // as written (`1 + "a"`), so the node is one that the evaluation built,
  // such as one cell `y·"a"` of the product `y·["a", 1]`. A frame for the
  // operand of such a node would count operands that were not written.
  const operand = ops[index];
  if (operand === evaluated[index] || operand.isSame(evaluated[index]))
    return result;
  refusedOperands.set(result, operand);
  return result;
}

/** The operand, as written, whose value the error `err` names, when the
 * handler that made `err` recorded it ({@link recordRefusedOperand}). */
export function refusedOperand(err: Expression): Expression | undefined {
  return refusedOperands.get(err);
}

/**
 * The error for the first surplus operand of a call to a built-in operator
 * whose `evaluate` handler reads at most `max` operands, or `undefined` for
 * a call with `max` operands or fewer.
 *
 * Some `canonical` handlers build the call with `engine._fn`, which does no
 * arity check, and keep every operand. `Numerator`, `Denominator` and
 * `NumeratorDenominator` (one operand) keep them on purpose: a user
 * definition that extends one of them with options reads the extra operands
 * in its own handler (issue #442). `If` (at most three operands) does the
 * same. The built-in `evaluate` handler refuses the call the way a declared
 * function refuses a surplus argument: the `unexpected-argument` error names
 * the first surplus operand and carries the frame of the operator at that
 * operand's 1-based position.
 *
 * `node` is the node that is evaluated (the `expression` option of the
 * handler). The error is recorded with it ({@link markErrorFramedByNode}),
 * so that the evaluation of a selecting operator such as `If` does not add a
 * second frame, for operand 1, to an error that already names its operand.
 */
export function surplusOperandError(
  ce: Expression['engine'],
  operator: string,
  ops: ReadonlyArray<Expression>,
  node: Expression | undefined,
  max = 1
): Expression | undefined {
  if (ops.length <= max) return undefined;
  const err = withErrorFrames(
    ce.error('unexpected-argument', ops[max].toString()),
    [{ operator, index: max + 1 }]
  );
  if (node !== undefined) markErrorFramedByNode(err, node);
  return err;
}

/** `err` with `frames` appended to its breadcrumb (a no-op for an empty
 * chain). The historical operands are preserved untouched. */
export function withErrorFrames(
  err: Expression,
  frames: ReadonlyArray<ErrorFrame>
): Expression {
  if (frames.length === 0) return err;
  if (!isFunction(err, 'Error')) return err;
  const ce = err.engine;
  const trace = errorTrace(err);
  const items = [
    ...(trace?.ops ?? []),
    ...frames.map((f) =>
      ce._fn('ErrorFrame', [ce.string(f.operator), ce.number(f.index)], {
        canonical: false,
      })
    ),
  ];
  // `Error` holds its operands raw (see `box.ts`), so the trace is built
  // non-canonically — `ErrorTrace`/`ErrorFrame` are pure data heads with no
  // operator definition.
  return ce._fn('Error', [
    ...errorOpsWithoutTrace(err),
    ce._fn('ErrorTrace', items, { canonical: false }),
  ]);
}

//
// ─── Element-wise (broadcast) context ─────────────────────────────────────
//
// A user function maps over an indexed collection argument at a parameter
// declared `broadcastable<T>`. When an element fails, its error would read
// as a bare error with no hint that a broadcast was in flight. The context
// is recorded as an extra entry in the
// SAME `ErrorTrace` breadcrumb (§2a):
//
//   ["ErrorBroadcast", "'skipWs'", index, length]
//
// A distinct head — not `ErrorFrame`, whose index means an ARGUMENT position.
// Readers that only understand `ErrorFrame` skip it, so an error that never
// went through a broadcast keeps its historical shape byte for byte.
//

/**
 * One breadcrumb entry recording an ELEMENT-WISE application: the failure
 * happened while `operator` was broadcast over a collection of `length`
 * elements, at 1-based element `index` (collections are 1-indexed).
 */
export type BroadcastFrame = {
  operator: string;
  index: number;
  length: number;
};

/** A human-readable rendering of a broadcast breadcrumb entry. Also used for
 * the message of an error THROWN out of an element evaluation, which never
 * becomes an `Error` value and so cannot carry a breadcrumb. */
export function broadcastContextMessage(
  operator: string,
  length: number | undefined,
  index?: number
): string {
  const over =
    length === undefined
      ? ''
      : ` over ${length} element${length === 1 ? '' : 's'}`;
  const at = index === undefined ? '' : ` (element ${index})`;
  // A frame recorded by `Apply` comes from an anonymous function literal
  // (`Apply(x ↦ √x, list)`, or the pipe `list |> x => sqrt(x)`): the user
  // never wrote `Apply`, so the literal is named by what it is.
  const applied =
    operator === 'Apply' ? 'the function literal' : `\`${operator}\``;
  return `while applying ${applied} element-wise${over}${at}`;
}

/** The broadcast entries of an `Error` value's breadcrumb, outermost
 * broadcast last. Empty for an error that never went through one. */
export function broadcastFrames(err: Expression): BroadcastFrame[] {
  const trace = errorTrace(err);
  if (trace === undefined) return [];
  const frames: BroadcastFrame[] = [];
  for (const f of trace.ops) {
    if (!isFunction(f, 'ErrorBroadcast')) continue;
    const operator = isString(f.op1) ? f.op1.string : undefined;
    const index = isNumber(f.op2) ? f.op2.re : undefined;
    const length = isNumber(f.ops[2]) ? f.ops[2].re : undefined;
    if (
      operator === undefined ||
      !Number.isFinite(index) ||
      !Number.isFinite(length)
    )
      continue;
    frames.push({ operator, index: index!, length: length! });
  }
  return frames;
}

/**
 * `expr` with `frame` recorded on the `Error` value(s) it carries.
 *
 * Only the invalid spine is rebuilt — `isValid` prunes at every level, and a
 * valid `expr` is returned untouched — so a successful element pays nothing
 * beyond the `isValid` test the surrounding `List` performs anyway. As in
 * `firstEmbeddedError()`, collection literals are not descended into: an error
 * in a nested collection belongs to an inner element (and an inner broadcast
 * has already annotated it).
 *
 * The VALUE is unchanged: an error element stays an error element with the
 * same code and `where`; only the breadcrumb grows.
 */
export function withBroadcastFrame(
  expr: Expression,
  frame: BroadcastFrame
): Expression {
  if (expr.isValid) return expr;
  if (isFunction(expr, 'Error')) return withBroadcastTrace(expr, frame);
  if (!isFunction(expr) || COLLECTION_OPERATORS.has(expr.operator)) return expr;
  let changed = false;
  const ops = expr.ops.map((op) => {
    if (op.isValid) return op;
    const rewritten = withBroadcastFrame(op, frame);
    if (rewritten !== op) changed = true;
    return rewritten;
  });
  if (!changed) return expr;
  // Rebuilt non-canonically: this is a frozen invalid tree, and
  // re-canonicalizing it would re-run validation on the error it carries.
  return expr.engine._fn(expr.operator, ops, { canonical: false });
}

/** `err` with a broadcast entry appended to its breadcrumb. */
function withBroadcastTrace(
  err: Expression,
  frame: BroadcastFrame
): Expression {
  const ce = err.engine;
  const trace = errorTrace(err);
  const items = [
    ...(trace?.ops ?? []),
    ce._fn(
      'ErrorBroadcast',
      [
        ce.string(frame.operator),
        ce.number(frame.index),
        ce.number(frame.length),
      ],
      { canonical: false }
    ),
  ];
  return ce._fn('Error', [
    ...errorOpsWithoutTrace(err),
    ce._fn('ErrorTrace', items, { canonical: false }),
  ]);
}
