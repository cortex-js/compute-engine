import { ComputeEngine } from '../../../src/compute-engine';

describe('Zeta evaluation and result boxing', () => {
  test.each([15, 21, 30])(
    'boxes both components of a numeric result at precision %d',
    (precision) => {
      const ce = new ComputeEngine({ precision });
      const result = ce.expr(['Zeta', ['Complex', 0.5, 1]]).N();
      expect(result.re).toBeCloseTo(0.14393642707718906, 13);
      expect(result.im).toBeCloseTo(-0.7220997435316731, 13);
    }
  );

  test('Zeta(s) and HurwitzZeta(s, 1) box the same complex value', () => {
    const ce = new ComputeEngine();
    const s = ['Complex', 0.5, 1];
    expect(ce.expr(['Zeta', s]).N().json).toEqual(
      ce.expr(['HurwitzZeta', s, 1]).N().json
    );
  });

  test.each([
    [0.5, 1e6],
    [20, 15000],
  ])('a declined kernel result leaves ζ(%d + %di) symbolic', (re, im) => {
    const ce = new ComputeEngine();
    expect(ce.expr(['Zeta', ['Complex', re, im]]).N().operator).toBe('Zeta');
  });

  test('exact operands stay symbolic under evaluate()', () => {
    const ce = new ComputeEngine();
    expect(ce.expr(['Zeta', ['Complex', 1, 2]]).evaluate().operator).toBe(
      'Zeta'
    );
  });

  test('an inexact operand gives an inexact result under evaluate()', () => {
    const ce = new ComputeEngine({ precision: 21 });
    const call = ce.expr(['Zeta', ['Complex', 0.5, 100.25]]);
    const result = call.evaluate();
    expect(result.operator).not.toBe('Zeta');
    expect(result.isExact).toBe(false);
    expect(result.re).toBe(call.N().re);
  });

  test('the real route boxes the pole and finite real values', () => {
    const ce = new ComputeEngine({ precision: 21 });
    expect(ce.expr(['Zeta', 1]).N().toString()).toBe('~oo');
    expect(ce.expr(['Zeta', 2]).N().re).toBeCloseTo(Math.PI ** 2 / 6, 15);
    expect(ce.expr(['Zeta', -1]).N().re).toBeCloseTo(-1 / 12, 15);
  });
});
