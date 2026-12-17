/**
 * The least-squares polynomial of a list of points, on machine numbers: the
 * kernel of `LinearRegression` and `PolynomialFit` in compiled JavaScript.
 * The interpreter solves the normal equations at the working precision
 * (`library/statistics.ts`); on doubles they lose half the digits, so this
 * kernel factors the matrix of the powers instead.
 */

/** The largest degree of `PolynomialFit`. */
export const MAX_FIT_DEGREE = 12;

/** The coefficients `[b0, …, b_degree]` of the least-squares solution of
 *  `Σ b_j t_i^j = y_i`, by Householder reflections. `ts` has more than
 *  `degree` distinct values. */
function leastSquares(
  ts: readonly number[],
  ys: readonly number[],
  degree: number
): number[] {
  const rows = ts.length;
  const columns = degree + 1;
  // Column by column, the last one being the right-hand side.
  const a: number[][] = [];
  for (let j = 0; j < columns; j++) a.push(ts.map((t) => t ** j));
  a.push([...ys]);

  for (let j = 0; j < columns; j++) {
    const v = a[j];
    let norm = 0;
    for (let i = j; i < rows; i++) norm = Math.hypot(norm, v[i]);
    const diagonal = v[j] > 0 ? -norm : norm;
    // The reflection `I − w wᵀ / h`, with `w` stored in the column.
    v[j] -= diagonal;
    const h = -diagonal * v[j];
    if (h !== 0)
      for (let k = j + 1; k <= columns; k++) {
        let s = 0;
        for (let i = j; i < rows; i++) s += v[i] * a[k][i];
        s /= h;
        for (let i = j; i < rows; i++) a[k][i] -= s * v[i];
      }
    v[j] = diagonal;
  }

  const b: number[] = new Array(columns).fill(0);
  for (let j = columns - 1; j >= 0; j--) {
    let s = a[columns][j];
    for (let k = j + 1; k < columns; k++) s -= a[k][j] * b[k];
    b[j] = s / a[j][j];
  }
  return b;
}

/**
 * The coefficients `[c0, …, c_degree]` of the polynomial of the degree
 * `degree`, an integer from 0, that fits the points best. `undefined` when
 * fewer than `degree + 1` points have distinct `x`: no polynomial is
 * determined. Every coefficient is `NaN` when a coordinate is not finite.
 */
export function polynomialFit(
  xs: readonly number[],
  ys: readonly number[],
  degree: number
): number[] | undefined {
  const finite = (x: number) => Number.isFinite(x);
  if (!xs.every(finite) || !ys.every(finite))
    return new Array(degree + 1).fill(NaN);
  if (new Set(xs).size <= degree) return undefined;

  // The fit is in `t = (x − center) / scale`, from −1 to 1: the powers of an
  // abscissa such as a year are nearly proportional to each other.
  let min = Infinity;
  let max = -Infinity;
  for (const x of xs) {
    min = Math.min(min, x);
    max = Math.max(max, x);
  }
  const center = min / 2 + max / 2;
  const scale = max / 2 - min / 2 || 1;
  const ts = xs.map((x) => (x - center) / scale);
  const b = leastSquares(ts, ys, degree);
  // The fit of what is left corrects the rounding of the first one.
  const value = (t: number) => b.reduceRight((s, c) => s * t + c, 0);
  const rest = ts.map((t, i) => ys[i] - value(t));
  leastSquares(ts, rest, degree).forEach((c, j) => (b[j] += c));

  // Back to the powers of `x`, by Horner's rule on polynomials.
  let c = [b[degree]];
  for (let j = degree - 1; j >= 0; j--) {
    const next: number[] = new Array(c.length + 1).fill(0);
    c.forEach((x, i) => {
      next[i + 1] += x / scale;
      next[i] -= (x / scale) * center;
    });
    next[0] += b[j];
    c = next;
  }
  return c;
}
