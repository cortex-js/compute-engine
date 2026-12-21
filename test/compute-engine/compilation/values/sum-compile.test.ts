import { readFileSync } from 'node:fs';
import { createJavaScriptRuntime } from '../../../../src/runtime.js';
import { implicitCompile } from '../../../../src/compute-engine/implicit-compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil/execute-epsil.js';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression.js';
import { OPERATORS, verify } from '../../../../src/compute-engine/compilation/ir/index.js';
import type { MathJsonExpression } from '../../../../src/math-json/types';

/** An engine with `src` executed, asserting it declared cleanly. */
function engine(src: string): ComputeEngine {
  const ce = new ComputeEngine();
  const result = executeEpsil(ce, src);
  expect(result.diagnostics.map((d) => String(d.message))).toEqual([]);
  return ce;
}

/** The AST sum of the roadmap's `ev` example: three variants, two of which
 * (`plus`/`times`) share a two-element tuple representation — so the sum is
 * TAGGED. */
const AST =
  'type node = lit(num: number) | plus(op1: node, op2: node) | times(op1: node, op2: node)';

describe('§B2 — the engine⇄compiled boundary', () => {
  test('a recursive result keeps the constructor and its named fields', () => {
    const ce = engine(AST);
    const expr = ce.box(['plus', ['lit', 1], ['lit', 2]]);
    expect(compile(expr, { fallback: false }).run!({})).toEqual({
      _tag: 'plus',
      op1: { _tag: 'lit', num: 1 },
      op2: { _tag: 'lit', num: 2 },
    });
  });

  test('a list preserves the layout of each element', () => {
    const ce = engine(AST);
    const expr = ce.box(['List', ['lit', 1], ['lit', 2]]);
    expect(compile(expr, { fallback: false }).run!({})).toEqual([
      { _tag: 'lit', num: 1 },
      { _tag: 'lit', num: 2 },
    ]);
  });

  test('a set of variants still declines', () => {
    const ce = engine(AST);
    const e = ce.box(['Set', ['lit', 1], ['lit', 2]] as MathJsonExpression);
    expect(e.type.toString()).toBe('set<lit>');
    expect(() => compile(e, { fallback: false })).toThrow(
      /Could not compile/
    );
  });
});

describe('§B2 — field access on a variant value', () => {

  test('a TAGGED variant field declines on every non-JS target', () => {
    const ce = engine(AST);
    const e = ce.box([
      'Field',
      ['lit', 7],
      { str: 'num' },
    ] as MathJsonExpression);
    for (const to of ['glsl'] as const)
      expect(() =>
        compile(e, { to, fallback: false, constantFold: false })
      ).toThrow(/Could not compile/);
  });
});

describe('fail closed — out-of-scope targets and non-sugar nominals', () => {
  test('a NON-LINEAR constructor pattern fails closed', () => {
    // `plus(a, a)` binds `a` twice: the interpreter's generic matcher UNIFIES
    // the two occurrences, so the arm is taken only when the payloads are
    // equal. There is no representation-independent equality the lowering
    // could emit (a payload may be a number, a string, an array, a `{re, im}`
    // or a tagged object), so the compiler fails closed rather than dropping
    // the condition and matching `plus(1, 2)` — the same posture tier 2 takes
    // on a repeated binding (`hasRepeatedKeys`).
    const ce = engine(AST);
    ce.declare('n', 'node');
    expect(() =>
      compile(
        ce.box([
          'Match',
          'n',
          ['MatchCase', ['plus', '_a', '_a'], 1],
          ['MatchCase', '_', 0],
        ] as MathJsonExpression),
        { fallback: false }
      )
    ).toThrow(/Could not compile/);

    // The interpreter's answers — which a compiled unit must never contradict.
    const interp = (a: number, b: number) =>
      ce
        .box([
          'Match',
          ['plus', ['lit', a], ['lit', b]],
          ['MatchCase', ['plus', '_x', '_x'], 1],
          ['MatchCase', '_', 0],
        ] as MathJsonExpression)
        .evaluate().re;
    expect(interp(1, 2)).toBe(0);
    expect(interp(2, 2)).toBe(1);
  });

  test('a capture-binding ALTERNATIVE is rejected before the sum tier', () => {
    // Why the alternation loop can share one `accessors` map across arms
    // without an arm overwriting another's slot: a name-binding alternative
    // never reaches the sum tier at all — the match plan rejects it upstream.
    // Only capture-FREE alternatives (`plus(_, _) | times(_, _)`) get here.
    const ce = engine(AST);
    ce.declare('n', 'node');
    expect(() =>
      compile(
        ce.box([
          'Match',
          'n',
          [
            'MatchCase',
            ['Alternatives', ['plus', '_a', '_'], ['times', '_a', '_']],
            'a',
          ],
          ['MatchCase', '_', -1],
        ] as MathJsonExpression),
        { fallback: false }
      )
    ).toThrow(/Could not compile/);
  });

  test('a NON-SUGAR nominal constructor pattern still fails closed', () => {
    // No `_sumOf` record → no sum identity → the tier-3 fail-closed throw,
    // exactly as before Part B (`match-compile.test.ts`'s operator-pattern pin
    // is the same shape).
    const ce = new ComputeEngine();
    ce.declareType('meters', 'number');
    ce.declare('x', 'number');
    expect(() =>
      compile(
        ce.box([
          'Match',
          'x',
          ['MatchCase', ['meters', '_a'], 'a'],
          ['MatchCase', '_', 0],
        ] as MathJsonExpression),
        { fallback: false }
      )
    ).toThrow(/Could not compile/);
  });

  test('a HAND-ASSEMBLED union of nominals has no sum identity', () => {
    // The manual desugaring, minus the sugar: `declareSumType` is the sole
    // writer of `_sumOf`, so the policy never applies and `match` fails closed.
    const ce = engine(`
      type a = nothing
      type b = nothing
      type alias u = a | b
    `);
    ce.declare('v', 'u');
    expect(() =>
      compile(
        ce.box([
          'Match',
          'v',
          ['MatchCase', ['a'], 1],
          ['MatchCase', '_', 0],
        ] as MathJsonExpression),
        { fallback: false }
      )
    ).toThrow(/Could not compile/);
  });

  test('the GPU targets decline a constructor-pattern match', () => {
    const ce = engine(AST);
    ce.declare('n', 'node');
    const m = ce.box([
      'Match',
      'n',
      ['MatchCase', ['lit', '_v'], 'v'],
      ['MatchCase', '_', 0],
    ] as MathJsonExpression);
    for (const to of ['glsl'] as const)
      expect(() => compile(m, { to, fallback: false })).toThrow(
        /Could not compile/
      );
  });
});

describe('CE-3236 declared sums', () => {
  const ce = engine(`
    type shape = circle(r: real) | square(s: real)
    function area(x: shape) -> real {
      match x { circle(r) if r > 0 => 3*r^2; circle(_) => 0; square(s) => s^2 }
    }
    function enabled(x: shape, k: real) -> real {
      match x { circle(r) if k > 0 => r; _ => 0 }
    }
    function pick(x: real) -> shape { if x > 0 { circle(x) } else { square(-x) } }
    function local(x: real) { let a = pick(x); area(a) }
    function firstArea(xs: list<shape>) -> real { area(AssertPresent(xs[1])) }
    function both(x: real) -> list<shape> { [circle(x), square(x)] }
    function paint(x: shape) {
      match x { circle(r) => square(r); square(s) => circle(s) }
    }
    function swapShapes(xs: list<shape>) { map(paint, xs) }
    type window = hann | hamming | kaiser(beta: real)
    type opcode = push(integer) | jump(integer)
    type tree = end | branch(left: tree, right: tree)
    function size(t: tree) -> integer {
      match t { end() => 1; branch(l, r) => size(l) + size(r) }
    }
    type avl<T> = leaf | node(key: T, left: avl<T>, right: avl<T>, h: integer)
    function height(t) -> integer { match t { leaf() => 0; node(_, _, _, h) => h } }
    function mk(k, l, r) { node(k, l, r, 1 + max(height(l), height(r))) }
    function childKey(t: avl<integer>) -> integer {
      match t { node(2, node(v, _, _, _), _, _) => v; _ => 0 }
    }
    function rotate(t) {
      match t {
        node(k, node(lk, ll, lr, _), r, _) => mk(lk, ll, mk(k, lr, r))
        _ => t
      }
    }
  `);

  const run = (expr: MathJsonExpression, constantFold = true) =>
    compile(ce.box(expr), { fallback: false, constantFold, cse: constantFold }).run!;
  const fn = (name: string, type: string, fold = true) =>
    run(['Function', [name, 'x'], ['Typed', 'x', `'${type}'`]], fold);

  test.each([true, false])('typed inputs, guards and results, folding and CSE %s', (fold) => {
    const enabled = run(['Function', ['enabled', 'x', 'k'],
      ['Typed', 'x', "'shape'"], ['Typed', 'k', "'real'"]], fold);
    expect(enabled({ _tag: 'circle', r: 5 }, 1)).toBe(5);
    expect(enabled({ _tag: 'circle', r: 5 }, 0)).toBe(0);
    const childKey = fn('childKey', 'avl<integer>', fold);
    expect(childKey([2, [1, null, null, 1], null, 2])).toBe(1);
    expect(childKey([2, null, null, 1])).toBe(0);
    const area = fn('area', 'shape', fold);
    const pick = fn('pick', 'real', fold);
    expect(pick(2)).toEqual({ _tag: 'circle', r: 2 });
    expect(area(pick(2))).toBe(12);
    expect(area(pick(-2))).toBe(4);
    expect(area({ _tag: 'circle', r: -3 })).toBe(0);
    expect(fn('local', 'real', fold)(-3)).toBe(9);
    const shapes = fn('both', 'real', fold)(2);
    expect(shapes).toEqual([pick(2), pick(-2)]);
    expect(fn('swapShapes', 'list<shape>', fold)(shapes)).toEqual([pick(-2), pick(2)]);
    expect(fn('firstArea', 'list<shape>', fold)(shapes)).toBe(12);
  });

  test('fieldless, positional and named variants retain their tags', () => {
    expect(run(['List', ['hann'], ['hamming'], ['kaiser', 2]])({})).toEqual([
      { _tag: 'hann' }, { _tag: 'hamming' }, { _tag: 'kaiser', beta: 2 },
    ]);
    expect(run(['push', 7])({})).toEqual({ _tag: 'push', _0: 7 });
  });

  test('recursive calls and nested patterns on erased values', () => {
    expect(fn('size', 'tree')([null, [null, null]])).toBe(3);
    const rotate = fn('rotate', 'avl<integer>');
    const child = [2, null, null, 1];
    expect(rotate(child)).toEqual(child);
    expect(rotate([4, child, null, 2])).toEqual([2, null, [4, null, null, 1], 2]);
    const absent = run(['Function', ['IsMissing', ['At', 'xs', 1]],
      ['Typed', 'xs', "'list<avl<integer>>'"]]);
    expect(absent([null])).toBe(false);
    expect(absent([])).toBe(true);
  });

  test('a large constant tree moves with its shared leaves', () => {
    const tree = (key: number, depth: number): MathJsonExpression =>
      depth === 0 ? ['leaf'] : ['node', key,
        tree(2 * key, depth - 1), tree(2 * key + 1, depth - 1), depth];
    expect(run(['height', tree(1, 4)])({})).toBe(4);
  });

  test('tag and positional keys cannot overwrite a declared field', () => {
    const engineWithKeys = engine(
      'type choice = funny(_tag: real, _0: real) | plain(x: real)'
    );
    const expr = engineWithKeys.box(['funny', 3, 4]);
    expect(compile(expr, { fallback: false }).run!({})).toEqual({
      _tag: 'funny', __0: 3, _0: 4,
    });
  });

  test('a variant is never normalized as a complex number or numeric batch', () => {
    const math = engine('type alt = fld(re: real, im: real) | other(x: real)');
    const expr = math.box(['fld', 1, 0]);
    const compiled = compile(expr, { fallback: false });
    const expected = { _tag: 'fld', re: 1, im: 0 };
    expect(compiled.run!({})).toEqual(expected);
    const runtime = createJavaScriptRuntime();
    const stored = JSON.parse(JSON.stringify(compiled));
    expect(runtime.load(stored)({})).toEqual(expected);
    expect(() => runtime.loadBroadcast(stored)).toThrow();
    expect(implicitCompile(math, expr, 'map')).toBeUndefined();
    const pair = math.box(['Tuple', ['fld', 1, 0], 2]);
    const tuple = compile(pair, { fallback: false });
    expect(tuple.run!({})).toEqual([expected, 2]);
    expect(implicitCompile(math, pair, 'map')).toBeUndefined();
  });

  test('a unary payload can itself be a tagged variant', () => {
    const math = engine(`
      type shape = circle(r: real) | square(s: real)
      type opt = none | some(circle)
      function inspect(x: opt) -> integer { match x { some(c) => 1; none() => 0 } }
    `);
    const expr = math.box(['inspect', ['some', ['circle', 2]]]);
    expect(expr.evaluate().re).toBe(1);
    expect(compile(expr, { fallback: false }).run!({})).toBe(1);
  });

  test('a list of recursive children can be empty or heterogeneous', () => {
    const syntax = engine(`
      type ast = program(stmts: list<ast>) | strLit(s: string) | intLit(v: integer)
      function parts(n: ast) -> integer { match n { program(xs) => length(xs); _ => 0 } }
    `);
    for (const children of [[], [['strLit', "'a'"], ['intLit', 3]]]) {
      const expr = syntax.box(['parts', ['program', ['List', ...children]]] as MathJsonExpression);
      expect(compile(expr, { fallback: false }).run!({})).toBe(expr.evaluate().re);
    }
  });

  test('a scoped declaration supplies its own layout and prototype key', () => {
    const scoped = engine('type shape = circle(__proto__: real) | square(s: real)');
    const make = () => compile(scoped.box(['circle', 4]), { fallback: false }).run!({});
    const result = make();
    expect(Object.hasOwn(result, '__proto__')).toBe(true);
    expect(result).toEqual({ _tag: 'circle', ['__proto__']: 4 });
    scoped.pushScope();
    executeEpsil(scoped, 'type shape = circle(radius: real) | dot');
    expect(make()).toEqual([4]);
    scoped.popScope();
    expect(make()).toEqual(result);
    scoped.pushScope();
    scoped.declare('circle', {
      signature: '(real) -> real',
      evaluate: () => scoped.number(5),
    });
    expect(make()).toBe(5);
    scoped.popScope();
  });

  test('a constructor projection requires a matching branch', () => {
    const real = { lane: 'real', shape: [] } as const;
    const text = { lane: 'string', shape: [] } as const;
    expect(() => verify({
      entry: 'main',
      types: [
        { lane: 'variant', shape: [], variant: { owner: 'shape', tags: ['circle', 'square'], args: [] } },
        text, text, real,
      ],
      functions: [{
        name: 'main', paramNames: ['x'], lengthOf: [false], results: [real],
        body: {
          params: [0],
          body: [
            { k: 'const', out: 1, value: { lane: 'string', value: 'circle' } },
            { k: 'const', out: 2, value: { lane: 'string', value: 'r' } },
            { k: 'op', out: 3, op: 'variant.field', args: [0, 1, 2] },
          ],
          yields: [3],
        },
      }],
    }, OPERATORS)).toThrow(/outside its constructor branch/);
  });

  test('a branch cannot join constructors from unrelated declarations', () => {
    expect(() => run(['Function', ['If', ['Greater', 'x', 0],
      ['circle', 'x'], ['kaiser', 'x']], ['Typed', 'x', "'real'"]]))
      .toThrow(/Could not compile/);
  });

  test('a guarded pattern alone cannot cover a variant', () => {
    ce.declare('figure', 'shape');
    expect(() => run(['Match', 'figure',
      ['MatchCase', ['circle', '_r'], ['Greater', 'r', 0], 1],
      ['MatchCase', ['square', '_'], 2],
    ])).toThrow(/Could not compile/);
  });

  test('the other targets and bigint decline', () => {
    const expr = ce.box(['push', 7]);
    for (const to of ['glsl', 'interval-js'] as const)
      expect(() => compile(expr, { to, fallback: false })).toThrow();
    expect(() => compile(expr, { mode: 'bigint', fallback: false })).toThrow();
  });
});

describe('CE-3236 common fields of declared sums', () => {
  const ce = engine(`
    type element = resistor(name: string, a: integer, b: integer, r: number)
      | diode(name: string, a: integer, b: integer, is: number, vt: number)
    function nodeCount(es: list<element>) -> integer {
      max(flatten([[e.a, e.b] for e in es]))
    }
    function low(xs: list<integer>) -> integer { min(xs) }
    type readingValue = raw(x: integer, id: string) | scaled(id: string, x: real)
    type choice = left(x: integer) | right(x: integer) | neither
    type tree = tip | fork(value: integer, child: tree)
    type samples = actual(xs: list<integer>) | estimated(xs: list<real>)
    type mixed = text(x: string) | amount(x: integer)
    type positional = plain(integer) | keyed(_0: integer)
    type renamed = firstTag(_tag: integer) | secondTag(_tag: integer)
    type collision = singleTag(_tag: integer) | twoTags(_tag: integer, _0: integer)
  `);
  const fn = (type: string, body: MathJsonExpression, fold = true) =>
    compile(ce.box(['Function', body, ['Typed', 'arg', `'${type}'`]]),
      { fallback: false, constantFold: fold, cse: fold });
  const field = (key: string): MathJsonExpression => ['Field', 'arg', { str: key }];

  test.each([true, false])('a circuit counts both endpoints, optimization %s', (fold) => {
    const es: MathJsonExpression = ['List',
      ['resistor', "'R'", 2, 4, 5], ['diode', "'D'", 5, 0, 1, 2]];
    const count = ce.box(['nodeCount', es]);
    const expected = count.evaluate().re;
    expect(expected).toBe(5);
    expect(compile(count, { fallback: false, constantFold: fold }).run!({})).toBe(expected);
    const run = fn('list<element>', ['nodeCount', 'arg'], fold).run!;
    const values = compile(ce.box(es), { fallback: false }).run!({});
    expect(run(values)).toBe(expected);
    expect(run([])).toBeNaN();
    const low = fn('list<integer>', ['low', 'arg'], fold).run!;
    expect(low([3, -2, 5])).toBe(-2);
    expect(low([])).toBeNaN();
  });

  test('one property read works at different positions and numeric widths', () => {
    const read = fn('readingValue', field('x'));
    expect(read.run!({ _tag: 'raw', id: 'a', x: 3 })).toBe(3);
    expect(read.run!({ _tag: 'scaled', id: 'b', x: 2.5 })).toBe(2.5);
    expect(read.code).not.toContain('_tag');
    const stored = JSON.parse(JSON.stringify(read));
    expect(createJavaScriptRuntime().load(stored)({ _tag: 'raw', id: 'a', x: 4 })).toBe(4);
  });

  test('the reachable subset can have a field absent from another constructor', () => {
    const read = fn('boolean', ['Field',
      ['If', 'arg', ['left', 4], ['right', 7]], "'x'"]).run!;
    expect(read(true)).toBe(4);
    expect(read(false)).toBe(7);
    expect(() => fn('choice', field('x'))).toThrow();
  });

  test('a single erased tuple and a renamed field use their stored keys', () => {
    const child = ['fork', 1, ['tip']];
    const expr = ce.box(['Field', child, "'child'"] as MathJsonExpression);
    expect(expr.evaluate().operator).toBe('tip');
    expect(compile(expr, { fallback: false }).run!({})).toBeNull();
    expect(fn('renamed', field('_tag')).run!({ _tag: 'secondTag', _0: 8 })).toBe(8);
  });

  test('a common list carries its own length', () => {
    const read = fn('samples', ['Length', field('xs')]).run!;
    expect(read({ _tag: 'actual', xs: [] })).toBe(0);
    expect(read({ _tag: 'estimated', xs: [1.25, 2.5] })).toBe(2);
  });

  test.each([
    ['mixed', 'x'], ['positional', '_0'], ['collision', '_tag'],
    ['element', '_tag'], ['element', 'r'], ['list<element>', 'a'],
  ])('declines an unproved field %s.%s', (type, key) => {
    expect(() => fn(type, field(key))).toThrow(/Could not compile/);
  });

  test('a widened receiver cannot reuse a narrower field proof', () => {
    const integer = { lane: 'integer', shape: [] } as const;
    const receiver = {
      lane: 'variant', shape: [],
      variant: { owner: 'choice', tags: ['left', 'right'], args: [] },
    } as const;
    expect(() => verify({
      entry: 'main',
      types: [
        { ...receiver, variant: { ...receiver.variant, tags: ['left', 'neither'] } },
        { lane: 'string', shape: [] }, integer,
      ],
      functions: [{
        name: 'main', paramNames: ['x'], lengthOf: [false], results: [integer],
        body: {
          params: [0],
          body: [
            { k: 'const', out: 1, value: { lane: 'string', value: 'x' } },
            { k: 'op', out: 2, op: 'variant.common', args: [0, 1],
              common: { receiver, key: 'x', cell: integer, list: false } },
          ],
          yields: [2],
        },
      }],
    }, OPERATORS)).toThrow(/common key/);
  });

  test('a possibly absent element must first be discharged', () => {
    const at = ['At', 'arg', 1];
    expect(() => fn('list<element>', ['Field', at, "'a'"])).toThrow();
    const read = fn('list<element>', ['Field', ['AssertPresent', at], "'a'"]).run!;
    expect(read([{ _tag: 'resistor', name: 'R', a: 3, b: 0, r: 10 }])).toBe(3);
  });
});

describe('number fields of closed constructor patterns', () => {
  const ce = engine(`
    type boundary = natural | clamped(left: number, right: number)
    function slope(b: boundary) -> number {
      match b { natural() => 0; clamped(a, z) => a - z }
    }
    function headSlope(bs: list<boundary>) -> number {
      slope(AssertPresent(bs[1]))
    }
  `);

  test.each([false, true])('only constructed values, folding %s', (constantFold) => {
    for (const value of [['natural'], ['clamped', 1.5, -2]]) {
      const call = ce.box(['slope', value] as MathJsonExpression);
      const js = compile(call, { fallback: false, constantFold });
      expect(js.freeSymbols).toEqual([]);
      expect(js.run!({})).toBe(call.evaluate().re);
    }
  });

  test.each([
    ['slope', 'boundary'],
    ['headSlope', 'list<boundary>'],
  ])('declines the host input of %s', (name, type) => {
    const literal = ce.box([
      'Function', [name, 'arg'], ['Typed', 'arg', `'${type}'`],
    ]);
    expect(() => compile(literal, { fallback: false })).toThrow(
      /pattern field without a settled type/
    );
  });
});

describe('number lists constructed inside the program', () => {
  const ce = engine(`
    type answer = found(xs: list<number>) | absent
    function unpack(a: answer) {
      match a { found(xs) => xs; absent() => [0] }
    }
    function solve(xs: list<real>) {
      unpack(if length(xs) > 0 { found(xs) } else { absent() })
    }
  `);
  ce.declare('vectorInput', 'list<real>');

  test('a numeric input cannot supply a variant', () => {
    const call = ce.box(['solve', 'vectorInput']);
    const run = compile(call, { fallback: false }).run!;
    expect(run({ vectorInput: [1, 2.5] })).toEqual([1, 2.5]);
    expect(run({ vectorInput: [] })).toEqual([0]);
  });

  test('a host variant could carry complex values', () => {
    const literal = ce.box([
      'Function', ['unpack', 'arg'], ['Typed', 'arg', "'answer'"],
    ]);
    expect(() => compile(literal, { fallback: false })).toThrow(
      /pattern field without a settled type/
    );
  });
});

describe('optional numeric points in JavaScript', () => {
  const ce = engine(`
    function hit(x: real) {
      if x < 0 { missing } else { (x, 0, 1) if x < 2 else missing }
    }
  `);
  ce.jit = 'off';

  test.each([false, true])('both missing arms, folding %s', (constantFold) => {
    for (const x of [-1, 1, 3]) {
      const call = ce.box(['hit', x]);
      const result = compile(call, { fallback: false, constantFold }).run!({});
      if (x === 1) expect(result).toEqual([1, 0, 1]);
      else {
        expect(call.evaluate().symbol).toBe('Missing');
        expect(result).toEqual([NaN, NaN, NaN]);
      }
    }
  });

  test('a reader cannot observe the width of an absent point', () => {
    expect(() =>
      compile(ce.box(['Length', ['hit', -1]]), {
        fallback: false,
        constantFold: false,
      })
    ).toThrow();
  });
});

test.each([false, true])('whole variant assignments, folding %s', (constantFold) => {
  const ce = engine(`
    type node = block(stmts: list<node>) | intLit(v: integer)
    function walk(k: integer) {
      let left: node = intLit(0)
      let i = 0
      while i < k {
        i = i + 1
        left = match left {
          intLit(v) => block([left])
          block(xs) => intLit(i)
        }
      }
      match left { intLit(v) => v; block(xs) => -1 }
    }
    function branch(k: integer) {
      let x: node = intLit(0)
      if k > 0 { x = block([x]) }
      match x { intLit(v) => v; block(xs) => length(xs) }
    }
    function repeatTag(k: integer) {
      let x = intLit(0)
      for i in 1..k { x = intLit(x.v + i) }
      x.v
    }
    function swapNodes(k: integer) {
      let x: node = intLit(0)
      let y: node = intLit(k)
      (x, y) := (y, x)
      (x, y)
    }
    function readPosition(k: integer) {
      let x: node = intLit(0)
      x = [x][k]
      x
    }
    function sameTag(k: integer) {
      let x = intLit(0)
      if k > 0 { x = intLit(k) }
      x.v
    }
    function narrow(k: integer) {
      let x = intLit(0)
      x = match k { 0 => x; _ => block([]) }
      x
    }
  `);
  ce.jit = 'off';
  ce.declare('n', 'integer');
  const build = (name: string) =>
    compile(ce.box([name, 'n']), { fallback: false, constantFold });
  for (const name of ['walk', 'branch', 'sameTag', 'repeatTag']) {
    const fn = build(name);
    for (const n of [0, 1, 2, 3, 8])
      expect(fn.run({ n })).toBe(ce.box([name, n]).evaluate().re);
  }
  expect(() => build('swapNodes')).toThrow(/one name to a local/);
  expect(() => build('readPosition')).toThrow(/possibly missing/);
  expect(() => build('narrow')).toThrow(/local of type `intLit`/);
});

function monkeySections() {
  const src = readFileSync(
    'test/epsil/applications/monkey-interpreter.epsil',
    'utf8'
  );
  const section = (start: string, end: string) => {
    const first = src.indexOf(start);
    const last = src.indexOf(end);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(last).toBeGreaterThan(first);
    return src.slice(first, last);
  };
  return section;
}

test.each([false, true])('Monkey parseIf, folding %s', (constantFold) => {
  const section = monkeySections();
  // Keep the actual lexer, parser state and parseIf. Stand in for the
  // recursive calls with one condition token and a block marked by position.
  const ce = engine(
    section('type token', 'function parseProgram') +
    `
      function parseExpression(p: Parser, prec: integer) -> node { intLit(1) }
      function parseBlock(p: Parser) -> node {
        advance(p)
        block([intLit(p.pos)])
      }
    ` +
    section('function parseIf(', 'function parseFn(') +
    `
      function probe(src: string) -> node {
        let p = Parser(toks: tokenize(src), pos: 1, errors: [])
        parseIf(p)
      }
    `
  );
  ce.jit = 'off';
  ce.declare('s', 'string');
  const fn = compile(ce.box(['probe', 's']), { fallback: false, constantFold });
  expect(fn.run({ s: 'if 1 {}' })).toEqual({ _tag: 'badNode', msg: 'if' });
  for (const s of ['if (1) {}', 'if (1) {} else {}']) {
    const alt = s.includes('else') ? [9] : [];
    expect(ce.box(['probe', ce.string(s)]).evaluate().json).toEqual([
      'ifExpr', ['intLit', 1], ['block', ['List', ['intLit', 6]]],
      ['block', ['List', ...alt.map((v) => ['intLit', v])]],
    ]);
    const lit = (v: number) => ({ _tag: 'intLit', v });
    expect(fn.run({ s })).toEqual({
      _tag: 'ifExpr', cond: lit(1),
      cons: { _tag: 'block', stmts: [lit(6)] },
      alt: { _tag: 'block', stmts: alt.map(lit) },
    });
  }
});

test.each([false, true])('recursive variant list results, folding %s', (constantFold) => {
  const ce = engine(`
    type node = leaf(v: integer) | branch(xs: list<node>)
    type other = stray(v: integer) | gone
    type alias nodes = list<node>
    type item<T> = box(v: T) | wrap(xs: list<item<T>>)
    function boxed(k: integer) -> list<item<integer>> {
      if k > 0 { [box(k)] } else { [] }
    }
    function varied(k: integer) -> nodes {
      if k <= 0 { [leaf(0), leaf(1)] } else { [branch(varied(k - 1))] }
    }
    function nested(k: integer) -> list<node> {
      if k <= 0 { [] } else { [branch(nested(k - 1))] }
    }
    function fixed(k: integer) -> list<node> {
      if k <= 0 { [leaf(0)] } else { [branch(fixed(k - 1))] }
    }
    function wrong(k: integer) -> list<node> {
      if k > 0 { [stray(k)] } else { [] }
    }
  `);
  ce.jit = 'off';
  ce.declare('n', 'integer');
  const build = (name: string) =>
    compile(ce.box([name, 'n']), { fallback: false, constantFold });
  expect(() => build('wrong')).toThrow(/outside its declared sum type/);
  const boxed = build('boxed');
  expect(boxed.run({ n: 0 })).toEqual([]);
  expect(boxed.run({ n: 3 })).toEqual([{ _tag: 'box', v: 3 }]);
  for (const name of ['nested', 'fixed', 'varied']) {
    const fn = build(name);
    for (const n of [0, 1, 4]) {
      let xs: object[] = [];
      if (name !== 'nested') xs.push({ _tag: 'leaf', v: 0 });
      if (name === 'varied') xs.push({ _tag: 'leaf', v: 1 });
      for (let i = 0; i < n; i++) xs = [{ _tag: 'branch', xs }];
      expect(fn.run({ n })).toEqual(xs);
    }
  }
});

test.each([false, true])('Monkey parseList, folding %s', (constantFold) => {
  const section = monkeySections();
  // Keep the actual parser state and list routine. The expression subset
  // makes a mutual recursion for nested arrays without the full evaluator.
  const ce = engine(
    section('type token', 'function parseProgram') +
    section('function parseList(', 'function parseBlock(') +
    `
      function parseExpression(p: Parser, precedence: integer) -> node {
        let t = p.toks[p.pos]
        match t.kind {
          "INT" => intLit(numberFrom(t.text, 10))
          "[" => arrayLit(parseList(p, "]"))
          _ => badNode(t.text)
        }
      }
      function argsFor(src: string) -> list<node> {
        let p = Parser(toks: tokenize(src), pos: 1, errors: [])
        parseList(p, ")")
      }
    `
  );
  ce.jit = 'off';
  ce.declare('s', 'string');
  const fn = compile(ce.box(['argsFor', 's']), { fallback: false, constantFold });
  type Node = { _tag: 'intLit'; v: number } | { _tag: 'arrayLit'; elems: Node[] };
  const read = (xs: Node[]): unknown[] => [
    'List',
    ...xs.map((x) => x._tag === 'arrayLit'
      ? [x._tag, read(x.elems)]
      : [x._tag, x.v]),
  ];
  for (const s of ['()', '(1,2)', '(1,[2,3],[])', '(2', '(4)'])
    expect(read(fn.run({ s }) as Node[])).toEqual(
      ce.box(['argsFor', ce.string(s)]).evaluate().json
    );
});
