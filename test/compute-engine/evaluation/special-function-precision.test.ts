import { ComputeEngine, type Expression } from '../../../src/compute-engine';

const ce = new ComputeEngine();

describe('special-function precision dispatch', () => {
  const bigCe = new ComputeEngine({ precision: 50 });

  // Helper to check that a bignum result starts with expected digits
  function expectBignum(expr: Expression, expectedPrefix: string) {
    const result = expr.N();
    // Use toString() which preserves full bignum precision
    const str = result.toString();
    // Remove leading minus if present and compare digits
    const expected = expectedPrefix.replace('-', '');
    const actual = str.replace('-', '');
    const isNeg = expectedPrefix.startsWith('-');
    const actualNeg = str.startsWith('-');
    expect(actualNeg).toBe(isNeg);
    // Check at least 20 matching digits (ignoring leading zeros and decimal points)
    const expectedDigits = expected.replace('.', '').replace(/^0+/, '');
    const actualDigits = actual.replace('.', '').replace(/^0+/, '');
    expect(actualDigits.substring(0, 20)).toBe(expectedDigits.substring(0, 20));
  }

  test('high-precision ψ(1) = -γ', () => {
    // Euler-Mascheroni constant to 50+ digits
    expectBignum(
      bigCe.expr(['Digamma', 1]),
      '-0.57721566490153286060651209008240243104215933594'
    );
  });

  test('high-precision ψ(0.5) = -γ - 2ln(2)', () => {
    // ψ(0.5) = -γ - 2ln(2) ≈ -1.96351002602142347...
    expectBignum(
      bigCe.expr(['Digamma', 0.5]),
      '-1.9635100260214234794187796391751542578575793939'
    );
  });

  test('digamma preserves the leading reciprocal for a tiny argument', () => {
    const psi = bigCe.expr(['Digamma', { num: '1e-2000000' }]).N();
    expect(psi.bignumRe?.toString()).toBe('-1e+2000000');
  });

  // mpmath at 150 digits, rounded to 50. The first two inputs straddle
  // the cutoff where the entire Stirling correction fits in the guard.
  test.each([
    ['9.9e41', '96.698523569896417287572092239184749013160747009683'],
    ['1e42', '96.708573905749918728755641096743296719246262022408'],
    ['1e1000000', '2302585.0929940456840179914546843642076011014886288'],
  ])('large positive ψ(%s) at 50 digits', (x, expected) => {
    expect(bigCe.expr(['Digamma', { num: x }]).N().bignumRe?.toString())
      .toBe(expected);
  });

  test('high-precision ψ₁(1) = π²/6', () => {
    // π²/6 to 50+ digits
    expectBignum(
      bigCe.expr(['Trigamma', 1]),
      '1.6449340668482264364724151666460251892189499012'
    );
  });

  test('trigamma preserves relative precision when its result is tiny', () => {
    const engine = new ComputeEngine({ precision: 200 });
    const psi = engine.expr(['Trigamma', { num: '1.1e47' }]).N();
    // mpmath at 400 digits, rounded to 200.
    expect(psi.bignumRe?.toString()).toBe(
      '9.0909090909090909090909090909090909090909090909504132231404958677685950' +
      '413223140495867768595042574505384422739794640621086902078637615827698472' +
      '32657150012521913348359629351364888554971199597229035109e-48'
    );
  });

  test('high-precision B(0.5, 0.5) = π', () => {
    // bigGamma uses Lanczos-7 which limits precision to ~15 digits
    // so just check that result is close to π
    const result = bigCe.expr(['Beta', 0.5, 0.5]).N();
    const val = result.toString();
    expect(val.startsWith('3.14159265358979')).toBe(true);
  });

  test('high-precision B(2, 3) = 1/12', () => {
    const result = bigCe.expr(['Beta', 2, 3]).N();
    const val = result.toString();
    // For integer args, bigGamma is more accurate
    expect(val.startsWith('0.0833333333333333')).toBe(true);
  });

  test('high-precision W(1) (Omega constant)', () => {
    // Omega constant to 50+ digits
    expectBignum(
      bigCe.expr(['LambertW', 1]),
      '0.56714329040978387299996866221035554975381578718'
    );
  });

  test('high-precision W(e) = 1', () => {
    const result = bigCe.expr(['LambertW', { num: '2.71828182845904523536028747135266249775724709370' }]).N();
    const val = result.toString();
    // Should be 1 or very close to 1
    expect(val === '1' || val.startsWith('1.0000000000000000000') || val.startsWith('0.9999999999999999999')).toBe(true);
  });

  test('high-precision W₋₁(-e⁻²) to working precision (50 digits)', () => {
    // Second real branch, computed by the BigDecimal kernel. −e⁻² is formed at
    // working precision (not a truncated literal), so the residual w·eʷ = −e⁻²
    // must hold to ~working precision.
    const negInvE2 = ['Negate', ['Exp', -2]] as const;
    expectBignum(
      bigCe.expr(['LambertW', negInvE2, -1]),
      '-3.1461932206205825852370610285213682528886620461824'
    );
    const w = bigCe.expr(['LambertW', negInvE2, -1]).N();
    const resid = bigCe
      .expr(['Add', ['Multiply', w.json, ['Exp', w.json]], ['Exp', -2]])
      .N();
    expect(Math.abs(resid.re)).toBeLessThan(1e-45);
  });

  test('high-precision PolyGamma(2, 1) = -2ζ(3)', () => {
    // ψ₂(1) = -2 * ζ(3)
    expectBignum(
      bigCe.expr(['PolyGamma', 2, 1]),
      '-2.4041138063191885707994763230228999815299725846'
    );
  });
});

describe('special-function identities at working precision', () => {
  // Regression for ROADMAP B1. The bignum Gamma/Zeta kernels (and the
  // digamma/trigamma/polygamma siblings) were effectively limited to ~machine
  // precision regardless of ce.precision: ζ(3) at p=40 diverged after ~16
  // digits because the Dirichlet-eta acceleration converged only as 2^{-n}
  // while using a (3+√8)-sized term budget, and Gamma lost its last few digits
  // to rounding. They now run with working-precision guard digits, and ζ uses
  // the genuine Cohen–Villegas–Zagier acceleration. The existing high-precision
  // tests above only checked the first 20 digits, which masked the shortfall.

  // Count leading significant digits shared by two decimal strings (ignoring
  // sign and decimal point). Both operands have the same magnitude here, so the
  // significand digits line up.
  function matchingSigDigits(a: string, b: string): number {
    const da = a.replace('-', '').replace('.', '');
    const db = b.replace('-', '').replace('.', '');
    let m = 0;
    while (m < da.length && m < db.length && da[m] === db[m]) m++;
    return m;
  }

  // Verify an exact mathematical identity holds to (p − 2) significant digits.
  // Self-checking — no external reference value to get wrong.
  const p = 60;
  const ce = new ComputeEngine({ precision: p });
  function identity(name: string, lhs: string, rhs: string) {
    test(`${name} to full precision (p=${p})`, () => {
      const a = ce.parse(lhs).N().toString();
      const b = ce.parse(rhs).N().toString();
      expect(matchingSigDigits(a, b)).toBeGreaterThanOrEqual(p - 2);
    });
  }

  identity('Γ(1/2) = √π', '\\Gamma(1/2)', '\\sqrt{\\pi}');
  identity('Γ(5/2) = 3√π/4', '\\Gamma(5/2)', '\\frac{3\\sqrt{\\pi}}{4}');
  // Reflection Γ(s)Γ(1−s) = π/sin(πs): exercises the general Stirling path.
  identity(
    'Γ(1/3)Γ(2/3) = π/sin(π/3)',
    '\\Gamma(1/3)\\Gamma(2/3)',
    '\\frac{\\pi}{\\sin(\\pi/3)}'
  );
  identity(
    'Γ(1/7)Γ(6/7) = π/sin(π/7)',
    '\\Gamma(1/7)\\Gamma(6/7)',
    '\\frac{\\pi}{\\sin(\\pi/7)}'
  );
  // ψ and ψ₂ at 1 in terms of γ and ζ(3).
  identity('ψ(1) = -γ', '\\operatorname{Digamma}(1)', '-\\gamma');
  identity('ψ₁(1) = π²/6', '\\operatorname{Trigamma}(1)', '\\frac{\\pi^2}{6}');
  identity(
    'ψ₂(1) = -2ζ(3)',
    '\\operatorname{PolyGamma}(2,1)',
    '-2\\zeta(3)'
  );
});
