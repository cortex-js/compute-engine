/**
 * Adaptive Gauss–Kronrod quadrature for definite integrals.
 *
 * The core rule is the 15-point Gauss–Kronrod rule (GK15). The local error
 * estimate is the larger of the QUADPACK estimate, from the embedded 7-point
 * Gauss rule, and the estimate of 8 null rules of the same 15 samples
 * (`nullRuleError`). Panels are subdivided
 * largest-error-first until the total error meets the requested tolerance or the
 * interval budget is exhausted.
 *
 * Deterministic and near machine-precision on smooth integrands. Infinite
 * bounds are mapped to a finite interval by smooth variable transforms whose
 * endpoint singularities fall outside the (interior) GK nodes.
 *
 * This module stays in the numerics layer: no imports from `boxed-expression`
 * or the engine core (zero-cycle budget).
 */

import {
  checkDeadline,
  getAmbientDeadline,
  withAmbientDeadline,
  type DeadlineFrame,
} from '../../common/interruptible.js';
import {
  nextDouble,
  OFFSET_SINGULARITY_SPACINGS,
  resolveSingularEndpoints,
  type GaussKronrodOutcome,
} from './endpoint-quadrature.js';

// GK15 abscissae on [-1, 1], positive half only (symmetric about 0).
// XGK[1], XGK[3], XGK[5] are the non-central abscissae of the 7-point Gauss
// rule; XGK[0], XGK[2], XGK[4], XGK[6] are the abscissae optimally added by
// the Kronrod extension; XGK[7] = 0 is the shared central node.
const XGK = [
  0.9914553711208126, 0.9491079123427585, 0.8648644233597691,
  0.7415311855993945, 0.5860872354676911, 0.4058451513773972,
  0.2077849550078985, 0.0,
];

// Weights of the 15-point Kronrod rule (paired index-for-index with XGK).
const WGK = [
  0.0229353220105292, 0.0630920926299786, 0.1047900103222502,
  0.1406532597155259, 0.1690047266392679, 0.1903505780647854,
  0.2044329400752989, 0.2094821410847278,
];

// Weights of the 7-point Gauss rule. WG[0..2] pair with the odd-indexed
// Kronrod nodes XGK[1], XGK[3], XGK[5]; WG[3] is the central weight (node 0).
const WG = [
  0.1294849661688697, 0.2797053914892767, 0.3818300505051189,
  0.4179591836734694,
];

/**
 * The null rules of the 15 GK15 nodes, for the error estimate of a panel
 * (`nullRuleError`). A null rule of degree `d` is a set of 15 weights, one
 * per node, whose sum applied to any polynomial of degree at most `d` is 0.
 * Applied to the integrand, it measures the part of the integrand that the
 * polynomials of degree `d` cannot represent on the panel.
 *
 * The rules are the 8 vectors of highest degree of an orthonormal basis of
 * `R^15` (Euclidean inner product over the nodes) made by the Gram–Schmidt
 * process from the Legendre polynomials `P_0, …, P_14` sampled at the nodes,
 * scaled to the Euclidean norm of the Kronrod weights. The vector made from
 * `P_k` is orthogonal to the samples of all the polynomials of degree below
 * `k`, so it is a null rule of degree `k − 1`. The rules are mutually
 * orthogonal, as the error estimate requires. `NULL_RULES[i]` has degree
 * `13 − i`, and its weights are in the increasing order of the nodes:
 * `−XGK[0], …, −XGK[6], 0, XGK[6], …, XGK[0]`.
 *
 * Source: J. Berntsen and T. O. Espelid, "Error estimation in automatic
 * quadrature routines", ACM Trans. Math. Software 17 (1991), 233–252.
 */
const GK15_NULL_RULES: {
  nodes: readonly number[];
  rules: readonly (readonly number[])[];
} = (() => {
  const nodes: number[] = [];
  const weights: number[] = [];
  for (let k = 0; k < 7; k++) {
    nodes.push(-XGK[k]);
    weights.push(WGK[k]);
  }
  nodes.push(0);
  weights.push(WGK[7]);
  for (let k = 6; k >= 0; k--) {
    nodes.push(XGK[k]);
    weights.push(WGK[k]);
  }
  const legendre = (n: number, x: number): number => {
    if (n === 0) return 1;
    let p0 = 1;
    let p1 = x;
    for (let k = 2; k <= n; k++) {
      const p2 = ((2 * k - 1) * x * p1 - (k - 1) * p0) / k;
      p0 = p1;
      p1 = p2;
    }
    return p1;
  };
  const norm = (v: readonly number[]) =>
    Math.sqrt(v.reduce((s, vi) => s + vi * vi, 0));
  const basis: number[][] = [];
  for (let n = 0; n < 15; n++) {
    let v = nodes.map((x) => legendre(n, x));
    // Two passes of the orthogonalization, for a basis orthogonal to the
    // rounding of the machine.
    for (let pass = 0; pass < 2; pass++)
      for (const q of basis) {
        const d = q.reduce((s, qi, i) => s + qi * v[i], 0);
        v = v.map((vi, i) => vi - d * q[i]);
      }
    const length = norm(v);
    basis.push(v.map((vi) => vi / length));
  }
  const scale = norm(weights);
  return {
    nodes,
    rules: [14, 13, 12, 11, 10, 9, 8, 7].map((k) =>
      basis[k].map((v) => v * scale)
    ),
  };
})();
const NULL_RULES = GK15_NULL_RULES.rules;

/** The GK15 nodes on `[−1, 1]` in increasing order, and the null rules of
 * `NULL_RULES` on them, for the tests. */
export const GK15_NULL_RULES_FOR_TESTS = GK15_NULL_RULES;

/**
 * An estimate of the error of the GK15 value of a panel, from the null
 * rules of its 15 samples (`NULL_RULES`), as in the Berntsen–Espelid
 * method.
 *
 * The difference of the Kronrod and the Gauss sums is one number, and it
 * can be near 0 by chance when the integrand has a kink or a jump inside the
 * panel. For example, for `1/max(0.01, √(x² + 0.758125²) − 1)` on
 * `[−0.6689453125, −0.66650390625]`, which has a kink at 0.31 of the
 * half-width from the center, the difference is `1.2e-10`, the QUADPACK
 * error is `4e-11`, and the true error is `1.6e-5`. The 8 null rules give 8
 * numbers, and they are all near 0 only when the integrand is near a
 * polynomial of degree 6 on the panel.
 *
 * The null rules are grouped in pairs of consecutive degrees, an even and an
 * odd one, `E_k = √(N_(2k)² + N_(2k+1)²)`, so that a pair does not depend on
 * the parity of the integrand. `E_0` is the pair of highest degree. On a
 * panel where the integrand is smooth and well resolved, the pairs decrease
 * fast as the degree increases: each ratio `E_k/E_(k+1)` is small, and `r`
 * is the largest of them. The estimate is:
 *
 * - `r > 1` (the pairs do not decrease: the integrand is not resolved on the
 *   panel): `NULL_RULE_SAFETY · max(E_k)`.
 * - `NULL_RULE_CRITICAL_RATIO < r ≤ 1` (the pairs decrease slowly, as for a
 *   kink): `NULL_RULE_SAFETY · r · E_0`.
 * - `r ≤ NULL_RULE_CRITICAL_RATIO` (the asymptotic regime of a smooth
 *   integrand): `NULL_RULE_SAFETY · c^(1 − α) · r^α · E_0`, with
 *   `c = NULL_RULE_CRITICAL_RATIO` and `α = NULL_RULE_DECAY_POWER`. The
 *   GK15 value is exact for polynomials of degree 22 and `E_0` measures the
 *   degree 13, so with a decrease `r` per two degrees the error is about
 *   `r^4.5·E_0`; the power `α = 3` is smaller, for safety.
 *
 * The panel error is the larger of this estimate and the QUADPACK error, so
 * it is never smaller than the QUADPACK error.
 *
 * It is an estimate, not a bound. Measured on one panel `[−1, 1]` with a
 * kink at `t`:
 *
 * - For `10x + 3 + max(0, x − t)` and `eˣ + 0.01·|x − t|` (25,000 positions
 *   with `|t| < 0.99`), it was never smaller than the true error.
 * - Nearer to an endpoint, the kink is seen by one node only (the outer
 *   node is at `0.9915`), and the estimate was up to 15 times too small. A
 *   kink between the outer node and the endpoint is seen by no node
 *   (`hiddenEdgeError` examines that gap).
 * - A smooth part that the null rules see more than the kink can hide a
 *   small kink: for `e^(5x) + 0.0316·|x − 0.51|` the panel reports
 *   `1.9e-6` for a true error of `8.3e-5`. In a sweep of `10x + 3`, `eˣ`
 *   and `cos 3x` plus a kink or a jump of size `1`, `10⁻²` or `10⁻⁴`, 121
 *   of 33,948 panels were too small, 116 of them with `cos 3x`. On the panels of the bisections, the
 *   smooth part is resolved and the kink is seen: the adaptive quadrature of
 *   this example reports `4.3e-10` for a true error of `1.7e-11`.
 *
 * On smooth integrands, the evaluation counts are the same as with the
 * QUADPACK error alone (`∫₀¹ eˣ dx`, `∫₀^π sin x dx` and `∫₋₅⁵ dx/(1 + x²)`
 * converge on the 16 starting panels).
 *
 * The estimate is `NaN` when a sample is not finite.
 */
function nullRuleError(
  samples: readonly number[],
  absHalfLength: number,
  noise: number
): number {
  const pairs: number[] = [];
  for (let k = 0; k < 4; k++) {
    const even = NULL_RULES[2 * k];
    const odd = NULL_RULES[2 * k + 1];
    let n0 = 0;
    let n1 = 0;
    for (let i = 0; i < 15; i++) {
      n0 += even[i] * samples[i];
      n1 += odd[i] * samples[i];
    }
    pairs.push(Math.hypot(n0, n1) * absHalfLength);
  }
  if (!pairs.every((e) => Number.isFinite(e))) return NaN;
  // A pair of the size of the rounding of the samples (`noise`, see `gk15`)
  // is not information about the integrand: it is taken as 0. Without this,
  // the rounding of a polynomial integrand gave an error of some units in
  // the last place of the magnitude, and `∫₋₃₀³⁰ x³ dx = 0` did not meet the
  // absolute tolerance `1e-12`.
  for (let k = 0; k < 4; k++) if (pairs[k] <= noise) pairs[k] = 0;
  const largest = Math.max(...pairs);
  if (largest === 0) return 0;
  let r = 0;
  for (let k = 0; k < 3; k++) {
    if (pairs[k] === 0) continue;
    r =
      pairs[k + 1] === 0
        ? Number.POSITIVE_INFINITY
        : Math.max(r, pairs[k] / pairs[k + 1]);
  }
  if (r > 1) return NULL_RULE_SAFETY * largest;
  if (r > NULL_RULE_CRITICAL_RATIO) return NULL_RULE_SAFETY * r * pairs[0];
  return (
    NULL_RULE_SAFETY *
    NULL_RULE_CRITICAL_RATIO ** (1 - NULL_RULE_DECAY_POWER) *
    r ** NULL_RULE_DECAY_POWER *
    pairs[0]
  );
}

/** The size of the rounding of a null rule, in units of the rounding of the
 * samples (`gk15`): `Number.EPSILON` times the integral of the magnitude of
 * the integrand on the panel, plus the rounding of the positions of the
 * nodes. QUADPACK uses the same bound for the rounding of the GK15 value. */
const NULL_RULE_NOISE_ULPS = 50;
/** The factor of safety of `nullRuleError`. */
const NULL_RULE_SAFETY = 10;
/** The largest ratio of two consecutive pairs of null rules for which
 * `nullRuleError` takes the integrand as smooth on the panel. */
const NULL_RULE_CRITICAL_RATIO = 0.25;
/** The power of the ratio in the estimate of a smooth panel
 * (`nullRuleError`). */
const NULL_RULE_DECAY_POWER = 3;

interface Panel {
  a: number;
  b: number;
  value: number;
  error: number;
  /** The number of bisections that produced this panel from a starting
   * panel: 0 for a starting panel, and one more than the parent for a child.
   * Set by the adaptive loop, not by `gk15`. */
  depth?: number;
  /** The QUADPACK error of the panel alone, without the null-rule estimate
   * that `error` includes (`nullRuleError`), plus the same `hiddenEdgeError`
   * as `error`. Set by `gk15`. The test of the accuracy of a shell next to a
   * singular endpoint (`SHELL_RELATIVE_ERROR`, `endpoint-quadrature.ts`)
   * reads this error: it was calibrated with the QUADPACK error, and on the
   * shells of `sin(3·ln t)/t` next to 0 the null-rule estimate is 1 to 150
   * times larger. With `error`, the first shell failed the test, and the
   * oscillation of the shells was not found. With the test loosened to
   * `1e-7` instead, the inaccurate shells of `|x − 0.7|^(−3/4)` passed it,
   * and the result was `± 2.5e-7` for a true error of `9.1e-4`. */
  quadpackError?: number;
  /** The part of `error` that comes from the rounding of the nodes to the
   * doubles (`positionShift`). Set by `gk15`, added to `error` by the
   * adaptive loop (`adaptiveFinite`). Bisection does not make the
   * sum of these parts smaller: each node is still up to half a unit in the
   * last place from its exact position. */
  positionError?: number;
  /** The largest slope of the integrand between two consecutive nodes of the
   * panel, at the positions of the nodes as `gk15` computes them (0 when
   * they are all one double), times the half width of the panel. It is
   * computed as `|Δf|·(h/Δx)`, without the slope itself, which can overflow
   * when `Δx` is a few doubles (`(x − 1)·2¹⁰⁵⁰` on `[1, 1 + 129·ε]`). Set by
   * `gk15`. */
  slopeTimesHalfLength?: number;
  /** The number of samples of the integrand on this panel, of 15, that are
   * `NaN`. An infinite sample (an integrable singularity at a node) is not
   * counted. Set by `gk15`. */
  nanSamples?: number;
  /** The number of samples of the integrand on this panel, of 15, that are
   * not finite (`NaN` or infinite). Set by `gk15`. */
  nonFiniteSamples?: number;
  /** The largest magnitude of a finite sample on this panel, or `-∞` when
   * no sample is finite. Set by `gk15`. */
  largestFinite?: number;
  /** The smallest and the largest node of this panel where the sample is
   * `NaN`. Set by `gk15` when `nanSamples` is not 0. */
  nanNodes?: [first: number, last: number];
  /** True when the boundary of a `NaN` set in this panel or in a panel it
   * comes from was examined, and the values next to it were of rounding size
   * (`nanSetBorderIsLarge`). The panel and its children are then not
   * examined again. Set by the adaptive loop. */
  nanUndecided?: boolean;
  /** The sample at the center of the panel. Set by `gk15`. The center of a
   * panel is the common endpoint of its two children, so the adaptive loop
   * gives it to them as an edge sample (`edgeA`, `edgeB`). */
  centerSample?: number;
  /** The samples at the four nodes nearest to `a` and to `b`, nearest
   * first. Set by `gk15`, read by `hiddenEdgeError`. */
  nodesNearA?: [number, number, number, number];
  nodesNearB?: [number, number, number, number];
  /** The sample of the integrand AT `a` and AT `b`, when the adaptive loop
   * has it (see `hiddenEdgeError`). */
  edgeA?: number;
  edgeB?: number;
  /** True when the panel touches a bound of the integral, and its nodes do
   * not see the area next to the bound that the probes of `boundGapError`
   * see: the error that the nodes give is less than `1/BOUND_GAP_UNSEEN`
   * times this area and times the magnitude of the value of the panel. Set
   * by the adaptive loop. */
  boundGapUnseen?: boolean;
}

/**
 * The value at `x` of the parabola through the points `(xs[i], vs[i])`.
 */
function parabolaAt(
  xs: readonly [number, number, number],
  vs: readonly [number, number, number],
  x: number
): number {
  const [x0, x1, x2] = xs;
  return (
    (vs[0] * (x - x1) * (x - x2)) / ((x0 - x1) * (x0 - x2)) +
    (vs[1] * (x - x0) * (x - x2)) / ((x1 - x0) * (x1 - x2)) +
    (vs[2] * (x - x0) * (x - x1)) / ((x2 - x0) * (x2 - x1))
  );
}

/** The distances from an endpoint of a panel to the four GK15 nodes nearest
 * to it, in half-widths of the panel, nearest first. */
const EDGE_NODE_DISTANCES = [1 - XGK[0], 1 - XGK[1], 1 - XGK[2], 1 - XGK[3]];

/**
 * An error to add to the GK15 error of a panel, for a jump or a kink of the
 * integrand between an endpoint of the panel and the node nearest to it.
 *
 * No node of GK15 is at an endpoint of the panel: the nearest node is at
 * `0.0043·(b − a)` from it. When the integrand jumps inside this gap, all 15
 * samples are on one side of the jump. The Gauss and the Kronrod sums then
 * agree, the error estimate of the panel is about 0 (exactly 0 for a constant
 * piece), and the area between the jump and the endpoint is lost. A kink in
 * the gap loses the area between the two pieces in the same way. For
 * `1/max(ε, √(x² + y²) − 1)` cut to 0 at `x = −√(1 − y²)` with `ε = 0.01`,
 * the quadrature on `[−10, 10]` reported `converged` with an error of about
 * `6e-10` when its true error was `5e-6` (`y = 0.1`, a jump), `2e-5`
 * (`y = 0.640025`, a kink) and `0.2` (one `y` near `0.78`). An outer integral
 * over `y` of this inner integral had an error of `4e-4`.
 *
 * The test uses the sample AT the endpoint, when the adaptive loop has it:
 * the center of the parent panel, or a common endpoint of two starting
 * panels. The parabola through the three nodes nearest to the endpoint
 * predicts the sample at the endpoint, and the parabola through the next
 * three nodes predicts the sample at the nearest node. On a smooth piece the
 * first prediction is the better one: its distance is much shorter (its
 * error is about 20 times smaller for a smooth integrand). When the first
 * prediction misses by more than the second one, the gap may hide a jump or
 * a kink, and the area lost is at most the miss times the gap.
 *
 * The jump can also be AT the endpoint (`Floor` at an integer, `Sign` at 0,
 * a value at one point only): then no area is lost, but the sample at the
 * endpoint still misses, in each panel that ends there, after each
 * bisection. To tell the two cases apart, the integrand is sampled once
 * more, at `HIDDEN_EDGE_PROBE` times the gap from the endpoint. When this
 * sample agrees with the parabola of the nodes as well as the nearest node
 * does, the jump or the kink is between the probe and the endpoint, and the
 * bound is the miss times this much shorter distance. Otherwise the bound is
 * the miss times the gap, and the panel is bisected until the bound meets
 * the tolerance (each bisection halves the gap). A smooth integrand that
 * varies faster than the nodes can follow can also fail the test, and is
 * bisected, as it must be. A sample that is not finite (a singularity at the
 * endpoint, a removable singularity at a node) gives no test.
 */
function hiddenEdgeError(p: Panel, f: (x: number) => number): number {
  const halfWidth = 0.5 * Math.abs(p.b - p.a);
  // The distances from each endpoint to the four nodes nearest to it, in
  // half widths, at the positions of the nodes as `gk15` computes them. On a
  // panel not many units in the last place wide, the nodes are rounded to
  // the doubles, and these distances are not `EDGE_NODE_DISTANCES`: the
  // parabolas of a smooth integrand fitted at the nominal distances miss the
  // edge sample by the slope times the rounding. When rounded nodes
  // coincide, no parabola can be fitted, and the edge sample is compared
  // with the nearest node alone.
  const distancesA = [0, 1, 2, 3].map(
    (k) => (nodeAt(p.a, p.b, k) - p.a) / halfWidth
  );
  const distancesB = [0, 1, 2, 3].map(
    (k) => (p.b - nodeAt(p.a, p.b, 14 - k)) / halfWidth
  );
  const atEdge = (
    endpoint: number,
    direction: 1 | -1,
    edge: number | undefined,
    nodes: [number, number, number, number] | undefined,
    distances: number[]
  ): number => {
    if (edge === undefined || nodes === undefined) return 0;
    if (!Number.isFinite(edge) || !nodes.every((v) => Number.isFinite(v)))
      return 0;
    const [v0, v1, v2, v3] = nodes;
    const [d0, d1, d2, d3] = distances;
    // The gap between the endpoint and its nearest node: at least the
    // nominal one, and the whole distance to the rounded node when it is
    // farther. On the panel `[J − u, J]` (`u` the spacing of the doubles at
    // `J`, a jump at `J`), all the nodes round to `J`, the gap is the whole
    // panel, and with the nominal gap the error was `5e-10` for a lost area
    // of `1.2e-7` (`J = 10⁶ + 0.3`).
    const gap = Math.max(EDGE_NODE_DISTANCES[0], d0) * halfWidth;
    const rounding =
      64 *
      Number.EPSILON *
      Math.max(
        Math.abs(edge),
        Math.abs(v0),
        Math.abs(v1),
        Math.abs(v2),
        Math.abs(v3)
      );
    if (!(0 < d0 && d0 < d1 && d1 < d2 && d2 < d3)) {
      // The step from the edge sample to the nearest node, against the
      // change that the slope of the panel predicts over the gap. With the
      // step alone, a smooth integrand on panels some doubles wide reported
      // each change of one double as a hidden jump: on the 16 starting
      // panels of `∫ e^(x − 10⁹) dx` over `[10⁹, 10⁹ + 10⁻⁵]` (5 doubles
      // each), `1.4e-14` per endpoint.
      // The slope is the largest between two distinct consecutive nodes of
      // the panel (`Panel.slopeTimesHalfLength`): the four nodes nearest to the endpoint
      // can be one double.
      // A change that is not finite is no evidence that the step is smooth.
      const step = Math.abs(edge - v0);
      const change = 2 * (p.slopeTimesHalfLength ?? 0) * (gap / halfWidth);
      return Number.isFinite(change) && step <= change + rounding
        ? 0
        : step * gap;
    }
    const miss = Math.abs(edge - parabolaAt([d0, d1, d2], [v0, v1, v2], 0));
    const inward = Math.abs(v0 - parabolaAt([d1, d2, d3], [v1, v2, v3], d0));
    if (miss <= inward + rounding) return 0;
    // The probe is inside the gap, near the endpoint, and at least some
    // units in the last place from it (`direction` points into the panel).
    const probe =
      endpoint +
      direction *
        Math.max(
          gap * HIDDEN_EDGE_PROBE,
          4 * Number.EPSILON * Math.abs(endpoint)
        );
    const distance = Math.abs(probe - endpoint);
    if (distance > 0 && distance < gap) {
      const sample = f(probe);
      const predicted = parabolaAt(
        [d0, d1, d2],
        [v0, v1, v2],
        distance / halfWidth
      );
      if (
        Number.isFinite(sample) &&
        Math.abs(sample - predicted) <= inward + rounding
      )
        return miss * distance;
    }
    return miss * gap;
  };
  return (
    atEdge(p.a, 1, p.edgeA, p.nodesNearA, distancesA) +
    atEdge(p.b, -1, p.edgeB, p.nodesNearB, distancesB)
  );
}

/** The probes of `boundGapError` are at the distances `(b − a)·2^(−k)` from
 * a bound of the integral, for `k` a multiple of `BOUND_PROBE_STEP` from
 * `BOUND_PROBE_STEP` to `BOUND_PROBE_DEEPEST`. With a step of 4 levels, a
 * peak `e^(−x/δ)` has a probe at a distance between `δ` and `16·δ`, where its
 * value is at least `e^(−16) ≈ 1e-7` times its height. */
const BOUND_PROBE_STEP = 4;
const BOUND_PROBE_DEEPEST = 72;

/**
 * Whether the four nodes of a panel nearest to a bound of the integral have
 * the same value, to the rounding of the samples (`64·ε` times their
 * magnitude), or are all 0. The adaptive loop computes the probes of
 * `boundGapError` next to a bound only for such a panel, and for each later
 * panel at a bound where the probes found an area.
 *
 * Next to a bound, a removable singularity computed as written loses its
 * digits to cancellation, and the computed integrand there is not the
 * function: `(1 − cos x)/x²` is 0 for `x` below about `2^(−26.5)`, and
 * `(eˣ − 1 − x)/x²` and `(x − ln(1 + x))/x²` are `−1/x` and `1/x` when
 * `eˣ` and `1 + x` round to 1. No test on the samples tells this from a peak
 * of the function. When every panel at a bound was probed, the quadrature
 * bisected the panel at 0 into this part of the computed integrand:
 * `∫₀¹ (1 − cos x)/x² dx` took 45,172 evaluations instead of 255, with a
 * true error `4.5e-9` 29 times its reported error, and
 * `∫₀¹ (eˣ − 1 − x)/x² dx` was `−34.55`, divergent, for `0.5996`. The nodes
 * of such an integrand are not all equal: they see its variation over the
 * panel. The nodes of a peak that no node reaches see the level of the
 * integrand around it: 0 where the peak underflows (`e^(−10⁸·x)`), or a
 * constant (`1 + 10³·e^(−10⁸·x)`).
 *
 * A peak on an integrand that varies next to the bound (`eˣ + e^(−10⁸·x)`) is
 * not found.
 */
function nodesAreFlat(
  nodes: readonly [number, number, number, number] | undefined
): boolean {
  if (nodes === undefined || !nodes.every((v) => Number.isFinite(v)))
    return false;
  const largest = Math.max(...nodes);
  const smallest = Math.min(...nodes);
  const magnitude = Math.max(Math.abs(largest), Math.abs(smallest));
  return largest - smallest <= 64 * Number.EPSILON * magnitude;
}

/** The nodes of a panel do not see the area of `boundGapError`
 * (`Panel.boundGapUnseen`) when the error that the nodes give is less than
 * `1/BOUND_GAP_UNSEEN` times this area and times the magnitude of the value
 * of the panel. Next to a peak that no node reaches, the nodes see a
 * resolved integrand: their error is the rounding of the samples, or 0 when
 * all the samples are 0. After a peak was found, the panels at the bound are
 * probed also when the nodes vary, and next to a singular endpoint (the
 * `x^(−0.99)` of `e^(−10⁸·x)/x^0.99`) the nodes see the growth of the
 * integrand: one of the two ratios is small. Measured on panels at a
 * singular endpoint: for `x^(−0.9)` at 0, the area is about 5 times the
 * error of the nodes at each depth; for `t/(1 − t)³` at 1 (`∫₀^∞ x dx` after
 * the change of variable of an infinite bound), the area is much larger,
 * because the deepest probe is very large, but the error of the nodes is a
 * large part of the value of the panel. */
const BOUND_GAP_UNSEEN = 2 ** 20;

/** The position of the probe `k` of `boundGapError` next to the bound
 * `bound` of an integral of width `span` (`direction` points into the
 * interval). */
function boundProbePosition(
  bound: number,
  direction: 1 | -1,
  span: number,
  k: number
): number {
  return bound + direction * span * 2 ** -k;
}

/**
 * An estimate of the area of the integrand between a bound of the integral
 * and the node nearest to it that the nodes of the panel `p`, which touches
 * the bound, do not see, or 0 when the probes show no such area.
 *
 * The integrand is not sampled at a bound of the integral, where it can be
 * singular, so `hiddenEdgeError` has no edge sample there and gives no test.
 * The nearest node is at `0.0043` times the width of the panel from the
 * bound, and a peak narrower than this gap is not seen by the 15 nodes. For
 * `e^(−10⁸·x)` on `[0, 1]`, the node nearest to 0 of the starting panels is
 * at `2.7e-4`, where the integrand is 0 in double precision: every node gave
 * 0, the Gauss and the Kronrod sums agreed, and the quadrature gave `0`,
 * converged, with an error of 0, for an integral of `1e-8`.
 *
 * The integrand is sampled inside the gap, at the positions of
 * `boundProbePosition`. These positions depend on the width of the whole
 * integral, not on the width of the panel, so that the panels that touch the
 * bound after each bisection use the same positions, and `probe` computes
 * each sample once (at most `BOUND_PROBE_DEEPEST / BOUND_PROBE_STEP` samples
 * for each bound). The parabola through the three nodes nearest to the bound
 * predicts each sample. The prediction of the nearest node by the next three
 * nodes misses by `inward`, which is the size of the error of such a
 * prediction on a smooth integrand (as in `hiddenEdgeError`). When a sample
 * misses its prediction by more than `inward` plus the rounding, the
 * integrand changes in the gap in a way that the nodes do not see. The
 * result is then the sum, for each part of the gap between two consecutive
 * probes, of the width of the part times the larger miss at its two ends
 * (the miss of the deepest probe for the part between it and the bound, and
 * the miss of the outermost probe for the part between it and the nearest
 * node). The caller makes the error of the panel at least this area, and the
 * panel is bisected toward the bound until its nodes see the peak.
 *
 * The caller computes the probes only next to the flat nodes of
 * `nodesAreFlat`, and at a bound where the probes found an area. The deepest
 * probe is computed first, and the other probes only when it misses its
 * prediction or is not finite. A peak whose largest value is at the bound
 * makes the deepest probe miss, and a flat integrand that has no peak costs
 * one sample for each bound of the integral. When every panel at a bound
 * computed all its probes, the test cost 27 samples for each integral, and a
 * double integral with 4 starting panels at each level cost 8,190 samples
 * instead of 4,032.
 *
 * Not found: a peak narrower than the deepest probe, which is at the smaller
 * of `(b − a)·2^(−BOUND_PROBE_DEEPEST)` and the spacing of the doubles at the
 * bound (`2⁻⁵²` at 1, about `2⁻³²` at `10⁶`); and a peak inside the gap whose
 * largest value is not at the bound, when the deepest probe does not miss. A
 * sample that is not finite gives no test.
 */
function boundGapError(
  p: Panel,
  bound: number,
  direction: 1 | -1,
  span: number,
  probe: (k: number) => number
): number {
  const nodes = direction === 1 ? p.nodesNearA : p.nodesNearB;
  if (nodes === undefined || !nodes.every((v) => Number.isFinite(v))) return 0;
  const halfWidth = 0.5 * Math.abs(p.b - p.a);
  // The distances from the bound to the four nodes nearest to it, in half
  // widths, at the positions of the nodes as `gk15` computes them. When
  // rounded nodes coincide, no parabola can be fitted and there is no test.
  const [d0, d1, d2, d3] = [0, 1, 2, 3].map(
    (k) =>
      Math.abs(nodeAt(p.a, p.b, direction === 1 ? k : 14 - k) - bound) /
      halfWidth
  );
  if (!(0 < d0 && d0 < d1 && d1 < d2 && d2 < d3)) return 0;
  const [v0, v1, v2, v3] = nodes;
  const gap = d0 * halfWidth;
  const inward = Math.abs(v0 - parabolaAt([d1, d2, d3], [v1, v2, v3], d0));
  const nodeMagnitude = Math.max(
    Math.abs(v0),
    Math.abs(v1),
    Math.abs(v2),
    Math.abs(v3)
  );

  // The levels of the probes inside the gap, from the outermost to the
  // deepest.
  const levels: number[] = [];
  for (
    let k = BOUND_PROBE_STEP;
    k <= BOUND_PROBE_DEEPEST;
    k += BOUND_PROBE_STEP
  ) {
    const distance = Math.abs(
      boundProbePosition(bound, direction, span, k) - bound
    );
    if (distance === 0) break;
    if (distance < gap) levels.push(k);
  }
  if (levels.length === 0) return 0;
  // The distance and the miss of the probe of level `k`, and whether the
  // miss is larger than the error of the prediction on a smooth integrand.
  const measure = (k: number) => {
    const distance = Math.abs(
      boundProbePosition(bound, direction, span, k) - bound
    );
    const sample = probe(k);
    const miss = Math.abs(
      sample - parabolaAt([d0, d1, d2], [v0, v1, v2], distance / halfWidth)
    );
    const rounding =
      64 * Number.EPSILON * Math.max(nodeMagnitude, Math.abs(sample));
    return { distance, miss, large: miss > inward + rounding };
  };
  // The deepest probe first: a peak whose largest value is at the bound
  // makes it miss, and on a smooth integrand it is the only probe that is
  // computed (one sample for each bound of the integral). When the four
  // nodes are 0, every probe is computed: a peak whose value underflows at
  // the bound and at the nodes is seen only by the probes between them.
  // For `x²⁵·e⁻ˣ` on `[0, 10⁷]`, the nearest node is at 2680, where `e⁻ˣ`
  // is 0, and the deepest probe at `2e-15`, where `x²⁵` is 0: the
  // quadrature gave `0`, converged, for `25! ≈ 1.55e25`. The probe at 9.5
  // sees the peak.
  const deepest = measure(levels[levels.length - 1]);
  if (
    Number.isFinite(deepest.miss) &&
    !deepest.large &&
    !nodes.every((v) => v === 0)
  )
    return 0;

  const distances: number[] = [];
  const misses: number[] = [];
  let found = false;
  for (const k of levels) {
    const { distance, miss, large } = measure(k);
    if (!Number.isFinite(miss)) continue;
    if (large) found = true;
    distances.push(distance);
    misses.push(miss);
  }
  if (!found) return 0;
  const last = distances.length - 1;
  let area = (gap - distances[0]) * misses[0] + distances[last] * misses[last];
  for (let j = 0; j < last; j++)
    area +=
      (distances[j] - distances[j + 1]) * Math.max(misses[j], misses[j + 1]);
  return area;
}

/** The spacing of the doubles at `x`, or twice it when `x` is just below a
 * power of 2 (`Math.log2` can round up there): a distance from `x` that
 * moves it to another double. */
function ulpOf(x: number): number {
  const m = Math.abs(x);
  if (!(m >= 2 ** -1022)) return Number.MIN_VALUE;
  return 2 ** (Math.floor(Math.log2(m)) - 52);
}

/** A step of `staircaseError` is resolved when its chord's slope differs
 * from the slopes next to it by less than this fraction of the change over
 * the step. Smooth integrands that the doubles resolve have a small
 * fraction (about `1/64` for `e^(−(x − 10¹⁴)²)`, whose doubles are `1/64`
 * apart); a peak narrower than the spacing has 1. */
const STAIRCASE_RESOLVED = 0.5;

/**
 * The area that the rounding of the samples' positions to the doubles can
 * move, for a quadrature over a variable other than `x` (the map of a
 * semi-infinite interval, see `quadrature`): `samples` holds the value of the
 * integrand at each double `x` where it was sampled. Each double stands for
 * the positions that round to it, so the integrand that the quadrature sees
 * is a staircase of the doubles, and the quadrature integrates the staircase.
 * Where it sampled two consecutive doubles `x₀ < x₁`, it resolved a step of
 * the staircase: over `[x₀, x₁]`, the staircase has the area of the chord
 * of the two samples, and the integrand can differ from the chord. When the
 * slope of the integrand on `[x₀, x₁]` is between the slope of the chord and
 * the slopes of the chords to the nearest samples on each side, the
 * difference is at most `(x₁ − x₀)²` times the largest difference of these
 * slopes (`bend`) divided by 4 (a tent reaches it). When the integrand is
 * monotone on `[x₀, x₁]`, it is at most `(x₁ − x₀)·|f(x₁) − f(x₀)|/2`. The
 * samples cannot show which case holds: the samples 1, 0, 0 at three
 * consecutive doubles are those of a smooth integrand and those of a peak
 * narrower than the spacing. So the first bound is the area of the step
 * only when the slopes change by much less than the slope of the chord
 * (`STAIRCASE_RESOLVED`). Otherwise the area is `x₁ − x₀` times the larger
 * of `|f(x₁) − f(x₀)|` and `(x₁ − x₀)·bend`, the change of the integrand
 * that the samples next to the step show: a step whose two samples are
 * equal can hold a peak. A step with no sample on either side, or a sample
 * that is not finite next to it, has `(x₁ − x₀)·|f(x₁) − f(x₀)|`. A peak
 * between two doubles whose samples there and next to them barely change is
 * not seen, as a peak between the nodes of a panel is not: with the doubles
 * 1/8 apart next to 10¹⁵, `e^(−((x − c − 1/16)/0.03)²)` from `c = 10¹⁵` has
 * the value `0.0024 ± 0.0049` for an exact 0.053.
 *
 * The rounding of the nodes of a quadrature over `x` is in the error of each
 * panel (`positionShift`); over another variable, the panels can be much
 * narrower than the spacing of the doubles of `x`, and a panel whose samples
 * are all at one double sees no change. Next to 10²⁰ the doubles are 16,384
 * apart, and `∫ e^(−(x − 10²⁰)²) dx` from 10²⁰ to ∞ integrates 1 up to
 * 10²⁰ + 8,192 and 0 above: it was `8191.99999999 ± 4·10⁻⁷` for an exact
 * `√π/2`. With the first area alone, the error of
 * `∫ e^(−(x − 10¹⁴)²) + 1/(x ln² x) dx` from 10¹⁴, where the doubles are
 * 1/64 apart and the peak is resolved, was `0.016` for a true error of
 * about `5·10⁻⁷`.
 */
function staircaseError(samples: Map<number, number>): number {
  const xs = Float64Array.from(samples.keys()).sort();
  const ys = xs.map((x) => samples.get(x)!);
  const n = xs.length;
  // The slope of the chord from sample `i` to sample `i + 1`, or `+∞` when
  // it is not finite.
  const slope = (i: number) => {
    const s = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
    return Number.isFinite(s) ? s : Number.POSITIVE_INFINITY;
  };
  let area = 0;
  for (let i = 0; i + 1 < n; i++) {
    // `x₁ − x₀` is exact for two doubles that are close, and their midpoint
    // rounds to one of them only when no double is between them.
    const width = xs[i + 1] - xs[i];
    if (!Number.isFinite(width)) continue;
    const mid = xs[i] + 0.5 * width;
    if (mid !== xs[i] && mid !== xs[i + 1]) continue;
    const step = Math.abs(ys[i + 1] - ys[i]);
    if (!Number.isFinite(step)) continue;
    const chord = slope(i);
    let bend = i > 0 || i + 2 < n ? 0 : Number.POSITIVE_INFINITY;
    if (i > 0) bend = Math.max(bend, Math.abs(chord - slope(i - 1)));
    if (i + 2 < n) bend = Math.max(bend, Math.abs(slope(i + 1) - chord));
    if (!(bend < Number.POSITIVE_INFINITY)) bend = Number.POSITIVE_INFINITY;
    const change = width * bend;
    area +=
      width *
      (change < STAIRCASE_RESOLVED * step
        ? change / 4
        : bend < Number.POSITIVE_INFINITY
          ? Math.max(step, change)
          : step);
  }
  return area;
}

/** The distance from an endpoint of a panel to the probe of
 * `hiddenEdgeError`, as a fraction of the distance from the endpoint to the
 * nearest node. */
const HIDDEN_EDGE_PROBE = 2 ** -40;

/** The `i`-th GK15 node of the panel `[a, b]`, in increasing order (`i`
 * from 0 to 14): the position where `gk15` samples the integrand. The node
 * is clamped to the panel: on a panel a few doubles wide, the rounded
 * center minus the rounded offset of an outer node can round to a double
 * outside it, and `∫ (2 − x) dx` over `[1, 1 + 5ε]` sampled the integrand
 * at `1 − ε/2`, where an integrand such as `√(x − 1)` is not defined. */
function nodeAt(a: number, b: number, i: number): number {
  const center = 0.5 * (a + b);
  const halfLength = 0.5 * (b - a);
  const x =
    i < 7
      ? center - halfLength * XGK[i]
      : i === 7
        ? center
        : center + halfLength * XGK[14 - i];
  return Math.min(Math.max(x, Math.min(a, b)), Math.max(a, b));
}

/**
 * Twice the magnitude of the change of the GK15 value of the panel that
 * the rounding of its nodes to the doubles makes (see `gk15`): `|h·Σ w_k·
 * s_k·(x̃_k − x_k)|`, with `s_k` the slope of the samples at the nodes on each
 * side of node `k` (one side at the outer nodes), 0 between nodes that
 * round to the same double.
 */
function positionShift(
  a: number,
  b: number,
  samples: readonly number[]
): number {
  const h = 0.5 * (b - a);
  const xs = Array.from({ length: 15 }, (_, i) => nodeAt(a, b, i));
  const abscissa = (i: number) => (i < 7 ? -XGK[i] : i === 7 ? 0 : XGK[14 - i]);
  const weight = (i: number) =>
    i < 7 ? WGK[i] : i === 7 ? WGK[7] : WGK[14 - i];
  // `Δf·(shift/Δx)`, not `(Δf/Δx)·shift`: the slope alone can overflow
  // when `Δx` is a few doubles.
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    const lo = Math.max(0, i - 1);
    const hi = Math.min(14, i + 1);
    const dx = xs[hi] - xs[lo];
    if (dx === 0) continue;
    const shift = xs[i] - a - h * (1 + abscissa(i));
    sum += weight(i) * (samples[hi] - samples[lo]) * (shift / dx);
  }
  // Twice the first-order estimate: on `[10⁶, 10⁶ + 10⁻⁹]` (8 doubles) the
  // estimate was 0.9 times the change.
  return 2 * Math.abs(h * sum);
}

/**
 * Apply the GK15 rule to a single finite panel `[a, b]`.
 * Returns the 15-point estimate and an error estimate: the larger of the
 * QUADPACK error and the null-rule error (`nullRuleError`).
 */
export function gk15(f: (x: number) => number, a: number, b: number): Panel {
  const center = 0.5 * (a + b);
  const halfLength = 0.5 * (b - a);
  const absHalfLength = Math.abs(halfLength);

  // The integrand is sampled at the nodes of `nodeAt`, which are in `[a, b]`.
  const fc = f(nodeAt(a, b, 7));
  let resg = WG[3] * fc; // 7-point Gauss accumulator
  let resk = WGK[7] * fc; // 15-point Kronrod accumulator

  // Function values at the ± node pairs, kept for the resasc refinement.
  const fv1: number[] = new Array(7);
  const fv2: number[] = new Array(7);

  // Non-central Gauss nodes: XGK[1], XGK[3], XGK[5].
  for (let j = 0; j < 3; j++) {
    const k = 2 * j + 1;
    const f1 = f(nodeAt(a, b, k));
    const f2 = f(nodeAt(a, b, 14 - k));
    fv1[k] = f1;
    fv2[k] = f2;
    const fsum = f1 + f2;
    resg += WG[j] * fsum;
    resk += WGK[k] * fsum;
  }

  // Kronrod-only nodes: XGK[0], XGK[2], XGK[4], XGK[6].
  for (let j = 0; j < 4; j++) {
    const k = 2 * j;
    const f1 = f(nodeAt(a, b, k));
    const f2 = f(nodeAt(a, b, 14 - k));
    fv1[k] = f1;
    fv2[k] = f2;
    resk += WGK[k] * (f1 + f2);
  }

  const value = resk * halfLength;

  // Error estimate (QUADPACK dqk15): scale the Gauss/Kronrod difference by the
  // local mean-deviation `resasc` so a smooth panel reports a tight bound.
  const reskh = resk * 0.5;
  let resasc = WGK[7] * Math.abs(fc - reskh);
  for (let k = 0; k < 7; k++)
    resasc += WGK[k] * (Math.abs(fv1[k] - reskh) + Math.abs(fv2[k] - reskh));
  resasc *= absHalfLength;

  let error = Math.abs((resk - resg) * halfLength);
  if (resasc !== 0 && error !== 0)
    error = resasc * Math.min(1, Math.pow((200 * error) / resasc, 1.5));
  const quadpackError = error;

  // The difference of the two sums can be near 0 by chance for a kink or a
  // jump inside the panel: the error is also at least the estimate of the
  // null rules of the same 15 samples (`nullRuleError`).
  let resabs = WGK[7] * Math.abs(fc);
  for (let k = 0; k < 7; k++)
    resabs += WGK[k] * (Math.abs(fv1[k]) + Math.abs(fv2[k]));
  resabs *= absHalfLength;
  const samples = [
    fv1[0],
    fv1[1],
    fv1[2],
    fv1[3],
    fv1[4],
    fv1[5],
    fv1[6],
    fc,
    fv2[6],
    fv2[5],
    fv2[4],
    fv2[3],
    fv2[2],
    fv2[1],
    fv2[0],
  ];
  // The rounding of the samples: of their values (some units in the last
  // place of `resabs`), and of the positions of the nodes, which are
  // doubles. A node is up to half a unit in the last place of `center` from
  // its exact position, and the sample there differs by up to the slope of
  // the integrand times that distance. On `[10⁹, 10⁹ + 1e-6]` (8 units in
  // the last place wide), the null rules of `e^(x − 10⁹)` measured this
  // rounding, `2e-14`, and the error was `2.3e-13` for a true error of
  // `8e-22`. The slope is the largest slope between two consecutive nodes,
  // at their rounded positions, and it is kept multiplied by the half
  // length (`Panel.slopeTimesHalfLength`), which does not overflow: with
  // `(x − 1)·2¹⁰⁵⁰` on `[1, 1 + 129·ε]`, the slope was `+∞`, the noise floor
  // `+∞` suppressed every null-rule pair, and the result was `converged` with
  // a true error of 1e4 times its error.
  let slopeTimesHalfLength = 0;
  for (let i = 0; i + 1 < 15; i++) {
    const dx = nodeAt(a, b, i + 1) - nodeAt(a, b, i);
    if (dx !== 0)
      slopeTimesHalfLength = Math.max(
        slopeTimesHalfLength,
        Math.abs(samples[i + 1] - samples[i]) * (absHalfLength / Math.abs(dx))
      );
  }
  const nodeRounding = ulpOf(center) * slopeTimesHalfLength;
  const noise = NULL_RULE_NOISE_ULPS * (Number.EPSILON * resabs + nodeRounding);
  const nullError = nullRuleError(samples, absHalfLength, noise);
  // The QUADPACK error is never larger than `resasc`, the integral of the
  // deviation of the integrand from its mean on the panel, and the null-rule
  // estimate is not either. A panel where the integrand is not resolved
  // (`sin(1/x)` next to 0) has a null-rule estimate of 10 times its largest
  // pair, which can be larger than `resasc`. With this bound, the error of
  // `∫₀¹ sin(1/x) dx` is `6.1e-5` (`5.7e-5` with the QUADPACK error alone);
  // without it, `3.4e-4`, for a true error of `4e-7`, and the caller used
  // the Monte-Carlo fallback (`quadratureBeatsMonteCarlo`).
  if (nullError > error) error = Math.max(error, Math.min(nullError, resasc));

  // The nodes are doubles: the rule samples the integrand at `x̃_k`, not at
  // the exact nodes `x_k = a + h·(1 + t_k)` (`t_k` the GK15 abscissae, `h`
  // the half length). The value then differs from the GK15 value by about
  // `h·Σ w_k·f'(x_k)·(x̃_k − x_k)`. The distance `x̃_k − a` is exact when
  // `x̃_k` and `a` are within a factor 2 of each other (Sterbenz), which is
  // the case when the shifts matter (the panel is narrow against its
  // distance to 0); otherwise it is rounded by at most `ε·|x̃_k − a|`. So
  // `x̃_k − x_k` is known, and the slope `f'` is read from the samples next
  // to the node. Each shift is up to half a unit in the last place of
  // `center`, whatever the width of the panel: `sin(10³·(x − a))` over
  // `[10⁶, 10⁶ + 0.01]` was `converged`, `± 2.2e-13`, for a true error of
  // `2.3e-11`, and `∫ e^(x − 10⁹) dx` over `[10⁹, 10⁹ + 10⁻⁴]` `± 1.1e-18`
  // for `3.8e-13`. The term is computed only when it can be much larger than
  // the rounding of the value: `ulp(center)·slope·h > 16·ε·resabs`. Below
  // that, it is of the size of the rounding of the sum of the panels, and
  // on the panels of `∫₋₃₀³⁰ x³ dx = 0` (where it cancels by symmetry) it
  // was larger than the absolute tolerance `1e-12`.
  const shift =
    nodeRounding > 16 * Number.EPSILON * resabs
      ? positionShift(a, b, samples)
      : 0;
  // The term is not in `error` here: the adaptive loop adds it
  // (`adaptiveFinite`), and the lobes of the oscillatory quadrature
  // (`oscillatory-quadrature.ts`) have their own floor for this rounding
  // (`lobeRoundingScale`); with the term in the error of each lobe panel,
  // `∫ from 10⁵ of sin t/√t` had no result. It is not in `quadpackError`
  // either: the test of the accuracy of a shell next to a singular endpoint
  // reads it (see `Panel.quadpackError`), and the term grows next to a
  // singular point (the uncertainty of an extrapolation reads `error`).
  // A term that is not finite is not known: it makes the error of the panel
  // `+∞`, and the adaptive loop bisects the panel (it was 0).
  const positionError = Number.isFinite(shift)
    ? shift
    : Number.POSITIVE_INFINITY;

  // Count the `NaN` samples and the other samples that are not finite, and
  // find the largest finite sample. A `NaN` value can also come from samples
  // `+∞` and `−∞` in the same panel, which are not `NaN` samples.
  let nanSamples = 0;
  let nonFiniteSamples = 0;
  let largestFinite = Number.NEGATIVE_INFINITY;
  let nanFirst = Number.POSITIVE_INFINITY;
  let nanLast = Number.NEGATIVE_INFINITY;
  const tally = (v: number, x: number) => {
    if (Number.isFinite(v)) {
      if (Math.abs(v) > largestFinite) largestFinite = Math.abs(v);
      return;
    }
    nonFiniteSamples += 1;
    if (Number.isNaN(v)) {
      nanSamples += 1;
      nanFirst = Math.min(nanFirst, x);
      nanLast = Math.max(nanLast, x);
    }
  };
  tally(fc, nodeAt(a, b, 7));
  for (let k = 0; k < 7; k++) {
    tally(fv1[k], nodeAt(a, b, k));
    tally(fv2[k], nodeAt(a, b, 14 - k));
  }

  const panel: Panel = {
    a,
    b,
    value,
    error,
    quadpackError,
    positionError,
    slopeTimesHalfLength,
    nanSamples,
    nonFiniteSamples,
    largestFinite,
    centerSample: fc,
    nodesNearA: [fv1[0], fv1[1], fv1[2], fv1[3]],
    nodesNearB: [fv2[0], fv2[1], fv2[2], fv2[3]],
  };
  if (nanSamples > 0) panel.nanNodes = [nanFirst, nanLast];
  return panel;
}

/** Selection key: a non-finite panel error is treated as the worst offender. */
function errorKey(e: number): number {
  return Number.isFinite(e) ? e : Number.POSITIVE_INFINITY;
}

/** A panel whose value or error is non-finite (e.g. the integrand hit a
 * removable singularity at a node). It contributes 0 to the running totals but
 * still blocks convergence until it is subdivided away. */
function panelIsBad(p: Panel): boolean {
  return !Number.isFinite(p.value) || !Number.isFinite(p.error);
}

/**
 * Number of equal panels the adaptive loop starts from, instead of the single
 * panel `[a, b]`.
 *
 * A single starting panel makes convergence a function of what 15 nodes happen
 * to see, and the adaptive loop can never recover from a first panel that reads
 * as zero: the GK/Gauss difference is then also ~0, so the error estimate meets
 * `atol` and the integral "converges" on the first evaluation. The witness is a
 * peak far narrower than the interval whose weight vanishes at the center node
 * — `∫₋₅₀⁵⁰ x²·φ(x) dx` (φ the standard normal density) samples `0` at the
 * center and `~1e-22` at every other node, and returns `3e-21 ± 5e-21` for a
 * true value of `1`. The bare `∫φ` over the same interval converges correctly,
 * because `φ(0)` is sampled.
 *
 * Starting from a fixed subdivision raises the sampling floor so the peak is
 * seen. This is a mitigation, not a guarantee — a peak narrower than `(b−a)/N`
 * can still be missed, and the error estimate remains unable to report it.
 *
 * `N = 16` was picked by measuring relative error and evaluation count over a
 * battery (Gaussian moments 0/1/2/4/6 over `[-50, 50]`, the comb `φ(x)³⁵⁰`,
 * `sin`, `√x`, `1/(1+x²)`, `e^(−x²)`, and a semi-infinite χ² tail):
 *
 * | N | moments 1–6      | `∫φ³⁵⁰` rel. err | total evaluations |
 * | - | ---------------- | ---------------- | ----------------- |
 * | 1 | all 100% wrong   | 2250%            | 1575              |
 * | 2 | exact            | 25%              | 3360              |
 * | 8 | exact            | 2.7%             | 3450              |
 * | 16| exact            | 0.14%            | 4410              |
 * | 32| exact            | 0.001%           | 6390              |
 *
 * Two panels already fix the moment family; the comb is what buys the rest.
 * The aggregate cost is ~2.8× the single-panel budget, but it is not uniform:
 * more starting panels often SAVE refinements later (`e^(−x²)` over `[-5, 5]`
 * costs 225 evaluations at N=1 and 240 at N=16). The real cost lands on
 * integrals that used to converge on the first panel — `∫₀¹ sin x` goes from 15
 * to 240 evaluations, i.e. a compiled integral called per plotted sample goes
 * from ~40 µs to ~130 µs. That is the trade: a 3× slower cheap integral in
 * exchange for a whole family that was silently, confidently wrong.
 *
 * NESTING: this floor MULTIPLIES across the levels of an iterated integral,
 * which runs one full quadrature per outer node — a smooth 2-D integral goes
 * from 225 to 57 600 evaluations (256×), and another 16× per added dimension.
 * A caller that nests must pass `initialPanels` explicitly; see
 * `initialPanelsForDimensions`.
 */
const INITIAL_PANELS = 16;

/** The minimum number of panels, all non-finite, that stops the adaptive
 * loop of `adaptiveFinite` with a `NaN` result. The loop also requires that a
 * bisection gave two non-finite children. See `mustStopAllBad` in
 * `adaptiveFinite`. */
const ALL_BAD_STOP_PANELS = 16;

/** The smallest number of `NaN` samples (or of samples that are not finite),
 * of the 15 samples of a panel, that shows that the integrand is `NaN` (or
 * not finite) on a part of the panel, not only at some isolated points. A
 * point is at most one node of a panel, so a few isolated points give a few
 * such samples. See `nanRegion` and `refinementFailed` in `adaptiveFinite`. */
const NAN_MAJORITY = 8;

/** The largest ratio of the values next to the boundary of a set where the
 * integrand is `NaN` to the largest finite sample of the integrand, for which
 * that set is not reported as a region with no value (`nanRegion` in
 * `adaptiveFinite`). Below this ratio the integrand has decreased to the size
 * of the rounding of its largest value at the boundary, which is also what an
 * integrand that overflows in its tail shows (`sinh x/cosh² x` is `∞/∞` for
 * `x > 710`, where its value is about `10⁻³⁰⁸`). See `nanSetBorderIsLarge`. */
const NAN_BORDER_RATIO = 2 ** -50;

/** The distance from the boundary of a `NaN` set, as a fraction of the
 * interval, of the first point where `nanSetBorderIsLarge` reads the
 * integrand. The function also reads it at 2, 4 and 8 times this distance. */
const NAN_BORDER_DISTANCE = 2 ** -20;

/** The largest number of boundaries of `NaN` sets that one adaptive loop
 * examines (`nanSetBorderIsLarge`). Each examination costs about 30 to 60
 * evaluations of the integrand. After this number, a `NaN` set is not
 * reported as a region with no value. */
const NAN_BORDER_TESTS = 32;

/** The smallest error that `adaptiveQuadrature` reports, in units of
 * `Number.EPSILON` times the larger of `|estimate|` and the sum of the
 * magnitudes of the panel values: the rounding of a sum of double values.
 * See the floor in `adaptiveQuadrature`. */
const ROUNDOFF_ULPS = 4;

/**
 * A panel at most this number of spacings of the doubles wide samples the
 * integrand on a staircase: its 15 nodes round to a few doubles, so its
 * error is a rounding of the positions that a bisection cannot make much
 * smaller (see `roundedPositions` in `adaptiveFinite`).
 */
const ROUNDED_PANEL_ULPS = 16;

/**
 * The smallest number of bisections of a panel far from both endpoints
 * (`interiorSite` in `GaussKronrodOutcome`, `endpoint-quadrature.ts`) for
 * `adaptiveQuadrature` to read the panel as the site of a singularity
 * inside the interval, and to split the interval there
 * (`interiorSingularPoint`).
 *
 * The endpoint analysis (`shellsDiverge`, `tailUnresolved` and the
 * extrapolation of the shells, `resolveSingularEndpoints`) reads only the
 * panels at the two endpoints. A singularity inside the interval was not
 * analyzed: `∫₋₁² (t − 0.3)⁻² dt`, which diverges, gave `8.9e16`, and
 * `∫₋₁² |t − 1/3|^(−1/2) dt` reported `converged` with an error of `4.9e-10`
 * when its true error was `1.3e-8`. Measured with 16 starting panels: an
 * algebraic singularity inside the interval is bisected 52 times or more (to
 * the spacing of the doubles), and a logarithmic singularity, a kink, a jump
 * and a peak of width `1e-6` at most 32 times. A split at a point where the
 * integrand is smooth gives the same value, at the cost of a second
 * quadrature.
 */
const INTERIOR_SITE_DEPTH = 40;

/**
 * A panel far from both endpoints is also the site of a singularity when its
 * width is at most this number of spacings of the doubles at its position
 * (`Number.EPSILON·|x|`). Far from 0, the spacing stops the bisection before
 * `INTERIOR_SITE_DEPTH`: next to the pole of `(t − 1000000.3)⁻²` on
 * `[999999, 1000002]`, the doubles are `1.2e-10` apart and a starting panel
 * can be bisected about 31 times. Next to 1/3, 4096 spacings are a depth of
 * about 39, the same reading as `INTERIOR_SITE_DEPTH`; a jump of `⌊t⌋` on
 * `[0, 3.3]` (depth 30, width `2e-10`) is not a site.
 */
const INTERIOR_SITE_ULPS = 4096;

/** The number of times `adaptiveQuadrature` splits an interval at a
 * singularity inside it (see `INTERIOR_SITE_DEPTH`): a half can split again,
 * at another singularity, up to this depth. */
const MAX_INTERIOR_SPLITS = 3;

/**
 * The per-level starting-panel count for a `dimensions`-deep iterated integral,
 * chosen so the floor stays ~`INITIAL_PANELS` for the WHOLE integral instead of
 * per level. Without this an iterated integral pays `INITIAL_PANELS^dimensions`
 * — the 256× above — which would recreate the stalls this seeding exists to
 * prevent. 1-D is unchanged at 16; 2-D uses 4 per level (16 total), 3-D uses 3
 * (27 total). Never below 2, because a single starting panel is the defect.
 */
export function initialPanelsForDimensions(dimensions: number): number {
  if (!Number.isFinite(dimensions) || dimensions < 2) return INITIAL_PANELS;
  return Math.max(2, Math.round(Math.pow(INITIAL_PANELS, 1 / dimensions)));
}

/**
 * Whether a NON-converged adaptive-quadrature result should still be preferred
 * over the Monte-Carlo fallback that every caller keeps for it.
 *
 * `converged: false` means "GK15 did not reach `rtol` (1e-10) within its panel
 * budget" — it does NOT mean the result is bad. A budget-exhausted panel set
 * routinely carries a residual error bound many orders of magnitude tighter
 * than anything sampling can reach: the Monte-Carlo estimator's own noise floor
 * is its standard error, ~`1/√n` relative (≈3e-4 at `n = 1e7`, ≈1e-2 at
 * `n = 1e4`). Handing such a result to Monte Carlo replaces a MORE accurate
 * answer with a less accurate one, and pays `n` integrand evaluations to do it.
 *
 * That trade is merely wasteful when one integrand evaluation is a few
 * nanoseconds of compiled arithmetic, and catastrophic when it is itself a
 * quadrature: for an iterated integral whose outer level stalls at 1e-8, the
 * fallback runs 1e7 inner quadratures — ~8 minutes — to turn a `± 3e-8` answer
 * into a `± 1e-3` one. The sample budget is picked from whether the integrand
 * COMPILED, never from what one sample costs, so nesting multiplies it.
 *
 * So reserve the fallback for results Monte Carlo could actually improve: a
 * non-finite estimate, or an error bound no better than the sampler's floor.
 * A near-zero estimate has no relative scale to compare against and keeps the
 * historical fallback. A result whose error holds the area that the rounding
 * of the samples' positions can move (`roundedPositions`) is kept whatever
 * its error: the random samples are doubles too, and Monte Carlo gave
 * `15.1 ± 0.76` for `∫ e^(−(x − 10²⁰)²) dx` from 10²⁰ to ∞, and `8143 ± 28`
 * from 10²⁰ to 10²⁰ + 10⁶ (exact `√π/2` for both).
 *
 * @param monteCarloSamples the sample count the caller would spend on the
 * fallback — the floor is `1/√n` relative, so a smaller budget accepts a looser
 * quadrature bound.
 */
export function quadratureBeatsMonteCarlo(
  r: { estimate: number; error: number; roundedPositions?: true },
  monteCarloSamples: number
): boolean {
  if (!Number.isFinite(r.estimate) || !Number.isFinite(r.error)) return false;
  if (r.roundedPositions === true) return true;
  const scale = Math.abs(r.estimate);
  if (!(scale > 0)) return false;
  return r.error <= scale / Math.sqrt(monteCarloSamples);
}

/**
 * How many consecutive corner refinements make one comparison block in the
 * endpoint-divergence test below. 20 halvings shrink the corner interval by
 * ~1e6, so a bounded integrand's block contribution drops by the same factor —
 * a wide margin against the `SHELL_DECAY` threshold.
 */
const SHELL_BLOCK = 20;

/**
 * The largest block-over-block ratio still read as "the tail is shrinking".
 *
 * The exactly-solvable family fixes this: `x^(−p)` on `[0, 1]` sheds blocks in
 * the ratio `2^((1−p)·SHELL_BLOCK)`, so the test says "divergent" exactly for
 * `p ≥ 1 + log₂(SHELL_DECAY)/SHELL_BLOCK`. At 0.99 that boundary is `p ≈
 * 1.00072`: `1/x` (ratio exactly 1) and every stronger pole are caught, while
 * the convergent `x^(−0.999)` (ratio 0.9862) and `x^(−0.99)` (0.8706) are not.
 * The remaining gap is `x^(−p)` with `1 − 0.0007 < p < 1` — convergent, but its
 * shells are within 1.4 % of a log-divergent one's over a 1e6 range of `x`, so
 * no finite sampling separates them.
 *
 * Erring high is deliberate: a false positive rejects a legitimate integral,
 * a false negative only leaves the pre-existing Monte-Carlo fallback in place.
 * The same choice makes `1/(x·ln x)` (divergent) and `1/(x·ln²x)` (convergent)
 * BOTH stay below this threshold: their block ratios are `1 − B/n` and
 * `1 − 2B/n` at refinement depth `n`, i.e. both approach 1 from below and
 * neither reaches 0.99 inside the panel budget. A different test separates
 * them: the exponent of the power of the depth that the shells follow (see
 * `shellsDecayAsPower`).
 *
 * A slowly varying factor can push the ratio of a CONVERGENT integral above
 * this threshold for a while: `x^(−0.95)·ln x` sheds blocks in the ratio
 * `2^(−1)·(m + 20)/m` at depth `m`, which is `1.28` at the first comparison and
 * falls toward `0.5` only as the depth grows. So a ratio above the threshold
 * is not enough: the ratio must also have stopped falling, or must stay above
 * the threshold when its fall is extrapolated (see `shellsDiverge`).
 */
const SHELL_DECAY = 0.99;

/**
 * The largest relative fall of the block ratio from one shell to the next
 * that is still read as "the ratio has stopped falling".
 *
 * For a pole of order 1 or more the ratio is constant (`1/x`, `1/x²`) or
 * approaches its limit geometrically (`tan x` at `π/2`, where the shells are
 * `ln 2 + O(4^(−k))`), so it is flat to much better than this. With a
 * logarithmic factor `lnᵠx` the ratio falls by about `20·q/m²` per shell at
 * depth `m`: more than this bound until `m ≈ 300·√q`, by which point the
 * ratio of an integrand `x^(−p)·lnᵠx` with `p < 0.995` is below
 * `SHELL_DECAY`.
 */
const SHELL_TREND_FLAT = 2e-4;

/**
 * The relative difference within which three successive block ratios of
 * {@link shellsDiverge} are the SAME ratio. The shells of a pure power
 * `t^(−p)` shrink geometrically, each `2^(p−1)` of the one before, so their
 * block ratio is constant to the rounding of the block sums (about `1e-15`).
 * A ratio that rises toward 1 (the shells of `1/(t·ln t)`, which diverges,
 * are about `1/k` at depth `k`) changes by about `20/k²` per shell, `2e-5`
 * at the deepest shells a bound at 0 allows, far more than this. (That
 * integrand is not a case for this test: its ratio stays below
 * `SHELL_DECAY` at every reachable depth, and its divergence is found by
 * `shellsDecayAsPower`.)
 */
const SHELL_GEOMETRIC_SAME = 1e-9;

/**
 * The smallest width of a shell, in spacings of the doubles at the endpoint
 * (`|endpoint|·ε`, or the smallest denormal at 0), whose rounding does not
 * matter to {@link SHELL_GEOMETRIC_SAME}. The nodes of a narrower shell are
 * rounded to the doubles. Next to a nonzero endpoint the corner panel reaches
 * such widths after about 30 bisections, before the `2·SHELL_BLOCK + 2`
 * shells of the first comparison. The 42 shells of `(1 − x)^(−0.99993)` next
 * to 1 on `[0, 1]` end with a shell of 64 spacings, and their block ratios
 * are `0.999026`, `0.999033` and `0.999031`: the same ratio to `7e-6`, not
 * to `SHELL_GEOMETRIC_SAME`. The value is the same as for
 * `ACCURATE_SHELL_SPACINGS` (`endpoint-quadrature.ts`), the width of the
 * shells that the extrapolation reads.
 *
 * A block ratio below 1 by less than the rounding of the deepest shells is
 * not told from the ratio 1 of a pole: next to 1, `(1 − x)^(−0.9999995)`
 * gives its value, and `(1 − x)^(−0.9999999)` (block ratio `1 − 1.4e-6`) is
 * still `+∞`, as `1/(1 − x)`. At 0, the shells are not rounded, and that
 * band is `1 − p < 7e-11` (see `SHELL_GEOMETRIC_SAME`).
 */
const SHELL_ROUNDING_SPACINGS = 2 ** 20;

/**
 * The largest quotient of two successive falls of the logarithm of the block
 * ratio that is read as a GEOMETRIC fall.
 *
 * A pole with a large regular part (`1/(1 − x) − 100` at `x = 1`) has shells
 * `ln 2 − 100·w` for a shell of width `w`, so its block ratio approaches 1
 * from above, and the fall halves from one shell to the next. A logarithmic
 * factor gives falls in the quotient `(m/(m + 1))²` at depth `m`, about 0.93
 * at the first comparison and closer to 1 after. A geometric fall has the
 * limit `ln r − d·γ/(1 − γ)` for the last fall `d` and the quotient `γ`.
 */
const SHELL_GEOMETRIC_FALL = 0.6;

/**
 * The margin, in halvings, added to the depth that `shellsDiverge` assumes
 * when it extrapolates a falling ratio.
 *
 * The extrapolation assumes the fall comes from a factor `ln(1/x)ᵠ`, whose
 * contribution to the logarithm of the ratio is `c/m` at depth `m`, where `m`
 * counts halvings from a distance of 1 to the endpoint. A logarithm with a
 * different scale (`ln(x/1000)`) shifts `m`. Assuming a DEEPER `m` than the
 * true one makes the extrapolated limit LOWER than the true one, so the
 * margin only delays a diagnosis of divergence; it never makes one.
 */
const SHELL_DEPTH_MARGIN = 2 * SHELL_BLOCK;

/**
 * The smallest number of shells with which `shellsDecayAsPower` estimates the
 * exponent of the shells. The estimate assumes that the shells are a power
 * `C·k^(−p)` of the depth `k`, and the terms of lower order make it too low:
 * for the shells `ln(1 + 1/k)` of `−1/(t·ln t)` at 0 on `[0, ½]` (exactly
 * `p = 1`), the estimate is `0.878` after 60 shells, `0.981` after 100 and
 * `0.9967` after 200. Next to a nonzero endpoint the corner panel is
 * bisected only about 48 times (see `shellsDiverge`), so there the test is
 * not available: at 48 shells, the estimate for `1/(x·ln x)` at `∞` (`0.87`)
 * and for the convergent `1/(x·ln^1.1 x)` (`0.95`) are on the same side of 1.
 */
const SHELL_POWER_MIN_SHELLS = 10 * SHELL_BLOCK;

/**
 * The largest exponent `p` of the shells `C·k^(−p)` (see
 * `shellsDecayAsPower`) for which the shells can belong to a divergent
 * integral. The series of the terms `k^(−p)` diverges for `p ≤ 1` and
 * converges for `p > 1`. The margin above 1 is for the terms of lower order:
 * `−1/(t·ln t) − 5/(t·ln²t)` (divergent) gives an estimate of `1.003` after
 * 200 shells. Measured after 200 shells at 0 on `[0, ½]`: `−1/(t·ln t)`
 * gives `0.9967`, and the convergent `1/(t·ln²t)` gives `1.99`,
 * `1/(t·(−ln t)^1.02)` gives `1.017`, and `−t^0.0001/(t·ln t)` gives `1.021`.
 *
 * An exponent above {@link SHELL_POWER_CERTAIN} and at most this one does
 * not decide: the convergent `1/(t·(−ln t)^p)` with `p` from 1 to about
 * `1.008` (`∫₀^½ = (ln 2)^(1−p)/(p − 1)`, at least 125) and `−t^ε/(t·ln t)`
 * with `ε` up to about `3·10⁻⁵` give the same estimates as the divergent
 * `−1/(t·ln t)` after 200 shells. The estimate approaches `p` as the shells
 * get deeper (for `p = 1.001`: `0.9977` after 200 shells, `1.0009` after
 * 1000), so the refinement continues, and the extrapolation of the shells
 * (`shellTail`, `endpoint-quadrature.ts`) finds the value of the integral
 * when the shells are deep enough. When it does not, the result has no
 * value and no sign (`undecided`). Before, the result was a divergence, and
 * `∫₀^½ dt/(t·(−ln t)^1.001) = 1000.37` was `+∞`; before this test, it was a
 * wrong finite value: the part of the tail past the deepest shell is most of
 * the integral.
 */
const SHELL_POWER_DIVERGENT = 1.005;

/**
 * The largest exponent `p` of the shells `C·k^(−p)` (see
 * `shellsDecayAsPower`) that is read as a divergence without doubt. The
 * estimate of the exponent is too low by the terms of lower order: the
 * shells of the convergent `1/(t·(−ln t)^(1 + ε))` at 0 on `[0, ½]` give
 * `0.9944` after 200 shells for a small `ε`, the lowest estimate that the
 * test reads (the error falls as the square of the depth). The divergent
 * `1/(t·(−ln t)^0.99)` gives `0.9845` after 200 shells and `0.99` after
 * 1000, and `1/(t·(−ln t)^0.9)` gives less. An exponent between this one and
 * {@link SHELL_POWER_DIVERGENT} does not decide.
 */
const SHELL_POWER_CERTAIN = 0.99;

/**
 * The largest difference between the exponents that `shellsDecayAsPower`
 * estimates from three successive pairs of blocks. The estimates for a power
 * of the depth agree to within `0.003` after 200 shells. Shells whose sum
 * oscillates slowly (`(2 + sin(ln t))/(t·ln t)`) give estimates that change
 * sign from one pair to the next.
 */
const SHELL_POWER_SPREAD = 0.05;

/**
 * The smallest `|Σ shells| / Σ|shells|` a block must have for its sum to mean
 * anything. A block of shells that alternate in sign sums to a small residue of
 * near-cancelling terms; the ratio of two such residues is noise and can land
 * anywhere (`∫₀¹ sin(1/x)/x dx` — conditionally convergent — produces 7.6).
 * Divergence, by contrast, needs a tail of consistent sign, so a real one
 * scores ~1 here.
 */
const SHELL_COHERENCE = 0.5;

/**
 * The smallest number of shells in each half of a short corner series that
 * `tailUnresolved` compares. With fewer, the corner was bisected only a few
 * times, which a bounded integrand can also need.
 */
const SHORT_TAIL_BLOCK = 8;

/** The smallest width of a shell, in spacings of the doubles at the
 * endpoint, that `tailUnresolved` compares in a short corner series. */
const SHORT_TAIL_SPACINGS = 2 ** 8;

/** Signed sum and total magnitude of the block of shells from `from`. */
function blockSum(
  shells: number[],
  from: number
): [sum: number, magnitude: number] {
  let sum = 0;
  let magnitude = 0;
  for (let i = from; i < from + SHELL_BLOCK; i++) {
    sum += shells[i];
    magnitude += Math.abs(shells[i]);
  }
  return [sum, magnitude];
}

/**
 * The ratio of the block of shells that ends at shell `end` (excluded) to the
 * block before it, or `undefined` when the comparison is not available.
 */
function blockRatio(shells: number[], end: number): number | undefined {
  if (end - 2 * SHELL_BLOCK < 0) return undefined;
  const [recent, recentMag] = blockSum(shells, end - SHELL_BLOCK);
  const [prior, priorMag] = blockSum(shells, end - 2 * SHELL_BLOCK);

  // A non-finite block is not evidence either way: a deep enough shell makes
  // ANY integrand with an unbounded endpoint overflow, convergent or not
  // (`x^(−0.99)` reaches `1e320` at denormal `x`), so the comparison is
  // simply unavailable.
  if (!Number.isFinite(recent) || !Number.isFinite(prior) || prior === 0)
    return undefined;

  // Both block sums must be sums, not cancellation residues.
  if (
    Math.abs(recent) < SHELL_COHERENCE * recentMag ||
    Math.abs(prior) < SHELL_COHERENCE * priorMag
  )
    return undefined;
  return recent / prior;
}

/**
 * What the shells toward an endpoint show (see `shellsDiverge`):
 * - `'divergent'`: the integral diverges.
 * - `'slow'`: the shells decrease as a power `C·k^(−p)` of the depth `k`
 *   with `p` near 1, and do not show whether the integral diverges (see
 *   `SHELL_POWER_DIVERGENT`).
 * - `'shrinks'`: the shells were compared as a power of the depth, the
 *   estimates of the exponent agree, and one of them is above
 *   `SHELL_POWER_DIVERGENT`.
 * - `'noisy'`: the block ratio is at least `SHELL_DECAY`, below 1, and has
 *   stopped falling, but the three ratios are the same ratio only to the
 *   rounding of the deepest shell (see `SHELL_ROUNDING_SPACINGS`). The
 *   shells do not show a divergence: the extrapolation of the shells decides
 *   (`resolveSingularEndpoints`, through `unresolved`).
 * - `undefined`: the shells do not decide, or were not compared as a power
 *   of the depth.
 */
type ShellVerdict = 'divergent' | 'slow' | 'shrinks' | 'noisy' | undefined;

/**
 * Whether the shells toward an endpoint decrease as a power `C·k^(−p)` of the
 * depth `k` with `p` near 1 or below: the signature of a divergent integral
 * whose block ratio stays below `SHELL_DECAY` at every depth that the doubles
 * allow, or of a convergent one whose value is mostly past the deepest
 * shell. The result is `'divergent'` when every estimate of `p` is at most
 * `SHELL_POWER_CERTAIN`, `'slow'` when they are at most
 * `SHELL_POWER_DIVERGENT`, `'shrinks'` when they agree and one is above
 * `SHELL_POWER_DIVERGENT`, and `undefined` when the estimate is not
 * available or does not decide (too few shells, a block ratio that is not
 * available or not in `(0, 1)`, an estimate that is not positive, or
 * estimates that do not agree). The shells of `−1/(t·ln t)` at 0 are
 * `ln(1 + 1/k)`, about `1/k`, and `∫₀^½ −1/(t·ln t) dt` is `+∞` (the antiderivative is
 * `−ln(−ln t)`), but the block ratio is about `1 − 20/k` and reaches 0.99
 * only at `k = 2000`, past the deepest shell (about 1070 next to 0).
 *
 * The series of the terms `k^(−p)` diverges when `p ≤ 1`, because its
 * partial sums grow as `ln k` (`p = 1`) or as `k^(1−p)` (`p < 1`), and
 * converges when `p > 1`. Shells that decrease geometrically (a pure power
 * of `t`, a bounded integrand) decrease faster than every power of `k`.
 *
 * The exponent is read from the change of the block ratio `r` with the
 * depth. For shells `C·k^(−p)`, the block ratio at depth `m` is about
 * `((m + B)/m)^(−p)` for `B = SHELL_BLOCK`, so `−ln r` is about `B·p/m`,
 * and `−1/ln r` is about `m/(B·p)`: it increases by `1/p` when the blocks
 * move `B` shells deeper. This estimate does not need the depth `m` itself,
 * which is not known when the logarithm in the integrand has a different
 * scale (`ln(t/1000)`).
 *
 * The exponent is estimated from the four block ratios that end at the last
 * shell and `B`, `2·B` and `3·B` shells before it, which gives three
 * estimates. The shells are such a power when all of the block ratios are in
 * `(0, 1)`, the three estimates are positive, at most
 * `SHELL_POWER_DIVERGENT`, and agree to within `SHELL_POWER_SPREAD`. A
 * geometric decrease has a constant block ratio, so the change of `−1/ln r`
 * is zero or a rounding error, and the estimate is very large or negative.
 */
function shellsDecayAsPower(shells: number[]): ShellVerdict {
  const n = shells.length;
  if (n < SHELL_POWER_MIN_SHELLS) return undefined;
  let lowest = Infinity;
  let highest = -Infinity;
  let previous: number | undefined;
  for (let j = 3; j >= 0; j--) {
    const ratio = blockRatio(shells, n - j * SHELL_BLOCK);
    if (ratio === undefined || !(ratio > 0 && ratio < 1)) return undefined;
    const inverse = -1 / Math.log(ratio);
    if (previous !== undefined) {
      const p = 1 / (inverse - previous);
      // A non-positive estimate is a geometric decrease or noise (see
      // below): no decision.
      if (!(p > 0)) return undefined;
      lowest = Math.min(lowest, p);
      highest = Math.max(highest, p);
    }
    previous = inverse;
  }
  // Estimates that do not agree are not a power of the depth, and do not
  // show that the shells decrease faster than one: no decision. The adaptive
  // loop then keeps the verdict of the last comparison, so that the
  // rounding of the deepest shells of a slow tail (one estimate that is
  // very large) does not clear it.
  if (highest - lowest > SHELL_POWER_SPREAD) return undefined;
  if (highest > SHELL_POWER_DIVERGENT) return 'shrinks';
  return highest <= SHELL_POWER_CERTAIN ? 'divergent' : 'slow';
}

/**
 * Whether the refinement toward an endpoint stopped before it could tell a
 * convergent tail from a divergent one: at some point the block ratio of the
 * shells was at least `SHELL_DECAY` (with a block that carries more than the
 * tolerance), and `shellsDiverge` deferred the decision because the ratio was
 * still falling.
 *
 * This happens next to a NONZERO endpoint, where the corner panel reaches the
 * spacing of the floating-point numbers after about 48 bisections, and the
 * loop stops on `roundoffStop`: the falling ratio can belong to `(1 − x)^(−0.95)·ln(1 − x)` (convergent, but
 * the part of the tail closer to 1 than the spacing holds almost half of the
 * integral) or to `1/(1 − x) − 10⁴` (divergent).
 */
function tailUnresolved(
  shells: number[],
  tolerance: number,
  width: number,
  endpoint: number
): boolean {
  // A corner that was bisected more than `3·SHELL_BLOCK` times had room for
  // `shellsDiverge` to follow the fall of the ratio (an endpoint at 0 allows
  // about 1000 bisections), so its decision stands.
  if (shells.length > 3 * SHELL_BLOCK) return false;
  // Next to a bound of large magnitude, the corner panel reaches the spacing
  // of the doubles before `2·SHELL_BLOCK` bisections (about 29 next to
  // `10⁶`), so no block ratio is available. The two halves of the shells
  // are compared instead: `1/(x − 10⁶)` on `[10⁶, 10⁶ + 1]` (divergent) has
  // shells of `ln 2` each, and the quadrature gave `22.7 ± 0.58` for it.
  // The shells narrower than `SHORT_TAIL_SPACINGS` spacings of the doubles
  // at the endpoint are left out: their nodes are rounded to the doubles
  // (the last two of the 29 shells next to `10⁶` are `0.708` and `0.5`).
  if (shells.length < 2 * SHELL_BLOCK) {
    const spacing = Math.max(
      Math.abs(endpoint) * Number.EPSILON,
      Number.MIN_VALUE
    );
    let n = shells.length;
    while (n > 0 && width / 2 ** n < SHORT_TAIL_SPACINGS * spacing) n--;
    const half = Math.floor(n / 2);
    if (half < SHORT_TAIL_BLOCK) return false;
    let recent = 0;
    let recentMagnitude = 0;
    let prior = 0;
    let priorMagnitude = 0;
    for (let i = 0; i < half; i++) {
      const p = shells[n - 2 * half + i];
      const r = shells[n - half + i];
      prior += p;
      priorMagnitude += Math.abs(p);
      recent += r;
      recentMagnitude += Math.abs(r);
    }
    if (!Number.isFinite(recent) || !Number.isFinite(prior) || prior === 0)
      return false;
    // The sums of shells that change sign are cancellation residues (see
    // `SHELL_COHERENCE`).
    if (
      Math.abs(recent) < SHELL_COHERENCE * recentMagnitude ||
      Math.abs(prior) < SHELL_COHERENCE * priorMagnitude
    )
      return false;
    return Math.abs(recent) > tolerance && recent / prior >= SHELL_DECAY;
  }
  for (let end = 2 * SHELL_BLOCK; end <= shells.length; end++) {
    if (!(Math.abs(blockSum(shells, end - SHELL_BLOCK)[0]) > tolerance))
      continue;
    const ratio = blockRatio(shells, end);
    if (ratio !== undefined && ratio >= SHELL_DECAY) return true;
  }
  return false;
}

/**
 * Whether a corner-shell sequence is the signature of a DIVERGENT endpoint.
 *
 * `shells[k]` is the integral over the piece shed by the k-th bisection of the
 * panel touching an endpoint — i.e. the dyadic shells `[x₀+d/2^(k+1), x₀+d/2^k]`
 * of the singular endpoint `x₀`, each computed by GK15 on an interval that does
 * NOT contain the singularity, so each is accurate. The integral near `x₀` is
 * exactly the sum of that series, and the question "does the integral exist"
 * is exactly "does the series converge".
 *
 * The test compares the sum of the last `SHELL_BLOCK` shells against the sum of
 * the `SHELL_BLOCK` before it. A convergent improper integral is Cauchy here:
 * `∫₀¹ x^(−1/2)` sheds `2^(−k/2)`, `∫₀¹ ln x` sheds `k·2^(−k)`, and a bounded
 * integrand sheds `2^(−k)` — every block is a small fraction of its
 * predecessor. A log-divergent one (`1/x`) sheds a CONSTANT `ln 2` per shell,
 * so consecutive blocks are equal; a power-divergent one (`1/x²`) sheds a
 * growing amount. Hence "the last 20 halvings contributed as much as the 20
 * before them" separates the two classes STRUCTURALLY — no threshold on the
 * estimate or on the reported error is involved, which matters because a
 * legitimate improper integral routinely reports a LOOSER relative error than
 * a divergent one does.
 *
 * The sums are SIGNED, so a conditionally convergent oscillatory tail (whose
 * shells do not shrink but do cancel) is not misread as divergent, and a
 * negatively divergent integral (`−1/x`) still shows a ratio of 1.
 *
 * A ratio of at least `SHELL_DECAY` is not enough when the ratio is still
 * falling: `x^(−0.95)·ln x` (convergent, `∫₀¹ = −400`) shows `1.28` at the
 * first comparison. So the ratio is also computed one and two shells
 * earlier. A ratio that has stopped falling means divergence; a falling one
 * means divergence only when its extrapolated limit is at least
 * `SHELL_DECAY` (see `SHELL_GEOMETRIC_FALL` and `SHELL_DEPTH_MARGIN`). `depth` is the number of halvings from a distance of 1 to the
 * endpoint at the first shell, plus `SHELL_DEPTH_MARGIN`; the extrapolation
 * reads the depth of a shell as its index plus `depth`.
 * `deepestLog2Spacings` is the base-2 logarithm of the width of the last
 * shell in spacings of the doubles at the endpoint (see
 * `SHELL_ROUNDING_SPACINGS`): a logarithm, because `2^n` overflows for the
 * more than 1000 shells of a corner at 0, and so does a width over the
 * spacing `Number.MIN_VALUE` at 0.
 *
 * The result is a {@link ShellVerdict}: `'divergent'` for a divergence,
 * `'slow'` or `'shrinks'` from the comparison with a power of the depth (see
 * `shellsDecayAsPower`), `'noisy'` for a ratio below 1 that the rounding of
 * the deepest shell leaves undecided, and `undefined` otherwise.
 */
function shellsDiverge(
  shells: number[],
  tolerance: number,
  depth: number,
  deepestLog2Spacings: number
): ShellVerdict {
  const n = shells.length;
  if (n < 2 * SHELL_BLOCK + 2) return undefined;
  const ratioAt = (end: number) => blockRatio(shells, end);

  // A non-shrinking tail below the requested tolerance cannot change the
  // answer; only a tail that actually carries mass is a divergence.
  if (!(Math.abs(blockSum(shells, n - SHELL_BLOCK)[0]) > tolerance))
    return undefined;

  // The ratio at the last three shells. Successive ratios share all but one
  // shell of each block, so the comparisons need only `2·SHELL_BLOCK + 2`
  // shells: next to a NONZERO endpoint `x₀` the corner panel can be bisected
  // only about 48 times before its width reaches the spacing of the
  // floating-point numbers near `x₀` (the loop then stops on `roundoffStop`).
  const last = ratioAt(n);
  const before = ratioAt(n - 1);
  const first = ratioAt(n - 2);
  if (last === undefined || before === undefined || first === undefined)
    return undefined;
  // A ratio below `SHELL_DECAY`: the shells shrink, but they can shrink too
  // slowly for the series to converge (see `shellsDecayAsPower`).
  if (!(last >= SHELL_DECAY)) return shellsDecayAsPower(shells);
  if (!(before > 0) || !(first > 0)) return undefined;

  // The ratio has stopped falling: a pole of order 1 or more — unless the
  // three ratios are the same ratio BELOW 1. The shells then shrink
  // geometrically, and a geometric series converges, however slowly:
  // `t^(−0.9999)` sheds `2^(−0.0001)` of the previous shell every time, a
  // block ratio of `0.9986`, and `∫₀¹ t^(−0.9999) dt` is `10000`; the tail
  // past the deepest shell is found by the extrapolation of the shells
  // (`resolveSingularEndpoints`). A pole of order 1 has a ratio of exactly 1
  // (`1/t` sheds `ln 2` per shell) and a steeper pole a ratio above 1, so a
  // constant ratio below 1 by more than the rounding of the block sums is
  // not a pole (see `SHELL_GEOMETRIC_SAME`). When the deepest shell is
  // narrower than `SHELL_ROUNDING_SPACINGS` spacings, the ratios are the
  // same only to its rounding, and a ratio below 1 does not show a pole
  // (`'noisy'`): `(1 − x)^(−0.99993)` next to 1 on `[0, 1]` was `+∞`, and
  // the integral is `14285.7`. A ratio of at least 1 still does.
  if (last >= before * (1 - SHELL_TREND_FLAT)) {
    const same =
      Math.abs(last - before) <= SHELL_GEOMETRIC_SAME * last &&
      Math.abs(before - first) <= SHELL_GEOMETRIC_SAME * before;
    if (!(last < 1 - SHELL_GEOMETRIC_SAME)) return 'divergent';
    if (same) return undefined;
    // Ratios that rise from shell to shell are those of a logarithmic
    // factor (`1/((1 − x)·(−ln(1 − x))^q)`, which diverges), not rounding.
    if (first < before && before < last) return 'divergent';
    return deepestLog2Spacings < Math.log2(SHELL_ROUNDING_SPACINGS)
      ? 'noisy'
      : 'divergent';
  }

  // The ratio is still falling: extrapolate its limit. The integral diverges
  // only when the limit ratio is still at least `SHELL_DECAY`.
  const fall = Math.log(before) - Math.log(last);
  const previousFall = Math.log(first) - Math.log(before);
  let limit: number;
  if (previousFall > 0 && fall / previousFall <= SHELL_GEOMETRIC_FALL) {
    // A geometric fall (see `SHELL_GEOMETRIC_FALL`).
    const q = fall / previousFall;
    limit = Math.log(last) - (fall * q) / (1 - q);
  } else {
    // A logarithmic factor: model the logarithm of the ratio as `L + c/m` at
    // depth `m` (see `SHELL_DEPTH_MARGIN`), and solve for `L` from the last
    // two ratios.
    const m = n - SHELL_BLOCK + depth;
    limit = m * Math.log(last) - (m - 1) * Math.log(before);
  }
  return limit >= Math.log(SHELL_DECAY) ? 'divergent' : undefined;
}

/**
 * Whether the integrand has values that are not of rounding size next to the
 * boundary of a set where it is `NaN`. `parent` is a panel of `[a, b]` with a
 * majority of `NaN` samples, and `largest` is the largest finite sample on
 * the interval.
 *
 * On each side of the `NaN` nodes of `parent`, the function finds a point
 * where `f` is not `NaN` (it steps out from the outermost `NaN` node by
 * `1/16`, `1/8`, … of the width of `parent`, inside the open interval
 * `(a, b)`), and bisects between the two points until the boundary is known
 * to `NAN_BORDER_DISTANCE·(b − a)/16`. It then reads `f` at `1`, `2`, `4` and
 * `8` times `NAN_BORDER_DISTANCE·(b − a)` from the boundary, away from the
 * `NaN` set. The values at these points, at a fixed fraction of the interval
 * from the boundary, show what is next to the boundary:
 * - next to a set where the integrand has no real value, a value that is not
 *   of rounding size: `√x` at `x = 2⁻²⁰` is `0.001`, and `x^(−1/2)` is large;
 * - in a tail where the terms of a decreasing integrand overflow, a value of
 *   about `10⁻³⁰⁸`: `eˣ/(1 + eˣ)²` is `∞/∞` for `x > 709.8`, and is
 *   `10⁻³⁰⁵` at `x = 702`.
 * The samples of the panels next to the `NaN` set can be far from it: on
 * `[0, 10000]`, the starting panel `[0, 625]` of the logistic density holds
 * its peak, and the `NaN` set starts at `709.8`.
 *
 * Returns `true` when a value read next to a boundary (an infinite value
 * included) is larger than `NAN_BORDER_RATIO` times `largest` (or than the
 * values read, when they are larger). Returns `false` when no boundary
 * could be found (`f` is `NaN` up to the ends of the interval, or the points
 * to read are outside it or `NaN`): then the `NaN` set is not reported as a
 * region with no value.
 */
function nanSetBorderIsLarge(
  f: (x: number) => number,
  a: number,
  b: number,
  parent: Panel,
  largest: number
): boolean {
  if (parent.nanNodes === undefined) return false;
  const distance = (b - a) * NAN_BORDER_DISTANCE;
  const width = parent.b - parent.a;
  // The largest magnitude of `f` next to the boundary on the side `dir`
  // (`-1` for the left, `1` for the right) of the `NaN` node `xNaN`, or
  // `undefined` when no boundary was found on that side.
  const borderValue = (xNaN: number, dir: number): number | undefined => {
    // A panel or an interval so narrow that its sixteenth, or the reading
    // distance, rounds to 0 gives no step to search with: doubling a step
    // of 0 never moves, and the search would read the same `NaN` point
    // without end (`[0, 64 · Number.MIN_VALUE]`).
    if (!(width / 16 > 0) || !(distance > 0)) return undefined;
    let xValue: number | undefined;
    for (let step = width / 16; step <= b - a; step *= 2) {
      const x = xNaN + dir * step;
      if (!(x > a && x < b)) break;
      if (!Number.isNaN(f(x))) {
        xValue = x;
        break;
      }
    }
    if (xValue === undefined) return undefined;
    let n = xNaN;
    let v = xValue;
    while (Math.abs(v - n) > distance / 16) {
      const m = 0.5 * (n + v);
      if (m === n || m === v) break;
      if (Number.isNaN(f(m))) n = m;
      else v = m;
    }
    let result: number | undefined;
    for (let j = 0; j < 4; j++) {
      const x = v + dir * distance * 2 ** j;
      if (!(x > a && x < b)) break;
      const y = f(x);
      if (Number.isNaN(y)) break;
      result = Math.max(result ?? 0, Math.abs(y));
    }
    return result;
  };
  const [first, last] = parent.nanNodes;
  const values = [borderValue(first, -1), borderValue(last, 1)].filter(
    (v): v is number => v !== undefined
  );
  if (values.length === 0) return false;
  const border = Math.max(...values);
  if (border === Number.POSITIVE_INFINITY) return true;
  return border > NAN_BORDER_RATIO * Math.max(largest, border);
}

/**
 * Adaptive GK15 over a finite interval `[a, b]`.
 */
function adaptiveFinite(
  f: (x: number) => number,
  a: number,
  b: number,
  rtol: number,
  atol: number,
  maxIntervals: number,
  initialPanels: number,
  deadline: number | DeadlineFrame | undefined
): GaussKronrodOutcome {
  const panels: Panel[] = [];

  // Incremental accumulators. A non-finite panel contribution must NOT enter
  // the running totals: subtracting a stale `NaN`/`±∞` parent when it is later
  // subdivided into finite children would leave the totals poisoned forever
  // (removable singularity at a node — see `panelIsBad`). Instead, bad panels
  // add 0 to `totalValue`/`totalError` and are tallied in `badPanels`, which
  // gates convergence until every one has been subdivided away.
  let totalValue = 0;
  let totalError = 0;
  // The sum of the `positionError` parts of the errors of all the panels.
  // It is a rounding: like the rounding floor of the result (see
  // `ROUNDOFF_ULPS` in `quadrature`), it is held against
  // `rtol·max(|estimate|, magnitude)`, not against the tolerance of the
  // adaptive loop. With the tolerance, the first part of
  // `∫ from 10⁵ of sin t/√t` (152 wide, a rounding of `6e-12` against a
  // tolerance of `3e-13`) did not converge, and the oscillatory quadrature
  // (`oscillatory-quadrature.ts`) had no result.
  let totalRounding = 0;
  const roundingMet = () =>
    totalRounding <= rtol * Math.max(Math.abs(totalValue), totalMagnitude);
  // Each part meets its own test, and their sum meets the larger of the two
  // tests: with the two tests alone, a reducible error and a rounding of
  // 0.75 times the tolerance each gave a `converged` result with an error of
  // 1.5 times the tolerance (`1.5 + cos(3000·(x − 10⁵))` on
  // `[10⁵, 10⁵ + 1]`, `rtol = 6.31e-10`: 1.89 times).
  const metTolerance = () =>
    totalError - totalRounding <= tolerance() &&
    roundingMet() &&
    totalError <=
      Math.max(
        tolerance(),
        rtol * Math.max(Math.abs(totalValue), totalMagnitude)
      );
  const reducible = (p: Panel) => p.error - (p.positionError ?? 0);
  // The sum of the magnitudes of the panel values, for the absolute
  // tolerance (see `tolerance` below).
  let totalMagnitude = 0;
  let badPanels = 0;
  let roundoffStop = false;
  let divergent = false;
  // True when the loop stopped because the integrand is `NaN` on a set that
  // is not some isolated points (see the test after each bisection below).
  let nanRegion = false;
  // The number of boundaries of `NaN` sets examined by `nanSetBorderIsLarge`
  // (see the test after each bisection below).
  let nanBorderTests = 0;

  // The samples of the probes next to each bound of the integral
  // (`boundGapError`), by the level `k` of the probe: the panels that touch
  // a bound after each bisection read the same probes.
  const probesNearA = new Map<number, number>();
  const probesNearB = new Map<number, number>();
  const boundProbe =
    (bound: number, direction: 1 | -1, cache: Map<number, number>) =>
    (k: number): number => {
      let sample = cache.get(k);
      if (sample === undefined) {
        const previous = boundProbeDepth;
        boundProbeDepth = activeQuadratures;
        try {
          sample = f(boundProbePosition(bound, direction, b - a, k));
        } finally {
          boundProbeDepth = previous;
        }
        cache.set(k, sample);
      }
      return sample;
    };
  const probeNearA = boundProbe(a, 1, probesNearA);
  const probeNearB = boundProbe(b, -1, probesNearB);
  // True when the probes found an area next to the bound `a` (or `b`). The
  // panels at this bound are then probed even when their nodes are not flat
  // (`nodesAreFlat`): when the bisection brings the nearest node to the
  // tail of the peak, the nodes vary, and most of the peak can still be in
  // the gap.
  let peakNearA = false;
  let peakNearB = false;

  // Add to the error of a panel the bound of the area that a jump next to
  // one of its endpoints can hide from the nodes (`hiddenEdgeError`). The
  // error of a panel that touches a bound of the integral is also at least
  // the area that the probes next to the bound see and the nodes do not
  // (`boundGapError`). It is the larger of the two errors, not their sum,
  // so that the error of a panel whose nodes already see a large change
  // toward the bound (a singular endpoint) does not change.
  const addHiddenEdgeError = (p: Panel) => {
    // The rounding of the nodes to the doubles (`positionShift`).
    if (Number.isFinite(p.error)) p.error += p.positionError ?? 0;
    if (Number.isFinite(p.error)) {
      const hidden = hiddenEdgeError(p, f);
      p.error += hidden;
      if (p.quadpackError !== undefined) p.quadpackError += hidden;
      let gapArea = 0;
      if (p.a === a && (peakNearA || nodesAreFlat(p.nodesNearA))) {
        const area = boundGapError(p, a, 1, b - a, probeNearA);
        if (area > 0) peakNearA = true;
        gapArea += area;
      }
      if (p.b === b && (peakNearB || nodesAreFlat(p.nodesNearB))) {
        const area = boundGapError(p, b, -1, b - a, probeNearB);
        if (area > 0) peakNearB = true;
        gapArea += area;
      }
      if (
        gapArea > BOUND_GAP_UNSEEN * p.error &&
        Math.abs(p.value) >= BOUND_GAP_UNSEEN * p.error
      )
        p.boundGapUnseen = true;
      if (gapArea > p.error) p.error = gapArea;
      if (p.quadpackError !== undefined && gapArea > p.quadpackError)
        p.quadpackError = gapArea;
    }
  };

  // Fold a panel into the running totals, skipping non-finite contributions.
  const addPanel = (p: Panel) => {
    if (Number.isFinite(p.value)) {
      totalValue += p.value;
      totalMagnitude += Math.abs(p.value);
    }
    if (Number.isFinite(p.error)) {
      totalError += p.error;
      totalRounding += p.positionError ?? 0;
    }
    if (panelIsBad(p)) badPanels += 1;
  };
  const removePanel = (p: Panel) => {
    if (Number.isFinite(p.value)) {
      totalValue -= p.value;
      totalMagnitude -= Math.abs(p.value);
    }
    if (Number.isFinite(p.error)) {
      totalError -= p.error;
      totalRounding -= p.positionError ?? 0;
    }
    if (panelIsBad(p)) badPanels -= 1;
  };

  // Start from `initialPanels` equal panels rather than the single `[a, b]`.
  // Both counts are floored: a fractional `maxIntervals` would otherwise make
  // the loop run `ceil(n)` times while the `i === n - 1` endpoint clamp never
  // fires, so the last panel would extend PAST `b` and the routine would
  // integrate the wrong interval. Degenerate splits (an interval so narrow the
  // cut points collapse under float roundoff) fall back to the single panel.
  const n = Math.max(
    1,
    Math.min(Math.floor(initialPanels), Math.floor(maxIntervals))
  );
  // The samples at the common endpoints of the starting panels, for the
  // test of a jump next to an endpoint of a panel (`hiddenEdgeError`). The
  // integrand is not sampled at `a` and `b`, where it can be singular.
  const boundarySamples: number[] = [];
  for (let i = 0; i < n; i++) {
    // Deadline check per panel: a panel is at least 15 integrand
    // evaluations, and for an ITERATED integral each evaluation is itself a
    // full inner quadrature, so without this check a nested oscillatory
    // integral under a 1 s `withTimeLimit` ran for minutes. An expired
    // deadline throws the timeout: the deadline belongs to the caller, and a
    // partial sum of panels is not the value of the integral
    // (`docs/TIMEOUT-MODEL.md` §2).
    checkDeadline(deadline);
    const lo = i === 0 ? a : a + ((b - a) * i) / n;
    const hi = i === n - 1 ? b : a + ((b - a) * (i + 1)) / n;
    if (!(lo < hi)) {
      panels.length = 0;
      break;
    }
    const p = gk15(f, lo, hi);
    if (i > 0) p.edgeA = boundarySamples[i - 1];
    if (i < n - 1) {
      boundarySamples.push(f(hi));
      p.edgeB = boundarySamples[i];
    }
    panels.push(p);
  }
  if (panels.length === 0) panels.push(gk15(f, a, b));
  panels.forEach((p) => {
    addHiddenEdgeError(p);
    addPanel(p);
  });

  // Endpoint-divergence bookkeeping: follow the panel that touches each end of
  // the interval. Bisecting it sheds one dyadic shell (the child NOT touching
  // the endpoint) and leaves a new, half-as-wide corner panel — so the adaptive
  // loop already produces the shell series `shellsDiverge` needs, for free and
  // in order. Only the corner chain is tracked: a divergence can only sit at an
  // endpoint, since an interior blow-up would be shed by a bisection on both
  // sides and, at worst, leaves an unsubdividable panel (`roundoffStop`).
  let cornerLo = panels[0];
  let cornerHi = panels[panels.length - 1];
  const shellsLo: number[] = [];
  const shellsHi: number[] = [];
  const shellErrorsLo: number[] = [];
  const shellErrorsHi: number[] = [];
  // The QUADPACK parts of the errors of the shells, for the test of their
  // accuracy (`CornerSeries.shellQuadpackErrors`, `endpoint-quadrature.ts`).
  const shellQuadpackErrorsLo: number[] = [];
  const shellQuadpackErrorsHi: number[] = [];
  // The depth of the first shell of each corner, for `shellsDiverge`: the
  // number of halvings from a distance of 1 to the endpoint (0 for a corner
  // panel wider than 1), plus a margin.
  const depthOf = (p: Panel) =>
    Math.max(0, Math.log2(1 / (p.b - p.a))) + SHELL_DEPTH_MARGIN;
  let depthLo = depthOf(cornerLo);
  let depthHi = depthOf(cornerHi);
  let widthLo = cornerLo.b - cornerLo.a;
  let widthHi = cornerHi.b - cornerHi.a;
  let regionLo = cornerLo.b;
  let regionHi = cornerHi.a;
  // Whether the last comparison of the shells of each corner with a power of
  // the depth found an exponent near 1 (`'slow'`, see `ShellVerdict`). The
  // last comparison is kept when the next ones are not available: the
  // deepest shells of `1/(t·(−ln t)^1.001)` at 0 overflow.
  let slowLo = false;
  let slowHi = false;
  // Whether a comparison of the shells of each corner was `'noisy'` (see
  // `ShellVerdict`). The deeper shells are only noisier, so the shells of
  // that corner are not compared again, and the corner is `unresolved`: the
  // extrapolation of its shells gives the value, or the result is a
  // divergence, as for a tail that the refinement could not resolve.
  let noisyLo = false;
  let noisyHi = false;
  // The spacing of the doubles at each endpoint, as in `tailUnresolved`.
  const spacingLo = Math.max(Math.abs(a) * Number.EPSILON, Number.MIN_VALUE);
  const spacingHi = Math.max(Math.abs(b) * Number.EPSILON, Number.MIN_VALUE);

  // The absolute tolerance `atol` is scaled down for an integrand whose
  // values are small: `rtol` times the sum of the magnitudes of the panel
  // values when that is smaller. With a fixed `atol = 1e-12`, the integral
  // of `x^(−0.999)·10⁻³⁰⁰` on `[0, 1]` (`10⁻²⁹⁷`) was "converged" at
  // `9.76e-300 ± 8.1e-300`. The scale is the sum of the magnitudes, not the
  // magnitude of the sum: an integral of `0` (`sin x` over a period) keeps
  // the absolute tolerance.
  const tolerance = () =>
    Math.max(
      Math.min(atol, rtol * Math.max(totalMagnitude, 0)),
      rtol * Math.abs(totalValue)
    );

  // True when no panel is finite.
  const allPanelsBad = () => badPanels === panels.length;
  // True when a bisection gave two bad children that each have at least
  // `NAN_MAJORITY` samples that are not finite. A non-finite value at one
  // point (a removable singularity such as `(x²-1)/(x²-1)` at x = ±1) is at
  // most one node of a panel. The center of a child can be such a point:
  // with `u = x − ⌊x⌋`, `sin(u)/u` is `0/0` at each integer, and on
  // `[0, 64]` the centers of the 16 starting panels and of their children
  // are integers, so two bad children alone stopped the loop with `NaN`
  // (the integral is `64·2·Si(1/2) = 63.1177`). The other nodes are at
  // irrational fractions of the panel from its center, so isolated points
  // give a few non-finite samples, and two children with a majority of
  // them show that the integrand is not finite on a part of each child.
  let refinementFailed = false;
  // True when the loop must stop with a `NaN` result: no panel is finite,
  // there are at least `ALL_BAD_STOP_PANELS` panels, and a bisection gave
  // two bad children (`refinementFailed`). Without this stop, all errors are
  // infinite and the loop would keep halving panels until they are too narrow
  // to split (more than 30,000 evaluations).
  //
  // "No panel is finite" alone is not enough evidence: k isolated points can
  // make k panels bad. For example, on [0, 16] with the 16 default starting
  // panels, `u/u` with `u = x - floor(x) - 0.5` is NaN at the center of each
  // starting panel and 1 everywhere else. The failed bisection is the
  // evidence that such points do not give. When all panels are bad, the loop
  // bisects a panel with the smallest depth first (see the selection below),
  // so the first bisection moves the point at the center of a starting panel
  // to a boundary, and that panel becomes finite. The panel count increases
  // by one at each bisection, so a loop that starts with fewer than
  // `ALL_BAD_STOP_PANELS` panels bisects up to this count before it stops.
  const mustStopAllBad = () =>
    refinementFailed && panels.length >= ALL_BAD_STOP_PANELS && allPanelsBad();

  while (panels.length < maxIntervals) {
    if (badPanels === 0 && metTolerance()) break;
    if (mustStopAllBad()) break;
    // Deadline check per bisection, as in the initial-panel loop above. Each
    // iteration costs two GK15 evaluations (30 integrand calls), so the
    // overshoot past the deadline is bounded by a single bisection.
    checkDeadline(deadline);

    // Pick the panel with the largest (or non-finite) error. When all panels
    // are bad, all errors are infinite: pick the first panel with the
    // smallest depth. Otherwise the loop bisects the same starting panel
    // again and again (after a bisection, the left child takes the index of
    // its parent), and never bisects the other starting panels.
    let worst = 0;
    if (allPanelsBad()) {
      for (let i = 1; i < panels.length; i++)
        if ((panels[i].depth ?? 0) < (panels[worst].depth ?? 0)) worst = i;
    } else {
      // The part of the error that a bisection can make smaller: without the
      // rounding of the nodes (`positionError`).
      for (let i = 1; i < panels.length; i++)
        if (errorKey(reducible(panels[i])) > errorKey(reducible(panels[worst])))
          worst = i;
    }

    const iv = panels[worst];
    // The errors that a bisection can make smaller meet the tolerance, and
    // the rounding of the nodes does not: more panels cannot help. Without
    // this stop, `sin(10³·(x − a))` over `[10⁶, 10⁶ + 0.01]` used the whole
    // panel budget (44,775 evaluations). The result is not converged. A
    // stop on the rounding alone, while other errors were still larger than
    // the tolerance, ended `1/((x − 10⁶ − 10⁻⁵)² + 10⁻¹²)` on
    // `[10⁶, 10⁶ + 1]` after 1,696 evaluations with a true error of `7.2`.
    // A bad panel (a non-finite value, which `totalError` leaves out) is not
    // a rounding: the loop goes on to bisect it away.
    if (
      badPanels === 0 &&
      totalError - totalRounding <= tolerance() &&
      !roundingMet()
    )
      break;
    const mid = 0.5 * (iv.a + iv.b);
    // Panel too small to subdivide further (float roundoff): no more progress
    // possible on the worst offender.
    if (mid <= iv.a || mid >= iv.b) {
      roundoffStop = true;
      break;
    }

    const left = gk15(f, iv.a, mid);
    const right = gk15(f, mid, iv.b);
    left.depth = right.depth = (iv.depth ?? 0) + 1;
    // The center of the parent is the common endpoint of the children.
    left.edgeA = iv.edgeA;
    left.edgeB = right.edgeA = iv.centerSample;
    right.edgeB = iv.edgeB;
    addHiddenEdgeError(left);
    addHiddenEdgeError(right);
    if (
      panelIsBad(left) &&
      panelIsBad(right) &&
      (left.nonFiniteSamples ?? 0) >= NAN_MAJORITY &&
      (right.nonFiniteSamples ?? 0) >= NAN_MAJORITY
    )
      refinementFailed = true;

    // Stop with a `NaN` result (`nanRegion`) when the integrand is `NaN` on
    // a part of the interval and has no value there. For example, the real
    // function `Math.sqrt(y)` is `NaN` for every `y < 0`, and its integral on
    // an interval that includes negative values has no real value. Without
    // this stop, each bisection of a panel inside the `NaN` set gives two
    // bad children, the loop bisects them until the panel budget is used
    // (more than 30,000 evaluations), and the caller then samples the
    // integrand for the Monte-Carlo fallback (`1e7` evaluations). Three
    // conditions must be true:
    //
    // 1. The parent and its two children each have at least `NAN_MAJORITY`
    //    `NaN` samples of 15. A `NaN` at isolated points (removable
    //    singularities: `(x² − 1)/(x² − 1)` at `x = ±1`, `u/u` with
    //    `u = x − ⌊x⌋` at each integer) does not stop the loop. Each point is
    //    at most one node of a panel. The center of a panel can be such a
    //    point, but the other nodes are at irrational fractions of the panel
    //    from its center, so a few isolated points give a few `NaN` samples.
    //    An infinite sample (an integrable singularity) is not a `NaN`
    //    sample.
    //
    // 2. The parent is not inside the `2⁻³⁰·(b − a)` next to an endpoint.
    //    There, the narrowest shells can sample the integrand where its
    //    value rounds below a bound of its domain (`√(1 − x² − y²)` just
    //    inside the bound `x = √(1 − y²)`), and the endpoint tests and the
    //    extrapolation of the shells examine that tail. A parent that
    //    touches an endpoint but is wider than that is tested: the `NaN` set
    //    of `∫_{−0.2}^∞ y^(−1/2)·e^(−y/2) dy` starts at the endpoint.
    //
    // 3. The values of the integrand next to the boundary of the `NaN` set,
    //    at a small fixed fraction of the interval from it, are not of
    //    rounding size: larger than `NAN_BORDER_RATIO` times the largest
    //    finite sample on the interval (`nanSetBorderIsLarge`). An integrand
    //    that decreases to 0 can be `NaN` in its tail because its terms
    //    overflow (`sinh x/cosh² x` is `∞/∞`, and `eˣ/(1 + eˣ)²` is `∞/∞`,
    //    for `x > 710`), and the integral has a value. The values next to
    //    such a tail are of rounding size. They are also of rounding size
    //    next to a `NaN` set at a zero of high order (the real code of
    //    `y^20.5·e^(−y/2)` is `NaN` for `y < 0`), and the two cases are not
    //    different from the values alone. Then, and when no boundary is
    //    found, the loop continues as if this test did not exist: the bad
    //    panels are bisected, and the caller decides what to do with the
    //    result, which does not converge. The children of the panel are
    //    marked (`nanUndecided`), and the panels that come from them are not
    //    examined again, but another `NaN` set in another part of the
    //    interval is examined. At most `NAN_BORDER_TESTS` boundaries are
    //    examined.
    if (iv.nanUndecided === true) left.nanUndecided = right.nanUndecided = true;
    else if (
      nanBorderTests < NAN_BORDER_TESTS &&
      (iv.nanSamples ?? 0) >= NAN_MAJORITY &&
      (left.nanSamples ?? 0) >= NAN_MAJORITY &&
      (right.nanSamples ?? 0) >= NAN_MAJORITY &&
      iv.b - a > (b - a) * 2 ** -30 &&
      b - iv.a > (b - a) * 2 ** -30
    ) {
      nanBorderTests += 1;
      let largest = Math.max(
        left.largestFinite ?? Number.NEGATIVE_INFINITY,
        right.largestFinite ?? Number.NEGATIVE_INFINITY
      );
      for (const p of panels)
        largest = Math.max(
          largest,
          p.largestFinite ?? Number.NEGATIVE_INFINITY
        );
      if (nanSetBorderIsLarge(f, a, b, iv, largest)) {
        nanRegion = true;
        break;
      }
      left.nanUndecided = right.nanUndecided = true;
    }

    removePanel(iv);
    addPanel(left);
    addPanel(right);

    panels[worst] = left;
    panels.push(right);

    if (iv === cornerLo && iv === cornerHi) {
      // A single starting panel is the corner of both endpoints. Its
      // children are the two corners: each is not a shell of the other
      // corner. The corners then start from the two halves, so that the
      // extrapolation of one corner does not replace the panels of the
      // other (with one starting panel, the integral of `(1 − x)^(−1/2)` on
      // `[0, 1]` was `4`, twice its value `2`).
      cornerLo = left;
      cornerHi = right;
      depthLo = depthOf(left);
      depthHi = depthOf(right);
      widthLo = mid - iv.a;
      widthHi = iv.b - mid;
      regionLo = mid;
      regionHi = mid;
    } else {
      // A corner whose nodes do not see the area next to the bound that the
      // probes see (`boundGapUnseen`) is bisected toward a peak, not toward
      // a singularity, and the shells it sheds are not a series of the
      // integrand next to the bound. The series then starts again from the
      // child, as from a starting corner, and the shed shell is an ordinary
      // panel. Otherwise the shells of `e^(−10⁸·x)/x^0.99` on `[0, 1]` were
      // 18 shells of about 0 and then the peak, the block of the peak was
      // `10¹¹` times the block before it, and the divergence test
      // (`shellsDiverge`) reported the integral as divergent.
      if (iv === cornerLo && iv.boundGapUnseen === true) {
        cornerLo = left;
        shellsLo.length = 0;
        shellErrorsLo.length = 0;
        shellQuadpackErrorsLo.length = 0;
        slowLo = false;
        noisyLo = false;
        depthLo = depthOf(left);
        widthLo = mid - iv.a;
        regionLo = mid;
      } else if (iv === cornerLo) {
        cornerLo = left;
        shellsLo.push(right.value);
        // An error of `+∞` (a node position that is not finite, `gk15`)
        // stays `+∞`: `+∞ − positionError` is `NaN` when `positionError` is
        // also `+∞`.
        shellErrorsLo.push(
          Number.isFinite(right.error)
            ? right.error - (right.positionError ?? 0)
            : right.error
        );
        shellQuadpackErrorsLo.push(right.quadpackError ?? right.error);
      }
      if (iv === cornerHi && iv.boundGapUnseen === true) {
        cornerHi = right;
        shellsHi.length = 0;
        shellErrorsHi.length = 0;
        shellQuadpackErrorsHi.length = 0;
        slowHi = false;
        noisyHi = false;
        depthHi = depthOf(right);
        widthHi = iv.b - mid;
        regionHi = mid;
      } else if (iv === cornerHi) {
        cornerHi = right;
        shellsHi.push(left.value);
        shellErrorsHi.push(
          Number.isFinite(left.error)
            ? left.error - (left.positionError ?? 0)
            : left.error
        );
        shellQuadpackErrorsHi.push(left.quadpackError ?? left.error);
      }
    }
    // Stop as soon as the corner series is diagnosed: continuing only spends
    // the rest of the panel budget bisecting toward a singularity, which is
    // both the whole cost of a divergent integral and — once the shells reach
    // denormal arguments — the point where the shed values overflow and the
    // diagnosis is no longer available. Shells that decrease as a power of
    // the depth with an exponent near 1 (`'slow'`) do not stop the loop: the
    // deeper shells give the extrapolation of the shells
    // (`resolveSingularEndpoints`) the value of a convergent integral, such
    // as `∫₀^½ dt/(t·(−ln t)^1.005) = 200.37` with 1500 panels. Nor do
    // `'noisy'` shells, which are not compared again (see `noisyLo`).
    const tol = tolerance();
    const verdictLo = noisyLo
      ? undefined
      : shellsDiverge(
          shellsLo,
          tol,
          depthLo,
          Math.log2(widthLo) - Math.log2(spacingLo) - shellsLo.length
        );
    if (verdictLo === 'divergent') {
      divergent = true;
      break;
    }
    const verdictHi = noisyHi
      ? undefined
      : shellsDiverge(
          shellsHi,
          tol,
          depthHi,
          Math.log2(widthHi) - Math.log2(spacingHi) - shellsHi.length
        );
    if (verdictHi === 'divergent') {
      divergent = true;
      break;
    }
    if (verdictLo === 'noisy') noisyLo = true;
    if (verdictHi === 'noisy') noisyHi = true;
    if (verdictLo !== undefined) slowLo = verdictLo === 'slow';
    if (verdictHi !== undefined) slowHi = verdictHi === 'slow';
  }

  // The refinement stopped on the floating-point spacing while the tail at an
  // endpoint was not shown to shrink (see `tailUnresolved`). The estimate is
  // then the sum of a truncated tail that may be far from the value, or the
  // integral may diverge. `adaptiveQuadrature` reports it as divergent, so
  // that no finite value is given for it, unless the extrapolation of the
  // shells finds the value of the tail (`resolveSingularEndpoints`). A corner
  // whose shells were `'noisy'` is unresolved too, also when the loop stopped
  // on the panel budget.
  const unresolved =
    !divergent &&
    (noisyLo ||
      noisyHi ||
      (roundoffStop &&
        (tailUnresolved(shellsLo, tolerance(), widthLo, a) ||
          tailUnresolved(shellsHi, tolerance(), widthHi, b))));
  // The shells at an endpoint decrease as a power of the depth with an
  // exponent near 1 (see `SHELL_POWER_DIVERGENT`): the estimate is the sum
  // of a truncated tail, and the integral diverges or has a value that is
  // mostly past the deepest shell. Only the extrapolation of the shells
  // (`resolveSingularEndpoints`) can give a value.
  const slowTail = !divergent && (slowLo || slowHi);
  // The value and the error of the panels inside each starting corner
  // panel, which the extrapolation of its shells replaces. A non-finite
  // value or error is left out, as in the totals (`addPanel`): a panel with a
  // finite value and a non-finite error is bad, but its value is in
  // `totalValue`, and it must be replaced with the other panels of the
  // corner. When it was left out here, its value stayed in the corrected
  // result: with 1500 panels, `∫₀¹ cos(ln t)/t^0.99 dt` was
  // `0.010051002 ± 1.8e-10`, and the integral is `0.0099990001`.
  let insideValueLo = 0;
  let insideErrorLo = 0;
  let insideValueHi = 0;
  let insideErrorHi = 0;
  for (const p of panels) {
    const value = Number.isFinite(p.value) ? p.value : 0;
    const error = Number.isFinite(p.error) ? p.error : 0;
    if (p.b <= regionLo) {
      insideValueLo += value;
      insideErrorLo += error;
    } else if (p.a >= regionHi) {
      insideValueHi += value;
      insideErrorHi += error;
    }
  }
  const corners = {
    lo: {
      shells: shellsLo,
      shellErrors: shellErrorsLo,
      shellQuadpackErrors: shellQuadpackErrorsLo,
      value: insideValueLo,
      error: insideErrorLo,
      width: widthLo,
      endpoint: a,
      last: {
        width: cornerLo.b - cornerLo.a,
        value: cornerLo.value,
        error: cornerLo.error,
      },
    },
    hi: {
      shells: shellsHi,
      shellErrors: shellErrorsHi,
      shellQuadpackErrors: shellQuadpackErrorsHi,
      value: insideValueHi,
      error: insideErrorHi,
      width: widthHi,
      endpoint: b,
      last: {
        width: cornerHi.b - cornerHi.a,
        value: cornerHi.value,
        error: cornerHi.error,
      },
    },
  };

  // No panel has a finite value, so the totals (which skip bad panels) hold
  // 0, and 0 is not the value of the integral. Report NaN, the same result
  // as a NaN bound. This is also true when the loop stopped for another
  // reason before a bisection failed: the panel budget (for example
  // `maxIntervals` not larger than the number of starting panels, so the
  // loop does not bisect). Then an integrand with removable
  // singularities at the node of each starting panel also gives NaN,
  // because no finite value is known.
  // The same `NaN` result is given when the integrand is `NaN` on a set that
  // is not some isolated points (`nanRegion`), with the flag that tells a
  // caller not to sample the integrand.
  if (nanRegion || allPanelsBad())
    return {
      estimate: NaN,
      error: NaN,
      converged: false,
      divergent: false,
      unresolved: false,
      magnitude: 0,
      ...(nanRegion ? { nanRegion: true as const } : {}),
      ...corners,
    };

  const converged =
    !divergent &&
    !unresolved &&
    !slowTail &&
    !roundoffStop &&
    badPanels === 0 &&
    Number.isFinite(totalValue) &&
    Number.isFinite(totalError) &&
    metTolerance();

  // A bad panel has a non-finite value, which the totals skip. When a bad
  // panel that does not touch an endpoint is left, `totalError` is not a
  // bound of the error, and the error is `+∞`: a caller must not keep the
  // estimate as accurate (`quadratureBeatsMonteCarlo`). The outer integral
  // of `∫₀^10 ∫₃^4 (y − x)⁻² dx dy`, whose inner integral has no value for
  // `y` in `[3, 4]`, gave `2.703 ± 2.2e-9` from the panels outside
  // `[3, 4]`. A bad panel next to an endpoint (at a distance of at most
  // `2⁻³⁰·(b − a)`) is not counted: there, an integrable singularity can
  // overflow at the nodes of the narrowest shells (`1/(x·ln x·ln²(−ln x))`
  // is `±∞` at a denormal `x`), and the tail is examined by the endpoint
  // tests (`shellsDiverge`, `tailUnresolved`) and by the extrapolation of
  // the shells (`resolveSingularEndpoints`).
  const corner = (b - a) * 2 ** -30;
  const valueMissing =
    badPanels > 0 &&
    panels.some((p) => panelIsBad(p) && p.a - a > corner && b - p.b > corner);
  // The deepest panel inside the interval (see `interiorSite` in
  // `GaussKronrodOutcome`). The bisection toward a singular endpoint leaves
  // shells that touch neither endpoint, `[a + w, a + 2w]`, whose distance to
  // the endpoint is their width: they belong to the endpoint analysis. A
  // panel next to a singularity inside the interval is narrower than half
  // its distance to each endpoint.
  let site: Panel | undefined;
  for (const p of panels) {
    const w = p.b - p.a;
    if (
      p.a - a > 2 * w &&
      b - p.b > 2 * w &&
      ((p.depth ?? 0) >= INTERIOR_SITE_DEPTH ||
        w <= INTERIOR_SITE_ULPS * Number.EPSILON * Math.abs(p.a + p.b) * 0.5) &&
      (site === undefined || (p.depth ?? 0) > (site.depth ?? 0))
    )
      site = p;
  }
  // The error that the rounding of the positions to the doubles makes: the
  // whole error of a panel at most `ROUNDED_PANEL_ULPS` doubles wide, and
  // the rounding of the nodes (`positionShift`) of the other panels. When it
  // is larger than its tolerance and than the other errors, the result is
  // kept against Monte Carlo (`roundedPositions`), whose random samples are
  // doubles too and whose standard error does not show this error. For
  // `e^(−(x − 10²⁰)²)` on `[10²⁰, 10²⁰ + 10⁶]`, where the doubles are 16,384
  // apart, the result is `16384 ± 16384`, from a panel one double wide, and
  // Monte Carlo gave `8143 ± 28` (exact `√π/2`).
  // The loop also bisects panels to a few doubles next to a tail that it
  // could not resolve (`unresolved`, `slowTail`): their error is that of
  // the tail, not a rounding, and the result is not marked. Next to a
  // singular point inside the interval, `quadrature` reads the flag only
  // with the singular-endpoint analysis, which splits the interval there.
  // The tolerance is relative only: with the absolute tolerance `atol`, the
  // witness above times 10⁻²⁰ (a rounding of about `1.6e-16`) was not marked.
  let rounding = 0;
  for (const p of panels) {
    const narrow =
      p.b - p.a <=
      ROUNDED_PANEL_ULPS * ulpOf(Math.max(Math.abs(p.a), Math.abs(p.b)));
    rounding += narrow ? p.error : (p.positionError ?? 0);
  }
  const roundedPositions =
    badPanels === 0 &&
    !divergent &&
    !unresolved &&
    !slowTail &&
    Number.isFinite(totalValue) &&
    Number.isFinite(totalError) &&
    rounding > rtol * Math.max(Math.abs(totalValue), totalMagnitude) &&
    rounding >= totalError - rounding;
  return {
    estimate: totalValue,
    error: valueMissing ? Number.POSITIVE_INFINITY : totalError,
    converged,
    divergent,
    unresolved,
    ...(slowTail ? { slowTail: true as const } : {}),
    ...(roundedPositions ? { roundedPositions: true as const } : {}),
    magnitude: Math.max(totalMagnitude, 0),
    ...(site === undefined ? {} : { interiorSite: { a: site.a, b: site.b } }),
    ...corners,
  };
}

/**
 * The number of `adaptiveQuadrature` calls on the call stack. The quadrature
 * is synchronous, so module state is safe here, as for `activeIntegrals` in
 * `interval/integrate.ts`.
 */
let activeQuadratures = 0;

/**
 * Whether an `adaptiveQuadrature` call is running: an integral computed now
 * is the integrand of an enclosing integral, and is computed once at each
 * node of the enclosing quadrature. The compiled `_SYS.integrate` uses it to
 * skip its Monte-Carlo fallback (1e7 samples at each node) when the
 * enclosing integral is computed by the interpreter, which its own count of
 * activations does not see.
 */
export function insideQuadrature(): boolean {
  return activeQuadratures > 0;
}

/**
 * One call of a routine that computes an inner integral, made during an
 * evaluation of the integrand of a quadrature that collects the errors of
 * its inner integrals (`withNestedErrors`). The routine is
 * `adaptiveQuadrature`, or a routine that runs under
 * `replayableQuadratures`.
 */
type InnerCall = {
  /** True for a routine that runs under `replayableQuadratures`. */
  routine: boolean;
  /** The bounds of the integral. */
  a: number;
  b: number;
  /** What the call returned. */
  result: { estimate: number; error: number } | null;
  /** The error of `result`, and the part of it that is larger than the
   * tolerance that the call was asked to meet (0 when the error meets it).
   * For a routine under `replayableQuadratures`, they are the sums of the
   * errors and of the excesses of the quadratures that it ran. A quadrature
   * with a result that is not finite adds 0. */
  error: number;
  excess: number;
};

/**
 * A second evaluation of the integrand at the same point, where one inner
 * call returns an estimate with a change (see `measuredValueError`). The
 * calls before it are not computed again: each returns what it returned in
 * the first evaluation. The calls after it run, because the integrand or a
 * bound of a later inner integral can use the changed result
 * (`j = ∫…; ∫ j·g(x) dx`), and the integrand of a call cannot be compared
 * with the one of the first evaluation: it is a new function at each
 * evaluation.
 */
type Replay = {
  /** The value of `activeQuadratures` during the first evaluation. A call
   * made at another count is not a call of the integrand: it runs. */
  depth: number;
  /** The calls of the first evaluation. */
  calls: InnerCall[];
  /** The index in `calls` of the next call that is expected. */
  next: number;
  /** The index in `calls` of the call that returns a changed estimate, and
   * the amount that is added to its estimate. */
  shifted: number;
  shift: number;
  /** Whether call `shifted` was made. */
  reached: boolean;
  /** Whether a call was made that is not the call of the first evaluation
   * at the same position. The positions of the calls after it are not
   * known. */
  diverged: boolean;
  /** True while a routine under `replayableQuadratures` runs during the
   * replay. The quadratures that it runs are not calls of the integrand, and
   * the first evaluation did not record them, so they have no position:
   * they run. */
  inRoutine: boolean;
};

/** The replay that is running now, or `undefined`. */
let replay: Replay | undefined;

/**
 * The result of a call during a replay, or `undefined` when the call must
 * run:
 * - no replay is running;
 * - the call comes after the changed one;
 * - the call is not the one that the first evaluation made at this position
 *   (the changed estimate changed a bound or a branch of the integrand), or
 *   it comes after such a call.
 *
 * A call is recognized by its position, its kind and its bounds, not by its
 * integrand: the integrand of an inner integral is a new function at each
 * evaluation. The position of a call that runs is still counted, so that
 * `measuredValueError` can tell whether the replay made the calls of the
 * first evaluation.
 */
function replayedCall(
  routine: boolean,
  a: number,
  b: number
): { result: InnerCall['result'] } | undefined {
  const r = replay;
  if (
    r === undefined ||
    activeQuadratures !== r.depth ||
    r.diverged ||
    r.inRoutine
  )
    return undefined;
  const call = r.calls[r.next];
  if (
    call === undefined ||
    call.routine !== routine ||
    !Object.is(call.a, a) ||
    !Object.is(call.b, b)
  ) {
    r.diverged = true;
    return undefined;
  }
  const index = r.next++;
  if (r.reached) return undefined;
  if (index !== r.shifted || call.result === null) return call;
  r.reached = true;
  return {
    result: { ...call.result, estimate: call.result.estimate + r.shift },
  };
}

/**
 * Whether the integrand of a quadrature is evaluated now only to measure how
 * its value changes with the result of an inner integral
 * (`measuredValueError`). The value is not a value of the integrand. A
 * routine that would replace the result of its quadrature by another
 * estimate that costs many evaluations (a Monte-Carlo estimate) must not do
 * it then: that estimate does not follow the changed result, so it cannot
 * give the change. It returns `NaN`, and the measure is then not used.
 */
export function insideReplay(): boolean {
  return replay !== undefined;
}

/**
 * Run `run`, a routine that computes the integral over `[a, b]` with other
 * work than a call of `adaptiveQuadrature` (a scan of the integrand, panels
 * that it integrates itself), and that can call `adaptiveQuadrature`.
 *
 * Inside the integrand of a quadrature that collects the errors of its inner
 * integrals, the result of the routine is recorded, with the sums of the
 * errors and of the tolerances of the quadratures that it ran. During a
 * replay of that evaluation of the integrand (`measuredValueError`), a
 * routine that was called before the changed call does not run again: the
 * recorded result is returned. Without this, each replay would repeat the
 * work of the routine: the scan of `integrateSemiInfiniteOscillatory` for
 * the changes of sign of an integrand that has none takes about 200 000
 * evaluations.
 *
 * In any other place, the function only calls `run`.
 */
export function replayableQuadratures<
  T extends { estimate: number; error: number } | null,
>(a: number, b: number, run: () => T): T {
  const replayed = replayedCall(true, a, b);
  if (replayed !== undefined) return replayed.result as T;
  const running = replay;
  if (
    running !== undefined &&
    activeQuadratures === running.depth &&
    !running.inRoutine
  ) {
    running.inRoutine = true;
    try {
      return run();
    } finally {
      running.inRoutine = false;
    }
  }
  const sink = nestedErrorSink;
  if (
    sink === undefined ||
    activeQuadratures !== nestedErrorDepth ||
    sink.routine !== undefined
  )
    return run();
  const call: InnerCall = {
    routine: true,
    a,
    b,
    result: null,
    error: 0,
    excess: 0,
  };
  sink.routine = call;
  try {
    call.result = run();
  } finally {
    sink.routine = undefined;
  }
  sink.calls.push(call);
  return call.result as T;
}

/**
 * The errors of the integrals computed inside the integrand of a quadrature
 * called with `nestedErrors` (see `adaptiveQuadrature`).
 */
type NestedErrors = {
  /** The calls of the routines that computed an inner integral during the
   * current evaluation of the integrand, in their order (see `InnerCall`). */
  calls: InnerCall[];
  /** The call of the routine that runs now under `replayableQuadratures`.
   * A quadrature that this routine runs is counted in this call, and is not
   * in `calls`. */
  routine: InnerCall | undefined;
  /** The sums of the errors, and of the excesses of the errors over their
   * tolerances (see `InnerCall`), of the inner results reported during the
   * current evaluation of the integrand. */
  errors: number;
  excesses: number;
  /** The same sums, each term divided by the magnitude of the estimate,
   * for the inner results with an estimate that is not 0. */
  relativeErrors: number;
  relativeExcesses: number;
  /** Whether an inner result was reported during the current evaluation. */
  reported: boolean;
  /** Whether an inner quadrature ended during any evaluation, also with a
   * result that is not finite, which is not counted in the sums. */
  ran: boolean;
  /** The number of evaluations of the integrand with a finite value and an
   * inner result. */
  count: number;
  /** The sums of the errors, and of the excesses, of these values (see
   * `withNestedErrors`). */
  errorSum: number;
  excessSum: number;
  /** The sum of the magnitudes of these values. */
  magnitudeSum: number;
  positive: boolean;
  negative: boolean;
};

/** The collector of the quadrature whose integrand is being evaluated now,
 * or `undefined` when no such quadrature asked for one (`nestedErrors`). */
let nestedErrorSink: NestedErrors | undefined;
/** The value of `activeQuadratures` while that integrand is evaluated. An
 * inner quadrature that starts at this count is an integral of the
 * integrand, and reports its result to the sink. A quadrature that starts
 * deeper is computed inside the integrand of an inner one, and is counted in
 * the result of that inner one. */
let nestedErrorDepth = -1;
/** The value of `activeQuadratures` while the quadrature at that depth
 * computes a probe of `boundGapError`, or `-1`. A probe is not a node of the
 * quadrature, and the collector of that quadrature (`withNestedErrors`) does
 * not count it: the probes are next to the bounds, and the errors of the
 * inner integrals there are not a sample of the errors over the interval.
 * For example, when the inner integral is over `[0, y]`, its value at a
 * probe next to `y = 0` is very small, and so is its error. */
let boundProbeDepth = -1;

/** Report the result of an inner quadrature over `[a, b]` that started
 * when `activeQuadratures` was `depth` (see `nestedErrorDepth`), with the
 * tolerance that it was asked to meet. `ownExcess` is the excess of a result
 * that holds the errors of its own inner integrals (see `withNestedErrors`);
 * without it, the excess is the part of the error that is larger than
 * `tolerance`. */
function reportNestedResult(
  depth: number,
  a: number,
  b: number,
  r: { estimate: number; error: number },
  tolerance: number,
  ownExcess: number | undefined
): void {
  const sink = nestedErrorSink;
  if (sink === undefined || depth !== nestedErrorDepth) return;
  sink.ran = true;
  const finite = Number.isFinite(r.estimate) && Number.isFinite(r.error);
  const excess = !finite
    ? 0
    : ownExcess !== undefined && Number.isFinite(ownExcess)
      ? Math.min(ownExcess, r.error)
      : Math.max(0, r.error - tolerance);
  if (sink.routine === undefined)
    sink.calls.push({
      routine: false,
      a,
      b,
      result: r,
      error: finite ? r.error : 0,
      excess,
    });
  else if (finite) {
    sink.routine.error += r.error;
    sink.routine.excess += excess;
  }
  if (!finite) return;
  sink.reported = true;
  sink.errors += r.error;
  sink.excesses += excess;
  if (r.estimate !== 0) {
    sink.relativeErrors += r.error / Math.abs(r.estimate);
    sink.relativeExcesses += excess / Math.abs(r.estimate);
  }
}

/** The largest number of inner calls at one point of the integrand for which
 * `measuredValueError` measures the error of the value. The measure of call
 * `k` runs again the calls after it, so `n` calls cost `n·(n − 1)/2` more
 * inner integrals: 6 for 4 calls, where the first evaluation ran 4. An
 * integrand with more calls at a point (a sum of many inner integrals, or an
 * inner integral that samples its integrand, where each sample is a call)
 * gets the assumed error of `withNestedErrors`. */
const MAX_MEASURED_INNER_CALLS = 4;

/**
 * The error that the errors of the inner integrals give to the value `v` of
 * the integrand at `x`, and the part of it that the excesses of the inner
 * errors over their tolerances give (see `InnerCall`).
 *
 * `calls` holds the calls that computed the inner integrals of `v`, made
 * when `activeQuadratures` was `depth`. For each call with a finite estimate
 * and an error `e > 0`, `again(x)` computes the value once more in a replay
 * (`Replay`): the calls before this one return their results of the first
 * evaluation, this call returns its estimate plus `e`, and the calls after
 * it run. The change of the value is the error that this inner integral
 * gives to `v`, also through a later inner integral that uses it. The
 * result is the sum of these changes: the errors of two inner integrals can
 * have opposite signs, so the changes do not cancel. The change for the
 * excess is the change for `e` times `excess/e`.
 *
 * With one inner integral, the usual case, no quadrature runs again. With
 * `n` inner integrals at one point, `n·(n − 1)/2` of them run again, where
 * the first evaluation ran `n`. A point with more than
 * `MAX_MEASURED_INNER_CALLS` calls is not measured, so the measure costs at
 * most 1.5 times the inner integrals of the first evaluation.
 *
 * When the value with `+e` is not finite (`√(1 − I)` with `I` next to 1),
 * the value with `−e` is used.
 *
 * The result is `undefined` when a change cannot be measured:
 * - the point has more than `MAX_MEASURED_INNER_CALLS` calls;
 * - the replay did not make the call (`again` read its value from a cache);
 * - the replay made other calls before the changed one, or it made fewer
 *   calls than the first evaluation and all were the same (the first
 *   evaluation computed a value that is kept, and the replay did not call
 *   for it): the calls of the replay are then not known to be those of the
 *   first evaluation. Other calls after the changed one are a result of the
 *   change (a bound or a branch that depends on the inner integral);
 * - neither changed value is finite.
 */
function measuredValueError(
  again: (x: number) => number,
  x: number,
  v: number,
  depth: number,
  calls: InnerCall[]
): { error: number; excess: number } | undefined {
  if (calls.length > MAX_MEASURED_INNER_CALLS) return undefined;
  let error = 0;
  let excess = 0;
  for (let k = 0; k < calls.length; k++) {
    const call = calls[k];
    if (
      call.result === null ||
      !Number.isFinite(call.result.estimate) ||
      !(call.error > 0 && Number.isFinite(call.error))
    )
      continue;
    let change: number | undefined;
    for (const shift of [call.error, -call.error]) {
      const state: Replay = {
        depth,
        calls,
        next: 0,
        shifted: k,
        shift,
        reached: false,
        diverged: false,
        inRoutine: false,
      };
      // A call that runs during the replay (see `replayedCall`) is not a
      // call of the first evaluation: no collector must count it.
      const previousSink = nestedErrorSink;
      const previousDepth = nestedErrorDepth;
      const previousReplay = replay;
      nestedErrorSink = undefined;
      nestedErrorDepth = -1;
      replay = state;
      let w: number;
      try {
        w = again(x);
      } finally {
        nestedErrorSink = previousSink;
        nestedErrorDepth = previousDepth;
        replay = previousReplay;
      }
      if (!state.reached || !(state.diverged || state.next === calls.length))
        return undefined;
      if (Number.isFinite(w)) {
        change = Math.abs(w - v);
        break;
      }
    }
    if (change === undefined) return undefined;
    error += change;
    // `excess ≤ e`, so `excess/e` is at most 1.
    excess += change * (call.excess / call.error);
  }
  return { error, excess };
}

/**
 * Run the quadrature `run` of `f` over `[a, b]`, and add to its error the
 * errors of the integrals computed inside `f` (see `nestedErrors` in
 * `adaptiveQuadrature`).
 *
 * The quadrature sees the error of an inner integral only as noise of its
 * integrand. An inner error that changes little from one node to the next
 * (the inner tolerance is relative, and its error has the same sign at
 * neighboring nodes) looks smooth, and the error of the outer quadrature
 * does not contain it. The added term estimates the integral of the error of
 * the integrand, as `nIntegrateMultiple` (`library/integrate.ts`) does for
 * each level of an iterated integral.
 *
 * The error of a value `v` of the integrand is not known from the errors
 * `e` of its inner integrals `I`: it depends on how `v` changes with `I`
 * (`e` for `c ± I`, `|w|·e` for `w·I`, `2·|I|·e` for `I²`). With `again`
 * (`replayIntegrand` in `adaptiveQuadrature`), it is measured
 * (`measuredValueError`): `again` computes the value at the same point with
 * one inner result changed by its error, and the change of the value is the
 * error that this inner integral gives to `v`.
 *
 * Without `again`, or when the error cannot be measured (`again` reads the
 * value from a cache and calls no inner integral, or the changed value is
 * not finite), it is
 * taken as the larger of `Σ e` (`v = c ± I`) and `|v|·Σ e/|I|` (`v = c·I`).
 * This is too large for `w·I` with `|w| < 1`, where `Σ e` applies with no
 * factor, and too small for an integrand that changes faster with its inner
 * integrals (`(∫…)²` with `|∫…| > 1/2`).
 *
 * The added term estimates the integral of this error. When the values keep
 * one sign, it is the ratio of the summed errors to the summed magnitudes of
 * the values, times the magnitude of the outer estimate: this ratio does not
 * depend on where the nodes are when the relative error of the values is the
 * same everywhere. The ratio is of the VALUES, not of the inner integrals:
 * for `c − ∫…` with values near 0, the outer estimate is near 0 but the
 * ratio is large. Otherwise it is the mean error of the values times the
 * length of the interval, or nothing when the interval is infinite.
 *
 * The result is `converged` only when it converged, and the same term
 * computed from the excesses of the inner errors over the tolerances that
 * the inner integrals were asked to meet (see `InnerCall`) is not larger
 * than the part of `max(atol, rtol·|estimate|)` that the outer error leaves.
 * So an inner result with an error larger than its tolerance (one that did
 * not converge) makes the outer result not converged, unless its excess is
 * small at the scale of the outer tolerance. An inner error within its
 * tolerance does not, also when it is at the scale of the outer tolerance:
 * the outer result cannot be more accurate than its integrand, and requiring
 * this would make every integral of an integral not converged.
 *
 * Each inner result is compared with its own tolerance. A sum of the
 * tolerances, compared with the sum of the errors, would let the unused
 * tolerance of some inner integrals cover the errors of others: when the
 * inner integral is over `[0, y]` and its tolerance is the absolute `atol`,
 * `atol/|I|` is very large next to `y = 0`, and the integral of
 * `I(y)/y²` over `[0, 1]`, with `I` computed on two panels, was converged
 * with an error of `0.016`.
 *
 * `excess`, when it is set, is the part of the error of the result that is
 * larger than its tolerance: the part of the sum of the error of the
 * quadrature and of the same term computed from the excesses of the inner
 * errors that is larger than `max(atol, rtol·|estimate|)`. When the error
 * of the quadrature meets this tolerance, the excess is 0 exactly when the
 * condition of `converged` above holds: the excesses of the inner errors
 * can use the tolerance that the quadrature leaves. When this result is an
 * inner integral of an enclosing quadrature, it is reported with this
 * excess (`reportNestedResult`). The added error of the inner integrals is
 * not an excess when each inner integral met its own tolerance: the plain
 * excess, `max(0, error − max(atol, rtol·|estimate|))`, would count it, and
 * an integral of such results, each converged, would not be converged.
 */
function withNestedErrors(
  f: (x: number) => number,
  again: ((x: number) => number) | undefined,
  a: number,
  b: number,
  rtol: number,
  atol: number,
  run: (g: (x: number) => number) => AdaptiveQuadratureResult
): { result: AdaptiveQuadratureResult; excess?: number } {
  const sink: NestedErrors = {
    calls: [],
    routine: undefined,
    errors: 0,
    excesses: 0,
    relativeErrors: 0,
    relativeExcesses: 0,
    reported: false,
    ran: false,
    count: 0,
    errorSum: 0,
    excessSum: 0,
    magnitudeSum: 0,
    positive: false,
    negative: false,
  };
  const g = (x: number): number => {
    const previousSink = nestedErrorSink;
    const previousDepth = nestedErrorDepth;
    const depth = activeQuadratures;
    // A probe of `boundGapError` is not counted (see `boundProbeDepth`).
    const counted = boundProbeDepth !== depth;
    nestedErrorSink = sink;
    nestedErrorDepth = depth;
    const calls: InnerCall[] = [];
    sink.calls = calls;
    sink.routine = undefined;
    sink.errors = sink.excesses = 0;
    sink.relativeErrors = sink.relativeExcesses = 0;
    sink.reported = false;
    let v: number;
    try {
      v = f(x);
    } finally {
      nestedErrorSink = previousSink;
      nestedErrorDepth = previousDepth;
    }
    if (counted && sink.reported && Number.isFinite(v)) {
      sink.count += 1;
      const measured =
        again === undefined
          ? undefined
          : measuredValueError(again, x, v, depth, calls);
      if (measured !== undefined) {
        sink.errorSum += measured.error;
        sink.excessSum += measured.excess;
      } else {
        sink.errorSum += Math.max(
          sink.errors,
          Math.abs(v) * sink.relativeErrors
        );
        sink.excessSum += Math.max(
          sink.excesses,
          Math.abs(v) * sink.relativeExcesses
        );
      }
      sink.magnitudeSum += Math.abs(v);
      if (v > 0) sink.positive = true;
      if (v < 0) sink.negative = true;
    }
    return v;
  };
  const quadratureResult = run(g);
  if (!sink.ran) return { result: quadratureResult };
  const r = { ...quadratureResult, innerQuadrature: true as const };
  if (sink.count === 0 || !Number.isFinite(r.estimate)) return { result: r };
  // The integral of the error of the integrand, from the sum `sum` of the
  // errors of its values.
  const integral = (sum: number): number => {
    if (!(sink.positive && sink.negative) && sink.magnitudeSum > 0)
      return (sum / sink.magnitudeSum) * Math.abs(r.estimate);
    const span = Math.abs(b - a);
    return Number.isFinite(span) ? (sum / sink.count) * span : 0;
  };
  const extra = integral(sink.errorSum);
  if (!(extra > 0)) return { result: r };
  const tolerance = Math.max(atol, rtol * Math.abs(r.estimate));
  const innerExcess = integral(sink.excessSum);
  return {
    result: {
      ...r,
      error: r.error + extra,
      converged: r.converged && innerExcess <= Math.max(0, tolerance - r.error),
    },
    excess: Math.max(0, r.error + innerExcess - tolerance),
  };
}

/** The result of `adaptiveQuadrature`. */
type AdaptiveQuadratureResult = {
  estimate: number;
  error: number;
  converged: boolean;
  divergent: boolean;
  /** Set with `divergent` when the shells at an endpoint decrease as a power
   * of the depth with an exponent near 1, and no extrapolation of the
   * shells gave a value: the integral diverges or converges, and the result
   * has no sign. See `QuadratureResult` in `endpoint-quadrature.ts`. */
  undecided?: true;
  /** Set only with `singularEndpoints`: see `QuadratureResult` in
   * `endpoint-quadrature.ts`. */
  extrapolated?: boolean;
  /** Set only with `singularEndpoints`: see `QuadratureResult` in
   * `endpoint-quadrature.ts`. */
  oscillates?: true;
  /** Set only with `singularEndpoints`: see `QuadratureResult` in
   * `endpoint-quadrature.ts`. */
  singularCorner?: true;
  /** The integrand is `NaN` on a set that is not some isolated points, and
   * `estimate` and `error` are `NaN`: the integral has no value. A caller
   * must not sample the integrand (Monte Carlo), whose mean is then also
   * `NaN`. See `GaussKronrodOutcome` in `endpoint-quadrature.ts`. */
  nanRegion?: true;
  /** Set when the area that the rounding of the samples' positions to the
   * doubles can move, which is in `error`, is larger than the tolerance and
   * than the other errors of the result: on a semi-infinite interval, the
   * area of the staircase of the samples (`staircaseError`); on a finite
   * interval, the whole error of the panels at most `ROUNDED_PANEL_ULPS`
   * doubles wide and the rounding of the nodes of the other panels
   * (`positionShift`), also for the parts of a split interval whose errors
   * are most of the error (`combineHalves`). Not set with `singularCorner`,
   * nor on a finite interval with a singular point inside that no split
   * examined (`interiorSite`). A caller keeps this result
   * against Monte Carlo (`quadratureBeatsMonteCarlo`): the random samples
   * are doubles too, and their standard error does not show that area. */
  roundedPositions?: true;
  /** Set only with `nestedErrors`: the integrand computed an integral with
   * this function during at least one evaluation. A caller must not sample
   * such an integrand with Monte Carlo, because each sample would run a
   * quadrature. */
  innerQuadrature?: true;
};

/**
 * The integral over `[a, c]` from its integrals over the two halves `[a, b]`
 * and `[b, c]`. Neither half has `nanRegion`: the caller returns such a half
 * directly, since the integral then has no value.
 */
function combineHalves(
  left: AdaptiveQuadratureResult,
  right: AdaptiveQuadratureResult,
  rtol: number,
  atol: number
): AdaptiveQuadratureResult {
  const estimate = left.estimate + right.estimate;
  const error = left.error + right.error;
  // Each half converged against a tolerance scaled to its OWN magnitude, so
  // re-check the summed error on the combined result. The relative scale is
  // the halves' combined magnitude, not `|estimate|`: for a cancelling
  // integrand (halves ±M) the achievable absolute accuracy is `rtol·M` —
  // demanding `rtol·|estimate|` (→ `atol` at exact cancellation) would
  // reject correct results like ∫x·e^(−x²) = 0. The reported `error` is the
  // true bound either way. The finiteness test also forces
  // `converged: false` when the sum is NaN (e.g. ∞ + (−∞)); `estimate` is
  // only meaningful when `converged` is true.
  const scale = Math.abs(left.estimate) + Math.abs(right.estimate);
  const converged =
    left.converged &&
    right.converged &&
    Number.isFinite(estimate) &&
    error <= Math.max(atol, rtol * scale);
  // Either half diverging makes the whole integral divergent: a divergent
  // half has no finite value, and the other half cannot cancel it (∞ − ∞ is
  // not a value).
  const divergent = left.divergent || right.divergent;
  // A half that oscillates without a value makes the whole integral have no
  // value, with no sign.
  if (left.oscillates === true || right.oscillates === true)
    return { estimate, error, converged, divergent, oscillates: true };
  // The whole integral is `undecided` when every divergent half is: a half
  // that is found divergent decides that the whole integral has no value.
  if (
    divergent &&
    (!left.divergent || left.undecided === true) &&
    (!right.divergent || right.undecided === true)
  )
    return { estimate, error, converged, divergent, undecided: true };
  // The whole integral is extrapolated when each half converged or was
  // extrapolated, and it did not converge.
  const extrapolated =
    !converged &&
    (left.converged || left.extrapolated === true) &&
    (right.converged || right.extrapolated === true);
  // The halves whose error is mostly a rounding of the positions
  // (`roundedPositions`) make the whole result one when their errors are at
  // least the error of the other half, as in `adaptiveFinite`: otherwise
  // Monte Carlo can still improve the other half.
  const roundedError =
    (left.roundedPositions === true ? left.error : 0) +
    (right.roundedPositions === true ? right.error : 0);
  const rounded =
    !divergent && roundedError > 0 && roundedError >= error - roundedError
      ? { roundedPositions: true as const }
      : {};
  if (extrapolated)
    return { estimate, error, converged, divergent, extrapolated, ...rounded };
  // A half with a singular corner that was not resolved makes the whole
  // result one (see `QuadratureResult`, `endpoint-quadrature.ts`).
  if (
    !converged &&
    !divergent &&
    (left.singularCorner === true || right.singularCorner === true)
  )
    return { estimate, error, converged, divergent, singularCorner: true };
  return { estimate, error, converged, divergent, ...rounded };
}

/**
 * The point of `[lo, hi]` where the integrand `f` is singular, near the
 * panel `site` that the adaptive loop bisected `INTERIOR_SITE_DEPTH` times
 * or more, or `undefined` when that point is not strictly inside
 * `(lo, hi)`.
 *
 * The singular point is in the panel or next to it: in a neighboring panel
 * of the same width when it is a boundary of panels. A golden-section search
 * for the largest `|f|` on the panel and its two neighbors finds it to the
 * spacing of the doubles, since `|f|` grows without bound toward it. A
 * sample that is `NaN` or infinite counts as the largest.
 */
function interiorSingularPoint(
  f: (x: number) => number,
  lo: number,
  hi: number,
  site: { a: number; b: number }
): number | undefined {
  const w = site.b - site.a;
  let a = Math.max(lo, site.a - w);
  let b = Math.min(hi, site.b + w);
  const windowA = a;
  const windowB = b;
  const size = (x: number) => {
    const y = Math.abs(f(x));
    return Number.isNaN(y) ? Number.POSITIVE_INFINITY : y;
  };
  const ratio = (Math.sqrt(5) - 1) / 2;
  let x1 = b - ratio * (b - a);
  let x2 = a + ratio * (b - a);
  let f1 = size(x1);
  let f2 = size(x2);
  // Each step keeps 0.618 of the interval: 200 steps reduce any interval of
  // doubles to its spacing, where `x1` and `x2` stop moving.
  for (let i = 0; i < 200 && a < x1 && x1 < x2 && x2 < b; i++) {
    if (f1 >= f2) {
      b = x2;
      x2 = x1;
      f2 = f1;
      x1 = b - ratio * (b - a);
      f1 = size(x1);
    } else {
      a = x1;
      x1 = x2;
      f1 = f2;
      x2 = a + ratio * (b - a);
      f2 = size(x2);
    }
  }
  let s = f1 >= f2 ? x1 : x2;
  // The search stops when `x1` and `x2` stop moving, which can be some
  // doubles from the singular point: for `|x − 0.3|^(−1/2)`, it stopped at
  // `0.2999999999999999`, one double below the singular point `0.3`. The
  // half that then held the singular point inside it was 3 doubles wide, its
  // nodes rounded to these doubles, and it reported `2.2e-8 ± 2e-23` for an
  // integral of about `4.5e-8` (the result was `± 6e-13` for a true error of
  // `2.2e-8`). So the point moves to a neighboring double while `|f|` is
  // larger there, at most `SINGULAR_POINT_STEPS` doubles.
  // A neighbor outside `(lo, hi)` is not sampled: the integrand can be
  // singular or not defined at an endpoint and beyond it (`2 − x` on
  // `[1, 1 + 64·ε]` was sampled below 1).
  let fs = size(s);
  let localMaximum = false;
  for (let i = 0; i < SINGULAR_POINT_STEPS && fs < Infinity; i++) {
    const down = nextDouble(s, -1);
    const up = nextDouble(s, 1);
    const fDown = down > lo ? size(down) : Number.NEGATIVE_INFINITY;
    const fUp = up < hi ? size(up) : Number.NEGATIVE_INFINITY;
    if (fDown <= fs && fUp <= fs) {
      localMaximum = true;
      break;
    }
    if (fUp >= fDown) {
      s = up;
      fs = fUp;
    } else {
      s = down;
      fs = fDown;
    }
  }
  // A point at or past an edge of the search window that is not `lo` or
  // `hi`, where `|f|` is finite and still grows (the walk found no local
  // maximum), is not a singular point: `|f|` is monotone across the window.
  // In `(x − e)^(−1/4) + (x − e < 2e-5 ? 10 : 0)` on `[e, e + 1/16]`,
  // `e = 10⁵`, the window around the deep panels at the step ends below the
  // step, where `|f|` grows toward the singular endpoint `e`. The split there
  // left the step `6.3e-8` inside the right half, before its first node, and
  // the result was `± 1.5e-8` for a true error of `6.4e-7`. A pole one double
  // past the edge (`|x − 0.3|^(−1/2)`) ends the walk at `+∞` or at a local
  // maximum.
  const edge = (windowB - windowA) * 2 ** -30;
  if (
    !localMaximum &&
    fs < Infinity &&
    ((windowA > lo && s - windowA <= edge) ||
      (windowB < hi && windowB - s <= edge))
  )
    return undefined;
  return s > lo && s < hi ? s : undefined;
}

/** The largest number of doubles by which `interiorSingularPoint` moves the
 * point found by its search. */
const SINGULAR_POINT_STEPS = 64;

/**
 * Numerically approximate the definite integral of `f` from `a` to `b` using
 * adaptive Gauss–Kronrod (GK15) quadrature.
 *
 * @param options.rtol Relative tolerance target (default 1e-10).
 * @param options.atol Absolute tolerance target (default 1e-12).
 * @param options.maxIntervals Panel budget before giving up (default 1500).
 * @param options.initialPanels Equal panels to start the adaptive loop from
 * (default `INITIAL_PANELS`). An ITERATED integral must reduce this — the floor
 * multiplies across levels; see `initialPanelsForDimensions`.
 *
 * Returns the `estimate`, an error `error` bound, whether the requested
 * tolerance was met (`converged`), and whether the integral was found to
 * DIVERGE (`divergent` — the shells shed by refinement toward an endpoint stop
 * shrinking, see `shellsDiverge`, or the refinement reached the floating-point
 * spacing at an endpoint before the shells were shown to shrink, see
 * `tailUnresolved`). A `divergent` result has no finite value:
 * `estimate` is whatever the panel budget happened to accumulate before it ran
 * out, and callers must not report it (nor hand the integrand to a sampler,
 * which would launder the divergence into a plausible-looking number).
 * A semi-infinite interval `[c, ∞)` or `(−∞, c]` is mapped to `[0, 1)` by a
 * change of variable. With `singularEndpoints`, when that result has
 * `singularCorner` or is `divergent`, the interval is integrated again in
 * parts, split at `c ± 1` and, when |c| > 1, at `c ± |c|`: a change of
 * variable puts the first part (from `c`) and the last part (to the
 * infinite bound) on intervals with their singular bound at 0, where the
 * refinement can go deep enough to detect a divergence, and the middle
 * part is integrated over `ln |x − c|`; of the panel budget that the first
 * computation did not use, the middle part receives an eighth, and the
 * first and the last part each half of the rest; each part receives half
 * the starting panels. When |c| is at least 2²⁰ (`LARGE_FINITE_BOUND`),
 * the parts are computed first, with the whole panel budget, and the one
 * interval only when the split is not kept, also with the whole budget:
 * the computation can then use about twice `maxIntervals`. The
 * split result is kept when it diverges (when the one interval was
 * computed first and was not `divergent`, or was not computed), or when it does not diverge, its estimate and error are
 * finite, and its last part converged or was extrapolated (the errors of
 * the other parts are in its error); it must also not
 * oscillate, no part has `nanRegion`, and the samples of the integrand
 * at large `|x|` are smooth (see `smoothTail`); otherwise the result of
 * the one interval is kept. The doubly-infinite case `(-∞, ∞)` is split at 0 into two
 * semi-infinite integrals (so a divergent half is detected instead of masked by
 * symmetric cancellation of an odd integrand), each half receiving half the
 * panel budget and the combined result re-checked against the tolerance;
 * `[c, ∞)` with c ≤ −2⁷, and `(−∞, c]` with c ≥ 2⁷, are integrated in
 * parts split at 0 and at |c| (see `quadratureAcrossZero`);
 * `a === b` is 0; `a > b` negates the swapped result; a `NaN` bound yields a
 * non-converged `NaN` estimate. An integrand that is non-finite at every node
 * of every panel also yields a non-converged `NaN` estimate (and `NaN` error):
 * the loop stops when no panel is finite, there are at least 16 panels
 * (fewer starting panels are bisected up to 16 first), and a bisection gave
 * two non-finite children. An integrand that is non-finite only at some
 * isolated nodes (removable singularities, such as `(x²-1)/(x²-1)` on
 * [-2, 2], or one point at the center of each of the 16 starting panels) is
 * still integrated, even when every starting panel is bad: the bad panels
 * are bisected until their nodes miss the singular points. If the panel
 * budget stops the loop before any panel is finite, the estimate is also
 * `NaN`. An integrand that is `NaN` on a set that is not some isolated points
 * (a bisected panel and its two children each have a majority of `NaN`
 * samples), next to finite samples that are not of rounding size, yields a
 * `NaN` estimate and `nanRegion: true` at once, after a few hundred
 * evaluations: the integral has no value. Next to finite samples of rounding
 * size (a tail where the terms of a decreasing integrand overflow, such as
 * `sinh x/cosh² x` for `x > 710`), the `NaN` panels are bisected as other bad
 * panels, and the result does not converge.
 *
 * An expired deadline throws a timeout `CancellationError`; there is no
 * partial result.
 */
export function adaptiveQuadrature(
  f: (x: number) => number,
  a: number,
  b: number,
  options?: {
    rtol?: number;
    atol?: number;
    maxIntervals?: number;
    initialPanels?: number;
    /** The deadline, as an absolute timestamp (ms) or as the engine's
     * deadline frame (`engine._deadlineFrame`, which gives the thrown error
     * the label of the span). When it expires, the loop throws a timeout
     * `CancellationError`. When omitted, the AMBIENT deadline is inherited:
     * this is how a nested integral reached through compiled code
     * (`_SYS.integrate` has no engine access) stays bounded by the outer
     * `withTimeLimit` span. */
    deadline?: number | DeadlineFrame;
    /** When `true`, a result next to a singular endpoint is corrected by
     * the extrapolation of the shells of the corner panel and checked
     * against the tanh-sinh rule (`resolveSingularEndpoints`,
     * `endpoint-quadrature.ts`). The tanh-sinh rule uses at most
     * `2·maxIntervals` evaluations. The default, `false`, keeps the
     * Gauss–Kronrod result. */
    singularEndpoints?: boolean;
    /** With `singularEndpoints`, the number of times the interval may still
     * be split at a singularity inside it (default `MAX_INTERIOR_SPLITS`;
     * see `INTERIOR_SITE_DEPTH`). The recursive calls on the two halves
     * pass one less. */
    interiorSplits?: number;
    /** When `true`, the reported error includes an estimate of the integral
     * of the errors of the integrals that the integrand computes with this
     * function (see `withNestedErrors`). Without it, an error of the inner
     * integrals that varies slowly with the variable is not in the reported
     * error. An integrand that computes no integral gives the same result as
     * with `false`. The default is `false`. */
    nestedErrors?: boolean;
    /** With `nestedErrors`, a function that computes the value of `f` again
     * at a point where `f` was evaluated, with the same calls of the inner
     * integrals. The quadrature calls it, one or two times for each inner
     * integral of a point, to measure how the value changes with each inner
     * result (see `measuredValueError`). Without it, the error of a value is
     * the larger of two assumed ones (see `withNestedErrors`), which is too
     * large for an integrand that is a small factor times an inner integral.
     *
     * Give it only when a second evaluation has no effect that the caller
     * can observe: an integrand that draws a random number or assigns a
     * variable must not be evaluated again. It is `f` itself for such an
     * integrand, unless `f` keeps its values in a cache (a second call of
     * `f` would then call no inner integral) or records what its values
     * were: the values of this function are not values of the integrand. */
    replayIntegrand?: (x: number) => number;
  }
): AdaptiveQuadratureResult {
  // During a replay of the integrand of an enclosing quadrature, this call
  // returns the result of the same call of the first evaluation.
  const replayed = replayedCall(false, a, b);
  if (replayed !== undefined)
    return replayed.result as AdaptiveQuadratureResult;
  // An integral computed inside the integrand of a quadrature that collects
  // the errors of its inner integrals reports its result (see
  // `nestedErrorDepth`). It reports once, here: after the parts of a split
  // interval are combined, after the negation of reversed bounds, and after
  // the errors of its own inner integrals are added, with the excess that
  // `withNestedErrors` gives when it added them.
  const entryDepth = activeQuadratures;
  const { result, excess } =
    options?.nestedErrors === true
      ? withNestedErrors(
          f,
          options.replayIntegrand,
          a,
          b,
          options.rtol ?? 1e-10,
          options.atol ?? 1e-12,
          (g) => quadrature(g, a, b, options)
        )
      : { result: quadrature(f, a, b, options), excess: undefined };
  reportNestedResult(
    entryDepth,
    a,
    b,
    result,
    Math.max(
      options?.atol ?? 1e-12,
      (options?.rtol ?? 1e-10) * Math.abs(result.estimate)
    ),
    excess
  );
  return result;
}

/** The distance from the split point to the nearest samples that
 * `splitPointIsJump` reads, as a fraction of the interval. */
const SPLIT_PROBE = 2 ** -30;

/** The largest spread of the samples on one side of a jump, as a fraction
 * of the jump (`splitPointIsJump`). */
const SPLIT_FLAT = 2 ** -10;

/** `quadrature` does not split off the part between a split point and an
 * endpoint when that part is at most `OFFSET_SINGULARITY_SPACINGS` doubles
 * wide and at most this fraction of the interval or of
 * `OFFSET_SINGULARITY_SPACINGS` doubles. */
const SLIVER_FRACTION = 2 ** -10;

/**
 * True when the point `s` of `[lo, hi]` found by `interiorSingularPoint` is
 * at a jump of `f`, not at a singularity. The function reads `f` at `s` and
 * at 1, 2, 4 and 8 times `δ = SPLIT_PROBE·(hi − lo)` (at least the spacing
 * of the doubles at `s`) on each side of `s`. It is a jump when the 9
 * values, in the order of their points, are two runs: the values of each
 * run are within `SPLIT_FLAT` times the jump of each other, the jump being
 * the distance between the two runs. The jump can be between any two of the
 * samples.
 *
 * Not a jump:
 * - One level only (the samples agree): there is no evidence of a jump, and
 *   the interval is split as before.
 * - Values that change continuously, as next to a singularity:
 *   `|x − 20|^(−1/2)` on `[20, 20 + 3.4e-13]` read at `s = 20 + 4.6e-14`
 *   changes by a factor 1.5 over the samples on the side of 20, and
 *   `100000 − ln |x − 0.3|` read at `s = 0.3 + 1e-15` has `34.5` above the
 *   constant at `s` and `18` to `20` at the other samples. (A test of the
 *   relative spread of the magnitudes read the first case as a jump, and the
 *   oscillatory integral `∫₀^∞ sin t/√|t − 5| + sin t/√|t − 20| dt` was
 *   `NaN`; it also read the second case as a jump, because the constant
 *   made the relative spread small.)
 * - An oscillation at the scale of `δ`: the runs alternate.
 *
 * What remains relative: `δ` is relative to the interval, and the flatness
 * is relative to the jump, so a singularity that changes the integrand by
 * less than `SPLIT_FLAT` times the jump between `δ` and `8δ` from `s`, next
 * to a jump at `s`, is read as a jump.
 *
 * The samples must be strictly inside `[lo, hi]`: an endpoint of the
 * integral is not sampled, since the integrand can be singular there. When
 * the interval is too narrow for that, the answer is `false`.
 */
export function splitPointIsJump(
  f: (x: number) => number,
  lo: number,
  hi: number,
  s: number
): boolean {
  const delta = Math.max((hi - lo) * SPLIT_PROBE, ulpOf(s));
  if (!(s - 8 * delta > lo && s + 8 * delta < hi)) return false;
  const values = [-8, -4, -2, -1, 0, 1, 2, 4, 8].map((k) => f(s + k * delta));
  if (!values.every((v) => Number.isFinite(v))) return false;
  // The two runs: the values before and after the one change of side.
  for (let cut = 1; cut < values.length; cut++) {
    const left = values.slice(0, cut);
    const right = values.slice(cut);
    const leftMin = Math.min(...left);
    const leftMax = Math.max(...left);
    const rightMin = Math.min(...right);
    const rightMax = Math.max(...right);
    const jump = Math.max(rightMin - leftMax, leftMin - rightMax);
    if (
      jump > 0 &&
      leftMax - leftMin <= SPLIT_FLAT * jump &&
      rightMax - rightMin <= SPLIT_FLAT * jump
    )
      return true;
  }
  return false;
}

/** The largest change of slope that `smoothTail` accepts between two
 * consecutive octaves of `x`. The smooth tails `1/(x ln x)`,
 * `1/(x ln^1.1 x)` and `1/(x ln x ln ln x)` have at most 0.03 (at the
 * first octaves, where `ln ln x` bends most); `(2 + sin x)/(x ln^1.1 x)`,
 * whose samples at large `x` are noise, has 1.9. */
const TAIL_SMOOTHNESS = 0.1;

/**
 * With `singularEndpoints`, `quadrature` integrates `[c, ∞)` and `(−∞, c]`
 * split in parts first, before the one interval, when `|c|` is at least
 * this value. Over the one interval, x = c ± t/(1 − t), the area beyond
 * `c ± |c|` is where 1 − t < 1/|c|, in the corner at t = 1, and the
 * nodes of the corner panel see it only when the panel is about as narrow
 * as 1/|c|. Before that, the samples there are about `f(c)/(1 − t)²`, whose
 * error is small next to the error of a peak near `c`, and the corner panel
 * is not bisected: `∫ e^(−(x−c)²) + 1/(x ln² x) dx` from c = 10¹⁰ was
 * `0.886227 ± 0.000005`, for an exact `0.929656`, with no flag that the
 * tail was left out. From c = 10⁶ (2¹⁹·⁹), the same integral was
 * `divergent` (the shells of the corner at t = 1 are too few), and the
 * split was computed after the one interval.
 */
const LARGE_FINITE_BOUND = 2 ** 20;

/** `smoothTail` accepts a sample `f(x)` that is below the normal doubles
 * (2⁻¹⁰²², or 0) when the sample of the octave before it is below this
 * value: the integrand decreases to the end of the doubles. A factor that
 * overflows makes `f(x)` drop to 0 from a much larger value: `1/x` at
 * x = 2²⁵⁶ is 2⁻²⁵⁶. */
const TAIL_UNDERFLOW = 2 ** -900;

/**
 * True when the samples of the far part `h(s) = f(x(s))/s²` of a
 * semi-infinite interval (see `quadrature`), with `x ≈ ±1/s` for small
 * `s`, can be trusted down to `deepest`, the smallest `s` that the
 * quadrature of that part sampled. The area of an octave of `x` is about
 * `v(s) = h(s)·s`, and `|f(x)| = |v(s)|·s`. The test reads `v` at
 * s = 2⁻ᵏ, for each `k` from 4 octaves above `|c|` (the finite bound) to
 * the octave of `deepest`. The samples can be trusted when each `v` is
 * finite, nonzero and of one sign, and `ln |v|` is smooth in `k`: its
 * second difference is at most `TAIL_SMOOTHNESS`. The test stops, and the
 * samples are trusted, at the first octave where `|f(x)|` is below the
 * normal doubles after a sample below `TAIL_UNDERFLOW`: there `f` is
 * rounded to few digits, or to 0, because it is near the end of the
 * doubles (`x^(−1.5)` at x = 2⁷¹⁶ is 2⁻¹⁰⁷⁴).
 *
 * The far part samples `x` up to the largest double, about 1.8·10³⁰⁸
 * (and `x = ±∞` for s < 2⁻¹⁰²⁴), where a factor of the integrand can
 * overflow: `x⁴` is `+∞` for x > 1.3·10⁷⁷, so the samples of
 * `x³/((x⁴ + 1) ln^1.1 x)` are 0 there, the far part converged, and the
 * result was `3.94 ± 3·10⁻¹¹` for a true value of about 10.3. A factor
 * that oscillates is noise when the nodes are much farther apart than
 * its period: the far part of `(2 + sin x)/(x ln^1.1 x)`, which converges,
 * was divergent.
 */
function smoothTail(
  h: (s: number) => number,
  c: number,
  deepest: number
): boolean {
  const first = Math.max(1, Math.ceil(Math.log2(c + 1))) + 4;
  const last = Math.floor(-Math.log2(deepest));
  let sign = 0;
  let previous: number | undefined;
  let beforePrevious: number | undefined;
  let previousSample: number | undefined;
  for (let k = first; k <= last; k++) {
    const s = 2 ** -k;
    const v = h(s) * s;
    if (!Number.isFinite(v)) return false;
    const sample = Math.abs(v) * s;
    if (sample < 2 ** -1022)
      return previousSample !== undefined && previousSample < TAIL_UNDERFLOW;
    previousSample = sample;
    if (sign === 0) sign = Math.sign(v);
    else if (Math.sign(v) !== sign) return false;
    const y = Math.log(Math.abs(v));
    if (
      previous !== undefined &&
      beforePrevious !== undefined &&
      Math.abs(y - 2 * previous + beforePrevious) > TAIL_SMOOTHNESS
    )
      return false;
    beforePrevious = previous;
    previous = y;
  }
  return true;
}

/**
 * The result of `smoothTail`, computed as a part of the running quadrature.
 * Its samples are samples of the integrand, as those of the panels: the
 * integrand sees that it runs inside a quadrature (`insideQuadrature`), and
 * the deadline is the ambient one.
 */
function tailIsTrusted(
  h: (s: number) => number,
  c: number,
  deepest: number,
  deadline: number | DeadlineFrame | undefined
): boolean {
  activeQuadratures++;
  try {
    return withAmbientDeadline(deadline, () => smoothTail(h, c, deepest));
  } finally {
    activeQuadratures--;
  }
}

/**
 * The result `r` of a quadrature over a change of variable, with the area
 * that the rounding of the positions of its `samples` can move
 * (`staircaseError`) added to its error. A result that is divergent or not
 * finite does not change.
 */
function withStaircaseError(
  r: AdaptiveQuadratureResult,
  samples: Map<number, number>,
  rtol: number,
  atol: number
): AdaptiveQuadratureResult {
  if (r.divergent || !Number.isFinite(r.estimate + r.error)) return r;
  const area = staircaseError(samples);
  if (area === 0) return r;
  const tolerance = Math.max(atol, rtol * Math.abs(r.estimate));
  const error = r.error + area;
  return {
    ...r,
    error,
    converged: r.converged && error <= tolerance,
    ...(area > tolerance && area >= r.error
      ? { roundedPositions: true as const }
      : {}),
  };
}

/** `quadrature` splits `[c, ∞)` at 0 and at |c| when `c` is at most minus this
 * value, and `(−∞, c]` when `c` is at least this value. Nearer to 0, the one
 * interval sees the area around 0: it finds a normal density of standard
 * deviation 1 at 0 from −149, and misses it from −186. */
const SPLIT_AT_ZERO_BOUND = 2 ** 7;

/** `quadratureAcrossZero` integrates its long finite parts over a logarithm
 * when |c| is at least this value. Nearer to 0, the starting panels are narrow
 * enough in `x`, and a logarithm makes the panels far from its origin wider:
 * from −1000, it missed 63 of 200 normal densities of standard deviation 0.1,
 * against 5. */
const LOG_PARTS_BOUND = 2 ** 10;

/** The number of parts of `quadratureAcrossZero` on finite intervals. */
const FINITE_PARTS = 6;

/** The panels of the tail of `quadratureAcrossZero`, in shares of the panel
 * budget. Each of the other parts has one share. */
const TAIL_SHARES = 3;

/**
 * The integral of `f` over `[c, ∞)`, for `c ≤ −SPLIT_AT_ZERO_BOUND`, in parts.
 * The integral over `(−∞, c]` is the one of `f(−x)`.
 *
 * With the change of variable x = c + t/(1 − t), the area around x = 0 is at
 * 1 − t ≈ 1/|c|, next to the corner t = 1. No node saw the area of `e^(−x²)`
 * from −1000, and the result was `0 ± 0`; `∫ dx/(1 + x²)` from −10⁷ was
 * `divergent`.
 *
 * The integrand can have its area next to `c`, next to 0, or both. With
 * L = |c|, the parts are:
 *
 * - `[c, c + 1]`, `[c + 1, c/2]`, `[c/2, −1]`, `[−1, 0]`, `[0, 1]`, and
 *   `[1, L]`. When L is at least `LOG_PARTS_BOUND`, the long parts are over
 *   ln(x − c), ln(−x) and ln x. As one interval, `[c, 0]` had
 *   no node in `e^(−2500·(x + 999)²)` from −1000, and for L = 10¹⁴ the shells
 *   of `1/(1 + x²)` at 0 grow for 46 bisections, which the divergence test
 *   reads as a divergence.
 * - `[L, ∞)`, with x = L/(1 − t), and over s = 1/x when the result is not
 *   resolved. An integrand whose area is next to `c` varies at the scale L
 *   there. With x = t/(1 − t) from 0, the shells of `(1 + (x − c)²)^(−3/4)`
 *   grow for log₂ L bisections, and the integral was `divergent` for L = 10⁷.
 *
 * A part gets its share of the panels that the parts before it did not use.
 *
 * A narrow peak far from 0 and from `c` can be missed.
 */
function quadratureAcrossZero(
  f: (x: number) => number,
  c: number,
  options: NonNullable<Parameters<typeof adaptiveQuadrature>[3]>
): AdaptiveQuadratureResult {
  const rtol = options.rtol ?? 1e-10;
  const atol = options.atol ?? 1e-12;
  const maxIntervals = options.maxIntervals ?? 1500;
  const L = -c;

  // The evaluations of all the parts, and whether the integrand is infinite at
  // two different points: it then overflows on an interval, and is not only
  // infinite at a singular point.
  let evaluations = 0;
  let infiniteAt: number | undefined;
  let overflows = false;
  const fx = (x: number) => {
    evaluations += 1;
    const v = f(x);
    if (v === Infinity || v === -Infinity) {
      if (infiniteAt === undefined) infiniteAt = x;
      else if (infiniteAt !== x) overflows = true;
    }
    return v;
  };

  const allShares = FINITE_PARTS + TAIL_SHARES;
  let shares = allShares;
  // The integral of `g` over `[lo, hi]`, with a number of shares of the panels
  // that are left, and at least the same shares of the whole budget.
  const part = (
    g: (t: number) => number,
    lo: number,
    hi: number,
    partShares = 1,
    maxPanels = Number.POSITIVE_INFINITY
  ) => {
    const unused = maxIntervals - Math.ceil(evaluations / 15);
    const perShare = Math.max(maxIntervals / allShares, unused / shares);
    shares -= partShares;
    return quadrature(g, lo, hi, {
      ...options,
      // The errors of the parts are added.
      atol: atol / (FINITE_PARTS + 1),
      maxIntervals: Math.ceil(Math.min(partShares * perShare, maxPanels)),
    });
  };
  const combine = (
    left: AdaptiveQuadratureResult,
    right: AdaptiveQuadratureResult
  ) => combineHalves(left, right, rtol, atol);

  // Next to a large `c`, the positions `c + d` are rounded to doubles that are
  // far apart.
  const samples = new Map<number, number>();
  const nearC = (d: number) => {
    const v = fx(c + d);
    samples.set(c + d, v);
    return v;
  };
  // The integral of `g` over `[1, length]`, over u = ln x for a large |c|.
  const longPart = (g: (x: number) => number, length: number) =>
    L < LOG_PARTS_BOUND
      ? part(g, 1, length)
      : part(
          (u) => {
            const x = Math.exp(u);
            return g(x) * x;
          },
          0,
          Math.log(length)
        );
  const mirrored = (x: number) => fx(-x);

  const nearPart = () => {
    const first = part(nearC, 0, 1);
    if (first.nanRegion === true) return first;
    const second = longPart(nearC, L / 2);
    if (second.nanRegion === true) return second;
    return withStaircaseError(combine(first, second), samples, rtol, atol);
  };

  const tailPart = () => {
    const tail = part(
      (t) => {
        const om = 1 - t;
        return ((fx(L / om) / om) * L) / om;
      },
      0,
      1,
      TAIL_SHARES
    );
    if (
      options.singularEndpoints !== true ||
      (tail.singularCorner !== true && !tail.divergent)
    )
      return tail;
    // The integrand decreases slowly at infinity. As for the one interval
    // (`quadrature`), the tail is computed again with the infinite bound at 0,
    // where the refinement can go deeper, and that result is kept when its
    // samples can be trusted.
    let deepest = 1 / L;
    const far = (s: number) => {
      if (s > 0 && s < deepest) deepest = s;
      return fx(1 / s) / s / s;
    };
    // Each bisection toward s = 0 halves `s`, and x = 1/s is infinite for s
    // below 2⁻¹⁰²⁴. With 1000 panels or more, `1/(v ln² v)` from L = 10⁵, with
    // v = x + L + 2, was sampled there, and its shells were not extrapolated.
    const maxPanels = Math.max(100, 900 - Math.log2(L));
    shares = TAIL_SHARES;
    const deep = part(far, 0, 1 / L, TAIL_SHARES, maxPanels);
    return deep.nanRegion !== true &&
      deep.oscillates !== true &&
      (deep.divergent || deep.converged || deep.extrapolated === true) &&
      tailIsTrusted(far, L, deepest, options.deadline)
      ? deep
      : tail;
  };

  let sum = nearPart();
  if (sum.nanRegion === true) return sum;
  for (const next of [
    () => longPart(mirrored, L / 2),
    () => part(fx, -1, 0),
    () => part(fx, 0, 1),
    () => longPart(fx, L),
    tailPart,
  ]) {
    const r = next();
    // A part where the integrand is `NaN` on a set that is not some isolated
    // points makes the whole integral have no value.
    if (r.nanRegion === true) return r;
    sum = combine(sum, r);
  }
  if (sum.divergent || sum.oscillates === true) return sum;
  // The estimate of an integrand that overflows (`e^(−x)` from −1000) is only
  // the sum of the panels that are finite. As `NaN`, a caller reads it as the
  // overflow that the one interval gives.
  if (overflows && !Number.isFinite(sum.error))
    return { ...sum, estimate: NaN, error: NaN };
  // A part with a small value can miss the tolerance for that value, when the
  // sum of the errors meets the tolerance for the whole integral. The error of
  // a singular corner that was not resolved is not reliable enough for this.
  // The tolerance is the relative one: the error of a part that is not resolved
  // is below `atol` when the values of the integrand are small enough.
  if (sum.singularCorner !== true && sum.error <= rtol * Math.abs(sum.estimate))
    return {
      estimate: sum.estimate,
      error: sum.error,
      converged: true,
      divergent: false,
    };
  return sum;
}

/** The quadrature of `adaptiveQuadrature`, without the errors of the inner
 * integrals (`nestedErrors`). */
function quadrature(
  f: (x: number) => number,
  a: number,
  b: number,
  options: Parameters<typeof adaptiveQuadrature>[3]
): AdaptiveQuadratureResult {
  const rtol = options?.rtol ?? 1e-10;
  const atol = options?.atol ?? 1e-12;
  const maxIntervals = options?.maxIntervals ?? 1500;
  const initialPanels = options?.initialPanels ?? INITIAL_PANELS;
  // Inherit the ambient deadline BEFORE publishing (below): when this call
  // carries no explicit deadline but runs inside a deadline-bounded numeric
  // routine, the inherited value is what gets re-published — never
  // `undefined`, which would CLEAR the outer deadline for the duration
  // (mirrors `monteCarloEstimate`).
  const deadline = options?.deadline ?? getAmbientDeadline();

  if (Number.isNaN(a) || Number.isNaN(b))
    return { estimate: NaN, error: NaN, converged: false, divergent: false };

  if (a === b)
    return { estimate: 0, error: 0, converged: true, divergent: false };

  if (a > b) {
    const r = quadrature(f, b, a, { ...options, deadline });
    return { ...r, estimate: -r.estimate };
  }

  // Here a < b. A non-finite bound is -∞ (for `a`) or +∞ (for `b`).
  const aInf = !Number.isFinite(a);
  const bInf = !Number.isFinite(b);

  let g: (t: number) => number;
  let lo: number;
  let hi: number;

  // A semi-infinite interval whose finite bound is far past 0 is integrated in
  // parts.
  if (bInf && !aInf && a <= -SPLIT_AT_ZERO_BOUND)
    return quadratureAcrossZero(f, a, { ...options, deadline });
  if (aInf && !bInf && b >= SPLIT_AT_ZERO_BOUND)
    return quadratureAcrossZero((x) => f(0 - x), -b, { ...options, deadline });

  if (aInf && bInf) {
    // (-∞, ∞): split at 0 into two semi-infinite integrals. A single symmetric
    // transform makes an odd integrand cancel to exactly 0 on the first panel
    // (GK nodes are symmetric about the center), masking divergence; splitting
    // lets each half's asymmetric transform detect a divergent tail. The two
    // recursive calls are each semi-infinite, so they take non-recursive
    // branches below. Each half gets half the panel budget so the caller's
    // `maxIntervals` cap holds for the whole integral.
    const halfOptions = {
      rtol,
      atol,
      maxIntervals: Math.ceil(maxIntervals / 2),
      initialPanels,
      deadline,
      singularEndpoints: options?.singularEndpoints,
    };
    const left = quadrature(f, a, 0, halfOptions);
    // A half where the integrand is `NaN` on a set that is not some isolated
    // points makes the whole integral have no value.
    if (left.nanRegion === true) return left;
    const right = quadrature(f, 0, b, halfOptions);
    if (right.nanRegion === true) return right;
    return combineHalves(left, right, rtol, atol);
  } else if (aInf || bInf) {
    // [c, ∞) or (−∞, c], with c the finite bound: x = c ± t/(1 − t) for
    // t ∈ [0, 1), dx = dt/(1 − t)², integrated as one finite interval.
    const c = bInf ? a : b;
    const side = bInf ? 1 : -1;
    // The samples of `f` by their position, for the area that the rounding
    // of the positions can move (`staircaseError`), which is added to the
    // error of each finite result below. The samples of a split that is not
    // kept are removed before the one interval. In the last path, the samples
    // of the one interval and of the split after it are both counted,
    // whichever result is kept: they are values of the same integrand, so
    // they add steps, and they change the bend of a step only toward its
    // true value. The result is kept against Monte Carlo (`roundedPositions`)
    // only when the area is larger than the tolerance and than the other
    // errors: otherwise Monte Carlo can still improve them.
    const samples = new Map<number, number>();
    const fx = (x: number) => {
      const v = f(x);
      samples.set(x, v);
      return v;
    };
    const withStaircase = (r: AdaptiveQuadratureResult) =>
      withStaircaseError(r, samples, rtol, atol);
    const near = (t: number) => {
      const om = 1 - t;
      return fx(c + side * (t / om)) / (om * om);
    };
    const scale = Math.max(1, Math.abs(c));
    // The integral split in parts (see the comment after the one interval
    // below), or `undefined` when the split is not kept. `unused` is its
    // panel budget, and `wholeDivergent` is true when the one interval was
    // `divergent`.
    const trustedSplit = (
      unused: number,
      wholeDivergent: boolean
    ): AdaptiveQuadratureResult | undefined => {
      // The middle part, smooth in `u`, gets an eighth of the unused panels,
      // and the near part and the far part each get half of the others. With
      // a third of the unused panels for each part, the error of
      // `∫ dx/(x ln² x)` from 1.5 was `8.5·10⁻⁸` in place of `2.5·10⁻⁸`.
      const middleShare = scale > 1 ? Math.floor(unused / 8) : 0;
      const share = Math.floor((unused - middleShare) / 2);
      if (share < 1 || (scale > 1 && middleShare < 1)) return undefined;
      const farEnd = 1 / (1 + scale);
      let deepest = farEnd;
      // Each division by `s` is separate: `s·s` loses precision for
      // s < 2⁻⁵¹¹ and is 0 for s below about 2⁻⁵³⁸, where `f(x)/s/s` is
      // still accurate.
      const far = (s: number) => {
        if (s > 0 && s < deepest) deepest = s;
        return fx(c + side * ((1 - s) / s)) / s / s;
      };
      const middle = (u: number) => {
        const d = Math.exp(u);
        return fx(c + side * d) * d;
      };
      // Each part gets half the starting panels (at least one).
      const partOptions = {
        rtol,
        atol,
        maxIntervals: share,
        initialPanels: Math.max(1, Math.ceil(initialPanels / 2)),
        deadline,
        singularEndpoints: options?.singularEndpoints,
        interiorSplits: options?.interiorSplits,
      };
      let nearPart = quadrature(near, 0, 0.5, partOptions);
      if (nearPart.nanRegion === true) return undefined;
      if (scale > 1) {
        const middlePart = quadrature(middle, 0, Math.log(scale), {
          ...partOptions,
          maxIntervals: middleShare,
        });
        if (middlePart.nanRegion === true) return undefined;
        nearPart = combineHalves(nearPart, middlePart, rtol, atol);
      }
      const farPart = quadrature(far, 0, farEnd, partOptions);
      if (farPart.nanRegion === true) return undefined;
      const split = combineHalves(nearPart, farPart, rtol, atol);
      // The split result is kept when it shows what the one interval could
      // not, a divergence, or when its estimate and error are finite and its
      // far part converged or was extrapolated, and the samples of the far
      // part can be trusted (`smoothTail`). A divergent split of a divergent result adds
      // nothing. The near part and the middle part are integrals over
      // finite intervals, and their errors are in the error of the split
      // even when they did not converge: next to a large `|c|`, the doubles
      // near `c` are far apart (2⁻⁴⁴·|c|), and a peak of width 1 there is a
      // staircase that does not converge. When the split was kept only when
      // all its parts converged, `∫ e^(−(x−c)²) + 1/(x ln² x) dx` from
      // c = 10⁶ was `0.93126 ± 0.00083`, for an exact `0.95861`.
      if (
        !(
          (split.divergent && !wholeDivergent) ||
          (!split.divergent &&
            Number.isFinite(split.estimate) &&
            Number.isFinite(split.error) &&
            (farPart.converged || farPart.extrapolated === true))
        ) ||
        split.oscillates === true
      )
        return undefined;
      return tailIsTrusted(far, Math.abs(c), deepest, deadline)
        ? split
        : undefined;
    };
    const largeBound =
      options?.singularEndpoints === true && scale >= LARGE_FINITE_BOUND;
    if (largeBound) {
      const split = trustedSplit(maxIntervals, false);
      if (split !== undefined) return withStaircase(split);
      samples.clear();
    }
    let evaluations = 0;
    const whole = quadrature(
      (t) => {
        evaluations += 1;
        return near(t);
      },
      0,
      1,
      { ...options, deadline }
    );
    // The doubles near 1 are 2⁻⁵³ apart, so the corner panel at t = 1 (the
    // infinite bound) is bisected only about 48 times. When the integrand
    // decreases slowly at infinity, these shells are too few for the
    // divergence test (`shellsDiverge`) and for the model of the part that
    // is not sampled (`shellTail`, `endpoint-quadrature.ts`), and the
    // result is a `singularCorner` with a wide error: `∫₂^∞ dx/(x ln x) =
    // +∞` gave `3.97 ± 71060`, and `∫₂^∞ dx/(x ln^1.1 x) = 10.3733` gave
    // `3.4 ± 36`. Such a result is computed again with the infinite bound
    // at 0, where the doubles go down to 2⁻¹⁰⁷⁴: the interval is split
    // into a near part, `[c, c ± 1]` (t ≤ 1/2), a middle part,
    // `[c ± 1, c ± |c|]` when |c| > 1, and a far part, integrated over
    // s = 1 − t, with x = c ± (1 − s)/s computed from `s` and dx = ds/s².
    // At s = 0 the corner is bisected until its shells show a divergence
    // or fit a model. The near part keeps the finite bound at t = 0.
    // A `divergent` result is also computed again. For a large `|c|`, the
    // area is where 1 − t < 1/|c|, in the last shells of the corner at
    // t = 1, and a convergent integral looks divergent there:
    // `∫ dx/x^1.5` from 10¹⁰ (exact `2·10⁻⁵`) and `∫ dx/(x ln² x)` from
    // 10⁶ (exact `0.0723824`) were divergent, and the parts converged to
    // the exact values.
    // When |c| is less than `LARGE_FINITE_BOUND`, the one interval stays
    // the first computation, and only a `singularCorner` or `divergent`
    // result is computed again. When |c| is at least `LARGE_FINITE_BOUND`,
    // the split is the first computation, and the one interval is computed
    // only when the split is not kept: the one interval does not sample the
    // area beyond `c ± |c|` there, and its error does not show it. A split at
    // c ± 1 changes the results that the one interval gets right: for
    // `e^x`, the samples overflow at x > 710, and the one interval gives an
    // infinite estimate that is not `divergent`, from which the caller
    // reads the sign of the divergence, where the far part gave a finite
    // estimate. A `singularCorner` result has shells of one sign, so an
    // integrand that oscillates at infinity (`sin x/x`), whose far part
    // costs up to 30 times the evaluations of the one interval and gives no
    // better result, is not computed again. Every `divergent` result pays
    // for the split, also when the split cannot change it: `1/x` from 1
    // used 3,054 evaluations in place of 1,540. A `divergent` result can
    // have an integrand that oscillates, and then the split costs about 10
    // times the evaluations of the one interval: `(2 + sin x)/x^1.5` from
    // 10¹⁰, which converges, stays divergent, and used 42,995 evaluations
    // in place of 4,584.
    // Only a quadrature with `singularEndpoints` computes the interval
    // again. A `singularCorner` result occurs only with
    // `singularEndpoints`, so this requirement applies only to a
    // `divergent` result.
    if (
      options?.singularEndpoints !== true ||
      largeBound ||
      (whole.singularCorner !== true && !whole.divergent)
    )
      return withStaircase(whole);
    // After the one interval, the split uses the panels of the budget that
    // the one interval did not use. When |c| is at least
    // `LARGE_FINITE_BOUND`, the split gets the whole budget, and so does the
    // one interval when the split is not kept: the computation then uses
    // up to about twice the evaluations of the one interval. The far part
    // of `e^(−(x−c))` from c = 10⁷ is 0 and is not trusted (`smoothTail`),
    // and the integral used 68,065 evaluations in place of 46,884. An
    // integrand that oscillates at infinity costs the most: `sin x/x` from
    // 10⁷ used 48,337 evaluations in place of 1,789 (the engine integrates
    // it by its lobes first, `oscillatory-quadrature.ts`).
    // A panel has 15 nodes; the other samples of the one interval (the
    // tanh-sinh rule, the probes of an endpoint) are counted as panels too.
    // The tanh-sinh rule of each part and the samples of `smoothTail` (one
    // for each octave of `x`, at most about 1070) are outside the panel
    // budget, as the tanh-sinh rule of a finite interval is (it has its own
    // limit of `2·maxIntervals` evaluations).
    // The far part starts at `c ± L`, with `L = max(1, |c|)`: it is the
    // interval `[0, 1/(1 + L)]` of `s`. When the far part started at
    // `c ± 1` (s = 1/2), its integrand was about `f(c)/s²` for s > 1/|c|,
    // and for |c| more than about 10¹³ its shells grew for more than 43
    // bisections, and the divergence test reported a divergence before s
    // reached 1/|c|: `∫ dx/x^1.5` from 10¹⁴ and `∫ dx/(x ln² x)` from 10¹⁴
    // were divergent. The map x = c ± L·(1 − s)/s on `[0, 1/2]` has the
    // same shells, but it gives x = ±∞ at s = L·2⁻¹⁰²⁴, where the
    // refinement of a slow tail goes: the samples there were 0, and
    // `∫ dx/(x ln² x)` from 10¹⁰⁰ converged to `0.0029` for an exact
    // `0.0043`. With x = c ± (1 − s)/s, x is finite for s > 2⁻¹⁰²⁴ when
    // |c| is below about 2¹⁰²³.
    // The middle part, `[c ± 1, c ± L]`, is integrated over
    // u = ln |x − c|, with dx = eᵘ du: an integrand that is about `f(c)`
    // there is `f(c)·eᵘ`, smooth on an interval of length ln L. The near
    // part stays the interval `[c, c ± 1]`, so that a peak of width 1 next
    // to `c` is sampled as before.
    return withStaircase(
      trustedSplit(
        maxIntervals - Math.ceil(evaluations / 15),
        whole.divergent
      ) ?? whole
    );
  } else {
    g = f;
    lo = a;
    hi = b;
  }

  // Publish the deadline as the ambient one for the duration: the integrand
  // may itself be (or reach, through compiled code) another quadrature or
  // sampler, and the nested call inherits this deadline instead of running
  // unbounded (the item-183 nested-integral hang).
  // The count of running quadratures tells a nested one that it is nested
  // (`insideQuadrature`).
  activeQuadratures++;
  try {
    return withAmbientDeadline(deadline, () => {
      const r = adaptiveFinite(
        g,
        lo,
        hi,
        rtol,
        atol,
        maxIntervals,
        initialPanels,
        deadline
      );
      // The integrand is `NaN` on a set that is not some isolated points:
      // the integral has no value, and there is nothing to extrapolate.
      if (r.nanRegion === true)
        return {
          estimate: NaN,
          error: NaN,
          converged: false,
          divergent: false,
          nanRegion: true as const,
        };
      // The integrand is evaluated in doubles and the panel values are
      // summed in doubles, so the estimate has a rounding error of some
      // units in the last place of the sum of the magnitudes of the panel
      // values. The GK15 error of a smooth panel can be much smaller than
      // that, and the reported error is never less than this rounding.
      // Without the floor, `∫₁² ln³t/(t − 1) dt` gave
      // `0.1425141979357109345283 ± 0.0000000000000000000031`: the error
      // was 3.1e-21, the true error 1.9e-17. The floor is applied to the
      // reported error only: the convergence test of the adaptive loop does
      // not change. But a result is not reported as `converged` when the
      // raised error is larger than `rtol·max(|estimate|, magnitude)`, the
      // tolerance at the scale of the floor. (The absolute tolerance of the
      // adaptive loop, `min(atol, rtol·magnitude)`, is never larger than
      // this.) With `rtol` smaller than `4·Number.EPSILON`, the floor can be
      // larger than the tolerance that the loop met. The scale is
      // the magnitude and not only `|estimate|`: the integral of an odd
      // integrand on a symmetric interval (`∫₋₃₀³⁰ x³ dx = 0`) has an
      // estimate near 0 and a floor at the scale of the magnitude, and with
      // `rtol·|estimate|` it was not converged, and the caller used Monte
      // Carlo (`-160 ± 190`).
      const roundoff =
        ROUNDOFF_ULPS *
        Number.EPSILON *
        Math.max(Math.abs(r.estimate), r.magnitude);
      const floored = <
        T extends { estimate: number; error: number; converged: boolean },
      >(
        q: T
      ): T =>
        q.error < roundoff
          ? {
              ...q,
              error: roundoff,
              converged:
                q.converged &&
                roundoff <= rtol * Math.max(Math.abs(q.estimate), r.magnitude),
            }
          : q;
      // The rounding of the nodes is most of the error of the adaptive loop
      // (`roundedPositions`): the result keeps the flag, unless it is
      // divergent or has a singular corner that the endpoint analysis could
      // not resolve, whose error is not a rounding.
      const withRounding = <
        T extends { divergent: boolean; singularCorner?: true },
      >(
        q: T
      ): T & { roundedPositions?: true } =>
        r.roundedPositions === true && !q.divergent && q.singularCorner !== true
          ? { ...q, roundedPositions: true as const }
          : q;
      if (options?.singularEndpoints === true) {
        const unmarked = floored(
          resolveSingularEndpoints(g, lo, hi, r, {
            rtol,
            atol,
            maxEvaluations: 2 * maxIntervals,
            deadline,
          })
        );
        const whole = withRounding(unmarked);
        // The refinement went deep at a point inside the interval (see
        // `INTERIOR_SITE_DEPTH`): the interval is split there, so that the
        // singularity is at an endpoint of each half, where the endpoint
        // analysis reads it. Each half gets half the panel budget, as for
        // the split of `(−∞, ∞)` above. The split result is kept, except
        // when the whole interval converged and the split did not converge,
        // was not extrapolated, did not diverge and does not oscillate. A
        // divergent or oscillating split is kept in every case: it is what
        // the whole interval could not see. A whole result that was only
        // extrapolated is not kept against the split: its extrapolation
        // corrects the endpoints, not the site inside the interval.
        const splits = options.interiorSplits ?? MAX_INTERIOR_SPLITS;
        if (whole.divergent || r.interiorSite === undefined) return whole;
        // No split is left: nothing tells a singular point at the site from a
        // staircase of the doubles, and the result is not marked
        // `roundedPositions`. With the mark, `|x − 1.3|^(−0.9)` on `[1, 2]`
        // with no split was `18.034 ± 0.054`, kept against Monte Carlo, for
        // an exact `18.516`.
        if (splits <= 0) return unmarked;
        const s = interiorSingularPoint(g, lo, hi, r.interiorSite);
        if (s === undefined) return whole;
        // The refinement also goes deep at a jump, and the search then finds
        // a point of the larger side, near the jump. The interval is not
        // split there. The endpoint analysis of a half reads the jump next
        // to its endpoint as a singularity and extrapolates the shells: for
        // `x < 1000.3 ? 1000 : −3` on `[1000, 1001]`, the split points were
        // `1.3e-10` from the jump and the result was `± 1.4e-11` for a true
        // error of `1.3e-7`; the whole interval had `± 1.6e-8` for a true
        // error of `2e-9`. A half also reported `0 ± 0` when the jump was
        // between the split point and its nearest node: for
        // `1/max(0.001, √(x² + y²) − 1)`, cut to 0 at `x = −√(1 − y²)`, on
        // `[−10, 10]` with `y = 0.374625`, the split point was `2.4e-12`
        // from the jump, and the result was `± 7.9e-12` for a true error of
        // `2.4e-9`.
        if (splitPointIsJump(g, lo, hi, s)) return whole;
        // A singular point some doubles from an endpoint: the part between
        // them cannot be integrated, and the test of a singularity inside
        // an endpoint (`offsetSingularity`, `endpoint-quadrature.ts`) has
        // added its area to the error of the whole interval. Split, the
        // narrow part was 2 doubles wide for `|t − c|^(−1/2)` on `[0.3, 1]`
        // with `c` 2 doubles above 0.3, and the result was `± 4e-13` for a
        // true error of `6e-9`.
        // The part must also be a small fraction of the interval, or hold
        // few doubles (`SLIVER_FRACTION` of each): on a narrow interval,
        // every point is within `OFFSET_SINGULARITY_SPACINGS` doubles of an
        // endpoint. For `|x − c|^(−1/2)` with `c` the midpoint of
        // `[1, 1 + 2⁻³²]`, each half holds 2¹⁹ doubles, and without this
        // the interval was not split and the error was `+∞`. A part of at
        // most 2¹⁰ doubles is not split off on any interval: the nodes of
        // its panels are some doubles apart.
        const sliver = (e: number) =>
          SLIVER_FRACTION *
          Math.max(hi - lo, OFFSET_SINGULARITY_SPACINGS * ulpOf(e));
        if (
          (s - lo <= OFFSET_SINGULARITY_SPACINGS * ulpOf(lo) &&
            s - lo <= sliver(lo)) ||
          (hi - s <= OFFSET_SINGULARITY_SPACINGS * ulpOf(hi) &&
            hi - s <= sliver(hi))
        )
          return whole;
        const halfOptions = {
          rtol,
          atol,
          maxIntervals: Math.ceil(maxIntervals / 2),
          initialPanels,
          deadline,
          singularEndpoints: true,
          interiorSplits: splits - 1,
        };
        const left = quadrature(g, lo, s, halfOptions);
        if (left.nanRegion === true) return left;
        const right = quadrature(g, s, hi, halfOptions);
        if (right.nanRegion === true) return right;
        const split = combineHalves(left, right, rtol, atol);
        if (
          whole.converged &&
          !split.converged &&
          split.extrapolated !== true &&
          !split.divergent &&
          split.oscillates !== true
        )
          return whole;
        return split;
      }
      // Without the extrapolation of the shells, shells that decrease as a
      // power of the depth with an exponent near 1 (`slowTail`) give no
      // value and no sign (`undecided`).
      // A result with a deep panel inside the interval (`interiorSite`) is
      // not marked `roundedPositions`: without the singular-endpoint
      // analysis, nothing tells a singular point there from a staircase,
      // and `|x − 1.3|^(−0.9)` on `[1, 2]` gave `18.034 ± 0.054`, with the
      // narrow panels next to 1.3 counted as a rounding, for an exact
      // `18.516`.
      const plain = floored({
        estimate: r.estimate,
        error: r.error,
        converged: r.converged,
        divergent: r.divergent || r.unresolved || r.slowTail === true,
        ...(!r.divergent && !r.unresolved && r.slowTail === true
          ? { undecided: true as const }
          : {}),
      });
      return r.interiorSite !== undefined ? plain : withRounding(plain);
    });
  } finally {
    activeQuadratures--;
  }
}
