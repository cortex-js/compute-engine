import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil/execute-epsil.js';

// CE-3772: the coefficients of a `Series` result are folded. The coefficient
// arithmetic of the Laurent and the Taylor engines builds products and sums
// such as `π·π·π·(−1/π²)`; the assembly of the result evaluates each retained
// coefficient, and writes a term with a negative power as a quotient.

const ce = new ComputeEngine();
const run = (source: string) => executeEpsil(ce, source).value.toString();

describe('CE-3772: the coefficients of a series are folded', () => {
  test('the witness: a pole of π·cot(πz)/z²', () => {
    const result = executeEpsil(
      ce,
      'series(π * cot(π * z) / z^2, z, 0, 2)'
    ).value;
    expect(result.toString()).toMatchInlineSnapshot(
      `"z^(-3) - (pi^2) / (3z) - 1/45 * z * pi^4 + BigO(z^3)"`
    );
    // The same expression as the expected form of the issue.
    const expected = ce.parse(
      'z^{-3} - \\frac{\\pi^2}{3z} - \\frac{\\pi^4 z}{45} + \\operatorname{BigO}(z^3)'
    );
    expect(result.isSame(expected)).toBe(true);
  });

  test('a Taylor series with a constant factor', () => {
    expect(run('series(sin(π * x), x, 0, 5)')).toMatchInlineSnapshot(
      `"pi * x - 1/6 * x^3 * pi^3 + 1/120 * x^5 * pi^5 + BigO(x^7)"`
    );
  });

  test('a pole with a symbolic coefficient: the coefficient of x folds to 0', () => {
    expect(
      run('series(1 / (x * (exp(a * x) - 1)), x, 0, 2)')
    ).toMatchInlineSnapshot(
      `"1 / (a * x^2) - 1 / (2x) + 1/12 * a - 1/720 * a^3 * x^2 + BigO(x^4)"`
    );
  });

  test('a symbolic 0 past the cut moves the remainder to the next order', () => {
    expect(
      run('series(1 / (x * (exp(a * x) - 1)), x, 0, 0)')
    ).toMatchInlineSnapshot(
      `"1 / (a * x^2) - 1 / (2x) + 1/12 * a + BigO(x^2)"`
    );
  });

  test('a pole whose coefficients are sums', () => {
    expect(run('series(exp(x) / sin(π * x), x, 0, 2)')).toMatchInlineSnapshot(
      `"1 / (pi * x) + 1 / pi + x * (1/6 * pi + 1 / (2pi)) + (1/6 * pi + 1 / (6pi)) * x^2 + BigO(x^3)"`
    );
  });

  test('a sum of constants that cancel', () => {
    expect(run('series(exp(x) * sin(x + 1), x, 0, 2)')).toMatchInlineSnapshot(
      `"sin(1) + x * (sin(1) + cos(1)) + cos(1) * x^2 + BigO(x^3)"`
    );
  });
});
