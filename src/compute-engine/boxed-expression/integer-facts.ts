import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { isFunction, isNumber } from './type-guards.js';

/**
 * `Floor` and `Ceil` of an operand with an integer in it, for a symbolic
 * operand: an integer is its own floor and ceiling (`Floor(a)` for `a` an
 * integer), and an integer term of a sum leaves the rounding
 * (`Floor(x + 1) = Floor(x) + 1`, exact for every real `x`). A sum with
 * only constant terms besides the integers is left to the exact rounding of
 * a constant. `Round` does not take the second rule: its ties go to the
 * even integer (`Round(1/2 + 1)` is 2, `Round(1/2) + 1` is 1).
 */
export function integerPartOfRounding(
  head: 'Floor' | 'Ceil',
  x: Expression
): Expression | undefined {
  if (isNumber(x)) return undefined;
  if (x.isInteger === true) return x;
  if (!isFunction(x, 'Add')) return undefined;
  const integers = x.ops.filter((op) => op.isInteger === true);
  const rest = x.ops.filter((op) => op.isInteger !== true);
  if (integers.length === 0 || rest.length === 0) return undefined;
  const remainder = rest.length === 1 ? rest[0] : x.engine._fn('Add', rest);
  if (remainder.unknowns.length === 0) return undefined;
  return x.engine._fn(head, [remainder]).add(x.engine._fn('Add', integers));
}

/**
 * `Divides(a, a·b)` for integers `a` and `b` of any value: `a` is a factor of
 * the product of integers (`0 | 0` included), and `a | a`. Otherwise
 * `undefined`.
 */
export function dividesByFactor(
  a: Expression,
  b: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (a.isSame(b)) return ce.True;
  if (!isFunction(b, 'Multiply')) return undefined;
  const i = b.ops.findIndex((op) => op.isSame(a));
  if (i < 0) return undefined;
  return b.ops.every((op) => op.isInteger === true) ? ce.True : undefined;
}
