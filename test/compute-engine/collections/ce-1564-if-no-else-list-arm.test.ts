/**
 * CE-1564: an `If` with no else whose arm is a flat list of numbers or a
 * list of points (a Desmos restriction of a list of curves, `f(x) {0 < x}`).
 * Where the condition holds, the value is the arm, as in the interpreter.
 * Where it does not, the interpreter gives `Missing` and the compiled value
 * is the list of NaN (of points of NaN) of the length of the arm, the
 * absent value of each element (`docs/COMPILATION-MODEL.md`, "Caveats of
 * compiled code"). A length that is made in the arm is not visible in the
 * other arm, and declines. A `Which` of one clause and no `True` clause
 * (`{0 < x: L}`) is the same restriction (CE-3218).
 */

import { compile } from '../../../src/compile';
import { ComputeEngine } from '../../../src/compute-engine';

const ce = new ComputeEngine();
ce.declare('x', 'real');
ce.declare('L', 'list<real>');
ce.declare('K', 'list<real>');
ce.declare('j', 'integer');
ce.declare('P', 'list<tuple<real, real>>');
ce.declare('V', 'list<real^3>');

const OPTIONS = { fallback: false } as const;
const box = (json: unknown) => ce.box(json as never);
const js = (json: unknown) => compile(box(json), OPTIONS);

/** The message of a compilation that throws, or `undefined`. */
function failure(f: () => unknown): string | undefined {
  try {
    f();
  } catch (x) {
    return (x as { diagnostic?: { message: string } }).diagnostic?.message;
  }
  return undefined;
}

const positive = ['Less', 0, 'x'];

describe('CE-1564: If with no else of a list arm on JavaScript', () => {
  test('a list of curves restricted to x > 0', () => {
    const json = ['If', positive, ['Multiply', 'x', 'L']];
    const r = js(json);
    expect(r.success).toBe(true);
    expect(r.run!({ x: 2, L: [1, 2] } as never)).toEqual([2, 4]);
    expect(
      ce.withValues({ x: 2, L: ce.box(['List', 1, 2]) } as never, () =>
        box(json).evaluate().toString()
      )
    ).toBe('[2,4]');
    expect(r.run!({ x: -2, L: [1, 2, 3] } as never)).toEqual([NaN, NaN, NaN]);
  });

  test('a list of stated length', () => {
    const r = js(['If', positive, ['List', 'x', 2, 3]]);
    expect(r.run!({ x: 2 } as never)).toEqual([2, 2, 3]);
    expect(r.run!({ x: -2 } as never)).toEqual([NaN, NaN, NaN]);
  });

  test('a list of points', () => {
    const r = js(['If', positive, 'P']);
    expect(
      r.run!({
        x: 1,
        P: [
          [1, 2],
          [3, 4],
        ],
      } as never)
    ).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(
      r.run!({
        x: -1,
        P: [
          [1, 2],
          [3, 4],
        ],
      } as never)
    ).toEqual([
      [NaN, NaN],
      [NaN, NaN],
    ]);
  });

  test('a nested If with no else', () => {
    const r = js(['If', positive, ['If', ['Less', 1, 'x'], 'L']]);
    expect(r.run!({ x: 2, L: [1, 2] } as never)).toEqual([1, 2]);
    expect(r.run!({ x: 0.5, L: [1, 2] } as never)).toEqual([NaN, NaN]);
    expect(r.run!({ x: -1, L: [1, 2] } as never)).toEqual([NaN, NaN]);
  });

  test('an arm of a result Which, and the last expression of a Block', () => {
    const which = js([
      'Which',
      positive,
      ['If', ['Less', 1, 'x'], 'L'],
      'True',
      ['List', 7, 8],
    ]);
    expect(which.run!({ x: 0.5, L: [1, 2] } as never)).toEqual([NaN, NaN]);
    expect(which.run!({ x: -1, L: [1, 2] } as never)).toEqual([7, 8]);
    const block = js(['Block', ['If', positive, 'L']]);
    expect(block.run!({ x: -1, L: [1, 2] } as never)).toEqual([NaN, NaN]);
  });

  // The interpreter's value is `Missing`: an operator that reads it as
  // absent would see a present list of NaN. The readers that cannot tell
  // the two apart are in `ce-1606-if-no-else-list-arm-readers.test.ts`.
  test.each([
    ['IsMissing', ['IsMissing', ['If', positive, 'L']]],
    ['Coalesce', ['Coalesce', ['If', positive, 'L'], ['List', 7]]],
    ['AssertPresent', ['AssertPresent', ['If', positive, 'L']]],
    ['Length', ['Length', ['If', positive, 'L']]],
    ['Rest', ['Rest', ['If', positive, 'L']]],
  ])('the value read by %s declines', (_, json) => {
    expect(failure(() => js(json))).toMatch(
      /an `If` with no else of a list arm whose value is read by other than `At`, `First`, `Last`, a point coordinate, an arithmetic operator or a reduction/
    );
  });

  test('one boxed restriction read by IsMissing and returned declines', () => {
    const r = box(['If', positive, 'L']);
    const e = ce.function('If', [
      ce.function('IsMissing', [r]),
      box(['List', 7, 8]),
      r,
    ]);
    expect(failure(() => compile(e, OPTIONS))).toMatch(
      /an `If` with no else of a list arm whose value is read by other than `At`, `First`, `Last`, a point coordinate, an arithmetic operator or a reduction/
    );
  });

  test('a shared graph of conditionals is walked once per node', () => {
    let e = box(['If', positive, 'L']);
    for (let i = 0; i < 40; i++)
      e = ce.function('If', [box(['Less', i, 'x']), e, e]);
    const start = Date.now();
    failure(() => compile(e, OPTIONS));
    expect(Date.now() - start).toBeLessThan(10_000);
  });

  test('a length made in the arm declines', () => {
    expect(
      failure(() => js(['If', positive, ['Range', 1, ['Floor', 'x']]]))
    ).toMatch(
      /an `If` with no else whose list arm has a length made in the arm/
    );
  });

  // CE-3218: a `Which` of one clause (the LaTeX of a Desmos restriction,
  // `{0 < x: L}`) is an `If` with no else.
  test('a Which of one clause and no True clause', () => {
    const list = js(['Which', positive, ['Multiply', 2, 'L']]);
    expect(list.run!({ x: 1, L: [1, 2] } as never)).toEqual([2, 4]);
    expect(list.run!({ x: -1, L: [1, 2] } as never)).toEqual([NaN, NaN]);
    const points = js(['Which', positive, 'P']);
    expect(points.run!({ x: -1, P: [[1, 2]] } as never)).toEqual([[NaN, NaN]]);
    const sum = js(['Sum', ['Which', positive, 'L']]);
    expect(sum.run!({ x: 1, L: [1, 2] } as never)).toBe(3);
  });

  // Tycho Farm, cw86: each coordinate is compiled separately.
  test.each([
    ['PointX', [3, 4], 3],
    ['PointY', [3, 4], 4],
    ['PointZ', [3, 4, 5], 5],
  ] as const)('%s of a restricted point', (op, coords, expected) => {
    const point = ['Which', ['Less', 1.8, 'x', 3.4], ['PointList', ...coords]];
    const r = js([op, point]);
    expect(r.run!({ x: 2 } as never)).toBe(expected);
    expect(r.run!({ x: 1.8 } as never)).toBeNaN();
    expect(r.run!({ x: 3.4 } as never)).toBeNaN();
  });

  test.each(['If', 'Which'])('%s checks uses of the coordinate list', (op) => {
    const xs = ['PointX', [op, positive, 'P']];
    const r = js(xs);
    const P = [
      [1, 2],
      [3, 4],
    ];
    expect(r.run!({ x: 1, P } as never)).toEqual([1, 3]);
    expect(r.run!({ x: -1, P } as never)).toEqual([NaN, NaN]);
    for (const reader of ['Length', 'IsMissing'])
      expect(failure(() => js([reader, xs]))).toMatch(/whose value is read/);
  });

  test.each([
    ['IsMissing', ['IsMissing', ['Which', positive, 'L']]],
    ['Coalesce', ['Coalesce', ['Which', positive, 'L'], ['List', 7]]],
    ['Length', ['Length', ['Which', positive, 'L']]],
    ['Rest', ['Rest', ['Which', positive, 'L']]],
  ])('a Which of one clause read by %s declines', (_, json) => {
    expect(failure(() => js(json))).toMatch(
      /a `Which` of one clause and no `True` clause, of a list or tuple arm, whose value is read by other than/
    );
  });

  test('an If can reuse the length of an input in a broadcast', () => {
    const { run } = js(['If', positive, ['Add', 'L', 'K']]);
    expect(run!({ x: 1, L: [1, 2], K: [3, 4] } as never)).toEqual([4, 6]);
    expect(run!({ x: 0, L: [], K: [] } as never)).toEqual([]);
  });

  test('a Tycho restriction checks broadcast lengths only when selected', () => {
    const engine = new ComputeEngine();
    for (const name of ['l_cam', 'R_u']) engine.declare(name, 'real');
    for (const name of ['v_rr', 'v_aa', 'v_cx'])
      engine.declare(name, 'list<real>');
    engine.declare('v_i', 'list<integer>');
    const expr = engine.box([
      'Which',
      ['Less', 7.6, 'l_cam'],
      [
        'Multiply',
        'R_u',
        [
          'Add',
          ['Multiply', 'v_rr', ['Cos', 'v_aa']],
          ['At', 'v_cx', 'v_i'],
        ],
      ],
    ]);
    const { run } = compile(expr, OPTIONS);
    const inputs = {
      l_cam: 8,
      R_u: 2,
      v_rr: [1, 2],
      v_aa: [0, 0],
      v_cx: [3, 4, 5],
      v_i: [3, 1],
    };
    expect(run!(inputs as never)).toEqual([12, 10]);
    expect(run!({ ...inputs, l_cam: 7.6 } as never)).toEqual([NaN, NaN]);
    expect(() => run!({ ...inputs, v_aa: [0] } as never)).toThrow(
      /incompatible-dimensions/
    );
    expect(() =>
      run!({ ...inputs, v_aa: [0], l_cam: 7 } as never)
    ).not.toThrow();
  });

  test('a Which of one clause whose arm has a length made in the arm', () => {
    expect(
      failure(() => js(['Which', positive, ['Range', 1, ['Floor', 'x']]]))
    ).toMatch(
      /a `Which` of one clause and no `True` clause whose list arm has a length made in the arm/
    );
  });

  test('a Which of two clauses and no True clause still declines', () => {
    expect(
      failure(() => js(['Which', positive, 'L', ['Less', 1, 'x'], 'L']))
    ).toMatch(/arms of two types/);
  });
});

describe('CE-1564: If with no else of a list arm on GLSL', () => {
  test('a list of stated length: the else is a vector of NaN', () => {
    const r = compile(box(['If', positive, 'V']), { ...OPTIONS, to: 'glsl' });
    expect(r.success).toBe(true);
    expect(r.code).toMatch(/v\d+ = V;/);
    expect(r.code).toMatch(
      /= vec3\(uintBitsToFloat\(0x7fc00000u\), uintBitsToFloat\(0x7fc00000u\), uintBitsToFloat\(0x7fc00000u\)\);/
    );
  });

  test('a Which of one clause: the else is a vector of NaN (CE-3218)', () => {
    const r = compile(box(['Which', positive, 'V']), {
      ...OPTIONS,
      to: 'glsl',
    });
    expect(r.success).toBe(true);
    expect(r.code).toMatch(
      /= vec3\(uintBitsToFloat\(0x7fc00000u\), uintBitsToFloat\(0x7fc00000u\), uintBitsToFloat\(0x7fc00000u\)\);/
    );
  });
});

describe('JavaScript reads of restricted lists', () => {
  const restricted = ['Which', positive, ['Multiply', 'L', ['Cos', 'K']]];
  const inputs = { x: 1, L: [2, 3, 4], K: [0, 0, 0] };

  test.each(['If', 'Which'])('%s accepts a range on either side', (op) => {
    const range = ['Range', 1, 'j'];
    for (const args of [
      [range, 'L'],
      ['L', range],
    ]) {
      const { run } = js([op, positive, ['Multiply', ...args]]);
      expect(run!({ ...inputs, j: 3 } as never)).toEqual([2, 6, 12]);
      expect(run!({ ...inputs, j: 2, x: 0 } as never)).toEqual([NaN, NaN, NaN]);
      expect(() => run!({ ...inputs, j: 2 } as never)).toThrow(
        /incompatible-dimensions/
      );
    }
  });

  test('a positive unit step gives the input length even for an empty list', () => {
    const indices = ['Which', positive, ['Range', 1, ['Length', 'L'], 1]];
    const { run } = js(indices);
    expect(run!(inputs as never)).toEqual([1, 2, 3]);
    expect(run!({ ...inputs, x: 0 } as never)).toEqual([NaN, NaN, NaN]);
    expect(run!({ ...inputs, L: [] } as never)).toEqual([]);
    expect(js(['First', indices]).run!(inputs as never)).toBe(1);
    expect(js(['Sum', indices]).run!(inputs as never)).toBe(6);
    expect(js(['Range', 1, ['Length', 'L']]).run!({ L: [] } as never)).toEqual([
      1, 0,
    ]);
  });

  test('a scalar index computes a single element and keeps the length check', () => {
    const { code, run } = js(['At', restricted, 'j']);
    expect(code).not.toMatch(/new Array|for \(/);
    expect(run!({ ...inputs, j: 2 } as never)).toBe(3);
    expect(run!({ ...inputs, j: -1 } as never)).toBe(4);
    for (const j of [0, -4, 4])
      expect(run!({ ...inputs, j } as never)).toBeNaN();
    expect(run!({ ...inputs, j: 1, K: [], x: 0 } as never)).toBeNaN();
    expect(() => run!({ ...inputs, j: 1, K: [] } as never)).toThrow(
      /incompatible-dimensions/
    );
  });

  test('a unary operation reads the selected element of either list', () => {
    const expr = ['If', positive, ['Cos', 'L'], ['Sin', 'K']];
    const { code, run } = js(['At', expr, -1]);
    expect(code).not.toMatch(/new Array|for \(/);
    expect(run!(inputs as never)).toBe(Math.cos(4));
    expect(run!({ ...inputs, x: 0, K: [1] } as never)).toBe(Math.sin(1));
    expect(run!({ ...inputs, x: 0, K: [] } as never)).toBeNaN();
  });

  test('a varying index leaves an invariant sort outside the loop', () => {
    const expr = ['If', positive, ['Multiply', 2, 'L'], ['Sort', 'L']];
    const { code } = js(['Sum', ['At', expr, 'i'], ['Limits', 'i', 1, 1000]]);
    expect(code).toContain('_sort(');
    expect(code.lastIndexOf('for (')).toBeGreaterThan(code.indexOf('_sort('));
  });

  test('an effectful list keeps every draw before the next one', () => {
    const draws = ['Map', ['Function', ['Random'], 'z'], 'L'];
    const seeded = (list: unknown) =>
      js(['WithRandomSeed', 123, ['List', ['First', list], ['Random']]]);
    expect(seeded(['Which', positive, draws]).run!(inputs as never)).toEqual(
      seeded(draws).run!(inputs as never)
    );
  });

  test('two reductions of one list share its element computation', () => {
    const { code, run } = js(['Add', ['Sum', restricted], ['Max', restricted]]);
    expect(code.match(/Math\.cos\(/g)).toHaveLength(1);
    expect(run!(inputs as never)).toBe(13);
  });

  test.each([
    ['First', 2, NaN],
    ['Last', 4, NaN],
    ['Sum', 9, 0],
    ['Product', 24, 1],
    ['Min', 2, NaN],
    ['Max', 4, NaN],
  ])('%s reads the selected arm without an array', (op, value, empty) => {
    const { code, run } = js([op, restricted]);
    expect(code).not.toContain('new Array');
    expect(run!(inputs as never)).toBe(value);
    expect(run!({ ...inputs, x: 0 } as never)).toBeNaN();
    expect(run!({ ...inputs, L: [], K: [] } as never)).toBe(empty);
  });
});
