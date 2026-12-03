import { ComputeEngine } from '../../../src/compute-engine';
import { CancellationError } from '../../../src/common/interruptible';
import { bigPrimeFactors } from '../../../src/compute-engine/numerics/primes';
import { ecmStage1 } from '../../../src/compute-engine/numerics/ecm';
import { siqs } from '../../../src/compute-engine/numerics/siqs';

// Factoring of composites whose prime factors are too large for Pollard rho:
// stage 1 of the elliptic curve method, then the quadratic sieve.

const ce = new ComputeEngine();

const SEMIPRIME_30 = '210000000024964400000672351479';
const SEMIPRIME_40 = '2100000000000002494400000000000670898939';
const SEMIPRIME_50 = '21000000000000000000249532000000000000000671787807';

const primeFactors = (n: string) =>
  ce.box(['PrimeFactors', { num: n }]).evaluate().json;

const factorInteger = (n: string) =>
  ce.box(['FactorInteger', { num: n }]).evaluate().json;

describe('PrimeFactors of a product of two large primes', () => {
  // Products of an 11- or 12-digit prime and a 12-digit prime, where the
  // sieve at its smallest parameters runs out of polynomials: rho with the
  // full budget splits them, as it did before the sieve existed.
  it.each([
    '2404930650021858055763',
    '22601332071456644307173',
    '151143111362852261522213',
  ])('22 to 24 digits, %s', (s) => {
    const n = BigInt(s);
    const factors = bigPrimeFactors(n);
    expect(factors.size).toBe(2);
    let product = 1n;
    for (const [p, e] of factors) {
      expect(e).toBe(1);
      expect(p.toString().length).toBeGreaterThanOrEqual(11);
      product *= p;
    }
    expect(product).toBe(n);
  });

  it('30 digits', () => {
    expect(primeFactors(SEMIPRIME_30)).toEqual([
      'List',
      300000000012371,
      700000000054349,
    ]);
  });

  it('40 digits', () => {
    expect(factorInteger(SEMIPRIME_40)).toEqual([
      'List',
      ['Tuple', { num: '30000000000000012347' }, 1],
      ['Tuple', { num: '70000000000000054337' }, 1],
    ]);
  });

  // About 2 s; the time limit only guards against a hang.
  it('50 digits', () => {
    expect(primeFactors(SEMIPRIME_50)).toEqual([
      'List',
      { num: '3000000000000000000012367' },
      { num: '7000000000000000000054321' },
    ]);
  }, 60_000);

  it('a square of a product of two primes and a small factor', () => {
    const p = 300000000012371n;
    const q = 70000000000000054337n;
    const factors = bigPrimeFactors(12n * (p * q) ** 2n);
    expect([...factors].sort((a, b) => (a[0] < b[0] ? -1 : 1))).toEqual([
      [2n, 2],
      [3n, 1],
      [p, 2],
      [q, 2],
    ]);
  });

  it('small inputs are unchanged', () => {
    expect(primeFactors('600851475143')).toEqual([
      'List',
      71,
      839,
      1471,
      6857,
    ]);
    expect(factorInteger('9223372036854775807')).toEqual([
      'List',
      ['Tuple', 7, 2],
      ['Tuple', 73, 1],
      ['Tuple', 127, 1],
      ['Tuple', 337, 1],
      ['Tuple', 92737, 1],
      ['Tuple', 649657, 1],
    ]);
    expect(primeFactors('21000249622672311701')).toEqual([
      'List',
      3000012373,
      7000054337,
    ]);
  });
});

describe('Elliptic curve method, stage 1', () => {
  it('finds a 10-digit factor', () => {
    const n = 3000012373n * 7000054337n;
    const d = ecmStage1(n, 2000, 8);
    expect(d === 3000012373n || d === 7000054337n).toBe(true);
  });

  it('finds a 10-digit factor of a 25-digit number', () => {
    const n = 3000012373n * 700000000054349n;
    expect(ecmStage1(n, 2000, 8)).toBe(3000012373n);
  });

  it('stops at an expired deadline', () => {
    const n = 300000000012371n * 700000000054349n;
    expect(() => ecmStage1(n, 2000, 8, Date.now() - 1)).toThrow(
      CancellationError
    );
  });
});

describe('Quadratic sieve', () => {
  it('splits a 30-digit product of two 15-digit primes', () => {
    const d = siqs(BigInt(SEMIPRIME_30), 1000);
    expect(d === 300000000012371n || d === 700000000054349n).toBe(true);
  });

  it('gives up after its polynomial budget', () => {
    expect(siqs(BigInt(SEMIPRIME_50), 10)).toBeUndefined();
  });

  it('stops at an expired deadline', () => {
    expect(() => siqs(BigInt(SEMIPRIME_50), 1000, Date.now() - 1)).toThrow(
      CancellationError
    );
  });

  it('declines an input above its size limit', () => {
    expect(siqs(10n ** 61n + 1n, 1000)).toBeUndefined();
  });
});

describe('Budgets of the factorization', () => {
  it('a time limit interrupts the sieve', () => {
    let caught: unknown;
    try {
      ce.withTimeLimit({ ms: 50, label: 'test:factor' }, () =>
        ce.box(['PrimeFactors', { num: SEMIPRIME_50 }]).evaluate()
      );
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(CancellationError);
    expect((caught as CancellationError).cause).toBe('timeout');
  });

  // A product of two 36-digit primes is beyond the sieve and beyond the
  // other methods: with no deadline, the budgets stop the call (a few
  // seconds) with an iteration-limit cancellation.
  it('a composite beyond every method throws on the iteration budget', () => {
    const p = 300000000000000000000000000000000199n;
    const q = 700000000000000000000000000000000009n;
    let caught: unknown;
    try {
      bigPrimeFactors(p * q);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(CancellationError);
    expect((caught as CancellationError).cause).toBe(
      'iteration-limit-exceeded'
    );
  }, 60_000);
});
