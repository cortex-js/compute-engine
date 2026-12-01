import type { Expression, SymbolInterface } from '../global-types.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { isFunction, isNumber, isSymbol } from './type-guards.js';
import { sgn } from './sgn.js';
import { hasAssignedVariable } from './utils.js';

/**
 * Whether the numerator `x` of a quotient by zero is provably not zero, so
 * that `x/0` is a pole and folds to `ComplexInfinity`. A numerator that may be
 * zero keeps the quotient: `x/0` is `0/0`, the indeterminate form, when `x`
 * is 0. With `x: real` and no value, `x/0` stays `x/0` until `x` has a value.
 *
 * A number literal other than 0 is not zero (the caller handles the literal
 * 0 and `NaN` first). Any other numerator is not zero when its sign, known
 * from its type and the assumptions, excludes 0: `positive` (`π`,
 * `x^2 + 1` with `x: real`, `e^x`), `negative`, or `not-zero` (a symbol
 * declared `real & !0`, or one with the assumption `d ≠ 0`).
 * A numerator that reads a variable with an assigned value keeps the
 * quotient, because its sign comes from the value that the variable holds
 * now, and a canonical form must not depend on that value: `a/0` folded to
 * `ComplexInfinity` while `a := 5` would be wrong after `a := 0`.
 */
export function isProvablyNonZeroNumerator(x: Expression): boolean {
  if (isNumber(x)) return !x.isNaN && !x.isSame(0);
  const s = sgn(x);
  if (s !== 'positive' && s !== 'negative' && s !== 'not-zero') return false;
  return !hasAssignedVariable(x);
}

/**
 * Whether `x` is a constant symbol whose value may be zero or the number 0,
 * or a negation, a product, a quotient, a power, a square root or a root that
 * holds one as a factor (see `holdsFactor()`). The rules that are correct
 * only for a nonzero operand do not apply to it: with `z` a constant of value
 * 0, `z/z` and `0/z` are `0/0` and `z^0` is `0^0`, which have no value, so
 * they are not `1`, `0` and `1`; the same holds for `(-z)^0`, `0/(z·x)` and
 * `z^n/z^n`, and for the number 0 in the place of `z`: `0/(0·x)` and
 * `0^n/0^n`. A caller answers for an operand that is the number 0 itself
 * before it asks.
 * The value of a constant does not change, so the canonical form may read it.
 * A constant with no value is not read: `c/c` is `1`, as `x/x` is for a free
 * variable. A value that is not a number and has no known sign (a sum with a
 * free variable, a list) may be zero too: the rules keep the quotient or the
 * power of such a constant, and `evaluate()` reads the value.
 */
export function isConstantThatMayBeZero(x: Expression): boolean {
  return holdsFactor(x, (s) => {
    if (!s.isConstant) return false;
    const value = s.value;
    return value !== undefined && !isProvablyNonZeroNumerator(value);
  });
}

/**
 * Whether `x` is a constant symbol whose value is the number 0 (exact or
 * float) or that number itself, or a negation, a product, a quotient, a
 * power, a square root or a root that holds one as a factor (see
 * `holdsFactor()`). The value of such an
 * operand, when it is a number, is `0`, an infinity or `NaN` (`0·∞`, `x/0`,
 * `0^{-1}`), so its power `0` is `NaN` in each case. An operand that may be a
 * collection (`z·L` with `L` a list) has a collection value: a caller that
 * folds to `NaN` checks that the type is a number, as `canonicalPower` does.
 */
export function isConstantZero(x: Expression): boolean {
  return holdsFactor(x, (s) => {
    if (!s.isConstant) return false;
    const value = s.value;
    return value !== undefined && isNumber(value) && value.isSame(0);
  });
}

/**
 * Whether `x` is a symbol that passes `test` or the number 0 (exact or
 * float), or a call of the library operator `Negate`, `Multiply` or `Divide`
 * with an operand that holds one, or of `Power`, `Sqrt` or `Root` (with a
 * number index other than 0) whose base holds one. A zero factor makes the
 * value of each of these, when it is a number, `0`, an infinity or `NaN`. A
 * sum (`x + z`) and an exponent (`x^z`) do not hold the factor: with `z` 0
 * their value is the value of another operand, `x` and `1`.
 *
 * The canonical form keeps the number 0 as a factor where the other operand
 * can change the value: `0·x` (`NaN` when `x` is infinite) and `0^n` (`NaN`
 * or an infinity when `n` is not positive).
 */
function holdsFactor(
  x: Expression,
  test: (s: Expression & SymbolInterface) => boolean
): boolean {
  if (isSymbol(x)) return test(x);
  if (isNumber(x)) return x.isSame(0);
  if (!isFunction(x) || !isLibraryOperator(x)) return false;
  switch (x.operator) {
    case 'Negate':
    case 'Multiply':
    case 'Divide':
      return x.ops.some((op) => holdsFactor(op, test));
    case 'Power':
    case 'Sqrt':
      return holdsFactor(x.op1, test);
    case 'Root':
      // A root of index 0 is an error, not a value: it is not read through
      return isNumber(x.op2) && x.op2.isSame(0) === false
        ? holdsFactor(x.op1, test)
        : false;
  }
  return false;
}
