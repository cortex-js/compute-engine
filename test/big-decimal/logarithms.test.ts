import { BigDecimal } from '../../src/big-decimal';

/** Number of leading significant digits on which two numeric strings agree. */
function digitsAgree(got: string, ref: string): number {
  const norm = (s: string) => {
    // strip sign, decimal point, exponent, leading zeros
    let t = s.replace(/^-/, '').replace(/[eE][+-]?\d+$/, '').replace('.', '');
    t = t.replace(/^0+/, '');
    return t;
  };
  const g = norm(got);
  const r = norm(ref);
  let i = 0;
  while (i < g.length && i < r.length && g[i] === r[i]) i++;
  return i;
}

describe('decimal logarithm accuracy', () => {
  test('BigDecimal.log accuracy: log10(3) to ≥ P−1 digits at P = 120', () => {
    // mpmath dps=120: log(3, 10)
    const REF =
      '0.477121254719662437295027903255115309200128864190695864829865640305229152783661123042968355647616301510464692768252045894';
    const saved = BigDecimal.precision;
    BigDecimal.precision = 120;
    try {
      const got = new BigDecimal(3).log(10).toString();
      expect(digitsAgree(got, REF)).toBeGreaterThanOrEqual(119);
    } finally {
      BigDecimal.precision = saved;
    }
  });

  test('BigDecimal.log accuracy: log2(10) to ≥ P−1 digits at P = 60', () => {
    // mpmath dps=60: log(10, 2)
    const REF =
      '3.32192809488736234787031942948939017586483139302458061205476';
    const saved = BigDecimal.precision;
    BigDecimal.precision = 60;
    try {
      const got = new BigDecimal(10).log(2).toString();
      expect(digitsAgree(got, REF)).toBeGreaterThanOrEqual(59);
    } finally {
      BigDecimal.precision = saved;
    }
  });

  test('BigDecimal.log special values are preserved', () => {
    const saved = BigDecimal.precision;
    BigDecimal.precision = 50;
    try {
      expect(new BigDecimal(0).log(10).isFinite()).toBe(false); // -Infinity
      expect(new BigDecimal(-3).log(10).isNaN()).toBe(true);
      expect(new BigDecimal(1).log(10).isZero()).toBe(true);
    } finally {
      BigDecimal.precision = saved;
    }
  });
});
