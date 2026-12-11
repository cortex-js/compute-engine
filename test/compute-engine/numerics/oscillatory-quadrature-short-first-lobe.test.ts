import { ComputeEngine } from '../../../src/compute-engine';
import { integrateSemiInfiniteOscillatory } from '../../../src/compute-engine/numerics/oscillatory-quadrature';

/**
 * A first lobe that is a small part of a lobe (CE-2666).
 *
 * `integrateSemiInfiniteOscillatory` sizes the scan for the next zero from
 * the width of the previous lobe. The first lobe goes from the lower bound,
 * which is in general not a zero, to the first zero: from 1, the first zero
 * of `sin(t − 1.5)/t` is 1.5, and the next one is `1.5 + π`, more than 6
 * widths of `[1, 1.5]` away. The routine returned `null`, and the integral
 * was estimated by Monte Carlo, with a value outside its error.
 */

const ce = new ComputeEngine();

// cos 1.5·(π/2 − Si 1) + sin 1.5·Ci 1
const SHIFTED_SINE = 0.38074918915867;
// −Ci(√2)
const COSINE_SQRT2 = -0.463652802366864;

describe('A SHORT FIRST LOBE', () => {
  test.each([
    ['sin(t − 1.5)/t', (t: number) => Math.sin(t - 1.5) / t, SHIFTED_SINE],
    ['cos(√2·t)/t', (t: number) => Math.cos(Math.SQRT2 * t) / t, COSINE_SQRT2],
  ] as [string, (t: number) => number, number][])(
    '∫₁^∞ %s',
    (_, f, expected) => {
      const r = integrateSemiInfiniteOscillatory(f, 1)!;
      expect(r).not.toBeNull();
      expect(Math.abs(r.estimate - expected)).toBeLessThan(1e-10);
      expect(Math.abs(r.estimate - expected)).toBeLessThanOrEqual(r.error);
    }
  );

  test.each([
    ['\\int_1^\\infty \\frac{\\sin(t-1.5)}{t} dt', SHIFTED_SINE],
    ['\\int_{-\\infty}^{-1} \\frac{\\sin(t+1.5)}{t} dt', SHIFTED_SINE],
    ['\\int_1^\\infty \\frac{\\cos(\\sqrt2 t)}{t} dt', COSINE_SQRT2],
  ])('%s', (latex, expected) => {
    const v = ce.parse(latex).N();
    expect(v.operator).toBe('Measurement');
    const [value, error] = v.ops!.map((x) => x.re);
    expect(Math.abs(value - expected)).toBeLessThan(1e-9);
    expect(error).toBeLessThan(1e-9);
  });

  test('NIntegrate', () => {
    expect(
      ce
        .parse(
          '\\mathrm{NIntegrate}(t\\mapsto \\frac{\\cos(\\sqrt2 t)}{t}, 1, \\infty)'
        )
        .evaluate().re
    ).toBeCloseTo(COSINE_SQRT2, 9);
  });

  // The scan that continues after the first lobe stops: an integrand with
  // one sign change is not oscillatory.
  test.each([
    ['(t − 2)/t³', (t: number) => (t - 2) / t ** 3],
    ['(t − 2)·e^(−t)', (t: number) => (t - 2) * Math.exp(-t)],
  ] as [string, (t: number) => number][])('∫₁^∞ %s is null', (_, f) => {
    expect(integrateSemiInfiniteOscillatory(f, 1)).toBeNull();
  });
});
