import { ComputeEngine } from '../../../src/compute-engine';
import { expectApprox } from '../fixtures/special-functions';

const ce = new ComputeEngine();

describe('JACOBI THETA FUNCTIONS (Fungrim convention, q = e^{iπτ})', () => {
  test('θ₃(0, i) = π^{1/4}/Γ(3/4) ≈ 1.0864348112133080', () => {
    expectApprox(
      ce.expr(['JacobiTheta', 3, 0, 'ImaginaryUnit']),
      1.086434811213308,
      1e-13
    );
  });

  test('θ₁(0, τ) = 0 (odd function)', () => {
    const r = ce.expr(['JacobiTheta', 1, 0, 'ImaginaryUnit']).N();
    expect(Math.abs(r.re)).toBeLessThan(1e-15);
  });

  test('θ₁(0.2, 0.3+0.5i) ≈ 0.80085043984 + 0.13798118531i', () => {
    const r = ce
      .expr(['JacobiTheta', 1, 0.2, ['Complex', 0.3, 0.5]])
      .N();
    expect(Math.abs(r.re - 0.8008504398413848)).toBeLessThan(1e-12);
    expect(Math.abs(r.im - 0.13798118530588993)).toBeLessThan(1e-12);
  });

  test('Jacobi identity: θ₂⁴(0,τ) + θ₄⁴(0,τ) = θ₃⁴(0,τ)', () => {
    const th = (j: number) =>
      ce.expr(['JacobiTheta', j, 0, ['Complex', 0.1, 1.2]]).N();
    const p4 = (c: any) => {
      // (re+im·i)⁴ via complex arithmetic on the boxed result
      const re = c.re;
      const im = c.im;
      const r2 = re * re - im * im;
      const i2 = 2 * re * im;
      return [r2 * r2 - i2 * i2, 2 * r2 * i2];
    };
    const [t2r, t2i] = p4(th(2));
    const [t3r, t3i] = p4(th(3));
    const [t4r, t4i] = p4(th(4));
    expect(Math.abs(t2r + t4r - t3r)).toBeLessThan(1e-12);
    expect(Math.abs(t2i + t4i - t3i)).toBeLessThan(1e-12);
  });

  test('derivative order r > 0 stays symbolic', () => {
    const r = ce.expr(['JacobiTheta', 3, 0, 'ImaginaryUnit', 1]).N();
    expect(r.operator).toBe('JacobiTheta');
  });

  test('Im(τ) ≤ 0 stays symbolic', () => {
    const r = ce.expr(['JacobiTheta', 3, 0, 0.5]).N();
    expect(r.operator).toBe('JacobiTheta');
  });
});

describe('DEDEKIND ETA FUNCTION', () => {
  test('η(i) = Γ(1/4)/(2π^{3/4}) ≈ 0.7682254223260566', () => {
    expectApprox(
      ce.expr(['DedekindEta', 'ImaginaryUnit']),
      0.7682254223260566,
      1e-13
    );
  });

  test('η(0.25+0.75i) ≈ 0.82051454510 + 0.04638173129i', () => {
    const r = ce.expr(['DedekindEta', ['Complex', 0.25, 0.75]]).N();
    expect(Math.abs(r.re - 0.8205145451012408)).toBeLessThan(1e-12);
    expect(Math.abs(r.im - 0.04638173128620445)).toBeLessThan(1e-12);
  });

  test('η(τ+1) = e^{iπ/12}·η(τ) (modular transformation)', () => {
    const a = ce.expr(['DedekindEta', ['Complex', 1.3, 0.8]]).N();
    const b = ce.expr(['DedekindEta', ['Complex', 0.3, 0.8]]).N();
    const phase = Math.PI / 12;
    const expectedRe = b.re * Math.cos(phase) - b.im * Math.sin(phase);
    const expectedIm = b.re * Math.sin(phase) + b.im * Math.cos(phase);
    expect(Math.abs(a.re - expectedRe)).toBeLessThan(1e-13);
    expect(Math.abs(a.im - expectedIm)).toBeLessThan(1e-13);
  });

  test('real τ stays symbolic (needs Im(τ) > 0)', () => {
    const r = ce.expr(['DedekindEta', 0.5]).N();
    expect(r.operator).toBe('DedekindEta');
  });
});

describe('EISENSTEIN SERIES', () => {
  test('E₂(i) = 3/π ≈ 0.954929658551372', () => {
    expectApprox(
      ce.expr(['EisensteinE', 2, 'ImaginaryUnit']),
      3 / Math.PI,
      1e-12
    );
  });

  test('E₄(i) ≈ 1.4557628922687093', () => {
    expectApprox(
      ce.expr(['EisensteinE', 4, 'ImaginaryUnit']),
      1.4557628922687093,
      1e-12
    );
  });

  test('E₆(i) = 0 (i is an elliptic fixed point)', () => {
    const r = ce.expr(['EisensteinE', 6, 'ImaginaryUnit']).N();
    expect(Math.hypot(r.re, r.im ?? 0)).toBeLessThan(1e-12);
  });

  test('E₄(e^{2πi/3}) = 0 (the other elliptic fixed point)', () => {
    const r = ce
      .expr(['EisensteinE', 4, ['Complex', -0.5, Math.sqrt(3) / 2]])
      .N();
    expect(Math.hypot(r.re, r.im ?? 0)).toBeLessThan(1e-11);
  });

  test('Eisenstein relation E₈ = E₄²: E₈(i) = E₄(i)²', () => {
    const e4 = ce.expr(['EisensteinE', 4, 'ImaginaryUnit']).N().re;
    expectApprox(ce.expr(['EisensteinE', 8, 'ImaginaryUnit']), e4 * e4, 1e-11);
  });

  // A high weight at a small Im(τ) (CE-1338). Reference values: mpmath at
  // 120 digits, by the q-series summed to its tail.
  test.each([
    [50, 0.4, 0.87, 8.8805290714079037, -3.8151192202071446],
    [100, 0.4, 0.87, 49.328125681986543, -59.350788486044932],
    [400, 0.4, 0.87, -31507089.946111971, 13619148.946208531],
    [24, -0.3, 0.2, 1078185760.1809248, 42908345672.083844],
    [30, 0.01, 0.05, -5.5771430751424036e38, 2.107652100613507e38],
    [22, 0.3, 0.4, 83339.221402008891, -4193589.2945230135],
    [20, 0.3, 1.0, 1.3970588771991511, -0.1789098579943892],
    [18, 0.3, 1.0, 0.76588207047006724, 0.36883087421092693],
    [12, 0.1, 0.3, -752192.46448556698, -658944.40690405878],
    [1000, 0.25, 1.2, 1, 0],
    [24, 0.5, 0.25, 17080633.363745473, 0],
    [30, 0.5, 0.15, -4.856936207943711e15, 0],
  ])('E_%s(%s + %si)', (k, a, b, re, im) => {
    const r = ce.expr(['EisensteinE', k, ['Complex', a, b]]).N();
    const err = Math.hypot(r.re - re, (r.im ?? 0) - im);
    expect(err).toBeLessThan(1e-11 * Math.hypot(re, im));
  });

  test('a high weight at a huge Im(τ) is 1', () => {
    for (const b of [1e300, 1e308, Infinity]) {
      const r = ce.expr(['EisensteinE', 20, ['Complex', 0.3, b]]).N();
      expect(r.re).toBe(1);
    }
  });

  test('a value near the largest double is a number', () => {
    // E₂₀(4·10⁻¹⁶ i) = (4·10⁻¹⁶)⁻²⁰ E₂₀(2.5·10¹⁵ i) ≈ 9.094947·10³⁰⁷
    const r = ce.expr(['EisensteinE', 20, ['Complex', 0, 4e-16]]).N();
    expect(r.re / 9.094947017729282e307).toBeCloseTo(1, 12);
    expect(r.im).toBe(0);
  });

  // Near the cusp the imaginary part keeps its relative accuracy. Reference
  // values: mpmath at 400 digits, by the q-series.
  test.each([
    [20, 0.25, 10, 3.8991976923312674e-29],
    [400, 0.4, 1.5, -2.1261931528586308e-77],
    [400, 0.3, 1.99, -5.1359105067347372e-123],
    [400, 0.3, 2.01, 2.6565703317157368e-124],
  ])('Im E_%s(%s + %si)', (k, a, b, im) => {
    const r = ce.expr(['EisensteinE', k, ['Complex', a, b]]).N();
    expect(r.re).toBe(1);
    expect(Math.abs((r.im ?? 0) - im)).toBeLessThan(1e-11 * Math.abs(im));
  });

  // Each τ below is moved to a zero of Eₛ (or near one) by the reduction, and
  // (cτ + d)^{−s} would make the rounding residue there a large wrong value:
  // the result is a value within its error bound, or none.
  test.each([
    // 0.5 + 0.5i reduces to i, and Eₛ(i) = 0 for s ≡ 2 (mod 4)
    [398, 0.5, 0.5, 0, 0],
    [102, 0.5, 0.5, 0, 0],
    // −1/(z + 3) for z the double nearest a zero of E₁₂ (0.2513… + 0.9679…i)
    // or of E₂₄ (0.1305… + 0.9914…i) on |z| = 1; mpmath values at 60 digits
    [
      12, -0.28252799632608633, 0.08410664977593446, -9.4385516423939444e-10,
      3.3394837308496252e-9,
    ],
    [
      24, -0.29031241219423815, 0.0919402657796973, 0.0041603091517840033,
      0.0046281734173040516,
    ],
  ])('E_%s(%s + %si) near a zero is not a wrong value', (k, a, b, re, im) => {
    const r = ce.expr(['EisensteinE', k, ['Complex', a, b]]).N();
    if (r.operator === 'EisensteinE') return;
    const err = Math.hypot(r.re - re, (r.im ?? 0) - im);
    expect(err).toBeLessThanOrEqual(Math.max(1e-8 * Math.hypot(re, im), 1e-12));
  });

  test('a value at a real q is real', () => {
    for (const [k, a] of [
      [20, 0],
      [100, 0.5],
      [6, 0],
      [400, -1.5],
    ]) {
      const r = ce.expr(['EisensteinE', k, ['Complex', a, 0.3]]).N();
      expect(r.im).toBe(0);
      expect(Number.isFinite(r.re)).toBe(true);
    }
  });

  test('a value too large for a double stays symbolic', () => {
    // |E₄₀₀(0.01i)| ≈ 100⁴⁰⁰
    const r = ce.expr(['EisensteinE', 400, ['Complex', 0, 0.01]]).N();
    expect(r.operator).toBe('EisensteinE');
  });

  test('real τ stays symbolic (needs Im(τ) > 0)', () => {
    const r = ce.expr(['EisensteinE', 4, 0.5]).N();
    expect(r.operator).toBe('EisensteinE');
  });

  test('odd weight stays symbolic', () => {
    const r = ce.expr(['EisensteinE', 3, 'ImaginaryUnit']).N();
    expect(r.operator).toBe('EisensteinE');
  });

  test('exact argument stays symbolic under evaluate()', () => {
    expect(
      ce.expr(['EisensteinE', 4, 'ImaginaryUnit']).evaluate().operator
    ).toBe('EisensteinE');
  });
});
