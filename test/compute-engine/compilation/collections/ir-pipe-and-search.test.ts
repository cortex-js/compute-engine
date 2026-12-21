/**
 * Operators of the compiler `ir` (README of
 * `src/compute-engine/compilation/ir/`): `Pipe` lowered as the call it
 * evaluates, `Boole` and `KroneckerDelta`, the searches `Any`, `All`,
 * `Contains` and `IndexOf`, a named user function as the function of a
 * `Map`, a `Filter`, a `Count` or a quantifier, and `Sort` by a key or by a
 * comparator.
 *
 * JavaScript agrees with the interpreter within 1e-12 at each point,
 * lists of length 0, 1 and several among them; the forms whose shape or
 * order is not settled decline.
 */

import { readFileSync } from 'node:fs';
import { executeEpsil, parseEpsil, resolveLibraryNames } from '../../../../src/epsil.js';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';
import {
  isFunction,
  isNumber,
  isString,
} from '../../../../src/compute-engine/boxed-expression/type-guards.js';

type Json = unknown;
type Point = Record<string, number | number[] | number[][]>;

const ce = new ComputeEngine();
ce.declare('x', 'real');
ce.declare('n', 'integer');
ce.declare('m', 'integer');
ce.declare('L', 'list<real>');
ce.declare('I', 'list<integer>');
ce.declare('L3', 'list<real^3>');
ce.declare('XS', 'list<list<integer>>');
ce.declare('RS', 'list<list<real>>');
ce.declare('M', 'matrix<integer^(3x2)>');
// Named user functions: assigned a literal, and defined with `:=`.
ce.declare('f', 'function');
ce.assign('f', ce.parse('t \\mapsto t^2+1'));
ce.declare('h', '(broadcastable<real>) -> real');
ce.assign('h', ce.box(['Function', ['Multiply', 3, 'u'], 'u']));
ce.declare('p', '(real) -> boolean');
ce.assign('p', ce.box(['Function', ['Greater', 'a', 0], 'a']));
ce.parse('g(t) := t^2 - 3').evaluate();
ce.parse('k(a, c) := a \\cdot c + 1').evaluate();

const IR = { profile: 'ir', fallback: false } as const;
const box = (json: Json): Expression => ce.box(json as never);
const js = (json: Json, options: object = {}) =>
  compile(box(json), { ...IR, ...options });

/** The message of a compilation that throws, or `undefined`. */
function failure(f: () => unknown): string | undefined {
  try {
    f();
  } catch (x) {
    return (x as { diagnostic?: { message: string } }).diagnostic?.message;
  }
  return undefined;
}

/** The interpreter's value: a list is an array, a boolean a boolean. */
function read(e: Expression): unknown {
  if (isNumber(e)) return e.re;
  if (isString(e)) return e.string;
  if (e.symbol === 'True' || e.symbol === 'False') return e.symbol === 'True';
  if (isFunction(e, 'List') || isFunction(e, 'Tuple')) return e.ops.map(read);
  // A lazy collection (a `Map`, a `Filter`).
  if (isFunction(e) && e.isCollection && e.isFiniteCollection)
    return read(e.engine.function('ListFrom', [e]).evaluate().N());
  throw new Error(`no value: ${e.toString()}`);
}

/** A value of a point as the engine boxes it: a list (of lists) is a
 *  `List`. */
function boxed(v: number | readonly unknown[]): Expression {
  return Array.isArray(v)
    ? ce.function(
        'List',
        v.map((t) => boxed(t as number | readonly unknown[]))
      )
    : ce.number(v as number);
}

function interpreted(json: Json, point: Point): unknown {
  const values = Object.fromEntries(
    Object.entries(point).map(([k, v]) => [k, boxed(v)])
  );
  return ce.withValues(values as never, () => read(box(json).evaluate().N()));
}

/** `v` and `w` have one shape and agree within 1e-12. */
function agree(v: unknown, w: unknown): boolean {
  if (Array.isArray(w))
    return (
      Array.isArray(v) &&
      v.length === w.length &&
      w.every((x, i) => agree(v[i], x))
    );
  if (typeof w === 'boolean') return v === w;
  return (
    typeof v === 'number' &&
    typeof w === 'number' &&
    (Math.abs(v - w) <= 1e-12 * Math.max(1, Math.abs(w)) ||
      (Number.isNaN(v) && Number.isNaN(w)))
  );
}

function check(json: Json, points: Point[] = POINTS, options: object = {}) {
  const r = js(json, options);
  expect(r).toMatchObject({ success: true, profile: 'ir' });
  for (const point of points) {
    const got = r.run!(point as never);
    const want = interpreted(json, point);
    if (!agree(got, want))
      throw new Error(
        `${JSON.stringify(json)} at ${JSON.stringify(point)}: ${JSON.stringify(got)}, the interpreter ${JSON.stringify(want)}`
      );
  }
  return r;
}

// Lists of lengths 0, 1 and several, with repeated elements, ties of
// absolute value, a zero and integers among reals.
// prettier-ignore
const POINTS: Point[] = [
  { x: 0.5, n: 2, m: 2, L: [3, -1, 2, 0.5], I: [4, 2, 4, -1], L3: [1, 2, 3] },
  { x: -2, n: 0, m: 1, L: [], I: [], L3: [0, 0, -1] },
  { x: 2, n: -3, m: 4, L: [2], I: [7], L3: [-2, 2, -2] },
  { x: 0, n: 1, m: 1, L: [-2, 2, 0, -0.5, 0.5, 2, -2], I: [0, 0, 1], L3: [0.25, -0.25, 0] },
];

const lambda = (body: Json, ...params: string[]) => [
  'Function',
  body,
  ...params,
];
const positive = lambda(['Greater', 'a', 0], 'a');

describe('IR: Pipe', () => {
  // prettier-ignore
  test.each([
    ['a function literal', ['Pipe', 'x', lambda(['Multiply', 2, 't'], 't')]],
    ['a shorthand literal (Epsil `x |> _ + 1`)', ['Pipe', 'x', ['Function', ['Add', '_', 1]]]],
    ['a library operator', ['Pipe', 'x', 'Sin']],
    ['a user function assigned a literal', ['Pipe', 'x', 'f']],
    ['a user function of a declared signature', ['Pipe', 'x', 'h']],
    ['a chain (`x |> Sin |> h`)', ['Pipe', ['Pipe', 'x', 'Sin'], 'h']],
    ['a topic that is an expression', ['Pipe', ['Add', 'x', 1], 'Exp']],
    ['a list to a library operator', ['Pipe', 'L', 'Sort']],
    ['a list to a reduction', ['Pipe', 'L', 'Sum']],
    ['a list to a literal (mapped)', ['Pipe', 'L', lambda(['Power', 't', 2], 't')]],
    ['a list to a user function (mapped)', ['Pipe', 'L', 'h']],
    ['a call missing its list (`L |> Take(2)`)', ['Pipe', 'L', ['Take', 2]]],
    ['a callback-first call (`L |> Map(f) |> Sum`)', ['Pipe', ['Pipe', 'L', ['Map', ['Function', ['Multiply', '_', 2]]]], 'Sum']],
    ['a closed topic', ['Pipe', 2, 'Sin']],
    // The literal's signature takes a collection: the interpreter binds the
    // list whole, and so does the code (CE-1909).
    ['a list to a literal that binds it whole', ['Pipe', 'L', lambda(['Length', 't'], 't')]],
  ])('%s', (_, json) => {
    check(json);
  });

  test('is the code of the call it evaluates', () => {
    expect(js(['Pipe', 'x', 'Sin']).code).toBe(js(['Sin', 'x']).code);
  });

  test('compiles on GLSL and in the interval mode as the call', () => {
    expect(js(['Pipe', 'x', 'Sin'], { to: 'glsl' }).code).toBe('sin(x)');
    expect(js(['Pipe', 'x', 'Sin'], { to: 'interval-js' }).success).toBe(true);
  });

  test('literal branches receive the whole list in order, including repeats', () => {
    check(['Pipe', 'L', ['Tuple', 'Length', 'Sum', 'Mean', 'Min', 'Max', 'Sum']]);
    check(['Pipe', 'I', ['Tuple', 'Length', 'Sum', 'First', 'Last']], POINTS.slice(2));
    const stats = js([
      'Pipe',
      'L',
      ['Dictionary', ['KeyValuePair', "'total'", 'Sum'], ['KeyValuePair', "'high'", 'Max']],
    ]);
    expect(stats.run!({ L: [-3, 2, 5] })).toEqual({ total: 4, high: 5 });
    expect(stats.run!({ L: [] })).toEqual({ total: 0, high: NaN });
  });

  test.each(['interval-js', 'glsl'])('tuple reductions on %s use the ordinary calls', (to) => {
    const piped = js(['Pipe', 'L3', ['Tuple', 'Sum', 'Max']], { to });
    const calls = js(['Tuple', ['Sum', 'L3'], ['Max', 'L3']], { to });
    expect(piped.code).toBe(calls.code);
  });

  test('declines a shadowed branch, a computed branch and an effectful source', () => {
    const local = new ComputeEngine();
    local.declare('L', 'list<real>');
    local.pushScope();
    local.declare('Sum', {
      signature: '(list<real>) -> integer',
      evaluate: () => local.number(42),
    });
    const expr = local.box(['Pipe', 'L', ['Tuple', 'Sum', 'Length']]);
    expect(failure(() => compile(expr, IR))).toMatch(/pipe branch/);
    expect(failure(() => js(['Pipe', 'L', ['Tuple', 'Sum', 'f']]))).toMatch(/pipe branch/);
    expect(failure(() => js(['Pipe', ['List', ['Random']], ['Tuple', 'Sum', 'Max']]))).toMatch(/pure flat list/);
  });

  test('a tuple containing Missing must not become an absent point', () => {
    const xs = ['Filter', 'L', lambda(['Greater', 't', 10], 't')];
    for (const other of ['Last', 'Min']) {
      const expr = ['IsMissing', ['Pipe', xs, ['Tuple', 'First', other]]];
      expect(interpreted(expr, { L: [2, 4, -1] })).toBe(false);
      expect(failure(() => js(expr))).toMatch(/needs `Length`/);
    }
    check(['IsMissing', ['Pipe', xs, ['Tuple', 'First', 'Length', 'Last']]]);
  });

  // prettier-ignore
  test.each([
    ['a stage that is not applicable here (a free slot in a call)', ['Pipe', 'L', ['Map', ['Multiply', '_', 2]]], /`Pipe` of a stage that is not/],
    ['a composition', ['Pipe', 'x', ['Compose', 'Sin', 'Cos']], /`Pipe` of a stage that is not/],
  ])('declines %s', (_, json, cause) => {
    expect(failure(() => js(json))).toMatch(cause);
  });
});

describe('IR: Boole and KroneckerDelta', () => {
  // prettier-ignore
  test.each([
    ['Boole of a comparison', ['Boole', ['Less', 'x', 1]]],
    ['Boole of an equality of integers', ['Boole', ['Equal', 'n', 2]]],
    ['Boole threads over a list of booleans', ['Boole', ['Greater', 'L', 0]]],
    ['Boole in a sum', ['Add', ['Boole', ['Less', 'x', 1]], ['Boole', ['Less', 'n', 1]]]],
    ['KroneckerDelta of two integers', ['KroneckerDelta', 'n', 'm']],
    ['KroneckerDelta of one integer (n = 0)', ['KroneckerDelta', 'n']],
    ['KroneckerDelta of two reals', ['KroneckerDelta', 'x', 0.5]],
    ['KroneckerDelta of expressions', ['KroneckerDelta', ['Add', 'n', 1], ['Multiply', 2, 'm']]],
  ])('%s', (_, json) => {
    check(json);
  });

  test('compiles on GLSL and in the bigint mode', () => {
    expect(js(['KroneckerDelta', 'x', 1], { to: 'glsl' }).code).toBe(
      '((x == 1.0) ? 1.0 : 0.0)'
    );
    const r = js(
      ['Add', ['KroneckerDelta', 'n', 'm'], ['Boole', ['Less', 'n', 3]]],
      {
        mode: 'bigint',
      }
    );
    expect(r.run!({ n: 2n, m: 2n } as never)).toBe(2n);
    expect(r.run!({ n: 5n, m: 2n } as never)).toBe(0n);
  });

  // prettier-ignore
  test.each([
    ['a list (the interpreter does not thread it)', ['KroneckerDelta', 'L', 1], /a list where a scalar is required/],
    ['three operands', ['KroneckerDelta', 'n', 'm', 'n'], /not supported by the compiler/],
  ])('KroneckerDelta declines %s', (_, json, cause) => {
    expect(failure(() => js(json))).toMatch(cause);
  });

  test('the interval mode declines Boole', () => {
    expect(
      failure(() => js(['Boole', ['Less', 'x', 1]], { to: 'interval-js' }))
    ).toMatch(/boole/);
  });
});

describe('IR: Any, All, Contains and IndexOf', () => {
  // prettier-ignore
  test.each([
    ['Any with a predicate', ['Any', 'L', positive]],
    ['All with a predicate', ['All', 'L', positive]],
    ['Any of a list of booleans', ['Any', ['Greater', 'L', 0]]],
    ['All of a list of booleans', ['All', ['Greater', 'L', 0]]],
    ['All over integers (`x % 2 == 0`)', ['All', 'I', lambda(['Equal', ['Mod', 'a', 2], 0], 'a')]],
    ['Any over a Range', ['Any', ['Range', 1, 'n'], lambda(['Equal', 'a', 'm'], 'a')]],
    ['Any over a list of a stated length', ['Any', 'L3', positive]],
    ['Count of a real', ['Count', 'L', 'x']],
    ['Count of a repeated value', ['Count', 'L', 2]],
    ['Count in an integer range', ['Count', ['Range', 1, 'n'], 'm']],
    ['Count by a named predicate', ['Count', 'I', 'IsOdd']],
    ['Contains of a real', ['Contains', 'L', 'x']],
    ['Contains of a constant', ['Contains', 'L', 2]],
    ['Contains of a real in integers', ['Contains', 'I', 'x']],
    ['Contains in a Range', ['Contains', ['Range', 1, 'n'], 'm']],
    ['IndexOf, the first of repeated elements', ['IndexOf', 'L', 2]],
    ['IndexOf of a real', ['IndexOf', 'L', 'x']],
    ['IndexOf in integers', ['IndexOf', 'I', 'n']],
    ['IndexOf in a literal list', ['IndexOf', ['List', 1, 2, 'x', 2], 2]],
  ])('%s', (_, json) => {
    check(json);
  });

  test('compression frequencies count each distinct integer in the original list', () => {
    const engine = new ComputeEngine({ precision: 'machine' });
    engine.jit = 'off';
    const source = readFileSync(
      'test/epsil/applications/compression-codecs.epsil',
      'utf8'
    ).match(/^function frequencies\([^]*?^}/m)![0];
    expect(executeEpsil(engine, source).diagnostics).toEqual([]);
    engine.declare('data', 'list<integer>');
    const call = engine.box(['frequencies', 'data']);
    const result = compile(call, { ...IR, constantFold: false });
    for (const data of [[], [2, 1, 2], [0, -1, 0, 0, -1, 3]]) {
      const expected = engine.box(['frequencies', ['List', ...data]]).evaluate();
      expect(result.run!({ data })).toEqual(read(expected));
    }

    // A second call with reals cannot reuse the integer ordering proof.
    engine.declare('samples', 'list<real>');
    const mixed = engine.box(['List', call, ['frequencies', 'samples']]);
    expect(() => compile(mixed, IR)).toThrow(/real set/);
  });

  test('Count compares NaN structurally and treats signed zeros alike', () => {
    const list = ['List', 'NaN', 0, 'NaN', 'x'];
    for (const value of ['NaN', 0])
      check(['Count', list, value], [{ x: -0 }], { constantFold: false });
  });

  test('Count declines an exact third and a nested list of numbers', () => {
    expect(failure(() => js(['Count', 'L', ['Rational', 1, 3]]))).toMatch(/exactly/);
    expect(failure(() => js(['Count', 'XS', 1]))).toBeDefined();
  });

  test('IndexOf in a mutable integer alphabet returns zero for a miss', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    const { diagnostics } = executeEpsil(engine, `
function positions(xs: list<integer>) -> list<integer> {
  let alphabet = listFrom(0..2)
  let out: list<integer> = []
  for x in xs {
    let i = indexOf(alphabet, x)
    out = [...out, i]
    alphabet = [x, ...alphabet]
  }
  out
}`);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const call = engine.expr(['positions', ['List', 2, 2, 0, 7]]);
    expect(read(call.evaluate())).toEqual([3, 1, 3, 0]);
    expect(compile(call, IR).run!()).toEqual([3, 1, 3, 0]);
  });

  test('Monkey resolves builtin names from the captured string list', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    const source = readFileSync(
      'test/epsil/applications/monkey-interpreter.epsil',
      'utf8'
    );
    const { diagnostics } = executeEpsil(
      engine,
      source.slice(0, source.indexOf('function compileSource')) + `
        function builtinPosition(name: string) {
          let k: integer = indexOf(builtinNames, name)
          if k == 0 { -1 } else { sym(name, "BUILTIN", k - 1).index }
        }
      `
    );
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    for (const [key, index] of [['len', 0], ['push', 4], ['other', -1]] as const) {
      const call = engine.function('builtinPosition', [engine.string(key)]);
      expect(call.evaluate().re).toBe(index);
      expect(compile(call, { ...IR, constantFold: false }).run!()).toBe(index);
    }
  });

  test('a string search with an effect declines without executing it', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    const { value, diagnostics } = executeEpsil(engine, `
      type Counter = object{n: integer}
      function pick(c: Counter) { c.n = c.n + 1; "x" }
      function findName(c: Counter) { indexOf(["x", pick(c)], "x") }
      Counter(n: 0)
    `);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const call = engine.function('findName', [value]);
    expect(() => compile(call, { ...IR, constantFold: false }))
      .toThrow(/string search with an effect/);
    expect(value.toString()).toBe('Counter(n: 0)');
  });

  test('knnPredict breaks distance ties by row and vote ties by class', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    const source = readFileSync(
      'test/epsil/applications/machine-learning.epsil',
      'utf8'
    );
    const { diagnostics } = executeEpsil(
      engine,
      source.slice(source.indexOf('sqDist(p:'), source.indexOf('check("k-NN'))
    );
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    engine.declare('K', 'integer');
    const call = engine.box([
      'knnPredict',
      ['List', ['List', -2], ['List', 1], ['List', 2], ['List', -1]],
      ['List', 2, 3, 1, 1],
      ['List', 0],
      'K',
    ]);
    const result = compile(call, { fallback: false });
    // Rows 2 and 4 are equally close. With both, classes 3 and 1 tie.
    for (const [K, expected] of [[1, 3], [2, 1]]) {
      expect(call.subs({ K }).evaluate().re).toBe(expected);
      expect(result.run!({ K })).toBe(expected);
    }
  });

  test('IndexOf of an integer extremum handles empty lists and ties', () => {
    for (const op of ['Min', 'Max'])
      check(['IndexOf', 'I', [op, 'I']], [{ I: [] }, { I: [2, 1, 1, 2] }]);
  });

  test('-0 and 0 are the same element, as for the interpreter', () => {
    check(
      ['IndexOf', 'L', 'x'],
      [
        { x: 0, L: [1, -0, 3] },
        { x: -0, L: [1, 0, 3] },
      ]
    );
  });

  // prettier-ignore
  test.each([
    ['a predicate over a list with an effect', ['Any', ['Map', lambda(['Add', 'a', ['Random']], 'a'), 'L'], positive], /with an effect/],
    ['Any of a list of numbers with no predicate', ['Any', 'L'], /a predicate that is not a boolean|static type error/],
  ])('declines %s', (_, json, cause) => {
    expect(failure(() => js(json))).toMatch(cause);
  });

  test('GLSL counts matches but declines the first matching index', () => {
    expect(js(['Contains', 'L3', 'x'], { to: 'glsl' }).code).toBeDefined();
    expect(failure(() => js(['IndexOf', 'L3', 'x'], { to: 'glsl' }))).toMatch(
      /the region `filter`/
    );
  });

  test('the interval mode declines Any', () => {
    expect(
      failure(() => js(['Any', ['Greater', 'L3', 0]], { to: 'interval-js' }))
    ).toMatch(/Any on interval-js/);
  });
});

// Lists of lists (CE-646): rows of several lengths, an empty row, repeated
// rows, and -0 among reals.
// prettier-ignore
const ROWS: Point[] = [
  { XS: [[1, 2], [2, 3], [1, 2], [], [4, 5, 6]], RS: [[1.5, 2], [0.1, 0.2], [1.5, 2], [-0, 2]], M: [[1, 2], [3, 4], [1, 2]], I: [2, 3], L: [0, 2] },
  { XS: [], RS: [], M: [[0, 0], [0, 0], [0, 0]], I: [], L: [] },
  { XS: [[]], RS: [[]], M: [[5, 6], [7, 8], [9, 10]], I: [7, 8], L: [0.1, 0.2] },
];

describe('IR: Contains, IndexOf, Element and Unique of a list of lists (CE-646)', () => {
  // prettier-ignore
  test.each([
    ['Map of Contains over its own rows (GitHub #499)', ['Map', lambda(['Contains', 'XS', 'k'], 'k'), 'XS']],
    ['Contains of a list literal', ['Contains', 'XS', ['List', 2, 3]]],
    ['Contains of an input', ['Contains', 'XS', 'I']],
    ['Contains of the empty list', ['Contains', 'XS', ['List']]],
    ['Element', ['Element', 'I', 'XS']],
    ['IndexOf, the first of repeated rows', ['IndexOf', 'XS', ['List', 1, 2]]],
    ['IndexOf of an input', ['IndexOf', 'XS', 'I']],
    ['Unique of rows of several lengths', ['Unique', 'XS']],
    ['Unique of reals', ['Unique', 'RS']],
    ['Unique of reals, NaN the same as NaN', ['Unique', ['List', ['List', 1.5, 'NaN'], 'L', ['List', 1.5, 'NaN']]]],
    ['Contains of reals, -0 the same as 0', ['Contains', 'RS', 'L']],
    ['Contains of NaN', ['Contains', ['List', 'L', ['List', 'NaN']], ['List', 'NaN']]],
    ['IndexOf of reals', ['IndexOf', 'RS', ['List', 0.1, 0.2]]],
    ['Filter by Contains of its element', ['Filter', 'XS', lambda(['Not', ['Contains', ['List', ['List', 1, 2]], 'k']], 'k')]],
    ['Contains in a literal list of lists', ['Contains', ['List', ['List', 1, 2], ['List', 2, 3]], 'I']],
    ['Unique of a matrix', ['Unique', 'M']],
    ['IndexOf in a matrix', ['IndexOf', 'M', 'I']],
    ['Map of IndexOf over the rows of a matrix', ['Map', lambda(['IndexOf', 'M', 'k'], 'k'), 'M']],
  ])('%s', (_, json) => {
    check(json, ROWS);
  });

  test('a row is compared in place, with no copy', () => {
    const code = js(['Contains', 'XS', 'I']).code;
    expect(code).not.toMatch(/new Array/);
  });

  // The interpreter holds a `Map`, a `Reverse` or the element of a lazy
  // view as a view, which it does not find equal to a list with the same
  // elements; compiled code holds an array.
  // prettier-ignore
  test.each([
    ['a list that is a lazy view', ['Contains', ['Map', lambda('e', 'e'), ['List', ['Map', lambda(['Add', 'j', 1], 'j'), 'I'], ['List', 9]]], ['List', 2, 3]]],
    ['a needle that is a lazy view', ['Contains', 'XS', ['Reverse', ['List', 3, 2]]]],
    ['the element of a lazy view', ['Map', lambda(['Contains', 'XS', 'k'], 'k'), ['Map', lambda(['Reverse', 'e'], 'e'), 'XS']]],
    ['Unique of a lazy view', ['Unique', ['Map', lambda('e', 'e'), 'XS']]],
  ])('declines %s', (_, json) => {
    expect(failure(() => js(json))).toMatch(/may hold as a lazy view/);
  });

  test('declines a list that the interpreter holds exactly', () => {
    // prettier-ignore
    for (const json of [
      ['Contains', 'RS', ['List', ['Rational', 1, 3], 2]],
      ['Contains', 'RS', ['List', 'Pi', 2]],
      ['Contains', ['List', ['List', 'Pi', 2]], 'L'],
      ['IndexOf', 'RS', ['List', 'ExponentialE']],
      ['Map', lambda(['Contains', 'RS', 'k'], 'k'), ['List', ['List', 'Pi', 2]]],
      ['Unique', ['List', ['List', 'Pi'], 'L']],
    ])
      expect(failure(() => js(json))).toMatch(/may hold exactly/);
  });
});

describe('IR: a named user function as a callback', () => {
  // prettier-ignore
  test.each([
    ['Map of a function assigned a literal', ['Map', 'f', 'L']],
    ['Map of a function defined with :=', ['Map', 'g', 'L']],
    ['Map over a list of a stated length', ['Map', 'h', 'L3']],
    ['Map of a function of two parameters over two lists', ['Map', 'k', 'L', 'L']],
    ['Sum of a Map', ['Sum', ['Map', 'g', 'L']]],
    ['Filter by a predicate', ['Filter', 'L', 'p']],
    ['Count by a predicate', ['Count', 'L', 'p']],
    ['Any and All by a predicate', ['And', ['Any', 'L', 'p'], ['Not', ['All', 'L', 'p']]]],
  ])('%s', (_, json) => {
    check(json);
  });

  test('a function of another arity is an error of the canonical form', () => {
    expect(failure(() => js(['Map', 'k', 'L']))).toMatch(/static type error/);
  });
});

describe('IR: Sort by a key or a comparator', () => {
  // prettier-ignore
  test.each([
    ['by a key literal', ['Sort', 'L', lambda(['Abs', 't'], 't')]],
    ['by a negated key (descending)', ['Sort', 'L', lambda(['Negate', 't'], 't')]],
    ['by a user function as the key', ['Sort', 'L', 'g']],
    ['by a library operator as the key', ['Sort', 'L', 'Abs']],
    ['a list of a stated length by a key', ['Sort', 'L3', lambda(['Mod', 't', 2], 't')]],
    ['ties of a key keep their order', ['Sort', ['List', 3, -3, 1, -1, 2, -2, 'x'], lambda(['Abs', 't'], 't')]],
    ['by a boolean comparator', ['Sort', 'L', lambda(['Less', 'a', 'b'], 'a', 'b')]],
    ['by a descending comparator', ['Sort', 'L', lambda(['Greater', 'a', 'b'], 'a', 'b')]],
    ['by a numeric comparator', ['Sort', 'L', lambda(['Subtract', 'b', 'a'], 'a', 'b')]],
    ['by a library operator of two operands', ['Sort', 'L', 'Subtract']],
    ['by a user comparator of two parameters', ['Sort', 'L', 'k']],
    ['ties of a comparator keep their order', ['Sort', ['List', 3, -3, 1, -1, 2, -2, 'x'], lambda(['Less', ['Abs', 'a'], ['Abs', 'b']], 'a', 'b')]],
    ['a comparator that is not a strict order (`<=`)', ['Sort', ['List', 3, -3, 1, -1, 2, -2, 'x'], lambda(['LessEqual', ['Abs', 'a'], ['Abs', 'b']], 'a', 'b')]],
    ['a Range by a comparator', ['Sort', ['Range', 1, 'n'], lambda(['Greater', 'a', 'b'], 'a', 'b')]],
    ['integers by a comparator', ['Sort', 'I', lambda(['Greater', 'a', 'b'], 'a', 'b')]],
  ])('%s', (_, json) => {
    check(json);
  });

  // prettier-ignore
  test.each([
    ['a variadic operator (the interpreter reads its signature)', ['Sort', 'L', 'Max'], /`Sort` by a variadic operator/],
    ['a comparator with an effect', ['Sort', 'L', lambda(['Less', 'a', ['Multiply', 'b', ['Random']]], 'a', 'b')], /`Sort` by a comparator with an effect/],
  ])('declines %s', (_, json, cause) => {
    expect(failure(() => js(json))).toMatch(cause);
  });

  test('GLSL and the interval mode decline it', () => {
    expect(
      failure(() =>
        js(['Sort', 'L3', lambda(['Abs', 't'], 't')], { to: 'glsl' })
      )
    ).toMatch(/ordering/);
    expect(
      failure(() =>
        js(['Sort', 'L3', lambda(['Less', 'a', 'b'], 'a', 'b')], { to: 'glsl' })
      )
    ).toMatch(/sortby/);
  });
});

describe('the forms the interpreter reads another way decline', () => {
  test('Sort by a name whose type does not require one argument', () => {
    // The interpreter calls `Floor(a, b)` as a comparator: `Floor` has an
    // optional second parameter.
    for (const g of ['Floor', 'Round', 'Ln'])
      expect(failure(() => js(['Sort', 'L', g]))).toMatch(/`Sort` by a function/);
  });

  test('Contains and IndexOf of a value the interpreter holds exactly', () => {
    for (const json of [
      ['Contains', ['List', ['Rational', 1, 3], 2], 'x'],
      ['IndexOf', 'L', ['Rational', 1, 3]],
      ['IndexOf', 'I', ['Max', ['List', ['Rational', 1, 3]]]],
      ['Contains', 'L', 'Pi'],
      ['Contains', ['Range', 0, 1, 0.1], 'x'],
      ['Contains', ['Map', ['Function', ['Divide', 't', 3], 't'], 'I'], 'x'],
      ['Block', ['Declare', 'q', 'real', ['Rational', 1, 3]], ['IndexOf', 'L', 'q']],
    ])
      expect(failure(() => js(json))).toMatch(/may hold exactly/);
    // Doubles on both sides compile.
    expect(js(['Contains', 'L', 'x']).run({ L: [0.5, 2], x: 2 })).toBe(true);
    expect(js(['IndexOf', 'I', 'n']).run({ I: [4, 5], n: 5 })).toBe(2);
  });

  test('a user function declared `function` is a key, by its literal', () => {
    // `f` is declared `function` and holds `t ↦ t^2 + 1`.
    const r = js(['Sort', 'L', 'f']);
    const L = [3, -1, 2, 0.5];
    const expected = ce
      .box(['Sort', ['List', ...L], 'f'])
      .evaluate()
      .ops!.map((x) => x.re);
    expect(r.run({ L })).toEqual(expected);
    expect(expected).toEqual([0.5, -1, 2, 3]);
  });

  test('KroneckerDelta of two NaN operands is 1', () => {
    const r = js(['KroneckerDelta', ['Divide', 'x', 'x'], ['Divide', 'x', 'x']]);
    expect(r.run({ x: 0 })).toBe(1);
    expect(r.run({ x: 2 })).toBe(1);
  });
});

describe('Epsil membership, lookup and projections on JavaScript', () => {
  function program(source: string) {
    const engine = new ComputeEngine();
    engine.declare('keys', 'list<string>');
    engine.declare('key', 'string');
    engine.declare('xs', 'list<real>');
    engine.declare('x', 'real');
    return engine.box(resolveLibraryNames(parseEpsil(source)[0], source, engine));
  }

  const workflow = (name: string) =>
    readFileSync('test/epsil/corpus/workflows/' + name + '.epsil', 'utf8');

  test.each([
    ['ticket-sales', [4, 39]],
    ['qualifying', ['Li', 'Bo', 'Ana']],
  ] as const)('runs the complete %s workflow', (name, expected) => {
    const expr = program(workflow(name));
    const result = compile(expr, IR);
    expect(read(expr.evaluate({ materialization: true }))).toEqual(expected);
    expect(result.run!({})).toEqual(expected);
  });

  test('a short prefix cannot yield a partial column', () => {
    const expr = program(workflow('qualifying').replace('..3', '..6'));
    const result = compile(expr, IR);
    expect(expr.evaluate().symbol).toBe('Missing');
    expect(() => result.run!({})).toThrow(/span/);
    expect(() => compile(program('isMissing([{a:1}][..2]["a"])'), IR)).toThrow();
  });

  test('set filters retain order and repeats, including normalized text', () => {
    for (const source of ['keys[set("é","pear")]', 'keys |> set("é","pear")']) {
      const result = compile(program(source), IR);
      expect(result.run!({ keys: ['pear', 'Pear', 'e\u0301', 'pear'] }))
        .toEqual(['pear', 'é', 'pear']);
      expect(result.run!({ keys: [] })).toEqual([]);
    }
  });

  test('a set filter, price lookup and sum share one traversal', () => {
    const expr = program('keys[set("é","pear")] |> { "é": 3, pear: 2 } |> sum');
    const result = compile(expr, IR);
    expect(result.run!({ keys: ['pear', 'e\u0301', 'refund', 'pear'] })).toBe(7);
    expect(result.run!({ keys: [] })).toBe(0);
    expect(result.code).not.toContain('.push(');
    expect(result.code.match(/_SYS\.tel\(/g)).toHaveLength(1);
  });

  test('uses literals behind locals and computes prices and fields', () => {
    const filtered = compile(program('let a = [3,4,3]\na |> set(3,5)'), IR);
    expect(filtered.run!({})).toEqual([3, 3]);
    const scalar = compile(program('let n = 3\nn |> set(3,5)'), IR);
    expect(scalar.run!({})).toBe(true);
    const price = compile(program('keys |> {pear:x^2}'), IR);
    expect(price.run!({ keys: ['pear', 'pear'], x: 3 })).toEqual([9, 9]);
    const record = compile(program('let p = {age:x, score:3}\np[["score","age"]]'), IR);
    expect(record.run!({ x: 7 })).toEqual({ score: 3, age: 7 });
  });

  test('dictionary lookup treats a string as one key and checks own keys', () => {
    const prices = '{pear:2, apple:3}';
    const one = compile(program('key |> ' + prices), IR);
    expect(one.run!({ key: 'pear' })).toBe(2);
    expect(one.run!({ key: 'constructor' })).toBeNaN();
    expect(compile(program('"unknown" |> ' + prices), IR).run!({})).toBeNaN();
    const many = compile(program('keys |> ' + prices), IR);
    expect(many.run!({ keys: ['apple', 'pear', 'none', 'apple'] }))
      .toEqual([3, 2, NaN, 3]);
    expect(many.run!({ keys: [] })).toEqual([]);
    expect(compile(program('keys |> {a:"one"}'), IR).run!({ keys: ['a', 'b'] }))
      .toEqual(['one', undefined]);
    expect(compile(program('[1,2] |> {lo:min,hi:max}'), IR).run!({}))
      .toEqual({ lo: 1, hi: 2 });
  });

  test('projects each row in requested field order', () => {
    const rows = '[{name:"Ada",age:36},{name:"Grace",age:85}]';
    const run = (s: string) => compile(program(s), IR).run!({});
    expect(run(rows + '["age"]')).toEqual([36, 85]);
    const result = run(rows + '[["age","name"]]') as object[];
    expect(result).toEqual([{ age: 36, name: 'Ada' }, { age: 85, name: 'Grace' }]);
    expect(result.map(Object.keys)).toEqual([['age', 'name'], ['age', 'name']]);
    expect(run('{a:1,b:2}[["b","c"]]')).toEqual({ b: 2, c: NaN });
    expect(() => run(rows + '[["name","name"]]')).toThrow();
  });

  test.each([
    ['xs[set(1,3)]', [3, 1, 3]],
    ['xs |> set()', []],
    ['xs |> interval(open(0),3)', [3, 1, 3]],
    ['xs[interval(0,open(3))]', [0, 1]],
    ['xs[interval(3,0)]', []],
  ] as const)('%s filters numeric inputs', (source, expected) => {
    const result = compile(program(source), IR);
    expect(result.run!({ xs: [3, -1, 0, 1, 3, 4] })).toEqual(expected);
  });

  test('numeric topics produce booleans', () => {
    const set = compile(program('x |> set(1,3)'), IR);
    expect(set.run!({ x: 1 })).toBe(true);
    expect(set.run!({ x: 1 + Number.EPSILON })).toBe(false);
    expect(compile(program('x |> interval(1,3)'), IR).run!({ x: 3 })).toBe(true);
  });

  test.each([
    '[1/3][set(0.3333333333333333)]',
    '[0.3333333333333333][interval(1/3,1)]',
    '[0.1+0.2][set(0.3)]',
    '"cat" |> set("c","cat")',
  ])('declines %s where simple membership would be wrong', (source) => {
    expect(() => compile(program(source), IR)).toThrow(/membership/);
  });
});
