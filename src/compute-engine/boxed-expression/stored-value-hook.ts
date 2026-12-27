import type { Expression } from '../global-types.js';

/**
 * A hook that a constructor of mutable storage calls for each value it puts
 * in the storage: the constructor of an object type (`type-constructors.ts`)
 * for each field, and `ArrayFrom` (`library/collections.ts`) for each cell.
 * `library/core.ts` installs the function (`assignedValue()`), which a store
 * to a field or a cell applies, so that a value is stored in the same way
 * when the storage is made and when it is written later. The hook is a
 * separate module with no imports of engine code, so that the two
 * constructors do not import `library/core.ts`, which imports them: that
 * would make a cycle of imports.
 */

type StoredValue = (
  ce: object,
  value: Expression,
  code: Expression | undefined
) => Expression;

let hook: StoredValue | undefined;

/** Install the function that `storedValue()` calls. */
export function setStoredValueHook(f: StoredValue): void {
  hook = f;
}

/**
 * The value that a field or a cell stores for `value`: a lazy collection
 * that reads a variable is listed, or keeps the values that its variables
 * hold now, so that a later assignment of the variable does not change it
 * (`assignedValue()` in `library/core.ts`). `value` itself when the hook is
 * not installed. The caller then lists the other finite lazy collections of
 * all the fields or cells with `listedStoredValues()`, which shares one budget
 * between them.
 *
 * `code` is the call of the constructor as written: a part of `value` that was not
 * evaluated reads the names of the code that makes the call.
 */
export function storedValue(
  ce: object,
  value: Expression,
  code: Expression | undefined
): Expression {
  return hook === undefined ? value : hook(ce, value, code);
}
