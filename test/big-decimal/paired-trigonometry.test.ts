import { BigDecimal } from '../../src/big-decimal';
import { sinCos } from '../../src/big-decimal/transcendentals';

describe('paired BigDecimal sine and cosine', () => {
  const precision = 50;

  test('returns exact values at zero and preserves a tiny sine', () => {
    const [sinZero, cosZero] = sinCos(BigDecimal.ZERO, precision);
    expect(sinZero.isZero()).toBe(true);
    expect(cosZero.eq(1)).toBe(true);

    const x = new BigDecimal('-1.234e-100');
    const [sin, cos] = sinCos(x, precision);
    expect(sin.eq(x)).toBe(true);
    expect(cos.eq(1)).toBe(true);
  });

  test.each([
    BigDecimal.NAN,
    BigDecimal.POSITIVE_INFINITY,
    BigDecimal.NEGATIVE_INFINITY,
  ])('returns two NaNs for %s', (x) => {
    const [sin, cos] = sinCos(x, precision);
    expect(sin.isNaN()).toBe(true);
    expect(cos.isNaN()).toBe(true);
  });

  // mpmath references evaluated at 110 decimal digits.
  test.each([
    [
      '-1.234',
      '-0.94381820937463370486175100615682758951721427207657607472209117818713999069680995',
      '0.33046510807172985740328077278992714372169201019695403486053044151525103778504817',
    ],
    [
      '1.570796326794896619231321691639751442099',
      '1',
      '-4.1530031244708951252770384609179685689550068598258732894146600892595674335884666e-40',
    ],
    [
      '3.141592653589793238462643383279502884197',
      '1.693993751058209749445923078164062862089986280348253421170679821480865e-40',
      '-1',
    ],
  ])('rounds both components to the requested precision for %s', (x, s, c) => {
    const [sin, cos] = sinCos(new BigDecimal(x), precision);
    expect(sin.eq(new BigDecimal(s).toPrecision(precision))).toBe(true);
    expect(cos.eq(new BigDecimal(c).toPrecision(precision))).toBe(true);
  });
});
