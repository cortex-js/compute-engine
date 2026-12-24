import type { SymbolDefinitions } from '../global-types.js';

// A restriction on an existing library signature. A dense real list needs
// both the checked element type and evidence for its erased representation.
// List ABI 1 promises a synchronous, pure, total operation on dense
// binary64 arrays, including signed zero, infinities and NaN. Inputs
// cannot be mutated or retained. A list result is fresh on every call.
// A factory has no injected dependencies and its kernel is stateless
// across all links and runs of an artifact. A throw is a provider fault.
type Result = 'fresh-real-list' | 'real';
export type MachineAlternative<R extends Result = Result> = Readonly<{
  id: string;
  abi: 1;
  args: readonly 'dense-real-list'[];
  result: R;
}>;

export const denseLength: MachineAlternative<'real'> = Object.freeze({
  id: 'Length.dense',
  abi: 1,
  args: Object.freeze(['dense-real-list'] as const),
  result: 'real',
});

export const numericSort: MachineAlternative<'fresh-real-list'> = Object.freeze(
  {
    id: 'Sort.numeric',
    abi: 1,
    args: Object.freeze(['dense-real-list'] as const),
    result: 'fresh-real-list',
  }
);

// Keep registration private. In particular a host copying a public
// definition table does not copy a capability to use a native kernel.
export type ValueCase = { args: readonly unknown[]; expected: unknown };
// Each catalog revision owns its examples. Valid lists are flat and
// contain only primitive cells. Preserve holes for the codec to reject.
export function snapshotCases(samples: readonly ValueCase[]) {
  function copy(x: unknown) {
    if (!Array.isArray(x)) return x;
    if ('_tuple' in x || '_array' in x || '_set' in x)
      throw new TypeError('Expected a plain list in a value case.');
    return Object.freeze(x.slice());
  }
  return Object.freeze(
    samples.map(({ args, expected }) =>
      Object.freeze({
        args: Object.freeze(args.map(copy)),
        expected: copy(expected),
      })
    )
  );
}

// Storage on successful machine return, independent of whether a call
// is available. Strings are normalized. A subsequence preserves the
// first list's cell representation. A map needs separate evidence for
// the source order and the callback's result.
type ResultStorage =
  'boolean' | 'string' | 'list<string>' | 'subsequence' | 'map';

type Registration = {
  numeric?: NumericService;
  symbolic?: SymbolicService;
  binaryIR?: boolean;
  storage?: ResultStorage;
  name: string;
  snapshot: object;
  listHandlers?: object;
  cases?: readonly ValueCase[];
  alternatives: readonly MachineAlternative[];
};

const registrations = new WeakMap<object, Registration>();
const installed = new WeakMap<object, Registration>();

// List-valued calls depend on the installed collection handlers as well
// as the operator itself. A public table can replace either before link.
export function registerListTransport(table: SymbolDefinitions) {
  const entry = table.List;
  const handlers = Reflect.get(entry, 'collection');
  registrations.set(entry, {
    name: 'List',
    snapshot: { ...entry },
    listHandlers: { ...handlers },
    alternatives: Object.freeze([]),
  });
}

export function hasListTransport(definition: object) {
  return !!installed.get(definition)?.listHandlers;
}

// Scan table entries without materializing every lazy operator. The
// installed definition must still present the same registration.
export function* valueFamilyNames(tables: readonly SymbolDefinitions[]) {
  for (const table of tables)
    for (const [name, entry] of Object.entries(table)) {
      const registration = registrations.get(entry);
      if (registration?.cases && registration.name === name) yield name;
    }
}

// Attest a family at its definition site. Only these exact installed
// definitions may use the eager value ABI. Keep the cases with the
// registration so a new member needs no entry in the compiler.
export function registerValueFamily(
  tables: readonly SymbolDefinitions[],
  cases: Readonly<Record<string, readonly ValueCase[]>>,
  alternatives: Readonly<Record<string, readonly MachineAlternative[]>> = {}
) {
  for (const [name, samples] of Object.entries(cases)) {
    const table = tables.find((t) => Object.hasOwn(t, name));
    if (!table || !samples.length)
      throw new Error('Missing value family member ' + name);
    registerAlternatives(table, name, alternatives[name] ?? [], samples);
  }
}

// Existing runtime services need no new execution route. Attach only
// their result guarantee to the same private installation snapshot.
export function registerResultStorage(
  tables: readonly SymbolDefinitions[],
  results: Readonly<Record<string, ResultStorage>>
) {
  for (const [name, storage] of Object.entries(results)) {
    const table = tables.find((t) => Object.hasOwn(t, name));
    if (!table) throw new Error('Missing result storage definition ' + name);
    registerAlternatives(table, name, [], undefined, storage);
  }
}

export function registerAlternatives(
  table: SymbolDefinitions,
  name: string,
  alternatives: readonly MachineAlternative[],
  cases?: readonly ValueCase[],
  storage?: ResultStorage
) {
  const entry = table[name];
  if (
    !Object.hasOwn(table, name) ||
    !entry ||
    (!alternatives.length && !cases?.length && !storage) ||
    registrations.has(entry) ||
    new Set(alternatives.map((a) => a.id)).size !== alternatives.length
  )
    throw new Error('Invalid machine alternatives for ' + name);
  registrations.set(entry, {
    name,
    snapshot: { ...entry },
    storage,
    cases: cases && snapshotCases(cases),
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
  const { snapshot, listHandlers } = registration;
  if (listHandlers) {
    const handlers = Reflect.get(installedEntry, 'collection');
    if (!handlers || !matches(handlers, listHandlers)) return;
  }
  if (matches(installedEntry, snapshot)) return registration;
}

function matches(installedEntry: object, snapshot: object) {
  const keys = Object.keys(snapshot);
  return (
    Object.keys(installedEntry).length === keys.length &&
    keys.every((k) =>
      Object.is(Reflect.get(installedEntry, k), Reflect.get(snapshot, k))
    )
  );
}

export function bindAlternatives(
  definition: object,
  alternatives: Registration | undefined
) {
  if (alternatives) installed.set(definition, alternatives);
}

export function machineAlternatives(definition: object) {
  return installed.get(definition)?.alternatives;
}

export function valueCases(definition: object) {
  return installed.get(definition)?.cases;
}

export function resultStorage(definition: object) {
  return installed.get(definition)?.storage;
}

// The binary overload is a real scalar IR operation with ordinary
// elementwise threading. An installed copy must retain its handlers.
export function registerBinaryIR(table: SymbolDefinitions, name: string) {
  const entry = table[name];
  if (!Object.hasOwn(table, name) || !entry || registrations.has(entry))
    throw new Error('Invalid binary IR registration for ' + name);
  registrations.set(entry, {
    name,
    snapshot: { ...entry },
    binaryIR: true,
    alternatives: Object.freeze([]),
  });
}

export function hasBinaryIR(definition: object) {
  return installed.get(definition)?.binaryIR === true;
}

// These definitions accept a closed call on machine numbers and lists.
// An integer sequence can also project a residue before conversion.
type NumericService = readonly [
  min: number,
  max: number,
  projection?: 'mod' | 'basis' | 'complex',
];
export function registerNumericServices(
  tables: readonly SymbolDefinitions[],
  entries: Record<string, NumericService>
) {
  registerServices(tables, entries, (bounds) => ({
    numeric: Object.freeze(bounds),
  }));
}

// A transform takes a whole symbolic value. The operator definition
// decides how it acts on a collection. Only the input and output
// boundaries need distinct contracts for native coefficient lists.
export type SymbolicService =
  | 'construct'
  | 'coefficients'
  | 'transform'
  | 'equation'
  | 'linear'
  | Readonly<{
      arity: 2 | 3;
      coordinate?: 1 | 2;
      result: 'scalar' | 'number' | 'list' | 'general';
      eliminatesCoordinate?: true;
      threadable?: true;
      boundedOrder?: true;
      orderOptions?: true;
    }>;

export function registerSymbolicServices(
  tables: readonly SymbolDefinitions[],
  entries: Record<string, SymbolicService>
) {
  registerServices(tables, entries, (symbolic) => ({
    symbolic: Object.freeze(symbolic),
  }));
}

export function symbolicService(definition: object) {
  return installed.get(definition)?.symbolic;
}

function registerServices<T>(
  tables: readonly SymbolDefinitions[],
  entries: Record<string, T>,
  service: (value: T) => Pick<Registration, 'numeric' | 'symbolic'>
) {
  for (const [name, value] of Object.entries(entries)) {
    const entry = tables.find((t) => Object.hasOwn(t, name))?.[name];
    if (!entry || registrations.has(entry))
      throw new Error('Invalid machine service registration for ' + name);
    registrations.set(entry, {
      name,
      snapshot: { ...entry },
      ...service(value),
      alternatives: Object.freeze([]),
    });
  }
}

export function numericService(definition: object) {
  return installed.get(definition)?.numeric;
}
