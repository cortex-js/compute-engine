/**
 * The bindings of a type value (`TypeFrom`, `library/type-value-utils.ts`):
 * a table from a name of its text to the record of the type registry that
 * the name stands for, for a name that the scope which made the value does
 * not read as that record (a private type of a module, a type that a
 * declaration of the caller shadows).
 *
 * The table is kept by the string operand of the `TypeFrom` node, not in
 * the text: two type values of one text are the same value for `isSame` and
 * the hash, whatever their bindings. A copy or a substitution of the node
 * keeps the operand, and so the table. Where two strings of one text are
 * read as one value, the tables must be the same too
 * ({@link sameTypeTextBindings}, {@link typeTextBindingsKey}): the memo of
 * shared evaluations (`BoxedFunction._sameForSharedEvaluation()`), the
 * structural shortcut of `==` (`compare.ts`), and the keys of the shared
 * values of a compilation (`lower.ts`).
 *
 * This module is a leaf: it imports no engine module.
 */

/** A table of bindings: a name of the text, and its record. */
export type TypeTextBindings = ReadonlyMap<string, object>;

const BINDINGS = new WeakMap<object, TypeTextBindings>();

/** Whether a string was ever given bindings: until then no comparison
 * needs to read them ({@link someTypeTextBindings}). */
let anyBindings = false;

/** Whether a string was ever given bindings in this process. */
export function someTypeTextBindings(): boolean {
  return anyBindings;
}

/** The bindings that the string `text` carries, if any. */
export function typeTextBindings(text: object): TypeTextBindings | undefined {
  return BINDINGS.get(text);
}

/** Whether the strings `a` and `b` carry the same bindings: each name bound
 * to the same record, or no bindings at all. */
export function sameTypeTextBindings(a: object, b: object): boolean {
  const ta = BINDINGS.get(a);
  const tb = BINDINGS.get(b);
  if (ta === tb) return true;
  if (ta === undefined || tb === undefined || ta.size !== tb.size) return false;
  for (const [name, record] of ta) if (tb.get(name) !== record) return false;
  return true;
}

/** A number for each record that a key names ({@link typeTextBindingsKey}). */
const RECORD_IDS = new WeakMap<object, number>();
let lastRecordId = 0;

/** A key of the bindings of the string `text`: `''` for none, and the same
 * key for two strings whose bindings are the same
 * ({@link sameTypeTextBindings}). */
export function typeTextBindingsKey(text: object): string {
  const table = BINDINGS.get(text);
  if (table === undefined) return '';
  const parts: string[] = [];
  for (const [name, record] of table) {
    let id = RECORD_IDS.get(record);
    if (id === undefined) RECORD_IDS.set(record, (id = ++lastRecordId));
    parts.push(`${name}=${id}`);
  }
  return parts.sort().join(',');
}

/** Give the string `text`, a new operand of a `TypeFrom` node, the table
 * `bindings`. */
export function setTypeTextBindings(
  text: object,
  bindings: TypeTextBindings
): void {
  BINDINGS.set(text, bindings);
  anyBindings = true;
}
