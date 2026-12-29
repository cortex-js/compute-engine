import type { Expression, FunctionInterface } from '../global-types.js';

/**
 * The size of the values in a variable that has no value.
 *
 * An operator evaluates its formula once, with no value for its variable `x`, and
 * then computes with the result. In a loop such as `s = s + sin(k*x)/k^2`, the value
 * of `s` is a sum with one more term at each step, so `n` steps take a time of `n^2`.
 * An operator that needs only numbers does not need that sum: it calls the function
 * at each sample, where `s` is a number.
 */

/** The most nodes, in one evaluation, of the values in the variable that symbols get. */
const MAX_OPEN_VALUE_NODES = 1000;

let current: { names: readonly string[]; nodes: number } | undefined;

/** A symbol gets a value that is too large (`checkOpenValue()`). */
class OpenValueTooLarge extends Error {}

/** The value of `run`, an evaluation in which `names` have no value, or `undefined`
 * when the values that symbols get become too large. `run` can stop at any
 * assignment, so it must have no effect. */
export function withSmallOpenValues<T>(
  names: readonly string[],
  run: () => T
): T | undefined {
  const outer = current;
  current = { names: [...(outer?.names ?? []), ...names], nodes: 0 };
  try {
    return run();
  } catch (e) {
    if (!(e instanceof OpenValueTooLarge)) throw e;
    return undefined;
  } finally {
    current = outer;
  }
}

/** Check the value that a symbol gets (`withSmallOpenValues()`). */
export function checkOpenValue(value: Expression | undefined): void {
  if (!current || !value?.has([...current.names])) return;
  const pending: (Expression & Partial<FunctionInterface>)[] = [value];
  while (pending.length > 0) {
    current.nodes += 1;
    if (current.nodes > MAX_OPEN_VALUE_NODES) throw new OpenValueTooLarge();
    pending.push(...(pending.pop()!.ops ?? []));
  }
}
