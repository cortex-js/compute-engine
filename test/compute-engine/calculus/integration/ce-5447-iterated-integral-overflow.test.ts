import { ComputeEngine } from '../../../../src/compute-engine';

/**
 * An inner integral whose integrand is too large for a float on an interval of
 * a finite range has no numeric value, and is not sampled. The exact route then
 * gives an infinite integral its value; a finite one that is too large is `NaN`.
 */

const N = (body: unknown, ...limits: unknown[][]) =>
  new ComputeEngine()
    .expr([
      'Integrate',
      ['Function', body, ...limits.map((l) => l[0])],
      ...limits.map((l) => ['Limits', ...l]),
    ] as any)
    .N();

const estimate = (body: unknown, ...limits: unknown[][]) => {
  const r = N(body, ...limits);
  return r.operator === 'Measurement' ? (r as any).op1.re : r.re;
};

const DIFFERENCE = ['Exp', ['Subtract', 'x', 'y']];
const pole = (at: unknown) => [
  'Power',
  ['Abs', ['Subtract', 'y', at]],
  ['Rational', -1, 2],
];

describe('CE-5447: AN ITERATED INTEGRAL THAT OVERFLOWS', () => {
  // Each of these took more than 30 seconds.
  test.each<[string, unknown, unknown, string]>([
    ['an infinite integral', DIFFERENCE, 'PositiveInfinity', '+oo'],
    ['negated', ['Negate', DIFFERENCE], 'PositiveInfinity', '-oo'],
    ['a finite integral that is too large', DIFFERENCE, 800, 'NaN'],
  ])('over a triangle: %s', (_name, body, upper, expected) => {
    expect(N(body, ['x', 0, upper], ['y', 0, 'x']).toString()).toBe(expected);
  });

  test('no infinity for an integrand that reaches both', () => {
    for (const b of [710.6, 800]) {
      const body = ['Multiply', 'x', ['Sinh', 'y']];
      expect(N(body, ['x', 0, 1], ['y', -b, b]).toString()).toBe('NaN');
      expect(N(body, ['y', -b, b], ['x', 0, 1]).toString()).toBe('NaN');
    }
  });

  test('a large value that is a float', () => {
    const value = estimate(DIFFERENCE, ['x', 0, 700], ['y', 0, 'x']);
    expect(value / 1e304).toBeCloseTo(1.01423205474, 8);
  });

  test('an integrand that is infinite at one point has its value', () => {
    const x = ['x', 0, 1];
    const y = ['y', 0, 1];
    const half = ['Rational', 1, 2];
    expect(estimate(pole(half), x, y)).toBeCloseTo(2 * Math.SQRT2, 8);
    expect(estimate(pole(half), y, x)).toBeCloseTo(2 * Math.SQRT2, 8);
    expect(estimate(pole(0), x, y)).toBeCloseTo(2, 8);
    expect(estimate(pole('x'), x, y)).toBeCloseTo(8 / 3, 1);
  });
});
