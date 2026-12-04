import { engine } from '../../utils';
import { ComputeEngine } from '../../../src/compute-engine';

// The sum of sinc³ over all integers walks 2¹⁶ terms in the interpreter,
// takes seconds, and runs only in the nightly run (CE_NIGHTLY); the other
// doubly-infinite sums run always.
const NIGHTLY = process.env.CE_NIGHTLY === '1';
const testNightly = NIGHTLY ? test : test.skip;
function evaluate(expr: string): string {
  return engine.parse(expr).evaluate().toString();
}
function N(expr: string): number {
  const result = engine.parse(expr).N();
  if (result.operator === 'Measurement') return result.op1.re;
  return result.re;
}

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

describe('LIMIT', () => {
  expect(
    engine
      .expr(['Limit', ['Function', ['Divide', ['Sin', 'x'], 'x'], 'x'], 0])
      .N().re
  ).toMatchInlineSnapshot(`1`);

  expect(
    engine
      .expr(['Limit', ['Function', ['Divide', ['Sin', 'x'], 'x'], 'x'], 0])
      .N().re
  ).toMatchInlineSnapshot(`1`);

  expect(
    engine
      .expr(['NLimit', ['Function', ['Divide', ['Sin', 'x'], 'x'], 'x'], 0])
      .evaluate().re
  ).toMatchInlineSnapshot(`1.0000000000000002`);

  expect(
    engine.expr(['NLimit', ['Divide', ['Sin', '_'], '_'], 0]).evaluate().re
  ).toMatchInlineSnapshot(`1.0000000000000002`);

  // Should be "1"
  expect(
    engine
      .expr([
        'NLimit',
        ['Function', ['Cos', ['Divide', 1, 'x']], 'x'],
        'Infinity',
      ])
      .evaluate().re
  ).toMatchInlineSnapshot(`1`);

  expect(
    engine.parse('\\lim_{x \\to 0} \\frac{\\sin(x)}{x}').N().re
  ).toMatchInlineSnapshot(`1`);

  // Postfix ^ should be part of the limit body, not applied to the Limit
  test('power inside delimited limit body', () => {
    const expr = engine.parse('\\lim_{x\\to 0}\\left(x\\right)^x');
    // Should be Limit(x^x), not Power(Limit(x), x)
    expect(expr.operator).toBe('Limit');
    expect(expr.latex).toMatchInlineSnapshot(`\\lim_{x\\to0}x^{x}`);
  });

  test('low-confidence numeric limits return NaN (oscillatory function)', () => {
    // sin oscillates at ∞ with no limit: Richardson extrapolation cannot
    // converge, and the error-estimate threshold must reject the meaningless
    // extrapolated value rather than report it confidently.
    const r = engine
      .expr(['NLimit', ['Function', ['Sin', 'x'], 'x'], 'Infinity'])
      .evaluate();
    expect(r.re).toBeNaN();
  });

  test('decaying oscillation converges (sinc at −∞ → 0)', () => {
    // sinc oscillates but |sinc| ≤ 1/|x| → the limit exists and is 0. With
    // the even-series `power=2` transcription bug this stalled to NaN; the
    // Taylor default (`power=1`) converges to ≈0 with a confident estimate.
    const r = engine
      .expr(['NLimit', ['Function', ['Sinc', 'x'], 'x'], 'NegativeInfinity'])
      .evaluate();
    expect(Math.abs(r.re)).toBeLessThan(1e-8);
  });

  test('a function that rises before it decays to 0 has a numeric limit', () => {
    // 7t/(t²+9) peaks near t = 3 (value 1.17 at the peak scale), so the first
    // rungs of the ladder (t = 1, 8, …) lie outside the asymptotic region.
    const r = engine
      .expr([
        'NLimit',
        [
          'Function',
          ['Divide', ['Multiply', 7, 't'], ['Add', ['Square', 't'], 9]],
          't',
        ],
        'PositiveInfinity',
      ])
      .evaluate();
    expect(Math.abs(r.re)).toBeLessThan(1e-8);

    // The imaginary part of (2t + i)/(t - 3i) tends to 0, the real part to 2.
    const c = engine
      .expr([
        'NLimit',
        [
          'Function',
          [
            'Divide',
            ['Add', ['Multiply', 2, 't'], 'ImaginaryUnit'],
            ['Subtract', 't', ['Multiply', 3, 'ImaginaryUnit']],
          ],
          't',
        ],
        'PositiveInfinity',
      ])
      .evaluate();
    expect(c.re).toBeCloseTo(2, 10);
    expect(Math.abs(c.im)).toBeLessThan(1e-8);
  });

  test('variable-bound Sum in a limit at ∞ honors the deadline (γ)', () => {
    // Stage-2 corpus-audit P1 (corpus const_gamma/4644c0): the Richardson
    // ladder samples at x = 8^k, so the compiled Sum ran an ever-longer
    // uninterruptible loop — N() of this limit ran >30 s under a 2 s
    // deadline. With the probe iteration budget the over-budget rungs
    // read as NaN, the ladder stops at its clean prefix, and extrapolation
    // converges to γ from the remaining rungs — in milliseconds.
    // Converging to γ at all is the assertion: without the probe budget the
    // ladder's 8^k rungs run an uninterruptible loop that never returns a
    // value to extrapolate from. The jest per-test timeout is the backstop.
    const r = engine
      .parse(
        '\\lim_{n\\to\\infty} \\left(\\sum_{k=1}^{n} \\frac{1}{k} - \\ln n\\right)'
      )
      .N();
    expect(r.re).toBeCloseTo(0.5772156649015329, 9); // Euler–Mascheroni γ
  }, 30_000);

  test('variable-bound Sum in a limit at ∞ is bounded by the probe budget with NO deadline (γ)', () => {
    // Deadline-free sibling of the test above. The Richardson ladder cannot
    // interrupt a single compiled `Sum` sample from the outside, so the
    // LIMIT_PROBE_ITERATION_BUDGET compiled into that sample is the SOLE
    // protection: with no deadline armed (no enclosing span), an unbudgeted
    // Sum whose bound is 8^k would run an ever-longer uninterruptible loop and
    // hang. The budget makes the over-budget rungs read as NaN, the ladder
    // stops at its clean prefix, and extrapolation still converges to γ — in
    // ms. A regression in the budget would hang here rather than hide behind a
    // deadline.
    const ce = new ComputeEngine();
    // As above, the value IS the assertion — an unbudgeted Sum never yields
    // one — and the jest per-test timeout is the backstop.
    const r = ce
      .parse(
        '\\lim_{n\\to\\infty} \\left(\\sum_{k=1}^{n} \\frac{1}{k} - \\ln n\\right)'
      )
      .N();
    expect(r.re).toBeCloseTo(0.5772156649015329, 9); // Euler–Mascheroni γ
  }, 30_000);

  test('variable-bound Sum in a limit at ∞ honors the deadline (π)', () => {
    // Stage-2 corpus-audit P1, second corpus entry (pi/dea83d):
    // lim (4/n²)·Σ_{k=1}^n √(n²−k²) = π (quarter-disc Riemann sum; the √
    // singularity at k=n limits the ladder's convergence to ~1e-8).
    const r = engine
      .parse(
        '\\lim_{n\\to\\infty} \\frac{4}{n^2}\\sum_{k=1}^{n} \\sqrt{n^2-k^2}'
      )
      .N();
    expect(r.re).toBeCloseTo(Math.PI, 7);
  });

  test('ROADMAP B7: catastrophic cancellation returns NaN, never spurious 0', () => {
    // lim_{x→∞} (e^(x·e^(−x)/(e^(−x)+e^(−2x²/(x+1)))) − eˣ)/x = −e² (Gruntz).
    // The two eˣ terms cancel to exactly 0 around x≈40 and overflow to NaN past
    // x≈710, so naive Richardson sampling used to report a confident `0`.
    const f1 = engine.expr([
      'Limit',
      [
        'Function',
        [
          'Divide',
          [
            'Subtract',
            [
              'Exp',
              [
                'Divide',
                ['Multiply', 'x', ['Exp', ['Negate', 'x']]],
                [
                  'Add',
                  ['Exp', ['Negate', 'x']],
                  [
                    'Exp',
                    [
                      'Divide',
                      ['Multiply', -2, ['Square', 'x']],
                      ['Add', 'x', 1],
                    ],
                  ],
                ],
              ],
            ],
            ['Exp', 'x'],
          ],
          'x',
        ],
        'x',
      ],
      'PositiveInfinity',
    ]);
    expect(f1.N().re).toBeNaN();

    // lim_{x→∞} x·ln(x)·ln(x·eˣ−x²)²/ln(ln(x²+2·e^(e^(3x³·ln x)))) = 1/e. The
    // triple exponential overflows for any x≳2, so every sample on the
    // geometric ladder reads 0 while the true value lives near x≈1.5.
    const f2 = engine.expr([
      'Limit',
      [
        'Function',
        [
          'Divide',
          [
            'Multiply',
            'x',
            ['Ln', 'x'],
            [
              'Square',
              [
                'Ln',
                ['Subtract', ['Multiply', 'x', ['Exp', 'x']], ['Square', 'x']],
              ],
            ],
          ],
          [
            'Ln',
            [
              'Ln',
              [
                'Add',
                ['Square', 'x'],
                [
                  'Multiply',
                  2,
                  [
                    'Exp',
                    ['Exp', ['Multiply', 3, ['Power', 'x', 3], ['Ln', 'x']]],
                  ],
                ],
              ],
            ],
          ],
        ],
        'x',
      ],
      'PositiveInfinity',
    ]);
    expect(f2.N().re).toBeNaN();
  });

  describe('ROADMAP B8: symbolic limits (exact closed forms)', () => {
    const INF = 'PositiveInfinity';
    // Build Limit[ body, x -> point ] and return its symbolic evaluate() result.
    const lim = (body: any, point: any) =>
      engine.expr(['Limit', ['Function', body, 'x'], point]).evaluate();

    test('finite point: removable singularity via L’Hôpital', () => {
      expect(lim(['Divide', ['Sin', 'x'], 'x'], 0).re).toBe(1);
      expect(lim(['Divide', ['Subtract', ['Exp', 'x'], 1], 'x'], 0).re).toBe(1);
      // two L’Hôpital steps
      expect(
        lim(['Divide', ['Subtract', 1, ['Cos', 'x']], ['Power', 'x', 2]], 0).re
      ).toBe(0.5);
    });

    test('finite point: exact polynomial / factored value', () => {
      expect(lim(['Add', ['Power', 'x', 2], 1], 2).re).toBe(5);
      expect(
        lim(
          ['Divide', ['Subtract', ['Power', 'x', 3], 8], ['Subtract', 'x', 2]],
          2
        ).re
      ).toBe(12);
    });

    test('at infinity: rational functions', () => {
      const r = [
        'Divide',
        ['Add', ['Multiply', 2, ['Power', 'x', 2]], 3],
        ['Subtract', ['Power', 'x', 2], 1],
      ];
      expect(lim(r, INF).re).toBe(2);
      expect(lim(['Divide', ['Add', 'x', 1], ['Power', 'x', 2]], INF).re).toBe(
        0
      );
      expect(
        lim(['Divide', ['Power', 'x', 2], ['Add', 'x', 1]], INF).isInfinity
      ).toBe(true);
    });

    test('at infinity: growth-order (poly vs exp vs log)', () => {
      // eˣ overtakes x¹⁰⁰ only near x≈700 — numeric probing alone gets this wrong
      expect(
        lim(['Divide', ['Exp', 'x'], ['Power', 'x', 100]], INF).isInfinity
      ).toBe(true);
      expect(lim(['Divide', ['Power', 'x', 100], ['Exp', 'x']], INF).re).toBe(
        0
      );
      expect(lim(['Divide', ['Ln', 'x'], 'x'], INF).re).toBe(0);
    });

    test('at infinity: 1^∞ exponentials → e^a', () => {
      const e = lim(['Power', ['Add', 1, ['Divide', 1, 'x']], 'x'], INF);
      expect(e.N().re).toBeCloseTo(Math.E, 10);
      const e2 = lim(['Power', ['Add', 1, ['Divide', 2, 'x']], 'x'], INF);
      expect(e2.N().re).toBeCloseTo(Math.exp(2), 10);
    });

    test('Wester B8: dominant-term cases SymPy solves', () => {
      // (3ˣ+5ˣ)^{1/x} → 5 (dominant exponential base)
      expect(
        lim(
          [
            'Power',
            ['Add', ['Power', 3, 'x'], ['Power', 5, 'x']],
            ['Divide', 1, 'x'],
          ],
          INF
        ).re
      ).toBe(5);
      // ln x/(sin x + ln x) → 1 (bounded sin x is negligible)
      expect(
        lim(['Divide', ['Ln', 'x'], ['Add', ['Sin', 'x'], ['Ln', 'x']]], INF).re
      ).toBe(1);
    });

    test('oscillatory / non-evaluable stays out of the way (numeric NaN)', () => {
      // sin x at ∞ has no limit; symbolic returns undefined, numeric → NaN.
      expect(
        engine.expr(['Limit', ['Function', ['Sin', 'x'], 'x'], INF]).N().re
      ).toBeNaN();
    });
  });

  describe('Wolfram-style 3-arg Limit(expr, var, point)', () => {
    test('canonicalizes identically to the 2-arg form', () => {
      const threeArg = engine.box([
        'Limit',
        ['Divide', ['Sin', 'x'], 'x'],
        'x',
        0,
      ]);
      const twoArg = engine.box(['Limit', ['Divide', ['Sin', 'x'], 'x'], 0]);
      expect(threeArg.json).toEqual(twoArg.json);
    });

    test('sin(x)/x as x → 0 evaluates to 1', () => {
      expect(
        engine.box(['Limit', ['Divide', ['Sin', 'x'], 'x'], 'x', 0]).evaluate()
          .re
      ).toBe(1);
    });

    test('(1 - cos x)/x² as x → 0 evaluates to 1/2 (matches 2-arg)', () => {
      const body = ['Divide', ['Subtract', 1, ['Cos', 'x']], ['Power', 'x', 2]];
      const threeArg = engine
        .box(['Limit', body, 'x', 0])
        .evaluate()
        .toString();
      const twoArg = engine.box(['Limit', body, 0]).evaluate().toString();
      expect(threeArg).toEqual(twoArg);
      expect(threeArg).toBe('1/2');
    });

    test('directional/pole case 1/x as x → 0 matches 2-arg (stays symbolic)', () => {
      const body = ['Divide', 1, 'x'];
      const threeArg = engine
        .box(['Limit', body, 'x', 0])
        .evaluate()
        .toString();
      const twoArg = engine.box(['Limit', body, 0]).evaluate().toString();
      expect(threeArg).toEqual(twoArg);
    });

    test('a symbol in second position is the variable, also when the expression does not contain it', () => {
      // CE-1433: `a` is not in `1/x`, and `Limit(1/x, a, 1)` is still the
      // limit as a → 1, of a constant in `a`.
      expect(engine.box(['Limit', ['Divide', 1, 'x'], 'a', 1]).json).toEqual([
        'Limit',
        ['Function', ['Block', ['Divide', 1, 'x']], 'a'],
        1,
      ]);
    });

    test('a function literal keeps a symbolic point with a direction', () => {
      // The form that `\lim_{x \to a^+}` makes.
      expect(
        engine.box([
          'Limit',
          ['Function', ['Divide', 1, 'x'], 'x'],
          'a',
          1,
        ]).json
      ).toEqual([
        'Limit',
        ['Function', ['Block', ['Divide', 1, 'x']], 'x'],
        'a',
        1,
      ]);
    });
  });

  describe('ONE-SIDED LIMITS', () => {
    // Regression: `0^+`/`0^-` on the limit point parse as
    // `PseudoInverse(0)`/`Superminus(0)` (generic superscript postfix); in
    // the limit-point position they are direction markers and must unwrap
    // into `Limit`'s direction operand.
    test('1/x as x → 0⁺ is +∞', () =>
      expect(
        engine.parse('\\lim_{x\\to 0^+} \\frac{1}{x}').evaluate().toString()
      ).toBe('+oo'));

    test('1/x as x → 0⁻ is −∞', () =>
      expect(
        engine.parse('\\lim_{x\\to 0^-} \\frac{1}{x}').evaluate().toString()
      ).toBe('-oo'));

    test('braced marker ^{+} parses the same', () =>
      expect(
        engine.parse('\\lim_{x\\to 0^{+}} \\frac{1}{x}').evaluate().toString()
      ).toBe('+oo'));

    test('ln x as x → 0⁺ is −∞', () =>
      expect(
        engine.parse('\\lim_{x\\to 0^+} \\ln x').evaluate().toString()
      ).toBe('-oo'));

    test('rule-arrow function-call form carries the direction', () => {
      expect(
        engine
          .parse('\\mathrm{Limit}(\\frac{1}{x}, x\\to 0^+)')
          .evaluate()
          .toString()
      ).toBe('+oo');
      expect(
        engine
          .parse('\\mathrm{Limit}(\\frac{1}{x}, x\\to 0^-)')
          .evaluate()
          .toString()
      ).toBe('-oo');
    });

    test('two-sided limit is unchanged', () =>
      expect(
        engine.parse('\\lim_{x\\to 0} \\frac{\\sin x}{x}').evaluate().toString()
      ).toBe('1'));

    test('direction serializes as a ^{+}/^{-} marker (round-trip)', () => {
      expect(engine.parse('\\lim_{x\\to 0^+} \\frac{1}{x}').latex).toBe(
        '\\lim_{x\\to0^{+}}\\frac{1}{x}'
      );
      expect(engine.parse('\\lim_{x\\to 0^-} \\frac{1}{x}').latex).toBe(
        '\\lim_{x\\to0^{-}}\\frac{1}{x}'
      );
    });

    test('a symbolic point with a direction round-trips', () =>
      expect(engine.parse('\\lim_{x\\to a^+} \\frac{1}{x-a}').latex).toBe(
        '\\lim_{x\\to a^{+}}\\frac{1}{x-a}'
      ));

    test('superscript +/− outside a limit point keep their meanings', () => {
      expect(engine.parse('A^+').json).toEqual(['PseudoInverse', 'A']);
      expect(engine.parse('3^-').json).toEqual(['Superminus', 3]);
    });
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
    expect(ce.parse('\\frac{d}{dx}x^2').evaluate().toString()).toBe('2x');
    // The global value is intact after the operation.
    expect(ce.box('x').evaluate().toString()).toBe('5');
  });

  test('D shields only the bound variable; free symbols still resolve', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    ce.assign('x', 5);
    // Was `30`; the free coefficient `a` resolves, the bound `x` stays symbolic.
    expect(
      ce
        .box(['D', ['Multiply', 'a', ['Power', 'x', 2]], 'x'])
        .evaluate()
        .toString()
    ).toBe('6x');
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

  test('Integrate: free coefficients still resolve', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    ce.assign('x', 5);
    // ∫ a·x dx = (a/2)·x² = (3/2)·x², with the bound `x` symbolic.
    expect(
      ce
        .box(['Integrate', ['Multiply', 'a', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toBe('3/2 * x^2');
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
