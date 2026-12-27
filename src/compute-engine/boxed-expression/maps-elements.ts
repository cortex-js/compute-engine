import { paramAt } from '../../common/type/instantiate.js';
import type { Expression, FunctionInterface } from '../global-types.js';

/** True when the operator of `e` maps over a list at operand `i`: it maps over
 * every operand (`Sin`, `Add`), or its parameter is declared `broadcastable<T>`
 * (the first one of `Round` and of `Mod`). */
export function mapsElementsOf(
  e: Expression & FunctionInterface,
  i: number
): boolean {
  const def = e.operatorDefinition;
  if (def === undefined) return false;
  if (def._mapsEveryOperand === true) return true;
  const t = def.signature?.type;
  if (t === undefined || typeof t === 'string' || t.kind !== 'signature')
    return false;
  const param = paramAt(t, i);
  return (
    param !== undefined &&
    typeof param !== 'string' &&
    param.kind === 'broadcastable'
  );
}
