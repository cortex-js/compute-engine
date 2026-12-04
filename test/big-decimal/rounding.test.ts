import { BigDecimal } from '../../src/big-decimal';
import { withoutStatic } from './precision-test-helpers';

const bd = (value: string) => new BigDecimal(value);

describe('toPrecision()', () => {
  test.each([
    ['1.2449', '1.24'],
    ['1.245', '1.24'],
    ['1.2451', '1.25'],
    ['1.255', '1.26'],
    ['-1.245', '-1.24'],
    ['-1.255', '-1.26'],
    ['9.995', '10'],
    ['-9.995', '-10'],
  ])('rounds %s to %s at three significant digits', (value, expected) => {
    expect(bd(value).toPrecision(3).toString()).toBe(expected);
  });
});

test.each(['floor', 'ceil', 'round', 'trunc'] as const)(
  '%s returns the original integer or zero',
  (method) => {
    for (const input of ['42', '-17', '0', '1e20']) {
      const value = bd(input);
      expect(value[method]()).toBe(value);
    }
  }
);

// ================================================================
// mod()
// ================================================================

describe('mod()', () => {
  beforeAll(() => {
    BigDecimal.precision = 50;
  });

  test('10 mod 3 = 1', () => {
    const result = new BigDecimal('10').mod(new BigDecimal('3'));
    expect(result.sub(new BigDecimal('1')).abs().lt(new BigDecimal('1e-30'))).toBe(true);
  });

  test('10.5 mod 3 = 1.5', () => {
    const result = new BigDecimal('10.5').mod(new BigDecimal('3'));
    expect(result.sub(new BigDecimal('1.5')).abs().lt(new BigDecimal('1e-30'))).toBe(true);
  });

  // The quotient exceeds the working precision.
  test('2e60 mod 3 = 2 (quotient exceeds precision)', () => {
    expect(new BigDecimal('2e60').mod(new BigDecimal('3')).eq(2)).toBe(true);
  });

  test('-10 mod 3 = -1', () => {
    const result = new BigDecimal('-10').mod(new BigDecimal('3'));
    expect(result.sub(new BigDecimal('-1')).abs().lt(new BigDecimal('1e-30'))).toBe(true);
  });

  test('7 mod 7 = 0', () => {
    const result = new BigDecimal('7').mod(new BigDecimal('7'));
    expect(result.abs().lt(new BigDecimal('1e-30'))).toBe(true);
  });

  test('0 mod 5 = 0', () => {
    const result = new BigDecimal('0').mod(new BigDecimal('5'));
    expect(result.isZero()).toBe(true);
  });

  test('x mod 0 = NaN', () => {
    expect(new BigDecimal('5').mod(new BigDecimal('0')).isNaN()).toBe(true);
  });

  test('NaN mod x = NaN', () => {
    expect(new BigDecimal(NaN).mod(new BigDecimal('3')).isNaN()).toBe(true);
  });

  test('x mod NaN = NaN', () => {
    expect(new BigDecimal('3').mod(new BigDecimal(NaN)).isNaN()).toBe(true);
  });

  test('Inf mod x = NaN', () => {
    expect(new BigDecimal(Infinity).mod(new BigDecimal('3')).isNaN()).toBe(true);
  });

  test('x mod Inf = x', () => {
    const result = new BigDecimal('5').mod(new BigDecimal(Infinity));
    expect(result.eq(new BigDecimal('5'))).toBe(true);
  });

  test('5.5 mod 2 = 1.5', () => {
    const result = new BigDecimal('5.5').mod(new BigDecimal('2'));
    expect(result.sub(new BigDecimal('1.5')).abs().lt(new BigDecimal('1e-30'))).toBe(true);
  });
});

describe('BigDecimal floor, ceil, round, trunc and mod', () => {
  // [value, floor, ceil, round, trunc]
  const ROUNDING: [string, string, string, string, string][] = [
    ['2.5', '2', '3', '3', '2'],
    ['-2.5', '-3', '-2', '-3', '-2'],
    ['0.5', '0', '1', '1', '0'],
    ['-0.5', '-1', '0', '-1', '0'],
    ['2.4999999999999999999999', '2', '3', '2', '2'],
    ['-7.5000000000000000000001', '-8', '-7', '-8', '-7'],
    ['0.1', '0', '1', '0', '0'],
    ['-0.09', '-1', '0', '0', '0'],
    ['1e-30', '0', '1', '0', '0'],
    ['-1e-30', '-1', '0', '0', '0'],
    // The fractional part starts far past the digits: no 10^(2·10⁶) is built.
    ['1e-2000000', '0', '1', '0', '0'],
    ['-3e-2000000', '-1', '0', '0', '0'],
    [
      '123456789012345678901234567890.5',
      '123456789012345678901234567890',
      '123456789012345678901234567891',
      '123456789012345678901234567891',
      '123456789012345678901234567890',
    ],
    ['1e2000000', '1e+2000000', '1e+2000000', '1e+2000000', '1e+2000000'],
    ['-17', '-17', '-17', '-17', '-17'],
    ['0', '0', '0', '0', '0'],
  ];

  test.each(ROUNDING)(
    '%s: floor %s, ceil %s, round %s, trunc %s, without the static',
    (v, floor, ceil, round, trunc) => {
      const x = bd(v);
      withoutStatic(() => {
        expect(x.floor().eq(bd(floor))).toBe(true);
        expect(x.ceil().eq(bd(ceil))).toBe(true);
        expect(x.round().eq(bd(round))).toBe(true);
        expect(x.trunc().eq(bd(trunc))).toBe(true);
      });
    }
  );

  test('NaN and infinities are kept', () => {
    withoutStatic(() => {
      for (const m of ['floor', 'ceil', 'round', 'trunc'] as const) {
        expect(BigDecimal.NAN[m]().isNaN()).toBe(true);
        expect(
          BigDecimal.POSITIVE_INFINITY[m]().eq(BigDecimal.POSITIVE_INFINITY)
        ).toBe(true);
        expect(
          BigDecimal.NEGATIVE_INFINITY[m]().eq(BigDecimal.NEGATIVE_INFINITY)
        ).toBe(true);
      }
    });
  });

  // [dividend, divisor, remainder]: the sign of the dividend.
  const MOD: [string, string, string][] = [
    ['7.5', '2', '1.5'],
    ['-7.5', '2', '-1.5'],
    ['7.5', '-2', '1.5'],
    ['1e60', '3', '1'],
    ['1e-20', '3', '1e-20'],
    ['5.5', '0.0003', '0.0001'],
    ['12345678901234567890', '1e-15', '0'],
    ['0', '7', '0'],
  ];

  test.each(MOD)('%s mod %s is %s, without the static', (a, b, r) => {
    expect(withoutStatic(() => bd(a).mod(bd(b))).eq(bd(r))).toBe(true);
  });
});
