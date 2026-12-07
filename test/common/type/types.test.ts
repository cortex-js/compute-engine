import { parseType } from '../../../src/common/type/parse';
import { reduceType } from '../../../src/common/type/reduce';
import { typeToString } from '../../../src/common/type/serialize';
import { isSubtype, narrow } from '../../../src/common/type/subtype';

// An open extent of a list type is stored as -1. It is printed as `?`, the
// spelling the type parser reads back, and the printed type parses back to
// the same type. Before, a mixed shape printed the -1 (`matrix<integer^(2x-1)>`,
// which does not parse), and a shape of rank 3 or more printed a nested list
// (`list<list<list<integer^3>>^2>`), a wider type that allows rows of
// different lengths.
describe('OPEN EXTENTS IN LIST TYPES', () => {
  const spellings: [string, string][] = [
    ['matrix<integer^(2x?)>', 'matrix<integer^(2x?)>'],
    ['matrix<integer^(2x?)>', 'matrix<integer^(2x?)>'],
    ['matrix<integer^(?x3)>', 'matrix<integer^(?x3)>'],
    ['matrix<2x?>', 'matrix<2x?>'],
    ['matrix<number^(?x2)>', 'matrix<?x2>'],
    ['matrix<string^(2x?)>', 'matrix<string^(2x?)>'],
    ['tensor<integer^(2x?x3)>', 'tensor<integer^(2x?x3)>'],
    ['tensor<integer^(?x?x?)>', 'tensor<integer^(?x?x?)>'],
  ];
  test.each(spellings)('%s prints as %s and parses back', (input, printed) => {
    const t = parseType(input);
    expect(typeToString(t)).toBe(printed);
    const back = parseType(printed);
    expect(typeToString(back)).toBe(printed);
    expect(isSubtype(t, back) && isSubtype(back, t)).toBe(true);
  });
});

describe('ZERO-LENGTH AXES IN LIST TYPES', () => {
  // A zero-length axis is kept: `matrix<integer^(2x0)>` is two empty rows, a
  // value of rank 2 with 0 elements. The reduction used to drop the zero
  // axis (`vector<integer^2>`, a list of two integers) and read an all-zero
  // shape as `nothing`.
  const spellings: [string, string, number[]][] = [
    ['matrix<integer^(2x0)>', 'matrix<integer^(2x0)>', [2, 0]],
    ['matrix<integer^(0x2)>', 'matrix<integer^(0x2)>', [0, 2]],
    ['matrix<integer^(0x0)>', 'matrix<integer^(0x0)>', [0, 0]],
    ['list<integer^0>', 'vector<integer^0>', [0]],
    ['tensor<integer^(2x0x3)>', 'tensor<integer^(2x0x3)>', [2, 0, 3]],
    ['matrix<0x2>', 'matrix<0x2>', [0, 2]],
  ];
  test.each(spellings)(
    '%s reduces to %s and keeps its axes',
    (input, printed, dims) => {
      const t = parseType(input);
      const reduced = reduceType(t);
      expect(typeToString(reduced)).toBe(printed);
      expect(typeof reduced === 'object' && reduced.kind === 'list').toBe(true);
      if (typeof reduced === 'object' && reduced.kind === 'list')
        expect(reduced.dimensions).toEqual(dims);
      const back = parseType(printed);
      expect(typeToString(reduceType(back))).toBe(printed);
      expect(isSubtype(t, back) && isSubtype(back, t)).toBe(true);
    }
  );

  test('`0x2` in a dimension position is the shape 0 x 2, not a hexadecimal 2', () => {
    expect(typeToString(parseType('matrix<integer^(0x2)>'))).toBe(
      typeToString(parseType('matrix<integer^(0 x 2)>'))
    );
    expect(typeToString(parseType('matrix<integer^(0x2)>'))).not.toBe(
      'vector<integer^2>'
    );
  });

  test('a dimension is never a hexadecimal literal: `0xa` is the shape 0 x a', () => {
    // `a` is a legal dimension-variable name, so `0xa` is zero rows and `a`
    // columns, not the hexadecimal number 10.
    const t = parseType('matrix<integer^(0xa)>');
    expect(typeToString(t)).toBe('matrix<integer^(0xa)>');
    expect(typeof t === 'object' && t.kind === 'list' && t.dimensions).toEqual([
      0, -1,
    ]);
    expect(
      typeof t === 'object' && t.kind === 'list' && t.dimensionVariables
    ).toEqual([undefined, 'a']);
    expect(typeToString(parseType(typeToString(t)))).toBe(
      'matrix<integer^(0xa)>'
    );
    expect(typeToString(parseType('matrix<integer^(0xN)>'))).toBe(
      'matrix<integer^(0xN)>'
    );
    expect(typeToString(parseType('tensor<integer^(2 x 0x3)>'))).toBe(
      'tensor<integer^(2x0x3)>'
    );
    // The separator is a lowercase `x`: `0X2` is not a shape, and it is an
    // error instead of the hexadecimal number 2.
    expect(() => parseType('list<integer^(0X2)>')).toThrow();
  });

  test('a zero-length axis is not a list of the other axes', () => {
    expect(
      isSubtype(
        parseType('matrix<integer^(2x0)>'),
        parseType('list<integer^2>')
      )
    ).toBe(false);
    expect(
      isSubtype(parseType('matrix<integer^(2x0)>'), parseType('matrix'))
    ).toBe(true);
    expect(
      isSubtype(
        parseType('matrix<integer^(2x0)>'),
        parseType('matrix<integer^(2x3)>')
      )
    ).toBe(false);
  });
});

// `narrow` is the meet of two types. Two numeric ranges that are not
// subtype-related can still share values, and their meet is the
// intersection of the intervals, as the intersection reducer (`reduceType`)
// computes it. Before this, `narrow` returned `never` for every partly
// overlapping pair.
describe('NARROW OF NUMERIC RANGES', () => {
  const meet = (a: string, b: string) =>
    typeToString(narrow(parseType(a), parseType(b)));

  test.each([
    // Overlapping, in either order.
    ['integer<-5..5>', 'integer<1..>', 'integer<1..5>'],
    ['integer<1..>', 'integer<-5..5>', 'integer<1..5>'],
    ['real<0..>', 'real<..1>', 'real<0..1>'],
    // Nested: the inner range.
    ['integer<2..4>', 'integer<1..10>', 'integer<2..4>'],
    // Disjoint: no common value.
    ['integer<-5..0>', 'integer<1..>', 'never'],
    ['real<0<..>', 'real<..0>', 'never'],
    // Open-ended against a bare tier, and across tiers.
    ['real<0..>', 'integer', 'integer<0..>'],
    ['integer<0..>', 'real<-1..0.5>', 'integer<0..0>'],
    // Unchanged for pairs that are not numeric ranges.
    ['integer', 'string', 'never'],
  ])('narrow(%s, %s) is %s', (a, b, expected) => {
    expect(meet(a, b)).toBe(expected);
    // The meet agrees with the intersection reducer.
    expect(
      typeToString(
        reduceType({
          kind: 'intersection',
          types: [parseType(a), parseType(b)],
        })
      )
    ).toBe(expected);
  });
});
