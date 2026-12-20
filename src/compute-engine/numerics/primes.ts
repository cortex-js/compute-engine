import { bigint, bigintMaximalPerfectPower, bigintNthRoot } from './bigint.js';
import {
  CancellationError,
  checkDeadline,
  type DeadlineFrame,
} from '../../common/interruptible.js';
import { ecmStage1 } from './ecm.js';
import { gcd, jacobiSymbol, modPow } from './factoring-arithmetic.js';
import { SIQS_MAX_DIGITS, siqs } from './siqs.js';

export { modPow };

/**
 * Iteration budget for a Pollard-rho invocation on a composite below
 * `RHO_ONLY_BOUND` or with more than `SIQS_MAX_DIGITS` digits (see
 * `factoringEffort`), and for the last attempt of `splitComposite` when the
 * sieve finds no factor: a backstop for the no-deadline case (a caller with no
 * `withTimeLimit` span armed): the rho inner loop is otherwise bounded only
 * by the evaluation deadline.
 *
 * Sized empirically: a legitimate 18–20-digit composite splits in at most
 * ~2.2·10⁵ rho iterations (measured over random 20-digit semiprimes), so 10⁷
 * leaves a ~45× margin. Each budget of the factorization (this one,
 * `factoringEffort`, `SIQS_MAX_POLYNOMIALS`) is
 * deliberately a dedicated constant and NOT `engine.iterationLimit` (which
 * governs collection/iterator length) — same convention as
 * `MAX_VALUE_SCALED_ITERATIONS` in `library/number-theory.ts`.
 */
const POLLARD_RHO_MAX_ITERATIONS = 10_000_000;

/**
 * Below this bound a composite has a prime factor below 10¹⁰, which Pollard
 * rho finds within `POLLARD_RHO_MAX_ITERATIONS` in a few milliseconds, so
 * rho alone splits it.
 */
const RHO_ONLY_BOUND = 10n ** 20n;

/**
 * Budget of the quadratic sieve (`siqs`) in sieved polynomials, a backstop
 * for the no-deadline case. A 50-digit semiprime needs about 2,500
 * polynomials (about 1 s), a 60-digit one about 15,000 (about 13 s), so
 * 30,000 leaves a margin of 2 at the largest size the sieve accepts
 * (`SIQS_MAX_DIGITS`) and bounds a call at about 30 s.
 */
const SIQS_MAX_POLYNOMIALS = 30_000;

/**
 * The effort spent on a composite of `digits` digits above `RHO_ONLY_BOUND`
 * before the quadratic sieve: the iteration budget of Pollard rho, then the
 * stage 1 bound and the number of curves of the elliptic curve method.
 *
 * Both methods find a small prime factor faster than the sieve, whose cost
 * depends only on the size of `n`: about 0.05 s at 30 digits, 0.15 s at 40,
 * 1 s at 50 and 13 s at 60. Their budgets grow with that cost, so a factor
 * they miss adds a fraction of it. Rho runs about 7,000 iterations per ms and
 * needs about √p of them for a prime factor `p`. A curve costs about 4 ms
 * with bound 2,000 and 20 to 70 ms with bound 11,000 (40 to 200 digits); 40
 * curves with bound 11,000 usually find a prime factor of up to 15 digits.
 * Above `SIQS_MAX_DIGITS` these methods are the last ones, and their budgets
 * bound a call at a few seconds.
 */
function factoringEffort(digits: number): {
  rhoIterations: number;
  ecmBound: number;
  ecmCurves: number;
} {
  if (digits <= 30)
    return { rhoIterations: 131_072, ecmBound: 2000, ecmCurves: 0 };
  if (digits <= 40)
    return { rhoIterations: 262_144, ecmBound: 2000, ecmCurves: 0 };
  if (digits <= 50)
    return { rhoIterations: 524_288, ecmBound: 2000, ecmCurves: 25 };
  if (digits <= 55)
    return { rhoIterations: 1_048_576, ecmBound: 11000, ecmCurves: 25 };
  if (digits <= SIQS_MAX_DIGITS)
    return { rhoIterations: 2_097_152, ecmBound: 11000, ecmCurves: 60 };
  // No sieve follows: rho keeps the full budget it has below
  // `RHO_ONLY_BOUND`, so it finds every factor it found before the other
  // methods existed, at the same cost.
  return {
    rhoIterations: POLLARD_RHO_MAX_ITERATIONS,
    ecmBound: 11000,
    ecmCurves: 40,
  };
}

// prettier-ignore
const SMALL_PRIMES = new Set<number>([
  2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71,
  73, 79, 83, 89, 97, 101, 103, 107, 109, 113, 127, 131, 137, 139, 149, 151,
  157, 163, 167, 173, 179, 181, 191, 193, 197, 199, 211, 223, 227, 229, 233,
  239, 241, 251, 257, 263, 269, 271, 277, 281, 283, 293, 307, 311, 313, 317,
  331, 337, 347, 349, 353, 359, 367, 373, 379, 383, 389, 397, 401, 409, 419,
  421, 431, 433, 439, 443, 449, 457, 461, 463, 467, 479, 487, 491, 499, 503,
  509, 521, 523, 541, 547, 557, 563, 569, 571, 577, 587, 593, 599, 601, 607,
  613, 617, 619, 631, 641, 643, 647, 653, 659, 661, 673, 677, 683, 691, 701,
  709, 719, 727, 733, 739, 743, 751, 757, 761, 769, 773, 787, 797, 809, 811,
  821, 823, 827, 829, 839, 853, 857, 859, 863, 877, 881, 883, 887, 907, 911,
  919, 929, 937, 941, 947, 953, 967, 971, 977, 983, 991, 997, 1009, 1013, 1019,
  1021, 1031, 1033, 1039, 1049, 1051, 1061, 1063, 1069, 1087, 1091, 1093, 1097,
  1103, 1109, 1117, 1123, 1129, 1151, 1153, 1163, 1171, 1181, 1187, 1193, 1201,
  1213, 1217, 1223, 1229, 1231, 1237, 1249, 1259, 1277, 1279, 1283, 1289, 1291,
  1297, 1301, 1303, 1307, 1319, 1321, 1327, 1361, 1367, 1373, 1381, 1399, 1409,
  1423, 1427, 1429, 1433, 1439, 1447, 1451, 1453, 1459, 1471, 1481, 1483, 1487,
  1489, 1493, 1499, 1511, 1523, 1531, 1543, 1549, 1553, 1559, 1567, 1571, 1579,
  1583, 1597, 1601, 1607, 1609, 1613, 1619, 1621, 1627, 1637, 1657, 1663, 1667,
  1669, 1693, 1697, 1699, 1709, 1721, 1723, 1733, 1741, 1747, 1753, 1759, 1777,
  1783, 1787, 1789, 1801, 1811, 1823, 1831, 1847, 1861, 1867, 1871, 1873, 1877,
  1879, 1889, 1901, 1907, 1913, 1931, 1933, 1949, 1951, 1973, 1979, 1987, 1993,
  1997, 1999, 2003, 2011, 2017, 2027, 2029, 2039, 2053, 2063, 2069, 2081, 2083,
  2087, 2089, 2099, 2111, 2113, 2129, 2131, 2137, 2141, 2143, 2153, 2161, 2179,
  2203, 2207, 2213, 2221, 2237, 2239, 2243, 2251, 2267, 2269, 2273, 2281, 2287,
  2293, 2297, 2309, 2311, 2333, 2339, 2341, 2347, 2351, 2357, 2371, 2377, 2381,
  2383, 2389, 2393, 2399, 2411, 2417, 2423, 2437, 2441, 2447, 2459, 2467, 2473,
  2477, 2503, 2521, 2531, 2539, 2543, 2549, 2551, 2557, 2579, 2591, 2593, 2609,
  2617, 2621, 2633, 2647, 2657, 2659, 2663, 2671, 2677, 2683, 2687, 2689, 2693,
  2699, 2707, 2711, 2713, 2719, 2729, 2731, 2741, 2749, 2753, 2767, 2777, 2789,
  2791, 2797, 2801, 2803, 2819, 2833, 2837, 2843, 2851, 2857, 2861, 2879, 2887,
  2897, 2903, 2909, 2917, 2927, 2939, 2953, 2957, 2963, 2969, 2971, 2999, 3001,
  3011, 3019, 3023, 3037, 3041, 3049, 3061, 3067, 3079, 3083, 3089, 3109, 3119,
  3121, 3137, 3163, 3167, 3169, 3181, 3187, 3191, 3203, 3209, 3217, 3221, 3229,
  3251, 3253, 3257, 3259, 3271, 3299, 3301, 3307, 3313, 3319, 3323, 3329, 3331,
  3343, 3347, 3359, 3361, 3371, 3373, 3389, 3391, 3407, 3413, 3433, 3449, 3457,
  3461, 3463, 3467, 3469, 3491, 3499, 3511, 3517, 3527, 3529, 3533, 3539, 3541,
  3547, 3557, 3559, 3571, 3581, 3583, 3593, 3607, 3613, 3617, 3623, 3631, 3637,
  3643, 3659, 3671, 3673, 3677, 3691, 3697, 3701, 3709, 3719, 3727, 3733, 3739,
  3761, 3767, 3769, 3779, 3793, 3797, 3803, 3821, 3823, 3833, 3847, 3851, 3853,
  3863, 3877, 3881, 3889, 3907, 3911, 3917, 3919, 3923, 3929, 3931, 3943, 3947,
  3967, 3989, 4001, 4003, 4007, 4013, 4019, 4021, 4027, 4049, 4051, 4057, 4073,
  4079, 4091, 4093, 4099, 4111, 4127, 4129, 4133, 4139, 4153, 4157, 4159, 4177,
  4201, 4211, 4217, 4219, 4229, 4231, 4241, 4243, 4253, 4259, 4261, 4271, 4273,
  4283, 4289, 4297, 4327, 4337, 4339, 4349, 4357, 4363, 4373, 4391, 4397, 4409,
  4421, 4423, 4441, 4447, 4451, 4457, 4463, 4481, 4483, 4493, 4507, 4513, 4517,
  4519, 4523, 4547, 4549, 4561, 4567, 4583, 4591, 4597, 4603, 4621, 4637, 4639,
  4643, 4649, 4651, 4657, 4663, 4673, 4679, 4691, 4703, 4721, 4723, 4729, 4733,
  4751, 4759, 4783, 4787, 4789, 4793, 4799, 4801, 4813, 4817, 4831, 4861, 4871,
  4877, 4889, 4903, 4909, 4919, 4931, 4933, 4937, 4943, 4951, 4957, 4967, 4969,
  4973, 4987, 4993, 4999, 5003, 5009, 5011, 5021, 5023, 5039, 5051, 5059, 5077,
  5081, 5087, 5099, 5101, 5107, 5113, 5119, 5147, 5153, 5167, 5171, 5179, 5189,
  5197, 5209, 5227, 5231, 5233, 5237, 5261, 5273, 5279, 5281, 5297, 5303, 5309,
  5323, 5333, 5347, 5351, 5381, 5387, 5393, 5399, 5407, 5413, 5417, 5419, 5431,
  5437, 5441, 5443, 5449, 5471, 5477, 5479, 5483, 5501, 5503, 5507, 5519, 5521,
  5527, 5531, 5557, 5563, 5569, 5573, 5581, 5591, 5623, 5639, 5641, 5647, 5651,
  5653, 5657, 5659, 5669, 5683, 5689, 5693, 5701, 5711, 5717, 5737, 5741, 5743,
  5749, 5779, 5783, 5791, 5801, 5807, 5813, 5821, 5827, 5839, 5843, 5849, 5851,
  5857, 5861, 5867, 5869, 5879, 5881, 5897, 5903, 5923, 5927, 5939, 5953, 5981,
  5987, 6007, 6011, 6029, 6037, 6043, 6047, 6053, 6067, 6073, 6079, 6089, 6091,
  6101, 6113, 6121, 6131, 6133, 6143, 6151, 6163, 6173, 6197, 6199, 6203, 6211,
  6217, 6221, 6229, 6247, 6257, 6263, 6269, 6271, 6277, 6287, 6299, 6301, 6311,
  6317, 6323, 6329, 6337, 6343, 6353, 6359, 6361, 6367, 6373, 6379, 6389, 6397,
  6421, 6427, 6449, 6451, 6469, 6473, 6481, 6491, 6521, 6529, 6547, 6551, 6553,
  6563, 6569, 6571, 6577, 6581, 6599, 6607, 6619, 6637, 6653, 6659, 6661, 6673,
  6679, 6689, 6691, 6701, 6703, 6709, 6719, 6733, 6737, 6761, 6763, 6779, 6781,
  6791, 6793, 6803, 6823, 6827, 6829, 6833, 6841, 6857, 6863, 6869, 6871, 6883,
  6899, 6907, 6911, 6917, 6947, 6949, 6959, 6961, 6967, 6971, 6977, 6983, 6991,
  6997, 7001, 7013, 7019, 7027, 7039, 7043, 7057, 7069, 7079, 7103, 7109, 7121,
  7127, 7129, 7151, 7159, 7177, 7187, 7193, 7207, 7211, 7213, 7219, 7229, 7237,
  7243, 7247, 7253, 7283, 7297, 7307, 7309, 7321, 7331, 7333, 7349, 7351, 7369,
  7393, 7411, 7417, 7433, 7451, 7457, 7459, 7477, 7481, 7487, 7489, 7499, 7507,
  7517, 7523, 7529, 7537, 7541, 7547, 7549, 7559, 7561, 7573, 7577, 7583, 7589,
  7591, 7603, 7607, 7621, 7639, 7643, 7649, 7669, 7673, 7681, 7687, 7691, 7699,
  7703, 7717, 7723, 7727, 7741, 7753, 7757, 7759, 7789, 7793, 7817, 7823, 7829,
  7841, 7853, 7867, 7873, 7877, 7879, 7883, 7901, 7907, 7919,
]);

export const LARGEST_SMALL_PRIME = 7919;

export function primeFactors(
  n: number,
  deadline?: number | DeadlineFrame
): { [factor: number]: number } {
  console.assert(
    Number.isInteger(n) && n >= 0 && n < Number.MAX_SAFE_INTEGER,
    n
  );
  //https:rosettacode.org/wiki/Prime_decomposition#JavaScript
  if (n <= 3) return { [n]: 1 };
  const result: { [factor: number]: number } = {};
  // Wheel factorization
  let count = 0;
  while (n % 2 === 0) {
    count += 1;
    n /= 2;
  }
  if (count > 0) result[2] = count;
  count = 0;
  while (n % 3 === 0) {
    count += 1;
    n /= 3;
  }
  if (count > 0) result[3] = count;
  // @todo: could add more special cases: 5, 7, 11, 13
  let done = false;
  while (!done) {
    if (n === 1) return result;
    // Beyond 2^32, trial division to √n is too slow (up to ~9·10⁷ candidates
    // for a 2^53 input): switch to Miller–Rabin + Pollard rho.
    if (n >= 2 ** 32) {
      const sub = new Map<bigint, number>();
      factorWithRho(BigInt(n), sub, deadline);
      for (const [p, e] of sub) {
        const pn = Number(p);
        result[pn] = (result[pn] ?? 0) + e;
      }
      return result;
    }
    const sr = Math.sqrt(n);
    done = true;
    for (let i = 6; i <= sr + 6; i += 6) {
      if (n % (i - 1) === 0) {
        // is n divisible by i-1?
        result[i - 1] = (result[i - 1] ?? 0) + 1;
        n /= i - 1;
        done = false;
        break;
      }
      if (n % (i + 1) === 0) {
        // is n divisible by i+1?
        result[i + 1] = (result[i + 1] ?? 0) + 1;
        n /= i + 1;
        done = false;
        break;
      }
    }
  }
  if (result[n] !== undefined) result[n] += 1;
  else result[n] = 1;
  return result;
}

export function isPrime(n: number): boolean {
  if (!Number.isInteger(n) || !Number.isFinite(n) || n <= 1) return false;
  return isPrimeBigint(BigInt(n));
}

// Above this bound, primality is decided by Miller–Rabin rather than trial
// division.
const MILLER_RABIN_THRESHOLD = 1n << 32n;

// The first 12 primes are a deterministic Miller–Rabin witness set for every
// n < `MILLER_RABIN_EXACT_BOUND`. Above it, `isPrimeBigint` uses the
// Baillie–PSW test instead (`bailliePSW`).
const MILLER_RABIN_BASES = [
  2n,
  3n,
  5n,
  7n,
  11n,
  13n,
  17n,
  19n,
  23n,
  29n,
  31n,
  37n,
];

// ψ₁₂, the smallest composite that is a strong probable prime to each of
// `MILLER_RABIN_BASES` (Sorenson and Webster, 2015):
// 399165290221 × 798330580441, about 3.19·10²³.
const MILLER_RABIN_EXACT_BOUND = 318665857834031151167461n;

/**
 * Whether the integer `n` is prime. Exact below `MILLER_RABIN_EXACT_BOUND`;
 * above it, the Baillie–PSW test, for which no composite that passes is
 * known.
 */
export function isPrimeBigint(n: bigint): boolean {
  if (n < 2n) return false;
  if (n <= LARGEST_SMALL_PRIME) return SMALL_PRIMES.has(Number(n));
  if (n < MILLER_RABIN_THRESHOLD) {
    // Exact 6k±1 trial division, on numbers: below 2^32 every operand and
    // product is a safe integer, and a `number` division is faster.
    const x = Number(n);
    if (x % 2 === 0 || x % 3 === 0) return false;
    for (let i = 5; i * i <= x; i += 6)
      if (x % i === 0 || x % (i + 2) === 0) return false;
    return true;
  }
  for (const p of MILLER_RABIN_BASES) if (n % p === 0n) return false;
  if (n < MILLER_RABIN_EXACT_BOUND) return millerRabin(n, MILLER_RABIN_BASES);
  return bailliePSW(n);
}

/**
 * Strong probable-prime (Miller–Rabin) test of the odd `n > 3` to each of
 * `bases`: false when one base proves `n` composite.
 */
function millerRabin(n: bigint, bases: readonly bigint[]): boolean {
  let d = n - 1n;
  let s = 0n;
  while (d % 2n === 0n) {
    d /= 2n;
    s += 1n;
  }
  WitnessLoop: for (const a of bases) {
    let x = modPow(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    for (let r = 1n; r < s; r++) {
      x = (x * x) % n;
      if (x === n - 1n) continue WitnessLoop;
    }
    return false;
  }
  return true;
}

/**
 * Baillie–PSW test of an odd `n` with no prime factor below 38: a strong
 * probable-prime test to base 2, then a strong Lucas probable-prime test.
 * No composite that passes both is known.
 */
function bailliePSW(n: bigint): boolean {
  return millerRabin(n, [2n]) && strongLucas(n);
}

/**
 * Strong Lucas probable-prime test of an odd `n > 3` with the parameters
 * of Selfridge's method A: D is the first of 5, −7, 9, −11, … with the
 * Jacobi symbol (D/n) = −1, P = 1 and Q = (1 − D)/4. False when `n` is
 * proven composite. Exported for its tests.
 */
export function strongLucas(n: bigint): boolean {
  // A perfect square has no D with (D/n) = −1: the search would not end.
  if (bigintNthRoot(n, 2) !== null) return false;
  let D = 5n;
  for (;;) {
    const j = jacobiSymbol(D, n);
    if (j === -1) break;
    // (D/n) = 0: gcd(|D|, n) > 1, a proper factor unless |D| = n.
    if (j === 0 && (D < 0n ? -D : D) !== n) return false;
    D = D > 0n ? -D - 2n : -D + 2n;
  }
  const Q = (1n - D) / 4n;

  // n + 1 = d · 2^s with d odd.
  let d = n + 1n;
  let s = 0;
  while ((d & 1n) === 0n) {
    d >>= 1n;
    s += 1;
  }

  const mod = (x: bigint) => {
    const r = x % n;
    return r < 0n ? r + n : r;
  };
  // x / 2 mod n, for x in [0, n).
  const half = (x: bigint) => ((x & 1n) === 0n ? x : x + n) >> 1n;

  // U_k, V_k and Q^k for k = the leading bits of d, from k = 1 (P = 1).
  const Dm = mod(D);
  const Qm = mod(Q);
  let U = 1n;
  let V = 1n;
  let Qk = Qm;
  for (let i = d.toString(2).length - 2; i >= 0; i--) {
    // k → 2k
    U = (U * V) % n;
    V = mod(V * V - 2n * Qk);
    Qk = (Qk * Qk) % n;
    if ((d >> BigInt(i)) & 1n) {
      // k → k + 1
      const U1 = half(mod(U + V));
      V = half(mod(Dm * U + V));
      U = U1;
      Qk = (Qk * Qm) % n;
    }
  }

  if (U === 0n || V === 0n) return true;
  for (let r = 1; r < s; r++) {
    V = mod(V * V - 2n * Qk);
    if (V === 0n) return true;
    Qk = (Qk * Qk) % n;
  }
  return false;
}

/**
 * Brent's variant of Pollard's rho: a non-trivial (not necessarily prime)
 * factor of `n`. Requires `n` odd, composite and > 1. Deterministic: iterates
 * x ← x² + c (mod n) for c = 1, 2, 3, … with GCDs batched 128 at a time,
 * backtracking one step at a time when a batch overshoots.
 *
 * Expected cost is O(√p) modular multiplications where p is the smallest
 * prime factor — a 20-digit semiprime splits in milliseconds where trial
 * division needs ~10⁹ candidates.
 *
 * Returns `undefined` when no factor is found within about `maxIterations`
 * iterations.
 */
function pollardRho(
  n: bigint,
  maxIterations: number,
  deadline?: number | DeadlineFrame
): bigint | undefined {
  const m = 128n;
  // Guard the inner loops against both an evaluation deadline and — for the
  // no-deadline case — the iteration budget. Checked on a stride so the
  // `Date.now()` cost (and the budget comparison) are amortized; the budget
  // may overshoot by up to one stride, which is negligible. `guard()` is
  // true when the budget is spent.
  let iter = 0;
  const guard = (): boolean => {
    if ((++iter & 0x3ff) !== 0) return false;
    checkDeadline(deadline);
    return iter > maxIterations;
  };
  for (let c = 1n; ; c++) {
    let x = 2n;
    let y = 2n;
    let ys = 2n;
    let q = 1n;
    let g = 1n;
    let r = 1n;
    while (g === 1n) {
      x = y;
      for (let i = 0n; i < r; i++) {
        y = (y * y + c) % n;
        if (guard()) return undefined;
      }
      for (let k = 0n; k < r && g === 1n; k += m) {
        ys = y;
        const lim = r - k < m ? r - k : m;
        for (let i = 0n; i < lim; i++) {
          y = (y * y + c) % n;
          q = (q * (x > y ? x - y : y - x)) % n;
          if (guard()) return undefined;
        }
        g = gcd(q, n);
      }
      r <<= 1n;
    }
    if (g === n) {
      // The batched GCD absorbed every factor at once: replay the last batch
      // one step at a time to isolate the first hit.
      g = 1n;
      while (g === 1n) {
        ys = (ys * ys + c) % n;
        g = gcd(x > ys ? x - ys : ys - x, n);
        if (guard()) return undefined;
      }
    }
    if (g !== n) return g;
    // The cycle for this polynomial degenerated: retry with the next c.
  }
}

/**
 * A proper divisor of `n`, which is odd, composite and not a perfect power.
 *
 * Below `RHO_ONLY_BOUND`, Pollard rho alone splits `n`. Above it, Pollard rho
 * and stage 1 of the elliptic curve method run with the budgets of
 * `factoringEffort`, then the quadratic sieve, whose cost depends on the size
 * of `n` and not on the size of its factors.
 *
 * Throws a `CancellationError` (`iteration-limit-exceeded`) when every method
 * spends its budget without finding a factor, which is the usual result for
 * a product of two primes of more than 15 digits each when `n` has more
 * than `SIQS_MAX_DIGITS` digits.
 */
function splitComposite(n: bigint, deadline?: number | DeadlineFrame): bigint {
  // Each result is checked, so a defect in a method gives no factor rather
  // than a wrong factorization.
  const proper = (d: bigint | undefined): bigint | undefined =>
    d !== undefined && d > 1n && d < n && n % d === 0n ? d : undefined;
  let d: bigint | undefined;
  const digits = n.toString().length;
  if (n < RHO_ONLY_BOUND) {
    d = proper(pollardRho(n, POLLARD_RHO_MAX_ITERATIONS, deadline));
  } else {
    const effort = factoringEffort(digits);
    // At its smallest parameters (21 to 25 digits) the sieve can run out of
    // polynomials before it has enough relations. Rho with the full budget is
    // then the last method, so every composite that rho alone split before
    // the other methods existed is still split.
    d =
      proper(pollardRho(n, effort.rhoIterations, deadline)) ??
      proper(ecmStage1(n, effort.ecmBound, effort.ecmCurves, deadline)) ??
      proper(siqs(n, SIQS_MAX_POLYNOMIALS, deadline)) ??
      (effort.rhoIterations < POLLARD_RHO_MAX_ITERATIONS
        ? proper(pollardRho(n, POLLARD_RHO_MAX_ITERATIONS, deadline))
        : undefined);
  }
  if (d === undefined)
    throw new CancellationError({
      cause: 'iteration-limit-exceeded',
      message: `Integer factorization: no factor found for a ${digits}-digit composite`,
    });
  return d;
}

/**
 * Complete the factorization of an odd `n ≥ 1` into `result`, using
 * Miller–Rabin to recognize prime cofactors, an exact root to recognize a
 * perfect power, and `splitComposite` to split the rest. Callers strip the
 * small factors first. `multiplicity` scales every exponent found for `n`.
 *
 * Rho's cost is set by the smallest prime factor, which for `p^k` is `p`
 * itself, so a perfect power is reduced to its base first.
 */
function factorWithRho(
  n: bigint,
  result: Map<bigint, number>,
  deadline?: number | DeadlineFrame,
  multiplicity = 1
): void {
  while (n !== 1n) {
    if (isPrimeBigint(n)) {
      result.set(n, (result.get(n) ?? 0) + multiplicity);
      return;
    }
    const power = bigintMaximalPerfectPower(n);
    if (power) {
      factorWithRho(
        power.base,
        result,
        deadline,
        multiplicity * power.exponent
      );
      return;
    }
    const d = splitComposite(n, deadline);
    // The factor may itself be composite.
    factorWithRho(d, result, deadline, multiplicity);
    n /= d;
  }
}

// Difference between primes from 7 to 31
const PRIME_WHEEL_INC = [
  BigInt(4),
  BigInt(2),
  BigInt(4),
  BigInt(2),
  BigInt(4),
  BigInt(6),
  BigInt(2),
  BigInt(6),
];

export function bigPrimeFactors(
  d: bigint,
  deadline?: number | DeadlineFrame
): Map<bigint, number> {
  if (d < Number.MAX_SAFE_INTEGER) {
    const factors = primeFactors(Number(d), deadline);
    const result = new Map<bigint, number>();
    for (const f of Object.keys(factors))
      result.set(bigint(f)!, factors[Number(f)]);
    return result;
  }

  //https:rosettacode.org/wiki/Prime_decomposition#JavaScript

  let n = d;
  const result = new Map<string, number>();

  // Wheel factorization
  // @todo: see https://github.com/Fairglow/prime-factor/blob/main/src/lib.rs

  let count2 = 0;
  let count3 = 0;
  let count5 = 0;

  let k = BigInt(10);
  while (n % k === BigInt(0)) {
    count2 += 1;
    count5 += 1;
    n = n / k;
  }

  k = BigInt(5);
  while (n % k === BigInt(0)) {
    count5 += 1;
    n = n / k;
  }

  k = BigInt(3);
  while (n % k === BigInt(0)) {
    count3 += 1;
    n = n / k;
  }

  k = BigInt(2);
  while (n % k === BigInt(0)) {
    count2 += 1;
    n = n / k;
  }

  if (count2 > 0) result.set('2', count2);
  if (count3 > 0) result.set('3', count3);
  if (count5 > 0) result.set('5', count5);

  k = BigInt(7);
  let kIndex = '';
  let i = 0;
  // Trial-divide only through the wheel's economical range; past it,
  // Miller–Rabin + Pollard rho take over (`factorWithRho` below). Without
  // the cap, a large prime or semiprime cofactor would be trial-divided all
  // the way to √n — minutes for a 20-digit cofactor.
  const TRIAL_DIVISION_BOUND = BigInt(65536);
  let steps = 0;
  while (k * k <= n && k <= TRIAL_DIVISION_BOUND) {
    if ((++steps & 0x3ff) === 0) checkDeadline(deadline);
    if (n % k === BigInt(0)) {
      if (!kIndex) kIndex = k.toString();
      result.set(kIndex, (result.get(kIndex) ?? 0) + 1);
      n = n / k;
    } else {
      k = k + PRIME_WHEEL_INC[i];
      kIndex = '';
      i = i < 7 ? i + 1 : 0;
    }
  }

  const r = new Map<bigint, number>();
  for (const [k, v] of result) r.set(bigint(k)!, v);

  // The remaining cofactor is 1, prime, or a product of primes > 2^16.
  if (n !== BigInt(1)) factorWithRho(n, r, deadline);

  return r;
}
