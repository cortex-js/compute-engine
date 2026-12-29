/**
 * The limit of a product or a quotient of fractional powers of one base
 * (CE-4074).
 *
 * `√x/∛x` is not `x^(1/6)` for a negative `x`, so evaluation keeps the two
 * powers. On one side of the limit point the sign of the base is known, and
 * the limit code combines the powers there.
 */
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

describe('Limits that need more than four derivatives (CE-4074)', () => {
  test.each([
    ['x^6*ln(x)/x^5', '0'],
    ['x^7*ln(x)/x^6', '0'],
    ['sin(x)^5/x^(9/2)', '0'],
    ['x^5/sin(x)^(9/2)', '0'],
    ['sin(x)^6/x^(11/2)', '0'],
    ['x^6*ln(x)/x^6', '-oo'],
  ])('%s from the right', (body, expected) => {
    const source = `limit(${body},x,0,1)`;
    expect(executeEpsil(new ComputeEngine(), source).value.toString()).toBe(
      expected
    );
  });
});

describe('Limits near the negative real axis (CE-4195)', () => {
  test.each([
    ['(-1+i*x)^pi', Math.PI, 1],
    ['(-1+i*x)^sqrt(2)', Math.SQRT2, -1],
    ['(-sin(x)/x+i*x)^pi', Math.PI, -1],
  ] as const)('%s has the phase of the approach', (body, exponent, dir) => {
    const source = `limit(${body},x,0,${dir})`;
    const result = executeEpsil(new ComputeEngine(), source).value;
    expect(result.operator).not.toBe('Limit');
    const z = result.N();
    expect(z.re).toBeCloseTo(Math.cos(Math.PI * exponent), 12);
    expect(z.im).toBeCloseTo(dir * Math.sin(Math.PI * exponent), 12);
  });

  test.each([
    ['root(-1+i*x,3)', 1, '1/2 + sqrt(3)/2 * i'],
    ['root(-1+i*x,3)', -1, '1/2 - sqrt(3)/2 * i'],
    ['root(-1+i*x^2,3)', 0, '1/2 + sqrt(3)/2 * i'],
    ['root(-1+x,3)', 0, '-1'],
    ['root(-8+i*x,3)+1', 1, '2 + sqrt(3) * i'],
    ['(-1+i*x)^(2/3)', 1, '-1/2 + sqrt(3)/2 * i'],
    ['sqrt(-1+i*x)', -1, '-i'],
    ['ln(-1+i*x)', 1, 'i * pi'],
    ['ln(-1+i*x)', -1, '-i * pi'],
    ['ln(-1+i*x^2)', 0, 'i * pi'],
    ['log(-1+i*x,2)', 1, '(i * pi) / ln(2)'],
    ['log(2,-1+i*x)', -1, '(i * ln(2)) / pi'],
    ['(ln(-1+i*x)-i*pi)/x', 1, '-i'],
    ['root(-sin(x)/x+i*x,3)', -1, '1/2 - sqrt(3)/2 * i'],
    ['ln(-sin(x)/x+i*x)', 1, 'i * pi'],
    ['ln(-1+i*(1-cos(x))/x)', -1, '-i * pi'],
  ])('%s with direction %s', (body, dir, expected) => {
    const source = `limit(${body},x,0,${dir})`;
    expect(executeEpsil(new ComputeEngine(), source).value.toString()).toBe(
      expected
    );
  });

  test.each([
    'limit(root(-1+i*x,3),x,0)',
    'limit(ln(-1+i*x),x,0)',
    'limit((-1+i*x)^pi,x,0)',
    'limit(ln(-sin(x)/x+i*x),x,0)',
    'limit(ln(-1+i*x*sin(1/x)),x,0,1)',
    'limit(root(-1+i*x*sin(1/x),3),x,0,1)',
  ])('%s has no unique approach', (source) => {
    expect(executeEpsil(new ComputeEngine(), source).value.operator).toBe(
      'Limit'
    );
  });
});

describe('Limits of fractional powers of one base (CE-4074)', () => {
  test.each([
    ['0^+', '\\frac{\\sqrt{x}}{\\sqrt[3]{x}}', '0'],
    ['0', '\\frac{\\sqrt{x}}{\\sqrt[3]{x}}', '0'],
    ['0^-', '\\frac{\\sqrt{x}}{\\sqrt[3]{x}}', '0'],
    ['0^+', '\\frac{\\sqrt[3]{x}}{\\sqrt{x}}', '+oo'],
    ['0^+', '\\frac{\\sqrt{x}\\sqrt[3]{x}}{x}', '+oo'],
    ['0^+', '\\frac{\\sqrt{x}\\sqrt[3]{x}}{x^{5/6}}', '1'],
    ['0^+', '\\frac{\\sqrt{x}-\\sqrt[3]{x}}{\\sqrt[3]{x}}', '-1'],
    ['1', '\\frac{\\sqrt{x-1}}{\\sqrt[3]{x-1}}', '0'],
    ['1^-', '\\frac{\\sqrt{1-x}}{\\sqrt[3]{1-x}}', '0'],
    ['\\infty', '\\frac{\\sqrt{x}}{\\sqrt[3]{x}}', '+oo'],
    // The sign of a base that is a sum with fractional powers, or a logarithm
    ['0^+', '\\frac{\\sqrt{x-x^{3/2}}}{\\sqrt[3]{x-x^{3/2}}}', '0'],
    ['0^+', '\\frac{\\sqrt{x+x\\sqrt{x}}}{\\sqrt[3]{x+x\\sqrt{x}}}', '0'],
    ['0^+', '\\frac{\\sqrt{x+\\sqrt{x}}}{\\sqrt[3]{x+\\sqrt{x}}}', '0'],
    ['1^-', '\\frac{\\sqrt{\\ln x}}{\\sqrt[3]{\\ln x}}', '0'],
    [
      '0^+',
      '\\frac{\\sqrt{\\sqrt{x+x^2}-\\sqrt{x}}}{\\sqrt[3]{\\sqrt{x+x^2}-\\sqrt{x}}}',
      '0',
    ],
    [
      '0^+',
      '\\frac{\\sqrt{\\sqrt{x+\\sqrt{x}}-x}}{\\sqrt[3]{\\sqrt{x+\\sqrt{x}}-x}}',
      '0',
    ],
    ['0^+', '\\frac{\\sqrt{x^{1/5}-x^{1/7}}}{\\sqrt[3]{x^{1/5}-x^{1/7}}}', '0'],
    ['0^-', '\\frac{\\sqrt{x+\\sqrt[3]{x}}}{\\sqrt[3]{x+\\sqrt[3]{x}}}', '0'],
    // The powers are an operand of a function
    ['0^+', '\\cos(\\frac{\\sqrt{x}}{\\sqrt[3]{x}})', '1'],
    ['0^+', '\\arctan(\\frac{\\sqrt{x}}{\\sqrt[3]{x}})', '0'],
  ])('x → %s of %s', (point, body, expected) => {
    const limit = new ComputeEngine().parse(`\\lim_{x\\to ${point}} ${body}`);
    expect(limit.evaluate().toString()).toBe(expected);
  });

  test('the two sides of √x·∛x/x^(5/6) differ at 0', () => {
    // The value is 1 for x > 0 and (-1 + i√3)/2 for x < 0
    const body = '\\frac{\\sqrt{x}\\sqrt[3]{x}}{x^{5/6}}';
    const limit = (point: string) =>
      new ComputeEngine().parse(`\\lim_{x\\to ${point}} ${body}`).evaluate();
    expect(limit('0').operator).toBe('Limit');
    const below = limit('0^-').N();
    expect(below.re).toBeCloseTo(-1 / 2, 10);
    expect(below.im).toBeCloseTo(Math.sqrt(3) / 2, 10);
  });

  test('a comparison is read near the point', () => {
    const body = ['Equal', ['Divide', ['Sqrt', 'x'], ['Root', 'x', 3]], 0];
    const limit = new ComputeEngine().box([
      'Limit',
      ['Function', body, 'x'],
      0,
      1,
    ] as any);
    expect(limit.evaluate().toString()).toBe('False');
  });

  test('a base that is not real is not read as a negative number', () => {
    // The value is 1 at each x > 0, where -x + ix² is not real
    const u = [
      'Add',
      ['Negate', 'x'],
      ['Multiply', 'ImaginaryUnit', ['Square', 'x']],
    ];
    const body = [
      'Divide',
      ['Multiply', ['Sqrt', u], ['Root', u, 3]],
      ['Power', u, ['Rational', 5, 6]],
    ];
    const limit = new ComputeEngine()
      .box(['Limit', ['Function', body, 'x'], 0, 1] as any)
      .evaluate();
    expect(limit.operator === 'Limit' || limit.is(1)).toBe(true);
  });
});
