import { BigDecimal } from '../../big-decimal/index.js';
import { checkDeadline } from '../../common/interruptible.js';
import type { IComputeEngine } from '../global-types.js';
import { gaussLegendreRule } from './numeric-complex.js';
import { bigZeta, gammaln } from './special-functions.js';

// For r = −n−1, integrate LogGamma r times, with all constants fixed
// by a lower limit of zero. This is the normalization used by Rubi.
const factorial = [1, 1, 2, 6, 24];
let rule: ReturnType<typeof gaussLegendreRule> | undefined;

/** Real ψ⁽ⁿ⁾(x), −5 ≤ n ≤ −2, x > 0. */
export function negativePolygamma(n: number, x: number): number {
  if (
    !Number.isInteger(n) ||
    n < -5 ||
    n > -2 ||
    !(x > 0) ||
    !Number.isFinite(x)
  )
    return NaN;
  const r = -n - 1;
  // Integrate −ln(t) analytically. In the remaining integral use
  // t = x u⁴ so the transition of ln Γ(1+t) near t=0 is resolved.
  const { x: nodes, w } = (rule ??= gaussLegendreRule(48));
  let sum = 0;
  for (let i = 0; i < nodes.length; i++) {
    const u = (1 + nodes[i]) / 2;
    const v = u ** 4;
    sum += w[i] * 2 * u ** 3 * (1 - v) ** (r - 1) * gammaln(1 + x * v);
  }
  let h = 0;
  for (let i = 1; i <= r; i++) h += 1 / i;
  let result = (h - Math.log(x) + r * sum) / factorial[r];
  for (let i = 0; i < r; i++) result *= x;
  // Keep IEEE underflow to zero in compiled code.
  return result;
}

// Cache just the highest precision used for each Taylor coefficient.
const coefficients: { precision: number; value: BigDecimal }[] = [];
function zetaAt(ce: IComputeEngine, k: number, p: number): BigDecimal {
  const cached = coefficients[k];
  if (cached && cached.precision >= p) return cached.value.toPrecision(p);
  const value = bigZeta(ce, new BigDecimal(k), p);
  if (value.isFinite()) coefficients[k] = { precision: p, value };
  return value;
}

/** Decimal kernel. Bound both the Taylor series and the number of shifts. */
export function bigNegativePolygamma(
  ce: IComputeEngine,
  n: number,
  x: BigDecimal,
  prec: number
): BigDecimal {
  if (
    !Number.isInteger(n) ||
    n < -5 ||
    n > -2 ||
    !x.isFinite() ||
    !x.gt(0) ||
    x.gt(1024) ||
    // Include the ten guard digits used for exact rational inputs.
    prec > 160
  )
    return BigDecimal.NAN;
  const p = prec + 14;
  const r = -n - 1;
  const one = BigDecimal.ONE;
  // Pⱼ is the j-fold integral of ln(t) vanishing at zero.
  const harmonic = [BigDecimal.ZERO];
  for (let j = 1; j <= r; j++)
    harmonic.push(harmonic[j - 1].add(one.div(j, p), p));
  const P = (j: number, t: BigDecimal) =>
    t.pow(j, p).mul(t.ln(p).sub(harmonic[j], p)).div(factorial[j], p);

  // On 0<t≤1 integrate the Taylor series of ln Γ(1+t). Above 1/2
  // extract −ln(1+t), leaving coefficients ζ(k)−1 = O(2^−k).
  // Below 1/2 keeping ζ(k) avoids cancellation at very small t.
  function unit(j: number, t: BigDecimal): BigDecimal {
    const extract = t.gt(0.5);
    const shift = extract ? one : BigDecimal.ZERO;
    let result = P(j, t).neg();
    if (extract) {
      result = result.sub(P(j, t.add(one, p)), p);
      for (let i = 0; i < j; i++)
        result = result.add(
          P(j - i, one)
            .mul(t.pow(i, p))
            .div(factorial[i], p),
          p
        );
    }
    // The integrated k-th power has coefficient (k−1)!/(k+j)!.
    let term = t.pow(j + 1, p).div(factorial[j] * (j + 1), p);
    result = result.add(term.mul(shift.sub(BigDecimal.eulerGamma(p), p)), p);
    const limit = Math.ceil((p + 2) * Math.LOG2E * Math.LN10);
    for (let k = 2; k <= limit; k++) {
      if (k % 16 === 0) checkDeadline(ce._deadlineFrame);
      term = term
        .mul(t)
        .mul(1 - k)
        .div(k + j, p);
      const c = zetaAt(ce, k, p).sub(shift, p);
      result = result.sub(term.mul(c), p);
    }
    return result;
  }

  // Integrate ln Γ(t+1) = ln Γ(t) + ln t. The constants of the
  // shifted primitive are its first r Taylor coefficients at t=1.
  const steps = x.ceil().toNumber() - 1;
  let t = steps === 0 ? x : x.sub(steps, p);
  let result = unit(r, t);
  if (steps > 0) {
    const constants = Array.from({ length: r }, (_, i) =>
      unit(r - i, one).div(factorial[i], p)
    );
    for (let k = 0; k < steps; k++) {
      if (k % 16 === 0) checkDeadline(ce._deadlineFrame);
      let polynomial = constants[r - 1];
      for (let i = r - 2; i >= 0; i--)
        polynomial = polynomial.mul(t).add(constants[i], p);
      result = result.add(P(r, t), p).add(polynomial, p);
      t = t.add(one, p);
    }
  }
  return result.toPrecision(prec);
}
