import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

function part(program: string, start: string, end: string) {
  const source = readFileSync(
    'test/epsil/applications/' + program + '.epsil',
    'utf8'
  );
  return source.slice(
    source.indexOf(start),
    source.indexOf(end, source.indexOf(start))
  );
}
const ce = new ComputeEngine();
ce.jit = 'off';
beforeAll(() => {
  const { diagnostics } = executeEpsil(
    ce,
    part('search-and-puzzles', 'function lcs', '// Levenshtein') +
      part('bioinformatics', 'type alias scoring', '// Score of an alignment') +
      `
function buildText(s: string,k: integer) {
  let output = []
  for i in 1..k { output = [s[i], ...output] }
  stringJoin(output)
}
function escapeText(s: string,k: integer) {
  let output = []
  for i in 1..k { output = [s[i], ...output] }
  (stringJoin(output),output)
}
function gridValue(n: integer) {
  let rows = [arrayFrom(repeat(0, n), "integer<0..100>") for i in 1..n]
  rows[1][2] = 7
  rows[1][2] + rows[2][2]
}
`
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  ce.declare('leftText', 'string');
  ce.declare('rightText', 'string');
});
describe.each([{}, { constantFold: false }, { cse: false }])(
  'text traceback %j',
  (opts) => {
    const options = { fallback: false, ...opts };
    test('independent rows in the longest common subsequence table', () => {
      const fn = compile(ce.box(['lcs', 'leftText', 'rightText']), options);
      for (const [leftText, rightText] of [
        ['GATTACA', 'GCATGCU'],
        ['', 'xyz'],
        ['aaa', ''],
        ['abc', 'def'],
        ['é🚴🏽xy', '🚴🏽éy'],
      ]) {
        const call = ce.box(['lcs', { str: leftText }, { str: rightText }]);
        const expected = call.evaluate().string;
        expect(fn.run!({ leftText, rightText })).toBe(expected);
        expect(compile(call, options).run!({})).toBe(expected);
      }
      expect(compile(ce.box(['gridValue', 2]), options).run!({})).toBe(7);
    });
    test('alignment preserves the positions of gaps and letters', () => {
      const call = ce.box([
        'needlemanWunsch',
        "'GATTACA'",
        "'GCATGCU'",
        [
          'Dictionary',
          ['KeyValuePair', "'same'", 1],
          ['KeyValuePair', "'mismatch'", -1],
          ['KeyValuePair', "'gap'", -1],
        ],
      ]);
      const ref = call.evaluate();
      expect(compile(call, options).run!({})).toEqual({
        score: ref.get('score')!.re,
        top: ref.get('top')!.string,
        bottom: ref.get('bottom')!.string,
      });
    });
    test('an absent element gives a join error and cannot escape as a list', () => {
      const call = ce.box(['buildText', "'ab'", 3]);
      expect(call.evaluate().operator).toBe('Error');
      const f = compile(ce.box(['buildText', 'leftText', 3]), options);
      expect(f.run!({ leftText: 'abc' })).toBe('cba');
      expect(() => f.run!({ leftText: 'ab' })).toThrow(TypeError);
      expect(() =>
        compile(ce.box(['escapeText', "'ab'", 3]), options)
      ).toThrow();
    });
  }
);
