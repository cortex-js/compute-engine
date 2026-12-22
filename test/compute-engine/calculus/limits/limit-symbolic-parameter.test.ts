/**
 * The limit at infinity of a rational function whose coefficients hold a
 * parameter is decided by its leading terms, for generic values of the
 * parameter. The numeric probes of the other strategies have no value there.
 */
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil/execute-epsil.js';

const ce = new ComputeEngine();
ce.declare('k', 'integer');
ce.declare('n', 'integer<0..1>');
ce.assume(ce.parse('p > 0'));
ce.assume(ce.parse('s < 0'));

const limitAt = (body: string, point: string): string =>
  ce
    .box(['Limit', ['Function', ce.parse(body).json, 'x'], point] as never)
    .evaluate()
    .toString();
const atPosInf = (body: string): string => limitAt(body, 'PositiveInfinity');
const atNegInf = (body: string): string => limitAt(body, 'NegativeInfinity');

describe('CE-3946 a rational function with a parameter at infinity', () => {
  test('the witness of the issue', () => {
    const value = (source: string): string =>
      String(executeEpsil(new ComputeEngine(), source).value);
    expect(value('limit(m / r^2, r, oo)')).toBe('0');
    expect(value('limit((m * r - 2m^2) / r^3, r, oo)')).toBe('0');
    expect(value('limit((m * r - 2m^2) / r, r, oo)')).toBe('m');
    expect(value('limit((3r - 18) / r, r, oo)')).toBe('3');
  });

  test('a parameter with a value is not generic', () => {
    const engine = new ComputeEngine();
    const limit = engine.parse('\\lim_{x\\to\\infty}\\frac{mx-2m^2}{x}');
    expect(limit.evaluate().toString()).toBe('m');
    engine.assign('m', 5);
    expect(limit.evaluate().toString()).toBe('5');
    expect(limit.N().re).toBe(5);
    // For `v = 0` the body is `x`: the limit is infinite, not the generic 0.
    engine.assign('v', 0);
    const zero = engine.parse('\\lim_{x\\to\\infty}\\frac{x}{vx^2+1}');
    expect(zero.evaluate().isInfinity).toBe(true);
    expect(zero.N().isInfinity).toBe(true);
    engine.parse('G(q):=\\lim_{x\\to\\infty}\\frac{x}{qx^2+1}').evaluate();
    expect(engine.parse('G(0)').evaluate().isInfinity).toBe(true);
    expect(engine.parse('G(2)').evaluate().toString()).toBe('0');
  });

  test.each([
    ['(a x+b)/(c x+d)', 'a / c'],
    ['(x+b)/(c x^2+d)', '0'],
    ['x/(m x+1)', '1 / m'],
    ['a-b/x', 'a'],
    ['(1-2m/x)/(1+2m/x)', '1'],
    ['(\\sin(a) x+b)/x', 'sin(a)'],
    ['(k x+1)/x^2', '0'],
    ['(i m x+b)/(x+a)', 'i * m'],
  ])('%s has one limit at both infinities', (body, expected) => {
    expect(atPosInf(body)).toBe(expected);
    expect(atNegInf(body)).toBe(expected);
  });

  test('leading terms that cancel do not decide', () => {
    expect(atPosInf('((x+a)^2-x^2)/x')).toBe('2a');
    expect(atPosInf('((x+a)^3-x^3)/x^2')).toBe('3a');
    expect(atPosInf('\\frac{x^2-a}{x-b}-x')).toBe('b');
  });

  test('an infinite limit needs the sign of the leading terms', () => {
    expect(atPosInf('(p x^2+b)/(x+d)')).toBe('+oo');
    expect(atNegInf('(p x^2+b)/(x+d)')).toBe('-oo');
    expect(atPosInf('(s x^2+b)/(x+d)')).toBe('-oo');
    expect(atPosInf('(a x^2+b)/(x+d)')).toMatch(/^lim_/);
  });

  // Read as not 0, each coefficient of `x^2` gives the wrong limit 0.
  test('a leading coefficient that is 0 for all values is dropped', () => {
    expect(atPosInf('x/(((a+1)^2-a^2-2a-1)x^2+1)')).toBe('+oo');
    expect(atPosInf('x/((\\sin(a)^2+\\cos(a)^2-1)x^2+1)')).toBe('+oo');
    expect(atPosInf('x/(\\sin(\\pi k)x^2+1)')).toBe('+oo');
  });

  // `e^(a+b)` and `e^a·e^b` are combined, so each coefficient is proved 0.
  test.each([
    '(e^{a+b}-e^a e^b)',
    '|e^{a+b}-e^a e^b|',
    '\\sqrt{e^{a+b}-e^a e^b}',
    '\\frac{e^{a+b}-e^a e^b}{c}',
    '\\sin(e^{a+b}-e^a e^b)',
  ])('the coefficient %s of x^2 is 0 and is dropped', (coefficient) => {
    expect(atPosInf(`x/(${coefficient} x^2+1)`)).toBe('+oo');
  });

  // Each coefficient of `x^2` is 0 for all values of its parameters, or for
  // each value on an interval or in the declared type.
  test.each([
    'c(\\sin(a)^2+\\cos(a)^2-1)',
    '(a\\ln 6-a\\ln 3-a\\ln 2)',
    '\\lfloor a\\rfloor',
    '(\\sqrt{a^2}+a)',
    'n(n-1)',
  ])('the coefficient %s of x^2 is not decided', (coefficient) => {
    expect(atPosInf(`x/(${coefficient} x^2+1)`)).toMatch(/^lim_/);
  });

  test('a coefficient that is proved not 0', () => {
    expect(atPosInf('(b x+1)/((a^2-1)x+1)')).toBe('b / (a^2 - 1)');
    expect(atPosInf('(b x+1)/(\\cos(a)x+1)')).toBe('b / cos(a)');
    expect(atPosInf('x/((k-1)x^2+1)')).toBe('0');
  });

  test('a coefficient that a type or an assumption makes 0', () => {
    const engine = new ComputeEngine();
    engine.declare('z', 'integer<0..0>');
    engine.assume(engine.parse('f+g=1'));
    engine.assume(engine.parse('h>1'));
    const limit = (coefficient: string): string =>
      engine
        .parse(`\\lim_{x\\to\\infty}\\frac{x}{(${coefficient})x^2+1}`)
        .evaluate()
        .toString();
    expect(limit('z')).not.toBe('0');
    expect(limit('f+g-1')).toMatch(/^lim_/);
    expect(limit('h-1')).toBe('0');
    expect(limit('c+d-1')).toBe('0');
    // An inequality that is not strict can be an equality (`a² ≤ 0`). Only a
    // bound of one unknown is known to keep an interval of values.
    engine.assume(engine.parse('c+d\\le 1'));
    expect(limit('c+d-1')).toMatch(/^lim_/);
    engine.assume(engine.parse('c+d\\ge 1'));
    expect(limit('c+d-1')).toMatch(/^lim_/);
  });

  test('an assumption that leaves one value of the coefficient', () => {
    const limit = (
      type: string,
      facts: string[],
      coefficient: string
    ): string => {
      const engine = new ComputeEngine();
      engine.declare('a', type);
      for (const fact of facts) engine.assume(engine.parse(fact));
      return engine
        .parse(`\\lim_{x\\to\\infty}\\frac{x}{(${coefficient})x^2+x+1}`)
        .evaluate()
        .toString();
    };
    // `a` is 1 or 0, and the limit is 1.
    expect(limit('integer', ['a>0', 'a<2'], 'a-1')).toMatch(/^lim_/);
    expect(limit('real<1..>', ['a\\le 1'], 'a-1')).toMatch(/^lim_/);
    expect(limit('real', ['a^2\\le 0'], 'a')).toMatch(/^lim_/);
    // An interval of values, or a known sign.
    expect(limit('real', ['a>0', 'a<2'], 'a-1')).toBe('0');
    expect(limit('integer', ['a>0'], 'a')).toBe('0');
    expect(limit('real', ['a\\ge 1'], 'a')).toBe('0');
    expect(limit('real', ['a\\ge 0'], 'a-1')).toBe('0');
  });

  test('a power with a large expansion or degree is not expanded', () => {
    expect(atPosInf('(x^{1000000}+a)^{1000}/x')).toBe('+oo');
    expect(atPosInf('(a x+b x+c x+d)^{25}/(x+1)^{25}')).toBe(
      '(a + b + c)^(25)'
    );
    expect(atPosInf('(a x+b)^{100}/(c x+d)^{100}')).toBe('a^(100) / c^(100)');
  });

  test('CE-4127: only an oscillation of vanishing amplitude drops out', () => {
    expect(atPosInf('(a x+\\sin(x))/x')).toBe('a');
    expect(atPosInf('(a x+x\\sin(x))/x')).toMatch(/^lim_/);
  });
});
