import {
  constructibleValues,
  hyperbolicExactValue,
  isConstructible,
  processInverseFunction,
  arctan2AtInfinity,
  halfTurnAngle,
} from '../boxed-expression/trigonometry.js';
import { mul } from '../boxed-expression/arithmetic-mul-div.js';
import { isConstantThatMayBeZero } from '../boxed-expression/maybe-zero.js';
import { simplifyLogicFunction } from './simplify-logic.js';
import type { Expression, Rule, RuleStep } from '../global-types.js';
import {
  isFunction,
  isNumber,
  isSymbol,
  numericValue,
} from '../boxed-expression/type-guards.js';
import { expand } from '../boxed-expression/expand.js';
import {
  factor,
  partialFraction,
  together,
  togetherReduced,
} from '../boxed-expression/factor.js';
import { add } from '../boxed-expression/arithmetic-add.js';
import { SMALL_INTEGER, gcd } from '../numerics/numeric.js';
import { primeFactors } from '../numerics/primes.js';
import { NumericValue } from '../numeric-value/types.js';
import { ExactNumericValue } from '../numeric-value/exact-numeric-value.js';
import {
  isEquationOperator,
  isInequalityOperator,
  isRelationalOperator,
} from '../latex-syntax/utils.js';
import { cancelCommonFactors } from '../boxed-expression/polynomials.js';
import { hasAssignedVariable } from '../boxed-expression/utils.js';
import { simplifySum } from './simplify-sum.js';
import { simplifyProduct } from './simplify-product.js';
import {
  simplifyAbs,
  simplifyAbsPower,
  simplifyEvenFunctionAbs,
} from './simplify-abs.js';
import { simplifyInfinity } from './simplify-infinity.js';
import { simplifyLog } from './simplify-log.js';
import { simplifyPower, canCombineSameBase } from './simplify-power.js';
import { sameBasePowers } from '../boxed-expression/same-base-powers.js';
import { canAddExponents } from '../boxed-expression/branch-exponents.js';
import { negatedArgument, oddEvenStep, simplifyTrig } from './simplify-trig.js';
import { simplifyHyperbolic } from './simplify-hyperbolic.js';
import { simplifyTrigQuotient, simplifyTrigSum } from './simplify-trig-sum.js';
import { simplifyOperandFacts } from './simplify-operand-facts.js';
import { simplifyErfcSum } from './simplify-error-function.js';
import { simplifyZeroRationalSum } from './simplify-rational-sum.js';
import {
  ODD_SPECIAL_FUNCTIONS,
  simplifyOddEvenSum,
} from './simplify-odd-even-sum.js';
import { simplifyHypergeometricSum } from './simplify-hypergeometric.js';
import { simplifyDivide } from './simplify-divide.js';
import {
  simplifyBinomial,
  simplifyFactorial2,
  simplifyFactorialAdd,
} from './simplify-factorial.js';
import {
  isCollectionShaped,
  isListValued,
  isTupleShapedType,
} from '../collection-utils.js';
import { isMergeable } from '../boxed-expression/effects-of.js';
import {
  hasCollectionShape,
  mayBeTensorProductOperand,
} from '../boxed-expression/order.js';
import {
  mayHoldNonNumber,
  typeMayHoldMatrix,
  typeMayHoldNumber,
} from '../boxed-expression/matrix-operand.js';

// The most terms of a sum that the rule "put quotients over one denominator"
// combines: the denominator of the result is the product of the denominators
// of the terms, and its cancellation is a polynomial GCD of that size.
const MAX_TERMS_OVER_ONE_DENOMINATOR = 4;

// The most nodes of the polynomials of such a sum: its common denominator is
// expanded for a multivariate GCD, whose cost grows fast with the size.
const MAX_SIZE_OVER_ONE_DENOMINATOR = 40;

/**
 * The number of nodes of `expr` when it is a polynomial: a number, a symbol,
 * or a sum, a product or a negation of polynomials, or a polynomial raised to
 * a positive integer. `Infinity` for any other expression (a root, a call).
 * With `quotients`, a quotient of such expressions is accepted too, at any
 * depth: the size of `(p − 1)/b + p` is then 6.
 */
function polynomialSize(expr: Expression, quotients = false): number {
  if (isNumber(expr) || isSymbol(expr)) return 1;
  if (!isFunction(expr)) return Infinity;
  const op = expr.operator;
  if (op === 'Power') {
    // A power counts as its expansion, `n` copies of its base, so that a
    // high degree (`x^500000 + 1`) is not a small polynomial.
    const n = expr.op2.re;
    if (!expr.op2.isInteger || !(n > 0)) return Infinity;
    return 1 + n * polynomialSize(expr.op1, quotients);
  }
  if (
    op !== 'Add' &&
    op !== 'Subtract' &&
    op !== 'Multiply' &&
    op !== 'Negate' &&
    !(quotients && op === 'Divide')
  )
    return Infinity;
  let size = 1;
  for (const x of expr.ops) size += polynomialSize(x, quotients);
  return size;
}

/** True when `expr` holds a `Divide` node at any depth. */
function holdsQuotient(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  return expr.operator === 'Divide' || expr.ops.some(holdsQuotient);
}

/**
 * The total degree of the polynomial `expr`, in the form `polynomialSize()`
 * accepts, without expanding it: the degree of a product is the sum of the
 * degrees of its factors. `Infinity` for any other expression.
 */
function polynomialTotalDegree(expr: Expression): number {
  if (isNumber(expr)) return 0;
  if (isSymbol(expr)) return expr.isConstant ? 0 : 1;
  if (!isFunction(expr)) return Infinity;
  const op = expr.operator;
  if (op === 'Power') {
    const n = expr.op2.re;
    if (!expr.op2.isInteger || !(n > 0)) return Infinity;
    return n * polynomialTotalDegree(expr.op1);
  }
  if (op === 'Negate') return polynomialTotalDegree(expr.op1);
  if (op === 'Multiply')
    return expr.ops.reduce((d, x) => d + polynomialTotalDegree(x), 0);
  if (op === 'Add' || op === 'Subtract')
    return Math.max(...expr.ops.map(polynomialTotalDegree));
  return Infinity;
}

/** The total degree of the denominator of `expr`, `Infinity` when it has
 * none that is a polynomial. */
function denominatorDegree(expr: Expression): number {
  const [, d] = expr.numeratorDenominator;
  if (isSymbol(d, 'Nothing')) return Infinity;
  return polynomialTotalDegree(d);
}

/**
 * # Performance Optimization Notes for Simplification Rules
 *
 * This file contains rules that are applied repeatedly during simplification.
 * Performance is critical here. Keep these guidelines in mind when writing
 * or optimizing rules:
 *
 * ## 1. Use `_fn()` instead of `function()` when operands are already canonical
 *
 * When creating expressions in rule replacements, the operands (from pattern
 * matching like `ids._x`) are already canonical. Using `_fn()` bypasses
 * re-canonicalization and avoids potential recursion issues:
 *
 * ```typescript
 * // Slower - re-canonicalizes operands:
 * replace: (expr, ids) => expr.engine.function('Sin', [ids._x])
 *
 * // Faster - operands already canonical:
 * replace: (expr, ids) => expr.engine._fn('Sin', [ids._x])
 * ```
 *
 * Note: For n-ary operators like Add/Multiply that need flattening or sorting,
 * `function()` may still be necessary.
 *
 * ## 2. Avoid LaTeX strings - prefer MathJSON patterns
 *
 * LaTeX strings require parsing which is costly. Use MathJSON arrays instead:
 *
 * ```typescript
 * // Slower - requires LaTeX parsing:
 * '\\sin(x) -> \\cos(x)'
 *
 * // Faster - direct MathJSON:
 * { match: ['Sin', '_x'], replace: (expr, ids) => expr.engine._fn('Cos', [ids._x]) }
 * ```
 *
 * The `match -> replace` string syntax is convenient for prototyping but should
 * be converted to MathJSON for production rules.
 *
 * ## 3. Use functional rules for quick applicability checks
 *
 * Pattern matching has overhead. For rules that only apply to specific operators,
 * use the functional form to do a quick check first:
 *
 * ```typescript
 * // Pattern matching approach - always attempts match:
 * { match: ['Abs', ['Negate', '_x']], replace: ... }
 *
 * // Functional approach - quick bailout if not applicable:
 * (x): RuleStep | undefined => {
 *   if (x.operator !== 'Abs') return undefined;
 *   if (x.op1.operator !== 'Negate') return undefined;
 *   return { value: x.engine._fn('Abs', [x.op1.op1]), because: 'abs-negate' };
 * }
 * ```
 *
 * ## 4. Use helper functions for common replacements
 *
 * The helper functions below (toNaN, toZero, etc.) avoid creating new
 * expressions and improve performance for common constant replacements.
 *
 * ## 5. Sanctioned `.simplify()` calls inside rule-path code
 *
 * ARCHITECTURE.md warns against calling `.simplify()` from code reachable by the
 * simplification pipeline (each nested call opens a fresh context that bypasses
 * the dedup / step-limit guards). A handful of sites here call `.simplify()`
 * anyway; every one is a **sanctioned exception** because it recurses only into
 * a *proper sub-expression* (so it terminates by structural induction) and,
 * where the rule could otherwise re-fire, is guarded to emit a step only when
 * the operand actually changes:
 *
 *   - Derivative rule (`f.simplify()`): the driver does not recurse into the
 *     lazy Derivative operand, so this is the only place the body is reduced;
 *     guarded by an `isSame` re-fire check.
 *   - Congruent rule (`Mod(...).simplify()` ×2 and the outer `Equal`): operands
 *     are the congruence arguments/modulus, never the Congruent itself.
 *   - `simplifyRelationalOperator` (`expr.op1/op2.simplify()`, and
 *     `op.simplify()` for each operand of a chain of three or more operands):
 *     each side of the relation, and each operand of a chain, is a proper
 *     sub-expression. The chain step returns no step when no operand
 *     changed (an `isSame` check of each operand), so it does not re-fire.
 *   - `simplifySystemOfEquations` (`x.simplify()` per element): each list
 *     element is a proper sub-expression; guarded by an `isSame` re-fire check.
 *   - `simplifySum` / `simplifyProduct` (`symbolic/simplify-sum.ts`,
 *     `symbolic/simplify-product.ts`): every call simplifies a value built only
 *     from the summand/factor body and the limits, never one that contains the
 *     Sum/Product itself — the body, the body at the lower limit, the term
 *     count `upper - lower + 1`, `upper + 1`, and the closed-form result of a
 *     sum of the index (`(b(b+1) - a(a-1)) / 2`). Each has one fewer level of
 *     Sum/Product than the input, so the recursion terminates.
 *   - `derivative()` (`symbolic/derivative.ts`, the per-order iterate
 *     `result.simplify()`): a derivative of order 2 or more simplifies each
 *     intermediate derivative before it differentiates it again. The call
 *     runs on a derivative of the body, which does not contain the
 *     `Derivative` expression whose evaluation started the differentiation.
 *     When that evaluation is a constant fold of `simplify()`
 *     (`isFoldingConstant()`, `boxed-expression/simplify.ts`), the call is
 *     skipped. Other evaluations inside `simplify()` (`elementWise()` above,
 *     the residue-class arithmetic in `simplify.ts`) are not detected; on
 *     those routes termination rests on the same fact.
 *   - `differentiateNode()` (`symbolic/derivative.ts`, the inner derivative
 *     of a nested `D`, `evaluated.simplify()`): the call runs on the
 *     evaluated inner derivative, which has no `D` at its root and does not
 *     contain the `D` node whose evaluation started the differentiation. It
 *     is skipped inside a constant fold, as above, and the same fact gives
 *     termination on the other routes.
 *
 * The former `sqrt(-n) -> i·sqrt(n)` site was removed: canonicalization already
 * folds `Sqrt` of the positive numeric operand, so no `.simplify()` was needed.
 */

/**
 * A set of simplification rules.
 *
 * The rules are expressed as
 *
 *    `[lhs, rhs, condition]`
 *
 * where `lhs` is rewritten as `rhs` if `condition` is true.
 *
 * `lhs` and `rhs` can be either an MathJsonExpression or a LaTeX string.
 *
 * If using an MathJsonExpression, the expression is *not* canonicalized before being
 * used. Therefore in some cases using MathJsonExpression, while more verbose,
 * may be necessary as the expression could be simplified by the canonicalization.
 */

/**
 * A sum or a quotient with an operand that is or may be a collection. The
 * scalar arithmetic (`add()`, `div()`) cancels its terms as scalars, so
 * `[x] - [x]` became the number 0 and `[x]/[x]` the number 1, where the
 * element-wise evaluation gives the lists `[0]` and `[1]`. The step is that
 * evaluation, when it cannot read an assigned value (simplification does
 * not substitute values) or run a side effect; otherwise there is no step.
 */
function elementWise(x: Expression, because: string): RuleStep | undefined {
  if (x.isPure !== true || hasAssignedVariable(x)) return undefined;
  const value = x.evaluate();
  return value.isSame(x) ? undefined : { value, because };
}

/**
 * The terms of a sum, with the terms that differ only by a constant factor
 * put together: `π(√2 − 1) + π(√2 + 1)` is `(2√2)·π`. A term is read as a
 * constant cofactor (its number literals and its sums of numbers, such as
 * `√2 − 1`) times the product of its other factors. `add()` collects terms
 * with a number coefficient, but it keeps a factor `√2 − 1` as part of the
 * term, so the two products above were different terms for it (CE-154).
 * Only a group with a sum of numbers among its cofactors is rewritten: the
 * other like terms are already collected by `add()`. The rewrite is the
 * distributive law, so it holds whatever the factors are.
 */
function collectConstantCofactors(
  terms: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  if (terms.length < 2) return terms;
  const isConstantSum = (f: Expression): boolean =>
    isFunction(f, 'Add') && f.symbols.length === 0 && f.isPure === true;
  const split = terms.map((t) => {
    if (!isFunction(t, 'Multiply'))
      return { coef: [] as Expression[], rest: [t], hasSum: false };
    const coef: Expression[] = [];
    const rest: Expression[] = [];
    for (const f of t.ops)
      if (isNumber(f) || isConstantSum(f)) coef.push(f);
      else rest.push(f);
    return { coef, rest, hasSum: coef.some(isConstantSum) };
  });
  if (!split.some((s) => s.hasSum && s.rest.length > 0)) return terms;

  const ce = terms[0].engine;
  const restOf = (s: { rest: Expression[] }): Expression =>
    s.rest.length === 1 ? s.rest[0] : ce.function('Multiply', s.rest);
  const done = new Set<number>();
  const result: Expression[] = [];
  for (let i = 0; i < terms.length; i++) {
    if (done.has(i)) continue;
    const s = split[i];
    if (s.rest.length === 0) {
      result.push(terms[i]);
      continue;
    }
    const rest = restOf(s);
    const group = [i];
    for (let j = i + 1; j < terms.length; j++)
      if (
        !done.has(j) &&
        split[j].rest.length > 0 &&
        restOf(split[j]).isSame(rest)
      )
        group.push(j);
    if (group.length < 2 || !group.some((k) => split[k].hasSum)) {
      result.push(terms[i]);
      continue;
    }
    for (const k of group) done.add(k);
    const cofactor = add(
      ...group.map((k) => {
        const c = split[k].coef;
        if (c.length === 0) return ce.One;
        if (c.length === 1) return c[0];
        return ce.function('Multiply', c);
      })
    );
    result.push(ce.function('Multiply', [cofactor, ...s.rest]));
  }
  return result;
}

/**
 * A function that gives the same key to two bases of powers when they are the
 * same expression. The key of a base is its MathJSON text, with a suffix when
 * another base has the same text and is not the same: two symbols with one
 * spelling and two bindings, as a parameter and a name of the caller.
 */
function baseKeys(): (base: Expression) => string {
  const known = new Map<string, Expression[]>();
  return (base) => {
    const text = JSON.stringify(base.json);
    const bases = known.get(text);
    if (bases === undefined) {
      known.set(text, [base]);
      return text;
    }
    let i = bases.findIndex((x) => x.isSame(base));
    if (i < 0) i = bases.push(base) - 1;
    return i === 0 ? text : `${text}#${i}`;
  };
}

export const SIMPLIFY_RULES: Rule[] = [
  // The Golden Ratio, a constant that can be simplified
  {
    match: { sym: 'GoldenRatio' },
    replace: ['Divide', ['Add', 1, ['Sqrt', 5]], 2],
  },
  simplifyRelationalOperator,

  simplifySystemOfEquations,

  //
  // Cancel common polynomial factors in Divide expressions
  // e.g., (x² - 1)/(x - 1) → x + 1
  // Must run before expand to preserve polynomial structure
  //
  // IMPORTANT: cancelCommonFactors must not call .simplify() on its result
  // to avoid infinite recursion (this rule would trigger again, creating
  // an infinite loop). See polynomials.ts for implementation details.
  //
  (x): RuleStep | undefined => {
    if (!isFunction(x, 'Divide')) return undefined;

    // Polynomial arithmetic reads each operand as a scalar. A quotient with an
    // operand that is a list by its type is a list: `0/L` with `L: list<real>`
    // is a list of zeros of the length of `L`, not the scalar `0`.
    if (x.ops.some(isListValued)) return undefined;

    // `cancelCommonFactors` finds a common factor in several unknowns too
    // (`(x² − y²)/(x + y)` is `x − y`).
    const unknowns = x.unknowns;
    if (unknowns.length === 0) return undefined;
    const variable = unknowns[0];
    const result = cancelCommonFactors(x, variable);

    // Only return if cancellation actually changed something
    if (result.isSame(x)) return undefined;
    // `(0·T)/x` with `T` a point is a point of zeros, not the scalar `0`.
    if (result.isSame(0) && isTupleShapedType(x.type.type)) return undefined;

    return { value: result, because: 'cancel common polynomial factors' };
  },

  // A common factor of a quotient that shows after the multiples of an angle
  // are expanded, such as sin(2x)/sin(x) -> 2cos(x). As the rule above, it
  // must run before expand.
  simplifyTrigQuotient,

  //
  // Auto partial fraction decomposition for Divide with factored denominator
  // e.g., 1/((x+1)(x+2)) → 1/(x+1) - 1/(x+2)
  // Only triggers when denominator is already in factored form (Multiply or Power)
  //
  // IMPORTANT: partialFraction must not call .simplify() on its result
  //
  (x): RuleStep | undefined => {
    if (!isFunction(x, 'Divide')) return undefined;

    const denom = x.op2;

    // Only decompose when denominator is already in factored form
    const denomOp = denom.operator;
    if (denomOp !== 'Multiply' && denomOp !== 'Power') return undefined;

    // Only handle univariate case
    const unknowns = x.unknowns;
    if (unknowns.length !== 1) return undefined;

    const variable = unknowns[0];
    const result = partialFraction(x, variable);

    // Only return if decomposition actually changed something
    if (result.isSame(x)) return undefined;

    // Only return if result is simpler
    const ce = x.engine;
    if (ce.costFunction(result) >= ce.costFunction(x)) return undefined;

    return { value: result, because: 'partial fraction decomposition' };
  },

  // Quick a/a -> 1 check for identical numerator/denominator
  // Must run before expand to avoid decomposing the fraction first
  (x): RuleStep | undefined => {
    if (!isFunction(x, 'Divide')) return undefined;
    const num = x.op1;
    const denom = x.op2;
    if (!num || !denom) return undefined;
    // Not for a collection: `[x]/[x]` is the list `[1]`, which the
    // element-wise evaluation gives, not the number 1. The same applies to an
    // operand whose type admits a matrix (`Y·Z` with `Y` and `Z` typed `any`).
    // Not for an operand that draws: the two occurrences of `Random()` in
    // `Random()/Random()` are two independent values. Not for a constant whose
    // value may be zero (`isConstantThatMayBeZero()`).
    if (
      num.isSame(denom) &&
      num.isSame(0) === false &&
      !isConstantThatMayBeZero(num) &&
      num.isInfinity !== true &&
      !isCollectionShaped(num) &&
      !typeMayHoldMatrix(num) &&
      isMergeable(num)
    ) {
      return { value: x.engine.One, because: 'a/a -> 1' };
    }
    return undefined;
  },

  // Combine a sum of fractions that share an identical denominator into a
  // single fraction, letting the subsequent cancellation / a/a rules finish.
  // e.g. b·a²/(b·a²−b) + (−b)/(b·a²−b) → (b·a²−b)/(b·a²−b) → 1 (Wester
  // M·M⁻¹). Restricted to the same-denominator case (every operand a Divide
  // with the same denominator) so it never re-inflates a sum of fractions
  // over *different* denominators — that combination rarely reduces cost and
  // would fight the partial-fraction rule.
  //
  // IMPORTANT: together() must not call .simplify() on its result (this rule
  // would re-trigger). It builds canonical expressions only.
  (x): RuleStep | undefined => {
    if (!isFunction(x, 'Add')) return undefined;
    const ops = x.ops;
    if (ops.length < 2) return undefined;

    // Every operand must be a Divide sharing one identical denominator.
    let denom: Expression | undefined = undefined;
    for (const op of ops) {
      if (!isFunction(op, 'Divide')) return undefined;
      if (denom === undefined) denom = op.op2;
      else if (!op.op2.isSame(denom)) return undefined;
    }

    const result = together(x);
    if (result.isSame(x)) return undefined;

    const ce = x.engine;
    if (ce.costFunction(result) >= ce.costFunction(x)) return undefined;

    return { value: result, because: 'combine same-denominator fractions' };
  },

  // Put a sum of quotients over one denominator and cancel the common
  // factors, when a common factor cancels and the result costs less:
  // `(a² − b²)/(a + b) − (a² − b²)/(a − b)` is `−2b`. The rule above takes
  // only one denominator; this one takes several, and keeps the sum when the
  // quotient is not smaller, so it does not undo the partial-fraction rule,
  // which also requires a smaller cost. A sum in which nothing cancels stays
  // a sum, whatever the cost: `1/x + 1/y` is not `(x + y)/(xy)`, as
  // `2/x + 3/y` is not `(3x + 2y)/(xy)`.
  // The operands of an `Add` are not simplified before this rule
  // (`simplifyOperands()`), so a term such as `(a² − b²)/(a + b)` is not yet
  // reduced here.
  // The numerator and the denominator of a term can hold quotients
  // themselves: `b·p/(b·((p − 1)/b + p) + 1) + (p − 1)/((1 − p)/b − p + 1)`
  // is `0`. `together()` puts such a compound quotient over one denominator.
  (x): RuleStep | undefined => {
    if (!isFunction(x, 'Add')) return undefined;
    const ops = x.ops;
    if (ops.length < 2 || ops.length > MAX_TERMS_OVER_ONE_DENOMINATOR)
      return undefined;
    if (ops.some(isListValued)) return undefined;
    let quotients = 0;
    let size = 0;
    const compound: boolean[] = [];
    for (const op of ops) {
      const term = isFunction(op, 'Negate') ? op.op1 : op;
      if (isFunction(term, 'Divide')) {
        if (term.op2.unknowns.length > 0) quotients += 1;
        size += polynomialSize(term.op1, true) + polynomialSize(term.op2, true);
        compound.push(holdsQuotient(term.op1) || holdsQuotient(term.op2));
      } else {
        size += polynomialSize(term);
        compound.push(false);
      }
      if (!Number.isFinite(size) || size > MAX_SIZE_OVER_ONE_DENOMINATOR)
        return undefined;
    }
    if (quotients < 2) return undefined;

    const result = togetherReduced(x);
    if (result.isSame(x)) return undefined;

    // A common factor cancels when the denominator of the result, which
    // divides the least common multiple of the denominators of the terms, has
    // a lower degree than that multiple. The rule compares it with the
    // highest degree of a denominator, which is at most the degree of the
    // multiple: it never combines a sum in which no factor cancels, and it
    // keeps a sum in which a factor cancels but the result is not of a lower
    // degree than each denominator (`1/(x(x + 1)) + 1/(x(x − 1))` is
    // `2/(x² − 1)`). The denominator of the sum of the reciprocals is not a
    // bound: `togetherReduced()` does not always reduce it to lowest terms.
    // The denominator of a compound term is the one of the quotient that
    // `together()` makes of it.
    const ce = x.engine;
    let lcmDegree = 0;
    for (const [i, op] of ops.entries()) {
      const [, d] = (compound[i] ? together(op) : op).numeratorDenominator;
      if (isSymbol(d, 'Nothing')) return undefined;
      lcmDegree = Math.max(lcmDegree, polynomialTotalDegree(d));
    }
    if (!(denominatorDegree(result) < lcmDegree)) return undefined;

    if (ce.costFunction(result) >= ce.costFunction(x)) return undefined;

    return { value: result, because: 'put quotients over one denominator' };
  },

  // A sum of quotients whose numerator over one denominator is the zero
  // polynomial -> 0. The rule above computes a GCD, so it takes only small
  // sums; this one takes a larger sum, a sum with one quotient
  // (`(2m/r − 1)/(1 − 2m/r) + 1`) and a sum that holds functions.
  simplifyZeroRationalSum,

  // Try to expand the expression:
  // x*(y+z) -> x*y + x*z
  (x) => {
    // Skip expand for products containing Factorial to prevent cycles
    // with factorial factoring: (n-1)! * (n-1) should NOT re-expand
    if (
      isFunction(x, 'Multiply') &&
      x.ops.some((op) => op.operator === 'Factorial')
    )
      return undefined;

    // Skip expand for a division by a sum, e.g. (x-2)/(x+2). Splitting the
    // numerator over such a denominator ((a+b)/c → a/c + b/c) never reduces
    // cost, and — because this rule runs right after the common-factor
    // cancellation rule in the same pass — it would otherwise re-inflate a
    // freshly-cancelled rational function (Wester 14: (x²-4)/(x²+4x+4) cancels
    // to (x-2)/(x+2), which expand would blow back up, failing the cost gate
    // and discarding the cancellation). Division by a monomial denominator
    // (number, symbol, or power) is still expanded, since there each split
    // term genuinely simplifies.
    //
    // The like terms of a sum numerator are still collected, without an
    // expansion: `simplify()` only folds the constants of a `Divide` operand,
    // so the `addition` rule never sees the numerator, and
    // `(t − t + 1)/(y + z)` stayed as written (CE-155.2). `add()` keeps a
    // factored term as it is, so the result is used only when it has fewer
    // terms.
    if (isFunction(x, 'Divide') && isFunction(x.op2, 'Add')) {
      const num = x.op1;
      if (!isFunction(num, 'Add') || num.ops.some(isCollectionShaped))
        return undefined;
      const collected = add(...num.ops.map((op) => op.canonical));
      if (isFunction(collected, 'Add') && collected.nops >= num.nops)
        return undefined;
      return {
        value: x.engine.function('Divide', [collected, x.op2]),
        because: 'addition',
      };
    }

    // Skip a quotient of powers of one base with a symbolic exponent, so that
    // `simplifyPower` combines them: `(n+1)·r^n/r^2` is `(n+1)·r^(n-2)`. The
    // expansion gives a sum of quotients, which costs more.
    if (isFunction(x, 'Divide') && sameBasePowers(x).length > 0)
      return undefined;

    // Skip a negated sum, e.g. -(x+1). The `negation` rule below produces the
    // identical result and tags it `purpose: 'transform'`, which is what
    // carries it past the cost gate — distributing a negation always scores
    // worse (9 → 10 for -(x+1)) because it trades one Negate for one per
    // term. Reaching it via `expand` instead would lose that tag: this rule is
    // declared first, and the aggregated head dispatcher attributes the pass
    // to the LAST rule that fires. Only a negated *sum* is skipped; a negated
    // product like -(x(y+1)) still expands here.
    if (isFunction(x, 'Negate') && isFunction(x.op1, 'Add')) return undefined;

    // Skip an operand that is or may be a collection: the expansion combines
    // like terms as scalars, so `[x] - [x]` became the number 0, where the
    // element-wise evaluation gives the list `[0]`.
    if (isFunction(x) && x.ops.some(isListValued)) return undefined;

    // Skip expand for Multiply expressions with same-base powers
    // Let simplifyPower handle e^x * e^2 -> e^{x+2} instead of evaluating e^2
    // Also handle bare symbols (a = a^1) as having an implicit power
    if (isFunction(x, 'Multiply')) {
      const powerBases = new Map<string, number>();
      const keyOf = baseKeys();
      for (const op of x.ops) {
        // Get the base: for Power it's op1, for symbols it's the symbol itself
        let baseKey: string | null = null;
        if (isFunction(op, 'Power')) {
          baseKey = keyOf(op.op1);
        } else if (isSymbol(op)) {
          baseKey = keyOf(op);
        }
        if (baseKey) {
          powerBases.set(baseKey, (powerBases.get(baseKey) || 0) + 1);
        }
      }
      // If any base has multiple powers, skip expand
      for (const count of powerBases.values()) {
        if (count > 1) return undefined;
      }
    }
    // A power of a product or a quotient is not expanded here: `simplifyPower`
    // distributes it, `(xy)^2 -> x^2·y^2`.
    const value = expand(x, false);
    return value ? { value, because: 'expand' } : undefined;
  },

  // Factor out common factorial from sums/differences (must fire before Add)
  // e.g., n! - (n-1)! → (n-1)! * (n-1)
  simplifyFactorialAdd,

  //
  // Add, Negate
  //
  (x): RuleStep | undefined => {
    if (!isFunction(x, 'Add')) return undefined;
    // A term that is or may be a collection: see `elementWise()`.
    if (x.ops.some(isListValued)) return elementWise(x, 'addition');
    // The Add function has a 'lazy' property, so we need to ensure operands
    // are canonical. A constant operand (`3!`, `ln(e)`) is already folded by
    // `simplify()` before the rule runs (`foldConstants()` in
    // `boxed-expression/simplify.ts`); constant folding is not the job of a
    // rule, so that a caller's own rule list gets the same folding.
    // IMPORTANT: Don't call .simplify() on operands to avoid infinite recursion.
    return {
      value: add(...collectConstantCofactors(x.ops.map((op) => op.canonical))),
      because: 'addition',
    };
  },

  (x): RuleStep | undefined => {
    if (!isFunction(x, 'Negate')) return undefined;
    // Distributing a negation over a sum is a canonical normalization, not an
    // expansion: `-(x+1)` → `-1 - x`. The distributed form is the one the rest
    // of the engine works in — it is what `.neg()` yields, and what serializes
    // to `Subtract`.
    //
    // It is cost-gate exempt because the cost function misprices it, not
    // because it is genuinely bigger: `Negate` carries a `nameCost` of 4, the
    // same as `Subtract`, so each distributed term is charged as a full
    // operation when what it actually costs a reader is one minus sign.
    // `-a-b-c` reads *lighter* than `-(a+b+c)` while scoring heavier. Note the
    // growth is proportional to the term count, so this exemption does let a
    // large negated sum distribute where the old proportional gate rejected it
    // — accepted deliberately, since a size threshold would mean `-(x+1)`
    // distributes and `-(a+…+z)` does not.
    //
    // Still needed after the 2026-08-05 cost-model repricing, though less so:
    // a sign on a term now costs 1 rather than 4, so the distributed form wins
    // outright up to FOUR terms (factored 7+n vs distributed 3+2n). Beyond
    // that the per-term signs add up and it loses again, so the tag is what
    // keeps the behavior consistent across sizes instead of introducing an
    // arbitrary term-count cutoff. Only the Add case is exempt; every other
    // negation rewrite stays subject to the gate.
    if (isFunction(x.op1, 'Add'))
      return { value: x.op1.neg(), because: 'negation', purpose: 'transform' };
    return { value: x.op1.neg(), because: 'negation' };
  },

  //
  // Multiply
  //
  (x): RuleStep | undefined => {
    if (!isFunction(x, 'Multiply')) return undefined;

    // Check if there are same-base powers that should be combined by simplifyPower
    // e.g., e^x * e^2 should become e^{x+2}, not 7.389... * e^x
    // Also handle bare symbols (a = a^1) as having an implicit power
    const ops = x.ops;
    const powerBases = new Map<string, Expression[]>();
    const keyOf = baseKeys();
    for (const op of ops) {
      // Get the base: for Power it's op1, for symbols it's the symbol itself
      let baseKey: string | null = null;
      let baseOp: Expression | null = null;
      if (isFunction(op, 'Power')) {
        baseKey = keyOf(op.op1);
        baseOp = op;
      } else if (isSymbol(op)) {
        baseKey = keyOf(op);
        baseOp = op;
      }
      if (baseKey && baseOp) {
        const group = powerBases.get(baseKey) || [];
        group.push(baseOp);
        powerBases.set(baseKey, group);
      }
    }
    // If any base has multiple powers, skip this rule and let simplifyPower handle it
    for (const group of powerBases.values()) {
      if (group.length > 1) return undefined;
    }

    // Check for trig power patterns that simplifyTrig should handle:
    // - n * sin²(x) or sin²(x) * n (power reduction identities)
    // - sin(x) * cos(x) (product-to-sum identities)
    // - tan(x) * cot(x) -> 1
    if (ops.length === 2) {
      const [a, b] = ops;
      // Check for coefficient * trig²(x) pattern (e.g., 2sin²(x) -> 1-cos(2x))
      const hasTrigSquared =
        (isFunction(a, 'Power') &&
          a.op2.isSame(2) &&
          ['Sin', 'Cos'].includes(a.op1.operator || '')) ||
        (isFunction(b, 'Power') &&
          b.op2.isSame(2) &&
          ['Sin', 'Cos'].includes(b.op1.operator || ''));
      const hasCoefficient = isNumber(a) || isNumber(b);
      if (hasTrigSquared && hasCoefficient) return undefined;

      // Check for sin(x) * cos(x) pattern
      const hasSin = a.operator === 'Sin' || b.operator === 'Sin';
      const hasCos = a.operator === 'Cos' || b.operator === 'Cos';
      if (hasSin && hasCos) return undefined;

      // Check for tan(x) * cot(x) pattern
      const hasTan = a.operator === 'Tan' || b.operator === 'Tan';
      const hasCot = a.operator === 'Cot' || b.operator === 'Cot';
      if (hasTan && hasCot) return undefined;
    }

    // Skip Multiply when Factorial is multiplied by a sum (Add) expression
    // to preserve factorial factoring results like (n-1)! * (n-1)
    if (
      ops.some((op) => op.operator === 'Factorial') &&
      ops.some((op) => op.operator === 'Add')
    )
      return undefined;

    // The Multiply function has a 'lazy' property, so we need to ensure
    // operands are canonical. A constant operand is already folded by
    // `simplify()` before the rule runs (`foldConstants()` in
    // `boxed-expression/simplify.ts`), and the exactness contract of
    // `evaluate()` keeps `e^n` and `2^(3/5)` symbolic there, so the power
    // combination rules still see them.
    // IMPORTANT: Don't call .simplify() on operands to avoid infinite recursion.
    return {
      value: mul(...ops.map((op) => op.canonical)),
      because: 'multiplication',
    };
  },

  //
  // Divide, Rational
  //
  (x): RuleStep | undefined => {
    if (isFunction(x, 'Divide')) {
      // Be conservative about simplifying division when the denominator is a
      // constant expression (no unknowns) that is not already a number literal.
      // In particular, avoid turning 0/(1-1) into 0, or (1-1)/(1-1) into 1,
      // since (1-1) can simplify/evaluate to 0.
      // These cases can be handled by an explicit preliminary evaluation.
      const num = x.op1;
      const denom = x.op2;
      // An operand that is or may be a collection: see `elementWise()`.
      if (isCollectionShaped(num) || isCollectionShaped(denom))
        return elementWise(x, 'division');
      if (!isNumber(denom) && denom.symbols.length === 0) {
        if (num.isSame(0) || num.isSame(denom)) return undefined;
      }

      // Skip Ln/Log divisions — let simplifyLog handle ln(a)/ln(b), etc.
      if (
        (num.operator === 'Ln' || num.operator === 'Log') &&
        (denom.operator === 'Ln' || denom.operator === 'Log')
      )
        return undefined;

      // Skip if both operands are powers with the same base (let simplifyPower handle it)
      // This preserves symbolic forms like e^x / e^2 -> e^{x-2}
      if (
        num.operator === 'Power' &&
        denom.operator === 'Power' &&
        isFunction(num) &&
        isFunction(denom)
      ) {
        if (num.op1.isSame(denom.op1)) return undefined;
      }
      // Also skip if one is a power and the other is the same base
      // e.g., e^x / e -> e^{x-1}
      if (isFunction(num, 'Power') && num.op1.isSame(denom)) return undefined;
      if (isFunction(denom, 'Power') && denom.op1.isSame(num)) return undefined;
      // Skip a / (b/c)^d — let simplifyPower handle it
      if (isFunction(denom, 'Power') && denom.op1.operator === 'Divide')
        return undefined;

      // Skip Factorial divisions — let simplifyDivide handle factorial quotients
      // e.g., 35!/7!, n!/(n-2)!
      if (num.operator === 'Factorial' && denom.operator === 'Factorial')
        return undefined;

      // Skip n! / (k! * m!) — let simplifyDivide handle binomial detection
      if (
        num.operator === 'Factorial' &&
        denom.operator === 'Multiply' &&
        isFunction(denom) &&
        denom.ops.some((op) => op.operator === 'Factorial')
      )
        return undefined;

      return { value: num.div(denom), because: 'division' };
    }
    if (isFunction(x, 'Rational') && x.nops === 2)
      return { value: x.op1.div(x.op2), because: 'rational' };
    return undefined;
  },

  //
  // Power, Root, Sqrt
  //
  (x): RuleStep | undefined => {
    if (!isFunction(x)) return undefined;
    if (!isNumber(x.op1)) return undefined;

    if (x.operator === 'Sqrt') {
      // sqrt(-10) -> i*sqrt(10)
      // Canonicalization already folds Sqrt of the (positive) numeric operand
      // — Sqrt(4)→2, Sqrt(12)→2√3, Sqrt(10)→√10 — so the canonical Multiply is
      // identical to the simplified form here. Dropping the `.simplify()` (a
      // recursion-doctrine site reachable from the rule path) is behavior-
      // preserving and avoids a nested simplification pass.
      if (x.op1.isNegative)
        return {
          value: x.engine.expr([
            'Multiply',
            ['Sqrt', x.op1.neg()],
            'ImaginaryUnit',
          ]),
          because: 'sqrt',
        };
      const val = x.op1.sqrt();
      if (isExact(numericValue(val))) return { value: val, because: 'sqrt' };
      // If the input is already non-exact (a float), return the computed value
      if (!isExact(x.op1.numericValue)) return { value: val, because: 'sqrt' };
      return undefined;
    }

    const op1 = x.op1;
    const op2 = x.op2;

    // If not both operands are numbers, we can't simplify
    if (!isNumber(op2)) return undefined;

    // If they're both small integers, we can simplify
    if (
      op1.isInteger &&
      op2.isInteger &&
      op1.re < SMALL_INTEGER &&
      op2.re < SMALL_INTEGER
    ) {
      if (x.operator === 'Power')
        return { value: x.op1.pow(x.op2), because: 'power' };
      if (x.operator === 'Root') {
        const val = x.op1.root(x.op2);
        if (isExact(numericValue(val)))
          return { value: x.op1.root(x.op2), because: 'root' };
      }
    }
    return undefined;
  },

  //
  // Sign
  //
  (x): RuleStep | undefined => {
    if (x.operator !== 'Sign') return undefined;
    const s = x.sgn;
    const ce = x.engine;
    if (s === undefined) return undefined;
    if (s === 'positive') return { value: ce.One, because: 'sign positive' };
    if (s === 'negative')
      return { value: ce.NegativeOne, because: 'sign negative' };
    if (s === 'zero') return { value: ce.Zero, because: 'sign zero' };
    if (s === 'unsigned') return { value: ce.NaN, because: 'sign unsinged' };
    return undefined;
  },

  //
  // Ln, Log (basic evaluation)
  //
  (x): RuleStep | undefined => {
    if (!isFunction(x)) return undefined;
    if (x.operator === 'Ln') {
      // Skip ln of non-integer rationals — simplifyLog decomposes ln(p/q) → ln(p) - ln(q)
      if (x.op1.operator === 'Rational' && x.op1.isInteger === false)
        return undefined;
      // Cost-gate exempt (log rewrites are mathematically preferred even when
      // structurally larger, e.g. ln(x^√2) -> √2·ln(x)): the
      // `purpose: 'transform'` tag replaces the former `because === 'ln'` match
      // in simplify.ts. The sibling `Log` branch (because 'log') carries the
      // same `purpose: 'transform'` tag.
      return { value: x.op1.ln(x.ops[1]), because: 'ln', purpose: 'transform' };
    }
    if (x.operator === 'Log') {
      const logBase = x.ops[1] ?? 10;
      // Skip edge cases that simplifyLog handles correctly:
      // base 0 or 1 -> NaN, base infinity -> special handling
      const baseExpr =
        typeof logBase === 'number' ? x.engine.number(logBase) : logBase;
      if (
        baseExpr.isSame(0) ||
        baseExpr.isSame(1) ||
        baseExpr.isInfinity === true
      )
        return undefined;
      // Skip edge cases that simplifyLog handles correctly
      if (x.op1.isSame(0)) return undefined;
      if (x.op1.isInfinity === true) return undefined;
      // Skip log_c(c^x) — simplifyLog returns x directly
      if (isFunction(x.op1, 'Power') && x.op1.op1?.isSame(baseExpr))
        return undefined;
      // Skip Power args — simplifyLog handles these with proper sign/abs tracking:
      // irrational exponents, non-integer rationals, and even exponents (need |x|)
      if (isFunction(x.op1, 'Power') && x.op1.op2) {
        const exp = x.op1.op2;
        if (
          exp.isRational === false ||
          (exp.isRational === true && exp.isInteger === false)
        )
          return undefined;
        if (exp.isEven === true) return undefined;
      }
      // Skip reciprocal bases (Rational(1,q)) — simplifyLog has a dedicated rule
      if (baseExpr.operator === 'Rational') {
        const bj = baseExpr.json;
        if (Array.isArray(bj) && bj[0] === 'Rational' && bj[1] === 1)
          return undefined;
      }
      // Skip Multiply args containing a factor that is Power(base, ...) —
      // simplifyLog has log_c(c^x * y) → x + log_c(y) rule
      if (isFunction(x.op1, 'Multiply')) {
        for (const factor of x.op1.ops) {
          if (isFunction(factor, 'Power') && factor.op1?.isSame(baseExpr))
            return undefined;
        }
      }
      // Skip Divide args containing base match in numerator or denominator —
      // simplifyLog has log_c(c^x/y) and log_c(y/c^x) rules
      if (isFunction(x.op1, 'Divide')) {
        const num = x.op1.op1;
        const denom = x.op1.op2;
        if (
          num?.operator === 'Power' &&
          isFunction(num) &&
          num.op1?.isSame(baseExpr)
        )
          return undefined;
        if (
          denom?.operator === 'Power' &&
          isFunction(denom) &&
          denom.op1?.isSame(baseExpr)
        )
          return undefined;
      }
      // Cost-gate exempt, like the `ln` branch above: `log_c(x^n) ->
      // n*log_c(x)` is the preferred form even though it scores larger (11 →
      // 13). This branch was previously left untagged only because the
      // original cost-gate whitelist did not name it — it was riding the
      // gate's growth tolerance instead.
      return { value: x.op1.ln(logBase), because: 'log', purpose: 'transform' };
    }
    return undefined;
  },

  //
  // Min/Max/Supremum/Infimum
  //
  // These operators are REDUCERS: a collection operand contributes its
  // elements, so `Max(L)` is the largest element of `L` and not `L`. The
  // extremum of ONE operand is that operand only when the operand is a
  // number. The test is that its type is a subtype of `number`, not that it
  // is "not a collection": a symbol with no declared type has the type
  // `unknown`, which admits a list, and `Max(x)` rewritten to `x` answered
  // the list itself once `x` was given one. `Max(Map(f, xs))` was rewritten
  // to `Map(f, xs)` by the same rule, a list where a number is meant, and the
  // rule for `Min(Map(Sin, RealNumbers))` of the Fungrim set never saw its
  // head.
  //
  // With no operand the input is empty, and the extremum of an empty input
  // is `NaN`, as `evaluate()` answers it.
  (x): RuleStep | undefined => {
    if (!isFunction(x)) return undefined;
    let because: string;
    switch (x.operator) {
      case 'Max':
        because = 'max';
        break;
      case 'Min':
        because = 'min';
        break;
      case 'Supremum':
        because = 'sup';
        break;
      case 'Infimum':
        because = 'inf';
        break;
      default:
        return undefined;
    }
    if (x.nops === 0) return { value: x.engine.NaN, because };
    if (x.nops !== 1) return undefined;
    const operand = x.op1;
    if (operand.isCollection === true) return undefined;
    if (!operand.type.matches('number')) return undefined;
    return { value: operand, because };
  },

  //
  // Derivative
  //
  (x): RuleStep | undefined => {
    if (!isFunction(x, 'Derivative')) return undefined;
    if (x.nops < 1 || x.nops > 2) return undefined;
    const ce = x.engine;
    const [f, degree] = x.ops;
    // `Derivative` is lazy, so the driver does not recurse into its operand —
    // simplifying the function operand here is the only place it happens. But
    // only emit a step when that actually changes `f`: returning a RuleStep
    // unconditionally re-fires this rule (Derivative → Derivative) and re-runs
    // a nested simplification on every pass for no benefit.
    const simplifiedF = f.simplify();
    if (simplifiedF.isSame(f)) return undefined;
    return {
      value: degree
        ? ce._fn('Derivative', [simplifiedF, degree])
        : ce._fn('Derivative', [simplifiedF]),
      because: 'derivative',
    };
  },

  //
  // Hypot
  //
  (x): RuleStep | undefined => {
    if (!isFunction(x, 'Hypot')) return undefined;
    // `hypot(+∞, NaN)` is `+∞`, but `√((+∞)² + NaN²)` is `NaN`: with a `NaN`
    // operand, the expression is left to the step for a `NaN` operand
    // (`handledNanOperand()` in `boxed-expression/simplify.ts`).
    if (x.ops.some((op) => isNumber(op) && op.isNaN === true)) return undefined;
    const ce = x.engine;
    return {
      value: ce.expr(['Sqrt', ['Add', ['Square', x.op1], ['Square', x.op2]]]),
      because: 'hypot(x,y) -> sqrt(x^2+y^2)',
    };
  },

  //
  // Congruent
  //
  (x): RuleStep | undefined => {
    if (!isFunction(x, 'Congruent')) return undefined;
    if (x.nops < 3) return undefined;
    // A congruence is a relation between integers: an operand that is known
    // not to be an integer leaves it as it is, as `evaluate` does. The real
    // residues of `Mod` would otherwise decide it (`Congruent(1/2, 2, 3)`
    // became `Equal(1/2, 2)`, `False`).
    if (x.ops.some((op) => op.isInteger === false)) return undefined;
    const ce = x.engine;
    // Sanctioned `.simplify()` (see the file header note): recurses only into
    // the Mod of the congruence operands and the resulting Equal, never the
    // Congruent itself, so it terminates.
    return {
      value: ce
        ._fn('Equal', [
          ce.function('Mod', [x.ops[0], x.ops[2]]).simplify(),
          ce.function('Mod', [x.ops[1], x.ops[2]]).simplify(),
        ])
        .simplify(),
      because: 'congruent',
    };
  },

  // Sum simplification (extracted to simplify-sum.ts)
  simplifySum,

  // Product simplification (extracted to simplify-product.ts)
  simplifyProduct,

  //
  // Constructible values of trig functions, and the exact values of the
  // hyperbolic functions at a literal (`sinh(0)`, `coth(0)`, `artanh(1)`)
  //
  (x): RuleStep | undefined => {
    if (!isFunction(x)) return undefined;
    const value = isConstructible(x)
      ? constructibleValues(x.operator, x.op1)
      : hyperbolicExactValue(x.operator, x.op1);
    if (!value) return undefined;
    return { value, because: 'constructible value' };
  },

  //
  // Inverse Function (i.e. sin^{-1})
  //
  (x): RuleStep | undefined => {
    if (!isFunction(x, 'InverseFunction')) return undefined;
    const value = processInverseFunction(x.engine, x.ops);
    if (!value) return undefined;
    return { value, because: 'inverse function' };
  },

  //
  // Arctan2
  //
  (expr): RuleStep | undefined => {
    if (!isFunction(expr, 'Arctan2')) return undefined;
    // See https://en.wikipedia.org/wiki/Argument_(complex_analysis)#Realizations_of_the_function_in_computer_languages
    // Mirror the evaluate handler (library/trigonometry.ts) with strict
    // three-valued sign discipline: only act on an === true / === false sign,
    // never collapse an undefined sign into a definite branch. When a needed
    // sign is unknown, return undefined so the Arctan2 is left symbolic.
    const [y, x] = expr.ops;
    const ce = expr.engine;

    // NaN in → NaN out. Not when the other operand can have an effect or
    // give an error (it is not pure, or its type is `error` or `never`):
    // `evaluate()` evaluates it first, and `Arctan2(NaN,
    // RuntimeError("boom"))` evaluates to the error.
    if (y.isNaN === true || x.isNaN === true) {
      if ([y, x].some((op) => op.isPure !== true || op.type.matches('error')))
        return undefined;
      return { value: ce.NaN, because: 'arctan2' };
    }

    // atan2 is a real-plane function: leave non-real operands symbolic.
    if ((isNumber(y) && y.isComplex) || (isNumber(x) && x.isComplex))
      return undefined;

    // Every angle below is built from `halfTurnAngle` — π rad / 180 deg /
    // 200 grad / 1/2 turn — so it is in the engine's current `angularUnit`,
    // exactly as the evaluate handler's values are (a raw `ce.Pi` answered
    // radians in degree mode).
    const halfTurn = halfTurnAngle(ce);

    // An infinite operand: the IEEE `atan2` values, from the SAME helper
    // the evaluate handler uses (`arctan2AtInfinity`, trigonometry.ts) —
    // one table, no drift between the routes. It declines when a needed
    // sign is not proven.
    if (y.isFinite === false || x.isFinite === false) {
      const v = arctan2AtInfinity(y, x, halfTurn, ce);
      return v === undefined ? undefined : { value: v, because: 'arctan2' };
    }
    if (y.isSame(0) && x.isSame(0))
      return { value: ce.Zero, because: 'arctan2' };
    if (y.isSame(0)) {
      if (x.isPositive === true) return { value: ce.Zero, because: 'arctan2' };
      if (x.isNegative === true) return { value: halfTurn, because: 'arctan2' };
      return undefined;
    }
    // x = 0 (and y ≠ 0): the angle is ±π/2
    if (x.isSame(0)) {
      if (y.isPositive === true)
        return { value: halfTurn.div(2), because: 'arctan2' };
      if (y.isNegative === true)
        return { value: halfTurn.div(-2), because: 'arctan2' };
      return undefined;
    }

    // General case: the bare Arctan(y/x) fallback is ONLY valid for x > 0.
    //   atan2(y, x) = atan(y/x)        if x > 0
    //               = atan(y/x) + π    if x < 0 and y ≥ 0
    //               = atan(y/x) − π    if x < 0 and y < 0
    // Reduce Arctan via evaluate (not simplify): evaluate folds constructible
    // values (Arctan(1) → π/4) while keeping non-constructible exact args
    // symbolic, matching the evaluate handler and avoiding awkward residues
    // like `π + arctan(-1)` that .simplify() would leave.
    if (x.isPositive === true)
      return {
        value: ce.function('Arctan', [y.div(x)]).evaluate(),
        because: 'arctan2',
      };
    if (x.isNegative === true) {
      const principal = ce.function('Arctan', [y.div(x)]).evaluate();
      if (y.isNonNegative === true)
        return { value: principal.add(halfTurn), because: 'arctan2' };
      if (y.isNegative === true)
        return { value: principal.sub(halfTurn), because: 'arctan2' };
    }
    // Sign of x (or of y, when x < 0) is indeterminate: leave as Arctan2.
    return undefined;
  },

  //
  // Logic
  //
  simplifyLogicFunction,

  //
  // Consolidated functional rules for better performance
  //
  // These functional rules replace ~200+ pattern-matching rules,
  // providing O(1) operator lookup instead of pattern matching overhead.
  //

  // Absolute value simplification
  simplifyAbs,
  simplifyAbsPower,
  simplifyEvenFunctionAbs,

  // Infinity-related simplifications
  simplifyInfinity,

  // Logarithm simplifications (advanced rules)
  simplifyLog,

  // Power-related simplifications
  simplifyPower,

  // Trigonometric simplifications
  simplifyTrig,

  // Hyperbolic trig simplifications
  simplifyHyperbolic,

  // A sum of circular or hyperbolic functions whose value does not depend on
  // the angles, such as cos(2x) + 2sin(x)² -> 1
  simplifyTrigSum,

  // An integer in a rounding function, a real in `Real`, `Imaginary` and
  // `Conjugate`, and a factor in `Divides`
  simplifyOperandFacts,

  // The inversion identity of ₂F₁(1, a; a + 1; w) between the terms of a sum
  simplifyHypergeometricSum,

  // Erfc(u) + Erfc(-u) -> 2 and the like, between two terms of a sum
  simplifyErfcSum,

  // f(u) and f(v) in two terms of a sum, for an odd or even f and an
  // argument v that is the negation of u: erf(a − b) + erf(b − a) -> 0
  simplifyOddEvenSum,

  // Odd special functions: f(-x) = -f(x), for `Negate(x)`, a finite negative
  // constant, or an argument written with a minus sign in front, such as
  // `−2x` (`negatedArgument()`). Each function is entire and odd,
  // so the identity is true for every complex x.
  (x): RuleStep | undefined => {
    if (!ODD_SPECIAL_FUNCTIONS.has(x.operator) || !isFunction(x))
      return undefined;
    if (x.nops !== 1) return undefined;
    const negated = negatedArgument(x.op1);
    if (!negated) return undefined;
    return oddEvenStep(x.operator, negated, true, x.engine);
  },

  // Division simplifications (includes factorial quotient and binomial detection)
  simplifyDivide,

  // Binomial/Choose identity simplifications
  simplifyBinomial,

  // Double-factorial → factorial reductions for integer 2n / 2n+1 arguments
  simplifyFactorial2,

  //
  // Power combination for 2+ operands in Multiply
  //
  (x): RuleStep | undefined => {
    if (!isFunction(x, 'Multiply') || x.ops.length < 2) return undefined;

    const ce = x.engine;
    type Group = {
      base: Expression;
      terms: Array<{ term: Expression; exp: Expression }>;
    };
    // Group ALL scalar terms by base (including unknown symbols)
    const baseGroups = new Map<string, Group>();
    const keyOf = baseKeys();
    const otherTerms: Expression[] = [];
    // The non-scalar terms (matrices and other collections), in the order of
    // the product. The matrix product is not commutative, so these terms keep
    // their order: `A·B·A` is not `A^2·B`. Only a run of adjacent terms with
    // the same base is combined (`A·A·B` is `A^2·B`). Scalar terms commute
    // with all terms, so they do not break a run. A term that is kept as it
    // is makes a group of one term.
    const nonScalarTerms: Group[] = [];
    let run: { key: string; group: Group } | undefined;

    // In a product that has a matrix (or another collection), a term whose
    // type does not exclude a matrix (`g(x)` with `g` a function that was not
    // declared, see `mayBeTensorProductOperand()`) is also a non-scalar term:
    // `A·g(x)·A` is not `A^2·g(x)`. In a product with no matrix, such a term
    // is a scalar, as before.
    // A term whose type admits a matrix value (`p: any`, `p:
    // broadcastable<number>`, see `typeMayHoldMatrix()`) counts too: with
    // two such terms the product may be a matrix product.
    const hasMatrix = x.ops.some(
      (t) =>
        hasCollectionShape(t) ||
        typeMayHoldMatrix(t) ||
        (isFunction(t, 'Power') && typeMayHoldMatrix(t.op1))
    );
    const mayBeMatrix = (t: Expression) =>
      hasMatrix && !hasCollectionShape(t) && mayBeTensorProductOperand(t);

    for (const term of x.ops) {
      let base: Expression;
      let exp: Expression;

      if (isFunction(term, 'Power')) {
        base = term.op1;
        exp = term.op2;
      } else if (isSymbol(term) || mayBeMatrix(term)) {
        // Bare symbol treated as base^1. A term that can be a matrix
        // (`g(x)`) is read as `g(x)^1` too, so that a run of adjacent equal
        // terms is combined below as for a matrix: `A·g(x)·g(x)·A` is
        // `A·g(x)^2·A`.
        base = term;
        exp = ce.One;
      } else {
        // Non-symbol, non-power terms (e.g., numbers) go to otherTerms. A
        // non-scalar term (`Transpose(A)`) keeps its position and ends the
        // current run.
        if (isCollectionShaped(term)) {
          nonScalarTerms.push({ base: term, terms: [{ term, exp: ce.One }] });
          run = undefined;
        } else otherTerms.push(term);
        continue;
      }

      // A power of a term that can be a matrix is kept as it is, and keeps
      // its position, unless the exponent is an exact integer literal, as
      // for a matrix: a non-integer or float power of a matrix
      // (`h(x)^{2.0}`) is element-wise. A run of adjacent powers with
      // exponents of the same sign is combined (`g(x)^{-1}·g(x)^{-1}` is
      // `g(x)^{-2}`). Two exponents of opposite signs are not combined:
      // `g(x)^2·g(x)^{-1}` is `g(x)` only when `g(x)` is invertible. This is
      // what `evaluate()` does (`tallyInOrder()` in `arithmetic-mul-div.ts`).
      if (mayBeMatrix(term) || mayBeMatrix(base)) {
        const sign = exactIntegerSign(exp);
        const baseKey = `${keyOf(base)}${sign}`;
        if (sign !== '' && run?.key === baseKey)
          run.group.terms.push({ term, exp });
        else if (sign !== '') {
          run = { key: baseKey, group: { base, terms: [{ term, exp }] } };
          nonScalarTerms.push(run.group);
        } else {
          nonScalarTerms.push({ base, terms: [{ term, exp }] });
          run = undefined;
        }
        continue;
      }

      // In a product with no matrix, a term that can be a matrix (`f(x)`) is
      // a scalar, and the integer powers of the same base are combined, as
      // `evaluate()` combines them: `f(x)^2·f(x)^{-1}` is `f(x)`. The test
      // `canCombineSameBase()` below does not combine them, because the type
      // of `f(x)` does not exclude a collection. A base that may be zero
      // (`z·f(x)` with `z` a constant of value 0) takes this path only with a
      // positive exponent: `(z·f(x))^2·(z·f(x))^{-1}` is `0·∞`, not `z·f(x)`,
      // and `canCombineSameBase()` refuses it.
      const scalarPowerOfPossibleMatrix =
        !hasMatrix &&
        exactIntegerSign(exp) !== '' &&
        (exactIntegerSign(exp) === '+' || !isConstantThatMayBeZero(base)) &&
        !hasCollectionShape(base) &&
        mayBeTensorProductOperand(base);

      const nonScalar =
        isCollectionShaped(term) ||
        isCollectionShaped(base) ||
        isCollectionShaped(exp);

      // A term that cannot be combined with another power of its base is
      // kept as it is. `canCombineSameBase()` states the conditions: the base
      // is not required to be non-zero, but no factor can be a matrix or
      // another collection (the matrix product is not element-wise, so
      // `Exp(A)·Exp(B) ≠ Exp(A+B)` for matrices), except a positive integer
      // power (`A·A` is `A^2`). The conditions apply to each term separately,
      // so the test is done here, before a numeric coefficient is split into
      // powers of the bases found (second pass below).
      if (
        !scalarPowerOfPossibleMatrix &&
        !canCombineSameBase(base, [exp], [term], 'product')
      ) {
        if (nonScalar) {
          nonScalarTerms.push({ base, terms: [{ term, exp }] });
          run = undefined;
        } else otherTerms.push(term);
        continue;
      }

      const baseKey = keyOf(base);
      if (nonScalar && !scalarPowerOfPossibleMatrix) {
        if (run?.key === baseKey) run.group.terms.push({ term, exp });
        else {
          run = { key: baseKey, group: { base, terms: [{ term, exp }] } };
          nonScalarTerms.push(run.group);
        }
        continue;
      }
      let group = baseGroups.get(baseKey);
      if (!group) {
        group = { base, terms: [] };
        baseGroups.set(baseKey, group);
      }
      group.terms.push({ term, exp });
    }

    // Second pass: try to decompose numeric coefficients as powers
    // of existing bases. E.g. 4·2^x → 2^(x+2) since 4 = 2^2.
    // Handles: multi-prime (12·2^x·3^x), negative (-4·2^x),
    // sqrt (√2·2^x), and rational (2^x/4) coefficients.
    let hasCombinations = false;
    for (let i = otherTerms.length - 1; i >= 0; i--) {
      const term = otherTerms[i];

      // --- Rational-radical terms: (num/den)·√radical → prime contributions ---
      // ExactNumericValue stores rational (Rational) and radical (number).
      // Decompose as: radical primes get e/2, |num| primes get e, den primes get -e.
      // A complex value (imaginary part non-zero) is not decomposed: its
      // prime decomposition would only keep the real part.
      if (isNumber(term)) {
        const nv = term.numericValue;
        if (
          nv instanceof ExactNumericValue &&
          !nv.isComplex &&
          nv.radical > 1 &&
          canFactor(Number(nv.rational[0])) &&
          canFactor(Number(nv.rational[1]))
        ) {
          const rational = nv.rational;
          const num = Number(rational[0]);
          const den = Number(rational[1]);

          // Build merged prime→exponent map from all three sources
          const primeExps = new Map<number, [number, number]>(); // prime → [numerator, denominator]

          // Radical primes: contribute e/2
          const radFactors = primeFactors(nv.radical);
          for (const [p, e] of Object.entries(radFactors)) {
            if (p === '1') continue;
            const pn = Number(p);
            const [curNum, curDen] = primeExps.get(pn) ?? [0, 1];
            // curNum/curDen + e/2 = (curNum*2 + e*curDen) / (curDen*2)
            primeExps.set(pn, [curNum * 2 + e * curDen, curDen * 2]);
          }

          // Numerator primes: contribute e
          const absNum = Math.abs(num);
          if (absNum > 1) {
            const numFactors = primeFactors(absNum);
            for (const [p, e] of Object.entries(numFactors)) {
              if (p === '1') continue;
              const pn = Number(p);
              const [curNum, curDen] = primeExps.get(pn) ?? [0, 1];
              primeExps.set(pn, [curNum + e * curDen, curDen]);
            }
          }

          // Denominator primes: contribute -e
          if (den > 1) {
            const denFactors = primeFactors(den);
            for (const [p, e] of Object.entries(denFactors)) {
              if (p === '1') continue;
              const pn = Number(p);
              const [curNum, curDen] = primeExps.get(pn) ?? [0, 1];
              primeExps.set(pn, [curNum - e * curDen, curDen]);
            }
          }

          // Check all primes have matching bases
          const allMatch =
            primeExps.size > 0 &&
            [...primeExps.keys()].every((p) =>
              baseGroups.has(JSON.stringify(ce.number(p).json))
            );

          if (allMatch) {
            for (const [p, [expNum, expDen]] of primeExps) {
              const baseKey = JSON.stringify(ce.number(p).json);
              const group = baseGroups.get(baseKey)!;
              // Simplify the fraction
              const g = gcd(Math.abs(expNum), expDen);
              const sn = expNum / g;
              const sd = expDen / g;
              group.terms.push({
                term,
                exp: sd === 1 ? ce.number(sn) : ce.number([sn, sd]),
              });
            }
            otherTerms.splice(i, 1);
            if (num < 0) otherTerms.push(ce.NegativeOne);
            hasCombinations = true;
            continue;
          }
        }
      }

      if (!isNumber(term)) continue;

      // --- Integer coefficients (positive and negative) ---
      // The coefficient itself must be an integer: the double of an exact
      // rational such as `(2·10³⁰ + 1)/10³⁰` is the integer 2.
      const n = term.re;
      if (term.isInteger === true && canFactor(n) && Math.abs(n) > 1) {
        const absN = Math.abs(n);
        const factors = primeFactors(absN);
        const primes = Object.keys(factors).filter((k) => k !== '1');

        // All primes in the factorization must have a matching base
        if (
          primes.length > 0 &&
          primes.every((p) =>
            baseGroups.has(JSON.stringify(ce.number(Number(p)).json))
          )
        ) {
          for (const p of primes) {
            const e = factors[Number(p)];
            const baseKey = JSON.stringify(ce.number(Number(p)).json);
            const group = baseGroups.get(baseKey)!;
            group.terms.push({ term, exp: ce.number(e) });
          }
          otherTerms.splice(i, 1);
          if (n < 0) otherTerms.push(ce.NegativeOne);
          hasCombinations = true;
          continue;
        }
      }

      // --- Rational coefficients (num/den) ---
      const num = term.numerator?.re;
      const den = term.denominator?.re;
      if (
        num !== undefined &&
        den !== undefined &&
        canFactor(num) &&
        canFactor(den) &&
        den > 1
      ) {
        const absNum = Math.abs(num);
        const numFactors = absNum > 1 ? primeFactors(absNum) : {};
        const denFactors = primeFactors(den);

        // Collect all primes from both numerator and denominator
        const allPrimes = new Set([
          ...Object.keys(numFactors).filter((k) => k !== '1'),
          ...Object.keys(denFactors).filter((k) => k !== '1'),
        ]);

        if (
          allPrimes.size > 0 &&
          [...allPrimes].every((p) =>
            baseGroups.has(JSON.stringify(ce.number(Number(p)).json))
          )
        ) {
          for (const p of allPrimes) {
            const pNum = Number(p);
            const posExp = numFactors[pNum] ?? 0;
            const negExp = denFactors[pNum] ?? 0;
            const baseKey = JSON.stringify(ce.number(pNum).json);
            const group = baseGroups.get(baseKey)!;
            group.terms.push({ term, exp: ce.number(posExp - negExp) });
          }
          otherTerms.splice(i, 1);
          if (num < 0) otherTerms.push(ce.NegativeOne);
          hasCombinations = true;
        }
      }
    }

    // The powers of a base that can be negative are kept when the sum of
    // their exponents has another value (`canAddExponents()`)
    for (const [key, { base, terms }] of baseGroups) {
      if (
        terms.length > 1 &&
        !canAddExponents(
          base,
          terms.map((t) => t.exp)
        )
      ) {
        otherTerms.push(...terms.map((t) => t.term));
        baseGroups.delete(key);
      }
    }

    // Any other group with two or more terms is combined: a term that cannot
    // be combined was put in `otherTerms`, or in a group of one term, by the
    // first pass. Adding the exponents
    // assumes that they commute (ab = ba), which is true for every scalar
    // exponent (see `canCombineSameBase()`).
    for (const group of baseGroups.values()) {
      if (group.terms.length > 1) hasCombinations = true;
    }
    for (const group of nonScalarTerms) {
      if (group.terms.length > 1) hasCombinations = true;
    }

    if (!hasCombinations) return undefined;

    // Build result: the scalar terms first, then the non-scalar terms in
    // their order in the product
    const resultTerms: Expression[] = [...otherTerms];

    for (const group of [...baseGroups.values(), ...nonScalarTerms]) {
      if (group.terms.length === 1) {
        // Single term, keep as-is
        resultTerms.push(group.terms[0].term);
      } else {
        // Multiple terms with same base - combine exponents
        // `add()` collects the like terms (`x + 2x`) and keeps the exact forms
        // (`1 + √2`)
        const summedExp = add(...group.terms.map((t) => t.exp));

        if (summedExp.isSame(0)) {
          resultTerms.push(ce.One);
        } else if (summedExp.isSame(1)) {
          resultTerms.push(group.base);
        } else if (isCollectionShaped(group.base)) {
          // A positive integer power of a matrix: the canonical form is the
          // matrix power `MatrixPower(A, n)`
          resultTerms.push(ce.function('Power', [group.base, summedExp]));
        } else {
          resultTerms.push(ce._fn('Power', [group.base, summedExp]));
        }
      }
    }

    // Cost-gate exempt (power combination is mathematically preferred even when
    // structurally larger, e.g. -4·2^x -> -2^(x+2)): the `purpose: 'transform'`
    // tag replaces the former `combined powers` label match in simplify.ts.
    if (resultTerms.length === 0)
      return {
        value: ce.One,
        because: 'combined powers',
        purpose: 'transform',
      };
    if (resultTerms.length === 1)
      return {
        value: resultTerms[0],
        because: 'combined powers',
        purpose: 'transform',
      };
    return {
      value: ce._fn('Multiply', resultTerms),
      because: 'combined powers with same base',
      purpose: 'transform',
    };
  },
];

/**
 * `'+'` or `'-'` when `exp` is an exact integer literal other than 0, with
 * its sign; otherwise `''`.
 */
function exactIntegerSign(exp: Expression): '+' | '-' | '' {
  if (!isNumber(exp) || !exp.isExact || exp.isInteger !== true) return '';
  if (exp.isPositive === true) return '+';
  if (exp.isNegative === true) return '-';
  return '';
}

// `primeFactors()` accepts only integers smaller than
// `Number.MAX_SAFE_INTEGER`. A larger machine number (for example `1e30`, the
// value of `10^30`) is not exactly representable, and a value such as
// `10^30 * sqrt(2)` or `10^30 / 3` rounds to an integer-valued float although
// it is not an integer. The power-combination rule must skip such coefficients.
function canFactor(n: number): boolean {
  return Number.isInteger(n) && Math.abs(n) < Number.MAX_SAFE_INTEGER;
}

// Helper function to check if a value is exact
function isExact(n: number | NumericValue | undefined): boolean {
  if (n === undefined) return false;
  if (typeof n === 'number') return Number.isInteger(n);
  return n.isExact;
}

//
// Helper functions for relational operators and system of equations
//

function simplifyRelationalOperator(expr: Expression): RuleStep | undefined {
  const h = expr.operator;
  if (!isInequalityOperator(h) && !isEquationOperator(h)) return undefined;

  const originalExpr = expr;

  const ce = expr.engine;

  //
  // 1/ Simplify both sides of the relational operator
  //

  if (!isFunction(expr)) return undefined;
  // A chain of three or more operands (`x < z < y`) only gets its operands
  // simplified: the steps below read the first two operands only, and they
  // dropped the others (`Less(x, z, y)` became `Less(x, z)`).
  // A chain of number literals is decided by `evaluate()`, as a relation of
  // two numbers is below.
  // Sanctioned `.simplify()` (see the file header note): each operand of the
  // chain is a proper sub-expression.
  if (expr.nops !== 2) {
    const chainOps = expr.ops;
    const ops = chainOps.map((op) => op.simplify());
    const chain = ce._fn(h, ops);
    if (ops.every((op) => isNumber(op))) {
      const value = chain.evaluate();
      if (isSymbol(value, 'True') || isSymbol(value, 'False'))
        return { value, because: 'relation of numbers' };
    }
    if (ops.every((op, i) => op.isSame(chainOps[i]))) return undefined;
    return { value: chain, because: 'simplify-relational-operator' };
  }
  // Sanctioned `.simplify()` (see the file header note): each side of the
  // relation is a proper sub-expression, so this terminates by induction.
  const op1 = expr.op1.simplify();
  const op2 = expr.op2.simplify();
  expr = ce._fn(expr.operator, [op1, op2]);

  // A relation between two number literals is a truth value, not an
  // equation to factor: `3 = 3` is `True`, where the factoring below gave
  // `1 == 1` (both sides divided by their common factor). The value comes
  // from `evaluate()`, which decides the relation; a relation it leaves
  // undecided (an order relation with a complex operand, `i < 1`) is kept
  // as it is.
  if (isNumber(op1) && isNumber(op2)) {
    const value = expr.evaluate();
    if (isSymbol(value, 'True') || isSymbol(value, 'False'))
      return { value, because: 'relation of two numbers' };
    return undefined;
  }

  //
  // 2/ Try to factor terms across the relational operator
  //   2x < 4t -> x < 2t
  //
  expr = factor(expr) ?? expr;
  // `factor()` folds a relation of two closed residue classes to its truth
  // value (`residueFoldOrKeep()`): that value is the result.
  if (!isRelationalOperator(expr.operator))
    return { value: expr, because: 'simplify-relational-operator' };
  if (isFunction(expr) && expr.nops === 2) {
    // Try f(x) < g(x) -> f(x) - g(x) < 0
    // Only for two sides that can be numbers: the difference of two points
    // (or matrices, or quantities) is a point, which is never equal to the
    // number 0, and the difference of two strings is `NaN`. A side typed
    // `scalar` or `expression` is also kept as written: its value may be a
    // string or a point. So are the sides that compute with an operand whose
    // declared type also admits another value than a number: `3p = 2p` with
    // `p` declared `any` is true when `p` is the point (0, 0), and `p = 0` is
    // false.
    if (
      !expr.op2.isSame(0) &&
      typeMayHoldNumber(expr.op1) &&
      typeMayHoldNumber(expr.op2) &&
      !mayHoldNonNumber(expr.op1) &&
      !mayHoldNonNumber(expr.op2)
    ) {
      const difference = expr.op1.sub(expr.op2);
      // Two sides that cancel (`f(a) = f(a)`) are kept as they are, as
      // `x = x` is: the relation is not replaced by `0 = 0`.
      if (!difference.isSame(0)) {
        const alt = factor(ce._fn(expr.operator, [difference, ce.Zero]));
        // Pick the cheapest (simplest) of the two
        if (ce.costFunction(alt) < ce.costFunction(expr)) expr = alt;
      }
    }
  }

  if (expr.isSame(originalExpr)) return undefined;

  return { value: expr, because: 'simplify-relational-operator' };
}

function simplifySystemOfEquations(expr: Expression): RuleStep | undefined {
  if (!isFunction(expr, 'List')) return undefined;

  // Check if every element is an equation or inequality
  if (
    !expr.ops.every(
      (x) => isEquationOperator(x.operator) || isInequalityOperator(x.operator)
    )
  )
    return undefined;

  // The result is a list of simplified equations and inequalities
  // @todo: could also resolve it... See https://github.com/cortex-js/compute-engine/issues/189

  const ce = expr.engine;
  const simplified = expr.ops.map((x) => x.simplify());
  // Only emit a step when simplifying an equation actually changes it; an
  // unconditional RuleStep re-fires this rule on every pass.
  if (simplified.every((s, i) => s.isSame(expr.ops[i]))) return undefined;
  return {
    value: ce.function('List', simplified),
    because: 'simplify-system-of-equations',
  };
}
