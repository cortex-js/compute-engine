import type { BoxedType } from '../../common/type/boxed-type.js';
import type { Expression } from '../global-types.js';

/**
 * A hook that `BoxedFunction.type` calls for a `List`: the type of a list
 * of written-out data that a spread literal made from another list and some
 * more elements (`[...xs, v]`), computed from the walk of the first list and
 * the new elements. `library/collections.ts` installs the function
 * (`joinedListLiteralType()`), which owns the walk of a `List` literal. The
 * hook is a separate module with no imports of engine code, so that
 * `boxed-function.ts` does not import the library.
 */
type JoinedListType = (list: Expression) => BoxedType | undefined;

let hook: JoinedListType | undefined;

/** Install the function that `joinedListType()` calls. */
export function setJoinedListTypeHook(f: JoinedListType): void {
  hook = f;
}

/**
 * The type of the `List` node `list`, when a spread literal made it and it
 * is written-out data. `undefined` for any other list: its type is then
 * given by the type handler of `List`.
 */
export function joinedListType(list: Expression): BoxedType | undefined {
  return hook?.(list);
}
