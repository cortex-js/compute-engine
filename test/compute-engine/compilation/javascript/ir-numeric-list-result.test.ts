import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

describe.each([{}, { constantFold: false }, { passes: false }])(
  'numeric approximation of a real vector %j',
  (passes) => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const options = { fallback: false, ...passes };
    beforeAll(() => {
      const source = readFileSync(
        'test/epsil/applications/pde-and-structures.epsil',
        'utf8'
      );
      const part = (start: string, end: string) =>
        source.slice(
          source.indexOf(start),
          source.indexOf(end, source.indexOf(start))
        );
      const { diagnostics } = executeEpsil(
        ce,
        part('function interior', 'const nx') +
          part('function ftcs(', '/// Thomas') +
          part('function ftcsError', '// numpy')
      );
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      ce.declare('sizeIn', 'integer');
      ce.declare('ratioIn', 'real');
    });
    test('the heat equation error on two grids', () => {
      const f = compile(ce.expr(['ftcsError', 'sizeIn', 'ratioIn']), options);
      for (const sizeIn of [6, 12])
        for (const denominator of [2, 6]) {
          const call = ce.box([
            'ftcsError',
            sizeIn,
            ['Rational', 1, denominator],
          ]);
          const expected = call.evaluate().N().re;
          expect(f.run!({ sizeIn, ratioIn: 1 / denominator })).toBeCloseTo(
            expected,
            12
          );
          expect(compile(call, options).run!({})).toBeCloseTo(expected, 12);
        }
    });
    test('the order of the error on successive grids', () => {
      const f = compile(ce.expr(['observedOrder', 'ratioIn']), options);
      for (const denominator of [2, 6]) {
        const call = ce.box(['observedOrder', ['Rational', 1, denominator]]);
        expect(f.run!({ ratioIn: 1 / denominator })).toBeCloseTo(
          call.evaluate().N().re,
          8
        );
      }
    });
    test('complex broadcast elements cannot supply the real lane', () => {
      ce.declare('complexIn', 'complex');
      const vector = ce.box([
        'Sin',
        ['Multiply', 'complexIn', ['Range', 1, 'sizeIn']],
      ]);
      expect(vector.type.toString()).toBe('list<number>');
      const call = ce.function('N', [vector]);
      expect(() => compile(call, { ...options, mode: 'complex' })).toThrow(
        /list without proven real elements/
      );
    });

    test('a mixed collection remains outside the numeric proof', () => {
      const call = ce.box(['N', ['List', 'ratioIn', "'x'"]]);
      expect(() => compile(call, options)).toThrow(/only a number/);
    });
  }
);
