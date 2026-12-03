import {
  rangeCount,
  RANGE_COUNT_JS_SOURCE,
} from '../../../src/compute-engine/numerics/range-count';

// The element count of an arithmetic `Range` is `floor((upper − lower) /
// step) + 1`. The quotient is a float, and an end point that lies on the step
// grid in exact arithmetic can fall one rounding error short of it:
// `0.3 / 0.1` is 2.9999999999999996, and `(2 − 2/500)π ÷ (2π/500)` is
// 498.99999999999994. Those ranges must count their end point (4 and 500
// elements), on every route: the interpreter, and the `javascript` and
// `interval-js` compile targets.

describe('RANGE COUNT: HELPER', () => {
  const cases: [number, number, number][] = [
    [0, 0.3, 0.1],
    [0, ((2 - 2 / 500) * Math.PI) as number, (2 * Math.PI) / 500],
    [0, 2.5, 1],
    [1, 10, 4],
    [5, 1, -1],
    [5, 1, 1],
    [1, 5, 0],
    [1, 5, -Infinity],
    [1, Infinity, 1],
    [-Infinity, 1, 1],
    [NaN, 5, 1],
    [0, 3e12 - 1, 3],
    [1.3, 2.3, 1],
  ];

  test('rangeCount', () => {
    expect(cases.map(([a, b, s]) => rangeCount(a, b, s))).toEqual([
      4, 500, 3, 3, 5, 0, 0, 1, Infinity, Infinity, NaN, 1e12, 2,
    ]);
  });

  test('the emitted JavaScript source agrees with rangeCount', () => {
    const fn = new Function(`return ${RANGE_COUNT_JS_SOURCE};`)() as (
      a: unknown,
      b: unknown,
      s: unknown
    ) => number;
    for (const [a, b, s] of cases) expect(fn(a, b, s)).toBe(rangeCount(a, b, s));
    // A missing run-time variable reads as NaN, as the arithmetic does.
    expect(fn(undefined, 5, 1)).toBeNaN();
    expect(rangeCount(undefined as unknown as number, 5, 1)).toBeNaN();
  });
});

test('the tolerance stays below one step for large quotients', () => {
  expect(rangeCount(0, 1e9 + 0.0002, 0.001)).toBe(1e12 + 1);
  const fn = new Function(`return ${RANGE_COUNT_JS_SOURCE};`)() as (
    a: number,
    b: number,
    s: number
  ) => number;
  expect(fn(0, 1e9 + 0.0002, 0.001)).toBe(1e12 + 1);
  // The cap still absorbs the rounding of a quotient that is an integer in
  // exact arithmetic: 10⁹ / 0.001 evaluates to exactly 10¹² here, and a
  // quotient a few units in the last place below it is counted the same.
  const q = 1e12;
  const belowGrid = q * (1 - 4 * Number.EPSILON);
  expect(Math.floor(belowGrid)).toBeLessThan(q);
  expect(rangeCount(0, belowGrid * 0.001, 0.001)).toBe(q + 1);
});
