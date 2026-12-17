/**
 * Factorizations and reductions of a matrix of machine numbers: the row
 * echelon form, the LU, QR and Cholesky decompositions, the singular value
 * decomposition with square factors, and the matrix norms.
 *
 * These kernels know nothing of expressions: a matrix is an array of rows of
 * one length, and no operand is written. The interpreter's numeric routes
 * (`library/linear-algebra.ts`, which reads and boxes the numbers) and the
 * runtime of compiled JavaScript (`compilation/matrix-runtime.ts`) share them,
 * so that both give the same value. `matrixNorm()` is for compiled code only:
 * `Norm` of the interpreter also keeps exact entries and more digits. The
 * inverse, the spectral norm and the singular value kernel are in
 * `linear-algebra.ts`.
 */

import {
  completeOrthonormalColumns,
  scaledPNorm,
  singularValueDecomposition,
  spectralNorm,
} from './linear-algebra.js';

/** A matrix of machine numbers that the kernel does not write. */
type Matrix = readonly (readonly number[])[];

/**
 * The reduced row echelon form of `matrix`, by the elimination of Gauss and
 * Jordan with partial pivoting, and the columns of its pivots. A pivot, a
 * factor or a result of at most `tolerance` in magnitude is read as 0.
 */
export function rref(
  matrix: Matrix,
  tolerance = 1e-10
): {
  matrix: number[][];
  pivotCols: number[];
} {
  const rowCount = matrix.length;
  const colCount = matrix[0]?.length ?? 0;
  const out = matrix.map((row) => [...row]);
  const pivotCols: number[] = [];

  let pivotRow = 0;
  for (let col = 0; col < colCount && pivotRow < rowCount; col++) {
    let maxRow = pivotRow;
    let maxVal = Math.abs(out[pivotRow][col] ?? 0);
    for (let row = pivotRow + 1; row < rowCount; row++) {
      const v = Math.abs(out[row][col] ?? 0);
      if (v > maxVal) {
        maxVal = v;
        maxRow = row;
      }
    }
    if (maxVal <= tolerance) continue;

    if (maxRow !== pivotRow)
      [out[pivotRow], out[maxRow]] = [out[maxRow], out[pivotRow]];

    const pivot = out[pivotRow][col];
    for (let j = col; j < colCount; j++) out[pivotRow][j] /= pivot;

    for (let row = 0; row < rowCount; row++) {
      if (row === pivotRow) continue;
      const factor = out[row][col];
      if (Math.abs(factor) <= tolerance) {
        out[row][col] = 0;
        continue;
      }
      for (let j = col; j < colCount; j++) {
        out[row][j] -= factor * out[pivotRow][j];
      }
    }

    pivotCols.push(col);
    pivotRow++;
  }

  // Chop tiny values introduced by floating point noise.
  for (let i = 0; i < rowCount; i++) {
    for (let j = 0; j < colCount; j++) {
      if (Math.abs(out[i][j]) <= tolerance) out[i][j] = 0;
    }
  }

  return { matrix: out, pivotCols };
}

/**
 * A basis of the null space of `A`, as row vectors: for each column with no
 * pivot, the solution whose free variable of that column is 1 and whose
 * other free variables are 0.
 */
export function nullSpaceBasis(A: Matrix): number[][] {
  const colCount = A[0]?.length ?? 0;
  if (colCount === 0) return [];

  const { matrix, pivotCols } = rref(A);
  const pivotSet = new Set(pivotCols);
  const freeCols: number[] = [];
  for (let col = 0; col < colCount; col++) {
    if (!pivotSet.has(col)) freeCols.push(col);
  }
  if (freeCols.length === 0) return [];

  const basis: number[][] = [];
  for (const freeCol of freeCols) {
    const vector = Array(colCount).fill(0);
    vector[freeCol] = 1;
    for (let row = 0; row < pivotCols.length; row++) {
      const pivotCol = pivotCols[row];
      vector[pivotCol] = -matrix[row][freeCol];
    }
    basis.push(vector);
  }
  return basis;
}

/**
 * The LU decomposition of the square matrix `A` with partial pivoting:
 * `P·A = L·U`, where row `i` of the permutation matrix `P` has its 1 in the
 * column `perm[i]`, `L` is lower triangular with ones on its diagonal and
 * `U` is upper triangular. A column whose candidates for a pivot are all
 * below `1e-10` in magnitude is not eliminated, so a singular matrix has a
 * decomposition too.
 */
export function luDecomposition(A: Matrix): {
  perm: number[];
  L: number[][];
  U: number[][];
} {
  const n = A.length;
  // Initialize L as identity, U as copy of A, P as identity permutation
  const L: number[][] = Array(n)
    .fill(null)
    .map((_, i) =>
      Array(n)
        .fill(0)
        .map((_, j) => (i === j ? 1 : 0))
    );
  const U: number[][] = A.map((row) => [...row]);
  const perm: number[] = Array(n)
    .fill(0)
    .map((_, i) => i);

  const eps = 1e-10;

  // Gaussian elimination with partial pivoting
  for (let k = 0; k < n - 1; k++) {
    // Find pivot
    let maxVal = Math.abs(U[k][k]);
    let maxRow = k;
    for (let i = k + 1; i < n; i++) {
      if (Math.abs(U[i][k]) > maxVal) {
        maxVal = Math.abs(U[i][k]);
        maxRow = i;
      }
    }

    if (maxVal < eps) continue; // Skip if column is zero

    // Swap rows in U and L (for L, only the part that's been filled)
    if (maxRow !== k) {
      [U[k], U[maxRow]] = [U[maxRow], U[k]];
      [perm[k], perm[maxRow]] = [perm[maxRow], perm[k]];
      // Swap the L entries for columns 0 to k-1
      for (let j = 0; j < k; j++) {
        [L[k][j], L[maxRow][j]] = [L[maxRow][j], L[k][j]];
      }
    }

    // Elimination
    for (let i = k + 1; i < n; i++) {
      const factor = U[i][k] / U[k][k];
      L[i][k] = factor;
      for (let j = k; j < n; j++) {
        U[i][j] -= factor * U[k][j];
      }
    }
  }

  return { perm, L, U };
}

/**
 * The QR decomposition of the `m × n` matrix `A`: `A = Q·R`, where `Q` is an
 * orthogonal `m × m` matrix and `R` is an upper triangular `m × n` matrix
 * whose diagonal is not negative.
 */
export function qrDecomposition(A: Matrix): {
  Q: number[][];
  R: number[][];
} {
  const m = A.length;
  const n = A[0]?.length ?? 0;
  // Use Householder reflections for better numerical stability
  const Q: number[][] = Array(m)
    .fill(null)
    .map((_, i) =>
      Array(m)
        .fill(0)
        .map((_, j) => (i === j ? 1 : 0))
    );
  const R: number[][] = A.map((row) => [...row]);

  const minMN = Math.min(m, n);

  for (let k = 0; k < minMN; k++) {
    // Compute the Householder vector for column k
    let norm = 0;
    for (let i = k; i < m; i++) {
      norm += R[i][k] * R[i][k];
    }
    norm = Math.sqrt(norm);

    if (norm < 1e-10) continue;

    const sign = R[k][k] >= 0 ? 1 : -1;
    const u0 = R[k][k] + sign * norm;

    // Compute v = [u0, R[k+1][k], ..., R[m-1][k]] / u0
    const v: number[] = Array(m).fill(0);
    v[k] = 1;
    for (let i = k + 1; i < m; i++) {
      v[i] = R[i][k] / u0;
    }

    // beta = 2 / (v'v)
    let vTv = 1;
    for (let i = k + 1; i < m; i++) {
      vTv += v[i] * v[i];
    }
    const beta = 2 / vTv;

    // Apply H = I - beta * v * v' to R
    for (let j = k; j < n; j++) {
      let vTr = 0;
      for (let i = k; i < m; i++) {
        vTr += v[i] * R[i][j];
      }
      for (let i = k; i < m; i++) {
        R[i][j] -= beta * v[i] * vTr;
      }
    }

    // Apply H to Q (Q = Q * H)
    for (let i = 0; i < m; i++) {
      let qTv = 0;
      for (let j = k; j < m; j++) {
        qTv += Q[i][j] * v[j];
      }
      for (let j = k; j < m; j++) {
        Q[i][j] -= beta * qTv * v[j];
      }
    }
  }

  // Clean up small values in R below diagonal
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < Math.min(i, n); j++) {
      if (Math.abs(R[i][j]) < 1e-10) R[i][j] = 0;
    }
  }

  // The Householder reflections can give a negative diagonal entry in R.
  // The convention is a non-negative diagonal, the same as the exact route
  // (`exactQR()`): when `R[j][j] < 0`, negate row j of R and column j of Q.
  // The product QR does not change. A zero diagonal entry (a column that
  // depends on the columns before it) is kept.
  for (let j = 0; j < minMN; j++) {
    if (R[j][j] >= 0) continue;
    for (let c = 0; c < n; c++) R[j][c] = -R[j][c];
    for (let i = 0; i < m; i++) Q[i][j] = -Q[i][j];
  }

  return { Q, R };
}

/**
 * The lower triangular `L` with `A = L·Lᵀ` of the square matrix `A`, or the
 * code of the error of the operator `CholeskyDecomposition` where `A` is not
 * symmetric or not positive definite.
 */
export function choleskyDecomposition(
  A: Matrix
):
  | number[][]
  | 'expected-symmetric-matrix'
  | 'expected-positive-definite-matrix' {
  const n = A.length;
  // The algorithm reads only the lower triangle, so a matrix that is not
  // symmetric would give an L with L·Lᵀ ≠ A. A difference within the
  // rounding error of the two entries is accepted.
  for (let i = 0; i < n; i++)
    for (let j = 0; j < i; j++) {
      const scale = Math.max(1, Math.abs(A[i][j]), Math.abs(A[j][i]));
      if (Math.abs(A[i][j] - A[j][i]) > 1e-10 * scale)
        return 'expected-symmetric-matrix';
    }

  // Initialize L as zero matrix
  const L: number[][] = Array(n)
    .fill(null)
    .map(() => Array(n).fill(0));

  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = 0;

      if (j === i) {
        // Diagonal element
        for (let k = 0; k < j; k++) {
          sum += L[j][k] * L[j][k];
        }
        const val = A[j][j] - sum;
        if (val < 0) {
          // Matrix is not positive definite
          return 'expected-positive-definite-matrix';
        }
        L[j][j] = Math.sqrt(val);
      } else {
        // Off-diagonal element
        for (let k = 0; k < j; k++) {
          sum += L[i][k] * L[j][k];
        }
        if (Math.abs(L[j][j]) < 1e-10) {
          return 'expected-positive-definite-matrix';
        }
        L[i][j] = (A[i][j] - sum) / L[j][j];
      }
    }
  }

  return L;
}

/**
 * The largest decimal exponent of the ratio of the largest to the smallest
 * nonzero entry magnitude of a matrix whose singular values are computed in
 * machine precision. The kernel (`singularValueDecomposition()`) scales the
 * matrix so that its largest entry is about 1, and does not form the Gram
 * matrix, so an entry of `10^-290` stays a normal float64 number (the
 * smallest one is about `2.2e-308`), with a margin for the products of the
 * rotations. A smaller entry becomes subnormal or 0 in the scaled matrix,
 * and the singular values that depend on it lose their precision or come
 * back as 0: the singular values of `[[1e200, 0], [0, 1e-200]]` were
 * `[1e200, 0]`. `SingularValues` and `SVD` decline a matrix with a wider
 * range, and the application stays unevaluated.
 */
export const MAX_SINGULAR_VALUE_RANGE_EXPONENT = 290;

/** The magnitudes of the nonzero entries of `A` span more than
 *  `10^MAX_SINGULAR_VALUE_RANGE_EXPONENT`: its small singular values would
 *  be lost (see that constant). */
export function hasWideRange(A: Matrix): boolean {
  let largest = 0;
  let smallest = Infinity;
  for (const row of A)
    for (const x of row) {
      largest = Math.max(largest, Math.abs(x));
      if (x !== 0) smallest = Math.min(smallest, Math.abs(x));
    }
  return (
    largest > 0 &&
    Math.log10(largest) - Math.log10(smallest) >
      MAX_SINGULAR_VALUE_RANGE_EXPONENT
  );
}

/**
 * The singular value decomposition `A = U·S·Vᵀ` of the `m × n` matrix `A`
 * with square factors: `U` is an orthogonal `m × m` matrix, `S` is `m × n`
 * with the `min(m, n)` singular values `sigma` on its diagonal, in descending
 * order, and `V` is an orthogonal `n × n` matrix. `undefined` for an empty
 * matrix, for one with an entry that is not finite, and for one whose
 * entries have too wide a range (`hasWideRange()`).
 */
export function squareSingularValueDecomposition(A: Matrix):
  | {
      U: number[][];
      S: number[][];
      V: number[][];
      sigma: number[];
    }
  | undefined {
  if (hasWideRange(A)) return undefined;
  const m = A.length;
  const n = A[0]?.length ?? 0;
  const svd = singularValueDecomposition(
    A.map((row) => [...row]),
    A.map((row) => row.map(() => 0))
  );
  if (!svd) return undefined;

  // The kernel gives `min(m, n)` orthonormal columns for U and for V.
  // Complete the one with fewer columns than rows to a square orthogonal
  // matrix. The input is real, so the imaginary parts are 0.
  const square = (re: number[][], im: number[][], size: number) => {
    const qRe = re.map((row) => [
      ...row,
      ...new Array(size - row.length).fill(0),
    ]);
    const qIm = im.map((row) => [
      ...row,
      ...new Array(size - row.length).fill(0),
    ]);
    completeOrthonormalColumns(qRe, qIm);
    return qRe;
  };
  const U = square(svd.uRe, svd.uIm, m);
  const V = square(svd.vRe, svd.vIm, n);

  // Build Σ matrix (m x n diagonal matrix)
  const S: number[][] = Array(m)
    .fill(null)
    .map(() => Array(n).fill(0));
  for (let i = 0; i < Math.min(m, n); i++) {
    S[i][i] = svd.sigma[i];
  }

  return { U, S, V, sigma: svd.sigma };
}

/**
 * The norm of the matrix `A` of the order `order`, one of: the largest sum
 * of the magnitudes of a column (`1`), the largest singular value (`2`), the
 * largest sum of the magnitudes of a row (`Infinity`), and the square root
 * of the sum of the squares of the entries (`'Frobenius'`). An infinite entry
 * gives `+∞`, also beside a NaN entry, which gives NaN otherwise.
 */
export function matrixNorm(A: Matrix, order: number | 'Frobenius'): number {
  const entries = A.flat();
  if (entries.some((x) => x === Infinity || x === -Infinity)) return Infinity;
  if (entries.some(Number.isNaN)) return NaN;
  const n = A[0]?.length ?? 0;
  // The spectral norm of a matrix of one row or one column is the 2-norm of
  // its entries.
  if (order === 2 && A.length > 1 && n > 1)
    return spectralNorm(
      A.map((row) => [...row]),
      A.map((row) => row.map(() => 0))
    );
  if (order === 2 || order === 'Frobenius')
    return (
      scaledPNorm(entries, 2) ??
      Math.sqrt(entries.reduce((sum, x) => sum + x * x, 0))
    );
  const sums =
    order === 1
      ? Array.from({ length: n }, (_, j) =>
          A.reduce((sum, row) => sum + Math.abs(row[j]), 0)
        )
      : A.map((row) => row.reduce((sum, x) => sum + Math.abs(x), 0));
  return sums.reduce((largest, x) => Math.max(largest, x), 0);
}
