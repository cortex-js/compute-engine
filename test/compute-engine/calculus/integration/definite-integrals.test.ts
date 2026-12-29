import { engine } from '../../../utils';
import { ComputeEngine, compile } from '../../../../src/compute-engine';
import type { Expression as MathJson } from '../../../../src/math-json/types.ts';

function evaluate(expr: string): string {
  return engine.parse(expr).evaluate().toString();
}
function N(expr: string): number {
  const result = engine.parse(expr).N();
  if (result.operator === 'Measurement') return result.op1.re;
  return result.re;
}

/** These resolve symbolically the integrals, then applies the limits. */
describe('DEFINITE INTEGRATION', () => {
  test('basic integration', () =>
    expect(evaluate('\\int_0^1 x^2 dx')).toMatchInlineSnapshot(`1/3`));

  test('cube', () =>
    expect(evaluate('\\int_0^1 x^3 dx')).toMatchInlineSnapshot(`1/4`));

  test('power of n', () =>
    // The parameter-dependent endpoint term `0^(n+1)` (the value of the
    // antiderivative at the lower bound 0) is resolved to its limit 0 under the
    // convergence condition `n + 1 > 0`, so the improper integral emits a
    // restricted value instead of leaking the indeterminate `0^(n+1)`
    // (conditional-values design, Phase 3a).
    expect(evaluate('\\int_0^1 x^n dx')).toMatchInlineSnapshot(
      `If(0 < n + 1, 1 / (n + 1))`
    ));

  test('symbolic bounds', () =>
    expect(evaluate('\\int_a^b x dx')).toMatchInlineSnapshot(
      `-1/2 * a^2 + 1/2 * b^2`
    ));

  // `h` is never assigned in this file (`f` is, in an earlier test, and a
  // declared function is inlined, so its integral would be computed).
  test('unknown integrand with symbolic bounds stays symbolic', () =>
    expect(engine.parse('\\int_a^b h(x)\\mathrm{d}x').evaluate().json)
      .toMatchInlineSnapshot(`
      [
        Integrate,
        [
          Function,
          [
            Block,
            [
              h,
              x,
            ],
          ],
          x,
        ],
        [
          Limits,
          x,
          a,
          b,
        ],
      ]
    `));

  test('sin', () =>
    expect(evaluate('\\int_0^1 \\sin x dx')).toMatchInlineSnapshot(
      `1 - cos(1)`
    ));
  test('exp', () =>
    expect(evaluate('\\int_0^1 e^x dx')).toMatchInlineSnapshot(`-1 + e`));
  test('ln', () =>
    expect(evaluate('\\int_1^2 \\ln x dx')).toMatchInlineSnapshot(
      `-1 + 2ln(2)`
    ));

  // ROADMAP B3: definite integrals whose closed form is a transcendental
  // constant are now exact (the antiderivative + bound substitution no longer
  // numericizes ln/arctan). Previously these returned floats (≈0.693, ≈0.785).
  test('1/x → ln(2)', () =>
    expect(evaluate('\\int_1^2 \\frac{1}{x} dx')).toMatchInlineSnapshot(
      `ln(2)`
    ));

  test('1/(x²+1) → π/4', () =>
    expect(evaluate('\\int_0^1 \\frac{1}{x^2+1} dx')).toMatchInlineSnapshot(
      `1/4 * pi`
    ));
});

// Regression for CORRECTNESS_FINDINGS P0-1: when no antiderivative can be
// found, `evaluate()` must keep the definite integral inert (symbolic) rather
// than wrapping the inert `Integrate` in `EvaluateAt`. Beta-reducing the
// integrand at the bounds used to capture the integration variable and
// collapse the integral to a WRONG finite value (0 / 10 / NaN below), while
// `.N()` (quadrature) stays correct.
describe('UNINTEGRABLE DEFINITE INTEGRALS STAY SYMBOLIC (P0-1)', () => {
  test('∫₋₁¹ √(1−x²)/(1+x²) dx stays symbolic (was 0)', () => {
    const F = engine
      .parse('\\int_{-1}^1 \\frac{\\sqrt{1-x^2}}{1+x^2} dx')
      .evaluate();
    expect(F.has('Integrate')).toBe(true); // inert, NOT the wrong value 0
    expect(F.N().op1.re).toBeCloseTo(1.3012838, 1); // π(√2−1), via quadrature
  });

  test('∫₋₁¹ (√(1−x²)/(1+x²) + 5) dx stays symbolic (was 10)', () => {
    const F = engine
      .parse('\\int_{-1}^1 \\left(\\frac{\\sqrt{1-x^2}}{1+x^2} + 5\\right) dx')
      .evaluate();
    // The integrable `+5` term must NOT be silently dropped.
    expect(F.has('Integrate')).toBe(true);
    expect(F.N().op1.re).toBeCloseTo(11.3012838, 1);
  });

  test('∫₀¹ (1/ln t + 1/(1−t) − ln ln(1/t)) dt stays symbolic (was NaN)', () => {
    const F = engine
      .parse(
        '\\int_0^1 \\left(\\frac{1}{\\ln t} + \\frac{1}{1-t} - \\ln\\ln\\frac{1}{t}\\right) dt'
      )
      .evaluate();
    expect(F.has('Integrate')).toBe(true);
    expect(F.N().op1.re).toBeCloseTo(1.1544313, 1); // 2·γ (Euler–Mascheroni)
  });

  // Controls: the found-antiderivative path (including symbolic bounds added
  // in commit 9b818ec8) must keep producing exact closed forms.
  test('control: ∫₀¹ x² dx = 1/3 (exact)', () =>
    expect(evaluate('\\int_0^1 x^2 dx')).toBe('1/3'));

  test('control: ∫₀^π sin x dx = 2 (exact)', () =>
    expect(evaluate('\\int_0^{\\pi} \\sin x dx')).toBe('2'));

  test('control: ∫₀^a x dx = a²/2 (symbolic bounds, exact)', () =>
    expect(evaluate('\\int_0^a x dx')).toBe('1/2 * a^2'));

  test('control: nested ∫₁²∫₃⁴ x·y dx dy = 21/4 (exact)', () =>
    expect(evaluate('\\int_1^2\\int_3^4 x y \\, dx \\, dy')).toBe('21/4'));
});

describe('INTEGRATE: Abs and Sign of a linear argument (issue #352)', () => {
  // The antiderivative of such an integrand can have a `Sign(u)` term, which
  // jumps where `u` changes sign. A definite integral is split at those
  // points, so the jump is not added to the result. Expected values checked
  // with mpmath quadrature.
  const ce = new ComputeEngine();
  const ev = (s: string) => ce.parse(s).evaluate();

  test('∫_{−π}^{π} |x| cos x dx = −4', () => {
    expect(ev('\\int_{-\\pi}^{\\pi} |x|\\cos x\\,dx').toString()).toBe('-4');
  });

  test('∫_{−π}^{π} |x| e^{−ix} dx = −4', () => {
    expect(ev('\\int_{-\\pi}^{\\pi} |x| e^{-ix}\\,dx').toString()).toBe('-4');
  });

  test('∫_{−1}^{1} |x| cos x dx = 2(cos 1 + sin 1) − 2', () => {
    const v = ev('\\int_{-1}^{1} |x|\\cos x\\,dx');
    expect(v.has('Sign')).toBe(false);
    expect(v.has('Integrate')).toBe(false);
    expect(v.N().re).toBeCloseTo(2 * (Math.cos(1) + Math.sin(1)) - 2, 12);
  });

  test('reversed bounds: ∫_{π}^{−π} |x| cos x dx = 4', () => {
    expect(ev('\\int_{\\pi}^{-\\pi} |x|\\cos x\\,dx').toString()).toBe('4');
  });

  test('kink at a bound: ∫_0^π |x| cos x dx = −2', () => {
    expect(ev('\\int_0^{\\pi} |x|\\cos x\\,dx').toString()).toBe('-2');
  });

  test('∫_0^2 |x − 1| x dx = 1', () => {
    expect(ev('\\int_0^2 |x-1| x\\,dx').toString()).toBe('1');
  });

  test('∫_{−1}^{1} sgn(x) x dx = 1', () => {
    expect(ev('\\int_{-1}^{1} \\operatorname{sgn}(x) x\\,dx').toString()).toBe(
      '1'
    );
  });

  test('∫_{−2}^{3} |2x − 1| dx = 25/2', () => {
    expect(ev('\\int_{-2}^{3} |2x-1|\\,dx').toString()).toBe('25/2');
  });

  test('two kinks: ∫_{−1}^{1} |x|·|x − 1/2| dx = 17/24', () => {
    expect(ev('\\int_{-1}^{1} |x|\\cdot|x-\\frac12|\\,dx').toString()).toBe(
      '17/24'
    );
  });

  test('kink outside the bounds: ∫_1^2 |x| cos x dx = ∫_1^2 x cos x dx', () => {
    const v = ev('\\int_1^2 |x|\\cos x\\,dx');
    expect(v.isSame(ev('\\int_1^2 x\\cos x\\,dx'))).toBe(true);
    expect(v.N().re).toBeCloseTo(
      2 * Math.sin(2) + Math.cos(2) - Math.sin(1) - Math.cos(1),
      12
    );
  });

  test('unchanged: ∫_{−π}^{π} |x| dx = π², ∫_0^π x cos x dx = −2', () => {
    expect(ev('\\int_{-\\pi}^{\\pi} |x|\\,dx').toString()).toBe('pi^2');
    expect(ev('\\int_0^{\\pi} x\\cos x\\,dx').toString()).toBe('-2');
  });

  test('unchanged: ∫_0^a |x| dx with a symbolic bound has a closed form', () => {
    expect(ev('\\int_0^a |x|\\,dx').toString()).toBe('1/2 * a * |a|');
  });

  test('unchanged: the indefinite integral keeps its Sign term', () => {
    expect(ev('\\int |x|\\cos x\\,dx').toString()).toBe(
      'sin(x) * |x| + cos(x) * Sign(x)'
    );
  });

  test('∫_{−1}^{1} |x| sin|x| dx = 2(sin 1 − cos 1)', () => {
    // Each piece needs `∫ x·sin(±x) dx`, which needs the antiderivative of a
    // sine with a linear argument during integration by parts.
    const v = ev('\\int_{-1}^{1} |x|\\sin(|x|)\\,dx');
    expect(v.has('Integrate')).toBe(false);
    expect(v.N().re).toBeCloseTo(2 * (Math.sin(1) - Math.cos(1)), 12);
  });

  // The antiderivative `sin(x)|x| + cos(x)·sgn(x)` jumps at 0, and whether 0
  // is between the bounds cannot be decided: the value is the difference of
  // an antiderivative made continuous at 0, correct for every value of the
  // symbol (CE-158.2).
  const at = (v: ReturnType<typeof ev>, name: string, x: number) =>
    v.subs({ [name]: x }).N().re;

  test('undecided kink: ∫_2^a |x| cos x dx for a of each sign', () => {
    const v = ev('\\int_2^a |x|\\cos x\\,dx');
    expect(v.has('Integrate')).toBe(false);
    const k = 2 - 2 * Math.sin(2) - Math.cos(2);
    // a ≥ 0: ∫_2^a x cos x dx. a < 0: the pieces [2, 0] and [0, a].
    for (const a of [0.7, 2, 5])
      expect(at(v, 'a', a)).toBeCloseTo(
        a * Math.sin(a) + Math.cos(a) - 2 * Math.sin(2) - Math.cos(2),
        12
      );
    expect(at(v, 'a', 0)).toBeCloseTo(1 - 2 * Math.sin(2) - Math.cos(2), 12);
    for (const a of [-3, -0.5])
      expect(at(v, 'a', a)).toBeCloseTo(-a * Math.sin(a) - Math.cos(a) + k, 12);
  });

  test('undecided kink: ∫_0^1 |x − c| cos x dx for c on each side', () => {
    const v = ev('\\int_0^1 |x-c|\\cos x\\,dx');
    expect(v.has('Integrate')).toBe(false);
    // ∫ (x − c) cos x dx = (x − c) sin x + cos x.
    const g = (c: number, x: number) => (x - c) * Math.sin(x) + Math.cos(x);
    for (const c of [-2, 0])
      expect(at(v, 'c', c)).toBeCloseTo(g(c, 1) - g(c, 0), 12);
    for (const c of [1, 1.7])
      expect(at(v, 'c', c)).toBeCloseTo(g(c, 0) - g(c, 1), 12);
    for (const c of [0.3, 0.5])
      expect(at(v, 'c', c)).toBeCloseTo(g(c, 0) - 2 * g(c, c) + g(c, 1), 12);
  });

  test('undecided kink: ∫_{−a}^{a} |x| cos x dx = 2·sgn(a)·(a sin a + cos a − 1)', () => {
    const v = ev('\\int_{-a}^{a} |x|\\cos x\\,dx');
    expect(v.has('Integrate')).toBe(false);
    for (const a of [-2, 0, 1.5])
      expect(at(v, 'a', a)).toBeCloseTo(
        2 * Math.sign(a) * (a * Math.sin(a) + Math.cos(a) - 1),
        12
      );
  });

  test('undecided kink: ∫_c^5 |x| e^{−x} dx for c of each sign', () => {
    const v = ev('\\int_c^5 |x| e^{-x}\\,dx');
    expect(v.has('Integrate')).toBe(false);
    // ∫ x e^{−x} dx = −(x + 1) e^{−x}, and ∫ −x e^{−x} dx is its negative.
    const g = (x: number) => -(x + 1) * Math.exp(-x);
    for (const c of [0.5, 3])
      expect(at(v, 'c', c)).toBeCloseTo(g(5) - g(c), 12);
    for (const c of [-2, -0.5])
      expect(at(v, 'c', c)).toBeCloseTo(g(5) - 2 * g(0) + g(c), 12);
  });

  test('undecided kink, infinite bound: ∫_c^∞ |x| e^{−x} dx (CE-2664)', () => {
    // The antiderivative has `Sign(x)` terms: their limit at ∞ is 1.
    const v = ev('\\int_c^\\infty |x| e^{-x}\\,dx');
    expect(v.has('Integrate')).toBe(false);
    expect(v.has('Limit')).toBe(false);
    // c ≥ 0: (c + 1) e^{−c}. c < 0: 2 − (c + 1) e^{−c}.
    for (const c of [0, 0.5, 3])
      expect(at(v, 'c', c)).toBeCloseTo((c + 1) * Math.exp(-c), 12);
    for (const c of [-2, -0.5])
      expect(at(v, 'c', c)).toBeCloseTo(2 - (c + 1) * Math.exp(-c), 12);
  });

  test('two undecided kinks: ∫_{−2}^{b} (|x| + |x − 1|) cos x dx', () => {
    const v = ev('\\int_{-2}^b (|x| + |x-1|)\\cos x\\,dx');
    expect(v.has('Integrate')).toBe(false);
    // The reference splits at the kinks 0 and 1, which are known for a
    // numeric `b`.
    for (const b of [-3, -0.5, 0, 0.4, 1, 2, 4])
      expect(at(v, 'b', b)).toBeCloseTo(
        ev(`\\int_{-2}^{${b}} (|x| + |x-1|)\\cos x\\,dx`).N().re,
        8
      );
  });

  test('kinks whose order is not known stay inert', () => {
    // The kinks 0 and c + 1 coincide for c = −1.
    expect(ev('\\int_{c}^{3} (|x| + |x-c-1|)\\cos x\\,dx').operator).toBe(
      'Integrate'
    );
  });

  test('undecided kink decided by an assumption: a > 0', () => {
    const ce2 = new ComputeEngine();
    ce2.assume(ce2.parse('a > 0'));
    const v = ce2.parse('\\int_2^a |x|\\cos x\\,dx').evaluate();
    expect(v.has('Sign')).toBe(false);
    expect(v.has('Abs')).toBe(false);
    expect(v.toString()).toBe('a * sin(a) + cos(a) - 2sin(2) - cos(2)');
  });

  test('equal bounds give 0', () => {
    expect(ev('\\int_1^1 |x|\\cos x\\,dx').toString()).toBe('0');
    expect(ev('\\int_0^0 |x|\\cos x\\,dx').toString()).toBe('0');
    expect(ev('\\int_a^a |x|\\cos x\\,dx').toString()).toBe('0');
  });

  test('equal bounds give 0 under .N()', () => {
    // The numeric route cannot evaluate the symbolic bound `a`: the test
    // for equal bounds must come first.
    expect(ce.parse('\\int_a^a |x|\\,dx').N().toString()).toBe('0');
    expect(ce.parse('\\int_a^a |x|\\cos x\\,dx').N().toString()).toBe('0');
  });

  test('inner integral in a product: ∫_0^1 x·(∫_{−1}^{1} x² dx) dx = 1/3', () => {
    const v = ce
      .box([
        'Integrate',
        [
          'Multiply',
          'x',
          ['Integrate', ['Power', 'x', 2], ['Limits', 'x', -1, 1]],
        ],
        ['Limits', 'x', 0, 1],
      ])
      .evaluate();
    expect(v.toString()).toBe('1/3');
  });

  test('parse route: ∫_0^1 x ∫_{−1}^{1} |x| dx dx = 1/2', () => {
    expect(ev('\\int_0^1 x\\int_{-1}^{1}|x|\\,dx\\,dx').toString()).toBe('1/2');
  });

  test('nested integral with the same variable name: value 1', () => {
    // The inner `x` is bound by the inner integral: ∫_{−1}^{1} |x| dx = 1,
    // then ∫_0^1 1 dx = 1.
    const v = ce
      .box([
        'Integrate',
        ['Integrate', ['Abs', 'x'], ['Limits', 'x', -1, 1]],
        ['Limits', 'x', 0, 1],
      ])
      .evaluate();
    expect(v.toString()).toBe('1');
  });

  test('nested integral with the same variable name: inner |x| is not replaced', () => {
    // The outer split must not replace the `|x|` of the inner integral by
    // `x`: that gave `∫_{−a}^{a} x cos x dx = 0`. The inner integral is
    // `2·sgn(a)·(a sin a + cos a − 1)` (see the undecided-kink tests above).
    const v = ce
      .box([
        'Integrate',
        [
          'Integrate',
          ['Multiply', ['Abs', 'x'], ['Cos', 'x']],
          ['Limits', 'x', ['Negate', 'a'], 'a'],
        ],
        ['Limits', 'x', 0, 1],
      ])
      .evaluate();
    expect(v.has('Integrate')).toBe(false);
    for (const a of [-2, 1.5])
      expect(v.subs({ a }).N().re).toBeCloseTo(
        2 * Math.sign(a) * (a * Math.sin(a) + Math.cos(a) - 1),
        12
      );
  });

  test('nested integral with a different inner name still splits', () => {
    // ∫_{−1}^{1} (∫_0^1 |x|·y dy) dx = 1/2 (mpmath).
    const v = ce
      .box([
        'Integrate',
        ['Integrate', ['Multiply', ['Abs', 'x'], 'y'], ['Limits', 'y', 0, 1]],
        ['Limits', 'x', -1, 1],
      ])
      .evaluate();
    expect(v.toString()).toBe('1/2');
  });

  test('parse route: ∫_{−1}^{1}∫_{−1}^{1} |x − y| dx dy = 8/3', () => {
    expect(ev('\\int_{-1}^{1}\\int_{-1}^{1} |x-y|\\,dx\\,dy').toString()).toBe(
      '8/3'
    );
  });

  test('|x + i| has no real kink: the integral stays inert', () => {
    // The value is √2 + arsinh(1) ≈ 2.29559 (mpmath); `u|u|/2` is not an
    // antiderivative of `|u|` for a non-real `u`.
    const e = ce.box([
      'Integrate',
      ['Abs', ['Add', 'x', 'ImaginaryUnit']],
      ['Limits', 'x', -1, 1],
    ]);
    expect(e.evaluate().operator).toBe('Integrate');
    expect(e.N().re).toBeCloseTo(Math.SQRT2 + Math.asinh(1), 10);
    expect(
      ce
        .box(['Integrate', ['Abs', ['Add', 'x', 'ImaginaryUnit']], 'x'])
        .evaluate().operator
    ).toBe('Integrate');
    expect(ev('\\int_{-1}^{1} |x|\\,dx').toString()).toBe('1');
  });
});

describe('INTEGRATE: .N() keeps the integration variable free of an assigned value', () => {
  // A function literal's parameter read outside a call reads the value of a
  // same-named assigned symbol. Compiling `x ↦ |x| cos x` for quadrature with
  // `x := 5` read `x` as positive and dropped the `Abs`.
  test('∫_{−π}^{π} |x| cos x dx with x := 5 is −4 under .N()', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const v = ce.parse('\\int_{-\\pi}^{\\pi} |x|\\cos x\\,dx');
    expect(v.N().re).toBeCloseTo(-4, 12);
    expect(v.evaluate().toString()).toBe('-4');
  });

  test('∫_0^1 x² dx with x := 5 is 1/3 under .N()', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const v = ce.parse('\\int_0^1 x^2\\,dx');
    expect(v.N().re).toBeCloseTo(1 / 3, 12);
  });

  test('iterated: ∫_0^1 ∫_{−1}^{1} |x|·|y| dx dy with x := 5, y := −2 is 1/2', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('y', -2);
    const v = ce.parse('\\int_0^1\\int_{-1}^{1} |x|\\cdot|y|\\,dx\\,dy');
    expect(v.N().re).toBeCloseTo(0.5, 12);
  });
});

describe('INTEGRATE: a limit that names no variable', () => {
  // `Limits(Nothing, a, b)`: the variable is the parameter of the integrand.
  // An integrand with no parameter is a constant `c`, and the integral is
  // `c·(b − a)`. It was `0` under `evaluate()` (the integrand was integrated
  // with respect to the symbol `Nothing`) and stayed unevaluated under `N()`.
  const both = (ce: ComputeEngine, json: MathJson): [string, number] => {
    const e = ce.box(json);
    const n = e.N();
    return [
      e.evaluate().toString(),
      n.operator === 'Measurement' ? n.op1.re : n.re,
    ];
  };

  test('∫_0^1 2 is 2 under evaluate() and N()', () => {
    const [exact, numeric] = both(new ComputeEngine(), [
      'Integrate',
      2,
      ['Limits', 'x', 0, 1],
    ]);
    expect(exact).toBe('2');
    expect(numeric).toBeCloseTo(2, 12);
  });

  test('∫_1^3 2 is 4, and ∫_0^∞ 0 is 0', () => {
    const ce = new ComputeEngine();
    expect(both(ce, ['Integrate', 2, ['Limits', 'x', 1, 3]])[0]).toBe('4');
    expect(
      both(ce, ['Integrate', 0, ['Limits', 'x', 0, 'PositiveInfinity']])[0]
    ).toBe('0');
  });

  test('∫_0^1 √x is 2/3 under evaluate() and N()', () => {
    const [exact, numeric] = both(new ComputeEngine(), [
      'Integrate',
      ['Sqrt', 'x'],
      ['Limits', 0, 1],
    ]);
    expect(exact).toBe('2/3');
    expect(numeric).toBeCloseTo(2 / 3, 12);
  });

  // A constant has no name to read as a parameter.
  test('a constant with no variable is an error', () => {
    const ce = new ComputeEngine();
    const one: MathJson = ['Integrate', 2, ['Limits', 0, 1]];
    const two: MathJson = ['Integrate', 2, ['Limits', 0, 1], ['Limits', 0, 2]];
    const indefinite: MathJson = ['Integrate', 2, 'Nothing'];
    for (const json of [one, two, indefinite]) {
      expect(ce.box(json).evaluate().operator).toBe('Error');
      expect(ce.box(json).N().operator).toBe('Error');
    }
  });

  test('a name alone is the name of a function: ∫_0^1 x waits for it', () => {
    const ce = new ComputeEngine();
    const v = ce.parse('\\int_0^1 x');
    expect(v.evaluate().operator).toBe('Integrate');
    ce.assign('x', ce.parse('t \\mapsto t^2'));
    expect(v.evaluate().toString()).toBe('1/3');
    // With its variable, it is a formula.
    const w = new ComputeEngine().parse('\\int_0^1 x\\,dx');
    expect(w.evaluate().toString()).toBe('1/2');
    expect(w.N().re).toBeCloseTo(0.5, 12);
  });

  // With `x := 4`, the variable of `∫_0^1 √x` is still `x`: the implicit
  // variable is chosen from the symbols of the integrand, with or without a
  // value, and as a parameter of the integrand it hides the value. The
  // integral is 2/3, as when `x` gets its value after boxing. NIntegrate
  // gives the same value.
  test('with x := 4, ∫_0^1 √x is 2/3 under evaluate(), N() and NIntegrate', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 4);
    const [exact, numeric] = both(ce, [
      'Integrate',
      ['Sqrt', 'x'],
      ['Limits', 0, 1],
    ]);
    expect(exact).toBe('2/3');
    expect(numeric).toBeCloseTo(2 / 3, 12);
    expect(
      ce.box(['NIntegrate', ['Sqrt', 'x'], 0, 1]).evaluate().re
    ).toBeCloseTo(2 / 3, 12);
  });

  test('two limits: ∫∫ x·y with no variable, and ∫∫ 2 dx dy, agree under N()', () => {
    const ce = new ComputeEngine();
    const xy: MathJson = [
      'Integrate',
      ['Multiply', 'x', 'y'],
      ['Limits', 0, 1],
      ['Limits', 0, 2],
    ];
    const [exact, numeric] = both(ce, xy);
    expect(exact).toBe('1');
    expect(numeric).toBeCloseTo(1, 12);
    const [exact2, numeric2] = both(ce, [
      'Integrate',
      2,
      ['Limits', 'x', 0, 1],
      ['Limits', 'y', 0, 2],
    ]);
    expect(exact2).toBe('4');
    expect(numeric2).toBeCloseTo(4, 12);
  });

  test('a small constant is not zero: ∫_0^∞ 10^-12 is +∞', () => {
    const ce = new ComputeEngine();
    const [exact, numeric] = both(ce, [
      'Integrate',
      ['Power', 10, -12],
      ['Limits', 'x', 0, 1],
    ]);
    expect(exact).toBe('1/1000000000000');
    expect(numeric).toBeCloseTo(1e-12, 20);
    expect(
      both(ce, [
        'Integrate',
        ['Power', 10, -12],
        ['Limits', 'x', 0, 'PositiveInfinity'],
      ])
    ).toEqual(['+oo', Infinity]);
  });

  test('the name of a number is a type error when no variable is named', () => {
    const ce = new ComputeEngine();
    ce.assign('t', 4);
    const e = ce.box(['Integrate', 't', ['Limits', 0, 1]]);
    expect(e.evaluate().operator).toBe('Error');
    // The variable of another name: `t` is 4.
    expect(both(ce, ['Integrate', 't', ['Limits', 'x', 0, 2]])[0]).toBe('8');
  });

  test('two names for two limits are the variables, also with a value', () => {
    const ce = new ComputeEngine();
    ce.assign('t', 4);
    const [exact, numeric] = both(ce, [
      'Integrate',
      ['Multiply', 't', 'x'],
      ['Limits', 0, 1],
      ['Limits', 0, 2],
    ]);
    expect(exact).toBe('1');
    expect(numeric).toBeCloseTo(1, 12);
  });

  test('a typed parameter is the variable: ∫_0^1 (x: real) ↦ x² is 1/3', () => {
    const [exact, numeric] = both(new ComputeEngine(), [
      'Integrate',
      ['Function', ['Power', 'x', 2], ['Typed', 'x', "'real'"]],
      ['Limits', 'Nothing', 0, 1],
    ]);
    expect(exact).toBe('1/3');
    expect(numeric).toBeCloseTo(1 / 3, 12);
  });

  // A limit with no variable takes a parameter that no named limit uses.
  test('named and unnamed limits together', () => {
    const ce = new ComputeEngine();
    // The parameter `y` belongs to the second limit: the first limit has no
    // parameter, and the integrand is constant in it.
    expect(
      both(ce, [
        'Integrate',
        'y',
        ['Limits', 'Nothing', 0, 1],
        ['Limits', 'y', 0, 2],
      ])
    ).toEqual(['2', expect.closeTo(2, 12)]);
    // The first limit takes `b`, the parameter that `Limits(a, 0, 2)` does
    // not use: ∫_0^2 ∫_0^1 b db da = 1.
    expect(
      both(ce, [
        'Integrate',
        ['Function', 'b', 'a', 'b'],
        ['Limits', 'Nothing', 0, 1],
        ['Limits', 'a', 0, 2],
      ])
    ).toEqual(['1', expect.closeTo(1, 12)]);
  });

  test('a bound with the value NaN leaves the integral unevaluated', () => {
    const ce = new ComputeEngine();
    ce.assign('c', ce.NaN);
    const e = ce.box(['Integrate', 2, ['Limits', 'x', 0, 'c']]);
    expect(e.evaluate().operator).toBe('Integrate');
    expect(e.N().operator).toBe('Integrate');
  });

  test('a name whose value is a function is integrated as that function', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.parse('x \\mapsto x^2'));
    // Not `g·1` (an `incompatible-type` error).
    for (const [e, exact, approx] of [
      [ce.parse('\\int_0^1 g'), '1/3', 1 / 3],
      [
        ce.box(['Integrate', 'Sin', ['Limits', 0, 1]]),
        '1 - cos(1)',
        1 - Math.cos(1),
      ],
    ] as const) {
      expect(e.evaluate().toString()).toBe(exact);
      expect(e.N().re).toBeCloseTo(approx, 12);
      expect(compile(e, { fallback: false }).run!()).toBeCloseTo(approx, 12);
    }
  });

  // The variable of an unnamed limit, here the typed parameter `x`, hides
  // the value of the assigned `x`: with `x := 5`, compiling `|x|` for
  // quadrature read `x` as positive and dropped the `Abs`.
  test('with x := 5, ∫_{−π}^{π} (x: real) ↦ |x| cos x is −4', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const [exact, numeric] = both(ce, [
      'Integrate',
      [
        'Function',
        ['Multiply', ['Abs', 'x'], ['Cos', 'x']],
        ['Typed', 'x', "'real'"],
      ],
      ['Limits', 'Nothing', ['Negate', 'Pi'], 'Pi'],
    ]);
    expect(exact).toBe('-4');
    expect(numeric).toBeCloseTo(-4, 12);
  });

  test('N() of a constant over an infinite interval: +∞ and −∞', () => {
    const ce = new ComputeEngine();
    const n = (json: MathJson) => ce.box(json).N().toString();
    expect(
      n([
        'Integrate',
        ['Power', 10, -12],
        ['Limits', 'x', 0, 'PositiveInfinity'],
      ])
    ).toBe('+oo');
    expect(n(['Integrate', -2, ['Limits', 'x', 0, 'PositiveInfinity']])).toBe(
      '-oo'
    );
  });

  // With no closed form, the compiled integral is a quadrature over the
  // variable that the interpreter uses: the parameter `x` of the integrand.
  test('compiled quadrature for an unnamed limit agrees with N()', () => {
    const ce = new ComputeEngine();
    const json: MathJson = [
      'Integrate',
      ['Function', ['Multiply', 'a', ['Sin', ['Sin', 'x']]], 'x'],
      ['Limits', 'Nothing', 0, 1],
    ];
    const compiled = compile(ce.box(json), { fallback: false });
    expect(compiled.success).toBe(true);
    // The interpreter's value with `a` replaced by 2.
    const reference = both(ce, [
      'Integrate',
      ['Function', ['Multiply', 2, ['Sin', ['Sin', 'x']]], 'x'],
      ['Limits', 'Nothing', 0, 1],
    ])[1];
    expect(reference).toBeCloseTo(0.8612122062413813, 10);
    expect(compiled.run?.({ a: 2 })).toBeCloseTo(reference, 10);
    // The interval target uses the same variable: its enclosure holds the
    // value.
    const interval = compile(ce.box(json), {
      to: 'interval-js',
      fallback: false,
    });
    expect(interval.success).toBe(true);
    const r = interval.run?.({ a: 2 }) as {
      value: { lo: number; hi: number };
    };
    expect(r.value.lo).toBeLessThanOrEqual(reference);
    expect(r.value.hi).toBeGreaterThanOrEqual(reference);
  });

  test('∫_0^1 x does not declare x, under evaluate(), N() or compile', () => {
    for (const run of [
      (e: ReturnType<ComputeEngine['box']>) => e.evaluate(),
      (e: ReturnType<ComputeEngine['box']>) => e.N(),
      (e: ReturnType<ComputeEngine['box']>) => compile(e),
    ]) {
      const ce = new ComputeEngine();
      run(ce.parse('\\int_0^1 x'));
      expect(ce.lookupDefinition('x')).toBeUndefined();
    }
  });
});

// The antiderivative, the integration rules and the residue method select a
// function by its name. A user function with the name of a library function
// (`Sin := t ↦ t + 1`) is integrated through its body, as `D` differentiates
// it. When the body cannot replace the call, the integral stays unevaluated.
describe('INTEGRATE: a user function with the name of a library function', () => {
  const shadowing = (names: string[], body = 't \\mapsto t+1') => {
    const ce = new ComputeEngine();
    for (const name of names) {
      ce.declare(name, 'function');
      ce.assign(name, ce.parse(body));
    }
    return ce;
  };

  const definite: [string, number, number, string][] = [
    ['Sin', 0, 1, '3/2'],
    ['Exp', 0, 1, '3/2'],
    ['Ln', 1, 2, '5/2'],
  ];
  for (const [name, lo, hi, value] of definite) {
    test(`∫ ${name}(x) dx over [${lo}, ${hi}] with ${name} := t ↦ t + 1`, () => {
      const ce = shadowing([name]);
      const integral = ce.expr([
        'Integrate',
        [name, 'x'],
        ['Limits', 'x', lo, hi],
      ]);
      expect(integral.evaluate().toString()).toBe(value);
      expect(integral.N().re).toBeCloseTo(integral.evaluate().N().re, 12);
    });
  }

  const indefinite: [string, MathJson, string][] = [
    ['Sin', ['Multiply', 'x', ['Sin', 'x']], '1/3 * x^3 + 1/2 * x^2'],
    ['Exp', ['Exp', 'x'], '1/2 * x^2 + x'],
    ['Ln', ['Ln', 'x'], '1/2 * x^2 + x'],
  ];
  for (const [name, integrand, value] of indefinite) {
    test(`∫ ${JSON.stringify(integrand)} dx with ${name} := t ↦ t + 1`, () => {
      const ce = shadowing([name]);
      expect(ce.expr(['Integrate', integrand, 'x']).evaluate().toString()).toBe(
        value
      );
    });
  }

  test('the parse route integrates the user function', () => {
    const ce = shadowing(['Sin']);
    expect(ce.parse('\\int_0^1 \\sin(x)\\,dx').evaluate().toString()).toBe(
      '3/2'
    );
  });

  // The formula is evaluated first, so the handler runs with the variable.
  test('a user function with an evaluate handler gives its formula', () => {
    const ce = new ComputeEngine();
    ce.declare('Sin', {
      signature: '(number) -> number',
      evaluate: ([t], { engine }) => t.add(engine.One),
    });
    const integral = ce.expr([
      'Integrate',
      ['Sin', 'x'],
      ['Limits', 'x', 0, 1],
    ]);
    expect(integral.evaluate().toString()).toBe('3/2');
    expect(
      ce
        .expr(['Integrate', ['Sin', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toBe('1/2 * x^2 + x');
    expect(integral.N().re).toBeCloseTo(1.5, 12);
  });

  // The body reads a free `x` with no value. The `x` that is left in the result
  // of the call is the integration variable: `∫_0^1 x + x dx = 1`. With the variable `y`, the `x` of the body is the
  // global: `∫_0^1 y + x dy = x + 1/2`.
  test('a body with a free symbol named like the variable reads the variable', () => {
    const ce = shadowing(['Sin'], 't \\mapsto t+x');
    expect(
      ce
        .expr(['Integrate', ['Sin', 'x'], ['Limits', 'x', 0, 1]])
        .evaluate()
        .toString()
    ).toBe('1');
    expect(
      ce
        .expr(['Integrate', ['Sin', 'y'], ['Limits', 'y', 0, 1]])
        .evaluate()
        .toString()
    ).toBe('x + 1/2');
  });

  test('a block local with a library name is a function of the block', () => {
    const ce = new ComputeEngine();
    const integral = ce.expr([
      'Integrate',
      [
        'Block',
        ['Declare', 'Ln', "'function'", ['Function', ['Add', 't', 1], 't']],
        ['Ln', 'x'],
      ],
      ['Limits', 'x', 1, 2],
    ]);
    expect(integral.evaluate().toString()).toBe('5/2');
  });

  test('without a user function, the library rules apply', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .expr(['Integrate', ['Sin', 'x'], ['Limits', 'x', 0, 1]])
        .evaluate()
        .toString()
    ).toBe('1 - cos(1)');
    expect(
      ce
        .expr(['Integrate', ['Multiply', 'x', ['Sin', 'x']], 'x'])
        .evaluate()
        .toString()
    ).toBe('-x * cos(x) + sin(x)');
    expect(
      ce
        .expr(['Integrate', ['Ln', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toBe('-x + x * ln(x)');
    expect(
      ce
        .expr(['Integrate', ['Exp', 'x'], ['Limits', 'x', 0, 1]])
        .evaluate()
        .toString()
    ).toBe('-1 + e');
  });
});

describe('INTEGRATE: exact bounds give an exact value', () => {
  // `F(b) − F(a)` must be built as an exact sum. Built with the `.sub()`
  // method, two different exact numbers such as `4√5` and `8` were folded
  // into a machine float.
  test('an irrational upper bound and an integer lower bound', () => {
    const ce = new ComputeEngine();
    const result = ce
      .box(['Integrate', 4, ['Limits', 'x', 2, ['Sqrt', 5]]])
      .evaluate();
    expect(result.toString()).toBe('-8 + 4sqrt(5)');
  });

  test('two different irrational bounds', () => {
    const ce = new ComputeEngine();
    const result = ce
      .box(['Integrate', 1, ['Limits', 'x', ['Sqrt', 2], ['Sqrt', 3]]])
      .evaluate();
    expect(result.toString()).toBe('-sqrt(2) + sqrt(3)');
  });

  test('EvaluateAt is exact under evaluate() and a float under N()', () => {
    const ce = new ComputeEngine();
    const at = ce.expr([
      'EvaluateAt',
      ['Function', ['Multiply', 4, 'x'], 'x'],
      2,
      ['Sqrt', 5],
    ]);
    expect(at.evaluate().toString()).toBe('-8 + 4sqrt(5)');
    const n = at.N();
    expect(n.isNumberLiteral).toBe(true);
    expect(n.re).toBeCloseTo(4 * Math.sqrt(5) - 8, 12);
  });

  test('EvaluateAt of a list-valued function is exact in each element', () => {
    const ce = new ComputeEngine();
    const at = ce.expr([
      'EvaluateAt',
      ['Function', ['List', 'x', ['Square', 'x']], 'x'],
      1,
      ['Sqrt', 2],
    ]);
    expect(at.evaluate().toString()).toBe('[-1 + sqrt(2),1]');
  });

  test('the LaTeX route gives the same exact value', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('\\int_2^{\\sqrt5} 4\\,dx').evaluate().toString()).toBe(
      '-8 + 4sqrt(5)'
    );
  });

  // The definite-integral evaluator reads these special values of
  // `F(b) − F(a)`: a NaN starts the limit at an infinite bound, and an
  // infinity starts the check for a pole at a bound.
  test('EvaluateAt folds ∞ − ∞ to a NaN and keeps ~∞', () => {
    const ce = new ComputeEngine();
    const square = ce.expr([
      'EvaluateAt',
      ['Function', ['Square', 'x'], 'x'],
      'NegativeInfinity',
      'PositiveInfinity',
    ]);
    expect(square.evaluate().isNaN).toBe(true);
    const reciprocal = ce.expr([
      'EvaluateAt',
      ['Function', ['Negate', ['Divide', 1, 'x']], 'x'],
      0,
      1,
    ]);
    expect(reciprocal.evaluate().isSame(ce.ComplexInfinity)).toBe(true);
  });
});

describe('INTEGRATE: Abs and Sign of a quadratic argument (CE-158.1)', () => {
  // The interval is split at the real roots of the quadratic. Expected values
  // checked by hand: for example ∫_0^3 |x²−3x+2| dx = 5/6 + 1/6 + 5/6.
  const ce = new ComputeEngine();
  const ev = (s: string) => ce.parse(s).evaluate();

  test.each([
    ['\\int_{-1}^{1} |x^2-\\frac14|\\,dx', '1/2'],
    ['\\int_{0}^{3} |x^2-3x+2|\\,dx', '11/6'],
    ['\\int_{-2}^{2} |x^2+1|\\,dx', '28/3'],
    ['\\int_{-1}^{1} |x^2|\\,dx', '2/3'],
    ['\\int_{-1}^{2} \\operatorname{sgn}(x^2-1)\\,dx', '-1'],
    ['\\int_2^3 x\\operatorname{sgn}(x^2-1)\\,dx', '5/2'],
  ])('%s', (latex, expected) => {
    expect(ev(latex).toString()).toBe(expected);
  });

  test('irrational roots: ∫_0^2 |x²−2| dx = (8√2 − 4)/3', () => {
    const v = ev('\\int_{0}^{2} |x^2-2|\\,dx');
    expect(v.has('Integrate')).toBe(false);
    expect(v.N().re).toBeCloseTo((8 * Math.SQRT2 - 4) / 3, 12);
  });

  test('a symbolic coefficient stays unevaluated', () => {
    expect(ev('\\int_0^1 |x^2-c|\\,dx').operator).toBe('Integrate');
  });
});
