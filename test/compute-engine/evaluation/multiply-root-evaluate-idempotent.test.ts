import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

const ce = new ComputeEngine();

const cube = (x: MathJsonExpression): MathJsonExpression => ['Root', x, 3];

// A product of cube roots of positive rationals is one root of the product,
// folded on the first pass.
const cases: [string, MathJsonExpression, string][] = [
  ['∛2·∛5', ['Multiply', cube(2), cube(5)], '["Root",10,3]'],
  ['∛2·∛3·∛5', ['Multiply', cube(2), cube(3), cube(5)], '["Root",30,3]'],
  [
    '∛(1/2)·∛(5/3)',
    ['Multiply', cube(['Rational', 1, 2]), cube(['Rational', 5, 3])],
    '["Root",["Rational",5,6],3]',
  ],
  [
    '3·∛2·∛5',
    ['Multiply', 3, cube(2), cube(5)],
    '["Multiply",3,["Root",10,3]]',
  ],
  [
    '∛(-5/3)·∛(1/2) stays split',
    ['Multiply', cube(['Rational', -5, 3]), cube(['Rational', 1, 2])],
    '["Multiply",["Root",["Rational",-5,3],3],["Root",["Rational",1,2],3]]',
  ],
];

describe('a product of roots has the same form after every evaluation pass', () => {
  for (const [name, input, expected] of cases) {
    test(`${name} = ${expected} (evaluate, once and again)`, () => {
      const once = ce.box(input).evaluate();
      expect(JSON.stringify(once.json)).toBe(expected);
      expect(JSON.stringify(once.evaluate().json)).toBe(expected);
    });

    test(`${name} = ${expected} (simplify)`, () => {
      expect(JSON.stringify(ce.box(input).simplify().json)).toBe(expected);
    });

    test(`${name}: N() agrees with the exact value`, () => {
      const exact = ce.box(input).evaluate().N().re;
      expect(ce.box(input).N().re).toBeCloseTo(exact, 12);
    });
  }

  // A radicand that is not a literal (`1 + (2/3)√15`) is not folded with the
  // rational one, with or without a coefficient.
  const radicand: MathJsonExpression = [
    'Add',
    1,
    ['Multiply', ['Rational', 2, 3], ['Sqrt', 15]],
  ];
  const roots: MathJsonExpression[] = [
    cube(['Rational', 1, 2]),
    cube(radicand),
  ];
  const coefficients: [string, MathJsonExpression][] = [
    ['3', 3],
    ['√2', ['Sqrt', 2]],
    ['√15/10', ['Divide', ['Sqrt', 15], 10]],
  ];

  for (const [name, coefficient] of coefficients) {
    test(`${name}·∛(1/2)·∛(1+⅔√15) is the same after one pass and two`, () => {
      const once = ce.box(['Multiply', coefficient, ...roots]).evaluate();
      expect(once.evaluate().isSame(once)).toBe(true);
    });

    test(`${name}·∛(1/2)·∛(1+⅔√15) is ${name} times the product of the roots`, () => {
      const bare = ce.box(['Multiply', ...roots]).evaluate();
      const withCoefficient = ce
        .box(['Multiply', coefficient, ...roots])
        .evaluate();
      expect(
        withCoefficient.isSame(
          ce.box(['Multiply', coefficient, bare]).evaluate()
        )
      ).toBe(true);
    });
  }

  test('the parse route gives the same form', () => {
    const once = ce.parse('\\sqrt[3]{2}\\cdot\\sqrt[3]{5}').evaluate();
    expect(JSON.stringify(once.json)).toBe('["Root",10,3]');
  });
});
