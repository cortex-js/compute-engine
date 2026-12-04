import { ComputeEngine, compile } from '../../../src/compute-engine';

//
// CE-2364: `MatrixExp(A)`, the matrix exponential e^A. Exact routes under
// `evaluate()` (diagonal, triangular with equal diagonal, 2×2 closed form,
// Parlett for a triangular matrix with distinct diagonal, nilpotent plus a
// multiple of the identity, each also for `t·M`), and scaling and squaring
// with a Padé approximant for a numeric matrix.
//

const ce = new ComputeEngine();
const L = (...rows: any[][]) => ['List', ...rows.map((r) => ['List', ...r])];
const value = (json: any) => ce.box(json).evaluate().toString();

/** The entries of a matrix value as `[re, im]` pairs. */
function entries(e: any): [number, number][][] {
  return e.ops.map((row: any) => row.ops.map((x: any) => [x.re, x.im]));
}

/** Every entry is within `tol` of `expected` (an absolute bound: the
 *  numeric route has an error relative to the norm of the result). */
function expectClose(
  actual: [number, number][][],
  expected: [number, number][][],
  tol: number
) {
  expect(actual.length).toBe(expected.length);
  actual.forEach((row, i) =>
    row.forEach(([re, im], j) => {
      expect(Math.abs(re - expected[i][j][0])).toBeLessThan(tol);
      expect(Math.abs(im - expected[i][j][1])).toBeLessThan(tol);
    })
  );
}

describe('MatrixExp — exact routes', () => {
  test('the rotation generator gives the rotation by 1 radian', () => {
    expect(value(['MatrixExp', L([0, 1], [-1, 0])])).toBe(
      '[[cos(1),sin(1)],[-sin(1),cos(1)]]'
    );
  });

  test('e^(tA) for a symbolic t', () => {
    expect(
      value(['MatrixExp', ['Multiply', 't', L([0, 1], [-1, 0])]])
    ).toBe('[[cos(t),sin(t)],[-sin(t),cos(t)]]');
    // A two-level system, e^(-iHt) with H the Pauli matrix X
    expect(
      value([
        'MatrixExp',
        ['Multiply', ['Negate', 'ImaginaryUnit'], 't', L([0, 1], [1, 0])],
      ])
    ).toBe('[[cos(t),-i * sin(t)],[-i * sin(t),cos(t)]]');
  });

  test('a diagonal matrix, also with symbolic entries', () => {
    expect(value(['MatrixExp', L(['x', 0], [0, 'y'])])).toBe(
      '[[e^x,0],[0,e^y]]'
    );
  });

  test('a 2×2 matrix with q = 0, not triangular', () => {
    // tr = 0 and det = 0, so the matrix is nilpotent: e^A = I + A
    expect(value(['MatrixExp', L([1, -1], [1, -1])])).toBe('[[2,-1],[1,0]]');
  });

  test('nilpotent matrices and a Jordan block: a finite series', () => {
    expect(value(['MatrixExp', L([0, 1, 2], [0, 0, 3], [0, 0, 0])])).toBe(
      '[[1,1,7/2],[0,1,3],[0,0,1]]'
    );
    // Nilpotent, not triangular: N^3 = 0
    expect(value(['MatrixExp', L([1, 1, 3], [5, 2, 6], [-2, -1, -3])])).toBe(
      '[[2,1,3],[13/2,9/2,21/2],[-5/2,-3/2,-7/2]]'
    );
    expect(value(['MatrixExp', L([2, 1, 0], [0, 2, 1], [0, 0, 2])])).toBe(
      '[[e^2,e^2,1/2 * e^2],[0,e^2,e^2],[0,0,e^2]]'
    );
  });

  test('a chain of decays: triangular with distinct diagonal entries', () => {
    const e = ce
      .box([
        'MatrixExp',
        ['Multiply', 't', L([-1, 0, 0], [1, -2, 0], [0, 2, 0])],
      ])
      .evaluate();
    expect(e.toString()).toBe(
      '[[e^(-t),0,0],[-e^(-2t) + e^(-t),e^(-2t),0],[-2e^(-t) + e^(-2t) + 1,1 - e^(-2t),1]]'
    );
  });

  test('a tiny exact entry is not taken for 0', () => {
    const tiny = ['Rational', 1, { num: '100000000000000000000' }];
    expect(value(['MatrixExp', L([0, tiny], [0, 0])])).toBe(
      value(L([1, tiny], [0, 1]))
    );
    const t30 = ['Power', 10, -30];
    expect(
      value(['MatrixExp', L([0, t30, 0], [0, 0, 1], [0, 0, 0])])
    ).toBe(value(L([1, t30, ['Divide', t30, 2]], [0, 1, 1], [0, 0, 1])));
  });

  test('the 2×2 closed form is in radians in every angular unit', () => {
    const deg = new ComputeEngine();
    deg.angularUnit = 'deg';
    const e = deg.box(['MatrixExp', L([0, 1], [-1, 0])]).evaluate().N();
    const [c, s] = [Math.cos(1), Math.sin(1)];
    expectClose(
      entries(e),
      [
        [
          [c, 0],
          [s, 0],
        ],
        [
          [-s, 0],
          [c, 0],
        ],
      ],
      1e-14
    );
  });

  test('radical entries stay exact or unevaluated', () => {
    const e = ce
      .box(['MatrixExp', L([['Sqrt', 2], 1], [1, ['Sqrt', 3]])])
      .evaluate();
    const floats: string[] = [];
    const walk = (x: any) => {
      if (x.isNumberLiteral && !x.isExact) floats.push(x.toString());
      x.ops?.forEach(walk);
    };
    walk(e);
    expect(floats).toEqual([]);
    // The rational case keeps its closed form
    expect(
      ce
        .box(['MatrixExp', L([['Rational', 1, 2], 1], [1, ['Rational', 1, 3]])])
        .evaluate().operator
    ).toBe('List');
  });

  test('an impure operand is evaluated once under N', () => {
    const e = ce.box(['MatrixExp', L([['Random'], 0], [0, 0])]).N();
    const [[a], , , [d]] = entries(e).flat();
    expect(d).toBe(1);
    expect(a).toBeGreaterThanOrEqual(1);
    expect(a).toBeLessThan(Math.E);
    // A host function that counts its calls
    const host = new ComputeEngine();
    let calls = 0;
    host.declare('hostDraw', {
      signature: '() -> real',
      pure: false,
      evaluate: () => {
        calls += 1;
        return host.number(0.5);
      },
    } as any);
    host.box(['MatrixExp', L([['hostDraw'], 0], [0, 0])]).N();
    expect(calls).toBe(1);
    // A symbol whose value holds the impure call: `isPure` of the symbol
    // does not read its value
    host.declare('M', {
      type: 'matrix',
      value: host.box(L([['hostDraw'], 0], [0, 0]), { canonical: true }),
    } as any);
    calls = 0;
    host.box(['MatrixExp', 'M']).N();
    expect(calls).toBe(1);
  });

  test('an exact matrix with no exact route stays unevaluated', () => {
    const A = L([1, 2, 0], [0, 1, 1], [1, 0, 1]);
    expect(ce.box(['MatrixExp', A]).evaluate().operator).toBe('MatrixExp');
    // Taylor series, which converges well for this matrix of small norm
    const ref = [
      [3.6395373547052583, 5.893937360735871, 2.809431654950972],
      [1.404715827475486, 3.6395373547052583, 2.9469686803679354],
      [2.9469686803679354, 2.809431654950972, 3.6395373547052583],
    ].map((row) => row.map((x): [number, number] => [x, 0]));
    expectClose(entries(ce.box(['MatrixExp', A]).N()), ref, 1e-13);
  });
});

describe('MatrixExp — numeric route', () => {
  test('a non-normal matrix with a large norm (Moler and Van Loan)', () => {
    // A truncated Taylor series loses every digit here: its terms reach
    // about 1e37 before they cancel. The eigenvalues are -1 and -17, so
    // e^A = (e^-1 (A + 17I) - e^-17 (A + I)) / 16.
    const A = L(
      [{ num: '-49.0' }, { num: '24.0' }],
      [{ num: '-64.0' }, { num: '31.0' }]
    );
    const [a, b] = [Math.exp(-1), Math.exp(-17)];
    const ref: [number, number][][] = [
      [
        [-2 * a + 3 * b, 0],
        [1.5 * a - 1.5 * b, 0],
      ],
      [
        [-4 * a + 4 * b, 0],
        [3 * a - 2 * b, 0],
      ],
    ];
    expectClose(entries(ce.box(['MatrixExp', A]).evaluate()), ref, 1e-12);
  });

  test('a complex matrix: e^(-iXt) at t = 0.5', () => {
    const A = L(
      [0, ['Complex', 0, -0.5]],
      [['Complex', 0, -0.5], 0]
    );
    const [c, s] = [Math.cos(0.5), Math.sin(0.5)];
    expectClose(
      entries(ce.box(['MatrixExp', A]).evaluate()),
      [
        [
          [c, 0],
          [0, -s],
        ],
        [
          [0, -s],
          [c, 0],
        ],
      ],
      1e-15
    );
  });
});

describe('MatrixExp — errors and compilation', () => {
  test('a matrix that is not square', () => {
    expect(value(['MatrixExp', L([1, 2, 3], [4, 5, 6])])).toContain(
      'expected-square-matrix'
    );
  });

  test('JavaScript compiles a matrix of declared order', () => {
    const decl = new ComputeEngine();
    decl.declare('m', 'matrix<real^(2x2)>');
    const r = compile(decl.box(['MatrixExp', 'm']), { fallback: false });
    expect(r.run!({ m: [[0, 2], [0, 0]] })).toEqual([[1, 2], [0, 1]]);
  });
});
