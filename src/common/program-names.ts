//
// The engine name of a program's own definition of a library name.
//
// A standard-library definition is immutable for a program. When a program
// binds the name of a library operator (`function Add(a, b) { … }`, a
// parameter `List`), the resolution pass (`resolve-library-names.ts`) gives
// that binding, and every written use of it, a name of its own in the engine.
// The operator notation (`+`, `[1, 2]`), a qualified name (`std::Add`) and the
// calls that the engine builds keep the library name, so none of them can
// reach the program's definition.
//
// The mark is a modifier letter that is valid in a symbol and that no key of
// a usual keyboard writes. `writtenName()` removes it wherever a name is shown.
//

const MARK = '\u02B9';

/** The engine name of the binding that a program writes `name`. */
export function programName(name: string): string {
  return name + MARK;
}

/** The name as the program writes it, for an engine name. */
export function writtenName(name: string): string {
  // Also a capture (`___List`) and a member of a namespace (`Set::area`).
  return name.includes(MARK)
    ? name.replace(/^(_*[A-Z][A-Za-z0-9]+)\u02B9(?=$|::)/, '$1')
    : name;
}

/** The text `text` of a message with each engine name in it as the program
 * writes it. */
export function writtenText(text: string): string {
  return text.includes(MARK)
    ? text.replace(/(^|[^A-Za-z0-9])([A-Z][A-Za-z0-9]+)\u02B9/g, '$1$2')
    : text;
}

/** The value `value` with {@link writtenText} applied to each string and each
 * key that it holds; the value itself when none changes. */
export function writtenValue<T>(value: T): T {
  if (typeof value === 'string') return writtenText(value) as T;
  if (Array.isArray(value)) {
    const items = value.map((x) => writtenValue(x));
    return items.some((x, i) => x !== value[i]) ? (items as T) : value;
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    return value;
  const entries = Object.entries(value).map(([k, v]): [string, unknown] => [
    writtenText(k),
    writtenValue(v),
  ]);
  return entries.some(([k, v]) => v !== (value as Record<string, unknown>)[k])
    ? (Object.fromEntries(entries) as T)
    : value;
}
