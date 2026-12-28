/**
 * The operands of an evaluation under `.N()` that a handler can read again,
 * when an operand assigns a variable.
 *
 * A handler that needs the exact value of an operand evaluates the operand as
 * written a second time, after all the operands (`exact-operand.ts`). In
 * `Mod(x, (x := 7; 1))`, that second evaluation would read the assigned
 * value of `x`, and it would run the assignment again. So no operand up to the
 * last one that assigns is evaluated again: its value takes its place.
 */

import { isWalkableFiniteCollection } from '../collection-utils.js';
import type { Expression } from '../global-types.js';
import {
  memoDepsStillValid,
  snapshotMemoDeps,
} from './collection-element-memo.js';
import { restrictionParts } from './conditional-value.js';
import { isExactRealLiteral } from './constraint-subject.js';
import {
  exactOperandOfRoundedSign,
  readsSameAgainTest,
} from './exact-operand.js';
import { readsNoVariable } from './kind-compare.js';
import { storedValue } from './stored-value-hook.js';
import { isTransitivelyPure, writesNoVariable } from './transitive-purity.js';
import { isFunction, isNumber, isSymbol } from './type-guards.js';

/** True when an evaluation of `op` can write a variable. `isPure` comes first,
 * because it does not walk the operand. */
export function canWrite(op: Expression): boolean {
  return isFunction(op) && op.isPure !== true && !writesNoVariable(op);
}

/**
 * A test that is true while everything that an evaluation of `op` reads (the
 * variables, the functions that it calls and the variables in their bodies) is
 * as it is now; `undefined` when `op` has an effect, or when what it reads is
 * not known.
 */
function unchangedCallTest(op: Expression): (() => boolean) | undefined {
  if (!isTransitivelyPure(op)) return undefined;
  const ce = op.engine;
  const deps = snapshotMemoDeps(op, { dictionaryValues: true });
  if (deps === undefined) return undefined;
  const world = ce._worldVersion;
  const objects = ce._objectStoreEpoch;
  return () =>
    ce._worldVersion === world &&
    ce._objectStoreEpoch === objects &&
    memoDepsStillValid(op, deps);
}

/** The operands that a handler can read again (`recordOperands()`). */
export class OperandRecord {
  /** The operands as written, or the value in place of each one that must not be
   * evaluated again. */
  readonly operands: Expression[];

  constructor(
    written: ReadonlyArray<Expression>,
    /** The index of the last operand that can write a variable. */
    private readonly lastWriter: number
  ) {
    this.operands = [...written];
  }

  /**
   * Call this after the evaluation of the operand `i`, with its value, and before
   * the evaluation of the next one. A variable is replaced by the value that it
   * holds, which can be exact, and another operand by its approximated value.
   *
   * An operand that assigns stays as written unless its value is a number:
   * `exactSourceOf()` refuses it, so a handler knows that its exact value is not
   * available (`RowReduce(A, (A := [[1]]; {modulus: p}))`).
   */
  record(i: number, value: Expression): void {
    const op = this.operands[i];
    if (i > this.lastWriter || readsNoVariable(op)) return;
    if (!isNumber(value) && canWrite(op)) return;
    const held = isSymbol(op) ? op.value : undefined;
    this.operands[i] =
      held !== undefined && readsNoVariable(held) ? held : value;
  }
}

/**
 * The record of the operands `written`, to fill as they are evaluated in
 * order, or `undefined` when there is nothing to record: no operand after the
 * first can write a variable, or there is no numeric request. An operand can
 * then be read again as written.
 */
export function recordOperands(
  written: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined
): OperandRecord | undefined {
  if (numericApproximation !== true) return undefined;
  for (let i = written.length - 1; i > 0; i--)
    if (canWrite(written[i])) return new OperandRecord(written, i);
  return undefined;
}

/** True when `condition`, an evaluated condition or mask, is known to select
 * nothing: it is false or absent at each position. A lazy mask is read up to the
 * first other position; one that has an effect or no known end is not read. */
function selectsNothing(condition: Expression): boolean {
  if (isFunction(condition, 'List')) return condition.ops.every(selectsNothing);
  if (isSymbol(condition, 'False') || isSymbol(condition, 'Missing'))
    return true;
  if (
    !condition.isLazyCollection ||
    !isWalkableFiniteCollection(condition) ||
    !isTransitivelyPure(condition)
  )
    return false;
  for (const x of condition.each())
    if (!selectsNothing(x.evaluate())) return false;
  return true;
}

/**
 * The values of the list operands of an element-wise operation, when the
 * elements would be read out of turn.
 *
 * The operands that are not lists are evaluated once, before the elements of the
 * lists are read. When one of them writes a variable, or reads one that an
 * element of an earlier list writes, each list up to the last such write is
 * evaluated at its turn, as a scalar operand is.
 *
 * A list that nothing changed stays as written, so that a lazy list stays lazy.
 * A list literal gets the value of its elements in any case, so that they are
 * evaluated once.
 */
export class EarlyListValues {
  private readonly values = new Map<
    number,
    { value: Expression; isUnchanged: (() => boolean) | undefined }
  >();

  private constructor(
    private readonly suppliesList: (op: Expression, i: number) => boolean,
    /** The index of the last operand whose write comes too early. */
    private readonly lastWriter: number
  ) {}

  /**
   * `isEvaluatedFirst` is true for an operand that is evaluated before the
   * elements of the lists are read, and `suppliesList` for a list whose
   * elements are read later. The answer is `undefined` when each list can be
   * read later.
   */
  static of(
    ops: ReadonlyArray<Expression>,
    isEvaluatedFirst: (op: Expression, i: number) => boolean,
    suppliesList: (op: Expression, i: number) => boolean
  ): EarlyListValues | undefined {
    let i = ops.length - 1;
    while (i >= 0 && (readsNoVariable(ops[i]) || !isEvaluatedFirst(ops[i], i)))
      i -= 1;
    while (i >= 0 && !canWrite(ops[i])) i -= 1;
    return i >= 0 && ops.slice(0, i + 1).some(suppliesList)
      ? new EarlyListValues(suppliesList, i)
      : undefined;
  }

  /** The list to evaluate at the turn of the operand `i`: `op`, or the list
   * that the restriction `op` selects from, whose condition is evaluated.
   * `undefined` when the elements of `op` can be read later, and when the
   * list has an effect and the condition selects nothing. A list with no effect
   * is evaluated in any case, because its length is the length of the result. */
  listToEvaluate(op: Expression, i: number): Expression | undefined {
    if (i > this.lastWriter || !this.suppliesList(op, i)) return undefined;
    const restriction = restrictionParts(op);
    const list = restriction?.value ?? op;
    if (
      restriction !== undefined &&
      list.isPure !== true &&
      selectsNothing(restriction.condition)
    )
      return undefined;
    return readsNoVariable(list) ? undefined : list;
  }

  /** Record `value`, the exact value of `list`, just after its evaluation. A
   * lazy value is kept as an assignment keeps it, so that it does not read a
   * variable again. */
  record(i: number, list: Expression, value: Expression): void {
    this.values.set(i, {
      value: storedValue(list.engine, value, list),
      isUnchanged: isFunction(list, 'List')
        ? undefined
        : unchangedCallTest(list),
    });
  }

  /** The value of the list `i` at its turn, or `undefined` when the list as
   * written still has that value. Call this after the evaluation
   * of all the operands. */
  changedValue(i: number): Expression | undefined {
    const entry = this.values.get(i);
    return entry?.isUnchanged?.() === true ? undefined : entry?.value;
  }
}

/**
 * The operands `values` of a comparison under `.N()` that is made for each
 * element of a list, with their exact form where there is one. `written` holds
 * the operands before their evaluation.
 *
 * - An exact real number literal, or a symbol that holds one, is put back as
 *   that literal. A symbol is read again here, after all the operands are
 *   evaluated, so it keeps its float when an operand has an effect, which can
 *   have assigned the symbol.
 * - The value of another expression stays a float: `.N()` can round it, and an
 *   exact evaluation can cost much more.
 * - An operand with unknowns whose sign can come from a rounding is replaced by
 *   its exact value (`exactOperandOfRoundedSign()`).
 */
export function exactComparisonOperands(
  values: ReadonlyArray<Expression>,
  written: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  const readsSame = readsSameAgainTest(written);
  return values.map((x, i) => {
    const original = written[i];
    if (original === undefined) return x;
    if (!isNumber(x))
      return (readsSame(i) && exactOperandOfRoundedSign(original, x)) || x;
    if (isNumber(original)) return isExactRealLiteral(original) ? original : x;
    if (isSymbol(original)) {
      const exact = original.value;
      if (
        exact !== undefined &&
        exact !== x &&
        isExactRealLiteral(exact) &&
        written.every((op) => isTransitivelyPure(op))
      )
        return exact;
    }
    return x;
  });
}
