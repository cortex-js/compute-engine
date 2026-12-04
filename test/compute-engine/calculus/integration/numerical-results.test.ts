import { engine } from '../../../utils';

function N(expr: string): number {
  const result = engine.parse(expr).N();
  if (result.operator === 'Measurement') return result.op1.re;
  return result.re;
}

/** These apply a numerical approximation. These could potentially be functions that do not have a symbolic form. */
describe('NUMERICAL INTEGRATION', () => {
  test('basic', () =>
    expect(Math.round(10 * N('\\int^2_0\\frac{3x}{5}dx'))).toEqual(12));

  test('Stretched precision loss', () => {
    // Stretching precision loss. Actual value: 0.210803
    expect(
      N(
        `\\int_0^1 \\sech^2 (10(x − 0.2)) + \\sech^4 (100(x − 0.4)) + \\sech^6 (1000(x − 0.6)) dx`
      )
    ).toBeCloseTo(0.2, 1);

    // Mathematica returns 2979.60, but with warnings about failure to converge.
    // expect(
    //   parse(`\\int_0^8 (e^x - \\mathrm{floor}(e^x)\\sin(x+e^x)) dx`).N().re! /
    //     10000
    // ).toBeCloseTo(0.3, 1);
  });

  test('Stretched precision loss with limits', () => {
    // Correct value: 0.6366197723675813430755350534900574481378385829618257949906693762
    const result = N(`\\int_0^1 \\sin(\\pi x) dx`);
    expect(result > 0.6 && result < 0.7).toBe(true);
  });

  it('should compute the numerical approximation of a trig function', () => {
    const result = N('\\int_0^1 \\sin x dx');

    expect(Math.round(result * 100)).toMatchInlineSnapshot(`46`);
  });

  // ROADMAP B3: conditionally-convergent oscillatory improper integrals.
  // Monte-Carlo importance sampling gave garbage here (e.g. ∫₀^∞ sin(x²) was
  // −0.36 ± 0.53); a dedicated lobe-integration + ε-acceleration quadrature now
  // handles them deterministically to ~1e-8. (`toBeCloseTo(v, 6)` ⟹ |Δ|<5e-7.)
  describe('oscillatory improper integrals', () => {
    test('∫₀^∞ sin(x)/x = π/2 (Dirichlet)', () =>
      expect(N('\\int_0^{\\infty} \\frac{\\sin x}{x} dx')).toBeCloseTo(
        Math.PI / 2,
        6
      ));

    test('∫₀^∞ sin(x²) = √(π/8) (Fresnel)', () =>
      expect(N('\\int_0^{\\infty} \\sin(x^2) dx')).toBeCloseTo(
        Math.sqrt(Math.PI / 8),
        6
      ));

    test('∫₀^∞ cos(x²) = √(π/8) (Fresnel)', () =>
      expect(N('\\int_0^{\\infty} \\cos(x^2) dx')).toBeCloseTo(
        Math.sqrt(Math.PI / 8),
        6
      ));

    test('∫₀^∞ sin(2x)/x = π/2', () =>
      expect(N('\\int_0^{\\infty} \\frac{\\sin(2x)}{x} dx')).toBeCloseTo(
        Math.PI / 2,
        6
      ));

    test('∫₀^∞ e^{-x} sin(x) = 1/2 (decaying oscillator, exact)', () =>
      expect(N('\\int_0^{\\infty} e^{-x} \\sin x dx')).toBeCloseTo(0.5, 6));

    test('∫₀^∞ cos(x)/(1+x²) = π/(2e)', () =>
      expect(N('\\int_0^{\\infty} \\frac{\\cos x}{1+x^2} dx')).toBeCloseTo(
        Math.PI / (2 * Math.E),
        6
      ));
  });
});

// Regression (Tycho #28): a doubly-infinite integral of an odd integrand used
// to numericize to a clean scalar 0 because a single symmetric transform makes
// the Gauss and Kronrod sums cancel to exactly 0 on the first panel, reporting
// a spurious {estimate: 0, error: 0, converged: true}. The doubly-infinite case
// is now split at 0 so a divergent half is detected (non-converged → Monte
// Carlo → Measurement with a large error bar), never a bare 0.
describe('DOUBLY-INFINITE NUMERIC INTEGRATION (Tycho #28)', () => {
  test('divergent ∫_{−∞}^∞ x dx does not numericize to a clean scalar 0', () => {
    const r = engine.parse('\\int_{-\\infty}^\\infty x dx').N();
    // Not a bare 0 scalar: either a Measurement (large error) or inert/symbolic.
    expect(r.isSame(0)).toBe(false);
  });

  test('convergent odd ∫_{−∞}^∞ x·e^(−x²) dx ≈ 0', () =>
    expect(N('\\int_{-\\infty}^\\infty x e^{-x^2} dx')).toBeCloseTo(0, 6));

  test('convergent ∫_{−∞}^∞ e^(−x²) dx ≈ √π', () =>
    expect(N('\\int_{-\\infty}^\\infty e^{-x^2} dx')).toBeCloseTo(
      Math.sqrt(Math.PI),
      6
    ));
});

describe('DIVERGENT NUMERIC INTEGRAL AT A SINGULAR BOUND (CE-185.4)', () => {
  test.each(['t^{-100}', 't^{-300}'])(
    '\\int_0^1 %s dt is +oo, not a Measurement with a NaN error',
    (f) => {
      const r = engine.parse(`\\int_0^1 ${f} dt`).N();
      expect(r.operator).not.toBe('Measurement');
      expect(r.isSame(engine.PositiveInfinity)).toBe(true);
    }
  );
});
