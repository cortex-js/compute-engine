import type { Expression } from '../global-types.js';
import { isFunction, isNumber } from './type-guards.js';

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
 * - An expression with unknowns that is written with a minus sign in front
 *   (`isWrittenNegative()`) and that is not a `Negate`: a product by a
 *   negative number literal (`−2x`), a sum whose every term is written so
 *   (`−a − c`) or a quotient whose numerator is written so (`(−a − c)/d`).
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
  // An expression with unknowns written with a minus sign in front. Its
  // negation must not be written so, or the rewrite would run in a circle.
  if (!isWrittenNegative(arg)) return undefined;
  const inner = arg.neg();
  if (isWrittenNegative(inner)) return undefined;
  return { inner, transform: true };
}

/**
 * True when `expr` is written with a minus sign in front: `Negate(a)`, a
 * finite negative real number literal, a product whose first factor is one
 * (`−2x`, `−x/2`), a sum whose every term is written so (`−a − 2c`), or a
 * quotient whose numerator is written so and whose denominator is not
 * (`(−a − c)/d`). The test reads the form only, not the value: `−a` is
 * written negative whatever the sign of `a`.
 */
function isWrittenNegative(expr: Expression): boolean {
  if (isNumber(expr)) return expr.isNegative === true && expr.isFinite === true;
  if (!isFunction(expr)) return false;
  switch (expr.operator) {
    case 'Negate':
      return true;
    case 'Multiply':
      return isNumber(expr.op1) && isWrittenNegative(expr.op1);
    case 'Add':
      return expr.ops.every(isWrittenNegative);
    case 'Divide':
      return isWrittenNegative(expr.op1) && !isWrittenNegative(expr.op2);
  }
  return false;
}
