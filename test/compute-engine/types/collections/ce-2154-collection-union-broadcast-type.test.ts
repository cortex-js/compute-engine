/**
 * CE-2154: an element-wise head over an operand whose type is a union of
 * lists (`list<number> | list<tuple>`) is typed branch by branch.
 *
 * The broadcast read the cell of the first branch only (`number`). Each
 * branch is an arm of its own, and a branch with dimensions keeps them. No
 * function maps over a tuple, so a branch of points gives no arm to the type
 * of `Sin(y)`: for `y := [(1, 2)]` its value is a list whose cells are
 * `incompatible-type` errors, and the type describes the cells that succeed
 * (`docs/ERROR-MODEL.md`).
 */

import { ComputeEngine } from '../../../../src/compute-engine';

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('y', 'list<number> | list<tuple>');
  ce.declare('a', 'list<number> | list<tuple<number, number>>');
  ce.declare('u', 'indexed_collection<number>');
  return ce;
}

describe('CE-2154: a broadcast over a union of lists', () => {
  test.each([
    [['Sin', 'y'], 'list<number>'],
    [['Cos', 'y'], 'list<number>'],
    [['Sqrt', 'y'], 'list<number>'],
    [['Negate', 'y'], 'list<number> | list<tuple>'],
    [['Sin', 'a'], 'list<number>'],
    [['Power', 'a', 2], 'list<number>'],
    [['Multiply', 'a', 2], 'list<number> | list<tuple<number, number>>'],
    // A point plus a number is an error, so only the list of numbers
    // gives a value.
    [['Add', 'a', 2], 'list<number>'],
    [['Add', 'a', 'a'], 'list<number> | list<tuple<number, number>>'],
    // The norm of a point is a number.
    [['Abs', 'a'], 'list<real<0..> | signed_infinity>'],
    [['Sin', ['Multiply', 'u', ['List', 1, 2]]], 'list<number>'],
  ])('%j is typed %s', (json, expected) => {
    const ce = engine();
    expect(ce.box(json as never).type.toString()).toBe(expected);
  });

  test.each([
    [['Sin', 'y'], 'y', ['List', 1, 2]],
    [['Add', 'a', 'a'], 'a', ['List', ['Tuple', 1, 2]]],
    [['Sin', ['Multiply', 'u', ['List', 1, 2]]], 'u', ['List', 3, 4]],
  ])('the value of %j matches its type for %s = %j', (json, name, value) => {
    const ce = engine();
    const expr = ce.box(json as never);
    ce.assign(name, value as never);
    const result = expr.N();
    expect(result.operator).toBe('List');
    expect(result.type.matches(expr.type)).toBe(true);
  });

  test.each([
    [['Sin', 'y'], 'y'],
    [['Power', 'a', 2], 'a'],
  ])(
    '%j over a list of points is a list of incompatible-type errors',
    (json, name) => {
      const ce = engine();
      const expr = ce.box(json as never);
      ce.assign(name, ['List', ['Tuple', 1, 2]] as never);
      const result = expr.N();
      expect(result.operator).toBe('List');
      expect(result.nops).toBe(1);
      expect(result.ops![0].operator).toBe('Error');
      expect(result.ops![0].toString()).toMatch(/incompatible-type/);
    }
  );

  // A trigger that can hold a point under `Multiply` keeps the lists of
  // points of any length that the product can give. A point is a value of
  // `tuple`, not of `indexed_collection<number>`: a tuple is not a collection
  // (`docs/plans/2026-11-29-tuple-as-value.md`, item 1).
  test('a union of lists times a tuple holds a product of a point', () => {
    const ce = engine();
    ce.declare('t', 'tuple');
    const expr = ce.box(['Multiply', 'a', 't']);
    ce.assign('a', ['List', 1, 2]);
    ce.assign('t', ['Tuple', 1, 2, 3]);
    const result = expr.N();
    expect(result.operator).toBe('List');
    expect(result.type.matches(expr.type)).toBe(true);
  });

  test.each([
    // A number or a list of numbers and points, times a point.
    [['Multiply', 's', 't'], { s: 5, t: ['Tuple', 1, 2] }],
    // A union with a list of points of length 2, scaled by a number.
    [['Multiply', 'p', 2], { p: ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]] }],
    // `p` holds no point: a tuple is not a collection
    // (`docs/plans/2026-11-29-tuple-as-value.md`, item 1).
    [['Divide', 'p', 2], { p: ['List', 1, 2] }],
    [['Multiply', 'p', ['List', 1, 2]], { p: ['List', 1, 2] }],
  ])('the value of %j matches its type for %j', (json, values) => {
    const ce = engine();
    ce.declare('s', 'number | list<number | tuple<number, number>>');
    ce.declare('t', 'tuple<number, number>');
    ce.declare('p', 'indexed_collection<number> | list<tuple^2>');
    const expr = ce.box(json as never);
    for (const [name, value] of Object.entries(values))
      ce.assign(name, value as never);
    expect(expr.N().type.matches(expr.type)).toBe(true);
  });

  // A branch that names a union of lists is not split: the sum keeps the
  // type that holds each point.
  test('a branch that is an alias of a union of lists', () => {
    const ce = engine();
    ce.declareType(
      'U3',
      'list<integer> | list<tuple<number, number, number>>',
      {
        alias: true,
      }
    );
    ce.declare('v', 'list<tuple<number, number>> | U3');
    const expr = ce.box(['Add', 'v', 'v']);
    ce.assign('v', ['List', ['Tuple', 1, 2, 3]]);
    const result = expr.N();
    expect(result.type.matches(expr.type)).toBe(true);
  });

  // A union of fixed shapes only is left to the typing of fixed shapes.
  test('a union of vectors keeps its typing', () => {
    const ce = engine();
    ce.declare('b', 'vector<2> | vector<3>');
    expect(ce.box(['Sin', 'b']).type.toString()).toBe('list<number>');
  });
});
