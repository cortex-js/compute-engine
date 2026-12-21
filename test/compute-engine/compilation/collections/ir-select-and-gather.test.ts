/**
 * A list of indexes into a list of points, and `If` and `Which` of a list
 * condition (CE-1464; README of `src/compute-engine/compilation/ir/`,
 * "Lists"). `At(P, I)` of a list of points `P` and a list of numbers `I` is
 * the list of the `At` of each index, as `Map(k ↦ At(P, k), I)`: a point of
 * NaN out of range. `Which(c1, a1, …, True, d)` whose first condition is a
 * list of booleans selects at each position, as the interpreter's
 * (`numpy.select`): the first arm whose condition is true there, a list arm
 * read at the position and a scalar or a point the same at every position,
 * NaN (a point of NaN) where none is. `If(c, a, b)` of a list condition is
 * `Which(c, a, True, b)`.
 * JavaScript agrees with the interpreter; GLSL compiles lists of stated
 * lengths; the interval mode declines the selection.
 */

import { parseEpsil, resolveLibraryNames } from '../../../../src/epsil';
import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../../../../src/compute-engine/boxed-expression/type-guards';

type Json = unknown;
type Value = number | boolean | Value[];
type Point = Record<string, Value>;

const ce = new ComputeEngine();
ce.declare('x', 'real');
for (const name of ['L', 'K', 'D']) ce.declare(name, 'list<real>');
ce.declare('B', 'list<boolean>');
ce.declare('Pp', 'list<tuple<real, real>>');
ce.declare('L3', 'list<real^3>');
ce.declare('K3', 'list<real^3>');
ce.declare('P3', 'list<tuple<real, real>^3>');

const OPTIONS = { fallback: false } as const;
const box = (json: Json): Expression => ce.box(json as never);
const js = (json: Json) => compile(box(json), OPTIONS);
const glsl = (json: Json) => compile(box(json), { ...OPTIONS, to: 'glsl' });
const interval = (json: Json) =>
  compile(box(json), { ...OPTIONS, to: 'interval-js' });

/** The message of a compilation that throws, or `undefined`. */
function failure(f: () => unknown): string | undefined {
  try {
    f();
  } catch (x) {
    return (x as { diagnostic?: { message: string } }).diagnostic?.message;
  }
  return undefined;
}

/** The interpreter's value: a tuple or a list is an array. */
function read(e: Expression): Value {
  if (isNumber(e)) return e.re;
  if (isSymbol(e, 'True')) return true;
  if (isSymbol(e, 'False')) return false;
  if (isSymbol(e, 'NaN')) return NaN;
  if (isFunction(e, 'List') || isFunction(e, 'Tuple')) return e.ops.map(read);
  if (isFunction(e) && e.isCollection && e.isFiniteCollection)
    return read(e.engine.function('ListFrom', [e]).evaluate().N());
  throw new Error(`no value: ${e.toString()}`);
}

function boxed(v: Value): Expression {
  if (typeof v === 'boolean') return v ? ce.True : ce.False;
  if (Array.isArray(v))
    return ce.function(
      'List',
      v.map((x) => boxed(x))
    );
  return ce.number(v);
}

/** A list of points of the interpreter: a `List` of `Tuple`. */
const points = (ps: number[][]) =>
  ce.function(
    'List',
    ps.map((p) =>
      ce.function(
        'Tuple',
        p.map((c) => ce.number(c))
      )
    )
  );

function interpreted(json: Json, point: Point): Value {
  const values = Object.fromEntries(
    Object.entries(point).map(([k, v]) => [
      k,
      k.startsWith('P') ? points(v as number[][]) : boxed(v),
    ])
  );
  return ce.withValues(values as never, () => read(box(json).evaluate().N()));
}

/** `v` and `w` have one shape and agree (NaN is NaN). */
function agree(v: unknown, w: Value): boolean {
  if (Array.isArray(w))
    return (
      Array.isArray(v) &&
      v.length === w.length &&
      w.every((x, i) => agree(v[i], x))
    );
  if (typeof w === 'boolean') return v === w;
  if (Number.isNaN(w)) return typeof v === 'number' && Number.isNaN(v);
  return (
    typeof v === 'number' && Math.abs(v - w) <= 1e-12 * Math.max(1, Math.abs(w))
  );
}

/** The compiled value at each point is the interpreter's. */
function check(json: Json, at: Point[]) {
  const r = js(json);
  expect(r).toMatchObject({ success: true });
  for (const p of at) {
    const got = r.run!(p as never);
    const want = interpreted(json, p);
    if (!agree(got, want))
      throw new Error(
        `${JSON.stringify(json)} at ${JSON.stringify(p)}: ${JSON.stringify(got)}, the interpreter ${JSON.stringify(want)}`
      );
  }
  return r;
}

const PP = [
  [1, 2],
  [3, 4],
  [5, 6],
];

describe('Epsil spans and column projections', () => {
  ce.declare('k', 'integer');
  ce.declare('rows', 'list<list<real>>');
  const epsil = (s: string) => resolveLibraryNames(parseEpsil(s)[0], s, ce);
  const inputs = [[], [8], [2, 4, 6]];

  test.each([
    'L[..]', 'L[..4]', 'L[2..]', 'L[..-2]', 'L[..1 by -1]',
    'L[-5..-1 by 1]', 'L[0..4 by 2]', 'L[2..-1]', 'L[2..-1 by 1]',
    'L[3..1 by -1]', 'L[..0]',
  ])('%s preserves every position', (s) => {
    check(epsil(s), inputs.map((L) => ({ L })));
  });

  test.each(['L[..k]', 'L[k..]', 'L[..1 by k]'])('%s uses signed integers', (s) => {
    check(epsil(s), inputs.flatMap((L) => [-4, -1, 1, 2].map((k) => ({ L, k }))));
  });

  test('a column is the corresponding comprehension, including on empty input', () => {
    const project = check(epsil('Pp[.., 2]'), [{ Pp: PP }, { Pp: [] }]);
    const map = js(epsil('[p[2] for p in Pp]'));
    expect(project.run!({ Pp: PP } as never)).toEqual(map.run!({ Pp: PP } as never));
    check(epsil('rows[.., 2]'), [{ rows: [[1], [2, 3], [4, 5, 6]] }, { rows: [] }]);
    check(epsil('rows[.., -1]'), [{ rows: [[1], [2, 3], [4, 5, 6]] }]);
  });

  test.each(['L[2..] |> sum', 'Pp[.., 2] |> sum'])('%s fuses', (s) => {
    const r = check(epsil(s), [{ L: [1, 2, 3], Pp: PP }]);
    expect(r.code.match(/_SYS.tick/g)).toHaveLength(1);
    expect(r.code).not.toContain('new Array');
  });

  test('evaluate the base, bounds and stride once in source order', () => {
    const r = check(epsil(`
      let n = 0
      let y = (do { n = n + 1; L })[do { n = n + 1; n }..do { n = n + 1; n } by do { n = n + 1; n - 3 }]
      (sum(y), n)
    `), [{ L: [1, 2, 3] }]);
    expect(r.run!({ L: [1, 2, 3] } as never)).toEqual([5, 4]);
    check(epsil(`
      let a = [2, 4, 6]
      let y = a[..2]
      a[1] = 99
      y
    `), [{}]);
    expect(failure(() => js(epsil('[random() for k in 1..5][..2]')))).toMatch(/effect/);
  });

  test('a short prefix reads only the selected terms of a large range', () => {
    const r = js(epsil('(1..k)[..2]'));
    expect(r.code).not.toContain('new Array');
    expect(r.run!({ k: 5_000_000_000 })).toEqual([1, 2]);
    expect(r.run!({ k: 1 })).toEqual([1, NaN]);
  });

  test('zero steps and oversized spans fail before a walk', () => {
    expect(failure(() => js(epsil('L[..1 by 0]')))).toMatch(/zero span step/);
    expect(failure(() => js(epsil('L[..1.5]')))).toMatch(/integer/);
    expect(failure(() => js(epsil('L[..10001]')))).toMatch(/too many positions/);
    expect(() => js(epsil('L[..1 by k]')).run!({ L: [1], k: 0 } as never)).toThrow(RangeError);
    expect(() => js(epsil('L[..k] |> sum')).run!({ L: [], k: 10001 } as never)).toThrow(RangeError);
  });

  test.each(['L3[..2]', 'L3[..1 by -1]'])('%s has a static shape', (s) => {
    expect(glsl(epsil(s)).success).toBe(true);
    expect(interval(epsil(s)).success).toBe(true);
  });
});

describe('the witnesses of CE-1464 on JavaScript', () => {
  test('At(Pp, L), a gather of points', () => {
    const r = check(['At', 'Pp', 'L'], [{ Pp: PP, L: [3, 1] }]);
    expect(r.run!({ Pp: PP, L: [3, 1] } as never)).toEqual([
      [5, 6],
      [1, 2],
    ]);
  });

  test('Which(3 < L, 1, True, 0), a selection at each position', () => {
    const r = check(['Which', ['Less', 3, 'L'], 1, 'True', 0], [{ L: [2, 5] }]);
    expect(r.run!({ L: [2, 5] } as never)).toEqual([0, 1]);
  });
});

describe('At of a list of indexes into a list of points', () => {
  // An index that is not an integer, 0, negative, out of range: a point of
  // NaN, the interpreter's value, as for one index.
  const INDEXES = [[3, 1], [2.5], [0], [-1], [4], [-4], [1, 0, 5, -2], []];
  test.each(INDEXES.map((L) => [JSON.stringify(L), L]))(
    'the indexes %s',
    (_, L) => {
      check(['At', 'Pp', 'L'], [{ Pp: PP, L }]);
      check(['At', 'Pp', ['Add', 'L', 1]], [{ Pp: PP, L }]);
    }
  );

  test('a list of numbers keeps its gather', () => {
    for (const L of INDEXES) check(['At', 'D', 'L'], [{ D: [10, 20, 30], L }]);
  });

  test('a literal list of indexes and a list of points of a stated length', () => {
    check(['At', 'P3', ['List', 3, 1, 'x']], [{ P3: PP, x: 2 }]);
    check(['At', 'P3', 'L3'], [{ P3: PP, L3: [2, 0, 3] }]);
  });

  test('declines: a list of booleans, two index operands, GLSL, the interval mode', () => {
    expect(failure(() => js(['At', 'B', 'L']))).toMatch(
      /a list where a scalar is required/
    );
    const nested = ['List', ['List', 1, 2], ['List', 3, 4]];
    expect(failure(() => js(['At', nested, 'L', 1]))).toMatch(
      /`At` with an index for each level/
    );
    expect(failure(() => js(['At', nested, 1, 'L']))).toMatch(
      /`At` with an index for each level/
    );
    for (const f of [glsl, interval])
      expect(failure(() => f(['At', 'P3', ['List', 3, 1]]))).toMatch(
        /an index that can be out of range/
      );
  });
});

test('a pure map over a gather uses one build', () => {
  const ce = new ComputeEngine();
  ce.declare('S', 'list<real>');
  ce.declare('J', 'list<real>');
  ce.declare('L', 'real');
  const compiled = compile(
    ce.parse(String.raw`\cos(\frac{1}{L}\times2\pi S[J])`),
    { fallback: false }
  );
  expect(compiled.code?.match(/new Array\(/g)).toHaveLength(1);
  expect(compiled.code).toMatch(/Math\.cos\([^;]+_at\(/);
  const values = compiled.run!({ S: [1, 2, 3], J: [2, 1, 4, -1, 1.5], L: 3 });
  const phase = 2 * Math.PI * (1 / 3);
  expect(values).toEqual([
    Math.cos(phase * 2),
    Math.cos(phase),
    NaN,
    Math.cos(phase * 3),
    NaN,
  ]);
});

describe('JavaScript gathers with a common length', () => {
  const left = ['RotateLeft', 'L', 1];
  const right = ['RotateRight', 'L', 1];
  const sum = ['Add', left, right];

  test('a chain reads each rotation in one loop and owns its output', () => {
    const r = js(['Add', left, right, ['RotateLeft', 'L', -6]]);
    expect(r.code?.match(/new Array\(/g)).toHaveLength(1);
    expect(r.code).toContain('_SYS.tick');
    expect(r.run!({ L: [] })).toEqual([]);
    expect(r.run!({ L: [0.25] })).toEqual([0.75]);
    const L = [1, 2, 4, 8];
    const result = r.run!({ L });
    expect(L).toEqual([1, 2, 4, 8]);
    L[0] = 10;
    expect(r.run!({ L })).toEqual([14, 22, 20, 16]);
    expect(result).toEqual([14, 13, 11, 7]);
  });

  test('a selection reuses the sum and compares exactly', () => {
    const r = js(['Which', ['Equal', sum, 3], 1, ['Equal', sum, 2], 'L', 'True', 0]);
    expect(r.code?.match(/new Array\(/g)).toHaveLength(1);
    // Two reads for the shared sum and one for the selected list arm.
    expect(r.code?.match(/_\.L\[/g)).toHaveLength(3);
    expect(r.run!({ L: [] })).toEqual([]);
    expect(r.run!({ L: [1, 2, 1, 1] })).toEqual([1, 2, 1, 1]);
    expect(r.run!({ L: [1, 2 + 1e-12, 1, 1] })).toEqual([0, 2 + 1e-12, 0, 1]);
  });

  test('a mask returned with the selection keeps its array', () => {
    const mask = ['Less', 'L', 0];
    const pick = ['If', mask, 1, 0];
    const L = [-2, 0, 1];
    const single = js(pick);
    expect(single.code?.match(/new Array\(/g)).toHaveLength(1);
    expect(single.run!({ L })).toEqual([1, 0, 0]);
    const both = js(['Tuple', mask, pick]);
    expect(both.code?.match(/new Array\(/g)).toHaveLength(2);
    expect(both.run!({ L })).toEqual([[true, false, false], [1, 0, 0]]);
  });

  test('a returned sum stays available after selection', () => {
    const r = js(['Tuple', sum, ['If', ['Less', sum, 5], 1, 0]]);
    expect(r.code?.match(/new Array\(/g)).toHaveLength(2);
    expect(r.run!({ L: [1, 2, 3] })).toEqual([[5, 4, 3], [0, 1, 1]]);
  });

  test('a returned operand keeps its own elements', () => {
    const r = js(['Tuple', left, sum]);
    expect(r.run!({ L: [1, 2, 3] })).toEqual([[2, 3, 1], [5, 4, 3]]);
  });

  test('two checked gathers preserve out-of-range reads', () => {
    const r = js(['Add', ['At', 'L', 'K'], ['At', 'D', 'K']]);
    expect(r.code?.match(/new Array\(/g)).toHaveLength(1);
    expect(r.run!({ L: [1, 2], D: [3], K: [-1, 0, 2] })).toEqual([5, NaN, NaN]);
  });

  test('length and count errors still precede any element read', () => {
    const r = js(['Add', left, ['RotateRight', 'K', 1]]);
    expect(() => r.run!({ L: [], K: [1] })).toThrow(/incompatible-dimensions/);
    const checked = js(['Add', left, ['RotateRight', 'L', 'x']]);
    expect(() => checked.run!({ L: [], x: 0.5 })).toThrow(/incompatible-type/);
  });

  test('a random shift is drawn once outside the loop', () => {
    const r = js(['Add', left, ['RotateRight', 'L', ['Floor', ['Random']]]]);
    expect(r.code?.match(/drawNextRandomNumber/g)).toHaveLength(1);
    expect(r.code!.indexOf('drawNextRandomNumber')).toBeLessThan(r.code!.indexOf('for ('));
    expect(r.run!({ L: [1, 2, 3] })).toEqual([3, 5, 4]);
  });
});

describe('If and Which of a list condition on JavaScript', () => {
  // prettier-ignore
  const PROGRAMS: [string, Json, Point[]][] = [
    ['two list conditions', ['Which', ['Less', 3, 'L'], 1, ['Less', 'K', 0], 2, 'True', 0], [{ L: [2, 5, 1], K: [-1, 1, 1] }, { L: [], K: [] }]],
    ['no default: NaN where no clause holds', ['Which', ['Less', 3, 'L'], 1, ['Less', 'K', 0], 2], [{ L: [2, 5, 1], K: [-1, 1, 1] }]],
    ['a list arm, read at each position', ['Which', ['Less', 3, 'L'], 'K', 'True', 0], [{ L: [2, 5], K: [7, 8] }]],
    ['two list arms', ['Which', ['Less', 3, 'L'], ['Multiply', 2, 'L'], 'True', ['List', 9, 10]], [{ L: [2, 5] }]],
    ['scalar arms of an input', ['Which', ['Less', 3, 'L'], ['Multiply', 2, 'x'], 'True', ['Add', 'x', 1]], [{ L: [2, 5, 4], x: 3 }]],
    ['a scalar condition after the list one', ['Which', ['Less', 3, 'L'], 1, ['Less', 'x', 0], 2, 'True', 3], [{ L: [2, 5], x: -1 }, { L: [2, 5], x: 1 }]],
    ['a clause after True is not read', ['Which', ['Less', 3, 'L'], 1, 'True', 0, ['Less', 'x', 0], 2], [{ L: [2, 5], x: -1 }]],
    ['boolean arms with a default', ['Which', ['Less', 3, 'L'], 'True', 'True', 'False'], [{ L: [2, 5] }]],
    ['a condition that is an input', ['Which', 'B', 1, 'True', 0], [{ B: [true, false, true] }]],
    ['a comparison of two lists', ['Which', ['Less', 'K', 'L'], 1, 'True', 0], [{ L: [2, 5], K: [3, 3] }]],
    ['an empty list', ['Which', ['Less', 3, 'L'], 1, 'True', 0], [{ L: [] }]],
    ['If with an else', ['If', ['Less', 3, 'L'], 'L', 0], [{ L: [2, 5, 7] }]],
    ['If with no else, a scalar arm', ['If', ['Less', 3, 'L'], 1], [{ L: [2, 5, 7] }]],
    ['If with no else, a point arm', ['If', ['Less', 3, 'L'], ['Tuple', 1, 2]], [{ L: [2, 5, 7] }]],
    // With no else, a list arm is restricted to the mask, to the shorter of
    // the two lengths, as in the interpreter (CE-1564).
    ['If with no else, a list arm', ['If', ['Less', 3, 'L'], 'K'], [{ L: [5, 2, 5], K: [1, 2, 3] }, { L: [5, 5, 5], K: [1, 2] }, { L: [5, 2], K: [1, 2, 3] }, { L: [], K: [1] }]],
    ['If with no else, a list of points arm', ['If', ['Less', ['PointX', 'Pp'], 20], 'Pp'], [{ Pp: [[1, 2], [30, 4], [5, 6]] }]],
    ['a reduction of a selection', ['Sum', ['Which', ['Less', 3, 'L'], 'L', 'True', 0]], [{ L: [2, 5, 7] }]],
    ['stated lengths', ['If', ['Less', 3, 'L3'], 'K3', ['Multiply', 'x', 'L3']], [{ L3: [2, 5, 7], K3: [1, 2, 3], x: 2 }]],
    ['point arms', ['Which', ['Less', 3, 'L'], ['Tuple', 1, 2], 'True', ['Tuple', 'x', 4]], [{ L: [2, 5], x: 3 }]],
    ['point arms, no default: a point of NaN', ['Which', ['Less', 3, 'L'], ['Tuple', 1, 2]], [{ L: [2, 5] }]],
    ['a list of points as an arm', ['Which', ['Less', 3, 'L'], 'Pp', 'True', ['Tuple', 'x', 0]], [{ L: [2, 5], Pp: [[1, 2], [3, 4]], x: 9 }]],
    ['a coordinate of a selection of points', ['PointX', ['Which', ['Less', 3, 'L'], 'Pp']], [{ L: [2, 5], Pp: [[1, 2], [3, 4]] }]],
    // A list that an arm builds of the length of the first condition, or a
    // later condition of its own length, is built before the selection; a
    // `Range` arm is read at each position, never built (CE-1562).
    ['a Map arm of a list of indexes', ['Which', ['Equal', ['Mod', 'K', 2], 1], ['Map', ['Function', ['Multiply', 2, 'w'], 'w'], ['At', 'L', 'K']], 'True', 0], [{ L: [5, 6, 7], K: [1, 2, 3] }]],
    ['Range arms and a later Range condition', ['Which', ['Equal', ['Mod', ['Range', 1, 'x'], 3], 1], ['Range', 1, 'x'], ['Equal', ['Mod', ['Range', 1, 'x'], 3], 2], ['Range', 0, ['Add', 'x', -1]], 'True', 0], [{ x: 6 }, { x: 1 }]],
    ['a later condition that builds a list', ['Which', ['Less', 3, 'L'], 1, ['Less', 2, ['Range', 1, 'x']], 2, 'True', 0], [{ L: [5, 1, 1], x: 3 }]],
    ['a restriction to a Range', ['If', ['Less', 3, 'L'], ['Range', 1, 'x']], [{ L: [5, 1, 5], x: 2 }, { L: [5, 1], x: 4 }]],
  ];
  test.each(PROGRAMS)('%s', (_, json, at) => {
    check(json, at);
  });

  // A `Range` arm of another length than the mask is never built: its
  // length is compared with the mask's before the selection, and the check
  // throws also where no position selects the arm, where the interpreter
  // has a value (`docs/COMPILATION-MODEL.md`, the known limitations).
  test.each([
    [
      'of an infinite length',
      ['If', 'B', 0, ['Range', 1, ['Divide', 1, 'x']]],
      { B: [true], x: 0 },
      [0],
    ],
    [
      'of 2^32 elements',
      ['Which', ['Less', 3, 'L'], ['Range', 1, 'x'], 'True', 0],
      { L: [1, 2], x: 2 ** 32 },
      [0, 0],
    ],
  ])('a Range arm that no position selects, %s', (_, json, p, want) => {
    const r = js(json as Json);
    expect(r).toMatchObject({ success: true });
    expect(interpreted(json as Json, p as Point)).toEqual(want);
    expect(() => r.run!(p as never)).toThrow(
      /^incompatible-dimensions: lists of lengths \d+ and (\d+|Infinity)$/
    );
  });

  test('lists of two run-time lengths are compared (CE-1238)', () => {
    // The interpreter gives `incompatible-dimensions` for a later list
    // condition of another length than the first: the lengths are compared
    // before the selection (a `RangeError`), never an arm whole. A
    // comparison of two lists compares their lengths first.
    const r = js([
      'Which',
      ['Less', 3, 'L'],
      1,
      ['Less', 'K', 0],
      2,
      'True',
      0,
    ]);
    expect(() => r.run!({ L: [2, 5, 1], K: [-1, 1] } as never)).toThrow(
      /^incompatible-dimensions: lists of lengths 3 and 2$/
    );
    const s = js(['Which', ['Less', 'K', 'L'], 1, 'True', 0]);
    expect(() => s.run!({ L: [2, 5], K: [3, 3, 3] } as never)).toThrow(
      RangeError
    );
  });

  // prettier-ignore
  test.each([
    ['a scalar condition before the list one', ['Which', ['Less', 3, 'x'], 1, ['Less', 3, 'L'], 2, 'True', 0], /a scalar condition before a list condition/],
    ['an arm with an effect', ['Which', ['Less', 3, 'L'], ['Random'], 'True', 0], /whose arms or later conditions are not pure/],
    // The interpreter evaluates an arm only where the selection reaches it.
    ['an arm that can throw', ['Which', ['Less', 3, 'L'], ['AssertPresent', ['If', ['Less', 0, 'x'], 1]], 'True', 0], /whose arms or later conditions are not pure/],
    // An arm that builds a list of another length than the first condition
    // would fail where that length is 2^32 or more, also where no position
    // selects the arm (CE-1562).
    ['a scalar arm that builds a list', ['Which', ['Less', 3, 'L'], ['Max', ['Range', 1, 'x']], 'True', 0], /whose arms or later conditions are not pure/],
    // The interpreter does not evaluate a condition after a scalar one that
    // holds.
    ['a later condition that builds a list after a scalar condition', ['Which', ['Less', 3, 'L'], 1, ['Less', 1000, 'x'], 0, ['Less', 2, ['Range', 1, 'x']], 2, 'True', 0], /whose arms or later conditions are not pure/],
    ['a Range of literals of another stated length',['Which', ['Less', 3, 'L3'], ['Range', 1, 4], 'True', 0], /lists of two lengths/],
    ['an arm that maps a Range',['Which', ['Less', 3, 'L'], ['Map', ['Function', ['Multiply', 2, 'w'], 'w'], ['Range', 1, 'x']], 'True', 0], /whose arms or later conditions are not pure/],
    ['a Map arm of a function with an effect', ['Which', ['Less', 3, 'L'], ['Map', ['Function', ['Multiply', ['Random'], 'w'], 'w'], 'L'], 'True', 0], /whose arms or later conditions are not pure/],
    // A branch with an action needs a boolean condition (CE-739).
    ['an arm that writes a local (an error of the canonical form)', ['Block', ['Declare', 'p', "'real'", 0], ['Which', 'B', ['Assign', 'p', 1], 'True', 0], 'p'], /an error of the canonical form/],
    ['a later condition that writes a local', ['Block', ['Declare', 'p', "'real'", 0], ['Which', 'B', 1, ['Block', ['Assign', 'p', 1], ['Less', 3, 'L']], 2, 'True', 0], 'p'], /a selection at each position that writes a name/],
    ['a number arm and a point arm (an error of the canonical form)', ['Which', ['Less', 3, 'L'], ['Tuple', 1, 2], 'True', 'x'], /an error of the canonical form/],
    ['points of two lengths', ['If', ['Less', 3, 'L'], ['Tuple', 1, 2], ['Tuple', 3, 4, 5]], /arms of two types/],
    ['booleans with no default', ['Which', 'B', 'True'], /booleans with no default/],
  ])('declines: %s', (_, json, message) => {
    expect(failure(() => js(json))).toMatch(message);
  });
});

describe('If and Which of a list condition on GLSL and in the interval mode', () => {
  test('GLSL compiles lists of stated lengths, written out', () => {
    for (const json of [
      ['Which', ['Less', 3, 'L3'], 1, 'True', 0],
      ['If', ['Less', 3, 'L3'], 'K3', 'x'],
      ['Sum', ['Which', ['Less', 3, 'L3'], 'L3', 'True', 0]],
    ])
      expect(glsl(json)).toMatchObject({ success: true });
  });

  test('GLSL declines a run-time length', () => {
    expect(
      failure(() => glsl(['Which', ['Less', 3, 'L'], 1, 'True', 0]))
    ).toMatch(/run-time length/);
    // A list of points is an array of vectors (CE-1538).
    expect(
      glsl([
        'Which',
        ['Less', 3, 'L3'],
        ['Tuple', 1, 2],
        'True',
        ['Tuple', 3, 4],
      ])
    ).toMatchObject({ success: true });
  });
});

/** The interval value `v` holds the interpreter's value `w`: a number in
 *  the box of its element, a boolean in its verdict (or `'maybe'`), NaN
 *  as `empty` (or `partial`, on a box). */
function encloses(v: unknown, w: Value): boolean {
  if (Array.isArray(w))
    return (
      Array.isArray(v) &&
      v.length === w.length &&
      w.every((x, i) => encloses(v[i], x))
    );
  if (typeof w === 'boolean') return v === String(w) || v === 'maybe';
  const r = v as { kind?: string; value?: { lo: number; hi: number } };
  // `partial`: absent at a part of the box, the value elsewhere.
  if (Number.isNaN(w)) return r?.kind === 'empty' || r?.kind === 'partial';
  const box = r?.value;
  return box !== undefined && box.lo <= w && w <= box.hi;
}

describe('If and Which of a list condition in the interval mode (CE-3042)', () => {
  const L = [0.5, 1.5, 2.5, 3.5];
  // The element is the arm that the verdict of its condition selects, and
  // the hull of the arms where the verdict is `'maybe'`.
  test.each([
    ['a number default', ['Which', ['Less', 'x', 'L'], 1, 'True', -1]],
    ['no default', ['Which', ['Less', 'x', 'L'], 1]],
    ['booleans', ['Which', ['Less', 'x', 'L'], 'True', 'True', 'False']],
    [
      'a list arm',
      ['Which', ['Less', 'x', 'L'], ['Multiply', 2, 'L'], 'True', 'L'],
    ],
    [
      'a Range arm',
      ['Which', ['Less', 'x', 'L'], ['Range', 1, ['Length', 'L']], 'True', 0],
    ],
    ['an If restriction', ['If', ['Less', 'x', 'L'], ['Multiply', 2, 'L']]],
    ['an If with no else', ['If', ['Less', 'x', 'L'], 'x']],
    [
      'point arms',
      ['Which', ['Less', 'x', 'L'], ['Pair', 1, 'x'], 'True', ['Pair', 0, 0]],
    ],
    [
      'a later list condition',
      ['Which', ['Less', 'x', 'L'], 1, ['Less', 'L', 2], 2, 'True', 3],
    ],
    [
      'a later scalar condition',
      ['Which', ['Less', 'x', 'L'], 1, ['Less', 'x', 0], 2, 'True', 3],
    ],
  ])('%s: the box holds the interpreter value', (_, json) => {
    const r = interval(json);
    expect(r).toMatchObject({ success: true });
    for (const x of [1, 2.2, -1]) {
      const want = interpreted(json, { x, L });
      // At a point, and on a box that holds it.
      for (const v of [x, { lo: x - 0.6, hi: x }]) {
        const got = r.run!({ x: v, L } as never);
        if (!encloses(got, want))
          throw new Error(
            `${JSON.stringify(json)} at x = ${JSON.stringify(v)}: ${JSON.stringify(got)}, the interpreter ${JSON.stringify(want)}`
          );
      }
    }
  });

  test('a verdict that is maybe gives the hull of the arms', () => {
    const r = interval(['Which', ['Less', 'x', 'L'], 1, 'True', -1]);
    expect(r.run!({ x: { lo: 0.4, hi: 1 }, L } as never)).toEqual([
      { kind: 'interval', value: { lo: -1, hi: 1 } },
      { kind: 'interval', value: { lo: 1, hi: 1 } },
      { kind: 'interval', value: { lo: 1, hi: 1 } },
      { kind: 'interval', value: { lo: 1, hi: 1 } },
    ]);
  });
});
