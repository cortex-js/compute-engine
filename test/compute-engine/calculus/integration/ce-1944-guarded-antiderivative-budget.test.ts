/**
 * In compiled code, the antiderivative attempt of a definite integral gets a
 * budget of 20 steps when its integrand calls a user function or holds
 * `If`, `Which`, `ElementMax`, `ElementMin` or a `Sum` with a bound that is
 * not a number (CE-1944, `guardedIntegrand()` of `closed-form-integral.ts`).
 * Every other integral keeps the full budget, and so does `evaluate()`.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';

const lambda = (body: unknown, ...params: string[]) =>
  ['Function', body, ...params] as never;
const integral = (body: unknown, lower: unknown, upper: unknown) => [
  'Integrate',
  lambda(body, 'x'),
  ['Limits', 'x', lower, upper],
];

type Result = { success: boolean; code: string };

/** The step budget of each antiderivative attempt of `compile(e)`, with
 *  the code. */
function attempts(
  ce: ComputeEngine,
  e: unknown
): { steps: number[]; result: Result } {
  const steps: number[] = [];
  const original = ce._withBudget.bind(ce);
  const spy = jest.spyOn(ce, '_withBudget').mockImplementation(((
    budget: Parameters<ComputeEngine['_withBudget']>[0],
    body: () => unknown
  ) => {
    if (budget.label === 'compile:antiderivative')
      steps.push(budget.steps ?? NaN);
    return original(budget, body);
  }) as never);
  try {
    const result = compile(ce.expr(e as never), {
      to: 'javascript',
    } as never) as unknown as Result;
    return { steps, result };
  } finally {
    spy.mockRestore();
  }
}

describe('THE BUDGET OF THE ANTIDERIVATIVE ATTEMPT IN COMPILED CODE', () => {
  test.each([
    ['a call of a user function', ['f', 'x'], 20],
    ['an If', ['If', ['Less', 'x', 0.5], 'x', 1], 20],
    ['a Which', ['Which', ['Less', 'x', 0], 1, 'True', 'x'], 20],
    ['an ElementMax', ['ElementMax', 0, 'x'], 20],
    ['an ElementMin', ['ElementMin', 1, 'x'], 20],
    [
      'a Sum with a symbolic bound',
      ['Sum', ['Power', 'x', 'k'], ['Limits', 'k', 1, 'N']],
      20,
    ],
    [
      'a Sum with numeric bounds',
      ['Sum', ['Power', 'x', 'k'], ['Limits', 'k', 1, 3]],
      300_000,
    ],
    ['elementary functions only', ['Multiply', 'x', ['Sin', 'x']], 300_000],
  ])('an integrand with %s', (_, body, budget) => {
    const ce = new ComputeEngine();
    ce.declare('N', 'integer');
    ce.assign('f', ce.expr(lambda(['Multiply', 'x', ['Sin', 'x']], 'x')));
    expect(attempts(ce, integral(body, 0, 1)).steps).toEqual([budget]);
  });

  test('a user function with a short search keeps its closed form', () => {
    // ∫₀^π x sin x dx = π: the search spends 2 steps.
    const ce = new ComputeEngine();
    ce.assign('f', ce.expr(lambda(['Multiply', 'x', ['Sin', 'x']], 'x')));
    const { result } = attempts(ce, integral(['f', 'x'], 0, 'Pi'));
    expect(result.success).toBe(true);
    expect(result.code).toBe('3.141592653589793');
  });

  test('a closed form that needs more steps compiles to quadrature; evaluate() finds it', () => {
    // ∫₀¹ arctan x dx = π/4 − ln(2)/2: the search spends 37 steps.
    const ce = new ComputeEngine();
    ce.assign('f', ce.expr(lambda(['Arctan', 'x'], 'x')));
    const e = integral(['f', 'x'], 0, 1);
    const { result } = attempts(ce, e);
    expect(result.success).toBe(true);
    expect(result.code).toContain('irIntegrate');
    const value = Math.PI / 4 - Math.log(2) / 2;
    const run = (
      compile(ce.expr(e as never)) as unknown as { run: () => number }
    ).run;
    expect(run()).toBeCloseTo(value, 12);
    const exact = ce.expr(e as never).evaluate();
    expect(exact.has('Integrate')).toBe(false);
    expect(exact.N().re).toBeCloseTo(value, 12);
  });
});
