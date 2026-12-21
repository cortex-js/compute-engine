import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

describe.each([{}, { constantFold: false }, { passes: false }])(
  'pair comprehensions %j',
  (passes) => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const options = { fallback: false, ...passes };
    beforeAll(() => {
      const source = readFileSync(
        'test/epsil/applications/compression-codecs.epsil',
        'utf8'
      );
      const part = (start: string, end: string) =>
        source.slice(
          source.indexOf(start),
          source.indexOf(end, source.indexOf(start))
        );
      const { diagnostics } = executeEpsil(
        ce,
        part('function frequencies', '// Python:') +
          part('type alias model', '/// Narrow') +
          `
        function values(xs: list<tuple<integer, integer>>) { [v for (_, v) in xs] }
        function keysOnly(xs: list<tuple<integer, integer>>) { [k for (k, _) in xs] }
        function mismatched(xs: list<tuple<integer, integer>>, n: integer) {
          [k + v for i in 1..n, (k, v) in [xs[i]]]
        }
      `
      );
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      ce.declare('symbolsIn', 'list<integer>');
    });
    test('only the named component is bound', () => {
      const xs = ce.box(['List', ['Tuple', 3, 5], ['Tuple', 7, 4]]);
      for (const name of ['values', 'keysOnly']) {
        const call = ce.function(name, [xs]);
        expect(compile(call, options).run!({})).toEqual(
          [...call.evaluate().each()].map((x) => x.re)
        );
      }
      const unsafe = ce.function('mismatched', [xs, ce.number(3)]);
      expect(() => compile(unsafe, options)).toThrow(
        /unsupported dependent source/
      );
    });
    test('entropy from the counts of observed symbols', () => {
      const call = ce.box(['entropy', ['List', 1, 2, 1, 3, 3]]);
      expect(compile(call, options).run!({})).toBeCloseTo(
        call.evaluate().N().re,
        12
      );
    });
    test('the original model preserves symbol order and interval endpoints', () => {
      const f = compile(ce.expr(['makeModel', 'symbolsIn']), options);
      for (const symbolsIn of [
        [1],
        [3, 1, 1, 3, 2],
        [9, 2, 2, 9, 2, 1, 1, 9],
      ]) {
        const call = ce.box(['makeModel', ['List', ...symbolsIn]]);
        const rows = [...call.evaluate().each()];
        const out = f.run!({ symbolsIn }) as number[][];
        expect(out).toHaveLength(rows.length);
        rows.forEach((row, i) => {
          expect(out[i]).toHaveLength(3);
          expect(out[i][0]).toBe(row.ops[0].re);
          for (const k of [1, 2])
            expect(out[i][k]).toBeCloseTo(row.ops[k].N().re, 12);
        });
      }
    });
  }
);
