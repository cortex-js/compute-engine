/**
 * The operators that expect a function, on a formula and the name of its
 * variable: `D(e, x)`, `Integrate(e, (x, a, b))`, `Limit(e, x, a)`,
 * `Series(e, x, a)`, `Solve(e, x)`, `NSolve(e, x)`, `JacobianMatrix(e, [x, y])`
 * (`docs/SCOPING-MODEL.md`, "Operators that expect a function").
 *
 * The formula is evaluated with no value for `x`. Every `x` in it, and in the
 * formulas that it reads, is the variable; a function that it calls runs as
 * usual. The orders, bounds and points are ordinary arguments. The code of the
 * operator then runs on the evaluated formula, and a result that is a formula in
 * `x` is taken at the value of `x`.
 */
import { withSmallOpenValues } from './open-values.js';
import { flatLimitsSpan } from './binding-sites.js';
import type {
  Expression,
  FunctionInterface,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';
import type { EvaluateHandlerOptions } from '../types-definitions.js';
import { isWalkableFiniteCollection } from '../collection-utils.js';
import {
  savedVariable,
  scopeActivationTemplate,
  scopeAroundWritten,
} from './ambient-chain.js';
import { runningVariable } from './hidden-values.js';
import {
  isLongList,
  MAX_WRITTEN_ELEMENTS,
  withHeldValues,
  withOperands,
} from './held-values.js';
import { readingNames } from './computed-name.js';
import { copyContextStack, nameReadingStack } from './evaluation-epoch.js';
import { functionWithVariable, isFunctionForm } from './function-form.js';
import { lazyViewActivationOf } from './lazy-view-activation.js';
import { functionLiteralParameterName } from './function-literal.js';
import { variableNames } from './operand-evaluation.js';
import { formulaSpecs, isSolverHead } from './quotation.js';
import {
  isBinderVariable,
  isBorrowedBindingScope,
  withCallableBinding,
} from './binders.js';
import { isValueDef } from './definition-guards.js';
import {
  CLAUSES,
  bodyOf,
  isRequest,
  variableNamesOf,
  variableParts,
} from './named-variable.js';
import { isFunction, isNumber, isString, isSymbol } from './type-guards.js';
import {
  awaitedOperandOptions,
  userFunctionLiteral,
  withValueShield,
} from './utils.js';

type Operands = ReadonlyArray<Expression>;
type Handler = (
  ops: Operands,
  options: EvaluateHandlerOptions
) => Expression | undefined;
type Handlers = {
  evaluate: Handler;
  evaluateAsync: (
    ops: Operands,
    options: EvaluateHandlerOptions
  ) => Promise<Expression | undefined>;
};

/** The operators whose value is a formula in the variable. */
const GIVES_FORMULA: ReadonlySet<string> = new Set([
  'D',
  'Integrate',
  'JacobianMatrix',
  'Series',
]);

/** Calls of an operator on an evaluated formula: its own code runs on them. */
const evaluated = new WeakSet<object>();

/** The calls that have no other form, while the operator around them is evaluated: the
 * integral in the formula of an integral is one again each time that its code reads the
 * formula. */
let unresolved: Set<string> | undefined;

/** Whether the current integral was declined because of a pole that the ranges of the
 * integrals around it do not exclude: with other ranges, the call is tried again. */
let declinedInRanges = false;
/** Record that the integral that is evaluated is declined for the `enclosingRanges`. */
export function declineInRanges(): undefined {
  declinedInRanges = true;
}
// The ranges are in `library/calculus-formulas.ts`, a layer above this one.
let enclosingRanges: (ce: ComputeEngine) => ReadonlyArray<{
  name: string;
  lower: Expression;
  upper: Expression;
}> = () => [];
/** @internal */
export function _setEnclosingRanges(fn: typeof enclosingRanges): void {
  enclosingRanges = fn;
}
/** The key of a call that is declined in the `enclosingRanges`. */
const keyInRanges = (e: Expression): string =>
  `${callKey(e)} in ${enclosingRanges(e.engine)
    .map((x) => `${x.name}:${callKey(x.lower)}:${callKey(x.upper)}`)
    .join()}`;

/** `e` as text, with the operands of a commutative operator sorted: their order can
 * change with the name of a variable. */
const callKey = (e: Expression): string => {
  if (!isFunction(e)) return isSymbol(e) ? e.symbol : JSON.stringify(e.json);
  const keys = e.ops.map(callKey);
  if (e.operatorDefinition?.commutative) keys.sort();
  return `${e.operator}(${keys.join()})`;
};

// The test is in `symbolic/derivative.ts`, a layer above this one.
let callsRecursiveFunction: (e: Expression) => boolean = () => false;
/** @internal */
export function _setCallsRecursiveFunction(
  fn: (e: Expression) => boolean
): void {
  callsRecursiveFunction = fn;
}

// The test is in `library/parameter-lists.ts`, a layer above this one.
let readsListWhole: (
  e: Expression,
  names: ReadonlySet<string>
) => boolean = () => false;
/** @internal */
export function _setReadsListWhole(fn: typeof readsListWhole): void {
  readsListWhole = fn;
}

/** The last call that an operator was evaluated with (`evaluated`). The next evaluation
 * uses it again when its formula is the same: a derivative is recorded for its node. */
const lastCalls = new WeakMap<object, Expression>();

/** Whether `a` and `b` are the same expression in the same names, except `variables`. */
function isSameCall(
  a: Expression,
  b: Expression,
  variables: ReadonlyArray<string>
): boolean {
  if (a === b) return true;
  if (isSymbol(a))
    return (
      isSymbol(b, a.symbol) &&
      (variables.includes(a.symbol) || a.valueDefinition === b.valueDefinition)
    );
  if (!isFunction(a)) return !isFunction(b) && a.isSame(b);
  return (
    isFunction(b, a.operator) &&
    a.nops === b.nops &&
    a.ops.every((x, i) => isSameCall(x, b.ops[i], variables))
  );
}

/** An ordinary argument, to evaluate in the scope around the operator. When it
 * gives a name (`isName`), `symbol(nm)` in it is a symbol, and not its value. A call in
 * the evaluated formula that has a value only in an asynchronous evaluation
 * (`isAwaited`) stays as it is in a synchronous one. */
type Argument = {
  argument: Expression;
  isName?: boolean;
  isAwaited?: boolean;
};
/** The scope around an operator: `outside` runs its argument there, and
 * `symbolOf` gives a symbol of that scope, when it is called there. `variableOf` gives
 * the variable of the operator, until `end` runs. */
type Around = {
  outside: <T>(run: () => T) => T;
  symbolOf: (name: string) => Expression;
  variableOf: (name: string) => Expression;
  end: () => void;
};
type Steps = Generator<Argument, Expression | undefined, Expression>;

const isError = (x: Expression): boolean => isFunction(x, 'Error');

/** The calls in `e` of an operator that has only an asynchronous handler. */
function awaitedCalls(e: Expression): Expression[] {
  if (!isFunction(e) || e.operator === 'Function') return [];
  const def = e.operatorDefinition;
  return def?.evaluateAsync && !def.evaluate
    ? [e]
    : e.ops.flatMap(awaitedCalls);
}

/** The evaluated formula `formula` with the value of each of its `awaitedCalls()`,
 * evaluated again by `evaluate`. */
function* withAwaitedCalls(
  formula: Expression,
  evaluate: (formula: Expression) => Expression
): Steps {
  // A call that a value holds is a result: it is not evaluated again.
  const results: Expression[] = [];
  for (;;) {
    const values = new Map<Expression, Expression>();
    for (const call of awaitedCalls(formula)) {
      if (results.some((x) => x.isSame(call))) continue;
      values.set(call, yield { argument: call, isAwaited: true });
    }
    if (values.size === 0) return formula;
    for (const value of values.values()) results.push(...awaitedCalls(value));
    const replaced = (e: Expression): Expression => {
      const value = values.get(e);
      if (value) return value;
      if (!isFunction(e) || e.operator === 'Function') return e;
      return withOperands(e, replaced);
    };
    formula = evaluate(replaced(formula));
  }
}

/** The operands `ops` with the value of each request for a variable in place. */
function* withComputedNames(
  head: string,
  ops: Operands
): Generator<Argument, Expression[] | Expression, Expression> {
  const result = [...ops];
  const nameOf = function* (
    x: Expression
  ): Generator<Argument, readonly Expression[] | Expression, Expression> {
    const isSpread = isFunction(x, 'Spread');
    if (!isSpread && !isRequest(x)) return [x];
    // `releaseHold(q)` gives the name that `q` holds, and not its value.
    const isHeld = isFunction(x, 'ReleaseHold');
    const argument = isSpread || isHeld ? x.op1 : x;
    let value = yield { argument, isName: true };
    if (isHeld && isFunction(value, 'Hold')) value = value.op1;
    const names = variableNames(value, isSpread);
    return 'error' in names ? names.error : names.variables;
  };
  const from =
    head === 'Limit' && isFunction(ops[0], 'Function') ? ops.length : 1;
  const to = head === 'Limit' || head === 'Series' ? 2 : ops.length;
  const specs: Expression[] = [];
  for (let i = from; i < Math.min(to, ops.length); i++) {
    const spec = ops[i];
    const isList = isFunction(spec, 'List') && head !== 'D';
    const items = isList ? spec.ops : [spec];
    const found: Expression[] = [];
    for (const item of items) {
      const hasParts =
        isFunction(item) &&
        (CLAUSES.has(item.operator) ||
          ['Element', 'To', 'List'].includes(item.operator));
      const names = yield* nameOf(hasParts ? item.op1 : item);
      if (!Array.isArray(names)) return names as Expression;
      if (!hasParts) found.push(...names);
      else
        found.push(
          names[0] === item.op1
            ? item
            : item.engine._fn(item.operator, [names[0], ...item.ops.slice(1)], {
                canonical: false,
              })
        );
    }
    // The columns of a Jacobian are a list, also when one request gives them.
    if (isList || (head === 'JacobianMatrix' && isRequest(spec)))
      specs.push(spec.engine._fn('List', found, { canonical: false }));
    else specs.push(...found);
  }
  if (from < ops.length)
    result.splice(from, Math.min(to, ops.length) - from, ...specs);
  return head === 'Integrate' ? withClauses(result) : result;
}

/** The operands of `Integrate` with each `x, a, b` in one clause. The variable was a
 * request, and the canonical form did not tell it from a bound. */
function withClauses(ops: Operands): Expression[] {
  const result = ops.slice(0, 1);
  const specs = ops.slice(1);
  for (let i = 0; i < specs.length;) {
    const span = isSymbol(specs[i]) ? flatLimitsSpan(specs, i) : 1;
    const clause = specs.slice(i, i + span);
    result.push(
      span === 3
        ? specs[i].engine._fn('Tuple', clause, { canonical: false })
        : specs[i]
    );
    i += span === 3 ? 3 : 1;
  }
  return result;
}

/** The variable `name` of an operator while its formula is evaluated.
 *
 * `symbol` is a free name of a scope that is empty and has no parent, so it has no
 * value, no declared type and no assumptions, wherever it is read: a function that the
 * formula calls with it reads the `x` of the program by the same name. When the
 * operator ends, `join()` gives that scope its parent, and a symbol that an effect of
 * the formula stored (`c = 5*x`) is the `x` of the program again. */
function detachedVariable(
  ce: ComputeEngine,
  name: string
): { symbol: Expression; join: () => void } {
  const scope: Scope = { parent: null, bindings: new Map() };
  const symbol = ce._moduleSymbol(name, scope);
  // An operator in the formula of another one that names the same variable.
  const outer = runningVariable(ce, name, ce.symbol(name).valueDefinition);
  const parent =
    (outer as { _homeScope?: Scope } | undefined)?._homeScope ??
    ce.context.lexicalScope;
  return { symbol, join: () => void (scope.parent = parent) };
}

/** `withNames()` on the formula of the operator `head`. Each equation of a solver is on
 * its own: a `Set` with a domain, `{i^2 = 4, i in 1..5}`, reads as a set-builder, which
 * binds the name. */
function formulaWithNames(
  head: string,
  e: Expression,
  names: ReadonlyMap<string, Expression>
): Expression {
  return isSolverHead(head) && isFunction(e, 'Set')
    ? e.engine._fn(
        'Set',
        e.ops.map((x) => withNames(x, names).canonical)
      )
    : withNames(e, names);
}

/** `e` evaluated with the variables `names` standing for `symbols`. A literal in the
 * formula (`map(t => t*x, L)`) reads the variable, and a function that it calls reads
 * the `x` of the program. An equation stays an equation: `x = x` is one, and not
 * `True`. */
function evaluateFormula(
  ce: ComputeEngine,
  head: string,
  e: Expression,
  variables: ReadonlyMap<string, Expression>,
  hidden: ReadonlyArray<object>
): Expression {
  const isSolver = isSolverHead(head);
  const valueOf = (x: Expression): Expression => {
    if (isSolver && isFunction(x)) {
      if (['List', 'Set', 'Equal'].includes(x.operator)) {
        const values = x.ops.map(valueOf);
        return values.find(isError) ?? ce._fn(x.operator, values);
      }
    }
    const value = x.evaluate().canonical;
    // The value of `x = x` in a variable is `True`: an equation again.
    if (isSolver && (isSymbol(value, 'True') || isSymbol(value, 'False')))
      return ce._fn('Equal', [
        ce.Zero,
        value.symbol === 'True' ? ce.Zero : ce.One,
      ]);
    return value;
  };
  return withValueShield(
    ce,
    [...variables.keys()],
    () => {
      let value = valueOf(formulaWithNames(head, e, variables).canonical);
      const written = withHeldValues(value, variables);
      if (written !== value) value = valueOf(written);
      // A range is not a list of equations: the solver reports it.
      return isSolver ? value : asWrittenList(value);
    },
    'variable',
    hidden,
    variables
  );
}

/** The value of `e` that `evaluate` gives, where each call of a recursive function
 * stays a call, on the values of its arguments. `e` itself when such a call is in the
 * body of another function or reads a name that a part of `e` binds. */
function withRecursiveCalls(
  e: Expression,
  evaluate: (e: Expression) => Expression
): Expression {
  const calls: [name: string, call: Expression][] = [];
  const open = (x: Expression): Expression => {
    if (!isFunction(x) || x.localScope || !callsRecursiveFunction(x)) return x;
    const ops = x.ops.map(open);
    if (ops.some(callsRecursiveFunction)) return x;
    const call = x.engine.function(x.operator, ops);
    if (!callsRecursiveFunction(call)) return call;
    const name = x.engine.temporaryName('call', e, ...calls.map(([n]) => n));
    calls.push([
      name,
      x.operatorDefinition?.lazy
        ? call
        : x.engine.function(x.operator, ops.map(evaluate)),
    ]);
    return x.engine.symbol(name);
  };
  const opened = open(e.canonical);
  if (calls.length === 0 || callsRecursiveFunction(opened)) return e;
  const value = evaluate(opened);
  if (!value.isValid || callsRecursiveFunction(value)) return e;
  return calls.reduceRight(
    (value, [name, call]) => value.subs({ [name]: call }),
    value
  );
}

/** `e` with the name that each `symbol(nm)` in it gives. */
function withResolvedNames(
  e: Expression,
  variables: ReadonlyMap<string, Expression>
): Expression {
  if (!isFunction(e)) return e;
  const ce = e.engine;
  if (e.operator === 'Symbol') {
    // `symbol("x{k}")` waits for the index of the sum that it is in.
    if (e.unknowns.length > 0) return e;
    const parts = e.ops.map((x) => x.evaluate());
    const name = ce.function('Symbol', parts);
    return isSymbol(name) ? (variables.get(name.symbol) ?? name) : e;
  }
  return withOperands(e, (x) => withResolvedNames(x, variables));
}

/** The equations or the model `e` of a numerical solver, evaluated with no value for
 * its variables `names`. A call that must be awaited is a step. */
export function* evaluatedFormula(
  e: Expression,
  names: ReadonlyArray<string>
): Generator<Expression, Expression, Expression> {
  const ce = e.engine;
  const own = names.map((n) => detachedVariable(ce, n));
  const variables = new Map(names.map((n, i) => [n, own[i].symbol]));
  const hidden = names.flatMap((n) => {
    const def = ce.symbol(n).valueDefinition;
    return def && !def.isConstant ? [def] : [];
  });
  try {
    const valueOf = (x: Expression) =>
      evaluateFormula(ce, 'Solve', x, variables, hidden);
    const steps = withAwaitedCalls(valueOf(e), valueOf);
    let step = steps.next();
    while (!step.done) step = steps.next(yield step.value.argument);
    let value = step.value!;
    if (isFunctionValue(value, names))
      value = atVariables(ce, e, value, variables, valueOf);
    if (isError(value)) return value;
    return withNames(value, new Map(names.map((n) => [n, ce.symbol(n)])));
  } finally {
    for (const { join } of own) join();
  }
}

/** `e` with each name that is a key of `names` replaced by its symbol.
 *
 * A lazy list that a call returned reads the locals of that call. A copy of it would
 * not, so the list stays as it is: its elements give the variable by its written
 * name, which is hidden too. */
function withNames(
  e: Expression,
  names: ReadonlyMap<string, Expression>
): Expression {
  if (names.size === 0) return e;
  const ce = e.engine;
  const views = new Map<string, Expression>();
  const withoutViews = (x: Expression): Expression => {
    if (!isFunction(x)) return x;
    if (lazyViewActivationOf(x) !== undefined) {
      const name = ce.temporaryName('view', e, ...views.keys());
      views.set(name, x);
      return ce.symbol(name);
    }
    return withOperands(x, withoutViews);
  };
  const renamed = withoutViews(e).subs(Object.fromEntries(names));
  return views.size === 0 ? renamed : renamed.subs(Object.fromEntries(views));
}

/** The operands of `Integrate(f, x, a, b)` as those of `Integrate(f, (x, a, b))`. */
function withLimits(ops: Operands): Operands {
  const specs = [...formulaSpecs('Integrate', ops)];
  if (specs.length === ops.length - 1) return ops;
  return [
    ops[0],
    ...specs.map((i, k) => {
      const run = ops.slice(i, specs[k + 1]);
      return run.length === 1
        ? run[0]
        : ops[0].engine._fn('Limits', run, { canonical: false });
    }),
  ];
}

function* namedVariableSteps(
  head: string,
  ops: Operands,
  options: EvaluateHandlerOptions,
  { outside, symbolOf, variableOf }: Around
): Steps {
  const { engine: ce, numericApproximation, expression } = options;
  // The operator of the library, also where the program has another one with its name.
  const make = (args: Operands): Expression => {
    const build = () => ce.function(head, args);
    return expression ? withCallableBinding(expression, build) : build();
  };
  const resolved = yield* withComputedNames(
    head,
    head === 'Integrate' ? withLimits(ops) : ops
  );
  if (!Array.isArray(resolved)) return resolved as Expression;
  if (
    resolved.some((x, i) => x !== ops[i]) ||
    !ops.every((x) => x.isCanonical)
  ) {
    // The call was waiting for a name. Its canonical form names its variable.
    const call = outside(() => make(resolved));
    if (!isFunction(call, head) || !call.isValid)
      return outside(() => call.evaluate({ numericApproximation }));
    ops = call.ops;
  }
  const names = variableNamesOf(head, ops);
  if (names === undefined) return undefined;

  // A name with no value is a formula, also when it is declared.
  const definitionsOf = (names: string[]) =>
    outside(() =>
      names.flatMap((n) => {
        const def = ce.symbol(n).valueDefinition;
        return def && !def.isConstant ? [def] : [];
      })
    );
  const hidden = definitionsOf(names);
  // A rule of evaluation reads a constant by its name (`ln(e)` is 1), and a function
  // that the formula calls can read it, so a variable with the name of a constant has
  // another one during the evaluation.
  const isConstant = (n: string) => outside(() => ce.symbol(n)).isConstant;
  const ownNames = new Map(
    names.filter(isConstant).map((n) => [n, freeName(ce, n, ops)])
  );
  const variables = new Map(
    names.map((n) => [n, outside(() => variableOf(ownNames.get(n) ?? n))])
  );
  const symbolsOf = (names: string[]) =>
    new Map(names.map((n) => [n, variables.get(n)!]));

  // Solvers and JacobianMatrix keep the supplied function as written.
  // Other operators have already bound their formulas.
  const source =
    isSolverHead(head) || head === 'JacobianMatrix' ? ops[0] : bodyOf(ops[0]);
  const written =
    head === 'Limit' ? outside(() => withFractions(source, names)) : source;
  const isExact = written === source;
  const evaluateWritten = () =>
    evaluateFormula(ce, head, written, variables, hidden);
  // The operator needs only the numbers of the formula.
  const isNumerical =
    head === 'NIntegrate' ||
    head === 'NLimit' ||
    head === 'ND' ||
    ((head === 'Integrate' || head === 'Limit') && numericApproximation);
  const small = outside(() =>
    isNumerical && written.isPure
      ? withSmallOpenValues([...variables.keys()], evaluateWritten)
      : evaluateWritten()
  );
  let formula = small ?? written;
  formula = (yield* withAwaitedCalls(formula, (x) =>
    outside(() => evaluateFormula(ce, head, x, variables, hidden))
  ))!;
  // The formula stays as it is written, and its value is computed at each point, when
  // its value is too large (`withSmallOpenValues()`), when a statement in it waits for the variable (`if x < 1 { c = 2 }`), when the rules
  // of the operator would take shared parts again and again, or when the terms of its
  // value cancel at a point (`legendreP(60, x)` at 0.95). The value of a call that
  // waits for an argument (`p(k)`, with `p(n) = if n <= 0 { 1 } else { x*p(n - 1) }`)
  // is one more step of the recursion each time.
  // A sum up to the variable is a step function, and its closed form is not.
  const waits =
    small === undefined ||
    isUndecidedCondition(formula, variables) ||
    ((head === 'Integrate' || head === 'Limit') && sumsTo(written, names));
  if (isError(formula) && !waits) return formula;
  const isWritten =
    waits ||
    isMostlyRepeated(formula) ||
    (head === 'Limit' && written.has(EXPANDED_POLYNOMIALS));
  if (isWritten)
    formula = outside(() => formulaWithNames(head, written, variables));
  else if (callsRecursiveFunction(formula))
    formula = outside(() =>
      withRecursiveCalls(formulaWithNames(head, written, variables), (x) =>
        evaluateFormula(ce, head, x, variables, hidden)
      )
    );
  // An equation that has no value while its unknown has none can have one later.
  if (isSolverHead(head) && holdsNaN(formula)) return undefined;
  // A branch that is not decided can still compute a name.
  if (formula.has('Symbol'))
    formula = outside(() => withResolvedNames(formula, variables));
  if (formula.has('Symbol')) return undefined;
  if (isFunctionValue(formula, names)) {
    formula = outside(() =>
      atVariables(ce, written, formula, variables, (x) =>
        evaluateFormula(ce, head, x, variables, hidden)
      )
    );
    if (isError(formula)) return formula;
  }

  // Each operand, given the function that writes the names of the code: the values of
  // the arguments keep their names. A bound that is a formula in `names` is evaluated
  // already: an `e` in it is the constant, and not a variable `e`.
  type Rename = (x: Expression, names?: string[]) => Expression;
  const specs: ((rename: Rename) => Expression)[] = [];
  const read: Expression[] = [];
  const argument = function* (argument: Expression): Steps {
    let value = (yield { argument })!;
    // An effect that gives a number only for an approximation runs once.
    if (numericApproximation && !value.isPure) value = outside(() => value.N());
    read.push(value);
    return value;
  };
  const earlier: string[] = [];
  const bounds: Expression[] = [];
  for (const spec of ops.slice(1)) {
    if (head === 'Limit') {
      const value =
        isString(spec) || isSymbol(spec, 'Nothing')
          ? spec
          : (yield* argument(spec))!;
      specs.push(() => value);
    } else if (head === 'Series' && specs.length > 0) {
      const value = (yield* argument(spec))!;
      specs.push(() => value);
    } else if (head === 'D' && isFunction(spec, 'List') && spec.nops === 2) {
      const order = (yield* argument(spec.op2))!;
      specs.push((rename) => ce._fn('List', [rename(spec.op1), order]));
    } else if (isFunction(spec, 'Limits')) {
      // The first limit is the outermost integral: a bound of a later one is a
      // formula in the variables before it, also through a stored formula or a call.
      const [variable, ...ownBounds] = spec.ops;
      const values: { value: Expression; names: string[] }[] = [];
      for (const bound of ownBounds) {
        const names = isNumber(bound) ? [] : [...earlier];
        const valueOf = (x: Expression) =>
          outside(() =>
            evaluateFormula(ce, head, x, symbolsOf(names), definitionsOf(names))
          );
        const value = isSymbol(bound, 'Nothing')
          ? bound
          : names.length === 0
            ? (yield* argument(bound))!
            : (yield* withAwaitedCalls(valueOf(bound), valueOf))!;
        values.push({ value, names });
        bounds.push(value);
      }
      if (isSymbol(variable)) earlier.push(variable.symbol);
      const failed = values.find(({ value }) => isError(value));
      if (failed) return failed.value;
      specs.push((rename) =>
        ce._fn('Limits', [
          rename(variable),
          ...values.map(({ value, names }) => rename(value, names)),
        ])
      );
    } else specs.push((rename) => rename(spec));
  }
  const failed = read.find(isError);
  if (failed) return failed;

  // A formula with no finite value has no derivative, and one with no value has no limit.
  if (isNumber(formula)) {
    if (head === 'D' && formula.isFinite === false) return ce.NaN;
    if (head === 'Limit' && formula.isNaN) return formula;
  }

  // The limit of another name is that name (`N` is a letter here, and not a function).
  if (
    head === 'Limit' &&
    isSymbol(formula) &&
    ![...variables.values()].some(
      (x) => isSymbol(x) && isSymbol(formula, x.symbol)
    )
  )
    return formula;

  formula = outside(() =>
    withListsOfBranches(formula, [...variables.values()])
  );
  const longList =
    isSolverHead(head) || head === 'JacobianMatrix'
      ? undefined
      : [formula, ...bounds]
          .map((x) => longListIn(x, [...variables.values()]))
          .find((x) => x !== undefined);
  if (longList)
    return outside(() => {
      const symbols = new Map(names.map((n) => [n, ce.symbol(n)]));
      const written: Rename = (x) => withNames(x, symbols);
      const args = specs.map((spec) => spec(written));
      if (head === 'Limit') args.unshift(symbols.get(names[0])!);
      return forEachElement(
        head,
        written(formula),
        args,
        Number(longList.count),
        [...symbols.values()]
      );
    });

  // The code of the operator runs on the names as written, except the name of a
  // constant (`pi` is a constant in its results), one with a declared type that is not
  // a number (the variable is not the `x` of the program), one that an argument
  // holds (the `x` of the point in `limit(x^2, x, x + 1)` is not the variable), and
  // one that has a value where a function is still to be called: with `h(t) = x + t`,
  // `if x > 1 { h(x) }` reads both.
  const isKept = (n: string): boolean => {
    const x = outside(() => ce.symbol(n));
    if (x.isConstant || x.operatorDefinition) return false;
    if (read.some((value) => value.has(n))) return false;
    if (x.value !== undefined && [formula, ...bounds].some(callsFunction))
      return false;
    return (
      x.type.isUnknown ||
      x.valueDefinition?.inferredType !== false ||
      x.type.matches('number')
    );
  };
  const codeNames = new Map(
    names.map((n) => [
      n,
      ownNames.get(n) ?? (isKept(n) ? n : freeName(ce, n, [...ops, ...read])),
    ])
  );
  const hasOwnNames = names.some((n) => codeNames.get(n) !== n);
  const inCode: Rename = (x, formulaIn) =>
    withoutOwnPoints(
      outside(() =>
        formulaWithNames(
          head,
          x,
          new Map(
            (formulaIn ?? names).map((n) => {
              const name = codeNames.get(n)!;
              return [
                formulaIn && ownNames.has(n) ? name : n,
                ce.symbol(name),
              ] as const;
            })
          )
        )
      )
    );
  formula = inCode(formula, names);
  const operands = specs.map((spec) => spec(inCode));

  // The value of the operator on `formula`, at the point `point`.
  const valueAt = (formula: Expression, point?: Expression): Expression => {
    const args =
      head === 'Limit'
        ? [
            ce.symbol(codeNames.get(names[0])!, { canonical: false }),
            point!,
            ...(isSymbol(operands[1], 'Nothing') ? [] : [operands[1]]),
          ]
        : head === 'Series'
          ? [operands[0], point!, ...operands.slice(2)]
          : operands;
    let call = make([formula, ...args]);
    // An error in a branch that is not taken is not an error of the operator.
    if (!call.isValid && formula.isValid) return call;
    if (expression) {
      const last = lastCalls.get(expression);
      if (last && isSameCall(call, last, [...codeNames.values()])) call = last;
      else lastCalls.set(expression, call);
    }
    evaluated.add(call);
    const result = call.evaluate({ numericApproximation });
    return isExact || result.operator === head ? result : result.N();
  };
  const point =
    head === 'Limit'
      ? operands[0]
      : head === 'Series'
        ? operands[1]
        : undefined;
  // A limit at a list that has no value there is one limit for each point:
  // `limit(1/t, t, [0, 1])`.
  const atEachPoint = (formula: Expression, value: Expression): Expression => {
    const points =
      point && isFunction(value, head) ? elementsOf(point) : undefined;
    return points && !readsListWhole(formula, new Set(codeNames.values()))
      ? ce.function(
          'List',
          points.map((x) => valueAt(formula, x))
        )
      : value;
  };
  // The value at a list is the one of the formula with the list in the place of `x`:
  // `[1, 2]*x` at `[3, 4]` is `[3, 8]`, and `[x, x^2]` is `[[3, 4], [9, 16]]`.
  const isPaired =
    ![...codeNames.values()].some((n) => formula.has(n)) ||
    !outside(() => writtenListOf(written));
  // The integral of the formula as it is written, when its value holds another function
  // or a condition, and has no integral: the terms of `sum(n*x^n, (n, 0, oo))` have
  // integrals, and `If(|x| < 1, x/(1 - x)^2)` has not.
  const integralOf = (formula: Expression): Expression | undefined => {
    if (head !== 'Integrate' || isWritten || !isFunction(written))
      return undefined;
    if (!formula.isValid) return undefined;
    const value = valueAt(formula);
    if (!value.has('Integrate')) return value;
    // Sampling an inner integral whose value is already infinite cannot
    // decide the sign of its coefficient over the outer interval.
    if (
      (written.has('Integrate') &&
        (!numericApproximation ||
          (isFunction(formula, 'Multiply') &&
            formula.ops.some(
              (op) => isNumber(op) && op.isInfinity === true
            )))) ||
      (!formula.has(['If', 'Which', 'When']) &&
        !losesFunction(written, formula, names))
    )
      return value;
    // The `p` of `integrate(p, t)` can hold a formula in `t`.
    const holdsFormula = (n: string) => {
      const held = names.includes(n) ? undefined : ce.symbol(n).value;
      return held !== undefined && !isNumber(held);
    };
    if (outside(() => written.freeVariables.some(holdsFormula))) return value;
    const other = inCode(
      outside(() => formulaWithNames(head, written, variables))
    );
    if (other.isSame(formula) || !other.isPure) return value;
    const integral = valueAt(other);
    return integral.isValid && !integral.has('Integrate') ? integral : value;
  };
  const result = outside(() =>
    withValueShield(
      ce,
      [...codeNames.values()],
      () =>
        (isPaired &&
          point &&
          atEachElement(formula, [point], (x, [p]) => valueAt(x, p))) ||
        atEachPoint(formula, integralOf(formula) ?? valueAt(formula, point)),
      'variable',
      definitionsOf(names.filter((n) => codeNames.get(n) === n))
    )
  );
  if (!result.isValid) return result;
  // An operator in the formula can give a formula in its own variable.
  const value = outside(() =>
    withHeldValues(
      result,
      new Map([...codeNames.values()].map((n) => [n, ce.symbol(n)]))
    )
  );
  // The value of `D(e, x)` is a formula in the variable, which has its value here.
  // An `x` in the value of another operator comes from an argument.
  const open = openNames(head, operands, codeNames);
  return outside(() => {
    const at = (x: Expression, names: string[], values: Expression[]) =>
      x.subs(
        Object.fromEntries(names.map((n, i) => [codeNames.get(n)!, values[i]]))
      );
    // `x` at `values`, where the operators in it that have no other form are taken at
    // `points`.
    const withPoints = (
      x: Expression,
      points: Expression[],
      values: Expression[]
    ) =>
      withOperatorsAt(
        x,
        free.map((n) => codeNames.get(n)!),
        points,
        values
      );
    // A solution in another unknown: `[(3 - k, k)]`.
    const unknowns = isSolverHead(head)
      ? [...codeNames.keys()].filter((n) => value.has(codeNames.get(n)!))
      : [];
    // The constant `e` is not the unknown `e`.
    if (unknowns.some(isConstant)) return undefined;
    if (unknowns.length > 0 && !isFunction(value, head))
      return at(value, unknowns, unknowns.map(symbolOf));
    const free = open.filter((n) => value.has(codeNames.get(n)!));
    // A parameter `x` of the current call can hold the `x` of the caller.
    const symbols = free.map(symbolOf).map((x) => {
      const held = x.valueDefinition?.value;
      return isSymbol(x) && isSymbol(held, x.symbol) ? held : x;
    });
    // The `x` of an operator around this one that names it too.
    const names = symbols.map(
      (x, i) =>
        (runningVariable(ce, free[i], x.valueDefinition) as Expression) ?? x
    );
    // A constant is written by its name: `pi`.
    const valueOf = (x: Expression) => (x.isConstant ? undefined : x.value);
    // The operator found no other form: the call with the values of its operands.
    if (isFunction(value, head)) {
      const points = symbols.map((x, i) => valueOf(x) ?? names[i]);
      if (symbols.some((x) => x.value !== undefined))
        return withPoints(value, points, points);
      if (hasOwnNames) return undefined;
      if (names.some((x, i) => x !== symbols[i])) return at(value, free, names);
      // A stored list holds the call in a scope that gives its variables: the `t` of
      // the caller, where a local `t` of the function has another value now.
      const stored = symbols.find(
        (x, i) => x.valueDefinition !== ce.symbol(free[i]).valueDefinition
      );
      if (stored) {
        const home = (
          stored as { _resolutionScope?: () => Scope | undefined }
        )._resolutionScope?.();
        return home && ce._inScope(home, () => make(value.ops));
      }
      // The call itself keeps the scope where it was written.
      if (
        expression &&
        (expression.isSame(value) ||
          isSameCall(expression, value, [...codeNames.values()]))
      )
        return expression;
      const kept = make(value.ops);
      lastCalls.set(kept, value);
      return kept;
    }
    const points = symbols.map((x, i) =>
      names[i] === x ? (valueOf(x) ?? x) : names[i]
    );
    // A formula in another name, which has no value, is evaluated already, unless it
    // holds that name too: `2t*x` at `t = x` is `2x^2`.
    if (
      points.every(
        (x, i) =>
          isSymbol(x) &&
          x.value === undefined &&
          (x.symbol === codeNames.get(free[i]) || !value.has(x.symbol))
      )
    )
      return free.length > 0 ? at(value, free, points) : value;
    // Each element of a list that is written is a formula of its own:
    // `[[1, 2]*x, x^2]`.
    const valueOfPart = (x: Expression, source?: Expression): Expression => {
      const parts = isPaired ? undefined : source && writtenListOf(source);
      if (parts && isFunction(x, 'List') && x.nops === parts.length)
        return ce.function(
          'List',
          x.ops.map((part, i) => valueOfPart(part, parts[i]))
        );
      return (
        (!parts &&
          atEachElement(x, points, (part, values) =>
            at(part, free, values).evaluate({ numericApproximation })
          )) ||
        withPoints(x, points, names).evaluate({ numericApproximation })
      );
    };
    const hasListPoint = points.some((x) => elementsOf(x) !== undefined);
    return valueOfPart(
      value,
      hasListPoint && head !== 'JacobianMatrix' ? written : undefined
    );
  });
}

/** The names of the variables of `head` that its value is a formula in: those of
 * `D`, `Series` and `JacobianMatrix`, and the ones that `Integrate` gives no
 * bounds. */
function openNames(
  head: string,
  specs: Operands,
  codeNames: ReadonlyMap<string, string>
): string[] {
  const names = [...codeNames.keys()];
  if (head !== 'Integrate') return GIVES_FORMULA.has(head) ? names : [];
  const bound = new Set<string>();
  for (const spec of specs)
    if (isFunction(spec, 'Limits') && !isSymbol(spec.op2, 'Nothing'))
      if (isSymbol(spec.op1)) bound.add(spec.op1.symbol);
  return names.filter((n) => !bound.has(codeNames.get(n)!));
}

/** `e` with each operator that is taken at its own variable in its plain form:
 * `EvaluateAt(t ↦ D(q(t), t), t)` is `D(q(t), t)`. */
function withoutOwnPoints(e: Expression): Expression {
  if (!isFunction(e) || !e.has('EvaluateAt')) return e;
  if (
    e.operator === 'EvaluateAt' &&
    e.nops === 2 &&
    isFunction(e.op1, 'Function') &&
    e.op1.nops === 2 &&
    isSymbol(e.op2, functionLiteralParameterName(e.op1.op2))
  )
    return withoutOwnPoints(bodyOf(e.op1));
  return withOperands(e, withoutOwnPoints);
}

const ARITHMETIC: ReadonlySet<string> = new Set([
  'Add',
  'Block',
  'Divide',
  'Multiply',
  'Negate',
  'Power',
  'Root',
  'Sqrt',
  'Square',
  'Subtract',
]);

/** Whether `value`, the value of `e`, has no call of a library function that `e` applies
 * to a formula in `names`: `Gamma(1/2, x)` is `sqrt(pi)*Erfc(sqrt(x))`. */
const losesFunction = (
  e: Expression,
  value: Expression,
  names: string[]
): boolean =>
  isFunction(e) &&
  e.has(names) &&
  ((e.operatorDefinition !== undefined &&
    !ARITHMETIC.has(e.operator) &&
    !value.has(e.operator)) ||
    e.ops.some((x) => losesFunction(x, value, names)));

/** Whether `e` holds a call of a function of the program. */
const callsFunction = (e: Expression): boolean =>
  isFunction(e) &&
  (e.operator === 'Apply' ||
    userFunctionLiteral(e) !== undefined ||
    e.ops.some(callsFunction));

/** A name `x_1`, `x_2`, … that no operand holds and that the program does not define,
 * as for a bound variable that gets another name. */
function freeName(ce: ComputeEngine, name: string, avoid: Operands): string {
  const hint = name.startsWith('_') ? 'x' : name;
  let i = 1;
  while (
    ce.lookupDefinition(`${hint}_${i}`) ||
    avoid.some((x) => x.has(`${hint}_${i}`))
  )
    i += 1;
  return `${hint}_${i}`;
}

/** Whether `x` has a value in each branch: its condition reads one of `variables`, or
 * is a long list. With another condition, its value is one of the branches. */
const isConditional = (x: Expression): x is Expression & FunctionInterface =>
  isFunction(x) && (x.operator === 'If' || x.operator === 'Which');
const isPiecewise = (
  x: Expression,
  variables: Operands
): x is Expression & FunctionInterface =>
  isConditional(x) &&
  (Number(x.op1.count) > MAX_WRITTEN_ELEMENTS ||
    variables.some((v) => isSymbol(v) && x.op1.has(v.symbol)));

/** `x` with the value of each name that holds a long list (`withHeldValues()`). */
function withLongLists(x: Expression): Expression {
  if (isFunction(x)) return withOperands(x, withLongLists);
  return isSymbol(x) && x.value && isLongList(x.value) ? x.value : x;
}

/** `x` with the value of each branch that is a long list: a branch is evaluated only
 * when its condition is decided, and `x * (1..10001)` is not a list before that. */
function withListsOfBranches(x: Expression, variables: Operands): Expression {
  if (Number(x.count) > MAX_WRITTEN_ELEMENTS && !isLongList(x) && x.isPure)
    return x.evaluate();
  // The value of a parameter in the condition can be a long list.
  if (isConditional(x)) {
    const condition = x.op1;
    x = withOperands(x, (op) => (op === condition ? withLongLists(op) : op));
  }
  if (!isPiecewise(x, variables)) return x;
  return withOperands(x, (op) => withListsOfBranches(op, variables));
}

/** The list that is not written out in `x`: `x`, or a branch of it. */
function longListIn(
  x: Expression,
  variables: Operands
): Expression | undefined {
  if (isLongList(x)) return x;
  if (!isPiecewise(x, variables)) return undefined;
  return x.ops
    .map((op) => longListIn(op, variables))
    .find((op) => op !== undefined);
}

/** The number of elements of the list `x`. A tuple is a point. */
const elementCount = (x: Expression): number | undefined =>
  isFunction(x) && x.operator !== 'Tuple' && x.isIndexedCollection
    ? Number(x.count)
    : undefined;

/** The value of an operator on a list of `count` elements that is not written out:
 * the lazy list of its values on each element. An argument that is a list of the same
 * length gives its elements too. */
function forEachElement(
  head: string,
  formula: Expression,
  args: Operands,
  count: number,
  variables: Operands
): Expression {
  const ce = formula.engine;
  if (head === 'Integrate') {
    const other = args
      .flatMap((x) => (isFunction(x) ? x.ops : []))
      .concat(formula)
      .find((x) => elementCount(x) !== undefined && x.count !== count);
    if (other)
      return ce.error('incompatible-dimensions', `${count} vs ${other.count}`);
  }
  const k = ce.symbol(freeName(ce, 'k', [formula, ...args]), {
    canonical: false,
  });
  const at = (x: Expression): Expression =>
    isFunction(x, 'Limits') || isPiecewise(x, variables)
      ? ce._fn(x.operator, x.ops.map(at))
      : elementCount(x) === count
        ? ce.function('At', [x, k], { form: 'raw' })
        : x;
  return ce
    .function('Map', [
      ce.function('Function', [
        // Canonical in the scope of the literal, whose parameter it reads.
        ce.function(head, [formula, ...args].map(at), { form: 'raw' }),
        k,
      ]),
      ce.function('Range', [ce.One, ce.number(count)]),
    ])
    .evaluate();
}

/** Whether `e` is the error of a condition or of a loop that a variable decides. */
function isUndecidedCondition(
  e: Expression,
  variables: ReadonlyMap<string, Expression>
): boolean {
  if (!isFunction(e, 'Error')) return false;
  if (isString(e.op1) && e.op1.string === 'unresolved-loop-domain') return true;
  if (!isFunction(e.op1, 'ErrorCode')) return false;
  const [code, type] = e.op1.ops;
  return (
    isString(code) &&
    code.string === 'incompatible-type' &&
    isString(type) &&
    type.string === 'boolean' &&
    [...variables.values()].some((x) => isSymbol(x) && e.has(x.symbol))
  );
}

/** Whether `e` holds a sum or a product with a bound that reads one of `names`. */
function sumsTo(e: Expression, names: ReadonlyArray<string>): boolean {
  if (!isFunction(e)) return false;
  if (e.operator === 'Sum' || e.operator === 'Product')
    if (
      e.ops
        .slice(1)
        .some(
          (x) =>
            isFunction(x, 'Limits') &&
            x.ops.slice(1).some((bound) => names.some((n) => bound.has(n)))
        )
    )
      return true;
  return e.ops.some((x) => sumsTo(x, names));
}

/** The operators whose value in a variable is an expanded polynomial. */
const EXPANDED_POLYNOMIALS = [
  'LegendreP',
  'ChebyshevT',
  'ChebyshevU',
  'HermiteH',
  'LaguerreL',
];

/** Whether `e` holds the same parts many times, as the value of a function that
 * repeats `c = c*c + x` does: its size doubles at each step. */
function isMostlyRepeated(e: Expression): boolean {
  const parts = new Set<Expression>();
  let size = 0;
  const visit = (x: Expression): boolean => {
    size += 1;
    parts.add(x);
    if (size > 100 * parts.size) return true;
    return isFunction(x) && x.ops.some(visit);
  };
  return visit(e) || (size > 100 && size > 3 * parts.size);
}

function holdsNaN(e: Expression): boolean {
  return isNumber(e) ? e.isNaN === true : isFunction(e) && e.ops.some(holdsNaN);
}

/** The elements of the value `x`, when it is a finite list. A branch that is not
 * decided is not one: `if x > 1 { [x, x^2] }` can have no value. */
function elementsOf(x: Expression): ReadonlyArray<Expression> | undefined {
  if (isFunction(x, 'List')) return x.ops;
  if (
    !isFunction(x) ||
    x.operator === 'Tuple' ||
    x.operatorDefinition?.selectsOperands === true ||
    !x.isIndexedCollection
  )
    return undefined;
  if (!isWalkableFiniteCollection(x) || x.count! > MAX_WRITTEN_ELEMENTS)
    return undefined;
  // The walk of `[...sort([x, 2]), x]` misses the elements that wait for `x`.
  const elements = [...x.each()];
  return elements.length === x.count ? elements : undefined;
}

/** `x`, written as a `List` when it is a lazy list: the elements of `p*x`, with a
 * long list for `p`, are formulas. */
function asWrittenList(x: Expression): Expression {
  const elements = isFunction(x, 'List') ? undefined : elementsOf(x);
  return elements ? x.engine._fn('List', elements) : x;
}

/**
 * The list of `compute` on each element of the list `formula` and the element of
 * `values` at the same position: with `p = [1, 2]`, the value of `p*x` at
 * `x = [3, 4]` is `[3, 8]`, for a limit and for a derivative too. `undefined` when
 * `formula`, or each of `values`, is not a list.
 */
function atEachElement(
  formula: Expression,
  values: ReadonlyArray<Expression>,
  compute: (formula: Expression, values: Expression[]) => Expression
): Expression | undefined {
  if (!isFunction(formula, 'List')) return undefined;
  const lists = values.map(elementsOf);
  if (lists.every((x) => x === undefined)) return undefined;
  const ce = formula.engine;
  const count = formula.nops;
  const other = lists.find((x) => x !== undefined && x.length !== count);
  if (other)
    return ce.error('incompatible-dimensions', `${count} vs ${other.length}`);
  return ce.function(
    'List',
    formula.ops.map((x, i) =>
      compute(
        x,
        values.map((v, k) => lists[k]?.[i] ?? v)
      )
    )
  );
}

/** The list that `e` writes, that a value that `e` names writes, or that the body of a
 * function that `e` calls writes: `[x, x^2]`. `undefined` for `[1, 2]*x`. */
function writtenListOf(e: Expression, depth = 0): Operands | undefined {
  if (isFunction(e, 'List')) return e.ops;
  if (depth > 8) return undefined;
  if (
    isFunction(e, 'Function') ||
    isFunction(e, 'Apply') ||
    (isFunction(e, 'Block') && e.nops === 1)
  )
    return writtenListOf(e.op1, depth + 1);
  if (isSymbol(e)) {
    const { valueDefinition } = e.valueDefinition
      ? e
      : e.engine.symbol(e.symbol);
    const value = valueDefinition?.value;
    return value && writtenListOf(value, depth + 1);
  }
  if (!isFunction(e)) return undefined;
  const body = userFunctionLiteral(e);
  return isFunction(body) ? writtenListOf(body.op1, depth + 1) : undefined;
}

/** A number that `e` holds as a decimal, as a fraction: `0.1` is `1/10`. The terms of
 * a limit cancel only when no coefficient is rounded:
 * `√(0.1x + 1) - √(0.1x)` tends to 0 at infinity. `undefined` when `e` is another
 * number. */
function fractionOf(e: Expression): Expression | undefined {
  if (!isNumber(e) || e.isExact || e.isFinite !== true || e.im !== 0)
    return undefined;
  const match = /^(-?)(\d*)\.?(\d*)$/.exec((e.bignumRe ?? e.re).toString());
  if (!match || match[2].length + match[3].length > 15) return undefined;
  const [, sign, whole, decimals] = match;
  return e.engine.number([
    BigInt(`${sign}${whole}${decimals}`),
    10n ** BigInt(decimals.length),
  ]);
}

/** `e` with fractions in the place of the decimals that it holds and of the
 * decimals that its variables have as values (`fractionOf()`), except `names`. */
function withFractions(
  e: Expression,
  names: ReadonlyArray<string>
): Expression {
  const fractions = new Map<string, Expression>();
  for (const name of e.symbols) {
    if (names.includes(name)) continue;
    const value = e.engine.symbol(name).value;
    const fraction = value && fractionOf(value);
    if (fraction) fractions.set(name, fraction);
  }
  const rewrite = (x: Expression): Expression => {
    if (isNumber(x)) return fractionOf(x) ?? x;
    return isFunction(x) ? withOperands(x, rewrite) : x;
  };
  return rewrite(
    fractions.size > 0 ? e.subs(Object.fromEntries(fractions)) : e
  );
}

/** `e`, a formula in `names`, at `values`, with each operator in it that has no other
 * form taken at `points`. An operator at a list is the list of its values, unless its
 * formula reads the whole list: `D(mean(t), t)`. */
function withOperatorsAt(
  e: Expression,
  names: ReadonlyArray<string>,
  points: ReadonlyArray<Expression>,
  values: ReadonlyArray<Expression>
): Expression {
  const ce = e.engine;
  // The operators get a name while the values are put in the rest of `e`: a point can
  // hold one of `names`, which is the `t` of the caller in `g(t + 1)`.
  const operators = new Map<string, Expression>();
  const operatorAt = (x: Expression & FunctionInterface): Expression => {
    const at = (values: ReadonlyArray<Expression>) =>
      x.subs(Object.fromEntries(names.map((n, i) => [n, values[i]])));
    if (readsListWhole(x.op1, new Set(names))) return at(points);
    const lists = points.map((p, i) =>
      x.has(names[i]) ? elementsOf(p) : undefined
    );
    const count = lists.find((l) => l !== undefined)?.length;
    if (!count || lists.some((l) => l && l.length !== count)) return at(points);
    return ce.function(
      'List',
      Array.from({ length: count }, (_, k) =>
        at(points.map((p, i) => lists[i]?.[k] ?? p))
      )
    );
  };
  const visit = (x: Expression): Expression => {
    if (!isFunction(x) || !names.some((n) => x.has(n))) return x;
    if (GIVES_FORMULA.has(x.operator)) {
      const name = ce.temporaryName(`operator_${operators.size}`, e);
      operators.set(name, operatorAt(x));
      return ce.symbol(name);
    }
    return withOperands(x, visit);
  };
  const named = visit(e);
  return named.subs(
    Object.fromEntries([
      ...names.map((n, i) => [n, values[i]]),
      ...operators.entries(),
    ])
  );
}

/** The value of the formula `written`, whose value `f` is a function, at the variables:
 * with `g(p) = D(p, x)`, `g(sin)` is the derivative of `sin(x)`. A formula
 * that already uses a free variable, as in `D(f(x), x)`, has been
 * applied. A literal or a function form such as `D(f)` supplies its
 * own function even when it reads a coefficient with that name. */
function atVariables(
  ce: ComputeEngine,
  written: Expression,
  f: Expression,
  variables: ReadonlyMap<string, Expression>,
  evaluate: (formula: Expression) => Expression
): Expression {
  const names = [...variables.keys()];
  const suppliesFunction =
    isFunction(written, 'Function') ||
    (isFunction(written) && isFunctionForm(written.operator, written.ops));
  if (
    suppliesFunction ||
    !names.some((n) => written.freeVariables.includes(n))
  ) {
    const value = evaluate(ce._fn('Apply', [f, ...variables.values()]));
    if (!isFunctionValue(value, names)) return value;
  }
  return functionWithVariable(ce, names);
}

function isFunctionValue(x: Expression, names: ReadonlyArray<string>): boolean {
  return (
    isFunction(x, 'Function') ||
    (isSymbol(x) && !names.includes(x.symbol) && x.type.matches('function'))
  );
}

/** The variable `name` of the binder that is evaluated around `own`, when the operator
 * is written in that binder, in the scope `written`, and `undefined` otherwise. In
 * `hold q(e, bind v) = sum(D(e, v), (v, 1, 3))`, the variable of the sum has the name
 * `t` too in `q(t^2, t)`. The names of an argument are not those of a binder of the
 * function that receives it. */
function variableOfBinderAround(
  ce: ComputeEngine,
  own: Scope,
  written: Scope | null | undefined,
  name: string
): Expression | undefined {
  let binder = own.parent;
  while (binder && !binder.bindings.has(name)) binder = binder.parent;
  const binding = binder?.bindings.get(name);
  if (!binder || !isValueDef(binding) || !isBinderVariable(binding.value))
    return undefined;
  for (let s = written; s && !s.bindings.has(name); s = s.parent)
    for (const [x, def] of s.bindings)
      if (binder.bindings.get(x) === def)
        return ce._bindingSymbol(name, binder);
  return undefined;
}

/** The handlers of the operator `head`. `compute` is its code, which receives the
 * operands with the formula evaluated. A call that names no variable goes to
 * `handlers`. */
export function withNamedVariable(
  head: string,
  compute: Handler,
  handlers: Handlers
): Handlers {
  const aroundOperator = ({
    engine: ce,
    expression,
  }: EvaluateHandlerOptions): Around => {
    const joins: (() => void)[] = [];
    const variables = {
      variableOf: (name: string) => {
        const { symbol, join } = detachedVariable(ce, name);
        joins.push(join);
        return symbol;
      },
      end: () => joins.forEach((join) => join()),
    };
    // An operator with no scope of its own has no frame.
    if (!expression?.localScope)
      return {
        outside: (run) => run(),
        symbolOf: (name) => ce.symbol(name),
        ...variables,
      };
    // The handler of a shadowed library operator runs in a scope that lends its
    // definition, on top of the frame.
    let own = ce.context.lexicalScope;
    while (isBorrowedBindingScope(own) && own.parent) own = own.parent;
    const scope = scopeAroundWritten(
      own.parent ?? undefined,
      expression.localScope.parent
    );
    return {
      outside: (run) => ce._inScope(scope, run),
      symbolOf: (name) =>
        variableOfBinderAround(ce, own, expression.localScope?.parent, name) ??
        savedVariable(scopeActivationTemplate(own)?.parent, name) ??
        ce.symbol(name),
      ...variables,
    };
  };
  const isNamed = (ops: Operands): boolean =>
    !isFunctionForm(head, ops) &&
    variableParts(head, ops)?.every((x) => !isSymbol(x, 'Nothing')) === true;
  return {
    evaluate: (ops, options) => {
      if (options.expression && evaluated.has(options.expression))
        return compute(ops, options);
      if (!isNamed(ops)) return handlers.evaluate(ops, options);
      const { expression, numericApproximation } = options;
      const around = aroundOperator(options);
      const isRecorded =
        expression !== undefined &&
        !numericApproximation &&
        !isMostlyRepeated(expression);
      // With no value for its names, the call is the same one.
      if (
        unresolved?.size &&
        isRecorded &&
        (unresolved.has(callKey(expression)) ||
          unresolved.has(keyInRanges(expression))) &&
        around.outside(() =>
          expression.freeVariables.every(
            (n) => around.symbolOf(n).value === undefined
          )
        )
      )
        return undefined;
      const outer = unresolved;
      const calls = (unresolved ??= new Set());
      const outerDeclined = declinedInRanges;
      declinedInRanges = false;
      const steps = namedVariableSteps(head, ops, options, around);
      try {
        let step = steps.next();
        while (!step.done) {
          const { argument, isName, isAwaited } = step.value;
          const value = () =>
            isAwaited ? argument : argument.canonical.evaluate();
          step = steps.next(
            around.outside(() =>
              isName ? readingNames(options.engine, value) : value()
            )
          );
        }
        const value = step.value ?? expression;
        if (!isFunction(value, head)) declinedInRanges = false;
        else if (isRecorded)
          calls.add(declinedInRanges ? keyInRanges(value) : callKey(value));
        return step.value;
      } finally {
        unresolved = outer;
        declinedInRanges ||= outerDeclined;
        around.end();
      }
    },
    evaluateAsync: async (ops, options) => {
      if (options.expression && evaluated.has(options.expression))
        return compute(ops, options);
      if (!isNamed(ops)) return handlers.evaluateAsync(ops, options);
      const ce = options.engine;
      const context = <T>(run: () => T): T =>
        ce.withEvaluationContext(options, run);
      const around = context(() => aroundOperator(options));
      const steps = namedVariableSteps(head, ops, options, around);
      try {
        let step = context(() => steps.next());
        while (!step.done) {
          const { argument, isName } = step.value;
          const stackOf = isName ? nameReadingStack : copyContextStack;
          const [e, input] = context(() =>
            around.outside(() => [
              argument.canonical,
              awaitedOperandOptions(options, {
                numericApproximation: false,
                _contextStack: stackOf(ce._evalContextStack),
              }),
            ])
          );
          const value = await e.evaluateAsync(input);
          step = context(() => steps.next(value));
        }
        return step.value;
      } finally {
        around.end();
      }
    },
  };
}
