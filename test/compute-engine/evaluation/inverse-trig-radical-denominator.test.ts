import { ComputeEngine } from '../../../src/compute-engine';

//
// The table of special angles matches an argument that squares to the same
// exact number as a table value. A radical in a denominator
// (`csc(3π/8) = 2/√(2 + √2)`) is the same number as the table's
// `√(4 − 2√2)`, and every inverse circular head folds it.
//

const ce = new ComputeEngine();

const S2: any = ['Sqrt', 2];
const plus: any = ['Sqrt', ['Add', 2, S2]];
const minus: any = ['Sqrt', ['Subtract', 2, S2]];

// [head, argument, expected, expected numeric value]
const cases: [string, any, string, number][] = [
  ['Arccsc', ['Divide', 2, plus], '3/8 * pi', (3 * Math.PI) / 8],
  ['Arccsc', ['Divide', 2, minus], '1/8 * pi', Math.PI / 8],
  ['Arcsec', ['Divide', 2, plus], '1/8 * pi', Math.PI / 8],
  ['Arcsec', ['Divide', 2, minus], '3/8 * pi', (3 * Math.PI) / 8],
  ['Arccsc', ['Negate', ['Divide', 2, plus]], '-3/8 * pi', (-3 * Math.PI) / 8],
  ['Arcsec', ['Negate', ['Divide', 2, minus]], '5/8 * pi', (5 * Math.PI) / 8],
  [
    'Arccsc',
    ['Multiply', 2, ['Divide', 1, plus]],
    '3/8 * pi',
    (3 * Math.PI) / 8,
  ],
  ['Arctan', ['Divide', 1, ['Subtract', S2, 1]], '3/8 * pi', (3 * Math.PI) / 8],
  ['Arccot', ['Divide', 1, ['Subtract', S2, 1]], '1/8 * pi', Math.PI / 8],
  // The spellings the table already held
  ['Arcsin', ['Divide', plus, 2], '3/8 * pi', (3 * Math.PI) / 8],
  ['Arccos', ['Divide', minus, 2], '3/8 * pi', (3 * Math.PI) / 8],
  [
    'Arccsc',
    ['Sqrt', ['Subtract', 4, ['Multiply', 2, S2]]],
    '3/8 * pi',
    (3 * Math.PI) / 8,
  ],
];

describe('Inverse circular functions at a radical denominator', () => {
  for (const [head, arg, expected, value] of cases) {
    const text = JSON.stringify([head, arg]);
    test(`${text} = ${expected} (evaluate)`, () => {
      expect(ce.box([head, arg]).evaluate().toString()).toBe(expected);
    });
    test(`${text} = ${value} (N)`, () => {
      expect(ce.box([head, arg]).N().re).toBeCloseTo(value, 9);
    });
  }

  test('an argument a hair off the special value stays exact', () => {
    const near: any = ['Add', ['Divide', 2, plus], ['Power', 10, -12]];
    expect(ce.box(['Arccsc', near]).evaluate().operator).toBe('Arccsc');
  });

  test('a float argument gives a float', () => {
    const x = ce.box(['Arccsc', 1.0823922002923938]).evaluate();
    expect(x.isExact).toBe(false);
  });
});
