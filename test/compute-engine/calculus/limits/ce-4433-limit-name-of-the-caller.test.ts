import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../../../src/epsil';

/** The printed lines and the value of a program. */
function run(source: string): string[] {
  const lines: string[] = [];
  const ce = new ComputeEngine();
  ce.effects = {
    console: { log: (line) => void lines.push(line), readLine: () => '' },
  };
  const { value, diagnostics } = executeEpsil(ce, source);
  expect(diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
  return lines.length > 0 ? lines : [value!.toString()];
}

const LIMIT = 'limit((p - 3)/(t - 1), t, 1)';
const AT_INFINITY = 'limit(p/(p^2/t + 1), t, Infinity)';

describe('CE-4433: a limit does not read a local in place of a name of the caller', () => {
  test('the witness', () => {
    expect(
      run(
        [
          'function g(p) { let k = 3; limit((p^2 - 9)/(t - 1), t, 1) }',
          'print(g(k*t))',
          'print(g(m*t))',
        ].join('\n')
      )
    ).toEqual([
      'lim_(t -> 1) {((k * t)^2 - 9) / (t - 1)}',
      'lim_(t -> 1) {((m * t)^2 - 9) / (t - 1)}',
    ]);
  });

  test('the witness with a numerator of degree 1', () => {
    expect(run(`function g(p) { let k = 3; ${LIMIT} }\ng(k*t)`)).toEqual([
      'lim_(t -> 1) {(k * t - 3) / (t - 1)}',
    ]);
  });

  test('the witness with a parameter', () => {
    expect(
      run('function f(p, k) { limit((p^2 - 9)/(t - 1), t, 1) }\nf(k*t, 3)')
    ).toEqual(['lim_(t -> 1) {((k * t)^2 - 9) / (t - 1)}']);
  });

  // The result has the name of the caller: it does not depend on the name.
  test.each([
    [`function g(p) { let k = 3; ${LIMIT} }`, 'g(#*t)'],
    [`function g(p) { let k = 3; N(${LIMIT}) }`, 'g(#*t)'],
    [`function g(p) { let k = 3; [${LIMIT}] }`, 'g(#*t)'],
    [`function g(p) { let r = k => ${LIMIT}; r(3) }`, 'g(#*t)'],
    [`function g(p) { let k = [3, 4]; ${AT_INFINITY} }`, 'g(#*t)'],
    ['function g(p) { let k = 3; limit(p, 1) }', 'g(t => (#*t - 3)/(t - 1))'],
    [
      'function g(p) { let k = 3; limit((p^2 - 9)/(t - 1), t, [1, 2]) }',
      'g(#*t)',
    ],
    ['function g(p) { let k = 3; limit((p^2 - k^2)/(t - 1), t, 1) }', 'g(#*t)'],
    [`function g(p) { let k = 3; ${AT_INFINITY} }`, 'g(#*t)'],
    [`function g(p, k) { ${AT_INFINITY} }`, 'g(#*t, 0)'],
    ['function g(p) { let k = 3; limit(p*t^2*sin(1/t), t, 0) }', 'g(#)'],
    // The function `f` reads the local.
    [
      'function g(p) { let k = 3; let f = s => k*s; limit(f(t)*p/t, t, 0) }',
      'g(#)',
    ],
    [
      'function g(p) { let k = 3; let f = s => k*s; limit(f(t)/(p*t), t, 0) }',
      'g(#)',
    ],
    [
      'function g(p) { let k = 3; let f = s => s/(k*s^2 + 1); limit(f(t) + p, t, Infinity) }',
      'g(#)',
    ],
  ])('%s', (definition, call) => {
    const value = (name: string) =>
      run(`${definition}\n${call.replace('#', name)}`)[0];
    expect(value('k').replace(/k/g, 'm')).toBe(value('m'));
  });

  test('at infinity, the limit is in the name of the caller', () => {
    expect(run(`function g(p) { let k = 3; ${AT_INFINITY} }\ng(k*t)`)).toEqual([
      '1 / k',
    ]);
  });

  test('a value that the caller gives later', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `function g(p) { let k = 3; ${LIMIT} }\ng(k*t)`
    );
    ce.assign('k', 4);
    expect(value!.evaluate().toString()).toBe(
      'lim_(t -> 1) {(k * t - 3) / (t - 1)}'
    );
    ce.assign('k', 3);
    expect(value!.evaluate().toString()).toBe('3');
  });

  // The `k` of a held argument is the global, which has a value.
  test.each([
    ['5', 'limit((p - 5)/(t - 1), t, 1)', 'k*t', '5'],
    ['5', 'limit((p*k - 15)/(t - 1), t, 1)', 'k*t', '15'],
    ['0', 'limit(t/(p + 1), t, Infinity)', 'k*t^2', '+oo'],
    // The derivative is taken at the local.
    ['5', 'limit((p - 5)/(t - 1) + D(k^2, k), t, 1)', 'k*t', '11'],
  ])('a global k = %s and a local k: %s', (k, limit, argument, expected) => {
    expect(
      run(
        `let k = ${k}\nhold g(p) = do { let k = 3; ${limit} }\ng(${argument})`
      )
    ).toEqual([expected]);
  });

  // The operand reads the local.
  test.each([
    ['let k = 3; limit((k*p - 3)/(t - 1), t, 1)', '3'],
    ['[limit((k*p - 3)/(t - 1), t, 1) for k in 3..3]', '[3]'],
    ['let k = 0; limit(p/(k*p^2 + 1), t, Infinity)', '+oo'],
  ])('%s', (body, expected) => {
    expect(run(`function g(p) { ${body} }\ng(t)`)).toEqual([expected]);
  });

  test('a coefficient with a value at which a factor has none', () => {
    expect(run('let k = 0\nlimit(t*ln(k)*sin(1/t), t, 0)')[0]).toMatch(/^lim/);
  });

  // The value of an operator in the coefficient is taken at its value.
  test.each([
    ['(k*t - 3)/(t - 1) + D(k^2, k)', '9'],
    ['(k*t - 3)/(t - 1) + integrate(k, k)', '15/2'],
    ['(D(k^2*t, k) - 6)/(t - 1)', '6'],
    ['(k*t - 3)/(t - 1) + sum(k, (k, 1, 2))', '6'],
  ])('a coefficient that is a variable: %s', (operand, expected) => {
    expect(run(`let k = 3\nlimit(${operand}, t, 1)`)).toEqual([expected]);
  });

  test('the asynchronous route', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      `function g(p) { let k = 3; ${LIMIT} }\ng(k*t)`
    );
    expect(value!.toString()).toBe('lim_(t -> 1) {(k * t - 3) / (t - 1)}');
  });
});

test('a quotient of two sums with one index name cancels', () => {
  const sum = (f: string) => ['Sum', [f, 'j'], ['Limits', 'j', 1, 'n']];
  const quotient = [
    'Divide',
    ['Multiply', ['Subtract', ['Square', 'x'], 1], sum('Sin')],
    ['Multiply', ['Subtract', 'x', 1], sum('Cos')],
  ];
  expect(
    new ComputeEngine()
      .expr(['Cancel', quotient, 'x'] as any)
      .evaluate()
      .toString()
  ).toBe(
    '(x * sum_(j=1)^(n)(sin(j)) + sum_(j=1)^(n)(sin(j))) / sum_(j=1)^(n)(cos(j))'
  );
});

test('a quotient of two variables with one name does not cancel', () => {
  const quotient = (name: string) =>
    run(
      [
        `function g(p) { let k = 3; [D(D(p*u/k, u), t) for i in 1..2] }`,
        `function h(p) { let k = t^2; D(D(p*u/k, u), t) }`,
        `print(g(${name}*t))`,
        `print(h(${name}*t))`,
      ].join('\n')
    );
  expect(quotient('k')).toEqual(['[1/3 * k,1/3 * k]', 'k / t^2']);
  expect(quotient('m')).toEqual(['[1/3 * m,1/3 * m]', 'm / t^2']);
});

test.each([
  ['\\frac{k}{k^2}', '1 / k'],
  ['\\frac{k^2-1}{k-1}', 'k + 1'],
  ['\\frac{k^2-m^2}{k-m}', 'k + m'],
])('simplify(%s) keeps the variable `k` below another `k`', (latex, text) => {
  const ce = new ComputeEngine();
  const quotient = ce.parse(latex);
  ce.pushScope();
  ce.declare('k', 'integer');
  ce.assign('k', 3);
  const result = quotient.simplify();
  expect(result.toString()).toBe(text);
  expect(result.evaluate().toString()).toBe(text);
  ce.popScope();
});
