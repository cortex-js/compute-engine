import { BigDecimal } from '../../src/big-decimal';

// ROADMAP item 17 #7: directed rounding (toward −∞ / +∞) on the inexact ops
// (div, sqrt) — the enabling primitive for a future interval-arithmetic mode.

const DEFAULT_PRECISION = 50;
beforeEach(() => {
  BigDecimal.precision = DEFAULT_PRECISION;
});
afterAll(() => {
  BigDecimal.precision = DEFAULT_PRECISION;
});

type DecimalParts = Pick<BigDecimal, 'significand' | 'exponent'>;

function integerAtScale(value: DecimalParts, exponent: number): bigint {
  return value.significand * 10n ** BigInt(value.exponent - exponent);
}

function compareDecimals(left: DecimalParts, right: DecimalParts): bigint {
  const exponent = Math.min(left.exponent, right.exponent);
  return integerAtScale(left, exponent) - integerAtScale(right, exponent);
}

function significantDigits({ significand }: DecimalParts): number {
  return significand.toString().replace(/^-|0+$/g, '').length;
}

function expectTightBracket(
  lo: BigDecimal,
  hi: BigDecimal,
  precision: number,
  compareToExact: (bound: BigDecimal) => bigint
): void {
  expect(Number.isFinite(lo.exponent)).toBe(true);
  expect(Number.isFinite(hi.exponent)).toBe(true);
  expect(significantDigits(lo)).toBeLessThanOrEqual(precision);
  expect(significantDigits(hi)).toBeLessThanOrEqual(precision);

  const loComparison = compareToExact(lo);
  const hiComparison = compareToExact(hi);
  expect(loComparison).toBeLessThanOrEqual(0n);
  expect(hiComparison).toBeGreaterThanOrEqual(0n);
  if (loComparison === 0n || hiComparison === 0n) {
    expect(loComparison).toBe(0n);
    expect(hiComparison).toBe(0n);
    return;
  }

  // Adjacent nonzero endpoints share a sign. At a power-of-ten boundary
  // the gap uses the smaller magnitude's decade (e.g. 9.99 to 10).
  expect(lo.significand * hi.significand).toBeGreaterThan(0n);
  const nearZero = lo.significand > 0n ? lo : hi;
  const digits = nearZero.significand.toString().replace(/^-/, '').length;
  const unitExponent = nearZero.exponent + digits - precision;
  const commonExponent = Math.min(lo.exponent, hi.exponent, unitExponent);
  expect(integerAtScale(hi, commonExponent) - integerAtScale(lo, commonExponent))
    .toBe(10n ** BigInt(unitExponent - commonExponent));
}

describe('divToward', () => {
  test('brackets the true quotient (1 ULP apart when inexact)', () => {
    BigDecimal.precision = 10;
    const lo = new BigDecimal('1').divToward(3, 'floor');
    const hi = new BigDecimal('1').divToward(3, 'ceiling');
    expect(lo.toString()).toBe('0.3333333333');
    expect(hi.toString()).toBe('0.3333333334');
    expect(lo.lt(hi)).toBe(true);
  });

  test('floor rounds toward −∞ for negatives', () => {
    BigDecimal.precision = 10;
    const lo = new BigDecimal('-1').divToward(3, 'floor');
    const hi = new BigDecimal('-1').divToward(3, 'ceiling');
    expect(lo.toString()).toBe('-0.3333333334'); // more negative
    expect(hi.toString()).toBe('-0.3333333333');
    expect(lo.lt(hi)).toBe(true);
  });

  test('exact division: floor == ceiling == exact', () => {
    const lo = new BigDecimal('6').divToward(2, 'floor');
    const hi = new BigDecimal('6').divToward(2, 'ceiling');
    expect(lo.eq(3)).toBe(true);
    expect(hi.eq(3)).toBe(true);
  });

  test.each([
    ['22', '7', 30],
    ['1', '7', 1],
    ['355', '113', 30],
    ['1', '3', 10],
    ['-1', '3', 10],
    ['1', '-3', 10],
    ['-1', '-3', 10],
    ['15', '12', 3],
    ['14.9999999999999999999999999999', '12', 3],
    ['15.0000000000000000000000000001', '12', 3],
    ['-14.9999999999999999999999999999', '12', 3],
    ['-15.0000000000000000000000000001', '12', 3],
    ['29.9999999999999999999999999999', '3', 3],
    ['-29.9999999999999999999999999999', '3', 3],
    ['30', '3', 3],
    ['30.0000000000000000000000000001', '3', 3],
    ['1e500', '7e-500', 25],
    ['-1e-500', '7e500', 25],
    ['1', '123456789012345678901234567890123456789', 5],
  ])('%s / %s has tight bounds at precision %i', (a, b, precision) => {
    const dividend = new BigDecimal(a);
    const divisor = new BigDecimal(b);
    const lo = dividend.divToward(divisor, 'floor', precision);
    const hi = dividend.divToward(divisor, 'ceiling', precision);
    expectTightBracket(lo, hi, precision, (bound) => {
      const difference = compareDecimals(
        {
          significand: bound.significand * divisor.significand,
          exponent: bound.exponent + divisor.exponent,
        },
        dividend
      );
      return divisor.significand < 0n ? -difference : difference;
    });
  });

  test('special cases defer to div', () => {
    expect(new BigDecimal('0').divToward(5, 'floor').isZero()).toBe(true);
    expect(new BigDecimal('1').divToward(0, 'floor').isFinite()).toBe(false);
    expect(BigDecimal.NAN.divToward(1, 'ceiling').isNaN()).toBe(true);
  });
});

describe('sqrtToward', () => {
  test('brackets the true root (1 ULP apart when inexact)', () => {
    BigDecimal.precision = 10;
    const lo = new BigDecimal('2').sqrtToward('floor');
    const hi = new BigDecimal('2').sqrtToward('ceiling');
    expect(lo.toString()).toBe('1.414213562');
    expect(hi.toString()).toBe('1.414213563');
    expect(lo.lt(hi)).toBe(true);
  });

  test('perfect squares: floor == ceiling == exact', () => {
    expect(new BigDecimal('4').sqrtToward('floor').eq(2)).toBe(true);
    expect(new BigDecimal('4').sqrtToward('ceiling').eq(2)).toBe(true);
    expect(new BigDecimal('0.0625').sqrtToward('floor').eq(new BigDecimal('0.25'))).toBe(
      true
    );
  });

  test.each([
    ['2', 40],
    ['3', 1],
    ['10', 40],
    ['0.5', 40],
    ['123.456', 40],
    ['1e-20', 40],
    ['7e30', 40],
    ['1.5625', 3],
    ['1.5624999999999999999999999999', 3],
    ['1.5625000000000000000000000001', 3],
    ['99.9999999999999999999999999999', 3],
    ['100', 3],
    ['100.0000000000000000000000000001', 3],
    ['2e1000', 25],
    ['2e-1001', 25],
  ])('sqrt(%s) has tight bounds at precision %i', (value, precision) => {
    const radicand = new BigDecimal(value);
    const lo = radicand.sqrtToward('floor', precision);
    const hi = radicand.sqrtToward('ceiling', precision);
    expect(lo.significand).toBeGreaterThanOrEqual(0n);
    expect(hi.significand).toBeGreaterThanOrEqual(0n);
    expectTightBracket(lo, hi, precision, (bound) =>
      compareDecimals(
        { significand: bound.significand ** 2n, exponent: 2 * bound.exponent },
        radicand
      )
    );
  });

  test('negative → NaN, zero → 0', () => {
    expect(new BigDecimal('-1').sqrtToward('floor').isNaN()).toBe(true);
    expect(new BigDecimal('0').sqrtToward('ceiling').isZero()).toBe(true);
  });
});

describe('toPrecisionToward', () => {
  test('floor/ceiling bracket the value at 2 significant digits', () => {
    const x = new BigDecimal('1.41421356237');
    expect(x.toPrecisionToward(2, 'floor').toString()).toBe('1.4');
    expect(x.toPrecisionToward(2, 'ceiling').toString()).toBe('1.5');
  });

  test('floor rounds toward −∞ for negatives (magnitude UP)', () => {
    const x = new BigDecimal('-1.41421356237');
    expect(x.toPrecisionToward(2, 'floor').toString()).toBe('-1.5');
    expect(x.toPrecisionToward(2, 'ceiling').toString()).toBe('-1.4');
  });

  test('a value already within the digit budget is returned as is', () => {
    const x = new BigDecimal('1.4');
    expect(x.toPrecisionToward(2, 'floor')).toBe(x);
    expect(x.toPrecisionToward(2, 'ceiling')).toBe(x);
    expect(new BigDecimal('0').toPrecisionToward(2, 'ceiling').isZero()).toBe(
      true
    );
  });

  test('ceiling can carry into a new leading digit', () => {
    expect(new BigDecimal('0.997').toPrecisionToward(2, 'ceiling').toString()).toBe(
      '1'
    );
    expect(new BigDecimal('-0.997').toPrecisionToward(2, 'floor').toString()).toBe(
      '-1'
    );
  });

  test('exactly-dropped zeros do not step outward', () => {
    // The dropped digits are all zero, so both directions return the same
    // value — no spurious outward step.
    const x = new BigDecimal('1.4000000');
    expect(x.toPrecisionToward(2, 'floor').toString()).toBe('1.4');
    expect(x.toPrecisionToward(2, 'ceiling').toString()).toBe('1.4');
  });

  test('brackets across magnitudes, floor <= half-even <= ceiling', () => {
    for (const s of ['123456', '0.00123456', '9.99e40', '7.77e-40']) {
      for (const sign of ['', '-']) {
        const x = new BigDecimal(sign + s);
        const lo = x.toPrecisionToward(3, 'floor');
        const hi = x.toPrecisionToward(3, 'ceiling');
        const mid = x.toPrecision(3);
        expect(lo.lte(mid) && mid.lte(hi)).toBe(true);
        expect(lo.lte(x) && x.lte(hi)).toBe(true);
      }
    }
  });
});
