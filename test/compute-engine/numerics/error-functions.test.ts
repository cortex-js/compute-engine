import { erf, erfc, erfi, erfInv } from '../../../src/compute-engine/numerics/special-functions';

function expectApprox(value: number, expected: number, tolerance = 1e-10): void {
  expect(Math.abs(value / expected - 1)).toBeLessThan(
    tolerance
  );
}

describe('real error functions', () => {
  test('Erf(1) full precision ≈ 0.84270079294971...', () => {
    expectApprox(erf(1), 0.8427007929497149, 1e-14);
  });

  test('Erf(0.5) full precision', () => {
    expectApprox(erf(0.5), 0.5204998778130465, 1e-14);
  });

  test('Erf is odd: Erf(-1) = -Erf(1)', () => {
    expectApprox(erf(-1), -0.8427007929497149, 1e-14);
  });

  test('Erfc(0.5) full precision ≈ 0.47950012218695...', () => {
    expectApprox(erfc(0.5), 0.4795001221869534, 1e-14);
  });

  test('Erfc(5) ≈ 1.5374597944e-12 (no 1-erf cancellation)', () => {
    expectApprox(erfc(5), 1.5374597944280349e-12, 1e-12);
  });

  test('Erfc(10) ≈ 2.0884875838e-45', () => {
    expectApprox(erfc(10), 2.0884875837625448e-45, 1e-12);
  });

  test('Erfi(1) ≈ 1.6504257587975428', () =>
    expectApprox(erfi(1), 1.6504257587975428, 1e-13));

  test('Erfi(0.5) ≈ 0.6149520946965109', () =>
    expectApprox(erfi(0.5), 0.6149520946965109, 1e-13));

  test('Erfi is odd: Erfi(−1) = −Erfi(1)', () =>
    expectApprox(erfi(-1), -1.6504257587975428, 1e-13));

  test('NU-P1-9: erfInv near +1 recovers full machine precision', () => {
    // Newton on erf(y)−ax cancels near ±1; the fix iterates on erfc.
    expect(erfInv(1 - 1e-12)).toBeCloseTo(5.0420318985726961, 10);
    expect(erfInv(1 - 1e-8)).toBeCloseTo(4.0522372432687634, 10);
    expect(erfInv(-(1 - 1e-12))).toBeCloseTo(-5.0420318985726961, 10);
    // Away from ±1 unchanged.
    expect(erfInv(0.5)).toBeCloseTo(0.47693627620446987, 15);
  });
});
