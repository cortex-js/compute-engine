import type {
  BoxedDefinition,
  ComputeEngine as IComputeEngine,
  ImportSource,
  Scope,
} from './global-types.js';
import { noteScopeDeclaration } from './scope-declaration-count.js';
import { countDeclaredHolder, uncountRemovedHolder } from './engine-scope.js';
import { beforeScopeWrite } from './boxed-expression/definition-restore-point.js';
import { defIsCallableShaped, isValueDef } from './boxed-expression/utils.js';
import { lookup } from './function-utils.js';
import { scratchRootOf } from './scratch-scopes.js';
import { noteBorrowedBinding } from './engine-inspectable-scope.js';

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
  if (def === undefined)
    throw new Error(
      `Cannot import \`${sourceName}\`: the source scope has no binding of that name`
    );
  const replaced = scope.bindings.get(name);
  if (replaced !== undefined && !isImportView(scope, name))
    throw new Error(
      `Cannot import \`${name}\`: the scope already declares that name`
    );
  if (replaced === def) return;
  const shadowsCallable = defIsCallableShaped(lookup(name, scope));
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
 * of a failed declaration holds the recorded definition, and stays. Called
 * after each run of a `Program` (`library/control-structures.ts`).
 */
export function settleImportViews(scope: Scope): void {
  const views = VIEWS.get(scope);
  if (views === undefined) return;
  for (const [name, def] of views) {
    if (scope.bindings.get(name) === def) continue;
    views.delete(name);
    noteBorrowedBinding(scope, name, false);
  }
}
