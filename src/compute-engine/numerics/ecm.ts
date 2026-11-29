// Ported from the integer factorization prototype of opensymbolicrules-ts.
// Copyright (c) 2026 opensymbolicrules-ts contributors. MIT License.

import {
  checkDeadline,
  type DeadlineFrame,
} from '../../common/interruptible.js';
import { gcd, modInverse, primesUpTo } from './factoring-arithmetic.js';

/** A point `(X : Z)` of a Montgomery curve in projective coordinates. */
type Point = [x: bigint, z: bigint];

/**
 * Stage 1 of Lenstra's elliptic curve method: a proper divisor of `n`, or
 * `undefined` when none of the `curves` curves finds one.
 *
 * Each curve is a Montgomery curve with Suyama's parametrization
 * (σ = 6, 7, 8, …, so the result is deterministic). The start point is
 * multiplied by every prime power `≤ bound` with the Montgomery ladder. A
 * curve finds a prime factor `p` of `n` when the order of the curve modulo
 * `p` has no prime-power factor above `bound`, which happens often for `p`
 * up to about 15 digits with `bound = 2000`.
 *
 * Requires `n` odd, composite and not a perfect power. The cost does not
 * depend on the size of the factor: about `1.4 · bound` ladder steps per
 * curve, each a few multiplications modulo `n`.
 */
export function ecmStage1(
  n: bigint,
  bound: number,
  curves: number,
  deadline?: number | DeadlineFrame
): bigint | undefined {
  // The largest power of each prime that stays within `bound`.
  const powers = primesUpTo(bound).map((p) => {
    let k = p;
    while (k * p <= bound) k *= p;
    return k;
  });
  // The ladder bits of each multiplier, without the leading 1.
  const ladders = powers.map((k) => k.toString(2).slice(1));

  for (let curve = 0; curve < curves; curve++) {
    const sigma = BigInt(6 + curve);
    const u = (((sigma * sigma - 5n) % n) + n) % n;
    const v = (4n * sigma) % n;
    const start: Point = [u ** 3n % n, v ** 3n % n];
    // a24 = (A + 2) / 4 = (v − u)³(3u + v) / (16u³v)
    const denominator = (16n * start[0] * v) % n;
    const d = gcd(denominator, n);
    if (d > 1n && d < n) return d;
    if (d === n) continue;
    const a24 =
      ((((v - u) ** 3n * (3n * u + v)) % n) * modInverse(denominator, n)!) %
      n;
    const aa24 = (a24 + n) % n;

    const double = ([x, z]: Point): Point => {
      const plus = (x + z) ** 2n % n;
      const minus = (x - z) ** 2n % n;
      // delta = 4xz
      const delta = (plus - minus + n) % n;
      return [(plus * minus) % n, (delta * (minus + ((aa24 * delta) % n))) % n];
    };
    // P + Q from P, Q and P − Q.
    const add = ([x, z]: Point, [y, w]: Point, [dx, dz]: Point): Point => {
      const a = ((x - z) * (y + w)) % n;
      const b = ((x + z) * (y - w)) % n;
      return [(dz * ((a + b) ** 2n % n)) % n, (dx * ((a - b) ** 2n % n)) % n];
    };

    let point = start;
    // The product of the Z coordinates, so that one GCD tests a batch of
    // multipliers.
    let product = 1n;
    for (let i = 0; i < ladders.length; i++) {
      let r = point;
      let s = double(point);
      for (const bit of ladders[i]) {
        if (bit === '0') {
          s = add(r, s, point);
          r = double(r);
        } else {
          r = add(r, s, point);
          s = double(s);
        }
      }
      point = r;
      product = (product * r[1]) % n;
      if (i % 32 === 31 || i === ladders.length - 1) {
        checkDeadline(deadline);
        const factor = gcd(product, n);
        if (factor > 1n && factor < n) return factor;
        // Every prime factor of n was found in the same batch: this curve
        // cannot separate them.
        if (factor === n) break;
        product = 1n;
      }
    }
  }
  return undefined;
}
