import { ComputeEngine } from '../../../../../src/compute-engine';
import { antiderivativeVerifies } from '../../../../../src/compute-engine/rubi/driver';

// CE-2424: the derivative check of the Rubi fallbacks compares a candidate
// antiderivative with the integrand for three assignments of the parameters:
// increasing values in the order the parameters occur, the same values in
// the reverse order, and the values with the sign of every second parameter
// changed. A candidate that is right only on one side of `a = b`, or only
// for a positive parameter, is rejected.

const ce = new ComputeEngine();

function verifies(candidate: string, integrand: string): boolean {
  return antiderivativeVerifies(
    ce,
    ce.parse(candidate),
    ce.parse(integrand),
    'x'
  );
}

describe('CE-2424: the derivative check samples the parameters in more than one order', () => {
  test('a correct antiderivative is accepted', () => {
    expect(verifies('\\frac{ax^2}{2}+bx', 'ax+b')).toBe(true);
    expect(verifies('\\frac{x^2}{2}', 'x')).toBe(true);
  });

  test('a wrong antiderivative is rejected', () => {
    expect(verifies('ax^2+bx', 'ax+b')).toBe(false);
  });

  test('an antiderivative that is right only for a < b is rejected', () => {
    // √((b − a)²)/(b − a) is 1 for a < b and −1 for a > b.
    expect(
      verifies(
        '\\frac{\\sqrt{(b-a)^2}}{b-a}\\left(\\frac{ax^2}{2}+bx\\right)',
        'ax+b'
      )
    ).toBe(false);
  });

  test('an antiderivative that is right only for a > 0 is rejected', () => {
    // √(a²)/a is 1 for a > 0 and −1 for a < 0.
    expect(verifies('\\frac{\\sqrt{a^2}}{a}\\frac{ax^2}{2}', 'ax')).toBe(false);
  });

  test('parameters outside the real domain of the integrand decide nothing', () => {
    // For a < 0 the integrand √a·x is not real: that assignment is left out.
    expect(verifies('\\frac{\\sqrt{a}x^2}{2}', '\\sqrt{a}x')).toBe(true);
    // √(b − a)·√a·x is real only for 0 < a < b, the first assignment.
    expect(
      verifies('\\frac{\\sqrt{b-a}\\sqrt{a}x^2}{2}', '\\sqrt{b-a}\\sqrt{a}x')
    ).toBe(true);
  });
});
