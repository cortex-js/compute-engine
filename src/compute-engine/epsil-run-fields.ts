import type { ComputeEngine as IComputeEngine } from './global-types.js';

// This module imports no engine code: the compiled-code runtime bundles it
// (through `effects-registry.ts`). It reaches the contained runs through
// methods of the engine (`_containmentState()`, `_setContainmentState()`).

/**
 * The fields of the engine that an Epsil run sets for its duration: the
 * batch, the library spelling, the hooks of the statement loop, the debug
 * hooks, the declaration-route marker and the import resolver. Each one is
 * read by engine code that the run reaches (see its documentation in
 * `types-engine.ts`).
 */
const RUN_FIELDS = [
  '_epsilBatchId',
  '_epsilLibraryName',
  '_epsilStatementResultHook',
  '_epsilUndecidedPredicateHook',
  '_epsilStatementTimeLimitMs',
  '_epsilStatementRunner',
  '_epsilStatementCheck',
  '_epsilDebugHooks',
  '_epsilDebugRun',
  '_epsilDeclarationRoute',
  'importResolver',
  '_epsilRunToken',
] as const satisfies ReadonlyArray<keyof IComputeEngine>;

type RunFieldName = (typeof RUN_FIELDS)[number];

/**
 * The state of an Epsil run on an engine: the values of its fields
 * (`RUN_FIELDS`) and the contained runs in progress (`containWrites`).
 *
 * An asynchronous run (`executeEpsilAsync()`, `applyEpsilAsync()`) waits
 * for the evaluation of its statements, and other work can run on the
 * engine meanwhile. So the state of the run is on the engine only during
 * the synchronous parts of the run: the parts of its driver, and the slices
 * of the asynchronous evaluations that it started, which carry it
 * (`AsyncEvaluation.epsilRun`, `runWithEvaluationEffects()`). During a
 * wait, the engine holds the state outside the run.
 */
export type EpsilRunFields = Pick<IComputeEngine, RunFieldName> & {
  containment: readonly object[];
};

type Fields = Pick<IComputeEngine, RunFieldName>;

type Engine = Pick<
  IComputeEngine,
  RunFieldName | '_containmentState' | '_setContainmentState'
>;

/** Copy the field `key` of `from` to `to`. */
function copyField<K extends RunFieldName>(
  to: Fields,
  from: Fields,
  key: K
): void {
  to[key] = from[key];
}

/** The run state on `ce` now. */
export function readEpsilRun(ce: Engine): EpsilRunFields {
  const fields = { containment: ce._containmentState() } as EpsilRunFields;
  for (const key of RUN_FIELDS) copyField(fields, ce, key);
  return fields;
}

/** Put the run state `fields` on `ce`. */
export function writeEpsilRun(ce: Engine, fields: EpsilRunFields): void {
  for (const key of RUN_FIELDS) copyField(ce, fields, key);
  ce._setContainmentState(fields.containment);
}

/**
 * True when `run` is the state of the run whose fields are on `ce` now: the
 * same run token, and the same hooks. A run that starts inside a part of
 * another run (a host handler that calls `executeEpsilAsync()`) installs its
 * own, so an evaluation that it starts does not take the state of the
 * enclosing run (`beginAsyncEvaluation()`).
 */
export function isEpsilRunOn(
  run: EpsilRunFields | undefined,
  ce: Engine
): boolean {
  return (
    run !== undefined &&
    run._epsilRunToken === ce._epsilRunToken &&
    run._epsilStatementResultHook === ce._epsilStatementResultHook &&
    run._epsilDebugHooks === ce._epsilDebugHooks &&
    run._epsilDebugRun === ce._epsilDebugRun
  );
}

/** A new run token, for a driver to put on the engine
 * (`IComputeEngine._epsilRunToken`). */
export function newEpsilRunToken(): { ended: boolean } {
  return { ended: false };
}

/**
 * Record that the run whose token is `token` has ended. An evaluation that
 * the run started and did not await keeps a copy of the state of the run;
 * its later slices no longer put it on the engine (`withEpsilRun()`), so
 * that they do not call the hooks of a run whose result was returned, nor
 * apply its seals. A run nested in it has its own token, and is not ended.
 */
export function endEpsilRun(token: { ended: boolean }): void {
  token.ended = true;
}

/** True when the run whose state is `run` has ended (`endEpsilRun()`). */
function hasEnded(run: EpsilRunFields): boolean {
  return run._epsilRunToken?.ended === true;
}

/**
 * The run state on `ce` when a run is in progress, for an asynchronous
 * evaluation that starts now (`beginAsyncEvaluation()`), or `undefined`
 * outside a run: an evaluation that the host starts outside a run carries
 * no state, and its slices leave the fields of the engine as they are.
 *
 * A run is in progress when a batch is (`executeEpsil()`), when debug
 * hooks are installed, or when the token of an asynchronous run is
 * (`applyEpsilAsync()` runs no batch).
 */
export function captureEpsilRun(ce: Engine): EpsilRunFields | undefined {
  if (
    ce._epsilBatchId === undefined &&
    ce._epsilDebugHooks === undefined &&
    ce._epsilRunToken === undefined
  )
    return undefined;
  return readEpsilRun(ce);
}

/** The run state that a slice has put in place on each engine
 * (`withEpsilRun()`), so that a slice nested in a slice of the same run
 * changes nothing. */
const inPlace = new WeakMap<object, EpsilRunFields>();

/**
 * Run `fn` with the run state `run` on `ce`, and put back the state that
 * was there when it returns or throws. The changes that `fn` makes to the
 * fields are kept in `run`, so that the next slice of the run sees them (a
 * statement of a `Program` sets the declaration-route marker in one slice
 * and restores it in a later one). With `run` `undefined`, already in
 * place, or ended, this is `fn()`.
 */
export function withEpsilRun<T>(
  ce: Engine,
  run: EpsilRunFields | undefined,
  fn: () => T
): T {
  if (run === undefined || inPlace.get(ce) === run || hasEnded(run))
    return fn();
  const outside = readEpsilRun(ce);
  const enclosing = inPlace.get(ce);
  writeEpsilRun(ce, run);
  inPlace.set(ce, run);
  try {
    return fn();
  } finally {
    Object.assign(run, readEpsilRun(ce));
    writeEpsilRun(ce, outside);
    if (enclosing === undefined) inPlace.delete(ce);
    else inPlace.set(ce, enclosing);
  }
}
