/**
 * CE-2000: a call of a built-in function member of a colour (`matches`,
 * `update`) on a parameter with no type compiles to JavaScript in the
 * function lowered for a colour argument. With no type, `c.matches(d, 0.02)`
 * is `Apply(Field(c, "matches"), d, 0.02)`, and `c.update({…})` is
 * `MemberCall(c, "update", {…})` where a protocol has a member `update`
 * (CE-1956): both are the library operator of the member on a colour
 * (`colorMemberCall()` of `lower.ts`), as the interpreter gives them.
 *
 * Each program is compiled and run, and its value is compared with the
 * interpreter's.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

const KERNELS = `
let ink = c => if c.matches(rgb(1, 0, 0), 0.02) { rgb(0, 0, 0) } else { c }
let faded = c => c.update({alpha -> 0.5})
let greened = c => c.update({g -> 0.25})
function hit(c) -> real { if c.matches(rgb(1, 0, 0), 0.1) { 1 } else { 0 } }
`;

/** A protocol with a member `update`: an untyped `c.update(…)` keeps the
 *  head `MemberCall`. */
const PROTOCOL = `
protocol Updatable { function update(self: Self, changes: dictionary) -> Self }
type Box = tuple<w: real> is Updatable {
  function update(self: Box, changes: dictionary) -> Box { self }
}
let box = Box(1)
let touch = g => g.update({w -> 2})
`;

function run(
  prelude: string,
  program: string,
  t: number
): { compiled?: number; error?: string; expected: number } {
  const ce = new ComputeEngine();
  const diags = [
    ...executeEpsil(ce, prelude).diagnostics,
    ...executeEpsil(ce, `let frame = (t: real) => ${program}`).diagnostics,
  ].filter((d) => d.severity === 'error');
  if (diags.length > 0) throw new Error(diags.map((d) => d.message).join('; '));
  const expected = ce.expr(['frame', t]).evaluate().re;
  try {
    const r = compile(ce.expr('frame').evaluate(), {
      to: 'javascript',
      fallback: false,
    } as any) as any;
    return { compiled: r.run(t), expected };
  } catch (e) {
    return { error: (e as Error).message.split('\n')[0], expected };
  }
}

function same(prelude: string, program: string, ts = [0.5, 1]) {
  for (const t of ts) {
    const r = run(prelude, program, t);
    expect(r.error).toBeUndefined();
    expect(r.compiled).toBeCloseTo(r.expected, 9);
  }
}

describe.each([
  ['no protocol member update', KERNELS],
  ['a protocol member update', KERNELS + PROTOCOL],
])('CE-2000: a colour member on a parameter with no type (%s)', (_, prelude) => {
  test('matches, both branches', () => {
    same(prelude, 'asRgb(ink(rgb(t, 0, 0))).r');
    same(prelude, 'hit(rgb(t, 0, 0))');
  });
  test('update of the alpha and of a channel', () => {
    same(prelude, 'faded(rgb(t, 0, 0)).alpha');
    same(prelude, 'asRgb(greened(rgb(t, 0, 0))).g + asRgb(greened(rgb(t, 0, 0))).r');
  });
  test('one function for each colour space of the argument', () => {
    same(prelude, 'hit(rgb(t, 0, 0)) + hit(oklch(0.5, 0.1, 30 * t))');
    same(
      prelude,
      'asRgb(greened(rgb(t, 0, 0))).g + asRgb(greened(hsl(120 * t, 0.5, 0.5))).b'
    );
  });
});

describe('CE-2000: other receivers still decline', () => {
  test('a member call of a record with no static type', () => {
    // The interpreter calls the protocol member; the compiler declines.
    const r = run(KERNELS + PROTOCOL, 'touch(box).w', 1);
    expect(r.error).toContain('not a colour');
  });
  test('a colour member of a value that is not a colour', () => {
    const r = run(KERNELS, 'hit((t, 0, 0))', 1);
    expect(r.error).toBeDefined();
  });
});
