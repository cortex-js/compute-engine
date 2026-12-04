/** A square matrix of complex machine numbers: the real parts and the
 *  imaginary parts of its entries, both row-major arrays of the same shape. */
type ComplexMatrix = { re: number[][]; im: number[][] };

/**
 * The degrees `m` of the diagonal Padé approximants that the scaling and
 * squaring method uses, each with the largest 1-norm `θ_m` of a matrix for
 * which the approximant of degree `m` has a backward error of at most the
 * unit roundoff of a double (Higham 2005, Table 2.3).
 */
const PADE_DEGREES: ReadonlyArray<[number, number]> = [
  [3, 1.495585217958292e-2],
  [5, 2.53939833006323e-1],
  [7, 9.504178996162932e-1],
  [9, 2.097847961257068],
  [13, 5.371920351148152],
];

/**
 * The matrix exponential `e^A` of a square matrix of complex machine
 * numbers, in machine precision, or `undefined` when an entry of `A` or of
 * the result is not finite.
 *
 * The method is scaling and squaring with a diagonal Padé approximant
 * (N. J. Higham, "The scaling and squaring method for the matrix
 * exponential revisited", SIAM J. Matrix Anal. Appl. 26 (2005), Algorithm
 * 2.3): when the 1-norm of `A` is at most `θ_m` for a degree `m` below 13,
 * `e^A` is the approximant `r_m(A)`; otherwise `A` is divided by `2^s` so
 * that its norm is at most `θ_13`, and `e^A` is `r_13(A / 2^s)` squared `s`
 * times. The approximant is `(V − U)⁻¹ (V + U)`, where `U` is the odd part
 * and `V` the even part of its numerator polynomial.
 *
 * A Taylor series truncated at a fixed order is not used: for a matrix
 * with a large norm or far from normal, its terms cancel, and the sum loses
 * all its digits (`[[-49, 24], [-64, 31]]`, the example of Moler and Van
 * Loan, "Nineteen dubious ways to compute the exponential of a matrix").
 *
 * The result has an absolute error of a few units of roundoff relative to
 * the norm of `e^A`: an entry much smaller than that norm can have a
 * large relative error.
 */
export function matrixExponential(
  re: readonly (readonly number[])[],
  im: readonly (readonly number[])[]
): ComplexMatrix | undefined {
  const n = re.length;
  if (
    re.some((row) => row.some((x) => !Number.isFinite(x))) ||
    im.some((row) => row.some((x) => !Number.isFinite(x)))
  )
    return undefined;

  // The 1-norm: the largest sum of the moduli of the entries of a column.
  let norm = 0;
  for (let j = 0; j < n; j++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Math.hypot(re[i][j], im[i][j]);
    norm = Math.max(norm, sum);
  }
  if (!Number.isFinite(norm)) return undefined;

  let m = 13;
  let s = 0;
  const small = PADE_DEGREES.find(([, theta]) => norm <= theta);
  if (small !== undefined) m = small[0];
  else s = Math.max(0, Math.ceil(Math.log2(norm / PADE_DEGREES[4][1])));

  // Dividing by a power of two is exact (for a normal result).
  const scale = 2 ** -s;
  const A: ComplexMatrix = {
    re: re.map((row) => row.map((x) => x * scale)),
    im: im.map((row) => row.map((x) => x * scale)),
  };

  // The coefficients of the numerator `p_m(x) = Σ c_j x^j` of the
  // approximant, with `c_0 = 1`:
  // `c_j = (2m − j)! m! / ((2m)! j! (m − j)!)`. The denominator is
  // `p_m(−x)`.
  const c: number[] = [1];
  for (let j = 0; j < m; j++)
    c.push((c[j] * (m - j)) / ((2 * m - j) * (j + 1)));

  // The even powers A^0, A^2, ..., A^(m−1).
  const A2 = multiply(A, A);
  const even: ComplexMatrix[] = [identity(n), A2];
  while (2 * even.length < m) even.push(multiply(even[even.length - 1], A2));

  // U = A · Σ c_(2k+1) A^(2k), V = Σ c_(2k) A^(2k).
  let odd = zero(n);
  let V = zero(n);
  for (let k = 0; k < even.length; k++) {
    odd = addScaled(odd, even[k], c[2 * k + 1]);
    V = addScaled(V, even[k], c[2 * k]);
  }
  const U = multiply(A, odd);

  let R = solve(addScaled(V, U, -1), addScaled(V, U, 1));
  if (R === undefined) return undefined;
  for (let k = 0; k < s; k++) R = multiply(R, R);

  if (
    R.re.some((row) => row.some((x) => !Number.isFinite(x))) ||
    R.im.some((row) => row.some((x) => !Number.isFinite(x)))
  )
    return undefined;
  return R;
}

function zero(n: number): ComplexMatrix {
  return {
    re: Array.from({ length: n }, () => new Array<number>(n).fill(0)),
    im: Array.from({ length: n }, () => new Array<number>(n).fill(0)),
  };
}

function identity(n: number): ComplexMatrix {
  const result = zero(n);
  for (let i = 0; i < n; i++) result.re[i][i] = 1;
  return result;
}

/** `x + k·y`. */
function addScaled(
  x: ComplexMatrix,
  y: ComplexMatrix,
  k: number
): ComplexMatrix {
  return {
    re: x.re.map((row, i) => row.map((v, j) => v + k * y.re[i][j])),
    im: x.im.map((row, i) => row.map((v, j) => v + k * y.im[i][j])),
  };
}

function multiply(x: ComplexMatrix, y: ComplexMatrix): ComplexMatrix {
  const n = x.re.length;
  const result = zero(n);
  for (let i = 0; i < n; i++)
    for (let k = 0; k < n; k++) {
      const ar = x.re[i][k];
      const ai = x.im[i][k];
      if (ar === 0 && ai === 0) continue;
      const rowRe = result.re[i];
      const rowIm = result.im[i];
      const yRe = y.re[k];
      const yIm = y.im[k];
      for (let j = 0; j < n; j++) {
        rowRe[j] += ar * yRe[j] - ai * yIm[j];
        rowIm[j] += ar * yIm[j] + ai * yRe[j];
      }
    }
  return result;
}

/**
 * The solution `X` of `D X = B`, by Gaussian elimination with partial
 * pivoting on the modulus, or `undefined` when a pivot is 0.
 *
 * `D` is the denominator `p_m(−A)` of the approximant. For a matrix `A`
 * whose norm is at most `θ_m`, `D` is close to a multiple of the identity
 * (its condition number is small, Higham 2005, §2), so no test of a
 * rounding residue is needed here.
 */
function solve(D: ComplexMatrix, B: ComplexMatrix): ComplexMatrix | undefined {
  const n = D.re.length;
  const dRe = D.re.map((row) => [...row]);
  const dIm = D.im.map((row) => [...row]);
  const xRe = B.re.map((row) => [...row]);
  const xIm = B.im.map((row) => [...row]);
  for (let k = 0; k < n; k++) {
    let p = k;
    let size = Math.hypot(dRe[k][k], dIm[k][k]);
    for (let r = k + 1; r < n; r++) {
      const t = Math.hypot(dRe[r][k], dIm[r][k]);
      if (t > size) {
        p = r;
        size = t;
      }
    }
    if (size === 0) return undefined;
    if (p !== k) {
      [dRe[k], dRe[p]] = [dRe[p], dRe[k]];
      [dIm[k], dIm[p]] = [dIm[p], dIm[k]];
      [xRe[k], xRe[p]] = [xRe[p], xRe[k]];
      [xIm[k], xIm[p]] = [xIm[p], xIm[k]];
    }
    // 1 / pivot
    const pr = dRe[k][k];
    const pi = dIm[k][k];
    const d = pr * pr + pi * pi;
    const ir = pr / d;
    const ii = -pi / d;
    for (let r = k + 1; r < n; r++) {
      // factor = D[r][k] / pivot
      const fr = dRe[r][k] * ir - dIm[r][k] * ii;
      const fi = dRe[r][k] * ii + dIm[r][k] * ir;
      if (fr === 0 && fi === 0) continue;
      for (let j = k; j < n; j++) {
        dRe[r][j] -= fr * dRe[k][j] - fi * dIm[k][j];
        dIm[r][j] -= fr * dIm[k][j] + fi * dRe[k][j];
      }
      for (let j = 0; j < n; j++) {
        xRe[r][j] -= fr * xRe[k][j] - fi * xIm[k][j];
        xIm[r][j] -= fr * xIm[k][j] + fi * xRe[k][j];
      }
    }
  }
  // Back substitution.
  for (let k = n - 1; k >= 0; k--) {
    for (let r = k + 1; r < n; r++) {
      const ar = dRe[k][r];
      const ai = dIm[k][r];
      if (ar === 0 && ai === 0) continue;
      for (let j = 0; j < n; j++) {
        xRe[k][j] -= ar * xRe[r][j] - ai * xIm[r][j];
        xIm[k][j] -= ar * xIm[r][j] + ai * xRe[r][j];
      }
    }
    const pr = dRe[k][k];
    const pi = dIm[k][k];
    const d = pr * pr + pi * pi;
    for (let j = 0; j < n; j++) {
      const xr = xRe[k][j];
      const xi = xIm[k][j];
      xRe[k][j] = (xr * pr + xi * pi) / d;
      xIm[k][j] = (xi * pr - xr * pi) / d;
    }
  }
  return { re: xRe, im: xIm };
}
