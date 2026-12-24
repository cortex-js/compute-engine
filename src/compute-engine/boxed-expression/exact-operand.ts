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
 *    operand reads (`readsSameAgain()`);
 * 4. a parameter of a user function, which holds the approximated argument,
 *    is replaced by the argument that the call recorded
 *    (`exact-argument-source.ts`).
 *
 * The functions of this module test the four conditions. The caller decides
 * when to read (an exact evaluation can cost much more than a numeric one),
 * which values it accepts, and what it does when there is no exact value.
 */

import type { Expression } from '../global-types.js';
import {
  exactRealValueOf,
  rereadSourceOf,
  rereadValueOf,
} from './constraint-subject.js';
import { readsNoVariable } from './kind-compare.js';
import { writesNoVariable } from './transitive-purity.js';
import { isFunction } from './type-guards.js';

/**
 * A test that is true at `i` when no operand after `written[i]` can change
 * what `written[i]` reads: the operand reads no variable
 * (`readsNoVariable()`), or no later operand writes one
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
  return rereadSourceOf(expression.ops[i]);
}

/** The exact value of the operand `i` of `expression`, a call with `count`
 * evaluated operands; `undefined` when it cannot be evaluated again. The exact
 * value of an argument is computed once in a call of a user function
 * (`rereadValueOf()`), so a loop in its body does not compute it again. */
export function exactOperandUnderN(
  expression: Expression | undefined,
  count: number,
  i: number
): Expression | undefined {
  if (!isFunction(expression) || expression.nops !== count) return undefined;
  if (!readsSameAgain(expression.ops, i)) return undefined;
  return rereadValueOf(expression.ops[i]);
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
