import { engine } from '../../../utils';
import { ComputeEngine } from '../../../../src/compute-engine';

function evaluate(expr: string): string {
  return engine.parse(expr).evaluate().toString();
}
function N(expr: string): number {
  const result = engine.parse(expr).N();
  if (result.operator === 'Measurement') return result.op1.re;
  return result.re;
}

describe('IMPROPER INTEGRATION (ROADMAP B3)', () => {
  // The new B2 antiderivatives + special values at ±∞ (Erf(∞)=1,
  // arctan(±∞)=±π/2, FresnelC/S(∞)=½) make these exact via bound
  // substitution — no separate limit machinery needed.
  test('∫₀^∞ e^(−x²) → √π/2 (Gaussian, via Erf(∞)=1)', () =>
    expect(evaluate('\\int_0^\\infty e^{-x^2} dx')).toMatchInlineSnapshot(
      `1/2 * sqrt(pi)`
    ));

  test('∫_{−∞}^∞ e^(−x²) → √π', () =>
    expect(
      evaluate('\\int_{-\\infty}^\\infty e^{-x^2} dx')
    ).toMatchInlineSnapshot(`sqrt(pi)`));

  test('∫₀^∞ e^(−x) → 1', () =>
    expect(evaluate('\\int_0^\\infty e^{-x} dx')).toMatchInlineSnapshot(`1`));

  test('∫₁^∞ 1/x² → 1', () =>
    expect(evaluate('\\int_1^\\infty \\frac{1}{x^2} dx')).toMatchInlineSnapshot(
      `1`
    ));

  test('∫₀^∞ 1/(1+x²) → π/2 (via arctan(∞)=π/2)', () =>
    expect(
      evaluate('\\int_0^\\infty \\frac{1}{1+x^2} dx')
    ).toMatchInlineSnapshot(`1/2 * pi`));

  test('∫_{−∞}^∞ 1/(1+x²) → π', () =>
    expect(
      evaluate('\\int_{-\\infty}^\\infty \\frac{1}{1+x^2} dx')
    ).toMatchInlineSnapshot(`pi`));

  test('∫₀^∞ 1/(x²+4) → π/4', () =>
    expect(
      evaluate('\\int_0^\\infty \\frac{1}{x^2+4} dx')
    ).toMatchInlineSnapshot(`1/4 * pi`));

  // Fresnel-family improper integrals: ∫₀^∞ cos(x²) = ∫₀^∞ sin(x²) = √(π/8).
  // Previously blocked by ∞ / (Pi-derived finite constant) → NaN in the bound
  // substitution (the FresnelC argument is Divide(√2·∞, √π)). Exact via the
  // ∞/finite-nonzero divide rule; finiteness now also propagates structurally
  // so √π reports isFinite = true (see the 'isFinite propagation' block).
  test('∫₀^∞ cos(x²) → √(π/8) (Fresnel C, via FresnelC(∞)=½)', () => {
    const F = engine.parse('\\int_0^\\infty \\cos(x^2) dx').evaluate();
    expect(F.toString()).toMatchInlineSnapshot(`sqrt(2)/4 * sqrt(pi)`);
    // Numericize the exact closed form (not numeric re-integration).
    expect(F.N().re).toBeCloseTo(Math.sqrt(Math.PI / 8), 12);
  });

  test('∫₀^∞ sin(x²) → √(π/8) (Fresnel S, via FresnelS(∞)=½)', () =>
    expect(evaluate('\\int_0^\\infty \\sin(x^2) dx')).toMatchInlineSnapshot(
      `sqrt(2)/4 * sqrt(pi)`
    ));

  // `poly(y)·e^{−c·y}` antiderivative terms make the ∞ endpoint an `∞·0`
  // indeterminate that naive substitution collapses to NaN. These resolve via
  // the limit lim_{y→∞} F(y) = 0 (exp decay beats polynomial growth) rather
  // than leaking NaN or falling back to quadrature.
  test('∫₀^∞ y² e^(−y) → 2 (Γ(3), was NaN)', () =>
    expect(evaluate('\\int_0^\\infty y^2 e^{-y} dy')).toMatchInlineSnapshot(
      `2`
    ));

  test('∫₀^∞ y³ e^(−y) → 6 (Γ(4), was NaN)', () =>
    expect(evaluate('\\int_0^\\infty y^3 e^{-y} dy')).toMatchInlineSnapshot(
      `6`
    ));

  test('∫ₓ^∞ y e^(−y) → e^(−x)(x+1) (symbolic bound, was NaN)', () =>
    expect(evaluate('\\int_x^\\infty y e^{-y} dy')).toMatchInlineSnapshot(
      `x * e^(-x) + e^(-x)`
    ));

  // With a symbolic rate `s`, the leak `e^{(−∞)·s}` is 0 for `s > 0`, and
  // the polynomial factor left `∞·0`: the Laplace transform of `t` was
  // `If(0 < s, NaN)` (CE-3168). The limit is taken term by term.
  test('∫₀^∞ t e^(−st) → 1/s² under 0 < s (CE-3168)', () =>
    expect(evaluate('\\int_0^\\infty t e^{-st} dt')).toMatchInlineSnapshot(
      `If(0 < s, s^(-2))`
    ));

  test('∫₀^∞ t³ e^(−st) → 6/s⁴ under 0 < s (CE-3168)', () =>
    expect(evaluate('\\int_0^\\infty t^3 e^{-st} dt')).toMatchInlineSnapshot(
      `If(0 < s, 6 / s^4)`
    ));

  test('∫₀^∞ (t+1) e^(−st), a sum in a quotient of the antiderivative (CE-3168)', () =>
    expect(evaluate('\\int_0^\\infty (t+1) e^{-st} dt')).toMatchInlineSnapshot(
      `If(0 < s, (1 / s + 1) / s)`
    ));

  test('∫₁^∞ t e^(−st), a finite bound with a nonzero value (CE-3168)', () =>
    expect(evaluate('\\int_1^\\infty t e^{-st} dt')).toMatchInlineSnapshot(
      `If(0 < s, e^(-s) / s + e^(-s) / s^2)`
    ));

  test('∫_{−∞}^0 t e^(st) and ∫₀^∞ t e^(st): the sign of the guard (CE-3168)', () => {
    expect(evaluate('\\int_{-\\infty}^0 t e^{st} dt')).toMatchInlineSnapshot(
      `If(0 < s, -(s^(-2)))`
    );
    expect(evaluate('\\int_0^\\infty t e^{st} dt')).toMatchInlineSnapshot(
      `If(0 < -s, s^(-2))`
    );
  });

  test('∫_{−∞}^∞ t e^(−st) has no value for any s: unevaluated (CE-3168)', () =>
    expect(
      engine.parse('\\int_{-\\infty}^\\infty t e^{-st} dt').evaluate().operator
    ).toBe('Integrate'));

  test('∫₀^∞ (e^(−st) + e^(2st)) needs s > 0 and s < 0: unevaluated (CE-3168)', () =>
    expect(
      engine
        .parse('\\int_0^\\infty (e^{-st}+e^{2st}) dt')
        .evaluate().operator
    ).toBe('Integrate'));

  test('∫₀^∞ t sin(t) e^(−st), a term that is not P(t)·e^(ct), stays unevaluated (CE-3168)', () =>
    expect(
      engine.parse('\\int_0^\\infty t \\sin(t) e^{-st} dt').evaluate().operator
    ).toBe('Integrate'));

  test('∫₀^∞ t e^(−st) at s = 3 agrees with the closed form (CE-3168)', () => {
    const F = engine.parse('\\int_0^\\infty t e^{-st} dt').evaluate();
    expect(F.op2.subs({ s: 3 }).N().re).toBeCloseTo(1 / 9, 12);
    expect(N('\\int_0^\\infty t e^{-3t} dt')).toBeCloseTo(1 / 9, 12);
  });

  // χ²-tail shape (k=5): the antiderivative (an Erf form) needs both Erf(∞)=1
  // and lim_{y→∞} poly·e^{−y/2}=0 at the ∞ endpoint. The built-in
  // antiderivative can't close this integrand (no Erf), so on the shared engine
  // it stays inert — but must never leak NaN. (The Rubi-closed exact form is
  // asserted in integration-rules-substitutions.test.ts.)
  test('∫ₓ^∞ y^(3/2) e^(−y/2) never leaks NaN (was NaN)', () => {
    const F = engine.parse('\\int_x^\\infty y^{3/2} e^{-y/2} dy').evaluate();
    expect(F.isNaN).not.toBe(true);
    expect(['Add', 'Integrate']).toContain(F.operator);
  });
});

describe('INTEGRATE: interior pole', () => {
  // The fundamental theorem of calculus needs a bounded integrand. When the
  // integrand blows up at a point STRICTLY INSIDE the bounds, differencing an
  // antiderivative reports a finite value for a divergent integral. The
  // `Integrate` handler answers `+∞`/`−∞` when the integrand keeps one sign
  // across the pole, and `NaN` when it changes sign (the integral
  // has no value).

  const evaluated = (latex: string) =>
    new ComputeEngine().parse(latex).evaluate();

  test('1/t across zero is NaN (was 0)', () => {
    const result = evaluated('\\int_{-1}^{1} \\frac{1}{t} dt');
    expect(result.toString()).toBe('NaN');
  });

  test('1/t^2 across zero diverges to +∞ (was -2)', () => {
    const result = evaluated('\\int_{-1}^{1} \\frac{1}{t^2} dt');
    expect(result.toString()).toBe('+oo');
  });

  test('t^-3 across zero is NaN (negative Power exponent)', () => {
    const result = evaluated('\\int_{-1}^{1} t^{-3} dt');
    expect(result.toString()).toBe('NaN');
  });

  test('1/(t-1) across its pole is NaN (was -ln(2))', () => {
    const result = evaluated('\\int_{-1}^{2} \\frac{1}{t-1} dt');
    expect(result.toString()).toBe('NaN');
  });

  test('1/(t^2-1) across both poles is NaN (was -ln(3))', () => {
    const result = evaluated('\\int_{-2}^{2} \\frac{1}{t^2-1} dt');
    expect(result.toString()).toBe('NaN');
  });

  test('pole outside the bounds keeps its closed form', () => {
    expect(evaluated('\\int_{1}^{2} \\frac{1}{t} dt').toString()).toBe('ln(2)');
    expect(evaluated('\\int_{0}^{1} \\frac{1}{t+1} dt').toString()).toBe(
      'ln(2)'
    );
    expect(evaluated('\\int_{2}^{3} \\frac{1}{t-1} dt').toString()).toBe(
      'ln(2)'
    );
  });

  test('denominator with no real root keeps its closed form', () => {
    expect(evaluated('\\int_{-1}^{1} \\frac{1}{t^2+1} dt').toString()).toBe(
      '1/2 * pi'
    );
  });

  test('a cancelling denominator is not a pole', () => {
    // (t²−1)/(t−1) = t+1 is bounded at t = 1, so the numeric confirmation
    // rejects the root of the denominator and the closed form survives.
    expect(evaluated('\\int_{-1}^{1} \\frac{t^2-1}{t-1} dt').toString()).toBe(
      '2'
    );
  });

  test('a pole AT a bound is not interior', () => {
    // Improper but the engine answers these; unchanged by the check. The
    // last one is the one-sided limit of the antiderivative `t·ln t − t`
    // at `0` (see `improperEndpointValue`).
    expect(evaluated('\\int_{0}^{1} \\frac{1}{\\sqrt{t}} dt').toString()).toBe(
      '2'
    );
    expect(evaluated('\\int_{0}^{1} \\frac{1}{t} dt').toString()).toBe('+oo');
    expect(evaluated('\\int_{0}^{1} \\ln t \\, dt').toString()).toBe('-1');
  });

  test('a pole at a bound with a free symbol in the other bound', () => {
    // `∫₀ᵃ dt/t` is `+∞` for `a > 0` and `−∞` for `a < 0`: with no sign
    // known for `a`, the integral stays unevaluated (it was `+∞`).
    expect(evaluated('\\int_{0}^{a} \\frac{1}{t} dt').operator).toBe(
      'Integrate'
    );
  });

  test('a denominator with a free symbol may have a pole inside', () => {
    // The roots of `t² + x` are `±√(−x)`, inside `[−1, 1]` for
    // `−1 ≤ x ≤ 0`, where the integral diverges: the integral stays
    // unevaluated.
    expect(evaluated('\\int_{-1}^{1} \\frac{1}{t^2+x} dt').operator).toBe(
      'Integrate'
    );
  });

  test('circular functions of a linear argument', () => {
    // tan/sec blow up at π/2 + kπ, cot/csc and a sin/cos denominator at kπ.
    // Each one changes sign across its pole: the integral has no value.
    expect(evaluated('\\int_{0}^{2} \\tan t \\, dt').toString()).toBe(
      'NaN'
    );
    expect(evaluated('\\int_{0}^{2} \\sec t \\, dt').toString()).toBe(
      'NaN'
    );
    expect(evaluated('\\int_{1}^{4} \\cot t \\, dt').toString()).toBe(
      'NaN'
    );
    // No antiderivative is found for these two: they stay unevaluated.
    expect(evaluated('\\int_{0}^{2} \\frac{1}{\\cos t} dt').operator).toBe(
      'Integrate'
    );
    expect(evaluated('\\int_{1}^{4} \\frac{1}{\\sin t} dt').operator).toBe(
      'Integrate'
    );
    // No pole in range: unchanged.
    expect(evaluated('\\int_{1}^{2} \\csc t \\, dt').operator).not.toBe(
      'Integrate'
    );
    expect(evaluated('\\int_{0}^{\\pi} \\sin t \\, dt').toString()).toBe('2');
    // tan(t/4) first blows up at t = 2π, outside (0, 2).
    expect(evaluated('\\int_{0}^{2} \\tan(t/4) dt').operator).not.toBe(
      'Integrate'
    );
  });

  test('box route and an assigned integration variable', () => {
    // `Integrate` is `lazy`, so on the box route its held operands arrive
    // unbound; and the integration variable is value-shielded, so a global
    // `t := 5` must not substitute into the pole check either.
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['Integrate', ['Divide', 1, 'x'], ['Limits', 'x', -1, 1]])
        .evaluate()
        .toString()
    ).toBe('NaN');
    expect(
      ce
        .box(['Integrate', ['Divide', 1, 'x'], ['Limits', 'x', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('ln(2)');

    const assigned = new ComputeEngine();
    assigned.assign('t', 5);
    expect(
      assigned.parse('\\int_{-1}^{1} \\frac{1}{t} dt').evaluate().toString()
    ).toBe('NaN');
    expect(
      assigned.parse('\\int_{1}^{2} \\frac{1}{t} dt').evaluate().toString()
    ).toBe('ln(2)');
  });

  test('.N() still reports a quadrature estimate for a divergent integral', () => {
    // The inert `Integrate` is the EVALUATE answer only; the numeric route is
    // unchanged, and is at least honest about its error bar.
    const n = new ComputeEngine().parse('\\int_{-1}^{1} \\frac{1}{t} dt').N();
    // No value at all: the integrand changes sign across the pole.
    expect(n.isNaN).toBe(true);
  });
});

describe('INTEGRATE: interior pole — hyperbolic, reciprocal and near-bound families', () => {
  const ce = new ComputeEngine();
  const inert = (latex: string) => ce.parse(latex).evaluate().has('Integrate');

  test('a hyperbolic pole of a linear argument is detected', () => {
    // csch² is positive on both sides of its pole: the integral diverges
    // to +∞, which is what the handler now answers.
    expect(
      ce.parse('\\int_{-1}^{1} \\csch^2 t\\,dt').evaluate().toString()
    ).toBe('+oo');
    // coth changes sign across its pole: the integral has no value.
    expect(
      ce.parse('\\int_{-1}^{1} \\coth t\\,dt').evaluate().toString()
    ).toBe('NaN');
    expect(inert('\\int_{-1}^{1} \\frac{1}{\\sinh t} dt')).toBe(true);
  });

  test('the zeros of a circular divisor are poles: 1/tan is not canonicalized to cot', () => {
    expect(inert('\\int_{-1}^{1} \\frac{1}{\\tan t} dt')).toBe(true);
  });

  test('a root 1e-10 inside a bound is an interior pole, not an endpoint', () => {
    expect(
      ce.parse('\\int_0^1 (t-10^{-10})^{-2} dt').evaluate().toString()
    ).toBe('+oo');
  });

  test('a pole steep enough to overflow both samples is still a pole', () => {
    expect(ce.parse('\\int_{-1}^{1} t^{-300} dt').evaluate().toString()).toBe(
      '+oo'
    );
  });

  test('a double root AT the bound is an endpoint pole: the integral diverges to +oo', () => {
    // Not an interior pole: the one-sided limit at the bound decides, with
    // the sign of the integrand inside the interval.
    expect(
      ce.parse('\\int_0^1 \\frac{1}{(t-1)^2} dt').evaluate().toString()
    ).toBe('+oo');
  });
});

describe('INTEGRATE: a divergent integral is reported as such by evaluate() and N()', () => {
  const ce = new ComputeEngine();

  test('one-signed across the pole: ±∞ on both routes', () => {
    expect(
      ce.parse('\\int_{-1}^{1} \\frac{1}{t^2} dt').evaluate().toString()
    ).toBe('+oo');
    expect(ce.parse('\\int_{-1}^{1} \\frac{1}{t^2} dt').N().toString()).toBe(
      '+oo'
    );
    expect(ce.parse('\\int_{-1}^{1} \\frac{1}{t^4} dt').N().toString()).toBe(
      '+oo'
    );
    expect(
      ce.parse('\\int_{-1}^{1} -\\frac{1}{t^2} dt').evaluate().toString()
    ).toBe('-oo');
    expect(ce.parse('\\int_{-1}^{1} -\\frac{1}{t^2} dt').N().toString()).toBe(
      '-oo'
    );
  });

  test('sign-changing across the pole: NaN under evaluate(), NaN under N()', () => {
    // The Cauchy principal value of ∫₋₁¹ dt/t is 0, but the integral itself
    // has no value; the quadrature used to report `−1.4 ± 3.6`.
    expect(
      ce.parse('\\int_{-1}^{1} \\frac{1}{t} dt').evaluate().toString()
    ).toBe('NaN');
    expect(ce.parse('\\int_{-1}^{1} \\frac{1}{t} dt').N().isNaN).toBe(true);
    // sec is positive before π/2 and negative after: +∞ − ∞.
    expect(ce.parse('\\int_0^2 \\sec t\\,dt').N().isNaN).toBe(true);
  });

  test('a float in a bound gives NaN', () => {
    // A float nested in a bound, or held by a bound symbol, was not seen.
    const engine = new ComputeEngine();
    const at = (lower: unknown) =>
      engine
        .box(['Integrate', ['Divide', 1, 't'], ['Limits', 't', lower, 1]] as any)
        .evaluate();
    expect(at(-1).isNaN).toBe(true);
    for (const lower of [-1.5, ['Negate', ['Sin', 1.5]], 'b']) {
      if (lower === 'b') engine.assign('b', -1.5);
      const value = at(lower);
      expect(value.isNaN).toBe(true);
    }
  });

  test('a clean integral still integrates numerically', () => {
    expect(ce.parse('\\int_1^2 \\frac{1}{t} dt').N().re).toBeCloseTo(
      Math.LN2,
      10
    );
  });
});

describe('INTEGRATE: divergence verdict — orientation, sign crossings, truncation, iterated form', () => {
  const ce = new ComputeEngine();

  test('reversed bounds negate the infinity on both routes', () => {
    expect(
      ce.parse('\\int_{1}^{-1} \\frac{1}{t^2} dt').evaluate().toString()
    ).toBe('-oo');
    expect(ce.parse('\\int_{1}^{-1} \\frac{1}{t^2} dt').N().toString()).toBe(
      '-oo'
    );
    expect(ce.parse('\\int_{1}^{-1} -\\frac{1}{t^2} dt').N().toString()).toBe(
      '+oo'
    );
  });

  test('a zero between the samples does not hide the pole', () => {
    // 1/t − 1/(2000t²) is positive at t = 0.01 and negative at t = 0.0001 on
    // its way to −∞ from both sides; the closed form would answer 1/1000.
    const e = ce.parse(
      '\\int_{-1}^{1} \\left(\\frac{1}{t} - \\frac{1}{2000 t^2}\\right) dt'
    );
    expect(e.evaluate().toString()).toBe('-oo');
    expect(e.N().toString()).toBe('-oo');
  });

  test('a pole lattice cut short yields no direction: inert / NaN', () => {
    // sec² has 127 poles in [−200, 200], more than the enumeration cap; the
    // integral diverges, but the unexamined poles could go either way.
    const e = ce.parse('\\int_{-200}^{200} t \\sec^2(t)\\,dt');
    expect(e.evaluate().operator).toBe('Integrate');
    expect(e.N().isNaN).toBe(true);
  });

  test('the iterated form checks each constant-bound dimension', () => {
    expect(
      ce
        .box([
          'Integrate',
          ['Sec', 'x'],
          ['Limits', 'y', 0, 1],
          ['Limits', 'x', 0, 2],
        ])
        .N().isNaN
    ).toBe(true);
    expect(
      ce
        .box([
          'Integrate',
          ['Power', 'x', -2],
          ['Limits', 'y', 0, 1],
          ['Limits', 'x', -1, 1],
        ])
        .N()
        .toString()
    ).toBe('+oo');
    // A pole the integrand shows only jointly with the other variable is not
    // claimed: the quadrature runs as before.
    const joint = ce
      .box([
        'Integrate',
        ['Divide', 'y', ['Square', 'x']],
        ['Limits', 'y', 0, 1],
        ['Limits', 'x', 1, 2],
      ])
      .N();
    expect(joint.operator).toBe('Measurement');
  });

  test('a spare Function parameter is refused before the pole check runs', () => {
    ce.assign('q', ce.number(0));
    const r = ce
      .box([
        'Integrate',
        ['Function', ['Divide', 1, ['Add', ['Square', 'x'], 'q']], 'x', 'q'],
        ['Limits', 'x', -1, 1],
      ])
      .N();
    expect(r.operator).toBe('Integrate');
  });
});

describe('INTEGRATE: interior pole with an infinite bound', () => {
  // A pole at a finite point is inside `(−∞, b)` when it is less than `b`.
  // Before the interior-pole check accepted an infinite bound, these
  // integrals were differenced at the bounds and got a finite value.
  const ce = new ComputeEngine();
  const ev = (latex: string) => ce.parse(latex).evaluate().toString();
  const n = (latex: string) => ce.parse(latex).N().toString();

  test('a sign change across the pole has no value (was 1/2)', () => {
    expect(ev('\\int_{-1}^{\\infty} \\frac{1}{x^3} dx')).toBe('NaN');
    expect(n('\\int_{-1}^{\\infty} \\frac{1}{x^3} dx')).toBe('NaN');
  });

  test('a positive integrand with a pole diverges to +oo (was 0)', () => {
    expect(ev('\\int_{-\\infty}^{\\infty} \\frac{1.5}{x^2} dx')).toBe('+oo');
    expect(n('\\int_{-\\infty}^{\\infty} \\frac{1.5}{x^2} dx')).toBe('+oo');
    expect(ev('\\int_{-1}^{\\infty} \\frac{1}{x^2} dx')).toBe('+oo');
  });

  test('a float operand with no value gives NaN (was 0 and -0.75)', () => {
    expect(ev('\\int_{-\\infty}^{\\infty} \\frac{1.5}{x^3} dx')).toBe('NaN');
    expect(ev('\\int_{-\\infty}^{1} \\frac{1.5}{x^3} dx')).toBe('NaN');
    expect(n('\\int_{-\\infty}^{1} \\frac{1.5}{x^3} dx')).toBe('NaN');
  });

  test('reversed bounds negate the infinity', () => {
    expect(ev('\\int_{\\infty}^{-1} \\frac{1}{x^2} dx')).toBe('-oo');
  });

  test('a pole lattice in an infinite range is found', () => {
    expect(ev('\\int_{1}^{\\infty} \\tan(x) dx')).toBe('NaN');
  });

  test('a tail that diverges with the other sign leaves no direction', () => {
    // `+∞` at the pole and `−∞` from the tail: the integral stays inert.
    expect(ev('\\int_{-1}^{\\infty} \\frac{1}{x^2} - 1 dx')).toContain('int');
    // The tail is negative but integrable: the pole decides.
    expect(ev('\\int_{-1}^{\\infty} \\frac{1}{x^4} - \\frac{1}{x^2} dx')).toBe(
      '+oo'
    );
  });

  test('integrals with no interior pole keep their value', () => {
    expect(ev('\\int_{1}^{\\infty} \\frac{1}{x^2} dx')).toBe('1');
    expect(ev('\\int_{-\\infty}^{-1} \\frac{1}{x^2} dx')).toBe('1');
    expect(ev('\\int_{0}^{\\infty} e^{-x} dx')).toBe('1');
    expect(ev('\\int_{-\\infty}^{\\infty} \\frac{1}{1+x^2} dx')).toBe('pi');
    // A removable singularity is not a pole.
    expect(ev('\\int_{-\\infty}^{\\infty} \\frac{\\sin(x)}{x} dx')).toBe('pi');
    // A pole AT the finite bound is an endpoint pole, not an interior one.
    expect(ev('\\int_{0}^{\\infty} \\frac{1}{x^2} dx')).toBe('+oo');
  });
});

describe('INTEGRATE: a pole at a constant such as π', () => {
  const ce = new ComputeEngine();
  const integral = (body: unknown, lo: unknown, hi: unknown) =>
    ce.box(['Integrate', body, ['Limits', 'y', lo, hi]] as any);
  const inverseSquare = (c: string) => ['Power', ['Subtract', 'y', c], -2];

  test('a pole at π inside the bounds diverges, on both routes', () => {
    // Before: `-1/π - 1/(4 - π)`, a NEGATIVE value for a positive integrand.
    const e = integral(inverseSquare('Pi'), 0, 4);
    expect(e.evaluate().toString()).toBe('+oo');
    expect(e.N().toString()).toBe('+oo');
    expect(integral(inverseSquare('Pi'), 4, 0).evaluate().toString()).toBe(
      '-oo'
    );
    expect(integral(inverseSquare('Pi'), 4, 0).N().toString()).toBe('-oo');
    expect(
      integral(inverseSquare('ExponentialE'), 0, 4).evaluate().toString()
    ).toBe('+oo');
    expect(
      ce.parse('\\int_0^4 (y-\\pi)^{-2}\\,dy').evaluate().toString()
    ).toBe('+oo');
  });

  test('a sign change across a pole at π leaves no value', () => {
    const e = integral(['Divide', 1, ['Subtract', 'y', 'Pi']], 0, 4);
    expect(e.evaluate().toString()).toBe('NaN');
    expect(e.N().isNaN).toBe(true);
  });

  test('a pole at π outside the bounds keeps the closed form', () => {
    // ∫₀³ (y − π)⁻² dy = 1/(π − 3) − 1/π ≈ 6.744203419747
    const expected = 1 / (Math.PI - 3) - 1 / Math.PI;
    const e = integral(inverseSquare('Pi'), 0, 3);
    const exact = e.evaluate();
    expect(exact.toString()).toBe('-1 / pi - 1 / (3 - pi)');
    expect(exact.N().re).toBeCloseTo(expected, 12);
    const n = e.N();
    expect(
      (n.operator === 'Measurement' ? n.op1 : n).re
    ).toBeCloseTo(expected, 10);
  });

  test('a pole at π exactly AT a bound is not a finite value', () => {
    // An endpoint singularity, not an interior pole: the check gives no
    // verdict, and the result must not be a finite number.
    const e = integral(inverseSquare('Pi'), 0, 'Pi');
    expect(e.evaluate().isFinite).not.toBe(true);
    expect(e.N().isFinite).not.toBe(true);
  });

  test('the multi-limit form and NIntegrate find the pole at π', () => {
    const multi = ce.box([
      'Integrate',
      inverseSquare('Pi'),
      ['Limits', 'y', 0, 4],
      ['Limits', 'x', 0, 2],
    ] as any);
    expect(multi.evaluate().toString()).toBe('+oo');
    expect(multi.N().toString()).toBe('+oo');
    const nint = ce.box([
      'NIntegrate',
      ['Function', inverseSquare('Pi'), 'y'],
      0,
      4,
    ] as any);
    expect(nint.evaluate().toString()).toBe('+oo');
    const finite = ce
      .box(['NIntegrate', ['Function', inverseSquare('Pi'), 'y'], 0, 3] as any)
      .evaluate();
    expect(finite.re).toBeCloseTo(1 / (Math.PI - 3) - 1 / Math.PI, 10);
  });
});
