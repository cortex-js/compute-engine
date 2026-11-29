/**
 * Modular arithmetic shared by the integer factorization methods of
 * `primes.ts`, `ecm.ts` and `siqs.ts`. It has no imports, so the
 * factorization files can share it without an import cycle.
 */

/** Greatest common divisor of two non-negative bigints. */
export function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

/** Modular exponentiation `base^exp mod mod` for `exp ≥ 0`, `mod ≥ 1`. */
export function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  if (mod === 1n) return 0n;
  let result = 1n;
  base = ((base % mod) + mod) % mod;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod;
    base = (base * base) % mod;
    exp >>= 1n;
  }
  return result;
}

/**
 * The inverse of `a` modulo `n > 1`, in `[0, n)`, or `undefined` when `a`
 * and `n` are not coprime.
 */
export function modInverse(a: bigint, n: bigint): bigint | undefined {
  let r0 = ((a % n) + n) % n;
  let r1 = n;
  let s0 = 1n;
  let s1 = 0n;
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  if (r0 !== 1n) return undefined;
  return ((s0 % n) + n) % n;
}

/** The primes `p ≤ bound`, in increasing order (sieve of Eratosthenes). */
export function primesUpTo(bound: number): number[] {
  const composite = new Uint8Array(bound + 1);
  const primes: number[] = [];
  for (let p = 2; p <= bound; p++) {
    if (composite[p]) continue;
    primes.push(p);
    for (let j = p * p; j <= bound; j += p) composite[j] = 1;
  }
  return primes;
}
