import { engine } from '../../utils';
import { ComputeEngine } from '../../../src/compute-engine';

// The sum of sinc³ over all integers walks 2¹⁶ terms in the interpreter,
// takes seconds, and runs only in the nightly run (CE_NIGHTLY); the other
// doubly-infinite sums run always.
const NIGHTLY = process.env.CE_NIGHTLY === '1';
const testNightly = NIGHTLY ? test : test.skip;

describe('∞ / finite-nonzero divide (B3 Fresnel unblock)', () => {
  // The Divide path returned NaN for an infinite numerator over a finite but
  // symbolic denominator (√π, π, 1/√π), while Multiply already handled
  // ∞·√π → +∞. These keep the two consistent. (Finiteness of those symbolic
  // constants now propagates too — see the 'isFinite propagation' block.)
  test('∞ / π = +∞, ∞ / √π = +∞', () => {
    expect(engine.PositiveInfinity.div(engine.Pi).toString()).toBe('+oo');
    expect(
      engine.PositiveInfinity.div(engine.parse('\\sqrt{\\pi}')).toString()
    ).toBe('+oo');
  });

  test('sign is carried correctly through the divide', () => {
    const sqrtPi = engine.parse('\\sqrt{\\pi}');
    expect(engine.NegativeInfinity.div(sqrtPi).toString()).toBe('-oo');
    expect(engine.PositiveInfinity.div(sqrtPi.neg()).toString()).toBe('-oo');
  });

  test('indeterminate / undefined-sign cases are unchanged', () => {
    // ∞/∞ = NaN, ∞/0 = ~∞, and a could-be-zero constant denominator is left
    // alone (no definite sign ⇒ rule does not fire).
    expect(engine.PositiveInfinity.div(engine.PositiveInfinity).isNaN).toBe(
      true
    );
    expect(engine.PositiveInfinity.div(engine.Zero).toString()).toBe('~oo');
  });
});

describe('isFinite propagation (B3 latent finiteness gap)', () => {
  // Finiteness is now propagated structurally through Sqrt/Root/Power/Divide of
  // finite operands, so finite symbolic constants report isFinite = true before
  // being evaluated to a number (previously undefined). "Definitely nonzero" is
  // established via a known sign (Expression has no isZero getter).
  test('finite symbolic constants are known finite', () => {
    expect(engine.parse('\\sqrt{\\pi}').isFinite).toBe(true);
    expect(engine.parse('\\frac{1}{\\pi}').isFinite).toBe(true);
    expect(engine.expr(['Power', 'Pi', ['Rational', 1, 3]]).isFinite).toBe(
      true
    );
    expect(engine.expr(['Power', 'Pi', 2]).isFinite).toBe(true);
    expect(engine.expr(['Power', 'Pi', 'Pi']).isFinite).toBe(true);
    expect(engine.expr(['Power', 2, 1000]).isFinite).toBe(true);
  });

  test('non-finite operands are not reported finite', () => {
    expect(engine.expr(['Sqrt', engine.PositiveInfinity]).isFinite).toBe(false);
    // ∞/π is +∞ (handled by the divide rule), hence not finite.
    expect(
      engine.expr(['Divide', engine.PositiveInfinity, 'Pi']).isFinite
    ).toBe(false);
  });

  test('cases without a definite verdict stay undefined (conservative)', () => {
    // Free variable x: could be infinite, zero, etc. — finiteness unknown.
    expect(engine.expr(['Divide', 1, 'x']).isFinite).toBeUndefined();
    expect(engine.expr(['Power', 'x', 2]).isFinite).toBeUndefined();
    expect(engine.expr(['Power', 'Pi', 'x']).isFinite).toBeUndefined();
  });

  test('type-provable non-finiteness is reported (not just structural)', () => {
    // `Ln(0)` is −∞. There is no `Ln` case in the structural propagation
    // above, so finiteness comes from the static type (`signed_infinity`,
    // i.e. the infinities). Previously `isFinite` was type-blind here and
    // returned `undefined` even though `.type` proved the value non-finite.
    expect(engine.parse('\\ln(0)').type.toString()).toBe('signed_infinity');
    expect(engine.parse('\\ln(0)').isFinite).toBe(false);
    expect(engine.expr(['Ln', 0]).isFinite).toBe(false);
    expect(engine.parse('\\log(0)').isFinite).toBe(false);

    // Control: the same operator with an undecidable argument is unchanged —
    // `Ln(x)` types `number`, which proves nothing either way.
    expect(engine.expr(['Ln', 'x']).type.toString()).toBe('number');
    expect(engine.expr(['Ln', 'x']).isFinite).toBeUndefined();
  });
});

describe('DOUBLY-INFINITE SUMS', () => {
  // Regression: limits of n = −∞…∞ produced an empty iteration range, so
  // these sums evaluated to 0. These tests assert VALUES, not timing, and run
  // unbounded (no enclosing span); jest's per-test timeout is the hang
  // backstop.
  test('Σ 2^−|n| over all integers = 3', () => {
    const r = engine
      .expr([
        'Sum',
        ['Power', 2, ['Negate', ['Abs', 'n']]],
        ['Limits', 'n', 'NegativeInfinity', 'PositiveInfinity'],
      ])
      .N();
    expect(r.re).toBeCloseTo(3, 10);
  });

  testNightly('Σ sinc³(n) over all integers = 3π/4', () => {
    const r = engine
      .expr([
        'Sum',
        ['Power', ['Sinc', 'n'], 3],
        ['Limits', 'n', 'NegativeInfinity', 'PositiveInfinity'],
      ])
      .N();
    expect(r.re).toBeCloseTo((3 * Math.PI) / 4, 8);
  });

  test('Σ 2^n for n = −∞…−1 = 1 (infinite lower bound, finite upper)', () => {
    const r = engine
      .expr(['Sum', ['Power', 2, 'n'], ['Limits', 'n', 'NegativeInfinity', -1]])
      .N();
    expect(r.re).toBeCloseTo(1, 10);
  });

  test('a DIVERGENT doubly-infinite sum stays unevaluated (no principal value)', () => {
    // Σ n over all of ℤ pairs to 0 at every symmetric step — the Cauchy
    // PRINCIPAL VALUE, not a sum. Only an absolutely convergent series has a
    // well-defined unordered doubly-infinite value, so this stays symbolic
    // (ruled 2026-08-14) rather than answering 0.
    const r = engine
      .expr([
        'Sum',
        'n',
        ['Limits', 'n', 'NegativeInfinity', 'PositiveInfinity'],
      ])
      .N();
    expect(r.operator).toBe('Sum');
  });

  // CE-1285: the absolute series of a sum over ℤ is checked only when its
  // terms have both signs, and the check walks no further than it must.
  const overZ = (body: unknown) =>
    engine
      .expr([
        'Sum',
        body,
        ['Limits', 'n', 'NegativeInfinity', 'PositiveInfinity'],
      ] as any)
      .N();

  test('Σ 1/(n² + 1) over all integers = π·coth(π)', () =>
    expect(overZ(['Divide', 1, ['Add', ['Power', 'n', 2], 1]]).re).toBeCloseTo(
      Math.PI / Math.tanh(Math.PI),
      10
    ));

  test('Σ (−1)^n·2^−|n| over all integers = 1/3 (terms of both signs)', () =>
    expect(
      overZ([
        'Multiply',
        ['Power', -1, 'n'],
        ['Power', 2, ['Negate', ['Abs', 'n']]],
      ]).re
    ).toBeCloseTo(1 / 3, 10));

  test('a sum over ℤ whose halves converge only conditionally stays unevaluated', () =>
    // Each half converges, but the absolute series diverges.
    expect(
      overZ(['Divide', ['Power', -1, 'n'], ['Add', ['Abs', 'n'], 1]]).operator
    ).toBe('Sum'));

  test('Σ n·2^−|n| over all integers = 0 (f(0) = 0, odd body)', () =>
    expect(
      overZ(['Multiply', 'n', ['Power', 2, ['Negate', ['Abs', 'n']]]]).re
    ).toBe(0));

  test('Σ n/(n⁴ + 1) over all integers is exactly 0 (odd body)', () =>
    expect(overZ(['Divide', 'n', ['Add', ['Power', 'n', 4], 1]]).re).toBe(0));

  test('Σ (n − 1)·2^−|n| over all integers = −3 (f(1) = 0)', () =>
    expect(
      overZ([
        'Multiply',
        ['Subtract', 'n', 1],
        ['Power', 2, ['Negate', ['Abs', 'n']]],
      ]).re
    ).toBeCloseTo(-3, 10));

  test('Σ (−1)^n·e^−|n| over all integers = tanh(1/2)', () =>
    expect(
      overZ(['Multiply', ['Power', -1, 'n'], ['Exp', ['Negate', ['Abs', 'n']]]])
        .re
    ).toBeCloseTo(Math.tanh(0.5), 10));

  test('a sum over ℤ with a pole at 0 stays unevaluated', () =>
    expect(overZ(['Divide', 1, ['Power', 'n', 2]]).operator).toBe('Sum'));

  test('a sum over ℤ with one divergent half stays unevaluated', () =>
    expect(overZ(['Power', 2, 'n']).operator).toBe('Sum'));
});

// Binder value-shield convention (ARCHITECTURE.md, "Bound variables, free
// symbols, and assigned values"): a variable bound by `D`/`Integrate`/`Limit`
// is a pure symbol — a same-named GLOBAL assignment (`x := 5`) must not leak
// into the operation OR its result. Any OTHER symbol is free and resolves
// normally. Each case uses a fresh engine (`assign` mutates the engine).
describe('binder value-shield: D / Integrate / Limit keep the bound variable symbolic', () => {
  test('D result stays symbolic in the differentiation variable (box + parse)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    // Was `10` (differentiated to `2x`, then evaluated at `x := 5`).
    expect(
      ce
        .box(['D', ['Power', 'x', 2], 'x'])
        .evaluate()
        .toString()
    ).toBe('2x');
    // The LaTeX derivative is a function applied to `x`, which is 5.
    expect(ce.parse('\\frac{d}{dx}x^2').evaluate().toString()).toBe('10');
    // The global value is intact after the operation.
    expect(ce.box('x').evaluate().toString()).toBe('5');
  });

  test('D preserves written coefficients', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    ce.assign('x', 5);
    // Was `30`; the free coefficient `a` resolves, the bound `x` stays symbolic.
    expect(
      ce
        .box(['D', ['Multiply', 'a', ['Power', 'x', 2]], 'x'])
        .evaluate()
        .toString()
    ).toBe('2a * x');
  });

  test('Integrate: indefinite result stays symbolic in the integration variable', () => {
    const clean = new ComputeEngine();
    const expected = clean
      .box(['Integrate', ['Power', 'x', 2], 'x'])
      .evaluate()
      .toString();
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    // Was `125/3` (antiderivative `x³/3` evaluated at `x := 5`).
    expect(
      ce
        .box(['Integrate', ['Power', 'x', 2], 'x'])
        .evaluate()
        .toString()
    ).toBe(expected);
    expect(ce.box('x').evaluate().toString()).toBe('5');
  });

  test('Integrate: a nested transformer head does not fold the bound variable', () => {
    const clean = new ComputeEngine();
    const expected = clean
      .box(['Integrate', ['Power', 'x', 2], 'x'])
      .evaluate()
      .toString();
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    // Was `25x` (`Simplify(x²)` folded to `25` before integrating).
    expect(
      ce
        .box(['Integrate', ['Simplify', ['Power', 'x', 2]], 'x'])
        .evaluate()
        .toString()
    ).toBe(expected);
  });

  test('Integrate: definite value is independent of the bound variable value', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    // ∫₀¹ x² dx = 1/3; was `0`.
    expect(
      ce
        .box(['Integrate', ['Power', 'x', 2], ['Tuple', 'x', 0, 1]])
        .evaluate()
        .toString()
    ).toBe('1/3');
  });

  test('Integrate preserves written coefficients', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    ce.assign('x', 5);
    // ∫ a·x dx = (a/2)·x² = (3/2)·x², with the bound `x` symbolic.
    expect(
      ce
        .box(['Integrate', ['Multiply', 'a', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toBe('1/2 * a * x^2');
  });

  test('Limit stays symbolic through a nested transformer (box + parse)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    // Was `25` on BOTH routes; the box route also mis-canonicalized because a
    // value-bound `x` dropped out of `.unknowns`.
    expect(
      ce
        .box(['Limit', ['Simplify', ['Power', 'x', 2]], 'x', 0])
        .evaluate()
        .toString()
    ).toBe('0');
    expect(
      ce
        .parse('\\lim_{x\\to 0}\\operatorname{Simplify}(x^2)')
        .evaluate()
        .toString()
    ).toBe('0');
    expect(ce.box('x').evaluate().toString()).toBe('5');
  });
});
