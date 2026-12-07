/**
 * CE-2512, A6 and A7: `\mathbb{R}^{m\times n}` is the set of the m×n real
 * matrices, `MatrixSpace(RealNumbers, m, n)`, and is written back with the
 * `\times`.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { LatexSyntax } from '../../../src/latex-syntax';
import type { MathJsonExpression } from '../../../src/math-json';

const ce = new ComputeEngine();
const json = (latex: string) => ce.parse(latex).json;
const raw = (latex: string) => ce.parse(latex, { form: 'raw' }).json;
const written = (latex: string) => ce.parse(latex).latex;
const element = (value: unknown, space: unknown) =>
  ce.box(['Element', value, space] as any).evaluate().json;

const R22: MathJsonExpression = ['MatrixSpace', 'RealNumbers', 2, 2];
const RMN: MathJsonExpression = ['MatrixSpace', 'RealNumbers', 'm', 'n'];

describe('MATRIX SPACE READINGS', () => {
  test('a \\times between two dimensions on a number set', () => {
    expect(json('\\mathbb{R}^{2\\times 2}')).toEqual(R22);
    expect(json('\\mathbb{R}^{m \\times n}')).toEqual(RMN);
    expect(json('\\R^{m\\times n}')).toEqual(RMN);
    expect(json('\\mathbb{C}^{2\\times 3}')).toEqual([
      'MatrixSpace',
      'ComplexNumbers',
      2,
      3,
    ]);
    expect(json('\\mathbb{Z}^{2\\times 3}')).toEqual([
      'MatrixSpace',
      'Integers',
      2,
      3,
    ]);
    expect(json('\\mathbb{Q}^{m\\times 3}')).toEqual([
      'MatrixSpace',
      'RationalNumbers',
      'm',
      3,
    ]);
  });

  test('the dimensions are not folded', () => {
    expect(raw('\\mathbb{R}^{2\\times 2}')).toEqual(R22);
    expect(json('\\mathbb{R}^{(n+1)\\times n}')).toEqual([
      'MatrixSpace',
      'RealNumbers',
      ['Add', 'n', 1],
      'n',
    ]);
  });

  test('other superscripts keep their reading', () => {
    // A single dimension is a vector space (`vector-space.test.ts`)
    expect(json('\\mathbb{R}^n')).toEqual(['VectorSpace', 'RealNumbers', 'n']);
    expect(json('\\mathbb{R}^2')).toEqual(['VectorSpace', 'RealNumbers', 2]);
    expect(json('\\mathbb{R}^{2}')).toEqual(['VectorSpace', 'RealNumbers', 2]);
    expect(json('\\mathbb{Z}^*')).toEqual(['Superstar', 'Integers']);
    expect(json('A^{m\\times n}')).toEqual([
      'Power',
      'A',
      ['Multiply', 'm', 'n'],
    ]);
    // Only a `\times`, once, outside of a group, gives a matrix space
    expect(raw('\\mathbb{R}^{m\\cdot n}')).toEqual([
      'VectorSpace',
      'RealNumbers',
      ['Multiply', 'm', 'n'],
    ]);
    expect(raw('\\mathbb{R}^{(m\\times n)}')).toEqual([
      'VectorSpace',
      'RealNumbers',
      ['Multiply', 'm', 'n'],
    ]);
    expect(raw('\\mathbb{R}^{2\\times 2\\times 3}')).toEqual([
      'Power',
      'RealNumbers',
      ['Multiply', 2, 2, 3],
    ]);
  });
});

describe('MATRIX SPACE WRITTEN FORMS', () => {
  test('written with \\times, and read back', () => {
    expect(ce.box(R22).latex).toBe('\\mathbb{R}^{2\\times 2}');
    expect(ce.box(RMN).latex).toBe('\\mathbb{R}^{m\\times n}');
    expect(written('A \\in \\mathbb{R}^{2\\times 2}')).toBe(
      'A\\in\\mathbb{R}^{2\\times 2}'
    );
    for (const s of [
      'RealNumbers',
      'ComplexNumbers',
      'Integers',
      'RationalNumbers',
      'NonNegativeIntegers',
      'PositiveNumbers',
      'AlgebraicNumbers',
    ]) {
      const space = ce.box(['MatrixSpace', s, 2, 'n']);
      expect(ce.parse(space.latex).json).toEqual(space.json);
    }
    const sum = ce.box(['MatrixSpace', 'RealNumbers', ['Add', 'm', 1], 'n']);
    expect(sum.latex).toBe('\\mathbb{R}^{(m+1)\\times n}');
    expect(ce.parse(sum.latex).json).toEqual(sum.json);
    // A product dimension is fenced, so its `\times` does not read as a
    // third dimension
    const ce2 = new ComputeEngine();
    ce2.declare('k', 'integer<1..>');
    ce2.declare('n', 'integer<1..>');
    const product = ce2.box([
      'MatrixSpace',
      'RealNumbers',
      ['Multiply', 'k', ['Add', 'k', 1]],
      'n',
    ]);
    expect(product.json).toEqual([
      'MatrixSpace',
      'RealNumbers',
      ['Multiply', 'k', ['Add', 'k', 1]],
      'n',
    ]);
    expect(ce2.parse(product.latex).json).toEqual(product.json);
  });
});

describe('MATRIX SPACE WITHOUT AN ENGINE', () => {
  test('a standalone parser reads the number sets that are written', () => {
    const standalone = new LatexSyntax();
    expect(standalone.parse('\\mathbb{R}^{2\\times 2}')).toEqual([
      'MatrixSpace',
      'RealNumbers',
      2,
      2,
    ]);
    const written = standalone.serialize([
      'MatrixSpace',
      'ComplexNumbers',
      2,
      'n',
    ]);
    expect(written).toBe('\\mathbb{C}^{2\\times n}');
    expect(standalone.parse(written)).toEqual([
      'MatrixSpace',
      'ComplexNumbers',
      2,
      'n',
    ]);
    // Another base keeps the power reading
    expect(standalone.parse('A^{m\\times n}')).toEqual([
      'Power',
      'A',
      ['Multiply', 'm', 'n'],
    ]);
  });
});

describe('MATRIX SPACE CANONICAL FORM AND TYPE', () => {
  test('the type is a set of matrices', () => {
    expect(ce.box(R22).type.toString()).toBe('set<matrix<real^(2x2)>>');
    expect(ce.box(RMN).type.toString()).toBe('set<matrix<real>>');
    expect(
      ce.box(['MatrixSpace', 'ComplexNumbers', 2, 3]).type.toString()
    ).toBe('set<matrix<complex^(2x3)>>');
  });

  test('a dimension that is not a positive integer is an error', () => {
    for (const d of [0, -1, 2.5]) {
      const e = ce.box(['MatrixSpace', 'RealNumbers', d, 2]);
      expect(e.isValid).toBe(false);
      expect(e.json).toEqual([
        'MatrixSpace',
        'RealNumbers',
        [
          'Error',
          ['ErrorCode', "'incompatible-type'", "'integer<1..>'", `'${d}'`],
          d,
        ],
        2,
      ]);
    }
    expect(ce.box(['MatrixSpace', 3, 2, 2]).isValid).toBe(false);
  });

  test('evaluate keeps the space', () => {
    expect(ce.box(R22).evaluate().json).toEqual(R22);
  });
});

describe('MATRIX SPACE MEMBERSHIP', () => {
  const m = (...rows: unknown[][]) => [
    'List',
    ...rows.map((r) => ['List', ...r]),
  ];

  test('a matrix literal', () => {
    expect(element(m([1, 2], [3, 4]), R22)).toBe('True');
    expect(element(['Matrix', m([1, 2], [3, 4])], R22)).toBe('True');
    expect(
      ce
        .parse(
          '\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}\\in\\mathbb{R}^{2\\times 2}'
        )
        .evaluate().json
    ).toBe('True');
    // Another shape
    expect(element(m([1, 2, 3], [4, 5, 6]), R22)).toBe('False');
    expect(element(m([1, 2], [3]), R22)).toBe('False');
    expect(element(['List', 1, 2], R22)).toBe('False');
    expect(element(3, R22)).toBe('False');
    // An entry that is not in the set
    expect(element(m([1, 2], [3, ['Complex', 0, 1]]), R22)).toBe('False');
    expect(element(m([1, 2], [3, { str: 'a' }]), R22)).toBe('False');
    expect(
      element(m([1, ['Rational', 1, 2]], [3, 4]), [
        'MatrixSpace',
        'Integers',
        2,
        2,
      ])
    ).toBe('False');
    expect(element(m([1, 2], [3, 4]), ['MatrixSpace', 'Integers', 2, 2])).toBe(
      'True'
    );
  });

  test('entries of unknown value, or symbolic dimensions, are not decided', () => {
    expect(element(m(['a', 'b'], ['c', 'd']), R22)).toEqual([
      'Element',
      m(['a', 'b'], ['c', 'd']),
      R22,
    ]);
    expect(element(m([1, 2], [3, 4]), RMN)).toEqual([
      'Element',
      m([1, 2], [3, 4]),
      RMN,
    ]);
    // An entry that is not real decides, whatever the dimensions
    expect(element(m([1, 2], [3, ['Complex', 0, 1]]), RMN)).toBe('False');
  });

  test('a symbol is decided by its declared type', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('A', 'matrix<real^2x2>');
    ce2.declare('G', 'matrix<integer^2x2>');
    ce2.declare('B', 'matrix<2x2>');
    ce2.declare('C', 'matrix<real^3x3>');
    ce2.declare('H', 'matrix<real>');
    ce2.declare('D', 'real');
    const el = (x: string, space: unknown) =>
      ce2.box(['Element', x, space] as any).evaluate().json;
    expect(el('A', R22)).toBe('True');
    expect(el('G', R22)).toBe('True');
    expect(el('C', R22)).toBe('False');
    expect(el('D', R22)).toBe('False');
    expect(el('D', RMN)).toBe('False');
    // The cells of `B` may be complex; `H` has no shape; `U` has no type
    for (const x of ['B', 'H', 'U'])
      expect(el(x, R22)).toEqual(['Element', x, R22]);
    // A symbolic dimension decides only `False`
    expect(el('A', RMN)).toEqual(['Element', 'A', RMN]);
    // The element type of a narrower set does not prove membership; a
    // refutation by shape or type still holds
    ce2.declare('Z', 'matrix<integer^2x2>');
    for (const [x, set] of [
      ['A', 'PositiveNumbers'],
      ['A', 'NegativeNumbers'],
      ['Z', 'NonNegativeIntegers'],
      ['Z', 'PositiveIntegers'],
      ['Z', 'Primes'],
      ['A', 'AlgebraicNumbers'],
    ]) {
      const space = ['MatrixSpace', set, 2, 2];
      expect(el(x, space)).toEqual(['Element', x, space]);
    }
    expect(el('C', ['MatrixSpace', 'PositiveNumbers', 2, 2])).toBe('False');
    expect(el('D', ['MatrixSpace', 'Primes', 2, 2])).toBe('False');
    expect(el('Z', ['MatrixSpace', 'RealNumbers', 2, 2])).toBe('True');
    // A literal is decided by the membership of each entry in the set
    const positive = ['MatrixSpace', 'PositiveIntegers', 2, 2];
    expect(
      ce2
        .box([
          'Element',
          ['List', ['List', 1, 2], ['List', 3, 4]],
          positive,
        ] as any)
        .evaluate().json
    ).toBe('True');
    expect(
      ce2
        .box([
          'Element',
          ['List', ['List', 1, -2], ['List', 3, 4]],
          positive,
        ] as any)
        .evaluate().json
    ).toBe('False');
  });
});
