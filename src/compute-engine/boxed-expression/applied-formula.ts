import type { Expression, FunctionInterface } from '../global-types.js';
import { functionLiteralParameterName } from './function-literal.js';
import { isFunction, isSymbol } from './type-guards.js';
import { liftIntegrand } from './utils.js';

/**
 * The derivative or the antiderivative of a function, applied to a name, as an
 * operator with its variable: `Apply(D(t ↦ t^3), x)` is `D(x^3, x)`.
 *
 * `undefined` for another expression, and where the two differ: the body has
 * another `x`, or is a name alone that holds a value, which the operator reads.
 */
export function formulaOfApplication(
  expr: Expression
): (Expression & FunctionInterface) | undefined {
  if (!isFunction(expr, 'Apply') || expr.nops !== 2) return undefined;
  const [f, x] = expr.ops;
  if (!isFunction(f) || !isSymbol(x)) return undefined;
  if (f.operator !== 'D' && f.operator !== 'Integrate') return undefined;
  const vars: Expression[] = [];
  let literal: Expression = f;
  for (; isFunction(literal, f.operator) && literal.nops === 1; vars.push(x))
    literal = literal.op1;
  if (!isFunction(literal, 'Function') || literal.nops !== 2) return undefined;
  if (f.operator === 'Integrate' && vars.length !== 1) return undefined;

  // An operand that is held, as an equation of `DSolve`, has no scope
  let body = liftIntegrand(literal);
  if (body === literal) body = literal.op1;
  if (isFunction(body, 'Block')) {
    if (body.nops !== 1 || body.localScope) return undefined;
    body = body.op1;
  }
  const name = functionLiteralParameterName(literal.op2);
  if (isSymbol(body) && body.symbol !== name && body.value) return undefined;
  if (name !== x.symbol) {
    if (body.has(x.symbol)) return undefined;
    body = body.subs({ [name]: x });
  }
  // A mixed partial is one `D`
  const inner = f.operator === 'D' ? formulaOfApplication(body) : undefined;
  const formula = expr.engine.function(f.operator, [
    ...(isFunction(inner, 'D') ? inner.ops : [body]),
    ...vars,
  ]);
  return isFunction(formula, f.operator) ? formula : undefined;
}
