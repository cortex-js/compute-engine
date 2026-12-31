import type {
  FunctionInterface,
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { isFunction, isString, isSymbol } from './type-guards.js';
import { isOperatorDef, isValueDef } from './definition-guards.js';
import { functionLiteralParameterName } from './function-literal.js';
import { provablyDisjoint } from '../../common/type/subtype.js';
import { copyContextStack } from './evaluation-epoch.js';
import { withSmallOpenValues } from './open-values.js';

/**
 * The function forms include `D(f)`, `Integrate(f)`, `Integrate(f, a, b)`,
 * `Solve(f)`, `NSolve(f)` and `JacobianMatrix(f)`. They name no variable, so
 * the function is an ordinary argument and its parameter an ordinary local
 * (`docs/SCOPING-MODEL.md`, "The function forms").
 *
 * The other form, `D(e, x)`, has a formula and its variable. Its canonical form
 * always holds the variable, so the operands alone tell the two apart.
 */

type Evaluation = {
  evaluate: (ops: any, options: any) => Expression | undefined;
  evaluateAsync?: (ops: any, options: any) => Promise<Expression | undefined>;
};

/** Whether `x` is known to be a function before it is evaluated: a literal, the
 * name of a function, or an expression with a function type, as `D(f)`. */
export function denotesFunction(ce: ComputeEngine, x: Expression): boolean {
  while (isFunction(x, 'Delimiter') && x.nops === 1) x = x.op1;
  if (isFunction(x, 'Function')) return true;
  if (isSymbol(x)) {
    // The canonical form of a name with no definition would declare it.
    const def = ce.lookupDefinition(x.symbol);
    return (
      isOperatorDef(def) ||
      (isValueDef(def) && def.value.type.matches('function'))
    );
  }
  // `D(f)` is a function also when the type of `f` is not known.
  return (
    isFunction(x) &&
    ((x.nops === 1 && FUNCTION_VALUED.has(x.operator)) ||
      x.canonical.type.matches('function'))
  );
}

/** The operators whose value is a function when they have one operand. */
const FUNCTION_VALUED: ReadonlySet<string> = new Set([
  'D',
  'Integrate',
  'Series',
]);

/** The heads of an operand that gives the variable or the bounds of an integral
 * in one operand: `(x, 0, 1)`, and not `0`. */
const CLAUSES: ReadonlySet<string> = new Set([
  'Limits',
  'Tuple',
  'Pair',
  'Triple',
  'Delimiter',
  'Hold',
]);

/** Whether `x` can be the name of a variable. */
const isVariableName = (x: Expression): boolean =>
  isSymbol(x) && !x.canonical.isConstant;

/** Whether the operands `ops` of `Integrate`, as written or canonical, are a
 * function and two bounds. What a name holds is known when the integral is
 * evaluated: with a formula, `integrate(p, x, y)` is an integral over `x` and `y`. */
function isFunctionWithBounds(ops: ReadonlyArray<Expression>): boolean {
  const [f, ...bounds] = ops;
  if (bounds.length !== 2 || bounds.some((x) => CLAUSES.has(x.operator)))
    return false;
  if (isFunction(f, 'Function')) return f.nops === 2;
  if (isSymbol(f) || denotesFunction(f.engine, f)) return true;
  // With two names after a formula, they are its variables. With one that the formula
  // has, `integrate(sin(x), x, 10)`, it is the variable, and the other bound is missing.
  const [x, end] = bounds;
  return !(
    isVariableName(x) &&
    (isVariableName(end) || f.has((x as any).symbol))
  );
}

/** Whether the operator `head`, on the operands `ops`, as written or canonical, is
 * a function form. */
export function isFunctionForm(
  head: string,
  ops: ReadonlyArray<Expression>
): boolean {
  if (ops.length === 0) return false;
  if (ops.length === 1)
    return (
      FUNCTION_VALUED.has(head) ||
      head === 'Solve' ||
      head === 'NSolve' ||
      head === 'JacobianMatrix'
    );
  // `Limit(x ↦ e, a)`, `Limit(f, a)`. With a fourth operand, the limit names its
  // variable (`namedLimit()`), and so does `Limit(f, x, a)`: only a literal has its
  // own variable there.
  if (head === 'Limit')
    return (
      ops.length <= 3 &&
      (isFunction(ops[0], 'Function')
        ? ops[0].nops >= 2
        : (ops.length === 2 && !isFunction(ops[1], 'To')) ||
          (!isVariableName(ops[1]) && denotesFunction(ops[0].engine, ops[0])))
    );
  return head === 'Integrate' && isFunctionWithBounds(ops);
}

/** The parameters of the function `f`, a value: the names in a literal, or a
 * name for each argument of a function that has only a signature. */
export function parameterNames(f: Expression): string[] | undefined {
  // The name of a function that a literal defines.
  const literal = isSymbol(f)
    ? (f.valueDefinition?.value ?? f.operatorDefinition?._lambdaLiteral)
    : undefined;
  if (isFunction(literal, 'Function')) f = literal;
  if (isFunction(f, 'Function')) {
    const names = f.ops.slice(1).map((x) => functionLiteralParameterName(x));
    return names.includes('') ? undefined : names;
  }
  if (!f.type.matches('function')) return undefined;
  const type = f.type.type;
  const count =
    typeof type === 'object' && type.kind === 'signature'
      ? (type.args?.length ?? 0)
      : 0;
  if (count <= 1) return ['x'];
  return Array.from({ length: count }, (_, i) => `x_${i + 1}`);
}

/** The names of the variables of the function forms that are evaluated now. A value that
 * the function of an operator inside them reads can hold one: `x` in
 * `limit(h => b(2 + h), 0)` with `b(x) = limit(h => x*h, 1)`. */
const runningNames = new Set<string>();

/** A name for a variable that stands for the parameter `name` of `f`, and that
 * neither `f` nor `others` holds. The slot `_1` of `_^2` gives no name. */
function variableFor(
  name: string,
  f: Expression,
  ...others: ReadonlyArray<Expression>
): string {
  return f.engine.temporaryName(
    name.startsWith('_') ? 'x' : name,
    f,
    runningNames,
    ...others
  );
}

/** Why compiled code declines `nIntegrate(x => G, 0, 1)` with `G = x^2`. */
export const OTHER_VARIABLE =
  'a function that reads a stored formula in the name of its parameter';

/** Whether a name in the function `f` holds a formula in the name `parameter`. */
function readsNameInFormula(f: Expression, parameter: string): boolean {
  const seen = new Set<string>([parameter]);
  const reads = (e: Expression): boolean =>
    e.symbols.some((name) => {
      if (seen.has(name)) return false;
      seen.add(name);
      const value = e.engine.symbol(name).value;
      if (value === undefined || isFunction(value, 'Function')) return false;
      return value.has(parameter) || reads(value);
    });
  return reads(f);
}

/** The call of `NIntegrate` or `ND` `e` on a function and its points, for compiled
 * code: with a variable named, the stored formulas are read in it, as in
 * `Integrate(e, (x, a, b))`. `undefined` for a function that reads a stored formula
 * in the name of its parameter, which is another name. */
export function numericalCallOfFunction(
  e: Expression & FunctionInterface
): (Expression & FunctionInterface) | undefined {
  const [f, limits] = e.ops;
  if (isFunction(limits, 'Limits')) {
    const points = limits.ops.slice(1).filter((x) => !isSymbol(x, 'Nothing'));
    const call = f.engine._fn(e.operator, [f, ...points]);
    return isFunction(call) ? call : undefined;
  }
  const names = parameterNames(f);
  if (names?.length !== 1) return e;
  if (readsNameInFormula(f, names[0])) return undefined;
  if (isFunction(f, 'Function')) return e;
  // The name of a function, or a call that gives one: the literal `t => f(t)`.
  const ce = f.engine;
  const t = ce.symbol(variableFor(names[0], e));
  const literal = ce.function('Function', [ce.function('Apply', [f, t]), t]);
  const call = ce._fn(e.operator, [literal, ...e.ops.slice(1)]);
  return isFunction(call) ? call : undefined;
}

/** The operands of the function form `Integrate(f, a, b)` as an integral of a
 * formula in the parameter of `f`, for compiled code, where the names around the
 * integral are the variables of the program and not formulas of a caller. */
export function integralWithVariable(
  ops: ReadonlyArray<Expression>
): (Expression & FunctionInterface) | undefined {
  const [f, ...bounds] = ops;
  const ce = f.engine;
  const names = parameterNames(f);
  if (names?.length !== 1 || bounds.length !== 2) return undefined;
  // The body of a function given by its name can be put in place of the call, and
  // the `x` of a stored formula is not the parameter: the variable then has a name
  // that no program has.
  const isOwn = isFunction(f, 'Function') && !readsNameInFormula(f, names[0]);
  const name = isOwn ? names[0] : variableFor(names[0], f);
  const literal = isOwn
    ? f
    : ce.function('Function', [
        ce.function('Apply', [f, ce.symbol(name, { canonical: false })]),
        ce.symbol(name, { canonical: false }),
      ]);
  const variable = ce.symbol(name, { canonical: false });
  const formula = ce._fn('Integrate', [
    literal,
    ce._fn('Limits', [variable, ...bounds]),
  ]);
  return isFunction(formula) ? formula : undefined;
}

/** The error of the operator `head` on a function of several variables, which does not
 * say in which one. */
export function variableNotNamed(
  head: string,
  ce: ComputeEngine,
  names: string[]
): Expression {
  const spellings: Record<string, string> = { D: 'D', ND: 'nd' };
  const name = spellings[head] ?? head[0].toLowerCase() + head.slice(1);
  const f = `f(${names.join(', ')})`;
  const call =
    head === 'NIntegrate'
      ? `${f}, (${names[0]}, 0, 1)`
      : `${f}, ${names[0]}${/Limit$|^ND$/.test(head) ? ', 0' : ''}`;
  return ce.error([
    'unexpected-argument',
    `the function has ${names.length} variables: name one, as in ${name}(${call})`,
  ]);
}

/** The error of a function in the place of a formula in the variables `names`, which are
 * named beside it: `solve(f, x)`. No name is there in `findRoot(f, 1)`. */
export function functionWithVariable(
  ce: ComputeEngine,
  names: ReadonlyArray<string>
): Expression {
  const [call, variables] =
    names.length === 0
      ? ['f(x)', 'its variable `x`']
      : [`f(${names.join(', ')})`, `\`${names.join('`, `')}\``];
  return ce.error(
    'unexpected-argument',
    `the operand is a function: write its value, as in \`${call}\`, and name ${variables}`
  );
}

/** `value` with the parameters `names` of the function in the place of
 * `variables`. A name that `value` holds already is another variable of the
 * caller, so the parameter gets a new name. */
function withParameterNames(
  value: Expression,
  variables: ReadonlyArray<string>,
  names: ReadonlyArray<string>
): { value: Expression; names: string[] } {
  const used = new Set<string>();
  const chosen = names.map((base) => {
    let name = base;
    for (let i = 1; used.has(name) || value.has(name); i++)
      name = `${base}_${i}`;
    used.add(name);
    return name;
  });
  const substitution = Object.fromEntries(
    variables.map((v, i) => [
      v,
      value.engine.symbol(chosen[i], { canonical: false }),
    ])
  );
  return {
    value: value.subs(substitution, { canonical: false }),
    names: chosen,
  };
}

/** A value with the values of the names that it still reads (`held-values.ts`). */
type WithValues = (value: Expression) => Expression;

/** The error `x` with the name `written` in the place of the variable `spelling`. */
function withWrittenName(
  x: Expression,
  spelling: string,
  written: string
): Expression {
  if (isString(x))
    return x.engine.string(x.string.replaceAll(spelling, written));
  if (isSymbol(x, spelling))
    return x.engine.symbol(written, { canonical: false });
  return isFunction(x)
    ? x.engine._fn(
        x.operator,
        x.ops.map((op) => withWrittenName(op, spelling, written))
      )
    : x;
}

type Plan = {
  /** The operator on the formula `f(v)`, at a variable `v` that nothing reads. */
  call: Expression;
  /** The value of the function form, from the value of `call`. */
  result: (value: Expression) => Expression | undefined;
};

function plan(
  head: string,
  f: Expression,
  bounds: ReadonlyArray<Expression>,
  ce: ComputeEngine,
  numericApproximation: boolean | undefined,
  withValues: WithValues,
  limitOfSamples: FunctionFormOptions['limitOfSamples'],
  spellings: string[]
): Plan | Expression | undefined {
  const names = parameterNames(f);
  // A name that holds a formula. With two names after it, they are variables.
  if (names === undefined && bounds.length === 2) {
    if (bounds.every((x) => isSymbol(x) && !x.isConstant))
      return {
        call: ce.function('Integrate', [
          f,
          ...bounds.map((x) => ce.function('Limits', [x])),
        ]),
        result: (x) => x,
      };
    // The name can receive a function later.
    if (isSymbol(f) && !f.isConstant) return undefined;
    return ce.error([
      'unexpected-argument',
      `\`${f.toString()}\` is not a function: name its variable, as in integrate(e, (x, a, b))`,
    ]);
  }
  if (names === undefined || names.length === 0) return undefined;
  if (names.length > 1) return variableNotNamed(head, ce, names);

  const variables: Expression[] = [];
  for (const name of names) {
    const spelling = variableFor(name, f, ...bounds);
    spellings.push(spelling);
    runningNames.add(spelling);
    variables.push(ce.symbol(spelling));
  }
  // A value with an error gives that error, which has the name as it is written.
  const orError =
    (result: Plan['result']): Plan['result'] =>
    (x) =>
      x.isValid
        ? result(x)
        : withWrittenName(x.errors[0] ?? x, spellings[0], names[0]);
  const call = ce.function('Apply', [f, ...variables]);
  // The limit evaluates its formula itself.
  if (head === 'Limit')
    return {
      call: ce.function('Limit', [call, ...variables, ...bounds]),
      result: orError((x) => {
        if (!x.has('Limit') && !x.isNaN) return x;
        // One limit for each point of a list, with or without a closed form.
        const [points, ...rest] = bounds;
        if (
          isFunction(x, 'List') &&
          isFunction(points, 'List') &&
          x.nops === points.nops
        )
          return ce.function(
            'List',
            x.ops.map((value, i) => {
              if (!value.has('Limit')) return value;
              const limit = ce._fn('Limit', [f, points.ops[i], ...rest]);
              return numericApproximation ? limit.N() : limit;
            })
          );
        if (!numericApproximation) return undefined;
        // With no closed form, the limit of the samples of the function.
        return limitOfSamples?.(f, bounds) ?? (x.isNaN ? x : undefined);
      }),
    };
  // An integral that needs only a number samples a function whose value is too large.
  const value =
    head === 'Integrate' && numericApproximation && call.isPure
      ? withSmallOpenValues(spellings, () => call.evaluate())
      : call.evaluate();
  if (value === undefined) return undefined;
  const formula = withValues(value);
  // This call has already supplied the argument. A function returned by
  // the call would otherwise receive the variable a second time.
  if (
    isFunction(formula, 'Function') ||
    (isSymbol(formula) && formula.type.matches('function'))
  )
    return functionWithVariable(ce, names);
  // A handler that computes only numbers gives no formula in a variable.
  if (formula.isNaN || formula.has('NaN')) return undefined;
  if (head === 'Solve' || head === 'NSolve')
    return {
      call: ce.function(head, [formula, ...variables]),
      result: orError((x) =>
        x.operator === head
          ? undefined
          : withParameterNames(x, spellings, names).value.canonical
      ),
    };

  const [v] = variables;
  return {
    call: ce.function(
      head,
      head === 'D' || head === 'Series'
        ? [formula, v]
        : [formula, ce.function('Limits', [v, ...bounds])]
    ),
    result: orError((x) => {
      if (x.has(head)) return undefined;
      if (bounds.length > 0) return x.evaluate();
      // The derivative, the antiderivative or the expansion is a function of the written parameter.
      const body = withParameterNames(x, spellings, names);
      return ce.function('Function', [
        body.value,
        ce.symbol(body.names[0], { canonical: false }),
      ]);
    }),
  };
}

/** The integral of the function `f`, whose body has no formula in a variable, as the call
 * that samples it. */
function sampledIntegral(
  f: Expression,
  bounds: ReadonlyArray<Expression>
): Expression & FunctionInterface {
  const ce = f.engine;
  const isLiteral = isFunction(f, 'Function');
  const [name = 'x'] = parameterNames(f) ?? [];
  const v = ce.symbol(isLiteral ? name : variableFor(name, f, ...bounds), {
    canonical: false,
  });
  const literal = isLiteral
    ? f
    : ce.function('Function', [ce.function('Apply', [f, v]), v]);
  const limits = ce._fn('Limits', [v, ...bounds]);
  return ce._fn('Integrate', [literal, limits]) as Expression &
    FunctionInterface;
}

type FunctionFormOptions = {
  /** The call stays as it is for a function that `isHeld` accepts: it runs as often as
   * the operator needs, not once for a formula. */
  isHeld?: (f: Expression) => boolean;
  /** The limit of the samples of the function `f` at a point, with a direction. */
  limitOfSamples?: (
    f: Expression,
    bounds: ReadonlyArray<Expression>
  ) => Expression | undefined;
};

/** The handlers of the operator `head`, which take a function form themselves and
 * give each other form to `handlers`. */
export function withFunctionForms<T extends Evaluation>(
  head: string,
  handlers: T,
  withValues: WithValues,
  { isHeld, limitOfSamples }: FunctionFormOptions = {}
): T {
  // Bare names are checked by withNameOfFunction, which distinguishes
  // Integrate(p, x, y) with two named variables from a call with bounds.
  const checked = (op: Expression, f: Expression): Expression | undefined => {
    if (!f.isValid) return f;
    // A list of functions sharing their parameters supplies the rows.
    if (head === 'JacobianMatrix' && isFunction(f, 'List')) return undefined;
    if (!isSymbol(op) && provablyDisjoint(f.type.type, 'function'))
      return f.engine.typeError('function', f.type, op);
    return undefined;
  };
  const isPlan = (x: Plan | Expression): x is Plan => 'call' in x;
  const isForm = (ops: ReadonlyArray<Expression>) => isFunctionForm(head, ops);
  const { evaluate, evaluateAsync } = handlers;
  // With no closed form, the call stays on the values of its operands: they are
  // not evaluated again.
  const onValues = (
    ops: ReadonlyArray<Expression>,
    values: ReadonlyArray<Expression>
  ): Expression | undefined =>
    values.every((x, i) => x === ops[i])
      ? undefined
      : values[0].engine._fn(head, values);
  const sample = (
    f: Expression,
    bounds: ReadonlyArray<Expression>,
    options: any
  ): Expression | undefined => {
    if (!options.numericApproximation) return undefined;
    if (head !== 'Integrate' || bounds.length !== 2) return undefined;
    if (parameterNames(f)?.length !== 1) return undefined;
    const expression = sampledIntegral(f, bounds);
    return evaluate(expression.ops, { ...options, expression });
  };
  return {
    ...handlers,
    evaluate: (ops: ReadonlyArray<Expression>, options: any) => {
      if (!isForm(ops)) return evaluate(ops, options);
      const [f, ...bounds] = ops.map((x) => x.evaluate());
      const error = checked(ops[0], f);
      if (error) return error;
      // The Jacobian uses all parameters in order. Its handler takes
      // the function value directly, without choosing a single variable.
      if (head === 'JacobianMatrix')
        return evaluate([f], options) ?? onValues(ops, [f]);
      const { engine, numericApproximation } = options;
      const spellings: string[] = [];
      try {
        const p = isHeld?.(f)
          ? undefined
          : plan(
              head,
              f,
              bounds,
              engine,
              numericApproximation,
              withValues,
              limitOfSamples,
              spellings
            );
        if (p !== undefined && !isPlan(p)) return p;
        const value = p
          ? p.result(p.call.evaluate({ numericApproximation }))
          : sample(f, bounds, options);
        return value ?? onValues(ops, [f, ...bounds]);
      } finally {
        spellings.forEach((name) => runningNames.delete(name));
      }
    },
    ...(evaluateAsync && {
      evaluateAsync: async (ops: ReadonlyArray<Expression>, options: any) => {
        if (!isForm(ops)) return evaluateAsync(ops, options);
        const { engine: ce, numericApproximation } = options;
        // After an `await`, the code runs in the context of the call again.
        const context = <V>(run: () => V): V =>
          ce.withEvaluationContext(options, run);
        const valueOf = (x: Expression, isNumeric = false) =>
          context(() =>
            x.evaluateAsync({
              signal: options.signal,
              numericApproximation: isNumeric,
              _effects: options.effects,
              _contextStack: copyContextStack(ce._evalContextStack),
              _precisionWindow: options._precisionWindow,
            })
          );
        const values: Expression[] = [];
        for (const x of ops) values.push(await valueOf(x));
        const [f, ...bounds] = values;
        const error = context(() => checked(ops[0], f));
        if (error) return error;
        if (head === 'JacobianMatrix')
          return (
            (await evaluateAsync(values, options)) ?? onValues(ops, values)
          );
        const spellings: string[] = [];
        try {
          const p = context(() =>
            isHeld?.(f)
              ? undefined
              : plan(
                  head,
                  f,
                  bounds,
                  ce,
                  numericApproximation,
                  withValues,
                  limitOfSamples,
                  spellings
                )
          );
          if (p !== undefined && !isPlan(p)) return p;
          const result = p && (await valueOf(p.call, numericApproximation));
          const value = context(() =>
            p ? p.result(result!) : sample(f, bounds, options)
          );
          return value ?? onValues(ops, values);
        } finally {
          spellings.forEach((name) => runningNames.delete(name));
        }
      },
    }),
  };
}
