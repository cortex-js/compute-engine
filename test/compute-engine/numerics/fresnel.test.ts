import { fresnelC, fresnelS } from '../../../src/compute-engine/numerics/special-functions';

describe('machine Fresnel asymptotic accuracy', () => {
  // mpmath dps=45 (the phase x²·π/2 needs ~2·log10(x) extra digits, so
  // dps=25 references are themselves phase-corrupted for x ≳ 1e12).
  // [x, S(x), C(x)]
  const REFS: [number, number, number][] = [
    [36973, 0.4999999999999979953148, 0.5000086092523242309434],
    [36974, 0.4999913909805218859017, 0.4999999999999979954775], // old cutoff
    [36975, 0.4999999999999979956401, 0.5000086087866445920398],
    [50000, 0.4999936338022763241866, 0.4999999999999991894305],
    // non-integer x — mpmath evaluated at the exact double mp.mpf(123456.789)
    [123456.789, 0.500002463708250178695, 0.4999992398522263644764],
    [1e6, 0.4999996816901138162093, 0.4999999999999999998987],
    [1e10, 0.4999999999681690113816, 0.5],
    [33554432.5, 0.4999999912357334953824, 0.5000000036302780504648],
    [1e15, 0.4999999999999996816901, 0.5],
  ];

  test.each(REFS)('fresnelS/C(%p) within 2 ulp of 1/2', (x, s, c) => {
    // Was a hard 0.5 for every x ≥ 36974 (8.6e-6 cliff), and the naive
    // phase πx²/2 lost accuracy from x ≈ 1e5 up.
    expect(Math.abs(fresnelS(x) - s)).toBeLessThanOrEqual(2.3e-16);
    expect(Math.abs(fresnelC(x) - c)).toBeLessThanOrEqual(2.3e-16);
  });

  test('oddness and limits preserved', () => {
    expect(fresnelS(-50000)).toBe(-fresnelS(50000));
    expect(fresnelC(-50000)).toBe(-fresnelC(50000));
    expect(fresnelS(Infinity)).toBe(0.5);
    expect(fresnelC(-Infinity)).toBe(-0.5);
    expect(fresnelS(NaN)).toBeNaN();
    // Beyond the cutoff, the correction is below half an ulp of 1/2.
    expect(fresnelS(7e15)).toBe(0.5);
    expect(fresnelC(1e300)).toBe(0.5);
  });
});
