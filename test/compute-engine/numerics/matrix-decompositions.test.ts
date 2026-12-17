import {
  choleskyDecomposition,
  luDecomposition,
  matrixNorm,
  nullSpaceBasis,
  qrDecomposition,
  rref,
  squareSingularValueDecomposition,
} from '../../../src/compute-engine/numerics/matrix-decompositions';

// The machine-number kernels that `library/linear-algebra.ts` and the runtime
// of compiled JavaScript share, at values computed by hand.

const product = (a: readonly (readonly number[])[], b: readonly (readonly number[])[]) =>
  a.map((row) => b[0].map((_, j) => row.reduce((s, x, k) => s + x * b[k][j], 0)));

const expectMatrix = (
  got: readonly (readonly number[])[],
  want: readonly (readonly number[])[]
) => {
  expect(got.map((r) => r.length)).toEqual(want.map((r) => r.length));
  got.forEach((r, i) => r.forEach((x, j) => expect(x).toBeCloseTo(want[i][j], 12)));
};

describe('MATRIX DECOMPOSITIONS', () => {
  test('LU pivots on the largest entry of the column', () => {
    const { L, U } = luDecomposition([[1, 2], [4, 4]]);
    expectMatrix(L, [[1, 0], [0.25, 1]]);
    expectMatrix(U, [[4, 4], [0, 1]]);
  });

  test('QR of a matrix with a 3-4-5 column', () => {
    const A = [[3, 1], [4, 2]];
    const { Q, R } = qrDecomposition(A);
    expectMatrix(product(Q, R), A);
    expectMatrix(product(Q, Q[0].map((_, j) => Q.map((r) => r[j]))), [[1, 0], [0, 1]]);
    expect(Math.abs(R[0][0])).toBeCloseTo(5, 12);
    expect(R[1][0]).toBeCloseTo(0, 12);
  });

  test('Cholesky, and its two failures', () => {
    expect(choleskyDecomposition([[4, 2], [2, 5]])).toEqual([[2, 0], [1, 2]]);
    expect(choleskyDecomposition([[1, 2], [3, 4]])).toBe('expected-symmetric-matrix');
    expect(choleskyDecomposition([[1, 2], [2, 1]])).toBe(
      'expected-positive-definite-matrix'
    );
  });

  test('SVD of a diagonal matrix', () => {
    const svd = squareSingularValueDecomposition([[3, 0], [0, 4]])!;
    expect(svd.sigma[0]).toBeCloseTo(4, 12);
    expect(svd.sigma[1]).toBeCloseTo(3, 12);
  });

  test('row echelon form and null space', () => {
    const { matrix, pivotCols } = rref([[1, 2, 3], [4, 5, 6]]);
    expectMatrix(matrix, [[1, 0, -1], [0, 1, 2]]);
    expect(pivotCols).toEqual([0, 1]);
    const basis = nullSpaceBasis([[1, 2], [2, 4]]);
    expect(basis).toHaveLength(1);
    expect(basis[0][0] + 2 * basis[0][1]).toBeCloseTo(0, 12);
  });

  test('norms', () => {
    const A = [[1, -2], [3, 4]];
    expect(matrixNorm(A, 1)).toBe(6);
    expect(matrixNorm(A, Infinity)).toBe(7);
    expect(matrixNorm(A, 'Frobenius')).toBeCloseTo(Math.sqrt(30), 12);
    expect(matrixNorm([[3, 0], [0, 4]], 2)).toBeCloseTo(4, 12);
  });
});
