import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3108: a finite lazy collection of rules (a comprehension, a `map`),
// written in the call of `replaceAll` or held by a variable, gives its
// rules (`ReplaceAll`, `src/compute-engine/library/core.ts`).
//

function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

describe('CE-3108 REPLACEALL WITH A COMPUTED LIST OF RULES', () => {
  test('the witness: a comprehension in a variable', () => {
    expect(
      run(
        'let rules = [Rule(evaluate(s), 1) for s in [x, y]]\nreplaceAll(x + y, rules)'
      )
    ).toBe('2');
  });

  test('a comprehension in the call', () => {
    expect(
      run('replaceAll(x + y, [Rule(evaluate(s), 1) for s in [x, y]])')
    ).toBe('2');
  });

  test('a map', () => {
    expect(
      run('replaceAll(x + y, map((s) => Rule(evaluate(s), 3), [x, y]))')
    ).toBe('6');
    expect(
      run(
        'let rs = map((s) => Rule(evaluate(s), 4), [x, y])\nreplaceAll(x + y, rs)'
      )
    ).toBe('8');
  });

  test('a comprehension that reads a parameter', () => {
    expect(
      run(
        'function at(e, a) { replaceAll(evaluate(e), [Rule(evaluate(s), a) for s in [x, y]]) }\n' +
          'at(x + y, 3)'
      )
    ).toBe('6');
  });

  test('a comprehension passed to a parameter', () => {
    expect(
      run(
        'function at(e, rs) { replaceAll(evaluate(e), rs) }\n' +
          'at(x * y, [Rule(evaluate(s), 2) for s in [x, y]])'
      )
    ).toBe('4');
  });

  test.each(['map(s => Rule(s, 2), [x,y])', '[Rule(s, 2) for s in [x,y]]'])(
    'the literal pattern s stays s in %s',
    (rules) => {
      expect(run('let rs=' + rules + '\nreplaceAll(s+x+y,rs)')).toBe(
        'x + y + 2'
      );
    }
  );

  // Unchanged: a written list, and an infinite collection, which stays.
  test('a written list', () => {
    expect(run('replaceAll(x + y, [Rule(x, 1), Rule(y, 1)])')).toBe('2');
  });

  test('an infinite collection', () => {
    expect(
      run('replaceAll(x, [Rule(x, k) for k in 1..PositiveInfinity])')
    ).toMatch(/^ReplaceAll\(/);
  });
});
