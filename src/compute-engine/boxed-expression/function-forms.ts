import type { Expression } from '../global-types.js';
import { isSubtype } from '../../common/type/subtype.js';
import type { Type } from '../../common/type/types.js';
import { isOperatorDef, isValueDef } from './definition-guards.js';
import { functionLiteralParameterName } from './function-literal.js';
import { isFunction, isSymbol } from './type-guards.js';

/** Whether a function of type `t` takes one required argument, which can be a
 * number: `Ln`, whose base is optional, but not `Power`. */
export function takesOneNumber(t: Readonly<Type> | undefined): boolean {
  if (t === undefined || typeof t === 'string' || t.kind !== 'signature')
    return false;
  if (t.args?.length !== 1 || t.variadicArg) return false;
  const arg = t.args[0].type;
  return (
    arg === 'unknown' ||
    isSubtype('integer', arg) ||
    isSubtype(arg, 'number') ||
    (typeof arg === 'object' && arg.kind === 'broadcastable')
  );
}

/**
 * Whether the operand `f` of `D`, `Integrate`, `Limit`, `Solve` or `NSolve` is a
 * function of one variable, which supplies the variable of the operator: a
 * function literal, the name of a function, or an expression whose value is a
 * function (`Derivative(f)`). `f` can be an operand as written.
 *
 * A name with no definition, and a parameter whose argument is not known yet,
 * is not one: the operator reads it again when it has its value.
 */
export function isUnivariateFunction(f: Expression | undefined): boolean {
  while (isFunction(f, 'Delimiter') && f.nops === 1) f = f.op1;
  if (isFunction(f, 'Function'))
    return (
      f.nops === 2 &&
      !isFunction(f.op2, 'Spread') &&
      functionLiteralParameterName(f.op2) !== '' &&
      (!f.isCanonical || takesOneNumber(f.type.type))
    );
  if (isSymbol(f)) {
    if (f.engine._isShadowedParameter(f.symbol)) return false;
    const def = f.engine.lookupDefinition(f.symbol);
    const operator =
      f.operatorDefinition ?? (isOperatorDef(def) && def.operator);
    if (operator) return takesOneNumber(operator.signature.type);
    const held = f.valueDefinition ?? (isValueDef(def) ? def.value : undefined);
    // A name declared `function` holds a function with a known signature.
    return takesOneNumber(
      held?.type.type === 'function' ? held.value?.type.type : held?.type.type
    );
  }
  if (!isFunction(f)) return false;
  if (f.isCanonical) return takesOneNumber(f.type.type);
  // A call as written has no type yet. The derivative or the antiderivative of
  // a function of one variable is one.
  return (
    (f.operator === 'Derivative' ||
      ((f.operator === 'D' || f.operator === 'Integrate') && f.nops === 1)) &&
    isUnivariateFunction(f.op1)
  );
}
