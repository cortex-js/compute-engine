/**
 * The associated Legendre functions Pₙᵐ(x) and the spherical harmonics
 * Yₗᵐ(θ, φ) of an integer degree and order.
 *
 * Pₙᵐ is Mathematica's `LegendreP[n, m, x]` (type 1), with the
 * Condon–Shortley phase (DLMF 14.6.1, 14.9.3, 14.9.5):
 *
 * - Pₙᵐ(x) = (−1)ᵐ (1 − x²)^(m/2) dᵐPₙ(x)/dxᵐ for m ≥ 0, so Pₙᵐ = 0 for
 *   m > n;
 * - Pₙ⁻ᵐ = (−1)ᵐ (n − m)!/(n + m)! Pₙᵐ for 0 ≤ m ≤ n;
 * - P₋ₙ₋₁ᵐ = Pₙᵐ.
 *
 * For m < −n (of the normalized degree n) the function is not a polynomial
 * times a power of √(1 − x²) (P₁⁻²(x) = (1 − x)(2 + x)/(6(1 + x))): it is
 * not computed, and the call stays unevaluated.
 *
 * (1 − x²)^(m/2) is (√(1 − x²))ᵐ with the principal square root, also for a
 * real x outside [−1, 1] (P₁¹(2) = −i√3) and a complex x.
 *
 * Yₗᵐ(θ, φ) = √((2l+1)/(4π) · (l−m)!/(l+m)!) Pₗᵐ(cos θ) e^(imφ), with
 * √(1 − cos²θ) read as sin θ, as Mathematica's `SphericalHarmonicY`:
 * Yₗᵐ = 0 for |m| > l, and a negative degree l has no value here.
 *
 * The numeric kernels use the recurrence in the degree from Pₘᵐ =
 * (−1)ᵐ (2m−1)!! (1 − x²)^(m/2) (DLMF 14.10.3); the harmonics use its
 * normalized form, which does not overflow for a large order.
 */

import { Complex } from 'complex.js';
import { BigDecimal } from '../../big-decimal/index.js';
import {
  MAX_NUMERIC_DEGREE,
  orthogonalPolynomialCoefficients,
} from './orthogonal-polynomials.js';

/**
 * The normalized degree (P₋ₙ₋₁ᵐ = Pₙᵐ) and the order of Pₙᵐ: `'zero'` when
 * m > degree, `undefined` when n or m is not an integer or m < −degree.
 */
export function associatedLegendreOrders(
  n: number,
  m: number
): { degree: number; order: number } | 'zero' | undefined {
  if (!Number.isInteger(n) || !Number.isInteger(m)) return undefined;
  const degree = n >= 0 ? n : -n - 1;
  if (m > degree) return 'zero';
  if (m < -degree) return undefined;
  return { degree, order: m };
}

/**
 * The double kernels carry a value as v · 2^(500e): v is rescaled by 2^±500
 * when it leaves [2^−500, 2^500] (Fukushima's extended exponent), so a
 * starting value that is not a double (sinᵐθ of a large order underflows,
 * (2m−1)!! overflows) does not become 0 or ∞ before the recurrence brings
 * the value back into the doubles.
 */
const BIG = 2 ** 500;
const SMALL = 2 ** -500;

/** v · 2^(500e) as a double. */
function withExponent(v: number, e: number): number {
  for (; e > 0 && Number.isFinite(v); e--) v *= BIG;
  for (; e < 0 && v !== 0; e++) v *= SMALL;
  return v;
}

/** The larger magnitude of the parts of z. */
function size(z: Complex): number {
  return Math.max(Math.abs(z.re), Math.abs(z.im));
}

/** Pₙᵐ(x) of a real x, or NaN where it has no real value (a real x outside
 *  [−1, 1] and an odd order: the value is imaginary) or no value here. */
export function associatedLegendre(n: number, m: number, x: number): number {
  const o = associatedLegendreOrders(n, m);
  if (o === undefined || Number.isNaN(x)) return NaN;
  if (o === 'zero') return 0;
  if (o.degree > MAX_NUMERIC_DEGREE) return NaN;
  const order = Math.abs(o.order);
  const w = (1 - x) * (1 + x);
  let pmm = 1;
  let e = 0;
  if (w < 0 && order % 2 === 1) return NaN;
  const s = Math.sqrt(Math.abs(w));
  // (−1)ᵐ (2m−1)!! (√w)ᵐ for w ≥ 0; for w < 0 (an even order), (2m−1)!! wᵐᐟ²,
  // two factors of the double factorial at a time
  for (let i = 1; i <= order; i += w >= 0 ? 1 : 2) {
    pmm *= w >= 0 ? -(2 * i - 1) * s : (2 * i - 1) * (2 * i + 1) * w;
    if (Math.abs(pmm) > BIG) {
      pmm *= SMALL;
      e++;
    } else if (pmm !== 0 && Math.abs(pmm) < SMALL) {
      pmm *= BIG;
      e--;
    }
  }
  let [v, ev] = legendreUp(o.degree, order, x, pmm, e);
  if (o.order < 0) {
    // (−1)ᵐ (n − m)!/(n + m)!: the factor of Pₙ⁻ᵐ over Pₙᵐ
    if (order % 2 === 1) v = -v;
    for (let j = o.degree - order + 1; j <= o.degree + order; j++) {
      v /= j;
      if (v !== 0 && Math.abs(v) < SMALL) {
        v *= BIG;
        ev--;
      }
    }
  }
  v = withExponent(v, ev);
  return Number.isFinite(v) ? v : NaN;
}

/** Pₗᵐ · 2^(−500e) from Pₘᵐ = `pmm` · 2^(500e) by
 *  (k−m+1) Pₖ₊₁ᵐ = (2k+1) x Pₖᵐ − (k+m) Pₖ₋₁ᵐ, as [v, e]. */
function legendreUp(
  l: number,
  m: number,
  x: number,
  pmm: number,
  e: number
): [v: number, e: number] {
  if (l === m) return [pmm, e];
  let p0 = pmm;
  let p1 = (2 * m + 1) * x * pmm;
  for (let k = m + 1; k < l; k++) {
    const p2 = ((2 * k + 1) * x * p1 - (k + m) * p0) / (k - m + 1);
    p0 = p1;
    p1 = p2;
    if (Math.abs(p1) > BIG) {
      p0 *= SMALL;
      p1 *= SMALL;
      e++;
    } else if (p1 !== 0 && Math.abs(p1) < SMALL && Math.abs(p0) < SMALL) {
      p0 *= BIG;
      p1 *= BIG;
      e--;
    }
  }
  return [p1, e];
}

/** Pₙᵐ(z) of a complex z. */
export function associatedLegendreComplex(
  n: number,
  m: number,
  z: Complex
): Complex {
  const o = associatedLegendreOrders(n, m);
  if (o === undefined || z.isNaN()) return Complex.NAN;
  if (o === 'zero') return Complex.ZERO;
  if (o.degree > MAX_NUMERIC_DEGREE) return Complex.NAN;
  const v = complexReduced(
    o.degree,
    o.order,
    z,
    Complex.ONE.sub(z.mul(z)).sqrt()
  );
  return v.isFinite() ? v : Complex.NAN;
}

/** Pₗᵐ(c) with √(1 − c²) read as `s`, in complex numbers, for a signed
 *  order |m| ≤ l. */
function complexReduced(l: number, m: number, c: Complex, s: Complex): Complex {
  const order = Math.abs(m);
  let pmm = Complex.ONE;
  let e = 0;
  for (let i = 1; i <= order; i++) {
    pmm = pmm.mul(s).mul(-(2 * i - 1));
    if (size(pmm) > BIG) {
      pmm = pmm.mul(SMALL);
      e++;
    } else if (!pmm.isZero() && size(pmm) < SMALL) {
      pmm = pmm.mul(BIG);
      e--;
    }
  }
  let p1 = pmm;
  if (l > order) {
    let p0 = pmm;
    p1 = c.mul(pmm).mul(2 * order + 1);
    for (let k = order + 1; k < l; k++) {
      const p2 = c
        .mul(p1)
        .mul(2 * k + 1)
        .sub(p0.mul(k + order))
        .div(k - order + 1);
      p0 = p1;
      p1 = p2;
      if (size(p1) > BIG) {
        p0 = p0.mul(SMALL);
        p1 = p1.mul(SMALL);
        e++;
      } else if (!p1.isZero() && size(p1) < SMALL && size(p0) < SMALL) {
        p0 = p0.mul(BIG);
        p1 = p1.mul(BIG);
        e--;
      }
    }
  }
  if (m < 0) {
    // (−1)ᵐ (l − m)!/(l + m)!: the factor of Pₗ⁻ᵐ over Pₗᵐ
    if (order % 2 === 1) p1 = p1.neg();
    for (let j = l - order + 1; j <= l + order; j++) {
      p1 = p1.div(j);
      if (!p1.isZero() && size(p1) < SMALL) {
        p1 = p1.mul(BIG);
        e--;
      }
    }
  }
  return new Complex(withExponent(p1.re, e), withExponent(p1.im, e));
}

/** Pₙᵐ(x) of a real x to `precision` digits, or NaN where it has no real
 *  value or no value here. */
export function bigAssociatedLegendre(
  n: number,
  m: number,
  x: BigDecimal,
  precision: number
): BigDecimal {
  const o = associatedLegendreOrders(n, m);
  if (o === undefined || x.isNaN()) return BigDecimal.NAN;
  if (o === 'zero') return BigDecimal.ZERO;
  if (o.degree > MAX_NUMERIC_DEGREE || !x.isFinite()) return BigDecimal.NAN;
  const p = guardedPrecision(precision, o.degree);
  const w = BigDecimal.ONE.sub(x.mul(x));
  if (!w.isNegative())
    return bigReduced(o.degree, o.order, x, w.sqrt(p), p).toPrecision(
      precision
    );
  // (√w)ᵐ = (i√−w)ᵐ is real for an even order: (−1)ᵐᐟ² (√−w)ᵐ. The value
  // is linear in it.
  const order = Math.abs(o.order);
  if (order % 2 === 1) return BigDecimal.NAN;
  const v = bigReduced(o.degree, o.order, x, w.neg().sqrt(p), p);
  return (order % 4 === 0 ? v : v.neg()).toPrecision(precision);
}

/** The digits of the big-decimal recurrences: each step adds at most a few
 *  units of rounding error. */
function guardedPrecision(precision: number, degree: number): number {
  return precision + 10 + Math.ceil(Math.log10(degree + 1));
}

/** Pₗᵐ(c) with √(1 − c²) read as `s`, in big decimals at `p` digits, for a
 *  signed order |m| ≤ l. */
function bigReduced(
  l: number,
  m: number,
  c: BigDecimal,
  s: BigDecimal,
  p: number
): BigDecimal {
  const order = Math.abs(m);
  let pmm = BigDecimal.ONE;
  for (let i = 1; i <= order; i++)
    pmm = pmm
      .mul(s)
      .mul(-(2 * i - 1))
      .toPrecision(p);
  let p1 = pmm;
  if (l > order) {
    let p0 = pmm;
    p1 = c
      .mul(pmm)
      .mul(2 * order + 1)
      .toPrecision(p);
    for (let k = order + 1; k < l; k++) {
      const p2 = c
        .mul(p1)
        .mul(2 * k + 1)
        .sub(p0.mul(k + order))
        .div(k - order + 1, p);
      p0 = p1;
      p1 = p2.toPrecision(p);
    }
  }
  if (m >= 0) return p1;
  // (−1)ᵐ (l − m)!/(l + m)!
  let f = order % 2 === 0 ? BigDecimal.ONE : BigDecimal.ONE.neg();
  for (let j = l - order + 1; j <= l + order; j++) f = f.div(j, p);
  return p1.mul(f).toPrecision(p);
}

/** The orders of Yₗᵐ: `'zero'` for |m| > l, `undefined` for a degree or
 *  an order that is not an integer, or a negative degree. */
export function sphericalHarmonicOrders(
  l: number,
  m: number
): 'zero' | 'value' | undefined {
  if (!Number.isInteger(l) || !Number.isInteger(m) || l < 0) return undefined;
  return Math.abs(m) > l ? 'zero' : 'value';
}

/** Yₗᵐ(θ, φ) of a real θ and φ, as [re, im]: the normalized recurrence
 *  Ȳₗ = aₗ (cos θ Ȳₗ₋₁ − bₗ Ȳₗ₋₂) of Ȳₗ = Yₗᵐ(θ, 0) for m ≥ 0, and
 *  Yₗ⁻ᵐ(θ, φ) = (−1)ᵐ Yₗᵐ(θ, 0) e^(−imφ). */
export function sphericalHarmonic(
  l: number,
  m: number,
  theta: number,
  phi: number
): [re: number, im: number] {
  const kind = sphericalHarmonicOrders(l, m);
  if (kind === undefined || Number.isNaN(theta) || Number.isNaN(phi))
    return [NaN, NaN];
  if (kind === 'zero') return [0, 0];
  if (l > MAX_NUMERIC_DEGREE) return [NaN, NaN];
  const order = Math.abs(m);
  let v = normalizedHarmonic(l, order, Math.cos(theta), Math.sin(theta));
  if (m < 0 && order % 2 === 1) v = -v;
  if (m === 0) return [v, 0];
  const re = v * Math.cos(m * phi);
  const im = v * Math.sin(m * phi);
  return Number.isFinite(re) && Number.isFinite(im) ? [re, im] : [NaN, NaN];
}

/** Yₗᵐ(θ, 0) for 0 ≤ m ≤ l, from c = cos θ and s = sin θ. */
function normalizedHarmonic(l: number, m: number, c: number, s: number) {
  // Ȳₘᵐ = (−1)ᵐ √((2m+1)/(4π) Πᵢ (2i−1)/(2i)) sinᵐθ
  let ymm = 1 / (4 * Math.PI);
  for (let i = 1; i <= m; i++) ymm *= (2 * i - 1) / (2 * i);
  ymm = Math.sqrt((2 * m + 1) * ymm);
  let e = 0;
  for (let i = 1; i <= m; i++) {
    ymm *= -s;
    if (ymm !== 0 && Math.abs(ymm) < SMALL) {
      ymm *= BIG;
      e--;
    }
  }
  if (l === m) return withExponent(ymm, e);
  let y0 = ymm;
  let y1 = Math.sqrt(2 * m + 3) * c * ymm;
  for (let k = m + 2; k <= l; k++) {
    const a = Math.sqrt((4 * k * k - 1) / (k * k - m * m));
    const b = Math.sqrt(
      ((k - 1) * (k - 1) - m * m) / (4 * (k - 1) * (k - 1) - 1)
    );
    const y2 = a * (c * y1 - b * y0);
    y0 = y1;
    y1 = y2;
    if (e < 0 && Math.abs(y1) > BIG) {
      y0 *= SMALL;
      y1 *= SMALL;
      e++;
    }
  }
  return withExponent(y1, e);
}

/** Yₗᵐ(θ, 0) for 0 ≤ m ≤ l, from a complex c = cos θ and s = sin θ: the
 *  recurrence of `normalizedHarmonic()`. */
function complexNormalizedHarmonic(
  l: number,
  m: number,
  c: Complex,
  s: Complex
): Complex {
  let f = 1 / (4 * Math.PI);
  for (let i = 1; i <= m; i++) f *= (2 * i - 1) / (2 * i);
  let ymm = new Complex(Math.sqrt((2 * m + 1) * f), 0);
  let e = 0;
  for (let i = 1; i <= m; i++) {
    ymm = ymm.mul(s).neg();
    if (size(ymm) > BIG) {
      ymm = ymm.mul(SMALL);
      e++;
    } else if (!ymm.isZero() && size(ymm) < SMALL) {
      ymm = ymm.mul(BIG);
      e--;
    }
  }
  let y1 = ymm;
  if (l > m) {
    let y0 = ymm;
    y1 = c.mul(ymm).mul(Math.sqrt(2 * m + 3));
    for (let k = m + 2; k <= l; k++) {
      const a = Math.sqrt((4 * k * k - 1) / (k * k - m * m));
      const b = Math.sqrt(
        ((k - 1) * (k - 1) - m * m) / (4 * (k - 1) * (k - 1) - 1)
      );
      const y2 = c.mul(y1).sub(y0.mul(b)).mul(a);
      y0 = y1;
      y1 = y2;
      if (size(y1) > BIG) {
        y0 = y0.mul(SMALL);
        y1 = y1.mul(SMALL);
        e++;
      } else if (!y1.isZero() && size(y1) < SMALL && size(y0) < SMALL) {
        y0 = y0.mul(BIG);
        y1 = y1.mul(BIG);
        e--;
      }
    }
  }
  return new Complex(withExponent(y1.re, e), withExponent(y1.im, e));
}

/** Yₗᵐ(θ, φ) of a complex θ or φ. */
export function sphericalHarmonicComplex(
  l: number,
  m: number,
  theta: Complex,
  phi: Complex
): Complex {
  const kind = sphericalHarmonicOrders(l, m);
  if (kind === undefined || theta.isNaN() || phi.isNaN()) return Complex.NAN;
  if (kind === 'zero') return Complex.ZERO;
  if (l > MAX_NUMERIC_DEGREE) return Complex.NAN;
  const order = Math.abs(m);
  // Yₗ⁻ᵐ(θ, φ) = (−1)ᵐ Yₗᵐ(θ, 0) e^(−imφ)
  let y = complexNormalizedHarmonic(l, order, theta.cos(), theta.sin());
  if (m < 0 && order % 2 === 1) y = y.neg();
  const v = y.mul(phi.mul(new Complex(0, m)).exp());
  return v.isFinite() ? v : Complex.NAN;
}

/** Yₗᵐ(θ, φ) of a real θ and φ to `precision` digits, as [re, im], or
 *  `undefined` where it has no value here. */
export function bigSphericalHarmonic(
  l: number,
  m: number,
  theta: BigDecimal,
  phi: BigDecimal,
  precision: number
): [re: BigDecimal, im: BigDecimal] | undefined {
  const kind = sphericalHarmonicOrders(l, m);
  if (kind === undefined || !theta.isFinite() || !phi.isFinite())
    return undefined;
  if (kind === 'zero') return [BigDecimal.ZERO, BigDecimal.ZERO];
  if (l > MAX_NUMERIC_DEGREE) return undefined;
  const p = guardedPrecision(precision, l);
  // (2l+1)/(4π) · (l−m)!/(l+m)!
  let f = new BigDecimal(2 * l + 1).div(BigDecimal.pi(p).mul(4), p);
  if (m >= 0) for (let j = l - m + 1; j <= l + m; j++) f = f.div(j, p);
  else for (let j = l + m + 1; j <= l - m; j++) f = f.mul(j).toPrecision(p);
  const v = bigReduced(l, m, theta.cos(p), theta.sin(p), p).mul(f.sqrt(p));
  if (m === 0) return [v.toPrecision(precision), BigDecimal.ZERO];
  const mPhi = phi.mul(m);
  return [
    v.mul(mPhi.cos(p)).toPrecision(precision),
    v.mul(mPhi.sin(p)).toPrecision(precision),
  ];
}

/**
 * The coefficients of the polynomial Q with Pₙᵐ(x) = Q(x) (1 − x²)^(|m|/2),
 * for a nonnegative degree n and an order |m| ≤ n: Q is
 * (Σⱼ `numerators[j]` xʲ) / `denominator`.
 */
export function associatedLegendreCoefficients(
  n: number,
  m: number
): { numerators: bigint[]; denominator: bigint } {
  const order = Math.abs(m);
  const { numerators, denominator } = orthogonalPolynomialCoefficients(
    'LegendreP',
    n
  );
  // dᵐxᵏ/dxᵐ = k!/(k−m)! xᵏ⁻ᵐ
  const derivative: bigint[] = [];
  for (let k = order; k < numerators.length; k++) {
    let f = 1n;
    for (let j = k - order + 1; j <= k; j++) f *= BigInt(j);
    derivative.push(numerators[k] * f);
  }
  // m ≥ 0: the factor (−1)ᵐ. m < 0: (−1)ᵐ (n − m)!/(n + m)! times the
  // (−1)ᵐ of Pₙᵐ, that is (n − m)!/(n + m)!.
  let den = denominator;
  if (m < 0) for (let j = n - order + 1; j <= n + order; j++) den *= BigInt(j);
  const negate = m > 0 && order % 2 === 1;
  return {
    numerators: derivative.map((c) => (negate ? -c : c)),
    denominator: den,
  };
}
