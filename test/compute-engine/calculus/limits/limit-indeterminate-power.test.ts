/**
 * Limits at a finite point of a power whose base and exponent both contain the
 * variable, in an indeterminate form (`0^0`, `1^∞`, `∞^0`), and of the
 * logarithms and quotients that these limits read.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

const ce = new ComputeEngine();

function limitOf(latex: string, point: number, dir?: number): string {
  return ce
    .function('Limit', [
      ce.parse(latex),
      ce.symbol('x'),
      ce.number(point),
      ...(dir === undefined ? [] : [ce.number(dir)]),
    ])
    .evaluate()
    .toString();
}

describe('CE-3876: the limit of a power f(x)^g(x) at a finite point', () => {
  test('the limit of x^x from above is 1, in both forms of limit', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      '[limit(x^x, x, 0, 1), limit(x => x^x, 0, 1)]'
    );
    expect(value.toString()).toBe('[1,1]');
  });

  test.each([
    ['(\\sin x)^x', '1'],
    ['x^{-x}', '1'],
    ['(\\sqrt{x})^x', '1'],
    ['(-x\\ln x)^x', '1'],
    ['x^{1/\\ln x}', 'e'],
    ['x^{x^x}', '0'],
    ['x^{1/x}', '0'],
    ['x^{-1/x}', '+oo'],
  ])('0^0 and 0^∞: %s at 0 from above is %s', (latex, expected) => {
    expect(limitOf(latex, 0, 1)).toBe(expected);
  });

  test.each([
    ['(1+x)^{1/x}', 0, 'e'],
    ['(\\cos x)^{1/x^2}', 0, 'sqrt(1 / e)'],
    ['(\\frac{\\sin x}{x})^{1/x^2}', 0, '1 / root(6)(e)'],
    ['x^{1/(1-x)}', 1, '1 / e'],
    ['(1+mx)^{1/x}', 0, 'e^m'],
  ])('1^∞: %s at %d is %s', (latex, point, expected) => {
    expect(limitOf(latex, point)).toBe(expected);
  });

  test.each([
    ['(\\frac{1}{x})^x'],
    ['(-\\ln x)^x'],
    ['(\\frac{1}{x})^{\\sin x}'],
  ])('∞^0: %s at 0 from above is 1', (latex) => {
    expect(limitOf(latex, 0, 1)).toBe('1');
  });

  test('a power inside another expression', () => {
    expect(limitOf('x^x+1', 0, 1)).toBe('2');
    expect(limitOf('(x^x+1)^2', 0, 1)).toBe('4');
    expect(limitOf('\\sqrt{x^x}', 0, 1)).toBe('1');
    expect(limitOf('\\frac{x^x-1}{x}', 0, 1)).toBe('-oo');
  });

  test('a two-sided limit needs a positive base on both sides', () => {
    expect(limitOf('(x^2)^x', 0)).toBe('1');
    // x^x is not real below 0.
    expect(limitOf('x^x', 0)).toMatch(/^lim_/);
    expect(limitOf('x^x', 0, -1)).toMatch(/^lim_/);
    expect(limitOf('(x^2-x)^x', 0, 1)).toMatch(/^lim_/);
    expect(limitOf('(x^2-x)^x', 0, -1)).toBe('1');
  });

  test('a limit that depends on the sign of a parameter has no value', () => {
    expect(limitOf('x^{x+m}', 0, 1)).toMatch(/^lim_/);
    expect(limitOf('x^{m/x}', 0, 1)).toMatch(/^lim_/);
    expect(limitOf('(mx)^x', 0, 1)).toMatch(/^lim_/);
  });
});

describe('CE-3876: logarithms at a finite point', () => {
  test('a quotient of two infinite logarithms is not 0', () => {
    expect(limitOf('\\frac{\\ln(1/x)}{\\ln x}', 0, 1)).toBe('-1');
    expect(limitOf('\\frac{\\ln(x^2)}{\\ln x}', 0, 1)).toBe('2');
    // The exponent makes the limit e^{-2}, not 1.
    expect(limitOf('(\\frac{1}{x^2})^{1/\\ln x}', 0, 1)).toBe('e^(-2)');
  });

  // The substitution of the point folds a part of each of these to 0 or to 1
  // before its infinite part is evaluated.
  test.each([
    ['(-x\\ln x)^{1/\\ln x}', 'e'],
    ['(\\sqrt{x}\\ln(1/x))^{1/\\ln x}', 'sqrt(e)'],
    ['(\\cot x)^{1/\\ln x}', '1 / e'],
    ['\\frac{\\ln(\\cot x)}{\\ln x}', '-1'],
    ['1-2x\\cot x', '-1'],
    ['(1+x)^{\\cot x}', 'e'],
    ['(x^2+1)^{\\cot^2x}', 'e'],
  ])('an indeterminate part: %s at 0 from above is %s', (latex, expected) => {
    expect(limitOf(latex, 0, 1)).toBe(expected);
  });

  test.each([
    ['x\\cot(x)\\ln(x)', '-oo'],
    ['2x\\cot(x)\\sqrt{x}', '0'],
    ['3x\\ln(x^2)(1+x)', '0'],
    ['\\frac{e^{-1/x^2}}{\\ln x}', '0'],
    ['\\frac{\\cot(x)}{\\ln(x)}', '-oo'],
  ])('a product or a quotient: %s at 0 from above is %s', (latex, expected) => {
    expect(limitOf(latex, 0, 1)).toBe(expected);
  });

  // The value of the infinite part at the point holds the parameter: `a/0`.
  test.each([
    ['(1+x)^{a/x}', 'e^a'],
    ['x^x(1+x)^{a/x}', 'e^a'],
    ['x(a\\cot(x)+1)', 'a'],
    ['\\frac{a/x+1}{b/x}', 'a / b'],
    ['\\frac{a\\ln(x)+1}{\\ln(x)}', 'a'],
  ])('a parameter: %s at 0 from above is %s', (latex, expected) => {
    expect(limitOf(latex, 0, 1)).toBe(expected);
  });

  test('an absolute value is read on each side of the point', () => {
    expect(limitOf('2x\\ln|x|', 0)).toBe('0');
    expect(limitOf('|x|^x', 0)).toBe('1');
    expect(limitOf('1+3x\\cot(x)|x|', 0)).toBe('1');
  });

  test('an exponent with a pole at a point other than 0', () => {
    expect(limitOf('(2-x)^{\\tan(\\pi x/2)}', 1)).toBe('e^(2 / pi)');
  });

  test('the logarithm of an argument with no Laurent expansion', () => {
    expect(limitOf('\\ln(\\sqrt{x})', 0, 1)).toBe('-oo');
    expect(limitOf('\\ln(-\\ln x)', 0, 1)).toBe('+oo');
    expect(limitOf('\\ln(x^x)', 0, 1)).toBe('0');
  });

  test('a logarithm that tends to 0 in a product with an infinite factor', () => {
    expect(limitOf('\\frac{1}{x}\\ln(1+x)', 0)).toBe('1');
    expect(limitOf('(1+\\sqrt{x})^{1/\\sqrt{x}}', 0, 1)).toBe('e');
  });
});

describe('the limit at infinity of a power whose base has a positive limit', () => {
  const limitAt = (latex: string, point: string): string =>
    ce
      .expr([
        'Limit',
        ['Function', ce.parse(latex).json, 'x'],
        point === '+oo' ? 'PositiveInfinity' : 'NegativeInfinity',
      ])
      .evaluate()
      .toString();

  test.each([
    ['\\arctan(x)^x', '+oo', '+oo'],
    ['(2+\\arctan x)^x', '+oo', '+oo'],
    ['(\\frac{\\pi}{2}-\\arctan(-x))^x', '+oo', '+oo'],
    ['(-\\arctan x)^x', '-oo', '0'],
    ['(\\arctan(x)/2)^x', '+oo', '0'],
    ['\\arctan(x)^{-x}', '+oo', '0'],
    ['(2+\\tanh x)^x', '+oo', '+oo'],
  ])('%s at %s is %s', (latex, point, expected) => {
    expect(limitAt(latex, point)).toBe(expected);
  });

  // The base is negative: the power is not real.
  test('arctan(x)^x at -oo has no real limit', () => {
    expect(limitAt('\\arctan(x)^x', '-oo')).toMatch(/^lim/);
  });
});
