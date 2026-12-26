import { BoxedType } from '../common/type/boxed-type.js';
import { narrow } from '../common/type/utils.js';
import {
  countObjectRead,
  noObjectDepsCollector,
  recordObjectRead,
} from './boxed-expression/object-deps.js';
import type { DepRef } from './boxed-expression/object-deps.js';
import type { Scope } from './types-kernel-evaluation.js';
import {
  beforeDefinitionWrite,
  registerDefinitionSideTable,
} from './boxed-expression/definition-restore-point.js';

/**
 * The environment of a binding unit.
 *
 * A binding unit is one outermost boxing: a `ce.parse()`, `ce.box()`,
 * `ce.expr()` or `ce.function()` call that no other boxing encloses. Each
 * symbol that the boxing makes keeps a reference to the environment of its
 * unit (`BoxedSymbol._env`).
 *
 * The environment holds the types that the uses in the unit require of the
 * names that have no explicit type: a name with no definition (a free name),
 * a name whose definition has an inferred type, and a name whose definition
 * has the type `unknown`. A use of such a name writes its requirement here,
 * not on a definition. So the boxing of one expression does not change the
 * type that another expression reads.
 *
 * An entry is keyed on a pair (key, name). For a free name, the key is its
 * home scope: the scope that a declaration of the name would go in. For a
 * name with a value definition, the key is that definition. So every
 * occurrence of a name in a unit reads one entry, from any context.
 *
 * The counter moves at each write that changes an entry. A cache shared
 * between expressions keeps the counters (`unitEnvironmentStamp()`). A cache
 * of one expression keeps, for each read, the entry that the read found
 * (`readUnitEntry()`), and computes its value again when the same read finds
 * another entry.
 *
 * The plan is `docs/plans/2026-11-09-binding-units-slice-1-spec.md`.
 */
export class UnitEnvironment {
  private _types: Map<object, Map<string, BoxedType>> | undefined = undefined;

  /** The tokens of the reads by the occurrences of this environment
   * (`unitReadToken()`), by key and by name. A table of the environment,
   * not one keyed on it: a root construction makes a new environment. The
   * table is weak on its keys, the home scopes and the definitions that its
   * occurrences hold: an occurrence that outlives its siblings keeps the
   * environment, and must not keep the scopes and the definitions of the
   * discarded siblings. */
  _readTokens: WeakMap<object, Map<string, UnitReadTokenPair>> | undefined =
    undefined;

  /** For an entry whose type is a scalar numeric type: true when every use
   * that required a number was an operand of an operator that maps over a
   * collection. The same record as `SCALAR_USES_MAP` (`boxed-symbol.ts`) for
   * a definition, kept here for the entries of the unit. */
  private _scalarUsesMap: Map<object, Map<string, boolean>> | undefined =
    undefined;

  /** For each entry, the writes that changed its type, oldest first, each
   * with the cause context of the engine when it was made (the node that
   * was boxed, `_inferenceCause`). A diagnostic names the use that a type
   * came from (`writes()`). A write that a journal removes stays in the
   * list: the next pass makes the same write again. */
  private _writes:
    Map<object, Map<string, { type: BoxedType; cause: object }[]>> | undefined =
    undefined;

  /** For each scope, the names of library operators that the unit reads as
   * variables (`readsAsVariable()`). */
  private _variableReadings: Map<object, Set<string>> | undefined = undefined;

  /** The number of writes that changed an entry. */
  private _counter = 0;

  /** For the environment of an operation: for each entry, the type of its last
   * write and the counter after that write (`writtenAt()`). */
  private _writtenAt: Map<object, Map<string, WrittenAt>> | undefined =
    undefined;

  /** While a journal is open, keep the location and previous value of each
   * write. An undefined value means a new entry. The type flag distinguishes
   * changes to type evidence from changes to scalar-use metadata. */
  private _journal:
    | {
        entries: Map<string, BoxedType | boolean> | Set<string>;
        name: string;
        previous: BoxedType | boolean | undefined;
        type: boolean;
        /** For a write on a type entry, the record of the write that it
         * replaced (`_writtenAt`). */
        written?: { of: Map<string, WrittenAt>; previous?: WrittenAt };
      }[]
    | undefined = undefined;

  /**
   * For the environment of an operation (rule 8 of
   * `docs/plans/2026-11-09-binding-units-slice-1-spec.md`): the expression
   * that the operation runs on, until its parents are computed. The parents
   * are the environments of the symbol occurrences of this expression, and
   * they are computed at the first read (`parents()`): most operations read
   * no type of a free name, and the walk of a large input costs time.
   */
  private _input: unknown = undefined;

  /** The environments that a read continues in when this environment has
   * no entry for a name (`lookup()`), or `undefined` when they are not
   * computed yet. Empty for the environment of a unit. */
  private _parents: UnitEnvironment[] | undefined = undefined;

  /** For an operation: for each name of a free name of the input, the home
   * scopes of its occurrences. A free name that the operation makes takes
   * one of them as its home scope (`homeScopeOf()`). */
  private _homes: Map<string, Set<object>> | undefined = undefined;

  /**
   * The environment of an operation, or of an Epsil program (`input`
   * undefined). The parents of the environment of an operation are the
   * environments of the occurrences of `input`, which can be several units.
   */
  static forOperation(input: unknown, startScope?: object): UnitEnvironment {
    const env = new UnitEnvironment();
    env._writtenAt = new Map();
    env._startScope = startScope;
    if (input === undefined) {
      env._parents = [];
      env._program = true;
    } else env._input = input;
    return env;
  }

  /** The environment of a trial nested in the trial whose environment is
   * `enclosing` (`EngineBoxingState.withTrial()`): its only parent is
   * `enclosing`. */
  static forNested(enclosing: UnitEnvironment): UnitEnvironment {
    const env = new UnitEnvironment();
    env._parents = [enclosing];
    env._startScope = enclosing._startScope;
    return env;
  }

  private _program = false;

  /** True for the environment of an Epsil program (rule 10): an operation
   * that starts in it opens an environment of its own, except the
   * evaluation of a statement by the run driver. */
  get isProgram(): boolean {
    return this._program;
  }

  /** The scope that the operation started in (see `_startScope`). */
  get startScope(): object | undefined {
    return this._startScope;
  }

  get counter(): number {
    return this._counter;
  }

  /** The type that the unit requires of `name` in the scope `scope`, or
   * `undefined` when no use wrote a requirement. Only the entries of this
   * environment: see `lookup()` for a read that continues in the parents. */
  get(scope: object, name: string): BoxedType | undefined {
    return this._types?.get(scope)?.get(name);
  }

  /** The parents of this environment (see `_parents`), computed at the
   * first call for an operation. */
  parents(): readonly UnitEnvironment[] {
    if (this._parents === undefined) this._computeParents();
    return this._parents!;
  }

  /**
   * The type that a read of `name` under the key `key` finds (rule 8):
   * - the entry of this environment, when there is one;
   * - otherwise, from each parent, the entry for `name` under `key`, or,
   *   when `key` is a scope, under the nearest ancestor of `key` that the
   *   parent holds an entry for. These entries are met. When the meet is
   *   `never`, the result is `unknown`: the units of the input disagree.
   *
   * `undefined` when no environment of the chain has an entry. The same
   * entries give the same result object (`meetEntries()`). The read is not
   * recorded for the caches: see `readUnitEntry()`.
   */
  lookup(key: object, name: string): BoxedType | undefined {
    const own = this.get(key, name);
    if (own !== undefined) return own;
    return this._lookupInParents(key, name);
  }

  /** The meet of the entries that the parents give for `name` under `key`
   * or its nearest ancestor (`_lookupNearest()`), as `lookup()` states. */
  private _lookupInParents(key: object, name: string): BoxedType | undefined {
    const parents = this.parents();
    if (parents.length === 0) return undefined;
    let result: BoxedType | undefined = undefined;
    for (const parent of parents) {
      const entry = parent._lookupNearest(key, name);
      if (entry === undefined) continue;
      if (result === undefined) result = entry;
      else if (result !== entry) {
        result = meetEntries(result, entry);
        if (result === BoxedType.unknown) return result;
      }
    }
    return result;
  }

  /** The entry of this environment for `name` under `key`, or, when `key`
   * is a scope (it has a `parent`), under its nearest ancestor that has an
   * entry; when this environment has none, the entries of its parents, the
   * same way (`_lookupInParents()`). So an entry of an environment is read
   * before the entries of its parents, also at a farther ancestor. */
  private _lookupNearest(key: object, name: string): BoxedType | undefined {
    for (
      let k: object | null | undefined = key;
      k;
      k = (k as { parent?: object | null }).parent
    ) {
      const entry = this.get(k, name);
      if (entry !== undefined) return entry;
    }
    return this._lookupInParents(key, name);
  }

  /**
   * The home scope of a free name `name` that this operation makes in the
   * scope `scope` (rule 8):
   * - the first scope from `scope` up the chain that is the home scope of a
   *   free name `name` of the input of the operation, or of the input of a
   *   parent operation;
   * - else, the first scope from `scope` up the chain that existed when the
   *   operation started (`_startScope` and its ancestors): a scope that the
   *   operation pushed (the scope of the variable of a nested `D`) is made
   *   again by each operation, as a scope that a boxing makes is, and is
   *   not a home scope;
   * - else `scope`.
   *
   * In a call of a function of an Epsil module, the chain of the module and
   * the chain of the program meet only above the scope of the program. The
   * scope where they meet is the home of no name of the module, so the home
   * is the scope of the host (`noteHostScope()`) below it: the module. When
   * the function is defined in a child of the scope where the operation
   * started, the chains meet in that scope, and it is the home: a function
   * `e ↦ D(e, x)` then gives the derivative of an argument in the `x` of the
   * caller.
   *
   * So the `x` that the evaluation of `D(D(f(x, y), x), y)` makes inside the
   * scope of the outer `D` has the same home scope as the `x` that
   * `D(D(f(x, y), y), x)` makes, and the two results are the same
   * (`sameBinding()`, `compare.ts`).
   */
  homeScopeOf<S extends object>(name: string, scope: S): S {
    let existing: object | undefined = undefined;
    let host: object | undefined = undefined;
    for (
      let s: object | null | undefined = scope;
      s;
      s = (s as { parent?: object | null }).parent
    ) {
      if (this._holdsHome(name, s)) return s as S;
      if (existing !== undefined) continue;
      if (this._existedAtStart(s))
        existing = s === this._startScope ? s : (host ?? s);
      else if (host === undefined && HOST_SCOPES.has(s)) host = s;
    }
    return (existing ?? scope) as S;
  }

  /** The lexical scope when the operation started, or, for an operation
   * inside an Epsil program, when the program started
   * (`EngineBoxingState.operationStartScope()`). `undefined` for an
   * environment that is not that of an operation. */
  private _startScope: object | undefined = undefined;

  /** True when `scope` is the scope where the operation started, or one of
   * its ancestors. */
  private _existedAtStart(scope: object): boolean {
    for (
      let s: object | null | undefined = this._startScope;
      s;
      s = (s as { parent?: object | null }).parent
    )
      if (s === scope) return true;
    return false;
  }

  private _holdsHome(name: string, scope: object): boolean {
    const parents = this.parents();
    if (this._homes?.get(name)?.has(scope) === true) return true;
    return parents.some((parent) => parent._holdsHome(name, scope));
  }

  /** Walk the input (`_input`) once: its distinct environments are the
   * parents, and the home scopes of its free names are kept in `_homes`. */
  private _computeParents(): void {
    const parents: UnitEnvironment[] = [];
    const input = this._input;
    this._input = undefined;
    this._parents = parents;
    if (input === undefined) return;
    type Node = {
      _kind?: string;
      _env?: UnitEnvironment;
      _homeScope?: object;
      _def?: unknown;
      _id?: string;
      ops?: readonly unknown[];
      values?: readonly unknown[];
    };
    // `isEqual()` gives its two operands as an array.
    const stack: unknown[] = Array.isArray(input) ? [...input] : [input];
    const visited = new Set<object>();
    while (stack.length > 0) {
      const node = stack.pop();
      // A part of the input that is computed here, at the first read
      // (`substitutionInput()`).
      if (typeof node === 'function') {
        for (const item of (node as () => unknown[])()) stack.push(item);
        continue;
      }
      if (typeof node !== 'object' || node === null) continue;
      if (visited.has(node)) continue;
      visited.add(node);
      const n = node as Node;
      if (n._kind === undefined) continue;
      if (n._kind === 'symbol') {
        const env = n._env;
        if (env !== undefined && env !== this && !parents.includes(env))
          parents.push(env);
        if (
          n._homeScope !== undefined &&
          n._def === undefined &&
          n._id !== undefined
        ) {
          this._homes ??= new Map();
          let homes = this._homes.get(n._id);
          if (homes === undefined) this._homes.set(n._id, (homes = new Set()));
          homes.add(n._homeScope);
        }
        continue;
      }
      const children = n._kind === 'dictionary' ? n.values : n.ops;
      if (children !== undefined)
        for (const child of children) stack.push(child);
    }
  }

  set(scope: object, name: string, type: BoxedType, cause?: object): void {
    this._types ??= new Map();
    let entries = this._types.get(scope);
    if (entries === undefined) this._types.set(scope, (entries = new Map()));
    let written: Map<string, WrittenAt> | undefined;
    if (this._writtenAt !== undefined) {
      written = this._writtenAt.get(scope);
      if (written === undefined)
        this._writtenAt.set(scope, (written = new Map()));
    }
    this._journalWrite(entries, name, true, written);
    entries.set(name, type);
    this._counter += 1;
    written?.set(name, { type, at: this._counter });
    if (cause !== undefined) {
      this._writes ??= new Map();
      let writes = this._writes.get(scope);
      if (writes === undefined) this._writes.set(scope, (writes = new Map()));
      let list = writes.get(name);
      if (list === undefined) writes.set(name, (list = []));
      // A pass that is built again makes the same write again, with a new
      // cause context (`undoJournal()` does not remove a write from this
      // list): the write of the later pass replaces it.
      const last = list[list.length - 1];
      if (last !== undefined && last.type.toString() === type.toString())
        list.pop();
      list.push({ type, cause });
      // Keep the first write and the last ones, as the history of a
      // definition does (`recordTypeProvenance()`).
      if (list.length > 8) list.splice(1, 1);
    }
  }

  /** For the environment of an operation: the counter after the write that
   * made the entry `type` for `name` under `key`, or `undefined` when `type`
   * is not the entry of this environment. */
  writtenAt(key: object, name: string, type: BoxedType): number | undefined {
    if (this.get(key, name) !== type) return undefined;
    const written = this._writtenAt?.get(key)?.get(name);
    return written?.type === type ? written.at : undefined;
  }

  /** The writes that changed the entry for `name` under `key`, oldest
   * first, with their causes (see `_writes`): those of this environment, or,
   * when it has none, those of the first parent that has some. */
  writes(
    key: object,
    name: string
  ): readonly { type: BoxedType; cause: object }[] | undefined {
    const own = this._writes?.get(key)?.get(name);
    if (own !== undefined) return own;
    for (const parent of this.parents()) {
      const found = parent.writes(key, name);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  /**
   * Start to record the writes in this environment, so that
   * `undoJournal()` can remove them. A root construction opens a journal on
   * each environment at its first write in it
   * (`EngineBoxingState.noteUnitWrite()`): the environment of its own unit,
   * the environment of a boxed operand from another unit
   * (`ce.function()` with boxed operands), and the private environment of a
   * symbol made outside a boxing. When the construction is built again, the
   * requirements of the discarded pass are removed before the next pass
   * writes its own, and an exception removes all of them
   * (`EngineBoxingState.withRootRepair()`). A scoped repair frame keeps the
   * length of each journal when it starts (`journalLength()`), and removes
   * only the writes after it.
   */
  beginJournal(): void {
    this._journal = [];
  }

  /** Stop the record of the writes, and keep them. */
  endJournal(): void {
    this._journal = undefined;
  }

  /** The number of writes in the open journal: 0 when no journal is open. */
  journalLength(): number {
    return this._journal?.length ?? 0;
  }

  /** Put back the entries and the records of the uses as they were when the
   * open journal had `mark` writes (0: when it was opened). The journal
   * stays open. The counter moves when a write is removed.
   *
   * The result is true when a type entry was removed or changed: a type
   * cached from the entries can then be too narrow, and the caller sends a
   * widening inference event. */
  undoJournal(mark = 0): boolean {
    const journal = this._journal;
    if (journal === undefined || journal.length <= mark) return false;
    let typeChanged = false;
    for (let i = journal.length - 1; i >= mark; i--) {
      const { entries, name, previous, type, written } = journal[i];
      if (written !== undefined) {
        if (written.previous === undefined) written.of.delete(name);
        else written.of.set(name, written.previous);
      }
      if (entries instanceof Set || previous === undefined)
        entries.delete(name);
      else entries.set(name, previous);
      if (type) typeChanged = true;
    }
    journal.length = mark;
    this._counter += 1;
    return typeChanged;
  }

  /** While a journal is open, record the value of `name` in `entries` before
   * a write. `type` is true for a write on a type entry, and `written` is
   * then the record of the last writes of its key (`_writtenAt`). */
  private _journalWrite(
    entries: Map<string, BoxedType | boolean>,
    name: string,
    type: boolean,
    written?: Map<string, WrittenAt>
  ): void {
    this._journal?.push({
      entries,
      name,
      previous: entries.get(name),
      type,
      ...(written !== undefined
        ? { written: { of: written, previous: written.get(name) } }
        : {}),
    });
  }

  /**
   * True when the unit reads `name`, a name of a library operator, as a
   * variable in the scope `scope` (`N` in `N + 1`). The resolution of a free
   * name of this unit then skips the library operator
   * (`freeNameBindingInContext()`).
   */
  readsAsVariable(scope: object, name: string): boolean {
    if (!variableReadingNames.has(name)) return false;
    if (this._variableReadings?.get(scope)?.has(name) === true) return true;
    return this.parents().some((parent) => parent.readsAsVariable(scope, name));
  }

  /** Each type entry of this environment, as (key, name, type): the key is
   * a home scope or a value definition (see the class comment). Only the
   * entries of this environment, not those of its parents. */
  *entries(): IterableIterator<[object, string, BoxedType]> {
    if (this._types === undefined) return;
    for (const [key, names] of this._types)
      for (const [name, type] of names) yield [key, name, type];
  }

  /** Each (scope, name) that this environment reads as a variable
   * (`readsAsVariable()`). Only the records of this environment, not those
   * of its parents. */
  *variableReadings(): IterableIterator<[object, string]> {
    if (this._variableReadings === undefined) return;
    for (const [scope, names] of this._variableReadings)
      for (const name of names) yield [scope, name];
  }

  /** The end of a trial (`EngineBoxingState.withTrial()`): the environment
   * is thrown away. When a write was made in it, the counter moves, so a
   * cache keyed on the counters (`unitEnvironmentStamp()`) is computed
   * again. */
  discard(): void {
    if (this._counter !== 0) this._counter += 1;
  }

  /** Record that the unit reads `name` as a variable in the scope `scope`
   * (`readsAsVariable()`). */
  setReadsAsVariable(scope: object, name: string): void {
    variableReadingNames.add(name);
    this._variableReadings ??= new Map();
    let names = this._variableReadings.get(scope);
    if (names === undefined)
      this._variableReadings.set(scope, (names = new Set()));
    if (names.has(name)) return;
    names.add(name);
    this._counter += 1;
    this._journal?.push({
      entries: names,
      name,
      previous: undefined,
      type: true,
    });
  }

  /** The record of the uses of `name` in the scope `scope` (see
   * `_scalarUsesMap`): the record of this environment, or else the records
   * of the parents that have one, combined: false when one of them is
   * false. */
  scalarUsesMap(scope: object, name: string): boolean | undefined {
    const own = this._scalarUsesMap?.get(scope)?.get(name);
    if (own !== undefined) return own;
    let result: boolean | undefined = undefined;
    for (const parent of this.parents()) {
      const value = parent.scalarUsesMap(scope, name);
      if (value === false) return false;
      if (value === true) result = true;
    }
    return result;
  }

  /** Remove the record of the uses of `name` in the scope `scope`, or set
   * it to `value`. */
  setScalarUsesMap(
    scope: object,
    name: string,
    value: boolean | undefined
  ): void {
    if (value === undefined) {
      const current = this._scalarUsesMap?.get(scope);
      if (current === undefined) return;
      this._journalWrite(current, name, false);
      current.delete(name);
      return;
    }
    this._scalarUsesMap ??= new Map();
    let entries = this._scalarUsesMap.get(scope);
    if (entries === undefined)
      this._scalarUsesMap.set(scope, (entries = new Map()));
    this._journalWrite(entries, name, false);
    entries.set(name, value);
  }
}

/** The last write of an entry: the type written, and the counter of the
 * environment after the write (`UnitEnvironment.writtenAt()`). */
type WrittenAt = { type: BoxedType; at: number };

/** Each name that an environment reads as a variable, or did
 * (`UnitEnvironment.setReadsAsVariable()`): the names of library operators
 * used as values, a small set. A read of another name is answered without
 * a walk of the parents (`UnitEnvironment.readsAsVariable()`). */
const variableReadingNames = new Set<string>();

/** For each entry and each entry it was met with
 * (`UnitEnvironment._lookupInParents()`), the result of the meet. */
const meets = new WeakMap<BoxedType, WeakMap<BoxedType, BoxedType>>();

/** The meet of the entries `a` and `b`, or `BoxedType.unknown` when it is
 * `never`. The same two entries give the same object, so the version of a
 * read that finds it (`readUnitEntry()`) does not move. */
function meetEntries(a: BoxedType, b: BoxedType): BoxedType {
  let byB = meets.get(a);
  if (byB === undefined) meets.set(a, (byB = new WeakMap()));
  let result = byB.get(b);
  if (result === undefined) {
    const meet = narrow(a.type, b.type);
    result =
      meet === 'never'
        ? BoxedType.unknown
        : new BoxedType(meet, a.typeResolver);
    byB.set(b, result);
  }
  return result;
}

/** What a read of an entry needs of the engine: the environments of the
 * trial and of the operation in progress (`EngineBoxingState`). */
export type UnitReadContext = {
  trialEnvironment(): UnitEnvironment | undefined;
  currentOperation(): UnitEnvironment | undefined;
};

/** The entry that an occurrence whose environment is `env` reads for `name`
 * under `key`: the entry of the trial in progress, else of the operation in
 * progress, else of `env`, each through its parents (rules 8 and 13 of
 * `docs/plans/2026-11-09-binding-units-slice-1-spec.md`). */
function unitEntryOf(
  context: UnitReadContext,
  env: UnitEnvironment | undefined,
  key: object,
  name: string
): BoxedType | undefined {
  return (
    context.trialEnvironment()?.lookup(key, name) ??
    context.currentOperation()?.lookup(key, name) ??
    env?.lookup(key, name)
  );
}

/** True when the operation in progress, or `env`, reads `name` as a
 * variable in the scope `scope` (`UnitEnvironment.readsAsVariable()`). */
function readsAsVariableIn(
  context: UnitReadContext,
  env: UnitEnvironment | undefined,
  scope: object,
  name: string
): boolean {
  if (!variableReadingNames.has(name)) return false;
  return (
    context.currentOperation()?.readsAsVariable(scope, name) === true ||
    env?.readsAsVariable(scope, name) === true
  );
}

/**
 * A read of the environments by an occurrence: of the entry for a name
 * under a key (`readUnitEntry()`), or of the record that the name is read
 * as a variable (`readsUnitVariable()`). Its version (`_version`) is what
 * the read finds now, read again in the current context: the number of
 * the entry found (`definitionId()`), 0 for none; for the record, 1 or 0.
 *
 * A cache entry that keeps this version (`recordObjectRead()`) is valid
 * exactly when the same read finds the same entry now (`objectDepsValid()`,
 * `object-deps.ts`): a type computed outside an operation is read again in
 * an operation that has no entry for the name, and computed again in one
 * that has; a type computed in an operation is read again in the next
 * operation when that one finds the same entries.
 */
class UnitReadToken {
  // `#private`, so that `util.inspect` with `customInspect: false` and a deep
  // comparison of an expression whose cache holds the token do not walk the
  // environment and the key (`expression-inspect-size.test.ts`).
  readonly #context: UnitReadContext;
  readonly #env: UnitEnvironment | undefined;
  readonly #key: object;
  readonly #name: string;
  readonly #variable: boolean;

  constructor(
    context: UnitReadContext,
    env: UnitEnvironment | undefined,
    key: object,
    name: string,
    variable: boolean
  ) {
    this.#context = context;
    this.#env = env;
    this.#key = key;
    this.#name = name;
    this.#variable = variable;
  }

  /** The version is what the read finds now, not a counter: a record whose
   * dependencies are read after its computation reads it again then
   * (`stampObjectDepsAtEnd()`, `object-deps.ts`). */
  readonly _readAgainAtEnd = true;

  /** A dependency holds the token strongly (`DepRef`, `object-deps.ts`):
   * the token is its own reference. */
  readonly _ref: DepRef = this;

  deref(): this {
    return this;
  }

  /** The counter of the environment `operation` after the write of the entry
   * that the read finds now, or `undefined` when it finds no entry of that
   * environment (`UnitEnvironment.writtenAt()`). */
  writtenAt(operation: UnitEnvironment): number | undefined {
    if (this.#variable) return undefined;
    const found = unitEntryOf(this.#context, this.#env, this.#key, this.#name);
    return found === undefined
      ? undefined
      : operation.writtenAt(this.#key, this.#name, found);
  }

  /** True when the read finds an entry of the trial in progress. */
  findsTrialEntry(): boolean {
    return (
      !this.#variable &&
      this.#context.trialEnvironment()?.lookup(this.#key, this.#name) !==
        undefined
    );
  }

  get _version(): number {
    if (this.#variable)
      return readsAsVariableIn(this.#context, this.#env, this.#key, this.#name)
        ? 1
        : 0;
    return definitionId(
      unitEntryOf(this.#context, this.#env, this.#key, this.#name)
    );
  }

  /** The version of the read in the environment of the occurrence only: it
   * does not depend on the trial or the operation in progress, nor on the
   * other expressions that the operation reads
   * (`stampObjectDepsOutsideOperation()`, `object-deps.ts`). */
  get _versionOutsideOperation(): number {
    if (this.#variable)
      return this.#env?.readsAsVariable(this.#key, this.#name) ? 1 : 0;
    return definitionId(this.#env?.lookup(this.#key, this.#name));
  }
}

/** For a key and a name, its two tokens: the read of the entry and the
 * read of the variable record. */
type UnitReadTokenPair = [UnitReadToken?, UnitReadToken?];

/** For each read context, the tokens of the reads by an occurrence with no
 * environment, by key and by name. The tokens of an occurrence with an
 * environment are kept by the environment (`UnitEnvironment._readTokens`). */
const contextReadTokens = new WeakMap<
  object,
  WeakMap<object, Map<string, UnitReadTokenPair>>
>();

/** The token of a read (see `UnitReadToken`), made at the first read. */
function unitReadToken(
  context: UnitReadContext,
  env: UnitEnvironment | undefined,
  key: object,
  name: string,
  variable: boolean
): UnitReadToken {
  let byKey: WeakMap<object, Map<string, UnitReadTokenPair>> | undefined;
  if (env !== undefined) byKey = env._readTokens ??= new WeakMap();
  else {
    byKey = contextReadTokens.get(context);
    if (byKey === undefined)
      contextReadTokens.set(context, (byKey = new WeakMap()));
  }
  let byName = byKey.get(key);
  if (byName === undefined) byKey.set(key, (byName = new Map()));
  let pair = byName.get(name);
  if (pair === undefined) byName.set(name, (pair = [undefined, undefined]));
  const index = variable ? 1 : 0;
  return (pair[index] ??= new UnitReadToken(context, env, key, name, variable));
}

/**
 * The entry that an occurrence whose environment is `env` reads for `name`
 * under `key` (a home scope or a value definition), see `unitEntryOf()`.
 * The read is recorded for the caches that are being computed, with the
 * entry found as its version (`UnitReadToken`), by the collectors from the
 * index `fromCollector` on (`recordObjectRead()`).
 */
export function readUnitEntry(
  context: UnitReadContext,
  env: UnitEnvironment | undefined,
  key: object,
  name: string,
  fromCollector = 0
): BoxedType | undefined {
  const entry = unitEntryOf(context, env, key, name);
  if (noObjectDepsCollector()) {
    countObjectRead();
    return entry;
  }
  recordObjectRead(
    unitReadToken(context, env, key, name, false),
    definitionId(entry),
    fromCollector
  );
  return entry;
}

/** True when the operation in progress, or `env`, reads `name` as a
 * variable in the scope `scope` (`N` in `N + 1`). The read is recorded for
 * the caches, as `readUnitEntry()` records a read. */
export function readsUnitVariable(
  context: UnitReadContext,
  env: UnitEnvironment | undefined,
  scope: object,
  name: string
): boolean {
  const result = readsAsVariableIn(context, env, scope, name);
  if (noObjectDepsCollector()) {
    countObjectRead();
    return result;
  }
  recordObjectRead(
    unitReadToken(context, env, scope, name, true),
    result ? 1 : 0
  );
  return result;
}

/**
 * The writes that the walk of a collection makes in the environment of the
 * operation it runs in, for the record of its reads (`OwnWrites`,
 * `object-deps.ts`): an element that evaluates `Integrate(x^2, …)` boxes
 * `x^2`, which requires that `x` is a number, and then reads that type
 * through other occurrences of `x`.
 *
 * The walk is suspended between two elements, and its reader can write in the
 * same environment then. The caller runs each step with `step()`, so that the
 * writes made between two steps are known: they are not writes of the walk.
 */
export class WalkUnitWrites {
  private readonly _context: UnitReadContext;
  private readonly _operation: UnitEnvironment | undefined;
  /** True when a trial was in progress at the start of the current step. */
  private _inTrial = false;
  /** The counter of `_operation` when the walk started. */
  private readonly _start: number;
  /** The counter of `_operation` at the end of the last step. */
  private _left: number;
  /** The writes of the reader, in order: each pair is the counter before
   * the first and after the last write made between two steps. */
  private readonly _foreign: [number, number][] = [];

  constructor(context: UnitReadContext) {
    this._context = context;
    this._operation = context.currentOperation();
    this._start = this._left = this._operation?.counter ?? 0;
  }

  /** The test for `beginObjectDeps()`: true for a read that finds an entry
   * that the walk wrote. A trial that was not in progress at the start of the
   * step is one of the walk, and so are the entries of its environment. */
  readonly owns = (obj: unknown): boolean => {
    const operation = this._operation;
    if (operation === undefined || !(obj instanceof UnitReadToken))
      return false;
    if (this._context.currentOperation() !== operation) return false;
    if (!this._inTrial && obj.findsTrialEntry()) return true;
    const at = obj.writtenAt(operation);
    if (at === undefined || at <= this._start) return false;
    // The last pair that starts before the write.
    let low = 0;
    let high = this._foreign.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this._foreign[middle][0] < at) low = middle + 1;
      else high = middle;
    }
    return low === 0 || this._foreign[low - 1][1] < at;
  };

  /** Run one step of the walk. */
  step<T>(fn: () => T): T {
    const counter = this._operation?.counter ?? 0;
    if (counter !== this._left) this._foreign.push([this._left, counter]);
    this._inTrial = this._context.trialEnvironment() !== undefined;
    try {
      return fn();
    } finally {
      this._left = this._operation?.counter ?? 0;
    }
  }
}

/** True when `obj` is the token of a read by an occurrence
 * (`readUnitEntry()`, `readsUnitVariable()`). */
export function isUnitReadToken(obj: unknown): boolean {
  return obj instanceof UnitReadToken;
}

/**
 * The input of an operation on `receiver` whose argument `argument` can
 * hold boxed expressions (`replace()`, `match()`; `subs()` has
 * `substitutionInput()`; rule 8 of
 * `docs/plans/2026-11-09-binding-units-slice-1-spec.md`): `receiver`, and
 * the boxed expressions of `argument`. These are found in its arrays and
 * its plain objects (a substitution, a rule, a rule set), to a depth of
 * three: the boxed `match` of a rule of a rule set is at that depth.
 */
export function operationInput(receiver: object, argument: unknown): unknown[] {
  const input: unknown[] = [receiver];
  const visit = (value: unknown, depth: number): void => {
    if (typeof value !== 'object' || value === null) return;
    if ((value as { _kind?: string })._kind !== undefined) {
      input.push(value);
      return;
    }
    if (depth === 0) return;
    const children = Array.isArray(value) ? value : Object.values(value);
    for (const child of children) visit(child, depth - 1);
  };
  visit(argument, 3);
  return input;
}

/**
 * The input of `receiver.subs(sub)` (rule 8): `receiver`, and a function
 * that gives the boxed expressions of the values of `sub` for the names
 * that `receiver` reads, its symbols and its operators. Only these keys of
 * `sub` are read, each as `subs()` reads it (an own property): a host can
 * give a substitution whose values are computed when they are read, and a
 * value that the expression does not name is not computed.
 *
 * The function is called when the environment of the operation first
 * reads its input (`UnitEnvironment.parents()`), so a substitution that
 * reads no type of a free name does not walk the expression a second time.
 */
export function substitutionInput(
  receiver: object,
  sub: Readonly<Record<string, unknown>>
): unknown[] {
  return [receiver, () => substitutionValues(receiver, sub)];
}

/** The boxed expressions of the values of `sub` for the names that
 * `receiver` reads (`substitutionInput()`). */
function substitutionValues(
  receiver: object,
  sub: Readonly<Record<string, unknown>>
): unknown[] {
  type Node = {
    _kind?: string;
    symbol?: unknown;
    operator?: unknown;
    ops?: readonly unknown[];
    values?: readonly unknown[];
  };
  const names = new Set<string>();
  const visited = new Set<object>();
  const stack: unknown[] = [receiver];
  while (stack.length > 0) {
    const node = stack.pop();
    if (typeof node !== 'object' || node === null || visited.has(node))
      continue;
    visited.add(node);
    const n = node as Node;
    if (n._kind === undefined) continue;
    if (typeof n.symbol === 'string') names.add(n.symbol);
    if (typeof n.operator === 'string') names.add(n.operator);
    for (const children of [n.ops, n.values])
      if (children) for (const child of children) stack.push(child);
  }
  const input: unknown[] = [];
  for (const name of names) {
    if (!Object.hasOwn(sub, name)) continue;
    // The value when it is boxed, or the boxed expressions of a value
    // that is an array or a plain object (`operationInput()`, whose first
    // item is its receiver).
    const found = operationInput(receiver, [sub[name]]);
    for (let i = 1; i < found.length; i++) input.push(found[i]);
  }
  return input;
}

/**
 * The environment of the first boxed operand of `ops` that has one: the
 * environment of the first symbol occurrence, in the order of the operands
 * and depth first, that has an environment. `undefined` when no operand is a
 * boxed expression with such an occurrence.
 *
 * A `ce.function()` call with a boxed operand is not a new unit: the symbols
 * that it makes take the environment of its first boxed operand. A raw
 * operand (MathJSON) has no `_kind` and is skipped.
 *
 * The walk descends through the operands of a function expression and the
 * values of a dictionary. Each node is visited once: an expression can share
 * a subexpression in several places (`Max(e, e)`), and a walk with no record
 * of the visited nodes takes a time exponential in the depth of such an
 * expression.
 */
export function unitEnvironmentOfOperands(
  ops: readonly unknown[]
): UnitEnvironment | undefined {
  type Node = {
    _kind?: string;
    _env?: UnitEnvironment;
    ops?: readonly unknown[];
    values?: readonly unknown[];
  };
  // The walk keeps the path from the operand to the current node: each
  // compound node on it, with the number of symbols seen when it was entered
  // (`seen`), and the index of its next child.
  type Frame = {
    node: object;
    children: readonly unknown[];
    next: number;
    seen: number;
  };
  const path: Frame[] = [];
  const visited = new Set<object>();
  let symbolsSeen = 0;
  // Give `env` as the first environment of each node of the path in which no
  // symbol came before the one that has `env` (`firstEnvironments`).
  const found = (env: UnitEnvironment): UnitEnvironment => {
    for (const frame of path)
      if (frame.seen === symbolsSeen) firstEnvironments.set(frame.node, env);
    return env;
  };
  for (const op of ops) {
    let node: unknown = op;
    for (;;) {
      if (
        typeof node === 'object' &&
        node !== null &&
        (node as Node)._kind !== undefined
      ) {
        if (symbolFreeNodes.has(node)) {
          // Nothing to count.
        } else if (visited.has(node)) {
          // A node shared with a part already walked holds a symbol with no
          // environment (it would have ended the walk otherwise).
          symbolsSeen += 1;
        } else {
          visited.add(node);
          const n = node as Node;
          const first = firstEnvironments.get(node);
          if (first !== undefined) return found(first);
          if (n._kind === 'symbol') {
            if (n._env !== undefined) return found(n._env);
            symbolsSeen += 1;
          } else {
            const children = n._kind === 'dictionary' ? n.values : n.ops;
            if (children !== undefined && children.length > 0)
              path.push({ node, children, next: 0, seen: symbolsSeen });
            else symbolFreeNodes.add(node);
          }
        }
      }
      // The next child of the innermost node of the path that has one; a
      // node whose children are all walked leaves the path.
      let frame = path[path.length - 1];
      while (frame !== undefined && frame.next >= frame.children.length) {
        // No symbol in any node under it: a later walk skips it. A tower of
        // shared dictionaries with no symbol was walked to its bottom at
        // each `ce.function()` that built a level of it.
        if (frame.seen === symbolsSeen) symbolFreeNodes.add(frame.node);
        path.pop();
        frame = path[path.length - 1];
      }
      if (frame === undefined) break;
      node = frame.children[frame.next++];
    }
  }
  return undefined;
}

/** The boxed expressions that hold no symbol, at any depth, found by a walk
 * of `unitEnvironmentOfOperands()`. The operands of a boxed expression do
 * not change, so the record stays true. */
const symbolFreeNodes = new WeakSet<object>();

/**
 * For a boxed expression whose first symbol occurrence, in the order of
 * `unitEnvironmentOfOperands()`, has an environment: that environment. The
 * record stays true: the operands of a boxed expression do not change, so
 * the first symbol occurrence stays the same, and the environment of a
 * symbol, once set, does not change (`BoxedSymbol._env` is set at
 * construction or by `??=`). An expression whose first symbol has no
 * environment is not recorded: that symbol can gain one later. A tower
 * `Sin(Sin(…(x)))` built one level at a time was walked to `x` at each
 * level.
 */
const firstEnvironments = new WeakMap<object, UnitEnvironment>();

/** For a value definition that is the key of an entry of a unit
 * environment: the scope that held it when the first entry was written
 * (`BoxedSymbol._unitWriteScope()`). */
const definitionHomes = new WeakMap<object, object>();
registerDefinitionSideTable(definitionHomes);

/** Record that `scope` holds the value definition `def`, the key of an entry
 * of a unit environment. */
export function noteDefinitionHome(def: object, scope: object): void {
  beforeDefinitionWrite(def);
  definitionHomes.set(def, scope);
}

/** The scope recorded for the value definition `def` by
 * `noteDefinitionHome()`, or `undefined`. */
export function definitionHome<S extends object = object>(
  def: object
): S | undefined {
  return definitionHomes.get(def) as S | undefined;
}

/**
 * The environments that the occurrences of `exprs` read, with their parents
 * at any depth (rule 11 of
 * `docs/plans/2026-11-09-binding-units-slice-1-spec.md`): the environment
 * of each symbol occurrence, and the environment of each call whose head is
 * a free name (`BoxedFunction._freeHeadEnv`), which holds the `function`
 * reading of the head. The walk is that of `unitEnvironmentOfOperands()`.
 */
export function unitEnvironmentsOf(
  exprs: readonly unknown[]
): UnitEnvironment[] {
  type Node = {
    _kind?: string;
    _env?: UnitEnvironment;
    _freeHeadEnv?: UnitEnvironment;
    ops?: readonly unknown[];
    values?: readonly unknown[];
  };
  const found: UnitEnvironment[] = [];
  const stack: unknown[] = [...exprs];
  const visited = new Set<object>();
  while (stack.length > 0) {
    const node = stack.pop();
    if (typeof node !== 'object' || node === null) continue;
    if (visited.has(node)) continue;
    visited.add(node);
    const n = node as Node;
    if (n._kind === undefined) continue;
    if (n._kind === 'symbol') {
      if (n._env !== undefined) found.push(n._env);
      continue;
    }
    if (n._freeHeadEnv !== undefined) found.push(n._freeHeadEnv);
    const children = n._kind === 'dictionary' ? n.values : n.ops;
    if (children !== undefined) for (const child of children) stack.push(child);
  }
  const result: UnitEnvironment[] = [];
  const seen = new Set<UnitEnvironment>();
  while (found.length > 0) {
    const env = found.pop()!;
    if (seen.has(env)) continue;
    seen.add(env);
    result.push(env);
    found.push(...env.parents());
  }
  return result;
}

/**
 * The sum of the counters (`UnitEnvironment.counter`) of the distinct unit
 * environments of the symbols in `ops`, at any depth. The walk is the walk of
 * `unitEnvironmentOfOperands()`, but it does not stop at the first
 * environment. A counter never decreases, so the sum changes when, and only
 * when, a write changes an entry of one of these environments. A cache that
 * depends on the types that the units of the operands require keeps this sum
 * and computes its value again when the sum moved.
 */
export function unitCounterOfOperands(ops: readonly unknown[]): number {
  type Node = {
    _kind?: string;
    _env?: UnitEnvironment;
    ops?: readonly unknown[];
    values?: readonly unknown[];
  };
  const stack: unknown[] = [...ops];
  const visited = new Set<object>();
  const envs = new Set<UnitEnvironment>();
  let sum = 0;
  while (stack.length > 0) {
    const node = stack.pop();
    if (typeof node !== 'object' || node === null) continue;
    if (visited.has(node)) continue;
    visited.add(node);
    const n = node as Node;
    if (n._kind === undefined) continue;
    if (n._kind === 'symbol') {
      if (n._env !== undefined && !envs.has(n._env)) {
        envs.add(n._env);
        sum += n._env.counter;
      }
      continue;
    }
    const children = n._kind === 'dictionary' ? n.values : n.ops;
    if (children !== undefined) for (const child of children) stack.push(child);
  }
  return sum;
}

/** A number for each entry that a read of an environment found
 * (`readUnitEntry()`). */
const definitionIds = new WeakMap<object, number>();
let lastDefinitionId = 0;

/** The number of the definition or the entry `def` (`definitionIds`), or 0
 * for none. */
function definitionId(def: object | undefined): number {
  if (def === undefined) return 0;
  let id = definitionIds.get(def);
  if (id === undefined) {
    lastDefinitionId += 1;
    id = lastDefinitionId;
    definitionIds.set(def, id);
  }
  return id;
}

/**
 * The environments that the type of a free name of `exprs` can read, each
 * with its counter: a key for a cache shared between expressions whose
 * value depends on such a type (rule 9 of
 * `docs/plans/2026-11-09-binding-units-slice-1-spec.md`). They are the
 * environments of the symbol occurrences of `exprs` and the environment of
 * the operation in progress (`current`), with their parents at any depth.
 * The environment of an operation that has no entry of its own is left out,
 * and only its parents are kept: two operations on one input then give the
 * same key. The environment of the operation in progress is left out when
 * no node of `exprs` reads an environment (no symbol occurrence and no call
 * of a free head): the key of a constant expression is then the same in
 * every operation. A call of a function that has a definition is not such
 * a read: the body is not walked, and what it reads is covered by the
 * version of the definition, which the memo of the caller checks.
 * `undefined` when there is no environment.
 */
export function unitEnvironmentStamp(
  current: UnitEnvironment | undefined,
  exprs: readonly unknown[]
): Map<UnitEnvironment, number> | undefined {
  const envs: UnitEnvironment[] = [];
  let reads = false;
  type Node = {
    _kind?: string;
    _env?: UnitEnvironment;
    _freeHeadScope?: object;
    _freeHeadEnv?: UnitEnvironment;
    ops?: readonly unknown[];
    values?: readonly unknown[];
  };
  const stack: unknown[] = [...exprs];
  const visited = new Set<object>();
  while (stack.length > 0) {
    const node = stack.pop();
    if (typeof node !== 'object' || node === null) continue;
    if (visited.has(node)) continue;
    visited.add(node);
    const n = node as Node;
    if (n._kind === undefined) continue;
    if (n._kind === 'symbol') {
      reads = true;
      if (n._env !== undefined) envs.push(n._env);
      continue;
    }
    // A free head reads the environment that holds its reading as a
    // function, as in `unitEnvironmentsOf()`.
    if (n._freeHeadScope !== undefined) {
      reads = true;
      if (n._freeHeadEnv !== undefined) envs.push(n._freeHeadEnv);
    }
    const children = n._kind === 'dictionary' ? n.values : n.ops;
    if (children !== undefined) for (const child of children) stack.push(child);
  }
  if (reads && current !== undefined) envs.push(current);
  if (envs.length === 0) return undefined;
  const stamp = new Map<UnitEnvironment, number>();
  const seen = new Set<UnitEnvironment>();
  while (envs.length > 0) {
    const env = envs.pop()!;
    if (seen.has(env)) continue;
    seen.add(env);
    const parents = env.parents();
    if (env.counter !== 0 || parents.length === 0) stamp.set(env, env.counter);
    envs.push(...parents);
  }
  return stamp;
}

/** True when the two stamps of `unitEnvironmentStamp()` name the same
 * environments, each with the same counter. */
export function sameUnitEnvironmentStamp(
  a: ReadonlyMap<UnitEnvironment, number> | undefined,
  b: ReadonlyMap<UnitEnvironment, number> | undefined
): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a.size !== b.size) return false;
  for (const [env, counter] of a) if (b.get(env) !== counter) return false;
  return true;
}

/**
 * The scopes of the host: those made by `ce.createScope()` (the scope of an
 * Epsil module is one), or by `ce.pushScope()` with no argument outside an
 * operation and a boxing. The scope of a binder, of a block and of a function
 * call is not in this set, nor is a plain object given to `ce.pushScope()`:
 * library code gives such objects too. The set also holds the temporary
 * scopes that library code makes in these two ways, to compute a type
 * (`compilation/ir/lower.ts`) or to parse a name (`normalizeIdentifier()`):
 * no value boxed in them is kept.
 */
const HOST_SCOPES = new WeakSet<object>();

/**
 * Record that a host made `scope`. The body of a function defined in it runs
 * in it also when the call is made elsewhere, and a free name that the call
 * makes has its home there, as the free names of the body do
 * (`UnitEnvironment.homeScopeOf()`).
 */
export function noteHostScope(scope: object): void {
  HOST_SCOPES.add(scope);
}

/**
 * The home scope of a free name (rule 1 of
 * `docs/plans/2026-11-09-binding-units-slice-1-spec.md`) that is boxed while
 * `autoScope` is the scope that a declaration of the name would go in. It
 * is `autoScope`, or, when that is the scope of a binder (a scope with
 * `binderNames`: `Sum`, `Product`, a loop), the first scope above it that
 * is neither a binder's scope nor marked `noAutoDeclare`. A binder marks its
 * scope `noAutoDeclare` only while it is canonicalized, so a name boxed
 * later in that scope (the body of a `Sum` shifted by `subs()` when it is
 * evaluated) would otherwise get the binder's scope as its home scope, and
 * would not be the same binding as the occurrence of the same name in the
 * body (`sameBinding()`, `compare.ts`).
 */
export function freeNameHomeScope<S extends Scope>(autoScope: S): S {
  let scope = autoScope;
  while (
    (scope.binderNames !== undefined || scope.noAutoDeclare === true) &&
    scope.parent
  )
    scope = scope.parent as S;
  return scope;
}

/**
 * The names that an engine made a free name or a free call head for
 * (`noteFreeNameMade()`).
 */
const FREE_NAMES_MADE = new WeakMap<object, Set<string>>();

/**
 * Record that `engine` made a free name, or a call with a free head, of the
 * name `name`.
 */
export function noteFreeNameMade(engine: object, name: string): void {
  let names = FREE_NAMES_MADE.get(engine);
  if (names === undefined) FREE_NAMES_MADE.set(engine, (names = new Set()));
  names.add(name);
}

/**
 * True when `engine` made a free name, or a call with a free head, of the
 * name `name`. A declaration that gives such a name a value changes what an
 * expression boxed before it evaluates to, as a value write does
 * (`installsValue`, `engine-configuration-lifecycle.ts`).
 */
export function freeNameWasMade(engine: object, name: string): boolean {
  return FREE_NAMES_MADE.get(engine)?.has(name) === true;
}
