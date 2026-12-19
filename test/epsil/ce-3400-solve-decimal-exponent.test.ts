import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

// CE-3400: `solve` of an exponential equation whose coefficient of the
// unknown in the exponent is a decimal number.
function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

describe('CE-3400 SOLVE WITH A DECIMAL COEFFICIENT IN AN EXPONENT', () => {
  test('the witness: one exponential', () => {
    expect(run('solve(exp(-t / 2) == 2 / 5, t)')).toBe(
      '[4i * pi * ArbitraryInteger(1) + 2ln(5/2)]'
    );
    expect(run('solve(exp(-0.5 * t) == 2 / 5, t)')).toBe(
      '[1.83258146374831013037 + 12.5663706143591729539i * ArbitraryInteger(1)]'
    );
    expect(run('solve(exp(t) == 0.4, t)')).toBe(
      '[-0.916290731874155065184 + 2i * pi * ArbitraryInteger(1)]'
    );
  });

  test('the witness: two exponentials', () => {
    expect(run('solve(1 / 2 * exp(-t / 2) == 1 / 5 * exp(-t / 5), t)[1]')).toBe(
      '20i * pi * ArbitraryInteger(1) + 10/3 * ln(5/2)'
    );
    // 10/3 * ln(5/2) is 3.0543…, and 20π is 62.83…
    expect(run('solve(0.5 * exp(-0.5 * t) == 0.2 * exp(-0.2 * t), t)[1]')).toBe(
      '3.05430243958051688395 + 62.8318530717958647693i * ArbitraryInteger(1)'
    );
  });
});
