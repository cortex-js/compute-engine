/**
 * An expression with no named variable, in the place of a function: `x^2` in
 * `map(x^2, L)`, `D(x^2)` or `nIntegrate(x^2, 0, 1)` is `x => x^2`
 * (`docs/SCOPING-MODEL.md`, "Operators that expect a function"). It is held, and its
 * parameters are the names written in it, whether or not they have a value.
 */
import type { Expression } from '../global-types.js';
import type { EvaluateHandlerOptions } from '../types-definitions.js';
import {
  canonicalFunctionLiteral,
  canonicalFunctionLiteralArguments,
  isQualifiedProtocolMember,
} from '../function-utils.js';
import { provablyDisjoint } from '../../common/type/subtype.js';
import { denotesFunction, withFunctionForms } from './function-form.js';
import { ANONYMOUS_SLOT_NAMES } from './function-literal.js';
import { withHeldValues } from './held-values.js';
import { bodyOf, isSlot } from './named-variable.js';
import { withNamedVariable } from './named-variable-evaluation.js';
import { hasQuotationRequests } from './quotation.js';
import { isFunction, isString, isSymbol } from './type-guards.js';
import { awaitedOperandOptions } from './utils.js';

/** The operator that receives the function. */
export type FunctionPlace = {
  operator: string;
  /** The number of arguments that the operator gives to the function, or
   * `undefined` when it accepts a function of any number of parameters. */
  counts?: ReadonlyArray<number>;
  /** Whether the parameters are numbers, as the variable of an integral: `x(2)` is a
   * product, and a call of a function with no definition is a formula. */
  takesNumbers?: boolean;
};

/** The call with the variable `x` named, for the operators that can name it. */
const NAMED_CALLS: Readonly<Record<string, (e: string, x: string) => string>> =
  {
    D: (e, x) => `D(${e}, ${x})`,
    Integrate: (e, x) => `integrate(${e}, (${x}, a, b))`,
    Limit: (e, x) => `limit(${e}, ${x}, a)`,
    ND: (e, x) => `nd(${e}, ${x}, a)`,
    NIntegrate: (e, x) => `nIntegrate(${e}, (${x}, a, b))`,
    NLimit: (e, x) => `nLimit(${e}, ${x}, a)`,
    NSolve: (e, x) => `nSolve(${e}, ${x})`,
    Series: (e, x) => `series(${e}, ${x})`,
    Solve: (e, x) => `solve(${e}, ${x})`,
  };

function withoutParentheses(x: Expression): Expression {
  while (isFunction(x, 'Delimiter') && !isFunction(x.op1, 'Sequence'))
    x = x.op1;
  return x;
}

/** The error of the expression `e`, whose names `names` are not as many as the
 * arguments that the operator gives to a function. */
function nameCountError(
  e: Expression,
  names: ReadonlyArray<string>,
  { operator, counts }: FunctionPlace
): Expression {
  const written = e.toString();
  const found = names.map((x) => `\`${x}\``).join(', ');
  const count = counts ? Math.max(...counts) : 1;
  // The example has one of the names, or a new one when there are not enough.
  const example = [
    ...new Set([
      ...(names.includes('x') ? ['x'] : []),
      ...names,
      'x',
      'y',
      'z',
    ]),
  ].slice(0, count);
  const parameters = count === 1 ? example[0] : `(${example.join(', ')})`;
  const named = NAMED_CALLS[operator]?.(written, example[0]);
  return e.engine.error([
    'callback-arity',
    `${operator} expects a function of ${count} variable${count === 1 ? '' : 's'}, and \`${written}\` has ${names.length} name${names.length === 1 ? '' : 's'}: ${found}. ` +
      `Write the function, as in \`${parameters} => ${written}\`` +
      (named ? `, or name the variable, as in \`${named}\`` : ''),
  ]);
}

/** Whether `x` is the error of an expression with another number of names. */
export function isNameCountError(x: Expression | undefined): boolean {
  if (!isFunction(x, 'Error') || !isFunction(x.op1, 'ErrorCode')) return false;
  const code = x.op1.op1;
  return isString(code) && code.string === 'callback-arity';
}

/** Whether the expression `e` can have a parameter (`implicitFunction()`). */
export function holdsNames(e: Expression): boolean {
  return e.unknowns.length > 0 || e.references.length > 0;
}

/** The names written in the canonical expression `e`, with or without a value: not a
 * constant, the name of a function, or a name that `e` binds. `parameters` are the
 * ones that have no value. */
export function namesOf(
  e: Expression,
  parameters: ReadonlyArray<Expression> = []
): string[] {
  const names = new Set(
    parameters.flatMap((x) => (isSymbol(x) ? x.symbol : []))
  );
  const called = new Set(e.referencedFunctions);
  const isName = (x: string) =>
    !called.has(x) &&
    !ANONYMOUS_SLOT_NAMES.has(x) &&
    !denotesFunction(e.engine, e.engine.symbol(x, { canonical: false }));
  for (const x of [...e.unknowns, ...e.references]) if (isName(x)) names.add(x);
  return [...names].sort();
}

/** Whether `e` is an element or a field of a name, `x[1]` or `p.x`, that is not a
 * variable which can hold functions. */
function isElementOfParameter(e: Expression): boolean {
  let base = e;
  while (isFunction(base, 'At') || isFunction(base, 'Field')) base = base.op1;
  if (base === e || !isSymbol(base) || isQualifiedProtocolMember(e))
    return false;
  return (
    e.engine.lookupDefinition(base.symbol) === undefined ||
    provablyDisjoint(e.canonical.type.type, 'function')
  );
}

/**
 * The expression `e`, read as a function: a function literal, or the error of an
 * expression whose names are not as many as the arguments of the function. An
 * expression with a request, `evaluate(k)*x`, is a call of `AsFunction`, which
 * puts the value of the request in place first.
 *
 * `undefined` when `e` is not such an expression: it is a function or the name of a
 * function, or a callback that writes its parameters as slots.
 */
export function implicitFunction(
  e: Expression,
  place: FunctionPlace
): Expression | undefined {
  const ce = e.engine;
  e = withoutParentheses(e);
  if (
    isSymbol(e) ||
    isString(e) ||
    isFunction(e, 'Function') ||
    isFunction(e, 'Error') ||
    isFunction(e, 'AsFunction')
  )
    return undefined;
  if (hasQuotationRequests(e))
    return ce._fn('AsFunction', [
      e,
      ce.string(place.operator),
      ce._fn(
        'List',
        (place.counts ?? []).map((n) => ce.number(n))
      ),
      ce.symbol(place.takesNumbers ? 'True' : 'False'),
    ]);
  if (denotesFunction(ce, e)) return undefined;

  const f = canonicalFunctionLiteral(e, { liftedBody: place.takesNumbers });
  if (f === undefined) return undefined;
  // A call of a function that has no definition yet, `h(x)`, can give a function, and
  // so can an element of a variable, `fs[1]`.
  if (
    !isFunction(f, 'Function') &&
    !place.takesNumbers &&
    !isElementOfParameter(e)
  )
    return undefined;
  const parameters = isFunction(f, 'Function') ? f.ops.slice(1) : [];
  if (
    parameters.some((x) => !isSymbol(x) || ANONYMOUS_SLOT_NAMES.has(x.symbol))
  )
    // `_^2` writes its parameter as a slot.
    return place.takesNumbers ? f : undefined;
  const body = bodyOf(f);
  const names = namesOf(body, parameters);
  // A constant is a value and not a function.
  if (names.length === 0)
    return body.isValid ? ce.typeError('function', body.type, e) : e.canonical;
  if (place.counts?.includes(names.length) === false)
    return nameCountError(body, names, place);
  if (names.length === parameters.length) return f;
  const literal = canonicalFunctionLiteralArguments(
    ce,
    [e, ...names.map((x) => ce.symbol(x, { canonical: false }))],
    { liftedBody: true }
  );
  return literal ?? undefined;
}

/** The function that `AsFunction(e, operator, counts, takesNumbers)` gives, for `value`,
 * the expression `e` with the values of its requests in place. */
export function asFunction(
  value: Expression,
  [operator, counts, takesNumbers]: ReadonlyArray<Expression>
): Expression {
  const list = isFunction(counts, 'List') ? counts.ops.map((x) => x.re) : [];
  const f = implicitFunction(value, {
    operator: isString(operator) ? operator.string : '',
    counts: list.length > 0 ? list : undefined,
    takesNumbers: isSymbol(takesNumbers, 'True'),
  });
  return f ?? notAFunction(value) ?? value.canonical;
}

/** The value of a name in the place of a function: `G` in `map(G, L)`. */
function valueOfName(f: Expression | undefined): Expression | undefined {
  if (!isSymbol(f)) return undefined;
  if (denotesFunction(f.engine, f)) return undefined;
  return f.canonical.evaluate();
}

/** The error of a name in the place of a function whose value is not a function:
 * `G` in `map(G, L)`, with `G = sin(x)`. */
export function notAFunction(
  f: Expression | undefined,
  value: Expression | undefined = valueOfName(f)
): Expression | undefined {
  if (!f || value === undefined) return undefined;
  // A name with no value can have one later.
  if (isSymbol(value) && !value.isConstant) return undefined;
  if (isFunction(value, 'Error')) return value;
  return provablyDisjoint(value.type.type, 'function')
    ? f.engine.typeError('function', value.type, f)
    : undefined;
}

type Evaluate = (
  ops: ReadonlyArray<Expression>,
  options: EvaluateHandlerOptions
) => Expression | undefined;

/** The handlers of the operator `head`, for a call that names no variable: a name
 * in the place of the function gives its value first. */
function withNameOfFunction<
  T extends {
    evaluate: Evaluate;
    evaluateAsync?: (
      ops: ReadonlyArray<Expression>,
      options: EvaluateHandlerOptions
    ) => Promise<Expression | undefined>;
  },
>(head: string, handlers: T): T {
  const { evaluate, evaluateAsync } = handlers;
  type Operands = ReadonlyArray<Expression>;
  /** The operands with the function that the name holds, or the error of the name. */
  const withFunction = (
    ops: Operands,
    value: Expression | undefined
  ): Operands | Expression => {
    const [f, ...rest] = ops;
    if (value === undefined) return ops;
    const isKnown =
      isFunction(value, 'Function') || value.type.matches('function');
    if (isKnown) return [value, ...rest];
    // A slot can hold an expression, which is read as one that is written.
    if (isSymbol(f) && f.symbol.startsWith('_') && !isSymbol(value))
      return f.engine.function(head, [value, ...rest]).evaluate();
    // `integrate(p, x, y)` with a formula `p` names two variables.
    if (
      head === 'Integrate' &&
      rest.length === 2 &&
      rest.every((x) => isSymbol(x) && !x.isConstant)
    )
      return ops;
    return notAFunction(f, value) ?? ops;
  };
  /** The call with the expression that takes the place of its slot, or `undefined` for a
   * slot that has none yet: `limit(_, 2)`. */
  const withValueOfSlot = ([slot, ...rest]: Operands) => {
    const value = valueOfName(slot);
    return value === undefined || isSlot(value)
      ? undefined
      : slot.engine.function(head, [value, ...rest]);
  };
  const isError = (x: Operands | Expression): x is Expression => 'engine' in x;
  /** The call on `args`, when its canonical form names a variable for each limit of the
   * function that `AsFunction` gave: `Integrate((x, y) => …, Limits(0, 1), Limits(0, 2))`. */
  const withLimits = (ops: Operands, args: Operands): Expression | undefined =>
    args[0] !== ops[0] &&
    isFunction(ops[0], 'AsFunction') &&
    args.slice(1).some((x) => isFunction(x, 'Limits'))
      ? ops[0].engine.function(head, args)
      : undefined;
  return {
    ...handlers,
    evaluate: (ops: Operands, options: EvaluateHandlerOptions) => {
      const { numericApproximation } = options;
      if (isSlot(ops[0]))
        return withValueOfSlot(ops)?.evaluate({ numericApproximation });
      const f = ops[0];
      const args = withFunction(
        ops,
        isFunction(f, 'AsFunction') ? f.evaluate() : valueOfName(f)
      );
      if (isError(args)) return args;
      return (
        withLimits(ops, args)?.evaluate({ numericApproximation }) ??
        evaluate(args, options)
      );
    },
    ...(evaluateAsync && {
      evaluateAsync: async (ops: Operands, options: EvaluateHandlerOptions) => {
        const { numericApproximation } = options;
        const inContext = <T>(run: () => T): T =>
          options.engine.withEvaluationContext(options, run);
        if (isSlot(ops[0]))
          return inContext(() => withValueOfSlot(ops))?.evaluateAsync(
            awaitedOperandOptions(options)
          );
        const f = ops[0];
        const value = isFunction(f, 'AsFunction')
          ? await f.evaluateAsync(
              awaitedOperandOptions(options, { numericApproximation: false })
            )
          : inContext(() => valueOfName(f));
        const args = inContext(() => withFunction(ops, value));
        if (isError(args)) return args;
        const call = inContext(() => withLimits(ops, args));
        return call
          ? call.evaluateAsync(
              awaitedOperandOptions(options, { numericApproximation })
            )
          : evaluateAsync(args, options);
      },
    }),
  };
}

/**
 * The handlers of the operator `head`, which expects a function
 * (`docs/SCOPING-MODEL.md`, "Operators that expect a function"). `evaluate`
 * computes it on a formula and a variable. `options` is for the function forms.
 */
export function functionOperatorHandlers(
  head: string,
  evaluate: Evaluate,
  options?: Parameters<typeof withFunctionForms>[3]
): ReturnType<typeof withNamedVariable> {
  const handlers = {
    evaluate,
    evaluateAsync: async (
      ops: ReadonlyArray<Expression>,
      options: EvaluateHandlerOptions
    ) =>
      options.engine.withEvaluationContext(options, () =>
        evaluate(ops, options)
      ),
  };
  return withNamedVariable(
    head,
    evaluate,
    withNameOfFunction(
      head,
      withFunctionForms(head, handlers, (x) => withHeldValues(x), options)
    )
  );
}
