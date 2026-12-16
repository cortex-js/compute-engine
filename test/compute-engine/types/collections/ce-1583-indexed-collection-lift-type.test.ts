/**
 * CE-1583: an element-wise application over an operand declared
 * `indexed_collection<number>` is typed `indexed_collection<…>` for `Divide`,
 * `Multiply` and `Negate`, and `list<…>` for `Sin`, `Power` and `Mod`.
 *
 * Such an operand can hold a list or a point. A head that maps a point to a
 * point (`Divide`, `Multiply`, `Negate`: the point arithmetic) gives a point
 * for a point, so `list<…>` did not hold the value of `u/5` for
 * `u := (1, 2)`. A tuple is not an indexed collection and no function maps
 * over it, so `Sin`, `Power` and `Mod` of such an operand are typed
 * `list<…>`.
 *
 * A tuple is no longer a value of `indexed_collection<number>` (a tuple is
 * not a collection, `docs/plans/2026-11-29-tuple-as-value.md`, item 1), so
 * the tests below assign a list only.
 *
 * A point divided by `NaN` is the point of `NaN` coordinates, as a point
 * multiplied by `NaN` is. Before, `(1, 2) / NaN` was the scalar `NaN`, so
 * `u / s` for `u := (1, 2)` and `s := NaN` gave a value that its type
 * `indexed_collection<number>` does not hold. A literal `NaN` divisor of a
 * numerator that is not typed as a point still folds the quotient to `NaN`
 * at boxing, and the type of that quotient is `NaN`.
 */

import { ComputeEngine } from '../../../../src/compute-engine';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

function engine(): ComputeEngine {
  ce.declare('u', 'indexed_collection<number>');
  ce.declare('s', 'number');
  return ce;
}

describe('CE-1583: the lift over an indexed_collection<number> operand', () => {
  test.each([
    [['Divide', 'u', 5], 'indexed_collection<number>'],
    [['Divide', 'u', 's'], 'indexed_collection<number>'],
    [['Multiply', 'u', 's'], 'indexed_collection<number>'],
    [['Negate', 'u'], 'indexed_collection<number>'],
    [['Sin', 'u'], 'list<number>'],
    [['Power', 'u', 2], 'list<number>'],
    [['Mod', ['Divide', 'u', 5], 1], 'list<nan | real>'],
  ])('%j is typed %s', (json, expected) => {
    const ce = engine();
    expect(ce.box(json as never).type.toString()).toBe(expected);
  });

  test('the literal quotient is a Multiply and keeps the same type', () => {
    const ce = engine();
    const q = ce.box(['Divide', 'u', 5]);
    expect(q.operator).toBe('Multiply');
    expect(q.type.toString()).toBe('indexed_collection<number>');
  });

  test.each([
    [['Divide', 'u', 5]],
    [['Divide', 'u', 's']],
    [['Sin', 'u']],
    [['Mod', ['Divide', 'u', 5], 1]],
  ])('the value of %j matches its type for a list', (json) => {
    const ce = engine();
    ce.assign('s', 5);
    const q = ce.box(json as never);
    ce.assign('u', ['List', 1, 2]);
    const list = q.N();
    expect(list.operator).toBe('List');
    expect(list.type.matches(q.type)).toBe(true);
  });

  test('a declared list keeps its list type', () => {
    ce.declare('v', 'list<number>');
    expect(ce.box(['Divide', 'v', 5]).type.toString()).toBe('list<number>');
  });
});

// CE-1840: a norm head (`Abs`, `Hypot`) reads a point as one value, whose
// norm is a number, so the result is a number or a list.
describe('CE-1840: a norm head over an indexed_collection<number> operand', () => {
  test.each([
    // The cell of the list arm is that of `list<number>`, `NaN` included
    // (CE-1977).
    [
      ['Abs', 'u'],
      'list<nan | real<0..> | signed_infinity> | nan | real<0..> | signed_infinity',
    ],
    [
      ['Abs', ['Divide', 'u', 5]],
      'list<nan | real<0..> | signed_infinity> | nan | real<0..> | signed_infinity',
    ],
    [['Hypot', 'u', 3], 'list<number> | number'],
    [['Hypot', 'u', 'u'], 'list<number> | number'],
  ])('%j is typed %s', (json, expected) => {
    const ce = engine();
    expect(ce.box(json as never).type.toString()).toBe(expected);
  });

  test('a declared list keeps its list type', () => {
    ce.declare('v', 'list<real>');
    expect(ce.box(['Abs', 'v']).type.toString()).toBe('list<real<0..>>');
  });
});

describe('CE-1583: a point divided by NaN', () => {
  test('the literal quotient is the point of NaN coordinates', () => {
    expect(ce.box(['Divide', ['Tuple', 1, 2], 'NaN']).json).toEqual([
      'Tuple',
      'NaN',
      'NaN',
    ]);
  });

  test('div() gives the point of NaN coordinates', () => {
    expect(ce.box(['Tuple', 1, 2]).div(ce.NaN).json).toEqual([
      'Tuple',
      'NaN',
      'NaN',
    ]);
  });

  test('a divisor whose value is NaN gives a list for a list numerator', () => {
    const ce = engine();
    const q = ce.box(['Divide', 'u', 's']);
    ce.assign('s', NaN);
    ce.assign('u', ['List', 1, 2]);
    const list = q.N();
    expect(list.json).toEqual(['List', 'NaN', 'NaN']);
    expect(list.type.matches(q.type)).toBe(true);
  });

  test('a point with an absent coordinate divided by NaN: both routes agree', () => {
    const p = ['Tuple', 1, 'Missing'];
    const boxed = ce.box(['Divide', p, 'NaN'] as never).json;
    expect(boxed).toEqual(['Tuple', 'NaN', 'NaN']);
    expect(ce.box(p as never).div(ce.NaN).json).toEqual(boxed);
  });

  test('a symbol typed as a point, with no value, divided by NaN is NaN', () => {
    ce.declare('q', 'tuple<real, real>');
    const r = ce.box(['Divide', 'q', 'NaN']);
    expect(r.json).toBe('NaN');
    expect(r.N().type.matches(r.type)).toBe(true);
  });

  // The answer at HEAD before CE-1583 is kept: the quotient folds to `NaN`.
  test('a tuple with list coordinates divided by NaN is NaN on both routes', () => {
    const zipped = ['Tuple', ['List', 1, 2], ['List', 3, 4]];
    expect(ce.box(['Divide', zipped, 'NaN'] as never).json).toBe('NaN');
    expect(ce.box(zipped as never).div(ce.NaN).json).toBe('NaN');
  });

  test('NaN divided by a scalar is still NaN', () => {
    expect(ce.box(['Divide', 'NaN', 2]).json).toBe('NaN');
    expect(ce.box(['Divide', 2, 'NaN']).json).toBe('NaN');
  });
});
