import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

function run(source: string) {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return value!;
}

function expectNumbers(source: string, expected: number[]): void {
  const actual = [...run(source).each()].map((x) => x.N().re);
  expect(actual).toHaveLength(expected.length);
  actual.forEach((x, i) => {
    if (Number.isNaN(expected[i])) expect(x).toBeNaN();
    else expect(x).toBeCloseTo(expected[i], 7);
  });
}

describe('CE-4052: a formula is read in the written variable of a numerical operator', () => {
  // The body `k => …` or the elements for k = 1, 2, evaluated after the call
  // `g(argument)`.
  const operands: [string, string, number[]][] = [
    ['nIntegrate(t => k*p, 0, 1)', 't^3', [0.25, 0.5]],
    ['nIntegrate(t => k*p, 0, 1)', 't', [0.5, 1]],
    ['nIntegrate(t => k*t*p, 0, 1)', 't^3', [0.2, 0.4]],
    ['nIntegrate(t => D(k*p, t), 0, 1)', 't^3', [1, 2]],
    ['nd(t => k*p, 1)', 't^3', [3, 6]],
    ['nLimit(t => k*p, 1)', 't^3', [1, 2]],
    // The variable of the inner operator is the nearest one.
    ['nIntegrate(t => k*integrate(p, (t, 0, t)), 0, 1)', 't^3', [0.05, 0.1]],
    [
      'nIntegrate(t => k*integrate(p*u, (u, 0, t)), 0, 1)',
      'u*t',
      [1 / 15, 2 / 15],
    ],
    // The formula does not have the variable.
    ['nIntegrate(t => k*t*p, 0, 1)', 'w^2', [NaN, NaN]],
  ];

  test.each(operands)('%s with %s, in a list', (body, argument, expected) => {
    expectNumbers(
      `function g(p) { [${body} for k in 1..2] }\ng(${argument})`,
      expected
    );
  });

  test.each(operands)('%s with %s, in a map', (body, argument, expected) => {
    expectNumbers(
      `function g(p) { map(k => ${body}, [1, 2]) }\ng(${argument})`,
      expected
    );
  });

  test.each(operands)(
    '%s with %s, in a returned function',
    (body, argument, expected) => {
      expectNumbers(
        `function g(p) { k => ${body} }\nlet h = g(${argument})\n[h(1), h(2)]`,
        expected
      );
    }
  );

  test.each(operands)('%s with %s, during the call', (body, argument, e) => {
    expectNumbers(`function g(p) { let k = 2; ${body} }\n[g(${argument})]`, [
      e[1],
    ]);
  });

  test('an index with the name of the variable is another variable', () => {
    expectNumbers(
      'function g(p) { [nIntegrate(t => t*p, 0, 1) for t in 1..2] }\ng(t^3)',
      [0.2, 0.2]
    );
  });

  test('an index with the name of another free name of the formula is renamed', () => {
    expectNumbers(
      'function g(p) { [nIntegrate(t => k*p, 0, 1) for k in 1..2] }\ng(k*t)',
      [NaN, NaN]
    );
  });

  test('the free name of a function that the call gives is not the variable', () => {
    expectNumbers(
      'function g(f) { [nIntegrate(t => k*f(t), 0, 1) for k in 1..2] }\ng(x => x*t)',
      [NaN, NaN]
    );
  });

  test('a function given to another operand does not change the variable', () => {
    expectNumbers(
      'function g(p, f) { k => [nIntegrate(t => k*p, 0, 1), f(0)] }\ng(t^2, x => x*t)(2)',
      [2 / 3, 0]
    );
  });

  test.each([
    ['f[1](t)', '[x => x*t]'],
    ['f[1](t)', '(x => x*t, 1)'],
    ['f.a(t)', '{a: x => x*t}'],
  ])('the free name of a function in a collection: %s, %s', (body, value) => {
    expectNumbers(
      `function g(f) { [nIntegrate(t => k*${body}, 0, 1) for k in 1..2] }\ng(${value})`,
      [NaN, NaN]
    );
  });

  test('a function that is also the operand of an unevaluated integral', () => {
    expect(
      run(
        'function ap(h) { (h, nIntegrate(h, 0, b)) }\nfunction g(p) { ap(t => p) }\nlet r = g(t^2)\nr[1](3)'
      ).toString()
    ).toBe('t^2');
  });

  test('a function that a parameter supplies is not a written operand', () => {
    expect(
      run(
        'function ap(h) { nIntegrate(h, 0, b) }\nfunction g(p) { ap(t => p) }\ng(t^2)'
      )
        .subs({ b: 1 })
        .evaluate()
        .toString()
    ).toBe('NaN');
    expectNumbers(
      'function ap(h) { [nIntegrate(h, 0, 1) for k in 1..2] }\nfunction g(p) { ap(t => p) }\ng(t^2)',
      [NaN, NaN]
    );
  });

  test('a literal in a Delimiter is a written operand', () => {
    const ce = new ComputeEngine();
    const literal = ['Function', ['Multiply', 'p', 'c'], 't'];
    ce.assign(
      'g',
      ce.expr([
        'Function',
        ['List', ['NIntegrate', ['Delimiter', literal], 0, 'b']],
        'p',
      ] as any)
    );
    expect(ce.expr(['g', ['Multiply', 'a', 't']]).evaluate().json).toEqual([
      'List',
      [
        'NIntegrate',
        ['Function', ['Block', ['Multiply', 'a', 'c', 't']], 't'],
        0,
        'b',
      ],
    ]);
  });

  test('a list of formulas is read in the variable', () => {
    expectNumbers(
      'function g(p) { [nIntegrate(t => k*p[1], 0, 1) for k in 1..2] }\ng([t^3, t])',
      [0.25, 0.5]
    );
  });

  test('the parameter of an ordinary function is not the name of the formula', () => {
    expect(run('function g(p) { t => p + t }\ng(t^2)(3)').toString()).toBe(
      't^2 + 3'
    );
    expect(
      run('function g(p) { map(t => p + t, [1, 2]) }\ng(t^2)').toString()
    ).toBe('[t^2 + 1,t^2 + 2]');
  });
});
