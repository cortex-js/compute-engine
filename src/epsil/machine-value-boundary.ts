import type { Type } from '../common/type/types.js';
import type { Expression } from '../compute-engine.js';
import {
  overloadArms,
  triStateSelect,
} from '../compute-engine/boxed-expression/overload.js';
import {
  isFunction,
  isNumber,
  isString,
  isSymbol,
} from '../compute-engine/boxed-expression/type-guards.js';
import { isLibraryOperator } from '../compute-engine/library-shadowing.js';
import { MACHINE_PRECISION } from '../compute-engine/numerics/numeric.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import { cells, valueCodec, type ValueCodec } from './machine-value-codec.js';

type Definition = NonNullable<Expression['operatorDefinition']>;
type Input = NonNullable<Expression['valueDefinition']>;

function acceptsText(type: Type) {
  return (
    typeof type !== 'string' &&
    type.kind === 'union' &&
    type.types.length === 2 &&
    type.types.includes('string') &&
    type.types.includes('character')
  );
}

// A text parameter can take a proven string. A text result could be a
// character, whose identity a JavaScript string would erase.
export function operandCodec(type: Type): ValueCodec | undefined {
  if (acceptsText(type)) return 'string';
  if (
    typeof type !== 'string' &&
    type.kind === 'list' &&
    type.dimensions === undefined &&
    acceptsText(type.elements)
  )
    return 'list<string>';
  return valueCodec(type);
}

/** The catalog attests the definition and any nested producer. Match
 * each checked operand against the expression that will actually run.
 * A nested producer has its own proof and finite input obligations. */
export function valueBoundary(
  node: Node,
  call: Expression,
  installed: Definition,
  inputs: ReadonlyMap<Input, string>,
  knownResult?: (node: Node, checked: Expression) => ValueCodec | undefined
) {
  if (
    !isFunction(call, operator(node)) ||
    !call.isValid ||
    !call.isCanonical ||
    call.operatorDefinition !== installed ||
    call.engine.precision !== MACHINE_PRECISION ||
    installed.lazy
  )
    return undefined;

  const type = installed.signature.type;
  const arms =
    typeof type !== 'string' && type.kind === 'signature'
      ? [type]
      : overloadArms(type);
  if (
    !arms ||
    arms.some(
      (a) => a.typeParams || a.variadicArg || (a.optArgs && arms.length > 1)
    )
  )
    return undefined;
  const verdict = triStateSelect(call.ops, arms);
  if (verdict.kind !== 'selected') return undefined;
  const arm = arms[verdict.index];
  const result = valueCodec(arm.result);
  const raw = operands(node);
  const required = arm.args ?? [];
  const params = [...required, ...(arm.optArgs ?? [])];
  if (
    !result ||
    raw.length !== call.nops ||
    raw.length < required.length ||
    raw.length > params.length
  )
    return undefined;

  const slots: string[] = [];
  function matches(x: Node, checked: Expression, codec: ValueCodec): boolean {
    if (codec === 'real') {
      if (isNumber(checked)) {
        const n = machineValue(x);
        return Number.isFinite(n) && checked.im === 0 && Object.is(n, checked.re);
      }
      if (!isSymbol(checked) || checked.type.type !== 'real') return false;
      const binding = checked.valueDefinition;
      if (!binding || binding.value !== undefined) return false;
      const slot = inputs.get(binding);
      if (slot === undefined || symbol(x) !== slot) return false;
      slots.push(slot);
      return true;
    }
    if (codec === 'boolean' && isSymbol(checked))
      return (
        (checked === call.engine.True && symbol(x) === 'True') ||
        (checked === call.engine.False && symbol(x) === 'False')
      );
    // Core normalizes text to NFC and repairs malformed surrogate pairs.
    if (codec === 'string' && isString(checked))
      return stringValue(x) === checked.string;
    if (!isFunction(checked, operator(x))) return false;
    if (checked.operator !== 'List') {
      // A nested real result can be nonfinite even with finite inputs.
      return codec !== 'list<real>' && knownResult?.(x, checked) === codec;
    }
    if (!isLibraryOperator(checked, 'List')) return false;
    const cell = codec === 'boolean' || codec === 'string'
      ? undefined : cells[codec];
    const items = operands(x);
    const values = checked.ops;
    return (
      cell !== undefined &&
      items.length === values.length &&
      items.every((item, i) => matches(item, values[i], cell))
    );
  }

  const args: ValueCodec[] = [];
  for (const [i, x] of raw.entries()) {
    const codec = operandCodec(params[i].type);
    if (
      !codec ||
      (installed._mapsEveryOperand && codec.startsWith('list<')) ||
      !matches(x, call.ops[i], codec)
    )
      return undefined;
    args.push(codec);
  }
  return Object.freeze({
    arm: verdict.index,
    slots: Object.freeze(slots),
    args: Object.freeze(args),
    result,
  });
}
