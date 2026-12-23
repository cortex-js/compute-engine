import { BigDecimal } from '../../../src/big-decimal';
import {
  type Ball,
  exact,
  lower,
  sqrtInteger,
  upper,
} from '../../../src/compute-engine/numerics/ball';
import {
  type ComplexBall,
  type IsNegligible,
  ballValue,
  enclosedDeterminant,
} from '../../../src/compute-engine/numerics/enclosed-determinant';

const PREC = 60;
const real = (x: Ball): ComplexBall => ({ re: x, im: exact(0) });
const negligible =
  (digits: number): IsNegligible =>
  (bound, scale) =>
    bound.lte(scale.mul(new BigDecimal(`1e-${digits}`)));
const det = (cells: ComplexBall[], n: number, zeroDigits = 40) =>
  enclosedDeterminant(cells, n, PREC, negligible(zeroDigits));
const holds = (x: Ball, value: string) => {
  const v = new BigDecimal(value);
  return lower(x, PREC).lte(v) && upper(x, PREC).gte(v);
};

describe('DETERMINANT OF ENCLOSED CELLS', () => {
  test('integer and complex cells, with row and column swaps', () => {
    const d = det(
      [0, 2, 1, 3, 0, 1, 1, 1, 0].map((x) => real(exact(x))),
      3
    );
    // 0·(0 − 1) − 2·(0 − 1) + 1·(3 − 0) = 5
    expect(d).not.toBe('zero');
    expect(holds((d as ComplexBall).re, '5')).toBe(true);

    // (1 + 2i)(3 − i) − (2i)(4) = 5 + 5i − 8i = 5 − 3i
    const z = (re: number, im: number) => ({ re: exact(re), im: exact(im) });
    const c = det([z(1, 2), z(0, 2), z(4, 0), z(3, -1)], 2) as ComplexBall;
    expect(holds(c.re, '5')).toBe(true);
    expect(holds(c.im, '-3')).toBe(true);
    expect(c.re.rad.lt(new BigDecimal('1e-50'))).toBe(true);
  });

  test('rows of different sizes', () => {
    const cells = [1, 2, 3, 4].map((x, i) =>
      real(exact(new BigDecimal(`${x}e${i < 2 ? 200 : -300}`)))
    );
    const d = det(cells, 2) as ComplexBall;
    expect(holds(d.re, '-2e-100')).toBe(true);
  });

  test('an exactly singular matrix, and one that is singular to PREC digits', () => {
    expect(
      det(
        [1, 2, 2, 4].map((x) => real(exact(x))),
        2
      )
    ).toBe('zero');
    expect(
      det(
        [0, 0, 1, 2].map((x) => real(exact(x))),
        2
      )
    ).toBe('zero');
    // [[√2, √3], [2, √6]]
    const [r2, r3, r6] = [2n, 3n, 6n].map((n) => real(sqrtInteger(n, PREC)));
    expect(det([r2, r3, real(exact(2)), r6], 2)).toBe('zero');
    // More digits than the enclosures have
    expect(det([r2, r3, real(exact(2)), r6], 2, 80)).toBe(undefined);
  });

  test('a small pivot is not taken for 0 because the next one is unknown', () => {
    // The pivots are 1 and 10⁻³⁰, then the last cell is 0 ± 10⁻⁵⁵: that is
    // small for the matrix, but not for the last pivot.
    const one = real(exact(1));
    const near = new BigDecimal(1).add(new BigDecimal('1e-30'));
    const b = real(exact(near));
    const wide = real({ mid: near, rad: new BigDecimal('1e-55') });
    const cells = [one, one, one, one, b, b, one, b, wide];
    expect(det(cells, 3)).toBe(undefined);
    expect(det(cells, 3, 20)).toBe('zero');
  });

  test('a cell that is too wide for a pivot, but is not 0', () => {
    const x = { mid: new BigDecimal('4e-50'), rad: new BigDecimal('1e-50') };
    const cells = [exact(1), exact(0), exact(0), x].map(real);
    // The scaling of the lines does not use the size of that cell.
    expect(det(cells, 2)).toBe(undefined);
  });

  test('ballValue()', () => {
    const ball = (mid: string, rad: string): Ball => ({
      mid: new BigDecimal(mid),
      rad: new BigDecimal(rad),
    });
    const value = (x: Ball) =>
      ballValue(x, PREC, 20, negligible(40), BigDecimal.ONE)?.toString();
    expect(value(ball('2', '1e-30'))).toBe('2');
    expect(value(ball('2', '1e-10'))).toBe(undefined);
    expect(value(ball('1e-51', '1e-50'))).toBe('0');
    expect(value(ball('1e-31', '1e-30'))).toBe(undefined);
    expect(value(exact(0))).toBe('0');
  });
});
