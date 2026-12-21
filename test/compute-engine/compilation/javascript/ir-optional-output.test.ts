import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

function definition(file: string, name: string) {
  const s = readFileSync('test/epsil/applications/' + file + '.epsil', 'utf8');
  const start = s.indexOf('function ' + name + '(');
  return s.slice(start, s.indexOf('\n}', start) + 2);
}

describe.each([{}, { constantFold: false }, { passes: false }])(
  'optional entry results %j',
  (passes) => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const options = { fallback: false, ...passes };
    beforeAll(() => {
      const { diagnostics } = executeEpsil(
        ce,
        [
          definition('circuits-and-control', 'combine'),
          definition('graph-algorithms', 'twoColouring'),
          'function maybeList(b: boolean) { missing if b else [1, 2] }',
          'function size(b: boolean) { length(maybeList(b)) }',
        ].join('\n')
      );
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    });
    test('a string with one changed bit or a missing result', () => {
      const fn = ce.expr([
        'Function',
        ['combine', 'a', 'b'],
        ['Typed', 'a', "'string'"],
        ['Typed', 'b', "'string'"],
      ]);
      const f = compile(fn, options);
      for (const [a, b] of [
        ['00', '01'],
        ['00', '00'],
        ['01', '10'],
        ['0-', '00'],
      ]) {
        const call = ce.function('combine', [ce.string(a), ce.string(b)]);
        const value = call.evaluate();
        const expected = value.symbol === 'Missing' ? undefined : value.string;
        expect(f.run!(a, b)).toBe(expected);
        expect(compile(call, options).run!({})).toBe(expected);
      }
    });
    test('a bipartite graph and a self-loop', () => {
      const edge = ce.box([
        'List',
        ['List', ['Tuple', 2, 1]],
        ['List', ['Tuple', 1, 1]],
      ]);
      const loop = ce.box(['List', ['List', ['Tuple', 1, 1]]]);
      for (const graph of [edge, loop]) {
        const call = ce.function('twoColouring', [graph]);
        const value = call.evaluate();
        const expected =
          value.symbol === 'Missing' ? undefined : value.ops.map((x) => x.re);
        expect(compile(call, options).run!({})).toEqual(expected);
      }
    });
    test('a scoped helper keeps its signature and declines before any write', () => {
      const engine = new ComputeEngine();
      engine.jit = 'off';
      const { diagnostics } = executeEpsil(
        engine,
        `
        let n: integer = 0
        function increment(b: boolean) scope {
          n = n + 1
          missing if b else "ok"
        }
        let tick = (b: boolean) => increment(b)
      `
      );
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const tick = engine.box('tick').evaluate();
      expect(() => compile(tick, options)).toThrow(/arms of two types/);
      expect(engine.box('n').evaluate().re).toBe(0);
    });

    test('a nested list cannot supply the flat list arm', () => {
      const engine = new ComputeEngine();
      const { diagnostics } = executeEpsil(
        engine,
        'function nested(b: boolean) { missing if b else [[1], [2]] }'
      );
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const fn = engine.expr([
        'Function',
        ['nested', 'b'],
        ['Typed', 'b', "'boolean'"],
      ]);
      expect(() => compile(fn, options)).toThrow(/arms of two types/);
    });

    test('absence in the first arm, and a nested length that still declines', () => {
      const f = compile(
        ce.expr(['Function', ['maybeList', 'b'], ['Typed', 'b', "'boolean'"]]),
        options
      );
      expect(f.run!(true)).toBeUndefined();
      expect(f.run!(false)).toEqual([1, 2]);
      expect(() => compile(ce.expr(['size', 'True']), options)).toThrow(
        /arms of two types/
      );
    });
  }
);
