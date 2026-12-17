import { ComputeEngine } from '../../../src/compute-engine.js';
import {
  polynomialFit,
  rationalPolynomialFit,
} from '../../../src/compute-engine/numerics/polynomial-fit.js';

const ce = new ComputeEngine();

describe('polynomialFit', () => {
  test('the coefficients of a cubic, with abscissas far from 0', () => {
    const xs = Array.from({ length: 21 }, (_, i) => 2000 + i);
    const c = polynomialFit(
      xs,
      xs.map((x) => (x - 2010) ** 3),
      3
    )!;
    // (x − 2010)³
    [-8120601000, 12120300, -6030, 1].forEach((e, i) =>
      expect(Math.abs(c[i] / e - 1)).toBeLessThan(1e-12)
    );
  });

  test('a degree that the points do not determine', () => {
    expect(polynomialFit([1, 2, 2], [1, 2, 3], 2)).toBeUndefined();
    expect(polynomialFit([1, 1], [2, 4], 0)).toEqual([3]);
  });
});

describe('rationalPolynomialFit', () => {
  const q = (n: number, d = 1): [bigint, bigint] => [BigInt(n), BigInt(d)];

  test('reduced exact coefficients, over mixed denominators', () => {
    // y = 1/2 − 2x/3 + x²
    const xs = [q(0), q(1, 2), q(-1, 3), q(5), q(7, 4)];
    const ys = xs.map(([p, d]): [bigint, bigint] => [
      3n * d * d - 4n * p * d + 6n * p * p,
      6n * d * d,
    ]);
    expect(rationalPolynomialFit(xs, ys, 2)).toEqual([q(1, 2), q(-2, 3), q(1)]);
    expect(rationalPolynomialFit(xs, ys, 4)).toEqual([
      q(1, 2),
      q(-2, 3),
      q(1),
      q(0),
      q(0),
    ]);
  });

  test('a degree that the points do not determine', () => {
    const xs = [q(1), q(2), q(2)];
    expect(rationalPolynomialFit(xs, [q(1), q(2), q(3)], 2)).toBeUndefined();
  });
});

describe('the fits of the interpreter', () => {
  const years = Array.from({ length: 30 }, (_, i) => 1990 + i);
  const list = (xs: unknown[]) => ['List', ...xs];
  const values = (engine: ComputeEngine, e: unknown): number[] =>
    (engine.box(e as never).evaluate() as any).ops.map((x: any) => x.re);

  test.each([['machine' as const], [21], [60]])(
    'a fit of decimal data over years, at the precision %s',
    (precision) => {
      // y = (x − 1990)² + 1/2. The powers of the years lost every digit.
      const engine = new ComputeEngine();
      engine.precision = precision;
      const ys = years.map((_, i) => i * i + 0.5);
      expect(
        values(engine, ['PolynomialFit', list(years), list(ys), 8])
      ).toEqual([3960100.5, -3980, 1, 0, 0, 0, 0, 0, 0]);
    }
  );

  test('a coefficient of decimal data is a float', () => {
    const fit = ce.box([
      'LinearRegression',
      ['List', 0.5, 1.5],
      ['List', 1, 2],
    ] as never);
    const [b0, b1] = (fit.evaluate() as any).ops;
    expect([b0.re, b1.re, b1.isExact]).toEqual([0.5, 1, false]);
  });

  test('a fit of very small abscissas', () => {
    // It was the error `degenerate data`.
    expect(
      values(ce, [
        'LinearRegression',
        ['List', 1e-200, 2e-200, 4e-200],
        ['List', 1, 2, 4],
      ])
    ).toEqual([0, 1e200]);
  });

  test('a fit of radicals is exact, and `N()` has the working precision', () => {
    const fit = ce.box([
      'LinearRegression',
      ['List', 0, 1, 2],
      ['List', 0, ['Sqrt', 2], ['Multiply', 2, ['Sqrt', 2]]],
    ] as never);
    expect(fit.evaluate().json).toEqual(['Tuple', 0, ['Sqrt', 2]]);
    expect((fit.N() as any).ops[1].toString()).toBe('1.4142135623730950488');
  });

  test('a degenerate fit of floats is an error', () => {
    // The zero pivot was a rounding error, and the coefficients arbitrary.
    const fit = ce
      .box([
        'PolynomialFit',
        ['List', -1.5, 4.25, 4.25],
        ['List', -2.25, 3.5, 1],
        2,
      ])
      .evaluate();
    expect(fit.toString()).toContain('degenerate data');
  });

  test('`N()` of a fit of integers is a float', () => {
    const fit = ce.box([
      'LinearRegression',
      ['List', 1, 2, 3],
      ['List', 2, 4, 7],
    ]);
    expect(fit.evaluate().json).toEqual([
      'Tuple',
      ['Rational', -2, 3],
      ['Rational', 5, 2],
    ]);
    expect(fit.N().toString()).toMatch(/^\(-0\.6666\d*, 2\.5\)$/);
  });
});
