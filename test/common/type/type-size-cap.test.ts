import {
  boundTypeSize,
  TYPE_SIZE_LIMIT,
  typeSizeUpTo,
} from '../../../src/common/type/size-cap';
import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';
import { isSubtype } from '../../../src/common/type/subtype';

describe('boundTypeSize', () => {
  const bound = (s: string, limit?: number) =>
    typeToString(boundTypeSize(parseType(s)!, limit));

  test('a type under the limit is returned as is', () => {
    const t = parseType('tuple<number, list<integer>>')!;
    expect(boundTypeSize(t)).toBe(t);
  });

  test('the size counts one node per primitive and per compound', () => {
    expect(typeSizeUpTo('number', 10)).toBe(1);
    expect(typeSizeUpTo(parseType('list<number>')!, 10)).toBe(2);
    expect(typeSizeUpTo(parseType('tuple<number, string>')!, 10)).toBe(3);
    expect(typeSizeUpTo(parseType('(number, string) -> boolean')!, 10)).toBe(
      4
    );
    expect(
      typeSizeUpTo(parseType('record{a: number, b: list<string>}')!, 10)
    ).toBe(4);
  });

  test('compound components keep their kind and arity with any slots', () => {
    // 1 + 2 × 3 = 7 nodes; with a limit of 4 the pairs flatten, and the
    // outer tuple keeps its shape.
    expect(bound('tuple<tuple<number, number>, tuple<number, number>>', 4)).toBe(
      'tuple<tuple<any, any>, tuple<any, any>>'
    );
    expect(bound('list<tuple<number, number>>', 2)).toBe(
      'list<tuple<any, any>>'
    );
    expect(bound('tuple<a: list<number>, b: (number) -> number>', 3)).toBe(
      'tuple<a: list<any>, b: function>'
    );
    expect(bound('record{p: tuple<number, number>, q: number}', 3)).toBe(
      'record{p: tuple<any, any>, q: number}'
    );
  });

  test('a flattened slot admits absence: the result is a supertype', () => {
    // `unknown` excludes `missing` and `nothing`; `any` does not.
    const t = parseType('tuple<tuple<integer | missing, nothing>, number>')!;
    const b = boundTypeSize(t, 3);
    expect(typeToString(b)).toBe('tuple<tuple<any, any>, number>');
    expect(isSubtype(t, b)).toBe(true);
    expect(isSubtype(parseType('tuple<tuple<missing, nothing>, number>')!, b)).toBe(
      true
    );
  });

  test('a negation of a leaf stays; a negation of a compound widens', () => {
    expect(bound('tuple<!string, tuple<number, number>>', 3)).toBe(
      'tuple<!string, tuple<any, any>>'
    );
  });

  test('a wide flat type is kept: it is linear in the value it describes', () => {
    const wide = `tuple<${Array(TYPE_SIZE_LIMIT).fill('number').join(', ')}>`;
    expect(bound(wide)).toBe(wide);
    const fields = Array.from(
      { length: TYPE_SIZE_LIMIT },
      (_, i) => `f${i}: number`
    );
    const record = `record{${fields.join(', ')}}`;
    expect(bound(record)).toBe(record);
  });

  test('a union of flattened members is deduplicated and unwrapped', () => {
    const b = boundTypeSize(
      parseType('list<tuple<number, number> | tuple<string, string>>')!,
      3
    );
    expect(typeToString(b)).toBe('list<tuple<any, any>>');
    // One member left: the union wrapper is gone, not kept around one type.
    expect((b as any).elements.kind).toBe('tuple');
    expect(bound('list<list<number> | list<string>>', 3)).toBe('list<list<any>>');
    // Two members of different kinds stay two members.
    expect(bound('list<list<number> | tuple<number, number>>', 3)).toBe(
      'list<list<any> | tuple<any, any>>'
    );
  });

  test('a broadcastable keeps its wrapper; a dimensioned list is small', () => {
    expect(bound('broadcastable<tuple<number, number>>', 2)).toBe(
      'broadcastable<tuple<any, any>>'
    );
    // `vector<3>` is `list<number^3>`: the dimensions are not nodes.
    expect(typeSizeUpTo(parseType('list<vector<3>>')!, 10)).toBe(3);
  });
});
