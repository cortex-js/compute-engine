import { BigDecimal } from '../../src/big-decimal';
import { expectRelativeAccuracy } from './precision-test-helpers';

// Save and restore precision around tests
const DEFAULT_PRECISION = 50;

beforeEach(() => {
  BigDecimal.precision = DEFAULT_PRECISION;
});

afterAll(() => {
  BigDecimal.precision = DEFAULT_PRECISION;
});

// ================================================================
// sqrt
// ================================================================

describe('BigDecimal sqrt', () => {
  test.each([
    ['1.562499999999999999999999999999999999', '1.2'],
    ['1.5625', '1.3'],
    ['1.562500000000000000000000000000000001', '1.3'],
    ['1.822499999999999999999999999999999999', '1.3'],
    ['1.8225', '1.4'],
    ['99.0025', '10'],
    ['2.6e-999999999999', '5.1e-500000000000'],
    ['6.25e1000000000000', '2.5e500000000000'],
  ])('sqrt(%s) rounds once to two digits, ties up', (input, expected) => {
    expect(new BigDecimal(input).sqrt(2).eq(new BigDecimal(expected))).toBe(true);
  });

  test('directed roots retain a discarded tail on either side of a square', () => {
    const below = new BigDecimal('1.439999999999999999999999999999999999');
    const above = new BigDecimal('1.440000000000000000000000000000000001');
    expect(below.sqrtToward('floor', 2).toString()).toBe('1.1');
    expect(below.sqrtToward('ceiling', 2).toString()).toBe('1.2');
    expect(above.sqrtToward('floor', 2).toString()).toBe('1.2');
    expect(above.sqrtToward('ceiling', 2).toString()).toBe('1.3');
  });

  test('sqrt(4) = 2', () => {
    const result = new BigDecimal('4').sqrt();
    expect(result.eq(new BigDecimal('2'))).toBe(true);
  });

  test('sqrt(1) = 1', () => {
    const result = new BigDecimal('1').sqrt();
    expect(result.eq(new BigDecimal('1'))).toBe(true);
  });

  test('sqrt(0) = 0', () => {
    const result = new BigDecimal('0').sqrt();
    expect(result.isZero()).toBe(true);
  });

  test('sqrt(9) = 3', () => {
    const result = new BigDecimal('9').sqrt();
    expect(result.eq(new BigDecimal('3'))).toBe(true);
  });

  test('sqrt(100) = 10', () => {
    const result = new BigDecimal('100').sqrt();
    expect(result.eq(new BigDecimal('10'))).toBe(true);
  });

  test('sqrt(0.25) = 0.5', () => {
    const result = new BigDecimal('0.25').sqrt();
    expect(result.eq(new BigDecimal('0.5'))).toBe(true);
  });

  test('sqrt(2) starts with 1.41421356...', () => {
    const result = new BigDecimal('2').sqrt();
    const str = result.toString();
    expect(str.startsWith('1.4142135623730950488')).toBe(true);
  });

  test('sqrt(3) starts with 1.73205...', () => {
    const result = new BigDecimal('3').sqrt();
    const str = result.toString();
    expect(str.startsWith('1.7320508')).toBe(true);
  });

  test('sqrt(negative) = NaN', () => {
    expect(new BigDecimal('-1').sqrt().isNaN()).toBe(true);
    expect(new BigDecimal('-0.5').sqrt().isNaN()).toBe(true);
  });

  test('sqrt(NaN) = NaN', () => {
    expect(BigDecimal.NAN.sqrt().isNaN()).toBe(true);
  });

  test('sqrt(+Infinity) = +Infinity', () => {
    const result = BigDecimal.POSITIVE_INFINITY.sqrt();
    expect(result.isFinite()).toBe(false);
    expect(result.isNaN()).toBe(false);
    expect(result.significand > 0n).toBe(true);
  });

  test('sqrt(-Infinity) = NaN', () => {
    expect(BigDecimal.NEGATIVE_INFINITY.sqrt().isNaN()).toBe(true);
  });

  test('sqrt(2) squared is close to 2', () => {
    const sqrtTwo = new BigDecimal('2').sqrt();
    const squared = sqrtTwo.mul(sqrtTwo);
    const diff = squared.sub(new BigDecimal('2')).abs();
    // At precision 50, the error should be vanishingly small
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('high precision sqrt(2)', () => {
    BigDecimal.precision = 200;
    const result = new BigDecimal('2').sqrt();
    const squared = result.mul(result);
    const diff = squared.sub(new BigDecimal('2')).abs();
    expect(diff.lt(new BigDecimal('1e-195'))).toBe(true);
  });

  test('sqrt of small number', () => {
    // sqrt(0.0001) = 0.01
    const result = new BigDecimal('0.0001').sqrt();
    expect(result.eq(new BigDecimal('0.01'))).toBe(true);
  });

  test('sqrt of large number', () => {
    // sqrt(1000000) = 1000
    const result = new BigDecimal('1000000').sqrt();
    expect(result.eq(new BigDecimal('1000'))).toBe(true);
  });

  test('static BigDecimal.sqrt works', () => {
    const result = BigDecimal.sqrt(new BigDecimal('4'));
    expect(result.eq(new BigDecimal('2'))).toBe(true);
  });
});

// ================================================================
// cbrt
// ================================================================

describe('BigDecimal cbrt', () => {
  test('cbrt(8) = 2', () => {
    const result = new BigDecimal('8').cbrt();
    const diff = result.sub(new BigDecimal('2')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('cbrt(27) = 3', () => {
    const result = new BigDecimal('27').cbrt();
    const diff = result.sub(new BigDecimal('3')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('cbrt(1) = 1', () => {
    const result = new BigDecimal('1').cbrt();
    const diff = result.sub(new BigDecimal('1')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('cbrt(0) = 0', () => {
    const result = new BigDecimal('0').cbrt();
    expect(result.isZero()).toBe(true);
  });

  test('cbrt(-8) = -2', () => {
    const result = new BigDecimal('-8').cbrt();
    const diff = result.sub(new BigDecimal('-2')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('cbrt(-27) = -3', () => {
    const result = new BigDecimal('-27').cbrt();
    const diff = result.sub(new BigDecimal('-3')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('cbrt(2) starts with 1.2599...', () => {
    const result = new BigDecimal('2').cbrt();
    const str = result.toString();
    expect(str.startsWith('1.2599')).toBe(true);
  });

  test('cbrt(NaN) = NaN', () => {
    expect(BigDecimal.NAN.cbrt().isNaN()).toBe(true);
  });

  test('cbrt(+Infinity) = +Infinity', () => {
    const result = BigDecimal.POSITIVE_INFINITY.cbrt();
    expect(result.isFinite()).toBe(false);
    expect(result.isNaN()).toBe(false);
    expect(result.significand > 0n).toBe(true);
  });

  test('cbrt(-Infinity) = -Infinity', () => {
    const result = BigDecimal.NEGATIVE_INFINITY.cbrt();
    expect(result.isFinite()).toBe(false);
    expect(result.isNaN()).toBe(false);
    expect(result.significand < 0n).toBe(true);
  });

  test('cbrt(2) cubed is close to 2', () => {
    const cbrtTwo = new BigDecimal('2').cbrt();
    const cubed = cbrtTwo.mul(cbrtTwo).mul(cbrtTwo);
    const diff = cubed.sub(new BigDecimal('2')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('high precision cbrt(2)', () => {
    BigDecimal.precision = 200;
    const result = new BigDecimal('2').cbrt();
    const cubed = result.mul(result).mul(result);
    const diff = cubed.sub(new BigDecimal('2')).abs();
    expect(diff.lt(new BigDecimal('1e-190'))).toBe(true);
  });

  test('cbrt(0.001) = 0.1', () => {
    const result = new BigDecimal('0.001').cbrt();
    const diff = result.sub(new BigDecimal('0.1')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });

  test('cbrt(1000000) = 100', () => {
    const result = new BigDecimal('1000000').cbrt();
    const diff = result.sub(new BigDecimal('100')).abs();
    expect(diff.lt(new BigDecimal('1e-40'))).toBe(true);
  });

  test('static BigDecimal.cbrt works', () => {
    const result = BigDecimal.cbrt(new BigDecimal('8'));
    const diff = result.sub(new BigDecimal('2')).abs();
    expect(diff.lt(new BigDecimal('1e-45'))).toBe(true);
  });
});

// ================================================================
// nthRoot
// ================================================================

describe('BigDecimal nthRoot', () => {
  test('nthRoot(2) == sqrt, nthRoot(3) == cbrt', () => {
    const x = new BigDecimal('7');
    expectRelativeAccuracy(x.nthRoot(2), x.sqrt(), 48);
    expectRelativeAccuracy(x.nthRoot(3), x.cbrt(), 48);
  });

  test('exact perfect powers', () => {
    expect(new BigDecimal('32').nthRoot(5).eq(2)).toBe(true);
    expect(new BigDecimal('81').nthRoot(4).eq(3)).toBe(true);
    expect(new BigDecimal('1000000').nthRoot(6).eq(10)).toBe(true);
  });

  test('round-trips: nthRoot(n)^n = x', () => {
    for (const n of [4, 5, 7, 10]) {
      const x = new BigDecimal('12.5');
      expectRelativeAccuracy(x.nthRoot(n).pow(n), x, 44);
    }
  });

  test('negative base with odd n', () => {
    expectRelativeAccuracy(new BigDecimal('-32').nthRoot(5), new BigDecimal('-2'), 48);
  });

  test('negative base with even n = NaN', () => {
    expect(new BigDecimal('-16').nthRoot(4).isNaN()).toBe(true);
  });

  test('negative n: x^(1/-n) = 1/x^(1/n)', () => {
    const x = new BigDecimal('8');
    expectRelativeAccuracy(x.nthRoot(-3), x.nthRoot(3).inv(), 46);
  });

  test('nthRoot(0) and non-integer n = NaN', () => {
    expect(new BigDecimal('8').nthRoot(0).isNaN()).toBe(true);
    expect(new BigDecimal('8').nthRoot(2.5).isNaN()).toBe(true);
  });

  test('nthRoot(1) = x', () => {
    expect(new BigDecimal('8').nthRoot(1).eq(8)).toBe(true);
  });

  test('zero', () => {
    expect(new BigDecimal('0').nthRoot(5).isZero()).toBe(true);
  });
});
