import { cacheOff } from '../../common/cache-switches.js';
import type { Expression } from '../global-types.js';

import { isRelationalOperator } from '../latex-syntax/utils.js';
import { isNumber, isFunction, isSymbol } from './type-guards.js';
import { isSpreadArithmetic } from './spread-argument.js';
import { isTensorValue } from './tensor-view.js';
import { NumericValue } from '../numeric-value/types.js';

import { Product, commonTerms, mul, negateTerm } from './arithmetic-mul-div.js';
import { add } from './arithmetic-add.js';
import {
  polynomialDegree,
  getPolynomialCoefficients,
  polynomialDivide,
  fromCoefficients,
  cancelCommonFactors,
} from './polynomials.js';
import { asExactSmallInteger, asSmallInteger } from './numerics.js';
import { hasCollectionShape, isTensorProductOperand } from './order.js';
import { mayHaveOrderedArithmetic } from './arithmetic-order-override.js';
import {
  mayBeTensorProductOperand,
  typeMayHoldMatrix,
} from './matrix-operand.js';
import { expand } from './expand.js';
import { hasVolatileDigest, isOperatorDef } from './utils.js';
import { beginStoreGuard } from './store-guard.js';
import { holdsKindValue, residueFoldOrKeep } from './residue-class.js';
import { factorRationalExpression } from '../polynomial/boxed-factor.js';
import { isMergeable } from './effects-of.js';
import { isConstantThatMayBeZero } from './maybe-zero.js';
import { isLibraryOperator } from '../library-shadowing.js';
import {
  MPoly,
  mpolyAndDenominatorFromExpanded,
  mpolyToBoxed,
} from './multivariate-poly.js';
import { isCollectionShaped } from '../collection-utils.js';
import { squareFreeFactorization } from './multivariate-square-free.js';
import { factorSparseRationalPolynomial } from '../polynomial/factor-multivariate.js';
import { rationalCoefficient } from '../polynomial/exact-field.js';
import { checkDeadlineEvery } from '../../common/interruptible.js';

function hasNonTrivialRadical(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    'radical' in value &&
    typeof value.radical === 'number' &&
    value.radical !== 1
  );
}

/**
 * True when `expr` holds, at any depth, a `Divide` or a power with a negative
 * exponent: an operand that `together()` can turn into a quotient.
 */
function mayHoldQuotient(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  if (expr.operator === 'Divide') return true;
  if (expr.operator === 'Power' && expr.op2.isNegative === true) return true;
  return expr.ops.some(mayHoldQuotient);
}

/** Combine rational expressions into a single fraction */
export function together(op: Expression): Expression {
  const ce = op.engine;
  const h = op.operator;
  // See `factor()`: an expression with a residue class is not combined.
  if (holdsKindValue(op)) return residueFoldOrKeep(op);

  // Thread over inequality
  if (isFunction(op)) {
    if (isRelationalOperator(h)) return ce.function(h, op.ops.map(together));

    // An operator that the host declared with its own definition is another
    // operation (`isLibraryOperator()`): it is kept, with its operands.
    if (!isLibraryOperator(op)) return op;

    // The operands of a sum or a product with a spread argument are not known.
    if (isSpreadArithmetic(op)) return op;

    if (h === 'Divide') {
      // A compound quotient, whose numerator or denominator is a quotient once
      // put over one denominator, is one quotient:
      // (n₁/n₂)/(d₁/d₂) = (n₁·d₂)/(n₂·d₁). Each operand is used once, so a
      // denominator that draws is not copied. A `Divide` that the host
      // declared with its own definition is not a quotient, and an inner
      // quotient by a divisor that may be zero is kept: `2/(x/0)` holds
      // `0/0` at `x = 0`, which `(2·0)/x` would lose.
      const [num, den] = op.ops;
      if (!mayHoldQuotient(num) && !mayHoldQuotient(den)) return num.div(den);
      const asQuotient = (t: Expression): [Expression, Expression] =>
        isFunction(t, 'Divide') && isLibraryOperator(t)
          ? [t.op1, t.op2]
          : [t, ce.One];
      const [n1, n2] = asQuotient(together(num));
      const [d1, d2] = asQuotient(together(den));
      if (n2.isSame(1) && d2.isSame(1)) return num.div(den);
      if ([n2, d2].some((x) => x.isSame(0) || isConstantThatMayBeZero(x)))
        return num.div(den);
      // A quotient is element-wise and a product of matrices is not, so an
      // operand that may be a matrix keeps the quotient as written: with
      // matrices `A` and `B`, `A/(1/B + 1)` is not `(A·B)/(B + 1)`.
      if ([num, den, n1, n2, d1, d2].some(mayBeTensorProductOperand))
        return num.div(den);
      return ce.function('Divide', [mul(n1, d2), mul(n2, d1)]);
    }

    if (h === 'Negate') return together(op.ops[0]).neg();

    if (h === 'Multiply') {
      // A factor that is a sum of fractions is put over one denominator, and
      // the product is the quotient of the product of the numerators by the
      // product of the denominators: `x·(1/x + 1/(x + 1))` is
      // `x·(2x + 1)/(x·(x + 1))`. A product with a collection factor is
      // kept: its value is element-wise, not one quotient.
      if (op.ops.some(hasCollectionShape)) return op;
      const factors = op.ops.map(together);
      if (factors.every((t, i) => t === op.ops[i])) return op;
      const num: Expression[] = [];
      const den: Expression[] = [];
      for (const t of factors) {
        if (isFunction(t, 'Divide')) {
          num.push(t.op1);
          den.push(t.op2);
          continue;
        }
        // A denominator is not always a `Divide`: `x^(-2)` is one. Only a
        // power with a negative integer exponent is split: a root of a
        // quotient is not the quotient of the roots (`sqrt(x/y)` is not
        // `sqrt(x)/sqrt(y)` for `y < 0`).
        if (
          isFunction(t, 'Power') &&
          t.op2.isInteger === true &&
          t.op2.isNegative === true
        ) {
          den.push(t.op1.pow(t.op2.neg()));
          continue;
        }
        num.push(t);
      }
      // A factor whose fractions cancel (`x/(x + y) + y/(x + y)` is `1`)
      // leaves no denominator: the product of the new factors is the result.
      // `mul()` combines like factors: `x·(x·y)` is `x²·y`.
      if (den.length === 0) return mul(...factors);
      return ce.function('Divide', [mul(...num), mul(...den)]);
    }

    if (h === 'Add') {
      // Fold the terms over a common denominator:
      // n₁/d₁ + n₂/d₂ = (n₁·d₂ + n₂·d₁)/(d₁·d₂), reusing d when d₁ = d₂.
      let num: Expression | undefined = undefined;
      let den: Expression | undefined = undefined;
      let sawDenominator = false;
      for (const term of op.ops) {
        const t = together(term);
        let tn = t;
        let td: Expression | undefined = undefined;
        if (isFunction(t, 'Divide')) {
          [tn, td] = t.ops;
          sawDenominator = true;
        } else if (!isNumber(t)) {
          // A denominator is not always a `Divide` node: canonical form writes
          // `1/x^2` as `Power(x, -2)` and `y/x^2` as a `Multiply` with a
          // negative exponent. Only matching `Divide` left those terms with an
          // implicit denominator of 1, so they were folded into the numerator
          // and the result kept negative powers (`(x·x^-2 + 1)/x`).
          // Number literals are deliberately excluded: splitting `1/2` into
          // `[1, 2]` here would put every rational coefficient over a common
          // denominator, which is not what `Together` is asked to do.
          // A term that is not known to be a number (the call `g(t)` of an
          // undeclared `g`) has no numerator and denominator: both are the
          // SYMBOL `Nothing`, and such a term stays whole in the numerator.
          // The test must be on the symbol name: the `operator` of a symbol
          // is `'Symbol'`, never `'Nothing'`.
          const [n, d] = t.numeratorDenominator;
          if (
            !isSymbol(n, 'Nothing') &&
            !isSymbol(d, 'Nothing') &&
            !d.isSame(1)
          ) {
            tn = n;
            td = d;
            sawDenominator = true;
          }
        }
        // A denominator that draws cannot be put over a common denominator:
        // the fold copies each denominator into the other terms, so one draw
        // would become several independent draws (`1/Random() + 1/Random()`
        // gave `(Random() + Random())/(Random()·Random())`, four draws). The
        // sum is returned as it is.
        if (td !== undefined && !isMergeable(td)) return op;
        if (num === undefined) {
          [num, den] = [tn, td];
        } else if (td === undefined || den === undefined || td.isSame(den)) {
          const common = den ?? td;
          const scaledNum =
            den === undefined && td !== undefined
              ? ce.function('Multiply', [num, td])
              : num;
          const scaledTerm =
            td === undefined && den !== undefined
              ? ce.function('Multiply', [tn, den])
              : tn;
          num = ce.function('Add', [scaledNum, scaledTerm]);
          den = common;
        } else {
          num = ce.function('Add', [
            ce.function('Multiply', [num, td]),
            ce.function('Multiply', [tn, den]),
          ]);
          den = ce.function('Multiply', [den, td]);
        }
      }
      if (!sawDenominator || num === undefined || den === undefined) return op;
      return ce.function('Divide', [num, den]);
    }
  }

  return op;
}

/**
 * `together()` followed by reduction to lowest terms.
 *
 * `together()` folds over the *product* of the denominators, so its result is
 * correct but not reduced: `1/x + 1/x^2` → `(x^2 + x)/(x·x^2)`. Dividing
 * through by the numerator/denominator GCD both reduces the fraction and
 * yields the LCD (product / gcd **is** the LCD), so no separate LCD pass is
 * needed.
 *
 * Used by the `Together` operator, by the Rubi utilities, and by the simplify
 * rule "put quotients over one denominator", which takes the result only for
 * a small sum of polynomial quotients, only when a common factor cancels and
 * only when it costs less. The same-denominator simplify rule calls
 * `together()` directly and keeps the unreduced result.
 *
 * IMPORTANT: does not call `.simplify()` — `cancelCommonFactors` is itself
 * reachable from simplification rules.
 */
export function togetherReduced(op: Expression): Expression {
  const t = together(op);
  if (!isFunction(t, 'Divide')) return t;

  // Polynomial arithmetic reads each operand as a scalar: with a list `L`,
  // `(L·x − L·y)/(L·x + L·y)` is a list, not the number `(x − y)/(x + y)`.
  if (t.ops.some(isCollectionShaped)) return t;

  const vars = [...new Set([...t.op1.unknowns, ...t.op2.unknowns])];
  if (vars.length === 0) return t;

  const reduced = cancelCommonFactors(t, vars[0]);
  return reduced;
}

/**
 * Detect if an expression is a perfect square trinomial.
 * Returns the factored form (a±b)² if successful, null otherwise.
 *
 * Patterns:
 * - a² + 2ab + b² → (a+b)²
 * - a² - 2ab + b² → (a-b)²
 *
 * Strategy: Try to extract square roots of each term to find the bases a and b,
 * then verify the middle term matches ±2ab.
 *
 * IMPORTANT: Does not call .simplify() to avoid infinite recursion.
 */
export function factorPerfectSquare(expr: Expression): Expression | null {
  const ce = expr.engine;

  // Must be an Add expression
  if (!isFunction(expr, 'Add')) return null;

  const terms = expr.ops;

  // Perfect square trinomial must have exactly 3 terms
  if (terms.length !== 3) return null;

  // A term that draws is not a perfect square of anything: the match reads
  // the draws of the three terms as one value (`r(t)² + 2r(t) + 1` is not
  // `(r(t) + 1)²` when `r` has the `random` effect).
  if (!isMergeable(expr)) return null;

  // Try all permutations: any two terms could be the squares, the third is the cross term
  // For efficiency, we'll try to identify which terms look like squares
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      if (i === j) continue;

      // Try terms[i] and terms[j] as the square terms, remaining as cross term
      const crossIdx = 3 - i - j; // The remaining index
      const term1 = terms[i];
      const term2 = terms[j];
      const crossTerm = terms[crossIdx];

      // Try to extract square roots of term1 and term2
      const sqrt1 = extractSquareRoot(term1);
      const sqrt2 = extractSquareRoot(term2);

      if (sqrt1 === null || sqrt2 === null) continue;

      // Check if cross term matches ±2*sqrt1*sqrt2
      const positiveCross = ce.number(2).mul(sqrt1).mul(sqrt2);
      const negativeCross = positiveCross.neg();

      if (crossTerm.isSame(positiveCross)) {
        // Pattern: sqrt1² + 2*sqrt1*sqrt2 + sqrt2² = (sqrt1+sqrt2)²
        return ce.expr(['Square', sqrt1.add(sqrt2).json]);
      } else if (crossTerm.isSame(negativeCross)) {
        // Pattern: sqrt1² - 2*sqrt1*sqrt2 + sqrt2² = (sqrt1-sqrt2)²
        return ce.expr(['Square', sqrt1.sub(sqrt2).json]);
      }
    }
  }

  return null;
}

/**
 * Replace every `Abs(u)` subexpression with its argument `u`, recursively
 * (including inside powers and products). `|u|` and `u` have the same square,
 * so for a polynomial factorization we want the bare polynomial representative
 * — e.g. `√(x⁶)` simplifies to `|x|³`, and we want `x³`.
 */
function stripAbs(expr: Expression): Expression {
  if (!isFunction(expr)) return expr;
  if (expr.operator === 'Abs') return stripAbs(expr.op1);
  const ops = expr.ops.map(stripAbs);
  if (ops.every((x, i) => x === expr.ops[i])) return expr;
  return expr.engine.function(expr.operator, ops);
}

/**
 * Is `expr` a polynomial (no radicals, and every power has a non-negative
 * exact integer exponent)? Used to gate the square-root extraction so it never
 * introduces `Sqrt`/`Abs`/`Root` or fractional powers — e.g. `√(x³) = x·√x`
 * is rejected (ROADMAP B4).
 */
function isPolynomialForm(expr: Expression): boolean {
  if (!isFunction(expr)) return true;
  const op = expr.operator;
  if (op === 'Sqrt' || op === 'Root' || op === 'Abs') return false;
  if (op === 'Power') {
    const exp = expr.op2;
    if (exp.isInteger !== true || exp.isNegative === true) return false;
    // A float exponent such as `2.0` is not a polynomial degree.
    if (isNumber(exp) && !exp.isExact) return false;
  }
  return expr.ops.every(isPolynomialForm);
}

/**
 * The polynomial square root of a single term if it is a perfect square, else
 * `null` — computed **structurally**, without a general `.simplify()` (which
 * was ~half of the whole factoring workload). A product is a perfect square iff
 * every factor is; a power `u^e` iff `e` is a non-negative even integer
 * (`√(u^{2k}) = u^k`, the bare polynomial — no `Abs`); a number iff its exact
 * `.sqrt()` leaves no radical (`√4 = 2`, `√(9/4) = 3/2`, but `√8 → null`). The
 * caller passes a non-negative term.
 *
 * (`term.sqrt()` alone can't do the symbolic-monomial reduction: `root(2)`
 * short-circuits to an unevaluated `Sqrt` before its own `Power`/`Multiply`
 * decomposition — which is why the old code reached for `.simplify()`. Doing the
 * decomposition here directly avoids that.)
 */
function perfectSquareRoot(term: Expression): Expression | null {
  const ce = term.engine;

  // Numeric: exact rational perfect square. `.sqrt()` already reduces √4→2,
  // √(9/4)→3/2 and leaves a radical (radical≠1) for non-squares like √8.
  if (isNumber(term)) {
    if (term.isNegative === true) return null; // caller passes a non-negative term
    const r = term.sqrt();
    if (r.operator === 'Sqrt') return null;
    if (isNumber(r) && hasNonTrivialRadical(r.numericValue)) return null;
    return r;
  }

  // `u^(2k) → u^k` (even non-negative integer exponent). `√(u²) = u` returns the
  // bare polynomial base (no `Abs`); a non-polynomial base is rejected.
  if (isFunction(term, 'Power')) {
    const exp = asExactSmallInteger(term.op2);
    if (exp === null || exp < 0 || exp % 2 !== 0) return null;
    if (!isPolynomialForm(term.op1)) return null;
    if (exp === 0) return ce.One;
    if (exp === 2) return term.op1;
    return ce.function('Power', [term.op1, ce.number(exp / 2)]);
  }

  // `c·f·g·… → √c·√f·√g·…` — a product is a perfect square iff every factor is.
  if (isFunction(term, 'Multiply')) {
    const roots: Expression[] = [];
    for (const factor of term.ops) {
      const r = perfectSquareRoot(factor);
      if (r === null) return null;
      roots.push(r);
    }
    return ce.function('Multiply', roots);
  }

  // A bare symbol (exponent 1) or any other head is not a perfect square.
  return null;
}

/**
 * Extract the polynomial square root of a term if it is a perfect square,
 * returning `null` otherwise — crucially never an expression containing `Sqrt`,
 * `Abs`, `Root`, or a fractional power, so the difference-of-squares /
 * perfect-square factorings it feeds stay polynomial.
 *
 * Examples: x²→x, x⁶→x³, 4x²→2x, 9→3, a²→a, 9/4→3/2; x³→null (odd exponent),
 * 8→null (not a perfect square), 2x→null.
 */
function extractSquareRoot(term: Expression): Expression | null {
  const root = perfectSquareRoot(term);
  if (root === null) return null;

  // Belt-and-suspenders: reduce `√(u²) = |u|` to the bare polynomial `u` and
  // reject anything that still carries `Sqrt`/`Abs`/`Root` or a non-integer /
  // negative exponent (the accept-set the difference-of-squares factoring wants).
  const stripped = stripAbs(root);
  if (!isPolynomialForm(stripped)) return null;

  return stripped;
}

/**
 * Detect if an expression is a difference of squares.
 * Returns the factored form (a-b)(a+b) if successful, null otherwise.
 *
 * Pattern: a² - b² → (a-b)(a+b)
 *
 * IMPORTANT: Does not call .simplify() on the result to avoid infinite recursion.
 */
export function factorDifferenceOfSquares(expr: Expression): Expression | null {
  const ce = expr.engine;

  // Must be an Add expression with exactly 2 terms (one positive, one negative)
  if (!isFunction(expr, 'Add')) return null;

  const terms = expr.ops;
  if (terms.length !== 2) return null;

  // Not for a term that draws: `(a−b)(a+b)` has two occurrences of `a`, so a
  // single draw `Random()² − 1` would become two independent draws.
  if (!isMergeable(expr)) return null;

  // Try to extract square roots of both terms
  // One should be positive, one negative
  const results: Array<{
    sqrt: Expression;
    isNegative: boolean;
  }> = [];

  for (const term of terms) {
    // Check if term is negative
    let isNeg = isFunction(term, 'Negate');
    let absTerm = isNeg && isFunction(term) ? term.op1 : term;

    // Also handle negative numeric literals
    if (!isNeg && isNumber(term) && term.isNegative === true) {
      isNeg = true;
      absTerm = term.neg(); // Get the absolute value
    }

    // Also handle negative terms from Multiply with negative coefficient
    if (!isNeg && isFunction(term, 'Multiply')) {
      const ops = term.ops;
      // Check if first operand is negative number
      if (isNumber(ops[0]) && ops[0].isNegative === true) {
        isNeg = true;
        // Create positive version by negating the coefficient
        const newOps = [ops[0].neg(), ...ops.slice(1)];
        absTerm = ce.expr(['Multiply', ...newOps.map((op) => op.json)]);
      }
    }

    const sqrt = extractSquareRoot(absTerm);
    if (sqrt === null) return null;

    results.push({ sqrt, isNegative: isNeg });
  }

  // We need exactly one positive and one negative square
  const posSquares = results.filter((r) => !r.isNegative);
  const negSquares = results.filter((r) => r.isNegative);

  if (posSquares.length !== 1 || negSquares.length !== 1) return null;

  const a = posSquares[0].sqrt;
  const b = negSquares[0].sqrt;

  // Pattern: a² - b² = (a-b)(a+b)
  return ce.expr(['Multiply', a.sub(b).json, a.add(b).json]);
}

/**
 * Factor a quadratic polynomial using the quadratic formula.
 * Returns factored form if successful, null otherwise.
 *
 * For ax² + bx + c, finds roots r₁ and r₂ and returns:
 * - a(x - r₁)(x - r₂) if both roots are rational
 * - null if not a quadratic or roots are complex/irrational
 *
 * IMPORTANT: Does not call .simplify() to avoid infinite recursion.
 */
export function factorQuadratic(
  expr: Expression,
  variable: string
): Expression | null {
  const ce = expr.engine;

  // Check if it's a quadratic polynomial
  const degree = polynomialDegree(expr, variable);
  if (degree !== 2) return null;

  // Get coefficients [c, b, a] for ax² + bx + c
  const coeffs = getPolynomialCoefficients(expr, variable);
  if (!coeffs || coeffs.length < 3) return null;

  const c = coeffs[0];
  const b = coeffs[1];
  const a = coeffs[2];

  // Quick check: if a is zero, it's not really quadratic
  if (a.isSame(0)) return null;

  // Calculate discriminant: b² - 4ac
  const discriminant = b.pow(2).sub(ce.number(4).mul(a).mul(c));

  // Only factor if discriminant is a perfect square (rational roots)
  // Check if discriminant is non-negative
  if (discriminant.isNegative === true) return null;

  // Try to compute the square root
  const sqrtDisc = discriminant.sqrt();

  // Check if the square root is exact (rational or integer)
  // If sqrt produces a Sqrt expression, it's not exact
  if (sqrtDisc.operator === 'Sqrt') return null;

  // Check if it's a Number with a radical component (like √8)
  if (isNumber(sqrtDisc)) {
    if (hasNonTrivialRadical(sqrtDisc.numericValue)) return null;
  }

  // Additional check: verify both roots will be rational
  // The roots are (-b ± √discriminant) / 2a
  const twoA = ce.number(2).mul(a);
  const root1 = b.neg().add(sqrtDisc).div(twoA);
  const root2 = b.neg().sub(sqrtDisc).div(twoA);

  // Check if roots have radical components
  const checkRadical = (expr: Expression): boolean => {
    if (expr.operator === 'Sqrt') return true;
    if (isNumber(expr)) {
      if (hasNonTrivialRadical(expr.numericValue)) return true;
    }
    // Check in subexpressions
    if (isFunction(expr)) {
      for (const op of expr.ops) {
        if (checkRadical(op)) return true;
      }
    }
    return false;
  };

  if (checkRadical(root1) || checkRadical(root2)) return null;

  // Construct factored form: a(x - r₁)(x - r₂)
  const x = ce.symbol(variable);
  const factor1 = x.sub(root1);
  const factor2 = x.sub(root2);

  if (a.isSame(1)) {
    return ce.expr(['Multiply', factor1.json, factor2.json]);
  } else {
    return ce.expr(['Multiply', a.json, factor1.json, factor2.json]);
  }
}

/**
 * Factor a polynomial using the Rational Root Theorem.
 *
 * For a polynomial with integer coefficients, any rational root p/q must have
 * p dividing the constant term and q dividing the leading coefficient.
 *
 * Strategy: enumerate candidates, test, divide out roots, recurse.
 * Caps at 100 candidates to avoid pathological cases.
 *
 * IMPORTANT: Does not call .simplify() to avoid infinite recursion.
 */
export function factorByRationalRoots(
  expr: Expression,
  variable: string
): Expression | null {
  const ce = expr.engine;
  const coeffs = getPolynomialCoefficients(expr, variable);
  if (!coeffs) return null;

  const degree = coeffs.length - 1;
  if (degree < 2) return null;

  // Extract integer values for leading and constant coefficients
  const leadingInt = asSmallInteger(coeffs[degree]);
  const constantInt = asSmallInteger(coeffs[0]);
  if (leadingInt === null || constantInt === null) return null;
  if (leadingInt === 0 || constantInt === 0) return null;

  // Get divisors of a positive integer
  const divisors = (n: number): number[] => {
    n = Math.abs(n);
    const result: number[] = [];
    for (let i = 1; i * i <= n; i++) {
      if (n % i === 0) {
        result.push(i);
        if (i !== n / i) result.push(n / i);
      }
    }
    return result;
  };

  // Enumerate candidate rational roots ±p/q
  const pDivisors = divisors(constantInt);
  const qDivisors = divisors(leadingInt);
  const candidates: [number, number][] = [];
  const seen = new Set<number>();
  for (const p of pDivisors) {
    for (const q of qDivisors) {
      // Keep only p/q in lowest terms. The same root in lowest terms is also
      // in the list, and a root that is not reduced gives a factor that is
      // not primitive: −4/2 gives 2x+4, where −2/1 gives x+2.
      if (gcd(BigInt(p), BigInt(q)) !== 1n) continue;
      const pos = p / q;
      const neg = -p / q;
      if (!seen.has(pos)) {
        seen.add(pos);
        candidates.push([p, q]);
      }
      if (!seen.has(neg)) {
        seen.add(neg);
        candidates.push([-p, q]);
      }
    }
  }

  if (candidates.length > 100) return null;

  const x = ce.symbol(variable);
  const factors: Expression[] = [];
  let remaining = expr;

  for (const [p, q] of candidates) {
    const root = q === 1 ? ce.number(p) : ce.number(p).div(ce.number(q));
    const linearFactor =
      q === 1 ? x.sub(ce.number(p)) : ce.number(q).mul(x).sub(ce.number(p));

    // Divide out the same root as many times as it divides: a root of
    // multiplicity m gives m equal factors (qx − p), which
    // `mergeEqualFactors` turns into (qx − p)^m. Testing each candidate only
    // once would leave the other copies in the quotient, where they could
    // come back in another form, (x − p/q) or (p − qx), that does not merge.
    while (polynomialDegree(remaining, variable) > 0) {
      // Evaluate the remaining polynomial at the candidate root, exactly
      // when its coefficients are exact numbers: a numeric value at the
      // precision of the engine can miss a root where the terms are large
      // (`2x^{122}-5x^{121}-…` at 3, whose terms are about 10^58).
      const exact = remaining.subs({ [variable]: root }).evaluate();
      const value = isNumber(exact) && exact.isExact ? exact : exact.N();
      if (!value.isSame(0)) break;

      // A numeric root test can accept a value that is only close to a
      // root. Keep the factor only when the division is exact.
      const divResult = polynomialDivide(remaining, linearFactor, variable);
      if (!divResult || !divResult[1].isSame(0)) break;

      factors.push(linearFactor);
      remaining = divResult[0];
    }
  }

  if (factors.length === 0) return null;

  // Every rational root of the quotient is a root of the input, so the loop
  // above has divided out all of them. The quotient can still factor in
  // other ways: x⁶+x⁴−x²−1 leaves (x²+1)², a perfect square. Factor it
  // again without the rational-root step, which would only repeat the
  // candidate search. The recursion ends because the quotient has a lower
  // degree than the input.
  if (polynomialDegree(remaining, variable) >= 2)
    remaining = factorPolynomialWith(remaining, variable, false);

  factors.push(remaining);

  if (factors.length === 1) return factors[0];
  // A repeated root gives the same linear factor more than once:
  // x³+3x²+3x+1 → (x+1)³, not (x+1)(x+1)(x+1).
  return mergeEqualFactors(ce, factors);
}

/**
 * Extract the integer content (GCD of all integer coefficients) from a
 * polynomial, then recursively factor the primitive part.
 * Returns null if content is 1 or coefficients are not all integers.
 *
 * IMPORTANT: Does not call .simplify() to avoid infinite recursion.
 */
function extractContent(expr: Expression, variable: string): Expression | null {
  const ce = expr.engine;
  const coeffs = getPolynomialCoefficients(expr, variable);
  if (!coeffs) return null;

  // Extract integer values from all coefficients
  const intCoeffs: number[] = [];
  for (const c of coeffs) {
    const n = asSmallInteger(c);
    if (n === null) return null;
    intCoeffs.push(n);
  }

  // Compute GCD of all non-zero coefficients
  const gcd = (a: number, b: number): number => {
    a = Math.abs(a);
    b = Math.abs(b);
    while (b) {
      [a, b] = [b, a % b];
    }
    return a;
  };

  let content = 0;
  for (const c of intCoeffs) {
    if (c !== 0) content = gcd(content, c);
  }

  if (content <= 1) return null;

  // If the leading coefficient is negative, extract a negative content so
  // the primitive part leads with a positive coefficient:
  // -2x - 4 → -2(x + 2), not 2(-x - 2)
  // (the top slot can be 0 if leading terms canceled during expansion, so
  // scan back to the last non-zero coefficient)
  let i = intCoeffs.length - 1;
  while (i >= 0 && intCoeffs[i] === 0) i -= 1;
  if (i >= 0 && intCoeffs[i] < 0) content = -content;

  // Divide all coefficients by the content to get the primitive part
  const primitiveCoeffs = coeffs.map((c) => {
    const n = asSmallInteger(c)!;
    return ce.number(n / content);
  });

  // Reconstruct the primitive polynomial
  const primitive = fromCoefficients(primitiveCoeffs, variable);

  // Recursively factor the primitive part
  const factoredPrimitive = factorPolynomial(primitive, variable);

  // Build the product `content · primitive` with ce.function rather than
  // `.mul()`. The arithmetic `.mul()` distributes a numeric factor over a
  // bare sum — e.g. `3 · (2x + 3)` collapses back to `6x + 9`, undoing the
  // content extraction for a primitive that doesn't factor further (such as
  // a linear polynomial). Canonical `Multiply` does not distribute, so the
  // factored form is preserved. `|content|` is always ≥ 2 here (we returned
  // null for content ≤ 1 before applying the sign), so the coefficient-±1
  // canonical edge cases (which would fold into a Negate or drop the factor)
  // don't apply.
  return ce.function('Multiply', [ce.number(content), factoredPrimitive]);
}

/**
 * Factor a polynomial expression.
 * Attempts various factoring strategies:
 * 1. Content extraction (GCD of integer coefficients)
 * 2. Perfect square trinomials
 * 3. Difference of squares
 * 4. Quadratic factoring (for rational roots)
 * 5. Certified modular factoring over Q, with bounded recombination
 * 6. Rational root factoring for remaining expression forms
 *
 * Falls back to the existing factor() function if polynomial factoring doesn't apply.
 *
 * IMPORTANT: Does not call .simplify() to avoid infinite recursion.
 */
export function factorPolynomial(
  expr: Expression,
  variable?: string
): Expression {
  return factorPolynomialWith(expr, variable, true);
}

/**
 * The body of `factorPolynomial()`. When `useRationalRoots` is `false`, the
 * rational-root step is skipped: `factorByRationalRoots()` uses this for a
 * quotient that it knows has no rational root left. When `useSquareFree` is
 * `false`, the square-free step is skipped: `factorBySquareFree()` uses this
 * for a factor that it knows is square-free.
 */
function factorPolynomialWith(
  expr: Expression,
  variable: string | undefined,
  useRationalRoots: boolean,
  useSquareFree = true
): Expression {
  // The terms or factors of `Add(...xs)` or `Multiply(...xs)` are not known.
  if (isSpreadArithmetic(expr)) return expr;

  // If no variable was specified, try to infer it. Most factoring
  // strategies (content extraction, quadratic, rational roots) require a
  // variable; for a univariate polynomial the single unknown is the
  // natural choice. Without this, `Factor(x^2 + 5x + 6)` (no variable
  // argument) would only attempt the variable-agnostic strategies
  // (perfect square, difference of squares) and return the input
  // unchanged. (#309)
  if (variable === undefined && expr.unknowns.length === 1)
    variable = expr.unknowns[0];

  // A pre-factored product or power must be fully factored factor-by-factor
  // and merged into prime-power form — e.g. x·(x²+x) → x²·(x+1), and (x²+1)²
  // stays (x²+1)². Expanding it first would lose already-given irreducible
  // factors (a product of irreducible quadratics can't be re-derived by the
  // strategies below), so recurse into the structure instead.
  if (isFunction(expr, 'Multiply') || isFunction(expr, 'Power'))
    return refactorProductFactors(expr, variable);

  // Try content extraction first (requires variable)
  if (variable !== undefined) {
    const contentFactored = extractContent(expr, variable);
    if (contentFactored !== null) return contentFactored;

    // Pull a common monomial factor xᵏ. extractContent only removes the
    // numeric coefficient GCD, so a polynomial whose terms share a power of
    // the variable but have integer content 1 — e.g. x³+x² or 3x⁴+2x³ —
    // would otherwise stay unfactored, leaving rationals like 1/(x³+x²)
    // without a usable factorization for partial fractions.
    const monomialFactored = extractMonomialContent(expr, variable);
    if (monomialFactored !== null) return monomialFactored;
  }

  // A sum in several unknowns: take out the factor that all its terms share,
  // ax + ay → a(x + y), a²b + ab² → ab(a + b). The univariate case does this
  // with `extractContent()` and `extractMonomialContent()` above.
  if (variable === undefined) {
    const commonFactored = extractCommonFactor(expr);
    if (commonFactored !== null) return commonFactored;
  }

  // Try perfect square trinomial
  // The base of the square can factor further: x⁴−2x²+1 = (x²−1)² →
  // (x−1)²(x+1)².
  const perfectSquare = factorPerfectSquare(expr);
  if (perfectSquare !== null)
    return refactorProductFactors(perfectSquare, variable);

  // Try difference of squares. A difference of squares only peels off a single
  // layer (e.g. x⁶−1 → (x³−1)(x³+1)); recursively factor each half so the
  // result is fully factored (→ (x−1)(x²+x+1)(x+1)(x²−x+1)). Recursion
  // terminates because each layer strictly halves the degree.
  const diffSquares = factorDifferenceOfSquares(expr);
  if (diffSquares !== null)
    return refactorProductFactors(diffSquares, variable);

  if (variable !== undefined) {
    // Try quadratic factoring
    // A double root gives two equal linear factors: −x²+2x−1 →
    // −(x−1)(x−1), merged here into −(x−1)².
    const quadratic = factorQuadratic(expr, variable);
    if (quadratic !== null) return mergeEqualFactors(expr.engine, [quadratic]);

    // Exact modular factoring also finds nonlinear irreducible factors with
    // no rational roots. Symbolic coefficients retain the expression methods.
    // It returns null when the work budget runs out, and the rational-root
    // step below then recovers the linear factors it can.
    const rationalFactors = factorRationalExpression(expr, variable);
    if (rationalFactors !== null) return rationalFactors;

    // Try rational root factoring (degree 3+)
    if (useRationalRoots) {
      const rationalRoot = factorByRationalRoots(expr, variable);
      if (rationalRoot !== null) return rationalRoot;
    }
  }

  if (useSquareFree) {
    const squareFree = factorBySquareFree(expr);
    if (squareFree !== null) return squareFree;
  }

  // Fall back to existing factor function (GCD-based)
  return factor(expr);
}

/**
 * Factor a sum that is a polynomial with rational coefficients in two or
 * more unknowns by its square-free factorization
 * (`squareFreeFactorization()`), then split each square-free factor in two
 * or more unknowns into irreducible factors with `splitByKronecker()`, and
 * factor each factor with `factorPolynomial()`: x²y + 2xy + x + 2 →
 * (x + 2)(xy + 1), x² + 2xy + y² + 3x + 3y + 2 → (x + y + 1)(x + y + 2). A
 * factor in one unknown is factored fully. A square-free factor that
 * `splitByKronecker()` gives up on stays as one factor.
 * `null` when `expr` is not such a polynomial, or when it stays one
 * square-free factor (irreducible, or over the limits of
 * `splitByKronecker()`). Each factor is factored without this step, because
 * it is square-free and its content in each unknown is 1.
 */
function factorBySquareFree(expr: Expression): Expression | null {
  if (!isFunction(expr, 'Add')) return null;
  const vars = [...expr.unknowns].sort();
  if (vars.length < 2) return null;
  const read = mpolyAndDenominatorFromExpanded(expand(expr), vars);
  if (read === null) return null;
  const result = squareFreeFactorization(read.poly);
  if (result === null) return null;

  const ce = expr.engine;
  let numerator = result.unit;
  let denominator = read.denominator;
  const split: [MPoly, number][] = [];
  const budget = { operations: KRONECKER_MAX_OPERATIONS };
  for (const [f, k] of result.factors) {
    const kronecker = splitByKronecker(ce, f, budget);
    if (kronecker === null) {
      split.push([f, k]);
      continue;
    }
    numerator *= kronecker.coefficient[0] ** BigInt(k);
    denominator *= kronecker.coefficient[1] ** BigInt(k);
    for (const g of kronecker.factors) split.push([g, k]);
  }
  if (split.length === 1 && split[0][1] === 1) return null;

  const factors: Expression[] = [ce.number([numerator, denominator])];
  for (const [f, k] of split) {
    const factored = factorPolynomialWith(
      mpolyToBoxed(ce, f),
      undefined,
      true,
      false
    );
    const parts = isFunction(factored, 'Multiply') ? factored.ops : [factored];
    for (const part of parts)
      factors.push(k === 1 ? part : ce.function('Power', [part, ce.number(k)]));
  }
  return mergeEqualFactors(ce, factors);
}

/**
 * The limits of `splitByKronecker()`: the degree of the polynomial in one
 * unknown that the Kronecker substitution makes, and the number of
 * arithmetic steps, shared by all the square-free factors of one
 * `factorBySquareFree()` call. A square-free factor that exceeds them is not
 * split. The expanded form of (x⁴y³z² + x + y + z)(x³ + y⁴z³ + 2), a
 * substitution of degree 383, needs between 30 and 35 million steps (about
 * 0.4 s).
 *
 * The step limit bounds one call of `factorBySquareFree()`, not a `Factor`
 * or a `simplify()` of a larger expression: `factorPolynomial()` can reach
 * `factorBySquareFree()` several times (`refactorProductFactors()`,
 * `factorExpression()`, `partialFraction()`), and each call has its own
 * budget.
 */
const KRONECKER_MAX_DEGREE = 512;
const KRONECKER_MAX_OPERATIONS = 40_000_000;

/**
 * Split a square-free polynomial `f` in two or more unknowns into its
 * irreducible factors over Q with `factorSparseRationalPolynomial()`
 * (Kronecker substitution, each candidate factor certified by trial
 * division). Gives the coefficient as `[numerator, denominator]` and the
 * primitive factors, each with multiplicity 1. `null` when `f` has fewer than
 * two unknowns, when it is irreducible, or when the work exceeds the limits
 * above. `budget.operations` is the number of steps left, and the steps
 * spent are taken from it. The work stops at the deadline of the evaluation,
 * as `factorRationalExpression()` does.
 */
function splitByKronecker(
  ce: Expression['engine'],
  f: MPoly,
  budget: { operations: number }
): { coefficient: [bigint, bigint]; factors: MPoly[] } | null {
  const used = f.vars.filter((_, i) => f.degreeIn(i) > 0).length;
  if (used < 2 || budget.operations <= 0) return null;
  const result = factorSparseRationalPolynomial(
    {
      variables: f.vars,
      terms: [...f.terms].map(([key, c]) => ({
        exponents: MPoly.exp(key),
        coefficient: rationalCoefficient(c),
      })),
    },
    {
      maxDegree: KRONECKER_MAX_DEGREE,
      maxOperations: budget.operations,
      check: () => checkDeadlineEvery(ce._deadlineFrame, 0x3ff),
    }
  );
  budget.operations -= result.operations;
  if (result.status !== 'complete') return null;
  const factors: MPoly[] = [];
  for (const { polynomial, multiplicity } of result.factors) {
    const g = new MPoly(f.vars);
    for (const t of polynomial.terms) {
      // The factors are primitive polynomials with integer coefficients
      if (t.coefficient.denominator !== 1n) return null;
      g.terms.set(MPoly.key([...t.exponents]), t.coefficient.numerator);
    }
    for (let i = 0; i < multiplicity; i++) factors.push(g);
  }
  if (factors.length < 2) return null;
  return {
    coefficient: [result.coefficient.numerator, result.coefficient.denominator],
    factors,
  };
}

/**
 * Factor each operand of a product, or the base of a power, and merge equal
 * factors with `mergeEqualFactors()`. The callers are `factorPolynomial()`
 * for an input that is already a product or a power, and the
 * perfect-square and difference-of-squares steps, whose result can factor
 * further (x⁶−1 → (x³−1)(x³+1) → (x−1)(x²+x+1)(x+1)(x²−x+1)). A `Power`
 * whose exponent is not an exact positive integer, and any input that is not
 * a `Multiply` or a `Power`, is returned unchanged. The recursion ends,
 * because each call factors expressions of lower degree.
 */
function refactorProductFactors(
  product: Expression,
  variable: string | undefined
): Expression {
  const ce = product.engine;

  // Power: factor the base, then distribute a positive-integer exponent over
  // the factored base so each prime factor carries the multiplicity —
  // (x²+x)² → x²·(x+1)², while an irreducible base such as (x²+1)² is left
  // intact. collectFactors/partial fractions need irreducible factors, not
  // (f·g)^n.
  if (isFunction(product, 'Power')) {
    const exp = asExactSmallInteger(product.op2);
    if (exp === null || exp <= 0) return product;
    const factoredBase = factorPolynomial(product.op1, variable);
    if (factoredBase.isSame(product.op1)) return product; // base irreducible
    const baseFactors = isFunction(factoredBase, 'Multiply')
      ? factoredBase.ops
      : [factoredBase];
    return mergeEqualFactors(
      ce,
      baseFactors.map((f) => ce.function('Power', [f.json, product.op2.json]))
    );
  }

  if (!isFunction(product, 'Multiply')) return product;
  return mergeEqualFactors(
    ce,
    product.ops.map((f) => factorPolynomial(f, variable))
  );
}

/**
 * Build the product of `factors` with equal factors merged into one power:
 * [(x−1)(x+1), x+1] → (x−1)(x+1)². Factoring the operands of a product one
 * at a time can return the same irreducible factor from two operands, and
 * the canonical `Multiply` does not combine two equal sums, so without this
 * step `Factor((x²−1)(x+1))` would give (x−1)(x+1)(x+1).
 *
 * A nested `Multiply` operand is flattened, and `Negate(f)` counts as the
 * factors −1 and `f`. A factor `Power(b, n)` with an exact positive integer
 * `n` counts as `n` copies of `b`. Two bases merge only when `isSame()` is
 * true, so (x−1) and (1−x) stay separate. Number literals are kept as they
 * are; the canonical `Multiply` folds them.
 *
 * A matrix product does not commute: with `A` and `B` matrices, A·B·A is not
 * A²·B. So when two or more factors are, or can be, matrices (the same test
 * as `sortProductOperands()` in `order.ts`), those factors are not merged
 * and keep their written order, after the other factors. When a host has
 * declared `Multiply` not commutative
 * (`ce.declare('Multiply', { commutative: false }, { extend: true })`),
 * nothing is merged and the factors keep their order.
 *
 * A factor that is not pure, such as 1 + Random(), is not merged either:
 * (1 + Random())² would take one random value where the product of two
 * factors takes two.
 */
function mergeEqualFactors(
  ce: Expression['engine'],
  factors: readonly Expression[]
): Expression {
  if (mayHaveOrderedArithmetic(ce)) {
    const def = ce.lookupDefinition('Multiply');
    if (def && isOperatorDef(def) && !def.operator.commutative)
      return factors.length === 1
        ? factors[0]
        : ce.function(
            'Multiply',
            factors.map((f) => f.json)
          );
  }

  const flat: Expression[] = [];
  const numbers: Expression[] = [];
  const flatten = (f: Expression) => {
    if (isFunction(f, 'Multiply') && !isSpreadArithmetic(f))
      for (const op of f.ops) flatten(op);
    else if (isFunction(f, 'Negate')) {
      numbers.push(ce.NegativeOne);
      flatten(f.op1);
    } else if (isNumber(f)) numbers.push(f);
    else flat.push(f);
  };
  for (const f of factors) flatten(f);

  const isTensor = flat.map(isTensorProductOperand);
  if (isTensor.some(Boolean))
    for (let i = 0; i < flat.length; i++)
      if (!isTensor[i]) isTensor[i] = mayBeTensorProductOperand(flat[i]);
  const keepOrder = isTensor.filter(Boolean).length >= 2;

  const merged: { base: Expression; exp: number }[] = [];
  const others: Expression[] = [];
  const inOrder: Expression[] = [];
  flat.forEach((f, i) => {
    if (keepOrder && isTensor[i]) {
      inOrder.push(f);
      return;
    }
    if (!isMergeable(f)) {
      others.push(f);
      return;
    }
    let base = f;
    let exp = 1;
    if (isFunction(f, 'Power')) {
      const n = asExactSmallInteger(f.op2);
      if (n === null || n <= 0) {
        others.push(f);
        return;
      }
      base = f.op1;
      exp = n;
    }
    const entry = merged.find((m) => m.base.isSame(base));
    if (entry) entry.exp += exp;
    else merged.push({ base, exp });
  });

  const ops = [
    ...numbers,
    ...others,
    ...merged.map(({ base, exp }) =>
      exp === 1 ? base : ce.function('Power', [base.json, exp])
    ),
    ...inOrder,
  ];
  if (ops.length === 0) return ce.One;
  if (ops.length === 1) return ops[0];
  return ce.function(
    'Multiply',
    ops.map((f) => f.json)
  );
}

/**
 * Pull a common monomial factor xᵏ out of a polynomial: x³+x² → x²·(x+1),
 * 3x⁴+2x³ → x³·(3x+2). The cofactor is recursively factored. Returns null
 * when the constant term is nonzero (no monomial content) or the input is not
 * a polynomial in `variable`.
 */
function extractMonomialContent(
  expr: Expression,
  variable: string
): Expression | null {
  const coeffs = getPolynomialCoefficients(expr, variable);
  if (!coeffs || coeffs.length === 0) return null;

  // Lowest index with a nonzero coefficient = the shared power of x.
  let k = 0;
  while (k < coeffs.length && coeffs[k].isSame(0)) k += 1;
  if (k <= 0 || k >= coeffs.length) return null; // no monomial content / zero poly

  const ce = expr.engine;
  const cofactor = fromCoefficients(coeffs.slice(k), variable);
  const factoredCofactor = factorPolynomial(cofactor, variable);
  return ce.function('Multiply', [
    ce.function('Power', [ce.symbol(variable).json, ce.number(k).json]),
    factoredCofactor,
  ]);
}

/**
 * A term of a sum, read as a product: the number factors, and each other
 * factor as a base with an integer exponent. `x²·y/3` gives the numbers
 * `[1/3]` and the powers `[x², y¹]`. A factor that is not a number, a
 * product, a negation, a quotient or an integer power is a base with the
 * exponent 1 (`sin(t)`, `(a + b)`).
 *
 * `null` when a factor cannot be moved out of the term: a factor that is not
 * pure (`Random()`: two occurrences are two values), or a factor that is or
 * can be a matrix (a matrix product does not commute). The result is `null`
 * too for a term with a quotient by the number 0 (`a/(b/0)`): the canonical
 * forms keep such a quotient as it is, because its value is `0/0` or a pole
 * depending on `b`, and splitting it would read `0` as a factor of the term
 * (`a·0/b`) and remove the term.
 */
function termAsPowers(term: Expression): {
  numbers: Expression[];
  powers: { base: Expression; exp: number }[];
} | null {
  const ce = term.engine;
  const numbers: Expression[] = [];
  const powers: { base: Expression; exp: number }[] = [];
  const visit = (f: Expression, sign: 1 | -1): boolean => {
    if (isNumber(f)) {
      numbers.push(sign === 1 ? f : ce.function('Divide', [ce.One, f]));
      return true;
    }
    if (isFunction(f, 'Negate')) {
      numbers.push(ce.NegativeOne);
      return visit(f.op1, sign);
    }
    if (isFunction(f, 'Multiply') && !isSpreadArithmetic(f))
      return f.ops.every((op) => visit(op, sign));
    if (isFunction(f, 'Divide')) {
      if (isNumber(f.op2) && f.op2.isSame(0)) return false;
      return visit(f.op1, sign) && visit(f.op2, sign === 1 ? -1 : 1);
    }
    let base = f;
    let exp = 1;
    if (isFunction(f, 'Power')) {
      const n = asExactSmallInteger(f.op2);
      if (n !== null && n !== 0 && !isNumber(f.op1)) {
        base = f.op1;
        exp = n;
      }
    }
    if (!isMergeable(base) || isTensorProductOperand(base)) return false;
    const entry = powers.find((p) => p.base.isSame(base));
    if (entry) entry.exp += sign * exp;
    else powers.push({ base, exp: sign * exp });
    return true;
  };
  return visit(term, 1) ? { numbers, powers } : null;
}

/**
 * Take out of a sum the factor that all its terms share, other than a
 * number: ax + ay → a·(x + y), a²b + ab² → ab·(a + b),
 * x·sin(t) + y·sin(t) → sin(t)·(x + y). Each base of the common factor has
 * the smallest exponent it has in the terms, and only a base with a positive
 * exponent in every term, or a negative exponent in every term, is taken
 * out: a/b + a²/b → (a/b)·(1 + a), but 1/a + 1/b has no common factor here
 * (combining it is the work of `Together`). The cofactor is factored again
 * with `factorPolynomial()`, which also takes out a numeric content:
 * 6x²y + 9xy² → 3xy·(2x + 3y).
 *
 * `null` when the input is not a sum, when the terms share no factor, when
 * the sum holds a residue class, or when a host has declared `Multiply` not
 * commutative.
 *
 * The product is built with `ce.function`, not `.mul()`: `.mul()` would
 * distribute the common factor over the cofactor again.
 *
 * IMPORTANT: Does not call .simplify() to avoid infinite recursion.
 */
function extractCommonFactor(expr: Expression): Expression | null {
  if (!isFunction(expr, 'Add')) return null;
  // See `factor()`: an expression with a residue class is not factored.
  if (holdsKindValue(expr)) return null;
  const ce = expr.engine;
  if (mayHaveOrderedArithmetic(ce)) {
    const def = ce.lookupDefinition('Multiply');
    if (def && isOperatorDef(def) && !def.operator.commutative) return null;
  }

  const terms: {
    numbers: Expression[];
    powers: { base: Expression; exp: number }[];
  }[] = [];
  for (const op of expr.ops) {
    const term = termAsPowers(op);
    if (term === null) return null;
    terms.push(term);
  }

  // A base is taken out when its exponent has the same sign in every term,
  // with the smallest exponent: a·x + a²·y → a·(x + a·y), and
  // b/a² + b/a → (b/a²)·(1 + a). So no cofactor has a negative exponent of
  // a base taken out.
  const common: { base: Expression; exp: number }[] = [];
  for (const { base, exp } of terms[0].powers) {
    let min = exp;
    for (const term of terms.slice(1)) {
      const e = term.powers.find((p) => p.base.isSame(base))?.exp ?? 0;
      if (Math.sign(e) !== Math.sign(exp)) {
        min = 0;
        break;
      }
      min = Math.min(min, e);
    }
    if (min !== 0) common.push({ base, exp: min });
  }
  if (common.length === 0) return null;

  // When the numeric coefficient of every term is negative, -1 is taken out
  // too: -a·x - a·y → -a·(x + y), not a·(-x - y). A number whose sign is not
  // known (a complex number) is not negative here.
  const isNegativeTerm = ({ numbers }: { numbers: Expression[] }) =>
    numbers.filter((n) => n.isNegative === true).length % 2 === 1;
  const negate = terms.every(isNegativeTerm);
  if (negate) for (const term of terms) term.numbers.push(ce.NegativeOne);

  const power = (base: Expression, exp: number): Expression =>
    exp === 1 ? base : ce.function('Power', [base, ce.number(exp)]);
  const product = (ops: Expression[]): Expression =>
    ops.length === 0
      ? ce.One
      : ops.length === 1
        ? ops[0]
        : ce.function('Multiply', ops);

  const cofactors = terms.map(({ numbers, powers }) =>
    product([
      ...numbers,
      ...powers.flatMap(({ base, exp }) => {
        const shared = common.find((c) => c.base.isSame(base))?.exp ?? 0;
        return exp === shared ? [] : [power(base, exp - shared)];
      }),
    ])
  );

  return mergeEqualFactors(ce, [
    ...(negate ? [ce.NegativeOne] : []),
    ...common.map(({ base, exp }) => power(base, exp)),
    factorPolynomial(add(...cofactors)),
  ]);
}

/**
 * Is `expr` a sum, a product, a quotient, a negation or an integer power,
 * the operators that `collectLikeTerms()` walks through? A sum or a product
 * with a spread argument (`Add(...xs)`) is not: it is one term or one factor.
 */
function isArithmeticNode(expr: Expression): boolean {
  if (!isFunction(expr) || isSpreadArithmetic(expr)) return false;
  const h = expr.operator;
  return (
    h === 'Add' ||
    h === 'Multiply' ||
    h === 'Divide' ||
    h === 'Negate' ||
    h === 'Power' ||
    h === 'Sqrt' ||
    h === 'Root'
  );
}

/**
 * Collect the like terms of each sum in `expr`, as the evaluation of `Add`
 * does: a + a → 2a, sin(t) + sin(t) → 2·sin(t), 1/a + 1/a → 2/a. The
 * canonical form of `Add` does not collect like terms, so the lazy
 * transformers (`Factor`, `Together`, `Cancel`) use this function to give
 * the same sums as `evaluate()`.
 *
 * Only the sums reached through the arithmetic operators (`Add`, `Multiply`,
 * `Divide`, `Negate`, `Power`, `Sqrt`, `Root`) are collected; the argument
 * of another function (`sin(t + t)`) is kept as it is. The operands are not
 * evaluated, and a symbol is not replaced by its value. A product of sums
 * is kept as a product: (a + b)(c + d) + (a + b)(c + d) → 2(a + b)(c + d).
 * As with `evaluate()`, a numeric multiple of a sum that has a like term in
 * the sum is expanded to collect it: a + b + 2(a + b) → 3a + 3b.
 *
 * A sum with an operand that is a collection (a list, a matrix) is kept as
 * it is: adding it would broadcast the other terms over its elements. An
 * expression with a residue class is kept as it is too (see `factor()`).
 *
 * IMPORTANT: Does not call .simplify() to avoid infinite recursion.
 */
export function collectLikeTerms(expr: Expression): Expression {
  if (!isArithmeticNode(expr) || !isFunction(expr)) return expr;
  if (holdsKindValue(expr)) return expr;
  const ops = expr.ops.map(collectLikeTerms);
  if (
    expr.operator === 'Add' &&
    !ops.some((op) => isTensorValue(op) || hasCollectionShape(op))
  ) {
    // A term with a known effect is kept apart: `Random() + Random()` is the
    // sum of two values, not `2·Random()`. `add()` merges two equal terms
    // without checking their effects. See `isMergeable()`.
    const mergeable = ops.map((op) => isMergeable(op));
    if (mergeable.every(Boolean)) return add(...ops);
    const pure = ops.filter((_, i) => mergeable[i]);
    if (pure.length < 2) return expr.engine.function('Add', ops);
    return expr.engine.function('Add', [
      add(...pure),
      ...ops.filter((_, i) => !mergeable[i]),
    ]);
  }
  if (ops.every((op, i) => op === expr.ops[i])) return expr;
  return expr.engine.function(expr.operator, ops);
}

/**
 * The subexpressions of `expr` that `factorExpression()` treats as
 * variables: each maximal subexpression that is not a number, a symbol, a
 * sum, a product, a quotient, a negation or an integer power, such as
 * `sin(t)`, `e^x` or `√x`. Each one is listed once (by `isSame()`).
 *
 * A subexpression is listed only when it is pure (two occurrences of
 * `Random()` are two values) and its type is not a collection (a matrix
 * does not commute in a product).
 */
function polynomialAtoms(expr: Expression, atoms: AtomTable): void {
  if (isNumber(expr) || isSymbol(expr) || !isFunction(expr)) return;
  const h = expr.operator;
  if (
    (h === 'Add' || h === 'Multiply' || h === 'Divide' || h === 'Negate') &&
    !isSpreadArithmetic(expr)
  ) {
    for (const op of expr.ops) polynomialAtoms(op, atoms);
    return;
  }
  if (h === 'Power' && asExactSmallInteger(expr.op2) !== null) {
    polynomialAtoms(expr.op1, atoms);
    return;
  }
  if (
    !isMergeable(expr) ||
    !expr.isValid ||
    expr.type.facts.collection !== false
  )
    return;
  if (atomIndex(atoms, expr) < 0) {
    const bucket = atoms.byHash.get(expr.hash);
    if (bucket) bucket.push(atoms.list.length);
    else atoms.byHash.set(expr.hash, [atoms.list.length]);
    atoms.list.push(expr);
  }
}

/**
 * The subexpressions found by `polynomialAtoms()`, in the order found. The
 * indexes of the subexpressions are also kept by their `hash`, so that the
 * search for a subexpression compares it with `isSame()` only to the ones
 * of the same hash: a search through the whole list at each node of a sum
 * of n terms takes a time in n².
 */
type AtomTable = { list: Expression[]; byHash: Map<number, number[]> };

/** The index of `expr` in `atoms`, or -1 when it is not there. */
function atomIndex(atoms: AtomTable, expr: Expression): number {
  const bucket = atoms.byHash.get(expr.hash);
  return bucket?.find((k) => atoms.list[k].isSame(expr)) ?? -1;
}

/**
 * Factor `expr` with no variable given: the `Factor` operator with one
 * argument.
 *
 * 1. The like terms of each sum are collected (`collectLikeTerms()`), so
 *    `sin(t) + sin(t)` gives `2·sin(t)`, as `evaluate()` does.
 * 2. The sum is factored by `factorPolynomial()`.
 * 3. When step 2 finds nothing, each non-polynomial subexpression
 *    (`polynomialAtoms()`: `sin(t)`, `e^x`) is replaced by a new symbol,
 *    the result is factored again, and the subexpressions are put back:
 *    x·sin(t) + y·sin(t) → (x + y)·sin(t), and
 *    sin(t)² + 5·sin(t) + 6 → (sin(t) + 2)(sin(t) + 3). Step 3 is not done
 *    first, so that a result step 2 already gives does not change
 *    (e^(2x) − 1 is not a polynomial in the symbol that stands for e^(2x)).
 *    When step 2 gives a product, step 3 is done on each factor of the
 *    product that is a sum, and equal factors are merged:
 *    2·sin(t)² + 10·sin(t) + 12 → 2·(sin(t) + 2)(sin(t) + 3). Step 3 does
 *    not call this function again, so the recursion ends.
 *
 * IMPORTANT: Does not call .simplify() to avoid infinite recursion.
 */
export function factorExpression(expr: Expression): Expression {
  const collected = collectLikeTerms(expr);
  const factored = factorPolynomial(collected);
  // See `factor()`: an expression with a residue class is not factored, and
  // a class must not become a symbol that the factoring can cancel.
  if (holdsKindValue(collected)) return factored;
  if (factored.isSame(collected)) return factorWithAtoms(collected) ?? factored;
  if (!isFunction(factored, 'Multiply')) return factored;
  let changed = false;
  const factors = factored.ops.map((f) => {
    if (!isFunction(f, 'Add')) return f;
    const result = factorWithAtoms(f);
    if (result === null) return f;
    changed = true;
    return result;
  });
  return changed ? mergeEqualFactors(expr.engine, factors) : factored;
}

/**
 * Step 3 of `factorExpression()`: replace each non-polynomial subexpression
 * of `expr` (`polynomialAtoms()`) by a new symbol, factor the result with
 * `factorPolynomial()`, and put the subexpressions back. `null` when `expr`
 * has no such subexpression or the factoring finds nothing.
 *
 * The new symbols are declared in a scope that is discarded afterwards, so
 * that a value or a type of the same name in the current scope does not
 * apply to them, and each name is one that `expr` does not use.
 *
 * IMPORTANT: Does not call .simplify() to avoid infinite recursion.
 */
function factorWithAtoms(expr: Expression): Expression | null {
  const atoms: AtomTable = { list: [], byHash: new Map() };
  polynomialAtoms(expr, atoms);
  if (atoms.list.length === 0) return null;

  const ce = expr.engine;
  const names: string[] = [];
  for (let i = 1; names.length < atoms.list.length; i++) {
    const name = `FactorAtom${i}`;
    if (!expr.has(name)) names.push(name);
  }

  ce.pushScope();
  try {
    for (const name of names) ce.declare(name, 'unknown');
    const symbols = names.map((name) => ce.symbol(name));

    const substitute = (node: Expression): Expression => {
      const k = atomIndex(atoms, node);
      if (k >= 0) return symbols[k];
      if (!isFunction(node)) return node;
      const ops = node.ops.map(substitute);
      if (ops.every((op, i) => op === node.ops[i])) return node;
      return ce.function(node.operator, ops);
    };
    const restore = (node: Expression): Expression => {
      if (isSymbol(node)) {
        const k = names.indexOf(node.symbol);
        return k >= 0 ? atoms.list[k] : node;
      }
      if (!isFunction(node)) return node;
      const ops = node.ops.map(restore);
      if (ops.every((op, i) => op === node.ops[i])) return node;
      return ce.function(node.operator, ops);
    };

    const polynomial = substitute(expr);
    const result = factorPolynomial(polynomial);
    if (result.isSame(polynomial)) return null;
    const restored = restore(result);
    // Every new symbol must be gone: a symbol left in the result would
    // belong to the discarded scope.
    if (names.some((name) => restored.has(name))) return null;
    return restored;
  } finally {
    ce.popScope();
  }
}

/**
 * The `factor()` memo of the engine, `ce._factorMemo`, for the `any` axis
 * `anyVersion`: the memo in place when it was made under that value of the
 * axis, otherwise a new empty one.
 *
 * Why this memo exists: `factor()` and `Expression.toNumericValue()` are
 * mutually recursive — `toNumericValue()` of a sum factors it, and `factor()`
 * of a sum reads `toNumericValue()` of every term — so factoring a nested
 * quotient walks the expression as a TREE. The engine does not share
 * structure between the nodes it builds: `toNumericValue()`'s `Divide` branch,
 * `together()` and `Product.asRationalExpression()` each build a fresh node
 * for a sub-quotient they have already seen, so the same sub-quotient is
 * factored again at every place it occurs, and the number of factorizations
 * grows exponentially with the nesting depth. Measured 2026-09-22 on the
 * witness of `test/compute-engine/symbolic/polynomial/factor-nested-quotients.test.ts`, the
 * function `√(x+√(x+√(x+√(x+x))))`: its second derivative factored 20,678
 * expressions where 51 are distinct, and its third 1,166,395 where 1,091 are.
 *
 * Keyed by DIGEST rather than by node identity for exactly that reason: the
 * repeated sub-quotients are equal structures held in different objects, so a
 * memo on the node itself misses most of them.
 *
 * The memo is per engine (digests are comparable across engines, definitions
 * are not) and holds at most `MAX_FACTOR_MEMO_ENTRIES` answers.
 *
 * An entry keeps `input` so that a lookup which lands on a digest can
 * confirm the expression is really the one that was factored: two symbols of
 * the same name digest alike whatever they are bound to (that is the
 * documented `digest` contract), while `isSame()` compares the binding. A
 * shadowed name — the index of a `Sum` and an outer symbol of the same name,
 * both live at once — is therefore told apart here and not served the other
 * one's answer.
 *
 * The `generation` of an entry is `ce._cacheGeneration()` at the time of the
 * computation. `factor()` reads facts about its operands (`isPositive`,
 * `isInfinity`, `isNonNegative`, through `toNumericValue()` and `Product`),
 * and those answers move when an assumption is made or withdrawn, so an
 * entry made under one generation must not be served under another.
 *
 * The whole memo is dropped at each advance of the `any` axis (the
 * `EngineConfigurationLifecycle` hook that the engine installs, which also
 * runs at the deferred `inference-settled` advance), and it is not used
 * when its
 * `anyVersion` is not the current one. No entry is lost that a later call
 * could read: a generation is made from the axis, or from a shield key that
 * is minted again when the axis moves, so no generation after a move equals
 * one before it. The drop is what releases a popped scope: an entry holds
 * its expressions, an expression holds the scope of its free names, and a pop
 * that undoes a declaration or a value moves the axis
 * (`discardEvalContext()`, `engine-scope.ts`).
 */
function factorMemo(
  ce: Expression['engine'],
  anyVersion: number
): NonNullable<Expression['engine']['_factorMemo']> {
  let memo = ce._factorMemo;
  if (memo === undefined || memo.anyVersion !== anyVersion) {
    memo = { anyVersion, entries: new Map() };
    ce._factorMemo = memo;
  }
  return memo;
}

/**
 * How many answers one engine's `factor()` memo holds before it is emptied
 * and refilled. The memo lives for the engine's lifetime, so without a bound
 * it would grow with every distinct expression the engine ever factors.
 * Emptying the whole map, rather than evicting the oldest entry, keeps a hit
 * at one map read — the same treatment, and for the same reason, as the
 * function-application memo (`MAX_APPLICATION_MEMO_RESULTS` in
 * `function-utils.ts`).
 */
export const MAX_FACTOR_MEMO_ENTRIES = 4096;

/**
 * How many expressions this process has actually factored — the calls that
 * the memo did not answer. Monotonic for the lifetime of the process, so a
 * test reads it before and after a computation and asserts on the
 * difference. It is a count of WORK, which is what the nested-quotient
 * guard in `test/compute-engine/symbolic/polynomial/factor-nested-quotients.test.ts` pins:
 * an assertion on elapsed time would measure the machine instead.
 */
let _factorMisses = 0;

/** See {@link _factorMisses}. */
export function factorComputationCount(): number {
  return _factorMisses;
}

/**
 * Return an expression factored as a product.
 * - 2x + 4 -> 2(x + 2)
 * - 2x < 4 -> x < 2
 * - (2x) * (2y) -> 4xy
 *
 * Memoized per engine — see {@link factorMemo}.
 */
export function factor(expr: Expression): Expression {
  const ce = expr.engine;
  // An expression with a residue class is not factored: the cancellations
  // of a factorization do not know the ring of the class
  // (`(c·x)/(c·y)` is not `x/y` when `c` has no inverse). A closed
  // expression is folded by the residue rules instead
  // (`residueFoldOrKeep()`).
  if (holdsKindValue(expr)) return residueFoldOrKeep(expr);
  // The digest is read first: reading it is also what marks a node that sits
  // above a mutable object as volatile.
  const key = expr.digest;

  // An expression with a mutable object below it is not memoized. Its digest
  // is a snapshot of the object's contents rather than a key of the
  // expression, and an entry holding it would keep the object alive for as
  // long as the entry lives (the same rule `cachedValue()` applies to its
  // payloads in `cache.ts`).
  if (hasVolatileDigest(expr) || cacheOff('factor')) {
    _factorMisses += 1;
    return factorUncached(expr);
  }

  const generation = ce._cacheGeneration();
  const anyVersion = ce._anyVersion;
  const entry = factorMemo(ce, anyVersion).entries.get(key);
  if (
    entry !== undefined &&
    entry.generation === generation &&
    entry.input.isSame(expr)
  )
    return entry.output;

  _factorMisses += 1;
  const guard = beginStoreGuard();
  const result = factorUncached(expr);

  // The settled-only gate. Factoring reads facts about its operands
  // (`isPositive`, `isNonNegative`), and a symbol whose binding is recursive
  // answers such a question fail-closed while the query that would settle it
  // is still on the stack. That answer is provisional — the same query run
  // outside the window can legitimately answer something else — so a result
  // built on one is returned but not stored. The lazy-value memo in
  // `boxed-function.ts` refuses to freeze such a result for the same reason,
  // and so does every provisional answer of `store-guard.ts`.
  //
  // Host code is accepted. Factoring finds a candidate root with `.N()`,
  // which can run host code, but keeps a factor only after an exact
  // polynomial division confirms it, so the stored factorization does not
  // depend on a value that the host code returned.
  if (!guard.movedOnly('host')) return result;

  // An answer made while the `any` axis moved is not stored: its generation
  // is no longer the current one, so no later call reads it.
  if (ce._anyVersion !== anyVersion) return result;

  const entries = factorMemo(ce, anyVersion).entries;
  if (entries.size >= MAX_FACTOR_MEMO_ENTRIES) entries.clear();
  entries.set(key, { generation, input: expr, output: result });
  return result;
}

/** The body of {@link factor}, without the memo. */
function factorUncached(expr: Expression): Expression {
  const h = expr.operator;
  if (isFunction(expr) && isRelationalOperator(h)) {
    // A chain of three or more operands (`x < z < y`) is not factored: the
    // code below reads only the first two operands, and the result dropped
    // the others (`Less(x, z, y)` became `Less(x, z)`).
    if (expr.nops !== 2) return expr;
    let lhs = Product.from(expr.op1);
    let rhs = Product.from(expr.op2);
    const [coef, common] = commonTerms(lhs, rhs);

    // When both sides are 0, the common coefficient is 0, and a division by
    // it would make both sides NaN: `0 = 0` would become `NaN = NaN`, which
    // is false. Such a relation has no factor to remove.
    if (coef.isZero) return expr;

    let flip = coef.sgn() === -1;

    if (!coef.isOne) {
      lhs.div(coef);
      rhs.div(coef);
    }

    if (!common.isSame(1)) {
      // We have some symbolic factor in common ("x", etc...)
      if (common.isPositive) {
        lhs.div(common);
        rhs.div(common);
      } else if (common.isNegative) {
        lhs.div(common.neg());
        rhs.div(common.neg());
        flip = !flip;
      }
    }

    if (flip) [lhs, rhs] = [rhs, lhs];

    return expr.engine.function(h, [lhs.asExpression(), rhs.asExpression()]);
  }

  if (isFunction(expr, 'Negate')) return negateTerm(factor(expr.op1));

  // The operands of a sum or a product with a spread argument are not known.
  if (isSpreadArithmetic(expr)) return expr;

  if (isFunction(expr, 'Add')) {
    const ce = expr.engine;
    let common: NumericValue | undefined = undefined;

    // Calculate the GCD of all coefficients
    const terms: { coeff: NumericValue; term: Expression }[] = [];
    for (const op of expr.ops) {
      const [coeff, term] = op.toNumericValue();
      // GCD-based content extraction is only defined for real (rational)
      // coefficients. A complex coefficient — e.g. the `i` in `1 + i` — has no
      // meaningful gcd: `gcd` returns NaN, which would poison `common` and make
      // factor() return NaN (destroying a Gaussian integer at boxing time).
      // Leave such sums unfactored.
      if (coeff.isComplex) return expr;
      common = common ? common.gcd(coeff) : coeff;
      if (!coeff.isZero) terms.push({ coeff, term });
    }

    // Every coefficient was zero (possible with non-canonical input,
    // e.g. synthetic `0·u + 0·v` sums): the sum is zero, and add() below
    // cannot be called with no terms.
    if (terms.length === 0) return ce.Zero;

    if (!common || common.isOne) return expr;

    const newTerms = terms.map(({ coeff, term }) =>
      mul(term, ce.expr(coeff.div(common, ce.precision)))
    );

    // Build the factored product WITHOUT the expanding `mul()` helper:
    // `mul(k, sum)` distributes `k` back over the sum (expandProduct),
    // re-expanding `2(x+2)` into `2x+4` and undoing the factoring. A
    // canonical Multiply node preserves the factored form.
    return ce.function('Multiply', [ce.number(common), add(...newTerms)]);
  }

  return Product.from(together(expr)).asExpression();
}

// ==================== PARTIAL FRACTION DECOMPOSITION ====================

/** Information about a factor of the denominator */
interface FactorInfo {
  factor: Expression;
  multiplicity: number;
  degree: number;
}

/**
 * Walk a Multiply/Power tree and collect factors that contain the variable.
 * Numeric constants are ignored since they don't contribute variable-containing factors.
 * Identical factors (by .isSame()) are merged with accumulated multiplicities.
 */
function collectFactors(expr: Expression, variable: string): FactorInfo[] {
  const rawFactors: FactorInfo[] = [];
  collectFactorsRaw(expr, variable, rawFactors);

  // Merge identical factors
  const merged: FactorInfo[] = [];
  for (const f of rawFactors) {
    let found = false;
    for (const m of merged) {
      if (m.factor.isSame(f.factor)) {
        m.multiplicity += f.multiplicity;
        found = true;
        break;
      }
    }
    if (!found) merged.push({ ...f });
  }

  return merged;
}

/** Recursively collect raw factors without merging */
function collectFactorsRaw(
  expr: Expression,
  variable: string,
  result: FactorInfo[]
): void {
  if (isFunction(expr, 'Multiply')) {
    for (const op of expr.ops) {
      collectFactorsRaw(op, variable, result);
    }
    return;
  }

  // −(x−1)²(x+2) has the factors of (x−1)²(x+2); the sign is a constant, and
  // constants are not collected. Without this, the whole negated product
  // counts as one factor and the decomposition fails.
  if (isFunction(expr, 'Negate')) {
    collectFactorsRaw(expr.op1, variable, result);
    return;
  }

  if (isFunction(expr, 'Power')) {
    const base = expr.op1;
    const exp = asExactSmallInteger(expr.op2);
    if (exp !== null && exp > 0 && base.has(variable)) {
      const deg = polynomialDegree(base, variable);
      result.push({ factor: base, multiplicity: exp, degree: deg });
      return;
    }
    // If the base doesn't contain the variable or exponent is not a positive integer,
    // treat as a numeric constant
    if (!expr.has(variable)) return;
    // Non-integer exponent with variable — shouldn't happen for polynomials
    const deg = polynomialDegree(expr, variable);
    result.push({ factor: expr, multiplicity: 1, degree: deg });
    return;
  }

  // Plain expression
  if (!expr.has(variable)) return; // Numeric constant
  if (isNumber(expr)) return;

  const deg = polynomialDegree(expr, variable);
  result.push({ factor: expr, multiplicity: 1, degree: deg });
}

/**
 * Solve a linear system by fraction-free Gaussian elimination in EXACT integer
 * arithmetic (`bigint`). The matrix is an augmented matrix [A|b] with
 * dimensions rows × (numVars+1) and safe-integer entries. Returns reduced
 * [numerator, denominator] `bigint` pairs per unknown, or null if inconsistent.
 *
 * `bigint` avoids the ~2⁵³ overflow of native-number elimination: the
 * fraction-free updates grow entries multiplicatively, so even a moderate
 * partial-fraction system (e.g. a degree-8 denominator) reaches values past
 * the safe-integer limit — which previously produced silently wrong
 * decompositions whose coefficients only *looked* right.
 */
function solveLinearSystem(
  matrix: number[][],
  numVars: number
): [bigint, bigint][] | null {
  const rows = matrix.length;
  const cols = numVars + 1; // augmented

  // Clone into bigint to avoid mutation and overflow.
  const m: bigint[][] = matrix.map((row) => row.map((v) => BigInt(v)));

  const pivotRow: number[] = new Array(numVars).fill(-1);

  // Forward elimination
  let currentRow = 0;
  for (let col = 0; col < numVars && currentRow < rows; col++) {
    // Find pivot: largest absolute value in this column (keeps growth down).
    let maxVal = 0n;
    let maxRow = -1;
    for (let row = currentRow; row < rows; row++) {
      const absVal = m[row][col] < 0n ? -m[row][col] : m[row][col];
      if (absVal > maxVal) {
        maxVal = absVal;
        maxRow = row;
      }
    }

    if (maxVal === 0n) continue; // Skip zero column

    // Swap rows
    if (maxRow !== currentRow) {
      [m[currentRow], m[maxRow]] = [m[maxRow], m[currentRow]];
    }

    pivotRow[col] = currentRow;

    // Eliminate in all other rows
    const pivotVal = m[currentRow][col];
    for (let row = 0; row < rows; row++) {
      if (row === currentRow) continue;
      const factor = m[row][col];
      if (factor === 0n) continue;

      for (let j = 0; j < cols; j++) {
        m[row][j] = m[row][j] * pivotVal - factor * m[currentRow][j];
      }
    }

    currentRow++;
  }

  // Consistency check: after elimination, a row whose coefficient entries are
  // all zero but whose RHS is nonzero encodes 0 = c ≠ 0 — the system has no
  // solution. Without this the back-substitution below silently ignores such
  // rows and returns a spurious (often all-zero) "solution", which made
  // partialFraction collapse e.g. 1/(x·(x²+x)) to 0 (the factors x and x²+x
  // share the root 0, so the irreducible-factor template is inconsistent).
  for (let row = 0; row < rows; row++) {
    let allZero = true;
    for (let col = 0; col < numVars; col++) {
      if (m[row][col] !== 0n) {
        allZero = false;
        break;
      }
    }
    if (allZero && m[row][cols - 1] !== 0n) return null; // inconsistent
  }

  // Back substitution: extract solutions as reduced [numerator, denominator]
  const solution: [bigint, bigint][] = new Array(numVars);
  for (let col = 0; col < numVars; col++) {
    const pr = pivotRow[col];
    if (pr === -1) {
      // Free variable — set to 0
      solution[col] = [0n, 1n];
      continue;
    }

    let num = m[pr][cols - 1];
    let den = m[pr][col];
    if (den === 0n) return null; // Inconsistent

    // Normalize sign onto the numerator and reduce the fraction
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    const g = gcd(num < 0n ? -num : num, den);
    solution[col] = [num / g, den / g];
  }

  return solution;
}

/** GCD of two non-negative bigints (1 for gcd(0, 0), to avoid /0). */
function gcd(a: bigint, b: bigint): bigint {
  while (b) {
    [a, b] = [b, a % b];
  }
  return a || 1n;
}

/**
 * Decompose a rational expression into partial fractions.
 *
 * Given P(x)/Q(x), produces a sum of simpler fractions:
 *   polynomial_part + A₁/(factor₁) + A₂/(factor₁²) + ... + (Bx+C)/(quadratic) + ...
 *
 * Algorithm:
 * 1. If not a Divide or not polynomial, return unchanged.
 * 2. If improper (deg(numer) >= deg(denom)), perform polynomial division.
 * 3. Factor the denominator.
 * 4. Collect factors with multiplicities.
 * 5. Set up a linear system for the unknown coefficients.
 * 6. Solve via Gaussian elimination with integer arithmetic.
 * 7. Reconstruct the partial fraction sum.
 *
 * IMPORTANT: Does not call .simplify() to avoid infinite recursion
 * when called from the simplification pipeline.
 */
export function partialFraction(
  expr: Expression,
  variable: string
): Expression {
  const ce = expr.engine;

  // Step 1: Must be a Divide expression
  if (!isFunction(expr, 'Divide')) return expr;

  const numer = expr.op1;
  const denom = expr.op2;

  // Both must be polynomials in the variable
  const numerDeg = polynomialDegree(numer, variable);
  const denomDeg = polynomialDegree(denom, variable);
  if (numerDeg < 0 || denomDeg < 0) return expr;
  if (denomDeg === 0) return expr; // Denominator is a constant

  // A quotient by a matrix is element-wise, and a power of a matrix is the
  // matrix power: `Y^3/Y^2` with `Y: any` is not `Y`.
  if (typeMayHoldMatrix(denom)) return expr;

  // Step 2: If improper fraction, do polynomial division
  let quotient: Expression | null = null;
  let remainder: Expression;

  if (numerDeg >= denomDeg) {
    const divResult = polynomialDivide(numer, denom, variable);
    if (!divResult) return expr;
    quotient = divResult[0];
    remainder = divResult[1];

    // Step 3: If remainder is zero, just return the quotient
    const remCoeffs = getPolynomialCoefficients(remainder, variable);
    if (remCoeffs && remCoeffs.every((c) => c.isSame(0))) {
      return quotient;
    }
  } else {
    remainder = numer;
  }

  // Step 4: Factor the denominator
  const factoredDenom = factorPolynomial(denom, variable);

  // Step 5: Collect factors with multiplicities
  const factors = collectFactors(factoredDenom, variable);

  // If no variable-containing factors found, return unchanged
  if (factors.length === 0) return expr;

  // If there's only one factor with multiplicity 1, it's already irreducible
  if (factors.length === 1 && factors[0].multiplicity === 1) {
    // Already irreducible — can't decompose further
    if (quotient) return quotient.add(remainder.div(denom));
    return expr;
  }

  // Check that all factor degrees are <= 2
  for (const f of factors) {
    if (f.degree > 2 || f.degree < 0) return expr;
  }

  // Verify that the sum of degree*multiplicity equals denomDeg
  let totalFactorDeg = 0;
  for (const f of factors) {
    totalFactorDeg += f.degree * f.multiplicity;
  }
  if (totalFactorDeg !== denomDeg) return expr;

  // Step 6: Set up template terms and the linear system
  // For each factor with multiplicity m:
  //   Linear (degree 1): A_k / factor^k for k=1..m
  //   Quadratic (degree 2): (A_k*x + B_k) / factor^k for k=1..m
  interface TemplateTerm {
    isLinear: boolean; // true if factor is linear (degree 1)
    factor: Expression;
    power: number; // k in factor^k
    unknownIndex: number; // index of A (and B for quadratic is unknownIndex+1)
  }

  const templateTerms: TemplateTerm[] = [];
  let unknownCount = 0;

  for (const f of factors) {
    for (let k = 1; k <= f.multiplicity; k++) {
      if (f.degree === 1) {
        templateTerms.push({
          isLinear: true,
          factor: f.factor,
          power: k,
          unknownIndex: unknownCount,
        });
        unknownCount++;
      } else {
        // degree === 2
        templateTerms.push({
          isLinear: false,
          factor: f.factor,
          power: k,
          unknownIndex: unknownCount,
        });
        unknownCount += 2; // A and B for (Ax+B)
      }
    }
  }

  // The number of unknowns must equal denomDeg
  if (unknownCount !== denomDeg) return expr;

  // Step 7: Build the coefficient matrix
  // For each template term, compute cofactor = expandedDenom / (factor^power)
  // Then multiply by the unknown pattern and collect coefficients

  // Get expanded denominator coefficients
  const expandedDenom = expand(denom);
  const denomCoeffs = getPolynomialCoefficients(expandedDenom, variable);
  if (!denomCoeffs) return expr;

  // Get remainder coefficients
  const expandedRemainder = expand(remainder);
  const remCoeffs = getPolynomialCoefficients(expandedRemainder, variable);
  if (!remCoeffs) return expr;

  // Build the augmented matrix: rows = denomDeg, cols = unknownCount + 1
  const systemRows = denomDeg;
  const augMatrix: number[][] = [];
  for (let i = 0; i < systemRows; i++) {
    augMatrix.push(new Array(unknownCount + 1).fill(0));
  }

  // Fill RHS with remainder coefficients (ascending order: [const, x, x², ...])
  for (let i = 0; i < systemRows; i++) {
    const coeff = i < remCoeffs.length ? asSmallInteger(remCoeffs[i]) : 0;
    if (coeff === null) return expr; // Non-integer coefficient — bail
    augMatrix[i][unknownCount] = coeff;
  }

  // For each template term, compute cofactor and fill columns
  for (const t of templateTerms) {
    // Compute the denominator of this template term: factor^power
    let termDenom: Expression;
    if (t.power === 1) {
      termDenom = t.factor;
    } else {
      termDenom = ce.expr(['Power', t.factor.json, t.power]);
    }

    // Cofactor = expandedDenom / termDenom
    const cofactorResult = polynomialDivide(expandedDenom, termDenom, variable);
    if (!cofactorResult) return expr;

    const cofactor = cofactorResult[0];
    // Check remainder is zero
    const cofRem = cofactorResult[1];
    const cofRemCoeffs = getPolynomialCoefficients(cofRem, variable);
    if (!cofRemCoeffs || !cofRemCoeffs.every((c) => c.isSame(0))) return expr;

    // Get cofactor coefficients
    const expandedCofactor = expand(cofactor);
    const cofCoeffs = getPolynomialCoefficients(expandedCofactor, variable);
    if (!cofCoeffs) return expr;

    // Convert cofactor coefficients to integers
    const intCofCoeffs: number[] = [];
    for (let i = 0; i < systemRows; i++) {
      const c = i < cofCoeffs.length ? asSmallInteger(cofCoeffs[i]) : 0;
      if (c === null) return expr; // Non-integer — bail
      intCofCoeffs.push(c);
    }

    if (t.isLinear) {
      // Linear: A * cofactor
      // The coefficient of x^i from A*cofactor is A * cofCoeffs[i]
      for (let i = 0; i < systemRows; i++) {
        augMatrix[i][t.unknownIndex] += intCofCoeffs[i];
      }
    } else {
      // Quadratic: (A*x + B) * cofactor
      // B * cofactor contributes B * cofCoeffs[i] to row i
      // A * x * cofactor contributes A * cofCoeffs[i-1] to row i (shifted by 1)
      const aIdx = t.unknownIndex;
      const bIdx = t.unknownIndex + 1;
      for (let i = 0; i < systemRows; i++) {
        // B * cofactor[i]
        augMatrix[i][bIdx] += intCofCoeffs[i];
        // A * x * cofactor: coefficient of x^i is cofCoeffs[i-1]
        if (i > 0) {
          augMatrix[i][aIdx] += intCofCoeffs[i - 1];
        }
      }
    }
  }

  // Step 8: Solve the linear system
  const solution = solveLinearSystem(augMatrix, unknownCount);
  if (!solution) return expr;

  // Step 9: Reconstruct the partial fractions
  const x = ce.symbol(variable);
  const partialTerms: Expression[] = [];

  if (quotient) partialTerms.push(quotient);

  for (const t of templateTerms) {
    // Build the denominator of this term: factor^power
    let termDenom: Expression;
    if (t.power === 1) {
      termDenom = t.factor;
    } else {
      termDenom = ce.expr(['Power', t.factor.json, t.power]);
    }

    // Build the numerator
    let termNumer: Expression;
    if (t.isLinear) {
      const [num, den] = solution[t.unknownIndex];
      if (num === 0n) continue; // Skip zero terms
      termNumer =
        den === 1n ? ce.number(num) : ce.number(num).div(ce.number(den));
    } else {
      // Quadratic: A*x + B
      const [aNum, aDen] = solution[t.unknownIndex];
      const [bNum, bDen] = solution[t.unknownIndex + 1];
      if (aNum === 0n && bNum === 0n) continue; // Skip zero terms

      const terms: Expression[] = [];
      if (aNum !== 0n) {
        const aCoeff =
          aDen === 1n ? ce.number(aNum) : ce.number(aNum).div(ce.number(aDen));
        terms.push(aCoeff.mul(x));
      }
      if (bNum !== 0n) {
        const bCoeff =
          bDen === 1n ? ce.number(bNum) : ce.number(bNum).div(ce.number(bDen));
        terms.push(bCoeff);
      }

      termNumer = terms.length === 1 ? terms[0] : add(...terms);
    }

    partialTerms.push(termNumer.div(termDenom));
  }

  // An empty term list means every solved coefficient was zero. We only reach
  // here with a nonzero remainder (the zero-remainder case returned the
  // quotient in Step 3), and a nonzero proper fraction never decomposes to 0 —
  // so this signals a degenerate solve. Return the input unchanged rather than
  // a spurious 0.
  if (partialTerms.length === 0) return expr;
  if (partialTerms.length === 1) return partialTerms[0];
  return add(...partialTerms);
}
