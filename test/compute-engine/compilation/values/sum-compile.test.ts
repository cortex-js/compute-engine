import { createJavaScriptRuntime } from '../../../../src/runtime';
import { implicitCompile } from '../../../../src/compute-engine/implicit-compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { OPERATORS, verify } from '../../../../src/compute-engine/compilation/ir';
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
