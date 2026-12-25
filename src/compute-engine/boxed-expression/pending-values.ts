/**
 * The values that an evaluation has computed and holds in no variable: the
 * operands evaluated before the last one, and the elements of the list that a
 * loop goes over.
 *
 * The value of `D(e, v)` in a function with a `bind` parameter `v` is an
 * expression in the variable of the call. When the body then assigns `v`, the
 * value must keep what the variable held until then. The assignment finds here
 * the values that no variable holds (`keepStoredValues()`,
 * `../call-variables.ts`): with
 * `[D(e, v), do { v = 5; 0 }]`, the first element is the derivative at the
 * argument.
 */

import type {
  Expression,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';
import { isLazyCallbackView } from './lazy-view-context.js';
import { isFunction } from './type-guards.js';

type EvalContext = ComputeEngine['_evalContextStack'][number];

/** Values that wait for the end of an operand walk or of a loop. An assignment
 * writes `values` in place, so read a value from it after the walk. */
type PendingValues = {
  values: Expression[];
  /** The positions of the operands that are not evaluated: they stay as
   * written. */
  asWritten?: Set<number>;
  /** When given, the only positions that an assignment can change. */
  open?: Set<number>;
  /** With `open`, the names that no value at these positions has: an assignment
   * of one of them does not read the values again. */
  absent?: Set<string>;
};

/** The number of calls with `bind` parameters that are running, on all engines.
 * No value is recorded when it is 0, so an evaluation with no such call pays
 * one test. */
let runningBindCalls = 0;

/** The values that wait in each frame of the context stack. An asynchronous
 * evaluation has a stack of its own, but shares the frames. */
const pendingValues = new WeakMap<EvalContext, Set<PendingValues>>();

/** Record that a call with `bind` parameters starts. Call `endBindCall()` when
 * it ends, also when it throws. */
export function beginBindCall(): void {
  runningBindCalls += 1;
}

export function endBindCall(): void {
  runningBindCalls -= 1;
}

// The activations of the calls with `bind` parameters.
const bindCalls = new WeakSet<Scope>();

/** Record that `activation` is the one of a call with `bind` parameters. */
export function markBindCall(activation: Scope): void {
  bindCalls.add(activation);
}

/** The activation of the nearest running call with `bind` parameters. */
export function nearestBindCall(ce: ComputeEngine): Scope | undefined {
  if (runningBindCalls === 0) return undefined;
  const stack = ce._evalContextStack;
  for (let i = stack.length - 1; i >= 0; i--)
    if (bindCalls.has(stack[i].lexicalScope)) return stack[i].lexicalScope;
  return undefined;
}

/** True when a call with `bind` parameters is running, so that an assignment
 * can change what a computed value means. */
export function recordsPendingValues(): boolean {
  return runningBindCalls > 0;
}

/**
 * Record `values`, which the caller fills with values as it computes them, in
 * the last frame of `stack`. Returns the function that ends the record, and
 * `undefined` when no call with `bind` parameters is running: nothing is
 * recorded then. An asynchronous handler gives the stack of its evaluation.
 */
export function recordPendingValues(
  ce: ComputeEngine,
  values: Expression[],
  {
    asWritten,
    open,
    stack = ce._evalContextStack,
  }: {
    asWritten?: Set<number>;
    open?: Set<number>;
    stack?: ReadonlyArray<EvalContext>;
  } = {}
): (() => void) | undefined {
  if (runningBindCalls === 0) return undefined;
  const frame = stack[stack.length - 1];
  let waiting = pendingValues.get(frame);
  if (waiting === undefined) pendingValues.set(frame, (waiting = new Set()));
  const entry: PendingValues = { values, asWritten, open };
  const entries = waiting;
  entries.add(entry);
  return () => void entries.delete(entry);
}

/** Replace each value that waits in `frame` by its image under `update`, which
 * changes only a value that has one of `names`. */
export function updatePendingValues(
  frame: EvalContext,
  names: ReadonlyArray<string>,
  update: (value: Expression) => Expression
): void {
  for (const entry of pendingValues.get(frame) ?? []) {
    const { values, asWritten, open } = entry;
    if (open !== undefined) {
      if (names.every((name) => entry.absent?.has(name))) continue;
      const found = new Set<string>();
      let changed = false;
      for (const i of open) {
        const value = update(values[i]);
        if (value !== values[i]) changed = true;
        values[i] = value;
        if (value.symbols.length === 0) open.delete(i);
        else for (const name of names) if (value.has(name)) found.add(name);
      }
      // A new value can have a name that the earlier one did not have.
      if (changed || entry.absent === undefined) entry.absent = new Set();
      for (const name of names) if (!found.has(name)) entry.absent.add(name);
      continue;
    }
    for (let i = 0; i < values.length; i++)
      if (!asWritten?.has(i)) values[i] = update(values[i]);
  }
}

/** `xs.map(f)`, where `f` evaluates an operand: an assignment that a later
 * operand makes finds the values of the earlier ones. The operands for which
 * `isAsWritten` is true are not evaluated, and do not change. */
export function mapToValues(
  ce: ComputeEngine,
  xs: ReadonlyArray<Expression>,
  f: (x: Expression, index: number) => Expression,
  isAsWritten?: (index: number) => boolean
): Expression[] {
  if (runningBindCalls === 0 || xs.length < 2) return xs.map(f);
  const values: Expression[] = [];
  const asWritten = new Set<number>();
  const end = recordPendingValues(ce, values, { asWritten });
  try {
    for (const [i, x] of xs.entries()) {
      if (isAsWritten?.(i)) asWritten.add(i);
      values.push(f(x, i));
    }
  } finally {
    end?.();
  }
  return values;
}

/** True when `value`, an operand, is a lazy collection with a callback or a
 * comprehension. It computes its elements after the assignment, with the value
 * assigned, as in a function with no `bind` parameter. */
export function computesElementsLater(value: Expression): boolean {
  if (!isFunction(value) || !value.isLazyCollection) return false;
  const computes = (x: Expression): boolean =>
    isFunction(x) &&
    (x.isScoped ||
      x.operator === 'Function' ||
      isLazyCallbackView(x) ||
      x.ops.some(computes));
  return computes(value);
}
