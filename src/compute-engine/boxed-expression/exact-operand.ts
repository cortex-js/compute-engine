/**
 * The exact value of an operand under `.N()`, from the operand as written.
 *
 * Under `.N()`, an `evaluate` handler receives operands that are already
 * approximated. A handler that needs an exact operand (a residue, the terms
 * of a continued fraction, a rounding next to a jump) evaluates the operand
 * as written (`EvaluateHandlerOptions.expression`) a second time, exactly.
 * That gives the value of the first evaluation only when:
 *
 * 1. the operands as written and the received operands match one for one;
 * 2. the operand has no effect, also through the values that its symbols
 *    hold (`isTransitivelyPure()`): the effect would run twice;
 * 3. no later operand has an effect that can change a variable that the
 *    operand reads (`readsSameAgain()`).
 *
 * The functions of this module test the three conditions. The caller decides
 * when to read (an exact evaluation can cost much more than a numeric one),
 * which values it accepts, and what it does when there is no exact value.
 */

import type { Expression } from '../global-types.js';
import {
  exactRealValueOf,
  exactSourceOf,
  isExactRealLiteral,
} from './constraint-subject.js';
import { hasAsyncOnlyApplication } from './async-only-descendants.js';
import { exactSizeWithin } from './exact-size.js';
import { readsNoVariable } from './kind-compare.js';
import { nearJumpTolerance } from './numerics.js';
import { writesNoVariable } from './transitive-purity.js';
import { isFunction, isNumber, isSymbol } from './type-guards.js';

/**
 * A test that is true at `i` when no operand after `written[i]` can change
 * what `written[i]` reads: the operand is not affected by an effect
 * (it reads no variable, `readsNoVariable()`), or no later one writes a variable
 * (`writesNoVariable()`: `Random()` does not). The operands are
 * evaluated in order, also by `evaluateAsync()`, so an effect of an earlier
 * operand happened before the first evaluation of `written[i]`, and a second
 * one reads the same state.
 *
 * Make the test once to read several operands: the last operand that writes a
 * variable is searched for once.
 */
export function readsSameAgainTest(
  written: ReadonlyArray<Expression>
): (i: number) => boolean {
  // No operand after `clean` writes a variable. The operand at `clean` can write
  // one when `found` is true, and is not tested yet otherwise.
  let clean = written.length - 1;
  let found = false;
  return (i) => {
    while (!found && clean > i) {
      if (writesNoVariable(written[clean])) clean -= 1;
      else found = true;
    }
    return clean <= i || readsNoVariable(written[i]);
  };
}

/** `readsSameAgainTest()` for one operand. */
export function readsSameAgain(
  written: ReadonlyArray<Expression>,
  i: number
): boolean {
  return readsSameAgainTest(written)(i);
}

/**
 * The expression whose exact evaluation gives the exact value of the operand
 * `i` of `expression`, a call with `count` evaluated operands; `undefined`
 * when the operand cannot be evaluated again.
 */
export function exactOperandSource(
  expression: Expression | undefined,
  count: number,
  i: number
): Expression | undefined {
  if (!isFunction(expression) || expression.nops !== count) return undefined;
  if (!readsSameAgain(expression.ops, i)) return undefined;
  return exactSourceOf(expression.ops[i]);
}

/** The exact value of the operand `i` of `expression`, a call with `count`
 * evaluated operands; `undefined` when it cannot be evaluated again. */
export function exactOperandUnderN(
  expression: Expression | undefined,
  count: number,
  i: number
): Expression | undefined {
  if (!isFunction(expression) || expression.nops !== count) return undefined;
  if (!readsSameAgain(expression.ops, i)) return undefined;
  return exactSourceOf(expression.ops[i])?.evaluate();
}

/** The exact value of `written[i]` when it is an exact real number
 * (`exactRealValueOf()`) and no later operand can change it; otherwise
 * `undefined`. */
export function exactRealOperand(
  written: ReadonlyArray<Expression>,
  i: number
): Expression | undefined {
  return readsSameAgain(written, i) ? exactRealValueOf(written[i]) : undefined;
}

/**
 * Under `.N()`, the exact value of the operand `written` when the sign of
 * `value`, its approximation, may come from a rounding; otherwise `undefined`,
 * and the sign of `value` can be used.
 *
 * `value` has unknowns, and its sign comes from a declared type or an
 * assumption. When the terms of `written` cancel, the coefficient that is left
 * is a rounding error: with `x > 0`, `2x/3 − x/3 − x/3` is `10⁻²¹x` at 21
 * digits, which is positive, where the exact value is 0.
 *
 * The sign can be unknown here and known to the reader of the result: a
 * parameter `x` of a function is not the `x` of `assume(x > 0)`, but the value
 * of the function can hold that `x`. So a coefficient that is a rounding error
 * is replaced then too.
 *
 * The exact value is not read when the sign of `written` is the same, because
 * no operand was rounded to find it. When an evaluation of `written` can take
 * much longer than its approximation (`∑ 1/k`, `(36501/36500)^10950`), it is
 * made only when the terms of a sum cancel (`hasCancelledSum()`).
 */
export function exactOperandOfRoundedSign(
  written: Expression,
  value: Expression
): Expression | undefined {
  if (!isFunction(value) || value === written) return undefined;
  const sign = value.sgn;
  if (sign !== undefined && written.sgn === sign) return undefined;
  const { inexact } = literalMagnitudes(value);
  if (inexact === Infinity) return undefined;
  const scale = Math.max(1, literalMagnitudes(written).largest);
  const ce = value.engine;
  const isSmall = inexact <= nearJumpTolerance(ce) * scale;
  if (
    !isSmall &&
    (sign === undefined || !appliesUnscopedLibraryOperators(written))
  )
    return undefined;
  const source = exactSourceOf(written);
  // An operator with only an `evaluateAsync` handler has no value here.
  if (source === undefined || hasAsyncOnlyApplication(source, true))
    return undefined;
  // A small coefficient has a correct sign when no sum cancels: `x/10²⁰`, or
  // `1 − cos(10⁻⁶)`, which is larger than the rounding error of its terms. A
  // function that is computed with doubles can have a larger error: the exact
  // value then decides only when its sign is known.
  const isCancelled = isSmall && hasCancelledSum(source);
  if (!isCancelled && !exactSizeWithin(source)) return undefined;
  const exact = source.evaluate();
  if (isExactRealLiteral(exact)) return exact.sgn === sign ? undefined : exact;
  if (!isExactWithUnknowns(exact)) return undefined;
  if (sign !== undefined && exact.sgn !== undefined)
    return exact.sgn === sign ? undefined : exact;
  // The sign of an exact constant such as `ln 6 − ln 2 − ln 3` is not always
  // known. Its float has the correct sign unless its terms cancel.
  if (!isCancelled) return undefined;
  return sign === undefined && exact.N().isSame(value) ? undefined : exact;
}

/**
 * True when the terms of an addition in `x` cancel at the working precision: a
 * coefficient that is left is not larger than the rounding error of the largest
 * term, and it is not the coefficient of a term (`10⁻²⁰` in `x + 10⁻²⁰`). The
 * value of a variable and the body of a scoped operator (`∑ (2x/3 − …)`) are
 * read too; `open` holds the variables whose value is being read.
 */
function hasCancelledSum(
  x: Expression,
  open: ReadonlySet<string> = new Set()
): boolean {
  if (isSymbol(x)) {
    const value = x.value;
    return (
      value !== undefined &&
      isFunction(value) &&
      !open.has(x.symbol) &&
      hasCancelledSum(value, new Set([...open, x.symbol]))
    );
  }
  if (!isFunction(x)) return false;
  if (x.ops.some((op) => hasCancelledSum(op, open))) return true;
  if (x.operator !== 'Add' && x.operator !== 'Subtract') return false;
  const terms = x.ops.flatMap((term) => magnitudes(term.N()));
  const error =
    Math.pow(10, 4 - x.engine.precision) *
    terms.reduce((largest, { size }) => Math.max(largest, size), 0);
  const left = x.N();
  return magnitudes(left).some(
    ({ size, isExact }) =>
      size <= error &&
      (!isExact || isNumber(left)) &&
      !terms.some((term) => Math.abs(term.size - size) <= size / 1000)
  );
}

/** True when `x` has an unknown and no number of `x` is a float. */
export function isExactWithUnknowns(x: Expression): boolean {
  return x.unknowns.length > 0 && literalMagnitudes(x).inexact === Infinity;
}

/** The magnitude of each number literal of `x`. */
function magnitudes(x: Expression): { size: number; isExact: boolean }[] {
  const result: { size: number; isExact: boolean }[] = [];
  // An expression can hold one node at many places.
  const seen = new Set<Expression>();
  const visit = (node: Expression): void => {
    if (isNumber(node)) {
      const size = Math.max(Math.abs(node.re), Math.abs(node.im));
      result.push({ size, isExact: node.isExact });
    } else if (isFunction(node) && !seen.has(node)) {
      seen.add(node);
      node.ops.forEach(visit);
    }
  };
  visit(x);
  return result;
}

/** The largest magnitude of the number literals of `x`, and the smallest one
 * of its floats (`Infinity` when it has none). */
function literalMagnitudes(x: Expression): {
  largest: number;
  inexact: number;
} {
  let largest = 0;
  let inexact = Infinity;
  for (const { size, isExact } of magnitudes(x)) {
    largest = Math.max(largest, size);
    if (!isExact) inexact = Math.min(inexact, size);
  }
  return { largest, inexact };
}

/** True when `x` applies library operators only, and none of them is a scoped
 * operator (a `Sum`, a loop). */
function appliesUnscopedLibraryOperators(x: Expression): boolean {
  if (!isFunction(x)) return true;
  const def = x.operatorDefinition;
  return (
    def !== undefined &&
    !def.isUserFunctionDefinition &&
    !x.isScoped &&
    x.ops.every(appliesUnscopedLibraryOperators)
  );
}
