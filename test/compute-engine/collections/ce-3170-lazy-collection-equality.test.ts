/**
 * A lazy collection (`Map(…)`) stays lazy under `evaluate()`, so `eq()` took
 * the value of the whole collection with `.N()` when one of its elements was
 * not an exact number. Under `.N()` each element is computed numerically: an
 * integral by quadrature, `0.33333333333333337 ± 3·10⁻¹⁶` in place of `1/3`.
 * Now a pure indexed collection is evaluated, and its evaluated elements are
 * compared one by one.
 */

import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import type { MathJsonExpression } from '../../../src/math-json/types';

const ce = new ComputeEngine();

const laplace: MathJsonExpression = [
  'Map',
  [
    'Function',
    [
      'Integrate',
      ['Exp', ['Negate', ['Multiply', 'k', 't']]],
      ['Limits', 't', 0, 'PositiveInfinity'],
    ],
    'k',
  ],
  ['List', 2, 3],
];

function equal(a: MathJsonExpression, b: MathJsonExpression): unknown {
  return ce.box(['Equal', a, b]).evaluate().json;
}

function epsil(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('CE-3170: a lazy collection compared with a list', () => {
  test('a Map of integrals equals the list of their values', () => {
    const values: MathJsonExpression = [
      'List',
      ['Rational', 1, 2],
      ['Rational', 1, 3],
    ];
    expect(equal(laplace, values)).toEqual('True');
    expect(equal(values, laplace)).toEqual('True');
    expect(ce.box(laplace).isEqual(ce.box(values))).toBe(true);
  });

  test('a Map of integrals differs from a list of other values', () => {
    expect(
      equal(laplace, ['List', ['Rational', 1, 2], ['Rational', 1, 4]])
    ).toEqual('False');
    expect(equal(laplace, ['List', ['Rational', 1, 2]])).toEqual('False');
  });

  test('the evaluated elements are compared one by one', () => {
    // `0.1 + 0.2` is not `0.3` as a double: the scalar and the element give
    // the same answer
    const scalar = equal(['Add', 0.1, 0.2], 0.3);
    const element = equal(
      ['Map', ['Function', ['Add', 'k', 0.2], 'k'], ['List', 0.1]],
      ['List', 0.3]
    );
    expect(element).toEqual(scalar);
    // An exact element is compared with a float at the working precision
    expect(
      equal(
        ['Map', ['Function', ['Divide', 1, 'k'], 'k'], ['List', 3.0]],
        ['List', ['Rational', 1, 3]]
      )
    ).toEqual('True');
    expect(
      equal(
        ['Map', ['Function', ['Sqrt', 'k'], 'k'], ['List', 2]],
        ['List', ['Sqrt', 2]]
      )
    ).toEqual('True');
  });

  test('the Epsil witness', () => {
    expect(
      epsil(
        [
          'let c = map(k => integrate(exp(-k * t), (t, 0, Infinity)), [2, 3])',
          '(c == [1/2, 1/3], listFrom(c) == [1/2, 1/3])',
        ].join('\n')
      )
    ).toBe('("True", "True")');
  });
});
