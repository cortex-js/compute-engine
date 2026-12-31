/**
 * The standalone runtime for compiled `interval-js` code: rebuild the function
 * of a stored `interval-js` compilation result with no engine behind it, on a
 * page, in a worker or on a server, and run it or broadcast it over a batch.
 * The counterpart of `createJavaScriptRuntime` (`javascript-runtime.ts`) for
 * the interval target; exported from `@cortex-js/compute-engine/interval`. It
 * lives under `compilation/` because `interval/` must not import from
 * `compilation/` (the layering rules of `.oxlintrc.json`), and the broadcast
 * loop is a compilation module.
 *
 * A stored result is plain data: `code`, the optional `preambleOnce` (the
 * constant and condition-variable declarations, evaluated once) and
 * `preamblePerCall` (the definitions evaluated on every call), and the
 * `runtimeVersion` of the interval library the code was compiled against.
 * `load()` refuses a result whose version is not this runtime's, because the
 * code names `_IA` helpers by name and a helper can change between releases.
 */

import {
  IntervalArithmetic,
  INTERVAL_RUNTIME_VERSION,
} from '../interval/index.js';
import {
  isCancellationError,
  processInput,
  processVars,
  freshIntervalValue,
  runIntervalLambda,
} from '../interval/run-support.js';
import {
  broadcastIntervals,
  broadcastIntervalsSlice,
  type BroadcastSlice,
  type IntervalSharedLists,
} from './broadcast.js';
import {
  callSampled,
  mergedRunner,
  pickInputs,
  sampledBatch,
} from './sampled-calls.js';
import type {
  BroadcastInputs,
  BroadcastOptions,
  IntervalValue,
  StoredSampled,
} from './types.js';

/** The fields of an `interval-js` compilation result that the runtime reads. */
export interface StoredIntervalJavaScript {
  runtimeVersion?: string;
  code: string;
  /** The whole preamble, when the result does not split it. */
  preamble?: string;
  preambleOnce?: string;
  preamblePerCall?: string;
  /** The value kind types whose compile contracts the code reads or makes
   * (`CompilationResult.valueKinds`). Code with one cannot be loaded. */
  valueKinds?: string[];
  /** The free variables declared `boolean`
   * (`CompilationResult.booleanInputs`). */
  booleanInputs?: string[];
  /** The free variables that the code reads as lists
   * (`CompilationResult.listInputs`): the shared inputs of a batch. */
  listInputs?: string[];
  /** `'lambda'` when the value of the code is a function, called with its
   * arguments (`CompilationResult.calling`). Absent or `'expression'`: the
   * code is called with a vars object. */
  calling?: 'expression' | 'lambda';
  /** The `sampled` field of the compilation result, which `loadPrepared()`
   * and the batch loaders read. */
  sampled?: StoredSampled;
}

export interface IntervalRuntime {
  /** The version of the interval library this runtime binds as `_IA`. */
  readonly runtimeVersion: string;
  /**
   * Rebuild the function of a stored result. The returned function takes a
   * vars object of `{ lo, hi }` enclosures (a number is a point interval) and
   * gives the `IntervalValue` that the result's own `run()` gives: inputs are
   * converted the same way, the answer is copied so that it shares nothing
   * with the hoisted constants, and an error inside the code answers
   * `{ kind: 'entire' }`, but for the `CancellationError` of the
   * `iterationBudget` limit, which is thrown. For a result with
   * `calling: 'lambda'` (a function-valued expression), it takes the arguments
   * of the function
   * instead, each converted as a variable of a vars object is.
   */
  load: (
    stored: StoredIntervalJavaScript
  ) => (...args: unknown[]) => IntervalValue;
  /**
   * The `prepare()` of a result compiled with the option `sampled`: a
   * function of the inputs that are not sampled, which gives the function of
   * the sampled ones. Throws for another result.
   */
  loadPrepared: (
    stored: StoredIntervalJavaScript
  ) => (
    inputs: Record<string, unknown>
  ) => (sampled: Record<string, unknown>) => IntervalValue;
  /**
   * Rebuild the function of a stored result as a batch evaluator: the
   * `broadcast()` of the result (`compilation/broadcast.ts`), with the same
   * inputs, layouts and `lo, hi, kind` output. A result with
   * `calling: 'lambda'` has no vars object and no `broadcast()`: it throws.
   */
  loadBroadcast: (
    stored: StoredIntervalJavaScript
  ) => (inputs: BroadcastInputs, options?: BroadcastOptions) => Float64Array;
  /**
   * The slice form of `loadBroadcast`: evaluate the cells of `slice` and
   * write them at the start of `out`, three values each, returning the count
   * written (`broadcastIntervalsSlice`). The loop a kernel worker runs for
   * one task.
   */
  loadBroadcastSlice: (
    stored: StoredIntervalJavaScript
  ) => (
    inputs: BroadcastInputs,
    options: BroadcastOptions | undefined,
    out: Float64Array,
    slice: BroadcastSlice
  ) => number;
}

/** The value of `run()` for the raw call `call`. */
function guarded(call: () => unknown): IntervalValue {
  try {
    return freshIntervalValue(call()) as IntervalValue;
  } catch (e) {
    // A `ReferenceError` (the code
    // names something that is not defined, for example a helper that
    // reads a variable from outside its own body) is a defect of the
    // code and is thrown, and so is a cancellation (the `iterationBudget`
    // limit of a `Loop`); any other error answers "cannot bound this"
    // rather than an exception.
    if (e instanceof ReferenceError || isCancellationError(e)) throw e;
    return { kind: 'entire' };
  }
}

/** The maker of the functions of the `sampled` code of `stored`, built at
 * its first call; `undefined` when there is none. */
function sampledMakerOf(
  stored: StoredIntervalJavaScript
): (() => (vars: unknown) => unknown) | undefined {
  const code = stored.sampled?.code;
  if (code === undefined) return undefined;
  let make: (() => (vars: unknown) => unknown) | undefined;
  return () =>
    (make ??= (
      new Function('_IA', `${stored.preambleOnce ?? ''}\nreturn ${code};`) as (
        ia: typeof IntervalArithmetic
      ) => () => (vars: unknown) => unknown
    )(IntervalArithmetic))();
}

/** Build the raw callable of a stored result: the once-only declarations
 * evaluated now, the per-call definitions and the body on every call. */
function rawCallOf(
  stored: StoredIntervalJavaScript
): (vars: unknown) => unknown {
  // The run-time checks of the host values of the inputs of a value kind
  // (the enclosure) are functions of the host that compiled the code, and
  // stored code does not carry them: it would run with no check.
  const kinds = stored.valueKinds;
  if (kinds !== undefined && kinds.length > 0)
    throw new Error(
      `The stored code was compiled with the compile contract of the value kind type ${kinds.map((k) => `\`${k}\``).join(', ')}, whose run-time checks are functions of the host that compiled it: it cannot be loaded. Run it with the \`run()\` of the compilation result.`
    );
  if (stored.runtimeVersion === undefined)
    throw new Error(
      'The stored interval code has no runtimeVersion: it cannot be matched to this runtime'
    );
  if (stored.runtimeVersion !== INTERVAL_RUNTIME_VERSION)
    throw new Error(
      `The interval code was compiled for runtime ${stored.runtimeVersion}, this is runtime ${INTERVAL_RUNTIME_VERSION}`
    );
  const split =
    stored.preambleOnce !== undefined || stored.preamblePerCall !== undefined;
  const once = split ? (stored.preambleOnce ?? '') : '';
  const perCall = split
    ? (stored.preamblePerCall ?? '')
    : (stored.preamble ?? '');
  const stage = new Function(
    '_IA',
    `${once}\nreturn function (_) { ${perCall}${perCall ? ';' : ''} return ${stored.code}; };`
  ) as (ia: typeof IntervalArithmetic) => (vars: unknown) => unknown;
  return stage(IntervalArithmetic);
}

/** The choice of the function of a batch of `stored` (`sampledBatch()`). */
function sampledBatchOf(stored: StoredIntervalJavaScript) {
  const make = sampledMakerOf(stored);
  return make && sampledBatch(stored.sampled!.names, make);
}

/** The `booleanInputs` of a stored result, when it is an array of names
 * (stored data is plain data that a host can change). */
function storedBooleanInputs(
  stored: StoredIntervalJavaScript
): string[] | undefined {
  return storedNames(stored.booleanInputs);
}

/** The shared lists of a batch of a stored result: its `listInputs`, when
 * it is an array of names, converted as `run()` converts a list input. */
function storedSharedLists(
  stored: StoredIntervalJavaScript
): IntervalSharedLists {
  return { lists: storedNames(stored.listInputs), convert: processInput };
}

function storedNames(b: unknown): string[] | undefined {
  return Array.isArray(b) && b.every((n) => typeof n === 'string')
    ? (b as string[])
    : undefined;
}

/** Throw for a stored result whose value is a function: its code is called
 * with the arguments of the function, and a batch has a vars object per
 * cell. */
function refuseLambdaBatch(stored: StoredIntervalJavaScript): void {
  if (stored.calling === 'lambda')
    throw new Error(
      "The stored interval code is a function called with its arguments (`calling: 'lambda'`): it has no batch evaluator. Load it with `load()` and call it."
    );
}

export function createIntervalRuntime(): IntervalRuntime {
  return {
    runtimeVersion: INTERVAL_RUNTIME_VERSION,
    load: (stored) => {
      const raw = rawCallOf(stored);
      if (stored.calling === 'lambda')
        return (...args: unknown[]): IntervalValue =>
          runIntervalLambda(raw, args) as IntervalValue;
      return (vars: unknown): IntervalValue =>
        guarded(() => raw(processVars(vars)));
    },
    loadPrepared: (stored) => {
      const { sampled } = stored;
      if (sampled === undefined || stored.calling === 'lambda')
        throw new Error(
          'The stored interval code was not compiled from an expression with the option `sampled`: load it with `load()`'
        );
      const raw = rawCallOf(stored);
      const make = sampledMakerOf(stored);
      if (make === undefined)
        return mergedRunner(sampled.names, (vars) =>
          guarded(() => raw(processVars(vars)))
        ) as ReturnType<IntervalRuntime['loadPrepared']>;
      const names = new Set(sampled.names);
      const convert = (vars: Record<string, unknown>) =>
        processVars(vars) as Record<string, unknown>;
      return (inputs) => {
        const call = callSampled(
          sampled.names,
          make(),
          convert(pickInputs(inputs, names, true)),
          (given) => convert(pickInputs(given, names, false))
        );
        return (given) => guarded(() => call(given));
      };
    },
    loadBroadcast: (stored) => {
      refuseLambdaBatch(stored);
      const raw = rawCallOf(stored);
      const booleans = storedBooleanInputs(stored);
      const lists = storedSharedLists(stored);
      const prepare = sampledBatchOf(stored);
      return (inputs, options) =>
        broadcastIntervals(raw, inputs, options, booleans, lists, prepare);
    },
    loadBroadcastSlice: (stored) => {
      refuseLambdaBatch(stored);
      const raw = rawCallOf(stored);
      const booleans = storedBooleanInputs(stored);
      const lists = storedSharedLists(stored);
      const prepare = sampledBatchOf(stored);
      return (inputs, options, out, slice) =>
        broadcastIntervalsSlice(
          raw,
          inputs,
          options,
          out,
          slice,
          booleans,
          lists,
          prepare
        );
    },
  };
}
