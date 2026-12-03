import assert from 'node:assert/strict';
import { ComputeEngine } from '../../../src/compute-engine';
import { BigDecimal } from '../../../src/big-decimal';

let savedPrecision: number;
beforeAll(() => {
  savedPrecision = BigDecimal.precision;
});
afterAll(() => {
  BigDecimal.precision = savedPrecision;
});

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

describe('exact roots of numeric values', () => {
  const ce = new ComputeEngine({ precision: 21 });

  const nv = (rational: [number, number], radical = 1) =>
    ce._numericValue({ rational, radical });

  test('64^(1/3) stays exact (was a float-lane leak)', () => {
    const r = nv([64, 1]).root(3);
    expect(r.isExact).toBe(true);
    expect(r.toString()).toEqual('4');
  });

  test('(1/64)^(1/3) stays exact: 1/4', () => {
    const r = nv([1, 64]).root(3);
    expect(r.isExact).toBe(true);
    expect(r.toString()).toEqual('1/4');
  });

  test('(27/8)^(1/3) stays exact: 3/2', () => {
    const r = nv([27, 8]).root(3);
    expect(r.isExact).toBe(true);
    expect(r.toString()).toEqual('3/2');
  });

  test('(-32)^(1/5) stays exact: -2 (real-root convention)', () => {
    const r = nv([-32, 1]).root(5);
    expect(r.isExact).toBe(true);
    expect(r.toString()).toEqual('-2');
  });

  test('non-perfect power does not falsely snap: 65^(1/3)', () => {
    // mpmath dps=25: 65**(1/3) = 4.020725758589058
    const r = nv([65, 1]).root(3);
    expect(r.re).toBeCloseTo(4.020725758589058, 13);
    expect(Number.isInteger(r.re)).toBe(false);
  });

  test('root of a radical value keeps the radical: (8√3)^(1/3)', () => {
    // Was 2 — the numerator snap dropped the √3 entirely.
    // mpmath dps=30: (8·sqrt(3))^(1/3) = 2.4018739103520054533509307747
    const r = nv([8, 1], 3).root(3);
    expect(r.re).toBeCloseTo(2.401873910352005, 14);
  });

  test('half-integer root exponent: root(2, 2.5) = 2^(2/5)', () => {
    // Was 2^(1/4) = 1.189… — the old decomposition root(⌊e⌋).sqrt()
    // computed x^(1/(2n)) instead of x^(2/(2n+1)).
    // mpmath dps=30: 2^(1/2.5) = 1.31950791077289425937400197123
    const r = nv([2, 1]).root(2.5);
    expect(r.re).toBeCloseTo(1.3195079107728942, 14);
  });

  test('half-integer root exponent stays exact when possible: root(32, 2.5)', () => {
    // 32^(1/2.5) = 32^(2/5) = (32²)^(1/5) = 1024^(1/5) = 4
    const r = nv([32, 1]).root(2.5);
    expect(r.isExact).toBe(true);
    expect(r.toString()).toEqual('4');
  });

  test('root(x, 0.5) = x²', () => {
    const r = nv([4, 1]).root(0.5);
    expect(r.toString()).toEqual('16');
  });

  test('negative root exponent: root(64, -3) = 1/4', () => {
    const r = nv([64, 1]).root(-3);
    expect(r.isExact).toBe(true);
    expect(r.toString()).toEqual('1/4');
  });
});

describe('rounding an exact numeric value with a radical', () => {
  afterAll(() => {
    BigDecimal.precision = savedPrecision;
  });

  // mpmath dps=110: 7/3*sqrt(3)
  const REF110 =
    '4.0414518843273803515640414635137021895332122588908881321302162853878437061205334198560077691002466765764609966';

  test('(7/3)√3 at precision 100: exactly ~100 digits, all correct', () => {
    const ce = new ComputeEngine();
    ce.precision = 100;
    try {
      const inner = ce._numericValue({
        rational: [7, 3],
        radical: 3,
      });
      const value = inner.bignumReAt(ce.precision);
      assert(value);
      const s = value.toString();
      const sigDigits = s.replace(/[^0-9]/g, '').replace(/^0+/, '').length;
      // Was ~199 digits with only ~103 correct.
      expect(sigDigits).toBeLessThanOrEqual(100);
      expect(digitsAgree(s, REF110)).toBeGreaterThanOrEqual(99);
    } finally {
      BigDecimal.precision = savedPrecision;
    }
  });

});
