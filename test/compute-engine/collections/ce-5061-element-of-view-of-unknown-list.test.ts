import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';

/**
 * CE-5061. The type of a symbol can give the length of a list whose elements
 * are not known: a value that `D`, `Integrate`, `Series` and `HoldValues` hide,
 * or a symbol declared `vector<2>` with no value. A view of that symbol
 * (`Reverse(xs)`) then has a count, and no elements. A read inside the count is
 * not a read of an absent element: it stays unevaluated.
 */
type Json = Parameters<ComputeEngine['box']>[0];

const R: Json = ['At', ['Reverse', 'xs'], 2];

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.assign('xs', ce.box(['List', 3, 4]));
  return ce;
}

const evaluate = (ce: ComputeEngine, e: Json): Expression =>
  ce.box(e).evaluate();

describe('CE-5061: an element of a view of a list whose value is hidden', () => {
  test('the derivative of t * Reverse(xs)[2]', () => {
    const ce = engine();
    const d = evaluate(ce, ['D', ['Multiply', 't', R], 't']);
    expect(d.json).toEqual(R);
    expect(d.evaluate().json).toBe(3);
    ce.assign('xs', ce.box(['List', 5, 6]));
    expect(d.evaluate().json).toBe(5);
  });

  test('the integral and the series of t * Reverse(xs)[2]', () => {
    const ce = engine();
    const i = evaluate(ce, ['Integrate', ['Multiply', 't', R], 't']);
    expect(i.json).toEqual([
      'Multiply',
      ['Rational', 1, 2],
      R,
      ['Power', 't', 2],
    ]);
    expect(
      i
        .evaluate()
        .isSame(ce.box(['Divide', ['Multiply', 3, ['Square', 't']], 2]))
    ).toBe(true);
    const s = evaluate(ce, ['Series', ['Multiply', 't', R], 't']);
    expect(s.json).toEqual(['Multiply', 't', R]);
  });

  test('HoldValues keeps the read', () => {
    const ce = engine();
    expect(evaluate(ce, ['HoldValues', R]).json).toEqual(R);
    const first: Json = ['First', ['Reverse', 'xs']];
    expect(evaluate(ce, ['HoldValues', first]).json).toEqual(first);
  });

  test('the derivative with an element of [...xs]', () => {
    const ce = engine();
    const read: Json = ['At', ['ListJoin', 'xs'], 2];
    const d = evaluate(ce, ['D', ['Multiply', 't', read], 't']);
    expect(d.json).toEqual(read);
    expect(d.evaluate().json).toBe(4);
  });

  // Each view of `xs`, with the value of its first element.
  test.each<[string, Json, Json]>([
    ['Rest', ['Rest', 'xs'], 4],
    ['Most', ['Most', 'xs'], 3],
    ['Drop', ['Drop', 'xs', 1], 4],
    ['RotateLeft', ['RotateLeft', 'xs', 1], 4],
    ['Append', ['Append', 'xs', 7], 3],
    ['Cycle', ['Cycle', 'xs'], 3],
    ['Cycle of Reverse', ['Cycle', ['Reverse', 'xs']], 4],
    ['an infinite Join', ['Join', 'xs', ['Range', 1, 'PositiveInfinity']], 3],
    ['Zip', ['Zip', 'xs', 'xs'], ['Tuple', 3, 3]],
  ])('an element of %s', (_name, view, value) => {
    const ce = engine();
    const held = evaluate(ce, ['HoldValues', ['At', view, 1]]);
    expect(held.json).toEqual(['At', view, 1]);
    expect(held.evaluate().json).toEqual(value);
  });

  test('a gather and a mask', () => {
    const ce = engine();
    for (const [index, value] of [
      [
        ['List', 2, 1],
        ['List', 3, 4],
      ],
      [
        ['List', 'True', 'False'],
        ['List', 4],
      ],
    ] as [Json, Json][]) {
      const read = ['At', ['Reverse', 'xs'], index] as Json;
      const held = evaluate(ce, ['HoldValues', read]);
      expect(held.json).toEqual(read);
      expect(held.evaluate().json).toEqual(value);
    }
  });

  test('a position outside the length stays absent', () => {
    const ce = engine();
    for (const k of [0, 5, -5]) {
      const read: Json = ['At', ['Reverse', 'xs'], k];
      expect(evaluate(ce, read).json).toBe('NaN');
      expect(evaluate(ce, ['HoldValues', read]).json).toBe('NaN');
    }
  });
});

describe('CE-5061: an element of a view of a declared list with no value', () => {
  test('the read has the value that a later assignment gives', () => {
    const ce = new ComputeEngine();
    ce.declare('v', 'vector<2>');
    const read = evaluate(ce, ['At', ['Reverse', 'v'], 1]);
    expect(read.json).toEqual(['At', ['Reverse', 'v'], 1]);
    expect(evaluate(ce, ['At', ['Reverse', 'v'], 3]).json).toBe('NaN');
    ce.assign('v', ce.box(['List', 3, 4]));
    expect(read.evaluate().json).toBe(4);
  });
});
