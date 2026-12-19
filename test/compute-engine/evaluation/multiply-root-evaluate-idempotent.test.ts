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

  test('the parse route gives the same form', () => {
    const once = ce.parse('\\sqrt[3]{2}\\cdot\\sqrt[3]{5}').evaluate();
    expect(JSON.stringify(once.json)).toBe('["Root",10,3]');
  });
});
