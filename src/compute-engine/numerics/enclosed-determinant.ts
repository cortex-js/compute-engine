import { BigDecimal } from '../../big-decimal/index.js';
import {
  type Ball,
  add,
  certify,
  div,
  exact,
  magnitude,
  mul,
  neg,
  sub,
} from './ball.js';

/**
 * The determinant of a square matrix of complex numbers that are known by
 * enclosures, from an elimination in ball arithmetic (`ball.ts`).
 *
 * `radicalDeterminant()` has a similar elimination, for cells that it can
 * compute to any precision and a determinant that is known not to be 0. Here
 * a pivot is searched in all the remaining cells, so that the elimination of
 * a singular matrix ends with a block of cells that can all be 0, and tells
 * how small that block is.
 */

/** A complex number whose real and imaginary parts are in two balls. */
export interface ComplexBall {
  re: Ball;
  im: Ball;
}

/** True when a value that can be 0, and is at most `bound`, is taken to be 0
 * in a computation with values of the size of `scale`. */
export type IsNegligible = (bound: BigDecimal, scale: BigDecimal) => boolean;

const ZERO = exact(0);

/** The balls that hold the real and the imaginary part of the determinant of
 * the `n`×`n` matrix of `cells` (row-major), `'zero'` when it is taken to be
 * 0, or `undefined` when the cells are not known well enough, at `prec`
 * digits, to give one of these.
 *
 * The determinant is exactly 0 when the cells that remain are exactly 0. It
 * is taken to be 0 when each of them can be 0, and `isNegligible()` is true
 * for a bound of their size and the last pivot (1 before the first pivot).
 * The comparison is with the last pivot, not with the largest cell: the
 * pivots of a matrix of close values of a smooth function (`ln 1009` to
 * `ln 1072`) get smaller at each step, and its last pivot can be below the
 * error of the cells when the determinant is not 0.
 */
export function enclosedDeterminant(
  cells: readonly ComplexBall[],
  n: number,
  prec: number,
  isNegligible: IsNegligible
): ComplexBall | 'zero' | undefined {
  const a: ComplexBall[][] = [];
  for (let i = 0; i < n; i++) a.push(cells.slice(i * n, (i + 1) * n));
  const shift = scaleRows(a, n) + scaleColumns(a, n);

  // `div()` throws when the square of the modulus of a pivot can be 0, which
  // `isPivot()` excludes: `certify()` is a guard.
  return certify(() => {
    let det: ComplexBall = { re: exact(1), im: ZERO };
    let last = BigDecimal.ONE;
    for (let k = 0; k < n; k++) {
      let [r, c] = [-1, -1];
      let largest = BigDecimal.ZERO;
      let bound = BigDecimal.ZERO;
      let canBeZero = true;
      for (let i = k; i < n; i++)
        for (let j = k; j < n; j++) {
          const size = middle(a[i][j]);
          if (isPivot(a[i][j]) && size.gt(largest)) {
            largest = size;
            [r, c] = [i, j];
          }
          for (const part of [a[i][j].re, a[i][j].im]) {
            const m = magnitude(part, prec);
            if (m.gt(bound)) bound = m;
            if (!holdsZero(part)) canBeZero = false;
          }
        }
      if (r < 0) {
        if (bound.isZero()) return 'zero';
        return canBeZero && isNegligible(bound, last) ? 'zero' : undefined;
      }
      if (r !== k) {
        [a[k], a[r]] = [a[r], a[k]];
        det = { re: neg(det.re), im: neg(det.im) };
      }
      if (c !== k) {
        for (const row of a) [row[k], row[c]] = [row[c], row[k]];
        det = { re: neg(det.re), im: neg(det.im) };
      }
      last = largest;
      const pivot = a[k][k];
      det = times(det, pivot, prec);
      for (let i = k + 1; i < n; i++) {
        if (isZero(a[i][k])) continue;
        const factor = quotient(a[i][k], pivot, prec);
        for (let j = k + 1; j < n; j++) {
          if (isZero(a[k][j])) continue;
          const product = times(factor, a[k][j], prec);
          a[i][j] = {
            re: sub(a[i][j].re, product.re, prec),
            im: sub(a[i][j].im, product.im, prec),
          };
        }
      }
    }
    return { re: shifted(det.re, shift), im: shifted(det.im, shift) };
  });
}

/**
 * The value of a real `x` in the ball, when the ball gives `digits`
 * significant digits, `0` when `x` is taken to be 0: the ball holds 0 and
 * `isNegligible()` is true for its size and `scale`. `undefined` otherwise.
 */
export function ballValue(
  x: Ball,
  prec: number,
  digits: number,
  isNegligible: IsNegligible,
  scale: BigDecimal
): BigDecimal | undefined {
  if (isExactZero(x)) return BigDecimal.ZERO;
  if (!x.mid.isZero() && x.rad.lte(x.mid.abs().mul(powerOf10(-digits))))
    return x.mid;
  return holdsZero(x) && isNegligible(magnitude(x, prec), scale)
    ? BigDecimal.ZERO
    : undefined;
}

const holdsZero = (x: Ball): boolean => x.mid.abs().lte(x.rad);

const powerOf10 = (k: number): BigDecimal => new BigDecimal(`1e${k}`);

const isExactZero = (x: Ball): boolean => x.mid.isZero() && x.rad.isZero();

const isZero = (z: ComplexBall): boolean =>
  isExactZero(z.re) && isExactZero(z.im);

/** The larger magnitude of the centers of the two parts. */
export function middle(z: ComplexBall): BigDecimal {
  const re = z.re.mid.abs();
  const im = z.im.mid.abs();
  return re.gt(im) ? re : im;
}

/** True when `z` is not 0, with a margin: the radius of each part is at most
 * 1/8 of `m = middle(z)`. The ball of `|z|²`, computed by `quotient()`, then
 * keeps away from 0: its center is at least `m²`, and the radius of each of
 * its two squares is at most `(2/8 + 1/64)·m²`. */
function isPivot(z: ComplexBall): boolean {
  const m = middle(z);
  if (m.isZero()) return false;
  const rad = z.re.rad.gt(z.im.rad) ? z.re.rad : z.im.rad;
  return rad.mul(8).lte(m);
}

function times(x: ComplexBall, y: ComplexBall, prec: number): ComplexBall {
  // The matrix is often real: its products have one term.
  if (isExactZero(x.im) && isExactZero(y.im))
    return { re: mul(x.re, y.re, prec), im: ZERO };
  return {
    re: sub(mul(x.re, y.re, prec), mul(x.im, y.im, prec), prec),
    im: add(mul(x.re, y.im, prec), mul(x.im, y.re, prec), prec),
  };
}

/** `x/y`, for a `y` such that `isPivot(y)`. */
function quotient(x: ComplexBall, y: ComplexBall, prec: number): ComplexBall {
  if (isExactZero(x.im) && isExactZero(y.im))
    return { re: div(x.re, y.re, prec), im: ZERO };
  const norm = add(mul(y.re, y.re, prec), mul(y.im, y.im, prec), prec);
  const product = times(x, { re: y.re, im: neg(y.im) }, prec);
  return { re: div(product.re, norm, prec), im: div(product.im, norm, prec) };
}

/** `x·10^k`, exactly. */
function shifted(x: Ball, k: number): Ball {
  if (k === 0) return x;
  const factor = powerOf10(k);
  return { mid: x.mid.mul(factor), rad: x.rad.mul(factor) };
}

/** The exponent `k` such that the largest cell of `line` that is not 0 is
 * between `10^(k−1)` and `10^k`. `0` when each cell can be 0: the size of
 * such a line is not known, and it is compared with 1. */
function lineExponent(line: readonly ComplexBall[]): number {
  let largest = BigDecimal.ZERO;
  for (const z of line)
    if (isPivot(z) && middle(z).gt(largest)) largest = middle(z);
  if (largest.isZero()) return 0;
  return largest.significand.toString().length + largest.exponent;
}

/** Divide each row by a power of 10, so that the size of its largest cell is
 * near 1. The result is the sum of the exponents. */
function scaleRows(a: ComplexBall[][], n: number): number {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const k = lineExponent(a[i]);
    sum += k;
    a[i] = a[i].map((z) => ({ re: shifted(z.re, -k), im: shifted(z.im, -k) }));
  }
  return sum;
}

/** `scaleRows()`, for the columns. */
function scaleColumns(a: ComplexBall[][], n: number): number {
  let sum = 0;
  for (let j = 0; j < n; j++) {
    const k = lineExponent(a.map((row) => row[j]));
    sum += k;
    for (const row of a)
      row[j] = { re: shifted(row[j].re, -k), im: shifted(row[j].im, -k) };
  }
  return sum;
}
