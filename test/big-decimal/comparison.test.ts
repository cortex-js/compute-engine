import { BigDecimal } from '../../src/big-decimal';

// ================================================================
// cmp()
// ================================================================

describe('cmp()', () => {
  test.each([
    ['0', -0, 0],
    ['-1', 0, -1],
    ['1', 0, 1],
    ['0', -1, 1],
    ['0', 1, -1],
    ['-1', 1, -1],
    ['1', -1, 1],
    ['1', Infinity, -1],
    ['-1', -Infinity, 1],
    ['Infinity', Infinity, 0],
    ['-Infinity', -Infinity, 0],
    ['Infinity', -Infinity, 1],
    ['-Infinity', Infinity, -1],
    ['Infinity', 1, 1],
    ['-Infinity', -1, -1],
    ['NaN', 1, NaN],
    ['1', NaN, NaN],
  ])('compares %s with the number %s', (value, other, expected) => {
    expect(new BigDecimal(value).cmp(other)).toBe(expected);
  });

  test('equal values', () => {
    expect(new BigDecimal('5').cmp(new BigDecimal('5'))).toBe(0);
    expect(new BigDecimal('3.14').cmp(new BigDecimal('3.14'))).toBe(0);
    expect(new BigDecimal('0').cmp(new BigDecimal('0'))).toBe(0);
    expect(new BigDecimal('-7').cmp(new BigDecimal('-7'))).toBe(0);
  });

  test('less than', () => {
    expect(new BigDecimal('1').cmp(new BigDecimal('2'))).toBe(-1);
    expect(new BigDecimal('-5').cmp(new BigDecimal('5'))).toBe(-1);
    expect(new BigDecimal('-10').cmp(new BigDecimal('-1'))).toBe(-1);
    expect(new BigDecimal('0').cmp(new BigDecimal('1'))).toBe(-1);
  });

  test('greater than', () => {
    expect(new BigDecimal('2').cmp(new BigDecimal('1'))).toBe(1);
    expect(new BigDecimal('5').cmp(new BigDecimal('-5'))).toBe(1);
    expect(new BigDecimal('-1').cmp(new BigDecimal('-10'))).toBe(1);
    expect(new BigDecimal('1').cmp(new BigDecimal('0'))).toBe(1);
  });

  test('different exponents, same value', () => {
    // 1.5 (sig=15, exp=-1) vs 150 * 10^-2 (sig=15, exp=-1) => same
    const a = new BigDecimal('1.5');
    const b = new BigDecimal('1.50');
    expect(a.cmp(b)).toBe(0);
  });

  test('different exponents, different values', () => {
    // 1.5 vs 150
    expect(new BigDecimal('1.5').cmp(new BigDecimal('150'))).toBe(-1);
    expect(new BigDecimal('150').cmp(new BigDecimal('1.5'))).toBe(1);
  });

  test('small values with different exponents', () => {
    // 0.0015 vs 0.15
    expect(new BigDecimal('0.0015').cmp(new BigDecimal('0.15'))).toBe(-1);
    expect(new BigDecimal('0.15').cmp(new BigDecimal('0.0015'))).toBe(1);
  });

  test('NaN compared to anything returns NaN', () => {
    expect(new BigDecimal(NaN).cmp(new BigDecimal('5'))).toBeNaN();
    expect(new BigDecimal('5').cmp(new BigDecimal(NaN))).toBeNaN();
    expect(new BigDecimal(NaN).cmp(new BigDecimal(NaN))).toBeNaN();
  });

  test('infinity comparisons', () => {
    const inf = new BigDecimal(Infinity);
    const negInf = new BigDecimal(-Infinity);
    const five = new BigDecimal('5');

    expect(inf.cmp(five)).toBe(1);
    expect(five.cmp(inf)).toBe(-1);
    expect(negInf.cmp(five)).toBe(-1);
    expect(five.cmp(negInf)).toBe(1);
    expect(inf.cmp(inf)).toBe(0);
    expect(negInf.cmp(negInf)).toBe(0);
    expect(inf.cmp(negInf)).toBe(1);
    expect(negInf.cmp(inf)).toBe(-1);
  });

  test('zero comparisons', () => {
    const zero = new BigDecimal(0);
    expect(zero.cmp(new BigDecimal(0))).toBe(0);
    expect(zero.cmp(new BigDecimal('1'))).toBe(-1);
    expect(zero.cmp(new BigDecimal('-1'))).toBe(1);
  });
});

// ================================================================
// eq()
// ================================================================

describe('eq()', () => {
  test('equal values', () => {
    expect(new BigDecimal('5').eq(new BigDecimal('5'))).toBe(true);
    expect(new BigDecimal('3.14').eq(new BigDecimal('3.14'))).toBe(true);
    expect(new BigDecimal('0').eq(new BigDecimal('0'))).toBe(true);
  });

  test('unequal values', () => {
    expect(new BigDecimal('5').eq(new BigDecimal('6'))).toBe(false);
    expect(new BigDecimal('3.14').eq(new BigDecimal('3.15'))).toBe(false);
  });

  test('NaN !== NaN', () => {
    expect(new BigDecimal(NaN).eq(new BigDecimal(NaN))).toBe(false);
  });

  test('NaN !== number', () => {
    expect(new BigDecimal(NaN).eq(new BigDecimal('5'))).toBe(false);
    expect(new BigDecimal('5').eq(new BigDecimal(NaN))).toBe(false);
  });

  test('different exponents, same value', () => {
    // 1.50 and 1.5 normalize to same representation
    expect(new BigDecimal('1.50').eq(new BigDecimal('1.5'))).toBe(true);
    // 100 (sig=1, exp=2) and 100.0 (sig=1, exp=2) should be equal
    expect(new BigDecimal('100').eq(new BigDecimal('100.0'))).toBe(true);
  });

  test('accepts number argument', () => {
    expect(new BigDecimal('42').eq(42)).toBe(true);
    expect(new BigDecimal('42').eq(43)).toBe(false);
    expect(new BigDecimal('3.14').eq(3.14)).toBe(true);
    expect(new BigDecimal('0').eq(0)).toBe(true);
  });

  test('infinity equality', () => {
    expect(new BigDecimal(Infinity).eq(new BigDecimal(Infinity))).toBe(true);
    expect(new BigDecimal(-Infinity).eq(new BigDecimal(-Infinity))).toBe(true);
    expect(new BigDecimal(Infinity).eq(new BigDecimal(-Infinity))).toBe(false);
    expect(new BigDecimal(Infinity).eq(new BigDecimal('5'))).toBe(false);
  });
});

// ================================================================
// lt()
// ================================================================

describe('lt()', () => {
  test('strictly less', () => {
    expect(new BigDecimal('1').lt(new BigDecimal('2'))).toBe(true);
    expect(new BigDecimal('-5').lt(new BigDecimal('5'))).toBe(true);
    expect(new BigDecimal('0').lt(new BigDecimal('0.001'))).toBe(true);
  });

  test('not less when equal', () => {
    expect(new BigDecimal('5').lt(new BigDecimal('5'))).toBe(false);
    expect(new BigDecimal('0').lt(new BigDecimal('0'))).toBe(false);
  });

  test('not less when greater', () => {
    expect(new BigDecimal('2').lt(new BigDecimal('1'))).toBe(false);
    expect(new BigDecimal('5').lt(new BigDecimal('-5'))).toBe(false);
  });

  test('NaN comparisons return false', () => {
    expect(new BigDecimal(NaN).lt(new BigDecimal('5'))).toBe(false);
    expect(new BigDecimal('5').lt(new BigDecimal(NaN))).toBe(false);
  });

  test('accepts number argument', () => {
    expect(new BigDecimal('1').lt(2)).toBe(true);
    expect(new BigDecimal('5').lt(3)).toBe(false);
    expect(new BigDecimal('5').lt(5)).toBe(false);
  });
});

// ================================================================
// lte()
// ================================================================

describe('lte()', () => {
  test('less than', () => {
    expect(new BigDecimal('1').lte(new BigDecimal('2'))).toBe(true);
  });

  test('equal', () => {
    expect(new BigDecimal('5').lte(new BigDecimal('5'))).toBe(true);
  });

  test('not lte when greater', () => {
    expect(new BigDecimal('2').lte(new BigDecimal('1'))).toBe(false);
  });

  test('NaN comparisons return false', () => {
    expect(new BigDecimal(NaN).lte(new BigDecimal('5'))).toBe(false);
    expect(new BigDecimal('5').lte(new BigDecimal(NaN))).toBe(false);
  });

  test('accepts number argument', () => {
    expect(new BigDecimal('1').lte(2)).toBe(true);
    expect(new BigDecimal('5').lte(5)).toBe(true);
    expect(new BigDecimal('6').lte(5)).toBe(false);
  });
});

// ================================================================
// gt()
// ================================================================

describe('gt()', () => {
  test('strictly greater', () => {
    expect(new BigDecimal('2').gt(new BigDecimal('1'))).toBe(true);
    expect(new BigDecimal('5').gt(new BigDecimal('-5'))).toBe(true);
    expect(new BigDecimal('0.001').gt(new BigDecimal('0'))).toBe(true);
  });

  test('not greater when equal', () => {
    expect(new BigDecimal('5').gt(new BigDecimal('5'))).toBe(false);
  });

  test('not greater when less', () => {
    expect(new BigDecimal('1').gt(new BigDecimal('2'))).toBe(false);
  });

  test('NaN comparisons return false', () => {
    expect(new BigDecimal(NaN).gt(new BigDecimal('5'))).toBe(false);
    expect(new BigDecimal('5').gt(new BigDecimal(NaN))).toBe(false);
  });

  test('accepts number argument', () => {
    expect(new BigDecimal('5').gt(3)).toBe(true);
    expect(new BigDecimal('1').gt(2)).toBe(false);
    expect(new BigDecimal('5').gt(5)).toBe(false);
  });
});

// ================================================================
// gte()
// ================================================================

describe('gte()', () => {
  test('greater than', () => {
    expect(new BigDecimal('2').gte(new BigDecimal('1'))).toBe(true);
  });

  test('equal', () => {
    expect(new BigDecimal('5').gte(new BigDecimal('5'))).toBe(true);
  });

  test('not gte when less', () => {
    expect(new BigDecimal('1').gte(new BigDecimal('2'))).toBe(false);
  });

  test('NaN comparisons return false', () => {
    expect(new BigDecimal(NaN).gte(new BigDecimal('5'))).toBe(false);
    expect(new BigDecimal('5').gte(new BigDecimal(NaN))).toBe(false);
  });

  test('accepts number argument', () => {
    expect(new BigDecimal('5').gte(3)).toBe(true);
    expect(new BigDecimal('5').gte(5)).toBe(true);
    expect(new BigDecimal('1').gte(2)).toBe(false);
  });
});
