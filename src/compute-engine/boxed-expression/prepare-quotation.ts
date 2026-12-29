import {
  boundVariableNames,
  isBorrowedBindingScope,
  parameterActivationValue,
  readsActivation,
} from './binders.js';
import { withFunctionBounds } from './binding-sites.js';
import { activationOnLinks } from './ambient-chain.js';
import { inFormulaCaller, isEnclosingCoefficient } from './hidden-values.js';
import { repeatsWithoutEffect } from './transitive-purity.js';
import { copyContextStack, nameReadingStack } from './evaluation-epoch.js';
import type { Expression, FunctionInterface } from '../global-types.js';
import type { EvaluateHandlerOptions } from '../types-definitions.js';
import { EventLoopPacer } from '../../common/cooperative-steps.js';
import { CancellationError } from '../../common/interruptible.js';
import { isFreeName, isFunction, isString, isSymbol } from './type-guards.js';
import {
  deferFormula,
  isVariableRequest,
  variableNames,
} from './operand-evaluation.js';
import {
  awaitedOperandOptions,
  holdsComputedName,
  isBoundOutsideActivations,
  valueDefinitionOfOccurrence,
  withDecidedJuxtapositions,
} from './utils.js';
import {
  holdsUnreadableSpread,
  withSpreadsWrittenOut,
} from './computed-spread.js';
import {
  nameCallParts,
  readingNames,
  symbolOfNameCall,
} from './computed-name.js';
import {
  namesBoundAroundRequests,
  namesReadBy,
  formulaBinder,
  formulaBody,
  carryParameterFormula,
  parameterFormula,
  requestedParameters,
  isComputedNameCall,
  isFunctionOfCaller,
  bindAndRestore,
  restoreOfNestedFormulas,
  formulaNameRequest,
  formulaOrder,
  formulaReadNames,
  formulaSpecs,
  isParameterRequest,
  holdsFormulaHead,
  infersVariable,
  isSolverHead,
  readsBoundName,
  withValuesInRequests,
  readsFormulaName,
  renameCapturingIndexes,
  callOfFormulaName,
  formulaVariableNames,
  solverDomain,
  spliceNestedFormulas,
  symbolsOf,
  withValuesOfSharedNames,
  variableItems,
  quotationArgument,
  quotationRequests,
} from './quotation.js';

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
/** `Parts`, or the operands on which the operator stays unevaluated, or the call
 * that takes its place and has no value. */
type BoundParts = Requests<
  | readonly Expression[]
  | Expression
  | { unevaluated: readonly Expression[] }
  | { refused: Expression }
>;
type PrepareBounds = (ops: readonly Expression[]) => BoundParts;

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

type Apart = {
  operand: Expression;
  restore: (value: Expression) => Expression;
};

/** The operand `raw` of a request of `call` that is in another operator of the
 * formula, with a temporary name for each of `variables`, the variables of the
 * operators around that one, that has a value in the program. The inner operator reads
 * the variable, not that value. `undefined` when the operand has an effect: a function could store the
 * temporary name. */
function apartFromVariables(
  call: Expression,
  raw: Expression,
  variables: ReadonlySet<string>
): Apart | undefined {
  const ce = call.engine;
  const read = namesReadBy(raw);
  const aliases: Record<string, Expression> = Object.create(null);
  const names: Record<string, Expression> = Object.create(null);
  for (const name of variables) {
    const symbol = ce.symbol(name, { canonical: false });
    if (!read.has(name) || requestOperand(call, symbol).value === undefined)
      continue;
    const alias = ce.temporaryName(name, read);
    aliases[name] = ce.symbol(alias, { autoDeclare: false });
    names[alias] = symbol;
  }
  if (Object.keys(names).length === 0)
    return { operand: raw, restore: (value) => value };
  if (!requestOperand(call, raw).isPure) return undefined;
  return {
    operand: raw.subs(aliases),
    restore: (value) => value.subs(names),
  };
}

/** The value of `symbol`, a name of the formula of `call`, when it is a parameter or a
 * local of the running function. */
function localValue(
  call: Expression,
  symbol: Expression
): Expression | undefined {
  const name = requestOperand(call, symbol);
  if (!isSymbol(name) || isFreeName(name)) return undefined;
  const def = name.valueDefinition;
  if (!def) return undefined;
  return (
    parameterActivationValue(call.engine, name) ??
    (readsActivation({ value: def }) ? name.value : undefined)
  );
}

/**
 * The requests of `body`. With the formula operator `call`, a request whose
 * operand is a `Symbol` call that computes its name gives the symbol, not
 * its value: with `x = 5` and `nm = "x"`, the formula of `D(Symbol(nm)^2, x)`
 * is `x^2`, not 25. `requestComputedNames()` makes such a request for each
 * call of a formula. The request is known by its form, which a copy of the
 * formula keeps (`subs()`, its MathJSON), so an `Evaluate(Symbol(nm))` that
 * the program writes in a formula gives the symbol too.
 *
 * `apart` gives the operand of a request that is in an operator inside the formula of
 * `call` (`apartFromVariables()`), and `undefined` for one that stays in the formula.
 */
function* syntaxRequests(
  body: Expression,
  mode: 'construct' | 'store',
  call?: Expression,
  parameters?: Map<Expression, Expression>,
  apart?: ReadonlyMap<Expression, Apart | undefined>
): Requests<Expression> {
  const walk = quotationRequests(body, mode, undefined, call !== undefined);
  let step = walk.next();
  while (!step.done) {
    if (parameters && isParameterRequest(step.value)) {
      // Resolve mathematical names first. They shadow implicit parameter
      // reads, including when an Evaluate request supplies the name.
      parameters.set(step.value, quotationArgument(step.value));
      step = walk.next();
      continue;
    }
    const request = step.value;
    const own = apart?.get(request);
    if (!own && apart?.has(request)) {
      step = walk.next(request);
      continue;
    }
    const raw = own?.operand ?? quotationArgument(request);
    const operand = call ? requestOperand(call, raw) : raw.canonical;
    const parts =
      call && isComputedNameCall(raw) ? nameCallParts(operand) : undefined;
    if (!parts?.length) {
      // A compound request can also compute names, including in a function
      // that it calls. Keep those symbols throughout the request, while
      // ordinary operands still supply their values.
      const value = yield call ? { formula: operand } : operand;
      step = walk.next(own ? own.restore(value) : value);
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

// Splice the value already supplied by the caller. Evaluating it again
// would replace variables inside it with later assignments and could
// repeat effects. An uninitialized name still needs its normal read.
function* storedFormula(
  call: Expression,
  raw: Expression
): Requests<Expression> {
  const name = requestOperand(call, raw);
  if (isSymbol(name) && name.valueDefinition?.holdUntil !== 'N') {
    const stored = name.value;
    if (stored !== undefined && !isFunction(stored, 'Unevaluated'))
      return stored;
  }
  return yield name;
}

/**
 * What `formulaParts()` does with a list that a parameter holds and that does not
 * have the variable. The parameter stays in the formula, so that the list can be
 * paired, element by element, with a list of the caller at the point, at a bound
 * or in the variable. With `insert`, the list is put in the formula.
 */
interface ParameterLists {
  insert: boolean;
  /** Whether a list stayed in its parameter. Set by `formulaParts()`. */
  stays?: () => boolean;
}

/** Prepare the body before the names. Bind once, after all requests have
 * succeeded. A spliced symbol supplies a name without reading its assignment.
 * On the bound call, only the integral's bounds can still require work. */
function* formulaParts(
  ops: readonly Expression[],
  call: Expression | undefined,
  bounds?: PrepareBounds,
  lists: ParameterLists = { insert: false }
): BoundParts {
  const template = call && parameterFormula(call);
  const bind = call && (template?.bind ?? formulaBinder(call));
  if (!call || !bind) return bounds ? yield* bounds(ops) : ops;
  const written = template?.raw ?? ops;
  let around = namesBoundAroundRequests(call.operator, written);
  const isLocal = (symbol: Expression) => !!localValue(call, symbol);
  // The call, which holds the values that the variables have now.
  const refused = () => {
    const formula = withValuesInRequests(written[0], around, isLocal);
    if (formula === written[0]) return { refused: call };
    const operands = [formula, ...written.slice(1)];
    if (!template)
      return {
        refused: deferFormula(
          call.engine._fn(call.operator, operands, { scope: call.localScope }),
          bind
        ),
      };
    const result = bind(operands);
    if (requestedParameters(operands).size > 0)
      carryParameterFormula(call, result, operands);
    return { refused: result };
  };
  if (readsBoundName(around, isLocal)) return refused();
  const paired = new Set<Expression>();
  const valueOfParameter = (symbol: Expression) => {
    const name = requestOperand(call, symbol);
    return isSymbol(name) && name.valueDefinition
      ? parameterActivationValue(call.engine, name)
      : undefined;
  };
  // The value of a parameter or of a variable that a symbol of the formula
  // names, except a function, which the formula calls by its name, and a list,
  // which stays paired with a list value of the variable.
  const valueOfName = (symbol: Expression & { symbol: string }) => {
    if (isFreeName(symbol)) return undefined;
    const name = requestOperand(call, symbol);
    const def = isSymbol(name) ? name.valueDefinition : undefined;
    if (!def || def.isConstant || def.holdUntil === 'N') return undefined;
    const value = name.value;
    return value === undefined ||
      isFunction(value, 'Unevaluated') ||
      (value.isCollection && !isString(value)) ||
      value.type.matches('function')
      ? undefined
      : value;
  };
  // The operands `operands`, with another name for each index of the formula
  // that would capture a name of the value of a parameter. A name of the formula
  // that is its variable is not the parameter.
  const withFreeIndexes = (
    operands: readonly Expression[],
    valueOf = valueOfParameter
  ): readonly Expression[] | undefined => {
    const variables = formulaReadNames(call.operator, operands);
    const opened = renameCapturingIndexes(call.operator, operands, (symbol) =>
      isSymbol(symbol) && variables.has(symbol.symbol)
        ? undefined
        : valueOf(symbol)
    );
    if (opened === undefined) return undefined;
    return opened === operands[0] ? operands : [opened, ...operands.slice(1)];
  };
  // A written `evaluate` runs before the formula, so the names of its value need
  // free indexes before that.
  let free = written;
  if (around.size > 0) {
    const opened = withFreeIndexes(written, (symbol) =>
      localValue(call, symbol)
    );
    if (!opened) return refused();
    free = opened;
    if (free !== written)
      around = namesBoundAroundRequests(call.operator, free);
  }
  const apart = new Map<Expression, Apart | undefined>();
  for (const [request, { variables }] of around) {
    if (variables.size === 0) continue;
    const raw = quotationArgument(request as FormulaCall & FunctionInterface);
    apart.set(request, apartFromVariables(call, raw, variables));
  }
  if (template) {
    const variables = formulaReadNames(call.operator, template.raw);
    const insertLists =
      lists.insert || infersVariable(call.operator, template.raw);
    const nestedLists = () =>
      spliceNestedFormulas(
        call.operator,
        template.raw,
        (symbol) => {
          const value = valueOfParameter(symbol);
          return value?.isCollection ? value : undefined;
        },
        true
      ) !== template.raw[0];
    let insert = insertLists && nestedLists();
    for (const symbol of template.symbols) {
      const arg = requestOperand(call, symbol);
      const value = arg.value;
      if (!value || isFunction(value, 'Function')) continue;
      if (isFunctionOfCaller(value, variables)) continue;
      // Insert even scalar coefficients before a surrounding Hold can
      // capture the result. A list independent of the variable stays
      // paired with the point by the canonical evaluation path
      // (`ParameterLists`).
      if (
        ((isFunction(value, 'List') && !insertLists) ||
          (arg.valueDefinition &&
            isEnclosingCoefficient(arg.valueDefinition))) &&
        ![...variables].some((v) => value.has(v))
      )
        paired.add(symbol);
      else insert = true;
    }
    if (!insertLists)
      lists.stays = () =>
        [...paired].some((symbol) =>
          isFunction(requestOperand(call, symbol).value, 'List')
        ) || nestedLists();
    // An operator below the formula puts the value in its own formula, below the
    // index too, so a new name for an index is a change also when no value is
    // put in here.
    insert ||=
      free !== template.raw ||
      withFreeIndexes(template.raw) !== template.raw ||
      spliceNestedFormulas(call.operator, template.raw, valueOfParameter) !==
        template.raw[0];
    if (!insert) return bounds ? yield* bounds(ops) : ops;
  }
  // The formula as written, before an index gets another name.
  const formula = written[0];
  ops = free;
  const args = [...ops];
  // A formula reads a name only at the written root. An inserted name
  // and a compound that simplifies to a name are already formulas.
  const solver = isSolverHead(call.operator);
  const named = readsFormulaName(call.operator, ops);
  const parameters = new Map<Expression, Expression>();
  if (!named) {
    args[0] = yield* syntaxRequests(
      ops[0],
      'construct',
      call,
      parameters,
      apart
    );
  }
  const finish = function* (): Requests<Expression> {
    const names = formulaReadNames(call.operator, args);
    if (!named) args[0] = withFreeIndexes(args)?.[0] ?? args[0];
    if (named && isSymbol(ops[0]) && !names.has(ops[0].symbol)) {
      const value = yield* storedFormula(call, ops[0]);
      // A list coefficient is paired with list arguments at the point
      // of an antiderivative. Keep its binding for that pairing.
      if (!(
        call.operator === 'Integrate' &&
        names.size &&
        isFunction(value, 'List') &&
        ![...names].some((n) => value.has(n)) &&
        parameterActivationValue(call.engine, ops[0]) === value
      ))
        // The call by name keeps the names of the function apart from the
        // variables (`apartFromCallees()`).
        // A function with its two bounds has no written variable
        // (`withFunctionBounds()`).
        args[0] =
          (value.type.matches('function') &&
          !(
            call.operator === 'Integrate' &&
            withFunctionBounds([value, ...args.slice(1)]).length < args.length
          )
            ? callOfFormulaName(call.operator, args)
            : undefined) ?? value;
    }
    if (parameters.size) {
      for (const [request, symbol] of parameters) {
        if (paired.has(symbol))
          parameters.set(request, requestOperand(call, symbol));
        else if (isSymbol(symbol) && names.has(symbol.symbol))
          parameters.set(
            request,
            symbol.engine.symbol(symbol.symbol, { canonical: false })
          );
        else {
          const value = yield* storedFormula(call, symbol);
          parameters.set(
            request,
            isFunctionOfCaller(value, names)
              ? requestOperand(call, symbol)
              : value
          );
        }
      }
      args[0] = quotationRequests(
        args[0],
        'construct',
        (request) => parameters.get(request) ?? request,
        true
      ).next().value as Expression;
    }
    args[0] = spliceNestedFormulas(
      call.operator,
      args,
      valueOfParameter,
      lists.insert || infersVariable(call.operator, args)
    );
    const isChanged = args[0] !== formula;
    if (isChanged)
      args[0] = withValuesOfSharedNames(call.operator, args, valueOfName);
    const bindArgs = isChanged
      ? bindAndRestore(bind, restoreOfNestedFormulas(formula))
      : bind;
    // The variable was explicit before insertion. A stored list or
    // tuple need not mention it, so the positional Limit overload could
    // otherwise reinterpret the variable as the point.
    if (
      named &&
      call.operator === 'Limit' &&
      isSymbol(args[1]) &&
      names.has(args[1].symbol) &&
      !isFunction(args[0], 'Function')
    ) {
      const fn = call.engine.function('Function', [args[0], args[1]], {
        form: 'raw',
      });
      return bindArgs([fn, ...args.slice(2)]);
    }
    return bindArgs(args);
  };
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
    return yield* finish();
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
  return yield* finish();
}

/** Bind a pending integral for the Leibniz rule, without evaluating it
 * or dropping the enclosing derivative's variable shield. */
export function bindNestedIntegral(
  call: Expression & { ops: readonly Expression[] }
): Expression {
  if (!formulaBinder(call) && !parameterFormula(call)) return call;
  const engine = call.engine;
  const result = prepare(formulaParts(call.ops, call), {
    engine,
    effects: engine._evaluationEffects ?? engine.effects,
  });
  if ('error' in result) return result.error;
  return 'engine' in result.value ? result.value : call;
}

/** The formula operator `expression`, left unevaluated on its prepared
 * operands `args`, or `undefined` when they are its operands `ops`. */
function unevaluatedOn(
  args: readonly Expression[],
  ops: readonly Expression[],
  expression: Expression | undefined
): Expression | undefined {
  if (
    expression === undefined ||
    (args.length === ops.length && args.every((arg, i) => arg === ops[i]))
  )
    return undefined;
  return expression.engine._fn(expression.operator, [...args], {
    scope: expression.localScope,
  });
}

/**
 * The value of the formula operator `expression` when the formula of its
 * prepared operands `args` holds a `Symbol` call that computes its name
 * (`holdsComputedName()`): the operator stays unevaluated, on the prepared
 * operands when they differ from `ops` (`kept()`), so that a bound or a point
 * with an effect is not evaluated again. `null` when the formula holds no such call.
 */
function opaqueFormula(
  args: readonly Expression[],
  ops: readonly Expression[],
  expression: Expression | undefined,
  kept: (
    args: readonly Expression[],
    expression: Expression | undefined
  ) => readonly Expression[]
): Expression | undefined | null {
  const head = expression?.operator ?? '';
  if (
    args[0] === undefined ||
    !holdsComputedName(args[0], formulaVariableNames(head, args))
  )
    return null;
  return unevaluatedOn(kept(args, expression), ops, expression);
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

/**
 * The value of the formula operator `expression` when its formula, in the
 * prepared operands `args`, has a call with a spread argument that is not a
 * literal (`f(...take([x, y], 2))`): the operator on the formula with the
 * arguments written out, still to be evaluated, or `null` when nothing can be
 * written out and the operator reads the formula as it is.
 *
 * `Integrate` and `Series` read the arguments of a call by position, so they
 * stay unevaluated when a spread that they cannot read is left. A
 * quadrature evaluates the call at each point, and needs no arguments written
 * out. `D` declines in its own rules, and the other operators evaluate the
 * call at a point.
 */
function spreadFormula(
  args: readonly Expression[],
  expression: Expression | undefined,
  numericApproximation: boolean | undefined
): { evaluate: Expression } | { unevaluated: true } | null {
  if (expression === undefined || !args[0]?.has('Spread')) return null;
  const head = expression.operator;
  const written = formulaReadNames(head, args);
  const variables = written.size > 0 ? written : new Set(args[0].unknowns);
  const formula = withSpreadsWrittenOut(args[0], variables);
  if (formula !== args[0])
    return {
      evaluate: expression.engine._fn(head, [formula, ...args.slice(1)], {
        scope: expression.localScope,
      }),
    };
  const quadrature =
    numericApproximation && args.slice(1).some((x) => isFunction(x, 'Limits'));
  return (head === 'Series' || (head === 'Integrate' && !quadrature)) &&
    holdsUnreadableSpread(formula, variables)
    ? { unevaluated: true }
    : null;
}

/** Whether the value `value` of the formula operator `call` shows that it has
 * elements: it is a collection, or it reads a list, written or held by a name. A
 * name of the caller is not the parameter or the local with its spelling. */
function showsList(call: Expression, value: Expression): boolean {
  if (value.isCollection || value.has('List')) return true;
  const names = new Set(value.symbols);
  return [...symbolsOf(value)].some((symbol) => {
    if (!names.has(symbol.symbol)) return false;
    const held = isBoundOutsideActivations(symbol)
      ? valueDefinitionOfOccurrence(symbol)?.value
      : requestOperand(
          call,
          call.engine.symbol(symbol.symbol, { canonical: false })
        ).value;
    return held?.isCollection === true;
  });
}

/** The positions of the operands of `node` that are its elements, for a list or a
 * tuple, or its branches, for a condition. `undefined` for another node. */
function partPositions(node: Expression): readonly number[] | undefined {
  if (!isFunction(node)) return undefined;
  const positions = [...node.ops.keys()];
  switch (node.operator) {
    case 'List':
    case 'Tuple':
      return positions;
    case 'If':
      return positions.slice(1);
    case 'Which':
      return positions.filter((i) => i % 2 === 1);
    default:
      return undefined;
  }
}

/** The elements or the branches of the formula `written`, which is not canonical:
 * a branch can be a block with one statement. */
function writtenParts(written: Expression): readonly Expression[] | undefined {
  const node = singleStatement(written);
  return partPositions(node)?.map((i) => (node as FormulaCall).ops[i]);
}

type FormulaCall = Expression & { ops: readonly Expression[] };

function singleStatement(node: Expression): Expression {
  while (isFunction(node, 'Block') && node.nops === 1) node = node.op1;
  return node;
}

/** How the formula of a calculus operator reads the lists of its parameters. */
interface ListReads {
  /** The formula as written. */
  formula: Expression;
  /** Whether the formula or its point can read a list that is not put in the
   * formula, for example in the variable. Element `i` of the value then reads
   * element `i` of each list, and the value with a list in the formula can pair
   * them in another way. */
  pairs: boolean;
  /** Whether a written list, tuple or condition has one of the lists in an
   * element or in a branch. The value then can show a list and have a part that
   * lost one: the derivative of `[p, j]` in `j` is `[0, 1]`. */
  inPart: boolean;
}

/** `ListReads` of the formula operator `call`, or `undefined` when no parameter in
 * its formula holds a list. */
function listReads(call: Expression): ListReads | undefined {
  const raw = parameterFormula(call)?.raw;
  if (!raw) return undefined;
  const held = new Map<string, boolean>();
  const holdsList = (symbol: Expression & { symbol: string }): boolean => {
    let result = held.get(symbol.symbol);
    if (result === undefined) {
      result = requestOperand(call, symbol).value?.isCollection === true;
      held.set(symbol.symbol, result);
    }
    return result;
  };
  const listNames = (x: Expression) =>
    [...symbolsOf(x)].filter(holdsList).map((symbol) => symbol.symbol);
  const formula = formulaBody(call.operator, raw);
  const variables = formulaReadNames(call.operator, raw);
  const names = new Set(listNames(formula));
  const isParameter = (name: string) => {
    const symbol = requestOperand(
      call,
      call.engine.symbol(name, { canonical: false })
    );
    return (
      isSymbol(symbol) &&
      parameterActivationValue(call.engine, symbol) !== undefined
    );
  };
  // With two lists, one can be in the point of an operator below the formula.
  const pairs =
    (names.size > 1 &&
      (holdsFormulaHead(formula) || ![...names].every(isParameter))) ||
    [...variables].some((name) => names.has(name)) ||
    raw.slice(1).some((spec) => listNames(spec).length > 0);
  for (const name of variables) names.delete(name);
  if (names.size === 0) return undefined;
  const partReadsList = (node: Expression): boolean =>
    writtenParts(node)?.some((part) =>
      listNames(part).some((name) => names.has(name))
    ) === true;
  return {
    formula,
    pairs,
    inPart: pairs ? partReadsList(formula) : someNode(formula, partReadsList),
  };
}

/** Whether `test` holds for a node of `formula`, also in the formulas as written
 * of the calculus operators below it. An explicit stack handles a very deep
 * operand. */
function someNode(
  formula: Expression,
  test: (node: Expression) => boolean
): boolean {
  const seen = new Set<Expression>();
  const pending = [formula];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (!isFunction(node) || seen.has(node)) continue;
    if (node._numericStore !== undefined) continue;
    if (test(node)) return true;
    seen.add(node);
    pending.push(...node.ops, ...(parameterFormula(node)?.raw ?? []));
  }
  return false;
}

/**
 * How the formula operator `call`, whose value is `value`, reads the lists of its
 * parameters, when it must be evaluated again with these lists in the formula
 * (`ParameterLists`), or `undefined`. The derivative of `p + j` in `j` is 1 with
 * the parameter `p`, which does not show the elements of the list that `p` holds.
 * The bounds and the points run again too, also those of an operator in the
 * formula, so the call must have no effect. A call of a function that has no
 * definition stays as it is, so it has none (`repeatsWithoutEffect()`).
 */
function lostLists(
  call: Expression | undefined,
  value: Expression | undefined,
  lists: ParameterLists
): ListReads | undefined {
  if (
    call === undefined ||
    !isFunction(call) ||
    value === undefined ||
    lists.stays === undefined ||
    isFunction(value, 'Error') ||
    !lists.stays()
  )
    return undefined;
  const reads = listReads(call);
  if (!reads) return undefined;
  const shows = showsList(call, value);
  if (shows && !reads.inPart) return undefined;
  // `isPure` does not read what a function of the caller does. It is enough only
  // where the first value has no list at all.
  return (!shows && call.ops.every((op) => op.isPure)) ||
    repeatsWithoutEffect(call.ops, new Set())
    ? reads
    : undefined;
}

/**
 * The value of the formula operator `call` from `value`, computed with the lists
 * in their parameters, and `inserted`, computed with the lists in the formula.
 *
 * It is `value` where that shows a list, and where `inserted` is not computed: the
 * limit of `p[1]/j` can have a value with the parameter `p` and stay unevaluated
 * with the written list. Elsewhere it is `inserted`, also for a number, which can
 * come from a list: `norm(D(p + t, t))`. The elements of a list or a tuple, and the
 * branches of a condition, are chosen one by one: in `D([p, abs(p - j)], j)`, only
 * the first element needs the list. When the formula pairs its lists
 * (`ListReads.pairs`), only the elements and the branches that it writes are
 * chosen, because the other lists in `value` are the pairs, and a number is not
 * replaced by another one.
 */
function valueWithLists(
  call: Expression,
  value: Expression,
  inserted: Expression | undefined,
  { formula, pairs }: ListReads
): Expression {
  if (inserted === undefined || isFunction(inserted, 'Error')) return value;
  const choose = (
    kept: Expression,
    put: Expression,
    written: Expression | undefined
  ): Expression => {
    if (
      !showsList(call, kept) &&
      (holdsFormulaHead(kept) || !holdsFormulaHead(put))
    )
      return kept === value || showsList(call, put) || (!pairs && !put.isNaN)
        ? put
        : kept;
    const positions = partPositions(kept);
    const parts = written && writtenParts(written);
    if (
      !positions ||
      !isFunction(kept) ||
      !isFunction(put, kept.operator) ||
      put.nops !== kept.nops ||
      (pairs && parts?.length !== positions.length)
    )
      return kept;
    const ops = [...kept.ops];
    positions.forEach((position, i) => {
      ops[position] = choose(kept.ops[position], put.ops[position], parts?.[i]);
    });
    return ops.every((op, i) => op === kept.ops[i])
      ? kept
      : kept.engine._fn(kept.operator, ops);
  };
  return choose(value, inserted, formula);
}

/**
 * Run `run` in the scope around the frame of the formula operator
 * `options.expression`, whose handler is running.
 *
 * The handler evaluates the operator again on a rewritten formula, and that
 * evaluation pushes a frame of the same scope. Below the frame of the handler,
 * the value of a `D` would be bound again to the variable of that frame, not to
 * the name around the operator: the `t` of `8t`, the value of
 * `D(t^2 * Max(...xs), t)`, would not be the parameter of
 * `t => D(t^2 * Max(...xs), t)`, and would not get its value.
 */
export function aroundFrame<T>(
  options: EvaluateHandlerOptions,
  run: () => T
): T {
  // An operator with no scope of its own has no frame.
  if (options.expression?.localScope === undefined) return run();
  const ce = options.engine;
  let frame = ce.context.lexicalScope;
  // The handler of a shadowed library operator runs in a scope that lends its
  // definition, on top of the frame.
  while (isBorrowedBindingScope(frame) && frame.parent) frame = frame.parent;
  return ce._inScope(frame.parent ?? undefined, run);
}

/** The options of an asynchronous evaluation in the scope of `aroundFrame()`.
 * Must be called in the context of the handler. */
function optionsAroundFrame(options: EvaluateHandlerOptions) {
  return awaitedOperandOptions(options, {
    _contextStack: aroundFrame(options, () =>
      copyContextStack(options.engine._evalContextStack)
    ),
  });
}

export function formulaEvaluation(
  evaluate: NonNullable<EvaluateHandlerOptions['inherited']>,
  bounds?: PrepareBounds,
  policy?: {
    exactInputs?: boolean;
    /** The operands of the operator when it is left unevaluated on the prepared
     * operands `args`. */
    unevaluatedOperands?: (
      args: readonly Expression[],
      expression: Expression | undefined
    ) => readonly Expression[];
  }
) {
  // A limit at an algebraic pole needs the exact point even under N().
  const inputs = (options: EvaluateHandlerOptions) =>
    policy?.exactInputs ? exactly(options) : options;
  const kept = (
    args: readonly Expression[],
    expression: Expression | undefined
  ) => policy?.unevaluatedOperands?.(args, expression) ?? args;
  const run = {
    evaluate: (
      ops: readonly Expression[],
      options: EvaluateHandlerOptions,
      lists: ParameterLists
    ): Expression | undefined =>
      inFormulaCaller(() => {
        const parts = formulaParts(ops, options.expression, bounds, lists);
        const result = prepare(parts, inputs(options));
        if ('error' in result) return result.error;
        const args = result.value;
        if ('refused' in args)
          return args.refused === options.expression ? undefined : args.refused;
        if ('unevaluated' in args)
          return unevaluatedOn(args.unevaluated, ops, options.expression);
        if ('engine' in args) {
          // A template already has a binder. Evaluate the prepared call
          // outside that binder so its point reads the caller's argument.
          if (options.expression && parameterFormula(options.expression))
            return options.engine._inScope(
              args.localScope?.parent ?? undefined,
              () => args.evaluate(options)
            );
          return args.evaluate(options);
        }
        const decided = decidedFormula(args, options.expression);
        if (decided !== undefined)
          return aroundFrame(options, () => decided.evaluate(options));
        const spread = spreadFormula(
          args,
          options.expression,
          options.numericApproximation
        );
        if (spread)
          return 'evaluate' in spread
            ? aroundFrame(options, () => spread.evaluate.evaluate(options))
            : unevaluatedOn(
                kept(args, options.expression),
                ops,
                options.expression
              );
        const opaque = opaqueFormula(args, ops, options.expression, kept);
        return opaque !== null ? opaque : evaluate(args, options);
      }),
    evaluateAsync: (
      ops: readonly Expression[],
      options: EvaluateHandlerOptions,
      lists: ParameterLists
    ): Promise<Expression | undefined> =>
      inFormulaCaller(async () => {
        const context = <T>(f: () => T) =>
          options.engine.withEvaluationContext(options, f);
        const parts = formulaParts(ops, options.expression, bounds, lists);
        const result = await prepareAsync(parts, inputs(options));
        if ('error' in result) return result.error;
        const args = result.value;
        if ('refused' in args)
          return args.refused === options.expression ? undefined : args.refused;
        if ('unevaluated' in args) {
          const { unevaluated } = args;
          return context(() =>
            unevaluatedOn(unevaluated, ops, options.expression)
          );
        }
        if ('engine' in args) {
          const input = awaitedOperandOptions(options);
          if (options.expression && parameterFormula(options.expression))
            input._contextStack = context(() =>
              options.engine._inScope(
                args.localScope?.parent ?? undefined,
                () => copyContextStack(options.engine._evalContextStack)
              )
            );
          return args.evaluateAsync(input);
        }
        const decided = context(() => decidedFormula(args, options.expression));
        if (decided !== undefined)
          return context(() =>
            decided.evaluateAsync(optionsAroundFrame(options))
          );
        const spread = context(() =>
          spreadFormula(args, options.expression, options.numericApproximation)
        );
        if (spread)
          return context(() =>
            'evaluate' in spread
              ? spread.evaluate.evaluateAsync(optionsAroundFrame(options))
              : unevaluatedOn(
                  kept(args, options.expression),
                  ops,
                  options.expression
                )
          );
        return context(() => {
          const opaque = opaqueFormula(args, ops, options.expression, kept);
          return opaque !== null ? opaque : evaluate(args, options);
        });
      }),
  };
  return {
    evaluate: (ops: readonly Expression[], options: EvaluateHandlerOptions) => {
      const lists: ParameterLists = { insert: false };
      const value = run.evaluate(ops, options, lists);
      const reads = lostLists(options.expression, value, lists);
      if (!reads) return value;
      return valueWithLists(
        options.expression!,
        value!,
        run.evaluate(ops, options, { insert: true }),
        reads
      );
    },
    evaluateAsync: async (
      ops: readonly Expression[],
      options: EvaluateHandlerOptions
    ) => {
      const context = <T>(f: () => T) =>
        options.engine.withEvaluationContext(options, f);
      const lists: ParameterLists = { insert: false };
      const value = await run.evaluateAsync(ops, options, lists);
      const reads = context(() => lostLists(options.expression, value, lists));
      if (!reads) return value;
      const inserted = await context(() =>
        run.evaluateAsync(ops, options, { insert: true })
      );
      return context(() =>
        valueWithLists(options.expression!, value!, inserted, reads)
      );
    },
  };
}
