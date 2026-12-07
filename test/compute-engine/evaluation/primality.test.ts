import { ComputeEngine } from '../../../src/compute-engine';

const ce = new ComputeEngine();

// ψ₁₂ = 399165290221 × 798330580441, the smallest strong pseudoprime to the
// bases 2, 3, 5, …, 37, and ψ₁₃ = 1287836182261 × 2575672364521, the
// smallest to the bases 2, 3, 5, …, 41.
const PSI_12 = 318665857834031151167461n;
const PSI_13 = 3317044064679887385961981n;

const isPrimeExpr = (n: bigint) =>
  ce.box(['IsPrime', { num: n.toString() }]).evaluate().json;

describe('IsPrime and PrimeFactors of ψ₁₂ (CE-2028)', () => {
  test('IsPrime is False', () => {
    expect(isPrimeExpr(PSI_12)).toEqual('False');
    expect(isPrimeExpr(PSI_13)).toEqual('False');
  });

  test('PrimeFactors gives the two prime factors', () => {
    expect(
      ce.box(['PrimeFactors', { num: PSI_12.toString() }]).evaluate().json
    ).toEqual(['List', 399165290221, 798330580441]);
  });
});
