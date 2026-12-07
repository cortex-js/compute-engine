import { engine } from '../../../utils';
import { ComputeEngine } from '../../../../src/compute-engine';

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
    expect(
      integral('PositiveInfinity', 0, 'a').evaluate().operator
    ).toBe('Integrate');
  });
});
