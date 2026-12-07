import { ComputeEngine } from '../../../src/compute-engine';
import { CancellationError } from '../../../src/common/interruptible';

const ce = new ComputeEngine();

const nightly = process.env.CE_NIGHTLY === '1';

const SEMIPRIME_30 = '210000000024964400000672351479';
const SEMIPRIME_40 = '2100000000000002494400000000000670898939';
const SEMIPRIME_50 = '21000000000000000000249532000000000000000671787807';

const primeFactors = (n: string) =>
  ce.box(['PrimeFactors', { num: n }]).evaluate().json;

const factorInteger = (n: string) =>
  ce.box(['FactorInteger', { num: n }]).evaluate().json;

describe('PrimeFactors and FactorInteger box integer factors', () => {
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
  (nightly ? it : it.skip)('50 digits', () => {
    expect(primeFactors(SEMIPRIME_50)).toEqual([
      'List',
      { num: '3000000000000000000012367' },
      { num: '7000000000000000000054321' },
    ]);
  }, 60_000);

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

describe('factorization respects an evaluation time limit', () => {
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
});
