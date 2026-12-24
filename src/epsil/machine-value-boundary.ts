import type { Type } from '../common/type/types.js';
import type { Expression } from '../compute-engine.js';
import {
  overloadArms,
  triStateSelect,
} from '../compute-engine/boxed-expression/overload.js';
import {
  isDictionary,
  isFunction,
  isNumber,
  isString,
  isSymbol,
} from '../compute-engine/boxed-expression/type-guards.js';
import { resultStorage } from '../compute-engine/library/machine-alternatives.js';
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
import { initializer } from './machine-facts.js';
import type { KernelFacts } from './machine-kernels.js';
import { cells, valueCodec, type ValueCodec } from './machine-value-codec.js';

type Definition = NonNullable<Expression['operatorDefinition']>;
type Input = NonNullable<Expression['valueDefinition']>;

function acceptsText(type: Type) {
  return (
    typeof type !== 'string' &&
    type.kind === 'union' &&
    type.types.includes('string') &&
    type.types.includes('character')
  );
}

// A text parameter can take a proven string. A text result could be a
// character, whose identity a JavaScript string would erase.
export function operandCodec(type: Type): ValueCodec | undefined {
  // A wider text domain can admit a collection or broadcast over one.
  // Restrict the adapter to the string member. Each actual must still
  // prove scalar string storage before erasure.
  const scalar =
    typeof type !== 'string' && type.kind === 'broadcastable'
      ? type.elements
      : type;
  if (acceptsText(scalar)) return 'string';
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
  knownResult?: (node: Node, checked: Expression) => ValueCodec | undefined,
  facts?: KernelFacts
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
  // Map can have the wider static type collection<T>. For one fixed
  // signature the storage proof below can settle an undecided argument.
  // Never use that proof to choose among overloads or override a refutation.
  if (
    verdict.kind !== 'selected' &&
    !(verdict.kind === 'blocked' && arms.length === 1 && facts)
  )
    return undefined;
  const index = verdict.kind === 'selected' ? verdict.index : 0;
  const arm = arms[index];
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
  // Inspect the initializer without substituting or re-evaluating it.
  // Follow only unique definitions with no source writes, even in closures.
  const locals = new Map<number, ValueCodec | null>();
  function local(x: Node, codec: ValueCodec): boolean {
    if (!facts) return false;
    const id = facts.id(x);
    if (locals.has(id)) return locals.get(id) === codec;
    if (!facts.immutable(x) || facts.writeCount(id)) return false;
    locals.set(id, null);
    // A formal can carry a concrete value even when its type admits
    // symbolic expressions. Pair every actual with its own checked call.
    if (codec === 'boolean' || codec === 'string') {
      const sources = facts.parameterSources(id);
      if (sources) {
        const { calls, args, position } = sources;
        for (const [i, call] of calls.entries()) {
          const checked = facts.checked.get(call);
          if (
            !checked ||
            !isFunction(checked, operator(call)) ||
            checked.nops !== operands(call).length ||
            !matches(args[i], checked.ops[position], codec)
          )
            return false;
        }
        locals.set(id, codec);
        return true;
      }
    }
    const def = facts.definition(id);
    if (!def || operator(def) !== 'Declare') return false;
    const init = initializer(def);
    const declaration = facts.checked.get(def);
    if (init === undefined || !isFunction(declaration, 'Declare')) return false;
    const attrs = declaration.ops.at(-1);
    const value = attrs && isDictionary(attrs) ? attrs.get('value') : undefined;
    if (!value || !matches(init, value, codec)) return false;
    locals.set(id, codec);
    return true;
  }

  // Follow only the result of a verified producer. Its operands still
  // execute at the original site, in particular the source of a Map.
  function computed(x: Node, checked: Expression, codec: ValueCodec) {
    if (
      !facts ||
      facts.checked.get(x) !== checked ||
      facts.op(x) !== checked.operator ||
      !isFunction(checked) ||
      !isLibraryOperator(checked)
    )
      return false;
    const args = operands(x);
    if (
      args.length !== checked.nops ||
      args.some((a) => operator(a) === 'Spread')
    )
      return false;
    const output =
      checked.operatorDefinition && resultStorage(checked.operatorDefinition);
    if (output === codec) return true;
    if (codec === 'real' || codec === 'boolean' || codec === 'string')
      return false;
    if (output === 'subsequence' && args.length)
      return matches(args[0], checked.op1, codec);
    if (output !== 'map' || args.length !== 2) return false;
    // Mapping a set can erase its tag. Require an ordered source at
    // every direct call, independent of the callback's result type.
    const source = args[1];
    if (!facts.numericList(source)) {
      const param = symbol(source) && facts.parameterSources(facts.id(source));
      if (!param || !param.args.every(facts.numericList)) return false;
    }
    const fn = checked.op1;
    if (
      !isFunction(fn, 'Function') ||
      operator(args[0]) !== 'Function' ||
      !isFunction(fn.op1, 'Block') ||
      fn.op1.nops !== 1
    )
      return false;
    return matches(operands(args[0])[0], fn.op1.op1, cells[codec]);
  }

  function matches(x: Node, checked: Expression, codec: ValueCodec): boolean {
    if (isSymbol(checked) && symbol(x) === checked.symbol && local(x, codec))
      return true;
    if (codec === 'real') {
      if (isNumber(checked)) {
        const n = machineValue(x);
        return (
          Number.isFinite(n) && checked.im === 0 && Object.is(n, checked.re)
        );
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
      if (computed(x, checked, codec)) return true;
      // A nested real result can be nonfinite even with finite inputs.
      return codec !== 'list<real>' && knownResult?.(x, checked) === codec;
    }
    if (!isLibraryOperator(checked, 'List')) return false;
    const cell =
      codec === 'boolean' || codec === 'string' ? undefined : cells[codec];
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
    arm: index,
    slots: Object.freeze(slots),
    args: Object.freeze(args),
    result,
  });
}
