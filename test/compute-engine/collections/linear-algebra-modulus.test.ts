import { MathJsonExpression as Expression } from '../../../src/math-json/types';
import { ComputeEngine, compile } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import { engine as ce } from '../../utils';

// `MatrixRank`, `Kernel` and `RowReduce` with the option `{modulus: p}`:
// Gauss–Jordan elimination over the integers modulo the prime `p`. Each
// expected value was computed independently with the Python package
// `galois` (rank, reduced form) and a check that each kernel vector `v`
// satisfies `A·v ≡ 0 (mod p)`.

const matrix = (rows: ReadonlyArray<ReadonlyArray<Expression>>): Expression => [
  'List',
  ...rows.map((row): Expression => ['List', ...row]),
];

const modulus = (p: Expression): Expression => [
  'Dictionary',
  ['Tuple', "'modulus'", p],
];

function evaluate(
  operator: string,
  a: Expression,
  p: Expression | undefined
): string {
  const ops = p === undefined ? [a] : [a, modulus(p)];
  return ce
    .box([operator, ...ops])
    .evaluate()
    .toString();
}

// The parity-check matrix of the Hamming(7,4) code.
const H = matrix([
  [1, 0, 1, 0, 1, 0, 1],
  [0, 1, 1, 0, 0, 1, 1],
  [0, 0, 0, 1, 1, 1, 1],
]);

describe('Linear algebra over the integers modulo a prime', () => {
  it('gives rank 3 and a kernel of 4 codewords for the Hamming(7,4) parity-check matrix over GF(2)', () => {
    expect(evaluate('MatrixRank', H, 2)).toBe('3');
    expect(evaluate('Kernel', H, 2)).toBe(
      '[[1,1,1,0,0,0,0],[1,0,0,1,1,0,0],[0,1,0,1,0,1,0],[1,1,0,1,0,0,1]]'
    );
    expect(evaluate('RowReduce', H, 2)).toBe(
      '[[1,0,1,0,1,0,1],[0,1,1,0,0,1,1],[0,0,0,1,1,1,1]]'
    );
  });

  it('gives a rank over GF(p) that can be lower than over the rationals', () => {
    const a = matrix([
      [1, 2],
      [3, 4],
    ]);
    expect(evaluate('MatrixRank', a, undefined)).toBe('2');
    expect(evaluate('MatrixRank', a, 2)).toBe('1');
    expect(evaluate('RowReduce', a, 2)).toBe('[[1,0],[0,0]]');
    expect(evaluate('Kernel', a, 2)).toBe('[[0,1]]');
    expect(evaluate('MatrixRank', a, 3)).toBe('2');
    expect(evaluate('Kernel', a, 3)).toBe('[]');

    const ones = matrix([
      [1, 1],
      [1, 1],
    ]);
    expect(evaluate('MatrixRank', ones, 2)).toBe('1');
    expect(evaluate('MatrixRank', ones, undefined)).toBe('1');

    // Rank 3 over the rationals and over GF(3), rank 2 over GF(2).
    const cycle = matrix([
      [1, 1, 0],
      [0, 1, 1],
      [1, 0, 1],
    ]);
    expect(evaluate('MatrixRank', cycle, undefined)).toBe('3');
    expect(evaluate('MatrixRank', cycle, 2)).toBe('2');
    expect(evaluate('Kernel', cycle, 2)).toBe('[[1,1,1]]');
    expect(evaluate('MatrixRank', cycle, 3)).toBe('3');
  });

  it('inverts the pivots modulo 5 and 7', () => {
    const a = matrix([
      [2, 3, 1],
      [4, 1, 3],
    ]);
    expect(evaluate('RowReduce', a, 5)).toBe('[[1,4,0],[0,0,1]]');
    expect(evaluate('Kernel', a, 5)).toBe('[[1,1,0]]');

    // Regular over the rationals and over GF(5), singular over GF(7).
    const b = matrix([
      [3, 5, 2],
      [4, 1, 6],
      [2, 6, 1],
    ]);
    expect(evaluate('MatrixRank', b, undefined)).toBe('3');
    expect(evaluate('MatrixRank', b, 7)).toBe('2');
    expect(evaluate('RowReduce', b, 7)).toBe('[[1,0,0],[0,1,6],[0,0,0]]');
    expect(evaluate('Kernel', b, 7)).toBe('[[0,1,1]]');
    expect(evaluate('MatrixRank', b, 5)).toBe('3');

    // A negative entry is reduced into 0 … p−1.
    expect(
      evaluate(
        'RowReduce',
        matrix([
          [-1, 2],
          [3, -4],
        ]),
        7
      )
    ).toBe('[[1,0],[0,1]]');
  });

  it('reads a rational entry as its numerator times the inverse of its denominator', () => {
    const a = matrix([
      [['Rational', 1, 2], 1],
      [1, 2],
    ]);
    // 1/2 ≡ 2 (mod 3) and 1/2 ≡ 3 (mod 5).
    expect(evaluate('RowReduce', a, 3)).toBe('[[1,2],[0,0]]');
    expect(evaluate('Kernel', a, 3)).toBe('[[1,1]]');
    expect(evaluate('Kernel', a, 5)).toBe('[[3,1]]');
    // Modulo 2 the denominator has no inverse: the call stays unevaluated.
    expect(evaluate('MatrixRank', a, 2)).toBe(
      'MatrixRank([[1/2,1],[1,2]], {"modulus" -> 2})'
    );
  });

  it('reduces a matrix that is not square, of one row, or zero, and a vector as a matrix of one row', () => {
    const rect = matrix([
      [1, 2, 3],
      [4, 5, 6],
      [7, 8, 9],
      [1, 0, 1],
    ]);
    expect(evaluate('MatrixRank', rect, 2)).toBe('2');
    expect(evaluate('RowReduce', rect, 3)).toBe(
      '[[1,0,1],[0,1,1],[0,0,0],[0,0,0]]'
    );
    expect(evaluate('Kernel', rect, 3)).toBe('[[2,2,1]]');
    expect(evaluate('MatrixRank', rect, 7)).toBe('3');

    const row = matrix([[2, 4, 6]]);
    expect(evaluate('RowReduce', row, 3)).toBe('[[1,2,0]]');
    expect(evaluate('Kernel', row, 5)).toBe('[[3,1,0],[2,0,1]]');

    const zero = matrix([
      [0, 0, 0],
      [0, 0, 0],
    ]);
    expect(evaluate('MatrixRank', zero, 2)).toBe('0');
    expect(evaluate('Kernel', zero, 2)).toBe('[[1,0,0],[0,1,0],[0,0,1]]');

    const vector: Expression = ['List', 1, 1, 0, 1];
    expect(evaluate('MatrixRank', vector, 2)).toBe('1');
    expect(evaluate('Kernel', vector, 2)).toBe(
      '[[1,1,0,0],[0,0,1,0],[1,0,0,1]]'
    );

    // A number is a 1×1 matrix: 6 ≡ 0 (mod 3).
    expect(evaluate('MatrixRank', 6, 3)).toBe('0');
    expect(evaluate('Kernel', 6, 3)).toBe('[[1]]');
    expect(evaluate('Kernel', 6, 5)).toBe('[]');
  });

  it('gives the same exact integers under N() as under evaluate()', () => {
    const rational = matrix([
      [['Rational', 1, 2], 1],
      [1, 2],
    ]);
    const integer = matrix([
      [1, 2],
      [3, 4],
    ]);
    // 2^61 − 1, a Mersenne prime: under N() it would be a float.
    const big: Expression = ['Subtract', ['Power', 2, 61], 1];
    const N = (operator: string, a: Expression, p: Expression) =>
      ce
        .box([operator, a, modulus(p)])
        .N()
        .toString();

    expect(N('MatrixRank', rational, 3)).toBe('1');
    expect(N('RowReduce', rational, 3)).toBe('[[1,2],[0,0]]');
    expect(N('Kernel', rational, 3)).toBe('[[1,1]]');

    expect(N('MatrixRank', integer, 2)).toBe('1');
    expect(N('RowReduce', integer, 2)).toBe('[[1,0],[0,0]]');
    expect(N('Kernel', integer, 2)).toBe('[[0,1]]');

    // Modulo p = 2^61 − 1, the kernel vector is (−2, 1) = (p − 2, 1).
    expect(N('MatrixRank', rational, big)).toBe('1');
    expect(N('RowReduce', rational, big)).toBe('[[1,2],[0,0]]');
    expect(N('Kernel', rational, big)).toBe('[[2305843009213693949,1]]');
    for (const operator of ['MatrixRank', 'RowReduce', 'Kernel']) {
      expect(N(operator, integer, big)).toBe(evaluate(operator, integer, big));
    }

    // A matrix written with a float entry stays unevaluated.
    expect(
      N(
        'MatrixRank',
        matrix([
          [1.5, 2],
          [3, 4],
        ]),
        2
      )
    ).toBe('MatrixRank([[1.5,2],[3,4]], {"modulus" -> 2})');
  });

  it('reads the matrix supplied to the call when the options operand assigns it', () => {
    // The options operand runs after the first read of `A`: under N(), the
    // exact operands are not read again, because the options are not pure.
    const expected = { MatrixRank: '0', Kernel: '[[1]]', RowReduce: '[[0]]' };
    for (const [operator, value] of Object.entries(expected)) {
      for (const numeric of [false, true]) {
        const engine = new ComputeEngine();
        engine.declare('A', 'matrix');
        engine.assign('A', engine.box(['List', ['List', 0]]));
        const call = engine.box([
          operator,
          'A',
          ['Block', ['Assign', 'A', ['List', ['List', 1]]], modulus(2)],
        ]);
        const result = numeric ? call.N() : call.evaluate();
        expect(result.toString()).toBe(value);
      }
    }
  });

  it('stays unevaluated under N() for a large prime when an operand has an effect', () => {
    const big: Expression = ['Subtract', ['Power', 2, 61], 1];
    const expected = { MatrixRank: '0', Kernel: '[[1]]', RowReduce: '[[0]]' };
    for (const [operator, value] of Object.entries(expected)) {
      for (const numeric of [false, true]) {
        const engine = new ComputeEngine();
        engine.declare('A', 'matrix');
        engine.assign('A', engine.box(['List', ['List', 0]]));
        const call = engine.box([
          operator,
          'A',
          ['Block', ['Assign', 'A', ['List', ['List', 1]]], modulus(big)],
        ]);
        const result = numeric ? call.N() : call.evaluate();
        if (numeric) {
          // Not an `unexpected-argument` error: the prime is valid.
          expect(result.isValid).toBe(true);
          expect(result.operator).toBe(operator);
        } else expect(result.toString()).toBe(value);
      }
    }
  });

  it('lists a lazy view of a matrix and a `Range` row alike under evaluate() and N()', () => {
    const reversed: Expression = [
      'Reverse',
      matrix([
        [1, 2],
        [3, 4],
      ]),
    ];
    const rangeRow: Expression = ['List', ['Range', 1, 2], ['List', 3, 4]];
    expect(evaluate('RowReduce', reversed, 2)).toBe('[[1,0],[0,0]]');
    expect(evaluate('RowReduce', rangeRow, 2)).toBe('[[1,0],[0,0]]');
    expect(evaluate('MatrixRank', rangeRow, 2)).toBe('1');
    expect(evaluate('Kernel', rangeRow, 2)).toBe('[[0,1]]');
    for (const operator of ['MatrixRank', 'Kernel', 'RowReduce']) {
      for (const a of [reversed, rangeRow]) {
        for (const p of [2, 3]) {
          const call = ce.box([operator, a, modulus(p)]);
          expect(call.N().toString()).toBe(call.evaluate().toString());
        }
      }
    }
  });

  it('stays unevaluated for a float or a symbolic entry', () => {
    const float = matrix([
      [1.5, 2],
      [3, 4],
    ]);
    expect(evaluate('MatrixRank', float, 2)).toBe(
      'MatrixRank([[1.5,2],[3,4]], {"modulus" -> 2})'
    );
    const symbolic = matrix([
      ['x', 1],
      [1, 2],
    ]);
    expect(evaluate('Kernel', symbolic, 2)).toBe(
      'Kernel([[x,1],[1,2]], {"modulus" -> 2})'
    );
    expect(evaluate('RowReduce', symbolic, 2)).toBe(
      'RowReduce([[x,1],[1,2]], {"modulus" -> 2})'
    );
  });

  it('gives an error for a modulus that is not a prime integer and for an unknown option', () => {
    const a = matrix([
      [1, 2],
      [3, 4],
    ]);
    for (const operator of ['MatrixRank', 'Kernel', 'RowReduce']) {
      const error = `Error("unexpected-argument", "${operator}: the \`modulus\` option must be a prime integer")`;
      for (const p of [4, 2.5]) {
        expect(evaluate(operator, a, p)).toBe(error);
        // Under N() a pure call reads its options as written.
        expect(
          ce
            .box([operator, a, modulus(p)])
            .N()
            .toString()
        ).toBe(error);
      }
    }
    expect(
      ce
        .box(['MatrixRank', a, ['Dictionary', ['Tuple', "'mod'", 2]]])
        .evaluate()
        .toString()
    ).toBe('Error("unexpected-argument", "MatrixRank: unknown option `mod`")');
  });

  it('computes over the rationals without the modulus key', () => {
    const a = matrix([
      [1, 2],
      [2, 4],
    ]);
    expect(
      ce
        .box(['Kernel', a, ['Dictionary']])
        .evaluate()
        .toString()
    ).toBe('[[-2,1]]');
  });

  it('keeps the result type of a call', () => {
    for (const operator of ['MatrixRank', 'Kernel', 'RowReduce']) {
      const plain = ce.box([operator, 'A']);
      const withModulus = ce.box([operator, 'A', modulus(2)]);
      expect(withModulus.isValid).toBe(true);
      expect(withModulus.type.toString()).toBe(plain.type.toString());
    }
  });

  it('runs from Epsil', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'let H = [[1, 0, 1, 0, 1, 0, 1], [0, 1, 1, 0, 0, 1, 1], [0, 0, 0, 1, 1, 1, 1]]\n' +
        '(matrixRank(H, {modulus: 2}), length(kernel(H, {modulus: 2})), rowReduce([[2, 3, 1], [4, 1, 3]], {modulus: 5}))'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('(3, 4, [[1,4,0],[0,0,1]])');
  });

  it('declines to compile a call with the option', () => {
    const engine = new ComputeEngine();
    engine.declare('A', 'matrix<integer^2x2>');
    for (const operator of ['MatrixRank', 'RowReduce', 'Kernel']) {
      expect(() =>
        compile(engine.box([operator, 'A', modulus(2)]), {
          fallback: false,
        } as never)
      ).toThrow();
    }
  });
});
