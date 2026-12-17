/**
 * Fixed-point BigInt utilities for internal use by transcendental functions.
 *
 * `bitLength()` is also used outside this directory, by
 * `compute-engine/numerics/bigint.ts` and `compute-engine/numerics/rationals.ts`.
 * Its contract, the bits of |n| and 0 for zero, must stay stable for those
 * callers.
 *
 * A "fixed-point BigInt" represents a real number as `value = n / 2^bits`
 * (a *binary* grid). Scaling by the radix is therefore a bit-shift
 * (`>> bits` / `<< bits`) rather than a division by `10^p` — the dominant
 * cost in the Taylor/Newton inner loops. Benchmarks show this is 2–4× faster
 * than an equivalent base-10 grid at identical accuracy (ROADMAP item 17.1;
 * A/B harness in `benchmarks/big-decimal/kernel-base2-experiment.ts`). The
 * decimal<->binary conversion happens once at the BigDecimal boundary in
 * `transcendentals.ts` (`toFixedPoint`/`fromFixedPoint`); everything here is
 * binary. All arithmetic stays in BigInt to preserve arbitrary precision.
 *
 * Kernels take `bits` (the base-2 exponent of the scale) and internally use
 * `scale = 1n << BigInt(bits)` for value representation.
 */

// ================================================================
// Cached power of 10
// ================================================================

const _pow10Cache: Map<number, bigint> = new Map();

// Cache 10^n up to this many digits. `toPrecision` and `bigintDigits` call
// pow10 with `n` ≈ the working precision on *every* high-precision rounding
// (the hot path for gamma/polygamma/zeta and any BigDecimal-level loop), so the
// old 100-digit cap meant recomputing `10n ** BigInt(n)` each time. `n` clusters
// around a handful of precision-derived values, so the entry count stays tiny;
// the cap only bounds the worst-case single-entry size (10^100000 ≈ 40 KB) and
// stops truly pathological exponents (e.g. from `toBigInt` of a huge value).
const POW10_CACHE_MAX = 100_000;

/** Return 10^n as a bigint, memoized for n <= POW10_CACHE_MAX. */
export function pow10(n: number): bigint {
  if (n <= POW10_CACHE_MAX) {
    let v = _pow10Cache.get(n);
    if (v === undefined) {
      v = 10n ** BigInt(n);
      _pow10Cache.set(n, v);
    }
    return v;
  }
  return 10n ** BigInt(n);
}

/**
 * Bit length of |n| (the number of bits in its binary representation; 0 for
 * zero).
 *
 * The length is read from the hex string: four bits per hex digit past the
 * first, plus the bits of the leading digit. The hex conversion is a single
 * near-linear native pass. A base-2 string is several times slower at
 * 200 000 digits, and a shift-based search (doubling, then binary) allocates
 * a shifted copy of the bigint at every step.
 */
export function bitLength(n: bigint): number {
  if (n < 0n) n = -n;
  if (n === 0n) return 0;
  const hex = n.toString(16);
  return (hex.length - 1) * 4 + (32 - Math.clz32(parseInt(hex[0], 16)));
}

/** Fixed-point multiply on the base-2 grid: (a * b) >> bits */
export function fpmul(a: bigint, b: bigint, bits: number): bigint {
  return (a * b) >> BigInt(bits);
}

/** Fixed-point divide on the base-2 grid: (a << bits) / b */
export function fpdiv(a: bigint, b: bigint, bits: number): bigint {
  return (a << BigInt(bits)) / b;
}

/** Nearest square root on the binary grid, sqrt(a / scale) · scale. */
export function fpsqrt(a: bigint, bits: number): bigint {
  if (a < 0n) throw new RangeError('fpsqrt: negative input');
  return bigintSqrt(a << BigInt(bits), 'nearest');
}

/**
 * Return an integer strictly within one unit of sqrt(n), for positive n.
 * Below 2^96, converting to double and taking the square root introduces
 * less than 1/4 unit of error before rounding to the nearest integer.
 */
function approximateRoot(n: bigint, bits: number): bigint {
  if (bits <= 96) return BigInt(Math.round(Math.sqrt(Number(n))));

  // Drop 2k bits. The high root is at least 2^k, so its approximation a
  // is too. For x = a·2^k, |x − sqrt(n)| < 2^k (the integer square bounds
  // (a ± 1)² survive restoring the low bits). Thus one Heron step overshoots
  // by (x − sqrt(n))²/(2x) < 1/2. Floor it, dividing only by the short a.
  const k = Math.floor((bits - 3) / 4);
  const a = approximateRoot(n >> BigInt(2 * k), bits - 2 * k);
  return (a << BigInt(k - 1)) + (n >> BigInt(k + 1)) / a;
}

/** Integer square root. Only the outermost step needs an exact correction. */
export function bigintSqrt(
  n: bigint,
  rounding: 'floor' | 'ceiling' | 'nearest' = 'floor'
): bigint {
  if (n < 0n) throw new RangeError('bigintSqrt: negative input');
  if (n === 0n) return 0n;
  const x = approximateRoot(n, bitLength(n));
  const square = x * x;
  if (rounding === 'floor') return square > n ? x - 1n : x;
  if (rounding === 'ceiling') return square < n ? x + 1n : x;
  // (x ± 1/2)² = x² ± x + 1/4. An integral n cannot tie.
  const remainder = n - square;
  return remainder > x ? x + 1n : remainder <= -x ? x - 1n : x;
}

/** Absolute value of a bigint. */
export function bigintAbs(n: bigint): bigint {
  return n < 0n ? -n : n;
}

/** Sign of a bigint: -1n, 0n, or 1n. */
export function bigintSign(n: bigint): bigint {
  if (n > 0n) return 1n;
  if (n < 0n) return -1n;
  return 0n;
}

/** Count the number of decimal digits in a bigint (absolute value). */
export function bigintDigits(n: bigint): number {
  if (n === 0n) return 1;
  if (n < 0n) n = -n;
  // Fast path: fits in a Number (< 2^53), so `Number(n)` is exact. Resolve the
  // digit count with an exact float comparison ladder (a 4-deep binary search
  // over the 16 possible lengths) rather than `Math.floor(Math.log10(x)) + 1`.
  // The `log10` form is not only a libm call but *wrong* at a power-of-ten
  // boundary: `Math.log10(999999999999999) === 15` rounds up, so it returned 16
  // for the fifteen-nines value (and 999999999999998), over-counting by one and
  // corrupting every consumer that derives an order of magnitude from the count
  // (`cmp`'s magnitude early-out could invert an ordering; `toPrecision(15)` of
  // a genuine 15-digit value rounded it to 1e15). Every power 10^0…10^15 is an
  // exact double (10^15 < 2^53) and `x` is exact, so each comparison is exact —
  // the ladder is correct by construction and needs no boundary fix-up. It is
  // also faster than the old path (no `log10`): ~17–34% in an A/B micro-bench.
  if (n < 0x20000000000000n) {
    const x = Number(n);
    if (x < 1e8) {
      if (x < 1e4) return x < 1e2 ? (x < 1e1 ? 1 : 2) : x < 1e3 ? 3 : 4;
      return x < 1e6 ? (x < 1e5 ? 5 : 6) : x < 1e7 ? 7 : 8;
    }
    if (x < 1e12) return x < 1e10 ? (x < 1e9 ? 9 : 10) : x < 1e11 ? 11 : 12;
    return x < 1e14 ? (x < 1e13 ? 13 : 14) : x < 1e15 ? 15 : 16;
  }
  // Large bigints: seed the decimal digit count from the hex-string length.
  // `n.toString(16).length` is a single near-linear native base-16 conversion
  // (hex being a power of 2, it is far cheaper than a base-10 stringification)
  // and gives `bits/4` rounded up — i.e. an upper bound on the bit length, high
  // by at most the 3 bits the top nibble may leave unused. That is ≤ ~1 decimal
  // digit of slack, which the cached-pow10 boundary walk (0–2 steps) settles
  // exactly. Replaces the doubling + binary-search bit-length scan, whose
  // ~2·log2(bits) per-step `tmp >> BigInt(shift)` calls each allocated a fresh
  // full-width bigint. Byte-identical result; ~2–4× faster in the 30–500-digit
  // working-precision range that dominates div/cmp operand sizing.
  const hex = n.toString(16);
  const bits = hex.length * 4;
  let approx = Math.ceil(bits * 0.30102999566398);
  // Past the pow10 cache the boundary walk would build a power of ten as large
  // as `n` on every call (`7n * 10n ** 200000n` took ~10 ms).
  if (approx >= POW10_CACHE_MAX) return bigintDigitsLarge(n, hex);
  while (n < pow10(approx - 1)) approx--;
  while (n >= pow10(approx)) approx++;
  return approx;
}

/**
 * Decimal digit count of a bigint whose power-of-ten boundary is too large to
 * cache. `log10(n)` is estimated from the top 13 hex digits (52 bits, exact in
 * a double) and the length of the rest, with a margin that covers the double
 * rounding of the estimate. When the margin straddles an integer `k`, the
 * estimate cannot tell `10^k - 1` from `10^k`, and one exact comparison against
 * `10^k` settles it; a digit count off by one would corrupt `cmp` and
 * `toPrecision`, as in the small-`n` ladder above.
 */
function bigintDigitsLarge(n: bigint, hex: string): number {
  const shift = (hex.length - 13) * 4;
  const log10 =
    Math.log10(parseInt(hex.slice(0, 13), 16)) + shift * Math.LOG10E * Math.LN2;
  // The truncated tail is below 2^-48 relative (1.5e-15 in log10), and the
  // `shift * log10(2)` product carries ~3e-16 relative error. A truncated
  // 14-digit log10(2) is off by 1.2e-15 per unit of `shift`: `10^99999` then
  // counted one digit short.
  const margin = 1e-14 + log10 * 1e-15;
  const k = Math.floor(log10 + margin);
  if (Math.floor(log10 - margin) === k) return k + 1;
  return n >= pow10(k) ? k + 1 : k;
}

// On Node 26, splitting is consistently faster for exp at 50 decimal digits
// and above. The kernel precision includes the caller's guard bits.
const EXP_TAYLOR_SPLIT_MIN_BITS = 224;

/** Sum the reduced Taylor series term by term at low precision. */
function fpexpTaylor(r: bigint, scale: bigint, shift: bigint): bigint {
  let sum = scale + r;
  let term = r;
  for (let n = 2; ; n++) {
    term = ((term * r) >> shift) / BigInt(n);
    if (term === 0n) return sum;
    sum += term;
  }
}

function expTaylorDegree(bits: number, argumentShift: number): number {
  // |r/scale| < 2^-argumentShift. Bound each term by also taking at least
  // floor(log2(n)) bits from division by n. Once a term is below half an
  // internal ULP, the remaining tail is below one ULP.
  let degree = 0;
  let termBits = bits;
  for (let n = 1; ; n++) {
    termBits -= argumentShift + (31 - Math.clz32(n));
    if (termBits <= -1) break;
    degree = n;
  }
  return degree;
}

function fpexpTaylorSplit(
  r: bigint,
  bits: number,
  rBits: number,
  scale: bigint
): bigint {
  const B = BigInt(bits);
  const degree = expTaylorDegree(bits, bits - rBits);
  if (degree < 2) return scale + r;

  const blockSize = Math.ceil(Math.sqrt(degree));
  const powers = [scale, r];
  for (let i = 2; i <= blockSize; i++) {
    powers.push((powers[i - 1] * r) >> B);
  }

  // For a block starting at k with length m, factor out r^k/k! (with r
  // expressed as a real here). The block's common denominator is
  // (k+1)…(k+m). Its coefficient for each power j is the shorter product
  // (k+j+1)…(k+m). Compute these products backwards so inside each block
  // the coefficients stay small and only the continuation needs a
  // full-width multiply.
  let sum = scale;
  const lastBlock = Math.floor((degree - 1) / blockSize) * blockSize;
  for (let k = lastBlock; k >= 0; k -= blockSize) {
    const length = Math.min(blockSize, degree - k);
    let numerator =
      k === lastBlock ? powers[length] : (sum * powers[length]) >> B;
    let denominator = 1n;
    for (let j = length - 1; j >= 1; j--) {
      denominator *= BigInt(k + j + 1);
      numerator += denominator * powers[j];
    }
    denominator *= BigInt(k + 1);
    sum = scale + numerator / denominator;
  }
  return sum;
}

/**
 * Fixed-point exponential: compute exp(x/2^bits) * 2^bits.
 *
 * Uses bit-burst evaluation for long reduced arguments. Otherwise uses
 * a Taylor series with √-depth argument reduction (halving) and repeated
 * squaring to reconstruct the full result. The argument is brought down to
 * ≈ 2^−targetHalvings so the series converges in
 * O(√bits) terms, then squared back up `targetHalvings` times.
 *
 * Precision contract: the result is accurate to the requested scale `bits`.
 * Each squaring amplifies rounding error ~2×, so the whole computation runs at
 * an internally-elevated scale `bits + guard` (guard = targetHalvings + 8) and
 * the result is downshifted (rounded) back to `bits`. This makes the reduction
 * self-contained — callers pass their natural `bits` and inherit both the
 * speedup and the guard, exactly as the old caller-carries-guard wrapper did,
 * but without every caller having to size the guard itself.
 *
 * @param x  Fixed-point input (represents x/2^bits)
 * @param bits  The base-2 scale exponent
 * @returns  exp(x/2^bits) * 2^bits as a bigint
 */
export function fpexp(x: bigint, bits: number): bigint {
  // exp(0) = 1
  if (x === 0n) return 1n << BigInt(bits);

  // Binary splitting pays off for long, reduced inputs. Bound the
  // exact intermediates on engines with a limit on BigInt size. Other
  // callers retain the general reduction below.
  if (bits >= 5000 && bits <= 200_000) {
    // After 12 halvings the first 48 fractional bits include 36 bits
    // of the input fraction. Skip the squarings for a tiny magnitude.
    const head = bigintAbs(x) >> BigInt(bits - 36);
    if (head > 0n && head < (4n << 36n)) return expBitBurst(x, bits);
  }

  // Elevated internal scale. `targetHalvings` extra halvings shorten the Taylor
  // series to O(√bits) terms; `guard` guard bits absorb the ~2^targetHalvings
  // error amplification of the squaring-back phase (and the final downshift's
  // rounding).
  // At high precision rectangular splitting makes a longer Taylor series
  // cheaper than the extra full-width squarings (see DECIMAL-KERNELS.md).
  const depth = bits >= 3000 ? 0.35 : 0.7;
  const targetHalvings = Math.round(depth * Math.sqrt(bits));
  const guard = targetHalvings + 8;
  const bits2 = bits + guard;
  const B = BigInt(bits2);
  const scale = 1n << B;

  // Lift the input to the elevated scale.
  const g = BigInt(guard);
  let r = x << g;

  // Argument reduction: halve until |r/scale| < 2^−targetHalvings. The shift
  // count is derived from the ACTUAL magnitude of r, so a small argument (e.g.
  // fpln's seed near ln 1 = 0) is never over-reduced to 0 — the shift
  // always leaves ~bits2 − targetHalvings significant bits. Sign is carried
  // separately (a right-shift of a negative bigint would round toward −∞).
  const neg = r < 0n;
  let ra = neg ? -r : r;
  const inputBits = bitLength(ra);
  const kExtra = Math.max(0, inputBits - bits2 + targetHalvings);
  ra >>= BigInt(kExtra);
  r = neg ? -ra : ra;

  let sum =
    bits >= EXP_TAYLOR_SPLIT_MIN_BITS
      ? fpexpTaylorSplit(r, bits2, inputBits - kExtra, scale)
      : fpexpTaylor(r, scale, B);

  // Squaring phase: exp(x/scale) = exp((x/scale)/2^kExtra)^(2^kExtra).
  for (let i = 0; i < kExtra; i++) {
    sum = (sum * sum) >> B;
  }

  // Downshift from the elevated scale back to `bits`, rounding to nearest.
  return (sum + (1n << (g - 1n))) >> g;
}

// Near 80,000 decimal digits the two kernels are close on V8. Switching
// here also keeps the exact seed polynomial below the JSC BigInt limit.
const LN_AGM_MIN_BITS = 270000;

export function fpln(x: bigint, bits: number): bigint {
  const scale = 1n << BigInt(bits);
  // Defense in depth: a non-positive input is a caller bug (callers
  // range-reduce so the kernel only sees O(1) positive values). A zero
  // input used to hang forever in the sqrt-reduction loop (fpsqrt(0) = 0).
  if (x <= 0n) throw new RangeError('fpln: input must be positive');

  // ln(1) = 0
  if (x === scale) return 0n;

  return bits >= LN_AGM_MIN_BITS ? fplnAGM(x, bits) : fplnDirect(x, bits);
}

// Evaluate exp(a / 2^h) on a grid of 2^work. Binary splitting keeps
// the numerators short near the leaves and needs just one division.
function expDyadic(a: bigint, h: number, work: number): bigint {
  const scale = 1n << BigInt(work);
  if (a === 0n) return scale;
  const degree = expTaylorDegree(work, h - bitLength(a));
  if (degree === 0) return scale;
  // Equal-length subtrees use the same power.
  const powers = [1n, a];

  // On (i, j], return Q = j!/i! and T such that T / (Q·2^(h(j-i)))
  // equals the sum of (a/2^h)^k · i!/(i+k)! for k = 1,…,j-i.
  function split(i: number, j: number): [bigint, bigint] {
    if (j === i + 1) return [BigInt(j), a];
    const mid = Math.floor((i + j) / 2);
    const [q, u] = split(i, mid);
    const [r, v] = split(mid, j);
    const power = (powers[mid - i] ??= a ** BigInt(mid - i));
    return [q * r, ((u * r) << BigInt(h * (j - mid))) + power * v];
  }

  const [q, t] = split(0, degree);
  return scale + (t << BigInt(work - h * degree)) / q;
}

// The logarithm seed a/2^52 needs only one chunk after 12 halvings.
function expLogSeed(a: bigint, bits: number): bigint {
  return expRestore(expDyadic(a, 64, bits + 24), bits);
}

// Split x/2^(bits+12) at 48, 96, 192, … fractional bits. Each new
// chunk starts twice as far out, so its Taylor degree roughly halves
// as the denominator doubles. The first prefix carries the sign, and
// differences of successive prefixes telescope exactly even for x < 0.
function expBitBurst(x: bigint, bits: number): bigint {
  const end = bits + 12;
  const work = end + 12;
  let h = 48;
  let prefix = x >> BigInt(end - h);
  let sum = expDyadic(prefix, h, work);
  while (h < end) {
    const next = Math.min(2 * h, end);
    const head = x >> BigInt(end - next);
    const chunk = head - (prefix << BigInt(next - h));
    if (chunk !== 0n)
      sum = (sum * expDyadic(chunk, next, work)) >> BigInt(work);
    prefix = head;
    h = next;
  }
  return expRestore(sum, bits);
}

// Twelve extra bits absorb the squarings and twelve cover truncation
// in the individual factors and products.
function expRestore(sum: bigint, bits: number): bigint {
  const B = BigInt(bits + 24);
  for (let i = 0; i < 12; i++) sum = (sum * sum) >> B;
  return (sum + (1n << 23n)) >> 24n;
}

/**
 * Direct-log fixed-point natural logarithm (machine-seed + log1p correction).
 *
 * ln(v) = y₀ + log1p(v·e^{−y₀} − 1), where y₀ = Math.log(v) is a ~48-bit-accurate
 * float64 seed. Because v·e^{−y₀} = 1 + ε with ε ≈ 2^{−48}, the correction
 * log1p(ε) = 2·atanh(ε/(2+ε)) needs only ≈ bits/96 series terms (each step
 * multiplies by u² with u ≈ ε/2).
 *
 * For longer corrections, rectangular splitting reduces the number of
 * wide products from linear to roughly twice the square root of the term
 * count. Short corrections cost less to accumulate directly.
 *
 * @param x  Fixed-point input (represents x/2^bits), positive and O(1) (callers
 *           range-reduce so the kernel only sees values ≈ [1, 10]).
 * @param bits  The base-2 scale exponent.
 * @returns  ln(x/2^bits) * 2^bits as a bigint.
 */
function fplnDirect(x: bigint, bits: number): bigint {
  const B = BigInt(bits);
  const scale = 1n << B;

  // Overflow-safe ~48-bit float seed y₀ ≈ ln(x/scale)·scale. Extract the top
  // ~52 bits of x so Number() stays finite even when 2^bits overflows a double
  // (bits ≥ 1024); the log1p correction restores full precision regardless.
  const shift = BigInt(Math.max(0, bits - 52));
  const unit = bits >= 52 ? 2 ** 52 : Number(scale);
  const seed = BigInt(Math.round(Math.log(Number(x >> shift) / unit) * unit));
  const y0Fp = seed << shift;

  // p = v·exp(−y₀) ≈ 1. At low precision the general kernel costs less
  // than building the binary splitting tree.
  const exp = bits >= 1400 ? expLogSeed(-seed, bits) : fpexp(-y0Fp, bits);
  const p = (x * exp) >> B;
  const eps = p - scale; // ε·scale (may be negative if y₀ overshot ln v)

  // log1p(ε) = 2·atanh(u), u = ε/(2+ε). The atanh terms all share u's sign, so
  // sum in magnitude: an arithmetic right-shift of a negative bigint floors
  // toward −∞ and sticks at −1 instead of reaching 0, which would never
  // terminate the loop.
  const u = (eps << B) / (p + scale);
  const uAbs = u < 0n ? -u : u;
  if (bits >= 2048) {
    // |u| < 2^-d. At m terms the remaining tail is bounded by
    // |u|^(2m+1) / (1-u²), below one grid unit for d >= 1.
    const d = bits - bitLength(uAbs);
    const terms = d >= 1 ? Math.ceil(bits / (2 * d)) : 0;
    if (terms >= 20) {
      const correction = oddSeriesRectangular(uAbs, B, scale, terms, d, true);
      return y0Fp + (u < 0n ? -2n : 2n) * correction;
    }
  }
  const u2 = (uAbs * uAbs) >> B;
  let term = uAbs;
  let sum = uAbs;
  for (let n = 3n; ; n += 2n) {
    term = (term * u2) >> B;
    if (term === 0n) break;
    sum += term / n;
  }

  return y0Fp + (u < 0n ? -2n : 2n) * sum;
}

/**
 * ln(2) · 2^bits from the table or binary splitting, independently of AGM.
 * Cache the highest precision and downshift for lower requests.
 */
let _ln2Cache: { bits: number; value: bigint } | null = null;
export function lnTwoFixed(bits: number): bigint {
  if (_ln2Cache !== null) {
    if (_ln2Cache.bits === bits) return _ln2Cache.value;
    if (_ln2Cache.bits > bits)
      return _ln2Cache.value >> BigInt(_ln2Cache.bits - bits);
  }
  const neededDigits = Math.ceil(bits * LOG10_2) + 12;
  let value: bigint;
  if (neededDigits <= LN2_DIGITS.length) {
    // Table path: ln2 = 0.<digits>, value = ln2·2^bits = (digits)·2^bits / 10^len
    const ds = LN2_DIGITS.slice(0, neededDigits);
    value = (BigInt(ds) << BigInt(bits)) / pow10(ds.length);
  } else {
    // Beyond the table: binary splitting (cheap at any precision).
    value = ln2ChudnovskyBits(bits);
  }
  _ln2Cache = { bits, value };
  return value;
}

/**
 * AGM logarithm (Sasaki–Kanada): for s large, ln(s) = π / (2·AGM(1, 4/s)).
 * We pick m so s = (x/2^bits)·2^m is large enough (≥ 2^(bits/2+3)), compute
 * ln(s) via the arithmetic-geometric mean, then ln(x/2^bits) = ln(s) − m·ln2.
 *
 * The AGM converges quadratically once the operands have similar sizes.
 * Both π and ln 2 are cached.
 */
function fplnAGM(x: bigint, bits: number): bigint {
  // Scale the input by 2^m so L = s/4 is large. By homogeneity,
  // ln(s) ≈ π·L / (2·AGM(L, 1)). Keep guard bits for the shifts below.
  const m = Math.max(2, Math.ceil(bits / 2 + 4 - (bitLength(x) - bits)));
  const work = bits + 24;
  const L = x << BigInt(m - 2 + 24);
  let a = L;
  let b = 1n << BigInt(work);
  let shifted = 0n;
  let excess = bitLength(a) - 1 - work;

  // In units of 2^work, a ≥ 2^excess and b ≥ 1. The next geometric
  // mean is at least 2^(excess/2), so both means can drop floor(excess/2)
  // low bits when excess is positive. The arithmetic mean is at least a/2.
  const limit = 1n << BigInt(Math.floor(work / 2));
  while (a - b > limit) {
    const drop = Math.max(0, Math.floor(excess / 2));
    const next = (a + b) >> BigInt(1 + drop);
    b = bigintSqrt((a * b) >> BigInt(2 * drop));
    a = next;
    shifted += BigInt(drop);
    excess -= 1 + drop;
  }

  // The next means differ by (a-b)² / (2(√a+√b)²), now below one
  // grid unit. Use their arithmetic bound and scale L by the same shifts.
  const lnS = (fppi(bits) * (L >> shifted)) / (a + b);
  // ln(value) = ln(s) − m·ln2.
  return lnS - BigInt(m) * lnTwoFixed(bits);
}

// ================================================================
// Fixed-point PI constant
// ================================================================

/** PI digits without decimal point (2370 digits). */
export const PI_DIGITS =
  '3' +
  '1415926535897932384626433832795028841971693993751058209749445923078164062862089986280348253421170679' +
  '8214808651328230664709384460955058223172535940812848111745028410270193852110555964462294895493038196' +
  '4428810975665933446128475648233786783165271201909145648566923460348610454326648213393607260249141273' +
  '7245870066063155881748815209209628292540917153643678925903600113305305488204665213841469519415116094' +
  '3305727036575959195309218611738193261179310511854807446237996274956735188575272489122793818301194912' +
  '9833673362440656643086021394946395224737190702179860943702770539217176293176752384674818467669405132' +
  '0005681271452635608277857713427577896091736371787214684409012249534301465495853710507922796892589235' +
  '4201995611212902196086403441815981362977477130996051870721134999999837297804995105973173281609631859' +
  '5024459455346908302642522308253344685035261931188171010003137838752886587533208381420617177669147303' +
  '5982534904287554687311595628638823537875937519577818577805321712268066130019278766111959092164201989' +
  '3809525720106548586327886593615338182796823030195203530185296899577362259941389124972177528347913151' +
  '557485724245415069595082953311686172785588907509838175463746493931925506040092770167113900984882401285836160356370766010471018194295559619894676783744944825537977472684710404753464620804668425906949129331367702898915210475216205696602405803815019351125338243003558764024749647326391419927260426992279678235478163600934172164121992458631503028618297455570674983850549458858692699569092721079750930295532116534498720275596023648066549911988183479775356636980742654252786255181841757467289097777279380008164706001614524919217321721477235014144197356854816136115735255213347574184946843852332390739414333454776241686251898356948556209921922218427255025425688767179049460165346680498862723279178608578438382796797668145410095388378636095068006422512520511739298489608412848862694560424196528502221066118630674427862203919494504712371378696095636437191728746776465757396241389086583264599581339047802759009946576407895126946839835259570982582262052248940772671947826848260147699090264013639443745530506820349625245174939965143142980919065925093722169646151570985838741059788595977297549893016175392846813826868386894277415599185592524595395943104997252468084598727364469584865383673622262609912460805124388439045124413654976278079771569143599770012961608944169486855584840635';

const LOG10_2 = Math.log10(2); // ≈ 0.30103

/**
 * Fractional digits of ln(2) (2400 digits, no leading "0."). For higher
 * precisions lnTwoFixed uses binary splitting.
 */
const LN2_DIGITS =
  '693147180559945309417232121458176568075500134360255254120680009493393621969694715605863326996418687542001481020570685733685520235758130557032670751635075961930727570828371435190307038623891673471123350115364497955239120475172681574932065155524734139525882950453007095326366642654104239157814952043740430385500801944170641671518644712839968171784546957026271631064546150257207402481637773389638550695260668341137273873722928956493547025762652098859693201965058554764703306793654432547632744951250406069438147104689946506220167720424524529612687946546193165174681392672504103802546259656869144192871608' +
  '293803172714367782654877566485085674077648451464439940461422603193096735402574446070308096085047486638523138181676751438667476647890881437141985494231519973548803751658612753529166100071053558249879414729509293113897155998205654392871700072180857610252368892132449713893203784393530887748259701715591070882368362758984258918535302436342143670611892367891923723146723217205340164925687274778234453534764811494186423867767744060695626573796008670762571991847340226514628379048830620330611446300737194890027436439650025809365194430411911506080948793067865158870900605203468429736193841289652556539686022' +
  '194122924207574321757489097706752687115817051137009158942665478595964890653058460258668382940022833005382074005677053046787001841624044188332327983863490015631218895606505531512721993983320307514084260914790012651682434438935724727882054862715527418772430024897945401961872339808608316648114909306675193393128904316413706813977764981769748689038877899912965036192707108892641052309247839173735012298424204995689359922066022046549415106139187885744245577510206837030866619480896412186807790208181588580001688115973056186676199187395200766719214592236720602539595436541655311295175989940056000366513567' +
  '569051245926825743946483168332624901803824240824231452306140963805700702551387702681785163069025513703234053802145019015374029509942262995779647427138157363801729873940704242179972266962979939312706935747240493386530879758721699645129446491883771156701678598804981838896784134938314014073166472765327635919233511233389338709513209059272185471328975470797891384445466676192702885533423429899321803769154973340267546758873236778342916191810430116091695265547859732891763545556742863877463987101912431754255888301206779210280341206879759143081283307230300883494705792496591005860012341561757413272465943';

// ================================================================
// PI via Chudnovsky binary splitting (for precision beyond the table)
// ================================================================

// 1/π = 12 Σ (−1)^k (6k)!(A + Bk) / ((3k)!(k!)³ C^(3k+3/2)), C = 640320.
// Computed by binary splitting: bs(a,b) returns (P, Q, T) with the partial
// sum over [a,b) equal to T/Q (the per-term constants folded in), so the whole
// series needs a single final big division. ~14.18 decimal digits per term.
const CHUD_A = 13591409n;
const CHUD_B = 545140134n;
const CHUD_C3_OVER_24 = 10939058860032000n; // 640320³ / 24
const CHUD_BITS_PER_TERM = 47.11; // 14.18 · log2(10)

function chudBS(a: number, b: number): [bigint, bigint, bigint] {
  if (b - a === 1) {
    let Pab: bigint;
    let Qab: bigint;
    if (a === 0) {
      Pab = 1n;
      Qab = 1n;
    } else {
      // factors are < 2^53 for any realistic term count, so Number is exact
      Pab = BigInt(6 * a - 5) * BigInt(2 * a - 1) * BigInt(6 * a - 1);
      const A = BigInt(a);
      Qab = A * A * A * CHUD_C3_OVER_24;
    }
    let Tab = Pab * (CHUD_A + CHUD_B * BigInt(a));
    if (a & 1) Tab = -Tab;
    return [Pab, Qab, Tab];
  }
  const m = (a + b) >> 1;
  const [Pam, Qam, Tam] = chudBS(a, m);
  const [Pmb, Qmb, Tmb] = chudBS(m, b);
  return [Pam * Pmb, Qam * Qmb, Qmb * Tam + Pam * Tmb];
}

/** Number of terms to reach `bits` of precision (with a small guard). */
function chudTerms(bits: number): number {
  return Math.max(2, Math.floor(bits / CHUD_BITS_PER_TERM) + 3);
}

/** π · 2^bits via Chudnovsky (no table-size ceiling). */
export function piChudnovskyBits(bits: number): bigint {
  const [, Q, T] = chudBS(0, chudTerms(bits));
  // 12/C^(3/2) = 1/(426880·√10005); one = 2^bits; sqrtC = isqrt(10005·one²).
  const one = 1n << BigInt(bits);
  const sqrtC = bigintSqrt(10005n * one * one);
  return (Q * 426880n * sqrtC) / T;
}

/** floor(π · 10^digits) via Chudnovsky. */
export function piChudnovskyDecimal(digits: number): bigint {
  const [, Q, T] = chudBS(0, chudTerms(Math.ceil(digits / LOG10_2)));
  const one = pow10(digits);
  const sqrtC = bigintSqrt(10005n * one * one);
  return (Q * 426880n * sqrtC) / T;
}

// ----------------------------------------------------------------
// ln(2) via binary splitting of the atanh series (no table ceiling)
// ----------------------------------------------------------------

// ln 2 = 2·atanh(1/3) = (2/3)·Σ_{k≥0} (1/9)^k / (2k+1).  Each term shrinks by
// 9× (≈ log2(9) = 3.17 bits/term). Binary splitting sums the rational terms as
// a fraction T/Q per block (the per-term ratio is (2k−1)/(9(2k+1))).
function ln2BS(a: number, b: number): [bigint, bigint, bigint] {
  if (b - a === 1) {
    const P = a === 0 ? 1n : BigInt(2 * a - 1);
    const Q = a === 0 ? 1n : 9n * BigInt(2 * a + 1);
    return [P, Q, P]; // term factor is 1, so T = P
  }
  const m = (a + b) >> 1;
  const [Pam, Qam, Tam] = ln2BS(a, m);
  const [Pmb, Qmb, Tmb] = ln2BS(m, b);
  return [Pam * Pmb, Qam * Qmb, Qmb * Tam + Pam * Tmb];
}

/** ln(2) · 2^bits via binary splitting (accurate at any precision). */
export function ln2ChudnovskyBits(bits: number): bigint {
  const n = Math.max(2, Math.ceil(bits / 3.169925) + 5); // log2(9) ≈ 3.17 bits/term
  // One fraction for the entire series outgrows JavaScriptCore's BigInt
  // limit at 50,000 decimal digits. Sum blocks with 16 guard bits. For
  // i > 0, ln2BS(i, end) gives terms relative to term i−1, whose
  // denominator is (2i−1)·9^(i−1). The initial block starts with 1.
  const block = 4096;
  let sum = 0n;
  for (let i = 0; i < n; i += block) {
    const [, q, t] = ln2BS(i, Math.min(n, i + block));
    const factor = i === 0 ? 1n : BigInt(2 * i - 1) * 9n ** BigInt(i - 1);
    sum += (t << BigInt(bits + 17)) / (3n * q * factor);
  }
  return sum >> 16n;
}

/**
 * Return PI as a base-2 fixed-point bigint at the given scale: fppi / 2^bits ≈ π.
 *
 * Uses the hardcoded PI_DIGITS table while it suffices (instant), and falls
 * back to on-demand Chudnovsky binary splitting beyond it — so there is no
 * precision ceiling. The cache keeps π at the highest `bits` requested and
 * serves any lower request by an exact right-shift ("compute high, downshift
 * for lower", base-2 making the downshift free).
 */
let _fppiCache: { bits: number; value: bigint } | null = null;

function fppi(bits: number): bigint {
  if (_fppiCache !== null) {
    if (_fppiCache.bits === bits) return _fppiCache.value;
    if (_fppiCache.bits > bits)
      return _fppiCache.value >> BigInt(_fppiCache.bits - bits);
  }
  const value = computeFppi(bits);
  _fppiCache = { bits, value };
  return value;
}

function computeFppi(bits: number): bigint {
  // We need ~bits·log10(2) decimal digits of PI, plus guard digits.
  const neededDigits = Math.ceil(bits * LOG10_2) + 12;
  if (neededDigits + 1 <= PI_DIGITS.length) {
    // Table path: PI ≈ piInt · 10^(-fracDigits), result = (piInt << bits)/10^frac
    const digits = PI_DIGITS.slice(0, neededDigits + 1); // +1 for the "3"
    const piInt = BigInt(digits);
    return (piInt << BigInt(bits)) / pow10(digits.length - 1);
  }
  // Beyond the table: compute on demand.
  return piChudnovskyBits(bits);
}

// ================================================================
// Fixed-point sincos (simultaneous sin and cos)
// ================================================================

// Whole-call timings favor shared powers from about 35–50 decimal digits.
const SINCOS_RECTANGULAR_BITS = 192;

function sincosTaylor(r: bigint, B: bigint, scale: bigint): [bigint, bigint] {
  let sin = r;
  let cos = scale;
  let sinTerm = r;
  let cosTerm = scale;
  const square = r * r;
  const shift = 2n * B;
  for (let n = 2; ; n += 2) {
    const degree = BigInt(n);
    cosTerm = ((cosTerm * square) >> shift) / (degree * (degree - 1n));
    // The sine term is at most the cosine term: r/scale is below one,
    // and its factorial denominator has one additional factor.
    if (cosTerm === 0n) break;
    sinTerm = ((sinTerm * square) >> shift) / (degree * (degree + 1n));
    if (n % 4 === 2) {
      cos -= cosTerm;
      sin -= sinTerm;
    } else {
      cos += cosTerm;
      sin += sinTerm;
    }
    if (sinTerm === 0n) break;
  }
  return [sin, cos];
}

// In a descending Horner evaluation, the block at k still has a factor
// t^k outside it. If |t| <= 2^-d, it needs k*d fewer fractional bits.
// Reuse the full table for short operands where shifting costs more than
// it saves. The constant term at k = 0 always uses the full grid.
function blockPowers(powers: bigint[], drop: bigint): bigint[] {
  return drop === 0n ? powers : powers.map((v) => v >> drop);
}

/**
 * Evaluate cos(t) and sin(t)/t as polynomials in z = -t². Rectangular
 * splitting shares the powers within each block and uses Horner's rule
 * between blocks, leaving only O(√terms) full-width multiplications.
 */
function sincosRectangular(
  r: bigint,
  bits: number,
  B: bigint,
  scale: bigint
): [bigint, bigint] {
  const argumentBits = bits - bitLength(r);
  let terms = 1;
  let factorialBits = 1; // log2(2!)
  // Bound the first omitted cosine term using |t| < 2^-argumentBits.
  // The sine polynomial has larger denominators and shares the same bound.
  while (2 * terms * argumentBits + factorialBits < bits + 2) {
    factorialBits += Math.floor(Math.log2(2 * terms + 1));
    factorialBits += Math.floor(Math.log2(2 * terms + 2));
    terms++;
  }
  if (terms === 1) return [r, scale];

  const step = bits >= 1600 ? 2 * argumentBits : 0;
  const blockSize = Math.ceil(Math.sqrt(terms));
  const z = -((r * r) >> B);
  const powers = [scale, z];
  for (let j = 2; j <= blockSize; j++) powers.push((powers[j - 1] * z) >> B);
  let prevBits = B;

  let cos = 0n;
  let sinc = 0n;
  for (
    let start = Math.floor((terms - 1) / blockSize) * blockSize;
    start >= 0;
    start -= blockSize
  ) {
    const drop = step ? BigInt(start * step) : 0n;
    const p = blockPowers(powers, drop);
    const blockPower = p[blockSize];
    let cosNumerator = (cos * blockPower) >> prevBits;
    let sincNumerator = (sinc * blockPower) >> prevBits;
    let cosDenominator = 1n;
    let sincDenominator = 1n;
    // Use the factorial at the next block boundary as the common
    // denominator. Walking backward builds each integer coefficient from
    // the previous one. The final block needs only its last term's factorial.
    const end = Math.min(start + blockSize, terms - 1);
    if (end < start + blockSize) {
      cosNumerator = p[end - start];
      sincNumerator = cosNumerator;
    }
    for (let j = end; j > start; j--) {
      const degree = 2n * BigInt(j);
      cosDenominator *= degree * (degree - 1n);
      sincDenominator *= (degree + 1n) * degree;
      cosNumerator += p[j - start - 1] * cosDenominator;
      sincNumerator += p[j - start - 1] * sincDenominator;
    }
    if (step) prevBits = B - drop;
    cos = cosNumerator / cosDenominator;
    sinc = sincNumerator / sincDenominator;
  }
  return [(r * sinc) >> B, cos];
}

/**
 * Compute sin(x/2^bits) and cos(x/2^bits) simultaneously, returning
 * [sin * 2^bits, cos * 2^bits] as base-2 fixed-point bigints.
 *
 * Algorithm:
 * 1. Reduce x mod 2π
 * 2. Quadrant reduction to [0, π/2]
 * 3. Double-angle halving until |arg| < scale/2
 * 4. Taylor series for small arg
 * 5. Reconstruct via double-angle formulas
 *
 * @param x  Fixed-point input (represents x/2^bits)
 * @param bits  The base-2 scale exponent
 * @returns  [sin(x/2^bits)*2^bits, cos(x/2^bits)*2^bits]
 */
export function fpsincos(x: bigint, bits: number): [bigint, bigint] {
  const B = BigInt(bits);
  const scale = 1n << B;
  // sin(0) = 0, cos(0) = 1
  if (x === 0n) return [0n, scale];

  const pi = fppi(bits);
  const twoPi = 2n * pi;
  const halfPi = pi / 2n;

  // Step 1: Reduce modulo 2π to [0, 2π)
  // For large arguments, x % twoPi loses precision because x has many
  // more bits than twoPi. Use extended precision for the reduction.
  let r: bigint;
  const absX = bigintAbs(x);
  if (absX > scale << 30n) {
    // Large argument: compute at extended precision.
    // Extra guard bits: bitLength(|x/scale|) + 64.
    const extraBits = bitLength(absX) - bits + 64;
    const extBits = bits + extraBits;
    const extX = x << BigInt(extraBits);
    const extPi = fppi(extBits);
    const extTwoPi = 2n * extPi;

    let extR = extX % extTwoPi;
    if (extR < 0n) extR += extTwoPi;

    // Scale back
    r = extR >> BigInt(extraBits);
  } else {
    r = x % twoPi;
  }
  if (r < 0n) r += twoPi;

  // Step 2: Quadrant reduction to [0, π/2]
  // Determine quadrant and adjust sign
  let sinSign = 1n;
  let cosSign = 1n;

  if (r > 3n * halfPi) {
    // Quadrant 4: [3π/2, 2π) → sin negative, cos positive, use 2π - r
    r = twoPi - r;
    sinSign = -1n;
  } else if (r > pi) {
    // Quadrant 3: [π, 3π/2] → sin negative, cos negative, use r - π
    r = r - pi;
    sinSign = -1n;
    cosSign = -1n;
  } else if (r > halfPi) {
    // Quadrant 2: [π/2, π] → sin positive, cos negative, use π - r
    r = pi - r;
    cosSign = -1n;
  }
  // else Quadrant 1: [0, π/2] — no change

  // Step 3: Double-angle halving
  // Each halving is cheap (integer divide by 2) but reconstruction costs O(M(p)).
  // Each Taylor term also costs O(M(p)). Balance the two for O(√p) total steps.
  // Error amplification in reconstruction: ~4x per step, so limit to ~18 halvings
  // to stay within the 15 guard digits (4^18 ≈ 7·10^10 ULP, ~11 digits).
  //
  // With k halvings, r/scale ≈ 0.5/2^(k-1), and Taylor needs ~p/(k·1.33) terms.
  // Both evaluators use the halving count tuned for the term-by-term series.
  // Choose k to minimize k + p/(k·1.33): optimal k ≈ √(p/1.33) ≈ 0.87·√p,
  // capped at 18 for error safety.
  const p = Math.round(bits * LOG10_2); // ≈ decimal precision
  const targetK = Math.min(18, Math.max(2, Math.ceil(0.87 * Math.sqrt(p))));
  let k = 0;
  // Halve until r < scale / 2^targetK (roughly)
  const threshold = scale >> BigInt(targetK);
  while (r > threshold) {
    r = r / 2n;
    k++;
  }

  // Step 4: Evaluate the two Taylor series on the reduced argument.
  let [sinVal, cosVal] =
    bits >= SINCOS_RECTANGULAR_BITS
      ? sincosRectangular(r, bits, B, scale)
      : sincosTaylor(r, B, scale);

  // Step 5: Reconstruct via double-angle formulas
  // sin(2θ) = 2·sin(θ)·cos(θ)
  // cos(2θ) = 2·cos²(θ) - 1
  for (let i = 0; i < k; i++) {
    const newSin = (2n * sinVal * cosVal) >> B;
    const newCos = ((2n * cosVal * cosVal) >> B) - scale;
    sinVal = newSin;
    cosVal = newCos;
  }

  return [sinSign * sinVal, cosSign * cosVal];
}

// ================================================================
// Fixed-point atan
// ================================================================

/**
 * Evaluate atan(t) or atanh(t) in blocks of powers of t², using Horner's rule
 * between blocks. The power table and Horner steps reduce the number
 * of full-width multiplications to O(√terms).
 *
 * Four consecutive terms share one division by the product of their
 * denominators, which stays below 2⁵³ and so is one limb: a division of
 * a wide bigint by one limb costs much more than a multiplication by one
 * limb, most of all on ARM64, which has no 128-by-64-bit divide.
 */
function oddSeriesRectangular(
  r: bigint,
  B: bigint,
  scale: bigint,
  terms: number,
  argumentBits: number,
  hyperbolic = false
): bigint {
  // Unlike exp and sincos, these coefficients have no factorial decay.
  // Keep one extra bit per term so rounding errors still shrink when r
  // is just below a power of two.
  const step = B >= 1600n ? 2 * argumentBits - 1 : 0;
  // A multiple of 4, so that each group of four starts at an even k (+).
  const blockSize = 4 * Math.ceil(((step ? 0.6 : 1) * Math.sqrt(terms)) / 4);
  const z = (r * r) >> B;
  const powers = [scale, z];
  for (let j = 2; j <= blockSize; j++) powers.push((powers[j - 1] * z) >> B);
  // The block polynomial alternates. Negating its odd powers gives
  // atanh, leaving the even block multiplier unchanged.
  if (hyperbolic) {
    for (let j = 1; j < blockSize; j += 2) powers[j] = -powers[j];
  }
  let prevBits = B;

  let sum = 0n;
  for (
    let start = Math.floor((terms - 1) / blockSize) * blockSize;
    start >= 0;
    start -= blockSize
  ) {
    const drop = step ? BigInt(start * step) : 0n;
    const p = blockPowers(powers, drop);
    sum = (sum * p[blockSize]) >> prevBits;
    if (step) prevBits = B - drop;
    const count = Math.min(blockSize, terms - start);
    let j = 0;
    for (; j + 3 < count; j += 4) {
      // zʲ/a − zʲ⁺¹/b + zʲ⁺²/c − zʲ⁺³/d over the common denominator abcd
      const a = 2 * (start + j) + 1;
      const b = a + 2;
      const c = a + 4;
      const d = a + 6;
      const ab = a * b;
      const cd = c * d;
      const abcd = ab * cd;
      // From about 4,870 terms (d > 9741) the product is not exact: the
      // remaining terms take one division each.
      if (!Number.isSafeInteger(abcd)) break;
      sum +=
        (p[j] * BigInt(b * cd) -
          p[j + 1] * BigInt(a * cd) +
          p[j + 2] * BigInt(ab * d) -
          p[j + 3] * BigInt(ab * c)) /
        BigInt(abcd);
    }
    for (; j < count; j++) {
      const k = start + j;
      const term = p[j] / BigInt(2 * k + 1);
      if (k % 2 === 0) sum += term;
      else sum -= term;
    }
  }
  return (r * sum) >> B;
}

/**
 * Compute atan(x/2^bits) * 2^bits as a base-2 fixed-point bigint.
 *
 * Algorithm:
 * 1. Handle sign: atan(-x) = -atan(x)
 * 2. If |x| > scale (i.e., |x/scale| > 1): atan(x) = π/2 - atan(scale²/x)
 * 3. Halve until the reduced magnitude meets the precision-dependent cutoff.
 * 4. Taylor series: atan(r) = r - r³/3 + r⁵/5 - ...
 *
 * @param x  Fixed-point input (represents x/2^bits)
 * @param bits  The base-2 scale exponent
 * @returns  atan(x/2^bits) * 2^bits
 */
export function fpatan(x: bigint, bits: number): bigint {
  if (x === 0n) return 0n;

  // Handle sign
  if (x < 0n) return -fpatan(-x, bits);

  const B = BigInt(bits);
  const scale = 1n << B;

  // If x/scale > 1, use atan(x/scale) = π/2 - atan(scale/x)
  // In fixed-point: atan(x) = halfPi - atan(scale² / x); scale² = scale << bits.
  if (x > scale) {
    const reciprocal = (scale << B) / x; // scale²/x represents scale/x in fp
    return (fppi(bits) >> 1n) - fpatan(reciprocal, bits);
  }

  // More halvings pay for their square roots and divisions at high precision
  // by shortening the Taylor series.
  const threshold = bits >= 1700 ? (3n * scale) / 40n : (4n * scale) / 10n;
  let halvings = 0;
  let r = x;

  while (r > threshold) {
    // We want r_new/scale = (r/scale) / (1 + sqrt(1 + (r/scale)²))
    // val/scale = 1 + (r/scale)² = (scale² + r²)/scale², so val = (scale² + r²) >> bits
    const r2 = r * r;
    const val = ((scale << B) + r2) >> B;
    const sqrtVal = fpsqrt(val, bits); // sqrt(1 + t²) * scale
    r = (r << B) / (scale + sqrtVal);
    halvings++;
  }

  // Direct accumulation has less overhead at low precision or for short series.
  if (bits >= 512 && r !== 0n) {
    // If t < 2^-argumentBits, the first omitted term in atan(t)/t
    // has magnitude below one unit on the working grid.
    const argumentBits = bits - bitLength(r);
    const terms = Math.ceil(bits / (2 * argumentBits));
    if (terms >= 24) {
      const angle = oddSeriesRectangular(r, B, scale, terms, argumentBits);
      return angle << BigInt(halvings);
    }
  }

  // Taylor series: atan(t) = t - t³/3 + t⁵/5 - t⁷/7 + ...
  // In fixed-point: result = r - r³/(3·scale²) + r⁵/(5·scale⁴) - ...
  // Incremental: term_n = term_{n-2} * (-r²) >> 2·bits  and divide by odd number
  let sum = r;
  let term = r;
  const r2 = r * r;
  const B2 = 2n * B; // dividing by scale² is a >> (2·bits) shift

  for (let n = 3; ; n += 2) {
    term = (term * r2) >> B2;
    if (term === 0n) break;
    // Late division by n: the per-term truncation error is < 1 ULP each,
    // so total error is bounded by ~nTerms/2 ULP — well within the 15 guard digits.
    if (n % 4 === 3) {
      sum -= term / BigInt(n);
    } else {
      sum += term / BigInt(n);
    }
  }

  // Undo halvings: atan(x) = 2^halvings * atan(r)
  for (let i = 0; i < halvings; i++) {
    sum = 2n * sum;
  }

  return sum;
}
