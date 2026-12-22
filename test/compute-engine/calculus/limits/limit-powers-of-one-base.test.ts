/**
 * The limit of a product or a quotient of fractional powers of one base
 * (CE-4074).
 *
 * `√x/∛x` is not `x^(1/6)` for a negative `x`, so evaluation keeps the two
 * powers. On one side of the limit point the sign of the base is known, and
 * the limit code combines the powers there.
 */
import { ComputeEngine } from '../../../../src/compute-engine';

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
    for (const point of ['0^-', '0']) {
      const limit = new ComputeEngine().parse(`\\lim_{x\\to ${point}} ${body}`);
      expect(limit.evaluate().operator).toBe('Limit');
    }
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
