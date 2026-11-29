import { ComputeEngine } from '../../src/compute-engine';
import { loadIntegrationRules } from '../../src/compute-engine/rubi/loader';
import type { Expression } from '../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../src/math-json/types';

// CE-2014: `Integrate` simplifies the result of an indefinite integral. With
// the Rubi rules, the antiderivative of (a + b sin(e+fx))^m (c + d sin(e+fx))
// (A + C sin²(e+fx)) (casbench bench H, integration.rubi_4_1_4_2_r4) is found
// in about 1 s, and its simplification took 2.6 million steps (400 s). The
// simplification now has a budget of its own, and a result whose
// simplification spends it is returned as the rules gave it.

const ce = new ComputeEngine();
ce.declare('e', 'real');
loadIntegrationRules(ce);

const S: MathJsonExpression = ['Sin', ['Add', 'e', ['Multiply', 'f', 'x']]];
const integrand = ce.expr([
  'Multiply',
  ['Power', ['Add', 'a', ['Multiply', 'b', S]], 'm'],
  ['Add', 'c', ['Multiply', 'd', S]],
  ['Add', 'A', ['Multiply', 'C', ['Power', S, 2]]],
]);

const values: Record<string, number> = {
  a: 2.3,
  b: 0.7,
  c: 1.9,
  d: 0.4,
  e: 0.3,
  f: 1.1,
  m: 0.6,
  A: 1.3,
  C: 0.5,
};

function valueAt(expr: Expression, x: number): number {
  return expr.subs({ ...values, x }).N().re;
}

describe('CE-2014: the simplification of an indefinite integral is bounded', () => {
  test('the integral ends within a step budget and is an antiderivative', () => {
    // Without the budget of the simplification, this budget is spent.
    const F = ce.withStepBudget({ steps: 1_000_000, label: 'test' }, () =>
      ce.expr(['Integrate', integrand, 'x']).evaluate()
    );
    expect(F.has('Integrate')).toBe(false);
    const h = 1e-5;
    for (const x of [0.2, 0.9, 1.7]) {
      const derivative = (valueAt(F, x + h) - valueAt(F, x - h)) / (2 * h);
      expect(derivative).toBeCloseTo(valueAt(integrand, x), 6);
    }
  }, 120_000);
});
