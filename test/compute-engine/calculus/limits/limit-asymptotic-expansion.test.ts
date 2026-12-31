/**
 * Limits at infinity where the terms of largest growth cancel, so that the
 * next terms of the asymptotic expansion decide the value.
 */
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil/execute-epsil.js';

const shared = new ComputeEngine();
const run = (source: string): string =>
  String(executeEpsil(shared, source).value);

describe('CE-3878 limits at infinity from an asymptotic expansion', () => {
  test.each([
    'x*ln(x^2)',
    'x*x^x',
    'ln(x)*sqrt(x)',
    'ln(x^2)*sqrt(x)',
    '(1-cos(x))*sqrt(x)',
    'x*sqrt(x)',
    'ln(abs(x))*sqrt(x)',
    'sqrt(x)*sin(x)',
  ])('CE-3876: %s times ln(sin(x)) only has a right limit', (factor) => {
    const body = '1+3*' + factor + '*ln(sin(x))';
    expect(run('limit(' + body + ',x,0,1)')).toBe('1');
    expect(run('limit(' + body + ',x,0)')).toMatch(/^lim_/);
  });

  test.each([
    'floor(sqrt(x))/(sqrt(x)+1)',
    'ceil(exp(x)-1)/(exp(x)+2)',
    'round(x+2)/(x-1)',
    'truncate(x^2-1)/(x^2+5)',
  ])('CE-4010: the rounding error of %s vanishes', (body) => {
    expect(run('limit(' + body + ',x,oo)')).toBe('1');
    expect(run('nLimit(x => ' + body + ',oo)')).toBe('1');
  });

  test('the witness of the issue', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `[
  limit((n!)^(1/n) / n, n, oo),
  limit((n+1)! * n^n / (n! * (n+1)^(n+1)), n, oo),
  limit((2^n / n^3)^(1/n), n, oo),
  limit(n*(e - (1 + 1/n)^n), n, oo),
  limit((1 + x/n)^n, n, oo),
  limit(harmonicNumber(n) - ln(n), n, oo),
  limit(n! / (sqrt(2*pi*n) * (n/e)^n), n, oo),
  limit(n * (n^(1/n) - 1) / ln(n), n, oo),
]`
    );
    const expected = [
      '\\frac1e',
      '\\frac1e',
      '2',
      '\\frac{e}{2}',
      'e^x',
      '\\gamma',
      '1',
      '1',
    ];
    const items = (value as any).ops;
    expect(items).toHaveLength(expected.length);
    expected.forEach((latex, i) => {
      const e = i === 5 ? ce.symbol('EulerGamma') : ce.parse(latex).evaluate();
      expect([i, items[i].isEqual(e)]).toEqual([i, true]);
    });
  });

  test.each([
    // The next coefficients of the expansions of e and of γ
    ['limit(n^2*(e - (1+1/n)^n - e/(2n)), n, oo)', '-11/24 * e'],
    [
      'limit(n^2*(harmonicNumber(n) - ln(n) - EulerGamma - 1/(2n)), n, oo)',
      '-1/12',
    ],
    ['limit(harmonicNumber(2n) - harmonicNumber(n), n, oo)', 'ln(2)'],
    ['limit(n*(digamma(n) - ln(n)), n, oo)', '-1/2'],
    // The central binomial coefficient
    ['limit((2n)! / ((n!)^2 * 4^n) * sqrt(n), n, oo)', 'sqrt(1 / pi)'],
    ['limit(gamma(n + a) / (gamma(n) * n^a), n, oo)', '1'],
    ['limit(2^n * n! / n^n, n, oo)', '0'],
    ['limit(3^n * n! / n^n, n, oo)', '+oo'],
    ['limit((1 + x/n)^n, n, -oo)', 'e^x'],
    ['limit((1 + a/n + b/n^2)^(c*n), n, oo)', 'e^(a * c)'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a parameter with a value', () => {
    const at = (x: number) =>
      String(
        executeEpsil(
          new ComputeEngine(),
          `let x = ${x}\nlimit((1 + x/n)^n, n, oo)`
        ).value
      );
    expect(at(2)).toBe('e^2');
    expect(at(0)).toBe('1');
  });

  test('a definition of a name of the library is not used', () => {
    const ce = new ComputeEngine();
    const limit = ce.parse('\\lim_{n\\to\\infty}\\frac{(n!)^{1/n}}{n}');
    ce.pushScope();
    for (const name of ['Exp', 'Ln', 'Power', 'Divide'])
      ce.declare(name, {
        signature: '(any*) -> number',
        evaluate: () => ce.number(7),
      });
    const value = limit.evaluate();
    ce.popScope();
    expect(value.isSame(ce.parse('\\frac1e').evaluate())).toBe(true);
  });

  test('a coefficient that calls another definition of Ln', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Ln', { signature: '(number) -> real' });
    const value = ce
      .parse('\\lim_{n\\to\\infty}\\exp(\\ln(2)+1/n)\\frac{(n!)^{1/n}}{n}')
      .evaluate();
    ce.popScope();
    // `e^{Ln(2)}` is not 2.
    expect(value.has('Ln')).toBe(true);
  });

  test('the infinity with no sign is not +∞', () => {
    const value = run('limit((n! / n^n)^(1/n), n, ComplexInfinity)');
    expect(value).toMatch(/^lim_/);
  });

  test.each([
    // The sign, or a value that oscillates, is not known.
    'limit((-1)^n * (1+1/n)^n, n, oo)',
    'limit((1 + sin(n)/n)^n, n, oo)',
    // The direction of a complex value turns.
    'limit(exp(n^2 + i*n), n, oo)',
    'limit(gamma(n + i) / ln(n), n, oo)',
    // `GammaLn` is the principal logarithm, whose imaginary part is bounded.
    'limit((gammaLn(n + i) - gammaLn(n)) / ln(n), n, oo)',
    // The limit is infinite, except for a = e.
    'limit((a - (1+1/n)^n)*n, n, oo)',
    // `(x^n)^{1/n}` is not `x` for a negative or a complex `x`.
    'limit((x^n)^(1/n)*(1+1/n)^n, n, oo)',
  ])('%s stays unevaluated', (source) => {
    expect(run(source)).toMatch(/^lim_/);
  });

  test.each([
    // The formula is evaluated first: `n*(1+1/n)^n`.
    ['limit((e^n + n - e^n) * (1+1/n)^n, n, oo)', '+oo'],
    // The decimals of a limit are read as fractions: the sum is 0.
    ['limit((0.1*n+0.2*n-0.3*n)*(1+1/n)^n, n, oo)', '0'],
  ])('terms that cancel in the formula: %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });
});

describe('NLimit at infinity from the asymptotic expansion', () => {
  const value = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value!;

  test.each([
    // The samples settle too slowly, or decrease before they grow.
    ['nLimit(x => 5 + 1/ln(x), oo)', '5'],
    ['nLimit(x => x/(10^20 - x), -oo)', '-1'],
    ['nLimit(x => x^20/e^x, oo)', '0'],
    ['nLimit(x => e^(x^(1/3))/x^20, oo)', '+oo'],
    // The value of a name is read.
    ['let a = 0; nLimit(x => x/(a*x^2 + 1), oo)', '+oo'],
    ['let a = 3; nLimit(x => a*x/(10^20 + x), oo)', '3'],
    // A parameter with a type, and a cap larger than every sample.
    ['nLimit((x: real) => 1 - min(x, 1e100)/1e100, oo)', '0'],
    ['nLimit((x: real) => 5 + 1/ln(x), oo)', '5'],
    // The variable is not the constant of the same name.
    ['nLimit(i => i/(i + 1), oo)', '1'],
    // There is no expansion: the value comes from samples.
    ['nLimit(x => exp(x + exp(-x)) - exp(x), oo)', '1'],
    ['nLimit(x => floor(1 - 1/x), oo)', '0'],
    ['nLimit(x => sin(x), oo)', 'NaN'],
  ])('%s', (source, expected) => {
    expect(String(value(source))).toBe(expected);
  });

  test.each([
    ['sqrt(1.5*x^2+x)-sqrt(1.5)*x', 1 / (2 * Math.sqrt(1.5))],
    ['sqrt(2.25*x^2+x)-1.5*x', 1 / 3],
    ['sqrt(0.1*x+1)-sqrt(0.1*x)', 0],
    ['(1+0.3/x)^(2.5*x)', Math.exp(0.75)],
  ])('decimal coefficients that cancel: %s', (body, expected) => {
    for (const f of ['limit', 'nLimit'])
      expect(value(`N(${f}(x => ${body}, oo))`).re).toBeCloseTo(expected, 9);
  });
});
