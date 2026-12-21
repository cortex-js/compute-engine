import { BigDecimal } from '../../big-decimal/index.js';
import {
  type Ball,
  certify,
  div,
  exact,
  mul,
  neg,
  rational,
  sqrtInteger,
  sub,
} from './ball.js';
import { gcd, SMALL_INTEGER } from './numeric.js';
import { gcd as bigGcd, lcm as bigLcm } from './numeric-bigint.js';

/**
 * The determinant of a square matrix of exact real numbers, each a rational
 * multiple of a square root, as a float with every digit asked for.
 *
 * A product of two square roots of different radicands (`√1009·√1013`) has
 * no exact form of the size of its operands, so an exact elimination of a
 * matrix of many distinct radicands builds ever larger sums, and an
 * elimination at the working precision can lose every digit: the terms of
 * the determinant of the 8×8 matrix of `√1009 … √1072` are about 10¹⁶, and
 * they cancel to about 10⁻¹¹⁹.
 *
 * The elimination here runs in ball arithmetic (`ball.ts`), so its result
 * holds the determinant with a proven error bound. It runs again with more
 * digits until the bound is below the last digit asked for.
 */

/** A real number `(num / den)·√radical`, with `den ≠ 0` and `radical ≥ 1`. */
export interface RealRadical {
  num: bigint;
  den: bigint;
  radical: bigint;
}

/** Digits carried past the ones asked for on the first run. */
const GUARD_DIGITS = 20;

/** Most digits added to the precision asked for; past this, no value. */
const MAX_EXTRA_DIGITS = 1500;

/**
 * The determinant of the `n`×`n` matrix of `cells` (row-major) to `digits`
 * significant digits, or `undefined` when the bound of the elimination stays
 * above the last digit up to `MAX_EXTRA_DIGITS` more digits. A matrix whose
 * non-zero cells hold no product of the expansion (a row or a column of
 * zeros), or with two rows or two columns that are multiples of each other
 * by a number `c·√s` (`c` rational), has the exact determinant 0.
 */
export function radicalDeterminant(
  cells: readonly RealRadical[],
  n: number,
  digits: number
): BigDecimal | undefined {
  if (hasZeroDeterminant(cells, n)) return BigDecimal.ZERO;
  let extra = GUARD_DIGITS;
  while (extra <= MAX_EXTRA_DIGITS) {
    const prec = digits + extra;
    const det = certify(() => eliminate(cells, n, prec));
    if (det !== undefined) {
      if (det.rad.isZero()) return det.mid.toPrecision(digits);
      // Both ends of the ball, computed exactly, round to the same value:
      // every value in it, the determinant too, has these digits.
      const lower = det.mid.sub(det.rad).toPrecision(digits);
      const upper = det.mid.add(det.rad).toPrecision(digits);
      if (!lower.isZero() && lower.eq(upper)) return lower;
    }
    extra *= 2;
  }
  return undefined;
}

/**
 * True when the determinant of the `n`×`n` matrix of `cells` is 0 by its
 * structure: every product of its expansion has a zero factor (a row or a
 * column of zeros), or two rows or two columns are multiples of each other
 * by a number `c·√s` (`c` rational). False says nothing.
 */
export function hasZeroDeterminant(
  cells: readonly RealRadical[],
  n: number
): boolean {
  return !hasNonZeroMatching(cells, n, [], []) || hasDependentLines(cells, n);
}

/**
 * The exact determinant `[num, den]` (`den > 0`, in lowest terms) of the
 * `n`×`n` matrix of rational `cells` (row-major; every `radical` is 1). Each
 * row is multiplied by the least common multiple of its denominators, and
 * the integer matrix is eliminated without fractions (Bareiss): each
 * division is exact.
 */
export function rationalDeterminant(
  cells: readonly RealRadical[],
  n: number
): [bigint, bigint] {
  let scale = 1n;
  const a: bigint[][] = [];
  for (let i = 0; i < n; i++) {
    const row = cells.slice(i * n, (i + 1) * n);
    let m = 1n;
    for (const x of row) m = bigLcm(m, x.den < 0n ? -x.den : x.den);
    scale *= m;
    // `x.num·m / x.den` is exact: `x.den` divides `m`.
    a.push(row.map((x) => (x.num * m) / x.den));
  }
  let sign = 1n;
  let previous = 1n;
  for (let k = 0; k < n - 1; k++) {
    if (a[k][k] === 0n) {
      let p = k + 1;
      while (p < n && a[p][k] === 0n) p++;
      if (p === n) return [0n, 1n];
      [a[k], a[p]] = [a[p], a[k]];
      sign = -sign;
    }
    for (let i = k + 1; i < n; i++) {
      for (let j = k + 1; j < n; j++)
        a[i][j] = (a[i][j] * a[k][k] - a[i][k] * a[k][j]) / previous;
    }
    previous = a[k][k];
  }
  const num = sign * a[n - 1][n - 1];
  if (num === 0n) return [0n, 1n];
  const g = bigGcd(num, scale);
  return [num / g, scale / g];
}

/** Gaussian elimination with partial pivoting, in balls of `prec` digits. */
function eliminate(
  cells: readonly RealRadical[],
  n: number,
  prec: number
): Ball {
  const roots = new Map<bigint, Ball>();
  const value = (x: RealRadical): Ball => {
    const q = rational(x.num, x.den, prec);
    if (x.radical === 1n || x.num === 0n) return q;
    let root = roots.get(x.radical);
    if (root === undefined) {
      root = sqrtInteger(x.radical, prec);
      roots.set(x.radical, root);
    }
    return mul(q, root, prec);
  };
  const a: Ball[][] = [];
  for (let i = 0; i < n; i++)
    a.push(cells.slice(i * n, (i + 1) * n).map(value));

  let det = exact(1);
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let r = k + 1; r < n; r++)
      if (a[r][k].mid.abs().gt(a[p][k].mid.abs())) p = r;
    if (p !== k) {
      [a[k], a[p]] = [a[p], a[k]];
      det = neg(det);
    }
    const pivot = a[k][k];
    // Every cell of the column is exactly 0: so is the determinant.
    if (pivot.mid.isZero() && pivot.rad.isZero()) {
      let zero = true;
      for (let r = k + 1; r < n; r++) if (!a[r][k].rad.isZero()) zero = false;
      if (zero) return exact(0);
    }
    det = mul(det, pivot, prec);
    for (let i = k + 1; i < n; i++) {
      // `div()` throws when the pivot holds 0: `certify()` gives no value.
      const factor = div(a[i][k], pivot, prec);
      for (let j = k + 1; j < n; j++)
        a[i][j] = sub(a[i][j], mul(factor, a[k][j], prec), prec);
    }
  }
  return det;
}

/** Most matchings that `hasInexactRootProduct()` tries before it gives up. */
const MAX_MATCHINGS = 2000;

/**
 * True when a product of the expansion of the determinant of the `n`×`n`
 * matrix of `cells`, with no zero factor, holds two square roots whose
 * product has no exact value: the square-free part of the product of their
 * radicands is above `SMALL_INTEGER`, the largest radicand that an exact
 * number holds (`√1009·√1013`). An exact elimination then rounds that
 * product to the working precision. Two such roots in different rows and
 * columns are in such a product when the other rows and columns have a
 * matching of non-zero cells: in `[[√2, √1009, 0], [0, 1, √1013], [0, 0, 1]]`
 * the only product with both roots has the factor 0, and the determinant is
 * `√2`. True past `MAX_MATCHINGS` tries: the elimination in balls is sound,
 * and an exact elimination of such a matrix can take seconds.
 */
export function hasInexactRootProduct(
  cells: readonly RealRadical[],
  n: number
): boolean {
  let budget = MAX_MATCHINGS;
  const positions = new Map<number, number[]>();
  cells.forEach((x, k) => {
    if (x.radical === 1n || x.num === 0n) return;
    const radical = Number(x.radical);
    const list = positions.get(radical);
    if (list === undefined) positions.set(radical, [k]);
    else list.push(k);
  });
  const radicands = [...positions.keys()];
  for (let i = 0; i < radicands.length; i++) {
    for (let j = i + 1; j < radicands.length; j++) {
      const a = radicands[i];
      const b = radicands[j];
      const g = gcd(a, b);
      if ((a / g) * (b / g) <= SMALL_INTEGER) continue;
      for (const p of positions.get(a)!)
        for (const q of positions.get(b)!) {
          const [r1, c1] = [Math.floor(p / n), p % n];
          const [r2, c2] = [Math.floor(q / n), q % n];
          if (r1 === r2 || c1 === c2) continue;
          if (budget-- <= 0) return true;
          if (hasNonZeroMatching(cells, n, [r1, r2], [c1, c2])) return true;
        }
    }
  }
  return false;
}

/**
 * True when the rows of the `n`×`n` matrix of `cells` other than `rows` can
 * each be paired with a distinct column other than `columns`, through a
 * non-zero cell (augmenting paths).
 */
function hasNonZeroMatching(
  cells: readonly RealRadical[],
  n: number,
  rows: readonly number[],
  columns: readonly number[]
): boolean {
  const rowOf: number[] = new Array(n).fill(-1);
  const augment = (r: number, seen: boolean[]): boolean => {
    for (let c = 0; c < n; c++) {
      if (seen[c] || columns.includes(c) || cells[r * n + c].num === 0n)
        continue;
      seen[c] = true;
      if (rowOf[c] === -1 || augment(rowOf[c], seen)) {
        rowOf[c] = r;
        return true;
      }
    }
    return false;
  };
  for (let r = 0; r < n; r++) {
    if (rows.includes(r)) continue;
    if (!augment(r, new Array(n).fill(false))) return false;
  }
  return true;
}

/**
 * True when two rows or two columns are multiples of each other by a number
 * `c·√s` (`c` rational): then the determinant is exactly 0.
 */
function hasDependentLines(cells: readonly RealRadical[], n: number): boolean {
  const at = (line: number, k: number, rows: boolean): RealRadical =>
    rows ? cells[line * n + k] : cells[k * n + line];
  for (const rows of [true, false]) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        // The ratio of a cell of line j to the cell of line i is
        // `y/x = (num/den)·√p`, with `num = y.num·x.den`,
        // `den = y.den·x.num·x.radical` and `p = y.radical·x.radical`. Two
        // such ratios are equal when they have the same sign and the same
        // square `num²·p/den²`. `first` is the ratio of the first cell where
        // both lines are non-zero.
        let first: [bigint, bigint, bigint] | undefined = undefined;
        let proportional = true;
        for (let k = 0; k < n && proportional; k++) {
          const x = at(i, k, rows);
          const y = at(j, k, rows);
          if (x.num === 0n || y.num === 0n) {
            proportional = x.num === 0n && y.num === 0n;
            continue;
          }
          const num = y.num * x.den;
          const den = y.den * x.num * x.radical;
          const p = y.radical * x.radical;
          if (first === undefined) {
            first = [num, den, p];
            continue;
          }
          const [num0, den0, p0] = first;
          proportional =
            num * den > 0n === num0 * den0 > 0n &&
            num * num * p * den0 * den0 === num0 * num0 * p0 * den * den;
        }
        if (proportional) return true;
      }
    }
  }
  return false;
}
