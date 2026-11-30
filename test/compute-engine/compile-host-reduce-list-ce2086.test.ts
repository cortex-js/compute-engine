/**
 * CE-2086: a list that `Reduce` builds, given to a function of the host.
 *
 * The interpreter's value of a fold is the value of its last step, and it
 * lists a `ListJoin` of at most `ce.maxCollectionSize` elements
 * (`snapshotListJoin()` of `collections.ts`): a step `[...acc, x, y]` gives a
 * `List`. The compiled code takes such a fold as a `List` at a call of the
 * host (`foldListed()` of `compilation/ir/lower-lists.ts`).
 */
import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compile';
import { executeEpsil } from '../../src/epsil';

const PRELUDE = `
function pts(points: list<tuple<real, real>>) { reduce(points, (acc: list, p: any) => [...acc, N(p[1], 15), N(p[2], 15)], []) }
function shape(kind: string, geom: list) { (kind, geom) }
type G = record{kind: string, geom: list<real>}
function G(kind: string, geom: list<real>) -> G { {kind -> kind, geom -> geom} }
function step(acc: list, p: real) { [...acc, p] }
`;

/** The JSON `x` with each number as a JavaScript number: the interpreter
 *  writes a machine number of an `N()` as `{num: "1.0"}`, where the code
 *  passes the number `1`. */
function numbers(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(numbers);
  if (x !== null && typeof x === 'object' && 'num' in x)
    return Number((x as { num: string }).num);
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
      '(t: real) => host({kind -> "p", geom -> pts([(0, 0), (1, t)])})',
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
      declined: expect.stringContaining('a call of the function host'),
    });
  });

  test('a list longer than maxCollectionSize, of a length known when the code is compiled, declines', () => {
    // Four elements: the interpreter keeps the last join as a `ListJoin`.
    const { interpreted, compiled } = calls(
      '(t: real) => host(reduce([(0, 0), (1, t)], (acc: list, p: any) => [...acc, p[1], p[2]], []))',
      0.5,
      3
    );
    expect((interpreted[0] as unknown[])[0]).toBe('ListJoin');
    expect(compiled).toEqual({
      declined: expect.stringContaining('a call of the function host'),
    });
  });

  test('a list of a run-time length longer than maxCollectionSize is passed as a List (known limitation)', () => {
    // In the function `pts` the length of the list of points is known at
    // run time only. The interpreter keeps the last join as a `ListJoin`,
    // the code passes the `List` of the same elements
    // (`docs/COMPILATION-MODEL.md`, "Known limitations").
    const { interpreted, compiled } = calls(
      '(t: real) => host(pts([(0, 0), (1, t)]))',
      0.5,
      3
    );
    expect((interpreted[0] as unknown[])[0]).toBe('ListJoin');
    expect(compiled).toEqual([['List', 0, 0, 1, 0.5]]);
  });
});
