import type { Expression } from '../global-types.js';
import { toBigint } from './numerics.js';
import { isFunction, isNumber } from './type-guards.js';

//
// Facts about an operand that its type, its sign or its written form prove
// for every value of its symbols. The `evaluate` handlers of `Floor`, `Ceil`,
// `Round`, `Truncate`, `Fract`, `Real`, `Imaginary`, `Conjugate` and
// `Divides` use them, and so does the rule of `simplify()` for these
// operators (`symbolic/simplify-operand-facts.ts`), so that the two give the
// same result.
//

/**
 * True when `x` is not a number literal and its type proves that its value is
 * an integer: a symbol declared `integer`, or a sum or a product of such
 * symbols. `Floor`, `Ceil`, `Round` and `Truncate` return such an operand
 * unchanged, and its fractional part is 0.
 */
export function isSymbolicInteger(x: Expression): boolean {
  return !isNumber(x) && x.isInteger === true;
}

/**
 * True when the value of `x` is proved to be on the extended real line: its
 * type is below `real | +oo | -oo` (a symbol declared `real`, a sum of such
 * symbols), or it has a sign. A sign is a proof because only a real number or
 * a signed infinity has one, and an assumption such as `x > 0` records a sign
 * and no type. Such a value is its own real part and its own conjugate, and
 * its imaginary part is 0, as for a real number literal and for `±∞`.
 */
export function isOnExtendedRealLine(x: Expression): boolean {
  return (
    x.isExtendedReal === true ||
    x.isPositive === true ||
    x.isNegative === true ||
    x.isNonNegative === true ||
    x.isNonPositive === true
  );
}

/**
 * True when the form of `b` proves that the integer `a` divides the integer
 * `b`: `b` is a multiple of `a` as written, or `b` is a product of integers
 * and one of its factors is. An expression is a multiple of `a` as written
 * when it is `a`, the negation of such a multiple, a power of `a` with a
 * positive integer exponent, or, for a number `a` other than 0, a number that
 * `a` divides: `a | a·b`, `a | −a`, `a | a²`, `3 | 6·k`. A symbol that can be
 * 0 is not an exception, because `0 | 0` holds.
 *
 * The caller has found that `a` and `b` are integers. `false` means that the
 * form proves nothing, not that `a` does not divide `b`.
 */
export function dividesByForm(a: Expression, b: Expression): boolean {
  const isMultiple = (f: Expression): boolean => {
    if (f.isSame(a)) return true;
    if (isFunction(f, 'Negate')) return isMultiple(f.op1);
    if (isFunction(f, 'Power') && f.op1.isSame(a))
      return (
        isNumber(f.op2) && f.op2.isInteger === true && f.op2.isPositive === true
      );
    if (!isNumber(a) || !isNumber(f)) return false;
    const divisor = toBigint(a);
    const value = toBigint(f);
    if (divisor === null || value === null || divisor === 0n) return false;
    return value % divisor === 0n;
  };
  if (isMultiple(b)) return true;
  if (!isFunction(b, 'Multiply')) return false;
  return b.ops.every((f) => f.isInteger === true) && b.ops.some(isMultiple);
}
