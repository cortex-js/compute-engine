import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil';

//
// CE-3467: `dedup` of a lazy collection whose function has an effect computes
// each element once. The handler of `Dedup` walked its source to find a
// failed cell, and the view that it gave walked the source again.
//

const BUMP = `let c = 0
function bump(x: integer) scope -> integer { c = c + x; c }
`;

/** The value of a program, which must be the same on the two routes. */
async function value(source: string): Promise<string> {
  const sync = executeEpsil(new ComputeEngine(), source).value.toString();
  const later = await executeEpsilAsync(new ComputeEngine(), source);
  expect(later.value.toString()).toBe(sync);
  return sync;
}

describe('CE-3467: DEDUP OF A COLLECTION WITH AN EFFECT', () => {
  test('the witness, assigned', async () => {
    expect(
      await value(`let c = 0
function bump(x: integer) scope -> integer { c = c + x; c }
let u = dedup(map(bump, [1, 6, 12]))
(u, c)`)
    ).toBe('([1,7,19], 19)');
  });

  test('the witness, as the last statement', async () => {
    expect(await value(`${BUMP}dedup(map(bump, [1, 6, 12]))`)).toBe('[1,7,19]');
  });

  test.each([
    // The source.
    ['dedup([bump(x) for x in [1, 6, 12]])', '([1,7,19], 19)'],
    ['dedup(filter([1, 6, 12], x => bump(x) > 1))', '([6,12], 19)'],
    ['dedup(take(map(bump, 1..oo), 3))', '([1,3,6], 6)'],
    ['dedup(flatMap([1, 6], x => [bump(x), 0]))', '([1,0,7,0], 7)'],
    [
      'dedup(filter(flatMap([1, 6], x => [bump(x), 0]), x => True))',
      '([1,0,7,0], 7)',
    ],
    ['dedup(map(bump, set(1, 6, 12)))', '(Set(1, 7, 19), 19)'],
    ['dedup(map(x => [bump(x)], [1, 6, 12]))', '([[1],[7],[19]], 19)'],
    // The reader.
    ['dedup(dedup(map(bump, [1, 6, 12])))', '([1,7,19], 19)'],
    ['length(dedup(map(bump, [1, 6, 12])))', '(3, 19)'],
    ['sum(dedup(map(bump, [1, 6, 12])))', '(27, 19)'],
    ['dedup(map(bump, [1, 6, 12]))[2]', '(7, 19)'],
    ['reverse(dedup(map(bump, [1, 6, 12])))', '([19,7,1], 19)'],
    ['map(x => x + 1, dedup(map(bump, [1, 6, 12])))', '([2,8,20], 19)'],
    ['[dedup(map(bump, [1, 6, 12]))]', '([[1,7,19]], 19)'],
  ])('%s', async (expr, expected) => {
    expect(await value(`${BUMP}let u = ${expr}\n(u, c)`)).toBe(expected);
  });

  test('equal neighbors are removed', async () => {
    expect(
      await value(`let c = 0
function half(x: integer) scope -> integer { c = c + 1; floor(c / 2) }
let u = dedup(map(half, 1..6))
(u, c)`)
    ).toBe('([0,1,2,3], 6)');
  });

  // The limit is 5 elements. The operand of the second `flatMap` has 3
  // elements, and its result has 6: the `dedup` of that list has no effect, so
  // it stays lazy.
  test.each([
    ['dedup(map(bump, 1..8))', '([1,3,6,10,15,21,28,36], 36)'],
    ['length(dedup(map(bump, 1..8)))', '(8, 36)'],
    ['dedup(flatMap(1..8, x => [bump(x)]))', '([1,3,6,10,15,21,28,36], 36)'],
    ['length(dedup(flatMap(1..8, x => [bump(x)])))', '(8, 36)'],
    ['first(dedup(flatMap(1..8, x => [bump(x)])))', '(1, 1)'],
    ['dedup(flatMap(1..3, x => [bump(x), 0]))', '(Dedup([1,0,3,0,6,0]), 6)'],
    ['length(dedup(flatMap(1..3, x => [bump(x), 0])))', '(6, 6)'],
  ])('more elements than maxCollectionSize: %s', async (expr, expected) => {
    const source = `${BUMP}let u = ${expr}\n(u, c)`;
    const engine = () => {
      const ce = new ComputeEngine();
      ce.maxCollectionSize = 5;
      return ce;
    };
    expect(executeEpsil(engine(), source).value.toString()).toBe(expected);
    const later = await executeEpsilAsync(engine(), source);
    expect(later.value.toString()).toBe(expected);
  });

  // The length of `permutations(1..12)` is known, but not as a bound that
  // `Dedup` can read, so the source is not listed.
  test('a source with no known bound is read one element at a time', async () => {
    expect(
      await value(`${BUMP}let u = first(dedup(map(p => bump(1), permutations(1..12))))
(u, c)`)
    ).toBe('(1, 1)');
  });

  test('a symbol that the host assigned', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, BUMP);
    ce.assign('m', ce.expr(['Map', 'bump', ['List', 1, 6, 12]]));
    const { value } = executeEpsil(ce, 'let u = dedup(m)\n(u, c)');
    expect(value.toString()).toBe('([1,7,19], 19)');
  });
});

describe('CE-3467: THE FAILED CELL OF A SOURCE WITH AN EFFECT', () => {
  const MAP = ['Map', 'H', ['List', 1, 2, 3]];
  const FLAT_MAP = [
    'FlatMap',
    ['List', 1, 2, 3],
    ['Function', ['List', ['H', 'x']], 'x'],
  ];

  test.each([MAP, FLAT_MAP])('%j', async (...source) => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('H', {
      signature: '(integer) -> integer',
      pure: false,
      evaluate: ([x]) => {
        calls += 1;
        return x.is(2) ? ce.error('bad') : ce.One;
      },
    });
    const dedup = () => ce.expr(['Dedup', source] as any);
    expect(dedup().evaluate().toString()).toBe('Error("bad")');
    expect(calls).toBe(3);
    expect((await dedup().evaluateAsync()).toString()).toBe('Error("bad")');
    expect(calls).toBe(6);
  });
});
