import { ComputeEngine } from '../../../../src/compute-engine';
import { isNumber } from '../../../../src/compute-engine/boxed-expression/type-guards';

/**
 * `NIntegrate(f, a, b)` uses the same methods, in the same order, as
 * `Integrate(f, x, a, b).N()` (user decision 2026-10-01): the oscillatory
 * quadrature on a semi-infinite interval, then the adaptive Gauss–Kronrod
 * quadrature, `NaN` for a divergent integral, and Monte Carlo only when the
 * quadrature does not converge. Before this decision `NIntegrate` always
 * sampled, and `NIntegrate(x ↦ x², 0, 1)` gave `0.333422`.
 *
 * The reference values were computed independently with mpmath at 30 digits.
 */

const ce = new ComputeEngine();

const nIntegrate = (body: unknown, a: unknown, b: unknown, engine = ce) =>
  engine.box(['NIntegrate', ['Function', body, 'x'], a, b] as any).evaluate();

/** Count the draws of the derived random sub-streams during `fn`. */
function drawsDuring(engine: ComputeEngine, fn: () => unknown): number {
  let draws = 0;
  const proto = Object.getPrototypeOf(engine) as {
    _substream: (tag: number) => () => number;
  };
  const original = proto._substream;
  proto._substream = function (this: ComputeEngine, tag: number) {
    const stream = original.call(this, tag);
    return () => {
      draws += 1;
      return stream();
    };
  };
  try {
    fn();
  } finally {
    proto._substream = original;
  }
  return draws;
}

describe('NIntegrate uses quadrature first', () => {
  test('a smooth integrand: ∫₀¹ x² dx = 1/3', () => {
    let r: any;
    const draws = drawsDuring(ce, () => {
      r = nIntegrate(['Power', 'x', 2], 0, 1);
    });
    expect(r.re).toBeCloseTo(1 / 3, 15);
    expect(r.im).toBe(0);
    // The quadrature converged: no sample was drawn.
    expect(draws).toBe(0);
  });

  test('the result is a plain number, not a Measurement', () => {
    const r = nIntegrate(['Power', 'x', 2], 0, 1);
    expect(isNumber(r)).toBe(true);
    expect(r.operator).not.toBe('Measurement');
  });

  test('an endpoint singularity: ∫₀¹ x^(−1/2) dx = 2', () => {
    const r = nIntegrate(['Power', 'x', ['Rational', -1, 2]], 0, 1);
    expect(r.re).toBeCloseTo(2, 9);
  });

  test('a semi-infinite interval: ∫₀^∞ e^(−x) dx = 1', () => {
    const r = nIntegrate(['Exp', ['Negate', 'x']], 0, 'PositiveInfinity');
    expect(r.re).toBeCloseTo(1, 12);
  });

  test('an oscillatory semi-infinite integrand: ∫₀^∞ sin(x)/x dx = π/2', () => {
    const r = nIntegrate(['Divide', ['Sin', 'x'], 'x'], 0, 'PositiveInfinity');
    expect(r.re).toBeCloseTo(Math.PI / 2, 6);
  });

  test('a divergent integral: ∫₀¹ 1/x dx is +oo', () => {
    // The pole at the bound 0 gives the sign of the divergence: `1/x` is
    // positive on `(0, 1]`.
    let r: any;
    const draws = drawsDuring(ce, () => {
      r = nIntegrate(['Divide', 1, 'x'], 0, 1);
    });
    expect(r.toString()).toBe('+oo');
    // A diagnosed divergence skips the Monte-Carlo fallback.
    expect(draws).toBe(0);
  });

  test('a divergent integral with no sign: ∫₀¹ (1/x − 1/(1 − x)) dx is NaN', () => {
    // `+∞` at the bound 0, `−∞` at the bound 1: the integral has no value.
    let r: any;
    const draws = drawsDuring(ce, () => {
      r = nIntegrate(
        ['Subtract', ['Divide', 1, 'x'], ['Divide', 1, ['Subtract', 1, 'x']]],
        0,
        1
      );
    });
    expect(r.isNaN).toBe(true);
    expect(draws).toBe(0);
  });

  test('a pole strictly inside the bounds: ∫₀² 1/(x−1)² dx = +∞', () => {
    const r = nIntegrate(['Power', ['Subtract', 'x', 1], -2], 0, 2);
    expect(r.re).toBe(Infinity);
  });

  test('a complex-valued integrand: ∫₀^π e^(ix) dx = 2i', () => {
    const r = nIntegrate(['Exp', ['Multiply', 'ImaginaryUnit', 'x']], 0, 'Pi');
    expect(r.re).toBeCloseTo(0, 12);
    expect(r.im).toBeCloseTo(2, 12);
  });

  test('an interpreted integrand: ∫₀¹ x² dx = 1/3 with jit off', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    let r: any;
    const draws = drawsDuring(engine, () => {
      r = nIntegrate(['Power', 'x', 2], 0, 1, engine);
    });
    expect(r.re).toBeCloseTo(1 / 3, 14);
    expect(draws).toBe(0);
  });

  test('a quadrature that does not converge falls back to sampling', () => {
    // ∫₀¹ sin(1/x)/√x dx = ∫₁^∞ sin(u)·u^(−3/2) du ≈ 0.5714732926. The
    // integrand oscillates infinitely often near 0, so the quadrature does
    // not converge. With jit off the fallback draws 1e4 samples, which keeps
    // the test cheap; the estimate has about 1e-2 relative error.
    const engine = new ComputeEngine();
    engine.jit = 'off';
    let r: any;
    const draws = drawsDuring(engine, () => {
      r = engine
        .box([
          'WithRandomSeed',
          1,
          [
            'NIntegrate',
            [
              'Function',
              ['Divide', ['Sin', ['Divide', 1, 'x']], ['Sqrt', 'x']],
              'x',
            ],
            0,
            1,
          ],
        ])
        .N();
    });
    expect(draws).toBeGreaterThan(0);
    expect(Math.abs(r.re - 0.5714732926)).toBeLessThan(0.1);
  });
});

/**
 * The interior-pole check examines the function that the quadrature
 * integrates. The compiled integrand reads the value of an assigned symbol,
 * so the check substitutes those values too: with `q := 1`, the pole of
 * `(y − q)⁻²` is at `y = 1`. Before, the check saw a denominator with a
 * second free symbol, gave no verdict, and the quadrature fell back to
 * unseeded sampling (`NIntegrate` gave `13931349`, then `36076471`).
 */
describe('The interior-pole check reads the values of assigned symbols', () => {
  const engine = new ComputeEngine();
  engine.assign('q', 1);
  const body = ['Power', ['Subtract', 'y', 'q'], -2];

  test('NIntegrate(y ↦ (y − q)⁻², 0, 2) with q := 1 is +∞', () => {
    let r: any;
    const draws = drawsDuring(engine, () => {
      r = engine
        .box(['NIntegrate', ['Function', body, 'y'], 0, 2] as any)
        .evaluate();
    });
    expect(r.re).toBe(Infinity);
    expect(draws).toBe(0);
  });

  test('Integrate((y − q)⁻², y, 0, 2).N() with q := 1 is +∞', () => {
    let r: any;
    const draws = drawsDuring(engine, () => {
      r = engine.box(['Integrate', body, ['Limits', 'y', 0, 2]] as any).N();
    });
    expect(r.re).toBe(Infinity);
    expect(draws).toBe(0);
  });

  test('Integrate((y − Evaluate(q))⁻², y, 0, 2).evaluate() with q := 1 is +∞', () => {
    // Before, the antiderivative was differenced across the pole: `-2`.
    const r = engine
      .box([
        'Integrate',
        ['Power', ['Subtract', 'y', ['Evaluate', 'q']], -2],
        ['Limits', 'y', 0, 2],
      ])
      .evaluate();
    expect(r.re).toBe(Infinity);
  });

  test('the iterated form with q := 1 is +∞', () => {
    const r = engine
      .box([
        'Integrate',
        body,
        ['Limits', 'y', 0, 2],
        ['Limits', 'x', 0, 2],
      ] as any)
      .N();
    expect(r.re).toBe(Infinity);
  });

  test('a new value of q moves the pole', () => {
    const local = new ComputeEngine();
    local.assign('q', 3);
    // ∫₀² (y − 3)⁻² dy = 1/(3 − 2) − 1/3 = 2/3: the pole is outside.
    const r = local
      .box(['NIntegrate', ['Function', body, 'y'], 0, 2] as any)
      .evaluate();
    expect(r.re).toBeCloseTo(2 / 3, 12);
  });

  test('a symbol with no value is not substituted', () => {
    // No verdict from the pole check: both stay unevaluated.
    const w = ['Power', ['Subtract', 'y', 'w'], -2];
    const n = engine
      .box(['NIntegrate', ['Function', w, 'y'], 0, 2] as any)
      .evaluate();
    expect(n.operator).toBe('NIntegrate');
    const i = engine.box(['Integrate', w, ['Limits', 'y', 0, 2]] as any).N();
    expect(i.operator).toBe('Integrate');
  });
});

/**
 * A function given by its name. Before, the compiled integrand returned the
 * function itself instead of its value, so every sample was `NaN`
 * (`NIntegrate(Sin, 0, 2)` was `NaN`), and the interior-pole check did not
 * run.
 */
describe('NIntegrate of a function given by its name', () => {
  const named = (name: string, a: number, b: number, engine = ce) =>
    engine.box(['NIntegrate', name, a, b] as any).evaluate();

  test('NIntegrate(Sin, 0, 2) = 1 − cos 2', () => {
    expect(named('Sin', 0, 2).re).toBeCloseTo(1 - Math.cos(2), 12);
  });

  test('NIntegrate(Tan, 0, 1.5) = −ln cos 1.5 (no pole inside)', () => {
    expect(named('Tan', 0, 1.5).re).toBeCloseTo(-Math.log(Math.cos(1.5)), 10);
  });

  test('NIntegrate(Tan, 0, 3) is NaN: tan changes sign at π/2', () => {
    let r: any;
    const draws = drawsDuring(ce, () => {
      r = named('Tan', 0, 3);
    });
    expect(r.isNaN).toBe(true);
    expect(draws).toBe(0);
  });

  test('a function that is not pure is called with numbers only', () => {
    // The check for a pole called the handler once with a symbolic argument
    // before the quadrature: an extra call of a function with effects.
    const engine = new ComputeEngine();
    const args: string[] = [];
    engine.declare('Tick', {
      signature: '(real) -> real',
      pure: false,
      evaluate: ([x]) => {
        args.push(x.toString());
        return engine.number(1);
      },
    });
    expect(named('Tick', 0, 1, engine).re).toBeCloseTo(1, 12);
    expect(args.filter((a) => Number.isNaN(Number(a)))).toEqual([]);
  });

  test('NIntegrate(Sec, 0, 2) is NaN: sec changes sign at π/2', () => {
    expect(named('Sec', 0, 2).isNaN).toBe(true);
  });

  test('a user function with a one-sign pole: g := x ↦ 1/x²', () => {
    const engine = new ComputeEngine();
    engine.declare('g', 'function');
    engine.assign('g', engine.parse('x \\mapsto 1/x^2'));
    expect(named('g', -1, 2, engine).re).toBe(Infinity);
    // ∫₁² x⁻² dx = 1/2: no pole inside.
    expect(named('g', 1, 2, engine).re).toBeCloseTo(0.5, 12);
  });

  test('a declared operator with a one-sign pole: h(x) = 1/x²', () => {
    const engine = new ComputeEngine();
    engine.declare('h', {
      signature: '(real) -> real',
      evaluate: engine.parse('x \\mapsto 1/x^2'),
    } as any);
    expect(named('h', -1, 2, engine).re).toBe(Infinity);
  });
});

describe('Integrate with a peak near a bound', () => {
  const engine = new ComputeEngine();

  test('Integrate encloses a narrow peak at the bound', () => {
    const value = (latex: string) =>
      (engine.parse(latex).N().json as [string, number, number]).slice(1);
    const [v1, e1] = value('\\int_0^1 e^{-10^8 x}\\,dx');
    expect(Math.abs(v1 - 1e-8)).toBeLessThanOrEqual(e1);
    expect(e1).toBeLessThan(1e-18);
    const [v2, e2] = value('\\int_0^1 \\frac{e^{-10^8 x}}{x^{0.99}}\\,dx');
    const expected = 1e8 ** (0.99 - 1) * 99.4325851191506;
    expect(Math.abs(v2 - expected)).toBeLessThanOrEqual(e2);
    expect(e2).toBeLessThan(1);
  });

  test('Integrate finds a peak that underflows at the nodes (CE-1312)', () => {
    const value = engine
      .box([
        'Integrate',
        ['Multiply', ['Power', 'x', 25], ['Exp', ['Negate', 'x']]],
        ['Limits', 'x', 0, 1e7],
      ])
      .N().re;
    const expected = 1.5511210043330986e25; // 25!
    expect(Math.abs(value - expected)).toBeLessThan(1e-9 * expected);
  });
});

// A name alone is the name of a function, unless the variable is named.

describe('NIntegrate of a lone symbol', () => {
  const over = (name: any, a: any, b: any): any => [
    'NIntegrate',
    name,
    ['Limits', 'x', a, b],
  ];

  test('a symbol that holds a number is a type error with no variable', () => {
    const ce = new ComputeEngine();
    ce.assign('c', 5);
    for (const name of ['c', 'Pi'])
      expect(ce.box(['NIntegrate', name, 0, 2]).evaluate().operator).toBe(
        'Error'
      );
  });

  test('a symbol that holds a number is a constant with a variable', () => {
    const ce = new ComputeEngine();
    ce.assign('c', 5);
    expect(ce.box(over('c', 0, 2)).evaluate().re).toBeCloseTo(10, 12);
    // The same value as the function literal.
    expect(
      ce.box(['NIntegrate', ['Function', 'c', 'x'], 0, 2]).evaluate().re
    ).toBeCloseTo(10, 12);
    // Bounds in decreasing order negate the integral.
    expect(ce.box(over('c', 2, 0)).evaluate().re).toBeCloseTo(-10, 12);
    expect(
      ce
        .box(over('c', 0, 'PositiveInfinity'))
        .evaluate()
        .toString()
    ).toBe('+oo');
    // CE-4141: the bare string `'λ'` is a string literal in MathJSON.
    ce.assign('λ', 5);
    expect(ce.box(over({ sym: 'λ' }, 0, 2)).evaluate().re).toBeCloseTo(10, 12);
  });

  test('the value is read at evaluation', () => {
    const ce = new ComputeEngine();
    const expr = ce.box(over('w', 0, 3));
    ce.assign('w', 2);
    expect(expr.evaluate().re).toBeCloseTo(6, 12);
    ce.assign('w', 4);
    expect(expr.evaluate().re).toBeCloseTo(12, 12);
  });

  test('a constant and a complex value', () => {
    const ce = new ComputeEngine();
    expect(ce.box(over('Pi', 0, 2)).evaluate().re).toBeCloseTo(2 * Math.PI, 12);
    ce.assign('z', ce.box(['Complex', 1, 2]));
    const z = ce.box(over('z', 0, 2)).evaluate();
    expect(z.re).toBeCloseTo(2, 12);
    expect(z.im).toBeCloseTo(4, 12);
  });

  test('a symbol that names a function keeps its reading', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.box(['Function', ['Square', 'x'], 'x']));
    expect(ce.box(['NIntegrate', 'g', 0, 2]).evaluate().re).toBeCloseTo(
      8 / 3,
      10
    );
    expect(ce.box(['NIntegrate', 'Sin', 0, 1]).evaluate().re).toBeCloseTo(
      1 - Math.cos(1),
      10
    );
  });
});

describe('NIntegrate BOUNDS', () => {
  const ce = new ComputeEngine();
  const square = ce.box(['Function', ['Power', 'x', 2], 'x']);

  test('two number bounds', () => {
    expect(
      ce.box(['NIntegrate', square, 0, 2]).evaluate().re
    ).toBeCloseTo(8 / 3, 12);
  });

  test('a Tuple of bounds is a type error', () => {
    const e = ce.box(['NIntegrate', square, ['Tuple', 0, 2]]);
    expect(e.isValid).toBe(false);
    const double = ce.box([
      'NIntegrate',
      ['Function', ['Add', ['Power', 'x', 2], ['Power', 'y', 2]], 'x', 'y'],
      ['Tuple', 0, 2],
      ['Tuple', 1, 3],
    ]);
    expect(double.isValid).toBe(false);
  });

  test('a missing bound is an error', () => {
    expect(ce.box(['NIntegrate', square, 0]).isValid).toBe(false);
  });
});
