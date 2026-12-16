import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

// CE-3096: a view whose count follows the count of its source (`Reverse`,
// `RotateLeft`, `RotateRight`, `Rest`, `Most`, `Take`, `Drop`) reads the count
// of an eager source that is not evaluated yet (`viewSourceCount()`). Under a
// lazy `Map`, `Reverse(Characters("abc"))` keeps `Characters("abc")`
// unevaluated; the view had no count, so the `Map` had none, and a `Reverse`
// of the `Map` stayed unevaluated.

const ce = new ComputeEngine();

function evaluate(json: unknown): string {
  return ce
    .box(json as any)
    .evaluate()
    .toString();
}

const g = ['Function', 'g', 'g'];
const chars = ['Characters', "'abcd'"];

describe('CE-3096: the Epsil witness', () => {
  test.each([
    [
      'stringJoin(reverse(map(g => stringJoin(g), partition(reverse(characters("abc")), 2))))',
      '"acb"',
    ],
    [
      'stringJoin(reverse(map(g => stringJoin(g), partition(reverse(characters("1234567")), 3))))',
      '"1432765"',
    ],
    ['reverse(map(g => g, reverse(characters("abc"))))', '["a","b","c"]'],
  ])('%s', (source, value) => {
    const result = executeEpsil(new ComputeEngine(), source);
    expect({
      value: result.value.toString(),
      diagnostics: result.diagnostics.map((d) => d.message),
    }).toEqual({ value, diagnostics: [] });
  });
});

describe('CE-3096: the count of a view over an unevaluated eager source', () => {
  test.each([
    [['Reverse', chars], 4],
    [['RotateLeft', chars, 1], 4],
    [['RotateRight', chars, 1], 4],
    [['Rest', chars], 3],
    [['Most', chars], 3],
    [['Take', chars, 2], 2],
    [['Drop', chars, 1], 3],
  ])('%j', (json, count) => {
    expect(ce.box(json as any).count).toBe(count);
  });
});

describe('CE-3096: a view over a Map over such a view', () => {
  test.each([
    [['Reverse', ['Map', g, ['Reverse', chars]]], '["a","b","c","d"]'],
    [['Reverse', ['Map', g, ['Rest', chars]]], '["d","c","b"]'],
    [['Reverse', ['Map', g, ['Most', chars]]], '["c","b","a"]'],
    [['Reverse', ['Map', g, ['Take', chars, 2]]], '["b","a"]'],
    [['Reverse', ['Map', g, ['Drop', chars, 1]]], '["d","c","b"]'],
    // The read by position of a rotation uses the count of its walk: with
    // the count known and no element read, the result was `[]`.
    [['Reverse', ['Map', g, ['RotateLeft', chars, 1]]], '["a","d","c","b"]'],
    [['Reverse', ['Map', g, ['RotateRight', chars, 1]]], '["c","b","a","d"]'],
    [['Most', ['Map', g, ['RotateLeft', chars, 1]]], '["b","c","d"]'],
    [['At', ['Map', g, ['Most', chars]], -1], '"c"'],
    [['At', ['Map', g, ['Drop', chars, 1]], -3], '"b"'],
    // Before the dropped element, as `At(["b", "c", "d"], -4)`.
    [['At', ['Map', g, ['Drop', chars, 1]], -4], '"Missing"'],
    [['Length', ['Map', g, ['Rest', chars]]], '3'],
    [['Reverse', ['Map', g, ['Reverse', ['Divisors', 12]]]], '[1,2,3,4,6,12]'],
  ])('%j', (json, value) => {
    expect(evaluate(json)).toBe(value);
  });
});

describe('CE-3096: an empty eager source, on both routes', () => {
  const empty = ['Characters', "''"];
  test.each([
    [['Reverse', ['Map', g, ['Reverse', empty]]]],
    [['Reverse', ['Map', g, ['Rest', empty]]]],
    [['Reverse', ['Map', g, ['Most', empty]]]],
  ])('%j', async (json) => {
    expect(evaluate(json)).toBe('[]');
    const async = await ce.box(json as any).evaluateAsync();
    expect(async.toString()).toBe('[]');
  });
});
