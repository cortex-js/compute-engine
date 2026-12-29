import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

/**
 * The value of `f(b, 2)`, with a `b` that has no value, is a formula in the `b`
 * of the caller, also when `f` has a parameter `b`. It is the value of
 * `f(c, 2)` with `b` for `c`, in the condition of an integral too.
 */

const run = (source: string) =>
  executeEpsil(new ComputeEngine(), source).value.toString();

const F = 'f(n, b) = Integrate(x^n, Limits(x, 1, b))';

describe('CE-5457: THE CONDITION OF AN INTEGRAL IN A CALL', () => {
  test('the witness', () => {
    expect(run(`${F}\nf(b, 2)`)).toBe(
      'If(b != -1, -1 / (b + 1) + 2^(b + 1) / (b + 1))'
    );
  });

  test.each<[string, string]>([
    [F, 'f(c, 2)'],
    [F, 'f(c + 1, 2)'],
    [F, 'f(2c, 3)'],
    // The value of the parameter is the one that the condition excludes.
    [F, 'f(c, -1)'],
    ['f(n, b) = Integrate(x^n, Limits(x, 0, 1))', 'f(c, -1)'],
    // The parameters in the other order.
    ['f(b, n) = Integrate(x^n, Limits(x, 1, b))', 'f(2, c)'],
    // The parameter is in a coefficient of the exponent.
    ['f(n, b) = Integrate(b*x^(3n + 1), Limits(x, 1, 2))', 'f(c, 2)'],
    // An exponent with two names, and a sum of two powers.
    ['f(n, b) = Integrate(x^(n + k), Limits(x, 1, b))', 'f(c, 2)'],
    ['f(n, b) = Integrate(x^n + 1/x^k, Limits(x, 1, b))', 'f(c, 2)'],
    // The condition of a value at an infinite bound.
    ['f(n, b) = Integrate(1/x^n, Limits(x, b, PositiveInfinity))', 'f(c, 2)'],
    // A control with a condition that the program has.
    ['f(n, b) = If(n != -1, b*n)', 'f(c, 2)'],
  ])('the name of the argument has no effect: %s with %s', (f, call) => {
    const withB = run(`${f}\n${call.replace(/c/g, 'b')}`);
    const withC = run(`${f}\n${call}`);
    expect(withB).toBe(withC.replace(/c/g, 'b'));
  });

  test('a call in a function with a parameter of the same name', () => {
    expect(run(`${F}\ng(b) = f(b, 2)\ng(k)`)).toBe(
      'If(k != -1, -1 / (k + 1) + 2^(k + 1) / (k + 1))'
    );
  });
});
