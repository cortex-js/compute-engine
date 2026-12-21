import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// The left side of a `Rule` is a pattern. Storing a rule in a variable keeps
// the names in it (`isRulePattern`, applied by `snapshotRunVariables`): with
// `x = 7`, `let r = Rule(x, 3)` stored `Rule(7, 3)`, which replaced nothing.
//

function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

describe('THE PATTERN OF A STORED RULE', () => {
  test('a rule in a variable replaces as the rule in the call does', () => {
    expect(run('let x = 7\nlet r = Rule(x, 3)\nr')).toBe('Rule(x, 3)');
    for (const rule of ['Rule(x, 3)', 'Rule(x, x + 1)', 'Rule(x^2, 5)']) {
      const direct = run(`let x = 7\nreplaceAll(x^2, ${rule})`);
      expect(direct).not.toBe('49');
      expect(run(`let x = 7\nlet r = ${rule}\nreplaceAll(x^2, r)`)).toBe(
        direct
      );
    }
  });

  test.each([
    ['a list', 'let rs = [Rule(x, 3)]\nreplaceAll(x^2, rs)'],
    ['a dictionary', 'let d = {a: Rule(x, 3)}\nreplaceAll(x^2, d.a)'],
    ['a second assignment', 'let r = Rule(y, 1)\nr = Rule(x, 3)\nreplaceAll(x^2, r)'],
    ['destructuring', 'let (r, q) = (Rule(x, 3), 1)\nreplaceAll(x^2, r)'],
  ])('a rule stored through %s', (_name, source) => {
    expect(run(`let x = 7\n${source}`)).toBe('9');
  });

  test('a local of a function', () => {
    expect(
      run(
        'function f() { let x = 7; let r = Rule(x, 3); replaceAll(x^2, r) }\nf()'
      )
    ).toBe('9');
  });

  // Unchanged: the right side is copied when the rule is stored, and
  // `Evaluate` asks for the value of the pattern.
  test('the right side is the value at the assignment', () => {
    expect(
      run('let x = 7\nlet r = Rule(y, x + 1)\nx = 10\nreplaceAll(y, r)')
    ).toBe('8');
  });

  test('a computed pattern', () => {
    expect(
      run('let v = y\nlet r = Rule(Evaluate(v), 3)\nreplaceAll(y^2, r)')
    ).toBe('9');
  });
});
