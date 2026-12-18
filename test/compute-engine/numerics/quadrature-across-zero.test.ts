import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compile';
import { adaptiveQuadrature } from '../../../src/compute-engine/numerics/gauss-kronrod';

/**
 * A semi-infinite interval whose finite bound is far from 0, on the side
 * opposite to the infinite bound: `[c, ∞)` with a large negative `c`, and
 * `(−∞, c]` with a large positive `c` (`quadratureAcrossZero`,
 * `numerics/gauss-kronrod.ts`). The area of the integrand can be next to 0,
 * next to `c`, or both.
 */

/** The integrals of `f` over `[−d, ∞)` and of `f(−x)` over `(−∞, d]`: the
 * same value. */
const bothSides = (f: (x: number) => number, d: number) => [
  adaptiveQuadrature(f, -d, Infinity, { singularEndpoints: true }),
  adaptiveQuadrature((x) => f(-x), -Infinity, d, { singularEndpoints: true }),
];

describe('A SEMI-INFINITE INTERVAL THAT EXTENDS FAR PAST 0', () => {
  const SQRT_PI = 1.772453850905516;
  // Γ(1/4)·√π/Γ(3/4) = ∫_ℝ (1 + x²)^(−3/4) dx. The tail past `d` is
  // 2/√d, to `d^(−5/2)`.
  const POWER_TOTAL = 5.2441151085842396;

  test.each([
    ['1/(1 + x²)', (x) => 1 / (1 + x * x), (d) => Math.PI / 2 + Math.atan(d)],
    ['e^(−x²)', (x) => Math.exp(-x * x), () => SQRT_PI],
    ['e^(−(x + 5)²)', (x) => Math.exp(-((x + 5) ** 2)), () => SQRT_PI],
    [
      'e^(−|x|)/√|x|',
      (x) => Math.exp(-Math.abs(x)) / Math.sqrt(Math.abs(x)),
      () => 2 * SQRT_PI,
    ],
  ] as [string, (x: number) => number, (d: number) => number][])(
    '%s converges to its value from each bound',
    (_, f, truth) => {
      // The parts start at 2⁷, and the long ones are over a logarithm from 2¹⁰.
      for (const d of [128, 1023, 1024, 1000, 1e4, 1e6, 1e7, 1e10, 1e14, 1e100])
        for (const r of bothSides(f, d)) {
          expect(r.converged).toBe(true);
          expect(Math.abs(r.estimate - truth(d))).toBeLessThanOrEqual(
            r.error + 1e-14
          );
          expect(r.error).toBeLessThan(1e-9);
        }
    }
  );

  test('(1 + x²)^(−3/4), with a slow tail', () => {
    for (const d of [1e6, 1e7, 1e10, 1e14])
      for (const r of bothSides((x) => (1 + x * x) ** -0.75, d)) {
        expect(r.converged).toBe(true);
        expect(r.estimate).toBeCloseTo(POWER_TOTAL - 2 / Math.sqrt(d), 10);
      }
  });

  test('a peak next to the finite bound is in the value', () => {
    for (const d of [100, 1e4, 1e5, 1e6, 1e7]) {
      const f = (x: number) => Math.exp(-((x + d) ** 2)) + 1 / (1 + x * x);
      const truth = SQRT_PI / 2 + Math.PI / 2 + Math.atan(d);
      for (const r of bothSides(f, d)) {
        expect(r.divergent).toBe(false);
        expect(Math.abs(r.estimate - truth)).toBeLessThan(1e-9);
        expect(Math.abs(r.estimate - truth)).toBeLessThanOrEqual(r.error);
      }
    }
  });

  test('a narrow peak at a distance of 1 from the finite bound is in the value', () => {
    for (const d of [200, 1000, 1e4])
      for (const r of bothSides((x) => Math.exp(-2500 * (x + d - 1) ** 2), d)) {
        expect(r.converged).toBe(true);
        expect(r.estimate).toBeCloseTo(SQRT_PI / 50, 12);
      }
  });

  test('the convergence is the one of the whole integral', () => {
    // The part of some positions next to `d` does not converge for its own
    // value.
    for (const r of bothSides((x) => 1 / (1 + (x + 1e6) ** 2), 1e6))
      expect(r.converged).toBe(true);
  });

  test('an integrand that is not resolved does not converge because its values are small', () => {
    for (const k of [1, 1e-13]) {
      const f = (x: number) =>
        (k * (1 + Math.cos(10 * x)) * Math.exp(-((x / 100) ** 2))) / 100;
      for (const maxIntervals of [100, 330]) {
        const r = adaptiveQuadrature(f, -700, Infinity, {
          singularEndpoints: true,
          maxIntervals,
        });
        expect(r.converged).toBe(false);
      }
    }
  });

  test('a narrow peak between 0 and the finite bound is in the value', () => {
    const f = (x: number) => Math.exp(-(((x - 782.51) / 0.3) ** 2) / 2);
    for (const r of bothSides(f, 1000))
      expect(r.estimate).toBeCloseTo(0.3 * Math.sqrt(2 * Math.PI), 10);
  });

  test('a slow tail that starts next to the finite bound converges', () => {
    // The integrand varies at the scale `d` on the whole positive side.
    for (const d of [1e3, 1e4, 1e5, 1e6, 1e7])
      for (const [f, truth] of [
        [(x: number) => (1 + (x + d) ** 2) ** -0.75, POWER_TOTAL / 2],
        [(x: number) => 1 / (1 + (x + d) ** 2), Math.PI / 2],
        [
          (x: number) => 1 / ((x + d + 2) * Math.log(x + d + 2) ** 2),
          1 / Math.LN2,
        ],
      ] as [(x: number) => number, number][])
        for (const r of bothSides(f, d)) {
          expect(r.divergent).toBe(false);
          expect(r.error).toBeLessThan(1e-6);
          expect(Math.abs(r.estimate - truth)).toBeLessThanOrEqual(r.error);
        }
  });

  test('a peak at a positive x is in the value', () => {
    const peak = (m: number) => (x: number) => Math.exp(-((x - m) ** 2) / 2);
    for (const [d, m] of [
      [20, 200],
      [30, 200],
      [200, 100],
      [1000, 200],
    ])
      for (const r of bothSides(peak(m), d))
        expect(r.estimate).toBeCloseTo(Math.sqrt(2 * Math.PI), 9);
  });

  test('the rounding of the positions next to a very large bound is in the error', () => {
    // The doubles next to 10¹⁶ are 2 apart.
    for (const r of bothSides((x) => Math.exp(-((x + 1e16) ** 2)), 1e16))
      expect(Math.abs(r.estimate - SQRT_PI / 2)).toBeLessThanOrEqual(r.error);
  });

  test('a small panel budget is shared with the parts that need it', () => {
    // The panel budget of an integrand that does not compile.
    const r = adaptiveQuadrature(
      (x) => Math.exp(-(x + 1024)),
      -1024,
      Infinity,
      { singularEndpoints: true, maxIntervals: 330 }
    );
    expect(r.converged).toBe(true);
    expect(r.estimate).toBeCloseTo(1, 10);
  });

  test('an isolated infinite sample is not an overflow', () => {
    const r = adaptiveQuadrature(
      (x) => Math.exp(-((x + 20) ** 2)) / Math.sqrt(Math.abs(x + 20)),
      -300,
      Infinity
    );
    expect(r.estimate).toBeCloseTo(3.625609908, 4);
  });

  test('a divergent tail and a pole at 0 are divergent', () => {
    for (const d of [100, 1e4, 1e10])
      for (const f of [
        (x: number) => x / (1 + x * x),
        (x: number) => 1 / (x * x),
      ])
        for (const r of bothSides(f, d)) expect(r.divergent).toBe(true);
  });

  test('an integrand that overflows next to the finite bound has no finite estimate', () => {
    for (const d of [720, 1000, 5000])
      for (const r of bothSides((x) => Math.exp(-x), d)) {
        expect(r.converged).toBe(false);
        expect(r.estimate).toBeNaN();
      }
  });

  // The programs of CE-3035, interpreted and compiled.
  test.each([
    ['\\int_{-10^{7}}^{\\infty} \\frac{dx}{1+x^2}', 3.1415925535897933],
    ['\\int_{-10^{6}}^{\\infty} \\frac{dx}{1+x^2}', 3.1415916535897933],
    ['\\int_{-10^{5}}^{\\infty} \\frac{dx}{1+x^2}', 3.1415826535897936],
    ['\\int_{-\\infty}^{10^{7}} \\frac{dx}{1+x^2}', 3.1415925535897933],
    ['\\int_{-10^{14}}^{\\infty} (1+x^2)^{-0.75} dx', 5.2441149085842396],
    ['\\int_{-1000}^{\\infty} e^{-x^2} dx', 1.772453850905516],
  ])('%s', (latex, truth) => {
    const ce = new ComputeEngine();
    const value = ce.parse(latex).N();
    expect(value.operator).toBe('Measurement');
    const [estimate, error] = (
      value.json as unknown as [string, number, number]
    ).slice(1) as [number, number];
    expect(Math.abs(estimate - truth)).toBeLessThan(1e-11);
    // The relative tolerance of the quadrature.
    expect(error).toBeLessThan(1e-10 * truth);
    expect(compile(ce.parse(latex)).run!({})).toBeCloseTo(truth, 11);
  });

  test('∫ e^(−x) dx from −1000 overflows to +∞', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('\\int_{-1000}^{\\infty} e^{-x} dx').N().toString()).toBe(
      '+oo'
    );
  });
});
