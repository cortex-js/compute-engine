/**
 * Tests of an integer of any size for the square, triangular, centered
 * square and octahedral numbers. They compute with `bigint` values only, so
 * no digit is lost at any size. The interpreter
 * (`library/number-theory.ts`) and the `bigint` mode of compiled code
 * (`compilation/bigint-runtime.ts`) share them.
 */

import { bigintSqrt } from '../../big-decimal/utils.js';

/** `n` is `k²`. */
export function isSquareBigint(n: bigint): boolean {
  if (n < 0n) return false;
  const r = bigintSqrt(n);
  return r * r === n;
}

/** `n` is `k(k + 1)/2` for an integer `k ≥ 1`: then `8n + 1 = (2k + 1)²`. */
export function isTriangularBigint(n: bigint): boolean {
  return n >= 1n && isSquareBigint(8n * n + 1n);
}

/** `n` is `k² + (k + 1)²` for an integer `k ≥ 0`: then
 *  `2n − 1 = (2k + 1)²`. */
export function isCenteredSquareBigint(n: bigint): boolean {
  return n >= 1n && isSquareBigint(2n * n - 1n);
}

/** `n` is `k(2k² + 1)/3` for an integer `k ≥ 1`, found by bisection. */
export function isOctahedralBigint(n: bigint): boolean {
  if (n < 1n) return false;
  const target = 3n * n;
  let lo = 1n;
  // 2k³ ≤ 3n < 2^bits, so k < 2^⌈bits/3⌉.
  let hi = 1n << BigInt(Math.ceil((target.toString(16).length * 4) / 3));
  while (lo < hi) {
    const k = (lo + hi) >> 1n;
    if (k * (2n * k * k + 1n) < target) lo = k + 1n;
    else hi = k;
  }
  return lo * (2n * lo * lo + 1n) === target;
}
