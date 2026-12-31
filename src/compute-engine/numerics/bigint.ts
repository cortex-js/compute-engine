import { BigDecimal } from '../../big-decimal/index.js';
import { bitLength } from '../../big-decimal/utils.js';

/** The largest decimal exponent of an integer that `bigint()` expands to its
 * digits. Above about 3·10^8 digits a bigint cannot hold the integer, and
 * below that the conversion can take seconds that no time limit can stop. */
export const MAX_EXPANDED_EXPONENT = 1_000_000;

/** The integer `a`, or `null` when `a` is not an integer or is too large to
 * expand (see `MAX_EXPANDED_EXPONENT`). */
export function bigint(
  a: BigDecimal | number | bigint | string
): bigint | null {
  if (typeof a === 'bigint') return a;

  if (typeof a === 'number') {
    if (!Number.isInteger(a)) return null;
    // `BigInt(a)` is exact for any integer-valued double, including those
    // beyond MAX_SAFE_INTEGER (it returns the exact integer the double stores).
    // The previous guard `a >= MAX && a <= MAX` was only true at exactly MAX,
    // so every other integer fell through to `bigint(a.toString())` — which
    // fails for large values, since `(2.46e100).toString()` is `"2.46e+100"`
    // (a decimal mantissa the string parser rejects) → `null`.
    return BigInt(a);
  }

  // Recognize a BigDecimal — including one constructed in a *different* bundle,
  // whose class object differs from ours so `instanceof` returns false. The
  // opt-in `integration-rules` plugin re-bundles `big-decimal`, so a BigDecimal
  // carried by a host-engine expression is a genuine BigDecimal that would fail
  // the `instanceof` check and then crash on `.toLowerCase` below. Duck-type it.
  if (
    a instanceof BigDecimal ||
    (typeof a === 'object' &&
      a !== null &&
      typeof (a as any).isInteger === 'function' &&
      typeof (a as any).toFixed === 'function')
  ) {
    const bd = a as BigDecimal;
    if (!bd.isInteger() || bd.exponent > MAX_EXPANDED_EXPONENT) return null;
    // Use toFixed(0) to get the full integer representation without
    // scientific notation (which would have a decimal point like "3.14e+10")
    return BigInt(bd.toFixed(0));
  }

  // Anything that is not a string here (e.g. a foreign object we don't
  // recognize) has no exact-integer reading — don't crash on `.toLowerCase`.
  if (typeof a !== 'string') return null;

  let s = a.toLowerCase();

  // BigInt constructor does not deal well with e.g. `1e30`
  // Only convert to bigint if there's NO decimal point - a decimal point
  // indicates an approximate value, not an exact integer
  const m = s.match(/^([+-]?[0-9]+)e([+-]?[0-9]+)$/);
  if (m) {
    // Group 1 is the integer part (no decimal point)
    // Group 2 is the exponent
    const exp = parseInt(m[2]);
    if (exp < 0) return null;
    // Materializing the integer appends `exp` zero digits. Guard against
    // exponents so large the digit string cannot be allocated (`'0'.repeat`
    // throws `RangeError: Invalid string length`). A 1M-digit integer still
    // works today and stays supported; anything larger has no exact reading
    // here, so bail like the `exp < 0` case (the caller falls back to a float).
    if (exp > MAX_EXPANDED_EXPONENT) return null;
    s = m[1] + '0'.repeat(exp);
  }

  // Do we have a decimal point?
  const i = s.indexOf('.');
  if (i >= 0) return null;

  // Does this look like a number?
  if (!/^[+-]?[0-9]+$/.test(s)) return null;

  try {
    return BigInt(s);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return null;
  }
}

/**
 * The count of decimal digits of the integer part of `|v|`, and `1` for a
 * value of absolute value less than 1. A non-finite number counts
 * `Infinity`.
 *
 * The count is exact, also for a number: every finite double of absolute
 * value 1 or more has an integer part that `BigInt` converts exactly. A
 * count from `Math.floor(Math.log10(|v|)) + 1` is not exact: the rounding
 * of `Math.log10` gives 16 for `999999999999999`, which has 15 digits.
 *
 * The size limit of an exact power uses this count, in the interpreter
 * (`boxed-expression/arithmetic-power.ts` and `arithmetic-mul-div.ts`) and
 * in the `bigint` compile mode (`bpow` in
 * `compilation/bigint-runtime.ts`), so that they make the same decision.
 */
export function integerDigitCount(v: bigint | number): number {
  if (typeof v === 'bigint') return (v < 0n ? -v : v).toString().length;
  if (!Number.isFinite(v)) return Infinity;
  const a = Math.abs(v);
  return a < 1 ? 1 : BigInt(Math.trunc(a)).toString().length;
}

/**
 * The largest result of a bit shift (`shiftBits`), in bits: the million
 * decimal digits of the largest exact power (`MAX_EXACT_POW_DIGITS` in
 * `boxed-expression/arithmetic-power.ts`).
 */
export const MAX_SHIFT_BITS = Math.floor(1_000_000 / Math.log10(2));
const MAX_SHIFT_BITS_BIGINT = BigInt(MAX_SHIFT_BITS);

/**
 * `⌊n · 2^k⌋`: `n` shifted `k` bits to the left, or `-k` bits to the right
 * when `k < 0`. A shift to the right rounds toward `-∞`, so the sign of
 * `n` stays (`-5` shifted one bit to the right is `-3`). `undefined` when
 * the result has more than `MAX_SHIFT_BITS` bits.
 */
export function shiftBits(n: bigint, k: bigint): bigint | undefined {
  if (n === 0n || k === 0n) return n;
  const bits = BigInt(bitLength(n));
  if (k < 0n) return -k >= bits ? (n < 0n ? -1n : 0n) : n >> -k;
  if (bits + k > BigInt(MAX_SHIFT_BITS)) return undefined;
  return n << k;
}

/**
 * The number of 1 bits of `n` (its population count). A negative `n` has
 * infinitely many 1 bits in two's complement: it gives the number of bits
 * that differ from its sign bit, the 1 bits of `~n`, as `bitLength()` of a
 * negative `n` counts the bits of `~n`.
 */
export function popCount(n: bigint): number {
  const x = n < 0n ? ~n : n;
  // The hexadecimal text of a bigint is made in linear time (the radix is a
  // power of two), and each digit is a nibble: a shift of the whole integer
  // per word would be quadratic in its size.
  const hex = x.toString(16);
  let count = 0;
  for (let i = 0; i < hex.length; i++) count += NIBBLE_BITS[hex.charCodeAt(i)];
  return count;
}

/** The number of 1 bits of each hexadecimal digit, by its character code. */
const NIBBLE_BITS: number[] = (() => {
  const table: number[] = new Array(128).fill(0);
  for (let d = 0; d < 16; d++) {
    const bits = (d & 1) + ((d >> 1) & 1) + ((d >> 2) & 1) + ((d >> 3) & 1);
    table[d.toString(16).charCodeAt(0)] = bits;
  }
  return table;
})();

/**
 * The `width` bits of `n` modulo `2^width` (a negative `n` in two's
 * complement), rotated `k` places to the left, or `-k` places to the right
 * when `k < 0`: a value in `0..2^width - 1`. `width` must be positive.
 * `undefined` when `width` is above `MAX_SHIFT_BITS`.
 */
export function rotateBits(
  n: bigint,
  k: bigint,
  width: bigint
): bigint | undefined {
  if (width > MAX_SHIFT_BITS_BIGINT) return undefined;
  const mask = (1n << width) - 1n;
  const x = n & mask;
  const r = ((k % width) + width) % width;
  if (r === 0n) return x;
  return ((x << r) | (x >> (width - r))) & mask;
}

/**
 * Exact integer n-th root of a non-negative bigint: the integer `r` with
 * `r^n = v`, or `null` when `v` is not a perfect n-th power.
 *
 * The computation is all-integer (Newton's method on the floor of the
 * root, seeded above the root from the bit length), so a radicand of any
 * size is decided exactly: `10^60` has the cube root `10^20`, while
 * `10^60 + 1` has none.
 */
export function bigintNthRoot(v: bigint, n: number): bigint | null {
  if (!Number.isInteger(n) || n < 1 || v < 0n) return null;
  if (n === 1 || v < 2n) return v;
  const bits = bitLength(v);
  // A perfect n-th power with a base ≥ 2 has at least n bits.
  if (n >= bits) return null;
  const bn = BigInt(n);
  const bn1 = bn - 1n;
  // 2^ceil(bits/n) is strictly greater than the root, so the Newton
  // iteration below decreases monotonically toward the floor of the root.
  let x = 1n << BigInt(Math.ceil(bits / n));
  for (;;) {
    const y = (bn1 * x + v / x ** bn1) / bn;
    if (y >= x) break;
    x = y;
  }
  return x ** bn === v ? x : null;
}

/**
 * Write the integer `v > 1` as `base^exponent` with the largest possible
 * `exponent ≥ 2`, or return `undefined` when `v` is not a perfect power.
 *
 * The largest exponent is the product of the prime exponents that can be
 * extracted in turn: `v` is a perfect k-th power exactly when it is a
 * perfect p-th power for every prime power p dividing k. Each prime `p`
 * is tried only while `p` is below the bit length of the remaining base.
 *
 * A radicand longer than `maxBits` bits is not decomposed (returns
 * `undefined`). The search computes one integer root per prime below the
 * bit length, so its cost grows faster than the square of the bit length:
 * about 30 ms at 4096 bits, but more than a minute at 63,000 bits.
 */
export function bigintMaximalPerfectPower(
  v: bigint,
  maxBits = 4096
): { base: bigint; exponent: number } | undefined {
  if (v <= 1n) return undefined;
  if (bitLength(v) > maxBits) return undefined;
  let base = v;
  let exponent = 1;
  // An exponent of `bits` or more would need a base below 2. Each read of
  // the bound is a hex conversion of the base, so it is kept in `bits` and
  // read again only when a root shrinks the base. Reading it at every
  // candidate exponent would cost 199 conversions for a 200-bit value.
  let bits = bitLength(base);
  for (let p = 2; p < bits; p++) {
    if (!isSmallPrime(p)) continue;
    for (;;) {
      const r = bigintNthRoot(base, p);
      if (r === null) break;
      base = r;
      exponent *= p;
      bits = bitLength(base);
    }
  }
  return exponent > 1 ? { base, exponent } : undefined;
}

function isSmallPrime(p: number): boolean {
  if (p < 2) return false;
  for (let d = 2; d * d <= p; d++) if (p % d === 0) return false;
  return true;
}
