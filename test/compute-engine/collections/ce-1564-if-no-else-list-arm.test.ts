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
      /an `If` with no else of a list arm whose value is read by other than `At`, `First`, `Last`, an arithmetic operator or a reduction/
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
      /an `If` with no else of a list arm whose value is read by other than `At`, `First`, `Last`, an arithmetic operator or a reduction/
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
    ce.declare('K', 'list<real>');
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
