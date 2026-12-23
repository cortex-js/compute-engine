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

  // With a coefficient, a radicand that is not a literal (`1 + (2/3)√15`)
  // stays apart from the rational one.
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

  // `∛2·∛y` and `∛(2y)` have the same value: a sum and a quotient cancel them.
  for (const y of ['Pi', 'y']) {
    for (const n of [3, 4]) {
      const root = (x: MathJsonExpression): MathJsonExpression => [
        'Root',
        x,
        n,
      ];
      const split: MathJsonExpression = ['Multiply', root(2), root(y)];
      const merged = root(['Multiply', 2, y]);

      test(`the difference of the two forms is 0 (index ${n}, ${y})`, () => {
        expect(ce.box(['Subtract', split, merged]).evaluate().json).toBe(0);
        expect(
          ce
            .box(['Subtract', ['Multiply', 3, split], ['Multiply', 3, merged]])
            .evaluate().json
        ).toBe(0);
      });

      test(`the quotient of the two forms is 1 (index ${n}, ${y})`, () => {
        expect(ce.box(['Divide', split, merged]).evaluate().json).toBe(1);
      });

      test(`a common root cancels (index ${n}, ${y})`, () => {
        expect(ce.box(['Divide', merged, root(2)]).evaluate().json).toEqual(
          root(y)
        );
      });
    }
  }

  // The root of a product of numbers can be a number, or can leave one: it is
  // multiplied with the other numbers.
  for (const [latex, expected] of [
    ['3\\sqrt[3]{2}\\sqrt[3]{\\frac12}', 3],
    ['3\\sqrt[3]{12}\\sqrt[3]{18}', 18],
    ['y\\sqrt[3]{2}\\sqrt[3]{\\frac12}', 'y'],
  ] as [string, MathJsonExpression][])
    test(`${latex} is ${JSON.stringify(expected)} on the first pass`, () => {
      expect(ce.parse(latex).evaluate().json).toEqual(expected);
    });

  // A product that is only one root is written as that root, which the rules
  // of the powers and of the logarithms read.
  for (const [latex, expected] of [
    ['\\sqrt[3]{2}\\sqrt[3]{\\pi}', '\\sqrt[3]{2\\pi}'],
    ['(\\sqrt[3]{2}\\sqrt[3]{\\pi})^{3/2}', '\\sqrt{2\\pi}'],
    ['\\ln(\\sqrt[3]{2}\\sqrt[3]{\\pi})', '\\frac13\\ln(2\\pi)'],
    ['(\\sqrt[3]{2}\\sqrt[3]{\\pi})^{-3}', '\\frac{1}{2\\pi}'],
  ])
    test(`${latex} is ${expected}`, () => {
      const once = ce.parse(latex).evaluate();
      expect(once.isSame(ce.parse(expected).evaluate())).toBe(true);
      expect(once.evaluate().isSame(once)).toBe(true);
    });

  test('the inverse of a root of a product terminates', () => {
    const e = ce.parse('\\frac{1}{\\sqrt[3]{2\\pi}}').evaluate();
    expect(e.evaluate().isSame(e)).toBe(true);
    expect(e.N().re).toBeCloseTo((2 * Math.PI) ** (-1 / 3), 12);
  });

  test('roots with a complex factor are not merged', () => {
    // At r = -1 the two terms are different roots
    const e = ce.parse('\\sqrt[3]{ir}-\\sqrt[3]{i}\\sqrt[3]{r}').evaluate();
    expect(e.json).not.toBe(0);
  });

  test('a root with an exact factor cancels with its multiple', () => {
    const e = ce.parse('\\sqrt[3]{16y}-2\\sqrt[3]{2y}');
    expect(e.evaluate().json).toBe(0);
  });

  test('a root with no like term in a sum is kept as written', () => {
    const e = ce.parse('\\sqrt[3]{2y}+1').evaluate();
    expect(e.json).toEqual(['Add', ['Root', ['Multiply', 2, 'y'], 3], 1]);
  });

  test('the parse route gives the same form', () => {
    const once = ce.parse('\\sqrt[3]{2}\\cdot\\sqrt[3]{5}').evaluate();
    expect(JSON.stringify(once.json)).toBe('["Root",10,3]');
  });
});
