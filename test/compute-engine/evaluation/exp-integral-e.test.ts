import { ComputeEngine } from '../../../src/compute-engine.js';

const ce = new ComputeEngine({ precision: 40 });

describe('generalized exponential integral', () => {
  test('exact inputs and LaTeX round trip', () => {
    const e = ce.expr(['ExpIntegralE', 2, 1]);
    expect(e.evaluate().isSame(e)).toBe(true);
    expect(e.type.toString()).toBe('real');
    expect(ce.parse(e.latex).isSame(e)).toBe(true);
    expect(e.N().bignumRe?.toString()).toMatch(
      /^0\.1484955067759220479183599947013392184/
    );
  });

  test('at zero and positive infinity', () => {
    expect(ce.expr(['ExpIntegralE', 3, 0]).evaluate().json).toEqual([
      'Rational', 1, 2,
    ]);
    expect(ce.expr(['ExpIntegralE', 1, 0]).evaluate().re).toBe(Infinity);
    expect(ce.expr(['ExpIntegralE', 0, 0]).evaluate().isSame(ce.ComplexInfinity)).toBe(true);
    expect(ce.expr(['ExpIntegralE', 3, 'PositiveInfinity']).evaluate().isSame(0)).toBe(true);
    expect(ce.expr(['ExpIntegralE', 3, 'NaN']).evaluate().isNaN).toBe(true);
  });

  test('negative and fractional orders', () => {
    // E₋₂(z) = e^(−z) (z² + 2z + 2)/z³.
    expect(ce.expr(['ExpIntegralE', -2, 2]).N().re).toBeCloseTo(
      (10 / 8) * Math.exp(-2), 14
    );
    // E₁/₂(1) = √π erfc(1).
    expect(ce.expr(['ExpIntegralE', 0.5, 1]).evaluate().re).toBeCloseTo(
      0.278805585280662, 14
    );
  });

  test('integer order on the upper edge of the negative real cut', () => {
    const value = ce.expr(['ExpIntegralE', 2, -2]).N();
    expect(value.re).toBeCloseTo(-2.51941261307313, 13);
    expect(value.im).toBeCloseTo(-2 * Math.PI, 13);
    expect(ce.expr(['ExpIntegralE', 0.5, -1]).N().operator).toBe('ExpIntegralE');
    expect(ce.expr(['ExpIntegralE', 1, 'ImaginaryUnit']).N().operator).toBe('ExpIntegralE');
  });

  test('broadcasting and invalid operands', () => {
    expect(ce.expr(['ExpIntegralE', ['List', 2, 3], 0]).evaluate().json)
      .toEqual(['List', 1, ['Rational', 1, 2]]);
    expect(ce.expr(['ExpIntegralE', 2, "'text'"]).isValid).toBe(false);
  });

  test('chain rule lowers the order and leaves the order partial inert', () => {
    const e = ce.expr(['ExpIntegralE', 3, ['Multiply', 2, 'x']]);
    const expected = ce.expr(['Multiply', -2, ['ExpIntegralE', 2, ['Multiply', 2, 'x']]]);
    expect(ce.expr(['D', e, 'x']).evaluate().isSame(expected)).toBe(true);
    expect(ce.expr(['D', ['ExpIntegralE', 'x', 3], 'x']).evaluate().has('Derivative')).toBe(true);
  });
});
