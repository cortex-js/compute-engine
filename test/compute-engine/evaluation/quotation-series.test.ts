import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import {
  executeEpsil,
  executeEpsilAsync,
} from '../../../src/epsil/execute-epsil';

describe.each(['sync', 'async'])('Series quotation (%s)', (mode) => {
  const evaluate = (expr: Expression) =>
    mode === 'async' ? expr.evaluateAsync() : expr.evaluate();

  async function epsil(source: string) {
    const ce = new ComputeEngine();
    const result =
      mode === 'async'
        ? await executeEpsilAsync(ce, source)
        : executeEpsil(ce, source);
    return result.value?.json;
  }

  test('a stored formula and a variable that is named', async () => {
    const run = (body: string) => epsil('let p=x^2\n' + body);
    // `p` alone is the name of a function, and its value is not one.
    expect(((await run('series(p)')) as unknown[])[0]).toBe('Error');
    expect(await run('series(p,x,0,1)')).toEqual(['BigO', ['Power', 'x', 2]]);
    expect(await run('series(evaluate(p))')).toEqual([
      'Function',
      ['Block', ['Power', 'x', 2]],
      'x',
    ]);
    expect(await run('series(evaluate(p),x,0,1)')).toEqual([
      'BigO',
      ['Power', 'x', 2],
    ]);
    expect(await run('series(2*p,x)')).toEqual([
      'Multiply',
      2,
      ['Power', 'x', 2],
    ]);
  });

  test('a held formula and name can both be spliced', async () => {
    expect(
      await epsil(
        'let p=Hold(x^2)\nlet u=Hold(x)\nlet x=3\n' +
          'series(ReleaseHold(p),ReleaseHold(u),0,1)'
      )
    ).toEqual(['BigO', 9]);
    expect(await epsil('let u=x\nseries(x^2,u,0,1)')).toEqual([
      'Power',
      'x',
      2,
    ]);
    expect(await epsil('let u=x\nseries(x^2,evaluate(u),0,1)')).toEqual([
      'BigO',
      ['Power', 'x', 2],
    ]);
  });

  test('a name can give a coefficient and the point', async () => {
    expect(await epsil('let a=2\nseries(a*x^2,x,a,1)')).toEqual([
      'Add',
      ['Multiply', 8, ['Add', 'x', -2]],
      ['BigO', ['Power', ['Add', 'x', -2], 2]],
      8,
    ]);
  });

  test('the point and the order are ordinary arguments', async () => {
    const ce = new ComputeEngine();
    ce.assign('x', 2);
    const run = async (point: Expression) =>
      (await evaluate(ce.box(['Series', ['Sin', 'x'], 'x', point, point])))
        .json;
    expect(await run(ce.symbol('x'))).toEqual(await run(ce.number(2)));
    expect(await run(ce.box(['Add', 'x', 1]))).toEqual(await run(ce.number(3)));
    // The series of `x^2` at 2, taken at `x = 2`.
    expect(await epsil('let x=2\nseries(x^2,x,x,x)')).toBe(4);
    expect(await epsil('function f(x) { series(x^3,x,x-1,x) }\nf(2)')).toEqual([
      'Add',
      7,
      ['BigO', 1],
    ]);
  });

  test('a coefficient supplied by a parameter is inserted', async () => {
    const run = (body: string) =>
      epsil('function f(t) { Hold(evaluate(series(' + body + ',x))) }\nf(3)');
    expect(await run('t*x')).toEqual(['Hold', ['Multiply', 3, 'x']]);
    expect(await run('evaluate(t)*x')).toEqual(['Hold', ['Multiply', 3, 'x']]);
  });

  test('the formula, the point and the order run once, in order', async () => {
    const ce = new ComputeEngine();
    const calls: number[] = [];
    const tick = ([arg]: readonly Expression[]) => {
      calls.push(arg.re);
      return arg;
    };
    ce.declare('Tick', {
      signature: '(integer) -> integer',
      pure: false,
      ...(mode === 'async'
        ? { evaluateAsync: async (args: readonly Expression[]) => tick(args) }
        : { evaluate: tick }),
    });
    for (const tick of [
      ['Tick', 2],
      ['Evaluate', ['Tick', 2]],
    ] as never[]) {
      calls.length = 0;
      const series = ce.box([
        'Series',
        ['Multiply', tick, 'x'],
        'x',
        ['Tick', 0],
        ['Tick', 3],
      ]);
      expect(calls).toEqual([]);
      expect((await evaluate(series)).json).toEqual(['Multiply', 2, 'x']);
      expect(calls).toEqual([2, 0, 3]);
    }
    const invalid = ce.box([
      'Series',
      'x',
      ['Evaluate', ['Tick', 4]],
      ['Tick', 5],
      ['Tick', 6],
    ]);
    expect((await evaluate(invalid)).operator).toBe('Error');
    expect(calls).toEqual([2, 0, 3, 4]);
  });

  test('a declined point or order is not retried by coefficient calculations', async () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('Decline', {
      signature: '() -> integer',
      pure: false,
      evaluate: () => {
        calls++;
        return undefined;
      },
    });
    const point = ce.box(['Series', ['Sin', 'x'], 'x', ['Decline'], 3]);
    const order = ce.box(['Series', ['Sin', 'x'], 'x', 0, ['Decline']]);
    expect((await evaluate(point)).operator).toBe('Series');
    expect(calls).toBe(1);
    expect((await evaluate(order)).operator).toBe('Series');
    expect(calls).toBe(2);
  });
});
