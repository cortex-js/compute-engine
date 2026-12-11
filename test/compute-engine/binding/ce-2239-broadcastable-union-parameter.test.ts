/**
 * A call of a user function at a parameter declared `broadcastable<A | B>`
 * (`number | tuple`), and of a list of points at a parameter declared
 * `broadcastable<T>` where `T` holds a point (`unknown`, `any`, a union with
 * a tuple arm) (CE-2239). The argument of each call gives the shape of the
 * parameter when it is settled and is an arm of the union: one function per
 * shape, no test of a shape (`docs/COMPILATION-MODEL.md`, R4). A list maps,
 * one element per call, as the interpreter maps it (P3).
 *
 * Each case checks the interpreter's value and the value of the code on
 * JavaScript, or a decline.
 */

import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compile';

type Json = unknown;

const typed = (name: string, t: string) => ['Typed', name, `'${t}'`];
const NT = 'broadcastable<number | tuple>';

const INPUTS = {
  t: 4,
  n: 3,
  L: [1, 2, 3],
  P: [
    [1, 2],
    [3, 4],
  ],
  Q: [5, 6],
};

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('t', 'real');
  ce.declare('n', 'integer');
  ce.declare('L', 'list<real>');
  ce.declare('P', 'list<tuple<real, real>>');
  ce.declare('Q', 'tuple<real, real>');
  // The midpoint of two numbers or of two points.
  ce.assign(
    'm',
    ce.box([
      'Function',
      ['Divide', ['Add', 'a', 'b'], 2],
      typed('a', NT),
      typed('b', NT),
    ] as never)
  );
  ce.assign(
    'f',
    ce.box([
      'Function',
      ['Negate', 'p'],
      typed('p', 'broadcastable<unknown>'),
    ] as never)
  );
  ce.assign(
    'g',
    ce.box([
      'Function',
      ['At', 'p', 1],
      typed('p', 'broadcastable<any>'),
    ] as never)
  );
  ce.assign(
    'k',
    ce.box([
      'Function',
      ['Multiply', 'p', 3],
      typed('p', 'broadcastable<real | tuple<real, real>>'),
    ] as never)
  );
  return ce;
}

/** The interpreter's value of `expr` at `INPUTS`. */
function interpreted(ce: ComputeEngine, expr: Json): string {
  const subs: Record<string, unknown> = {
    t: INPUTS.t,
    n: INPUTS.n,
    L: ce.box(['List', ...INPUTS.L]),
    P: ce.box(['List', ...INPUTS.P.map((p) => ['Tuple', ...p])] as never),
    Q: ce.box(['Tuple', ...INPUTS.Q]),
  };
  return ce
    .box(expr as never)
    .subs(subs as never)
    .evaluate()
    .toString();
}

describe('CE-2239: a broadcastable parameter of a union of shapes', () => {
  test.each<[string, Json, string, unknown]>([
    // The first witness: a number at `number | tuple`.
    ['m(t, 2)', ['m', 't', 2], '3', 3],
    ['m(n, n)', ['m', 'n', 'n'], '3', 3],
    ['m(Q, Q)', ['m', 'Q', 'Q'], '(5, 6)', [5, 6]],
    // A scalar call and a point call of one function: one function each.
    [
      '(m(t, 2), m(Q, Q))',
      ['Tuple', ['m', 't', 2], ['m', 'Q', 'Q']],
      '(3, (5, 6))',
      [3, [5, 6]],
    ],
    // A list maps, one element per call.
    ['m(L, L)', ['m', 'L', 'L'], '[1,2,3]', [1, 2, 3]],
    ['m(P, P)', ['m', 'P', 'P'], '[(1, 2),(3, 4)]', INPUTS.P],
    // The second witness: a list of points at `broadcastable<unknown>`.
    [
      'f(P)',
      ['f', 'P'],
      '[(-1, -2),(-3, -4)]',
      [
        [-1, -2],
        [-3, -4],
      ],
    ],
    // One point per call: the first component of each point.
    ['g(P) at broadcastable<any>', ['g', 'P'], '[1,3]', [1, 3]],
    ['k(t)', ['k', 't'], '12', 12],
    ['k(L)', ['k', 'L'], '[3,6,9]', [3, 6, 9]],
    [
      'k(P)',
      ['k', 'P'],
      '[(3, 6),(9, 12)]',
      [
        [3, 6],
        [9, 12],
      ],
    ],
  ])('%s compiles', (_, expr, value, js) => {
    const ce = engine();
    expect(interpreted(ce, expr)).toBe(value);
    const r = compile(ce.box(expr as never), {
      to: 'javascript',
      fallback: false,
    });
    expect(r.run(INPUTS as never)).toEqual(js);
  });

  test('a number at m on GLSL compiles', () => {
    const ce = engine();
    expect(
      compile(ce.box(['m', 't', 2] as never), { to: 'glsl', fallback: false })
        .success
    ).toBe(true);
  });

  // A number beside a point: the interpreter gives an `incompatible-type`
  // error, and the compilation declines.
  test('m(t, Q) declines', () => {
    const ce = engine();
    expect(interpreted(ce, ['m', 't', 'Q'])).toMatch(/incompatible-type/);
    expect(() =>
      compile(ce.box(['m', 't', 'Q'] as never), {
        to: 'javascript',
        fallback: false,
      })
    ).toThrow(/Could not compile/);
  });

  // A point that is not an arm of the union: the interpreter gives an
  // `incompatible-type` error, and the compilation declines, for one point
  // and for a list of points.
  test.each<[string, Json, RegExp]>([
    ['w(Q)', ['w', 'Q'], /a sub-expression of the static type error/],
    ['w(P)', ['w', 'P'], /does not prove/],
  ])('%s at number | tuple<real, real, real> declines', (_, expr, reason) => {
    const ce = engine();
    ce.assign(
      'w',
      ce.box([
        'Function',
        ['At', 'p', 1],
        typed('p', 'broadcastable<number | tuple<real, real, real>>'),
      ] as never)
    );
    expect(interpreted(ce, expr)).toMatch(/incompatible-type/);
    expect(() =>
      compile(ce.box(expr as never), { to: 'javascript', fallback: false })
    ).toThrow(reason);
  });

  // Without `broadcastable`, the argument of each call settles a declared
  // union of shapes (R4; CE-2544): one function per type of argument.
  test('a parameter declared number | tuple', () => {
    const ce = engine();
    ce.assign(
      'h',
      ce.box([
        'Function',
        ['Multiply', 'p', 2],
        typed('p', 'number | tuple'),
      ] as never)
    );
    expect(interpreted(ce, ['h', 't'])).toBe('8');
    expect(interpreted(ce, ['h', 'Q'])).toBe('(10, 12)');
    const run = (expr: Json, to = 'javascript') =>
      compile(ce.box(expr as never), { to, fallback: false }).run!(
        INPUTS as never
      );
    expect(run(['h', 't'])).toBe(8);
    expect(run(['h', 'Q'])).toEqual([10, 12]);
    expect(run(['Tuple', ['h', 't'], ['h', 'Q']])).toEqual([8, [10, 12]]);
    // An argument that proves no arm of the union, and the other targets.
    ce.declare('z', 'complex');
    expect(() => run(['h', 'z'])).toThrow(/not a scalar \(`number \| tuple`\)/);
    expect(() => run(['h', 't'], 'glsl')).toThrow(
      /not a scalar \(`number \| tuple`\)/
    );
  });
});
