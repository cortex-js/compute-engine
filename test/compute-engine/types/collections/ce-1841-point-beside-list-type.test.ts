/**
 * CE-1841: a product or a quotient of an operand declared
 * `indexed_collection<number>` and a list is typed so that the type holds a
 * list of points.
 *
 * Such an operand can hold a point, and `Multiply` and `Divide` scale a
 * point by each number of the list: with `u := (1, 2)`, `u · [1, 2]` is
 * `[(1, 2), (2, 4)]`. The type was `indexed_collection<number>` or
 * `list<number>`, which does not hold that value. The type now joins a list
 * of points of unknown length (`tuple`) with the shape of the list.
 */

import { ComputeEngine } from '../../../../src/compute-engine';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

function engine(): ComputeEngine {
  ce.declare('u', 'indexed_collection<number>');
  ce.declare('v', 'indexed_collection<number>');
  ce.declare('w', 'list<number>');
  return ce;
}

const M = ['List', ['List', 1, 2], ['List', 3, 4]];

describe('CE-1841: a point beside a list under Multiply and Divide', () => {
  test.each([
    [
      ['Multiply', 'u', ['List', 1, 2]],
      'indexed_collection<number> | list<tuple^2>',
    ],
    [
      ['Multiply', ['List', 1, 2], 'u'],
      'indexed_collection<number> | list<tuple^2>',
    ],
    [['Divide', 'u', ['List', 1, 2]], 'list<number> | list<tuple^2>'],
    [['Multiply', 'u', 'w'], 'list<number | tuple>'],
    [['Divide', 'u', 'v'], 'indexed_collection<number> | list<tuple>'],
    [
      ['Multiply', 'u', M],
      'indexed_collection<number> | matrix<integer^(2x2)> | matrix<tuple^(2x2)>',
    ],
  ])('%j is typed %s', (json, expected) => {
    const ce = engine();
    expect(ce.box(json as never).type.toString()).toBe(expected);
  });

  test.each([
    [['Multiply', 'u', ['List', 1, 2]]],
    [['Multiply', ['List', 1, 2], 'u']],
    [['Multiply', 'u', 2, ['List', 3, 4]]],
    [['Divide', 'u', ['List', 1, 2]]],
    [['Divide', 'u', 'v']],
    [['Multiply', 'u', 'v']],
    [['Multiply', 'u', M]],
    [['Negate', ['Multiply', 'u', ['List', 3, 4]]]],
  ])('the value of %j matches its type for a point', (json) => {
    const ce = engine();
    const q = ce.box(json as never);
    ce.assign('u', ['Tuple', 1, 2]);
    ce.assign('v', ['List', 3, 4]);
    const value = q.N();
    expect(value.operator).toBe('List');
    expect(value.type.matches(q.type)).toBe(true);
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

  test('the point read by position under another head gives a list of numbers', () => {
    const ce = engine();
    expect(ce.box(['Power', 'u', ['List', 1, 2]]).type.toString()).toBe(
      'list<number>'
    );
  });

  test('a point alone keeps the indexed collection type', () => {
    const ce = engine();
    expect(ce.box(['Divide', 'u', 5]).type.toString()).toBe(
      'indexed_collection<number>'
    );
    expect(ce.box(['Multiply', 2, 'u']).type.toString()).toBe(
      'indexed_collection<number>'
    );
  });

  test('a list divided by a point has no list of points arm', () => {
    const ce = engine();
    expect(ce.box(['Divide', 'w', 'u']).type.toString()).toBe('list<number>');
  });
});
