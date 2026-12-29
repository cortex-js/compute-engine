import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';

describe.each(['sync', 'async'])('Limit formulas (%s)', (mode) => {
  const evaluate = (e: Expression) =>
    mode === 'async' ? e.evaluateAsync() : e.evaluate();

  test('a coefficient has its value, also when it supplies the point', async () => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    const limit = ce.box(['Limit', ['Multiply', 'a', 'x'], 'x', 'a']);
    expect((await evaluate(limit)).json).toBe(9);
    const read = ce.box([
      'Limit',
      ['Multiply', ['Evaluate', 'a'], 'x'],
      'x',
      'a',
    ]);
    expect((await evaluate(read)).json).toBe(9);
  });

  test('the value of a coefficient is exact', async () => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    const limit = ce.box(['Limit', ['Multiply', ['Sin', 'a'], 'x'], 'x', 2]);
    expect((await evaluate(limit)).json).toEqual(['Multiply', 2, ['Sin', 3]]);
  });

  test('a held limit shows the request and waits until release', async () => {
    const ce = new ComputeEngine();
    ce.assign('p', ce.box(['Power', 'x', 2]));
    const held = await evaluate(
      ce.box(['Hold', ['Limit', ['Evaluate', 'p'], 'x', 2]])
    );
    expect(held.toString()).toBe('Hold(Limit(Evaluate(p), x, 2))');
    expect((await evaluate(ce.box(['ReleaseHold', held]))).json).toBe(4);
  });

  test('splice a stored formula and compute a name before binding', async () => {
    const ce = new ComputeEngine();
    ce.assign('p', ce.box(['Hold', ['Power', 'x', 2]]));
    ce.assign('x', 5);
    const value = ce.box([
      'Limit',
      ['ReleaseHold', 'p'],
      ['To', ['ReleaseHold', ['Hold', 'x']], 3],
    ]);
    expect((await evaluate(value)).json).toBe(9);
    const bad = ce.box(['Limit', 'x', ['Evaluate', 'x'], 3]);
    expect((await evaluate(bad)).operator).toBe('Error');
  });

  test('a supplied function already names its variable', async () => {
    const ce = new ComputeEngine();
    ce.assign('a', 0);
    const fn = ['Function', ['Divide', 1, 'x'], 'x'];
    for (const body of [fn, ['ReleaseHold', ['Hold', fn]], ['Evaluate', fn]]) {
      const limit = ce.box(['Limit', body, ['Evaluate', 'a'], 1]);
      expect((await evaluate(limit)).json).toBe('PositiveInfinity');
    }
  });

  test('the formula, the point and the direction are evaluated once', async () => {
    const ce = new ComputeEngine();
    const calls: number[] = [];
    const tick = ([x]: readonly Expression[]) => {
      calls.push(x.re);
      return x.re < 0 ? ce.error('failed-request') : x;
    };
    ce.declare('Tick', {
      signature: '(integer) -> integer',
      pure: false,
      ...(mode === 'async'
        ? { evaluateAsync: async (args: readonly Expression[]) => tick(args) }
        : { evaluate: tick }),
    });
    const request = (n: number) => ['Evaluate', ['Tick', n]];
    const limit = ce.box([
      'Limit',
      ['Multiply', request(2), 'x'],
      'x',
      ['Tick', 3],
      ['Tick', 1],
    ]);
    expect(calls).toEqual([]);
    expect((await evaluate(limit)).json).toBe(6);
    expect(calls).toEqual([2, 3, 1]);
    const failed = ce.box([
      'Limit',
      ['Multiply', 0, request(-1)],
      'x',
      ['Tick', 4],
    ]);
    // Limitation: `0 * f()` is 0 before a call that is awaited runs.
    expect((await evaluate(failed)).operator).toBe(
      mode === 'async' ? 'Integer' : 'Error'
    );
    const inert = ce.box(['Limit', 'Tick', 1]);
    expect((await evaluate(inert)).operator).toBe('Limit');
    expect(calls).toEqual([2, 3, 1, ...(mode === 'async' ? [4] : [-1])]);
  });
});
