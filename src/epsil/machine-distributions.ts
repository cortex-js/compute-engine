import { broadcast } from './machine-lists.js';
import {
  betaDensity,
  binomialMass,
  chiSquareCumulative,
  chiSquareDensity,
  fRatioDensity,
  gammaCumulative,
  gammaDensity,
  negativeBinomialMass,
  poissonMass,
} from '../compute-engine/numerics/densities.js';
import {
  binomialQuantile,
  continuousQuantile,
  geometricCDF,
  geometricQuantile,
  hypergeometricQuantile,
  hypergeometricWeights,
  negativeBinomialQuantile,
  poissonQuantile,
} from '../compute-engine/numerics/distributions.js';
import {
  beta,
  betaRegularized,
  erfInv,
  erfc,
  gammaQ,
} from '../compute-engine/numerics/special-functions.js';
import { quantileOfSorted } from '../compute-engine/numerics/statistics.js';

type Family =
  | 'Normal'
  | 'Uniform'
  | 'Exponential'
  | 'StudentT'
  | 'FRatio'
  | 'Gamma'
  | 'Beta'
  | 'ChiSquare'
  | 'Geometric'
  | 'NegativeBinomial'
  | 'Binomial'
  | 'Poisson'
  | 'Hypergeometric';

// A distribution passed through a list or a function retains its family
// and parameters. Do not allocate per-instance methods or expose CE values.
export class MachineDistribution {
  constructor(
    readonly family: Family,
    readonly params: number[]
  ) {}

  toString() {
    return this.family + 'Distribution(' + this.params.join(', ') + ')';
  }

  mean() {
    const [a, b, c] = this.params;
    switch (this.family) {
      case 'Normal':
      case 'Poisson':
      case 'ChiSquare':
        return a;
      case 'Uniform':
        return (a + b) / 2;
      case 'Exponential':
        return 1 / a;
      case 'StudentT':
        return a > 1 ? 0 : NaN;
      case 'FRatio':
        return b > 2 ? b / (b - 2) : Infinity;
      case 'Gamma':
      case 'Binomial':
        return a * b;
      case 'Beta':
        return a / (a + b);
      case 'Geometric':
        return (1 - a) / a;
      case 'NegativeBinomial':
        return (a * (1 - b)) / b;
      case 'Hypergeometric':
        return c === 0 ? 0 : (a * b) / c;
    }
  }

  variance() {
    const [a, b, c] = this.params;
    switch (this.family) {
      case 'Normal':
        return b * b;
      case 'Poisson':
        return a;
      case 'ChiSquare':
        return 2 * a;
      case 'Uniform':
        return (b - a) ** 2 / 12;
      case 'Exponential':
        return 1 / (a * a);
      case 'StudentT':
        return a <= 1 ? NaN : a <= 2 ? Infinity : a / (a - 2);
      case 'FRatio':
        if (b <= 4) return b <= 2 ? NaN : Infinity;
        return (2 * b ** 2 * (a + b - 2)) / (a * (b - 2) ** 2 * (b - 4));
      case 'Gamma':
        return a * b * b;
      case 'Binomial':
        return a * b * (1 - b);
      case 'Beta':
        return (a * b) / ((a + b) ** 2 * (a + b + 1));
      case 'Geometric':
        return (1 - a) / (a * a);
      case 'NegativeBinomial':
        return (a * (1 - b)) / (b * b);
      case 'Hypergeometric':
        return c <= 1 ? 0 : (a * b * (c - b) * (c - a)) / (c * c * (c - 1));
    }
  }

  pdf(x: number) {
    const [a, b, c] = this.params;
    if (typeof x !== 'number' || Number.isNaN(x)) return NaN;
    if (!Number.isFinite(x)) return 0;
    switch (this.family) {
      case 'Normal':
        return (
          Math.exp(-0.5 * ((x - a) / b) ** 2) / (b * Math.sqrt(2 * Math.PI))
        );
      case 'Uniform':
        return x < a || x > b ? 0 : 1 / (b - a);
      case 'Exponential':
        return x < 0 ? 0 : a * Math.exp(-a * x);
      case 'StudentT':
        return (
          Math.exp((-(a + 1) / 2) * Math.log1p((x * x) / a)) /
          (Math.sqrt(a) * beta(a / 2, 0.5))
        );
      case 'FRatio':
        return fRatioDensity(x, a, b);
      case 'Gamma':
        return gammaDensity(x, a, b);
      case 'Beta':
        return betaDensity(x, a, b);
      case 'ChiSquare':
        return chiSquareDensity(x, a);
      case 'Poisson':
        return poissonMass(x, a);
      case 'Binomial':
        return binomialMass(x, a, b);
      case 'Geometric':
        return negativeBinomialMass(x, 1, a);
      case 'NegativeBinomial':
        return negativeBinomialMass(x, a, b);
      case 'Hypergeometric': {
        if (!Number.isInteger(x)) return 0;
        const { first, weights, total } = hypergeometricWeights(a, b, c);
        return (weights[x - first] ?? 0) / total;
      }
    }
  }

  cdf(x: number) {
    const [a, b, c] = this.params;
    if (typeof x !== 'number' || Number.isNaN(x)) return NaN;
    if (!Number.isFinite(x)) return x > 0 ? 1 : 0;
    const k = Math.floor(x);
    switch (this.family) {
      case 'Normal':
        return erfc((a - x) / (b * Math.SQRT2)) / 2;
      case 'Uniform':
        return x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
      case 'Exponential':
        return x <= 0 ? 0 : -Math.expm1(-a * x);
      case 'StudentT': {
        const tail = betaRegularized(a / (a + x * x), a / 2, 0.5) / 2;
        return x < 0 ? tail : 1 - tail;
      }
      case 'FRatio':
        return x <= 0
          ? 0
          : betaRegularized(1 / (1 + b / (a * x)), a / 2, b / 2);
      case 'Gamma':
        return gammaCumulative(x, a, b);
      case 'Beta':
        return x <= 0 ? 0 : x >= 1 ? 1 : betaRegularized(x, a, b);
      case 'ChiSquare':
        return chiSquareCumulative(x, a);
      case 'Poisson':
        return k < 0 ? 0 : gammaQ(k + 1, a);
      case 'Binomial':
        return k < 0 ? 0 : k >= a ? 1 : betaRegularized(1 - b, a - k, k + 1);
      case 'Geometric':
        return k < 0 ? 0 : geometricCDF(a, k);
      case 'NegativeBinomial':
        return k < 0 ? 0 : betaRegularized(b, a, k + 1);
      case 'Hypergeometric': {
        const { first, weights, total } = hypergeometricWeights(a, b, c);
        if (k >= first + weights.length - 1) return 1;
        let sum = 0;
        for (let i = first; i <= k; i++) sum += weights[i - first];
        return sum / total;
      }
    }
  }

  quantile(p: number): number {
    if (!(p >= 0 && p <= 1)) return NaN;
    const [a, b, c] = this.params;
    switch (this.family) {
      case 'Normal':
        return a + b * Math.SQRT2 * erfInv(2 * p - 1);
      case 'Uniform':
        return a + p * (b - a);
      case 'Exponential':
        return -Math.log1p(-p) / a;
      case 'Poisson':
        return poissonQuantile(a, p);
      case 'Binomial':
        return binomialQuantile(a, b, p);
      case 'Geometric':
        return geometricQuantile(a, p);
      case 'NegativeBinomial':
        return negativeBinomialQuantile(a, b, p);
      case 'Hypergeometric':
        return hypergeometricQuantile(a, b, c, p);
      default:
        if (p === 0) return this.family === 'StudentT' ? -Infinity : 0;
        if (p === 1) return this.family === 'Beta' ? 1 : Infinity;
        return continuousQuantile(
          this.family + 'Distribution',
          this.params,
          p,
          1 - p
        );
    }
  }
}

function valid(family: Family, [a, b, c]: number[]) {
  switch (family) {
    case 'Normal':
      return b > 0;
    case 'Uniform':
      return b > a;
    case 'Binomial':
      return Number.isSafeInteger(a) && a >= 0 && b >= 0 && b <= 1;
    case 'NegativeBinomial':
      return Number.isSafeInteger(a) && a > 0 && b > 0 && b <= 1;
    case 'Geometric':
      return a > 0 && a <= 1;
    case 'Hypergeometric':
      return (
        [a, b, c].every(Number.isSafeInteger) &&
        a >= 0 &&
        b >= 0 &&
        c >= a &&
        c >= b
      );
    case 'FRatio':
    case 'Gamma':
    case 'Beta':
      return a > 0 && b > 0;
    default:
      return a > 0;
  }
}

function distribution(family: Family) {
  return (...params: number[]) => {
    if (!params.every(Number.isFinite) || !valid(family, params))
      throw new RangeError(
        'Invalid parameters for ' + family + 'Distribution.'
      );
    return new MachineDistribution(family, params);
  };
}

export const machineDistributions = {
  NormalDistribution: distribution('Normal'),
  UniformDistribution: distribution('Uniform'),
  ExponentialDistribution: distribution('Exponential'),
  StudentTDistribution: distribution('StudentT'),
  FRatioDistribution: distribution('FRatio'),
  GammaDistribution: distribution('Gamma'),
  BetaDistribution: distribution('Beta'),
  ChiSquareDistribution: distribution('ChiSquare'),
  GeometricDistribution: distribution('Geometric'),
  NegativeBinomialDistribution: distribution('NegativeBinomial'),
  BinomialDistribution: distribution('Binomial'),
  PoissonDistribution: distribution('Poisson'),
  HypergeometricDistribution: distribution('Hypergeometric'),
  PDF: (d: MachineDistribution, x: number) => d.pdf(x),
  CDF: (d: MachineDistribution, x: number) => d.cdf(x),
  Quantile(d: MachineDistribution | number[], p: number | number[]) {
    if (
      !(d instanceof MachineDistribution) &&
      (!Array.isArray(d) || !d.every((x) => typeof x === 'number'))
    )
      throw new TypeError('Expected real data or a distribution.');
    // A subtraction comparator leaves NaN in place, but quantileOfSorted
    // expects a NaN datum last. Every quantile then has no value.
    const sorted =
      Array.isArray(d) && !d.includes(NaN) ? [...d].sort((x, y) => x - y) : [];
    const at = (q: number) => {
      if (typeof q !== 'number') throw new TypeError('Expected a probability.');
      return d instanceof MachineDistribution
        ? d.quantile(q)
        : quantileOfSorted(sorted, q);
    };
    return broadcast(at)(p);
  },
  BetaRegularized: broadcast(betaRegularized),
  GammaRegularized: broadcast(gammaQ),
  ErfInv: broadcast(erfInv),
};
