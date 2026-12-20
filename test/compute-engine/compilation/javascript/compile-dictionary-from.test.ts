/**
 * `DictionaryFrom` of a list of pairs whose keys are known when the code is
 * emitted compiles on JavaScript as a dictionary record (CE-1925), and so
 * does a local `let pairs = []` that grows by `pairs = [...pairs, (k, v)]`
 * in straight-line code or in a loop over the keys of a dictionary literal,
 * which is unrolled. This is the `figureMerge` of Tycho's drawing prelude,
 * which `Figure.update` of a canvas calls in each frame of an animation.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

/** `figureMerge` of Tycho's drawing prelude
 *  (`src/graph-paper/notebook/drawing/prelude.ts`). */
const PRELUDE = `
function merge(a: any, b: any) {
  let base = if a is dictionary { a } else { {} }
  let pairs = []
  for k in keys(base) {
    if !(k in keys(b)) { pairs = [...pairs, (k, base[k])] }
  }
  for k in keys(b) {
    if !(b[k] is nothing) && k != "content" { pairs = [...pairs, (k, b[k])] }
  }
  dictionaryFrom(pairs)
}
`;

function engine() {
  const ce = new ComputeEngine();
  const errors = executeEpsil(ce, PRELUDE).diagnostics.filter(
    (d) => d.severity === 'error'
  );
  if (errors.length > 0)
    throw new Error(`prelude: ${JSON.stringify(errors[0].message)}`);
  return ce;
}

/** `(t: real) => body` compiled on `to` with no fallback, and its value in
 *  the interpreter at `t = 2`. */
function program(body: string, to = 'javascript', mode?: string) {
  const ce = engine();
  const f = executeEpsil(ce, `(t: real) => ${body}`).value!;
  const interpreted = ce.function('Apply', [f, ce.number(2)]).evaluate().json;
  const compiled = () =>
    compile(
      f as any,
      {
        to,
        fallback: false,
        ...(mode === undefined ? {} : { mode }),
      } as any
    ) as any;
  return { interpreted, compiled };
}

describe('DictionaryFrom compiles on JavaScript', () => {
  test.each([
    ['dictionaryFrom([("a", t), ("b", true)])', { a: 2, b: true }],
    // A later pair of a key replaces the value; the key keeps its place.
    ['dictionaryFrom([("a", t), ("b", "x"), ("a", 3)])', { a: 3, b: 'x' }],
    ['dictionaryFrom([])', {}],
    // A local that grows in straight-line code.
    [
      'do { let p = []; p = [...p, ("a", true)]; p = [...p, ("b", t)]; dictionaryFrom(p) }',
      { a: true, b: 2 },
    ],
    // A local that grows in a loop over the keys of a dictionary literal,
    // under a test decided when the code is emitted.
    [
      'do { let d = {a: 1, b: t, c: "x"}; let p = []; for k in keys(d) { if k != "a" { p = [...p, (k, d[k])] } }; dictionaryFrom(p) }',
      { b: 2, c: 'x' },
    ],
    // A scalar local that the same loop writes.
    [
      'do { let d = {a: 1, b: t}; let p = []; let s = 0; for k in keys(d) { s = s + d[k]; p = [...p, (k, s)] }; dictionaryFrom(p) }',
      { a: 1, b: 3 },
    ],
    // `figureMerge`: a key of the second dictionary replaces one of the
    // first, a key whose value is `nothing` is removed, and the key
    // `content` is left out.
    [
      'merge({grid: true, axes: false}, {axes: true, content: [t, 1]})',
      { grid: true, axes: true },
    ],
    [
      'merge({grid: true, axes: false}, {grid: nothing})',
      { axes: false },
    ],
    [
      'merge(nothing, {fill: "red", grid: true})',
      { fill: 'red', grid: true },
    ],
    [
      'merge({w: t, fill: "red"}, {fill: "blue"})',
      { w: 2, fill: 'blue' },
    ],
  ])('%s', (body, expected) => {
    const { interpreted, compiled } = program(body);
    expect(interpreted).toEqual({ dict: expected });
    const got = compiled().run(2);
    expect(got).toEqual(expected);
    // The keys come in the order of the interpreter.
    expect(Object.keys(got)).toEqual(Object.keys(expected));
  });

  test('the local itself is the list of its pairs', () => {
    const { interpreted, compiled } = program(
      'do { let p = []; p = [...p, ("a", 1)]; p = [...p, ("b", "x")]; p }'
    );
    expect(interpreted).toEqual([
      'List',
      ['Tuple', "'a'", 1],
      ['Tuple', "'b'", "'x'"],
    ]);
    expect(compiled().run(2)).toEqual([
      ['a', 1],
      ['b', 'x'],
    ]);
  });

  test('the loop over the keys is unrolled', () => {
    const { compiled } = program('merge({a: t}, {b: true})');
    const code: string = compiled().code;
    expect(code).not.toMatch(/for \(/);
  });

  // A list local of numbers whose write states no element type (an `If`
  // whose arm is the local, a join with another such local) stays a list
  // local written whole, and compiles in a loop as before.
  test.each([
    [
      'do { let p = []; for i in 1..4 { p = if i > t { [...p, i] } else { p } }; p }',
      [3, 4],
    ],
    ['do { let p = []; p = if t > 1 { [...p, 1] } else { p }; p }', [1]],
    [
      'do { let a = []; let b = []; for i in 1..3 { a = [...a, i]; b = [...b, ...a] }; b }',
      [1, 1, 2, 1, 2, 3],
    ],
  ])('a list local of numbers: %s', (body, expected) => {
    const { interpreted, compiled } = program(body);
    expect(interpreted).toEqual(['List', ...expected]);
    expect(compiled().run(2)).toEqual(expected);
  });
});

describe('DictionaryFrom declines', () => {
  test.each([
    // A loop of a length known at run time cannot carry a list whose
    // length changes in each pass.
    [
      'do { let p = []; for i in 1..3 { p = [...p, ("a", i)] }; dictionaryFrom(p) }',
      /a loop that writes a list local whose elements are known when the code is emitted/,
    ],
    // Nor can a test known at run time.
    [
      'do { let p = []; if t > 1 { p = [...p, ("a", true)] }; dictionaryFrom(p) }',
      /a local written with two types/,
    ],
    [
      'do { let p = []; p = [...p, ("a", 1)]; p = 3; p }',
      /a write of a list whose elements are not known when the code is emitted/,
    ],
    // The interpreter gives an error.
    [
      'dictionaryFrom([(1, 2)])',
      /a pair whose key is not a string known when the code is emitted/,
    ],
    ['dictionaryFrom([("a", 1, 2)])', /an element that is not a pair/],
    [
      'dictionaryFrom([("__tag", "c"), ("re", 1), ("im", t)])',
      /reserved for complex results/,
    ],
  ])('%s', (body, reason) => {
    expect(() => program(body).compiled()).toThrow(reason);
  });

  test.each(['glsl', 'interval-js'])('on %s', (to) => {
    expect(() => program('dictionaryFrom([("a", t)])', to).compiled()).toThrow(
      /DictionaryFrom|records compile on javascript only/
    );
  });

  // The mode compiles a dictionary of integers (`ir-bigint-records.test.ts`);
  // a real value declines there, as a real does everywhere in the mode.
  test('in the bigint mode, of a real value', () => {
    expect(() =>
      program('dictionaryFrom([("a", t)])', 'javascript', 'bigint').compiled()
    ).toThrow(/a real value/);
  });
});
