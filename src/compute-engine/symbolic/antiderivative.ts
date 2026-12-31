import { Complex } from 'complex.js';

import type { Expression, BoxedSubstitution, Rule } from '../global-types.js';

import { durandKernerRoots } from '../numerics/polynomial-roots.js';
import type { Rational } from '../numerics/types.js';
import {
  inverse,
  isInteger,
  mul as rationalMul,
} from '../numerics/rationals.js';
import {
  checkDeadline,
  throwIfCallerCancellation,
} from '../../common/interruptible.js';
import {
  holdsUnreadableSpread,
  withSpreadsWrittenOut,
} from '../boxed-expression/computed-spread.js';
import { mul, Product } from '../boxed-expression/arithmetic-mul-div.js';
import { foldZeroProducts } from '../boxed-expression/maybe-zero.js';
import { add } from '../boxed-expression/arithmetic-add.js';
import { matchAnyRules } from '../boxed-expression/rules.js';
import { expandAll } from '../boxed-expression/expand.js';
import { blockValue, differentiate } from './derivative.js';
import { withRadianConvention } from './angular-unit.js';
import { specialAntiderivative } from './special-integrate.js';
import { integrateComposition } from './integration-composition.js';
import { logarithmicPrimitive } from './integration-logarithmic.js';
import { findUnivariateRoots } from '../boxed-expression/solve.js';
import {
  cancelCommonFactors,
  getPolynomialCoefficients,
  polynomialDegree,
  polynomialDivide,
} from '../boxed-expression/polynomials.js';
import { partialFraction } from '../boxed-expression/factor.js';
import {
  asExactSmallInteger,
  asRational,
} from '../boxed-expression/numerics.js';
import { expandOrthogonalPolynomials } from './orthogonal-expansion.js';
import {
  rebindEscaping,
  reduceTransformerHead,
} from '../boxed-expression/utils.js';
import {
  isFunction,
  isNumber,
  isSymbol,
  sym,
} from '../boxed-expression/type-guards.js';
import { isLibraryConstant } from '../library-shadowing.js';
import {
  holdsQualifiedName,
  isLibraryConstantName,
  withVariableRenamed,
} from './solver-utils.js';

//  @todo: implement using Risch Algorithm

/**
 * LIATE priority for choosing 'u' in integration by parts.
 * Higher number = choose as 'u' (to differentiate).
 * Lower number = choose as 'dv' (to integrate).
 *
 * L: Logarithmic (5)
 * I: Inverse trig (4)
 * A: Algebraic/polynomial (3)
 * T: Trigonometric (2)
 * E: Exponential (1)
 */
function liatePriority(expr: Expression, index: string): number {
  if (!expr.has(index)) return 0; // Constants have lowest priority

  const op = expr.operator;

  // Logarithmic functions - highest priority (want to differentiate these)
  if (op === 'Ln' || op === 'Log' || op === 'Log2' || op === 'Log10') return 5;

  // Inverse trig functions
  if (
    op === 'Arcsin' ||
    op === 'Arccos' ||
    op === 'Arctan' ||
    op === 'Arcsec' ||
    op === 'Arccsc' ||
    op === 'Arccot'
  )
    return 4;

  // Algebraic (polynomials, powers of x)
  if (sym(expr) === index) return 3;
  if (
    op === 'Power' &&
    isFunction(expr) &&
    sym(expr.op1) === index &&
    !expr.op2.has(index)
  )
    return 3;
  if (op === 'Sqrt' && isFunction(expr) && expr.op1.has(index)) return 3;

  // Trigonometric functions - lower priority (easier to integrate repeatedly)
  if (
    op === 'Sin' ||
    op === 'Cos' ||
    op === 'Tan' ||
    op === 'Sec' ||
    op === 'Csc' ||
    op === 'Cot'
  )
    return 2;

  // Exponential functions - lowest priority for 'u' (easy to integrate)
  if (op === 'Exp') return 1;
  if (
    op === 'Power' &&
    isFunction(expr) &&
    !expr.op1.has(index) &&
    expr.op2.has(index)
  )
    return 1;

  // Default: treat as algebraic
  return 3;
}

/**
 * Try integration by parts: ∫u·dv = u·v - ∫v·du
 *
 * Returns the result if successful, or null if integration by parts
 * doesn't apply or leads to a more complex integral.
 */
// `tryIntegrationByParts` → `antiderivativeWithByParts` can fall back into
// the full `antiderivative()`, which re-enters by-parts with a fresh
// `depth` of 0 — the threaded depth cap alone does not terminate. For
// integrands with symbolic exponents there is no shrinking measure along
// that cycle (x^m·(a+b·x^(2+2m))² overflowed the stack this way), so the
// TOTAL number of by-parts frames on the stack is capped as well.
let byPartsFrames = 0;
const MAX_BY_PARTS_FRAMES = 8;

function tryIntegrationByParts(
  factors: ReadonlyArray<Expression>,
  index: string,
  depth: number = 0
): Expression | null {
  if (factors.length < 2 || depth > 2) return null; // Limit recursion depth
  if (byPartsFrames >= MAX_BY_PARTS_FRAMES) return null;
  // One step of the budget of `antiderivative()` for each attempt.
  checkDeadline(factors[0].engine._deadlineFrame);

  byPartsFrames += 1;
  try {
    // Sort factors by LIATE priority (descending)
    const sorted = [...factors].sort(
      (a, b) => liatePriority(b, index) - liatePriority(a, index)
    );

    // Choose u (highest LIATE priority) and dv (rest)
    const u = sorted[0];
    // Integration by parts makes progress because differentiating `u`
    // simplifies it. A power of the index, or of an expression linear in the
    // index, does so only when its exponent is a positive integer: `x³` goes
    // to `3x²` and reaches a constant, while `x^a` with a symbolic `a`,
    // `x^(1/2)`, `x^(-2)` and `(2x + 1)^a` each go to another power of the
    // same kind, and the integral that is left is the one that was asked with
    // the exponent lowered by one. A root is such a power: `Sqrt(x)` is
    // `x^(1/2)` and `Root(x, n)` is `x^(1/n)`. Such an integral has no
    // elementary closed form with an exponential or a trigonometric factor
    // (it is an incomplete gamma function, an error function, an
    // exponential integral), and the recursion ended only at the frame cap,
    // after a full rule search at every level: the upper tail of a
    // chi-squared density with a symbolic number of degrees of freedom,
    // `∫ e^(-y/2)·y^(k/2-1) dy`, did not finish in twenty seconds.
    if (isNonReducingPower(u, index)) return null;
    const dvFactors = sorted.slice(1);
    const dv = dvFactors.length === 1 ? dvFactors[0] : mul(...dvFactors);

    // Compute du = derivative of u
    const du = differentiate(u, index);
    if (!du) return null;
    // If each term of du has u as a factor (u = xˣ gives du = xˣ + ln(x)·xˣ,
    // u = 2ˣ gives du = ln(2)·2ˣ), then differentiation does not remove u:
    // the integral ∫ v·du that is left has u in it again, and it is not
    // simpler than ∫ u·dv. Integration by parts then only recurses until the
    // frame cap, with a full rule search at each level.
    if (eachTermHasFactor(du, u)) return null;
    // If du holds a formal derivative (u = g(x) with g undefined gives
    // du = g'(x)), differentiation does not simplify u either: each level
    // gives a derivative of one more order, and a factor of higher degree in
    // the part that is integrated (∫ g(x)·x² dx goes to ∫ g'(x)·x³/3 dx,
    // then to ∫ g''(x)·x⁴/12 dx). The recursion ended only when the step
    // budget was spent.
    if (du.has('Derivative') || du.has('D')) return null;

    // Compute v = antiderivative of dv
    // Use a simple check to avoid infinite recursion
    const v = antiderivativeSimple(dv, index);
    if (!v || v.operator === 'Integrate') return null; // Couldn't integrate dv

    // Integration by parts: u·v - ∫v·du
    const uv = u.mul(v);
    const vdu = v.mul(du);

    // Try to integrate v·du. Reject the result if any part of it is still an
    // unevaluated `Integrate`, not only when the result is one. A sum such
    // as `∫ eˣ·xˣ·ln(x) dx + ∫ eˣ·xˣ dx` is not a solution, and it can hold
    // the integral that was asked. The `simplify()` below, and the
    // evaluation of the result by `Integrate`, then evaluate that integral
    // again, which starts the same integration by parts. This repeated with
    // no end: `∫ eˣ·xˣ dx` overflowed the stack.
    const integralVdu = antiderivativeWithByParts(vdu, index, depth + 1);
    if (!integralVdu || integralVdu.has('Integrate')) return null;

    return uv.sub(integralVdu).simplify();
  } finally {
    byPartsFrames -= 1;
  }
}

/**
 * Is `u` a power that differentiation does not reduce: a power of the index,
 * or of an expression linear in the index, whose exponent is free of the
 * index and is not a positive integer — or a root of such a base? See the
 * use in `tryIntegrationByParts`.
 */
function isNonReducingPower(u: Expression, index: string): boolean {
  if (!isFunction(u)) return false;
  const overIndex = (base: Expression): boolean =>
    sym(base) === index || linearIndexCoefficient(base, index) !== null;
  if (u.operator === 'Sqrt') return overIndex(u.op1);
  if (u.operator === 'Root')
    return overIndex(u.op1) && !u.op2.has(index) && !u.op2.isSame(1);
  if (u.operator !== 'Power') return false;
  const exponent = u.op2;
  if (!overIndex(u.op1) || exponent.has(index)) return false;
  return !(
    isNumber(exponent) &&
    !exponent.isComplex &&
    Number.isInteger(exponent.re) &&
    exponent.re > 0
  );
}

/**
 * Is `factor` a factor of `expr`, or of each term of `expr` when `expr` is a
 * sum? A factor of the numerator of a quotient counts, and a `Negate` is
 * looked through.
 */
function eachTermHasFactor(expr: Expression, factor: Expression): boolean {
  if (expr.isSame(factor)) return true;
  if (isFunction(expr, 'Negate')) return eachTermHasFactor(expr.op1, factor);
  if (isFunction(expr, 'Divide')) return eachTermHasFactor(expr.op1, factor);
  if (isFunction(expr, 'Multiply'))
    return expr.ops.some((op) => op.isSame(factor));
  if (isFunction(expr, 'Add'))
    return expr.ops.every((op) => eachTermHasFactor(op, factor));
  return false;
}

/**
 * If `expr` is linear in `index` (`a·index + b` with `a`, `b` free of the
 * index and `a ≠ 0`), return its slope `a`; otherwise null. `expr` is linear
 * in the index exactly when it mentions the index and its derivative is a
 * nonzero index-free constant.
 */
function linearIndexCoefficient(
  expr: Expression,
  index: string
): Expression | null {
  if (!expr.has(index)) return null;
  const d = differentiate(expr, index);
  if (!d || d.has(index) || d.isSame(0)) return null;
  return d;
}

/**
 * Simple antiderivative without integration by parts (to avoid recursion).
 */
function antiderivativeSimple(
  fn: Expression,
  index: string
): Expression | null {
  const ce = fn.engine;

  // Is it the index?
  if (sym(fn) === index)
    return ce.expr(['Divide', ['Power', fn, 2], 2]).simplify();

  // `Nothing` has no value, so it is not a constant (see the same case in
  // `establishedAntiderivativeInRadians()`).
  if (sym(fn) === 'Nothing') return null;

  // Is it a constant?
  if (!fn.has(index))
    return ce.expr(['Multiply', fn, ce.symbol(index)]).simplify();

  // Basic trig
  if (isFunction(fn, 'Sin') && sym(fn.op1) === index)
    return ce.expr(['Negate', ['Cos', ce.symbol(index)]]);
  if (isFunction(fn, 'Cos') && sym(fn.op1) === index)
    return ce.expr(['Sin', ce.symbol(index)]);
  // Basic trig with a linear argument: ∫sin(a·x+b) dx = −cos(a·x+b)/a and
  // ∫cos(a·x+b) dx = sin(a·x+b)/a. Without this, integration by parts could
  // not take `dv = sin(−x)` or `dv = sin(2x)`, and `∫ x·sin(−x) dx` stayed
  // unevaluated while `∫ −x·sin(x) dx` had a closed form.
  if (isFunction(fn, 'Sin') || isFunction(fn, 'Cos')) {
    const a = linearIndexCoefficient(fn.op1, index);
    if (a) {
      if (fn.operator === 'Cos')
        return ce.function('Divide', [ce.function('Sin', [fn.op1]), a]);
      return ce.function('Negate', [
        ce.function('Divide', [ce.function('Cos', [fn.op1]), a]),
      ]);
    }
  }

  // Exponential with a linear argument: ∫e^{a·x+b} dx = e^{a·x+b}/a.
  // (Covers the plain `e^x` case with a = 1.) The exponent is linear in the
  // index exactly when its derivative is a nonzero index-free constant.
  if (isFunction(fn, 'Exp')) {
    const a = linearIndexCoefficient(fn.op1, index);
    if (a) return fn.div(a).simplify();
  }
  if (isFunction(fn, 'Power') && isLibraryConstant(fn.op1, 'ExponentialE')) {
    const a = linearIndexCoefficient(fn.op2, index);
    if (a) return fn.div(a).simplify();
  }

  // Power rule: x^n -> x^(n+1)/(n+1)
  if (isFunction(fn, 'Power') && sym(fn.op1) === index) {
    const exponent = fn.op2;
    if (!exponent.has(index) && !exponent.isSame(-1)) {
      return ce
        .expr([
          'Divide',
          ['Power', ce.symbol(index), ['Add', exponent, 1]],
          ['Add', exponent, 1],
        ])
        .simplify();
    }
  }

  return null;
}

/**
 * If every factor is the index or a power of the index with an index-free
 * exponent, fold the product into a single power x^(Σα).
 *
 * Canonicalization only combines same-base powers with numeric exponents,
 * so symbolic-exponent products (x^m·x^(2m+2), typical after expanding a
 * binomial with symbolic powers) stay as products — and integration by
 * parts has no shrinking measure for them.
 *
 * Returns null when a factor has another shape or when all exponents are
 * numeric (those products are already folded by canonicalization).
 */
function foldIndexPowers(
  factors: ReadonlyArray<Expression>,
  index: string
): Expression | null {
  if (factors.length < 2) return null;
  const ce = factors[0].engine;
  const exponents: Expression[] = [];
  let symbolic = false;
  for (const f of factors) {
    if (sym(f) === index) exponents.push(ce.One);
    else if (
      isFunction(f, 'Power') &&
      sym(f.op1) === index &&
      !f.op2.has(index)
    ) {
      exponents.push(f.op2);
      if (!isNumber(f.op2)) symbolic = true;
    } else return null;
  }
  if (!symbolic) return null;
  return ce.function('Power', [ce.symbol(index), add(...exponents).evaluate()]);
}

/**
 * Antiderivative with optional integration by parts.
 */
function antiderivativeWithByParts(
  fn: Expression,
  index: string,
  depth: number
): Expression {
  // First try simple antiderivative
  const simple = antiderivativeSimple(fn, index);
  if (simple) return simple;

  // For products, try integration by parts
  if (isFunction(fn, 'Multiply')) {
    const variableFactors = fn.ops.filter((op) => op.has(index));
    if (variableFactors.length >= 2) {
      const result = tryIntegrationByParts(variableFactors, index, depth);
      if (result) {
        // Multiply back any constant factors
        const constantFactors = fn.ops.filter((op) => !op.has(index));
        if (constantFactors.length > 0) {
          return mul(...constantFactors).mul(result);
        }
        return result;
      }
    }
  }

  // Fall back to full antiderivative
  return antiderivative(fn, index);
}

/**
 * Try u-substitution: ∫f(g(x))·g'(x) dx = F(g(x))
 * where F is the antiderivative of f.
 *
 * Returns the result if successful, or null if u-substitution doesn't apply.
 */
function tryUSubstitution(fn: Expression, index: string): Expression | null {
  if (!isFunction(fn, 'Multiply')) return null;

  const ce = fn.engine;
  const factors = fn.ops;

  // Look for a factor that's a composite function f(g(x))
  for (let i = 0; i < factors.length; i++) {
    const factor = factors[i];
    const innerFunc = getInnerFunction(factor, index);
    if (!innerFunc) continue;
    // One step of the budget of `antiderivative()` for each attempt.
    checkDeadline(ce._deadlineFrame);

    const { outer, inner } = innerFunc;

    // Compute g'(x) - the derivative of the inner function
    const innerDerivative = differentiate(inner, index);
    if (!innerDerivative) continue;

    // Get the other factors (what we're matching against g'(x))
    const otherFactors = factors.filter((_, j) => j !== i);
    const otherProduct =
      otherFactors.length === 1 ? otherFactors[0] : mul(...otherFactors);

    // Check if otherProduct = c * g'(x) for some constant c
    const ratio = tryGetConstantRatio(otherProduct, innerDerivative, index);
    if (ratio === null) continue;

    // We have ∫f(g(x))·c·g'(x) dx = c·F(g(x))
    // where F is antiderivative of f

    // Get the antiderivative of the outer function applied to a dummy variable
    const dummy = ce.symbol('_u_');
    const outerAtDummy = applyOuter(outer, dummy, ce);
    const outerAntideriv = antiderivativeSimple(outerAtDummy, '_u_');
    if (!outerAntideriv) continue;

    // Substitute back g(x) for the dummy variable
    const result = outerAntideriv.subs({ _u_: inner });

    // Multiply by the constant ratio
    if (!ratio.isSame(1)) {
      return ratio.mul(result).simplify();
    }
    return result.simplify();
  }

  return null;
}

/**
 * Extract the inner function from a composite function f(g(x)).
 * Returns { outer: f, inner: g(x) } or null if not a composite.
 */
function getInnerFunction(
  expr: Expression,
  index: string
): { outer: string; inner: Expression } | null {
  const op = expr.operator;
  if (!op) return null;

  // Check for trig, exp, log functions with non-trivial argument
  const compositeFunctions = [
    'Sin',
    'Cos',
    'Tan',
    'Sec',
    'Csc',
    'Cot',
    'Exp',
    'Ln',
    'Sinh',
    'Cosh',
    'Tanh',
    'Sqrt',
  ];

  if (compositeFunctions.includes(op) && isFunction(expr) && expr.nops === 1) {
    const inner = expr.op1;
    // Only interesting if inner is more complex than just the variable
    if (sym(inner) === index) return null;
    if (inner.has(index)) {
      return { outer: op, inner };
    }
  }

  // Handle e^(g(x)) which is ['Power', 'ExponentialE', g(x)]
  if (
    op === 'Power' &&
    isFunction(expr) &&
    isLibraryConstant(expr.op1, 'ExponentialE')
  ) {
    const inner = expr.op2;
    // Only interesting if inner is more complex than just the variable
    if (sym(inner) === index) return null;
    if (inner.has(index)) {
      return { outer: 'Exp', inner };
    }
  }

  return null;
}

/**
 * Apply an outer function to an expression.
 */
function applyOuter(
  outer: string,
  arg: Expression,
  ce: Expression['engine']
): Expression {
  // Exp is represented as ['Power', ce.E, arg] in canonical form
  if (outer === 'Exp') {
    return ce.expr(['Power', ce.E, arg]);
  }
  return ce.expr([outer, arg]);
}

/**
 * Try linear substitution: ∫f(ax+b) dx = (1/a)*F(ax+b)
 * Handles cases where the integrand is a composite function with a linear inner function.
 */
function tryLinearSubstitution(
  fn: Expression,
  index: string
): Expression | null {
  const ce = fn.engine;
  const innerInfo = getInnerFunction(fn, index);
  if (!innerInfo) return null;
  // One step of the budget of `antiderivative()` for each attempt.
  checkDeadline(ce._deadlineFrame);

  const { outer, inner } = innerInfo;

  // Check if inner is linear in index: ax + b form
  // or just ax (when b = 0)
  let coefficient: Expression | null = null;

  if (isFunction(inner, 'Multiply')) {
    // Check if it's c*x form
    const factors = inner.ops;
    const varFactor = factors.find((f) => sym(f) === index);
    if (varFactor) {
      const constFactors = factors.filter((f) => f !== varFactor);
      if (constFactors.every((f) => !f.has(index))) {
        coefficient =
          constFactors.length === 1
            ? constFactors[0]
            : ce.expr(['Multiply', ...constFactors]);
      }
    }
  } else if (isFunction(inner, 'Add')) {
    // Check for ax + b form
    const terms = inner.ops;
    let linearTerm: Expression | null = null;
    const constantTerms: Expression[] = [];

    // The coefficient of the index is the sum of the coefficients of all
    // the linear terms: `-2x + 2x` has coefficient `0`, not the `2` of its
    // last term.
    const linearTerms: Expression[] = [];
    for (const term of terms) {
      if (!term.has(index)) {
        constantTerms.push(term);
      } else if (sym(term) === index) {
        linearTerms.push(ce.One);
      } else if (isFunction(term, 'Multiply')) {
        // A product is a linear term only in the form `c·x`. Any other
        // product that mentions the index (`c·x²`, `x·sin(x)`) makes the
        // inner function nonlinear: skipping it would divide by the slope
        // of the other terms only.
        const factors = term.ops;
        const varFactor = factors.find((f) => sym(f) === index);
        if (!varFactor) return null;
        const constFactors = factors.filter((f) => f !== varFactor);
        if (!constFactors.every((f) => !f.has(index))) return null;
        linearTerms.push(
          constFactors.length === 1
            ? constFactors[0]
            : ce.expr(['Multiply', ...constFactors])
        );
      } else {
        // Non-linear term, can't apply linear substitution
        return null;
      }
    }

    if (linearTerms.length === 1) linearTerm = linearTerms[0];
    else if (linearTerms.length > 1)
      linearTerm = ce.function('Add', linearTerms);

    if (linearTerm) {
      coefficient = linearTerm;
    }
  }

  if (!coefficient) return null;

  // A zero coefficient (`sin(0·x + 1)`: canonical form keeps `0·x`, because
  // it is not zero at an infinite `x`) means the inner function does not
  // depend on the index: its value is the sum of its constant terms. The
  // integrand is then a constant, and dividing by the coefficient would give
  // an infinite or NaN result.
  if (coefficient.evaluate().isSame(0)) {
    const terms = isFunction(inner, 'Add')
      ? inner.ops.filter((t) => !t.has(index))
      : [];
    const value = terms.length === 0 ? ce.Zero : add(...terms);
    return ce.function('Multiply', [
      applyOuter(outer, value, ce),
      ce.symbol(index),
    ]);
  }

  // Get the antiderivative of the outer function
  const dummy = ce.symbol('_u_');
  const outerAtDummy = applyOuter(outer, dummy, ce);
  const outerAntideriv = antiderivativeSimple(outerAtDummy, '_u_');
  if (!outerAntideriv) return null;

  // Substitute back the inner function
  const result = outerAntideriv.subs({ _u_: inner });

  // Divide by the coefficient (chain rule)
  return result.div(coefficient).simplify();
}

/**
 * Check if expr1 = c * expr2 for some constant c (w.r.t. index).
 * Returns c if true, null otherwise.
 */
function tryGetConstantRatio(
  expr1: Expression,
  expr2: Expression,
  index: string
): Expression | null {
  const ce = expr1.engine;

  // Simple case: exact match
  if (expr1.isSame(expr2)) return ce.One;

  // No constant `c` gives `expr1 = c·0` for a nonzero `expr1`, and dividing
  // by the zero would give an infinite ratio. A zero `expr2` is the
  // derivative of an inner function that does not depend on the index, such
  // as `0·x + 1` (canonical form keeps `0·x`).
  if (expr2.isSame(0)) return null;

  // Try dividing
  const ratio = expr1.div(expr2).simplify();

  // Check if the ratio is constant (doesn't contain the index)
  if (!ratio.has(index)) {
    return ratio;
  }

  return null;
}

/**
 * Try to integrate cyclic e^x * trig patterns directly.
 * These patterns (e^x * sin(x), e^x * cos(x)) require the "solve for the integral"
 * technique and cannot be solved by standard integration by parts.
 *
 * ∫ e^x * sin(ax+b) dx = (e^x/(a² + 1)) * (sin(ax+b) - a*cos(ax+b))
 * ∫ e^x * cos(ax+b) dx = (e^x/(a² + 1)) * (a*sin(ax+b) + cos(ax+b))
 */
function tryCyclicExpTrigIntegral(
  factors: ReadonlyArray<Expression>,
  index: string
): Expression | null {
  if (factors.length !== 2) return null;

  const ce = factors[0].engine;
  let expFactor: Expression | null = null;
  let trigFactor: Expression | null = null;

  for (const f of factors) {
    // Check for e^x
    if (isFunction(f, 'Exp') && sym(f.op1) === index) {
      expFactor = f;
    } else if (
      isFunction(f, 'Power') &&
      isLibraryConstant(f.op1, 'ExponentialE') &&
      sym(f.op2) === index
    ) {
      expFactor = f;
    }
    // Check for sin(x) or cos(x) or sin(ax+b) or cos(ax+b)
    else if (f.operator === 'Sin' || f.operator === 'Cos') {
      trigFactor = f;
    }
  }

  if (!expFactor || !isFunction(trigFactor)) return null;

  const trigOp = trigFactor.operator as 'Sin' | 'Cos';
  const trigArg = trigFactor.op1;

  // Case 1: sin(x) or cos(x) - simple argument
  if (sym(trigArg) === index) {
    if (trigOp === 'Sin') {
      // ∫ e^x * sin(x) dx = (e^x/2) * (sin(x) - cos(x))
      return ce
        .expr([
          'Multiply',
          ['Rational', 1, 2],
          ['Exp', ce.symbol(index)],
          ['Subtract', ['Sin', ce.symbol(index)], ['Cos', ce.symbol(index)]],
        ])
        .simplify();
    } else {
      // ∫ e^x * cos(x) dx = (e^x/2) * (sin(x) + cos(x))
      return ce
        .expr([
          'Multiply',
          ['Rational', 1, 2],
          ['Exp', ce.symbol(index)],
          ['Add', ['Sin', ce.symbol(index)], ['Cos', ce.symbol(index)]],
        ])
        .simplify();
    }
  }

  // Case 2: sin(ax) where argument is just a*x (Multiply)
  if (isFunction(trigArg, 'Multiply')) {
    // Find the coefficient and the variable
    let coefficient: Expression | null = null;
    let hasIndex = false;

    for (const op of trigArg.ops) {
      if (sym(op) === index) {
        hasIndex = true;
      } else if (!op.has(index)) {
        coefficient = coefficient ? coefficient.mul(op) : op;
      }
    }

    if (hasIndex && coefficient) {
      const a = coefficient;
      // Coefficient: e^x / (a² + 1)
      const expX = ce.expr(['Exp', ce.symbol(index)]);
      const denominator = ce.expr(['Add', ['Power', a.json, 2], 1]);
      const coeff = expX.div(denominator);

      if (trigOp === 'Sin') {
        // ∫ e^x * sin(ax) dx = (e^x/(a²+1)) * (sin(ax) - a*cos(ax))
        const sinPart = trigFactor;
        const cosPart = ce.expr(['Cos', trigArg.json]);
        const result = coeff.mul(sinPart.sub(a.mul(cosPart)));
        return result.simplify();
      } else {
        // ∫ e^x * cos(ax) dx = (e^x/(a²+1)) * (a*sin(ax) + cos(ax))
        const sinPart = ce.expr(['Sin', trigArg.json]);
        const cosPart = trigFactor;
        const result = coeff.mul(a.mul(sinPart).add(cosPart));
        return result.simplify();
      }
    }
  }

  // Case 3: sin(ax+b) or cos(ax+b) - linear argument (Add form)
  const linearCoeffs = getLinearCoefficients(trigArg, index);
  if (linearCoeffs) {
    const { a } = linearCoeffs;
    // Coefficient: e^x / (a² + 1)
    const expX = ce.expr(['Exp', ce.symbol(index)]);
    const denominator = ce.expr(['Add', ['Power', a.json, 2], 1]);
    const coeff = expX.div(denominator);

    if (trigOp === 'Sin') {
      // ∫ e^x * sin(ax+b) dx = (e^x/(a²+1)) * (sin(ax+b) - a*cos(ax+b))
      const sinPart = trigFactor;
      const cosPart = ce.expr(['Cos', trigArg.json]);
      const result = coeff.mul(sinPart.sub(a.mul(cosPart)));
      return result.simplify();
    } else {
      // ∫ e^x * cos(ax+b) dx = (e^x/(a²+1)) * (a*sin(ax+b) + cos(ax+b))
      const sinPart = ce.expr(['Sin', trigArg.json]);
      const cosPart = trigFactor;
      const result = coeff.mul(a.mul(sinPart).add(cosPart));
      return result.simplify();
    }
  }

  return null;
}

/**
 * ∫ P(x)·eˣ·sin(b·x) dx and ∫ P(x)·eˣ·cos(b·x) dx for a polynomial P and a
 * constant b ≠ 0 (no additive phase). The antiderivative has the closed form
 * eˣ·(A(x)·sin(b·x) + B(x)·cos(b·x)) with A, B polynomials of the same degree
 * as P. Differentiating that form and matching gives, for the sin integrand,
 *   A + A′ − b·B = P,   b·A + B + B′ = 0,
 * and for cos the right-hand sides swap (0 and P). Solving degree-by-degree
 * from the top — each step a 2×2 system with determinant 1 + b² — keeps every
 * coefficient exact, with no complex arithmetic and no float leakage.
 *
 * This is the "by-parts composed with the cyclic e·trig solver" case: the pure
 * cyclic solver (`tryCyclicExpTrigIntegral`) is the P = constant instance.
 * Returns null unless the factors are exactly one eˣ, one sin/cos(b·x), and a
 * non-constant polynomial remainder (or if any coefficient is not exact).
 */
function tryPolyExpTrigIntegral(
  factors: ReadonlyArray<Expression>,
  index: string
): Expression | null {
  if (factors.length < 2) return null;
  const ce = factors[0].engine;
  const x = ce.symbol(index);

  let expFactor: Expression | null = null;
  let trigFactor: Expression | null = null;
  const polyFactors: Expression[] = [];
  for (const f of factors) {
    if (
      !expFactor &&
      ((isFunction(f, 'Exp') && sym(f.op1) === index) ||
        (isFunction(f, 'Power') &&
          isLibraryConstant(f.op1, 'ExponentialE') &&
          sym(f.op2) === index))
    )
      expFactor = f;
    else if (!trigFactor && (isFunction(f, 'Sin') || isFunction(f, 'Cos')))
      trigFactor = f;
    else polyFactors.push(f);
  }
  if (!expFactor || !isFunction(trigFactor) || polyFactors.length === 0)
    return null;

  // The trig argument must be b·x with b a non-zero constant (no phase).
  const trigArg = trigFactor.op1;
  const b = trigArg.div(x).simplify();
  if (b.has(index) || b.isSame(0)) return null;

  // The remaining factors must multiply to a polynomial P(x).
  const polyProduct =
    polyFactors.length === 1 ? polyFactors[0] : mul(...polyFactors);
  const pCoeffs = getPolynomialCoefficients(polyProduct, index);
  if (!pCoeffs) return null;
  const n = pCoeffs.length - 1;
  const isSin = trigFactor.operator === 'Sin';

  // Solve for A, B (coefficients aC, bC ascending) descending from degree n.
  const aC: Expression[] = new Array(n + 1).fill(ce.Zero);
  const bC: Expression[] = new Array(n + 1).fill(ce.Zero);
  const det = ce.One.add(b.mul(b)); // 1 + b²
  const p = (i: number): Expression => pCoeffs[i] ?? ce.Zero;
  for (let i = n; i >= 0; i--) {
    const aHi = i + 1 <= n ? aC[i + 1] : ce.Zero;
    const bHi = i + 1 <= n ? bC[i + 1] : ce.Zero;
    // r1 = (sin ? pᵢ : 0) − (i+1)·a₍ᵢ₊₁₎;  r2 = (sin ? 0 : pᵢ) − (i+1)·b₍ᵢ₊₁₎
    const r1 = (isSin ? p(i) : ce.Zero).sub(ce.number(i + 1).mul(aHi));
    const r2 = (isSin ? ce.Zero : p(i)).sub(ce.number(i + 1).mul(bHi));
    // [1, −b; b, 1]·[aᵢ; bᵢ] = [r1; r2]  ⇒  solve with determinant 1 + b²
    aC[i] = r1.add(b.mul(r2)).div(det);
    bC[i] = r2.sub(b.mul(r1)).div(det);
  }

  const buildPoly = (coeffs: Expression[]): Expression => {
    const terms: Expression[] = [];
    for (let i = 0; i <= n; i++) {
      if (coeffs[i].isSame(0)) continue;
      terms.push(
        i === 0
          ? coeffs[i]
          : ce.function('Multiply', [
              coeffs[i],
              ce.function('Power', [x, ce.number(i)]),
            ])
      );
    }
    return terms.length === 0 ? ce.Zero : add(...terms);
  };

  const result = ce
    .function('Exp', [x])
    .mul(
      add(
        buildPoly(aC).mul(ce.function('Sin', [trigArg])),
        buildPoly(bC).mul(ce.function('Cos', [trigArg]))
      )
    )
    .simplify();

  if (hasInexactNumber(result)) return null;
  return result;
}

/** The largest degree of `p` that `tryPolyTimesLinearExpTrig()` accepts. */
const MAX_POLY_TIMES_LINEAR_KERNEL_DEGREE = 200;

/**
 * The largest degree of `p` for which a definite integral of `p(x)·f(a·x +
 * b)` compiles from the closed form of `tryPolyTimesLinearExpTrig()`. The
 * terms of `F(b) − F(a)` reach about `n!/|a|ⁿ⁺¹`, so in double precision the
 * difference cancels: for `∫₀^y x¹⁰⁰·e⁻ˣ dx` it is negative at `y = 20`, and
 * `∞ − ∞` at `y = 1500` (CE-1310). At degree 8 the absolute error stays under
 * `10⁻¹¹` for `|a| ≥ 1`. Above it, the closed form counts in
 * {@link unstableClosedForms}, and the compilation that sees the count
 * change takes its numeric route, as it did before the closed form existed.
 */
const MAX_COMPILED_POLY_KERNEL_DEGREE = 8;

/**
 * The number of closed forms that `tryPolyTimesLinearExpTrig()` gave for a
 * polynomial of degree above {@link MAX_COMPILED_POLY_KERNEL_DEGREE}. The
 * compile route reads it before and after its attempt (`closedFormIntegral`):
 * the rule fires on the integrand as `evaluate()` sees it, after the calls of
 * user functions are inlined.
 */
export const unstableClosedForms = { count: 0 };

/**
 * ∫ p(x)·f(a·x + b) dx for a polynomial `p` and `f` one of exp, sin and cos,
 * with `a` a non-zero constant, in closed form: the result of integration by
 * parts repeated until the derivative of `p` is 0. The by-parts search grows
 * faster than linearly in the degree and spent its whole step budget on
 * `x¹⁰·e⁻ˣ` (CE-1282).
 *
 * The antiderivative is `Q(x)·e^u` for exp, and `A(x)·sin(u) + B(x)·cos(u)`
 * for sin and cos, with polynomials `Q`, `A` and `B` of the degree n of `p`.
 * Their coefficients come from the coefficients `pⱼ` of `p`, from the top
 * coefficient down, by equating the derivative of the antiderivative with
 * the integrand (with `qₙ₊₁ = aₙ₊₁ = bₙ₊₁ = 0`):
 *
 *   exp: Q′ + a·Q = p        qⱼ = (pⱼ − (j+1)·qⱼ₊₁)/a
 *   sin: A′ − a·B = p,       bⱼ = ((j+1)·aⱼ₊₁ − pⱼ)/a,
 *        B′ + a·A = 0        aⱼ = −(j+1)·bⱼ₊₁/a
 *   cos: A′ − a·B = 0,       aⱼ = (pⱼ − (j+1)·bⱼ₊₁)/a,
 *        B′ + a·A = p        bⱼ = (j+1)·aⱼ₊₁/a
 *
 * This takes O(n) operations on coefficients, and the result is expanded:
 * one term `cⱼ·xʲ·f` for each non-zero coefficient. The sum of the n
 * derivatives of `p` times the antiderivatives of f leaves each derivative
 * unexpanded, and the simplification of that sum took more than a minute for
 * `(x² + 1)¹⁰⁰·eˣ` (CE-1671). That sum serves only a `p` with a symbol other
 * than x (see {@link closedFormFromDerivatives}).
 *
 * Returns null unless the factors are exactly one such f and a polynomial.
 */
function tryPolyTimesLinearExpTrig(
  factors: ReadonlyArray<Expression>,
  index: string
): Expression | null {
  if (factors.length < 2) return null;

  let kernel: Expression | null = null;
  let arg: Expression | null = null;
  const polyFactors: Expression[] = [];
  for (const f of factors) {
    if (!kernel && isFunction(f)) {
      const u =
        f.operator === 'Exp' || f.operator === 'Sin' || f.operator === 'Cos'
          ? f.op1
          : f.operator === 'Power' && isLibraryConstant(f.op1, 'ExponentialE')
            ? f.op2
            : null;
      if (u) {
        kernel = f;
        arg = u;
        continue;
      }
    }
    polyFactors.push(f);
  }
  if (!kernel || !arg) return null;
  const a = linearIndexCoefficient(arg, index);
  if (!a) return null;

  const p = polyFactors.length === 1 ? polyFactors[0] : mul(...polyFactors);
  // The degree, read before `p` is expanded: `(x^65536 + 1)^65536` has a
  // degree too large for an array of coefficients. Above the bound, the rule
  // declines.
  const n = polynomialDegree(p, index);
  if (n < 1 || n > MAX_POLY_TIMES_LINEAR_KERNEL_DEGREE) return null;

  // The coefficients of `p` only when they are constants: `getPolynomialCoefficients`
  // expands `p` in every symbol, so `(x + y)⁶⁰` would give a result much
  // larger than the sum of derivatives, and `(x + y + z + w + 1)²⁰` exceeds
  // the term limit of `expand()` and gives no coefficients.
  const pc = p.unknowns.every((s) => s === index)
    ? getPolynomialCoefficients(p, index)
    : null;
  const result = pc
    ? closedFormFromCoefficients(pc, kernel, arg, a, index)
    : closedFormFromDerivatives(p, n, kernel, arg, a, index);
  if (result && n > MAX_COMPILED_POLY_KERNEL_DEGREE)
    unstableClosedForms.count += 1;
  return result;
}

/**
 * The closed form of `tryPolyTimesLinearExpTrig()` from the coefficients
 * `pc` of `p`, by the recurrences of its doc comment. `kernel` is the
 * function f, `arg` its argument `u` and `a` the derivative of `u`.
 */
function closedFormFromCoefficients(
  pc: ReadonlyArray<Expression>,
  kernel: Expression,
  arg: Expression,
  a: Expression,
  index: string
): Expression {
  const ce = kernel.engine;
  // (c − k·d)/a, evaluated so that each coefficient stays one flat value
  const step = (c: Expression, k: number, d: Expression) =>
    ce
      .function('Divide', [
        ce.function('Subtract', [
          c,
          ce.function('Multiply', [ce.number(k), d]),
        ]),
        a,
      ])
      .evaluate();

  // Each entry is a polynomial (its coefficients) and the function it
  // multiplies.
  const parts: [Expression[], Expression][] = [];
  const op = kernel.operator;
  if (op === 'Sin' || op === 'Cos') {
    // `As` and `Bs` are the coefficients of `A` and `B`, from the top down.
    const As: Expression[] = [];
    const Bs: Expression[] = [];
    let aNext: Expression = ce.Zero;
    let bNext: Expression = ce.Zero;
    for (let j = pc.length - 1; j >= 0; j--) {
      const [aj, bj] =
        op === 'Sin'
          ? [step(ce.Zero, j + 1, bNext), step(pc[j], j + 1, aNext).neg()]
          : [step(pc[j], j + 1, bNext), step(ce.Zero, j + 1, aNext).neg()];
      As[j] = aj;
      Bs[j] = bj;
      aNext = aj;
      bNext = bj;
    }
    parts.push(
      [As, ce.function('Sin', [arg])],
      [Bs, ce.function('Cos', [arg])]
    );
  } else {
    const Qs: Expression[] = [];
    let qNext: Expression = ce.Zero;
    for (let j = pc.length - 1; j >= 0; j--) {
      qNext = step(pc[j], j + 1, qNext);
      Qs[j] = qNext;
    }
    parts.push([Qs, kernel]);
  }

  const x = ce.symbol(index);
  const terms: Expression[] = [];
  for (const [cs, f] of parts) {
    for (let j = cs.length - 1; j >= 0; j--) {
      if (cs[j].isSame(0)) continue;
      terms.push(
        j === 0 ? mul(cs[j], f) : mul(cs[j], j === 1 ? x : x.pow(j), f)
      );
    }
  }
  return terms.length === 0 ? ce.Zero : add(...terms).evaluate();
}

/**
 * The closed form of `tryPolyTimesLinearExpTrig()` as the sum of the
 * derivatives of `p` (of degree `n`) times the antiderivatives of f,
 *
 *   ∫ p·f(u) dx = Σₖ (−1)ᵏ p⁽ᵏ⁾(x)·Fₖ₊₁(x),   k = 0 … n,
 *
 * where Fⱼ is the j-th antiderivative of f(u): e^u/aʲ, and for sin and cos
 * the cycle −cos, −sin, cos, sin (sin, −cos, −sin, cos) over aʲ. It serves a
 * polynomial whose coefficients are not constants: each derivative stays
 * unexpanded, so the result is smaller than the expansion in every symbol.
 * Returns null when a derivative is not available.
 */
function closedFormFromDerivatives(
  p: Expression,
  n: number,
  kernel: Expression,
  arg: Expression,
  a: Expression,
  index: string
): Expression | null {
  const ce = kernel.engine;
  // Fⱼ, the j-th antiderivative of the kernel
  const op = kernel.operator;
  const cycle =
    op === 'Sin'
      ? [
          ce.function('Cos', [arg]).neg(),
          ce.function('Sin', [arg]).neg(),
          ce.function('Cos', [arg]),
          ce.function('Sin', [arg]),
        ]
      : op === 'Cos'
        ? [
            ce.function('Sin', [arg]),
            ce.function('Cos', [arg]).neg(),
            ce.function('Sin', [arg]).neg(),
            ce.function('Cos', [arg]),
          ]
        : [kernel];

  const terms: Expression[] = [];
  let derivative: Expression | undefined = p;
  for (let k = 0; k <= n; k++) {
    if (!derivative) return null;
    if (derivative.isSame(0)) break;
    const sign = k % 2 === 0 ? ce.One : ce.NegativeOne;
    terms.push(
      mul(sign.div(a.pow(k + 1)), derivative, cycle[k % cycle.length])
    );
    derivative = differentiate(derivative, index)?.evaluate();
  }
  return add(...terms).evaluate();
}

/**
 * Replace each product of two or more constant factors that multiplies the
 * integration variable (`2·π·x`, `a·b·x`) by one fresh symbol, so that the
 * rules, whose patterns bind the coefficient of `_x` to the single wildcard
 * `_a`, match it: `∫ tan(2πx) dx` and `∫ sin²(πx/180) dx` were left
 * unevaluated while `∫ tan(πx) dx` was not. The returned substitution maps
 * each symbol back to its product. A product whose value is not real is left
 * as it is: the rules that require a real coefficient check its numeric
 * value, which a fresh symbol does not carry.
 */
function collapseLinearCoefficients(
  expr: Expression,
  index: string
): [Expression, Record<string, Expression>] {
  const ce = expr.engine;
  const restore: Record<string, Expression> = {};
  const walk = (e: Expression): Expression => {
    if (!isFunction(e)) return e;
    if (e.operator === 'Multiply' && e.ops.some((op) => sym(op) === index)) {
      const constants = e.ops.filter((op) => !op.has(index));
      const others = e.ops.filter((op) => op.has(index));
      if (constants.length >= 2 && others.length === 1) {
        // A factor that is not real (`i`, or a symbol declared complex) is
        // left as it is: the rules that require a real coefficient check
        // its numeric value, which a fresh symbol does not carry.
        const real = constants.every((c) => {
          if (c.type.matches('imaginary')) return false;
          const value = c.N();
          return !(isNumber(value) && value.isComplex);
        });
        if (real) {
          // A name that neither the expression nor the scope chain knows,
          // so that the symbol is fresh and the restoring substitution
          // touches no other occurrence.
          let n = Object.keys(restore).length + 1;
          let name = `INTEGRALCOEF${n}`;
          while (expr.has(name) || ce.lookupDefinition(name) !== undefined)
            name = `INTEGRALCOEF${++n}`;
          restore[name] = ce.function('Multiply', constants);
          return ce.function('Multiply', [ce.symbol(name), others[0]]);
        }
      }
    }
    const ops = e.ops.map(walk);
    return ops.every((op, i) => op === e.ops[i])
      ? e
      : ce.function(e.operator, ops);
  };
  return [walk(expr), restore];
}

function filter(sub: BoxedSubstitution): boolean {
  for (const [k, v] of Object.entries(sub)) {
    if (k !== 'x' && k !== '_x' && v.has('_x')) return false;
  }
  // A zero coefficient `_a` of `_a·_x` (`sin(0·x + 1)`: canonical form keeps
  // `0·x`) means the matched function does not depend on the index. The
  // rules divide by `_a`, which would give an infinite or NaN result.
  if (sub._a?.isSame(0)) return false;
  return true;
}

/**
 * Whether no coefficient captured by an `Abs` rule is known to be non-real.
 *
 * The antiderivative `u·|u|/(2a)` of `|u|`, with `u = a·x + b`, is valid only
 * for a real `u`: its derivative is `|u|` because `d|u|/du = sgn(u)`, which
 * holds for a real `u` only. For `u = x + i`, `|u| = √(x² + 1)` and the rule
 * gave `√2` for `∫_{−1}^{1} |x + i| dx`, whose value is `√2 + asinh(1)`.
 * A coefficient with no numeric value (an undeclared symbol) is accepted.
 */
function realAbsCoefficients(sub: BoxedSubstitution): boolean {
  for (const key of ['_a', '__b']) {
    const v = sub[key];
    if (v === undefined) continue;
    const terms = isFunction(v, 'Sequence') ? v.ops : [v];
    for (const t of terms) {
      // A constant is checked by its numeric value.
      const n = t.N();
      if (isNumber(n) && n.isComplex) return false;
    }
  }
  return true;
}

const INTEGRATION_RULES: Rule[] = [
  // (ax+b)^n -> \frac{(ax + b)^{n + 1}}{a(n + 1)}
  {
    match: ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], '_n'],
    replace: [
      'Divide',
      ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], ['Add', '_n', 1]],
      ['Multiply', '_a', ['Add', '_n', 1]],
    ],
    condition: (sub) => filter(sub) && !sub._n.isSame(-1),
  },

  // \sqrt{ax + b} -> \frac{2}{3a} (ax + b)^{3/2}
  {
    match: ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], 1 / 2],
    replace: [
      'Divide',
      ['Multiply', 2, ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], 3]],
      ['Multiply', 3, '_a'],
    ],
    condition: (sub) => filter(sub) && isNumber(sub._a),
  },

  // \sqrt[3]{ax + b} -> \frac{3}{4a} (ax + b)^{4/3}
  {
    match: ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], 1 / 3],
    replace: [
      'Divide',
      ['Multiply', 3, ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], 4]],
      ['Multiply', 4, '_a'],
    ],
    condition: (sub) => filter(sub) && isNumber(sub._a),
  },

  // a^x -> \frac{a^x}{\ln(a)} where a is a constant (doesn't contain x)
  {
    match: ['Power', '_a', '_x'],
    replace: ['Divide', ['Power', '_a', '_x'], ['Ln', '_a']],
    condition: (sub) => filter(sub) && !sub._a.has('_x'),
  },

  // |ax + b| -> (ax + b)|ax + b| / (2a).  Valid for all x: differentiating gives
  // (a|ax+b| + a(ax+b)·sign(ax+b)) / (2a) = |ax+b| (since u·sign(u) = |u|).
  {
    match: ['Abs', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      [
        'Multiply',
        ['Add', ['Multiply', '_a', '_x'], '__b'],
        ['Abs', ['Add', ['Multiply', '_a', '_x'], '__b']],
      ],
      ['Multiply', 2, '_a'],
    ],
    condition: (sub) => filter(sub) && realAbsCoefficients(sub),
  },

  // |x + b| -> (x + b)|x + b| / 2 (coefficient of x is implicitly 1)
  {
    match: ['Abs', ['Add', '_x', '__b']],
    replace: [
      'Divide',
      ['Multiply', ['Add', '_x', '__b'], ['Abs', ['Add', '_x', '__b']]],
      2,
    ],
    condition: (sub) =>
      filter(sub) && isSymbol(sub._x) && realAbsCoefficients(sub),
  },

  // |x| -> x|x| / 2
  {
    match: ['Abs', '_x'],
    replace: ['Divide', ['Multiply', '_x', ['Abs', '_x']], 2],
    condition: (sub) => filter(sub) && isSymbol(sub._x),
  },

  // (ax+b)^{-1} -> \ln(ax + b) / a
  {
    match: ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], -1],
    replace: [
      'Divide',
      ['Ln', ['Abs', ['Add', ['Multiply', '_a', '_x'], '__b']]],
      '_a',
    ],
    condition: filter,
  },

  // (x+b)^{-1} -> \ln|x + b| (coefficient of x is implicitly 1)
  {
    match: ['Power', ['Add', '_x', '__b'], -1],
    replace: ['Ln', ['Abs', ['Add', '_x', '__b']]],
    condition: (sub) => filter(sub) && isSymbol(sub._x),
  },

  // 1/(ax + b) -> \ln(ax + b) / a
  {
    match: ['Divide', 1, ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      ['Ln', ['Abs', ['Add', ['Multiply', '_a', '_x'], '__b']]],
      '_a',
    ],
    condition: filter,
  },

  // 1/(x + b) -> \ln|x + b| (coefficient of x is implicitly 1)
  {
    match: ['Divide', 1, ['Add', '_x', '__b']],
    replace: ['Ln', ['Abs', ['Add', '_x', '__b']]],
    condition: (sub) => filter(sub) && isSymbol(sub._x),
  },

  // \ln(ax + b) -> \frac{(ax + b) \ln(ax + b)}{a} - x
  {
    match: ['Ln', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Subtract',
      [
        'Divide',
        [
          'Multiply',
          ['Add', ['Multiply', '_a', '_x'], '__b'],
          ['Ln', ['Add', ['Multiply', '_a', '_x'], '__b']],
        ],
        '_a',
      ],
      '_x',
    ],
    condition: filter,
  },
  // \exp(ax + b) -> \frac{1}{a} \exp(ax + b)
  {
    match: ['Exp', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      ['Exp', ['Add', ['Multiply', '_a', '_x'], '__b']],
      '_a',
    ],
    condition: filter,
  },

  // \sech^2(ax + b) -> \tanh(ax + b) / a
  {
    match: ['Power', ['Sech', ['Add', ['Multiply', '_a', '_x'], '__b']], 2],
    replace: [
      'Divide',
      ['Tanh', ['Add', ['Multiply', '_a', '_x'], '__b']],
      '_a',
    ],
    condition: filter,
  },
  // ∫sin²(ax + b) dx = x/2 − sin(2(ax + b))/(4a)
  {
    match: ['Power', ['Sin', ['Add', ['Multiply', '_a', '_x'], '__b']], 2],
    replace: [
      'Subtract',
      ['Divide', '_x', 2],
      [
        'Divide',
        ['Sin', ['Multiply', 2, ['Add', ['Multiply', '_a', '_x'], '__b']]],
        ['Multiply', 4, '_a'],
      ],
    ],
    condition: filter,
  },
  // ∫cos²(ax + b) dx = x/2 + sin(2(ax + b))/(4a)
  {
    match: ['Power', ['Cos', ['Add', ['Multiply', '_a', '_x'], '__b']], 2],
    replace: [
      'Add',
      ['Divide', '_x', 2],
      [
        'Divide',
        ['Sin', ['Multiply', 2, ['Add', ['Multiply', '_a', '_x'], '__b']]],
        ['Multiply', 4, '_a'],
      ],
    ],
    condition: filter,
  },
  // \sin(ax + b) -> -\cos(ax + b) / a
  {
    match: ['Sin', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      ['Negate', ['Cos', ['Add', ['Multiply', '_a', '_x'], '__b']]],
      '_a',
    ],
    condition: filter,
  },
  // \cos(ax + b) -> \sin(ax + b) / a
  {
    match: ['Cos', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      ['Sin', ['Add', ['Multiply', '_a', '_x'], '__b']],
      '_a',
    ],
    condition: filter,
  },
  // \tan(ax + b) -> \ln(\sec(ax + b)) / a
  {
    match: ['Tan', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      ['Ln', ['Abs', ['Sec', ['Add', ['Multiply', '_a', '_x'], '__b']]]],
      '_a',
    ],
    condition: filter,
  },
  // \sec(ax + b) -> \ln(\sec(ax + b) + \tan(ax + b)) / a
  {
    match: ['Sec', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      [
        'Ln',
        [
          'Abs',
          [
            'Add',
            ['Sec', ['Add', ['Multiply', '_a', '_x'], '__b']],
            ['Tan', ['Add', ['Multiply', '_a', '_x'], '__b']],
          ],
        ],
      ],
      '_a',
    ],
    condition: filter,
  },
  // \csc(ax + b) -> -\ln(\csc(ax + b) + \cot(ax + b)) / a
  {
    match: ['Csc', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      [
        'Negate',
        [
          'Ln',
          [
            'Abs',
            [
              'Add',
              ['Csc', ['Add', ['Multiply', '_a', '_x'], '__b']],
              ['Cot', ['Add', ['Multiply', '_a', '_x'], '__b']],
            ],
          ],
        ],
      ],
      '_a',
    ],
    condition: filter,
  },
  // \cot(ax + b) -> \ln|\sin(ax + b)| / a — positive: d/dx ln|sin x| is
  // cos x / sin x = cot x. (This rule carried a spurious `Negate` — the sign
  // of the `\tan` rule above, whose antiderivative is −ln|cos| — so
  // ∫₀² cot t dt evaluated to −∞ instead of +∞.)
  {
    match: ['Cot', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      ['Ln', ['Abs', ['Sin', ['Add', ['Multiply', '_a', '_x'], '__b']]]],
      '_a',
    ],
    condition: filter,
  },

  // \sec^2(ax + b) -> \tan(ax + b) / a
  {
    match: ['Power', ['Sec', ['Add', ['Multiply', '_a', '_x'], '__b']], 2],
    replace: [
      'Divide',
      ['Tan', ['Add', ['Multiply', '_a', '_x'], '__b']],
      '_a',
    ],
    condition: filter,
  },
  // \csc^2(ax + b) -> -\cot(ax + b) / a
  {
    match: ['Power', ['Csc', ['Add', ['Multiply', '_a', '_x'], '__b']], 2],
    replace: [
      'Divide',
      ['Negate', ['Cot', ['Add', ['Multiply', '_a', '_x'], '__b']]],
      '_a',
    ],
    condition: filter,
  },
  // \sec(ax + b) \tan(ax + b) -> \sec(ax + b) / a
  {
    match: [
      'Multiply',
      ['Sec', ['Add', ['Multiply', '_a', '_x'], '__b']],
      ['Tan', ['Add', ['Multiply', '_a', '_x'], '__b']],
    ],
    replace: [
      'Divide',
      ['Sec', ['Add', ['Multiply', '_a', '_x'], '__b']],
      '_a',
    ],
    condition: filter,
  },
  // \csc(ax + b) \cot(ax + b) -> -\csc(ax + b) / a
  {
    match: [
      'Multiply',
      ['Csc', ['Add', ['Multiply', '_a', '_x'], '__b']],
      ['Cot', ['Add', ['Multiply', '_a', '_x'], '__b']],
    ],
    replace: [
      'Divide',
      ['Negate', ['Csc', ['Add', ['Multiply', '_a', '_x'], '__b']]],
      '_a',
    ],
    condition: filter,
  },

  // \sinh(ax + b) -> \frac{1}{a} \cosh(ax + b): d/dx cosh x = sinh x. (The
  // rule used to answer ln|cosh|, the antiderivative of TANH, not of sinh.)
  {
    match: ['Sinh', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      ['Cosh', ['Add', ['Multiply', '_a', '_x'], '__b']],
      '_a',
    ],
    condition: filter,
  },
  // \cosh(ax + b) -> \frac{1}{a} \sinh(ax + b): d/dx sinh x = cosh x. (The
  // rule used to answer ln|sinh|, the antiderivative of COTH, not of cosh.)
  {
    match: ['Cosh', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      ['Sinh', ['Add', ['Multiply', '_a', '_x'], '__b']],
      '_a',
    ],
    condition: filter,
  },
  // \tanh(ax + b) -> \frac{1}{a} \ln(\cosh(ax + b)): d/dx ln(cosh x) is
  // sinh x / cosh x = tanh x (cosh is positive, so no absolute value). The
  // rule used to answer ln|sech| — the NEGATIVE of this — mirroring the
  // circular `\tan -> ln|sec|`, where the sign comes from cos' derivative
  // being -sin; cosh's derivative is +sinh.
  {
    match: ['Tanh', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      ['Ln', ['Cosh', ['Add', ['Multiply', '_a', '_x'], '__b']]],
      '_a',
    ],
    condition: filter,
  },
  // \sech(ax + b) -> \frac{1}{a} \arctan(\sinh(ax + b)) (the Gudermannian):
  // d/dx arctan(sinh x) = cosh x / (1 + sinh² x) = cosh x / cosh² x = sech x.
  // The rule used to answer ln|tanh|, whose derivative is 2 csch(2x), not
  // sech — the circular `\sec -> ln|sec + tan|` has no hyperbolic analogue
  // of that shape.
  {
    match: ['Sech', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      ['Arctan', ['Sinh', ['Add', ['Multiply', '_a', '_x'], '__b']]],
      '_a',
    ],
    condition: filter,
  },
  // \csch(ax + b) -> -\frac{1}{a} \ln|\coth((ax + b)/2)| (equivalently
  // ln|tanh((ax + b)/2)|/a): the argument is HALVED, as in the circular
  // `\csc -> -ln|csc + cot|` = ln|tan(x/2)|. The rule used to keep the full
  // argument, whose derivative is 2 csch(2x), not csch x.
  {
    match: ['Csch', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      [
        'Negate',
        [
          'Ln',
          [
            'Abs',
            ['Coth', ['Divide', ['Add', ['Multiply', '_a', '_x'], '__b'], 2]],
          ],
        ],
      ],
      '_a',
    ],
    condition: filter,
  },
  // \coth(ax + b) -> -\frac{1}{a} \ln(\csch(ax + b))
  {
    match: ['Coth', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      [
        'Negate',
        ['Ln', ['Abs', ['Csch', ['Add', ['Multiply', '_a', '_x'], '__b']]]],
      ],
      '_a',
    ],
    condition: filter,
  },
  // The inverse hyperbolic functions, by parts: ∫ f(u) du = u·f(u) − ∫ u·f′(u) du
  // with u = ax + b. (Every rule in this block used to answer the LOGARITHMIC
  // DEFINITION of the function — `arsinh u = ln(u + √(u² + 1))` — as if it were
  // its antiderivative, so `∫ arsinh t dt` evaluated to `arsinh t`; the
  // by-parts forms below are each verified by differentiation in
  // `calculus.test.ts`.)
  // \arsinh(ax + b) -> (u·arsinh(u) − √(u² + 1)) / a
  {
    match: ['Arsinh', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      [
        'Subtract',
        [
          'Multiply',
          ['Add', ['Multiply', '_a', '_x'], '__b'],
          ['Arsinh', ['Add', ['Multiply', '_a', '_x'], '__b']],
        ],
        [
          'Sqrt',
          ['Add', ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], 2], 1],
        ],
      ],
      '_a',
    ],
    condition: filter,
  },
  // \arcosh(ax + b) -> (u·arcosh(u) − √(u − 1)·√(u + 1)) / a
  // Not √(u² − 1): for u < −1 the derivative of the principal arcosh is
  // 1/(√(u − 1)·√(u + 1)) = −1/√(u² − 1), so only the split product cancels.
  {
    match: ['Arcosh', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      [
        'Subtract',
        [
          'Multiply',
          ['Add', ['Multiply', '_a', '_x'], '__b'],
          ['Arcosh', ['Add', ['Multiply', '_a', '_x'], '__b']],
        ],
        [
          'Multiply',
          ['Sqrt', ['Subtract', ['Add', ['Multiply', '_a', '_x'], '__b'], 1]],
          ['Sqrt', ['Add', ['Add', ['Multiply', '_a', '_x'], '__b'], 1]],
        ],
      ],
      '_a',
    ],
    condition: filter,
  },
  // \artanh(ax + b) -> (u·artanh(u) + ½·ln(1 − u²)) / a
  {
    match: ['Artanh', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      [
        'Add',
        [
          'Multiply',
          ['Add', ['Multiply', '_a', '_x'], '__b'],
          ['Artanh', ['Add', ['Multiply', '_a', '_x'], '__b']],
        ],
        [
          'Multiply',
          ['Rational', 1, 2],
          [
            'Ln',
            [
              'Subtract',
              1,
              ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], 2],
            ],
          ],
        ],
      ],
      '_a',
    ],
    condition: filter,
  },
  // \arcoth(ax + b) -> (u·arcoth(u) + ½·ln(u² − 1)) / a
  {
    match: ['Arcoth', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      [
        'Add',
        [
          'Multiply',
          ['Add', ['Multiply', '_a', '_x'], '__b'],
          ['Arcoth', ['Add', ['Multiply', '_a', '_x'], '__b']],
        ],
        [
          'Multiply',
          ['Rational', 1, 2],
          [
            'Ln',
            [
              'Subtract',
              ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], 2],
              1,
            ],
          ],
        ],
      ],
      '_a',
    ],
    condition: filter,
  },
  // With v = arsech(u), ∫v du = u·v − ∫sech(v) dv = u·v + 2 atan(exp(−v)).
  // The last term tends to zero from both sides of u = 0. Replacing it
  // with arcsin(u) reverses the sign of its imaginary part for u < −1.
  {
    match: ['Arsech', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      [
        'Add',
        [
          'Multiply',
          ['Add', ['Multiply', '_a', '_x'], '__b'],
          ['Arsech', ['Add', ['Multiply', '_a', '_x'], '__b']],
        ],
        [
          'Multiply',
          2,
          [
            'Arctan',
            [
              'Exp',
              ['Negate', ['Arsech', ['Add', ['Multiply', '_a', '_x'], '__b']]],
            ],
          ],
        ],
      ],
      '_a',
    ],
    condition: filter,
  },
  // \arcsch(ax + b) -> (u·arcsch(u) + arsinh|u|) / a — the absolute value keeps the by-parts term's derivative, −sgn(u)/√(1 + u²), cancelled on both sides of 0
  {
    match: ['Arcsch', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      [
        'Add',
        [
          'Multiply',
          ['Add', ['Multiply', '_a', '_x'], '__b'],
          ['Arcsch', ['Add', ['Multiply', '_a', '_x'], '__b']],
        ],
        ['Arsinh', ['Abs', ['Add', ['Multiply', '_a', '_x'], '__b']]],
      ],
      '_a',
    ],
    condition: filter,
  },
  // \arctan(ax + b) -> (1/a) * [(ax+b)*arctan(ax+b) - (1/2)*ln(1+(ax+b)^2)]
  {
    match: ['Arctan', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      [
        'Subtract',
        [
          'Multiply',
          ['Add', ['Multiply', '_a', '_x'], '__b'],
          ['Arctan', ['Add', ['Multiply', '_a', '_x'], '__b']],
        ],
        [
          'Multiply',
          ['Rational', 1, 2],
          [
            'Ln',
            ['Add', 1, ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], 2]],
          ],
        ],
      ],
      '_a',
    ],
    condition: filter,
  },
  // \arccos(ax + b) -> (1/a) * [(ax+b)*arccos(ax+b) - sqrt(1-(ax+b)^2)]
  {
    match: ['Arccos', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      [
        'Subtract',
        [
          'Multiply',
          ['Add', ['Multiply', '_a', '_x'], '__b'],
          ['Arccos', ['Add', ['Multiply', '_a', '_x'], '__b']],
        ],
        [
          'Sqrt',
          [
            'Subtract',
            1,
            ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], 2],
          ],
        ],
      ],
      '_a',
    ],
    condition: filter,
  },
  // \arcsin(ax + b) -> (1/a) * [(ax+b)*arcsin(ax+b) + sqrt(1-(ax+b)^2)]
  {
    match: ['Arcsin', ['Add', ['Multiply', '_a', '_x'], '__b']],
    replace: [
      'Divide',
      [
        'Add',
        [
          'Multiply',
          ['Add', ['Multiply', '_a', '_x'], '__b'],
          ['Arcsin', ['Add', ['Multiply', '_a', '_x'], '__b']],
        ],
        [
          'Sqrt',
          [
            'Subtract',
            1,
            ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], 2],
          ],
        ],
      ],
      '_a',
    ],
    condition: filter,
  },

  //
  // Inverse trig integrals (producing inverse trig functions)
  //

  // 1/(1 + (ax+b)^2) -> arctan(ax+b) / a
  // Canonical form: ['Divide', 1, ['Add', ['Power', ...], 1]]
  {
    match: [
      'Divide',
      1,
      ['Add', ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], 2], 1],
    ],
    replace: [
      'Divide',
      ['Arctan', ['Add', ['Multiply', '_a', '_x'], '__b']],
      '_a',
    ],
    condition: filter,
  },
  // Also try with 1 first (non-canonical)
  {
    match: [
      'Divide',
      1,
      ['Add', 1, ['Power', ['Add', ['Multiply', '_a', '_x'], '__b'], 2]],
    ],
    replace: [
      'Divide',
      ['Arctan', ['Add', ['Multiply', '_a', '_x'], '__b']],
      '_a',
    ],
    condition: filter,
  },

  //
  // Additional hyperbolic integrals
  //

  // \csch^2(ax + b) -> -\coth(ax + b) / a
  {
    match: ['Power', ['Csch', ['Add', ['Multiply', '_a', '_x'], '__b']], 2],
    replace: [
      'Divide',
      ['Negate', ['Coth', ['Add', ['Multiply', '_a', '_x'], '__b']]],
      '_a',
    ],
    condition: filter,
  },
  // \sech(ax + b) \tanh(ax + b) -> -\sech(ax + b) / a
  {
    match: [
      'Multiply',
      ['Sech', ['Add', ['Multiply', '_a', '_x'], '__b']],
      ['Tanh', ['Add', ['Multiply', '_a', '_x'], '__b']],
    ],
    replace: [
      'Divide',
      ['Negate', ['Sech', ['Add', ['Multiply', '_a', '_x'], '__b']]],
      '_a',
    ],
    condition: filter,
  },
  // \csch(ax + b) \coth(ax + b) -> -\csch(ax + b) / a
  {
    match: [
      'Multiply',
      ['Csch', ['Add', ['Multiply', '_a', '_x'], '__b']],
      ['Coth', ['Add', ['Multiply', '_a', '_x'], '__b']],
    ],
    replace: [
      'Divide',
      ['Negate', ['Csch', ['Add', ['Multiply', '_a', '_x'], '__b']]],
      '_a',
    ],
    condition: filter,
  },

  //
  // Cyclic integration patterns (e^x with trig functions)
  // These require the "solve for the integral" technique
  //

  // e^x * sin(x) -> (e^x/2)(sin(x) - cos(x))
  {
    match: ['Multiply', ['Exp', '_x'], ['Sin', '_x']],
    replace: [
      'Multiply',
      ['Rational', 1, 2],
      ['Exp', '_x'],
      ['Subtract', ['Sin', '_x'], ['Cos', '_x']],
    ],
    condition: (sub) => filter(sub) && isSymbol(sub._x),
  },

  // e^x * cos(x) -> (e^x/2)(sin(x) + cos(x))
  {
    match: ['Multiply', ['Exp', '_x'], ['Cos', '_x']],
    replace: [
      'Multiply',
      ['Rational', 1, 2],
      ['Exp', '_x'],
      ['Add', ['Sin', '_x'], ['Cos', '_x']],
    ],
    condition: (sub) => filter(sub) && isSymbol(sub._x),
  },

  // sin(x) * e^x -> (e^x/2)(sin(x) - cos(x)) (commuted order)
  {
    match: ['Multiply', ['Sin', '_x'], ['Exp', '_x']],
    replace: [
      'Multiply',
      ['Rational', 1, 2],
      ['Exp', '_x'],
      ['Subtract', ['Sin', '_x'], ['Cos', '_x']],
    ],
    condition: (sub) => filter(sub) && isSymbol(sub._x),
  },

  // cos(x) * e^x -> (e^x/2)(sin(x) + cos(x)) (commuted order)
  {
    match: ['Multiply', ['Cos', '_x'], ['Exp', '_x']],
    replace: [
      'Multiply',
      ['Rational', 1, 2],
      ['Exp', '_x'],
      ['Add', ['Sin', '_x'], ['Cos', '_x']],
    ],
    condition: (sub) => filter(sub) && isSymbol(sub._x),
  },

  // e^x * sin(ax) -> (e^x/(a² + 1))(sin(ax) - a*cos(ax)) (no constant term)
  {
    match: ['Multiply', ['Exp', '_x'], ['Sin', ['Multiply', '_a', '_x']]],
    replace: [
      'Multiply',
      ['Divide', ['Exp', '_x'], ['Add', ['Power', '_a', 2], 1]],
      [
        'Subtract',
        ['Sin', ['Multiply', '_a', '_x']],
        ['Multiply', '_a', ['Cos', ['Multiply', '_a', '_x']]],
      ],
    ],
    condition: filter,
  },

  // e^x * cos(ax) -> (e^x/(a² + 1))(a*sin(ax) + cos(ax)) (no constant term)
  {
    match: ['Multiply', ['Exp', '_x'], ['Cos', ['Multiply', '_a', '_x']]],
    replace: [
      'Multiply',
      ['Divide', ['Exp', '_x'], ['Add', ['Power', '_a', 2], 1]],
      [
        'Add',
        ['Multiply', '_a', ['Sin', ['Multiply', '_a', '_x']]],
        ['Cos', ['Multiply', '_a', '_x']],
      ],
    ],
    condition: filter,
  },

  // sin(ax) * e^x -> (e^x/(a² + 1))(sin(ax) - a*cos(ax)) (commuted)
  {
    match: ['Multiply', ['Sin', ['Multiply', '_a', '_x']], ['Exp', '_x']],
    replace: [
      'Multiply',
      ['Divide', ['Exp', '_x'], ['Add', ['Power', '_a', 2], 1]],
      [
        'Subtract',
        ['Sin', ['Multiply', '_a', '_x']],
        ['Multiply', '_a', ['Cos', ['Multiply', '_a', '_x']]],
      ],
    ],
    condition: filter,
  },

  // cos(ax) * e^x -> (e^x/(a² + 1))(a*sin(ax) + cos(ax)) (commuted)
  {
    match: ['Multiply', ['Cos', ['Multiply', '_a', '_x']], ['Exp', '_x']],
    replace: [
      'Multiply',
      ['Divide', ['Exp', '_x'], ['Add', ['Power', '_a', 2], 1]],
      [
        'Add',
        ['Multiply', '_a', ['Sin', ['Multiply', '_a', '_x']]],
        ['Cos', ['Multiply', '_a', '_x']],
      ],
    ],
    condition: filter,
  },

  // General case: e^x * sin(ax + b) -> (e^x/(a² + 1))(sin(ax+b) - a*cos(ax+b))
  {
    match: [
      'Multiply',
      ['Exp', '_x'],
      ['Sin', ['Add', ['Multiply', '_a', '_x'], '__b']],
    ],
    replace: [
      'Multiply',
      ['Divide', ['Exp', '_x'], ['Add', ['Power', '_a', 2], 1]],
      [
        'Subtract',
        ['Sin', ['Add', ['Multiply', '_a', '_x'], '__b']],
        ['Multiply', '_a', ['Cos', ['Add', ['Multiply', '_a', '_x'], '__b']]],
      ],
    ],
    condition: filter,
  },

  // General case: e^x * cos(ax + b) -> (e^x/(a² + 1))(a*sin(ax+b) + cos(ax+b))
  {
    match: [
      'Multiply',
      ['Exp', '_x'],
      ['Cos', ['Add', ['Multiply', '_a', '_x'], '__b']],
    ],
    replace: [
      'Multiply',
      ['Divide', ['Exp', '_x'], ['Add', ['Power', '_a', 2], 1]],
      [
        'Add',
        ['Multiply', '_a', ['Sin', ['Add', ['Multiply', '_a', '_x'], '__b']]],
        ['Cos', ['Add', ['Multiply', '_a', '_x'], '__b']],
      ],
    ],
    condition: filter,
  },

  // Commuted order: sin(ax + b) * e^x
  {
    match: [
      'Multiply',
      ['Sin', ['Add', ['Multiply', '_a', '_x'], '__b']],
      ['Exp', '_x'],
    ],
    replace: [
      'Multiply',
      ['Divide', ['Exp', '_x'], ['Add', ['Power', '_a', 2], 1]],
      [
        'Subtract',
        ['Sin', ['Add', ['Multiply', '_a', '_x'], '__b']],
        ['Multiply', '_a', ['Cos', ['Add', ['Multiply', '_a', '_x'], '__b']]],
      ],
    ],
    condition: filter,
  },

  // Commuted order: cos(ax + b) * e^x
  {
    match: [
      'Multiply',
      ['Cos', ['Add', ['Multiply', '_a', '_x'], '__b']],
      ['Exp', '_x'],
    ],
    replace: [
      'Multiply',
      ['Divide', ['Exp', '_x'], ['Add', ['Power', '_a', 2], 1]],
      [
        'Add',
        ['Multiply', '_a', ['Sin', ['Add', ['Multiply', '_a', '_x'], '__b']]],
        ['Cos', ['Add', ['Multiply', '_a', '_x'], '__b']],
      ],
    ],
    condition: filter,
  },
];

/**
 * Check if an expression is a linear function of the variable (ax + b form).
 * Returns the coefficients { a, b } if it is, null otherwise.
 */
function getLinearCoefficients(
  expr: Expression,
  index: string
): { a: Expression; b: Expression } | null {
  const ce = expr.engine;

  // Just the variable: x -> a=1, b=0
  if (sym(expr) === index) {
    return { a: ce.One, b: ce.Zero };
  }

  // A bare c·x with no constant term (e.g. 2x) — linear with intercept 0.
  if (isFunction(expr, 'Multiply')) {
    const varFactor = expr.ops.find((f) => sym(f) === index);
    const rest = expr.ops.filter((f) => sym(f) !== index);
    if (varFactor && rest.every((f) => !f.has(index))) {
      const coeff =
        rest.length === 0 ? ce.One : rest.length === 1 ? rest[0] : mul(...rest);
      return { a: coeff, b: ce.Zero };
    }
  }

  // Must be an Add expression
  if (!isFunction(expr, 'Add')) return null;

  const ops = expr.ops;
  let a: Expression | null = null;
  let b: Expression = ce.Zero;

  for (const rawOp of ops) {
    // Unwrap a leading Negate into a −1 sign (the −x in `2 − x` is
    // `Negate(x)`, not `Multiply(-1, x)`).
    const neg = isFunction(rawOp, 'Negate');
    const op = neg ? rawOp.op1 : rawOp;
    const sign = neg ? ce.NegativeOne : ce.One;

    if (!op.has(index)) {
      // Constant term
      b = b.add(sign.mul(op));
    } else if (sym(op) === index) {
      // Just x (coefficient 1)
      a = a ? a.add(sign) : sign;
    } else if (isFunction(op, 'Multiply')) {
      // Check for c*x form
      const factors = op.ops;
      const varFactor = factors.find((f) => sym(f) === index);
      if (varFactor) {
        const constFactors = factors.filter((f) => sym(f) !== index);
        if (constFactors.every((f) => !f.has(index))) {
          const coeff =
            constFactors.length === 1 ? constFactors[0] : mul(...constFactors);
          const signedCoeff = sign.mul(coeff);
          a = a ? a.add(signedCoeff) : signedCoeff;
        } else {
          // Not a linear term
          return null;
        }
      } else {
        // Variable appears in non-linear way
        return null;
      }
    } else {
      // Not a linear term (e.g., x^2, sin(x), etc.)
      return null;
    }
  }

  if (a === null) return null; // No variable term found

  return { a, b };
}

/**
 * Extract coefficients from a quadratic expression ax² + bx + c.
 * Returns null if the expression is not quadratic in the given variable.
 */
function getQuadraticCoefficients(
  expr: Expression,
  index: string
): { a: Expression; b: Expression; c: Expression } | null {
  const ce = expr.engine;

  // Must be an Add expression (or equivalent)
  if (expr.operator !== 'Add') {
    // Check if it's just x² or c*x²
    if (
      isFunction(expr, 'Power') &&
      sym(expr.op1) === index &&
      expr.op2.isSame(2)
    ) {
      return { a: ce.One, b: ce.Zero, c: ce.Zero };
    }
    if (isFunction(expr, 'Multiply')) {
      const factors = expr.ops;
      const powerFactor = factors.find(
        (f) => isFunction(f, 'Power') && sym(f.op1) === index && f.op2.isSame(2)
      );
      if (powerFactor) {
        const constFactors = factors.filter((f) => f !== powerFactor);
        const coeff =
          constFactors.length === 0
            ? ce.One
            : constFactors.length === 1
              ? constFactors[0]
              : ce.expr(['Multiply', ...constFactors]);
        if (!coeff.has(index)) {
          return { a: coeff, b: ce.Zero, c: ce.Zero };
        }
      }
    }
    return null;
  }

  if (!isFunction(expr)) return null;
  const ops = expr.ops;
  let a: Expression = ce.Zero; // coefficient of x²
  let b: Expression = ce.Zero; // coefficient of x
  let c: Expression = ce.Zero; // constant term

  for (const rawOp of ops) {
    // Unwrap a leading Negate into a −1 sign on the term. The canonical form
    // of e.g. `x² − x + 1` represents the −x term as `Negate(x)` (not
    // `Multiply(-1, x)`), which the cases below would otherwise reject —
    // sending rational integrands like 1/(x³+1) to the numeric fallback and
    // leaking float coefficients.
    const neg = isFunction(rawOp, 'Negate');
    const op = neg ? rawOp.op1 : rawOp;
    const sign = neg ? ce.NegativeOne : ce.One;

    if (!op.has(index)) {
      // Constant term
      c = c.add(sign.mul(op));
    } else if (sym(op) === index) {
      // Just x (coefficient 1 for linear term)
      b = b.add(sign);
    } else if (
      isFunction(op, 'Power') &&
      sym(op.op1) === index &&
      op.op2.isSame(2)
    ) {
      // x² term
      a = a.add(sign);
    } else if (isFunction(op, 'Multiply')) {
      const factors = op.ops;
      // Check for c*x² form
      const powerFactor = factors.find(
        (f) => isFunction(f, 'Power') && sym(f.op1) === index && f.op2.isSame(2)
      );
      if (powerFactor) {
        const constFactors = factors.filter((f) => f !== powerFactor);
        if (constFactors.every((f) => !f.has(index))) {
          const coeff =
            constFactors.length === 0
              ? ce.One
              : constFactors.length === 1
                ? constFactors[0]
                : ce.expr(['Multiply', ...constFactors]);
          a = a.add(sign.mul(coeff));
          continue;
        }
      }
      // Check for c*x form (linear term)
      const varFactor = factors.find((f) => sym(f) === index);
      if (varFactor) {
        const constFactors = factors.filter((f) => sym(f) !== index);
        if (constFactors.every((f) => !f.has(index))) {
          const coeff =
            constFactors.length === 0
              ? ce.One
              : constFactors.length === 1
                ? constFactors[0]
                : ce.expr(['Multiply', ...constFactors]);
          b = b.add(sign.mul(coeff));
          continue;
        }
      }
      // Not a valid quadratic term
      return null;
    } else {
      // Not a quadratic expression
      return null;
    }
  }

  // Must have non-zero x² coefficient to be quadratic
  if (a.isSame(0)) return null;

  return { a: a.simplify(), b: b.simplify(), c: c.simplify() };
}

/** Calculate the antiderivative of fn, as an expression (not a function) */
/** True if any number literal in the expression tree is inexact (a float). */
function hasInexactNumber(expr: Expression): boolean {
  if (isNumber(expr) && !expr.isExact) return true;
  if (isFunction(expr)) return expr.ops.some(hasInexactNumber);
  return false;
}

/**
 * ∫ (B·x + C)/(x² + b·x + c) dx for an irreducible quadratic (4c − b² > 0):
 *
 *   (B/2)·ln(x²+bx+c) + (C − B·b/2)·(2/√(4c−b²))·arctan((2x+b)/√(4c−b²))
 *
 * The quadratic is positive-definite when irreducible, so no Abs is needed.
 * For b = 0 the first term vanishes when B = 0 (the pure-arctan case).
 * Coefficients are kept symbolic; the biquadratic caller guards against
 * float leakage in the assembled result.
 */
function integrateLinearOverIrreducibleQuadratic(
  B: Expression,
  C: Expression,
  b: Expression,
  c: Expression,
  index: string
): Expression {
  const ce = B.engine;
  const x = ce.symbol(index);
  // Omit the b·x term when b = 0: canonical Multiply(0, x) stays `0·x` (since
  // 0·∞ = NaN), which would surface as `x² + 0x + c` inside the Ln.
  const quadTerms = [ce.function('Power', [x, ce.number(2)])];
  if (!b.isSame(0)) quadTerms.push(ce.function('Multiply', [b, x]));
  quadTerms.push(c);
  const quad = ce.function('Add', quadTerms);
  // (B/2)·ln(x²+bx+c)
  const lnTerm = B.div(ce.number(2)).mul(ce.function('Ln', [quad]));
  // (C − B·b/2)·(2/√(4c−b²))·arctan((2x+b)/√(4c−b²))
  const fourCMinusB2 = ce.number(4).mul(c).sub(b.mul(b)).simplify();
  const sqrtDisc = ce.function('Sqrt', [fourCMinusB2]).simplify();
  const arctanArg = ce
    .function('Add', [ce.function('Multiply', [ce.number(2), x]), b])
    .div(sqrtDisc);
  const arctanCoeff = C.sub(B.mul(b).div(ce.number(2))).mul(
    ce.number(2).div(sqrtDisc)
  );
  const arctanTerm = arctanCoeff.mul(ce.function('Arctan', [arctanArg]));
  return add(lnTerm, arctanTerm);
}

/**
 * ∫ N(x)/(A·x⁴ + B·x² + C) dx for a biquadratic denominator (only even
 * powers) with no real roots (q = C/A > 0), by factoring it into two real
 * irreducible quadratics and integrating each (β·x + γ)/(x²+b·x+c) piece.
 *
 * Substituting z = x² gives z² + p·z + q (p = B/A, q = C/A), discriminant
 * Δ = p² − 4q. Two real factorizations arise:
 *   • Δ < 0 → conjugate complex z-roots → (x²+s·x+t)(x²−s·x+t), with
 *     t = √q and s = √(2t − p).   [e.g. x⁴+1 → (x²+√2x+1)(x²−√2x+1)]
 *   • Δ ≥ 0, p > 0 → real positive z-roots → (x²+f₁)(x²+f₂), with
 *     f₁,f₂ = (p ± √Δ)/2.   [e.g. x⁴+5x²+4 → (x²+1)(x²+4)]
 * (Δ ≥ 0 with p ≤ 0 means real linear roots — handled by the root paths.)
 *
 * `Factor`/`findUnivariateRoots` leave x⁴+1 unfactored (the real factors
 * need the irrational √2 coefficient), so without this it falls to the
 * numeric partial-fraction fallback and leaks float coefficients. The exact
 * partial-fraction numerators (b₁x+c₁ over x²+e₁x+f₁, b₂x+c₂ over x²+e₂x+f₂)
 * follow from matching M = N/A = (b₁x+c₁)(x²+e₂x+f₂) + (b₂x+c₂)(x²+e₁x+f₁).
 *
 * Returns null when the denominator is not a suitable biquadratic, the
 * factorization is not real, or any float leaks into the result (then the
 * numeric fallback takes over).
 */
function tryBiquadraticPartialFractions(
  numerator: Expression,
  denominator: Expression,
  index: string
): Expression | null {
  const ce = denominator.engine;
  if (polynomialDegree(denominator, index) !== 4) return null;
  if (polynomialDegree(numerator, index) > 3) return null;

  const dCoeffs = getPolynomialCoefficients(denominator, index);
  if (!dCoeffs || dCoeffs.length !== 5) return null;
  const [Cc, d1, Bc, d3, A] = dCoeffs;
  // Biquadratic: no odd-power terms.
  if (!d1.isSame(0) || !d3.isSame(0) || A.isSame(0)) return null;

  // Coefficients must be real numbers to factor.
  const aN = A.N().re;
  const bN = Bc.N().re;
  const cN = Cc.N().re;
  if (aN === null || bN === null || cN === null) return null;

  const p = Bc.div(A); // B/A
  const q = Cc.div(A); // C/A
  const pN = bN / aN;
  const qN = cN / aN;
  if (qN <= 0) return null; // q ≤ 0 ⇒ real linear roots — not this path
  const deltaN = pN * pN - 4 * qN; // discriminant of z² + p·z + q

  // The two real quadratic factors x² + eᵢ·x + fᵢ.
  let e1: Expression, f1: Expression, e2: Expression, f2: Expression;
  if (deltaN < 0) {
    // Case (ii): conjugate complex z-roots.
    const t = q.sqrt(); // √q
    const s = ce.number(2).mul(t).sub(p).sqrt(); // √(2t − p)
    e1 = s;
    f1 = t;
    e2 = s.neg();
    f2 = t;
  } else {
    // Case (i): real z-roots; both must be positive (p > 0) for the factors
    // to be irreducible quadratics with no real x-roots.
    if (pN <= 0) return null;
    const sqrtDelta = p.mul(p).sub(ce.number(4).mul(q)).sqrt(); // √(p²−4q)
    f1 = p.add(sqrtDelta).div(ce.number(2)); // (p+√Δ)/2
    f2 = p.sub(sqrtDelta).div(ce.number(2)); // (p−√Δ)/2
    e1 = ce.Zero;
    e2 = ce.Zero;
    // A repeated quadratic (f₁ = f₂) is a square denominator — handled
    // elsewhere; the partial-fraction solve below would divide by zero.
    const diffN = f1.sub(f2).N().re;
    if (diffN === null || diffN === 0) return null;
  }

  // Partial-fraction numerators b₁x+c₁ (over x²+e₁x+f₁) and b₂x+c₂ (over
  // x²+e₂x+f₂), from M = N/A with coefficients mₖ (ascending, padded).
  const M = numerator.div(A);
  const mCoeffs = getPolynomialCoefficients(M, index);
  if (!mCoeffs) return null;
  const m = (k: number): Expression => mCoeffs[k] ?? ce.Zero;
  const m0 = m(0);
  const m1 = m(1);
  const m2 = m(2);
  const m3 = m(3);

  let b1: Expression, c1: Expression, b2: Expression, c2: Expression;
  if (deltaN < 0) {
    // Symmetric factors (e₂ = −e₁ = −s, f₁ = f₂ = t): work with sums and
    // differences. Bsum = b₁+b₂, Csum = c₁+c₂, etc.
    const s = e1;
    const t = f1;
    const bSum = m3; // b₁ + b₂
    const cSum = m0.div(t); // c₁ + c₂  (from t·(c₁+c₂) = m₀)
    const bDiff = m2.sub(cSum).div(s); // b₂ − b₁
    const cDiff = m1.sub(t.mul(m3)).div(s); // c₂ − c₁
    b1 = bSum.sub(bDiff).div(ce.number(2));
    b2 = bSum.add(bDiff).div(ce.number(2));
    c1 = cSum.sub(cDiff).div(ce.number(2));
    c2 = cSum.add(cDiff).div(ce.number(2));
  } else {
    // Distinct constant factors (e₁ = e₂ = 0, f₁ ≠ f₂): the b's and c's
    // decouple. f₂·b₁ + f₁·b₂ = m₁ with b₁+b₂ = m₃, etc.
    const den = f2.sub(f1);
    b1 = m1.sub(f1.mul(m3)).div(den);
    b2 = f2.mul(m3).sub(m1).div(den);
    c1 = m0.sub(f1.mul(m2)).div(den);
    c2 = f2.mul(m2).sub(m0).div(den);
  }

  const result = add(
    integrateLinearOverIrreducibleQuadratic(b1, c1, e1, f1, index),
    integrateLinearOverIrreducibleQuadratic(b2, c2, e2, f2, index)
  ).simplify();

  // Fail safe: if any radical combination folded to a float, defer to the
  // numeric fallback rather than emit a leaked coefficient.
  if (hasInexactNumber(result)) return null;
  return result;
}

/**
 * Reduce a polynomial (ascending coefficients) modulo the monic quadratic
 * x² + b·x + c, returning [C, B] for the remainder C + B·x. Horner in the
 * field ℚ[x]/(x²+bx+c): each ·x step sends u + v·x ↦ −v·c + (u − v·b)·x
 * (since x² ≡ −b·x − c). All arithmetic stays exact-rational.
 */
function reduceModMonicQuadratic(
  coeffs: ReadonlyArray<Expression>,
  b: Expression,
  c: Expression
): [Expression, Expression] {
  const ce = b.engine;
  let u: Expression = ce.Zero; // constant part
  let v: Expression = ce.Zero; // x-coefficient part
  for (let i = coeffs.length - 1; i >= 0; i--) {
    // (u + v·x)·x ≡ −v·c + (u − v·b)·x
    const mu = v.mul(c).neg();
    const mv = u.sub(v.mul(b));
    u = mu.add(coeffs[i]);
    v = mv;
  }
  return [u, v];
}

/**
 * ∫ P(x)/Q(x) dx by exact symbolic partial fractions when Q factors over ℚ
 * into *distinct* linear and irreducible-quadratic factors (a squarefree
 * rational denominator). `Factor` already splits e.g. x⁴−1 → (x−1)(x+1)(x²+1)
 * and x⁶−1 → (x−1)(x+1)(x²+x+1)(x²−x+1), but the existing symbolic paths only
 * cover narrow shapes (all-real-roots cover-up; one linear × one quadratic in
 * Case F), so mixed factorisations fell to the numeric fallback and leaked
 * floats. This recovers the exact closed form.
 *
 *   • Linear factor (x − r): residue A = P(r)/[Q/(x−r)]ᵣ, contributing
 *     A·ln|x − r|.
 *   • Irreducible quadratic factor F = x²+b·x+c: the numerator N (deg ≤ 1) is
 *     P·(Q/F)⁻¹ reduced in the field ℚ[x]/(F) (conjugate-based inverse, all
 *     rational), integrated by `integrateLinearOverIrreducibleQuadratic`.
 *
 * Returns null when Q does not fully split into distinct linear/quadratic
 * factors (e.g. a genuinely ℚ-irreducible quartic like x⁴+x+1, which `Factor`
 * leaves whole — that needs casus-irreducibilis radicals and stays on the
 * numeric path), when a factor is repeated, or when any float leaks.
 */
function trySymbolicPartialFractions(
  numerator: Expression,
  denominator: Expression,
  index: string
): Expression | null {
  const ce = denominator.engine;
  const x = ce.symbol(index);

  const denDeg = polynomialDegree(denominator, index);
  if (denDeg < 2) return null;
  const numDeg = polynomialDegree(numerator, index);
  if (numDeg < 0 || numDeg >= denDeg) return null; // need a proper fraction

  // Factor Q over ℚ. A denominator that does not split stays whole (degree ≥ 3
  // factor) — the numeric fallback handles it.
  const factored = ce.expr(['Factor', denominator]).evaluate();
  const factorList = isFunction(factored, 'Multiply')
    ? [...factored.ops]
    : [factored];

  const linearRoots: Expression[] = [];
  const quadFactors: { b: Expression; c: Expression }[] = [];
  for (const f of factorList) {
    if (!f.has(index)) continue; // numeric (constant) factor — part of Q
    if (isFunction(f, 'Power')) return null; // repeated factor — not squarefree
    const deg = polynomialDegree(f, index);
    if (deg === 1) {
      const lin = getLinearCoefficients(f, index);
      if (!lin) return null;
      linearRoots.push(lin.b.div(lin.a).neg()); // root r = −b/a
    } else if (deg === 2) {
      const quad = getQuadraticCoefficients(f, index);
      if (!quad) return null;
      const b = quad.b.div(quad.a); // monic b
      const c = quad.c.div(quad.a); // monic c
      const disc = b.mul(b).sub(ce.number(4).mul(c)).N().re;
      if (disc === null || disc >= 0) return null; // must be irreducible
      quadFactors.push({ b, c });
    } else return null; // degree ≥ 3 factor — did not split over ℚ
  }
  if (linearRoots.length + quadFactors.length < 1) return null;

  const terms: Expression[] = [];

  // Linear factors: residue A = P(r) / [Q/(x−r)](r).
  for (const r of linearRoots) {
    const divisor = ce.function('Subtract', [x, r]); // x − r
    const div = polynomialDivide(denominator, divisor, index);
    if (!div || !div[1].isSame(0)) return null;
    const cofactorAtR = div[0].subs({ [index]: r }).evaluate();
    if (cofactorAtR.isSame(0)) return null; // repeated root
    const A = numerator
      .subs({ [index]: r })
      .evaluate()
      .div(cofactorAtR);
    terms.push(A.mul(ce.function('Ln', [ce.function('Abs', [divisor])])));
  }

  // Irreducible quadratic factors: numerator N = P·(Q/F)⁻¹ in ℚ[x]/(F).
  for (const { b, c } of quadFactors) {
    const F = ce.function('Add', [
      ce.function('Power', [x, ce.number(2)]),
      ce.function('Multiply', [b, x]),
      c,
    ]);
    const div = polynomialDivide(denominator, F, index);
    if (!div || !div[1].isSame(0)) return null;
    const cofCoeffs = getPolynomialCoefficients(div[0], index);
    const numCoeffs = getPolynomialCoefficients(numerator, index);
    if (!cofCoeffs || !numCoeffs) return null;

    // Reduce cofactor and numerator into ℚ[x]/(F): p + q·x and a + a'·x.
    const [p, qq] = reduceModMonicQuadratic(cofCoeffs, b, c);
    const [a0, a1] = reduceModMonicQuadratic(numCoeffs, b, c);

    // (p + q·x)⁻¹ = ((p − q·b) − q·x)/D with D = p² − p·q·b + q²·c.
    const D = p.mul(p).sub(p.mul(qq).mul(b)).add(qq.mul(qq).mul(c));
    if (D.isSame(0)) return null;
    const s0 = p.sub(qq.mul(b)).div(D); // inverse constant part
    const s1 = qq.neg().div(D); // inverse x-coefficient

    // N = (a0 + a1·x)·(s0 + s1·x) reduced mod F (x² ≡ −b·x − c):
    //   const = a0·s0 − a1·s1·c,  x-coeff = a0·s1 + a1·s0 − a1·s1·b.
    const Bn = a0.mul(s1).add(a1.mul(s0)).sub(a1.mul(s1).mul(b));
    const Cn = a0.mul(s0).sub(a1.mul(s1).mul(c));
    terms.push(integrateLinearOverIrreducibleQuadratic(Bn, Cn, b, c, index));
  }

  const result = add(...terms).simplify();
  if (hasInexactNumber(result)) return null;
  return result;
}

/**
 * ∫ 1/Q(x) dx for a denominator with machine-number coefficients and
 * distinct roots, by full partial fractions over ℂ:
 *
 *    1/Q = Σ Aᵢ/(x − rᵢ),  Aᵢ = 1/Q′(rᵢ)
 *
 * Real roots contribute Aᵢ·ln|x − rᵢ|; conjugate pairs r = α ± βi combine
 * into Re(A)·ln((x−α)² + β²) − 2·Im(A)·arctan((x−α)/β), keeping the
 * result real. Returns null when the coefficients are not all numeric,
 * the degree is < 2, or roots are repeated/non-converged.
 */
function numericPartialFractions(
  denominator: Expression,
  index: string
): Expression | null {
  const ce = denominator.engine;

  const coeffExprs = getPolynomialCoefficients(denominator, index);
  if (!coeffExprs || coeffExprs.length < 3) return null; // degree < 2

  const coeffs: number[] = [];
  for (const cf of coeffExprs) {
    const v = cf.N();
    if (!isNumber(v) || v.isComplex || !Number.isFinite(v.re)) return null;
    coeffs.push(v.re);
  }
  if (coeffs[coeffs.length - 1] === 0) return null;

  const roots = durandKernerRoots(coeffs, ce._deadline);
  if (!roots) return null;

  // All roots equal a real r: Q = aₙ(x−r)ⁿ, so
  // ∫1/Q dx = −1/(aₙ·(n−1)·(x−r)^(n−1)). Handles expanded perfect powers
  // like x²−2x+1 that the Power-shaped repeated-linear-root case misses.
  {
    const n = roots.length;
    const mean = roots.reduce((s, r) => s.add(r), new Complex(0, 0)).div(n);
    const allEqual =
      Math.abs(mean.im) <= 1e-7 * (1 + mean.abs()) &&
      roots.every((r) => r.sub(mean).abs() <= 1e-5 * (1 + mean.abs()));
    if (allEqual && n >= 2) {
      const an = coeffs[coeffs.length - 1];
      const r0 = mean.re;
      // Verify Q(z) ≈ aₙ(z−r₀)ⁿ at an off-root test point
      const z = new Complex(r0 + 1.7239, 0.41937);
      let qApprox = new Complex(an, 0);
      for (let k = 0; k < n; k++) qApprox = qApprox.mul(z.sub(r0));
      const qz = (() => {
        let acc = new Complex(coeffs[coeffs.length - 1], 0);
        for (let i = coeffs.length - 2; i >= 0; i--)
          acc = acc.mul(z).add(coeffs[i]);
        return acc;
      })();
      if (qz.sub(qApprox).abs() <= 1e-8 * (1 + qz.abs())) {
        const x = ce.symbol(index);
        const shifted = x.sub(ce.number(r0));
        return ce
          .number(-1 / (an * (n - 1)))
          .div(shifted.pow(ce.number(n - 1)))
          .evaluate();
      }
      return null;
    }
  }

  // Distinct roots only (repeated roots need a different decomposition).
  // Durand–Kerner splits a double root into a pair ~√ε apart, so use a
  // loose tolerance here; the residual check below is the real gate.
  for (let i = 0; i < roots.length; i++)
    for (let j = i + 1; j < roots.length; j++)
      if (roots[i].sub(roots[j]).abs() < 1e-6 * (1 + roots[i].abs()))
        return null;

  // Q′ with numeric coefficients, for the residues Aᵢ = 1/Q′(rᵢ)
  const derivCoeffs = coeffs.slice(1).map((a, i) => a * (i + 1));
  const evalDeriv = (z: Complex): Complex => {
    let r = new Complex(derivCoeffs[derivCoeffs.length - 1], 0);
    for (let i = derivCoeffs.length - 2; i >= 0; i--)
      r = r.mul(z).add(derivCoeffs[i]);
    return r;
  };

  // A-posteriori check: the decomposition 1/Q = Σ 1/(Q′(rᵢ)·(x−rᵢ)) only
  // holds for simple roots. Verify it numerically at test points away from
  // the roots — this rejects near-repeated roots that slipped past the
  // distance check (e.g. (1−x⁴)², whose paired roots produced ~1e8-sized
  // spurious residues), as well as poorly converged root sets.
  const evalQ = (z: Complex): Complex => {
    let r = new Complex(coeffs[coeffs.length - 1], 0);
    for (let i = coeffs.length - 2; i >= 0; i--) r = r.mul(z).add(coeffs[i]);
    return r;
  };
  for (const t of [0.53719, -1.29137, 3.41259]) {
    const z = new Complex(t, 0.31407); // off-axis: avoids real roots too
    if (roots.some((r) => z.sub(r).abs() < 1e-3)) continue;
    const lhs = new Complex(1, 0).div(evalQ(z));
    let rhs = new Complex(0, 0);
    for (const r of roots)
      rhs = rhs.add(new Complex(1, 0).div(evalDeriv(r).mul(z.sub(r))));
    if (lhs.sub(rhs).abs() > 1e-8 * (1 + lhs.abs())) return null;
  }

  const REAL_TOL = 1e-9;
  const x = ce.symbol(index);
  const terms: Expression[] = [];

  for (const r of roots) {
    if (Math.abs(r.im) <= REAL_TOL * (1 + r.abs())) {
      // Real root: A·ln|x − r|
      const A = new Complex(1, 0).div(evalDeriv(new Complex(r.re, 0)));
      if (Math.abs(A.im) > 1e-9 * (1 + A.abs())) return null; // inconsistent
      terms.push(
        ce
          .number(A.re)
          .mul(ce.expr(['Ln', ['Abs', x.sub(ce.number(r.re)).json as any]]))
      );
    } else if (r.im > 0) {
      // One representative per conjugate pair (α + βi, β > 0):
      // Re(A)·ln((x−α)² + β²) − 2·Im(A)·arctan((x−α)/β)
      const A = new Complex(1, 0).div(evalDeriv(r));
      const alpha = r.re;
      const beta = r.im;
      const shifted = x.sub(ce.number(alpha));
      const quad = shifted.mul(shifted).add(ce.number(beta * beta));
      terms.push(ce.number(A.re).mul(ce.expr(['Ln', quad.json as any])));
      terms.push(
        ce
          .number(-2 * A.im)
          .mul(ce.expr(['Arctan', shifted.div(ce.number(beta)).json as any]))
      );
    }
    // r.im < 0: handled by its conjugate
  }

  return add(...terms).evaluate();
}

/**
 * Apply the power rule ∫xⁿ dx = xⁿ⁺¹/(n+1) (n ≠ −1). `index` is the variable
 * name and `exponent` is n as a boxed number.
 */
function integrateIndexPower(index: string, exponent: Expression): Expression {
  const ce = exponent.engine;
  const newExp = exponent.add(ce.One);
  return ce.function('Divide', [
    ce.function('Power', [ce.symbol(index), newExp]),
    newExp,
  ]);
}

/**
 * Whether every symbol of `e` may take a real value: none is declared with
 * a type of non-real numbers (`complex`, `imaginary`). An undeclared symbol
 * (type `unknown`) and a symbol typed `number` qualify. The real-domain
 * readings below (`s^2 ≥ 0`, `e^s > 0`) are false at `s = i`.
 */
function symbolsMayBeReal(e: Expression): boolean {
  if (isSymbol(e)) {
    const t = e.type;
    return !(t.matches('complex') && !t.matches('real'));
  }
  if (isFunction(e)) return e.ops.every(symbolsMayBeReal);
  return true;
}

/**
 * Whether `e` is non-negative for every real value of its symbols, read
 * from its shape: a non-negative number, an even power (`s^2`, `s^(-2)`), a
 * power of such a base, `Sqrt` of such an argument, `Abs`, `Exp` of a real
 * argument, and a product, quotient or sum of such terms. A bare symbol
 * counts only when its declared type says so. A symbol declared with a
 * non-real type disqualifies the reading (`symbolsMayBeReal()`).
 */
function isNonNegativeForRealArguments(e: Expression): boolean {
  if (isNumber(e)) return e.isNonNegative === true;
  if (isSymbol(e)) return e.isNonNegative === true;
  if (isFunction(e, 'Power')) {
    const n = e.op2;
    if (isNumber(n) && n.isInteger === true && n.re % 2 === 0)
      return symbolsMayBeReal(e.op1);
    return isNonNegativeForRealArguments(e.op1);
  }
  if (isFunction(e, 'Sqrt')) return isNonNegativeForRealArguments(e.op1);
  if (isFunction(e, 'Abs')) return true;
  if (isFunction(e, 'Exp')) return symbolsMayBeReal(e.op1);
  if (
    isFunction(e, 'Multiply') ||
    isFunction(e, 'Divide') ||
    isFunction(e, 'Add')
  )
    return e.ops.every(isNonNegativeForRealArguments);
  return false;
}

/**
 * Whether `e` is positive wherever it is defined, for every real value of
 * its symbols. The difference from `isNonNegativeForRealArguments()` is a
 * zero: `s^2` and `|a|` are zero at `0`, so they do not qualify, but
 * `s^(-2)` does (it is infinite at `0`, not zero), and so does
 * `1/(2s^2)`: a quotient is positive when its numerator is positive and its
 * denominator non-negative. `Exp` of a real argument is positive; a sum of
 * non-negative terms with one positive term is positive.
 */
function isPositiveForRealArguments(e: Expression): boolean {
  if (isNumber(e)) return e.isPositive === true;
  if (isSymbol(e)) return e.isPositive === true;
  if (isFunction(e, 'Power')) {
    const n = e.op2;
    if (isNumber(n) && n.isInteger === true && n.re % 2 === 0 && n.re < 0)
      return symbolsMayBeReal(e.op1);
    return isPositiveForRealArguments(e.op1);
  }
  if (isFunction(e, 'Sqrt') || isFunction(e, 'Abs'))
    return isPositiveForRealArguments(e.op1);
  if (isFunction(e, 'Exp')) return symbolsMayBeReal(e.op1);
  if (isFunction(e, 'Multiply')) return e.ops.every(isPositiveForRealArguments);
  if (isFunction(e, 'Divide'))
    return (
      isPositiveForRealArguments(e.op1) && isNonNegativeForRealArguments(e.op2)
    );
  if (isFunction(e, 'Add'))
    return (
      e.ops.every(isNonNegativeForRealArguments) &&
      e.ops.some(isPositiveForRealArguments)
    );
  return false;
}

/**
 * The sign of the leading coefficient `a` of a Gaussian exponent, which
 * selects `Erf` (a < 0) or `Erfi` (a > 0) in `tryGaussianIntegral()`.
 *
 * A numeric `a` gives its sign, and so does the engine's sign inference
 * when it has an answer (a symbol declared positive). It rarely has one
 * for the coefficient of a normal distribution, `-1/(2s^2)`, because `s`
 * may be zero. Such a coefficient is read as written: the sign of its
 * numeric factors (`-1/(2s^2)` is negative, `1/s^2` is positive), accepted
 * only when what remains after the sign is positive wherever it is defined,
 * for every real value of the symbols (`isPositiveForRealArguments()`):
 * `1/(2s^2)` and `e^a` are, a bare `a`, `s^2` and `|a|` are not. The
 * restriction keeps the result real and defined on a real domain:
 * `∫ e^{-a z^2} dz` read as `½√(π/a)·Erf(√a·z)` is correct for any `a` as
 * an analytic function (`Erfi(t) = -i·Erf(i·t)`), but at `a < 0` it needs
 * `Erf` of an imaginary argument, which the compile targets do not have,
 * and at `a = 0` it is `0/0` while the integrand is `1`; so a compiled
 * `∫_0^1 e^{-a x^2} dx` or `∫_0^1 e^{-s^2 x^2} dx` would answer `NaN` where
 * the quadrature answers a real number. Those integrals therefore stay a
 * quadrature unless the coefficient is declared positive. A symbol
 * declared with a non-real type (`complex`) disqualifies the reading.
 *
 * Returns null when the sign cannot be read, and when `a` is numerically
 * zero or not finite.
 */
function gaussianCoefficientSign(a: Expression): -1 | 1 | null {
  const aVal = a.N().re;
  if (aVal !== null && Number.isFinite(aVal)) {
    if (aVal === 0) return null;
    return aVal < 0 ? -1 : 1;
  }
  if (a.isNegative === true) return -1;
  if (a.isPositive === true) return 1;
  const written = (e: Expression): -1 | 1 => {
    if (isFunction(e, 'Negate')) return written(e.op1) === 1 ? -1 : 1;
    if (isNumber(e)) return e.isNegative === true ? -1 : 1;
    if (isFunction(e, 'Multiply') || isFunction(e, 'Divide')) {
      let sign: -1 | 1 = 1;
      for (const op of e.ops)
        if (written(op) === -1) sign = sign === 1 ? -1 : 1;
      return sign;
    }
    return 1;
  };
  const sign = written(a);
  const magnitude = sign < 0 ? a.neg() : a;
  return isPositiveForRealArguments(magnitude) ? sign : null;
}

/**
 * ∫ e^(a·x² + b·x + c) dx for a ≠ 0 (the Gaussian integral).
 *
 * Complete the square: a·x²+b·x+c = a·(x − q)² + r, with q = −b/(2a),
 * r = c − b²/(4a). Then, with u = x − q,
 *   a < 0:  ∫ = e^r · ½·√(π/(−a)) · Erf(√(−a)·u)
 *   a > 0:  ∫ = e^r · ½·√(π/a)   · Erfi(√a·u)
 *
 * The coefficients may be symbolic (free of `index`) when the sign of `a`
 * can be read (`gaussianCoefficientSign()`): the normal distribution
 * `e^(-z²/(2s²))` integrates to an `Erf` in `s`, so a compiled cumulative
 * distribution calls `erf` instead of a numerical quadrature (Tycho row
 * 428). `e^(-a·z²)` with a bare `a` stays unevaluated.
 *
 * Returns null unless the exponent is a quadratic in `index` whose leading
 * coefficient has a readable sign.
 */
function tryGaussianIntegral(fn: Expression, index: string): Expression | null {
  const ce = fn.engine;

  // Identify e^(arg): either Exp(arg) or Power(ExponentialE, arg).
  let arg: Expression | null = null;
  if (isFunction(fn, 'Exp')) arg = fn.op1;
  else if (isFunction(fn, 'Power') && isLibraryConstant(fn.op1, 'ExponentialE'))
    arg = fn.op2;
  if (!arg || !arg.has(index)) return null;

  const coeffs = getPolynomialCoefficients(arg, index);
  if (!coeffs || coeffs.length !== 3) return null; // need exact degree 2
  const [c, b, a] = coeffs;
  if (a.has(index) || b.has(index) || c.has(index)) return null;

  // The sign of `a` selects Erf vs Erfi.
  const sign = gaussianCoefficientSign(a);
  if (sign === null) return null;

  const q = b.neg().div(ce.number(2).mul(a)); // −b/(2a)
  const r = c.sub(b.mul(b).div(ce.number(4).mul(a))); // c − b²/(4a)
  const eR = ce.function('Exp', [r]);
  const u = ce.symbol(index).sub(q);

  const p = sign < 0 ? a.neg() : a; // |a| > 0
  const sqrtP = ce.function('Sqrt', [p]);
  const coef = ce.function('Sqrt', [ce.Pi.div(p)]).div(ce.number(2));
  const special = ce.function(sign < 0 ? 'Erf' : 'Erfi', [sqrtP.mul(u)]);
  return eR.mul(coef).mul(special);
}

/**
 * ∫ sin(a·x² + b·x + c) dx and ∫ cos(a·x² + b·x + c) dx for a ≠ 0, by
 * completing the square.
 *
 * With σ = sign(a), p = |a|, q = −b/(2a), r = c − b²/(4a) and u = x − q,
 * the argument is σ·p·u² + r. With k = √(π/(2p)) and s = √(2p/π),
 * ∫ sin(p·u²) du = k·FresnelS(s·u) and ∫ cos(p·u²) du = k·FresnelC(s·u), so
 *   ∫ sin = k·(σ·cos(r)·FresnelS(s·u) + sin(r)·FresnelC(s·u))
 *   ∫ cos = k·(cos(r)·FresnelC(s·u) − σ·sin(r)·FresnelS(s·u))
 * For b = c = 0 this is k·σ·FresnelS(s·x) and k·FresnelC(s·x).
 *
 * The coefficients may be symbolic (free of `index`) when the sign of `a`
 * can be read, with the rule of the Gaussian integral
 * (`gaussianCoefficientSign()`): `sin(c·x² + x)` with a bare `c` stays
 * unevaluated, since the result needs the sign of `c`.
 */
function tryFresnelIntegral(fn: Expression, index: string): Expression | null {
  if (!isFunction(fn, 'Cos') && !isFunction(fn, 'Sin')) return null;
  const ce = fn.engine;
  const isCos = isFunction(fn, 'Cos');
  const arg = fn.op1;
  if (!arg.has(index)) return null;

  const coeffs = getPolynomialCoefficients(arg, index);
  if (!coeffs || coeffs.length !== 3) return null;
  const [c, b, a] = coeffs;
  if (a.has(index) || b.has(index) || c.has(index)) return null;
  // An infinite coefficient has no Fresnel form: √(π/(2·∞)) is 0.
  if ([a, b, c].some((x) => x.isFinite === false)) return null;

  const sign = gaussianCoefficientSign(a);
  if (sign === null) return null;

  const p = sign < 0 ? a.neg() : a; // |a| > 0
  const twoP = ce.number(2).mul(p);
  const scale = ce.function('Sqrt', [twoP.div(ce.Pi)]); // √(2p/π)
  const coef = ce.function('Sqrt', [ce.Pi.div(twoP)]); // √(π/(2p))

  const pure = b.isSame(0);
  const q = pure ? ce.Zero : b.neg().div(ce.number(2).mul(a)); // −b/(2a)
  // c − b²/(4a), built as an `Add`: `c.sub()` folds a sum of unlike exact
  // terms (√2 − 1/4) to a machine number.
  const r = pure
    ? c
    : ce.function('Add', [c, b.mul(b).div(ce.number(4).mul(a)).neg()]);
  const u = pure ? ce.symbol(index) : ce.symbol(index).sub(q);
  const S = ce.function('FresnelS', [scale.mul(u)]);
  const C = ce.function('FresnelC', [scale.mul(u)]);
  const sigma = ce.number(sign);

  // The term of FresnelS and the term of FresnelC, each left out when its
  // factor is zero (r = 0 leaves one Fresnel function).
  if (r.isSame(0)) return coef.mul(isCos ? C : sigma.mul(S));
  const cosR = ce.function('Cos', [r]);
  const sinR = ce.function('Sin', [r]);
  const sum = isCos
    ? cosR.mul(C).sub(sigma.mul(sinR).mul(S))
    : sigma.mul(cosR).mul(S).add(sinR.mul(C));
  // `coef.mul(sum)` would distribute k over the sum.
  return ce.function('Multiply', [coef, sum]);
}

/**
 * ∫ secⁿx dx / ∫ cscⁿx dx for integer n ≥ 0 via the standard reduction
 * formulas, terminating at the ∫sec x / ∫csc x logarithmic base cases.
 *   ∫secⁿx dx = secⁿ⁻²x·tan x/(n−1) + (n−2)/(n−1)·∫secⁿ⁻²x dx
 *   ∫cscⁿx dx = −cscⁿ⁻²x·cot x/(n−1) + (n−2)/(n−1)·∫cscⁿ⁻²x dx
 */
function integrateSecCscPower(
  op: 'Sec' | 'Csc',
  n: number,
  index: string,
  ce: Expression['engine']
): Expression {
  const x = ce.symbol(index);
  if (n === 0) return x;
  if (op === 'Sec') {
    const sec = ce.function('Sec', [x]);
    const tan = ce.function('Tan', [x]);
    if (n === 1) return ce.function('Ln', [ce.function('Abs', [sec.add(tan)])]);
    const term1 = sec
      .pow(ce.number(n - 2))
      .mul(tan)
      .div(ce.number(n - 1));
    const rest = integrateSecCscPower('Sec', n - 2, index, ce);
    return add(
      term1,
      ce
        .number(n - 2)
        .div(ce.number(n - 1))
        .mul(rest)
    );
  }
  const csc = ce.function('Csc', [x]);
  const cot = ce.function('Cot', [x]);
  if (n === 1)
    return ce.function('Ln', [ce.function('Abs', [csc.add(cot)])]).neg();
  const term1 = csc
    .pow(ce.number(n - 2))
    .mul(cot)
    .div(ce.number(n - 1))
    .neg();
  const rest = integrateSecCscPower('Csc', n - 2, index, ce);
  return add(
    term1,
    ce
      .number(n - 2)
      .div(ce.number(n - 1))
      .mul(rest)
  );
}

/**
 * ∫ tanⁿx dx / ∫ cotⁿx dx for integer n ≥ 0 via the reduction formulas,
 * terminating at the ∫tan x / ∫cot x logarithmic base cases.
 *   ∫tanⁿx dx = tanⁿ⁻¹x/(n−1) − ∫tanⁿ⁻²x dx
 *   ∫cotⁿx dx = −cotⁿ⁻¹x/(n−1) − ∫cotⁿ⁻²x dx
 * Base cases: ∫tan x = ln|sec x|, ∫cot x = ln|sin x|, ∫tan⁰ = ∫cot⁰ = x.
 */
function integrateTanCotPower(
  op: 'Tan' | 'Cot',
  n: number,
  index: string,
  ce: Expression['engine']
): Expression {
  const x = ce.symbol(index);
  if (n === 0) return x;
  if (op === 'Tan') {
    if (n === 1)
      return ce.function('Ln', [ce.function('Abs', [ce.function('Sec', [x])])]);
    const term1 = ce
      .function('Tan', [x])
      .pow(ce.number(n - 1))
      .div(ce.number(n - 1));
    const rest = integrateTanCotPower('Tan', n - 2, index, ce);
    return add(term1, rest.neg());
  }
  if (n === 1)
    return ce.function('Ln', [ce.function('Abs', [ce.function('Sin', [x])])]);
  const term1 = ce
    .function('Cot', [x])
    .pow(ce.number(n - 1))
    .div(ce.number(n - 1))
    .neg();
  const rest = integrateTanCotPower('Cot', n - 2, index, ce);
  return add(term1, rest.neg());
}

/**
 * ∫ sinᵐu·cosⁿu du for even m, n ≥ 0, by the reduction formulas (A&S 4.3.127,
 * 4.3.128 and Gradshteyn–Ryzhik 2.510):
 *   n ≥ 2:  sinᵐ⁺¹u·cosⁿ⁻¹u/(m + n) + (n − 1)/(m + n)·∫ sinᵐu·cosⁿ⁻²u du
 *   n = 0:  −sinᵐ⁻¹u·cosu/m + (m − 1)/m·∫ sinᵐ⁻²u du,  and ∫ du = u.
 * (∫sin⁴u du = 3u/8 − sin 2u/4 + sin 4u/32 in the other spelling.)
 */
function sinCosEvenPower(
  u: Expression,
  m: number,
  n: number,
  ce: Expression['engine']
): Expression {
  const sin = ce.function('Sin', [u]);
  const cos = ce.function('Cos', [u]);
  const terms: Expression[] = [];
  let scale: Expression = ce.One; // the product of the coefficients so far
  for (; n >= 2; n -= 2) {
    terms.push(
      scale
        .mul(ce.number([1, m + n]))
        .mul(sin.pow(ce.number(m + 1)))
        .mul(cos.pow(ce.number(n - 1)))
    );
    scale = scale.mul(ce.number([n - 1, m + n]));
  }
  for (; m >= 2; m -= 2) {
    terms.push(
      scale
        .mul(ce.number([-1, m]))
        .mul(sin.pow(ce.number(m - 1)))
        .mul(cos)
    );
    scale = scale.mul(ce.number([m - 1, m]));
  }
  terms.push(scale.mul(u));
  return add(...terms);
}

/** Largest power of sin or cos that `integrateSinCosPower()` expands. */
const SIN_COS_POWER_LIMIT = 40;

/**
 * ∫ c·sinᵐ(u)·cosⁿ(u) dx for a linear `u = a·x + b` and integers m, n ≥ 0.
 * When m or n is odd, that factor gives up one power as `du` and the rest is a
 * polynomial in the other function through sin² + cos² = 1:
 *   m = 2k + 1:  −Σⱼ C(k, j)(−1)ʲ cosⁿ⁺²ʲ⁺¹u / (n + 2j + 1)
 *   n = 2k + 1:   Σⱼ C(k, j)(−1)ʲ sinᵐ⁺²ʲ⁺¹u / (m + 2j + 1)
 * each divided by `a` (∫sin³x dx = −cos x + cos³x/3). When both are even it is
 * the reduction `sinCosEvenPower()`. Returns null when the integrand is not of
 * that shape.
 */
function integrateSinCosPower(
  fn: Expression,
  index: string
): Expression | null {
  const ce = fn.engine;

  // The integrand as constant · sinᵐ(u) · cosⁿ(u), the constants collected.
  const constants: Expression[] = [];
  let u: Expression | undefined;
  let m = 0;
  let n = 0;
  const read = (f: Expression, inDen: boolean): boolean => {
    if (!f.has(index)) {
      constants.push(inDen ? ce.One.div(f) : f);
      return true;
    }
    if (isFunction(f, 'Negate')) {
      constants.push(ce.NegativeOne);
      return read(f.op1, inDen);
    }
    if (isFunction(f, 'Multiply')) return f.ops.every((g) => read(g, inDen));
    if (isFunction(f, 'Divide'))
      return read(f.op1, inDen) && read(f.op2, !inDen);
    if (inDen) return false;
    let base = f;
    let power = 1;
    if (isFunction(f, 'Power')) {
      // Only a number literal: for a symbol of type `integer`, `isInteger` is
      // true but `re` is `NaN` when its value is absent or hidden by
      // `Integrate`.
      if (!isNumber(f.op2) || f.op2.isInteger !== true) return false;
      const e = f.op2.re;
      if (e < 1 || e > SIN_COS_POWER_LIMIT) return false;
      base = f.op1;
      power = e;
    }
    if (!isFunction(base, 'Sin') && !isFunction(base, 'Cos')) return false;
    if (u === undefined) u = base.op1;
    else if (!u.isSame(base.op1)) return false;
    if (isFunction(base, 'Sin')) m += power;
    else n += power;
    return true;
  };
  if (!read(fn, false) || u === undefined) return null;
  const a = linearIndexCoefficient(u, index);
  if (!a) return null;

  if (m % 2 === 0 && n % 2 === 0) {
    if (m + n < 4) return null; // sin², cos² and 1 are table entries
    return mul(...constants, sinCosEvenPower(u, m, n, ce))
      .div(a)
      .evaluate();
  }

  const sineOdd = m % 2 === 1;
  const [k, other] = sineOdd ? [(m - 1) / 2, n] : [(n - 1) / 2, m];
  const f = ce.function(sineOdd ? 'Cos' : 'Sin', [u]);
  const terms: Expression[] = [];
  let binomial = 1;
  for (let j = 0; j <= k; j++) {
    const e = other + 2 * j + 1;
    const sign = (j % 2 === 0 ? 1 : -1) * (sineOdd ? -1 : 1);
    terms.push(ce.number([sign * binomial, e]).mul(f.pow(ce.number(e))));
    binomial = (binomial * (k - j)) / (j + 1);
  }
  return mul(...constants, add(...terms))
    .div(a)
    .evaluate();
}

/**
 * Reverse power-chain rule: ∫ c·u'(x)·u(x)ⁿ dx = c·u(x)ⁿ⁺¹/(n+1) for a
 * constant `c` and exponent n ≠ −1 (the n = −1 case is ∫u'/u = ln|u|, handled
 * separately). Recognizes the pattern by decomposing the integrand into
 * (base, exponent) factor terms and, for each base u that depends on the
 * index, checking whether the remaining factors equal a constant multiple of
 * u′. Catches e.g. ∫ln(x)/x → ½ln²x (u = ln x, n = 1).
 *
 * Tried late (only when the other strategies leave the integral unevaluated),
 * so it does not change results that already resolve another way.
 */
function tryReversePowerChain(
  fn: Expression,
  index: string
): Expression | null {
  const ce = fn.engine;

  const terms: { base: Expression; exp: Expression }[] = [];
  const pushFactor = (f: Expression, sign: 1 | -1) => {
    if (isFunction(f, 'Power'))
      terms.push({ base: f.op1, exp: sign === 1 ? f.op2 : f.op2.neg() });
    else terms.push({ base: f, exp: sign === 1 ? ce.One : ce.NegativeOne });
  };
  if (isFunction(fn, 'Multiply')) fn.ops.forEach((f) => pushFactor(f, 1));
  else if (isFunction(fn, 'Divide')) {
    const num = fn.op1;
    const den = fn.op2;
    (isFunction(num, 'Multiply') ? num.ops : [num]).forEach((f) =>
      pushFactor(f, 1)
    );
    (isFunction(den, 'Multiply') ? den.ops : [den]).forEach((f) =>
      pushFactor(f, -1)
    );
  } else return null;

  for (const { base: u, exp: n } of terms) {
    // Skip constants, the bare index (ordinary power rule), n = −1 (the ln
    // case), and symbolic exponents.
    if (!u.has(index) || sym(u) === index) continue;
    if (n.isSame(-1) || n.has(index)) continue;
    const uPrime = differentiate(u, index);
    if (!uPrime || uPrime.isSame(0)) continue;

    // The remaining factors (integrand ÷ uⁿ) must be a constant multiple of u′.
    const rest = fn.div(u.pow(n)).simplify();
    const ratio = tryGetConstantRatio(rest, uPrime, index);
    // A genuine match needs `rest = c·u′` for a finite, nonzero constant c.
    // 0 / NaN / ∞ all signal a degenerate `rest` (or a simplification that
    // collapsed), not a reverse-power-chain form.
    if (
      ratio === null ||
      ratio.isSame(0) ||
      ratio.isNaN === true ||
      ratio.isFinite === false
    )
      continue;

    const np1 = n.add(1);
    let result = u.pow(np1).div(np1);
    if (!ratio.isSame(1)) result = ratio.mul(result);
    return result;
  }
  return null;
}

/**
 * ∫ 1/√(c + d·x²) dx as a closed form (no linear term), for numeric c, d.
 *   d > 0, c > 0:  (1/√d)·arsinh(x·√(d/c))
 *   d > 0, c < 0:  (1/√d)·ln(√d·x + √Q)
 *   d < 0, c > 0:  (1/√(−d))·arcsin(x·√(−d/c))
 * `Q` is the radicand c + d·x², built from c and d when not given.
 * Returns null for the non-real case (d < 0, c ≤ 0), for a d that is not a
 * finite real number (the sign of d chooses the form), and for a symbolic c
 * with d > 0. A symbolic c with d < 0 gives the arcsin form: with d < 0, √Q
 * is real for some x only when c > 0.
 *
 * For c < 0 the form is the logarithm, not (1/√d)·arcosh(x·√(d/(−c))): the
 * principal arcosh of a negative argument has the real part arcosh(|x|),
 * which decreases on x < −√(−c/d), so its slope is the negative of the
 * integrand there. The principal ln has the real part ln|√d·x + √Q| and a
 * constant imaginary part on that interval, so its slope is 1/√Q on each
 * side of the roots of Q.
 */
function integrateInvSqrtQuadratic(
  c: Expression,
  d: Expression,
  index: string,
  Q?: Expression
): Expression | null {
  const ce = c.engine;
  const cVal = c.N().re;
  const dN = d.N();
  const dVal = dN.re;
  if (!Number.isFinite(dVal) || dN.im !== 0 || dVal === 0) return null;
  const x = ce.symbol(index);

  if (dVal > 0) {
    const sqrtD = ce.function('Sqrt', [d]);
    if (cVal > 0) {
      const u = x.mul(ce.function('Sqrt', [d.div(c)]));
      return ce.function('Arsinh', [u]).div(sqrtD);
    }
    if (cVal < 0) {
      const sqrtQ = ce.function('Sqrt', [Q ?? c.add(d.mul(x.pow(2)))]);
      return ce.function('Ln', [sqrtD.mul(x).add(sqrtQ)]).div(sqrtD);
    }
    return null; // c == 0: ∫1/√(d x²) = ln-of-x form, not handled here
  }
  // dVal < 0
  if (cVal <= 0) return null; // √(c + d x²) not real on a relevant interval
  const sqrtNegD = ce.function('Sqrt', [d.neg()]);
  const u = x.mul(ce.function('Sqrt', [d.neg().div(c)]));
  return ce.function('Arcsin', [u]).div(sqrtNegD);
}

/**
 * ∫ xᵐ/√(c + d·x²) dx (no linear term) via the reduction
 *   Iₘ = xᵐ⁻¹·√Q/(m·d) − ((m−1)·c/(m·d))·Iₘ₋₂,
 * with base cases I₀ = ∫1/√Q and I₁ = √Q/d. I₀ is `base` when given, and
 * otherwise the closed form of `integrateInvSqrtQuadratic`.
 * Returns null when the base case has no real closed form.
 */
function reduceMonomialOverSqrtQuadratic(
  m: number,
  c: Expression,
  d: Expression,
  Q: Expression,
  index: string,
  base?: Expression
): Expression | null {
  const ce = Q.engine;
  const x = ce.symbol(index);
  const sqrtQ = ce.function('Sqrt', [Q]);
  if (m === 0) return base ?? integrateInvSqrtQuadratic(c, d, index, Q);
  if (m === 1) return sqrtQ.div(d);
  const lower = reduceMonomialOverSqrtQuadratic(m - 2, c, d, Q, index, base);
  if (lower === null) return null;
  const md = ce.number(m).mul(d);
  const term1 = x
    .pow(ce.number(m - 1))
    .mul(sqrtQ)
    .div(md);
  const coef2 = ce
    .number(m - 1)
    .mul(c)
    .div(md)
    .neg();
  return add(term1, coef2.mul(lower));
}

/**
 * ∫ N(x)/√Q(x) dx where Q is a polynomial of degree 1 or 2. Two cases:
 *   (a) N = const·Q′  →  const·2·√Q   (works for any such Q).
 *   (b) Q = c + d·x² (no linear term) and N = xᵐ (m ≥ 1 integer) → reduction.
 * Returns null otherwise. m = 0 (plain 1/√Q) is left to the dedicated
 * arcsin/arsinh/logarithm handlers earlier in the Divide branch.
 */
function tryRadicalQuadratic(
  num: Expression,
  radicand: Expression,
  index: string
): Expression | null {
  const ce = num.engine;
  const qDeg = polynomialDegree(radicand, index);
  if (qDeg < 1 || qDeg > 2) return null;

  // Case (a): numerator is a constant multiple of Q′(x) → c·2√Q. Also covers
  // a degree-1 radicand (e.g. ∫1/√(2x+1) → √(2x+1)).
  const qPrime = differentiate(radicand, index);
  if (qPrime && !qPrime.isSame(0)) {
    const ratio = num.div(qPrime).simplify();
    if (!ratio.has(index)) {
      const sqrtQ = ce.function('Sqrt', [radicand]);
      return ratio.mul(ce.number(2)).mul(sqrtQ);
    }
  }

  const coeffs = getPolynomialCoefficients(radicand, index);
  if (!coeffs || coeffs.length !== 3) return null;
  const [cC, bC, aC] = coeffs; // radicand = aC·x² + bC·x + cC

  // Case (b): linear (or constant) numerator px+q over √(Ax²+Bx+C), via
  // completing the square. With Q = A(x + B/2A)² + (C − B²/4A),
  //   ∫(px+q)/√Q dx = (p/A)·√Q + (q − pB/(2A))·∫1/√Q dx,
  // and ∫1/√Q comes from the shifted no-linear-term form. Handles the linear
  // term the older reduction couldn't, e.g. ∫1/√(x²+x+1) → arsinh((2x+1)/√3),
  // ∫x/√(x²+x+1) → √(x²+x+1) − ½·arsinh((2x+1)/√3).
  let p: Expression | null = null;
  let q: Expression | null = null;
  if (!num.has(index)) {
    p = ce.Zero;
    q = num;
  } else {
    const lin = getLinearCoefficients(num, index);
    if (lin) {
      p = lin.a;
      q = lin.b;
    }
  }
  if (p !== null && q !== null) {
    const twoA = ce.number(2).mul(aC);
    const shift = bC.div(twoA); // B/(2A)
    const cPrime = cC.sub(bC.mul(bC).div(ce.number(4).mul(aC))); // C − B²/(4A)
    const f0 = integrateInvSqrtQuadratic(cPrime, aC, index);
    if (f0) {
      const f0Shifted = f0.subs({ [index]: ce.symbol(index).add(shift) });
      const sqrtQ = ce.function('Sqrt', [radicand]);
      const term1 = p.div(aC).mul(sqrtQ); // (p/A)·√Q
      const coef0 = q.sub(p.mul(bC).div(twoA)); // q − pB/(2A)
      return add(term1, coef0.mul(f0Shifted));
    }
    // f0 null (no real closed form) — fall through.
  }

  // Case (c): xᵐ (m ≥ 2) over √(c + d·x²) (no linear term) via reduction.
  if (!bC.isSame(0)) return null;
  let m: number | null = null;
  if (isFunction(num, 'Power') && sym(num.op1) === index) {
    const ev = num.op2.re;
    if (ev !== null && Number.isInteger(ev) && ev >= 2) m = ev;
  }
  if (m === null) return null;

  return reduceMonomialOverSqrtQuadratic(m, cC, aC, radicand, index);
}

/** Binomial coefficient C(n, k) for small non-negative integers. */
function binomialCoefficient(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}

/**
 * The base `u` and the exponent `r·n` of `(u^r)^n`, with a rational `r` and an
 * integer `n`: `(u^(5/6))^2`, which is not `u^(5/3)` for a negative `u`. Its
 * derivative is `r·n·(u^r)^n/u`, as for one power.
 */
function nestedRationalPower(
  x: Expression
): { base: Expression; exponent: Rational } | undefined {
  if (!isFunction(x, 'Power') || !isFunction(x.op1)) return undefined;
  const n = asRational(x.op2);
  if (n === undefined || !isInteger(n)) return undefined;
  const inner = x.op1;
  if (inner.operator !== 'Power' && inner.operator !== 'Root') return undefined;
  const r = asRational(inner.op2);
  if (r === undefined) return undefined;
  return {
    base: inner.op1,
    exponent: rationalMul(n, inner.operator === 'Root' ? inverse(r) : r),
  };
}

/**
 * ∫ c·xᵐ·(a+b·x)^p dx for an integer m ≥ 0 and a rational exponent p, covering
 * the canonical `Sqrt(a+b·x)` and `Root(a+b·x, n)` forms and the
 * `Power(a+b·x, p)` form, with a bare or explicit x-coefficient, and a product
 * or a quotient of two or more such powers of the same a+b·x. Substituting
 * u = a+b·x (so x = (u−a)/b):
 *
 *   ∫ c·xᵐ·u^p dx = (c / b^{m+1}) · Σ_{k=0}^m C(m,k)·(−a)^{m−k} · ∫ u^{k+p} du
 *
 * with ∫u^t du = u^{t+1}/(t+1), or ln|u| when t = −1.
 *
 * This is exactly the case the `INTEGRATION_RULES` patterns miss: canonical √
 * is a `Sqrt` node (not `Power(_, 1/2)`) and the patterns also require an
 * explicit `Multiply(a, x)` (so a bare coefficient like `1+x` never matches).
 * As a result ∫√(1+x), ∫√(2x), ∫x·√(1+x), ∫(1+2x)^{3/2} all landed inert.
 */
function tryLinearPower(fn: Expression, index: string): Expression | null {
  const ce = fn.engine;
  let coeff: Expression = ce.One;
  let m = 0;
  let base: Expression | null = null;
  let p: Expression | null = null;
  // The factors that are powers of `base`, and whether their product is
  // `base^p`: the exponents of two powers cannot always be added
  const powers: Expression[] = [];
  let isOnePower = true;

  const factorsOf = (x: Expression): ReadonlyArray<Expression> =>
    isFunction(x, 'Multiply') ? x.ops : [x];
  const factors = isFunction(fn, 'Divide')
    ? [
        ...factorsOf(fn.op1).map((f) => ({ f, inDenominator: false })),
        ...factorsOf(fn.op2).map((f) => ({ f, inDenominator: true })),
      ]
    : factorsOf(fn).map((f) => ({ f, inDenominator: false }));
  for (const { f, inDenominator } of factors) {
    if (!f.has(index)) {
      coeff = inDenominator ? coeff.div(f) : coeff.mul(f);
      continue;
    }
    // Monomial xᵏ (k a non-negative integer)
    if (!inDenominator && sym(f) === index) {
      m += 1;
      continue;
    }
    if (
      !inDenominator &&
      isFunction(f, 'Power') &&
      sym(f.op1) === index &&
      isNumber(f.op2) &&
      f.op2.isInteger === true &&
      (f.op2.re ?? -1) >= 0
    ) {
      m += f.op2.re!;
      continue;
    }
    // A radical/power of a linear function of x
    let L: Expression | null = null;
    let pp: Expression | null = null;
    const nested = nestedRationalPower(f);
    if (nested) {
      L = nested.base;
      pp = ce.number(nested.exponent);
      isOnePower = false;
    } else if (isFunction(f, 'Sqrt')) {
      L = f.op1;
      pp = ce.Half;
    } else if (
      isFunction(f, 'Power') &&
      isNumber(f.op2) &&
      f.op2.isRational === true &&
      !f.op2.has(index)
    ) {
      L = f.op1;
      pp = f.op2;
    } else if (isFunction(f, 'Root') && asRational(f.op2) !== undefined) {
      L = f.op1;
      pp = ce.One.div(f.op2);
    }
    if (L === null || pp === null) return null;
    if (base !== null && !base.isSame(L)) return null;
    if (polynomialDegree(L, index) !== 1) return null;
    base = L;
    if (inDenominator) pp = pp.neg();
    p = p === null ? pp : p.add(pp);
    powers.push(inDenominator ? ce.One.div(f) : f);
    if (powers.length > 1) isOnePower = false;
  }

  if (base === null || p === null) return null;
  // A quotient with one power of `base` is left to the other rules
  if (isOnePower && isFunction(fn, 'Divide')) return null;

  const lin = getLinearCoefficients(base, index);
  if (!lin) return null;
  const b = lin.a; // x-coefficient (slope)
  const a = lin.b; // constant term (intercept)
  if (b.is(0)) return null;

  const u = base; // u = a + b·x
  const terms: Expression[] = [];
  for (let k = 0; k <= m; k++) {
    const binom = ce.number(binomialCoefficient(m, k));
    // (−a)^{m−k}; the exponent-0 case is written as 1: the power of an `a`
    // whose finiteness is not known keeps its form
    const aPow = m - k === 0 ? ce.One : a.neg().pow(ce.number(m - k));
    const tp1 = p.add(ce.number(k + 1)); // (k + p) + 1
    const log = () => ce.function('Ln', [ce.function('Abs', [u])]);
    // Two powers whose exponents cannot be added (`u^(1/2)·u^(2/3)`) are kept
    // as factors. The derivative of `P·u^(k+1)`, with `P` their product, is
    // `(p + k + 1)·P·u^k`, as for one power. For the sum -1, `P·u^(k+1)` is
    // constant on each side of `u = 0`. The product is made with `Product`,
    // because `mul()` expands `u`.
    const inner = isOnePower
      ? tp1.isSame(0)
        ? log()
        : u.pow(tp1).div(tp1)
      : new Product(ce, [
          ...powers,
          u.pow(ce.number(k + 1)),
          tp1.isSame(0) ? log() : ce.One.div(tp1),
        ]).asExpression();
    terms.push(binom.mul(aPow).mul(inner));
  }
  const sum = terms.length === 1 ? terms[0] : add(...terms);
  return coeff
    .mul(sum)
    .div(b.pow(ce.number(m + 1)))
    .evaluate();
}

/**
 * ∫ c·Q′(x)·Q(x)^p dx = c·Q(x)^{p+1}/(p+1), the reverse chain rule for a
 * (radical) power of a polynomial Q of degree ≥ 1. Recognizes one `Sqrt(Q)`
 * or `Power(Q, p)` factor (rational p ≠ −1) whose remaining cofactor is a
 * constant multiple of Q′. Handles e.g. ∫x·√(1−x²) (x = −½·(1−x²)′ →
 * −⅓(1−x²)^{3/2}) and ∫(2x+3)·√(x²+3x+1), which the linear-power handler and
 * the √(quadratic)-in-denominator reductions don't cover.
 */
function tryRadicalDerivative(
  fn: Expression,
  index: string
): Expression | null {
  const ce = fn.engine;
  const factors = isFunction(fn, 'Multiply') ? [...fn.ops] : [fn];

  for (let i = 0; i < factors.length; i++) {
    const f = factors[i];
    let Q: Expression | null = null;
    let p: Expression | null = null;
    if (isFunction(f, 'Sqrt')) {
      Q = f.op1;
      p = ce.Half;
    } else if (
      isFunction(f, 'Power') &&
      isNumber(f.op2) &&
      f.op2.isRational === true &&
      !f.op2.has(index) &&
      !f.op2.isSame(-1)
    ) {
      Q = f.op1;
      p = f.op2;
    }
    if (Q === null || p === null) continue;
    if (polynomialDegree(Q, index) < 1) continue;

    const qPrime = differentiate(Q, index);
    if (!qPrime || qPrime.isSame(0)) continue;

    const rest = factors.filter((_, j) => j !== i);
    const N =
      rest.length === 0
        ? ce.One
        : rest.length === 1
          ? rest[0]
          : ce.function('Multiply', rest);

    // The quotient must be free of `index`. `simplify()` cancels a common
    // factor (`(2x + 3)/(2x + 3)`), but it costs far more than the division,
    // so it runs only when the canonical quotient still mentions `index`:
    // `x^2` gives `N = 1`, `Q′ = 1`, a constant at once.
    const quotient = N.div(qPrime);
    const ratio = quotient.has(index) ? quotient.simplify() : quotient;
    if (ratio.has(index) || ratio.isNaN === true || ratio.isFinite === false)
      continue;

    const p1 = p.add(1);
    return ratio.mul(Q.pow(p1)).div(p1).evaluate();
  }
  return null;
}

/**
 * The largest `m + 2n + 2` that `tryEvenMonomialTimesRadicalQuadratic`
 * accepts: the reduction recurses once for each step of 2 in the exponent.
 */
const MAX_RADICAL_QUADRATIC_DEGREE = 32;

/**
 * ∫ k·xᵐ·(c + d·x²)^(n+½) dx for an even m ≥ 0, an integer n ≥ 0 and
 * constants k, c ≠ 0 and d ≠ 0. With Q = c + d·x²,
 *   xᵐ·Q^(n+½) = xᵐ·Qⁿ⁺¹/√Q = Σⱼ C(n+1, j)·cⁿ⁺¹⁻ʲ·dʲ·x^(m+2j)/√Q,
 * and each term is a case of `reduceMonomialOverSqrtQuadratic`, which ends at
 * ∫1/√Q (arcsin, arsinh or a logarithm). Handles e.g. ∫x²·√(1−x²) and
 * ∫(1−x²)^(3/2). Returns null for an odd m (the reverse chain rule and the
 * substitution handle it), for `√Q` alone (a dedicated rule handles it), when
 * d is not a real number (its sign chooses the form of ∫1/√Q), when c is not
 * real, and for d < 0 when c is not proven positive (√Q is not real for
 * c ≤ 0).
 */
function tryEvenMonomialTimesRadicalQuadratic(
  fn: Expression,
  index: string
): Expression | null {
  const ce = fn.engine;
  const factors = isFunction(fn, 'Multiply') ? [...fn.ops] : [fn];

  let Q: Expression | null = null;
  let n = -1;
  let m = 0;
  const constants: Expression[] = [];
  for (const f of factors) {
    if (!f.has(index)) {
      constants.push(f);
      continue;
    }
    if (sym(f) === index) return null; // m = 1, an odd power
    if (isFunction(f, 'Power') && sym(f.op1) === index) {
      if (m !== 0) return null;
      const e = asExactSmallInteger(f.op2);
      if (e === null || e < 2 || e % 2 !== 0) return null;
      m = e;
      continue;
    }
    if (Q !== null) return null;
    if (isFunction(f, 'Sqrt')) {
      Q = f.op1;
      n = 0;
      continue;
    }
    if (
      isFunction(f, 'Power') &&
      isNumber(f.op2) &&
      f.op2.isRational === true
    ) {
      // The exponent must be (2n + 1)/2 for an integer n ≥ 0.
      const twice = asExactSmallInteger(f.op2.mul(2));
      if (twice === null || twice < 1 || twice % 2 !== 1) return null;
      Q = f.op1;
      n = (twice - 1) / 2;
      continue;
    }
    return null;
  }
  if (Q === null) return null;
  if (m === 0 && n === 0) return null;
  if (m + 2 * n + 2 > MAX_RADICAL_QUADRATIC_DEGREE) return null;

  if (polynomialDegree(Q, index) !== 2) return null;
  const coeffs = getPolynomialCoefficients(Q, index);
  if (!coeffs || coeffs.length !== 3) return null;
  const [c, b, d] = coeffs; // Q = d·x² + b·x + c
  if (!b.isSame(0) || c.isSame(0) || d.isSame(0)) return null;
  if (c.has(index) || d.has(index)) return null;

  // I₀ = ∫1/√Q. The sign of d chooses the form, so d must be a real number.
  // For d > 0 and c > 0 it is arsinh. For d > 0 and any other c it is
  // ln(√d·x + √Q)/√d, with the principal branches. It is continuous on the
  // real line and its derivative is 1/√Q on each side of the roots of Q: for
  // x < −√(−c/d) it is ln|√d·x + √Q|/√d + iπ/√d, and between the roots, where
  // Q < 0, it keeps the imaginary part of the integral. arcosh is wrong for
  // x < −√(−c/d): the principal arcosh of a negative argument has the real
  // part arcosh(|x|), which decreases there. ln|…| is wrong between the roots,
  // where |√d·x + √Q| is constant.
  // For d < 0 it is arcsin, which needs c > 0 (otherwise √Q is not real): a
  // symbolic c must be positive for every real value of its symbols.
  // A c that is not real declines.
  const dN = d.N();
  const dVal = dN.re;
  if (!Number.isFinite(dVal) || dN.im !== 0 || dVal === 0) return null;
  const cN = c.N();
  if (isNumber(cN) ? cN.im !== 0 : !symbolsMayBeReal(c)) return null;
  let base: Expression | null;
  const cVal = cN.re;
  if (dVal > 0 && !(Number.isFinite(cVal) && cVal > 0)) {
    const sqrtD = ce.function('Sqrt', [d]);
    const x = ce.symbol(index);
    base = ce
      .function('Ln', [sqrtD.mul(x).add(ce.function('Sqrt', [Q]))])
      .div(sqrtD);
  } else if (dVal < 0 && !isNumber(cN) && !isPositiveForRealArguments(c)) {
    // The arcsin form needs c > 0, and `integrateInvSqrtQuadratic` reads a
    // symbolic c as positive.
    return null;
  } else base = integrateInvSqrtQuadratic(c, d, index);
  if (base === null) return null;

  const terms: Expression[] = [];
  for (let j = 0; j <= n + 1; j++) {
    const integral = reduceMonomialOverSqrtQuadratic(
      m + 2 * j,
      c,
      d,
      Q,
      index,
      base
    );
    if (integral === null) return null;
    const coef = ce
      .number(binomialCoefficient(n + 1, j))
      .mul(c.pow(ce.number(n + 1 - j)))
      .mul(d.pow(ce.number(j)));
    terms.push(coef.mul(integral));
  }
  const k = constants.length === 0 ? ce.One : mul(...constants);
  return k.mul(add(...terms)).evaluate();
}

/**
 * ∫ N/(√u ± √v)^k dx by rationalizing with the conjugate: multiplying by
 * (√u ∓ √v)^k clears the radical sum, since (√u+√v)(√u−√v) = u−v is a
 * polynomial (a constant when u, v share their leading coefficient, e.g.
 * a+b·x and c+b·x). The rationalized integrand is then integrated term by
 * term by the linear-power / radical handlers.
 *
 * Cleanly closes the k = 1 cases (`1/(√(a+bx)+√(c+bx))` → ⅔(…)^{3/2} terms);
 * for k ≥ 2 the expansion introduces √(u·v) cross terms, so it returns only
 * when every resulting term integrates (the `closes` guard) and otherwise
 * defers.
 */
function tryRationalizeRadicalSum(
  fn: Expression,
  index: string
): Expression | null {
  const ce = fn.engine;
  if (!isFunction(fn, 'Divide')) return null;

  const N = fn.op1;
  let D = fn.op2;
  let k = 1;
  if (
    isFunction(D, 'Power') &&
    isNumber(D.op2) &&
    D.op2.isInteger === true &&
    (D.op2.re ?? 0) >= 1
  ) {
    k = D.op2.re!;
    D = D.op1;
  }
  if (!isFunction(D, 'Add') || D.nops !== 2) return null;

  const [t1, t2] = D.ops;
  const hasSqrt = (e: Expression): boolean =>
    e.operator === 'Sqrt' || (isFunction(e) ? e.ops.some(hasSqrt) : false);
  // Both denominator terms must be radicals whose square is a polynomial — the
  // genuine √u ± √v shape (not e.g. x + √Q, a different Euler-substitution case).
  if (!hasSqrt(t1) || !hasSqrt(t2)) return null;
  const sq1 = t1.pow(2).evaluate();
  const sq2 = t2.pow(2).evaluate();
  if (polynomialDegree(sq1, index) < 0 || polynomialDegree(sq2, index) < 0)
    return null;

  const denomPoly = sq1.sub(sq2).evaluate(); // (√u)² − (√v)² = u − v
  if (denomPoly.is(0)) return null;

  const conj = t1.sub(t2); // √u − √v
  const conjPow =
    k === 1 ? conj : ce.expr(['Expand', conj.pow(ce.number(k))]).evaluate();
  const rationalized = ce
    .expr(['Expand', N.mul(conjPow).div(denomPoly.pow(ce.number(k)))])
    .evaluate();

  const F = antiderivative(rationalized, index);
  return F.has('Integrate') ? null : F;
}

/**
 * The factors of a numerator: the operands of a `Multiply`, `−1` and the
 * factors of the operand of a `Negate`, or the expression itself.
 */
function constantSplitFactors(expr: Expression): Expression[] {
  if (isFunction(expr, 'Multiply')) return [...expr.ops];
  if (isFunction(expr, 'Negate'))
    return [expr.engine.NegativeOne, ...constantSplitFactors(expr.op1)];
  return [expr];
}

/**
 * The step budget of one top-level call of the built-in antiderivative
 * (`antiderivative()`). A step is one `checkDeadline` call on the engine
 * frame: one entry in the recursive antiderivative, one integration by parts,
 * one substitution tried, one rule of `INTEGRATION_RULES` tried, one rule
 * that `replace()` tries (a rule step, which this budget counts and the
 * budgets of Rubi and of the compiler do not; see `StepBudget` in
 * `common/interruptible.ts`), and the other checkpoints of the engine code
 * that the integrator calls (evaluation, expansion, simplification). The
 * recursive calls, and the integrals that the integrator evaluates inside the
 * call, spend steps from the same budget.
 *
 * When the budget is spent, the result is the unevaluated `Integrate` of the
 * integrand, as the Rubi driver returns when its budget (`RUBI_STEP_BUDGET`
 * in `rubi/driver.ts`) is spent. A step budget, not a wall-clock budget,
 * decides when the search gives up, so the same integrand gives the same
 * answer on every machine. A deadline of a caller (`ce.withTimeLimit`) or a
 * step budget of a caller (`ce.withStepBudget`) still applies inside, and its
 * expiry goes to the caller.
 */
//
// Calibrated with the 93 test files that use `Integrate`, `DSolve` or
// `antiderivative` (1,663 top-level calls, rule steps counted): the median
// was 4 steps, the 99th percentile 765, and the most 11,442 (the seven-deep
// chain of `compile-interval-integrate.test.ts`). The budget is about nine
// times the most. The integrand `(1 + sin y + cos 2y)^12·e^y`, which has no
// elementary antiderivative, spends the budget in about 1 s on the
// development machine.
export const ANTIDERIVATIVE_STEP_BUDGET = 100_000;

/**
 * The step budget that `antiderivative()` uses. It is
 * `ANTIDERIVATIVE_STEP_BUDGET`; a test can set a smaller value, to spend the
 * budget in less time.
 *
 * @internal
 */
export const antiderivativeBudget: { steps: number } = {
  steps: ANTIDERIVATIVE_STEP_BUDGET,
};

/** The label of the span that holds the budget of `antiderivative()`. */
const ANTIDERIVATIVE_SPAN = 'integrate:antiderivative';

/**
 * The steps that the last top-level call of `antiderivative()` spent (see
 * `ANTIDERIVATIVE_STEP_BUDGET`), and if the budget was spent before the
 * search ended. A diagnostic: it is shared by every engine.
 */
export const antiderivativeStats: { steps: number; spent: boolean } = {
  steps: 0,
  spent: false,
};

/**
 * Run `fn` in a span labelled `label` that has a step budget of `steps`, and
 * return `onSpent()` if that budget is spent before `fn` ends.
 *
 * The budget counts rule steps (`ruleSteps` of `StepBudget`). Only an
 * expiry of this span becomes `onSpent()`. An expiry of an enclosing
 * span (a deadline or a step budget of the caller) is thrown again, to the
 * caller, and so is every other error. `stats`, when given, receives the
 * steps that `fn` spent and if the budget was spent.
 */
export function withIntegrationStepBudget<T>(
  ce: Expression['engine'],
  limit: { steps: number; label: string },
  fn: () => T,
  onSpent: () => T,
  stats?: { steps: number; spent: boolean }
): T {
  try {
    return ce._withBudget({ ...limit, ruleSteps: true }, () => {
      const budget = ce._deadlineFrame?.budgets?.at(-1);
      try {
        return fn();
      } finally {
        if (stats) {
          stats.steps = limit.steps - (budget?.left ?? limit.steps);
          stats.spent = (budget?.left ?? 0) < 0;
        }
      }
    });
  } catch (e) {
    // This runs after the span has closed, so `ce._deadlineFrame` is the
    // frame of the caller. When that frame has expired, its own expiry is
    // thrown.
    throwIfCallerCancellation(e, ce._deadlineFrame);
    // The name is checked, not `instanceof`: a plugin bundle has its own
    // copy of the `CancellationError` class.
    if (
      e instanceof Error &&
      e.name === 'CancellationError' &&
      (e as { cause?: unknown }).cause === 'step-budget' &&
      (e as { attribution?: string }).attribution === limit.label
    )
      return onSpent();
    throw e;
  }
}

export function antiderivative(fn: Expression, index: string): Expression {
  const ce = fn.engine;
  fn = foldZeroProducts(fn, [index]);
  // A call made while a call of `antiderivative()` is active (a recursive
  // call, or an integral that the integrator evaluates) spends steps from the
  // budget of the outermost call.
  if (ce._deadlineFrame?.spans.includes(ANTIDERIVATIVE_SPAN))
    return antiderivativeInVariable(fn, index);
  return withIntegrationStepBudget(
    ce,
    { steps: antiderivativeBudget.steps, label: ANTIDERIVATIVE_SPAN },
    () => antiderivativeInVariable(fn, index),
    () => integrate(fn, index),
    antiderivativeStats
  );
}

/** The search finds the variable by its name, so a variable that has the name
 * of a library constant gets another name first (`withVariableRenamed()`). */
function antiderivativeInVariable(fn: Expression, index: string): Expression {
  if (isLibraryConstantName(fn.engine, index)) {
    const result = withVariableRenamed(fn, index, antiderivativeInUnit);
    if (result !== undefined) return result;
    // The result holds an integral over the new name. The search by name gives
    // it with the variable, when the name has one meaning in `fn`.
    if (holdsQualifiedName(fn, index)) return integrate(fn, index);
  }
  return antiderivativeInUnit(fn, index);
}

function antiderivativeInUnit(fn: Expression, index: string): Expression {
  const ce = fn.engine;
  if (ce.angularUnit === 'rad') return antiderivativeInRadians(fn, index);
  // The table, the rules and the substitution routes below hold the RADIAN
  // antiderivatives, and the derivative they call scales for the unit, so in
  // another unit the two disagree (`∫ sin x dx` was `−cos x` in degree mode,
  // where it is `−(180/π) cos x`). The integrand is rewritten to the radian
  // convention with an exact factor, integrated with the engine in radian
  // mode (the evaluations and derivatives inside then read the rewritten
  // tree in the convention it is written in), and the result is mapped back
  // to the engine's unit (`withRadianConvention`).
  return withRadianConvention(fn, index, (radian) =>
    antiderivativeInRadians(radian, index)
  );
}

/**
 * The functions that are constant between jumps. Their derivative is 0
 * almost everywhere, which is all that a substitution rule reads, but the
 * function itself jumps.
 */
const STEP_FUNCTIONS = ['Floor', 'Ceil', 'Round', 'Truncate'];

/**
 * True when `expr` applies a step function to an argument that depends on
 * `index`.
 */
function hasStepOfIndex(expr: Expression, index: string): boolean {
  if (!isFunction(expr)) return false;
  if (STEP_FUNCTIONS.includes(expr.operator) && expr.has(index)) return true;
  return expr.ops.some((op) => hasStepOfIndex(op, index));
}

function antiderivativeInRadians(fn: Expression, index: string): Expression {
  const result = antiderivativeCandidate(fn, index);
  // A rule for a composite integrand `F(u(x))·u'(x)` reads the derivative of
  // a step function as 0, so `∫ sin(x − Round(x))/(x − Round(x)) dx` came out
  // as `Si(x − Round(x))`. That function jumps where `Round` does, so it is
  // not an antiderivative over an interval that holds a jump, and the
  // fundamental theorem gave a wrong definite integral (CE-138). A result
  // that holds a step function of the variable, for an integrand that holds
  // one, is not returned.
  if (
    !result.has('Integrate') &&
    hasStepOfIndex(fn, index) &&
    hasStepOfIndex(result, index)
  )
    return integrate(fn, index);
  return result;
}

function antiderivativeCandidate(fn: Expression, index: string): Expression {
  // Preserve established primitive forms and avoid speculative work on ordinary
  // inputs. Only a still-unresolved expression enters the bounded new searches.
  const established = establishedAntiderivativeInRadians(fn, index);
  if (!established.has('Integrate')) return established;
  const trigPower = integrateSinCosPower(fn, index);
  if (trigPower) return trigPower;
  const logarithmic = logarithmicPrimitive(fn, index);
  if (logarithmic) return logarithmic;
  const composed = integrateComposition(fn, index, (body, variable) =>
    antiderivative(body, variable)
  );
  if (composed) return composed;
  // An orthogonal polynomial of a literal degree has no antiderivative rule
  // of its own: its polynomial (`ChebyshevT(3, x)` is `4x³ − 3x`) has one.
  // Last, so that an integrand that another route already handles keeps
  // that route's form.
  const expanded = expandOrthogonalPolynomials(fn, index);
  if (expanded !== fn) return antiderivative(expanded, index);
  return established;
}

function establishedAntiderivativeInRadians(
  fn: Expression,
  index: string
): Expression {
  // Bound the symbolic-integration recursion by the engine deadline: some
  // rational/parametric integrands (e.g. a linear numerator over a fully
  // symbolic quadratic) explore an unbounded search here, and without a
  // checkpoint the recursion ignored the evaluation deadline entirely.
  checkDeadline(fn.engine._deadlineFrame);

  if (isFunction(fn, 'Function')) return antiderivative(fn.op1, index);
  // The value of a block is its last statement, with the values that the
  // statements before it assign. A block that is more than a sequence of
  // local assignments stays unevaluated.
  if (isFunction(fn, 'Block')) {
    const value = blockValue(fn.engine, fn, index, [index]);
    if (value === undefined) return integrate(fn, index);
    return antiderivative(
      fn.localScope ? rebindEscaping(value, fn.localScope) : value,
      index
    );
  }
  if (isFunction(fn, 'Delimiter')) return antiderivative(fn.op1, index);

  const ce = fn.engine;

  // A nested definite integral — the inner `∫` of a multivariate
  // `∫∫ f dx dy` — reaches the outer antiderivative inert. Evaluate it so we
  // integrate a concrete integrand: the inner `∫₃⁴ x·y dx` collapses to
  // `7/2·y` before we integrate it over `y`. If it stays unresolved (still an
  // `Integrate`), fall through to the inert path unchanged.
  // See ../latex-syntax/dictionary/README.md (integral subsystem).
  if (isFunction(fn, 'Integrate')) {
    const inner = fn.evaluate();
    if (!isFunction(inner, 'Integrate')) return antiderivative(inner, index);
  }

  // Same treatment for a transformer head (`∫ Simplify(f) dx`, e.g. from the
  // pipeline `f |> Simplify |> Integrate`): the transformation is a
  // computation step — integrate the transformed expression, not an opaque
  // `Simplify` node.
  const reduced = reduceTransformerHead(fn, [index]);
  if (reduced !== fn) return antiderivative(reduced, index);

  // The rules read the arguments of a call by position, so a spread argument
  // is written out first. The body of a called function can hold one:
  // `h(x)` with `h(t) = Multiply(...take([t, y], 2))`.
  const written = withSpreadsWrittenOut(fn, [index]);
  if (written !== fn) return antiderivative(written, index);
  if (holdsUnreadableSpread(fn, [index])) return integrate(fn, index);

  // Is it the index?
  if (sym(fn) === index) return ce.expr(['Divide', ['Power', fn, 2], 2]);

  // `Nothing` is not a constant: an integrand that is `Nothing` has no value,
  // so its integral has none and stays unevaluated, as under `.N()`. The
  // product below would erase it (`Nothing·x` is `x`), and `∫₀¹ Nothing dx`
  // was 1. A piecewise integrand reaches this case on each cell where its
  // selected branch is `Nothing` (`Which(x < 1/2, x, True, Nothing)` on
  // [1/2, 1]): the cell integral stays unevaluated, so the whole integral
  // does (`integratePiecewise()`, `symbolic/piecewise-integrate.ts`).
  if (sym(fn) === 'Nothing') return integrate(fn, index);

  // Is it a constant?
  if (!fn.has(index)) return ce.expr(['Multiply', fn, ce.symbol(index)]);

  const special = specialAntiderivative(fn, index);
  if (special) return special;

  // An exponential of a sum hides the product needed by reverse-chain
  // matching, e.g. exp(x + exp(x)). Splitting e^(a+b) is branch-safe, unlike
  // arbitrary complex powers. Only try a bounded number of summands, and do
  // not recurse through the full integrator if the chain match fails.
  const exponent = isFunction(fn, 'Exp')
    ? fn.op1
    : isFunction(fn, 'Power') && isLibraryConstant(fn.op1, 'ExponentialE')
      ? fn.op2
      : undefined;
  if (
    isFunction(exponent, 'Add') &&
    fn.isPure &&
    exponent.nops <= 8 &&
    exponent.ops.some(
      (op) =>
        op.has(index) &&
        (isFunction(op, 'Exp') ||
          (isFunction(op, 'Power') &&
            isLibraryConstant(op.op1, 'ExponentialE')))
    )
  ) {
    // `ce._fn` and not `ce.function`: a canonical `Multiply` of exponentials
    // folds `e^a · e^b` back to `e^(a + b)`, which is the form being split.
    const product = ce._fn(
      'Multiply',
      exponent.ops.map((op) => ce.function('Exp', [op]))
    );
    const nested = tryUSubstitution(product, index);
    if (nested && !nested.has('Integrate')) return nested;
  }

  // ∫√x dx and ∫1/√x dx. `√x` and `x^(−1/2)` canonicalize to `Sqrt(x)` and
  // `Divide(1, Sqrt(x))` — not `Power` nodes — so the Power-based power rule
  // further below never matches them. Handle them here with exponent ±1/2.
  // (Bare index only; compound radicals like √(1−x²) are handled separately.)
  if (isFunction(fn, 'Sqrt') && sym(fn.op1) === index)
    return integrateIndexPower(index, ce.Half);
  if (
    isFunction(fn, 'Divide') &&
    fn.op1.isSame(1) &&
    isFunction(fn.op2, 'Sqrt') &&
    sym(fn.op2.op1) === index
  )
    return integrateIndexPower(index, ce.Half.neg());

  // Non-elementary closed forms: ∫e^(quadratic) → Erf/Erfi (Gaussian) and
  // ∫cos(a x²)/∫sin(a x²) → Fresnel C/S. Checked here (before the Add /
  // Multiply / Divide branches) so the bare integrand reaches them; a
  // constant-scaled integrand like ∫3·e^(−x²) is reduced by the Multiply
  // branch and recurses back to these.
  const gaussian = tryGaussianIntegral(fn, index);
  if (gaussian) return gaussian;
  const fresnel = tryFresnelIntegral(fn, index);
  if (fresnel) return fresnel;

  // ∫ c·xᵐ·(a+b·x)^p (rational p, Sqrt or Power form, bare or explicit
  // coefficient) — the canonical-√ / bare-coefficient case the pattern rules
  // miss. Tried before the Add/Multiply branches so the whole product reaches
  // it intact (e.g. x·√(1+x)).
  const linPow = tryLinearPower(fn, index);
  if (linPow) return linPow;

  // ∫ c·Q′·Q^p (reverse chain rule for a radical power of a polynomial),
  // e.g. ∫x·√(1−x²). Tried before the Multiply branch so the whole product is
  // examined as a unit.
  const radDeriv = tryRadicalDerivative(fn, index);
  if (radDeriv) return radDeriv;

  // ∫ k·xᵐ·(c + d·x²)^(n+½) for an even m, e.g. ∫x²·√(1−x²) and
  // ∫(1−x²)^(3/2): a sum of xᵏ/√Q reductions.
  const evenRadical = tryEvenMonomialTimesRadicalQuadratic(fn, index);
  if (evenRadical) return evenRadical;

  // ∫ N/(√u ± √v)^k — rationalize with the conjugate (√u∓√v clears the radical
  // sum). Tried before the generic Divide branch, which would otherwise route
  // the radical-sum denominator to the inert path.
  const radSum = tryRationalizeRadicalSum(fn, index);
  if (radSum) return radSum;

  // Apply the chain rule
  if (isFunction(fn, 'Add')) {
    const terms = fn.ops.map((op) => antiderivative(op, index));
    return add(...(terms as Expression[])).evaluate();
  }

  if (isFunction(fn, 'Negate')) return antiderivative(fn.op1, index).neg();

  if (isFunction(fn, 'Multiply')) {
    // Separate constant factors from variable factors
    const constantFactors: Expression[] = [];
    const variableFactors: Expression[] = [];

    for (const op of fn.ops) {
      if (!op.has(index)) {
        constantFactors.push(op);
      } else {
        variableFactors.push(op);
      }
    }

    // If we have constant factors, pull them out: ∫ c*f(x) dx = c * ∫f(x) dx
    if (constantFactors.length > 0) {
      const constantProduct = mul(...constantFactors);
      if (variableFactors.length === 0) {
        // All constants: ∫ c dx = cx
        return constantProduct.mul(ce.symbol(index));
      }
      const variableProduct =
        variableFactors.length === 1
          ? variableFactors[0]
          : mul(...variableFactors);

      // Try u-substitution on variable part first
      if (variableFactors.length > 1) {
        const uSubResult = tryUSubstitution(variableProduct, index);
        if (uSubResult) return constantProduct.mul(uSubResult).evaluate();
      }

      // Try cyclic e^x * trig patterns
      if (variableFactors.length === 2) {
        const cyclicResult = tryCyclicExpTrigIntegral(variableFactors, index);
        if (cyclicResult) return constantProduct.mul(cyclicResult).evaluate();
      }

      // Polynomial × eˣ × trig (the cyclic solver composed with by-parts)
      const polyExpTrig = tryPolyExpTrigIntegral(variableFactors, index);
      if (polyExpTrig) return constantProduct.mul(polyExpTrig).evaluate();

      const antideriv = antiderivative(variableProduct, index);
      return constantProduct.mul(antideriv).evaluate();
    }

    // No constant factors - all terms contain the variable
    // First try u-substitution (chain rule recognition)
    const uSubResult = tryUSubstitution(fn, index);
    if (uSubResult) return uSubResult;

    // Try cyclic e^x * trig patterns (must be before integration by parts)
    // These patterns would cause infinite recursion with standard integration by parts
    const cyclicResult = tryCyclicExpTrigIntegral(fn.ops, index);
    if (cyclicResult) return cyclicResult;

    // Polynomial × eˣ × trig — by-parts composed with the cyclic solver, but
    // solved in closed form (exact polynomial coefficients) to avoid the
    // unbounded by-parts/cyclic recursion. Must precede integration by parts.
    const polyExpTrig = tryPolyExpTrigIntegral(fn.ops, index);
    if (polyExpTrig) return polyExpTrig;

    // Polynomial × exp, sin or cos of a linear argument, in closed form.
    // Must precede integration by parts, whose search for a polynomial of
    // high degree spends the step budget.
    const polyLinear = tryPolyTimesLinearExpTrig(fn.ops, index);
    if (polyLinear) return polyLinear;

    // Products of powers of the index fold to a single power:
    // x^m·x^(2m+2) → x^(3m+2), which the power rule integrates directly
    const folded = foldIndexPowers(fn.ops, index);
    if (folded !== null) return antiderivative(folded, index);

    // Then try integration by parts for products of variable terms
    if (fn.ops.length >= 2) {
      const result = tryIntegrationByParts(fn.ops, index, 0);
      if (result) return result;
    }

    // Expanding can reduce the product to a sum of power-rule terms —
    // e.g. x^m·(a+b·x^(2+2m))²: the symbolic exponents defeat both
    // u-substitution and by-parts, but every expanded term is a constant
    // times powers of x. Tried AFTER by-parts so integrands that by-parts
    // already solves keep their current (unexpanded) antiderivative form.
    const expanded = expandAll(fn);
    if (isFunction(expanded, 'Add')) return antiderivative(expanded, index);

    // Fall through to rule-based matching
  }

  if (isFunction(fn, 'Divide')) {
    // First try to cancel common factors in the numerator and denominator
    // This helps with cases like ∫ (x+1)/(x²+3x+2) dx where (x+1) cancels
    const cancelled = cancelCommonFactors(fn, index);
    if (!cancelled.isSame(fn)) {
      // If cancellation changed the expression, integrate the simplified form
      return antiderivative(cancelled, index);
    }

    // Pull a constant (index-free) factor out of a Multiply denominator:
    // ∫ N/(c·D) dx = (1/c)·∫ N/D dx. Without this, denominators that
    // canonicalize to a Multiply rather than an Add — e.g. 2(1+x²) stays
    // Multiply(2, Add(x², 1)) — miss the quadratic/arctan rules below
    // (getQuadraticCoefficients looks for a bare x² factor, not 2·(…)) and
    // fall to the numeric partial-fraction fallback, leaking floats
    // (∫1/(2(1+x²)) → 0.5·arctan x instead of the exact ½·arctan x). This is
    // the root cause of the ∫x·arctan x by-parts coefficient leak, whose
    // inner integral is ∫x²/(2(1+x²)).
    if (isFunction(fn.op2, 'Multiply')) {
      const denomFactors = fn.op2.ops;
      const constFactors = denomFactors.filter((f) => !f.has(index));
      const varFactors = denomFactors.filter((f) => f.has(index));
      if (constFactors.length > 0 && varFactors.length > 0) {
        const constProduct = mul(...constFactors);
        const newDenom =
          varFactors.length === 1 ? varFactors[0] : mul(...varFactors);
        const inner = antiderivative(fn.op1.div(newDenom), index);
        if (inner.operator !== 'Integrate')
          return inner.div(constProduct).evaluate();
      }
    }

    // Pull the constant (index-free) factors out of the numerator:
    // ∫ c·N/D dx = c·∫ N/D dx. This is the same split that the Multiply
    // branch does for a product. Without it, `a·sin(t)/t` stays inert,
    // because the Si/Ci/Ei/li cases below and many other cases look for a
    // bare numerator, while `a·(sin(t)/t)` (a Multiply) closes. A Negate
    // numerator gives the factor −1. A numerator that is fully constant
    // (other than 1) is split too: `a/ln(x)` integrates as a·∫1/ln(x).
    // If the inner integral stays unevaluated, the cases below are tried on
    // the full quotient, as before.
    if (fn.op2.has(index) && !fn.op1.isSame(1)) {
      const numFactors = constantSplitFactors(fn.op1);
      const constFactors = numFactors.filter((f) => !f.has(index));
      if (constFactors.length > 0) {
        const varFactors = numFactors.filter((f) => f.has(index));
        const newNum =
          varFactors.length === 0
            ? ce.One
            : varFactors.length === 1
              ? varFactors[0]
              : mul(...varFactors);
        const innerFn = newNum.div(fn.op2);
        // Recursion guard: canonicalization of the new quotient can move a
        // constant back into the numerator (for example a sign). If this
        // occurs, do not recurse, because the same split could repeat.
        const reintroduced =
          isFunction(innerFn, 'Divide') &&
          !innerFn.op1.isSame(1) &&
          constantSplitFactors(innerFn.op1).some((f) => !f.has(index));
        if (!reintroduced) {
          const inner = antiderivative(innerFn, index);
          if (inner.operator !== 'Integrate')
            return mul(...constFactors)
              .mul(inner)
              .evaluate();
        }
      }
    }

    // Case A: If deg(numerator) >= deg(denominator), divide first
    // ∫ P(x)/Q(x) dx where deg(P) >= deg(Q) becomes ∫ (quotient + remainder/Q) dx
    // Requires deg(Q) ≥ 1: an x-free denominator is handled by the constant
    // branch below — "dividing" by it here loops forever, because the
    // quotient re-canonicalizes to the same Divide(P, c) shape
    // (∫x¹¹/(a+bx²)² overflowed the stack this way: the polynomial quotient
    // is Divide(…, b⁴), whose integration re-entered this case).
    const numDeg = polynomialDegree(fn.op1, index);
    const denDeg = polynomialDegree(fn.op2, index);
    if (numDeg >= 0 && denDeg >= 1 && numDeg >= denDeg) {
      const divResult = polynomialDivide(fn.op1, fn.op2, index);
      if (divResult) {
        const [quotient, remainder] = divResult;
        // Guard: with symbolic coefficients the remainder's leading terms
        // can be algebraically zero without being structurally zero, so the
        // division may not actually reduce the degree. Recursing then loops
        // forever on same-degree fractions with ever-growing coefficients
        // (stack overflow on e.g. (d+ex)³(f+gx)²/(d²−e²x²)). Require an
        // actual degree decrease before recursing on the remainder.
        const remDeg = polynomialDegree(remainder, index);
        if (remainder.isSame(0) || (remDeg >= 0 && remDeg < denDeg)) {
          // ∫ P/Q dx = ∫ quotient dx + ∫ remainder/Q dx
          const quotientIntegral = antiderivative(quotient, index);
          if (!remainder.isSame(0)) {
            const remainderFraction = remainder.div(fn.op2);
            const remainderIntegral = antiderivative(remainderFraction, index);
            return add(quotientIntegral, remainderIntegral);
          }
          return quotientIntegral;
        }
        // Division did not reduce the degree: fall through to the other
        // strategies (or the inert integral).
      }
    }

    // Biquadratic denominators with no real roots (e.g. x⁴+1) factor into
    // two real irreducible quadratics with irrational coefficients, which the
    // rational factorizer and findUnivariateRoots both miss — without this
    // they leak floats via the numeric fallback. Tried here (proper fractions
    // only; polynomial division above already reduced deg(num) ≥ deg(den)).
    {
      const biquad = tryBiquadraticPartialFractions(fn.op1, fn.op2, index);
      if (biquad) return biquad;
    }

    if (!fn.op2.has(index)) {
      // ∫ f(x)/c dx = (1/c) * ∫f(x) dx
      const antideriv = antiderivative(fn.op1, index);
      return fn.engine.expr(['Divide', antideriv, fn.op2]);
    }
    // Handle ∫ 1/x dx = ln|x|
    if (fn.op1.isSame(1) && sym(fn.op2) === index) {
      return ce.expr(['Ln', ['Abs', ce.symbol(index)]]);
    }
    // Handle ∫ c/x dx = c * ln|x|
    if (!fn.op1.has(index) && sym(fn.op2) === index) {
      return ce.expr(['Multiply', fn.op1, ['Ln', ['Abs', ce.symbol(index)]]]);
    }
    // Handle ∫ c/(1+x²) dx = c * arctan(x)
    // Canonical form: ['Divide', c, ['Add', ['Power', 'x', 2], 1]]
    if (
      !fn.op1.has(index) &&
      fn.op2.operator === 'Add' &&
      isFunction(fn.op2) &&
      fn.op2.nops === 2
    ) {
      const addOps = fn.op2.ops;
      // Check for x² + 1 form
      const powerTerm = addOps.find(
        (op) =>
          isFunction(op, 'Power') && sym(op.op1) === index && op.op2.isSame(2)
      );
      const oneTerm = addOps.find((op) => op.isSame(1));
      if (powerTerm && oneTerm) {
        const arctan = ce.expr(['Arctan', ce.symbol(index)]);
        if (fn.op1.isSame(1)) {
          return arctan;
        }
        return fn.op1.mul(arctan);
      }
    }

    // With u = √(x² − 1), dx/(x·u) = du/(1 + u²) on both intervals.
    // The derivative of arcsec(x) has |x| in the denominator.
    // Canonical form: ['Divide', 1, ['Multiply', 'x', ['Sqrt', ['Add', ['Power', 'x', 2], -1]]]]
    if (
      fn.op1.isSame(1) &&
      fn.op2.operator === 'Multiply' &&
      isFunction(fn.op2) &&
      fn.op2.nops === 2
    ) {
      const mulOps = fn.op2.ops;
      const xTerm = mulOps.find((op) => sym(op) === index);
      const sqrtTerm = mulOps.find((op) => op.operator === 'Sqrt');
      if (xTerm && isFunction(sqrtTerm)) {
        const sqrtInner = sqrtTerm.op1;
        // Check if sqrt inner is x² - 1: ['Add', ['Power', 'x', 2], -1]
        if (isFunction(sqrtInner, 'Add') && sqrtInner.nops === 2) {
          const innerOps = sqrtInner.ops;
          const powerTerm = innerOps.find(
            (op) =>
              isFunction(op, 'Power') &&
              sym(op.op1) === index &&
              op.op2.isSame(2)
          );
          const negOneTerm = innerOps.find((op) => op.isSame(-1));
          if (powerTerm && negOneTerm) {
            return ce.function('Arctan', [sqrtTerm]);
          }
        }
      }
    }

    // Handle ∫ 1/√(1-x²) dx = arcsin(x), ∫ 1/√(x²+1) dx = arsinh(x),
    // ∫ 1/√(x²-1) dx = ln(x + √(x²-1)), not arcosh(x): see
    // `integrateInvSqrtQuadratic`.  Canonical form here is Divide(1, Sqrt(q))
    // — the current form of 1/√q. (Before the 1/√u → √(1/u) fold was gated
    // for branch safety, these reached the integrator as Sqrt(1/q), matched
    // by the Sqrt branch further below; that path is kept for such inputs.)
    if (fn.op1.isSame(1) && isFunction(fn.op2, 'Sqrt')) {
      const q = fn.op2.op1;
      if (isFunction(q, 'Add') && q.nops === 2) {
        const qOps = q.ops;
        const oneTerm = qOps.find((op) => op.isSame(1));
        const negX2Term = qOps.find(
          (op) =>
            isFunction(op, 'Negate') &&
            op.op1.operator === 'Power' &&
            isFunction(op.op1) &&
            sym(op.op1.op1) === index &&
            op.op1.op2.isSame(2)
        );
        const x2Term = qOps.find(
          (op) =>
            isFunction(op, 'Power') && sym(op.op1) === index && op.op2.isSame(2)
        );
        const negOneTerm = qOps.find((op) => op.isSame(-1));
        if (oneTerm && negX2Term) return ce.expr(['Arcsin', ce.symbol(index)]);
        if (oneTerm && x2Term) return ce.expr(['Arsinh', ce.symbol(index)]);
        if (negOneTerm && x2Term)
          return ce.function('Ln', [ce.symbol(index).add(fn.op2)]);
      }
    }

    // ∫ N(x)/√Q(x) dx with Q a degree-1/2 polynomial: derivative-in-numerator
    // (∫x/√(1−x²) → −√(1−x²)) and the xᵐ/√(c+dx²) reduction
    // (∫x²/√(1−x²) → ½(arcsin x − x√(1−x²))).
    if (isFunction(fn.op2, 'Sqrt')) {
      const radResult = tryRadicalQuadratic(fn.op1, fn.op2.op1, index);
      if (radResult) return radResult;
    }

    // Non-elementary ∫ sin(k·x)/x dx = Si(k·x) and ∫ cos(k·x)/x dx = Ci(k·x)
    // (denominator is the bare index, argument linear through the origin, i.e.
    // arg/x is a non-zero constant — covers both `x` and `k·x`).
    if (
      sym(fn.op2) === index &&
      (isFunction(fn.op1, 'Sin') || isFunction(fn.op1, 'Cos'))
    ) {
      const arg = fn.op1.op1;
      const ratio = arg.div(ce.symbol(index)).simplify();
      if (arg.has(index) && !ratio.has(index) && !ratio.isSame(0)) {
        const op = isFunction(fn.op1, 'Sin') ? 'SinIntegral' : 'CosIntegral';
        return ce.function(op, [arg]);
      }
    }

    // Non-elementary ∫ e^(k·x)/x dx = Ei(k·x) (exponential integral). The
    // numerator is e to a linear-through-origin power (arg/x a non-zero
    // constant), the denominator the bare index. d/dx Ei(k·x) = e^(k·x)/x.
    if (sym(fn.op2) === index) {
      let expArg: Expression | null = null;
      if (isFunction(fn.op1, 'Exp')) expArg = fn.op1.op1;
      else if (
        isFunction(fn.op1, 'Power') &&
        isLibraryConstant(fn.op1.op1, 'ExponentialE')
      )
        expArg = fn.op1.op2;
      if (expArg && expArg.has(index)) {
        const ratio = expArg.div(ce.symbol(index)).simplify();
        if (!ratio.has(index) && !ratio.isSame(0))
          return ce.function('ExpIntegralEi', [expArg]);
      }
    }

    // Non-elementary ∫ 1/ln(k·x) dx = (1/k)·li(k·x) (logarithmic integral).
    // d/dx (1/k)·li(k·x) = (1/k)·k/ln(k·x) = 1/ln(k·x). For the bare index
    // (k = 1) this is just li(x).
    if (fn.op1.isSame(1) && isFunction(fn.op2, 'Ln') && fn.op2.op1.has(index)) {
      const arg = fn.op2.op1;
      const ratio = arg.div(ce.symbol(index)).simplify();
      if (!ratio.has(index) && !ratio.isSame(0)) {
        const li = ce.function('LogIntegral', [arg]);
        return ratio.isSame(1) ? li : li.div(ratio);
      }
    }

    // Case D: Recognize ∫ f'(x)/f(x) dx = ln|f(x)|
    // Check if numerator is a constant multiple of the derivative of denominator
    if (fn.op1.has(index)) {
      const denomDeriv = differentiate(fn.op2, index);
      if (denomDeriv && !denomDeriv.isSame(0)) {
        // Check if numerator = c * denomDeriv for some constant c
        // numerator / denomDeriv should be a constant (no variable)
        const ratio = fn.op1.div(denomDeriv).simplify();
        if (!ratio.has(index)) {
          // ∫ c*f'(x)/f(x) dx = c*ln|f(x)|
          const lnExpr = ce.expr(['Ln', ['Abs', fn.op2]]);
          if (ratio.isSame(1)) {
            return lnExpr;
          }
          return ratio.mul(lnExpr);
        }
      }
    }

    // Case D2: Recognize ∫ 1/(g(x)·h(x)) dx = ln|h(x)| when g(x) = d/dx(h(x))
    // This handles patterns like ∫ 1/(x·ln(x)) dx = ln|ln(x)|
    // because 1/x = d/dx(ln(x)), so 1/(x·ln(x)) = (1/x)/ln(x) = h'(x)/h(x)
    if (
      (fn.op1.isSame(1) || !fn.op1.has(index)) &&
      fn.op2.operator === 'Multiply' &&
      isFunction(fn.op2)
    ) {
      const factors = fn.op2.ops;
      // For each factor f, check if numerator / (product of other factors) = c * d/dx(f)
      for (let i = 0; i < factors.length; i++) {
        const f = factors[i];
        const fDeriv = differentiate(f, index);
        if (!fDeriv || fDeriv.isSame(0)) continue;

        // Compute product of other factors
        const otherFactors = factors.filter((_, j) => j !== i);
        const otherProduct =
          otherFactors.length === 1 ? otherFactors[0] : mul(...otherFactors);

        // Check if numerator / otherProduct = c * fDeriv for some constant c
        // This means: numerator = c * fDeriv * otherProduct
        const ratio = fn.op1.div(otherProduct.mul(fDeriv)).simplify();
        if (!ratio.has(index)) {
          // ∫ 1/(g·h) dx where g = c·h' gives c·ln|h|
          const lnExpr = ce.expr(['Ln', ['Abs', f]]);
          if (ratio.isSame(1)) {
            return lnExpr;
          }
          return ratio.mul(lnExpr);
        }
      }
    }

    // Handle ∫ 1/(ax+b) dx = (1/a) * ln|ax+b|
    // Check if denominator is a linear function of x
    if (fn.op1.isSame(1) || !fn.op1.has(index)) {
      const linearCoeffs = getLinearCoefficients(fn.op2, index);
      if (linearCoeffs) {
        const { a, b: _b } = linearCoeffs;
        // ∫ 1/(ax+b) dx = (1/a) * ln|ax+b|
        const lnExpr = ce.expr(['Ln', ['Abs', fn.op2]]);
        if (a.isSame(1)) {
          // If numerator is not 1, multiply
          if (!fn.op1.isSame(1)) {
            return fn.op1.mul(lnExpr);
          }
          return lnExpr;
        }
        // Divide by a
        const result = lnExpr.div(a);
        if (!fn.op1.isSame(1)) {
          return fn.op1.mul(result);
        }
        return result;
      }
    }

    // Case B: Handle ∫ c/(ax+b)^n dx for n > 1 (repeated linear roots)
    // ∫ 1/(ax+b)^n dx = -1/(a(n-1)(ax+b)^(n-1))
    if (fn.op1.isSame(1) || !fn.op1.has(index)) {
      const denom = fn.op2;
      if (isFunction(denom, 'Power')) {
        const base = denom.op1;
        const exp = denom.op2;
        const n = exp.re;
        // Check if exponent is a positive integer > 1
        if (n !== null && Number.isInteger(n) && n > 1) {
          const linearCoeffs = getLinearCoefficients(base, index);
          if (linearCoeffs) {
            const { a } = linearCoeffs;
            // ∫ 1/(ax+b)^n dx = -1/(a(n-1)(ax+b)^(n-1))
            // = -1/(a(n-1)) * (ax+b)^(-(n-1))
            const newExp = ce.number(-(n - 1));
            const coeff = ce.One.div(a.mul(ce.number(n - 1))).neg();
            let result = coeff.mul(ce.expr(['Power', base, newExp]));
            // If numerator is not 1, multiply
            if (!fn.op1.isSame(1)) {
              result = fn.op1.mul(result);
            }
            return result.simplify();
          }
        }
      }
    }

    // Case C: Completing the square for irreducible quadratics
    // ∫ 1/(ax² + bx + c) dx where discriminant b²-4ac < 0
    // Result: (2/√(4ac-b²)) * arctan((2ax+b)/√(4ac-b²))
    if (fn.op1.isSame(1) || !fn.op1.has(index)) {
      const quadCoeffs = getQuadraticCoefficients(fn.op2, index);
      if (quadCoeffs) {
        const { a, b, c } = quadCoeffs;
        // Calculate discriminant: b² - 4ac
        const discriminant = b
          .mul(b)
          .sub(ce.number(4).mul(a).mul(c))
          .simplify();
        const discValue = discriminant.N().re;

        // If discriminant < 0, the quadratic is irreducible (no real roots)
        if (discValue !== null && discValue < 0) {
          // 4ac - b² > 0
          const fourAcMinusB2 = ce
            .number(4)
            .mul(a)
            .mul(c)
            .sub(b.mul(b))
            .simplify();
          // √(4ac - b²)
          const sqrtDisc = ce.expr(['Sqrt', fourAcMinusB2]).simplify();
          // 2ax + b
          const innerExpr = ce
            .number(2)
            .mul(a)
            .mul(ce.symbol(index))
            .add(b)
            .simplify();
          // arctan((2ax+b)/√(4ac-b²))
          const arctanArg = innerExpr.div(sqrtDisc).simplify();
          const arctanExpr = ce.expr(['Arctan', arctanArg]);
          // (2/√(4ac-b²)) * arctan(...)
          let result = ce.number(2).div(sqrtDisc).mul(arctanExpr).simplify();

          // If numerator is not 1, multiply
          if (!fn.op1.isSame(1)) {
            result = fn.op1.mul(result);
          }
          return result;
        }
      }
    }

    // Case E: Irreducible quadratic powers ∫ 1/(x²+a²)^n dx
    // Reduction formula: ∫ 1/(x²+a²)^n dx = x/(2a²(n-1)(x²+a²)^(n-1)) + (2n-3)/(2a²(n-1)) * ∫ 1/(x²+a²)^(n-1) dx
    if (fn.op1.isSame(1) || !fn.op1.has(index)) {
      const denom = fn.op2;
      if (isFunction(denom, 'Power')) {
        const base = denom.op1;
        const exp = denom.op2;
        const n = exp.re;
        // Check if exponent is a positive integer > 1
        if (n !== null && Number.isInteger(n) && n > 1) {
          // Check if base is x² + a² form (irreducible quadratic with b=0)
          const quadCoeffs = getQuadraticCoefficients(base, index);
          if (quadCoeffs && quadCoeffs.b.isSame(0) && quadCoeffs.a.isSame(1)) {
            const a2 = quadCoeffs.c; // a² value
            const x = ce.symbol(index);

            // First term: x / (2a²(n-1)(x²+a²)^(n-1))
            const newPower = ce.expr(['Power', base, ce.number(n - 1)]);
            const coeff1 = ce.One.div(
              ce
                .number(2)
                .mul(a2)
                .mul(ce.number(n - 1))
            );
            const term1 = coeff1.mul(x).div(newPower);

            // Second term coefficient: (2n-3) / (2a²(n-1))
            const coeff2 = ce.number(2 * n - 3).div(
              ce
                .number(2)
                .mul(a2)
                .mul(ce.number(n - 1))
            );

            // Recursive integral: ∫ 1/(x²+a²)^(n-1) dx
            const lowerPowerExpr =
              n === 2
                ? ce.One.div(base)
                : ce.One.div(ce.expr(['Power', base, ce.number(n - 1)]));
            const recursiveIntegral = antiderivative(lowerPowerExpr, index);

            let result = add(term1, coeff2.mul(recursiveIntegral)).simplify();

            // If numerator is not 1, multiply
            if (!fn.op1.isSame(1)) {
              result = fn.op1.mul(result);
            }
            return result;
          }
        }
      }
    }

    // Handle partial fractions for ∫ c/(polynomial) dx
    // where polynomial has distinct linear roots
    if (fn.op1.isSame(1) || !fn.op1.has(index)) {
      const numerator = fn.op1;
      const denominator = fn.op2;

      // Case F: Check if denominator is already in factored form (Multiply of linear and quadratic)
      // Handle ∫ 1/((x-r)(x²+bx+c)) dx where quadratic is irreducible
      if (isFunction(denominator, 'Multiply') && denominator.nops === 2) {
        const factors = denominator.ops;
        let linearFactor: Expression | null = null;
        let quadFactor: Expression | null = null;
        let linearRoot: Expression | null = null;

        for (const factor of factors) {
          const linCoeffs = getLinearCoefficients(factor, index);
          if (linCoeffs && linCoeffs.a.isSame(1)) {
            linearFactor = factor;
            linearRoot = linCoeffs.b.neg(); // x - r means root is r = -b
            continue;
          }
          const quadCoeffs = getQuadraticCoefficients(factor, index);
          if (quadCoeffs && quadCoeffs.a.isSame(1)) {
            // Check if irreducible (discriminant < 0)
            const disc = quadCoeffs.b
              .mul(quadCoeffs.b)
              .sub(ce.number(4).mul(quadCoeffs.c))
              .simplify();
            const discValue = disc.N().re;
            if (discValue !== null && discValue < 0) {
              quadFactor = factor;
            }
          }
        }

        if (linearFactor && quadFactor && linearRoot) {
          const quadCoeffs = getQuadraticCoefficients(quadFactor, index)!;
          const { b: qb, c: qc } = quadCoeffs;
          const r = linearRoot;

          // Partial fractions: 1/((x-r)(x²+bx+c)) = A/(x-r) + (Bx+C)/(x²+bx+c)
          // A = 1/(r²+br+c)
          const quadAtR = r.mul(r).add(qb.mul(r)).add(qc).simplify();
          const A = ce.One.div(quadAtR);

          // B = -A, C = -A(b+r)
          const B = A.neg();
          const bPlusR = qb.add(r).simplify();
          const C = A.neg().mul(bPlusR);

          // Integral terms:
          // 1. A * ln|x-r|
          const term1 = A.mul(ce.expr(['Ln', ['Abs', linearFactor]]));

          // 2. (Bx+C)/(x²+bx+c) splits into:
          //    B/2 * (2x+b)/(x²+bx+c) + (C - Bb/2)/(x²+bx+c)
          // First part: derivative pattern → B/2 * ln|x²+bx+c|
          const BHalf = B.div(ce.number(2));
          const term2 = BHalf.mul(ce.expr(['Ln', ['Abs', quadFactor]]));

          // Second part: (C - Bb/2)/(x²+bx+c) → completing the square
          const CMinusBbHalf = C.sub(B.mul(qb).div(ce.number(2))).simplify();
          // ∫ k/(x²+bx+c) dx = k * (2/√(4c-b²)) * arctan((2x+b)/√(4c-b²))
          const fourCMinusB2 = ce.number(4).mul(qc).sub(qb.mul(qb)).simplify();
          const sqrtDisc = ce.expr(['Sqrt', fourCMinusB2]).simplify();
          const innerExpr = ce
            .number(2)
            .mul(ce.symbol(index))
            .add(qb)
            .simplify();
          const arctanArg = innerExpr.div(sqrtDisc).simplify();
          const arctanCoeff = ce.number(2).div(sqrtDisc).simplify();
          const term3 = CMinusBbHalf.mul(arctanCoeff).mul(
            ce.expr(['Arctan', arctanArg])
          );

          let result = add(term1, term2, term3).simplify();

          // If numerator is not 1, multiply
          if (!numerator.isSame(1)) {
            result = numerator.mul(result);
          }

          return result;
        }
      }

      // The real roots of the denominator. The root finder gives the complex
      // roots of a polynomial too; the partial fractions below are over the
      // real numbers (a real pole gives `ln|x − r|`, an irreducible quadratic
      // factor gives `ln` and `arctan`), thus a root that is not real is
      // not a pole here.
      const roots = findUnivariateRoots(denominator, index).filter((r) => {
        const v = r.N();
        return Math.abs(v.im) <= 1e-12 * (1 + Math.abs(v.re));
      });

      // Simple poles: only valid when the real roots account for the FULL
      // degree of the denominator. With fewer roots (e.g. 1−x⁶: two real
      // roots, two irreducible quadratic factors) the cover-up formula
      // silently drops the missing factors' contributions.
      const denomDegree = polynomialDegree(denominator, index);
      if (roots.length >= 2 && roots.length === denomDegree) {
        // Check that all roots are distinct and numeric
        const numericRoots = roots.map((r) => r.N().re);
        const allDistinct = numericRoots.every(
          (r, i) =>
            r !== null &&
            isFinite(r) &&
            numericRoots.every((r2, j) => i === j || Math.abs(r - r2) > 1e-10)
        );

        if (allDistinct) {
          // Partial fraction decomposition over distinct simple poles:
          // 1/Q = Σ Ai/(x−ri) with Ai = 1/Q′(ri) — the residue form also
          // accounts for Q's leading coefficient, which the bare cover-up
          // product ∏(ri−rj) does not (∫1/(2x²−2) was off by ×2).
          const denomDeriv = differentiate(denominator, index);
          if (denomDeriv && !denomDeriv.isSame(0)) {
            const resultTerms: Expression[] = [];

            for (let i = 0; i < roots.length; i++) {
              const coefficient = ce.One.div(
                denomDeriv.subs({ [index]: roots[i] }).evaluate()
              );

              // The partial fraction term integrates to Ai * ln|x - ri|
              const lnTerm = ce.expr([
                'Ln',
                ['Abs', ['Add', ce.symbol(index), roots[i].neg()]],
              ]);
              resultTerms.push(coefficient.mul(lnTerm));
            }

            // Sum all partial fraction integrals
            let result = add(...resultTerms);

            // If numerator is not 1, multiply
            if (!numerator.isSame(1)) {
              result = numerator.mul(result);
            }

            return result.simplify();
          }
        }
      }

      // Case F: Mixed partial fractions - one real root and one irreducible quadratic
      // ∫ 1/((x-r)(x²+bx+c)) dx where x²+bx+c has no real roots
      if (roots.length === 1) {
        const r = roots[0];
        // Check if denominator / (x-r) gives an irreducible quadratic
        const linearFactor = ce.symbol(index).sub(r);
        const quotient = polynomialDivide(denominator, linearFactor, index);
        if (quotient) {
          const [quad, remainder] = quotient;
          if (remainder.isSame(0)) {
            const quadCoeffs = getQuadraticCoefficients(quad, index);
            if (quadCoeffs) {
              const { a: qa, b: qb, c: qc } = quadCoeffs;
              // Check if quadratic is irreducible (discriminant < 0)
              const discriminant = qb
                .mul(qb)
                .sub(ce.number(4).mul(qa).mul(qc))
                .simplify();
              const discValue = discriminant.N().re;

              if (discValue !== null && discValue < 0 && qa.isSame(1)) {
                // Partial fractions: 1/((x-r)(x²+bx+c)) = A/(x-r) + (Bx+C)/(x²+bx+c)
                // A = 1/(r²+br+c)
                const rVal = r;
                const quadAtR = rVal
                  .mul(rVal)
                  .add(qb.mul(rVal))
                  .add(qc)
                  .simplify();
                const A = ce.One.div(quadAtR);

                // B = -A, C = -A(b+r)
                const B = A.neg();
                const bPlusR = qb.add(rVal).simplify();
                const C = A.neg().mul(bPlusR);

                // Integral terms:
                // 1. A * ln|x-r|
                const term1 = A.mul(ce.expr(['Ln', ['Abs', linearFactor]]));

                // 2. (Bx+C)/(x²+bx+c) splits into:
                //    B/2 * (2x+b)/(x²+bx+c) + (C - Bb/2)/(x²+bx+c)
                // First part: derivative pattern → B/2 * ln|x²+bx+c|
                const BHalf = B.div(ce.number(2));
                const term2 = BHalf.mul(ce.expr(['Ln', ['Abs', quad]]));

                // Second part: (C - Bb/2)/(x²+bx+c) → completing the square
                const CMinusBbHalf = C.sub(
                  B.mul(qb).div(ce.number(2))
                ).simplify();
                // ∫ k/(x²+bx+c) dx = k * (2/√(4c-b²)) * arctan((2x+b)/√(4c-b²))
                const fourCMinusB2 = ce
                  .number(4)
                  .mul(qc)
                  .sub(qb.mul(qb))
                  .simplify();
                const sqrtDisc = ce.expr(['Sqrt', fourCMinusB2]).simplify();
                const innerExpr = ce
                  .number(2)
                  .mul(ce.symbol(index))
                  .add(qb)
                  .simplify();
                const arctanArg = innerExpr.div(sqrtDisc).simplify();
                const arctanCoeff = ce.number(2).div(sqrtDisc).simplify();
                const term3 = CMinusBbHalf.mul(arctanCoeff).mul(
                  ce.expr(['Arctan', arctanArg])
                );

                let result = add(term1, term2, term3).simplify();

                // If numerator is not 1, multiply
                if (!numerator.isSame(1)) {
                  result = numerator.mul(result);
                }

                return result;
              }
            }
          }
        }
      }

      // Exact symbolic partial fractions when Q splits over ℚ into distinct
      // linear + irreducible-quadratic factors (e.g. x⁴−1, x⁶−1). Tried before
      // the numeric fallback so these stay exact instead of leaking floats.
      const symbolicPF = trySymbolicPartialFractions(
        numerator,
        denominator,
        index
      );
      if (symbolicPF) return symbolicPF;

      // Full numeric partial fractions: denominator with numeric
      // coefficients and distinct (possibly complex) roots — produces the
      // log + arctan terms the symbolic paths above cannot (e.g. a
      // ℚ-irreducible quartic like x⁴+x+1, factored only over ℝ/ℂ).
      const numericPF = numericPartialFractions(denominator, index);
      if (numericPF) {
        if (numerator.isSame(1)) return numericPF;
        return numerator.mul(numericPF);
      }
    }

    // Exact symbolic partial fractions for a numerator that contains the
    // index (the constant-numerator block above is skipped for it), e.g.
    // ∫x/(x⁴−1). Q must split over ℚ into distinct linear/quadratic factors.
    if (fn.op1.has(index)) {
      const symbolicPF = trySymbolicPartialFractions(fn.op1, fn.op2, index);
      if (symbolicPF) return symbolicPF;
    }

    // Last resort: term-wise split of a sum numerator.
    // ∫ (u₁ + u₂ + …)/Q dx = Σ ∫ uᵢ/Q dx — exposes forms the strategies
    // above handle (e.g. (a + b·x⁴)/x⁶ → a/x⁶ + b·x⁴/x⁶, both power
    // rules). Only used when every sub-integral resolves; otherwise fall
    // through to the single inert integral.
    if (isFunction(fn.op1, 'Add')) {
      const integrals = fn.op1.ops.map((t) =>
        antiderivative(t.div(fn.op2), index)
      );
      if (integrals.every((r) => !r.has('Integrate')))
        return add(...integrals).evaluate();
    }

    // Reverse power-chain rule, e.g. ∫ln(x)/x → ½ln²x.
    const rpc = tryReversePowerChain(fn, index);
    if (rpc) return rpc;

    // Last resort for a rational function: a full partial-fraction
    // decomposition (handles repeated linear AND irreducible-quadratic
    // factors and monomial content, on an exact bigint solve) integrated
    // term by term. The earlier symbolic/numeric PF paths bail on repeated
    // factors; this closes e.g. ∫1/(x²(x+1)) and ∫P(x)/((x−1)x(1+x²)²(…)).
    // Adopted only when every resulting term integrates to a closed form.
    {
      const pf = partialFraction(fn, index);
      if (!pf.isSame(fn) && isFunction(pf, 'Add')) {
        const parts = pf.ops.map((t) => antiderivative(t, index));
        if (parts.every((p) => !p.has('Integrate')))
          return add(...parts).evaluate();
      }
    }

    return integrate(fn, index);
  }

  // Handle ∫ √(1/(1-x²)) dx = arcsin(x)
  // Canonical form: ['Sqrt', ['Divide', 1, ['Add', ['Negate', ['Power', 'x', 2]], 1]]]
  if (isFunction(fn, 'Sqrt')) {
    const inner = fn.op1;
    if (isFunction(inner, 'Divide') && inner.op1.isSame(1)) {
      const denom = inner.op2;
      // Check for 1-x² form: ['Add', ['Negate', ['Power', 'x', 2]], 1]
      if (isFunction(denom, 'Add') && denom.nops === 2) {
        const addOps = denom.ops;
        const oneTerm = addOps.find((op) => op.isSame(1));
        const negPowerTerm = addOps.find(
          (op) =>
            isFunction(op, 'Negate') &&
            op.op1.operator === 'Power' &&
            isFunction(op.op1) &&
            sym(op.op1.op1) === index &&
            op.op1.op2.isSame(2)
        );
        if (oneTerm && negPowerTerm) {
          return ce.expr(['Arcsin', ce.symbol(index)]);
        }

        // Check for x²+1 form: ['Add', ['Power', 'x', 2], 1]
        // ∫ 1/√(x²+1) dx = arcsinh(x)
        const powerTerm = addOps.find(
          (op) =>
            isFunction(op, 'Power') && sym(op.op1) === index && op.op2.isSame(2)
        );
        if (oneTerm && powerTerm) {
          return ce.expr(['Arsinh', ce.symbol(index)]);
        }

        // Check for x²-1 form: ['Add', ['Power', 'x', 2], -1]
        // ∫ √(1/(x²-1)) dx = ln(x + 1/√(1/(x²-1))), not arcosh(x): see
        // `integrateInvSqrtQuadratic`. Not ln(x + √(x²-1)) either: on
        // (−1, 1), √(1/(x²-1)) = −1/√(x²-1), and 1/√(1/(x²-1)) = −√(x²-1)
        // there, which gives the slope its sign.
        const negOneTerm = addOps.find((op) => op.isSame(-1));
        if (negOneTerm && powerTerm) {
          return ce.function('Ln', [
            ce.symbol(index).add(ce.function('Divide', [ce.One, fn])),
          ]);
        }
      }
    }

    // Trigonometric substitution patterns for direct √(...) integrals
    // These handle ∫√(a² ± x²) dx and ∫√(x² - a²) dx
    if (isFunction(inner, 'Add') && inner.nops === 2) {
      const addOps = inner.ops;

      // Find x² term
      const x2Term = addOps.find(
        (op) =>
          isFunction(op, 'Power') && sym(op.op1) === index && op.op2.isSame(2)
      );
      // Find -x² term (for a² - x² patterns)
      const negX2Term = addOps.find(
        (op) =>
          isFunction(op, 'Negate') &&
          op.op1.operator === 'Power' &&
          isFunction(op.op1) &&
          sym(op.op1.op1) === index &&
          op.op1.op2.isSame(2)
      );

      if (x2Term || negX2Term) {
        // Get the constant term (a² or -a²)
        const constTerm = addOps.find(
          (op) => op !== x2Term && op !== negX2Term
        );
        if (constTerm && !constTerm.has(index)) {
          const constVal = constTerm.N().re;

          if (negX2Term && constVal !== null && constVal > 0) {
            // Pattern: √(a² - x²) where constTerm = a²
            // ∫√(a² - x²) dx = (1/2)(x√(a²-x²) + a²·arcsin(x/a))
            // For a = 1: (1/2)(x√(1-x²) + arcsin(x))
            const a2 = constTerm;
            const a = ce.expr(['Sqrt', a2]).simplify();
            const sqrtExpr = fn; // √(a² - x²)
            // Result: (1/2) * (x * sqrt + a² * arcsin(x/a))
            const xTimesRoot = ce.expr([
              'Multiply',
              ce.symbol(index),
              sqrtExpr,
            ]);
            const arcsinPart = a.isSame(1)
              ? ce.expr(['Arcsin', ce.symbol(index)])
              : ce.expr(['Arcsin', ['Divide', ce.symbol(index), a]]);
            const a2ArcsinPart = a2.mul(arcsinPart);
            return ce.expr([
              'Multiply',
              ['Rational', 1, 2],
              ['Add', xTimesRoot, a2ArcsinPart],
            ]);
          } else if (x2Term && constVal !== null && constVal > 0) {
            // Pattern: √(x² + a²) where constTerm = a²
            // ∫√(x² + a²) dx = (1/2)(x√(x²+a²) + a²·arcsinh(x/a))
            // For a = 1: (1/2)(x√(1+x²) + arcsinh(x))
            const a2 = constTerm;
            const a = ce.expr(['Sqrt', a2]).simplify();
            const sqrtExpr = fn; // √(x² + a²)
            const xTimesRoot = ce.expr([
              'Multiply',
              ce.symbol(index),
              sqrtExpr,
            ]);
            const arcsinhPart = a.isSame(1)
              ? ce.expr(['Arsinh', ce.symbol(index)])
              : ce.expr(['Arsinh', ['Divide', ce.symbol(index), a]]);
            const a2ArcsinhPart = a2.mul(arcsinhPart);
            return ce.expr([
              'Multiply',
              ['Rational', 1, 2],
              ['Add', xTimesRoot, a2ArcsinhPart],
            ]);
          } else if (x2Term && constVal !== null && constVal < 0) {
            // Pattern: √(x² - a²) where constTerm = -a²
            // ∫√(x² - a²) dx = (1/2)(x√(x²-a²) - a²·ln(x + √(x²-a²))).
            // Not a²·arcosh(x/a), which differs from it by a constant for
            // x > a only: see `integrateInvSqrtQuadratic`.
            const a2 = constTerm.neg(); // Convert -a² to a²
            const sqrtExpr = fn; // √(x² - a²)
            const xTimesRoot = ce.expr([
              'Multiply',
              ce.symbol(index),
              sqrtExpr,
            ]);
            const lnPart = ce.function('Ln', [ce.symbol(index).add(sqrtExpr)]);
            const a2LnPart = a2.mul(lnPart);
            return ce.expr([
              'Multiply',
              ['Rational', 1, 2],
              ['Subtract', xTimesRoot, a2LnPart],
            ]);
          }
        }
      }
    }
  }

  // Handle basic functions: e^x, sin(x), cos(x), ln(x), x^n
  // ∫ e^{L(x)} dx = e^{L(x)} / L′ for any linear exponent L (L′ index-free and
  // nonzero). Covers ∫e^x (L′=1), ∫e^{−a·x} (a `Negate`-headed exponent the
  // `Multiply`/`Add`-only linear-substitution and rule paths miss), ∫e^{a·x+b},
  // ∫e^{−x/2}, ∫e^{3−2x}, … The generic convention applies: L′ can be zero only
  // on a measure-zero set, so no restriction guard is emitted.
  if (isFunction(fn, 'Exp')) {
    const a = linearIndexCoefficient(fn.op1, index);
    if (a) return fn.div(a);
  }

  if (isFunction(fn, 'Sin') && sym(fn.op1) === index) {
    // ∫sin(x) dx = -cos(x)
    return ce.expr(['Negate', ['Cos', ce.symbol(index)]]);
  }

  if (isFunction(fn, 'Cos') && sym(fn.op1) === index) {
    // ∫cos(x) dx = sin(x)
    return ce.expr(['Sin', ce.symbol(index)]);
  }

  // ∫ln|x| dx = x·ln|x| - x, also for a negative x
  if (
    isFunction(fn, 'Ln') &&
    isFunction(fn.op1, 'Abs') &&
    sym(fn.op1.op1) === index
  ) {
    const x = ce.symbol(index);
    return x.mul(fn).sub(x);
  }

  if (isFunction(fn, 'Ln') && sym(fn.op1) === index) {
    // ∫ln(x) dx = x*ln(x) - x
    return ce.expr([
      'Subtract',
      ['Multiply', ce.symbol(index), ['Ln', ce.symbol(index)]],
      ce.symbol(index),
    ]);
  }

  if (isFunction(fn, 'Power')) {
    // ∫e^{L(x)} dx = e^{L(x)} / L′ for a linear exponent (e^x is the L′=1 case;
    // e^x is canonicalized to ['Power', 'ExponentialE', …]). See the `Exp`
    // handler above — this is the same rule for the `Power`-headed form.
    if (isLibraryConstant(fn.op1, 'ExponentialE')) {
      const a = linearIndexCoefficient(fn.op2, index);
      if (a) return fn.div(a);
    }

    // ∫secⁿx dx / ∫cscⁿx dx (bare index, integer n ≥ 2) via reduction.
    // e.g. ∫sec³x → ½(sec x·tan x + ln|sec x + tan x|).
    if (
      (isFunction(fn.op1, 'Sec') || isFunction(fn.op1, 'Csc')) &&
      sym(fn.op1.op1) === index
    ) {
      const nVal = fn.op2.re;
      if (nVal !== null && Number.isInteger(nVal) && nVal >= 2)
        return integrateSecCscPower(
          isFunction(fn.op1, 'Sec') ? 'Sec' : 'Csc',
          nVal,
          index,
          ce
        );
    }

    // ∫tanⁿx dx / ∫cotⁿx dx (bare index, integer n ≥ 2) via reduction.
    if (
      (isFunction(fn.op1, 'Tan') || isFunction(fn.op1, 'Cot')) &&
      sym(fn.op1.op1) === index
    ) {
      const nVal = fn.op2.re;
      if (nVal !== null && Number.isInteger(nVal) && nVal >= 2)
        return integrateTanCotPower(
          isFunction(fn.op1, 'Tan') ? 'Tan' : 'Cot',
          nVal,
          index,
          ce
        );
    }

    // ∫x^n dx
    if (sym(fn.op1) === index) {
      const exponent = fn.op2;
      if (isNumber(exponent)) {
        if (exponent.isSame(-1)) {
          // ∫1/x dx = ln|x|
          return ce.expr(['Ln', ['Abs', ce.symbol(index)]]);
        }
        // ∫x^n dx = x^(n+1)/(n+1)
        return ce.expr([
          'Divide',
          ['Power', ce.symbol(index), ['Add', exponent, 1]],
          ['Add', exponent, 1],
        ]);
      }
    }

    // ∫(ax+b)^n dx where n is a negative integer (repeated linear roots)
    // ∫(ax+b)^(-n) dx = (ax+b)^(-n+1) / (a(-n+1)) for n > 1
    const exponent = fn.op2;
    const n = exponent.re;
    if (n !== null && Number.isInteger(n) && n < -1) {
      const base = fn.op1;
      const linearCoeffs = getLinearCoefficients(base, index);
      if (linearCoeffs) {
        const { a } = linearCoeffs;
        // New exponent is n+1 (which is negative but closer to 0)
        const newExp = ce.number(n + 1);
        const coeff = ce.One.div(a.mul(newExp));
        const result = coeff.mul(ce.expr(['Power', base, newExp]));
        return result.simplify();
      }

      // Case E: ∫(x²+a²)^(-n) dx where n > 1 (irreducible quadratic powers)
      // Reduction formula: ∫ 1/(x²+a²)^n dx = x/(2a²(n-1)(x²+a²)^(n-1)) + (2n-3)/(2a²(n-1)) * ∫ 1/(x²+a²)^(n-1) dx
      const quadCoeffs = getQuadraticCoefficients(base, index);
      if (quadCoeffs && quadCoeffs.b.isSame(0) && quadCoeffs.a.isSame(1)) {
        const a2 = quadCoeffs.c; // a² value
        const absN = -n; // Positive exponent value
        const x = ce.symbol(index);

        // First term: x / (2a²(n-1)(x²+a²)^(n-1))
        const newPower = ce.expr(['Power', base, ce.number(n + 1)]); // (x²+a²)^(-(n-1))
        const coeff1 = ce.One.div(
          ce
            .number(2)
            .mul(a2)
            .mul(ce.number(absN - 1))
        );
        const term1 = coeff1.mul(x).mul(newPower);

        // Second term coefficient: (2n-3) / (2a²(n-1))
        const coeff2 = ce.number(2 * absN - 3).div(
          ce
            .number(2)
            .mul(a2)
            .mul(ce.number(absN - 1))
        );

        // Recursive integral: ∫ (x²+a²)^(-(n-1)) dx
        const lowerPowerExpr = ce.expr(['Power', base, ce.number(n + 1)]);
        const recursiveIntegral = antiderivative(lowerPowerExpr, index);

        const result = add(term1, coeff2.mul(recursiveIntegral)).simplify();
        return result;
      }
    }
  }

  // Try linear substitution: ∫f(ax+b) dx = (1/a)*F(ax+b)
  const linearResult = tryLinearSubstitution(fn, index);
  if (linearResult) return linearResult;

  // Apply a pattern matching rule...
  const rules = ce.rules(INTEGRATION_RULES);
  const xfn = expandAll(fn).subs({ [index]: '_x' }, { canonical: true });
  let result: Expression[] | null = null;
  // The fresh coefficient symbols of `collapseLinearCoefficients` are
  // declared in a scope of their own, so that none stays declared in the
  // caller's scope; they are substituted back before the scope is popped.
  ce.pushScope();
  try {
    const [collapsed, restore] = collapseLinearCoefficients(xfn, '_x');
    // `calculus`: an extension made with `calculus: 'inherit'` matches the
    // rules of the library operator that it extends.
    result = matchAnyRules(
      collapsed,
      rules,
      { _x: ce.symbol('_x') },
      { useVariations: true, form: 'canonical', calculus: true }
    );
    if (result && result[0] && Object.keys(restore).length > 0)
      result = [result[0].subs(restore, { canonical: true })];
  } finally {
    ce.popScope();
  }

  if (result && result[0]) return result[0].subs({ _x: ce.symbol(index) });

  // Reverse power-chain rule for products the strategies above left
  // unevaluated (e.g. ∫ u'·uⁿ forms not caught by u-substitution).
  const rpc = tryReversePowerChain(fn, index);
  if (rpc) return rpc;

  const polyPower = tryExpandPolynomialPower(fn, index);
  if (polyPower) return polyPower;

  return integrate(fn, index);
}

/**
 * The largest degree, in the variable, of a polynomial power that
 * `tryExpandPolynomialPower()` expands. A larger power stays unevaluated
 * rather than expand to a long sum.
 */
const MAX_EXPANDED_POLYNOMIAL_DEGREE = 32;

/**
 * ∫ Q(x)ⁿ dx for a polynomial Q of degree 2 or more and an integer n ≥ 2:
 * expand the power and integrate the sum term by term. A power of a linear
 * polynomial is `tryLinearPower()`, and a power with the derivative of its
 * base as a factor is a substitution; both are tried before this. Returns
 * `null` when the expanded degree is more than
 * `MAX_EXPANDED_POLYNOMIAL_DEGREE` or when the power does not expand to a
 * sum.
 */
function tryExpandPolynomialPower(
  fn: Expression,
  index: string
): Expression | null {
  if (!isFunction(fn, 'Power')) return null;
  const n = asExactSmallInteger(fn.op2);
  if (n === null || n < 2) return null;
  const degree = polynomialDegree(fn.op1, index);
  if (degree < 2 || degree * n > MAX_EXPANDED_POLYNOMIAL_DEGREE) return null;
  const expanded = expandAll(fn);
  if (!isFunction(expanded, 'Add')) return null;
  const result = antiderivative(expanded, index);
  return result.has('Integrate') ? null : result;
}

function integrate(expr: Expression, variable: string): Expression {
  const ce = expr.engine;
  return ce.function('Integrate', [
    expr,
    ce.symbol(variable, { canonical: false }),
  ]);
}
