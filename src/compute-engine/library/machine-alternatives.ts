import type { SymbolDefinitions } from '../global-types.js';

// A restriction on an existing library signature. A dense real list needs
// both the checked element type and evidence for its erased representation.
export type MachineAlternative = Readonly<{
  id: string;
  abi: 1;
  args: readonly 'dense-real-list'[];
  result: 'fresh-real-list';
}>;

export const numericSort: MachineAlternative = Object.freeze({
  id: 'Sort.numeric',
  abi: 1,
  args: Object.freeze(['dense-real-list'] as const),
  result: 'fresh-real-list',
});

// Keep registration private. In particular a host copying a public
// definition table does not copy a capability to use a native kernel.
type Registration = {
  name: string;
  snapshot: object;
  alternatives: readonly MachineAlternative[];
};

const registrations = new WeakMap<object, Registration>();
const installed = new WeakMap<object, readonly MachineAlternative[]>();

export function registerAlternatives(
  table: SymbolDefinitions,
  name: string,
  alternatives: readonly MachineAlternative[]
) {
  const entry = table[name];
  if (
    !Object.hasOwn(table, name) ||
    !entry ||
    !alternatives.length ||
    registrations.has(entry) ||
    new Set(alternatives.map((a) => a.id)).size !== alternatives.length
  )
    throw new Error('Invalid machine alternatives for ' + name);
  registrations.set(entry, {
    name,
    snapshot: { ...entry },
    alternatives: Object.freeze([...alternatives]),
  });
}

// Read at the same time as the definition snapshot, even if the engine
// will only build the operator on first access. Public tables are mutable.
export function alternativesAtInstall(
  name: string,
  entry: object,
  installedEntry = entry
) {
  const registration = registrations.get(entry);
  if (!registration || registration.name !== name) return;
  const { snapshot, alternatives } = registration;
  const keys = Object.keys(snapshot);
  if (
    Object.keys(installedEntry).length === keys.length &&
    keys.every((k) => Object.is(Reflect.get(installedEntry, k), Reflect.get(snapshot, k)))
  )
    return alternatives;
}

export function bindAlternatives(
  definition: object,
  alternatives: readonly MachineAlternative[] | undefined
) {
  if (alternatives) installed.set(definition, alternatives);
}

export function machineAlternatives(definition: object) {
  return installed.get(definition);
}
