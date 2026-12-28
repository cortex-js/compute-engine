import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil';

/** `==` of two lists is one boolean, also when a side is computed from a
 * parameter with no type, so that only its value shows that it is a list. */
describe('two whole lists compared, one computed from a parameter', () => {
  const forms = (comparison: string, args: string) => [
    `function f(X, Y) { ${comparison} }; f(${args})`,
    `function f(X, Y) { if ${comparison} { "yes" } else { "no" } }; f(${args})`,
    `function f(X, Y) { let n = 0; while n < 2 && ${comparison} { n = n + 1 }; n }; f(${args})`,
  ];

  test.each([
    ['X + 1 == Y', '[1, 2, 3], [2, 3, 4]', true],
    ['X + 1 == Y', '[1, 2, 3], [2, 3, 9]', false],
    ['X + 1 == Y', '[1, 2], [2, 3, 4]', false],
    ['X^2 == Y', '[1, 2], [1, 4]', true],
    ['X + 1 != Y', '[1, 2], [2, 9]', true],
    ['!(X + 1 == Y)', '[1, 2], [2, 3]', false],
    ['Y == (X > 0)', '[1, 2], [True, True]', true],
  ])('%s with %s is %s', async (comparison, args, expected) => {
    const [value, branch, loop] = forms(comparison, args);
    for (const [source, result] of [
      [value, expected ? 'True' : 'False'],
      [branch, expected ? '"yes"' : '"no"'],
      [loop, expected ? '2' : '0'],
    ]) {
      const ce = new ComputeEngine();
      expect(String(executeEpsil(ce, source).value)).toBe(result);
      const later = await executeEpsilAsync(new ComputeEngine(), source);
      expect(String(later.value)).toBe(result);
    }
  });

  test('a list compared with a number selects at each position', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'function f(X, y) { if X + 1 == y { 1 } else { 0 } }; f([1, 2], 3)'
    );
    expect(String(value)).toBe('[0,1]');
  });
});
