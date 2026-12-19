/**
 * CE-1841, CE-3051: a product or a quotient of an operand declared
 * `indexed_collection<number>` and a list has no arm of a list of points.
 *
 * `Multiply` and `Divide` scale a point by each number of a list
 * (`(1, 2) · [1, 2]` is `[(1, 2), (2, 4)]`), but an operand declared
 * `indexed_collection<number>` never holds a point: a tuple is not a
 * collection (`docs/TYPE-SYSTEM.md`). So the product is typed from the
 * shapes of the collections alone. The exact types below guard against an
 * arm `list<tuple>` or `matrix<tuple>`.
 */

import { ComputeEngine } from '../../../../src/compute-engine';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

function engine(): ComputeEngine {
  ce.declare('u', 'indexed_collection<number>');
  ce.declare('v', 'indexed_collection<number>');
  ce.declare('w', 'list<number>');
  ce.declare('a', 'list<number> | list<tuple<number, number>>');
  return ce;
}

const M = ['List', ['List', 1, 2], ['List', 3, 4]];

describe('CE-1841: an indexed collection beside a list under Multiply and Divide', () => {
  test.each([
    // The product of collections joins the types of its factors, so it
    // keeps the kind `indexed_collection` of `u`.
    [['Multiply', 'u', ['List', 1, 2]], 'indexed_collection<number>'],
    [['Multiply', ['List', 1, 2], 'u'], 'indexed_collection<number>'],
    [['Divide', 'u', ['List', 1, 2]], 'list<number>'],
    [['Multiply', 'u', 'w'], 'list<number>'],
    [['Divide', 'u', 'v'], 'list<number>'],
    // A list of numbers times a matrix is the matrix product (CE-3447).
    [['Multiply', 'u', M], 'vector<2>'],
    // Beside a union of a list of numbers and a list of points, the product
    // is typed arm by arm: the points of `a` are scaled by the numbers of
    // `u`. A quotient by a point is an error, so `u / a` has no point arm.
    [['Multiply', 'u', 'a'], 'list<number> | list<tuple<number, number>>'],
    [['Divide', 'a', 'u'], 'list<number> | list<tuple<number, number>>'],
    [['Divide', 'u', 'a'], 'indexed_collection<number>'],
  ])('%j is typed %s', (json, expected) => {
    const ce = engine();
    expect(ce.box(json as never).type.toString()).toBe(expected);
  });

  test.each([
    [['Multiply', 'u', ['List', 1, 2]]],
    [['Divide', 'u', ['List', 1, 2]]],
    [['Divide', 'u', 'v']],
    [['Multiply', 'u', 'v']],
  ])('the value of %j matches its type for a list', (json) => {
    const ce = engine();
    const q = ce.box(json as never);
    ce.assign('u', ['List', 1, 2]);
    ce.assign('v', ['List', 3, 4]);
    const value = q.N();
    expect(value.operator).toBe('List');
    expect(value.type.matches(q.type)).toBe(true);
  });

  test('under another head the result is a list of numbers', () => {
    const ce = engine();
    expect(ce.box(['Power', 'u', ['List', 1, 2]]).type.toString()).toBe(
      'list<number>'
    );
  });

  test('beside a scalar the result is a list', () => {
    const ce = engine();
    expect(ce.box(['Divide', 'u', 5]).type.toString()).toBe('list<number>');
    expect(ce.box(['Multiply', 2, 'u']).type.toString()).toBe('list<number>');
  });

  test('a list divided by an indexed collection is a list of numbers', () => {
    const ce = engine();
    expect(ce.box(['Divide', 'w', 'u']).type.toString()).toBe('list<number>');
  });
});
