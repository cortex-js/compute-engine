import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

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
    ['D(limit(j => t*j*p, 2), t)', 't*j', 'D(lim_(j -> 2) {j * j * t * t}, t)'],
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
