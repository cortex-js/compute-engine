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

  test('a bare integrand supplies its value and a coefficient stays literal', async () => {
    const run = (body: string) => epsil('let p=x^2\n' + body);
    expect(await run('integrate(p,x)')).toEqual(await run('integrate(x^2,x)'));
    expect(await run('integrate(2*p,x)')).toEqual(['Multiply', 2, 'p', 'x']);
    expect(await run('integrate(evaluate(p),x)')).toEqual([
      'Multiply',
      ['Rational', 1, 3],
      ['Power', 'x', 3],
    ]);
    expect(await run('integrate(p,(0,1))')).toEqual(['Rational', 1, 3]);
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

  test('a parameter supplies its coefficient', async () => {
    expect(
      await epsil('function f(a) { Hold(evaluate(integrate(a*x,x))) }\nf(4)')
    ).toEqual([
      'Hold',
      ['Multiply', 2, ['Power', 'x', 2]],
    ]);
    expect(
      await epsil(
        'function f(a) { Hold(evaluate(integrate(evaluate(a)*x,x))) }\nf(4)'
      )
    ).toEqual(['Hold', ['Multiply', 2, ['Power', 'x', 2]]]);
  });

  // CE-3410: the integral kept the names `a` and `k`, which have no value
  // once the call, the block or the iteration has ended.
  describe('a formula that stays symbolic takes the values of its scope', () => {
    const integral = (c: unknown, v = 'x') => [
      'Integrate',
      ['Function', ['Block', ['Max', c, ['Sin', ['Multiply', 'w', v]]]], v],
      ['Limits', v, 0, 1],
    ];
    const formula = (c: string) => `integrate(max(${c}, sin(x*w)), (x,0,1))`;

    test.each([
      ['a parameter', `function f(a) { ${formula('a')} }\nf(2)`, integral(2)],
      [
        'a local of a call',
        `function f(a) { let k = a + 1; ${formula('k')} }\nf(2)`,
        integral(3),
      ],
      ['a local of a block', `do { let k = 3; ${formula('k')} }`, integral(3)],
      [
        'an index',
        `[${formula('m')} for m in [1,2]]`,
        ['List', integral(1), integral(2)],
      ],
      [
        'the index of a sum',
        `sum(${formula('m')}, (m,1,2))`,
        ['Add', integral(1), integral(2)],
      ],
      [
        'an undecided branch',
        `function f(a) { if u > 0 { ${formula('a')} } else { 0 } }\nf(2)`,
        [
          'If', ['Less', 0, 'u'],
          ['Block', integral(2)],
          ['Block', 0],
        ],
      ],
      // The argument enters the formula before the variable is bound.
      [
        'an argument with the name of the variable',
        `function f(a) { ${formula('a')} }\nf(x)`,
        integral('x'),
      ],
      [
        'a limit',
        'function f(a) { limit(max(a, sin(w/x)), x, 0) }\nf(2)',
        [
          'Limit',
          ['Function', ['Block', ['Max', 2, ['Sin', ['Divide', 'w', 'x']]]], 'x'],
          0,
        ],
      ],
      [
        'a series',
        'function f(a) { series(max(a, sin(w/x)), x, 0, 3) }\nf(2)',
        ['Series', ['Max', 2, ['Sin', ['Divide', 'w', 'x']]], 'x', 0, 3],
      ],
      // A global variable outlives the integral: its name stays.
      ['a global', `let k = 3\n${formula('k')}`, integral('k')],
    ])('%s', async (_, source, expected) => {
      expect(await epsil(source)).toEqual(expected);
    });

    test('a call in the integrand, and the numeric value', async () => {
      const ce = new ComputeEngine();
      ce.declare('n', 'function');
      ce.assign('n', ce.parse('(x, r, e) \\mapsto \\frac{1}{\\max(e, x^2+r^2)}'));
      ce.declare('c', 'function');
      ce.assign(
        'c',
        ce.box([
          'Function',
          ['Integrate', ['n', 'x', 'y', 'e'], ['Limits', 'x', ['Negate', 'L'], 'L']],
          'y',
          'L',
          'e',
        ])
      );
      const value = await evaluate(ce.box(['c', 'y', 10, 0.5]));
      expect(value.json).toEqual([
        'Integrate',
        ['Function', ['Block', ['n', 'x', 'y', 0.5]], 'x'],
        ['Limits', 'x', -10, 10],
      ]);
      expect(value.subs({ y: 2 }).N().re).toBeCloseTo(1.373400766945016, 10);
    });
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
