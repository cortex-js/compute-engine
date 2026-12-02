import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// A program whose parse has an error does not run (CE-2182): the tree that
// the parser recovered is a guess, and running it can change the result or
// never end. A warning does not stop the run.
//

function run(source: string) {
  const r = executeEpsil(new ComputeEngine(), source);
  return {
    value: r.value.json === 'Nothing' ? 'Nothing' : r.value.toString(),
    codes: r.diagnostics.map((d) => d.message[0]),
  };
}

describe('a parse error', () => {
  test('a loop whose update was not read does not run', () => {
    // `*=` is not an operator: the parser drops `n *= 2`, and the loop
    // would never end.
    const r = run('let n = 1\nwhile n < 100 { n *= 2 }\nn');
    expect(r.value).toBe('Nothing');
    expect(r.codes).toContain('unexpected-symbol');
  });

  test('an argument that was not read', () => {
    const r = run('sum(k^2 for k in 1..10)');
    expect(r.value).toBe('Nothing');
    expect(r.codes).toEqual(['closing-bracket-expected', 'unexpected-symbol']);
  });
});

describe('every parse error stops the run', () => {
  test.each([
    ['a loop body with no braces', 'let n = 1\nwhile n < 100 n = n * 2\nn'],
    ['a comment with no end', '1\n/* abc'],
    ['a wrong lambda arrow', 'let f = x -> x + 1\nf(2)'],
    ['a break outside a loop', 'let s = 0; do { break }; s = 5; s'],
  ])('%s', (_, source) => {
    const r = run(source);
    expect(r.value).toBe('Nothing');
    expect(r.codes.length).toBeGreaterThan(0);
  });
});

describe('a type followed by `=` without a space', () => {
  // The lexer reads `>=` as one token; the type ends after its `>`.
  test.each([
    ['let xs:list<real>=[]; xs=[1,2.5]; xs', '[1,2.5]'],
    ['let m:list<list<integer>>=[[1]]; m', '[[1]]'],
    ['let c:tuple<integer, integer>=(1, 2); c', '(1, 2)'],
  ])('%s', (source, value) => {
    expect(run(source)).toEqual({ value, codes: [] });
  });
});
