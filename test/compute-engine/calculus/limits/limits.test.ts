import { engine } from '../../../utils.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { isFunction } from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import type { MathJsonExpression } from '../../../../src/math-json/types.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';
import { executeEpsil } from '../../../../src/epsil.js';
import { limit } from '../../../../src/compute-engine/numerics/numeric.js';
import { limit as numericsLimit } from '../../../../src/numerics.js';

describe('Limits at zero and infinity', () => {
  function value(source: string): string {
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.diagnostics).toEqual([]);
    return result.value.toString();
  }

  test.each([
    ['(1/x)^(1/3)', -1, '-oo'],
    ['(1/x)^(2/3)', -1, '+oo'],
    ['(1/x)^(2/3)', 0, '+oo'],
    ['(x+1/x)^(1/3)', -1, '-oo'],
    ['(x+1/x)^(2/3)', -1, '+oo'],
    ['(x+1/x)^(2/3)', 0, '+oo'],
    ['(-1/x)^(3/5)', 1, '-oo'],
    ['(-1/x)^(4/5)', 1, '+oo'],
    ['(1/x)^pi', 1, '+oo'],
    ['(x+1/x)^pi', 1, '+oo'],
    ['0^x', 1, '0'],
    ['sin(x*ln(x))', 1, '0'],
    ['sin(x^x)', 1, 'sin(1)'],
    ['cos(x^x)', 1, 'cos(1)'],
    ['abs(ln(x))^x', 1, '1'],
    ['abs(ln(x))^(1/ln(x))', 1, '1'],
    ['ln(abs(x))', 0, '-oo'],
    ['ln(x)+1/x', 1, '+oo'],
    ['log(sqrt(x),1/2)', 1, '+oo'],
    ['log(-ln(x),1/2)', 1, '-oo'],
    ['log(-ln(x),x)', 1, '0'],
    ['(1/(x*sqrt(x)))^(1/ln(x))', 1, 'e^(-3/2)'],
    ['(-sin(x*ln(x)))^(1/ln(x))', 1, 'e'],
    ['arctan(1/x)', -1, '-1/2 * pi'],
    ['arctan(1/x)^(1/x)', 1, '+oo'],
    ['(2/pi*arctan(1/x))^(1/x)', 1, 'e^(-2 / pi)'],
    ['(2+sin(1/x))^x', 1, '1'],
    ['x^(x*sin(1/x))', 1, '1'],
    ['x*cos(1/x)', 0, '0'],
  ])('limit of %s at zero with direction %s', (body, dir, expected) => {
    expect(value(`limit(${body},x,0,${dir})`)).toBe(expected);
  });

  test('a real pole can have a complex remainder inside Abs', () => {
    // For x > 0 the modulus is sqrt(1+x^4)/x.
    expect(value('limit((abs(1/x+i*x)-1/x)/x,x,0,1)')).toBe('0');
    expect(value('limit((abs(1/x+i*x)-1/x)/x^3,x,0,1)')).toBe('1/2');
  });

  test('the limiting arctangent respects the angle unit', () => {
    const ce = new ComputeEngine();
    ce.angularUnit = 'deg';
    expect(executeEpsil(ce, 'limit(arctan(1/x),x,0,-1)').value.re).toBe(-90);
  });

  test.each([
    ['(1/x)^(1/3)', 0],
    ['(1/x)^pi', -1],
    ['sqrt(1/x)', -1],
    ['(1/x)^0.6666666666666666', -1],
    ['(1/x+i*x)^(2/3)', -1],
    ['sin(x^x)', 0],
    ['arctan(1/x)', 0],
    ['0^x', -1],
    ['(1+sin(1/x))^x', 1],
    ['(2+sin(i/x))^x', 1],
    ['x^sin(1/x)', 1],
  ])('decline %s at zero with direction %s', (body, dir) => {
    const source = `limit(${body},x,0,${dir})`;
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.operator).toBe('Limit');
  });

  test.each([
    ['limit(((1+x)^(1/x)-e)/x,x,0)', '-1/2 * e'],
    ['limit(((1+x)^(1/x)-e+e*x/2)/x^2,x,0)', '11/24 * e'],
    ['limit(((1+x^2)^(1/x^2)-e)/x^2,x,0)', '-1/2 * e'],
    ['limit((1+x)^(1/x^2),x,0,-1)', '0'],
    ['limit((1+x)^(1/x^2),x,0,1)', '+oo'],
    ['limit(ln(sin(x)*ln(1/x))/ln(x),x,0,1)', '1'],
    ['limit(ln(sin(x)*ln(1/x))/ln(x^2),x,0,1)', '1/2'],
    ['limit((sin(x)*ln(1/x))^(1/ln(x)),x,0,1)', 'e'],
    ['limit(ln(ln(1/x)/x)/ln(x),x,0,1)', '-1'],
    ['limit(x^9*ln(x)/x^10,x,0,1)', '-oo'],
    ['limit(ln(x-1)/(1+x),x,0)', 'ln(-1)'],
  ])('powers and logarithmic quotients: %s', (source, expected) => {
    expect(value(source)).toBe(expected);
  });

  test.each([
    'limit((1+x)^(1/x^2),x,0)',
    'limit(ln(sin(x)*ln(1/x))/ln(x),x,0)',
    'limit(ln(-sin(x)*ln(1/x))/ln(x),x,0,1)',
  ])('no common real limit: %s', (source) => {
    const { value } = executeEpsil(new ComputeEngine(), source);
    expect(value.operator).toBe('Limit');
  });

  test.each([
    ['limit((exp(2*x)-1)^20/x^20,x,0)', '1048576'],
    ['limit((exp(x)-1-x)^5/x^10,x,0)', '1/32'],
    ['limit((exp(x-1)-1)^9/(x-1)^9,x,1)', '1'],
    ['limit((exp(x)-1)^9/x^8,x,0)', '0'],
    ['limit((exp(x)-1)^8/x^9,x,0,1)', '+oo'],
    ['limit((exp(x)-1)^8/x^9,x,0,-1)', '-oo'],
    ['limit(x^7/(exp(-x)-1)^9,x,0)', '-oo'],
    // The first nonzero term of the base is beyond order three.
    ['limit((exp(x)-1-x-x^2/2-x^3/6)^2/x^8,x,0)', '1/576'],
  ])('quotient of integer powers: %s', (source, expected) => {
    expect(value(source)).toBe(expected);
  });

  test('the two sides of an odd pole have opposite signs', () => {
    const source = 'limit((exp(x)-1)^8/x^9,x,0)';
    expect(executeEpsil(new ComputeEngine(), source).value.operator).toBe(
      'Limit'
    );
  });

  test.each([
    ['CE-4101', 'limit(1/(1/x - 1/sin(x)), x, 0, 1)', '-oo'],
    ['CE-4101', 'limit(sin(x)/(sqrt(x+x^2)-sqrt(x)), x, 0, 1)', '+oo'],
    [
      'CE-4105',
      'let g = evaluate(D(1/(e^(-1/x)+1),x,x,x))\nlimit(evaluate(g),x,0,1)',
      '0',
    ],
    ['CE-3876', 'limit(1+3*x*ln(x)*sqrt(x),x,0,1)', '1'],
    ['CE-4127', 'limit(sqrt(1-2m/r), r, oo)', '1'],
    ['CE-4127', 'limit((m*x+1)*exp(-x), x, oo)', '0'],
    ['CE-4127', 'limit((a*x+sin(x))/x, x, oo)', 'a'],
    ['CE-4129', 'limit(x/(0*x^2+x+1), x, oo)', '1'],
    ['CE-4129', 'let v = 0\nlimit(x/(v*x^2+x+1),x,oo)', '1'],
    ['CE-4129', 'let c = 0\nf(t) := t/(c*t^2+1)\nlimit(f(t),t,oo)', '+oo'],
    ['CE-4167', 'let x = 0\nlimit(n/(x*n^2+1), n, oo)', '+oo'],
    ['CE-4163', 'limit((1+1/n)^(n^2)/e^n,n,oo)', 'sqrt(1 / e)'],
    ['CE-4163', 'limit((1+1/n)^(n^2)/e^n*(1+1/sqrt(n))^n,n,oo)', '+oo'],
    ['CE-4165', 'limit(1/n,n,ComplexInfinity)', '0'],
    ['CE-4169', 'limit(floor(2*x^2)/x^2,x,oo)', '2'],
    ['CE-4169', 'limit(floor(x^2+1)/x^2,x,oo)', '1'],
    ['CE-4169', 'limit(floor(x^2)/x^2,x,oo)', '1'],
    ['CE-4169', 'limit(round(x^2)/x^2,x,oo)', '1'],
    ['CE-4169', 'limit(floor(exp(x))/exp(x),x,oo)', '1'],
    ['CE-4169', 'limit(binomial(floor(x),2)/x^2,x,oo)', '1/2'],
    ['CE-4142', 'limit(x+1,symbol("x"),2)', '3'],
    ['CE-4142', 'D(x^2,symbol("x"))', '2x'],
    ['CE-4142', 'solve(x^2=4,symbol("x"))', '[2,-2]'],
    ['CE-4142', 'integrate(x^2,(symbol("x"),0,1))', '1/3'],
    ['CE-4088', 'let e=n=>n^2+1\nlimit(evaluateAt(e,t),t,2)', '5'],
    ['CE-4088', 'let e=n=>n^2+1\nD(evaluateAt(e,t),t)', '2t'],
    ['CE-4088', 'let e=n=>n^2+1\nseries(evaluateAt(e,t),t,0,3)', 't^2 + 1'],
  ])('%s: %s', (_, source, expected) => {
    expect(value(source)).toBe(expected);
  });

  test('CE-3876: decay cannot supply a missing side of a real limit', () => {
    const f = '1+3*exp(1/x)*sqrt(x)*exp(-1/x^2)';
    expect(value('limit(' + f + ',x,0,1)')).toBe('1');
    expect(value('limit(' + f + ',x,0)')).toMatch(/^lim_/);
    expect(value('limit(x*ln(x^2)*ln(abs(x)),x,0)')).toBe('0');
  });

  test('CE-4165: agreement on the real axis is insufficient', () => {
    for (const f of ['exp(-n)', 'exp(-n^2)'])
      expect(value('limit(' + f + ',n,ComplexInfinity)')).toMatch(/^lim_/);
  });

  test('CE-2136: an inner limit reduces before integration', () => {
    const ce = new ComputeEngine();
    ce.declare('G', 'unknown');
    ce.assign('G', ce.parse('\\sin x'));
    // The parameter of the literal is not the `x` of `G`.
    const sines: [MathJsonExpression, string][] = [
      [['Sin', 'x'], '0'],
      [['Evaluate', 'G'], '1/2 * sin(x)'],
    ];
    for (const [sine, expected] of sines) {
      const inner: MathJsonExpression = [
        'Limit',
        ['Function', ['Multiply', sine, 'y'], 'x'],
        0,
      ];
      const integral = ce.box(['Integrate', inner, ['Limits', 'y', 0, 1]]);
      expect(integral.evaluate().toString()).toBe(expected);
    }
  });

  test.each([
    ['CE-4143', 'exp(x+exp(-x))-exp(x)', 1],
    ['CE-4143', '1+exp(x+exp(-x))-exp(x)', 2],
    ['CE-4171', 'floor(x)/x', 1],
    ['CE-4171', 'ceil(x)/x', 1],
    ['CE-4171', 'round(x)/x', 1],
    ['CE-4171', 'floor(2x)/x', 2],
    ['CE-4171', 'floor(x^2)/x^2', 1],
    ['CE-4179', 'x/(x-1000)', 1],
    ['CE-4179', '1/(x-1000)', 0],
  ] as const)('%s: numeric limit of %s', (_, body, expected) => {
    expect(Number(value('nLimit(x => ' + body + ',oo)'))).toBeCloseTo(expected, 8);
  });

  test('CE-4169: the bounded remainder vanishes after division', () => {
    const ce = new ComputeEngine();
    const f: MathJsonExpression = [
      'Function',
      ['Divide', ['Mod', 'x', 3], 'x'],
      'x',
    ];
    const expression = ce.box(['Limit', f, 'PositiveInfinity']);
    expect(expression.evaluate().re).toBe(0);
    expect(expression.N().re).toBe(0);
  });

  test('CE-4173: an unsafe integer sample does not throw', () => {
    const ce = new ComputeEngine();
    const body: MathJsonExpression = [
      'If',
      ['IsEven', ['Floor', 'x']],
      ['Add', 1, ['Divide', 1, ['Ln', 'x']]],
      1,
    ];
    const r = ce
      .box(['NLimit', ['Function', body, 'x'], 'PositiveInfinity'])
      .evaluate();
    expect(r.isNaN || r.isSame(1)).toBe(true);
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
    test('the canonical form keeps the name of the variable', () => {
      const json = ['Limit', ['Divide', ['Sin', 'x'], 'x'], 'x', 0] as const;
      expect(engine.box(json as never).json).toEqual(json);
    });

    test('sin(x)/x as x → 0 evaluates to 1', () => {
      expect(
        engine.box(['Limit', ['Divide', ['Sin', 'x'], 'x'], 'x', 0]).evaluate()
          .re
      ).toBe(1);
    });

    test('(1 - cos x)/x² as x → 0 evaluates to 1/2 (matches 2-arg)', () => {
      const body: MathJsonExpression = [
        'Divide',
        ['Subtract', 1, ['Cos', 'x']],
        ['Power', 'x', 2],
      ];
      const threeArg = engine
        .box(['Limit', body, 'x', 0])
        .evaluate()
        .toString();
      const twoArg = engine
        .box(['Limit', ['Function', body, 'x'], 0])
        .evaluate()
        .toString();
      expect(threeArg).toEqual(twoArg);
      expect(threeArg).toBe('1/2');
    });

    test('directional/pole case 1/x as x → 0 matches 2-arg (stays symbolic)', () => {
      const body: MathJsonExpression = ['Divide', 1, 'x'];
      const threeArg = engine
        .box(['Limit', body, 'x', 0])
        .evaluate()
        .toString();
      const twoArg = engine
        .box(['Limit', ['Function', body, 'x'], 0])
        .evaluate()
        .toString();
      expect(threeArg).toEqual(twoArg);
    });

    test('a symbol in second position is the variable, also when the expression does not contain it', () => {
      // CE-1433: `a` is not in `1/x`, and `Limit(1/x, a, 1)` is still the
      // limit as a → 1, of a constant in `a`.
      expect(engine.box(['Limit', ['Divide', 1, 'x'], 'a', 1]).json).toEqual([
        'Limit',
        ['Divide', 1, 'x'],
        'a',
        1,
      ]);
    });

    test('a function literal keeps a symbolic point with a direction', () => {
      // The form that `\lim_{x \to a^+}` makes.
      expect(
        engine.box(['Limit', ['Function', ['Divide', 1, 'x'], 'x'], 'a', 1])
          .json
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

  // The product is evaluated before the limit is taken: `2·z·k(z)` is 2.
  describe('a product with a function of the host that has a pole (CE-4371)', () => {
    const ce = new ComputeEngine();
    ce.declare('k', {
      signature: '(number) -> number',
      evaluate: ([x]) => ce.One.div(x),
    });

    test.each<[string, MathJsonExpression, number]>([
      ['2·z·k(z)', ['Multiply', 2, 'z', ['k', 'z']], 2],
      ['z·z·k(z²)', ['Multiply', 'z', 'z', ['k', ['Power', 'z', 2]]], 1],
      ['1 + 2·z·k(z)', ['Add', 1, ['Multiply', 2, 'z', ['k', 'z']]], 3],
    ])('the limit of %s at 0 is that of its value', (_, f, value) => {
      const limit = ce.box(['Limit', ['Function', f, 'z'], 0]);
      expect(limit.evaluate().json).toBe(value);
      expect(limit.N().re).toBeCloseTo(value, 8);
    });

    test('a parameter in the argument of the function', () => {
      const f: MathJsonExpression = [
        'Multiply',
        2,
        'z',
        ['k', ['Multiply', 'a', 'z']],
      ];
      const limit = ce.box(['Limit', ['Function', f, 'z'], 0]);
      expect(limit.evaluate().toString()).toBe('2 / a');
    });
  });
});

// CE-161: the ASCII form of `Limit` names the variable of the limit, as the
// LaTeX form does (`\lim_{x\to a}`).
describe('CE-161 Limit toString() prints the variable', () => {
  const ce = new ComputeEngine();

  test('a limit at a symbol', () => {
    const e = ce.box([
      'Limit',
      ['Function', ['Divide', 1, ['Subtract', 'x', 'a']], 'x'],
      'a',
    ]);
    expect(e.toString()).toBe('lim_(x -> a) {1 / (-a + x)}');
  });

  test('a limit at a number, from a parse', () => {
    expect(ce.parse('\\lim_{t\\to 2} t^2').toString()).toBe(
      'lim_(t -> 2) {t^2}'
    );
  });

  test('a limit at infinity', () => {
    expect(ce.parse('\\lim_{x\\to\\infty} f(x)').toString()).toBe(
      'lim_(x -> +oo) {f(x)}'
    );
  });
});

// The samples of a numeric limit start at the distance 1 from the point. A
// function can have no value there, or at the next sample, and have a limit.
describe('CE-3224 a numeric limit of a function with no value at the first samples', () => {
  const ce = new ComputeEngine();

  test('x^(1/ln x) at 0⁺ is e', () => {
    expect(ce.parse('\\lim_{x\\to0^+}x^{1/\\ln x}').N().re).toBeCloseTo(
      Math.E,
      12
    );
  });

  // From below, the first sample is 0^(-1).
  test('the two-sided limit of (1+x)^(1/x) at 0 is e', () => {
    expect(ce.parse('\\lim_{x\\to0}(1+x)^{1/x}').N().re).toBeCloseTo(Math.E, 9);
  });

  test('a pole or the end of the domain at a first sample', () => {
    expect(limit((x) => (x + 1) / (x - 1), Infinity)).toBeCloseTo(1, 9);
    expect(limit((x) => (x + 1) / (8 * x - 1), 0)).toBeCloseTo(-1, 9);
    expect(limit((x) => Math.sqrt(1 / 20 - x), 0)).toBeCloseTo(
      Math.sqrt(1 / 20),
      9
    );
  });

  test('an exponential convergence is not read as a cancellation', () => {
    expect(limit((x) => 1 / (1 - Math.exp(3 * (1 - x))), Infinity)).toBeCloseTo(
      1,
      9
    );
  });

  test('a function with no value near the point, or no limit, gives NaN', () => {
    expect(limit((x) => Math.sqrt(-x), 0)).toBeNaN();
    expect(limit((x) => Math.sin(1 / x) / (x - 1), 0)).toBeNaN();
  });

  // At each power of 8, cos(πx) is 1.
  test('an oscillation with the same phase at each sample gives NaN', () => {
    expect(
      limit((x) => (x * Math.cos(Math.PI * x)) / (x - 1), Infinity)
    ).toBeNaN();
  });

  // The samples converge too slowly: the estimate was 4.9987 for a limit of 5.
  test('a logarithmic convergence gives NaN', () => {
    expect(limit((x) => 5 + 1 / Math.log(x), 0)).toBeNaN();
  });

  // The limit is 2, but 1 + e^(-x) is rounded to 1 from x ≈ 37.
  test('samples lost to cancellation are not read as the limit 1', () => {
    const f = (x: number) => Math.log(1 + Math.exp(-x)) / Math.exp(-x);
    for (const c of [1, 1e-3])
      expect(limit((x) => 1 + (c * f(x) * x) / (x - 1), Infinity)).toBeNaN();
    expect(limit((x) => 1 + f(x) * Math.sqrt(1 - 10 / x), Infinity)).toBeNaN();
  });

  // The limit is -e². The two terms cancel to 0 from x ≈ 40.
  test('samples lost to cancellation are not read as the limit 0', () => {
    const f = (x: number) =>
      (Math.exp(
        (x * Math.exp(-x)) / (Math.exp(-x) + Math.exp((-2 * x * x) / (x + 1)))
      ) -
        Math.exp(x)) /
      x;
    for (const start of [1, 2, 10])
      expect(
        limit(
          (x) => f(x) * Math.sqrt(1 - start / x) * (x / (x - start)),
          Infinity
        )
      ).toBeNaN();
  });
});

// The extrapolation samples at distances that are powers of 8. Samples at
// other distances must confirm its estimate.
describe('CE-3445 a numeric limit is confirmed by samples at other distances', () => {
  const ce = new ComputeEngine();

  // At each power of 8, the cosine is 1.
  test.each([
    '\\lim_{x\\to\\infty}\\frac{(x+1)\\cos(\\pi x)}{x}',
    '\\lim_{x\\to\\infty}\\frac{(x+1)\\cos(2\\pi x)}{x}',
    '\\lim_{x\\to0^+}(1+x)\\cos(\\pi/x)',
    '\\lim_{x\\to\\infty}\\cos(\\pi x)',
    '\\lim_{x\\to\\infty}\\frac{x\\cos(\\pi x)}{x+1}',
  ])('%s oscillates: NaN', (latex) => {
    expect(ce.parse(latex).N().re).toBeNaN();
  });

  // The samples converge too slowly: the estimate was 9.99866 for a limit of
  // 10.
  test('a logarithmic convergence gives NaN', () => {
    expect(limit((x) => 10 + 1 / (Math.log(x) - 1), 0)).toBeNaN();
    expect(limit((x) => 5 + 1 / Math.log(x + 2), Infinity)).toBeNaN();
  });

  test('a small oscillation, or one around a large value, gives NaN', () => {
    const f = (x: number) => ((x + 1) * Math.cos(Math.PI * x)) / x;
    expect(limit((x) => 1e-5 * f(x), Infinity)).toBeNaN();
    expect(limit((x) => 1e5 + f(x), Infinity)).toBeNaN();
    expect(
      limit((x) => (1 + 1 / x) * Math.cos(Math.PI * x * x), Infinity)
    ).toBeNaN();
  });

  test('an oscillation that decreases keeps its limit', () => {
    expect(limit((x) => 1 + Math.cos(Math.PI * x) / x, Infinity)).toBeCloseTo(
      1,
      9
    );
    expect(limit((x) => 2 + x * Math.cos(Math.PI / x), 0)).toBeCloseTo(2, 9);
  });

  test('a fast or a slow convergence keeps its limit', () => {
    expect(limit((x) => 1 + Math.exp(-Math.exp(x)), Infinity)).toBe(1);
    expect(limit((x) => (x > 3 ? 1 : 0), Infinity)).toBe(1);
    expect(limit((x) => 1 + x ** 0.1, 0)).toBeCloseTo(1, 9);
  });

  // Every double from 2^53 up is an even integer, so ⌊x⌋ is even on each
  // sample there, and the samples near 1 come only from there.
  test('CE-3515 an oscillation that only the samples above 2^53 hide gives NaN', () => {
    expect(
      ce
        .parse(
          '\\lim_{x\\to\\infty}(-1)^{\\lfloor x\\rfloor}(1+\\frac{1}{\\sqrt{x}})'
        )
        .N().re
    ).toBeNaN();
    const parity = (x: number) => (Math.floor(x) % 2 === 0 ? 1 : -1);
    const f = (x: number) => parity(x) * (1 + 1 / Math.sqrt(Math.abs(x)));
    expect(limit(f, Infinity)).toBeNaN();
    expect(limit(f, -Infinity, -1)).toBeNaN();
    expect(
      limit((x) => 1 + 0.1 * parity(x) + 1 / Math.sqrt(x), Infinity)
    ).toBeNaN();
    // A large error near x = 1 does not hide the oscillation.
    expect(
      limit((x) => parity(x) * (1 + 1000 / Math.sqrt(x)), Infinity)
    ).toBeNaN();
    expect(
      limit((x) => 1 + 0.1 * parity(x) + 100 / Math.sqrt(x), Infinity)
    ).toBeNaN();
    expect(limit((x) => 1 + 1e-3 * parity(x) + 100 / x, Infinity)).toBeNaN();
    expect(
      limit((x) => x - Math.floor(x) + 1 / Math.sqrt(x), Infinity)
    ).toBeNaN();
  });

  // The oscillation is small next to the slow term near 2^53, so the errors
  // there do not show it, but it does not decrease below 2^53.
  test('CE-3575 a small oscillation next to a slow term gives NaN', () => {
    expect(
      ce
        .parse(
          '\\lim_{x\\to\\infty}(1+10^{-5}(-1)^{\\lfloor x\\rfloor}+x^{-1/4})'
        )
        .N().re
    ).toBeNaN();
    const parity = (x: number) => (Math.floor(x) % 2 === 0 ? 1 : -1);
    expect(limit((x) => 1 + 1e-5 * parity(x) + x ** -0.25, Infinity)).toBeNaN();
    expect(
      limit((x) => 1 + 1e-5 * parity(x) + (-x) ** -0.25, -Infinity, -1)
    ).toBeNaN();
    // The slow term changes more than the oscillation from x to x + 1.
    expect(limit((x) => 1 + 1e-8 * parity(x) + x ** -0.2, Infinity)).toBeNaN();
    expect(
      limit((x) => 1 + 1e-5 * (x - Math.floor(x)) + x ** -0.25, Infinity)
    ).toBeNaN();
    // A jump of period 3 or 4 falls between x and x + 1 for some x only.
    const jumps = (x: number, period: number, offset: number) =>
      Math.floor(x / period + offset) % 2 === 0 ? 1 : -1;
    for (const [period, offset] of [
      [3, 0.625],
      [4, 0.5],
      [4, 0],
    ])
      expect(
        limit((x) => 1 + 1e-5 * jumps(x, period, offset) + x ** -0.25, Infinity)
      ).toBeNaN();
  });

  // The steps x + 1/2, …, x + 4 near 2^48 can fall inside one half period.
  test('CE-3649 a small oscillation of a longer period gives NaN', () => {
    const j = (x: number) => (Math.floor(x / 16) % 2 === 0 ? 1 : -1);
    expect(limit((x) => 1 + 1e-5 * j(x) + x ** -0.25, Infinity)).toBeNaN();
    const jumps = (x: number, period: number, offset: number) =>
      Math.floor(x / period + offset) % 2 === 0 ? 1 : -1;
    for (const period of [12, 16, 32, 100, 1000, 2 ** 20, 2 ** 30])
      for (let k = 0; k < 8; k++)
        expect(
          limit(
            (x) => 1 + 1e-5 * jumps(x, period, k / 8) + x ** -0.25,
            Infinity
          )
        ).toBeNaN();
    expect(
      limit((x) => 1 + 1e-5 * jumps(-x, 1000, 0) + (-x) ** -0.25, -Infinity, -1)
    ).toBeNaN();
    // A large slow term does not hide a jump at the longer steps.
    const parity = (x: number) => (Math.floor(x) % 2 === 0 ? 1 : -1);
    expect(
      limit((x) => 1 + 1e-5 * parity(x) + 1e6 * x ** -0.25, Infinity)
    ).toBeNaN();
    expect(
      limit((x) => 1 + 1e-5 * j(x) + 1e6 * x ** -0.25, Infinity)
    ).toBeNaN();
    expect(limit((x) => 1 + 1e6 * x ** -0.25, Infinity)).toBeCloseTo(1, 9);
    // A damped oscillation of a longer period keeps its limit.
    expect(limit((x) => 1 + (2 + j(x)) * x ** -0.1, Infinity)).toBeCloseTo(
      1,
      9
    );
  });

  // An infinite sample near 2^48 made the noise infinite, so every size
  // passed as rounding.
  test('CE-3649 a pole at a sample of the oscillation test gives NaN', () => {
    const parity = (x: number) => (Math.floor(x) % 2 === 0 ? 1 : -1);
    const x52 = 1.9 ** 52;
    for (const offset of [4, 8, 4096])
      expect(
        limit(
          (x) =>
            x === x52 + offset ? Infinity : 1 + 1e-5 * parity(x) + x ** -0.25,
          Infinity
        )
      ).toBeNaN();
  });

  // Twice a sample near the largest double has no value.
  test('CE-3575 a limit near the largest double keeps its value', () => {
    const value = limit((x) => 1e308 + 1e306 * x ** -0.1, Infinity);
    expect(value / 1e308).toBeCloseTo(1, 9);
  });

  // The samples of `1 + x^(-1/5)` come within 1e-4 of 1 only above 2^53.
  test('CE-3515 a slow power keeps its limit at ∞', () => {
    expect(limit((x) => 1 + x ** -0.2, Infinity)).toBeCloseTo(1, 9);
    expect(limit((x) => 1 + 10 * x ** -0.1, Infinity)).toBeCloseTo(1, 9);
    // The error decreases by 1.9^4 at each sample near 2^53.
    expect(limit((x) => (2 ** 60 / x) ** 4, Infinity)).toBe(0);
    // A damped oscillation of ⌊x⌋ keeps its limit.
    const parity = (x: number) => (Math.floor(x) % 2 === 0 ? 1 : -1);
    expect(limit((x) => 1 + (2 + parity(x)) * x ** -0.1, Infinity)).toBeCloseTo(
      1,
      9
    );
    expect(limit((x) => 3 - (-x) ** -0.2, -Infinity, -1)).toBeCloseTo(3, 9);
    // CE-3575: the oscillation grows up to about 10¹⁰, then decreases.
    expect(
      limit((x) => 1 + ((2 + parity(x)) * x ** 0.9) / (1e9 + x), Infinity)
    ).toBeCloseTo(1, 6);
  });

  test('CE-3689 an oscillation can peak after both early sample groups', () => {
    const parity = (x: number) => (Math.floor(x) % 2 === 0 ? 1 : -1);
    const f = (x: number) => 1 + ((2 + parity(x)) * x ** 0.9) / (1e11 + x);
    expect(limit(f, Infinity)).toBeCloseTo(1, 6);
    expect(limit((x) => f(-x), -Infinity, -1)).toBeCloseTo(1, 6);
    // A late increase to a constant jump still has no limit.
    expect(
      limit(
        (x) => 1 + 1e-5 * parity(x) * (x / (1e11 + x)) + x ** -0.25,
        Infinity
      )
    ).toBeNaN();
  });

  test('a function with a large scale keeps its limit', () => {
    expect(limit((x) => 2 ** 200 * x, 0)).toBe(0);
  });

  // Rounding spoils the samples very close to 0.
  test('a limit with few good samples keeps its value', () => {
    expect(limit((x) => (Math.exp(x) - 1 - x) / x ** 2, 0)).toBeCloseTo(0.5, 7);
    expect(
      limit(
        (x) => x ** 3 * (Math.log(1 + 1 / x) - 1 / x + 1 / (2 * x * x)),
        Infinity
      )
    ).toBeCloseTo(1 / 3, 6);
    expect(
      limit((x) => (1e306 * x + 1e306) / (1e306 * x), Infinity)
    ).toBeCloseTo(1, 9);
  });

  // The sums stop at the iteration budget, far from their limit.
  test('a sum with a slow convergence keeps its limit', () => {
    const limitOfSum = (latex: string) => ce.parse(latex).N().re;
    expect(
      limitOfSum('\\lim_{n\\to\\infty}(\\sum_{k=1}^{n}\\frac{100k}{n^2}-50)')
    ).toBeCloseTo(0, 6);
    expect(
      limitOfSum(
        '\\lim_{n\\to\\infty}(\\sum_{k=1}^{n^2}\\frac{k}{n^4}+\\frac1n)'
      )
    ).toBeCloseTo(0.5, 6);
  });

  // A compiled sum has no value over its iteration budget, and each sample over
  // the budget is expensive.
  test('a function with no value above 10⁶', () => {
    const partialSum = (x: number) => {
      if (x > 1e6) return NaN;
      let sum = 0;
      for (let i = 1; i <= x; i++) sum += 1 / i ** 2;
      return sum;
    };
    expect(limit(partialSum, Infinity)).toBeCloseTo(Math.PI ** 2 / 6, 9);

    let samplesWithNoValue = 0;
    const oscillation = (x: number) => {
      if (x <= 1e6) return (1 + 1 / x) * Math.cos(Math.PI * x);
      samplesWithNoValue += 1;
      return NaN;
    };
    expect(limit(oscillation, Infinity)).toBeNaN();
    expect(samplesWithNoValue).toBeLessThan(10);
  });
});

describe('CE-3577 a numeric limit that is small next to the rounding of the samples', () => {
  // The witness, through the `numerics` entry point.
  test('the samples lose the limit to rounding at the first rungs', () => {
    expect(numericsLimit((x) => 1 + 2 ** 60 / x, Infinity)).toBe(1);
    expect(numericsLimit((x) => 1 + (2 ** 60 / x) ** 4, Infinity)).toBe(1);
    expect(numericsLimit((x) => 1 + 1e30 / x ** 2, Infinity)).toBe(1);
  });

  test('the same defect at a finite target and with another limit', () => {
    expect(limit((x) => 0.5 + 2 ** 60 / x, Infinity)).toBe(0.5);
    expect(limit((x) => 1e20 * x + 1, 0)).toBe(1);
    expect(limit((x) => 2 ** 200 * x + 1, 0)).toBe(1);
    expect(limit((x) => -1e20 * x + 1, 0, -1)).toBe(1);
    expect(limit((x) => 1 + 2 ** 60 / x, -Infinity, -1)).toBe(1);
  });

  test('a limit that the rounding of the samples does not hide keeps its value', () => {
    expect(limit((x) => 3 + 2 ** 60 / x, Infinity)).toBe(3);
    expect(limit((x) => 1e20 + 1 / x, Infinity)).toBe(1e20);
  });

  test('no estimate when the rounding is too large over the whole ladder', () => {
    expect(limit((x) => 1 + 2 ** 1000 * x, 0)).toBeNaN();
    // The same samples within a rounding error, so the limit 0 is not
    // given either.
    expect(limit((x) => 2 ** 1000 * x, 0)).toBeNaN();
    expect(limit((x) => 1e300 / x, Infinity)).toBeNaN();
  });
});

describe('CE-3905 a numeric limit of a function that varies on a large scale', () => {
  // The witness, through the `numerics` entry point.
  test('the first samples are far from the limit', () => {
    expect(numericsLimit((x) => x / (1e15 + x), Infinity)).toBeCloseTo(1, 9);
    expect(numericsLimit((x) => x / (1e10 + x), Infinity)).toBeCloseTo(1, 9);
    expect(numericsLimit((x) => x / (1e6 + x), Infinity)).toBeCloseTo(1, 9);
    expect(numericsLimit((x) => 1 + 1e15 / (1e10 + x), Infinity)).toBeCloseTo(
      1,
      9
    );
  });

  test('CE-4097: a plateau or a rounded difference cannot confirm a late estimate', () => {
    const plateau = limit(
      (x) => x / (1e15 + x) + (2 * x) / (1e4 + x),
      Infinity
    );
    expect(plateau).toBeCloseTo(3, 9);
    expect(
      limit((x) => x / (1e25 + x) + (2 * x) / (1 + x), Infinity)
    ).toBeNaN();
    expect(
      limit((x) => {
        const t = x / 512;
        return (t - Math.sin(t)) / t ** 3 + x ** 0.1;
      }, 0)
    ).toBeNaN();
    expect(
      limit((x) => ((1 - Math.cos(x)) / x ** 2) * (1 + 1e8 * x + x ** 0.05), 0)
    ).toBeNaN();
  });

  test('CE-4097: sampling continues beyond a false plateau', () => {
    expect(limit((x) => 1e17 / (1e17 + x), Infinity)).toBeCloseTo(0, 9);
    expect(limit((x) => 1 - Math.exp(-x / 1e18), Infinity)).toBeCloseTo(1, 9);
    expect(limit((x) => x / (1e-17 + x), 0)).toBeCloseTo(0, 9);
    expect(limit((x) => 3 + 1 / x + x / (1e10 + x), Infinity)).toBeCloseTo(
      4,
      9
    );
    expect(limit((x) => 1e-10 * Math.sin(x), Infinity)).toBeNaN();
    expect(limit((x) => Math.sin(1e9 * x) / (1e9 * x), 0)).toBeCloseTo(1, 9);
  });

  test('each scale up to 10¹⁵ gives the limit', () => {
    for (let k = 2; k <= 15; k++) {
      const s = 10 ** k;
      expect(limit((x) => x / (s + x), Infinity)).toBeCloseTo(1, 9);
      expect(limit((x) => s / (s + x), Infinity)).toBeCloseTo(0, 9);
      expect(limit((x) => (x - 2) / (s + x), Infinity)).toBeCloseTo(1, 9);
      expect(limit((x) => x ** 2 / (s ** 2 + x ** 2), Infinity)).toBeCloseTo(
        1,
        9
      );
      expect(limit((x) => x / (s - x), -Infinity, -1)).toBeCloseTo(-1, 9);
      expect(limit((x) => x / (1 / s + x), 0)).toBeCloseTo(0, 9);
    }
  });

  test('a very fast convergence on a large scale keeps its limit', () => {
    for (const s of [1e5, 1e6, 3e6, 1e7])
      expect(limit((x) => Math.exp(-((x / s) ** 2)), Infinity)).toBeCloseTo(
        0,
        9
      );
  });

  test('a larger scale gives NaN, not the value of the first samples', () => {
    expect(limit((x) => x / (1e20 + x), Infinity)).toBeNaN();
    expect(limit((x) => x ** 3 / (1e60 + x ** 3), Infinity)).toBeNaN();
  });

  test('a small function with no limit gives NaN', () => {
    expect(limit((x) => 1e-9 * x, Infinity)).toBeNaN();
    expect(limit((x) => 1e-9 * Math.log(x), Infinity)).toBeNaN();
    expect(limit((x) => 1e10 + x, Infinity)).toBeNaN();
  });

  test('a small limit keeps its value', () => {
    expect(limit((x) => 1e-17 * (10 + 2 / x), Infinity) / 1e-16).toBeCloseTo(
      1,
      9
    );
    expect(limit((x) => 1e-9 * (1 + 1 / x) ** x, Infinity) / 1e-9).toBeCloseTo(
      Math.E,
      9
    );
  });

  // The samples of a constant differ by the noise of its cancellation.
  test('a constant with a noisy cancellation keeps its limit', () => {
    for (const s of [1, 8, 64, 512]) {
      const f = (x: number) =>
        (1 - Math.cos((2 * x) / s)) / Math.sin(x / s) ** 2;
      expect(limit(f, 0)).toBeCloseTo(2, 7);
    }
    expect(
      limit((x) => (1 - Math.cos(x) ** 2) / Math.sin(x) ** 2, 0)
    ).toBeCloseTo(1, 9);
    for (const s of [100, 512])
      expect(limit((x) => (1 - Math.cos(x / s)) / (x / s) ** 2, 0)).toBeCloseTo(
        0.5,
        6
      );
    expect(limit((x) => 0.1 + 3 * x - 3 * x, Infinity)).toBeCloseTo(0.1, 9);
    expect(
      limit((x) => (x + 1) ** 2 - x ** 2 - 2 * x - 1, Infinity)
    ).toBeCloseTo(0, 9);
    expect(
      limit((x) => Math.cos(2 * x) - 1 + 2 * Math.sin(x) ** 2, 3)
    ).toBeCloseTo(0, 9);
    // A slow variation of the same size is not noise.
    expect(limit((x) => 1 + 1e-10 * x, Infinity)).toBeNaN();
  });

  // Near 2^48 the function still varies, but it has no jump.
  test('a smooth variation near 2^48 is not an oscillation', () => {
    for (const s of [1e13, 3e13, 1e14, 3e14])
      expect(limit((x) => 1 + x / (s + x), Infinity)).toBeCloseTo(2, 9);
    const jump = (x: number) => (Math.floor(x / 2 ** 20) % 2 === 0 ? 1 : -1);
    for (const size of [1e-5, 1e-10])
      expect(limit((x) => x / (1e14 + x) + size * jump(x), Infinity)).toBeNaN();
  });

  // The convergence is too slow for an estimate, and the samples very close to
  // the target are all equal to a wrong number.
  test('samples that rounding makes equal are not read as a limit', () => {
    expect(limit((x) => ((Math.exp(x) - 1) / x) * (1 + x ** 0.1), 0)).toBeNaN();
    expect(limit((x) => (1 + x) ** ((2 + Math.sin(1 / x)) / x), 0)).toBeNaN();
    expect(limit((x) => (1 + x + x ** 1.1) ** (1 / x), 0)).toBeNaN();
    expect(
      limit(
        (x) => ((Math.cos(x) - 1) / x ** 2) * (1 + 3 / (2 - Math.log(x))),
        0
      )
    ).toBeNaN();
    expect(limit((x) => x + 5 + 20 / Math.log(x + 2) - x, Infinity)).toBeNaN();
    expect(limit((x) => x + 5 + (x + 1) ** -0.05 - x, Infinity)).toBeNaN();
    // A large value far from the target does not hide the jump.
    expect(
      limit((x) => x + 5 + 1e7 / (x + 1) + 20 / Math.log(x + 2) - x, Infinity)
    ).toBeNaN();
    // The slow term keeps its value where `1 + x` rounds to 1.
    for (const p of [0.08, 0.1, 0.15, 0.2, 0.3]) {
      expect(limit((x) => (1 + x) ** (1 / x) + x ** p, 0)).toBeNaN();
      expect(limit((x) => (Math.exp(x) - 1) / x + x ** p, 0)).toBeNaN();
      expect(limit((x) => (1 - Math.cos(x)) / x ** 2 + x ** p, 0)).toBeNaN();
      // `1 + x³` rounds to 1 from about 2^18.
      expect(limit((x) => (1 + x ** 3) ** (1 / x ** 3) + x ** p, 0)).toBeNaN();
    }
    for (const p of [0.08, 0.1, 0.12])
      expect(
        limit((x) => (1 + 1 / x) ** x * (1 + x ** -p), Infinity)
      ).toBeNaN();
  });
});

describe('CE-3880 numeric limits whose terms overflow or cancel', () => {
  const run = (source: string): Expression =>
    executeEpsil(new ComputeEngine(), source).value;
  const values = (source: string): number[] => {
    const list = run(source);
    return isFunction(list, 'List') ? list.ops.map((x) => x.re) : [];
  };
  const expectClose = (actual: number[], expected: number[]): void => {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((x, i) => expect(actual[i]).toBeCloseTo(x, 8));
  };

  test('the witness of the issue', () => {
    expectClose(
      values(
        '[nLimit(n => (2^n / n^3)^(1/n), oo), nLimit(n => n*(e - (1 + 1/n)^n), oo), nLimit(n => (1 + 1/n)^(n^2) * exp(-n), oo), nLimit(n => (n!)^(1/n)/n, oo)]'
      ),
      [2, Math.E / 2, Math.exp(-1 / 2), 1 / Math.E]
    );
    expect(
      run('N(limit(n! / (sqrt(2*pi*n) * (n/e)^n), n, oo))').re
    ).toBeCloseTo(1, 10);
  });

  test('the ratio test on a user function', () => {
    expectClose(
      values(
        'let a = n => n^3 / 2^n\nlet b = n => n! / n^n\n[nLimit(n => a(n+1)/a(n), oo), nLimit(n => b(n+1)/b(n), oo)]'
      ),
      [1 / 2, 1 / Math.E]
    );
  });

  test('a limit at 0, at -oo, and of a binomial coefficient', () => {
    expectClose(
      values(
        '[nLimit(x => (1+x)^(1/x^2) * exp(-1/x), 0), nLimit(x => (1+x)^(1/x^2) * exp(-1/x), 0, 0), nLimit(n => (1 - 1/n)^(n^2) * exp(n), -oo), nLimit(n => binomial(2n, n) * sqrt(n) / 4^n, oo)]'
      ),
      [
        Math.exp(-1 / 2),
        Math.exp(-1 / 2),
        Math.exp(-1 / 2),
        1 / Math.sqrt(Math.PI),
      ]
    );
  });

  test('a function with no limit, or a slow convergence, stays NaN', () => {
    const factor = '(1 + 1/n)^(n^2) * exp(-n)';
    for (const f of [
      `${factor} * sin(n)`,
      `${factor} * (1 + cos(pi*n)/1000 + 1/sqrt(n))`,
      `${factor} * (1 + cos(ln(n)))`,
      // The exponentials leave the range of a big decimal near n = 10^8,
      // before the slow term is small: the samples from there are 1.
      '1 + (1 + 1/n)^(n^3) * exp(-n^2 + n/2) * (1 + n^(-0.3))',
    ])
      expect(run(`nLimit(n => ${f}, oo)`).re).toBeNaN();
  });

  test('a slow convergence with an asymptotic expansion has its value', () => {
    const factor = '(1 + 1/n)^(n^2) * exp(-n)';
    for (const [f, value] of [
      ['2^n / n^3', Infinity],
      [`${factor} * n^0.1`, Infinity],
      [`${factor} * (1 + 1/ln(n + 1))`, Math.exp(-1 / 2)],
      // The samples are near 1/e up to n = 10^11.
      ['(n!)^(1/n)/n * (1 + n/(10^14 + n))', 2 / Math.E],
      // CE-4097: even the last finite sample misses the transition.
      ['(n!)^(1/n)/n * (1 + n/(10^20 + n))', 2 / Math.E],
    ] as const)
      expect(run(`nLimit(n => ${f}, oo)`).re).toBeCloseTo(value, 12);
  });

  test('an exponentially small term is not lost', () => {
    // At n = 150, `1 + e^(-n)` needs 66 digits.
    expectClose(
      values(
        '[nLimit(n => 2 + exp(2n) * (1 - tanh(n)), oo), nLimit(n => (1 - tanh(n + 1000)) / exp(-2 * (n + 1000)), oo), nLimit(n => (1 + 1/n^n)^(n^n), oo), nLimit(n => erfc(n) * exp(n^2) * n, oo)]'
      ),
      [4, 2, Math.E, 1 / Math.sqrt(Math.PI)]
    );
  });

  test('a power with a very large exponent is not computed', () => {
    // It would take about 10 s for one sample.
    for (const f of ['(1 + 1/n)^(n^n)', '(1 + 1/n)^(n!)'])
      expect(run(`nLimit(n => ${f}, oo)`).re).toBeNaN();
  });

  test('the samples at a raised precision leave the engine unchanged', () => {
    const ce = new ComputeEngine();
    const pi = ce.expr('Pi').N().toString();
    executeEpsil(ce, 'nLimit(n => (n!)^(1/n)/n, oo)');
    expect(ce.precision).toBe(new ComputeEngine().precision);
    expect(ce.expr('Pi').N().toString()).toBe(pi);
  });
});

describe('CE-4010 the numeric limit of a function that keeps jumping', () => {
  type Json = MathJsonExpression;
  const engine = new ComputeEngine();
  const nlimit = (body: Json, point: Json = 'PositiveInfinity', dir?: Json) =>
    engine.box([
      'NLimit',
      ['Function', body, 'x'],
      point,
      ...(dir === undefined ? [] : [dir]),
    ] as Json);
  const floor: Json = ['Floor', 'x'];
  const inverse: Json = ['Divide', 1, 'x'];
  /** 1 + jump/1000 + 1/x */
  const small = (jump: Json): Json => [
    'Add',
    1,
    ['Multiply', 0.001, jump],
    inverse,
  ];
  /** 1 + 10⁻⁵·jump + 10⁹·x^(-1/4) */
  const slow = (jump: Json): Json => [
    'Add',
    1,
    ['Multiply', 0.00001, jump],
    ['Multiply', 1e9, ['Power', 'x', -0.25]],
  ];

  test('the witnesses of the issue', () => {
    const first = engine.box([
      'NLimit',
      [
        'Function',
        [
          'Add',
          1,
          ['Multiply', 0.001, ['Power', -1, ['Ceil', 'x']]],
          ['Divide', 1, 'x'],
        ],
        'x',
      ],
      'PositiveInfinity',
    ]);
    const second = engine.box([
      'NLimit',
      [
        'Function',
        [
          'Add',
          1,
          ['Multiply', 0.00001, ['Power', -1, ['Floor', 'x']]],
          ['Multiply', 1000000000, ['Power', 'x', -0.25]],
        ],
        'x',
      ],
      'PositiveInfinity',
    ]);
    for (const e of [first, second]) {
      expect(e.evaluate().isNaN).toBe(true);
      expect(e.N().isNaN).toBe(true);
    }
  });

  test('alternation stops when the exponent reaches a cap', () => {
    for (const cap of [10000, 10001, 1001]) {
      const exponent: Json = ['Floor', ['Min', 'x', cap]];
      const body = small(['Power', -1, exponent]);
      expect(nlimit(body).evaluate().re).toBeCloseTo(
        1 + 0.001 * (-1) ** cap,
        9
      );
    }
  });

  test('N() of a Limit gives NaN too', () => {
    const body = small(['Power', -1, ['Ceil', 'x']]);
    expect(
      engine.box(['Limit', ['Function', body, 'x'], 'PositiveInfinity']).N()
        .isNaN
    ).toBe(true);
  });

  test.each<[string, Json]>([
    ['Mod', slow(['Mod', 'x', 2])],
    ['Fract', slow(['Fract', 'x'])],
    ['Round', slow(['Power', -1, ['Round', 'x']])],
    ['Remainder', slow(['Remainder', 'x', 2])],
    [
      'a comparison',
      slow(['Which', ['Equal', ['Mod', floor, 2], 0], 1, 'True', -1]),
    ],
    ['GCD', small(['GCD', ['Ceil', 'x'], 2])],
    ['IsEven', small(['If', ['IsEven', ['Ceil', 'x']], 1, -1])],
    ['the sign of a sine', small(['Sign', ['Sin', ['Multiply', 2, 'x']]])],
    [
      'the test of a sine',
      small(['If', ['Greater', ['Sin', ['Multiply', 2, 'x']], 0], 1, -1]),
    ],
    ['two floors', small(['Subtract', floor, ['Floor', ['Add', 'x', 0.5]]])],
    ['cos(πn)', small(['Cos', ['Multiply', 'Pi', ['Ceil', 'x']]])],
    [
      'an alternating sum',
      small(['Sum', ['Power', -1, 'k'], ['Limits', 'k', 1, ['Ceil', 'x']]]),
    ],
    [
      'a complex function',
      small(['Multiply', 'ImaginaryUnit', ['Power', -1, ['Ceil', 'x']]]),
    ],
    [
      'a condition in a complex function',
      ['Add', 'ImaginaryUnit', small(['If', ['IsEven', ['Ceil', 'x']], 1, -1])],
    ],
    [
      'a small function',
      ['Multiply', 1e-6, small(['Power', -1, ['Ceil', 'x']])],
    ],
    [
      'the distance to the nearest integer',
      slow(['Abs', ['Subtract', 'x', ['Round', 'x']]]),
    ],
    ['a triangle wave', slow(['Abs', ['Subtract', ['Mod', 'x', 2], 1]])],
  ])('%s: no limit', (_name, body) => {
    expect(nlimit(body).evaluate().isNaN).toBe(true);
  });

  test('a jump smaller than the tolerance of the samples gives NaN', () => {
    const body: Json = [
      'Add',
      1,
      ['Multiply', 4e-7, ['Power', -1, floor]],
      ['Multiply', 1e9, ['Power', 'x', -0.25]],
    ];
    expect(nlimit(body).evaluate().isNaN).toBe(true);
  });

  test('a jumping term with complex values does not change the limit', () => {
    // sgn(s + i) − s/√2 is i/√2 for s = ±1.
    const s: Json = ['Power', -1, ['Ceil', 'x']];
    const value = nlimit([
      'Subtract',
      ['Sign', ['Add', s, 'ImaginaryUnit']],
      ['Divide', s, ['Sqrt', 2]],
    ]).evaluate();
    expect(value.re).toBeCloseTo(0, 8);
    expect(value.im).toBeCloseTo(Math.SQRT1_2, 8);
  });

  test('a single jump at a large finite point keeps its one-sided limits', () => {
    expect(nlimit(floor, 1000, -1).evaluate().re).toBe(999);
    expect(nlimit(['Ceil', 'x'], 100, 1).evaluate().re).toBe(101);
    expect(nlimit(['Mod', 'x', 360], 360, -1).evaluate().re).toBeCloseTo(360);
    const sign: Json = ['Sign', ['Subtract', 'x', 100]];
    expect(nlimit(sign, 100, 1).evaluate().re).toBe(1);
    expect(nlimit(sign, 100, -1).evaluate().re).toBe(-1);
  });

  test('a user function, and a limit at 0', () => {
    const ce = new ComputeEngine();
    ce.assign('p', ce.box(['Function', ['Power', -1, ['Ceil', 'x']], 'x']));
    expect(
      ce
        .box([
          'NLimit',
          ['Function', small(['p', 'x']), 'x'],
          'PositiveInfinity',
        ])
        .evaluate().isNaN
    ).toBe(true);
    const near: Json = [
      'Add',
      1,
      ['Multiply', 0.001, ['Power', -1, ['Ceil', inverse]]],
      'x',
    ];
    expect(nlimit(near, 0).evaluate().isNaN).toBe(true);
    expect(nlimit(near, 0, 0).evaluate().isNaN).toBe(true);
  });

  test.each<[string, Json, number]>([
    ['(-1)^⌊x⌋/x', ['Divide', ['Power', -1, floor], 'x'], 0],
    [
      '1 + (2 + (-1)^⌊x⌋)·x^(-0.1)',
      [
        'Add',
        1,
        ['Multiply', ['Add', 2, ['Power', -1, floor]], ['Power', 'x', -0.1]],
      ],
      1,
    ],
    ['mod(x, 3)/x', ['Divide', ['Mod', 'x', 3], 'x'], 0],
    [
      '(1 + 1/⌊x⌋)^⌊x⌋',
      ['Power', ['Add', 1, ['Divide', 1, floor]], floor],
      Math.E,
    ],
    ['⌊πx⌋/x', ['Divide', ['Floor', ['Multiply', 'Pi', 'x']], 'x'], Math.PI],
    ['gcd(⌊x⌋, 2)/x', ['Divide', ['GCD', floor, 2], 'x'], 0],
    [
      'binomial(⌊x⌋, 2)/x²',
      ['Divide', ['Binomial', floor, 2], ['Square', 'x']],
      0.5,
    ],
    [
      'a harmonic sum',
      [
        'Subtract',
        ['Sum', ['Divide', 1, 'k'], ['Limits', 'k', 1, floor]],
        ['Ln', 'x'],
      ],
      0.5772156649,
    ],
    ['sgn(sin x)/x', ['Divide', ['Sign', ['Sin', 'x']], 'x'], 0],
    [
      '1 + sgn(sin x + x/10¹²)/1000',
      [
        'Add',
        1,
        [
          'Multiply',
          0.001,
          ['Sign', ['Add', ['Sin', 'x'], ['Divide', 'x', 1e12]]],
        ],
      ],
      1.001,
    ],
    // Rounding makes the limits of the smooth functions differ by 1e-8.
    [
      '√(⌊x⌋ + 1) − √⌊x⌋',
      ['Subtract', ['Sqrt', ['Add', floor, 1]], ['Sqrt', floor]],
      0,
    ],
    ['⌊x⌋·e^(-x)', ['Multiply', floor, ['Exp', ['Negate', 'x']]], 0],
    [
      '⌊√x⌋/(√x + 1)',
      ['Divide', ['Floor', ['Sqrt', 'x']], ['Add', ['Sqrt', 'x'], 1]],
      1,
    ],
    [
      '10⁻⁹·(-1)^⌊x⌋/x',
      ['Multiply', 1e-9, ['Divide', ['Power', -1, floor], 'x']],
      0,
    ],
    [
      '1 + mod((2 + (-1)^⌊x⌋)·x^(-0.2), 1)',
      [
        'Add',
        1,
        [
          'Mod',
          ['Multiply', ['Add', 2, ['Power', -1, floor]], ['Power', 'x', -0.2]],
          1,
        ],
      ],
      1,
    ],
    [
      'an alternating sum',
      [
        'Sum',
        ['Divide', ['Power', -1, 'k'], ['Square', 'k']],
        ['Limits', 'k', 1, floor],
      ],
      -(Math.PI ** 2) / 12,
    ],
    // The jumping terms have related values.
    ['⌊x + 1⌋ − ⌊x⌋', ['Subtract', ['Floor', ['Add', 'x', 1]], floor], 1],
    [
      '⌊x⌋ + fract(x) − x',
      ['Subtract', ['Add', floor, ['Fract', 'x']], 'x'],
      0,
    ],
    ['(-1)^(2⌊x⌋)', ['Power', -1, ['Multiply', 2, floor]], 1],
    ['cos(2π⌊x⌋)', ['Cos', ['Multiply', 2, 'Pi', floor]], 1],
    [
      'complementary conditions',
      [
        'Which',
        ['Greater', ['Sin', 'x'], 0],
        inverse,
        ['LessEqual', ['Sin', 'x'], 0],
        ['Divide', 2, 'x'],
      ],
      0,
    ],
    [
      '⌊1/2 + sin(x)/4⌋',
      ['Floor', ['Add', 0.5, ['Multiply', 0.25, ['Sin', 'x']]]],
      0,
    ],
    // These terms stop jumping before ∞.
    ['⌊1 + 1/x⌋', ['Floor', ['Add', 1, inverse]], 1],
    ['⌊arctan x⌋', ['Floor', ['Arctan', 'x']], 1],
    ['sgn x', ['Sign', 'x'], 1],
    ['if x > 3', ['If', ['Greater', 'x', 3], 1, 0], 1],
  ])('%s keeps its limit', (_name, body, expected) => {
    expect(nlimit(body).evaluate().re).toBeCloseTo(expected, 8);
  });
});
