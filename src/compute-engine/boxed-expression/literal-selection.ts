import type { Expression, FunctionInterface } from '../global-types.js';
import {
  isLibraryOperator,
  shadowsLibraryOperator,
} from '../library-shadowing.js';
import { isLiteralWithSequenceElement } from './listed-element.js';
import { isFunction, isNumber } from './type-guards.js';

/** The slot of a point that each point accessor reads. */
export const POINT_ACCESSOR_SLOT: Record<string, number> = {
  PointX: 0,
  PointY: 1,
  PointZ: 2,
};

/** The containers whose operands are their elements, in order. */
const LITERAL_CONTAINERS = new Set(['Tuple', 'PointList', 'List']);

/** The position that each element selector with no index reads, as `At`
 * reads it: 1-based, and a negative position counts from the end. */
const SELECTOR_POSITION = new Map<string, number>([
  ['First', 1],
  ['Second', 2],
  ['Third', 3],
  ['Last', -1],
]);

/** A `PointList` with a collection component: it zips its components into
 * a list of points (`PointList([a, 2a], 5)` is `[(a, 5), (2a, 5)]`), so its
 * operands are not its elements. */
export function isZippedPointList(expr: Expression): boolean {
  return (
    isFunction(expr, 'PointList') &&
    expr.ops.some((op) => op.type.matches('collection'))
  );
}

function isLiteralContainer(
  expr: Expression
): expr is Expression & FunctionInterface {
  return (
    isFunction(expr) &&
    LITERAL_CONTAINERS.has(expr.operator) &&
    !isZippedPointList(expr)
  );
}

/** The operand at the position `position` (1-based, a negative one counts
 * from the end) of a literal container, or `undefined` when `container` is
 * not one or has no such position. */
function literalContainerElement(
  container: Expression,
  position: number
): Expression | undefined {
  if (!isLiteralContainer(container)) return undefined;
  const k = position > 0 ? position - 1 : container.nops + position;
  if (position === 0 || k < 0 || k >= container.nops) return undefined;
  // A read of the operands of a numeric store would box each number.
  return container._numericStore !== undefined
    ? container.at(k + 1)
    : container.ops[k];
}

/**
 * The operand that an accessor of a literal container selects, or
 * `undefined` when `expr` is not such an accessor: `PointX`, `PointY` or
 * `PointZ` of a `Tuple` or a `PointList`, or `First`, `Second`, `Third`,
 * `Last`, or `At` with literal integer indexes, of a `Tuple`, a `PointList`
 * or a `List`. An index is 1-based, and a negative index counts from the end
 * as `At` reads it. A slot the container does not have (`PointZ` of a
 * 2-point, an index out of range) is `undefined` too.
 *
 * The container can itself be such an accessor: `At(At([[x, y], [x, y]], 1),
 * 2)` selects `y`.
 *
 * A `PointList` is a single point only when no component is a collection;
 * otherwise it zips its components into a list of points (`PointList([a,
 * 2a], 5)` is `[(a, 5), (2a, 5)]`), whose elements are not its operands,
 * and the `At` reads a point while a coordinate accessor reads a column of
 * the shortest zip. The selection of such a `PointList` is `undefined`.
 */
export function selectedOperand(expr: Expression): Expression | undefined {
  if (!isFunction(expr)) return undefined;
  const slot = POINT_ACCESSOR_SLOT[expr.operator];
  const position = SELECTOR_POSITION.get(expr.operator);
  const isAt = expr.operator === 'At' && expr.nops >= 2;
  if (!isAt && (expr.nops !== 1 || (slot ?? position) === undefined))
    return undefined;

  // The caller has checked that `expr` calls the library operator; an
  // accessor inside it can still call a user function of the same name.
  let selected: Expression | undefined = expr.op1;
  if (
    isFunction(selected) &&
    !shadowsLibraryOperator(selected, { calculus: true })
  )
    selected = selectedOperand(selected) ?? selected;

  if (slot !== undefined) {
    if (isFunction(selected, 'List')) return undefined;
    return literalContainerElement(selected, slot + 1);
  }
  if (position !== undefined)
    return literalContainerElement(selected, position);
  for (const index of expr.ops.slice(1)) {
    if (!isNumber(index) || index.im !== 0 || !Number.isInteger(index.re))
      return undefined;
    selected = literalContainerElement(selected, index.re);
    if (selected === undefined) return undefined;
  }
  return selected;
}

/**
 * The value of the selector `expr` rebuilt with the operands `ops`, in which a
 * variable that a value leaves behind (a loop index, a local) was replaced
 * with its value, or `undefined` when the selector must be rebuilt as it is.
 * With `[D([1, r^2][i], r) for i in 1..2]`, the derivative is
 * `At([0, 2r], i)`: the element is `2r` once `i` is 2.
 *
 * The selected element is taken as it is and is not evaluated: a name in it
 * (`r`) is a symbol of the formula, also when the program gives it a value. An
 * index with no name in it (`1 + 1`) is evaluated.
 *
 * The selector stays when the elements are not settled, because a position
 * can then read another element later:
 * - The container reads a name of `shadowed`, the names that the binders around
 *   the selector bind. In `x ↦ At([Tail(x), 7], 2)`, a call can give `x`
 *   several elements.
 * - An element can evaluate to a `Sequence` (`isLiteralWithSequenceElement()`).
 * - The container is a `PointList`, which is a point or a list of points
 *   depending on the values of its components.
 * - The container has an effect: its other elements would not run.
 */
export function selectionOverValues(
  expr: Expression,
  ops: ReadonlyArray<Expression>,
  shadowed: ReadonlySet<string> | undefined
): Expression | undefined {
  if (!isFunction(expr) || !expr.isCanonical || ops.length === 0)
    return undefined;
  const slot = POINT_ACCESSOR_SLOT[expr.operator];
  const position = SELECTOR_POSITION.get(expr.operator);
  const isAt = expr.operator === 'At' && ops.length >= 2;
  if (!isAt && (ops.length !== 1 || (slot ?? position) === undefined))
    return undefined;
  if (ops.every((op, i) => op === expr.ops[i])) return undefined;
  const container = ops[0];
  if (!isFunction(container, 'List') && !isFunction(container, 'Tuple'))
    return undefined;
  if (slot !== undefined && container.operator === 'List') return undefined;
  if (!isLibraryOperator(expr) || !container.isPure) return undefined;
  if (shadowed?.size && container.has([...shadowed])) return undefined;

  const positions: number[] = [];
  if (!isAt) positions.push(slot === undefined ? position! : slot + 1);
  for (const op of isAt ? ops.slice(1) : []) {
    const index =
      !isNumber(op) && op.isPure && op.symbols.length === 0
        ? op.evaluate()
        : op;
    if (!isNumber(index) || index.im !== 0 || !Number.isInteger(index.re))
      return undefined;
    positions.push(index.re);
  }

  let selected: Expression = container;
  for (const [i, k] of positions.entries()) {
    if (!isFunction(selected, 'List') && !isFunction(selected, 'Tuple'))
      return undefined;
    if (isLiteralWithSequenceElement(selected)) return undefined;
    const element = literalContainerElement(selected, k);
    // An absent row has another value than an absent cell of an absent row
    // (`At(m, 3)` is `Missing`, `At(m, 3, 1)` is `NaN`).
    if (element === undefined)
      return slot === undefined && i === positions.length - 1
        ? absentElement(selected, k)
        : undefined;
    selected = element;
  }
  return selected;
}

/** The value of the element `position` that the list `container` does not have:
 * `NaN` when each of its elements is a number, and the value that the
 * evaluation gives when the list is empty or holds written-out lists only. The
 * value for other elements depends on what they are when the selector is
 * evaluated: `undefined`. */
function absentElement(
  container: Expression & FunctionInterface,
  position: number
): Expression | undefined {
  const ce = container.engine;
  if (container.nops > 0) {
    if (
      container._numericStore !== undefined ||
      container.ops.every((op) => op.type.matches('number'))
    )
      return ce.NaN;
    if (!container.ops.every((op) => isFunction(op, 'List'))) return undefined;
  }
  return ce._fn('At', [container, ce.number(position)]).evaluate();
}
