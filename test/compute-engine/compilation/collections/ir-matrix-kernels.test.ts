import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';
import { executeEpsil } from '../../../../src/epsil.js';

// The constructors of a constant matrix (`IdentityMatrix`, `ZeroMatrix`,
// `OnesMatrix`, `Zeros`, `Ones`, `Fill`), the predicates of a matrix, and the
// kernels of `numerics/matrix-decompositions.ts` that compiled JavaScript
// shares with the interpreter. Each compiled value is the interpreter's
// `.N()` value, or a `RangeError` where the interpreter gives an error or
// leaves the operator unevaluated (`AdjugateMatrix` of a matrix that is not
// square).

type Json = unknown;
type Grid = number[][];
type Vars = Record<string, unknown>;

const ce = new ComputeEngine();
ce.jit = 'off';
ce.declare('M', 'matrix<real>');
ce.declare('A', 'matrix<real>');
ce.declare('K', 'matrix<real^2x2>');
ce.declare('J', 'matrix<real^2x3>');
ce.declare('v', 'list<real>');
ce.declare('n', 'integer');
ce.declare('m', 'integer');
ce.declare('x', 'real');

const box = (json: Json): Expression => ce.box(json as never);
const js = (json: Json, options: object = {}) =>
  compile(box(json), { fallback: false, ...options } as never);

const toJson = (v: unknown): Json =>
  Array.isArray(v) ? ['List', ...v.map(toJson)] : v;

function read(e: Expression): unknown {
  if (e.symbol === 'True' || e.symbol === 'False') return e.symbol === 'True';
  if (e.operator === 'Tuple' || e.operator === 'List') return e.ops!.map(read);
  return e.re;
}

/** The interpreter's value of `json` at `vars`, or `'error'` (an error or an
 *  unevaluated form). */
function interpreted(json: Json, vars: Vars): unknown {
  const values = Object.fromEntries(
    Object.entries(vars).map(([k, x]) => [k, box(toJson(x))])
  );
  return ce.withValues(values as never, () => {
    const r = box(json).N();
    return r.operator === 'Error' || r.operator === (json as Json[])[0]
      ? 'error'
      : read(r);
  });
}

function agree(v: unknown, w: unknown): boolean {
  if (Array.isArray(w))
    return (
      Array.isArray(v) &&
      v.length === w.length &&
      w.every((x, i) => agree(v[i], x))
    );
  if (typeof v !== 'number' || typeof w !== 'number') return v === w;
  return Math.abs(v - w) <= 1e-12 * Math.max(1, Math.abs(w));
}

/** `json` compiles and agrees with the interpreter at each of `points`; the
 *  number of points where both give an error. */
function check(json: Json, points: Vars[]): number {
  const r = js(json);
  let errors = 0;
  for (const p of points) {
    const want = interpreted(json, p);
    if (want === 'error') {
      expect(() => r.run!(p as never)).toThrow(RangeError);
      errors += 1;
      continue;
    }
    const got = r.run!(p as never);
    if (!agree(got, want))
      throw new Error(
        `${JSON.stringify(json)} at ${JSON.stringify(p)}: ${JSON.stringify(got)}, the interpreter ${JSON.stringify(want)}`
      );
  }
  return errors;
}

const SIZES: Vars[] = [
  { n: 2, m: 3, x: 1.5 },
  { n: 1, m: 1, x: -2 },
  { n: 4, m: 2, x: 0 },
];
const BELOW_ONE: Vars[] = [
  { n: 0, m: 2, x: 1 },
  { n: -3, m: 2, x: 1 },
];

describe('the constructors of a constant matrix', () => {
  test.each([
    [['IdentityMatrix', 'n']],
    [['N', ['IdentityMatrix', 'n']]],
    [['N', ['OnesMatrix', 'n', 'm'], 15]],
    [['N', ['ZeroMatrix', 'n']]],
    [['ZeroMatrix', 'n']],
    [['ZeroMatrix', 'n', 'm']],
    [['OnesMatrix', 'n']],
    [['OnesMatrix', 'n', 'm']],
    [['OnesMatrix', 'n', 2]],
  ] as [Json][])('%j: an extent below 1 is an error', (json) => {
    expect(check(json, [...SIZES, ...BELOW_ONE])).toBe(2);
  });

  test.each([
    [['Zeros', 'n', 'm']],
    [['Ones', 'n', 'm']],
    [['Fill', 'x', 'n']],
    [['Fill', 'x', 'n', 'm']],
    [['Fill', 'x', 2, 'n']],
  ] as [Json][])('%j: an extent below 1 is an empty axis', (json) => {
    expect(check(json, [...SIZES, ...BELOW_ONE])).toBe(0);
  });

  test.each([
    [['IdentityMatrix', 3]],
    [['ZeroMatrix', 2, 3]],
    [['OnesMatrix', 2]],
    [['Zeros', 2, 0]],
    [['Ones', 2, 2, 2]],
    [['Fill', 'x', 2, 3]],
  ] as [Json][])('%j: constant extents', (json) => {
    expect(check(json, SIZES)).toBe(0);
  });

  test('their value is an operand of other operators', () => {
    const points = [
      { M: [[4, 2], [2, 5]], n: 2, x: 0.5 },
      { M: [[1, 2, 0], [3, 4, 1], [0, 1, 1]], n: 3, x: 2 },
    ];
    const I = ['IdentityMatrix', 'n'];
    check(['Add', 'M', I], points);
    check(['MatrixMultiply', I, 'M'], points);
    check(['Determinant', ['Subtract', 'M', ['Multiply', 'x', I]]], points);
    check(['Trace', I], points);
    // The initial lower triangle of luFactor in linear-algebra.epsil.
    check(['Multiply', ['N', I], 0], points);
    expect(() => js(['N', I, 5])).toThrow(/precision/);
    expect(() => js(['N', I], { mode: 'bigint' })).toThrow(/`N` of a value of type `matrix`/);
  });

  test('the value of `Fill` is evaluated once', () => {
    const r = js(['Fill', ['Random'], 'n', 'm']).run!({ n: 3, m: 4 } as never);
    expect(new Set((r as unknown as Grid).flat()).size).toBe(1);
  });

  test('a matrix has rows of its own', () => {
    const r = js(['ZeroMatrix', 'n']).run!({ n: 2 } as never) as any;
    r[0][0] = 7;
    expect(r).toEqual([[7, 0], [0, 0]]);
  });

  test.each([
    ['an extent below 1', ['IdentityMatrix', 0], {}, /an extent below 1/],
    ['a real extent', ['IdentityMatrix', 'x'], {}, /not an integer/],
    ['GLSL', ['IdentityMatrix', 3], { to: 'glsl' }, /only on JavaScript/],
    ['interval', ['IdentityMatrix', 3], { to: 'interval-js' }, /only on JavaScript/],
  ] as [string, Json, object, RegExp][])('%s declines', (_, json, o, why) => {
    expect(() => js(json, o)).toThrow(why);
  });

  test('the bigint mode builds the matrix of `bigint` entries', () => {
    expect(js(['IdentityMatrix', 3], { mode: 'bigint' }).run!({})).toEqual([
      [1n, 0n, 0n],
      [0n, 1n, 0n],
      [0n, 0n, 1n],
    ]);
  });
});

const SQUARE: Grid[] = [
  [[7]],
  [[4, 2], [2, 5]],
  [[1, 2], [2, 4]],
  [[0, 2], [3, 1]],
  [[2, 0, 0], [0, 3, 0], [0, 0, -1]],
  [[4, 1, 0.5], [1, 3, -1], [0.5, -1, 6]],
  [[0.5, 1, 2], [1, 1, 1], [3, 2, 1]],
];
const OBLONG: Grid[] = [
  [[1, 2, 3], [4, 5, 6]],
  [[1, 2], [2, 4], [3, 6]],
  [[1.5, -2, 0.25, 4]],
];
const at = (grids: Grid[]): Vars[] => grids.map((M) => ({ M, A: M }));

describe('the operators of a matrix of run-time size', () => {
  test.each([
    [['MatrixRank', 'M']],
    [['IsSquareMatrix', 'M']],
    [['IsSymmetric', 'M']],
    [['IsDiagonal', 'M']],
    [['Norm', 'M']],
    [['Norm', 'M', 1]],
    [['Norm', 'M', 2]],
    [['Norm', 'M', 'PositiveInfinity']],
    [['Norm', 'M', "'Frobenius'"]],
    [['Norm', 'M', "'Infinity'"]],
    [['SingularValues', 'M']],
    [['RowReduce', 'M']],
    [['QRDecomposition', 'M']],
    [['SVD', 'M']],
    [['HadamardProduct', 'M', 'A']],
    [['HadamardProduct', 'M', ['Add', 'A', 1]]],
  ] as [Json][])('%j: any shape', (json) => {
    expect(check(json, at([...SQUARE, ...OBLONG]))).toBe(0);
  });

  test.each([[['AdjugateMatrix', 'M']], [['LUDecomposition', 'M']]] as [Json][])(
    '%j: a matrix that is not square is an error',
    (json) => {
      expect(check(json, at([...SQUARE, ...OBLONG]))).toBe(OBLONG.length);
    }
  );

  test('CholeskyDecomposition: an error unless symmetric with no negative pivot', () => {
    const run = js(['CholeskyDecomposition', 'M']).run! as any;
    expect(run({ M: [[4, 2], [2, 5]] })).toEqual([[2, 0], [1, 2]]);
    expect(() => run({ M: [[1, 2], [3, 4]] })).toThrow(/symmetric/);
    expect(() => run({ M: [[1, 2], [2, 1]] })).toThrow(/positive-definite/);
    expect(check(['CholeskyDecomposition', 'M'], at([...SQUARE, ...OBLONG]))).toBe(
      6
    );
  });

  test('HadamardProduct of two sizes', () => {
    const run = js(['HadamardProduct', 'M', 'A']).run! as any;
    expect(() => run({ M: [[1, 2]], A: [[1], [2]] })).toThrow(RangeError);
    expect(() => js(['HadamardProduct', 'K', 'J'])).toThrow(/two sizes/);
    expect(js(['HadamardProduct', 'v', 'v']).run!({ v: [2, 3] } as never)).toEqual(
      [4, 9]
    );
  });

  test('a number or a list is not a square matrix', () => {
    for (const h of ['IsSquareMatrix', 'IsSymmetric', 'IsDiagonal'])
      for (const operand of ['x', 'v', 'J'])
        expect(js([h, operand]).run!({ x: 1, v: [1], J: OBLONG[0] } as never)).toBe(
          false
        );
  });

  test('a matrix of no row is not a square matrix', () => {
    for (const h of ['IsSquareMatrix', 'IsSymmetric', 'IsDiagonal']) {
      check([h, ['Zeros', 'n', 'n']], [...SIZES, ...BELOW_ONE]);
      check([h, ['Zeros', 'n', 'm']], [...SIZES, ...BELOW_ONE]);
      check([h, ['Zeros', 0, 0]], SIZES);
    }
  });

  test('the adjugate has no negative zero', () => {
    const r = js(['AdjugateMatrix', 'M']).run!({ M: [[1, 0], [0, 1]] } as never);
    expect(Object.is((r as any)[0][1], 0)).toBe(true);
  });

  test('an entry that is not finite gives NaN', () => {
    const M = [[1, Infinity], [2, 3]];
    const all = (json: Json) =>
      [js(json).run!({ M } as never)].flat(Infinity as 1) as unknown[];
    for (const h of ['SingularValues', 'SVD', 'QRDecomposition'])
      expect(all([h, 'M']).every((x) => Number.isNaN(x))).toBe(true);
  });

  test.each([
    ['an order of a matrix norm', ['Norm', 'M', 3], /order other than 1, 2 and Infinity/],
    ['a stated oblong matrix', ['AdjugateMatrix', 'J'], /not square/],
    ['a list', ['MatrixRank', 'v'], /not a matrix/],
    ['eigenvalues', ['Eigenvalues', 'M'], /Eigenvalues/],
  ] as [string, Json, RegExp][])('%s declines', (_, json, why) => {
    expect(() => js(json)).toThrow(why);
  });
});

describe('a decomposition in a program', () => {
  /** The call `f(M)` of the Epsil function `f(a)` of the body `body`. */
  const f = (body: string) => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    const { diagnostics } = executeEpsil(
      engine,
      `function f(a: matrix<real>) { ${body} }`
    );
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    engine.declare('M', 'matrix<real>');
    const call = engine.box(['f', 'M'] as never);
    const run = compile(call, { fallback: false }).run! as any;
    return (M: Grid) => run({ M });
  };

  test('a pattern takes the factors, whose product is the matrix', () => {
    const products = [
      'let (p, l, u) = luDecomposition(a); matrixMultiply(transpose(p), matrixMultiply(l, u))',
      'let (q, r) = qrDecomposition(a); matrixMultiply(q, r)',
      'let (u, s, v) = svd(a); matrixMultiply(u, matrixMultiply(s, transpose(v)))',
    ];
    for (const body of products) {
      const run = f(body);
      for (const M of [...SQUARE, ...(body.includes('lu') ? [] : OBLONG)])
        run(M).forEach((row: number[], i: number) =>
          row.forEach((x, j) => expect(x).toBeCloseTo(M[i][j], 10))
        );
    }
  });

  test('a constant index takes one factor', () => {
    const points = at(SQUARE);
    check(['At', ['LUDecomposition', 'M'], 2], points);
    check(['At', ['SVD', 'M'], -1], points);
    expect(() => js(['At', ['SVD', 'M'], 4])).toThrow(/constant in range/);
    expect(() => js(['At', ['SVD', 'M'], 'n'])).toThrow(/constant in range/);
  });

  test('a tuple of matrices of run-time size in a variable declines', () => {
    expect(() => f('let d = luDecomposition(a); d[2]')).toThrow(
      /a record with a field of lists of a run-time length/
    );
  });

  test('a pattern of another number of names declines', () => {
    expect(() => f('let (p, l) = luDecomposition(a); l')).toThrow(
      /a pattern of 2 names for a tuple of 3 elements/
    );
  });
});
