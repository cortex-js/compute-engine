import { ComputeEngine } from '../../../src/compute-engine.js';
import { polynomialFit } from '../../../src/compute-engine/numerics/polynomial-fit.js';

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

describe('the fits of the interpreter', () => {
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
