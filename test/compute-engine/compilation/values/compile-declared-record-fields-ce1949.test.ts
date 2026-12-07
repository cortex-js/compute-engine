/**
 * CE-1949: the fields of a value of a declared record type on compiled
 * JavaScript, as Tycho's drawing prelude declares its `Figure`
 * (`type Figure = record{…}` with a constructor function that returns the
 * dictionary): a field of a union type with `nothing`, a field of type
 * `list<string>`, `[]` and `nothing` as arguments, and a constructor
 * declared `-> R`. Each program is compiled with no fallback, run, and
 * compared with the interpreter's value.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';
import { laneProves } from '../../../../src/compute-engine/compilation/ir/lower-records';

const PRELUDE = `
type R = record{__tag: string, kind: string, bad: list<string>, fill: string | nothing, w: real | nothing}
function R(kind: string, bad: list<string>, fill: string | nothing, w: real | nothing) -> R { {__tag -> "Figure", kind -> kind, bad -> bad, fill -> fill, w -> w} }
type U = record{__tag: string, kind: string, fill: string | nothing}
function U(kind: string, fill: string | nothing) { {__tag -> "Figure", kind -> kind, fill -> fill} }
function withFill(f: R, c: string | nothing) -> R { R(f.kind, f.bad, c, f.w) }
function styled(f: R, opts: dictionary) -> R {
  let out: R = f
  for k in keys(opts) { if k == "fill" { out = withFill(out, opts[k]) } }
  out
}
function test(c: string | nothing) -> real { if c is string { 1 } else { 2 } }
function reads(kind: string, fill: string | nothing) { {__tag -> "Figure", kind -> kind, fill -> fill, n -> test(fill)} }
`;

/** The plain value of the interpreter's MathJSON `j`: a record as an
 *  object of its fields, a list as an array, `Nothing` as `null`. */
function plain(j: unknown): unknown {
  if (typeof j === 'number') return j;
  if (typeof j === 'string')
    return j === 'Nothing'
      ? null
      : j === 'True'
        ? true
        : j === 'False'
          ? false
          : j.replace(/^'(.*)'$/s, '$1');
  if (Array.isArray(j)) {
    if (j[0] === 'Dictionary')
      return Object.fromEntries(
        j.slice(1).map((p) => [(p as any)[1].str, plain((p as any)[2])])
      );
    if (j[0] === 'List') return j.slice(1).map(plain);
    // A value of a declared record type: its payload.
    if (j.length === 2) return plain(j[1]);
  }
  if (j && typeof j === 'object') {
    if ('num' in j) return Number((j as any).num);
    if ('str' in j) return (j as any).str;
    if ('dict' in j) return (j as any).dict;
  }
  return j;
}

function run(
  body: string,
  t: number
): { compiled?: unknown; error?: string; expected: unknown } {
  const ce = new ComputeEngine();
  const diags = executeEpsil(
    ce,
    `${PRELUDE}\nfunction frame(t: real) { ${body} }`
  ).diagnostics.filter((d) => d.severity === 'error');
  if (diags.length > 0) throw new Error(diags.map((d) => d.message).join('; '));
  const expected = plain(ce.box(['frame', t]).evaluate().json);
  try {
    const r = compile(
      ce.box(['frame', 't']) as never,
      {
        fallback: false,
      } as never
    ) as { run: (x: unknown) => unknown };
    return { compiled: r.run({ t }), expected };
  } catch (e) {
    return { error: (e as Error).message.split('\n')[0], expected };
  }
}

function same(body: string) {
  for (const t of [2, 0.5]) {
    const r = run(body, t);
    expect(r.error).toBeUndefined();
    expect(r.compiled).toEqual(r.expected);
  }
}

describe('CE-1949: the fields of a declared record type', () => {
  test('a union field, a list of strings, and a constructor declared -> R', () => {
    same('R("c", ["x"], "red", t)');
  });
  test('[] and nothing as arguments', () => {
    same('R("c", [], nothing, nothing)');
    same('U("c", nothing)');
  });
  test('a list of strings read in the frame', () => {
    same('length(R("c", ["a", "b"], nothing, nothing).bad) + t');
  });
  test('an if whose arms hold other lanes at a union field: one type', () => {
    same(
      'if t > 1 { R("c", [], "red", 1) } else { R("c", [], nothing, nothing) }'
    );
  });
  test('a union field copied into the constructor function', () => {
    same(
      'withFill(if t > 1 { R("c", [], "red", 1) } else { R("c", [], nothing, nothing) }, "x")'
    );
    same(
      'styled(styled(R("c", [], nothing, t), {fill -> "red"}), {fill -> nothing})'
    );
  });
  test('a list of records', () => {
    same('[R("a", [], nothing, nothing), R("b", ["q"], "red", t)]');
  });
  test('a test of the type of a union parameter', () => {
    // The type of the argument of each call decides the test (CE-2544): one
    // function per type of argument.
    same('reads("c", "red")');
    same('reads("c", nothing)');
    same('[reads("c", "red").n, reads("c", nothing).n]');
  });
  test('an argument whose static type does not prove the union declines', () => {
    // The interpreter refuses `sqrt(t - 5)` at `real | nothing` for `t < 5`.
    expect(run('R("c", [], nothing, sqrt(t - 5))', 2).error).toMatch(
      /an argument of `R` of type `complex` for the parameter `w` of type `nothing \| real`, which does not prove an arm of the union/
    );
  });
  test('a copied union field of another union declines', () => {
    // `w: real | nothing` at `fill: string | nothing`: the interpreter gives
    // incompatible-type when `w` holds a number.
    expect(
      run(
        'R("c", [], if t > 1 { R("c", [], "red", 1) } else { R("c", [], nothing, nothing) }.w, nothing)',
        2
      ).error
    ).toMatch(
      /an argument of `R` of type `nothing \| real` for the parameter `fill` of type `nothing \| string`, which does not prove an arm of the union/
    );
  });
  test('a copied union field read by a test declines', () => {
    // `withFill`'s parameter holds a field of either lane, which `test`
    // would read.
    expect(
      run(
        'test(if t > 1 { R("c", [], "red", 1) } else { R("c", [], nothing, nothing) }.fill)',
        2
      ).error
    ).toMatch(/union type, other than to copy it/);
  });
});

describe('CE-2092: a union field copied into the payload of a declared record type', () => {
  // `styled()` of a loop: the field `fill` can hold either lane.
  const S = 'let s = styled(R("c", [], nothing, t), {fill -> "red"});';
  const N = 'let s = styled(R("c", [], nothing, t), {fill -> nothing});';
  test('the payload form gives the value of the n-ary form', () => {
    same(`${S} R("c", s.bad, s.fill, s.w)`);
    same(
      `${S} R({__tag -> "Figure", kind -> "c", bad -> s.bad, fill -> s.fill, w -> s.w})`
    );
    same(
      `${N} R({__tag -> "Figure", kind -> "c", bad -> s.bad, fill -> s.fill, w -> s.w})`
    );
  });
  test('a union field of the value made of the payload, copied again', () => {
    same(
      `${S} let u = R({__tag -> "Figure", kind -> "c", bad -> s.bad, fill -> s.fill, w -> s.w}); R({__tag -> "Figure", kind -> u.kind, bad -> u.bad, fill -> u.fill, w -> t})`
    );
    same(
      `${S} let u = R({__tag -> "Figure", kind -> "c", bad -> s.bad, fill -> s.fill, w -> s.w}); R("c", u.bad, u.fill, u.w)`
    );
  });
  test('a copy into a dictionary that is not a payload declines', () => {
    expect(run(`${S} {fill -> s.fill}`, 2).error).toMatch(
      /union type, other than to copy it/
    );
  });
  test('the lane of a mixed field proves no type', () => {
    // Its lane is one of the lanes it can hold: only its static type proves
    // the type of the key it is copied into.
    const t = { lane: 'string', shape: [] } as const;
    expect(laneProves(t, false, 'string | real')).toBe(true);
    expect(laneProves({ ...t, opaque: 'mixed' }, false, 'string | real')).toBe(
      false
    );
  });
});
