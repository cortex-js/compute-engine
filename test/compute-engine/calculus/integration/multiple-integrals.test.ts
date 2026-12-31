import { engine } from '../../../utils.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';

// Regression: the numeric branch of `Integrate.evaluate` used to read only the
// FIRST limit, so `.N()` on a multi-limit integral silently integrated one
// dimension and dropped the rest (∫∫ 1 dx dy over [0,3]×[0,2] gave 3, and a
// multivariate integrand gave NaN). Multiple limits now do iterated quadrature.
describe('MULTIPLE INTEGRALS: .N() uses every limit', () => {
  // A quadrature result is `Measurement(value, error)`, but a zero error
  // (exact GK on a polynomial) simplifies to the bare value.
  const nValue = (F: ReturnType<typeof engine.expr>): number => {
    const r = F.N();
    return r.operator === 'Measurement' ? r.op1.re : r.re;
  };

  test('∫∫ 1 over [0,3]×[0,2] (was 3)', () => {
    const F = engine.expr([
      'Integrate',
      1,
      ['Limits', 'x', 0, 3],
      ['Limits', 'y', 0, 2],
    ]);
    expect(F.evaluate().re).toBe(6);
    expect(nValue(F)).toBeCloseTo(6, 10);
  });

  test('∫∫ x·y over [0,3]×[0,2] (was NaN)', () => {
    const F = engine.expr([
      'Integrate',
      ['Multiply', 'x', 'y'],
      ['Limits', 'x', 0, 3],
      ['Limits', 'y', 0, 2],
    ]);
    expect(F.evaluate().re).toBe(9);
    expect(nValue(F)).toBeCloseTo(9, 10);
  });

  test('∫∫∫ x·y·z over [0,1]³', () => {
    const F = engine.expr([
      'Integrate',
      ['Multiply', 'x', 'y', 'z'],
      ['Limits', 'x', 0, 1],
      ['Limits', 'y', 0, 1],
      ['Limits', 'z', 0, 1],
    ]);
    expect(nValue(F)).toBeCloseTo(0.125, 10);
  });

  // Limits follow the Mathematica iterator convention: the FIRST limit is the
  // OUTERMOST integral, so an inner bound may reference the outer variables.
  test('dependent inner bound: triangle ∫₀¹dx ∫₀ˣdy 1 = 1/2', () => {
    const F = engine.expr([
      'Integrate',
      1,
      ['Limits', 'x', 0, 1],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(F.evaluate().toString()).toBe('1/2');
    expect(nValue(F)).toBeCloseTo(0.5, 10);
  });

  test('dependent bound with non-elementary integrand: ∫₀¹dx ∫₀ˣ e^(y²) dy', () => {
    const F = engine.expr([
      'Integrate',
      ['Exp', ['Square', 'y']],
      ['Limits', 'x', 0, 1],
      ['Limits', 'y', 0, 'x'],
    ]);
    // Reference value from an independent mpmath computation.
    expect(nValue(F)).toBeCloseTo(0.60351083167765899, 10);
  });

  test('a bound referencing an INNER integration variable declines', () => {
    // `Limits(x, 0, y)` with `y` bound by a LATER (inner) limit: under the
    // first-limit-outermost convention that `y` is out of scope, so `.N()`
    // keeps the integral inert rather than integrate wrongly.
    const F = engine.expr([
      'Integrate',
      1,
      ['Limits', 'x', 0, 'y'],
      ['Limits', 'y', 0, 2],
    ]);
    expect(F.N().has('Integrate')).toBe(true);
  });

  test('a bound with a foreign free symbol declines', () => {
    const F = engine.expr([
      'Integrate',
      1,
      ['Limits', 'x', 0, 'q_unbound'],
      ['Limits', 'y', 0, 2],
    ]);
    expect(F.N().has('Integrate')).toBe(true);
  });
});

describe('INTEGRATE: a nested integral agrees with the multi-limit form', () => {
  const ce = new ComputeEngine();

  test('a divergent inner integral gives an infinite outer integral', () => {
    const nested = ce.parse('\\int_0^2\\int_0^2 (y-1)^{-2}\\,dy\\,dx');
    expect(nested.evaluate().toString()).toBe('+oo');
    expect(nested.N().toString()).toBe('+oo');
    const reversed = ce.parse('\\int_2^0\\int_0^2 (y-1)^{-2}\\,dy\\,dx');
    expect(reversed.evaluate().toString()).toBe('-oo');
    expect(reversed.N().toString()).toBe('-oo');
  });

  test('numerical integration keeps the sign of a divergent inner integral (CE-5411)', () => {
    const inner = ce.expr(['Integrate', ['Divide', 'y', 'x'], ['Limits', 'x', 0, 1]]);
    for (const [lo, hi, answer] of [[0, 1, '+oo'], [1, 0, '-oo'], [1, 1, '0'], [-1, 2, 'NaN']] as const) {
      const e = ce.expr(['Integrate', inner, ['Limits', 'y', lo, hi]]);
      expect(e.N().toString()).toBe(answer);
      expect(e.evaluate().toString()).toBe(answer);
    }
  });

  test('one-sided divergences on bounded and unbounded outer intervals', () => {
    const bounds = (name: string, hi: number | string) => ['Limits', name, 0, hi];
    const unbounded = 'PositiveInfinity';
    const cases = [
      [['Multiply', 'x', 'y'], unbounded, unbounded],
      [['Divide', 1, ['Multiply', 'x', 'y']], 1, 1],
      [['Divide', ['Add', 'y', 1], 'x'], 1, 1],
    ] as const;
    for (const [body, x, y] of cases) {
      const inner = ce.expr(['Integrate', body, bounds('x', x)] as any);
      const nested = ce.expr(['Integrate', inner, bounds('y', y)] as any);
      const several = ce.expr(['Integrate', body, bounds('y', y), bounds('x', x)] as any);
      for (const e of [nested, several]) {
        expect(e.evaluate().toString()).toBe('+oo');
        expect(e.N().toString()).toBe('+oo');
      }
    }
  });

  test('an inconclusive sign check stays symbolic on the numeric route', () => {
    // sin(0.3y) is positive throughout this interval. Samples from the inner
    // integral are infinite, so they cannot resolve its outer integral.
    const inner = ['Integrate', ['Divide', ['Sin', ['Multiply', 0.3, 'y']], 'x'],
      ['Limits', 'x', 0, 1]];
    const e = ce.expr(['Integrate', inner, ['Limits', 'y', 0.1, 0.7]] as any);
    const n = e.N();
    expect(n.has('Integrate') || n.isSame(ce.PositiveInfinity)).toBe(true);
  });

  test('a numeric limit that does not exist stays NaN after the retries from closer starts', () => {
    // `limit()` retries from a start 8 and 64 times closer to the target
    // when the first ladder is rejected. An oscillation has no limit at any
    // start.
    const nlimit = (body: unknown, at: unknown) =>
      ce
        .box(['NLimit', ['Function', body, 'x'], at] as any)
        .evaluate()
        .toString();
    expect(nlimit(['Sin', 'x'], 'PositiveInfinity')).toBe('NaN');
    expect(nlimit(['Multiply', 'x', ['Sin', 'x']], 'PositiveInfinity')).toBe(
      'NaN'
    );
    expect(nlimit(['Sin', ['Divide', 1, 'x']], 0)).toBe('NaN');
  });

  test('the multi-limit form negates for reversed outer bounds on both routes', () => {
    // Before: `.N()` gave `+oo` here, while `.evaluate()` gave `-oo`.
    const e = ce.box([
      'Integrate',
      ['Power', ['Subtract', 'y', 1], -2],
      ['Limits', 'y', 0, 2],
      ['Limits', 'x', 2, 0],
    ] as any);
    expect(e.evaluate().toString()).toBe('-oo');
    expect(e.N().toString()).toBe('-oo');
  });

  test('the integral of an infinite constant', () => {
    const integral = (c: string, lo: unknown, hi: unknown) =>
      ce.box(['Integrate', c, ['Limits', 'x', lo, hi]] as any);
    for (const route of ['evaluate', 'N'] as const) {
      expect(integral('PositiveInfinity', 0, 2)[route]().toString()).toBe(
        '+oo'
      );
      expect(integral('PositiveInfinity', 2, 0)[route]().toString()).toBe(
        '-oo'
      );
      expect(integral('NegativeInfinity', 0, 2)[route]().toString()).toBe(
        '-oo'
      );
      expect(
        integral('PositiveInfinity', 0, 'PositiveInfinity')[route]().toString()
      ).toBe('+oo');
    }
    // An interval of unknown length: no value can be given.
    expect(integral('PositiveInfinity', 0, 'a').evaluate().operator).toBe(
      'Integrate'
    );
  });
});

describe('INTEGRATE: N() of a divergent integral over several limits', () => {
  const infinite = (variable: string, from: number): unknown[] => [
    'Limits',
    variable,
    from,
    'PositiveInfinity',
  ];
  const y02 = ['Limits', 'y', 0, 2];
  const unit = (variable: string) => ['Limits', variable, 0, 1];
  // Vary the order of integration while keeping the same formula.
  const integral = (ce: ComputeEngine, body: unknown, ...limits: unknown[]) =>
    ce.expr(['Integrate', body, ...limits] as any);

  // The witness of CE-5308, as written there.
  test('CE-5308: the integral of y over an unbounded strip', () => {
    const ce = new ComputeEngine();
    const e = ce.expr([
      'Integrate',
      ['Function', 'y', 'x', 'y'],
      ['Limits', 'x', 0, 'PositiveInfinity'],
      ['Limits', 'y', 0, 2],
    ]);
    expect(e.N().toString()).toBe('+oo');
    expect(e.evaluate().toString()).toBe('+oo');
  });

  test.each<[string, unknown, unknown[][], string]>([
    ['1', 1, [infinite('x', 0), y02], '+oo'],
    ['x', 'x', [infinite('x', 0), y02], '+oo'],
    ['y/x', ['Divide', 'y', 'x'], [infinite('x', 1), y02], '+oo'],
    ['-y', ['Negate', 'y'], [infinite('x', 0), y02], '-oo'],
    ['y, infinite range inside', 'y', [y02, infinite('x', 0)], '+oo'],
    [
      'y, reversed infinite range',
      'y',
      [['Limits', 'x', 'PositiveInfinity', 0], y02],
      '-oo',
    ],
    [
      'y, reversed finite range',
      'y',
      [infinite('x', 0), ['Limits', 'y', 2, 0]],
      '-oo',
    ],
    ['x - 1', ['Subtract', 'x', 1], [infinite('x', 0), y02], '+oo'],
    [
      '1, dependent bound',
      1,
      [infinite('x', 0), ['Limits', 'y', 0, 'x']],
      '+oo',
    ],
    // The samples of the integrand overflow on the tail.
    ['y e^x', ['Multiply', 'y', ['Exp', 'x']], [infinite('x', 0), y02], '+oo'],
    // CE-5411: the sign of the pole at 0 depends on the other variable.
    ['y/x at a pole', ['Divide', 'y', 'x'], [unit('x'), unit('y')], '+oo'],
    ['1/x at a pole', ['Divide', 1, 'x'], [unit('x'), unit('y')], '+oo'],
  ])('CE-5308: %s', (_name, body, limits, expected) => {
    const e = integral(new ComputeEngine(), body, ...limits);
    expect(e.N().toString()).toBe(expected);
  });

  test('CE-5308: an infinite inner range with an overflow', () => {
    // Each inner integral overflows. A Monte-Carlo estimate at each outer node
    // took minutes.
    const e = integral(
      new ComputeEngine(),
      ['Multiply', 'y', ['Exp', 'x']],
      y02,
      infinite('x', 0)
    );
    expect(e.N().toString()).toBe('+oo');
  });

  test('CE-5308: the integrand reads an assigned coefficient', () => {
    const ce = new ComputeEngine();
    ce.assign('b', 3);
    const e = integral(ce, ['Multiply', 'b', 'y'], infinite('x', 0), y02);
    expect(e.N().toString()).toBe('+oo');
    ce.assign('b', -3);
    expect(e.N().toString()).toBe('-oo');
  });

  test('CE-5308: an inner integral that is −∞ and +∞ gives no value', () => {
    const ce = new ComputeEngine();
    const half = ['Subtract', 'y', ['Rational', 1, 2]];
    const third = ['Subtract', 'y', ['Rational', 1, 3]];
    const n = (body: unknown, ...limits: unknown[]) =>
      integral(ce, body, ...limits)
        .N()
        .toString();
    expect(n(half, y02, infinite('x', 0))).toBe('NaN');
    // The same sign change rules out an exact infinite answer (CE-5453).
    for (const g of [half, ['Subtract', ['Power', 'y', 2], 1]]) {
      expect(integral(ce, g, y02, infinite('x', 0)).evaluate().isNaN).toBe(true);
      // The formal parameters of an explicit function follow the order of its limits.
      expect(integral(ce, ['Function', g, 'y', 'x'], y02, infinite('x', 0))
        .evaluate().isNaN).toBe(true);
    }
    expect(integral(ce, half, infinite('x', 0), y02).evaluate().toString()).toBe('+oo');
    expect(n(['Sin', 'y'], ['Limits', 'y', 0, 4], infinite('x', 0))).toBe(
      'NaN'
    );
    expect(n(['Divide', third, 'x'], unit('y'), unit('x'))).toBe('NaN');
    // In the other order, each inner integral is finite and positive.
    expect(n(half, infinite('x', 0), y02)).toBe('+oo');
  });

  test('CE-5308: a rounded bound does not give a sign to an inner 0', () => {
    // ∫₀^√2 (3y² − 2) dy = 0
    const body = [
      'Multiply',
      ['Exp', 'x'],
      ['Subtract', ['Multiply', 3, ['Square', 'y']], 2],
    ];
    const e = integral(new ComputeEngine(), body, infinite('x', 0), [
      'Limits',
      'y',
      0,
      ['Sqrt', 2],
    ]);
    expect(e.evaluate().toString()).toBe('0');
    expect(e.N().toString()).toBe('NaN');
  });

  test('an integral with no infinite value is not given one', () => {
    const ce = new ComputeEngine();
    const n = (body: unknown) => {
      const r = integral(ce, body, infinite('x', 0), y02).N();
      return r.operator === 'Measurement' ? (r as any).op1.re : r.re;
    };
    expect(n(['Multiply', 'y', ['Exp', ['Negate', 'x']]])).toBeCloseTo(2, 8);
    expect(n(['Subtract', 'y', 1])).toBeCloseTo(0, 8);
    expect(n(['Multiply', 'x', ['Subtract', 'y', 1]])).toBeNaN();
    expect(n(['Sin', 'x'])).toBeNaN();
  });
});
