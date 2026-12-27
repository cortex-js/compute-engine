/**
 * Limits at infinity of a difference between `arctan(u)` and its end value
 * `±π/2`, multiplied by a growing factor.
 */
import { ComputeEngine } from '../../../../src/compute-engine';

const ce = new ComputeEngine();

function limitOf(body: any, point: string): string {
  return ce
    .expr(['Limit', ['Function', body, 'x'], point])
    .evaluate()
    .toString();
}

const atan = (u: any) => ['Arctan', u];
const halfPi = ['Divide', 'Pi', 2];
const minusHalfPi = ['Negate', halfPi];
const times = (a: any, b: any) => ['Multiply', a, b];
const minus = (a: any, b: any) => ['Subtract', a, b];

describe('x*(a - arctan x) at infinity', () => {
  test.each([
    [times('x', minus(halfPi, atan('x'))), 'PositiveInfinity', '1'],
    [times('x', minus(atan('x'), halfPi)), 'PositiveInfinity', '-1'],
    [times('x', minus(minusHalfPi, atan('x'))), 'NegativeInfinity', '1'],
    [times('x', minus(halfPi, atan(times(2, 'x')))), 'PositiveInfinity', '1/2'],
    [
      times(times(2, 'x'), minus(halfPi, atan(times(3, 'x')))),
      'PositiveInfinity',
      '2/3',
    ],
    [
      times('x', minus(halfPi, atan(['Negate', 'x']))),
      'NegativeInfinity',
      '-1',
    ],
    [
      times(['Power', 'x', 2], minus(halfPi, atan(['Power', 'x', 2]))),
      'PositiveInfinity',
      '1',
    ],
    [
      ['Divide', minus(halfPi, atan('x')), ['Divide', 1, 'x']],
      'PositiveInfinity',
      '1',
    ],
    [times('x', minus(2, atan('x'))), 'PositiveInfinity', '+oo'],
    [times('x', minus(atan('x'), 2)), 'PositiveInfinity', '-oo'],
    [times('x', minus(halfPi, atan('x'))), 'NegativeInfinity', '-oo'],
  ])('%j at %s is %s', (body, point, expected) => {
    expect(limitOf(body, point)).toBe(expected);
  });

  test('parsed from LaTeX', () => {
    expect(
      ce
        .parse('\\lim_{x\\to\\infty} x(\\frac{\\pi}{2}-\\arctan x)')
        .evaluate()
        .toString()
    ).toBe('1');
  });

  test.each([
    // The sign of `a - π/2` is not known.
    [times('x', minus('a', atan('x')))],
    // `u` has no limit.
    [times('x', minus(halfPi, atan(times('x', ['Sin', 'x']))))],
  ])('%j has no decided limit', (body) => {
    expect(limitOf(body, 'PositiveInfinity')).toMatch(/^lim/);
  });
});
