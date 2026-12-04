import { ComputeEngine } from '../../../src/compute-engine';

//
// Facts that the declared types and the assumptions give: an integer leaves
// Floor and Ceil, a factor divides a product, and a real operand is its own
// real part.
//

const ce = new ComputeEngine();
for (const s of ['a', 'b', 'k']) ce.declare(s, 'integer');
ce.declare('r', 'real');
ce.declare('y', 'real');
ce.assume(ce.box(['Greater', 'p', 0]));

// [expression, expected]; each is checked under evaluate() and simplify()
const cases: [unknown[], string][] = [
  [['Floor', 'a'], 'a'],
  [['Ceil', 'a'], 'a'],
  [['Floor', ['Add', 'y', 1]], 'floor(y) + 1'],
  [['Ceil', ['Add', 'y', 2]], 'ceil(y) + 2'],
  [['Floor', ['Add', 'y', 'k']], 'k + floor(y)'],
  [['Floor', ['Add', 'y', 'k', 3]], 'k + floor(y) + 3'],
  [['Floor', ['Subtract', 'y', 1]], 'floor(y) - 1'],
  [['Divides', 'a', ['Multiply', 'a', 'b']], '"True"'],
  [['Divides', 'a', 'a'], '"True"'],
  [['Divides', 'a', ['Multiply', 'a', 'b', 'k']], '"True"'],
  [['Re', 'r'], 'r'],
  [['Im', 'r'], '0'],
  [['Re', 'p'], 'p'],
  [['Im', 'p'], '0'],
];

describe('Facts from declared integers, reals and assumptions', () => {
  for (const [json, expected] of cases) {
    const text = JSON.stringify(json);
    test(`${text} = ${expected} (evaluate)`, () => {
      expect(
        ce
          .box(json as never)
          .evaluate()
          .toString()
      ).toBe(expected);
    });
    test(`${text} = ${expected} (simplify)`, () => {
      expect(
        ce
          .box(json as never)
          .simplify()
          .toString()
      ).toBe(expected);
    });
  }

  test('the parse route', () => {
    expect(ce.parse('\\lfloor y + 1 \\rfloor').simplify().toString()).toBe(
      'floor(y) + 1'
    );
  });

  const unchanged: unknown[][] = [
    // No integer in the sum, or no integer proved
    ['Floor', ['Add', 'y', 'r']],
    ['Floor', ['Add', 'y', ['Rational', 1, 2]]],
    ['Floor', 'r'],
    // Round has ties to even: Round(1/2 + 1) is 2, Round(1/2) + 1 is 1
    ['Round', ['Add', 'y', 1]],
    // A divisor that is not a factor
    ['Divides', 'a', ['Multiply', 'b', 'k']],
    ['Divides', 'a', ['Add', 'a', 'b']],
    // A real part of an undeclared symbol
    ['Re', 'z'],
    ['Im', 'z'],
  ];
  for (const json of unchanged) {
    test(`${JSON.stringify(json)} is unchanged`, () => {
      const x = ce.box(json as never);
      expect(x.operator).toBe(
        json[0] === 'Re' ? 'Real' : json[0] === 'Im' ? 'Imaginary' : json[0]
      );
      expect(x.simplify().operator).toBe(x.operator);
    });
  }
});
