/**
 * `\mathbb{R}^n` is the set of the real vectors of n entries,
 * `VectorSpace(RealNumbers, n)`, and is written back with a superscript.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { LatexSyntax } from '../../../src/latex-syntax';
import type { MathJsonExpression } from '../../../src/math-json';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';

const ce = new ComputeEngine();
const json = (latex: string) => ce.parse(latex).json;
const raw = (latex: string) => ce.parse(latex, { form: 'raw' }).json;
const element = (value: unknown, space: unknown) =>
  ce.box(['Element', value, space] as any).evaluate().json;

const R2: MathJsonExpression = ['VectorSpace', 'RealNumbers', 2];
const R3: MathJsonExpression = ['VectorSpace', 'RealNumbers', 3];
const RN: MathJsonExpression = ['VectorSpace', 'RealNumbers', 'n'];

describe('VECTOR SPACE READINGS', () => {
  test('a dimension as the exponent of a number set', () => {
    expect(json('\\mathbb{R}^n')).toEqual(RN);
    expect(json('\\mathbb{R}^{n}')).toEqual(RN);
    expect(json('\\R^3')).toEqual(R3);
    expect(json('\\mathbb{R}^2')).toEqual(R2);
    expect(json('\\mathbb{R}^{2}')).toEqual(R2);
    expect(json('\\mathbb{C}^{2}')).toEqual([
      'VectorSpace',
      'ComplexNumbers',
      2,
    ]);
    expect(json('\\mathbb{Z}^3')).toEqual(['VectorSpace', 'Integers', 3]);
    expect(json('\\mathbb{N}^2')).toEqual([
      'VectorSpace',
      'NonNegativeIntegers',
      2,
    ]);
  });

  test('a sum, a difference or a product of dimensions', () => {
    expect(json('\\mathbb{R}^{n+1}')).toEqual([
      'VectorSpace',
      'RealNumbers',
      ['Add', 'n', 1],
    ]);
    expect(raw('\\mathbb{R}^{n-1}')).toEqual([
      'VectorSpace',
      'RealNumbers',
      ['Subtract', 'n', 1],
    ]);
    expect(json('\\mathbb{R}^{2n}')).toEqual([
      'VectorSpace',
      'RealNumbers',
      ['Multiply', 2, 'n'],
    ]);
    expect(json('\\mathbb{R}^{m\\cdot n}')).toEqual([
      'VectorSpace',
      'RealNumbers',
      ['Multiply', 'm', 'n'],
    ]);
    // A `\times` inside a group is a product, not a matrix space
    expect(json('\\mathbb{R}^{(m\\times n)}')).toEqual([
      'VectorSpace',
      'RealNumbers',
      ['Multiply', 'm', 'n'],
    ]);
  });

  test('a declared symbol of a set type is a base', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('F', 'set<real>');
    ce2.declare('k', 'integer<1..>');
    expect(ce2.parse('F^k').json).toEqual(['VectorSpace', 'F', 'k']);
  });

  test('a letter that names a library operator is a dimension', () => {
    expect(json('\\R^N')).toEqual(['VectorSpace', 'RealNumbers', 'N']);
    expect(json('\\R^D')).toEqual(['VectorSpace', 'RealNumbers', 'D']);
    expect(json('\\R^{N+1}')).toEqual([
      'VectorSpace',
      'RealNumbers',
      ['Add', 'N', 1],
    ]);
  });

  test('a constant declared as an integer is a dimension', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('i', 'integer<1..>');
    ce2.declare('e', 'integer<1..>');
    expect(ce2.parse('\\R^i').json).toEqual([
      'VectorSpace',
      'RealNumbers',
      'i',
    ]);
    expect(ce2.parse('\\R^e').json).toEqual([
      'VectorSpace',
      'RealNumbers',
      'e',
    ]);
  });

  test('\\R^1 is the set of the reals', () => {
    expect(json('\\R^1')).toEqual('RealNumbers');
    expect(json('\\R^{1}')).toEqual('RealNumbers');
    expect(ce.parse('3\\in\\R^1').evaluate().json).toBe('True');
  });

  test('other superscripts keep their reading', () => {
    expect(json('\\mathbb{R}^+')).toEqual('PositiveNumbers');
    expect(json('\\mathbb{R}^{+}')).toEqual('PositiveNumbers');
    expect(json('\\mathbb{R}^-')).toEqual('NegativeNumbers');
    expect(json('\\R^{>0}')).toEqual('PositiveNumbers');
    expect(json('\\mathbb{R}^*')).toEqual(['Superstar', 'RealNumbers']);
    expect(json('\\mathbb{Z}^*')).toEqual(['Superstar', 'Integers']);
    expect(json('\\R^\\complement')).toEqual(['Complement', 'RealNumbers']);
    expect(json('\\R^c')).toEqual(['Complement', 'RealNumbers']);
    expect(json('\\R^{c}')).toEqual(['Complement', 'RealNumbers']);
    expect(json('\\R^T')).toEqual(['Transpose', 'RealNumbers']);
    expect(raw('\\R^{-1}')).toEqual(['Power', 'RealNumbers', ['Negate', 1]]);
    expect(raw('\\R^{-n}')).toEqual(['Power', 'RealNumbers', ['Negate', 'n']]);
    expect(json('\\R^0')).toEqual(['Power', 'RealNumbers', 0]);
    expect(json('\\R^{2.5}')).toEqual(['Power', 'RealNumbers', 2.5]);
    expect(json('\\R^{\\mathbb{N}}')).toEqual([
      'Power',
      'RealNumbers',
      'NonNegativeIntegers',
    ]);
    expect(json('\\R^\\pi')).toEqual(['Power', 'RealNumbers', 'Pi']);
    expect((json('\\mathbb{R}^{\\geq 0}') as unknown as unknown[])[0]).toBe(
      'Power'
    );
    // Not a number set
    expect(json('A^n')).toEqual(['Power', 'A', 'n']);
    expect(json('x^2')).toEqual(['Power', 'x', 2]);
    // A matrix space
    expect(json('\\mathbb{R}^{2\\times 3}')).toEqual([
      'MatrixSpace',
      'RealNumbers',
      2,
      3,
    ]);
    // Two `\times`
    expect(raw('\\mathbb{R}^{2\\times 2\\times 3}')).toEqual([
      'Power',
      'RealNumbers',
      ['Multiply', 2, 2, 3],
    ]);
  });
});

describe('VECTOR SPACE WRITTEN FORMS', () => {
  test('written with a superscript, and read back', () => {
    expect(ce.box(R2).latex).toBe('\\mathbb{R}^2');
    expect(ce.box(RN).latex).toBe('\\mathbb{R}^{n}');
    expect(ce.box(['VectorSpace', 'RealNumbers', 12]).latex).toBe(
      '\\mathbb{R}^{12}'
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
      for (const n of [2, 'n', ['Add', 'n', 1], ['Multiply', 2, 'n']]) {
        const space = ce.box(['VectorSpace', s, n] as any);
        expect(ce.parse(space.latex).json).toEqual(space.json);
      }
    }
    // A dimension that would read back as something else is written as a
    // call: `\\R^1` is the reals, `\\R^c` a complement, `\\R^e` a power
    const ce3 = new ComputeEngine();
    for (const name of ['c', 'e', 'i']) ce3.declare(name, 'integer<1..>');
    for (const n of [1, 'c', 'e', 'i', ['Add', 'e', 1]]) {
      const space = ce3.box(['VectorSpace', 'RealNumbers', n] as any);
      expect(space.latex).toMatch(/^\\operatorname\{VectorSpace\}/);
      expect(ce3.parse(space.latex).json).toEqual(space.json);
    }
    expect(ce.box(['VectorSpace', 'PositiveNumbers', 2]).latex).toBe(
      '\\operatorname{VectorSpace}(\\mathbb{R}_{>0}, 2)'
    );
    // A product written with a `\times` is fenced, so that it does not read
    // as a matrix space
    const ce2 = new ComputeEngine();
    ce2.declare('k', 'integer<1..>');
    const product = ce2.box([
      'VectorSpace',
      'RealNumbers',
      ['Multiply', 'k', ['Add', 'k', 1]],
    ]);
    expect(product.latex).toBe('\\mathbb{R}^{(k\\times(k+1))}');
    expect(ce2.parse(product.latex).json).toEqual(product.json);
  });

  test('a dimension that does not read back is written as a call', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('n', 'integer<1..>');
    ce2.declare('x', 'real');
    ce2.declare('v', 'list<real>');
    const standalone = new LatexSyntax();
    for (const d of [
      ['Binomial', 'n', 2],
      ['Add', ['Floor', 'x'], 2],
      ['Length', 'v'],
    ]) {
      const json: MathJsonExpression = ['VectorSpace', 'RealNumbers', d] as any;
      const space = ce2.box(json);
      expect(space.latex).toMatch(/^\\operatorname\{VectorSpace\}/);
      expect(ce2.parse(space.latex).json).toEqual(space.json);
      expect(standalone.serialize(json)).toMatch(
        /^\\operatorname\{VectorSpace\}/
      );
    }
    // A symbol spelled as a superscript that another entry reads (`^T` is
    // a transpose)
    ce2.declare('T', 'integer<1..>');
    const t = ce2.box(['VectorSpace', 'RealNumbers', 'T']);
    expect(t.latex).toBe('\\operatorname{VectorSpace}(\\mathbb{R}, T)');
    expect(ce2.parse(t.latex).json).toEqual(t.json);
    // A power of a dimension is written with a superscript
    const square = ce2.box(['VectorSpace', 'RealNumbers', ['Power', 'n', 2]]);
    expect(square.latex).toBe('\\mathbb{R}^{n^2}');
    expect(ce2.parse(square.latex).json).toEqual(square.json);
  });

  test('a constant is not a dimension', () => {
    const standalone = new LatexSyntax();
    for (const [latex, name] of [
      ['\\R^{\\infty}', 'PositiveInfinity'],
      ['\\R^{\\varphi}', 'GoldenRatio'],
      ['\\R^{\\gamma}', 'EulerGamma'],
    ]) {
      expect(json(latex)).toEqual(['Power', 'RealNumbers', name]);
      expect(standalone.parse(latex)).toEqual(['Power', 'RealNumbers', name]);
    }
  });

  test('without an engine', () => {
    const standalone = new LatexSyntax();
    expect(standalone.parse('\\mathbb{R}^n')).toEqual(RN);
    expect(standalone.parse('\\R^3')).toEqual(R3);
    const written = standalone.serialize([
      'VectorSpace',
      'ComplexNumbers',
      'n',
    ]);
    expect(written).toBe('\\mathbb{C}^{n}');
    expect(standalone.parse(written)).toEqual([
      'VectorSpace',
      'ComplexNumbers',
      'n',
    ]);
    expect(standalone.parse('A^n')).toEqual(['Power', 'A', 'n']);
    expect(standalone.parse('\\R^c')).toEqual(['Power', 'RealNumbers', 'c']);
    expect(standalone.parse('\\R^\\pi')).toEqual([
      'Power',
      'RealNumbers',
      'Pi',
    ]);
  });
});

describe('VECTOR SPACE TYPE', () => {
  test('the type is a set of vectors', () => {
    // A tuple is a member too: the element type has a tuple arm
    expect(ce.box(R2).type.toString()).toBe(
      'set<tuple<real, real> | vector<real^2>>'
    );
    expect(ce.box(RN).type.toString()).toBe('set<tuple | vector<real>>');
    expect(ce.box(['VectorSpace', 'ComplexNumbers', 3]).type.toString()).toBe(
      'set<tuple<complex, complex, complex> | vector<complex^3>>'
    );
    expect(ce.box(['VectorSpace', 'Integers', 2]).type.toString()).toBe(
      'set<tuple<integer, integer> | vector<integer^2>>'
    );
    // A large dimension has a bare tuple arm
    expect(
      ce.box(['VectorSpace', 'RealNumbers', 4294967296]).type.toString()
    ).toBe('set<tuple | vector<real^4294967296>>');
    // The type of a matrix space is a set of matrices only
    expect(ce.box(['MatrixSpace', 'RealNumbers', 2, 2]).type.toString()).toBe(
      'set<matrix<real^(2x2)>>'
    );
  });

  test('a dimension that is not a positive integer is an error', () => {
    for (const d of [0, -1, 2.5]) {
      const e = ce.box(['VectorSpace', 'RealNumbers', d]);
      expect(e.isValid).toBe(false);
      expect(e.json).toEqual([
        'VectorSpace',
        'RealNumbers',
        [
          'Error',
          ['ErrorCode', "'incompatible-type'", "'integer<1..>'", `'${d}'`],
          d,
        ],
      ]);
    }
    expect(ce.box(['VectorSpace', 3, 2]).isValid).toBe(false);
  });

  test('evaluate keeps the space, which is infinite', () => {
    expect(ce.box(R2).evaluate().json).toEqual(R2);
    expect(ce.box(R2).isFiniteCollection).toBe(false);
    expect(ce.box(R2).count).toBe(Infinity);
  });

  test('does not compile', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('v', 'list<real>');
    for (const to of ['javascript', 'glsl']) {
      for (const expr of [R2, ['Element', 'v', R2]])
        expect(() =>
          compile(ce2.box(expr as any), { to, fallback: false } as any)
        ).toThrow(/Could not compile/);
    }
  });
});

describe('VECTOR SPACE MEMBERSHIP', () => {
  test('a list or a tuple literal', () => {
    expect(element(['List', 1, 2], R2)).toBe('True');
    expect(element(['Tuple', 1, 2], R2)).toBe('True');
    expect(json('(1,2)\\in\\mathbb{R}^2')).toEqual([
      'Element',
      ['Tuple', 1, 2],
      R2,
    ]);
    expect(ce.parse('(1,2)\\in\\mathbb{R}^2').evaluate().json).toBe('True');
    expect(ce.parse('[1,2,3]\\in\\mathbb{R}^3').evaluate().json).toBe('True');
    // Another length
    expect(element(['List', 1, 2, 3], R2)).toBe('False');
    expect(element(['Tuple', 1, 2, 3], R2)).toBe('False');
    expect(element(['List'], R2)).toBe('False');
    // A matrix, a scalar
    expect(element(['List', ['List', 1, 2], ['List', 3, 4]], R2)).toBe('False');
    expect(element(['List', ['List', 1], ['List', 2], ['List', 3]], R2)).toBe(
      'False'
    );
    expect(element(3, R2)).toBe('False');
    // A column or a row vector of `n` entries is not decided
    const column = ce.parse(
      '\\begin{pmatrix}1\\\\2\\end{pmatrix}\\in\\mathbb{R}^2'
    );
    expect(column.evaluate().operator).toBe('Element');
    for (const m of [
      ['List', ['List', 1], ['List', 2]],
      ['List', ['List', 1, 2]],
      ['Matrix', ['List', ['List', 1], ['List', 2]]],
    ])
      expect((element(m, R2) as unknown as unknown[])[0]).toBe('Element');
    // An entry that is not in the set
    expect(element(['List', 1, ['Complex', 0, 1]], R2)).toBe('False');
    expect(element(['List', 1, { str: 'a' }], R2)).toBe('False');
    expect(
      element(['List', 1, ['Rational', 1, 2]], ['VectorSpace', 'Integers', 2])
    ).toBe('False');
    expect(element(['List', 1, 2], ['VectorSpace', 'Integers', 2])).toBe(
      'True'
    );
    // Each entry is asked of the set
    const positive = ['VectorSpace', 'PositiveIntegers', 2];
    expect(element(['List', 1, 2], positive)).toBe('True');
    expect(element(['List', 1, -2], positive)).toBe('False');
  });

  test('entries of unknown value, or a symbolic dimension, are not decided', () => {
    expect(element(['List', 'a', 'b'], R2)).toEqual([
      'Element',
      ['List', 'a', 'b'],
      R2,
    ]);
    expect(element(['List', 1, 2], RN)).toEqual([
      'Element',
      ['List', 1, 2],
      RN,
    ]);
    // An entry that is not real decides, whatever the dimension
    expect(element(['List', 1, ['Complex', 0, 1]], RN)).toBe('False');
  });

  test('a symbol is decided by its declared type', () => {
    const ce2 = new ComputeEngine();
    const types: [string, string][] = [
      ['v', 'vector<real^2>'],
      ['u', 'vector<integer^2>'],
      ['w', 'vector<real^3>'],
      ['p', 'tuple<real, real>'],
      ['q', 'tuple<real, real, real>'],
      ['s', 'tuple<string, string>'],
      ['l', 'list<real>'],
      ['c', 'vector<complex^2>'],
      ['M', 'matrix<real^2x2>'],
      ['K', 'matrix<real^2x1>'],
      ['L', 'matrix<real^1x2>'],
      ['J', 'matrix<real^3x1>'],
      ['D', 'real'],
    ];
    for (const [name, type] of types) ce2.declare(name, type);
    const el = (x: string, space: unknown) =>
      ce2.box(['Element', x, space] as any).evaluate().json;
    const open = (x: string, space: unknown) =>
      expect(el(x, space)).toEqual(['Element', x, space]);

    for (const x of ['v', 'u', 'p']) expect(el(x, R2)).toBe('True');
    for (const x of ['w', 'q', 's', 'M', 'J', 'D'])
      expect(el(x, R2)).toBe('False');
    // `l` has no length, the entries of `c` may be real, `U` has no type,
    // `K` and `L` are a column and a row vector
    for (const x of ['l', 'c', 'U', 'K', 'L']) open(x, R2);
    // A symbolic dimension decides only `False`
    for (const x of ['v', 'p', 'l']) open(x, RN);
    for (const x of ['s', 'M', 'D']) expect(el(x, RN)).toBe('False');
    // The element type of a narrower set does not prove membership; a
    // refutation by length or type still holds
    for (const set of ['PositiveNumbers', 'NonNegativeIntegers', 'Primes'])
      open('v', ['VectorSpace', set, 2]);
    open('p', ['VectorSpace', 'PositiveNumbers', 2]);
    expect(el('w', ['VectorSpace', 'PositiveNumbers', 2])).toBe('False');
    expect(el('u', ['VectorSpace', 'ComplexNumbers', 2])).toBe('True');
  });

  test('a collection of no fixed length is not decided', () => {
    const Z3: MathJsonExpression = ['VectorSpace', 'Integers', 3];
    // `Range(1, 3)` is `[1, 2, 3]`
    for (const r of [
      ['Range', 1, 3],
      ['Linspace', 0, 1, 3],
    ])
      expect(element(r, Z3)).toEqual(['Element', r, Z3]);
    const ce2 = new ComputeEngine();
    ce2.declare('r', 'range');
    ce2.declare('a', 'array<real>');
    ce2.declare('s', 'string');
    const el = (x: string, space: MathJsonExpression) =>
      ce2.box(['Element', x, space]).evaluate().json;
    expect(el('r', Z3)).toEqual(['Element', 'r', Z3]);
    expect(el('a', R2)).toEqual(['Element', 'a', R2]);
    expect(el('s', R2)).toBe('False');
  });

  test('a transparent alias is read as its definition', () => {
    const ce2 = new ComputeEngine();
    ce2.declareType('Point', 'tuple<real, real>', { alias: true });
    ce2.declareType('Point3', 'tuple<real, real, real>', { alias: true });
    ce2.declareType('Mat', 'matrix<real^2x2>', { alias: true });
    ce2.declare('p', 'Point');
    ce2.declare('q', 'Point3');
    ce2.declare('m', 'Mat');
    const el = (x: string, space: MathJsonExpression) =>
      ce2.box(['Element', x, space]).evaluate().json;
    expect(el('p', R2)).toBe('True');
    expect(el('q', R2)).toBe('False');
    expect(el('m', ['MatrixSpace', 'RealNumbers', 2, 2])).toBe('True');
  });

  test('a user function named List or Tuple is not a literal', () => {
    const R1: MathJsonExpression = ['VectorSpace', 'RealNumbers', 1];
    const M11: MathJsonExpression = ['MatrixSpace', 'RealNumbers', 1, 1];
    expect(element(['Tuple', 1], R1)).toBe('True');
    expect(element(['List', ['List', 1]], M11)).toBe('True');
    for (const name of ['Tuple', 'List']) {
      const ce2 = new ComputeEngine();
      ce2
        .box(['DefineFunction', name, ['Function', ['Add', 'x', 100], 'x']])
        .evaluate();
      // The call is the number 101
      const el = (x: MathJsonExpression, space: MathJsonExpression) =>
        ce2.box(['Element', x, space]).evaluate().json;
      expect(el([name, 1], R1)).toBe('False');
      if (name === 'List') expect(el(['List', ['List', 1]], M11)).toBe('False');
    }
  });

  test('a large dimension builds no type of its size', () => {
    const big: MathJsonExpression = ['VectorSpace', 'RealNumbers', 4294967296];
    expect(element(3, big)).toBe('False');
    expect(element(['List', 1, 2], big)).toBe('False');
    expect(element(['Tuple', 1, 2], big)).toBe('False');
    const ce2 = new ComputeEngine();
    ce2.declare('v', 'vector<real^2>');
    ce2.declare('p', 'tuple<real, real>');
    for (const x of ['v', 'p'])
      expect(ce2.box(['Element', x, big]).evaluate().json).toBe('False');
  });
});
