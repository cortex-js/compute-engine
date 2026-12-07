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
// sinh
// ================================================================

describe('BigDecimal sinh', () => {
  test('sinh(0) = 0', () => {
    expect(new BigDecimal('0').sinh().isZero()).toBe(true);
  });

  test('sinh(1) starts with 1.17520...', () => {
    const result = new BigDecimal('1').sinh();
    expect(result.toString()).toMatch(/^1\.17520119364380/);
  });

  test('sinh(-1) starts with -1.17520...', () => {
    const result = new BigDecimal('-1').sinh();
    expect(result.toString()).toMatch(/^-1\.17520119364380/);
  });

  test('sinh(-x) = -sinh(x) (odd function)', () => {
    const x = new BigDecimal('2.5');
    const diff = x.sinh().add(x.neg().sinh()).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('sinh(NaN) = NaN', () => {
    expect(BigDecimal.NAN.sinh().isNaN()).toBe(true);
  });

  test('sinh(+Inf) = +Inf', () => {
    const result = BigDecimal.POSITIVE_INFINITY.sinh();
    expect(result.isFinite()).toBe(false);
    expect(result.isNaN()).toBe(false);
    expect(result.significand > 0n).toBe(true);
  });

  test('sinh(-Inf) = -Inf', () => {
    const result = BigDecimal.NEGATIVE_INFINITY.sinh();
    expect(result.isFinite()).toBe(false);
    expect(result.isNaN()).toBe(false);
    expect(result.significand < 0n).toBe(true);
  });

  test('static BigDecimal.sinh works', () => {
    expect(BigDecimal.sinh(new BigDecimal('0')).isZero()).toBe(true);
  });
});

// ================================================================
// cosh
// ================================================================

describe('BigDecimal cosh', () => {
  test('cosh(0) = 1', () => {
    expect(new BigDecimal('0').cosh().eq(1)).toBe(true);
  });

  test('cosh(1) starts with 1.54308...', () => {
    const result = new BigDecimal('1').cosh();
    expect(result.toString()).toMatch(/^1\.54308063481524/);
  });

  test('cosh(-x) = cosh(x) (even function)', () => {
    const x = new BigDecimal('2.5');
    const diff = x.cosh().sub(x.neg().cosh()).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('cosh(NaN) = NaN', () => {
    expect(BigDecimal.NAN.cosh().isNaN()).toBe(true);
  });

  test('cosh(+Inf) = +Inf', () => {
    const result = BigDecimal.POSITIVE_INFINITY.cosh();
    expect(result.isFinite()).toBe(false);
    expect(result.isNaN()).toBe(false);
    expect(result.significand > 0n).toBe(true);
  });

  test('cosh(-Inf) = +Inf (even function)', () => {
    const result = BigDecimal.NEGATIVE_INFINITY.cosh();
    expect(result.isFinite()).toBe(false);
    expect(result.isNaN()).toBe(false);
    expect(result.significand > 0n).toBe(true);
  });

  test('static BigDecimal.cosh works', () => {
    expect(BigDecimal.cosh(new BigDecimal('0')).eq(1)).toBe(true);
  });
});

// ================================================================
// tanh
// ================================================================

describe('BigDecimal tanh', () => {
  test('tanh(0) = 0', () => {
    expect(new BigDecimal('0').tanh().isZero()).toBe(true);
  });

  test('tanh(1) starts with 0.76159...', () => {
    const result = new BigDecimal('1').tanh();
    expect(result.toString()).toMatch(/^0\.76159415595576/);
  });

  test('tanh(-x) = -tanh(x) (odd function)', () => {
    const x = new BigDecimal('1.5');
    const diff = x.tanh().add(x.neg().tanh()).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('tanh(NaN) = NaN', () => {
    expect(BigDecimal.NAN.tanh().isNaN()).toBe(true);
  });

  test('tanh(+Inf) = 1', () => {
    const result = BigDecimal.POSITIVE_INFINITY.tanh();
    expect(result.eq(1)).toBe(true);
  });

  test('tanh(-Inf) = -1', () => {
    const result = BigDecimal.NEGATIVE_INFINITY.tanh();
    expect(result.eq(-1)).toBe(true);
  });

  test('cosh²(x) - sinh²(x) = 1', () => {
    const x = new BigDecimal('2');
    const s = x.sinh(), c = x.cosh();
    const diff = c.mul(c).sub(s.mul(s)).sub(new BigDecimal('1')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('tanh(x) = sinh(x) / cosh(x)', () => {
    const x = new BigDecimal('1');
    const diff = x.tanh().sub(x.sinh().div(x.cosh())).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('tanh large positive ≈ 1', () => {
    const result = new BigDecimal('50').tanh();
    const diff = result.sub(new BigDecimal('1')).abs();
    expect(diff.lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('tanh large negative ≈ -1', () => {
    const result = new BigDecimal('-50').tanh();
    const diff = result.sub(new BigDecimal('-1')).abs();
    expect(diff.lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('static BigDecimal.tanh works', () => {
    expect(BigDecimal.tanh(new BigDecimal('0')).isZero()).toBe(true);
  });
});

// ================================================================
// asinh / acosh / atanh
// ================================================================

describe('BigDecimal asinh', () => {
  test('asinh(0) = 0', () => {
    expect(new BigDecimal('0').asinh().isZero()).toBe(true);
  });

  test('matches Math.asinh', () => {
    for (const v of ['0.5', '1', '2', '-3', '10', '-0.25']) {
      const got = new BigDecimal(v).asinh().toNumber();
      expect(got).toBeCloseTo(Math.asinh(Number(v)), 12);
    }
  });

  test('odd function', () => {
    const x = new BigDecimal('2.7');
    expectRelativeAccuracy(x.asinh().neg(), x.neg().asinh(), 48);
  });

  test('sinh(asinh(x)) = x', () => {
    const x = new BigDecimal('3.14159');
    expectRelativeAccuracy(x.asinh().sinh(), x, 46);
  });

  test('accurate for tiny x', () => {
    const x = new BigDecimal('1e-30');
    expectRelativeAccuracy(x.asinh(), x, 45); // asinh(x) ≈ x
  });
});

describe('BigDecimal acosh', () => {
  test('acosh(1) = 0', () => {
    expect(new BigDecimal('1').acosh().isZero()).toBe(true);
  });

  test('matches Math.acosh', () => {
    for (const v of ['1.5', '2', '10', '100']) {
      const got = new BigDecimal(v).acosh().toNumber();
      expect(got).toBeCloseTo(Math.acosh(Number(v)), 12);
    }
  });

  test('cosh(acosh(x)) = x', () => {
    const x = new BigDecimal('4.2');
    expectRelativeAccuracy(x.acosh().cosh(), x, 46);
  });

  test('stable just above 1', () => {
    // acosh(1 + 1e-20) ≈ sqrt(2·1e-20) = sqrt(2)·1e-10
    const x = new BigDecimal('1').add(new BigDecimal('1e-20'));
    const ref = withPrecision(DEFAULT_PRECISION + 25, () => {
      const t = x.sub(BigDecimal.ONE).div(BigDecimal.TWO).sqrt();
      return BigDecimal.TWO.mul(t.asinh());
    });
    expectRelativeAccuracy(x.acosh(), ref, 40);
  });

  test('acosh(x < 1) = NaN', () => {
    expect(new BigDecimal('0.5').acosh().isNaN()).toBe(true);
  });
});

describe('BigDecimal atanh', () => {
  test('atanh(0) = 0', () => {
    expect(new BigDecimal('0').atanh().isZero()).toBe(true);
  });

  test('matches Math.atanh', () => {
    for (const v of ['0.5', '-0.5', '0.9', '-0.99', '0.1']) {
      const got = new BigDecimal(v).atanh().toNumber();
      expect(got).toBeCloseTo(Math.atanh(Number(v)), 12);
    }
  });

  test('tanh(atanh(x)) = x', () => {
    const x = new BigDecimal('0.625');
    expectRelativeAccuracy(x.atanh().tanh(), x, 46);
  });

  test('accurate for tiny x', () => {
    const x = new BigDecimal('1e-30');
    expectRelativeAccuracy(x.atanh(), x, 45); // atanh(x) ≈ x
  });

  test('atanh(1) = +Infinity, atanh(-1) = -Infinity', () => {
    expect(new BigDecimal('1').atanh().isFinite()).toBe(false);
    expect(new BigDecimal('-1').atanh().isFinite()).toBe(false);
    expect(new BigDecimal('1').atanh().significand > 0n).toBe(true);
    expect(new BigDecimal('-1').atanh().significand < 0n).toBe(true);
  });

  test('atanh(|x| > 1) = NaN', () => {
    expect(new BigDecimal('2').atanh().isNaN()).toBe(true);
  });
});
