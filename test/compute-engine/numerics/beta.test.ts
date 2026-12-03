import { BigDecimal } from '../../../src/big-decimal';
import { ComputeEngine } from '../../../src/compute-engine';
import { beta, bigBeta } from '../../../src/compute-engine/numerics/special-functions';

describe('Beta at a pole of Gamma(a + b)', () => {
  test('the double and bignum kernels', () => {
    expect(beta(-0.5, -0.5)).toBe(0);
    expect(beta(-2.5, 0.5)).toBe(0);
    // The doubles nearest -2.3 and 0.3 do not sum to -2: no pole.
    expect(beta(-2.3, 0.3)).toBeCloseTo(-1.9225e-15, 18);
    expect(beta(-2.3, 0.3)).not.toBe(0);
    // The doubles nearest -0.1 and -1.9 have a rounded sum of -2 and an
    // exact sum of -2 + e: B is about Γ(a)Γ(b)·2!·e, not NaN. The value is
    // that of a 60-digit bigBeta of the two doubles.
    expect(beta(-0.1, -1.9)).toBeCloseTo(-9.900859259768432e-15, 27);
    expect(beta(-1.3, 0.3)).toBeCloseTo(5.527234051434306e-16, 28);
    // B(-n, m) = (-1)^m B(m, n - m + 1) for an integer pair.
    expect(beta(-3, 2)).toBeCloseTo(1 / 6, 15);
    expect(beta(2, -3)).toBeCloseTo(1 / 6, 15);
    expect(beta(3, -3)).toBeCloseTo(-1 / 3, 15);
    expect(beta(-1, 1)).toBe(-1);
    // A large n does not lose n - m + 1 to rounding.
    expect(beta(-1e20, 1)).toBe(-1e-20);
    expect(beta(2, -1e20)).toBeCloseTo(1e-40, 50);
    // Above m = 100 the reflection: B(-200, 150) = B(150, 51).
    expect(beta(-200, 150) / beta(150, 51)).toBeCloseTo(1, 12);
    // Above k = 170 the near-pole value is NaN, not an overflow.
    expect(beta(-0.1, -171.9)).toBeNaN();
    // A pole of B (n < m, or both non-positive) stays NaN.
    expect(beta(-1, 2)).toBeNaN();
    expect(beta(0, 2)).toBeNaN();
    expect(beta(-1, -1)).toBeNaN();
    const big = new ComputeEngine();
    const bd = (x: number) => new BigDecimal(x);
    expect(bigBeta(big, bd(-0.5), bd(-0.5), big.precision).isZero()).toBe(true);
    expect(bigBeta(big, bd(-3), bd(2), big.precision).toNumber()).toBeCloseTo(
      1 / 6,
      15
    );
    expect(bigBeta(big, bd(3), bd(-3), big.precision).toNumber()).toBeCloseTo(
      -1 / 3,
      15
    );
    expect(bigBeta(big, bd(-1), bd(2), big.precision).isNaN()).toBe(true);
  });
});

test('beta(150, 200) to ≥ 12.5 digits', () => {
    // mpmath dps=25: beta(150, 200) = 4.253580186797090752440168e-105
    const REF = 4.253580186797090752440168e-105;
    expect(Math.abs(beta(150, 200) / REF - 1)).toBeLessThan(3e-13);
  });
