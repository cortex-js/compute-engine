import type { MathJsonExpression } from '../math-json/types.js';
import { writtenName, writtenValue } from '../common/program-names.js';
import { UnitEnvironment } from '../compute-engine/binding-unit.js';
import { nextProgramBatchId } from '../compute-engine/statement-position.js';
import {
  operator,
  operands,
  operand,
  stringValue,
  symbol,
  machineValue,
} from '../math-json/utils.js';
import { isLiteralParamName } from '../math-json/symbols.js';
import {
  budgetCauseOf,
  CancellationError,
  checkAllocation,
  frameOnClock,
  isTimeoutCancellation,
  makePauseClock,
  type CancellationCause,
} from '../common/interruptible.js';

// Type-only imports: `src/epsil` never statically imports the engine, so this
// adds no runtime dependency (and no `compute-engine` cycle — the engine never
// imports `epsil`). The engine is injected at call time, mirroring the
// `parseLatex`/`ILatexSyntax` injection pattern used elsewhere in `src/epsil`.
import type { Expression, ComputeEngine } from '../compute-engine.js';
import type { EpsilDebugHooks } from '../compute-engine/types-debug.js';
import type { ImportResolver } from '../compute-engine/global-types.js';
import type { BoxedType } from '../common/type/boxed-type.js';
import { isEffectSubset } from '../common/type/effects.js';
import {
  isDebugHookFailure,
  noteStatementSources,
  sourceOfOffsets,
  type StatementSource,
} from '../common/debug-hook.js';
import { clauseEffectsExceededMessage } from '../compute-engine/clause-identity.js';
import { isBindingStatement } from '../compute-engine/function-utils.js';
import { moduleOfName } from '../compute-engine/module-registry.js';

import {
  DiagnosticNote,
  FatalParsingError,
  ParsingDiagnostic,
} from './diagnostics.js';
import {
  isDictionary,
  isFunction,
  isMutableArray,
  isNumber,
  isString,
  isSymbol,
} from '../compute-engine/boxed-expression/type-guards.js';
import { containsObject } from '../compute-engine/boxed-expression/object-walk.js';
import { functionLiteralDeclaredEffects } from '../compute-engine/boxed-expression/function-literal.js';
import { withSharedJson } from '../compute-engine/boxed-expression/shared-json.js';
import { peekNextSerial } from '../compute-engine/boxed-expression/boxed-object.js';
import { enterContainedRun } from '../compute-engine/contained-writes.js';
import {
  endEpsilRun,
  readEpsilRun,
  writeEpsilRun,
  newEpsilRunToken,
} from '../compute-engine/epsil-run-fields.js';
import { isDeclarationTypeErrorValue } from '../compute-engine/boxed-expression/type-compatibility-error.js';
import { listedElement } from '../compute-engine/boxed-expression/listed-element.js';
import { OWN_INDEX_OUTSIDE_BINDERS } from '../compute-engine/boxed-expression/binding-sites.js';
import { visiblePendingConformances } from '../compute-engine/engine-protocols.js';
import {
  displayTypeText,
  visibleNames,
} from '../compute-engine/scoped-registry.js';
import {
  isOperatorDef,
  isValueDef,
} from '../compute-engine/boxed-expression/definition-guards.js';
import {
  programSourceOrder,
  programInterruption,
} from '../compute-engine/library/control-structures.js';
import { parseEpsil } from './parse-epsil.js';
import { serializeEpsil } from './serialize-epsil.js';
import { islandParser } from './latex-islands.js';
import {
  isUnownedLibraryFunction,
  resolveLibraryNames,
} from './resolve-library-names.js';
import { canonicalLibraryName, epsilNameOf } from './library-names.js';
import { definitionSites } from './definition-sites.js';
import {
  locateError,
  offendingValue,
  traceFrames,
  type CanonicalOrder,
  type ErrorFrameRef,
} from './error-location.js';
import { AssignmentFailures } from './assignment-failures.js';
import { signatureNotes } from './signature-notes.js';
import {
  calleeSlotNamesResolver,
  declarationFailure,
  describeError,
  describeErrorWithoutSite,
  errorCode,
  frameOrderOf,
  rangeIsErrorSite,
  staticDiagnostics,
  type UnreportedRefusals,
} from './static-diagnostics.js';
import { checkableStatements } from './checkable-statements.js';
import {
  CompiledStatementRunner,
  hasExactFraction,
} from './compiled-statements.js';
import { widenValueTypes } from '../common/type/widen-value.js';
import type {
  CompileDiagnostic,
  ParallelLoopReport,
} from '../compute-engine/compilation/types.js';
import {
  declaredTypeParameters,
  programTreeSites,
  sumVariantNames,
  type EpsilProgramSites,
} from './program-sites.js';

export interface ExecuteEpsilOptions {
  /** Source URL (for `#url`/`#filename` pragmas and diagnostic origins). */
  url?: string;
  /** The parser of the `$…$` LaTeX islands. Without it, an island is read
   * with the LaTeX syntax of the engine (`ce.latexSyntax`) and the
   * engine-wide LaTeX options; an engine with no LaTeX syntax (the
   * core-only entry) gives the diagnostic `latex-parsing-unavailable` for
   * each island. This parser gets the text of the island only: it does not
   * know that `A` is a variable of the program in `$A(3)$`, as the default
   * does. */
  parseLatex?: (latex: string) => MathJsonExpression;
  /** Opt into the host-state pragmas `#env`/`#navigator` (default `false`). */
  allowHostPragmas?: boolean;
  /** Called after each top-level statement, with its source index and range.
   * In the `compile` mode, a statement whose value the compiled code does
   * not keep (a declaration of a pattern with `_` whose initializer is not
   * a literal tuple) may give `Nothing`. */
  onStatement?: (statement: {
    index: number;
    expression: Expression;
    value: Expression;
    range: [number, number];
  }) => void;
  /** Independent time limit for each statement, in milliseconds. When the
   * value of the program is a lazy collection, its elements are computed
   * after the last statement, in a second span of the same limit: the last
   * statement and its elements can take up to twice the limit together. */
  statementTimeLimitMs?: number;
  /** The resolver of the `import` statements of the program: it finds the
   * scope that holds each imported name (`ce.importResolver`). It is set on
   * the engine for the run, and the previous resolver is put back when the
   * run ends, also when it throws. Without it, the run uses the resolver of
   * the engine, if any; an `import` that nothing resolves is the error
   * `unresolved-import`. */
  resolveImport?: ImportResolver;
  /** How the statements run.
   *
   * - `interpret`, the default, evaluates each statement with the engine,
   *   with exact values (`const t = 1/3` is the rational `1/3`).
   * - `compile` runs each statement that is not a declaration as compiled
   *   JavaScript when it compiles, and with the engine when it does not
   *   (`EpsilStatementReport.declined` says why). Every number is a float,
   *   also a number of a statement that ran with the engine, which is
   *   approximated (`N()`): `const t = 1/3` is `0.333…`. A `function`,
   *   `type` or `protocol` statement runs as in the `interpret` mode, and
   *   a function is compiled with each compiled statement that calls it.
   * - `compile-only` is the `compile` mode in which a statement that does
   *   not compile is an error (`["Error", ["ErrorCode", "compile-declined",
   *   code, message]]`), for tests.
   *
   * With the `debug` hooks of `executeEpsilAsync()`, the run is in the
   * `interpret` mode. Another value throws an `Error` (the promise of
   * `executeEpsilAsync()` rejects with it, as for each invalid option
   * below). */
  mode?: 'interpret' | 'compile' | 'compile-only';
  /** The number of loop passes that one statement which runs as compiled
   * code may make (the `iterationBudget` of `compile()`). Over it, the
   * statement is an error (`["Error", message, "iteration-limit-exceeded"]`,
   * reported as an `evaluation-canceled` diagnostic when the statement is
   * not the last) and the statements after it do not run. Absent or
   * `Infinity`, compiled code counts no pass. The `interpret` mode compiles
   * no statement, so the option has no effect there: an interpreted
   * statement is bounded by the time limits. `NaN` or a value of at most 0
   * throws an `Error`, and so does the option together with `parallel`. */
  iterationBudget?: number;
  /** A time limit for the whole run, in milliseconds, beside the limit of
   * each statement (`statementTimeLimitMs`). The run ends at the first check
   * after the limit: the statement that runs then has the error value
   * `["Error", message, "timeout"]`, which is the value of the program, and
   * the statements after it do not run. A limit of an enclosing
   * `ce.withTimeLimit()` span that is earlier still applies. `NaN` or a
   * negative value throws an `Error`. */
  timeLimitMs?: number;
  /** Keep the writes of the run in the scope of the run (default `false`).
   * The run is in the current scope of the engine (`ce.context`), which the
   * host usually pushes for it (`ce.pushScope()`). The run reads the names
   * of the scopes around it as usual, and these writes are refused:
   *
   * - an assignment (`x = 1`, `x += 1`, `L[1] = 9`, `d["a"] = 7`), a
   *   declaration or a function clause of a name whose binding is in a
   *   scope around the scope of the run, also when the write comes from
   *   code that the program builds and evaluates
   *   (`Evaluate(Parse("x := 3"))`) or from a function of an outer scope
   *   that the program calls;
   * - a write of a local that a closure made before the run keeps (a
   *   counter made outside the run and called in it);
   * - a `type`, `protocol` or conformance statement, which writes the
   *   registries of the engine;
   * - a store into a cell of an array or a field of an object that existed
   *   when the run started (`a[1] = 9`, `p.age = 43`), because a binding of
   *   an outer scope can hold it.
   *
   * A refused write changes nothing, and its statement has the error value
   * `["Error", ["ErrorCode", "write-outside-run", name]]`, as for each
   * runtime error. A name that the run declares (`let x = 1`) is a binding
   * of the scope of the run: it shadows a name of an outer scope, and the
   * run writes it. An array or an object that the run makes is writable.
   * The seals are on the engine only while a part of the run executes: on
   * `executeEpsilAsync()`, a write that other work makes while the run waits
   * is not refused.
   *
   * Only the `interpret` mode keeps the writes: the option with the
   * `compile` or `compile-only` mode throws an `Error`, because compiled
   * code writes the cells of an array directly. */
  containWrites?: boolean;
  /** The number of elements that the collections made during the run may
   * have in total, to stop a program that allocates without bound before it
   * exhausts the memory of the host. An element is an operand of a list, a
   * tuple or another expression, a code unit of a string, a cell of an
   * array, an entry of a dictionary, or a field of an object (an object
   * with no field is one element).
   *
   * The count is the total of what the run makes, not the size of what is
   * still in memory: a list that is made and then dropped counts too, so
   * `xs = append(xs, i)` repeated `n` times counts about `n²/2` elements.
   * A `join` that is evaluated (`ys = join(xs, xs)`) counts the elements of
   * its operands, also when it keeps them in a lazy view and copies none,
   * so `xs = join(xs, xs)` repeated `n` times counts about `2ⁿ⁺¹` elements;
   * a finite lazy operand (`join(1..1000000, [0])`) counts in full.
   * A `join` that a reduction reads one element at a time
   * (`sum(join(xs, xs))`) makes no list, and its elements do not count.
   * The engine makes collections of its own as it evaluates (a sum, a
   * product), and they count too.
   *
   * Over the limit, the run ends at the next check, as for `timeLimitMs`:
   * the statement that runs then has the error value `["Error", message,
   * "allocation-limit"]`, which is the value of the program, and the
   * statements after it do not run. A collection is counted when it is
   * made, so one operation can make one collection past the limit before
   * the run ends; `arrayFrom` and `stringRepeat` check the limit before
   * they allocate. On `executeEpsilAsync()`, the collections that another
   * evaluation on the engine makes while the run waits count too, and such
   * an evaluation can be refused with the same error. A limit of an
   * enclosing run still applies. `NaN`, a negative value or a value that is
   * not an integer throws an `Error`.
   *
   * Only the `interpret` mode counts: the option with the `compile` or
   * `compile-only` mode throws an `Error`, because compiled code does not
   * count the collections that it makes. A limit of `Infinity` sets no limit
   * and is accepted in each mode. */
  allocationLimit?: number;
  /** The number of elements that a value of a top-level statement may
   * have. After each top-level statement, the run counts the elements of
   * the value of each top-level name that the statement declares or
   * assigns (and of each name that a function of the program assigns),
   * or, for a statement that writes no name, of the value of the
   * statement. An operand of a list or a tuple is one element, and the
   * operands of a list or a tuple in it count too: `[(1, 2), (3, 4)]` has
   * 6 elements. Another collection counts its number of elements (a range,
   * a set, a dictionary, a string, an array, a lazy collection), and one
   * with no finite number of elements is over every limit. In the
   * `compile` and `compile-only` modes, a value that compiled code made is
   * counted on its JavaScript array, with no conversion.
   *
   * Over the limit, the statement has the error value `["Error", message,
   * "element-limit"]` (reported as a `runtime-error` diagnostic when the
   * statement is not the last), and the statements after it do not run.
   * The names that the statement wrote keep their values. So `let L =
   * [1, 2, 3, 4, 5, 6]` followed by `L = [1]` stops at the first statement
   * with a limit of 5. A statement whose value is already an error is not
   * checked. The limit is checked between statements only: it does not
   * stop a statement that makes a large list, and the size of what a run
   * makes in total is `allocationLimit`. `NaN`, a negative value or a value
   * that is not an integer throws an `Error`; `Infinity` sets no limit. */
  elementLimit?: number;
}

/** The options of the run of a file module (`modules.ts`), which are not part
 * of the public API. */
export interface ExecuteEpsilModuleOptions extends ExecuteEpsilOptions {
  /** Called once, before the first statement runs, with the errors of the
   * static check of the program, in the order of the check. Not called when
   * the parse has an error. When the time budget expires during the check,
   * the list has the errors found so far, and no statement runs. The loader
   * stops the run of a module with an exception (`onStatement`), so it has no
   * result to read them from. */
  onStaticErrors?: (errors: readonly ParsingDiagnostic[]) => void;
}

export interface ExecuteEpsilAsyncOptions extends ExecuteEpsilOptions {
  /** An abort of this signal stops the program: the promise of
   * `executeEpsilAsync` rejects with a `CancellationError` whose `cause` is
   * the signal's reason, as every asynchronous evaluation of the engine
   * does. The signal is given to the `evaluateAsync()` of each statement
   * and read again between two statements. */
  signal?: AbortSignal;
  /** Hooks with which a debugger follows the run: they are called before
   * and after each statement of the source that the run evaluates on the
   * asynchronous route, and the run waits while a hook's promise is
   * pending. See `EpsilDebugHooks` for the statements that call them. */
  debug?: EpsilDebugHooks;
  /** Run the parallel loops of the statements that run as compiled code on
   * `ce.workers` (the `runAsync()` of the compiled code), with no iteration
   * budget: the time limits bound them. The `interpret` mode compiles no
   * statement, so the option has no effect there. It excludes
   * `iterationBudget`: the two together throw an `Error`. */
  parallel?: boolean;
}

export interface ExecuteEpsilResult {
  /** The value of the last executed statement (or `Nothing`). Runtime problems
   * surface here as `["Error", …]` values, never as thrown exceptions.
   *
   * When the last statement gives a finite lazy collection (`map(…)`,
   * `filter(…)`, `take(…)`, a comprehension), the value is the list, the
   * set or the dictionary of its elements, so `json` and `latex` show the
   * elements: `map(u => u + 1, [5, 6])` gives `["List", 6, 7]`, not the
   * `Map` expression. These collections stay as they are: a range (`1..4`),
   * a collection with no last element, a collection with more than
   * `ce.maxCollectionSize` elements, a collection whose function applies an
   * operator that has only an asynchronous handler, a collection whose
   * function has an effect when no bound on the number of its elements is
   * known before they are computed, a collection whose elements cannot be
   * computed, and a collection that has no positions and is neither a set
   * nor a dictionary (`map((e) => 1, {a: 1, b: 6})`). */
  value: Expression;
  /** Parse-time (and a few execution-time) problems: unparseable syntax, gated
   * host pragmas, a `#error` directive — plus a `static-type-error` diagnostic
   * for each type error the engine detects when the program is canonicalized
   * (reported *before* evaluation), and a `runtime-error` diagnostic for
   * each *non-final* statement that evaluated to an error value (its value is
   * discarded, so the problem would otherwise be invisible), unless the
   * static check reported that error. */
  diagnostics: ParsingDiagnostic[];
  /** The source range of the statement that produced `value` (the last
   * executed statement) — narrowed, when the value is an error, to the
   * innermost breadcrumb frame that maps onto the source (the `s` inside
   * `Characters(s)`, not the whole statement). When an assignment in a
   * function body or another block of the program made the error, because the
   * type of the variable refused the value, it is the range of that
   * assignment, and `valueNotes` gives the part of the last statement that
   * ran it. The final statement's
   * problems stay in `value` — deliberately NOT mirrored as a diagnostic,
   * since a program may legitimately *author* an `Error` value — so a host
   * that wants to point at the failing site anchors on this range instead. */
  valueRange?: [start: number, end: number];
  /** Explanations for the final statement's error value — the callee's
   * signature and where it was defined, when the value is an error raised by
   * a call that did not match its signature (see `signatureNotes()`), or the
   * code that ran the assignment at `valueRange`.
   *
   * Present for the same reason as `valueRange`: the final statement gets no
   * diagnostic, so a host that renders its error has nowhere else to read the
   * notes a `runtime-error` diagnostic would have carried. Absent when there
   * are none. */
  valueNotes?: DiagnosticNote[];
  /** Each top-level name that the program declares with `let` or `const`
   * or assigns at the top level (in a loop or an `if` of the top level
   * too, but not in a function body), in the order of the statement that
   * names it first, with its value after the run. A name that the program
   * only reads from the scope around it is not listed, and neither is a
   * function or a type. Empty when the program does not run (a parse
   * error). */
  values: EpsilTopValue[];
  /** Each top-level function that the program defines with a `function`
   * statement, in the order of its first clause, for a host that declares
   * it again on another engine. A clause whose statement is refused is not
   * listed. */
  functions: EpsilTopFunction[];
  /** One report for each top-level statement that ran, in source order. A
   * statement after one that ends the run (an expired time limit) has no
   * report. */
  statements: EpsilStatementReport[];
}

/** A top-level value of a program, in `ExecuteEpsilResult.values`. */
export interface EpsilTopValue {
  name: string;
  /** The type of the binding of the name after the run (`number` for
   * `let a = 1`, `rational<0.33..0.34>` for `const t = 1/3` in the
   * `interpret` mode, a type of floats in the `compile` mode). */
  type: BoxedType;
  /** `true` for a `const`. */
  constant: boolean;
  /** The type annotation of the `let` or `const`, as the parser reads it
   * (`"list<real>"` for `let xs: list<real> = …`), if any. */
  declaredType?: string;
  /** The route of the last statement that wrote the name. In the
   * `interpret` mode, every statement is `interpreted`. */
  route: 'compiled' | 'interpreted';
  /** The value of the name after the run. A declared name with no value
   * (`let v: real`) is the symbol itself, as `ce.box("v").evaluate()`
   * gives it. In the `compile` mode, the value that a compiled statement
   * made is boxed when the run ends, and the binding of the name holds the
   * same expression. */
  readonly expression: Expression;
  /** The JavaScript value of a name that a statement compiled to
   * JavaScript wrote last, as the compiled code gave it: a number, a
   * boolean, or an array for a list or a tuple. A host that passes the
   * value to its own compiled code reads it here and pays no conversion.
   * Do not change it. `undefined` in the `interpret` mode. */
  readonly js?: unknown;
}

/** A top-level function of a program, in `ExecuteEpsilResult.functions`. */
export interface EpsilTopFunction {
  name: string;
  /** One entry for each clause (an overload set has several), in source
   * order: the canonical `DefineFunction` MathJSON of the clause, with all
   * its operands, the attribute dictionary of a `hold` function included.
   * `ce.box(clause).evaluate()` on another engine defines the clause
   * there. */
  clauses: MathJsonExpression[];
}

/** The report of a top-level statement, in `ExecuteEpsilResult.statements`. */
export interface EpsilStatementReport {
  /** The range of the statement in the source. */
  range: [start: number, end: number];
  /** `declaration` for a `function`, `type`, `protocol`, conformance,
   * `import` or `export` statement; otherwise the route of the statement,
   * which is `interpreted` in the `interpret` mode. */
  route: 'compiled' | 'interpreted' | 'declaration';
  /** The top-level names that the statement declares or assigns, in source
   * order. An assignment in a function body that the statement defines or
   * calls is not counted. */
  names: string[];
  /** Why a statement of the `compile` or `compile-only` mode did not run
   * as compiled code: `code` is the code of the decline of the compiler
   * (`CompileDiagnostic.code`) or one of `symbolic-input` (the statement
   * reads a name that has no value), `unknown-input-type` (it reads a name
   * whose type is not settled, such as `unknown` or a union of a number and
   * a string), `stale-read` (it assigns a name that a function it calls
   * reads), `constant-assignment` (it assigns a constant, which the
   * interpreter reports), `unsupported-type` (a name it writes has a type
   * that compiled code does not carry, such as a string, a record or a
   * function),
   * `result-mismatch` (a value of the compiled code is not a value of its
   * type, such as `NaN` for a `number` that the engine computes as a
   * complex number), `run-error` (the compiled code threw), `no-value` (a
   * declaration with no value) or `compile-error`. `input` names the name
   * the code is about, when there is one. */
  declined?: { code: string; message: string; input?: string };
  /** Milliseconds. `run` is the time of the evaluation of the statement,
   * its report included. In the `compile` and `compile-only` modes,
   * `compile` is the time of the compilation of a value statement (an
   * attempt that declined included) and `convert` the time of the
   * conversion of values between the engine and JavaScript, and `run` the
   * rest. */
  time: { compile?: number; run: number; convert?: number };
  /** The parallel loops that ran with `runAsync()` (`parallel`), one report
   * for each run of a loop. */
  loops?: ParallelLoopReport[];
  /** The warnings of the compilation of the statement
   * (`CompilationResult.warnings`), such as the warning of a seeded random
   * draw. */
  warnings?: CompileDiagnostic[];
}

/**
 * Parse and execute an Epsil program against a compute engine.
 *
 * Flow (plan §1): parse → report canonicalization-time type errors (nothing
 * runs; see `staticDiagnostics()`) → evaluate each top-level statement
 * **sequentially in `ce`'s current scope** (so a notebook cell-chain's
 * declarations persist — no scope is pushed around the whole program; engine
 * `Block`/`Function` still scope themselves). The returned `value` is the last
 * statement's evaluated value.
 *
 * Two invariants (`docs/principles.md`, plan §5):
 *  - **Symbolic-by-default.** Evaluation uses the engine's exactness contract:
 *    `ln(2)` stays symbolic; numeric approximation is explicit (`N(expr)`).
 *  - **Errors are values.** A runtime problem becomes an `["Error", …]` value
 *    captured into `value`; nothing throws to the host. *Parse* problems (and a
 *    `#error` directive) go to `diagnostics`.
 *
 * `while`/`for` lower to the engine's imperative `Loop` (see `parser.ts`), so
 * they evaluate as ordinary engine primitives — no special handling here.
 */
/** Source of {@link executeEpsil}'s batch ids. Monotone and never reused: the
 * ids are only ever compared for equality with the stamp an earlier install of
 * the same run left on the protocol registry (ruling P47). */

/** A new batch id, for a run of `executeEpsil` or a check by `checkEpsil`. */
export function nextEpsilBatchId(): number {
  return nextProgramBatchId();
}

/** Throw an `Error` for an option of a run that is invalid or that names a
 * mode the run does not have (`ExecuteEpsilOptions.mode`). */
function checkRunOptions(
  options: (ExecuteEpsilOptions & { parallel?: boolean }) | undefined
): void {
  if (options === undefined) return;
  const mode: unknown = options.mode;
  if (
    mode !== undefined &&
    mode !== 'interpret' &&
    mode !== 'compile' &&
    mode !== 'compile-only'
  )
    throw new Error(
      `executeEpsil: unknown mode ${JSON.stringify(mode)}; the modes are "interpret", "compile" and "compile-only"`
    );
  const budget = options.iterationBudget;
  if (budget !== undefined && !(budget > 0))
    throw new Error(
      `executeEpsil: \`iterationBudget\` must be a number greater than 0, got ${String(budget)}`
    );
  if (budget !== undefined && options.parallel === true)
    throw new Error(
      'executeEpsil: `iterationBudget` and `parallel` cannot be used together'
    );
  const limit = options.timeLimitMs;
  if (limit !== undefined && !(limit >= 0))
    throw new Error(
      `executeEpsil: \`timeLimitMs\` must be a number of at least 0, got ${String(limit)}`
    );
  if (
    options.containWrites === true &&
    mode !== undefined &&
    mode !== 'interpret'
  )
    throw new Error(
      `executeEpsil: \`containWrites\` requires the "interpret" mode, got ${JSON.stringify(mode)}`
    );
  const allocation = options.allocationLimit;
  if (
    allocation !== undefined &&
    allocation !== Infinity &&
    !(Number.isInteger(allocation) && allocation >= 0)
  )
    throw new Error(
      `executeEpsil: \`allocationLimit\` must be an integer of at least 0, got ${String(allocation)}`
    );
  // Compiled code does not count what it allocates, so a limit there would
  // not stop a program that allocates without bound.
  if (
    allocation !== undefined &&
    allocation !== Infinity &&
    mode !== undefined &&
    mode !== 'interpret'
  )
    throw new Error(
      `executeEpsil: \`allocationLimit\` requires the "interpret" mode, got ${JSON.stringify(mode)}`
    );
  const elements = options.elementLimit;
  if (
    elements !== undefined &&
    elements !== Infinity &&
    !(Number.isInteger(elements) && elements >= 0)
  )
    throw new Error(
      `executeEpsil: \`elementLimit\` must be an integer of at least 0, got ${String(elements)}`
    );
}

/** The number of elements of `value`, as the `elementLimit` option counts
 * them, or a number over `limit` as soon as the count passes it. An operand
 * of a list or a tuple is one element, and the operands of a nested list or
 * tuple count too; another collection counts its `count`, and one with no
 * finite count is `Infinity`. */
function elementCount(value: Expression, limit: number): number {
  let total = 0;
  const pending: Expression[] = [value];
  while (pending.length > 0 && total <= limit) {
    const e = pending.pop()!;
    if (isFunction(e, 'List') || isFunction(e, 'Tuple')) {
      total += e.nops;
      for (const op of e.ops)
        if (isFunction(op) || op.isCollection === true) pending.push(op);
      continue;
    }
    if (e.isCollection === true) {
      const count = e.count;
      total += typeof count === 'number' ? count : Infinity;
    }
  }
  return total;
}

/** The number of elements of a value that compiled code made (a number, a
 * boolean, or an array for a list or a tuple), counted as `elementCount()`
 * counts the boxed value, or a number over `limit` as soon as the count
 * passes it. */
function jsElementCount(value: unknown, limit: number): number {
  let total = 0;
  const pending: unknown[] = [value];
  while (pending.length > 0 && total <= limit) {
    const v = pending.pop();
    if (Array.isArray(v)) {
      total += v.length;
      for (const item of v) if (Array.isArray(item)) pending.push(item);
    } else if (ArrayBuffer.isView(v)) {
      total += (v as unknown as { length: number }).length ?? 0;
    }
  }
  return total;
}

/** The check of the `elementLimit` option (`ce._epsilStatementCheck`), or
 * `undefined` when the option sets no limit. `ops` are the statements of the
 * `Program` of the run, and `order` the index in the source of each. A
 * statement of another `Program` that a statement evaluates is not
 * checked. */
function elementLimitCheck(
  ce: ComputeEngine,
  limit: number | undefined,
  names: StatementNames | undefined,
  ops: ReadonlyArray<Expression>,
  order: readonly number[],
  runner: CompiledStatementRunner | undefined
): ComputeEngine['_epsilStatementCheck'] {
  if (limit === undefined || limit === Infinity) return undefined;
  const refusal = (what: string): Expression =>
    ce._fn('Error', [
      ce.string(
        `${what} has more than ${limit} elements, the element limit of the run`
      ),
      ce.string('element-limit'),
    ]);
  // The value of `name` as the run holds it: the JavaScript value that a
  // compiled statement made, else the value of its definition.
  const valueOf = (name: string): unknown => {
    const js = runner?.jsOf(name);
    if (js !== undefined) return js;
    const definition = ce.lookupDefinition(name);
    return definition !== undefined && isValueDef(definition)
      ? definition.value.value
      : undefined;
  };
  // The value of each name that a function body assigns, when it was last
  // checked: such a name is checked only when its value changed since, so
  // that a value from before the run (a name of an outer scope) does not
  // stop a statement that did not write it.
  const volatile = names?.volatile ?? new Set<string>();
  const seen = new Map<string, unknown>();
  for (const name of volatile) seen.set(name, valueOf(name));
  return (statement, i, value) => {
    if (ops[i] !== statement || DECLARATION_STATEMENTS.has(statement.operator))
      return undefined;
    const written = names?.written[order[i]] ?? [];
    let writes = false;
    for (const name of new Set([...written, ...volatile])) {
      const v = valueOf(name);
      const own = written.includes(name);
      if (!own && v === seen.get(name)) continue;
      if (volatile.has(name)) seen.set(name, v);
      if (v === undefined) continue;
      if (own) writes = true;
      const count =
        typeof v === 'object' && v !== null && 'isCollection' in v
          ? elementCount(v as Expression, limit)
          : jsElementCount(v, limit);
      if (count > limit) return refusal(`\`${name}\``);
    }
    if (!writes && elementCount(value, limit) > limit)
      return refusal('The value of the statement');
    return undefined;
  };
}

/** The `_withBudget()` limit of the span of a run: its time limit and its
 * allocation limit, or `undefined` when the options set neither. An
 * `allocationLimit` of `Infinity` arms no budget. */
function runBudget(
  options: ExecuteEpsilOptions | undefined
): { ms?: number; allocation?: number; label: string } | undefined {
  const ms = options?.timeLimitMs;
  const allocation =
    options?.allocationLimit === Infinity
      ? undefined
      : options?.allocationLimit;
  if (ms === undefined && allocation === undefined) return undefined;
  return { ms, allocation, label: 'epsil:program' };
}

/** The result of the steps of a run, before `executeEpsilRun()` gives the
 * fields that a run which ends before its statements leaves empty. */
type RunStepsResult = Omit<
  ExecuteEpsilResult,
  'values' | 'functions' | 'statements'
> &
  Partial<Pick<ExecuteEpsilResult, 'values' | 'functions' | 'statements'>>;

export function executeEpsil(
  ce: ComputeEngine,
  source: string,
  options?: ExecuteEpsilOptions
): ExecuteEpsilResult {
  checkRunOptions(options);
  const budget = runBudget(options);
  if (budget !== undefined)
    return ce._withBudget(budget, () =>
      executeEpsil(ce, source, {
        ...options,
        timeLimitMs: undefined,
        allocationLimit: undefined,
      })
    );
  // The run has one program
  // environment (rule 10 of
  // `docs/plans/2026-11-09-binding-units-slice-1-spec.md`): each statement
  // is boxed in it, and its evaluation by this driver writes in it, so a
  // later statement reads what an earlier one required.
  return ce._withProgramEnvironment(() => {
    const steps = executeEpsilRun(ce, source, options);
    let step = steps.next();
    while (!step.done) {
      // An exception of `evaluate()` goes back into the run, at the
      // statement that yielded: its `catch` makes the error the value of the
      // statement.
      let value: Expression;
      try {
        const stmt = step.value;
        value = ce._boxingState.asProgramStatement(() => stmt.evaluate());
      } catch (e) {
        step = steps.throw(e);
        continue;
      }
      step = steps.next(value);
    }
    return step.value;
  });
}

/**
 * Parse and execute an Epsil program as `executeEpsil` does, with each
 * top-level statement evaluated by `evaluateAsync()`: an operator that has
 * an asynchronous handler (a `FindFit` whose scan runs on the engine's
 * worker pool, an operator with only an `evaluateAsync` handler) runs on its
 * asynchronous route, and the caller can wait for the program without
 * blocking its thread for the whole run. The result is the result of
 * `executeEpsil` for the same program (ROADMAP CE-314.1).
 *
 * The time limit of an enclosing `ce.withTimeLimit()` span applies to the
 * whole program, as on the synchronous route, although the span closes when
 * this function returns its promise: the deadline frame is read when the
 * call starts and put back in place for each part of the run.
 *
 * Between two statements, the run waits for the statement's evaluation,
 * and other work can run on the engine meanwhile: an evaluation, a
 * declaration, a second program. The state of the run (the batch, the
 * hooks of its statements, the debug hooks, the import resolver, the seals
 * of `containWrites`, the deadline frame) is on the engine only during the
 * parts of the run: while it waits, the engine holds the state outside the
 * run, and the evaluation of the statement puts the state of the run back
 * in place for each of its own parts (`AsyncEvaluation.epsilRun`,
 * `compute-engine/epsil-run-fields.ts`). So a declaration made by other
 * work is not a statement of this program, an error of that work is not
 * reported in its diagnostics, and a statement of that work does not call
 * its debug hooks.
 *
 * Two things are shared with that work. The program runs in the engine's
 * current scope, as on the synchronous route: a name that it defines is
 * seen by that work as soon as it is defined. And the allocation budget of
 * the run (`allocationLimit`) also counts the collections that work makes
 * when it has no allocation budget of its own (`_asyncAllocationFrames`).
 */
export async function executeEpsilAsync(
  ce: ComputeEngine,
  source: string,
  options?: ExecuteEpsilAsyncOptions
): Promise<ExecuteEpsilResult> {
  const signal = options?.signal;
  const aborted = (): CancellationError =>
    new CancellationError({ cause: signal?.reason });
  if (signal?.aborted) throw aborted();
  checkRunOptions(options);
  // The deadline frame of the run (the frame of the span around the call,
  // if any, narrowed by `timeLimitMs` and `allocationLimit`), and the frame
  // the engine has outside the run: when the call starts, then when the run
  // resumes after each wait (the host may have closed the span since).
  const callFrame = ce._deadlineFrame;
  const budget = runBudget(options);
  const hostFrame =
    budget === undefined
      ? callFrame
      : ce._withBudget(budget, () => ce._deadlineFrame);
  // A debug run has a pause clock of its own (`PauseClock`): the frame of the
  // run is the host's frame on that clock (a frame with no deadline when
  // there is no span), so that a time limit of the run, and of each span
  // inside it, counts running time only. A frame made outside the run keeps
  // the `Date.now()` clock.
  const debugRun =
    options?.debug === undefined
      ? undefined
      : (() => {
          const clock = makePauseClock();
          return {
            clock,
            frame: frameOnClock(
              hostFrame ?? { at: Infinity, spans: [] },
              clock
            ),
          };
        })();
  const runFrame = debugRun?.frame ?? hostFrame;
  let outsideFrame = callFrame;
  // The program environment of the run
  // (rule 10 of `docs/plans/2026-11-09-binding-units-slice-1-spec.md`, see
  // `executeEpsil()`). It is put in place for each synchronous part of the
  // run, and never across an `await`: other work can run on the engine
  // then. The evaluation of a statement captures it when it starts
  // (`AsyncEvaluation.operation`).
  const program = UnitEnvironment.forOperation(
    undefined,
    ce.context?.lexicalScope
  );
  const inProgram = <T>(fn: () => T): T =>
    ce._boxingState.withOperation(program, fn);
  // The state of the engine outside the run (`epsil-run-fields.ts`): when
  // the call starts, then when the run resumes after each wait. The fields
  // that the run sets (its debug hooks, and those that `executeEpsilRun()`
  // sets) are on the engine during the parts of the run only.
  let outsideRun = readEpsilRun(ce);
  // The token of the run, which the evaluations it starts carry: it is
  // marked as ended when the run ends (`endEpsilRun()`).
  const token = newEpsilRunToken();
  ce._epsilRunToken = token;
  if (options?.debug !== undefined) {
    ce._epsilDebugHooks = options.debug;
    ce._epsilDebugRun = debugRun;
  }
  // The collections that the run makes after an `await` count against its
  // allocation budget (`_allocationFrame`), also when the frame on the engine
  // is then the frame outside the run. The frame is removed when the run
  // ends, in whatever order the runs in progress end.
  const allocationFrame =
    runFrame?.allocation === undefined ? undefined : runFrame;
  if (allocationFrame !== undefined)
    ce._asyncAllocationFrames.push(allocationFrame);
  // The frame outside the run is put back on every exit, an exception
  // included: the span around the call has closed, and its frame must not
  // stay on the engine.
  try {
    ce._deadlineFrame = runFrame;
    const steps = executeEpsilRun(ce, source, options);
    // The parts of the run between two statements are synchronous; each ends
    // when the generator yields the next statement to evaluate.
    let step = inProgram(() => steps.next());
    while (!step.done) {
      // The evaluation starts here, with the fields of the run in place: it
      // reads the deadline frame when it starts. With `materialization:
      // false`, `evaluateAsync()` does not list a final lazy view
      // (`materializeFinalResultAsync()`): the run lists the value of the
      // last statement in `listedFinalValue()`, with the time limit of a
      // statement, and a canceled walk gives an error value.
      let pending: Promise<Expression>;
      try {
        const stmt = step.value;
        pending = inProgram(() =>
          ce._boxingState.asProgramStatement(() =>
            stmt.evaluateAsync({ signal, materialization: false })
          )
        );
      } catch (e) {
        step = inProgram(() => steps.throw(e));
        continue;
      }
      ce._deadlineFrame = outsideFrame;
      const runFields = readEpsilRun(ce);
      writeEpsilRun(ce, outsideRun);
      let value: Expression | undefined;
      let failure: { error: unknown } | undefined;
      try {
        value = await pending;
      } catch (e) {
        failure = { error: e };
      }
      outsideFrame = ce._deadlineFrame;
      ce._deadlineFrame = runFrame;
      outsideRun = readEpsilRun(ce);
      writeEpsilRun(ce, runFields);
      if (signal?.aborted) {
        // The `finally` blocks of the run restore what it changed.
        inProgram(() => steps.return(undefined as never));
        throw failure?.error instanceof CancellationError
          ? failure.error
          : aborted();
      }
      // A statement whose evaluation rejects is handled as a statement whose
      // `evaluate()` throws: its error becomes the value of the statement.
      step = inProgram(() =>
        failure !== undefined ? steps.throw(failure.error) : steps.next(value!)
      );
    }
    return step.value;
  } finally {
    if (allocationFrame !== undefined) {
      const frames = ce._asyncAllocationFrames;
      const at = frames.lastIndexOf(allocationFrame);
      if (at >= 0) frames.splice(at, 1);
    }
    ce._deadlineFrame = outsideFrame;
    // The run has ended (`executeEpsilRun()` has restored what it set): the
    // state outside the run is put back, with the changes that other work
    // made during the waits.
    writeEpsilRun(ce, outsideRun);
    endEpsilRun(token);
  }
}

export interface ApplyEpsilAsyncOptions {
  /** An abort of this signal stops the application: the promise of
   * `applyEpsilAsync` rejects with a `CancellationError` whose `cause` is
   * the signal's reason, as for `executeEpsilAsync`. */
  signal?: AbortSignal;
  /** Hooks with which a debugger follows the application, as in
   * `ExecuteEpsilAsyncOptions.debug`. They are called for the statements of
   * the body of the function (with the source of the run that defined it,
   * `EpsilDebugStatement.sourceContent`), and of each function that it
   * calls. No statement is called for the application itself. */
  debug?: EpsilDebugHooks;
}

/**
 * Apply the function value `fn` to `args` on the asynchronous route, as a
 * statement of `executeEpsilAsync()` that calls it does, and return its
 * value.
 *
 * Use it to call a function that an earlier run of Epsil defined or
 * returned, such as a timer callback that a notebook cell gave to its host,
 * under a debugger: with `options.debug`, the hooks are installed and the
 * time limit counts running time only, as in a debug run of
 * `executeEpsilAsync()`, and the hooks are called for the statements of the
 * function. A wrapper program that calls the function would call them for
 * its own statements too.
 *
 * `fn` is a function value (`ce.box("cb").evaluate()`), or the name of a
 * function. The function runs in the scope in which it was defined: an
 * assignment of a variable of a notebook cell changes the variable of that
 * cell.
 *
 * The result is the result of `executeEpsilAsync()` for a program whose
 * value is the call:
 *
 * - A runtime problem is a value (`["Error", …]`), not an exception. A
 *   timeout of a `ce.withTimeLimit()` span around the call is an error
 *   value whose second operand is the cause (`"timeout"`).
 * - When the function gives a finite lazy collection, the value is the list
 *   of its elements.
 * - `diagnostics` is empty and `valueRange` is not given: the statements of
 *   the function are in the source of an earlier run. Thus an error in a
 *   statement of the function whose value is discarded is not reported, as
 *   a run reports it with a `runtime-error` diagnostic. A host that needs
 *   it reads the value of each statement in `debug.afterStatement`.
 * - `values`, `functions` and `statements` are empty: the application
 *   defines no name and has no statement of its own.
 *
 * The promise rejects when the `signal` is aborted (a `CancellationError`),
 * and when a debug hook throws (its error).
 *
 * Other work can run on the engine while the application waits, as during
 * a wait of `executeEpsilAsync()`: a statement of that work does not call
 * the debug hooks.
 */
export async function applyEpsilAsync(
  ce: ComputeEngine,
  fn: Expression,
  args: ReadonlyArray<Expression>,
  options?: ApplyEpsilAsyncOptions
): Promise<ExecuteEpsilResult> {
  const signal = options?.signal;
  const aborted = (): CancellationError =>
    new CancellationError({ cause: signal?.reason });
  if (signal?.aborted) throw aborted();
  // The deadline frame of the application, on a pause clock of its own in
  // a debug run, as in `executeEpsilAsync()`.
  const hostFrame = ce._deadlineFrame;
  const debugRun =
    options?.debug === undefined
      ? undefined
      : (() => {
          const clock = makePauseClock();
          return {
            clock,
            frame: frameOnClock(
              hostFrame ?? { at: Infinity, spans: [] },
              clock
            ),
          };
        })();
  const runFrame = debugRun?.frame ?? hostFrame;
  // The state outside the application, as in `executeEpsilAsync()`: the
  // debug hooks are on the engine during the parts of the application only.
  let outsideRun = readEpsilRun(ce);
  const token = newEpsilRunToken();
  ce._epsilRunToken = token;
  if (options?.debug !== undefined) {
    ce._epsilDebugHooks = options.debug;
    ce._epsilDebugRun = debugRun;
  }
  let outsideFrame = hostFrame;
  try {
    let pending: Promise<Expression> | undefined;
    let failure: { error: unknown } | undefined;
    // The evaluation reads the deadline frame when it starts.
    ce._deadlineFrame = runFrame;
    try {
      // The function is code of a program: it runs with no iteration
      // limit, as in `executeEpsilRun()`.
      ce._liftDefaultIterationLimit();
      // The library's `Apply`, not a definition of the name `Apply` in the
      // current scope.
      const call = ce._libraryCall('Apply', [fn, ...args])!;
      // The value is listed in `listedFinalValue()`, as in
      // `executeEpsilAsync()`.
      pending = call.evaluateAsync({ signal, materialization: false });
    } catch (e) {
      failure = { error: e };
    }
    ce._deadlineFrame = outsideFrame;
    const runFields = readEpsilRun(ce);
    writeEpsilRun(ce, outsideRun);
    let value: Expression | undefined;
    if (pending !== undefined) {
      try {
        value = await pending;
      } catch (e) {
        failure = { error: e };
      }
    }
    outsideFrame = ce._deadlineFrame;
    outsideRun = readEpsilRun(ce);
    writeEpsilRun(ce, runFields);
    if (signal?.aborted)
      throw failure?.error instanceof CancellationError
        ? failure.error
        : aborted();
    if (failure !== undefined) {
      if (isDebugHookFailure(failure.error)) throw failure.error;
      value = applicationFailureValue(ce, failure.error);
    }
    if (value!.isLazyCollection) value = listedFinalValue(ce, value!, runFrame);
    return {
      value: value!,
      diagnostics: [],
      values: [],
      functions: [],
      statements: [],
    };
  } finally {
    ce._deadlineFrame = outsideFrame;
    writeEpsilRun(ce, outsideRun);
    endEpsilRun(token);
  }
}

/** The error value of an application of `applyEpsilAsync()` whose
 * evaluation threw `e`: the value that a statement of a program that
 * throws `e` gets (`programFailureValue()`, `compute-engine/function-utils.ts`).
 * It is built with no deadline frame, because the frame can have expired. */
function applicationFailureValue(ce: ComputeEngine, e: unknown): Expression {
  const frame = ce._deadlineFrame;
  ce._deadlineFrame = undefined;
  try {
    const constant = constantAssignmentName(e);
    if (constant !== undefined)
      return ce.error(['constant-assignment', constant]);
    return failureErrorValue(ce, e);
  } finally {
    ce._deadlineFrame = frame;
  }
}

/** The error value of an evaluation that threw `e`: `["Error", message]`,
 * with the cause as a second operand when `e` is a cancellation. The cause
 * is the one that the statement loop of the engine writes
 * (`programFailureValue()`, `compute-engine/function-utils.ts`). */
function failureErrorValue(ce: ComputeEngine, e: unknown): Expression {
  const message = ce.string(e instanceof Error ? e.message : String(e));
  const cause =
    cancellationCause(e) ??
    (e instanceof CancellationError ? budgetCauseOf(e) : undefined);
  return ce._fn(
    'Error',
    cause === undefined ? [message] : [message, ce.string(cause)]
  );
}

/**
 * The run of a program, shared by `executeEpsil` and `executeEpsilAsync`: a
 * generator that yields each top-level statement to evaluate and receives
 * its value. The synchronous driver evaluates it with `evaluate()`, the
 * asynchronous one with `evaluateAsync()`; everything else is this code.
 */
function* executeEpsilRun(
  ce: ComputeEngine,
  source: string,
  options: ExecuteEpsilOptions | undefined
): Generator<Expression, ExecuteEpsilResult, Expression> {
  // The BATCH (ruling P47): everything below — the static pre-pass and the
  // evaluation loop alike — runs under one id, which the protocol registry
  // stamps on the implementations it installs so that a second implementation
  // block for one (type, protocol) pair in this program is an error while a
  // later batch replaces. Restored rather than cleared, so a nested run (a
  // host re-entering the interpreter) leaves the outer batch intact.
  const enclosingBatch = ce._epsilBatchId;
  ce._epsilBatchId = nextEpsilBatchId();
  // The Epsil spelling of the library, for the protocol dispatchers the
  // batch installs (`IComputeEngine._epsilLibraryName`).
  const enclosingLibraryName = ce._epsilLibraryName;
  ce._epsilLibraryName = canonicalLibraryName;
  // The nested-statement hook the evaluation loop installs (see
  // `nestedStatementReporter`). The loop restores it when it ends; this
  // restores it too when the run ends with an exception. Restored rather
  // than cleared, so a nested run leaves the outer run's hook in place.
  const enclosingStatementHook = ce._epsilStatementResultHook;
  const enclosingUndecidedHook = ce._epsilUndecidedPredicateHook;
  // The deadline frame of the run. The statement loop removes it from the
  // engine when a statement ends with an expired time or step budget (see
  // the `catch` of the statement loop); it is put back when the run ends.
  const runFrame = ce._deadlineFrame;
  // The resolver of the `import` statements, for the run only. The
  // asynchronous driver keeps it in place while it waits for a statement,
  // as it keeps the batch id.
  const enclosingResolver = ce.importResolver;
  if (options?.resolveImport !== undefined)
    ce.importResolver = options.resolveImport;
  // The seals of a contained run (`containWrites`), in place until the run
  // ends, also while the asynchronous driver waits for a statement.
  const endContainment =
    options?.containWrites === true
      ? enterContainedRun(ce, ce.context.lexicalScope, peekNextSerial(ce))
      : undefined;
  try {
    // A program runs with no iteration limit: a loop written by its author
    // runs until it ends, and the host's time budget is the bound. A limit
    // that the host assigned to the engine still applies. The engine keeps
    // the lifted limit after the run, so that a lazy collection the program
    // returns can be enumerated by the host in full.
    ce._liftDefaultIterationLimit();
    const result = yield* executeEpsilSteps(ce, source, options, runFrame);
    return {
      ...result,
      diagnostics: writtenValue(
        withoutRepeatedStaticErrors(result.diagnostics)
      ),
      values: result.values ?? [],
      functions: result.functions ?? [],
      statements: writtenValue(result.statements ?? []),
    };
  } finally {
    ce._deadlineFrame = runFrame;
    ce._epsilBatchId = enclosingBatch;
    ce._epsilLibraryName = enclosingLibraryName;
    ce._epsilStatementResultHook = enclosingStatementHook;
    ce._epsilUndecidedPredicateHook = enclosingUndecidedHook;
    ce.importResolver = enclosingResolver;
    endContainment?.();
  }
}

function* executeEpsilSteps(
  ce: ComputeEngine,
  source: string,
  options: ExecuteEpsilOptions | undefined,
  /** The deadline frame of the run, as `executeEpsilRun()` read it. */
  runFrame: ComputeEngine['_deadlineFrame']
): Generator<Expression, RunStepsResult, Expression> {
  const diagnostics: ParsingDiagnostic[] = [];

  let ast: MathJsonExpression;
  // The names of the program that each statement reads, declares and
  // writes, for the reports of the statements (`EpsilStatementReport`) and
  // `depends-on-failed`. Read from the tree of the parser, before
  // `resolveLibraryNames()` changes it.
  let names: StatementNames | undefined;
  // The object identifies the statements of this run
  // (`isUnreportedRefusal()`), also when another run has the same text.
  const statementSource: StatementSource = {
    content: source,
    url: options?.url,
  };
  try {
    const [parsed, parseDiagnostics] = parseEpsil(source, options?.url, {
      parseLatex: islandParser(ce, options?.parseLatex),
      allowHostPragmas: options?.allowHostPragmas ?? false,
      // The engine's already-declared type names, so an annotation naming a
      // host type resolves at parse time. `names` walks the scope chain.
      typeNames: ce._typeResolver.names,
      // The engine's PROTOCOL names — a separate set (protocols are not types,
      // ruling P8), consulted only on the unknown-type path so that
      // `function f(x: Comparable)` is reported as `protocol-in-type-position`.
      protocolNames: visibleNames(ce._protocolRegistry),
      // …and which of those names are sum VARIANTS, so re-running a
      // sugar-declared sum still reads as the sugar (see `parseEpsil`).
      sumVariants: sumVariantNames(ce),
      // The parameters of a generic type that an earlier program declared,
      // for a conformance with no `where` clause (`type box<T> is Sized`).
      typeParameters: (name) => declaredTypeParameters(ce, name),
      // Parsing and lexing consume the same host budget as execution.
      deadline: ce._deadlineFrame,
      // A definition `Sin(x) := 5` would replace the library function `Sin`
      // on this engine, so the parse refuses it.
      isLibraryFunction: (name) => isUnownedLibraryFunction(ce, name),
    });
    // The Epsil spellings of the library (`sin`, `pi`) become the library
    // names (`Sin`, `Pi`) here, before anything reads the tree — the static
    // pass, the advisory scans, and the evaluation loop all see `Sin`. The
    // raw tree the parser produced is not kept: the diagnostics index the
    // SOURCE, and every node keeps its offsets through the rewrite.
    if (!parseDiagnostics.some((x) => x.severity === 'error'))
      names = statementNames(programTreeSites(ce, parsed, source, true));
    ast = resolveLibraryNames(parsed, source, ce);
    // The source of each statement, for a debugger that follows a later run
    // which calls a function of this one (`EpsilDebugStatement.sourceContent`).
    noteStatementSources(ce._epsilStatementSources, ast, statementSource);
    diagnostics.push(...parseDiagnostics);
  } catch (e) {
    // A `#error` pragma throws a `FatalParsingError`. A cell must NOT throw to
    // the host (plan §5) — convert it to a diagnostic and return `Nothing`.
    if (e instanceof FatalParsingError) {
      diagnostics.push(
        makeDiagnostic(['error-directive', e.message], [0, source.length])
      );
      return { value: ce.Nothing, diagnostics };
    }
    if (isTimeoutCancellation(e)) {
      return {
        value: ce.box([
          'Error',
          { str: e instanceof Error ? e.message : 'Timeout exceeded' },
          // A spent step budget is a budget expiry too (the host's
          // deterministic guard); the error value names which one fired.
          { str: budgetCauseOf(e) },
        ]),
        diagnostics,
        valueRange: [0, source.length],
      };
    }
    throw e;
  }

  // A program whose parse has an error does not run (CE-2182): the tree the
  // parser recovered is a guess, and a guess that drops a statement (`n *= 2`
  // in a `while` loop) can change the result or never end. The diagnostics
  // are the result, with those of the static pass on the statements that hold
  // no error, as `checkEpsil()` reports them (CE-2184).
  if (diagnostics.some((x) => x.severity === 'error')) {
    const checkable = checkableStatements(ast, source, diagnostics);
    try {
      if (checkable !== null)
        staticDiagnostics(ce, checkable, source, diagnostics);
    } catch (e) {
      if (!isTimeoutCancellation(e)) throw e;
      // The budget expired during the check: the value says so, as for an
      // expiry during the parse, and the diagnostics found so far stay.
      return {
        value: ce.box([
          'Error',
          { str: e instanceof Error ? e.message : 'Timeout exceeded' },
          { str: budgetCauseOf(e) },
        ]),
        diagnostics,
        valueRange: [0, source.length],
      };
    }
    return { value: ce.Nothing, diagnostics };
  }

  // Unwrap a top-level `Block` into its statement list. The parser wraps a
  // multi-statement program in `Block`; a single statement is not wrapped, and
  // an empty program is `Nothing`. A top-level `Block` node is unambiguously the
  // program wrapper: top-level `{…}` source is a dictionary, statement
  // blocks parse only in keyword position, and a program whose only statement is a `do { … }` block is wrapped too, so
  // that block stays a nested scope (`Block(Block(…))`).
  const sourceStatements =
    operator(ast) === 'Program' ? [...operands(ast)] : [ast];
  let statements = sourceStatements;

  // Where this program binds each of its names, for the "defined here" note a
  // signature error carries. Read from the raw AST, the only tree with source
  // offsets — so it must be collected before anything canonicalizes.
  const defSites = definitionSites(ast);

  // Static (canonicalization-time) type errors, reported *before* anything
  // runs — `"a" + 1` is a static failure, not a runtime one (plan §5). The
  // program then evaluates exactly as it otherwise would: the same mistake
  // may surface a second time as a `runtime-error` diagnostic or as an error
  // value, and that duplication is accepted (a static diagnostic never
  // suppresses evaluation), except where the loop below can tell that the
  // pass, or the parser, already reported the error value of a statement:
  // the conditions of `reportedStatically` list those cases (a refused
  // declaration, an assignment to a `const` or to an import, a stray
  // `break`, and others), and such a value is not reported again. A
  // program whose parse has an error never gets here (the gate above).
  //
  // Cost: the pass boxes each statement, and the code below boxes the
  // whole program again, once, before the loop evaluates its statements.
  // The two boxings are not shared. Programs are small and canonicalization
  // is cheap next to evaluation.
  // Set when the host's time budget expired DURING the static pass. The
  // evaluation loop's first act is the same deadline check, so it records the
  // cancellation as the program's value; the flag only spares the advisory
  // pre-evaluation scans, which walk the whole program and have no business
  // running once the budget is gone.
  let budgetExpired: unknown;
  // The `function` statements that the run refuses only because their body
  // writes a constant: the pass reports the write, and not the refusal.
  const unreportedRefusals: UnreportedRefusals = new Map();
  try {
    // The pass writes into `diagnostics` as it goes (rather than returning
    // an array) so that everything it established BEFORE a deadline breach
    // is kept — see the parameter note on `staticDiagnostics`.
    staticDiagnostics(ce, ast, source, diagnostics, { unreportedRefusals });
  } catch (e) {
    // The pass boxes every statement, so it can outlive the host's time
    // budget on its own. `staticDiagnostics` lets an expired budget through
    // (its per-statement catch keeps only ordinary boxing failures) — and
    // the pass is a report, so there is nothing to convert it into here.
    if (!isTimeoutCancellation(e)) throw e;
    budgetExpired = e;
  }
  (options as ExecuteEpsilModuleOptions | undefined)?.onStaticErrors?.(
    writtenValue(diagnostics.filter((x) => x.severity === 'error'))
  );

  // Parameters that shadow an engine constant — `f(Pi) = Pi + 1` declares a
  // parameter NAMED `Pi` (the uniform binding convention, shared with match
  // patterns), so the body's `Pi` is the argument, not π. Advisory; one
  // diagnostic per name per program run. Skipped when the static pass
  // reported an error: that diagnostic is the one to fix first.
  if (!budgetExpired && !diagnostics.some((x) => x.severity === 'error')) {
    const reportedShadows = new Set<string>();
    for (const stmt of sourceStatements)
      scanConstantShadowingParams(
        ce,
        stmt,
        reportedShadows,
        diagnostics,
        stmt,
        source
      );
  }

  let value: Expression = ce.Nothing;
  let valueRange: [number, number] | undefined;
  // The part of the last statement whose evaluation ran the assignment that
  // made the error that `value` holds (`ErrorPlace.caller`).
  let valueCaller: [number, number] | undefined;
  // The statement whose value is `value`: the last statement that ran.
  let valueStatement: MathJsonExpression | undefined;
  // The lazy collection that the last statement gave, when `value` holds
  // what `listedFinalValue()` made of it.
  let listedView: Expression | undefined;

  // Names already surfaced as `unknown-function` — one diagnostic per unknown
  // name per program run, not per occurrence.
  const reportedUnknowns = new Set<string>();
  // A name that the static pass reported in a condition
  // (`undecided-condition`, with its suggestion) is not reported again.
  for (const d of diagnostics)
    if (d.message[0] === 'undecided-condition')
      reportedUnknowns.add(String(d.message[1]));
  // A function that a top-level statement defines is not unknown. When the
  // definition is refused (a missing `scope` effect), the name has no
  // definition and its calls stay inert, but the error of the definition is
  // the one to fix. A local function of a body is not added: a call of it
  // outside the body is an unknown call.
  for (const stmt of sourceStatements) {
    if (operator(stmt) !== 'DefineFunction') continue;
    const name = symbol(operand(stmt, 1));
    if (name) reportedUnknowns.add(name);
  }

  // The names that the program can bind, for the scan of the canonical form
  // of each statement below (`scanUnknownFunctions` with `bound`). `undefined`
  // when the walk failed (a tree too deep to walk): that scan is then skipped,
  // because without these names it would report a call of a local function.
  const programNames = collectNonHeadSymbols(statements);

  // Advisory scans read the raw source before canonicalization. They do not
  // install heads or declarations; Program owns all binding preparation.
  for (const stmt of sourceStatements)
    scanProtocolPropertyCalls(
      ce,
      stmt,
      reportedUnknowns,
      diagnostics,
      stmt,
      source
    );
  if (budgetExpired !== undefined)
    return canceledRunResult(
      ce,
      budgetExpired,
      sourceStatements,
      source,
      defSites,
      diagnostics
    );
  let program: Expression;
  try {
    program = ce.box(ast);
  } catch (error) {
    if (!isTimeoutCancellation(error)) throw error;
    return canceledRunResult(
      ce,
      error,
      sourceStatements,
      source,
      defSites,
      diagnostics
    );
  }
  const order = programSourceOrder(program);
  statements = order.map((i) => sourceStatements[i]);
  // The runner of the `compile` and `compile-only` modes, which runs each
  // value statement as compiled code when it compiles. A debug run is in
  // the `interpret` mode.
  const mode = options?.mode ?? 'interpret';
  const runner =
    mode !== 'interpret' &&
    names !== undefined &&
    isFunction(program, 'Program') &&
    (options as ExecuteEpsilAsyncOptions | undefined)?.debug === undefined
      ? new CompiledStatementRunner(
          ce,
          {
            ops: program.ops,
            statements,
            order,
            reads: names.reads,
            written: names.written,
            functionStatements: names.functionStatements,
            volatile: names.volatile,
            reserved: programNames,
            isDeclaration: (op) => DECLARATION_STATEMENTS.has(op.operator),
          },
          {
            mode,
            iterationBudget: options?.iterationBudget,
            parallel:
              (options as ExecuteEpsilAsyncOptions | undefined)?.parallel ===
              true,
            statementValues: options?.onStatement !== undefined,
          }
        )
      : undefined;
  const savedStatementLimit = ce._epsilStatementTimeLimitMs;
  ce._epsilStatementTimeLimitMs = options?.statementTimeLimitMs;

  // A NESTED statement (in a loop body, a function body, an `if` branch)
  // whose value is discarded and holds an error is reported as a
  // `runtime-error` diagnostic too, by a hook the engine calls after each
  // such statement. Installed for the evaluation loop only: the static pass
  // above evaluates no statement.
  const enclosingStatementHook = ce._epsilStatementResultHook;
  // The failures (`failureKey()`) that the hook reported during the
  // evaluation of the current top-level statement. The value of the
  // statement can hold the same failure, which is then not reported again.
  // Each failure maps to the diagnostic that reports it.
  const nestedFailures = new Map<object, ParsingDiagnostic | undefined>();
  // The failures (`failureKey()`) of the `function` statements in
  // `unreportedRefusals`, for the whole run: a later statement can call the
  // function whose body holds the refused statement.
  const constantWriteFailures = new Set<object>();
  const assignments = new AssignmentFailures(
    ce._epsilStatementSources,
    statementSource
  );
  const reportNested = nestedStatementReporter(
    ce,
    statements,
    defSites,
    diagnostics,
    nestedFailures,
    constantWriteFailures,
    assignments
  );
  // What the run records of each statement, by its index in the source:
  // its report, the clause of a `function` statement, whether it failed,
  // and the statement that wrote each name last.
  const reports: (EpsilStatementReport | undefined)[] = [];
  const clauses: ({ name: string; clause: MathJsonExpression } | undefined)[] =
    [];
  const failed = new Set<number>();
  // The failures (`failureKey()`) that the failed statements hold.
  const failedKeys = new Set<object>();
  const lastWriter = new Map<string, number>();
  // The first name that the statement `index` reads, also through the
  // functions of the program that it names, whose last writer failed.
  // `via` is the name that the statement itself reads.
  const failedInput = (
    index: number
  ): { name: string; via: string; statement: number } | undefined => {
    if (names === undefined || failed.size === 0) return undefined;
    const seen = new Set([index]);
    const search = (
      s: number,
      via: string | undefined
    ): { name: string; via: string; statement: number } | undefined => {
      for (const name of names!.reads[s]?.keys() ?? []) {
        const writer = lastWriter.get(name);
        if (writer !== undefined && failed.has(writer))
          return { name, via: via ?? name, statement: writer };
        for (const definer of names!.functionStatements.get(name) ?? []) {
          if (seen.has(definer)) continue;
          seen.add(definer);
          const found = search(definer, via ?? name);
          if (found !== undefined) return found;
        }
      }
      return undefined;
    };
    return search(index, undefined);
  };
  // The report of the top-level statement `i` of the program (an index in
  // `statements`), which evaluated to `result`.
  const reportStatement = (
    boxedStmt: Expression,
    result: Expression,
    i: number,
    error: unknown
  ): void => {
    const stmt = statements[i];
    value = result;
    const range = statementRange(stmt, source);
    valueRange = range;
    valueCaller = undefined;
    valueStatement = stmt;
    const cancellation = cancellationCause(error);
    const constantSite = constantAssignmentSite(error);
    const declarationCode =
      isFunction(value, 'Error') && isFunction(value.op1, 'ErrorCode')
        ? value.op1
        : undefined;
    const redeclared =
      declarationCode !== undefined &&
      isString(declarationCode.op1) &&
      declarationCode.op1.string === 'variable-redeclaration' &&
      isString(declarationCode.op2)
        ? declarationCode.op2.string
        : undefined;
    const walkFailure = { error: undefined as unknown };
    // The value of the program is a value, not the call that makes it: a
    // lazy collection that the last statement gives is listed
    // (`listedFinalValue()`). A declaration or an assignment has no value
    // (the program then gives `Nothing`), so its collection is not walked.
    if (
      i === statements.length - 1 &&
      !isBindingStatement(boxedStmt) &&
      value.isLazyCollection
    ) {
      const reportedBefore = new Set(nestedFailures.keys());
      listedView = value;
      value = listedFinalValue(ce, value, runFrame);
      const held = new Set<object>();
      walkValue(walkFailure, () => {
        for (const error of value.errors) held.add(failureKey(error));
      });
      for (const [failure, diagnostic] of nestedFailures) {
        if (reportedBefore.has(failure) || !held.has(failure)) continue;
        const k = diagnostic ? diagnostics.indexOf(diagnostic) : -1;
        if (k >= 0) diagnostics.splice(k, 1);
      }
    }
    walkValue(walkFailure, () => {
      const heldErrors = value.errors;
      if (heldErrors.length > 0)
        ({ range: valueRange, caller: valueCaller } = errorPlace(
          ce,
          heldErrors[0],
          stmt,
          range,
          boxedStmt,
          value,
          assignments
        ));
    });
    // A runtime problem in a NON-final statement would otherwise vanish —
    // only the last statement's value is returned — so surface it as a
    // diagnostic (e.g. `xs[2] = 9`, an indexed assignment the engine rejects,
    // or reassigning a `const` mid-program). A cap breach becomes a structured
    // `evaluation-canceled` diagnostic carrying the cause; other runtime
    // problems become a `runtime-error` diagnostic. The final statement's
    // problems stay in `value`, per the errors-are-values contract.
    // A top-level re-declaration the static pass already reported (with the
    // first declaration's site as a note) is not reported a second time as a
    // `runtime-error`: it is one problem, and the value carries it.
    // The same holds for a binding of an absence marker (`let Missing =
    // 3`) or of `Module`: the static pass reports it at the binding, and the
    // statement's `absence-marker-binding` or `module-binding` error value is
    // that same problem.
    // The walks of the value below run outside the per-statement `try`, and
    // nothing may throw to the host from them: a value can be nested so
    // deeply that a recursive walk (`errors`, `json`) overflows the stack.
    // A walk that throws is reported as a diagnostic of the statement
    // (`reportWalkFailure`), and the advisory result it was computing is
    // dropped.
    // An error that the static pass stands for (`constantWriteFailures`) is
    // passed over when the value holds another one, which is then reported.
    const markerError = walkValue(
      walkFailure,
      () =>
        firstErrorNotIn(constantWriteFailures, value.errors) ?? value.errors[0]
    );
    const markerCode =
      isFunction(markerError, 'Error') &&
      isFunction(markerError.op1, 'ErrorCode')
        ? markerError.op1.ops
        : undefined;
    const markerKind =
      markerCode !== undefined &&
      isString(markerCode[0]) &&
      (markerCode[0].string === 'absence-marker-binding' ||
        markerCode[0].string === 'module-binding')
        ? markerCode[0].string
        : undefined;
    const markerName =
      markerKind !== undefined &&
      markerCode !== undefined &&
      isString(markerCode[1])
        ? markerCode[1].string
        : undefined;
    const refusalCode = isFunction(markerError, 'Error')
      ? isString(markerError.op1)
        ? markerError.op1.string
        : isFunction(markerError.op1, 'ErrorCode') &&
            isString(markerError.op1.op1)
          ? markerError.op1.op1.string
          : undefined
      : undefined;
    const reportedStatically =
      walkValue(
        walkFailure,
        () =>
          // A declaration refused during preparation and again by its ordinary
          // runtime owner is one problem at the same authored statement.
          (['Declare', 'DefineFunction'].includes(operator(stmt)) &&
            markerError !== undefined &&
            ([
              'variable-redeclaration',
              'function-redefinition',
              'invalid-clause-definition',
              'generic-clause-unsupported',
            ].includes(refusalCode ?? '') ||
              (isFunction(boxedStmt, 'Declare') &&
                isDeclarationTypeErrorValue(markerError, boxedStmt.op1))) &&
            diagnostics.some(
              (d) =>
                (d.message[0] === refusalCode ||
                  (d.message[0] === 'static-type-error' &&
                    d.message[3] === refusalCode)) &&
                d.range[0] === range[0] &&
                d.range[1] === range[1]
            )) ||
          (redeclared !== undefined &&
            diagnostics.some(
              (d) =>
                Array.isArray(d.message) &&
                d.message[0] === 'variable-redeclaration' &&
                d.message[1] === redeclared
            )) ||
          // A parameter default that is not a constant, in the type of a
          // `let` or in a function literal, also in a function body: the
          // static check reports it in this statement, at the type or at the
          // parameter.
          (refusalCode === 'expected-a-literal-default' &&
            diagnostics.some(
              (d) =>
                Array.isArray(d.message) &&
                d.message[0] === 'static-type-error' &&
                d.message[3] === refusalCode &&
                d.range[0] >= range[0] &&
                d.range[1] <= range[1]
            )) ||
          (markerName !== undefined &&
            diagnostics.some(
              (d) =>
                Array.isArray(d.message) &&
                d.message[0] === markerKind &&
                d.message[1] === markerName
            )) ||
          // A `function` statement on a `const` binding: the static check reports
          // it as a `static-type-error` with the engine code
          // `invalid-clause-definition` at this statement, so the error value of
          // the statement is not reported a second time as a `runtime-error`.
          (markerError !== undefined &&
            errorCode(markerError.json) === 'invalid-clause-definition' &&
            diagnostics.some(
              (d) =>
                Array.isArray(d.message) &&
                d.message[0] === 'static-type-error' &&
                d.message[3] === 'invalid-clause-definition' &&
                d.range[0] === statementRange(stmt, source)[0]
            )) ||
          // An assignment to a `const` of the program: the static check reports
          // it as a `static-type-error` with the engine code
          // `constant-assignment`, at the range of the `Assign` or `AddTo`
          // node. The assignment can be in a function body that this
          // statement calls. The engine records on the error the source range
          // of the `Assign` or `AddTo` node that made the write
          // (`constantSite`). The run-time error is the problem of a static
          // report only when the two ranges are the same and the report names
          // the same constant. A match by name alone is not
          // sufficient: the same name can be a constant of the program, a local
          // constant of a function, and a constant outside the program (a library
          // constant such as `Pi`, a constant of an earlier program), and a
          // statement can make a write that the static check did not report. Such
          // a write is reported here.
          (markerError !== undefined &&
            errorCode(markerError.json) === 'constant-assignment' &&
            constantSite !== undefined &&
            diagnostics.some(
              (d) =>
                Array.isArray(d.message) &&
                d.message[0] === 'static-type-error' &&
                d.message[3] === 'constant-assignment' &&
                d.message[1] === describeError(markerError.json) &&
                d.range[0] === constantSite?.[0] &&
                d.range[1] === constantSite?.[1]
            )) ||
          // An assignment to an imported name in this statement: the static
          // check reports it as a `static-type-error` with the engine code
          // `read-only-import`, at the assignment, with the same description.
          // An assignment in a function that this statement calls is in
          // another statement, and is reported here.
          (markerError !== undefined &&
            errorCode(markerError.json) === 'read-only-import' &&
            diagnostics.some(
              (d) =>
                Array.isArray(d.message) &&
                d.message[0] === 'static-type-error' &&
                d.message[3] === 'read-only-import' &&
                d.message[1] === describeError(markerError.json) &&
                d.range[0] >= range[0] &&
                d.range[1] <= range[1]
            )) ||
          // A `Break` or a `Continue` that reached the statement itself (the
          // payload `program`, `strayLoopControl()`) is outside every loop
          // and every function literal of the statement, so the parser
          // reported it as `control-outside-loop` in the range of the
          // statement: the error value is the same problem. One that left a
          // function body (`function`) can come from a function of another
          // statement, and is reported.
          (isFunction(markerError, 'Error') &&
            isFunction(markerError.op1, 'ErrorCode') &&
            isString(markerError.op1.op1) &&
            markerError.op1.op1.string === 'control-outside-loop' &&
            isString(markerError.op1.ops[2]) &&
            markerError.op1.ops[2].string === 'program' &&
            diagnostics.some(
              (d) =>
                Array.isArray(d.message) &&
                d.message[0] === 'control-outside-loop' &&
                d.range[0] >= range[0] &&
                d.range[1] <= range[1]
            )) ||
          // A `function` statement of a block or of a function body in this
          // statement whose body breaks the effects that it states: the
          // static check reports it at that statement, with the same
          // description (`nestedEffectRefusals()`, `static-diagnostics.ts`).
          (markerError !== undefined &&
            isEffectContractRefusalValue(markerError) &&
            diagnostics.some(
              (d) =>
                Array.isArray(d.message) &&
                d.message[0] === 'static-type-error' &&
                d.message[3] === 'incompatible-type' &&
                d.message[1] === describeError(markerError.json) &&
                d.range[0] >= range[0] &&
                d.range[1] <= range[1]
            )) ||
          // The refusal of a `function` statement that only a write to a
          // constant causes, also when this statement calls the function
          // that holds the refused one: the static check reports the write.
          (markerError !== undefined &&
            constantWriteFailures.has(failureKey(markerError))) ||
          // A use of a local before it has a value: see
          // `reportedAsBlockLocalError()`.
          (markerError !== undefined &&
            reportedAsBlockLocalError(
              markerError,
              diagnostics,
              statementRange(stmt, source)
            ))
      ) ?? false;
    // A statement that reads a name that a statement which failed wrote
    // gives one diagnostic, `depends-on-failed`, in place of the errors
    // that the failure causes in it (section 6 of
    // `docs/plans/2026-12-01-ce1255-3-program-runner.md`). The last
    // statement keeps its error as its value, and an expired limit is
    // reported as such. Each failure of the statement must be one that a
    // failed statement made (the same `failureKey()`): a statement with an
    // error of its own keeps the diagnostic of that error.
    const index = order[i];
    const errorKeys = new Set<object>(nestedFailures.keys());
    walkValue(walkFailure, () => {
      for (const error of value.errors) errorKeys.add(failureKey(error));
    });
    const hasError = markerError !== undefined || errorKeys.size > 0;
    // In the `compile-only` mode, a statement that does not compile because
    // a name it reads has no value, after the statement that wrote the name
    // failed, depends on that failure too.
    const compiled = runner?.runs.get(index);
    const declinedInput = compiled?.declined?.input;
    const declinedWriter =
      declinedInput === undefined ? undefined : lastWriter.get(declinedInput);
    const declinedOnFailure =
      options?.mode === 'compile-only' &&
      compiled?.declined?.code === 'symbolic-input' &&
      declinedWriter !== undefined &&
      failed.has(declinedWriter);
    const dependency =
      hasError &&
      !reportedStatically &&
      cancellation === undefined &&
      errorKeys.size > 0 &&
      (declinedOnFailure || [...errorKeys].every((key) => failedKeys.has(key)))
        ? failedInput(index)
        : undefined;
    if (dependency !== undefined && i < statements.length - 1) {
      // The diagnostic keeps the place where the `runtime-error` that it
      // replaces pointed (the operand that reads the failed value, also in
      // a loop body or in a function value that the statement calls). When
      // that place is the whole statement, it points at the read of the
      // name.
      // It keeps the breadcrumb chain of that `runtime-error` too.
      let place: [number, number] | undefined;
      let chain = '';
      for (const nested of nestedFailures.values()) {
        const k = nested === undefined ? -1 : diagnostics.indexOf(nested);
        if (k < 0) continue;
        if (place === undefined) {
          place = [nested!.range[0], nested!.range[1]];
          chain = Array.isArray(nested!.message)
            ? String(nested!.message[2] ?? '')
            : '';
        }
        diagnostics.splice(k, 1);
      }
      if (place === undefined)
        walkValue(walkFailure, () => {
          const error = value.errors[0];
          if (error === undefined) return;
          const replaced = errorValueDiagnostic(
            ce,
            error,
            stmt,
            range,
            defSites,
            undefined,
            boxedStmt,
            value,
            assignments
          );
          place = [replaced.range[0], replaced.range[1]];
          chain = Array.isArray(replaced.message)
            ? String(replaced.message[2] ?? '')
            : '';
        });
      if (
        place === undefined ||
        (place[0] === range[0] && place[1] === range[1])
      )
        place = names?.reads[index].get(dependency.via) ?? range;
      diagnostics.push({
        severity: 'error',
        message: [
          'depends-on-failed',
          dependency.name,
          dependency.via === dependency.name ? '' : dependency.via,
          chain,
        ],
        range: place,
        notes: [
          {
            message: `\`${dependency.name}\` is set here, by a statement that failed`,
            range: statementRange(
              sourceStatements[dependency.statement],
              source
            ),
          },
        ],
      });
    } else if (i < statements.length - 1 && !reportedStatically) {
      walkValue(walkFailure, () => {
        // A `Map` or `Filter` view that holds no error can still give one
        // when it is read (`lazyViewCellError`).
        const error =
          firstErrorNotIn(constantWriteFailures, value.errors) ??
          lazyViewCellError(ce, value);
        // A failure that a nested statement of this statement reported is
        // not reported again.
        if (error !== undefined && !nestedFailures.has(failureKey(error)))
          diagnostics.push(
            errorValueDiagnostic(
              ce,
              error,
              stmt,
              statementRange(stmt, source),
              defSites,
              cancellation,
              boxedStmt,
              value,
              assignments
            )
          );
      });
    }

    const rangeOf = (name: string): [number, number] =>
      callRange(
        stmt,
        name,
        names?.unbound[index].get(name) ?? names?.reads[index].get(name),
        source
      );
    walkValue(walkFailure, () =>
      scanUnknownFunctions(
        ce,
        diagnosticCallTree(value),
        reportedUnknowns,
        diagnostics,
        rangeOf,
        undefined,
        programNames,
        moduleCallHeads(value)
      )
    );
    if (programNames !== undefined)
      walkValue(walkFailure, () =>
        scanUnknownFunctions(
          ce,
          diagnosticCallTree(boxedStmt),
          reportedUnknowns,
          diagnostics,
          rangeOf,
          programNames,
          undefined,
          moduleCallHeads(boxedStmt)
        )
      );
    reportWalkFailure(ce, walkFailure, stmt, source, defSites, diagnostics);
    options?.onStatement?.({
      index: order[i],
      expression: boxedStmt,
      value,
      range: statementRange(stmt, source),
    });
    nestedFailures.clear();
    assignments.endStatement();
    if (hasError) {
      failed.add(index);
      for (const key of errorKeys) failedKeys.add(key);
    }
    const written = names?.written[index] ?? [];
    for (const name of written) lastWriter.set(name, index);
    reports[index] = {
      range,
      route: DECLARATION_STATEMENTS.has(boxedStmt.operator)
        ? 'declaration'
        : (compiled?.route ?? 'interpreted'),
      names: [...written],
      ...(compiled?.declined === undefined
        ? {}
        : { declined: compiled.declined }),
      time:
        compiled === undefined
          ? { run: 0 }
          : { compile: compiled.compile, run: 0, convert: compiled.convert },
      ...(compiled?.loops === undefined ? {} : { loops: compiled.loops }),
      ...(compiled?.warnings === undefined
        ? {}
        : { warnings: compiled.warnings }),
    };
    if (
      boxedStmt.operator === 'DefineFunction' &&
      isFunction(boxedStmt) &&
      isSymbol(boxedStmt.op1) &&
      markerError === undefined
    ) {
      const json = walkValue(walkFailure, () => boxedStmt.json);
      if (json !== undefined)
        clauses[index] = { name: boxedStmt.op1.symbol, clause: json };
    }
  };
  // The undecided predicates of the current top-level statement, reported
  // as warnings at its end (`undecidedPredicateReporter`).
  const undecided = undecidedPredicateReporter();
  const enclosingUndecidedHook = ce._epsilUndecidedPredicateHook;
  ce._epsilUndecidedPredicateHook = undecided.note;
  ce._epsilStatementResultHook = (boxedStmt, result, i, error) => {
    if (
      isUnreportedRefusal(
        ce,
        boxedStmt,
        result,
        unreportedRefusals,
        statementSource
      )
    )
      constantWriteFailures.add(failureKey(result));
    if (i === undefined) {
      if (result.operator === 'Error')
        assignments.note(failureKey(result), boxedStmt, result);
      reportNested(boxedStmt, result);
      return;
    }
    // `listedFinalValue()` removes the deadline frame from the engine when
    // the walk of the final value spends a time or a step budget, so that
    // the report of the statement is built. The frame is put back here.
    const frame = ce._deadlineFrame;
    try {
      reportStatement(boxedStmt, result, i, error);
    } finally {
      ce._deadlineFrame = frame;
      // After the report: the listing of the final value
      // (`listedFinalValue()`) is where a `Filter` leaves an element out.
      undecided.flush(diagnostics, statementRange(statements[i], source));
      // The time of the statement runs from the end of the report of the
      // statement before it.
      const now = globalThis.performance.now();
      const report = reports[order[i]];
      if (report !== undefined)
        report.time.run = Math.max(
          0,
          now -
            statementStart -
            (report.time.compile ?? 0) -
            (report.time.convert ?? 0)
        );
      statementStart = now;
    }
  };
  let statementStart = globalThis.performance.now();
  const enclosingRunner = ce._epsilStatementRunner;
  ce._epsilStatementRunner = runner;
  const enclosingCheck = ce._epsilStatementCheck;
  ce._epsilStatementCheck = elementLimitCheck(
    ce,
    options?.elementLimit,
    names,
    isFunction(program, 'Program') ? program.ops : [],
    order,
    runner
  );
  // `false` while the run unwinds from an exception or a cancellation: a
  // failure of the flush below then does not replace it.
  let completed = false;
  try {
    const result = yield program;
    // The shared Program evaluator determines the value (declarations and
    // assignments as final statements produce Nothing, as in a Block). When
    // that value is the lazy collection that the hook listed, the value of
    // the program is the list, which `value` holds.
    if (result !== listedView) value = result;
    completed = true;
  } catch (e) {
    // The evaluation of the program checks the deadline before the `try` of
    // its first statement (`evaluateStatements()`). A budget that expires
    // there gives the first statement the error value, the range and the
    // diagnostic of a statement stopped inside its `try` (not its
    // `onStatement` call nor its report, as for an expiry during the
    // preparation). An exception after a statement reported (one from the
    // host's `onStatement`) and a failure of a debugger hook go to the
    // host. The report of the run after this point runs with no deadline
    // frame, which `executeEpsilRun()` puts back when the run ends.
    if (
      !isTimeoutCancellation(e) ||
      isDebugHookFailure(e) ||
      valueStatement !== undefined
    )
      throw e;
    ce._deadlineFrame = undefined;
    ({ value, valueRange } = canceledRunResult(
      ce,
      e,
      statements,
      source,
      defSites,
      diagnostics,
      0
    ));
    valueStatement = statements[0];
  } finally {
    ce._epsilStatementTimeLimitMs = savedStatementLimit;
    ce._epsilStatementRunner = enclosingRunner;
    ce._epsilStatementCheck = enclosingCheck;
    // Each top-level name has its value in the scope of the program after
    // the run, also a run that ends early (a cancelled generator): a value
    // that a compiled statement made is bound now. The deadline of the run
    // does not stop it, since the values are computed.
    try {
      if (runner !== undefined) {
        const frame = ce._deadlineFrame;
        ce._deadlineFrame = undefined;
        try {
          runner.flush();
        } catch (e) {
          if (completed) throw e;
        } finally {
          ce._deadlineFrame = frame;
        }
      }
    } finally {
      ce._epsilStatementResultHook = enclosingStatementHook;
      ce._epsilUndecidedPredicateHook = enclosingUndecidedHook;
    }
  }

  // PENDING CONFORMANCES (protocols design P3). A conformance declared without
  // an implementation block is *pending*, and the state persists across
  // batches — so the notebook pattern (declare in one cell, implement in the
  // next) works. Every batch re-reports each still-pending edge as a WARNING
  // until it is fulfilled, so the reminder cannot be lost with the cell that
  // produced it. A SEMANTIC protocol (no requirements) is complete at
  // declaration and is never pending.
  // Where each `type X is P` statement of THIS batch sits, so the warning can
  // point at the declaration instead of the whole program. Collected once, then
  // matched per pending edge.
  const conformanceSites = conformanceStatementSites(statements, source);

  // The edges that the scope of the batch sees: a conformance of a type of a
  // popped scope goes with that type.
  for (const { protocol, edge: conformance } of visiblePendingConformances(ce))
    diagnostics.push({
      severity: 'warning',
      message: [
        'protocol-implementation-pending',
        // A message names the type, not its key (`Point`, not `Point#2`).
        displayTypeText(conformance.targetKey),
        protocol.name,
      ],
      // The declaring statement when this batch contains it. The registry
      // outlives the batch — the notebook pattern declares in one cell and
      // implements in a later one, and every batch re-reports the edge —
      // so an edge declared in an EARLIER batch has no range in this
      // source; it falls back to the whole program, which is the honest
      // "this cell is affected, the declaration is not in it" marker.
      range: conformanceSiteRange(
        conformanceSites,
        displayTypeText(conformance.targetKey),
        protocol.name
      ) ?? [0, source.length],
    });

  // The final statement's error stays a VALUE (no diagnostic, by design), so
  // the notes that would have travelled on a diagnostic are returned beside
  // it — computed here because only this function has the engine, the raw AST
  // and the source together, exactly as for `valueRange`.
  const notesFailure = { error: undefined as unknown };
  const valueNotes =
    walkValue(notesFailure, () => {
      const errors = value.errors;
      if (errors.length === 0) return [];
      if (assignments.has(failureKey(errors[0])))
        return assignmentNotes(valueCaller);
      return signatureNotes(ce, errors[0].json, {
        definitionSites: defSites,
        primaryRange: valueRange,
        boxedError: errors[0],
      });
    }) ?? [];
  if (valueStatement !== undefined)
    reportWalkFailure(
      ce,
      notesFailure,
      valueStatement,
      source,
      defSites,
      diagnostics
    );

  // The top-level values: each name that a statement declares or assigns,
  // in the order of the statement that names it first, read from its
  // binding after the run. A function or a type has no value binding.
  const values: EpsilTopValue[] = [];
  const listed = new Set<string>();
  reports.forEach((report, index) => {
    for (const name of report?.names ?? []) {
      if (listed.has(name)) continue;
      listed.add(name);
      const definition = ce.lookupDefinition(name);
      if (definition === undefined || !isValueDef(definition)) continue;
      const binding = definition.value;
      const writer = lastWriter.get(name);
      const compiledLast =
        runner !== undefined &&
        writer !== undefined &&
        reports[writer]?.route === 'compiled' &&
        runner.jsOf(name) !== undefined;
      const declared = sourceStatements[index];
      const declaredType =
        operator(declared) === 'Declare' &&
        symbol(operand(declared, 1)) === name
          ? stringValue(operand(declared, 2))
          : null;
      values.push({
        name: writtenName(name),
        // Under decision D2, a constant that holds a float has a type of
        // floats, not the exact type that the declaration gave it.
        type:
          runner !== undefined &&
          binding.isConstant &&
          binding.value !== undefined &&
          hasExactFraction(binding.type.type)
            ? ce.type(widenValueTypes(binding.value.type.type))
            : binding.type,
        constant: binding.isConstant === true,
        ...(declaredType === null ? {} : { declaredType }),
        route: compiledLast ? 'compiled' : 'interpreted',
        expression: binding.value ?? ce.box(name),
        ...(compiledLast ? { js: runner!.jsOf(name) } : {}),
      });
    }
  });
  const functions: EpsilTopFunction[] = [];
  for (const entry of clauses) {
    if (entry === undefined) continue;
    const name = writtenName(entry.name);
    const known = functions.find((f) => f.name === name);
    if (known !== undefined) known.clauses.push(entry.clause);
    else functions.push({ name, clauses: [entry.clause] });
  }

  return {
    value,
    diagnostics,
    ...(valueRange === undefined ? {} : { valueRange }),
    ...(valueNotes.length === 0
      ? {}
      : { valueNotes: writtenValue(valueNotes) }),
    values,
    functions,
    statements: reports.filter(
      (report): report is EpsilStatementReport => report !== undefined
    ),
  };
}

/**
 * The value of a program whose last statement gives the lazy collection
 * `view`: the list, the set or the dictionary of the elements of `view`, so
 * that every form of the value (`json`, `latex`, `toString()`) shows the
 * elements. Without this, the value of `map(u => u + 1, [5, 6])` is the
 * `Map` call, and a host that writes its LaTeX shows the call, not `[6, 7]`.
 *
 * The collection is listed as an element of a list literal is
 * (`listedElement()`), so `view` is returned unchanged in the same cases: a
 * `Range`, a collection that is not known to be finite, one whose elements
 * are more than `ce.maxCollectionSize`, a held conditional, a callback that
 * applies an operator with only an asynchronous handler, a callback with an
 * effect when the number of elements is not known without a walk, and a
 * walk that throws (the host gets the failure when it reads the value). One
 * difference: a view of a dictionary (`filter(d, p)`) is listed too, into a
 * `Dictionary`, because the value of a program is a whole value, as the
 * accumulator of a fold is.
 *
 * The walk computes the elements, so it is a part of the evaluation of the
 * statement, with the same limits. It runs in `runFrame`, the deadline frame
 * of the run, which is not on the engine after a wait of the asynchronous
 * route. When the run has a time limit for each statement, the walk runs in
 * a span of that limit. The span is a second one: the span of the statement
 * closed before the statement was reported, so the last statement can take
 * up to twice the limit. The time that the statement has left is not
 * computed here, because the time that a debugger keeps the program stopped
 * before the statement is not known here, and it must not count. A walk
 * that is canceled gives the error value that a canceled statement gives
 * (`["Error", message, cause]`): a program never throws to its host. The
 * exception of a debugger hook is thrown again, as the statement loop of
 * the engine does.
 *
 * When the walk spends a time or a step budget, the engine is left with no
 * deadline frame, as the statement loop of the engine leaves it after a
 * statement that spends one: an operation that builds the error value or
 * the report of the statement would otherwise throw at its next check of
 * the spent budget. The caller puts the frame back. In every other case the
 * engine has the frame that it had before the call.
 */
function listedFinalValue(
  ce: ComputeEngine,
  view: Expression,
  runFrame: ComputeEngine['_deadlineFrame']
): Expression {
  const outsideFrame = ce._deadlineFrame;
  ce._deadlineFrame = runFrame;
  try {
    const list = (): Expression =>
      listedElement(
        ce,
        view,
        { used: 0, max: ce.maxCollectionSize },
        true,
        true
      );
    const ms = ce._epsilStatementTimeLimitMs;
    const listed =
      ms === undefined
        ? list()
        : ce.withTimeLimit({ ms, label: 'epsil:statement' }, list);
    // The list counts against the allocation limit of the run, and no check
    // may follow it (`AllocationBudget`).
    checkAllocation(ce._allocationFrame);
    ce._deadlineFrame = outsideFrame;
    return listed;
  } catch (e) {
    if (isDebugHookFailure(e)) {
      ce._deadlineFrame = outsideFrame;
      throw e;
    }
    ce._deadlineFrame = isTimeoutCancellation(e) ? undefined : outsideFrame;
    return failureErrorValue(ce, e);
  }
}

/**
 * `diagnostics` without the `runtime-error` diagnostics that repeat an error
 * of the static check. The engine puts a static error in place in the
 * statement (`Error(…)` for the operand `s` of `s * 2`), so the run of a
 * statement whose value is discarded finds the same error a second time.
 *
 * On the same range, the descriptions are not compared: the run names the
 * value of the operand and the check names the operand as written. On
 * another range, the `runtime-error` repeats the static error when its error
 * value names the operand at the range of the check and the two descriptions
 * are equal.
 */
function withoutRepeatedStaticErrors(
  diagnostics: ParsingDiagnostic[]
): ParsingDiagnostic[] {
  const staticErrors = diagnostics.filter(
    (d) =>
      d.severity === 'error' &&
      d.message[0] !== 'runtime-error' &&
      (d.code !== undefined || d.message[0] === 'list-changed-in-place')
  );
  if (staticErrors.length === 0) return diagnostics;
  return diagnostics.filter(
    (d) =>
      d.message[0] !== 'runtime-error' ||
      !staticErrors.some((s) => repeatsStaticError(d, s))
  );
}

/** True when the `runtime-error` diagnostic `runtime` is the error that the
 * diagnostic `checked` of the static check reported. */
function repeatsStaticError(
  runtime: ParsingDiagnostic,
  checked: ParsingDiagnostic
): boolean {
  const sameRange =
    checked.range[0] === runtime.range[0] &&
    checked.range[1] === runtime.range[1];
  // `xs.push(3)`: the check recognizes the call as written and has no engine
  // code; the run refuses the same call.
  if (checked.message[0] === 'list-changed-in-place' && sameRange) return true;
  // `let n: number = h("a")`, where `h("a")` can give only an error. When the
  // check does not know that error, the run is the one that tells it.
  // Otherwise the run repeats it, at the declaration or at a part of its value.
  const failure = declarationFailure(checked);
  if (failure !== undefined && failure.description === undefined) return false;
  // The same engine code on the same range.
  if (checked.code !== runtime.message[3]) return false;
  if (sameRange) return true;
  if (
    failure !== undefined &&
    failure.description === runtime.message[1] &&
    checked.range[0] <= runtime.range[0] &&
    runtime.range[1] <= checked.range[1]
  )
    return true;
  // `while n { … }`: the check reports the condition `n`, and the run reports
  // the error with the range of the whole loop. The error is the same when
  // the operand that the error value names is the operand at the range of
  // the check, the one that the check put in place. The same description is
  // not enough: a call `g("a")` whose body refuses `"a"` fails with the same
  // description as `take([1, 2, 3], "a")`, at another site. A source range
  // is advisory (`withSourceOffsets()`): a stale range can at most hide a
  // `runtime-error` with the same code and description as the static error.
  const site = errorSites.get(runtime);
  if (
    checked.message[0] === 'static-type-error' &&
    site !== undefined &&
    site[0] === checked.range[0] &&
    site[1] === checked.range[1] &&
    checked.message[1] === runtime.message[1]
  )
    return true;
  // `s + "b"`: the check reports the sum, and the run reports an operand that
  // the sum refuses. An error inside an operand has another innermost frame.
  // A sum in a function body that a call runs (a case of a `match`, which
  // the run does not check before the call) is reported at the call: the
  // operand that the error value names is then in the sum.
  if (
    checked.message[0] !== 'add-of-strings' ||
    !String(runtime.message[2]).startsWith('in Add argument ')
  )
    return false;
  return [runtime.range, site].some(
    (at) =>
      at !== undefined && checked.range[0] <= at[0] && at[1] <= checked.range[1]
  );
}

/** The result of a run whose time or step budget expired outside the `try`
 * of a statement, so that no statement value reports it through the
 * evaluator: during the preparation, or in the evaluation of the program
 * before the statement `index` of `statements` starts. That statement has
 * the error value. */
function canceledRunResult(
  ce: ComputeEngine,
  error: unknown,
  statements: readonly MathJsonExpression[],
  source: string,
  sites: ReturnType<typeof definitionSites>,
  diagnostics: ParsingDiagnostic[],
  index = programInterruption(error)?.index ?? 0
): RunStepsResult {
  const saved = ce._deadlineFrame;
  ce._deadlineFrame = undefined;
  try {
    const value = ce._fn('Error', [
      ce.string(error instanceof Error ? error.message : String(error)),
      ce.string(budgetCauseOf(error)),
    ]);
    const statement = statements[index];
    const valueRange: [number, number] =
      statement === undefined
        ? [0, source.length]
        : statementRange(statement, source);
    if (statement !== undefined && index < statements.length - 1)
      diagnostics.push(
        errorValueDiagnostic(
          ce,
          value,
          statement,
          valueRange,
          sites,
          cancellationCause(error)
        )
      );
    return { value, diagnostics, valueRange };
  } finally {
    ce._deadlineFrame = saved;
  }
}

/**
 * The result of `walk`, a walk of the value of a statement that runs outside
 * the per-statement `try` of {@link executeEpsil}, or `undefined` when the
 * walk throws. The first exception is kept in `failure`, for
 * {@link reportWalkFailure}. A recursive walk of a deeply nested value can
 * overflow the stack (a `RangeError`), and a program must never throw to its
 * host.
 */
function walkValue<T>(
  failure: { error: unknown },
  walk: () => T
): T | undefined {
  try {
    return walk();
  } catch (e) {
    if (failure.error === undefined) failure.error = e;
    return undefined;
  }
}

/**
 * Report the exception that a walk of the value of `stmt` threw
 * ({@link walkValue}), if any, as a diagnostic at the statement: a
 * `runtime-error` with the message of the exception, or an
 * `evaluation-canceled` diagnostic when the exception is a cancellation (the
 * host's time budget expired during the walk). The exception is cleared, so
 * that it is reported once, and a diagnostic equal to one already reported
 * (the walks of the final value fail as the walks of its statement did) is
 * not added again.
 */
function reportWalkFailure(
  ce: ComputeEngine,
  failure: { error: unknown },
  stmt: MathJsonExpression,
  source: string,
  defSites: ReturnType<typeof definitionSites>,
  diagnostics: ParsingDiagnostic[]
): void {
  const e = failure.error;
  if (e === undefined) return;
  failure.error = undefined;
  const message = e instanceof Error ? e.message : String(e);
  const diagnostic = errorValueDiagnostic(
    ce,
    ce.box(['Error', { str: message }]),
    stmt,
    statementRange(stmt, source),
    defSites,
    cancellationCause(e)
  );
  const key = JSON.stringify([diagnostic.message, diagnostic.range]);
  if (!diagnostics.some((d) => JSON.stringify([d.message, d.range]) === key))
    diagnostics.push(diagnostic);
}

/**
 * The frames of the `ErrorTrace` breadcrumb of `error` as text:
 * `in Ln argument 1, in Add argument 2`.
 *
 * `written` is the list of the `ErrorFrame` frames that {@link locateError}
 * returns, in the order of {@link traceFrames}: a frame of a call that
 * canonicalization renamed is there the frame of the written call, so that
 * the error of `exp(w) + 1` is `in Exp argument 1`, not `in Power argument 2`.
 * A `null` entry is a frame that the entry before it names with it: the
 * frames `Negate argument 1, Add argument 1` of `3 - ln(w)` are the one frame
 * `Subtract argument 2`. Without `written`, the frames are as recorded.
 */
export function errorFrameChain(
  error: MathJsonExpression,
  written?: readonly (ErrorFrameRef | null)[]
): string {
  const ops = [...operands(error)];
  const trace = ops[ops.length - 1];
  if (trace === undefined || operator(trace) !== 'ErrorTrace') return '';
  const frames: string[] = [];
  // The index of the next `ErrorFrame` in `written`.
  let k = 0;
  for (const frame of operands(trace)) {
    if (operator(frame) === 'ErrorBroadcast') {
      const name = stringValue(operand(frame, 1));
      const index = machineValue(operand(frame, 2));
      const length = machineValue(operand(frame, 3));
      if (name === null || index === null || length === null) continue;
      frames.push(
        `while applying ${name} element-wise over ${length} element${
          length === 1 ? '' : 's'
        } (element ${index})`
      );
      continue;
    }
    if (operator(frame) !== 'ErrorFrame') continue;
    const recordedName = stringValue(operand(frame, 1));
    const recordedIndex = machineValue(operand(frame, 2));
    // `traceFrames` skips the same frames.
    if (recordedName === null || recordedIndex === null) continue;
    const entry = written?.[k];
    k += 1;
    if (entry === null) continue;
    const { name, index } = entry ?? {
      name: recordedName,
      index: recordedIndex,
    };
    // `Block` and `Function` frames are evaluation structure the engine
    // inserted (a lambda body, a statement block) — not calls the user
    // wrote — so they add no information a reader can act on.
    if (name === 'Block' || name === 'Function') continue;
    frames.push(`in ${name} argument ${index}`);
  }
  return frames.join(', ');
}

/**
 * Narrow a RUNTIME error's source anchor from the whole statement down to the
 * frame that produced it, using the error's own `ErrorTrace` breadcrumb — the
 * difference between underlining all of
 * `s |> Map(_ => Length(Characters(s)), _)` and underlining the `s` inside
 * `Characters(s)`. See `locateError()` for how a frame is matched onto the
 * source. The frames of the result name the written calls (see
 * {@link errorFrameChain}).
 *
 * `element` is the written element of a list or a tuple of the statement
 * that holds the error in the value of the statement ({@link heldElement}).
 * When it has a source range, the error is located inside it, as in a
 * statement whose value is the element. The last frames of the error that
 * the element-wise calls around the element recorded
 * (`HeldElement.elementwise`) are not used there: they name calls outside the
 * element.
 *
 * A range in one element of a list or a tuple literal is not used when
 * another element can hold an error made outside the statement
 * ({@link isAcrossElements}), and, when the value holds the error in a
 * collection, a range is not used when a part of the statement outside it
 * can hold such an error ({@link isOuterErrorOutside}): the range of the
 * statement, or of `element`, is the range then.
 */
function narrowErrorRange(
  ce: ComputeEngine,
  error: MathJsonExpression,
  stmt: MathJsonExpression,
  fallback: [number, number],
  boxedStmt?: Expression,
  held?: HeldElement,
  /** Whether the value of the statement holds the error in a list, a tuple
   * or a set ({@link isHeldInCollection}). */
  inCollection = false
): { range: [number, number]; frames: (ErrorFrameRef | null)[] } {
  let frames = traceFrames(error);
  const read = elementReader(ce, stmt, boxedStmt);
  const elementRange =
    held === undefined ? undefined : sourceOffsetsOf(held.element);
  if (held !== undefined && elementRange !== undefined) {
    stmt = held.element;
    fallback = elementRange;
    for (let k = 0; k < held.elementwise; k++) {
      const last = frames[frames.length - 1];
      if (last === undefined || !ELEMENTWISE_CALLS.has(last.name)) break;
      frames = frames.slice(0, -1);
    }
  }
  // The engine resolves the callee's declared parameter names so a NAMED
  // call's frame index (which counts declaration slots after the seam's
  // permutation) lands on the argument as WRITTEN — see `argumentAtSlot`
  // (error-location.ts). The seam's own normalization failures were never
  // permuted; their index counts written positions and is used directly.
  const located = locateError(
    frames,
    stmt,
    fallback,
    calleeSlotNamesResolver(ce),
    frameOrderOf(errorCode(error)),
    canonicalOrderOf(ce, boxedStmt),
    offendingValue(error)
  );
  if (
    located.range !== fallback &&
    (isAcrossElements(ce, stmt, located.range, read) ||
      (inCollection && isOuterErrorOutside(ce, stmt, located.range, read)))
  )
    return { range: fallback, frames: located.frames };
  return located;
}

/**
 * The written element of a list or tuple literal of the statement `stmt`
 * whose value, in `value` (the value of the statement), holds `error`: the
 * `g("a")` of `let v = [y + 1, g("a")]`. In nested literals, the innermost
 * such element. `undefined` when the written value of the statement is not
 * such a literal, or when its element cannot be known.
 *
 * A list or a tuple records no frame for its elements, so the breadcrumb of
 * an error that a called function made has only the frames of the body of
 * the function. Matched by operator name to the calls of the whole
 * statement, the frame `Add argument 1` of `function g(x) { Ln(x) + 1 }`
 * selects the `y` of `y + 1`. Inside the element, it matches no call.
 *
 * The written value of the statement is `stmt` itself, the value of a `let`
 * of a name, or the right side of an assignment to a name. In it, the walk
 * reads three forms:
 *
 * - A list or a tuple literal, or a call of `Range` or `Linspace`
 *   ({@link POSITIONAL_RANGES}), when the node of `value` at its place has
 *   the same operator. The positions of the value are mapped to the written
 *   elements by {@link heldIndex}.
 * - The assignment to an element, `m[k] = x`, which is
 *   `m = ReplaceAt(m, k, x)`: when `k` is an integer ({@link numberOperand})
 *   and the node is a list, its position `k` is the value of `x`, which is
 *   the element, when `x` surely gives one value ({@link valueCount}).
 * - An element-wise arithmetic call with one list literal operand and
 *   numbers as its other operands ({@link numberOperand}: `[a, b] + 1`,
 *   `2 * [a, b]`, `[a, b] / n`): the
 *   value is a list whose element `i` is made from the element `i` of the
 *   list literal, so the walk continues in the literal.
 *
 * The first element that holds `error` is selected, and the walk continues
 * in it while it is also one of these forms.
 *
 * `boxedStmt` is the canonical form of `stmt`, which gives the static type of
 * a call that is an element ({@link valueCount}).
 */
function heldElement(
  ce: ComputeEngine,
  value: Expression,
  error: Expression,
  stmt: MathJsonExpression,
  boxedStmt: Expression | undefined
): HeldElement | undefined {
  const holds = (op: Expression) => op === error || op.errors.includes(error);
  const read = elementReader(ce, stmt, boxedStmt);
  let written: MathJsonExpression | undefined = writtenStatementValue(stmt);
  let node = value;
  let result: HeldElement | undefined;
  let elementwise = 0;
  while (written !== undefined && node !== error) {
    const head = operator(written);
    const ops = operands(written);
    if (head === 'ReplaceAt') {
      const k = ops.length === 3 ? numberOperand(ops[1], read) : null;
      if (k === null || !Number.isInteger(k) || !isFunction(node, 'List'))
        break;
      // `ReplaceAt` splices a `Sequence`: position `k` is the first value of
      // `x` only when `x` gives one value or more, and position `-k` counts
      // from the end only when it gives exactly one.
      const [lo, hi] = valueCount(ops[2], read);
      if (k > 0 ? lo < 1 : lo !== 1 || hi !== 1) break;
      const i = k > 0 ? k - 1 : node.nops + k;
      if (k === 0 || i < 0 || i >= node.nops || !holds(node.ops[i])) break;
      result = { element: ops[2], elementwise };
      written = ops[2];
      node = node.ops[i];
      continue;
    }
    if (ELEMENTWISE_CALLS.has(head)) {
      const lists = ops.filter((op) => operator(op) === 'List');
      if (
        lists.length !== 1 ||
        !isFunction(node, 'List') ||
        !ops.every((op) => op === lists[0] || numberOperand(op, read) !== null)
      )
        break;
      written = lists[0];
      elementwise += 1;
      continue;
    }
    if (head !== 'List' && head !== 'Tuple' && !POSITIONAL_RANGES.has(head))
      break;
    if (!isFunction(node, head)) break;
    // The canonical form of `Range(x)` is `Range(1, x)`: the written operand
    // is the second operand of the value.
    const skip =
      head === 'Range' && ops.length === 1 && node.nops === 2 ? 1 : 0;
    const held = heldIndex(ops, node.ops.slice(skip), holds, read);
    if (held === undefined) break;
    result = { element: ops[held.index], elementwise };
    written = ops[held.index];
    node = node.ops[held.position + skip];
  }
  return result;
}

/**
 * The real part of the written operand `x` (raw MathJSON) when it is a number
 * literal or a variable whose value is a number, and `null` otherwise. Such
 * an operand is not a list, and holds no error.
 */
function numberOperand(
  x: MathJsonExpression,
  read: ElementReader
): number | null {
  const literal = machineValue(x);
  if (literal !== null) return literal;
  const name = symbol(x);
  const value = name === null ? undefined : read.value(name);
  return isNumber(value) ? value.re : null;
}

/**
 * The element that {@link heldElement} selects, with the number of
 * element-wise calls (`[…] + 1`) around it: each one records one frame, the
 * last frames of the error.
 */
type HeldElement = { element: MathJsonExpression; elementwise: number };

/**
 * What {@link heldElement} reads about the written elements of a statement:
 * the value of a variable after the statement ran (`undefined` when it is
 * not known), and the static type of a call (see {@link canonicalTypes}).
 */
type ElementReader = {
  value: (name: string) => Expression | undefined;
  type: (x: MathJsonExpression) => Expression['type'] | undefined;
};

/**
 * The {@link ElementReader} of the statement `stmt` (raw MathJSON), whose
 * canonical form is `boxedStmt`.
 *
 * The value of a variable is read after the statement ran. The name that
 * the statement assigns had another value while it ran: in
 * `fs = [...fs, g("a")]`, the spread read the `fs` before the assignment, so
 * the value of that name is not known.
 */
function elementReader(
  ce: ComputeEngine,
  stmt: MathJsonExpression,
  boxedStmt: Expression | undefined
): ElementReader {
  const head = operator(stmt);
  const assigned =
    head === 'Assign' || head === 'Declare' ? symbol(operand(stmt, 1)) : null;
  return {
    value: (name) => (name === assigned ? undefined : ce._getSymbolValue(name)),
    type: canonicalTypes(boxedStmt),
  };
}

/**
 * Whether the range `range`, which the frames of an error selected in
 * `region` (raw MathJSON), is inside an element of a written list, tuple or
 * set literal of `region` whose other elements include one that can hold an
 * error with frames recorded outside the statement
 * ({@link hasOuterFrames}).
 *
 * Such a literal records no frame for its elements. When the error came
 * from the body of a called function, its first frames were recorded there,
 * and they can match a call of another element: with
 * `function g(x) { Ln(x) + 1 }`, the frame `Add argument 1` of the error of
 * `[y + 1, g("a")] + u` selects the `y` of `y + 1`. {@link heldElement}
 * finds the element that holds the error only in some forms; in the other
 * forms, the selected range can be in the wrong element, and the range of
 * the whole region is used. This also drops a correct range when the error
 * was made in the element that the frames select, as in
 * `[g(1), y + Ln(w)] + u`, and in `Map((x) => [x, Ln(w)] + u, [1])`: the
 * parameter `x` has no value after the statement, and its argument can be
 * an error made in a function body (`Map((x) => [Ln(y) + 1, x]^2, [g("a")])`).
 *
 * The operands of a call of a collection operator ({@link isCollectionCall})
 * are read as the elements of a literal: `Range(y + 1, g("a"))` and
 * `Union(Set(y + 1), Set(g("a")))` record no frame for the operand that
 * holds the error either.
 */
function isAcrossElements(
  ce: ComputeEngine,
  region: MathJsonExpression,
  range: [number, number],
  read: ElementReader
): boolean {
  const pending: MathJsonExpression[] = [region];
  while (pending.length > 0) {
    const node = pending.pop()!;
    const head = operator(node);
    const ops = operands(node);
    if (
      head === 'List' ||
      head === 'Tuple' ||
      head === 'Set' ||
      isCollectionCall(ce, head)
    ) {
      const at = ops.findIndex((op) => {
        const o = sourceOffsetsOf(op);
        return o !== undefined && o[0] <= range[0] && range[1] <= o[1];
      });
      if (
        at >= 0 &&
        ops.some((op, j) => j !== at && hasOuterFrames(ce, op, read))
      )
        return true;
    }
    pending.push(...ops);
  }
  return false;
}

/**
 * Whether `head` is a library collection operator whose evaluation adds no
 * frame for an operand that holds an error, and whose operands are
 * collections or numbers (`FRAMELESS_COLLECTION_CALLS`): the value of
 * `Range(1, g("a"))` keeps the error as its operand 2, and `Union` gives the
 * error of `Set(g("a"))` with only the frames of the body of `g`.
 *
 * `Map` and the other operators with a function operand are not read: the
 * frames of the error can be frames of the written body of the function
 * literal, which the range then selects correctly
 * (`[w, 2] |> Map((e) => Ln(e) + y, _)` underlines `e`).
 */
function isCollectionCall(ce: ComputeEngine, head: string): boolean {
  return FRAMELESS_COLLECTION_CALLS.has(head) && ce._isLibraryFunction(head);
}

const FRAMELESS_COLLECTION_CALLS = new Set([
  'Range',
  'Linspace',
  'Union',
  'Intersection',
  'SetMinus',
  'SymmetricDifference',
]);

/**
 * Whether a part of the written value of `region` (raw MathJSON, see
 * {@link writtenStatementValue}) that the range `range` neither is inside
 * nor contains can hold an error with frames recorded outside the statement
 * ({@link hasOuterFrames}). It is read when the value of the statement holds
 * the error in a list, a tuple or a set ({@link isHeldInCollection}).
 *
 * The calls around such a collection did not fail, so they recorded no
 * frame, and the frames of the error can all come from the body of a called
 * function or from the earlier statement that assigned a variable. They can
 * then match a call of the statement outside the part that holds the error:
 * with `let x = y + ln(w)`, the frames `Ln argument 1, Add argument 2` of the
 * error of `Tuple(x, 1) + ln(y)`, and of `t + ln(y)` with
 * `let t = Tuple(x, 1)`, select the `y` of `ln(y)`. The range of the whole
 * region is then used. This also drops a correct range when the error was
 * made where the frames select, as in `Tuple(y, Ln(w)) + Tuple(x)`, and when
 * a part outside the range reads a local of a block of the statement, which
 * has no value after the statement
 * (`do { let k = 3; Tuple(Ln(w), 1) + k }`). An error
 * that bubbled out of the statement went through the calls of the statement,
 * which recorded their frames: `Ln(w) + Length([x, 2])` keeps the range `w`.
 */
function isOuterErrorOutside(
  ce: ComputeEngine,
  region: MathJsonExpression,
  range: [number, number],
  read: ElementReader
): boolean {
  const pending: MathJsonExpression[] = [
    writtenStatementValue(region) ?? region,
  ];
  while (pending.length > 0) {
    const node = pending.pop()!;
    const o = sourceOffsetsOf(node);
    // The range contains the part, and thus the error that it can hold.
    if (o !== undefined && range[0] <= o[0] && o[1] <= range[1]) continue;
    const head = operator(node);
    // A call that holds the range (or that has no source range and can hold
    // it): only its operands can be outside.
    if (
      head !== '' &&
      (o === undefined || (o[0] <= range[0] && range[1] <= o[1]))
    ) {
      // The operands of a `Function` after its body are its parameters,
      // which hold no value.
      const ops = operands(node);
      pending.push(...(head === 'Function' ? ops.slice(0, 1) : ops));
      continue;
    }
    // The placeholder `_` of a pipe is the piped operand, which is read as
    // an operand of the pipe.
    if (symbol(node) === '_') continue;
    if (hasOuterFrames(ce, node, read)) return true;
  }
  return false;
}

/**
 * Whether `value`, the value of a statement, holds `error` in a list, a
 * tuple or a set: `Tuple(Error, 1) + Ln(2)`, the value of
 * `Tuple(x, 1) + ln(y)` when `x` holds the error. The error did not bubble
 * out of the calls around the collection, so they recorded no frame.
 */
function isHeldInCollection(value: Expression, error: Expression): boolean {
  const holds = (x: Expression) => x === error || x.errors.includes(error);
  const pending: Expression[] = [value];
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (node === error || !isFunction(node) || !holds(node)) continue;
    if (
      node.operator === 'List' ||
      node.operator === 'Tuple' ||
      node.operator === 'Set'
    )
      return true;
    pending.push(...node.ops);
  }
  return false;
}

/**
 * Whether the written expression `x` (raw MathJSON) can hold an error whose
 * frames were recorded outside the statement: in the body of a called
 * function, or in the earlier statement that assigned a variable. It holds
 * a call of a function that is not a library function (a function of the
 * program or a function value), or a variable whose value holds an error,
 * is a function, or is not known ({@link ElementReader.value}).
 */
function hasOuterFrames(
  ce: ComputeEngine,
  x: MathJsonExpression,
  read: ElementReader
): boolean {
  const pending: MathJsonExpression[] = [x];
  while (pending.length > 0) {
    const node = pending.pop()!;
    const head = operator(node);
    if (head === '') {
      const name = symbol(node);
      if (name === null) continue;
      const value = read.value(name);
      if (value === undefined) {
        if (!ce._isLibraryFunction(name)) return true;
      } else if (value.type.matches('function') || value.errors.length > 0)
        return true;
      continue;
    }
    if (!ce._isLibraryFunction(head)) return true;
    pending.push(...operands(node));
  }
  return false;
}

/**
 * The static type of each call of the canonical statement `boxedStmt`, by
 * the source range of the call, or `undefined` for a call that is not there.
 * The canonical nodes keep the source range of the written nodes.
 */
function canonicalTypes(
  boxedStmt: Expression | undefined
): (x: MathJsonExpression) => Expression['type'] | undefined {
  let byRange: Map<string, Expression['type']> | undefined;
  return (x) => {
    const range = sourceOffsetsOf(x);
    if (range === undefined || boxedStmt === undefined) return undefined;
    if (byRange === undefined) {
      byRange = new Map();
      const pending: Expression[] = [boxedStmt];
      while (pending.length > 0) {
        const node = pending.pop()!;
        const offsets = node.sourceOffsets;
        if (offsets !== undefined && isFunction(node)) {
          const key = `${offsets[0]}:${offsets[1]}`;
          if (!byRange.has(key)) byRange.set(key, node.type);
        }
        if (isDictionary(node)) pending.push(...node.values);
        else if (isFunction(node)) pending.push(...node.ops);
      }
    }
    return byRange.get(`${range[0]}:${range[1]}`);
  };
}

/**
 * The written element of `elements` (raw MathJSON) that gives the first
 * position of the evaluated `values` that `holds`, with that position, or
 * `undefined` when it cannot be known.
 *
 * A `Sequence` is spliced into a list, also when a variable, a spread or a
 * call gives it: with `s = Sequence(1, 2)` and `t = Sequence()`, the value
 * of `[s, g("a"), t]` is `[1, 2, Error]`. So the bounds of the count of
 * values of each written element are read ({@link valueCount}).
 *
 * From the start, the first position of an element is known while the
 * count of each element before it is known. The element surely gives the
 * positions from there up to its least count: its lower bound, or the
 * length of `values` less its first position and the upper bounds of the
 * elements after it. The same holds from the end. In
 * `[y + 1, g("a"), f(2)]`, the count of `g("a")` is not known, and that of
 * `f(2)` is 0 or 1, so `g("a")` surely gives the second of three values.
 */
function heldIndex(
  elements: readonly MathJsonExpression[],
  values: readonly Expression[],
  holds: (value: Expression) => boolean,
  read: ElementReader
): { index: number; position: number } | undefined {
  const bounds = elements.map((x) => valueCount(x, read));
  const n = values.length;
  // The bounds do not agree with the value: a variable changed while the
  // statement ran.
  const least = bounds.reduce((sum, [lo]) => sum + lo, 0);
  const most = bounds.reduce((sum, [, hi]) => sum + hi, 0);
  if (least > n || most < n) return undefined;
  // The sum of the upper bounds of the elements before `j` (`mostBefore[j]`)
  // and after `j` (`mostAfter[j]`). An upper bound can be `Infinity`.
  const k = bounds.length;
  const mostBefore = new Array<number>(k).fill(0);
  const mostAfter = new Array<number>(k).fill(0);
  for (let j = 1; j < k; j++) {
    mostBefore[j] = mostBefore[j - 1] + bounds[j - 1][1];
    mostAfter[k - 1 - j] = mostAfter[k - j] + bounds[k - j][1];
  }
  const heldIn = (start: number, count: number): number | undefined => {
    for (let p = Math.max(start, 0); p < Math.min(start + count, n); p++)
      if (holds(values[p])) return p;
    return undefined;
  };
  let start = 0;
  for (let j = 0; j < elements.length; j++) {
    const [lo, hi] = bounds[j];
    const count = Math.max(lo, n - start - mostAfter[j]);
    const position = heldIn(start, count);
    if (position !== undefined) return { index: j, position };
    if (lo !== hi) break;
    start += lo;
  }
  let end = n;
  for (let j = elements.length - 1; j >= 0; j--) {
    const [lo, hi] = bounds[j];
    const count = Math.max(lo, end - mostBefore[j]);
    const position = heldIn(end - count, count);
    if (position !== undefined) return { index: j, position };
    if (lo !== hi) break;
    end -= lo;
  }
  return undefined;
}

/**
 * The least and the greatest number of values that the written element `x`
 * (raw MathJSON) of a list gives to the evaluated list: `[0, Infinity]` when
 * nothing is known.
 *
 * A number or a string, a list or a tuple literal, or a call of an
 * arithmetic operator or of an elementary function (`SINGLE_VALUED_CALLS`,
 * which gives one value also when an operand is a `Sequence`) gives one
 * value. A variable gives the number of values of its `Sequence` value, and
 * one value otherwise; a spread of a variable gives the number of elements
 * of its list value. The value is read in the current scope, which is the
 * scope of the statement when it is reported, after the statement ran
 * (`ElementReader.value`). A call in the statement that assigns a
 * `Sequence` of another length to such a variable makes the count wrong;
 * no program is known to do this.
 *
 * Another call gives at most one value when its static type (`read.type`)
 * is a number, a string, a boolean or a list: a type that admits a tuple
 * (`Sequence(1, 2)`) does not match. It can still give none: `Sequence()`
 * has the type `nothing`, which is the bottom type, so a function that gives
 * an empty `Sequence` on one branch and a number on the other has the type
 * of the number. Its count is 0 or 1. Nothing is known of the count of a
 * call of another type.
 */
function valueCount(
  x: MathJsonExpression,
  read: ElementReader
): [lo: number, hi: number] {
  const unknown: [number, number] = [0, Infinity];
  const head = operator(x);
  if (head === '') {
    const name = symbol(x);
    if (name === null) return [1, 1];
    const value = read.value(name);
    if (value === undefined) return unknown;
    const count = isFunction(value, 'Sequence') ? value.nops : 1;
    return [count, count];
  }
  if (head === 'Spread') {
    const name = symbol(operand(x, 1));
    const value = name === null ? undefined : read.value(name);
    return isFunction(value, 'List') ? [value.nops, value.nops] : unknown;
  }
  if (head === 'List' || head === 'Tuple' || SINGLE_VALUED_CALLS.has(head))
    return [1, 1];
  return read.type(x)?.matches('number | string | boolean | list')
    ? [0, 1]
    : unknown;
}

/**
 * The collection operators whose value, when an operand holds an error, is
 * the same call with the value of each operand at the position of the
 * operand: the value of `Range(1, y + g("a"))` is `Range(1, Error)`. The
 * evaluation of such a call adds no frame for the operand
 * ({@link isCollectionCall}), and {@link heldElement} finds the operand by its
 * position. The canonical form of another collection operator can move its
 * operands (a `Set`), or its evaluation can give another operator (a
 * `Union` gives a set).
 */
const POSITIONAL_RANGES = new Set(['Range', 'Linspace']);

/**
 * The calls that apply to each element of a list operand, when their other
 * operands are numbers: `[a, b] + 1` is `[a + 1, b + 1]`. A matrix power or
 * the norm of a vector is not element-wise, so `Power` and `Abs` are not
 * here.
 */
const ELEMENTWISE_CALLS = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Divide',
]);

const SINGLE_VALUED_CALLS = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Divide',
  'Power',
  'Sqrt',
  'Root',
  'Square',
  'Abs',
  'Exp',
  'Ln',
  'Log',
  'Sin',
  'Cos',
  'Tan',
  'Max',
  'Min',
]);

/**
 * The value written in the statement `stmt` (raw MathJSON): `stmt` itself,
 * the value of `let v = …` (`Declare(v, Dictionary(KeyValuePair("value",
 * …)))`), or the right side of `v = …`. `undefined` for a `let` with no
 * value, and for a declaration or an assignment whose target is not a name.
 */
function writtenStatementValue(
  stmt: MathJsonExpression
): MathJsonExpression | undefined {
  const head = operator(stmt);
  if (head !== 'Declare' && head !== 'Assign') return stmt;
  const ops = operands(stmt);
  if (symbol(ops[0]) === null) return undefined;
  if (head === 'Assign') return ops[1];
  for (const op of ops.slice(1)) {
    if (operator(op) !== 'Dictionary') continue;
    for (const entry of operands(op)) {
      const [key, entryValue] = operands(entry);
      if (operator(entry) === 'KeyValuePair' && symbol(key) === 'value')
        return entryValue;
    }
  }
  return undefined;
}

/**
 * The canonical form `boxedStmt` of a statement as a `CanonicalOrder`
 * (error-location.ts), or `undefined` when it is not known.
 *
 * Canonicalization sorts the operands of a commutative call and flattens the
 * nested calls of an associative one, so the argument index of an error's
 * frame counts the operands of the CANONICAL call: in `Ln(w) * 2`, whose
 * canonical form is `2·Ln(w)`, the frame `Multiply argument 2` names
 * `Ln(w)`. Each canonical operand keeps the source range of the written
 * operand it was made from, which is how the frame is mapped back to the
 * source. The canonical call is found by its source range, which is the
 * range of the written call.
 */
function canonicalOrderOf(
  ce: ComputeEngine,
  boxedStmt: Expression | undefined
): CanonicalOrder | undefined {
  if (boxedStmt === undefined) return undefined;
  // Operand `index` (1-based) of the canonical call of `operatorName` whose
  // source range is `callRange`.
  const operandAt = (
    operatorName: string,
    callRange: [number, number],
    index: number
  ): Expression | undefined => {
    const pending: Expression[] = [boxedStmt];
    while (pending.length > 0) {
      const node = pending.pop()!;
      // The value of a `let` is in the `Dictionary` of its `Declare`.
      if (isDictionary(node)) pending.push(...node.values);
      if (!isFunction(node)) continue;
      const o = node.sourceOffsets;
      if (
        node.operator === operatorName &&
        o !== undefined &&
        o[0] === callRange[0] &&
        o[1] === callRange[1]
      )
        return node.ops[index - 1];
      pending.push(...node.ops);
    }
    return undefined;
  };
  return {
    reorders: (operatorName) => {
      const def = ce.lookupDefinition(operatorName);
      if (def === undefined || !('operator' in def)) return false;
      return def.operator.commutative || def.operator.associative;
    },
    argumentOffsets: (operatorName, callRange, index) => {
      const op = operandAt(operatorName, callRange, index);
      if (op === undefined) return undefined;
      if (op.sourceOffsets !== undefined) return op.sourceOffsets;
      // The negation of a term of a sum that canonicalization distributed
      // (`1 - (2 + t)`) is `Negate(t)`, and an operand refused at
      // canonicalization (`1 + "a"`) is `Error(code, "a")`. Only `t` and
      // `"a"` have a source range.
      if (op.operator === 'Negate' && isFunction(op))
        return op.op1.sourceOffsets;
      if (op.operator === 'Error' && isFunction(op))
        return op.ops[1]?.sourceOffsets;
      return undefined;
    },
    argumentOperator: (operatorName, callRange, index) => {
      const op = operandAt(operatorName, callRange, index);
      return op !== undefined && isFunction(op) ? op.operator : undefined;
    },
  };
}

/**
 * Where an error is reported: its source range, and the frames of its
 * breadcrumb as {@link narrowErrorRange} gives them.
 *
 * `caller` is given when an assignment outside the part of the statement
 * that the breadcrumb selects made the error, as in the body of a function:
 * it is that part, whose evaluation ran the assignment.
 */
type ErrorPlace = {
  range: [number, number];
  frames: (ErrorFrameRef | null)[];
  caller?: [number, number];
};

/**
 * The place of the error `error` that `value`, the value of the statement
 * `stmt`, holds: the assignment that made it, when `stmt` ran an assignment
 * of a block that its type refused ({@link AssignmentFailures}), else the
 * part of `stmt` that the breadcrumb of the error selects
 * ({@link narrowErrorRange}).
 */
function errorPlace(
  ce: ComputeEngine,
  error: Expression,
  stmt: MathJsonExpression,
  fallback: [number, number],
  boxedStmt: Expression | undefined,
  value: Expression | undefined,
  assignments: AssignmentFailures | undefined
): ErrorPlace {
  const place = narrowErrorRange(
    ce,
    error.json,
    stmt,
    fallback,
    boxedStmt,
    value === undefined
      ? undefined
      : heldElement(ce, value, error, stmt, boxedStmt),
    value !== undefined && isHeldInCollection(value, error)
  );
  const range = assignments?.rangeOf(failureKey(error));
  if (range === undefined) return place;
  const [start, end] = place.range;
  return start <= range[0] && range[1] <= end
    ? { range, frames: place.frames }
    : { range, frames: place.frames, caller: place.range };
}

/** The notes of the error of an assignment ({@link AssignmentFailures}). Its
 * breadcrumb names no call that refused an argument, so it has no note
 * about a signature. */
function assignmentNotes(
  caller: [number, number] | undefined
): DiagnosticNote[] {
  return caller === undefined
    ? []
    : [
        {
          message: 'the assignment runs when this code is evaluated',
          range: caller,
        },
      ];
}

/**
 * The diagnostic for a statement whose value holds the error `error` and is
 * discarded: a non-final top-level statement, or a nested statement (see
 * {@link nestedStatementReporter}). A cap breach (`cancellation`, top level
 * only) is an `evaluation-canceled` diagnostic that carries the cause;
 * every other problem is a `runtime-error` diagnostic.
 *
 * `fallback` is the range of the statement; it is narrowed to the innermost
 * frame of the error's breadcrumb that maps onto the source.
 */
function errorValueDiagnostic(
  ce: ComputeEngine,
  error: Expression,
  stmt: MathJsonExpression,
  fallback: [number, number],
  defSites: ReturnType<typeof definitionSites>,
  cancellation?: CancellationCause,
  /** The canonical form of `stmt`, when it is known (see
   * {@link canonicalOrderOf}). */
  boxedStmt?: Expression,
  /** The value of `stmt` that holds `error`, when it is known (see
   * {@link heldElement}). */
  value?: Expression,
  /** The refused assignments of the run. */
  assignments?: AssignmentFailures
): ParsingDiagnostic {
  // An error that BUBBLED out of a subexpression carries a breadcrumb
  // of `(operator, operand index)` frames (engine design §2a). Rendered
  // compactly as `%1`, it recovers the context the bare error lost; the
  // statement range below supplies the source anchoring. A frame of a call
  // that canonicalization renamed names the written call (`Exp`, not
  // `Power`).
  const located = errorPlace(
    ce,
    error,
    stmt,
    fallback,
    boxedStmt,
    value,
    assignments
  );
  const range = located.range;
  const frames = errorFrameChain(error.json, located.frames);
  const description = describeError(error.json);
  const diagnostic = makeDiagnostic(
    cancellation !== undefined
      ? ['evaluation-canceled', cancellation, description]
      : // `%2` (the frame chain) is `''` when the error was raised in
        // place, so `%3` — the machine-readable engine error code,
        // which keys extended docs (`epsil doc <code>`) — has a
        // stable position.
        [
          'runtime-error',
          description,
          frames,
          errorCode(error.json),
          // The range is the site of the error: the text of the diagnostic
          // does not name it a second time.
          ...(rangeIsErrorSite(error, range[0], range[1])
            ? [describeErrorWithoutSite(error.json)]
            : []),
        ],
    range
  );
  // A call that did not match its callee's signature gets the signature
  // and the callee's definition site as notes — the context the bare
  // "a required argument is missing" leaves the reader to hunt for.
  const notes = assignments?.has(failureKey(error))
    ? assignmentNotes(located.caller)
    : signatureNotes(ce, error.json, {
        definitionSites: defSites,
        primaryRange: range,
        boxedError: error,
      });
  if (notes.length > 0) diagnostic.notes = notes;
  const site = errorSite(error);
  if (site !== undefined) errorSites.set(diagnostic, site);
  return diagnostic;
}

/** The source range of the operand that an error value names, for each
 * `runtime-error` diagnostic whose error value has one (see
 * {@link repeatsStaticError}). */
const errorSites = new WeakMap<ParsingDiagnostic, [number, number]>();

/** The source range of the operand of the error value `error` (`"a"` in
 * `Error(code, "a")`): an operand that the static check put in place keeps
 * the range of the source text. */
function errorSite(error: Expression): [number, number] | undefined {
  if (error.operator !== 'Error' || !isFunction(error)) return undefined;
  return error.ops[1]?.sourceOffsets;
}

/**
 * The object that identifies the failure of the error value `error`, so
 * that the same failure is reported once.
 *
 * When an error goes up through an operator or a call, it gets one more
 * frame in its breadcrumb, which makes a new `Error` node
 * (`withErrorFrames()`, `boxed-expression/error-value.ts`). The other
 * operands of the new node are the operands of the first one, the same
 * objects. So the first operand (the code or the message) identifies the
 * failure. For example, in `for x in [1, g("a"), 3] { s = s + x }`, the
 * failed cell is reported at the loop header (`nestedStatementReporter()`),
 * and the `Error` that the body then makes ends the loop and is the value of
 * the top-level statement. The two errors have different breadcrumbs, and
 * can point at different places, but have the same first operand.
 *
 * A first operand that is a symbol can be shared by different errors, so
 * the error itself is the key then.
 */
function failureKey(error: Expression): object {
  if (!isFunction(error) || error.nops === 0) return error;
  const first = error.op1;
  return isFunction(first) || isString(first) ? first : error;
}

/** The first error of `errors` whose failure (`failureKey()`) is not in
 * `failures`. */
function firstErrorNotIn(
  failures: ReadonlySet<object>,
  errors: ReadonlyArray<Expression>
): Expression | undefined {
  if (failures.size === 0) return errors[0];
  return errors.find((error) => !failures.has(failureKey(error)));
}

/**
 * What happens to the value of a NESTED statement: a statement of a
 * `Block` (a function body, a loop body, an `if` branch, a `do` block)
 * that is written in the source.
 *
 * - `discarded`: nothing reads the value. This is a statement that is not
 *   the last one of its block (the block continues with the next
 *   statement), or the last statement of a loop body (a loop runs for
 *   effect, and starts the next iteration). The body of a `while let` loop
 *   is a loop body too. The collection of a loop or comprehension header
 *   (`[1, g("a"), 3]` in `for x in [1, g("a"), 3] { … }`) is `discarded`
 *   too: the loop reads its cells, but no statement holds the value.
 * - `returned`: the last statement of a function body. The value is the
 *   value of the call, and the expression that made the call reads it.
 * - `passed`: the last statement of any other block, for example an `if`
 *   branch. The value is the value of the block, so it becomes the value of
 *   the enclosing statement (the `if`), and that statement decides.
 */
type NestedStatementRole = 'discarded' | 'returned' | 'passed';

type NestedStatementSite = {
  stmt: MathJsonExpression;
  range: [number, number];
  role: NestedStatementRole;
};

/**
 * Every nested statement of the program that carries a source range, keyed
 * by that range (`"start:end"`), with its role. Two statements with the
 * same range map to `null`: the key does not tell them apart, so neither is
 * reported.
 *
 * Read from the RAW tree, because the evaluated statements keep only their
 * source range, not their place in the program.
 */
function nestedStatementSites(
  statements: ReadonlyArray<MathJsonExpression>
): Map<string, NestedStatementSite | null> {
  const sites = new Map<string, NestedStatementSite | null>();
  // `parent` is the operator of the node that holds `node`, and `index` the
  // place of `node` among its operands (0 for the first). `loopBody` is true
  // when the value of `node` is the value of one iteration of a loop, which
  // the loop discards.
  const visit = (
    node: MathJsonExpression,
    parent: string,
    index: number,
    loopBody: boolean
  ): void => {
    const ops = operands(node);
    const head = operator(node);
    // The collection of a loop or comprehension header,
    // `Loop(body, Element(x, coll))` or `Comprehension(body, Element(x,
    // coll))`. No statement holds its value, so a failed cell in it is
    // reported here, also when the body does not use the index. A header
    // that is a variable (`for x in xs`) is not a site: the value of the
    // variable was made by an earlier statement, which reports it.
    if (
      head === 'Element' &&
      (parent === 'Loop' ||
        parent === 'Comprehension' ||
        parent === 'ParallelLoop' ||
        parent === 'ParallelComprehension') &&
      index > 0
    ) {
      const coll = ops[1];
      const range = coll === undefined ? undefined : sourceOffsetsOf(coll);
      if (coll !== undefined && range !== undefined && symbol(coll) === null) {
        const key = `${range[0]}:${range[1]}`;
        sites.set(
          key,
          sites.has(key) ? null : { stmt: coll, range, role: 'discarded' }
        );
      }
    }
    if (head === 'Block') {
      ops.forEach((stmt, j) => {
        const range = sourceOffsetsOf(stmt);
        if (range === undefined) return;
        // The body of a function literal is the FIRST operand of
        // `Function`. An assignment or a declaration has no value: when it
        // is the last statement, the block has the value `Nothing`, and the
        // value of the statement is discarded.
        const statementHead = operator(
          operator(stmt) === 'Typed' ? (operands(stmt)[0] ?? stmt) : stmt
        );
        const role: NestedStatementRole =
          j < ops.length - 1 ||
          loopBody ||
          statementHead === 'Assign' ||
          statementHead === 'Declare'
            ? 'discarded'
            : parent === 'Function' && index === 0
              ? 'returned'
              : 'passed';
        const key = `${range[0]}:${range[1]}`;
        sites.set(key, sites.has(key) ? null : { stmt, range, role });
      });
    }
    ops.forEach((op, j) => {
      // The body of a loop is the FIRST operand of `Loop`. A `while let`
      // loop is a `Loop` whose body is a `Match`
      // (`Loop(Match(subject, MatchCase(pattern, guard, body),
      // MatchCase(_, Break)))`): the value of the `Match` is the value of
      // the case that matched, the last operand of a `MatchCase`, so the
      // loop discards the value of that case body too. No statement holds
      // the `Match` there, so the body's last statement is marked
      // `discarded` itself.
      const opLoopBody =
        head === 'Loop' || head === 'ParallelLoop'
          ? j === 0
          : head === 'Match'
            ? loopBody && j > 0
            : head === 'MatchCase'
              ? loopBody && j === ops.length - 1
              : false;
      visit(op, head, j, opLoopBody);
    });
  };
  for (const stmt of statements) visit(stmt, '', 0, false);
  return sites;
}

/**
 * The error that a `Map` or `Filter` view `value` gives when it is read,
 * because a cell of its source literal fails, or `undefined`.
 *
 * Such a view is lazy: it keeps its source unevaluated, and a cell of the
 * source is evaluated only when the view is read. So the value of
 * `let ys = map((u) => u, [1, g("a"), 3])` holds no error (`isValid` is
 * `true`), although each read of `ys` gives the error at the second element.
 * A callback applied to a failed cell gives that error, and a `Filter` keeps
 * the error of its predicate in place, so a failed cell of the source is a
 * failed element of the view, whatever the callback is.
 *
 * Bounded, and without effects: only the unary `Map` and `Filter`, only a
 * source that is a `List` or `Set` literal, and only a cell that is a pure
 * call is evaluated. The callback is not applied. A cell that evaluates to a
 * collection holding a failed cell (`[1, g("a")]`) is not a failed element:
 * the callback receives that inner list as a value. The hook of the nested
 * statements is removed during the evaluation, so that nothing it evaluates
 * is reported as a statement of the program. An exception is ignored, as
 * the check is advisory, except a cancellation that ends the program (see
 * the `catch` clause).
 *
 * The result is not cached. A loop makes a new view at each turn, and a
 * cell can read a variable that the loop changes (`g(m)`, or a function
 * that reads `m`), so a check that found nothing at one turn does not tell
 * about the next turn.
 */
function lazyViewCellError(
  ce: ComputeEngine,
  value: Expression
): Expression | undefined {
  const source = isFunction(value, 'Map')
    ? value.nops === 2
      ? value.op2
      : undefined
    : isFunction(value, 'Filter')
      ? value.op1
      : undefined;
  if (!isFunction(source, 'List') && !isFunction(source, 'Set'))
    return undefined;
  const hook = ce._epsilStatementResultHook;
  ce._epsilStatementResultHook = undefined;
  try {
    for (const cell of source.ops) {
      if (!isFunction(cell) || !cell.isPure) continue;
      const cellValue = cell.evaluate();
      if (!cellValue.isValid && !cellValue.isCollection)
        return cellValue.errors[0];
    }
  } catch (e) {
    // The time budget, the step budget and the allocation budget belong to
    // the whole program: when the check spends them, the program must stop,
    // as it does when a statement spends them. A limit of one construct (the
    // iteration or the recursion limit) is a failure of the cell, which the
    // program gets only if it reads the view, so the check ignores it.
    const cause = cancellationCause(e);
    if (
      cause === 'timeout' ||
      cause === 'step-budget' ||
      cause === 'allocation-limit'
    )
      throw e;
    return undefined;
  } finally {
    ce._epsilStatementResultHook = hook;
  }
  return undefined;
}

/**
 * True when the evaluated statement `boxed` is plausibly the raw statement
 * `raw`: the same operator and, for an assignment or a declaration, the
 * same target name.
 *
 * The source range alone does not identify a statement of THIS program: a
 * function that an earlier program declared on the same engine (an earlier
 * notebook cell) runs its body statements here too, and their ranges index
 * the earlier source. Such a statement can have the same range as a
 * statement of this program; this check rejects most of these. A statement
 * whose operator canonicalization changes (`a - b` becomes `Add`) is
 * rejected too, and is then not reported.
 *
 * The element write `a[i] = v`, raw `Assign(a, ReplaceAt(a, i, v))`, has
 * the canonical form `Assign(At(a, i), v)`, the store of a cell, when `a`
 * can hold an array: its target name is the root of the `At`.
 */
function isSameStatement(boxed: Expression, raw: MathJsonExpression): boolean {
  const name = symbol(raw);
  if (name !== null) return isSymbol(boxed) && boxed.symbol === name;
  const head = operator(raw);
  if (head === '' || boxed.operator !== head) return false;
  if (head !== 'Assign' && head !== 'Declare') return true;
  const target = symbol(operand(raw, 1));
  if (target === null) return true;
  let written = isFunction(boxed) ? boxed.op1 : undefined;
  if (head === 'Assign' && isFunction(written, 'At')) written = written.op1;
  return isSymbol(written) && written.symbol === target;
}

/** The longest text of an element or a test in an `undecided-predicate`
 * warning; a longer text is cut and ends with `…`. */
const UNDECIDED_SNIPPET_LENGTH = 80;

/**
 * The reporter of the undecided predicates of a run: the hook `note` that
 * `executeEpsil` installs on the engine (`_epsilUndecidedPredicateHook`),
 * and `flush`, which the run calls at the end of each top-level statement.
 *
 * The predicate of `filter`, `count` or `countIf`, or the `if` of a
 * comprehension (the operator `Comprehension`), that gives a boolean that
 * is neither `True` nor `False` for an element (`t => t != 0` for the
 * element `y` with no value) does not decide whether the element is
 * selected. A `filter` that the run lists and a comprehension leave the
 * element out, and a count stays unevaluated; none of them says why. So `flush` adds one
 * `undecided-predicate` warning for each operator that met such an element
 * in the statement. It names the first element and its test, and the
 * number of the other elements: a walk of a collection can run more than
 * once (its count, then its elements), so one element is counted once.
 * Elements are told apart by their full MathJSON, not by the text of the
 * warning, which is shortened. The warning goes to the range of the
 * top-level statement. A later statement that reads the same unevaluated
 * count again (a name that holds it) gives the warning again: the count
 * stays unevaluated there too.
 */
function undecidedPredicateReporter(): {
  note: (operator: string, element: Expression, verdict: Expression) => void;
  flush: (diagnostics: ParsingDiagnostic[], range: [number, number]) => void;
} {
  const seen = new Map<
    string,
    { key: string; element: string; verdict: string; others: Set<string> }
  >();
  const snippet = (x: Expression): string => {
    let text: string;
    try {
      text = serializeEpsil(x.json).replaceAll(/\s+/g, ' ').trim();
    } catch {
      text = x.toString();
    }
    return text.length > UNDECIDED_SNIPPET_LENGTH
      ? `${text.slice(0, UNDECIDED_SNIPPET_LENGTH - 1)}…`
      : text;
  };
  return {
    note: (operator, element, verdict) => {
      let key: string;
      try {
        key = JSON.stringify(element.json);
      } catch {
        key = element.toString();
      }
      const first = seen.get(operator);
      if (first === undefined)
        seen.set(operator, {
          key,
          element: snippet(element),
          verdict: snippet(verdict),
          others: new Set(),
        });
      else if (first.key !== key) first.others.add(key);
    },
    flush: (diagnostics, range) => {
      for (const [operator, { element, verdict, others }] of seen)
        diagnostics.push({
          severity: 'warning',
          message: [
            'undecided-predicate',
            epsilNameOf(operator) ?? operator,
            element,
            verdict,
            String(others.size),
          ],
          range,
        });
      seen.clear();
    },
  };
}

/**
 * The hook `executeEpsil` installs on the engine
 * (`_epsilStatementResultHook`) for its evaluation loop. The engine calls it
 * after each nested statement written in the source evaluates.
 *
 * A top-level statement whose value is discarded (any statement but the
 * last) and holds an error is reported by the loop of `executeEpsilSteps`.
 * The same problem in a nested statement would vanish too: a loop or a
 * block stops only on a value whose operator is `Error`, and a value that
 * only HOLDS an error (a list built in a loop with one failed cell,
 * `[...fs, g("a")]`) is an ordinary value. The cell stays in the value (a
 * collection keeps a failed cell, `docs/ERROR-MODEL.md` §3), so this hook
 * reports it, and changes nothing that the program computes.
 *
 * Which statements report: a nested statement whose value is DISCARDED
 * (see {@link NestedStatementRole}) and holds at least one error
 * (`value.errors`, as for a top-level statement). A value whose operator is
 * `Error`, `Return`, `Break` or `Continue` is never discarded: it ends the
 * block and becomes its value, so the enclosing statement deals with it.
 *
 * Where the report goes: the range of the statement, narrowed by the
 * error's breadcrumb as at the top level. When the value was PASSED up from
 * the last statement of an inner block (the branch of an `if` that is the
 * last statement of a loop body), the report goes to that inner statement,
 * which is where the value was made. The value is matched by identity: a
 * block and an `if` return the value of their statement unchanged. A value
 * returned from a function body is not followed into the function, except the
 * error of a refused assignment, which is reported at the assignment
 * ({@link AssignmentFailures}).
 *
 * How often: once per source range. A loop body or a function body runs
 * its statements many times, and a problem in one of them is one problem.
 * The first report of a range is kept. Also once per failure
 * (`failureKey()`): a failed cell of a loop header is reported at the
 * header, and not again at a statement of the body that holds it. The
 * failures reported are added to `failures`, with the diagnostic that
 * reports each one, and the caller clears `failures` at each top-level
 * statement. A failure in `reportedStatically` is not reported.
 */
function nestedStatementReporter(
  ce: ComputeEngine,
  statements: ReadonlyArray<MathJsonExpression>,
  defSites: ReturnType<typeof definitionSites>,
  diagnostics: ParsingDiagnostic[],
  failures: Map<object, ParsingDiagnostic | undefined>,
  reportedStatically: ReadonlySet<object>,
  assignments: AssignmentFailures
): (statement: Expression, result: Expression) => void {
  const sites = nestedStatementSites(statements);
  const reported = new Set<string>();
  // The site where a value passed up from an inner block was made, with the
  // canonical form of its statement.
  const madeAt = new WeakMap<
    Expression,
    { site: NestedStatementSite; statement: Expression }
  >();
  const hook = (statement: Expression, result: Expression): void => {
    // `isValid` is false exactly when the value holds an `Error`, and it is
    // memoized on each node, so this test does not walk a list again on
    // each iteration of the loop that grows it. A valid `Map` or `Filter`
    // view can still give an error when it is read, because a cell of its
    // source fails (`lazyViewCellError`), so it is examined too.
    const head = result.operator;
    const lazyView = result.isValid && (head === 'Map' || head === 'Filter');
    if (result.isValid && !lazyView) return;
    if (
      head === 'Error' ||
      head === 'Return' ||
      head === 'Break' ||
      head === 'Continue'
    )
      return;
    const offsets = statement.sourceOffsets;
    if (offsets === undefined) return;
    const key = `${offsets[0]}:${offsets[1]}`;
    const site = sites.get(key);
    if (site === undefined || site === null) return;
    if (!isSameStatement(statement, site.stmt)) return;
    if (site.role === 'returned') return;
    if (site.role === 'passed') {
      // The innermost statement that made the value is recorded first.
      if (!madeAt.has(result)) madeAt.set(result, { site, statement });
      return;
    }
    const made = madeAt.get(result);
    const origin = made?.site ?? site;
    const originKey = `${origin.range[0]}:${origin.range[1]}`;
    if (reported.has(originKey)) return;
    const lazyError = lazyView ? lazyViewCellError(ce, result) : undefined;
    if (lazyView && lazyError === undefined) return;
    // Building the diagnostic reads definitions and serializes the error;
    // the hook is removed while it runs, so that nothing it evaluates is
    // reported as a statement of the program.
    const enclosingHook = ce._epsilStatementResultHook;
    ce._epsilStatementResultHook = undefined;
    try {
      // `errors` walks the value by recursion, so a deeply nested value can
      // overflow the stack. (A list that grows in a loop by `[...fs, x]`
      // stays one flat list, also with a failed cell: `canonicalJoin()`
      // splices a `ListJoin` operand. A value nested in other ways still can
      // be deep.)
      const errors = lazyError !== undefined ? [lazyError] : result.errors;
      const error = firstErrorNotIn(reportedStatically, errors);
      // A value that holds only such errors does not use the one report of
      // its range: a later iteration can fail in another way.
      if (error === undefined && errors.length > 0) return;
      reported.add(originKey);
      if (
        error !== undefined &&
        !failures.has(failureKey(error)) &&
        !reportedAsBlockLocalError(error, diagnostics, origin.range)
      ) {
        failures.set(failureKey(error), undefined);
        const diagnostic = errorValueDiagnostic(
          ce,
          error,
          origin.stmt,
          origin.range,
          defSites,
          undefined,
          made?.statement ?? statement,
          result,
          assignments
        );
        failures.set(failureKey(error), diagnostic);
        diagnostics.push(diagnostic);
      }
    } catch (e) {
      // A report is advisory: a failure while it is built must not become
      // the value of the statement, which is what an exception thrown into
      // the engine here would do. A cap breach (the host's time budget) is
      // not a failure of the report, and goes on.
      if (cancellationCause(e) !== undefined) throw e;
    } finally {
      ce._epsilStatementResultHook = enclosingHook;
    }
  };
  return hook;
}

/**
 * Report a protocol PROPERTY member called as a function — `area(c)` where the
 * protocol declares `readonly area: number`.
 *
 * The two member kinds are spelled differently: a `function` member is invoked
 * in call position (`span(b)`), a property is read with a dot (`b.area`). The
 * call form of a property resolves to no operator, so it stays a silently inert
 * application — the program prints `area(Circle(…))` and nothing says why.
 *
 * Walks the RAW statement AST rather than the evaluated value that
 * {@link scanUnknownFunctions} walks, for two reasons: an inert application
 * consumed by an operator never reaches the result at all (`print(c, area(c))`
 * evaluates to `Nothing`, which is the shape this was reported on), and the raw
 * tree still carries `sourceOffsets`, so the warning underlines `area(c)`
 * instead of the whole statement.
 *
 * Reports only a head that names NOTHING ELSE. A protocol member name is not
 * reserved, so a program may legitimately bind it and call the binding, and
 * every such spelling must stay silent:
 *  - `let area = x => x + 1` installs a VALUE definition holding a lambda,
 *    which `operatorInfo` alone does NOT see, so checking only the operator
 *    table reported `area(3)` — valid code that evaluates to `4`. The test is
 *    on that definition's TYPE (`matches('function')`), not on its mere
 *    existence: boxing `area(c)` auto-declares `area` as a free symbol typed
 *    `unknown`, and since this scan runs after the statement evaluated, a
 *    presence check suppressed the very case the warning exists for;
 *  - a PARAMETER (`function g(area) { area(1) }`, `xs |> Map(_, area => …)`)
 *    is bound only inside its own body, so it exists in no table at all while
 *    this scan runs; `bound` carries the enclosing binders' names down instead.
 */
function scanProtocolPropertyCalls(
  ce: ComputeEngine,
  expr: MathJsonExpression,
  reported: Set<string>,
  diagnostics: ParsingDiagnostic[],
  stmt: MathJsonExpression,
  source: string,
  /** Names bound by function literals enclosing `expr`. */
  bound: ReadonlySet<string> = new Set()
): void {
  const head = operator(expr);
  if (head === '') return; // Not a function application (number/symbol/string).

  if (
    !reported.has(head) &&
    !bound.has(head) &&
    ce.operatorInfo(head) === undefined &&
    !bindsACallable(ce, head)
  ) {
    const protocolName = protocolPropertyNamed(ce, head);
    if (protocolName !== undefined) {
      // Added only on an actual report, so a head this scan passes over is
      // still fresh for `scanUnknownFunctions`.
      reported.add(head);
      diagnostics.push({
        severity: 'warning',
        message: ['protocol-property-not-callable', head, protocolName],
        // The application's own span when the parser recorded one, so the
        // squiggle sits on `area(c)`; the statement otherwise. Read directly
        // rather than through `statementRange`, whose own fallback is the
        // WHOLE PROGRAM — for a subexpression that is worse than the statement.
        range: sourceOffsetsOf(expr) ?? statementRange(stmt, source),
      });
    }
  }

  // A function literal is `["Function", body, ...parameters]`, so everything
  // after the body binds names over that body. Collected with a full symbol
  // walk rather than by reading each operand as a plain name, so a
  // destructuring or annotated parameter contributes its names too:
  // over-collecting only makes the scan quieter, which is the safe direction
  // for an advisory warning.
  const inner = head === 'Function' ? withBoundParameters(expr, bound) : bound;

  for (const op of operands(expr))
    scanProtocolPropertyCalls(
      ce,
      op,
      reported,
      diagnostics,
      stmt,
      source,
      inner
    );
}

/**
 * Does `name` have a value definition that could be CALLED — a lambda stored
 * under a `let`, say?
 *
 * Deliberately asks about the definition's type rather than its existence:
 * evaluating an application auto-declares its head as a free symbol typed
 * `unknown`, so by the time this scan runs every head it looks at HAS a
 * definition. `unknown` is the top of the value types and is not a subtype of
 * `function`, so an auto-declared name answers `false` here while a genuine
 * function binding answers `true`.
 */
function bindsACallable(ce: ComputeEngine, name: string): boolean {
  const def = ce.lookupDefinition(name);
  if (def === undefined) return false;
  // A definition is tagged either as a value or as an operator. An OPERATOR
  // definition is callable by construction — `operatorInfo` catches those
  // first, so this arm is only reached for a shape it does not report on.
  if (!('value' in def)) return true;
  return def.value.type.matches('function');
}

/**
 * Does `name` have a callable value definition that is not only the shell
 * that boxing a call makes?
 *
 * Boxing `rnage(1, 3)` declares `rnage` as a value of type `function`, with an
 * inferred type and no value, so `bindsACallable()` answers `true` for every
 * unknown head once its statement is boxed. A binding with a value
 * (`let f = (y) => y + 1`) or with a declared type (a host's
 * `ce.declare('f', 'function')`) is not such a shell.
 */
function bindsACallableNotShell(ce: ComputeEngine, name: string): boolean {
  if (!bindsACallable(ce, name)) return false;
  const def = ce.lookupDefinition(name);
  if (def === undefined || !isValueDef(def)) return true;
  return !(def.value.inferredType && def.value.value === undefined);
}

/** `bound` extended with every symbol appearing in a function literal's
 * PARAMETER operands (everything after the body). */
function withBoundParameters(
  literal: MathJsonExpression,
  bound: ReadonlySet<string>
): ReadonlySet<string> {
  const names = new Set(bound);
  const params = [...operands(literal)].slice(1);
  const collect = (e: MathJsonExpression): void => {
    const name = symbol(e);
    if (name !== null && name !== undefined) names.add(name);
    for (const op of operands(e)) collect(op);
  };
  for (const p of params) collect(p);
  return names;
}

/** One `type X is P` statement of this batch, as the pending-warning lookup
 * needs to see it. `clause` is the verbatim `where …` text when the
 * conformance is CONDITIONAL, `undefined` otherwise. */
type ConformanceSite = {
  target: string;
  protocol: string;
  clause: string | undefined;
  range: [number, number];
};

/**
 * Every `type X is P` statement in this batch — so a pending edge can be
 * reported on the line that declared it instead of on the whole program.
 *
 * The shape is `["DeclareConformance", {str: target}, ["List", ...protocols],
 * {str: whereClause}?]`: the target is a type SPELLING as a string, the
 * protocol names are symbols, and a CONDITIONAL conformance carries its
 * `where` clause as a third operand. One statement can name several protocols
 * (`type X is P, Q`), each a separate edge that can be pending on its own, so
 * every name in the list yields its own site at the same range.
 */
function conformanceStatementSites(
  statements: MathJsonExpression[],
  source: string
): ConformanceSite[] {
  const sites: ConformanceSite[] = [];
  for (const stmt of statements) {
    if (operator(stmt) !== 'DeclareConformance') continue;
    const target = stringValue(operand(stmt, 1)) ?? symbol(operand(stmt, 1));
    if (target === null || target === undefined) continue;
    const raw = stringValue(operand(stmt, 3));
    const clause = raw === null || raw === '' ? undefined : raw;
    const range = statementRange(stmt, source);
    for (const p of operands(operand(stmt, 2) ?? 'Nothing')) {
      const protocol = symbol(p) ?? stringValue(p);
      if (protocol !== null && protocol !== undefined)
        sites.push({ target, protocol, clause, range });
    }
  }
  return sites;
}

/**
 * The statement range for a pending edge, or `undefined` when this batch does
 * not contain its declaration (the notebook pattern declares in one cell and
 * implements in a later one, so the registry outlives the batch).
 *
 * Matched STRUCTURALLY rather than by rebuilding the registry's key, because
 * the two spellings are produced by different code from different inputs: the
 * registry composes a conditional edge's `targetKey` as
 * `<target> where <clause>` from PARSED type parameters, with its own
 * canonical spacing, while a statement carries the author's verbatim text —
 * `where T:number is Comparable` reaches the registry as
 * `where T: number is Comparable`, and a string comparison of the two misses.
 * So a conditional statement claims any key that begins `<target> where ` and
 * an unconditional one claims the bare `<target>`, which is spelling-proof in
 * the clause.
 *
 * An ambiguous match — two conditional statements in one batch for the same
 * target and protocol, differing only in their clauses — resolves to nothing
 * rather than to a guess, and falls back to the whole program.
 */
function conformanceSiteRange(
  sites: ConformanceSite[],
  targetKey: string,
  protocol: string
): [number, number] | undefined {
  const matches = sites.filter(
    (site) =>
      site.protocol === protocol &&
      (site.clause === undefined
        ? targetKey === site.target
        : targetKey.startsWith(`${site.target} where `))
  );
  return matches.length === 1 ? matches[0].range : undefined;
}

/**
 * The name of a protocol declaring `member` as a PROPERTY requirement
 * (`readonly`/`readwrite`), or `undefined` when no protocol does.
 *
 * `function` members are deliberately excluded: they are invoked exactly as
 * written in call position (`span(b)`), so a function member's name as a call
 * head is correct, not a mistake. Only the property kind has a different
 * spelling (`b.area`) to point the author at.
 *
 * First match wins. Two protocols can require a property of the same name, and
 * which one the author meant is not knowable here — but the advice the message
 * gives (use a dot) is the same either way, and the protocol name only serves
 * to say where the requirement came from.
 */
function protocolPropertyNamed(
  ce: ComputeEngine,
  member: string
): string | undefined {
  for (const protocol of Object.values(ce._protocolRegistry)) {
    const kind = protocol.members[member]?.kind;
    if (kind === 'readonly' || kind === 'readwrite') return protocol.name;
  }
  return undefined;
}

/** The source span the parser recorded on `expr`, or `undefined` when it
 * carries none. Callers pick their own fallback: the whole program is right for
 * a STATEMENT ({@link statementRange}) and wrong for a subexpression, which
 * should fall back to its statement instead. */
function sourceOffsetsOf(
  expr: MathJsonExpression
): [number, number] | undefined {
  return typeof expr === 'object' && expr !== null && !Array.isArray(expr)
    ? (expr as { sourceOffsets?: [number, number] }).sourceOffsets
    : undefined;
}

/** The names of the program and of the scope around it that each
 * top-level statement reads, declares and assigns, by the index of the
 * statement in the source. */
type StatementNames = {
  /** The names that the statement declares, or assigns outside a function
   * body, in source order. */
  written: string[][];
  /** The names that the statement reads, in a function body too, each with
   * the range of its first read. */
  reads: Map<string, [number, number]>[];
  /** The names that the statement reads and that the program does not bind
   * at the place of the read, each with the range of its first such read. */
  unbound: Map<string, [number, number]>[];
  /** The statements that define each function of the program. */
  functionStatements: Map<string, number[]>;
  /** The names that a function body of the program assigns. */
  volatile: Set<string>;
};

function statementNames(sites: EpsilProgramSites): StatementNames {
  const count = sites.statements.length;
  const written = Array.from({ length: count }, (): string[] => []);
  const reads = Array.from(
    { length: count },
    () => new Map<string, [number, number]>()
  );
  const unbound = Array.from(
    { length: count },
    () => new Map<string, [number, number]>()
  );
  const functionStatements = new Map<string, number[]>();
  const volatile = new Set<string>();
  for (const site of sites.sites) {
    const s = site.statement;
    const binding = sites.bindings[site.binding];
    if (
      s >= 0 &&
      site.role === 'read' &&
      (binding.kind === 'unresolved' || binding.kind === 'external') &&
      !unbound[s].has(binding.name)
    )
      unbound[s].set(binding.name, [site.start, site.end]);
    if (s < 0 || (binding.kind !== 'program' && binding.kind !== 'external'))
      continue;
    const name = binding.name;
    if (
      (site.role === 'read' || site.role === 'read-write') &&
      !reads[s].has(name)
    )
      reads[s].set(name, [site.start, site.end]);
    const declares = site.role === 'definition' && binding.kind === 'program';
    const assigns =
      (site.role === 'write' || site.role === 'read-write') && !site.deferred;
    if ((site.role === 'write' || site.role === 'read-write') && site.deferred)
      volatile.add(name);
    if ((declares || assigns) && !written[s].includes(name))
      written[s].push(name);
    if (declares && binding.form === 'function') {
      const definers = functionStatements.get(name) ?? [];
      if (!definers.includes(s)) definers.push(s);
      functionStatements.set(name, definers);
    }
  }
  return { written, reads, unbound, functionStatements, volatile };
}

/** The operators of the top-level statements whose route is
 * `declaration` (`EpsilStatementReport.route`). */
const DECLARATION_STATEMENTS = new Set([
  'DefineFunction',
  'DeclareType',
  'DeclareSumType',
  'DeclareProtocol',
  'DeclareConformance',
  'Import',
  'Export',
]);

/** The source range of a statement AST node, falling back to the whole
 * program when the node carries no offsets. */
function statementRange(
  stmt: MathJsonExpression,
  source: string
): [number, number] {
  return sourceOffsetsOf(stmt) ?? [0, source.length];
}

/**
 * The source range of the call of `name` in the statement `stmt`, where
 * `read` is the range of the first read of the name in the statement
 * (`StatementNames`), found by scope: a call of a local binding of the same
 * name is not such a read. It is the range of the name alone when that first
 * read is not the head of a call (`xs |> name`, `map(xs, name)`), also when
 * the statement calls `name` further on. It is the range of the statement when
 * the statement does not read the name: the call comes from a value or a
 * function made elsewhere.
 *
 * The walk is not recursive, so a deep statement does not overflow the stack.
 */
function callRange(
  stmt: MathJsonExpression,
  name: string,
  read: [number, number] | undefined,
  source: string
): [number, number] {
  if (read === undefined) return statementRange(stmt, source);
  const pending: MathJsonExpression[] = [stmt];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (operator(e) === name) {
      const offsets = sourceOffsetsOf(e);
      if (offsets?.[0] === read[0]) return offsets;
    }
    for (const op of operands(e)) pending.push(op);
  }
  return read;
}

// Unresolved print-like names that get a did-you-mean toward the real
// `print` (the Epsil spelling of `Print`, resolved by `resolveLibraryNames`
// before this scan runs, and deliberately NOT in this set: a user binding
// that shadows it -- `let print` -- must not produce the self-contradictory
// "no print; did you mean print?").
const PRINT_LIKE = new Set(['println', 'printf', 'puts', 'echo']);

/**
 * Warn when a `Function` literal's parameter is named after an engine
 * CONSTANT: in `f(Pi) = Pi + 1` (or `Pi => Pi + 1`) the parameter binds a
 * fresh variable named `Pi` — the body's `Pi` is the argument, not π — the
 * same shadowing convention as match-pattern bindings. That is almost never
 * what the author meant when the name is a multi-character constant
 * reference (`Pi`, `GoldenRatio`, `ExponentialE`), so those warn.
 *
 * Single-character names (`e`, `i`, `x`) are the universal variable
 * namespace — `f(i) = i + 1` is an ordinary function of `i` — and stay
 * quiet, even though `e` and `i` are engine constants too. (`Infinity` and
 * `NaN` never reach this scan: they are numeric literals, and in parameter
 * position they are literal parameters, not names.)
 *
 * Only SYSTEM-scope (builtin) constants count: a `const Radius = 10` the
 * user declared in an earlier statement or cell is an ordinary binding —
 * shadowing it with a parameter is unremarkable, and warning would
 * misleadingly paint it as π-like. The system scope is the bottom of the
 * context stack, the same identification the engine's own
 * builtin-shadowing rules use.
 *
 * Advisory only — the parse and the semantics are unchanged.
 */
function scanConstantShadowingParams(
  ce: ComputeEngine,
  expr: MathJsonExpression,
  reported: Set<string>,
  diagnostics: ParsingDiagnostic[],
  stmt: MathJsonExpression,
  source: string
): void {
  if (operator(expr) === 'Function') {
    for (let p of operands(expr).slice(1)) {
      // A parameter with a default value: `["Optional", param, default]`.
      if (operator(p) === 'Optional') p = operand(p, 1) ?? p;
      const bound =
        symbol(p) ?? (operator(p) === 'Typed' ? symbol(operand(p, 1)) : null);
      if (bound === null || bound.length <= 1) continue;
      const name = writtenName(bound);
      if (reported.has(name) || isLiteralParamName(name)) continue;
      const def = ce.lookupDefinition(name);
      const systemScope = ce.contextStack[0]?.lexicalScope;
      if (
        def !== undefined &&
        systemScope !== undefined &&
        systemScope.bindings.get(name) === def &&
        'value' in def &&
        def.value?.isConstant === true
      ) {
        reported.add(name);
        diagnostics.push({
          severity: 'warning',
          message: ['parameter-shadows-constant', name],
          range: sourceOffsetsOf(p) ?? statementRange(stmt, source),
        });
      }
    }
  }
  for (const op of operands(expr))
    scanConstantShadowingParams(ce, op, reported, diagnostics, stmt, source);
}

/** Preserve the call tree while treating mutable array cells as stored data.
 * A node that is an operand more than once gives the same array each time
 * (`withSharedJson()`), so the tree is a graph with one node for each
 * distinct node of `expr`; {@link scanUnknownFunctions} reads each of them
 * once. */
function diagnosticCallTree(expr: Expression): MathJsonExpression {
  if (!containsObject(expr)) return withSharedJson(() => expr.json);
  return withSharedJson(() =>
    expr.toMathJson({
      prettify: false,
      objects: (value) => (isMutableArray(value) ? 0 : undefined),
    })
  );
}

/**
 * Walk a result expression (in MathJSON form) for function applications whose
 * head is a symbol that is **not** a known operator (`ce.operatorInfo` is
 * `undefined` — an inert unknown call survives evaluation as itself, and
 * declared functions/params do not). For each such name, once per program run,
 * emit a `warning` diagnostic suggesting a close known operator — but only when
 * a suggestion exists (an intentionally symbolic `f(x)` with no near match is
 * never nagged).
 *
 * Two names get a dedicated diagnostic instead of the did-you-mean path: a
 * print-like name, and a name that is a DECLARED TYPE (`type-not-callable`).
 *
 * `expr` carries no source ranges, so `rangeOf` gives the place of the
 * warning for a name: the call in the source of the statement
 * (`callRange()`).
 *
 * With `bound`, `expr` is the CANONICAL form of the statement, not its
 * result. That form holds calls of functions that the program binds as values
 * (`let f = (y) => y + 1; f(2)`), of parameters (`function g(h) { h(1) }`)
 * and of local functions of a body, which have no operator definition at the
 * top level. A head is then skipped when its name is in `bound` (every name
 * that the program writes in a position other than the head of a call, see
 * `collectNonHeadSymbols()`) or when its definition is a callable value
 * (`bindsACallableNotShell()`, for a binding of an earlier program or of the
 * host).
 *
 * Without `bound`, `expr` is a result, and `literalNames` gives the names
 * that the program can bind. A function literal in a result
 * (`let f = () => redraw()` gives its lambda) is not evaluated, so its body
 * holds the calls of bound functions as the canonical form does: the scan
 * continues in the literal with `literalNames` and the parameters of the
 * literal as `bound`. When `literalNames` is `undefined`, the literal is not
 * scanned. The body of an operator that binds an index
 * ({@link OWN_INDEX_OUTSIDE_BINDERS}) is not evaluated either when it is in a
 * result: a lazy comprehension (`[g(s) for s in xs]` in the body of a
 * function, with `g` a local function of that body) is scanned in the same
 * way, with `literalNames` as `bound`.
 *
 * `seen` holds the applications already scanned, for each `bound`: an
 * application that `expr` holds more than once (the same array, see
 * {@link diagnosticCallTree}) is scanned once, because a second scan with
 * the same `bound` reports nothing new.
 */
function scanUnknownFunctions(
  ce: ComputeEngine,
  expr: MathJsonExpression,
  reported: Set<string>,
  diagnostics: ParsingDiagnostic[],
  rangeOf: (name: string) => [number, number],
  bound?: ReadonlySet<string>,
  literalNames?: ReadonlySet<string>,
  moduleHeads?: () => ReadonlySet<string>,
  seen: Map<ReadonlySet<string> | undefined, Set<object>> = new Map()
): void {
  const head = operator(expr);
  if (head === '') return; // Not a function application (number/symbol/string).

  if (typeof expr === 'object') {
    let scanned = seen.get(bound);
    if (scanned === undefined) {
      scanned = new Set();
      seen.set(bound, scanned);
    }
    if (scanned.has(expr)) return;
    scanned.add(expr);
  }

  if (
    !reported.has(head) &&
    ce.operatorInfo(head) === undefined &&
    (bound === undefined ||
      (!bound.has(head) && !bindsACallableNotShell(ce, head))) &&
    // A call of a function of a module, which the program reads through a
    // namespace (`g::Point(1, 2)` is `Point(1, 2)`).
    moduleHeads?.().has(head) !== true
  ) {
    reported.add(head);
    if (ce._typeResolver.resolve(head) !== undefined) {
      // A DECLARED TYPE name in call position: `type alias pt = tuple<…>`
      // followed by `pt(1, 2)`. Without this, the call stays a silent inert
      // application `["pt", 1, 2]` that looks like a working constructor —
      // untyped, unchecked and unrelated to the type (nominal-types design
      // §4.1b). The did-you-mean path never covers it (there is no close
      // known operator to suggest).
      //
      // The check keys on "no operator definition exists", so when a nominal
      // declaration starts minting a value-level constructor operator, the
      // call resolves like any other and this branch stops firing on its own —
      // no name table to retire.
      diagnostics.push({
        severity: 'warning',
        message: ['type-not-callable', head],
        range: rangeOf(head),
      });
    } else if (PRINT_LIKE.has(head.toLowerCase())) {
      // A print-like name deserves better than a fuzzy suggestion: the one
      // that exists is `print` (since the Print/Input feature), so an
      // unresolved `puts`/`echo`/`println` points there.
      diagnostics.push({
        severity: 'warning',
        message: ['print-not-available', head],
        range: rangeOf(head),
      });
    } else {
      const suggestion = ce.suggestOperatorName(head);
      // The engine suggests the library name; the author reads Epsil, so the
      // suggestion is its Epsil spelling when it has one (`sinn` → `sin`, not
      // `Sin`). A head that IS that spelling and still did not resolve was
      // written on purpose — the verbatim `` `sin` `` names the raw symbol —
      // and "no sin; did you mean sin?" would contradict itself.
      const spelled =
        suggestion === undefined
          ? undefined
          : (epsilNameOf(suggestion) ?? suggestion);
      if (spelled !== undefined && spelled !== head) {
        diagnostics.push({
          severity: 'warning',
          message: ['unknown-function', head, spelled],
          range: rangeOf(head),
        });
      }
    }
  }

  if (bound === undefined && head === 'Function') {
    if (literalNames === undefined) return;
    bound = withBoundParameters(expr, literalNames);
  } else if (bound === undefined && OWN_INDEX_OUTSIDE_BINDERS.has(head)) {
    if (literalNames === undefined) return;
    bound = literalNames;
  }

  for (const op of operands(expr))
    scanUnknownFunctions(
      ce,
      op,
      reported,
      diagnostics,
      rangeOf,
      bound,
      literalNames,
      moduleHeads,
      seen
    );
}

/**
 * The names of the calls in `expr` that are all bound to a definition of a
 * file module (`moduleOfName()`): a value of a module, read through a
 * namespace (`g::Point(1, 2)` is `Point(1, 2)`), is not a call of an unknown
 * function (`scanUnknownFunctions()`). A name that another call of `expr`
 * holds with another binding (a bare `puts(2)` beside `io::puts(1)`) is not
 * one of them. The tree is walked on the first call, when the scan finds a
 * head that it would report.
 */
function moduleCallHeads(expr: Expression): () => ReadonlySet<string> {
  let heads: Set<string> | undefined;
  return () => {
    if (heads !== undefined) return heads;
    const bound = new Set<string>();
    const other = new Set<string>();
    // A node that `expr` holds more than once is read once.
    const visited = new Set<Expression>();
    const walk = (x: Expression) => {
      if (!isFunction(x) || visited.has(x)) return;
      visited.add(x);
      if (moduleOfName(x.operator, x.operatorDefinition, undefined))
        bound.add(x.operator);
      else other.add(x.operator);
      for (const op of x.ops) walk(op);
    };
    walk(expr);
    heads = new Set([...bound].filter((name) => !other.has(name)));
    return heads;
  };
}

/**
 * Every symbol that `statements` write in a position other than the head of
 * a function application: a name declared or assigned (`let f = …`, `f = …`),
 * a parameter, a loop variable, a name read as a value. A name that the
 * program binds as a function is written this way at its binding, so the set
 * holds it; a capture of a `match` pattern adds its bare name. The set holds
 * more names than the program binds; that only
 * makes the scan of the canonical form report fewer calls, which is the safe
 * direction for an advisory warning.
 *
 * Returns `undefined` when the walk fails (a tree nested too deeply for a
 * recursive walk).
 */
function collectNonHeadSymbols(
  statements: readonly MathJsonExpression[]
): ReadonlySet<string> | undefined {
  const names = new Set<string>();
  // A capture of a `match` pattern is a wildcard symbol (`_n`, `__rest`,
  // `___rest`) or the head of an application (`_f(x)`), and the case body
  // reads it by its bare name (`n`, `rest`, `f`), with the leading
  // underscores removed (`collectCaptures()` in `match-dispatch.ts`). The
  // bare name is added too.
  const add = (name: string): void => {
    names.add(name);
    const bare = name.replace(/^_+/, '');
    if (bare.length > 0) names.add(bare);
  };
  const collect = (e: MathJsonExpression): void => {
    const name = symbol(e);
    if (name !== null && name !== undefined) {
      add(name);
      return;
    }
    const head = operator(e);
    if (head.startsWith('_')) add(head);
    for (const op of operands(e)) collect(op);
  };
  try {
    for (const stmt of statements) collect(stmt);
  } catch {
    return undefined;
  }
  return names;
}

/**
 * If `e` is a `CancellationError` carrying a recognized machine-readable
 * `cause` (a cap breach: timeout / iteration / recursion), return that cause;
 * otherwise `undefined`.
 *
 * Detection is by `name` rather than `instanceof` so it survives a re-bundled
 * `CancellationError` crossing a plugin/host boundary (see the cross-bundle
 * identity hazard in ARCHITECTURE.md).
 */
function cancellationCause(e: unknown): CancellationCause | undefined {
  if (!(e instanceof Error) || e.name !== 'CancellationError') return undefined;
  const cause = (e as { cause?: unknown }).cause;
  if (
    cause === 'timeout' ||
    cause === 'step-budget' ||
    cause === 'allocation-limit' ||
    cause === 'iteration-limit-exceeded' ||
    cause === 'recursion-depth-exceeded'
  )
    return cause;
  return undefined;
}

/** The name of the constant when `e` is the error that the engine throws
 * for an assignment to a constant (`ConstantAssignmentError`), else
 * `undefined`. The class is checked by name, since an `instanceof` fails
 * across bundle boundaries. */
function constantAssignmentName(e: unknown): string | undefined {
  if (!(e instanceof Error) || e.name !== 'ConstantAssignmentError')
    return undefined;
  const name = (e as { constantName?: unknown }).constantName;
  return typeof name === 'string' ? name : undefined;
}

/**
 * Whether `error` is the error value of a definition whose body breaks the
 * effects that it states (`effectContractErrorValue()`):
 * `Error(ErrorCode("incompatible-type", "<effects> effects", "<effects>
 * effects"))`.
 */
function isEffectContractRefusalValue(error: Expression): boolean {
  if (!isFunction(error, 'Error') || !isFunction(error.op1, 'ErrorCode'))
    return false;
  const [code, expected, got] = error.op1.ops;
  return (
    isString(code) &&
    code.string === 'incompatible-type' &&
    isString(expected) &&
    expected.string.endsWith(' effects') &&
    isString(got) &&
    got.string.endsWith(' effects')
  );
}

/**
 * Whether `value`, the value of the canonical statement `statement`, is the
 * refusal of a `function` statement in `refusals`, which the static check of
 * the program `source` did not report: only a write to a constant causes it.
 *
 * A function of an earlier program or of a module also runs its statements in
 * the current run, and their ranges are those of another source, so the
 * source of the statement is compared too. The last statement of a function
 * body is in a `Typed` when the function states its result.
 *
 * The refusal has one of three forms: effects that break the ones that the
 * statement states, a write outside the function with no `scope` effect, and
 * a clause whose body has more effects than the other clauses of the function
 * allow. The last form has no other cause than the write to the constant only
 * when the other effects of the body are among those that the function, as the
 * other clauses define it, has.
 */
function isUnreportedRefusal(
  ce: ComputeEngine,
  statement: Expression,
  value: Expression,
  refusals: UnreportedRefusals,
  source: StatementSource
): boolean {
  if (refusals.size === 0 || !isFunction(value, 'Error')) return false;
  const definition = isFunction(statement, 'Typed') ? statement.op1 : statement;
  if (!isFunction(definition, 'DefineFunction')) return false;
  const offsets = definition.sourceOffsets;
  if (offsets === undefined) return false;
  if (sourceOfOffsets(ce._epsilStatementSources, offsets) !== source)
    return false;
  const site = `${offsets[0]}:${offsets[1]}`;
  if (!refusals.has(site)) return false;
  if (isEffectContractRefusalValue(value)) return true;
  const code = errorCode(value.json);
  if (code === 'scope-not-declared') return true;
  if (code !== 'incompatible-clause-effects') return false;
  const name = definition.op1;
  if (!isSymbol(name)) return false;
  if (
    !isString(value.op2) ||
    value.op2.string !== clauseEffectsExceededMessage(name.symbol)
  )
    return false;
  // The effects that a clause states are those of each clause of the
  // function, and the static check compared the body with them.
  if (functionLiteralDeclaredEffects(definition.ops[1]) !== undefined)
    return true;
  const def = ce.lookupDefinition(name.symbol);
  return (
    isOperatorDef(def) &&
    isEffectSubset(refusals.get(site), def.operator.effects)
  );
}

/**
 * The codes of the static errors of the rules of block locals
 * (`docs/ERROR-MODEL.md`): the canonicalization puts the error in place in
 * the statement, and the static check reports it as a `static-type-error`
 * with the code.
 */
const BLOCK_LOCAL_ERROR_CODES = [
  'read-before-declaration',
  'read-before-initialization',
  'variable-redeclaration',
  'declaration-without-value',
  'invalid-declaration-attribute',
  'declaration-below-statement',
  'assignment-to-undeclared-variable',
  'assignment-in-operand',
  'assignment-type-mismatch',
];

/**
 * Whether `error` holds a static error of the rules of block locals
 * (`BLOCK_LOCAL_ERROR_CODES`) that the static check already reported. The
 * error is in the canonical statement, so the run gives it as the value of
 * the statement, also inside another error (the `Invalid function` error of
 * a `function` statement whose body holds it). The run does not report it a
 * second time.
 *
 * Each block-local error that `error` holds must match a diagnostic of the
 * static check: the same code, the same description, and a range that
 * overlaps the source range of the error. The source range is the range of
 * the `ErrorCode` operand or of the `Error` node when the engine recorded
 * one (the use of a local for `read-before-declaration`), else
 * `statementRange`, the range of the statement that gave the value. An
 * error that holds the block-local error only in the text of its message is
 * matched by the code and the range of the statement. A
 * match by code alone is not sufficient: a statement can hold a static
 * error and give a different run-time error with the same code elsewhere.
 */
function reportedAsBlockLocalError(
  error: Expression,
  diagnostics: ReadonlyArray<ParsingDiagnostic>,
  statementRange: readonly [number, number]
): boolean {
  const found: Expression[] = [];
  const walk = (e: Expression): void => {
    if (!isFunction(e)) return;
    if (
      e.operator === 'Error' &&
      isFunction(e.op1, 'ErrorCode') &&
      isString(e.op1.op1) &&
      BLOCK_LOCAL_ERROR_CODES.includes(e.op1.op1.string)
    ) {
      found.push(e);
      return;
    }
    for (const op of e.ops) walk(op);
  };
  walk(error);
  const overlaps = (
    d: ParsingDiagnostic,
    site: readonly [number, number]
  ): boolean => d.range[0] <= site[1] && site[0] <= d.range[1];
  // An error that holds the block-local error only as text (the message of
  // the `Invalid function` error of a `function` statement) is matched by
  // its code, with a diagnostic in the range of the statement.
  if (found.length === 0) {
    const text = JSON.stringify(error.json);
    const codes = BLOCK_LOCAL_ERROR_CODES.filter((code) => text.includes(code));
    return (
      codes.length > 0 &&
      codes.every((code) =>
        diagnostics.some(
          (d) =>
            Array.isArray(d.message) &&
            d.message[0] === 'static-type-error' &&
            d.message[3] === code &&
            overlaps(d, statementRange)
        )
      )
    );
  }
  return found.every((e) => {
    const code = errorCode(e.json);
    const description = describeError(e.json);
    const site =
      (isFunction(e) ? e.op1.sourceOffsets : undefined) ??
      e.sourceOffsets ??
      statementRange;
    return diagnostics.some(
      (d) =>
        Array.isArray(d.message) &&
        d.message[0] === 'static-type-error' &&
        d.message[3] === code &&
        d.message[1] === description &&
        overlaps(d, site)
    );
  });
}

/** The source range of the `Assign` or `AddTo` node that made the write,
 * when `e` is the error that the engine throws for an assignment to a
 * constant and the node has source offsets, else `undefined` (see
 * `ConstantAssignmentError.sourceOffsets`). */
function constantAssignmentSite(e: unknown): [number, number] | undefined {
  if (constantAssignmentName(e) === undefined) return undefined;
  const site = (e as { sourceOffsets?: unknown }).sourceOffsets;
  return Array.isArray(site) &&
    site.length === 2 &&
    typeof site[0] === 'number' &&
    typeof site[1] === 'number'
    ? [site[0], site[1]]
    : undefined;
}

/** Build an execution-phase diagnostic. */
function makeDiagnostic(
  message: ParsingDiagnostic['message'],
  range: [number, number]
): ParsingDiagnostic {
  return { severity: 'error', message, range };
}
