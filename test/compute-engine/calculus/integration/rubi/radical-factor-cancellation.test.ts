import { ComputeEngine } from '../../../../../src/compute-engine';
import { loadIntegrationRules } from '../../../../../src/compute-engine/rubi/loader';
import type { Expression } from '../../../../../src/compute-engine/global-types';

// CE-2018: with the Rubi rules, an integral of a product of three square
// roots of linear factors came out as the negative of an antiderivative when
// f·g − h·k < 0. Rule 1.1.1.3 #43 normalizes the integrand and #42 returns
// Rt[−f·(f·g − h·k)/(f·h), 2]. `Rt` puts its argument together and cancels
// common factors before `RtAux` splits the root over the factors, as
// Mathematica's `Together` does: without the cancellation of f, the root was
// split into √(f·g − h·k)·√(−f)/(√f·√h), the product of two imaginary roots.
// The check compares a central difference of the answer with the integrand,
// with numeric values for the parameters (here f·g − h·k = −0.16).

const ce = new ComputeEngine();
loadIntegrationRules(ce);

const values: Record<string, number> = {
  a: 1.7,
  b: 0.6,
  c: 2.3,
  d: 1.1,
  k: 0.7,
  f: 1.3,
  g: 0.9,
  h: 1.9,
  B: 0.9,
  C: 1.4,
};

function valueAt(e: Expression, x: number): [re: number, im: number] {
  const v = e.subs({ ...values, x }).N();
  return [v.re, v.im];
}

// An elliptic antiderivative can differ from a real one by an imaginary
// constant, so the check is on the derivative of the complex value: its real
// part is the integrand and its imaginary part is 0.
function checkAntiderivative(latex: string): void {
  const integrand = ce.parse(latex);
  const F = ce.box(['Integrate', integrand.json, 'x']).evaluate();
  expect(F.has('Integrate')).toBe(false);
  const step = 1e-5;
  for (const x of [0.21, 0.43, 0.71]) {
    const [reAbove, imAbove] = valueAt(F, x + step);
    const [reBelow, imBelow] = valueAt(F, x - step);
    const [expected, expectedIm] = valueAt(integrand, x);
    expect(expectedIm).toBe(0);
    const tolerance = 1e-6 * Math.max(1, Math.abs(expected));
    expect(Math.abs((reAbove - reBelow) / (2 * step) - expected)).toBeLessThan(
      tolerance
    );
    expect(Math.abs((imAbove - imBelow) / (2 * step))).toBeLessThan(tolerance);
  }
}

describe('CE-2018: a root that Rubi splits after the cancellation of a common factor', () => {
  test('√(c+dx)/(√(k+fx)·√(g+hx))', () =>
    checkAntiderivative('\\frac{\\sqrt{c+dx}}{\\sqrt{k+fx}\\sqrt{g+hx}}'));
  test('√(k+fx)·√(g+hx)/√(c+dx)', () =>
    checkAntiderivative('\\frac{\\sqrt{k+fx}\\sqrt{g+hx}}{\\sqrt{c+dx}}'));
  test('√(c+dx)·√(k+fx)·√(g+hx)', () =>
    checkAntiderivative('\\sqrt{c+dx}\\sqrt{k+fx}\\sqrt{g+hx}'));
  test('casbench bench F 56', () =>
    checkAntiderivative(
      '\\frac{abB-a^2C+b^2Bx+b^2Cx^2}{\\sqrt{c+dx}\\sqrt{k+fx}\\sqrt{g+hx}}'
    ));
  test('casbench bench H 539', () =>
    checkAntiderivative('\\sqrt{k+fx}\\sqrt{g+hx}(a+bx)\\sqrt{c+dx}'));
});
