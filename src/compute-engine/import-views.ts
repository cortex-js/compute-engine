import type {
  BoxedDefinition,
  ComputeEngine as IComputeEngine,
  ImportSource,
  Scope,
} from './global-types.js';
import { writtenName } from '../common/program-names.js';
import { noteScopeDeclaration } from './scope-declaration-count.js';
import { countDeclaredHolder, uncountRemovedHolder } from './engine-scope.js';
import { beforeScopeWrite } from './boxed-expression/definition-restore-point.js';
import { defIsCallableShaped, isValueDef } from './boxed-expression/utils.js';
import { lookup } from './function-utils.js';
import { scratchRootOf } from './scratch-scopes.js';
import { noteBorrowedBinding } from './engine-inspectable-scope.js';
import {
  bindDispatchReach,
  bindRecordView,
  dispatchReachOf,
  isStandInScope,
  noteNamespaceDefinition,
  recordScope,
  recordsOfName,
  scopeViewEntries,
  recordOfScope,
  recordReachedFrom,
  recordViewOf,
  resolveVisibleRecord,
  rootScope,
  unbindRecordView,
  type ScopedRecord,
} from './scoped-registry.js';
import {
  indexedProtocolsWithFunction,
  noteProtocolRegistryWrite,
} from './protocol-member-index.js';
import {
  isOperatorDef,
  protocolDispatcherMarks,
} from './boxed-expression/definition-guards.js';

/**
 * The views of each scope: the names that `bindImport()` bound in the scope,
 * with the definition, held by another scope, that each one was bound to.
 * The record is per scope and per name, not on the definition: the scope
 * that owns the definition still writes it
 * (`docs/SCOPING-MODEL.md`, "Import views"). A name is a view
 * only while the scope holds that same definition: a restore point that
 * removes the binding, and a later declaration of the name, end the view.
 */
const VIEWS = new WeakMap<Scope, Map<string, BoxedDefinition>>();

/** False until the first view is bound: the checks below cost nothing in a
 * session with no import. */
let anyView = false;

/** The names of each scope that an import binds to the record of a type or
 * of a protocol and to no definition (a protocol, a type with no
 * constructor): {@link settleImportViews} ends them when a later program
 * declares the name as a value. An entry outlives its views until a
 * settlement finds none, so a rollback point that puts a view back
 * (`recordViewsRollbackPoint()`) finds its entry. */
const RECORD_IMPORTS = new WeakMap<Scope, Set<string>>();

/** True when `name` is a view of `scope`: `scope` still holds the
 * definition that `bindImport()` bound to the name. */
export function isImportView(scope: Scope, name: string): boolean {
  const def = VIEWS.get(scope)?.get(name);
  return def !== undefined && scope.bindings.get(name) === def;
}

/**
 * The refusal of a write through a view: an `Assign`, an `AddTo`, a
 * `DefineFunction` or a `Declare` of a name whose binding, found from the
 * current scope, is a view of the scope that holds it. A `Program` makes
 * the error value `["Error", ["ErrorCode", "read-only-import", name]]` from
 * it (`programFailureValue()`, `function-utils.ts`).
 *
 * A caller identifies the error by its `name` property, not with
 * `instanceof` (see `ConstantAssignmentError`).
 */
export class ReadOnlyImportError extends Error {
  readonly code = 'read-only-import';
  /** The imported name. */
  readonly importName: string;
  constructor(importName: string) {
    super(`Cannot write \`${importName}\`: it is an imported name`);
    this.name = 'ReadOnlyImportError';
    this.importName = importName;
  }
}

/**
 * Throw a `ReadOnlyImportError` when the binding of `name` found from
 * `scope` (the scope itself, then its ancestors) is a view of the scope
 * that holds it. A name declared in a nested scope shadows the view.
 */
export function assertNotImportView(name: string, scope: Scope): void {
  if (resolvesToImportView(name, scope)) throw new ReadOnlyImportError(name);
}

/**
 * True when the binding of `name` found from `scope` (the scope itself, then
 * its ancestors) is a view of the scope that holds it.
 */
export function resolvesToImportView(name: string, scope: Scope): boolean {
  if (!anyView) return false;
  for (let s: Scope | null | undefined = scope; s; s = s.parent)
    if (s.bindings.has(name)) return isImportView(s, name);
  return false;
}

/**
 * Throw a `ReadOnlyImportError` when `scope` holds `name` as a view: a
 * declaration in `scope` would replace the view.
 */
export function assertNoOwnImportView(name: string, scope: Scope): void {
  if (anyView && isImportView(scope, name)) throw new ReadOnlyImportError(name);
}

/** The record of `name` in `table` that `scope` holds: a record that the
 * scope declared, or a record view of the scope (an import that a module
 * exports again). */
function scopeRecord<R extends ScopedRecord>(
  table: Readonly<Record<string, R>>,
  scope: Scope,
  name: string
): R | undefined {
  return recordOfScope(table[name], scope) ?? recordViewOf(table, scope, name);
}

/** Whether `scope` holds `name` in some namespace that an import can
 * read: a binding, or the record of a type or of a protocol that the scope
 * declared or imported. */
export function holdsImportableName(
  ce: IComputeEngine,
  scope: Scope,
  name: string
): boolean {
  return scope.bindings.has(name) || holdsRecord(ce, scope, name);
}

/** Whether `scope` holds the record of a type or of a protocol `name`, that
 * it declared or imported. */
export function holdsRecord(
  ce: IComputeEngine,
  scope: Scope,
  name: string
): boolean {
  return (
    scopeRecord(ce._typeRegistry, scope, name) !== undefined ||
    scopeRecord(ce._protocolRegistry, scope, name) !== undefined
  );
}

/** The namespace of the record `name` that `scope` declared or imported:
 * `type` or `protocol` (a type first: the record that a name annotates),
 * or `undefined`. For the editor (`importedRecordNames()`,
 * `src/epsil/describe-name.ts`). */
export function recordKindOf(
  ce: IComputeEngine,
  scope: Scope,
  name: string
): 'type' | 'protocol' | undefined {
  if (scopeRecord(ce._typeRegistry, scope, name) !== undefined) return 'type';
  if (scopeRecord(ce._protocolRegistry, scope, name) !== undefined)
    return 'protocol';
  return undefined;
}

/**
 * Bind or remove the record view `name` of `scope` in `table`, to `record`
 * (`undefined` removes it). Returns whether the view changed.
 */
function setRecordView<R extends ScopedRecord>(
  table: Readonly<Record<string, R>>,
  scope: Scope,
  name: string,
  record: R | undefined
): boolean {
  if (record === undefined) return unbindRecordView(table, scope, name);
  if (recordViewOf(table, scope, name) === record) return false;
  bindRecordView(table, scope, name, record, ancestorRecords(record));
  return true;
}

/**
 * The ancestors of a protocol record: its parents (the records that their
 * names resolved to when it was declared, `_parents`, `engine-protocols.ts`),
 * their parents, and so on. Empty for the record of a type. An importer of
 * a protocol dispatches the members that it inherits, through these
 * records, and does not see their names.
 */
function ancestorRecords(record: ScopedRecord): ScopedRecord[] {
  const out: ScopedRecord[] = [];
  const visit = (r: ScopedRecord) => {
    for (const p of (r as { _parents?: readonly ScopedRecord[] })._parents ??
      []) {
      if (out.includes(p)) continue;
      out.push(p);
      visit(p);
    }
  };
  visit(record);
  return out;
}

/** Tell the caches of `ce` that the record views of a scope changed: the
 * records that a type or a protocol name reads there are others. */
function noteRecordViewsChanged(ce: IComputeEngine, protocols: boolean): void {
  if (protocols) {
    noteProtocolRegistryWrite(ce._protocolRegistry);
    ce._noteConformanceRegistryChange();
  }
  ce._noteStateEvent({ kind: 'config' });
}

/**
 * The member that the dispatcher `def` serves, and the protocols that it
 * dispatches through in `scope`: those that `scope` sees, by name or by a
 * reach of its own (a re-export). The member is the name of the
 * dispatcher, not the name of the binding (`import area as measure`).
 * `undefined` when `def` is not a dispatcher.
 */
function dispatchedProtocols(
  ce: IComputeEngine,
  def: BoxedDefinition | undefined,
  scope: Scope
): { member: string; records: readonly ScopedRecord[] } | undefined {
  if (def === undefined || !isOperatorDef(def)) return undefined;
  const { member } = protocolDispatcherMarks(def.operator);
  if (member === undefined) return undefined;
  const registry = ce._protocolRegistry;
  const root = rootScope(ce);
  return {
    member,
    records: indexedProtocolsWithFunction(registry, member).filter(
      (r) =>
        resolveVisibleRecord(registry, r.name, scope, root) === r ||
        recordReachedFrom(registry, r, scope, root, member)
    ),
  };
}

/** See `IComputeEngine.bindImport()`. */
export function bindImport(
  ce: IComputeEngine,
  name: string,
  source: ImportSource,
  scope?: Scope
): void {
  scope ??= ce.context.lexicalScope;
  const sourceName = source.name ?? name;
  const def: BoxedDefinition | undefined =
    source.scope.bindings.get(sourceName);
  // Every namespace of the name (E1): the definition, and the record of a
  // type or of a protocol. A type and its constructor are one item.
  const type = scopeRecord(ce._typeRegistry, source.scope, sourceName);
  const protocol = scopeRecord(ce._protocolRegistry, source.scope, sourceName);
  if (def === undefined && type === undefined && protocol === undefined)
    throw new Error(
      `Cannot import \`${sourceName}\`: the source scope has no binding of that name`
    );
  const replaced = scope.bindings.get(name);
  if (
    (replaced !== undefined && !isImportView(scope, name)) ||
    recordOfScope(ce._typeRegistry[name], scope) !== undefined ||
    recordOfScope(ce._protocolRegistry[name], scope) !== undefined
  )
    throw new Error(
      `Cannot import \`${name}\`: the scope already declares that name`
    );
  // A view of a definition that an earlier import bound goes, before the
  // views of the records are bound (its removal takes them too).
  if (def === undefined && replaced !== undefined)
    unbindValueView(ce, scope, name);
  const typeChanged = setRecordView(ce._typeRegistry, scope, name, type);
  const protocolChanged = setRecordView(
    ce._protocolRegistry,
    scope,
    name,
    protocol
  );
  // The member of a protocol (its dispatcher) dispatches through the
  // protocols that declare it in the source scope, also where `scope` does
  // not see them by name.
  const dispatched = dispatchedProtocols(ce, def, source.scope);
  const reachChanged = bindDispatchReach(
    ce._protocolRegistry,
    scope,
    name,
    dispatched?.member ?? name,
    dispatched?.records ?? []
  );
  if (typeChanged || protocolChanged || reachChanged)
    noteRecordViewsChanged(ce, protocolChanged || reachChanged);
  if (def === undefined) {
    if (type !== undefined || protocol !== undefined) {
      let names = RECORD_IMPORTS.get(scope);
      if (names === undefined) RECORD_IMPORTS.set(scope, (names = new Set()));
      names.add(name);
    }
    return;
  }
  if (replaced === def) return;
  bindValueView(ce, scope, name, def, replaced);
}

/** Bind `name` in `scope` to `def`, a definition of another scope, as a
 * view, in place of `replaced`. */
function bindValueView(
  ce: IComputeEngine,
  scope: Scope,
  name: string,
  def: BoxedDefinition,
  replaced: BoxedDefinition | undefined
): void {
  const shadowsCallable = defIsCallableShaped(lookup(name, scope));
  // A namespace that the view replaces goes with its members.
  if (replaced !== undefined) unbindNamespaceMembers(ce, scope, name, replaced);
  beforeScopeWrite(ce, scope, name);
  scope.bindings.set(name, def);
  let views = VIEWS.get(scope);
  if (views === undefined) VIEWS.set(scope, (views = new Map()));
  views.set(name, def);
  anyView = true;
  // The scope holds the definition and does not own it: its `dispose()`
  // leaves the definition alone, as for a definition given to
  // `createScope()`.
  noteBorrowedBinding(scope, name, true);
  // A live frame of `scope` holds the definition, so that the pop of a frame
  // of the source scope does not dispose it (`countDeclaredHolder`).
  if (isValueDef(def)) countDeclaredHolder(ce, scope, def.value);
  if (replaced !== undefined && isValueDef(replaced))
    uncountRemovedHolder(ce, scope, replaced.value);
  noteScopeDeclaration(scope);
  ce._noteStateEvent({
    kind: 'declare',
    callable: defIsCallableShaped(def),
    shadowsCallable,
    changesFrameBinding: true,
  });
}

/**
 * Remove the view `name` of `scope`: the binding, its record, and the count
 * of the definition as held by the live frames of `scope`. A top-level
 * declaration of a program replaces a view that an earlier program left in
 * its scope (`canonicalSequence()`, `library/control-structures.ts`).
 *
 * With `keepRecord`, the record and the borrowed mark stay: the hoisted
 * `Declare` of a program keeps the view as the previous binding of the
 * name, which its initializer reads and which a failed declaration puts
 * back, and a binding put back that holds the recorded definition is a view
 * again (`isImportView()`). `settleImportViews()` drops the record and the
 * mark after the run when the declaration succeeded.
 */
export function removeImportView(
  ce: IComputeEngine,
  scope: Scope,
  name: string,
  keepRecord = false
): boolean {
  const def = scope.bindings.get(name);
  if (def === undefined || !isImportView(scope, name)) return false;
  beforeScopeWrite(ce, scope, name);
  scope.bindings.delete(name);
  if (!keepRecord) {
    VIEWS.get(scope)?.delete(name);
    noteBorrowedBinding(scope, name, false);
    // One name, every namespace (E1): the views of its type and of its
    // protocol go too.
    unbindRecordViews(ce, scope, name);
    unbindNamespaceMembers(ce, scope, name, def);
  }
  if (isValueDef(def)) uncountRemovedHolder(ce, scope, def.value);
  noteScopeDeclaration(scope);
  return true;
}

/** See `IComputeEngine.unbindImport()`. */
export function unbindImport(
  ce: IComputeEngine,
  name: string,
  scope?: Scope
): boolean {
  scope ??= ce.context.lexicalScope;
  // The views of a type and of a protocol go with the view of the value.
  const records = unbindRecordViews(ce, scope, name);
  return unbindValueView(ce, scope, name) || records;
}

/** Remove the views of the type and of the protocol `name` of `scope`, and
 * the reach of its member. Returns whether one was removed. An import of a
 * name of a library operator has two views, one under the name that type text
 * reads and one under the name of the program's own definitions
 * (`programName()`): the first goes with the second. */
function unbindRecordViews(
  ce: IComputeEngine,
  scope: Scope,
  name: string
): boolean {
  const written = writtenName(name);
  if (written !== name) {
    const removed = unbindRecordViews(ce, scope, written);
    return unbindRecordViewsOf(ce, scope, name) || removed;
  }
  return unbindRecordViewsOf(ce, scope, name);
}

function unbindRecordViewsOf(
  ce: IComputeEngine,
  scope: Scope,
  name: string
): boolean {
  const typeChanged = unbindRecordView(ce._typeRegistry, scope, name);
  const protocolView = unbindRecordView(ce._protocolRegistry, scope, name);
  const reach = bindDispatchReach(ce._protocolRegistry, scope, name, name, []);
  const protocolChanged = protocolView || reach;
  if (typeChanged || protocolChanged)
    noteRecordViewsChanged(ce, protocolChanged);
  return typeChanged || protocolChanged;
}

/** Remove the view `name` of a definition in `scope`, with the events of
 * the removal of a binding. */
function unbindValueView(
  ce: IComputeEngine,
  scope: Scope,
  name: string
): boolean {
  const def = scope.bindings.get(name);
  if (def === undefined || !removeImportView(ce, scope, name)) return false;
  // The name resolves to another binding, or to none, from `scope` now:
  // the same events as the removal of a binding (`retireBindingRecord()`,
  // `engine-declarations.ts`), so that the type, value and callable caches
  // advance. The record is not retired: it is the owner's live definition.
  ce._noteStateEvent({
    kind: 'binding-repair',
    ...(scratchRootOf(ce, scope) !== undefined ? { scratch: true } : {}),
  });
  ce._noteStateEvent({
    kind: 'redefine',
    callableBefore: defIsCallableShaped(def),
    callableAfter: true,
  });
  return true;
}

/**
 * End each view of `scope` whose binding no longer holds the recorded
 * definition: a declaration of a program replaced it
 * (`removeImportView(…, true)`) and succeeded, or another route removed it.
 * The record and the borrowed mark go, so the scope owns the definition it
 * holds now, and `dispose()` releases it. A view put back by the rollback
 * of a failed declaration holds the recorded definition, and stays. The
 * views of the type and of the protocol of an ended view go with it (E1).
 * An import of a type or of a protocol with no definition ends when the
 * scope now declares the name as a value: a declaration that failed
 * declared nothing, and the import stays. Called after each run of a
 * `Program` (`library/control-structures.ts`).
 */
export function settleImportViews(ce: IComputeEngine, scope: Scope): void {
  const views = VIEWS.get(scope);
  if (views !== undefined)
    for (const [name, def] of views) {
      if (scope.bindings.get(name) === def) continue;
      views.delete(name);
      noteBorrowedBinding(scope, name, false);
      unbindRecordViews(ce, scope, name);
      unbindNamespaceMembers(ce, scope, name, def);
    }
  const records = RECORD_IMPORTS.get(scope);
  if (records === undefined) return;
  for (const name of records) {
    if (
      recordViewOf(ce._typeRegistry, scope, name) === undefined &&
      recordViewOf(ce._protocolRegistry, scope, name) === undefined
    ) {
      records.delete(name);
      continue;
    }
    if (scope.bindings.has(name) && !isImportView(scope, name)) {
      records.delete(name);
      unbindRecordViews(ce, scope, name);
    }
  }
}

/**
 * Remove the import `name` of `scope` when it holds the record of a type or
 * of a protocol: a declaration of the name in `scope` replaces it, with the
 * view of its constructor, as a declaration of a later program replaces the
 * view of a value (`canonicalSequence()`).
 */
export function unbindReplacedImport(
  ce: IComputeEngine,
  name: string,
  scope: Scope
): (() => void) | undefined {
  const types = ce._typeRegistry;
  const protocols = ce._protocolRegistry;
  const type = recordViewOf(types, scope, name);
  const protocol = recordViewOf(protocols, scope, name);
  if (type === undefined && protocol === undefined) return undefined;
  const reach = dispatchReachOf(protocols, scope, name);
  const def = isImportView(scope, name) ? scope.bindings.get(name) : undefined;
  unbindImport(ce, name, scope);
  // The import as it was, for a declaration that fails.
  return () => {
    if (type !== undefined) bindRecordView(types, scope, name, type);
    if (protocol !== undefined)
      bindRecordView(
        protocols,
        scope,
        name,
        protocol,
        ancestorRecords(protocol)
      );
    if (reach !== undefined)
      bindDispatchReach(protocols, scope, name, reach.member, reach.records);
    noteRecordViewsChanged(ce, protocol !== undefined || reach !== undefined);
    if (def !== undefined && !scope.bindings.has(name))
      bindValueView(ce, scope, name, def, undefined);
  };
}

/**
 * Run `declare`, a declaration of the type or the protocol `name` in the
 * scope that declares now, in place of an import of `name` that an earlier
 * program left there ({@link unbindReplacedImport}). A declaration that
 * throws puts the import back. In the static pre-pass, the import stays.
 */
export function replacingImport(
  ce: IComputeEngine,
  name: string,
  scope: Scope,
  declare: () => void
): void {
  const restore =
    ce._staticTypeCheckDepth > 0
      ? undefined
      : unbindReplacedImport(ce, name, scope);
  try {
    declare();
  } catch (e) {
    restore?.();
    throw e;
  }
}

/**
 * Keep the types and the protocols of the static pass of an Epsil file
 * module in an editor in its interface scope `into` (the scope of the
 * pass): the records that `owners` declare, and the record views and the
 * reach that they hold (the imports of the module). Called before the
 * pass puts the registries back; the function that it returns, called
 * after, binds each of them as a record view of `into`. The registries
 * then hold none of them: only `into`, and the scopes that import from it,
 * see them (`docs/plans/2026-12-10-ce2178-2-epsil-module-types.md`,
 * section 5).
 */
export function keepScopeRecords(
  ce: IComputeEngine,
  owners: readonly Scope[],
  into: Scope
): () => void {
  const kept: Array<() => void> = [];
  for (const table of [ce._typeRegistry, ce._protocolRegistry] as Array<
    Readonly<Record<string, ScopedRecord>>
  >) {
    for (const name of Object.keys(table))
      for (const record of recordsOfName(table[name]))
        if (owners.includes(recordScope(record) as Scope))
          kept.push(() =>
            bindRecordView(table, into, name, record, ancestorRecords(record))
          );
    for (const owner of owners) {
      const { views, reach } = scopeViewEntries(table, owner);
      for (const v of views)
        kept.push(() =>
          bindRecordView(table, into, v.name, v.record, v.ancestors)
        );
      for (const r of reach)
        kept.push(() =>
          bindDispatchReach(table, into, r.name, r.member, r.records)
        );
    }
  }
  return () => {
    for (const keep of kept) keep();
    if (kept.length > 0) noteRecordViewsChanged(ce, true);
  };
}

/** Remove every record view and every reach of `scope`: the interface scope
 * of a module that an editor checks again ({@link keepScopeRecords}). */
export function dropScopeRecords(ce: IComputeEngine, scope: Scope): void {
  let changed = false;
  for (const table of [ce._typeRegistry, ce._protocolRegistry]) {
    const { views, reach } = scopeViewEntries(table, scope);
    for (const v of views)
      changed = unbindRecordView(table, scope, v.name) || changed;
    for (const r of reach)
      changed =
        bindDispatchReach(table, scope, r.name, r.member, []) || changed;
  }
  if (changed) noteRecordViewsChanged(ce, true);
}

/** The members of each namespace, by the definition that the local name of
 * the namespace is bound to ({@link bindNamespace}). */
const NAMESPACES = new WeakMap<object, ReadonlyMap<string, ImportSource>>();

/**
 * Bind the namespace `local` in `scope`: `import "./geometry.epsil" as g`
 * (`docs/plans/2026-12-10-ce2178-2-epsil-module-types.md`, section 6).
 * `members` holds, by name, the source of each name that the module
 * exports. Each member is a view `g::name` of the scope, in every namespace
 * of the name (`bindImport()`): the type text `g::Point` reads the record
 * through it. `local` is a view of a constant whose value is the error
 * `namespace-as-value`, which replaces the name where it is boxed: a
 * namespace is not a value. The canonical handler of `Module` reads the
 * members ({@link namespaceMembers}).
 */
export function bindNamespace(
  ce: IComputeEngine,
  scope: Scope,
  local: string,
  members: ReadonlyMap<string, ImportSource>
): void {
  const holder = ce.createScope({});
  ce._inScope(holder, () =>
    ce.declare(local, {
      value: ce.error(['namespace-as-value', local]),
      isConstant: true,
      holdUntil: 'never',
    })
  );
  const def = holder.bindings.get(local)!;
  NAMESPACES.set(def, members);
  noteNamespaceDefinition(def);
  // `local` first: a namespace of the same name that an earlier program
  // bound in `scope` (a REPL, a second run) goes with its members when the
  // view is replaced (`bindValueView()`), before the new members are bound.
  bindImport(ce, local, { scope: holder }, scope);
  // A source with no name is the name of the member in its module, not
  // `local::name`.
  for (const [name, source] of members)
    bindImport(
      ce,
      `${local}::${name}`,
      { ...source, name: source.name ?? name },
      scope
    );
}

/** Remove the views `local::name` of `scope` that the namespace `def`
 * bound, in every namespace of each name ({@link unbindImport}). Nothing
 * when `def` is not a namespace. */
function unbindNamespaceMembers(
  ce: IComputeEngine,
  scope: Scope,
  local: string,
  def: BoxedDefinition
): void {
  const members = NAMESPACES.get(def);
  if (members === undefined) return;
  for (const name of members.keys())
    unbindImport(ce, `${local}::${name}`, scope);
}

/** The members of the namespace `local` that code in `scope` reads, or
 * `undefined` when no scope of its chain binds the namespace
 * ({@link bindNamespace}). The qualifier of `g::name` is a module name, as
 * `std` is: a local `g` that is not a namespace does not hide it. */
export function namespaceMembers(
  scope: Scope | null | undefined,
  local: string
): ReadonlyMap<string, ImportSource> | undefined {
  for (; scope !== null && scope !== undefined; scope = scope.parent) {
    const def = scope.bindings.get(local);
    const members = def === undefined ? undefined : NAMESPACES.get(def);
    if (members !== undefined) return members;
    // A declaration of a program replaces the namespace of an earlier
    // program in the static pre-pass too.
    if (def !== undefined && isStandInScope(scope)) return undefined;
  }
  return undefined;
}
