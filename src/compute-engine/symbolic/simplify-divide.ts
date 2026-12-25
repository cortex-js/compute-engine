import type { Expression, RuleStep } from '../global-types.js';
import { isFunction, isNumber } from '../boxed-expression/type-guards.js';
import { asRational } from '../boxed-expression/numerics.js';
import { matchRadicandInDenominator } from '../boxed-expression/radicand-in-denominator.js';
import {
  mayBeProductWithMatrix,
  typeMayHoldMatrix,
} from '../boxed-expression/matrix-operand.js';
import { baseOffset } from './simplify-factorial.js';
import { isCollectionShaped } from '../collection-utils.js';
import { isMergeable } from '../boxed-expression/effects-of.js';
import {
  holdsErrorAtInfinity,
  isConstantThatMayBeZero,
} from '../boxed-expression/maybe-zero.js';
import { canCombineSameBase } from './simplify-power.js';

/**
 * Division simplification rules consolidated from simplify-rules.ts.
 *
 * Patterns:
 * - a/a -> 1 (when a ≠ 0)
 * - 1/(1/a) -> a (when a ≠ 0)
 * - a/(1/b) -> a*b (when b ≠ 0)
 * - a/(b/c) -> a*c/b (when c ≠ 0)
 * - 0/a -> 0 (when a ≠ 0)
 * - n!/k! -> partial product (concrete integers)
 * - n!/k! -> (k+1)(k+2)...n (symbolic, small constant diff)
 * - n!/(k!(n-k)!) -> Binomial(n, k)
 *
 * IMPORTANT: Do not call .simplify() on results to avoid infinite recursion.
 */

export function simplifyDivide(x: Expression): RuleStep | undefined {
  if (!isFunction(x, 'Divide')) return undefined;

  const num = x.op1;
  const denom = x.op2;

  if (!num || !denom) return undefined;

  const ce = x.engine;

  // 0/0 -> NaN
  if (num.isSame(0) && denom.isSame(0)) {
    return { value: ce.NaN, because: '0/0 -> NaN' };
  }

  // 0/a -> 0 when a ≠ 0
  // Note: be conservative with constant (no-unknown) denominators, since they
  // may simplify/evaluate to 0 (e.g. 1-1) and we want to avoid 0/(1-1) -> 0.
  // Those cases can be handled by an explicit preliminary evaluation.
  // A divisor that is a collection by its type (`L: list<real>`) gives a list
  // of zeros of its length, not the scalar `0`. A divisor that is a constant
  // whose value may be zero (`isConstantThatMayBeZero()`) keeps the quotient:
  // `0/z` with `z` a constant of value 0 is `0/0`. So does a divisor whose
  // evaluation gives an error (`0/sin(∞·x)`).
  if (
    num.isSame(0) &&
    denom.isSame(0) === false &&
    !isConstantThatMayBeZero(denom) &&
    !holdsErrorAtInfinity(denom) &&
    (isNumber(denom) || denom.symbols.length !== 0) &&
    !isCollectionShaped(denom)
  ) {
    return { value: ce.Zero, because: '0/a -> 0' };
  }

  // a/a -> 1 when a ≠ 0 and a is finite (∞/∞ is indeterminate). Not for a
  // collection: `[x]/[x]` is the list `[1]`, which the element-wise
  // evaluation gives, not the number 1. The same applies to an operand whose
  // type admits a matrix (`Y·Z` with `Y` and `Z` typed `any`). Not for an
  // operand that draws: the two occurrences of `r(x)` (with `r` a function
  // with the `random` effect) in `r(x)/r(x)` are two independent values. Not
  // for a constant whose value may be zero (`isConstantThatMayBeZero()`):
  // `z/z` with `z` a constant of value 0 is `0/0`.
  if (
    num.isSame(denom) &&
    num.isSame(0) === false &&
    !isConstantThatMayBeZero(num) &&
    num.isInfinity !== true &&
    (isNumber(num) || num.symbols.length !== 0) &&
    !isCollectionShaped(num) &&
    !typeMayHoldMatrix(num) &&
    isMergeable(num)
  ) {
    return { value: ce.One, because: 'a/a -> 1' };
  }

  // ∞/∞ -> NaN (indeterminate form)
  if (num.isInfinity && denom.isInfinity) {
    return { value: ce.NaN, because: 'inf/inf -> NaN' };
  }

  // Check if denominator is a Divide expression
  if (isFunction(denom, 'Divide')) {
    const denomNum = denom.op1;
    const denomDenom = denom.op2;

    if (!denomNum || !denomDenom) return undefined;

    // The quotient by a matrix is element-wise, and the product of two
    // matrices is not: `a/(1/b)` is not `a*b` when both can be matrices
    if (mayBeProductWithMatrix(num, denomDenom)) return undefined;

    // 1/(1/a) -> a when a ≠ 0
    if (num.isSame(1) && denomNum.isSame(1) && denomDenom.isSame(0) === false) {
      return { value: denomDenom, because: '1/(1/a) -> a' };
    }

    // a/(1/b) -> a*b when b ≠ 0
    if (denomNum.isSame(1) && denomDenom.isSame(0) === false) {
      return { value: num.mul(denomDenom), because: 'a/(1/b) -> a*b' };
    }

    // a/(b/c) -> a*c/b when c ≠ 0
    if (denomDenom.isSame(0) === false) {
      return {
        value: num.mul(denomDenom).div(denomNum),
        because: 'a/(b/c) -> a*c/b',
      };
    }
  }

  // Power(base, a) / Power(base, b) -> Power(base, a - b)
  // This covers cases like x^{sqrt(2)} / x^3 -> x^{sqrt(2)-3}
  // where the exponents are not rational and can't be combined during
  // canonicalization
  {
    let numBase: Expression | undefined;
    let numExp: Expression | undefined;
    let denomBase: Expression | undefined;
    let denomExp: Expression | undefined;

    if (isFunction(num, 'Power')) {
      numBase = num.op1;
      numExp = num.op2;
    } else {
      numBase = num;
      numExp = ce.One;
    }
    if (isFunction(denom, 'Power')) {
      denomBase = denom.op1;
      denomExp = denom.op2;
    } else {
      denomBase = denom;
      denomExp = ce.One;
    }

    // Not for a matrix or another collection: see `canCombineSameBase()`.
    if (
      numBase &&
      denomBase &&
      numBase.isSame(denomBase) &&
      canCombineSameBase(
        numBase,
        [numExp!, denomExp!],
        [num, denom],
        'quotient'
      )
    ) {
      // Only apply when at least one exponent is non-rational (symbolic)
      // Rational cases are already handled by canonicalization
      if (!asRational(numExp!) || !asRational(denomExp!)) {
        const diffExp = ce.function('Add', [numExp!, denomExp!.neg()]);
        if (diffExp.isSame(0))
          return { value: ce.One, because: 'x^a/x^a -> 1' };
        if (diffExp.isSame(1))
          return { value: numBase, because: 'x^a/x^b -> x when a-b=1' };
        return {
          value: ce._fn('Power', [numBase, diffExp]),
          because: 'x^a/x^b -> x^(a-b)',
        };
      }
    }
  }

  // √P·m/(P·q) -> m/(q·√P)
  const radicandStep = radicandOutOfDenominator(x);
  if (radicandStep) return radicandStep;

  // ── Factorial quotient: Factorial(a) / Factorial(b) ──
  if (
    num.operator === 'Factorial' &&
    denom.operator === 'Factorial' &&
    isFunction(num) &&
    isFunction(denom)
  ) {
    const a = num.op1;
    const b = denom.op1;

    // Concrete integer case: compute partial product directly
    if (
      isNumber(a) &&
      isNumber(b) &&
      a.isInteger &&
      b.isInteger &&
      a.isNonNegative &&
      b.isNonNegative
    ) {
      const aVal = BigInt(Math.trunc(a.re));
      const bVal = BigInt(Math.trunc(b.re));
      const diff = aVal > bVal ? aVal - bVal : bVal - aVal;
      if (diff > 1000n) return undefined; // cap to avoid huge loops
      if (aVal >= bVal) {
        // n!/k! = (k+1)(k+2)...n
        let result = 1n;
        for (let i = bVal + 1n; i <= aVal; i++) result *= i;
        return { value: ce.number(result), because: 'n!/k! partial product' };
      } else {
        // n < k: n!/k! = 1/((n+1)(n+2)...k)
        let result = 1n;
        for (let i = aVal + 1n; i <= bVal; i++) result *= i;
        return {
          value: ce.number([1n, result]),
          because: 'n!/k! -> 1/(partial product)',
        };
      }
    }

    // Symbolic case: check if a and b differ by a small integer constant.
    // Not for a base that draws: the two occurrences of `r(t)` in
    // `r(t)!/(r(t) − 1)!` (with `r` a function with the `random` effect) are
    // two independent values.
    const aBO = baseOffset(a);
    const bBO = baseOffset(b);
    if (aBO && bBO && aBO.base.isSame(bBO.base) && isMergeable(aBO.base)) {
      const d = aBO.offset - bBO.offset;
      if (Number.isInteger(d) && d >= 1 && d <= 8) {
        // a!/b! = (b+1)(b+2)...a
        let product: Expression = b.add(ce.One);
        for (let i = 2; i <= d; i++) {
          product = product.mul(b.add(ce.number(i)));
        }
        return { value: product, because: 'n!/k! -> (k+1)..n' };
      }
      if (Number.isInteger(d) && d <= -1 && d >= -8) {
        // a < b: a!/b! = 1/((a+1)(a+2)...b)
        let product: Expression = a.add(ce.One);
        for (let i = 2; i <= -d; i++) {
          product = product.mul(a.add(ce.number(i)));
        }
        return {
          value: ce.One.div(product),
          because: 'n!/k! -> 1/((n+1)..k)',
        };
      }
    }
  }

  // ── Binomial detection: n! / (k! * (n-k)!) → Binomial(n, k) ──
  if (
    isFunction(num, 'Factorial') &&
    denom.operator === 'Multiply' &&
    isFunction(denom)
  ) {
    const n = num.op1;
    const factorialOps = denom.ops.filter((op) => isFunction(op, 'Factorial'));
    const otherOps = denom.ops.filter((op) => !isFunction(op, 'Factorial'));

    if (
      factorialOps.length === 2 &&
      otherOps.length === 0 &&
      isFunction(factorialOps[0]) &&
      isFunction(factorialOps[1])
    ) {
      const k = factorialOps[0].op1;
      const m = factorialOps[1].op1;

      // Check if k + m = n (numeric)
      if (isNumber(n) && isNumber(k) && isNumber(m) && k.re + m.re === n.re) {
        // Use the smaller of k, m for efficiency
        const smaller = k.re <= m.re ? k : m;
        return {
          value: ce._fn('Binomial', [n, smaller]),
          because: 'n!/(k!(n-k)!) -> Binomial',
        };
      }

      // Symbolic: check if k + m structurally equals n. Not when a draw
      // occurs in `n`, `k` or `m`: the test reads the occurrences of
      // `r(t)` in `r(t)!/(k!·(r(t) − k)!)` (with `r` a function with the
      // `random` effect) as one value, where they are two independent
      // values.
      const sum = k.add(m);
      if (sum.isSame(n) && isMergeable(num) && isMergeable(denom)) {
        return {
          value: ce._fn('Binomial', [n, k]),
          because: 'n!/(k!(n-k)!) -> Binomial',
        };
      }
    }
  }

  return undefined;
}

/**
 * `√P·m/(P·q) -> m/(q·√P)`: a square root in the numerator whose radicand
 * `P` is a factor of the denominator moves to the denominator. The identity
 * `√P/P = 1/√P` holds for every `P ≠ 0`, since `√P·√P = P` for the
 * principal root; at `P = 0` neither side is defined.
 *
 * The match is `matchRadicandInDenominator()`: `√(a·t)/(a·t²)` is
 * `1/(t·√(a·t))`, so that it cancels with the term `1/(t·√(a·t))` of a sum.
 * A single base is matched too: `√x/x` and `√(x+1)/(x+1)` are `1/√x` and
 * `1/√(x+1)`. Each base of the radicand must be one that a quotient can
 * divide out (`canCombineSameBase()`): not a matrix, a draw or a constant
 * that may be zero.
 *
 * Returns `undefined` when the rule does not apply.
 */
function radicandOutOfDenominator(x: Expression): RuleStep | undefined {
  const match = matchRadicandInDenominator(x);
  if (!match || !isFunction(x)) return undefined;
  const ce = x.engine;
  const operands = [x.op1, x.op2];
  if (
    !match.bases.every((b) =>
      canCombineSameBase(b, [ce.One], operands, 'quotient')
    )
  )
    return undefined;

  const newNum =
    match.m.length === 0 ? ce.One : ce.function('Multiply', match.m);
  const newDenom = ce.function('Multiply', [...match.q, match.root]);
  return {
    value: ce.function('Divide', [newNum, newDenom]),
    because: '√P·m/(P·q) -> m/(q·√P)',
  };
}
