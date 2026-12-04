import { BoxedType } from '../../../src/common/type/boxed-type';
import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';

describe('DIMENSION VARIABLES — grammar and round trip', () => {
  const spellings: [string, string][] = [
    [
      '(x: list<integer^N>) -> integer where N',
      '(x: vector<integer^N>) -> integer where N',
    ],
    ['(x: vector<T^N>) -> T where T, N', '(x: vector<T^N>) -> T where T, N'],
    [
      '(x: matrix<real^(NxN)>) -> real where N',
      '(x: matrix<real^(NxN)>) -> real where N',
    ],
    [
      '(x: matrix<integer^(3xN)>) -> integer where N',
      '(x: matrix<integer^(3xN)>) -> integer where N',
    ],
    [
      '(x: tensor<integer^(MxNxP)>) -> integer where M, N, P',
      '(x: tensor<integer^(MxNxP)>) -> integer where M, N, P',
    ],
    // Spaced separators and a mixed literal/variable shape.
    [
      '(x: matrix<T^(M x 3)>) -> T where T, M',
      '(x: matrix<T^(Mx3)>) -> T where T, M',
    ],
    [
      '(n: N, x: vector<T^N>) -> T where T, N',
      '(n: N, x: vector<T^N>) -> T where T, N',
    ],
  ];
  test.each(spellings)('%s parses and prints as %s', (input, printed) => {
    const t = parseType(input);
    expect(typeToString(t)).toBe(printed);
    // The printed form re-parses to the same type.
    expect(typeToString(parseType(printed))).toBe(printed);
  });

  test('a dimension variable is the -1 wildcard plus a name', () => {
    const t = parseType('(x: matrix<T^(2xN)>) -> T where T, N') as any;
    const x = t.args[0].type;
    expect(x.dimensions).toEqual([2, -1]);
    expect(x.dimensionVariables).toEqual([undefined, 'N']);
    expect(t.typeParams.map((p: any) => [p.name, p.kind])).toEqual([
      ['T', undefined],
      ['N', 'value'],
    ]);
  });

  test('a value variable at a type position is the flagged variable node', () => {
    const t = parseType('(n: N, x: vector<T^N>) -> N where T, N') as any;
    expect(t.args[0].type).toEqual({
      kind: 'variable',
      name: 'N',
      value: true,
    });
    expect(t.result).toEqual({ kind: 'variable', name: 'N', value: true });
  });

  test('the leading position keeps its meaning: `vector<T>` is an element type', () => {
    // Only after `^` is a bare identifier a length; `vector<N>` is a vector of N.
    const t = parseType('(x: vector<N>) -> N where N') as any;
    expect(t.args[0].type).toEqual({
      kind: 'list',
      elements: { kind: 'variable', name: 'N' },
      dimensions: [-1],
    });
    expect(t.typeParams[0].kind).toBeUndefined();
  });

  test('an `x`-joined group of variables IS a shape in the leading position', () => {
    expect(
      typeToString(parseType('(x: matrix<MxN>) -> integer where M, N'))
    ).toBe('(x: matrix<number^(MxN)>) -> integer where M, N');
  });
});

describe('DIMENSION VARIABLES — review follow-ups (2026-09-29)', () => {
  test('a variable named with an `x` inside is one name, and prints with a spaced separator', () => {
    for (const [input, printed] of [
      [
        '(a: vector<real^idx>, b: vector<real^idx>) -> real where idx',
        '(a: vector<real^idx>, b: vector<real^idx>) -> real where idx',
      ],
      [
        '(x: matrix<T^(M x idx)>) -> T where T, M, idx',
        '(x: matrix<T^(M x idx)>) -> T where T, M, idx',
      ],
      [
        '(x: matrix<T^(idx x N)>) -> T where T, idx, N',
        '(x: matrix<T^(idx x N)>) -> T where T, idx, N',
      ],
      [
        '(x: matrix<Max x 2>) -> integer where Max',
        '(x: matrix<number^(Max x 2)>) -> integer where Max',
      ],
      [
        '(x: matrix<M x N>) -> integer where M, N',
        '(x: matrix<number^(MxN)>) -> integer where M, N',
      ],
    ]) {
      const t = parseType(input);
      expect(typeToString(t)).toBe(printed);
      expect(typeToString(parseType(printed))).toBe(printed);
    }
    // Fused, two names cannot be told apart from one: `Mxidx` is one name.
    expect(() =>
      parseType('(x: matrix<T^(Mxidx)>) -> T where T, M, idx')
    ).toThrow('`Mxidx` is not quantified');
  });
});

// The shape of a tensor is spelled in one place, on the outer `matrix` or
// `tensor` head: a list with dimensions cannot have list cells, so the nested
// spelling `list<vector<integer^3>^2>` is not a type, and two rows of three
// integers are `matrix<integer^(2x3)>` (`tensor<integer^(2x3)>` is the same
// type). A plain list
// of rows (`list<vector<integer^3>>`) is read by its elements: it is a
// list of vectors, not a matrix (its rows may be anything that is a
// vector of three integers, and it carries no length), so it is admitted
// at a `matrix<T^(MxN)>` parameter only provisionally and pins no length.
// A matrix is a list of its rows: `matrix<integer^(2x3)>` is a
// `list<vector<integer^3>>`, and the reverse does not hold.
describe('DIMENSION VARIABLES — a list of rows is not a matrix', () => {
  test.each([
    ['matrix<integer^(2x3)>', 'matrix<integer>', true],
    ['tensor<integer^(2x3)>', 'matrix<integer^(2x3)>', true],
    ['matrix<integer^(2x3)>', 'matrix<integer^(3x2)>', false],
    ['matrix<integer^(2x3)>', 'matrix<real>', true],
    // A plain list of rows is read by its elements: a list of vectors, not
    // a matrix, and not a list of integers.
    ['list<vector<integer^3>>', 'matrix<integer>', false],
    ['list<vector<integer^3>>', 'matrix<integer^(2x3)>', false],
    ['list<vector<integer^3>>', 'matrix<integer^(?x3)>', false],
    ['list<vector<integer^3>>', 'list<integer>', false],
    ['list<vector<integer^3>>', 'collection<integer>', false],
    ['list<vector<integer^3>>', 'list<list<integer>>', true],
    ['list<vector<integer^3>>', 'collection<vector<integer>>', true],
    // Plain lists nested around a matrix or a vector are not a tensor of
    // the larger rank.
    ['list<list<vector<integer^2>>>', 'tensor<integer^(4x3x2)>', false],
    ['list<matrix<integer^(2x2)>>', 'tensor<integer^(3x2x2)>', false],
    // Rows with no length can differ in length: not a matrix.
    ['list<list<integer>>', 'matrix<integer>', false],
    // Rows of length `-1` (any length) can differ in length too: `[[1],
    // [2, 3]]` is a `list<vector<integer^1> | vector<integer^2>>`.
    ['list<vector<integer>>', 'matrix<integer>', false],
    ['list<list<string>>', 'matrix<integer>', false],
    // A matrix is a list of its rows, and a tensor of rank 3 a list of its
    // matrices.
    ['matrix<integer^(2x3)>', 'list<vector<integer^3>>', true],
    ['tensor<integer^(3x2x2)>', 'list<matrix<integer^(2x2)>>', true],
  ])('%s <: %s is %s', (a, b, expected) => {
    expect(new BoxedType(a).matches(new BoxedType(b))).toBe(expected);
  });
});
