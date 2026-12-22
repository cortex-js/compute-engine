import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil/execute-epsil.js';

// A calculus operator gives the same result whatever the name of its
// variable. A name that is not ASCII, such as `θ`, is not a symbol shorthand
// of MathJSON: a bare string `'θ'` in a MathJSON array is a string literal.
// An operator that builds its result from the name of the variable therefore
// boxes the name as a symbol first.

const run = (source: string) =>
  executeEpsil(new ComputeEngine(), source).value.toString();

describe('a variable whose name is not ASCII', () => {
  // CE-4141
  test.each([
    ['integrate(cos(θ)^2 * sin(θ), (θ, 0, π))', '2/3'],
    ['integrate(sin(θ), θ)', '-cos(θ)'],
    ['integrate(cos(θ), θ)', 'sin(θ)'],
    ['integrate(1 / θ, θ)', 'ln(|θ|)'],
    ['integrate(θ^a, θ)', 'θ^(a + 1) / (a + 1)'],
    ['integrate(ln(θ), θ)', '-θ + θ * ln(θ)'],
    ['integrate(1 / (1 + θ^2), θ)', 'arctan(θ)'],
    ['integrate(1 / √(1 - θ^2), θ)', 'arcsin(θ)'],
    ['integrate(√(4 - θ^2), θ)', '1/2 * θ * sqrt(4 - θ^2) + 2arcsin(1/2 * θ)'],
    ['integrate(exp(θ) * sin(θ), θ)', '1/2 * (-cos(θ) + sin(θ)) * e^θ'],
    // The partial fractions rebuild a polynomial from its coefficients.
    [
      'integrate(1 / (θ^3 - 1), θ)',
      '1/3 * ln(|θ - 1|) - sqrt(3)/3 * arctan(sqrt(3)/3 * (2 * θ + 1)) - 1/6 * ln(|θ^2 + θ + 1|)',
    ],
  ])('an integral: %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a polynomial quotient', () => {
    expect(run('polynomialQuotient(θ^3 - 1, θ - 1, θ)')).toBe('θ^2 + θ + 1');
  });

  test.each([
    ['sum(1 / (κ * (κ + 1)), (κ, 1, ∞))', '1'],
    ['sum(1 / κ - 1 / (κ + 1), (κ, 1, n))', '1 - 1 / (n + 1)'],
    ['sum(1 / (κ + 1)^2, (κ, 0, ∞))', 'pi^2 / 6'],
    ['product(1 - 1 / κ^2, (κ, 2, ∞))', '1/2'],
    ['product(1 - 1 / κ^2, (κ, 2, n))', '(n + 1) / (2n)'],
    ['product((κ + 1) / κ, (κ, 1, n))', 'n + 1'],
    ['product(1 - 1 / (2κ)^2, (κ, 1, ∞))', '2 / pi'],
  ])('a sum or a product with a closed form: %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test.each([
    ['contourIntegrate(1 / ζ, ζ, circleContour(0, 1))', '2i * pi'],
    ['contourIntegrate(cot(ζ), ζ, circleContour(0, 1))', '2i * pi'],
  ])('a contour integral: %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });
});
