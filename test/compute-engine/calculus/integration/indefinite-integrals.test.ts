import { engine } from '../../../utils.js';
import { ComputeEngine, isFunction } from '../../../../src/compute-engine.js';
import { antiderivativeStats } from '../../../../src/compute-engine/symbolic/antiderivative.js';

function evaluate(expr: string): string {
  return engine.parse(expr).evaluate().toString();
}

describe('INDEFINITE INTEGRATION', () => {
  test('basic integration', () =>
    expect(evaluate('\\int x^2 dx')).toMatchInlineSnapshot(`1/3 * x^3`));

  test('power', () =>
    expect(evaluate('\\int x^n dx')).toMatchInlineSnapshot(
      `x^(n + 1) / (n + 1)`
    ));

  test('sin', () =>
    expect(evaluate('\\int \\sin x dx')).toMatchInlineSnapshot(`-cos(x)`));

  test('exp', () =>
    expect(evaluate('\\int e^x dx')).toMatchInlineSnapshot(`e^x`));

  test('ln', () =>
    expect(evaluate('\\int \\ln x dx')).toMatchInlineSnapshot(
      `-x + x * ln(x)`
    ));

  // `h` and `g` are never assigned in this file: the shared engine assigns
  // `f := x ↦ x³` in an earlier test, and since a declared function is
  // inlined, an integral of `f(x)` is computed, not kept symbolic.
  test('sum', () =>
    expect(evaluate('\\int h(x) + g(x) dx')).toMatchInlineSnapshot(
      `int(h(x) dx) + int(g(x) dx)`
    ));

  // The canonical order of two calls typed as scalars is the descending
  // order of their operators (`order()`, `boxed-expression/order.ts`), as
  // for `f(x) g(x)` outside the integral: `x`, the variable of the
  // integral, takes one scalar value at a time.
  test('product', () =>
    expect(evaluate('\\int f(x) g(x) dx')).toMatchInlineSnapshot(
      `int(g(x) * f(x) dx)`
    ));

  // CE-1286: integration by parts took `u = g(x)` and differentiated it to
  // `g'(x)`, `g''(x)`, ... until the step budget of the antiderivative was
  // spent (about 1.5 s). The step count is checked, not the time.
  test.each(['x^2 g(x)', 'x^3 g(x)', 'e^x g(x)', "x^2 g'(x)"])(
    '∫ %s dx stays unevaluated without spending the step budget',
    (integrand) => {
      // The statistics are shared: reset them, so that the test fails if the
      // evaluation does not reach the antiderivative.
      antiderivativeStats.steps = -1;
      const F = engine.parse(`\\int ${integrand}\\,dx`).evaluate();
      expect(F.operator).toBe('Integrate');
      expect(antiderivativeStats.spent).toBe(false);
      expect(antiderivativeStats.steps).toBeGreaterThanOrEqual(0);
      expect(antiderivativeStats.steps).toBeLessThan(1_000);
    }
  );

  test('∫ g′(x)·g(x) dx still uses the substitution u = g(x)', () =>
    expect(evaluate("\\int g'(x) g(x) dx")).toMatchInlineSnapshot(
      `1/2 * g(x)^2`
    ));

  test('product with constants', () =>
    expect(evaluate('\\int 2\\pi h(x) dx')).toMatchInlineSnapshot(
      `2pi * int(h(x) dx)`
    ));

  // Additional edge cases
  test('cos', () =>
    expect(evaluate('\\int \\cos x dx')).toMatchInlineSnapshot(`sin(x)`));

  test('constant', () =>
    expect(evaluate('\\int 5 dx')).toMatchInlineSnapshot(`5x`));

  test('linear function', () =>
    expect(evaluate('\\int x dx')).toMatchInlineSnapshot(`1/2 * x^2`));

  test('polynomial (simple)', () =>
    expect(evaluate('\\int (x^3 + x^2 + x) dx')).toMatchInlineSnapshot(
      `1/4 * x^4 + 1/3 * x^3 + 1/2 * x^2`
    ));

  test('1/x (reciprocal)', () =>
    expect(evaluate('\\int \\frac{1}{x} dx')).toMatchInlineSnapshot(`ln(|x|)`));

  test('x^{-1} (negative one power)', () =>
    expect(evaluate('\\int x^{-1} dx')).toMatchInlineSnapshot(`ln(|x|)`));

  test('linear function with coefficient', () =>
    expect(evaluate('\\int 3x dx')).toMatchInlineSnapshot(`3/2 * x^2`));

  // Absolute value: ∫|ax+b| dx = (ax+b)|ax+b|/(2a), valid for all x.
  test('|x|', () =>
    expect(evaluate('\\int |x| dx')).toMatchInlineSnapshot(`1/2 * x * |x|`));

  test('|2x+1| (linear argument)', () =>
    expect(evaluate('\\int |2x+1| dx')).toMatchInlineSnapshot(
      `1/4 * (2x + 1) * |2x + 1|`
    ));

  test('exponential base a', () =>
    expect(evaluate('\\int 2^x dx')).toMatchInlineSnapshot(`2^x / ln(2)`));

  // Trig squared integrals
  test('sec^2(x)', () =>
    expect(evaluate('\\int \\sec^2 x dx')).toMatchInlineSnapshot(`tan(x)`));

  test('csc^2(x)', () =>
    expect(evaluate('\\int \\csc^2 x dx')).toMatchInlineSnapshot(`-cot(x)`));

  // Regression: ∫sin²x had a sign bug (returned the cos² antiderivative
  // x/2 + sin(2x)/4); both rules also dropped the 1/a factor and the phase b.
  test('sin^2(x) → x/2 − sin(2x)/4 (was wrong: +sin(2x)/4)', () =>
    expect(evaluate('\\int \\sin^2 x dx')).toMatchInlineSnapshot(
      `1/2 * x - 1/4 * sin(2x)`
    ));
  test('cos^2(x) → x/2 + sin(2x)/4', () =>
    expect(evaluate('\\int \\cos^2 x dx')).toMatchInlineSnapshot(
      `1/2 * x + 1/4 * sin(2x)`
    ));
  test('sin^2(2x) → x/2 − sin(4x)/8 (1/a factor)', () =>
    expect(evaluate('\\int \\sin^2(2x) dx')).toMatchInlineSnapshot(
      `1/2 * x - 1/8 * sin(4x)`
    ));
  test('sin^2(x+1) → x/2 − sin(2x+2)/4 (phase b retained)', () =>
    expect(evaluate('\\int \\sin^2(x+1) dx')).toMatchInlineSnapshot(
      `1/2 * x - 1/4 * sin(2x + 2)`
    ));

  // Inverse trig producing integrals
  test('1/(1+x^2) -> arctan', () =>
    expect(evaluate('\\int \\frac{1}{1+x^2} dx')).toMatchInlineSnapshot(
      `arctan(x)`
    ));

  test('1/sqrt(1-x^2) -> arcsin', () =>
    expect(evaluate('\\int \\frac{1}{\\sqrt{1-x^2}} dx')).toMatchInlineSnapshot(
      `arcsin(x)`
    ));

  // Inverse hyperbolic producing integrals
  test('1/sqrt(x^2+1) -> arsinh', () =>
    expect(evaluate('\\int \\frac{1}{\\sqrt{x^2+1}} dx')).toMatchInlineSnapshot(
      `arsinh(x)`
    ));

  // Not arcosh(x): its slope is the negative of the integrand for x < -1
  // (CE-2976)
  test('1/sqrt(x^2-1) -> ln(x + sqrt(x^2-1))', () =>
    expect(evaluate('\\int \\frac{1}{\\sqrt{x^2-1}} dx')).toMatchInlineSnapshot(
      `ln(x + sqrt(x^2 - 1))`
    ));

  test('1/(x*sqrt(x^2-1)) on both real intervals', () => {
    const F = engine.parse('\\int \\frac{1}{x\\sqrt{x^2-1}} dx').evaluate();
    expect(F.has('Integrate')).toBe(false);
    const dF = engine.expr(['D', F, 'x']).evaluate();
    for (const x of [2, -2]) {
      const expected = 1 / (x * Math.sqrt(x * x - 1));
      expect(dF.subs({ x }).N().re).toBeCloseTo(expected, 10);
    }
  });

  // Trigonometric substitution tests
  test('sqrt(1-x^2) (trig substitution)', () =>
    expect(evaluate('\\int \\sqrt{1-x^2} dx')).toMatchInlineSnapshot(
      `1/2 * (x * sqrt(1 - x^2) + arcsin(x))`
    ));

  test('sqrt(1+x^2) (trig substitution)', () =>
    expect(evaluate('\\int \\sqrt{1+x^2} dx')).toMatchInlineSnapshot(
      `1/2 * (x * sqrt(x^2 + 1) + arsinh(x))`
    ));

  test('sqrt(x^2-1) (trig substitution)', () =>
    expect(evaluate('\\int \\sqrt{x^2-1} dx')).toMatchInlineSnapshot(
      `1/2 * x * sqrt(x^2 - 1) - 1/2 * ln(x + sqrt(x^2 - 1))`
    ));

  test('sqrt(4-x^2) (trig substitution with a=2)', () =>
    expect(evaluate('\\int \\sqrt{4-x^2} dx')).toMatchInlineSnapshot(
      `1/2 * x * sqrt(4 - x^2) + 2arcsin(1/2 * x)`
    ));

  test('sqrt(9-x^2) (trig substitution with a=3)', () =>
    expect(evaluate('\\int \\sqrt{9-x^2} dx')).toMatchInlineSnapshot(
      `1/2 * x * sqrt(9 - x^2) + 9/2 * arcsin(1/3 * x)`
    ));

  test('sqrt(x^2+4) (trig substitution with a=2)', () =>
    expect(evaluate('\\int \\sqrt{x^2+4} dx')).toMatchInlineSnapshot(
      `1/2 * x * sqrt(x^2 + 4) + 2arsinh(1/2 * x)`
    ));

  test('sqrt(x^2-4) (trig substitution with a=2)', () =>
    expect(evaluate('\\int \\sqrt{x^2-4} dx')).toMatchInlineSnapshot(
      `1/2 * x * sqrt(x^2 - 4) - 2ln(x + sqrt(x^2 - 4))`
    ));

  // Integration by parts tests
  test('x*e^x (integration by parts)', () =>
    expect(evaluate('\\int x e^x dx')).toMatchInlineSnapshot(`x * e^x - e^x`));

  test('x*sin(x) (integration by parts)', () =>
    expect(evaluate('\\int x \\sin x dx')).toMatchInlineSnapshot(
      `-x * cos(x) + sin(x)`
    ));

  test('x*cos(x) (integration by parts)', () =>
    expect(evaluate('\\int x \\cos x dx')).toMatchInlineSnapshot(
      `x * sin(x) + cos(x)`
    ));

  test('ln(x) (integration by parts with dv=1)', () =>
    expect(evaluate('\\int \\ln x dx')).toMatchInlineSnapshot(
      `-x + x * ln(x)`
    ));

  // Cyclic integration patterns (e^x with trig)
  test('e^x*sin(x) (cyclic integration)', () =>
    expect(evaluate('\\int e^x \\sin x dx')).toMatchInlineSnapshot(
      `1/2 * (-cos(x) + sin(x)) * e^x`
    ));

  test('e^x*cos(x) (cyclic integration)', () =>
    expect(evaluate('\\int e^x \\cos x dx')).toMatchInlineSnapshot(
      `1/2 * (sin(x) + cos(x)) * e^x`
    ));

  test('e^x*sin(2x) (cyclic with linear argument)', () =>
    expect(evaluate('\\int e^x \\sin(2x) dx')).toMatchInlineSnapshot(
      `-2/5 * cos(2x) * e^x + 1/5 * sin(2x) * e^x`
    ));

  test('e^x*cos(2x) (cyclic with linear argument)', () =>
    expect(evaluate('\\int e^x \\cos(2x) dx')).toMatchInlineSnapshot(
      `1/5 * cos(2x) * e^x + 2/5 * sin(2x) * e^x`
    ));

  // Polynomial × eˣ × trig: by-parts composed with the cyclic solver, solved
  // in closed form with exact rational coefficients (ROADMAP B2 leftover).
  test('x*e^x*sin(x) (poly × eˣ × trig)', () =>
    expect(evaluate('\\int x e^x \\sin(x) dx')).toMatchInlineSnapshot(
      `-1/2 * x * cos(x) * e^x + 1/2 * x * sin(x) * e^x + 1/2 * cos(x) * e^x`
    ));

  test('x*e^x*cos(x) (poly × eˣ × trig)', () =>
    expect(evaluate('\\int x e^x \\cos(x) dx')).toMatchInlineSnapshot(
      `1/2 * x * sin(x) * e^x + 1/2 * x * cos(x) * e^x - 1/2 * sin(x) * e^x`
    ));

  test('x²*e^x*sin(x) (degree-2 poly × eˣ × trig)', () =>
    expect(evaluate('\\int x^2 e^x \\sin(x) dx')).toMatchInlineSnapshot(
      `-1/2 * cos(x) * x^2 * e^x + 1/2 * sin(x) * x^2 * e^x + x * cos(x) * e^x - 1/2 * sin(x) * e^x - 1/2 * cos(x) * e^x`
    ));

  test('x*e^x*sin(2x) (poly × eˣ × trig, frequency 2)', () =>
    expect(evaluate('\\int x e^x \\sin(2x) dx')).toMatchInlineSnapshot(
      `-2/5 * x * cos(2x) * e^x + 1/5 * x * sin(2x) * e^x + 3/25 * sin(2x) * e^x + 4/25 * cos(2x) * e^x`
    ));

  // Additional integration patterns from TODO.md
  test('x^2*e^x (integration by parts twice)', () =>
    expect(evaluate('\\int x^2 e^x dx')).toMatchInlineSnapshot(
      `x^2 * e^x - 2x * e^x + 2e^x`
    ));

  test('x*ln(x) (integration by parts)', () =>
    expect(evaluate('\\int x \\ln(x) dx')).toMatchInlineSnapshot(
      `-1/4 * x^2 + 1/2 * ln(x) * x^2`
    ));

  // A power of the variable is taken as `u` only when its exponent is a
  // positive integer: differentiating any other power gives a power of the
  // same kind, and the integral that is left is the one that was asked with
  // the exponent lowered by one. Each of these has no elementary closed form
  // and must come back unevaluated, promptly. Before the guard the recursion
  // ran to its frame cap with a full rule search at every level, and the
  // first three did not finish in ten seconds. The time limit is what
  // fails the test on a regression, where there would otherwise be a hang.
  test.each([
    ['x^n e^x, symbolic exponent', '\\int x^n e^x dx'],
    ['x^n sin(x), symbolic exponent', '\\int x^n \\sin(x) dx'],
    ['the chi-squared upper tail', '\\int_{x}^{\\infty} e^{-y/2} y^{k/2-1} dy'],
    ['sqrt(x) e^x, fractional exponent', '\\int \\sqrt{x} e^x dx'],
    ['e^x / x^2, negative exponent', '\\int \\frac{e^x}{x^2} dx'],
    ['(2x+1)^n e^x, a power of a linear base', '\\int (2x+1)^n e^x dx'],
  ])(
    '%s stays unevaluated and returns promptly',
    (_label, latex) => {
      const ce = new ComputeEngine();
      const result = ce.withTimeLimit({ ms: 10000 }, () =>
        ce.parse(latex).evaluate()
      );
      expect(result.operator).toBe('Integrate');
      expect(result.isValid).toBe(true);
    },
    // Above the engine's own limit, so that limit is the one that reports.
    15000
  );

  test.each([
    ['nth root of x times e^x', '\\int \\sqrt[n]{x} e^x dx'],
    ['nth root of x times sin(x)', '\\int \\sqrt[n]{x} \\sin(x) dx'],
  ])(
    '%s is not half resolved',
    (_label, latex) => {
      // Integration by parts once, with the root as `u`, left a product term
      // beside an integral that is no easier: `e^x·ⁿ√x − (1/n)·∫ e^x·x^(1/n−1)`.
      const ce = new ComputeEngine();
      const result = ce.withTimeLimit({ ms: 10000 }, () =>
        ce.parse(latex).evaluate()
      );
      expect(result.operator).toBe('Integrate');
    },
    15000
  );

  test('a power of a linear base with a positive integer exponent still integrates', () =>
    expect(evaluate('\\int (2x+1)^2 e^x dx')).not.toMatch(/int/));

  test('sec(x) (basic)', () =>
    expect(evaluate('\\int \\sec x dx')).toMatchInlineSnapshot(
      `ln(|tan(x) + sec(x)|)`
    ));

  test('csc(x) (basic)', () =>
    expect(evaluate('\\int \\csc x dx')).toMatchInlineSnapshot(
      `-ln(|csc(x) + cot(x)|)`
    ));

  // U-substitution tests (chain rule recognition)
  test('sin(x^2)*2x (u-substitution)', () =>
    expect(evaluate('\\int \\sin(x^2) \\cdot 2x dx')).toMatchInlineSnapshot(
      `-cos(x^2)`
    ));

  test('e^(x^2)*x (u-substitution with constant factor)', () =>
    expect(evaluate('\\int e^{x^2} x dx')).toMatchInlineSnapshot(
      `1/2 * e^(x^2)`
    ));

  test('cos(x^2)*x (u-substitution with constant factor)', () =>
    expect(evaluate('\\int \\cos(x^2) x dx')).toMatchInlineSnapshot(
      `1/2 * sin(x^2)`
    ));

  test('cos(3x) (linear substitution)', () =>
    expect(evaluate('\\int \\cos(3x) dx')).toMatchInlineSnapshot(
      `1/3 * sin(3x)`
    ));

  test('e^(2x) (linear substitution)', () =>
    expect(evaluate('\\int e^{2x} dx')).toMatchInlineSnapshot(`1/2 * e^(2x)`));

  // Partial fraction tests
  test('1/(x-1) (simple linear denominator)', () =>
    expect(evaluate('\\int \\frac{1}{x-1} dx')).toMatchInlineSnapshot(
      `ln(|x - 1|)`
    ));

  test('1/(x^2-1) (partial fractions)', () =>
    expect(evaluate('\\int \\frac{1}{x^2-1} dx')).toMatchInlineSnapshot(
      `-1/2 * ln(|x + 1|) + 1/2 * ln(|x - 1|)`
    ));

  test('1/(x^2-4) (partial fractions)', () =>
    expect(evaluate('\\int \\frac{1}{x^2-4} dx')).toMatchInlineSnapshot(
      `-1/4 * ln(|x + 2|) + 1/4 * ln(|x - 2|)`
    ));

  test('1/(x^2+3x+2) (partial fractions)', () =>
    expect(evaluate('\\int \\frac{1}{x^2+3x+2} dx')).toMatchInlineSnapshot(
      `ln(|x + 1| / |x + 2|)`
    ));

  // Test common factor cancellation before integration
  test('(x+1)/(x^2+3x+2) (factor cancellation)', () =>
    expect(evaluate('\\int \\frac{x+1}{x^2+3x+2} dx')).toMatchInlineSnapshot(
      `ln(|x + 2|)`
    ));

  // Repeated linear roots
  test('1/(x-1)^2 (repeated linear root)', () =>
    expect(evaluate('\\int \\frac{1}{(x-1)^2} dx')).toMatchInlineSnapshot(
      `-1 / (x - 1)`
    ));

  test('1/(x-1)^3 (higher power repeated)', () =>
    expect(evaluate('\\int \\frac{1}{(x-1)^3} dx')).toMatchInlineSnapshot(
      `-1 / (2(x - 1)^2)`
    ));

  // Derivative pattern recognition (u-substitution)
  test('x/(x^2+1) (derivative pattern)', () =>
    expect(evaluate('\\int \\frac{x}{x^2+1} dx')).toMatchInlineSnapshot(
      `1/2 * ln(|x^2 + 1|)`
    ));

  // Special u-substitution: 1/(x·ln(x)) -> ln(ln(x))
  test('1/(x*ln(x)) (u-substitution)', () =>
    expect(evaluate('\\int \\frac{1}{x\\ln x} dx')).toMatchInlineSnapshot(
      `ln(|ln(x)|)`
    ));

  // Variant with constant: c/(x·ln(x)) -> c·ln(ln(x))
  test('3/(x*ln(x)) (u-substitution with constant)', () =>
    expect(evaluate('\\int \\frac{3}{x\\ln x} dx')).toMatchInlineSnapshot(
      `3ln(|ln(x)|)`
    ));

  test('(2x+1)/(x^2+x+1) (derivative pattern)', () =>
    expect(evaluate('\\int \\frac{2x+1}{x^2+x+1} dx')).toMatchInlineSnapshot(
      `ln(|x^2 + x + 1|)`
    ));

  // Completing the square (irreducible quadratics)
  test('1/(x^2+2x+2) (completing square)', () =>
    expect(evaluate('\\int \\frac{1}{x^2+2x+2} dx')).toMatchInlineSnapshot(
      `arctan(x + 1)`
    ));

  test('1/(x^2+x+1) (completing square)', () =>
    expect(evaluate('\\int \\frac{1}{x^2+x+1} dx')).toMatchInlineSnapshot(
      `2sqrt(3)/3 * arctan(sqrt(3)/3 * (2x + 1))`
    ));

  // Irreducible quadratic powers (reduction formula)
  test('1/(x^2+1)^2 (quadratic power)', () =>
    expect(evaluate('\\int \\frac{1}{(x^2+1)^2} dx')).toMatchInlineSnapshot(
      `x / (2(x^2 + 1)) + 1/2 * arctan(x)`
    ));

  // Mixed partial fractions (linear + irreducible quadratic)
  test('1/((x-1)(x^2+1)) (mixed partial fractions)', () =>
    expect(evaluate('\\int \\frac{1}{(x-1)(x^2+1)} dx')).toMatchInlineSnapshot(
      `-1/2 * arctan(x) - 1/4 * ln(|x^2 + 1|) + 1/2 * ln(|x - 1|)`
    ));

  // Polynomial division before integration
  test('x^2/(x^2+1) (polynomial division)', () =>
    expect(evaluate('\\int \\frac{x^2}{x^2+1} dx')).toMatchInlineSnapshot(
      `x - arctan(x)`
    ));

  test('x^3/(x+1) (polynomial division)', () =>
    expect(evaluate('\\int \\frac{x^3}{x+1} dx')).toMatchInlineSnapshot(
      `1/3 * x^3 - 1/2 * x^2 + x - ln(|x + 1|)`
    ));

  // Rational integrands with repeated linear/irreducible-quadratic factors,
  // closed via full partial-fraction decomposition (exact bigint solve).
  // ∫(1+x²+x³)/((x−1)x(1+x²)²(1+x+x²)) previously returned a WRONG 0; the
  // others returned an inert integral. Verify D(F) = integrand numerically.
  describe('repeated-factor rational integration', () => {
    const verify = (latex: string) => {
      const integrand = engine.parse(latex);
      const F = engine.expr(['Integrate', integrand, 'x']).evaluate();
      expect(F.has('Integrate')).toBe(false); // a closed form, not inert
      expect(F.is(0)).toBe(false); // never the spurious 0
      const dF = engine.expr(['D', F, 'x']).evaluate();
      for (const x of [0.3, 1.7, -0.6, 2.3]) {
        const a = dF.subs({ x }).N().re;
        const b = integrand.subs({ x }).N().re;
        if (a === undefined || b === undefined) continue;
        expect(a).toBeCloseTo(b, 6);
      }
    };
    test('∫1/(x²(x+1)) dx', () => verify('\\frac{1}{x^2(x+1)}'));
    test('∫1/(x(1+x²)²) dx', () => verify('\\frac{1}{x(1+x^2)^2}'));
    test('∫(1+x²+x³)/((x-1)x(1+x²)²(1+x+x²)) dx (was wrongly 0)', () =>
      verify('\\frac{1+x^2+x^3}{(x-1)x(1+x^2)^2(1+x+x^2)}'));
  });

  // ∫xᵐ·(a+bx)^p — a radical or power of a linear function (Sqrt and Power
  // forms, bare or explicit x-coefficient). Canonical √ is a `Sqrt` node, which
  // the pattern rules (matching `Power(_,1/2)`) missed, so ∫√(1+x), ∫√(2x),
  // ∫x√(1+x) were all inert.
  describe('powers and radicals of a linear function', () => {
    const verify = (latex: string) => {
      const integrand = engine.parse(latex);
      const F = engine.expr(['Integrate', integrand, 'x']).evaluate();
      expect(F.has('Integrate')).toBe(false);
      const dF = engine.expr(['D', F, 'x']).evaluate();
      for (const x of [0.21, 0.53, 1.34, 2.07]) {
        const a = dF.subs({ x }).N().re;
        const b = integrand.subs({ x }).N().re;
        if (a === undefined || b === undefined) continue;
        expect(a).toBeCloseTo(b, 6);
      }
    };
    test('∫√(1+x) dx', () => verify('\\sqrt{1+x}'));
    test('∫√(2x) dx', () => verify('\\sqrt{2x}'));
    test('∫(1+2x)^{3/2} dx', () => verify('(1+2x)^{3/2}'));
    test('∫x√(1+x) dx', () => verify('x\\sqrt{1+x}'));
    test('∫x²√(1+2x) dx', () => verify('x^2\\sqrt{1+2x}'));
  });

  // ∫c·Q′·Q^p → c·Q^{p+1}/(p+1) (reverse chain rule for a radical power of a
  // polynomial), and ∫N/(√u±√v) by conjugate rationalization. Both previously
  // inert.
  describe('radical reverse-chain and radical-sum rationalization', () => {
    const verify = (latex: string) => {
      const integrand = engine.parse(latex);
      const F = engine.expr(['Integrate', integrand, 'x']).evaluate();
      expect(F.has('Integrate')).toBe(false);
      const dF = engine.expr(['D', F, 'x']).evaluate();
      for (const x of [0.21, 0.43, 0.84, 1.27]) {
        const a = dF.subs({ x }).N().re;
        const b = integrand.subs({ x }).N().re;
        if (a === undefined || b === undefined) continue;
        expect(a).toBeCloseTo(b, 6);
      }
    };
    // reverse chain rule  ∫c·Q′·Q^p
    test('∫x√(1-x²) dx', () => verify('x\\sqrt{1-x^2}'));
    test('∫(2x+3)√(x²+3x+1) dx', () => verify('(2x+3)\\sqrt{x^2+3x+1}'));
    test('∫x²√(1-x³) dx', () => verify('x^2\\sqrt{1-x^3}'));
    // conjugate rationalization of a radical sum (k = 1)
    test('∫1/(√(1+x)+√(3+x)) dx', () =>
      verify('\\frac{1}{\\sqrt{1+x}+\\sqrt{3+x}}'));
    test('∫x/(√(1+x)+√(3+x)) dx', () =>
      verify('\\frac{x}{\\sqrt{1+x}+\\sqrt{3+x}}'));

    // Symbolic radical sum matches the closed form (no numeric verification).
    test('∫1/(√(a+bx)+√(c+bx)) dx is closed', () => {
      const F = engine
        .expr([
          'Integrate',
          engine.parse('\\frac{1}{\\sqrt{a+bx}+\\sqrt{c+bx}}'),
          'x',
        ])
        .evaluate();
      expect(F.has('Integrate')).toBe(false);
    });
  });
});

// ROADMAP B2: indefinite-integration coverage gaps.
describe('ROADMAP B2: fractional powers and exact partial-fraction coefficients', () => {
  // (a) √x and 1/√x canonicalize to Sqrt(x) and Divide(1, Sqrt(x)) — not Power
  // nodes — so the power rule never saw them and they returned unevaluated.
  test('∫√x dx = (2/3) x^(3/2)', () =>
    expect(evaluate('\\int \\sqrt{x} dx')).toMatchInlineSnapshot(
      `2/3 * x^(3/2)`
    ));

  test('∫1/√x dx = 2√x', () =>
    expect(evaluate('\\int \\frac{1}{\\sqrt{x}} dx')).toMatchInlineSnapshot(
      `2sqrt(x)`
    ));

  test('∫x^(-1/2) dx = 2√x', () =>
    expect(evaluate('\\int x^{-1/2} dx')).toMatchInlineSnapshot(`2sqrt(x)`));

  // (b) The irreducible quadratic x²−x+1 represents its −x term as Negate(x),
  // which the local quadratic/linear coefficient extractors rejected — sending
  // these to the numeric fallback, which leaked float coefficients. They now
  // take the symbolic path and return exact rationals/radicals.
  const noFloats = (s: string) => {
    // Reject any standalone decimal like 0.333… (an exact result has none).
    expect(s).not.toMatch(/\d\.\d/);
    return s;
  };

  test('∫1/(x³+1) dx is exact (no float coefficients)', () =>
    expect(
      noFloats(evaluate('\\int \\frac{1}{x^3+1} dx'))
    ).toMatchInlineSnapshot(
      `1/3 * ln(|x + 1|) + sqrt(3)/3 * arctan(sqrt(3)/3 * (2x - 1)) - 1/6 * ln(|x^2 - x + 1|)`
    ));

  test('∫1/(x²−x+1) dx is exact (irreducible quadratic with Negate term)', () =>
    expect(
      noFloats(evaluate('\\int \\frac{1}{x^2-x+1} dx'))
    ).toMatchInlineSnapshot(`2sqrt(3)/3 * arctan(sqrt(3)/3 * (2x - 1))`));

  test('∫1/(2−x) dx = −ln|2−x| (linear factor with Negate term)', () =>
    expect(evaluate('\\int \\frac{1}{2-x} dx')).toMatchInlineSnapshot(
      `-ln(|2 - x|)`
    ));

  // (c) Biquadratic denominators with no real roots (x⁴+1, …) factor into two
  // real irreducible quadratics whose coefficients are irrational (√2). The
  // rational factorizer and findUnivariateRoots both miss them, so they
  // previously fell to the numeric fallback and leaked float coefficients
  // (0.3535·arctan(1.414x±1) …). A symbolic biquadratic partial-fraction path
  // now returns the exact radical closed form.
  test('∫1/(x⁴+1) dx is exact (conjugate-quadratic factorization)', () =>
    expect(
      noFloats(evaluate('\\int \\frac{1}{x^4+1} dx'))
    ).toMatchInlineSnapshot(
      `sqrt(2)/4 * arctan(sqrt(2)/2 * (2x - sqrt(2))) + sqrt(2)/4 * arctan(sqrt(2)/2 * (2x + sqrt(2))) - sqrt(2)/8 * ln(x^2 - sqrt(2) * x + 1) + sqrt(2)/8 * ln(x^2 + sqrt(2) * x + 1)`
    ));

  test('∫x²/(x⁴+1) dx is exact (numerator with the index)', () =>
    expect(
      noFloats(evaluate('\\int \\frac{x^2}{x^4+1} dx'))
    ).toMatchInlineSnapshot(
      `sqrt(2)/4 * arctan(sqrt(2)/2 * (2x - sqrt(2))) + sqrt(2)/4 * arctan(sqrt(2)/2 * (2x + sqrt(2))) - sqrt(2)/8 * ln(x^2 + sqrt(2) * x + 1) + sqrt(2)/8 * ln(x^2 - sqrt(2) * x + 1)`
    ));

  test('∫1/(x⁴+4) dx is exact (rational quadratic factors)', () =>
    expect(
      noFloats(evaluate('\\int \\frac{1}{x^4+4} dx'))
    ).toMatchInlineSnapshot(
      `1/8 * arctan(x - 1) + 1/8 * arctan(x + 1) - 1/16 * ln(x^2 - 2x + 2) + 1/16 * ln(x^2 + 2x + 2)`
    ));

  // Real positive z-roots (Δ = p²−4q ≥ 0, p > 0): (x²+1)(x²+4). This one even
  // factors over ℚ, but the numeric fallback was still leaking float + noise.
  test('∫1/(x⁴+5x²+4) dx is exact (real z-root factorization)', () =>
    expect(
      noFloats(evaluate('\\int \\frac{1}{x^4+5x^2+4} dx'))
    ).toMatchInlineSnapshot(`-1/6 * arctan(1/2 * x) + 1/3 * arctan(x)`));

  // (d) Integration-by-parts coefficient leak: ∫x·arctan(x). The recovered
  // arctan term's coefficient leaked as a float 0.5. Root cause was the inner
  // integral ∫x²/(2(1+x²)): a constant factor inside a Multiply denominator
  // (2·(1+x²)) was not pulled out, so the quadratic/arctan rules missed and it
  // hit the numeric fallback. The Divide branch now extracts it.
  test('∫x·arctan(x) dx is exact (by-parts coefficient no longer leaks)', () =>
    expect(noFloats(evaluate('\\int x \\arctan(x) dx'))).toMatchInlineSnapshot(
      `1/2 * arctan(x) * x^2 - 1/2 * x + 1/2 * arctan(x)`
    ));

  test('∫x²/(2(1+x²)) dx is exact (constant factor in Multiply denominator)', () =>
    expect(
      noFloats(evaluate('\\int \\frac{x^2}{2(1+x^2)} dx'))
    ).toMatchInlineSnapshot(`1/2 * (x - arctan(x))`));

  test('∫1/(2(1+x²)) dx = ½arctan(x) (constant factor pulled out)', () =>
    expect(
      noFloats(evaluate('\\int \\frac{1}{2(1+x^2)} dx'))
    ).toMatchInlineSnapshot(`1/2 * arctan(x)`));

  // (e) Denominators that factor over ℚ into distinct linear + irreducible
  // quadratic factors (x⁴−1, x⁶−1, mixed products) previously fell to the
  // numeric partial-fraction fallback and leaked floats. An exact symbolic
  // partial-fraction path (residues for linear factors, ℚ[x]/(F) field
  // arithmetic for the quadratics) now returns the exact closed form. A
  // genuinely ℚ-irreducible quartic (x⁴+x+1) still defers to the numeric path.
  test('∫1/(x⁴−1) dx is exact (two linear + one quadratic factor)', () =>
    expect(
      noFloats(evaluate('\\int \\frac{1}{x^4-1} dx'))
    ).toMatchInlineSnapshot(
      `-1/2 * arctan(x) - 1/4 * ln(|x + 1|) + 1/4 * ln(|x - 1|)`
    ));

  test('∫x/(x⁴−1) dx is exact (numerator with the index; was unevaluated)', () =>
    expect(
      noFloats(evaluate('\\int \\frac{x}{x^4-1} dx'))
    ).toMatchInlineSnapshot(
      `-1/4 * ln(x^2 + 1) + 1/4 * ln(|x - 1|) + 1/4 * ln(|x + 1|)`
    ));

  test('∫1/(x⁶−1) dx is exact (two linear + two quadratic factors)', () =>
    expect(
      noFloats(evaluate('\\int \\frac{1}{x^6-1} dx'))
    ).toMatchInlineSnapshot(
      `-1/6 * ln(|x + 1|) + 1/6 * ln(|x - 1|) - sqrt(3)/6 * arctan(sqrt(3)/3 * (2x - 1)) - sqrt(3)/6 * arctan(sqrt(3)/3 * (2x + 1)) - 1/12 * ln(x^2 + x + 1) + 1/12 * ln(x^2 - x + 1)`
    ));

  test('∫1/((x−1)(x−2)(x²+1)) dx is exact (mixed factored denominator)', () =>
    expect(
      noFloats(evaluate('\\int \\frac{1}{(x-1)(x-2)(x^2+1)} dx'))
    ).toMatchInlineSnapshot(
      `-1/2 * ln(|x - 1|) + 1/10 * arctan(x) + 3/20 * ln(x^2 + 1) + 1/5 * ln(|x - 2|)`
    ));

  // A ℚ-irreducible quartic has no rational/real-quadratic factorization (its
  // resolvent cubic needs casus-irreducibilis radicals), so it stays on the
  // numeric fallback — value-correct, just not in exact radical form.
  test('∫1/(x⁴+x+1) dx stays on the numeric fallback (still value-correct)', () => {
    const F = engine.expr([
      'Integrate',
      engine.parse('\\frac{1}{x^4+x+1}'),
      'x',
    ]);
    const result = F.evaluate();
    expect(result.has('Integrate')).toBe(false);
    const dF = engine.expr(['D', result.json as any, 'x']).evaluate();
    for (const xv of [0.3, 2.5, -1.7]) {
      const got = dF.subs({ x: xv }).N().re;
      const want = engine.parse('\\frac{1}{x^4+x+1}').subs({ x: xv }).N().re;
      expect(Math.abs(got! - want!)).toBeLessThan(1e-7);
    }
  });
});

describe('ROADMAP B2: non-elementary & radical integrals (leftovers)', () => {
  // Each antiderivative is checked by differentiating it back to the
  // integrand (numerically, at machine precision) in addition to the
  // snapshot of its closed form.
  const sample = [0.1, 0.37, -0.42, 0.63];
  const checkDeriv = (integrandLatex: string, antiderivLatex: string) => {
    const ce = engine;
    const saved = ce.precision;
    ce.precision = 'machine';
    try {
      const integrand = ce.parse(integrandLatex);
      const dAnti = ce.expr(['D', ce.parse(antiderivLatex), 'x']).evaluate();
      for (const xv of sample) {
        const a = dAnti.subs({ x: xv }).N().re;
        const b = integrand.subs({ x: xv }).N().re;
        if (a === null || b === null) continue;
        if (!isFinite(a) || !isFinite(b)) continue;
        expect(Math.abs(a - b)).toBeLessThan(1e-7 * (1 + Math.abs(b)));
      }
    } finally {
      ce.precision = saved;
    }
  };

  // Gaussian → error functions (completing the square selects Erf vs Erfi).
  test('∫e^(−x²) dx → (√π/2)·Erf(x)', () => {
    expect(evaluate('\\int e^{-x^2} dx')).toMatchInlineSnapshot(
      `1/2 * Erf(x) * sqrt(pi)`
    );
    checkDeriv('e^{-x^2}', '\\frac{\\sqrt{\\pi}}{2}\\mathrm{Erf}(x)');
  });

  test('∫e^(x²) dx → (√π/2)·Erfi(x)', () =>
    expect(evaluate('\\int e^{x^2} dx')).toMatchInlineSnapshot(
      `1/2 * Erfi(x) * sqrt(pi)`
    ));

  test('∫e^(−2x²) dx (constant in exponent)', () =>
    expect(evaluate('\\int e^{-2x^2} dx')).toMatchInlineSnapshot(
      `sqrt(2)/4 * Erf(sqrt(2) * x) * sqrt(pi)`
    ));

  test('∫e^(−x²+3x−1) dx (completing the square)', () =>
    expect(evaluate('\\int e^{-x^2+3x-1} dx')).toMatchInlineSnapshot(
      `1/2 * Erf(x - 3/2) * e^(5/4) * sqrt(pi)`
    ));

  // Fresnel integrals.
  test('∫cos(x²) dx → Fresnel C', () => {
    expect(evaluate('\\int \\cos(x^2) dx')).toMatchInlineSnapshot(
      `sqrt(2)/2 * FresnelC((sqrt(2) * x) / sqrt(pi)) * sqrt(pi)`
    );
    checkDeriv(
      '\\cos(x^2)',
      '\\sqrt{\\frac{\\pi}{2}}\\mathrm{FresnelC}\\left(\\sqrt{\\frac{2}{\\pi}}x\\right)'
    );
  });

  test('∫sin(x²) dx → Fresnel S', () =>
    expect(evaluate('\\int \\sin(x^2) dx')).toMatchInlineSnapshot(
      `sqrt(2)/2 * FresnelS((sqrt(2) * x) / sqrt(pi)) * sqrt(pi)`
    ));

  // Sine/cosine integrals.
  test('∫sin(x)/x dx → Si(x)', () => {
    expect(evaluate('\\int \\frac{\\sin x}{x} dx')).toMatchInlineSnapshot(
      `SinIntegral(x)`
    );
    checkDeriv('\\frac{\\sin x}{x}', '\\mathrm{SinIntegral}(x)');
  });

  test('∫cos(x)/x dx → Ci(x)', () =>
    expect(evaluate('\\int \\frac{\\cos x}{x} dx')).toMatchInlineSnapshot(
      `CosIntegral(x)`
    ));

  test('∫sin(2x)/x dx → Si(2x)', () =>
    expect(evaluate('\\int \\frac{\\sin(2x)}{x} dx')).toMatchInlineSnapshot(
      `SinIntegral(2x)`
    ));

  // Exponential / logarithmic integrals.
  test('∫eˣ/x dx → Ei(x)', () => {
    expect(evaluate('\\int \\frac{e^x}{x} dx')).toMatchInlineSnapshot(
      `ExpIntegralEi(x)`
    );
    checkDeriv('\\frac{e^x}{x}', '\\mathrm{ExpIntegralEi}(x)');
  });

  test('∫e^(2x)/x dx → Ei(2x)', () => {
    expect(evaluate('\\int \\frac{e^{2x}}{x} dx')).toMatchInlineSnapshot(
      `ExpIntegralEi(2x)`
    );
    checkDeriv('\\frac{e^{2x}}{x}', '\\mathrm{ExpIntegralEi}(2x)');
  });

  test('∫1/ln(x) dx → li(x)', () => {
    expect(evaluate('\\int \\frac{1}{\\ln x} dx')).toMatchInlineSnapshot(
      `LogIntegral(x)`
    );
    checkDeriv('\\frac{1}{\\ln x}', '\\mathrm{LogIntegral}(x)');
  });

  test('∫1/ln(2x) dx → ½·li(2x)', () =>
    expect(evaluate('\\int \\frac{1}{\\ln(2x)} dx')).toMatchInlineSnapshot(
      `1/2 * LogIntegral(2x)`
    ));

  // Odd powers of secant via the reduction formula.
  test('∫sec³x dx → ½(sec x·tan x + ln|sec x + tan x|)', () => {
    expect(evaluate('\\int \\sec^3 x dx')).toMatchInlineSnapshot(
      `1/2 * tan(x) * sec(x) + 1/2 * ln(|tan(x) + sec(x)|)`
    );
    checkDeriv(
      '\\sec^3 x',
      '\\frac12\\sec x\\tan x + \\frac12\\ln|\\sec x + \\tan x|'
    );
  });

  test('∫csc³x dx → −½(csc x·cot x + ln|csc x + cot x|)', () =>
    expect(evaluate('\\int \\csc^3 x dx')).toMatchInlineSnapshot(
      `-1/2 * csc(x) * cot(x) - 1/2 * ln(|csc(x) + cot(x)|)`
    ));

  // Powers of tangent/cotangent via the reduction formulas.
  test('∫tan²x dx → tan x − x', () => {
    expect(evaluate('\\int \\tan^2 x dx')).toMatchInlineSnapshot(`-x + tan(x)`);
    checkDeriv('\\tan^2 x', '\\tan x - x');
  });

  test('∫tan³x dx → ½tan²x − ln|sec x|', () => {
    expect(evaluate('\\int \\tan^3 x dx')).toMatchInlineSnapshot(
      `1/2 * tan(x)^2 - ln(|sec(x)|)`
    );
    checkDeriv('\\tan^3 x', '\\frac12\\tan^2 x - \\ln|\\sec x|');
  });

  test('∫cot³x dx', () => {
    expect(evaluate('\\int \\cot^3 x dx')).toMatchInlineSnapshot(
      `-1/2 * cot(x)^2 - ln(|sin(x)|)`
    );
    checkDeriv('\\cot^3 x', '-\\frac12\\cot^2 x - \\ln|\\sin x|');
  });

  // Reverse power-chain rule: ∫c·u′·uⁿ = c·uⁿ⁺¹/(n+1).
  test('∫ln(x)/x dx → ½ln²x', () => {
    expect(evaluate('\\int \\frac{\\ln x}{x} dx')).toMatchInlineSnapshot(
      `1/2 * ln(x)^2`
    );
    checkDeriv('\\frac{\\ln x}{x}', '\\frac12 (\\ln x)^2');
  });

  test('∫ln²(x)/x dx → ⅓ln³x', () =>
    expect(evaluate('\\int \\frac{(\\ln x)^2}{x} dx')).toMatchInlineSnapshot(
      `1/3 * ln(x)^3`
    ));

  // Radical / trig-substitution families: xⁿ/√(1−x²).
  test('∫x/√(1−x²) dx → −√(1−x²) (derivative-in-numerator)', () => {
    expect(evaluate('\\int \\frac{x}{\\sqrt{1-x^2}} dx')).toMatchInlineSnapshot(
      `-sqrt(1 - x^2)`
    );
    checkDeriv('\\frac{x}{\\sqrt{1-x^2}}', '-\\sqrt{1-x^2}');
  });

  test('∫x²/√(1−x²) dx → ½(arcsin x − x√(1−x²))', () => {
    expect(
      evaluate('\\int \\frac{x^2}{\\sqrt{1-x^2}} dx')
    ).toMatchInlineSnapshot(`-1/2 * x * sqrt(1 - x^2) + 1/2 * arcsin(x)`);
    checkDeriv(
      '\\frac{x^2}{\\sqrt{1-x^2}}',
      '\\frac12\\arcsin(x) - \\frac12 x\\sqrt{1-x^2}'
    );
  });

  test('∫x³/√(1−x²) dx (reduction, m=3)', () =>
    expect(
      evaluate('\\int \\frac{x^3}{\\sqrt{1-x^2}} dx')
    ).toMatchInlineSnapshot(
      `-1/3 * x^2 * sqrt(1 - x^2) - 2/3 * sqrt(1 - x^2)`
    ));

  test('∫(2x+1)/√(x²+x+1) dx → 2√(x²+x+1)', () =>
    expect(
      evaluate('\\int \\frac{2x+1}{\\sqrt{x^2+x+1}} dx')
    ).toMatchInlineSnapshot(`2sqrt(x^2 + x + 1)`));

  // Radicand with a linear term: completing the square in the radical handler.
  test('∫1/√(x²+x+1) dx → arsinh((2x+1)/√3)', () => {
    expect(
      evaluate('\\int \\frac{1}{\\sqrt{x^2+x+1}} dx')
    ).toMatchInlineSnapshot(`arsinh(2sqrt(3)/3 * (x + 1/2))`);
    checkDeriv(
      '\\frac{1}{\\sqrt{x^2+x+1}}',
      '\\operatorname{arsinh}(\\frac{2x+1}{\\sqrt3})'
    );
  });

  test('∫x/√(x²+x+1) dx (linear numerator + linear term)', () => {
    expect(
      evaluate('\\int \\frac{x}{\\sqrt{x^2+x+1}} dx')
    ).toMatchInlineSnapshot(
      `-1/2 * arsinh(2sqrt(3)/3 * (x + 1/2)) + sqrt(x^2 + x + 1)`
    );
    checkDeriv(
      '\\frac{x}{\\sqrt{x^2+x+1}}',
      '\\sqrt{x^2+x+1} - \\frac12\\operatorname{arsinh}(\\frac{2x+1}{\\sqrt3})'
    );
  });

  test('∫1/√(2−x²) dx → arcsin(x/√2) (non-unit constant)', () =>
    expect(evaluate('\\int \\frac{1}{\\sqrt{2-x^2}} dx')).toMatchInlineSnapshot(
      `arcsin(sqrt(2)/2 * x)`
    ));
});

describe('INTEGRATION REGRESSIONS (Rubi Phase-0 findings)', () => {
  // Helper: check ∫f dx by differentiating the result and comparing
  // numerically against f at sample points.
  function checkAntiderivative(
    integrand: any,
    points: Record<string, number>[]
  ) {
    const F = engine.expr(['Integrate', integrand, 'x']).evaluate();
    expect(F.has('Integrate')).toBe(false);
    const dF = engine.expr(['D', F.json as any, 'x']).evaluate();
    const f = engine.expr(integrand);
    for (const pt of points) {
      const got = dF.subs(pt).N().re;
      const want = f.subs(pt).N().re;
      expect(Math.abs(got - want)).toBeLessThanOrEqual(
        1e-7 * (1 + Math.abs(want))
      );
    }
  }

  test('∫(a + b·x⁴)/x⁶ does not drop the a-term', () =>
    checkAntiderivative(
      [
        'Divide',
        ['Add', 'a', ['Multiply', 'b', ['Power', 'x', 4]]],
        ['Power', 'x', 6],
      ],
      [
        { a: 2, b: 3, x: 1.7 },
        { a: -1, b: 0.5, x: -2.3 },
      ]
    ));

  test('∫(a + b·x⁴)/x⁷ does not drop the a-term', () =>
    checkAntiderivative(
      [
        'Divide',
        ['Add', 'a', ['Multiply', 'b', ['Power', 'x', 4]]],
        ['Power', 'x', 7],
      ],
      [{ a: 2, b: 3, x: 1.7 }]
    ));

  test('∫x⁶/(1−x⁶) includes the arctan/quadratic-log terms', () =>
    checkAntiderivative(
      ['Divide', ['Power', 'x', 6], ['Subtract', 1, ['Power', 'x', 6]]],
      [{ x: 0.3 }, { x: 2.5 }, { x: -1.7 }]
    ));

  test('∫1/(2x²−2) accounts for the leading coefficient', () =>
    checkAntiderivative(
      ['Divide', 1, ['Subtract', ['Multiply', 2, ['Power', 'x', 2]], 2]],
      [{ x: 0.3 }, { x: 2.5 }]
    ));

  test('∫1/(x⁴+1) (exact biquadratic partial fractions)', () => {
    // Now exact (√2 radicals) via the biquadratic path, not the numeric
    // fallback — see the ROADMAP B2 block below for the float-free assertion.
    checkAntiderivative(
      ['Divide', 1, ['Add', ['Power', 'x', 4], 1]],
      [{ x: 0.3 }, { x: 2.5 }, { x: -1.7 }]
    );
  });

  test('∫1/(x²−2x+1) (expanded repeated linear root)', () =>
    checkAntiderivative(
      ['Divide', 1, ['Add', ['Power', 'x', 2], ['Multiply', -2, 'x'], 1]],
      [{ x: 0.3 }, { x: 2.5 }]
    ));

  test('trinomial quotients terminate instead of overflowing the stack', () => {
    // These six shapes previously threw RangeError (runaway recursion
    // between the polynomial-division and term-splitting strategies).
    const cases: any[] = [
      [
        'Divide',
        ['Power', 'x', 11],
        ['Power', ['Add', 'a', ['Multiply', 'b', ['Power', 'x', 2]]], 2],
      ],
      [
        'Divide',
        ['Power', 'x', 11],
        [
          'Add',
          ['Power', 'a', 2],
          ['Multiply', 2, 'a', 'b', ['Power', 'x', 2]],
          ['Multiply', ['Power', 'b', 2], ['Power', 'x', 4]],
        ],
      ],
      [
        'Divide',
        [
          'Multiply',
          ['Power', ['Add', 'd', ['Multiply', 'e', 'x']], 3],
          ['Power', ['Add', 'f', ['Multiply', 'g', 'x']], 2],
        ],
        [
          'Subtract',
          ['Power', 'd', 2],
          ['Multiply', ['Power', 'e', 2], ['Power', 'x', 2]],
        ],
      ],
    ];
    for (const c of cases) {
      // Must not throw RangeError — inert results are acceptable
      expect(() => engine.expr(['Integrate', c, 'x']).evaluate()).not.toThrow();
    }
  });

  test('cancelCommonFactors does not cancel with a bogus GCD', () => {
    // gcd(a + bx⁴, x⁶) incorrectly returned x⁴ + a/b when the Euclid
    // remainder had parameter-divided coefficients
    const e = engine.expr([
      'Divide',
      ['Add', 'a', ['Multiply', 'b', ['Power', 'x', 4]]],
      ['Power', 'x', 6],
    ]);
    const f = e.subs({ a: 2, b: 3, x: 1.3 }).N().re;
    expect(Math.abs(f - (2 + 3 * 1.3 ** 4) / 1.3 ** 6)).toBeLessThan(1e-10);
  });
});

describe('INTEGRATE: sign of the cot antiderivative and of |sec| at the bounds', () => {
  const ce = new ComputeEngine();

  test('∫ cot(ax + b) dx is +ln|sin(ax + b)|/a', () => {
    // d/dx ln|sin x| = cos x / sin x = cot x; the pattern rule used to carry
    // a spurious `Negate`.
    expect(ce.parse('\\int \\cot(2t+1)\\,dt').evaluate().toString()).toBe(
      '1/2 * ln(|sin(2t + 1)|)'
    );
    expect(ce.parse('\\int \\cot t\\,dt').evaluate().toString()).toBe(
      'ln(|sin(t)|)'
    );
  });

  test('∫₀² cot t dt diverges to +∞ (pole at the lower bound)', () => {
    expect(ce.parse('\\int_0^2 \\cot t\\,dt').evaluate().toString()).toBe(
      '+oo'
    );
  });

  test('∫₀¹ tan t dt is the real ln(sec 1), not ln(−sec 1)', () => {
    // `|sec 1|` evaluated to `-sec(1)` while every circular function's sign
    // was off by one quadrant, which made this real integral complex.
    const v = ce.parse('\\int_0^1 \\tan t\\,dt').evaluate();
    expect(v.toString()).toBe('ln(sec(1))');
    const n = v.N();
    expect(n.im).toBe(0);
    expect(n.re).toBeCloseTo(-Math.log(Math.cos(1)), 12);
  });
});

describe('INTEGRATE: the elementary rule table, verified by differentiation', () => {
  // Every built-in `∫ f(ax + b) dx` rule is checked the only way a table can
  // be trusted: differentiate the answer and compare with the integrand at a
  // few points of its domain. Eight rules were wrong at once (2026-08-22):
  // `sinh`/`cosh` answered `ln|cosh|`/`ln|sinh|`, `tanh` had the wrong sign,
  // `sech` answered `ln|tanh|`, `csch` lacked the half-argument, and the six
  // inverse hyperbolic rules answered the function's logarithmic DEFINITION
  // instead of an antiderivative.
  const ce = new ComputeEngine();
  const cases: Array<[latex: string, points: number[]]> = [
    ['\\sinh t', [1.3, -0.7, 2.2]],
    ['\\cosh t', [1.3, -0.7, 2.2]],
    ['\\tanh t', [1.3, -0.7, 2.2]],
    ['\\coth t', [1.3, -0.7, 2.2]],
    ['\\sech t', [1.3, -0.7, 2.2]],
    ['\\csch t', [1.3, -0.7, 2.2]],
    ['\\tan t', [1.3, -0.7, 2.2]],
    ['\\cot t', [1.3, -0.7, 2.2]],
    ['\\sec t', [1.3, -0.7, 2.2]],
    ['\\csc t', [1.3, -0.7, 2.2]],
    ['\\tanh(2t+1)', [1.3, -0.7, 2.2]],
    ['\\sech(3t-1)', [1.3, -0.7, 2.2]],
    ['\\csch(2t+1)', [1.3, -0.7, 2.2]],
    ['\\arcsinh t', [0.3, -0.4, 2.2]],
    ['\\arccosh t', [1.3, 2.2, 5]],
    ['\\arctanh t', [0.3, -0.4, 0.45]],
    ['\\arccoth t', [1.3, -2.2, 5]],
    ['\\arcsech t', [0.3, 0.45, 0.9]],
    ['\\arccsch t', [0.3, -0.4, 2.2]],
    ['\\arcsinh(2t+1)', [0.3, -0.4, 2.2]],
    ['\\arctanh(t/2)', [0.3, -0.4, 0.45]],
  ];
  for (const [latex, points] of cases) {
    test(`d/dt ∫ ${latex} dt = ${latex}`, () => {
      const F = ce.parse(`\\int ${latex}\\,dt`).evaluate();
      expect(F.has('Integrate')).toBe(false);
      const dF = ce.box(['D', F, 't']).evaluate();
      for (const t0 of points) {
        const lhs = dF.subs({ t: ce.number(t0) }).N();
        const rhs = ce
          .parse(latex)
          .subs({ t: ce.number(t0) })
          .N();
        // `toBeCloseTo`, not `toBe(0)`: a derivative can evaluate to `-0`.
        expect(lhs.im).toBeCloseTo(0, 12);
        expect(lhs.re).toBeCloseTo(rhs.re, 6);
      }
    });
  }
});

describe('INTEGRATE: inverse hyperbolic functions with complex values', () => {
  // For u < −1 the derivative of the principal arcosh is −1/√(u² − 1), so
  // u·arcosh(u) − √(u² − 1) has the wrong slope there; the answer uses
  // √(u − 1)·√(u + 1). A finite difference compares the real and the
  // imaginary parts with the integrand.
  const ce = new ComputeEngine();
  const cases: Array<[latex: string, points: number[]]> = [
    ['\\operatorname{arcosh}(x)', [-3, -2, -0.5, 2]],
    ['\\operatorname{arcosh}(2x+1)', [-3, -1.5, 1]],
    ['\\arcsech x', [-2.5, -0.5, 0.5, 2.5]],
    ['\\arcsech(2x+1)', [-2, -0.75, -0.25, 1]],
  ];
  for (const [latex, points] of cases) {
    test(`d/dx ∫ ${latex} dx = ${latex}`, () => {
      const F = ce.parse(`\\int ${latex}\\,dx`).evaluate();
      expect(F.has('Integrate')).toBe(false);
      const h = 1e-6;
      for (const x0 of points) {
        const a = F.subs({ x: ce.number(x0 + h) }).N();
        const b = F.subs({ x: ce.number(x0 - h) }).N();
        const f = ce
          .parse(latex)
          .subs({ x: ce.number(x0) })
          .N();
        expect((a.re - b.re) / (2 * h)).toBeCloseTo(f.re, 5);
        expect((a.im - b.im) / (2 * h)).toBeCloseTo(f.im, 5);
      }
    });
  }
});

describe('INTEGRATE: an argument with a zero coefficient of the variable', () => {
  const ce = new ComputeEngine();
  // Canonical form keeps `0·x` (it is not zero at an infinite `x`), so the
  // argument contains `x` but does not depend on it.
  test('∫ x sin(0x + 1) dx = sin(1) x²/2', () => {
    const F = ce
      .box([
        'Integrate',
        ['Multiply', 'x', ['Sin', ['Add', ['Multiply', 0, 'x'], 1]]],
        'x',
      ])
      .evaluate();
    expect(F.has('Integrate')).toBe(false);
    for (const t of [0.5, -1.5, 3]) {
      expect(F.subs({ x: ce.number(t) }).N().re).toBeCloseTo(
        (Math.sin(1) * t * t) / 2,
        10
      );
    }
  });

  test('∫ x cos(2x − 2x) dx = x²/2', () => {
    expect(ce.parse('\\int x\\cos(2x-2x)\\,dx').evaluate().toString()).toBe(
      '1/2 * x^2'
    );
  });

  test('∫ sin(0x + 1) dx = x sin(1), ∫ cos(2x − 2x) dx = x', () => {
    expect(
      ce
        .box(['Integrate', ['Sin', ['Add', ['Multiply', 0, 'x'], 1]], 'x'])
        .evaluate()
        .toString()
    ).toBe('x * sin(1)');
    expect(ce.parse('\\int \\cos(2x-2x)\\,dx').evaluate().toString()).toBe('x');
  });
});

describe('INTEGRATE: sine and cosine of a linear argument under integration by parts', () => {
  const ce = new ComputeEngine();
  // Each result is checked by differentiating it back to the integrand at a
  // few sample points.
  test.each([
    'x\\sin(-x)',
    'x\\cos(-x)',
    'x\\sin(2x)',
    'x\\sin(1-x)',
    'x^2\\cos(3x+1)',
  ])('∫ %s dx', (integrand) => {
    const F = ce.parse(`\\int ${integrand}\\,dx`).evaluate();
    expect(F.has('Integrate')).toBe(false);
    const dF = ce.box(['D', F, 'x']).evaluate();
    const f = ce.parse(integrand);
    for (const t of [0.3, -1.2, 2.5]) {
      const at = { x: ce.number(t) };
      expect(dF.subs(at).N().re).toBeCloseTo(f.subs(at).N().re, 10);
    }
  });

  test('∫ x sin(−x) dx = x cos x − sin x', () => {
    expect(ce.parse('\\int x\\sin(-x)\\,dx').evaluate().toString()).toBe(
      'x * cos(x) - sin(x)'
    );
  });
});

describe('INTEGRATE: a polynomial times exp, sin or cos of a linear argument (CE-1282)', () => {
  const ce = new ComputeEngine();
  // Integration by parts spent its whole step budget on `x¹⁰·e⁻ˣ` and gave up.
  // Each result is checked by differentiating it back to the integrand at a
  // few sample points, with `a` set where it occurs.
  test.each([
    'x^{10}e^{-x}',
    'x^{20}e^{-x}',
    'x^{20}e^{2x}',
    'x^{10}e^{ax}',
    'x^{10}e^{ax+b}',
    '(x^3-2x+5)e^{\\frac{x}{2}-3}',
    'x^{10}\\sin(x)',
    'x^{10}\\cos(ax+1)',
    '(x^2+x)\\sin(2x-1)',
    // CE-1671: the closed form from the coefficients of the polynomial
    '(x^2+1)^{5}e^{-2x+1}',
    '(x^2+1)^{3}\\sin(2x)',
    '(x+1)^{3}\\cos(ax+1)',
    '(x-\\sqrt{2})^2 e^{x}',
    // CE-1671: a polynomial with another symbol keeps the sum of derivatives
    '(x^3-x+b)\\sin(ax)',
    '(x+b)^{6}e^{2x}',
  ])('∫ %s dx', (integrand) => {
    const F = ce.parse(`\\int ${integrand}\\,dx`).evaluate();
    expect(F.has('Integrate')).toBe(false);
    const dF = ce.box(['D', F, 'x']).evaluate();
    const f = ce.parse(integrand);
    for (const [x, a] of [
      [0.3, 1.5],
      [-1.2, -0.5],
      [2.5, 0.75],
    ]) {
      const at = { x: ce.number(x), a: ce.number(a), b: ce.number(0.25) };
      const expected = f.subs(at).N().re;
      const actual = dF.subs(at).N().re;
      expect(Math.abs(actual - expected)).toBeLessThan(
        1e-9 * Math.max(1, Math.abs(expected))
      );
    }
  });

  test('∫₀^∞ xⁿ e⁻ˣ dx = n!', () => {
    expect(
      ce.parse('\\int_0^\\infty x^{10} e^{-x}\\,dx').evaluate().toString()
    ).toBe('3628800');
    expect(
      ce.parse('\\int_0^\\infty x^{20} e^{-x}\\,dx').evaluate().toString()
    ).toBe('2432902008176640000');
  });

  test('the result is expanded in the powers of x (CE-1671)', () => {
    expect(ce.parse('\\int (x+1)^2\\cos(x)\\,dx').evaluate().toString()).toBe(
      'sin(x) * x^2 + 2x * sin(x) + 2x * cos(x) + 2cos(x) - sin(x)'
    );
  });

  test('∫ (x² + 1)¹⁰⁰·eˣ dx is exact and does not hang (CE-1671)', () => {
    // The simplification of the sum of the derivatives took more than a
    // minute; the time bound is a hang guard only (about 0.2 s now).
    const start = Date.now();
    const F = ce.parse('\\int (x^{2}+1)^{100} e^{x}\\,dx').evaluate();
    expect(Date.now() - start).toBeLessThan(30_000);
    expect(isFunction(F, 'Add') ? F.ops.length : 0).toBe(201);
    // The constant term is Σₖ (−1)ᵏ p⁽ᵏ⁾(0), and p⁽²ʲ⁾(0) = (2j)!·C(100, j)
    let c0 = 0n;
    let fact = 1n;
    let binom = 1n;
    for (let j = 0; j <= 100; j++) {
      if (j > 0) {
        fact *= BigInt(2 * j - 1) * BigInt(2 * j);
        binom = (binom * BigInt(101 - j)) / BigInt(j);
      }
      c0 += fact * binom;
    }
    expect(F.subs({ x: ce.Zero }).evaluate().toString()).toBe(c0.toString());
  });
});

describe('INTEGRATE: constant factors of a quotient are split out', () => {
  // A factor of the numerator or of the denominator that does not depend on
  // the variable of integration is moved out of the integral, the same as a
  // constant factor of a product: ∫ a·sin(t)/t dt = a·∫ sin(t)/t dt. Before
  // this split, `a·sin(t)/t` stayed unevaluated while `a·(sin(t)/t)` gave
  // `a·Si(t)`. Each answer is checked by differentiation at sample points,
  // with values given to the constants.
  const ce = new ComputeEngine();
  const values = { a: 1.7, b: -0.6 };
  const cases: Array<[latex: string, expected: string]> = [
    ['\\frac{a\\sin t}{t}', 'a * SinIntegral(t)'],
    ['\\frac{3a\\sin t}{t}', '3a * SinIntegral(t)'],
    ['\\frac{-a\\sin t}{t}', '-(a * SinIntegral(t))'],
    ['\\frac{a\\sin t}{b t}', '(a * SinIntegral(t)) / b'],
    ['\\frac{a\\cos t}{t}', 'a * CosIntegral(t)'],
    ['\\frac{a e^t}{t}', 'a * ExpIntegralEi(t)'],
    ['\\frac{a}{\\ln t}', 'a * LogIntegral(t)'],
  ];
  for (const [latex, expected] of cases) {
    test(`∫ ${latex} dt`, () => {
      const F = ce.parse(`\\int ${latex}\\,dt`).evaluate();
      expect(F.toString()).toBe(expected);
      const dF = ce.box(['D', F, 't']).evaluate();
      for (const t0 of [0.3, 1.3, 2.2]) {
        const at = { ...values, t: t0 };
        const lhs = dF.subs(at).N();
        const rhs = ce.parse(latex).subs(at).N();
        expect(lhs.im).toBeCloseTo(0, 12);
        expect(lhs.re).toBeCloseTo(rhs.re, 10);
      }
    });
  }

  // d/dx xˣ = xˣ + ln(x)·xˣ has xˣ as a factor, so integration by parts with
  // u = xˣ does not make the integral simpler. It recursed until the frame
  // cap with a full rule search at each level (`∫ cos(x)·xˣ dx` did not
  // finish in minutes), and `∫ eˣ·xˣ dx` overflowed the stack. These
  // integrals have no closed form and must stay unevaluated.
  for (const latex of ['e^x x^x', '\\cos(x) x^x', '\\sin(x) x^x']) {
    test(`∫ ${latex} dx stays unevaluated`, () => {
      const F = ce.parse(`\\int ${latex}\\,dx`).evaluate();
      expect(F.operator).toBe('Integrate');
    }, 120_000);
  }

  test('the definite integral of a·sin(t)/t over [−1, 1]', () => {
    const I = ce.parse('\\int_{-1}^1 \\frac{a\\sin t}{t}\\,dt').evaluate();
    expect(I.toString()).toBe('a * SinIntegral(1) - a * SinIntegral(-1)');
    // Si is odd, so the value is 2a·Si(1), with Si(1) = 0.946083070367183.
    expect(I.subs({ a: 1.7 }).N().re).toBeCloseTo(
      2 * 1.7 * 0.946083070367183,
      12
    );
  });
});

describe('INTEGRATE: an even power of x times a half-integer power of c + d·x² (CE-2948)', () => {
  const ce = engine;
  // xᵐ·Q^(n+½) = xᵐ·Qⁿ⁺¹/√Q, a sum of xᵏ/√Q reductions. Each sign pair of c
  // and d reaches a different base case: arcsin, arsinh or a logarithm. The
  // logarithm has no absolute value: with the principal branches it is valid
  // for x < −√(−c/d), between the roots of c + d·x², and for x > √(−c/d).
  const cases: [string, string, number[]][] = [
    [
      'x^2\\sqrt{1-x^2}',
      '1/4 * x^3 * sqrt(1 - x^2) - 1/8 * x * sqrt(1 - x^2) + 1/8 * arcsin(x)',
      [-0.7, 0.1, 0.9],
    ],
    [
      'x^2\\sqrt{4-x^2}',
      '1/4 * x^3 * sqrt(4 - x^2) - 1/2 * x * sqrt(4 - x^2) + 2arcsin(1/2 * x)',
      [-1.9, 0.3, 1.5],
    ],
    [
      'x^4\\sqrt{1-x^2}',
      '1/6 * x^5 * sqrt(1 - x^2) - 1/24 * x^3 * sqrt(1 - x^2) - 1/16 * x * sqrt(1 - x^2) + 1/16 * arcsin(x)',
      [-0.6, 0.2, 0.8],
    ],
    [
      'x^2\\sqrt{x^2+1}',
      '1/4 * x^3 * sqrt(x^2 + 1) + 1/8 * x * sqrt(x^2 + 1) - 1/8 * arsinh(x)',
      [-3, 0.3, 2],
    ],
    [
      'x^2\\sqrt{x^2-1}',
      '1/4 * x^3 * sqrt(x^2 - 1) - 1/8 * x * sqrt(x^2 - 1) - 1/8 * ln(x + sqrt(x^2 - 1))',
      [-3, -1.2, 1.2, 3],
    ],
    [
      'x^2\\sqrt{2x^2+3}',
      '1/4 * x^3 * sqrt(2x^2 + 3) + 3/16 * x * sqrt(2x^2 + 3) - 9sqrt(2)/32 * arsinh(sqrt(6)/3 * x)',
      [-1, 0.4, 2],
    ],
    [
      '(1-x^2)^{3/2}',
      '-1/4 * x^3 * sqrt(1 - x^2) + 5/8 * x * sqrt(1 - x^2) + 3/8 * arcsin(x)',
      [-0.5, 0.3, 0.9],
    ],
    [
      'x^2(x^2-2)^{3/2}',
      '1/6 * x^5 * sqrt(x^2 - 2) - 7/12 * x^3 * sqrt(x^2 - 2) + 1/4 * x * sqrt(x^2 - 2) + 1/2 * ln(x + sqrt(x^2 - 2))',
      [-3, -1.5, 1.5, 3],
    ],
    [
      '-\\frac{5}{3}x^2\\sqrt{1-x^2}',
      '-5/12 * x^3 * sqrt(1 - x^2) + 5/24 * x * sqrt(1 - x^2) - 5/24 * arcsin(x)',
      [-0.4, 0.6],
    ],
  ];
  for (const [latex, expected, points] of cases) {
    test(`∫ ${latex} dx`, () => {
      const F = ce.parse(`\\int ${latex}\\,dx`).evaluate();
      expect(F.toString()).toBe(expected);
      const dF = ce.box(['D', F, 'x']).evaluate();
      for (const x0 of points) {
        const lhs = dF.subs({ x: x0 }).N();
        const rhs = ce.parse(latex).subs({ x: x0 }).N();
        expect(lhs.re).toBeCloseTo(rhs.re, 10);
      }
    });
  }

  test('the integral of the associated Legendre function P₃¹ is complete', () => {
    const F = ce.box(['Integrate', ['LegendreP', 3, 1, 'x'], 'x']).evaluate();
    expect(F.toString()).toBe(
      '-15/8 * x^3 * sqrt(1 - x^2) + 27/16 * x * sqrt(1 - x^2) - 3/16 * arcsin(x)'
    );
  });

  test('the definite integral over [0, 1] is unchanged', () =>
    expect(
      ce.parse('\\int_0^1 x^2\\sqrt{1-x^2}\\,dx').evaluate().toString()
    ).toBe('1/16 * pi'));

  test('the definite integral over a negative interval is right', () => {
    // The integrand is even, so the integrals over [−3, −2] and [2, 3] agree.
    const neg = ce.parse('\\int_{-3}^{-2} x^2\\sqrt{x^2-1}\\,dx').evaluate();
    const pos = ce.parse('\\int_{2}^{3} x^2\\sqrt{x^2-1}\\,dx').evaluate();
    expect(neg.N().re).toBeCloseTo(pos.N().re, 10);
  });

  test('between the roots of the radicand the result keeps its imaginary part', () => {
    // On (−1, 1), x²·√(x² − 1) = i·x²·√(1 − x²), and ∫₀¹ x²·√(1 − x²) = π/16.
    const I = ce.parse('\\int_0^1 x^2\\sqrt{x^2-1}\\,dx').evaluate().N();
    expect(I.re).toBeCloseTo(0, 10);
    expect(I.im).toBeCloseTo(Math.PI / 16, 10);
    // The slope of the antiderivative at x = 0.5 is the integrand there.
    const F = ce.parse('\\int x^2\\sqrt{x^2-1}\\,dx').evaluate();
    const h = 1e-5;
    const at = (x: number) => F.subs({ x }).N();
    const f = ce.parse('x^2\\sqrt{x^2-1}').subs({ x: 0.5 }).N();
    expect((at(0.5 + h).re - at(0.5 - h).re) / (2 * h)).toBeCloseTo(f.re, 8);
    expect((at(0.5 + h).im - at(0.5 - h).im) / (2 * h)).toBeCloseTo(f.im, 8);
  });

  test('a symbolic c with d > 0 gives the logarithm', () =>
    expect(ce.parse('\\int x^2\\sqrt{x^2+a}\\,dx').evaluate().toString()).toBe(
      '1/4 * x^3 * sqrt(x^2 + a) - 1/8 * ln(x + sqrt(x^2 + a)) * a^2 + 1/8 * a * x * sqrt(x^2 + a)'
    ));

  // An odd power keeps the reverse-chain-rule form. The sign of a symbolic d
  // is not known, c < 0 with d < 0 makes √Q not real, and a non-real c is not
  // handled: these integrals stay unevaluated.
  test('an odd power, a symbolic d, a non-real c and a radicand with no real value are not handled', () => {
    expect(ce.parse('\\int x^2\\sqrt{x^2+i}\\,dx').evaluate().operator).toBe(
      'Integrate'
    );
    // With d < 0, the arcsin form needs c > 0, which `a` does not prove.
    expect(ce.parse('\\int x^2\\sqrt{a-x^2}\\,dx').evaluate().operator).toBe(
      'Integrate'
    );
    expect(ce.parse('\\int x^3\\sqrt{1-x^2}\\,dx').evaluate().toString()).toBe(
      '-1/3 * (1 - x^2)^(3/2) + 1/5 * (1 - x^2)^(5/2)'
    );
    expect(ce.parse('\\int x^2\\sqrt{-1-x^2}\\,dx').evaluate().operator).toBe(
      'Integrate'
    );
    expect(ce.parse('\\int x^2\\sqrt{a+bx^2}\\,dx').evaluate().operator).toBe(
      'Integrate'
    );
  });
});

describe('INTEGRATE: the slope of ∫ over √(c + d·x²) with c < 0 < d is the integrand on both sides of the roots (CE-2976)', () => {
  const ce = engine;
  // The base case is ln(√d·x + √Q)/√d, not arcosh(x·√(d/(−c)))/√d: the
  // principal arcosh of a negative argument has the real part arcosh(|x|),
  // which decreases for x < −√(−c/d).
  const cases: [string, string, number[]][] = [
    ['\\frac{1}{\\sqrt{x^2-1}}', 'ln(x + sqrt(x^2 - 1))', [-3, -2, 2, 3]],
    [
      '\\frac{x^2}{\\sqrt{x^2-1}}',
      '1/2 * x * sqrt(x^2 - 1) + 1/2 * ln(x + sqrt(x^2 - 1))',
      [-3, -2, 2, 3],
    ],
    [
      '\\frac{x^4}{\\sqrt{x^2-3}}',
      '1/4 * x^3 * sqrt(x^2 - 3) + 9/8 * x * sqrt(x^2 - 3) + 27/8 * ln(x + sqrt(x^2 - 3))',
      [-3, 3],
    ],
    [
      '\\frac{1}{\\sqrt{4x^2-9}}',
      '1/2 * ln(2x + sqrt(4x^2 - 9))',
      [-3, -2, 2, 3],
    ],
    [
      '\\frac{1}{\\sqrt{x^2+2x-3}}',
      'ln(x + sqrt(x^2 + 2x - 3) + 1)',
      [-5, -4, 2, 3],
    ],
    [
      '\\frac{x+1}{\\sqrt{x^2-2x}}',
      'sqrt(x^2 - 2x) + 2ln(x + sqrt(x^2 - 2x) - 1)',
      [-3, -1, 3, 4],
    ],
    [
      '\\sqrt{x^2-1}',
      '1/2 * x * sqrt(x^2 - 1) - 1/2 * ln(x + sqrt(x^2 - 1))',
      [-3, -2, 2, 3],
    ],
    [
      '\\sqrt{x^2-4}',
      '1/2 * x * sqrt(x^2 - 4) - 2ln(x + sqrt(x^2 - 4))',
      [-3, -2.5, 2.5, 3],
    ],
  ];
  for (const [latex, expected, points] of cases) {
    test(`∫ ${latex} dx`, () => {
      const F = ce.parse(`\\int ${latex}\\,dx`).evaluate();
      expect(F.toString()).toBe(expected);
      // A central difference of the real part: the imaginary part of F is
      // constant on each interval where the integrand is real.
      const h = 1e-5;
      const at = (x: number) => F.subs({ x }).N().re;
      for (const x0 of points) {
        const slope = (at(x0 + h) - at(x0 - h)) / (2 * h);
        const f = ce.parse(latex).subs({ x: x0 }).N().re;
        expect(slope).toBeCloseTo(f, 6);
      }
    });
  }

  test('the slope of ∫ √(1/(x² − 1)) is the integrand, also between the roots', () => {
    // On (−1, 1), √(1/(x² − 1)) = −1/√(x² − 1), so ln(x + √(x² − 1)) would
    // have the wrong sign there.
    const integrand = [
      'Sqrt',
      ['Divide', 1, ['Add', ['Power', 'x', 2], -1]],
    ] as const;
    const F = ce.box(['Integrate', integrand, 'x']).evaluate();
    expect(F.toString()).toBe('ln(x + 1 / sqrt(1 / (x^2 - 1)))');
    const h = 1e-5;
    const at = (x: number) => F.subs({ x }).N();
    for (const x0 of [-3, -0.5, 0, 0.5, 2]) {
      const f = ce.box(integrand).subs({ x: x0 }).N();
      const a = at(x0 + h);
      const b = at(x0 - h);
      expect((a.re - b.re) / (2 * h)).toBeCloseTo(f.re, 6);
      expect((a.im - b.im) / (2 * h)).toBeCloseTo(f.im, 6);
    }
  });

  test('the definite integral over a negative interval is unchanged', () => {
    const neg = ce
      .parse('\\int_{-3}^{-2} \\frac{1}{\\sqrt{x^2-1}}\\,dx')
      .evaluate();
    expect(neg.N().re).toBeCloseTo(0.4457892771142693, 12);
  });
});

describe('INTEGRATE: ∫ xᵐ over √(c + d·x²) with a symbolic d is not handled (CE-2978)', () => {
  const ce = engine;
  // The sign of d chooses the form (arsinh, ln or arcsin). The arcsin form
  // assumes d < 0, and has the wrong slope for c < 0 < d.
  test.each([
    '\\frac{1}{\\sqrt{a+bx^2}}',
    '\\frac{x^2}{\\sqrt{a+bx^2}}',
    '\\frac{x^4}{\\sqrt{a+bx^2}}',
  ])('∫ %s dx', (latex) =>
    expect(ce.parse(`\\int ${latex}\\,dx`).evaluate().operator).toBe(
      'Integrate'
    )
  );

  test('a symbolic c with d < 0 keeps the arcsin form', () => {
    const F = ce.parse('\\int \\frac{x^2}{\\sqrt{a-x^2}}\\,dx').evaluate();
    expect(F.toString()).toBe(
      '1/2 * a * arcsin(x * sqrt(1 / a)) - 1/2 * x * sqrt(-x^2 + a)'
    );
    const h = 1e-5;
    const at = (x: number) => F.subs({ a: 4, x }).N().re;
    for (const x0 of [-1.5, 0.5, 1]) {
      const slope = (at(x0 + h) - at(x0 - h)) / (2 * h);
      expect(slope).toBeCloseTo(x0 ** 2 / Math.sqrt(4 - x0 ** 2), 6);
    }
  });
});

describe('INTEGRATE: an antiderivative called with two lists pairs the elements (CE-3279)', () => {
  const X = ['List', 1, 2];
  const P = ['List', 10, 100];
  const x2p = ['Multiply', ['Power', 'x', 2], 'p'];

  function call(body: unknown, args: unknown[], numeric = false): string {
    const ce = new ComputeEngine();
    ce.assign('F', ce.box(['Function', body, 'x', 'p'] as never));
    const expr = ce.box(['F', ...args] as never);
    return (numeric ? expr.N() : expr.evaluate()).toString();
  }

  test('the issue as written', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'F',
      ce.box([
        'Function',
        ['Integrate', ['Multiply', ['Power', 'x', 2], 'p'], 'x'],
        'x',
        'p',
      ])
    );
    expect(
      ce
        .box(['F', ['List', 1, 2], ['List', 10, 100]])
        .evaluate()
        .toString()
    ).toBe('[10/3,800/3]');
  });

  // Each element is the value of the same function at the two scalars.
  test.each([
    ['x^2 p', ['Integrate', x2p, 'x']],
    ['x^p', ['Integrate', ['Power', 'x', 'p'], 'x']],
    ['sin(px)', ['Integrate', ['Sin', ['Multiply', 'p', 'x']], 'x']],
    ['x + p', ['Integrate', ['Add', 'x', 'p'], 'x']],
    ['p', ['Integrate', 'p', 'x']],
    ['|xp|', ['Integrate', ['Abs', ['Multiply', 'x', 'p']], 'x']],
    ['a sum that holds an integral', ['Add', ['Integrate', x2p, 'x'], 'p']],
    [
      'an integral of an integral',
      ['Integrate', ['Integrate', ['Multiply', 'x', 'p'], 'x'], 'x'],
    ],
    [
      'an integral of a derivative',
      ['Integrate', ['D', ['Multiply', ['Power', 'x', 3], 'p'], 'x'], 'x'],
    ],
  ])('%s', (_name, body) => {
    expect(call(body, [X, P])).toBe(
      `[${call(body, [1, 10])},${call(body, [2, 100])}]`
    );
    expect(call(body, [1, P])).toBe(
      `[${call(body, [1, 10])},${call(body, [1, 100])}]`
    );
    expect(call(body, [X, 10])).toBe(
      `[${call(body, [1, 10])},${call(body, [2, 10])}]`
    );
  });

  test('a numeric approximation', () => {
    expect(call(['Integrate', x2p, 'x'], [X, P], true)).toBe(
      '[3.33333333333333333333,266.666666666666666667]'
    );
  });

  test('lists of different lengths are an error, as for the integrand', () => {
    const args = [['List', 1, 2, 3], P];
    expect(call(x2p, args)).toBe('Error("incompatible-dimensions", "3 vs 2")');
    // Integration can move the constant factor p ahead of the primitive.
    expect(call(['Integrate', x2p, 'x'], args)).toMatch(
      /^Error\("incompatible-dimensions", "(2 vs 3|3 vs 2)"\)$/
    );
  });

  test('a scalar coefficient preserves pairing of the other arguments', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Integrate', ['Multiply', 'x', 'p', 'q'], 'x'],
      'x',
      'p',
      'q',
    ]);
    expect(ce.box(['Apply', f, X, P, 2]).evaluate().json).toEqual([
      'List',
      10,
      400,
    ]);
  });

  test('each supplied exponent selects its own antiderivative', () => {
    const body = ['Integrate', ['Power', 'x', 'p'], 'x'];
    expect(call(body, [1, -1])).toBe('0');
    expect(call(body, [X, ['List', -1, 1]])).toBe('[0,2]');
  });

  test('a global coefficient has its value in the integral', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 5);
    const ax = ['Multiply', 'a', 'x'];
    const value = (expr: unknown) =>
      ce
        .box(expr as never)
        .evaluate()
        .toString();
    expect(value(['Integrate', ax, 'x'])).toBe('5/2 * x^2');
    ce.assign('F', ce.box(['Function', ['Integrate', ax, 'x'], 'x'] as never));
    expect(value(['F', 2])).toBe('10');
    // The value of the exponent selects the logarithm.
    ce.assign('n', -1);
    ce.assign(
      'G',
      ce.box(['Function', ['Integrate', ['Power', 'x', 'n'], 'x'], 'x'])
    );
    expect(value(['G', 1])).toBe('0');
  });

  test('a list read by an operator that does not map', () => {
    const body = ['Integrate', ['Multiply', ['At', 'p', 1], 'x'], 'x'];
    expect(call(body, [X, P])).toBe('[5,20]');
  });
});

// The exponents of two powers of `u` cannot always be added, because the sum
// can have another value for a negative `u`. The product has the
// antiderivative of a power all the same.
describe('Products of powers of one linear base (CE-4074)', () => {
  test.each([
    ['\\sqrt{x}\\cdot x^{2/3}', '6/13 * x^(5/3) * sqrt(x)'],
    ['\\frac{\\sqrt{x}}{\\sqrt[3]{x}}', '6/7 * x^(2/3) * sqrt(x)'],
    ['\\sqrt{x+1}(x+1)^{2/3}', '6/13 * (x + 1)^(5/3) * sqrt(x + 1)'],
    ['\\left(x^{5/6}\\right)^2', '3/8 * sqrt(x) * x^(13/6)'],
    ['x\\sqrt{x+1}(x+1)^{2/3}', undefined],
  ])('∫ %s dx', (integrand, expected) => {
    const ce = new ComputeEngine();
    const f = ce.parse(integrand);
    const F = ce.function('Integrate', [f, ce.symbol('x')]).evaluate();
    expect(F.has('Integrate')).toBe(false);
    if (expected !== undefined) expect(F.toString()).toBe(expected);
    // The derivative of F is the integrand, also for a negative base
    const h = 1e-4;
    for (const x of [2.3, -1.7]) {
      const [a, b] = [F.subs({ x: x + h }).N(), F.subs({ x: x - h }).N()];
      const value = f.subs({ x }).N();
      expect((a.re - b.re) / (2 * h)).toBeCloseTo(value.re, 5);
      expect((a.im - b.im) / (2 * h)).toBeCloseTo(value.im, 5);
    }
  });

  test('a small exponent is not the logarithmic case at a large tolerance', () => {
    const ce = new ComputeEngine();
    ce.tolerance = 0.01;
    const f = ce.parse('\\int \\frac{\\sqrt{x}}{x^{149/99}} dx').evaluate();
    expect(f.toString()).toBe('(-198x^(49/99)) / sqrt(x)');
  });
});
