import type { ComputeEngine, Expression } from '../global-types.js';
import { BoxedFunction } from './boxed-function.js';
import { isFunction, isNumber, isString } from './type-guards.js';

// Only complete values produced by the trusted boundary may cross.
// Never evaluate a caller's expression, including inside a list.
function atom(ce: ComputeEngine, x: Expression) {
  return (
    x.engine === ce &&
    (x === ce.True ||
      x === ce.False ||
      isString(x) ||
      (isNumber(x) && !x.isExact && x.im === 0 && Number.isFinite(x.re)))
  );
}

/** Bind once in the provider engine. The catalog proves the precise
 * operand codecs and excludes list arguments for threaded handlers. */
export function prepareEagerValueCall(
  ce: ComputeEngine,
  name: string,
  arity: number
) {
  const template = new BoxedFunction(ce, name, Array(arity).fill(ce.Zero), {
    canonical: true,
  });
  const definition = template.operatorDefinition;
  if (!definition?.evaluate || definition.lazy)
    throw new TypeError('Expected an eager Core definition.');
  const options = { numericApproximation: true };
  return (values: readonly Expression[]): Expression => {
    if (
      values.length !== arity ||
      values.some(
        (x) =>
          !atom(ce, x) &&
          (definition._mapsEveryOperand ||
            x.engine !== ce ||
            !isFunction(x, 'List') ||
            !x.ops.every((v) => atom(ce, v)))
      )
    )
      throw new TypeError('Expected eager machine values.');
    const call = template._withSameBinding(values, true);
    if (
      !(call instanceof BoxedFunction) ||
      call.operatorDefinition !== definition
    )
      throw new TypeError('The Core definition changed.');
    return ce.withEvaluationContext(options, call._computeValue(options));
  };
}
