/**
 * CE-5554: a fit whose parameters have almost the same effect on the model
 * (`x^4 … 1` for `x` in the years 1950 to 2020). `converged` says that the
 * point is a minimum of the misfit, so a model that is linear in its
 * parameters, which has one minimum, gives the least-squares fit. The same
 * data with the origin moved has the same minimum.
 */

import { ComputeEngine } from '../../../src/compute-engine';
import { levenbergMarquardt } from '../../../src/compute-engine/numerics/levenberg-marquardt';

const YEARS = [1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020];
const VALUES = [2.5, 3.5, 3.7, 4.4, 5.3, 6.1, 6.9, 7.8];
// The least residual sum of squares of a quartic, from the exact rational
// normal equations of the same data with `t = (x - 1985) / 5`.
const QUARTIC_RSS = 0.0949783549783;

const NAMES = ['a', 'b', 'c', 'd', 'f'];

function fitQuartic(offset: number, starts?: number[]) {
  const ce = new ComputeEngine();
  const record = ce
    .expr([
      'FindFit',
      ['List', ...YEARS.map((x, i) => ['Tuple', x - offset, VALUES[i]])],
      [
        'Add',
        ...NAMES.map((name, i) => ['Multiply', name, ['Power', 'x', 4 - i]]),
      ],
      [
        'List',
        ...NAMES.map((name, i) => (starts ? ['Tuple', name, starts[i]] : name)),
      ],
      'x',
    ] as any)
    .evaluate() as any;
  return {
    converged: record.get('converged').symbol === 'True',
    rss: record.get('residualNorm').re ** 2,
  };
}

describe('CE-5554: FindFit with almost dependent parameters', () => {
  test.each([0, 1000, 1900, 1985])(
    'a quartic over the years less %d is the least-squares fit',
    (offset) => {
      const { converged, rss } = fitQuartic(offset);
      expect(rss / QUARTIC_RSS).toBeCloseTo(1, 4);
      expect(converged).toBe(true);
    }
  );

  test('a start close to the solution also reaches it', () => {
    // The fit at `x - 1985`, expanded in `x` and rounded to 6 digits.
    const { converged, rss } = fitQuartic(
      0,
      [-4.92424e-7, 0.00391136, -11.6497, 15420.1, -7653500]
    );
    expect(rss / QUARTIC_RSS).toBeCloseTo(1, 4);
    expect(converged).toBe(true);
  });

  test('control: a nonlinear fit keeps its minimum', () => {
    // y = a e^(b x) with noise: the minimum has no closed form, and at the
    // returned point the gradient of the misfit is 0.
    const xs = [0, 1, 2, 3, 4, 5];
    const ys = [1.1, 1.6, 2.8, 4.4, 7.5, 12.1];
    const residual = ([a, b]: number[]) =>
      xs.map((x, i) => a * Math.exp(b * x) - ys[i]);
    const jacobian = ([a, b]: number[]) =>
      xs.map((x) => [Math.exp(b * x), a * x * Math.exp(b * x)]);
    const fit = levenbergMarquardt(residual, jacobian, [1, 1], {
      fitTolerance: 1e-10,
    });
    expect(fit.converged).toBe(true);
    const r = residual(fit.theta);
    const J = jacobian(fit.theta);
    for (const j of [0, 1])
      expect(
        Math.abs(r.reduce((sum, ri, i) => sum + ri * J[i][j], 0))
      ).toBeLessThan(1e-5);
  });

  test('a derivative that is NaN at a data point is not a minimum', () => {
    // y = a x^b: the derivative by b at x = 0 is 0 · ln 0.
    const xs = [0, 1, 2, 3, 4, 5];
    const fit = levenbergMarquardt(
      ([a, b]) => xs.map((x) => a * x ** b - 2 * x ** 1.5),
      ([a, b]) => xs.map((x) => [x ** b, a * x ** b * Math.log(x)]),
      [1, 1],
      { fitTolerance: 1e-10 }
    );
    expect(fit.converged).toBe(false);
  });

  test('control: a bound that holds the minimum away is kept', () => {
    // y = a + b x with b ≤ 1, for data on y = 2 x: the best `a` is the mean
    // of `y - x`.
    const xs = YEARS;
    const fit = levenbergMarquardt(
      ([a, b]) => xs.map((x) => a + b * x - 2 * x),
      () => xs.map((x) => [1, x]),
      [0, 0],
      { fitTolerance: 1e-10, hi: [Infinity, 1] }
    );
    expect(fit.converged).toBe(true);
    expect(fit.theta[1]).toBe(1);
    expect(fit.theta[0]).toBeCloseTo(1985, 6);
  });
});
