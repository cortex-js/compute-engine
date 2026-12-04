import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';

// An integrand that does not compile — here, operators declared with only a
// JavaScript `evaluate` handler — must still be integrated by the adaptive
// Gauss–Kronrod quadrature, not only by the 1e4-sample Monte-Carlo estimate.
// The Monte-Carlo estimate has a relative error of about 1e-2; the quadrature
// reaches about 1e-10 on these integrands.

const ce = new ComputeEngine();
let calls = 0;

function declareNumeric(
  name: string,
  fn: (x: number) => number | [re: number, im: number]
): void {
  ce.declare(name, {
    signature: '(number) -> number',
    evaluate: ([x], { engine }) => {
      if (!x.isNumberLiteral) return undefined;
      calls += 1;
      const v = fn(x.re);
      return Array.isArray(v)
        ? engine.number(engine.complex(v[0], v[1]))
        : engine.number(v);
    },
  });
}

declareNumeric('Sq', (x) => x * x);
declareNumeric('InvSqrt', (x) => 1 / Math.sqrt(x));
declareNumeric('CosTwenty', (x) => Math.cos(20 * x));
declareNumeric('Gauss', (x) => Math.exp(-x * x));
declareNumeric('Cis', (x) => [Math.cos(x), Math.sin(x)]);
declareNumeric('Inv', (x) => 1 / x);
declareNumeric('SinInv', (x) => Math.sin(1 / x));
declareNumeric('SinInvOverX', (x) => Math.sin(1 / x) / x);
declareNumeric('Bad', () => NaN);
// An operator whose value still holds a free symbol that the integrand, as
// written, does not show: `Hidden(x)` evaluates to `x·y`.
ce.declare('Hidden', {
  signature: '(number) -> number',
  evaluate: ([x], { engine }) =>
    x.isNumberLiteral ? engine.box(['Multiply', x, 'y']) : undefined,
});

function integrate(body: unknown, lower: unknown, upper: unknown): Expression {
  calls = 0;
  return ce.box(['Integrate', body, ['Limits', 'x', lower, upper]] as any).N();
}

function value(r: Expression): { re: number; im: number; error: number } {
  expect(r.operator).toBe('Measurement');
  const [v, e] = (r as any).ops as Expression[];
  return { re: v.re, im: v.im, error: e.re };
}

describe('Integrate(...).N() of an integrand that does not compile', () => {
  test('a smooth integrand uses the quadrature', () => {
    const r = value(integrate(['Sq', 'x'], 0, 1));
    expect(Math.abs(r.re - 1 / 3)).toBeLessThan(1e-12);
    expect(r.error).toBeLessThan(1e-10);
    // A few panels of 15 nodes each, not 1e4 samples.
    expect(calls).toBeLessThan(1000);
  });

  test('an endpoint-singular integrand: ∫₀¹ x^(-1/2) dx = 2', () => {
    const r = value(integrate(['InvSqrt', 'x'], 0, 1));
    expect(Math.abs(r.re - 2)).toBeLessThan(1e-9);
    expect(r.error).toBeLessThan(1e-8);
    expect(calls).toBeLessThan(1e4);
  });

  test('an oscillatory integrand: ∫₀³ cos(20x) dx = sin(60)/20', () => {
    const r = value(integrate(['CosTwenty', 'x'], 0, 3));
    expect(Math.abs(r.re - Math.sin(60) / 20)).toBeLessThan(1e-12);
  });

  test('a doubly-infinite interval: ∫ e^(-x²) dx = √π', () => {
    const r = value(
      integrate(['Gauss', 'x'], 'NegativeInfinity', 'PositiveInfinity')
    );
    expect(Math.abs(r.re - Math.sqrt(Math.PI))).toBeLessThan(1e-12);
  });

  test('a complex-valued integrand: ∫₀^π e^(ix) dx = 2i', () => {
    const r = value(integrate(['Cis', 'x'], 0, 'Pi'));
    expect(Math.abs(r.re)).toBeLessThan(1e-12);
    expect(Math.abs(r.im - 2)).toBeLessThan(1e-12);
  });

  test('a divergent integrand answers NaN, not a Monte-Carlo mean', () => {
    // Before, Monte Carlo reported a finite value such as `10.9 ± 1.4`.
    expect(integrate(['Inv', 'x'], 0, 1).isNaN).toBe(true);
    // A divergence on an infinite tail, with an integrand of one sign, is
    // `+∞` (ROADMAP CE-391; it was `NaN`).
    expect(integrate(['Inv', 'x'], 1, 'PositiveInfinity').json).toEqual(
      'PositiveInfinity'
    );
  });

  test('the quadrature of an interpreted integrand has a bounded cost', () => {
    // `sin(1/x)` does not converge: the panel budget stops the quadrature
    // after 240 + 15 + 314 × 30 = 9 675 evaluations (the 15 are the common
    // endpoints of the 16 starting panels, read by the test of a jump next to
    // a panel endpoint), plus at most one sample near each end of a panel
    // where the endpoint sample misses the parabola of the nodes
    // (`hiddenEdgeError`): 30 ends of the starting panels and 2 × 628 ends of
    // the new panels, 10 961 at most (9 792 measured). Its error bound still
    // beats the 1e4-sample Monte-Carlo estimate, so the quadrature result is
    // kept.
    // The value of ∫₀¹ sin(1/x) dx is 0.50406706190692837...
    const r = value(integrate(['SinInv', 'x'], 0, 1));
    expect(calls).toBeLessThanOrEqual(10961);
    expect(Math.abs(r.re - 0.5040670619069283)).toBeLessThanOrEqual(
      Math.max(r.error, 1e-4)
    );
  });

  test('when the quadrature fails, Monte Carlo is still the fallback', () => {
    // `sin(1/x)/x` on [0, 1] neither converges nor gives a bound that beats
    // the 1e4-sample estimate: after the quadrature's budget, the 1e4
    // Monte-Carlo samples are drawn, and the result is still a measurement.
    const r = integrate(['SinInvOverX', 'x'], 0, 1);
    expect(r.operator).toBe('Measurement');
    expect(calls).toBeGreaterThan(9660);
  });

  test('an integrand that is NaN everywhere gives NaN', () => {
    // Every sample is the undefined value, so the integral has no value
    // either: `NaN`, as `NIntegrate` gives (user decision 2026-10-23). Before
    // the decision the `Integrate` expression was kept.
    expect(integrate(['Bad', 'x'], 0, 1).isNaN).toBe(true);
  });

  test('an integrand whose samples are symbolic stays symbolic', () => {
    // No sample is a number, and the samples are expressions in a free
    // symbol: nothing was integrated, and the `Integrate` expression is kept.
    expect(integrate(['Hidden', 'x'], 0, 1).operator).toBe('Integrate');
  });

  test('a compiled integrand is unchanged', () => {
    const r = value(integrate(['Power', 'x', 2], 0, 1));
    expect(Math.abs(r.re - 1 / 3)).toBeLessThan(1e-15);
    // The compiled integrand does not call the `evaluate` handlers.
    expect(calls).toBe(0);
  });
});

describe("Nested integrals in interpreted calls", () => {
  // CE-624: with `jit = 'off'` the interpreter evaluates each sample of an
  // integrand. When the integrand calls a function whose body is an integral
  // with no closed form, the exact evaluation of a sample is an `Integrate`
  // expression, not a number. For a pure integrand, its numeric value (`.N()`)
  // computes the inner integral by quadrature, and the later samples are
  // evaluated once each with a numeric request. An impure integrand is not
  // evaluated a second time at a point.

  /** `g(y) := ∫₀¹ e^(−x²y)·cos(x) dx` has no closed form in `x`. */
  function engineWithG(jit: 'auto' | 'off'): ComputeEngine {
    const ce = new ComputeEngine();
    ce.jit = jit;
    ce.parse('g(y)\\coloneq\\int_0^1 e^{-x^2y}\\cos(x)\\,dx').evaluate();
    return ce;
  }

  // Each interpreted integral below takes a few seconds.
  const TIMEOUT = 60_000;

  describe('CE-624: an interpreted integral of a function defined by an integral', () => {
    test(
      '∫₀¹ g(y) dy has the value of the compiled route',
      () => {
        const compiled = engineWithG('auto').parse('\\int_0^1 g(y)\\,dy').N().re;
        expect(compiled).toBeCloseTo(0.7407973366376666, 12);

        const interpreted = engineWithG('off').parse('\\int_0^1 g(y)\\,dy').N();
        expect(interpreted.re).toBeCloseTo(compiled, 12);
      },
      TIMEOUT
    );

    test(
      'NIntegrate of the same integrand',
      () => {
        const ce = engineWithG('off');
        const r = ce
          .expr(['NIntegrate', ['Function', ['g', 'y'], 'y'], 0, 1])
          .N();
        expect(r.re).toBeCloseTo(0.7407973366376666, 12);
      },
      TIMEOUT
    );

    test(
      'an impure integrand runs once at each point',
      () => {
        const ce = engineWithG('off');
        const points: number[] = [];
        ce.declare('h', {
          signature: '(real) -> real',
          pure: false,
          evaluate: ([y]) => {
            points.push(y.re);
            return ce.function('g', [y]).evaluate();
          },
        });
        ce.expr(['NIntegrate', ['Function', ['h', 'y'], 'y'], 0, 1]).N();
        expect(points.length).toBeGreaterThan(0);
        expect(new Set(points).size).toBe(points.length);
      },
      TIMEOUT
    );
  });
});

describe("Integrands with no value", () => {
  // Under `.N()`, an integral whose integrand has no value at any sample (a
  // selection with no selected arm, `NaN`, arithmetic with `Missing`) is
  // `NaN`, as `NIntegrate` and the compiled routes give (user decision
  // 2026-10-23, Tycho row 411). Before the decision the `Integrate`
  // expression was kept. An integrand that still holds a free symbol stays
  // symbolic.

  const ce = new ComputeEngine();

  const integral = (body: unknown, ...limits: unknown[][]): unknown => [
    'Integrate',
    ['Function', body, ...limits.map((l) => l[0])],
    ...limits.map((l) => ['Limits', ...l]),
  ];

  describe('Integrate(...).N() of an integrand with no value', () => {
    test.each([
      ['Which(t > 5, 1)', ['Which', ['Greater', 't', 5], 1]],
      ['If(t > 5, 1)', ['If', ['Greater', 't', 5], 1]],
      ['t·NaN', ['Multiply', 't', 'NaN']],
      ['t·Missing', ['Multiply', 't', 'Missing']],
    ])('∫₀¹ %s dt is NaN', (_label, body) => {
      expect(ce.box(integral(body, ['t', 0, 1]) as never).N().isNaN).toBe(true);
    });

    test('NIntegrate gives the same answer', () => {
      expect(
        ce
          .box([
            'NIntegrate',
            ['Function', ['Which', ['Greater', 't', 5], 1], 't'],
            0,
            1,
          ])
          .N().isNaN
      ).toBe(true);
    });

    test('the parse route', () => {
      const e = ce.parse(String.raw`\int_0^1 \left\{t > 5: 1\right\} \mathrm{d}t`);
      expect(e.N().isNaN).toBe(true);
    });

    test('a double integral', () => {
      const e = ce.box(
        integral(['Which', ['Greater', 't', 5], 1], ['t', 0, 1], ['s', 0, 1]) as never
      );
      expect(e.N().isNaN).toBe(true);
    });

    test('a free symbol keeps the integral symbolic', () => {
      for (const body of [
        ['Multiply', 't', 'D'],
        ['g', 't'],
      ]) {
        const e = ce.box(integral(body, ['t', 0, 1]) as never).N();
        expect(e.operator).toBe('Integrate');
      }
    });

    test('an integrand with a value on part of the range is unchanged', () => {
      // `Which(t > 1/2, 1)` has no value on [0, 1/2]: the quadrature meets NaN
      // samples and numbers, and the integral is NaN.
      const e = ce.box(
        integral(['Which', ['Greater', 't', ['Rational', 1, 2]], 1], ['t', 0, 1]) as never
      );
      expect(e.N().isNaN).toBe(true);
    });
  });
});
