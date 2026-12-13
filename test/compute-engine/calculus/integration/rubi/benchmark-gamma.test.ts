import {
  ComputeEngine,
  type Expression,
} from '../../../../../src/compute-engine.js';
import { loadIntegrationRules } from '../../../../../src/integration-rules.js';
import { simplifyAntiderivative } from '../../../../../src/identities.js';
import { runProblem } from '../../../../../scripts/rubi/benchmark.js';
import { parseWL } from '../../../../../scripts/rubi/wl-parser.js';

// Allow the verifier to enforce its own eight-second budget first.
jest.setTimeout(15_000);

function verify(source: string, postprocess?: (p: Expression) => Expression) {
  const ce = new ComputeEngine();
  loadIntegrationRules(ce, { postprocess });
  return runProblem(
    {
      file: '8 Special functions/8.6 Gamma functions.m',
      index: 1,
      source,
      integrand: parseWL(source),
      variable: 'x',
      steps: 1,
      antiderivative: 0,
      alternates: [],
    },
    5,
    { ce }
  );
}

describe('Rubi gamma moment verification', () => {
  test('recovers the derivative after cancellation on the ordinary grid', () => {
    const result = verify('Gamma[0,a*x]*x^100');
    expect(result.outcome).toBe('solved-correct');
    expect(result.cancellations).toBeGreaterThanOrEqual(160);
    expect(result.detail).toContain(
      'scaled gamma verification: passes=8 fails=0'
    );
  });

  test('rejects a primitive with a 1% error at the same scale', () => {
    const result = verify('Gamma[0,a*x]*x^100', (p) => p.mul(1.01));
    expect(result.outcome).toBe('solved-wrong');
    expect(result.detail).toContain(
      'scaled gamma verification: passes=0 fails=8'
    );
  });

  test('withholds a verdict for an extra term invisible at large x', () => {
    const result = verify('Gamma[0,a*x]*x^100', (p) =>
      p.add(p.engine.symbol('x').pow(50))
    );
    expect(result.outcome).toBe('inconclusive');
    expect(result.detail).toContain(
      'primitive differs from the moment formula'
    );
    expect(result.detail).toContain(
      'scaled gamma verification: passes=8 fails=0'
    );
  });

  test('accepts the half-order identity after Fungrim postprocessing', () => {
    const result = verify('Gamma[1/2,a*x]*x^100', simplifyAntiderivative);
    expect(result.result).toContain('Erfc');
    expect(result.outcome).toBe('solved-correct');
    expect(result.detail).toContain('scaled gamma verification');
  });

  test('keeps ordinary verification for smaller moments', () => {
    const result = verify('Gamma[0,a*x]*x^2');
    expect(result.outcome).toBe('solved-correct');
    expect(result.detail).toBeUndefined();
  });
});
