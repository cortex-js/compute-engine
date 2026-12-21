import { gammaln, gammaP } from './special-functions.js';

//
// Densities and masses in doubles, by the saddle-point method of C. Loader
// ("Fast and accurate computation of binomial probabilities", 2000), as R's
// `dpois_raw` and `dbinom_raw`. The closed form of a mass multiplies and
// divides factors that leave the doubles where the mass does not
// (`λ^k e^(−λ) / k!` at `λ = k = 200`). The method writes the mass as
// `exp(−δ(…) − D(…)) / √(2π…)`, with the two terms below, each an ordinary
// number where the mass is.
//

const LN_2PI = 1.8378770664093456;

/** `δ(n)` for `n = 0, 1/2, 1, …, 15` (`δ(0)` is not used). */
// prettier-ignore
const STIRLING_ERROR_HALVES: readonly number[] = [
  0, 0.15342640972002734529, 0.08106146679532725822,
  0.054814121051917653896, 0.041340695955409294094,
  0.033162873519936287485, 0.027677925684998339149,
  0.023746163656297495971, 0.020790672103765093112,
  0.018488450532673185231, 0.016644691189821192163,
  0.015134973221917378874, 0.013876128823070747999,
  0.012810465242920226924, 0.011896709945891770095,
  0.011104559758206917327, 0.010411265261972096497,
  0.0097994161261588032984, 0.0092554621827127329177,
  0.008768700134139385463, 0.0083305634333628712565,
  0.0079341145643140205472, 0.007573675487951840795,
  0.0072445543013203831795, 0.0069428401072095298657,
  0.0066652470327076824424, 0.0064089941880042070684,
  0.0061717122630394576475, 0.0059513701127588477356,
  0.005746216513010115682, 0.005554733551962801371,
];

/**
 * The error of Stirling's formula, `δ(n) = ln Γ(n + 1) − ln(√(2πn) (n/e)^n)`,
 * for `n > 0`: about `1/(12n)`.
 *
 * From 15, the asymptotic series. Below, a table at the integers and the
 * half-integers, and elsewhere the series at `n + m ≥ 15` plus the `m`
 * differences `δ(j) − δ(j + 1) = (j + 1/2) ln(1 + 1/j) − 1`. The difference
 * of `ln Γ(n + 1)` and Stirling's formula would cancel to an absolute error
 * of about 3e-14.
 */
export function stirlingError(n: number): number {
  if (n <= 15) {
    const twice = n + n;
    if (twice === Math.floor(twice)) return STIRLING_ERROR_HALVES[twice];
    let sum = 0;
    let j = n;
    for (; j < 15; j += 1) {
      if (j < 1) {
        sum += (j + 0.5) * Math.log1p(1 / j) - 1;
        continue;
      }
      // `(j + 1/2) ln(1 + 1/j) − 1 = t²/3 + t⁴/5 + …` with `t = 1/(2j + 1)`:
      // no difference of two numbers next to 1.
      const t2 = 1 / ((2 * j + 1) * (2 * j + 1));
      let power = t2;
      let term = power / 3;
      let difference = 0;
      for (let k = 5; term > difference * 1e-17; k += 2) {
        difference += term;
        power *= t2;
        term = power / k;
      }
      sum += difference;
    }
    return sum + stirlingError(j);
  }
  const n2 = n * n;
  if (n > 500) return (1 / 12 - 1 / 360 / n2) / n;
  if (n > 80) return (1 / 12 - (1 / 360 - 1 / 1260 / n2) / n2) / n;
  if (n > 35)
    return (1 / 12 - (1 / 360 - (1 / 1260 - 1 / 1680 / n2) / n2) / n2) / n;
  return (
    (1 / 12 -
      (1 / 360 - (1 / 1260 - (1 / 1680 - 1 / 1188 / n2) / n2) / n2) / n2) /
    n
  );
}

/**
 * The deviance term `D(x, m) = x ln(x/m) + m − x` for `x > 0` and `m > 0`:
 * 0 at `x = m`, and positive elsewhere. Next to `x = m`, where the three
 * terms cancel, a series in `(x − m)/(x + m)`.
 */
export function devianceTerm(x: number, m: number): number {
  // Not when `x + m` is not a double: the quotient below would be 0.
  if (x + m < Infinity && Math.abs(x - m) < 0.1 * (x + m)) {
    let v = (x - m) / (x + m);
    let s = (x - m) * v;
    if (Math.abs(s) < Number.MIN_VALUE) return s;
    let e = 2 * x * v;
    v *= v;
    for (let j = 1; j < 1000; j++) {
      e *= v;
      const next = s + e / (2 * j + 1);
      if (next === s) return next;
      s = next;
    }
  }
  return x * Math.log(x / m) + m - x;
}

/**
 * The mass `λ^x e^(−λ) / Γ(x + 1)` of a Poisson distribution of mean `λ ≥ 0`
 * at a real `x ≥ 0` (R's `dpois_raw`). No test of the operands.
 */
function poissonTerm(x: number, lambda: number): number {
  if (lambda === 0) return x === 0 ? 1 : 0;
  // Also an `x` so far below `λ` that `λ/x` is not a double.
  if (x <= lambda * 2.2250738585072014e-308 || lambda === Infinity)
    return Math.exp(-lambda);
  if (x === Infinity) return 0;
  // An `x` so far above `λ` that `x/λ` is not a double.
  if (lambda < x * 2.2250738585072014e-308)
    return Math.exp(-lambda + x * Math.log(lambda) - gammaln(x + 1));
  return (
    Math.exp(-stirlingError(x) - devianceTerm(x, lambda)) /
    Math.sqrt(2 * Math.PI * x)
  );
}

/**
 * The mass `C(x + y, x) p^x q^y` of a binomial distribution, for reals
 * `x ≥ 0`, `y ≥ 0` and `p + q = 1` (R's `dbinom_raw`, of `x` and `x + y`).
 * The caller gives `y` and `q`, which it knows more exactly than the
 * differences `n − x` and `1 − p`. No test of the operands.
 */
function binomialTerm(x: number, y: number, p: number, q: number): number {
  if (p === 0) return x === 0 ? 1 : 0;
  if (q === 0) return y === 0 ? 1 : 0;
  const n = x + y;
  if (x === 0) {
    if (n === 0) return 1;
    return Math.exp(
      p < 0.1 ? -devianceTerm(n, n * q) - n * p : n * Math.log(q)
    );
  }
  if (y === 0)
    return Math.exp(
      q < 0.1 ? -devianceTerm(n, n * p) - n * q : n * Math.log(p)
    );
  if (x < 0 || y < 0) return 0;
  const exponent =
    stirlingError(n) -
    stirlingError(x) -
    stirlingError(y) -
    devianceTerm(x, n * p) -
    devianceTerm(y, n * q);
  // `ln(2π x y/n)`
  const scale = LN_2PI + Math.log(x) + Math.log(y / n);
  return Math.exp(exponent - 0.5 * scale);
}

/** True for a finite real, the test of a parameter. */
const finite = (x: number) => Number.isFinite(x);

/**
 * The mass of a Poisson distribution of mean `λ > 0` at `k`: 0 when `k` is
 * not a nonnegative integer, `NaN` for a `NaN` operand or a mean that is
 * not positive and finite.
 */
export function poissonMass(k: number, lambda: number): number {
  if (!(lambda > 0 && finite(lambda)) || Number.isNaN(k)) return NaN;
  if (k < 0 || k !== Math.floor(k) || k === Infinity) return 0;
  return poissonTerm(k, lambda);
}

/**
 * The mass of a binomial distribution of `n` trials of probability `p` at
 * `k`: 0 when `k` is not an integer of `0..n`, `NaN` for a `NaN` operand,
 * an `n` that is not a nonnegative integer or a `p` outside `[0, 1]`.
 */
export function binomialMass(k: number, n: number, p: number): number {
  if (!(n >= 0 && finite(n) && n === Math.floor(n)) || !(p >= 0 && p <= 1))
    return NaN;
  if (Number.isNaN(k)) return NaN;
  if (k < 0 || k > n || k !== Math.floor(k)) return 0;
  return binomialTerm(k, n - k, p, 1 - p);
}

/**
 * The mass of a negative binomial distribution (the number of failures
 * before the `n`-th success of probability `p`) at `k`: 0 when `k` is not a
 * nonnegative integer, `NaN` for a `NaN` operand, an `n` that is not
 * positive and finite or a `p` outside `(0, 1]`.
 */
export function negativeBinomialMass(k: number, n: number, p: number): number {
  if (!(n > 0 && finite(n)) || !(p > 0 && p <= 1) || Number.isNaN(k))
    return NaN;
  if (k < 0 || k !== Math.floor(k) || k === Infinity) return 0;
  // `C(n + k − 1, k) p^n (1 − p)^k = n/(n + k) · C(n + k, n) p^n (1 − p)^k`
  return (n / (n + k)) * binomialTerm(n, k, p, 1 - p);
}

/**
 * The density `x^(α − 1) e^(−x/θ) / (Γ(α) θ^α)` of a gamma distribution of
 * shape `α > 0` and scale `θ > 0` at `x`: 0 for `x ≤ 0`, `NaN` for a `NaN`
 * operand, a parameter that is not positive and finite, or an `x/θ` that
 * is below the doubles.
 */
export function gammaDensity(x: number, alpha: number, theta: number): number {
  if (
    !(alpha > 0 && finite(alpha)) ||
    !(theta > 0 && finite(theta)) ||
    Number.isNaN(x)
  )
    return NaN;
  if (x <= 0 || x === Infinity) return 0;
  const rate = x / theta;
  // A quotient below the doubles: no value, except the constant density of
  // the shape 1.
  if (rate === 0) return alpha === 1 ? 1 / theta : NaN;
  if (alpha < 1) return (poissonTerm(alpha, rate) * alpha) / x;
  return poissonTerm(alpha - 1, rate) / theta;
}

/**
 * The density `x^(a − 1) (1 − x)^(b − 1) / B(a, b)` of a beta distribution
 * of shapes `a > 0` and `b > 0` at `x`: 0 outside `0 < x < 1`, `NaN` for a
 * `NaN` operand or a shape that is not positive and finite.
 */
export function betaDensity(x: number, a: number, b: number): number {
  if (!(a > 0 && finite(a)) || !(b > 0 && finite(b)) || Number.isNaN(x))
    return NaN;
  if (x <= 0 || x >= 1) return 0;
  const y = 1 - x;
  if (a < 1 && b < 1)
    return ((a * b) / ((a + b) * x * y)) * binomialTerm(a, b, x, y);
  if (a < 1) return (a / x) * binomialTerm(a, b - 1, x, y);
  if (b < 1) return (b / y) * binomialTerm(a - 1, b, x, y);
  return (a + b - 1) * binomialTerm(a - 1, b - 1, x, y);
}

/**
 * The density of an F distribution of `d1 > 0` and `d2 > 0` degrees of
 * freedom at `x`: 0 for `x ≤ 0`, `NaN` for a `NaN` operand, a parameter
 * that is not positive and finite, or an `x d1/d2` that is outside the
 * doubles.
 */
export function fRatioDensity(x: number, d1: number, d2: number): number {
  if (!(d1 > 0 && finite(d1)) || !(d2 > 0 && finite(d2)) || Number.isNaN(x))
    return NaN;
  if (x <= 0 || x === Infinity) return 0;
  // `p = d1 x/(d2 + d1 x)` and `q = 1 − p`, each from its own quotient.
  const f = 1 / (d2 + x * d1);
  const q = d2 * f;
  const p = x * d1 * f;
  if (d1 >= 2) return ((d1 * q) / 2) * binomialTerm((d1 - 2) / 2, d2 / 2, p, q);
  return (
    ((d1 * d1 * q) / (2 * p * (d1 + d2))) * binomialTerm(d1 / 2, d2 / 2, p, q)
  );
}

/** The density of a chi-square distribution of `k > 0` degrees of freedom
 *  at `x`: that of the gamma distribution of shape `k/2` and scale 2. */
export function chiSquareDensity(x: number, k: number): number {
  return gammaDensity(x, k / 2, 2);
}

/**
 * The distribution function `P(X ≤ x)` of a gamma distribution of shape
 * `α > 0` and scale `θ > 0`: the lower regularized incomplete gamma function
 * `P(α, x/θ)`, computed as such. The closed form `1 − Q(α, x/θ)` has no
 * digit left where the value is below `2^−53` (`5·10^−21` at `α = 2`,
 * `θ = 1`, `x = 10^−10`). 0 for `x ≤ 0` and 1 at `+∞`; `NaN` for a `NaN`
 * operand, a parameter that is not positive and finite, or an `x/θ` that is
 * below the doubles, where the value `(x/θ)^α / Γ(α + 1)` need not be.
 */
export function gammaCumulative(
  x: number,
  alpha: number,
  theta: number
): number {
  if (
    !(alpha > 0 && finite(alpha)) ||
    !(theta > 0 && finite(theta)) ||
    Number.isNaN(x)
  )
    return NaN;
  if (x <= 0) return 0;
  if (x === Infinity) return 1;
  const rate = x / theta;
  return rate === 0 ? NaN : gammaP(alpha, rate);
}

/** The distribution function of a chi-square distribution of `k > 0`
 *  degrees of freedom: that of the gamma distribution of shape `k/2` and
 *  scale 2. */
export function chiSquareCumulative(x: number, k: number): number {
  return gammaCumulative(x, k / 2, 2);
}
