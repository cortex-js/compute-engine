import type { Expression, Scope, SymbolInterface } from '../global-types.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { isFunction, isSymbol } from './type-guards.js';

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

/** A pending formula has no binder scope yet. Its continuation creates a
 * fresh one after the caller has supplied the formula and variable names. The
 * parent of that scope is `written`, by default the scope where the formula was
 * written. */
type BindFormula = (ops: readonly Expression[], written?: Scope) => Expression;
const pending = new WeakMap<Expression, BindFormula>();
const pendingScopes = new WeakSet<Scope>();

export function deferFormula(call: Expression, bind: BindFormula): Expression {
  pending.set(call, bind);
  if (call.localScope) pendingScopes.add(call.localScope);
  return call;
}

/**
 * The scope for the canonical form of a node that is a copy of the one with the
 * scope `scope`: a copy of `scope` when that node is a pending formula, whose
 * scope has no variable, and `scope` otherwise.
 *
 * A pending formula can be in the body of a function. The canonical form of a
 * copy that has its formula declares the variable, and a variable in the scope of
 * the pending formula would bind the name in each later call: the second call of
 * `f(e) = { let L = map(j => D(e, t), 1..oo); L[1] }` would read the `t` of its
 * argument as another name than the variable of the `D`.
 */
export function scopeForCanonicalCopy(scope: Scope): Scope {
  return pendingScopes.has(scope) && scope.bindings.size === 0
    ? { ...scope, bindings: new Map() }
    : scope;
}

export function pendingFormula(expr: Expression): boolean {
  return pending.has(expr);
}

export function formulaBinder(expr: Expression): BindFormula | undefined {
  return pending.get(expr);
}
