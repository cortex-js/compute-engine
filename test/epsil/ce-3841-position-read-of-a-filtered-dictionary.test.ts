/**
 * CE-3841: a read by position (`At` with an index) of a view whose value is a
 * dictionary or a record (a `Filter` or a `Dedup` of a dictionary, a `Join` of
 * dictionaries) reads the entries of the view in the order of its walk. The
 * refusal of CE-3631 applies to a `Map` of a dictionary, typed
 * `collection<…>`, and to a view of a set: it gave the error "expected
 * `dictionary | indexed_collection | tuple`, got `dictionary<number>`" for a
 * filtered dictionary too.
 */
import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil.js';

const ce = new ComputeEngine();

function run(source: string): string {
  const result = executeEpsil(ce, source);
  expect(result.diagnostics ?? []).toEqual([]);
  return result.value.toString();
}

const D = 'let d = {a: 1, b: 6, e: 8}\n';

describe('CE-3841: A READ BY POSITION OF A FILTERED DICTIONARY', () => {
  test('the witness', () => {
    expect(
      run(`let d = {a: 1, b: 6, e: 8}
filter(d, (e) => e[2] > 1)[1]`)
    ).toBe('("b", 6)');
  });

  test.each([
    ['filter(d, (e) => e[2] > 1)[-1]', '("e", 8)'],
    ['dedup(d)[1]', '("a", 1)'],
    ['join(d, {z: 0})[1]', '("a", 1)'],
    ['let big = filter(d, (e) => e[2] > 1)\nbig[1]', '("b", 6)'],
    ['filter(d, (e) => e[2] > 1)[1..2]', '[("b", 6),("e", 8)]'],
    ['filter(d, (e) => e[2] > 1)[[1, 2]]', '[("b", 6),("e", 8)]'],
    ['filter(filter(d, (e) => e[2] > 1), (e) => e[2] > 6)[1]', '("e", 8)'],
  ])('%s', (program, expected) => {
    expect(run(D + program)).toBe(expected);
  });

  test('a dictionary held by a variable of a wider declared type', () => {
    for (const t of ['any', 'collection'])
      expect(
        run(`let d: ${t} = {a: 1, b: 6, e: 8}
filter(d, (e) => e[2] > 1)[1]`)
      ).toBe('("b", 6)');
  });

  // CE-4281: an `Append` keeps the kind of its source, as a `Filter` does.
  test.each([
    ['append(d, ("z", 3))[1]', '("a", 1)'],
    ['append(filter(d, (e) => e[2] > 1), ("z", 3))[1]', '("b", 6)'],
    ['filter(append(d, ("z", 3)), (e) => e[2] > 1)[1]', '("b", 6)'],
  ])('an entry added to a dictionary of type any: %s', (program, expected) => {
    expect(run(`let d: any = {a: 1, b: 6, e: 8}\n${program}`)).toBe(expected);
  });

  test('a dictionary held by a name that another name holds', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'collection');
    ce.assign('u', ce.box({ dict: { a: 1, b: 6 } }));
    ce.declare('t', 'collection');
    ce.assign('t', ce.box('u'));
    const greater = ['Function', ['Greater', ['At', 'e', 2], 1], 'e'];
    const filter = ['Filter', 't', greater];
    const entry = ['Tuple', "'z'", 3];
    for (const [view, expected] of [
      [filter, '("b", 6)'],
      [['Append', filter, entry], '("b", 6)'],
      [['Filter', ['Append', 't', entry], greater], '("b", 6)'],
    ] as any[])
      expect(ce.box(['At', view, 1]).evaluate().toString()).toBe(expected);
  });

  test('the workaround gives the same entry', () => {
    expect(run(D + 'listFrom(filter(d, (e) => e[2] > 1))[1]')).toBe('("b", 6)');
  });

  test('an index into the written dictionary stays unevaluated', () => {
    expect(run(D + 'd[1]')).toBe('At({"a" -> 1, "b" -> 6, "e" -> 8}, 1)');
  });

  test('a Map of a dictionary and a filter of a set are still refused', () => {
    expect(run(D + 'map((e) => e[2], d)[1]')).toBe(
      'Error(ErrorCode("incompatible-type", "dictionary | indexed_collection | tuple", "collection<number>"), Map((e) => At(e, 2), d))'
    );
    expect(run(D + 'filter(map((e) => e[2], d), (x) => x > 1)[1]')).toMatch(
      /^Error\(ErrorCode\("incompatible-type"/
    );
    expect(
      run(`let s: collection = set(3, 1, 5)
filter(s, (x) => x > 1)[1]`)
    ).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
  });
});
