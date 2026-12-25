import { ComputeEngine } from '../../../../src/compute-engine';
import type { ExpressionInput } from '../../../../src/compute-engine/global-types';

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

  test('the witness stays unevaluated: the sign of c is not known', () => {
    expect(antiderivative(quadratics[0][1])).toBeNull();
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

// ∫ sin/cos of a quadratic with a linear or constant term: complete the
// square, a·x² + b·x + c = a·(x − q)² + r, and write the result with
// FresnelS and FresnelC of √(2|a|/π)·(x − q).
describe('∫ sin/cos of a quadratic by completing the square', () => {
  const X2: ExpressionInput = ['Power', 'x', 2];
  const engine = new ComputeEngine();
  engine.declare('k', 'real');
  engine.assume(engine.box(['Greater', 'k', 0]));

  const cases: [string, ExpressionInput][] = [
    ['cos(3x² + x)', ['Cos', ['Add', ['Multiply', 3, X2], 'x']]],
    ['sin(3x² + x)', ['Sin', ['Add', ['Multiply', 3, X2], 'x']]],
    ['sin(x² + 1)', ['Sin', ['Add', X2, 1]]],
    ['sin(-2x²)', ['Sin', ['Multiply', -2, X2]]],
    [
      'cos(-x² + 2x + 1)',
      ['Cos', ['Add', ['Negate', X2], ['Multiply', 2, 'x'], 1]],
    ],
    [
      'sin(-x²/2 - x + 3)',
      [
        'Sin',
        ['Add', ['Multiply', ['Rational', -1, 2], X2], ['Negate', 'x'], 3],
      ],
    ],
    ['sin(k x² + x), k > 0', ['Sin', ['Add', ['Multiply', 'k', X2], 'x']]],
    [
      'cos(-x²/(2s²) + x)',
      [
        'Cos',
        [
          'Add',
          ['Multiply', ['Divide', -1, ['Multiply', 2, ['Power', 's', 2]]], X2],
          'x',
        ],
      ],
    ],
  ];

  // Compare with a central difference of F, independent of `D`.
  test.each(cases)('∫ %s dx is a Fresnel form', (_, integrand) => {
    const F = engine.box(['Integrate', integrand, 'x']).evaluate();
    expect(F.has('Integrate')).toBe(false);
    expect(F.has('FresnelS') || F.has('FresnelC')).toBe(true);
    const f = engine.box(integrand);
    const h = 1e-5;
    for (const x of POINTS) {
      const at = (t: number) => F.subs({ x: t, k: 0.8, s: 1.3 }).N().re;
      const slope = (at(x + h) - at(x - h)) / (2 * h);
      const value = f.subs({ x, k: 0.8, s: 1.3 }).N().re;
      expect(Math.abs(slope - value)).toBeLessThan(1e-7);
    }
  });

  test('an exact phase stays exact', () => {
    // r = √2 − 1/4 must not be folded to a machine number.
    const F = engine
      .box(['Integrate', ['Sin', ['Add', X2, 'x', ['Sqrt', 2]]], 'x'])
      .evaluate();
    expect(JSON.stringify(F.json)).toContain('["Sqrt",2]]');
    expect(JSON.stringify(F.json)).not.toContain('"num"');
  });

  test.each(['PositiveInfinity', 'NegativeInfinity'])(
    'an infinite leading coefficient (%s) has no Fresnel form',
    (inf) => {
      const F = engine
        .box(['Integrate', ['Cos', ['Multiply', inf, X2]], 'x'])
        .evaluate();
      expect(F.has('FresnelC')).toBe(false);
      expect(F.isSame(0)).toBe(false);
    }
  );

  // The substitution u = ∞·x² divides by ∞·x: its result was 0.
  test.each(['Sin', 'Cos', 'Tan', 'Sinh'])(
    'no substitution with an infinite derivative: ∫ %s(∞·x²) dx',
    (f) => {
      const integrand = [f, ['Multiply', 'PositiveInfinity', X2]];
      const F = engine.box(['Integrate', integrand, 'x']).evaluate();
      expect(F.operator).toBe('Integrate');
      const definite = engine
        .box(['Integrate', integrand, ['Limits', 'x', 1, 2]])
        .evaluate();
      expect(definite.operator).toBe('Integrate');
    }
  );

  test('a bare symbolic leading coefficient stays unevaluated', () => {
    const F = engine
      .box(['Integrate', ['Sin', ['Add', ['Multiply', 'c', X2], 'x']], 'x'])
      .evaluate();
    expect(F.has('Integrate')).toBe(true);
  });
});
