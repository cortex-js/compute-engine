import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

// An exact target (an integer or a rational) is compared with the elements of
// the range in exact arithmetic. The tolerance of the engine, a fraction of a
// step, applies only to a float target, or to an exact target when the range
// has a float operand and a lower bound or a step with a fractional part
// (CE-4315).
describe('an exact target in a range (CE-4315)', () => {
  // `1.0e20` is a float, `1e20` is an exact integer
  test.each([
    // The witnesses of the issue
    ['Element(1 + 1/10^20, Range(1, 5))', 'False'],
    [
      `[Element(1, Range(0, 1.0e20, 10^12)),
 Element(2^60 + 1, Range(2.0^60, 2.0^60))]`,
      ['List', 'False', 'False'],
    ],
    ['SubsetEqual(Range(2^60 + 1, 2^60 + 1), Range(2.0^60, 2.0^60))', 'False'],
    // A range of exact rationals
    ['Element(1/3, Range(0, 1, 1/3))', 'True'],
    ['Element(1, Range(0, 1, 1/3))', 'True'],
    ['Element(1/3 + 1/10^20, Range(0, 1, 1/3))', 'False'],
    ['Element(4/3, Range(0, 1, 1/3))', 'False'],
    ['Element(1/3, Range(1, 0, -1/3))', 'True'],
    ['Element(10^20, Range(1/3, 10^20 + 1/3))', 'False'],
    ['Element(5, Range(1, 5 - 1/10^20))', 'False'],
    // An infinite upper bound
    ['Element(7/2, Range(1/2, oo))', 'True'],
    ['Element(7/2 + 1/10^20, Range(1/2, oo))', 'False'],
    ['Element(1, Range(1 + 1/10^20, oo))', 'False'],
    ['Element(-7/2, Range(1/2, -oo))', 'True'],
    ['Element(1/2, Range(1/2, oo, -1))', 'False'],
    ['Element(10^400, Range(0, oo, 10^400))', 'True'],
    ['Element(1, Range(0, oo, 10^400))', 'False'],
    // An integer or a rational that is not in the range of the floats
    ['Element(10^400, Range(1, 10^401))', 'True'],
    ['Element(10^400 + 1/2, Range(1/2, oo))', 'True'],
    ['Element(10^401, Range(1.0, 10^400))', 'False'],
    // A float upper bound only says where the elements stop
    ['Element(10^12, Range(0, 1.0e20, 10^12))', 'True'],
    ['Element(1/2, Range(0, 1.0e20, 10^12))', 'False'],
    ['Element(10^25, Range(0, 1.0e30))', 'True'],
    ['Element(10^23, Range(0, 1.0e23))', 'True'],
    ['Element(10^20 + 1, Range(0, 1.0e20))', 'False'],
    ['Element(5, Range(1, 4.9999999999999, 1))', 'True'],
    ['Element(4, Range(1, pi))', 'False'],
    // Past the safe integers, the elements of such a range are floats
    ['Element(2^60, Range(0, 1.0e20))', 'True'],
    ['Element(2^60 + 1, Range(0, 1.0e20))', 'False'],
    ['Element(-2^53, Range(1 - 2^53, -1.0e20, -2))', 'True'],
    ['Element(2^60 + 1, Range(2^60 + 1, 2.0^60))', 'False'],
    ['Element(2^60 + 1, Range(2^60 + 1, 2^61, 1.0))', 'False'],
    ['Element(2^60 + 1, Range(0, 1.0e20, 1/2))', 'False'],
    ['Element(2^60 + 1, Range(1/2, 1.0e20))', 'False'],
    ['Element(1, Range(1 + 1/10^20, 5.0))', 'True'],
    ['Element(10^500, Range(1, 1.0e400))', 'False'],
    ['Element(2^60, Range(2^60 + 1, 2.0^61, oo))', 'True'],
    ['Element(2^60 + 1, Range(2^60 + 1, 2.0^61, oo))', 'False'],
    ['Element(10^20 + 16384, Range(0.5, 1.0e40, 1.0e20))', 'False'],
    ['Element(10^20, Range(0.5, 1.0e40, 1.0e20))', 'True'],
    // A lower bound or a step that is a float past the safe integers: the
    // elements are floats
    ['Element(2^60, Range(2.0^60, 2.0^60))', 'True'],
    ['Element(10^20 + 1, Range(1.0e20, oo))', 'False'],
    ['Element(1, Range(0, oo, 1.0e20))', 'False'],
    ['Element(3*10^20, Range(0, 1.0e40, 1.0e20))', 'True'],
    ['Element(10^20 + 16384, Range(0, 1.0e40, 1.0e20))', 'False'],
    // The float `1.0e23` is equal to `10^23`, also as an element of a list
    ['Element(10^23, Range(0, 1.0e40, 1.0e23))', 'True'],
    // An infinite step: the lower bound is the only element
    ['Element(1, Range(1, 5, oo))', 'True'],
    ['Element(1 + 1/10^20, Range(1, 5, oo))', 'False'],
    ['Element(2^60 + 1, Range(2^60 + 1, 2^61, oo))', 'True'],
    ['Element(2^60, Range(2^60 + 1, 2^61, oo))', 'False'],
    // An infinite lower bound: only the other bound excludes an integer
    ['Element(2^60 + 1, Range(-oo, 2^60 + 1))', 'True'],
    ['Element(10^20 + 1, Range(-oo, 10^20 + 5))', 'True'],
    ['Element(5, Range(-oo, 3))', 'False'],
    // The tolerance stays for a float target and for a fractional float step
    ['Element(3/10, Range(0, 0.3, 0.1))', 'True'],
    ['Element(3, Range(0, 3, 0.1))', 'True'],
    ['Element(0.3, Range(0, 1, 1/10))', 'True'],
    // An exact target past the bound of a range with such a step
    ['Element(2^60 + 1, Range(2.0^60, 2.0^60, 0.5))', 'False'],
    ['Element(2^60 - 1, Range(2.0^60, 2.0^61, 0.5))', 'False'],
  ])('%s', (source, expected) => {
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toEqual(expected);
  });

  test('a bound with no value leaves the membership undecided', () => {
    const engine = new ComputeEngine();
    const half = engine.number([1, 2]);
    expect(engine.box(['Range', 1, 'n']).contains(half)).toBe(undefined);
    expect(engine.box(['Range', 'NegativeInfinity', 3]).contains(half)).toBe(
      undefined
    );
  });

  test('an element that the machine sums cannot place is undecided', () => {
    const engine = new ComputeEngine();
    // The index of 1 is 2^60 + 1, which is not a machine number.
    const range = executeEpsil(engine, 'Range(-2^60, 2.0^60, 1)').value;
    expect(range.contains(engine.number(1))).toBe(undefined);
    expect(range.contains(engine.number(0))).toBe(true);
  });
});

// The machine grid index `(t − lower) / step` keeps no fractional digit past
// the safe integers, so an exact integer target on an integer grid is decided
// in `bigint` arithmetic.
describe('Range.contains with an exact integer target', () => {
  const ce = new ComputeEngine();
  ce.tolerance = 0;
  const contains = (range: unknown[], n: bigint | number) =>
    (ce.box(range) as any).contains(ce.number(n));

  test('past the safe integers', () => {
    expect(contains(['Range', 0, 'PositiveInfinity', 1], 2n ** 54n + 4n)).toBe(
      true
    );
    expect(contains(['Range', 0, 'PositiveInfinity', 2], 2n ** 54n + 3n)).toBe(
      false
    );
    expect(contains(['Range', 1, 'PositiveInfinity', 2], 2n ** 53n + 1n)).toBe(
      true
    );
    expect(
      ce
        .box([
          'Element',
          ce.number(2n ** 54n + 4n),
          ['Range', 0, 'PositiveInfinity', 1],
        ])
        .evaluate().json
    ).toBe('True');
  });

  test('the target and the bounds are read exactly, not through a rounding', () => {
    // `10⁴⁰ + 1` read through the working precision is `10⁴⁰`; the double
    // of `2⁵⁴ + 1` is `2⁵⁴`.
    expect(contains(['Range', 1, 'PositiveInfinity', 2], 10n ** 40n + 1n)).toBe(
      true
    );
    expect(contains(['Range', 1, 'PositiveInfinity', 2], 10n ** 40n)).toBe(
      false
    );
    const lower = ce.number(2n ** 54n + 1n);
    const upper = ce.number(2n ** 54n + 11n);
    expect(contains(['Range', lower, upper, 2], 2n ** 54n + 1n)).toBe(true);
    expect(contains(['Range', lower, upper, 2], 2n ** 54n + 2n)).toBe(false);
    expect(contains(['Range', lower, upper, 2], 2n ** 54n + 11n)).toBe(true);
    expect(contains(['Range', 0, lower], 2n ** 54n + 1n)).toBe(true);
  });

  test('a finite upper bound is a bound, not a grid point', () => {
    expect(contains(['Range', 1, 5, 3], 4)).toBe(true);
    expect(contains(['Range', 1, 5, 3], 5)).toBe(false);
    expect(contains(['Range', 0, 10, 3], 12)).toBe(false);
  });

  test('a step that runs away from the infinite end: an empty range', () => {
    expect(contains(['Range', 1, 'PositiveInfinity', -1], 0)).toBe(false);
    expect(contains(['Range', 1, 'NegativeInfinity', 1], 5)).toBe(false);
    expect(contains(['Range', 1, 'NegativeInfinity', 1], 1)).toBe(false);
  });

  test('a descending range', () => {
    expect(contains(['Range', 5, 1, -2], 3)).toBe(true);
    expect(contains(['Range', 5, 1, -2], 7)).toBe(false);
    expect(contains(['Range', 5, 1, -2], 4)).toBe(false);
  });
});
