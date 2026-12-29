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
import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import type { EvaluateHandlerOptions } from '../types-definitions.js';
import { isWalkableFiniteCollection } from '../collection-utils.js';
import { savedVariable, scopeActivationTemplate } from './ambient-chain.js';
import { readingNames } from './computed-name.js';
import { copyContextStack, nameReadingStack } from './evaluation-epoch.js';
import { isFunctionForm } from './function-form.js';
import { lazyViewActivationOf } from './lazy-view-activation.js';
import { functionLiteralParameterName } from './function-literal.js';
import { variableNames } from './operand-evaluation.js';
import { isSolverHead } from './quotation.js';
import { isBorrowedBindingScope, withCallableBinding } from './binders.js';
import {
  CLAUSES,
  bodyOf,
  isRequest,
  variableNamesOf,
  variableParts,
} from './named-variable.js';
import { isFunction, isNumber, isString, isSymbol } from './type-guards.js';
import { awaitedOperandOptions, withValueShield } from './utils.js';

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

/** An ordinary argument, to evaluate in the scope around the operator. When it
 * gives a name (`isName`), `symbol(nm)` in it is a symbol, and not its value. */
type Argument = { argument: Expression; isName?: boolean };
/** The scope around an operator: `outside` runs its argument there, and
 * `symbolOf` gives a symbol of that scope, when it is called there. */
type Around = {
  outside: <T>(run: () => T) => T;
  symbolOf: (name: string) => Expression;
};
type Steps = Generator<Argument, Expression | undefined, Expression>;

const isError = (x: Expression): boolean => isFunction(x, 'Error');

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
  return result;
}

/** `e` evaluated with the variables hidden. `own` maps each of them to a name of its
 * own, which the result holds. A literal in the formula (`map(t => t*x, L)`) reads the
 * variable, and a function that it calls reads the `x` of the program. An equation
 * stays an equation: `x = x` is one, and not `True`. */
function evaluateFormula(
  ce: ComputeEngine,
  head: string,
  e: Expression,
  own: ReadonlyMap<string, string>,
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
    const value = x.evaluate();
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
    [...own.keys()],
    () => {
      const value = valueOf(withNames(e, own).canonical);
      // A range is not a list of equations: the solver reports it.
      return isSolver ? value : asWrittenList(value);
    },
    'variable',
    hidden
  );
}

/** The equations or the model `e` of a numerical solver, evaluated with no value for
 * its variables `names`. */
export function evaluatedFormula(
  e: Expression,
  names: ReadonlyArray<string>
): Expression {
  const ce = e.engine;
  const own = new Map(names.map((n) => [n, ce.temporaryName(n, e)]));
  const hidden = names.flatMap((n) => {
    const def = ce.symbol(n).valueDefinition;
    return def && !def.isConstant ? [def] : [];
  });
  const value = evaluateFormula(ce, 'Solve', e, own, hidden);
  // A function has its own variables.
  if (isFunctionValue(value, [...own.values()]))
    return ce.error('unexpected-argument', names.join(', '));
  return withNames(value, new Map([...own].map(([n, m]) => [m, n])));
}

/** `e` with each name that is a key of `names` replaced by its value.
 *
 * A lazy list that a call returned reads the locals of that call. A copy of it would
 * not, so the list stays as it is: its elements give the variable by its written
 * name, which is hidden too. */
function withNames(
  e: Expression,
  names: ReadonlyMap<string, string>
): Expression {
  if (names.size === 0) return e;
  const ce = e.engine;
  const views = new Map<string, Expression>();
  const withoutViews = (x: Expression): Expression => {
    if (!isFunction(x)) return x;
    if (lazyViewActivationOf(x) !== undefined) {
      const name = ce.temporaryName('view', e);
      views.set(name, x);
      return ce.symbol(name);
    }
    const ops = x.ops.map(withoutViews);
    return ops.every((op, i) => op === x.ops[i])
      ? x
      : ce.function(x.operator, ops, { scope: x.localScope });
  };
  const renamed = withoutViews(e).subs(
    Object.fromEntries([...names].map(([n, m]) => [n, ce.symbol(m)]))
  );
  return views.size === 0 ? renamed : renamed.subs(Object.fromEntries(views));
}

function* namedVariableSteps(
  head: string,
  ops: Operands,
  options: EvaluateHandlerOptions,
  { outside, symbolOf }: Around
): Steps {
  const { engine: ce, numericApproximation, expression } = options;
  // The operator of the library, also where the program has another one with its name.
  const make = (args: Operands): Expression => {
    const build = () => ce.function(head, args);
    return expression ? withCallableBinding(expression, build) : build();
  };
  const resolved = yield* withComputedNames(head, ops);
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

  // A function that is written has the variable as its parameter: that is the
  // canonical form of a formula. Another function names its variable already.
  if (
    isFunction(ops[0], 'Function') &&
    ops[0].ops
      .slice(1)
      .some((x) => !names.includes(functionLiteralParameterName(x)))
  )
    return ce.error('unexpected-argument', names.join(', '));

  // A name with no value is a formula, also when it is declared.
  const hidden = outside(() =>
    names.flatMap((n) => {
      const def = ce.symbol(n).valueDefinition;
      return def && !def.isConstant ? [def] : [];
    })
  );
  // Each variable has a name of its own until the arguments are evaluated.
  const own = new Map(
    names.map((n) => [n, ce.temporaryName(n.startsWith('_') ? 'x' : n, ...ops)])
  );
  const variables = [...own.values()];

  // The name of a function in the formula is that function, as in `D(sin, x)`.
  const source = bodyOf(ops[0]);
  const written =
    head === 'Limit' ? outside(() => withFractions(source, names)) : source;
  const isExact = written === source;
  const isNameOfFunction =
    isSymbol(written) &&
    !names.includes(written.symbol) &&
    written.type.matches('function');
  let formula = isNameOfFunction
    ? written
    : outside(() => evaluateFormula(ce, head, written, own, hidden));
  if (isError(formula)) return formula;
  // An equation that has no value while its unknown has none can have one later.
  if (isSolverHead(head) && holdsNaN(formula)) return undefined;
  // A branch that is not decided can still compute a name.
  if (formula.has('Symbol')) return undefined;
  if (!isNameOfFunction && isFunctionValue(formula, variables))
    return ce.error('unexpected-argument', names.join(', '));

  const ownName = (x: Expression): Expression => withNames(x, own);
  const specs: Expression[] = [];
  const earlier: string[] = [];
  for (const spec of ops.slice(1)) {
    if (head === 'Limit') {
      specs.push(
        isString(spec) || isSymbol(spec, 'Nothing')
          ? spec
          : yield { argument: spec }
      );
    } else if (head === 'Series') {
      specs.push(specs.length === 0 ? ownName(spec) : yield { argument: spec });
    } else if (head === 'D' && isFunction(spec, 'List') && spec.nops === 2) {
      specs.push(
        ce._fn('List', [ownName(spec.op1), yield { argument: spec.op2 }])
      );
    } else if (isFunction(spec, 'Limits')) {
      // The first limit is the outermost integral: a bound of a later one is a
      // formula in the variables before it.
      const [variable, ...bounds] = spec.ops;
      const values: Expression[] = [];
      for (const bound of bounds) {
        const read = earlier.filter((n) => bound.has(n));
        if (isSymbol(bound, 'Nothing')) values.push(bound);
        else if (read.length === 0) values.push(yield { argument: bound });
        else {
          const inBound = new Map(read.map((n) => [n, own.get(n)!]));
          values.push(
            outside(() => evaluateFormula(ce, head, bound, inBound, hidden))
          );
        }
      }
      if (isSymbol(variable)) earlier.push(variable.symbol);
      specs.push(ce._fn('Limits', [ownName(variable), ...values]));
    } else specs.push(ownName(spec));
  }
  const failed = specs.find(isError);
  if (failed) return failed;

  // The code of the operator runs on the names as written, except the name of a
  // constant (`pi` is a constant in its results), one with a declared type that is not
  // a number (the variable is not the `x` of the program), and one that an argument holds: the
  // `x` of the point in `limit(x^2, x, x + 1)` is not the variable.
  const isKept = (n: string): boolean => {
    const x = outside(() => ce.symbol(n));
    if (x.isConstant || specs.some((spec) => spec.has(n))) return false;
    return (
      x.type.isUnknown ||
      x.valueDefinition?.inferredType !== false ||
      x.type.matches('number')
    );
  };
  const codeNames = new Map(names.map((n) => [n, isKept(n) ? n : own.get(n)!]));
  const kept = new Map(
    names.filter(isKept).map((n): [string, string] => [own.get(n)!, n])
  );
  const inCode = (x: Expression): Expression =>
    withoutOwnPoints(outside(() => withNames(x, kept)));
  formula = inCode(formula);
  specs.forEach((x, i) => (specs[i] = inCode(x)));

  // The value of the operator on `formula`, at the point `point`.
  const valueAt = (formula: Expression, point?: Expression): Expression => {
    const operands =
      head === 'Limit'
        ? [
            ce.symbol(codeNames.get(names[0])!, { canonical: false }),
            point!,
            ...(isSymbol(specs[1], 'Nothing') ? [] : [specs[1]]),
          ]
        : head === 'Series'
          ? [specs[0], point!, ...specs.slice(2)]
          : specs;
    const call = make([formula, ...operands]);
    if (!call.isValid) return call;
    evaluated.add(call);
    const result = call.evaluate({ numericApproximation });
    return isExact || result.operator === head ? result : result.N();
  };
  const point =
    head === 'Limit' ? specs[0] : head === 'Series' ? specs[1] : undefined;
  // `[1, 2]*x` at `x = [3, 4]` is `[3, 8]`, but the elements of the list `[x, x^2]`
  // are formulas of their own.
  const isPaired = !isFunction(written, 'List');
  const value = outside(() =>
    withValueShield(
      ce,
      [...codeNames.values()],
      () =>
        (isPaired &&
          point &&
          atEachElement(formula, [point], (x, [p]) => valueAt(x, p))) ||
        valueAt(formula, point),
      'variable',
      hidden
    )
  );
  if (!value.isValid) return value;
  // The value of `D(e, x)` is a formula in the variable, which has its value here.
  // An `x` in the value of another operator comes from an argument.
  const open = openNames(head, specs, codeNames);
  return outside(() => {
    const at = (x: Expression, names: string[], values: Expression[]) =>
      x.subs(
        Object.fromEntries(names.map((n, i) => [codeNames.get(n)!, values[i]]))
      );
    const free = open.filter((n) => value.has(codeNames.get(n)!));
    // A parameter `x` of the current call can hold the `x` of the caller.
    const symbols = free.map(symbolOf).map((x) => {
      const held = x.valueDefinition?.value;
      return isSymbol(x) && isSymbol(held, x.symbol) ? held : x;
    });
    // The operator found no other form: the call with the values of its operands.
    if (isFunction(value, head)) {
      if (symbols.some((x) => x.value !== undefined))
        return at(
          value,
          free,
          symbols.map((x) => x.value ?? x)
        );
      if (kept.size < names.length) return undefined;
      // A stored list holds the call in a scope that gives its variables.
      const isStored = symbols.some(
        (x, i) => x.valueDefinition !== ce.symbol(free[i]).valueDefinition
      );
      return isStored || expression?.isSame(value)
        ? undefined
        : make(value.ops);
    }
    const points = symbols.map((x) => x.value ?? x);
    // A formula in another name, which has no value, is evaluated already.
    if (points.every((x) => isSymbol(x) && x.value === undefined))
      return free.length > 0 ? at(value, free, points) : value;
    return (
      (isPaired &&
        atEachElement(value, points, (x, values) =>
          at(x, free, values).evaluate({ numericApproximation })
        )) ||
      at(value, free, symbols).evaluate({ numericApproximation })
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
  const ops = e.ops.map(withoutOwnPoints);
  return ops.every((op, i) => op === e.ops[i])
    ? e
    : e.engine.function(e.operator, ops);
}

/** A lazy list with more elements is not written out. */
const MAX_WRITTEN_ELEMENTS = 10_000;

function holdsNaN(e: Expression): boolean {
  return isNumber(e) ? e.isNaN === true : isFunction(e) && e.ops.some(holdsNaN);
}

/** The elements of the value `x`, when it is a finite list. */
function elementsOf(x: Expression): ReadonlyArray<Expression> | undefined {
  if (isFunction(x, 'List')) return x.ops;
  if (!isFunction(x) || x.operator === 'Tuple' || !x.isIndexedCollection)
    return undefined;
  return isWalkableFiniteCollection(x) && x.count! <= MAX_WRITTEN_ELEMENTS
    ? [...x.each()]
    : undefined;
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

/** A number that `e` holds as a decimal, as a fraction: `0.1` is `1/10`. The terms of
 * a limit cancel only when no coefficient is rounded:
 * `√(0.1x + 1) - √(0.1x)` tends to 0 at infinity. `undefined` when `e` is another
 * number. */
function fractionOf(e: Expression): Expression | undefined {
  if (!isNumber(e) || e.isExact || e.isFinite !== true || e.im !== 0)
    return undefined;
  const match = /^(-?)(\d*)\.?(\d*)$/.exec(e.re.toString());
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
    if (!isFunction(x)) return x;
    const ops = x.ops.map(rewrite);
    return ops.every((op, i) => op === x.ops[i])
      ? x
      : x.engine.function(x.operator, ops);
  };
  return rewrite(
    fractions.size > 0 ? e.subs(Object.fromEntries(fractions)) : e
  );
}

function isFunctionValue(x: Expression, names: ReadonlyArray<string>): boolean {
  return (
    isFunction(x, 'Function') ||
    (isSymbol(x) && !names.includes(x.symbol) && x.type.matches('function'))
  );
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
    // An operator with no scope of its own has no frame.
    if (!expression?.localScope)
      return { outside: (run) => run(), symbolOf: (name) => ce.symbol(name) };
    // The handler of a shadowed library operator runs in a scope that lends its
    // definition, on top of the frame.
    let own = ce.context.lexicalScope;
    while (isBorrowedBindingScope(own) && own.parent) own = own.parent;
    const scope = own.parent ?? undefined;
    return {
      outside: (run) => ce._inScope(scope, run),
      symbolOf: (name) =>
        savedVariable(scopeActivationTemplate(own)?.parent, name) ??
        ce.symbol(name),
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
      const around = aroundOperator(options);
      const steps = namedVariableSteps(head, ops, options, around);
      let step = steps.next();
      while (!step.done) {
        const { argument, isName } = step.value;
        const value = () => argument.canonical.evaluate();
        step = steps.next(
          around.outside(() =>
            isName ? readingNames(options.engine, value) : value()
          )
        );
      }
      return step.value;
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
    },
  };
}
