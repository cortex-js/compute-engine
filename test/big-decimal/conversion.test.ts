import { BigDecimal } from '../../src/big-decimal';

// ================================================================
// toNumber()
// ================================================================

describe('toNumber()', () => {
  test('integer values', () => {
    expect(new BigDecimal('123').toNumber()).toBe(123);
    expect(new BigDecimal('-42').toNumber()).toBe(-42);
    expect(new BigDecimal('0').toNumber()).toBe(0);
  });

  test('decimal values', () => {
    expect(new BigDecimal('3.14').toNumber()).toBeCloseTo(3.14, 10);
    expect(new BigDecimal('-0.5').toNumber()).toBe(-0.5);
    expect(new BigDecimal('0.001').toNumber()).toBe(0.001);
  });

  test('zero', () => {
    expect(new BigDecimal(0).toNumber()).toBe(0);
    expect(new BigDecimal('0.0').toNumber()).toBe(0);
  });

  test('NaN', () => {
    expect(new BigDecimal(NaN).toNumber()).toBeNaN();
    expect(new BigDecimal('NaN').toNumber()).toBeNaN();
  });

  test('Infinity', () => {
    expect(new BigDecimal(Infinity).toNumber()).toBe(Infinity);
    expect(new BigDecimal(-Infinity).toNumber()).toBe(-Infinity);
    expect(new BigDecimal('Infinity').toNumber()).toBe(Infinity);
    expect(new BigDecimal('-Infinity').toNumber()).toBe(-Infinity);
  });

  test('large integer', () => {
    expect(new BigDecimal('1000000').toNumber()).toBe(1000000);
    expect(new BigDecimal('1e10').toNumber()).toBe(1e10);
  });

  test('large value that overflows to Infinity', () => {
    expect(new BigDecimal('1e309').toNumber()).toBe(Infinity);
    expect(new BigDecimal('-1e309').toNumber()).toBe(-Infinity);
  });

  test('small float', () => {
    expect(new BigDecimal('0.0025').toNumber()).toBeCloseTo(0.0025, 10);
  });

  test('round-trips for typical JS numbers', () => {
    const values = [1, -1, 0.1, 3.14, 1e15, -7.5, 100];
    for (const v of values) {
      expect(new BigDecimal(v).toNumber()).toBe(v);
    }
  });

  test('rounds long decimals around a binary64 midpoint', () => {
    // Halfway between 1 and the next double, with 1 the even endpoint.
    const prefix = '1.0000000000000001110223024625156540423631668090820312';
    const next = 1 + Number.EPSILON;
    expect(new BigDecimal(prefix + '4').toNumber()).toBe(1);
    expect(new BigDecimal(prefix + '5').toNumber()).toBe(1);
    expect(new BigDecimal(prefix + '6').toNumber()).toBe(next);
    expect(new BigDecimal('-' + prefix + '6').toNumber()).toBe(-next);
  });

  test.each([
    ['2.4703282292062327e-324', 0],
    ['-2.4703282292062327e-324', -0],
    ['2.4703282292062328e-324', Number.MIN_VALUE],
    ['-2.4703282292062328e-324', -Number.MIN_VALUE],
    ['1.7976931348623158e308', Number.MAX_VALUE],
    ['1.7976931348623159e308', Infinity],
  ])('converts %s to %s at the binary64 range boundary', (value, expected) => {
    expect(new BigDecimal(value).toNumber()).toBe(expected);
  });
});

// ================================================================
// toString()
// ================================================================

describe('toString()', () => {
  test('integer', () => {
    expect(new BigDecimal('123').toString()).toBe('123');
    expect(new BigDecimal('0').toString()).toBe('0');
    expect(new BigDecimal('-42').toString()).toBe('-42');
  });

  test('decimal', () => {
    expect(new BigDecimal('123.456').toString()).toBe('123.456');
    expect(new BigDecimal('-42.5').toString()).toBe('-42.5');
    expect(new BigDecimal('0.1').toString()).toBe('0.1');
  });

  test('leading zeros in fractional part', () => {
    expect(new BigDecimal('-0.001').toString()).toBe('-0.001');
    expect(new BigDecimal('0.0025').toString()).toBe('0.0025');
  });

  test('integer with trailing zeros (normalized)', () => {
    // 12000 normalizes to sig=12, exp=3, so toString should give "12000"
    expect(new BigDecimal('12000').toString()).toBe('12000');
    expect(new BigDecimal('100').toString()).toBe('100');
  });

  test('zero', () => {
    expect(new BigDecimal('0').toString()).toBe('0');
    expect(new BigDecimal('0.0').toString()).toBe('0');
    expect(new BigDecimal(0).toString()).toBe('0');
  });

  test('NaN', () => {
    expect(new BigDecimal(NaN).toString()).toBe('NaN');
    expect(new BigDecimal('NaN').toString()).toBe('NaN');
  });

  test('Infinity', () => {
    expect(new BigDecimal(Infinity).toString()).toBe('Infinity');
    expect(new BigDecimal(-Infinity).toString()).toBe('-Infinity');
  });

  test('large exponent uses scientific notation', () => {
    // 1.5e25 = sig=15, exp=24 -> adjustedExp = 2+24-1 = 25 > 20
    expect(new BigDecimal('1.5e25').toString()).toBe('1.5e+25');
    expect(new BigDecimal('1e100').toString()).toBe('1e+100');
    expect(new BigDecimal('-3e30').toString()).toBe('-3e+30');
  });

  test('very small exponent uses scientific notation', () => {
    // 3e-50 = sig=3, exp=-50 -> adjustedExp = 1+(-50)-1 = -50 < -6
    expect(new BigDecimal('3e-50').toString()).toBe('3e-50');
    expect(new BigDecimal('1.5e-10').toString()).toBe('1.5e-10');
    expect(new BigDecimal('-2.5e-20').toString()).toBe('-2.5e-20');
  });

  test('borderline exponents stay as plain decimal', () => {
    // adjustedExp = 20 -> still plain decimal
    expect(new BigDecimal('1e20').toString()).toBe('100000000000000000000');
    // adjustedExp = -6 -> still plain decimal
    expect(new BigDecimal('1e-6').toString()).toBe('0.000001');
  });

  test('borderline exponents just past threshold use scientific', () => {
    // adjustedExp = 21 -> scientific
    expect(new BigDecimal('1e21').toString()).toBe('1e+21');
    // adjustedExp = -7 -> scientific
    expect(new BigDecimal('1e-7').toString()).toBe('1e-7');
  });

  test('negative decimal with leading fractional zeros', () => {
    expect(new BigDecimal('-0.0001').toString()).toBe('-0.0001');
  });

  test('single digit', () => {
    expect(new BigDecimal('5').toString()).toBe('5');
    expect(new BigDecimal('-9').toString()).toBe('-9');
  });
});

// ================================================================
// toFixed()
// ================================================================

describe('toFixed()', () => {
  test('rounding to fewer decimal places', () => {
    expect(new BigDecimal('123.456').toFixed(2)).toBe('123.46');
    expect(new BigDecimal('123.454').toFixed(2)).toBe('123.45');
    expect(new BigDecimal('123.455').toFixed(2)).toBe('123.46');
  });

  test('zero digits (truncate to integer)', () => {
    expect(new BigDecimal('123.456').toFixed(0)).toBe('123');
    expect(new BigDecimal('123.999').toFixed(0)).toBe('124');
    expect(new BigDecimal('-2.7').toFixed(0)).toBe('-3');
  });

  test('undefined digits behaves like toFixed(0)', () => {
    expect(new BigDecimal('123.456').toFixed()).toBe('123');
    expect(new BigDecimal('-5.9').toFixed()).toBe('-6');
  });

  test('padding with zeros', () => {
    expect(new BigDecimal('123.456').toFixed(5)).toBe('123.45600');
    expect(new BigDecimal('42').toFixed(3)).toBe('42.000');
    expect(new BigDecimal('0').toFixed(4)).toBe('0.0000');
  });

  test('small value with fewer digits than requested', () => {
    expect(new BigDecimal('0.001').toFixed(2)).toBe('0.00');
    expect(new BigDecimal('0.001').toFixed(3)).toBe('0.001');
    expect(new BigDecimal('0.001').toFixed(5)).toBe('0.00100');
  });

  test('negative values', () => {
    expect(new BigDecimal('-123.456').toFixed(2)).toBe('-123.46');
    // -0.5 rounds to 0 (even), sign is suppressed when result is zero
    expect(new BigDecimal('-0.5').toFixed(0)).toBe('0');
  });

  test('round half-to-even (bankers rounding)', () => {
    // 2.5 -> round to 2 (even)
    expect(new BigDecimal('2.5').toFixed(0)).toBe('2');
    // 3.5 -> round to 4 (even)
    expect(new BigDecimal('3.5').toFixed(0)).toBe('4');
    // 0.5 -> round to 0 (even)
    expect(new BigDecimal('0.5').toFixed(0)).toBe('0');
    // 1.5 -> round to 2 (even)
    expect(new BigDecimal('1.5').toFixed(0)).toBe('2');
  });

  test('exact value with matching digits', () => {
    expect(new BigDecimal('1.23').toFixed(2)).toBe('1.23');
  });

  test('integer input', () => {
    expect(new BigDecimal('100').toFixed(0)).toBe('100');
    expect(new BigDecimal('100').toFixed(2)).toBe('100.00');
  });

  test('NaN and Infinity', () => {
    expect(new BigDecimal(NaN).toFixed(2)).toBe('NaN');
    expect(new BigDecimal(Infinity).toFixed(2)).toBe('Infinity');
    expect(new BigDecimal(-Infinity).toFixed(2)).toBe('-Infinity');
  });

  test('large number of digits', () => {
    expect(new BigDecimal('1').toFixed(10)).toBe('1.0000000000');
  });

  test('negative value rounds to zero', () => {
    // -0.001 rounded to 2 digits is -0.00 but should display as 0.00
    expect(new BigDecimal('-0.001').toFixed(2)).toBe('0.00');
  });
});

// ================================================================
// toBigInt()
// ================================================================

describe('toBigInt()', () => {
  test('integer values', () => {
    expect(new BigDecimal('123').toBigInt()).toBe(123n);
    expect(new BigDecimal('-42').toBigInt()).toBe(-42n);
    expect(new BigDecimal('0').toBigInt()).toBe(0n);
  });

  test('truncates fractional part (does not round)', () => {
    expect(new BigDecimal('123.9').toBigInt()).toBe(123n);
    expect(new BigDecimal('123.1').toBigInt()).toBe(123n);
    expect(new BigDecimal('0.999').toBigInt()).toBe(0n);
  });

  test('negative values truncate toward zero', () => {
    expect(new BigDecimal('-5.7').toBigInt()).toBe(-5n);
    expect(new BigDecimal('-0.9').toBigInt()).toBe(0n);
    expect(new BigDecimal('-100.001').toBigInt()).toBe(-100n);
  });

  test('large integer', () => {
    expect(new BigDecimal('1e20').toBigInt()).toBe(100000000000000000000n);
    expect(new BigDecimal('12000').toBigInt()).toBe(12000n);
  });

  test('throws for NaN', () => {
    expect(() => new BigDecimal(NaN).toBigInt()).toThrow(RangeError);
    expect(() => new BigDecimal(NaN).toBigInt()).toThrow('Cannot convert NaN to BigInt');
  });

  test('throws for Infinity', () => {
    expect(() => new BigDecimal(Infinity).toBigInt()).toThrow(RangeError);
    expect(() => new BigDecimal(-Infinity).toBigInt()).toThrow('Cannot convert Infinity to BigInt');
  });

  test('value with exponent > 0', () => {
    // sig=5, exp=3 -> 5000
    expect(new BigDecimal('5e3').toBigInt()).toBe(5000n);
  });

  test('very small value truncates to zero', () => {
    expect(new BigDecimal('0.0001').toBigInt()).toBe(0n);
    expect(new BigDecimal('-0.0001').toBigInt()).toBe(0n);
  });
});
