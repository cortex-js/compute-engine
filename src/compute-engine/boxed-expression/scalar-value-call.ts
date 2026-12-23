import type { ComputeEngine, Expression } from '../global-types.js';
import { BoxedFunction } from './boxed-function.js';
import { isNumber } from './type-guards.js';

/** Bind once in the provider engine. Only machine float atoms cross this
 * entry. Their numeric evaluation is the identity. No source expression,
 * canonical handler, symbol lookup or caller scope participates in a run. */
export function prepareScalarValueCall(
  ce: ComputeEngine,
  name: string,
  arity: number
) {
  const template = new BoxedFunction(ce, name, Array(arity).fill(ce.Zero), {
    canonical: true,
  });
  const definition = template.operatorDefinition;
  if (!definition?.evaluate || definition.lazy || definition._mapsEveryOperand)
    throw new TypeError('Expected an eager Core definition.');
  const options = { numericApproximation: true };
  return (values: readonly Expression[]): Expression => {
    if (
      values.length !== arity ||
      values.some(
        (x) =>
          x.engine !== ce ||
          !isNumber(x) ||
          x.isExact ||
          x.im !== 0 ||
          !Number.isFinite(x.re)
      )
    )
      throw new TypeError('Expected machine float operands.');
    const call = template._withSameBinding(values, true);
    if (
      !(call instanceof BoxedFunction) ||
      call.operatorDefinition !== definition
    )
      throw new TypeError('The Core definition changed.');
    return ce.withEvaluationContext(options, call._computeValue(options));
  };
}
