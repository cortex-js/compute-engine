import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

const source = readFileSync(
  'test/epsil/applications/monkey-interpreter.epsil',
  'utf8'
);
const disassembler = source.slice(
  source.indexOf('type opdef ='),
  source.indexOf('\n}', source.indexOf('function disassemble(')) + 2
);

describe.each([{}, { constantFold: false }, { passes: false }])(
  'declared string accumulators %j',
  (passes) => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const options = { fallback: false, ...passes };
    beforeAll(() => {
      const { diagnostics } = executeEpsil(
        ce,
        disassembler +
          `
        function labels(n: integer) {
          let result: list<string> = []
          for i in 1..n { result = [...result, "row {i}"] }
          result
        }
        function fractionText(n: integer) {
          let values: list<real> = []
          for i in 1..n { values = [...values, i / 3] }
          map(String, values)
        }
        function replaceLines(s: string) {
          let result: list<string> = []
          result = [s]
          result
        }
      `
      );
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      ce.declare('bytesIn', 'list<integer>');
    });

    test('a loop appends strings to an empty declared list', () => {
      for (const n of [0, 3]) {
        const call = ce.function('labels', [ce.number(n)]);
        const ref = call.evaluate().ops.map((x) => x.string);
        expect(compile(call, options).run!({})).toEqual(ref);
      }
    });

    test('Monkey lists offsets and zero, one or two operands', () => {
      const f = compile(ce.expr(['disassemble', 'bytesIn']), options);
      for (const bytesIn of [[], [0, 255, 254], [26, 0, 4, 2, 1, 20, 5]]) {
        const call = ce.function('disassemble', [ce.box(['List', ...bytesIn])]);
        const ref = call.evaluate().ops.map((x) => x.string);
        expect(f.run!({ bytesIn })).toEqual(ref);
        if (bytesIn.length)
          expect(compile(call, options).run!({})).toEqual(ref);
      }
    });

    test('a truncated operand cannot print as NaN', () => {
      const f = compile(ce.expr(['disassemble', 'bytesIn']), options);
      for (const bytesIn of [[20], [0], [26, 0, 1]]) {
        const call = ce.function('disassemble', [ce.box(['List', ...bytesIn])]);
        expect(call.evaluate().operator).toBe('Error');
        expect(() => f.run!({ bytesIn })).toThrow(/expected-present/);
      }
    });

    test('a list of exact fractions still declines', () => {
      const call = ce.function('fractionText', [ce.number(2)]);
      expect(() => compile(call, options)).toThrow(/String of an operand/);
    });

    test('a replacement other than a string join still declines', () => {
      const call = ce.function('replaceLines', [ce.string('x')]);
      expect(() => compile(call, options)).toThrow(
        /replacement of a string list/
      );
    });
  }
);
