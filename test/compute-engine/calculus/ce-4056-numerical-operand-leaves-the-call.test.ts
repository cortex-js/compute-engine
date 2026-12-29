import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

/** The numbers of the value of `source`, a list. */
function numbers(source: string): number[] {
  const ce = new ComputeEngine();
  const { value, diagnostics } = executeEpsil(ce, source);
  expect(diagnostics).toEqual([]);
  return [...value!.each()].map((x) => x.N().re);
}

function expectNumbers(source: string, expected: number[]): void {
  const actual = numbers(source);
  expect(actual).toHaveLength(expected.length);
  actual.forEach((x, i) => expect(x).toBeCloseTo(expected[i], 7));
}

describe('CE-4056: a numerical operator in a list that leaves a function', () => {
  test.each([
    ['[nIntegrate(2p, (t, 0, 1)) for a in 1..2]', 'g(t^2)', [2 / 3, 2 / 3]],
    ['[nIntegrate(a*p, (t, 0, 1)) for a in 1..2]', 'g(t^2)', [1 / 3, 2 / 3]],
    ['[nIntegrate(a*D(p, t), (t, 0, 1)) for a in 1..2]', 'g(t^3)', [1, 2]],
    ['[nLimit(2p, t, 1) for a in 1..2]', 'g(t^2)', [2, 2]],
    ['[nd(a*p, t, 1) for a in 1..2]', 'g(t^2)', [2, 4]],
    ['map(a => nIntegrate(2p, (t, 0, 1)), [1, 2])', 'g(t^2)', [2 / 3, 2 / 3]],
    ['map(k => nIntegrate(k*p, (t, 0, 1)), [1, 2])', 'g(t^3)', [0.25, 0.5]],
    [
      'let r = [nIntegrate(a*p, (t, 0, 1)) for a in 1..2]; r',
      'g(t^2)',
      [1 / 3, 2 / 3],
    ],
  ])('%s with %s', (body, call, expected) =>
    expectNumbers(`function g(p) { ${body} }\n${call}`, expected)
  );

  test('the variable of the operator can have the name of the index', () =>
    expectNumbers(
      'function g(p) { [nIntegrate(b*p, (a, 0, 1)) for a in 1..2, b in 1..2] }\ng(a^2)',
      [1 / 3, 2 / 3, 1 / 3, 2 / 3]
    ));

  test.each(['x', 't'])(
    'the bound is the value of the parameter `x`, with the variable %s',
    (v) =>
      expectNumbers(
        `function g(p, x) { [nIntegrate(a*p, (${v}, 0, x)) for a in 1..2] }\ng(${v}^2, 3)`,
        [9, 18]
      )
  );

  test('nested functions', () =>
    expectNumbers(
      'function g(p) { [nIntegrate(a*p, (t, 0, 1)) for a in 1..2] }\n' +
        'function h(q) { g(3q) }\nh(t^2)',
      [1, 2]
    ));

  // The parameter of the called function has the name `p` of the operand, or
  // another name: the value is the same.
  test.each(['p', 'q'])(
    'the operand of a callback or a list of the caller, with a parameter %s',
    (name) => {
      const list = '[nIntegrate(k*p, (p, 0, 1)) for k in 1..2]';
      expectNumbers(
        `function u(f, ${name}) { map(f, [1, 2]) }\n` +
          'function g(p) { u(k => nIntegrate(k*p, (t, 0, 1)), 3t) }\ng(t^2)',
        [1 / 3, 2 / 3]
      );
      expectNumbers(
        `let w = ${list}\nfunction v(${name}) { w }\nv(3t)`,
        [0.5, 1]
      );
      expectNumbers(
        `let w = ${list}\nfunction v(${name}) { [w, [${name}]] }\nlet r = v(3t)\nr[1]`,
        [0.5, 1]
      );
      expectNumbers(`function v(L, ${name}) { L }\nv(${list}, 3t)`, [0.5, 1]);
    }
  );

  test.each([
    ['[nIntegrate(p, (v, 0, 1)) for z in 1..1]', [0.5]],
    ['[nLimit(p, v, 2) for z in 1..1]', [2]],
    ['map(k => k*nIntegrate(p, (v, 0, 1)), [1, 2])', [0.5, 1]],
  ])('%s with the variable `v` as the argument', (body, expected) => {
    // `z` is also the name of the index.
    for (const v of ['t', 'z'])
      expectNumbers(
        `function g(p) { ${body.replaceAll('v', v)} }\ng(${v})`,
        expected
      );
  });

  test('a name of the caller keeps its name and reads a later value', () => {
    const ce = new ComputeEngine();
    const list = ce
      .box([
        'Apply',
        [
          'Function',
          [
            'Comprehension',
            ['NIntegrate', ['Multiply', 'k', 'p'], ['Limits', 'a', 0, 1]],
            ['Element', 'k', ['Range', 1, 2]],
          ],
          'p',
        ],
        ['Multiply', 'a', 'k'],
      ])
      .evaluate();
    ce.assign('k', 3);
    const values = [...list.evaluate().each()].map((x) => x.N().re);
    expect(values).toHaveLength(2);
    expect(values[0]).toBeCloseTo(1.5, 7);
    expect(values[1]).toBeCloseTo(3, 7);

    const { value } = executeEpsil(
      new ComputeEngine(),
      'function g(p, x) { nd(p*x, a, 1) }\ng(a*x^2, 3)'
    );
    value!.engine.assign('x', 2);
    expect(value!.evaluate().re).toBeCloseTo(12, 7);
  });

  test('the parameter of a returned function keeps its binding', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'function g(p) { k => nIntegrate(k*p, (t, 0, s)) }\n(g(t^3))(2)'
    );
    expect(value!.operator).toBe('NIntegrate');
    expect(value!.subs({ s: 1 }).evaluate().re).toBeCloseTo(0.5, 7);
  });

  // The operator gives the same value in a list, in a `map` and in a returned
  // function as directly in the function, for each name that the caller uses.
  test.each([
    'nIntegrate(2p, (t, 0, 1))',
    'nIntegrate(p*x, (t, 0, 1))',
    'nIntegrate(p*x, (x, 0, 1))',
    'nIntegrate(p, (t, 0, x))',
    'nLimit(p + x, t, 1)',
    'nd(p*x, t, 1)',
    'nIntegrate(p*c, (c, 0, 1))',
    'nIntegrate(sum(p*j, (j, 1, 2)), (t, 0, 1))',
    'nIntegrate(u => p*u, 0, 1)',
  ])('%s has its direct value', (body) => {
    const value = (result: string, args: string): string => {
      const { value } = executeEpsil(
        new ComputeEngine(),
        `function g(p, x) { let c = 2; ${result} }\n${args}`
      );
      const x = value!.N();
      const element = x.isCollection ? [...x.each()][0] : x;
      const n = element.re;
      return Number.isNaN(n) ? 'no value' : n.toFixed(6);
    };
    for (const args of [
      't^2, 3',
      'x^2, 3',
      'a*x, 3',
      'c^2, 3',
      'p^2, 3',
      'x, 3',
      'z^2, 3',
      'v_1^2, 3',
    ]) {
      const direct = value(body, `g(${args})`);
      expect([args, value(`[${body} for z in 1..1]`, `g(${args})`)]).toEqual([
        args,
        direct,
      ]);
      expect([args, value(`map(z => ${body}, [1])`, `g(${args})`)]).toEqual([
        args,
        direct,
      ]);
      expect([args, value(`z => ${body}`, `(g(${args}))(1)`)]).toEqual([
        args,
        direct,
      ]);
    }
  });

  test('a name of the caller that gets a value during the call', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'number');
    const list = ce
      .box([
        'Apply',
        [
          'Function',
          [
            'Block',
            ['Assign', 't', 5],
            [
              'Comprehension',
              ['NIntegrate', ['Multiply', 2, 'p'], ['Limits', 't', 0, 1]],
              ['Element', 'k', ['Range', 1, 2]],
            ],
          ],
          'p',
        ],
        ['Power', 't', 2],
      ])
      .evaluate();
    const values = [...list.each()].map((x) => x.N().re);
    expect(values).toHaveLength(2);
    for (const x of values) expect(x).toBeCloseTo(2 / 3, 7);
  });

  test('nested numerical operators', () => {
    expectNumbers(
      'function g(p) { [nIntegrate(p*nIntegrate(a*p, (t, 0, 1)), (t, 0, 1)) for a in 1..2] }\ng(t^2)',
      [1 / 9, 2 / 9]
    );
    expectNumbers(
      'function g(p) { [nIntegrate(D(p, t)*nIntegrate(2p, (t, 0, 1)), (t, 0, 1)) for a in 1..2] }\ng(t^3)',
      [0.5, 0.5]
    );
  });

  test('the parameter of a returned function does not capture a name', () => {
    const apply = (name: string) => {
      const { value } = executeEpsil(
        new ComputeEngine(),
        `function g(p) { k => nIntegrate(k*p, (a, 0, 1)) }\n(g(a*${name}))(2)`
      );
      return value!.re;
    };
    expect(apply('k')).toBeNaN();
    expect(apply('m')).toBeNaN();
    expectNumbers(
      'function g(p) { map(r => nIntegrate(p*r, (q, 0, 1)), [q, 2q]) }\ng(q)',
      [1 / 3, 2 / 3]
    );
  });

  test('a quotation is not changed', () => {
    const quoted = ['List', ['Hold', ['NIntegrate', 'p', 0, 1]]];
    const value = new ComputeEngine()
      .box(['Apply', ['Function', quoted, 'p'], 't'] as any)
      .evaluate();
    expect(value.json).toEqual(quoted);
  });

  test('a number is not a formula', () =>
    expectNumbers(
      'function g(p) { [nIntegrate(p*x, (x, 0, 1)) for a in 1..2] }\ng(5)',
      [2.5, 2.5]
    ));
});
