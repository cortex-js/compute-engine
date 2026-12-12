/**
 * The scopes of the file modules that a loader ran on an engine
 * (`createEpsilModuleSession()`, `src/epsil/modules.ts`), by the canonical
 * identity of each module.
 *
 * A name that a module declares or uses without declaring (a free name whose
 * home is the module scope) is written `["Module", name, id]` when the bare
 * name would read another binding where the MathJSON is boxed again
 * (`moduleQualifier()`, `library-shadowing.ts`). Reading that form back binds
 * the name in the scope registered under `id` (the canonical handler of
 * `Module`, `library/core.ts`), and is the error `module-not-loaded` when no
 * scope is registered under `id` on the engine.
 *
 * A module scope is registered after its run succeeded, when its bindings
 * no longer change (rules M1 and M3 of
 * `docs/plans/2026-12-10-ce2178-1-epsil-file-modules.md`). Two sessions of
 * one engine that load the same file register two scopes under one
 * identity: the later registration is the one that a reader binds to.
 *
 * This module imports nothing, so that the serializers can read it.
 */

type ModuleScope = {
  readonly bindings: {
    entries(): IterableIterator<[string, unknown]>;
  };
};

/** The module of each registered scope. */
const SCOPE_MODULES = new WeakMap<object, string>();

/** The module scope of each definition that a module scope binds, and the
 * name under which the scope binds it (an importer can bind it under
 * another name, `import offset as c`). */
const DEFINITION_SCOPES = new WeakMap<
  object,
  { scope: object; name: string }
>();

/** The module scopes of each engine, by identity. */
const ENGINE_MODULES = new WeakMap<object, Map<string, WeakRef<object>>>();

/**
 * Register `scope`, the scope of the module `id`, on the engine `ce`. Each
 * binding of the scope, and its value or operator definition, is recorded as
 * a definition of the module, except the bindings for which `skip` is true
 * (an import view: its definition belongs to the module that exports it).
 */
export function registerModuleScope(
  ce: object,
  id: string,
  scope: ModuleScope,
  skip: (name: string) => boolean
): void {
  noteModuleScope(id, scope, skip);
  let modules = ENGINE_MODULES.get(ce);
  if (modules === undefined) {
    modules = new Map();
    ENGINE_MODULES.set(ce, modules);
  }
  modules.set(id, new WeakRef(scope));
}

/**
 * Record `scope` as a scope of the module `id`, and each of its bindings,
 * except those for which `skip` is true, as a definition of the module, as
 * {@link registerModuleScope} does, without registering the scope on the
 * engine: `["Module", name, id]` does not read it. The interface scope of a
 * module that an editor checks (`createEpsilModuleChecker()`), whose names
 * a program reads through a namespace (`g::area`).
 */
export function noteModuleScope(
  id: string,
  scope: ModuleScope,
  skip: (name: string) => boolean
): void {
  SCOPE_MODULES.set(scope, id);
  for (const [name, binding] of scope.bindings.entries()) {
    if (skip(name) || typeof binding !== 'object' || binding === null) continue;
    DEFINITION_SCOPES.set(binding, { scope, name });
    const { value, operator } = binding as {
      value?: unknown;
      operator?: unknown;
    };
    if (typeof value === 'object' && value !== null)
      DEFINITION_SCOPES.set(value, { scope, name });
    if (typeof operator === 'object' && operator !== null)
      DEFINITION_SCOPES.set(operator, { scope, name });
  }
}

/** The module of each scope that declares the types and the protocols of a
 * module in the static pass of an editor (`createEpsilModuleChecker()`):
 * the scope that encloses the scope of the pass. It is not a scope of the
 * module for {@link moduleOfName}: a free name in it is not written with a
 * module. */
const RECORD_SCOPE_MODULES = new WeakMap<object, string>();

/** Record `scope` as a scope that declares types and protocols of the module
 * `id`, for {@link moduleOfScope} only. */
export function noteModuleRecordScope(id: string, scope: object): void {
  RECORD_SCOPE_MODULES.set(scope, id);
}

/** The identity of the module whose scope is `scope`, or that declares its
 * types in `scope` ({@link noteModuleRecordScope}): the module of a record
 * whose scope is `scope`. `undefined` for a scope of no module. */
export function moduleOfScope(scope: object): string | undefined {
  return SCOPE_MODULES.get(scope) ?? RECORD_SCOPE_MODULES.get(scope);
}

/** True when `scope` is the scope of a file module ({@link noteModuleScope}),
 * the home of the free names of the module ({@link moduleOfName}); false for
 * the scope of a static pass ({@link noteModuleRecordScope}). */
export function isFileModuleScope(scope: object): boolean {
  return SCOPE_MODULES.has(scope);
}

/** The scope registered under `id` on the engine `ce`, if it lives. */
export function registeredModuleScope<S extends object>(
  ce: object,
  id: string
): S | undefined {
  return ENGINE_MODULES.get(ce)?.get(id)?.deref() as S | undefined;
}

/** The module scope of the value or operator half of `def`: a binding
 * object made for a definition of a module (a call rebuilt with a borrowed
 * binding, `withCallableBinding()`) holds the half that the module scope
 * recorded. */
function definitionOfHalf(
  def: unknown
): { scope: object; name: string } | undefined {
  const { value, operator } = def as { value?: unknown; operator?: unknown };
  if (typeof operator === 'object' && operator !== null)
    return DEFINITION_SCOPES.get(operator);
  if (typeof value === 'object' && value !== null)
    return DEFINITION_SCOPES.get(value);
  return undefined;
}

/**
 * The module scope, the identity of the module and the name in the module
 * of a node named `name`: the module whose scope binds `def`, with the name
 * under which it binds it, or, for a free name (`def` undefined), the module
 * whose scope is `homeScope`, with `name`. `undefined` for a name of no
 * module.
 */
export function moduleOfName(
  name: string,
  def: unknown,
  homeScope: object | undefined
): { scope: object; id: string; name: string } | undefined {
  const owner =
    def !== undefined && def !== null
      ? (DEFINITION_SCOPES.get(def as object) ?? definitionOfHalf(def))
      : homeScope !== undefined
        ? { scope: homeScope, name }
        : undefined;
  if (owner === undefined) return undefined;
  const id = SCOPE_MODULES.get(owner.scope);
  return id === undefined ? undefined : { ...owner, id };
}
