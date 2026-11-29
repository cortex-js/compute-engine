// Ported from the integer factorization prototype of opensymbolicrules-ts.
// Copyright (c) 2026 opensymbolicrules-ts contributors. MIT License.

import { bigintSqrt } from '../../big-decimal/utils.js';
import {
  checkDeadline,
  type DeadlineFrame,
} from '../../common/interruptible.js';
import { gcd, modInverse, modPow, primesUpTo } from './factoring-arithmetic.js';

// Jest runs each test file in a separate V8 context, where a call of
// `Math.imul` in a hot loop is much slower than a call of a local binding.
const imul = Math.imul;
const log2 = Math.log2;

/** The largest input, in decimal digits, that `siqs` accepts. */
export const SIQS_MAX_DIGITS = 60;

/**
 * A relation `x² ≡ outside² · ∏ factors (mod n)`. `indices` lists the factor
 * base index of each prime factor, with repetition, and `-1` for a factor
 * `-1`.
 */
interface Relation {
  x: bigint;
  indices: number[];
  outside: bigint;
}

/**
 * The self-initializing quadratic sieve: a proper divisor of `n`, or
 * `undefined` when `n` is outside its range or no divisor was found within
 * `maxPolynomials` sieved polynomials.
 *
 * Requires `n` odd, composite, not a perfect power, with no prime factor
 * below the factor base, and with at most `SIQS_MAX_DIGITS` digits.
 *
 * The sieve looks for values `g(X) = aX² + 2bX + c` that factor over a base
 * of small primes `p` for which `kn` is a square modulo `p` (`k` is a small
 * multiplier chosen to put many small primes in the base). Since
 * `(aX + b)² − kn = a·g(X)`, each such value gives a relation, and a set of
 * relations whose exponent vectors sum to zero modulo 2 gives a congruence
 * of squares `x² ≡ y² (mod n)`, so `gcd(x − y, n)` is likely a proper factor.
 * The leading coefficients `a` are products of base primes; each `a` gives
 * several polynomials (one per choice of signs of the square roots of `kn`
 * that make up `b`). A value with one cofactor above the factor base (a
 * partial relation) is kept until a second value with the same cofactor
 * appears; their product is a relation.
 *
 * The deadline is checked on entry, while the factor base is built, and once
 * per polynomial.
 */
export function siqs(
  n: bigint,
  maxPolynomials: number,
  deadline?: number | DeadlineFrame
): bigint | undefined {
  const digits = n.toString().length;
  if (digits > SIQS_MAX_DIGITS) return undefined;
  checkDeadline(deadline);
  const k = multiplier(n);
  const kn = k * n;

  // Parameters by size of the input: the number of primes in the factor
  // base and half the length of the sieve interval.
  const baseSize =
    digits <= 32 ? 210 : digits <= 41 ? 550 : digits <= 51 ? 1500 : 3500;
  const half = digits <= 41 ? 16384 : digits <= 51 ? 32768 : 65536;
  const length = 2 * half;

  const base: number[] = [];
  const squareRoots: number[] = [];
  let tested = 0;
  for (const p of primesUpTo(baseSize * 32)) {
    // Up to about 7,000 square roots modulo p: check the deadline as the
    // loops below do.
    if ((++tested & 0xff) === 0) checkDeadline(deadline);
    if (n % BigInt(p) === 0n) return BigInt(p);
    const r = sqrtMod(kn, BigInt(p));
    if (r === undefined) continue;
    base.push(p);
    squareRoots.push(Number(r));
    if (base.length >= baseSize) break;
  }
  const bigBase = base.map(BigInt);
  // Each sieve hit adds about 8·log₂(p), so a score is 8·log₂ of the smooth
  // part of the value.
  const weights = base.map((p) => Math.round(8 * log2(p)));

  // The leading coefficient a is near √(2kn) / half, which keeps |g(X)|
  // below about half·√(kn/2) on the interval. It is the product of `pieces`
  // base primes near the `pieces`-th root of that target.
  const sqrt2kn = Number(bigintSqrt(2n * kn));
  const target = sqrt2kn / half;
  const pieces = Math.max(
    2,
    Math.round(Math.log(target) / Math.log(base[Math.floor(base.length * 0.4)]))
  );
  const ideal = target ** (1 / pieces);
  const eligible: number[] = [];
  for (let i = 0; i < base.length; i++) {
    const p = base[i];
    if (
      p >= Math.max(3, ideal * 0.5) &&
      p <= ideal * 1.8 &&
      squareRoots[i] !== 0
    )
      eligible.push(i);
  }
  if (eligible.length < pieces) return undefined;

  // A fixed linear congruential generator, so the result is deterministic.
  let seed = 0x27ad43b9;
  const random = () => {
    seed = (imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Gaussian elimination over GF(2), one relation at a time. Bit `i + 1` of
  // a row is the parity of the exponent of base prime `i`, bit 0 the sign.
  // `mask` records which relations were added to make the row.
  const relations: Relation[] = [];
  const pivots = new Map<bigint, { row: bigint; mask: bigint }>();
  const submit = (relation: Relation): bigint | undefined => {
    let row = 0n;
    for (const i of relation.indices) row ^= i < 0 ? 1n : 1n << BigInt(i + 1);
    let mask = 1n << BigInt(relations.length);
    relations.push(relation);
    while (row !== 0n) {
      const bit = row & -row;
      const pivot = pivots.get(bit);
      if (pivot === undefined) {
        pivots.set(bit, { row, mask });
        return undefined;
      }
      row ^= pivot.row;
      mask ^= pivot.mask;
    }
    // The relations in `mask` multiply to a square on both sides.
    const counts = new Uint32Array(base.length);
    let lhs = 1n;
    let rhs = 1n;
    for (let i = 0; mask !== 0n; i++, mask >>= 1n) {
      if ((mask & 1n) === 0n) continue;
      const item = relations[i];
      lhs = (lhs * item.x) % n;
      rhs = (rhs * item.outside) % n;
      for (const j of item.indices) if (j >= 0) counts[j]++;
    }
    for (let j = 0; j < counts.length; j++)
      if (counts[j] !== 0)
        rhs = (rhs * modPow(bigBase[j], BigInt(counts[j] / 2), n)) % n;
    console.assert(
      (lhs * lhs - rhs * rhs) % n === 0n,
      'siqs: invalid congruence of squares'
    );
    for (const d of [gcd((lhs - rhs + n) % n, n), gcd(lhs + rhs, n)])
      if (d > 1n && d < n) return d;
    return undefined;
  };

  // A value is kept when its cofactor after the factor base is at most
  // `largePrimeBound`; the score threshold allows for that cofactor and for
  // the rounding of the weights.
  const largePrimeBound = BigInt(base[base.length - 1] * 60);
  const threshold =
    8 * (log2(sqrt2kn * half) - log2(Number(largePrimeBound)) - 5);

  // The partial relations by their cofactor.
  const partials = new Map<number, Relation>();
  const seen = new Set<string>();
  const roots1 = new Int32Array(base.length);
  const roots2 = new Int32Array(base.length);
  const score = new Uint16Array(length);
  const candidate = new Int32Array(length);
  let polynomials = 0;

  for (
    let tries = 0;
    polynomials < maxPolynomials && tries < maxPolynomials * 8;
    tries++
  ) {
    if ((tries & 0x3f) === 0x3f) checkDeadline(deadline);
    const selected = new Set<number>();
    while (selected.size < pieces)
      selected.add(eligible[Math.floor(random() * eligible.length)]);
    const ids = [...selected].sort((x, y) => x - y);
    const key = ids.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    let a = 1n;
    for (const j of ids) a *= bigBase[j];
    if (Number(a) < target * 0.45 || Number(a) > target * 2.2) continue;

    // By the Chinese remainder theorem, b = Σ ±t_i has b² ≡ kn (mod a). Each
    // choice of signs gives a polynomial g(X) = aX² + 2bX + (b² − kn)/a for
    // the same a; the sign of the last term is fixed, since b and −b give
    // the same values.
    const crt = ids.map((j) => {
      const p = bigBase[j];
      const ai = a / p;
      return ai * ((BigInt(squareRoots[j]) * modInverse(ai, p)!) % p);
    });
    const aInverses = base.map((p, j) =>
      smallInverse(Number(a % bigBase[j]), p)
    );

    for (
      let signs = 0;
      signs < 2 ** (pieces - 1) && polynomials < maxPolynomials;
      signs++
    ) {
      checkDeadline(deadline);
      let b = 0n;
      for (let i = 0; i < crt.length; i++)
        b += (signs >> i) & 1 ? -crt[i] : crt[i];
      b = ((b % a) + a) % a;
      const c = (b * b - kn) / a;

      // The roots of g modulo each base prime, as offsets in the interval
      // [−half, half).
      for (let j = 0; j < base.length; j++) {
        const p = base[j];
        const bp = Number(b % bigBase[j]);
        const inv = aInverses[j];
        if (inv === 0) {
          // p divides a: g is linear modulo p, with one root.
          const r = positiveMod(
            -Number(c % bigBase[j]) * smallInverse((2 * bp) % p, p) + half,
            p
          );
          roots1[j] = r;
          roots2[j] = r;
        } else {
          roots1[j] = positiveMod((squareRoots[j] - bp) * inv + half, p);
          roots2[j] = positiveMod((-squareRoots[j] - bp) * inv + half, p);
        }
      }

      score.fill(0);
      for (let j = 0; j < base.length; j++) {
        const p = base[j];
        const w = weights[j];
        const r = roots1[j];
        const s = roots2[j];
        for (let i = r; i < length; i += p) score[i] += w;
        if (s !== r) for (let i = s; i < length; i += p) score[i] += w;
      }
      polynomials++;

      const positions: number[] = [];
      const factors: number[][] = [];
      for (let i = 0; i < length; i++) {
        if (score[i] < threshold) continue;
        positions.push(i);
        candidate[i] = positions.length;
        factors.push([]);
      }
      if (positions.length === 0) continue;
      // Collect the base primes that divide each candidate value.
      for (let j = 0; j < base.length; j++) {
        const p = base[j];
        const r = roots1[j];
        const s = roots2[j];
        for (let i = r; i < length; i += p)
          if (candidate[i] !== 0) factors[candidate[i] - 1].push(j);
        if (s !== r)
          for (let i = s; i < length; i += p)
            if (candidate[i] !== 0) factors[candidate[i] - 1].push(j);
      }
      for (const i of positions) candidate[i] = 0;

      for (let h = 0; h < positions.length; h++) {
        const x = BigInt(positions[h] - half);
        let rest = (a * x + 2n * b) * x + c;
        if (rest === 0n) continue;
        const indices = ids.slice();
        if (rest < 0n) {
          rest = -rest;
          indices.push(-1);
        }
        for (const j of factors[h]) {
          const p = bigBase[j];
          while (rest % p === 0n) {
            rest /= p;
            indices.push(j);
          }
        }
        if (rest > largePrimeBound) continue;
        const u = a * x + b;
        let relation: Relation = { x: ((u % n) + n) % n, indices, outside: 1n };
        if (rest > 1n) {
          // Two values with the same cofactor multiply to a relation with
          // the square of the cofactor outside, whether or not the cofactor
          // is prime.
          const cofactor = Number(rest);
          const previous = partials.get(cofactor);
          if (previous === undefined) {
            partials.set(cofactor, relation);
            continue;
          }
          partials.delete(cofactor);
          relation = {
            x: (previous.x * relation.x) % n,
            indices: previous.indices.concat(indices),
            outside: rest,
          };
        }
        const d = submit(relation);
        if (d !== undefined) return d;
      }
    }
  }
  return undefined;
}

/** `x mod p` in `[0, p)`. */
function positiveMod(x: number, p: number): number {
  return ((x % p) + p) % p;
}

/** The inverse of `a` modulo a small prime `p`, or 0 when `p` divides `a`. */
function smallInverse(a: number, p: number): number {
  let r0 = a;
  let r1 = p;
  let s0 = 1;
  let s1 = 0;
  while (r1 !== 0) {
    const q = Math.floor(r0 / r1);
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  if (r0 !== 1) return 0;
  return positiveMod(s0, p);
}

/**
 * A square root of `a` modulo the prime `p` (Tonelli–Shanks), or `undefined`
 * when `a` is not a square modulo `p`.
 */
function sqrtMod(a: bigint, p: bigint): bigint | undefined {
  a %= p;
  if (a === 0n || p === 2n) return a;
  if (modPow(a, (p - 1n) / 2n, p) !== 1n) return undefined;
  if (p % 4n === 3n) return modPow(a, (p + 1n) / 4n, p);
  let q = p - 1n;
  let s = 0;
  while ((q & 1n) === 0n) {
    q /= 2n;
    s++;
  }
  let z = 2n;
  while (modPow(z, (p - 1n) / 2n, p) === 1n) z++;
  let c = modPow(z, q, p);
  let t = modPow(a, q, p);
  let x = modPow(a, (q + 1n) / 2n, p);
  while (t !== 1n) {
    let i = 0;
    let w = t;
    while (w !== 1n) {
      w = (w * w) % p;
      i++;
    }
    const b = modPow(c, 1n << BigInt(s - i - 1), p);
    x = (x * b) % p;
    c = (b * b) % p;
    t = (t * c) % p;
    s = i;
  }
  return x;
}

/**
 * The multiplier `k` that maximizes the Knuth–Schroeppel score of `kn`: the
 * expected contribution of the small primes to a value of the sieve.
 */
function multiplier(n: bigint): bigint {
  let best = 1n;
  let bestScore = -Infinity;
  const small = primesUpTo(100).slice(1);
  for (const k of [
    1n,
    3n,
    5n,
    7n,
    11n,
    13n,
    15n,
    17n,
    19n,
    21n,
    23n,
    29n,
    31n,
    33n,
    35n,
    37n,
    39n,
    41n,
    43n,
    47n,
  ]) {
    const kn = k * n;
    const r8 = kn % 8n;
    let score =
      (r8 === 1n ? 2 : r8 === 5n ? 1 : 0) * Math.LN2 - Math.log(Number(k)) / 2;
    for (const p of small) {
      const bp = BigInt(p);
      if (kn % bp === 0n) score += Math.log(p) / p;
      else if (modPow(kn, (bp - 1n) / 2n, bp) === 1n)
        score += (2 * Math.log(p)) / p;
    }
    if (score > bestScore) {
      best = k;
      bestScore = score;
    }
  }
  return best;
}
