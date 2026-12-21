import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

const source = readFileSync('test/epsil/applications/chemistry.epsil', 'utf8');
const chemistry = [
  source.slice(source.indexOf('let digitChars'), source.indexOf('isUpper(c:')),
  source.split('\n').find((line) => line.startsWith('isDigit(c:')),
  source.slice(
    source.indexOf('function readCount('),
    source.indexOf('// A sequence of items')
  ),
].join('\n');

const scan = chemistry + `
  function scanCounts(text: string) {
    let cs = characters(text)
    let j = 1
    let total = 0
    while j <= length(cs) {
      let n = 1
      (n, j) := readCount(cs, j, 1)
      total += n
      j += 1
    }
    (total, j)
  }
`;

describe.each([{}, { constantFold: false }, { passes: false }])(
  'computed tuple assignments %j',
  (passes) => {
    let ce: ComputeEngine;
    beforeEach(() => {
      ce = new ComputeEngine();
      ce.jit = 'off';
    });
    const options = { fallback: false, ...passes };
    const setup = (program: string) => {
      const { diagnostics } = executeEpsil(ce, program);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    };

    test('readCount feeds simultaneous writes in a loop', () => {
      setup(scan);
      ce.declare('s', 'string');
      const f = compile(ce.expr(['scanCounts', 's']), options);
      for (const s of ['', '2H12O', 'C90', '123', '🥼3O']) {
        const call = ce.function('scanCounts', [ce.string(s)]);
        const expected = call.evaluate().ops.map((x) => x.re);
        expect(f.run!({ s })).toEqual(expected);
        expect(compile(call, options).run!({})).toEqual(expected);
      }
    });

    test('an effectful helper reads both old values and runs once', () => {
      setup(`
        type Counter = object{calls: integer}
        function step(c: Counter, x: integer, y: integer) -> tuple<integer, integer> {
          c.calls = c.calls + 1
          (y, x + 1)
        }
        function once(n: integer) {
          let c = Counter(calls: 0)
          let a = n
          let b = 7
          (a, b) := step(c, a, b)
          (a, b, c.calls)
        }
      `);
      const call = ce.function('once', [ce.number(4)]);
      expect(call.evaluate().ops.map((x) => x.re)).toEqual([7, 5, 1]);
      expect(compile(call, options).run!({})).toEqual([7, 5, 1]);
    });

    test.each([': real', ''])('real write to cost%s', (annotation) => {
      setup(`
        function splitAt(x: real) { (x / 2, 3) }
        function mixed(x: real) {
          let cost${annotation} = 0
          let pos: integer = 1
          (cost, pos) := splitAt(x)
          (cost, pos)
        }
      `);
      const call = ce.function('mixed', [ce.number(7)]);
      expect(call.evaluate().ops.map((x) => x.re)).toEqual([3.5, 3]);
      expect(compile(call, options).run!({})).toEqual([3.5, 3]);
    });

    test('a list, wrong arity, or incompatible component declines', () => {
      setup(`
        function twoList(x: integer) { [x, x] }
        function threeTuple(x: integer) { (x, x, x) }
        function fractionPair(x: integer) { (x, x / 2) }
      `);
      for (const helper of ['twoList', 'threeTuple', 'fractionPair']) {
        const name = 'reject' + helper;
        setup(`
          function ${name}(x: integer) {
            let a: integer = 0
            let b: integer = 1
            (a, b) := ${helper}(x)
            a + b
          }
        `);
        const call = ce.function(name, [ce.number(5)]);
        expect(() => compile(call, options)).toThrow(
          helper === 'fractionPair'
            ? /a value that is not integer/
            : /a pattern of 2 names/
        );
      }
    });
  }
);
