import { ComputeEngine } from '../../../../../src/compute-engine';
import { loadIntegrationRules } from '../../../../../src/compute-engine/rubi/loader';
import type { Expression } from '../../../../../src/compute-engine/global-types';

// CE-2390: with the Rubi rules, the integral of √(a + b·x)/√(1 + x²) was the
// negative of an antiderivative when a > b, and with it every integral that
// the substitution u = sinh(x) reduces to it. Rule 1.1.2.7 #64 factors
// 1 + x² over the complex numbers, 1.1.1.3 #43 normalizes the integrand and
// #42 returns two roots, Rt[−(b·e − a·f)/d, 2] and Rt[−(b·c − a·d)/d, 2], of
// one value (−2i·b/(a − i·b) here) that reach `Rt` in two forms. `RtAux`
// split one of them over its complex factors, which is the other branch of
// the root when a > b. An even root is taken whole when a factor holds a
// non-real number. The check compares a central difference of the answer
// with the integrand on each side of a = b.

const ce = new ComputeEngine();
loadIntegrationRules(ce);

const PARAMETERS: Record<string, number>[] = [
  { a: 0.41, b: 0.94, A: 1.4, B: 0.9 },
  { a: 1.7, b: 0.6, A: 1.4, B: 0.9 },
  { a: 3, b: 0.94, A: 1.4, B: 0.9 },
];

function valueAt(
  e: Expression,
  values: Record<string, number>,
  x: number
): [re: number, im: number] {
  const v = e.subs({ ...values, x }).N();
  return [v.re, v.im];
}

// An elliptic antiderivative can differ from a real one by an imaginary
// constant, so the check is on the derivative of the complex value: its real
// part is the integrand and its imaginary part is 0.
function checkAntiderivative(latex: string): void {
  const integrand = ce.parse(latex);
  const F = ce.expr(['Integrate', integrand.json, 'x']).evaluate();
  expect(F.has('Integrate')).toBe(false);
  const step = 1e-5;
  for (const values of PARAMETERS) {
    for (const x of [0.21, 0.57, -0.3]) {
      const [reAbove, imAbove] = valueAt(F, values, x + step);
      const [reBelow, imBelow] = valueAt(F, values, x - step);
      const [expected, expectedIm] = valueAt(integrand, values, x);
      expect(expectedIm).toBe(0);
      const tolerance = 1e-6 * Math.max(1, Math.abs(expected));
      expect(
        Math.abs((reAbove - reBelow) / (2 * step) - expected)
      ).toBeLessThan(tolerance);
      expect(Math.abs((imAbove - imBelow) / (2 * step))).toBeLessThan(
        tolerance
      );
    }
  }
}

describe('CE-2390: a root over complex factors is not split', () => {
  test('√(a+bx)/√(1+x²)', () =>
    checkAntiderivative('\\frac{\\sqrt{a+bx}}{\\sqrt{1+x^2}}'));
  test('√(a+b·sinh x)', () => checkAntiderivative('\\sqrt{a+b\\sinh(x)}'));
  test('sinh x/√(a+b·sinh x)', () =>
    checkAntiderivative('\\frac{\\sinh(x)}{\\sqrt{a+b\\sinh(x)}}'));
  test('casbench bench F 485', () =>
    checkAntiderivative('\\frac{A+B\\sinh(x)}{\\sqrt{a+b\\sinh(x)}}'));
});
