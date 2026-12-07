/**
 * The matrix kernels of compiled JavaScript (`_SYS.matrix…`): the
 * determinant, the inverse, the integer power and the reduced row echelon
 * form of a matrix of numbers, held as an array of rows. The determinant,
 * the power and the row echelon form are the interpreter's kernels on
 * machine numbers (`determinant()` of `tensor/tensors.ts`, `rref()` and
 * `MatrixPower` of `library/linear-algebra.ts`), with the same operations in
 * the same order, so their value is the value of `.N()`. The inverse is
 * the interpreter's kernel itself (`numberMatrixInverse()` of
 * `numerics/linear-algebra.ts`). The compiler settles the
 * shapes (`ir/lower-matrices.ts`): every matrix here is square, except the
 * operand of `matrixRowReduce`, which is rectangular.
 *
 * Where the interpreter has no value (a singular matrix, an exponent past
 * `MAX_MATRIX_POWER_EXPONENT`), the kernels give a matrix of `NaN` of the
 * shape of the result.
 */

import { dft, dft2, type ComplexVector } from '../numerics/fourier.js';
import { matrixExponential } from '../numerics/matrix-exponential.js';
import { numberMatrixInverse } from '../numerics/linear-algebra.js';
import { MAX_MATRIX_POWER_EXPONENT } from '../numerics/value-scaled-caps.js';

/** The `n × n` matrix of `NaN`. */
function nanMatrix(n: number): number[][] {
  return Array.from({ length: n }, () => new Array<number>(n).fill(NaN));
}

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

/** The inverse of the square matrix `m`, or a matrix of `NaN` where the
 *  interpreter leaves `Inverse` unevaluated: a singular matrix. The kernel
 *  is the interpreter's (`numberMatrixInverse()`), so the value is the
 *  value of `.N()`. `n` is the order: the code of a matrix of a run-time
 *  size passes the order that its check gives (`rows.order`). */
function matrixInverse(
  m: readonly (readonly number[])[],
  n: number = m.length
): number[][] {
  return numberMatrixInverse(m) ?? nanMatrix(n);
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
    return nanMatrix(n);
  let result: readonly (readonly number[])[] | undefined = undefined;
  let base: readonly (readonly number[])[] = m;
  for (let e = Math.abs(p); e > 0; e = Math.floor(e / 2)) {
    if (e % 2 === 1)
      result = result === undefined ? base : squareProduct(result, base);
    if (e > 1) base = squareProduct(base, base);
  }
  return p < 0 ? matrixInverse(result!) : result!.map((row) => row.slice());
}

/** The reduced row echelon form of the matrix `m` by the elimination of
 *  Gauss and Jordan with partial pivoting, a pivot or a factor of at most
 *  `1e-10` in magnitude read as 0, and the entries of at most `tolerance`
 *  in magnitude made 0 at the end: the interpreter's numeric `RowReduce`
 *  (`rref()`, then `ce.chop()` at the engine's tolerance). */
function matrixRowReduce(
  m: readonly (readonly number[])[],
  tolerance: number
): number[][] {
  const small = 1e-10;
  const rowCount = m.length;
  const colCount = m[0]?.length ?? 0;
  const out = m.map((row) => [...row]);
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
    if (maxVal <= small) continue;
    if (maxRow !== pivotRow)
      [out[pivotRow], out[maxRow]] = [out[maxRow], out[pivotRow]];
    const pivot = out[pivotRow][col];
    for (let j = col; j < colCount; j++) out[pivotRow][j] /= pivot;
    for (let row = 0; row < rowCount; row++) {
      if (row === pivotRow) continue;
      const factor = out[row][col];
      if (Math.abs(factor) <= small) {
        out[row][col] = 0;
        continue;
      }
      for (let j = col; j < colCount; j++)
        out[row][j] -= factor * out[pivotRow][j];
    }
    pivotRow++;
  }
  for (const row of out)
    for (let j = 0; j < colCount; j++) {
      if (Math.abs(row[j]) <= small) row[j] = 0;
      if (Math.abs(row[j]) <= tolerance) row[j] = 0;
    }
  return out;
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
};
