import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// The spread copy of a value of a declared record type (CE-1913). The copy
// `{...f, kind -> "x"}` is a plain record with the fields of `f`; it is not a
// `Fig`, because only the constructor of the type makes a `Fig`. The
// constructor tags the copy again: `Fig({...f, kind -> "x"})`.
//

const FIG = `type Fig = record{__tag: string, kind: string, geom: tuple<real, real>}
function Fig(kind: string, x: real, y: real) { {__tag -> "Figure", kind -> kind, geom -> (x, y)} }
`;

function run(source: string) {
  const ce = new ComputeEngine();
  const r = executeEpsil(ce, FIG + source);
  return { diagnostics: r.diagnostics ?? [], value: r.value! };
}

const COPY = [
  'Dictionary',
  ['KeyValuePair', { str: '__tag' }, "'Figure'"],
  ['KeyValuePair', { str: 'kind' }, "'x'"],
  ['KeyValuePair', { str: 'geom' }, ['Tuple', 2, 0]],
];

describe('the spread copy of a value of a declared record type', () => {
  test('the witness: a function that copies a local of the type', () => {
    const { diagnostics, value } = run(
      `function sp(t: real) { let f = Fig("dot", t, 0); {...f, kind -> "x"} }
sp(2)`
    );
    expect(diagnostics).toEqual([]);
    expect(value.json).toEqual(COPY);
    expect(value.type.toString()).toBe(
      'record{__tag: string, kind: string, geom: tuple<integer, integer>}'
    );
  });

  test('the spread literal has a record type, not the type Fig', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, FIG + `let f = Fig("dot", 2, 0)`);
    const literal = ce.box([
      'Dictionary',
      ['Spread', 'f'],
      ['KeyValuePair', { str: 'kind' }, { str: 'x' }],
    ]);
    expect(literal.type.toString()).toBe(
      'record{__tag: string, kind: string, geom: tuple<real, real>}'
    );
    expect(literal.evaluate().json).toEqual(COPY);
  });

  test('a parameter with no declared type that holds a Fig', () => {
    const { value } = run(
      `function h(t) { {...t, kind -> "x"} }
h(Fig("dot", 2, 0))`
    );
    expect(value.json).toEqual(COPY);
  });

  test('a value of a type defined as Fig is read through both layers', () => {
    const { value } = run(
      `type W = Fig
let w = W(Fig("dot", 2, 0))
{...w, kind -> "x"}`
    );
    expect(value.json).toEqual(COPY);
  });

  test('the constructor of the type tags the copy again', () => {
    const { diagnostics, value } = run(
      `function mv(t: real) { let f = Fig("dot", t, 0); Fig({...f, kind -> "x"}) }
mv(2)`
    );
    expect(diagnostics).toEqual([]);
    expect(value.json).toEqual(['Fig', COPY]);
    expect(value.type.toString()).toBe('Fig');
  });

  test('the constructor refuses a copy whose field has the wrong type', () => {
    const { diagnostics, value } = run(
      `let f = Fig("dot", 2, 0)
Fig({...f, kind -> 3})`
    );
    expect(diagnostics.map((d) => d.code)).toContain('incompatible-type');
    expect(value.operator).toBe('Error');
  });

  test('an optional field that the value leaves out stays out of the copy', () => {
    const { value } = run(
      `type Opt = record{a: integer, b: string?}
function Opt(a: integer) { {a -> a} }
let o = Opt(3)
{...o, c -> 1}`
    );
    expect(value.json).toEqual({ dict: { a: 3, c: 1 } });
  });

  test('an optional field after a field of the same name gives a dictionary type', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `type Opt = record{a: integer, b: string?}
function Opt(a: integer) { {a -> a} }
let o = Opt(3)`
    );
    const literal = ce.box([
      'Dictionary',
      ['KeyValuePair', { str: 'b' }, { str: 'z' }],
      ['Spread', 'o'],
    ]);
    // `o` can hold a `b` or not, so the type cannot tell which `b` the copy
    // holds: it is a dictionary of the values of both (CE-2440).
    expect(literal.type.toString()).toBe('dictionary<integer | string>');
    // `o` has no `b`, so the merge keeps `b -> "z"`.
    expect(literal.evaluate().json).toEqual({ dict: { b: 'z', a: 3 } });
  });

  test('a local made with the copy of a Fig has the record type of the copy', () => {
    const { diagnostics } = run(
      `function more(c: boolean) {
  let g = {...Fig("dot", 2, 0), kind -> "x"}
  if c { g = {...g, alpha -> 1} }
  g
}
more(true)`
    );
    // As for a local made with a dictionary literal (`let g = {a -> 1}`), a
    // later value with more fields does not match the type of the local.
    expect(diagnostics.map((d) => d.code)).toEqual([
      'assignment-type-mismatch',
    ]);
  });

  test('DictionaryFrom refuses a malformed first element before it walks the rest', () => {
    const ce = new ComputeEngine();
    const r = ce.box(['DictionaryFrom', ['Range', 1, 1e9]]).evaluate();
    expect(r.operator).toBe('Error');
  });

  test('the spread of a plain record has a dictionary type of its values', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let d = {a -> 1}`);
    const literal = ce.box([
      'Dictionary',
      ['Spread', 'd'],
      ['KeyValuePair', { str: 'b' }, 2],
    ]);
    // `d` is `dictionary<number>`, and `2` is an `integer` (CE-2440).
    expect(literal.type.toString()).toBe('dictionary<number>');
  });

  test('the spread of a dictionary of unknown values keeps the unknown arm', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'dictionary<unknown>');
    const literal = ce.box([
      'Dictionary',
      ['Spread', 'u'],
      ['KeyValuePair', { str: 'b' }, 2],
    ]);
    // The values of `u` are not known to be integers.
    expect(literal.type.toString()).toBe('dictionary<integer | unknown>');
  });

  test('a local made with the spread of a plain record takes more keys later', () => {
    const { diagnostics, value } = run(
      `function f(c: boolean) {
  let defaults = {a -> 1}
  let opts = {...defaults, b -> 2}
  if c { opts = {...opts, color -> 3} }
  opts
}
f(true)`
    );
    expect(diagnostics).toEqual([]);
    expect(value.json).toEqual({ dict: { a: 1, b: 2, color: 3 } });
  });

  test('a local made with the spread of a plain record keeps its value type', () => {
    // As for a local made with a dictionary literal (`let opts = {a -> 1}`),
    // a later value with values of another type does not match the type of
    // the local, `dictionary<number>`.
    const { diagnostics } = run(
      `function f(c: boolean) {
  let defaults = {a -> 1}
  let opts = {...defaults, b -> 2}
  if c { opts = {...opts, color -> "red"} }
  opts
}
f(true)`
    );
    expect(diagnostics.map((d) => d.code)).toEqual([
      'assignment-type-mismatch',
    ]);
  });
});

//
// A dictionary variable given a merge of itself (CE-2440): the merge has the
// type `dictionary<V>`, with `V` the join of the value types of its parts,
// so the assignment matches the type of the variable.
//
describe('the assignment of a merge of a dictionary to itself', () => {
  function exec(source: string) {
    const r = executeEpsil(new ComputeEngine(), source);
    return { codes: (r.diagnostics ?? []).map((d) => d.code), value: r.value };
  }

  test('a declared dictionary takes a new entry', () => {
    const { codes, value } = exec(
      `let d: dictionary<integer> = {"a" -> 1}
d = {...d, "b" -> 2}
d`
    );
    expect(codes).toEqual([]);
    expect(value.json).toEqual({ dict: { a: 1, b: 2 } });
  });

  test('a declared dictionary takes a new value for a key', () => {
    const { codes, value } = exec(
      `let d: dictionary<integer> = {"a" -> 1}
d = {...d, "a" -> 5}
d`
    );
    expect(codes).toEqual([]);
    expect(value.json).toEqual({ dict: { a: 5 } });
  });

  test('a dictionary without a declared type takes a new entry', () => {
    const { codes, value } = exec(
      `let d = {"a" -> 1}
d = {...d, "b" -> 2.5}
d`
    );
    expect(codes).toEqual([]);
    expect(value.json).toEqual({ dict: { a: 1, b: 2.5 } });
  });

  test('a loop adds an entry at each step', () => {
    const { codes, value } = exec(
      `let d: dictionary<integer> = {"a" -> 1}
for k in 1..3 { d = {...d, "k" -> k, ...{"z" -> k}} }
d`
    );
    expect(codes).toEqual([]);
    expect(value.json).toEqual({ dict: { a: 1, k: 3, z: 3 } });
  });

  test('a value of another type is refused', () => {
    const { codes, value } = exec(
      `let d: dictionary<integer> = {"a" -> 1}
d = {...d, "b" -> "x"}
d`
    );
    expect(codes).toEqual(['assignment-type-mismatch']);
    expect(value.json).toEqual({ dict: { a: 1 } });
  });
});
