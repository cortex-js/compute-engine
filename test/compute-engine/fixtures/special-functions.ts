import type { Expression } from '../../../src/compute-engine';

export function expectApprox(
  expr: Expression,
  expected: number,
  tolerance = 1e-10
): void {
  const value = expr.N().re;
  if (!Number.isFinite(expected)) expect(value).toBe(expected);
  else
    expect(Math.abs(value - expected)).toBeLessThan(
      Math.abs(expected) * tolerance + tolerance
    );
}

// mpmath at the exact inputs 1/2 and 1/4, rounded to doubles.
export const errorFunctionListCases = [
  ['Erf', 0.5204998778130465, 0.27632639016823693],
  ['Erfc', 0.47950012218695346, 0.7236736098317631],
  ['Erfi', 0.614952094696511, 0.288083619794972],
  ['ErfInv', 0.47693627620446987, 0.2253120550121781],
] as const;
