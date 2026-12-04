import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';
import { isSubtype } from '../../../src/common/type/subtype';

describe('a union element type under a length', () => {
  test('a union of scalars keeps its bare spelling and round-trips', () => {
    const t = parseType('list<(integer | missing)^3>')!;
    // The parser binds the length to the list, so the bare spelling parses
    // back to the same type; consumers match on it, so it is kept.
    expect(typeToString(t)).toBe('list<integer | missing^3>');
    expect(isSubtype(parseType(typeToString(t))!, t)).toBe(true);
    expect(isSubtype(t, parseType(typeToString(t))!)).toBe(true);
  });

  test('a union holding a tuple is parenthesized so that it parses back', () => {
    // The cell of a list with dimensions cannot be a list, so the union
    // holds a tuple: `list<missing | tuple<integer, integer>^2>` would not
    // parse back to the same type.
    const t = parseType('list<(tuple<integer, integer> | missing)^2>')!;
    expect(typeToString(t)).toBe('list<(missing | tuple<integer, integer>)^2>');
    expect(isSubtype(parseType(typeToString(t))!, t)).toBe(true);
    expect(isSubtype(t, parseType(typeToString(t))!)).toBe(true);
  });
});
