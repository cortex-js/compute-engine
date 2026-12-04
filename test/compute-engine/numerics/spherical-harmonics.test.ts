/**
 * `LegendreP(n, m, x)`, the associated Legendre function Pₙᵐ(x), and
 * `SphericalHarmonicY(l, m, θ, φ)`, with Mathematica's argument order and
 * the Condon–Shortley phase (CE-2368). Reference values are the closed
 * forms P₂¹(x) = −3x√(1 − x²), Y₁⁰ = √(3/(4π)) cos θ and
 * Y₂¹ = −√(15/(8π)) sin θ cos θ e^(iφ).
 */

import { ComputeEngine } from '../../../src/compute-engine';
import { BigDecimal } from '../../../src/big-decimal';
import { bigSphericalHarmonic } from '../../../src/compute-engine/numerics/associated-legendre';

const ce = new ComputeEngine();

const N = (json: unknown) => {
  const v = ce.box(json as never).N();
  return { re: v.re, im: v.im ?? 0 };
};
const evaluate = (json: unknown) => ce.box(json as never).evaluate();

/** ln k! */
const lnFactorial = (k: number) => {
  let s = 0;
  for (let j = 2; j <= k; j++) s += Math.log(j);
  return s;
};

describe('LegendreP(n, m, x)', () => {
  test('the witness of CE-2368, with the Condon–Shortley phase', () => {
    expect(N(['LegendreP', 2, 1, 0.5]).re).toBeCloseTo(
      -3 * 0.5 * Math.sqrt(0.75),
      14
    );
  });

  test('a negative order: P₂⁻¹ = −(1!/3!) P₂¹', () => {
    expect(N(['LegendreP', 2, -1, 0.5]).re).toBeCloseTo(
      (3 * 0.5 * Math.sqrt(0.75)) / 6,
      14
    );
  });

  test('the order 0 is the Legendre polynomial', () => {
    expect(N(['LegendreP', 5, 0, 0.3]).re).toBe(N(['LegendreP', 5, 0.3]).re);
    expect(evaluate(['LegendreP', 'n', 0, 'x']).json).toEqual([
      'LegendreP',
      'n',
      'x',
    ]);
  });

  test('the value at x = ±1 is 0 for an order other than 0', () => {
    expect(evaluate(['LegendreP', 3, 2, 1]).json).toBe(0);
    expect(N(['LegendreP', 3, 1, -1]).re).toBe(0);
  });

  test('the explicit expression of an integer degree and order', () => {
    const p = evaluate(['LegendreP', 2, 1, 'x']);
    expect(p.has('LegendreP')).toBe(false);
    expect(p.subs({ x: ce.number([1, 2]) }).evaluate().json).toEqual(
      evaluate(['LegendreP', 2, 1, ['Rational', 1, 2]]).json
    );
    expect(p.subs({ x: 0.5 }).N().re).toBeCloseTo(
      -3 * 0.5 * Math.sqrt(0.75),
      14
    );
  });

  test('a real x outside [-1, 1] of an odd order is imaginary', () => {
    const v = N(['LegendreP', 1, 1, 2.5]);
    expect(v.re).toBe(0);
    expect(v.im).toBeCloseTo(-Math.sqrt(5.25), 14);
  });

  test('a value in the doubles whose factors are not: Pₘ⁻ᵐ(0) = 1/(2ᵐ m!)', () => {
    // 1/(200!) and (199)!! leave the doubles; the value is 8.5e-189
    const v = N(['LegendreP', 100, -100, 0]).re;
    expect(v / Math.exp(-100 * Math.LN2 - lnFactorial(100))).toBeCloseTo(1, 10);
  });

  test('m > n is 0; m < -n and a non-integer order stay unevaluated', () => {
    expect(evaluate(['LegendreP', 2, 3, 'x']).json).toBe(0);
    for (const json of [
      ['LegendreP', 1, -2, 0.5],
      ['LegendreP', 2, 1.5, 0.5],
      ['LegendreP', 2.5, 1, 0.5],
    ])
      expect(N(json).re).toBeNaN();
  });
});

describe('SphericalHarmonicY(l, m, θ, φ)', () => {
  test('the witnesses of CE-2368', () => {
    const y10 = N(['SphericalHarmonicY', 1, 0, 0.5, 0]);
    expect(y10.re).toBeCloseTo(Math.sqrt(3 / (4 * Math.PI)) * Math.cos(0.5), 14);
    expect(y10.im).toBe(0);
    // The phase: Y₂¹(θ, φ) = −√(15/(8π)) sin θ cos θ e^(iφ)
    const modulus = Math.sqrt(15 / (8 * Math.PI)) * Math.sin(0.7) * Math.cos(0.7);
    const y21 = N(['SphericalHarmonicY', 2, 1, 0.7, 0.3]);
    expect(y21.re).toBeCloseTo(-modulus * Math.cos(0.3), 14);
    expect(y21.im).toBeCloseTo(-modulus * Math.sin(0.3), 14);
    // Y₂⁻¹ = −conj(Y₂¹)
    const y2m1 = N(['SphericalHarmonicY', 2, -1, 0.7, 0.3]);
    expect(y2m1.re).toBeCloseTo(-y21.re, 14);
    expect(y2m1.im).toBeCloseTo(y21.im, 14);
  });

  test('the explicit expression of an integer degree and order', () => {
    const y = evaluate(['SphericalHarmonicY', 2, 1, 'theta', 'phi']);
    expect(y.has('SphericalHarmonicY')).toBe(false);
    const v = y.subs({ theta: 0.7, phi: 0.3 }).N();
    const w = N(['SphericalHarmonicY', 2, 1, 0.7, 0.3]);
    expect(v.re).toBeCloseTo(w.re, 14);
    expect(v.im).toBeCloseTo(w.im, 14);
  });

  test('a float angle folds when the other angle is a symbol', () => {
    const y = evaluate(['SphericalHarmonicY', 1, 1, 0.5, 'phi']);
    expect(y.has('Sin')).toBe(false);
    const v = y.subs({ phi: 0.3 }).N();
    const w = N(['SphericalHarmonicY', 1, 1, 0.5, 0.3]);
    expect(v.re).toBeCloseTo(w.re, 14);
    expect(v.im).toBeCloseTo(w.im, 14);
  });

  test('an exact angle that is an expression folds: Y₁⁰(π/3, φ) = √3/(4√π)', () => {
    const y = evaluate(['SphericalHarmonicY', 1, 0, ['Divide', 'Pi', 3], 'phi']);
    expect(y.toString()).toBe('sqrt(3) / (4sqrt(pi))');
    expect(y.N().re).toBeCloseTo(Math.sqrt(3) / (4 * Math.sqrt(Math.PI)), 14);
    const y11 = evaluate(['SphericalHarmonicY', 1, 1, ['Divide', 'Pi', 2], 'phi']);
    expect(y11.has('Sin')).toBe(false);
  });

  test('a large order, where sinᵐθ is not a double', () => {
    // sin¹⁰⁸⁰(π/6) = 2⁻¹⁰⁸⁰; the value is 6.67e-12
    const theta = new BigDecimal(Math.PI / 6);
    for (const [l, m] of [
      [2000, 1080],
      [3000, 1100],
    ]) {
      const v = N(['SphericalHarmonicY', l, m, Math.PI / 6, 0]).re;
      const [w] = bigSphericalHarmonic(l, m, theta, BigDecimal.ZERO, 20)!;
      expect(v / w.toNumber()).toBeCloseTo(1, 9);
    }
  });

  test('a complex angle: Yₗˡ(π/2, φ) = (−1)ˡ/(2ˡ l!) √((2l+1)!/(4π)) e^(ilφ)', () => {
    // At l = 100 the normalization √(1/200!) is not a double
    const v = N(['SphericalHarmonicY', 100, 100, ['Divide', 'Pi', 2], ['Complex', 0, 0.01]]);
    const w = Math.exp(
      -100 * Math.LN2 -
        lnFactorial(100) +
        (lnFactorial(201) - Math.log(4 * Math.PI)) / 2 -
        1
    );
    expect(v.re / w).toBeCloseTo(1, 9);
    expect(v.im).toBeCloseTo(0, 12);
  });

  test('θ and φ are in radians in every angular unit', () => {
    const deg = new ComputeEngine();
    deg.angularUnit = 'deg';
    const y = deg.box(['SphericalHarmonicY', 2, 1, 'theta', 'phi']).evaluate();
    const v = y.subs({ theta: 0.7, phi: 0.3 }).N();
    const w = deg.box(['SphericalHarmonicY', 2, 1, 0.7, 0.3]).N();
    const modulus = Math.sqrt(15 / (8 * Math.PI)) * Math.sin(0.7) * Math.cos(0.7);
    expect(w.re).toBeCloseTo(-modulus * Math.cos(0.3), 14);
    expect(v.re).toBeCloseTo(w.re, 14);
    expect(v.im).toBeCloseTo(w.im, 14);
  });

  test('|m| > l is 0; a negative degree stays unevaluated', () => {
    expect(N(['SphericalHarmonicY', 2, 3, 0.7, 0.3]).re).toBe(0);
    expect(N(['SphericalHarmonicY', -1, 0, 0.7, 0.3]).re).toBeNaN();
  });
});
