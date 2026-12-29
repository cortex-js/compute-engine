import { ComputeEngine } from '../../../src/compute-engine';
import { adaptiveQuadrature } from '../../../src/compute-engine/numerics/gauss-kronrod';
import type { MathJsonExpression } from '../../../src/math-json/types';

// The inline integral over [0, ∞) runs only in the nightly run (CE_NIGHTLY):
// the version with a called function checks the same factor in every run.
const NIGHTLY = process.env.CE_NIGHTLY === '1';
const testNightly = NIGHTLY ? test : test.skip;

/**
 * An integral in the body of a function that the integrand calls is not in the
 * expression of the integrand, so only the quadrature can see it, when it runs.
 */
describe('AN INNER INTEGRAL IN THE BODY OF A CALLED FUNCTION', () => {
  test('its error is in the error of the outer integral', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'F',
      ce.parse('y \\mapsto \\int_0^1 \\frac{e^{-xy}}{x^{0.9}} dx')
    );
    const result = ce.parse('\\int_0^1 F(y) dy').N().json as [
      string,
      number,
      number,
    ];
    expect(result[0]).toBe('Measurement');
    // The sum of `(−1)ᵏ/(k!·(k + 0.1)·(k + 1))` over `k`, term by term.
    const truth = 9.613168299501476;
    expect(Math.abs(result[1] - truth)).toBeLessThanOrEqual(result[2]);
    // The error of the inner integral is about `9e-10`, and the error of the
    // outer quadrature alone about `9e-15`.
    expect(result[2]).toBeGreaterThan(1e-11);
  });

  /**
   * The inner integral `I(y) = ∫₀¹ e^(−xy)/x^0.99 dx` has an error of about
   * `1e-10`, and of about `0.1` for `y > 1000`, where it does not converge.
   * The factor of `I(y)` in the integrand applies to this error.
   */
  describe('a factor of the inner integral applies to its error', () => {
    const measurement = (ce: ComputeEngine, latex: string) => {
      const json = ce.parse(latex).N().json as [string, number, number];
      expect(json[0]).toBe('Measurement');
      return { value: json[1], error: json[2] };
    };
    // `∫₀^∞ e^(−y)·I(y) dy = ∫₀¹ x^(−0.99)/(1 + x) dx
    // = (ψ(0.505) − ψ(0.005))/2`.
    const decayTruth = 99.31498827291576;

    testNightly('the factor e^(−y) over [0, ∞)', () => {
      const r = measurement(
        new ComputeEngine(),
        '\\int_0^{\\infty} e^{-y}\\int_0^1 \\frac{e^{-xy}}{x^{0.99}} dx dy'
      );
      expect(Math.abs(r.value - decayTruth)).toBeLessThanOrEqual(r.error);
      expect(r.error).toBeLessThan(1e-7);
    });

    test('the factor e^(−y) of a called function', () => {
      const ce = new ComputeEngine();
      ce.assign(
        'F',
        ce.parse('y \\mapsto \\int_0^1 \\frac{e^{-xy}}{x^{0.99}} dx')
      );
      const r = measurement(ce, '\\int_0^{\\infty} e^{-y} F(y) dy');
      expect(Math.abs(r.value - decayTruth)).toBeLessThanOrEqual(r.error);
      expect(r.error).toBeLessThan(1e-7);
    });

    test('the factor 10^(−12) over [0, 1]', () => {
      // Over `[0, 1]`, the exponent `0.9` gives an inner error of about
      // `9e-10`, which the factor makes about `9e-22`.
      const r = measurement(
        new ComputeEngine(),
        '\\int_0^1 10^{-12}\\int_0^1 \\frac{e^{-xy}}{x^{0.9}} dx dy'
      );
      // The sum of `(−1)ᵏ/(k!·(k + 0.1)·(k + 1))` over `k`, times `10⁻¹²`.
      const truth = 1e-12 * 9.613168299501476;
      expect(Math.abs(r.value - truth)).toBeLessThanOrEqual(r.error);
      expect(r.error).toBeLessThan(1e-20);
    });
  });

  /**
   * An integrand that did not compile is measured too: the function `G` has
   * only an `evaluate` handler, which gives no value for a symbol. Its inner
   * integral `∫₀^y √x dx` is computed
   * on two panels, with an error of about `1e-2`.
   */
  describe('an integrand that did not compile', () => {
    const integral = (body: MathJsonExpression) => {
      const ce = new ComputeEngine();
      // The evaluations of `G`, and those that computed the inner integral.
      const count = { evaluations: 0, computed: 0 };
      ce.declare('G', {
        signature: '(real) -> real',
        evaluate: ([y]) => {
          if (Number.isNaN(y.re)) return undefined;
          count.evaluations += 1;
          let computed = false;
          const r = adaptiveQuadrature(
            (x) => {
              computed = true;
              return Math.sqrt(x);
            },
            0,
            y.re,
            { maxIntervals: 2, initialPanels: 1 }
          );
          if (computed) count.computed += 1;
          return ce.number(r.estimate);
        },
      });
      const json = ce.box(['Integrate', ['Function', body, 'y'], 0, 1]).N()
        .json as [string, number, number];
      expect(json[0]).toBe('Measurement');
      return { value: json[1], error: json[2], ...count };
    };
    const truth = 1e-6 * (4 / 15);

    test('the factor 10^(−6) applies to the error of the inner integral', () => {
      const r = integral(['Multiply', 1e-6, ['G', 'y']]);
      expect(Math.abs(r.value - truth)).toBeLessThanOrEqual(r.error);
      expect(r.error).toBeLessThan(1e-8);
      // Each point is evaluated a second time for the measure, and the
      // inner integral is not computed then.
      expect(r.evaluations).toBe(2 * r.computed);
    });

    test('an integrand with an effect is not evaluated a second time', () => {
      // `Random()` would draw a second number at each point. The error of a
      // value is then not measured: it is the error of the inner integral,
      // with no factor.
      const r = integral([
        'Add',
        ['Multiply', 1e-6, ['G', 'y']],
        ['Multiply', 1e-300, ['Random']],
      ]);
      expect(r.evaluations).toBe(r.computed);
      expect(Math.abs(r.value - truth)).toBeLessThanOrEqual(r.error);
      expect(r.error).toBeGreaterThan(1e-4);
    });
  });

  test.each([
    ['a real integrand', 'real', 0],
    // The real and imaginary parts refine the same panels, so the second pass
    // reads every sample from the cache and runs no inner quadrature.
    ['a complex integrand', 'number', 1],
  ] as [string, string, number][])(
    '%s that does not converge is not sampled',
    (_, resultType, imaginaryFactor) => {
      // The factor `sin(10⁵·y)` uses up the panels of the outer quadrature, so
      // the outer result does not converge, and the Monte-Carlo fallback of an
      // integrand that did not compile would take 10⁴ more samples, each with
      // an inner quadrature.
      const ce = new ComputeEngine();
      // The number of evaluations of `G` that computed the inner integral.
      // The quadrature evaluates `G` a second time at each point to measure
      // how its value changes with the inner integral; the inner integral is
      // not computed then, so its integrand is not called.
      let evaluations = 0;
      ce.declare('G', {
        signature: `(real) -> ${resultType}`,
        evaluate: ([y]) => {
          if (Number.isNaN(y.re)) return undefined;
          let computed = false;
          const r = adaptiveQuadrature(
            (x) => {
              computed = true;
              return Math.exp(-x);
            },
            0,
            y.re
          );
          if (computed) evaluations += 1;
          const v = Math.sin(1e5 * y.re) * r.estimate;
          return ce.number(ce.complex(v, imaginaryFactor * v));
        },
      });
      ce.box([
        'Integrate',
        ['Function', ['G', 'y'], 'y'],
        ['Limits', 'y', 0, 1],
      ]).N();
      // The quadrature takes about 10⁴ evaluations of its own, and the
      // Monte-Carlo fallback 10⁴ more.
      expect(evaluations).toBeGreaterThan(5_000);
      expect(evaluations).toBeLessThan(15_000);
    }
  );
});

/**
 * The outer integral of the same document: each outer sample runs an inner
 * adaptive quadrature (compiled to `_SYS.integrate`). The error of the inner
 * integrals has the same sign at neighboring samples, so the outer quadrature
 * does not see it: the reported error includes it (`withNestedErrors`,
 * `numerics/gauss-kronrod.ts`).
 *
 * The reference values do not use the Compute Engine. The inner integral is
 * `(√((1 + ε)² − y²) − √(1 − y²))/ε` plus the integral of `ρ/√(ρ² − y²)`
 * over `ln(ρ − 1)` from `ln ε` to `ln(√(100 + y²) − 1)` (where
 * `ρ = √(x² + y²)`), and the outer integral uses `y = 1 − u²`, which removes
 * the square-root behavior at `y = 1`. Both are smooth, and composite
 * 30-point Gauss–Legendre rules with 40 to 300 panels agree to 5e-14.
 * (The reference of `scripts/repros/2026-10-26-hy-reference-values.mts` in
 * the Tycho repository, 5.2869394 for `ε = 0.01`, is accurate only to about
 * 3e-6.)
 */
describe('the nested integral of a piecewise integrand (Tycho row HY)', () => {
  const ce = new ComputeEngine();
  ce.declare('d', 'function');
  ce.assign(
    'd',
    ce.box([
      'Function',
      [
        'ElementMax',
        0,
        [
          'Subtract',
          ['Sqrt', ['Add', ['Power', 'x', 2], ['Power', 'r', 2]]],
          1,
        ],
      ],
      'x',
      'r',
    ])
  );
  ce.declare('n', 'function');
  ce.assign(
    'n',
    ce.box([
      'Function',
      [
        'Multiply',
        ['Divide', 1, ['ElementMax', 'e_ps', ['d', 'x', 'r']]],
        [
          'Which',
          ['LessEqual', 'r', 1],
          [
            'Which',
            [
              'Less',
              'x',
              ['Negate', ['Sqrt', ['Subtract', 1, ['Power', 'r', 2]]]],
            ],
            1,
            'True',
            0,
          ],
          'True',
          1,
        ],
      ],
      'x',
      'r',
      'e_ps',
    ])
  );
  const body = (eps: number) =>
    ce.box([
      'Integrate',
      [
        'Function',
        [
          'Multiply',
          'y',
          [
            'If',
            ['LessEqual', 0, 'y', 5],
            [
              'Integrate',
              ['Function', ['n', 'x', 'y', eps], 'x'],
              ['Limits', 'x', -10, 10],
            ],
          ],
        ],
        'y',
      ],
      ['Limits', 'y', 0, 1],
    ]);

  test.each([
    [0.01, 5.28694266088],
    [0.2, 2.79158970333097],
  ])('ε = %p', (eps, reference) => {
    const v = body(eps).N();
    expect(v.operator).toBe('Measurement');
    const json = v.json as [string, unknown, unknown];
    const num = (x: unknown) =>
      Number(
        typeof x === 'object' && x !== null ? (x as { num: string }).num : x
      );
    const value = num(json[1]);
    const uncertainty = num(json[2]);
    // The uncertainty bounds the true error, and is at most 1e-8 relative.
    expect(Math.abs(value - reference)).toBeLessThanOrEqual(uncertainty);
    expect(uncertainty).toBeLessThan(1e-8 * reference);
  });
});
