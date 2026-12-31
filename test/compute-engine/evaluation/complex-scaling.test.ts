import { ComputeEngine } from '../../../src/compute-engine.js';
import { complexQuotientRows } from '../fixtures/complex-scaling.js';

const EPS = Number.EPSILON; // 2⁻⁵²

/** `|x − ref|` in units of `ref·2⁻⁵²`. An exact match is 0. */
function relativeError(x: number, ref: number): number {
  if (Object.is(x, ref) || x === ref) return 0;
  if (ref === 0) return Infinity;
  return Math.abs(x - ref) / (Math.abs(ref) * EPS);
}

describe('boxed complex logarithm and modulus', () => {
  // At machine precision, the engine computes `ln z` of a complex value with
  // `Complex.log()`.
  const ce = new ComputeEngine();
  ce.precision = 'machine';

  test('negating a real float keeps the principal logarithm', () => {
    // log_i(-1/2) = (ln(1/2) + i pi) / (i pi/2).
    const negative = ce.number(0.5).neg();
    const result = ce.expr(['Log', negative, 'ImaginaryUnit']).N();
    expect(result.re).toBeCloseTo(2, 14);
    expect(result.im).toBeCloseTo(0.4412712003053032, 14);
  });

  test('ln of a complex value with tiny parts', () => {
    const r = ce.box(['Ln', ['Complex', 1e-200, 1e-200]]).N();
    expect(relativeError(r.re, -460.17044500852916)).toBeLessThanOrEqual(2);
    expect(relativeError(r.im, 0.7853981633974483)).toBeLessThanOrEqual(2);
  });

  test('ln of a complex value with large parts', () => {
    const r = ce.box(['Ln', ['Complex', 3e154, 4e154]]).N();
    expect(relativeError(r.re, 356.20754223351713)).toBeLessThanOrEqual(2);
    expect(relativeError(r.im, 0.9272952180016122)).toBeLessThanOrEqual(2);
  });

  // `|z|` of a complex machine number is computed by the numeric value of
  // the number (`MachineNumericValue.abs()`), not by `complex.js`. It
  // squares the parts too, and scales them outside [2⁻⁵⁰⁰, 2⁵⁰⁰]. The
  // references are from mpmath 1.4.1, rounded to the nearest double.
  test.each([
    [3e-200, 4e-200, 5e-200],
    [-2e-300, 1e-310, 2e-300],
    [1e200, 1e200, 1.414213562373095e200],
    [1e300, -3e300, 3.1622776601683795e300],
  ])('the modulus of %p + %pi', (a, b, ref) => {
    const z = ['Complex', a, b] as const;
    expect(relativeError(ce.box(['Abs', z]).N().re, ref)).toBeLessThanOrEqual(
      2
    );
    expect(relativeError(ce.box(['Norm', z]).N().re, ref)).toBeLessThanOrEqual(
      2
    );
    // `Sign` divides by the modulus: before the scaling, it was `~oo` for a
    // small value and 0 for a large one.
    const s = ce.box(['Sign', z]).N();
    expect(relativeError(s.re, a / ref)).toBeLessThanOrEqual(4);
    expect(relativeError(s.im, b / ref)).toBeLessThanOrEqual(4);
  });
});

describe('boxed complex quotient functions', () => {
  const ce = new ComputeEngine();
  test.each(complexQuotientRows)('%s(%p + %pi)', (head, re, im, expectedRe, expectedIm) => {
    const expression = ce.box([head, ['Complex', re, im]]);
    for (const value of [expression.evaluate(), expression.N()]) {
      expect(value.re === 0 ? 0 : value.re).toBe(expectedRe);
      expect(value.im === 0 ? 0 : value.im).toBe(expectedIm);
    }
  });
});
