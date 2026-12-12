import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

/**
 * CE-2844: a reducer over a positional view of an `If` that selects one of
 * two collections whole, `Sum(Reverse(If(c, [3, 4], [1, 2])))`, reads the
 * value of the view.
 *
 * The view has a known finiteness (its source is typed as a list), so the
 * reducer walked it, but the `If` is not a collection and the walk found no
 * element: the sum stayed unevaluated. Such a source is now a held source of
 * the view whatever its finiteness (`isViewOverHeldEagerSource()` in
 * `boxed-function.ts`), and the reducer reads the value of the view.
 */

const ce = new ComputeEngine();
ce.declare('c', 'boolean');
ce.assign('c', true);
ce.declare('d', 'boolean');

const pick = (cond: MathJsonExpression): MathJsonExpression => [
  'If',
  cond,
  ['List', 3, 4],
  ['List', 1, 2, 5],
];

function value(expr: MathJsonExpression): MathJsonExpression {
  return ce.box(expr).evaluate().json;
}

function numeric(expr: MathJsonExpression): MathJsonExpression {
  return ce.box(expr).N().json;
}

describe('CE-2844: a reducer over a view of a conditional source', () => {
  test('Sum of a reversed selected list (the witness)', () => {
    const xs: MathJsonExpression = [
      'Reverse',
      ['If', 'True', ['List', 3, 4], ['List', 1, 2]],
    ];
    expect(value(['Sum', xs])).toBe(7);
    expect(numeric(['Sum', xs])).toBe(7);
  });

  test('a condition held by a symbol', () => {
    expect(value(['Sum', ['Reverse', pick('c')]])).toBe(7);
    expect(value(['Product', ['Reverse', pick('c')]])).toBe(12);
  });

  test('the else arm', () => {
    expect(value(['Sum', ['Reverse', pick('False')]])).toBe(8);
  });

  test('other positional views', () => {
    expect(value(['Sum', ['Rest', pick('c')]])).toBe(4);
    expect(value(['Sum', ['Most', pick('c')]])).toBe(3);
    expect(value(['Sum', ['Take', pick('False'), 2]])).toBe(3);
    expect(value(['Reduce', ['Reverse', pick('c')], 'Add'])).toBe(7);
  });

  test('an undecided condition keeps the sum, which reads a later value', () => {
    const sum = ce.box(['Sum', ['Reverse', pick('d')]]);
    expect(sum.evaluate().json).toEqual(sum.json);
    ce.assign('d', true);
    expect(sum.evaluate().json).toBe(7);
    ce.assign('d', false);
    expect(sum.evaluate().json).toBe(8);
  });
});
