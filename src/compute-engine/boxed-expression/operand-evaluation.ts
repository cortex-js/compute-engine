import type { Expression, SymbolInterface } from '../global-types.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { isFunction, isNumber, isString, isSymbol } from './type-guards.js';

/** Recognize quotation operators in direct calls and raw std:: calls.
 * Inspect only the head so the arguments remain as written. */
export function quotationOperator(
  x: Expression
): 'Hold' | 'ReleaseHold' | 'Evaluate' | undefined {
  let h = x.operator;
  if (h === 'Apply' && isFunction(x) && isFunction(x.op1, 'Module')) {
    const module = x.op1;
    if (module.nops !== 1 || !isSymbol(module.op1)) return undefined;
    h = module.op1.symbol;
  }
  if (h !== 'Hold' && h !== 'ReleaseHold' && h !== 'Evaluate') return undefined;
  return h !== x.operator || (isFunction(x) && isLibraryOperator(x, h))
    ? h
    : undefined;
}

/** An explicit request at a boundary that accepts computed operands. */
export function isForcedOperand(x: Expression): boolean {
  const h = quotationOperator(x);
  return h === 'ReleaseHold' || h === 'Evaluate';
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

/** A spread explicitly asks for a collection, including in a held list. */
export function isVariableRequest(spec: Expression): boolean {
  return (
    isForcedOperand(spec) ||
    (isFunction(spec, 'Spread') && spec.nops === 1 && isLibraryOperator(spec))
  );
}

/** Validate the supplied data without executing any inserted syntax. */
export function variableNames(
  value: Expression,
  spread: boolean
):
  | { variables: readonly (Expression & SymbolInterface)[] }
  | { error: Expression } {
  if (isFunction(value, 'Error')) return { error: value };
  if (!spread && isSymbol(value)) return { variables: [value] };
  if (
    (isFunction(value, 'List') ||
      isFunction(value, 'Tuple') ||
      isFunction(value, 'Set')) &&
    (spread || value.nops > 0) &&
    value.ops.every((x) => isSymbol(x))
  )
    return { variables: value.ops };
  return { error: value.engine.error('incompatible-type', value.toString()) };
}

/**
 * Whether `x` is a `Symbol` call that computes its name, also when it is
 * qualified (`std::symbol(nm)` is `Apply(Module(Symbol), nm)`). A call whose
 * name is written out with strings and integers is the symbol itself (the
 * canonical form of `Symbol`), and is not one.
 */
export function isComputedNameCall(x: Expression): boolean {
  if (!isFunction(x)) return false;
  const qualified =
    x.operator === 'Apply' &&
    isFunction(x.op1, 'Module') &&
    x.op1.nops === 1 &&
    isSymbol(x.op1.op1) &&
    x.op1.op1.symbol === 'Symbol';
  if (!qualified && !(x.operator === 'Symbol' && isLibraryOperator(x)))
    return false;
  const parts = qualified ? x.ops.slice(1) : x.ops;
  return (
    parts.length > 0 &&
    !parts.every(
      (op) => isString(op) || (isNumber(op) && op.isInteger === true)
    )
  );
}
