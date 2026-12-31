import { checkDeadline } from '../../common/interruptible.js';
import { BigDecimal } from '../../big-decimal/index.js';
import type { Expression, FunctionInterface } from '../global-types.js';
import { asExactSmallInteger } from './numerics.js';
import { add } from './arithmetic-add.js';
import { expand, expandAll } from './expand.js';
import { gcdWithAtoms } from './atom-gcd.js';
import { multivariateGCD } from './multivariate-gcd.js';
import {
  MPoly,
  mpolyAndDenominatorFromExpanded,
  mpolyToBoxed,
} from './multivariate-poly.js';
import { isNumber, isFunction, isSymbol } from './type-guards.js';
import { isConstantThatMayBeZero } from './maybe-zero.js';
import { orderedProductOperands, typeMayHoldMatrix } from './matrix-operand.js';
import { rewriteWithBinders } from './binders.js';
import { isCollectionShaped } from '../collection-utils.js';

// Re-export degree functions from leaf module (no circular deps)
export { totalDegree, maxDegree, lex, revlex } from './polynomial-degree.js';

/**
 * Return the sum of positive integer exponents for an expression.
 */
function _getDegree(expr: Expression | undefined): number {
  if (expr === undefined) return 0;

  if (isSymbol(expr)) {
    return (expr.valueDefinition?.isConstant ?? false) ? 0 : 1;
  }

  if (isFunction(expr)) {
    const operator = expr.operator;
    if (operator === 'Power') return expr.op2.re;

    if (operator === 'Multiply') {
      return [...expr.ops].reduce((acc, x) => acc + _getDegree(x), 0);
    }
    if (operator === 'Add' || operator === 'Subtract') {
      return Math.max(...expr.ops.map((x) => _getDegree(x)));
    }
    if (operator === 'Negate') return _getDegree(expr.op1);
  }
  return 0;
}

//
// ==================== POLYNOMIAL ARITHMETIC ====================
//

/**
 * Get the degree of a polynomial in a specific variable.
 * Returns -1 if the expression is not a polynomial in the variable.
 *
 * The degree is read from the form of the expression, with no expansion. It is
 * an upper bound when the leading terms cancel or have the coefficient 0:
 * `(x+1)^2 - x^2` gives 2. `reducedPolynomialDegree()` gives 1.
 *
 * Examples:
 * - `polynomialDegree(x^3 + 2x + 1, 'x')` → 3
 * - `polynomialDegree(x*y + y^2, 'x')` → 1
 * - `polynomialDegree(sin(x), 'x')` → -1 (not a polynomial)
 */
export function polynomialDegree(expr: Expression, variable: string): number {
  // Constant or different symbol
  if (isNumber(expr)) return 0;
  if (isSymbol(expr)) {
    if (expr.symbol === variable) return 1;
    // Other symbols (constants or different variables) have degree 0 in this variable
    return 0;
  }

  if (!isFunction(expr)) {
    if (expr.has(variable)) return -1;
    return 0;
  }

  const op = expr.operator;

  if (op === 'Negate') return polynomialDegree(expr.op1, variable);

  if (op === 'Add' || op === 'Subtract') {
    let maxDeg = 0;
    for (const arg of expr.ops) {
      const deg = polynomialDegree(arg, variable);
      if (deg < 0) return -1; // Not a polynomial
      maxDeg = Math.max(maxDeg, deg);
    }
    return maxDeg;
  }

  if (op === 'Multiply') {
    let totalDeg = 0;
    for (const arg of expr.ops) {
      const deg = polynomialDegree(arg, variable);
      if (deg < 0) return -1; // Not a polynomial
      totalDeg += deg;
    }
    return totalDeg;
  }

  // A quotient by a factor free of the variable is a polynomial with scaled
  // coefficients: `x²/a` has degree 2 in `x`, as `a⁻¹·x²` already has. A
  // symbolic or machine-float denominator stays a `Divide` in canonical form
  // (an exact number denominator folds into a `Rational` coefficient).
  if (op === 'Divide') {
    if (expr.op2.has(variable)) return -1;
    return polynomialDegree(expr.op1, variable);
  }

  if (op === 'Power') {
    const baseDeg = polynomialDegree(expr.op1, variable);
    if (baseDeg < 0) return -1;
    if (baseDeg === 0) {
      // Base doesn't depend on variable, but exponent might (e.g., e^x)
      if (expr.op2.has(variable)) return -1;
      return 0;
    }

    // Exponent must be a non-negative exact integer: a float exponent such
    // as `2.0` is not a polynomial degree (`asExactSmallInteger`)
    const exp = asExactSmallInteger(expr.op2);
    if (exp === null || exp < 0) return -1;
    return baseDeg * exp;
  }

  // For any other operator (Sin, Cos, Ln, etc.), check if it contains the variable
  if (expr.has(variable)) return -1;
  return 0;
}

/**
 * Extract coefficients of a univariate polynomial.
 * Returns an array where index i contains the coefficient of x^i.
 * Returns null if the expression is not a polynomial in the variable.
 *
 * Examples:
 * - `getPolynomialCoefficients(x^3 + 2x + 1, 'x')` → [1, 2, 0, 1]
 * - `getPolynomialCoefficients(3x^2 - x + 5, 'x')` → [5, -1, 3]
 */
export function getPolynomialCoefficients(
  expr: Expression,
  variable: string
): Expression[] | null {
  const ce = expr.engine;
  const degree = polynomialDegree(expr, variable);
  if (degree < 0) return null;

  // Initialize coefficient array with zeros
  const coeffs: Expression[] = new Array(degree + 1).fill(ce.Zero);

  // Expand the expression to get standard form
  const expanded = expand(expr);

  // Helper to add a term's coefficient at a specific degree. Uses a canonical
  // `Add` (`ce.function`), which folds exact operands EXACTLY (integers,
  // rationals, radicals); the `.add()` method folds two number literals to a
  // float, which would numericize an irrational coefficient such as `(1−√5)/2`
  // (e.g. from the power-gcd substitution x² = u).
  const addCoefficient = (coef: Expression, deg: number): boolean => {
    if (deg > degree) return false;
    coeffs[deg] = ce.function('Add', [coeffs[deg], coef]);
    return true;
  };

  // Process a single term (not an Add expression)
  const processTerm = (term: Expression): boolean => {
    // Get the degree and coefficient of this term
    const termDeg = polynomialDegree(term, variable);
    if (termDeg < 0) return false;

    if (termDeg === 0) {
      // Constant term (doesn't contain variable)
      return addCoefficient(term, 0);
    }

    // For terms containing the variable, extract the coefficient
    if (isSymbol(term, variable)) {
      return addCoefficient(ce.One, 1);
    }

    if (isFunction(term, 'Negate')) {
      const innerDeg = polynomialDegree(term.op1, variable);
      if (innerDeg === 0) {
        return addCoefficient(term, 0);
      }
      // Process the negated term and negate its coefficient
      const innerCoeffs = getPolynomialCoefficients(term.op1, variable);
      if (!innerCoeffs) return false;
      for (let i = 0; i < innerCoeffs.length; i++) {
        if (!innerCoeffs[i].isSame(0)) {
          addCoefficient(innerCoeffs[i].neg(), i);
        }
      }
      return true;
    }

    if (isFunction(term, 'Divide')) {
      // `p(x)/d` with `d` free of the variable: the coefficients of `p`,
      // each divided by `d` (see the matching case in `polynomialDegree`).
      if (term.op2.has(variable)) return false;
      const numCoeffs = getPolynomialCoefficients(term.op1, variable);
      if (!numCoeffs) return false;
      for (let i = 0; i < numCoeffs.length; i++) {
        if (numCoeffs[i].isSame(0)) continue;
        if (!addCoefficient(ce.function('Divide', [numCoeffs[i], term.op2]), i))
          return false;
      }
      return true;
    }

    if (isFunction(term, 'Power')) {
      // x^n case
      if (isSymbol(term.op1, variable)) {
        const exp = asExactSmallInteger(term.op2);
        if (exp !== null && exp >= 0) {
          return addCoefficient(ce.One, exp);
        }
      }
      // (something)^n where something doesn't contain variable
      if (!term.op1.has(variable)) {
        return addCoefficient(term, 0);
      }
      return false;
    }

    if (isFunction(term, 'Multiply')) {
      // Separate coefficient from variable part
      const factors = term.ops;
      let coef: Expression = ce.One;
      let varDeg = 0;

      for (const factor of factors) {
        if (!factor.has(variable)) {
          // Canonical `Multiply` (folds exact operands exactly); `.mul()` would
          // fold two number literals to a float (see `addCoefficient`).
          coef = ce.function('Multiply', [coef, factor]);
        } else if (isSymbol(factor, variable)) {
          varDeg += 1;
        } else if (
          isFunction(factor, 'Power') &&
          isSymbol(factor.op1, variable)
        ) {
          const exp = asExactSmallInteger(factor.op2);
          if (exp !== null && exp >= 0) {
            varDeg += exp;
          } else {
            return false;
          }
        } else {
          // Complex factor containing variable
          return false;
        }
      }
      return addCoefficient(coef, varDeg);
    }

    return false;
  };

  // Process the expanded expression
  if (isFunction(expanded, 'Add')) {
    for (const term of expanded.ops) {
      if (!processTerm(term)) return null;
    }
  } else {
    if (!processTerm(expanded)) return null;
  }

  return coeffs;
}

/**
 * Construct a polynomial expression from its coefficients.
 * coeffs[i] is the coefficient of x^i.
 *
 * Examples:
 * - `fromCoefficients([1, 2, 0, 1], 'x')` → x^3 + 2x + 1
 * - `fromCoefficients([5, -1, 3], 'x')` → 3x^2 - x + 5
 */
export function fromCoefficients(
  coeffs: Expression[],
  variable: string
): Expression {
  if (coeffs.length === 0) return coeffs[0]?.engine.Zero ?? null!;

  const ce = coeffs[0].engine;
  const x = ce.symbol(variable);
  const terms: Expression[] = [];

  for (let i = 0; i < coeffs.length; i++) {
    const coef = coeffs[i];
    if (coef.isSame(0)) continue;

    if (i === 0) {
      // Constant term
      terms.push(coef);
    } else if (i === 1) {
      // Linear term
      if (coef.isSame(1)) {
        terms.push(x);
      } else if (coef.isSame(-1)) {
        terms.push(x.neg());
      } else {
        terms.push(coef.mul(x));
      }
    } else {
      // Higher degree term
      const xPow = ce.expr(['Power', x, i]);
      if (coef.isSame(1)) {
        terms.push(xPow);
      } else if (coef.isSame(-1)) {
        terms.push(xPow.neg());
      } else {
        terms.push(coef.mul(xPow));
      }
    }
  }

  if (terms.length === 0) return ce.Zero;
  if (terms.length === 1) return terms[0];
  return add(...terms);
}

/**
 * Polynomial long division.
 * Returns [quotient, remainder] such that dividend = divisor * quotient + remainder.
 * Returns null if inputs are not valid polynomials or divisor is zero, or when
 * a coefficient of the quotient has more than `maxNodes` nodes: with symbolic
 * coefficients, their size can grow at each step of one division.
 *
 * Examples:
 * - `polynomialDivide(x^3-1, x-1, 'x')` → [x^2+x+1, 0]
 * - `polynomialDivide(x^3+2x+1, x+1, 'x')` → [x^2-x+3, -2]
 */
export function polynomialDivide(
  dividend: Expression,
  divisor: Expression,
  variable: string,
  maxNodes = Infinity
): [Expression, Expression] | null {
  // Respect the engine deadline: the Euclidean loop in polynomialGCD (via
  // the cancel-common-factors simplify rule) calls this repeatedly, and the
  // coefficient expressions of its remainders can grow at each step. A single
  // simplify() call was observed running for minutes: the `.sub()` method had
  // turned exact radical coefficients into floats, whose big-decimal digits
  // grew at each division. Each division is ms-scale, so an unstrided check is
  // cheap.
  checkDeadline(dividend.engine._deadlineFrame);

  const ce = dividend.engine;

  // Get coefficients
  const dividendCoeffs = getPolynomialCoefficients(dividend, variable);
  const divisorCoeffs = getPolynomialCoefficients(divisor, variable);

  if (!dividendCoeffs || !divisorCoeffs) return null;

  // Check for division by zero
  if (divisorCoeffs.every((c) => c.isSame(0))) return null;

  // Find the actual degree (ignore trailing zeros)
  const actualDegree = (coeffs: Expression[]): number => {
    for (let i = coeffs.length - 1; i >= 0; i--) {
      if (!coeffs[i].isSame(0)) return i;
    }
    return -1;
  };

  const dividendDeg = actualDegree(dividendCoeffs);
  const divisorDeg = actualDegree(divisorCoeffs);

  if (divisorDeg < 0) return null; // Division by zero
  if (dividendDeg < 0) {
    // Dividend is zero
    return [ce.Zero, ce.Zero];
  }

  if (dividendDeg < divisorDeg) {
    // Degree of dividend < degree of divisor: quotient is 0, remainder is dividend
    return [ce.Zero, dividend];
  }

  // Clone coefficients for manipulation
  const remainder = dividendCoeffs.map((c) => c);
  const quotientCoeffs: Expression[] = new Array(
    dividendDeg - divisorDeg + 1
  ).fill(ce.Zero);

  const leadingDivisor = divisorCoeffs[divisorDeg];

  // Polynomial long division algorithm
  for (let i = dividendDeg; i >= divisorDeg; i--) {
    if (remainder[i].isSame(0)) continue;

    // Compute the quotient term coefficient
    // IMPORTANT: Don't call .simplify() to avoid infinite recursion when called
    // from simplification rules. Arithmetic operations produce canonical forms.
    const quotientCoef = remainder[i].div(leadingDivisor);
    if (maxNodes !== Infinity && nodeCount(quotientCoef, maxNodes) > maxNodes)
      return null;
    quotientCoeffs[i - divisorDeg] = quotientCoef;

    // Subtract quotientCoef * divisor * x^(i - divisorDeg) from remainder
    for (let j = 0; j < divisorDeg; j++) {
      const product = quotientCoef.mul(divisorCoeffs[j]);
      remainder[i - divisorDeg + j] = exactSub(
        remainder[i - divisorDeg + j],
        product
      );
    }
    // The leading term cancels by construction (quotientCoef·lc = remainder[i]).
    // Set it to an exact zero instead of computing `remainder[i] − quotientCoef·lc`:
    // with symbolic or radical coefficients that difference is not always
    // recognized as structurally 0, and a leading coefficient that is zero in
    // value but not in form keeps the degree from dropping.
    remainder[i] = ce.Zero;
  }

  const quotient = fromCoefficients(quotientCoeffs, variable);
  const remainderPoly = fromCoefficients(remainder, variable);

  // IMPORTANT: Don't call .simplify() on the result to avoid infinite recursion
  // when called from within simplification rules (e.g., polynomial cancellation)
  return [quotient, remainderPoly];
}

/**
 * `a − b` for two polynomial coefficients, exact when both are exact.
 *
 * The `.sub()` method folds two exact number literals whose radicals differ
 * (`√2 − 1`, `√3 + √2`) to a float, because such a sum has no exact
 * number-literal form. A canonical `Add` keeps that sum exact and symbolic
 * (`−1 + √2`). Other operands go through `.sub()`, which also expands and
 * collects like terms.
 */
function exactSub(a: Expression, b: Expression): Expression {
  if (isNumber(a) && isNumber(b) && a.isExact && b.isExact)
    return a.engine.function('Add', [a, b.neg()]);
  return a.sub(b);
}

/** True if `expr` holds an inexact number literal (a machine or big float)
 * at any depth. */
function hasInexactNumber(expr: Expression): boolean {
  if (isNumber(expr)) return !expr.isExact;
  if (isFunction(expr)) return expr.ops.some(hasInexactNumber);
  return false;
}

/**
 * The maximum number of significant digits of a float coefficient that
 * `polynomialGCD` reads as the exact decimal it spells (`1.5` as `3/2`).
 *
 * A double always keeps 15 significant decimal digits (DBL_DIG), so a double
 * written with at most 15 digits is that decimal. A double computed from an
 * irrational value (`√2` → `1.4142135623730951`) almost always needs 16 or 17
 * digits to round-trip, and a big decimal computed at the default working
 * precision has about 21 digits (`1.27788620849254495171`): neither qualifies,
 * so the GCD of such values is still refused.
 */
const SHORT_DECIMAL_DIGITS = 15;

/**
 * The exact rational value of a polynomial coefficient, or `undefined` when
 * there is none that `polynomialGCD` can use.
 *
 * An exact coefficient is returned unchanged. A finite real float literal
 * whose decimal form has at most `SHORT_DECIMAL_DIGITS` significant digits
 * becomes the exact rational of that decimal. Any other inexact coefficient
 * (a long float, a complex float, or a float nested inside an expression)
 * gives `undefined`.
 */
function shortExactCoefficient(coef: Expression): Expression | undefined {
  if (!hasInexactNumber(coef)) return coef;
  if (!isNumber(coef) || coef.isComplex) return undefined;
  const d = coef.bignumRe ?? new BigDecimal(coef.re);
  if (!d.isFinite() || d._digitCount() > SHORT_DECIMAL_DIGITS) return undefined;
  if (d.exponent >= 0)
    return coef.engine.number(d.significand * 10n ** BigInt(d.exponent));
  return coef.engine.number([d.significand, 10n ** BigInt(-d.exponent)]);
}

/**
 * `expr` and its coefficients in `variable`. When `expr` is a polynomial whose
 * coefficients `getPolynomialCoefficients()` cannot read, `expr` is first
 * expanded at every level. The coefficients are `null` when `expr` is not a
 * polynomial in `variable`, or when they still cannot be read.
 *
 * `getPolynomialCoefficients()` expands one level only (`expand()`), so it
 * gives `null` for a polynomial with a product of sums inside a sum, such as
 * `(a + b)·((a + b)·a + b) + a`.
 */
function withCoefficients(
  expr: Expression,
  variable: string
): [Expression, Expression[] | null] {
  if (polynomialDegree(expr, variable) < 0) return [expr, null];
  const coeffs = getPolynomialCoefficients(expr, variable);
  if (coeffs !== null) return [expr, coeffs];
  const expanded = expandAll(expr);
  return [expanded, getPolynomialCoefficients(expanded, variable)];
}

/**
 * True if the polynomial coefficient `coef` is known not to be 0. A symbol is
 * not 0: it stands for any value.
 *
 * A sum or a call is computed at a few points, where each unknown is a
 * different small integer: a value away from 0 at one of them shows that it is
 * not 0 everywhere. Several points are needed because one can be a pole or a
 * root (`a - 3`). `false` means that nothing is known.
 */
function isNonzeroCoefficient(coef: Expression): boolean {
  if (!isFunction(coef)) return !coef.isSame(0) && coef.isNaN !== true;
  if (
    coef.operator === 'Negate' ||
    coef.operator === 'Divide' ||
    coef.operator === 'Power'
  )
    return isNonzeroCoefficient(coef.op1);
  if (coef.operator === 'Multiply') return coef.ops.every(isNonzeroCoefficient);
  if (!coef.isPure) return false;

  const unknowns = coef.unknowns;
  if (unknowns.length === 0) return isNonzeroAt(coef, {});
  return [
    [3, 2],
    [11, 3],
    [23, 5],
  ].some(([start, step]) =>
    isNonzeroAt(
      coef,
      Object.fromEntries(unknowns.map((x, i) => [x, start + i * step]))
    )
  );
}

/** True if the value of `coef` at `point` is a finite number away from 0. */
function isNonzeroAt(coef: Expression, point: Record<string, number>): boolean {
  const terms = isFunction(coef, 'Add') ? coef.ops : [coef];
  let re = 0;
  let im = 0;
  let largest = 1;
  for (const term of terms) {
    const value = term.subs(point).N();
    if (!isNumber(value)) return false;
    re += value.re;
    im += value.im;
    largest = Math.max(largest, Math.abs(value.re), Math.abs(value.im));
  }
  // The tolerance is far above the rounding error of the terms.
  const size = Math.max(Math.abs(re), Math.abs(im));
  return Number.isFinite(size) && size > 1e-6 * largest;
}

/**
 * True if the polynomial coefficient `coef` is 0, also when it is 0 only once
 * a sum is expanded (`(a+1)^2 - a^2 - 2a - 1`), once its terms have a common
 * denominator (`1/(a+1) + a/(a+1) - 1`), or once a constant is evaluated
 * (`sin(0)`). `false` when no such step gives 0, and when the coefficient has
 * no value (`sin(0)/0`). A factor that holds a symbol is not checked for a
 * value: `sin(0)*abs(b/sin(0))` is taken as 0.
 */
function isZeroCoefficient(coef: Expression): boolean {
  if (coef.isSame(0)) return true;
  if (!isFunction(coef) || isNonzeroCoefficient(coef)) return false;
  if (coef.isPure && coef.isConstant && coef.evaluate().isSame(0)) return true;
  if (coef.operator === 'Negate') return isZeroCoefficient(coef.op1);
  if (coef.operator === 'Divide')
    return isZeroCoefficient(coef.op1) && !isZeroCoefficient(coef.op2);
  if (coef.operator === 'Multiply') {
    return (
      coef.ops.some(isZeroCoefficient) &&
      coef.ops.every((x) => !x.isConstant || x.evaluate().isFinite !== false)
    );
  }
  if (coef.operator === 'Power') {
    const exp = asExactSmallInteger(coef.op2);
    return exp !== null && exp > 0 && isZeroCoefficient(coef.op1);
  }
  if (!isFunction(coef, 'Add')) return false;
  if (coef.ops.every(isZeroCoefficient)) return true;
  if (expandAll(coef).isSame(0)) return true;

  const ce = coef.engine;
  let numerator: Expression = ce.Zero;
  let denominator: Expression = ce.One;
  for (const term of coef.ops) {
    const [n, d] = writtenQuotient(term);
    if (d.isSame(denominator)) {
      numerator = ce.function('Add', [numerator, n]);
      continue;
    }
    numerator = ce.function('Add', [
      ce.function('Multiply', [numerator, d]),
      ce.function('Multiply', [n, denominator]),
    ]);
    denominator = ce.function('Multiply', [denominator, d]);
    if (expandedTermCount(denominator) > MAX_DENOMINATOR_TERMS) return false;
  }
  return (
    !denominator.isSame(1) &&
    expandAll(numerator).isSame(0) &&
    !isZeroCoefficient(denominator)
  );
}

/**
 * The most terms of a common denominator that `isZeroCoefficient()` expands.
 * The common denominator of `1/(a+1)^12`, `1/(b+1)^12`, `1/(c+1)^12` and
 * `1/(d+1)^12` has 28,561 terms, and its expansion takes seconds.
 */
const MAX_DENOMINATOR_TERMS = 1000;

/** An upper bound of the number of terms of the expansion of `expr`. */
function expandedTermCount(expr: Expression): number {
  if (!isFunction(expr)) return 1;
  if (expr.operator === 'Add')
    return expr.ops.reduce((n, x) => n + expandedTermCount(x), 0);
  if (expr.operator === 'Multiply')
    return expr.ops.reduce((n, x) => n * expandedTermCount(x), 1);
  if (expr.operator === 'Negate') return expandedTermCount(expr.op1);
  if (expr.operator === 'Power') {
    const exp = asExactSmallInteger(expr.op2);
    if (exp !== null && exp > 0) {
      // The number of monomials of degree `exp` in the terms of the base
      const terms = expandedTermCount(expr.op1);
      let count = 1;
      for (let i = 1; i < terms && count <= MAX_DENOMINATOR_TERMS; i++)
        count = (count * (exp + i)) / i;
      return count;
    }
  }
  return 1;
}

/**
 * The numerator and the denominator of `expr` when it is written as a quotient,
 * else `expr` and 1. `numeratorDenominator` is not used, because it writes
 * `√(a/b)` as `√a/√b`, which has another value for a negative `b`.
 */
function writtenQuotient(expr: Expression): [Expression, Expression] {
  if (isFunction(expr, 'Divide')) return [expr.op1, expr.op2];
  if (isFunction(expr, 'Power')) {
    const exp = asExactSmallInteger(expr.op2);
    if (exp !== null && exp < 0) return [expr.engine.One, expr.op1.pow(-exp)];
  }
  if (isFunction(expr, 'Negate')) {
    const [n, d] = writtenQuotient(expr.op1);
    return [n.neg(), d];
  }
  return [expr, expr.engine.One];
}

/**
 * The coefficient of `variable^d` in `expr`, where `d` is
 * `polynomialDegree(expr, variable)`, which must not be negative. It is
 * computed from the leading coefficients of the operands, with no expansion of
 * `expr`, and can be 0.
 */
export function leadingCoefficient(
  expr: Expression,
  variable: string
): Expression {
  const degree = polynomialDegree(expr, variable);
  if (degree === 0 || !isFunction(expr)) {
    return isSymbol(expr, variable) ? expr.engine.One : expr;
  }

  const ce = expr.engine;
  const leading = (x: Expression) => leadingCoefficient(x, variable);

  if (expr.operator === 'Power')
    return ce.function('Power', [leading(expr.op1), expr.op2]);
  if (expr.operator === 'Divide')
    return ce.function('Divide', [leading(expr.op1), expr.op2]);
  if (expr.operator === 'Add' || expr.operator === 'Subtract') {
    return ce.function(
      expr.operator,
      expr.ops.map((x) =>
        polynomialDegree(x, variable) === degree ? leading(x) : ce.Zero
      )
    );
  }
  // `Negate` or `Multiply`
  return ce.function(expr.operator, expr.ops.map(leading));
}

/**
 * The coefficients of `expr` in `variable`, in ascending order of degree, with
 * no leading coefficient that is 0: the coefficients of `(x+1)^2 - x^2` are
 * `[1, 2]`. The zero polynomial has the one coefficient 0.
 *
 * Returns `null` when `expr` is not a polynomial in `variable`, or when its
 * coefficients cannot be read.
 */
export function reducedPolynomialCoefficients(
  expr: Expression,
  variable: string
): Expression[] | null {
  const [, coeffs] = withCoefficients(expr, variable);
  if (coeffs === null) return null;
  let length = coeffs.length;
  while (length > 0 && isZeroCoefficient(coeffs[length - 1])) length -= 1;
  return length === 0 ? [expr.engine.Zero] : coeffs.slice(0, length);
}

/**
 * The largest degree for which `reducedPolynomialDegree()` reads the
 * coefficients: the list of the coefficients has one element for each power.
 */
const MAX_LISTED_DEGREE = 1_000_000;

/**
 * The degree of `expr` in `variable`, not counting a term whose coefficient is
 * 0: the degree of `(x+1)^2 - x^2` is 1. A constant, 0 included, has degree 0.
 *
 * `expr` is expanded only when the coefficient of its highest power is 0, so
 * the degree of `(x+1)^2000` or of `f(a)*(x+y+1)^25` costs no expansion. The
 * degree is then the one that `reducedPolynomialCoefficients()` gives.
 *
 * Returns `undefined` when `expr` is not a polynomial in `variable`, or when
 * the leading terms cancel and the other coefficients cannot be read
 * (`(x+1)^100000 - x^100000`).
 */
export function reducedPolynomialDegree(
  expr: Expression,
  variable: string
): number | undefined {
  const degree = polynomialDegree(expr, variable);
  if (degree < 0) return undefined;
  if (degree === 0) return 0;
  const leading = leadingCoefficient(expr, variable);
  if (isNonzeroCoefficient(leading)) return degree;
  // The coefficients of `leading·x` tell if `leading` is 0, by the same test as
  // the coefficients of `expr`. `leading` alone does not: `√a² - a` stays as it
  // is, and `√a²·x - a·x` expands to 0.
  const ce = expr.engine;
  const term = expandAll(
    ce.function('Multiply', [leading, ce.symbol(variable)])
  );
  if (reducedPolynomialCoefficients(term, variable)?.length === 2)
    return degree;
  const coeffs =
    degree > MAX_LISTED_DEGREE
      ? null
      : reducedPolynomialCoefficients(expr, variable);
  return coeffs === null ? undefined : coeffs.length - 1;
}

/** A degree, and the sum of the terms of that degree as written. */
type LeadingForm = { degree: number; form: Expression };

/**
 * The total degree of the polynomial `expr` as it is written, and its form of
 * that degree: `x^2*y^2 + x^4` for `(x*y + 1)^2 + x^4`. There is no expansion,
 * so the form can be 0 when terms cancel: the degree is then an upper bound.
 *
 * Every symbol that is not a constant is a variable, and an operand that is not
 * a sum, a product, a quotient or a power is a coefficient. Returns `null` when
 * a power of a variable has no exact non-negative integer exponent, or when the
 * degree is too large to be exact.
 */
function leadingForm(
  expr: Expression,
  memo: Map<Expression, LeadingForm | null>
): LeadingForm | null {
  if (isSymbol(expr)) return { degree: expr.isConstant ? 0 : 1, form: expr };
  if (!isFunction(expr)) return { degree: 0, form: expr };
  let result = memo.get(expr);
  if (result === undefined) {
    result = leadingFormOfFunction(expr, memo);
    memo.set(expr, result);
  }
  return result;
}

function leadingFormOfFunction(
  expr: Expression & FunctionInterface,
  memo: Map<Expression, LeadingForm | null>
): LeadingForm | null {
  const ce = expr.engine;
  const op = expr.operator;

  if (op === 'Power' || op === 'Divide') {
    const base = leadingForm(expr.op1, memo);
    if (base === null) return null;
    if (base.degree === 0) return { degree: 0, form: expr };
    let degree = base.degree;
    if (op === 'Power') {
      // Not `asExactSmallInteger()`: nothing is expanded here, so an exponent
      // larger than its limit is read too.
      const exp = expr.op2;
      if (!isNumber(exp) || !exp.isExact || !exp.isInteger || exp.re < 0)
        return null;
      degree *= exp.re;
      if (!Number.isSafeInteger(degree)) return null;
    }
    return { degree, form: ce.function(op, [base.form, expr.op2]) };
  }

  if (op !== 'Add' && op !== 'Subtract' && op !== 'Multiply' && op !== 'Negate')
    return { degree: 0, form: expr };

  const operands: LeadingForm[] = [];
  for (const x of expr.ops) {
    const operand = leadingForm(x, memo);
    if (operand === null) return null;
    operands.push(operand);
  }

  const isSum = op === 'Add' || op === 'Subtract';
  const degree = operands.reduce(
    (d, x) => (isSum ? Math.max(d, x.degree) : d + x.degree),
    0
  );
  if (!Number.isSafeInteger(degree)) return null;
  if (degree === 0) return { degree, form: expr };
  const forms = operands.map((x) =>
    isSum && x.degree < degree ? ce.Zero : x.form
  );
  return { degree, form: ce.function(op, forms) };
}

/**
 * Add the monomials of the expanded polynomial `expr`, multiplied by `scale`,
 * to `monomials`. The key of a monomial is its variables with their exponents,
 * sorted by name. The factors whose product does not commute, such as two
 * matrices or a matrix and a vector, keep their written order: `A*B - B*A` is
 * not 0.
 * Returns `false` when a term is not a product of coefficients and of powers of
 * variables, for example a power that is too large to expand.
 */
function collectMonomials(
  expr: Expression,
  scale: Expression,
  monomials: Map<string, { degree: number; coefficients: Expression[] }>
): boolean {
  const ce = expr.engine;
  if (isFunction(expr, 'Add'))
    return expr.ops.every((x) => collectMonomials(x, scale, monomials));
  if (isFunction(expr, 'Negate'))
    return collectMonomials(expr.op1, scale.neg(), monomials);
  if (isFunction(expr, 'Divide'))
    return collectMonomials(
      expr.op1,
      ce.function('Divide', [scale, expr.op2]),
      monomials
    );

  const exponents = new Map<string, number>();
  const addFactor = (name: string, exponent: number) =>
    exponents.set(name, (exponents.get(name) ?? 0) + exponent);
  const factors = isFunction(expr, 'Multiply') ? expr.ops : [expr];
  const isOrdered = orderedProductOperands(factors);
  const ordered: [string, number][] = [];
  const coefficient = [scale];
  let degree = 0;
  for (const [i, x] of factors.entries()) {
    const factor = leadingForm(x, new Map());
    if (factor === null) return false;
    if (factor.degree === 0) {
      if (isOrdered?.[i]) ordered.push([JSON.stringify(x.json), 0]);
      else coefficient.push(x);
      continue;
    }
    const base = isFunction(x, 'Power') ? x.op1 : x;
    if (!isSymbol(base)) return false;
    if (isOrdered?.[i]) {
      const last = ordered.at(-1);
      if (last?.[0] === base.symbol) last[1] += factor.degree;
      else ordered.push([base.symbol, factor.degree]);
    } else addFactor(base.symbol, factor.degree);
    degree += factor.degree;
  }

  // `A*A` has the key of `A^2`
  if (ordered.length === 1) addFactor(...ordered.pop()!);

  const key = JSON.stringify([
    [...exponents].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ordered,
  ]);
  const monomial = monomials.get(key) ?? { degree, coefficients: [] };
  monomial.coefficients.push(ce.function('Multiply', coefficient));
  monomials.set(key, monomial);
  return true;
}

/**
 * The largest total degree of the monomials of `expr`, once expanded, whose
 * coefficient is not 0. A polynomial that is 0 gives 0. Returns `undefined`
 * when `expr` cannot be expanded.
 */
function expandedTotalDegree(expr: Expression): number | undefined {
  const ce = expr.engine;
  const monomials = new Map<
    string,
    { degree: number; coefficients: Expression[] }
  >();
  if (!collectMonomials(expandAll(expr), ce.One, monomials)) return undefined;
  let result = 0;
  for (const { degree, coefficients } of monomials.values())
    if (degree > result && !isZeroCoefficient(ce.function('Add', coefficients)))
      result = degree;
  return result;
}

/**
 * The total degree of the polynomial `expr` in all its variables, not counting
 * the terms that cancel: the total degree of `(x^2*y + 1)^3` is 9, and the one
 * of `(x+y)^2 - x^2 - 2*x*y - y^2 + x` is 1. A constant, 0 included, has
 * degree 0.
 *
 * `expr` is expanded only when its terms of highest degree cancel.
 *
 * This is not `totalDegree()`, which orders the terms of a sum and reads the
 * exponent of a power as its degree, whatever the base is.
 *
 * The caller checks that `expr` is a polynomial. Returns `undefined` when an
 * exponent is not an exact non-negative integer, or when the terms of highest
 * degree may cancel and `expr` cannot be expanded.
 */
export function reducedTotalDegree(expr: Expression): number | undefined {
  const leading = leadingForm(expr, new Map());
  if (leading === null) return undefined;
  const { degree, form } = leading;
  if (degree === 0 || isNonzeroCoefficient(form)) return degree;
  // The value of a large power such as `(x+y+z)^400` overflows at the points
  // that `isNonzeroCoefficient()` uses, but not where one variable is 1 and the
  // others are 0. The value of `(x*y+y*z+z*x)^250 + (x*y)^250` is 0 there, but
  // not where each variable is 1.
  if (form.isPure) {
    const variables = form.unknowns;
    const isNonzeroWhere = (value: (x: string) => number) =>
      isNonzeroAt(
        form,
        Object.fromEntries(variables.map((x) => [x, value(x)]))
      );
    if (
      variables.some((v) => isNonzeroWhere((x) => (x === v ? 1 : 0))) ||
      isNonzeroWhere(() => 1)
    )
      return degree;
  }
  // The form has fewer terms than `expr`, so it is expanded first.
  const formDegree = expandedTotalDegree(form);
  if (formDegree === undefined || formDegree === degree) return formDegree;
  return expandedTotalDegree(expr);
}

/**
 * The most nodes of a remainder of `polynomialGCD` with symbolic coefficients,
 * when the operands have fewer nodes than that together. A remainder of larger
 * operands can have as many nodes as they have.
 *
 * The size of the remainders grows with each division when the operands have
 * no common factor: 67, 317, 784, then 48,305 nodes for two polynomials of
 * degree 4. The remainders of operands that have one stay small (at most 41
 * nodes in the tests of the simplification, the polynomials and the
 * integration).
 */
const MAX_SYMBOLIC_REMAINDER_NODES = 500;

/** The number of nodes of `expr`. The count stops when it is over `limit`. */
function nodeCount(expr: Expression, limit = Infinity): number {
  let count = 0;
  const stack = [expr];
  while (stack.length > 0 && count <= limit) {
    count += 1;
    const node = stack.pop()!;
    if (isFunction(node)) for (const op of node.ops) stack.push(op);
  }
  return count;
}

/**
 * Compute the GCD of two polynomials using the Euclidean algorithm.
 * Returns a monic polynomial (leading coefficient = 1).
 *
 * The GCD is computed over exact coefficients only. A float coefficient with
 * few digits (`1.5`) is first replaced by the exact rational it spells
 * (`3/2`, see `shortExactCoefficient()`); the GCD of the two polynomials is
 * then exact, and is also a GCD of the float operands up to a constant factor.
 * When another coefficient of either operand, or a coefficient of a
 * remainder, is inexact, the result is the trivial GCD `1`: with floats, a
 * remainder that is zero in exact arithmetic is a small nonzero value, so the
 * Euclidean loop does not find the common factor. It continues with
 * remainders whose big-decimal coefficients keep every digit and grow at each
 * step.
 *
 * With symbols or functions in the coefficients, the GCD is computed by
 * `gcdWithAtoms()`. When that function gives no answer (for example a root, an
 * exponential or a quotient by a symbol in a coefficient, or operands that are
 * too large), the Euclidean algorithm runs, and the result is the trivial GCD
 * `1` when a remainder grows larger than `MAX_SYMBOLIC_REMAINDER_NODES` and
 * than the two operands.
 *
 * Examples:
 * - `polynomialGCD(x^2-1, x-1, 'x')` → x-1
 * - `polynomialGCD(x^3-1, x^2-1, 'x')` → x-1
 */
export function polynomialGCD(
  a: Expression,
  b: Expression,
  variable: string
): Expression {
  const ce = a.engine;

  // Handle trivial cases
  const degA = polynomialDegree(a, variable);
  const degB = polynomialDegree(b, variable);

  if (degA < 0 || degB < 0) return ce.One; // Not polynomials, return 1

  // An operand with a product of sums inside a sum has coefficients only
  // after `expandAll()`. When an operand still has none, it is not known to
  // be zero, so there is no provable common factor.
  const [aPoly, aCoeffs] = withCoefficients(a, variable);
  const [bPoly, bCoeffs] = withCoefficients(b, variable);
  if (!aCoeffs || !bCoeffs) return ce.One;

  // If one is zero, return the other (normalized)
  if (aCoeffs.every((c) => c.isSame(0))) return makeMonic(bPoly, variable);
  if (bCoeffs.every((c) => c.isSame(0))) return makeMonic(aPoly, variable);

  // The coefficients of the Euclidean remainders are then quotients of
  // expressions, whose size grows with each division.
  const hasSymbolicCoefficient = [...aCoeffs, ...bCoeffs].some(
    (c) => !isNumber(c)
  );
  let maxNodes = Infinity;
  if (hasSymbolicCoefficient) {
    const gcd = gcdWithAtoms(aPoly, bPoly, variable);
    if (gcd !== undefined) return makeMonic(gcd, variable);
    // A remainder is expanded, so it is compared with the expanded operands:
    // `(x + √a)^10·(x + 1)` is short as written.
    maxNodes = Math.max(
      MAX_SYMBOLIC_REMAINDER_NODES,
      nodeCount(fromCoefficients(aCoeffs, variable)) +
        nodeCount(fromCoefficients(bCoeffs, variable))
    );
  }

  // Euclidean algorithm
  let p = aPoly;
  let q = bPoly;

  // Inexact coefficients: use their exact values when they are short decimals,
  // otherwise no GCD (see the function comment).
  if (aCoeffs.some(hasInexactNumber) || bCoeffs.some(hasInexactNumber)) {
    const aExact = aCoeffs.map(shortExactCoefficient);
    const bExact = bCoeffs.map(shortExactCoefficient);
    if (aExact.some((c) => c === undefined)) return ce.One;
    if (bExact.some((c) => c === undefined)) return ce.One;
    p = fromCoefficients(aExact as Expression[], variable);
    q = fromCoefficients(bExact as Expression[], variable);
  }

  while (true) {
    // Bound the remainder sequence by the engine deadline (defense in depth):
    // with symbolic coefficients a single step's remainder can fail to reduce
    // in degree, so without a checkpoint the loop could spin unboundedly.
    checkDeadline(ce._deadlineFrame);

    const qCoeffs = getPolynomialCoefficients(q, variable);
    // `null` means the coefficients could not be extracted (e.g. they
    // contain parameter divisions like (a/b)·x², which Euclid remainders
    // routinely produce) — NOT that q is zero. Conflating the two returned
    // a non-divisor as the "GCD" (e.g. gcd(a + bx⁴, x⁶) → x⁴ + a/b), which
    // cancelCommonFactors then used to silently drop terms.
    if (!qCoeffs) return ce.One; // cannot continue: no provable common factor
    if (qCoeffs.some(hasInexactNumber)) return ce.One;
    if (qCoeffs.every((c) => c.isSame(0))) break;
    // A nonzero *constant* remainder (degree 0 in `variable`) means the
    // operands are coprime over the coefficient field, so the GCD is a unit
    // → 1. Detecting this here is also load-bearing for termination: dividing
    // a polynomial by a symbolic constant can yield a spurious nonzero
    // constant remainder (never structurally 0), which would otherwise loop
    // forever building ever-larger coefficient expressions (e.g.
    // gcd(u − a, b₂u² + b₁u + b₀), the symbolic-coefficient rational-integrand
    // path).
    if (leadingIndex(qCoeffs) === 0) return ce.One;

    const divResult = polynomialDivide(p, q, variable, maxNodes);
    if (!divResult) {
      // Division failed, return 1
      return ce.One;
    }

    const [, remainder] = divResult;
    if (hasSymbolicCoefficient && nodeCount(remainder, maxNodes) > maxNodes)
      return ce.One;
    p = q;
    q = remainder;
  }

  return makeMonic(p, variable);
}

/**
 * The GCD of two polynomials in `variable` whose coefficients may hold other
 * variables, monic in `variable`: the GCD over the field of rational
 * functions of the other variables, as `polynomialGCD` defines it.
 *
 * `polynomialGCD` divides by symbolic coefficients and gives up with `1` when
 * a remainder has a coefficient that it cannot read, which happens for most
 * operands with two variables or more. When it gives a constant and the
 * operands have another unknown, this function asks the multivariate GCD
 * (Brown's algorithm, verified by exact division). A result of degree 1 or
 * more in `variable` is a common factor, made monic in `variable`; a result
 * that does not hold `variable` is a unit of that field, so the GCD stays `1`.
 *
 * `variable` must have no value: the multivariate pass evaluates `Expand`,
 * which replaces a symbol by its value. A caller whose variable may have one
 * runs this function under `withValueShield()`.
 *
 * Examples:
 * - `(x + y + 1)³(x − y)` and `(x + y + 1)²(x + 2y)` → `(x + y + 1)²`, expanded
 * - `x·y` and `y²` → `1` (`y` is a unit when the variable is `x`)
 */
export function polynomialGCDWithParameters(
  a: Expression,
  b: Expression,
  variable: string
): Expression {
  const gcd = polynomialGCD(a, b, variable);
  if (polynomialDegree(gcd, variable) !== 0) return gcd;
  // An operand that is not a polynomial in `variable` has no GCD to find.
  if (polynomialDegree(a, variable) < 0 || polynomialDegree(b, variable) < 0)
    return gcd;
  const unknowns = new Set([...a.unknowns, ...b.unknowns]);
  if (unknowns.size < 2 || !unknowns.has(variable)) return gcd;
  const g = multivariateBinaryGCD(a, b);
  if (g === undefined || polynomialDegree(g, variable) < 1) return gcd;
  return makeMonic(g, variable);
}

/** Index of the leading (highest-degree) non-zero coefficient, or -1 if the
 * coefficient array represents the zero polynomial. */
function leadingIndex(coeffs: Expression[]): number {
  for (let i = coeffs.length - 1; i >= 0; i--)
    if (!coeffs[i].isSame(0)) return i;
  return -1;
}

/**
 * Compute the resultant of two univariate polynomials `a` and `b` in
 * `variable`. The resultant is the determinant of the Sylvester matrix; it is
 * zero iff the polynomials share a common (non-constant) factor.
 *
 * Computed by the Euclidean recursion over the coefficient field (exact
 * rationals / radicals — no floating point), avoiding an explicit Sylvester
 * determinant. With `m = deg a`, `n = deg b`, and `R = a mod b` of degree `r`:
 *
 *   Res(a, b) = (-1)^(m·n) · lc(b)^(m - r) · Res(b, R)
 *
 * with base cases Res(a, const c) = c^deg(a) and Res(const, const) = 1.
 *
 * Returns `undefined` if either argument is not a polynomial in `variable`.
 *
 * Examples:
 * - `polynomialResultant(x² - 1, x - 1, 'x')` → 0 (common factor x - 1)
 * - `polynomialResultant(x² + 1, x² - 1, 'x')` → 4
 * - `polynomialResultant(x² + a, x + b, 'x')` → a + b²
 */
export function polynomialResultant(
  a: Expression,
  b: Expression,
  variable: string
): Expression | undefined {
  const result = resultantRec(a, b, variable);
  return result ?? undefined;
}

/** Recursive core of {@link polynomialResultant}. Returns `null` (not a
 * polynomial) so the public wrapper can map it to `undefined`. */
function resultantRec(
  a: Expression,
  b: Expression,
  variable: string
): Expression | null {
  const ce = a.engine;
  checkDeadline(ce._deadlineFrame);

  const aCoeffs = getPolynomialCoefficients(a, variable);
  const bCoeffs = getPolynomialCoefficients(b, variable);
  if (!aCoeffs || !bCoeffs) return null;

  const m = leadingIndex(aCoeffs);
  const n = leadingIndex(bCoeffs);

  // Degenerate: the resultant with a zero polynomial is 0.
  if (m < 0 || n < 0) return ce.Zero;

  // Res(const, const) = 1 (empty Sylvester matrix).
  if (m === 0 && n === 0) return ce.One;

  // Res(a, c) = c^deg(a) for a constant c (and the symmetric case).
  if (n === 0) return bCoeffs[0].pow(m);
  if (m === 0) return aCoeffs[0].pow(n);

  // Keep the higher-degree operand first; the swap costs a sign (-1)^(m·n).
  if (m < n) {
    const sub = resultantRec(b, a, variable);
    if (sub === null) return null;
    return (m * n) % 2 === 0 ? sub : sub.neg();
  }

  // m ≥ n ≥ 1: reduce by one ordinary (field) division step.
  const divResult = polynomialDivide(a, b, variable);
  if (!divResult) return null;
  const remainder = divResult[1];

  const remCoeffs = getPolynomialCoefficients(remainder, variable);
  if (!remCoeffs) return null;
  const r = leadingIndex(remCoeffs);

  // A zero remainder means b divides a — they share a factor, so Res = 0.
  if (r < 0) return ce.Zero;

  const sub = resultantRec(b, remainder, variable);
  if (sub === null) return null;

  // Res(a, b) = (-1)^(m·n) · lc(b)^(m - r) · Res(b, R)
  let result = bCoeffs[n].pow(m - r).mul(sub);
  if ((m * n) % 2 !== 0) result = result.neg();
  return result;
}

/**
 * Compute the GCD of two or more univariate polynomials — the polynomial
 * counterpart of the variadic `GCD` operator applied to polynomial operands.
 *
 * The common variable is inferred from the operands: every operand must be a
 * polynomial in the same single variable. Returns a monic polynomial,
 * consistent with `polynomialGCD` and the `PolynomialGCD` operator.
 *
 * Returns `undefined` when the operands are not polynomials in one or two
 * shared variables (≥3 variables, non-polynomial, or fewer than two operands),
 * OR when the polynomial GCD is trivial (a constant, degree 0). The trivial
 * case is deferred so the caller can keep the existing integer-GCD-with-
 * symbolic-operands behavior: a bare symbol may stand for an unknown integer
 * (where `GCD(x, 6)` should stay unevaluated) rather than a polynomial
 * indeterminate over ℚ (where it would be 1). Callers wanting the coprime → 1
 * answer should use the explicit `PolynomialGCD(p, q, x)`.
 *
 * Multivariate operands (≥2 variables) take a "Stage B" path (see
 * `multivariateBinaryGCD`): Brown's dense modular GCD over ℤ_p, with the result
 * **verified** by exact division. Large inputs (e.g. the 7-variable Fateman
 * products) are deferred via a cheap term-count cap; sparse interpolation
 * (Zippel) for that scale is future work (ROADMAP B11).
 *
 * Examples:
 * - `polynomialGCDMulti([x²-1, x²+2x+1])` → x+1
 * - `polynomialGCDMulti([x³-1, x²-1])` → x-1
 * - `polynomialGCDMulti([x²-y², x²+3xy+2y²])` → x+y  (bivariate)
 * - `polynomialGCDMulti([(x+y+z)(x-z), (x+y+z)(y+2z)])` → x+y+z  (trivariate)
 * - `polynomialGCDMulti([x, 6])` → undefined (trivial gcd, deferred)
 */
export function polynomialGCDMulti(
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  if (ops.length < 2) return undefined;

  // Infer the common variables across all operands.
  const vars = new Set<string>();
  for (const op of ops) for (const v of op.unknowns) vars.add(v);

  if (vars.size === 1) {
    const variable = [...vars][0];

    // Every operand must be a polynomial in `variable`.
    for (const op of ops)
      if (polynomialDegree(op, variable) < 0) return undefined;

    // Reduce: gcd(p₁, p₂, …, pₙ) = gcd(gcd(p₁, p₂), p₃) …
    let result = polynomialGCD(ops[0], ops[1], variable);
    for (let i = 2; i < ops.length; i++)
      result = polynomialGCD(result, ops[i], variable);

    // Return only a non-trivial common factor. A constant GCD is ambiguous
    // with integer-GCD semantics for symbolic operands, as documented by
    // `polynomialGCDMulti`.
    if (polynomialDegree(result, variable) < 1) return undefined;
    return result;
  }

  if (vars.size >= 2) {
    // Stage B multivariate GCD (Brown's modular algorithm). Reduce pairwise;
    // any failed pair (trivial, unverifiable, or too complex) defers the whole
    // result.
    let result: Expression | undefined = multivariateBinaryGCD(ops[0], ops[1]);
    for (let i = 2; i < ops.length && result !== undefined; i++)
      result = multivariateBinaryGCD(result, ops[i]);
    return result;
  }

  return undefined;
}

/**
 * Multivariate polynomial GCD (≥2 variables) via Brown's dense modular
 * algorithm (`multivariate-gcd.ts`, ROADMAP B11 Stage B): the GCD is computed
 * over ℤ_p and **verified by exact division** before being returned. Yields the
 * integer-primitive GCD, or `undefined` for a trivial (constant) GCD, a
 * non-divisor / failed reconstruction, or an input above a cheap term-count cap
 * (so the `GCD` operator never churns on large inputs like the 7-variable
 * Fateman products — those defer instantly; Brown also self-bounds via an
 * internal work budget).
 *
 * The kernel reads the symbols as commuting: with two matrices, a caller that
 * cancels the result first checks `hasNonScalarProduct()`.
 *
 * IMPORTANT: does not call `.simplify()` — only `Expand` and the pure kernel —
 * so it is safe even if reached during evaluation.
 */
function multivariateBinaryGCD(
  a: Expression,
  b: Expression
): Expression | undefined {
  const ce = a.engine;
  const ae = ce.expr(['Expand', a]).evaluate();
  const be = ce.expr(['Expand', b]).evaluate();

  const termCount = (e: Expression) =>
    isFunction(e, 'Add') ? e.ops.length : 1;
  if (termCount(ae) > 80 || termCount(be) > 80) return undefined;

  const vars = [...new Set<string>([...ae.unknowns, ...be.unknowns])];
  if (vars.length < 2) return undefined;

  const g = multivariateGCD(ce, ae, be, vars);
  if (g === null) return undefined;
  // A constant (degree-0) GCD is deferred, matching the univariate path's
  // treatment of a coprime/trivial result.
  if (g.unknowns.length === 0) return undefined;
  return g;
}

/** The names of the symbols of `exprs` that are collections, or may hold a
 * matrix, by their types. */
function nonScalarSymbols(exprs: ReadonlyArray<Expression>): Set<string> {
  const names = new Set<string>();
  const visit = (e: Expression): void => {
    if (isFunction(e)) e.ops.forEach(visit);
    else if (isSymbol(e) && (isCollectionShaped(e) || typeMayHoldMatrix(e)))
      names.add(e.symbol);
  };
  exprs.forEach(visit);
  return names;
}

/**
 * True when a term of the expanded `expr` is a product of two different
 * symbols that are collections or may hold matrices. The order of the factors
 * matters there: `A·B·x − B·A·y` does not have the factor `x − y`. One such
 * symbol commutes with the scalars and with itself.
 */
function hasNonScalarProduct(expr: Expression): boolean {
  if (nonScalarSymbols([expr]).size < 2) return false;
  const expanded = expand(expr);
  const terms = isFunction(expanded, 'Add') ? expanded.ops : [expanded];
  return terms.some((term) => nonScalarSymbols([term]).size > 1);
}

/**
 * Make a polynomial monic (leading coefficient = 1).
 */
function makeMonic(poly: Expression, variable: string): Expression {
  const coeffs = getPolynomialCoefficients(poly, variable);

  if (!coeffs) return poly;

  // Find leading coefficient
  let leadingCoef: Expression | null = null;
  for (let i = coeffs.length - 1; i >= 0; i--) {
    if (!coeffs[i].isSame(0)) {
      leadingCoef = coeffs[i];
      break;
    }
  }

  if (!leadingCoef || leadingCoef.isSame(1)) return poly;

  // Divide all coefficients by leading coefficient
  // IMPORTANT: Don't call .simplify() to avoid infinite recursion when called
  // from simplification rules. Arithmetic operations produce canonical forms.
  const monicCoeffs = coeffs.map((c) => c.div(leadingCoef!));
  // The leading coefficient is 1 by construction. Set it to an exact 1: with a
  // float leading coefficient, `1.5 / 1.5` is the float 1, which prints as
  // `1x`.
  monicCoeffs[coeffs.lastIndexOf(leadingCoef)] = poly.engine.One;
  return fromCoefficients(monicCoeffs, variable);
}

/**
 * Cancel common polynomial factors in a rational expression (Divide).
 * Returns the simplified expression.
 *
 * Examples:
 * - `cancelCommonFactors((x^2-1)/(x-1), 'x')` → x+1
 * - `cancelCommonFactors((x+1)/(x^2+3x+2), 'x')` → 1/(x+2)
 *
 * When the denominator admits a matrix by its type (`Y: any`), only a scalar
 * factor is cancelled: `(Y·x − Y)/(Z·x − Z)` is `Y/Z`, but `Y^2/Y` is not `Y`,
 * because `Y^2` is the matrix power and the quotient is element-wise.
 *
 * The polynomial arithmetic makes its symbols by name in the current scope,
 * where a parameter or a local can have the name of a symbol of `expr`. The
 * result holds the symbols of `expr`, with their bindings.
 */
export function cancelCommonFactors(
  expr: Expression,
  variable: string
): Expression {
  const result = cancelFactors(expr, variable);
  if (result === expr) return expr;
  const symbols = new Map<string, Expression>();
  let distinct = true;
  // The index of a sum in `expr` is not a variable of the polynomials. The base
  // that `Exp` makes is a symbol to compare too: a variable can have its name.
  rewriteWithBinders(
    expr,
    (symbol, shadowed) => {
      if (shadowed?.has(symbol.symbol)) return symbol;
      const known = symbols.get(symbol.symbol);
      if (known === undefined) symbols.set(symbol.symbol, symbol);
      else if (!known.isSame(symbol)) distinct = false;
      return symbol;
    },
    undefined,
    false,
    undefined,
    undefined,
    undefined,
    undefined,
    { qualifiedNames: true }
  );
  // Two variables of `expr` have one name: the arithmetic took them for one.
  if (!distinct) return expr;
  return rewriteWithBinders(result, (symbol, shadowed) => {
    const own = symbols.get(symbol.symbol);
    if (own === undefined || shadowed?.has(symbol.symbol)) return symbol;
    return own.isSame(symbol) ? symbol : own;
  });
}

function cancelFactors(expr: Expression, variable: string): Expression {
  if (!isFunction(expr, 'Divide')) return expr;

  // When the denominator admits a matrix, only a scalar factor is cancelled
  // (`Y^2/Y` is not `Y`), so the polynomials are read in a scalar unknown. The
  // operands give the types, as in `cancelExactly()`.
  const nonScalars = typeMayHoldMatrix(expr.op2)
    ? nonScalarSymbols(expr.ops)
    : undefined;
  if (nonScalars?.has(variable)) {
    const scalar = expr.unknowns.find((v) => !nonScalars.has(v));
    if (scalar === undefined) return expr;
    variable = scalar;
  }

  // An operand that holds a product of sums inside a sum, as `together()`
  // builds it (`(a − b)·((a + b)·(…) + …) + …`), is expanded at every level.
  // When nothing cancels, `expr` is returned as it is.
  const [numerator, numCoeffs] = withCoefficients(expr.op1, variable);
  const [denominator, denCoeffs] = withCoefficients(expr.op2, variable);

  // A quotient by the number 0 has no common factor to cancel. It is kept by
  // `canonicalDivide` when the numerator may be zero (`x/0` is `0/0` at
  // `x = 0`), and the division by the zero polynomial below folded it to
  // `ComplexInfinity`.
  if (isNumber(denominator) && denominator.isSame(0)) return expr;

  // A numerator that is the zero polynomial, over a denominator that is not,
  // is 0, as `0/x` is: the denominator divides it. The GCD below does not
  // always find it with several unknowns: the sum of the quotients
  // `−1/(CLs² + CRs + 1) − 1/(−CLs² − CRs − 1)`, over one denominator, has
  // the numerator `CLs² − CLs² + CRs − CRs`, and the GCD in `C` (the
  // denominator, monic in `C`, with quotients in its coefficients) does not
  // divide the denominator under `polynomialDivide()`. As for the rule
  // `0/a -> 0`, a denominator that holds a constant whose value may be zero
  // keeps the quotient: `0/(z·x)` with `z` a constant of value 0 is `0/0`.
  // A denominator that admits a matrix keeps it too: the value is then a
  // matrix of zeros.
  if (
    nonScalars === undefined &&
    numCoeffs?.every((c) => c.isSame(0)) &&
    denCoeffs?.some((c) => !c.isSame(0)) &&
    !isConstantThatMayBeZero(expr.op2) &&
    !isConstantThatMayBeZero(denominator)
  )
    return expr.engine.Zero;

  // Check if both are polynomials
  const numDeg = polynomialDegree(numerator, variable);
  const denDeg = polynomialDegree(denominator, variable);

  if (numDeg < 0 || denDeg < 0) return expr;

  // Compute GCD. The univariate Euclidean path treats every other variable as
  // an opaque coefficient. This misses a genuinely multivariate common factor
  // in two ways, both found by Brown's multivariate algorithm:
  //   1. It reports a *trivial* (constant-in-`variable`) GCD for a genuinely
  //      multivariate pair — `gcd(-3y·x² + 2x, x³)` → 1, real factor `x`.
  //   2. It returns a *nonconstant-but-incomplete* monic factor that keeps
  //      `variable` while dropping a pure-coefficient common factor in another
  //      variable — e.g. `y·(x+1) / (y·(x+1)²)` gives univariate gcd `x+1`,
  //      missing the shared `y`. Cancelling with it yields `y / (y·(x+1))`,
  //      which is value-correct but NOT lowest terms.
  // With ≥2 unknowns, the multivariate GCD comes first, and a factor of it
  // that divides both operands is the answer: the univariate Euclid computes
  // with the other unknowns in its coefficients, and its cost grows fast with
  // the degree (29 s for two polynomials of degree 6 in `x` with `y` in the
  // coefficients, CE-2630). It is the fallback when the multivariate GCD
  // gives no factor or its factor does not divide under `polynomialDivide`.
  const unknowns = new Set([...numerator.unknowns, ...denominator.unknowns]);
  const mgcd =
    unknowns.size >= 2 &&
    !hasNonScalarProduct(numerator) &&
    !hasNonScalarProduct(denominator)
      ? multivariateBinaryGCD(numerator, denominator)
      : undefined;
  // `cancelWith()` does not read the types, so a factor that is not a scalar is
  // refused first: one with a symbol that can be a matrix, or with a call that
  // can give one (`f(1)` with `f: (number) -> any`).
  const cancelFactor = (g: Expression): Expression | null =>
    nonScalars !== undefined &&
    (typeMayHoldMatrix(g) || g.symbols.some((v) => nonScalars.has(v)))
      ? null
      : cancelWith(numerator, denominator, g, variable);
  if (mgcd) {
    const cancelled =
      cancelExactly(numerator, denominator, mgcd) ?? cancelFactor(mgcd);
    if (cancelled) return cancelled;
  }

  // The univariate Euclidean GCD divides both operands exactly by
  // construction, so a valid univariate cancellation is kept when `mgcd` does
  // not divide under `polynomialDivide`'s symbolic coefficient division.
  const gcd = polynomialGCD(numerator, denominator, variable);
  return cancelFactor(gcd) ?? expr;
}

/**
 * Cancel the common factor `g` from `numerator / denominator`, with the three
 * read as polynomials over ℤ in all their symbols. Returns `null` when one of
 * them is not such a polynomial (a float or radical coefficient, a function
 * of a symbol), when `g` does not divide both operands exactly, or when `g`
 * holds a symbol that is a collection or may be a matrix: `L/L` with a list
 * `L` is a list of ones, not the number 1.
 *
 * No symbol is the main variable, so the result does not depend on the names
 * of the symbols. `polynomialDivide()` divides the coefficients in its
 * variable as expressions: with a `g` that does not hold the variable, such
 * as `k·r² − 1` for `(b − b·k·r²)/(1 − k·r²)²` in `b`, each coefficient
 * becomes a quotient by `g` in which nothing cancels.
 */
function cancelExactly(
  numerator: Expression,
  denominator: Expression,
  g: Expression
): Expression | null {
  // The operands give the types: the symbols of `g` are bound in the current
  // scope.
  const nonScalars = nonScalarSymbols([numerator, denominator]);
  if (g.symbols.some((v) => nonScalars.has(v))) return null;

  // A symbol with a value stays a symbol here: `expand()` does not read it.
  const vars = [
    ...new Set([...numerator.symbols, ...denominator.symbols, ...g.symbols]),
  ];
  const expandedNumerator = expand(numerator);
  const expandedDenominator = expand(denominator);
  const n = mpolyAndDenominatorFromExpanded(expandedNumerator, vars);
  const d = mpolyAndDenominatorFromExpanded(expandedDenominator, vars);
  const divisor = mpolyAndDenominatorFromExpanded(g, vars);
  if (!n || !d || !divisor) return null;

  const newNumerator = MPoly.tryDivide(n.poly, divisor.poly);
  const newDenominator = MPoly.tryDivide(d.poly, divisor.poly);
  if (!newNumerator || !newDenominator || newDenominator.isZero()) return null;

  // The result holds the symbols of the operands, with their bindings.
  const symbols = new Map<string, Expression>();
  for (const e of [expandedNumerator, expandedDenominator])
    if (!collectSymbols(e, symbols)) return null;

  // `numerator` is `n.poly / n.denominator`, and `denominator` is
  // `d.poly / d.denominator`.
  const ce = numerator.engine;
  return mpolyToBoxed(ce, newNumerator.scaleInt(d.denominator), symbols).div(
    mpolyToBoxed(ce, newDenominator.scaleInt(n.denominator), symbols)
  );
}

/**
 * Add the symbols of the expanded polynomial `expr` to `symbols`, by name.
 * Returns `false` when two symbols with one name have different bindings: they
 * are not one variable.
 */
function collectSymbols(
  expr: Expression,
  symbols: Map<string, Expression>
): boolean {
  if (isSymbol(expr)) {
    const known = symbols.get(expr.symbol);
    if (known !== undefined) return known.isSame(expr);
    symbols.set(expr.symbol, expr);
    return true;
  }
  if (!isFunction(expr)) return true;
  return expr.ops.every((op) => collectSymbols(op, symbols));
}

/**
 * Cancel the candidate GCD `g` from `numerator / denominator` in `variable`.
 * Returns the reduced expression, or `null` when the candidate is trivial
 * (constant) or does not divide both operands exactly: a wrong GCD, cancelling
 * with which would silently change the value of the expression.
 */
function cancelWith(
  numerator: Expression,
  denominator: Expression,
  g: Expression,
  variable: string
): Expression | null {
  // A multivariate GCD need not involve `variable` (it may be a factor in
  // another unknown), so "trivial" is "constant", not "degree 0 in `variable`".
  if (g.unknowns.length === 0) return null;

  const numDivResult = polynomialDivide(numerator, g, variable);
  const denDivResult = polynomialDivide(denominator, g, variable);
  if (!numDivResult || !denDivResult) return null;

  const [newNumerator, numRemainder] = numDivResult;
  const [newDenominator, denRemainder] = denDivResult;
  if (!numRemainder.isSame(0) || !denRemainder.isSame(0)) return null;

  // Check if denominator became 1
  const denCoeffs = getPolynomialCoefficients(newDenominator, variable);
  if (denCoeffs && denCoeffs.length === 1 && denCoeffs[0].isSame(1))
    return newNumerator;

  return newNumerator.div(newDenominator);
}
