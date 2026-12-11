import type { ProtocolRecord } from './types-engine.js';
import {
  lookupRecord,
  recordKey,
  recordOfKey,
  recordReachedFrom,
  recordScope,
  recordsOfName,
  rootScope,
  type ScopeHost,
  recordViewsVersion,
  viewedRecords,
} from './scoped-registry.js';

//
// The index `member name -> protocol records` of a protocol registry.
//
// A call of a protocol member asks which protocols declare that member. The
// index answers without a scan of the registry. It is rebuilt on the first
// read after a write of the registry: every write of a registry entry or of
// a record's `members` calls `noteProtocolRegistryWrite()`. The writers are
// `declareProtocol()` (`engine-protocols.ts`) and the rollback thunk of
// `_protocolRegistryRollbackPoint()` (`index.ts`). It is rebuilt too after a
// change of the record views of the registry (`recordViewsVersion()`), whose
// records it holds.
//
// This module imports no engine module, so the effects modules, which may not
// import `engine-protocols.ts`, can read the index too.
//

type MemberIndex = {
  version: number;
  /** The version of the record views that the index read. */
  viewVersion: number;
  /** The records that declare the name as a FUNCTION requirement. */
  functions: Map<string, readonly ProtocolRecord[]>;
  /** The records that declare the name as a PROPERTY requirement. */
  properties: Map<string, readonly ProtocolRecord[]>;
};

type IndexState = { version: number; index?: MemberIndex };

/** Keyed by the registry object, which is one per engine. */
const STATES = new WeakMap<object, IndexState>();

const NONE: readonly ProtocolRecord[] = Object.freeze([]);

function stateOf(registry: object): IndexState {
  let state = STATES.get(registry);
  if (state === undefined) {
    state = { version: 0 };
    STATES.set(registry, state);
  }
  return state;
}

/** Called after every write of an entry of `registry` or of the `members` of
 * one of its records. The next read rebuilds the index. */
export function noteProtocolRegistryWrite(registry: object): void {
  stateOf(registry).version += 1;
}

function indexOf(registry: Readonly<Record<string, object>>): MemberIndex {
  const state = stateOf(registry);
  const viewVersion = recordViewsVersion(registry);
  if (
    state.index !== undefined &&
    state.index.version === state.version &&
    state.index.viewVersion === viewVersion
  )
    return state.index;
  const functions = new Map<string, ProtocolRecord[]>();
  const properties = new Map<string, ProtocolRecord[]>();
  // `Object.values` gives the registration order the readers document. Every
  // record of a name is indexed: a record that a record of another scope
  // shadows in the table is still the record its own scope sees, and the
  // readers keep the records the reading scope sees. A record that a
  // rollback removed from the table and that a view still holds (the
  // interface scope of a module that an editor checked) comes last.
  const records = new Set(
    (Object.values(registry) as ProtocolRecord[]).flatMap((head) =>
      recordsOfName(head)
    )
  );
  for (const record of viewedRecords(registry) as ProtocolRecord[])
    records.add(record);
  for (const record of records) {
    for (const [name, member] of Object.entries(record.members)) {
      const map = member.kind === 'function' ? functions : properties;
      const list = map.get(name);
      if (list === undefined) map.set(name, [record]);
      else list.push(record);
    }
  }
  for (const list of functions.values()) Object.freeze(list);
  for (const list of properties.values()) Object.freeze(list);
  state.index = {
    version: state.version,
    viewVersion,
    functions,
    properties,
  };
  return state.index;
}

/** Every record of `registry` that declares `name` as a FUNCTION requirement,
 * in registration order. The array is shared and frozen. */
export function indexedProtocolsWithFunction(
  registry: Readonly<Record<string, object>>,
  name: string
): readonly ProtocolRecord[] {
  return indexOf(registry).functions.get(name) ?? NONE;
}

/** Every record of `registry` that declares `name` as a PROPERTY requirement,
 * in registration order. The array is shared and frozen. */
export function indexedProtocolsWithProperty(
  registry: Readonly<Record<string, object>>,
  name: string
): readonly ProtocolRecord[] {
  return indexOf(registry).properties.get(name) ?? NONE;
}

/** The lists of the member index (`protocolsWithMember()`, `engine-protocols.ts`) whose records
 * every scope sees: each is the only record of its name, declared in the
 * root scope ({@link rootScope}, the library scope) or in no scope. The index
 * makes new lists at each write of the registry. */
const SEEN_EVERYWHERE = new WeakMap<readonly ProtocolRecord[], boolean>();

/**
 * The protocol of a qualified form (`ProtocolMember`, `ProtocolProperty`)
 * that the engine writes for `record`, as a method call lowers to one
 * (`library/collections.ts`): its name when the name reads `record` in the
 * current scope, else an identity key with `#` (`P#2`, or `P#1` for the
 * first record of a name), which no source spells. A protocol of another
 * module of the same name, or a protocol that the scope reaches without
 * its name (an ancestor of an imported protocol, an alias), is then never
 * read in its place.
 */
export function qualifiedProtocolKey(
  ce: ScopeHost & {
    readonly _protocolRegistry: Readonly<Record<string, object>>;
  },
  record: ProtocolRecord
): string {
  const table = ce._protocolRegistry as Readonly<
    Record<string, ProtocolRecord>
  >;
  if (lookupRecord(table, record.name, ce) === record) return record.name;
  const key = recordKey(record);
  return key.includes('#') ? key : `${key}#1`;
}

/**
 * The record of the protocol that a qualified form names with `key`, for
 * its member or property `member`. A name (as a source writes it) is the
 * record that the name reads in the current scope, and nothing else. An
 * identity key ({@link qualifiedProtocolKey}) is that record, when the
 * current scope reaches it for `member`: by its name, by an import of it
 * under another name, as an ancestor of an imported protocol, or by the
 * import of the member.
 */
export function qualifiedProtocolRecord(
  ce: ScopeHost & {
    readonly _protocolRegistry: Readonly<Record<string, object>>;
  },
  key: string,
  member: string
): ProtocolRecord | undefined {
  const table = ce._protocolRegistry as Readonly<
    Record<string, ProtocolRecord>
  >;
  if (!key.includes('#')) return lookupRecord(table, key, ce);
  const record = recordOfKey(table, key);
  if (record === undefined) return undefined;
  if (lookupRecord(table, record.name, ce) === record) return record;
  const stack = ce._evalContextStack;
  const reading = stack?.[stack.length - 1]?.lexicalScope;
  return recordReachedFrom(table, record, reading, rootScope(ce), member)
    ? record
    : undefined;
}

/**
 * The records of `records`, a list of the member index, that code in the
 * current scope sees (`docs/plans/2026-11-30-scoped-types-and-protocols.md`,
 * section 4.2): a protocol declared in a scope is seen in that scope and its
 * descendants, and not where a protocol of the same name shadows it. When
 * every record of the list is the only record of its name and is declared in
 * the root scope, the list itself, with no read of the scope. Otherwise each
 * record is read as `registryRecord` reads it: a record declared in the
 * reading scope (a host or a program at the root, read at the root) is seen
 * with one comparison, and the list itself is the answer when every record
 * is seen.
 */
export function visibleRecords(
  ce: ScopeHost & {
    readonly _protocolRegistry: Readonly<Record<string, object>>;
  },
  records: readonly ProtocolRecord[],
  /** The member or the property that the records declare: a protocol that
   * an imported member reaches serves that member only. */
  member?: string
): readonly ProtocolRecord[] {
  if (records.length === 0) return records;
  let everywhere = SEEN_EVERYWHERE.get(records);
  if (everywhere === undefined) {
    everywhere = records.every(
      (r) =>
        ce._protocolRegistry[r.name] === r &&
        recordsOfName(r).length === 1 &&
        (recordScope(r) === undefined ||
          recordScope(r) === rootScope(ce))
    );
    SEEN_EVERYWHERE.set(records, everywhere);
  }
  if (everywhere) return records;
  // A protocol that the scope sees under another name (a record view), or
  // that an imported `member` reaches (`bindDispatchReach()`), is seen too.
  const stack = ce._evalContextStack;
  const seen = (r: ProtocolRecord) =>
    lookupRecord(
      ce._protocolRegistry as Readonly<Record<string, ProtocolRecord>>,
      r.name,
      ce
    ) === r ||
    recordReachedFrom(
      ce._protocolRegistry,
      r,
      stack?.[stack.length - 1]?.lexicalScope,
      rootScope(ce),
      member
    );
  return records.every(seen) ? records : records.filter(seen);
}

