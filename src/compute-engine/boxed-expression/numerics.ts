import { Complex } from 'complex.js';
import { BigDecimal } from '../../big-decimal/index.js';

import type { Rational } from '../numerics/types.js';

import type { Expression, ExpressionInput } from '../global-types.js';
import type { NumberLiteralInterface } from '../types-expression.js';
import { isExpression } from './utils.js';

import { SMALL_INTEGER } from '../numerics/numeric.js';
import { bigint } from '../numerics/bigint.js';

import { ExactNumericValue } from '../numeric-value/exact-numeric-value.js';
import { NumericValue } from '../numeric-value/types.js';
import { bigintValue } from '../numerics/expression.js';
import { exactIntegerValue } from '../numeric-value/exact-integer-value.js';
import { MathJsonExpression } from '../types.js';
import { isNumber } from './type-guards.js';

/**
 * The exponent `x` of a power (or the index of a root) as a rational, when
 * it is exact. A float exponent is not read as a rational, also when its
 * value is an integer: `x^{2.0}` keeps its float exponent, and is grouped as
 * a term with an exponent that is not a rational, as `x^{2.5}` is. Reading
 * `2.0` as the rational `2` made `3x^{2.0}` evaluate to `3x^2`.
 *
 * `Product` takes a power or a root apart only when this gives a rational,
 * and the prettified MathJSON serializer skips the split of a product into
 * a numerator and a denominator with the same test
 * (`mayContributeDenominator()` in `serialize.ts`).
 */
export function exactRationalExponent(x: Expression): Rational | undefined {
  if (isNumber(x) && !x.isExact) return undefined;
  return asRational(x);
}

export function asRational(expr: Expression): Rational | undefined {
  if (!isNumber(expr)) return undefined;
  const num = expr.numericValue;
  if (typeof num === 'number' && !Number.isFinite(num)) return undefined;
  if (
    num instanceof NumericValue &&
    (num.isNaN || num.isPositiveInfinity || num.isNegativeInfinity)
  )
    return undefined;

  if (typeof num === 'number') {
    if (!Number.isInteger(num)) return undefined;
    return [num, 1];
  }

  const type = num.type;
  if (type !== 'integer' && type !== 'rational') return undefined;

  if (num.isComplex) return undefined;

  if (num instanceof ExactNumericValue) {
    if (num.radical !== 1) return undefined;
    return num.rational;
  }

  const bignumRe = num.bignumRe;
  if (bignumRe !== undefined && bignumRe.isInteger()) {
    const n = bigint(bignumRe);
    return n === null ? undefined : [n, BigInt(1)];
  }

  const re = num.re;
  if (Number.isInteger(re)) return [re, 1];

  return undefined;
}

export function asBigint(
  x: Complex | BigDecimal | ExpressionInput | undefined
): bigint | null {
  if (x === undefined || x === null) return null;

  if (typeof x === 'bigint') return x;
  if (typeof x === 'number' && Number.isInteger(x)) return BigInt(x);

  if (isExpression(x)) {
    if (!isNumber(x)) return null;
    const num = x.numericValue;

    if (typeof num === 'number') {
      if (Number.isInteger(num)) return BigInt(num);
      return null;
    }

    // Extract the exact integer without a precision-limited round-trip.
    const exact = exactIntegerValue(num);
    if (exact !== null) return exact;

    // An integer-valued INEXACT number is still read as an integer here: a
    // number-theory predicate asks about the integer the value denotes
    // (`IsPrime(7.0)`, `IsPrime(N(2^61 - 1))`), and reading it does not make
    // the value exact. `asExact` cannot answer for these lanes: a big
    // decimal is never exact, and a machine double is exact only up to
    // `Number.MAX_SAFE_INTEGER`. So the machine and bignum lanes are read
    // directly, from their own value. The bignum lane reads its raw
    // `BigDecimal` (`bignumRe` is the stored decimal there, not a rounded
    // rendering), so an integer of any number of digits is read in full.
    if (!(num instanceof ExactNumericValue)) {
      if (num.isComplex) return null;
      const big = num.bignumRe;
      if (big !== undefined) return big.isInteger() ? bigint(big) : null;
      return Number.isInteger(num.re) ? BigInt(num.re) : null;
    }

    // The exact lane is not read from its projections. `exactIntegerValue`
    // declined it, so it is NOT an integer, and its machine or bignum
    // projection is a trap: `1/10^400` projects to the double `0` and
    // `99999999999999999999/10^20` to `1`, both "integer-valued floats",
    // and the `Divide` boxing route (`box.ts`) read them as the integers
    // `0` and `1` — `Divide(1/10^400, 3)` folded to `0` and `Divide(r, 1)`
    // to `1`, where `Multiply` kept the same values exact. So a non-integer
    // declines.
    return null;
  }

  if (x instanceof BigDecimal || typeof x === 'string') return bigint(x);

  if (x instanceof Complex) {
    if (x.im === 0) return bigint(x.re);
    return null;
  }

  return bigintValue(x as MathJsonExpression);
}

/**
 * The integer that the number literal `x` gives as an index (a subscript), of
 * any size, or `null`.
 *
 * The value of an index can be a big decimal whose exponent is too large to
 * write out as digits (`10^600000000`): the answer is then `null`, where
 * `asBigint()` throws. The limit is the one of a number literal
 * (`canonicalNumber()`). An exact integer holds its digits already.
 */
export function asIndexInteger(x: Expression): bigint | null {
  if (!isNumber(x)) return null;
  if (!x.isExact && (x.bignumRe?.exponent ?? 0) > 1_000_000) return null;
  return asBigint(x);
}

export function asBignum(expr: Expression | undefined): BigDecimal | null {
  if (expr === undefined || expr === null) return null;
  if (!isNumber(expr)) return null;
  const num = typeof expr === 'number' ? expr : expr.numericValue;

  if (typeof num === 'number') return expr.engine.bignum(num);

  if (num.isComplex) return null;

  const re = num.bignumReAt(expr.engine.precision) ?? num.re;
  if (typeof re === 'number' && isNaN(re)) return null;
  return expr.engine.bignum(re);
}

/**
 * Validate if the expression is a small integer.
 * A small integer is an integer between -SMALL_INTEGER and SMALL_INTEGER (inclusive).
 * Returns null if the expression is not a small integer.
 *
 * Unlike `toInteger()` this functions fails if the expression is not an
 * integer. `toInteger()` will round the value to the nearest integer.
 */
export function asSmallInteger(
  expr: number | Expression | undefined
): number | null {
  if (expr === undefined || expr === null) return null;
  if (typeof expr === 'number') {
    if (
      Number.isInteger(expr) &&
      expr >= -SMALL_INTEGER &&
      expr <= SMALL_INTEGER
    )
      return expr;
    return null;
  }
  if (!isNumber(expr)) return null;
  const num = expr.numericValue;

  if (typeof num === 'number') {
    if (Number.isInteger(num) && num >= -SMALL_INTEGER && num <= SMALL_INTEGER)
      return num;
    return null;
  }

  if (num.isComplex) return null;

  // The type is read before the double projection: an exact rational such as
  // `(10^30 + 1)/10^30` projects to the double `1`, and reading `re` alone
  // took it for the integer 1 (`Zeta(1 + 10^-30)` then took the pole branch).
  // An `ExactNumericValue` answers `integer` only when its rational is an
  // integer with no radical; a big decimal, only when its digits are.
  if (num.type !== 'integer') return null;

  const n = num.re;
  if (Number.isInteger(n) && n >= -SMALL_INTEGER && n <= SMALL_INTEGER)
    return Number(n);
  return null;
}

/**
 * `asSmallInteger(expr)` for an exact number, and `null` for a machine or big
 * float.
 *
 * Use it to read an exponent as a polynomial degree. A float exponent is not
 * a polynomial degree, even when its value is an integer: `x^{2.0}` is not a
 * polynomial term in `x`, as `x^{2.5}` is not. If the polynomial operations
 * read the float `2.0` as the integer `2`, `x^{2.0}/x` simplifies to the exact
 * `x` and the float exponent is lost.
 */
export function asExactSmallInteger(
  expr: Expression | undefined
): number | null {
  if (expr === undefined || !isNumber(expr) || !expr.isExact) return null;
  return asSmallInteger(expr);
}

/**
 * Convert a boxed expression to a machine integer.
 * Returns null if the expression cannot be converted to an integer.
 * If the expression is a complex number, only the real part is considered.
 * If the real part is not an integer, it is rounded to the nearest integer.
 *
 * Unlike `asSmallInteger()`, this function does not restrict the result to
 * [-SMALL_INTEGER, SMALL_INTEGER], and it rounds a non-integer real part to
 * the nearest integer.
 *
 * Returns null when the result is not finite or exceeds the safe-integer range
 * (|n| > 2^53): a machine `number` cannot represent such an integer exactly, so
 * returning a rounded value would silently lose precision. Callers that need
 * the exact value of a large integer must use `toBigint()`/`asBigint()`
 * instead. (This is what makes `toInteger` unsuitable for value-semantic uses
 * such as primality testing — see `isPrime` in predicates.ts.)
 */
export function toInteger(expr: Expression | undefined): number | null {
  if (!isNumber(expr)) return null;
  const num = expr.numericValue;
  const re = typeof num === 'number' ? num : num.re;
  if (!Number.isFinite(re)) return null;
  const n = Math.round(re);
  if (!Number.isSafeInteger(n)) return null;
  return n;
}

/**
 * `toInteger` for an operand that may not have been EVALUATED yet — the
 * integer parameters a collection handler reads (a `Take` count, a
 * `RotateLeft` offset, an `InsertAt` position).
 *
 * Collection handlers are consulted on the *canonical* expression, not on an
 * evaluated one: `.at()`/`.each()`/`.count` are public on any canonical
 * expression, and the pre-evaluation broadcast in
 * `BoxedFunction._computeValue` zips raw operands. A parameter spelled `N-1`
 * is therefore still an `Add` node at that point, where a bare `toInteger`
 * answers `null` — which every call site turned into its own DEFAULT
 * (`?? 1`, `?? 0`), silently substituting a different collection:
 * `RotateLeft(S, N-1) + RotateLeft(S, N-2)` answered `2·RotateLeft(S, 1)`
 * (Tycho item 107).
 *
 * `toInteger` runs first, so a literal operand — the hot path of a drain —
 * costs nothing extra; only a symbolic operand pays one `evaluate()`. An
 * operand that is already a number literal is never re-evaluated: if it is
 * not an integer, no amount of evaluation will make it one.
 */
export function toIntegerOperand(expr: Expression | undefined): number | null {
  const n = toInteger(expr);
  if (n !== null) return n;
  if (expr === undefined || isNumber(expr)) return null;
  return toInteger(expr.evaluate());
}

/** Convert a boxed expression to a bigint.
 * Returns null if the expression cannot be converted to a bigint.
 * If the expression is a complex number, only the real part is considered.
 * If the real part is not an integer, it is rounded to the nearest integer.
 */
export function toBigint(expr: Expression | undefined): bigint | null {
  if (expr === undefined || expr === null) return null;
  if (!isNumber(expr)) return null;
  const num = expr.numericValue;

  // A non-finite value (±∞, NaN) has no bigint: return null per the
  // documented contract — `BigInt(Infinity)` throws a RangeError that would
  // escape `evaluate()` (EX-15: Fibonacci(+∞) & the integer-domain family).
  if (typeof num === 'number')
    return Number.isFinite(num) ? BigInt(Math.round(num)) : null;

  // Prefer an exact extraction for exact integers to avoid the
  // precision-limited `bignumRe` round-trip (see `asBigint`).
  const exact = exactIntegerValue(num);
  if (exact !== null) return exact;

  const n = num.bignumReAt(expr.engine.precision) ?? num.re;
  if (typeof n === 'number')
    return Number.isFinite(n) ? BigInt(Math.round(n)) : null;

  return bigint(n.round());
}

//
// Gated numericization: "a numeric value, or nothing"
//
// These three helpers share one gate and differ only in the shape they hand
// back. Reach for the narrowest one that fits:
//
//   - `numericValueOf()`  — a finite real machine `number`
//   - `complexValueOf()`  — the `[re, im]` pair, *not* filtered for finiteness
//   - `numberLiteralOf()` — the number literal itself, when the caller needs
//                           the exact representation (`numericValue`,
//                           `bignumRe`) rather than a machine float
//

/**
 * The number literal `x` numericizes to, or `undefined` if it has none.
 *
 * **This is the gate.** An expression with free variables can never
 * numericize to a literal, so `.N()` must not even be started on one: over
 * nested applications of a user function `.N()` re-walks shared sub-chains,
 * making a discarded result cost ~2× per level of nesting — exponential, and
 * the cause of the six defects fixed on 2026-07-25/26. Checking `.unknowns`
 * first costs 2–50× less than the `.N()` it replaces (measured: 0.04 µs on a
 * literal, 1.2 µs on a small symbolic sum, against 0.12 µs / 63 µs for
 * `.N().re`), so the gate is worth paying even when it never fires.
 *
 * A symbol with an *assigned value* is not an unknown, so `sin(y)` with
 * `y := π/4` still numericizes; only genuinely free variables decline.
 *
 * ## The gate is conservative, not exact — so it is NOT universally applicable
 *
 * An expression can carry a free variable and still fold to a literal under
 * `.N()`. The easy cases are degenerate (`0·x → 0`, `x − x → 0`, `e^{0x} → 1`,
 * `Length([x, y]) → 2`), but the important ones are not: **partial
 * numericization floats the exponents**, so
 *
 * ```
 * (⁴√b / ⁴√a)² − √b / √a     →  .N()  →  0        (unknowns: a, b)
 * ```
 *
 * — a correct, genuinely useful zero-detection for an identity `simplify()`
 * cannot see. These helpers decline all of it.
 *
 * That is sound wherever "no numeric value" is the **give-up branch**: the
 * shortcut, rewrite, or acceleration is simply not taken. It is *not* sound at
 * a site whose purpose is to **probe a symbolic expression numerically** —
 * Rubi's `PossibleZeroQ` (`zeroQ` in `rubi/rubi-utils.ts`), its `PosAux` sign
 * heuristic, `numericMagnitude` (`symbolic/solver-utils.ts`), and the
 * rationalize-denominator safety gate (`symbolic/simplify-power.ts`) all
 * deliberately keep a bare `.N()` for this reason. Gating `zeroQ` was measured
 * to lose a closed form outright (integration-rules #544, the R28a
 * mixed-parity split). Before funnelling a new call site, ask which branch
 * `undefined` lands the caller in.
 *
 * (Do not move this gate inside `.N()` itself either. Partial numericization —
 * `sin(2) + x` → `x + 0.909…` — is load-bearing and pinned by ≥12 test
 * locations; see ROADMAP.md § Symbolic-evaluation performance.)
 */
export function numberLiteralOf(
  x: Expression | null | undefined
): (Expression & NumberLiteralInterface) | undefined {
  if (x === null || x === undefined) return undefined;
  if (x.unknowns.length > 0) return undefined;
  const v = x.N();
  return isNumber(v) ? v : undefined;
}

/**
 * The **finite real** machine value of `x`, or `undefined` if `x` has none.
 *
 * Declines a complex value (`im !== 0`) and a non-finite one (`±∞`, `NaN`) as
 * well as a non-numeric expression, so a returned `number` is always safe to
 * compare and arithmetic on. Callers that need `±∞` to pass through, or that
 * apply their own tolerance to the imaginary part, want
 * {@link complexValueOf}.
 *
 * See {@link numberLiteralOf} for the shared `.unknowns` gate and why it is
 * conservative.
 */
export function numericValueOf(
  x: Expression | null | undefined
): number | undefined {
  const v = numberLiteralOf(x);
  if (v === undefined || v.isComplex) return undefined;
  const re = v.re;
  return Number.isFinite(re) ? re : undefined;
}

/**
 * The real and imaginary machine parts of `x` as `[re, im]`, or `undefined`
 * if `x` does not numericize to a literal.
 *
 * Unlike {@link numericValueOf} this does **not** filter for finiteness: `±∞`
 * and `NaN` parts are returned as-is, because the callers of this shape either
 * take a magnitude (`Math.hypot`, where `∞` must stay `∞` rather than become
 * `NaN` and silently pass a `> tolerance` reject) or apply their own
 * finiteness test. Check `Number.isFinite` yourself if you need it.
 *
 * See {@link numberLiteralOf} for the shared `.unknowns` gate.
 */
export function complexValueOf(
  x: Expression | null | undefined
): readonly [re: number, im: number] | undefined {
  const v = numberLiteralOf(x);
  return v === undefined ? undefined : [v.re, v.im];
}

/**
 * True when the operand is a NUMBER that is provably not finite — `±∞`,
 * `~oo` or NaN — from its value (a literal, or a symbol's held value) or
 * from a static type below `infinity` (which covers the signed pair
 * `+oo | -oo` and the unsigned `~oo`) or below `nan`.
 *
 * This is NOT the same as `isFinite === false`: on a function expression
 * `isFinite` answers `false` for ANY non-number type — a tuple, a list, a
 * `set | number` union — so a bare `isFinite === false` test in a numeric
 * type handler conflates "provably non-finite number" with "not a number at
 * all", and a collection operand awaiting the broadcast lift gets branded
 * `number`, losing its element type: `Round([1.2, 2.7, 3])` typed
 * `vector<3>` with `number` cells while `Round(L)` with `L: list<real>`
 * kept `list<integer>`. The `type.matches('number')` qualifier
 * restricts the test to operands that are numbers in the first place.
 *
 * The value channel is checked FIRST, on its own: `isNaN` and `isInfinity`
 * answer `true` only from a proven value (a literal, or a symbol's held
 * value; on a function expression `isInfinity` is type-derived and `isNaN`
 * is undecided), and they are `false` or undecided for a non-number — so a
 * non-finite value held behind a BROAD declaration is still caught. Without
 * that first test, `w: number | list<number>` holding `+∞` would slip
 * through: its `isFinite` is `false` from the value, but the union type
 * does not match `number`, and the handler would go on to claim a finite
 * type for `Sin(w)`.
 */
export function provablyNonFiniteNumber(x: Expression): boolean {
  if (x.isNaN === true || x.isInfinity === true) return true;
  return x.isFinite === false && x.type.matches('number');
}

/**
 * The relative distance from a point where a function jumps (an integer for
 * `Floor`, a half-integer for `Round`, a tie for a comparison) under which a
 * float operand does not decide the result: its rounding error can put it
 * on the wrong side of the point. It is the engine tolerance, and at least
 * `10⁻¹⁰`, which is far above the rounding error of a double.
 */
export function nearJumpTolerance(ce: Expression['engine']): number {
  return Math.max(ce.tolerance, 1e-10);
}

/**
 * True when the finite real `x` is within `nearJumpTolerance()` of a point
 * where a rounding function jumps: an integer for `Floor`, `Ceil`,
 * `Truncate` and `Fract`, or a half-integer for `Round` (`halfInteger`).
 * The distance is relative to `max(1, |x|)`, so a float with no fractional
 * digits left is always near a jump.
 */
export function isNearRoundingJumpValue(
  ce: Expression['engine'],
  x: number,
  halfInteger: boolean
): boolean {
  const a = Math.abs(x);
  const frac = a - Math.floor(a);
  const distance = halfInteger
    ? Math.abs(frac - 0.5)
    : Math.min(frac, 1 - frac);
  return distance <= nearJumpTolerance(ce) * Math.max(1, a);
}
