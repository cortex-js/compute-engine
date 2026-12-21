import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

const ce = new ComputeEngine();
ce.jit = 'off';
beforeAll(() => {
  const source = readFileSync(
    'test/epsil/applications/text-and-data.epsil',
    'utf8'
  );
  const { diagnostics } = executeEpsil(
    ce,
    source.slice(
      source.indexOf('function soundex'),
      source.indexOf('// US National Archives')
    ) +
      `
function readDigit(s: string) {
  let codes = {a: 4, b: 8}
  codes[characters(s)[1]]
}
function fallbackDigit(s:string) {
 let codes = {a: 4, undefined: 8}
 let code = codes[characters(s)[1]] ?? 3
 String(code)
}
function fractional(s:string) {
 let codes = {a: 1.5, b: 2.5}
 let code = codes[characters(s)[1]] ?? 3
 String(code)
}
function mixed(s:string) {
 let out = [s[1]]
 out = [...out,"a"]
 sort(out)
}
`
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  ce.declare('word', 'string');
  ce.declare('words', 'list<string>');
});
describe.each([{}, { constantFold: false }, { cse: false }])(
  'character reads %j',
  (opts) => {
    const options = { fallback: false, ...opts };
    test('Soundex grows a string list starting with the first letter', () => {
      const f = compile(ce.box(['soundex', 'word']), options);
      for (const word of [
        'Robert',
        'Rupert',
        'Rubin',
        'Ashcraft',
        'Tymczak',
        'Pfister',
        'Honeyman',
        'Éva',
        'ß',
        '👩‍🚀a',
      ]) {
        expect(f.run!({ word })).toBe(
          ce.box(['soundex', { str: word }]).evaluate().string
        );
      }
      expect(ce.box(['soundex', "''"]).evaluate().operator).toBe('Error');
      expect(() => f.run!({ word: '' })).toThrow(TypeError);
    });
    test('case conversion stays inside its guard', () => {
      for (const op of ['ToUpperCase', 'ToLowerCase']) {
        const f = compile(
          ce.box([
            'If',
            ['Greater', ['Length', ['Characters', 'word']], 0],
            [op, ['At', ['Characters', 'word'], 1]],
            "'none'",
          ]),
          options
        );
        expect(f.run!({ word: '' })).toBe('none');
        expect(f.run!({ word: 'Éva' })).toBe(op === 'ToUpperCase' ? 'É' : 'é');
        expect(() =>
          compile(ce.box([op, ['At', 'words', 1]]), options)
        ).toThrow(/out of range/);
      }
    });
    test('an absent key selects the fallback even with a key named undefined', () => {
      const f = compile(ce.box(['fallbackDigit', 'word']), options);
      for (const word of ['a', 'b', ''])
        expect(f.run!({ word })).toBe(
          ce.box(['fallbackDigit', { str: word }]).evaluate().string
        );
      expect(() => compile(ce.box(['mixed', 'word']), options)).toThrow(
        /list local written whole/
      );
      expect(() => compile(ce.box(['fractional', 'word']), options)).toThrow(
        /real lane/
      );
    });
  }
);

test('the bigint lookup still needs a present key', () => {
  const call = ce.box(['readDigit', 'word']);
  expect(compile(call, { fallback: false }).run!({ word: 'a' })).toBe(4);
  expect(() => compile(call, { fallback: false, mode: 'bigint' })).toThrow(
    /requires a present string/
  );
});
