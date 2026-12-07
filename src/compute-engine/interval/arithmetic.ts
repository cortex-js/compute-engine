/**
 * Basic interval arithmetic operations
 *
 * @module interval/arithmetic
 */

import type { Interval, IntervalResult } from './types.js';
import { ok, unwrap, propagated, liftJump } from './util.js';
import {
  outwardUnlessExact,
  exactAdd,
  exactSub,
  exactMul,
  exactDiv,
  exactNegDiv,
} from './rounding.js';

/**
 * Add two intervals (or IntervalResults).
 *
 * [a, b] + [c, d] = [a + c, b + d]
 *
 * Addition is always defined and produces a valid interval.
 * If inputs are IntervalResults, propagates errors (empty, entire, singular).
 */
function addRaw(
  a: Interval | IntervalResult,
  b: Interval | IntervalResult
): IntervalResult {
  const aVal = unwrap(a);
  const bVal = unwrap(b);
  if (aVal === undefined || bVal === undefined) return propagated(a, b);
  return ok({ lo: aVal.lo + bVal.lo, hi: aVal.hi + bVal.hi });
}

/**
 * Subtract two intervals (or IntervalResults).
 *
 * [a, b] - [c, d] = [a - d, b - c]
 *
 * Subtraction is always defined and produces a valid interval.
 * If inputs are IntervalResults, propagates errors (empty, entire, singular).
 */
function subRaw(
  a: Interval | IntervalResult,
  b: Interval | IntervalResult
): IntervalResult {
  const aVal = unwrap(a);
  const bVal = unwrap(b);
  if (aVal === undefined || bVal === undefined) return propagated(a, b);
  return ok({ lo: aVal.lo - bVal.hi, hi: aVal.hi - bVal.lo });
}

/**
 * Negate an interval (or IntervalResult).
 *
 * -[a, b] = [-b, -a]
 */
function negateRaw(x: Interval | IntervalResult): IntervalResult {
  const xVal = unwrap(x);
  if (xVal === undefined) return propagated(x);
  return ok({ lo: -xVal.hi, hi: -xVal.lo });
}

/**
 * Internal multiplication helper that returns plain Interval.
 *
 * Used by div() and other operations that need plain interval results.
 */
export function _mul(a: Interval, b: Interval): Interval {
  if (a.lo === a.hi) return scaleEndpoints(a.lo, b);
  if (b.lo === b.hi) return scaleEndpoints(b.lo, a);
  // Four locals, not an array spread into `Math.min`: this runs on every
  // multiplication of compiled interval code.
  const p1 = _prod(a.lo, b.lo);
  const p2 = _prod(a.lo, b.hi);
  const p3 = _prod(a.hi, b.lo);
  const p4 = _prod(a.hi, b.hi);
  return { lo: Math.min(p1, p2, p3, p4), hi: Math.max(p1, p2, p3, p4) };
}

/** Two corner products suffice when one interval is a point. */
function scaleEndpoints(k: number, x: Interval): Interval {
  const lo = _prod(k, x.lo);
  const hi = _prod(k, x.hi);
  return { lo: Math.min(lo, hi), hi: Math.max(lo, hi) };
}

/**
 * Endpoint product using the interval convention `0 · ±∞ = 0`.
 *
 * A plain `0 * Infinity` is `NaN`, which would poison `Math.min`/`Math.max`
 * and collapse the whole interval to `NaN` — e.g. `[0, 1] · [1, ∞)` or an
 * ordinary expression like `x · ln(x)` evaluated on `[0, 1]`. In interval
 * arithmetic an exact zero endpoint annihilates an infinite one.
 */
function _prod(x: number, y: number): number {
  if (x === 0 || y === 0) return 0;
  return x * y;
}

/**
 * Endpoint quotient. It answers exactly what `_prod(x, 1 / y)` answers —
 * the annihilations included — but divides instead of multiplying by the
 * reciprocal, so an exact quotient stays exact.
 *
 * `1 / y` is an exact zero for an infinite `y` and for nothing else, so the
 * two annihilation conditions of `_prod` (`x === 0` or the reciprocal is
 * zero) become `x === 0` or `y` is infinite. Without them `[1, ∞) / [2, ∞)`
 * would produce a `NaN` corner and `Math.min`/`Math.max` would collapse the
 * whole interval to `NaN`. A `NaN` endpoint falls through to the division
 * and stays `NaN`, as it did through the product.
 */
function _quot(x: number, y: number): number {
  if (x === 0) return 0;
  if (y === Infinity || y === -Infinity) return 0;
  return x / y;
}

/**
 * Multiply two intervals (or IntervalResults).
 *
 * All four endpoint products are computed and the result
 * spans from minimum to maximum.
 * If inputs are IntervalResults, propagates errors (empty, entire, singular).
 */
function mulRaw(
  a: Interval | IntervalResult,
  b: Interval | IntervalResult
): IntervalResult {
  const aVal = unwrap(a);
  const bVal = unwrap(b);
  if (aVal === undefined || bVal === undefined) return propagated(a, b);
  return ok(_mul(aVal, bVal));
}

/**
 * Divide two intervals (or IntervalResults).
 *
 * Division by an interval containing zero produces special results:
 * - If divisor strictly contains 0 (not just touching): singular
 * - If divisor is exactly [0, 0]: empty
 * - If divisor touches 0 at one bound: partial result
 *
 * This is the key operation for singularity detection in plotting.
 * If inputs are IntervalResults, propagates errors (empty, entire, singular).
 */
function divRaw(
  a: Interval | IntervalResult,
  b: Interval | IntervalResult
): IntervalResult {
  const aVal = unwrap(a);
  const bVal = unwrap(b);
  if (aVal === undefined || bVal === undefined) return propagated(a, b);
  return _div(aVal, bVal);
}

/**
 * Divide the NEGATION of an interval by another interval: `(−a) / b`.
 *
 * The compiler emits this wherever a negated numerator meets a division
 * (`−⌊n·x⌋ / n` is the shape a lattice snap takes), so the negation does not
 * build an interval the division consumes at once. It answers what
 * `div(negate(a), b)` answers: negation flips the sign of each endpoint, which
 * is exact and needs no outward step, and the division then runs on those
 * endpoints under its own step and its own exactness proof (`exactNegDiv`).
 *
 * The separate negation of the composition is a `liftJump` step of its own,
 * and that step DROPS the jump of an operand whose negated enclosure is a
 * single point. It cannot arise: an operand is only tagged as a jump when its
 * enclosure spans the two sides of a break, so its endpoints differ (`jump` in
 * `util.ts`, and `liftJump`, which re-tags only a non-degenerate enclosure).
 */
function negDivRaw(
  a: Interval | IntervalResult,
  b: Interval | IntervalResult
): IntervalResult {
  const aVal = unwrap(a);
  const bVal = unwrap(b);
  if (aVal === undefined || bVal === undefined) return propagated(a, b);
  return _div({ lo: -aVal.hi, hi: -aVal.lo }, bVal);
}

/**
 * Internal division that works on plain Intervals.
 */
function _div(a: Interval, b: Interval): IntervalResult {
  // Case 1: Divisor entirely positive or negative - safe division
  if (b.lo > 0 || b.hi < 0) {
    // Divide the endpoints. The previous form multiplied by the RECIPROCAL
    // interval `[1/b.hi, 1/b.lo]`, which rounds twice: `[49, 49] / [49, 49]`
    // answered `[0.9999999999999999, …]`, so `floor(x / 49)` at `x = 49`
    // was 0 where the interpreter answers 1. IEEE division is correctly
    // rounded, so an exact quotient comes out exact. Division is monotone
    // in each argument over a sign-constant divisor, so the range is still
    // the hull of the four corner quotients.
    const q1 = _quot(a.lo, b.lo);
    const q2 = _quot(a.lo, b.hi);
    const q3 = _quot(a.hi, b.lo);
    const q4 = _quot(a.hi, b.hi);
    return ok({ lo: Math.min(q1, q2, q3, q4), hi: Math.max(q1, q2, q3, q4) });
  }

  // Case 2: Divisor strictly contains zero - singularity
  // For plotting, we signal this and let the algorithm subdivide
  if (b.lo < 0 && b.hi > 0) {
    return { kind: 'singular' };
  }

  // Case 3: Divisor is exactly [0, c] (touches zero at lower bound)
  if (b.lo === 0 && b.hi > 0) {
    // Dividing by [0+, c]: approaches +Infinity or -Infinity from one side.
    //
    // The finite end of the `partial` can itself overflow: `1 / [0, 5·10⁻³²⁴]`
    // has the true lower bound `1 / 5·10⁻³²⁴`, a real number no double holds,
    // and the division answers `Infinity` for it. The outward step turns that
    // inward-facing infinity back into `Number.MAX_VALUE` (`rounding.ts`), so
    // the answer is `[MAX_VALUE, ∞)`: a `partial` with an INFINITE upper bound
    // is the sound reading, because the quotient really is unbounded as the
    // divisor approaches 0, while `[∞, ∞]` would enclose nothing and `empty`
    // would claim there is no value at all.
    if (a.lo >= 0) {
      // Positive / [0+, c] = [a.lo/c, +Infinity)
      return {
        kind: 'partial',
        value: { lo: a.lo / b.hi, hi: Infinity },
        domainClipped: 'hi',
      };
    } else if (a.hi <= 0) {
      // Negative / [0+, c] = (-Infinity, a.hi/c]
      return {
        kind: 'partial',
        value: { lo: -Infinity, hi: a.hi / b.hi },
        domainClipped: 'lo',
      };
    } else {
      // Mixed sign numerator - result is all reals
      return { kind: 'entire' };
    }
  }

  // Case 4: Divisor is exactly [c, 0] (touches zero at upper bound)
  if (b.hi === 0 && b.lo < 0) {
    // Dividing by [c, 0-]: similar logic, opposite signs
    if (a.lo >= 0) {
      return {
        kind: 'partial',
        value: { lo: -Infinity, hi: a.lo / b.lo },
        domainClipped: 'lo',
      };
    } else if (a.hi <= 0) {
      return {
        kind: 'partial',
        value: { lo: a.hi / b.lo, hi: Infinity },
        domainClipped: 'hi',
      };
    } else {
      return { kind: 'entire' };
    }
  }

  // Case 5: Divisor is exactly [0, 0] - division by zero
  return { kind: 'empty' };
}

// Every operation above is exported through `liftJump` so that a finite
// jump in an operand (a `singular` result carrying a `value`) is re-tagged
// on the result instead of being forgotten — see `liftJump` in `util.ts`.
//
// Each operation that rounds is also exported through `outwardUnlessExact`,
// which moves an endpoint one ulp outward unless its prover shows the endpoint
// is the true real value — see `rounding.ts`. Every endpoint here is ONE
// correctly rounded double operation, so one ulp is a proof: the true value is
// within half an ulp of the computed endpoint. `negate` only flips the sign of
// each endpoint, which is exact, so it is not wrapped.
export const add = liftJump(outwardUnlessExact(addRaw, exactAdd));
export const sub = liftJump(outwardUnlessExact(subRaw, exactSub));
export const negate = liftJump(negateRaw);
export const mul = liftJump(outwardUnlessExact(mulRaw, exactMul));
export const div = liftJump(outwardUnlessExact(divRaw, exactDiv));
export const negDiv = liftJump(outwardUnlessExact(negDivRaw, exactNegDiv));

// The same kernels WITHOUT the outward step, for the routines of other modules
// that are BUILT from arithmetic and take their own outward step at their own
// export — `remainder` (`elementary.ts`) and the reciprocal trigonometric and
// hyperbolic routines (`trigonometric.ts`). Going through the rounded
// `sub`/`mul`/`div` above moves an endpoint once per composed operation on top
// of that step, which cost `sech([0, 0])` its exact value of 1 and made
// `acsc([2, 2])` four ulps wide for one division and one arc sine.
//
// They still propagate a finite jump, which those compositions depend on:
// `remainder`'s discontinuities come from the `round` in the middle of it, and
// a raw kernel would drop that jump on the multiplication that follows.
export const subUnrounded = liftJump(subRaw);
export const mulUnrounded = liftJump(mulRaw);
export const divUnrounded = liftJump(divRaw);
