import '../../utils';
import { ComputeEngine } from '../../../src/compute-engine';

/**
 * A denominator that does not depend on the variable is a constant factor of
 * the quotient: (u/c)′ = u′/c. It is not squared or multiplied into the terms
 * of u′ (CE-5522).
 */

const derivative = (ce: ComputeEngine, body: string): string =>
  ce.parse(`\\frac{d}{dx}\\left(${body}\\right)`).evaluate().toString();

describe('The derivative of a quotient', () => {
  test.each([
    ['\\frac{\\sin x+x^2}{\\pi+\\pi^3}', '(2x + cos(x)) / (pi + pi^3)'],
    ['\\frac{\\sin x+x^2}{a+a^3}', '(2x + cos(x)) / (a^3 + a)'],
    // Controls: a constant numerator, and a denominator that reads `x`.
    ['\\frac{\\pi+\\pi^3}{x}', '(-pi - pi^3) / x^2'],
    ['\\frac{\\sin x}{x}', '(x * cos(x) - sin(x)) / x^2'],
  ])('%s', (body, expected) => {
    expect(derivative(new ComputeEngine(), body)).toBe(expected);
  });

  test('a constant denominator does not lengthen the terms', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'b',
      ce.parse(
        'x\\mapsto\\sum_{m=0}^{4}\\frac{1}{m!(m+2)!}(\\frac{x}{2})^{2m+3}'
      )
    );
    const u = 'b(3\\pi\\sqrt{1-(x/1.5)^2})';
    const read = (body: string, order: string) => {
      const d = ce.parse(`\\frac{d${order}}{dx${order}}(${body})`).evaluate();
      return {
        size: JSON.stringify(d.json).length,
        value: d.subs({ x: 0.7 }).N().re,
      };
    };
    const c = ce.parse('b(3\\pi)').N().re;
    for (const order of ['', '^2']) {
      const plain = read(u, order);
      const quotient = read(`\\frac{${u}}{b(3\\pi)}`, order);
      expect(quotient.value).toBeCloseTo(plain.value / c, 10);
      // The denominator is written once.
      expect(quotient.size).toBeLessThan(plain.size + 700);
    }
  });
});
