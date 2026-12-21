/**
 * `Gamma(a, z0, z1) = Γ(a, z0) - Γ(a, z1)` and
 * `GammaRegularized(a, z0, z1) = Q(a, z0) - Q(a, z1)` (DLMF 8.2.3) at exact
 * operands: the call evaluates exactly where both two-operand terms do, also
 * when a term is a closed form and not a number (`Q(2, 1) = 2/e`).
 */

import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

const ce = new ComputeEngine();

const R = (p: number, q: number): MathJsonExpression => ['Rational', p, q];

describe('the generalized incomplete gamma function at exact operands', () => {
  test('GammaRegularized(2, 1, 3) is the difference of its terms (CE-1851)', () => {
    const call = ce.expr(['GammaRegularized', 2, 1, 3]).evaluate();
    const difference = ce
      .expr([
        'Subtract',
        ['GammaRegularized', 2, 1],
        ['GammaRegularized', 2, 3],
      ])
      .evaluate();
    expect(call.toString()).toBe('-4 / e^3 + 2 / e');
    expect(call.isSame(difference)).toBe(true);
  });

  test('Gamma(2, 1, 3) = 2/e - 4/e^3 (DLMF 8.4.7 at a = 2)', () => {
    const v = ce.expr(['Gamma', 2, 1, 3]).evaluate();
    expect(v.toString()).toBe('-4 / e^3 + 2 / e');
    expect(v.N().re).toBeCloseTo(2 / Math.E - 4 / Math.E ** 3, 14);
  });

  test('GammaRegularized(1/2, 1, 4) = erfc(1) - erfc(2) (CE-3029)', () => {
    const v = ce.expr(['GammaRegularized', R(1, 2), 1, 4]).evaluate();
    expect(v.toString()).toBe('-Erfc(2) + Erfc(1)');
    // mpmath: gammainc(0.5, 1, 4, regularized=True)
    expect(v.N().re).toBeCloseTo(0.152621472069238, 14);
  });

  test('a lower endpoint of 0 is the lower incomplete gamma', () => {
    expect(ce.expr(['Gamma', 2, 0, 1]).evaluate().toString()).toBe('1 - 2 / e');
    expect(
      ce
        .expr(['GammaRegularized', 2, 0, 'PositiveInfinity'])
        .evaluate()
        .toString()
    ).toBe('1');
  });

  test('a term that stays a call keeps the call unevaluated', () => {
    // Q(1/3, 1) has no closed form: it stays `GammaRegularized(1/3, 1)`.
    expect(
      ce.expr(['GammaRegularized', R(1, 3), 1, 4]).evaluate().operator
    ).toBe('GammaRegularized');
    // Γ(0, 1) stays a call.
    expect(ce.expr(['Gamma', 0, 1, 2]).evaluate().operator).toBe('Gamma');
  });

  test('a symbolic operand keeps the call unevaluated', () => {
    expect(ce.expr(['GammaRegularized', 2, 'x', 3]).evaluate().operator).toBe(
      'GammaRegularized'
    );
    expect(ce.expr(['Gamma', 'a', 1, 2]).evaluate().operator).toBe('Gamma');
  });

  test('the same endpoint twice is 0', () => {
    expect(ce.expr(['Gamma', 3, 1, 1]).evaluate().toString()).toBe('0');
  });

  test('N() is unchanged', () => {
    expect(ce.expr(['GammaRegularized', 2, 1, 3]).N().re).toBeCloseTo(
      0.536610608871428871,
      15
    );
  });
});
