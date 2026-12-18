/**
 * Enclosures of the densities and masses of `numerics/densities.ts` (the
 * `PDF` of the Poisson, binomial, negative binomial, chi-square, gamma, beta
 * and F distributions) over a box of the point and the parameters.
 *
 * The range comes from the shape of each density, and its values from the
 * double kernels, which the interpreter's `PDF` calls too at machine
 * precision:
 *
 * - With every parameter a point, the density is unimodal in the point (or
 *   monotone), except the beta density of two shapes below 1, which is U
 *   shaped: the largest value is at the mode, clamped to the box (for a
 *   mass, at an integer next to it), and the smallest at an end of the box,
 *   or at the antimode for the U shape.
 * - With the point a point and one parameter a box whose maximizer has a
 *   closed form (the mean of a Poisson distribution, the probability of a
 *   binomial or negative binomial one, the scale of a gamma one), the
 *   density is unimodal in that parameter: the same rule. In a shape
 *   parameter (of the gamma, chi-square and beta distributions, the count of
 *   successes of a negative binomial one), the logarithm of the density is
 *   concave: its largest value is below its tangents at the ends of each of
 *   a few pieces of the box (`tangentMaximum()`).
 * - Otherwise the density is quasi-concave in each coordinate separately
 *   (log-concave in each parameter; not shown for the degrees of freedom of
 *   an F distribution, and not in the point for the U-shaped beta density),
 *   so its smallest value over the box is at a corner; the largest is
 *   bounded by the logarithm of the density computed with the interval
 *   kernels (`gammaln`, `ln`, ...), wider, and at most 1 for a mass. A box
 *   of the point of a mass that holds a few integers has the range at each
 *   of them.
 *
 * Each value of a kernel is widened by a bound on its error (`kernelValue()`),
 * so that the enclosure holds the exact density and the kernel's value. A
 * mass has a value only at the integers: a box of the point that holds
 * other points holds 0, and its result is a jump. A density that is
 * unbounded next to an end of its support (the gamma density of a shape
 * below 1 at 0, the beta density of a shape below 1 at 0 or 1) is a pole
 * when the box reaches that end. A parameter outside the domain of its
 * distribution has no value (the interpreter gives an error): a box
 * entirely outside it is `empty`, and a box partly outside it gives the
 * range over the part inside, `partial`. A result that is a jump or a pole
 * keeps that kind, which cannot say that a parameter was clipped too.
 *
 * @module interval/densities
 */

import type { Interval, IntervalResult } from './types.js';
import { ok, unwrapOrPropagate, jump, liftJump } from './util.js';
import { add, sub, mul, div } from './arithmetic.js';
import { exp, ln, gammaln } from './elementary.js';
import { nextDown, nextUp } from '../numerics/numeric.js';
import { digamma } from '../numerics/special-functions.js';
import {
  betaDensity as scalarBeta,
  binomialMass as scalarBinomial,
  chiSquareDensity as scalarChiSquare,
  fRatioDensity as scalarFRatio,
  gammaDensity as scalarGamma,
  negativeBinomialMass as scalarNegativeBinomial,
  poissonMass as scalarPoisson,
} from '../numerics/densities.js';

/** The values of a parameter that are in the domain of its distribution:
 *  from `lo` (excluded when `open`) to `hi`, the integers only when
 *  `integer`. */
type Domain = {
  readonly lo: number;
  readonly hi: number;
  readonly open: boolean;
  readonly integer?: boolean;
};

const POSITIVE: Domain = { lo: 0, hi: Number.MAX_VALUE, open: true };
const COUNT: Domain = {
  lo: 0,
  hi: Number.MAX_VALUE,
  open: false,
  integer: true,
};
const PROBABILITY: Domain = { lo: 0, hi: 1, open: false };
const SUCCESS: Domain = { lo: 0, hi: 1, open: true };

/** The shape of a density in the point, for point parameters: unimodal
 *  with its largest value at `at` (an end of the support for a monotone
 *  density), or, when `u`, U shaped with its smallest value at `at`. */
type Shape = { readonly at: number; readonly u?: boolean };

type Family = {
  readonly discrete: boolean;
  readonly domains: readonly Domain[];
  /** The double kernel: the point, then the parameters. */
  readonly kernel: (x: number, ...p: number[]) => number;
  /** The upper end of the support over the parameter box. */
  readonly top: (p: readonly Interval[]) => number;
  readonly shape: (p: readonly number[]) => Shape;
  /** Whether the density can be unbounded next to the lower and the upper
   *  end of its support, for a parameter of the box. */
  readonly poles?: (p: readonly Interval[]) => readonly [boolean, boolean];
  /** Whether, for a parameter of the box, the density has a limit other
   *  than 0 at the lower and the upper end of its support, where its value
   *  is 0: a jump there. */
  readonly ends?: (p: readonly Interval[]) => readonly [boolean, boolean];
  /** For each parameter, where the density at the point `x` is largest as
   *  a function of that parameter alone, when this has a closed form. */
  readonly argmax: readonly (
    ((x: number, p: readonly number[]) => number) | undefined
  )[];
  /** For each parameter in which the logarithm of the density is concave
   *  (and has no closed maximizer), the terms whose sum is its derivative
   *  in that parameter at the point `x`. */
  readonly slope?: readonly (
    ((x: number, p: readonly number[]) => readonly number[]) | undefined
  )[];
  /** Whether the density is quasi-concave in each coordinate over the box,
   *  so that its smallest value is at a corner. */
  readonly corners: (p: readonly Interval[], pointX: boolean) => boolean;
  /** An enclosure of the logarithm of the density over a box of the
   *  support; throws `NO_VALUE` when an interval kernel gives none. */
  readonly log: (x: Interval, p: readonly Interval[]) => Interval;
};

/** Thrown where an interval kernel gives no enclosure of a term of the
 *  logarithm of a density (`logMaximum()`). */
const NO_VALUE = Symbol('no value');

// A kernel value below this magnitude is treated as underflowed: the exact
// density is below it (the kernel's relative error is far below 1 for a
// normal value, and a subnormal or 0 value is within 5e-324 of it).
const UNDERFLOW_BOUND = 1e-280;

// A box of the point of a mass with fewer integers than this, and a
// parameter a box, has the range at each integer: the logarithm over the box
// widens with the dependency of its terms on the point.
const SPLIT_INTEGERS = 64;

// The pieces of a box of a parameter in which the logarithm of the density
// is concave (`tangentMaximum()`).
const TANGENT_PIECES = 8;

/**
 * A bound, in ulps, on the relative error of the value `v` of a kernel at
 * parameters of magnitude at most `s`.
 *
 * The kernels compute `exp(−δ − D)`, and the rounding errors of the terms
 * are absolute errors of the exponent, of two kinds:
 *
 * - `ε` times the magnitude of the terms of the deviance `D`, which the
 *   logarithm form of `devianceTerm()` takes where `|x − m|` is at least a
 *   tenth of `x + m`: there a term is up to 57 times `D ≤ |ln v|`.
 * - The rounding of the centre `m` of the deviance (`n p`, `x/θ`, `n + k`),
 *   which changes `D` by `ε |x − m|`, about `ε √(m D)` next to the mode: it
 *   grows with the parameters and not with `|ln v|`. It matters only
 *   where the series form is taken, where the point is within a quarter of
 *   the centre: the magnitude of the point adds nothing to that of the
 *   parameters, and a box of the point can be unbounded.
 *
 * The bound is `256 l + 16 √(s l)` with `l = 16 + |ln v|`. Measured against
 * mpmath, 2026-12-18: the first term alone holds with a margin of 7 on 6,000
 * random points with parameters up to 1e6 (at most 35 ulps per unit of `l`,
 * 2.6e-12 at `ChiSquare(34347)` at 28084); with parameters up to 1e13 the
 * error reaches 1.8e7 ulps (a binomial mass of `n = 3.3e13`), and it is at
 * most 3.9 times `l + √(s l)` on 1,279 points next to the mode and at the
 * switch of `devianceTerm()`. The bound is measured, not proven.
 */
function kernelSlack(v: number, s: number): number {
  const l = 16 + Math.abs(Math.log(v));
  return 256 * l + 16 * Math.sqrt(s * l);
}

/** The largest magnitude of parameters, as numbers or boxes. */
function magnitude(...operands: readonly (number | Interval)[]): number {
  let s = 0;
  for (const o of operands)
    s =
      typeof o === 'number'
        ? Math.max(s, Math.abs(o))
        : Math.max(s, Math.abs(o.lo), Math.abs(o.hi));
  return s;
}

/** An enclosure of the density whose kernel gives `v`, and of `v`
 *  (`kernelSlack()`). */
function kernelValue(f: Family, x: number, p: readonly number[]): Interval {
  const v = f.kernel(x, ...p);
  // No value (`NaN` where a quotient of the operands leaves the doubles,
  // where the interpreter computes the closed form): any value.
  if (!(v >= 0) || v === Infinity) return { lo: 0, hi: Infinity };
  if (v < UNDERFLOW_BOUND) return { lo: 0, hi: UNDERFLOW_BOUND };
  return widen(v, kernelSlack(v, magnitude(...p)));
}

/** `[v − r·v, v + r·v]` with `r = ulps·ε`, rounded outward, for `v ≥ 0`. */
function widen(v: number, ulps: number): Interval {
  const d = v * (ulps * Number.EPSILON);
  return { lo: Math.max(0, nextDown(v - d)), hi: nextUp(v + d) };
}

/**
 * The relative slack, in ulps, of a value at a computed mode or maximizer.
 * The computed location is within a few ulps of the exact one, `δ ≤ 4ε|m|`,
 * where the density is flat: the value there is below the maximum by at
 * most `|φ''| δ²/2` relative (`φ` the logarithm of the density), which is
 * `8ε²` times a shape parameter (`α − 1` for a gamma density) or the square
 * of a count (`n²` for the probability of a binomial mass): `S²`, with
 * `S` the sum of the location and the magnitudes of the parameters, bounds
 * both.
 */
function modeSlack(t: number, p: readonly Interval[]): number {
  let s = 1 + Math.abs(t);
  for (const b of p) s += Math.max(Math.abs(b.lo), Math.abs(b.hi));
  return 64 + 16 * Number.EPSILON * s * s;
}

const isPoint = (b: Interval) => b.lo === b.hi;
const holds = (b: Interval, v: number) => b.lo <= v && v <= b.hi;
const clamp = (v: number, lo: number, hi: number) =>
  Number.isNaN(v) ? lo : Math.min(Math.max(v, lo), hi);

/** `b` within `d`, with whether `b` holds values outside it; `undefined`
 *  when it holds none in it. */
function clip(
  b: Interval,
  d: Domain
): { box: Interval; clipped: boolean } | undefined {
  let lo = Math.max(b.lo, d.open ? nextUp(d.lo) : d.lo);
  let hi = Math.min(b.hi, d.hi);
  if (d.integer) {
    lo = Math.ceil(lo);
    hi = Math.floor(hi);
  }
  if (!(lo <= hi)) return undefined;
  const clipped = lo !== b.lo || hi !== b.hi || (d.integer === true && lo < hi);
  return { box: { lo, hi }, clipped };
}

/** The density of the family `f` over the boxes of the point and the
 *  parameters (the module comment). */
function density(
  f: Family,
  ...operands: Array<Interval | IntervalResult>
): IntervalResult {
  const u = unwrapOrPropagate(...operands);
  if (!Array.isArray(u)) return u;
  // An absent operand (`{ lo: NaN, hi: NaN }`) gives an absent value.
  if (u.some((b) => Number.isNaN(b.lo) || Number.isNaN(b.hi)))
    return ok({ lo: NaN, hi: NaN });
  const [x, ...boxes] = u;
  let clipped = false;
  const p: Interval[] = [];
  for (let i = 0; i < boxes.length; i++) {
    const c = clip(boxes[i], f.domains[i]);
    if (c === undefined) return { kind: 'empty' };
    clipped ||= c.clipped;
    p.push(c.box);
  }
  const r = range(f, x, p);
  // A jump or a pole keeps its mark.
  if (!clipped || r.kind !== 'interval') return r;
  return { kind: 'partial', value: r.value, domainClipped: 'both' };
}

/** The range of the density of `f` over the box `x` × `p`, with every
 *  parameter in its domain. */
function range(f: Family, x: Interval, p: Interval[]): IntervalResult {
  const top = f.top(p);
  // `[lo, hi]`, the points of the box in the support (the integers of a
  // mass, the inside of the support of a density), and whether the box
  // holds others, where the value is 0.
  let lo: number;
  let hi: number;
  if (f.discrete) {
    lo = Math.max(Math.ceil(x.lo), 0);
    hi = Math.min(Math.floor(x.hi), top);
  } else {
    lo = Math.max(x.lo, Number.MIN_VALUE);
    hi = Math.min(x.hi, top === 1 ? nextDown(1) : Number.MAX_VALUE);
  }
  if (!(lo <= hi)) return ok({ lo: 0, hi: 0 });
  const zero = x.lo !== lo || x.hi !== hi || (f.discrete && lo !== hi);
  // A pole next to an end of the support that the box reaches.
  const [poleLo, poleHi] = f.poles?.(p) ?? [false, false];
  if (poleLo && x.lo <= 0) return { kind: 'singular', at: 0 };
  if (poleHi && x.hi >= 1) return { kind: 'singular', at: 1 };
  const value = (t: number, q: readonly number[]) => kernelValue(f, t, q);
  // The value at a computed mode or maximizer `t`, widened above.
  const peak = (t: number, q: readonly number[]) =>
    widen(value(t, q).hi, modeSlack(t, p)).hi;

  let low: number;
  let high: number;
  const open = p.filter((b) => !isPoint(b)).length;
  const i = p.findIndex((b) => !isPoint(b));
  const q = p.map((b) => b.lo);
  if (open === 0) {
    const s = f.shape(q);
    if (s.u) {
      // The beta density of two shapes below 1: the smallest value at the
      // antimode, the largest at an end.
      const t = clamp(s.at, lo, hi);
      const v = value(t, q).lo;
      low = Math.max(0, v - (widen(v, modeSlack(t, p)).hi - v));
      high = Math.max(value(lo, q).hi, value(hi, q).hi);
    } else {
      low = Math.min(value(lo, q).lo, value(hi, q).lo);
      if (f.discrete) {
        // The mode is within an integer of `s.at`. Above 2^53 the integers
        // are not all doubles: the doubles next to it.
        const m = Math.floor(s.at);
        high = 0;
        for (const t of [m - 1, m, m + 1, nextDown(s.at), nextUp(s.at)])
          high = Math.max(high, value(clamp(Math.round(t), lo, hi), q).hi);
      } else if (lo === hi) high = value(lo, q).hi;
      else high = peak(clamp(s.at, lo, hi), q);
    }
  } else if (lo === hi && open === 1 && f.argmax[i] !== undefined) {
    // One point of the support (the box of a mass can hold one integer),
    // and one parameter a box in which the density is unimodal.
    const at = (t: number) => q.map((v, j) => (j === i ? t : v));
    const t = clamp(f.argmax[i]!(lo, q), p[i].lo, p[i].hi);
    low = Math.min(value(lo, at(p[i].lo)).lo, value(lo, at(p[i].hi)).lo);
    high = peak(lo, at(t));
  } else if (lo === hi && open === 1 && f.slope?.[i] !== undefined) {
    // One point of the support, and one parameter a box in which the
    // logarithm of the density is concave: the tangents over each of
    // `TANGENT_PIECES` pieces of the box, whose bound is above the maximum
    // by a term in the square of the width of a piece.
    const at = (t: number) => q.map((v, j) => (j === i ? t : v));
    const { lo: l, hi: h } = p[i];
    const ts = [l];
    for (let j = 1; j < TANGENT_PIECES; j++)
      ts.push(Math.min(h, Math.max(l, l + ((h - l) * j) / TANGENT_PIECES)));
    ts.push(h);
    const vs = ts.map((t) => value(lo, at(t)).hi);
    const slopes = ts.map((t) => f.slope![i]!(lo, at(t)));
    low = Math.min(value(lo, at(l)).lo, value(lo, at(h)).lo);
    high = 0;
    for (let j = 0; j + 1 < ts.length; j++)
      high = Math.max(
        high,
        tangentMaximum(
          { lo: ts[j], hi: ts[j + 1] },
          [vs[j], vs[j + 1]],
          [slopes[j], slopes[j + 1]],
          magnitude(...p)
        )
      );
  } else if (
    f.discrete &&
    lo < hi &&
    hi - lo < SPLIT_INTEGERS &&
    hi <= Number.MAX_SAFE_INTEGER
  ) {
    // A few integers: the range at each. Above 2^53 a double is not next
    // to its successor, and the loop would not advance.
    low = Infinity;
    high = 0;
    for (let k = lo; k <= hi; k++) {
      const v = range(f, { lo: k, hi: k }, p);
      if (!('value' in v) || v.value === undefined) return v;
      low = Math.min(low, v.value.lo);
      high = Math.max(high, v.value.hi);
    }
  } else {
    const box = { lo, hi };
    low = zero ? 0 : cornerMinimum(f, box, p);
    high = logMaximum(f, box, p);
  }
  if (zero) low = 0;
  if (f.discrete) high = Math.min(high, 1);
  high = Math.max(high, low);
  // A jump at an end of the support where the density has a limit other
  // than 0, for a parameter of the box: its value at the end is 0, the
  // value outside the support.
  const [jumpLo, jumpHi] = f.ends?.(p) ?? [false, false];
  if (!f.discrete && jumpLo && x.lo <= 0)
    return jump(0, 'left', { lo: low, hi: high });
  if (!f.discrete && jumpHi && x.hi >= 1)
    return jump(1, 'right', { lo: low, hi: high });
  // A mass over a box with other points than its integers: a jump at the
  // first integer.
  if (f.discrete && x.lo !== x.hi)
    return jump(lo, undefined, { lo: low, hi: high });
  return ok({ lo: low, hi: high });
}

/**
 * A bound on the largest value of a density over `t` in `[l, h]` whose
 * logarithm `φ` is concave in `t`, from its values (upper bounds) at the
 * ends and the terms of its derivatives there.
 *
 * Each tangent is above `φ`: `φ(t) ≤ φ(l) + φ'(l)(t − l)` for every `t`,
 * and so with a larger slope for `t ≥ l`, and with a smaller one at `h` for
 * `t ≤ h`. The bound is the largest value of the smaller of the two lines
 * over `[l, h]`, at their intersection or at an end: above the maximum by
 * a term of the order of `φ'' (h − l)²`. A slope is the sum of its terms
 * within `1e-12` of their magnitudes (the double digamma is within 6e-16 of
 * `1 + |ψ|`, measured against mpmath on 3,000 points from 1e-3 to 1e7).
 * `s`: the largest magnitude of the parameters (`kernelSlack()`).
 */
function tangentMaximum(
  t: Interval,
  values: readonly number[],
  slopes: readonly (readonly number[])[],
  s: number
): number {
  const { lo: l, hi: h } = t;
  const slope = (terms: readonly number[], up: boolean) => {
    let s = 0;
    let m = 1;
    for (const v of terms) {
      s += v;
      m += Math.abs(v);
    }
    return up ? s + 1e-12 * m : s - 1e-12 * m;
  };
  // `φ` at the ends, above: an underflowed value is at most its bound.
  const [fl, fh] = values.map((v) =>
    v === Infinity ? Infinity : nextUp(Math.log(Math.max(v, UNDERFLOW_BOUND)))
  );
  const s1 = slope(slopes[0], true);
  const s2 = slope(slopes[1], false);
  // The lines, where each is a bound; `Infinity` where it is not one.
  const line1 = (x: number) =>
    Number.isFinite(fl) && Number.isFinite(s1) ? fl + s1 * (x - l) : Infinity;
  const line2 = (x: number) =>
    Number.isFinite(fh) && Number.isFinite(s2) ? fh + s2 * (x - h) : Infinity;
  const below = (x: number) => Math.min(line1(x), line2(x));
  let b = Math.max(below(l), below(h));
  if (s1 > s2 && Number.isFinite(fl) && Number.isFinite(fh)) {
    const x = (fh - fl + s1 * l - s2 * h) / (s1 - s2);
    if (x > l && x < h) b = Math.max(b, below(x));
  }
  if (!(b < 709)) return Infinity;
  // The rounding of the lines: a few operations on terms of these sizes.
  const terms =
    Math.abs(fl) + Math.abs(fh) + (Math.abs(s1) + Math.abs(s2)) * (h - l);
  b +=
    8 * Number.EPSILON * (Math.abs(b) + (Number.isFinite(terms) ? terms : 0));
  const v = nextUp(nextUp(Math.exp(b)));
  // The kernel's value at a point of the box is within its error of the
  // exact value that the bound holds.
  if (v < UNDERFLOW_BOUND) return UNDERFLOW_BOUND;
  return widen(v, kernelSlack(v, s)).hi;
}

/** The smallest value over the box, at a corner when the density is
 *  quasi-concave in each coordinate, and 0 otherwise. */
function cornerMinimum(f: Family, x: Interval, p: Interval[]): number {
  if (!f.corners(p, isPoint(x))) return 0;
  let low = Infinity;
  const corners = 2 ** p.length;
  for (const t of [x.lo, x.hi])
    for (let c = 0; c < corners; c++) {
      const q = p.map((b, j) => ((c >> j) & 1 ? b.hi : b.lo));
      low = Math.min(low, kernelValue(f, t, q).lo);
    }
  return low;
}

/** A bound on the largest value over the box from the logarithm of the
 *  density in interval arithmetic: `Infinity` where it has none. */
function logMaximum(f: Family, x: Interval, p: Interval[]): number {
  let l: Interval;
  try {
    l = f.log(x, p);
  } catch (e) {
    if (e !== NO_VALUE) throw e;
    return Infinity;
  }
  if (!(l.hi < 709)) return Infinity;
  const v = bound(exp({ lo: l.hi, hi: l.hi })).hi;
  // The kernel's value at a point of the box is within its error of the
  // exact value that the bound encloses.
  if (v < UNDERFLOW_BOUND) return UNDERFLOW_BOUND;
  return widen(v, kernelSlack(v, magnitude(...p))).hi;
}

//
// The logarithm of a density in interval arithmetic. Each kernel rounds
// outward, so the result holds the logarithm at every point of the boxes.
//

/** The enclosure of an interval result; `NO_VALUE` when it has none. */
function bound(r: IntervalResult): Interval {
  if (r.kind === 'interval' || r.kind === 'partial') return r.value;
  if (r.kind === 'singular' && r.value !== undefined) return r.value;
  throw NO_VALUE;
}
const pt = (v: number): Interval => ({ lo: v, hi: v });
const plus = (a: Interval, b: Interval) => bound(add(a, b));
const minus = (a: Interval, b: Interval) => bound(sub(a, b));
const times = (a: Interval, b: Interval) => bound(mul(a, b));
const over = (a: Interval, b: Interval) => bound(div(a, b));
const lnOf = (a: Interval) => bound(ln(a));
const lnGamma = (a: Interval) => bound(gammaln(a));
const sum = (...terms: Interval[]) => terms.reduce(plus);

/** `ln Γ(n + 1) − ln Γ(k + 1) − ln Γ(n − k + 1)`, `ln C(n, k)`. */
const lnChoose = (n: Interval, k: Interval) =>
  minus(
    minus(lnGamma(plus(n, pt(1))), lnGamma(plus(k, pt(1)))),
    lnGamma(plus(minus(n, k), pt(1)))
  );

/** `(α − 1) ln x − x/θ − ln Γ(α) − α ln θ`, the gamma density. */
const lnGammaDensity = (x: Interval, a: Interval, t: Interval) =>
  sum(
    times(minus(a, pt(1)), lnOf(x)),
    minus(pt(0), over(x, t)),
    minus(pt(0), lnGamma(a)),
    minus(pt(0), times(a, lnOf(t)))
  );

//
// The families
//

const POISSON: Family = {
  discrete: true,
  domains: [POSITIVE],
  kernel: scalarPoisson,
  top: () => Infinity,
  shape: ([l]) => ({ at: l }),
  argmax: [(k) => k],
  corners: () => true,
  // `k ln λ − λ − ln Γ(k + 1)`
  log: (k, [l]) =>
    sum(
      times(k, lnOf(l)),
      minus(pt(0), l),
      minus(pt(0), lnGamma(plus(k, pt(1))))
    ),
};

const BINOMIAL: Family = {
  discrete: true,
  domains: [COUNT, PROBABILITY],
  kernel: scalarBinomial,
  top: ([n]) => n.hi,
  shape: ([n, q]) => ({ at: (n + 1) * q }),
  argmax: [undefined, (k, [n]) => k / n],
  corners: () => true,
  // `ln C(n, k) + k ln p + (n − k) ln(1 − p)`
  log: (k, [n, q]) =>
    sum(
      lnChoose(n, k),
      times(k, lnOf(q)),
      times(minus(n, k), lnOf(minus(pt(1), q)))
    ),
};

const NEGATIVE_BINOMIAL: Family = {
  discrete: true,
  domains: [POSITIVE, SUCCESS],
  kernel: scalarNegativeBinomial,
  top: () => Infinity,
  shape: ([n, q]) => ({ at: n > 1 ? ((n - 1) * (1 - q)) / q : 0 }),
  argmax: [undefined, (k, [n]) => n / (n + k)],
  // `ψ(n + k) − ψ(n) + ln p`
  slope: [(k, [n, q]) => [digamma(n + k), -digamma(n), Math.log(q)], undefined],
  corners: () => true,
  // `ln Γ(n + k) − ln Γ(n) − ln Γ(k + 1) + n ln p + k ln(1 − p)`
  log: (k, [n, q]) =>
    sum(
      lnGamma(plus(n, k)),
      minus(pt(0), lnGamma(n)),
      minus(pt(0), lnGamma(plus(k, pt(1)))),
      times(n, lnOf(q)),
      times(k, lnOf(minus(pt(1), q)))
    ),
};

const GAMMA: Family = {
  discrete: false,
  domains: [POSITIVE, POSITIVE],
  kernel: scalarGamma,
  top: () => Infinity,
  shape: ([a, t]) => ({ at: a > 1 ? (a - 1) * t : 0 }),
  poles: ([a]) => [a.lo < 1, false],
  ends: ([a]) => [holds(a, 1), false],
  argmax: [undefined, (x, [a]) => x / a],
  // `ln x − ψ(α) − ln θ`
  slope: [(x, [a, t]) => [Math.log(x), -digamma(a), -Math.log(t)], undefined],
  corners: () => true,
  log: (x, [a, t]) => lnGammaDensity(x, a, t),
};

const CHI_SQUARE: Family = {
  discrete: false,
  domains: [POSITIVE],
  kernel: scalarChiSquare,
  top: () => Infinity,
  shape: ([k]) => ({ at: k > 2 ? k - 2 : 0 }),
  poles: ([k]) => [k.lo < 2, false],
  ends: ([k]) => [holds(k, 2), false],
  argmax: [undefined],
  // `(ln(x/2) − ψ(k/2))/2`
  slope: [(x, [k]) => [Math.log(x) / 2, -Math.LN2 / 2, -digamma(k / 2) / 2]],
  corners: () => true,
  // The gamma density of shape `k/2` and scale 2.
  log: (x, [k]) => lnGammaDensity(x, over(k, pt(2)), pt(2)),
};

const BETA: Family = {
  discrete: false,
  domains: [POSITIVE, POSITIVE],
  kernel: scalarBeta,
  top: () => 1,
  shape: ([a, b]) =>
    a < 1 && b < 1
      ? { at: (1 - a) / (2 - a - b), u: true }
      : b < 1
        ? { at: 1 }
        : a < 1 || a + b === 2
          ? { at: 0 }
          : { at: (a - 1) / (a + b - 2) },
  poles: ([a, b]) => [a.lo < 1, b.lo < 1],
  ends: ([a, b]) => [holds(a, 1), holds(b, 1)],
  argmax: [undefined, undefined],
  // `ln x + ψ(a + b) − ψ(a)` and `ln(1 − x) + ψ(a + b) − ψ(b)`
  slope: [
    (x, [a, b]) => [Math.log(x), digamma(a + b), -digamma(a)],
    (x, [a, b]) => [Math.log1p(-x), digamma(a + b), -digamma(b)],
  ],
  // Not in the point when the density can be U shaped.
  corners: ([a, b], pointX) => pointX || !(a.lo < 1 && b.lo < 1),
  // `(a − 1) ln x + (b − 1) ln(1 − x) + ln Γ(a + b) − ln Γ(a) − ln Γ(b)`
  log: (x, [a, b]) =>
    sum(
      times(minus(a, pt(1)), lnOf(x)),
      times(minus(b, pt(1)), lnOf(minus(pt(1), x))),
      lnGamma(plus(a, b)),
      minus(pt(0), lnGamma(a)),
      minus(pt(0), lnGamma(b))
    ),
};

const F_RATIO: Family = {
  discrete: false,
  domains: [POSITIVE, POSITIVE],
  kernel: scalarFRatio,
  top: () => Infinity,
  shape: ([d1, d2]) => ({ at: d1 > 2 ? ((d1 - 2) / d1) * (d2 / (d2 + 2)) : 0 }),
  poles: ([d1]) => [d1.lo < 2, false],
  ends: ([d1]) => [holds(d1, 2), false],
  argmax: [undefined, undefined],
  // Not shown in the degrees of freedom.
  corners: (p) => p.every(isPoint),
  // `ln Γ((d1 + d2)/2) − ln Γ(d1/2) − ln Γ(d2/2) + (d1/2) ln d1
  //  + (d2/2) ln d2 + (d1/2 − 1) ln x − ((d1 + d2)/2) ln(d2 + d1 x)`
  log: (x, [d1, d2]) => {
    const h1 = over(d1, pt(2));
    const h2 = over(d2, pt(2));
    const h = plus(h1, h2);
    return sum(
      lnGamma(h),
      minus(pt(0), lnGamma(h1)),
      minus(pt(0), lnGamma(h2)),
      times(h1, lnOf(d1)),
      times(h2, lnOf(d2)),
      times(minus(h1, pt(1)), lnOf(x)),
      minus(pt(0), times(h, lnOf(plus(d2, times(d1, x)))))
    );
  },
};

// Each kernel takes the point, then the parameters of the constructor, as
// the rows of `compilation/ir/operators.ts`, and keeps the marks of a
// jump or a clipped domain of an operand (`liftJump`).
export const poissonMass = liftJump(
  (k: Interval | IntervalResult, l: Interval | IntervalResult) =>
    density(POISSON, k, l)
);
export const binomialMass = liftJump(
  (
    k: Interval | IntervalResult,
    n: Interval | IntervalResult,
    q: Interval | IntervalResult
  ) => density(BINOMIAL, k, n, q)
);
export const negativeBinomialMass = liftJump(
  (
    k: Interval | IntervalResult,
    n: Interval | IntervalResult,
    q: Interval | IntervalResult
  ) => density(NEGATIVE_BINOMIAL, k, n, q)
);
export const chiSquareDensity = liftJump(
  (x: Interval | IntervalResult, k: Interval | IntervalResult) =>
    density(CHI_SQUARE, x, k)
);
export const gammaDensity = liftJump(
  (
    x: Interval | IntervalResult,
    a: Interval | IntervalResult,
    t: Interval | IntervalResult
  ) => density(GAMMA, x, a, t)
);
export const betaDensity = liftJump(
  (
    x: Interval | IntervalResult,
    a: Interval | IntervalResult,
    b: Interval | IntervalResult
  ) => density(BETA, x, a, b)
);
export const fRatioDensity = liftJump(
  (
    x: Interval | IntervalResult,
    d1: Interval | IntervalResult,
    d2: Interval | IntervalResult
  ) => density(F_RATIO, x, d1, d2)
);
