import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../../src/epsil';

// docs/SCOPING-MODEL.md, "Operators that expect a function": the operands after the
// formula are ordinary arguments, on the synchronous and on the asynchronous route.

describe('The operands of an operator with a named variable', () => {
  test('a coefficient with more digits than a double keeps them', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'let a = 1.00000000000000000001\nlimit(1/(a - x), x, 1)'
    );
    expect(value.N().re / 1e20).toBeCloseTo(1, 6);
  });

  test.each([
    ['another name', 'y', 'y'],
    ['no value', 'NaN', 'NaN'],
  ])('the point is evaluated once: a limit of %s', (_name, e, expected) => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('next', {
      signature: '() -> number',
      pure: false,
      evaluate: () => {
        calls += 1;
        return ce.number(3);
      },
    });
    const limit = ce.box(['Limit', e, 'x', ['next']]);
    expect(limit.evaluate().toString()).toBe(expected);
    expect(calls).toBe(1);
  });

  test('an error in the point of a limit is the result', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'limit(y, x, error("no point"))'
    );
    expect(value.operator).toBe('Error');
  });

  test('a bound of a later limit is awaited', async () => {
    const ce = new ComputeEngine();
    ce.declare('height', {
      signature: '() -> number',
      evaluateAsync: async () => ce.number(2),
    });
    const area = (upper: any) =>
      ce.box([
        'Integrate',
        1,
        ['Limits', 'x', 0, 1],
        ['Limits', 'y', 0, upper],
      ]);
    expect((await area(['height']).evaluateAsync()).toString()).toBe('2');
    expect(
      (await area(['Multiply', 'x', ['height']]).evaluateAsync()).toString()
    ).toBe('1');
  });

  test('evaluate(…) in an integrand with several limits', async () => {
    const source = 'let G = x*y\nintegrate(evaluate(G), (x, 0, 1), (y, 0, 1))';
    const { value } = await executeEpsilAsync(new ComputeEngine(), source);
    expect(value.toString()).toBe('1/4');
    expect(executeEpsil(new ComputeEngine(), source).value.toString()).toBe(
      '1/4'
    );
  });
});

test('the type of a derivative has no range of the function', () => {
  const ce = new ComputeEngine();
  ce.assign('g', ce.box(['Function', ['Abs', 't'], ['Typed', 't', "'real'"]]));
  expect(
    ce
      .box(['Apply', ['D', 'g'], -2])
      .evaluate()
      .toString()
  ).toBe('-1');
  for (const f of [
    ['D', 'g'],
    ['Derivative', 'g'],
  ])
    expect(ce.box(f as any).type.toString()).toBe('(t: real) -> real');
});
