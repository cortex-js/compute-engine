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

describe('logarithm and fractional power rounding', () => {
  const ce = new ComputeEngine({ precision: 50 });

  test('log10 of an exact power of ten is exact: Log(1e-7) = -7', () => {
    // Was -6.999…97 (3 ulp short) before guard digits were added to
    // BigDecimal.prototype.log.
    const v = ce.box(['Log', ['Rational', 1, 10000000]]).N();
    expect(v.toString()).toEqual('-7');
  });

  test('log2 of an exact power of two is exact: Log(8, 2) = 3', () => {
    expect(ce.box(['Log', 8, 2]).N().toString()).toEqual('3');
  });

  test('Power(2, -1/2) at precision 50 is correctly rounded', () => {
    // mpmath dps=60: sqrt(2)/2 =
    // 0.70710678118654752440084436210484903928483593768847403658834
    // Rounded to 50 significant digits the tail is …8847 (next digits 40…).
    // Was …8845 (2.35 ulp) before ExactNumericValue.bignumRe guard digits.
    const v = ce.box(['Power', 2, ['Rational', -1, 2]]).N();
    expect(v.toString()).toEqual(
      '0.70710678118654752440084436210484903928483593768847'
    );
  });

});

describe('rounding a product with an exact radical', () => {
  afterAll(() => {
    BigDecimal.precision = savedPrecision;
  });

  // mpmath dps=110: 7/3*sqrt(3)
  const REF110 =
    '4.0414518843273803515640414635137021895332122588908881321302162853878437061205334198560077691002466765764609966';

  test('(7/3)√3 through the public .N() surface at precision 100', () => {
    const ce = new ComputeEngine();
    ce.precision = 100;
    try {
      const s = ce
        .box(['Multiply', ['Rational', 7, 3], ['Sqrt', 3]])
        .N()
        .toString();
      expect(digitsAgree(s, REF110)).toBeGreaterThanOrEqual(99);
    } finally {
      BigDecimal.precision = savedPrecision;
    }
  });

  test('(7/3)√3 at precision 60 (second precision point)', () => {
    // mpmath dps=60: 4.04145188432738035156404146351370218953321225889088813213022
    const ce = new ComputeEngine();
    ce.precision = 60;
    try {
      const s = ce
        .box(['Multiply', ['Rational', 7, 3], ['Sqrt', 3]])
        .N()
        .toString();
      expect(digitsAgree(s, REF110)).toBeGreaterThanOrEqual(59);
    } finally {
      BigDecimal.precision = savedPrecision;
    }
  });
});

describe('integer powers stay exact', () => {
  // Was: 2^100.evaluate() returned a *rounded* 21-digit BigNumericValue.
  // Fixed by the exact-integer-power work (WP-2.16); locked here since the
  // round-trip review filed it. 2^100 is a power of two, so its float .json
  // is exactly representable (lossless per the serialization contract).
  test('2^100 evaluates to the exact 31-digit integer', () => {
    const ce = new ComputeEngine();
    const exact = (2n ** 100n).toString();
    expect(ce.parse('2^{100}').evaluate().toString()).toBe(exact);
    expect(ce.box(['Power', 2, 100]).evaluate().toString()).toBe(exact);
  });
});

describe('machine evaluation chooses a logarithm by base', () => {
  test('Log(x, 2) and Log(x, 10) agree with Math.log2 / Math.log10 at every sample', () => {
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    const samples = [1.001, 2, 4, 8, 1024];
    if (process.env.CE_NIGHTLY === '1')
      for (let x = 1.001; x < 1000; x *= 1.0137) samples.push(x);
    for (const x of samples) {
      expect(machine.box(['Log', x, 2]).N().re).toBe(Math.log2(x));
      expect(machine.box(['Log', x, 10]).N().re).toBe(Math.log10(x));
    }
    expect(machine.box(['Log', 0, 2]).N().re).toBe(-Infinity);
  });
});
