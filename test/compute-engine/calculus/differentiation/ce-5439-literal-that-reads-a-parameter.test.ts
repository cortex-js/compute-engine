import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

/**
 * The derivative of a call does not depend on the names in its argument: with
 * the body of `f` in place of the call, `D(f(x), x)` is `D(f(u), u)` with `x` for
 * `u`, also when a function literal in the body of `f` reads the parameter `x`.
 */

const run = (source: string) => executeEpsil(new ComputeEngine(), source).value;

/** The value of `expr`, a formula in `x`, at 1/2. */
const at = (functions: string, expr: string) =>
  run(
    `${functions}\nlet derivative = ${expr}\nlet x = 1/2\nevaluate(derivative)`
  ).N().re;

const MAPPED = 'function f(x) { sum(map(t => t*x^2, [1,2]))+x }';

/** The function, the argument, and the derivative. */
const CALLS: [string, string, string][] = [
  [MAPPED, 'x', '6x + 1'],
  [MAPPED, '2x', '24x + 2'],
  [MAPPED, 'x + 1', '6x + 7'],
  ['f(x) = sum(map(t => t*x^2, [1,2]))+x', 'x', '6x + 1'],
  // A literal in a literal.
  ['f(x) = sum(map(t => sum(map(s => s*t*x, [1,2])), [1,2]))+x', 'x', '10'],
  // The variable of the literal has the name of a symbol of the argument.
  ['function f(z) { sum(map(x => x*z^2, [1,2])) }', 'x', '6x'],
  // The literal has a parameter with the name of the one of the function.
  ['function f(x) { sum(map(x => x^2, [1,2]))+x }', 'x', '1'],
  // One literal reads the parameter, and another one has its name.
  [
    'function f(x) { sum(map(t => t*x^2, [1,2])) + sum(map(x => x^2, [1,2])) }',
    'x',
    '6x',
  ],
  // Controls that were right.
  ['function f(x) { sum(t*x^2, (t, 1, 2))+x }', 'x', '6x + 1'],
  ['function f(x: real) { sum(map(t => t*x^2, [1,2]))+x }', 'x', '6x + 1'],
];

describe('CE-5439: A FUNCTION LITERAL THAT READS A PARAMETER', () => {
  test.each(CALLS)('%s at %s', (f, arg, derivative) => {
    const expected = run(`let x = 1/2\n${derivative}`).N().re;
    expect(at(f, `D(f(${arg}), x)`)).toBeCloseTo(expected, 10);
    // The same call with another name.
    const other = arg.replace(/x/g, 'u');
    expect(
      run(`${f}\nlet d = D(f(${other}), u)\nlet u = 1/2\nevaluate(d)`).N().re
    ).toBeCloseTo(expected, 10);
  });

  test('the witness', () => {
    expect(run(`${MAPPED}\nD(f(x), x)`).toString()).toBe('6x + 1');
  });

  test('an integral', () => {
    const f = 'function f(x) { integrate(sin(t^3*x), (t, 0, 1))+x }\n';
    expect(run(`${f}D(f(x), x)`).toString()).toBe(
      run(`${f}D(f(u), u)`).toString().replace(/\bu\b/g, 'x')
    );
  });

  test.each(['nIntegrate(t => t*x^2, 0, 1)*x', 'nd(t => t*x^2, 1)*x'])(
    'no name that the program does not have: %s',
    (body) => {
      const value = run(`function f(x) { ${body} }\nD(f(x), x)`);
      expect(value.toString()).not.toContain('x_1');
    }
  );
});
