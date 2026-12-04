import { Complex } from 'complex.js';
import { BigDecimal } from '../../../src/big-decimal';
import { ComputeEngine } from '../../../src/compute-engine';
import { gamma as gammaComplex } from '../../../src/compute-engine/numerics/numeric-complex';
import {
  gamma,
  bigGamma,
  computeBernoulliEven,
  gammaln,
} from '../../../src/compute-engine/numerics/special-functions';

describe('real Gamma kernel accuracy and range', () => {
  test('machine Γ(n) is bit-exact at integer arguments (= (n-1)!)', () => {
    // Regression: the Lanczos factor Γ(1) ≈ 1 - 3e-16 used to poison the
    // otherwise-exact integer product (Γ(5) returned 23.999999999999993).
    let factorial = 1;
    for (let n = 1; n <= 19; n++) {
      expect(gamma(n)).toBe(factorial);
      factorial *= n;
    }
  });

  test('machine Γ(z) near a negative integer and past the reflection overflow', () => {
    const cases: [number, number][] = [
      [-1.000001, 999999.57729934337931],
      [-0.999999, -1000000.4227569912748],
      [-2.0000001, -4999999.5467908204879],
      [-3.0001, 1666.4573519137095329],
      [-10.000000001, -275.57316879075266264],
      [-170.9999, -8.0620470501669080858e-306],
      [-171.0001, 8.0537561394733231167e-306],
    ];
    for (const [z, expected] of cases)
      expect(Math.abs(gamma(z) / expected - 1)).toBeLessThan(1e-12);
  });

  test('Γ(z) keeps full relative accuracy for large positive reals', () => {
    const cases: Array<[number, number]> = [
      [40.5, 1.2860502482549915e47],
      [46.5, 8.091157444918836e56],
      [80.5, 7.989215727687125e117],
      [140.5, 1.1367323214599712e240],
      [170.5, 5.56209241456e305],
    ];
    for (const [z, expected] of cases) {
      const actual = gamma(z);
      expect(Math.abs(actual / expected - 1)).toBeLessThan(5e-15);
    }
  });
});

describe('bigGamma past the exponent range (CE-180.3)', () => {
  test('a result smaller than the smallest number is NaN, not 0', () => {
    const v = bigGamma({}, new BigDecimal('-1000000000000000.5'), 21);
    expect(v.isNaN()).toBe(true);
    // Just inside the range, the value is still computed.
    const w = bigGamma({}, new BigDecimal('-100000000000000.5'), 21);
    expect(w.isNaN()).toBe(false);
    expect(w.isZero()).toBe(false);
  });
});

describe('complex gamma at a large argument (CE-192)', () => {
  // Reference values from mpmath at 30 digits.
  test.each([
    [54.731, 0, 7.8797874499767954e70, 0],
    [120.3, 0.5, -1.7139346435729035e197, 1.5924680903037904e197],
    [80.5, 0.25, 3.654391175236337e117, 7.100925854972333e117],
  ])('Γ(%p + %pi) has a small relative error', (re, im, er, ei) => {
    const g = gammaComplex(new Complex(re, im));
    const err = Math.hypot(g.re - er, g.im - ei) / Math.hypot(er, ei);
    // On the real axis the error was 1.9e-14 before the argument was shifted
    // down; with the shift it is 7e-15.
    expect(err).toBeLessThan(im === 0 ? 1e-14 : 3e-14);
  });
});

/** |got − ref| in units of ulp(ref) for doubles. */
function ulpsOf(got: number, ref: number): number {
  if (got === ref) return 0;
  return Math.abs(got - ref) / (Math.abs(ref) * (Number.EPSILON / 2));
}

describe('machine log Gamma accuracy', () => {
  // mpmath dps=25: loggamma(z)
  const REFS: [number, number][] = [
    [1.5, -0.1207822376352452223455184],
    [10, 12.80182748008146961120772],
    [50, 144.5657439463448860089184],
    [100, 359.134205369575398776044],
    [170, 701.4372638087370853464547],
    [300, 1409.202067470411787487377],
  ];

  test.each(REFS)('gammaln(%p) within 4 ulp or 3e-16 absolute', (z, ref) => {
    // 4 ulp matches the nightly MACHINE_ULP bar for the Wave-3 kernels
    // (observed: ≤3.75 ulp ≈ 15.7 digits; was ~10.5 digits). The
    // absolute-error alternative covers small z where ln Γ ≈ 0 and the
    // relative ulp metric inflates (ln Γ has zeros at z = 1, 2); an absolute
    // error ≤ 3e-16 in ln Γ means exp(gammaln) — the downstream consumer —
    // is correct to ~2.7 ulp.
    const got = gammaln(z);
    const okUlp = ulpsOf(got, ref) <= 4;
    const okAbs = Math.abs(got - ref) <= 3e-16;
    expect(okUlp || okAbs).toBe(true);
  });

  test('gammaln(1) and gammaln(2) are exactly 0', () => {
    expect(gammaln(1)).toBe(0);
    expect(gammaln(2)).toBe(0);
  });

  test('gamma(150.5) via exp(gammaln) to ≥ 12.5 digits', () => {
    // mpmath dps=25: gamma(150.5) = 4.661072627097377918444637e+261
    // (was ~10.5 digits with the 3-term Stirling gammaln)
    const REF = 4.661072627097377918444637e261;
    expect(Math.abs(gamma(150.5) / REF - 1)).toBeLessThan(3e-13);
  });

});

// ---------- Helpers ----------

/**
 * Extract the significant digit string from a numeric string.
 * Strips sign, decimal point, leading zeros. Preserves trailing zeros.
 */
function sigDigits(s: string): string {
  if (s.startsWith('-') || s.startsWith('+')) s = s.slice(1);
  const eIdx = s.search(/[eE]/);
  if (eIdx !== -1) s = s.slice(0, eIdx);
  s = s.replace('.', '');
  s = s.replace(/^0+/, '');
  return s;
}

/**
 * Count matching significant digits between two numeric strings.
 * Returns the number of leading digits that agree.
 */
function matchingDigits(a: string, b: string): number {
  const da = sigDigits(a);
  const db = sigDigits(b);
  const len = Math.min(da.length, db.length);
  for (let i = 0; i < len; i++) {
    if (da[i] !== db[i]) return i;
  }
  return len;
}

/**
 * Compute factorial as a BigDecimal string.
 */
function factorial(n: number): string {
  let result = 1n;
  for (let i = 2; i <= n; i++) result *= BigInt(i);
  return result.toString();
}

// ================================================================
// Gamma — compare against known exact values
// ================================================================

describe('Precision: Gamma (vs exact values)', () => {
  let savedPrecision: number;

  beforeEach(() => {
    savedPrecision = BigDecimal.precision;
  });

  afterEach(() => {
    BigDecimal.precision = savedPrecision;
  });

  function gammaReport(
    label: string,
    z: string,
    refFn: (prec: number) => string
  ): string {
    const lines: string[] = [label];
    for (const prec of [50, 100]) {
      BigDecimal.precision = prec;
      const ce = new ComputeEngine();
      ce.precision = prec;
      const result: BigDecimal = bigGamma(ce, new BigDecimal(z), ce.precision);
      const resultStr = result.toString();
      const ref = refFn(prec);
      const digits = matchingDigits(resultStr, ref);
      lines.push(
        `  prec=${prec}: ${digits} matching digits — got ${resultStr.slice(
          0,
          50
        )}${resultStr.length > 50 ? '...' : ''}`
      );
    }
    return lines.join('\n');
  }

  // Gamma(n) = (n-1)! for positive integers

  test('Gamma(1) = 1', () => {
    expect(gammaReport('Gamma(1) = 0! = 1', '1', () => '1'))
      .toMatchInlineSnapshot(`
      "Gamma(1) = 0! = 1
        prec=50: 1 matching digits — got 1
        prec=100: 1 matching digits — got 1"
    `);
  });

  test('Gamma(2) = 1', () => {
    expect(gammaReport('Gamma(2) = 1! = 1', '2', () => '1'))
      .toMatchInlineSnapshot(`
      "Gamma(2) = 1! = 1
        prec=50: 1 matching digits — got 1
        prec=100: 1 matching digits — got 1"
    `);
  });

  test('Gamma(3) = 2', () => {
    expect(gammaReport('Gamma(3) = 2! = 2', '3', () => '2'))
      .toMatchInlineSnapshot(`
      "Gamma(3) = 2! = 2
        prec=50: 1 matching digits — got 2
        prec=100: 1 matching digits — got 2"
    `);
  });

  test('Gamma(5) = 24', () => {
    expect(gammaReport('Gamma(5) = 4! = 24', '5', () => '24'))
      .toMatchInlineSnapshot(`
      "Gamma(5) = 4! = 24
        prec=50: 2 matching digits — got 24
        prec=100: 2 matching digits — got 24"
    `);
  });

  test('Gamma(10) = 362880', () => {
    expect(gammaReport('Gamma(10) = 9! = 362880', '10', () => '362880'))
      .toMatchInlineSnapshot(`
      "Gamma(10) = 9! = 362880
        prec=50: 6 matching digits — got 362880
        prec=100: 6 matching digits — got 362880"
    `);
  });

  test('Gamma(15) = 14!', () => {
    expect(gammaReport('Gamma(15) = 14!', '15', () => factorial(14)))
      .toMatchInlineSnapshot(`
      "Gamma(15) = 14!
        prec=50: 11 matching digits — got 87178291200
        prec=100: 11 matching digits — got 87178291200"
    `);
  });

  test('Gamma(20) = 19!', () => {
    expect(gammaReport('Gamma(20) = 19!', '20', () => factorial(19)))
      .toMatchInlineSnapshot(`
      "Gamma(20) = 19!
        prec=50: 18 matching digits — got 121645100408832000
        prec=100: 18 matching digits — got 121645100408832000"
    `);
  });

  // Gamma(1/2) = sqrt(pi)
  test('Gamma(1/2) = sqrt(pi)', () => {
    expect(
      gammaReport('Gamma(1/2) = sqrt(pi)', '0.5', (prec) => {
        BigDecimal.precision = prec + 50;
        const ref = BigDecimal.PI.sqrt().toString();
        BigDecimal.precision = prec;
        return ref;
      })
    ).toMatchInlineSnapshot(`
      "Gamma(1/2) = sqrt(pi)
        prec=50: 49 matching digits — got 1.772453850905516027298167483341145182797549456122...
        prec=100: 100 matching digits — got 1.772453850905516027298167483341145182797549456122..."
    `);
  });

  // Gamma(3/2) = sqrt(pi)/2
  test('Gamma(3/2) = sqrt(pi)/2', () => {
    expect(
      gammaReport('Gamma(3/2) = sqrt(pi)/2', '1.5', (prec) => {
        BigDecimal.precision = prec + 50;
        const ref = BigDecimal.PI.sqrt().div(BigDecimal.TWO).toString();
        BigDecimal.precision = prec;
        return ref;
      })
    ).toMatchInlineSnapshot(`
      "Gamma(3/2) = sqrt(pi)/2
        prec=50: 50 matching digits — got 0.886226925452758013649083741670572591398774728061...
        prec=100: 100 matching digits — got 0.886226925452758013649083741670572591398774728061..."
    `);
  });

  test('Gamma precision scales with BigDecimal.precision', () => {
    // Integer Gamma is exact, and the half-integer approximation should
    // retain well over machine precision.
    const prec = 500;
    BigDecimal.precision = prec;
    const ce = new ComputeEngine();
    ce.precision = prec;

    // Integer: Gamma(10) = 9! = 362880 (exact)
    const g10: BigDecimal = bigGamma(ce, new BigDecimal('10'), ce.precision);
    expect(g10.toString()).toBe('362880');

    // Half-integer: Gamma(1/2) = sqrt(pi)
    BigDecimal.precision = prec + 50;
    const sqrtPiRef = BigDecimal.PI.sqrt().toString();
    BigDecimal.precision = prec;
    const g05: BigDecimal = bigGamma(ce, new BigDecimal('0.5'), ce.precision);
    const digits05 = matchingDigits(g05.toString(), sqrtPiRef);
    expect(digits05).toBeGreaterThan(100);
  });
});

// ================================================================
// Bernoulli number computation
// ================================================================

describe('Bernoulli number computation', () => {
  test('first 5 Bernoulli numbers are exact', () => {
    const bernoulli = computeBernoulliEven(5);
    // B_2 = 1/6
    expect(bernoulli[0][0]).toBe(1n);
    expect(bernoulli[0][1]).toBe(6n);
    // B_4 = -1/30
    expect(bernoulli[1][0]).toBe(-1n);
    expect(bernoulli[1][1]).toBe(30n);
    // B_6 = 1/42
    expect(bernoulli[2][0]).toBe(1n);
    expect(bernoulli[2][1]).toBe(42n);
    // B_8 = -1/30
    expect(bernoulli[3][0]).toBe(-1n);
    expect(bernoulli[3][1]).toBe(30n);
    // B_10 = 5/66
    expect(bernoulli[4][0]).toBe(5n);
    expect(bernoulli[4][1]).toBe(66n);
  });

  test('can compute 200 Bernoulli numbers without error', () => {
    const bernoulli = computeBernoulliEven(200);
    expect(bernoulli.length).toBe(200);
    // All denominators should be positive
    for (const [_num, den] of bernoulli) {
      expect(den > 0n).toBe(true);
    }
  });
});
