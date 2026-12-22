import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

// Under `N()`, the square root of a 2×2 matrix is computed from the exact
// value of the matrix. The matrix is evaluated once, so that a host function
// in it runs once.

const HALF: MathJsonExpression = ['Rational', 1, 2];

/** `[[cell, 1/3], [1/3, 1]]`: singular when the cell is 1/9. */
const matrix = (cell: MathJsonExpression): MathJsonExpression => [
  'List',
  ['List', cell, ['Rational', 1, 3]],
  ['List', ['Rational', 1, 3], 1],
];

/** An engine with a function `tick` that returns `1/(9·calls²)`. */
function tickingEngine(signature = '() -> number') {
  const ce = new ComputeEngine();
  const counter = { calls: 0 };
  ce.declare('tick', {
    signature,
    pure: false,
    evaluate: () => {
      counter.calls += 1;
      return ce.number([1, 9 * counter.calls * counter.calls]);
    },
  });
  return { ce, counter };
}

describe('CE-4002: a root of a matrix that holds an impure call', () => {
  test('the witness: `N()` calls the function once and rounds the exact root', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('tick', {
      signature: '() -> integer',
      pure: false,
      evaluate: () => {
        calls += 1;
        return ce.number([1, 9 * calls * calls]);
      },
    });
    const e = ce.box([
      'MatrixPower',
      [
        'List',
        ['List', ['tick'], ['Rational', 1, 3]],
        ['List', ['Rational', 1, 3], 1],
      ],
      ['Rational', 1, 2],
    ]);
    calls = 0;
    const exact = e.evaluate();
    expect(calls).toBe(1);
    expect(exact.toString()).toBe(
      '[[sqrt(10)/30,sqrt(10)/10],[sqrt(10)/10,3/10sqrt(10)]]'
    );
    calls = 0;
    const numeric = e.N();
    expect(calls).toBe(1);
    expect(numeric.toString()).toBe(
      '[[0.105409255338945977733,0.3162277660168379332],[0.3162277660168379332,0.9486832980505137996]]'
    );
    expect(numeric.json).toEqual(exact.N().json);
  });

  test.each([
    ['1/2', HALF],
    ['3/2', ['Rational', 3, 2]],
    ['-1/2', ['Rational', -1, 2]],
    ['a symbol that holds 1/2', 'h'],
  ] as [string, MathJsonExpression][])(
    'the exponent %s, by `N()` and by `evaluateAsync()`',
    async (_name, exponent) => {
      const { ce, counter } = tickingEngine();
      ce.declare('h', { type: 'real', value: ce.box(HALF) });
      const pure = ce.box([
        'MatrixPower',
        matrix(['Rational', 1, 9]),
        exponent,
      ]);
      const e = ce.box(['MatrixPower', matrix(['tick']), exponent]);
      expect(e.N().json).toEqual(pure.N().json);
      expect(counter.calls).toBe(1);
      counter.calls = 0;
      const value = await e.evaluateAsync({ numericApproximation: true });
      expect(value.json).toEqual(pure.N().json);
      expect(counter.calls).toBe(1);
    }
  );

  test('a symbol whose value holds the call', () => {
    const { ce, counter } = tickingEngine();
    ce.declare('M', {
      type: 'matrix',
      value: ce.box(matrix(['tick'])),
    });
    counter.calls = 0;
    expect(ce.box(['MatrixPower', 'M', HALF]).N().operator).toBe('List');
    expect(counter.calls).toBe(1);
  });

  test('an exponent that has no root evaluates the matrix under `N()` only', async () => {
    const ce = new ComputeEngine();
    const modes: (boolean | undefined)[] = [];
    ce.declare('numericOnly', {
      signature: '() -> number',
      pure: false,
      evaluate: (_ops, { numericApproximation }) => {
        modes.push(numericApproximation);
        return numericApproximation ? ce.number(0.25) : undefined;
      },
    });
    const e = ce.box([
      'MatrixPower',
      matrix(['numericOnly']),
      ['Rational', 1, 3],
    ]);
    expect(e.N().operator).toBe('MatrixPower');
    expect(modes).toEqual([true]);
    await e.evaluateAsync({ numericApproximation: true });
    expect(modes).toEqual([true, true]);
  });

  test('a matrix with no real root stays unevaluated, with rounded entries', () => {
    const { ce, counter } = tickingEngine();
    counter.calls = 1; // the next call returns 1/36: the determinant is < 0
    const value = ce.box(['MatrixPower', matrix(['tick']), HALF]).N();
    expect(counter.calls).toBe(2);
    const pure = ce.box(['MatrixPower', matrix(['Rational', 1, 36]), HALF]);
    expect(value.operator).toBe('MatrixPower');
    expect(value.json).toEqual(pure.N().json);
  });
});

test('CE-4002: `N()` of a continued fraction calls a host function once', () => {
  const ce = new ComputeEngine();
  let calls = 0;
  ce.declare('tick', {
    signature: '() -> number',
    pure: false,
    evaluate: () => {
      calls += 1;
      return ce.number([7, 3 * calls]);
    },
  });
  expect(ce.box(['ContinuedFraction', ['tick']]).N().json).toEqual([
    'List',
    2,
    3,
  ]);
  expect(calls).toBe(1);
});
