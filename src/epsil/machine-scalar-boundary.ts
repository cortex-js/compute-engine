import type { ComputeEngine, Expression } from '../compute-engine.js';
import {
  overloadArms,
  triStateSelect,
} from '../compute-engine/boxed-expression/overload.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../compute-engine/boxed-expression/type-guards.js';
import { MACHINE_PRECISION } from '../compute-engine/numerics/numeric.js';

type Definition = NonNullable<Expression['operatorDefinition']>;
type Input = NonNullable<Expression['valueDefinition']>;

/**
 * Evidence for transport only. The catalog still has to attest the handler,
 * and the planner must pair the original positional call with this checked
 * occurrence before any rewrite. This proof covers direct live real slots.
 */
export function scalarBoundary(
  call: Expression,
  installed: Definition,
  inputs: ReadonlyMap<Input, string>
) {
  if (
    !isFunction(call) ||
    !call.isValid ||
    call.operatorDefinition !== installed ||
    installed.lazy ||
    installed._mapsEveryOperand ||
    call.engine.precision !== MACHINE_PRECISION
  )
    return undefined;

  const slots: string[] = [];
  for (const op of call.ops) {
    if (!isSymbol(op) || op.type.type !== 'real') return undefined;
    const binding = op.valueDefinition;
    // Core considers a stored value when deciding literal overloads.
    // That value cannot predict the contents of a future activation.
    if (!binding || binding.value !== undefined) return undefined;
    const slot = inputs.get(binding);
    if (slot === undefined) return undefined;
    slots.push(slot);
  }

  const type = installed.signature.type;
  const arms =
    typeof type !== 'string' && type.kind === 'signature'
      ? [type]
      : overloadArms(type);
  if (
    !arms ||
    arms.some((arm) => arm.typeParams || arm.optArgs || arm.variadicArg)
  )
    return undefined;

  // A selected arm in argument validation can still lose to a literal
  // overload once a live input acquires a value.
  const verdict = triStateSelect(call.ops, arms);
  if (verdict.kind !== 'selected') return undefined;
  const arm = arms[verdict.index];
  if (
    (arm.args?.length ?? 0) !== slots.length ||
    arm.args?.some((arg) => arg.type !== 'real') ||
    (arm.result !== 'real' && arm.result !== 'boolean')
  )
    return undefined;

  return Object.freeze({
    arm: verdict.index,
    finite: true,
    slots: Object.freeze(slots),
    result: arm.result,
  });
}

type Values = Record<string, number>;

export function inputSlots(
  names: readonly string[],
  values: Values,
  finite?: ReadonlySet<string>
): Values {
  // A host callback may mutate the original object. Read its
  // slots once, before the first effect of this invocation.
  const slots: Values = Object.create(null);
  for (const name of names) {
    if (!Object.hasOwn(values, name))
      throw new TypeError(`Missing program input \`${name}\`.`);
    const value = values[name];
    if (finite?.has(name) && !Number.isFinite(value))
      throw new TypeError(`Expected a finite real input for \`${name}\`.`);
    slots[name] = value;
  }
  return slots;
}

/** The caller has already checked the input snapshot. Ordinary number
 * construction interns zero and treats small integers as exact. */
export function boxMachineReal(ce: ComputeEngine, x: number): Expression {
  if (ce.precision !== MACHINE_PRECISION || !Number.isFinite(x))
    throw new TypeError('Expected a finite machine real.');
  return ce.number(ce._inexactNumericValue(x));
}

export function readMachineScalar(
  value: Expression,
  result: 'real' | 'boolean'
): number | boolean {
  if (result === 'boolean') {
    if (value === value.engine.True) return true;
    if (value === value.engine.False) return false;
  } else if (isNumber(value) && value.im === 0) return value.re;
  throw new TypeError(`Expected a ${result} result from Core.`);
}
