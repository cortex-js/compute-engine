import { collectionElementType } from '../../../src/common/type/utils';
import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';

/**
 * The entry type of a record. Record types are closed: a value of
 * `record{a: integer, b: string}` has only the keys `a` and `b`, so an entry
 * is `tuple<string, integer | string>`, the join of the field types, and
 * `Map`, `FlatMap` and `Values` are typed by it. A field that holds
 * `Missing` keeps its key (the store rule of `docs/ERROR-MODEL.md`, rule 5,
 * admits it where the field type admits a present value).
 *
 * Design: `docs/plans/2026-11-07-ce71-record-fields.md` (CE-71). Before,
 * record types were open and the entry type was `tuple<string, any>`
 * (CE-77).
 */

describe('the entry type of a record', () => {
  test('collectionElementType', () => {
    expect(
      typeToString(collectionElementType(parseType('record{a: integer}'))!)
    ).toBe('tuple<string, integer>');
    expect(
      typeToString(
        collectionElementType(parseType('record{a: integer, b: string?}'))!
      )
    ).toBe('tuple<string, integer | string>');
  });
});
