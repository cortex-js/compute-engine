import type { ProtocolRecord } from './types-engine.js';

//
// The index `member name -> protocol records` of a protocol registry.
//
// A call of a protocol member asks which protocols declare that member. The
// index answers without a scan of the registry. It is rebuilt on the first
// read after a write of the registry: every write of a registry entry or of
// a record's `members` calls `noteProtocolRegistryWrite()`. The writers are
// `declareProtocol()` (`engine-protocols.ts`) and the rollback thunk of
// `_protocolRegistryRollbackPoint()` (`index.ts`).
//
// This module imports no engine module, so the effects modules, which may not
// import `engine-protocols.ts`, can read the index too.
//

type MemberIndex = {
  version: number;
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
  if (state.index !== undefined && state.index.version === state.version)
    return state.index;
  const functions = new Map<string, ProtocolRecord[]>();
  const properties = new Map<string, ProtocolRecord[]>();
  // `Object.values` gives the registration order the readers document.
  for (const record of Object.values(registry) as ProtocolRecord[]) {
    for (const [name, member] of Object.entries(record.members)) {
      const map = member.kind === 'function' ? functions : properties;
      const list = map.get(name);
      if (list === undefined) map.set(name, [record]);
      else list.push(record);
    }
  }
  for (const list of functions.values()) Object.freeze(list);
  for (const list of properties.values()) Object.freeze(list);
  state.index = { version: state.version, functions, properties };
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
