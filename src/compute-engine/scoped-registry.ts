/**
 * The records of the type registry and of the protocol registry, each with
 * the scope that declared it (`docs/plans/2026-11-30-scoped-types-and-protocols.md`,
 * section 3).
 *
 * A name is declared once per scope (rule R2). The tables stay keyed by name:
 * a name declared in one scope has one record in the table; a name declared
 * in several scopes (a declaration that shadows an outer one, two sibling
 * scopes) has its most recent record in the table, and each record holds the
 * record that was in the table before it (`_prev`): the records of a name
 * form one chain, shared by all of them, and a new record adds one link.
 *
 * The scope, the unit and the link are NON-ENUMERABLE fields: a type record is
 * also a `Type` node, which `JSON.stringify` and the structural walkers read,
 * and a scope holds the whole chain of its parents. The `key` of a record that
 * is not the first record of its name (`Point#2`) is an ordinary field, so a
 * structural key of a type tells the two records apart.
 *
 * This module is a leaf: it imports no engine module.
 */

/** The part of a lexical scope that resolution reads. */
export type ScopeLike = { readonly parent: ScopeLike | null };

/** The fields every record of both registries has. */
export type ScopedRecord = {
  name: string;
  /** The identity key of the record: absent for the first record of a name
   * (the key is then the name), `Point#2`, `Point#3`, ... for the later ones.
   * See {@link recordKey}. */
  key?: string;
};

type Bookkeeping<R> = {
  _scope?: WeakRef<ScopeLike>;
  _unit?: number;
  _prev?: R;
  _names?: ResolvedNames;
};

/**
 * The type names that a program resolved while it was prepared, each with the
 * record it named (`docs/plans/2026-11-30-scoped-types-and-protocols.md`,
 * section 3.3). Each record that the program declares holds the table, and a
 * later parse of text that the declaration stored reads it before the scope
 * chain: the text keeps naming the records it named (C2), whatever scope
 * reads it.
 */
export type ResolvedNames = Map<string, ScopedRecord>;

/**
 * The table of resolved type names that a parse reads before the scope
 * chain (`docs/plans/2026-11-30-scoped-types-and-protocols.md`, section 3.3).
 *
 * - While a program is prepared (`record: true`), each name that the
 *   resolver resolves goes in the table, and each record that the program
 *   declares holds the table (`recordNames()`). `own` holds the names that
 *   the program declares: such a name resolves to the program's own record,
 *   never to the record of an outer scope (C1).
 * - While text that a declaration stored is parsed again (`record: false`),
 *   the table is the one of the declaring program: the text names the
 *   records it named when the program ran (C2), whatever scope reads it.
 */
export type TypeNamesContext = {
  readonly table: ResolvedNames;
  readonly record: boolean;
  readonly own?: ReadonlySet<string>;
  /** The scope that the program declares in: the scope of its own records,
   * also while a function body of the program is prepared in a scope of
   * its own. */
  readonly scope?: ScopeLike;
  /** The batch of the program that the table is kept for. */
  readonly batch?: number;
};

function bookkeeping<R extends ScopedRecord>(r: R): Bookkeeping<R> {
  return r as Bookkeeping<R>;
}

/** The owner of a record whose scope was collected: in no chain. */
const COLLECTED: ScopeLike = { parent: null };

/**
 * The scope that declared `r`, held WEAKLY: a record stays in the table for
 * the values and the types that hold it (C3), and must not keep a popped
 * scope, its bindings and its values alive. A record whose scope was
 * collected is visible from no scope ({@link COLLECTED}); no code can read
 * in that scope any more. `undefined` for a record that no scope owns.
 */
function ownerOf<R extends ScopedRecord>(r: R): ScopeLike | undefined {
  const ref = bookkeeping(r)._scope;
  if (ref === undefined) return undefined;
  return ref.deref() ?? COLLECTED;
}

function define(target: object, field: string, value: unknown): void {
  Object.defineProperty(target, field, {
    value,
    enumerable: false,
    writable: true,
    configurable: true,
  });
}

/** The identity key of a record or of a reference to it: the name for the
 * first record of a name, `Point#2`, ... for the later ones. */
export function recordKey(r: ScopedRecord): string {
  return r.key ?? r.name;
}

/** The name of the records whose identity key is `key`: `Point` for
 * `Point#2`. A message prints the name, never the key. */
export function keyName(key: string): string {
  const hash = key.lastIndexOf('#');
  return hash < 0 ? key : key.slice(0, hash);
}

/** The text of a type for a message, from its identity key
 * (`typeToIdentityKey()`): each record key written as its name, `Point`
 * for `Point#2`. */
export function displayTypeText(key: string): string {
  return key.replace(/([\p{L}_][\p{L}\p{N}_]*)#\d+/gu, '$1');
}

/** The scope that declared `r`: `undefined` for a record that no scope owns
 * (one made before the engine had a scope). */
export function recordScope(r: ScopedRecord): ScopeLike | undefined {
  return ownerOf(r);
}

/** The scope that declared `r` while that scope is alive: `undefined` for a
 * record that no scope owns, or whose scope was collected. */
export function liveRecordScope(r: ScopedRecord): ScopeLike | undefined {
  const scope = ownerOf(r);
  return scope === COLLECTED ? undefined : scope;
}

/** The compilation unit (the batch of the program, or of the host call) that
 * declared `r`, when one did. */
export function recordUnit(r: ScopedRecord): number | undefined {
  return bookkeeping(r)._unit;
}

/** Stamp `r` with the scope and the unit that declare it. */
export function setRecordOwner(
  r: ScopedRecord,
  scope: ScopeLike | undefined,
  unit: number | undefined
): void {
  if (scope !== undefined) define(r, '_scope', new WeakRef(scope));
  if (unit !== undefined) define(r, '_unit', unit);
}

/** The table of the names that the program that declared `r` resolved, if
 * the declaration was made while a table was kept. */
export function recordNames(r: ScopedRecord): ResolvedNames | undefined {
  return bookkeeping(r)._names;
}

/** Give `r` the table of the names that its program resolved. */
export function setRecordNames(
  r: ScopedRecord,
  names: ResolvedNames | undefined
): void {
  if (names !== undefined) define(r, '_names', names);
}

/**
 * The record before `r` in the chain of its name, skipping the records whose
 * scope was collected: no code can read in that scope any more. A value or a
 * type that holds one keeps it (C3), and the key index still finds it
 * ({@link recordOfKey}). The skipped records are unlinked, so the chain
 * drops them.
 */
function previousRecord<R extends ScopedRecord>(r: R): R | undefined {
  let prev = bookkeeping(r)._prev;
  while (prev !== undefined && ownerOf(prev) === COLLECTED)
    prev = bookkeeping(prev)._prev;
  if (prev !== bookkeeping(r)._prev) define(r, '_prev', prev);
  return prev;
}

/** Every record of the name of `head` (the record in the table): `head`
 * first, then the others, most recent first. */
export function recordsOfName<R extends ScopedRecord>(head: R): readonly R[] {
  const out = [head];
  for (let r = previousRecord(head); r !== undefined; r = previousRecord(r))
    out.push(r);
  return out;
}

/** The record of the name of `head` that `scope` itself declared, if any. */
export function recordOfScope<R extends ScopedRecord>(
  head: R | undefined,
  scope: ScopeLike | undefined
): R | undefined {
  if (head === undefined) return undefined;
  if (ownerOf(head) === scope) return head;
  for (let r = previousRecord(head); r !== undefined; r = previousRecord(r))
    if (ownerOf(r) === scope) return r;
  return undefined;
}

/**
 * The record of a name that code in the scope `reading` sees: section 3.1,
 * steps 1 to 3.
 *
 * 1. `head` is the record in the table; `undefined` means the name is
 *    unknown.
 * 2. When `head` was declared by the root (`root`, the library scope, an
 *    ancestor of every scope), by `reading` itself, or by no scope, it is the
 *    answer: one or two pointer comparisons.
 * 3. Otherwise the chain of `reading` is walked; at each scope the record of
 *    that scope among `head` and the records before it is the answer.
 *
 * With no reading scope (an engine that has no scope yet), the answer is
 * `head`.
 */
export function resolveScopedRecord<R extends ScopedRecord>(
  head: R | undefined,
  reading: ScopeLike | undefined,
  root: ScopeLike | undefined
): R | undefined {
  if (head === undefined) return undefined;
  const scope = ownerOf(head);
  if (scope === reading || scope === root || scope === undefined) return head;
  if (reading === undefined) return head;
  const others = previousRecord(head);
  // `parent` is `null` or absent at the end of a chain.
  for (
    let s: ScopeLike | null | undefined = reading;
    s !== null && s !== undefined;
    s = s.parent
  ) {
    if (scope === s) return head;
    for (let r = others; r !== undefined; r = previousRecord(r))
      if (ownerOf(r) === s) return r;
  }
  // A record of the root, or one no scope owns, among the others: visible
  // from every scope. The chain of a scope ends at the root, so only a record
  // with no scope can still be found here.
  for (let r = others; r !== undefined; r = previousRecord(r))
    if (ownerOf(r) === undefined) return r;
  return undefined;
}

/**
 * Put `record`, a new record of the name of `head`, in front of it: the
 * table then holds `record`, and `record` links to `head`, which holds the
 * rest of the chain. `head` is not changed, so a rollback that puts `head`
 * back in the table restores the records of the name as they were. Gives
 * `record` the key of serial `serial`.
 */
export function shadowRecord<R extends ScopedRecord>(
  head: R,
  record: R,
  serial: number
): void {
  define(record, '_prev', head);
  record.key = `${record.name}#${serial}`;
}

/** The serial of a record: 1 for the first record of a name and for a
 * provisional record (`Point#01`, {@link enterRecord}), `n` for
 * `Point#n`. */
function keySerial(r: ScopedRecord): number {
  if (r.key === undefined) return 1;
  const digits = r.key.slice(r.key.lastIndexOf('#') + 1);
  if (digits.startsWith('0')) return 1;
  const n = Number(digits);
  return Number.isInteger(n) ? n : 1;
}

/** The records of each table by key, held weakly: the record that a key
 * names, also when the table no longer lists it (its scope was collected)
 * while a value or a compiled function still holds it. */
const KEY_INDEX = new WeakMap<object, Map<string, WeakRef<ScopedRecord>>>();

/** The last serial given to a record of each name of each table, 1 once the
 * name has been given to a first record. A rollback does not reset it, so a
 * key is never given twice: the run after a rolled back pre-pass mints
 * `Point#3`, not a second `Point#2`, and a first record that comes after a
 * rolled back first record gets `Point#2`, not `Point` again. */
const SERIALS = new WeakMap<object, Map<string, number>>();

/** The count of the keys given to provisional records
 * ({@link enterRecord}). */
let provisionalKeys = 0;

/** The serial of the next record of `name` in `table`, after `head`. */
function nextSerial(table: object, name: string, head: ScopedRecord): number {
  let serials = SERIALS.get(table);
  if (serials === undefined) {
    serials = new Map();
    SERIALS.set(table, serials);
  }
  const serial = Math.max(serials.get(name) ?? 1, keySerial(head)) + 1;
  serials.set(name, serial);
  return serial;
}

/**
 * Put `record`, a new record of its name, in `table`: in front of the
 * records of the name that other scopes declared ({@link shadowRecord}),
 * with the scope, the unit and the table of resolved names that declare it.
 *
 * The first record of a name gets the name as its key, unless a rollback
 * removed an earlier first record of the name: it then gets the next serial,
 * so two records never share a key. A `provisional` record (one that the
 * Epsil static pre-pass declares, and its rollback removes), first of its
 * name or not, gets a key of its own from a counter of its own, and changes
 * no serial of a name: the run after the pre-pass gives each record the key
 * it would have had without the pre-pass. The serial of that key starts with
 * `0` (`Point#01`), which no other record gets, and counts as 1 for the
 * serial of a record that comes after it.
 */
export function enterRecord<R extends ScopedRecord>(
  table: Record<string, R>,
  record: R,
  scope: ScopeLike | undefined,
  unit: number | undefined,
  names: ResolvedNames | undefined,
  provisional = false
): void {
  const head = table[record.name];
  if (provisional) {
    if (head !== undefined) define(record, '_prev', head);
    record.key = `${record.name}#0${(provisionalKeys += 1)}`;
  } else if (head !== undefined)
    shadowRecord(head, record, nextSerial(table, record.name, head));
  else {
    let serials = SERIALS.get(table);
    if (serials === undefined) {
      serials = new Map();
      SERIALS.set(table, serials);
    }
    const last = serials.get(record.name);
    if (last !== undefined) record.key = `${record.name}#${last + 1}`;
    serials.set(record.name, (last ?? 0) + 1);
  }
  setRecordOwner(record, scope, unit);
  setRecordNames(record, names);
  table[record.name] = record;
  let index = KEY_INDEX.get(table);
  if (index === undefined) {
    index = new Map();
    KEY_INDEX.set(table, index);
  }
  index.set(recordKey(record), new WeakRef(record));
}

/** The record of `table` whose identity key is `key` (`Point`, `Point#2`):
 * the compiler IR names a nominal type by its key. */
export function recordOfKey<R extends ScopedRecord>(
  table: Readonly<Record<string, R>>,
  key: string
): R | undefined {
  const hash = key.lastIndexOf('#');
  const head = table[hash < 0 ? key : key.slice(0, hash)];
  if (head !== undefined)
    for (const r of recordsOfName(head)) if (recordKey(r) === key) return r;
  return KEY_INDEX.get(table)?.get(key)?.deref() as R | undefined;
}

/** A function from a name of `table` to every record of the name, the record
 * in the table first: for `[...names].flatMap(recordsOfNameIn(table))`. */
export function recordsOfNameIn<R extends ScopedRecord>(
  table: Readonly<Record<string, R>>
): (name: string) => readonly R[] {
  return (name) => recordsOfName(table[name]);
}

/** What {@link lookupRecord} reads of an engine: its evaluation contexts,
 * whose first holds the root scope and whose last the current scope. */
export type ScopeHost = {
  readonly _evalContextStack?: ReadonlyArray<{
    readonly lexicalScope: ScopeLike;
  }>;
};

/**
 * The ROOT scope of `host`: the library scope, the scope of its first
 * evaluation context, the one scope that is an ancestor of every scope. A
 * record of the root is seen from every scope (section 3.1, step 2).
 *
 * The global scope, where a host or a program at the root declares, is NOT
 * the root in this sense: the profile scope of a Document environment is a
 * child of the library scope, and does not see it (spec T4). A record that a
 * host or a program at the root declares is read in its own scope with one
 * comparison (step 2, `r.scope` is the reading scope), and from a pushed
 * scope by the walk of step 3. See {@link isRootDeclarationScope} for the
 * scopes that rule R4 counts as "declared at the root".
 */
export function rootScope(host: ScopeHost): ScopeLike | undefined {
  return host._evalContextStack?.[0]?.lexicalScope;
}

/**
 * Whether `scope`, the scope of a record, is a scope that rule R4 and the
 * install of a dispatcher count as "declared at the root": no scope (a record
 * made before the engine had one), the root ({@link rootScope}), or the
 * global scope, its child where a host or a program at the root declares
 * (rule R2). This says who owns a record, not who sees it: visibility reads
 * {@link rootScope} only.
 */
export function isRootDeclarationScope(
  host: ScopeHost,
  scope: ScopeLike | undefined
): boolean {
  const stack = host._evalContextStack;
  return (
    scope === undefined ||
    scope === stack?.[0]?.lexicalScope ||
    scope === stack?.[1]?.lexicalScope
  );
}

/** The record of `name` in `table` that code in the current scope of `host`
 * sees (section 3.1): the read of the type or the protocol registry for code.
 * A read of the table itself (`table[name]`) is the most recent record,
 * whatever scope declared it. */
export function lookupRecord<R extends ScopedRecord>(
  table: Readonly<Record<string, R>>,
  name: string,
  host: ScopeHost
): R | undefined {
  const head = table[name];
  if (head === undefined) return undefined;
  const stack = host._evalContextStack;
  if (stack === undefined || stack.length === 0) return head;
  return resolveScopedRecord(
    head,
    stack[stack.length - 1].lexicalScope,
    rootScope(host)
  );
}
