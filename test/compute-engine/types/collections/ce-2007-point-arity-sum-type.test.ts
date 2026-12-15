/**
 * CE-2007: a sum of points of different arities has no value, and its type
 * says so.
 *
 * `(1, 2) - (1, 2, 3)` evaluates to an `incompatible-type` error, and a point
 * beside a list of points of another arity evaluates to a list of such
 * errors. The type was the join of the point types
 * (`tuple<integer, integer, integer> | tuple<integer, integer>`), which no
 * value of the sum has. The type is now `error`, as the broadcast lift types
 * a list of points whose every cell is rejected: the empty list, whose sum is
 * `[]`, is left out there on purpose.
 */

import { ComputeEngine } from '../../../../src/compute-engine';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

const ERROR = 'Error(ErrorCode("incompatible-type", "tuple", "tuple"))';

describe('CE-2007: a sum of points of different arities', () => {
  test.each<[unknown, string]>([
    [['Subtract', ['Tuple', 1, 2], ['Tuple', 1, 2, 3]], ERROR],
    [['Add', ['Tuple', 1, 2], ['Tuple', 1, 2, 3]], ERROR],
    [['Add', ['Tuple', 1, 2], ['List', ['Tuple', 3, 4, 5]]], `[${ERROR}]`],
    [
      ['Add', ['Tuple', 1, 2], ['List', ['List', ['Tuple', 3, 4, 5]]]],
      `[[${ERROR}]]`,
    ],
    [
      ['Add', ['List', ['Tuple', 1, 2]], ['List', ['Tuple', 3, 4, 5]]],
      `[${ERROR}]`,
    ],
  ])('%j is typed error', (json, value) => {
    const e = ce.box(json as never);
    expect(e.type.toString()).toBe('error');
    expect(e.evaluate().toString()).toBe(value);
  });

  test('declared points and lists of points of different arities', () => {
    ce.declare('p', 'tuple<real, real>');
    ce.declare('q', 'tuple<real, real, real>');
    ce.declare('X', 'list<tuple<real, real>>');
    ce.declare('Y', 'list<tuple<real, real, real>>');
    ce.declare('M', 'list<tuple<real, real>> | tuple<real, real>');
    for (const json of [
      ['Subtract', 'p', 'q'],
      ['Add', 'p', 'Y'],
      ['Add', 'X', 'Y'],
      ['Subtract', 'X', 'Y'],
      ['Add', 'M', ['List', ['Tuple', 1, 2, 3]]],
    ])
      expect(ce.box(json as never).type.toString()).toBe('error');
  });

  // A list whose points have different arities has no known arity, and one
  // of its cells has a sum (`(2, 4)`): the sum is not typed `error`.
  test('a list of points of mixed arities is not typed error', () => {
    const e = ce.box([
      'Add',
      ['Tuple', 1, 2],
      ['List', ['Tuple', 3, 4, 5], ['Tuple', 1, 2]],
    ]);
    expect(e.type.toString()).not.toBe('error');
    expect(e.evaluate().toString()).toBe(`[${ERROR},(2, 4)]`);
  });

  test('points of one arity still add', () => {
    const e = ce.box(['Add', ['Tuple', 1, 2], ['Tuple', 3, 4]]);
    expect(e.type.toString()).toBe('tuple<integer, integer>');
    expect(e.evaluate().toString()).toBe('(4, 6)');
  });
});
