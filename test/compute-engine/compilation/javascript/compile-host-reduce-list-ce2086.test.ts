/**
 * CE-2086: a list that `Reduce` builds, given to a function of the host.
 *
 * The interpreter's value of a fold is the value of its last step, and it
 * lists a `ListJoin` that adds at most `ce.maxCollectionSize` elements to
 * its longest `List` operand (`snapshotListJoin()` of `collections.ts`): a
 * step `[...acc, x, y]` gives a `List`. The compiled code takes such a fold as a `List` at a call of the
 * host (`foldListed()` of `compilation/ir/lower-lists.ts`).
 *
 * CE-2170: a list that `ListFrom` builds. The interpreter's value of
 * `ListFrom(L)` is the `List` of the elements of `L`, of any length, and the
 * compiled code takes it as one when the elements are scalars
 * (`listFromListed()` of `compilation/ir/lower.ts`).
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';
import { executeEpsil } from '../../../../src/epsil';

const PRELUDE = `
function pts(points: list<tuple<real, real>>) { reduce(points, (acc: list, p: any) => [...acc, N(p[1], 15), N(p[2], 15)], []) }
function shape(kind: string, geom: list) { (kind, geom) }
type G = record{kind: string, geom: list<real>}
function G(kind: string, geom: list<real>) -> G { {kind: kind, geom: geom} }
function step(acc: list, p: real) { [...acc, p] }
function flat(points: list<tuple<real, real>>) { listFrom(flatten(map(p => [N(p[1], 15), N(p[2], 15)], points))) }
`;

/** The JSON `x` with each number as a JavaScript number: the interpreter
 *  writes a machine number of an `N()` as `{num: "1.0"}`, in a list and in
 *  the value of a dictionary (CE-2298), where the code passes the number
 *  `1`. */
function numbers(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(numbers);
  if (x !== null && typeof x === 'object' && 'num' in x)
    return Number((x as { num: string }).num);
  if (x !== null && typeof x === 'object' && 'dict' in x)
    return {
      dict: Object.fromEntries(
        Object.entries((x as { dict: Record<string, unknown> }).dict).map(
          ([k, v]) => [k, numbers(v)]
        )
      ),
    };
  return x;
}

/** The calls of the host `host` that the function literal `source` makes at
 *  `t`: interpreted, and compiled on JavaScript (the message of the decline
 *  when it does not compile). */
function calls(source: string, t = 0.5, maxCollectionSize?: number) {
  const ce = new ComputeEngine();
  if (maxCollectionSize !== undefined) ce.maxCollectionSize = maxCollectionSize;
  const seen: unknown[] = [];
  ce.declare('host', {
    signature: '(any) -> nothing',
    evaluate: ([x]) => {
      seen.push(numbers(x.json));
      return ce.symbol('Nothing');
    },
  });
  const loaded = executeEpsil(ce, PRELUDE);
  expect(loaded.diagnostics.map((d) => d.message)).toEqual([]);
  const fn = executeEpsil(ce, source).value!;
  ce.function('Apply', [fn, ce.number(t)]).evaluate();
  const interpreted = seen.splice(0);
  let compiled: unknown[] | { declined: string };
  try {
    const result = compile(fn, { to: 'javascript', fallback: false } as any);
    (result.run as (t: number) => unknown)(t);
    compiled = seen.splice(0);
  } catch (e) {
    compiled = { declined: (e as Error).message };
  }
  return { interpreted, compiled };
}

describe('a list that Reduce builds, given to a function of the host', () => {
  test.each([
    [
      'from an empty list',
      '(t: real) => host(reduce([(0, 0), (1, t)], (acc: list, p: any) => [...acc, p[1], p[2]], []))',
      ['List', 0, 0, 1, 0.5],
    ],
    [
      'the polyline of a function, in a tuple',
      '(t: real) => host(shape("polyline", pts([(0, 0), (1, t), (2, 0)])))',
      ['Tuple', "'polyline'", ['List', 0, 0, 1, 0.5, 2, 0]],
    ],
    [
      'the polyline of a function, in a record',
      '(t: real) => host({kind: "p", geom: pts([(0, 0), (1, t)])})',
      { dict: { kind: 'p', geom: [0, 0, 1, 0.5] } },
    ],
    [
      'the polyline of a function, given to a constructor function',
      '(t: real) => host(G("p", pts([(0, 0), (1, t)])))',
      ['G', { dict: { kind: 'p', geom: [0, 0, 1, 0.5] } }],
    ],
    [
      'by a step that is a list literal',
      '(t: real) => host(reduce([1, t], (acc: list, p: any) => [p, 2 * p], [0, 0]))',
      ['List', 0.5, 1],
    ],
    [
      'from a list literal',
      '(t: real) => host(reduce([(0, 0), (1, t)], (acc: list, p: any) => [...acc, p[2]], [9]))',
      ['List', 9, 0, 0.5],
    ],
    [
      'by a step that does not read the accumulator',
      '(t: real) => host(reduce([(0, 0), (1, t)], (acc: list, p: any) => [p[1], p[2]], []))',
      ['List', 1, 0.5],
    ],
    [
      'of an empty list',
      '(t: real) => host(reduce([], (acc: list, p: any) => [...acc, p], []))',
      ['List'],
    ],
    [
      'a tuple accumulator',
      '(t: real) => host(reduce([1, 2, t], (acc, p) => (acc[1] + p, acc[2] * p), (0, 1)))',
      ['Tuple', 3.5, 1],
    ],
  ])('%s compiles with the value of the interpreter', (_, source, value) => {
    const { interpreted, compiled } = calls(source);
    expect(interpreted).toEqual([value]);
    expect(compiled).toEqual([value]);
  });

  test.each([
    [
      'a step that joins the accumulator twice',
      '(t: real) => host(reduce([(0, 0), (1, t)], (acc: list, p: any) => [...acc, ...acc, p[1]], [9]))',
    ],
    [
      // The compiler does not read the body of a named reducer.
      'a named user function as the reducer',
      '(t: real) => host(reduce([1, 2, t], step, []))',
    ],
    [
      'from a Range, which the interpreter keeps for an empty list',
      '(t: real) => host(reduce([(0, 0), (1, t)], (acc: list, p: any) => [...acc, p[1]], 1..2))',
    ],
  ])('%s declines', (_, source) => {
    const { compiled } = calls(source);
    expect(compiled).toEqual({
      declined: expect.stringContaining('a call of the function `host`'),
    });
  });

  test('a list longer than maxCollectionSize is a List when a step adds at most that many elements', () => {
    // Four elements past a cap of three: the cap does not count the
    // elements of the accumulator, so the interpreter lists each step
    // (CE-3633).
    const { interpreted, compiled } = calls(
      '(t: real) => host(reduce([(0, 0), (1, t)], (acc: list, p: any) => [...acc, p[1], p[2]], []))',
      0.5,
      3
    );
    expect(interpreted).toEqual([['List', 0, 0, 1, 0.5]]);
    expect(compiled).toEqual([['List', 0, 0, 1, 0.5]]);
  });

  test('a step that adds more than maxCollectionSize elements declines', () => {
    // The second step adds two elements to a list of two, past a cap of one
    // plus the two elements of the accumulator: the interpreter keeps the
    // last join as a `ListJoin`.
    const { interpreted, compiled } = calls(
      '(t: real) => host(reduce([(0, 0), (1, t)], (acc: list, p: any) => [...acc, p[1], p[2]], []))',
      0.5,
      1
    );
    expect((interpreted[0] as unknown[])[0]).toBe('ListJoin');
    expect(compiled).toEqual({
      declined: expect.stringContaining('a call of the function `host`'),
    });
  });

  test('a list of a run-time length longer than maxCollectionSize is a List in the interpreter too', () => {
    // In the function `pts` the length of the list of points is known at
    // run time only. Each step adds two elements, within the cap, so the
    // interpreter lists each step whatever the length (CE-3633).
    const { interpreted, compiled } = calls(
      '(t: real) => host(pts([(0, 0), (1, t)]))',
      0.5,
      3
    );
    expect(interpreted).toEqual([['List', 0, 0, 1, 0.5]]);
    expect(compiled).toEqual([['List', 0, 0, 1, 0.5]]);
  });
});

describe('a list that ListFrom builds, given to a function of the host (CE-2170)', () => {
  test.each([
    [
      'the polyline of a function that flattens a map, in a tuple',
      '(t: real) => host(shape("polyline", flat([(0, 0), (1, t), (2, 0)])))',
      ['Tuple', "'polyline'", ['List', 0, 0, 1, 0.5, 2, 0]],
    ],
    [
      'the polyline of a function that flattens a map, in a record',
      '(t: real) => host({kind: "p", geom: flat([(0, 0), (1, t)])})',
      { dict: { kind: 'p', geom: [0, 0, 1, 0.5] } },
    ],
    [
      'the points of a list of a run-time length',
      '(t: real) => host(shape("polyline", flat(map(k => (k, k * t), Range(1, floor(4 * t))))))',
      ['Tuple', "'polyline'", ['List', 1, 0.5, 2, 1]],
    ],
    [
      'of a Range',
      '(t: real) => host(("r", listFrom(Range(1, 3))))',
      ['Tuple', "'r'", ['List', 1, 2, 3]],
    ],
    [
      'of a Filter that keeps no element',
      '(t: real) => host(("f", listFrom(filter([1, 2, 3], x => x < t))))',
      ['Tuple', "'f'", ['List']],
    ],
    [
      'of a list of strings',
      '(t: real) => host(("s", listFrom(reverse(["a", "b"]))))',
      ['Tuple', "'s'", ['List', "'b'", "'a'"]],
    ],
    [
      'of a list of booleans',
      '(t: real) => host(("b", listFrom(map(x => x > t, [0, 1]))))',
      ['Tuple', "'b'", ['List', 'False', 'True']],
    ],
    [
      'held in a local that another operator reads',
      '(t: real) => do { let r = listFrom(map(x => x + t, [1, 2, 3])); host(("l", r, sum(r))) }',
      ['Tuple', "'l'", ['List', 1.5, 2.5, 3.5], 7.5],
    ],
  ])('%s compiles with the value of the interpreter', (_, source, value) => {
    const { interpreted, compiled } = calls(source);
    expect(interpreted).toEqual([value]);
    expect(compiled).toEqual([value]);
  });

  test('a callback with an effect runs where ListFrom stands, before the call', () => {
    const { interpreted, compiled } = calls(
      '(t: real) => host(("e", listFrom(map(x => do { host(x); x + t }, [1, 2]))))'
    );
    const value = [1, 2, ['Tuple', "'e'", ['List', 1.5, 2.5]]];
    expect(interpreted).toEqual(value);
    expect(compiled).toEqual(value);
  });

  test('a list longer than maxCollectionSize is a List in the interpreter too', () => {
    // `ListFrom` lists a finite collection of any length.
    const { interpreted, compiled } = calls(
      '(t: real) => host(shape("polyline", flat([(0, 0), (1, t)])))',
      0.5,
      3
    );
    const value = ['Tuple', "'polyline'", ['List', 0, 0, 1, 0.5]];
    expect(interpreted).toEqual([value]);
    expect(compiled).toEqual([value]);
  });

  test.each([
    [
      // The interpreter passes the `Flatten`, a lazy collection.
      'the operand of ListFrom, read without it',
      '(t: real) => do { host(("a", listFrom(flatten(map(p => [p, t], [1, 2]))))); host(("b", flatten(map(p => [p, t], [1, 2])))) }',
    ],
    [
      'a local that holds the operand of ListFrom',
      '(t: real) => do { let r = map(x => x + t, [1, 2, 3]); host(("a", listFrom(r))); host(("b", r)) }',
    ],
    [
      // The interpreter keeps each element as it is, here a `Tuple`; an
      // element can be a lazy collection, which the code does not know.
      'a list of tuples',
      '(t: real) => host(("s", listFrom(map(x => (x, t), [0, 1, 2]))))',
    ],
  ])('%s declines', (_, source) => {
    const { compiled } = calls(source);
    expect(compiled).toEqual({
      declined: expect.stringContaining('a call of the function `host`'),
    });
  });
});
