/**
 * The operands of an evaluation under `.N()`, as they read when each one is
 * evaluated, when a later operand assigns a variable.
 *
 * A handler that needs the exact value of an operand evaluates the operand as
 * written a second time, after all the operands (`exact-operand.ts`). In
 * `Mod(x, (x := 7; 1))`, that second evaluation would read the assigned
 * value of `x`. So the value of each variable that an operand reads is put in
 * its place when the operand is evaluated, and the handler gets the result in
 * place of the operand as written. No exact evaluation is made here, because
 * it can cost much more than the numeric one, and only the handler knows
 * whether it is necessary.
 */

import type { Expression } from '../global-types.js';
import { exactSourceOfComputed } from '../function-utils.js';
import { exactSourceOf } from './constraint-subject.js';
import { readsNoVariable } from './kind-compare.js';
import { writesNoVariable } from './transitive-purity.js';
import { isFunction, isNumber, isSymbol } from './type-guards.js';

/** True when an evaluation of `op` can write a variable. `isPure` comes first,
 * because it does not walk the operand. */
function canWrite(op: Expression): boolean {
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
 * calls a user function or a scoped operator (`Sum`), can read an operand as
 * syntax (`readsValuesOnly()`), or has a variable with no exact value, or the
 * result is too large (`exactSourceOfComputed()`).
 */
function withCurrentValues(op: Expression): Expression {
  if (isSymbol(op)) {
    if (op.isConstant) return op;
    const source = exactSourceOf(op);
    if (source === undefined) return op;
    return source === op ? (op.value ?? op) : source;
  }
  if (!isFunction(op) || readsNoVariable(op) || !readsValuesOnly(op)) return op;
  return exactSourceOfComputed(op.engine, op, false) ?? op;
}

/** The operands that a handler can read again (`recordOperands()`). */
export class OperandRecord {
  /** The operands as written, with the replacements made so far. Each one that
   * still reads a variable is refused by the test of a second evaluation
   * (`readsSameAgain()`), because the operand that writes stays in the list. */
  readonly operands: Expression[];

  /** The operands before this index read no variable. */
  private readNothing = 0;

  constructor(
    written: ReadonlyArray<Expression>,
    /** The index of the last operand that can write a variable. */
    private readonly lastWriter: number
  ) {
    this.operands = [...written];
  }

  /** Call this before the evaluation of the operand `i`. */
  before(i: number): void {
    if (i < this.lastWriter)
      this.operands[i] = withCurrentValues(this.operands[i]);
  }

  /**
   * Call this after the evaluation of the operand `i`, with its value.
   *
   * An operand that writes a variable cannot be evaluated again. A number that
   * it gave takes its place, but only when no operand before it reads a
   * variable: such an operand must still find the write after it.
   */
  after(i: number, value: Expression): void {
    if (!isNumber(value) || !canWrite(this.operands[i])) return;
    // The operands before `i` do not change any more, so each one that passes
    // is tested once.
    while (this.readNothing < i) {
      if (!readsNoVariable(this.operands[this.readNothing])) return;
      this.readNothing += 1;
    }
    this.operands[i] = value;
  }
}

/**
 * The record of the operands `written`, to fill as they are evaluated in
 * order, or `undefined` when there is nothing to record: no numeric
 * approximation, or no operand after the first that can write a variable. An
 * operand can then be read again as written.
 */
export function recordOperands(
  written: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined
): OperandRecord | undefined {
  if (!numericApproximation) return undefined;
  for (let i = written.length - 1; i > 0; i--)
    if (canWrite(written[i])) return new OperandRecord(written, i);
  return undefined;
}
