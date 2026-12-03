import { ComputeEngine } from '../../../src/compute-engine';
import {
  isPrimeBigint,
  strongLucas,
} from '../../../src/compute-engine/numerics/primes';

// The primality test above the bound of the 12-base Miller–Rabin test:
// Baillie–PSW (CE-2028).

const ce = new ComputeEngine();

// ψ₁₂ = 399165290221 × 798330580441, the smallest strong pseudoprime to the
// bases 2, 3, 5, …, 37, and ψ₁₃ = 1287836182261 × 2575672364521, the
// smallest to the bases 2, 3, 5, …, 41.
const PSI_12 = 318665857834031151167461n;
const PSI_13 = 3317044064679887385961981n;

const isPrimeExpr = (n: bigint) =>
  ce.box(['IsPrime', { num: n.toString() }]).evaluate().json;

// The sweep over every odd integer below 120000 runs only in the nightly run.
const NIGHTLY = process.env.CE_NIGHTLY === '1';

describe('Strong Lucas probable-prime test (Selfridge method A)', () => {
  const isPrimeSmall = (n: number) => {
    for (let i = 2; i * i <= n; i++) if (n % i === 0) return false;
    return n > 1;
  };

  // The strong Lucas pseudoprimes below 120000 (OEIS A217255).
  const PSEUDOPRIMES = [
    5459, 5777, 10877, 16109, 18971, 22499, 24569, 25199, 40309, 58519, 75077,
    97439, 100127, 113573, 115639,
  ];

  test('the strong Lucas pseudoprimes pass', () => {
    for (const n of PSEUDOPRIMES)
      expect([n, strongLucas(BigInt(n))]).toEqual([n, true]);
  });

  test('a sample of primes passes and of composites fails', () => {
    for (const n of [5, 7, 11, 13, 97, 7919, 104729, 115637])
      expect([n, strongLucas(BigInt(n))]).toEqual([n, true]);
    for (const n of [15, 21, 25 * 7, 5461, 5781, 115641, 1 + 2 * 5459])
      expect([n, strongLucas(BigInt(n))]).toEqual([n, false]);
  });

  (NIGHTLY ? test : test.skip)(
    'below 120000, exactly the primes and the strong Lucas pseudoprimes pass',
    () => {
      const passed: number[] = [];
      for (let n = 5; n < 120000; n += 2) {
        const prime = isPrimeSmall(n);
        const lucas = strongLucas(BigInt(n));
        if (prime) expect([n, lucas]).toEqual([n, true]);
        else if (lucas) passed.push(n);
      }
      expect(passed).toEqual(PSEUDOPRIMES);
    }
  );

  test('a perfect square fails', () => {
    expect(strongLucas(5459n * 5459n)).toBe(false);
    expect(strongLucas((2n ** 61n - 1n) ** 2n)).toBe(false);
  });
});

describe('isPrimeBigint above the bound of the 12-base Miller–Rabin test', () => {
  test('the strong pseudoprimes to the first 12 and 13 primes are composite', () => {
    expect(isPrimeBigint(PSI_12)).toBe(false);
    expect(isPrimeBigint(PSI_13)).toBe(false);
  });

  test('Mersenne primes are prime', () => {
    for (const e of [89n, 107n, 127n, 521n, 607n])
      expect([e, isPrimeBigint(2n ** e - 1n)]).toEqual([e, true]);
  });

  test('composite Mersenne numbers are composite', () => {
    // 2^101 − 1 = 7432339208719 × 341117531003194129
    for (const e of [83n, 97n, 101n, 103n, 109n])
      expect([e, isPrimeBigint(2n ** e - 1n)]).toEqual([e, false]);
  });

  test('a product of two large primes is composite', () => {
    expect(isPrimeBigint((2n ** 61n - 1n) * (2n ** 89n - 1n))).toBe(false);
  });
});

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
