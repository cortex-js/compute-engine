import { activationOnLinks } from './ambient-chain.js';
import { inFormulaCaller } from './hidden-values.js';
import { nameReadingStack } from './evaluation-epoch.js';
import type { Expression } from '../global-types.js';
import type { EvaluateHandlerOptions } from '../types-definitions.js';
import { EventLoopPacer } from '../../common/cooperative-steps.js';
import { CancellationError } from '../../common/interruptible.js';
import { isFunction, isSymbol } from './type-guards.js';
import { isVariableRequest, variableNames } from './operand-evaluation.js';
import { awaitedOperandOptions, holdsComputedName } from './utils.js';
import {
  nameCallParts,
  readingNames,
  symbolOfNameCall,
} from './computed-name.js';
import {
  formulaBinder,
  isComputedNameCall,
  formulaNameRequest,
  formulaOrder,
  formulaSpecs,
  isFormulaClause,
  isSolverHead,
  solverDomain,
  variableItems,
  quotationArgument,
  quotationRequests,
} from './quotation.js';

type Requests<T> = Generator<
  Expression | { formula: Expression },
  T,
  Expression
>;
type Prepared<T = Expression> = { value: T } | { error: Expression };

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
    const input = awaitedOperandOptions(options);
    if ('formula' in request)
      input._contextStack = nameReadingStack(
        options._contextStack ?? options.engine._evalContextStack
      );
    const value = await (
      'formula' in request ? request.formula : request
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
type PrepareBounds = (ops: readonly Expression[]) => Parts;

// A pending formula stores raw operands. Resolve their names in the
// activation of the scope where the call was written, before binding.
function requestOperand(call: Expression, raw: Expression): Expression {
  const ce = call.engine;
  const parent = call.localScope?.parent;
  const current = ce.context.lexicalScope;
  if (!parent) return raw.canonical;
  const caller = activationOnLinks(current, parent);
  if (current === caller) return raw.canonical;
  ce.pushScope(caller);
  try {
    return raw.canonical;
  } finally {
    ce.popScope();
  }
}

/**
 * The requests of `body`. With the formula operator `call`, a request whose
 * operand is a `Symbol` call that computes its name gives the symbol, not
 * its value: with `x = 5` and `nm = "x"`, the formula of `D(Symbol(nm)^2, x)`
 * is `x^2`, not 25. `requestComputedNames()` makes such a request for each
 * call of a formula. The request is known by its form, which a copy of the
 * formula keeps (`subs()`, its MathJSON), so an `Evaluate(Symbol(nm))` that
 * the program writes in a formula gives the symbol too.
 */
function* syntaxRequests(
  body: Expression,
  mode: 'construct' | 'store',
  call?: Expression
): Requests<Expression> {
  const walk = quotationRequests(body, mode);
  let step = walk.next();
  while (!step.done) {
    const raw = quotationArgument(step.value);
    const operand = call ? requestOperand(call, raw) : raw.canonical;
    const parts =
      call && isComputedNameCall(raw) ? nameCallParts(operand) : undefined;
    if (!parts?.length) {
      // A compound request can also compute names, including in a function
      // that it calls. Keep those symbols throughout the request, while
      // ordinary operands still supply their values.
      step = walk.next(yield call ? { formula: operand } : operand);
      continue;
    }
    // The name is read here, in the context where the request would be
    // evaluated. An error is the result of the walk (`prepare()`).
    const symbol = symbolOfNameCall(parts);
    step = walk.next(isFunction(symbol, 'Error') ? yield symbol : symbol);
  }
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

/** Prepare the formula, then the specs. A formula that is written as a bare
 * name supplies its value, as for `Solve`. It is read last, because a name
 * that a spec binds is an unknown and its assigned value is not read. */
function* solverRequests(
  ops: readonly Expression[],
  operands: SolverOperands
): Parts {
  const { formula, specs, names } = operands;
  if (ops.length <= Math.max(formula, ...specs)) return ops;
  const args = [...ops];
  const root = ops[formula];
  if (!isSymbol(root)) args[formula] = yield* syntaxRequests(root, 'construct');
  for (const i of specs) {
    args[i] = yield* specRequests(ops[i]);
    if (isFunction(args[i], 'Error')) return args[i];
  }
  if (
    isSymbol(root) &&
    !specs.some((i) => names(args[i]).includes(root.symbol))
  )
    args[formula] = yield root.canonical;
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

/** A numeric solver computes floats, but its formula keeps its exact
 * coefficients: `N()` of `x^(1/3)` is another function of `x`. */
const exactly = (options: EvaluateHandlerOptions): EvaluateHandlerOptions =>
  options.numericApproximation
    ? { ...options, numericApproximation: false }
    : options;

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

/** Prepare the body before the names. Bind once, after all requests have
 * succeeded. A spliced symbol supplies a name without reading its assignment.
 * On the bound call, only the integral's bounds can still require work. */
function* formulaParts(
  ops: readonly Expression[],
  call: Expression | undefined,
  bounds?: PrepareBounds
): Parts {
  const bind = call && formulaBinder(call);
  if (!call || !bind) return bounds ? yield* bounds(ops) : ops;
  const args = [...ops];
  // A solver reads a name only at the written root. An inserted name
  // and a compound that simplifies to a name are already formulas.
  const solver = isSolverHead(call.operator);
  args[0] =
    solver && isSymbol(ops[0])
      ? yield requestOperand(call, ops[0])
      : yield* syntaxRequests(ops[0], 'construct', call);
  if (solver || call.operator === 'JacobianMatrix') {
    let expanded = false;
    for (let i = 1; i < ops.length; i++) {
      const names: Expression[] = [];
      let changed = false;
      for (const item of variableItems(call.operator, ops[i])) {
        const domain = solver ? solverDomain(item) : undefined;
        const name = domain?.op1 ?? item;
        if (!isVariableRequest(name)) {
          names.push(item);
          continue;
        }
        changed = true;
        const spread = isFunction(name, 'Spread');
        let value: Expression;
        if (spread) {
          // A `Symbol` call of the list gives its symbol, not its value: the
          // list holds variables. It is evaluated here, synchronously, as a
          // name of the formula is (`syntaxRequests()`).
          const operand = requestOperand(call, name.op1);
          value = holdsComputedName(operand)
            ? readingNames(call.engine, () => operand.evaluate())
            : yield operand;
          if (isFunction(value, 'Error')) return value;
        } else value = yield* syntaxRequests(name, 'construct', call);
        const resolved = variableNames(value, spread);
        if ('error' in resolved) return resolved.error;
        for (const variable of resolved.variables)
          names.push(
            domain
              ? call.engine.function(
                  'Element',
                  [variable, ...domain.ops.slice(1)],
                  { form: 'raw' }
                )
              : variable
          );
      }
      if (changed) {
        expanded = true;
        args[i] = call.engine.function('List', names, { form: 'raw' });
      }
    }
    // A literal empty spec leaves inference to the solver. An explicit
    // spread that supplied no names cannot silently choose an unknown.
    if (
      solver &&
      expanded &&
      args.slice(1).every((spec) => !variableItems(call.operator, spec).length)
    )
      return call.engine.error('missing');
    return bind(args);
  }
  // A function supplied by an escape already binds its parameter.
  // In Limit(function, point, direction) the point is then a value.
  for (const i of formulaSpecs(call.operator, args)) {
    const spec = ops[i];
    const request = formulaNameRequest(call.operator, spec);
    const order = call.operator === 'D' && formulaOrder(spec);
    if (!request && !order) continue;
    let symbol: Expression | undefined;
    if (request) {
      const value = yield* syntaxRequests(request, 'construct', call);
      if (!isSymbol(value))
        return value.engine.error('incompatible-type', value.toString());
      symbol = value.engine.symbol(value.symbol, { canonical: false });
    }
    if (spec === request) args[i] = symbol!;
    else if (isFunction(spec)) {
      const rest = order
        ? [yield requestOperand(call, order)]
        : spec.ops.slice(1);
      args[i] = spec.engine.function(
        spec.operator,
        [symbol ?? spec.op1, ...rest],
        { form: 'raw' }
      );
    }
  }
  return bind(args);
}

/** The names of the variables in the prepared operands `args` of the formula
 * operator `head`: the operator binds them, and their assigned values do not
 * apply. */
function formulaVariableNames(
  head: string,
  args: readonly Expression[]
): Set<string> {
  const names = new Set<string>();
  const add = (x: Expression | undefined) => {
    if (x !== undefined && isSymbol(x)) names.add(x.symbol);
  };
  if (head === 'JacobianMatrix' || isSolverHead(head)) {
    for (const spec of args.slice(1))
      for (const item of variableItems(head, spec))
        add(isSolverHead(head) ? (solverDomain(item)?.op1 ?? item) : item);
  } else {
    for (const i of formulaSpecs(head, args)) {
      const spec = args[i];
      add(isFormulaClause(head, spec) ? spec.op1 : spec);
    }
  }
  return names;
}

/**
 * The value of the formula operator `expression` when the formula of its
 * prepared operands `args` holds a `Symbol` call that computes its name
 * (`holdsComputedName()`): the operator stays unevaluated, on the prepared
 * operands when they differ from `ops`, so that a bound or a point is not
 * evaluated again. `null` when the formula holds no such call.
 */
function opaqueFormula(
  args: readonly Expression[],
  ops: readonly Expression[],
  expression: Expression | undefined
): Expression | undefined | null {
  const head = expression?.operator ?? '';
  if (
    args[0] === undefined ||
    !holdsComputedName(args[0], formulaVariableNames(head, args))
  )
    return null;
  if (
    expression === undefined ||
    (args.length === ops.length && args.every((arg, i) => arg === ops[i]))
  )
    return undefined;
  return expression.engine._fn(head, [...args], {
    scope: expression.localScope,
  });
}

export function formulaEvaluation(
  evaluate: NonNullable<EvaluateHandlerOptions['inherited']>,
  bounds?: PrepareBounds,
  policy?: { exactInputs: boolean }
) {
  // A limit at an algebraic pole needs the exact point even under N().
  const inputs = (options: EvaluateHandlerOptions) =>
    policy?.exactInputs && options.numericApproximation
      ? { ...options, numericApproximation: false }
      : options;
  return {
    evaluate: (ops: readonly Expression[], options: EvaluateHandlerOptions) =>
      inFormulaCaller(() => {
        const parts = formulaParts(ops, options.expression, bounds);
        const result = prepare(parts, inputs(options));
        if ('error' in result) return result.error;
        const args = result.value;
        if ('engine' in args) return args.evaluate(options);
        const opaque = opaqueFormula(args, ops, options.expression);
        return opaque !== null ? opaque : evaluate(args, options);
      }),
    evaluateAsync: (
      ops: readonly Expression[],
      options: EvaluateHandlerOptions
    ) =>
      inFormulaCaller(async () => {
        const context = <T>(f: () => T) =>
          options.engine.withEvaluationContext(options, f);
        const parts = formulaParts(ops, options.expression, bounds);
        const result = await prepareAsync(parts, inputs(options));
        if ('error' in result) return result.error;
        const args = result.value;
        if ('engine' in args)
          return args.evaluateAsync(awaitedOperandOptions(options));
        return context(() => {
          const opaque = opaqueFormula(args, ops, options.expression);
          return opaque !== null ? opaque : evaluate(args, options);
        });
      }),
  };
}
