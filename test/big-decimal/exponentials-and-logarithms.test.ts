import { BigDecimal } from '../../src/big-decimal';
import { expectRelativeAccuracy, withPrecision } from './precision-test-helpers';

// Save and restore precision around tests
const DEFAULT_PRECISION = 50;

beforeEach(() => {
  BigDecimal.precision = DEFAULT_PRECISION;
});

afterAll(() => {
  BigDecimal.precision = DEFAULT_PRECISION;
});

// ================================================================
// exp
// ================================================================

describe('BigDecimal exp', () => {
  test('exp(0) = 1', () => {
    expect(new BigDecimal('0').exp().eq(1)).toBe(true);
  });

  test('exp(1) ≈ 2.71828182845...', () => {
    const result = new BigDecimal('1').exp();
    expect(result.toString()).toMatch(/^2\.718281828459045/);
  });

  test('exp(-1) ≈ 0.36787944117...', () => {
    const result = new BigDecimal('-1').exp();
    expect(result.toString()).toMatch(/^0\.3678794411714/);
  });

  test('exp(10)', () => {
    const result = new BigDecimal('10').exp();
    expect(result.toString()).toMatch(/^22026\.46579/);
  });

  test('exp(NaN) = NaN', () => {
    expect(new BigDecimal(NaN).exp().isNaN()).toBe(true);
  });

  test('exp(+Inf) = +Inf', () => {
    const result = new BigDecimal(Infinity).exp();
    expect(result.isFinite()).toBe(false);
    expect(result.isNaN()).toBe(false);
    expect(result.significand > 0n).toBe(true);
  });

  test('exp(-Inf) = 0', () => {
    expect(new BigDecimal(-Infinity).exp().isZero()).toBe(true);
  });

  test('exp(0.5)', () => {
    const result = new BigDecimal('0.5').exp();
    // e^0.5 ≈ 1.6487212707
    expect(result.toString()).toMatch(/^1\.648721270700/);
  });

  test('exp(-5)', () => {
    const result = new BigDecimal('-5').exp();
    // e^-5 ≈ 0.006737946999
    expect(result.toString()).toMatch(/^0\.006737946/);
  });

  test.each([50, 100, 500])('exp(x) * exp(-x) ≈ 1 at %i digits', (precision) => {
    const x = new BigDecimal('3.7');
    const product = x.exp(precision).mul(x.neg().exp(precision));
    expectRelativeAccuracy(product, BigDecimal.ONE, precision - 2);
  });

  // REVIEW.md D6: the fixed-point bridge used absolute precision, so a very
  // negative argument produced a result below the grid and rounded to 0.
  // Range reduction (factor out the decimal exponent via ln 10) recovers it.
  test('exp of large-magnitude negative does not underflow to 0 (D6)', () => {
    // e^-80 ≈ 1.804851387845415e-35
    const e80 = new BigDecimal('-80').exp();
    expect(e80.isZero()).toBe(false);
    expect(e80.toString()).toMatch(/^1\.8048513878454151/);

    // e^-200 ≈ 1.383896526736737e-87
    const e200 = new BigDecimal('-200').exp();
    expect(e200.isZero()).toBe(false);
    expect(e200.toString()).toMatch(/^1\.383896526736737/);

    // Round-trip: exp then ln recovers the argument to full precision.
    const back = e200.ln();
    expect(back.sub(new BigDecimal('-200')).abs().lt(new BigDecimal('1e-45'))).toBe(
      true
    );
  });

  test('exp of large-magnitude positive keeps full precision (D6)', () => {
    // e^200 ≈ 7.225973768125749e86
    const result = new BigDecimal('200').exp();
    expect(result.toString()).toMatch(/^7\.225973768125749/);
  });

  test('high precision exp(1)', () => {
    BigDecimal.precision = 200;
    const result = new BigDecimal('1').exp();
    expect(result.toString()).toMatch(
      /^2\.71828182845904523536028747135266249775724709369995/
    );
  });

  test('static BigDecimal.exp works', () => {
    const result = BigDecimal.exp(new BigDecimal('0'));
    expect(result.eq(1)).toBe(true);
  });
});

// ================================================================
// ln
// ================================================================

describe('BigDecimal ln', () => {
  test('ln(1) = 0', () => {
    const result = new BigDecimal('1').ln();
    expect(result.isZero()).toBe(true);
  });

  test('ln(e) ≈ 1', () => {
    const e = new BigDecimal('1').exp();
    const result = e.ln();
    const diff = result.sub(new BigDecimal('1')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test.each([50, 100, 500])('exp(ln(x)) ≈ x at %i digits', (precision) => {
    const x = new BigDecimal('42.5');
    const result = x.ln(precision).exp(precision);
    expectRelativeAccuracy(result, x, precision - 2);
  });

  test('ln(exp(x)) ≈ x', () => {
    const x = new BigDecimal('7.3');
    const result = x.exp().ln();
    const diff = result.sub(x).abs();
    expect(diff.lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('ln(2) ≈ 0.693147...', () => {
    const result = new BigDecimal('2').ln();
    expect(result.toString()).toMatch(/^0\.69314718055994/);
  });

  test('ln(10) ≈ 2.302585...', () => {
    const result = new BigDecimal('10').ln();
    expect(result.toString()).toMatch(/^2\.302585092994/);
  });

  // REVIEW.md D6: a very small input underflowed its fixed-point representation
  // to 0, which returned -Infinity (and previously hung forever in the
  // sqrt-reduction loop, since `fpsqrt(0) = 0`). Range reduction keeps the
  // kernel input in [1, 10).
  test('ln of a tiny value terminates with the correct value (D6)', () => {
    // ln(1e-100) = -230.2585092994046...
    const result = new BigDecimal('1e-100').ln();
    expect(result.isFinite()).toBe(true);
    expect(result.toString()).toMatch(/^-230\.2585092994045684/);

    // Symmetric large input.
    expect(new BigDecimal('1e100').ln().toString()).toMatch(
      /^230\.2585092994045684/
    );

    // ln(1e-100) = -100 · ln(10).
    const expected = new BigDecimal('10').ln().mul(-100);
    expect(result.sub(expected).abs().lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('ln(0) = -Infinity', () => {
    const result = new BigDecimal('0').ln();
    expect(result.isFinite()).toBe(false);
    expect(result.isNaN()).toBe(false);
    expect(result.significand < 0n).toBe(true);
  });

  test('ln(negative) = NaN', () => {
    expect(new BigDecimal('-1').ln().isNaN()).toBe(true);
    expect(new BigDecimal('-0.5').ln().isNaN()).toBe(true);
  });

  test('ln(NaN) = NaN', () => {
    expect(new BigDecimal(NaN).ln().isNaN()).toBe(true);
  });

  test('ln(+Inf) = +Inf', () => {
    const result = new BigDecimal(Infinity).ln();
    expect(result.isFinite()).toBe(false);
    expect(result.isNaN()).toBe(false);
    expect(result.significand > 0n).toBe(true);
  });

  test('ln(-Inf) = NaN', () => {
    expect(new BigDecimal(-Infinity).ln().isNaN()).toBe(true);
  });

  test('ln(0.5) ≈ -0.693147...', () => {
    const result = new BigDecimal('0.5').ln();
    // ln(0.5) = -ln(2)
    expect(result.toString()).toMatch(/^-0\.69314718055994/);
  });

  test.each([50, 100, 500])(
    'ln(a*b) ≈ ln(a) + ln(b) at %i digits',
    (precision) => {
      const a = new BigDecimal('3.14');
      const b = new BigDecimal('2.72');
      const lnProduct = a.mul(b).ln(precision);
      const sumLn = a.ln(precision).add(b.ln(precision));
      expectRelativeAccuracy(lnProduct, sumLn, precision - 2);
    }
  );

  test('high precision ln(2)', () => {
    BigDecimal.precision = 200;
    const result = new BigDecimal('2').ln();
    expect(result.toString()).toMatch(
      /^0\.69314718055994530941723212145817656807550013436025/
    );
  });

  test('static BigDecimal.ln works', () => {
    const result = BigDecimal.ln(new BigDecimal('1'));
    expect(result.isZero()).toBe(true);
  });
});

// ================================================================
// log (arbitrary base) and log10
// ================================================================

describe('BigDecimal log', () => {
  test('log base 10 of 1000 ≈ 3', () => {
    const result = new BigDecimal('1000').log(10);
    const diff = result.sub(new BigDecimal('3')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('log base 10 of 100 ≈ 2', () => {
    const result = new BigDecimal('100').log(10);
    const diff = result.sub(new BigDecimal('2')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('log base 2 of 8 ≈ 3', () => {
    const result = new BigDecimal('8').log(2);
    const diff = result.sub(new BigDecimal('3')).abs();
    expect(diff.lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('log base 2 of 1024 ≈ 10', () => {
    const result = new BigDecimal('1024').log(2);
    const diff = result.sub(new BigDecimal('10')).abs();
    expect(diff.lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('BigDecimal.log10(100) ≈ 2', () => {
    const result = BigDecimal.log10(new BigDecimal('100'));
    const diff = result.sub(new BigDecimal('2')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('BigDecimal.log10(1) = 0', () => {
    const result = BigDecimal.log10(new BigDecimal('1'));
    expect(result.isZero()).toBe(true);
  });

  test('BigDecimal.log10(10) ≈ 1', () => {
    const result = BigDecimal.log10(new BigDecimal('10'));
    const diff = result.sub(new BigDecimal('1')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });
});

// ================================================================
// log2
// ================================================================

describe('BigDecimal.log2', () => {
  test('log2(8) = 3', () => {
    expect(BigDecimal.log2(new BigDecimal('8')).eq(3)).toBe(true);
  });
  test('log2(1024) = 10', () => {
    expect(BigDecimal.log2(new BigDecimal('1024')).eq(10)).toBe(true);
  });
  test('log2(1) = 0', () => {
    expect(BigDecimal.log2(new BigDecimal('1')).isZero()).toBe(true);
  });
  test('log2(2) = 1', () => {
    expect(BigDecimal.log2(new BigDecimal('2')).eq(1)).toBe(true);
  });
});

// ================================================================
// expm1
// ================================================================

describe('BigDecimal expm1', () => {
  test('expm1(0) = 0', () => {
    expect(new BigDecimal('0').expm1().isZero()).toBe(true);
  });

  test('matches Math.expm1 for moderate values', () => {
    for (const v of ['1', '2.5', '-1.5', '0.3', '-0.7']) {
      const got = new BigDecimal(v).expm1().toNumber();
      expect(got).toBeCloseTo(Math.expm1(Number(v)), 12);
    }
  });

  test('agrees with exp(x)-1 for non-small x', () => {
    const x = new BigDecimal('2.5');
    expectRelativeAccuracy(x.expm1(), x.exp().sub(BigDecimal.ONE), 48);
  });

  test('accurate for tiny x (no cancellation)', () => {
    // Reference: exp(x)-1 computed with 30 extra guard digits stays accurate.
    const x = new BigDecimal('1e-30');
    const ref = withPrecision(DEFAULT_PRECISION + 35, () =>
      x.exp().sub(BigDecimal.ONE)
    );
    expectRelativeAccuracy(x.expm1(), ref, 45);
  });

  test('very tiny x ≈ x', () => {
    const x = new BigDecimal('1e-80');
    expectRelativeAccuracy(x.expm1(), x, 45);
  });

  test('expm1(-Infinity) = -1', () => {
    expect(BigDecimal.NEGATIVE_INFINITY.expm1().eq(-1)).toBe(true);
  });
  test('expm1(+Infinity) = +Infinity', () => {
    expect(BigDecimal.POSITIVE_INFINITY.expm1().isFinite()).toBe(false);
  });
});

// ================================================================
// log1p
// ================================================================

describe('BigDecimal log1p', () => {
  test('log1p(0) = 0', () => {
    expect(new BigDecimal('0').log1p().isZero()).toBe(true);
  });

  test('matches Math.log1p for moderate values', () => {
    for (const v of ['1', '2.5', '-0.5', '0.3', '9']) {
      const got = new BigDecimal(v).log1p().toNumber();
      expect(got).toBeCloseTo(Math.log1p(Number(v)), 12);
    }
  });

  test('agrees with ln(1+x) for non-small x', () => {
    const x = new BigDecimal('3');
    expectRelativeAccuracy(x.log1p(), BigDecimal.ONE.add(x).ln(), 48);
  });

  test('accurate for tiny x (no cancellation)', () => {
    const x = new BigDecimal('1e-30');
    const ref = withPrecision(DEFAULT_PRECISION + 35, () =>
      BigDecimal.ONE.add(x).ln()
    );
    expectRelativeAccuracy(x.log1p(), ref, 45);
  });

  test('log1p(-1) = -Infinity', () => {
    expect(new BigDecimal('-1').log1p().isFinite()).toBe(false);
  });
  test('log1p(x < -1) = NaN', () => {
    expect(new BigDecimal('-2').log1p().isNaN()).toBe(true);
  });
});

describe('decimal logarithm accuracy', () => {
  test('BigDecimal.log accuracy: log10(3) to ≥ P−1 digits at P = 120', () => {
    // mpmath dps=120: log(3, 10)
    const REF =
      '0.477121254719662437295027903255115309200128864190695864829865640305229152783661123042968355647616301510464692768252045894';
    const actual = new BigDecimal(3).log(10, 120);
    expectRelativeAccuracy(actual, new BigDecimal(REF), 119);
  });

  test('BigDecimal.log accuracy: log2(10) to ≥ P−1 digits at P = 60', () => {
    // mpmath dps=60: log(10, 2)
    const REF =
      '3.32192809488736234787031942948939017586483139302458061205476';
    const actual = new BigDecimal(10).log(2, 60);
    expectRelativeAccuracy(actual, new BigDecimal(REF), 59);
  });

  test('BigDecimal.log special values are preserved', () => {
    expect(BigDecimal.ZERO.log(10).eq(BigDecimal.NEGATIVE_INFINITY)).toBe(true);
    expect(new BigDecimal(-3).log(10).isNaN()).toBe(true);
    expect(BigDecimal.ONE.log(10).isZero()).toBe(true);
  });
});
