import { ComputeEngine } from '../../../src/compute-engine';
import { adaptiveQuadrature } from '../../../src/compute-engine/numerics/gauss-kronrod';

/**
 * CE-3049. A semi-infinite interval is integrated over `t`, with
 * `x = c + t/(1 − t)`, and `x` is rounded to the doubles. Next to a large
 * `|c|`, the doubles are far apart (16,384 next to 10²⁰), and the integrand
 * that the quadrature sees is a staircase of the doubles. The error now holds
 * the area that the rounding of `x` can move (`staircaseError`,
 * `numerics/gauss-kronrod.ts`).
 */

const SQRT_PI_2 = Math.sqrt(Math.PI) / 2;

describe('THE ROUNDING OF THE POSITIONS OF A SEMI-INFINITE INTERVAL', () => {
  const cases: [string, number, number, (x: number) => number, number][] = [];
  for (const c of [1e20, 1e15, 1e12, 1e6]) {
    cases.push([
      'e^(−(x−c)²)',
      c,
      Infinity,
      (x) => Math.exp(-((x - c) ** 2)),
      SQRT_PI_2,
    ]);
    cases.push(['e^(−(x−c))', c, Infinity, (x) => Math.exp(-(x - c)), 1]);
    cases.push(['e^(x+c)', -Infinity, -c, (x) => Math.exp(x + c), 1]);
  }
  test.each(cases)('%s, c = %p', (_name, a, b, f, exact) => {
    const r = adaptiveQuadrature(f, a, b, { singularEndpoints: true });
    expect(Number.isFinite(r.error)).toBe(true);
    expect(Math.abs(r.estimate - exact)).toBeLessThanOrEqual(r.error);
  });

  test('a peak between two doubles whose samples are equal', () => {
    // The doubles next to 10¹⁵ are 1/8 apart, and the peak is at the middle
    // of the first step: its samples at `c` and `c + 1/8` are equal.
    const c = 1e15;
    const r = adaptiveQuadrature(
      (x) => Math.exp(-(((x - c - 0.0625) / 0.05) ** 2)),
      c,
      Infinity,
      { singularEndpoints: true }
    );
    // `0.05·√π/2·(1 + erf(1.25))`.
    expect(Math.abs(r.estimate - 0.0852063)).toBeLessThanOrEqual(r.error);
  });

  test('the error of a bound next to 0 does not change', () => {
    const r = adaptiveQuadrature((x) => Math.exp(-x * x), 0, Infinity, {
      singularEndpoints: true,
    });
    expect(r.converged).toBe(true);
    expect(r.error).toBeLessThan(1e-12);
  });

  test('the error of a bound at 10⁶ stays smaller than 10⁻⁹', () => {
    const r = adaptiveQuadrature(
      (x) => Math.exp(-((x - 1e6) ** 2)),
      1e6,
      Infinity,
      { singularEndpoints: true }
    );
    expect(Math.abs(r.estimate - SQRT_PI_2)).toBeLessThanOrEqual(r.error);
    expect(r.error).toBeLessThan(1e-9);
  });
});

describe('N() OF AN INTEGRAL FROM A LARGE BOUND', () => {
  const ce = new ComputeEngine();
  test.each([
    ['\\int_{10^{20}}^{\\infty} e^{-(x-10^{20})^2} dx', SQRT_PI_2],
    ['\\int_{10^{15}}^{\\infty} e^{-(x-10^{15})} dx', 1],
  ])('%s', (latex, exact) => {
    // The quadrature is kept against Monte Carlo, whose samples are doubles
    // too: its standard error does not show the rounding.
    const json = ce.parse(latex).N().json;
    expect(Array.isArray(json) && json[0]).toBe('Measurement');
    const [value, error] = (json as unknown[])
      .slice(1)
      .map((v) =>
        Number(typeof v === 'object' ? (v as { num: string }).num : v)
      );
    expect(Math.abs(value - exact)).toBeLessThanOrEqual(error);
  });
});
