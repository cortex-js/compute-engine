import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compile';

/** An engine with `f_1(x) = x + 1` and `f_k(x) = f_{k-1}(x) + 1`, up to
 * `depth`, each declared with a result that is not known. */
function engineWithChain(depth: number) {
  const ce = new ComputeEngine();
  ce.declare('P', 'real');
  for (let k = 1; k <= depth; k++)
    ce.declare(`f_${k}`, '(x: broadcastable<number>) -> unknown');
  for (let k = 1; k <= depth; k++)
    ce.assign(
      `f_${k}`,
      ce.box([
        'Function',
        ['Block', ['Add', k > 1 ? [`f_${k - 1}`, 'x'] : 'x', 1]],
        ['Typed', 'x', "'broadcastable<number>'"],
      ])
    );
  return ce;
}

/** The number of expressions that a compilation makes with `ce.function()`,
 * and the value of the compiled code at `P = 0.5`. */
function compileIntegral(depth: number, derivative: boolean) {
  const ce = engineWithChain(depth);
  const integral = [
    'Integrate',
    ['Function', ['Block', [`f_${depth}`, ['Add', 'P', 't']]], 't'],
    ['Limits', 't', 0, derivative ? 'P' : 1],
  ];
  const expr = ce.box(
    (derivative ? ['D', integral, 'P'] : integral) as Parameters<
      typeof ce.box
    >[0]
  );
  const spy = jest.spyOn(ce, 'function');
  try {
    const compiled = compile(expr, { fallback: false });
    const calls = spy.mock.calls.length;
    return { calls, value: compiled.run({ P: 0.5 }) as number };
  } finally {
    spy.mockRestore();
  }
}

describe('the integral of a chain of calls (CE-5516)', () => {
  // The signature of each function is derived once. Without that, the count
  // is multiplied by about 16 at each level.
  test.each([
    ['the integral', false, 4],
    ['the derivative of the integral', true, 4.5],
  ])(
    '%s: the work grows linearly with the length',
    (_, derivative, expected) => {
      const two = compileIntegral(2, derivative);
      const three = compileIntegral(3, derivative);
      expect(three.value).toBeCloseTo(expected, 10);
      expect(three.calls).toBeLessThan(2 * two.calls);
      expect(three.calls).toBeLessThan(1000);
    }
  );
});

describe('the search of a closed form', () => {
  test('leaves no type of its own in the signature of a function', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.box(['Function', ['Erf', ['Add', 'x', 't']], 't']));
    const before = ce.box('g').type.toString();
    compile(
      ce.box([
        'Integrate',
        ['Function', ['Exp', ['Negate', ['Square', 't']]], 't'],
        ['Limits', 't', 0, ['g', 'x']],
      ]),
      { fallback: false }
    );
    expect(ce.box('g').type.toString()).toBe(before);
    expect(ce.symbol('x').type.isUnknown).toBe(true);
  });
});
