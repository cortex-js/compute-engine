import { ComputeEngine } from '../../../src/compute-engine';

//
// At an integer multiple of π, with the integer declared or assumed, the
// circular functions and the exponential reduce under simplify().
//

const ce = new ComputeEngine();
ce.declare('m', 'integer');
const assumed = new ComputeEngine();
assumed.assume(assumed.box(['Element', 'm', 'Integers']));
const plain = new ComputeEngine();

const turn = (k: number): unknown[] => ['Multiply', k, 'Pi', 'm'];
const exp = (k: number): unknown[] => [
  'Power',
  'ExponentialE',
  ['Multiply', ['Complex', 0, k], 'Pi', 'm'],
];

// [expression, simplified]
const cases: [unknown[], string][] = [
  [['Sin', turn(1)], '0'],
  [['Tan', turn(1)], '0'],
  [['Tan', turn(3)], '0'],
  [['Cos', turn(1)], '(-1)^m'],
  [['Sec', turn(1)], '(-1)^m'],
  [['Cot', turn(1)], '~oo'],
  [['Csc', turn(1)], '~oo'],
  [exp(2), '1'],
  [exp(4), '1'],
  [exp(1), '(-1)^m'],
  [exp(3), '(-1)^m'],
];

describe('Integer multiples of π under simplify()', () => {
  for (const [name, engine] of [
    ['declared', ce],
    ['assumed', assumed],
  ] as const) {
    for (const [json, expected] of cases) {
      test(`${name}: ${JSON.stringify(json)} = ${expected}`, () => {
        expect(
          engine
            .box(json as never)
            .simplify()
            .toString()
        ).toBe(expected);
      });
    }
  }

  test('a real symbol is not reduced', () => {
    for (const [json] of cases) {
      const r = plain.box(json as never).simplify();
      expect(r.toString()).not.toBe('0');
      expect(r.toString()).not.toBe('1');
    }
  });

  test('a half-integer coefficient is not reduced', () => {
    expect(
      ce
        .box(['Tan', ['Multiply', ['Rational', 1, 2], 'Pi', 'm']] as never)
        .simplify().operator
    ).toBe('Tan');
  });
});
