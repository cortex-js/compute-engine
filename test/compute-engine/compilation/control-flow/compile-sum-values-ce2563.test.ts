/**
 * CE-2563: a value whose type is known only when the code runs (a number, a
 * boolean, a string, a flat list of scalars or a record) compiles to
 * JavaScript. The value of such a sum is the value of its arm. The program
 * moves it (the result of a block or of a function, a local, an argument of
 * a parameter that holds the type of its argument) or tests it (`v is T`);
 * every other read declines. The code tests a type only where the program
 * writes the test.
 *
 * Each program is compiled and run, and its value is compared with the
 * interpreter's.
 */

import { declaredSum } from '../../../../src/compute-engine/compilation/ir/lower-context.js';
import { compile } from '../../../../src/compile.js';
import { createJavaScriptRuntime } from '../../../../src/runtime.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';
import {
  isCharacter,
  isFunction,
  isString,
  isSymbol,
} from '../../../../src/compute-engine/boxed-expression/type-guards.js';

const PRELUDE = `
function g(x: real) { if x > 0 { 1 } else { true } }
function gs(x: real) { if x > 0 { x } else { "neg" } }
function g3(x: real) { if x > 1 { x } else if x > 0 { "mid" } else { false } }
function gd(x: real) -> integer | boolean { if x > 0 { 1 } else { true } }
function id(a) { a }
function idAny(a: any) { a }
function idUnion(a: integer | boolean) { a }
function tested(a: integer | boolean) { if a is boolean { 0 } else { a + 1 } }
function testedAny(a: any) { if a is number { a + 1 } else { 0 } }
`;

/** The points of each program: both sides of 0, and each arm of `g3`. */
const POINTS = [2, 0.5, -2];

/** The value of the interpreter as the compiled code gives it. */
function plain(x: Expression): unknown {
  const json = x.json;
  if (json === 'True') return true;
  if (json === 'False') return false;
  if (isString(x) || isCharacter(x)) return x.string;
  if (isSymbol(x, 'Missing')) return undefined;
  if (isFunction(x, 'Tuple')) return x.ops.map(plain);
  if (x.isCollection) return [...x.each()].map(plain);
  return x.re;
}

type Run = {
  compiled?: unknown[];
  expected: unknown[];
  error?: string;
  code?: string;
};

/** The function `h(x: real) { body }`, compiled and run at `POINTS`. */
function run(body: string, options: object = {}): Run {
  const ce = new ComputeEngine();
  ce.declare('x', 'real');
  const diags = executeEpsil(
    ce,
    `${PRELUDE}\nfunction h(x: real) { ${body} }`
  ).diagnostics.filter((d) => d.severity === 'error');
  if (diags.length > 0) throw new Error(diags.map((d) => d.message).join('; '));
  const call = ce.expr(['h', 'x']);
  let r: any;
  let error: string | undefined;
  try {
    r = compile(call, { to: 'javascript', fallback: false, ...options } as any);
  } catch (e) {
    error = (e as Error).message.split('\n')[0];
  }
  const expected = POINTS.map((x) => {
    ce.assign('x', x);
    return plain(call.evaluate());
  });
  if (error !== undefined) return { error, expected };
  return {
    compiled: POINTS.map((x) => r.run({ x })),
    expected,
    code: `${r.preamble ?? ''}\n${r.code}`,
  };
}

/** The program compiles and gives the interpreter's values, here `values`.
 *  Its code tests a type only when `tests`. */
function same(body: string, values: unknown[], tests: boolean | RegExp = false) {
  const r = run(body);
  expect(r.error).toBeUndefined();
  expect(r.expected).toEqual(values);
  expect(r.compiled).toEqual(r.expected);
  if (tests) expect(r.code).toMatch(tests === true ? /typeof/ : tests);
  else expect(r.code).not.toMatch(/typeof|isArray|instanceof/);
}

const READ = 'known only when the code runs, read by an operator';

function declines(body: string, reason: string, options: object = {}) {
  expect(run(body, options).error).toContain(reason);
}

describe('CE-2563: a value of a type known only when the code runs', () => {
  describe('made and returned', () => {
    test('the arms of an `if`', () => {
      same('if x > 0 { 1 } else { true }', [1, 1, true]);
      same('if x > 0 { x } else { "neg" }', [2, 0.5, 'neg']);
    });
    test('three arms', () => {
      same('if x > 1 { x } else if x > 0 { "mid" } else { false }', [
        2,
        'mid',
        false,
      ]);
    });
    test('an `If` in an arm of an `If` (GitHub #638)', () => {
      const ce = new ComputeEngine();
      ce.declare('n', 'integer');
      const e = ce.expr([
        'If',
        ['Less', 'n', 0],
        'False',
        ['If', ['Less', 'n', 3], 0, 'True'],
      ]);
      const r = compile(e, { to: 'javascript' }) as any;
      expect(r.success).toBe(true);
      const at = (n: number) => {
        ce.assign('n', n);
        return [r.run({ n }), plain(e.evaluate())];
      };
      expect(at(-1)).toEqual([false, false]);
      expect(at(1)).toEqual([0, 0]);
      expect(at(5)).toEqual([true, true]);
    });
    test('a string and a number, of inputs', () => {
      const ce = new ComputeEngine();
      ce.declare('n', 'integer');
      ce.declare('s', 'string');
      const e = ce.expr(['If', ['Less', 'n', 0], 's', 1]);
      const r = compile(e, { to: 'javascript' }) as any;
      expect(r.success).toBe(true);
      ce.assign('s', { str: 'a' });
      for (const n of [1, -1]) {
        ce.assign('n', n);
        expect(r.run({ n, s: 'a' })).toEqual(plain(e.evaluate()));
      }
      expect(r.run({ n: -1, s: 'a' })).toBe('a');
    });
    test('the result of a function', () => {
      same('g(x)', [1, 1, true]);
      same('gs(x)', [2, 0.5, 'neg']);
      same('g3(x)', [2, 'mid', false]);
    });
    test('the result of a function declared with a union', () => {
      same('gd(x)', [1, 1, true]);
    });
  });

  describe('moved', () => {
    test('a local', () => {
      same('let v = g(x); v', [1, 1, true]);
    });
    test('an arm of a conditional', () => {
      same('let v = g(x); if x > 1 { v } else { "s" }', [1, 's', 's']);
    });
    test('an argument of a parameter that holds the type of its argument', () => {
      same('id(g(x))', [1, 1, true]);
      same('idAny(g(x))', [1, 1, true]);
      same('idUnion(g(x))', [1, 1, true]);
    });
    test('an identity call preserves what the producer proves about numbers', () => {
      same(
        'let v = idAny(g(x)); if v is integer { v + 1 } else { 0 }',
        [2, 2, 0],
        true
      );
      declines(
        'let v = idAny(gs(x)); if v is integer { 1 } else { 2 }',
        'of which an arm neither proves nor excludes `integer`'
      );
    });
    test('a local declared with a union', () => {
      same('let v: real | string = if x > 0 { x } else { "neg" }; v', [
        2,
        0.5,
        'neg',
      ]);
      same('let v: real | string = x; v', [2, 0.5, -2]);
    });
    test('a local declared with a union that an arm writes', () => {
      same('let v: real | string = 0; if x > 0 { v = "pos" }; v', [
        'pos',
        'pos',
        0,
      ]);
      same('let v: integer | boolean = 0; v = g(x); v', [1, 1, true]);
    });
  });

  describe('tested', () => {
    test('`v is T` and the other arm', () => {
      same('let v = g(x); if v is boolean { 0 } else { v + 1 }', [2, 2, 0], true);
      same('let v = g(x); if v is integer { v * 2 } else { -1 }', [2, 2, -1], true);
      same('let v = g(x); if v is number { v * 2 } else { -1 }', [2, 2, -1], true);
    });
    test('the code tests the type once, where the program does', () => {
      const r = run('let v = g(x); if v is boolean { 0 } else { v + 1 }');
      expect(r.code?.match(/typeof/g)?.length).toBe(1);
      expect(r.code).toContain("=== 'boolean'");
    });
    test('`Not` and `And` of a test', () => {
      same(
        'let v = g(x); if !(v is boolean) { v * 2 } else { if v { 10 } else { 20 } }',
        [2, 2, 10],
        true
      );
      same(
        'let v = g(x); if v is integer && x > 1 { v + 100 } else { 0 }',
        [101, 0, 0],
        true
      );
    });
    test('three arms, one test after the other', () => {
      same(
        'let v = g3(x); if v is string { 1 } else if v is boolean { 2 } else { v + 10 }',
        [12, 1, 2],
        true
      );
    });
    test('a test that leaves two arms', () => {
      same('let v = g3(x); if v is real { v + 10 } else { v }', [12, 'mid', false], true);
    });
    test('the value of an arm read by operators', () => {
      same(
        'let v = g(x); if v is boolean { 0 } else { sqrt(v) + v^2 }',
        [2, 2, 0],
        true
      );
      same(
        'let v = g(x); if v is boolean { 0 } else if v > 0 { 7 } else { 8 }',
        [7, 7, 0],
        true
      );
      same(
        'let v = gs(x); if v is string { if v == "neg" { 1 } else { 2 } } else { v }',
        [2, 0.5, 1],
        true
      );
    });
    test('the same test twice', () => {
      same(
        'let v = g(x); let a = if v is boolean { 0 } else { v + 1 }; let b = if v is boolean { 1 } else { v * 2 }; a + b',
        [4, 4, 1],
        true
      );
    });
    test('a parameter that holds the value', () => {
      same('tested(g(x))', [2, 2, 0], true);
      same('testedAny(g(x))', [2, 2, 0], true);
    });
    test('a local declared with a union that an arm writes', () => {
      same(
        'let v: real | string = 0; if x > 0 { v = "pos" }; if v is string { 1 } else { v - 1 }',
        [1, 1, -1],
        true
      );
    });
  });

  describe('lists of scalar sums (#638)', () => {
    test('move and select through a function with scalar and list specializations', () => {
      same('[g(x), 2]', [[1, 2], [1, 2], [true, 2]]);
      same('idAny([g(x), "a", false])', [
        [1, 'a', false], [1, 'a', false], [true, 'a', false],
      ]);
      same(
        'let a = idAny([g(x), 2]); let b = idAny(g(x)); if b is boolean { length(a) } else { b + 2 }',
        [3, 3, 2], true
      );
      same(
        'let v = idAny([g(x), 2])[1]; if v is boolean { 0 } else { v + 1 }',
        [2, 2, 0], true
      );
    });

    const map = [
      'Map',
      ['Function', ['If', ['Less', 'i', 2], 0, 'True'], 'i'],
      ['Range', 1, 'n'],
    ];

    const box = (ce: ComputeEngine, expr: unknown) =>
      ce.box(expr as Parameters<ComputeEngine['box']>[0]);

    function check(expr: unknown) {
      const ce = new ComputeEngine();
      ce.declare('n', 'integer');
      const e = box(ce, expr);
      const r = compile(e, { fallback: false });
      for (const n of [-2, 0, 1, 2, 3, 4, 33]) {
        const expected = plain(e.subs({ n: ce.number(n) }).evaluate());
        expect(r.run!({ n } as never)).toEqual(expected);
      }
    }

    test('a callback tests the element before using it as a number', () => {
      const body = [
        'If', ['MatchesType', 'v', ['TypeFrom', "'boolean'"]], 0, ['Add', 'v', 1],
      ];
      check(['Map', ['Function', body, 'v'], map]);
      check(['Map', ['Function', 'v', 'v'], map]);
      check(['Apply', ['Function', body, 'v'], ['AssertPresent', ['At', map, 1]]]);
      check(['IsMissing', ['First', ['List', ['If', ['Equal', 'n', 0], 'NaN', 'True']]]]);
    });

    test('a callback uses string operations only in the narrowed arm', () => {
      const mixed = [
        'Map', ['Function', ['If', ['Equal', 'i', 1], 0, "'a🌱b'"], 'i'], map[2],
      ];
      const test = ['MatchesType', 'v', ['TypeFrom', "'string'"]];
      const apply = (body: unknown) => ['Map', ['Function', body, 'v'], mixed];
      const engine = new ComputeEngine();
      engine.declare('n', 'integer');
      for (const read of [
        ['Length', 'v'], ['StartsWith', 'v', "'a'"], ['EndsWith', 'v', "'a'"],
      ]) {
        check(apply(['If', test, read, 0]));
        check(apply(['If', ['Not', test], 0, read]));
        expect(() => compile(box(engine, apply(read)), { fallback: false })).toThrow();
      }
    });

    test('slices move mixed elements and preserve their types for a later Map', () => {
      const mixed = [
        'Map', ['Function', ['If', ['Equal', 'i', 2], "'two'",
          ['If', ['Equal', 'i', 1], 0, 'False']], 'i'], map[2],
      ];
      const count = ['Subtract', 'n', 3];
      for (const slice of [
        ['Reverse', mixed], ['Rest', mixed], ['Most', mixed],
        ['Take', mixed, count], ['Drop', mixed, count],
        ['Take', mixed, -2], ['Drop', mixed, -2],
      ]) check(slice);
      const reversed = ['Reverse', ['Take', map, -2]];
      const score = ['If', ['MatchesType', 'v', ['TypeFrom', "'boolean'"]],
        1, ['Add', 'v', 2]];
      check(['Map', ['Function', score, 'v'], reversed]);
      check(['IsMissing', ['At', reversed, 2]]);
    });

    test('a seeded fold tests the current element and keeps a numeric accumulator', () => {
      const test = ['MatchesType', 'v', ['TypeFrom', "'boolean'"]];
      const step = ['Add', 'a', ['If', test, 1, 'v']];
      const typed = ['Function', step, ['Typed', 'a', "'integer'"],
        ['Typed', 'v', "'integer | boolean'"]];
      for (const f of [typed, ['Function', step, 'a', 'v']]) {
        check(['Fold', f, 7, map]);
        check(['Fold', f, 7, ['Take', map, 0]]);
        check(['Fold', f, 7, ['Filter', map, ['Function', test, 'v']]]);
      }
    });

    describe('seeded folds carrying a choice (#638)', () => {
      function sample(body: string) {
        const engine = new ComputeEngine();
        engine.declare('n', 'integer');
        engine.declare('inputList', 'list<integer>');
        const { diagnostics } = executeEpsil(engine, `
type Pt = tuple<x: integer>
type Vec = tuple<x: integer>
function sample(n: integer) { ${body} }`);
        expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
        return engine.expr(['sample', 'n']);
      }

      test.each([
        'fold((a,i) => if i > 3 { i } else { a }, false, 1..n)',
        'fold((a,i) => if i > 3 { [i] } else { a }, false, 1..n)',
        'fold((a,i) => if i > 3 { "yes" } else { a }, false, 1..n)',
        'fold((a,i) => if i > 3 { false } else { a }, 0, 1..n)',
        'fold((a,i) => if i > 1 { false } else { a }, [n], 1..n)',
        'fold((a,i) => if i > 1 { a } else { false }, if n > 1 { false } else { n }, 1..n)',
        'fold((a,i) => if i > 1 { a } else { [i] }, if n == 0 { false } else { [n] }, 1..n)',
      ])('moves alternatives without an implicit type test in %s', (body) => {
        const e = sample(body);
        const r = compile(e, { fallback: false });
        expect(`${r.preamble ?? ''}\n${r.code}`).not.toMatch(/typeof|isArray|instanceof/);
        for (const n of [0, 1, 3, 4, 5])
          expect(r.run!({ n } as never)).toEqual(plain(e.subs({ n }).evaluate()));
      });

      test.each([
        'fold((a,i) => if a is boolean { i } else { false }, false, 1..n)',
        'let v = fold((a,i) => if i > 3 { [i] } else { a }, false, 1..n); if v is boolean { 0 } else { length(v) }',
        'let v = fold((a,i) => if i > 2 { Vec(1) } else { a }, Pt(1), 1..n); v is Pt',
        'let v = fold((a,i) => if a is Pt { Vec(1) } else { Pt(1) }, Pt(1), 1..n); v is Vec',
      ])('tests alternatives across iterations and after loading %s', (body) => {
        const e = sample(body);
        const r = compile(e, { fallback: false });
        const loaded = createJavaScriptRuntime().load(JSON.parse(JSON.stringify(r)));
        for (const n of [0, 1, 2, 3, 4, 5]) {
          const expected = plain(e.subs({ n }).evaluate());
          expect(r.run!({ n } as never)).toEqual(expected);
          expect(loaded({ n })).toEqual(expected);
        }
      });

      test.each([
        'fold((a,i) => if i > 3 { "yes" } else { a }, if n == 0 { false } else { n }, 1..n)',
        'fold((a,i) => if i > 3 { [i,i] } else { a }, if n == 0 { false } else { [n] }, 1..n)',
      ])('declines a step outside the seed layout in %s', (body) => {
        const e = sample(body);
        expect(() => compile(e, { fallback: false })).toThrow('outside the accumulator');
      });

      test.each([
        'fold((a,i) => if i > 1 { false } else { a }, inputList, 1..n)',
        'let xs = map(i => if i == 1 { false } else { i }, 1..n); fold((a,i) => a, xs[1], 1..n)',
        'let xs = map(i => if i == 1 { false } else { i }, 1..n); fold((a,i) => xs[n+1], if n > 0 { false } else { n }, 1..n)',
      ])('declines a host list or a possibly absent choice in %s', (body) => {
        const e = sample(body);
        expect(() => compile(e, { fallback: false })).toThrow('carried by a loop');
      });
    });

    test('Filter keeps the original values and their alternatives', () => {
      const test = ['MatchesType', 'v', ['TypeFrom', "'boolean'"]];
      const kept = ['Filter', map, ['Function', test, 'v']];
      check(kept);
      check(['Length', kept]);
      check(['First', kept]);
      check(['Map', ['Function', ['If', test, 1, 0], 'v'], kept]);
      const mixed = ['Map', ['Function', ['If', ['Equal', 'i', 1],
        "'first'", ['If', ['Equal', 'i', 2], 0, 'False']], 'i'], map[2]];
      check(['Filter', mixed, ['Function', ['Not', test], 'v']]);
    });

    test('counts and searches bind mixed elements to the predicate', () => {
      const isBoolean = ['MatchesType', 'v', ['TypeFrom', "'boolean'"]];
      for (const input of [map, ['Take', map, 0], ['Drop', map, 1]]) {
        check(['Count', input]);
        check(['IsEmpty', input]);
        for (const head of ['Count', 'CountIf', 'Any', 'All', 'IndexWhere']) {
          check([head, input, ['Function', isBoolean, 'v']]);
          check([head, input, ['Function', ['If', isBoolean, 'v', ['Equal', 'v', 0]], 'v']]);
        }
      }
    });

    test('Find keeps the first matching value and marks a miss', () => {
      const mixed = [
        'Map', ['Function', ['If', ['Equal', 'i', 1], 0,
          ['If', ['Equal', 'i', 2], 'False', "'later'"]], 'i'], map[2],
      ];
      for (const kind of ['number', 'boolean', 'string']) {
        const predicate = ['Function', ['MatchesType', 'v', ['TypeFrom', `'${kind}'`]], 'v'];
        for (const list of [mixed, ['Take', mixed, 0]]) {
          const found = ['Find', list, predicate];
          check(found);
          check(['IsMissing', found]);
          check(['Coalesce', found, "'none'"]);
        }
      }
      const found = ['Find', mixed, ['Function', 'True', 'v']];
      const engine = new ComputeEngine();
      engine.declare('n', 'integer');
      const test = ['MatchesType', 'item', ['TypeFrom', "'number'"]];
      const read = (v: unknown) => ['Block', ['Declare', 'item', 'unknown', v], test];
      expect(() => compile(box(engine, read(found)), { fallback: false }))
        .toThrow('possibly absent');
      check(read(['AssertPresent', found]));
    });

    test('no implicit narrowing through a predicate or a loop', () => {
      const ce = new ComputeEngine();
      ce.declare('n', 'integer');
      const predicate = ['Function', ['MatchesType', 'v', ['TypeFrom', "'number'"]], 'v'];
      const kept = ['Filter', map, predicate];
      for (const expr of [
        ['Sum', kept],
        ['Any', map],
        ['All', map],
        ...['Count', 'Any', 'All'].map((head) => [head, map, ['Function', 'v', 'v']]),
        ['Filter', map, ['Function', 'v', 'v']],
        ['Fold', ['Function', ['Add', 'a', 'v'], 'a', 'v'], 0, kept],
        ['Fold', ['Function', 'v', 'a', 'v'], 0, map],
        ['Reduce', map, ['Function', 'a', 'a', 'v']],
      ])
        expect(() => compile(box(ce, expr), { fallback: false })).toThrow();
      const missing = ['List', ['At', map, 2]];
      expect(() =>
        compile(box(ce, ['Filter', missing, predicate]), { fallback: false })
      ).toThrow('possibly absent');
    });

    test('materialized and direct reads of a Map', () => {
      for (const list of [
        map,
        ['Map', ['Function', ['If', ['Equal', 'i', 1], "'a'",
          ['If', ['Equal', 'i', 2], 0, 'False']], 'i'], map[2]],
        ['Map', map[1], ['List', 1, 2, 3]],
        ['Map', map[1], ['List']],
      ]) {
        check(list);
        for (const op of ['Length', 'First', 'Last']) check([op, list]);
        for (const k of [-1, 1, 2, 4, 'n']) check(['At', list, k]);
      }
    });

    test('discharge a possibly absent element before narrowing', () => {
      const at = ['At', map, 2];
      const tested = (v: unknown) => [
        'Block', ['Declare', 'v', 'unknown', v],
        ['If', ['MatchesType', 'v', ['TypeFrom', "'boolean'"]], 0, ['Add', 'v', 1]],
      ];
      check(['IsMissing', at]);
      check(tested(['Coalesce', at, 42]));
      const ce = new ComputeEngine();
      ce.declare('n', 'integer');
      const build = (v: unknown) =>
        compile(box(ce, tested(v)), { fallback: false });
      expect(() => build(at)).toThrow('possibly absent');
      // A known position can still contain a missing value after a slice.
      const selected = ['First', ['Reverse', ['List', at]]];
      check(['IsMissing', selected]);
      expect(() => build(selected)).toThrow('possibly absent');
      const r = build(['AssertPresent', at]);
      expect(r.run!({ n: 3 } as never)).toBe(0);
      expect(() => r.run!({ n: 1 } as never)).toThrow('expected-present');
    });

    test('a complex result on the real lane is not missing', () => {
      const ce = new ComputeEngine();
      ce.declare('x', 'real');
      const choice = ['If', ['Less', 'x', 0], ['Sqrt', 'x'], 'False'];
      for (const value of [
        choice,
        ['First', ['List', choice]],
        ['At', ['Map', ['Function', choice, 'i'], ['Range', 1, 3]], 1],
        ['Apply', ['Function', 'v', 'v'], choice],
      ]) {
        const missing = box(ce, ['IsMissing', value]);
        expect(missing.subs({ x: ce.number(-4) }).evaluate().json).toBe('False');
        for (const expr of [
          missing,
          box(ce, ['Coalesce', value, 42]),
          box(ce, ['AssertPresent', value]),
        ])
          expect(() => compile(expr, { fallback: false })).toThrow();
      }
    });

    test('no implicit arithmetic, sorting, reduction, nested lists or other modes', () => {
      const ce = new ComputeEngine();
      ce.declare('n', 'integer');
      for (const expr of [
        ['Add', ['At', map, 1], 1], ['Sort', map], ['Sum', map], ['List', map],
        ['Sum', ['Reverse', map]], ['Add', ['First', ['Rest', map]], 1],
      ])
        expect(() => compile(box(ce, expr), { fallback: false })).toThrow();
      for (const options of [
        { to: 'glsl' }, { to: 'interval-js' }, { mode: 'bigint' },
      ] as const)
        expect(() =>
          compile(box(ce, map), { ...options, fallback: false })
        ).toThrow();
    });
  });

  describe('list and record arms (#638)', () => {
    const isZero = ['Equal', 'n', 0];
    const choice = ['If', isZero, 0, ['List', 1]];
    const row = ['List', ['At', 's', 1]];
    const replace = (v: unknown) => [
      'Apply',
      ['Function', ['ReplaceAt', 's', 2, v], ['Typed', 's', "'list<any>'"]],
      ['List', 0, 0],
    ];
    const fold = (source: unknown) => [
      'Fold',
      [
        'Function',
        ['Join', 'a', ['List', ['If', ['Equal', 'i', 0], 0, ['List', 'i']]]],
        ['Typed', 'a', "'list<any>'"],
        'i',
      ],
      ['List'],
      source,
    ];
    const ce = new ComputeEngine();
    ce.declare('n', 'integer');
    ce.declare('L', 'list<integer^2>');
    const box = (x: unknown) => ce.box(x as Parameters<ComputeEngine['box']>[0]);
    function check(x: unknown) {
      const e = box(x);
      const r = compile(e, { fallback: false });
      for (const n of [-2, 0, 1, 2, 3, 19]) {
        const expected = plain(e.subs({ n: ce.number(n) }).evaluate());
        expect(r.run!({ n } as never)).toEqual(expected);
      }
      return r;
    }

    test('tuple and list identities survive a map and a type test', () => {
      const tuple = ['Tuple', 1, 3];
      const list = ['List', 1, 3];
      const pair = ['If', isZero, tuple, list];
      const is = (kind: string) => ['MatchesType', 'v', ['TypeFrom', `'${kind}'`]];
      const read = (body: unknown) =>
        ['Block', ['Declare', 'v', 'unknown', pair], body];
      for (const x of [pair, ['If', isZero, 0, tuple]]) {
        const r = check(x);
        expect(r.preamble ?? '').not.toContain('WeakSet');
      }
      check(read(is('tuple')));
      check(read(is('list')));
      check(read(['If', is('tuple'), ['At', 'v', 1], ['At', 'v', 2]]));
      const mixed = [
        'Map',
        ['Function', ['If', ['Equal', 'i', 1], tuple, list], 'i'],
        ['Range', 1, 'n'],
      ];
      const predicate = ['Function', is('tuple'), 'v'];
      check(['Map', predicate, mixed]);
      check(['Count', mixed, predicate]);
      check(['IsMissing', ['If', isZero, ['Tuple', 'NaN', 'NaN'], ['List', 'NaN', 'NaN']]]);
    });

    test('a function preserves the field layout and the nominal type', () => {
      const engine = new ComputeEngine();
      engine.declare('n', 'integer');
      const { diagnostics } = executeEpsil(engine, `
type Pt = tuple<x: integer, y: integer>
function point(n: integer) { if n == 1 { Pt(n,3) } else { false } }
function record(n: integer) { if n == 1 { {score: n} } else { false } }
function pair(n: integer) { if n == 1 { (n,true) } else { false } }
function named(n: integer) { let v = point(n); v is Pt }
function positional(n: integer) { let v = point(n); v is tuple }
function coord(n: integer) { let v = point(n); if v is boolean { 0 } else { v.x } }
function score(n: integer) { let v = record(n); if v is boolean { 0 } else { v.score } }
function firstValue(n: integer) { let v = pair(n); if v is boolean { 0 } else { v[1] } }
`);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      for (const name of ['named', 'positional', 'coord', 'score', 'firstValue']) {
        const e = engine.expr([name, 'n']);
        const r = compile(e, { fallback: false });
        for (const n of [1, 2])
          expect(r.run!({ n } as never)).toEqual(
            plain(e.subs({ n: engine.number(n) }).evaluate())
          );
      }
    });

    test('make and move the value without inserting a type test', () => {
      const c = replace(['If', isZero, 0, row]);
      const d = replace(row);
      for (const x of [
        choice, c, d, fold(['Range', 1, 'n']), fold(['List']),
        ['Join', c, d], ['ReplaceAt', d, -1, ['List', 1]],
        ['Map', ['Function', choice, 'i'], ['Range', 1, 'n']],
      ]) {
        const r = check(x);
        expect(r.code).not.toMatch(/typeof|Array\.isArray/);
      }
    });

    test('a generated list carries its length into the selected arm', () => {
      const range = ['Range', 1, 'n'];
      const test = ['MatchesType', 'v', ['TypeFrom', "'list'"]];
      for (const list of [
        range,
        ['Map', ['Function', ['Add', 'i', 1], 'i'], range],
        ['Filter', range, ['Function', ['Greater', 'i', 1], 'i']],
      ]) {
        const value = ['If', isZero, 'False', list];
        expect(check(value).code).not.toContain('Array.isArray');
        for (const read of [['Length', 'v'], ['Sum', 'v']])
          check(['Block', ['Declare', 'v', 'unknown', value], ['If', test, read, 0]]);
      }
    });

    test('a single list test selects numeric lists of different lengths', () => {
      const one = ['List', 1];
      const two = ['List', 2.5, 3];
      const next = ['Equal', 'n', 1];
      const test = ['MatchesType', 'v', ['TypeFrom', "'list'"]];
      for (const value of [
        ['If', isZero, 'False', ['If', next, one, two]],
        ['If', isZero, 'False', ['If', next, ['List'], two]],
        ['If', isZero, two, ['If', next, 'False', one]],
        ['If', isZero, one, ['If', next, 'False', two]],
        ['If', isZero, ['If', next, 0, two], ['If', next, 'True', ['Range', 1, 'n']]],
      ]) {
        expect(check(value).code).not.toMatch(/typeof|Array\.isArray/);
        for (const head of ['Length', 'Sum'])
          check(['Block', ['Declare', 'v', 'unknown', value],
            ['If', test, [head, 'v'], 0]]);
      }
    });

    test('each mapped list carries its own length', () => {
      const item = ['If', ['Equal', 'i', 1], 0, ['Range', 1, 'i']];
      const values = ['Map', ['Function', item, 'i'], ['Range', 1, 'n']];
      check(values);
      const test = ['MatchesType', 'v', ['TypeFrom', "'list'"]];
      check(['Map', ['Function', ['If', test, ['Length', 'v'], 0], 'v'], values]);
    });

    test('a slice keeps a list arm in one position without a type test', () => {
      const values = replace(['If', isZero, 0, row]);
      const reversed = ['Reverse', values];
      for (const slice of [
        reversed, ['Rest', values], ['Most', reversed],
        ['Take', values, -1], ['Drop', values, 1],
      ])
        expect(check(slice).code).not.toMatch(/typeof|Array\.isArray/);
      check([
        'Block',
        ['Declare', 'v', 'unknown', ['First', reversed]],
        ['If', ['MatchesType', 'v', ['TypeFrom', "'list'"]], ['Length', 'v'], 0],
      ]);
    });

    test('a filtered list arm is one element in a subsequent fold', () => {
      const values = fold(['Range', 0, 'n']);
      const test = ['MatchesType', 'v', ['TypeFrom', "'list'"]];
      const kept = ['Filter', values, ['Function', test, 'v']];
      check(kept);
      check(['Count', values, ['Function', test, 'v']]);
      const find = (l: unknown) => ['Find', l, ['Function', test, 'v']];
      const found = box(find(values));
      const r = compile(found, { fallback: false });
      // At n = 0 the fold materializes [0], so the interpreter sees a
      // numeric list. The compiled element type still has a list arm.
      expect(found.subs({ n: ce.number(0) }).evaluate().isNaN).toBe(true);
      expect(r.run!({ n: 0 } as never)).toBeUndefined();
      expect(r.run!({ n: 2 } as never)).toEqual([1]);
      const mapped = ['Map', ['Function', ['If', ['Equal', 'i', 0], 0, ['List', 'i']], 'i'],
        ['Range', 0, 'n']];
      check(find(mapped));
      check(['IsMissing', find(mapped)]);
      check(['Coalesce', find(mapped), 99]);
      const step = ['Add', 'a', ['If', test, ['First', 'v'], 'v']];
      for (const list of [values, kept])
        check(['Fold', ['Function', step, 'a', 'v'], 0, list]);
    });

    test('the explicit test restores the selected list and its width', () => {
      same(
        'let v = if x > 0 { [1] } else { 0 }; if v is list { length(v) } else { v + 2 }',
        [1, 1, 2], /Array\.isArray/
      );
      same(
        'let v = if x > 0 { [1] } else { 0 }; if v is number { v + 2 } else { v[1] }',
        [1, 1, 2], true
      );
      same('[if x > 0 { [1] } else { 0 }]', [[[1]], [[1]], [0]]);
      const r = check([
        'Block',
        ['Declare', 'v', 'unknown', ['At', replace(['If', isZero, 0, row]), 2]],
        ['If', ['MatchesType', 'v', ['TypeFrom', "'list'"]], ['First', 'v'], 42],
      ]);
      expect(r.code).toContain('Array.isArray');
    });

    test('a bottom member cannot add boolean or string arms to a list result', () => {
      const t = ce.type('integer | never | list<integer^2>').type;
      expect(declaredSum(t, 'result')?.arms).toEqual([
        { lane: 'integer', shape: [] },
        { lane: 'integer', shape: [2] },
      ]);
      expect(declaredSum(t, 'scalar')).toBeUndefined();
    });

    test('a named function can return a list whose length depends on its input', () => {
      for (const result of [
        '',
        ' -> boolean | list<integer>',
        ' -> boolean | list<real>',
        ' -> boolean | list<integer^?>',
      ]) {
        const engine = new ComputeEngine();
        engine.declare('n', 'integer');
        const { diagnostics } = executeEpsil(
          engine,
          `function items(n: integer)${result} { if n == 1 { false } else { 1..n } }
           function size(n: integer) { let v = items(n); if v is list { length(v) } else { 0 } }`
        );
        expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
        for (const name of ['items', 'size']) {
          const e = engine.expr([name, 'n']);
          const r = compile(e, { fallback: false });
          for (const n of [1, 2, 3, 19])
            expect(r.run!({ n } as never)).toEqual(
              plain(e.subs({ n: engine.number(n) }).evaluate())
            );
        }
      }
    });

    test('distinguish pairs from triples by arity', () => {
      const pair = ['Tuple', 1, 2];
      const triple = ['Tuple', 1, 2, 3];
      const pick = ['If', isZero, pair, triple];
      const isPair = ['MatchesType', 'v', ['TypeFrom', "'tuple<number,number>'"]];
      const read = (x: unknown, body: unknown) =>
        ['Block', ['Declare', 'v', 'unknown', x], body];
      const coord = ['If', isPair, ['At', 'v', 2], ['At', 'v', 3]];
      check(pick);
      const r = check(read(pick, coord));
      expect(r.preamble ?? '').not.toContain('WeakSet');
      expect(r.code).not.toContain('Array.isArray');
      const mixed = ['If', ['Equal', 'n', 1], ['List', 1, 2], pick];
      check(read(mixed, isPair));
      check(read(mixed, ['MatchesType', 'v', ['TypeFrom', "'tuple'"]]));
      check(read(mixed, [
        'If', ['MatchesType', 'v', ['TypeFrom', "'list'"]], 0, coord,
      ]));
      const items = [
        'Map',
        ['Function', ['If', ['Equal', 'i', 1], pair, triple], 'i'],
        ['Range', 1, 'n'],
      ];
      check(['Map', ['Function', isPair, 'v'], items]);
      check(['IsMissing', [
        'If', isZero, ['Tuple', 'NaN', 'NaN'], ['Tuple', 'NaN', 'NaN', 3],
      ]]);
      check(['IsMissing', [
        'If', isZero, ['Tuple', 'NaN', 1], ['Tuple', 'NaN', 'NaN', 'NaN'],
      ]]);
    });

    test('read common tuple fields without a type test', () => {
      const pair = ['Tuple', 1, 2];
      const triple = ['Tuple', 3.5, 4, 5];
      const pick = ['If', isZero, pair, triple];
      const read = (x: unknown, body: unknown) =>
        ['Block', ['Declare', 'v', 'unknown', x], body];
      for (const body of [
        ['Length', 'v'], ['First', 'v'], ['Second', 'v'], ['Last', 'v'],
        ['At', 'v', 1], ['At', 'v', -2], ['Add', ['First', 'v'], 1],
      ]) {
        const r = check(read(pick, body));
        expect(r.code).not.toMatch(/Array\.isArray|typeof|\.length ===/);
        expect(r.preamble ?? '').not.toContain('WeakSet');
      }
      check(['Length', pick]);
      check(['Length', ['If', isZero, pair, ['Range', 1, 'n']]]);
      check(['First', ['If', isZero, pair, ['List', 3, 4]]]);
      check(['At', ['If', isZero, pair, ['List', 3, 4, 5]], -2]);
      check(['Third', ['If', isZero, triple, ['Tuple', 1, 2, 3, 4]]]);
      const mixed = ['If', isZero, ['Tuple', 1, 'True'], ['Tuple', 2, "'z'", 'False']];
      check(read(mixed, ['Last', 'v']));
      check(read(mixed, ['First', 'v']));
      check(['Last', ['If', isZero, ['Tuple', 1, "'x'"], ['Tuple', 2, 3, "'abc'"]]]);
      const items = [
        'Map',
        ['Function', ['If', ['Equal', 'i', 1], pair, triple], 'i'],
        ['Range', 1, 'n'],
      ];
      check(['Map', ['Function', ['Last', 'v'], 'v'], items]);
      for (const x of [
        ['Third', pick], ['At', pick, 0], ['At', pick, -3],
        ['At', pick, ['Add', 'n', 1]], ['Second', mixed],
        ['Length', ['At', ['List', pick], 'n']],
        ['First', ['If', isZero, pair, ['Range', 1, 'n']]],
      ])
        expect(() => compile(box(x), { fallback: false })).toThrow();
    });

    test('a shared field follows its name across record layouts', () => {
      const engine = new ComputeEngine();
      engine.declare('n', 'integer');
      const { diagnostics } = executeEpsil(engine, `
type Pt = tuple<x: integer, y: integer>
type Vec = tuple<y: integer, x: integer>
function pick(n: integer) { if n == 1 { Pt(n,3) } else { Vec(n,3) } }
function read(n: integer) { let v = pick(n); v.x }
function other(n: integer) { let v = if n == 1 { Pt(n,3) } else { {x:n} }; v.x }
function missing(n: integer) { let v = if n == 1 { Pt(n,3) } else { {x:n} }; v.y }
function wrong(n: integer) { let v = if n == 1 { Pt(n,3) } else { {x:true} }; v.x }
`);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      for (const name of ['read', 'other']) {
        const e = engine.expr([name, 'n']);
        const r = compile(e, { fallback: false });
        expect(r.preamble ?? '').not.toContain('WeakMap');
        const loaded = createJavaScriptRuntime().load(JSON.parse(JSON.stringify(r)));
        for (const n of [1, 2]) {
          const expected = plain(e.subs({ n: engine.number(n) }).evaluate());
          expect(r.run!({ n } as never)).toBe(expected);
          expect(loaded({ n })).toBe(expected);
        }
      }
      for (const name of ['missing', 'wrong'])
        expect(() =>
          compile(engine.expr([name, 'n']), { fallback: false })
        ).toThrow(/no common field/);
    });

    test('a function narrows a pair or triple before a field read', () => {
      const engine = new ComputeEngine();
      engine.declare('n', 'integer');
      const { diagnostics } = executeEpsil(engine, `
function pick(n: integer) { if n == 1 { (n,3) } else { (n,3,4) } }
function read(n: integer) { let v = pick(n); if v is tuple<integer,integer> { v[1] } else { v[3] } }
`);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const e = engine.expr(['read', 'n']);
      const r = compile(e, { fallback: false });
      const loaded = createJavaScriptRuntime().load(JSON.parse(JSON.stringify(r)));
      for (const n of [1, 2]) {
        const expected = plain(e.subs({ n: engine.number(n) }).evaluate());
        expect(r.run!({ n } as never)).toBe(expected);
        expect(loaded({ n })).toBe(expected);
      }
    });

    test('distinguish nominal records and dictionaries with identical fields', () => {
      const engine = new ComputeEngine();
      engine.declare('n', 'integer');
      const { diagnostics } = executeEpsil(engine, `
type Pt = tuple<x: integer, y: integer>
type Vec = tuple<x: integer, y: integer>
function pick(n: integer) { if n == 1 { Pt(1,3) } else { Vec(1,3) } }
function coord(n: integer) { let v = pick(n); if v is Pt { v.x } else { v.y } }
function plainRecord(n: integer) { if n == 1 { {x:1,y:3} } else { Pt(1,3) } }
function read(n: integer) { let v = plainRecord(n); if v is dictionary { v.x } else { v.y } }
`);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const rt = createJavaScriptRuntime();
      for (const name of ['coord', 'read']) {
        const e = engine.expr([name, 'n']);
        const r = compile(e, { fallback: false });
        const loaded = rt.load(JSON.parse(JSON.stringify(r)));
        for (const n of [1, 2]) {
          const expected = plain(e.subs({ n: engine.number(n) }).evaluate());
          expect(r.run!({ n } as never)).toBe(expected);
          expect(loaded({ n })).toBe(expected);
        }
      }
      const move = compile(engine.expr(['pick', 'n']), { fallback: false });
      expect(move.preamble ?? '').not.toContain('WeakMap');
      expect(move.run!({ n: 1 } as never)).toEqual({ x: 1, y: 3 });

      // The caller can supply the same frozen object at both types.
      engine.declare('p', 'Pt');
      engine.declare('q', 'Vec');
      const list = engine.box([
        'Map',
        ['Function', ['MatchesType', 'v', ['TypeFrom', "'Pt'"]], 'v'],
        ['List', ['If', ['Equal', 'n', 1], 'p', 'q'], 'q', 'p'],
      ]);
      const classify = compile(list, { fallback: false });
      const obj = Object.freeze({ x: 1, y: 3 });
      for (const n of [1, 2])
        expect(classify.run!({ n, p: obj, q: obj } as never)).toEqual([
          n === 1, false, true,
        ]);

      // Both the seed and a direct yield can introduce a host record.
      const isPt = (v: string) => ['MatchesType', v, ['TypeFrom', "'Pt'"]] as const;
      for (const [seed, step, expected] of [
        ['p', ['If', isPt('a'), 'q', 'p'], [true, false, true]],
        ['q', 'p', [false, true, true]],
      ] as const) {
        const e = engine.box([
          'Block',
          ['Declare', 'v', 'unknown', [
            'Fold', ['Function', step, 'a', 'i'], seed, ['Range', 1, 'n', 1],
          ]],
          isPt('v'),
        ]);
        const r = compile(e, { fallback: false });
        const loaded = rt.load(JSON.parse(JSON.stringify(r)));
        for (const [n, value] of expected.entries()) {
          const inputs = { n, p: obj, q: obj };
          expect(r.run!(inputs as never)).toBe(value);
          expect(loaded(inputs)).toBe(value);
        }
      }
    });

    test('narrow boolean and string lists before reading them', () => {
      const flags = [
        'Map', ['Function', ['Greater', 'i', 1], 'i'], ['Range', 1, 'n'],
      ];
      const labels = ['List', "'a'", "'b'"];
      const read = (list: unknown, yes: unknown, no: unknown) => [
        'Block',
        ['Declare', 'v', 'unknown', ['If', isZero, 0, list]],
        ['If', ['MatchesType', 'v', ['TypeFrom', "'list'"]], yes, no],
      ];
      for (const list of [flags, labels, ['Characters', "'abc'"]]) {
        check(['If', isZero, 0, list]);
        check(read(list, ['Length', 'v'], 0));
      }
      check(read(['List', 'True', 'False'], ['At', 'v', 1], 'False'));
      check(read(labels, ['StringJoin', 'v'], "'none'"));
      check(read(['Characters', "'abc'"], ['StringJoin', 'v'], "'none'"));
    });

    test.each([
      ['boolean', '[true, false]', 'string'],
      ['string', '["a", "b"]', 'boolean'],
    ])('check the element type of a list<%s> result', (kind, body, other) => {
      const engine = new ComputeEngine();
      engine.declare('n', 'integer');
      const source = `
function items(n: integer) -> integer | list<${kind}> { if n == 1 { 0 } else { ${body} } }
function size(n: integer) { let v = items(n); if v is list { length(v) } else { 0 } }
function bad(n: integer) -> integer | list<${other}> { if n == 1 { 0 } else { ${body} } }
`;
      const { diagnostics } = executeEpsil(engine, source);
      // The list arm of `bad` is reported before the program runs (CE-3018).
      expect(
        diagnostics
          .filter((d) => d.severity === 'error')
          .map((d) => [d.code, d.range[0] > source.indexOf('function bad')])
      ).toEqual([['incompatible-type', true]]);
      for (const name of ['items', 'size']) {
        const e = engine.expr([name, 'n']);
        const r = compile(e, { fallback: false });
        for (const n of [1, 2])
          expect(r.run!({ n } as never)).toEqual(
            plain(e.subs({ n: engine.number(n) }).evaluate())
          );
      }
      expect(() =>
        compile(engine.expr(['bad', 'n']), { fallback: false })
      ).toThrow(/a body of `bad`/);
    });

    test('an unknown tensor rank cannot prove a flat list arm', () => {
      const t = ce.type('boolean | tensor<integer>').type;
      expect(declaredSum(t, 'result')).toBeUndefined();
    });

    test('a variable length cannot prove a fixed width', () => {
      const engine = new ComputeEngine();
      engine.declare('n', 'integer');
      const { diagnostics } = executeEpsil(
        engine,
        'function items(n: integer) -> boolean | list<integer^2> { if n == 1 { false } else { 1..n } }'
      );
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(() => compile(engine.expr(['items', 'n']), { fallback: false }))
        .toThrow('a body of `items`');
    });

    test('a declared list arm must have the promised width', () => {
      const engine = new ComputeEngine();
      engine.declare('x', 'real');
      const body = 'if x > 0 { [1] } else { 0 }';
      const source = `function one(x: real) -> integer | list<integer^1> { ${body} }
         function two(x: real) -> integer | list<integer^2> { ${body} }`;
      const { diagnostics } = executeEpsil(engine, source);
      // The list arm of `two` is reported before the program runs (CE-3018).
      expect(
        diagnostics
          .filter((d) => d.severity === 'error')
          .map((d) => [d.code, d.range[0] > source.indexOf('function two')])
      ).toEqual([['incompatible-type', true]]);
      const r = compile(engine.expr(['one', 'x']), { fallback: false });
      expect(r.run!({ x: 2 } as never)).toEqual([1]);
      expect(r.run!({ x: -2 } as never)).toBe(0);
      expect(() =>
        compile(engine.expr(['two', 'x']), { fallback: false })
      ).toThrow(/a body of `two`/);
    });

    describe('a declared union wider than the values of the body (CE-3046)', () => {
      // `C(u, 4)` is the list of the first arm or the value of the second.
      const program = (
        result: string,
        arm: unknown,
        other: unknown = -1,
        param = 'real'
      ) => {
        const engine = new ComputeEngine();
        engine.declare('u', 'real');
        const body = ['Which', ['Less', 'b', 'a'], arm, 'True', other];
        engine.assign(
          'C',
          engine.box([
            'Function',
            ['Typed', body, `'${result}'`],
            ['Typed', 'a', `'${param}'`],
            ['Typed', 'b', `'${param}'`],
          ] as Parameters<ComputeEngine['box']>[0])
        );
        return engine;
      };
      const call = ['C', 'u', 4];
      const agrees = (engine: ComputeEngine, x: unknown) => {
        const e = engine.box(x as Parameters<ComputeEngine['box']>[0]);
        const r = compile(e, { fallback: false });
        return [1, 4, 4.5, 9].map((u) => {
          const value = r.run!({ u } as never);
          expect(value).toEqual(
            plain(e.subs({ u: engine.number(u) }).evaluate())
          );
          return value;
        });
      };
      const WIDE =
        'integer | list<list<number> | nan | real | signed_infinity>';

      test.each([
        [WIDE, 'real'],
        [WIDE, 'any'],
        [WIDE, 'real | list<real>'],
        ['integer | list<list<number> | real>', 'real'],
        ['integer | list<real>', 'real'],
      ])('the result %s, parameters %s', (result, param) => {
        const engine = program(result, ['List', 'a', 'b'], -1, param);
        expect(agrees(engine, call)).toEqual([-1, -1, [4.5, 4], [9, 4]]);
      });

      test('the selected list is read after a test', () => {
        const engine = program(WIDE, ['List', 'a', 'b']);
        const read = [
          'Block',
          ['Declare', 'v', "'unknown'", call],
          ['If', ['MatchesType', 'v', "'list'"], ['At', 'v', 1], 'v'],
        ];
        expect(agrees(engine, read)).toEqual([-1, -1, 4.5, 9]);
        expect(() =>
          compile(
            engine.box(['Sum', call] as Parameters<ComputeEngine['box']>[0]),
            { fallback: false }
          )
        ).toThrow(READ);
      });

      test.each([
        // The elements, the scalar and the width are not of the result.
        ['integer | list<list<number> | string>', ['List', 'a', 'b'], -1],
        ['integer | list<list<number> | integer>', ['List', 'a', 'b'], -1],
        [WIDE, ['List', 'a', 'b'], 'True'],
        ['integer | list<(real | string)^3>', ['List', 'a', 'b'], -1],
      ])('the result %s does not hold the body %j', (result, arm, other) => {
        const engine = program(result, arm, other);
        expect(() =>
          compile(engine.box(call as Parameters<ComputeEngine['box']>[0]), {
            fallback: false,
          })
        ).toThrow('a body of `C` that is not');
      });
    });

    test('a dynamic replacement copies the list and checks the index', () => {
      const r = compile(box(['ReplaceAt', 'L', 'n', ['List', 7]]), {
        fallback: false,
      });
      const L = [3, 4];
      expect(r.run!({ L, n: -1 } as never)).toEqual([3, [7]]);
      expect(L).toEqual([3, 4]);
      expect(() => r.run!({ L, n: 3 } as never)).toThrow();
    });

    test('reject ambiguous representations and consumers', () => {
      for (const x of [
        ['If', isZero, 0, 'L'],
        ['If', isZero, 0, ['Tuple', 1, ['List', 2]]],
        ['If', isZero, 0, ['List', ['List', 1]]],
        ['If', isZero, ['List', 'True'], choice],
        ['If', isZero, ['List', "'a'"], choice],
        ['If', isZero, 0, ['If', ['Equal', 'n', 1], 'L', ['List', 1]]],
        ['ReplaceAt', ['List', 1], 2, ['List', 7]],
        [
          'Fold',
          [
            'Function',
            ['ReplaceAt', 'a', 1, ['List', ['At', 'a', 1]]],
            ['Typed', 'a', "'list<any>'"],
            'i',
          ],
          ['List', 0],
          ['Range', 1, 'n'],
        ],
        ['Add', choice, 1],
      ])
        expect(() => compile(box(x), { fallback: false })).toThrow();
      for (const options of [
        { to: 'glsl' }, { to: 'interval-js' }, { mode: 'bigint' },
      ] as const)
        expect(() => compile(box(choice), { ...options, fallback: false })).toThrow();
    });
  });

  describe('alternatives in record fields (#638)', () => {
    test('moves independent fields without testing their types', () => {
      same('(g(x), 2)', [[1, 2], [1, 2], [true, 2]]);
      same('(g(x), g(-x))', [[1, true], [1, true], [true, 1]]);
      same('let r = {a: g(x)}; r.a', [1, 1, true]);
    });

    test.each([
      ['if n == 0 { false } else { n }', 'if v is boolean { 9 } else { v + 2 }'],
      ['if n == 0 { false } else { [n] }', 'if v is boolean { 9 } else { length(v) }'],
      ['if n == 0 { Pt(1) } else { Vec(1) }', 'if v is Pt { 9 } else { v.x + 2 }'],
    ])('reads %s across a call', (choice, read) => {
      const engine = new ComputeEngine();
      engine.declare('n', 'integer');
      const { diagnostics } = executeEpsil(engine, `
type Pt = tuple<x: integer>
type Vec = tuple<x: integer>
function pair(n: integer) { (3, ${choice}) }
function wrap(n: integer) { {item: ${choice}} }
function byIndex(n: integer) { let v = pair(n)[2]; ${read} }
function byName(n: integer) { let v = wrap(n).item; ${read} }
`);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      for (const op of ['byIndex', 'byName']) {
        const result = compile(engine.expr([op, 'n']), { fallback: false });
        for (const n of [0, 1, 3])
          expect(result.run!({ n } as never)).toEqual(
            plain(engine.expr([op, n]).evaluate())
          );
      }
    });

    test('joins independently constructed alternatives with the same layout', () => {
      same(
        'let r = if x > 1 { {a: g(x)} } else { {a: g(-x)} }; let v = r.a; if v is boolean { 9 } else { v + 2 }',
        [3, 9, 3],
        true
      );
    });

    test('declines incompatible arms and unguarded arithmetic', () => {
      declines('if x > 1 { {a: g(x)} } else { {a: gs(x)} }', 'arms of two types');
      declines(
        'let r = if x > 1 { {a: g(x)} } else { {a: if x > 0 { false } else { x }} }; let v = r.a; v is integer',
        'arms of two types'
      );
      declines('let r = {a: g(x)}; r.a + 1', READ);
      declines('let r = (g(x), 2); r[1] + 1', READ);
    });

    test('a choice of lists preserves its width, a list of choices declines', () => {
      declines(
        'if x > 1 { {a: if x > 2 { false } else { [x] }} } else { {a: if x > 0 { false } else { [x,x] }} }',
        'arms of two types'
      );
      declines('let r = {a: [g(x), g(-x)]}; r.a', 'in a record field');
    });

    test('a join respects nominal identity even for identical field names', () => {
      const engine = new ComputeEngine();
      engine.declare('n', 'integer');
      const { diagnostics } = executeEpsil(engine, `
type Pt = tuple<x: integer>
type Vec = tuple<x: integer>
function pick(n: integer) {
  if n > 1 { {a: if n == 2 { false } else { Pt(1) }} }
  else { {a: if n == 1 { false } else { Vec(1) }} }
}`);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(() => compile(engine.expr(['pick', 'n']), { fallback: false }))
        .toThrow(/arms of two types/);
    });

    test('a positional tuple can be absent if every field selects NaN', () => {
      const r = run(
        'let v = if x > 0 { [1][3] } else { false }; isMissing((v, v))'
      );
      expect(r.expected).toEqual([true, true, false]);
      expect(r.error).toContain('alternatives can all be NaN');
    });
  });

  describe('every other read declines', () => {
    test('arithmetic', () => {
      declines('g(x) + 1', READ);
      declines('let v = g(x); v + 1', READ);
      declines('sin(g(x))', READ);
    });
    test('a comparison and a condition', () => {
      declines('g(x) == 1', READ);
      declines('let v = g(x); v < 1', READ);
      declines('if g(x) { 1 } else { 2 }', READ);
      declines('!g(x)', READ);
    });
    test('an index and a string operation', () => {
      declines('[1, 2, 3][g(x)]', READ);
      declines('length(gs(x))', READ);
    });
    test('the message names the type and the remedy', () => {
      declines(
        'let v = g(x); v + 1',
        'v: a value of type `integer | boolean`, known only when the code runs, read by an operator: test its type first (`if v is boolean { … }`)'
      );
    });
    test('a test stored in a local', () => {
      declines('let v = g(x); let b = v is boolean; if b { 0 } else { v + 1 }', READ);
    });
    test('a write of the name in the arm that its test selects', () => {
      declines(
        'let v: integer | boolean = 0; if x > 0 { v = true }; if v is boolean { v = 1; 0 } else { 1 }',
        'a write to a name in the arm of a conditional that tests its type'
      );
    });
    test('a test that an arm neither proves nor excludes', () => {
      declines(
        'let v = gs(x); if v is integer { 1 } else { 2 }',
        'of which an arm neither proves nor excludes `integer`'
      );
    });
    test('a recursive function whose declared result is a union', () => {
      const ce = new ComputeEngine();
      ce.declare('k', 'integer');
      executeEpsil(
        ce,
        'function rec(n: integer) -> integer | boolean { if n <= 0 { true } else if n == 1 { 7 } else { rec(n - 2) } }'
      );
      expect(() =>
        compile(ce.expr(['rec', 'k']), {
          to: 'javascript',
          fallback: false,
        } as any)
      ).toThrow(
        'a recursive call of `rec`, whose declared result type `boolean | integer` does not settle the type of its value'
      );
    });
    test('a body outside the declared union of its result', () => {
      // The interpreter gives an `incompatible-type` error for `"bad"`, and
      // for `0.5` where the union holds integers only.
      for (const body of [
        'if x > 0 { 1 } else { "bad" }',
        'if x > 0 { x } else { true }',
      ]) {
        const ce = new ComputeEngine();
        ce.declare('x', 'real');
        executeEpsil(
          ce,
          `function bad(x: real) -> integer | boolean { ${body} }`
        );
        expect(() =>
          compile(ce.expr(['bad', 'x']), {
            to: 'javascript',
            fallback: false,
          } as any)
        ).toThrow('a body of `bad` that is not `boolean | integer`');
      }
    });
    test('a write other than `=` to a local declared with a union', () => {
      declines(
        'let v: real | string = 0; v += 1; v',
        'a write other than `=` of one name to a local declared with a union type'
      );
    });
    test('a loop that writes a local declared with a union', () => {
      declines(
        'let v: real | string = 0; for i in 1..3 { v = "a" }; v',
        'a loop that writes a local declared with a union type'
      );
    });
  });

  describe('the other targets and modes', () => {
    test('GLSL and the interval target decline', () => {
      declines('g(x)', 'arms of two types', { to: 'glsl' });
      declines('g(x)', 'arms of two types', { to: 'interval-js' });
      declines(
        'let v = g(x); if v is boolean { 0 } else { v + 1 }',
        'arms of two types',
        { to: 'glsl' }
      );
    });
    test('the bigint mode declines', () => {
      const ce = new ComputeEngine();
      ce.declare('n', 'integer');
      const e = ce.expr(['If', ['Less', 'n', 0], 0, 'True']);
      const r = compile(e, { to: 'javascript', mode: 'bigint' } as any) as any;
      expect(r.success).toBe(false);
    });
  });
});
