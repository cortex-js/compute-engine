import type { Expression } from '../global-types.js';
import { sortOperands } from './order.js';
import { isContinuationOperand, isFunction, isNumber } from './type-guards.js';

/**
 * If `arg` is the negation of a value `a`, return `{ inner: a, transform }`,
 * else `undefined`.
 * The odd and even function rules use it to move the sign out of the
 * argument: f(-a) = -f(a) or f(-a) = f(a).
 *
 * Five forms are a negation:
 * - `Negate(a)`, the canonical form of `-a` for a non-numeric `a`.
 * - A finite negative real number literal `-c`. Then `a` is `c`. This form
 *   is necessary to cancel `f(1) - f(-1)` to `2f(1)`.
 * - A pure imaginary literal with a negative imaginary part (`-i`), so that
 *   `sin(-i) + sin(i)` cancels.
 * - A finite constant with a negative value that is not one literal
 *   (`−3 + 2√2`, `−1/(3 + 2√2)`): an expression with no unknowns whose sign
 *   is known. Then `a` is its negation.
 * - An expression with unknowns that is written with a minus sign
 *   (`isWrittenNegative()`) and that is not a `Negate`: a product with a
 *   factor that is written so (`−2x`, `2(−a − c)`), a sum whose every term is
 *   written so (`−a − c`) or a quotient whose numerator or denominator is
 *   written so (`(−a − c)/d`).
 *   Then `a` is its negation (`2x`, `a + c`, `(a + c)/d`), so that
 *   `erf((a + c)/d) + erf((−a − c)/d)` cancels.
 *
 * `transform` is true for every form but `Negate(a)`. Its rewrite
 * `f(-c) -> -f(c)` can make the cost larger by one (`sin(-1/2)` has a
 * smaller cost than `-sin(1/2)`, `sin(−2x)` than `−sin(2x)`), so the caller
 * marks that step `purpose: 'transform'`: a positive argument is the normal
 * form, also when it does not make the cost smaller.
 */
export function negatedArgument(
  arg: Expression
): { inner: Expression; transform: boolean } | undefined {
  if (isFunction(arg, 'Negate')) return { inner: arg.op1, transform: false };
  if (isNumber(arg) && arg.isNegative === true && arg.isFinite === true)
    return { inner: arg.neg(), transform: true };
  // A pure imaginary literal with a negative imaginary part (`-i`, `-2i`) is
  // the negation of the positive one. It has no sign (`isNegative` is
  // undefined for a complex number), so it is read from its parts.
  if (isNumber(arg) && arg.isFinite === true && arg.re === 0 && arg.im < 0)
    return { inner: arg.neg(), transform: true };
  if (!isFunction(arg)) return undefined;
  // A constant with a negative value that is not one number literal:
  // `−3 + 2√2` or `−1/(3 + 2√2)`. Its terms cannot fold into one literal,
  // but its sign is known.
  if (arg.unknowns.length === 0) {
    if (arg.isPure !== true || arg.isFinite !== true || arg.isNegative !== true)
      return undefined;
    // The negation of a call (`Sin(4)`, whose value is negative) is written
    // `Negate(Sin(4))`, which the first case reads back as `Sin(4)`: the
    // rewrite would run in a circle.
    const inner = arg.neg();
    if (isFunction(inner, 'Negate')) return undefined;
    return { inner, transform: true };
  }
  // An expression with unknowns written with a minus sign. The rewrite ends,
  // because each step removes at least one sign and adds none.
  if (!isWrittenNegative(arg)) return undefined;
  return { inner: withoutMinusSign(arg), transform: true };
}

/**
 * The negation of `expr`, for which `isWrittenNegative()` is true, made by
 * removing the minus sign where it is written: `c(−a − b)` gives `c(a + b)`.
 *
 * `expr.neg()` is not used, because it puts the sign of a product in its
 * number literal: `2(−a − b)` gives `−2(−a − b)`, which has one sign more.
 *
 * Only one factor of a product, or one part of a quotient, loses its sign, so
 * `(−a − b)(−c − d)` takes two steps, and the two changes of sign cancel.
 */
function withoutMinusSign(expr: Expression): Expression {
  if (!isFunction(expr)) return expr.neg();
  const ce = expr.engine;
  switch (expr.operator) {
    case 'Negate':
      return expr.op1;
    case 'Multiply': {
      const i = expr.ops.findIndex(isWrittenNegative);
      const factor = withoutMinusSign(expr.ops[i]);
      const factors = factor.isSame(1)
        ? expr.ops.filter((_, j) => j !== i)
        : expr.ops.map((x, j) => (j === i ? factor : x));
      if (factors.length === 1) return factors[0];
      // The order of the operands of a product or a sum with an ellipsis is
      // its pattern, so they are not sorted.
      if (expr.ops.some((x) => isContinuationOperand(x)))
        return ce._fn('Multiply', factors);
      return ce._fn('Multiply', sortOperands('Multiply', factors));
    }
    case 'Add': {
      const terms = expr.ops.map(withoutMinusSign);
      if (expr.ops.some((x) => isContinuationOperand(x)))
        return ce._fn('Add', terms);
      return ce._fn('Add', sortOperands('Add', terms));
    }
  }
  // A quotient: the sign is in the numerator or in the denominator.
  if (isWrittenNegative(expr.op1))
    return withoutMinusSign(expr.op1).div(expr.op2);
  return expr.op1.div(withoutMinusSign(expr.op2));
}

/**
 * True when `expr` is written with a minus sign: `Negate(a)`, a finite
 * negative real number literal, a product with a factor that is written so
 * (`−2x`, `c(−a − b)`), a sum whose every term is written so (`−a − 2c`), or
 * a quotient whose numerator or denominator is written so (`(−a − c)/d`,
 * `a/(−c − d)`). The test reads the form only, not the value: `−a` is
 * written negative whatever the sign of `a`.
 *
 * A product with an ellipsis (`−2 · 4 · … · 2n`) is a notation: only the sign
 * of its first factor, when that is a number literal, is the sign of the
 * product.
 */
function isWrittenNegative(expr: Expression): boolean {
  if (isNumber(expr)) return expr.isNegative === true && expr.isFinite === true;
  if (!isFunction(expr)) return false;
  switch (expr.operator) {
    case 'Negate':
      return true;
    case 'Multiply':
      if (isNumber(expr.op1) && isWrittenNegative(expr.op1)) return true;
      if (expr.ops.some((x) => isContinuationOperand(x))) return false;
      return expr.ops.some(isWrittenNegative);
    case 'Add':
      return expr.ops.every(isWrittenNegative);
    case 'Divide':
      return isWrittenNegative(expr.op1) || isWrittenNegative(expr.op2);
  }
  return false;
}
