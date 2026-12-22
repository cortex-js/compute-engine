import type { Expression, Sign } from '../global-types.js';
import {
  ExactNumericValue,
  exactRationalOfInexact,
} from '../numeric-value/exact-numeric-value.js';
import { add, div, isZero, mul } from '../numerics/rationals.js';
import { isFunction, isNumber } from './type-guards.js';

/** An exact rational, `[numerator, denominator]`, denominator positive. */
type Q = [bigint, bigint];

const ZERO: Q = [0n, 1n];
const ONE: Q = [1n, 1n];
const MINUS_ONE: Q = [-1n, 1n];

/** The largest exponent of a big decimal that is converted to a rational. */
const MAX_EXACT_EXPONENT = 5000;

/**
 * An expression written as `Σ coefᵢ · termᵢ + constant`, with exact rational
 * coefficients and a rational constant. A term is any expression that is not
 * a sum or a rational multiple: `x`, `Abs(w)`, `x²`, `√2`. No coefficient is
 * zero and no two terms are the same.
 */
export type LinearForm = {
  terms: { term: Expression; coef: Q }[];
  constant: Q;
  /** The terms with occurrences of opposite signs, which cancel in whole
   * (`x` in `(x + 1) - x`) or in part (`2x - x`). */
  cancelled: Expression[];
};

/**
 * The value of an exact rational number literal. `undefined` for a literal
 * that is not a finite rational (`√2`, `i`, `∞`), and for an integer with a
 * very large exponent.
 */
function rationalOfLiteral(x: Expression): Q | undefined {
  if (!isNumber(x) || x.isComplex || x.isFinite !== true) return undefined;
  const v = x.numericValue;
  if (v instanceof ExactNumericValue) {
    if (v.radical !== 1) return undefined;
    return [BigInt(v.rational[0]), BigInt(v.rational[1])];
  }
  const y = typeof v === 'number' ? v : (v.bignumRe ?? v.re);
  if (typeof y !== 'number' && Math.abs(y.exponent) > MAX_EXACT_EXPONENT)
    return undefined;
  return exactRationalOfInexact(y);
}

/** Add `scale · expr` to `form`. */
function accumulate(form: LinearForm, expr: Expression, scale: Q): void {
  const value = rationalOfLiteral(expr);
  if (value !== undefined) {
    form.constant = add(form.constant, mul(scale, value)) as Q;
    return;
  }

  if (isFunction(expr, 'Add')) {
    for (const op of expr.ops) accumulate(form, op, scale);
    return;
  }
  if (isFunction(expr, 'Negate')) {
    accumulate(form, expr.op1, mul(scale, MINUS_ONE) as Q);
    return;
  }
  if (isFunction(expr, 'Subtract') && expr.nops === 2) {
    accumulate(form, expr.op1, scale);
    accumulate(form, expr.op2, mul(scale, MINUS_ONE) as Q);
    return;
  }
  if (isFunction(expr, 'Divide') && expr.nops === 2) {
    const divisor = rationalOfLiteral(expr.op2);
    if (divisor !== undefined && !isZero(divisor)) {
      accumulate(form, expr.op1, div(scale, divisor) as Q);
      return;
    }
    // `-2/v` is a multiple of `1/v`.
    const numerator = rationalOfLiteral(expr.op1);
    if (numerator !== undefined) {
      const reciprocal = expr.engine.One.div(expr.op2);
      addTerm(form, reciprocal, mul(scale, numerator) as Q);
      return;
    }
  }
  if (isFunction(expr, 'Multiply')) {
    const rest: Expression[] = [];
    let factor = scale;
    for (const op of expr.ops) {
      const q = rationalOfLiteral(op);
      if (q === undefined) rest.push(op);
      else factor = mul(factor, q) as Q;
    }
    if (rest.length > 0 && rest.length < expr.nops) {
      accumulate(
        form,
        rest.length === 1 ? rest[0] : expr.engine._fn('Multiply', rest),
        factor
      );
      return;
    }
  }

  // `2√2` is a multiple of `√2`.
  if (isNumber(expr) && !expr.isComplex && expr.isFinite === true) {
    const v = expr.numericValue;
    if (v instanceof ExactNumericValue) {
      const [n, d] = v.rational;
      addTerm(
        form,
        expr.engine.function('Sqrt', [expr.engine.number(v.radical)]),
        mul(scale, [BigInt(n), BigInt(d)]) as Q
      );
      return;
    }
  }

  addTerm(form, expr, scale);
}

/** Add `coef · term` to `form`. */
function addTerm(form: LinearForm, term: Expression, coef: Q): void {
  const i = form.terms.findIndex((t) => t.term.isSame(term));
  if (i < 0) {
    if (isZero(coef)) form.cancelled.push(term);
    else form.terms.push({ term, coef });
    return;
  }
  const previous = form.terms[i].coef;
  if (previous[0] < 0n !== coef[0] < 0n) form.cancelled.push(term);
  const sum = add(previous, coef) as Q;
  if (isZero(sum)) form.terms.splice(i, 1);
  else form.terms[i] = { term, coef: sum };
}

/**
 * True when `x` holds a number that is not exact. `seen` holds the calls
 * already read, which hold none: two operands can be the same call, and a
 * call is then read once.
 */
function holdsFloat(x: Expression, seen: Set<Expression>): boolean {
  if (isNumber(x)) return !x.isExact;
  if (!isFunction(x) || seen.has(x)) return false;
  seen.add(x);
  return x.ops.some((op) => holdsFloat(op, seen));
}

/**
 * The linear form of `lhs - rhs`, or of `lhs` alone. `undefined` when an
 * operand holds a float: a float can be rounded, and a rounded number proves
 * nothing at a bound (in doubles, `0.1 + 0.2` is not `0.3`).
 */
export function linearForm(
  lhs: Expression,
  rhs?: Expression
): LinearForm | undefined {
  const seen = new Set<Expression>();
  if (holdsFloat(lhs, seen) || (rhs !== undefined && holdsFloat(rhs, seen)))
    return undefined;
  const form: LinearForm = { terms: [], constant: ZERO, cancelled: [] };
  accumulate(form, lhs, ONE);
  if (rhs !== undefined) accumulate(form, rhs, MINUS_ONE);
  return form;
}

/**
 * The factor `λ` such that `Σ a = λ · Σ b`, for the sums of terms of two
 * linear forms (the constants are not compared), or `undefined`.
 */
function proportion(a: LinearForm, b: LinearForm): Q | undefined {
  if (a.terms.length === 0 || a.terms.length !== b.terms.length)
    return undefined;
  let factor: Q | undefined;
  for (const { term, coef } of a.terms) {
    const match = b.terms.find((t) => t.term.isSame(term));
    if (match === undefined) return undefined;
    const q = div(coef, match.coef) as Q;
    if (factor === undefined) factor = q;
    else if (factor[0] * q[1] !== q[0] * factor[1]) return undefined;
  }
  return factor;
}

/**
 * The sign of `form` that the inequalities `facts` prove, each one alone.
 * A fact is the form `f` of `f < 0` (`strict`) or `f ≤ 0`.
 *
 * When `form = λ·f + k`, the fact bounds `form` by `k`: from above for a
 * positive `λ`, from below for a negative one. So with `y + 1 < 0`, the form
 * `y + 1` is negative, `-2y - 2` is positive, and `y + 2` has no known sign.
 */
export function signFromLinearFacts(
  form: LinearForm,
  facts: Iterable<{ form: LinearForm; strict: boolean }>
): Sign | undefined {
  let nonPositive = false;
  let nonNegative = false;
  for (const { form: fact, strict } of facts) {
    const factor = proportion(form, fact);
    if (factor === undefined) continue;
    const offset = mul(factor, fact.constant) as Q;
    const k = add(form.constant, mul(offset, MINUS_ONE)) as Q;
    if (factor[0] > 0n) {
      if (k[0] < 0n || (k[0] === 0n && strict)) return 'negative';
      if (k[0] === 0n) nonPositive = true;
    } else {
      if (k[0] > 0n || (k[0] === 0n && strict)) return 'positive';
      if (k[0] === 0n) nonNegative = true;
    }
  }
  if (nonPositive && nonNegative) return 'zero';
  if (nonPositive) return 'non-positive';
  if (nonNegative) return 'non-negative';
  return undefined;
}
