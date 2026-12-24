import type { Expression, FunctionInterface } from '../global-types.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { isFunction } from './type-guards.js';

/** The heads whose `Spread` operands are not the arguments of a call: a
 * collection literal has its own rules (a tuple does not splice into a list),
 * and in a `Function` literal a `Spread` is a rest parameter. */
export const HEADS_WITH_OWN_SPREAD: ReadonlySet<string> = new Set([
  'List',
  'Set',
  'Dictionary',
  'Function',
  'Spread',
]);

/** Whether `x` is a spread argument, `...xs`. */
export function isSpread(x: Expression): x is Expression & FunctionInterface {
  return isFunction(x, 'Spread') && x.nops === 1 && isLibraryOperator(x);
}

/** Whether `expr` is a call with a spread among its arguments. */
export function holdsSpreadArgument(expr: Expression): boolean {
  return (
    isFunction(expr) &&
    expr.ops.some(isSpread) &&
    !HEADS_WITH_OWN_SPREAD.has(expr.operator)
  );
}

/** Whether `expr` is a sum or a product with a spread argument. The arithmetic
 * of a sum or a product around it reads its operands one by one, and would take
 * the spread for a term or a factor: the spread stands for any number of them.
 * So `expr` is one term or one factor, and is never replaced by its only
 * operand. */
export function isSpreadArithmetic(expr: Expression): boolean {
  return (
    (expr.operator === 'Add' || expr.operator === 'Multiply') &&
    holdsSpreadArgument(expr)
  );
}
