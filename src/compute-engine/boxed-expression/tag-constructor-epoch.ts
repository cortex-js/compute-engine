// No import: `definition-restore-point.ts` imports this module, and it must
// not import `global-types.ts` or `types-engine.ts`, even as types.

let _tagConstructorEpoch = 0;

/**
 * A count of the replacements of a tag constructor
 * (`isInertTagConstructor()` of `definition-guards.ts`). A node that is a
 * tagged value keeps its binding record, and `updateDef()` replaces the
 * definition in that record (a constructor function installed for the type,
 * a statement run again), so the data levels of a node that read such a
 * definition (`BoxedFunction._isValueData()`) are computed again when the
 * count moved.
 */
export function tagConstructorEpoch(): number {
  return _tagConstructorEpoch;
}

/** Note that a tag constructor definition is being replaced (see
 * `tagConstructorEpoch()`). */
export function noteTagConstructorReplaced(): void {
  _tagConstructorEpoch += 1;
}
