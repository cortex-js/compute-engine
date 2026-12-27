import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../../src/epsil';

function run(source: string): string {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return value!.toString();
}

describe('CE-4192: an index does not capture a name of a formula argument', () => {
  test.each([
    ['[p for x in 1..3]', 'x^2', '[x^2,x^2,x^2]'],
    ['[p for x in 1..3]', 'x', '[x,x,x]'],
    ['[p for x in 1..3]', '[x, 1]', '[[x,1],[x,1],[x,1]]'],
    ['[p for x in 1..3 if x > 1]', 'x^2', '[x^2,x^2]'],
    ['[p for y in 1..2, x in 1..2]', 'x*y', '[x * y,x * y,x * y,x * y]'],
    ['[[p for x in 1..2] for y in 1..1]', 'x*y', '[[x * y,x * y]]'],
    ['let r = [p for x in 1..3]; r[2]', 'x^2', 'x^2'],
    ['take([p for x in 1..3], 2)', 'x', '[x,x]'],
    // The value does not have the name of the index.
    ['[p for x in 1..3]', 'y', '[y,y,y]'],
    ['[p for x in 1..3]', '5', '[5,5,5]'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
  });
});

describe('CE-4196: a limit in a returned value reads the formula in its variable', () => {
  test.each([
    ['[limit(p*j, j, 2) for k in 1..2]', 'j', '[4,4]'],
    ['[limit(k*p*j, j, 2) for k in 1..2]', 'j', '[4,8]'],
    ['map(k => limit(p/j, j, 0), [1, 2])', 'sin(j)', '[1,1]'],
    ['[[limit(p*j, j, i) for i in 1..2] for k in 1..1]', 'j', '[[1,4]]'],
    ['[limit(p*j, j, 2) for j in 1..2]', 'j', '[4,4]'],
    ['[limit(p*j, j, 2) for k in 1..2]', 'm', '[2m,2m]'],
    ['limit(p*j, j, 2)', 'j', '4'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
  });

  test('in a returned function', () => {
    expect(run('function g(p) { k => limit(p*j, j, k) }\ng(j)(3)')).toBe('9');
  });
});

describe('CE-4204: a formula is read in the parameter of a function literal', () => {
  test('the witness', () => {
    const { value, diagnostics } = executeEpsil(
      new ComputeEngine(),
      [
        'function g(p) { limit(j => p*j, 2) }',
        'let a = g(j)',
        'function h(p) { limit(p*j, j, 2) }',
        '[a, h(j)]',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(value!.toString()).toBe('[4,4]');
  });

  // The value during the call, and in a list and a function that the call
  // returns.
  test.each([
    ['limit(j => p*j, 2)', 'j', '4'],
    ['limit(j => p*j, 2, 1)', 'j', '4'],
    ['limit(j => p, 2)', 'j^2', '4'],
    ['limit(j => { p*j }, 2)', 'j', '4'],
    ['limit(j => p/j, 0)', 'sin(j)', '1'],
    ['limit(j => [p, j], 2)', 'j^2', '[4,2]'],
    ['limit(j => p*j, 2)', '[j, 2]', '[4,4]'],
    ['D(j => p*j, j)', 'j', '2j'],
    ['D(j => p*j, j, j)', 'j^2', '6j'],
    ['integrate(j => p*j, (j, 0, 1))', 'j', '1/3'],
    ['integrate(j => p*j, (0, 1))', 'j', '1/3'],
    ['integrate(j => p*j, j)', 'j', '1/3 * j^3'],
    ['integrate((j, t) => p*j*t, (j, 0, 1), (t, 0, 1))', 'j*t', '1/9'],
    ['jacobianMatrix(j => p*j, [j])', 'j', '[2j]'],
    // An operator inside the literal, and a literal inside an operator.
    ['limit(j => D(u*j*p, u), 2)', 'j', '4'],
    ['limit(u => limit(j => u*j*p, 2), 3)', 'u*j', '36'],
    ['D(limit(j => t*j*p, 2), t)', 't*j', '8t'],
    ['integrate(limit(j => p*j, 2)*x, (x, 0, 1))', 'j', '2'],
    // The argument does not have the variable.
    ['limit(j => p*j, 2)', '5', '10'],
    ['limit(j => p*j, 2)', 'm', '2m'],
    ['limit(j => p*j, 2)', '[1, 2]', '[2,4]'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
    expect(
      run(`function g(p) { [${body} for i in 1..1] }\ng(${argument})`)
    ).toBe(`[${expected}]`);
    expect(run(`function g(p) { z => ${body} }\ng(${argument})(1)`)).toBe(
      expected
    );
  });

  // `i` and `e` are constants outside the list and the function.
  test.each([
    ['[integrate(j => p*j*i, (0, 1)) for i in 1..2]', 'g(j)', '[1/3,2/3]'],
    ['[integrate(j => p*j, (0, i)) for i in 1..2]', 'g(j)', '[1/3,8/3]'],
    ['[limit(j => p*j*i, i) for i in 1..2]', 'g(j)', '[1,8]'],
    ['i => integrate(j => p*j*i, (0, 1))', 'g(j)(3)', '1'],
    ['e => integrate(j => p*j*e, (0, 1))', 'g(j)(3)', '1'],
  ])('%s reads the names around it', (body, call, expected) => {
    expect(run(`function g(p) { ${body} }\n${call}`)).toBe(expected);
  });

  test.each([
    ['D(j => sum(j*p, (x, 1, 2)), j)', '2x'],
    ['D(sum(j*p, (x, 1, 2)), j)', '2x'],
    ['limit(j => sum(j*p, (x, 1, 2)), 3)', '6x'],
    ['limit(j => sum(j*p*x, (x, 1, 2)), 3)', '9x'],
    ['integrate(j => sum(j*p, (x, 1, 2)), (0, 1))', 'x'],
    ['integrate(sum(j*p, (x, 1, 2)), (j, 0, 1))', 'x'],
  ])(
    'the index of a sum does not capture the argument x: %s',
    (body, expected) => {
      expect(run(`function g(p) { ${body} }\ng(x)`)).toBe(expected);
      expect(run(`function g(p) { [${body} for k in 1..1] }\ng(x)`)).toBe(
        `[${expected}]`
      );
    }
  );

  test('the parameter of the literal has the name of another parameter', () => {
    expect(run('function g(p, j) { limit(j => p*j, 2) }\ng(j, 7)')).toBe('4');
    expect(run('function g(j) { limit(j => j^2, 3) }\ng(5)')).toBe('9');
  });

  test('the point is a value of the caller', () => {
    expect(run('function g(p, a) { limit(j => p*j, a) }\ng(j, m)')).toBe('m^2');
  });

  test('the names of a function argument are names of the caller', () => {
    expect(run('function g(f) { limit(j => f(j)*j, 2) }\ng(t => t + j)')).toBe(
      '2(j + 2)'
    );
  });
});

describe('CE-4208: an index inside a calculus operator does not capture a name of a formula argument', () => {
  // The programs of the issue, as written.
  test.each([
    [
      'function g(p) { D(sum(t*p, (x, 1, 2)), t) }\nlet a = g(t*x)\nfunction h(p) { sum(t*p, (x, 1, 2)) }\n[a, h(t*x), g(x)]',
      '[4t * x,2x * t^2,2x]',
    ],
    ['function g(p) { [D(sum(t*p, (x, 1, 2)), t)] }\ng(t*x)', '[4t * x]'],
    [
      'function g(p) { jacobianMatrix(j => sum(j*p, (x, 1, 2)), [j]) }\ng(x)',
      '[2x]',
    ],
    ['function g(p) { limit(j => sum(j*p, (x, 1, 2)), 3) }\ng(x*j)', '18x'],
    ['function g(p) { D(sum(1, (p, 1, D(v*p, v))), t) }\ng(v)', '0'],
    [
      'function g(p) { integrate(sum(p*q, (q, 1, 2)), (q, 0, 1)) }\ng(q)',
      '3/2',
    ],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  // The value during the call, and in a list and a function that the call
  // returns.
  test.each([
    ['D(sum(t*p, x in 1..2), t)', 't*x', '4t * x'],
    ['D(product(t*p, (x, 1, 2)), t)', 't*x', '4t^3 * x^2'],
    ['D(sum(t*p, (x, 1, 2)), t, t)', 't*x', '4x'],
    ['integrate(sum(t*p, (x, 1, 2)), t)', 't*x', '2/3 * x * t^3'],
    ['jacobianMatrix([sum(j*p, (x, 1, 2))], [j])', 'x*j', '[[4j * x]]'],
    // Several indexes, and an index that its body reads.
    ['D(sum(x*t*p, (x, 1, 2), (y, 1, x)), t)', 't*x*y', '10t * x * y'],
    ['D(sum(sum(t*p, (x, 1, 2)), (x, 1, 3)), t)', 't*x', '12t * x'],
    ['D(sum(sum(t*p*x, (y, 1, x)), (x, 1, 3)), t)', 't*x*y', '28t * x * y'],
    ['D(sum(t*p, (x, 1, 2)) + sum(p*x, (x, 1, 3)), t)', 't*x', '4t * x + 6x'],
    ['D(sum(t*p*i, (i, 1, 2)), t)', 't*x', '6t * x'],
    // An operator below the index.
    ['D(sum(D(u*t*p, u), (x, 1, 2)), t)', 't*x', '4t * x'],
    ['D(sum(D(u*t*p, u), (x, 1, 2)), t)', 'u*x', '4u * x'],
    // The variable of the inner operator is the `x` of the argument, and its
    // value is taken at the index.
    ['D(sum(t*D(x^2*p, x), (x, 1, 2)), t)', 't*x', '30t'],
    ['D(sum(p*D(x^2*p, x), (x, 1, 2)), t)', 't*x', '30t * x'],
    ['D(sum(integrate(t*x*p, x), (x, 1, 2)), t)', 't*x', '6t'],
    // The new name of an index is not a name of the formula.
    ['D(sum(t*p*x_1, (x, 1, 2)), t)', 't*x', '4t * x * "x_1"'],
    // An argument without the name of the index.
    ['D(sum(t*p, (x, 1, 2)), t)', 't*y', '4t * y'],
    ['D(sum(t*p*x, (x, 1, 2)), t)', '5', '15'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
    expect(
      run(`function g(p) { [${body} for k in 1..1] }\ng(${argument})`)
    ).toBe(`[${expected}]`);
    expect(run(`function g(p) { z => ${body} }\ng(${argument})(1)`)).toBe(
      expected
    );
  });

  test('the new name of an index is not a name of another argument', () => {
    expect(
      run('function g(p, q) { D(sum(t*p*q, (x, 1, 2)), t) }\ng(t*x, t*x_1)')
    ).toBe('6x * "x_1" * t^2');
  });

  // A request reads the index, also after the index gets another name.
  test.each([
    ['D(sum(p*evaluate(x), (x, 1, 2)), t)', 't*x', '3x'],
    ['D(sum(p*evaluate(x^2), (x, 1, 2)), t)', 't*x', '5x'],
    ['D(sum(p*ReleaseHold(Hold(x)), (x, 1, 2)), t)', 't*x', '3x'],
    ['D(sum(p*std::ReleaseHold(Hold(x)), (x, 1, 2)), t)', 't*x', '3x'],
    ['D(sum(p*ReleaseHold(std::Hold(x)), (x, 1, 2)), t)', 't*x', '3x'],
    ['D(sum(D(u*p*evaluate(x), u), (x, 1, 2)), t)', 't*x', '3x'],
    ['limit(j => sum(p*evaluate(x), (x, 1, 2)), 3)', 'x*j', '9x'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
    expect(
      run(`function g(p) { [${body} for k in 1..1] }\ng(${argument})`)
    ).toBe(`[${expected}]`);
  });

  test('stored syntax keeps the name of the index', () => {
    expect(
      run('function g(p) { D(sum(p*r(Hold(x)), (x, 1, n)), t) }\ng(t*x)')
    ).toBe('sum_(x_1=1)^(n)(x * r(Hold(x)))');
  });

  test('an index written with Hold', () => {
    const body = [
      'Sum',
      ['Multiply', 't', 'p'],
      ['Tuple', ['Hold', 'x'], 1, 2],
    ];
    const g = ['Function', ['D', body, 't'], 'p'];
    const call = ['Apply', g, ['Multiply', 't', 'x']];
    expect(
      new ComputeEngine()
        .expr(call as any)
        .evaluate()
        .toString()
    ).toBe('4t * x');
  });

  test('a deep formula whose indexes capture nothing', () => {
    let body: any = ['Sum', ['Multiply', 't', 'p'], ['Limits', 'x', 1, 2]];
    for (let i = 0; i < 2000; i++) body = ['Negate', body];
    const g = ['Function', ['D', body, 't'], 'p'];
    expect(
      new ComputeEngine()
        .expr(['Apply', g, 'y'] as any)
        .evaluate()
        .toString()
    ).toBe('2y');
  });

  test('the equation of a solve', () => {
    const equation = 'solve(sum(j*p, (x, 1, 2)) == 4, j)';
    const expected = 'Solve(sum_(x_1=1)^(2)(j * x) == 4, j)';
    expect(run(`function g(p) { ${equation} }\ng(x)`)).toBe(expected);
    expect(run(`function g(p) { [${equation} for k in 1..1] }\ng(x)[1]`)).toBe(
      expected
    );
  });

  // The bounds of an index are outside its scope: `p` is the parameter there.
  test.each([
    ['D(sum(t, (p, 1, p)), t)', '3', '3'],
    ['integrate(sum(t, (p, 1, p)), (t, 0, 1))', '3', '3/2'],
    ['D(sum(t, (p, 1, p)), t)', 't', 'D(sum_(p=1)^(t)(t), t)'],
    ['D(sum(t, (p, 1, D(v*p, v))), t)', 'v', 'sum_(p=1)^(D(v * v, v))(1)'],
    ['D(sum(t*p, (p, 1, 2)), t)', 't*x', '3'],
  ])('an index with the name of the parameter: %s with %s', (...args) => {
    const [body, argument, expected] = args;
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
  });
});

describe('CE-4188: the variable of a calculus operator has the name of a parameter', () => {
  // The value during the call, and in a list, a `map` and a function that the
  // call returns.
  test.each([
    ['limit(p*j, j, 2)', '(j, 7)', '4'],
    ['limit(p, j, 2)', '(j^2, 7)', '4'],
    ['limit(p*j, j, j)', '(j, 7)', '49'],
    ['limit(p*j, j, 2)', '(m, 7)', '2m'],
    ['limit(p*j, j, 2)', '(j, j)', '4'],
    ['integrate(p*j, (j, 0, 1))', '(j, 7)', '1/3'],
    ['integrate(p*j, (j, 0, j))', '(j, 2)', '8/3'],
    // The value is a function of the variable, taken at the argument.
    ['integrate(p*j, j)', '(j, 7)', '343/3'],
    ['D(p*j, j)', '(j, 7)', '14'],
    ['D(p*j, j)', '(j, z)', '2z'],
    ['D(p*j, j)', '(j, j^2)', '2j^2'],
    ['D(p*j, j)', '(x, 7)', 'x'],
    ['D(D(u*j*p, u), j)', '(j, 7)', '14'],
    ['D(integrate(p*t, (t, 0, j)), j)', '(j, 5)', '75/2'],
    ['series(p*j, j, 0, 3)', '(j, 7)', '49'],
  ])('%s with %s', (body, args, expected) => {
    expect(run(`function g(p, j) { ${body} }\ng${args}`)).toBe(expected);
    expect(run(`function g(p, j) { [${body} for k in 1..2] }\ng${args}`)).toBe(
      `[${expected},${expected}]`
    );
    expect(run(`function g(p, j) { map(k => ${body}, [1]) }\ng${args}`)).toBe(
      `[${expected}]`
    );
    expect(run(`function g(p, j) { k => ${body} }\ng${args}(1)`)).toBe(
      expected
    );
  });

  test('a derivative in a branch that is chosen after the call', () => {
    const ce = new ComputeEngine();
    const branch = [
      'If',
      ['Greater', 'u', 0],
      ['D', ['Multiply', 's', ['Power', 't', 2]], 't'],
      0,
    ];
    const value = ce
      .expr(['Apply', ['Function', branch, 't', 's'], 2, 't'] as any)
      .evaluate();
    ce.assign('u', 1);
    expect(value.evaluate().toString()).toBe('12');
  });
});

describe('CE-4190: an index does not capture a name of a formula in a calculus operator', () => {
  test.each([
    ['[D(k*t*p, t) for k in 1..2]', 'k*t', '[2k * t,4k * t]'],
    ['[D(k*t*p, t) for k in 1..2]', 'm*t', '[2m * t,4m * t]'],
    ['[integrate(k*p*t, (t, 0, 1)) for k in 1..2]', 'k*t', '[1/3 * k,2/3 * k]'],
    ['[limit(k*p*j, j, 2) for k in 1..2]', 'j*k', '[4k,8k]'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
  });

  test('an index with the name of the variable of a numerical operator', () => {
    const { value, diagnostics } = executeEpsil(
      new ComputeEngine(),
      'function g(p) { [nIntegrate(t => integrate(p*u, (u, 0, t)), 0, 1) for t in 1..2] }\ng(u*t)'
    );
    expect(diagnostics).toEqual([]);
    const elements = [...value!.each()];
    expect(elements).toHaveLength(2);
    for (const x of elements) expect(x.N().re).toBeCloseTo(1 / 15, 7);
  });

  test('in a returned function', () => {
    expect(run('function g(p) { k => D(k*t*p, t) }\ng(k*t)(2)')).toBe('4k * t');
  });

  // A name of the formula is the index in one place and is bound in another.
  test.each([
    ['[D(k*t*p + sum(k, (k, 1, 2)), t) for k in 1..2]', '[2k * t,4k * t]'],
    ['[integrate(k*p*t, (t, 0, k)) for k in 1..2]', '[1/3 * k,16/3 * k]'],
    ['[integrate(p*u, (u, 0, t)) for t in 1..2]', '[1/2 * k * t,2k * t]'],
    ['[integrate(p, (t, 0, t)) for t in 1..2]', '[1/2 * k,2k]'],
    ['[integrate(2p, (t, 0, 1)) for t in 1..2]', '[k,k]'],
    ['[limit(p, t, 3) for t in 1..2]', '[3k,3k]'],
    ['[limit(p, t, t) for t in 1..2]', '[k,2k]'],
    ['[D(k*t*p, t) + D(k*p, k) for k in 1..2]', '[2k * t + 2t,4k * t + 4t]'],
    ['[D(k*k*p, k) + p for k in 1..2]', '[k * t + 3t,k * t + 12t]'],
    ['[D(p*t*D(k^2, k), t) for k in 1..2]', '[4k * t,8k * t]'],
    // The value of the operator is in the index, inside another operation.
    ['[sin(D(k*k*p, k)) for k in 1..2]', '[sin(3t),sin(12t)]'],
    ['[[D(k*k*p, k), k] for k in 1..2]', '[[3t,1],[12t,2]]'],
    ['[D(D(k*k*p, k), k) + p for k in 1..2]', '[k * t + 6t,k * t + 12t]'],
    ['[integrate(k*p, k) - k for k in 1..2]', '[1/3 * t - 1,8/3 * t - 2]'],
    // A scope between the index and the operator.
    [
      '[[D(k*j*p, k) + p for j in 1..2] for k in 1..2]',
      '[[k * t + 2t,k * t + 4t],[k * t + 4t,k * t + 8t]]',
    ],
    [
      '[do { let j = 3; D(k*j*p, k) + p } for k in 1..2]',
      '[k * t + 6t,k * t + 12t]',
    ],
    ['[(j => D(k*j*p, k) + p)(3) for k in 1..2]', '[k * t + 6t,k * t + 12t]'],
  ])('%s with k*t', (body, expected) => {
    expect(run(`function g(p) { ${body} }\ng(k*t)`)).toBe(expected);
  });

  // The new name of the index changes the order of the factors or the terms.
  test.each([
    ['[D(k*k0*t, t) for k in 1..2]', '[2k * t,4k * t]'],
    ['[integrate(k*k0*t, (t, 0, 1)) for k in 1..2]', '[1/3 * k,2/3 * k]'],
    ['[limit(k*k0*t, t, 2) for k in 1..2]', '[4k,8k]'],
    ['[D(k*k0*t, t) + D(k0^2*t, t) for k in 1..1]', '[3k^2 * t^2 + 2k * t]'],
  ])('%s with k*t', (body, expected) => {
    expect(run(`function g(k0) { ${body} }\ng(k*t)`)).toBe(expected);
  });
});

describe('a calculus operator in another one reads the formula in both variables', () => {
  test.each([
    ['D(integrate(m*u*t*p, (u, 0, 1)), t)', '[2/3 * t,4/3 * t]'],
    ['D(D(m*u*t*p, u), t)', '[4t * u,8t * u]'],
    ['integrate(D(m*u*t*p, u), (t, 0, 1))', '[2/3 * u,4/3 * u]'],
    ['integrate(integrate(m*u*t*p, (u, 0, 1)), (t, 0, 1))', '[1/9,2/9]'],
    ['limit(D(m*u*t*p, u), t, 2)', '[8u,16u]'],
    ['limit(integrate(m*u*t*p, (u, 0, 1)), t, 2)', '[4/3,8/3]'],
    ['limit(limit(m*u*t*p, u, 3), t, 2)', '[36,72]'],
    ['integrate(limit(m*u*t*p, u, 3), (t, 0, 1))', '[3,6]'],
  ])('%s with u*t', (body, expected) => {
    expect(run(`function g(p) { [${body} for m in 1..2] }\ng(u*t)`)).toBe(
      expected
    );
  });

  // The parameter `k` gets another name, and the call must still replace it.
  test.each([
    ['D(k*t*p, t)', '4k * t'],
    ['D(k*x*t*p, t)', '12k * t'],
    ['limit(k*x*t*p, t, 2)', '24k'],
    ['integrate(k*x*t*p, (t, 0, 1))', '2k'],
    ['D(p*D(k*t*t*p, t), t)', '18k^2 * t^2'],
  ])('%s in a function that a returned function returns', (body, expected) => {
    expect(run(`function g(p) { k => x => ${body} }\ng(k*t)(2)(3)`)).toBe(
      expected
    );
  });
});

describe('CE-4214: a function literal that the operand of a calculus operator applies', () => {
  test('the witness', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function g(p) { D((j => j*t*p)(3), t) }',
        'print(g(t))',
        'print(D((j => j*t*t)(3), t))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual(['6t', '6t']);
  });

  test.each([
    ['limit((j => j*t*p)(3), t, 2)', 't', '12'],
    ['limit((j => { j*t*p })(3), t, 2)', 't', '12'],
    ['integrate((j => j*t*p)(3), (t, 0, 1))', 't*j', 'j'],
    ['D((j => j*t*p)(3), [t, 2])', 't^2', '18t'],
    ['D(j => (k => k*j*p)(3), j)', 'j', '6j'],
    ['nIntegrate(t => (j => j*t*p)(3), 0, 1)', 't', '1'],
    // The literal is a stage of a pipe.
    ['limit(3 |> (j => j*t*p), t, 2)', 't*j', '12j'],
    ['limit(p |> (j => j*t*p), t, 2)', 't', '8'],
    ['limit(3 |> (j => j*t) |> (k => k*p), t, 2)', 't*k', '12k'],
    // A parameter of the literal does not capture a name of the argument.
    ['D((j => j*t*p)(3), t)', 't*j', '6j * t'],
    ['D((j => j*t*p)(3), t)', 'j', '3j'],
    ['D((j => j*t*p)(j: 3), t)', 't*j', '6j * t'],
    ['D((t => t*p)(3*t), t)', 't', '6t'],
    ['D((j => (i => i*j*t*p)(2))(3), t)', 't*i*j', '12i * j * t'],
    ['limit((((i, j)) => i*j*t*p)((3, 2)), t, 2)', 't*j', '24j'],
    ['limit(((...j) => length(j)*t*p)(3, 2), t, 2)', 't*j', '8j'],
    ['limit(((j, k = 2) => k*j*t*p)(3), t, 2)', 't*j*k', '24j * k'],
    ['limit((j => sum(x*j*t*p, (x, 1, 2)))(3), t, 2)', 't*x*j', '36j * x'],
    ['limit(sum((j => x*j*t*p)(3), (x, 1, 2)), t, 2)', 't*x*j', '36j * x'],
    // A parameter of the literal hides a parameter of the function.
    ['limit((p => p*t)(3), t, 2)', 't', '6'],
    ['limit((p => p*t)(p), t, 2)', 't', '4'],
    // An operator in the literal, and the literal in an inner operator.
    ['D((j => D(j*u*t*p, u))(3), t)', 't*u', '12t * u'],
    ['D((j => D(j^2*t*p, j))(3), t)', 't*j', '54t'],
    ['D(D((j => j*u*t*p)(3), u), t)', 't*u', '12t * u'],
    ['limit((j => j*integrate(u*t*p, (u, 0, j)))(3), t, 2)', 't*u*j', '108j'],
    // The value leaves the call.
    ['[limit((j => k*j*t*p)(3), t, 2) for k in 1..2]', 't*k', '[12k,24k]'],
    ['[D((j => k*j*t*p)(3), t) for k in 1..2]', 't', '[6t,12t]'],
    ['map(k => D((j => k*j*t*p)(3), t), [1, 2])', 't', '[6t,12t]'],
    // A function argument is not a formula, and other values do not change.
    ['D((j => p(j)*t)(3), t)', 'x => x*j', '3j'],
    ['limit((j => j*t*p)(3), t, 2)', '[t, 1]', '[12,6]'],
    ['limit((j => j*t*p)(3), t, 2)', '5', '30'],
    // A renamed parameter that the literal calls.
    ['D((f => f(t)*p)(x => x^2), t)', 'f(3)', '2t * f(3)'],
    ['limit((f => f(t)*p)(sin), t, 2)', 'f', 'f * sin(2)'],
    ['limit(sin |> (f => f(t)*p), t, 2)', 'f', 'f * sin(2)'],
    // The argument of the literal reads the parameter of the function.
    ['limit((j => j*t*p)(p), t, 2)', 't', '8'],
    ['limit((j => j*t*p)(j: p), t, 2)', 't', '8'],
    // The argument has only the variable of the inner operator.
    ['D((j => integrate(j*u*p, (u, 0, t)))(3), t)', 'u', '3t^2'],
    ['D((j => integrate(j*u*p, (u, 0, 1))*t)(3), t)', 'u', '1'],
    ['D((() => integrate(u*p, (u, 0, t)))(), t)', 'u', 't^2'],
    // A stage that calls a literal with a placeholder.
    ['limit(3 |> ((i, j) => i*j*t*p)(_, 2), t, 2)', 't*i*j', '24i * j'],
    // An escape in the literal can read its parameter.
    ['limit((j => j*t*p*evaluate(j))(3), t, 2)', 't', '36'],
    ['limit(3 |> (j => j*t*p*evaluate(j)), t, 2)', 't', '36'],
    ['limit(3 |> (j => j*t*evaluate(p)), t, 2)', 't', '12'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
  });

  test('in a returned function', () => {
    expect(
      run('function g(p) { k => limit((j => k*j*t*p)(3), t, 2) }\ng(t*j)(5)')
    ).toBe('60j');
  });
});

describe('CE-4417: a written evaluate below an index in a calculus operator', () => {
  test.each([
    ['let a = x', 'p', 'evaluate(a + p)', 'x', '2x + 3'],
    ['let a = x', 'p', 'evaluate(p - a)', 'x', '2x - 3'],
    ['let a = x', 'p', 'evaluate(p.a + a)', '{a: x}', '2x + 3'],
    ['', 'p', 'evaluate(p + Symbol("x_tmp1"))', 'x', '2x + 2 * "x_tmp1"'],
    ['let q = Hold(x)', 'p', 'evaluate(p + ReleaseHold(q))', 'x', '2x + 3'],
    ['', 'p', 'evaluate(p + Symbol("x"))', 'x', '2x + 3'],
    ['let a = x', 'p', 'evaluate(p + x) + evaluate(a)', 'x', '2x + 6'],
    ['let b = t*x', 'p', 'evaluate(p) + evaluate(b)', 'b', '4t * x + 6t'],
    ['', 'x', 'evaluate(x)', 'x', '2x'],
    ['', 'p', 'evaluate(p.a*ReleaseHold(Hold(t*x)))', '{a: 2, b: x}', '12t'],
  ])('CE-4773: %s, %s in %s', (pre, param, term, arg, expected) => {
    const body = `D(sum(t*(${term}), (x, 1, 2)), t)`;
    const call = (expr: string) =>
      `${pre}\nfunction g(${param}) { ${expr} }\ng(${arg})`;
    expect(run(call(body))).toBe(expected);
    expect(run(call(`[${body} for i in 1..1]`))).toBe(`[${expected}]`);
    expect(run(call(`z => ${body}`) + '(1)')).toBe(expected);
  });

  test.each(['h(p) + x', 'h(p) + a', 'p + h(x)'])(
    'CE-4773: %s stores the original symbol once',
    (term) => {
      const pre =
        'let a = x\nlet b = 0\nlet n = 0\n' +
        'function h(z) scope { n = n + 1; b = z; z }\n';
      const body = `D(sum(t*evaluate(${term}), (x, 1, 2)), t)`;
      for (const [expr, call] of [
        [body, 'g(x)'],
        [`z => ${body}`, 'g(x)(1)'],
      ])
        expect(
          run(`${pre}function g(p) scope { ${expr} }\n[${call}, b, n]`)
        ).toBe('[2x + 3,x,1]');
    }
  );

  test('CE-4773: an asynchronous request preserves both bindings', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      'let a = x\nfunction g(p) { D(sum(t*evaluate(a + p), (x, 1, 2)), t) }\ng(x)'
    );
    expect(value!.toString()).toBe('2x + 3');
  });

  test('the witnesses', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function g(p) { D(sum(t*evaluate(p), (x, 1, 2)), t) }',
        'print(g(t*x))',
        'function e(p) { limit((j => j*t*evaluate(p))(3), t, 2) }',
        'print(e(t))',
        'function d(p) { D(t => evaluate(p)*t, j) }',
        'print(d(t*j))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual(['4t * x', '12', 't * t_1']);
  });

  // The value during the call, and in a list and a function that the call
  // returns.
  test.each([
    ['D(sum(t*evaluate(p), (x, 1, 2)), t)', 't*x', '4t * x'],
    ['D(sum(t*x*evaluate(p), (x, 1, 2)), t)', 't*x', '6t * x'],
    ['D(sum(t*evaluate(p + 1), (x, 1, 2)), t)', 't*x', '4t * x + 2'],
    ['D(sum(t*x*evaluate(p)*p, (x, 1, 2)), t)', 'x', '3x^2'],
    ['D(product(t*evaluate(p), (x, 1, 2)), t)', 'x', '2t * x^2'],
    ['integrate(sum(j*evaluate(p), (x, 1, 2)), (j, 0, 1))', 'x', 'x'],
    ['limit(t => sum(evaluate(p)*t, (x, 1, 2)), 2)', 't*x', '8x'],
    ['jacobianMatrix(sum(y*evaluate(p), (x, 1, 2)), [y])', 'x', '[2x]'],
    ['D(t => evaluate(p)*t, j)', 't*j', 't * "t_1"'],
    // A bound is outside the scope of the index.
    ['D(sum(integrate(t*s, (s, 0, evaluate(p))), (x, 1, 2)), t)', 'x', 'x^2'],
    // The literal that the operand applies.
    ['limit((j => j*t*evaluate(p))(3), t, 2)', 't', '12'],
    ['limit((j => j*t*evaluate(p))(3), t, 2)', 't*j', '12j'],
    ['limit(3 |> (j => j*t*evaluate(p)), t, 2)', 't*j', '12j'],
    ['limit((() => t*evaluate(p))(), t, 2)', 't', '4'],
    ['D((j => j*t*evaluate(p)*p)(3), t)', 't*j', '9j^2 * t^2'],
    [
      'D((j => sum(x*j*t*evaluate(p), (x, 1, 2)))(3), t)',
      't*x*j',
      '18j * t * x',
    ],
    // The argument has no name of an index.
    ['D(sum(t*evaluate(p), (x, 1, 2)), t)', '5', '10'],
    // A quotation that the program releases is syntax.
    ['D(sum(t*ReleaseHold(p), (x, 1, 2)), t)', 'Hold(x)', '3'],
    // The operand reads the index and a value with the same name.
    ['D(sum(t*evaluate(p + x), (x, 1, 2)), t)', 'x', '2x + 3'],
    ['D(sum(t*evaluate(p*x), (x, 1, 2)), t)', 't*x', '6t * x'],
    [
      'D(sum(t*evaluate(p + x), (x, 1, 2)), t)',
      'x + x_1',
      '2x + 2 * "x_1" + 3',
    ],
    // An index that an `evaluate` supplies, and another index with its name.
    [
      'D(sum(t*x, (evaluate(p), 1, 2)) + sum(t*evaluate(p), (x, 1, 2)), t)',
      'x',
      '2x + 3',
    ],
    // The initializer of a local reads the parameter that the local hides.
    ['limit(3 |> (j => { let p = evaluate(p); j*t*p }), t, 2)', 't', '12'],
    ['D(sum(t*evaluate(2*ReleaseHold(p)), (x, 1, 2)), t)', 'Hold(t*x)', '12t'],
    // A record.
    ['D(sum(t*evaluate(p.a), (x, 1, 2)), t)', '{a: t*x}', '4t * x'],
    // A block with a local that the `evaluate` does not read.
    [
      'limit(t => { let u = 3; t*u*sum(evaluate(p*m), (m, 1, 2)) }, 2)',
      't',
      '36',
    ],
    // The name of a function that the argument calls.
    ['D((f => f(t)*evaluate(p))(x => x^2), t)', 'f(3)', '2t * f(3)'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
    expect(
      run(`function g(p) { [${body} for i in 1..1] }\ng(${argument})`)
    ).toBe(`[${expected}]`);
    expect(run(`function g(p) { z => ${body} }\ng(${argument})(1)`)).toBe(
      expected
    );
  });

  // A name of the formula: the index binds it.
  test.each([
    ['D(sum(t*evaluate(x), (x, 1, 2)), t)', '3'],
    ['D(sum(t*ReleaseHold(Hold(x)), (x, 1, 2)), t)', '3'],
    ['let q = Hold(x*t)\nD(sum(ReleaseHold(q), (x, 1, 2)), t)', '3'],
    ['let nm = "x"\nD(sum(t*evaluate(symbol(nm)), (x, 1, 2)), t)', '3'],
    ['function g(p) { D(sum(t*x, (evaluate(p), 1, 2)), t) }\ng(x)', '3'],
    [
      'function g(p) { D(sum(t*x*evaluate(p), (evaluate(p), 1, 2)), t) }\ng(x)',
      '5',
    ],
    // The parameter of the function and the index have the same name.
    ['function g(x) { D(sum(t*evaluate(x), (x, 1, 2)), t) }\ng(t*x)', '4t * x'],
    // The value of a variable of the program is read in place.
    ['let a = x\nD(sum(t*evaluate(a), (x, 1, 2)), t)', '3'],
    ['let x = 5\nD(sum(t*evaluate(x), (x, 1, 2)), t)', '10'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  // The value during the call and the value that leaves it are the same.
  test.each([
    // A parameter has the name of the index.
    ['function g(p, x) { B }\ng(x, 7)', '2x + 14'],
    // The variable `x` of the program has a value.
    ['let x = 5\nhold g(p) = B\ng(x)', '20'],
  ])('%s', (source, expected) => {
    const body = 'D(sum(t*evaluate(p + x), (x, 1, 2)), t)';
    expect(run(source.replace('B', body))).toBe(expected);
    expect(run(source.replace('B', `[${body} for i in 1..1]`))).toBe(
      `[${expected}]`
    );
  });

  test('a released quotation next to a parameter', () => {
    expect(
      run(
        'let q = Hold(1)\nfunction g(p) { D(sum(t*evaluate(p + ReleaseHold(q)), (x, 1, 2)), t) }\ng(x)'
      )
    ).toBe('2x + 2');
  });

  // It reads a name that the literal binds, not the one of the program.
  test.each([
    ['let j = 9\nlimit((j => t*evaluate(j))(3), t, 2)', '6'],
    ['let u = 9\nlimit((j => { let u = j; t*evaluate(u) })(3), t, 2)', '6'],
    ['let u = 9\nlimit(3 |> (j => { let u = j; t*evaluate(u) }), t, 2)', '6'],
    [
      'let x = 9\nlimit(3 |> (j => sum(j*t*evaluate(x), (x, 1, 2))), t, 2)',
      '18',
    ],
    ['let k = 9\nlimit((j => match j { k => evaluate(k)*t })(3), t, 2)', '6'],
    [
      'let k = 9\nintegrate((j => match j { k => evaluate(k)*t })(3), (t, 0, 1))',
      '3/2',
    ],
    [
      'let k = 9\nlimit((j => if let k: number = j { t*evaluate(k) } else { t })(3), t, 2)',
      '6',
    ],
    [
      'function g(p) { limit((j => match j { k => k*t*evaluate(p) })(3), t, 2) }\ng(k)',
      '6k',
    ],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a name that the literal assigns is not read before', () => {
    expect(
      run('let k = 1\nlimit((j => { k = j; t*evaluate(k) })(3), t, 2)')
    ).toContain('Evaluate(k)');
  });

  test('a quotation keeps an evaluate in an applied literal', () => {
    expect(
      run('function g(p) { ReleaseHold(Hold((j => j*evaluate(p))(3))) }\ng(j)')
    ).toBe('3j');
  });

  test('each occurrence runs once', () => {
    const source = (body: string) =>
      `let n = 0\nfunction h() scope { n = n + 1; n }\n[${body}, n]`;
    const sum = 'sum(t*evaluate(h()) + t^2*evaluate(h()), (x, 1, 2))';
    expect(run(source(`D(${sum}, t)`))).toBe('[8t + 2,2]');
    expect(run(source('limit((j => j*t*evaluate(h()))(3), t, 2)'))).toBe(
      '[6,1]'
    );
  });

  test('with evaluateAsync()', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      'function g(p) { D(sum(t*evaluate(p), (x, 1, 2)), t) }\ng(t*x)'
    );
    expect(value!.toString()).toBe('4t * x');
  });
});

describe('CE-4771: a written evaluate that calls a function', () => {
  test('the witness', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function g(p) { let f = y => p*y; D(sum(t*evaluate(f(2)), (x, 1, 2)), t) }',
        'print(g(x))',
        'function h(f) { D(sum(t*evaluate(f(2)), (x, 1, 2)), t) }',
        'print(h(y => x*y))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual(['4x', '4x']);
  });

  // The value during the call, and in a list and a function that the call
  // returns.
  const sum = (term: string) => `D(sum(t*evaluate(${term}), (x, 1, 2)), t)`;
  test.each([
    ['let f = y => p*y; ', sum('f(2)'), 'x', '4x'],
    ['let f = y => p*y; ', sum('f(2)'), 't*x', '8t * x'],
    ['let f = y => x*y; ', sum('f(2)'), '1', '4x'],
    ['function f(y) { p*y }; ', sum('f(2)'), 'x', '4x'],
    ['', sum('p(2)'), 'y => x*y', '4x'],
    ['', sum('(p[1])(2)'), '[y => x*y]', '4x'],
    ['', sum('sum(map(p, [1, 2]))'), 'y => x*y', '6x'],
    // The names of a function that it calls, and of a local that it reads.
    ['let f = y => p*y; let k = y => f(y) + 1; ', sum('k(2)'), 'x', '4x + 2'],
    ['let q = p + 1; let f = y => q*y; ', sum('f(2)'), 'x', '4x + 4'],
    // The operand has the index too.
    ['let f = y => p*y; ', sum('f(x)'), 'x', '3x'],
    ['let f = y => p*y; ', sum('f(2) + x'), 'x', '4x + 3'],
    ['let f = y => p*y; ', sum('f(x) + p'), 'x', '5x'],
    ['let f = y => p*y; ', sum('f(2) + p + x'), 'x', '6x + 3'],
    ['let f = y => p*y; ', sum('f(2) + symbol("x")'), 'x', '4x + 3'],
    ['let f = y => p*y; ', sum('f(2) + std::symbol("x")'), 'x', '4x + 3'],
    ['let f = y => p*y; ', sum('f(2) + ReleaseHold(Hold(x))'), 'x', '4x + 3'],
    ['let f = y => p*y; ', sum('sum(f(x)*x, (x, 1, 3))'), 'x', '28x'],
    [
      'let f = y => p*y; ',
      sum('f(2) + x + sum(std::symbol("z", k), (k, 1, 2))'),
      'x',
      '4x + 2 * "z1" + 2 * "z2" + 3',
    ],
    // The variable of an operator whose value is an expression in it.
    ['let f = y => p*y; ', sum('D(x^2, x) + f(0)'), 'x', '6'],
    ['let f = y => p*y; ', sum('D(x^2, x) + f(2)'), 'x', '4x + 6'],
    ['let f = y => p*y; ', sum('integrate(x, x) + f(2)'), 'x', '4x + 5/2'],
    ['let f = y => p*y; ', sum('D(x^2, x) + f(2) + x'), 'x', '4x + 9'],
    ['', sum('p(x)'), 'y => x*y', '3x'],
    ['', sum('p(2) + x'), 'y => x*y', '4x + 3'],
    ['', sum('p(x)'), 'y => 7*y', '21'],
    // The parameter of an applied literal.
    [
      'let f = y => p*y; ',
      'limit((j => j*t*evaluate(f(2)))(3), t, 2)',
      'j',
      '12j',
    ],
  ])('%s%s with %s', (locals, body, argument, expected) => {
    expect(run(`function g(p) { ${locals}${body} }\ng(${argument})`)).toBe(
      expected
    );
    expect(
      run(`function g(p) { ${locals}[${body} for i in 1..1] }\ng(${argument})`)
    ).toBe(`[${expected}]`);
    expect(
      run(`function g(p) { ${locals}z => ${body} }\ng(${argument})(1)`)
    ).toBe(expected);
  });

  test.each([
    // A function of the program.
    [`function f(y) { x*y }\n${sum('f(2)')}`, '4x'],
    [`function f(y) { x*y }\n${sum('f(x)')}`, '3x'],
    [`let L = [y => x*y]\n${sum('(L[1])(2)')}`, '4x'],
    [
      `function k(y) { x*y }\nfunction g(p) { ${sum('(p[1])(2)')} }\ng([k])`,
      '4x',
    ],
    // The name in the value of a variable of the program, and a computed name, are
    // names of the formula.
    [
      `let a = x\nfunction g(p) { let f = y => p*y; ${sum('f(2) + a')} }\ng(x)`,
      '4x + 3',
    ],
    [
      `let nm = "x"\nfunction g(p) { let f = y => p*y; ${sum('f(2) + symbol(nm)')} }\ng(x)`,
      '4x + 3',
    ],
    [
      `let nm = "x"\nfunction g(p) { let f = y => p*y; ${sum('f(2) + std::symbol(nm)')} }\ng(x)`,
      '4x + 3',
    ],
    // A list or a record of the program with a formula and a function.
    [`let L = [x, y => x*y]\n${sum('L[1]')}`, '3'],
    [`let r = {a: x, f: y => x*y}\n${sum('r.a')}`, '3'],
    // The name of the index has a value.
    [`let x = 5\nfunction f(y) { x*y }\n${sum('f(2) + x')}`, '30'],
    // A function with an effect runs once.
    [
      `let n = 0\nfunction g(p) scope { let f = y => do { n = n + 1; p*y }; ${sum('f(2) + x')} }\n[g(x), n]`,
      '[4x + 3,1]',
    ],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('with evaluateAsync()', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      `function g(p) { let f = y => p*y; ${sum('f(x)')} }\ng(x)`
    );
    expect(value!.toString()).toBe('3x');
  });
});

describe('CE-4767: an evaluate that reads a literal parameter and a formula', () => {
  test('the witness', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function g(p) { limit((j => j*t*evaluate(p + j))(3), t, 2) }',
        'print(g(t))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual(['30']);
  });

  test.each([
    ['limit((j => j*t*evaluate(p + j))(3), t, 2)', 't', '30'],
    ['limit((j => j*t*evaluate(p + j))(3), t, 2)', 't*j', '6(2j + 3)'],
    ['limit((j => j*t*evaluate(p + j))(3), t, 2)', '[t, 1]', '[30,24]'],
    ['limit((j => j*t*evaluate(p.a + j))(3), t, 2)', '{a: t}', '30'],
    ['limit((j => j*t*std::evaluate(p + j))(3), t, 2)', 't', '30'],
    ['limit(3 |> (j => j*t*evaluate(p + j)), t, 2)', 't', '30'],
    ['limit(t => (j => j*t*evaluate(p + j))(3), 2)', 't', '30'],
    ['limit((j => t*evaluate(evaluate(p*j) + j))(3), t, 2)', 't', '18'],
    ['D((j => j*t*evaluate(p + j))(3), t)', 't', '6t + 9'],
    ['D((j => j*t*evaluate(p*j))(3), t)', 't*j', '18j * t'],
    ['D(D((j => j*u*t*evaluate(p + j))(3), u), t)', 't', '6t + 9'],
    ['integrate((j => j*evaluate(p + j))(3), (t, 0, 1))', 't', '21/2'],
    ['solve((j => evaluate(p + j))(3) == 4, t)', 't', '[1]'],
    // It reads a local or an index of the literal, or the parameter of a literal
    // below it.
    ['limit((j => { let u = j; t*evaluate(u*p) })(3), t, 2)', 't', '12'],
    [
      'limit((j => sum(j*t*evaluate(p*j*x), (x, 1, 2)))(3), t, 2)',
      't*x',
      '108x',
    ],
    [
      'limit((k => sum(map(j => t*evaluate(j*p), [1, 2])))(3), t, 2)',
      't',
      '12',
    ],
    // The parameter of the literal hides the one of the function.
    ['limit((p => t*evaluate(p))(3), t, 2)', 't', '6'],
    // A function of the literal, and a block with a local.
    [
      'limit((j => { let f = x => x^2; t*evaluate(f(p + j)) })(3), t, 2)',
      't',
      '50',
    ],
    ['limit((j => t*evaluate(do { let y = p*j; y*t }))(3), t, 2)', 't', '24'],
    // The formula is the argument of the literal.
    ['D((j => t*evaluate(j^2))(p), t)', 't', '3t^2'],
    // A loop.
    [
      'limit((j => { let r = 0; for k in 1..evaluate(j) { r = r + evaluate(p*k) }; r*t })(3), t, 2)',
      't',
      '24',
    ],
    [
      'limit((j => { let r = 0; let k = 0; while k < evaluate(j) { k = k + 1; r = r + evaluate(p*j) }; r*t })(3), t, 2)',
      't',
      '36',
    ],
    // The bound of an index.
    [
      'limit((j => t*sum(evaluate(p*j*k), (k, 1, evaluate(j))))(3), t, 2)',
      't*k',
      '72k',
    ],
    // It reads the variable, and no parameter of the function.
    ['D((j => j*t*evaluate(t + j))(3), t)', '1', '6t + 9'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
    expect(
      run(`function g(p) { [${body} for i in 1..1] }\ng(${argument})`)
    ).toBe(`[${expected}]`);
    expect(run(`function g(p) { z => ${body} }\ng(${argument})(1)`)).toBe(
      expected
    );
  });

  test('a function argument', () => {
    expect(
      run(
        'function g(p, f) { limit((j => t*evaluate(f(p + j)))(3), t, 2) }\ng(t, x => x^2)'
      )
    ).toBe('50');
  });

  test.each([
    // An effect: a random number, a write in the operand or in a called function.
    'function g(p) { D((j => t*evaluate(p + j + random()))(3), t) }\ng(t)',
    'let n = 0\nfunction g(p) scope { D((j => t*evaluate(p + j + do { n = n + 1; 0 }))(3), t) }\ng(t)',
    'let n = 0\nfunction c() scope { n = n + 1; n }\nfunction g(p) scope { D((j => t*evaluate(p + j + c()))(3), t) }\ng(t)',
    // An effect next to a function argument, and a write next to a local.
    'function g(p, f) { D((j => t*evaluate(f(p + j) + random()))(3), t) }\ng(t, x => x^2)',
    'function g(p, f) { D((j => t*evaluate(f(p + j) + std::random()))(3), t) }\ng(t, x => x^2)',
    'let n = 0\nfunction c(x) scope { n = n + 1; x }\nfunction g(p) scope { D((j => t*evaluate(p + j + c(do { let y = j; y })))(3), t) }\ng(t)',
    // A name that the formula assigns.
    'let n = 0\nfunction g(p) scope { D((j => { n = n + 1; t*evaluate(p + j + n) })(3), t) }\ng(t)',
    // An argument of a function that holds it.
    'hold h(e) = D(e, t)\nfunction g(p) { limit((j => t*h(evaluate(p^2*j)))(3), t, 2) }\ng(t)',
  ])('it waits for the call of the literal: %s', (source) => {
    expect(run(source)).toContain('Evaluate(');
  });

  test.each(['polynomialDegree(x^3, V)', 'factor(x^2 - 1, V)'])(
    'it asks for a variable: %s',
    (call) => {
      const term = call.replace('V', 'evaluate(p[j])');
      expect(
        run(`function g(p) { limit((j => t*${term})(1), t, 2) }\ng([3])`)
      ).toContain('incompatible-type');
    }
  );

  test.each(['b: p + j', '...[p, j]'])(
    'an argument of evaluate stays its argument: %s',
    (argument) => {
      const { diagnostics } = executeEpsil(
        new ComputeEngine(),
        `function f(a) { a }\nfunction g(p) { limit((j => t*f(evaluate(${argument})))(3), t, 2) }\ng(1)`
      );
      expect(diagnostics.length).toBeGreaterThan(0);
    }
  );

  test('with evaluateAsync()', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      'function g(p) { limit((j => j*t*evaluate(p + j))(3), t, 2) }\ng(t)'
    );
    expect(value!.toString()).toBe('30');
  });
});

describe('CE-4765: a written evaluate in a calculus operator inside another one', () => {
  test('the witness', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function g(p) { D(sum(limit(u*t*evaluate(p), u, 2), (x, 1, 2)), t) }',
        'print(g(t*x))',
        'function h(p) { limit(limit(u*t*evaluate(p), u, 3), t, 2) }',
        'print(h(t))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual(['8t * x', '12']);
  });

  // The value during the call, and in a list and a function that the call
  // returns.
  const both = (term: string) =>
    `limit(limit(u*t*evaluate(${term}), u, 3), t, 2)`;
  test.each([
    ['', 'D(sum(limit(u*t*evaluate(p), u, 2), (x, 1, 2)), t)', 't*x', '8t * x'],
    ['', both('p'), 'u*t', '36'],
    ['', both('p'), 'y', '6y'],
    ['', both('p'), '[t, 1]', '[12,6]'],
    ['', both('p + u'), 't', '30'],
    ['', both('p*t'), 't', '24'],
    ['', 'D(D(u*t*evaluate(p), u), t)', 't*u', '4t * u'],
    ['', 'D(D(D(u*t*v*evaluate(p), v), u), t)', 't*u*v', '8t * u * v'],
    ['', 'D(integrate(t*u*evaluate(p), (u, 0, 1)), t)', 't', 't'],
    ['', 'integrate(D(u*t*evaluate(p), u), (t, 0, 1))', 't', '1/3'],
    ['', 'limit(sum(solve(u + t*evaluate(p) == 0, u)), t, 2)', 't', '-4'],
    ['', 'limit(t => limit(u => u*t*evaluate(p), 3), 2)', 't*u', '36'],
    ['', 'limit(std::limit(u*t*evaluate(p), u, 3), t, 2)', 't', '12'],
    // The name of an index, of a literal parameter or of a local.
    ['', 'D(sum(limit(u*t*evaluate(p*x), u, 2), (x, 1, 2)), t)', 't', '12t'],
    [
      '',
      'D(sum(limit(u*t*evaluate(p + x), u, 2), (x, 1, 2)), t)',
      'x',
      '4x + 6',
    ],
    ['', 'limit((j => limit(u*t*j*evaluate(p), u, 3))(4), t, 2)', 't*j', '48j'],
    ['', 'limit((j => limit(u*t*evaluate(p + j), u, 3))(4), t, 2)', 't', '36'],
    [
      '',
      'limit(do { let k = 5; limit(u*t*k*evaluate(p), u, 3) }, t, 2)',
      'k',
      '30k',
    ],
    [
      '',
      'limit(do { let k = 5; limit(u*t*evaluate(p*k), u, 3) }, t, 2)',
      't',
      '60',
    ],
    // A variable of the program that holds a part of the formula.
    ['let a = t', both('a'), '1', '12'],
    ['let a = t', both('p + a'), 't', '24'],
    [
      'let a = t',
      'D(sum(limit(u*t*evaluate(a*x), u, 2), (x, 1, 2)), t)',
      '1',
      '12t',
    ],
    ['let a = t', 'D((j => t*evaluate(a + j))(4), t)', '1', '2t + 4'],
    [
      'let a = t',
      'D((j => limit(u*t*evaluate(a + j), u, 2))(4), t)',
      '1',
      '4t + 8',
    ],
    // A name that is bound between the operators is not a variable of the program.
    [
      'let k = 9',
      'limit(sum(limit(u*t*evaluate(k), u, 3), (k, 1, 2)), t, 2)',
      't',
      '18',
    ],
    [
      'let j = 9',
      'limit(sum(map(j => limit(u*t*evaluate(j), u, 3), [1, 2])), t, 2)',
      't',
      '18',
    ],
    [
      'let u = 9',
      'limit((j => limit(t*evaluate(j + u), u, 3))(4), t, 2)',
      't',
      '26',
    ],
    ['let u = 9', both('p + u'), 't', '66'],
    ['let t = 9', both('t'), '1', '12'],
    // The same names around a function literal that is in the formula.
    ['let t = 9', 'limit((j => t*evaluate(t + j))(3), t, 2)', '1', '10'],
    [
      'let u = 9',
      'limit(limit((j => t*evaluate(u + j))(4), u, 3), t, 2)',
      '1',
      '14',
    ],
    ...['', 'let k = 9'].flatMap((pre) => {
      const applied = '(j => t*evaluate(k + j))(3)';
      return [
        [pre, `D(sum(${applied}, (k, 1, 2)), t)`, '1', '9'],
        [pre, `limit(sum([${applied} for k in 1..2]), t, 2)`, '1', '18'],
        [pre, `limit(sum(map(k => ${applied}, [1, 2])), t, 2)`, '1', '18'],
        [
          pre,
          `limit(do { let s = 0; for k in 1..2 { s = s + ${applied} }; s }, t, 2)`,
          '1',
          '18',
        ],
        [
          pre,
          `limit(limit(sum(u*${applied}, (k, 1, 2)), u, 1), t, 2)`,
          '1',
          '18',
        ],
      ];
    }),
    [
      '',
      'limit(do { let k = 5; (j => t*evaluate(k + j))(3) }, t, 2)',
      '1',
      '16',
    ],
  ])('%s: %s with %s', (pre, body, argument, expected) => {
    const call = (expr: string) =>
      `${pre}\nfunction g(p) { ${expr} }\ng(${argument})`;
    expect(run(call(body))).toBe(expected);
    expect(run(call(`[${body} for i in 1..1]`))).toBe(`[${expected}]`);
    expect(run(call(`z => ${body}`) + '(1)')).toBe(expected);
  });

  test('an operand with an effect runs once', () => {
    const pre = 'let n = 0\nfunction h(z) scope { n = n + 1; z }\n';
    const body = 'sum(limit(u*t*evaluate(h(p)), u, 3), (x, 1, 2))';
    expect(
      run(`${pre}function g(p) scope { limit(${body}, t, 2) }\n[g(t), n]`)
    ).toBe('[24,1]');
  });

  test('an operand with an effect reads the variable of the outer operator', () => {
    const pre = 'let n = 0\nlet t = 9\nfunction h(z) scope { n = n + 1; z }\n';
    expect(run(`${pre}[D(D(u*t*evaluate(h(t)), u), t), n]`)).toBe('[2t,1]');
  });

  test('a name that the formula assigns stays a request of the inner operator', () => {
    expect(
      run(
        'function g(p) { let k = 1; limit(do { k = 5; limit(u*t*evaluate(k), u, 3) }, t, 2) }\ng(1)'
      )
    ).toContain('Evaluate(k)');
  });

  test('with evaluateAsync()', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      `function g(p) { ${both('p')} }\ng(t)`
    );
    expect(value!.toString()).toBe('12');
  });
});

describe('CE-4775: a written evaluate that reads a local or a parameter of the formula', () => {
  test('the witness', () => {
    expect(
      printed(
        [
          'print(limit(t => { let u = 3; t*evaluate(u) }, 2))',
          'function g(p) { limit(t => { let u = 3; t*evaluate(p + u) }, 2) }',
          'print(g(w))',
          'print(g(u))',
        ].join('\n')
      )
    ).toEqual(['6', '2(w + 3)', '2(u + 3)']);
  });

  test('a variable of the program with the name of a parameter or a local', () => {
    expect(
      printed(
        [
          'let j = 9',
          'print(limit(sum(map(j => t*evaluate(j), [1, 2])), t, 2))',
          'print(limit(t => { let f = j => t*evaluate(j); f(2) }, 2))',
          'print(limit(t => { let j = 3; t*evaluate(j) }, 2))',
          'print(limit({f: j => t*evaluate(j)}.f(3), t, 2))',
        ].join('\n')
      )
    ).toEqual(['6', '4', '6', '6']);
  });

  test.each([
    // The local and the formula of the caller.
    ['limit(t => { let u = 3; t*evaluate(p + u) }, 2)', 't', '10'],
    ['limit(t => { let u = 3; t*evaluate(p + u) }, 2)', '[t, 1]', '[10,8]'],
    ['limit(t => { let u = t; evaluate(u*p) }, 2)', 't', '4'],
    ['limit(t => { let u = 3; let v = evaluate(u + 1); t*v*p }, 2)', 't', '16'],
    ['limit(t => { let (u, v) = (3, 4); t*evaluate(u*v*p) }, 2)', 't', '48'],
    ['limit(t => { let r = {a: 3}; t*evaluate(r.a*p) }, 2)', 't', '12'],
    ['limit(t => { let n = 0; n = n + 1; t*evaluate(n*p) }, 2)', 't', '4'],
    [
      'limit(t => { let u = 3; if t > 1 { let v = u; t*evaluate(v*p) } else { 0 } }, 2)',
      't',
      '12',
    ],
    ['D(do { let u = 3; t*evaluate(p + u) }, t)', 't', '2t + 3'],
    [
      'limit(t => limit(v => { let u = 3; v*t*evaluate(u*p) }, 5), 2)',
      't',
      '60',
    ],
    // Another name bound around it does not make it wait.
    [
      'limit(t => { let u = 3; t*u*sum(evaluate(p*m), (m, 1, 2)) }, 2)',
      't',
      '36',
    ],
    [
      'limit(t => { let u = 3; match u { k => t*k*evaluate(p) } }, 2)',
      't',
      '12',
    ],
    [
      'limit(t => { let k = 7; match 3 { k => t*k*evaluate(p) } }, 2)',
      't',
      '12',
    ],
    [
      'limit(t => { let k = 1; t*k*evaluate(sum(k*p, (k, 1, 2))) }, 2)',
      't',
      '12',
    ],
    ['limit(sum(map(j => j*t*evaluate(j*p), [1, 2])), t, 2)', 't', '20'],
    // The operand binds a name of the local, so it does not read the local.
    ['D(do { let k = 5; t*k*evaluate(sum(k*p, (k, 1, 2))) }, t)', 't', '30t'],
    [
      'integrate(do { let k = 5; t*k*evaluate(sum(k*p, (k, 1, 2))) }, (t, 0, 1))',
      't',
      '5',
    ],
    [
      'D(do { let j = 1; t*j*evaluate(sum(map(j => j*p, [1, 2]))) }, t)',
      't',
      '6t',
    ],
    // The local and the formula in a case of a `match`.
    [
      'limit(t => { let u = 3; match 4 { 4 => t*evaluate(p + u) } }, 2)',
      't',
      '10',
    ],
    [
      'limit(t => { let u = 3; match u { k => t*evaluate(p*u*k) } }, 2)',
      't*u',
      '36u',
    ],
    ['limit(t => (j => match 4 { 4 => t*evaluate(p + j) })(3), 2)', 't', '10'],
    [
      'limit(t => { let f = z => z*2; match 4 { 4 => t*evaluate(f(p)) } }, 2)',
      't',
      '8',
    ],
    [
      'limit(t => { let u = 3; match 4 { 4 => t*evaluate(sum(k*p*u, (k, 1, 2))) } }, 2)',
      't*k',
      '36k',
    ],
    [
      'limit(t => { let u = 3; match 4 { 4 => t*evaluate(sum(map(k => k*p*u, [1, 2]))) } }, 2)',
      't',
      '36',
    ],
    // The value of a derivative or of an indefinite integral is a function of its
    // variable, so the operand reads it.
    ['limit(t => { let x = 3; t*evaluate(D(x^2, x)) }, 2)', '1', '12'],
    ['limit(t => { let x = 3; t*evaluate(integrate(2x, x)) }, 2)', '1', '18'],
    ['limit((x => t*evaluate(D(x^2*p, x)))(3), t, 2)', 'x*t', '108'],
    // A literal with no parameter.
    ['limit(t*(() => { let u = 3; evaluate(u*p) })(), t, 2)', 't', '12'],
    // An index or a parameter that hides the local.
    [
      'limit(t => { let k = 7; t*sum(evaluate(k*p), (k, 1, 2)) + k }, 2)',
      't',
      '19',
    ],
    [
      'limit(t => { let k = 7; t*sum(evaluate(k*p), (k, 1, evaluate(k - 5))) }, 2)',
      't',
      '12',
    ],
    [
      'limit(t => { let u = 3; sum(map(u => t*evaluate(u*p), [1, 2])) }, 2)',
      't',
      '12',
    ],
    // The argument of a function that the block declares.
    ['limit(t => { let f = z => z*3; evaluate(f(t)) }, 2)', '1', '6'],
    ['limit(t => { let f = z => z*3; f(evaluate(p)) }, 2)', 't', '6'],
    ['limit(t => { let f = z => z*3; t*f(evaluate(p)) }, 2)', 't*z', '12z'],
    [
      'limit(t => { let f = z => z*3; t*evaluate(f(evaluate(p))) }, 2)',
      't',
      '12',
    ],
    [
      'limit(t => { let u = 3; let g = z => u*z; t*evaluate(g(p)) }, 2)',
      't',
      '12',
    ],
    // The function that a field of a written record holds.
    ['limit({f: z => z*p}.f(3), t, 2)', 't', '6'],
    ['limit({f: z => z*evaluate(z*p)}.f(3), t, 2)', 't*z', '18z'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
    expect(
      run(`function g(p) { [${body} for i in 1..1] }\ng(${argument})`)
    ).toBe(`[${expected}]`);
    expect(run(`function g(p) { z_2 => ${body} }\ng(${argument})(1)`)).toBe(
      expected
    );
  });

  test.each(['sum(k*a*j, (k, 1, 2))', 'sum(map(k => k*a*j, [1, 2]))'])(
    'an index does not capture a name of a program variable: %s',
    (operand) => {
      expect(run(`let a = k\nD((j => t*evaluate(${operand}))(3), t)`)).toBe(
        '9a'
      );
      expect(
        run(`let a = k\nlimit(t => { let j = 3; t*evaluate(${operand}) }, 2)`)
      ).toBe('18a');
    }
  );

  test('a held argument of a function of the program stays as written', () => {
    expect(
      run(
        'let a = 5\nfunction h(y, hold x) { head(x) }\nlimit(t => (j => evaluate(h(j, a)))(3), 2)'
      )
    ).toBe('"Symbol"');
  });

  test('the numeric value of an integral', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'function g(p) { N(integrate(do { let u = 3; t*evaluate(u*p) }, (t, 0, 2))) }\ng(t)'
    );
    expect(value!.toString()).toMatch(/^8\.0+ ± /);
  });

  test('the same node inside and outside the block', () => {
    const ce = new ComputeEngine();
    const raw = { form: 'raw' } as const;
    ce.assign('u', 5);
    const request = ce.function('Evaluate', [ce.expr({ sym: 'u' }, raw)], raw);
    const block = ce.function(
      'Block',
      [ce.expr(['Declare', { sym: 'u' }, { str: 'integer' }, 3], raw), request],
      raw
    );
    const limit = ce.function('Limit', [
      ce.function('List', [block, request], raw),
      ce.expr({ sym: 't' }, raw),
      ce.number(2),
    ]);
    expect(limit.evaluate().toString()).toBe('[3,5]');
  });

  test('with evaluateAsync()', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      'function g(p) { limit(t => { let u = 3; t*evaluate(p + u) }, 2) }\ng(t)'
    );
    expect(value!.toString()).toBe('10');
  });
});

describe('CE-4407: a block of several statements in a calculus operator', () => {
  test('the witness', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function g(p) { [limit(j => { let u = p; u*j }, 2) for i in 1..1] }',
        'print(g(j))',
        'print([limit(j => j*j, 2) for i in 1..1])',
        'function b(p) { limit((j => { let q = j; q*t*p })(3), t, 2) }',
        'print(b(t))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual(['[4]', '[4]', '12']);
  });

  test.each([
    ['limit(j => { let u = p; u*j }, 2)', 'j', '4'],
    ['limit(j => { let u = p; u*j }, 2)', 'k', '2k'],
    ['limit(do { let u = p; u*j }, j, 2)', 'j', '4'],
    ['limit(j => { let (a, b) = (p, 3); a*b*j }, 2)', 'j', '12'],
    ['limit(j => { let u = do { let v = p; v*2 }; u*j }, 2)', 'j', '8'],
    ['limit(j => { let u = p; if j > 0 { u*j } else { 0 } }, 2)', 'j', '4'],
    ['limit(j => { function h(z) { z*3 }; h(p)*j }, 2)', 'j', '12'],
    ['limit(t |> (j => { let q = j; q*t*p }), t, 2)', 't', '8'],
    // A local does not capture a name of the argument.
    ['limit(j => { let u = 3; u*p*j }, 2)', 'u*j', '12u'],
    ['limit(j => { let u = p; u*j }, 2)', 'u*j', '4u'],
    ['[limit(j => { let u = p; u*j }, 2) for i in 1..1]', 'u*i', '[2i * u]'],
    ['limit(j => { let (a, b) = (p, 3); a*b*j }, 2)', 'a*j', '12a'],
    ['limit(j => { function h(z) { z*3 }; h(2)*p }, 2)', 'h*j', '12h'],
    // The initializer of a local reads the parameter that the local hides.
    ['limit(j => { let p = 2*p; p*j }, 2)', 'j', '8'],
    // A statement assigns a local.
    ['limit(j => { let u = p; u = u + p; u*j }, 2)', 'j', '8'],
    [
      'limit(j => { let s = 0; for i in 1..3 { s = s + p*i }; s*j }, 2)',
      'j*i*s',
      '24i * s',
    ],
    [
      'limit(j => { let s = 0; let n = 0; while n < 3 { s = s + p; n = n + 1 }; s }, 2)',
      'j',
      '6',
    ],
    [
      'limit(j => { let s = 0; for i in 1..3 { s += p*i }; s*j }, 2)',
      'j',
      '24',
    ],
    ['limit(j => { let s = 1; s -= p; s*p*j }, 2)', 'j', '-4'],
    ['limit(j => { let a = [p, 1]; a[1] += p; a[1]*j }, 2)', 'j', '8'],
    // A local that hides the parameter is assigned: the reads of the parameter
    // around the local do not change.
    ['limit(j => { let p = 2*p; p = p + 1; p*j }, 2)', 'j', '10'],
    ['limit(j => p*j + do { let p = 1; p = p + 1; p }, 2)', 'j', '6'],
    [
      'limit(j => p*j*reduce([1, 2], (a, b) => { let p = a; p = p + b; p }, 0), 2)',
      'j',
      '12',
    ],
    ['D(p*t*length(map(z => { let p = z; p += 1; p }, [1, 2])), t)', 't', '4t'],
    [
      'integrate(p*t*length(map(z => { let p = z; p = p + 1; p }, [1, 2])), (t, 0, 1))',
      't',
      '2/3',
    ],
    // A name of the argument that is also a parameter with a value.
    ['(k => limit(j => { let u = p; u*k*j }, 2))(3)', 'k*j', '12k'],
    // An operator in the block.
    ['limit(j => { let u = limit(p*t*j, t, 3); u }, 2)', 't*j', '36'],
    // The value leaves the call.
    ['[limit(j => { let u = p; u*k*j }, 2) for k in 1..2]', 'j', '[4,8]'],
    ['map(k => limit(j => { let u = p; u*k*j }, 2), [1, 2])', 'j', '[4,8]'],
    ['limit(j => { let u = p; u*j }, 2)', '[j, 1]', '[4,2]'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
  });

  test('in a returned function', () => {
    expect(
      run('function g(p) { k => limit(j => { let u = p; u*j }, k) }\ng(j)(3)')
    ).toBe('9');
  });

  // `row(p)[1] += 1` writes no name: `p` is read. The limit has no value, also
  // with the formula written.
  test('the write of an element of a computed value', () => {
    const row = 'function row(q) { arrayFrom([1, 2]) }\n';
    expect(
      run(
        `${row}function g(p) { limit(j => { row(p)[1] += 1; p*j }, 2) }\ng(j)`
      )
    ).toBe(run(`${row}limit(j => { row(j)[1] += 1; j*j }, 2)`));
  });

  // The key `value` of the attributes of a declaration is not a name.
  test('names with the spelling of the key of a declaration', () => {
    expect(
      run('function g(value) { limit(j => { let u = value; u*j }, 2) }\ng(j)')
    ).toBe('4');
    expect(
      run(
        'function g(p) { limit(j => { let value = 3; let u = p*value; u*j }, 2) }\ng(j)'
      )
    ).toBe('12');
  });

  // These operators have no value for a block, also with the formula written.
  test.each([
    ['D(j => { let u = P; u*j }, j)', 'j'],
    ['integrate(j => { let u = P; u*j }, (j, 0, 1))', 'j'],
    ['D((j => { let q = j; q*t*P })(3), t)', 't'],
  ])('%s is the same as with %s written', (body, argument) => {
    expect(
      run(`function g(p) { ${body.replace('P', 'p')} }\ng(${argument})`)
    ).toBe(run(body.replace('P', argument)));
  });

  test.each([
    [{ dict: { value: { sym: 'p' } } }],
    [['Dictionary', ['KeyValuePair', 'value', 'p']]],
  ])('a declaration given as MathJSON: %j', (attributes) => {
    const ce = new ComputeEngine();
    const block = [
      'Block',
      ['Declare', 'u', attributes],
      ['Multiply', 'u', 'j'],
    ];
    const limit = ['Limit', ['Function', block, 'j'], 2];
    ce.assign('g', ce.expr(['Function', limit, 'p'] as any));
    expect(
      ce
        .expr(['g', ['Sin', 'j']])
        .evaluate()
        .toString()
    ).toBe('2sin(2)');
  });
});

function printed(source: string): string[] {
  const lines: string[] = [];
  const ce = new ComputeEngine();
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  expect(executeEpsil(ce, source).diagnostics).toEqual([]);
  return lines;
}

describe('CE-4743: a record in the operand of a calculus operator', () => {
  test('the witness', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      'function g(p) { limit(({a: p}).a*j, j, 2) }\nprint(g(j))'
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual(['4']);
  });

  test.each([
    ['limit(j => { let u = {a: p}; u.a*j }, 2)', 'j', '4'],
    ['[limit(j => { let u = {a: p}; u.a*j }, 2) for i in 1..1]', 'j', '[4]'],
    ['limit(({"a": p})["a"]*j, j, 2)', 'j', '4'],
    ['limit(({b: {a: p}}).b.a*j, j, 2)', 'j', '4'],
    ['limit(({a: 1, ...{a: p}}).a*j, j, 2)', 'j', '4'],
    ['integrate(({a: p}).a*j, (j, 0, 1))', 'j', '1/3'],
    ['solve(({a: p}).a*j == 4, j)', 'j', '[2,-2]'],
    ['limit(({a: symbol("{p}")}).a^2, x, 3)', '"x"', '9'],
    // The value has no name of the operand.
    ['limit(({a: p}).a*j, j, 2)', '5', '10'],
    ['D(({a: p}).a*j, j)', 't', 't'],
    // A field with the name of the parameter, or of an index.
    ['limit(({p: 3}).p*p*j, j, 2)', 'j', '12'],
    ['limit(({p: p}).p*j, j, 2)', 'j', '4'],
    ['limit(sum(({x: p}).x*t, (x, 1, 2)), t, 3)', 't*x', '18x'],
    ['limit(sum(({x: x}).x*p*t, (x, 1, 2)), t, 3)', 't*x', '27x'],
    // A local with the name of a name of the argument.
    ['limit(j => { let u = {a: p}; u.a*j }, 2)', 'u*j', '4u'],
    // A function in a field.
    ['limit((({f: z => z*p}).f)(3)*j, j, 2)', 'j', '12'],
    ['limit((({f: z => z*p}).f)(3)*j, j, 2)', 'j*z', '12z'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
  });

  test('an index in a field of a sum that is written out', () => {
    expect(
      run('limit(sum(({k: k}).k*symbol("x{k}")^2, (k, 1, 3)), x2, 5)')
    ).toBe('"x1"^2 + 3 * "x3"^2 + 50');
  });

  // The names of an argument that holds a function are names of the caller.
  test.each([
    ['[limit(p.f(3)*j*k, j, 2) for k in 1..2]', '{f: z => z*j}', '[6j,12j]'],
    ['[limit((p.f)(3)*j*k, j, 2) for k in 1..2]', '{f: z => z*j}', '[6j,12j]'],
    ['[limit(p[1](3)*j*k, j, 2) for k in 1..2]', '[z => z*j]', '[6j,12j]'],
    ['[limit(({a: p}).a(3)*j*k, j, 2) for k in 1..2]', 'z => z*j', '[6j,12j]'],
    ['limit(p[1](3)*j, j, 2)', '[z => z*j]', '6j'],
    ['limit((p.f)(3)*j, j, 2)', '{f: z => z*2}', '12'],
    [
      '[limit((({b: p}).b.f)(3)*j*k, j, 2) for k in 1..2]',
      '{f: z => z*j}',
      '[6j,12j]',
    ],
    // The name is the variable of an operator around the one that reads it.
    [
      '[limit(limit(p.f(3)*j*k, j, 2), k, 5) for i in 1..1]',
      '{f: z => z*k}',
      '[30k]',
    ],
    ['limit(limit(p[1](3)*j*k, j, 2), k, 5)', '[z => z*k]', '30k'],
    [
      '[limit(({b: limit(p.a*k, k, 3)}).b*j, j, 2) for i in 1..1]',
      '{a: j, f: z => z*2}',
      '[6j]',
    ],
    // The parameter of the function is not a name of the caller.
    ['integrate(p[1](x), (x, 0, 1))', '[x => x^2]', '1/3'],
    ['limit(p[1](x)/x, x, 0)', '[x => sin(x)]', '1'],
    ['D(p.a*x^2, x)', '{a: 3, f: x => x^2}', '6x'],
    ['solve(p.a*x == 6, x)', '{a: 3, f: x => x^2}', '[2]'],
    // A local of the function is not a name of the caller either.
    ['limit(p.a*y, y, 2)', '{a: 3, f: x => { let y = x; y*2 }}', '6'],
  ])('%s with the function %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
  });

  test('the value of a function of the caller has no variable of the operator', () => {
    const call = (body: string, argument = '{f: z => z*j}') => {
      const { value } = executeEpsil(
        new ComputeEngine(),
        [
          'function k2(z) { z*j }',
          `function g(p) { ${body} }`,
          `g(${argument})`,
        ].join('\n')
      );
      return value!;
    };
    const at5 = (body: string, argument?: string) =>
      call(body, argument).subs({ j: 5 }).evaluate().toString();
    expect(at5('limit(p.f(3)*j, j, 2)')).toBe('30');
    expect(at5('limit((p.f)(3)*j, j, 2)')).toBe('30');
    // The name is in the body of a function that the argument names or calls.
    const again = (body: string, argument: string) =>
      call(body, argument).evaluate().toString();
    expect(again('limit((p.f)(3)*j, j, 2)', '{f: k2}')).toBe('6j');
    expect(again('limit((p.f)(3)*j, j, 2)', '{f: z => k2(z)}')).toBe('6j');
    expect(again('integrate((p.f)(3)*j, (j, 0, 1))', '{f: k2}')).toBe(
      '3/2 * j'
    );
    // The name is the variable of a derivative, whose value reads it.
    expect(at5('limit((p.f)(3)*j, j, 2)', '{f: z => D(z*j^2, j)}')).toBe('60');
  });

  // The name is the value of a parameter or a local of the function that made
  // the argument.
  test.each([
    ['({b: p}).b.f', 'g({f: z => z*q})', '3/2 * j'],
    ['p.f', 'g({f: z => z*q})', '3/2 * j'],
    ['p[1]', 'g([z => z*q])', '3/2 * j'],
    ['({b: p}).b.f', 'let c = 2q; g({f: z => z*c})', '3j'],
  ])('(%s)(3) with %s', (callee, body, expected) => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      [
        `function g(p) { integrate((${callee})(3)*j, (j, 0, 1)) }`,
        `function m(q) { ${body} }`,
        'm(j)',
      ].join('\n')
    );
    expect(value!.evaluate().toString()).toBe(expected);
  });

  // In MathJSON, the key of an entry can be a symbol, and the entry a tuple.
  test.each([
    ['KeyValuePair', 'a', 'a', 'j', '4'],
    ['KeyValuePair', 'p', 'p', 'j', '4'],
    ['KeyValuePair', 'j', 'j', 'j', '4'],
    ['Tuple', 'p', 'p', 'j', '4'],
    ['Pair', 'p', 'p', 'j', '4'],
  ])('an entry %s with the key %s', (head, key, name, argument, expected) => {
    const ce = new ComputeEngine();
    ce.assign(
      'g',
      ce.expr([
        'Function',
        [
          'Limit',
          [
            'Multiply',
            ['At', ['Dictionary', [head, key, 'p']], { str: name }],
            'j',
          ],
          'j',
          2,
        ],
        'p',
      ])
    );
    expect(ce.expr(['g', argument]).evaluate().toString()).toBe(expected);
  });

  test('a key that is a symbol with the name of an index', () => {
    const ce = new ComputeEngine();
    const field = [
      'At',
      ['Dictionary', ['KeyValuePair', 'x', 'x']],
      { str: 'x' },
    ];
    ce.assign(
      'g',
      ce.expr([
        'Function',
        [
          'Limit',
          ['Sum', ['Multiply', field, 'p', 'j'], ['Limits', 'x', 1, 2]],
          'j',
          2,
        ],
        'p',
      ] as any)
    );
    expect(
      ce
        .expr(['g', ['Multiply', 'j', 'x']])
        .evaluate()
        .toString()
    ).toBe('12x');
  });
});

describe('CE-4427: the function given to an operator or another literal, in a calculus operator', () => {
  test('the witness', () => {
    expect(
      printed(
        [
          'function m(p) { limit(map(j => j*t*p, [1, 2]), t, 2) }',
          'print(m(t))',
          'function r(p) { limit(reduce([1, 2], (a, j) => a + j*t*p, 0), t, 2) }',
          'print(r(t))',
          'function c(p) { limit(((j => (i => i*j*t*p))(3))(2), t, 2) }',
          'print(c(t))',
        ].join('\n')
      )
    ).toEqual(['[4,8]', '12', '24']);
  });

  test('the witness with a function that a block declares', () => {
    expect(
      run('function h(p) { limit(j => { let f = z => z*p; f(j) }, 2) }\nh(j)')
    ).toBe('4');
    expect(
      run(
        'function h(p) { limit(j => { function f(z) { z*p }; f(j) }, 2) }\nh(j)'
      )
    ).toBe('4');
  });

  test.each([
    ['D(sum(map(j => j*t*p, [1, 2])), t)', 't', '6t'],
    ['integrate(sum(map(j => j*t*p, [1, 2])), (t, 0, 1))', 't', '1'],
    ['integrate(map(j => j*t*p, [1, 2]), (t, 0, 1))', 't', '[1/3,2/3]'],
    ['nIntegrate(t => sum(map(j => j*t*p, [1, 2])), 0, 1)', 't', '1'],
    ['limit(fold((a, j) => a + j*t*p, 0, [1, 2]), t, 2)', 't', '12'],
    ['limit(sum(scan([1, 2], (a, j) => a + j*t*p, 0)), t, 2)', 't', '16'],
    ['limit(sum(flatMap([1, 2], j => [j*t*p, 1])), t, 2)', 't', '14'],
    ['limit(t*maxBy([1, 2, 3], j => -j*p), t, 2)', 't', '2'],
    ['limit(t*countIf([1, 2, 3], j => j >= p), t, 2)', 't', '4'],
    ['limit(sum(tabulate(j => j*p, 3))*t, t, 2)', 't', '24'],
    ['limit(composition(j => j*p, i => i + 1)(t), t, 2)', 't', '6'],
    ['limit(sum(table(j => j*p, 3)), t, 2)', 't', '12'],
    ['limit(sum(table(j => j*p, 3)), t, 2)', 't*j', '12j'],
    // The index of a list, and a function that a statement assigns.
    ['limit(t*p*sum([1, 2, 3][j => j > 1]), t, 2)', 't', '20'],
    ['limit(j => { let f; f = z => z*p; f(j) }, 2)', 'j', '4'],
    // The operator is a stage of a pipe, or is qualified.
    ['limit([1, 2] |> map(j => j*t*p, _) |> sum, t, 2)', 't', '12'],
    ['limit(sum(std::map(j => j*t*p, [1, 2])), t, 2)', 't', '12'],
    // Literals in literals.
    ['D(sum(map(j => sum(map(i => i*j*p, [1, 2])), [1, 2])), t)', 't', '9'],
    ['limit((i => sum(map(j => i*j*t*p, [1, 2])))(3), t, 2)', 't', '36'],
    ['limit(((j => { let u = 2; i => i*j*u*p })(3))(t), t, 2)', 't', '24'],
    // A parameter does not capture a name of the argument.
    ['limit(map(j => j*t*p, [1, 2]), t, 2)', 't*j', '[4j,8j]'],
    ['limit(reduce([1, 2], (a, j) => a + j*t*p, 0), t, 2)', 't*a*j', '12a * j'],
    ['limit(((j => (i => i*j*t*p))(3))(2), t, 2)', 't*i*j', '24i * j'],
    ['limit(t => { let f = z => z*p; f(t) }, 2)', 't*z', '4z'],
    ['limit(t => { let f = z => z*p; f(z: t) }, 2)', 't*z', '4z'],
    ['limit(t => { function f(z) { z*p }; f(z: t) }, 2)', 't*z', '4z'],
    [
      'limit(t => { function f(z: number) -> number { z*p }; f(z: t) }, 2)',
      't*z',
      '4z',
    ],
    // The declared type of an assigned local gives the names of the arguments.
    [
      'limit(t => { let f: (z: number) -> number; f = z => z*p; f(z: t) }, 2)',
      't*z',
      '4z',
    ],
    // The iterator of a table hides a parameter of the function.
    [
      'limit(t*sum([f(2) for f in table(j => j*p, (p, 1, 2))]), t, 2)',
      't',
      '12',
    ],
    // A parameter hides a parameter of the function.
    ['limit(sum(map(p => p*t, [p, 2])), t, 2)', 't', '8'],
    // A calculus operator in the literal.
    ['limit(sum(map(j => D(j*t^2*p, t), [1, 2])), t, 2)', 't', '36'],
    ['D(sum(map(j => D(j*u*t*p, u), [1, 2])), t)', 't*u', '12t * u'],
    // A written `evaluate`.
    ['limit(sum(map(j => j*t*evaluate(p), [1, 2])), t, 2)', 't', '12'],
    ['limit(sum(map(j => j*t*evaluate(p), [1, 2])), t, 2)', 't*j', '12j'],
    ['limit(sum(map(j => j*t*evaluate(j*p), [1, 2])), t, 2)', 't', '20'],
    ['limit(((i => (j => i*j*t*evaluate(p)))(3))(2), t, 2)', 't', '24'],
    // The value leaves the call.
    [
      '[limit(sum(map(j => k*j*t*p, [1, 2])), t, 2) for k in 1..2]',
      't',
      '[12,24]',
    ],
    ['map(k => D(sum(map(j => k*j*t*p, [1, 2])), t), [1, 2])', 't', '[6t,12t]'],
    ['(k => limit(sum(map(j => j*k*t*p, [1, 2])), t, 2))(3)', 'k*t', '36k'],
    // The free names of a function argument are not the variable.
    ['limit(t*sum(map(j => p(j), [1, 2])), t, 2)', 'x => x*t', '6t'],
    // An operator that reads the formula in the parameter of its literal.
    ['nIntegrate(x => p, 0, 1)', 'x', '0.5'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
  });

  test('in a returned function', () => {
    expect(
      run(
        'function g(p) { k => limit(sum(map(j => k*j*t*p, [1, 2])), t, 2) }\ng(t*j)(5)'
      )
    ).toBe('60j');
  });
});

// In an applied literal, an `evaluate` that reads the parameter of a literal runs
// when that literal is called, and does not read a variable of the program.
test.each([
  ['limit((k => sum(map(j => t*evaluate(j), [1, 2])))(3), t, 2)', '6'],
  ['limit(((i => (j => t*evaluate(j)))(3))(2), t, 2)', '4'],
  ['limit((k => { let f = j => t*evaluate(j); f(2) })(3), t, 2)', '4'],
])('CE-4427: evaluate of a parameter: %s', (body, expected) => {
  expect(run(`let j = 9\n${body}`)).toBe(expected);
});

// The condition is not decided where the formula is bound, so the program has a
// warning, as with the formula written.
test('CE-4427: the condition of a filter in a calculus operator', () => {
  const body = 'limit(sum(filter([1, 2, 30], j => j < 2*P))*t, t, 2)';
  for (const source of [
    `function g(p) { ${body.replace('P', 'p')} }\ng(t)`,
    body.replace('P', 't'),
  ])
    expect(executeEpsil(new ComputeEngine(), source).value!.toString()).toBe(
      '6'
    );
});

test('CE-4427: a size of a table between parentheses', () => {
  const ce = new ComputeEngine();
  const literal = ['Function', ['Multiply', 'j', 'p'], 'j'];
  const table = ['Table', literal, ['Delimiter', 3]];
  const limit = ['Limit', ['Function', ['Sum', table], 't'], 2];
  ce.assign('g', ce.expr(['Function', limit, 'p'] as any));
  expect(ce.expr(['g', 't']).evaluate().toString()).toBe('12');
});

test('CE-4427: the condition of the index of a list in a calculus operator', () => {
  expect(
    executeEpsil(
      new ComputeEngine(),
      'function g(p) { limit(t*sum([1, 2, 3][j => j >= p]), t, 2) }\ng(t)'
    ).value!.toString()
  ).toBe('10');
});

describe('CE-4911: a table with an iterator, in a calculus operator', () => {
  test('the witness', () => {
    expect(
      printed(
        [
          'function g(p) { limit(sum(table(k*p, (k, 1, 3))), t, 2) }',
          'print(g(t))',
          'print(limit(sum(table(k*t, (k, 1, 3))), t, 2))',
        ].join('\n')
      )
    ).toEqual(['12', '12']);
  });

  test.each([
    // The forms of an iterator.
    ['limit(sum(table(k*p, k in 1..3)), t, 2)', 't', '12'],
    ['limit(sum(table(k*p, (k, 3))), t, 2)', 't', '12'],
    ['limit(sum(std::table(k*p, (k, 1, 3))), t, 2)', 't', '12'],
    ['limit(sum(std::table(k*p, k in 1..3)), t, 2)', 't', '12'],
    ['limit(sum(table(k*p, (k, 2, 4))), t, 2)', 't', '18'],
    ['limit(sum(table(k*p, (k, 1, 5, 2))), t, 2)', 't', '18'],
    // The index does not capture a name of the argument.
    ['limit(sum(table(k*p, (k, 1, 3))), t, 2)', 'k*t', '12k'],
    ['limit(sum(table(k*p, k in 1..3)), t, 2)', 'k*t', '12k'],
    ['limit(sum(table(k*p, (k, 2, 4))), t, 2)', 'k*t', '18k'],
    ['limit(sum(std::table(k*p, (k, 1, 3))), t, 2)', 'k*t', '12k'],
    // Several iterators.
    [
      'limit(sum(flatten(table(j*k*p, (j, 1, 2), (k, 1, 3)))), t, 2)',
      'j*k*t',
      '36j * k',
    ],
    [
      'limit(sum(flatten(table(k*j*p, k in 1..2, j in 1..k))), t, 2)',
      'k*t',
      '14k',
    ],
    // A bound is read outside the scope of the index, and the index hides a
    // parameter of the function.
    ['limit(t*sum(table(p, (p, 1, p))), t, 2)', '3', '12'],
    ['limit(sum(table(p*t, (p, 1, 3))), t, 2)', '7', '12'],
    // The other operators.
    ['limit(table(k*p, (k, 1, 3)), t, 2)', 'k*t', '[2k,4k,6k]'],
    ['D(sum(table(k*p, (k, 1, 3))), t)', 'k*t', '6k'],
    ['integrate(sum(table(k*p, (k, 1, 3))), (t, 0, 1))', 'k*t', '3k'],
    ['solve(sum(table(k*p, (k, 1, 3))) == 12, t)', 't', '[2]'],
    ['limit(t => sum(table(k*p, (k, 1, 3))), 2)', 't', '12'],
    ['D(limit(sum(table(k*p*u, (k, 1, 3))), u, 2), t)', 't', '12'],
    // In another literal, and with a written `evaluate`.
    [
      'limit(sum(map(m => sum(table(m*k*p, (k, 1, 3))), [1, 2])), t, 2)',
      't',
      '36',
    ],
    ['limit(sum(table(k*evaluate(p), (k, 1, 3))), t, 2)', 'k*t', '12k'],
    ['limit(std::sum(table(k*p, (k, 1, 3))), t, 2)', 'k*t', '12k'],
    // In the bound of an index.
    ['limit(t*sum(j, (j, 1, sum(table(k*p, (k, 1, 2))))), t, 2)', '1', '12'],
    // A stage of a pipe.
    ['limit(sum(p |> table(k*_, (k, 1, 3))), t, 2)', 'k*t', '12k'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
  });

  test('an evaluate that reads the index of an iterator tuple', () => {
    const table = 'sum(table(k*evaluate(k*t), (k, 1, 3)))';
    expect(run(`let k = 5\nlimit(${table}, t, 2)`)).toBe('28');
    expect(run(`let k = 5\nlet t = 2\n${table}`)).toBe('28');
  });

  // The type of the value of a pipe decides which operand of the table it is.
  test.each(['function g(p: integer) { OP }\ng(4)', 'let p = 1 + 3\nOP'])(
    'a table with no body in a pipe: %s',
    (program) => {
      const pipe = 'length(p |> table((k, 1, 3)))';
      expect(run(program.replace('OP', `limit(t*${pipe}, t, 2)`))).toBe(
        run(program.replace('OP', `2*${pipe}`))
      );
    }
  );

  test('a table that an operator inspects as written is kept', () => {
    const same = 'IsSame(table(k, (k, 3)), table(k, (k, 1, 3)))';
    expect(run(`limit(If(${same}, 1, 2)*t, t, 2)`)).toBe(
      run(`If(${same}, 1, 2)*2`)
    );
  });

  test('a table in the argument of a function with a hold parameter', () => {
    expect(
      run(
        [
          'function h(e, hold v) { sum(e) }',
          'function g(p) { limit(h(table(k*p, (k, 3)), x), t, 2) }',
          'g(t)',
        ].join('\n')
      )
    ).toBe('12');
  });

  test('a table in the argument of a lazy operator of the host is kept', () => {
    const ce = new ComputeEngine();
    const heads: string[] = [];
    ce.declare('Inspect', {
      lazy: true,
      signature: '(any) -> number',
      operands: () => [],
      canonical: (ops) => {
        heads.push(ops[0].operator);
        return ce.One;
      },
    });
    const table = ['Table', ['Multiply', 'k', 't'], ['Tuple', 'k', 1, 3]];
    ce.expr(['D', ['Multiply', 't', ['Inspect', table]], 't'] as any);
    expect(new Set(heads)).toEqual(new Set(['Table']));
  });

  test('a table in a quotation, or of another definition, is kept', () => {
    const ce = new ComputeEngine();
    const table = ['Table', ['Multiply', 'k', 't'], ['Tuple', 'k', 1, 3]];
    expect(ce.expr(['D', ['Hold', table], 't'] as any).json).toEqual([
      'D',
      ['Hold', table],
      't',
    ]);
    expect(
      run('function Table(a, b) { 5t }\nD(Table(k*t, (k, 1, 3)), t)')
    ).toBe('5');
  });
});

describe('CE-4847: a stage of a pipe that is an operator with a variable', () => {
  test.each([
    ['limit((P |> integrate(_, (t, 0, 1)))*t, t, 2)', '4'],
    ['limit((P |> limit(_*t, t, 3))*t, t, 2)', '12'],
    ['limit((P |> sum(_*t, (t, 1, 2)))*t, t, 2)', '12'],
  ])('%s', (body, expected) => {
    expect(run(`function g(p) { ${body.replace('P', 'p')} }\ng(t)`)).toBe(
      expected
    );
    expect(run(body.replace('P', 't'))).toBe(expected);
  });
});

describe('CE-4847: a function operator or a pipe over a list argument, in a calculus operator', () => {
  test('the witness', () => {
    expect(
      printed(
        [
          'function r(p) { limit(reduce(p, (a, b) => a + b)*j, j, 2) }',
          'print(r([j, 2]))',
          'print(limit(reduce([j, 2], (a, b) => a + b)*j, j, 2))',
          'function m(p) { limit(sum(map(x => x^2, p))*j, j, 2) }',
          'print(m([j, 2]))',
          'print(limit(sum(map(x => x^2, [j, 2]))*j, j, 2))',
          'function s(p) { limit((p |> sum)*j, j, 2) }',
          'print(s([j, 2]))',
          'print(limit(([j, 2] |> sum)*j, j, 2))',
        ].join('\n')
      )
    ).toEqual(['8', '8', '16', '16', '8', '8']);
  });

  test.each([
    ['limit(sum(filter(p, x => true))*j, j, 2)', '8'],
    ['limit(sum(flatMap(p, x => [x]))*j, j, 2)', '8'],
    ['limit(sum(scan(p, (a, b) => a + b))*j, j, 2)', '12'],
    // The operand and the literal read the same parameter.
    ['limit(reduce(p, (a, b) => a + b*p[1])*j, j, 2)', '12'],
    ['integrate(sum(map(x => x^2, p))*j, (j, 0, 1))', '9/4'],
    ['D(reduce(p, (a, b) => a + b)*j, j)', '2j + 2'],
  ])('%s', (body, expected) => {
    expect(run(`function g(p) { ${body} }\ng([j, 2])`)).toBe(expected);
  });
});

describe('CE-4409: a function literal whose parameter is not the variable of the operator', () => {
  test('the witness', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function g(p) { D(t => p*t, j) }',
        'print(g(j))',
        'print(D(t => j*t, j))',
        'function h(p) { integrate(t => p*t, (j, 0, 1)) }',
        'print(h(j))',
        'print(integrate(t => j*t, (j, 0, 1)))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual(['t', 't', '1/2 * t', '1/2 * t']);
  });

  // The value during the call, and in a list and a function that the call
  // returns. `t_1` is the parameter `t` of the literal, with another name than
  // the `t` of the caller.
  test.each([
    ['D(t => p, j)', 't*j^2', '2j * t'],
    ['D(t => { p*t }, j)', 'j', 't'],
    ['D(t => p*t, j, j)', 'j^3', '6j * t'],
    ['D((t: real) => p*t, j)', 'j', 't'],
    ['D((j, t) => p*j*t, j)', 'j', '2j * t'],
    ['D(((a, b)) => p*a*b, j)', 'j*a', 'a * "a_1" * b'],
    ['integrate(t => p*t, j)', 'j', '1/2 * t * j^2'],
    ['integrate((j, t) => p*j*t, (j, 0, 1))', 'j', '1/3 * t'],
    // The parameter does not capture a name of the argument.
    ['D(t => p*t, j)', 't*j', 't * "t_1"'],
    ['D(t => p*t, j)', 't', '0'],
    ['integrate(t => p*t, (j, 0, 1))', 't*j', '1/2 * t * "t_1"'],
    ['D((j, t) => p*j*t, j)', 't*j', '2j * t * "t_1"'],
    ['D(t => sum(t*p, (x, 1, 2)), j)', 'j*x', '2t * x'],
    ['D(t => sum(t*p, (x, 1, 2)), j)', 'j*t', '2t * "t_1"'],
    ['D(t => (v => v*p*t)(3), j)', 'j*v*t', '3t * "t_1" * v'],
    // An operator inside the literal, and a literal inside an operator.
    ['D(t => D(u*t*p, u), j)', 'j*u', '2t * u'],
    ['D(t => D(u*t*p, u), j)', 'j*t', 't * "t_1"'],
    ['limit(k => D(t => k*t*p, j), 2)', 'j*k', '4t'],
    ['limit(k => D(t => k*t*p, j), 2)', 'j*t', '2t * "t_1"'],
    // The `t` of the argument is the variable of the outer operator.
    ['D(D(t => t*p*j, j), t)', 't', '"t_1"'],
    ['D(t => limit(t => t*p, 2), j)', 'j*t', '4'],
    // The argument does not have the variable.
    ['D(t => p*t, j)', '5', '0'],
    ['integrate(t => p*t, (j, 0, 1))', 'm', 'm * t'],
    ['D(t => p*t, j)', '[j, 1]', '[t,0]'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
    expect(
      run(`function g(p) { [${body} for i in 1..1] }\ng(${argument})`)
    ).toBe(`[${expected}]`);
    expect(run(`function g(p) { z => ${body} }\ng(${argument})(1)`)).toBe(
      expected
    );
  });

  test('the parameter of the literal has the name of another parameter', () => {
    const source = 'function g(p, t) { D(t => p*t, j) }\n';
    expect(run(`${source}g(t*j, 7)`)).toBe('t * "t_1"');
  });

  // The new name of the parameter has no value where the operator is evaluated.
  test.each([
    ['function g(p, t_1) { D(t => p*t, j) }\ng(t*j, 7)', 't * "t_2"'],
    [
      'function g(p, t_1) { integrate(t => p*t, (j, 0, 1)) }\ng(t*j, 7)',
      '1/2 * t * "t_2"',
    ],
    ['let t_1 = 7\nfunction g(p) { D(t => p*t, j) }\ng(t*j)', 't * "t_2"'],
    [
      'function g(p) { D(t => p*t, j) }\n[g(t*j), g(t*j)]',
      '[t * "t_1",t * "t_1"]',
    ],
  ])('the new name is not in use: %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a parameter or an index of the body with a value', () => {
    expect(run('function g(p, t) { D(k => p*t*k, j) }\ng(k*t*j, 3)')).toBe(
      '3k * "k_1" * t'
    );
    expect(
      run('function g(p) { [D(t => k*t*p, j) for k in 1..2] }\ng(k*t*j)')
    ).toBe('[k * t * "t_1",2k * t * "t_1"]');
  });

  // A computed name can be the name of the parameter: `D` does not read it.
  test('a computed name stays a call', () => {
    const literal = 'D(t => symbol(nm)*t*P, j)';
    for (const nm of ['t', 'j'])
      expect(
        run(
          `let nm = "${nm}"\nfunction g(p) { ${literal.replace('P', 'p')} }\ng(j)`
        )
      ).toBe(run(`let nm = "${nm}"\n${literal.replace('P', 'j')}`));
  });

  // A solver does not solve a literal. The equation still holds the formula in
  // the unknown.
  test.each([
    ['solve(j => p*j == 4, j)', 'j', 'Solve((j) => j * j == 4, j)'],
    ['solve(t => p*t == 4, j)', 'j', 'Solve((t) => j * t == 4, j)'],
    [
      'solve(t => p*t == 4, j)',
      'j*t',
      'Solve(("t_1") => j * t * "t_1" == 4, j)',
    ],
    ['nSolve(j => p*j == 4, j)', 'j', 'NSolve((j) => j * j == 4, j)'],
    // CE-4751: also when the unknown has a domain.
    [
      'solve(j => p*j == 4, j in 1..5)',
      'j',
      'Solve((j) => j * j == 4, Element(j, 1..5))',
    ],
    [
      'solve(t => p*t == 4, j in 1..5)',
      'j',
      'Solve((t) => j * t == 4, Element(j, 1..5))',
    ],
    [
      'solve(j => p*j == 4, j in 1..5)',
      '2',
      'Solve((j) => 2j == 4, Element(j, 1..5))',
    ],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
    expect(
      run(`function g(p) { [${body} for i in 1..1] }\ng(${argument})`)
    ).toBe(`[${expected}]`);
  });

  test('a written name follows the new name of the parameter', () => {
    const source = 'function g(p) { D(t => symbol("t")*p, j) }\n';
    expect(run(`${source}g(j)`)).toBe('t');
    expect(run(`${source}g(t*j)`)).toBe('t * "t_1"');
    // A new name is not a written name of the formula.
    expect(
      run(
        'let x_1 = 7\nfunction g(p) { D(sum(p*symbol("x_2"), (x, 1, 2)), j) }\ng(j*x)'
      )
    ).toBe('2x * "x_2"');
  });

  test('with evaluateAsync()', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      'function g(p) { D(t => p*t, j) }\ng(t*j)'
    );
    expect(value!.toString()).toBe('t * "t_1"');
  });
});

describe('CE-4411: a list argument in a derivative or an integral', () => {
  test('the witness', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function g(p) { D(j => p, j) }',
        'print(g([1, 2]))',
        'function h(p) { D(j => p*j) }',
        'print(h([1, 2]))',
        'function k(p) { integrate(j => p*j) }',
        'print(k([1, 2]))',
        'print(D(j => [1, 2], j))',
        'print(D(j => [1, 2]*j))',
        'print(integrate(j => [1, 2]*j))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    const expected = ['[0,0]', 'D((j) => j * [1,2])', '[int(j),int(2j dj)]'];
    expect(lines).toEqual([...expected, ...expected]);
  });

  // The value is the one of the list written in place of the parameter.
  test.each([
    ['D(j => p + j, j)', '[1,1]'],
    ['D(p + j, j)', '[1,1]'],
    ['D(p + j^2, j)', '[2j,2j]'],
    ['D(p*j, j, j)', '[0,0]'],
    ['D(j => (p, j), j)', '([0,0], 1)'],
    ['integrate(p*j, (j, 0, 0))', '[0,0]'],
    // An operator in the formula.
    ['D(D(p*t + j*t, t), j)', '[1,1]'],
    ['D(limit(p*t + j, t, 1), j)', '[1,1]'],
    ['D(integrate(p*t + j, (t, 0, 1)), j)', '[1,1]'],
    ['integrate(j => D(t => p + t, t)*j)', '[int(j),int(j)]'],
    ['limit(D(p + t, t)*j, j, 2)', '[2,2]'],
    ['integrate(D(p + t, t)*j, (j, 0, 2))', '[2,2]'],
    ['integrate(D(p + t, t)*j, j)', '[1/2 * j^2,1/2 * j^2]'],
  ])('%s', async (body, expected) => {
    expect(run(body.replace(/\bp\b/g, '[1, 2]'))).toBe(expected);
    const source = `function g(p) { ${body} }\ng([1, 2])`;
    expect(run(source)).toBe(expected);
    const { value } = await executeEpsilAsync(new ComputeEngine(), source);
    expect(value!.toString()).toBe(expected);
  });

  // With a list for the variable, a bound or a point, element `i` of the value
  // reads element `i` of each list.
  test.each([
    ['D(p*x^2, x)', '[6,16]'],
    ['D(x => p*x^2, x)', '[6,16]'],
    ['D(p + x^2, x)', '[6,8]'],
    ['D(p + x, x)', '[1,1]'],
    ['D(p*x, x, x)', '[0,0]'],
    ['D(x => p, x)', '[0,0]'],
    ['do { let y = x; D(p*y^2, y) }', '[6,16]'],
    ['D(p*j^2, j)(x)', '[6,16]'],
    ['integrate(x => p*x, x)', '[9/2,16]'],
    ['integrate(j => p*j, (j, 0, x))', '[9/2,16]'],
    ['limit(j => p*j, x)', '[3,8]'],
    ['D(D(p*x^2*j, x), j)', '[6,16]'],
    ['D(integrate(p*x*j, x), j)', '[9/2,16]'],
  ])('%s with a list for x', (body, expected) => {
    expect(run(`function g(p, x) { ${body} }\ng([1, 2], [3, 4])`)).toBe(
      expected
    );
  });

  // The operator has a value with the parameter, and none with the written list.
  test.each([
    ['D(abs(p - j), j)', '-Sign(-j + [1,2])'],
    ['D(D(abs(p - j)*j, j), j)', '-2Sign(-j + [1,2])'],
    ['limit(p[5]*j, j, 2)', 'NaN'],
    ['integrate(p[5]*j, (j, 0, 1))', 'NaN'],
    ['limit(1/(p[1] - j), j, 1)', '~oo'],
  ])('%s needs the parameter', (body, expected) => {
    expect(run(`function g(p) { ${body} }\ng([1, 2])`)).toBe(expected);
  });

  test.each([
    'limit(D(p + t, t)*j, j, do { print("point"); 2 })',
    'D(limit(p + t, t, do { print("point"); 1 }) + j, j)',
    'D(integrate(p*t + j, (t, 0, do { print("point"); 1 })), j)',
  ])('an effect runs once: %s', (body) => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    executeEpsil(ce, `function g(p) { ${body} }\ng([1, 2])`);
    expect(lines).toEqual(['point']);
  });
});

describe('CE-4763: the sum of a list argument in a calculus operator', () => {
  test('the witness', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function c(p) { integrate(sum(p)*j, j) }',
        'print(c([j, 2]))',
        'print(integrate(sum([j, 2])*j, j))',
        'function b(p) { D(j => sum(p)*j) }',
        'print(b([1, 2]))',
        'print(D(j => sum([1, 2])*j))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual([
      '1/3 * j^3 + j^2',
      '1/3 * j^3 + j^2',
      'D((j) => j * sum([1,2]))',
      'D((j) => j * sum([1,2]))',
    ]);
  });

  // The value is the one of the list written in place of the parameter.
  test.each([
    ['integrate(sum(p)*j, (j, 0, 1))', '4/3'],
    ['integrate(product(p)*j, j)', '2/3 * j^3'],
    ['integrate(std::sum(p)*j, j)', '1/3 * j^3 + j^2'],
    ['D(sum(p)*j, j)', '2j + 2'],
    ['D(std::product(p)*j, j)', '4j'],
    ['limit(sum(p)*j, j, 2)', '8'],
    ['limit(j => product(p)*j, 2)', '8'],
    ['limit(sum(p^2)*j, j, 2)', '16'],
    ['limit(sum(sum(p)*[1, 2])*j, j, 2)', '24'],
    ['series(sum(p)*j, j, 0, 2)', '2j + j^2 + BigO(j^3)'],
  ])('%s with [j, 2]', async (body, expected) => {
    expect(run(body.replace(/\bp\b/g, '[j, 2]'))).toBe(expected);
    const source = `function g(p) { ${body} }\ng([j, 2])`;
    expect(run(source)).toBe(expected);
    const { value } = await executeEpsilAsync(new ComputeEngine(), source);
    expect(value!.toString()).toBe(expected);
  });

  test('the index of a sum is not the parameter with its name', () => {
    expect(
      run(
        'function g(p) { limit(sum(sum(p)*k, (k, 1, 2))*j, j, 2) }\ng([j, k])'
      )
    ).toBe('6(k + 2)');
  });

  test('a definition of the program with the name of the operator', () => {
    expect(
      run(
        'function sum(a) { 3 }\nfunction g(p) { limit(sum(p)*j, j, 2) }\ng([j, 2])'
      )
    ).toBe('6');
  });

  // The sum of a collection without the variable is a constant.
  test.each([
    ['function g(p) { D(sum(p)*j, j) }\ng([1, 2])', 'sum([1,2])'],
    ['function g(p) { D(sum(p), j) }\ng([1, 2])', '0'],
    ['let xs = [1, 2]\nD(product(xs), j)', '0'],
    // The zero has the shape of the sum.
    ['function g(p) { D(sum(p), j) }\ng([[1, 2], [3, 4]])', '[0,0]'],
    ['function g(p) { D(sum(p), j) }\ng([(1, 2), (3, 4)])', '(0, 0)'],
    ['function g(p) { D([sum(p), j], j) }\ng([[1, 2], [3, 4]])', '[[0,0],1]'],
    ['let ms = [[1, 2], [3, 4]]\nD(sum(ms), j)', '[0,0]'],
    [
      'function g(p) { D(sum(map(z => 2z, p)), j) }\ng([[1, 2], [3, 4]])',
      '[0,0]',
    ],
    [
      'function g(p) { D(sum(map(z => 2z, p)), j) }\ng([(1, 2), (3, 4)])',
      '(0, 0)',
    ],
    // The shape is not known.
    ['D(sum(q), j)', 'D(sum(q), j)'],
    // The name of a variable in a larger formula stays symbolic.
    ['let zs = [j, 2]\nD(sum(zs), j)', '0'],
    ['let zs = [j, 2]\nD(max(zs), j)', '0'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a long collection is not summed to find its derivative', () => {
    const list = (n: number) => `let xs = map(i => 1/i, 1..${n})\n`;
    expect(run(`${list(500)}D(sum(xs), j)`)).toBe('0');
    expect(run(`${list(20000)}D(sum(xs), j)`)).toBe('D(sum("xs"), j)');
  });

  test('the sum of a collection with the variable is not a constant', () => {
    expect(run('D(sum(1..j), j)')).toBe('D(sum(1..j), j)');
  });
});

describe('CE-4753: a list argument in a part of the formula', () => {
  /** The lines that `source` prints, each ended by a newline. */
  const printed = (source: string): string => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    expect(executeEpsil(ce, source).diagnostics).toEqual([]);
    return lines.map((line) => line + '\n').join('');
  };

  test('the witness', () => {
    expect(
      printed(
        [
          'function a(p) { D([p, j], j) }',
          'print(a([1, 2]))',
          'print(D([[1, 2], j], j))',
          'function b(p) { D(if j > 0 { p*j } else { p }, j) }',
          'print(b([1, 2]))',
          'print(D(if j > 0 { [1, 2]*j } else { [1, 2] }, j))',
        ].join('\n')
      )
    ).toMatchInlineSnapshot(`
      "[[0,0],1]
      [[0,0],1]
      If(0 < j, [1,2], [0,0])
      If(0 < j, [1,2], [0,0])
      "
    `);
  });

  test('the witness with a function that has no definition', () => {
    const derivative = 'Apply(Derivative(h, 1), j)';
    expect(run('function f(p) { D(h(j) + p, j) }\nf([1, 2])')).toBe(
      `[${derivative},${derivative}]`
    );
  });

  // The value is the one of the list written in place of the parameter.
  test.each([
    ['D(j => [p, j], j)', '[[0,0],1]'],
    ['D([[p, j], [1, j]], j)', '[[[0,0],1],[0,1]]'],
    ['D(2*[p, j], j)', '[[0,0],2]'],
    ['D(D([p*j, j], j), j)', '[[0,0],0]'],
    ['D([p, j^2], j)(3)', '[[0,0],6]'],
    [
      'D(if j > 0 { p } else if j > -1 { [p, j] } else { j }, j)',
      'If(0 < j, [0,0], If(-1 < j, [[0,0],1], 1))',
    ],
    ['integrate([p*j, j, p], (j, 0, 0))', '[[0,0],0,[0,0]]'],
  ])('%s', async (body, expected) => {
    expect(run(body.replace(/\bp\b/g, '[1, 2]'))).toBe(expected);
    const source = `function g(p) { ${body} }\ng([1, 2])`;
    expect(run(source)).toBe(expected);
    const { value } = await executeEpsilAsync(new ComputeEngine(), source);
    expect(value!.toString()).toBe(expected);
  });

  // An element with a value only for the parameter keeps it, and the others have
  // the elements of the list.
  test.each([
    ['D([p, abs(p - j)], j)', '[[0,0],-Sign(-j + [1,2])]'],
    ['D((p, abs(p - j)), j)', '([0,0], -Sign(-j + [1,2]))'],
  ])('%s needs the parameter in one element', (body, expected) => {
    expect(run(`function g(p) { ${body} }\ng([1, 2])`)).toBe(expected);
  });

  test('an element that pairs two lists stays paired', () => {
    expect(
      run('function g(p, x) { D([p, p*x^2, x], x) }\ng([1, 2], [3, 4])')
    ).toBe('[[0,0],[6,16],1]');
  });

  test.each([
    ['limit(norm(D(p + t, t), 1)*j, j, 2)', '4'],
    ['limit([norm(D(p + t, t), 1)*j, p[1]], j, 2)', '[4,1]'],
  ])('%s is computed from the list', (body, expected) => {
    expect(run(`function g(p) { ${body} }\ng([1, 2])`)).toBe(expected);
  });

  test('two list arguments', () => {
    expect(
      run('function g(p, q) { D(2*[p, q, j], j) }\ng([1, 2], [3, 4])')
    ).toBe('[[0,0],[0,0],2]');
  });

  // The effect is in a function that the caller gives.
  const effect = 't => do { print("effect"); t^2 }';
  test.each([
    ['limit([p*j, f(j)], j, 2)', effect],
    ['let g = t => f(t); limit([p*j, g(j)], j, 2)', effect],
    ['function g(t) { f(t) }; limit([p*j, j], j, g(2))', effect],
    ['let g = t => f(t); integrate([p*j, j], (j, 0, g(2)))', effect],
    ['limit([p*j, j], j, f[1](2))', `[${effect}]`],
    ['limit([p*j, j], j, f.r(2))', `{r: ${effect}}`],
    // The call of `h`, which has no definition, does not hide the effect.
    ['limit([p*j, j], j, do { print("effect"); f(h(2)); 2 })', 't => t'],
    ['limit([p*j, j], j, do { f(h(2)); 2 })', effect],
  ])('an effect runs once: %s with %s', (body, argument) => {
    expect(
      printed(`function g(p, f) { ${body} }\ng([1, 2], ${argument})`)
    ).toBe('effect\n');
  });
});

describe('CE-4210: an index with the name of a program variable', () => {
  test('the witness', () => {
    const { value, diagnostics } = executeEpsil(
      new ComputeEngine(),
      'let k = 11\nfunction g(p) { [limit(k*t*p, t, 2) for k in 1..2] }\nprint(g(t))\ng(t)'
    );
    expect(diagnostics).toEqual([]);
    expect(value!.toString()).toBe('[4,8]');
  });

  // The value does not depend on the variable `k` of the program.
  test.each([
    ['[limit(k*t*p, t, 2) for k in 1..2]', 't', '[4,8]'],
    ['[limit(t => k*t*p, 2) for k in 1..2]', 't', '[4,8]'],
    ['[limit(t*p, t, k) for k in 1..2]', 't', '[1,4]'],
    ['[limit(k*t*p, t, 2) for k in 1..2]', '[t, 1]', '[[4,2],[8,4]]'],
    ['[integrate(k*t*p, (t, 0, 1)) for k in 1..2]', 't', '[1/3,2/3]'],
    ['[integrate(k*t*p, t) for k in 1..2]', 't', '[1/3 * t^3,2/3 * t^3]'],
    ['[D(k*t*p, t) for k in 1..2]', 't', '[2t,4t]'],
    ['sum(limit(k*t*p, t, 2), (k, 1, 2))', 't', '12'],
    ['sum([limit(k*t*p, t, 2), 1], (k, 1, 2))', 't', '[12,2]'],
    ['product(limit(k*t*p, t, 2), (k, 1, 2))', 't', '32'],
    ['[limit(D(k*u*t*p, u), t, 2) for k in 1..2]', 't', '[4,8]'],
    ['[limit(sum(k*t*p, (x, 1, 2)), t, 2) for k in 1..2]', 't*x', '[8x,16x]'],
    // An index of the same name below the operator is not the outer one.
    ['[limit(k*sum(k*t*p, (k, 1, 2)), t, 2) for k in 1..2]', 't', '[12,24]'],
    ['x => [limit(k*x*t*p, t, 2) for k in 1..2]', 't', '[4,8]'],
    [
      '[[limit(k*m*t*p, t, 2) for k in 1..2] for m in 1..2]',
      't',
      '[[4,8],[8,16]]',
    ],
    [
      '[integrate(k*t, (t, 0, limit(k*t*p, t, 1))) for k in 1..2]',
      't',
      '[1/2,4]',
    ],
  ])('%s with %s', (body, argument, expected) => {
    const call = `g(${argument})${body.startsWith('x =>') ? '(1)' : ''}`;
    const program = `function g(p) { ${body} }\n${call}`;
    expect(run(program)).toBe(expected);
    expect(run(`let k = 11\n${program}`)).toBe(expected);
  });

  // The value of an index or of a parameter is put in the formula, which still
  // waits for the argument of `g`.
  test.each([
    ['sum(sum(m, (m, 1, limit(k*t*p, t, 2))), (k, 1, 2))', 't', '46'],
    ['sum(m, (k, 1, 2), (m, 1, limit(k*t*p, t, 2)))', 't', '46'],
    ['(m => [limit(k*m*t*p, t, 2) for k in 1..2])(3)', 't', '[12,24]'],
    ['(m => [limit(k*m*t*p, t, 2) for k in 1..2])(z)', 't', '[4z,8z]'],
    ['(m => [limit(k*t*p, t, m) for k in 1..2])(3)', 't', '[9,18]'],
    ['(m => [integrate(6k*m*t*p, (t, 0, 1)) for k in 1..2])(3)', 't', '[6,12]'],
    // The index `m` of the inner sum is not the parameter.
    ['(m => [limit(m*sum(m*t*p, (m, 1, 2)), t, 2)])(3)', 't', '[36]'],
    // The index `x` does not capture the value `x` of `m`.
    ['(m => [limit(sum(m*t*p, (x, 1, 2)), t, 2)])(x)', 'y', '[4x * y]'],
    [
      'do { function h(c) { [limit(k*c*t*p, t, 2) for k in 1..2] }; h(3) }',
      't',
      '[12,24]',
    ],
    ['3 |> [limit(_*t*p*k, t, 2) for k in 1..2]', 't', '[12,24]'],
    ['[1, 2] |> [limit(_*t*p*k, t, 2) for k in 1..2]', 't', '[[4,8],[8,16]]'],
  ])('%s with %s', (body, argument, expected) => {
    const program = `function g(p) { ${body} }\ng(${argument})`;
    expect(run(program)).toBe(expected);
    expect(run(`let k = 11\n${program}`)).toBe(expected);
  });

  // The index does not capture the argument `k`, and the local keeps its value.
  test.each([
    [
      'let m = 3; [integrate(k*m*t*p, t) for k in 1..2]',
      '[3/2 * k * t^2,3k * t^2]',
    ],
    [
      'let m = 3; [integrate(k*m*t*p, (t, 0, 1)) for k in 1..2]',
      '[3/2 * k,3k]',
    ],
    ['let m = 3; [limit(k*m*t*p, t, 2) for k in 1..2]', '[6k,12k]'],
    [
      'let r = (m => [integrate(k*m*t*p, t) for k in 1..2])(3); r',
      '[3/2 * k * t^2,3k * t^2]',
    ],
    [
      'let r = (m => [integrate(k*m*t*p, (t, 0, 1)) for k in 1..2])(3); r',
      '[3/2 * k,3k]',
    ],
    ['let r = (m => [limit(k*m*t*p, t, 2) for k in 1..2])(3); r', '[6k,12k]'],
  ])('%s with k', (body, expected) => {
    expect(run(`function g(p) { ${body} }\ng(k)`)).toBe(expected);
  });

  // The parameter `q` waits for its value after the call of the literal, and the
  // index gets another name because of the argument `k`.
  test.each([
    ['(k, x)', '[3/2 * k * x,3k * x]'],
    ['(k, t)', '[k,2k]'],
    ['(x, t)', '[x,2x]'],
  ])(
    'a stored list of a literal, with a second parameter: %s',
    (args, expected) => {
      const list = '(a => [integrate(k*a*m*t*q, (t, 0, 1)) for k in 1..2])(p)';
      expect(
        run(`function g(p, q) { let m = 3; let s = ${list}; s }\ng${args}`)
      ).toBe(expected);
    }
  );

  test('a bound of the index reads the variable of the program', () => {
    expect(
      run(
        'let k = 3\nfunction g(p) { sum(k, (k, 1, limit(k*t*p, t, 1))) }\ng(t)'
      )
    ).toBe('6');
  });
});

describe('CE-4423: a function literal around a list gets a formula or a function', () => {
  test.each([
    [
      'function g(p) { (m => [limit(k*m*t*p, t, 2) for k in 1..2])(t) }\nprint(g(t))\ng(t)',
      '[8,16]',
    ],
    [
      'function f(p) { (m => [limit(k*m*x*t*p, t, 2) for k in 1..2])(x) }\nprint(f(t))\nf(t)',
      '[4x^2,8x^2]',
    ],
    [
      'function h(p) { (f => [limit(f(k*t*p), t, 2) for k in 1..2])(z => 2z) }\nprint(h(t))\nh(t)',
      '[8,16]',
    ],
  ])('the witness %s', (program, expected) => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { value, diagnostics } = executeEpsil(ce, program);
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual([expected]);
    expect(value!.toString()).toBe(expected);
  });

  // The argument of the literal has the variable of the operator.
  test.each([
    ['(m => [limit(k*m*t*p, t, 2) for k in 1..2])(t^2)', 't', '[16,32]'],
    ['(m => [limit(k*m*t*p, t, 2) for k in 1..2])(k*t)', 'k*t', '[8k^2,16k^2]'],
    ['(m => [limit(k*m*t*p, t, 2) for k in 1..2])(t)', 'm*t', '[8m,16m]'],
    ['(m => [limit(k*m*t*p, t, 2) for k in 1..2])(p + t)', 't', '[16,32]'],
    ['(m => [limit(k*m*t*p, t, 2) for k in 1..2])(t)', 'x', '[4x,8x]'],
    [
      '(m => [limit(k*m*t*p, t, 2) for k in 1..2])(t)',
      '[t, 1]',
      '[[8,4],[16,8]]',
    ],
    ['(m => [limit(t => k*m*t*p, 2) for k in 1..2])(t)', 't', '[8,16]'],
    ['(m => [D(k*m*t*p, t) for k in 1..2])(t)', 't', '[3t^2,6t^2]'],
    [
      '(m => [integrate(k*m*t*p, (t, 0, 1)) for k in 1..2])(t)',
      't',
      '[1/4,1/2]',
    ],
    [
      '(n => (m => [limit(k*m*n*t*p, t, 2) for k in 1..2])(t))(t)',
      't',
      '[16,32]',
    ],
    ['t |> [limit(_*t*p*k, t, 2) for k in 1..2]', 't', '[8,16]'],
    [
      'let s = (m => [limit(k*m*t*p, t, 2) for k in 1..2])(t); s',
      't',
      '[8,16]',
    ],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(p) { ${body} }\ng(${argument})`)).toBe(expected);
  });

  // The argument is a function, or a name that the formula has too.
  test.each([
    ['limit(D(u*k*m*t*p, u), t, 2)', 'm', '[4m,8m]'],
    ['limit(D(u*k*m*x*t*p, u), t, 2)', 'x', '[4x^2,8x^2]'],
    // The variable of the inner operator reads the name `u`.
    ['limit(D(u*k*m*t*p, u), t, 2)', 'u', '[8u,16u]'],
    // The index `x` does not.
    ['limit(D(sum(u*x*k*m*t*p, (x, 1, 2)), u), t, 2)', 'x', '[12x,24x]'],
    ['limit(D(u*m(k*t*p), u), t, 2)', 'z => 2z', '[8,16]'],
    ['limit(D(u*m(k*t*p), u), t, 2)', 'z => x*z', '[4x,8x]'],
    ['limit(D(u*m(k*t*p), u), t, 2)', 'sin', '[sin(4),sin(8)]'],
  ])('%s with %s', (body, argument, expected) => {
    const program = `function g(p) { (m => [${body} for k in 1..2])(${argument}) }\ng(t)`;
    expect(run(program)).toBe(expected);
  });

  // The value 3 of a local or a parameter does not take the place of the same
  // name in an argument that is already in the formula.
  test.each([
    ['limit(k*m*n*t*p, t, 2)', 'q*t', '[24n,48n]'],
    ['limit(D(u*k*m*n*t*p, u), t, 2)', 'q*t', '[24n,48n]'],
    ['limit(D(u*k*m*n*t*p, u), t, 2)', 'q', '[12n,24n]'],
    ['integrate(4k*m*n*t*p, (t, 0, 1))', 'q*t', '[3n,6n]'],
    ['D(k*m*n*t*p, t)', 'q*t', '[9n * t^2,18n * t^2]'],
  ])('%s with %s and the name n', (body, argument, expected) => {
    const list = `(m => [${body} for k in 1..2])(${argument})`;
    for (const around of [
      `(n => ${list})(3)`,
      `do { let n = 3; ${list} }`,
      `let n = 3; ${list}`,
    ])
      expect(run(`function g(p, q) { ${around} }\ng(t, n)`)).toBe(expected);
  });

  test('a caller name with the spelling of a parameter of the same literal', () => {
    const list =
      '((m, n) => [limit(D(u*(k + m)*n*t*p, u), t, 2) for k in 1..2])(m*p, x)';
    expect(run(`function g(p) { ${list} }\ng(t)`)).toBe(
      '[8m * x + 4x,8m * x + 8x]'
    );
  });
});

describe('CE-4777: a function that reads a name with the spelling of a variable', () => {
  test.each([
    [
      'function g(p) { (f => [limit(f(k*t*p), t, 2) for k in 1..2])(z => t*z) }\nprint(g(t))\ng(t)',
      '[4t,8t]',
    ],
    [
      'function g(p) { (f => [limit(D(u*f(k*t*p), u), t, 2) for k in 1..2])(z => u*z) }\nprint(g(t))\ng(t)',
      '[4u,8u]',
    ],
    [
      'function g(p) { (f => limit(D(u*f(t*p), u), t, 2))(z => u*z) }\nprint(g(t))\ng(t)',
      '4u',
    ],
  ])('the witness %s', (program, expected) => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { value, diagnostics } = executeEpsil(ce, program);
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual([expected]);
    expect(value!.toString()).toBe(expected);
  });

  test.each([
    [
      '[limit(f(k*t*p), t, 2) for k in 1..2]',
      'z => t*z',
      'x',
      '[2t * x,4t * x]',
    ],
    ['[limit(f(k*t*p), t, 2) for k in 1..2]', 'z => t*z', 't^2', '[8t,16t]'],
    ['[limit(t => f(k*t*p), 2) for k in 1..2]', 'z => t*z', 't', '[4t,8t]'],
    [
      '[integrate(f(k*t*p), (t, 0, 1)) for k in 1..2]',
      'z => t*z',
      't',
      '[1/3 * t,2/3 * t]',
    ],
    ['x => limit(f(x*t*p), t, 2)', 'z => t*z', 't)(3', '12t'],
    [
      '[limit(sum(f(k*t*p*j), (j, 1, 2)), t, 2) for k in 1..2]',
      'z => t*j*z',
      't*j',
      '[12t * j^2,24t * j^2]',
    ],
    [
      '[limit(D(u*f(k*t*p), u), t, 2) for k in 1..2]',
      'z => u*t*z',
      't',
      '[4t * u,8t * u]',
    ],
    // A second literal puts its value in the formula after the function.
    [
      '(h => [limit(f(h(k*t*p)), t, 2) for k in 1..2])(z => t*z)',
      'z => t*z',
      't',
      '[4t^2,8t^2]',
    ],
    [
      '(h => [limit(limit(u*f(p)*h(t), u, 1), t, 2) for k in 1..1])(z => t*z)',
      'z => u*z',
      't',
      '[4t * u]',
    ],
    // The outer operator takes the formula of the inner one as written.
    [
      '[D(integrate(u*f(p)*t, (u, 0, 1)), t) for k in 1..1]',
      'z => u*z',
      't',
      '[t * u]',
    ],
  ])('%s with %s and %s', (body, fn, argument, expected) => {
    expect(run(`function g(p) { (f => ${body})(${fn}) }\ng(${argument})`)).toBe(
      expected
    );
  });

  test('a parameter of a literal around the function', () => {
    const list = '[D(integrate(u*f(p)*q*t, (u, 0, 1)), t) for k in 1..1]';
    expect(
      run(`function g(p) { (q => (f => ${list})(z => u*z))(t) }\ng(t)`)
    ).toBe('[3/2 * u * t^2]');
  });

  // The function is the parameter of the running call: the variable of an inner
  // operator gets another name too.
  test.each([
    ['limit(D(u*f(3), u), t, 2)', '3u'],
    ['D(D(u*f(t)*t, u), t)', '2t * u'],
    ['integrate(D(u*f(t)*t, u), (t, 0, 3))', '9u'],
    ['D(integrate(u*f(t)*t, (u, 0, 1)), t)', 't * u'],
    ['limit(integrate(u*f(t)*t, (u, 0, 1)), t, 2)', '2u'],
    ['limit(limit(u*f(t)*t, u, 3), t, 2)', '12u'],
    ['limit(sum(D(u*f(t)*j, u), (j, 1, 2)), t, 2)', '6u'],
    ['limit(sum(D(u^2*f(t), u), (u, 1, 2)), t, 2)', '12u'],
    ['do { let u = 7; limit(D(u^2*f(t), u), t, 2) }', '28u'],
  ])('%s with a parameter f', (body, expected) => {
    expect(run(`function g(f) { ${body} }\ng(z => u*z)`)).toBe(expected);
  });

  // The formula of the caller is still read in the variable of the inner operator.
  test.each([
    ['limit(D(u*p + f(0), u), t, 2)', 'z => u*z', 'u', '2u'],
    ['limit(limit(u*p + f(0)*t, u, 3), t, 2)', 'z => u*z', 'u', '9'],
    [
      'integrate(integrate(u*p + f(0)*t, (u, 0, 1)), (t, 0, 1))',
      'z => u*z',
      'u',
      '1/3',
    ],
    [
      'limit(D(f(t)*u + p, u), t, 2)',
      'z => if z > 0 { z } else { u }',
      'u^2',
      '2u + 2',
    ],
    ['limit(D(u*f(t)*p, u), t, 2)', 'z => u*z', 'u^2', '6u * u^2'],
    ['(h => limit(D(u*p*h(t), u), t, 2))(f)', 'z => u*z', 'u', '4u * u'],
  ])('%s with %s and %s', (body, fn, argument, expected) => {
    expect(run(`function g(f, p) { ${body} }\ng(${fn}, ${argument})`)).toBe(
      expected
    );
  });

  test('a quotation in the function keeps its name', () => {
    const list = '[limit(f(k*t*p), t, 2) for k in 1..2]';
    const g = (fn: string) =>
      run(`function g(p) { (f => ${list})(${fn}) }\ng(t)`);
    expect(g('z => t*z*length([Hold(t)])')).toBe('[4t,8t]');
    expect(g('z => t*z*r(Hold(t))')).toContain('r(Hold(t))');
  });

  test.each([
    [
      '(f => [limit(D(u*f(k*t*p), u), t, 2) for k in 1..2])(z => u*z)',
      '[12,24]',
    ],
    ['(f => limit(D(u*f(t*p), u), t, 2))(z => u*z)', '12'],
  ])('%s with a parameter u', (body, expected) => {
    expect(run(`function g(p, u) { ${body} }\ng(t, 3)`)).toBe(expected);
  });
});

describe('CE-4269: a local function that reads a parameter, in a calculus operator', () => {
  test('the witness', () => {
    expect(
      run(
        'function g(c) { let f = z => z + c; integrate(f(x), (x, 0, 1)) }\ng(x)'
      )
    ).toBe('1');
  });

  const F = 'let f = z => z + c';
  const PIECEWISE = 'let f = z => if z > 0 { z*c } else { c }';
  const STEPS = 'let f = z => { let w = z; w*c }';

  // A parameter gives the value that a local with the same value gives.
  test.each([
    [`${F}; integrate(f(x), (x, 0, 1))`, 'x', '1'],
    [`${F}; integrate(f(x), (x, 0, 1))`, 'x^2', '5/6'],
    [`${F}; integrate(f(x), (x, 0, 1))`, 'y', 'y + 1/2'],
    [`${F}; integrate(f(x), (x, 0, 1))`, '3', '7/2'],
    [`${F}; integrate(f(t), (t, 0, f(1)))`, 't', '(t + 1)^2'],
    [`${F}; integrate(f(x), x)`, 'x', 'x^2'],
    [`${F}; D(f(x), x)`, 'x^2', '2x + 1'],
    [`${F}; limit(f(x), x, 3)`, 'x^2', '12'],
    [`${F}; [integrate(k*f(x), (x, 0, 1)) for k in 1..2]`, 'x', '[1,2]'],
    [`${F}; let h = z => f(z); integrate(h(x), (x, 0, 1))`, 'x', '1'],
    [`${F}; f(1) + integrate(f(x), (x, 0, 1))`, 'x', 'x + 2'],
    [
      'let f = z => sum(k*c*z, (k, 1, 2)); integrate(f(x), (x, 0, 1))',
      'k*x',
      'k',
    ],
    // A branch in braces is a block of its own.
    [`${PIECEWISE}; integrate(f(x), (x, 1, 2))`, 'x', '7/3'],
    [`${PIECEWISE}; limit(f(x), x, 2)`, 'x', '4'],
    [`${PIECEWISE}; D(f(x), x)`, 'x', 'If(0 < x, x + x, 1)'],
    // A body of several statements is not written in place of the call.
    [`${STEPS}; D(f(x), x)`, 'x', 'x + x'],
    [`${STEPS}; D(f(x), x)`, 'y', 'y'],
    [`let f = z => { let w = z; w + c }; D(f(x), x)`, 'x^2', '2x + 1'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(c) { ${body} }\ng(${argument})`)).toBe(expected);
    expect(run(`function g(a) { let c = a; ${body} }\ng(${argument})`)).toBe(
      expected
    );
  });

  test('the operand reads the parameter too', () => {
    const g = `function g(c) { ${F}; integrate(f(x) + c, (x, 0, 1)) }`;
    expect(run(`${g}\ng(x)`)).toBe('3/2');
  });

  test('two parameters, and a name of the argument that is a parameter', () => {
    const g =
      'function g(c, d) { let f = z => z + c*d; integrate(f(x), (x, 0, 1)) }';
    expect(run(`${g}\ng(x, 2)`)).toBe('3/2');
    expect(run(`${g}\ng(d*x, 3)`)).toBe('3/2 * d + 1/2');
  });

  // `D` of a local function of several statements.
  test.each([
    // The branch is chosen for the argument of the call.
    [
      'let f = z => { let w = z; if isSame(evaluate(w), 0) { c } else { 2c } }; D(f(0), x)',
      'x',
      '1',
    ],
    // The variable of an operator in the body is not the variable of `D`.
    [
      'let f = z => { let w = z^2; integrate(t*w, (t, 0, 1)) + c }; D(f(x), x)',
      'x',
      'x + 1',
    ],
    ['let f = z => { let s = D(z^2, z); s*c }; D(f(x), x)', 'x', '2x + 2x'],
    // The index of the sum is not the `k` of the caller.
    [`${STEPS}; D(sum(f(k*x), (k, 1, 2)), x)`, 'k*x', '3k * x + 3k * x'],
    [`${F}; integrate(if x > 0 { f(x) } else { 0 }, (x, 1, 2))`, 'x', '3'],
    // The variable of the inner `D` is the `x` of the caller's formula.
    [`${STEPS}; D(D(f(x), x), x)`, 'x', '2'],
    [`${STEPS}; integrate(D(f(x), x), (x, 0, 1))`, 'x', '1'],
    [`${STEPS}; limit(D(f(x), x), x, 2)`, 'x', '4'],
    [
      `${STEPS}; integrate(sum(D(f(k*x), x), (k, 1, 2)), (x, 0, 1))`,
      'k*x',
      '3k',
    ],
    [`${STEPS}; D(D(f(x), x), x)`, 'x^2', '6x'],
    [
      'let f = (u, v) => { let w = u*v; w*c }; D(D(f(x, y), x), y)',
      'x*y',
      '2x * y + 2x * y',
    ],
    [
      'let f = z => { let w = z; let s = D(x^3, x); s*w*c }; D(f(2), x)',
      'x',
      '18x^2',
    ],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(c) { ${body} }\ng(${argument})`)).toBe(expected);
  });

  // These stay unevaluated: the function that is returned reads the local `w`,
  // and the variable of the inner `D` cannot be told from the argument.
  test.each([
    ['let f = z => { let w = z; t => t*w*c }; D(f(x)(3), x)'],
    ['let f = z => { let w = z; D(w*x^3*c, x) }; D(f(x), x)'],
  ])('unevaluated: %s', (body) => {
    expect(run(`function g(c) { ${body} }\ng(x)`)).toMatch(/^D\(/);
  });

  test('a recursive call in the argument keeps the chain rule', () => {
    const program = [
      'function r(t) { t*r(t - 1) }',
      'function g(c) { let f = z => { let w = z; w + c }; D(f(r(x)), x) }',
      'g(x)',
    ].join('\n');
    expect(run(program)).toBe('Apply(Derivative(r, 1), x) + 1');
  });

  test('a bound that calls the local function', () => {
    const local = 'let f = z => z*x';
    expect(
      run(
        `function g(x) { ${local}; integrate(x*t, (x, 0, 1), (t, 0, f(2))) }\ng(3)`
      )
    ).toBe('9');
  });
});

describe('CE-4535: a branch with braces reads the formula of the caller', () => {
  test('the witness', () => {
    const printed: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void printed.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function g(c) { D(if x > 0 { x*c } else { c }, x) }',
        'print(g(x))',
        'function h(c) { integrate(if x > 0 { x*c } else { c }, (x, 1, 2)) }',
        'print(h(x))',
        'function k(c) { limit(if x > 0 { x*c } else { c }, x, 2) }',
        'print(k(x))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(printed).toEqual(['If(0 < x, 2x, 1)', '7/3', '4']);
  });

  const IF = 'if x > 0 { x*c } else { c }';

  test.each([
    [`D(${IF}, x)`, 'x^2', 'If(0 < x, 3x^2, 2x)'],
    [`D(${IF}, x)`, 'y', 'If(0 < x, y, 0)'],
    [`D(${IF}, x)`, '[x, 1]', 'If(0 < x, [2x,1], [1,0])'],
    [`D(D(${IF}, x), x)`, 'x', 'If(0 < x, 2, 0)'],
    [`limit(x => ${IF}, 2)`, 'x', '4'],
    [`limit(D(${IF}, x), x, 2)`, 'x', '4'],
    ['D(do { x*c }, x)', 'x', '2x'],
    [
      'D(if x > 0 { x*c } else if x < -1 { c } else { 2c }, x)',
      'x',
      'If(0 < x, 2x, If(x < -1, 1, 2))',
    ],
    [
      'D(if x > 0 { if x > 1 { x*c } else { c } } else { c }, x)',
      'x',
      'If(0 < x, If(1 < x, 2x, 1), 1)',
    ],
    // An index or a parameter in a branch does not capture a name of the
    // formula.
    [
      'D(if x > 0 { sum(k*c, (k, 1, 2)) } else { c }, x)',
      'k*x',
      'If(0 < x, 3k, k)',
    ],
    [
      'D((j => { if j > 0 { j*c } else { c } })(3), x)',
      'j*x',
      'If(0 < 3, 3j, j)',
    ],
    // The value is in a list or a function that the call returns.
    [`[integrate(k * (${IF}), (x, 1, 2)) for k in 1..2]`, 'x', '[7/3,14/3]'],
    [`map(k => limit(k * (${IF}), x, 2), [1, 2])`, 'x', '[4,8]'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(c) { ${body} }\ng(${argument})`)).toBe(expected);
  });

  test('in a returned function', () => {
    expect(run(`function g(c) { x => D(${IF}, x) }\ng(x)(3)`)).toBe('6');
  });
});

describe('CE-4663: a branch with a local variable reads the formula of the caller', () => {
  test('the witness', () => {
    const printed: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void printed.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function k(c) { limit(if x > 0 { let w = x*c; w } else { c }, x, 2) }',
        'print(k(x))',
        'function m(c) { limit(do { let w = x*c; w }, x, 2) }',
        'print(m(x))',
        'function h(c) { integrate(if x > 0 { let w = x*c; w } else { c }, (x, 1, 2)) }',
        'print(h(x))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(printed).toEqual(['4', '4', '7/3']);
  });

  const IF = 'if x > 0 { let w = x*c; w } else { c }';

  test.each([
    [`D(${IF}, x)`, 'x', 'If(0 < x, 2x, 1)'],
    ['D(do { let w = x*c; w }, x)', 'x', '2x'],
    ['integrate(do { let w = x*c; w }, (x, 1, 2))', 'x', '7/3'],
    [`integrate(${IF}, (x, 1, 2))`, '[x, 1]', '[7/3,3/2]'],
    // The local does not capture a name of the formula.
    [`D(${IF}, x)`, 'w*x', 'If(0 < x, 2w * x, w)'],
    [`integrate(${IF}, (x, 1, 2))`, 'w*x', '7/3 * w'],
    ['integrate(do { let c = 2*c; c }, (x, 0, 1))', '3', '6'],
  ])('%s with %s', (body, argument, expected) => {
    expect(run(`function g(c) { ${body} }\ng(${argument})`)).toBe(expected);
  });
});

describe('CE-4537: a coefficient of the formula that a called function reads too', () => {
  test('the witness', () => {
    const printed: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void printed.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function g(a) { let c = a; let f = z => z + c; D(f(x) + c, x) }',
        'print(g(x))',
        'function h(a) { let c = a; let f = z => z + c; integrate(f(x) + c, (x, 0, 1)) }',
        'print(h(x))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(printed).toEqual(['2', 'x + 1']);
  });

  // The written `c` stays a name, and `f` reads its value.
  test.each([
    ['D(f(x) + c, x)', '2'],
    ['D(c*f(x), x)', '2c'],
    ['D(f(c), x)', '1'],
    ['D([f(x) + c, c*x], x)', '[2,c]'],
    ['D(sum(f(x)*c*k, (k, 1, 3)), x)', '12c'],
    ['integrate(f(x) + c, (x, 0, 1))', 'c + 1'],
    ['integrate(f(x) + c, x)', 'x^2 + c * x'],
    ['limit(f(x) + c, x, 2)', 'c + 4'],
    // The call is under a nested operator in the same variable.
    ['limit(D(f(x)*c, x)*f(x), x, 2)', '8c'],
    ['integrate(D(f(x)*c, x)*f(x), (x, 0, 1))', '2c'],
    ['D(D(f(x)*c, x)*f(x), x)', '4c'],
    ['D(D(f(x)^2, x), x)', '8'],
    ['integrate(D(f(x) + 1, x), (x, 0, 1))', '2'],
    ['D(integrate(f(x) + c, x), x)', 'c + 2x'],
    ['integrate(integrate(f(x), x), (x, 0, 1))', '1/3'],
    ['integrate(limit(f(x)*x, x, 2)*f(x), (x, 0, 1))', '8'],
    ['integrate(integrate(f(x)*c, (x, 0, 1))*x, (x, 0, 1))', '1/2 * c'],
    ['solve(D(f(x)^2, x) + c == 4, x)', '[-1/8 * c + 1/2]'],
    // The index of a sum is not the `x` of the value of `c`.
    ['D(sum(f(x), (x, 1, 3)) + f(x), x)', '5'],
    ['solve(f(x) + c == 4, x)', '[-1/2 * c + 2]'],
    ['NSolve(f(x) + c == 4, x)', '[-0.5 * c + 2]'],
    ['solve([f(x) + y == 4, c + y == 1], [x, y])', '[(1/2 * (c + 3), 1 - c)]'],
  ])('a program variable: %s', (body, expected) => {
    expect(run(`let c = x\nf(z) = z + c\n${body}`)).toBe(expected);
  });

  test.each([
    ['z => z + c', 'D(f(x) + c, x)', 'x^2', '2x + 1'],
    ['z => z + c', 'D(f(x) + c, x)', 'y', '1'],
    ['z => z + c', 'limit(f(x) + c, x, 2)', 'x', 'x + 4'],
    ['z => z*c', 'solve(f(x) + c == 4, x)', 'x', '[sqrt(4 - x),-sqrt(4 - x)]'],
    ['z => { let w = z; w + c }', 'D(f(x) + c, x)', 'x', '2'],
  ])('a local: f = %s, %s with %s', (f, body, argument, expected) => {
    expect(
      run(`function g(a) { let c = a; let f = ${f}; ${body} }\ng(${argument})`)
    ).toBe(expected);
  });

  test('the value of a coefficient that does not hold the variable stays a name', () => {
    expect(run('let c = 3\nf(z) = z + c\nintegrate(f(x) + c, (x, 0, 1))')).toBe(
      '2c + 1/2'
    );
  });

  test('the body reads the unknown and the coefficient', () => {
    expect(run('let c = x\nf(z) = z*x + c\nsolve(f(1) + c == 4, x)')).toBe(
      '[-1/2 * c + 2]'
    );
  });

  test.each([
    ['h(z) = z*D(c^2, c)\nf(z) = z*x\nsolve(f(x)*h(2) == c, x)', '[1/2,-1/2]'],
    ['f(z) = D(c^2*z, c)*x\nsolve(f(2) + c == 4, x)', '[1 / c - 1/4]'],
  ])('a derivative in the coefficient: %s', (program, expected) => {
    expect(run(`let c = 3\n${program}`)).toBe(expected);
  });

  test('a coefficient with an emoji as its name', () => {
    const ce = new ComputeEngine();
    ce.assign('🍎', ce.symbol('x'));
    ce.assign('f', ce.expr(['Function', ['Add', 'z', { sym: '🍎' }], 'z']));
    const formula = ce.expr(['D', ['Add', ['f', 'x'], { sym: '🍎' }], 'x']);
    expect(formula.evaluate().toString()).toBe('2');
  });

  test('a binder of the body does not capture the written coefficient', () => {
    expect(
      run('let c = x\nlet q = c\nf(z) = sum(c*z, (c, 1, n))*q\nD(f(c), x)')
    ).toBe('sum_(c_1=1)^(n)(c * "c_1")');
  });

  test('the result has the bindings of the caller', () => {
    const ce = new ComputeEngine();
    const program = 'let c = x\nf(z) = z*x + c\nD(f(x^2) + c, x)';
    const { value } = executeEpsil(ce, program);
    expect(value!.simplify().isSame(ce.parse('3x^2+1'))).toBe(true);
  });

  test('a constant that calls host code is not requested', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('k', {
      isConstant: true,
      type: 'number',
      value: (engine) => {
        calls++;
        return engine.number(5);
      },
    });
    ce.declare('c', 'number');
    ce.assign('c', ce.symbol('x'));
    ce.assign('f', ce.expr(['Function', ['Add', 'z', 'c'], 'z']));
    const formula = ce.expr([
      'D',
      ['Add', ['f', 'x'], ['Multiply', 'k', 'c']],
      'x',
    ]);
    ce.precision += 1;
    const before = calls;
    expect(formula.evaluate().toString()).toBe('2');
    expect(calls).toBe(before);
  });

  test('the point of a limit with the name of its parameter', () => {
    expect(
      run(
        'let c = x\nf(z) = z + limit(c => c, c)\nintegrate(f(x) + c, (x, 0, 1))'
      )
    ).toBe('c + 1');
  });

  test('a function of several statements in a nested derivative', () => {
    const f = 'let c = x\nfunction f(z) { let w = z; w*c }';
    expect(run(`${f}\nsolve(D(f(x), x) + c == 4, x)`)).toBe('[-1/2 * c + 2]');
    expect(run(`${f}\nlimit(D(f(x), x) + c, x, 2)`)).toBe('c + 4');
  });

  // The value of `c` has the name of the index of the sum.
  test('unevaluated when a value cannot be written in the body', () => {
    const f = 'let c = k*x\nf(z) = sum(k*c*z, (k, 1, 2))';
    expect(run(`${f}\nintegrate(f(x), (x, 0, 1))`)).toBe('k');
    expect(run(`${f}\nintegrate(f(x) + c, (x, 0, 1))`)).toMatch(/^int_/);
  });

  // The body has several statements, so it is not written in place.
  test('unevaluated', () => {
    const f = 'let c = x\nfunction f(z) { let w = z; w + c }';
    expect(run(`${f}\nlimit(f(x) + c, x, 2)`)).toMatch(/^lim_/);
    expect(run(`${f}\nsolve(f(x) + c == 4, x)`)).toMatch(/^Solve\(/);
  });
});

describe('CE-4691: a called function reads a constant whose value holds the variable', () => {
  test('the witness', () => {
    const printed: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void printed.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'const k = x',
        'h(z) = z + k',
        'print(D(h(x), x))',
        'print(integrate(h(x), (x, 0, 1)))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(printed).toEqual(['2', '1']);
  });

  test('the witness with a local constant', () => {
    const g =
      'function g(a) { const c = a; let f = z => z + c; D(f(x) + c, x) }';
    expect(run(`${g}\ng(x)`)).toBe('2');
    expect(run(`${g}\ng(x^2)`)).toBe('2x + 1');
    expect(run(`${g}\ng(y)`)).toBe('1');
  });

  test.each([
    ['D(h(3)*k, x)', 'k'],
    ['D(h(x)^2, x, x)', '8'],
    ['D(D(h(x)^2, x), x)', '8'],
    ['D(h, x)', '2'],
    ['[D(h(x)^i, x) for i in 1..3]', '[2,8x,24x^2]'],
    ['integrate(h(x), x)', 'x^2'],
    ['limit(h(x), x, 3)', '6'],
    ['solve(h(x) + k == 6, x)', '[3 - 1/2 * k]'],
  ])('a program constant: %s', (body, expected) => {
    expect(run(`const k = x\nh(z) = z + k\n${body}`)).toBe(expected);
  });

  test('a constant that reads another constant', () => {
    const program = 'const j = x\nconst k = j^2\nh(z) = z*k\nD(h(3), x)';
    expect(run(program)).toBe('6x');
  });

  test('a constant without the variable stays a name', () => {
    const program = 'const k = 3\nh(z) = z*k\nintegrate(h(x) + k, (x, 0, 1))';
    expect(run(program)).toBe('3/2 * k');
    expect(run('h(z) = z*pi\nD(h(x), x)')).toBe('pi');
  });

  test.each([
    [{}, '2'],
    // `evaluate()` keeps this constant as a symbol.
    [{ holdUntil: 'N' as const }, '1'],
  ])('a constant of a host, with %j', (options, expected) => {
    const ce = new ComputeEngine();
    const value = ce.symbol('x');
    ce.declare('k', { isConstant: true, type: 'number', value, ...options });
    ce.assign('h', ce.expr(['Function', ['Add', 'z', 'k'], 'z']));
    const formula = ce.expr(['D', ['h', 'x'], 'x']);
    expect(formula.evaluate().toString()).toBe(expected);
  });

  test('a constant with a value function is not read as a formula', () => {
    const ce = new ComputeEngine();
    const value = (engine: ComputeEngine) => engine.symbol('x');
    ce.declare('k', { isConstant: true, type: 'number', value });
    ce.assign('h', ce.expr(['Function', ['Add', 'z', 'k'], 'z']));
    const formula = ce.expr(['D', ['h', 'x'], 'x']);
    expect(formula.evaluate().toString()).toBe('1');
  });
});

describe('CE-4216: a parameter or a local does not capture a name of the formula', () => {
  test('the witness', () => {
    const { value, diagnostics } = executeEpsil(
      new ComputeEngine(),
      [
        'function g(p) { let r = k => D(D(k*u*t*p, u), t); r(1) }',
        '[g(k*t), g(m*t)]',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(value!.toString()).toBe('[2k * t,2m * t]');
  });

  // `k` is 3 in the body, and the `k` of the argument is the name of the caller.
  test.each([
    ['D(D(k*u*t*p, u), t)', 'k*t', '6k * t'],
    ['D(D(k*u*t*p, t), u)', 'k*t', '6k * t'],
    ['D(D(k^2*u*t*p, u), t)', 'k*t', '18k * t'],
    ['D(D(D(k*u*t*w*p, w), u), t)', 'k*t', '6k * t'],
    ['D(D(p*u/k, u), t)', 'k*t', '1/3 * k'],
    ['D(D(k*u*t*p, [u, 1]), t)', 'k*t', '6k * t'],
    ['D(sum(D(k*u*t*p, u), (x, 1, 2)), t)', 'k*t*x', '12k * t * x'],
    ['D(D((i => i*k*u*t*p)(2), u), t)', 'k*t', '12k * t'],
    ['integrate(D(k*u*t*p, u), t)', 'k*t', 'k * t^3'],
    ['limit(integrate(k*u*t*p, u), t, 2)', 'k*t', '6k * u^2'],
    ['integrate(p/k, t)', 'k*t', '1/6 * k * t^2'],
    ['solve(p == k, t)', 'k*t', '[3 / k]'],
    // The inner index is not the parameter.
    ['D(sum(k*t*p, (k, 1, 2))*k, t)', 'k*t', '18k * t'],
  ])('%s with %s', (body, argument, expected) => {
    const call = `g(${argument})`;
    expect(run(`function g(p) { let r = k => ${body}; r(3) }\n${call}`)).toBe(
      expected
    );
    expect(run(`function g(p) { let k = 3; ${body} }\n${call}`)).toBe(expected);
    expect(run(`function f(p, k) { ${body} }\nf(${argument}, 3)`)).toBe(
      expected
    );
  });

  // The local is read after the operator got the formula: in a list or a function
  // that leaves the call.
  test.each([
    ['[D(D(k*u*t*p, u), t) for i in 1..2]', '', '[6k * t,6k * t]'],
    ['map(i => D(D(i*k*u*t*p, u), t), [1, 2])', '', '[6k * t,12k * t]'],
    ['i => D(D(i*k*u*t*p, u), t)', '(2)', '12k * t'],
  ])('a local read in %s', (body, call, expected) => {
    expect(run(`function g(p) { let k = 3; ${body} }\ng(k*t)${call}`)).toBe(
      expected
    );
  });

  // A local whose value has the variable is a constant for the operator.
  test('a local whose value has the variable', () => {
    expect(run('function g(p) { let k = t^2; D(k*t*p, t) }\ng(k*t)')).toBe(
      '2k * t^3'
    );
  });

  // A list stays paired with the list of points.
  test.each([
    ['function f(t, k, p) { D(k*p*t^2, t) }\nf([1, 2], [3, 4], k*s)'],
    ['function f(p, t) { let k = [3, 4]; D(k*p*t^2, t) }\nf(k*s, [1, 2])'],
  ])('a list: %s', (program) => {
    expect(run(program)).toBe('[6k * s,16k * s]');
  });

  // The name that a block declares is not the local around the operator.
  test.each([
    ['p*(do { let k = 4; k*t })'],
    ['p*(if t > 0 { let k = 4; k*t } else { 1 })'],
  ])('a block that declares the name: %s', (operand) => {
    const value = (name: string) =>
      run(`function g(p) { let k = 3; D(${operand}, t) }\ng(${name}*t)`);
    expect(value('k')).not.toContain('Error');
    expect(value('k')).toContain('k * t');
  });

  test('a very deep operand', () => {
    let body: any = ['Multiply', 'k', 't', 'p'];
    for (let i = 0; i < 2000; i++) body = ['Negate', body];
    const g = ['Function', ['D', body, 't'], 'p', 'k'];
    expect(
      new ComputeEngine()
        .expr(['Apply', g, ['Multiply', 'k', 't'], 3] as any)
        .evaluate()
        .toString()
    ).toBe('6k * t');
  });

  test('a local that is deep in the operand, with a parameter that is not', () => {
    let deep: any = 'k';
    for (let i = 0; i < 600; i++) deep = ['Negate', deep];
    const inner = ['D', ['Divide', ['Multiply', 'u', 'p'], deep], 'u'];
    const block = [
      'Block',
      ['Declare', 'k'],
      ['Assign', 'k', 3],
      ['D', inner, 't'],
    ];
    expect(
      new ComputeEngine()
        .expr([
          'Apply',
          ['Function', block, 'p'],
          ['Multiply', 'k', 't'],
        ] as any)
        .evaluate()
        .toString()
    ).toBe('1/3 * k');
  });

  test('the argument of the local function is a formula', () => {
    const local = 'let r = k => D(D(k*u*t*p, u), t)';
    expect(run(`function g(p) { ${local}; r(q) }\ng(k*t)`)).toBe('2k * q * t');
    expect(run(`function g(p) { ${local}; r(u) }\ng(k*t)`)).toBe('4k * t * u');
  });
});

describe('CE-4419: an element of a later clause has the values of the earlier indexes', () => {
  test('the witness', () => {
    const printed: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: { log: (line) => void printed.push(line), readLine: () => '' },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'print([m for k in 1..2, m in [D(k*z^2, z)]])',
        'print([m for k in 1..2, m in [integrate(k*z, (z, 0, 1))]])',
        'print([m for k in 1..2, m in [limit(k*z, z, 2)]])',
        'print([m for k in 1..2, m in [solve(z == k, z)]])',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(printed).toEqual(['[2z,4z]', '[1/2,1]', '[2,4]', '[[1],[2]]']);
  });

  const lists: [list: string, expected: string][] = [
    ['[m for k in 1..2, m in [D(k*z^2, z)]]', '[2z,4z]'],
    ['[m + k for k in 1..2, m in [D(k*z^2, z)]]', '[2z + 1,4z + 2]'],
    [
      '[(a, b) for k in 1..2, (a, b) in [(D(k*z^2, z), k)]]',
      '[(2z, 1),(4z, 2)]',
    ],
    ['[m for (k, j) in [(1, 2), (3, 4)], m in [D(k*z^j, z)]]', '[2z,12z^3]'],
    ['[m for k in 1..2, m in {a: D(k*z^2, z)}]', '[("a", 2z),("a", 4z)]'],
    [
      '[m for k in 1..2, m in map(t => D(k*t*z^2, z), [1, 2])]',
      '[2z,4z,4z,8z]',
    ],
    // The guard and a third clause read the element.
    ['[m for k in 1..2, m in [limit(k*z, z, 2)] if m > 2]', '[4]'],
    ['[n for k in 1..2, m in [D(k*z^2, z)], n in [m, m*k]]', '[2z,2z,4z,8z]'],
    // The later clause binds the name of the earlier index again.
    ['[k for k in 1..2, k in [D(k*z^2, z), D(k*z^3, z)]]', '[2z,3z^2,4z,6z^2]'],
    // The value of the index has the variable of the operator.
    ['[m for k in [z, 2z], m in [D(k*z^2, z)]]', '[2z^2,4z^2]'],
    // A function keeps the value of the index.
    ['[m(3) for k in 1..2, m in [x => D(k*t^2, t) + x]]', '[2t + 3,4t + 3]'],
  ];
  test.each(lists)('%s', (list, expected) => {
    expect(run(list)).toBe(expected);
    expect(run(`let k = 11\n${list}`)).toBe(expected);
  });

  test('the asynchronous route', async () => {
    const { value } = await executeEpsilAsync(new ComputeEngine(), lists[0][0]);
    expect(value!.toString()).toBe(lists[0][1]);
  });

  test('a `k` of the caller is not the index', () => {
    expect(run('function g(p) { [m for k in 1..2, m in [p]] }\ng(k)')).toBe(
      '[k,k]'
    );
    expect(
      run('function g(p) { [m for k in 1..2, m in [D(k*p, z)]] }\ng(k*z)')
    ).toBe('[k,2k]');
  });

  // A function of a later clause shares the index with the body, and can
  // assign it.
  test.each([
    ['[m(5) for s in [0, 100], m in [x => { s += x; s }]]', '[5,105]'],
    [
      '[(m(), m(), k) for k in 1..2, m in [() => { k = k + 1; k }]]',
      '[(2, 3, 1),(3, 4, 2)]',
    ],
    ['[m[1](5) for s in [0, 100], m in [[x => { s += x; s }]]]', '[5,105]'],
    [
      '[(m[1](0), m[2](0)) for k in 1..2, m in [(x => { k = k + 1; k }, x => k)]]',
      '[(2, 2),(3, 3)]',
    ],
    [
      '[(m[1](0), m[2]) for k in 1..2, m in [(x => { k = k + 1; k }, D(k*z^2, z))]]',
      '[(2, 2z),(3, 4z)]',
    ],
  ])('%s', (list, expected) => {
    expect(run(`listFrom(${list})`)).toBe(expected);
  });

  test('a loop and a parallel comprehension', () => {
    const ce = new ComputeEngine();
    const clauses = [
      ['Element', 'k', ['Range', 1, 2]],
      [
        'Element',
        'm',
        ['List', ['D', ['Multiply', 'k', ['Square', 'z']], 'z']],
      ],
    ];
    expect(
      ce
        .expr(['ParallelComprehension', 'm', ...clauses] as any)
        .evaluate()
        .toString()
    ).toBe('[2z,4z]');
    const isLast = ['Equal', 'm', ['Multiply', 4, 'z']];
    expect(
      ce
        .expr([
          'Loop',
          ['If', isLast, ['Break', 'm'], 'Nothing'],
          ...clauses,
        ] as any)
        .evaluate()
        .toString()
    ).toBe('4z');
  });
});

describe('CE-4429: a formula in a function literal whose parameter gets another name', () => {
  test('the witness', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function g(p) { map(j => D((i => i*t*p)(3)*j, t), [1, 2]) }',
        'print(g(t*j))',
        'function h(p) { map(j => D((i => i*t*p)(j), t), [1, 2]) }',
        'print(h(t*j))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual(['[6j * t,12j * t]', '[2j * t,4j * t]']);
  });

  test.each([
    // The argument does not have the name of the parameter.
    ['map(j => D((i => i*t*p)(3)*j, t), [1, 2])', 't*k', '[6k * t,12k * t]'],
    ['j => D((i => i*t*p)(3)*j, t)', 't*j', '12j * t', '(2)'],
    ['map(j => limit((i => i*t*p)(3)*j, t, 2), [1, 2])', 't*j', '[12j,24j]'],
    [
      'map(j => integrate((i => i*t*p)(3)*j, (t, 0, 1)), [1, 2])',
      't*j',
      '[j,2j]',
    ],
    // The argument has the name of an index or of a local of the formula too.
    [
      'map(j => D(sum(t*p*i, (i, 1, 2))*j, t), [1, 2])',
      't*i*j',
      '[6i * j * t,12i * j * t]',
    ],
    [
      'map(j => D(j*do { let u = 3; u*t*p }, t), [1, 2])',
      't*j*u',
      '[6j * t * u,12j * t * u]',
    ],
    // An operator inside another one.
    [
      'map(j => D(D((i => i*t*p*u)(3)*j, u), t), [1, 2])',
      't*j*u',
      '[12j * t * u,24j * t * u]',
    ],
    // Two parameters get another name.
    [
      'map(j => map(k => D((i => i*t*p)(k)*j, t), [1, 2]), [1, 2])',
      't*j*k',
      '[[2j * k * t,4j * k * t],[4j * k * t,8j * k * t]]',
    ],
    // An element of the list has the variable.
    ['map(j => D((i => i*t*p)(3)*j, t), [t, 2])', 't*j', '[9j * t^2,12j * t]'],
    ['map(j => D((i => i*t*p*j)(3), t), [t, 2])', 't*j', '[9j * t^2,12j * t]'],
  ])('%s with %s', (body, argument, expected, call = '') => {
    expect(run(`function g(p) { ${body} }\ng(${argument})${call}`)).toBe(
      expected
    );
  });
});

describe('CE-4747: the parameter of the literal has the name of a variable of a called function', () => {
  test('the witness', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function h(x) { x^2*t }',
        'print(D(t => h(j)*t, j))',
        'print(integrate(t => h(j)*t, (j, 0, 1)))',
        'print(D((t => h(j)*t)(3), j))',
        'function g(f) { D(t => f(j)*t, j) }',
        'print(g(x => x^2*t))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual([
      '2j * t * t_1',
      '1/3 * t * t_1',
      '6j * t',
      '2j * t * t_1',
    ]);
  });

  const H = 'function h(x) { x^2*t }\n';
  const G = 'let G = t*3\n';
  test.each([
    [H, 'integrate(t => h(j)*t, j)', '1/3 * t * "t_1" * j^3'],
    [H, 'D((t, u) => h(j)*t*u, j)', '2j * t * "t_1" * u'],
    [H, 'D(((t, b)) => h(j)*t*b, j)', '2b * j * t * "t_1"'],
    [H, 'D(t => h(t)*j, j)', 't * "t_1"^2'],
    [H, 'integrate(t => h(j)*t, (j, 0, t))', '1/3 * "t_1" * t^4'],
    [`${H}let k = h\n`, 'D(t => k(j)*t, j)', '2j * t * "t_1"'],
    [`${H}function k(x) { 3*h(x) }\n`, 'D(t => k(j)*t, j)', '6j * t * "t_1"'],
    [`${H}let t = 5\n`, 'D(t => h(j)*t, j)', '10j * "t_1"'],
    // Inside another operator.
    [H, 'D(D(t => h(j)*t, j), j)', '2t * "t_1"'],
    [H, 'limit(D(t => h(j)*t, j), j, 3)', '6t * "t_1"'],
    [H, 'limit(integrate(t => h(j)*t*k, (j, 0, 1)), k, 3)', 't * "t_1"'],
    [H, 'expand(D(t => h(j)*(t + 1), j))', '2j * t * "t_1" + 2j * t'],
    // The value of a variable or of a constant.
    [G, 'D(t => G*t*j, j)', 'G * "t_1"'],
    [G, 'let r = D(t => G*t*j, j); r', '3t * "t_1"'],
    [
      'const c = [t*3, 1]\n',
      'integrate(t => c*t*j, (j, 0, 1))',
      '[3/2 * t * "t_1",1/2 * "t_1"]',
    ],
    // The new name is not in use.
    [`${H}let t_1 = 7\n`, 'D(t => h(j)*t, j)', '2j * t * "t_2"'],
    [`${H}let t_1 = 7\n`, 'limit(D(t => h(j)*t, j), j, 3)', '6t * "t_2"'],
    [H, 'integrate(t => h(j)*t, (j, 0, t_1))', '1/3 * t * "t_2" * "t_1"^3'],
    [
      `${H}let m = t_1\n`,
      'integrate(t => h(j)*t, (j, 0, m))',
      '1/3 * t * "t_2" * "t_1"^3',
    ],
    [
      `${H}function g(p) { integrate(t => h(j)*t, (j, 0, p)) }\n`,
      'g(t_1)',
      '1/3 * t * "t_2" * "t_1"^3',
    ],
    // A binder around the operator has the new name.
    [
      H,
      'limit(sum(D(t => h(j)*t, j)*z, t_1 in 1..3), z, 2)',
      '12j * t * "t_2"',
    ],
    [
      H,
      'integrate(sum(D(t => h(j)*t, j)*z, t_1 in 1..3), (z, 0, 1))',
      '3j * t * "t_2"',
    ],
    [H, 'D(sum(D(t => h(j)*t, j), t_1 in 1..3), j)', '6t * "t_2"'],
    [H, 'D(t_1 => D(t => h(j)*t, j)*t_1*j, j)', '4j * t * "t_1" * "t_2"'],
    [H, 'expand(sum(D(t => h(j)*t, j), t_1 in 1..3))', 'sum(2j * t * "t_2")'],
    [
      `${H}function q() { D(t => h(j)*t, j) }\n`,
      'D(sum(q(), t_1 in 1..3), j)',
      '6t * "t_2"',
    ],
    [
      `${H}function q() { D(t => h(j)*t, j) }\n`,
      'D(t_1 => q()*t_1*j, j)',
      '2j * t * "t_1" * "t_2" + 2j * t * "t_1" * "t_2"',
    ],
    // A function called around the operator reads the new name.
    [
      `${H}function k(x) { x*t_1 }\n`,
      'D(D(t => h(j)*t, j)*k(j), j)',
      '4j * t * "t_1" * "t_2"',
    ],
    [
      `${H}function k(x) { x*t_1 }\n`,
      'expand(D(t => h(j)*t, j)*k(j))',
      '2t * "t_1" * "t_2" * j^2',
    ],
    // The parameter is a variable of the operator, and the called body is read in it.
    [H, 'limit(t => h(t), 2)', '8'],
    [H, 'integrate((t, j) => h(j)*t, (0, 1), (0, 2))', '8/9'],
    // A limit that names no variable takes the first parameter only.
    [H, 'integrate((j, t) => h(j)*t, (0, 1))', '1/3 * t * "t_1"'],
    [
      H,
      'integrate((j, k, t) => h(j)*k*t, (0, 1), (k, 0, 1))',
      '1/6 * t * "t_1"',
    ],
  ])('%s%s', (definitions, body, expected) => {
    expect(run(`${definitions}${body}`)).toBe(expected);
  });

  test.each([
    ['D(D(t => f(j)*t, j), j)', '2t * "t_1"'],
    ['limit(D(t => f(j)*t, j), j, 3)', '6t * "t_1"'],
    ['integrate(t => f(j)*t, (j, 0, 1))', '1/3 * t * "t_1"'],
  ])('the function is an argument of the call: %s', (body, expected) => {
    for (const f of ['x => x^2*t', 'h', 'x => h(x)'])
      expect(run(`${H}function g(f) { ${body} }\ng(${f})`)).toBe(expected);
  });

  test('with evaluateAsync()', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      `${H}D(t => h(j)*t, j)`
    );
    expect(value!.toString()).toBe('2j * t * "t_1"');
  });
});

describe('CE-4749: the parameter of the literal has the name of a parameter around the operator', () => {
  test('the witness', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function g(t) { D(t => t*j, j) }',
        'print(g(5))',
        'let t = 5',
        'print(D(t => t*j, j))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual(['t', 't']);
  });

  test.each([
    ['function f(p, t) { D(t => p*t, j) }\nf(j, 7)', 't'],
    ['do { let t = 5; D(t => t*j, j) }', 't'],
    ['function g(t) { integrate(t => t*j, (j, 0, 1)) }\ng(5)', '1/2 * t'],
    ['function g(t) { [D(t => t*j, j) for i in 1..1] }\ng(5)', '[t]'],
    // The new name of the parameter is not the name of a binder around it.
    [
      'function k(p) { [D(t => p*t, j) for t_1 in 5..6] }\nk(t*j)',
      '[t * "t_2",t * "t_2"]',
    ],
    ['function k(p) { t_1 => D(t => p*t, j) }\nk(t*j)(5)', 't * "t_2"'],
    // Beside the parameter of the function.
    ['function g(t) { D(t => t*j, j) + t }\ng(5)', 't + 5'],
    ['function g(t) { D(t => t*j, j) + t }\ng(t)', '2t'],
    ['function g(t) { let r = D(t => t*j, j); r*t }\ng(5)', '5t'],
    ['function g(t) { [D(t => t*j, j), t] }\ng(5)', '[t,5]'],
    ['function g(t) { s => D(t => t*j, j)*s*t }\ng(5)(3)', '15t'],
    ['function g(p, t) { D(p, j) }\ng(t => t*j, 5)', 't'],
    ['function g(t) { t = 7; D(t => t*j, j) }\ng(5)', 't'],
    ['function g(t) { D(((t, b)) => t*b*j, j) }\ng(5)', 'b * t'],
    // An index, and a variable that is read again later.
    ['[D(t => t*j, j) for t in 1..2]', '[t,t]'],
    ['sum(D(t => t*j, j), t in 1..3)', '3t'],
    ['let t = 5\nlet r = D(t => t*j, j)\nr', 't'],
    // A bound reads the name of the parameter.
    ['integrate(t => t*j, (j, 0, t))', '1/2 * "t_1" * t^2'],
    // The bound is evaluated first: its value `5` does not hold the name.
    ['function g(t) { integrate(t => t*j, (j, 0, t)) }\ng(5)', '25/2 * t'],
    ['function g(t) { integrate(t => t*j, (j, 0, t))*t }\ng(5)', '125/2 * t'],
    [
      'function g(t) { let r = integrate(t => t*j, (j, 0, t)); r + t }\ng(5)',
      '25/2 * t + 5',
    ],
    [
      'function g(t) { integrate(t => t*j, (j, 0, t)) }\ng(t)',
      '1/2 * "t_1" * t^2',
    ],
    // The parameter is the variable of the integral.
    ['function g(t) { integrate(t => t^2, (0, t)) }\ng(3)', '9'],
    // A binder in the formula of another operator.
    ['D(t => D(t => t*j^2, j)*t, j)', '2t * "t_1"'],
    ['D(t => D(t => t*j^2, j), t)', '0'],
    ['D(sum(D(t => t*j^2, j), t in 1..3), j)', '6 * "t_1"'],
    // The library defines the name of the parameter.
    ['function g(N) { D(N => N*j, j) }\ng(5)', '"N_1"'],
    ['D(e => e*j, j)', '"e_1"'],
    ['N(D(e => e*j, j))', '"e_1"'],
    // An integral with no closed form keeps the literal.
    [
      'function g(t) { integrate(t => unknownf(t, j), (j, 0, 1)) }\ng(5)',
      'int_(0)^(1)(unknownf(t, j) dj)',
    ],
    // The type of the name around the operator is not the one of the parameter.
    ['function g(t: real<0..10>) { D(t => abs(t)*j, j) }\ng(5)', '|t|'],
    [
      'function g(t: real<0..10>) { integrate(t => abs(t)*j, (j, 0, 1)) }\ng(5)',
      '1/2 * |t|',
    ],
    ['function g(t: integer) { D(t => floor(t)*j, j) }\ng(5)', 'floor(t)'],
    [
      'function g(t: real<0..10>) { D(D(t => abs(t)*j^2, j), j) }\ng(5)',
      '2 * |t|',
    ],
    ['[D(t => abs(t)*j, j) for t in 1..2]', '[|t|,|t|]'],
    ['let t: real<0..10> = 5\nD(t => abs(t)*j, j)', '|t|'],
    ['let t = "a"\nD(t => t*j, j)', 't'],
    ['function g(t: string) { D(t => t*j, j) }\ng("a")', 't'],
    ['function t(x) { x }\nD(t => t*j, j)', 't'],
    // The literal calls its parameter.
    ['function g(t) { D(t => t(2)*j, j) }\ng(5)', 't(2)'],
    ['let t = 5\nD(t => t(2)*j, j)', 't(2)'],
    ['[D(t => t(2)*j, j) for t in 1..2]', '[t(2),t(2)]'],
    ['function g(t) { integrate(t => t(2)*j, (j, 0, 1)) }\ng(5)', '1/2 * t(2)'],
    [
      'function g(t) { D(t => t(j)*j, j) }\ng(5)',
      'j * Apply(Derivative(t, 1), j) + t(j)',
    ],
    [
      'function g(t) { D(t => t(j)*j, j) }\nlet r = g(5)\nlet t = x => x^2\nr',
      '3j^2',
    ],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('with evaluateAsync()', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      'function g(t) { D(t => t*j, j) }\ng(5)'
    );
    expect(value!.toString()).toBe('t');
  });
});

describe('CE-4779: the variable of a derivative in a list is the parameter of a literal around the list', () => {
  test('the witness', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      ce,
      [
        'function g(p) { (u => [D(D(u^2*k*t*p, u), t) for k in 1..2])(5) }',
        'print(g(t))',
        'function h(p) { (u => [limit(D(u^2*k*t*p, u), t, 2) for k in 1..2])(5) }',
        'print(h(t))',
        'function r(p, q) { (u => [limit(D(u^2*k*t*p, u), t, 2) for k in 1..2])(q) }',
        'print(r(t*x, x))',
        'print(r(t*u, x))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual([
      '[20t,40t]',
      '[40,80]',
      '[8x^2,16x^2]',
      '[12x^2,24x^2]',
    ]);
  });

  const L = (body: string) => `(u => [${body} for k in 1..2])(5)`;
  test.each([
    // The argument has the name of the variable, of the index, or neither.
    [L('limit(D(u^2*k*t*p, u), t, 2)'), 't*u', '[300,600]'],
    [L('limit(D(u^2*k*t*p, u), t, 2)'), 't*k', '[40k,80k]'],
    [L('limit(D(u^2*k*t*p, u), t, 2)'), 'z', '[20z,40z]'],
    [L('limit(D(u^2*k*t*p, u), t, 2)'), '[t, t*u]', '[[40,300],[80,600]]'],
    [L('D(D(u^2*k*t*p, u), t)'), 't*u', '[150t,300t]'],
    [L('D(D(u^2*k*t*p, u), k)'), 'k', '[10k * t,10k * t]'],
    // Other operators, orders and spellings.
    [L('limit(integrate(u^2*k*t*p, u), t, 2)'), 't*u', '[625,1250]'],
    [L('integrate(D(u^2*k*t*p, u), (t, 0, 1))'), 't', '[10/3,20/3]'],
    [L('integrate(D(u^2*k*t*p, u), t)'), 't', '[10/3 * t^3,20/3 * t^3]'],
    [L('integrate(D(u^2*k*t*p, u), t)'), 't*u', '[25t^3,50t^3]'],
    [
      L('limit(series(sin(u)*k*t*p, u, 0, 3), t, 2)'),
      't',
      '[-190/3 + BigO(3125),-380/3 + BigO(3125)]',
    ],
    [L('limit(D(u^2*k*t*p, [u, 2]), t, 2)'), 't*u', '[120,240]'],
    [L('limit(D(u => u^2*k*t*p, u), t, 2)'), 't*u', '[300,600]'],
    [L('limit(D(D(u^3*k*t*p, u), u), t, 2)'), 't*u', '[1200,2400]'],
    [L('D(D(D(u^2*k*t^2*w*p, u), t), w)'), 'w', '[40t * w,80t * w]'],
    [
      '((u, v) => [limit(D(u^4*k*v^2*t*p, u, v), t, 2) for k in 1..2])(3, 5)',
      't*v',
      '[32400,64800]',
    ],
    ['let u = 5; [limit(D(u^2*k*t*p, u), t, 2) for k in 1..2]', 't', '[40,80]'],
    ['(u => k => limit(D(u^2*k*t*p, u), t, 2))(5)', 't*u', '600', '(2)'],
    [
      '(u => map(k => limit(D(u^2*k*t*p, u), t, 2), [1, 2]))(5)',
      't',
      '[40,80]',
    ],
    // An index, a local literal or another parameter around the derivative.
    [
      L('limit(sum(D(n*u^2*k*t*p, u), (n, 1, 2)), t, 2)'),
      't*n*u',
      '[900n,1800n]',
    ],
    [L('limit((j => D(j*u^2*k*t*p, u))(3), t, 2)'), 't*j', '[120j,240j]'],
    [L('D((j => D(j*u^2*k*t*p, u))(3), t)'), 't*j', '[60j * t,120j * t]'],
    [L('limit(sum(D(u^2*k*t*p, u), (u, 1, 2)), t, 2)'), 't*u', '[60,120]'],
    [
      '(u => (m => [limit(D(m*u^2*k*t*p, u), t, 2) for k in 1..2])(u))(5)',
      't*m*u',
      '[1500m,3000m]',
    ],
    // The literal gets a function that reads names of the caller.
    [
      '((f, u) => [limit(D(f(u)*k*t*p, u), t, 2) for k in 1..2])(z => z^2*u, 5)',
      't*u',
      '[300u,600u]',
    ],
    [
      '((f, u) => [limit(D(f(u)*k*t*p, u), t, 2) for k in 1..2])(z => z^2*t*u, 5)',
      't',
      '[40t * u,80t * u]',
    ],
    // The variable of the derivative is not the parameter.
    [L('D(D(v^2*u*k*t*p, v), t)'), 't*v', '[30t * v^2,60t * v^2]'],
  ])('%s with %s', (body, argument, expected, call = '') => {
    expect(run(`function g(p) { ${body} }\ng(${argument})${call}`)).toBe(
      expected
    );
  });

  test.each([
    // The value of the parameter has a name that a binder in the formula has.
    ['sum(D(n*u^2*k*t*p, u), (n, 1, 2))', 't', '7*n', '[168n,336n]'],
    ['(j => D(j*u^2*k*t*p, u))(3)', 't', '7*j', '[168j,336j]'],
    ['(j => D(j*u^2*k*t*p, u))(3)', 't*u', 'j', '[36j^2,72j^2]'],
    ['D(u^2*k*t*p, u)', 't', '7*k', '[56k,112k]'],
    ['D(u^2*k*t*p, u)', 't*u', 'u', '[12u^2,24u^2]'],
    ['D(u^2*k*t*p, u)', 't', '[1, x]', '[[8,8x],[16,16x]]'],
  ])('a limit of %s with %s at %s', (body, argument, point, expected) => {
    const source = `function g(p, q) { (u => [limit(${body}, t, 2) for k in 1..2])(q) }`;
    expect(run(`${source}\ng(${argument}, ${point})`)).toBe(expected);
  });

  test('a function of the program with the name of the operator binds nothing', () => {
    const source = `function D(a, b) { 100*a + b }
      function g(p) { ${L('limit(D(u*k*t*p, u), t, 2)')} }`;
    expect(run(`${source}\ng(z)`)).toBe('[1000z + 5,2000z + 5]');
  });

  test('the antiderivative of a derivative at a point reads the variable of the program', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, 'integrate((u => D(u^2*t^2, u))(5), t)');
    expect(value!.toString()).toBe('10/3 * t^3');
    ce.assign('t', 3);
    expect(value!.evaluate().toString()).toBe('90');
  });

  test('with evaluateAsync()', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      `function g(p) { ${L('D(D(u^2*k*t*p, u), t)')} }\ng(t)`
    );
    expect(value!.toString()).toBe('[20t,40t]');
  });
});

describe('CE-4244: a call of a function with a bind parameter in a value that leaves a call', () => {
  const HOLD = [
    'hold dd(e, bind v) = D(e, v)',
    'hold same(e, bind v) = e',
    'hold twice(e, bind v) = D(e, v) + D(e*v, v)',
    'hold total(e, bind i, n) = sum(e, (i, 1, n))',
    'hold lim(e, bind v, a) = limit(e, v, a)',
    'hold integ(e, bind v) = integrate(e, v)',
    'hold both(e, bind u, bind v) = D(e, u) + D(e, v)',
    'times(hold e, bind v, n) = n*D(e, v)',
  ].join('\n');

  test('the witness', () => {
    const program = (body: string) =>
      `hold dd(e, bind v) = D(e, v)\nfunction g(p) { ${body} }\ng(k*t)`;
    expect(run(program('[dd(k*p, k) + p for k in 1..2]'))).toBe(
      '[k * t + 2t,k * t + 4t]'
    );
    expect(run(program('[dd(k*k*p, k) + p for k in 1..2]'))).toBe(
      '[k * t + 3t,k * t + 12t]'
    );
    expect(run(program('sum(dd(k*p, k) + p, (k, 1, 2))'))).toBe('2k * t + 6t');
  });

  // The value of a list that the call returns, and the one of a list that the
  // body computes during the call.
  test.each([
    ['dd(k*p, k)', 'k*t', '[2t,4t]'],
    ['dd(k*p, k)', '[k, t]', '[[2,t],[4,t]]'],
    ['dd(k*u*p, u) + p', 'u*t', '[3t * u,5t * u]'],
    ['dd(k*u*p, u) + p', 'k*u', '[3k * u,5k * u]'],
    ['do { let j = 3; dd(k*j*p, k) + p }', 'k*j', '[j * k + 6j,j * k + 12j]'],
    // The parameter outside a calculus operator is a name of the caller.
    ['same(k*p, k)', 'k*t', '[k * t,2k * t]'],
    ['same(k, k) + p', 'k*t', '[k * t + 1,k * t + 2]'],
    ['twice(k*p, k)', 'k*t', '[5t,16t]'],
    ['total(k*p, k, 3)', 'k*t', '[14t,14t]'],
    ['lim(k*p, k, 5)', 'k*t', '[25t,25t]'],
    ['integ(k*p, k)', 'k*t', '[1/3 * t,8/3 * t]'],
    ['both(k*j*p, k, j) + p', 'k*t', '[2j * t + 2k * t,4j * t + 3k * t]'],
    // An operand that the function does not hold is evaluated in the caller.
    ['times(k*p, k, k)', 'k*t', '[2t,8t]'],
    ['times(k*p, k, p)', 'k*t', '[2k * t^2,4k * t^2]'],
    ['times(k*j, k, k) + p', 'k*t', '[k * t + j,k * t + 2j]'],
    // Without a binding around the call, `i` is the imaginary unit.
    ['total(i*p, i, k) + total(j, j, k)', 'j', '[j + 1,3j + 3]'],
    ['total(i*p, i, 3) + dd(k*p, k)', 'k*t', '[6k * t + 2t,6k * t + 4t]'],
    // A call in the argument of another one.
    ['same(dd(k*k*p, k), k)', 'k*t', '[3t,12t]'],
    ['dd(D(k*k*p, k), k)', 'k*t', '[6t,12t]'],
  ])('%s with %s', (element, argument, expected) => {
    const list = `[${element} for k in 1..2]`;
    const call = `g(${argument})`;
    expect(run(`${HOLD}\nfunction g(p) { ${list} }\n${call}`)).toBe(expected);
    expect(run(`${HOLD}\nfunction g(p) { let r = ${list}; r }\n${call}`)).toBe(
      expected
    );
  });

  test.each([
    [
      'g(p) { map(k => dd(k*p, k) + p, [1, 2]) }',
      'g(k*t)',
      '[k * t + 2t,k * t + 4t]',
    ],
    ['g(p) { k => dd(k*p, k) + p }', 'g(k*t)(3)', 'k * t + 6t'],
    ['g(p) { take([dd(k*p, k) for k in 1..oo], 2) }', 'g(k*t)', '[2t,4t]'],
    [
      'g(p) { q => [dd(k*p*q, k) for k in 1..2] }',
      'g(k*t)(k*s)',
      '[3s * t,12s * t]',
    ],
    ['g(f) { [dd(k*f(k), k) for k in 1..2] }', 'g(z => k*z)', '[3,12]'],
    // The variable of the call is a parameter of the function around it.
    ['g(k, p) { [dd(j*k^2*p, k) for j in 1..2] }', 'g(5, k*z)', '[75z,150z]'],
    ['g(p) { same(dd(k*k*p, k), k) }', 'g(k*t)', '3t * k^2'],
  ])('%s, %s', (definition, call, expected) => {
    expect(run(`${HOLD}\nfunction ${definition}\n${call}`)).toBe(expected);
  });

  test('the variable of another call does not change a call', () => {
    const source = `${HOLD}
      function g(p) { [dd(expand((k + p)^2), k) + total(j, j, 2) for k in 1..2] }`;
    expect(run(`${source}\ng(j)`)).toBe('[2j + 5,2j + 7]');
  });

  test('the operands that the function does not hold are evaluated in order', () => {
    const body = 'k => h(k*p, k, tick(), tick() + k)';
    const source = `let n = 0
      function tick() scope { n = n + 1; n }
      h(hold e, bind v, a, b) = D(e, v) + 10*a + b
      function g(p) { ${body} }`;
    // `2*3*t + 10*1 + (2 + 3)`
    expect(run(`${source}\ng(k*t)(3)`)).toBe('6t + 15');
  });

  test('an operand that the function does not hold assigns the variable', () => {
    const source = `h(hold e, bind v, a) = D(e, v) + a
      function g(p) { k => h(k*p, k, do { k = 5; 0 }) }`;
    expect(run(`${source}\ng(k*t)(3)`)).toBe('10t');
  });

  test('a limit does not give its variable a value in the argument', () => {
    const source = `${HOLD}
      function g(p) { [limit(dd(x*p, x)/x, x, 2) for k in 1..2] }`;
    const limit = 'lim_(x -> 2) {dd(x * x^2, x) / x}';
    expect(run(`${source}\ng(x^2)`)).toBe(`[${limit},${limit}]`);
  });

  test('an operand that a library operator keeps as written', () => {
    const source = `hold same(e, bind v) = e
      function g(p) { [same(expand(p*(z+1)), k) for k in 1..2] }`;
    expect(run(`${source}\ng(k + 1)`)).toBe(
      '[k * z + k + z + 1,k * z + k + z + 1]'
    );
  });

  test('an operand kept as written that the function does not hold', () => {
    const source = `times(hold e, bind v, n) = n*D(e, v)
      function g(p) { [times(k*p, k, simplify(p + p)) for k in 1..2] }`;
    expect(run(`${source}\ng(k)`)).toBe('[4k,8k]');
    const latex = `h(hold e, bind v, a) = D(e, v)
      function g(p) { [h(k*p, k, Latex(p)) + p for k in 1..2] }`;
    expect(run(`${latex}\ng(k*t)`)).toBe('[k * t + 2t,k * t + 4t]');
  });

  test('an argument with a function that has no definition', () => {
    const source = `${HOLD}\nfunction g(p) { [dd(k*p, k) for k in 1..2] }`;
    expect(run(`${source}\ng(k*f(t))`)).toBe('[2f(t),4f(t)]');
  });

  test('a held argument with an effect is evaluated at each read', () => {
    const source = `let n = 0
      function tick() scope { n = n + 1; n }
      hold same(e, bind v) = e
      hold g(p) = [same(p + p, k) for k in 1..2]`;
    expect(run(`${source}\ng(k*tick())`)).toBe('[3k,7k]');
  });

  test('a held argument is shown as written by Latex', () => {
    const source = `hold same(e, bind v) = e
      hold g(p) = [same(Latex(p), k) for k in 1..2]`;
    expect(run(`${source}\ng(k + k)`)).toBe('["k+k","k+k"]');
  });

  test('a call that waits for a condition', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `${HOLD}
      function g(p) { if c > 0 { [dd(k*k*p, k) for k in 1..2] } else { p } }
      g(k*t)`
    );
    ce.assign('c', 1);
    expect(value!.evaluate().toString()).toBe('[3t,12t]');
    // The expression written as MathJSON has the same value.
    expect(ce.expr(value!.json).evaluate().toString()).toBe('[3t,12t]');
  });

  test('with evaluateAsync()', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      `${HOLD}\nfunction g(p) { [dd(k*p, k) + p for k in 1..2] }\ng(k*t)`
    );
    expect(value!.toString()).toBe('[k * t + 2t,k * t + 4t]');
  });
});
