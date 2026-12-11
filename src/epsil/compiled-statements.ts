import type { MathJsonExpression } from '../math-json/types.js';
import type { Expression, ComputeEngine } from '../compute-engine.js';
import type { Type } from '../common/type/types.js';
import type { EpsilStatementRunner } from '../compute-engine/global-types.js';
import type {
  CompilationResult,
  CompileDiagnostic,
  ParallelLoopReport,
} from '../compute-engine/compilation/types.js';
import { operator, operands } from '../math-json/utils.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../compute-engine/boxed-expression/type-guards.js';
import { isValueDef } from '../compute-engine/boxed-expression/definition-guards.js';
import { isBindingStatement } from '../compute-engine/function-utils.js';
import { forgetConstantDeclaration } from '../compute-engine/boxed-expression/parameter-defaults.js';
import {
  readEpsilRun,
  withEpsilRun,
} from '../compute-engine/epsil-run-fields.js';

/**
 * The `compile` and `compile-only` modes of `executeEpsil()` and
 * `executeEpsilAsync()`: each value statement of a program runs as compiled
 * JavaScript when it compiles, and in the interpreter when it does not
 * (`docs/plans/2026-12-01-ce1255-3-program-runner.md`, section 4).
 *
 * A value statement is one compile unit. Its inputs are the top-level names
 * that it reads, and that the functions it calls read, through the calls of
 * those functions too. Each input is declared with a type and no value in a
 * scope pushed for the compilation and named in the option `symbolic` of
 * `compile()`, so that a function body reads it as an input too, and its
 * value is passed in the inputs of `run()`. Its outputs are the names it
 * declares and the names it assigns: the compiled code is the statement in a
 * `Block` that ends with the tuple of the outputs. A name that the statement
 * assigns is a local of that block, initialized from an input of another
 * name, since compiled code writes only its locals.
 *
 * The value of an output stays a JavaScript value, checked against the
 * static type of the name, while compiled statements read it. It is bound on
 * the engine (boxed) before an interpreted statement runs, and at the end of
 * the run, so that each top-level name has its value in the scope of the
 * program after the run.
 */

/** Why a statement of the `compile` mode ran in the interpreter
 * (`EpsilStatementReport.declined`). */
export type StatementDecline = {
  code: string;
  message: string;
  input?: string;
};

/** What the runner records of a value statement, by its index in the
 * source. */
export type StatementRun = {
  route: 'compiled' | 'interpreted';
  declined?: StatementDecline;
  /** Milliseconds: the compilation, including an attempt that declined. */
  compile: number;
  /** Milliseconds: the conversion of the values at the boundary, from
   * engine values to JavaScript and back, and the approximation of the
   * values of an interpreted statement. */
  convert: number;
  loops?: ParallelLoopReport[];
  warnings?: CompileDiagnostic[];
};

/** The program that the runner runs, as `executeEpsil()` read it. Each
 * array indexed by a statement is indexed by its position in the source. */
export type RunnerProgram = {
  /** The canonical statements of the `Program`, in the order of the run. */
  ops: ReadonlyArray<Expression>;
  /** The statement of the source tree of each statement of `ops`. */
  statements: ReadonlyArray<MathJsonExpression>;
  /** The index in the source of each statement of `ops`. */
  order: readonly number[];
  /** The names that each statement reads, in a function body too. */
  reads: ReadonlyArray<ReadonlyMap<string, unknown>>;
  /** The names that each statement declares, or assigns outside a function
   * body. */
  written: ReadonlyArray<readonly string[]>;
  /** The statements that define each function of the program. */
  functionStatements: ReadonlyMap<string, readonly number[]>;
  /** The names that a function body of the program assigns. */
  volatile: ReadonlySet<string>;
  /** The names of the program, which a local of a compiled block avoids. */
  reserved: ReadonlySet<string> | undefined;
  /** Whether a statement is a declaration (`function`, `type`, …), which
   * runs in the interpreter in every mode. */
  isDeclaration: (statement: Expression) => boolean;
};

export type RunnerOptions = {
  mode: 'compile' | 'compile-only';
  iterationBudget?: number;
  parallel: boolean;
  /** Give each compiled statement its value, for the host
   * (`onStatement`). Otherwise a statement that is not the last gives
   * `Nothing`, and its values stay JavaScript. */
  statementValues: boolean;
};

/**
 * How compiled code carries a value of a static type, at the boundary of a
 * compiled statement. A number is a JavaScript number (`real: false` for the
 * type `number`, which does not prove the value real: `NaN` or an infinity
 * may then stand for a complex value of the interpreter, and the statement
 * runs in the interpreter); a list is an array; a tuple is an array of a
 * fixed length.
 */
type Carrier =
  | {
      readonly kind: 'number';
      readonly real: boolean;
      readonly integer: boolean;
    }
  | { readonly kind: 'boolean' }
  | { readonly kind: 'list'; readonly element: Carrier }
  | { readonly kind: 'tuple'; readonly elements: readonly Carrier[] };

const INTEGER: Carrier = { kind: 'number', real: true, integer: true };
const REAL: Carrier = { kind: 'number', real: true, integer: false };
const NUMBER: Carrier = { kind: 'number', real: false, integer: false };
const BOOLEAN: Carrier = { kind: 'boolean' };

/** The input type of a number that is not finite (`NaN`, `±∞`). */
const NON_FINITE_REAL = '(real | signed_infinity | nan)';

/** The carrier of a numeric primitive type, or `null`. Under the `compile`
 * mode an exact fraction is a float, so `rational` is carried as a real.
 * `complex`, `imaginary` and `infinity` (which holds the complex infinity)
 * have no carrier. */
function numericCarrier(type: string): Carrier | null {
  switch (type) {
    case 'integer':
      return INTEGER;
    case 'real':
    case 'rational':
    case 'nan':
    case 'signed_infinity':
      return REAL;
    case 'number':
      return NUMBER;
  }
  return null;
}

function mergeCarriers(a: Carrier, b: Carrier): Carrier | null {
  if (a.kind === 'number' && b.kind === 'number') {
    if (!a.real || !b.real) return NUMBER;
    return a.integer && b.integer ? INTEGER : REAL;
  }
  if (a.kind === 'boolean' && b.kind === 'boolean') return a;
  if (a.kind === 'list' && b.kind === 'list') {
    const element = mergeCarriers(a.element, b.element);
    return element === null ? null : { kind: 'list', element };
  }
  if (
    a.kind === 'tuple' &&
    b.kind === 'tuple' &&
    a.elements.length === b.elements.length
  ) {
    const elements: Carrier[] = [];
    for (let i = 0; i < a.elements.length; i++) {
      const merged = mergeCarriers(a.elements[i], b.elements[i]);
      if (merged === null) return null;
      elements.push(merged);
    }
    return { kind: 'tuple', elements };
  }
  return null;
}

/** The carrier of a static type, or `null` when compiled code does not
 * carry a value of that type. A recursive alias (`type alias tree = number
 * | list<tree>`) has no carrier: `visiting` holds the aliases being
 * followed. */
function carrierOfType(
  type: Type,
  visiting: Set<string> = new Set()
): Carrier | null {
  if (typeof type === 'string')
    return type === 'boolean' ? BOOLEAN : numericCarrier(type);
  switch (type.kind) {
    case 'numeric':
      return numericCarrier(type.type);
    case 'value':
      if (typeof type.value === 'boolean') return BOOLEAN;
      if (typeof type.value !== 'number') return null;
      return Number.isInteger(type.value) ? INTEGER : REAL;
    case 'reference': {
      if (!type.alias || type.def === undefined || visiting.has(type.name))
        return null;
      visiting.add(type.name);
      const c = carrierOfType(type.def, visiting);
      visiting.delete(type.name);
      return c;
    }
    case 'union': {
      let merged: Carrier | null = null;
      for (const member of type.types) {
        if (member === 'never') continue;
        const c = carrierOfType(member, visiting);
        if (c === null) return null;
        merged = merged === null ? c : mergeCarriers(merged, c);
        if (merged === null) return null;
      }
      return merged;
    }
    case 'list': {
      // A tensor of a known rank is that many nested lists of its cells.
      if (type.dimensions === null) return null;
      let element = carrierOfType(type.elements, visiting);
      if (element === null) return null;
      for (let i = 1; i < (type.dimensions?.length ?? 1); i++)
        element = { kind: 'list', element };
      return { kind: 'list', element };
    }
    case 'tuple': {
      const elements: Carrier[] = [];
      for (const e of type.elements) {
        const c = carrierOfType(e.type, visiting);
        if (c === null) return null;
        elements.push(c);
      }
      return { kind: 'tuple', elements };
    }
  }
  return null;
}

/** Whether a static type is not settled (section 4.5 of the plan): an
 * unknown type, or a union of values of different shapes. */
function isUnsettled(type: Type): boolean {
  if (type === 'unknown' || type === 'any') return true;
  return (
    typeof type === 'object' &&
    type.kind === 'union' &&
    carrierOfType(type) === null
  );
}

/** The type that declares an input of this carrier in the scope of the
 * compilation. A number that is not proven an integer is a real, with the
 * non-finite values when the value holds one. */
function inputTypeOf(carrier: Carrier, nonFinite: boolean): string {
  switch (carrier.kind) {
    case 'number':
      if (carrier.integer) return 'integer';
      return nonFinite ? NON_FINITE_REAL : 'real';
    case 'boolean':
      return 'boolean';
    case 'list':
      return `list<${inputTypeOf(carrier.element, nonFinite)}>`;
    case 'tuple':
      return `tuple<${carrier.elements
        .map((c) => inputTypeOf(c, nonFinite))
        .join(', ')}>`;
  }
}

/** An engine value as the JavaScript value that compiled code reads, or
 * `undefined` when the value does not have the shape of the carrier.
 * `state.nonFinite` is set when it holds a number that is not finite. */
function jsOfValue(
  value: Expression,
  carrier: Carrier,
  state: { nonFinite: boolean }
): unknown {
  switch (carrier.kind) {
    case 'number': {
      if (isSymbol(value)) {
        const s = value.symbol;
        if (carrier.integer) return undefined;
        if (s === 'NaN') {
          state.nonFinite = true;
          return NaN;
        }
        if (s === 'PositiveInfinity' || s === 'NegativeInfinity') {
          state.nonFinite = true;
          return s === 'PositiveInfinity' ? Infinity : -Infinity;
        }
        return undefined;
      }
      if (!isNumber(value) || value.im !== 0) return undefined;
      const re = value.re;
      if (carrier.integer && !Number.isInteger(re)) return undefined;
      if (!Number.isFinite(re)) state.nonFinite = true;
      return re;
    }
    case 'boolean':
      return isSymbol(value, 'True')
        ? true
        : isSymbol(value, 'False')
          ? false
          : undefined;
    case 'list':
    case 'tuple': {
      if (!isFunction(value, carrier.kind === 'list' ? 'List' : 'Tuple'))
        return undefined;
      // A list of machine numbers is passed as its frozen array, which
      // compiled code reads and does not change.
      if (carrier.kind === 'list' && carrier.element.kind === 'number') {
        const array = value.array;
        if (array !== undefined) {
          for (const x of array) {
            if (carrier.element.integer && !Number.isInteger(x))
              return undefined;
            if (!Number.isFinite(x)) state.nonFinite = true;
          }
          return array;
        }
      }
      const ops = value.ops;
      if (carrier.kind === 'tuple' && ops.length !== carrier.elements.length)
        return undefined;
      const out: unknown[] = [];
      for (let i = 0; i < ops.length; i++) {
        const v = jsOfValue(
          ops[i],
          carrier.kind === 'list' ? carrier.element : carrier.elements[i],
          state
        );
        if (v === undefined) return undefined;
        out.push(v);
      }
      return out;
    }
  }
}

/** The elements of a JavaScript list or tuple, or `undefined`. */
function arrayOf(value: unknown): ArrayLike<unknown> | undefined {
  if (Array.isArray(value)) return value;
  if (ArrayBuffer.isView(value) && !(value instanceof DataView))
    return value as unknown as ArrayLike<number>;
  return undefined;
}

/** Whether a value of compiled code has the shape of its carrier: the check
 * of the boundary (section 4.3, step 3 of the plan). A number that may be
 * complex must be finite: compiled code gives `NaN` where the interpreter
 * gives a complex value. */
function fitsCarrier(value: unknown, carrier: Carrier): boolean {
  switch (carrier.kind) {
    case 'number':
      if (typeof value !== 'number') return false;
      if (carrier.integer) return Number.isInteger(value);
      return carrier.real || Number.isFinite(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'list':
    case 'tuple': {
      const items = arrayOf(value);
      if (items === undefined) return false;
      if (carrier.kind === 'tuple' && items.length !== carrier.elements.length)
        return false;
      for (let i = 0; i < items.length; i++)
        if (
          !fitsCarrier(
            items[i],
            carrier.kind === 'list' ? carrier.element : carrier.elements[i]
          )
        )
          return false;
      return true;
    }
  }
}

/** A value of compiled code, which fits its carrier, as an engine value. A
 * list of numbers is kept in a numeric store (`ce.list()`), whose elements
 * are boxed when they are read. */
function boxJs(
  ce: ComputeEngine,
  value: unknown,
  carrier: Carrier
): Expression {
  switch (carrier.kind) {
    case 'number':
      return ce.number(value as number);
    case 'boolean':
      return value ? ce.True : ce.False;
    case 'list': {
      const items = arrayOf(value)!;
      if (carrier.element.kind === 'number')
        return ce._list(items as ArrayLike<number>, false);
      return ce.function(
        'List',
        Array.from(items, (v) => boxJs(ce, v, carrier.element))
      );
    }
    case 'tuple':
      return ce.tuple(
        ...Array.from(arrayOf(value)!, (v, i) =>
          boxJs(ce, v, carrier.elements[i])
        )
      );
  }
}

/** Bind `value` to the top-level name `name` of the program, as the
 * declaration of a program variable initializes it (`declareOne()`,
 * `library/core.ts`): a constant is writable for that write only. */
function bindTopLevel(
  ce: ComputeEngine,
  name: string,
  value: Expression
): void {
  const definition = ce.lookupDefinition(name);
  if (definition === undefined || !isValueDef(definition)) return;
  const local = definition.value;
  const flags = local as unknown as { _isConstant: boolean };
  const constant = flags._isConstant;
  flags._isConstant = false;
  try {
    local.value = value;
  } finally {
    flags._isConstant = constant;
  }
  forgetConstantDeclaration(ce, name, ce.context.lexicalScope);
}

/** A value of the `compile` mode: numbers are approximated (`N()`), so the
 * value of an interpreted statement is a float too (decision D2): an exact
 * symbolic number (`ln(2)`, `sqrt(-3)`) too, and each number of a list or
 * a tuple that holds other values or a free name (`(1/3, "tag")`). A value
 * that holds an error is kept, and so is a value that is not a list or a
 * tuple and that has a free name or is not numeric. */
function floatValue(value: Expression): Expression {
  if (!value.isValid) return value;
  const type = value.type;
  if (
    value.unknowns.length === 0 &&
    (type.matches('number') || type.matches('list') || type.matches('tuple'))
  ) {
    const n = value.N();
    if (n.isValid && isNumericValue(n)) return n;
  }
  if (
    (isFunction(value, 'List') && value.array === undefined) ||
    isFunction(value, 'Tuple')
  ) {
    const ops = value.ops.map(floatValue);
    if (ops.every((x, k) => x === value.ops[k])) return value;
    return value.engine.function(value.operator, ops);
  }
  return value;
}

/** Whether a value is a number, or a list or a tuple of such values. */
function isNumericValue(value: Expression): boolean {
  if (isNumber(value)) return true;
  if (isFunction(value, 'List') && value.array !== undefined) return true;
  if (isFunction(value, 'List') || isFunction(value, 'Tuple'))
    return value.ops.every(isNumericValue);
  return false;
}

/** A value that a compiled statement made, kept as JavaScript. `bound` is
 * `true` once it is bound on the engine too. */
type HeldValue = { js: unknown; carrier: Carrier; bound: boolean };

/** An input of a compiled statement: its name in the inputs of `run()`,
 * its declared type and its value. */
type Argument = {
  name: string;
  /** The top-level name whose value it holds. */
  of: string;
  type: string;
  value: unknown;
  list: boolean;
  /** Read by a function that the statement calls: it stays an argument
   * when the lists are bound as values. */
  readByCalls: boolean;
};

/** The run of the compiled code of a statement, which the driver of the
 * runner makes with `run()` or `runAsync()`. */
type RunRequest = {
  result: CompilationResult;
  inputs: Record<string, unknown>;
  loops: ParallelLoopReport[];
};

type Attempt =
  | {
      kind: 'values';
      outputs: { name: string; js: unknown; carrier: Carrier }[];
      value?: Expression;
    }
  | {
      kind: 'decline';
      declined: StatementDecline;
      afterArguments: boolean;
      /** The compiled block kept the value of the statement for the host,
       * and the decline came before the run: the statement can be compiled
       * again without the value. A decline after the run is not set, since
       * a second run would run the statement twice. */
      captured?: boolean;
    };

type Outcome =
  | { kind: 'compiled'; value: Expression }
  | { kind: 'interpret'; declined: StatementDecline };

const now = (): number => globalThis.performance.now();

/** The message of a value thrown by the compilation or the run. */
function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * The runner of the `compile` mode, installed on the engine as
 * `ce._epsilStatementRunner` for the evaluation of the `Program` of a run.
 */
export class CompiledStatementRunner implements EpsilStatementRunner {
  stopped = false;
  /** The record of each value statement that ran, by its source index. */
  readonly runs = new Map<number, StatementRun>();
  /** The values that compiled statements made, by top-level name. */
  private readonly held = new Map<string, HeldValue>();
  /** The record of the statement in progress. */
  private current: StatementRun | undefined;

  constructor(
    private readonly ce: ComputeEngine,
    private readonly program: RunnerProgram,
    private readonly options: RunnerOptions
  ) {}

  /** The JavaScript value of `name` when a compiled statement wrote it
   * last, else `undefined`. */
  jsOf(name: string): unknown {
    return this.held.get(name)?.js;
  }

  /** Bind on the engine each value that a compiled statement made and that
   * is not bound yet. */
  flush(): void {
    for (const name of this.held.keys()) this.bind(name);
  }

  run(
    statement: Expression,
    i: number,
    evaluate: () => Expression
  ): Expression {
    if (!this.isStatement(statement, i)) return evaluate();
    const steps = this.statementSteps(statement, i);
    let step = steps.next();
    while (!step.done) {
      const request = step.value;
      let out: unknown;
      try {
        out = runOf(request.result)(request.inputs);
      } catch (e) {
        step = steps.throw(e);
        continue;
      }
      step = steps.next(out);
    }
    return this.finish(step.value, i, evaluate);
  }

  async runAsync(
    statement: Expression,
    i: number,
    evaluate: () => Promise<Expression>,
    signal: AbortSignal | undefined
  ): Promise<Expression> {
    if (!this.isStatement(statement, i)) return evaluate();
    // The deadline frame of the statement and the state of the run, which
    // the caller put on the engine. After a wait, the engine holds the
    // frame and the state outside the run (`epsil-run-fields.ts`): each
    // synchronous part after a wait (the compilation, the run of the code,
    // which reads the deadline when it starts, the binding of the values)
    // runs with these.
    const frame = this.ce._deadlineFrame;
    const run = readEpsilRun(this.ce);
    const inFrame = <T>(fn: () => T): T =>
      withEpsilRun(this.ce, run, () => {
        const outside = this.ce._deadlineFrame;
        this.ce._deadlineFrame = frame;
        try {
          return fn();
        } finally {
          this.ce._deadlineFrame = outside;
        }
      });
    const steps = this.statementSteps(statement, i);
    let step = steps.next();
    while (!step.done) {
      const request = step.value;
      let out: unknown;
      try {
        const runAsync = request.result.runAsync;
        out =
          this.options.parallel && runAsync !== undefined
            ? await inFrame(() =>
                runAsync(request.inputs, {
                  signal,
                  onLoop: (report) => request.loops.push(report),
                })
              )
            : inFrame(() => runOf(request.result)(request.inputs));
      } catch (e) {
        // An abort ends the run: the statement does not run again in the
        // interpreter.
        if (signal?.aborted) throw e;
        step = inFrame(() => steps.throw(e));
        continue;
      }
      step = inFrame(() => steps.next(out));
    }
    const outcome = step.value;
    if (outcome.kind === 'compiled' || this.options.mode === 'compile-only')
      return inFrame(() =>
        this.finish(outcome, i, () => {
          throw new Error('unreachable');
        })
      );
    inFrame(() => this.beforeInterpreted(i));
    const value = await evaluate();
    return inFrame(() => this.afterInterpreted(i, value));
  }

  /** Whether `statement` is the value statement `i` of the program of the
   * run, and not a statement of another `Program` that it evaluates. */
  private isStatement(statement: Expression, i: number): boolean {
    return (
      this.program.ops[i] === statement &&
      !this.program.isDeclaration(statement)
    );
  }

  /** The value of statement `i` after its steps: its compiled value, or its
   * evaluation by the interpreter. */
  private finish(
    outcome: Outcome,
    i: number,
    evaluate: () => Expression
  ): Expression {
    if (outcome.kind === 'compiled') return outcome.value;
    if (this.options.mode === 'compile-only')
      return this.ce.error([
        'compile-declined',
        outcome.declined.code,
        outcome.declined.message,
      ]);
    this.beforeInterpreted(i);
    return this.afterInterpreted(i, evaluate());
  }

  /** Before statement `i` runs in the interpreter: every value that a
   * compiled statement made is bound, since the statement, or a function it
   * calls, can read it. */
  private beforeInterpreted(i: number): void {
    const start = now();
    this.flush();
    const run = this.runs.get(this.program.order[i]);
    if (run !== undefined) run.convert += now() - start;
  }

  /** After statement `i` ran in the interpreter: the values of the names it
   * writes, and of the names that a function body assigns, are approximated
   * (decision D2) and no longer held as JavaScript. */
  private afterInterpreted(i: number, value: Expression): Expression {
    const start = now();
    const index = this.program.order[i];
    const names = new Set([
      ...this.program.written[index],
      ...this.program.volatile,
    ]);
    const declared = declaredNames(this.program.statements[i]);
    for (const name of names) {
      this.held.delete(name);
      const definition = this.ce.lookupDefinition(name);
      if (definition === undefined || !isValueDef(definition)) continue;
      // A constant is approximated only by the statement that declares it:
      // a statement that assigns it failed, and leaves it as it was.
      if (definition.value.isConstant && !declared.includes(name)) continue;
      const v = definition.value.value;
      if (v === undefined) continue;
      const n = floatValue(v);
      if (n !== v) bindTopLevel(this.ce, name, n);
    }
    const result = floatValue(value);
    const run = this.runs.get(index);
    if (run !== undefined) run.convert += now() - start;
    return result;
  }

  /** Bind the value of `name` that a compiled statement made, if it is not
   * bound yet. */
  private bind(name: string): void {
    const held = this.held.get(name);
    if (held === undefined || held.bound) return;
    bindTopLevel(this.ce, name, boxJs(this.ce, held.js, held.carrier));
    held.bound = true;
  }

  /**
   * The steps of the value statement `i`: it yields the compiled code to
   * run with its inputs, receives the value of the run (or the exception of
   * the run, by `throw()`), and returns the outcome.
   */
  private *statementSteps(
    statement: Expression,
    i: number
  ): Generator<RunRequest, Outcome, unknown> {
    const index = this.program.order[i];
    const run: StatementRun = { route: 'interpreted', compile: 0, convert: 0 };
    this.runs.set(index, run);
    this.current = run;
    const analysis = this.analyze(statement, i);
    if ('declined' in analysis) {
      run.declined = analysis.declined;
      return { kind: 'interpret', declined: analysis.declined };
    }
    // The value of a statement that is not the last is kept only for the
    // host (`onStatement`): when keeping it makes the statement decline,
    // the statement is compiled again without it.
    let capture = this.options.statementValues;
    let attempt = yield* this.attempt(statement, i, analysis, false, capture);
    if (attempt.kind === 'decline' && attempt.captured === true) {
      capture = false;
      attempt = yield* this.attempt(statement, i, analysis, false, capture);
    }
    if (
      attempt.kind === 'decline' &&
      attempt.afterArguments &&
      analysis.args.some((a) => a.list && !a.readByCalls)
    ) {
      const retry = yield* this.attempt(statement, i, analysis, true, capture);
      attempt = retry;
    }
    if (attempt.kind === 'decline') {
      run.declined = attempt.declined;
      return { kind: 'interpret', declined: attempt.declined };
    }
    run.route = 'compiled';
    for (const output of attempt.outputs)
      this.held.set(output.name, {
        js: output.js,
        carrier: output.carrier,
        bound: false,
      });
    // A declaration or an assignment whose value the compiled code did not
    // keep (`let (p, q) = f()`), for the host: the values of the names of
    // its pattern, which are its value when the pattern has no `_`.
    let value = attempt.value;
    if (
      value === undefined &&
      this.options.statementValues &&
      (isBindingStatement(statement) || statement.operator === 'AddTo')
    ) {
      const start = now();
      const source = this.program.statements[i];
      value = this.patternValue(
        operator(source) === 'Declare'
          ? operands(source)[0]
          : writtenTarget(source)
      );
      run.convert += now() - start;
    }
    return { kind: 'compiled', value: value ?? this.ce.Nothing };
  }

  /** The value of a pattern of names that compiled statements wrote, or
   * `undefined` when a name of the pattern has no such value (`_`). */
  private patternValue(
    pattern: MathJsonExpression | undefined
  ): Expression | undefined {
    if (operator(pattern) === 'Tuple') {
      const items: Expression[] = [];
      for (const p of operands(pattern)) {
        const item = this.patternValue(p);
        if (item === undefined) return undefined;
        items.push(item);
      }
      return this.ce.tuple(...items);
    }
    const name = isSymbolNode(pattern) ? nameOf(pattern) : undefined;
    const held = name === undefined ? undefined : this.held.get(name);
    return held === undefined
      ? undefined
      : boxJs(this.ce, held.js, held.carrier);
  }

  /** The inputs and the outputs of the value statement `i` (section 4.2 of
   * the plan), or the reason it runs in the interpreter. */
  private analyze(
    statement: Expression,
    i: number
  ):
    | {
        args: Argument[];
        declared: string[];
        assigned: string[];
        outputs: string[];
      }
    | { declined: StatementDecline } {
    const ce = this.ce;
    const program = this.program;
    const index = program.order[i];
    const start = now();
    const source = program.statements[i];
    // A declaration with no value (`let v: real`) gives no value to carry.
    if (operator(source) === 'Declare' && declaredValue(source) === undefined)
      return {
        declined: {
          code: 'no-value',
          message: 'the declaration has no value',
        },
      };
    const outputs = [...program.written[index]];
    const declared = declaredNames(source).filter((n) => outputs.includes(n));
    const assigned = outputs.filter((n) => !declared.includes(n));
    // An assignment of a constant runs in the interpreter, which reports
    // it: the local copy of the compiled block would accept the write.
    const constant = assigned.find((n) => {
      const definition = ce.lookupDefinition(n);
      return (
        definition !== undefined &&
        isValueDef(definition) &&
        definition.value.isConstant === true
      );
    });
    if (constant !== undefined)
      return {
        declined: {
          code: 'constant-assignment',
          message: `the statement assigns the constant \`${constant}\``,
          input: constant,
        },
      };
    // The names that the functions which the statement calls read, through
    // the calls of those functions too.
    const readByCalls = new Set<string>();
    const seen = new Set<number>([index]);
    const visit = (s: number): void => {
      for (const name of program.reads[s].keys()) {
        const definers = program.functionStatements.get(name);
        if (definers === undefined) {
          if (s !== index) readByCalls.add(name);
          continue;
        }
        for (const d of definers)
          if (!seen.has(d)) {
            seen.add(d);
            visit(d);
          }
      }
    };
    visit(index);
    // A name that the statement assigns and that a function it calls reads:
    // the compiled statement assigns a local copy of the name, which the
    // function does not see.
    const stale = assigned.find((n) => readByCalls.has(n));
    if (stale !== undefined)
      return {
        declined: {
          code: 'stale-read',
          message: `a function that the statement calls reads \`${stale}\`, which the statement assigns`,
          input: stale,
        },
      };
    const inputs = new Set<string>();
    for (const name of program.reads[index].keys())
      if (!program.functionStatements.has(name)) inputs.add(name);
    for (const name of readByCalls) inputs.add(name);
    for (const name of assigned) inputs.add(name);
    for (const name of declared) inputs.delete(name);

    const args: Argument[] = [];
    for (const name of inputs) {
      const isAssigned = assigned.includes(name);
      const isReadByCalls = readByCalls.has(name);
      const held = this.held.get(name);
      const definition = ce.lookupDefinition(name);
      if (definition === undefined || !isValueDef(definition)) {
        if (held === undefined) continue;
      }
      const binding =
        definition !== undefined && isValueDef(definition)
          ? definition.value
          : undefined;
      const constant = binding?.isConstant === true;
      let carrier: Carrier | null;
      let js: unknown;
      const state = { nonFinite: false };
      if (held !== undefined) {
        carrier = held.carrier;
        js = held.js;
        state.nonFinite = hasNonFinite(js, carrier);
      } else {
        const value = binding?.value;
        // An assigned name with no value is declared with no value in the
        // block: a pass of the statement that does not assign it leaves no
        // value, which the check of the outputs refuses.
        if (
          value === undefined &&
          !(isAssigned && !this.readsName(index, name))
        )
          return {
            declined: {
              code: 'symbolic-input',
              message: `the statement reads \`${name}\`, which has no value`,
              input: name,
            },
          };
        if (value === undefined) continue;
        const type = binding!.type.type;
        if (isUnsettled(type))
          return {
            declined: {
              code: 'unknown-input-type',
              message: `the type of \`${name}\` is not settled: ${binding!.type.toString()}`,
              input: name,
            },
          };
        carrier = carrierOfType(type);
        js =
          carrier === null
            ? undefined
            : constant && carrier.kind !== 'list'
              ? undefined
              : jsOfValue(value, carrier, state);
        // A value that is not a number (a symbolic expression) has no value
        // for compiled code; a number that is not real (a complex value),
        // no compiled form.
        if (
          carrier !== null &&
          js === undefined &&
          !constant &&
          carrier.kind !== 'list'
        )
          return {
            declined: isNumber(value)
              ? {
                  code: 'unsupported-type',
                  message: `the value of \`${name}\`, ${value.toString()}, has no compiled form`,
                  input: name,
                }
              : {
                  code: 'symbolic-input',
                  message: `the value of \`${name}\` is symbolic: ${value.toString()}`,
                  input: name,
                },
          };
      }
      // A constant that a function reads is folded: `compile()` refuses a
      // constant as an input of a function body.
      if (
        carrier === null ||
        js === undefined ||
        (constant && (isReadByCalls || carrier.kind !== 'list'))
      ) {
        this.bind(name);
        continue;
      }
      args.push({
        name: isAssigned ? this.freshName(`${name}_in`) : name,
        of: name,
        type: inputTypeOf(carrier, state.nonFinite),
        value: js,
        list: carrier.kind === 'list',
        readByCalls: isReadByCalls,
      });
    }
    if (this.current !== undefined) this.current.convert += now() - start;
    return { args, declared, assigned, outputs };
  }

  /** Whether statement `index` reads `name` itself. */
  private readsName(index: number, name: string): boolean {
    return this.program.reads[index].has(name);
  }

  /**
   * One compilation and run of the statement `i`. With `bindLists`, each
   * list argument that no called function reads is bound on the engine and
   * folded, as the second attempt of section 4.3, step 2 of the plan.
   */
  private *attempt(
    statement: Expression,
    i: number,
    analysis: {
      args: Argument[];
      declared: string[];
      assigned: string[];
      outputs: string[];
    },
    bindLists: boolean,
    capture: boolean,
    rebound = false
  ): Generator<RunRequest, Attempt, unknown> {
    const ce = this.ce;
    const run = this.current!;
    const source = this.program.statements[i];
    const compileStart = now();
    const args = bindLists
      ? analysis.args.filter((a) => !a.list || a.readByCalls)
      : analysis.args;
    if (bindLists)
      for (const a of analysis.args)
        if (a.list && !a.readByCalls) this.bind(a.of);
    const argOf = new Map(args.map((a) => [a.of, a]));
    // The value of the statement (the value of the program for the last
    // one): the block keeps it in a local, unless the statement has no value
    // (a loop). With `capture` (for the host), the block keeps the value of
    // a statement that is not the last too, when it is of a type that
    // compiled code carries, and the value of a declaration (its
    // initializer) or of an assignment (the name it assigns), as the
    // interpreter gives them. Otherwise such a statement gives `Nothing`.
    // The value of the last statement is kept when it is the value of the
    // program: an `AddTo` gives it, a declaration or an assignment does not.
    const last = i === this.program.ops.length - 1;
    const writes =
      isBindingStatement(statement) || statement.operator === 'AddTo';
    let valueName: string | undefined;
    let body: MathJsonExpression[] = [source];
    if (!writes) {
      if (
        statement.type.type !== 'nothing' &&
        (last ||
          (capture &&
            !isUnsettled(statement.type.type) &&
            carrierOfType(statement.type.type) !== null))
      ) {
        valueName = this.freshName('value');
        body = [
          [
            'Declare',
            valueName,
            ['Dictionary', ['KeyValuePair', 'value', source]],
          ],
        ];
      }
    } else if (capture || (last && !isBindingStatement(statement))) {
      const name = this.freshName('value');
      let k = 0;
      const captured = capturedWrite(source, name, () =>
        this.freshName(`${name}_${++k}`)
      );
      if (captured !== undefined) {
        valueName = name;
        body = captured;
      }
    }
    // A value kept only for the host: it does not make the statement
    // decline.
    const captured = valueName !== undefined && (writes || !last);
    const results = [...analysis.outputs, ...(valueName ? [valueName] : [])];
    let result: CompilationResult;
    let carriers: (Carrier | null)[];
    // The names whose value the compilation folds into the code (a name
    // that a function value or a function of an earlier program reads).
    const deps = new Set<string>();
    let unbound: string[] = [];
    ce.pushScope();
    try {
      for (const a of args) ce.declare(a.name, a.type);
      // The copy of each name that the statement assigns starts with the
      // value of the name: the input of another name that holds it, or, when
      // the value is folded, a constant of another name. The copy has the
      // type of that input; the outputs are checked against the type of the
      // name.
      const copies: MathJsonExpression[] = analysis.assigned.map((name) => {
        const definition = ce.lookupDefinition(name);
        const binding =
          definition !== undefined && isValueDef(definition)
            ? definition.value
            : undefined;
        let initial = argOf.get(name)?.name;
        if (initial === undefined && binding?.value !== undefined) {
          initial = this.freshName(`${name}_in`);
          // The type itself, not its text: the text, read in this scope,
          // can name another record of the same name (a type that an inner
          // scope declared again).
          ce.declare(initial, {
            type: binding.type.type,
            value: binding.value,
          });
        }
        return initial === undefined
          ? ['Declare', name, { str: binding?.type.toString() ?? 'unknown' }]
          : [
              'Declare',
              name,
              ['Dictionary', ['KeyValuePair', 'value', initial]],
            ];
      });
      const boxed = ce.box([
        'Block',
        ...copies,
        ...body,
        // The compiler refuses an empty tuple: a statement with no result
        // ends with a number, which is not read.
        results.length === 0 ? 0 : ['Tuple', ...results],
      ]);
      result = ce._compile(boxed, {
        to: 'javascript',
        fallback: false,
        symbolic: args.map((a) => a.name),
        symbolDeps: deps,
        ...(this.options.iterationBudget === undefined ||
        this.options.iterationBudget === Infinity
          ? {}
          : { iterationBudget: this.options.iterationBudget }),
      });
      // A name that the code reads and that no input gives would read
      // `undefined`.
      const free = (result.freeSymbols ?? []).find(
        (n) => !args.some((a) => a.name === n)
      );
      if (free !== undefined) {
        run.compile += now() - compileStart;
        return {
          kind: 'decline',
          declined: {
            code: 'symbolic-input',
            message: `the statement reads \`${free}\`, which has no value`,
            input: free,
          },
          afterArguments: false,
          captured,
        };
      }
      // A folded value of a name that the statement assigns is the value
      // before the statement: a function that reads it would not see the
      // writes of the statement.
      const stale = analysis.assigned.find((n) => deps.has(n));
      if (stale !== undefined) {
        run.compile += now() - compileStart;
        return {
          kind: 'decline',
          declined: {
            code: 'stale-read',
            message: `a function that the statement calls reads \`${stale}\`, which the statement assigns`,
            input: stale,
          },
          afterArguments: false,
          captured,
        };
      }
      // A folded value that a compiled statement made and that is not bound
      // yet is bound, and the statement compiled again.
      unbound = [...deps].filter(
        (n) =>
          this.held.get(n)?.bound === false && !args.some((a) => a.name === n)
      );
      // The carrier of each output: the static type of the name (section
      // 4.3, step 4), or the type of its value in the block when the name
      // has no settled type.
      const tuple = isFunction(boxed, 'Block') ? boxed.ops.at(-1) : undefined;
      const elements = isFunction(tuple, 'Tuple') ? tuple.ops : [];
      carriers = [];
      for (let k = 0; k < results.length; k++) {
        const name = results[k];
        const definition =
          name === valueName ? undefined : ce.lookupDefinition(name);
        const staticType =
          definition !== undefined && isValueDef(definition)
            ? definition.value.type.type
            : undefined;
        const carrier =
          (staticType !== undefined && !isUnsettled(staticType)
            ? carrierOfType(staticType)
            : null) ??
          (elements[k] !== undefined
            ? carrierOfType(elements[k].type.type)
            : null);
        // A value kept for the host that compiled code does not carry is
        // not read.
        if (carrier === null && captured && name === valueName) {
          carriers.push(null);
          continue;
        }
        if (carrier === null) {
          run.compile += now() - compileStart;
          return {
            kind: 'decline',
            declined: {
              code: 'unsupported-type',
              message:
                name === valueName
                  ? `the value of the statement has the type ${elements[k]?.type.toString() ?? 'unknown'}, which compiled code does not carry`
                  : `\`${name}\` has a type that compiled code does not carry`,
              ...(name === valueName ? {} : { input: name }),
            },
            afterArguments: false,
            captured,
          };
        }
        carriers.push(carrier);
      }
    } catch (e) {
      run.compile += now() - compileStart;
      // An expired time limit or an abort during the compilation is the
      // failure of the statement, as during the run.
      if ((e as { name?: unknown }).name === 'CancellationError') {
        run.route = 'compiled';
        throw e;
      }
      const diagnostic = (e as { diagnostic?: CompileDiagnostic }).diagnostic;
      return {
        kind: 'decline',
        declined: {
          code:
            (e as { name?: unknown }).name === 'CompileDeclineError' &&
            diagnostic !== undefined
              ? diagnostic.code
              : 'compile-error',
          message: diagnostic?.message ?? messageOf(e),
        },
        afterArguments: args.some((a) => a.list),
        captured,
      };
    } finally {
      ce.popScope();
    }
    run.compile += now() - compileStart;
    if (unbound.length > 0 && !rebound) {
      for (const name of unbound) this.bind(name);
      return yield* this.attempt(
        statement,
        i,
        analysis,
        bindLists,
        capture,
        true
      );
    }
    if (result.warnings !== undefined && result.warnings.length > 0)
      run.warnings = [...result.warnings];

    const inputs: Record<string, unknown> = {};
    for (const a of args) inputs[a.name] = a.value;
    const loops: ParallelLoopReport[] = [];
    let out: unknown;
    try {
      out = yield { result, inputs, loops };
    } catch (e) {
      // An exceeded iteration budget is an error of the statement, which
      // ends the run (decision D3); an expired time limit or an abort is
      // the failure of the statement too.
      if ((e as { name?: unknown }).name === 'CancellationError') {
        if ((e as { cause?: unknown }).cause === 'iteration-limit-exceeded')
          this.stopped = true;
        run.route = 'compiled';
        throw e;
      }
      return {
        kind: 'decline',
        declined: { code: 'run-error', message: messageOf(e) },
        afterArguments: args.some((a) => a.list),
      };
    } finally {
      if (loops.length > 0) run.loops = loops;
    }
    const convertStart = now();
    const items = results.length === 0 ? [] : arrayOf(out);
    const mismatch = (): Attempt => {
      run.convert += now() - convertStart;
      return {
        kind: 'decline',
        declined: {
          code: 'result-mismatch',
          message:
            'a value of the compiled statement does not match its static type',
        },
        afterArguments: args.some((a) => a.list),
      };
    };
    if (items === undefined || items.length !== results.length)
      return mismatch();
    const outputs: { name: string; js: unknown; carrier: Carrier }[] = [];
    let value: Expression | undefined;
    for (let k = 0; k < results.length; k++) {
      const carrier = carriers[k];
      // A value kept for the host that compiled code does not carry, or
      // that does not fit its carrier, is not read.
      if (
        captured &&
        results[k] === valueName &&
        (carrier === null || !fitsCarrier(items[k], carrier))
      )
        continue;
      if (carrier === null || !fitsCarrier(items[k], carrier))
        return mismatch();
      if (results[k] === valueName) value = boxJs(ce, items[k], carrier);
      else outputs.push({ name: results[k], js: items[k], carrier });
    }
    run.convert += now() - convertStart;
    return { kind: 'values', outputs, value };
  }

  /** Whether `name` has a value: one that a compiled statement made, or
   * one bound on the engine. */
  private hasValue(name: string): boolean {
    if (this.held.has(name)) return true;
    const definition = this.ce.lookupDefinition(name);
    return (
      definition !== undefined &&
      isValueDef(definition) &&
      definition.value.value !== undefined
    );
  }

  /** A name for a local of a compiled block that no name of the program
   * and no definition of the engine has. */
  private freshName(base: string): string {
    const reserved = this.program.reserved;
    let name = base;
    for (
      let k = 1;
      reserved?.has(name) === true ||
      this.ce.lookupDefinition(name) !== undefined;
      k++
    )
      name = `${base}${k}`;
    return name;
  }
}

/** The `run()` of a compilation result, as a function of its inputs. */
function runOf(result: CompilationResult): (inputs: unknown) => unknown {
  return result.run as unknown as (inputs: unknown) => unknown;
}

/** Whether a static type has a `rational` leaf (an exact fraction), in a
 * list, a tuple or a union too. `seen` holds the aliases already followed,
 * so that a recursive alias is followed once. */
export function hasExactFraction(
  type: Type,
  seen: Set<string> = new Set()
): boolean {
  if (typeof type === 'string') return type === 'rational';
  switch (type.kind) {
    case 'numeric':
      return type.type === 'rational';
    case 'union':
      return type.types.some((t) => hasExactFraction(t, seen));
    case 'list':
      return hasExactFraction(type.elements, seen);
    case 'tuple':
      return type.elements.some((e) => hasExactFraction(e.type, seen));
    case 'reference':
      if (!type.alias || type.def === undefined || seen.has(type.name))
        return false;
      seen.add(type.name);
      return hasExactFraction(type.def, seen);
  }
  return false;
}

/** Whether a value that fits `carrier` holds a number that is not finite. */
function hasNonFinite(value: unknown, carrier: Carrier): boolean {
  switch (carrier.kind) {
    case 'number':
      return !Number.isFinite(value as number);
    case 'boolean':
      return false;
    case 'list':
    case 'tuple': {
      const items = arrayOf(value) ?? [];
      for (let i = 0; i < items.length; i++)
        if (
          hasNonFinite(
            items[i],
            carrier.kind === 'list' ? carrier.element : carrier.elements[i]
          )
        )
          return true;
      return false;
    }
  }
}

/** The name of a key or of a symbol of the source tree, or `undefined`. */
function nameOf(node: MathJsonExpression | undefined): string | undefined {
  if (typeof node === 'string') return node;
  if (node === null || typeof node !== 'object' || Array.isArray(node))
    return undefined;
  if ('sym' in node) return node.sym;
  if ('str' in node) return node.str;
  return undefined;
}

/** The value of a `Declare` statement of the source tree (the `value` entry
 * of its attributes), or `undefined`. */
function declaredValue(
  statement: MathJsonExpression
): MathJsonExpression | undefined {
  const attributes = operands(statement).at(-1);
  if (operator(attributes) !== 'Dictionary') return undefined;
  for (const entry of operands(attributes)) {
    if (operator(entry) !== 'KeyValuePair') continue;
    const [key, value] = operands(entry);
    if (nameOf(key) === 'value') return value;
  }
  return undefined;
}

/**
 * The statements of a compiled block that run the declaration or the
 * assignment `statement` of the source tree and keep its value, as the
 * interpreter gives it, in the local `name`: the initializer of a
 * declaration (`((1, 2), 99, 5)` for `let ((a, b), _, c) = ((1, 2), 99,
 * 5)`), which the declaration then reads from the local, or the name that
 * an assignment assigns, after it. `undefined` when the statement has no
 * such value.
 *
 * The value of a declaration of one name is the value of the name. The
 * compiler destructures only a literal tuple: the initializer of a pattern
 * is kept as the literal tuples of the pattern, with each other element in
 * a local of its own (`fresh()`), evaluated in order.
 */
function capturedWrite(
  statement: MathJsonExpression,
  name: string,
  fresh: () => string
): MathJsonExpression[] | undefined {
  const ops = operands(statement);
  if (operator(statement) === 'Declare') {
    const value = declaredValue(statement);
    if (value === undefined) return undefined;
    // A declaration of one name: its value is the value of the name.
    if (operator(ops[0]) !== 'Tuple')
      return [
        statement,
        ['Declare', name, ['Dictionary', ['KeyValuePair', 'value', ops[0]]]],
      ];
    const locals: MathJsonExpression[] = [];
    const split = (
      pattern: MathJsonExpression | undefined,
      init: MathJsonExpression
    ): MathJsonExpression | undefined => {
      if (operator(pattern) !== 'Tuple') return local(init);
      if (
        operator(init) !== 'Tuple' ||
        operands(init).length !== operands(pattern).length
      )
        return undefined;
      const items: MathJsonExpression[] = [];
      for (let k = 0; k < operands(init).length; k++) {
        const item = split(operands(pattern)[k], operands(init)[k]);
        if (item === undefined) return undefined;
        items.push(item);
      }
      return ['Tuple', ...items];
    };
    const local = (init: MathJsonExpression): MathJsonExpression => {
      const v = fresh();
      locals.push([
        'Declare',
        v,
        ['Dictionary', ['KeyValuePair', 'value', init]],
      ]);
      return v;
    };
    const literal = split(ops[0], value);
    if (literal === undefined) return undefined;
    const attributes = operands(ops.at(-1)).map((entry) =>
      operator(entry) === 'KeyValuePair' &&
      nameOf(operands(entry)[0]) === 'value'
        ? (['KeyValuePair', 'value', literal] as MathJsonExpression)
        : entry
    );
    return [
      ...locals,
      ['Declare', ...ops.slice(0, -1), ['Dictionary', ...attributes]],
      ['Declare', name, ['Dictionary', ['KeyValuePair', 'value', literal]]],
    ];
  }
  // An element (`xs[2] += 1`): the value is the list. A tuple of names
  // (`(a, b) := (b, a)`): the tuple of their values.
  const target = writtenTarget(statement);
  if (target === undefined) return undefined;
  return [
    statement,
    ['Declare', name, ['Dictionary', ['KeyValuePair', 'value', target]]],
  ];
}

/** Whether a node of the source tree is a symbol. */
function isSymbolNode(node: MathJsonExpression | undefined): boolean {
  return (
    typeof node === 'string' ||
    (typeof node === 'object' && node !== null && 'sym' in node)
  );
}

/** Whether a node of the source tree is a symbol or a tuple of such nodes
 * (a pattern). */
function isPatternNode(node: MathJsonExpression | undefined): boolean {
  return (
    isSymbolNode(node) ||
    (operator(node) === 'Tuple' && operands(node).every(isPatternNode))
  );
}

/** The pattern of names whose values after the assignment `statement` of
 * the source tree are its value: the name it assigns, the list of an
 * element it assigns, or a tuple of names. `undefined` otherwise. */
function writtenTarget(
  statement: MathJsonExpression
): MathJsonExpression | undefined {
  const target = operands(statement)[0];
  const base = operator(target) === 'At' ? operands(target)[0] : target;
  return isPatternNode(base) ? base : undefined;
}

/** The names that a `Declare` statement of the source tree declares. */
function declaredNames(statement: MathJsonExpression): string[] {
  if (operator(statement) !== 'Declare') return [];
  const names: string[] = [];
  const walk = (target: MathJsonExpression | undefined): void => {
    const name = nameOf(target);
    if (name !== undefined) names.push(name);
    else if (operator(target) === 'Tuple') operands(target).forEach(walk);
  };
  walk(operands(statement)[0]);
  return names;
}
