/**
 * The helpers of `mode: 'bigint'` (`compilation/bigint-runtime.ts`) that the
 * code of a loop calls at each pass.
 *
 * - `bpow` decides its size limit without the decimal text of the base where
 *   a bound of the digit count is enough; the decision is the one of the
 *   count itself (`integerDigitCount`), which the interpreter uses.
 * - `bmin`, `bmax`, `bgcd` and `blcm` take two operands.
 * - `bat` reads an element without a `bigint` of the length.
 * - The searches of a list of integers compile in the mode (`Unique`,
 *   `Contains`, `IndexOf`, `Element`, `StartsWith`, `EndsWith`,
 *   `ContainsSequence`): their equality has no test of a NaN element, since
 *   no value of the mode is NaN. The discharges still decline there.
 * - `bfactorial` reads `0!` to `25!` from a table, and computes the others;
 *   `Divisors` (`positiveDivisors`) and `IsPrime` (`isPrimeBigint`), which
 *   the interpreter calls too, divide numbers in the safe-integer range: the
 *   values are those of the `bigint` divisions.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';
import {
  bat,
  bfactorial,
  bgcd,
  bindex,
  blcm,
  bmax,
  bmin,
  bpow,
  NonFiniteValue,
} from '../../../../src/compute-engine/compilation/bigint-runtime';
import { positiveDivisors } from '../../../../src/compute-engine/numerics/integer-functions';
import { isPrimeBigint } from '../../../../src/compute-engine/numerics/primes';
import { integerDigitCount } from '../../../../src/compute-engine/numerics/bigint';
import { isSymbol } from '../../../../src/compute-engine/boxed-expression/type-guards';

const LIMIT = 1_000_000;

/** The decision of the interpreter: the digits of the base times the
 *  exponent, within the limit. */
function computes(a: bigint, e: bigint): boolean {
  return integerDigitCount(a) * Number(e) <= LIMIT;
}

describe('bpow: the size limit', () => {
  // Each row is at the edge of one of the two bounds of `bpow`, on the side
  // that throws, where the power is not computed.
  test.each<[string, bigint, bigint]>([
    ['9^1000001: one digit', 9n, 1000001n],
    ['2^1000001: the shift', 2n, 1000001n],
    ['a 19-digit base, past the 64-bit bound', 10n ** 18n, 52632n],
    ['−2^63, the least 64-bit integer', -(2n ** 63n), 52632n],
    ['2^63, of 65 bits with its sign', 2n ** 63n, 52632n],
    ['a 20-digit base', 10n ** 19n, 50001n],
    ['a 100-digit base', 10n ** 99n + 7n, 10001n],
    ['a base of 302 digits', 2n ** 1000n, 3312n],
    ['an exponent that is not a safe integer', 3n, 2n ** 70n],
  ])('%s throws, as the interpreter leaves it', (_name, a, e) => {
    expect(computes(a, e)).toBe(false);
    expect(() => bpow(a, e)).toThrow(RangeError);
    expect(() => bpow(a, e)).toThrow(/more than the limit of 1000000/);
  });

  test.each<[string, bigint, bigint]>([
    ['2^1000000: the shift, at the limit', 2n, 1000000n],
    ['a 19-digit base, within the 64-bit bound', 10n ** 18n, 5000n],
    ['−2^63 to an odd power', -(2n ** 63n), 4001n],
    ['2^63, where the bound of the bits decides', 2n ** 63n, 4000n],
    ['a 20-digit base', 10n ** 19n, 4000n],
    ['a 100-digit base, where the text decides', 10n ** 99n + 7n, 10000n],
    ['a base of 302 digits', 2n ** 1000n, 3311n],
    ['a small base', -7n, 13n],
  ])('%s is computed', (_name, a, e) => {
    expect(computes(a, e)).toBe(true);
    expect(bpow(a, e)).toBe(a ** e);
  });

  test('the decision is the one of the digit count on a grid', () => {
    // Bases around the powers of 2 and of 10 where a bound changes, and
    // exponents around the largest one that each base admits.
    const bases: bigint[] = [];
    for (const k of [1n, 18n, 19n, 20n, 63n, 64n, 65n, 127n, 128n, 300n])
      for (const d of [-1n, 0n, 1n]) {
        bases.push(2n ** k + d, -(2n ** k) + d, 10n ** k + d, 10n ** k - 1n);
      }
    let checked = 0;
    for (const a of bases) {
      if (a >= -1n && a <= 1n) continue;
      const most = BigInt(Math.floor(LIMIT / integerDigitCount(a)));
      for (const e of [most + 1n, most + 2n, 2n * most]) {
        expect(computes(a, e)).toBe(false);
        expect(() => bpow(a, e)).toThrow(/more than the limit/);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(300);
  });

  test('the values at 0, 1 and −1, and a negative exponent', () => {
    expect(bpow(0n, 0n)).toBe(1n);
    expect(bpow(5n, 0n)).toBe(1n);
    expect(bpow(0n, 5n)).toBe(0n);
    expect(bpow(1n, 10n ** 30n)).toBe(1n);
    expect(bpow(-1n, 10n ** 30n + 1n)).toBe(-1n);
    expect(bpow(-1n, -3n)).toBe(-1n);
    expect(bpow(2n, 10n)).toBe(1024n);
    expect(bpow(-2n, 3n)).toBe(-8n);
    expect(() => bpow(2n, -1n)).toThrow(RangeError);
  });
});

describe('bmin, bmax, bgcd, blcm: two operands', () => {
  test.each<[bigint, bigint, bigint, bigint, bigint, bigint]>([
    // a, b, min, max, gcd, lcm
    [0n, 0n, 0n, 0n, 0n, 0n],
    [0n, 5n, 0n, 5n, 5n, 0n],
    [5n, 0n, 0n, 5n, 5n, 0n],
    [-4n, 6n, -4n, 6n, 2n, 12n],
    [6n, -4n, -4n, 6n, 2n, 12n],
    [-4n, -6n, -6n, -4n, 2n, 12n],
    [7n, 7n, 7n, 7n, 7n, 7n],
    [2n ** 70n, 2n ** 64n * 3n, 2n ** 64n * 3n, 2n ** 70n, 2n ** 64n, 2n ** 70n * 3n],
  ])('%s and %s', (a, b, min, max, gcd, lcm) => {
    expect(bmin(a, b)).toBe(min);
    expect(bmax(a, b)).toBe(max);
    expect(bgcd(a, b)).toBe(gcd);
    expect(blcm(a, b)).toBe(lcm);
  });
});

describe('bat, bindex: an index from 1, from the end when negative', () => {
  const list = [10n, 20n, 30n];
  test.each<[bigint, bigint]>([
    [1n, 10n],
    [3n, 30n],
    [-1n, 30n],
    [-3n, 10n],
  ])('At(list, %s)', (i, value) => {
    expect(bat(list, i)).toBe(value);
    expect(list[bindex(i, list.length)]).toBe(value);
  });

  test.each<[bigint]>([
    [0n],
    [4n],
    [-4n],
    [2n ** 53n],
    [-(2n ** 53n)],
    [2n ** 53n + 1n],
    [2n ** 64n + 1n],
    [-(2n ** 64n) - 2n],
    [10n ** 400n],
  ])('At(list, %s) is the pole NaN', (i) => {
    for (const xs of [list, []]) {
      let thrown: unknown;
      try {
        bat(xs, i);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(NonFiniteValue);
      expect((thrown as NonFiniteValue).value).toBeNaN();
    }
  });

  test('an index of an empty list is the pole', () => {
    expect(() => bat([], 1n)).toThrow(NonFiniteValue);
    expect(() => bat([], -1n)).toThrow(NonFiniteValue);
  });
});

describe('the mode compiles the searches of a list of integers', () => {
  const ce = new ComputeEngine();
  ce.declare('n', 'integer');
  ce.declare('L', 'list<integer>');
  ce.declare('J', 'list<integer>');
  const big = 2n ** 70n;
  const lists: bigint[][] = [
    [],
    [1n, 2n, 2n, 3n, 1n],
    [big, 5n, big, -big, 5n],
  ];
  const needles: bigint[][] = [[], [1n, 2n], [3n, 1n], [5n, big], [-big, 5n]];
  const literal = (xs: bigint[]) =>
    ce.box(['List', ...xs.map((x) => ({ num: x.toString() }))]);

  const exact = (x: unknown): unknown =>
    typeof x === 'bigint' ? x.toString() : Array.isArray(x) ? x.map(exact) : x;

  test.each<[string, unknown]>([
    ['Unique', ['Unique', 'L']],
    ['Contains', ['Contains', 'L', 'n']],
    ['IndexOf', ['IndexOf', 'L', 'n']],
    ['Element', ['Element', 'n', 'L']],
  ])('%s gives the value of the interpreter', (_name, json) => {
    const expr = ce.box(json as never);
    const compiled = compile(expr, { mode: 'bigint', fallback: false });
    expect(compiled.success).toBe(true);
    for (const L of lists)
      for (const n of [2n, 5n, big, 9n]) {
        const value = expr
          .subs({ L: literal(L), n: ce.box({ num: n.toString() }) })
          .evaluate();
        const expected = value.isCollection
          ? [...value.each()].map((x) => x.toString())
          : isSymbol(value, 'True')
            ? true
            : isSymbol(value, 'False')
              ? false
              : value.toString();
        expect(exact(compiled.run!({ L, n }))).toEqual(expected);
      }
  });

  test.each<[string]>([['StartsWith'], ['EndsWith'], ['ContainsSequence']])(
    '%s gives the value of the interpreter',
    (head) => {
      const expr = ce.box([head, 'L', 'J'] as never);
      const compiled = compile(expr, { mode: 'bigint', fallback: false });
      expect(compiled.success).toBe(true);
      for (const L of lists)
        for (const J of needles) {
          const value = expr
            .subs({ L: literal(L), J: literal(J) })
            .evaluate();
          expect(isSymbol(value, 'True') || isSymbol(value, 'False')).toBe(
            true
          );
          expect(compiled.run!({ L, J })).toBe(isSymbol(value, 'True'));
        }
    }
  );

  // The mode has no absent value to test: a read out of range throws. A
  // discharge that compiled would give `false` for it, where the
  // interpreter gives `True`.
  test.each<[string, unknown]>([
    ['IsMissing', ['IsMissing', ['At', 'L', 'n']]],
    ['Coalesce', ['Coalesce', ['At', 'L', 'n'], 7]],
    ['AssertPresent', ['AssertPresent', ['At', 'L', 'n']]],
  ])('%s of a list read declines', (_name, json) => {
    expect(() =>
      compile(ce.box(json as never), { mode: 'bigint', fallback: false })
    ).toThrow(/the operation `isnan`\) on javascript in the bigint mode/);
  });
});

/** `n!` as a product from 1 to `n`. */
function factorial(n: bigint): bigint {
  let r = 1n;
  for (let k = 2n; k <= n; k++) r *= k;
  return r;
}

describe('bfactorial: the table of 0! to 25!', () => {
  test.each([0n, 1n, 2n, 19n, 20n, 21n, 24n, 25n, 26n, 27n, 100n, 1000n])(
    '%s!',
    (n) => expect(bfactorial(n)).toBe(factorial(n))
  );
  test('a negative operand is the pole Infinity', () => {
    for (const n of [-1n, -26n, -(2n ** 70n)]) {
      let thrown: unknown;
      try {
        bfactorial(n);
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(NonFiniteValue);
      expect((thrown as NonFiniteValue).value).toBe(Infinity);
    }
  });
  test('a result past the digit limit throws a RangeError', () => {
    // 300000! has about 1.5 million digits.
    expect(() => bfactorial(300000n)).toThrow(RangeError);
    expect(() => bfactorial(2n ** 70n)).toThrow(RangeError);
  });
});

/** The divisors of `m ≥ 1` by trial division on `bigint` values. */
function divisors(m: bigint): bigint[] {
  const small: bigint[] = [];
  const large: bigint[] = [];
  for (let i = 1n; i * i <= m; i++)
    if (m % i === 0n) {
      small.push(i);
      if (m / i !== i) large.push(m / i);
    }
  return [...small, ...large.reverse()];
}

/** A random integer from 1 to `2^bits`, of a seeded generator. */
function randoms(seed: number, bits: number, count: number): bigint[] {
  let s = seed;
  const next = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return BigInt(s);
  };
  const out: bigint[] = [];
  for (let k = 0; k < count; k++) {
    let x = 0n;
    for (let b = 0; b < bits; b += 31) x = (x << 31n) | next();
    out.push(BigInt.asUintN(bits, x) + 1n);
  }
  return out;
}

describe('positiveDivisors: numbers in the safe-integer range', () => {
  test.each<[bigint, bigint[]]>([
    [1n, [1n]],
    [97n, [1n, 97n]],
    [36n, [1n, 2n, 3n, 4n, 6n, 9n, 12n, 18n, 36n]],
    [-12n, [1n, 2n, 3n, 4n, 6n, 12n]],
    [
      2n ** 53n - 1n,
      [
        1n,
        6361n,
        69431n,
        20394401n,
        441650591n,
        129728784761n,
        1416003655831n,
        2n ** 53n - 1n,
      ],
    ],
    [
      2n ** 53n + 1n,
      [
        1n,
        3n,
        107n,
        321n,
        28059810762433n,
        84179432287299n,
        3002399751580331n,
        2n ** 53n + 1n,
      ],
    ],
  ])('%s', (n, want) => expect(positiveDivisors(n)).toEqual(want));
  test('random values below 2^24 and below 2^40 are the bigint divisions', () => {
    for (const m of [...randoms(7, 24, 200), ...randoms(11, 40, 20)])
      expect([m, positiveDivisors(m)]).toEqual([m, divisors(m)]);
    // A square of a prime, and the largest admitted by the scan.
    expect(positiveDivisors(65521n * 65521n)).toEqual(divisors(65521n ** 2n));
    expect(positiveDivisors(33550336n)).toEqual(divisors(33550336n));
  });
  test('0 has no list', () => expect(positiveDivisors(0n)).toBeUndefined());
});

describe('isPrimeBigint: numbers below 2^32', () => {
  /** Whether `n` is prime, by trial division on `bigint` values. */
  const prime = (n: bigint): boolean => {
    if (n < 2n) return false;
    for (let d = 2n; d * d <= n; d++) if (n % d === 0n) return false;
    return true;
  };
  test('the values of the bigint trial division', () => {
    for (let n = 7900n; n < 9000n; n++)
      expect([n, isPrimeBigint(n)]).toEqual([n, prime(n)]);
    for (const n of randoms(3, 31, 300))
      expect([n, isPrimeBigint(n)]).toEqual([n, prime(n)]);
  });
  test('at the edge of 2^32', () => {
    // 4294967291 is the largest prime below 2^32; 65521² and 65519·65521
    // are composites whose least factor is near the square root.
    expect(isPrimeBigint(4294967291n)).toBe(true);
    expect(isPrimeBigint(4294967295n)).toBe(false);
    expect(isPrimeBigint(65521n * 65521n)).toBe(false);
    expect(isPrimeBigint(65519n * 65521n)).toBe(false);
    expect(isPrimeBigint(2n ** 32n + 15n)).toBe(true);
  });
});
