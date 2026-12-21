/**
 * CE-3631: a view that reads its source by position (`Take`, `Drop`, `Rest`,
 * `Most`, `Slice`, `Reverse`, the rotations, `Zip`) and the read `At` refuse
 * a `Map` or a `Filter` over a collection without positions (a dictionary, a
 * set held by a symbol of a wider declared type), as they refuse the
 * collection itself.
 *
 * The type of the `Map` of a dictionary is `collection<…>`, which an indexed
 * collection also matches, so the boxing does not refuse it, and the `Map`
 * stays a lazy view when it is evaluated as an operand. The views read its
 * elements by position and found none: `take(map(f, d), 1)` was `[]`. Over a
 * set held by `c: collection<integer>`, they read the set in its iteration
 * order: `Take(Map(f, c), 1)` was `[2]`, and `At(Map(f, c), 1)` was `1`.
 */
import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil/execute-epsil.js';

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

const D = 'let d = {a: 1, b: 6, e: 8}\n';

const viewError = (operand: string) =>
  `Error(ErrorCode("incompatible-type", "indexed_collection", "collection<tuple<string, number>>"), ${operand})`;

describe('A POSITIONAL VIEW OF A MAP OVER A DICTIONARY', () => {
  test('the witness', () => {
    const m = 'Map((e) => e, d)';
    expect(
      run(
        D +
          '(take(map((e) => e, d), 1), rest(map((e) => e, d)), drop(map((e) => e, d), 1), reverse(map((e) => e, d)), listFrom(map((e) => e, d)))'
      )
    ).toBe(
      `(${viewError(m)}, ${viewError(m)}, ${viewError(m)}, ${viewError(m)}, [("a", 1),("b", 6),("e", 8)])`
    );
  });

  test('the dictionary itself gives the same kind of error', () => {
    expect(run(D + 'take(d, 1)')).toBe(
      'Error(ErrorCode("incompatible-type", "indexed_collection", "dictionary<number>"), d)'
    );
  });

  test.each([
    ['most(m)'],
    ['slice(m, 1, 2)'],
    ['rotateLeft(m, 1)'],
    ['rotateRight(m, 1)'],
    ['zip(m, [1, 2, 3])'],
  ])('%s', (call) => {
    expect(run(D + 'let m = map((e) => e, d)\n' + call)).toBe(viewError('m'));
  });

  test('a Map or a Filter over the Map has no positions either', () => {
    expect(run(D + 'take(map((x) => x, map((e) => e, d)), 1)')).toBe(
      viewError('Map((x) => x, Map((e) => e, d))')
    );
    expect(run(D + 'take(filter(map((e) => e, d), (x) => true), 1)')).toBe(
      viewError('Filter(Map((e) => e, d), (x) => "True")')
    );
  });

  test('a read by position is an error, a key read is not', () => {
    const atError =
      'Error(ErrorCode("incompatible-type", "dictionary | indexed_collection | tuple", "collection<tuple<string, integer>>"), Map((e) => e, {"a" -> 1, "b" -> 6, "e" -> 8}))';
    const M = D + 'let m = map((e) => e, d)\n';
    expect(run(M + 'm[1]')).toBe(atError);
    expect(run(M + 'm[1..2]')).toBe(atError);
    expect(run(M + 'm[[1, 2]]')).toBe(atError);
    expect(run(D + 'd["a"]')).toBe('1');
  });

  test('a listed Map and a Map over a list keep their positions', () => {
    expect(run(D + 'take(listFrom(map((e) => e, d)), 1)')).toBe('[("a", 1)]');
    expect(run('take(map((x) => x, [1, 2, 3]), 2)')).toBe('[1,2]');
    expect(run('reverse(filter([1, 2, 3], (x) => x > 1))')).toBe('[3,2]');
    expect(run('map((x) => x, [1, 2])[2]')).toBe('2');
  });
});

describe('A POSITIONAL VIEW OF A MAP OVER A HELD SET', () => {
  const ce = new ComputeEngine();
  ce.declare('c', 'collection<integer>');
  ce.assign('c', ce.box(['Set', 3, 1, 5]));
  const M = ['Map', ['Function', ['Multiply', 2, 'x'], 'x'], 'c'];
  const error = (expected: string) =>
    `Error(ErrorCode("incompatible-type", "${expected}", "collection<integer>"), Map((x) => 2x, c))`;

  test.each([
    [['Take', M, 1]],
    [['Drop', M, 1]],
    [['Rest', M]],
    [['Reverse', M]],
  ])('%j', (expr) => {
    expect(
      ce
        .box(expr as any)
        .evaluate()
        .toString()
    ).toBe(error('indexed_collection'));
  });

  test('At and First', () => {
    expect(
      ce
        .box(['At', M, 1] as any)
        .evaluate()
        .toString()
    ).toBe(error('dictionary | indexed_collection | tuple'));
    expect(
      ce
        .box(['First', M] as any)
        .evaluate()
        .toString()
    ).toBe(error('indexed_collection | tuple'));
  });

  test.each([
    [-1],
    [['List', 1, 2]],
    [['List', 'True', 'Missing']],
    [['List', 'True', 'NaN']],
  ])('At with the index %j is an error', (index) => {
    expect(
      ce
        .box(['At', M, index] as any)
        .evaluate()
        .toString()
    ).toBe(error('dictionary | indexed_collection | tuple'));
  });

  test('At with a filter selector reads no position', () => {
    expect(
      ce
        .box(['At', M, ['Function', ['Greater', 'x', 3], 'x']] as any)
        .evaluate()
        .toString()
    ).toBe('Set(6, 10)');
  });

  test.each([['NaN'], ['Missing'], ['PositiveInfinity']])(
    'At with the index %s names no position and gives the absence marker',
    (index) => {
      expect(
        ce
          .box(['At', M, index] as any)
          .evaluate()
          .toString()
      ).toBe('NaN');
    }
  );

  test('the asynchronous route gives the same error', async () => {
    expect(
      (await ce.box(['Take', M, 1] as any).evaluateAsync()).toString()
    ).toBe(error('indexed_collection'));
  });

  test('Join accepts a collection without positions', () => {
    expect(
      ce
        .box(['Join', M, ['Set', 7]] as any)
        .evaluate()
        .toString()
    ).toBe('Set(2, 6, 7, 10)');
  });

  test('the Map itself still counts and lists', () => {
    expect(
      ce
        .box(['Length', M] as any)
        .evaluate()
        .toString()
    ).toBe('3');
  });
});

describe('TWO VIEWS THAT READ EACH OTHER', () => {
  test('the test for positions ends, and the views stay unevaluated', () => {
    const ce = new ComputeEngine();
    ce.declare('a', 'collection<integer>');
    ce.declare('b', 'collection<integer>');
    const p = ['Function', ['Greater', 'x', 0], 'x'];
    ce.assign('a', ce.box(['Filter', 'b', p] as any));
    ce.assign('b', ce.box(['Filter', 'a', p] as any));
    expect(
      ce
        .box(['Take', 'a', 1] as any)
        .evaluate()
        .toString()
    ).toBe('Take(Filter(b, (x) => 0 < x), 1)');
  });
});
