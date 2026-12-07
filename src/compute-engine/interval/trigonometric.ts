/**
 * Trigonometric interval functions
 *
 * @module interval/trigonometric
 */

import type { Interval, IntervalResult } from './types.js';
import {
  ok,
  containsExtremum,
  extremumWithin,
  containsZero,
  unwrapOrPropagate,
  liftJump,
  jump,
} from './util.js';
import { divUnrounded } from './arithmetic.js';
import { productError } from '../numerics/interval-arithmetic.js';
import {
  outward,
  outwardUnlessExact,
  eitherExact,
  exactAtOrigin,
  exactAtPoint,
  exactInRange,
} from './rounding.js';
import {
  fresnelS as scalarFresnelS,
  fresnelC as scalarFresnelC,
} from '../numerics/special-functions.js';
import {
  isMachineTrigPole,
  nextDown,
  nextUp,
  TRIG_POLE_ARGUMENT_CAP,
} from '../numerics/numeric.js';

const TWO_PI = 2 * Math.PI;
const PI = Math.PI;
const HALF_PI = Math.PI / 2;
const THREE_HALF_PI = (3 * Math.PI) / 2;

/**
 * Sine of an interval.
 *
 * Sin is bounded [-1, 1] and periodic with extrema at pi/2 + n*pi.
 */
function sinRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  // Wide interval spans full range
  if (xVal.hi - xVal.lo >= TWO_PI) {
    return ok({ lo: -1, hi: 1 });
  }

  // Endpoint values
  const sinLo = Math.sin(xVal.lo);
  const sinHi = Math.sin(xVal.hi);
  let lo = Math.min(sinLo, sinHi);
  let hi = Math.max(sinLo, sinHi);

  // Check for maximum at pi/2 + 2n*pi
  if (containsExtremum(xVal, HALF_PI, TWO_PI)) {
    hi = 1;
  }
  // Check for minimum at 3*pi/2 + 2n*pi
  if (containsExtremum(xVal, THREE_HALF_PI, TWO_PI)) {
    lo = -1;
  }

  return ok({ lo, hi });
}

/**
 * Cosine of an interval.
 *
 * Cos is bounded [-1, 1] and periodic with extrema at n*pi.
 */
function cosRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  // Wide interval spans full range
  if (xVal.hi - xVal.lo >= TWO_PI) {
    return ok({ lo: -1, hi: 1 });
  }

  // Endpoint values
  const cosLo = Math.cos(xVal.lo);
  const cosHi = Math.cos(xVal.hi);
  let lo = Math.min(cosLo, cosHi);
  let hi = Math.max(cosLo, cosHi);

  // Check for maximum at 2n*pi (including 0)
  if (containsExtremum(xVal, 0, TWO_PI)) {
    hi = 1;
  }
  // Check for minimum at pi + 2n*pi
  if (containsExtremum(xVal, PI, TWO_PI)) {
    lo = -1;
  }

  return ok({ lo, hi });
}

/**
 * Whether the pole search (`extremumWithin`) can decide for `x`. Above
 * `TRIG_POLE_ARGUMENT_CAP` (2⁴⁰) the doubles are spaced more widely than the
 * tolerance of the search, and `extremum + n·period` rounds to the argument
 * itself, so every huge point answered `singular` (`tan(10²²)`) where the
 * interpreter's rule, capped at the same magnitude, answers the finite
 * value. A point there is decided by `machinePole` from its value; a wider
 * interval keeps the search, which is conservative.
 */
function poleSearchApplies(x: Interval): boolean {
  return x.lo !== x.hi || Math.abs(x.lo) < TRIG_POLE_ARGUMENT_CAP;
}

/**
 * The pole of `tan`, `cot`, `sec` or `csc` when an endpoint of the argument
 * `x` is within its own rounding error of one, the rule the interpreter and
 * compiled JavaScript apply (`isMachineTrigPole`, `numerics/numeric.ts`):
 * `lo` and `hi` are the values at `x.lo` and `x.hi`, and the pole is at
 * `extremum + n·period`. `undefined` when neither endpoint is a pole. The
 * location is the pole nearest the endpoint that is a pole, clamped into the
 * interval: consumers subdivide along it, and the pole itself may lie just
 * outside the interval, within the endpoint's rounding error.
 *
 * The pole search of the kernels finds a pole that lies inside the interval,
 * which for a point interval is only the double nearest the pole. A point
 * at `π/2 + 10⁻¹⁵` answered a finite enclosure near `−9.5·10¹⁴` where the
 * interpreter answers `~oo`, and a plot drew a wild segment there. The
 * enclosure of a real point `x` is finite, but a double argument stands for
 * a rounded real, and the three routes must answer the same pole at the same
 * argument.
 */
function machinePole(
  x: Interval,
  lo: number,
  hi: number,
  extremum: number,
  period: number
): IntervalResult | undefined {
  const atLo = isMachineTrigPole(lo, x.lo);
  if (!atLo && !isMachineTrigPole(hi, x.hi)) return undefined;
  const endpoint = atLo ? x.lo : x.hi;
  const n = Math.round((endpoint - extremum) / period);
  const pole = extremum + n * period;
  return { kind: 'singular', at: Math.min(Math.max(pole, x.lo), x.hi) };
}

/**
 * The double nearest to `π − Math.PI`. `Math.PI` is below π, and
 * `Math.PI + PI_LO` represents π with an error below `1.3·10⁻³²`.
 */
const PI_LO = 1.2246467991473532e-16;

/**
 * The sign of `x − m·π` for the REAL number π, where `m` is an integer or
 * an integer plus one half (the poles of `tan` and `sec` are at
 * `(n + ½)·π`, those of `cot` and `csc` at `n·π`), or `undefined` when the
 * computation below cannot decide it.
 *
 * No pole other than 0 is a double, so an endpoint is never exactly at one,
 * but it can be within an ulp of one on either side: `Math.PI / 2` is BELOW
 * `π/2`, so `tan` is finite (about `1.6·10¹⁶`) at that endpoint, while the
 * next double up is above `π/2`. Which side the endpoint is on decides the
 * answer of the kernel, so it is decided with `m·π` in double-double
 * arithmetic: `m·Math.PI = h + l` exactly (TwoProduct), and
 * `m·(π − Math.PI) ≈ m·PI_LO`. Near the pole `x − h` is exact (the two are
 * within a factor of 2), and the two remaining subtractions and the error of
 * `PI_LO` are bounded; the sign is answered only when the difference is
 * larger than that bound.
 */
function compareWithPiMultiple(x: number, m: number): -1 | 0 | 1 | undefined {
  if (!Number.isFinite(x)) return x > 0 ? 1 : x < 0 ? -1 : undefined;
  if (m === 0) return x > 0 ? 1 : x < 0 ? -1 : 0;
  const h = m * Math.PI;
  const l = productError(m, Math.PI, h);
  const t = m * PI_LO;
  const d1 = x - h;
  // Far from the pole the rounded difference decides.
  if (Math.abs(d1) > 4 * (Math.abs(l) + Math.abs(t))) return d1 > 0 ? 1 : -1;
  const d = d1 - l - t;
  const bound =
    Math.abs(m) * 4e-32 + 4.5e-16 * (Math.abs(d1) + Math.abs(l) + Math.abs(t));
  if (Math.abs(d) <= bound) return undefined;
  return d > 0 ? 1 : -1;
}

/**
 * Where the pole found by the pole search lies relative to the interval
 * `x`: `'lo'` when it is at or below the lower endpoint (and the next pole
 * is above the upper one), `'hi'` when it is at or above the upper endpoint
 * (and the previous pole is below the lower one), and `undefined` when the
 * pole is inside `x` or the side cannot be decided.
 *
 * `at` is the location the search answered, a double near the pole, and
 * `extremum` is the first pole of the family (`π/2` for `tan` and `sec`, 0
 * for `cot` and `csc`); the poles are `π` apart.
 *
 * A POINT interval answers `undefined`, so the kernel answers `singular`:
 * a point near a pole is a pole by the machine rule that the interpreter
 * and compiled JavaScript apply (`machinePole`), and the point at the exact
 * pole 0 (`cot(0)`, `csc(0)`) is the pole `~oo` of the interpreter. The
 * compiled `interval-js` code answers `singular` wherever the interpreter
 * answers that pole
 * (`test/compute-engine/compilation/numerics/compile-trig-poles.test.ts`).
 */
function poleSide(
  x: Interval,
  at: number,
  extremum: number
): 'lo' | 'hi' | undefined {
  if (x.lo === x.hi) return undefined;
  const m = Math.round((at - extremum) / PI) + (extremum === 0 ? 0 : 0.5);
  const sLo = compareWithPiMultiple(x.lo, m);
  const sHi = compareWithPiMultiple(x.hi, m);
  if (sLo === undefined || sHi === undefined) return undefined;
  if (sLo >= 0)
    return compareWithPiMultiple(x.hi, m + 1) === -1 ? 'lo' : undefined;
  if (sHi <= 0)
    return compareWithPiMultiple(x.lo, m - 1) === 1 ? 'hi' : undefined;
  return undefined;
}

/**
 * The half-line beside a pole at an endpoint, as a `partial` result: from
 * the finite value `v` to `+∞` when the function tends to `+∞` at the pole
 * (`toward` is `1`), from `−∞` to `v` otherwise.
 */
function halfLine(v: number, toward: -1 | 1): IntervalResult {
  return toward > 0
    ? { kind: 'partial', value: { lo: v, hi: Infinity }, domainClipped: 'hi' }
    : {
        kind: 'partial',
        value: { lo: -Infinity, hi: v },
        domainClipped: 'lo',
      };
}

/**
 * The answer of `tan`, `cot`, `sec` or `csc` over an interval `x` whose
 * pole search found a pole at `at`.
 *
 * - A pole inside `x`, one whose side is not decided, or a point interval
 *   (see `poleSide`): `singular` with no value, located at `at`.
 * - A pole at an endpoint: the function is continuous on the rest of `x`
 *   and unbounded beside the pole, so the answer is the half-line from the
 *   value at the other endpoint (`edge`, which also folds in the extremum of
 *   the branch that `x` holds, for `sec` and `csc`) to the infinity the
 *   function tends to at the pole (`toward`). When the other endpoint is
 *   itself a pole by the machine rule, the answer stays `singular`.
 *
 * `edge(e, side)` gives the finite end of the half-line from the value at
 * the endpoint `e` that is not the pole, and the direction of the infinity.
 */
function poleAnswer(
  x: Interval,
  at: number,
  extremum: number,
  edge: (
    e: number,
    side: 'lo' | 'hi'
  ) => { v: number; toward: -1 | 1 } | undefined
): IntervalResult {
  const side = poleSide(x, at, extremum);
  if (side !== undefined) {
    const r = edge(side === 'hi' ? x.lo : x.hi, side);
    if (r !== undefined) return halfLine(r.v, r.toward);
  }
  return { kind: 'singular', at };
}

/**
 * Tangent of an interval.
 *
 * Has singularities at pi/2 + n*pi. Within a single branch,
 * tan is monotonically increasing.
 */
function tanRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  // Case 1: Interval spans a full period - certainly crosses a singularity
  if (xVal.hi - xVal.lo >= PI) {
    return { kind: 'singular' };
  }

  // Case 2: Check if interval contains a pole at pi/2 + n*pi (the location
  // is a refinement hint)
  const poleAt = poleSearchApplies(xVal)
    ? extremumWithin(xVal, HALF_PI, PI)
    : undefined;
  // `tan` increases on a branch: it tends to `+∞` at a pole above the
  // interval and to `−∞` at a pole below it.
  if (poleAt !== undefined)
    return poleAnswer(xVal, poleAt, HALF_PI, (e, side) => {
      const v = Math.tan(e);
      if (isMachineTrigPole(v, e)) return undefined;
      return { v, toward: side === 'hi' ? 1 : -1 };
    });

  // Case 3: Safe interval - tan is monotonic on this branch
  const tanLo = Math.tan(xVal.lo);
  const tanHi = Math.tan(xVal.hi);

  // Sanity check: if results have opposite signs with large magnitude,
  // we may have crossed a branch due to floating-point error
  if ((tanLo > 1e10 && tanHi < -1e10) || (tanLo < -1e10 && tanHi > 1e10)) {
    return { kind: 'singular' };
  }

  return (
    machinePole(xVal, tanLo, tanHi, HALF_PI, PI) ?? ok({ lo: tanLo, hi: tanHi })
  );
}

/**
 * Cotangent of an interval.
 *
 * cot(x) = cos(x)/sin(x), has singularities at n*pi.
 */
function cotRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  // Check for poles at n*pi
  if (xVal.hi - xVal.lo >= PI) {
    return { kind: 'singular' };
  }

  const poleAt = poleSearchApplies(xVal)
    ? extremumWithin(xVal, 0, PI)
    : undefined;
  // `cot` decreases on a branch: it tends to `+∞` at a pole below the
  // interval and to `−∞` at a pole above it.
  if (poleAt !== undefined)
    return poleAnswer(xVal, poleAt, 0, (e, side) => {
      const v = 1 / Math.tan(e);
      if (isMachineTrigPole(v, e)) return undefined;
      return { v, toward: side === 'lo' ? 1 : -1 };
    });

  // Safe interval - cot is monotonically decreasing within a branch
  const cotLo = 1 / Math.tan(xVal.lo);
  const cotHi = 1 / Math.tan(xVal.hi);

  // Note: cot is decreasing, so bounds are swapped
  return (
    machinePole(xVal, cotLo, cotHi, 0, PI) ??
    ok({ lo: Math.min(cotLo, cotHi), hi: Math.max(cotLo, cotHi) })
  );
}

/**
 * Secant of an interval.
 *
 * sec(x) = 1/cos(x), has singularities at pi/2 + n*pi.
 */
function secRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  // Check for poles
  if (xVal.hi - xVal.lo >= PI) {
    return { kind: 'singular' };
  }

  const poleAt = poleSearchApplies(xVal)
    ? extremumWithin(xVal, HALF_PI, PI)
    : undefined;
  // `sec` has one sign between two poles, the sign of its value at the
  // other endpoint, and tends to the infinity of that sign at the pole. Its
  // value nearest 0 on the branch is `±1`, at the extremum `n·π` when the
  // interval holds it.
  if (poleAt !== undefined)
    return poleAnswer(xVal, poleAt, HALF_PI, (e) => {
      const v = 1 / Math.cos(e);
      if (isMachineTrigPole(v, e)) return undefined;
      if (v > 0)
        return {
          v: containsExtremum(xVal, 0, TWO_PI) ? Math.min(v, 1) : v,
          toward: 1,
        };
      return {
        v: containsExtremum(xVal, PI, TWO_PI) ? Math.max(v, -1) : v,
        toward: -1,
      };
    });

  const secLo = 1 / Math.cos(xVal.lo);
  const secHi = 1 / Math.cos(xVal.hi);
  const pole = machinePole(xVal, secLo, secHi, HALF_PI, PI);
  if (pole !== undefined) return pole;

  let lo = Math.min(secLo, secHi);
  let hi = Math.max(secLo, secHi);

  // Check for extrema at 2n*pi (sec = 1) and (2n+1)*pi (sec = -1)
  if (containsExtremum(xVal, 0, TWO_PI)) {
    lo = Math.min(lo, 1);
    hi = Math.max(hi, 1);
  }
  if (containsExtremum(xVal, PI, TWO_PI)) {
    lo = Math.min(lo, -1);
    hi = Math.max(hi, -1);
  }

  return ok({ lo, hi });
}

/**
 * Cosecant of an interval.
 *
 * csc(x) = 1/sin(x), has singularities at n*pi.
 */
function cscRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  if (xVal.hi - xVal.lo >= PI) {
    return { kind: 'singular' };
  }

  const poleAt = poleSearchApplies(xVal)
    ? extremumWithin(xVal, 0, PI)
    : undefined;
  // `csc` has one sign between two poles, as `sec` does (see `secRaw`); its
  // value nearest 0 on the branch is `±1`, at the extremum `π/2 + n·π`.
  if (poleAt !== undefined)
    return poleAnswer(xVal, poleAt, 0, (e) => {
      const v = 1 / Math.sin(e);
      if (isMachineTrigPole(v, e)) return undefined;
      if (v > 0)
        return {
          v: containsExtremum(xVal, HALF_PI, TWO_PI) ? Math.min(v, 1) : v,
          toward: 1,
        };
      return {
        v: containsExtremum(xVal, THREE_HALF_PI, TWO_PI) ? Math.max(v, -1) : v,
        toward: -1,
      };
    });

  const cscLo = 1 / Math.sin(xVal.lo);
  const cscHi = 1 / Math.sin(xVal.hi);
  const pole = machinePole(xVal, cscLo, cscHi, 0, PI);
  if (pole !== undefined) return pole;

  let lo = Math.min(cscLo, cscHi);
  let hi = Math.max(cscLo, cscHi);

  // Check for extrema at pi/2 + 2n*pi (csc = 1) and 3pi/2 + 2n*pi (csc = -1)
  if (containsExtremum(xVal, HALF_PI, TWO_PI)) {
    lo = Math.min(lo, 1);
    hi = Math.max(hi, 1);
  }
  if (containsExtremum(xVal, THREE_HALF_PI, TWO_PI)) {
    lo = Math.min(lo, -1);
    hi = Math.max(hi, -1);
  }

  return ok({ lo, hi });
}

/**
 * Arc sine (inverse sine).
 *
 * Domain: [-1, 1], Range: [-pi/2, pi/2]
 */
function asinRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  // Entirely outside domain
  if (xVal.lo > 1 || xVal.hi < -1) {
    return { kind: 'empty' };
  }

  // Clip to domain if needed
  if (xVal.lo < -1 || xVal.hi > 1) {
    const clippedLo = Math.max(xVal.lo, -1);
    const clippedHi = Math.min(xVal.hi, 1);
    return {
      kind: 'partial',
      value: { lo: Math.asin(clippedLo), hi: Math.asin(clippedHi) },
      domainClipped:
        xVal.lo < -1 && xVal.hi > 1 ? 'both' : xVal.lo < -1 ? 'lo' : 'hi',
    };
  }

  // Within domain - asin is monotonically increasing
  return ok({ lo: Math.asin(xVal.lo), hi: Math.asin(xVal.hi) });
}

/**
 * Arc cosine (inverse cosine).
 *
 * Domain: [-1, 1], Range: [0, pi]
 */
function acosRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  if (xVal.lo > 1 || xVal.hi < -1) {
    return { kind: 'empty' };
  }

  if (xVal.lo < -1 || xVal.hi > 1) {
    const clippedLo = Math.max(xVal.lo, -1);
    const clippedHi = Math.min(xVal.hi, 1);
    // acos is monotonically decreasing, so bounds swap
    return {
      kind: 'partial',
      value: { lo: Math.acos(clippedHi), hi: Math.acos(clippedLo) },
      domainClipped:
        xVal.lo < -1 && xVal.hi > 1 ? 'both' : xVal.lo < -1 ? 'lo' : 'hi',
    };
  }

  // acos is monotonically decreasing
  return ok({ lo: Math.acos(xVal.hi), hi: Math.acos(xVal.lo) });
}

/**
 * Arc tangent (inverse tangent).
 *
 * Domain: all reals, Range: (-pi/2, pi/2)
 * Monotonically increasing.
 */
function atanRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  return ok({ lo: Math.atan(xVal.lo), hi: Math.atan(xVal.hi) });
}

/**
 * Two-argument arc tangent.
 *
 * atan2(y, x) gives the angle of the point (x, y).
 * Handles all quadrants correctly.
 */
function atan2Raw(
  y: Interval | IntervalResult,
  x: Interval | IntervalResult
): IntervalResult {
  const unwrapped = unwrapOrPropagate(y, x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [yVal, xVal] = unwrapped;

  // An interval is a set of REAL numbers, and +0 and −0 are the same real
  // number, so an endpoint of −0 stands for the same point of the plane as
  // an endpoint of +0. IEEE gives the two zeros different angles —
  // `Math.atan2(-0, -1)` is −π where `Math.atan2(0, -1)` is +π, and
  // `Math.atan2(0, -0)` is π where `Math.atan2(0, 0)` is 0 — so reading the
  // endpoints as they come would make the answer depend on which zero an
  // operand happens to hold. Every zero endpoint is therefore made positive
  // below, which picks the PRINCIPAL angle: the argument of a negative real
  // is +π (the range of the principal argument is (−π, π]) and the argument
  // at the origin is 0.
  const yLo = yVal.lo === 0 ? 0 : yVal.lo;
  const yHi = yVal.hi === 0 ? 0 : yVal.hi;
  const xLo = xVal.lo === 0 ? 0 : xVal.lo;
  const xHi = xVal.hi === 0 ? 0 : xVal.hi;

  // If both intervals are point intervals, use standard atan2
  if (yLo === yHi && xLo === xHi) {
    const result = Math.atan2(yLo, xLo);
    return ok({ lo: result, hi: result });
  }

  // Conservative approach: evaluate at corners and extrema
  const angles: number[] = [];

  // Corner points
  angles.push(Math.atan2(yLo, xLo));
  angles.push(Math.atan2(yLo, xHi));
  angles.push(Math.atan2(yHi, xLo));
  angles.push(Math.atan2(yHi, xHi));

  // The angle is discontinuous on the branch cut — the closed negative
  // x-axis, the points with y = 0 and x ≤ 0 — and the three tests below are
  // the three ways a box can meet the cut on a side the function does not
  // extend across. Each is reported as every jump is (the item-239
  // contract): `singular` WITH an enclosure, which bounds every value the
  // function takes on the box, so a consumer that only needs a bound — an
  // implicit-curve sign test, a range estimate — can use it and keep
  // refining, while a consumer that draws the curve still sees the break. A
  // plain bounded `interval` on the cut let an implicit-curve classifier
  // read the sign change of `atan2(y, x) − 3` across the cut as a crossing
  // (Tycho item 255). Every enclosure written here is spelled from the
  // DOUBLE `Math.PI`, which is below the real π that the angle attains on
  // the cut, so a written endpoint is stepped one ulp outward at the point
  // it is written and the hull encloses the value even before the outward
  // decorator sees it.

  // The cut crossed in y: the box has some x < 0 and its y range reaches 0
  // from below. The angle jumps there from +π, the value at y = 0, to −π,
  // the limit from y < 0. `at` is the location of the jump in the FIRST
  // operand's coordinate, y = 0, and `continuity: 'right'` says that the
  // value at the cut belongs to the upper side. A box that only touches
  // y = 0 from above with x < 0 throughout is continuous there, because the
  // angle runs up to π, and it takes the corner evaluation below.
  if (xLo < 0 && yLo < 0 && yHi >= 0)
    return jump(0, 'right', { lo: nextDown(-PI), hi: nextUp(PI) });

  // The cut crossed in x: the box sits on y = 0, or on y = 0 and the strip
  // above it, and its x range reaches both sides of zero. Along y = 0 the
  // angle is π for x < 0 and 0 for x ≥ 0, so it jumps at x = 0 — a jump in
  // the SECOND operand's coordinate, which `atOperand: 1` reports. The value
  // at the jump is `Math.atan2(0, 0)`, which is 0, the limit from x > 0,
  // hence `continuity: 'right'`. Every point of the box has y ≥ 0, so its
  // angle is in [0, π], and both ends are attained on y = 0 (0 at x > 0 and
  // π at x < 0), which makes that interval the exact range.
  if (yLo === 0 && xLo < 0 && xHi >= 0)
    return jump(0, 'right', { lo: 0, hi: nextUp(PI) }, 1);

  // The box is a segment of the line x = 0 that reaches the origin: the
  // angle is +π/2 above the origin, −π/2 below it and 0 at the origin
  // itself, so it takes two or three values and nothing in between. The jump
  // is at y = 0, in the first operand's coordinate. No side is reported,
  // because the value at the origin is neither the limit from above nor the
  // limit from below.
  if (xLo === 0 && xHi === 0 && yLo <= 0 && yHi >= 0)
    return jump(0, undefined, {
      lo: yLo < 0 ? nextDown(-HALF_PI) : 0,
      hi: yHi > 0 ? nextUp(HALF_PI) : 0,
    });

  return ok({ lo: Math.min(...angles), hi: Math.max(...angles) });
}

/**
 * Hyperbolic sine.
 *
 * Domain: all reals, monotonically increasing.
 */
function sinhRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  return ok({ lo: Math.sinh(xVal.lo), hi: Math.sinh(xVal.hi) });
}

/**
 * Hyperbolic cosine.
 *
 * Domain: all reals, minimum at x=0.
 */
function coshRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  if (xVal.lo >= 0) {
    return ok({ lo: Math.cosh(xVal.lo), hi: Math.cosh(xVal.hi) });
  } else if (xVal.hi <= 0) {
    return ok({ lo: Math.cosh(xVal.hi), hi: Math.cosh(xVal.lo) });
  } else {
    // Contains zero - minimum is cosh(0) = 1
    return ok({
      lo: 1,
      hi: Math.max(Math.cosh(xVal.lo), Math.cosh(xVal.hi)),
    });
  }
}

/**
 * Hyperbolic tangent.
 *
 * Domain: all reals, Range: (-1, 1), monotonically increasing.
 */
function tanhRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  return ok({ lo: Math.tanh(xVal.lo), hi: Math.tanh(xVal.hi) });
}

/**
 * Inverse hyperbolic sine.
 *
 * Domain: all reals, monotonically increasing.
 */
function asinhRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  return ok({ lo: Math.asinh(xVal.lo), hi: Math.asinh(xVal.hi) });
}

/**
 * Inverse hyperbolic cosine.
 *
 * Domain: [1, +Infinity)
 */
function acoshRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  if (xVal.hi < 1) {
    return { kind: 'empty' };
  }

  if (xVal.lo < 1) {
    return {
      kind: 'partial',
      value: { lo: 0, hi: Math.acosh(xVal.hi) },
      domainClipped: 'lo',
    };
  }

  return ok({ lo: Math.acosh(xVal.lo), hi: Math.acosh(xVal.hi) });
}

/**
 * Inverse hyperbolic tangent.
 *
 * Domain: (-1, 1)
 */
function atanhRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  if (xVal.lo >= 1 || xVal.hi <= -1) {
    return { kind: 'empty' };
  }

  if (xVal.lo <= -1 || xVal.hi >= 1) {
    // `atanh` tends to `±∞` at `±1`, so a domain boundary inside the
    // interval or at an endpoint gives an infinite bound on that side. The
    // previous form clipped the argument to `±(1 − ε)` and answered the
    // finite bound `±18.37`, which excludes the values of `atanh` between
    // `1 − ε` and 1. The point `[1, 1]` answered `empty` above: an infinite
    // singleton encloses no real number.
    return {
      kind: 'partial',
      value: {
        lo: xVal.lo <= -1 ? -Infinity : Math.atanh(xVal.lo),
        hi: xVal.hi >= 1 ? Infinity : Math.atanh(xVal.hi),
      },
      domainClipped:
        xVal.lo <= -1 && xVal.hi >= 1 ? 'both' : xVal.lo <= -1 ? 'lo' : 'hi',
    };
  }

  return ok({ lo: Math.atanh(xVal.lo), hi: Math.atanh(xVal.hi) });
}

/**
 * Inverse cotangent (interval).
 *
 * Uses the continuous (0, π) convention that matches the interpreter
 * (`Arccot(-2) = 2.678`, `Arccot(0) = π/2`): acot(x) = π/2 − atan(x). This is
 * monotone DECREASING and continuous over ALL reals — there is NO singularity
 * at 0 (unlike the `atan(1/x)` form, which is on (−π/2, π/2)\{0} and jumps at
 * 0). Because it is decreasing, the endpoints swap.
 */
function acotRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  return ok({
    lo: HALF_PI - Math.atan(xVal.hi),
    hi: HALF_PI - Math.atan(xVal.lo),
  });
}

/**
 * Inverse cosecant: acsc(x) = asin(1/x).
 *
 * Domain: |x| >= 1. Has a singularity at x = 0.
 */
function acscRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  if (containsZero(xVal)) {
    return { kind: 'singular', at: 0 };
  }
  return asinRaw(divUnrounded(ok({ lo: 1, hi: 1 }), ok(xVal)));
}

/**
 * Inverse secant: asec(x) = acos(1/x).
 *
 * Domain: |x| >= 1. Has a singularity at x = 0.
 */
function asecRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  if (containsZero(xVal)) {
    return { kind: 'singular', at: 0 };
  }
  return acosRaw(divUnrounded(ok({ lo: 1, hi: 1 }), ok(xVal)));
}

/**
 * True when the pole at 0 of `coth`, `csch`, `acoth`, `acsch` or `asech` is
 * inside `x` or `x` is the point 0: the kernel then answers `singular`.
 * When 0 is only an endpoint, the function is continuous on the rest of `x`
 * and the kernel answers the half-line beside the pole.
 */
function poleAtZeroInside(x: Interval): boolean {
  return (x.lo < 0 && x.hi > 0) || (x.lo === 0 && x.hi === 0);
}

/**
 * Hyperbolic cotangent: coth(x) = cosh(x)/sinh(x).
 *
 * Has a singularity at x = 0. `coth` decreases on each side of 0 and tends
 * to `+∞` at `0⁺` and to `−∞` at `0⁻`, so an interval with 0 at one
 * endpoint gives the half-line from the value at the other endpoint:
 * `coth([0, 1])` is `[coth(1), +∞]`.
 */
function cothRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  if (poleAtZeroInside(xVal)) {
    return { kind: 'singular', at: 0 };
  }
  // `Math.tanh` and the division each round, and the export takes one
  // outward step: one more step here covers the second rounding.
  if (xVal.lo === 0) return halfLine(nextDown(1 / Math.tanh(xVal.hi)), 1);
  if (xVal.hi === 0) return halfLine(nextUp(1 / Math.tanh(xVal.lo)), -1);
  return divUnrounded(coshRaw(xVal), sinhRaw(xVal));
}

/**
 * Hyperbolic cosecant: csch(x) = 1/sinh(x).
 *
 * Has a singularity at x = 0. With 0 at one endpoint of `x`, the division
 * gives the half-line beside the pole: `csch([0, 1])` is `[csch(1), +∞]`.
 */
function cschRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  if (poleAtZeroInside(xVal)) {
    return { kind: 'singular', at: 0 };
  }
  return divUnrounded(ok({ lo: 1, hi: 1 }), sinhRaw(xVal));
}

/**
 * Hyperbolic secant: sech(x) = 1/cosh(x).
 *
 * Always valid since cosh(x) >= 1.
 */
function sechRaw(x: Interval | IntervalResult): IntervalResult {
  return divUnrounded(ok({ lo: 1, hi: 1 }), coshRaw(x));
}

/**
 * Inverse hyperbolic cotangent: acoth(x) = atanh(1/x).
 *
 * Domain: |x| > 1. Has a singularity at x = 0. With 0 at one endpoint of
 * `x`, `1/x` is a half-line and the answer is `atanh` of that half-line:
 * `acoth([0, 2])` is `[acoth(2), +∞]`. When `1/x` overflows to `+∞` (an
 * endpoint below `1/Number.MAX_VALUE`), `atanh` answers `empty`, which is
 * right: such an `x` holds no point with `|x| > 1`.
 */
function acothRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  if (poleAtZeroInside(xVal)) {
    return { kind: 'singular', at: 0 };
  }
  return atanhRaw(divUnrounded(ok({ lo: 1, hi: 1 }), ok(xVal)));
}

/**
 * A lower bound of `f(1/e)`, with `f` `Math.asinh` or `Math.acosh` and
 * `e > 0`, that does not form `1/e`: for `e` below `1/Number.MAX_VALUE`
 * the division overflows to `+∞`, and `f(+∞)` is `+∞`, where the true
 * value is about 714. For `y = 1/e ≥ 2^26`, `asinh(y)` and `acosh(y)` are
 * `ln(2y) = ln 2 − ln e` within `1/(4y²)`, far below one unit in the last
 * place of the value; two steps down cover that term and the roundings of
 * the logarithm and the subtraction. On the other branch, one step down
 * covers the rounding of the division, and the export takes another.
 */
function inverseHyperbolicOfReciprocal(
  e: number,
  f: (y: number) => number
): number {
  if (e > 2 ** -26) return nextDown(f(1 / e));
  return nextDown(nextDown(Math.LN2 - Math.log(e)));
}

/**
 * Inverse hyperbolic cosecant: acsch(x) = asinh(1/x).
 *
 * Domain: x != 0. With 0 at one endpoint of `x`, the answer is the
 * half-line beside the pole: `acsch([0, 1])` is `[asinh(1), +∞]`, and
 * `acsch` is odd. The finite end is computed without forming `1/x`
 * (`inverseHyperbolicOfReciprocal()`).
 */
function acschRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  if (poleAtZeroInside(xVal)) {
    return { kind: 'singular', at: 0 };
  }
  if (xVal.lo === 0)
    return halfLine(inverseHyperbolicOfReciprocal(xVal.hi, Math.asinh), 1);
  if (xVal.hi === 0)
    return halfLine(-inverseHyperbolicOfReciprocal(-xVal.lo, Math.asinh), -1);
  return asinhRaw(divUnrounded(ok({ lo: 1, hi: 1 }), ok(xVal)));
}

/**
 * Inverse hyperbolic secant: asech(x) = acosh(1/x).
 *
 * Domain: (0, 1]. Has a singularity at x = 0. With 0 as the lower endpoint
 * of `x`, the answer is the half-line beside the pole: `asech` decreases
 * from `+∞` at `0⁺` to 0 at 1, so `asech([0, b])` is `[asech(b), +∞]` for
 * `b < 1` and `[0, +∞]` for `b ≥ 1`. The finite end is computed without
 * forming `1/x` (`inverseHyperbolicOfReciprocal()`). With 0 as the upper
 * endpoint, `x` holds no point of the domain: `empty`.
 */
function asechRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  if (poleAtZeroInside(xVal)) {
    return { kind: 'singular', at: 0 };
  }
  if (xVal.hi === 0) return { kind: 'empty' };
  if (xVal.lo === 0)
    return halfLine(
      xVal.hi >= 1 ? 0 : inverseHyperbolicOfReciprocal(xVal.hi, Math.acosh),
      1
    );
  return acoshRaw(divUnrounded(ok({ lo: 1, hi: 1 }), ok(xVal)));
}

/**
 * Cardinal sine (unnormalized): sinc(x) = sin(x)/x, sinc(0) = 1.
 *
 * sinc is an even function bounded roughly in [-0.2172, 1].
 * Its local extrema occur at the roots of cos(x) - sin(x)/x = 0,
 * i.e. where tan(x) = x. We evaluate sinc at both endpoints, at 0
 * (if in range), and at known extrema locations.  For intervals
 * extending beyond the last tabulated extremum we fall back to the
 * global bounds [-0.2172, 1] to guarantee a correct enclosure.
 */

// The first 10 positive local extrema of sinc(x), the roots of tan(x) = x
// (alternating min/max), to the precision of a double: Newton's method on
// x·cos(x) − sin(x) from a 6-digit guess. A guess of 6 digits is 5e-7 from the
// root, where sinc differs from its extremum by about 3e-14, more than the
// outward rounding of the result covers.
const SINC_EXTREMA = [
  4.49341, 7.72525, 10.90412, 14.06619, 17.22076, 20.3713, 23.51945, 26.66605,
  29.8116, 32.95639,
].map((x) => {
  for (let i = 0; i < 8; i++)
    x -= (x * Math.cos(x) - Math.sin(x)) / (-x * Math.sin(x));
  return x;
});

/** The ulps by which an end of sinc that is not 1 is widened: the error of
 *  `Math.sin(t) / t`, and of an extremum that is a double near the root. */
const SINC_ULPS = 4;

/** An extremum counts when the interval comes this close to it: counting one
 *  just outside only widens the result. */
const SINC_EXTREMUM_MARGIN = 1e-9;

function sincRaw(x: Interval | IntervalResult): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;

  // At ±∞ the limit 0 (`Math.sin(±∞)` is NaN); the bound beyond the last
  // extremum (below) covers the values near it.
  const sincVal = (t: number): number =>
    t === 0 ? 1 : Math.abs(t) === Infinity ? 0 : Math.sin(t) / t;

  // Collect candidate values at endpoints
  let lo = sincVal(xVal.lo);
  let hi = lo;
  const update = (v: number) => {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  };
  update(sincVal(xVal.hi));

  // If the interval contains 0, sinc(0) = 1 (the global maximum)
  if (xVal.lo <= 0 && xVal.hi >= 0) {
    update(1);
  }

  // Check known extrema within the interval
  const lastExtremum = SINC_EXTREMA[SINC_EXTREMA.length - 1];
  const near = (e: number) =>
    e >= xVal.lo - SINC_EXTREMUM_MARGIN && e <= xVal.hi + SINC_EXTREMUM_MARGIN;
  for (const e of SINC_EXTREMA) {
    if (near(e)) update(sincVal(e));
    if (near(-e)) update(sincVal(-e));
  }

  // For the portion of the interval beyond the last tabulated extremum, the
  // local extrema are not enumerated — and they are NOT all captured by the
  // endpoints (the previous code widened only `lo`, letting the true max
  // escape, e.g. on [38, 40]). There |sinc(x)| = |sin(x)/x| ≤ 1/|x|, so bound
  // that portion by ±1/m, where m is its closest approach to 0.
  let minBeyondAbs = Infinity;
  if (xVal.hi > lastExtremum)
    minBeyondAbs = Math.min(minBeyondAbs, Math.max(xVal.lo, lastExtremum));
  if (xVal.lo < -lastExtremum)
    minBeyondAbs = Math.min(minBeyondAbs, -Math.min(xVal.hi, -lastExtremum));
  if (Number.isFinite(minBeyondAbs) && minBeyondAbs > 0) {
    update(1 / minBeyondAbs);
    update(-1 / minBeyondAbs);
  }

  // Every end but 1 (sinc(0), the exact maximum) is a computed value: widen
  // it by the error of its computation. The ends stay within [-1, 1].
  for (let i = 0; i < SINC_ULPS; i++) {
    if (lo !== 1) lo = Math.max(-1, nextDown(lo));
    if (hi !== 1) hi = Math.min(1, nextUp(hi));
  }
  return ok({ lo, hi });
}

// ──────────────────────────────────────────────────────────────────
// Fresnel integrals
// ──────────────────────────────────────────────────────────────────

// Positive local extrema: S' = sin(πx²/2) vanishes at x = √(2n), C' =
// cos(πx²/2) at x = √(2n − 1). Between two of them each function is monotone.
const FRESNEL_S_EXTREMA: number[] = [];
const FRESNEL_C_EXTREMA: number[] = [];
for (let n = 1; n <= 20; n++) {
  FRESNEL_S_EXTREMA.push(Math.sqrt(2 * n));
  FRESNEL_C_EXTREMA.push(Math.sqrt(2 * n - 1));
}

// The deviation from 1/2 at the last tabulated extremum (see `fresnelRaw`).
const FRESNEL_S_AMP = Math.abs(
  scalarFresnelS(FRESNEL_S_EXTREMA[FRESNEL_S_EXTREMA.length - 1]) - 0.5
);
const FRESNEL_C_AMP = Math.abs(
  scalarFresnelC(FRESNEL_C_EXTREMA[FRESNEL_C_EXTREMA.length - 1]) - 0.5
);

/** The relative error by which a computed Fresnel value is widened. The
 *  scalar kernels (`numerics/special-functions.ts`) are within 1.2e-15 of
 *  the true value relative (S near x = 1.58, the edge of their rational
 *  approximation; C within 8e-16), measured against the 40-digit bignum
 *  kernels at 750,000 points; the interpreter's own double adds one ulp. */
const FRESNEL_REL_ERR = 4e-15;

/** The absolute floor of the widening, for a value that underflows to a
 *  subnormal (S(x) ~ πx³/6 near 0), where the relative error is unbounded. */
const FRESNEL_ABS_ERR = 16 * Number.MIN_VALUE;

/**
 * The enclosure of a Fresnel integral (`S` or `C`) over `xVal`.
 *
 * Every computed value is widened by the error of the scalar kernel, and the
 * operand is first widened by one ulp at each finite non-zero end: the
 * interpreter evaluates the shortest decimal that reads back as the double,
 * which can lie up to half an ulp outside it, and both functions have slope
 * up to 1 (at x = 17.6 that moves S by 30 ulps). The exact values are kept:
 * 0 at 0 and ±1/2 at ±∞. Both functions are odd and non-negative for x ≥ 0,
 * so a value at a positive point is never widened below 0, nor one at a
 * negative point above 0.
 */
function fresnelRaw(
  x: Interval | IntervalResult,
  scalar: (x: number) => number,
  extrema: number[],
  amp: number
): IntervalResult {
  const unwrapped = unwrapOrPropagate(x);
  if (!Array.isArray(unwrapped)) return unwrapped;
  const [xVal] = unwrapped;
  if (Number.isNaN(xVal.lo) || Number.isNaN(xVal.hi))
    return ok({ lo: NaN, hi: NaN });

  const keep = (t: number) => t === 0 || !Number.isFinite(t);
  const a = keep(xVal.lo) ? xVal.lo : nextDown(xVal.lo);
  const b = keep(xVal.hi) ? xVal.hi : nextUp(xVal.hi);

  let lo = Infinity;
  let hi = -Infinity;
  const update = (v: number) => {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  };
  // A computed value at a point of sign `sign`, widened by its error.
  const computed = (v: number, sign: number) => {
    const e = FRESNEL_REL_ERR * Math.abs(v) + FRESNEL_ABS_ERR;
    update(sign < 0 ? Math.min(0, v + e) : v + e);
    update(sign > 0 ? Math.max(0, v - e) : v - e);
  };
  // The value at the point t: exact at 0 and ±∞.
  const at = (t: number) => {
    if (t === 0 || !Number.isFinite(t)) update(scalar(t));
    else computed(scalar(t), Math.sign(t));
  };

  at(a);
  at(b);
  if (a <= 0 && b >= 0) update(0);
  for (const e of extrema) {
    if (e >= a && e <= b) at(e);
    if (-e >= a && -e <= b) at(-e);
  }

  // Beyond the last tabulated extremum the deviation from ±1/2 (the limits
  // at ±∞) at successive extrema decreases, so it is at most A, the deviation
  // at the last one: bound that portion by the band ±1/2 ± A.
  const lastE = extrema[extrema.length - 1];
  if (b > lastE && a < Infinity) {
    computed(0.5 + amp, 1);
    computed(0.5 - amp, 1);
  }
  if (a < -lastE && b > -Infinity) {
    computed(-0.5 - amp, -1);
    computed(-0.5 + amp, -1);
  }

  return ok({ lo, hi });
}

/** Fresnel sine integral (interval): S(x) = ∫₀ˣ sin(πt²/2) dt. */
function fresnelSRaw(x: Interval | IntervalResult): IntervalResult {
  return fresnelRaw(x, scalarFresnelS, FRESNEL_S_EXTREMA, FRESNEL_S_AMP);
}

/** Fresnel cosine integral (interval): C(x) = ∫₀ˣ cos(πt²/2) dt. */
function fresnelCRaw(x: Interval | IntervalResult): IntervalResult {
  return fresnelRaw(x, scalarFresnelC, FRESNEL_C_EXTREMA, FRESNEL_C_AMP);
}

// Every operation above is exported through `liftJump` so that a finite
// jump in an operand (a `singular` result carrying a `value`) is re-tagged
// on the result instead of being forgotten — see `liftJump` in `util.ts`.
//
// Every operation is also exported through `outward`, which moves each finite
// endpoint one ulp outward so the answer is an enclosure rather than a
// round-to-nearest approximation — see `rounding.ts`. These are
// approximations of transcendental functions, so one ulp is the minimum
// outward step, not a proof. The odd functions through the origin carry
// `exactAtOrigin` instead, which keeps `f([0, 0])` the exact point 0.
//
// The routines built from other routines — `acsc`, `asec`, `coth`, `csch`,
// `sech`, `acoth`, `acsch`, `asech` — compose the RAW kernels above and the
// unrounded `divUnrounded` (`arithmetic.ts`), not the exported forms. Each
// routine takes exactly ONE outward step, at its own export. Composing the
// exported forms instead took a step per composed operation on top of that,
// which cost `sech([0, 0])` the exact value 1 and made `acsc([2, 2])` four
// ulps wide for one division and one arc sine.
export const sin = liftJump(
  outwardUnlessExact(sinRaw, eitherExact(exactAtOrigin, exactInRange(-1, 1)))
);
export const cos = liftJump(outwardUnlessExact(cosRaw, exactInRange(-1, 1)));
export const tan = liftJump(outwardUnlessExact(tanRaw, exactAtOrigin));
export const cot = liftJump(outward(cotRaw));
export const sec = liftJump(outward(secRaw));
export const csc = liftJump(outward(cscRaw));
export const asin = liftJump(outwardUnlessExact(asinRaw, exactAtOrigin));
export const acos = liftJump(
  outwardUnlessExact(acosRaw, exactInRange(0, Infinity))
);
export const atan = liftJump(outwardUnlessExact(atanRaw, exactAtOrigin));
export const atan2 = liftJump(outward(atan2Raw));
export const sinh = liftJump(outwardUnlessExact(sinhRaw, exactAtOrigin));
export const cosh = liftJump(
  outwardUnlessExact(coshRaw, exactInRange(1, Infinity))
);
export const tanh = liftJump(
  outwardUnlessExact(tanhRaw, eitherExact(exactAtOrigin, exactInRange(-1, 1)))
);
export const asinh = liftJump(outwardUnlessExact(asinhRaw, exactAtOrigin));
export const acosh = liftJump(
  outwardUnlessExact(acoshRaw, exactInRange(0, Infinity))
);
export const atanh = liftJump(outwardUnlessExact(atanhRaw, exactAtOrigin));
export const acot = liftJump(outward(acotRaw));
export const acsc = liftJump(outward(acscRaw));
export const asec = liftJump(outward(asecRaw));
export const coth = liftJump(outward(cothRaw));
export const csch = liftJump(outward(cschRaw));
// `sech` reaches its maximum of 1 at x = 0, where `cosh(0)` is exactly 1 and
// the reciprocal of 1 is exactly 1: at the degenerate operand [0, 0] both
// endpoints of the answer are that exact value, which `exactInRange` alone
// cannot say (it certifies only an upper bound that reads 1).
export const sech = liftJump(
  outwardUnlessExact(
    sechRaw,
    eitherExact(exactInRange(0, 1), exactAtPoint(0, 1))
  )
);
export const acoth = liftJump(outward(acothRaw));
export const acsch = liftJump(outward(acschRaw));
export const asech = liftJump(outward(asechRaw));
export const sinc = liftJump(
  outwardUnlessExact(sincRaw, exactInRange(-Infinity, 1))
);
// The Fresnel integrals are exact at 0 and at the limits ±1/2 of ±∞.
const fresnelExact = eitherExact(
  exactAtOrigin,
  eitherExact(exactAtPoint(Infinity, 0.5), exactAtPoint(-Infinity, -0.5))
);
export const fresnelS = liftJump(outwardUnlessExact(fresnelSRaw, fresnelExact));
export const fresnelC = liftJump(outwardUnlessExact(fresnelCRaw, fresnelExact));
