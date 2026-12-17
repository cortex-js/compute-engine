import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import { executeEpsil, executeEpsilAsync } from '../../../src/epsil/execute-epsil';

describe.each(['sync', 'async'])('Derivative formulas (%s)', (mode) => {
  const evaluate = (expr: Expression) =>
    mode === 'async' ? expr.evaluateAsync() : expr.evaluate();

  async function run(source: string) {
    const ce = new ComputeEngine();
    const result = mode === 'async'
      ? await executeEpsilAsync(ce, source)
      : executeEpsil(ce, source);
    expect(result.diagnostics).toEqual([]);
    return result.value?.json;
  }

  test('read values only at explicit escapes before binding', async () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('a', 3);
    const d = async (body: Expression) =>
      (await evaluate(ce.box(['D', body, 'x']))).json;
    expect(await d(ce.symbol('x'))).toBe(1);
    expect(await d(ce.box(['Evaluate', 'x']))).toBe(0);
    const literal = ce.box(['D', ['Multiply', 'a', ['Power', 'x', 2]], 'x']);
    expect((await evaluate(literal)).json).toEqual(['Multiply', 2, 'a', 'x']);
    const read = ce.box(['D', ['Multiply', ['Evaluate', 'a'], ['Power', 'x', 2]], 'x']);
    expect((await evaluate(read)).json).toEqual(['Multiply', 6, 'x']);
    const invalid = ce.box(['D', 'x', ['Evaluate', 'x']]);
    expect((await evaluate(invalid)).operator).toBe('Error');
    const name = ce.box(['D', 'x', ['ReleaseHold', ['Hold', 'x']]]);
    expect((await evaluate(name)).json).toBe(1);
  });

  test('computed formulas, literal names and inferred variables', async () => {
    expect(await run(`
      let p = x^2
      (D(p,x), D(2*p,x), D(p), D(2*evaluate(p),x))
    `)).toEqual(['Tuple', 0, 0, 1, ['Multiply', 4, 'x']]);
    expect(await run('let n = 2\nD(x^3, [x, n])')).toEqual(['Multiply', 6, 'x']);
    expect(await run('const a = 3\nD(a*x,x)')).toBe('a');
    expect(await run('function f(v) { D(v,x) }\nf(x^2)')).toBe(0);
    expect(await run('function f(v) { D(evaluate(v),x) }\nf(x^2)'))
      .toEqual(['Multiply', 2, 'x']);
  });

  test('order zero returns the prepared formula without running it', async () => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    ce.assign('n', 0);
    for (const order of [0, 'n']) {
      const spec = ['List', 'x', order];
      expect((await evaluate(ce.box(['D', 'a', spec]))).json).toBe('a');
      expect((await evaluate(ce.box(['D', ['Evaluate', 'a'], spec]))).json).toBe(3);
      expect((await evaluate(ce.box(['D', ['Random'], spec]))).json).toEqual(['Random']);
    }
  });

  test('splicing a derivative preserves its variables until release', async () => {
    const source = `let a = 3
      let x = 5
      let p = Hold(evaluate(D(a*x^2,x)))
    `;
    expect(await run(source + 'p')).toEqual(['Hold', ['Multiply', 2, 'a', 'x']]);
    expect(await run(source + 'D(ReleaseHold(p),x)')).toEqual(['Multiply', 2, 'a']);
    expect(await run(source + 'ReleaseHold(p)')).toBe(30);
  });

  test.each(['D', 'std::D'])('a pipe topic supplies a value to %s', async (head) => {
    expect(await run('x^3 |> ' + head + '(_, x)')).toEqual([
      'Multiply', 3, ['Power', 'x', 2],
    ]);
  });

  test('escape order survives folding and stops at an error', async () => {
    const ce = new ComputeEngine();
    const calls: number[] = [];
    const tick = ([n]: readonly Expression[]) => {
      calls.push(n.re);
      return n.re < 0 ? ce.error('failed-escape') : n;
    };
    ce.declare('Tick', {
      signature: '(integer) -> integer',
      pure: false,
      ...(mode === 'async'
        ? { evaluateAsync: async (args: readonly Expression[]) => tick(args) }
        : { evaluate: tick }),
    });
    const read = (n: number) => ['Evaluate', ['Tick', n]];
    const zero = ce.box(['D', ['Multiply', 0, read(1), read(2)], 'x']);
    expect(calls).toEqual([]);
    expect((await evaluate(zero)).json).toBe(0);
    const failed = ce.box(['D', ['Add', read(3), read(-1), read(4)], read(5)]);
    expect((await evaluate(failed)).operator).toBe('Error');
    const inert = ce.box(['D', ['Multiply', 'x', ['Tick', 6]], 'x']);
    expect((await evaluate(inert)).operator).toBe('D');
    expect(calls).toEqual([1, 2, 3, -1]);
  });
});
