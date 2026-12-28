/**
 * The call frames of the calls that a numeric request made.
 *
 * Under `.N()`, a parameter is bound to the exact value of its written argument
 * when this value costs little (`exactBoundArguments()`, `function-utils.ts`).
 * An exact number that goes through a loop or a recursion can double in size at
 * each step, and a constant that is not a number (`cos(1/3)`) is nested once
 * more at each step. So a value that is stored in one of these frames is
 * rounded when it is large (`roundedWhenLarge()`).
 *
 * A statement of a function can run with no numeric request under `.N()`, so
 * the frame tells it, not the request.
 */

import type { Scope } from '../global-types.js';

const numericFrames = new WeakSet<Scope>();

/** Record that `frame` is the frame of a call made under a numeric request, or
 * made from such a call. */
export function markNumericFrame(frame: Scope): void {
  numericFrames.add(frame);
}

/** The numeric frames in which an `Evaluate` is running, and how many. */
const suspended = new WeakMap<Scope, number>();

/** The numeric frame that contains the scope `from`. The parent of a frame is
 * the scope of the definition, so the walk is short. */
function numericFrameOf(from: Scope | null | undefined): Scope | undefined {
  for (let s = from; s != null; s = s.parent)
    if (numericFrames.has(s)) return s;
  return undefined;
}

/** The operand of an `Evaluate` in the scope `from` is computed exactly, also
 * in a numeric frame: `isNumericFrame()` is false in this frame until the
 * function that this one returns is called. */
export function suspendNumericFrame(
  from: Scope | null | undefined
): () => void {
  const frame = numericFrameOf(from);
  if (frame === undefined) return () => {};
  suspended.set(frame, (suspended.get(frame) ?? 0) + 1);
  return () => suspended.set(frame, suspended.get(frame)! - 1);
}

let roundings = 0;

/** Record that a numeric call rounded an exact value that it stores. */
export function noteRounding(): void {
  roundings += 1;
}

/** A number that changes at each `noteRounding()`. When it is the same before
 * and after an exact call, the value of the call is exact, and the application
 * memo can give it to a call that is not in a numeric frame. */
export function roundingSerial(): number {
  return roundings;
}

/** True when the scope `from` is in a frame that `markNumericFrame()` recorded,
 * and no `Evaluate` is running in this frame. */
export function isNumericFrame(from: Scope | null | undefined): boolean {
  const frame = numericFrameOf(from);
  return frame !== undefined && !suspended.get(frame);
}
