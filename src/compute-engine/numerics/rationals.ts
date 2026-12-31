import { BigDecimal } from '../../big-decimal/index.js';
import { bigintDigits, bitLength, pow10 } from '../../big-decimal/utils.js';
import { canonicalInteger, gcd, lcm } from './numeric.js';
import {
  gcd as bigGcd,
  lcm as bigLcm,
  canonicalInteger as bigCanonicalInteger,
} from './numeric-bigint.js';
import { Rational, SmallInteger } from './types.js';

export function isRational(x: unknown | null): x is Rational {
  return x !== null && Array.isArray(x);
}

export function isMachineRational(
  x: unknown | null
): x is [SmallInteger, SmallInteger] {
  return x !== null && Array.isArray(x) && typeof x[0] === 'number';
}

export function isBigRational(x: unknown | null): x is [bigint, bigint] {
  return x !== null && Array.isArray(x) && typeof x[0] === 'bigint';
}

export function isZero(x: Rational): boolean {
  // Note '==' to convert bigint to number
  return x[0] == 0;
}

export function isPositive(x: Rational): boolean {
  return x[0] > 0;
}

export function isOne(x: Rational): boolean {
  return x[0] == x[1];
}

export function isNegativeOne(x: Rational): boolean {
  return x[0] === -x[1];
}

// True if the denominator is 1
export function isInteger(x: Rational): boolean {
  // Note '==' to convert bigint to number
  return x[1] == 1;
}

export function machineNumerator(x: Rational): number {
  return Number(x[0]);
}

export function machineDenominator(x: Rational): number {
  return Number(x[1]);
}

/**
 * The double nearest the rational `x`: `0` (or `-0`) when the value is below
 * the double range, `±Infinity` when it is above it.
 *
 * When the numerator and the denominator each convert to a finite double,
 * the result is `Number(numerator) / Number(denominator)`, as it always was,
 * so every ordinary value keeps the same double bit for bit. (A bigint part
 * between `2^53` and the largest double is rounded when it is converted, so
 * that quotient is rounded twice and can be one unit in the last place from
 * the nearest double; this is kept so the doubles do not change.)
 *
 * A bigint numerator or denominator can be larger than the largest double
 * (about `1.8·10^308`). Its `Number()` is then `Infinity`, and the quotient
 * of the two conversions is wrong: `(10^400 + 1)/10^400` gave
 * `Infinity/Infinity = NaN` although its nearest double is `1`, and
 * `1/10^400` gave `0` correctly only by chance. In that case the quotient is
 * computed from the bigints (`bigRatioToFloat()`), so that a finite rational
 * always projects to a finite double, or to `0` or `±Infinity` when its
 * magnitude is out of the double range.
 */
export function rationalAsFloat(x: Rational): number {
  const n = Number(x[0]);
  const d = Number(x[1]);
  if (typeof x[0] === 'bigint' && (!Number.isFinite(n) || !Number.isFinite(d)))
    return bigRatioToFloat(x[0], x[1] as bigint);
  return n / d;
}

/**
 * The double nearest `n/d` for bigints of any size (`d ≠ 0`), computed
 * without converting `n` or `d` to a double first.
 *
 * The quotient is scaled by a power of two `2^-e` so that its integer part
 * `q` has 64 or 65 bits, one more than a double can hold. The lowest bit of
 * `q` is set when the division has a remainder, so the conversion
 * `Number(q)`, which rounds to 53 bits, rounds a truncated value that is
 * just above a halfway point in the correct direction. The scale `2^e` is
 * then applied in two steps, so that `2^(e/2)` stays in the double range
 * for every `|e|` up to about 2046; beyond that the product is `0` or
 * `±Infinity`, which is the nearest double. Multiplying by a power of two
 * is exact while the result is a normal double, so a normal result is
 * rounded once, by `Number(q)`.
 *
 * A subnormal result (below `2^-1022`) has fewer than 53 significant bits,
 * so the multiplication by `2^e` would round a second time, and two
 * roundings can give the wrong double: `(2^54 + 1)/2^1129` is just above
 * half of `2^-1074`, but `Number(q)` rounds it to exactly half, and the
 * product then rounds the tie to `0`. So when the value can be below
 * `2^-1022`, the quotient `a·2^1074/b` is rounded to an integer `k` with
 * the remainder, half to even, and the result is `k·2^-1074`, which is
 * exact. When `k` is `2^52` or more, the value is normal and takes the
 * path above.
 */
export function bigRatioToFloat(n: bigint, d: bigint): number {
  if (d === 0n) return n === 0n ? NaN : n > 0n ? Infinity : -Infinity;
  if (n === 0n) return 0;
  const negative = n < 0n !== d < 0n;
  const a = n < 0n ? -n : n;
  const b = d < 0n ? -d : d;
  const la = bitLength(a);
  const lb = bitLength(b);
  // `a/b < 2^(la - lb + 1)`, so the value can be subnormal only when
  // `la - lb + 1 <= -1022`.
  if (la - lb <= -1023) {
    const num = a << 1074n;
    let k = num / b;
    const twiceRemainder = 2n * (num - k * b);
    if (twiceRemainder > b || (twiceRemainder === b && (k & 1n) === 1n))
      k += 1n;
    if (k <= 2n ** 52n) {
      const result = Number(k) * Number.MIN_VALUE;
      return negative ? -result : result;
    }
  }
  const e = la - lb - 64;
  let q: bigint;
  if (e > 0) {
    // `⌊⌊a / 2^e⌋ / b⌋ = ⌊a / (b·2^e)⌋`, so the shift is applied to `a` alone:
    // dividing by a `b·2^e` as wide as `a` costs ~1 ms for a 200 000-digit
    // integer, a shift of `a` alone ~0.01 ms. The remainder is nonzero when
    // either division was inexact.
    const sh = BigInt(e);
    const high = a >> sh;
    q = high / b;
    if (q * b !== high || high << sh !== a) q |= 1n;
  } else {
    const num = a << BigInt(-e);
    q = num / b;
    if (q * b !== num) q |= 1n;
  }
  const half = Math.trunc(e / 2);
  const result = Number(q) * 2 ** half * 2 ** (e - half);
  return negative ? -result : result;
}

export function isNeg(x: Rational): boolean {
  return x[0] < 0;
}

export function div(lhs: Rational, rhs: Rational): Rational {
  return mul(lhs, inverse(rhs));
}

/**
 * Add a literal numeric value to a rational.
 * If the rational is a bigint, this is a hint to do the calculation in bigint
 * (no need to check `bignumPreferred()`).
 * @param lhs
 * @param rhs
 * @returns
 */
export function add(lhs: Rational, rhs: Rational): Rational {
  // A sum with an infinite or NaN operand is computed on the doubles, before
  // any promotion to bigint (`BigInt(Infinity)` throws). The rules are those
  // of IEEE 754: `∞ + 1 = ∞`, `∞ + ∞ = ∞`, `∞ − ∞ = NaN`, `NaN + x = NaN`. A
  // non-finite rational whose value is 0 (`[1, Infinity]`, the inverse of an
  // infinity) adds nothing.
  const a = nonFiniteValue(lhs);
  const b = nonFiniteValue(rhs);
  if (a !== undefined || b !== undefined) {
    if (a === 0) return b === undefined ? rhs : [b === 0 ? 0 : b, 1];
    if (b === 0) return a === undefined ? lhs : [a, 1];
    return [(a ?? 0) + (b ?? 0), 1];
  }

  const rhsNum = rhs;

  if (rhsNum === null) return lhs;

  if (isBigRational(rhsNum)) {
    lhs = [BigInt(lhs[0]), BigInt(lhs[1])];
    return [rhsNum[1] * lhs[0] + rhsNum[0] * lhs[1], rhsNum[1] * lhs[1]];
  }
  if (isBigRational(lhs)) {
    const bigRhs = [BigInt(rhsNum[0]), BigInt(rhsNum[1])];
    return [bigRhs[1] * lhs[0] + bigRhs[0] * lhs[1], bigRhs[1] * lhs[1]];
  }

  // Each product is tested, not only their sum: two products beyond the
  // safe-integer range are rounded, and can cancel to a small sum.
  const p = (rhsNum[1] as number) * (lhs[0] as number);
  const q = (rhsNum[0] as number) * (lhs[1] as number);
  const d = (rhsNum[1] as number) * (lhs[1] as number);
  if (
    Number.isSafeInteger(p) &&
    Number.isSafeInteger(q) &&
    Number.isSafeInteger(p + q) &&
    Number.isSafeInteger(d)
  )
    return [p + q, d];

  // The inputs are finite (the non-finite operands returned above), so a
  // machine sum that left the safe-integer range is computed again exactly
  // with bigints.
  return [
    BigInt(rhsNum[1]) * BigInt(lhs[0]) + BigInt(rhsNum[0]) * BigInt(lhs[1]),
    BigInt(rhsNum[1]) * BigInt(lhs[1]),
  ];
}

export function mul(lhs: Rational, rhs: Rational): Rational {
  // A non-finite machine rational cannot be promoted to bigint
  // (`BigInt(Infinity)` and `BigInt(NaN)` throw), so a product with such an
  // operand is computed on the doubles. A finite operand counts only by its
  // sign, because its double can underflow to 0 (`1/10^400`). The rules are
  // those of IEEE 754: `∞·2 = ∞`, `∞·(−2) = −∞`, `∞·0 = NaN`, `∞·∞ = ∞`,
  // `NaN·x = NaN`. A non-finite rational whose value is 0 (`[1, Infinity]`,
  // the inverse of an infinity) gives 0 with a finite operand.
  const a = nonFiniteValue(lhs);
  const b = nonFiniteValue(rhs);
  if (a !== undefined || b !== undefined) {
    const r = (a ?? rationalSign(lhs)) * (b ?? rationalSign(rhs));
    return [r === 0 ? 0 : r, 1];
  }

  if (isMachineRational(lhs) && isMachineRational(rhs)) {
    const n = lhs[0] * rhs[0];
    const d = lhs[1] * rhs[1];
    if (
      n <= 9007199254740991 &&
      n >= -9007199254740991 &&
      d <= 9007199254740991
    )
      return [n, d];

    // If we reach here, the machine product overflowed (n or d is non-finite)
    // or exceeded the safe-integer range. The inputs are guaranteed finite
    // (the non-finite guards above already returned), so promoting the finite
    // integer operands to BigInt is exact. (Do NOT map overflow to NaN here:
    // that conflates finite-input overflow with genuinely non-finite inputs.)
    return [BigInt(lhs[0]) * BigInt(rhs[0]), BigInt(lhs[1]) * BigInt(rhs[1])];
  }

  if (isMachineRational(lhs))
    return [
      BigInt(lhs[0]) * (rhs[0] as bigint),
      BigInt(lhs[1]) * (rhs[1] as bigint),
    ];
  if (isMachineRational(rhs))
    return [
      BigInt(rhs[0]) * (lhs[0] as bigint),
      BigInt(rhs[1]) * (lhs[1] as bigint),
    ];
  return [lhs[0] * rhs[0], lhs[1] * rhs[1]];
}

/**
 * The double value of a machine rational that has a non-finite part, or
 * `undefined` when both parts are finite. A bigint rational is always finite.
 *
 * The exact lane stores `+∞`, `−∞` and `NaN` as the machine rationals
 * `[Infinity, 1]`, `[-Infinity, 1]` and `[NaN, 1]`. The inverse of an
 * infinity is `[1, Infinity]` or `[-1, Infinity]`, whose value is `0` (or
 * `-0`), and the inverse of `NaN` is `[1, NaN]`, whose value is `NaN`.
 */
function nonFiniteValue(x: Rational): number | undefined {
  if (!isMachineRational(x)) return undefined;
  if (Number.isFinite(x[0]) && Number.isFinite(x[1])) return undefined;
  return x[0] / x[1];
}

/** The sign of a finite rational, from the signs of both of its parts: the
 * denominator of a rational that is not reduced can be negative. */
function rationalSign(x: Rational): number {
  return Math.sign(Number(x[0])) * Math.sign(Number(x[1]));
}

export function neg(
  x: [SmallInteger, SmallInteger]
): [SmallInteger, SmallInteger];
export function neg(x: [bigint, bigint]): [bigint, bigint];
export function neg(x: Rational): Rational;
export function neg(x: Rational): Rational {
  return [-x[0], x[1]] as Rational;
}

export function inverse(
  x: [SmallInteger, SmallInteger]
): [SmallInteger, SmallInteger];
export function inverse(x: [bigint, bigint]): [bigint, bigint];
export function inverse(x: Rational): Rational;
export function inverse(x: Rational): Rational {
  return (x[0] < 0 ? [-x[1], -x[0]] : [x[1], x[0]]) as Rational;
}

export function asMachineRational(r: Rational): [SmallInteger, SmallInteger] {
  return [Number(r[0]), Number(r[1])];
}

export function pow(r: Rational, exp: SmallInteger): Rational {
  console.assert(Number.isInteger(exp));
  // A non-finite base cannot be promoted to bigint (`BigInt(Infinity)`
  // throws), so its power is computed on the doubles, with the rules of
  // IEEE 754: `(−∞)^3 = −∞`, `(−∞)^2 = ∞`, `∞^(−1) = 0`, `∞^0 = 1`. A NaN
  // base gives NaN for every exponent, also for `0`, as `pow()` of the exact
  // numeric lane does (IEEE 754 gives `NaN^0 = 1`). The exponent is an
  // integer (see the assert above), so it is never infinite or NaN.
  const base = nonFiniteValue(r);
  if (base !== undefined) {
    if (Number.isNaN(base)) return [NaN, 1];
    const p = Math.pow(base, exp);
    return [p === 0 ? 0 : p, 1];
  }
  if (exp === 0) return [1, 1];
  if (exp < 0) {
    r = inverse(r);
    exp = -exp;
  }
  if (exp === 1) return r;

  // Always use bigint to calculate powers. Avoids underflow/overflow.

  const bigexp = BigInt(exp);
  return [BigInt(r[0]) ** bigexp, BigInt(r[1]) ** bigexp];
}

export function sqrt(r: Rational): Rational | undefined {
  const num = Math.sqrt(Number(r[0]));
  const den = Math.sqrt(Number(r[1]));
  if (Number.isInteger(num) && Number.isInteger(den)) return [num, den];

  return undefined;
}

export function rationalGcd(lhs: Rational, rhs: Rational): Rational {
  if (isMachineRational(lhs) && isMachineRational(rhs)) {
    if (lhs[1] === 1 && rhs[1] === 1) return [gcd(lhs[0], rhs[0]), 1];
    // The denominator of the gcd is the lcm of the denominators. When it is
    // past the safe integer range (the content of a long sum of `1/k²`
    // terms), the machine form is rounded, and past the double range it is
    // `Infinity`, which a later `lcm` cannot read: use the bigint form.
    const den = lcm(lhs[1], rhs[1]);
    if (Number.isSafeInteger(den)) return [gcd(lhs[0], rhs[0]), den];
  }

  if (lhs[1] === 1 && rhs[1] === 1)
    return [bigGcd(BigInt(lhs[0]), BigInt(rhs[0])), BigInt(1)];

  // The bigint `lcm` keeps the sign of the product of its operands, and an
  // unreduced rational may carry a negative denominator; the denominator of
  // the gcd is non-negative, as the machine `lcm` makes it.
  const den = bigLcm(BigInt(lhs[1]), BigInt(rhs[1]));
  return [
    bigGcd(BigInt(lhs[0]), BigInt(rhs[0])),
    den < 0n ? -den : den,
  ] as Rational;
}

// export function rationalLcm(
//   [a, b]: [number, number],
//   [c, d]: [number, number]
// ): [number, number] {
//   return [lcm(a, c), gcd(b, d)];
// }

//  Return the "reduced form" of the rational, that is a rational
// such that gcd(numer, denom) = 1 and denom > 0
//
// The numerator and the denominator must be integers. A non-integer operand
// gives `[NaN, NaN]` without an error (`[1.5, 2]` → `[NaN, NaN]`), except
// when the other operand is 1, which returns the pair unchanged. For a value
// with a decimal part, use `reducedRationalFromDecimal()`.
export function reducedRational(
  r: [SmallInteger, SmallInteger]
): [SmallInteger, SmallInteger];
export function reducedRational(r: [bigint, bigint]): [bigint, bigint];
export function reducedRational(r: Rational): Rational;
export function reducedRational(r: Rational): Rational {
  if (isMachineRational(r)) {
    // Normalize negative denominator first (before early return)
    if (r[1] < 0) r = [-r[0], -r[1]];
    if (r[0] === 1 || r[1] === 1) return r;
    if (!Number.isFinite(r[1])) return [0, 1];
    const g = gcd(r[0], r[1]);
    //  If the gcd is 0, return the rational unchanged
    return g <= 1 ? r : [r[0] / g, r[1] / g];
  }

  if (r[1] < 0) r = [-r[0], -r[1]];

  const g = bigGcd(r[0], r[1]);

  //  If the gcd is 0, return the rational unchanged
  return smallestStorage(g <= 1 ? r : [r[0] / g, r[1] / g]);
}

/** `r`, with two machine integers when both parts are safe integers. This is
 * the stored form that `reducedRational()` gives. */
export function smallestStorage(r: Rational): Rational {
  if (isMachineRational(r)) return r;
  const [n, d] = r;
  if (
    n <= Number.MAX_SAFE_INTEGER &&
    n >= Number.MIN_SAFE_INTEGER &&
    d <= Number.MAX_SAFE_INTEGER
  )
    return [Number(n), Number(d)];
  return r;
}

/**
 * Return `value / denom` as an exact reduced machine rational, or `null` if
 * no exact representation is reachable.
 *
 * `value` may have a short decimal part (e.g. a DMS angle total in seconds
 * with decimal seconds): it is scaled by a power of ten (up to 10^6) until
 * it lands on a safe integer. Returns `null` for dirty floats that never
 * scale to an integer and for magnitudes beyond safe-integer range — callers
 * should then fall back to float arithmetic rather than feed non-integers to
 * `reducedRational()`, which would produce NaN.
 */
export function reducedRationalFromDecimal(
  value: number,
  denom: SmallInteger
): [SmallInteger, SmallInteger] | null {
  if (!Number.isFinite(value)) return null;
  for (let scale = 1; scale <= 1e6; scale *= 10) {
    // Scale from `value` each time (a single rounding) rather than
    // multiplying the previous iterate by 10 (compounding roundings).
    const n = value * scale;
    if (Number.isInteger(n)) {
      if (!Number.isSafeInteger(n) || !Number.isSafeInteger(denom * scale))
        return null;
      return reducedRational([n, denom * scale]);
    }
  }
  return null;
}

/** Return a rational approximation of x */
/**
 * Approximate `x` by a rational `[n, d]` via its continued-fraction
 * convergents.
 *
 * With no `tolerance`, expand to full working precision. With a positive
 * `tolerance`, stop at the first convergent that approximates `x` to within it
 * — the rational with the smallest denominator inside the bound
 * (`rationalize(Math.sqrt(3), 1/500)` → `[26, 15]`).
 */
export function rationalize(
  x: number,
  tolerance?: number
): [n: number, d: number] | number {
  if (!Number.isFinite(x)) return x;

  const fractional = x % 1;

  if (fractional === 0) return x;

  const eps = 1.0e-15;
  const tol = tolerance !== undefined && tolerance > 0 ? tolerance : 0;
  const x0 = x;

  let a = Math.floor(x);
  let h1 = 1;
  let k1 = 0;
  let h = a;
  let k = 1;

  if (tol > 0 && Math.abs(h / k - x0) <= tol) return [h, k];

  while (x - a > eps * k * k) {
    x = 1 / (x - a);
    a = Math.floor(x);
    const h2 = h1;
    h1 = h;
    const k2 = k1;
    k1 = k;
    h = h2 + a * h1;
    k = k2 + a * k1;
    if (tol > 0 && Math.abs(h / k - x0) <= tol) return [h, k];
  }

  return [h, k];
}

/**
 * The most digits after the point of a decimal that `rationalizeWithin()`
 * expands: its exact denominator is `10` to that power.
 */
const MAX_FRACTION_DIGITS = 100_000;

/**
 * Return the continued-fraction convergent of `x` with the smallest
 * denominator that is within `tolerance` of `x`: the result of
 * `rationalize(x, tolerance)`, computed exactly.
 *
 * `x` and `tolerance` are each an exact rational, or a finite decimal, which
 * is the exact rational `significand / 10^-exponent`. The expansion is done
 * on bigints and each convergent is compared with the tolerance exactly, so a
 * tolerance below double precision (`10^-25`) is kept. The expansion of a
 * rational ends, so when no earlier convergent is within the tolerance the
 * result is `x` itself.
 *
 * `tolerance` must be finite and positive. An integer decimal `x` is
 * returned unchanged. A decimal with more than `MAX_FRACTION_DIGITS` digits
 * after the point gives `undefined`, unless its floor is within the
 * tolerance: its exact denominator would be too large to build.
 */
export function rationalizeWithin(
  x: BigDecimal | Rational,
  tolerance: BigDecimal | Rational
): BigDecimal | [n: bigint, d: bigint] | undefined {
  // A rational tolerance as `tn / td` with `td > 0`.
  let tolRational: [tn: bigint, td: bigint] | undefined;
  if (Array.isArray(tolerance)) {
    let [tn, td] = [BigInt(tolerance[0]), BigInt(tolerance[1])];
    if (td < 0n) [tn, td] = [-tn, -td];
    tolRational = [tn, td];
  }
  // `floor(x)` is less than 1 from `x`.
  const acceptsFloor =
    tolRational !== undefined
      ? tolRational[0] >= tolRational[1]
      : (tolerance as BigDecimal).cmp(1) >= 0;

  // `x = p / q` with `q > 0`.
  let p: bigint;
  let q: bigint;
  if (Array.isArray(x)) {
    p = BigInt(x[0]);
    q = BigInt(x[1]);
    if (q < 0n) [p, q] = [-p, -q];
  } else {
    if (x.isInteger()) return x;
    // Checked before the denominator is built, and keeps a large decimal
    // tolerance from being written as a bigint below.
    if (acceptsFloor) {
      // The floor of a value of magnitude less than 1 is 0 or -1:
      // `BigDecimal.floor()` would build the denominator.
      if (x.exponent + bigintDigits(x.significand) <= 0)
        return [x.isPositive() ? 0n : -1n, 1n];
      return x.floor();
    }
    if (-x.exponent > MAX_FRACTION_DIGITS) {
      // `0 < x <= tolerance`: the floor, 0, is within the tolerance. The
      // product of decimals is exact.
      const xWithin =
        tolRational !== undefined
          ? x
              .mul(new BigDecimal(tolRational[1]))
              .cmp(new BigDecimal(tolRational[0])) <= 0
          : x.cmp(tolerance as BigDecimal) <= 0;
      if (x.isPositive() && xWithin) return [0n, 1n];
      return undefined;
    }
    // Not an integer, so the exponent is negative.
    p = x.significand;
    q = pow10(-x.exponent);
  }

  // The floor of `p / q`: bigint division truncates toward zero.
  let a = p / q;
  if (p < 0n && a * q !== p) a -= 1n;
  let h1 = 1n;
  let k1 = 0n;
  let h = a;
  let k = 1n;

  if (acceptsFloor) return [h, k];

  // Each convergent `h / k` other than `x` has `k < q`, and so is more than
  // `1 / q²` from `x`. A decimal tolerance below `1 / q²` accepts no
  // convergent but `x`, and its exact denominator can be a very large bigint,
  // so it is not built: the expansion runs to its end.
  let tolExact = tolRational;
  if (tolExact === undefined) {
    const t = tolerance as BigDecimal;
    const tolDigits = t.exponent + bigintDigits(t.significand);
    // `t.exponent < 0`, since `t` is less than 1.
    if (tolDigits >= -2 * bigintDigits(q))
      tolExact = [t.significand, pow10(-t.exponent)];
  }
  let within = (_h: bigint, _k: bigint): boolean => false;
  if (tolExact !== undefined) {
    const [tn, td] = tolExact;
    const x0p = p;
    const x0q = q;
    // `|h/k - x| <= tn/td`, that is `|h q - k p| td <= tn k q`.
    within = (h, k) => {
      let diff = h * x0q - k * x0p;
      if (diff < 0n) diff = -diff;
      return diff * td <= tn * k * x0q;
    };
  }
  if (within(h, k)) return [h, k];

  // `p / q` is now the remainder `x - a` (in `[0, 1)`), then the next
  // complete quotient is its inverse `q / p`.
  p = p - a * q;
  while (p !== 0n) {
    [p, q] = [q, p];
    a = p / q;
    p = p - a * q;
    [h, h1] = [a * h + h1, h];
    [k, k1] = [a * k + k1, k];
    if (within(h, k)) return [h, k];
  }

  return [h, k];
}

/**
 * The exact rational value of a finite decimal, in lowest terms:
 * `significand / 10^-exponent`. An integer decimal is returned unchanged.
 * A decimal with more than `MAX_FRACTION_DIGITS` digits after the point gives
 * `undefined`: its exact denominator would be too large to build.
 */
export function exactDecimalRational(
  x: BigDecimal
): BigDecimal | [n: bigint, d: bigint] | undefined {
  if (x.isInteger()) return x;
  if (-x.exponent > MAX_FRACTION_DIGITS) return undefined;
  const n = x.significand;
  const d = pow10(-x.exponent);
  const g = bigGcd(n < 0n ? -n : n, d);
  return [n / g, d / g];
}

/** Return [factor, root] such that factor * sqrt(root) = sqrt(n)
 * when factor and root are rationals
 */
export function reduceRationalSquareRoot(
  n: Rational
): [factor: Rational, root: number | bigint] {
  if (isBigRational(n)) {
    const [num, den] = n;
    const [nFactor, nRoot] = bigCanonicalInteger(num, 2);
    const [dFactor, dRoot] = bigCanonicalInteger(den, 2);
    return [reducedRational([nFactor, dFactor * dRoot]), nRoot * dRoot];
  }
  const [num, den] = n;
  const [nFactor, nRoot] = canonicalInteger(num, 2);
  const [dFactor, dRoot] = canonicalInteger(den, 2);
  return [reducedRational([nFactor, dFactor * dRoot]), nRoot * dRoot];
}

/**
 * Return `[factor, radicand]` (both rationals) such that
 *   factor * root(radicand, exponent) = root(n, exponent)
 *
 * Perfect `exponent`-th power factors are extracted from the numerator and
 * denominator of `n` independently, mirroring `reduceRationalSquareRoot` for
 * the general index. The denominator is NOT rationalized: a non-extractable
 * radicand comes back unchanged with `factor = 1`.
 *
 *   reduceRationalRoot(1029/1000, 3) -> [7/10, 3/1]   (1029 = 3·7³, 1000 = 10³)
 *   reduceRationalRoot(1/2, 3)       -> [1/1, 1/2]     (nothing to extract)
 *
 * The factoring effort is bounded by `canonicalInteger`, which declines to
 * factor magnitudes at/above `Number.MAX_SAFE_INTEGER`.
 */
export function reduceRationalRoot(
  n: Rational,
  exponent: number
): [factor: Rational, radicand: Rational] {
  if (isBigRational(n)) {
    const [num, den] = n;
    const [nFactor, nRoot] = bigCanonicalInteger(num, exponent);
    const [dFactor, dRoot] = bigCanonicalInteger(den, exponent);
    return [
      reducedRational([nFactor, dFactor]),
      reducedRational([nRoot, dRoot]),
    ];
  }
  const [num, den] = n;
  const [nFactor, nRoot] = canonicalInteger(num, exponent);
  const [dFactor, dRoot] = canonicalInteger(den, exponent);
  return [reducedRational([nFactor, dFactor]), reducedRational([nRoot, dRoot])];
}
