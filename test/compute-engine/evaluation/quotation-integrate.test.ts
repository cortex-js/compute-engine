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

  test('the names of the integrand have their values', async () => {
    const run = (body: string) => epsil('let p=x^2\n' + body);
    expect(await run('integrate(p,x)')).toEqual(await run('integrate(x^2,x)'));
    expect(await run('integrate(2*p,x)')).toEqual([
      'Multiply',
      ['Rational', 2, 3],
      ['Power', 'x', 3],
    ]);
    expect(await run('integrate(evaluate(p),x)')).toEqual([
      'Multiply',
      ['Rational', 1, 3],
      ['Power', 'x', 3],
    ]);
    // A stored formula is not a function, and no variable is named.
    expect(JSON.stringify(await run('integrate(p,(0,1))'))).toContain('Error');
  });

  test('an indefinite integral is taken at the value of its variable', async () => {
    expect(
      await epsil('let p=Hold(x^2)\nlet x=5\nintegrate(2*ReleaseHold(p),x)')
    ).toEqual(['Rational', 250, 3]);
  });

  test('a bound and a coefficient read the value of a name', async () => {
    const run = (body: string) => epsil('let a=3\nlet x=5\n' + body);
    expect(await run('integrate(a*x,(x,0,a))')).toEqual(['Rational', 27, 2]);
    expect(await run('integrate(evaluate(a)*x,(x,0,a))')).toEqual([
      'Rational',
      27,
      2,
    ]);
    expect(await run('integrate(a*x,(x,0,x))')).toEqual(['Rational', 75, 2]);
  });

  test('a computed name is resolved before the variable binds', async () => {
    // The variable is the name `u`: the integral is `u*x`, at the value of `u`.
    expect(await epsil('let u=x\nintegrate(x,u)')).toEqual(['Power', 'x', 2]);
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
    expect(await run('integrate(a*x,(x,0,a))')).toBe(27);
  });

  test('a user constant has its value', async () => {
    expect(await epsil('const a=3\nintegrate(a*x,x)')).toEqual([
      'Multiply',
      ['Rational', 3, 2],
      ['Power', 'x', 2],
    ]);
  });

  test('a parameter can supply a point after integration', async () => {
    expect(
      await epsil('function f(x) { Hold(evaluate(integrate(x,x))) }\nf(4)')
    ).toEqual(['Hold', 8]);
    expect(
      await epsil(
        'function f(x) { Hold(evaluate(integrate(evaluate(x),x))) }\nf(4)'
      )
    ).toEqual(['Hold', 8]);
  });

  test('a parameter supplies its coefficient', async () => {
    expect(
      await epsil('function f(a) { Hold(evaluate(integrate(a*x,x))) }\nf(4)')
    ).toEqual(['Hold', ['Multiply', 2, ['Power', 'x', 2]]]);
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
        ['If', ['Less', 0, 'u'], ['Block', integral(2)], ['Block', 0]],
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
        ['Limit', ['Max', 2, ['Sin', ['Divide', 'w', 'x']]], 'x', 0],
      ],
      [
        'a series',
        'function f(a) { series(max(a, sin(w/x)), x, 0, 3) }\nf(2)',
        ['Series', ['Max', 2, ['Sin', ['Divide', 'w', 'x']]], 'x', 0, 3],
      ],
      ['a global', `let k = 3\n${formula('k')}`, integral(3)],
    ])('%s', async (_, source, expected) => {
      expect(await epsil(source)).toEqual(expected);
    });

    test('a call in the integrand, and the numeric value', async () => {
      const ce = new ComputeEngine();
      ce.declare('n', 'function');
      ce.assign(
        'n',
        ce.parse('(x, r, e) \\mapsto \\frac{1}{\\max(e, x^2+r^2)}')
      );
      ce.declare('c', 'function');
      ce.assign(
        'c',
        ce.box([
          'Function',
          [
            'Integrate',
            ['n', 'x', 'y', 'e'],
            ['Limits', 'x', ['Negate', 'L'], 'L'],
          ],
          'y',
          'L',
          'e',
        ])
      );
      const value = await evaluate(ce.box(['c', 'y', 10, 0.5]));
      expect(value.json).toEqual([
        'Integrate',
        [
          'Function',
          [
            'Block',
            [
              'Divide',
              1,
              ['Max', 0.5, ['Add', ['Power', 'x', 2], ['Power', 'y', 2]]],
            ],
          ],
          'x',
        ],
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

  test('an effect in the formula runs once, during the evaluation', async () => {
    const { ce, calls } = recorder();
    for (const tick of [
      ['Tick', 2],
      ['Evaluate', ['Tick', 2]],
    ] as MathJsonExpression[]) {
      calls.length = 0;
      const integral = ce.box(['Integrate', ['Multiply', tick, 'x'], 'x']);
      expect(calls).toEqual([]);
      expect((await evaluate(integral)).json).toEqual(['Power', 'x', 2]);
      expect(calls).toEqual([2]);
    }
  });

  test('the formula precedes the two bounds, each read once', async () => {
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
