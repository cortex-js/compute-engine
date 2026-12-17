import type { Expression } from '../global-types.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { isFunction, isSymbol } from './type-guards.js';

/** An explicit request at a boundary that accepts computed operands. */
export function isForcedOperand(x: Expression): boolean {
  const h = x.operator;
  return (
    (h === 'ReleaseHold' || h === 'Evaluate') &&
    isFunction(x) &&
    isLibraryOperator(x, h)
  );
}

/** Resolve a direct request in the enclosing scope, before binding. */
export function computedSymbol(request: Expression): Expression {
  const value = request.canonical.evaluate();
  if (isSymbol(value) || isFunction(value, 'Error')) return value;
  return value.engine.error('incompatible-type', value.toString());
}

/** Unit syntax denotes units even when the enclosing scope has variables
 * of the same name. Only a computed unit reads that scope. */
export function isLiteralUnitOperand(
  expr: Expression,
  index: number,
  operand: Expression
): boolean {
  switch (expr.operator) {
    case 'Quantity':
    case 'UnitConvert':
      if (index !== 1) return false;
      break;
    case 'IsCompatibleUnit':
    case 'UnitDimension':
      break;
    default:
      return false;
  }
  return isLibraryOperator(expr) && !isForcedOperand(operand);
}
