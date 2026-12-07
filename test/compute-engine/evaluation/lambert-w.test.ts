import { ComputeEngine } from '../../../src/compute-engine';
import { expectApprox } from '../fixtures/special-functions';

const ce = new ComputeEngine();

describe('LAMBERT W FUNCTION', () => {
  test('W(0) = 0', () => {
    expectApprox(ce.expr(['LambertW', 0]), 0);
  });

  test('W(1) ≈ 0.5671432904097838 (Omega constant)', () => {
    expectApprox(ce.expr(['LambertW', 1]), 0.5671432904097838);
  });

  test('W(e) = 1', () => {
    // Use numeric value of e
    expectApprox(
      ce.expr(['LambertW', { num: '2.718281828459045' }]),
      1,
      1e-10
    );
  });

  test('W(-1/e) = -1 (branch point)', () => {
    // Use numeric value of -1/e
    expectApprox(
      ce.expr(['LambertW', { num: '-0.36787944117144233' }]),
      -1,
      1e-10
    );
  });

  test('W(x)·e^W(x) = x verification for x=2', () => {
    const w = ce.expr(['LambertW', 2]).N();
    const wVal = w.re;
    expect(Math.abs(wVal * Math.exp(wVal) - 2)).toBeLessThan(1e-12);
  });

  test('W(100) verification', () => {
    const w = ce.expr(['LambertW', 100]).N();
    const wVal = w.re;
    expect(Math.abs(wVal * Math.exp(wVal) - 100)).toBeLessThan(1e-10);
  });

  test('W(x, 0) agrees with the 1-argument principal form', () => {
    expectApprox(ce.expr(['LambertW', 1, 0]), 0.5671432904097838);
    expectApprox(
      ce.expr(['LambertW', { num: '-0.13533528323661270' }, 0]),
      -0.15859433956303937,
      1e-10
    );
  });

  test('W₋₁(-1/e) = -1 (branch point of the second real branch)', () => {
    expectApprox(
      ce.expr(['LambertW', { num: '-0.36787944117144233' }, -1]),
      -1,
      1e-9
    );
  });

  test('W₋₁(-0.1) ≈ -3.577152063957297', () => {
    expectApprox(
      ce.expr(['LambertW', { num: '-0.1' }, -1]),
      -3.577152063957297,
      1e-10
    );
  });

  test('W₋₁(-e⁻²) ≈ -3.1461932206205825 and satisfies w·eʷ = -e⁻²', () => {
    const x = -Math.exp(-2);
    const w = ce.expr(['LambertW', { num: x.toString() }, -1]).N();
    const wVal = w.re;
    expect(Math.abs(wVal - -3.1461932206205825)).toBeLessThan(1e-12);
    expect(Math.abs(wVal * Math.exp(wVal) - x)).toBeLessThan(1e-14);
  });

  test('W is complex outside a branch\'s real domain (both real branches)', () => {
    // x >= 0 is outside W₋₁'s real domain, and −1 < −1/e is outside W₀'s.
    // The value there is a finite COMPLEX number, which the complex kernel
    // computes (mpmath: lambertw(0.5, -1) = −2.2592 − 4.2210i,
    // lambertw(-1) = −0.3181 + 1.3372i). The exact argument −1 stays
    // symbolic under evaluate().
    const a = ce.expr(['LambertW', { num: '0.5' }, -1]).N();
    expect(a.re).toBeCloseTo(-2.2591588985336064, 14);
    expect(a.im).toBeCloseTo(-4.220960969266197, 14);
    const b = ce.expr(['LambertW', -1]).N();
    expect(b.re).toBeCloseTo(-0.31813150520476413, 14);
    expect(b.im).toBeCloseTo(1.3372357014306895, 14);
    expect(ce.expr(['LambertW', -1]).evaluate().operator).toBe('LambertW');
  });

  test('LambertW on every integer branch; inert for a symbolic branch index', () => {
    // mpmath: lambertw(-0.1, 2) = −4.9880 + 13.7901i.
    const w = ce.expr(['LambertW', { num: '-0.1' }, 2]).N();
    expect(w.re).toBeCloseTo(-4.9880136260605825, 13);
    expect(w.im).toBeCloseTo(13.790098563656866, 13);
    // A symbolic branch index keeps the expression inert.
    expect(ce.expr(['LambertW', { num: '-0.1' }, 'k']).N().operator).toBe(
      'LambertW'
    );
  });

  test('serialization: 2-argument W(x, k) prints the branch as a subscript', () => {
    expect(ce.box(['LambertW', 'x']).latex).toBe('\\operatorname{W}(x)');
    expect(ce.box(['LambertW', 'x', -1]).latex).toBe(
      '\\operatorname{W}_{-1}(x)'
    );
    expect(ce.box(['LambertW', 'x', 0]).latex).toBe('\\operatorname{W}_{0}(x)');
  });

  test('parsing: subscripted W_{k}(x) parses to the 2-argument form (branch last)', () => {
    expect(ce.parse('\\operatorname{W}(x)').json).toEqual(['LambertW', 'x']);
    expect(ce.parse('\\operatorname{W}_{-1}(x)').json).toEqual([
      'LambertW',
      'x',
      -1,
    ]);
    expect(ce.parse('\\operatorname{W}_0(x)').json).toEqual([
      'LambertW',
      'x',
      0,
    ]);
    // Full round-trip through the serializer
    expect(ce.parse(ce.box(['LambertW', 'x', -1]).latex).json).toEqual([
      'LambertW',
      'x',
      -1,
    ]);
    // The parsed form reaches the W₋₁ numeric kernel
    const w = ce.parse('\\operatorname{W}_{-1}(-0.1)').N().re;
    expect(Math.abs(w - -3.577152063957297)).toBeLessThan(1e-10);
  });
});

describe('Lambert W precision', () => {
  test('NU-P1-10: high-precision LambertW is rounded to working precision', () => {
    // Was printing 2× precision with a ~100-digit garbage tail.
    const bigCe = new ComputeEngine({ precision: 50 });
    const s = bigCe.expr(['LambertW', 3]).N().toString();
    expect(s).toMatch(/^1\.0499088949640399599886970705528979045894669437063/);
    // No garbage tail: at precision 50 the mantissa is ≤ ~51 digits.
    expect(s.replace('.', '').length).toBeLessThanOrEqual(52);
  });
});
