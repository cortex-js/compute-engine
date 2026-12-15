import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3070: an error of a user function that an operator calls is the value
// of the call, as it is for `map`: the replacement function of
// `stringReplace` (`replaceByPattern` in `library/regexp.ts`), and the key
// function or the comparator of `sort` and `ordering` (`sortedIndicesWalk`
// in `library/collections.ts`), and the key function of `groupBy`. In
// `chunkBy` the error takes the place of the element, which is in no run.
//

const HALF = 'function half(n: integer) -> integer { n / 2 }\n';

function run(source: string): { value: string; valid: boolean } {
  const r = executeEpsil(new ComputeEngine(), HALF + source);
  return { value: r.value.toString(), valid: r.value.isValid };
}

describe('CE-3070 AN ERROR OF A CALLBACK IS THE VALUE', () => {
  test.each([
    'stringReplace("ab", regExp("a"), m => String(half(3)))',
    'sort([3, 1], k => half(k))',
    'sort([1, 3], (a, b) => half(a) - half(b))',
    'ordering([3, 1], k => half(k))',
    'groupBy([2, 1], k => half(k))',
    'chunkBy([2, 1], k => half(k))',
  ])('%s', (source) => {
    const r = run(source);
    expect(r.valid).toBe(false);
    expect(r.value).toMatch(/incompatible-type/);
  });

  test.each([
    ['stringReplace("ab", regExp("a"), m => "x")', '"xb"'],
    // A value that is not a string and not an error keeps the call symbolic.
    [
      'stringReplace("ab", regExp("a"), m => 1)',
      'StringReplace("ab", RegExp("a"), (m) => 1)',
    ],
    ['sort([4, 2], k => half(k))', '[2,4]'],
    // The comparator is not applied to the pair that would fail.
    ['sort([1, 2], (a, b) => half(a) - b)', '[1,2]'],
  ])('unchanged: %s', (source, expected) => {
    expect(run(source).value).toBe(expected);
  });
});
