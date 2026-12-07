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

// A sum that is the numerator or the denominator of a quotient gets the same
// operand pass as the sum alone (CE-2489).
describe('AN ABSOLUTE VALUE OR A RADICAL TERM OF A SUM IN A QUOTIENT', () => {
  const ce = positiveX();
  test.each([
    ['\\frac{|x|+1}{y}', '(x + 1) / y'],
    ['\\frac{\\sqrt{x^2}+1}{y}', '(x + 1) / y'],
    ['\\frac{y}{|x|+1}', 'y / (x + 1)'],
    ['\\frac{|x|-x}{y}', '0'],
    ['\\frac{|x|+1}{x+1}', '1'],
    ['\\frac{\\sqrt{x^2}+1}{x+1}', '1'],
    ['\\frac{|x|+|y|}{y}', '(x + |y|) / y'],
    ['\\frac{|y|+1}{y}', '(|y| + 1) / y'],
    ['\\frac{x^{3/2}+1}{y}', '(x^(3/2) + 1) / y'],
  ])('%s', (input, expected) => {
    expect(ce.parse(input).simplify().toString()).toBe(expected);
  });

  test('a factored quotient still cancels its common factors', () => {
    expect(
      ce.parse('\\frac{(x-1)(x+2)}{(x-1)(x+3)}').simplify().toString()
    ).toBe('(x + 2) / (x + 3)');
  });

  test('explain() gives the step of the absolute value in the quotient', () => {
    const steps = ce.parse('\\frac{|x|+1}{y}').explain().steps;
    expect(steps.at(-1)!.value.toString()).toBe('(x + 1) / y');
    expect(steps.map((s) => s.id).join('; ')).toContain('|x| -> x');
  });

  test('a sum with an ellipsis in a quotient stays as written', () => {
    const e = ce.parse('\\frac{|x|+|x+1|+\\dots+|x+n|}{y}');
    expect(e.simplify().json).toEqual(e.json);
  });
});
