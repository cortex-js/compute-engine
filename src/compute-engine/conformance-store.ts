import type { ConformanceRecord, ProtocolRecord } from './types-engine.js';
import {
  liveRecordScope,
  lookupRecord,
  recordReachedFrom,
  rootScope,
  type ScopeHost,
} from './scoped-registry.js';

//
// Where a conformance edge is stored
// (`docs/plans/2026-11-30-scoped-types-and-protocols.md`, section 4.1).
//
// An edge lives on the record of its owner:
//
// - on the TYPE record when the program that declares the conformance owns
//   the type (or owns neither, and the type is a nominal type of the root);
// - on the record of the STATEMENT PROTOCOL when the program owns only that
//   protocol and the protocol is not declared at the root: the edges for the
//   protocol itself and for its ancestors;
// - otherwise in the `conformances` list of the edge's own protocol (a
//   protocol implemented for a library type, or a structural target).
//
// An edge that a record other than its protocol holds is a HELD edge. The
// protocol keeps a weak list of the records that hold edges for it, so the
// readers that scan every edge of a protocol ({@link protocolEdges}) see the
// held edges too, while the held edges go with their holder: a type record
// of a popped scope takes its edges with it, and a new record of a name
// starts with none.
//
// Edges held by a type record are always seen: they apply only to values of
// that type, which carry the record (C3). Edges held by a protocol record are
// seen where that protocol is visible (section 4.2).
//
// This module imports no engine module, so the effects modules can read it.
//

/** The edges a holder holds, per protocol. */
const HELD = new WeakMap<object, Map<ProtocolRecord, ConformanceRecord[]>>();

/** The holder of each held edge. */
const HOLDER_OF = new WeakMap<ConformanceRecord, object>();

type ProtocolState = {
  /** Bumped at each write of the edges of the protocol. */
  version: number;
  /** The type records that hold edges for the protocol. */
  types: WeakRef<object>[];
  /** The protocol records that hold edges for the protocol. */
  protocols: WeakRef<ProtocolRecord>[];
  members: WeakSet<object>;
  /** `conformances` and the edges held by type records, held WEAKLY: a
   * strong list would keep each type-held edge alive, and through
   * {@link HOLDER_OF} its holder, a type record of a popped scope. */
  cache?: WeakRef<readonly ConformanceRecord[]>;
  cacheVersion?: number;
  cacheBase?: ConformanceRecord[];
  cacheBaseLength?: number;
};

const STATES = new WeakMap<ProtocolRecord, ProtocolState>();

const NONE: readonly ConformanceRecord[] = Object.freeze([]);

function stateOf(record: ProtocolRecord): ProtocolState {
  let state = STATES.get(record);
  if (state === undefined) {
    state = { version: 0, types: [], protocols: [], members: new WeakSet() };
    STATES.set(record, state);
  }
  return state;
}

function isProtocolRecord(x: object): x is ProtocolRecord {
  return 'members' in x && 'conformances' in x;
}

/** The edges that `holder` holds for `protocol`, in registration order. */
export function heldEdges(
  holder: object,
  protocol: ProtocolRecord
): readonly ConformanceRecord[] {
  return HELD.get(holder)?.get(protocol) ?? NONE;
}

/** The record that holds `edge`, when it is not the edge's own protocol. */
export function edgeHolder(edge: ConformanceRecord): object | undefined {
  return HOLDER_OF.get(edge);
}

/**
 * Store `edge`, an edge for `protocol`, on `holder`: a type record or a
 * protocol record. With no holder, or with `protocol` itself, the edge goes
 * in `protocol.conformances`.
 */
export function addEdge(
  protocol: ProtocolRecord,
  edge: ConformanceRecord,
  holder?: object
): void {
  const state = stateOf(protocol);
  state.version += 1;
  if (holder === undefined || holder === protocol) {
    protocol.conformances.push(edge);
    return;
  }
  let held = HELD.get(holder);
  if (held === undefined) {
    held = new Map();
    HELD.set(holder, held);
  }
  let list = held.get(protocol);
  if (list === undefined) {
    list = [];
    held.set(protocol, list);
  }
  list.push(edge);
  HOLDER_OF.set(edge, holder);
  if (!state.members.has(holder)) {
    state.members.add(holder);
    if (isProtocolRecord(holder)) state.protocols.push(new WeakRef(holder));
    else state.types.push(new WeakRef(holder));
  }
}

/** Remove `edge`, an edge for `protocol`, from the record that holds it. */
export function removeEdge(
  protocol: ProtocolRecord,
  edge: ConformanceRecord
): void {
  stateOf(protocol).version += 1;
  const holder = HOLDER_OF.get(edge);
  if (holder === undefined) {
    const at = protocol.conformances.indexOf(edge);
    if (at >= 0) protocol.conformances.splice(at, 1);
    return;
  }
  const list = HELD.get(holder)?.get(protocol);
  const at = list?.indexOf(edge) ?? -1;
  if (at >= 0) list!.splice(at, 1);
}

/** Note a change of `protocol.conformances` made by assignment (the
 * rollback thunk). */
export function noteEdgesWrite(protocol: ProtocolRecord): void {
  stateOf(protocol).version += 1;
}

/**
 * Every edge for `record`: the edges in its `conformances`, then the edges
 * held by type records, then the edges held by protocol records that `host`
 * sees in its current scope. With no `host`, the edges held by protocol
 * records are all included.
 *
 * Without held edges this is `record.conformances` itself. The part without
 * protocol holders is cached until the next write, or until the garbage
 * collector drops the cache.
 */
export function protocolEdges(
  record: ProtocolRecord,
  host?: ScopeHost & { readonly _protocolRegistry: object }
): readonly ConformanceRecord[] {
  const state = STATES.get(record);
  if (
    state === undefined ||
    (state.types.length === 0 && state.protocols.length === 0)
  )
    return record.conformances;
  const base = record.conformances;
  let edges = state.cache?.deref();
  if (
    edges === undefined ||
    state.cacheVersion !== state.version ||
    state.cacheBase !== base ||
    state.cacheBaseLength !== base.length
  ) {
    const all = [...base];
    const live: WeakRef<object>[] = [];
    for (const ref of state.types) {
      const holder = ref.deref();
      if (holder === undefined) continue;
      live.push(ref);
      const list = HELD.get(holder)?.get(record);
      if (list !== undefined) all.push(...list);
    }
    state.types = live;
    edges = all;
    state.cache = new WeakRef(edges);
    state.cacheVersion = state.version;
    state.cacheBase = base;
    state.cacheBaseLength = base.length;
  }
  if (state.protocols.length === 0) return edges;
  let result: ConformanceRecord[] | undefined;
  const live: WeakRef<ProtocolRecord>[] = [];
  for (const ref of state.protocols) {
    const holder = ref.deref();
    if (holder === undefined) continue;
    live.push(ref);
    const list = HELD.get(holder)?.get(record);
    if (list === undefined || list.length === 0) continue;
    if (host !== undefined && !holderVisible(holder, host)) continue;
    result ??= [...edges];
    result.push(...list);
  }
  state.protocols = live;
  return result ?? edges;
}

/**
 * Whether `test` holds for an edge of `record` that code in the current
 * scope of `host` sees: the edges of {@link protocolEdges}, read in place,
 * with no list built. A protocol holder's visibility is read only when its
 * edges are reached.
 */
export function someProtocolEdge(
  record: ProtocolRecord,
  host: (ScopeHost & { readonly _protocolRegistry: object }) | undefined,
  test: (edge: ConformanceRecord) => boolean
): boolean {
  if (record.conformances.some(test)) return true;
  const state = STATES.get(record);
  if (state === undefined) return false;
  for (const ref of state.types) {
    const holder = ref.deref();
    if (holder === undefined) continue;
    if (HELD.get(holder)?.get(record)?.some(test) === true) return true;
  }
  for (const ref of state.protocols) {
    const holder = ref.deref();
    if (holder === undefined) continue;
    const list = HELD.get(holder)?.get(record);
    if (list === undefined || list.length === 0) continue;
    if (host !== undefined && !holderVisible(holder, host)) continue;
    if (list.some(test)) return true;
  }
  return false;
}

/** Whether a protocol record whose scope is alive holds edges for `record`:
 * then the edges of {@link protocolEdges} depend on the scope that reads
 * them. A holder whose scope was collected is seen from no scope. */
export function hasProtocolHeldEdges(record: ProtocolRecord): boolean {
  const state = STATES.get(record);
  if (state === undefined) return false;
  return state.protocols.some((ref) => {
    const holder = ref.deref();
    return (
      holder !== undefined &&
      liveRecordScope(holder) !== undefined &&
      (HELD.get(holder)?.get(record)?.length ?? 0) > 0
    );
  });
}

/** Whether code in the current scope of `host` sees the protocol record
 * `holder`: it is the record of its name there, or the scope imports it
 * under another name, or imports a protocol that extends it
 * (`recordReachedFrom()`, `scoped-registry.ts`). */
function holderVisible(
  holder: ProtocolRecord,
  host: ScopeHost & { readonly _protocolRegistry: object }
): boolean {
  if (liveRecordScope(holder) === undefined) return false;
  const table = host._protocolRegistry as Readonly<
    Record<string, ProtocolRecord>
  >;
  if (lookupRecord(table, holder.name, host) === holder) return true;
  const stack = host._evalContextStack;
  return recordReachedFrom(
    table,
    holder,
    stack?.[stack.length - 1]?.lexicalScope,
    rootScope(host)
  );
}

/** The type records that hold edges for `record`, while they are alive. */
export function typeHoldersOf(record: ProtocolRecord): object[] {
  const state = STATES.get(record);
  if (state === undefined) return [];
  const out: object[] = [];
  for (const ref of state.types) {
    const holder = ref.deref();
    if (holder !== undefined) out.push(holder);
  }
  return out;
}

/** A copy of the edges held for `record`, for a rollback point. */
export type HeldSnapshot = {
  holders: { holder: object; edges: ConformanceRecord[] }[];
};

/** Capture the edges held for `record` ({@link restoreHeldEdges}). */
export function snapshotHeldEdges(record: ProtocolRecord): HeldSnapshot {
  const state = STATES.get(record);
  const holders: HeldSnapshot['holders'] = [];
  if (state === undefined) return { holders };
  for (const ref of [...state.types, ...state.protocols]) {
    const holder = ref.deref();
    if (holder === undefined) continue;
    holders.push({ holder, edges: [...(HELD.get(holder)?.get(record) ?? [])] });
  }
  return { holders };
}

/** Put back the edges held for `record` as `snapshot` captured them: a
 * holder that gained edges since gives them up. True when something
 * changed. */
export function restoreHeldEdges(
  record: ProtocolRecord,
  snapshot: HeldSnapshot
): boolean {
  const state = STATES.get(record);
  if (state === undefined) return false;
  let changed = false;
  const before = new Map(snapshot.holders.map((h) => [h.holder, h.edges]));
  for (const ref of [...state.types, ...state.protocols]) {
    const holder = ref.deref();
    if (holder === undefined) continue;
    const held = HELD.get(holder);
    const now = held?.get(record) ?? [];
    const then = before.get(holder) ?? [];
    if (now.length === then.length && now.every((e, i) => e === then[i]))
      continue;
    changed = true;
    if (then.length === 0) held?.delete(record);
    else held!.set(record, [...then]);
  }
  if (changed) state.version += 1;
  return changed;
}
