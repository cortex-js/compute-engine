import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

const ce = new ComputeEngine();
ce.jit = 'off';
const app = readFileSync('test/epsil/applications/interpolation-quadrature.epsil', 'utf8');
const start = app.indexOf('function barycentric(');
const setup = executeEpsil(ce, app.slice(start, app.indexOf('\n}', start) + 2) + `
function pos(xs: list, t) { indexOf(xs, t) }
function recur(xs: list, t, n: integer) {
  if n > 0 { recur(xs, t + 1, n - 1) } else { indexOf(xs, t) }
}
`);

const opts = { fallback: false, constantFold: false } as const;
const close = { num: '0.54000000000000000001' };

test('barycentric interpolation at and between the Runge nodes', () => {
  expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const xs = Array.from({ length: 17 }, (_, i) => (i - 8) / 8);
  const ys = xs.map((x) => 1 / (1 + 25 * x * x));
  const weights = xs.map((x) =>
    1 / xs.reduce((p, y) => x === y ? p : p * (x - y), 1)
  );
  for (const t of [0.54, 0.5, 0, -1]) {
    const call = ce.expr([
      'barycentric', ['List', ...xs], ['List', ...ys], ['List', ...weights], t,
    ]);
    // Evaluate the Lagrange basis directly, without a node lookup.
    const expected = xs.reduce((sum, x, i) =>
      sum + ys[i] * xs.reduce((p, y) => x === y ? p : p * (t - y) / (x - y), 1), 0
    );
    expect(call.evaluate().re).toBeCloseTo(expected, 12);
    for (const constantFold of [false, true]) {
      const f = compile(call, { ...opts, constantFold });
      expect(f.freeSymbols).toEqual([]);
      expect(f.run!()).toBeCloseTo(expected, 12);
    }
  }
});

test('a shared search checks its arguments at every call', () => {
  const a = ce.expr(['pos', ['List', 0.125, 0.54], 0.54]);
  const b = ce.expr(['pos', ['List', 0.25, 0.25], 0.25]);
  expect(compile(ce.function('List', [a, b]), opts).run!()).toEqual([2, 1]);
  for (const c of [
    ce.expr(['pos', ['List', 0.125, close], 0.54]),
    ce.expr(['pos', ['List', 0.125, 0.54], close]),
    ce.expr(['pos', ['List', 0.125, ['Rational', 1, 3]], 1 / 3]),
  ]) {
    expect(c.evaluate().re).toBe(0);
    for (const pair of [[a, c], [c, a]])
      expect(() => compile(ce.function('List', pair), opts)).toThrow(/exactly|literal double/);
  }
  const recursive = ce.expr(['recur', ['List', 0.125, 0.54], 0.54, 1]);
  expect(() => compile(recursive, opts)).toThrow(/exactly|literal double/);
});

test.each(['IndexOf', 'Count', 'Contains', 'Element'])('%s refuses colliding literals', (op) => {
  for (const [x, y] of [
    [close, 0.54],
    [{ num: '9007199254740993' }, { num: '9007199254740992' }],
  ] as const) {
    const list = ce.expr(['List', x]);
    const needle = ce.expr(y);
    const call = ce.function(op, op === 'Element' ? [needle, list] : [list, needle]);
    expect(call.evaluate().json).toEqual(op === 'IndexOf' || op === 'Count' ? 0 : 'False');
    expect(() => compile(call, opts)).toThrow(/exactly/);
  }
});

test('a declaration alone cannot guarantee equality of numerical values', () => {
  const f = ce.expr(['Function', ['pos', 'l', 't'],
    ['Typed', 'l', "'list<real>'"], ['Typed', 't', "'real'"]]);
  expect(() => compile(f, opts)).toThrow(/exactly/);
});

test('a second call cannot reuse a literal proof for a free input', () => {
  ce.declare('searchInput', 'real');
  const first = ['pos', ['List', 0.125, 0.54], 0.54];
  for (const second of [
    ['pos', ['List', 0.125, 0.54], 'searchInput'],
    ['pos', ['List', 0.125, 'searchInput'], 0.54],
  ]) {
    const expr = ce.expr(['List', first, second] as never);
    expect(() => compile(expr, opts)).toThrow(/literal double/);
  }
});

test.each([{ to: 'glsl' }, { to: 'interval-js' }, { mode: 'bigint' }])(
  'the literal proof does not extend other targets %j',
  (target) => {
    const expr = ce.expr(['pos', ['List', 0.125, 0.54], 0.54]);
    expect(() => compile(expr, { ...opts, ...target } as never)).toThrow();
  }
);

test('the search checks numeric literals before a Map binds a row or cell', () => {
  for (const [x, y] of [
    [close, 0.54],
    [{ num: '9007199254740993' }, { num: '9007199254740992' }],
  ] as const) {
    for (const row of [true, false]) {
      const a = ce.expr(row ? ['List', x] : x);
      const b = ce.expr(row ? ['List', y] : y);
      const list = ce.function('List', [b]);
      const fn = ce.function('Function', [
        ce.function('IndexOf', [list, ce.symbol('k')]), ce.symbol('k'),
      ]);
      const call = ce.function('Map', [fn, ce.function('List', [a, b])]);
      expect([...call.evaluate().each()].map((v) => v.re)).toEqual([0, 1]);
      for (const constantFold of [false, true])
        expect(() => compile(call, { ...opts, constantFold })).toThrow(/exactly/);
    }
  }
});

describe('numeric searches through a sorted copy', () => {
  const engine = new ComputeEngine();
  engine.jit = 'off';
  const stats = readFileSync('test/epsil/applications/statistics.epsil', 'utf8');
  const definitions = stats.match(
    /^(?:avg\(|spearman\(|type alias testResult ).*$|^function (?:pearson|ranks|mannWhitney)\([^]*?^}/gm
  )!;
  const result = executeEpsil(engine, definitions.join('\n') + `
function pooled(xs: list<real>, ys: list<real>) { ranks([...xs, ...ys]) }
`);
  engine.declare('data', 'list<real>');
  engine.declare('other', 'list<real>');
  engine.declare('target', 'real');

  test('statistics ranks tied samples and correlates their ranks', () => {
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const ranks = compile(engine.box(['ranks', 'data']), opts).run!;
    expect(ranks({ data: [] })).toEqual([]);
    expect(ranks({ data: [2, 1, 2] })).toEqual([2.5, 1, 2.5]);
    expect(ranks({ data: [-0.5, 3, 0, -0.5] })).toEqual([1.5, 4, 3, 1.5]);
    const args = { data: [2, 1, 2], other: [2, 1, 3] };
    const spearman = compile(engine.box(['spearman', 'data', 'other']), opts);
    expect(spearman.run!(args)).toBeCloseTo(Math.sqrt(3) / 2, 14);
    const pooled = compile(engine.box(['pooled', 'data', 'other']), opts);
    expect(pooled.run!(args)).toEqual([4, 1.5, 4, 4, 1.5, 6]);
  });

  test('sets of average ranks keep whole ranks before fractional ranks', () => {
    const set = engine.box(['ListFrom', ['SetFrom', ['ranks', 'data']]]);
    const run = compile(set, opts).run!;
    const data = [2, 1, 1, 3, 3, 4, 6, 6];
    expect(run({ data })).toEqual([3, 6, 1.5, 4.5, 7.5]);
    const sorted = compile(engine.function('Sort', [set]), opts);
    expect(sorted.run!({ data })).toEqual([1.5, 3, 4.5, 6, 7.5]);
    expect(run({ data: [] })).toEqual([]);
  });

  test('Mann-Whitney uses the counts of distinct ranks for the tie correction', () => {
    const data = JSON.parse(stats.match(/^const a = (.*)$/m)![1]);
    const other = JSON.parse(stats.match(/^const b = (.*)$/m)![1]);
    const call = engine.box(['mannWhitney', 'data', 'other']);
    for (const constantFold of [false, true]) {
      const run = compile(call, { ...opts, constantFold }).run!;
      // Reference results from the statistics application.
      expect(run({ data, other })).toEqual({
        statistic: 6.5, p: expect.closeTo(0.0004693234877364551, 13), df: NaN,
      });
    }
  });

  test('halving search positions needs exact literals and a safe sum', () => {
    const distinct = (factor: number | { num: string }, offset: number | { num: string }) =>
      compile(engine.box(['SetFrom', ['Map', ['Function',
        ['Multiply', factor, ['Add', ['IndexOf', 'data', 'k'], offset]], 'k'],
        'data']]), opts);
    expect(distinct(0.5, -1).run!({ data: [4, 2, 3] })).toEqual([0, 1, 0.5]);
    expect(() => distinct(0.5, Number.MAX_SAFE_INTEGER)).toThrow(/real set/);
    expect(() => distinct(0.5, { num: '-1.0000000000000000001' })).toThrow(/real set/);
    expect(() => distinct({ num: '0.50000000000000000001' }, -1)).toThrow(/real set/);
  });

  test.each(['IndexOf', 'Count', 'Contains', 'Element'])('%s follows Sort', (op) => {
    const xs = engine.box(['Sort', 'data']);
    const t = engine.symbol('target');
    const call = engine.function(op, op === 'Element' ? [t, xs] : [xs, t]);
    const run = compile(call, opts).run!;
    const data = [4, 1, 4, 2];
    expect(run({ data, target: 4 })).toBe(
      op === 'IndexOf' ? 3 : op === 'Count' ? 2 : true
    );
    expect(run({ data, target: 3 })).toBe(
      op === 'IndexOf' || op === 'Count' ? 0 : false
    );
  });

  test('every source of a mapped or pooled sample must preserve equality', () => {
    const safe = engine.box(['ranks', ['List', 0.54, 0.54]]);
    expect(compile(safe, opts).run!()).toEqual([1.5, 1.5]);
    for (const xs of [
      engine.box(['List', 0.54, close]),
      engine.box(['List', ['Rational', 1, 3], 1 / 3]),
    ]) {
      const unsafe = engine.function('ranks', [xs]);
      const data = engine.symbol('data');
      for (const call of [
        engine.function('List', [safe, unsafe]),
        engine.function('List', [unsafe, safe]),
        engine.function('pooled', [data, xs]),
        engine.function('pooled', [xs, data]),
      ])
        expect(() => compile(call, opts)).toThrow(/exactly/);
    }
  });
});
