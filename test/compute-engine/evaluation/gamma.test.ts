import { ComputeEngine } from '../../../src/compute-engine';
import { expectApprox } from '../fixtures/special-functions';

const ce = new ComputeEngine();

function atMachinePrecision<T>(fn: () => T): T {
  const saved = ce.precision;
  ce.precision = 'machine';
  try {
    return fn();
  } finally {
    ce.precision = saved;
  }
}

describe('DIGAMMA FUNCTION', () => {
  test('ψ(1) = -γ (Euler-Mascheroni constant)', () => {
    expectApprox(ce.expr(['Digamma', 1]), -0.5772156649015329);
  });

  test('ψ(2) = 1 - γ', () => {
    expectApprox(ce.expr(['Digamma', 2]), 1 - 0.5772156649015329);
  });

  test('ψ(0.5) = -γ - 2ln(2)', () => {
    expectApprox(
      ce.expr(['Digamma', 0.5]),
      -0.5772156649015329 - 2 * Math.log(2)
    );
  });

  test('ψ(5) = 1 + 1/2 + 1/3 + 1/4 - γ', () => {
    expectApprox(
      ce.expr(['Digamma', 5]),
      1 + 1 / 2 + 1 / 3 + 1 / 4 - 0.5772156649015329
    );
  });

  test('ψ(10) reference value', () => {
    // NIST/Wolfram: ψ(10) ≈ 2.25175258906672
    expectApprox(ce.expr(['Digamma', 10]), 2.25175258906672, 1e-8);
  });

  test('Digamma without numericApproximation returns unevaluated', () => {
    // 1/5 has no closed form; ψ(1) = −γ does (gamma-family-exact-values.test.ts)
    const result = ce.expr(['Digamma', ['Rational', 1, 5]]).evaluate();
    expect(result.operator).toBe('Digamma');
  });
});

describe('TRIGAMMA FUNCTION', () => {
  test('ψ₁(1) = π²/6', () => {
    expectApprox(ce.expr(['Trigamma', 1]), (Math.PI * Math.PI) / 6);
  });

  test('ψ₁(2) = π²/6 - 1', () => {
    expectApprox(ce.expr(['Trigamma', 2]), (Math.PI * Math.PI) / 6 - 1);
  });

  test('ψ₁(0.5) = π²/2', () => {
    expectApprox(ce.expr(['Trigamma', 0.5]), (Math.PI * Math.PI) / 2);
  });
});

describe('POLYGAMMA FUNCTION', () => {
  test('ψ₀(1) = ψ(1) = -γ', () => {
    expectApprox(ce.expr(['PolyGamma', 0, 1]), -0.5772156649015329);
  });

  test('ψ₁(1) = π²/6 (via PolyGamma)', () => {
    expectApprox(ce.expr(['PolyGamma', 1, 1]), (Math.PI * Math.PI) / 6);
  });

  test('ψ₂(1) = -2ζ(3) ≈ -2.404113806', () => {
    // ψ₂(1) = -2 * ζ(3) where ζ(3) ≈ 1.2020569031595942
    // n = 2 is the one order that was unaffected by the missing (n−1)!
    // factor (1! = 1); tightened from 1e-6 along with the n ≥ 3 fixes.
    expectApprox(ce.expr(['PolyGamma', 2, 1]), -2.4041138063191885, 1e-12);
  });

  // Regressions for the Bernoulli-tail coefficient bug (P0-20): the
  // asymptotic term is B₂ₖ·(2k+n−1)!/((2k)!·z^{2k+n}) (DLMF 5.15.9-class);
  // both lanes omitted the (n−1)! factor, wrong from digit ~5–9 for n ≥ 3.
  // References: mpmath @40 digits.
  test('ψ⁽³⁾(2.5) ≈ 0.22390584881725206 (was 3.7 digits)', () => {
    expectApprox(ce.expr(['PolyGamma', 3, 2.5]), 0.22390584881725206, 1e-12);
  });

  test('ψ⁽⁵⁾(10) ≈ 3.059451621172682e-4 (was 1.7 digits)', () => {
    expectApprox(ce.expr(['PolyGamma', 5, 10]), 3.059451621172682e-4, 1e-12);
  });

  test('ψ⁽⁶⁾(0.5) ≈ -92203.45792380303', () => {
    expectApprox(ce.expr(['PolyGamma', 6, 0.5]), -92203.45792380303, 1e-12);
  });

  test('ψ⁽⁴⁾(2.5) ≈ -0.3137559995067314', () => {
    expectApprox(ce.expr(['PolyGamma', 4, 2.5]), -0.3137559995067314, 1e-12);
  });

  // The big-decimal kernel had no limit on the order: ψ⁽¹⁰⁰⁰⁰⁰⁾(2.5) ran for
  // minutes. An order above 10 000 (the limit of the complex kernel) stays
  // symbolic.
  test('an order above the limit stays symbolic, quickly', () => {
    const start = Date.now();
    const result = ce.expr(['PolyGamma', 100000, 2.5]).N();
    // The time depends on the load of the machine, so the limit is asserted
    // only in a `CE_PERF=1` run. The operator check below does not depend on
    // time.
    if (process.env.CE_PERF === '1')
      expect(Date.now() - start).toBeLessThan(2000);
    expect(result.operator).toBe('PolyGamma');
  });

  // References: mpmath @30 digits. A value outside the range of a double is
  // checked on the mantissa of the big-decimal result.
  test('ψ⁽¹⁰⁰⁰⁾(2.5) ≈ -1.84797265872726381747e+2169', () => {
    expect(ce.expr(['PolyGamma', 1000, 2.5]).N().toString()).toMatch(
      /^-1\.847972658727263817\d*e\+2169$/
    );
  });

  // The asymptotic series diverged when the argument was shifted to less
  // than the order: the result was wrong by a factor 10⁶.
  test('ψ⁽¹⁰⁰⁰⁾(150) ≈ -2.17698593381945701014e+389', () => {
    expect(ce.expr(['PolyGamma', 1000, 150]).N().toString()).toMatch(
      /^-2\.176985933819457010\d*e\+389$/
    );
  });

  // The Bernoulli tail stopped on an absolute tolerance, after one term for
  // a small result: only 4 digits were right.
  // (A relative check: `expectApprox` adds its tolerance as an absolute
  // term too, which would accept any value of this size.)
  test('ψ⁽²⁰⁰⁾(300) ≈ -2.0343035127674900862e-123', () => {
    const value = ce.expr(['PolyGamma', 200, 300]).N().re;
    const expected = -2.03430351276749008623934568086e-123;
    expect(Math.abs(value / expected - 1)).toBeLessThan(1e-14);
  });
});

describe('INCOMPLETE GAMMA FUNCTION Γ(s, z)', () => {
  // Reference values from mpmath `mp.gammainc(s, z)` (upper incomplete gamma,
  // Mathematica/Rubi `Gamma[s, z]` convention).
  test('Γ(2, 1) = 2/e', () => {
    expectApprox(ce.expr(['Gamma', 2, 1]), 0.7357588823428847);
  });

  test('Γ(5, 3) (positive integer s)', () => {
    expectApprox(ce.expr(['Gamma', 5, 3]), 19.56631786857053, 1e-9);
  });

  test('Γ(0, 1) = E₁(1)', () => {
    expectApprox(ce.expr(['Gamma', 0, 1]), 0.21938393439552029);
  });

  test('Γ(1/2, 1) = √π·erfc(1)', () => {
    expectApprox(
      ce.expr(['Gamma', ['Rational', 1, 2], 1]),
      0.27880558528066196
    );
  });

  test('Γ(-1, 1) (negative-integer s, recurrence)', () => {
    expectApprox(ce.expr(['Gamma', -1, 1]), 0.14849550677592205);
  });

  test('Γ(-4, 2) (negative-integer s, recurrence)', () => {
    expectApprox(ce.expr(['Gamma', -4, 2]), 0.001332650012645189, 1e-9);
  });

  test('Γ(1/3, 2) (fractional s)', () => {
    expectApprox(ce.expr(['Gamma', ['Rational', 1, 3], 2]), 0.0681364144414591);
  });

  test('Γ(s, 0) = Γ(s) reduction', () => {
    expectApprox(ce.expr(['Gamma', 2.5, 0]), 1.3293403881791370); // Γ(2.5)
  });

  test('Γ(s, +∞) = 0 for finite s (exact)', () => {
    // The e⁻ᵗ tail of ∫_z^∞ tˢ⁻¹e⁻ᵗ dt vanishes for any finite s.
    expect(ce.expr(['Gamma', 2.5, 'PositiveInfinity']).evaluate().isSame(0)).toBe(
      true
    );
    expect(ce.expr(['Gamma', -1, 'PositiveInfinity']).evaluate().isSame(0)).toBe(
      true
    );
    // Symbolic s reduces too (a parameter is implicitly finite).
    expect(ce.parse('\\Gamma(s, \\infty)').evaluate().isSame(0)).toBe(true);
    expect(ce.parse('\\Gamma(\\frac{k}{2}, \\infty)').evaluate().isSame(0)).toBe(
      true
    );
    // Two infinite operands: Γ(∞, ∞) is an indeterminate form, so the
    // answer is NaN (ruled 2026-09-01; it used to stay symbolic, which
    // ERROR-MODEL §1 forbids as the terminal answer to a decided question).
    expect(
      ce
        .expr(['Gamma', 'PositiveInfinity', 'PositiveInfinity'])
        .evaluate()
        .isNaN
    ).toBe(true);
  });

  test('Γ(2, -1) = 0 (real, integer s, negative z)', () => {
    const v = atMachinePrecision(() =>
      ce.expr(['Gamma', 2, -1]).N()
    );
    expect(Math.abs(v.re)).toBeLessThan(1e-12);
  });

  test('Γ(3, 40) large positive z = e⁻⁴⁰(40²+2·40+2)', () => {
    // mpmath: 7.145731857400453e-15 — small but exact via CF
    const v = ce.expr(['Gamma', 3, 40]).N();
    expect(Math.abs(v.re - 7.145731857400453e-15) / 7.146e-15).toBeLessThan(
      1e-9
    );
  });

  test('Γ(2, -26) large negative z (asymptotic; was catastrophic cancellation)', () => {
    // mpmath: -4893240235720.969 = e²⁶·(−25), exact for integer s
    const v = atMachinePrecision(() =>
      ce.expr(['Gamma', 2, -26]).N()
    );
    expect(Math.abs(v.re - -4893240235720.969) / 4.893e12).toBeLessThan(1e-9);
  });

  test('Γ(1/2, -1) complex result', () => {
    // mpmath: 1.77245385090552 - 2.92530349181436j
    const v = atMachinePrecision(() =>
      ce.expr(['Gamma', ['Rational', 1, 2], -1]).N()
    );
    expect(Math.abs(v.re - 1.7724538509055)).toBeLessThan(1e-9);
    expect(Math.abs(v.im - -2.9253034918144)).toBeLessThan(1e-9);
  });

  test('Γ(2, x) is (x + 1) e^-x without numericApproximation', () => {
    expect(ce.expr(['Gamma', 2, 'x']).evaluate().toString()).toBe('(x + 1) * e^(-x)');
  });

  test('1-argument Γ still works (Γ(5) = 24, Γ(0) = ~oo)', () => {
    expectApprox(ce.expr(['Gamma', 5]), 24);
    expect(ce.expr(['Gamma', 0]).N().toString()).toContain('oo');
  });

  test('GammaLn is +oo at the poles of Γ (non-positive integers)', () => {
    // ln|Γ| → +∞ at 0, −1, −2, … (as in Mathematica's LogGamma and SymPy's
    // loggamma). Exact under evaluate, not just N().
    expect(ce.expr(['GammaLn', 0]).evaluate().toString()).toBe('+oo');
    expect(ce.expr(['GammaLn', -3]).evaluate().toString()).toBe('+oo');
    // A positive integer is ln (n − 1)!; another exact argument stays symbolic
    // and numericizes under N().
    expect(ce.expr(['GammaLn', 4]).evaluate().toString()).toBe('ln(6)');
    expect(ce.expr(['GammaLn', ['Rational', 1, 3]]).evaluate().operator).toBe('GammaLn');
    expectApprox(ce.expr(['GammaLn', 4]), Math.log(6));
  });

});

describe('GAMMA FUNCTION', () => {
  // Regression for G11: complex Gamma was an unimplemented stub that returned
  // its argument unchanged (e.g. Gamma(i).N() → i).
  function expectComplex(
    expr: any,
    re: number,
    im: number,
    tolerance = 1e-8
  ) {
    const v = expr.N();
    expect(Math.abs(v.re - re)).toBeLessThan(tolerance);
    expect(Math.abs(v.im - im)).toBeLessThan(tolerance);
  }

  test('Γ(4) = 6 (real)', () => {
    expectApprox(ce.expr(['Gamma', 4]), 6);
  });

  test('Γ(1/2) = √π (real)', () => {
    expectApprox(ce.expr(['Gamma', ['Rational', 1, 2]]), Math.sqrt(Math.PI));
  });

  test('Γ(i) ≈ -0.15495 - 0.49802i (complex)', () => {
    expectComplex(ce.expr(['Gamma', 'ImaginaryUnit']), -0.1549498283, -0.4980156681);
  });

  test('Γ(1+i) ≈ 0.49802 - 0.15495i (complex)', () => {
    expectComplex(ce.expr(['Gamma', ['Complex', 1, 1]]), 0.4980156681, -0.1549498283);
  });

  test('Γ at non-positive integers is ComplexInfinity (poles)', () => {
    expect(ce.expr(['Gamma', 0]).evaluate().json).toBe('ComplexInfinity');
    expect(ce.expr(['Gamma', -1]).evaluate().json).toBe('ComplexInfinity');
    expect(ce.expr(['Gamma', -2]).evaluate().json).toBe('ComplexInfinity');
  });

  test('GammaLn(1+i): exp(logΓ) matches Γ', () => {
    const g = ce.expr(['Gamma', ['Complex', 1, 1]]).N();
    const lg = ce.expr(['GammaLn', ['Complex', 1, 1]]).N();
    const back = ce.expr(['Exp', lg]).N();
    expect(Math.abs(back.re - g.re)).toBeLessThan(1e-8);
    expect(Math.abs(back.im - g.im)).toBeLessThan(1e-8);
  });
});

describe('FACTORIAL', () => {
  test('5! = 120', () => {
    expect(ce.expr(['Factorial', 5]).evaluate().toString()).toBe('120');
  });

  // Regression for G11: explicit Factorial(-2) was canonicalized to -(2!) = -2.
  // n! = Γ(n+1), and Γ has poles at the non-positive integers, so the
  // factorial of a negative integer is ComplexInfinity.
  test('(-2)! is ComplexInfinity (Γ pole)', () => {
    expect(ce.expr(['Factorial', -2]).evaluate().json).toBe('ComplexInfinity');
    expect(ce.expr(['Factorial', -3]).evaluate().json).toBe('ComplexInfinity');
  });

  test('(-1/2)! = √π (negative non-integer via Gamma)', () => {
    expectApprox(ce.expr(['Factorial', -0.5]), Math.sqrt(Math.PI), 1e-12);
  });

  // The unary-minus precedence convention `-3! = -(3!)` is handled by the LaTeX
  // parser, not by canonicalizing the explicit function form.
  test('LaTeX -3! parses as -(3!) and evaluates to -6', () => {
    expect(ce.parse('-3!').json).toEqual(['Negate', ['Factorial', 3]]);
    expect(ce.parse('-3!').N().toString()).toBe('-6');
  });
});

describe('PolyGamma machine projection', () => {
  test('machine ψ⁽¹⁰⁰⁰⁾(2.5) overflows a double: stays symbolic (was NaN)', () => {
    expect(new ComputeEngine({ precision: 'machine' }).expr(['PolyGamma', 1000, 2.5]).N().operator).toBe('PolyGamma');
  });
});

describe('PolyGamma machine projection', () => {
  test('machine ψ⁽¹⁰⁰⁰⁰⁰⁾(2.5): order above the limit stays symbolic', () => {
    expect(new ComputeEngine({ precision: 'machine' }).expr(['PolyGamma', 100000, 2.5]).N().operator).toBe(
      'PolyGamma'
    );
  });
});

test('the arbitrary-precision Gamma result projects to a double near overflow', () => {
  const ce = new ComputeEngine();
  expectApprox(ce.expr(['Gamma', 171.624]), 1.7942117599248104e308, 1e-12);
  expect(ce.expr(['Gamma', 171.625]).N().re).toBe(Infinity);
});
