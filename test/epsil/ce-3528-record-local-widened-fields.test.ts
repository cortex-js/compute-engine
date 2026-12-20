/**
 * CE-3528: a local with no type annotation whose first value holds a record
 * widens the type of each field of the record, as it widens the elements of a
 * list and of a tuple: `let out = [{x: 0}]` gives `out` the type
 * `list<record{x: number}>`, so a later record with a real in place of an
 * integer, or with a list of another length, is accepted. The keys are kept.
 */
import { typeToString } from '../../src/common/type/serialize.js';
import { widenLocalType } from '../../src/compute-engine/boxed-expression/boxed-value-definition.js';
import { compile } from '../../src/compile.js';
import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

function run(source: string) {
  return executeEpsil(new ComputeEngine(), source);
}

function value(source: string): string {
  return run(source).value.toString();
}

function errors(source: string): string[] {
  return run(source)
    .diagnostics.filter((d) => d.severity === 'error')
    .map((d) => String(d.message[d.message.length - 1]));
}

describe('CE-3528: A LOCAL WHOSE FIRST VALUE HOLDS A RECORD', () => {
  test('the witness: a list of records takes a record with a real field', () => {
    const src = `function h() {
  let out = [{x: 0}]
  out = [...out, {x: 0.5}]
  out
}
h()`;
    expect(errors(src)).toEqual([]);
    expect(value(src)).toBe('[{"x" -> 0},{"x" -> 0.5}]');
  });

  test('the witness: a record field takes a list of another length', () => {
    const src = `function f() {
  let r = {x: 0, ys: [0]}
  r = {x: 1, ys: [1, 1]}
  r
}`;
    expect(errors(src)).toEqual([]);
    expect(value(src + '\nf()')).toBe('{"x" -> 1, "ys" -> [1,1]}');
  });

  test('a list of records with a list field', () => {
    expect(
      value(`function f() {
  let out = [{x: 0, ys: [0]}]
  out = [...out, {x: 1, ys: [1, 1]}]
  out
}
f()`)
    ).toBe('[{"x" -> 0, "ys" -> [0]},{"x" -> 1, "ys" -> [1,1]}]');
  });

  test('a nested record, and a read of a field after the write', () => {
    expect(
      value(`function f() {
  let out = [{p: {q: 1}}]
  out = [...out, {p: {q: 2.5}}]
  out[2].p.q + 1
}
f()`)
    ).toBe('3.5');
    expect(
      run(`function f() {
  let r = {ok: true, x: 0}
  r = {ok: false, x: 0.5}
  (r.ok, r.x)
}
f()`).value.json
    ).toEqual(['Tuple', 'False', 0.5]);
  });

  test('the types: the keys are kept and the field types are widened', () => {
    const typeOf = (init: string) => run(`let d = ${init}\ntype(d)`).value.json;
    expect(typeOf('{ok: true, x: 1}')).toEqual([
      'TypeFrom',
      "'record{ok: boolean, x: number}'",
    ]);
    expect(typeOf('[{x: 0, ys: [0]}]')).toEqual([
      'TypeFrom',
      "'list<record{x: number, ys: list<number>}>'",
    ]);
    expect(typeOf('[{p: {q: 1}}]')).toEqual([
      'TypeFrom',
      "'list<record{p: record{q: number}}>'",
    ]);
    expect(typeOf('[{w: 2, h: 3}]')).toEqual([
      'TypeFrom',
      "'list<record{w: number, h: number}>'",
    ]);
  });

  test('a field named __proto__ keeps its key', () => {
    const ce = new ComputeEngine();
    // A computed key: a literal `__proto__:` would set the prototype.
    const t = ce.box({ dict: { ['__proto__']: 1, s: "'a'" } } as never).type
      .type;
    const w = widenLocalType(ce, { kind: 'list', elements: t });
    expect(typeToString(w)).toBe('list<record{__proto__: number, s: string}>');
  });

  test('a write of another key, or of a field of another kind, is an error', () => {
    expect(
      errors(`function f() {
  let r = {ok: true, x: 0}
  r = {ok: false, y: 0.5}
  r
}`)
    ).toContain('assignment-type-mismatch');
    expect(
      errors(`function f() {
  let r = {ok: true, x: 0}
  r = {ok: false, x: "a"}
  r
}`)
    ).toContain('assignment-type-mismatch');
  });

  test('compiled code gives the value of the interpreter', () => {
    for (const body of [
      'let r = {ok: true, x: 0}\n r = {ok: false, x: t}\n r.x',
      'let r = {x: 0, ys: [0]}\n r = {x: 1, ys: [t, t]}\n r.ys[2] + r.x',
      // A stated record type that a later statement writes still compiles.
      'let r: record{ok: boolean, x: integer} = {ok: true, x: 1}\n r = {ok: false, x: r.x + 1}\n r.x',
    ]) {
      const ce = new ComputeEngine();
      const r = executeEpsil(ce, `function frame(t: real) { ${body} }`);
      expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const expected = ce.box(['frame', 0.5]).evaluate().re;
      const f = compile(
        ce.box(['frame', 't']) as never,
        { fallback: false } as never
      ) as { run: (x: unknown) => unknown };
      expect(f.run({ t: 0.5 })).toBe(expected);
    }
  });
});
