import { ComputeEngine } from '../../../../src/compute-engine';
import { loadIntegrationRules } from '../../../../src/compute-engine/rubi/loader';
import type { Expression } from '../../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../../src/math-json/types';

// CE-2014: `Integrate` simplifies the result of an indefinite integral. With
// the Rubi rules, the antiderivative of (a + b sin(e+fx))^m (c + d sin(e+fx))
// (A + C sin²(e+fx)) (casbench bench H, integration.rubi_4_1_4_2_r4) is found
// in about 1 s. The simplification has a budget of its own, and a result
// whose simplification spends it is returned as the rules gave it. This
// antiderivative spent that budget when the simplification of a node
// simplified its operands again on each pass (2.6 million steps, 400 s). It
// is now simplified within the budget (CE-2030), so the first test checks
// its number of steps. The second test spends the budget with an
// antiderivative that has a long list in a constant factor: each element of
// a list is one step.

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
    const budget = 1_000_000;
    const [F, steps] = ce.withStepBudget({ steps: budget, label: 'test' }, () => {
      const result = ce.expr(['Integrate', integrand, 'x']).evaluate();
      return [result, budget - ce.stepsLeft!] as const;
    });
    expect(F.has('Integrate')).toBe(false);
    // CE-2030: the simplification of this antiderivative takes about 2,200
    // steps, so it ends within its budget and the integral takes about
    // 12,400 steps. When the simplification spent its budget of 50,000
    // steps, the integral took more than 61,000.
    expect(steps).toBeLessThan(30_000);
    const h = 1e-5;
    for (const x of [0.2, 0.9, 1.7]) {
      const derivative = (valueAt(F, x + h) - valueAt(F, x - h)) / (2 * h);
      expect(derivative).toBeCloseTo(valueAt(integrand, x), 6);
    }
  }, 120_000);

  test('a result whose simplification spends the budget is returned as the rules gave it', () => {
    // ∫ x (sin²u + cos²u) dx with u = g(1, 2, …, n), a call of an unknown
    // function of a list. The simplification of the antiderivative gives
    // x²/2, after one step for each element of the list.
    const engine = new ComputeEngine();
    const antiderivative = (n: number) => {
      const u: MathJsonExpression = [
        'g',
        ['List', ...Array.from({ length: n }, (_, i) => i + 1)],
      ];
      return engine
        .expr([
          'Integrate',
          ['Multiply', 'x', ['Add', ['Power', ['Sin', u], 2], ['Power', ['Cos', u], 2]]],
          'x',
        ])
        .evaluate();
    };
    expect(antiderivative(10).json).toEqual([
      'Multiply',
      ['Rational', 1, 2],
      ['Power', 'x', 2],
    ]);
    // 60,000 elements are more than the 50,000 steps of the budget.
    const long = antiderivative(60_000);
    expect(long.has('Integrate')).toBe(false);
    expect(long.has('Sin')).toBe(true);
  }, 60_000);
});
