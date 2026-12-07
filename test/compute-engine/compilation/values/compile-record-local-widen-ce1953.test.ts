/**
 * CE-1953: a record local written in a loop, whose first value is a record
 * of a constant of the program (`let c = R([0, 1], nothing)`) with an
 * integer field, and whose writes give a real there (the result of a
 * function whose parameter is a `list`). The local holds reals at that
 * field (`looseRecord()`), as a local declared with a named tuple type
 * does. Each program is compiled with no fallback, run, and compared with
 * the interpreter's value.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

const PRELUDE = `
type R = record{__tag: string, kind: string, geom: list, w: real, fill: string | nothing}
function R(kind: string, geom: list, w: real, fill: string | nothing) -> R { {__tag -> "R", kind -> kind, geom -> geom, w -> w, fill -> fill} }
function setFill(r: R, v: string) -> R { R(r.kind, r.geom, r.w, v) }
function moved(r: R, v: string) -> R { R("moved", r.geom, r.w + 0.5, v) }
function styled(r: R, opts: dictionary) -> R {
  let out: R = r
  for k in keys(opts) { out = setFill(out, opts[k]) }
  out
}
function restyled(r: R, opts: dictionary) -> R {
  let out: R = r
  for k in keys(opts) { out = moved(out, opts[k]) }
  out
}
let c = R("circle", [0, 1], 2, nothing)
let filled = R("circle", [0, 1], 2, "red")
type N = record{__tag: string, geom: list, n: integer, fill: string | nothing}
function N(geom: list, n: integer, fill: string | nothing) -> N { {__tag -> "N", geom -> geom, n -> n, fill -> fill} }
function counted(r: N, opts: dictionary) -> N {
  let out: N = r
  for k in keys(opts) { out = N(out.geom, out.n + 1, opts[k]) }
  out
}
let m = N([0, 1], 3, nothing)
function renamed(n: integer) {
  let r = {kind -> "a", count -> 0}
  for k in 1..n { r = {kind -> "b", count -> k} }
  r
}
let d ={a -> 1, inner -> {b -> [1, 2]}}
function step(x: dictionary, t: real) { {a -> x.a + t, inner -> {b -> [t, 2]}} }
function repeat(x: dictionary, n: integer, t: real) {
  let out = x
  for k in 1..n { out = step(out, t) }
  out
}
`;

/** The plain value of the interpreter's MathJSON `j`: a record as an
 *  object of its fields, a list as an array, `Nothing` as `null`. */
function plain(j: unknown): unknown {
  if (typeof j === 'number') return j;
  if (typeof j === 'string')
    return j === 'Nothing' ? null : j.replace(/^'(.*)'$/s, '$1');
  if (Array.isArray(j)) {
    // A list in the `dict` form of a dictionary: its elements.
    if (typeof j[0] !== 'string') return j.map(plain);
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
    if ('dict' in j)
      return Object.fromEntries(
        Object.entries((j as any).dict).map(([k, v]) => [k, plain(v)])
      );
  }
  return j;
}

function same(body: string): void {
  for (const t of [2, 0.5]) {
    const ce = new ComputeEngine();
    const diags = executeEpsil(
      ce,
      `${PRELUDE}\nfunction frame(t: real) { ${body} }`
    ).diagnostics.filter((d) => d.severity === 'error');
    expect(diags.map((d) => d.message)).toEqual([]);
    const expected = plain(ce.box(['frame', t]).evaluate().json);
    const f = compile(
      ce.box(['frame', 't']) as never,
      { fallback: false } as never
    ) as { run: (x: unknown) => unknown };
    expect(f.run({ t })).toEqual(expected);
  }
}

describe('CE-1953: a record local whose first value has an integer field', () => {
  test('a constant of the program restyled in a loop', () => {
    same('styled(c, {fill -> "blue"})');
    same('styled(c, {fill -> "blue", stroke -> "red"})');
  });
  test('no write: the first value', () => {
    same('styled(c, {})');
    same('styled(c, {}).geom[2] + t');
  });
  test('a string field and an integer field widened together', () => {
    same('restyled(c, {fill -> "blue"})');
    same('restyled(c, {fill -> "blue", g -> "red"}).w + t');
    same('restyled(c, {}).kind');
  });
  test('a first value whose union field holds a string', () => {
    same('styled(filled, {fill -> "blue"})');
    same('restyled(filled, {fill -> "blue"}).w + t');
  });
  test('an integer field read as an integer after the widening declines', () => {
    // The widened local holds every integer field on the real lane, so
    // `out.n + 1` is a real at the parameter `n: integer` of `N`
    // (docs/COMPILATION-MODEL.md, "Records", the declines).
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `${PRELUDE}\nfunction frame(t: real) { counted(m, {fill -> "blue"}) }`
    );
    expect(() =>
      compile(ce.box(['frame', 't']) as never, { fallback: false } as never)
    ).toThrow(/an argument of `N` that is not `integer`/);
  });
  test('a string field widened alone, with an integer field', () => {
    same('renamed(3)');
    same('renamed(0)');
  });
  test('a dictionary local with a nested integer field', () => {
    same('repeat(d, 2, t)');
    same('repeat(d, 0, t)');
    same('repeat(d, 3, t).a');
  });
});
