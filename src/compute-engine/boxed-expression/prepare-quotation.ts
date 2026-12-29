import { boundVariableNames } from './binders.js';
import { evaluatedFormula } from './named-variable-evaluation.js';
import { nameReadingStack } from './evaluation-epoch.js';
import type { Expression } from '../global-types.js';
import type { EvaluateHandlerOptions } from '../types-definitions.js';
import { EventLoopPacer } from '../../common/cooperative-steps.js';
import { CancellationError } from '../../common/interruptible.js';
import { isFunction } from './type-guards.js';
import { isVariableRequest } from './operand-evaluation.js';
import { awaitedOperandOptions, withDecidedJuxtapositions } from './utils.js';
import { readingNames } from './computed-name.js';
import { quotationArgument, quotationRequests } from './quotation.js';

/** An expression to evaluate for the generator. `formula` is evaluated while
 * the names are read as syntax, and `exact` is evaluated exactly, also under
 * `N()`. */
type Request = Expression | { formula: Expression } | { exact: Expression };
type Requests<T> = Generator<Request, T, Expression>;
type Prepared<T = Expression> = { value: T } | { error: Expression };

/** The options of an exact evaluation, also under `N()`. The formula of a
 * numeric solver, for example, keeps its exact coefficients: `N()` of `x^(1/3)`
 * is another function of `x`. */
const exactly = (options: EvaluateHandlerOptions): EvaluateHandlerOptions =>
  options.numericApproximation
    ? { ...options, numericApproximation: false }
    : options;

function prepare<T>(
  walk: Requests<T>,
  options: EvaluateHandlerOptions
): Prepared<T> {
  let step = walk.next();
  while (!step.done) {
    const request = step.value;
    const value =
      'formula' in request
        ? readingNames(options.engine, () => request.formula.evaluate(options))
        : 'exact' in request
          ? request.exact.evaluate(exactly(options))
          : request.evaluate(options);
    if (isFunction(value, 'Error')) return { error: value };
    step = walk.next(value);
  }
  return { value: step.value };
}

async function prepareAsync<T>(
  walk: Requests<T>,
  options: EvaluateHandlerOptions
): Promise<Prepared<T>> {
  const context = <R>(f: () => R) =>
    options.engine.withEvaluationContext(options, f);
  let step = context(() => walk.next());
  const pacer = new EventLoopPacer();
  while (!step.done) {
    const request = step.value;
    const input = awaitedOperandOptions(
      'exact' in request ? exactly(options) : options
    );
    if ('formula' in request)
      input._contextStack = nameReadingStack(
        options._contextStack ?? options.engine._evalContextStack
      );
    const value = await (
      'formula' in request
        ? request.formula
        : 'exact' in request
          ? request.exact
          : request
    ).evaluateAsync(input);
    if (isFunction(value, 'Error')) return { error: value };
    if (pacer.due) await pacer.pace();
    if (options.signal?.aborted)
      throw new CancellationError({ cause: options.signal.reason });
    step = context(() => walk.next(value));
  }
  return { value: step.value };
}

export function prepareQuotation(
  body: Expression,
  options: EvaluateHandlerOptions,
  mode: 'construct' | 'store' = 'construct'
): Prepared {
  return prepare(syntaxRequests(body, mode), options);
}

export function prepareQuotationAsync(
  body: Expression,
  options: EvaluateHandlerOptions,
  mode: 'construct' | 'store' = 'construct'
): Promise<Prepared> {
  return prepareAsync(syntaxRequests(body, mode), options);
}

type Parts = Requests<readonly Expression[] | Expression>;
/** The requests of `body`. */
function* syntaxRequests(
  body: Expression,
  mode: 'construct' | 'store'
): Requests<Expression> {
  const walk = quotationRequests(body, mode);
  let step = walk.next();
  while (!step.done)
    step = walk.next(yield quotationArgument(step.value).canonical);
  return step.value;
}

/** The operand positions of a numeric solver: the equations or the model,
 * and the specs of its parameters and variables. */
export interface SolverOperands {
  formula: number;
  specs: readonly number[];
  /** The names that a prepared spec binds. */
  names: (spec: Expression) => readonly string[];
}

/** Prepare the specs, then evaluate the formula with no value for the names that
 * they bind (`docs/SCOPING-MODEL.md`, "Operators that expect a function"). */
function* solverRequests(
  ops: readonly Expression[],
  { formula, specs, names }: SolverOperands
): Parts {
  if (ops.length <= Math.max(formula, ...specs)) return ops;
  const args = [...ops];
  for (const i of specs) {
    args[i] = yield* specRequests(ops[i]);
    if (isFunction(args[i], 'Error')) return args[i];
  }
  args[formula] = evaluatedFormula(
    ops[formula],
    specs.flatMap((i) => names(args[i]))
  );
  if (isFunction(args[formula], 'Error')) return args[formula];
  return args;
}

/** Prepare one operand that holds names. A spread in a written list supplies
 * the elements of a list, a set or a tuple. Another value is an error. */
function* specRequests(spec: Expression): Requests<Expression> {
  if (!isFunction(spec, 'List'))
    return yield* syntaxRequests(spec, 'construct');
  const items: Expression[] = [];
  for (const item of spec.ops) {
    if (!isFunction(item, 'Spread') || !isVariableRequest(item)) {
      items.push(yield* syntaxRequests(item, 'construct'));
      continue;
    }
    const value = yield item.op1.canonical;
    if (
      !isFunction(value, 'List') &&
      !isFunction(value, 'Set') &&
      !isFunction(value, 'Tuple')
    )
      return spec.engine.error('incompatible-type', value.toString());
    items.push(...value.ops);
  }
  if (items.length === spec.nops && items.every((x, i) => x === spec.ops[i]))
    return spec;
  return spec.engine.function('List', items, { form: 'raw' });
}

/** An expression in place of the operands is the error of a spec. */
function solverOperands(
  prepared: Prepared<readonly Expression[] | Expression>
): Prepared<readonly Expression[]> {
  if ('error' in prepared) return prepared;
  const { value } = prepared;
  return 'engine' in value ? { error: value } : { value };
}

export function prepareSolver(
  ops: readonly Expression[],
  operands: SolverOperands,
  options: EvaluateHandlerOptions
): Prepared<readonly Expression[]> {
  return solverOperands(
    prepare(solverRequests(ops, operands), exactly(options))
  );
}

export async function prepareSolverAsync(
  ops: readonly Expression[],
  operands: SolverOperands,
  options: EvaluateHandlerOptions
): Promise<Prepared<readonly Expression[]>> {
  return solverOperands(
    await prepareAsync(solverRequests(ops, operands), exactly(options))
  );
}

/**
 * The formula operator `expression` on its prepared operands `ops`, with each
 * undecided juxtaposition replaced by the call or the product that it stands
 * for now (`withDecidedJuxtapositions()`), or `undefined` when the operands
 * have none.
 */
export function decidedFormula(
  ops: readonly Expression[],
  expression: Expression | undefined
): Expression | undefined {
  if (expression === undefined) return undefined;
  // The variable of the other operators is a name of the formula.
  const indexes =
    expression.operator === 'Sum' || expression.operator === 'Product'
      ? new Set(boundVariableNames(expression))
      : undefined;
  const decided = ops.map((op) => withDecidedJuxtapositions(op, ops, indexes));
  if (decided.every((op, i) => op === ops[i])) return undefined;
  return expression.engine._fn(expression.operator, decided, {
    scope: expression.localScope,
  });
}

/** The handlers of an operator that `evaluate` computes. */
export function formulaEvaluation(
  evaluate: NonNullable<EvaluateHandlerOptions['inherited']>,
  _bounds?: (ops: readonly Expression[]) => unknown,
  _policy?: object
) {
  return {
    evaluate,
    evaluateAsync: async (
      ops: readonly Expression[],
      options: EvaluateHandlerOptions
    ) =>
      options.engine.withEvaluationContext(options, () =>
        evaluate(ops, options)
      ),
  };
}
