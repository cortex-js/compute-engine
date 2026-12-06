import { ComputeEngine } from '../../../src/compute-engine';

//
// x! = Γ(x + 1) is a rational multiple of √π at a half-integer x, as Γ is.
//

const ce = new ComputeEngine();

// [x, exact value, numeric value]
const cases: [unknown, string, number][] = [
  [['Rational', 1, 2], '1/2 * sqrt(pi)', 0.886226925452758],
  [['Rational', -1, 2], 'sqrt(pi)', 1.772453850905516],
  [['Rational', 3, 2], '3/4 * sqrt(pi)', 1.329340388179137],
  [['Rational', 5, 2], '15/8 * sqrt(pi)', 3.323350970447843],
  [['Rational', -3, 2], '-2sqrt(pi)', -3.544907701811032],
  [['Rational', -5, 2], '4/3 * sqrt(pi)', 2.363271801207355],
];

describe('Factorial at a half-integer', () => {
  for (const [x, exact, value] of cases) {
    const json = ['Factorial', x];
    test(`${JSON.stringify(json)} = ${exact} (evaluate)`, () => {
      expect(
        ce
          .box(json as never)
          .evaluate()
          .toString()
      ).toBe(exact);
    });
    test(`${JSON.stringify(json)} = ${value} (N)`, () => {
      expect(ce.box(json as never).N().re).toBeCloseTo(value, 12);
    });
    test(`${JSON.stringify(json)} agrees with Gamma(x + 1)`, () => {
      const gamma = ce.box(['Gamma', ['Add', x, 1]] as never).evaluate();
      expect(
        ce
          .box(json as never)
          .evaluate()
          .isSame(gamma)
      ).toBe(true);
    });
  }

  test('the parse route', () => {
    expect(ce.parse('(\\frac{1}{2})!').evaluate().toString()).toBe(
      '1/2 * sqrt(pi)'
    );
  });

  test('a float operand gives a float', () => {
    const r = ce.box(['Factorial', 0.5] as never).evaluate();
    expect(r.isExact).toBe(false);
    expect(r.re).toBeCloseTo(0.886226925452758, 12);
  });

  test('a non-half-integer rational stays exact', () => {
    expect(
      ce.box(['Factorial', ['Rational', 1, 3]] as never).evaluate().operator
    ).toBe('Factorial');
  });
});
