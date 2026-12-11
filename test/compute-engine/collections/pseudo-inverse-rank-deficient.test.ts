import { Complex } from 'complex.js';
import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';

// The pseudoinverse of a matrix that is not of full rank, from a rank
// factorization `A = C·F` in exact rational arithmetic
// (`rankDeficientPseudoInverse()` of `library/linear-algebra.ts`, CE-1388).

const ce = new ComputeEngine();

/** The largest defect of a Penrose condition that a test accepts. */
const TOLERANCE = 1e-10;

const list = (m: unknown[][]): any => [
  'List',
  ...m.map((row) => ['List', ...row]),
];

const cells = (m: Expression): Complex[][] =>
  (m as any).ops.map((row: any) =>
    row.ops.map((x: Expression) => new Complex(x.re, x.im))
  );

function product(a: Complex[][], b: Complex[][]): Complex[][] {
  return a.map((row) =>
    b[0].map((_, j) =>
      row.reduce((s, x, k) => s.add(x.mul(b[k][j])), new Complex(0, 0))
    )
  );
}

const adjoint = (a: Complex[][]): Complex[][] =>
  a[0].map((_, j) => a.map((row) => row[j].conjugate()));

function distance(a: Complex[][], b: Complex[][]): number {
  let d = 0;
  a.forEach((row, i) =>
    row.forEach((x, j) => (d = Math.max(d, x.sub(b[i][j]).abs())))
  );
  return d;
}

/**
 * The largest defect of the four Penrose conditions, which define the
 * pseudoinverse `X` of `A`: `AXA = A`, `XAX = X`, `(AX)* = AX` and
 * `(XA)* = XA`.
 */
function penroseDefect(matrix: Expression, pseudoInverse: Expression): number {
  const a = cells(matrix);
  const x = cells(pseudoInverse);
  expect(x.length).toBe(a[0].length);
  expect(x[0].length).toBe(a.length);
  const ax = product(a, x);
  const xa = product(x, a);
  return Math.max(
    distance(product(ax, a), a),
    distance(product(xa, x), x),
    distance(adjoint(ax), ax),
    distance(adjoint(xa), xa)
  );
}

describe('PseudoInverse of a matrix of exact rationals and of lower rank', () => {
  test.each([
    [
      [
        [1, 2],
        [2, 4],
      ],
      '[[1/25,2/25],[2/25,4/25]]',
    ],
    [
      [
        [1, 2, 3],
        [2, 4, 6],
      ],
      '[[1/70,1/35],[1/35,2/35],[3/70,3/35]]',
    ],
    [
      [
        [1, 2],
        [2, 4],
        [3, 6],
      ],
      '[[1/70,1/35,3/70],[1/35,2/35,3/35]]',
    ],
    [
      [
        [1, 2, 3],
        [4, 5, 6],
        [7, 8, 9],
      ],
      '[[-23/36,-1/6,11/36],[-1/18,0,1/18],[19/36,1/6,-7/36]]',
    ],
    [
      [
        [0, 1],
        [0, 0],
      ],
      '[[0,0],[1,0]]',
    ],
    [
      [
        [['Rational', 1, 2], 1],
        [1, 2],
      ],
      '[[2/25,4/25],[4/25,8/25]]',
    ],
    [
      [
        [0, 0, 0],
        [0, 0, 0],
      ],
      '[[0,0],[0,0],[0,0]]',
    ],
  ])('%j', (m, expected) => {
    const result = ce.box(['PseudoInverse', list(m)]).evaluate();
    expect(result.toString()).toBe(expected);
    // The check computes in doubles.
    expect(penroseDefect(ce.box(list(m)), result)).toBeLessThan(TOLERANCE);
  });
});

describe('PseudoInverse of an inexact matrix of lower rank', () => {
  // In each matrix a row is a combination of the others. Most of them
  // leave a rounding residue in place of a zero pivot.
  const MATRICES: Array<[string, unknown[][]]> = [
    [
      'order 2, row 2 = 2 · row 1',
      [
        [1, 2],
        [2, 4],
      ],
    ],
    [
      'row 3 = row 1 + row 2',
      [
        [3, 2, 1],
        [1, 1, 1],
        [4, 3, 2],
      ],
    ],
    [
      'rank 2 of order 3',
      [
        [1, 2, 3],
        [4, 5, 6],
        [7, 8, 9],
      ],
    ],
    [
      'rank 2 of order 4',
      [
        [1, 2, 3, 4],
        [5, 6, 7, 8],
        [9, 10, 11, 12],
        [13, 14, 15, 16],
      ],
    ],
    [
      'a fraction next to decimals, row 3 = row 1 + row 2',
      [
        [['Rational', 1, 3], 2.5, 1],
        [1, 1, 1],
        [['Rational', 4, 3], 3.5, 2],
      ],
    ],
    [
      'rank 1 of shape 2×3',
      [
        [0.1, 0.2, 0.3],
        [0.2, 0.4, 0.6],
      ],
    ],
  ];

  test.each(MATRICES)('evaluate(): %s', (_, m) => {
    const result = ce.box(['PseudoInverse', list(m)]).evaluate();
    expect(result.operator).toBe('List');
    expect(penroseDefect(ce.box(list(m)).N(), result)).toBeLessThan(TOLERANCE);
  });

  // The rank is that of the exact operand: `N()` does not round `1/3`
  // before the rank is known.
  test.each(MATRICES)('N(): %s', (_, m) => {
    const result = ce.box(['PseudoInverse', list(m)]).N();
    expect(result.operator).toBe('List');
    expect(penroseDefect(ce.box(list(m)).N(), result)).toBeLessThan(TOLERANCE);
  });

  test('evaluate() of a matrix of machine numbers', () => {
    const m = [
      [1.5, 1, 0.5],
      [0.5, 0.5, 0.5],
      [2, 1.5, 1],
    ];
    const result = ce.box(['PseudoInverse', list(m)]).evaluate();
    expect(result.operator).toBe('List');
    expect(penroseDefect(ce.box(list(m)), result)).toBeLessThan(TOLERANCE);
  });

  test('a fraction next to decimals at a precision of 50 digits', () => {
    const engine = new ComputeEngine();
    engine.precision = 50;
    const m = list(MATRICES[4][1]);
    const result = engine.box(['PseudoInverse', m]).evaluate();
    expect(result.operator).toBe('List');
    expect(penroseDefect(engine.box(m).N(), result)).toBeLessThan(TOLERANCE);
  });

  test('tiny entries: the pseudoinverse of 1e-200 · A is 1e200 · A⁺', () => {
    const result = ce
      .box([
        'PseudoInverse',
        list([
          [1e-200, 2e-200],
          [2e-200, 4e-200],
        ]),
      ])
      .evaluate();
    const expected = [
      [0.04, 0.08],
      [0.08, 0.16],
    ];
    cells(result).forEach((row, i) =>
      row.forEach((x, j) =>
        expect(x.re / 1e200).toBeCloseTo(expected[i][j], 14)
      )
    );
  });

  test('the witness under N(): the pseudoinverse is A / 25', () => {
    const result = ce
      .box([
        'PseudoInverse',
        list([
          [1, 2],
          [2, 4.0],
        ]),
      ])
      .N();
    const expected = [
      [0.04, 0.08],
      [0.08, 0.16],
    ];
    cells(result).forEach((row, i) =>
      row.forEach((x, j) => expect(x.re).toBeCloseTo(expected[i][j], 14))
    );
  });
});

// A matrix of full rank close to a matrix of lower rank: the closed forms
// refuse it, and the rank is exact, so it does not take the pseudoinverse of
// the matrix of lower rank next to it.
describe('PseudoInverse of a matrix of full rank close to lower rank', () => {
  test.each([
    [
      [
        [1, 1],
        [1, 1 + 2 ** -44],
      ],
    ],
    [
      [
        [1, 1],
        [1, 1.00000000000001],
      ],
    ],
    [
      [
        [1, 1, 1],
        [1, 1, 1.00000000000001],
        [1, 1.00000000000001, 1],
      ],
    ],
  ])('%j has no value', (m) => {
    const e = ce.box(['PseudoInverse', list(m)]);
    expect(e.evaluate().operator).toBe('PseudoInverse');
    expect(e.N().operator).toBe('PseudoInverse');
  });

  test('an exact matrix of full rank that N() rounds to one of lower rank', () => {
    // `1 + 10^-30` is `1` at the working precision.
    const e = ce.box([
      'PseudoInverse',
      list([
        [1, 1],
        [1, ['Add', 1, ['Power', 10, -30]]],
      ]),
    ]);
    expect(e.N().operator).toBe('PseudoInverse');
    expect(e.evaluate().toString()).toBe(
      '[[1000000000000000000000000000001,-1e+30],[-1e+30,1e+30]]'
    );
  });

  test('N() of an operand with a side effect does not evaluate it again', () => {
    // The exact operand would be a second draw of `Random()`.
    const e = ce.box([
      'PseudoInverse',
      list([
        [['Random'], 0],
        [0, 0],
      ]),
    ]);
    expect(e.N().operator).toBe('PseudoInverse');
  });

  test('evaluate() of machine floats gives machine floats', () => {
    const result = ce
      .box([
        'PseudoInverse',
        list([
          [0.1, 0.3],
          [1, 3],
        ]),
      ])
      .evaluate();
    expect(result.toString()).toBe(
      '[[0.009900990099009901,0.09900990099009901],[0.0297029702970297,0.297029702970297]]'
    );
  });
});

describe('PseudoInverse of a matrix of lower rank with a cell that is not a rational', () => {
  test.each([
    [
      'complex machine numbers, row 3 = row 1 + row 2',
      [
        [['Complex', 3, 1], 2, 1],
        [1, 1, 1],
        [['Complex', 4, 1], 3, 2],
      ],
    ],
    [
      'complex, rank 1',
      [
        [1, ['Complex', 0, 1]],
        [['Complex', 0, 1], -1],
      ],
    ],
    [
      'a symbolic cell',
      [
        [1, 'x'],
        [2, ['Multiply', 2, 'x']],
      ],
    ],
    [
      'exact radicals',
      [
        [['Sqrt', 2], 1],
        [2, ['Sqrt', 2]],
      ],
    ],
  ])('stays unevaluated: %s', (_, m) => {
    const e = ce.box(['PseudoInverse', list(m)]);
    expect(e.evaluate().operator).toBe('PseudoInverse');
    expect(e.N().operator).toBe('PseudoInverse');
  });
});
