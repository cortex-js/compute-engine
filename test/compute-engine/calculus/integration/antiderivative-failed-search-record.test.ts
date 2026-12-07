/**
 * An integral whose antiderivative search ended without a closed form is
 * not searched again in the same engine state (CE-1944,
 * `failedAntiderivatives` of `closed-form-integral.ts`). The witness is the
 * Tycho corpus row `neyret/jejjp1xikd`: its search costs about half a
 * second and finds nothing, and the row compiles once per target.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';

const fn = (body: unknown, ...params: unknown[]) => [
  'Function',
  ['Block', body],
  ...params,
];

function witness(ce: ComputeEngine) {
  ce.pushScope();
  const declare = (name: string, type: string, value?: unknown) => {
    ce.declare(name, { type, inferred: false, constant: false } as never);
    if (value !== undefined) ce.assign(name, ce.box(value as never));
  };
  declare('x', 'real');
  declare('t', 'real');
  declare(
    'K',
    '(x: number) -> number',
    fn(
      [
        'If',
        ['LessEqual', ['Abs', 'x'], 1],
        ['Add', ['Multiply', 0.5, ['Cos', ['Multiply', 3.14, 'x']]], 0.5],
      ],
      ['Typed', 'x', "'number'"]
    )
  );
  declare(
    's',
    '(x: unknown) -> number',
    fn(
      [
        'Multiply',
        [
          'Add',
          [
            'Multiply',
            0.5,
            ['Cos', ['Multiply', 3.14, ['Add', ['Negate', 't'], 'x']]],
          ],
          0.5,
        ],
        ['K', 'x'],
      ],
      'x'
    )
  );
  return ce.box([
    'Divide',
    ['s', 'x'],
    ['Integrate', fn(['s', 'x'], 'x'), ['Limits', 'x', -1, 1]],
  ] as never);
}

const JS = { to: 'javascript', inputs: { x: 'real', t: 'real' } };
const IV = { to: 'interval-js', symbolic: ['x', 't'] };

type Result = { success: boolean; code: string };
const run = (e: unknown, options: object) =>
  compile(e as never, options as never) as unknown as Result;

/** Count the antiderivative searches that `f` runs in `ce`. */
function searches(ce: ComputeEngine, f: () => void): number {
  let count = 0;
  const original = ce._withBudget.bind(ce);
  const spy = jest.spyOn(ce, '_withBudget').mockImplementation(((
    budget: Parameters<ComputeEngine['_withBudget']>[0],
    body: () => unknown
  ) => {
    if (budget.label === 'compile:antiderivative') count += 1;
    return original(budget, body);
  }) as never);
  try {
    f();
  } finally {
    spy.mockRestore();
  }
  return count;
}

describe('A SEARCH THAT ENDED WITHOUT A CLOSED FORM', () => {
  test('is not run again for the second target, and the code is the same', () => {
    const ce = new ComputeEngine();
    const e = witness(ce);
    let js!: Result;
    let iv!: Result;
    expect(searches(ce, () => (js = run(e, JS)))).toBe(1);
    expect(js.success).toBe(true);
    expect(searches(ce, () => (iv = run(e, IV)))).toBe(0);
    expect(searches(ce, () => run(e, JS))).toBe(0);

    // The interval code of an engine where that target searches.
    const fresh = new ComputeEngine();
    expect(run(witness(fresh), IV).code).toBe(iv.code);
  });

  test('is not recorded when a deadline of the caller cut it short', () => {
    // The product of the two cosines of the witness, written without its
    // user functions: its search has the full step budget (CE-1944), and it
    // runs for longer than the caller's deadline.
    const ce = new ComputeEngine();
    witness(ce);
    const e = ce.box([
      'Integrate',
      fn(
        [
          'Multiply',
          ['Cos', ['Multiply', 3.14, 'x']],
          ['Cos', ['Multiply', 3.14, ['Add', ['Negate', 't'], 'x']]],
        ],
        'x'
      ),
      ['Limits', 'x', -1, 1],
    ] as never);
    expect(
      searches(ce, () => {
        try {
          ce.withTimeLimit(50, () => run(e, JS));
        } catch {
          // The caller's deadline may end the compile itself.
        }
      })
    ).toBe(1);
    expect(searches(ce, () => run(e, JS))).toBe(1);
  });

  test('is run again after an assignment', () => {
    const ce = new ComputeEngine();
    const e = witness(ce);
    expect(searches(ce, () => run(e, JS))).toBe(1);
    ce.assign('t', 0.25);
    expect(searches(ce, () => run(e, JS))).toBe(1);
  });
});
