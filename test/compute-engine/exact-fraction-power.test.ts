import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

// The power of a fraction in lowest terms is in lowest terms, so the result is
// not reduced again: the GCD of two numbers of 100,000 digits takes seconds,
// and it reads no deadline.
describe('EXACT POWER OF A FRACTION', () => {
  const ce = new ComputeEngine();
  const power = (base: any, n: number) => ce.box(['Power', base, n]).evaluate();
  const half3 = ['Rational', 3, 2];

  test.each([
    [half3, 10, '59049/1024'],
    [half3, -10, '1024/59049'],
    [['Rational', -3, 2], 3, '-27/8'],
    [['Rational', -3, 2], -3, '-8/27'],
    [['Rational', 6, 4], 2, '9/4'],
    [['Rational', 1, 2], -5, '32'],
    [['Rational', -1, 2], -5, '-32'],
  ])('%j to the power %d', (base, n, expected) => {
    expect(power(base, n).toString()).toBe(expected);
  });

  test('a power with a radical is reduced', () => {
    // (√2/2)^4 = 4/16 and (√6/2)^4 = 36/16
    expect(power(['Divide', ['Sqrt', 2], 2], 4).toString()).toBe('1/4');
    expect(power(['Divide', ['Sqrt', 6], 2], 4).toString()).toBe('9/4');
    expect(power(['Divide', ['Sqrt', 6], 2], -4).toString()).toBe('4/9');
  });

  test('a power is equal to the same number made another way', () => {
    for (const n of [3, 60, -3, -60]) {
      const m = BigInt(Math.abs(n));
      const other = ce.number(n > 0 ? [3n ** m, 2n ** m] : [2n ** m, 3n ** m]);
      expect(power(half3, n).isSame(other)).toBe(true);
      expect(power(half3, n).hash).toBe(other.hash);
    }
  });

  test('a large power takes little time', () => {
    const base = ['Rational', 100_001, 100_000];
    const start = Date.now();
    expect(power(base, 100_000).operator).toBe('Rational');
    expect(power(base, -100_000).operator).toBe('Rational');
    // The coefficient of a product
    power(['Multiply', base, 'z'], 100_000);
    expect(Date.now() - start).toBeLessThan(4000);
  });

  test('NLimit of a function with a letter without a value stops in time', () => {
    const engine = new ComputeEngine();
    const start = Date.now();
    const result = engine.withTimeLimit({ ms: 5000 }, () =>
      executeEpsil(engine, 'nLimit(n => a*(1 + 1/n)^n, oo)')
    );
    expect(Date.now() - start).toBeLessThan(6000);
    expect(JSON.stringify(result.value)).toContain('NLimit');
  });
});
