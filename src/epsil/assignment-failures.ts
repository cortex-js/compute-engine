import type { Expression } from '../compute-engine.js';
import {
  isFunction,
  isString,
  isSymbol,
} from '../compute-engine/boxed-expression/type-guards.js';
import {
  sourceOfOffsets,
  type StatementSource,
  type StatementSources,
} from '../common/debug-hook.js';

type AssignmentFailure = {
  /** The source range of the assignment, when it is in the program that
   * runs. `undefined` for an assignment of a function that an imported
   * module or an earlier program defined: its range is in another source. */
  range: [start: number, end: number] | undefined;
  /** The number of the top-level statement that made the assignment. */
  statement: number;
};

/**
 * The assignments and declarations (`n = v`, `n += v`, `let n: number = v`)
 * that a run
 * refused because the value does not have the type of the variable, when the
 * assignment is a statement of a block: a function body, an `if` branch, a
 * loop body.
 *
 * The error of such an assignment ends the block, and becomes the value of
 * the top-level statement that called the function. It records no frame for
 * the assignment, and the frames that it gets on the way out (`If`, `Add`)
 * are not calls that refused an argument. So neither the place of the
 * assignment nor the cause of the error can be read from the error value.
 *
 * A failure is identified by the object that stays the same when the error
 * gets a frame (`failureKey()`, `execute-epsil.ts`).
 */
export class AssignmentFailures {
  /** `null` for a failure that a statement other than an assignment made. */
  private failures = new WeakMap<object, AssignmentFailure | null>();
  private statement = 0;

  constructor(
    private readonly sources: StatementSources,
    private readonly source: StatementSource
  ) {}

  /**
   * Record the failure `failure` of the statement `statement` of a block,
   * whose value is `result`, an `Error`.
   *
   * The innermost statement is the first one that gives the error, so the
   * first record of a failure is kept: with `m = h("a")`, where `m` takes
   * any value, the error was made in the body of `h`.
   */
  note(failure: object, statement: Expression, result: Expression): void {
    if (this.failures.has(failure)) return;
    // The last statement of a function body is under its return type.
    const stmt = isFunction(statement, 'Typed') ? statement.op1 : statement;
    if (!isRefusedAssignment(stmt, result)) {
      this.failures.set(failure, null);
      return;
    }
    const offsets = stmt.sourceOffsets ?? statement.sourceOffsets;
    this.failures.set(failure, {
      range:
        sourceOfOffsets(this.sources, offsets) === this.source
          ? offsets
          : undefined,
      statement: this.statement,
    });
  }

  /** The current top-level statement ended. */
  endStatement(): void {
    this.statement += 1;
  }

  /** Whether an assignment made the failure. */
  has(failure: object): boolean {
    return this.failures.get(failure) != null;
  }

  /**
   * The source range of the assignment that made the failure during the
   * current top-level statement. A later statement that reads a variable
   * holding the error has no range here: its error is at the read.
   */
  rangeOf(failure: object): [start: number, end: number] | undefined {
    const found = this.failures.get(failure);
    return found?.statement === this.statement ? found.range : undefined;
  }
}

/**
 * Whether `result` is the error that the assignment or the declaration
 * `stmt` made because its value does not have the type of its target.
 *
 * That error names the target (`typeCompatibilityErrorValue()`) and has no
 * breadcrumb. An error that the evaluation of the value gave, and that the
 * assignment passes on, names an operand or has a breadcrumb.
 */
function isRefusedAssignment(stmt: Expression, result: Expression): boolean {
  if (
    !isFunction(stmt, 'Assign') &&
    !isFunction(stmt, 'AddTo') &&
    !isFunction(stmt, 'Declare')
  )
    return false;
  if (!isFunction(result, 'Error') || result.nops !== 2) return false;
  const code = result.op1;
  if (
    !isFunction(code, 'ErrorCode') ||
    !isString(code.op1) ||
    code.op1.string !== 'incompatible-type' ||
    !isString(result.op2)
  )
    return false;
  // A hint can follow the name: `f: <hint>`.
  const name = result.op2.string.split(':', 1)[0];
  const target = stmt.op1;
  return isSymbol(target)
    ? target.symbol === name
    : target.symbols.includes(name);
}
