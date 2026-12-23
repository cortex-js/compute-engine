/**
 * The parse handlers of the default dictionary that read a list of plain
 * numbers, `[1, -2]`: the brackets, the prefix `-` and the infix `,`.
 *
 * The parser reads such a list with a scan that does not call them
 * (`parseNumberList()` in `parse.ts`), so it uses the scan only when these
 * are the handlers of the active dictionary: an entry of the host for `[`,
 * `-` or `,` must be called. This module is a leaf, so that the dictionary
 * and the parser can both import it.
 */
export const NUMBER_LIST_HANDLERS = new WeakSet<object>();

/** Add the parse handler `handler` to `NUMBER_LIST_HANDLERS`. */
export function numberListHandler<T extends object>(handler: T): T {
  NUMBER_LIST_HANDLERS.add(handler);
  return handler;
}
