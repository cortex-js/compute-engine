/**
 * The operands of an evaluation under `.N()`, as they read when each one is
 * evaluated, when a later operand assigns a variable. A statement of a function
 * that runs exactly under `.N()` has a record too, because its parameters hold
 * approximated arguments.
 *
 * A handler that needs the exact value of an operand evaluates the operand as
 * written a second time, after all the operands (`exact-operand.ts`). In
 * `Mod(x, (x := 7; 1))`, that second evaluation would read the assigned
 * value of `x`. So the value of each variable that an operand reads is put in
 * its place when the operand is evaluated, and the handler gets the result in
 * place of the operand as written. No exact evaluation is made here, because
 * it can cost much more than the numeric one, and only the handler knows
 * whether it is necessary.
 *
 * The body of a function of the program can read a variable too, and a later
 * operand can assign the function itself. So what such a call reads is
 * recorded when the call is evaluated, and the handler evaluates the call again
 * only when no later operand changed it.
 */

import { isWalkableFiniteCollection } from '../collection-utils.js';
import type { Expression } from '../global-types.js';
import {
  exactSourceOfComputed,
  recordsWrittenArguments,
} from '../function-utils.js';
import { hasAsyncOnlyApplication } from './async-only-descendants.js';
import {
  memoDepsStillValid,
  snapshotMemoDeps,
} from './collection-element-memo.js';
import { restrictionParts } from './conditional-value.js';
import {
  exactSourceOf,
  isExactRealLiteral,
  readsRecordedParameter,
} from './constraint-subject.js';
import {
  hasExactSource,
  numberWithExactSource,
} from './exact-argument-source.js';
import {
  exactOperandOfRoundedSign,
  isUnaffectedByLaterOperand,
  readsSameAgainTest,
} from './exact-operand.js';
import { readsNoVariable } from './kind-compare.js';
import {
  isRecordedCall,
  markRecordedArgument,
  markRecordedCall,
} from './recorded-calls.js';
import { storedValue } from './stored-value-hook.js';
import { isTransitivelyPure, writesNoVariable } from './transitive-purity.js';
import { isFunction, isNumber, isSymbol } from './type-guards.js';

/** True when an evaluation of `op` can write a variable. `isPure` comes first,
 * because it does not walk the operand. */
export function canWrite(op: Expression): boolean {
  return isFunction(op) && op.isPure !== true && !writesNoVariable(op);
}

/** The lazy operators whose operands are all read for their values. */
const LAZY_VALUE_OPERATORS: ReadonlySet<string> = new Set([
  'Add',
  'And',
  'ApproxEqual',
  'AssertPresent',
  'Coalesce',
  'Equal',
  'Evaluate',
  'Greater',
  'GreaterEqual',
  'If',
  'Implies',
  'Interval',
  'Less',
  'LessEqual',
  'List',
  'Matrix',
  'Measurement',
  'Multiply',
  'N',
  'Nand',
  'Nor',
  'NotApproxEqual',
  'NotEqual',
  'NumericApproximation',
  'Or',
  'PowerMod',
  'Set',
  'Vector',
  'Which',
]);

/**
 * True when each operator in `expr` reads its operands for their values, so
 * that the value of a variable can take the place of the variable. Another
 * lazy operator can read an operand as syntax: `IsSame(x, 5)` compares the
 * name `x`, and `PolynomialDegree(x², x)` takes `x` as the unknown.
 */
function readsValuesOnly(expr: Expression): boolean {
  if (!isFunction(expr)) return true;
  if (
    expr.operatorDefinition?.lazy === true &&
    !LAZY_VALUE_OPERATORS.has(expr.operator)
  )
    return false;
  return expr.ops.every(readsValuesOnly);
}

/**
 * `op` with the value that each of its variables has now in place of the
 * variable, or `op` itself when that is not possible: `op` has an effect,
 * applies a scoped operator (`Sum`), can read an operand as syntax
 * (`readsValuesOnly()`), or has a variable with no exact value, or the result is
 * too large (`exactSourceOfComputed()`). The body of a function that `op` calls
 * keeps its variables (`unchangedCallTest()`).
 */
function withCurrentValues(op: Expression): Expression {
  if (isSymbol(op)) {
    if (op.isConstant) return op;
    const source = exactSourceOf(op);
    if (source === undefined) return op;
    return source === op ? (op.value ?? op) : source;
  }
  if (!isFunction(op) || readsNoVariable(op) || !readsValuesOnly(op)) return op;
  return (
    exactSourceOfComputed(op.engine, op, {
      requireEntry: false,
      userCalls: true,
    }) ?? op
  );
}

/** A copy of the call `op` with the same binding and the same scope. */
function copyOf(op: Expression): Expression {
  if (isFunction(op) && op.localScope !== undefined)
    return op.engine._fn(op.operator, op.ops, { scope: op.localScope });
  return (
    op as Expression & {
      _withSameBinding(
        ops: ReadonlyArray<Expression>,
        copy: boolean
      ): Expression;
    }
  )._withSameBinding(isFunction(op) ? op.ops : [], true);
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

/** Record that `op`, an operand of a record, holds a recorded argument
 * (`markRecordedArgument()`). The answer is a copy when another expression can
 * hold `op`: the argument can be a number that a variable holds. Only a number
 * and a function expression have a copy; for a symbol, see
 * `readsRecordedArgument()`. A list of machine numbers is not marked, because
 * its elements were not rounded. */
function withArgumentMark(op: Expression): Expression {
  if (!isNumber(op) && !isFunction(op)) return op;
  if (isFunction(op) && op._numericStore !== undefined) return op;
  const copy = isRecordedCall(op)
    ? op
    : isFunction(op)
      ? copyOf(op)
      : (op as unknown as { _unshared(): Expression })._unshared();
  markRecordedArgument(copy);
  return copy;
}

/** The operands that a handler can read again (`recordOperands()`). */
export class OperandRecord {
  /** The operands as written, with the replacements made so far. Each one that
   * still reads a variable is refused by the test of a second evaluation
   * (`readsSameAgain()`), because the operand that writes stays in the list. */
  readonly operands: Expression[];

  /** No later operand changes the value of an operand before this index. */
  private unaffected = 0;

  /** For the index of an operand that calls a function, its value, and the test
   * that what the call reads did not change (always false when that is not
   * known). */
  private readonly calls = new Map<
    number,
    { value: Expression; isUnchanged: () => boolean }
  >();

  /** True when the operand that is being evaluated reads a parameter that is
   * bound to the float of its argument. */
  private readsArgument = false;

  /** True when a handler can need the record: always with the numeric request,
   * and in a statement that runs exactly when an operand reads an approximated
   * argument. */
  isNeeded: boolean;

  constructor(
    private readonly written: ReadonlyArray<Expression>,
    /** The index of the last operand that can write a variable. */
    private readonly lastWriter: number,
    /** False in a statement that runs exactly. A handler then reads an operand
     * again only when the operand reads an approximated argument
     * (`readsApproximatedParameter()`). */
    private readonly isNumeric: boolean
  ) {
    this.operands = [...written];
    this.isNeeded = isNumeric;
  }

  /** Call this before the evaluation of the operand `i`. */
  before(i: number): void {
    const op = this.operands[i];
    if (!this.isNumeric) {
      // An operand after the last write counts too: a call records its argument
      // only when no other operand has an effect (`exactArgumentSources()`), and
      // in the record a number is in the place of the operand that writes.
      this.readsArgument = readsRecordedParameter(op);
      if (!this.readsArgument) return;
      this.isNeeded = true;
    }
    if (i < this.lastWriter) this.operands[i] = withCurrentValues(op);
  }

  /**
   * Call this after the evaluation of the operand `i`, with its value.
   *
   * An operand that writes a variable cannot be evaluated again. A number that
   * it gave takes its place, but only when no operand before it can have
   * another value after the write: such an operand must still find the write
   * after it.
   */
  after(i: number, value: Expression): void {
    if (!canWrite(this.operands[i])) {
      if (i >= this.lastWriter) return;
      if (!this.isNumeric && !this.readsArgument) {
        // The value was computed exactly: there is nothing to read again.
        this.operands[i] = value;
        return;
      }
      this.recordCall(i, value);
      if (this.readsArgument && this.operands[i] !== this.written[i])
        this.operands[i] = withArgumentMark(this.operands[i]);
      return;
    }
    this.removeChangedCalls();
    if (!isNumber(value)) return;
    // Each operand that passes is tested once, until a later one changes it.
    while (this.unaffected < i) {
      if (!isUnaffectedByLaterOperand(this.operands[this.unaffected])) return;
      this.unaffected += 1;
    }
    this.operands[i] = value;
  }

  /** Record what the operand `i` reads. This is done after its evaluation,
   * which can itself write a variable of the body of a function. */
  private recordCall(i: number, value: Expression): void {
    const op = this.operands[i];
    if (!isFunction(op) || readsNoVariable(op)) return;
    const isUnchanged = unchangedCallTest(op);
    if (isUnchanged === undefined) {
      this.calls.set(i, { value, isUnchanged: () => false });
      return;
    }
    this.operands[i] = copyOf(op);
    markRecordedCall(this.operands[i], op !== this.written[i]);
    this.calls.set(i, { value, isUnchanged });
  }

  /**
   * Remove each call that reads something that changed, or that is not known to
   * be unchanged. The value that it gave takes its place: a call with no
   * variable, such as `f(3)`, is a constant expression for a handler, which
   * would evaluate it again with the new definition of `f`.
   */
  private removeChangedCalls(): void {
    for (const [i, { value, isUnchanged }] of this.calls) {
      if (isUnchanged()) continue;
      this.calls.delete(i);
      this.operands[i] = value;
      this.unaffected = Math.min(this.unaffected, i);
    }
  }
}

/**
 * The record of the operands `written`, to fill as they are evaluated in
 * order, or `undefined` when there is nothing to record: no operand after the
 * first can write a variable, or no operand is approximated (there is no numeric
 * request, and no call around this evaluation recorded its arguments). An
 * operand can then be read again as written.
 */
export function recordOperands(
  written: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined
): OperandRecord | undefined {
  for (let i = written.length - 1; i > 0; i--) {
    const op = written[i];
    if (!isFunction(op) || op.isPure === true) continue;
    // This test comes before `canWrite()`, which can walk the operand.
    if (!recordsWrittenArguments(op.engine, numericApproximation))
      return undefined;
    if (canWrite(op))
      return new OperandRecord(written, i, numericApproximation === true);
  }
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
 * evaluated once, except when an element reads the rounded argument of a call:
 * its cell can then read the exact argument.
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
      isUnchanged:
        isFunction(list, 'List') && !readsRecordedParameter(list)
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
 * - The value of another expression stays a float, because its exact
 *   evaluation can cost much more than the numeric one. The float records the
 *   expression (`numberWithExactSource()`), and the comparison of a cell reads
 *   it when the two numbers are too near each other to decide:
 *   `[1] < 1 + 10⁻³⁰` is `[True]`. Far from a tie, it reads a constant
 *   expression once, to check the float (`floatIsNearConstant()` in
 *   `library/relational-operator.ts`).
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
    if (isNumber(original))
      return isExactRealLiteral(original) || hasExactSource(original)
        ? original
        : x;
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
    if (x.isComplex || x.isFinite !== true || !readsSame(i)) return x;
    const source = exactSourceOf(original);
    if (source === undefined) return x;
    // An operator with only an `evaluateAsync` handler can give an exact
    // number under `.N()`. A cell cannot evaluate the operator again.
    if (isExactRealLiteral(x) && hasAsyncOnlyApplication(source, true))
      return x;
    if (readsNoVariable(source))
      return numberWithExactSource(x, source, {
        isFixed: true,
        constant: source,
      });
    // The value of each variable in its place, when that is possible
    const fixed = exactSourceOfComputed(original.engine, original, {
      requireEntry: false,
    });
    // An operand that an operator reads as syntax can have another value then:
    // `IsSame(y, 5)` compares the name `y`. Its exact value is computed now,
    // because a cell of a lazy list can be read after a variable changed.
    if (fixed !== undefined && !readsValuesOnly(original)) {
      const exact = source.evaluate();
      return numberWithExactSource(
        x,
        isExactRealLiteral(exact) ? exact : source,
        { isFixed: isExactRealLiteral(exact), constant: undefined }
      );
    }
    return numberWithExactSource(x, fixed ?? source, {
      isFixed: fixed !== undefined,
      constant: undefined,
    });
  });
}
