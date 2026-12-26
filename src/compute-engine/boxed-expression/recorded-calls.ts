/**
 * What is known of the operands of a record (`operand-record.ts`), which take
 * the place of the operands as written.
 *
 * A record holds a call of a function when no later operand changed what the
 * call reads. A second evaluation of such an operand gives the value of the
 * first, although a later operand writes a variable.
 *
 * This module imports only types, so that `compare.ts` can use it without an
 * import cycle.
 */

import type { Expression } from '../global-types.js';

/** The value is true for a call with the values of its variables in their
 * place. */
const recordedCalls = new WeakMap<Expression, boolean>();

/** Record the call `op`, a node that only the record of the operands holds: the
 * same call at another place, or in another evaluation, can read other values.
 * `replacesVariables` is true when values are in the place of variables of the
 * call as written. */
export function markRecordedCall(
  op: Expression,
  replacesVariables: boolean
): void {
  recordedCalls.set(op, replacesVariables);
}

/** True for a call that `markRecordedCall()` recorded. */
export function isRecordedCall(op: Expression): boolean {
  return recordedCalls.has(op);
}

/** True for a recorded call with values in the place of variables. It is not a
 * constant expression of the program: as for the call as written, its exact
 * value is computed only when its approximation is near a jump. */
export function replacesVariables(op: Expression): boolean {
  return recordedCalls.get(op) === true;
}

const recordedArguments = new WeakSet<Expression>();

/** Record that `op`, a node that only the record of the operands holds, has the
 * recorded argument of a call in the place of a parameter that is bound to the
 * float of this argument. */
export function markRecordedArgument(op: Expression): void {
  recordedArguments.add(op);
}

/** True for an operand that `markRecordedArgument()` recorded. */
export function hasRecordedArgument(op: Expression): boolean {
  return recordedArguments.has(op);
}
