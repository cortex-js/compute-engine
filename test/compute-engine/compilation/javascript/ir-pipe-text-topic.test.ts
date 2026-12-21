import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

describe.each([{}, { constantFold: false }, { passes: false }])(
  'text transformations with a leading pipe slot %j',
  (passes) => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const options = { fallback: false, ...passes };
    beforeAll(() => {
      const source = readFileSync(
        'test/epsil/applications/text-and-data.epsil',
        'utf8'
      );
      const start = source.indexOf('function escapeHtml(');
      const { diagnostics } = executeEpsil(
        ce,
        source.slice(start, source.indexOf('\n}', start) + 2) +
          `
        function padded(s: string) { s |> padEnd(_, 4, "0") }
        function repeated(s: string) { s |> stringReplace(_, "x", _) }
      `
      );
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      ce.declare('textIn', 'string');
    });
    test.each(['escapeHtml', 'padded'])(
      '%s keeps the original stage order',
      (name) => {
        const f = compile(ce.function(name, [ce.symbol('textIn')]), options);
        for (const textIn of ['', 'a<&>b', '&amp;', '👩‍💻', 'e\u0301']) {
          const call = ce.function(name, [ce.string(textIn)]);
          const v = call.evaluate();
          expect(typeof v.string).toBe('string');
          expect(f.run!({ textIn })).toBe(v.string);
          expect(compile(call, options).run!({})).toBe(v.string);
        }
      }
    );
    test('a second slot still declines', () => {
      expect(() => compile(ce.expr(['repeated', 'textIn']), options)).toThrow(
        /Pipe/
      );
    });
  }
);
