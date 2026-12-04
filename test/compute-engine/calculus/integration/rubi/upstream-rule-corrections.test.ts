import { ComputeEngine } from '../../../../../src/compute-engine';
import { loadIntegrationRules } from '../../../../../src/compute-engine/rubi/loader';
import type { Expression } from '../../../../../src/compute-engine/global-types';

// Each integral below came out with an antiderivative whose derivative is not
// the integrand, from a slip in the Rubi 4.17.3.0 source or in its port:
// - 4.3.9 #25 (substitution u = cot) had the sign of #26 (u = tan);
// - 4.3.9 #10 matched cos^m·(a+b·cotⁿ+c·tan²ⁿ) and integrated
//   cos^m·(a+b·cotⁿ+c·cot²ⁿ);
// - 1.1.2.6 #13/#14 wrote f/e² where f/g² is the coefficient;
// - 5.3.2 #21/#22 wrote arctan(c·x) (arccot) where the pattern has c·xⁿ;
// - `rtAuxBody` read Rubi's `1/RtAux[-w^k]` as `1/RtAux[(-w)^k]`, so
//   Rt[-1/c², 2] gave the real 1/c instead of an imaginary root.
// The check compares a central difference of the answer with the integrand,
// with numeric values for the parameters.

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
  m: 2.5,
  n: 1.5,
  q: 1.2,
  A: 1.4,
  B: 0.9,
};

function valueAt(e: Expression, x: number): number {
  const v = e.subs({ ...values, x }).N();
  expect(v.im).toBeCloseTo(0, 8);
  return v.re;
}

function checkAntiderivative(latex: string): void {
  const integrand = ce.parse(latex);
  const F = ce.box(['Integrate', integrand.json, 'x']).evaluate();
  expect(F.has('Integrate')).toBe(false);
  const h = 1e-5;
  for (const x of [0.21, 0.43, 0.71]) {
    const derivative = (valueAt(F, x + h) - valueAt(F, x - h)) / (2 * h);
    const expected = valueAt(integrand, x);
    expect(Math.abs(derivative - expected)).toBeLessThan(
      1e-6 * Math.max(1, Math.abs(expected))
    );
  }
}

describe('CE-1984: Rubi antiderivatives whose derivative is the integrand', () => {
  test('4.3.9 #25: a power of cot over a trinomial in tan', () =>
    checkAntiderivative(
      '\\frac{\\cot(d+kx)^2}{a+b\\tan(d+kx)^2+c\\tan(d+kx)^4}'
    ));
  test('4.3.9 #26: a power of tan over a trinomial in cot', () =>
    checkAntiderivative(
      '\\frac{\\tan(d+kx)^2}{a+b\\cot(d+kx)^2+c\\cot(d+kx)^4}'
    ));
  test('4.3.9 #10: cos^m with a trinomial in cot', () =>
    checkAntiderivative('\\cos(d+kx)^3(a+b\\cot(d+kx)^2+c\\cot(d+kx)^4)'));
  test('4.3.9 #10: a trinomial that mixes cot and tan is not integrated as one in cot', () => {
    const latex = '\\cos(d+kx)^3(a+b\\cot(d+kx)^2+c\\tan(d+kx)^4)';
    const F = ce.box(['Integrate', ce.parse(latex).json, 'x']).evaluate();
    if (!F.has('Integrate')) checkAntiderivative(latex);
  });
  test('1.1.2.6 #13: (k x)^m (A+B x²)/((a+b x²)(c+d x²))', () =>
    checkAntiderivative('\\frac{(kx)^m(A+Bx^2)}{(a+bx^2)(c+dx^2)}'));
  test('1.1.2.6 #14: (k x)^m (A+B x²)²/((a+b x²)(c+d x²))', () =>
    checkAntiderivative('\\frac{(kx)^m(A+Bx^2)^2}{(a+bx^2)(c+dx^2)}'));
  test('5.3.2 #21: (d x)^m (a+b arctan(c xⁿ))', () =>
    checkAntiderivative('(dx)^m(a+b\\arctan(cx^n))'));
  test('5.3.2 #22: (d x)^m (a+b arccot(c xⁿ))', () =>
    checkAntiderivative('(dx)^m(a+b\\operatorname{arccot}(cx^n))'));
  test('Rt[-a/b, 2] with a > 0, b > 0: (d+k x)^q (a+b arctan(c x))', () =>
    checkAntiderivative('(d+kx)^q(a+b\\arctan(cx))'));
});
