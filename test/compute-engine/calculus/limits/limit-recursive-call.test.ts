/**
 * CE-5488: the limit of a call that is not replaced by the body of its
 * function (a function that calls itself, or one with several clauses). When
 * the function can choose what to compute from the variable, it can jump, so
 * its value at the point is the limit only when samples near the point tend to
 * it. Otherwise the limit stays unevaluated, and `N()` gives its value.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

const run = (source: string): string =>
  executeEpsil(new ComputeEngine(), source).value.toString();

// The number of times that 1 can be subtracted while x ≥ 1: `⌊x⌋` for x ≥ 0.
const STEPS = 'r(x) = if x < 1 { 0 } else { r(x - 1) + 1 }\n';
// `x^n`
const POWER = 'p(x, n) = if n == 0 { 1 } else { x * p(x, n - 1) }\n';

describe('CE-5488: the limit of a recursive call', () => {
  test.each([
    'limit(x => r(x), 2, -1)',
    'limit(x => r(x), 2)',
    'limit(r, 2, -1)',
    'limit(x => x * r(x), 2, -1)',
    'limit(x => r(2 - 1/x), oo)',
  ])('%s is not the value at the point', (limit) => {
    expect(run(STEPS + limit)).toMatch(/^lim_/);
  });

  test.each([
    ['N(limit(x => r(x), 2, -1))', 1],
    ['N(limit(x => r(x), 2, 1))', 2],
    ['N(limit(x => r(2 - 1/x), oo))', 1],
  ])('%s is %d', (limit, expected) => {
    expect(Number(run(STEPS + limit))).toBeCloseTo(expected, 6);
  });

  test('a choice made through a local or another function is followed', () => {
    const viaLocal =
      'function f(x, n) { let y = x - 3; if y < 0 { 0 } else { if n == 0 { 1 } else { f(x, n - 1) } } }\n';
    expect(run(viaLocal + 'limit(x => f(x, 2), 3, -1)')).toMatch(/^lim_/);
    const mutual =
      'function b(x) { if x < 1 { 0 } else { a(x - 1) + 1 } }\nfunction a(x) { b(x) }\n';
    expect(run(mutual + 'limit(x => a(x), 2, -1)')).toMatch(/^lim_/);
  });

  test('a clause that matches the point is not the limit', () => {
    expect(run('s(0) = 5\ns(x) = x\nlimit(x => s(x), 0)')).toMatch(/^lim_/);
  });

  test.each([
    ['f(0) = 1\nf(x) = a*x + 1\nN(limit(x => f(x), 2))', '2a + 1'],
    [STEPS + 'N(limit(x => a*r(x), 3/2))', 'a'],
  ])('a name with no value is kept: %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a steep term does not hide a jump', () => {
    expect(run(STEPS + 'limit(x => 10^6*x + r(x), 2, -1)')).toMatch(/^lim_/);
    expect(
      Number(run(STEPS + 'N(limit(x => 10^6*x + r(x), 2, -1))'))
    ).toBeCloseTo(2000001, 2);
  });

  test.each([
    [POWER + 'limit(x => p(x, 3), 2)', '8'],
    [POWER + 'limit(x => (p(x, 3) - 8)/(x - 2), 2)', '12'],
    [STEPS + 'limit(x => r(5) * x, 2, -1)', '10'],
    [STEPS + 'limit(x => r(x), 1.5)', '1'],
    [STEPS + 'limit(x => r(x), 2, 1)', '2'],
    ['q(x, 0) = 1\nq(x, n) = x * q(x, n - 1)\nlimit(x => q(x, 3), 2)', '8'],
    ['g(x) = if x < 2 { 0 } else { 1 }\nlimit(x => g(x), 2, -1)', '0'],
  ])('control: %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });
});
