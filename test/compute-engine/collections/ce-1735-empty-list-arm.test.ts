/**
 * CE-1735: `List()` has no element type of its own. As an arm of an `If` or
 * a `Which` whose type is a flat list of integers or reals, or as the
 * argument of an `Apply` parameter declared such a list, it is the empty
 * list of that lane, on JavaScript. A combinatorics corpus (GitHub #638)
 * writes the base case of a map as `[]`.
 */

import { compile } from '../../../src/compile';
import { ComputeEngine } from '../../../src/compute-engine';

const ce = new ComputeEngine();
ce.declare('n', 'integer');
ce.declare('x', 'real');

const strict = { fallback: false } as const;

// The interpreter's value, as JSON: a list of numbers (a `Range` made a
// list by `ListFrom`) or a number.
const interpreted = (json: unknown, n: number) => {
  const list = ce.box(json as never).type.matches('list');
  const v = ce
    .box((list ? ['ListFrom', json] : json) as never)
    .subs({ n, x: 0.5 })
    .evaluate();
  return JSON.stringify(list ? v.ops!.map((op) => op.re) : v.re);
};

const RANGE = ['Range', 1, 'n'];
const BASE = ['If', ['Less', 'n', 1], ['List'], RANGE];

describe('CE-1735: an empty list arm takes the element type of the other arms', () => {
  test.each([
    ['the then arm', BASE],
    ['the else arm', ['If', ['Less', 'n', 1], RANGE, ['List']]],
    ['an arm of reals', ['If', ['Less', 'n', 1], ['List'], ['List', 'x', 2]]],
    [
      'a Which',
      [
        'Which',
        ['Less', 'n', 1],
        ['List'],
        ['Less', 'n', 3],
        ['List', 0.5],
        'True',
        RANGE,
      ],
    ],
    ['two empty arms', ['If', ['Less', 'n', 1], ['List'], ['List']]],
    ['Length of it', ['Length', BASE]],
    ['Sum of it', ['Sum', BASE]],
  ])('%s', (_, json) => {
    const f = compile(ce.box(json as never), strict);
    expect(f.success).toBe(true);
    for (const n of [0, 2, 3])
      expect(JSON.stringify(f.run!({ n, x: 0.5 }))).toBe(interpreted(json, n));
  });

  test('a parameter of Apply declared a list of integers', () => {
    const json = [
      'Apply',
      [
        'Function',
        ['Add', ['Length', 'xs'], ['Sum', 'xs'], 'n'],
        ['Typed', 'xs', "'list<integer>'"],
      ],
      ['List'],
    ];
    // No fold: the call is lowered, not replaced by its value.
    const f = compile(ce.box(json as never), {
      ...strict,
      constantFold: false,
    });
    expect(f.success).toBe(true);
    for (const n of [0, 5]) expect(f.run!({ n, x: 0 })).toBe(n);
  });

  // An argument of `Apply` with no declared type: the empty list of
  // integers that a `List()` of no place is (#638), bound whole, as the
  // interpreter binds it.
  test.each([
    [['Apply', ['Function', ['Length', 'xs'], 'xs'], ['List']], 0],
    [['Apply', ['Function', ['Add', 'xs', 1], 'xs'], ['List']], []],
  ])('an Apply parameter with no type: %j', (json, value) => {
    const f = compile(ce.box(json as never), strict);
    expect(f.success).toBe(true);
    expect(f.run!({ n: 0, x: 0 })).toEqual(value);
  });

  // An arm of booleans or of points: the empty list of integers does not
  // join with it (the join of two lengths takes flat lists of numbers
  // only).
  test.each([
    [
      'an arm of booleans',
      ['If', ['Less', 'n', 1], ['List'], ['List', 'True']],
    ],
    [
      'an arm of points',
      ['If', ['Less', 'n', 1], ['List'], ['List', ['Tuple', 1, 2]]],
    ],
  ])('%s declines', (_, json) => {
    expect(() => compile(ce.box(json as never), strict)).toThrow(
      /arms of two types/
    );
  });

  // An arm of lists of numbers: both arms are lists of lists of run-time
  // length, the empty one of no row (CE-2569).
  test('an arm of lists compiles', () => {
    const f = compile(
      ce.box(['If', ['Less', 'n', 1], ['List'], ['List', ['List', 1, 2]]]),
      strict
    );
    expect(f.success).toBe(true);
    expect([0, 1].map((n) => f.run!({ n, x: 0 }))).toEqual([[], [[1, 2]]]);
  });

  // Every target with no run-time length (GLSL, the interval mode).
  test.each(['glsl', 'interval-js'] as const)('%s declines', (to) => {
    expect(() =>
      compile(ce.box(['If', ['Less', 'n', 1], ['List'], ['List', 1, 2]]), {
        to,
        ...strict,
      })
    ).toThrow(/an empty list/);
  });
});
