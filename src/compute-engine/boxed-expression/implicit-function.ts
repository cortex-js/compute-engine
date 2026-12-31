/** Function-valued operands of library operators. */
import type { Expression } from '../global-types.js';
import type { EvaluateHandlerOptions } from '../types-definitions.js';
import { canonicalFunctionLiteral } from '../function-utils.js';
import { provablyDisjoint } from '../../common/type/subtype.js';
import { denotesFunction, withFunctionForms } from './function-form.js';
import { freeAnonymousSlots } from './function-literal.js';
import { withHeldValues } from './held-values.js';
import { isSlot } from './named-variable.js';
import { withNamedVariable } from './named-variable-evaluation.js';
import { isFunction, isSymbol } from './type-guards.js';
import { awaitedOperandOptions } from './utils.js';

/** A slot explicitly introduces a parameter. All other expressions supply
 * their values in the caller, including calls that return functions. Check
 * the static type without running the expression to see what it produces. */
export function callbackOperand(
  operand: Expression,
  numeric = false
): Expression {
  if (isSymbol(operand) && (numeric || !isSlot(operand)))
    return operand.canonical;
  if (
    isFunction(operand, 'Function') ||
    isFunction(operand, 'BuiltinFunction') ||
    freeAnonymousSlots(operand).size > 0
  )
    return (
      canonicalFunctionLiteral(operand, { liftedBody: numeric }) ??
      operand.canonical
    );

  const value = operand.canonical;
  if (!value.isValid || denotesFunction(operand.engine, value)) return value;
  return provablyDisjoint(value.type.type, 'function')
    ? operand.engine.typeError('function', value.type, operand)
    : value;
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
    if (isKnown || (head === 'JacobianMatrix' && isFunction(value, 'List')))
      return [value, ...rest];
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
  return {
    ...handlers,
    evaluate: (ops: Operands, options: EvaluateHandlerOptions) => {
      const { numericApproximation } = options;
      if (isSlot(ops[0]))
        return withValueOfSlot(ops)?.evaluate({ numericApproximation });
      const args = withFunction(ops, valueOfName(ops[0]));
      return isError(args) ? args : evaluate(args, options);
    },
    ...(evaluateAsync && {
      evaluateAsync: async (ops: Operands, options: EvaluateHandlerOptions) => {
        const inContext = <T>(run: () => T): T =>
          options.engine.withEvaluationContext(options, run);
        if (isSlot(ops[0]))
          return inContext(() => withValueOfSlot(ops))?.evaluateAsync(
            awaitedOperandOptions(options)
          );
        const args = inContext(() => withFunction(ops, valueOfName(ops[0])));
        return isError(args) ? args : evaluateAsync(args, options);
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
