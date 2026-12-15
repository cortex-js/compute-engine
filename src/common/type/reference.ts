import type { Type, TypeReference } from './types.js';

/**
 * Applied references to a parameterized NOMINAL type — the one node shape
 * `docs/TYPE-SYSTEM.md` adds.
 *
 * An application (`tree<integer>`) is a DISTINCT object from the declaration
 * record held in the scope (one record, many applications), but its `def` must
 * still track that record: the placeholder is installed BEFORE the body parses,
 * so a recursive `tree<T>` inside `tree`'s own definition is built while `def`
 * is still `undefined`. A snapshot would freeze that. `def` is therefore an
 * accessor delegating to the record, and every rebuild goes through
 * {@link withTypeArguments} so the delegation survives.
 *
 * The record itself is reachable through a NON-ENUMERABLE `decl` back-pointer
 * (read with {@link declarationOf}): the consumers that need the declared
 * parameters — the variance-aware subtype rule, field access at an
 * instantiated body — run below the resolver and cannot look the name up.
 * Non-enumerable is load-bearing: `subtype.ts`'s de-dup key drops `def` BY
 * NAME before `JSON.stringify`, so an enumerable back edge under any other
 * name would re-introduce the circular-structure throw. For the same reason
 * the record's `typeParams` are NOT copied onto the application — an
 * enumerable `typeParams` would make an application read as a DECLARATION
 * everywhere the two are told apart.
 */
export function applyTypeReference(
  record: TypeReference,
  args: Type[]
): TypeReference {
  const applied = {
    kind: 'reference',
    name: record.name,
    args,
  } as TypeReference;
  // The identity key of a record that is not the first of its name
  // (`Point#2`): set when the record is made, so a copy is exact.
  if (record.key !== undefined) applied.key = record.key;
  Object.defineProperty(applied, 'def', {
    get: () => record.def,
    enumerable: true,
    configurable: true,
  });
  // `alias` delegates for the SAME reason `def` does, and it was a snapshot
  // until 2026-08-11. A forward reference is created by use, while the record
  // is still the nominal-by-default placeholder (`alias: false`); the
  // declaration that fulfils it may be a `type alias`, which flips the record
  // to `true`. An application built before that kept the stale `false`, so
  // `subtype.ts` refused to unfold it — the sum was declarable and its
  // members were then rejected at the first construction that went through a
  // variant payload (`expected list<tree<T>>, got list<node<T>^1>`).
  Object.defineProperty(applied, 'alias', {
    get: () => record.alias,
    set: (v: boolean) => {
      record.alias = v;
    },
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(applied, 'decl', {
    value: record,
    enumerable: false,
    configurable: true,
  });
  return applied;
}

/** The DECLARATION record behind a reference: the back-pointer for an applied
 * one, the reference itself for a declaration record or an unparameterized
 * use. Total — a caller never has to case-split on which it holds. */
export function declarationOf(ref: TypeReference): TypeReference {
  return (ref as { decl?: TypeReference }).decl ?? ref;
}

/**
 * `ref` with a new argument list — the rebuild every structural walker
 * (substitution, ground skeleton) needs.
 *
 * Copies property DESCRIPTORS, not values, so the `def` accessor installed by
 * {@link applyTypeReference} keeps pointing at the declaration record.
 */
export function withTypeArguments(
  ref: TypeReference,
  args: Type[]
): TypeReference {
  if (args === ref.args) return ref;
  const descriptors = Object.getOwnPropertyDescriptors(ref);
  descriptors.args = {
    value: args,
    writable: true,
    enumerable: true,
    configurable: true,
  };
  return Object.create(
    Object.getPrototypeOf(ref),
    descriptors
  ) as TypeReference;
}

/**
 * The argument counts of every use of a not-yet-declared (forward) reference —
 * `0` for a bare `type forest`, `n` for an applied `type forest<T, U>`.
 *
 * A forward reference is created by USE, so its arity is known only from the
 * uses; the declaration that fulfills it is checked against all of them
 * (design §4.2, replacing the earlier "a forward reference cannot be declared
 * generic" restriction). Stored NON-ENUMERABLY: the placeholder record is
 * itself a `Type` node captured by the bodies that mention it, and this is
 * bookkeeping, not structure — it must not reach a serialization or a
 * de-duplication key.
 */
const FORWARD_ARITY = '_forwardArity';

export function recordForwardArity(record: TypeReference, count: number): void {
  const holder = record as { _forwardArity?: Set<number> };
  if (holder._forwardArity === undefined)
    Object.defineProperty(record, FORWARD_ARITY, {
      value: new Set<number>(),
      enumerable: false,
      writable: true,
      configurable: true,
    });
  holder._forwardArity!.add(count);
}

export function forwardArities(
  record: TypeReference
): ReadonlySet<number> | undefined {
  return (record as { _forwardArity?: Set<number> })._forwardArity;
}

/**
 * A use of a reference with no definition as a cell type of a list with
 * dimensions: a recursive alias inside its own body (`list<tree^2>` in
 * `type alias tree = integer | list<tree^2>`), or a forward reference.
 * `spelling` is the list type that holds the cells, and `ref` is the
 * reference as written, with its type arguments (`Cell<list<integer>>`).
 *
 * The cells of a list with dimensions cannot be lists
 * (`cellTypeMayCarryDimensions` in `primitive.ts`). The type builder accepts
 * a reference with no definition as a cell type, because it cannot tell yet
 * what the reference denotes, and records the use on the declaration record.
 * The declaration of an alias that gives the record its definition checks
 * the rule again against that definition, at the arguments of each use.
 * Stored non-enumerably, as {@link recordForwardArity} stores its arities:
 * this is bookkeeping, not structure. The uses of a record are keyed by the
 * spelling of `ref`, so that each application is kept once.
 */
export type ShapedCellUse = { spelling: string; ref: TypeReference };

const SHAPED_CELL_USES = '_shapedCellUses';

/** The uses that the current declaration added, so that its rollback can
 * remove them (`collectShapedCellUses`). */
let shapedCellJournal: [TypeReference, string][] | undefined;

/** The number of calls of {@link recordShapedCellUse}. A parse whose result
 * depends on a record of a use is not cached: a cache hit would not record
 * the use again (`cacheResolvedResult` in `parse.ts`). */
let shapedCellUseCalls = 0;

export function recordShapedCellUse(
  ref: TypeReference,
  key: string,
  spelling: string
): void {
  shapedCellUseCalls += 1;
  const record = declarationOf(ref);
  let uses = shapedCellUses(record) as Map<string, ShapedCellUse> | undefined;
  if (uses === undefined) {
    uses = new Map();
    setShapedCellUses(record, uses);
  }
  if (uses.has(key)) return;
  uses.set(key, { spelling, ref });
  shapedCellJournal?.push([record, key]);
}

export function shapedCellUses(
  record: TypeReference
): ReadonlyMap<string, ShapedCellUse> | undefined {
  return (record as { _shapedCellUses?: Map<string, ShapedCellUse> })
    ._shapedCellUses;
}

/** Replace the uses of `record`: the rollback of the static pre-pass puts
 * back a copy that it took before the pass. */
export function setShapedCellUses(
  record: TypeReference,
  uses: ReadonlyMap<string, ShapedCellUse> | undefined
): void {
  if (uses === undefined) {
    delete (record as { _shapedCellUses?: unknown })._shapedCellUses;
    return;
  }
  Object.defineProperty(record, SHAPED_CELL_USES, {
    value: uses,
    enumerable: false,
    writable: true,
    configurable: true,
  });
}

export function shapedCellUseCount(): number {
  return shapedCellUseCalls;
}

/** The number of calls of {@link noteShapedCellCheck}: the type builder
 * accepted a cell type of a list with dimensions that can hold a reference
 * (a reference, a union or an intersection). A cached parse that did so is
 * checked again on a hit (`currentResolvedEntry` in `parse.ts`): a rollback
 * can remove a definition that the cell type reached, and the parse would
 * then record a use. */
let shapedCellCheckCalls = 0;

export function noteShapedCellCheck(): void {
  shapedCellCheckCalls += 1;
}

export function shapedCellCheckCount(): number {
  return shapedCellCheckCalls;
}

/** Run `f`, and append to `journal` each use that it records. When `f`
 * throws, the uses that it recorded are removed: a spelling that was refused
 * places no cell type. When `f` returns, an enclosing collection gets the
 * uses too, so that its rollback removes them. */
export function collectShapedCellUses<T>(
  journal: [TypeReference, string][],
  f: () => T
): T {
  const outer = shapedCellJournal;
  shapedCellJournal = journal;
  const start = journal.length;
  let result: T;
  try {
    result = f();
  } catch (e) {
    shapedCellJournal = outer;
    removeShapedCellUses(journal.splice(start));
    throw e;
  }
  shapedCellJournal = outer;
  outer?.push(...journal.slice(start));
  return result;
}

/** Remove the uses that `journal` holds. */
function removeShapedCellUses(
  journal: readonly [TypeReference, string][]
): void {
  for (const [record, key] of journal) {
    const uses = shapedCellUses(record) as
      Map<string, ShapedCellUse> | undefined;
    uses?.delete(key);
    if (uses?.size === 0) setShapedCellUses(record, undefined);
  }
}

/** The identity key of a nominal reference: the key of its record
 * (`Point#2`) when the record is not the first of its name, else the name
 * (`docs/plans/2026-11-30-scoped-types-and-protocols.md`, section 3.2). Two
 * references are the same nominal type exactly when their keys are equal. */
export function referenceKey(ref: Readonly<TypeReference>): string {
  return ref.key ?? ref.name;
}
