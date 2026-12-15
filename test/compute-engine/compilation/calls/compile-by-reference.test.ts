/** By-reference calls from the Tycho codegen audit, §§2.1 and 2.2. */
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compile.js';
import { isFunction } from '../../../../src/compute-engine/boxed-expression/type-guards.js';

test('a mapped list literal in an untyped caller, P(x,y) = f([x,y])', () => {
  const ce = new ComputeEngine();
  ce.assign(
    'f',
    ce.box([
      'Function',
      ['Mod', 'x', 1],
      ['Typed', 'x', 'broadcastable<number>'],
    ])
  );
  ce.assign('P', ce.box(['Function', ['f', ['List', 'x', 'y']], 'x', 'y']));
  ce.declare('x', 'real');
  ce.declare('y', 'real');
  const p = ce.expr(['P', 'x', 'y']);
  const point = { x: 1.125, y: 2.5 };
  expect(ce.expr(['P', point.x, point.y]).evaluate().json).toEqual([
    'List',
    0.125,
    0.5,
  ]);
  expect(compile(p, { fallback: false }).run!(point as never)).toEqual([
    0.125, 0.5,
  ]);
  const box = compile(p, { to: 'interval-js', fallback: false }).run!(
    point as never
  );
  expect(box).toHaveLength(2);
  for (const [i, n] of [0.125, 0.5].entries()) {
    const { lo, hi } = (box as { value: { lo: number; hi: number } }[])[i]
      .value;
    expect(lo).toBeLessThanOrEqual(n);
    expect(hi).toBeGreaterThanOrEqual(n);
  }
  expect(compile(p, { to: 'glsl', fallback: false }).success).toBe(true);
});

test('a host At handler sees the numeric list held by a union parameter (CE-2756)', () => {
  const ce = new ComputeEngine();
  const def = ce.lookupDefinition('At');
  if (!def || !('operator' in def)) throw new Error('missing At');
  const seen = new Set<string>();
  def.operator.compile = ([base], _c, context) => {
    const type = ce.type(context.typeOf!(base));
    seen.add(type.toString());
    if (!type.matches('list<number>')) throw new Error('unsettled read');
    return undefined;
  };
  ce.assign(
    'v',
    ce.box([
      'Function',
      ['Sin', ['Multiply', 2, ['List', 'x', 'x']]],
      ['Typed', 'x', 'broadcastable<number>'],
    ])
  );
  ce.assign(
    'd',
    ce.box([
      'Function',
      ['Multiply', ['At', 'a', 1], ['At', 'a', 2]],
      ['Typed', 'a', 'indexed_collection<number> | tuple'],
    ])
  );
  ce.assign('Q', ce.box(['Function', ['d', ['v', 'x']], 'x']));
  ce.declare('x', 'real');
  const r = compile(ce.expr(['Q', 'x']), { to: 'javascript', fallback: false });
  expect(r.run!({ x: 0.3 } as never)).toBeCloseTo(Math.sin(0.6) ** 2);
  expect([...seen]).toEqual(['list<number>']);
});

test('a tuple call does not reuse the handler answer of a list call', () => {
  const ce = new ComputeEngine();
  const def = ce.lookupDefinition('At');
  if (!def || !('operator' in def)) throw new Error('missing At');
  def.operator.compile = ([base], _c, context) => {
    const t = context.typeOf!(base);
    if (typeof t === 'object' && t.kind === 'list') return ce.number(7);
    return undefined;
  };
  ce.assign(
    'd',
    ce.box([
      'Function',
      ['At', 'a', 1],
      ['Typed', 'a', 'indexed_collection<number> | tuple'],
    ])
  );
  ce.declare('x', 'real');
  const pair = ce.expr([
    'List',
    ['d', ['List', 'x', 2]],
    ['d', ['Tuple', 3, 'x']],
  ]);
  const r = compile(pair, { to: 'javascript', fallback: false });
  expect(r.run!({ x: 4 } as never)).toEqual([7, 3]);
});

// Tycho nqfechxzqp: `c_lean(l) = l[l = l]`, called with a comprehension.
// The handler rewrites the mask only when both operands prove a list.
test('a host At handler sees the list held by a parameter of no stated type (CE-3034)', () => {
  const ce = new ComputeEngine();
  const def = ce.lookupDefinition('At');
  if (!def || !('operator' in def)) throw new Error('missing At');
  const isList = (t: unknown) =>
    typeof t === 'object' && t !== null && 'kind' in t && t.kind === 'list';
  def.operator.compile = ([base, index], _c, context) => {
    if (!isList(context.typeOf!(base))) throw new Error('unsettled read');
    if (!isFunction(index, 'LessEqual')) return undefined;
    const [x, y] = index.ops;
    if (!isList(context.typeOf!(x)) || !isList(context.typeOf!(y)))
      throw new Error('unsettled mask');
    const [a, b] = [ce.symbol('j1'), ce.symbol('j2')];
    const test = ce.function('Function', [
      ce.function('LessEqual', [a, b]),
      a,
      b,
    ]);
    return ce.function('At', [base, ce.function('Map', [test, x, y])]);
  };
  ce.declare('L', 'list<real>');
  ce.assign(
    'c_lean',
    ce.box(['Function', ['At', 'l', ['LessEqual', 'l', 'l']], 'l'])
  );
  const comprehension = [
    'Comprehension',
    ['Which', ['Greater', 'i', 2], ['Multiply', 2, 'i'], 'True', 'NaN'],
    ['Element', 'i', ['Range', 1, 5]],
  ];
  const run = (json: unknown) => {
    const r = compile(ce.box(json as never), { fallback: false });
    return r.run!({ L: [1, NaN, 4] } as never);
  };
  expect(run(['c_lean', 'L'])).toEqual([1, 4]);
  expect(run(['c_lean', comprehension])).toEqual([6, 8, 10]);
});

test('a tuple call of a parameter of no stated type gets its own handler answer', () => {
  const ce = new ComputeEngine();
  const def = ce.lookupDefinition('At');
  if (!def || !('operator' in def)) throw new Error('missing At');
  def.operator.compile = ([base], _c, context) => {
    const t = context.typeOf!(base);
    if (typeof t === 'object' && t.kind === 'list') return ce.number(7);
    return undefined;
  };
  ce.assign('d', ce.box(['Function', ['At', 'a', 1], 'a']));
  ce.declare('x', 'real');
  const pair = ce.expr([
    'List',
    ['d', ['List', 'x', 2]],
    ['d', ['Tuple', 3, 'x']],
  ]);
  const r = compile(pair, { to: 'javascript', fallback: false });
  expect(r.run!({ x: 4 } as never)).toEqual([7, 3]);
  // A list of strings is no list of numbers: the handler sees the type of
  // the parameter.
  const seen: unknown[] = [];
  def.operator.compile = ([base], _c, context) => {
    seen.push(context.typeOf!(base));
    return undefined;
  };
  ce.declare('S', 'list<string>');
  compile(ce.expr(['d', 'S']));
  expect(seen.length).toBeGreaterThan(0);
  for (const t of seen)
    expect(typeof t === 'object' && t.kind === 'list').toBe(false);
});

test('a numeric vector difference proves the collection arm (CE-2756)', () => {
  const ce = new ComputeEngine();
  const param = ['Typed', 'M', 'indexed_collection<number> | tuple'];
  ce.assign('component', ce.box(['Function', ['At', 'M', 3], param] as never));
  ce.assign(
    'shift',
    ce.box([
      'Function',
      ['component', ['Subtract', 'M', ['List', 0, 0, 'y']]],
      param,
      'y',
    ] as never)
  );
  ce.declare('x', 'real');
  const r = compile(ce.expr(['shift', ['List', 0, 1, 'x'], 2]), {
    fallback: false,
  });
  expect(r.run!({ x: 5 } as never)).toBe(3);
});

test('a vector inversion with an inferred any result (Tycho xrnpy0csfw)', () => {
  const ce = new ComputeEngine();
  ce.declare('x', 'real');
  ce.declare('y', 'real');
  ce.assign(
    'C_mod',
    ce.box([
      'Function',
      ['Sqrt', ['Add', ['Square', ['At', 'p', 1]], ['Square', ['At', 'p', 2]]]],
      ['Typed', 'p', 'list<real>'],
    ])
  );
  ce.assign(
    'I_nversion',
    ce.box([
      'Function',
      ['Divide', 'p', ['Power', ['C_mod', 'p'], 2]],
      ['Typed', 'p', 'any'],
    ])
  );
  const expr = ce.expr(['I_nversion', ['List', 'x', 'y']]);
  const point = { x: 3, y: 4 };
  const expected = [0.12, 0.16];
  expect(expr.subs(point).N().json).toEqual(['List', ...expected]);
  expect(compile(expr, { fallback: false }).run!(point)).toEqual(expected);
  const box = compile(expr, { to: 'interval-js', fallback: false }).run!(point);
  expect(box).toHaveLength(2);
  for (const [i, n] of expected.entries()) {
    const { lo, hi } = (box as { value: { lo: number; hi: number } }[])[i]
      .value;
    expect(lo).toBeLessThanOrEqual(n);
    expect(hi).toBeGreaterThanOrEqual(n);
  }
  expect(compile(expr, { to: 'glsl', fallback: false }).success).toBe(true);
});

test.each(['any', 'value'])('a list of variable length returned as %s', (t) => {
  const ce = new ComputeEngine();
  ce.declare('L', 'list<real>');
  ce.declare('half', `(any) -> ${t}`);
  ce.assign('half', ce.box(['Function', ['Divide', 'p', 2], 'p']));
  const r = compile(ce.expr(['half', 'L']), { fallback: false });
  expect(r.run!({ L: [2, 4, 6] })).toEqual([1, 2, 3]);
  expect(r.run!({ L: [] })).toEqual([]);
});

test('a number result still excludes a list body', () => {
  const ce = new ComputeEngine();
  ce.declare('L', 'list<real>');
  ce.declare('half', '(any) -> number');
  ce.assign('half', ce.box(['Function', ['Divide', 'p', 2], 'p']));
  expect(() => compile(ce.expr(['half', 'L']), { fallback: false })).toThrow(
    /not a scalar or a point/
  );
});
