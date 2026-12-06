/**
 * `simplify()` simplifies a square root or an n-th root that is a term of a
 * sum, as it simplifies the root alone, when the result costs no more
 * (CE-2481). With `x > 0`, `√(x²)` simplifies to `x`, so `√(x²) + 1`
 * simplifies to `x + 1`.
 */
import { ComputeEngine } from '../../../../src/compute-engine';

function positiveX(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('x', 'real');
  ce.assume(ce.parse('x > 0'));
  return ce;
}

describe('A RADICAL TERM OF A SUM', () => {
  const ce = positiveX();
  test.each([
    ['\\sqrt{x^2}+1', 'x + 1'],
    ['\\sqrt{x^2}-x', '0'],
    ['x-\\sqrt{x^2}', '0'],
    ['\\sqrt[3]{x^3}+1', 'x + 1'],
    ['\\sqrt{x^2+2x+1}+1', 'x + 2'],
    ['\\sqrt{y^2}+1', '|y| + 1'],
    ['\\sqrt{x}+\\sqrt{x}', '2sqrt(x)'],
    ['\\sqrt{x^5}+1', 'x^(5/2) + 1'],
    ['x-\\sqrt{x^5}', 'x - x^(5/2)'],
    // With no sign of y, the root alone gives the longer `|y|·√y`: the sum
    // keeps the root.
    ['\\sqrt{y^3}+1', 'sqrt(y^3) + 1'],
  ])('%s', (input, expected) => {
    expect(ce.parse(input).simplify().toString()).toBe(expected);
  });

  test('explain() shows the steps of a kept root term only', () => {
    expect(ce.parse('\\sqrt{y^3}+1').explain().steps.length).toBe(0);
    const steps = ce.parse('\\sqrt{x^2}+1').explain().steps;
    expect(steps.map((s) => s.id).join('; ')).toContain('sqrt(x^2) -> x');
  });

  test('the root alone gives the same term', () => {
    expect(ce.parse('\\sqrt{x^2}').simplify().toString()).toBe('x');
  });

  test('a declared range gives the same result as an assumption', () => {
    const local = new ComputeEngine();
    local.declare('x', 'real<0..>');
    expect(local.parse('\\sqrt{x^2}+1').simplify().toString()).toBe('x + 1');
  });

  test('without a sign of x, the root becomes an absolute value', () => {
    const local = new ComputeEngine();
    local.declare('x', 'real');
    expect(local.parse('\\sqrt{x^2}+1').simplify().toString()).toBe('|x| + 1');
  });

  test('a root factor of a product combines with the other factors', () => {
    expect(ce.parse('x\\sqrt{x^5}+1').simplify().toString()).toBe(
      'x^(7/2) + 1'
    );
  });
});
