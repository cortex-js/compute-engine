/**
 * The matrix kernels of compiled JavaScript (`_SYS.matrix…`), of a matrix of
 * numbers held as an array of rows. The determinant, the power and the
 * adjugate are the interpreter's kernels on machine numbers (`determinant()`
 * and `adjugateMatrix()` of `tensor/tensors.ts`, `MatrixPower` of
 * `library/linear-algebra.ts`), with the same operations in the same order,
 * so their value is the value of `.N()`. The others are the interpreter's
 * kernels themselves (`numerics/linear-algebra.ts`,
 * `numerics/matrix-decompositions.ts`). The compiler settles the shapes
 * (`ir/lower-matrices.ts`): a kernel that takes the order `n` reads a square
 * matrix. A kernel with several results gives their rows one after the
 * other, which the code slices.
 *
 * Where the interpreter has no value (a singular matrix, an exponent past
 * `MAX_MATRIX_POWER_EXPONENT`), the kernels give a matrix of `NaN` of the
 * shape of the result.
 */

import { dft, dft2, type ComplexVector } from '../numerics/fourier.js';
import { matrixExponential } from '../numerics/matrix-exponential.js';
import {
  numberMatrixInverse,
  singularValues,
} from '../numerics/linear-algebra.js';
import {
  choleskyDecomposition,
  hasWideRange,
  luDecomposition,
  matrixNorm,
  qrDecomposition,
  rref,
  squareSingularValueDecomposition,
} from '../numerics/matrix-decompositions.js';
import { MAX_MATRIX_POWER_EXPONENT } from '../numerics/value-scaled-caps.js';

/** A matrix of NaN. */
const nanRows = (rows: number, columns: number): number[][] =>
  Array.from({ length: rows }, () => new Array<number>(columns).fill(NaN));

/** The determinant of the `n × n` matrix whose entries, row by row, are
 *  `a`: the entry for `n = 1`, the products of the rule of Sarrus for
 *  `n <= 3`, and above the fraction-free elimination of Bareiss with
 *  partial pivoting (a NaN candidate is chosen, so that it reaches the
 *  result; a column of zeros gives 0). */
function matrixDeterminant(a: readonly number[], n: number): number {
  if (n === 1) return a[0];
  if (n === 2) return a[0] * a[3] + -(a[1] * a[2]);
  if (n === 3) {
    const [p, q, r, s, t, u, v, w, x] = a;
    return [
      p * t * x,
      q * u * v,
      r * s * w,
      -(r * t * v),
      -(q * s * x),
      -(p * u * w),
    ].reduce((y, z) => y + z, 0);
  }
  const m: number[][] = [];
  for (let i = 0; i < n; i++) m.push(a.slice(i * n, (i + 1) * n));
  let sign = 1;
  let prev = 1;
  for (let k = 0; k < n - 1; k++) {
    let pivotRow = k;
    for (let r = k; r < n; r++) {
      const size = Math.abs(m[r][k]);
      if (Number.isNaN(size)) {
        pivotRow = r;
        break;
      }
      if (size > Math.abs(m[pivotRow][k])) pivotRow = r;
    }
    if (m[pivotRow][k] === 0) return 0;
    if (pivotRow !== k) {
      [m[k], m[pivotRow]] = [m[pivotRow], m[k]];
      sign = -sign;
    }
    const pivot = m[k][k];
    for (let i = k + 1; i < n; i++)
      for (let j = k + 1; j < n; j++)
        m[i][j] = (m[i][j] * pivot - m[i][k] * m[k][j]) / prev;
    prev = pivot;
  }
  const det = m[n - 1][n - 1];
  return sign === -1 ? -det : det;
}

/** The inverse of the square matrix `m`, or a matrix of `NaN` for a
 *  singular matrix, where the interpreter gives the `singular-matrix` error
 *  or leaves `Inverse` unevaluated. The kernel
 *  is the interpreter's (`numberMatrixInverse()`), so the value is the
 *  value of `.N()`. `n` is the order: the code of a matrix of a run-time
 *  size passes the order that its check gives (`rows.order`). */
function matrixInverse(
  m: readonly (readonly number[])[],
  n: number = m.length
): number[][] {
  return numberMatrixInverse(m) ?? nanRows(n, n);
}

/** The product of two square matrices of `n` rows, each entry the sum
 *  from 0 of the products in the order of the inner index. */
function squareProduct(
  a: readonly (readonly number[])[],
  b: readonly (readonly number[])[]
): number[][] {
  const n = a.length;
  return a.map((row) =>
    Array.from({ length: n }, (_, j) => {
      let s = 0;
      for (let k = 0; k < n; k++) s += row[k] * b[k][j];
      return s;
    })
  );
}

/** The power `m^p` of the square matrix `m` by the integer `p`, as the
 *  interpreter's `MatrixPower`: the identity for 0; else the power by
 *  squaring of `|p|`, the first factor `m` itself (so `m^1` is `m`), then
 *  the inverse of that power for a negative `p`. A matrix of `NaN` past
 *  `MAX_MATRIX_POWER_EXPONENT`, where the interpreter keeps the power. `n`
 *  is the order, as for `matrixInverse`. */
function matrixPower(
  m: readonly (readonly number[])[],
  p: number,
  n: number = m.length
): number[][] {
  if (p === 0)
    return Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))
    );
  if (!Number.isInteger(p) || Math.abs(p) > MAX_MATRIX_POWER_EXPONENT)
    return nanRows(n, n);
  let result: readonly (readonly number[])[] | undefined = undefined;
  let base: readonly (readonly number[])[] = m;
  for (let e = Math.abs(p); e > 0; e = Math.floor(e / 2)) {
    if (e % 2 === 1)
      result = result === undefined ? base : squareProduct(result, base);
    if (e > 1) base = squareProduct(base, base);
  }
  return p < 0 ? matrixInverse(result!) : result!.map((row) => row.slice());
}

type Rows = readonly (readonly number[])[];

/** The reduced row echelon form of the matrix `m`, with the entries of at
 *  most `tolerance` in magnitude made 0 at the end: the interpreter's
 *  numeric `RowReduce` (`rref()`, then `ce.chop()` at the engine's
 *  tolerance). */
function matrixRowReduce(m: Rows, tolerance: number): number[][] {
  return rref(m).matrix.map((row) =>
    row.map((x) => (Math.abs(x) <= tolerance ? 0 : x))
  );
}

/** Every entry of `m` is finite. The kernels below give NaN for another
 *  matrix, which the interpreter leaves unevaluated. */
const isFiniteMatrix = (m: Rows) =>
  m.every((row) => row.every((x) => Number.isFinite(x)));

/** `m` with each -0 made 0, as the interpreter boxes a computed entry. */
const boxed = (m: Rows) => m.map((row) => row.map((x) => x + 0));

/** The rank of `m`: the number of pivots of its numeric row echelon form. */
function matrixRank(m: Rows): number {
  return isFiniteMatrix(m) ? rref(m).pivotCols.length : NaN;
}

/** The adjugate of the matrix `m` of the order `n`: the entry `(i, j)` is
 *  `(−1)^(i+j)` times the determinant of `m` without its row `j` and its
 *  column `i`; `[[1]]` for `n = 1`. */
function matrixAdjugate(m: Rows, n: number): number[][] {
  if (n === 1) return [[1]];
  const adjugate = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => {
      const minor = m.flatMap((row, r) =>
        r === j ? [] : row.filter((_, c) => c !== i)
      );
      const d = matrixDeterminant(minor, n - 1);
      return (i + j) % 2 === 0 ? d : -d;
    })
  );
  return boxed(adjugate);
}

/** The factor `L` of the matrix `m`. It throws where the interpreter's
 *  value is an error. */
function matrixCholesky(m: Rows, n: number): number[][] {
  if (!isFiniteMatrix(m)) return nanRows(n, n);
  const l = choleskyDecomposition(m);
  if (typeof l === 'string')
    throw new RangeError(`${l}: \`CholeskyDecomposition\``);
  return boxed(l);
}

/** The rows of `P`, of `L` and of `U`, in that order. */
function matrixLU(m: Rows, n: number): number[][] {
  if (!isFiniteMatrix(m)) return nanRows(3 * n, n);
  const { perm, L, U } = luDecomposition(m);
  const P = perm.map((p) => perm.map((_, j) => (p === j ? 1 : 0)));
  return [...P, ...boxed(L), ...boxed(U)];
}

/** The rows of `Q`, then the rows of `R`. */
function matrixQR(m: Rows): number[][] {
  const [rows, columns] = [m.length, m[0]?.length ?? 0];
  if (!isFiniteMatrix(m))
    return [...nanRows(rows, rows), ...nanRows(rows, columns)];
  const { Q, R } = qrDecomposition(m);
  return [...boxed(Q), ...boxed(R)];
}

/** The rows of `U`, of `S` and of `V`, in that order. */
function matrixSVD(m: Rows): number[][] {
  const [rows, columns] = [m.length, m[0]?.length ?? 0];
  const svd = squareSingularValueDecomposition(m);
  if (svd === undefined)
    return [
      ...nanRows(rows, rows),
      ...nanRows(rows, columns),
      ...nanRows(columns, columns),
    ];
  return [...boxed(svd.U), ...boxed(svd.S), ...boxed(svd.V)];
}

/** One row: the singular values of `m`, in descending order. */
function matrixSingularValues(m: Rows): number[][] {
  const count = Math.min(m.length, m[0]?.length ?? 0);
  if (!isFiniteMatrix(m) || hasWideRange(m)) return nanRows(1, count);
  return [
    singularValues(
      m.map((row) => [...row]),
      m.map((row) => row.map(() => 0))
    ),
  ];
}

/** `m`, of rows of the length `n`, is square, has a row and is equal to its
 *  transpose. */
function matrixIsSymmetric(m: Rows, n: number): boolean {
  return (
    n > 0 &&
    m.length === n &&
    m.every((row, i) => row.every((x, j) => j <= i || x === m[j][i]))
  );
}

/** `m`, of rows of the length `n`, is square, has a row and is 0 off its
 *  diagonal. */
function matrixIsDiagonal(m: Rows, n: number): boolean {
  return (
    n > 0 &&
    m.length === n &&
    m.every((row, i) => row.every((x, j) => i === j || x === 0))
  );
}

type Complex = { re: number; im: number };

/** The lowering selects the cell representation and rank before execution. */
function transformKernels<T>(
  real: (x: T) => number,
  imaginary: (x: T) => number
) {
  const parts = (data: T[]): ComplexVector => ({
    re: Float64Array.from(data, real),
    im: Float64Array.from(data, imaginary),
  });
  const cell = (v: ComplexVector, i: number): Complex => ({
    re: v.re[i] + 0,
    im: v.im[i] + 0,
  });
  function fourier(data: T[], sign: 1 | -1, exponent: number): Complex[] {
    const n = data.length;
    const result = dft(parts(data), sign, n ** exponent);
    return Array.from({ length: n }, (_, i) => cell(result, i));
  }
  function fourier2(data: T[][], sign: 1 | -1, exponent: number): Complex[][] {
    const rows = data.length;
    const cols = data[0].length;
    const result = dft2(
      parts(data.flat()),
      rows,
      cols,
      sign,
      (rows * cols) ** exponent
    );
    return data.map((row, i) => row.map((_, j) => cell(result, i * cols + j)));
  }
  function exp(data: T[][]) {
    const result = matrixExponential(
      data.map((row) => row.map(real)),
      data.map((row) => row.map(imaginary))
    );
    if (!result)
      throw new RangeError('`MatrixExp` has no finite machine result');
    return result;
  }
  return { fourier, fourier2, exp };
}

const realKernels = transformKernels<number>(
  (x) => x,
  () => 0
);
const complexKernels = transformKernels<Complex>(
  (x) => x.re,
  (x) => x.im
);

export const MATRIX_HELPERS = {
  fourier: realKernels.fourier,
  fourier2: realKernels.fourier2,
  complexFourier: complexKernels.fourier,
  complexFourier2: complexKernels.fourier2,
  matrixExp: (m: number[][]) => realKernels.exp(m).re,
  complexMatrixExp: (m: Complex[][]) => {
    const { re, im } = complexKernels.exp(m);
    return re.map((row, i) => row.map((x, j) => ({ re: x, im: im[i][j] })));
  },
  matrixDeterminant,
  matrixInverse,
  matrixPower,
  matrixRowReduce,
  matrixRank,
  matrixNorm,
  matrixAdjugate,
  matrixCholesky,
  matrixLU,
  matrixQR,
  matrixSVD,
  matrixSingularValues,
  matrixIsSymmetric,
  matrixIsDiagonal,
};
