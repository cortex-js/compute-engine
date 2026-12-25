import type {
  Expression,
  FunctionInterface,
  OperandDescriptor,
} from '../global-types.js';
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
    !HEADS_WITH_OWN_SPREAD.has(expr.operator) &&
    expr.ops.some(isSpread)
  );
}

/** `holdsSpreadArgument()` for a call known by its operator and the
 * descriptors of its operands. */
export function describesSpreadArgument(
  operator: string,
  operands: ReadonlyArray<OperandDescriptor>
): boolean {
  if (HEADS_WITH_OWN_SPREAD.has(operator)) return false;
  return operands.some((d) => {
    // The type is tested first because it is cheaper than the structure.
    if (d.type !== 'unknown') return false;
    const structure = d.structureOf?.();
    return (
      structure?.kind === 'application' &&
      structure.head === 'Spread' &&
      structure.callee === undefined &&
      structure.children.length === 1
    );
  });
}

/** The operators whose operands the arithmetic around a call reads by
 * position (`isSpreadArithmetic()`). */
const ARITHMETIC_HEADS: ReadonlySet<string> = new Set([
  'Add',
  'Multiply',
  'Subtract',
  'Divide',
  'Power',
  'Root',
]);

/** Whether `expr` is an arithmetic call with a spread argument. The arithmetic
 * around it reads the operands of a sum or a product one by one, and those of
 * a quotient, a power or a root by position. It would take the spread for a
 * term, a factor, a numerator or a base: the spread stands for any number of
 * operands. So `expr` is one term or one factor, and is never replaced by its
 * only operand. */
export function isSpreadArithmetic(expr: Expression): boolean {
  return ARITHMETIC_HEADS.has(expr.operator) && holdsSpreadArgument(expr);
}
