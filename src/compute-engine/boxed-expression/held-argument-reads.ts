import type { Expression } from '../global-types.js';

/**
 * The held arguments of the `hold` applications that are running, and how
 * each application is left out of the test of a recursion while its held
 * argument is evaluated.
 *
 * A held argument is an expression of the caller. The body of the hold
 * application evaluates it where the body reads its parameter, inside the
 * application. An application in the argument is an application of the
 * caller, not of the body: `id(id(x + 1))`, with `hold id(e) = e`, is not a
 * recursion of `id`. The test of a recursion with a free symbol
 * (`SymbolicRecursion`, `function-utils.ts`) reads the running applications
 * of each literal: their count, and the call frames of the awaited ones on
 * the context stack. So, while a held argument is evaluated, the test does
 * not see the hold applications that hold it (`readHeldArgument()`,
 * `readHeldArgumentAsync()`).
 *
 * A record is keyed by the held value, not by the parameter, so a read of
 * the value leaves out every hold application that holds the same object. A
 * value that several applications hold is a value that a body forwarded
 * (`r(n - 1, e)`, or `p1(x)` in `hold p3(x) = p1(x)`): the caller's
 * parameter is replaced by its own held value (`heldArgumentValue()`), so the
 * object is the expression of the outermost caller, and none of these
 * applications runs its code. A symbol or a number that two unrelated
 * applications hold has no application in it to count.
 *
 * This module has no dependency, so that `binders.ts`, which evaluates a
 * stored value, and `function-utils.ts`, which applies a literal, both
 * import it.
 */

/** A running hold application that holds a value: how to leave it out of
 * the count of running applications (`suspendCount`, which gives the
 * function that puts it back), and its call frame. */
export type HeldArgumentHolder = {
  suspendCount: () => () => void;
  frame: object;
};

const HELD_ARGUMENTS = new WeakMap<Expression, HeldArgumentHolder[]>();

/** The count of registrations: when it is 0, a read reads no map. */
let registrations = 0;

/**
 * The call frames that the test of a recursion does not see on a context
 * stack: the frames of the hold applications whose held argument the
 * evaluation on that stack reads. A copy of a stack made for a part of the
 * same evaluation (`contextStackLike()`, `evaluation-epoch.ts`) keeps them
 * (`inheritSuspendedFrames()`); the stack of another branch of the
 * evaluation, made from the stack of the caller, does not have them.
 */
const SUSPENDED_FRAMES = new WeakMap<object, ReadonlySet<object>>();

/**
 * Record that a running hold application holds `value`, the value of one of
 * its parameters. Return the function that removes the record, which the
 * application calls when it ends.
 */
export function registerHeldArgument(
  value: Expression,
  holder: HeldArgumentHolder
): () => void {
  let list = HELD_ARGUMENTS.get(value);
  if (list === undefined) HELD_ARGUMENTS.set(value, (list = []));
  list.push(holder);
  registrations += 1;
  return () => {
    const i = list.lastIndexOf(holder);
    if (i < 0) return;
    list.splice(i, 1);
    registrations -= 1;
    if (list.length === 0) HELD_ARGUMENTS.delete(value);
  };
}

/** The call frames of the context stack `stack` that the test of a
 * recursion does not see, or `undefined` when there are none. */
export function suspendedFramesOf(
  stack: object
): ReadonlySet<object> | undefined {
  return SUSPENDED_FRAMES.get(stack);
}

/** Give the stack `to`, a copy of the stack `from` for a part of the same
 * evaluation, the suspended frames of `from`. */
export function inheritSuspendedFrames(from: object, to: object): void {
  const frames = SUSPENDED_FRAMES.get(from);
  if (frames !== undefined) SUSPENDED_FRAMES.set(to, frames);
}

/** The holders of `value`, or `undefined` when `value` is not a held
 * argument of a running hold application. */
function holdersOf(value: Expression): HeldArgumentHolder[] | undefined {
  if (registrations === 0) return undefined;
  const list = HELD_ARGUMENTS.get(value);
  return list === undefined ? undefined : [...list];
}

/** The definitions of the parameters that a hold application bound to a held
 * argument, each with its last held argument, and the held arguments. The
 * entries last as long as their keys: a closure of the body can read the
 * parameter after the call. */
const HELD_PARAMETERS = new WeakMap<object, Expression>();
const HELD_VALUES = new WeakSet<Expression>();

/** Record that a hold application binds the held argument `value` to the
 * parameter whose definition is `parameter`. */
export function markHeldParameter(parameter: object, value: Expression): void {
  HELD_PARAMETERS.set(parameter, value);
  HELD_VALUES.add(value);
}

/** `isHeldParameter()` for the parameter whose definition is `parameter`. */
export function holdsArgumentAsWritten(
  parameter: object,
  value: Expression
): boolean {
  return HELD_VALUES.has(value) && HELD_PARAMETERS.has(parameter);
}

/** The last held argument that a hold application bound to the parameter
 * `sym`, also after the body assigned another value to the parameter. */
export function lastHeldArgument(sym: Expression): Expression | undefined {
  const def = sym.valueDefinition;
  return def === undefined ? undefined : HELD_PARAMETERS.get(def);
}

/**
 * True when `sym` is a parameter of a hold function and `value`, its value,
 * is the argument as written. Both are tested: a body can assign another
 * value to the parameter, and the held argument can be the value of an
 * ordinary parameter that the body passes it to. A symbol that is not bound
 * yet has no definition, and only its value is tested.
 */
export function isHeldParameter(sym: Expression, value: Expression): boolean {
  const def = sym.valueDefinition;
  return (
    HELD_VALUES.has(value) && (def === undefined || HELD_PARAMETERS.has(def))
  );
}

/** Add the frames of `holders` to the suspended frames of `stack`, and give
 * the function that puts back the frames that `stack` had before. */
function suspendFrames(
  stack: object,
  holders: ReadonlyArray<HeldArgumentHolder>
): () => void {
  const before = SUSPENDED_FRAMES.get(stack);
  SUSPENDED_FRAMES.set(
    stack,
    new Set([...(before ?? []), ...holders.map((h) => h.frame)])
  );
  return () => {
    if (before === undefined) SUSPENDED_FRAMES.delete(stack);
    else SUSPENDED_FRAMES.set(stack, before);
  };
}

/**
 * Evaluate `value` with `evaluate`, on the context stack `stack`. When
 * `value` is a held argument of running hold applications, the test of a
 * recursion does not see these applications during the evaluation. The
 * evaluation is synchronous: nothing else runs on `stack` meanwhile, and
 * the frames and counts are put back at its end.
 */
export function readHeldArgument<T>(
  value: Expression,
  stack: object,
  evaluate: () => T
): T {
  const holders = holdersOf(value);
  if (holders === undefined) return evaluate();
  const restoreFrames = suspendFrames(stack, holders);
  const restoreCounts = holders.map((h) => h.suspendCount());
  try {
    return evaluate();
  } finally {
    for (let i = restoreCounts.length - 1; i >= 0; i--) restoreCounts[i]();
    restoreFrames();
  }
}

/**
 * The asynchronous form of `readHeldArgument()`. `stack` is a context stack
 * that the read made for itself: its frames stay suspended, and the copies
 * of it that the evaluation makes have them too. The count of running
 * applications is put back at the end of the synchronous part of
 * `evaluate`, as an awaited application counts itself for that part only.
 */
export function readHeldArgumentAsync<T>(
  value: Expression,
  stack: object,
  evaluate: () => Promise<T>
): Promise<T> {
  const holders = holdersOf(value);
  if (holders === undefined) return evaluate();
  suspendFrames(stack, holders);
  const restoreCounts = holders.map((h) => h.suspendCount());
  try {
    return evaluate();
  } finally {
    for (let i = restoreCounts.length - 1; i >= 0; i--) restoreCounts[i]();
  }
}
