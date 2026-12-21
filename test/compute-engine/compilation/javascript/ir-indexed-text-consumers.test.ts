import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

function fragment(file: string, start: string, end: string): string {
  const s = readFileSync('test/epsil/applications/' + file + '.epsil', 'utf8');
  const i = s.indexOf(start);
  return s.slice(i, s.indexOf(end, i));
}

const puzzle = 'search-and-puzzles';
const source = [
  fragment(puzzle, 'const maze =', 'manhattan(p, q) ='),
  fragment(puzzle, 'const lines =', 'function play('),
  fragment('circuits-and-control', 'function literal(', 'check("QM: bits'),
  fragment('compression-codecs', 'function bwt(s:', '/// Inverse BWT'),
].join('\n');

describe.each([{}, { constantFold: false }, { passes: false }])(
  'indexed strings %j',
  (passes) => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const options = { fallback: false, ...passes };
    beforeAll(() => {
      const { diagnostics } = executeEpsil(ce, source);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      ce.declare('inputText', 'string');
    });

    test('a checked maze row can supply another indexed read', () => {
      for (const [r, c] of [[1, 1], [6, 8], [3, 2]]) {
        const call = ce.function('mazeMoves', [ce.box(['Tuple', r, c])]);
        const expected = Array.from(call.evaluate().each(), (x) =>
          x.ops.map((y) => y.evaluate().re)
        );
        expect(compile(call, options).run!({})).toEqual(expected);
      }
    });

    test('the guard must prove both bounds of the actual index', () => {
      const { diagnostics } = executeEpsil(ce, `
        function weak(i: integer) {
          let rows = ["ab", "cd"]
          rows[i][1] == "c" if i <= 2 else false
        }
        function shifted(i: integer) {
          let rows = ["ab", "cd"]
          rows[i + 1][1] == "c" if 1 <= i <= 2 else false
        }
      `);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      ce.declare('idx', 'integer');
      for (const name of ['weak', 'shifted'])
        expect(() => compile(ce.expr([name, 'idx']), options)).toThrow(
          /a list that can be out of range/
        );
    });

    test('reading the first winning line preserves the empty case', () => {
      const f = compile(ce.expr(['winner', 'inputText']), options);
      for (const inputText of ['.........', 'XXXOO....', '..O.O.O..']) {
        const call = ce.function('winner', [ce.string(inputText)]);
        expect(f.run!({ inputText })).toBe(call.evaluate().string);
      }
    });

    test('a filtered join takes a read from one conditional arm', () => {
      const f = compile(ce.expr(['literal', 'inputText']), options);
      for (const inputText of ['----', '1-01', '0011']) {
        const call = ce.function('literal', [ce.string(inputText)]);
        expect(f.run!({ inputText })).toBe(call.evaluate().string);
      }
    });

    test('comparing rotations and joining the last column', () => {
      const f = compile(ce.expr(['bwt', 'inputText']), options);
      for (const inputText of ['a', 'banana$', 'abcabc', 'a😀b']) {
        const call = ce.function('bwt', [ce.string(inputText)]);
        const [text, row] = call.evaluate().ops;
        expect(f.run!({ inputText })).toEqual([text.string, row.re]);
      }
    });
  }
);
