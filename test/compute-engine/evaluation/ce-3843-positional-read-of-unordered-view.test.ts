/**
 * CE-3843: an operator that reads a source slot declared
 * `indexed_collection` refuses a source without positions in three more
 * places than CE-3631 covered:
 *
 * - another view between the read and the `Map` (`Join`, `Dedup`);
 * - an operator with an `evaluate` handler (`StartsWith`, `RangeOf`,
 *   `IndexOf`), which read the view in the order of its walk;
 * - a source that becomes a `Map` only when it is evaluated (the call of a
 *   user function), when the view is an operand of another call.
 */
import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil/execute-epsil.js';

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

const D = 'let d = {a: 1, b: 6, e: 8}\n';
const M = 'Map((e) => At(e, 2), d)';
const G = 'function g(x) { map((e) => e[2], x) }\n';
const GM = 'Map((e) => At(e, 2), {"a" -> 1, "b" -> 6, "e" -> 8})';

const error = (expected: string, type: string, operand: string) =>
  `Error(ErrorCode("incompatible-type", "${expected}", "${type}"), ${operand})`;

describe('THE WITNESSES OF CE-3843', () => {
  test('1. a Join of Maps over a dictionary has no positions', () => {
    const join = `Join(${M}, ${M})`;
    expect(
      run(D + 'take(join(map((e) => e[2], d), map((e) => e[2], d)), 2)')
    ).toBe(error('indexed_collection', 'collection<number>', join));
    expect(run(D + 'join(map((e) => e[2], d), map((e) => e[2], d))[1]')).toBe(
      error(
        'dictionary | indexed_collection | tuple',
        'collection<number>',
        join
      )
    );
  });

  test.each([
    ['rangeOf(map((e) => e[2], d), [6])'],
    ['startsWith(map((e) => e[2], d), [1])'],
    ['indexOf(map((e) => e[2], d), 6)'],
    ['endsWith(map((e) => e[2], d), [8])'],
    ['containsSequence(map((e) => e[2], d), [1, 6])'],
    ['indexWhere(map((e) => e[2], d), (x) => x > 1)'],
    ['randomSample(map((e) => e[2], d), 1)'],
  ])('2. %s', (call) => {
    expect(run(D + call)).toBe(
      error('indexed_collection', 'collection<number>', M)
    );
  });

  test('3. a view over the call of a user function, as an operand', () => {
    const refused = error('indexed_collection', 'collection<integer>', GM);
    expect(run(D + G + 'rest(g(d))')).toBe(refused);
    expect(run(D + G + '(rest(g(d)), 1)')).toBe(`(${refused}, 1)`);
    expect(run(D + G + 'length(rest(g(d)))')).toBe(refused);
  });
});

describe('A SET HELD BY A SYMBOL OF A WIDER TYPE', () => {
  const C = 'let c: collection<integer> = set(3, 1, 5)\n';
  test('an operator with an evaluate handler refuses it', () => {
    expect(run(C + 'startsWith(c, [3])')).toBe(
      error('indexed_collection', 'set<integer>', 'Set(1, 3, 5)')
    );
    expect(run(C + 'indexOf(c, 3)')).toBe(
      error('indexed_collection', 'set<integer>', 'Set(1, 3, 5)')
    );
  });

  test('and a Map over it', () => {
    expect(run(C + 'startsWith(map((x) => x, c), [3])')).toBe(
      error('indexed_collection', 'collection<integer>', 'Map((x) => x, c)')
    );
  });

  test('and a Map over a name that holds the name of a set or a dictionary (CE-3893)', () => {
    for (const [value, element] of [
      [['Set', 3, 1, 5], 'integer'],
      [{ dict: { a: 1, b: 6 } }, 'tuple<string, integer>'],
    ] as any[]) {
      const ce = new ComputeEngine();
      ce.declare('u', 'collection');
      ce.assign('u', ce.box(value));
      ce.declare('t', 'collection');
      ce.assign('t', ce.box('u'));
      const m = ['Map', ['Function', 'x', 'x'], 't'] as any;
      expect(ce.box(['Take', m, 2]).evaluate().toString()).toBe(
        error(
          'indexed_collection',
          `collection<${element}>`,
          'Map((x) => x, t)'
        )
      );
      expect(ce.box(['At', m, 2]).evaluate().toString()).toBe(
        error(
          'dictionary | indexed_collection | tuple',
          `collection<${element}>`,
          'Map((x) => x, t)'
        )
      );
    }
  });
});

describe('A DEDUP OF A MAP OVER A DICTIONARY', () => {
  test('has no positions', () => {
    expect(run(D + 'let m = map((e) => e[2], d)\ntake(dedup(m), 1)')).toBe(
      error('indexed_collection', 'collection<number>', 'Dedup(m)')
    );
  });
});

describe('THE SAME OPERATORS OVER A SOURCE WITH POSITIONS', () => {
  test.each([
    ['startsWith(map((e) => e[2], [[1, 1], [2, 6]]), [1])', '"True"'],
    ['rangeOf(map((x) => x, [1, 6, 8]), [6])', '[2]'],
    ['indexOf(map((x) => x, [1, 6, 8]), 6)', '2'],
    ['take(join([1, 2], [3]), 2)', '[1,2]'],
    ['take(join(map((x) => x, [1, 2]), [3]), 2)', '[1,2]'],
    ['take(dedup([1, 1, 2]), 1)', '[1]'],
    ['function h(x) { map((e) => e, x) }\nlength(rest(h([1, 2, 3])))', '2'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('Join still accepts a Map over a dictionary', () => {
    expect(run(D + 'join(map((e) => e[2], d), [2])')).toBe('Set(1, 2, 6, 8)');
    // The join keeps a repeated element, so it stays a Join (CE-3893).
    expect(run(D + 'listFrom(join(map((e) => e[2], d), [1]))')).toBe(
      '[1,6,8,1]'
    );
  });

  test('a key read of a dictionary is not refused', () => {
    expect(run(D + 'd["a"]')).toBe('1');
  });
});

describe('THE ASYNCHRONOUS ROUTE', () => {
  test('gives the same error', async () => {
    const ce = new ComputeEngine();
    ce.assign(
      'd',
      ce.box(['Dictionary', ['Tuple', "'a'", 1], ['Tuple', "'b'", 6]] as any)
    );
    const m = ['Map', ['Function', ['At', 'e', 2], 'e'], 'd'];
    const sync = ce.box(['StartsWith', m, ['List', 1]] as any).evaluate();
    const async = await ce
      .box(['StartsWith', m, ['List', 1]] as any)
      .evaluateAsync();
    expect(sync.operator).toBe('Error');
    expect(async.toString()).toBe(sync.toString());
  });
});
