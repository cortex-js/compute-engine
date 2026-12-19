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

  test('an empty arm can join a list of booleans', () => {
    const f = compile(
      ce.box(['If', ['Less', 'n', 1], ['List'], ['List', 'True']]),
      strict
    );
    expect(f.success).toBe(true);
    expect([0, 1].map((n) => f.run!({ n, x: 0 }))).toEqual([[], [true]]);
  });

  test('an arm of points declines', () => {
    const json = ['If', ['Less', 'n', 1], ['List'], ['List', ['Tuple', 1, 2]]];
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

// A list literal of elements of two types (`List(1, List())`) is a record
// of its elements. Joined to a list of run-time length, its elements are
// spliced in, and the result is a list of integers and lists (#638).
describe('#638: lists that hold lists, with another list of run-time length', () => {
  // The interpreter's value as nested arrays.
  const plain = (json: unknown): unknown =>
    Array.isArray(json) && json[0] === 'List' ? json.slice(1).map(plain) : json;
  const evaluated = (json: unknown, n: number) =>
    plain(
      ce
        .box(['ListFrom', json] as never)
        .subs({ n })
        .evaluate().json
    );

  const joins: [string, unknown][] = [
    [
      'Join(List(1, List()), Range(1, n))',
      ['Join', ['List', 1, ['List']], RANGE],
    ],
    [
      'Join(Range(1, n), List(1, List()))',
      ['Join', RANGE, ['List', 1, ['List']]],
    ],
    [
      'Join(List(1, List(2)), Range(1, n), List(List()))',
      ['Join', ['List', 1, ['List', 2]], RANGE, ['List', ['List']]],
    ],
  ];
  for (const [name, json] of joins)
    test(`${name} is the interpreted list`, () => {
      const f = compile(ce.box(json as never), strict);
      expect(f.success).toBe(true);
      for (const n of [0, 1, 3])
        expect(f.run!({ n })).toEqual(evaluated(json, n));
    });

  // The literal of empty lists beside a parameter of rows is of rows.
  const rows = [
    'Apply',
    [
      'Function',
      ['If', ['Less', 'n', 1], ['List', ['List'], ['List']], 'm'],
      ['Typed', 'm', "'list<list<integer>>'"],
    ],
    ['List', ['List', 1], ['List', 2, 3]],
  ];
  test.each([0, 2])('If(n < 1, List(List(), List()), m) at n = %i', (n) => {
    const f = compile(ce.box(rows as never), strict);
    expect(f.success).toBe(true);
    expect(f.run!({ n })).toEqual(evaluated(rows, n));
  });
});
