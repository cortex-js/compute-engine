/**
 * CE-2104: on JavaScript, a parameter of no stated type whose value is a
 * real for every input has the static type `real` where an argument of a
 * protocol member is checked (`Lowering.staticType()` of `lower.ts`): a
 * positional parameter of the root function literal outside the complex
 * mode, and a parameter of a user function given a proven real. So
 * `(t) => s.rot(t / 100)` compiles as `(t: real) => s.rot(t / 100)` does,
 * and so does a helper with an untyped parameter called with a real.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

const PRELUDE = `
protocol Turns { function rot(self: Self, a: real) -> Self }
type Shape = tuple<angle: real> is Turns {
  function rot(self: Shape, a: real) -> Shape { Shape(self.angle + a) }
}
let s = Shape(0)
`;

/** Compiles `frame` of the program to JavaScript, with no fallback. */
function compiled(
  program: string,
  options: Record<string, unknown> = {}
): {
  ce: ComputeEngine;
  result: ReturnType<typeof compile>;
} {
  const ce = new ComputeEngine();
  const r = executeEpsil(ce, PRELUDE + program);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const frame = ce.expr('frame').evaluate();
  return {
    ce,
    result: compile(frame as never, { fallback: false, ...options } as never),
  };
}

function interpreted(ce: ComputeEngine, args: number[]): number {
  return Number(
    ce
      .function('Apply', [ce.expr('frame'), ...args.map((x) => ce.number(x))])
      .evaluate()
      .N().re
  );
}

const TIMES = [0, 16, 250.5, -37, 1234];

describe('CE-2104: an untyped real given to a protocol member with a real parameter', () => {
  test.each([
    ['t / 100 (the witness)', 't / 100'],
    ['sin', 'sin(t / 100)'],
    ['a product with cos', '100 * cos(t / 500)'],
    ['floor', 'floor(t / 16)'],
    ['a power', 't^2'],
    ['a remainder', 't % 360'],
    ['an if', 'if t > 5 { 1 } else { t }'],
  ])('%s compiles and gives the interpreter value', (_, argument) => {
    const { ce, result } = compiled(
      `let frame = (t) => s.rot(${argument}).angle`
    );
    expect(result.success).toBe(true);
    for (const t of TIMES)
      expect(result.run!(t)).toBeCloseTo(interpreted(ce, [t]), 12);
  });

  test.each([
    ['a function literal', 'let turn = (t) => s.rot(t / 100).angle'],
    ['a function', 'function turn(t) { s.rot(t / 100).angle }'],
    [
      'through a second untyped helper',
      'let inner = (x) => s.rot(sin(x)).angle\nlet turn = (t) => inner(t / 100)',
    ],
  ])(
    'a helper with an untyped parameter, %s, called with a real compiles',
    (_, helper) => {
      for (const frame of ['(u: real) => turn(u)', '(u) => turn(u)']) {
        const { ce, result } = compiled(`${helper}\nlet frame = ${frame}`);
        expect(result.success).toBe(true);
        for (const t of TIMES)
          expect(result.run!(t)).toBeCloseTo(interpreted(ce, [t]), 12);
      }
    }
  );

  test('a square root of the untyped parameter still declines', () => {
    // `sqrt(-4)` is complex in the interpreter, an error at `a: real`.
    expect(() => compiled('let frame = (t) => s.rot(sqrt(t)).angle')).toThrow(
      /of type `complex`, which does not prove `real`/
    );
  });

  test.each([
    // A list keeps the order of the calls.
    [
      'second',
      '[turn(u), turn(sqrt(u))]',
      /relies on a real at the parameter 1/,
    ],
    [
      'first',
      '[turn(sqrt(u)), turn(u)]',
      /of type `number`, which does not prove `real`/,
    ],
  ])(
    'a helper that relies on the real, called with a square root %s, declines',
    (_, body, message) => {
      // The function lowered for the proven real is not called with
      // `sqrt(u)`, complex in the interpreter for a negative `u`.
      expect(() =>
        compiled(
          `let turn = (t) => s.rot(t / 100).angle\nlet frame = (u: real) => ${body}`
        )
      ).toThrow(message);
    }
  );

  test('a helper that does not rely on the real takes a square root at a later call', () => {
    const { ce, result } = compiled(
      'let twice = (t) => 2 * t\nlet frame = (u: real) => s.rot(u).angle + twice(u) + twice(sqrt(u))'
    );
    expect(result.success).toBe(true);
    for (const u of [0, 2.25, 16])
      expect(result.run!(u)).toBeCloseTo(interpreted(ce, [u]), 12);
  });

  test('a helper that only passes the real to a helper that does not rely on it takes a square root at a later call', () => {
    // The proof of `x` comes from `t`: a later call that proves less
    // revokes both.
    const { ce, result } = compiled(
      'let inner = (x) => 2 * x\nlet outer = (t) => inner(t) + 1\nlet frame = (u: real) => s.rot(u).angle + outer(u) + outer(sqrt(u))'
    );
    expect(result.success).toBe(true);
    for (const u of [0, 2.25, 16])
      expect(result.run!(u)).toBeCloseTo(interpreted(ce, [u]), 12);
  });

  test('a helper that passes the real to a helper that relies on it declines at a later call with a square root', () => {
    expect(() =>
      compiled(
        'let turn = (t) => s.rot(t / 100).angle\nlet outer = (x) => turn(x)\nlet frame = (u: real) => [outer(u), outer(sqrt(u))]'
      )
    ).toThrow(/outer` of type `.*relies on a real at the parameter 1/);
  });

  test('a parameter declared number still declines', () => {
    expect(() =>
      compiled('let frame = (t: number) => s.rot(t / 100).angle')
    ).toThrow(/of type `number`, which does not prove `real`/);
  });

  test('the complex mode reads an untyped parameter as complex', () => {
    expect(() =>
      compiled('let frame = (t) => s.rot(t / 100).angle', { mode: 'complex' })
    ).toThrow(/protocol method `rot` of type `number`, which does not prove `real`/);
  });
});
