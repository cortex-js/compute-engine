import type {
  Expression,
  FunctionInterface,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import {
  isFunction,
  isString,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { withCallableBinding } from '../boxed-expression/binders.js';
import { broadcastableParamSlots } from '../boxed-expression/boxed-function.js';
import { isWalkableFiniteCollection } from '../collection-utils.js';
import { isLibraryOperator } from '../library-shadowing.js';

/**
 * A symbolic operator (`Integrate`, `Limit`, `Series`) computes its formula
 * with the values of the coefficients hidden. A list at a bound or at the
 * point gives a list of closed forms, one for each element, in which a
 * coefficient is still a symbol. When a coefficient is a parameter of the
 * running call that holds a list, element `i` of the result reads element
 * `i` of that list. With `F := (x, p) ↦ ∫₀ˣ p·t² dt`, `F([1, 2], [10, 100])`
 * is `[F(1, 10), F(2, 100)]`. Putting the whole list in each closed form
 * would give a matrix.
 */

/** A lazy collection with more elements is not written out as a list. */
const MAX_PAIRED_ELEMENTS = 10_000;

/** The elements of `value` when it is a list, or a finite indexed collection
 * such as `Range(1, 3)` or the lazy value of a broadcast over a long list. A
 * tuple is a point, not a list. A collection with a count but no computable
 * elements, such as `Linspace(a, 1, 3)`, is not read as an empty list. */
export function listElements(
  value: Expression | undefined
): ReadonlyArray<Expression> | undefined {
  if (value === undefined) return undefined;
  if (isFunction(value, 'List')) return value.ops;
  const count = lazyListCount(value);
  if (count === undefined || count > MAX_PAIRED_ELEMENTS) return undefined;
  return [...value.each()];
}

/** The number of elements of `value` when it is a finite indexed collection
 * other than a written list or a tuple, and its elements can be computed. */
function lazyListCount(value: Expression): number | bigint | undefined {
  return isFunction(value) &&
    value.operator !== 'List' &&
    value.operator !== 'Tuple' &&
    value.isIndexedCollection &&
    isWalkableFiniteCollection(value)
    ? value.count
    : undefined;
}

/** True when `value` is a finite list that `listElements()` does not read
 * because it has too many elements. */
export function isLongList(value: Expression): boolean {
  const count = lazyListCount(value);
  return count !== undefined && count > MAX_PAIRED_ELEMENTS;
}

/** `value`, written as a `List` when it is another collection that
 * `listElements()` reads, such as `Range(1, 3)`. */
export function asWrittenList(ce: ComputeEngine, value: Expression) {
  if (isFunction(value, 'List')) return value;
  const elements = listElements(value);
  return elements === undefined ? value : ce.function('List', elements);
}

/** The node `e` over the operands `ops`, bound to the definition of the
 * operator of `e` (`withCallableBinding()`), with the scope of `e`, in the
 * form of `e`. A rebuild through `ce.function()` alone would look the
 * operator up in the current scope, which can declare another function with
 * that name.
 */
export function rebuildWithBinding(
  ce: ComputeEngine,
  e: Expression,
  ops: ReadonlyArray<Expression>
): Expression {
  const form = e.isCanonical
    ? 'canonical'
    : e.isStructural
      ? 'structural'
      : 'raw';
  return withCallableBinding(e, () =>
    ce.function(e.operator, ops, { form, scope: e.localScope })
  );
}

/** The operators that hold their operands and whose value maps over a list
 * in every operand, or in the operands that the predicate accepts. */
const HELD_MAPPING_OPERATORS = new Map<
  string,
  (e: Expression & FunctionInterface, i: number) => boolean
>([
  ['If', () => true],
  ['Which', () => true],
  ['EvaluateAt', () => true],
  ['Block', (e) => e.ops.length === 1],
  ['Function', (_e, i) => i === 0],
  ['Limits', (_e, i) => i > 0],
  ['Integrate', () => true],
  ['Limit', () => true],
  ['Series', (_e, i) => i === 0 || i === 2],
  ['D', (_e, i) => i === 0],
  // With no index, `Sum(p)` reads the whole list `p`.
  ['Sum', (e) => e.ops.length > 1],
  ['Product', (e) => e.ops.length > 1],
]);

/** True when a list at operand `i` of `e` is mapped: the value of `e` is then
 * the list of its values at the elements. An operator such as `At` or `Max`
 * reads the whole list, and so does a function parameter that is not declared
 * `broadcastable<T>`. */
function mapsOperand(e: Expression & FunctionInterface, i: number): boolean {
  // The value of `(p·t, t)` for one element is one point.
  if (e.operator === 'Tuple') return true;
  const def = e.operatorDefinition;
  if (def === undefined) return false;
  const held = HELD_MAPPING_OPERATORS.get(e.operator);
  if (held !== undefined && isLibraryOperator(e)) return held(e, i);
  return (
    def._mapsEveryOperand ||
    broadcastableParamSlots(def)?.at(i).declared === true
  );
}

/** Whether `value` is the error for lists of different lengths. */
export function isDimensionError(value: Expression): boolean {
  return (
    isFunction(value, 'Error') &&
    isString(value.op1) &&
    value.op1.string === 'incompatible-dimensions'
  );
}

/** The operators that do not read a list as a whole: those that hold a formula and
 * name its variable in another operand, and those that write their operands as
 * elements. */
const FORMULA_OPERATORS = new Set([
  'List',
  'Tuple',
  'Function',
  'Limits',
  'D',
  'Series',
  'Integrate',
  'Limit',
  'Block',
  'JacobianMatrix',
]);

/** True when a library operator of `formula` reads a whole list at a variable of
 * `names`: `Mean(t)`, `Norm(t)`, `t[1]`, `Max(t^2)`. The value of the formula at
 * the list is then not the list of its values at the elements. A function with no
 * definition, or of the program, is not known to read a whole list. */
export function readsListWhole(
  formula: Expression,
  names: ReadonlySet<string>
): boolean {
  if (!isFunction(formula)) return false;
  // `t |> mean` reads as `mean(t)`.
  if (isFunction(formula, 'Pipe') && isLibraryOperator(formula)) {
    let input = formula.op1;
    for (const stage of formula.ops.slice(1)) {
      if (!isSymbol(stage)) break;
      input = formula.engine.function(stage.symbol, [input]);
      if (readsListWhole(input, names)) return true;
    }
  }
  const isKnown =
    isLibraryOperator(formula) &&
    !FORMULA_OPERATORS.has(formula.operator) &&
    formula.operator !== 'Apply' &&
    formula.operator !== 'Pipe' &&
    formula.operator !== 'Derivative';
  return formula.ops.some(
    (op, i) =>
      (isKnown &&
        !mapsOperand(formula, i) &&
        // An index selects an element: `[4, 5, 6][t]`.
        !(formula.operator === 'At' && i > 0) &&
        op.symbols.some((name) => names.has(name))) ||
      readsListWhole(op, names)
  );
}

/** True when the value of `e` is a list or a tuple that `e` writes. The list in
 * `[1, 2][i]` is not such a list: `At` reads it whole. With `tuples` false, only
 * a list counts. */
export function writesList(e: Expression, tuples = true): boolean {
  if (!isFunction(e)) return false;
  if (e.operator === 'List') return true;
  if (e.operator === 'Tuple') return tuples;
  return e.ops.some((op, i) => mapsOperand(e, i) && writesList(op, tuples));
}

/** A formula for one element of the lists that it maps over
 * (`splitLongLists()`). */
export type SplitFormula = {
  /** The formula with a name in the place of each list. */
  element: Expression;
  /** The lists, which have the same number of elements, with their names. */
  lists: ReadonlyArray<{ name: string; list: Expression }>;
};
