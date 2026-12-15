/**
 * A SEEDED list draw on the interval-js compile target (Tycho item 316).
 *
 * `WithRandomSeed(s, RandomChoice(domain, k))` is how the Desmos importer
 * spells `random(k)`. What is pinned: the compilation fails closed for an
 * unseeded draw, a symbolic seed, a body that is not a bare `RandomChoice`, a
 * symbolic domain, a domain the interpreter refuses, a literal count out of
 * range, and a draw in a position that takes one interval.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { compileDiagnosticOf } from '../../../../src/compute-engine/compilation/diagnostics';

const ce = new ComputeEngine();
ce.declare('N', 'integer');

const draw = (
  seed: unknown,
  n: unknown,
  domain: unknown = ['Interval', 0, ['Open', 1]]
) => ['WithRandomSeed', seed, ['RandomChoice', domain, n]];

/** The compilation of `json` throws a decline with the code `code`, and
 *  the operator `operator` when it is given. */
function declines(json: unknown, code: string, operator?: string): void {
  let diagnostic: unknown;
  try {
    compile(ce.box(json as any), { to: 'interval-js', fallback: false });
  } catch (e) {
    diagnostic = compileDiagnosticOf(e);
  }
  expect(diagnostic).toMatchObject(operator ? { code, operator } : { code });
}

describe('Seeded RandomChoice — what still fails closed', () => {
  test('an unseeded RandomChoice', () => {
    declines(
      ['Min', ['RandomChoice', ['Interval', 0, 1], 3]],
      'outside-profile'
    );
  });

  test('a symbolic seed', () => {
    declines(['Min', draw('s', 3)], 'untyped-input');
  });

  test('a body that is not a bare RandomChoice', () => {
    declines(
      [
        'WithRandomSeed',
        1,
        ['Add', ['RandomChoice', ['Interval', 0, 1], 3], 1],
      ],
      'outside-profile'
    );
  });

  test('a symbolic domain', () => {
    ce.declare('L', 'list<real>');
    declines(['Min', draw(1, 3, 'L')], 'outside-profile', 'RandomChoice');
    declines(
      ['Min', draw(1, 3, ['Range', 1, 'N'])],
      'outside-profile',
      'RandomChoice'
    );
  });

  test('a domain the interpreter refuses', () => {
    declines(
      ['Min', draw(1, 3, ['Interval', 1, 1])],
      'outside-profile',
      'RandomChoice'
    );
    declines(['Min', draw(1, 3, ['List'])], 'outside-profile', 'RandomChoice');
  });

  test('a literal count out of range', () => {
    declines(['Min', draw(1, -3)], 'outside-profile');
  });

  test('in a position that takes one interval: the interpreter value', () => {
    // Written in place, the seeded list is its interpreter value, a
    // literal (CE-1943), and `Less` maps over it as over any list.
    const json = ['Less', draw(1, 3), 1];
    const r = compile(ce.box(json as any), { to: 'interval-js' });
    expect(r.success).toBe(true);
    expect(JSON.stringify(ce.box(json as any).evaluate().json)).toBe(
      '["List","True","True","True"]'
    );
    expect(r.run({})).toEqual(['true', 'true', 'true']);
  });
});

// Tycho's `neyret/hztlhoa5ea` and `neyret/mk7duulwxf`: a seeded list whose
// count is a slider, `random(N^2)` and `random(N)` of Desmos. The draws are
// the interpreter's (`_IA.seededChoice`), point intervals, made again when
// the count changes.
describe('a seeded list of a run-time count (CE-3042)', () => {
  const e = new ComputeEngine();
  e.declare('N', 'integer');
  for (const name of ['x', 'y', 't']) e.declare(name, 'real');
  const R = draw(626421, ['Power', 'N', 2]);
  // `R = {random(N^2) > .5: 1, -1}`, `s(x, y) = R[1 + floor(x) + N floor(y)]`
  // and `f(x) = mod(x, 1)`.
  e.declare('f', {
    type: '(real) -> real',
    value: e.box(['Function', ['Mod', 'u', 1], 'u']),
  });
  e.declare('s', {
    type: '(real, real) -> real',
    value: e.box([
      'Function',
      [
        'At',
        ['Which', ['Less', 0.5, R], 1, 'True', -1],
        ['Add', 1, ['Floor', 'a'], ['Multiply', 'N', ['Floor', 'b']]],
      ],
      'a',
      'b',
    ]),
  });
  const ROW = e.box([
    'Add',
    [
      'Abs',
      [
        'Add',
        ['Power', ['f', 'x'], 2],
        ['Power', ['f', ['Multiply', 'y', ['s', 'x', 'y']]], 2],
        -0.26,
      ],
    ],
    -0.1,
  ]);
  const options = { symbolic: ['x', 'y', 'N'], fallback: false } as const;

  /** The interpreter's value of `x` at the values `v`. */
  const at = (x: ReturnType<typeof e.box>, v: Record<string, number>) =>
    e.withValues(
      Object.fromEntries(
        Object.entries(v).map(([k, n]) => [k, e.number(n)])
      ) as never,
      () => x.N().re
    );

  const inside = (r: unknown, w: number) => {
    const b = (r as { value?: { lo: number; hi: number } }).value;
    return b !== undefined && b.lo <= w && w <= b.hi;
  };

  test('the draws of _IA.seededChoice are the interpreter draws', () => {
    const r = compile(e.box(draw(7, 'N')), {
      to: 'interval-js',
      ...options,
    });
    expect(r.code).toMatch(/_IA\.seededChoice\(7, /);
    const want = e.withValues({ N: e.number(5) } as never, () =>
      e
        .box(draw(7, 'N'))
        .evaluate()
        .ops!.map((x) => x.re)
    );
    expect(r.run({ N: 5 } as never)).toEqual(
      want.map((w) => ({ kind: 'interval', value: { lo: w, hi: w } }))
    );
    // A count outside the cap, or not one integer: `entire`.
    expect(r.run({ N: -1 } as never)).toEqual({ kind: 'entire' });
    expect(r.run({ N: { lo: 2, hi: 3 } } as never)).toEqual({
      kind: 'entire',
    });
  });

  test('a seed that is not an integer, or a real count, declines', () => {
    e.declare('M', 'real');
    for (const json of [
      ['Min', draw(0.5, 'N')],
      // A real seed whose value is an integer.
      ['Min', draw(['Multiply', 2, 3.5], 'N')],
      ['Min', draw(7, 'M')],
    ])
      expect(() =>
        compile(e.box(json), {
          to: 'interval-js',
          ...options,
          symbolic: ['x', 'y', 'N', 'M'],
        })
      ).toThrow(/a list whose length is not one number/);
  });

  test('hztlhoa5ea: the interval mode holds the interpreter value', () => {
    const js = compile(ROW, options);
    const r = compile(ROW, { to: 'interval-js', ...options });
    // In the function `s`, which the code calls.
    expect(r.preambleOnce ?? r.preamble).toMatch(/_IA\.seededChoice\(626421, /);
    const signs = new Set<number>();
    for (const N of [3, 10])
      for (let k = 0; k < 12; k++) {
        // A point of the grid of N × N cells.
        const [x, y] = [(0.37 + 0.71 * k) % N, (0.53 + 0.83 * k) % N];
        signs.add(at(e.box(['s', x, y]), { N }));
        // The interpreter computes in decimal, the box holds the value of
        // the doubles: the JavaScript value.
        const want = js.run({ x, y, N } as never) as number;
        expect(want).toBeCloseTo(at(ROW, { x, y, N }), 12);
        expect(inside(r.run({ x, y, N } as never), want)).toBe(true);
        // A box of the cell of the point holds the value at the point.
        const box = { x: { lo: x - 0.05, hi: x + 0.05 }, y, N };
        expect(inside(r.run(box as never), want)).toBe(true);
      }
    // The cells read both arms of the selection.
    expect([...signs].sort()).toEqual([-1, 1]);
  });

  test('hztlhoa5ea: GLSL declines the run-time length of R', () => {
    expect(() => compile(ROW, { to: 'glsl', ...options })).toThrow(
      /WithRandomSeed on glsl/
    );
  });

  test('mk7duulwxf: random points of a run-time count', () => {
    const angle = ['Add', 't', ['Multiply', 2, 'Pi', draw(560952, 'N')]];
    const P = [
      'Add',
      ['PointList', draw(5681, 'N'), draw(228045, 'N')],
      ['Divide', ['PointList', ['Cos', angle], ['Sin', angle]], 'N'],
    ];
    const d = [
      'Add',
      ['Power', ['Subtract', 'x', ['PointX', P]], 2],
      ['Power', ['Subtract', 'y', ['PointY', P]], 2],
    ];
    const json = e.box(['Add', ['Multiply', 20, ['Sqrt', ['Min', d]]], -7]);
    const opts = { symbolic: ['x', 'y', 'N', 't'], fallback: false } as const;
    const r = compile(json, { to: 'interval-js', ...opts });
    const values = new Set<number>();
    for (const N of [5, 20, 100]) {
      const p = { x: 0.3, y: 0.6, N, t: -1.92 };
      const want = at(json, p);
      values.add(want);
      expect(inside(r.run(p as never), want)).toBe(true);
    }
    // The list is drawn again when the count changes.
    expect(values.size).toBe(3);
  });
});
