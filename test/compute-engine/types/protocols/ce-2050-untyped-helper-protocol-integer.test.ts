/**
 * CE-2050: a parameter of no stated type that is given an integer keeps
 * the integer lane on JavaScript (`heldOf()` of `lower-functions.ts`), so
 * that a helper with untyped parameters can give it to a protocol member
 * whose parameter is `integer`. An integer computed from it (`x + 1`), of
 * the static type `number`, proves `integer` when `provenInteger()` of
 * `lower-context.ts` proves it; the integer lane alone does not.
 *
 * CE-2094: a minimum or a maximum of proven integers is a proven integer,
 * so a pixel function that clamps a coordinate (`min(x, 63)`,
 * `max(x - 1, 0)`) compiles.
 *
 * CE-2076: a remainder (`%`, `Mod`, `Remainder`) of a proven integer by an
 * integer constant that is not 0 is a proven integer, so a pixel function
 * that wraps a coordinate (`(x + 1) % 64`) compiles.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

const PRELUDE = `
protocol GridOps { function get(self: Self, x: integer, y: integer) -> integer }
type Grid = tuple<w: integer> is GridOps {
  function get(self: Grid, x: integer, y: integer) -> integer { self.w * y + x }
}
let grid = Grid(10)
`;

/** Compiles `frame` of the program to JavaScript, with no fallback. */
function compiled(program: string): {
  ce: ComputeEngine;
  result: ReturnType<typeof compile>;
} {
  const ce = new ComputeEngine();
  const r = executeEpsil(ce, PRELUDE + program);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const frame = ce.expr('frame').evaluate();
  return { ce, result: compile(frame as never, { fallback: false } as never) };
}

function interpreted(ce: ComputeEngine, args: number[]): number {
  return Number(
    ce
      .function('Apply', [ce.expr('frame'), ...args.map((x) => ce.number(x))])
      .evaluate().re
  );
}

describe('CE-2050: an untyped helper that calls a protocol member with integer parameters', () => {
  test.each([
    ['a function literal (the witness)', 'let at = (x, y) => grid.get(x, y)'],
    ['a function', 'function at(x, y) { grid.get(x, y) }'],
    [
      'an integer computed from the parameters',
      'let at = (x, y) => grid.get(x + 1, 2 * y - 1)',
    ],
    [
      'through a second untyped helper',
      'let inner = (x, y) => grid.get(x, y)\nlet at = (x, y) => inner(x - 1, y)',
    ],
  ])('%s compiles and gives the interpreter value', (_, helper) => {
    const { ce, result } = compiled(
      `${helper}\nlet frame = (x: integer, y: integer) => at(x, y)`
    );
    expect(result.success).toBe(true);
    for (const [x, y] of [
      [3, 2],
      [0, 0],
      [-4, 7],
    ])
      expect(result.run!(x, y)).toBe(interpreted(ce, [x, y]));
  });

  test('a helper called with an integer and with a real has one function per lane', () => {
    const { ce, result } = compiled(
      `let scale = (x) => x * 2
let at = (x, y) => grid.get(x, y)
let frame = (x: integer, t: real) => at(x, 1) + scale(x) + scale(t)`
    );
    expect(result.success).toBe(true);
    expect(result.run!(3, 0.25)).toBe(interpreted(ce, [3, 0.25]));
  });

  test('a real given to the untyped helper still declines', () => {
    // The interpreter gives an error for `t = 1.5`: a real does not prove
    // the integer parameter of the member.
    expect(() =>
      compiled(
        `let at = (x, y) => grid.get(x, y)\nlet frame = (t: real) => at(t, 1)`
      )
    ).toThrow(/does not prove `integer`/);
  });

  // `floor(ln(t))` is on the integer lane, and is `-Infinity` at `t = 0`,
  // where the interpreter gives `-oo`: the lane alone proves no integer.
  test.each([
    [
      'given to the member',
      'let frame = (t: real) => grid.get(floor(ln(t)), 1)',
    ],
    ['plus one', 'let frame = (t: real) => grid.get(floor(ln(t)) + 1, 1)'],
    [
      'through the untyped helper',
      'let at = (x, y) => grid.get(x, y)\nlet frame = (t: real) => at(floor(ln(t)), 1)',
    ],
  ])('a floor of a real %s still declines', (_, program) => {
    expect(() => compiled(program)).toThrow(/does not prove `integer`/);
  });

  test('a type test of an untyped parameter given a floor of a real declines', () => {
    expect(() =>
      compiled(
        `let h = (x) => if x is integer { 1 } else { 2 }\nlet frame = (t: real) => h(floor(ln(t)))`
      )
    ).toThrow(/neither proves nor excludes/);
  });

  test('a quotient of the integer parameters still declines', () => {
    expect(() =>
      compiled(
        `let at = (x, y) => grid.get(x / 2, y)\nlet frame = (x: integer, y: integer) => at(x, y)`
      )
    ).toThrow(/does not prove `integer`/);
  });
});

describe('CE-2094: a clamped coordinate given to a protocol member with integer parameters', () => {
  test.each([
    ['min (the witness)', '(x, y) => grid.get(min(x, 63), y)'],
    ['max', '(x, y) => grid.get(max(x - 1, 0), y)'],
    [
      'min of max, both coordinates',
      '(x, y) => grid.get(min(max(x - 1, 0), 63), max(min(y + 1, 63), 0))',
    ],
    ['min of three', '(x, y) => grid.get(min(x, 63, y + 5), y)'],
  ])('%s compiles and gives the interpreter value', (_, kernel) => {
    const { ce, result } = compiled(
      `let kernel = ${kernel}\nlet frame = (x: integer, y: integer) => kernel(x, y)`
    );
    expect(result.success).toBe(true);
    for (const [x, y] of [
      [3, 2],
      [0, 0],
      [70, 63],
      [-4, 7],
    ])
      expect(result.run!(x, y)).toBe(interpreted(ce, [x, y]));
  });

  test('a minimum with a real still declines', () => {
    expect(() =>
      compiled(
        `let kernel = (x, t) => grid.get(min(x, t), 1)\nlet frame = (x: integer, t: real) => kernel(x, t)`
      )
    ).toThrow(/does not prove `integer`/);
  });

  // `floor(ln(t))` is on the integer lane, and is `-Infinity` at `t = 0`,
  // where the interpreter gives `-oo`: a minimum with it proves no integer.
  test('a minimum with a floor of a real still declines', () => {
    expect(() =>
      compiled('let frame = (t: real) => grid.get(min(floor(ln(t)), 63), 1)')
    ).toThrow(/does not prove `integer`/);
  });
});

describe('CE-2076: a wrapped coordinate given to a protocol member with integer parameters', () => {
  test.each([
    ['% of a sum (the witness)', '(x, y) => grid.get((x + 1) % 4, y)'],
    ['% of the parameter', '(x, y) => grid.get(x % 4, y)'],
    ['% by a negative constant', '(x, y) => grid.get((x - 2) % -3, y)'],
    ['Remainder', '(x, y) => grid.get(Remainder(x - 2, 3), y)'],
    [
      '% by a declared constant, both coordinates',
      '(x, y) => grid.get((x + n) % n, (y - 1 + n) % n)',
    ],
  ])('%s compiles and gives the interpreter value', (_, kernel) => {
    const { ce, result } = compiled(
      `let n = 4\nlet kernel = ${kernel}\nlet frame = (x: integer, y: integer) => kernel(x, y)`
    );
    expect(result.success).toBe(true);
    for (const [x, y] of [
      [3, 2],
      [0, 0],
      [70, 63],
      [-4, 7],
      [-9, -5],
    ])
      expect(result.run!(x, y)).toBe(interpreted(ce, [x, y]));
  });

  // The interpreter's value of a remainder by 0 is `NaN`, and a divisor
  // that is not a constant can be 0.
  test.each([
    ['by 0', '(x, y) => grid.get((x + 1) % (4 - 4), y)'],
    ['by a parameter', '(x, y) => grid.get((x + 4) % (y + 3), y)'],
  ])('a remainder %s still declines', (_, kernel) => {
    expect(() =>
      compiled(
        `let kernel = ${kernel}\nlet frame = (x: integer, y: integer) => kernel(x, y)`
      )
    ).toThrow(/does not prove `integer`/);
  });

  test('a remainder of a floor of a real still declines', () => {
    expect(() =>
      compiled('let frame = (t: real) => grid.get(floor(ln(t)) % 4, 1)')
    ).toThrow(/does not prove `integer`/);
  });
});
