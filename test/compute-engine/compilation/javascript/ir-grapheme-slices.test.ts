import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

describe.each([{}, { constantFold: false }, { passes: false }])(
  'string slices %j',
  (passes) => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const options = { fallback: false, ...passes };
    beforeAll(() => {
      ce.declare('str', 'string');
      ce.declare('countIn', 'real');
      ce.declare('linesIn', 'list<string>');
    });

    test.each(['Take', 'Drop', 'Rest', 'Most'])(
      '%s counts grapheme clusters',
      (op) => {
        const unary = op === 'Rest' || op === 'Most';
        const call = ce.function(
          op,
          unary ? [ce.symbol('str')] : [ce.symbol('str'), ce.symbol('countIn')]
        );
        const f = compile(call, options);
        for (const str of ['', 'a👩‍💻🇨🇦e\u0301', '🇺🇸🇬', '\u0301a']) {
          for (const countIn of unary
            ? [0]
            : [-10, -2.5, -1, 0, 0.5, 1, 2, 10]) {
            const value = call
              .subs({ str: ce.string(str), countIn: ce.number(countIn) })
              .evaluate();
            expect(typeof value.string).toBe('string');
            expect(f.run!({ str, countIn })).toBe(value.string);
          }
        }
      }
    );

    test('a list stays a list and string reversal still declines', () => {
      const f = compile(ce.expr(['Drop', 'linesIn', 1]), options);
      expect(f.run!({ linesIn: ['abc', 'def'] })).toEqual(['def']);
      expect(() => compile(ce.expr(['Reverse', 'str']), options)).toThrow();
    });

    test('bioinformatics suffix ordering and transform', () => {
      const source = readFileSync(
        'test/epsil/applications/bioinformatics.epsil',
        'utf8'
      );
      const { diagnostics } = executeEpsil(
        ce,
        source.slice(
          source.indexOf('suffixArray(t:'),
          source.indexOf('// FM-index')
        )
      );
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const f = compile(ce.expr(['bwt', 'str']), options);
      for (const str of ['banana$', 'abab$', 'GATTACA$']) {
        expect(f.run!({ str })).toBe(
          ce.function('bwt', [ce.string(str)]).evaluate().string
        );
      }
    });
  }
);
