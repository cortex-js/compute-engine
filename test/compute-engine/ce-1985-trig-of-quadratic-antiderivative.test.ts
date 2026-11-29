import { ComputeEngine } from '../../src/compute-engine';
import type { ExpressionInput } from '../../src/compute-engine/global-types';

// CE-1985: the linear substitution of `∫ f(u) dx` skipped a product term of
// `u` that was not of the form `c·x` (`c·x²`), so it read a quadratic as
// linear and divided by the `x` coefficient: `∫ sin(c x² + b x + a) dx` gave
// `−cos(c x² + b x + a)/b`.

const ce = new ComputeEngine();

const POINTS = [-1.3, -0.4, 0.2, 0.7, 1.9];
const VALUES = { a: 0.3, b: 1.7, c: -0.6 };

/** The antiderivative, or null when the integral stays unevaluated. */
function antiderivative(integrand: ExpressionInput) {
  const result = ce.box(['Integrate', integrand, 'x']).evaluate();
  return result.has('Integrate') ? null : result;
}

/** The derivative of `F` agrees with `integrand` at each sample point. */
function expectDerivative(
  F: NonNullable<ReturnType<typeof antiderivative>>,
  integrand: ExpressionInput
) {
  const dF = ce.box(['D', F, 'x']).evaluate();
  const f = ce.box(integrand);
  for (const x of POINTS) {
    const subs = { ...VALUES, x };
    const lhs = dF.subs(subs).N().re;
    const rhs = f.subs(subs).N().re;
    expect(Math.abs(lhs - rhs)).toBeLessThan(1e-9);
  }
}

describe('CE-1985: ∫ sin/cos of a quadratic is not integrated as linear', () => {
  const quadratics: [string, ExpressionInput][] = [
    [
      'sin(a + b x + c x²)',
      [
        'Sin',
        [
          'Add',
          'a',
          ['Multiply', 'b', 'x'],
          ['Multiply', 'c', ['Power', 'x', 2]],
        ],
      ],
    ],
    [
      'cos(a + b x + c x²)',
      [
        'Cos',
        [
          'Add',
          'a',
          ['Multiply', 'b', 'x'],
          ['Multiply', 'c', ['Power', 'x', 2]],
        ],
      ],
    ],
    ['cos(3x² + x)', ['Cos', ['Add', ['Multiply', 3, ['Power', 'x', 2]], 'x']]],
    [
      'sin(b x + c x²)',
      [
        'Sin',
        ['Add', ['Multiply', 'b', 'x'], ['Multiply', 'c', ['Power', 'x', 2]]],
      ],
    ],
    [
      'sin(x·sin(x) + x)',
      ['Sin', ['Add', ['Multiply', 'x', ['Sin', 'x']], 'x']],
    ],
  ];

  test.each(quadratics)('∫ %s dx is correct or unevaluated', (_, integrand) => {
    const F = antiderivative(integrand);
    if (F !== null) expectDerivative(F, integrand);
  });

  test('the witness stays unevaluated', () => {
    expect(antiderivative(quadratics[0][1])).toBeNull();
    expect(antiderivative(quadratics[2][1])).toBeNull();
  });

  test('∫ sin(x²) dx keeps its FresnelS form', () => {
    const integrand: ExpressionInput = ['Sin', ['Power', 'x', 2]];
    const F = antiderivative(integrand);
    expect(F).not.toBeNull();
    expect(F!.has('FresnelS')).toBe(true);
    expectDerivative(F!, integrand);
  });

  const linears: [string, ExpressionInput][] = [
    ['sin(2x + 1)', ['Sin', ['Add', ['Multiply', 2, 'x'], 1]]],
    [
      'cos(a x + b x + 1)',
      ['Cos', ['Add', ['Multiply', 'a', 'x'], ['Multiply', 'b', 'x'], 1]],
    ],
    ['sin(b x + a)', ['Sin', ['Add', ['Multiply', 'b', 'x'], 'a']]],
  ];

  test.each(linears)('∫ %s dx keeps its closed form', (_, integrand) => {
    const F = antiderivative(integrand);
    expect(F).not.toBeNull();
    expectDerivative(F!, integrand);
  });
});
