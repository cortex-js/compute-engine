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
import { isTextAtom, MAX_SIZE_EAGER_COLLECTION } from '../collection-utils.js';
import {
  exactRealValueOf,
  exactSourceOf,
  isExactRealLiteral,
  rereadSourceOf,
  rereadValueOf,
} from './constraint-subject.js';
import { hasAsyncOnlyApplication } from './async-only-descendants.js';
import { exactSizeWithin } from './exact-size.js';
import { readsNoVariable } from './kind-compare.js';
import { nearJumpTolerance } from './numerics.js';
import { isRecordedCall } from './recorded-calls.js';
import { isTransitivelyPure, writesNoVariable } from './transitive-purity.js';
import { isFunction, isNumber, isSymbol } from './type-guards.js';

/** True when an effect of a later operand does not change the value of `op`: it
 * reads no variable (`readsNoVariable()`), or nothing that it reads was
 * changed (`isRecordedCall()`). */
export function isUnaffectedByLaterOperand(op: Expression): boolean {
  return isRecordedCall(op) || readsNoVariable(op);
}

/**
 * A test that is true at `i` when no operand after `written[i]` can change
 * what `written[i]` reads: the operand is not affected by an effect
 * (`isUnaffectedByLaterOperand()`), or no later operand writes a variable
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
    return clean <= i || isUnaffectedByLaterOperand(written[i]);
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

/** True for a number with an exact value, and for a string. */
function isExactElement(x: Expression): boolean {
  return isNumber(x) ? x.isExact : isTextAtom(x);
}

/**
 * The elements of the evaluated collection `x`, or `'exact'` for a long range
 * of exact numbers, whose elements are not listed. `undefined` when `x` is a
 * nested collection, is not listed and too long to be, or has an effect in its
 * elements.
 */
function flatElements(
  x: Expression
): ReadonlyArray<Expression> | 'exact' | undefined {
  let elements: ReadonlyArray<Expression>;
  if (isFunction(x, 'List')) elements = x.ops;
  else if (
    !x.isIndexedCollection ||
    x.isFiniteCollection !== true ||
    // The broadcast lists the elements again.
    !isTransitivelyPure(x)
  )
    return undefined;
  else if ((x.count ?? Infinity) <= MAX_SIZE_EAGER_COLLECTION)
    elements = [...x.each()];
  else
    return isFunction(x, 'Range') && x.ops.every(isExactElement)
      ? 'exact'
      : undefined;
  return elements.some((e) => e.isCollection && !isTextAtom(e))
    ? undefined
    : elements;
}

/**
 * Under `.N()`, the exact scalars of a broadcast of the evaluated operands
 * `values` when an operand that writes a variable gave a list: in
 * `Mod(x, (x := 7; [1, 25]))`, the operand as written cannot be mapped before
 * its evaluation, and the cells would hold the float of `x`.
 *
 * - When every element is exact, `operands` are `values` with the exact value
 *   of each scalar, to broadcast as usual.
 * - A float element has no known exact value, and a scalar keeps its float
 *   beside it. So a list with floats and exact elements gives `cells`, the
 *   operands of each cell. In a chain (`x < 25 < [26.5, 27]`), the float
 *   applies to each scalar of the cell. A list of more than `MAX_SIZE_EAGER_COLLECTION`
 *   elements is not mapped at once: the approximations are then used.
 *
 * `undefined` when no operand writes a variable, when an operand is a nested
 * collection or a lazy one whose elements have an effect, or when no scalar
 * changes.
 */
export function exactScalarOperands(
  written: ReadonlyArray<Expression>,
  values: ReadonlyArray<Expression>
): { operands: Expression[] } | { cells: Expression[][] } | undefined {
  if (written.length !== values.length) return undefined;
  if (written.every((x) => x.isPure === true || writesNoVariable(x)))
    return undefined;
  const isCollection = values.map((x) => x.isCollection && !isTextAtom(x));
  if (!isCollection.includes(true)) return undefined;
  const lists: (ReadonlyArray<Expression> | 'exact' | undefined)[] = [];
  for (const [i, x] of values.entries()) {
    const elements = isCollection[i] ? flatElements(x) : undefined;
    if (isCollection[i] && elements === undefined) return undefined;
    lists.push(elements);
  }
  const allExact = lists.every(
    (list) => !Array.isArray(list) || list.every(isExactElement)
  );
  let exactCells: boolean[] = [];
  if (!allExact) {
    const counts = lists.flatMap((x) => (Array.isArray(x) ? [x.length] : []));
    const count = counts[0];
    if (lists.includes('exact') || counts.some((n) => n !== count))
      return undefined;
    if (count > MAX_SIZE_EAGER_COLLECTION) return undefined;
    exactCells = Array.from({ length: count }, (_, k) =>
      lists.every((list) => !Array.isArray(list) || isExactElement(list[k]))
    );
    if (!exactCells.includes(true)) return undefined;
  }

  let changed = false;
  const readsSame = readsSameAgainTest(written);
  const exact = values.map((x, i) => {
    if (!isNumber(x) || x.isExact || !readsSame(i)) return x;
    const value = exactRealValueOf(written[i]);
    if (value === undefined) return x;
    changed = true;
    return value;
  });
  if (!changed) return undefined;
  if (allExact) return { operands: exact };
  return {
    cells: exactCells.map((isExact, k) =>
      values.map((x, i) => {
        const list = lists[i];
        if (Array.isArray(list)) return list[k];
        return isExact ? exact[i] : x;
      })
    ),
  };
}
