import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

/**
 * A definite integral whose integrand calls a function of the program is the
 * integral of the body of that function, with the arguments in place of the
 * parameters (`docs/SCOPING-MODEL.md`, "The arguments of a call"). So the
 * answer does not depend on where the formula is written, or on the name of
 * the parameter: a point where the function is infinite gives the same
 * infinity, or the same `NaN`.
 */

const run = (source: string) => executeEpsil(new ComputeEngine(), source).value;

/** The functions, the integral that calls them, the same integral with the
 * body written in place, and the value. */
const POLES: [string, string, string, string][] = [
  [
    'g(t) = 1/t^2',
    'Integrate(g(x), Limits(x, -1, 1))',
    'Integrate(1/x^2, Limits(x, -1, 1))',
    '+oo',
  ],
  [
    'const c = [1, 9]\ng(t, L) = 1/(t - L[1])^2',
    'Integrate(g(x, c), Limits(x, 0, 5))',
    'Integrate(1/(x - c[1])^2, Limits(x, 0, 5))',
    '+oo',
  ],
  [
    'g(t) = 1/t',
    'Integrate(g(x), Limits(x, -1, 1))',
    'Integrate(1/x, Limits(x, -1, 1))',
    'NaN',
  ],
  [
    'g(t) = Tan(t)',
    'Integrate(g(x), Limits(x, 0, 2))',
    'Integrate(Tan(x), Limits(x, 0, 2))',
    'NaN',
  ],
  // The call is the divisor.
  [
    'g(t) = t^2',
    'Integrate(1/g(x), Limits(x, -1, 1))',
    'Integrate(1/x^2, Limits(x, -1, 1))',
    '+oo',
  ],
  // The call is a factor.
  [
    'g(t) = 1/t^2',
    'Integrate(3*g(x), Limits(x, -1, 1))',
    'Integrate(3/x^2, Limits(x, -1, 1))',
    '+oo',
  ],
  // The parameter has the name of the variable.
  [
    'g(x) = 1/x^2',
    'Integrate(g(x), Limits(x, -1, 1))',
    'Integrate(1/x^2, Limits(x, -1, 1))',
    '+oo',
  ],
  // A function that calls a function.
  [
    'g(t) = 1/t^2\nh(u) = g(u - 1)',
    'Integrate(h(x), Limits(x, 0, 2))',
    'Integrate(1/(x - 1)^2, Limits(x, 0, 2))',
    '+oo',
  ],
  // The pole is at a bound.
  [
    'g(t) = 1/t^2',
    'Integrate(g(x), Limits(x, 0, 1))',
    'Integrate(1/x^2, Limits(x, 0, 1))',
    '+oo',
  ],
  // Reversed bounds.
  [
    'g(t) = 1/t^2',
    'Integrate(g(x), Limits(x, 1, -1))',
    'Integrate(1/x^2, Limits(x, 1, -1))',
    '-oo',
  ],
  // Several limits.
  [
    'g(t) = 1/(t - 1)^2',
    'Integrate(g(x), Limits(x, 0, 2), Limits(y, 0, 1))',
    'Integrate(1/(x - 1)^2, Limits(x, 0, 2), Limits(y, 0, 1))',
    '+oo',
  ],
];

describe('CE-4827: A POLE IN THE BODY OF A CALLED FUNCTION', () => {
  test.each(POLES)('%s; %s', (functions, called, written, expected) => {
    expect(run(`${functions}\n${written}`).toString()).toBe(expected);
    expect(run(`${functions}\n${called}`).toString()).toBe(expected);
    expect(run(`${functions}\nN(${called})`).toString()).toBe(expected);
  });

  test.each([
    ['1/t^2', '+oo'],
    ['1/t', 'NaN'],
  ])('NIntegrate of a call of g(t) = %s', (body, expected) => {
    const g = `g(t) = ${body}\n`;
    expect(run(`${g}NIntegrate(x => g(x), -1, 1)`).toString()).toBe(expected);
    expect(run(`${g}NIntegrate(g, -1, 1)`).toString()).toBe(expected);
  });

  test('compiled to JavaScript', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'g(t) = 1/t^2');
    const integral = ce.function('Integrate', [
      ['g', 'x'],
      ['Limits', 'x', -1, 1],
    ]);
    expect(compile(integral)?.run?.({})).toBe(Infinity);
  });
});

describe('CE-4827: controls', () => {
  // The poles are outside the interval, or there is none.
  test.each([
    ['g(t) = 1/t^2', 'Integrate(g(x), Limits(x, 1, 2))', '1/2'],
    ['g(t) = t^2', 'Integrate(g(x), Limits(x, 0, 3))', '9'],
    [
      'const c = [7, 9]\ng(t, L) = 1/(t - L[1])^2',
      'Integrate(g(x, c), Limits(x, 0, 5))',
      '5/14',
    ],
    // The body reads a name of the program that a parameter of the caller
    // hides: the pole is at 1, not at 7, and at 7, not at 1.
    [
      'let a = 1\ng(t) = 1/(t - a)^2\nf(a) = Integrate(g(x), Limits(x, 0, 5))',
      'f(7)',
      '+oo',
    ],
    [
      'let a = 7\ng(t) = 1/(t - a)^2\nf(a) = Integrate(g(x), Limits(x, 0, 5))',
      'f(1)',
      '5/14',
    ],
    // The same, when the parameter of the function has the name of the variable,
    // when the name is a constant, and when the integrand reads both names.
    [
      'let a = 7\ng(x) = 1/(x - a)^2\nf(a) = Integrate(g(x), Limits(x, 0, 5))',
      'f(1)',
      '5/14',
    ],
    [
      'const a = 7\ng(t) = 1/(t - a)^2\nf(a) = Integrate(g(x), Limits(x, 0, 5))',
      'f(1)',
      '5/14',
    ],
    [
      'let a = 1\ng(t) = 1/(t - a)^2\nf(a) = Integrate(a*g(x), Limits(x, 0, 5))',
      'f(-7)',
      '-oo',
    ],
  ])('%s; %s', (functions, integral, expected) => {
    expect(run(`${functions}\n${integral}`).toString()).toBe(expected);
    const [numeric, exact] = [`N(${integral})`, expected].map(
      (source) => run(`${functions}\n${source}`).N().re
    );
    if (Number.isFinite(exact)) expect(numeric).toBeCloseTo(exact, 8);
    else expect(numeric).toBe(exact);
  });

  test('NIntegrate: a name of the body is not the parameter of the callback', () => {
    const g = 'let x = 2\ng(t) = t + 1/x^2\n';
    expect(run(`${g}NIntegrate(x => g(x), -1, 1)`).re).toBeCloseTo(0.5, 10);
    expect(run(`${g}NIntegrate(u => g(u), -1, 1)`).re).toBeCloseTo(0.5, 10);
    // The pole at 1 is found with the two names.
    const pole = 'let x = 2\ng(t) = x + 1/(t - 1)^2\n';
    for (const v of ['x', 'u'])
      expect(run(`${pole}NIntegrate(${v} => g(${v}), 0, 10^12)`).re).toBe(
        Infinity
      );
  });

  // The `a` of the body has no value, so the position of the pole is not known.
  test.each(['', 'let a: real\n'])(
    'a name with no value is not the parameter of the caller: %j',
    (declaration) => {
      const value = run(
        `${declaration}g(t) = 1/(t - a)^2\nf(a) = Integrate(g(x), Limits(x, 0, 5))\nf(1)`
      );
      expect(value.toString()).not.toBe('+oo');
    }
  );

  test('a variable of the program with the name that the check makes', () => {
    const value = run(
      'let ProgramVariable_a = 1\nlet ProgramVariable_a_1 = 1\nlet a = 7\ng(t) = 1/(t - a)^2\nf(a) = Integrate(g(x), Limits(x, 0, 5))\nf(3)'
    );
    expect(value.toString()).toBe('5/14');
  });

  test('a possible pole at the value of a variable stays unevaluated', () => {
    const value = run(
      'let a = 1\ng(t, k) = 1/(t - k)^2\nIntegrate(g(x, a), Limits(x, 0, 5))'
    );
    const written = run('let a = 1\nIntegrate(1/(x - a)^2, Limits(x, 0, 5))');
    expect(written.operator).toBe('Integrate');
    expect(value.operator).toBe('Integrate');
    // The integral is given back as it was written.
    expect(value.has('g')).toBe(true);
  });

  test('a recursive function stays unevaluated', () => {
    const value = run(
      'r(t) = If(t > 5, 1/t, r(t + 1))\nIntegrate(r(x), Limits(x, -1, 1))'
    );
    expect(value.operator).toBe('Integrate');
  });

  test('a host function in a branch that is not selected is not called', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('Host', {
      signature: '(number) -> number',
      evaluate: ([x]) => {
        calls += 1;
        return x;
      },
    });
    const value = executeEpsil(
      ce,
      'g(t) = If(t > 100, Host(3), t^2)\nIntegrate(g(x), Limits(x, 0, 3))'
    ).value;
    expect(calls).toBe(0);
    expect(value.isValid).toBe(true);
  });
});
