import { ComputeEngine, compile } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';
import type { MathJsonExpression as Expr } from '../../../../src/math-json/types';

const options = { fallback: false, constantFold: false } as const;
const from = (xs: Expr): Expr => ['ListFrom', ['SetFrom', xs]];
const sorted = (xs: Expr): Expr => ['Sort', from(xs)];

describe('SetFrom on JavaScript', () => {
  const ce = new ComputeEngine();
  ce.declare('n', 'integer');
  ce.declare('xs', 'list<integer>');
  ce.declare('ys', 'list<real>');
  const js = (x: Expr) => compile(ce.box(x), options) as any;

  test.each([
    ['Repeat', 7],
    ['Zeros', 0],
    ['Ones', 1],
  ] as const)('%s produces at most one cell', (head, value) => {
    const source = (n: Expr): Expr =>
      head === 'Repeat' ? [head, value, n] : [head, n];
    const c = js(from(source('n')));
    for (const n of [-3, 0, 4, 1_000_000]) {
      expect(c.run({ n })).toEqual(n > 0 ? [value] : []);
      expect(c.run({ n })).toEqual(
        (ce.box(from(source(n))).evaluate().json as Expr[]).slice(1)
      );
    }
    expect(js(['SetFrom', source(1_000_000)]).code).toBe(`[${value}]`);
  });

  test('literal order and equality precede rounding to JavaScript numbers', () => {
    const l: Expr = ['List', 3, -2.5, 4, 3, 0.5, ['Rational', 1, 2]];
    expect(js(['SetFrom', l]).run({})).toEqual([3, 4, -2.5, 0.5]);
    expect(js(from(l)).run({})).toEqual([3, 4, -2.5, 0.5]);
    expect(js(sorted(l)).run({})).toEqual([-2.5, 0.5, 3, 4]);
    expect(js(from(['List', ['Rational', 1, 3], 1 / 3])).run({})).toEqual([
      1 / 3,
      1 / 3,
    ]);
    expect(js(from(['List'])).run({})).toEqual([]);
  });

  test('input order survives, equal runs contribute once', () => {
    const xs = Object.freeze([4, 2, -3, 2, 4, 2]);
    expect(js(from('xs')).run({ xs })).toEqual([-3, 2, 4]);
    const c = js(sorted('ys'));
    expect(c.run({ ys: [2, 1.5, 2, -1, 1.5] })).toEqual([-1, 1.5, 2]);
    expect(c.run({ ys: [] })).toEqual([]);
    expect(c.run({ ys: [2, 2] })).toEqual([2]);
    expect(() => js(from('ys'))).toThrow();
  });

  test('a pipe through a column helper with duplicates and a constant column', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    executeEpsil(
      engine,
      `column(rows: list<list<real>>, j: integer) = map(r => r[j], rows)
function cols(X: list<list<real>>, j: integer) {
  sort(setFrom(column(X, j)) |> listFrom)
}`
    );
    const f = engine.box([
      'Function',
      ['cols', 'm', 'j'],
      ['Typed', 'm', "'list<list<real>>'"],
      ['Typed', 'j', "'integer'"],
    ]);
    const c = compile(f, options) as any;
    const rows = [
      [2, 1],
      [1.5, 1],
      [2, 1],
      [-1, 1],
    ];
    for (const j of [1, 2]) {
      const call = engine.box([
        'cols',
        ['List', ...rows.map((r) => ['List', ...r])],
        j,
      ] as Expr);
      const expected = j === 1 ? [-1, 1.5, 2] : [1];
      expect(call.evaluate().json).toEqual(['List', ...expected]);
      expect(c.run(rows, j)).toEqual(expected);
      expect((compile(call, options) as any).run({})).toEqual(expected);
    }
  });

  test('a user definition of SetFrom keeps its ordering', () => {
    const engine = new ComputeEngine();
    executeEpsil(engine, `function SetFrom(x) { [5, 2] }
function result() { listFrom(SetFrom([2, 4])) }`);
    const call = engine.box(['result']);
    expect(call.evaluate().json).toEqual(['List', 5, 2]);
    expect((compile(call, options) as any).run({})).toEqual([5, 2]);
  });

  test('all calls must preserve equality, even if the first one does', () => {
    const engine = new ComputeEngine();
    executeEpsil(engine, `function distinct(xs: list<real>) { sort(listFrom(setFrom(xs))) }
function result() { (distinct([1, 2]), distinct([0.1 + 0.2, 0.3])) }`);
    expect(() => compile(engine.box(['result']), options)).toThrow(
      /rounding could change the size/
    );
  });

  test('an impure repeat draws once per element', () => {
    for (const n of [0, 3]) {
      const e: Expr = ['WithRandomSeed', 42, sorted(['Repeat', ['Random'], n])];
      const result = js(e).run({});
      expect(result).toHaveLength(n);
      expect(ce.box(e).evaluate().json).toEqual(['List', ...result]);
    }
  });

  test('computed values that can collide or separate on rounding decline', () => {
    for (const xs of [
      ['List', ['Add', 0.1, 0.2], 0.3],
      ['List', 'Pi', Math.PI],
      ['List', ['Rational', 1, 3], 'n'],
    ] as Expr[])
      expect(() => js(sorted(xs))).toThrow();
  });

  test('no set escapes as an indexed list, and invalid sources decline', () => {
    for (const x of [
      ['At', ['SetFrom', ['List', 1, 2]], 1],
      ['SetFrom', ['List', 1], ['List', 2]],
      from(['Repeat', 7]),
      from(['Repeat', 1, 1.5]),
      from(['Zeros', 2, 2]),
      from(['Repeat', "'s'", 2]),
      from(['List', ['Tuple', 1, 2]]),
      from(['List', ['List', 1, 2]]),
    ] as Expr[])
      expect(() => js(x)).toThrow();
  });

  test.each([{ to: 'glsl' }, { to: 'interval-js' }, { mode: 'bigint' }])(
    'other targets decline %j',
    (target) => {
      expect(() =>
        compile(ce.box(from(['Repeat', 0, 'n'])), {
          ...options,
          ...target,
        } as any)
      ).toThrow();
    }
  );
});
