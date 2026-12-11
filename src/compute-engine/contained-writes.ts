import type {
  BoxedDefinition,
  ComputeEngine as IComputeEngine,
  Expression,
  Scope,
} from './global-types.js';
import {
  activationMadeIn,
  activationValuesOf,
  beginActivationRun,
  endActivationRun,
  isActivatedDefinition,
} from './boxed-expression/ambient-chain.js';

/**
 * Contained runs: a run of a program that may read the scopes around it and
 * may not write them (`ExecuteEpsilOptions.containWrites`).
 *
 * While a contained run is active on an engine, a write is allowed only in
 * what the run owns: the scope of the run and the scopes under it, the
 * activations (the locals of a call, a block or a loop) made during the run,
 * and the arrays and objects constructed during the run. Every other write
 * is refused with a `ContainedWriteError` before it changes anything:
 *
 * - an assignment, an `AddTo`, a function clause or a declaration of a name
 *   whose binding, found from the current scope outward, is held by a scope
 *   around the scope of the run (its parent, the parent of its parent, ...,
 *   the system scope), or by an activation made before the run (the locals
 *   that a closure made before the run keeps);
 * - a declaration of a type or a protocol whose scope is outside the run
 *   (a type or a protocol of the scope of the run, or of a scope under it,
 *   is the run's own: no other scope resolves through it), a conformance
 *   whose edge would be held by a record that the run does not own, and a
 *   value kind, which writes a registry of the engine;
 * - a store into a cell of an array or a field of an object that was
 *   constructed before the run started.
 *
 * A `Program` makes the error value
 * `["Error", ["ErrorCode", "write-outside-run", name]]` from it.
 *
 * See `docs/SCOPING-MODEL.md`, "Contained runs".
 */

/** A contained run in progress. */
type Containment = {
  /** The mark of the run on the activations made while it is in progress:
   * an empty object, so that an activation that outlives the run keeps
   * none of its scopes. */
  token: object;
  /** The scope of the run. */
  scope: Scope;
  /** The scopes around the scope of the run. */
  sealed: ReadonlySet<Scope>;
  /** The construction serial of the first array or object of the run: an
   * array or an object with a smaller serial existed before the run. */
  firstSerial: number;
  /** The construction serials, `[from, to)`, of the arrays and objects
   * that other work made while the run waited
   * (`setContainmentState()`): they are outside the run. */
  outside: [from: number, to: number][];
  /** The next construction serial when the run last took its seals off
   * the engine, while it waits; `undefined` while it is on the engine. */
  offAt: number | undefined;
};

/** The contained runs in progress on each engine, in the order they
 * started. A write is allowed only when each of them allows it: a run in a
 * run writes neither what the outer run may not write nor what the outer
 * run owns outside the scope of the inner run. */
const CONTAINMENTS = new WeakMap<object, Containment[]>();

/** False until the first contained run starts: the checks below cost
 * nothing in a session with no contained run. */
let anyContainment = false;

/** The contained runs in progress on `ce`; empty when there is none. */
function containmentsOf(ce: IComputeEngine): readonly Containment[] {
  if (!anyContainment) return [];
  return CONTAINMENTS.get(ce) ?? [];
}

/**
 * The refusal of a write outside a contained run. A caller identifies the
 * error by its `name` property, not with `instanceof` (see
 * `ConstantAssignmentError`).
 */
export class ContainedWriteError extends Error {
  readonly code = 'write-outside-run';
  /** The name that the run wrote: a binding, a type, a protocol, or the
   * kind of the value (`array`, `object`) for a store. */
  readonly writtenName: string;
  constructor(writtenName: string) {
    super(
      `Cannot write \`${writtenName}\`: the run may not change the names and values outside it`
    );
    this.name = 'ContainedWriteError';
    this.writtenName = writtenName;
  }
}

/** The error value `["Error", ["ErrorCode", "write-outside-run", name]]`
 * when `e` is a `ContainedWriteError`, else `undefined`. The class is
 * checked by name, since an `instanceof` fails across bundle boundaries. */
export function containedWriteErrorValue(
  ce: IComputeEngine,
  e: unknown
): Expression | undefined {
  if (!(e instanceof Error) || e.name !== 'ContainedWriteError')
    return undefined;
  const name = (e as Error & { writtenName: string }).writtenName;
  return ce.error(['write-outside-run', name]);
}

/**
 * Start a contained run whose scope is `scope` and whose first array or
 * object has the construction serial `firstSerial`, and return the function
 * that ends it. The function removes this run only, also when another run
 * of the engine started after it and has not ended.
 */
export function enterContainedRun(
  ce: IComputeEngine,
  scope: Scope,
  firstSerial: number
): () => void {
  let runs = CONTAINMENTS.get(ce);
  if (runs === undefined) CONTAINMENTS.set(ce, (runs = []));
  const sealed = new Set<Scope>();
  for (let s = scope.parent; s; s = s.parent) sealed.add(s);
  const run: Containment = {
    token: {},
    scope,
    sealed,
    firstSerial,
    outside: [],
    offAt: undefined,
  };
  runs.push(run);
  beginActivationRun(run.token);
  anyContainment = true;
  return () => {
    endActivationRun(run.token);
    const list = CONTAINMENTS.get(ce);
    const i = list?.lastIndexOf(run) ?? -1;
    if (i >= 0) list!.splice(i, 1);
  };
}

/** The contained runs in progress on an engine, as a value that
 * `setContainmentState()` puts back (`epsil-run-fields.ts`). */
export type ContainmentState = readonly Containment[];

const NO_CONTAINMENT: ContainmentState = [];

/** The contained runs in progress on `ce` now. */
export function containmentState(ce: object): ContainmentState {
  if (!anyContainment) return NO_CONTAINMENT;
  const runs = CONTAINMENTS.get(ce);
  return runs === undefined || runs.length === 0 ? NO_CONTAINMENT : [...runs];
}

/**
 * Make `state` the contained runs in progress on `ce`: an asynchronous run
 * that waits takes its seals off the engine, so that other work on the
 * engine meanwhile is not refused, and puts them back when it resumes. The
 * activations made while a run is off the engine are not marked as made in
 * it (`beginActivationRun()`), and the arrays and objects made meanwhile,
 * from `nextSerial` (the next construction serial of `ce` now) at the time
 * the run went off to `nextSerial` at the time it came back, are outside
 * it.
 */
export function setContainmentState(
  ce: object,
  state: ContainmentState,
  nextSerial: number
): void {
  const current = CONTAINMENTS.get(ce);
  if (state.length === 0 && (current === undefined || current.length === 0))
    return;
  const before = current ?? [];
  for (const run of before) {
    if (state.includes(run)) continue;
    endActivationRun(run.token);
    run.offAt = nextSerial;
  }
  for (const run of state) {
    if (before.includes(run)) continue;
    beginActivationRun(run.token);
    if (run.offAt !== undefined && run.offAt < nextSerial)
      run.outside.push([run.offAt, nextSerial]);
    run.offAt = undefined;
  }
  CONTAINMENTS.set(ce, [...state]);
  if (state.length > 0) anyContainment = true;
}

/** True when a contained run is active on `ce`. */
export function isContainedRun(ce: IComputeEngine): boolean {
  return containmentsOf(ce).length > 0;
}

/** True when `scope` is the scope `ancestor` or a scope under it. */
function isUnder(scope: Scope, ancestor: Scope): boolean {
  for (let s: Scope | null | undefined = scope; s; s = s.parent)
    if (s === ancestor) return true;
  return false;
}

/**
 * Throw a `ContainedWriteError` when a contained run is active on `ce` and
 * a run in progress does not own the binding of `name` found from `scope`
 * (the scope itself, then its ancestors). A run owns a binding of its scope
 * or of a scope under it, and the value of an activated definition (a local
 * of a call, a block or a loop) in an activation made during the run or
 * under its scope. The write of an activated definition goes to the
 * activation found from the current scope (`activationRecordOf()`), so that
 * is the activation asked about. A name that no scope binds is declared by
 * the write in the current scope.
 */
export function assertWriteContained(
  ce: IComputeEngine,
  name: string,
  scope: Scope
): void {
  const runs = containmentsOf(ce);
  if (runs.length === 0) return;
  for (let s: Scope | null | undefined = scope; s; s = s.parent) {
    const binding = s.bindings.get(name);
    if (binding === undefined) continue;
    // A constant is refused by its own check (`constant-assignment`).
    if ('value' in binding && binding.value.isConstant) return;
    for (const run of runs) {
      if (run.sealed.has(s)) throw new ContainedWriteError(name);
      if (!isUnder(s, run.scope) && !ownsActivatedValue(ce, run, binding))
        throw new ContainedWriteError(name);
    }
    return;
  }
}

/** True when `binding` is an activated value definition whose value, for
 * the evaluation in progress, is held by an activation that `run` owns. */
function ownsActivatedValue(
  ce: IComputeEngine,
  run: Containment,
  binding: BoxedDefinition
): boolean {
  if (!('value' in binding)) return false;
  const def = binding.value as object;
  if (!isActivatedDefinition(def)) return false;
  for (
    let a: Scope | null | undefined = ce.context.lexicalScope;
    a;
    a = a.parent
  ) {
    const values = activationValuesOf(a);
    if (values === undefined || !values.has(def)) continue;
    return activationMadeIn(values, run.token) || isUnder(a, run.scope);
  }
  // No activation holds the value: the write changes nothing.
  return true;
}

/**
 * Throw a `ContainedWriteError` when a contained run is active on `ce` and
 * a declaration in `scope` would write a scope around the scope of a run in
 * progress.
 *
 * A declaration in another scope that existed before the run is allowed: the
 * evaluation of the body of a function of an outer scope declares its
 * locals again in the scope of the body (`let f = …` in the body of a
 * function defined before the run), so a refusal there would refuse an
 * ordinary call. A program reaches no other such scope; a host function that
 * the program calls and that declares with an explicit scope
 * (`ce.declare(name, def, { scope })`) is host code, which the option does
 * not contain.
 */
export function assertDeclarationContained(
  ce: IComputeEngine,
  name: string,
  scope: Scope
): void {
  if (containmentsOf(ce).some((run) => run.sealed.has(scope)))
    throw new ContainedWriteError(name);
}

/**
 * Throw a `ContainedWriteError` when a contained run is active on `ce` and
 * the declaration of the type, protocol, conformance or value kind `name`
 * writes outside it. With `scope`, the scope that the declaration belongs
 * to (the scope of a type or a protocol, or the scope of the record that
 * holds the edge of a conformance), the declaration is the run's own when
 * `scope` is the scope of each run in progress or a scope under it: the
 * record is read only from that scope, so the bookkeeping that the
 * declaration writes (the chain of the name in a registry, the keys, the
 * index of members, the dispatchers of the scope) changes nothing that
 * another scope reads. The loader of file modules also takes the records
 * of a module back when the module fails (`modules.ts`, `run()`). Without
 * `scope` (a value kind, a host call), every declaration is refused. The
 * static pre-pass of a program (`_staticTypeCheckDepth`) rolls its registry
 * writes back, so it may declare.
 */
export function assertRegistryWriteContained(
  ce: IComputeEngine,
  name: string,
  scope?: object | null
): void {
  const runs = containmentsOf(ce);
  if (runs.length === 0 || ce._staticTypeCheckDepth > 0) return;
  if (
    scope !== undefined &&
    scope !== null &&
    runs.every((run) => isUnder(scope as Scope, run.scope))
  )
    return;
  throw new ContainedWriteError(name);
}

/**
 * Throw a `ContainedWriteError` when a contained run is active on `ce` and
 * the array or object of construction serial `serial` existed before a
 * run in progress started, or was made by other work while that run
 * waited. `kind` names the value in the message.
 */
export function assertStoreContained(
  ce: IComputeEngine,
  serial: number,
  kind: 'array' | 'object'
): void {
  if (
    containmentsOf(ce).some(
      (run) =>
        serial < run.firstSerial ||
        run.outside.some(([from, to]) => serial >= from && serial < to)
    )
  )
    throw new ContainedWriteError(kind);
}
