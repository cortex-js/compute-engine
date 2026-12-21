import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

function program(source: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const result = executeEpsil(ce, source);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return ce;
}

function section(name: string, start: string, end: string) {
  const source = readFileSync('test/epsil/applications/' + name + '.epsil', 'utf8');
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  expect(first).toBeGreaterThanOrEqual(0);
  expect(last).toBeGreaterThan(first);
  return source.slice(first, last);
}

describe.each([false, true])('computed dictionary keys, folding %s', (constantFold) => {
  const options = { fallback: false, constantFold };

  test('a miss at either level, an inherited name and a stored zero', () => {
    const ce = program(`
      function cell(r: string, c: string) {
        let d: dictionary<dictionary<real>> = {a: {x: 1, y: 0.5}, b: {z: 0}}
        d[r][c] ?? -1
      }
    `);
    const f = compile(ce.box([
      'Function', ['cell', 'r', 'c'],
      ['Typed', 'r', "'string'"], ['Typed', 'c', "'string'"],
    ]), options);
    expect(f.freeSymbols).toEqual([]);
    for (const [r, c, expected] of [
      ['a', 'y', 0.5], ['b', 'z', 0], ['a', 'z', -1], ['c', 'x', -1],
      ['toString', 'x', -1], ['a', 'constructor', -1],
    ] as const) {
      expect(ce.expr(['cell', { str: r }, { str: c }]).evaluate().re).toBe(expected);
      expect(f.run!(r, c)).toBe(expected);
    }
  });

  test('a local naming a known row keeps its integer result', () => {
    const ce = program(`
      function cell(c: string) -> integer {
        let d: dictionary<dictionary<integer>> = {a: {x: 1}}
        let r = "a"
        d[r][c] ?? 0
      }
    `);
    for (const [key, expected] of [['x', 1], ['y', 0]] as const) {
      const call = ce.expr(['cell', { str: key }]);
      expect(call.evaluate().re).toBe(expected);
      expect(compile(call, options).run!()).toBe(expected);
    }
  });

  test('an absent string key never reads the name "undefined"', () => {
    const ce = program(`
      function cell(keys: list<string>, i: integer) {
        let d: dictionary<dictionary<real>> = {
          a: {x: 5, undefined: 2}, undefined: {a: 4}
        }
        d[keys[i]][keys[i + 1]] ?? -1
      }
    `);
    for (const i of [0, 3]) {
      const call = ce.expr(['cell', ['List', "'a'", "'x'", "'a'"], i]);
      expect(call.evaluate().re).toBe(-1);
      expect(compile(call, options).run!()).toBe(-1);
    }
  });

  test('the forward sum for three and seven observations', () => {
    const ce = program(section('bioinformatics', 'type alias hmm', '// Viterbi:'));
    for (const [obs, expected] of [
      [['normal', 'cold', 'dizzy'], 0.03628],
      [
        ['dizzy', 'normal', 'normal', 'cold', 'dizzy', 'dizzy', 'normal'],
        513243267 / 1562500000000,
      ],
    ] as const) {
      const call = ce.function('forward', [
        ce.expr('fever').evaluate(),
        ce.function('List', obs.map((x) => ce.string(x))),
      ]);
      const f = compile(call, options);
      expect(f.freeSymbols).toEqual([]);
      expect(call.evaluate().re).toBeCloseTo(expected, 14);
      expect(f.run!()).toBeCloseTo(expected, 14);
    }
  });

  test('recursive calls carry an unchanged dictionary of tagged terms', () => {
    const ce = program(section('search-and-puzzles', 'type term =', 'const X =') + `
      let env = {X: tvar("Y"), Y: tfn("g", [tvar("Z")]), Z: tfn("b", [])}
    `);
    const x = ce.expr(['tvar', "'X'"]);
    const env = ce.expr('env').evaluate();
    const walk = ce.function('walk', [x, env]);
    const resolve = ce.function('resolve', [x, env]);
    expect(walk.evaluate().json).toEqual(['tfn', "'g'", ['List', ['tvar', "'Z'"]]]);
    expect(compile(walk, options).run!()).toEqual({
      _tag: 'tfn', f: 'g', args: [{ _tag: 'tvar', name: 'Z' }],
    });
    expect(resolve.evaluate().json).toEqual(['tfn', "'g'", ['List', ['tfn', "'b'", ['List']]]]);
    expect(compile(resolve, options).run!()).toEqual({
      _tag: 'tfn', f: 'g', args: [{ _tag: 'tfn', f: 'b', args: [] }],
    });
    for (const name of ['X', 'Z']) {
      const call = ce.function('occurs', [ce.string(name), x, ce.expr({ dict: {} })]);
      expect(call.evaluate().symbol).toBe(name === 'X' ? 'True' : 'False');
      expect(compile(call, options).run!()).toBe(name === 'X');
    }
  });

  test('a self-call with a replacement dictionary still declines', () => {
    const ce = program(`
      function descend(d: dictionary<integer>, n: integer) -> integer {
        d["x"] if n <= 0 else descend({x: 2}, n - 1)
      }
    `);
    const call = ce.expr(['descend', { dict: { x: 1 } }, 2]);
    expect(call.evaluate().re).toBe(2);
    expect(() => compile(call, options)).toThrow(/a recursive call of `descend`/);
  });

  test.each(['s[m]', 'other[n]'])('the guard does not prove %s present', (read) => {
    const ce = program(`
      type term = tvar(name: string) | pair(a: string, b: string)
      function read(t: term) -> string {
        match t { tvar(v) => v
                  pair(a, b) => b }
      }
      function example(t: term, s: dictionary<term>, other: dictionary<term>) {
        match t {
          pair(n, m) if not isMissing(s[n]) => read(${read})
          _ => "missing"
        }
      }
      let a = {x: tvar("ok")}
      let b = {y: tvar("no")}
    `);
    const call = ce.function('example', [
      ce.expr(['pair', "'x'", "'y'"]),
      ce.expr('a').evaluate(),
      ce.expr('b').evaluate(),
    ]);
    expect(() => compile(call, options)).toThrow(/an argument of `read`/);
  });
});
