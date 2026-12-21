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

describe.each([{}, { constantFold: false }, { passes: false }])(
  'character list searches %j',
  (passes) => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const options = { fallback: false, ...passes };
    const list = (xs: string[]) =>
      ce.function('List', xs.map((x) => ce.character(x)));

    test('chemistry reads digits directly and through isDigit', () => {
      const { diagnostics } = executeEpsil(ce, chemistry);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      ce.declare('inputChars', 'list<character>');
      ce.declare('offset', 'integer');
      const typed = compile(
        ce.function('readCount', [
          ce.symbol('inputChars'),
          ce.symbol('offset'),
          ce.One,
        ]),
        options
      );
      for (const [xs, offset, expected] of [
        [['C', 'r', '2', 'O', '7'], 3, [2, 4]],
        [['👩‍🔬', '0', '4', '2'], 2, [42, 5]],
        [['C', 'a'], 1, [1, 1]],
        [['3'], 2, [1, 2]],
        [[], 1, [1, 1]],
      ] as [string[], number, number[]][]) {
        const expr = ce.function('readCount', [
          list(xs),
          ce.number(offset),
          ce.One,
        ]);
        expect(expr.evaluate().ops.map((x) => x.re)).toEqual(expected);
        expect(compile(expr, options).run!({})).toEqual(expected);
        expect(typed.run!({ inputChars: xs, offset })).toEqual(expected);
      }
    });

    test('adjacent characters keep their positions', () => {
      const { diagnostics } = executeEpsil(ce, `
        function position(xs: list<character>, i: integer) {
          indexOf(["e", "\u0301", "é"], xs[i])
        }
      `);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      for (const i of [1, 2, 3]) {
        const call = ce.function('position', [
          list(['e', '\u0301', 'é']), ce.number(i),
        ]);
        expect(call.evaluate().re).toBe(i);
        expect(compile(call, options).run!({})).toBe(i);
      }
    });

    test('neither the list nor its characters can escape a search', () => {
      ce.declare('isCharHost', {
        signature: '(any) -> boolean',
        pure: false,
        evaluate: ([x]) => x._kind === 'character' ? ce.True : ce.False,
      });
      const { diagnostics } = executeEpsil(ce, `
        function copyList(xs: list<character>) { xs }
        function copyChar(xs: list<character>) { xs[1] }
        function expose(c: character) {
          c in characters("ab") and isCharHost(c)
        }
        function forwarded(xs: list<character>) { expose(xs[1]) }
        function mixed(xs: list<character>) {
          if xs[1] in characters("ab") { isCharHost(xs[1]) } else { false }
        }
      `);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      for (const name of ['copyList', 'copyChar', 'forwarded', 'mixed']) {
        const expr = ce.function(name, [list(['a', 'b'])]);
        expect(() => compile(expr, options)).toThrow(/Could not compile/);
      }
    });
  }
);
