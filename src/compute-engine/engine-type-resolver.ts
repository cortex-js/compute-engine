import { assertDocumentRegistryWritable } from './document-registry-lifetime.js';
import type {
  Type,
  TypeParameter,
  TypeReference,
  TypeResolver,
} from '../common/type/types.js';
import { isSubtype } from '../common/type/subtype.js';
import { TypeVariableError } from '../common/type/instantiate.js';
import {
  conditionalTargetInstance,
  conditionalTargetMayApply,
  targetMayFit,
} from '../common/type/conditional-conformance.js';
import { typeToDedupKey } from '../common/type/serialize.js';
import {
  enterRecord,
  recordKey,
  recordOfKey,
  recordScope,
  recordsOfName,
  resolveVisibleRecord,
  rootScope,
  visibleNames,
  type ResolvedNames,
  type ScopedRecord,
  type ScopeLike,
  type TypeNamesContext,
} from './scoped-registry.js';
import { heldEdges, someProtocolEdge } from './conformance-store.js';
import type { ProtocolRecord } from './types-engine.js';

/** The resolver's window onto its engine: the engine-level type registry, the
 * protocol registry the conformance oracle reads, and the stack of evaluation
 * contexts, whose top is the scope a name is read in.
 *
 * The tables are keyed by name; each record holds the scope that declared it,
 * and a name declared in several scopes has the others in a list on the
 * record in the table (`scoped-registry.ts`,
 * `docs/plans/2026-11-30-scoped-types-and-protocols.md`, section 3.1). The
 * `TypeResolver` interface is the seam: consumers are unaware of the backing
 * store.
 *
 * The protocol registry is described STRUCTURALLY (only the conformance
 * targets are read) so this module needs no engine type import: the real
 * `Record<string, ProtocolRecord>` satisfies it.
 */
export type TypeResolverHost = {
  _typeRegistry: Record<string, TypeReference>;
  _protocolRegistry?: Record<
    string,
    {
      name: string;
      key?: string;
      conformances: ReadonlyArray<{ target: Type; where?: TypeParameter[] }>;
    }
  >;
  /** The evaluation contexts: the first holds the root (library) scope, the
   * last the current scope. Absent on a host with no scopes. */
  _evalContextStack?: ReadonlyArray<{
    readonly lexicalScope: ScopeLike;
    readonly name?: string;
  }>;
  /** Above zero while the Epsil static pre-pass runs (`static-diagnostics.ts`). */
  _staticTypeCheckDepth?: number;
  /** The batch of the program that runs now, if any: the unit of a forward
   * reference made while it runs. */
  _epsilBatchId?: number;
  /** The table of resolved type names in force, if any
   * ({@link TypeNamesContext}). */
  _typeNames?: TypeNamesContext;
};

/** Run `fn` with `context` as the table of resolved type names of `host`. */
export function withTypeNames<T>(
  host: TypeResolverHost,
  context: TypeNamesContext | undefined,
  fn: () => T
): T {
  const saved = host._typeNames;
  host._typeNames = context;
  try {
    return fn();
  } finally {
    host._typeNames = saved;
  }
}

/**
 * Run `fn`, the preparation of a program of the batch `batch` that declares
 * the type names `own`, with a table of resolved names (section 3.3). A
 * program prepared inside the preparation of a program of the same batch (a
 * nested `Program`) shares its table. With no batch, `fn` runs with no table.
 */
export function withProgramTypeNames<T>(
  host: TypeResolverHost,
  batch: number | undefined,
  own: ReadonlySet<string>,
  fn: () => T
): T {
  if (batch === undefined) return fn();
  const outer = host._typeNames;
  if (outer?.record === true && outer.batch === batch) {
    if (own.size === 0) return fn();
    return withTypeNames(
      host,
      { ...outer, own: new Set([...(outer.own ?? []), ...own]) },
      fn
    );
  }
  return withTypeNames(
    host,
    {
      table: new Map(),
      record: true,
      own,
      scope: declarationScope(host),
      batch,
    },
    fn
  );
}

/** Run `fn`, the parse of text that a declaration stored, with the table of
 * resolved names of the program that declared it (section 3.3). With no
 * table, `fn` runs as it is. */
export function withStoredTypeNames<T>(
  host: TypeResolverHost,
  table: ResolvedNames | undefined,
  fn: () => T
): T {
  if (table === undefined) return fn();
  return withTypeNames(host, { table, record: false }, fn);
}

/**
 * `base`, reading first the table of resolved names `table` of the program
 * that declared a record: the resolver of a parse of text that the record
 * stores (a requirement of a protocol, the type of a property), so the text
 * names the records it named when the program ran (section 3.3, C2). With
 * no table, `base`.
 */
export function storedTextResolver(
  base: TypeResolver,
  table: ResolvedNames | undefined
): TypeResolver {
  if (table === undefined || table.size === 0) return base;
  const pinned = (name: string) => table.get(name) as TypeReference | undefined;
  return {
    get names() {
      return base.names;
    },
    resolve: (name: string) => pinned(name) ?? base.resolve(name),
    forward: (name: string) => pinned(name) ?? base.forward(name),
    conformsTo: base.conformsTo,
    // A protocol of a `where … is P` slot resolves through the table too.
    protocolKey: (name: string) => {
      const record = table.get(protocolNameKey(name));
      return record !== undefined
        ? recordKey(record)
        : base.protocolKey?.(name);
    },
  };
}

/** The key under which a table of resolved names holds the protocol `name`:
 * a protocol and a type never share a name, but the two are kept apart all
 * the same, since the table is read as a table of types. */
function protocolNameKey(name: string): string {
  return `protocol ${name}`;
}

/** The table that a declaration made now gives its record: the table of the
 * program that is prepared, if any. */
export function declarationTypeNames(
  host: TypeResolverHost
): ResolvedNames | undefined {
  const context = host._typeNames;
  return context?.record === true ? context.table : undefined;
}

/** The scope a name is read in now: the current lexical scope. */
function currentScope(host: TypeResolverHost): ScopeLike | undefined {
  const stack = host._evalContextStack;
  return stack === undefined || stack.length === 0
    ? undefined
    : stack[stack.length - 1].lexicalScope;
}

/**
 * The scope that a declaration made now belongs to: the current lexical
 * scope, except in the frame that the Epsil static pre-pass pushes to check a
 * program (`epsil:static-check`), which stands for the scope the program
 * runs in, its parent. The pre-pass rolls back what it declares, and its
 * declarations meet the records of that scope as the run does.
 */
export function declarationScope(
  host: TypeResolverHost
): ScopeLike | undefined {
  const stack = host._evalContextStack;
  if (stack === undefined || stack.length === 0) return undefined;
  const top = stack[stack.length - 1];
  if (
    (host._staticTypeCheckDepth ?? 0) > 0 &&
    top.name === 'epsil:static-check' &&
    top.lexicalScope.parent
  )
    return top.lexicalScope.parent;
  return top.lexicalScope;
}

/** The record of the type `name` that code in `reading` sees
 * (section 3.1, steps 1 to 3), a record view included. */
export function resolveTypeRecord(
  host: TypeResolverHost,
  name: string,
  reading: ScopeLike | undefined = currentScope(host)
): TypeReference | undefined {
  return resolveVisibleRecord(
    host._typeRegistry,
    name,
    reading,
    rootScope(host)
  );
}

/** The record of the protocol `name` that code in `reading` sees
 * (section 3.1, steps 1 to 3), a record view included. */
export function resolveProtocolRecord<
  R extends NonNullable<TypeResolverHost['_protocolRegistry']>[string],
>(
  host: TypeResolverHost & { _protocolRegistry?: Record<string, R> },
  name: string,
  reading: ScopeLike | undefined = currentScope(host)
): R | undefined {
  const registry = host._protocolRegistry;
  if (registry === undefined) return undefined;
  return resolveVisibleRecord(registry, name, reading, rootScope(host));
}

export function createTypeResolver(host: TypeResolverHost): TypeResolver {
  const readingScope = () => currentScope(host);

  /** The record of the type `name` for a parse now: the table of resolved
   * names first, then the scope chain. While a program is prepared, a name
   * that the program declares resolves only to a record of the scope that
   * declares now (or of the root), so a forward reference makes the
   * program's own record (C1); the answer goes in the table. */
  const lookup = (name: string): TypeReference | undefined => {
    const context = host._typeNames;
    const pinned = context?.table.get(name) as TypeReference | undefined;
    // While a program is prepared, a record that a failed declaration rolled
    // back is no longer in the registry, and the name is resolved again.
    if (
      pinned !== undefined &&
      (context!.record !== true ||
        (host._typeRegistry[name] !== undefined &&
          recordsOfName(host._typeRegistry[name]).includes(pinned)))
    )
      return pinned;
    let type = resolveTypeRecord(host, name, readingScope());
    if (type !== undefined && context?.own?.has(name) === true) {
      const owner = recordScope(type);
      if (
        owner !== undefined &&
        owner !== rootScope(host) &&
        owner !== (context.scope ?? declarationScope(host))
      )
        type = undefined;
    }
    if (type !== undefined && context?.record === true)
      context.table.set(name, type);
    return type;
  };
  /** The (type, protocol) questions currently being answered.
   *
   * A CONDITIONAL conformance makes `conformsTo` RECURSIVE — deciding
   * `list<list<string>> is Comparable` through
   * `type list<T> is Comparable where T is Comparable` asks
   * `list<string> is Comparable`, which asks `string is Comparable`. That
   * recursion terminates on its own (the receiver shrinks at every step), but a
   * self-referential conformance reached through a RECURSIVE type would not, so
   * re-entry on the same question answers `false` — "not proven", the safe
   * direction for a predicate that grants conformance.
   *
   * Per RESOLVER, hence per engine: registries are engine state, never module
   * globals (P36). */
  const inFlight = new Set<string>();

  /**
   * The conformance oracle behind the `where T is Comparable` slot (P19).
   *
   * INHERITANCE is subtyping, exactly as dispatch admission and
   * `refreshInheritedPending` decide it: an edge registered for `number`
   * answers for `integer`. A PENDING edge still counts — a conformance
   * awaiting its implementation is declared conformance (P3 makes the hole
   * an end-of-batch warning, not a type error), and the call it enables
   * fails at run time with `protocol-implementation-missing` if it is never
   * filled.
   *
   * BOTTOM conforms VACUOUSLY (P40). `never` is a subtype of every
   * conformance target, so reading it through the edge scan below made the
   * verdict depend on whether the protocol happens to carry ANY conformance
   * — an order-dependent answer for a variable Rule U grounds at `never`
   * (`opt<T> = T | missing` applied to `missing`). Answering `true`
   * unconditionally is the same vacuity subtyping already grants the bottom
   * type, and it is deterministic.
   *
   * A standalone function, not a method: every consumer reads it off the
   * resolver UNBOUND (`const conformsTo = resolver?.conformsTo`), so `this` is
   * not available for the recursive call a conditional edge needs.
   */
  const conformsTo = (type: Type, protocol: string): boolean => {
    if (type === 'never') return true;
    // `protocol` is the identity key of a record (`P`, `P#2`): the key that
    // the `is` slot of a type stores ({@link TypeResolver.protocolKey}), so
    // the slot keeps naming the protocol it named where it was parsed, in
    // whatever scope it is checked.
    const registry = host._protocolRegistry;
    if (registry === undefined) return false;
    const record = recordOfKey(registry, protocol) as
      ProtocolRecord | undefined;
    if (record === undefined) return false;
    // A nominal type: the edges that its own record holds first
    // (`conformance-store.ts`), with no scan of the protocol's edges.
    if (typeof type === 'object' && type.kind === 'reference')
      for (const edge of heldEdges(type, record))
        if (edge.where === undefined && isSubtype(type, edge.target))
          return true;
    // A CONDITIONAL edge (phase 5) applies to exactly those instantiations
    // whose arguments satisfy its clause, which is itself a conformance
    // question — hence the recursion, and the guard around it.
    const key = `${typeToDedupKey(type)} ${recordKey(record)}`;
    if (inFlight.has(key)) return false;
    inFlight.add(key);
    try {
      return someProtocolEdge(
        record,
        host as Parameters<typeof someProtocolEdge>[1],
        (edge) =>
          edge.where === undefined
            ? isSubtype(type, edge.target)
            : conditionalTargetInstance(
                edge.target,
                edge.where,
                type,
                conformsTo
              ) !== null
      );
    } finally {
      inFlight.delete(key);
    }
  };

  /**
   * Whether `type` conforms, or a declared conformer is a subtype of it
   * ({@link TypeResolver.mayConform}). The edges are the ones that
   * `conformsTo` reads, with the same guard against a question that asks
   * itself again. Unbound, as `conformsTo` is.
   */
  const mayConform = (type: Type, protocol: string): boolean => {
    if (conformsTo(type, protocol)) return true;
    const registry = host._protocolRegistry;
    if (registry === undefined) return false;
    const record = recordOfKey(registry, protocol) as
      ProtocolRecord | undefined;
    if (record === undefined) return false;
    const key = `may ${typeToDedupKey(type)} ${recordKey(record)}`;
    if (inFlight.has(key)) return false;
    inFlight.add(key);
    try {
      return someProtocolEdge(
        record,
        host as Parameters<typeof someProtocolEdge>[1],
        (edge) =>
          edge.where === undefined
            ? targetMayFit(edge.target, type)
            : conditionalTargetMayApply(
                edge.target,
                edge.where,
                type,
                conformsTo,
                mayConform
              )
      );
    } finally {
      inFlight.delete(key);
    }
  };

  return {
    // The record views too (an imported type, `bindRecordView()`).
    get names() {
      return visibleNames(host._typeRegistry);
    },

    resolve(name: string) {
      const type = lookup(name);
      if (type !== undefined) {
        // Parsing uses of an unresolved promise records its applied arity.
        if (type.def === undefined) assertDocumentRegistryWritable(host);
        return type;
      }
      // A PROTOCOL in type position. Protocol names are deliberately NOT in the
      // type registry (P8: protocols and types share no names, and a protocol
      // is not a type), so the name misses — and the type layer, which has no
      // registry of its own, could only report a generic "unknown type". The
      // engine's resolver is the one place that can see the protocol registry,
      // so the diagnosis is made here, on the resolve-failure path.
      //
      // A `TypeVariableError` rather than a bare `Error`: `parseType()` wraps a
      // throw, and only that class's `code` survives the wrap (it is also the
      // head of the message), which is what lets a call site turn this into an
      // error VALUE carrying `protocol-in-type-position`.
      if (resolveProtocolRecord(host, name, readingScope()) !== undefined)
        throw new TypeVariableError(
          'protocol-in-type-position',
          `\`${name}\` is a protocol, not a type. Use a constrained variable: \`(x: T) -> boolean where T is ${name}\``
        );
      return undefined;
    },

    forward(name: string) {
      // A forward reference is a PROMISE to declare, so it may only ever fill
      // an empty slot. Both call sites reach here only after `resolve()` came
      // back empty, so an existing record — defined or a still-unfulfilled
      // promise — is unreachable today; but overwriting one would silently
      // drop every capture of it, which is far worse than handing it back.
      // Answering with it is exactly what `resolve()` would have done.
      //
      // The placeholder belongs to the scope that declares now (the scope
      // that reads the name, or the scope a pre-pass frame stands for): a
      // record of the name that another scope declared (a sibling, a popped
      // scope) is not this one, and the placeholder is a new record in front
      // of it.
      const existing = lookup(name);
      // A member of a namespace (`g::Point`) is declared by its module: a
      // name that the namespace does not export is unknown, not a promise.
      if (existing === undefined && name.includes('::')) return undefined;
      assertDocumentRegistryWritable(host);
      if (existing !== undefined) return existing;
      const ref: TypeReference = {
        kind: 'reference',
        name,
        alias: false,
        def: undefined,
      };
      // A name that the program declares is a record of the scope of the
      // program, also when it is first read in a function body.
      const context = host._typeNames;
      enterRecord(
        host._typeRegistry,
        ref,
        context?.own?.has(name) === true && context.scope !== undefined
          ? context.scope
          : declarationScope(host),
        host._epsilBatchId,
        declarationTypeNames(host),
        (host._staticTypeCheckDepth ?? 0) > 0
      );
      if (host._typeNames?.record === true)
        host._typeNames.table.set(name, ref);
      return ref;
    },

    conformsTo,

    mayConform,

    protocolKey(name: string) {
      // The table of resolved names first, as for a type name: stored text
      // keeps naming the protocol its program resolved (section 3.3).
      const context = host._typeNames;
      const pinned = context?.table.get(protocolNameKey(name));
      if (pinned !== undefined) return recordKey(pinned);
      const record = resolveProtocolRecord(host, name, readingScope());
      if (record === undefined) return undefined;
      if (context?.record === true)
        context.table.set(protocolNameKey(name), record as ScopedRecord);
      return recordKey(record);
    },
  };
}
