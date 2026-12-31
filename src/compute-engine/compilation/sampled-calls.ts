/**
 * The calls of code compiled with the option `sampled`: a function that
 * keeps the parts that depend on no sampled input is made once for each set
 * of values of the other inputs. The emission is in `ir/sampled.ts`.
 *
 * The runtimes of stored code read this file: it imports types only.
 */

import type { BroadcastFrame } from './broadcast.js';

type Vars = Record<string, unknown>;
type Call = (vars: Vars) => unknown;

/**
 * The function of the sampled inputs, for the values `fixed` of the others.
 * `call` is a function made for these values alone. `sampled` converts the
 * inputs object of one call. One object holds the inputs of every call.
 */
export function callSampled(
  names: readonly string[],
  call: Call,
  fixed: Vars,
  sampled: (given: Vars) => Vars
): Call {
  // An own property for each name, also for `__proto__`.
  const vars: Vars = Object.fromEntries([
    ...Object.entries(fixed),
    ...names.map((name) => [name, undefined] as const),
  ]);
  return (given) => {
    const values = sampled(given);
    for (const name of names) vars[name] = values[name];
    return call(vars);
  };
}

/**
 * `prepare()` for code that keeps no part: each call is one call of `run`
 * with the two inputs objects as one. A sampled input is read from the
 * second one, and an input that both give and that is not sampled from the
 * first one.
 */
export function mergedRunner(
  names: readonly string[],
  run: (vars: Vars) => unknown
): (inputs: Vars) => Call {
  return (inputs) => {
    const fixed = pickInputs(inputs ?? {}, new Set(names), true);
    return (given) => run({ ...given, ...fixed });
  };
}

/** The keys of the inputs object `vars` that are in `names`, or with
 *  `others`, those that are not. */
export function pickInputs(
  vars: Vars,
  names: ReadonlySet<string>,
  others: boolean
): Vars {
  return Object.fromEntries(
    Object.entries(vars).filter(([key]) => names.has(key) !== others)
  );
}

/** The choice of the function of a batch: one made for the batch when its
 *  columns and index axes are sampled inputs, so that the parts that depend
 *  on none are computed once in it; else `undefined`. One function serves
 *  every batch, since the cell loop of a batch is kept by its function. */
export function sampledBatch(
  names: readonly string[],
  make: () => Call
): BroadcastFrame['prepare'] {
  const sampled = new Set(names);
  let current: Call;
  const call: Call = (vars) => current(vars);
  return (shape) => {
    const varies = (_: string, k: number) =>
      shape.arrays[k] !== null || shape.indexes[k];
    if (!shape.names.filter(varies).every((name) => sampled.has(name)))
      return undefined;
    current = make();
    return call;
  };
}

/** The frame `frame` of a batch, and where it gives no function, the one of
 *  `sampledBatch()`. */
export function withSampledBatch(
  frame: BroadcastFrame | undefined,
  prepare: BroadcastFrame['prepare'] | undefined
): BroadcastFrame | undefined {
  if (prepare === undefined) return frame;
  return {
    busy: false,
    source: (shape) => frame?.source(shape),
    prepare: (shape) => frame?.prepare(shape) ?? prepare(shape),
  };
}
