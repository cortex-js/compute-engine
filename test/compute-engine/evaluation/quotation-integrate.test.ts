import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../src/math-json/types';
import {
  executeEpsil,
  executeEpsilAsync,
} from '../../../src/epsil/execute-epsil';

describe.each(['sync', 'async'])('Symbolic integration (%s)', (mode) => {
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

  test('a bare integrand and a coefficient both stay literal', async () => {
    const run = (body: string) => epsil('let p=x^2\n' + body);
    expect(await run('integrate(p,x)')).toEqual(['Multiply', 'p', 'x']);
    expect(await run('integrate(2*p,x)')).toEqual(['Multiply', 2, 'p', 'x']);
    expect(await run('integrate(evaluate(p),x)')).toEqual([
      'Multiply',
      ['Rational', 1, 3],
      ['Power', 'x', 3],
    ]);
    expect(await run('integrate(p,(0,1))')).toEqual(['Rational', 1, 2]);
  });

  test('a splice binds the variable without reading its assignment', async () => {
    expect(
      await epsil('let p=Hold(x^2)\nlet x=5\nintegrate(2*ReleaseHold(p),x)')
    ).toEqual(['Multiply', ['Rational', 2, 3], ['Power', 'x', 3]]);
  });

  test('a bound reads the value of a name left literal in the formula', async () => {
    const run = (body: string) => epsil('let a=3\nlet x=5\n' + body);
    expect(await run('integrate(a*x,(x,0,a))')).toEqual([
      'Multiply',
      ['Rational', 9, 2],
      'a',
    ]);
    expect(await run('integrate(evaluate(a)*x,(x,0,a))')).toEqual([
      'Rational',
      27,
      2,
    ]);
    expect(await run('integrate(a*x,(x,0,x))')).toEqual([
      'Multiply',
      ['Rational', 25, 2],
      'a',
    ]);
  });

  test('a computed name is resolved before the variable binds', async () => {
    expect(await epsil('let u=x\nintegrate(x,u)')).toEqual([
      'Multiply',
      'u',
      'x',
    ]);
    expect(await epsil('let u=x\nintegrate(x,(evaluate(u),0,2))')).toBe(2);
    expect(
      await epsil('let u=Hold(x)\nlet x=5\nintegrate(x,(ReleaseHold(u),0,2))')
    ).toBe(2);
  });

  test('a nested integral reads its own escapes and bounds in the caller', async () => {
    const run = (body: string) =>
      epsil('let a=3\nintegrate(' + body + ',(y,0,2))');
    expect(await run('integrate(evaluate(a)*x,(x,0,1))')).toBe(3);
    expect(await run('integrate(x,(x,0,a))')).toBe(9);
    expect(await run('integrate(a*x,(x,0,a))')).toEqual(['Multiply', 9, 'a']);
  });

  test('a user constant is a literal coefficient', async () => {
    expect(await epsil('const a=3\nintegrate(a*x,x)')).toEqual([
      'Multiply',
      ['Rational', 1, 2],
      'a',
      ['Power', 'x', 2],
    ]);
  });

  test('a parameter can supply a point after integration', async () => {
    expect(
      await epsil('function f(x) { Hold(evaluate(integrate(x,x))) }\nf(4)')
    ).toEqual(['Hold', 8]);
    expect(
      await epsil('function f(x) { Hold(evaluate(integrate(evaluate(x),x))) }\nf(4)')
    ).toEqual(['Hold', 16]);
  });

  test('a parameter used as a coefficient needs an explicit request', async () => {
    expect(
      await epsil('function f(a) { Hold(evaluate(integrate(a*x,x))) }\nf(4)')
    ).toEqual([
      'Hold',
      ['Multiply', ['Rational', 1, 2], 'a', ['Power', 'x', 2]],
    ]);
    expect(
      await epsil(
        'function f(a) { Hold(evaluate(integrate(evaluate(a)*x,x))) }\nf(4)'
      )
    ).toEqual(['Hold', ['Multiply', 2, ['Power', 'x', 2]]]);
  });

  function recorder() {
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
    return { ce, calls };
  }

  test('known effects are inert unless requested during construction', async () => {
    const { ce, calls } = recorder();
    const inert = ce.box(['Integrate', ['Multiply', ['Tick', 2], 'x'], 'x']);
    expect((await evaluate(inert)).operator).toBe('Integrate');
    const active = ce.box([
      'Integrate',
      ['Multiply', ['Evaluate', ['Tick', 2]], 'x'],
      'x',
    ]);
    expect(calls).toEqual([]);
    expect((await evaluate(active)).json).toEqual(['Power', 'x', 2]);
    expect(calls).toEqual([2]);
  });

  test('formula escapes precede the two bounds, each read once', async () => {
    const { ce, calls } = recorder();
    const integral = ce.box([
      'Integrate',
      ['Multiply', ['Evaluate', ['Tick', 2]], 'x'],
      ['Limits', 'x', ['Tick', 1], ['Tick', 3]],
    ]);
    expect(calls).toEqual([]);
    expect((await evaluate(integral)).json).toBe(8);
    expect(calls).toEqual([2, 1, 3]);
  });

  test('a derivative can supply a list without repeating its request', async () => {
    const { ce, calls } = recorder();
    const derivative: MathJsonExpression = [
      'D',
      [
        'Multiply',
        ['Power', 'x', 3],
        ['Evaluate', ['List', ['Tick', 1], ['Tick', 2]]],
      ],
      'x',
    ];
    const limits: MathJsonExpression = ['Limits', 'x', 0, 1];
    await evaluate(ce.box(['Integrate', ['Hold', derivative], limits]));
    expect(calls).toEqual([]);
    const value = await evaluate(ce.box(['Integrate', derivative, limits]));
    expect(value.json).toEqual(['List', 1, 2]);
    expect(calls).toEqual([1, 2]);
  });

  test('an unresolved derivative retains its prepared operands', async () => {
    const { ce, calls } = recorder();
    const integral = ce.box([
      'Integrate',
      [
        'D',
        ['Multiply', ['Evaluate', ['Tick', 2]], ['u', 'x']],
        ['Tuple', 'x', 'n'],
      ],
      ['Limits', 'x', 0, 1],
    ]);
    const unresolved = await evaluate(integral);
    expect(unresolved.has('D')).toBe(true);
    expect(unresolved.has('Tick')).toBe(false);
    await evaluate(unresolved);
    expect(calls).toEqual([2]);
  });
});
