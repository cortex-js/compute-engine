import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';
import { createJavaScriptRuntime } from '../../../../src/runtime.js';

describe.each([{}, { constantFold: false }, { cse: false }])(
  'local returned vectors %j',
  (passes) => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const options = { fallback: false, ...passes };
    const typed = (name: string, type: string) =>
      ce.box([
        'Function',
        [name, 'dataIn'],
        ['Typed', 'dataIn', "'" + type + "'"],
      ]);
    beforeAll(() => {
      const source = readFileSync(
        'test/epsil/applications/machine-learning.epsil',
        'utf8'
      );
      const part = (start: string, end: string) =>
        source.slice(
          source.indexOf(start),
          source.indexOf(end, source.indexOf(start))
        );
      const { diagnostics } = executeEpsil(
        ce,
        part('column(rows:', '/// df.groupby') +
          part('function standardScaler', 'let scale') +
          part('function minMaxScaler', '/// Indices') +
          `
function shift(xs: list<real>) {
  let delta = xs
  (row: list<real>) => row - delta
}
function rescale(xs: list<real>) {
  let delta = xs
  (row: list<real>) => row * delta + delta
}
function amplify(gain: real) {
  let factor = gain + 1
  (row: list<real>) => row * factor
}
function changing(xs: list<real>) {
  let delta = xs
  (row: list<real>) => { delta = row; row - delta }
}
function untyped(xs: list<real>) {
  let delta = xs
  row => row - delta
}
`
      );
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    });
    test.each(['standardScaler', 'minMaxScaler'])(
      '%s returns independent fitted functions',
      (name) => {
        const factory = compile(typed(name, 'list<list<real>>'), options);
        expect(factory.freeSymbols).toEqual([]);
        expect(factory.shippable).toBe(false);
        expect(() => createJavaScriptRuntime().load({ ...factory })).toThrow(
          /local execution/
        );
        const data = [
          [1, 3, 5, 2],
          [3, 6, 7, 9],
          [8, 7, 10, 5],
        ];
        const call = ce.box([
          name,
          ['List', ...data.map((r) => ['List', ...r] as ['List', ...number[]])],
        ]);
        const closed = compile(call, options);
        expect(closed.runAsync).toBeUndefined();
        expect(closed.broadcast).toBeUndefined();
        expect(() => createJavaScriptRuntime().load({ ...closed })).toThrow(
          /local execution/
        );
        const fit = factory.run!(data);
        const other = factory.run!(data.map((r) => r.map((x) => x + 2)));
        const fixed = closed.run!({});
        const ref = call.evaluate();
        for (const row of data) {
          const expected = Array.from(
            ce
              .function('Apply', [ref, ce.box(['List', ...row])])
              .evaluate()
              .each(),
            (x) => x.N().re
          );
          for (const [fn, input] of [
            [fit, row],
            [other, row.map((x) => x + 2)],
            [fixed, row],
          ] as const) {
            if (typeof fn !== 'function')
              throw new Error('Expected a function');
            const result = fn(input);
            expect(result).toHaveLength(expected.length);
            expected.forEach((x, i) =>
              expect((result as number[])[i]).toBeCloseTo(x, 10)
            );
          }
        }
      }
    );
    test('a captured local snapshots a list supplied by the caller', () => {
      const f = compile(typed('shift', 'list<real>'), options);
      const xs = [2, 4];
      const transform = f.run!(xs);
      if (typeof transform !== 'function')
        throw new Error('Expected a function');
      xs[1] = 100;
      expect(() => transform([1])).toThrow(/incompatible-dimensions/);
      expect(transform([4, 7])).toEqual([2, 3]);
      expect(transform([1, 2])).toEqual([-1, -2]);
    });
    test('repeated reads retain the snapshot after optimization', () => {
      const f = compile(typed('rescale', 'list<real>'), options);
      const xs = [2, 4];
      const transform = f.run!(xs);
      if (typeof transform !== 'function')
        throw new Error('Expected a function');
      expect(transform([4, 7])).toEqual([10, 32]);
      xs[1] = 100;
      expect(transform([4, 7])).toEqual([10, 32]);
      expect(() => transform(new Float64Array(2) as never)).toThrow(
        /typed array/
      );
      expect(() => transform('ab')).toThrow(/string/);
    });
    test('a captured scalar broadcasts over the supplied length', () => {
      const f = compile(typed('amplify', 'real'), options);
      const apply = f.run!(2);
      if (typeof apply !== 'function') throw new Error('Expected a function');
      expect(apply([1, 3])).toEqual([3, 9]);
      expect(apply([])).toEqual([]);
    });
    test.each(['changing', 'untyped'])('%s still declines', (name) => {
      expect(() => compile(typed(name, 'list<real>'), options)).toThrow();
    });
  }
);
