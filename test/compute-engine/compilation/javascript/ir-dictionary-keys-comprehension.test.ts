import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

const source = readFileSync(
  'test/epsil/applications/compression-codecs.epsil',
  'utf8'
);
const decoder = source.slice(
  source.indexOf('function huffmanDecode('),
  source.indexOf('// RFC 1951, 3.2.2: lengths')
);

describe.each([{}, { constantFold: false }, { passes: false }])(
  'dictionary comprehensions over keys %j',
  (passes) => {
    const options = { fallback: false, ...passes };
    let ce: ComputeEngine;
    beforeEach(() => {
      ce = new ComputeEngine();
      ce.jit = 'off';
      const { diagnostics } = executeEpsil(ce, decoder + `
        function invert(codes: dictionary<string>) {
          {codes[s]: numberFrom(s) for s in keys(codes)}
        }
        function copyCodes(codes: dictionary<string>) {
          {s: codes[s] for s in keys(codes)}
        }
      `);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    });

    test('the original decoder handles absent prefixes and complete codes', () => {
      const codes = ce.box([
        'Dictionary',
        ['KeyValuePair', "'65'", "'0'"],
        ['KeyValuePair', "'66'", "'10'"],
        ['KeyValuePair', "'67'", "'11'"],
      ]);
      ce.declare('bits', 'string');
      const f = compile(
        ce.function('huffmanDecode', [codes, ce.symbol('bits')]),
        options
      );
      for (const bits of ['', '1', '010110', '11100']) {
        const call = ce.function('huffmanDecode', [codes, ce.string(bits)]);
        const bytes = call.evaluate().ops.map((x) => x.re);
        expect(f.run!({ bits })).toEqual(bytes);
        expect(compile(call, options).run!({})).toEqual(bytes);
      }
    });

    test('numeric key order determines the last value for a repeated code', () => {
      const codes = ce.box([
        'Dictionary',
        ['KeyValuePair', "'12'", "'same'"],
        ['KeyValuePair', "'3'", "'same'"],
        ['KeyValuePair', "'01'", "'other'"],
      ]);
      const call = ce.function('invert', [codes]);
      const result = call.evaluate();
      expect(result.get('same')?.re).toBe(12);
      expect(result.get('other')?.re).toBe(1);
      expect(compile(call, options).run!({})).toEqual({ same: 12, other: 1 });
    });

    test('a list of dictionaries has no keys of its own', () => {
      const { diagnostics } = executeEpsil(ce, `
        function countKeys(xs: any) { {k: 1 for k in keys(xs)} }
        function countLoop(xs: any) {
          let n = 0
          for k in keys(xs) { n += 1 }
          n
        }
      `);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const xs = ce.box([
        'List',
        ['Dictionary', ['KeyValuePair', "'a'", 1]],
        ['Dictionary', ['KeyValuePair', "'a'", 2]],
      ]);
      for (const name of ['countKeys', 'countLoop']) {
        const call = ce.function(name, [xs]);
        expect(call.evaluate().operator).toBe('Error');
        expect(() => compile(call, options)).toThrow(/Could not compile/);
      }
    });

    test('the compiler does not eagerly draw a value for each key', () => {
      const { diagnostics } = executeEpsil(ce, `
        function draws(d: dictionary<string>) {
          {k: random() for k in keys(d)}
        }
      `);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const d = ce.box(['Dictionary', ['KeyValuePair', "'a'", "'x'"]]);
      expect(() => compile(ce.function('draws', [d]), options)).toThrow(
        /elements are not known|with an effect/
      );
    });

    test('a fractional label does not prove an integer symbol', () => {
      const codes = ce.box(['Dictionary', ['KeyValuePair', "'1.5'", "'0'"]]);
      const call = ce.function('invert', [codes]);
      expect(compile(call, options).run!({})).toEqual({ 0: 1.5 });
      const decode = ce.function('huffmanDecode', [codes, ce.string('0')]);
      expect(() => compile(decode, options)).toThrow(/Could not compile/);
    });

    test('a known key permits a runtime value, a runtime key declines', () => {
      ce.declare('code', 'string');
      const codes = ce.box(['Dictionary', ['KeyValuePair', "'65'", 'code']]);
      const copy = compile(ce.function('copyCodes', [codes]), options);
      expect(copy.run!({ code: '10' })).toEqual({ 65: '10' });
      expect(() => compile(ce.function('invert', [codes]), options)).toThrow(
        /key is not a string known/
      );
    });
  }
);
