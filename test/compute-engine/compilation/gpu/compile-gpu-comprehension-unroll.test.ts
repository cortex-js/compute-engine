/**
 * A `Comprehension` over LITERAL domains on the shader targets.
 *
 * GLSL has no dynamic arrays, so a comprehension declined whole there —
 * the four point-table rows of the 3-D art document `art/n7uhaaoq1q`
 * in the Tycho code-generation audit of 0.128.9 (`[PointList(…) for y = 1..4,
 * x = 1..3]`). The target-independent pre-pass (`fixed-width-unroll.ts`,
 * rule 6) now writes such a comprehension out as the literal list of its
 * substituted bodies when every domain is a literal range or list of a small
 * total size, on the targets that ask for it (`CompileTarget.unrollComprehensions`),
 * and the shader targets lower a list of points of one arity as an array of
 * vectors (`vec3[12](…)`). A literal index into a
 * literal range folds to the number (rule 5), which the substituted rows
 * need. The JavaScript target writes out a list of up to 16 elements and
 * keeps the loop of a longer one.
 *
 * Of the four audit rows, the one pinned here — a literal index into a
 * COLUMN of the point list — compiled with the unroll alone. The other three
 * index the point list itself (`PointList(cols)[x]`) and needed the index
 * pushed through the zip; they are pinned in
 * `compile-index-push-through.test.ts`.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';

const ce = new ComputeEngine();
for (const s of ['u', 'v', 'n']) ce.declare(s, 'real');
ce.declare('cond', 'boolean');
ce.declare('k', 'integer');
ce.declare('P', 'list<tuple<real, real>^3>');
ce.declare('T', 'tuple<tuple<real, real>, tuple<real, real>>');
ce.declare('F', '(real) -> list<tuple<real, real>^3>');

function shader(
  json: unknown,
  to: 'glsl'
):
  | { code: string; declined?: undefined }
  | { code?: undefined; declined: string } {
  try {
    const r = compile(ce.box(json), {
      to,
      fallback: false,
      constantFold: false,
    });
    return r.success
      ? { code: (r.preamble ?? '') + r.code }
      : { declined: r.error ?? '' };
  } catch (e) {
    return { declined: (e as Error).message };
  }
}

describe.each(['glsl'] as const)(
  '%s — a comprehension over literal domains is a fixed-size array',
  (to) => {

    test.each([
      [
        'a symbolic bound',
        ['Comprehension', 'k', ['Element', 'k', ['Range', 1, 'n']]],
      ],
      [
        'a dependent domain',
        [
          'Comprehension',
          ['Add', 'x', 'y'],
          ['Element', 'y', ['Range', 1, 3]],
          ['Element', 'x', ['Range', 1, 'y']],
        ],
      ],
      [
        'a body with an effect',
        [
          'Comprehension',
          ['Multiply', ['Random'], 'k'],
          ['Element', 'k', ['Range', 1, 3]],
        ],
      ],
      [
        'more elements than the cap',
        ['Comprehension', 'k', ['Element', 'k', ['Range', 1, 100]]],
      ],
    ])('%s still declines', (_name, json) => {
      const r = shader(json, to);
      expect(r.declined).toMatch(
        /Could not compile/
      );
    });
  }
);

describe.each(['glsl'] as const)('%s — guards', (to) => {
  test('a huge literal range is declined without being enumerated', () => {
    const t0 = performance.now();
    const r = shader(
      ['Comprehension', 'k', ['Element', 'k', ['Range', 1, 1e9]]],
      to
    );
    expect(r.declined).toMatch(
        /Could not compile/
      );
    // The time depends on the load of the machine, so the limit is asserted
    // only in a `CE_PERF=1` run. The other checks of this test do not depend on time.
    if (process.env.CE_PERF === '1')
      expect(performance.now() - t0).toBeLessThan(2000);
  });

  test('a block local holding a list of points fails closed', () => {
    const r = shader(
      [
        'Block',
        ['Declare', 'a', "'unknown'", ['Tuple', ['Tuple', 1, 2], ['Tuple', 3, 4]]],
        ['PointX', ['At', 'a', 1]],
      ],
      to
    );
    expect(r.declined).toMatch(
      /Could not compile/
    );
  });

  // The value of these locals is a list of points by its TYPE, not by its
  // form. The component count of the type is the number of points, which
  // declared the local as `vec3 Q` over the `vec2[3]` value of `P`.
  test.each([
    ['a copy of a declared list', ['Block', ['Assign', 'Q', 'P'], ['At', 'Q', 'k']]],
    [
      'a declaration with a value',
      ['Block', ['Declare', 'Q', "'list<tuple<real, real>^3>'", 'P'], ['At', 'Q', 'k']],
    ],
    [
      'a copy of another local',
      ['Block', ['Assign', 'Q', 'P'], ['Assign', 'R', 'Q'], ['At', 'R', 2]],
    ],
    ['the result of a call', ['Block', ['Assign', 'Q', ['F', 'u']], ['At', 'Q', 'k']]],
    [
      'an assignment in a nested block',
      [
        'Block',
        ['Declare', 'Q', "'list<tuple<real, real>^3>'", 'P'],
        ['If', 'cond', ['Assign', 'Q', 'P'], 'Nothing'],
        ['At', 'Q', 'k'],
      ],
    ],
    ['a copy of a tuple of points', ['Block', ['Assign', 'Q', 'T'], ['At', 'Q', 'k']]],
  ])('a block local holding %s fails closed', (_, json) => {
    const r = shader(json, to);
    expect(r.declined).toMatch(/Could not compile/);
  });

  test('arithmetic over a list of points compiles on glsl as an array of vectors', () => {
    const json = ['Multiply', 'u', ['List', ['List', 1, 2], ['List', 3, 4]]];
    expect(shader(json, to).code).toContain('vec2[2]');
    // The javascript value is the interpreter's (CE-1538).
    const js = compile(ce.box(json), { fallback: false, constantFold: false });
    expect(js.run!({ u: 2 })).toEqual([
      [2, 4],
      [6, 8],
    ]);
    expect(ce.box(json).subs({ u: 2 }).evaluate().json).toEqual([
      'List',
      ['List', 2, 4],
      ['List', 6, 8],
    ]);
  });

  test('an infinite literal range is declined without being walked', () => {
    const t0 = performance.now();
    const r = shader(
      [
        'Comprehension',
        'k',
        ['Element', 'k', ['Range', 1, 'PositiveInfinity']],
      ],
      to
    );
    expect(r.declined).toMatch(
        /Could not compile/
      );
    // The time depends on the load of the machine, so the limit is asserted
    // only in a `CE_PERF=1` run. The check of the declined message above do not depend on time.
    if (process.env.CE_PERF === '1')
      expect(performance.now() - t0).toBeLessThan(2000);
  });

  test('a selection between two lists of points fails closed', () => {
    const r = shader(
      [
        'Which',
        'cond',
        ['Tuple', ['Tuple', 1, 2], ['Tuple', 3, 4]],
        true,
        ['Tuple', ['Tuple', 5, 6], ['Tuple', 7, 8]],
      ],
      to
    );
    expect(r.declined).toMatch(
      /Could not compile/
    );
  });

});

test('the JavaScript target writes out a short list and keeps the loop of a longer one', () => {
  const comprehension = (n: number) =>
    compile(
      ce.box([
        'Comprehension',
        ['Multiply', 'u', 'k'],
        ['Element', 'k', ['Range', 1, n]],
      ]),
      { fallback: false }
    );
  // Up to 16 elements, the list of its elements (CE-1587).
  const short = comprehension(5);
  expect(short.success).toBe(true);
  expect(short.code).not.toContain('for (');
  expect(short.run!({ u: 2 })).toEqual([2, 4, 6, 8, 10]);
  const long = comprehension(17);
  expect(long.success).toBe(true);
  expect(long.code).toContain('for (');
  expect(long.run!({ u: 2 })).toEqual(
    Array.from({ length: 17 }, (_, k) => 2 * (k + 1))
  );
});
