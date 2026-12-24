import type { ComputeEngine, Expression } from '../compute-engine.js';
import { overloadArms } from '../compute-engine/boxed-expression/overload.js';
import { prepareEagerValueCall } from '../compute-engine/boxed-expression/scalar-value-call.js';
import {
  hasListTransport,
  type ValueCase,
} from '../compute-engine/library/machine-alternatives.js';
import { operandCodec } from './machine-value-boundary.js';
import {
  boxValue,
  readValue,
  valueCodec,
  type ValueCodec,
} from './machine-value-codec.js';

type Definition = NonNullable<Expression['operatorDefinition']>;
type Layout = { args: readonly ValueCodec[]; result: ValueCodec };

// The inventory and registration must reject exactly the same shapes.
// A layout establishes transport only. It cannot promise a total handler.
export function valueContract(def: Definition) {
  if (def.operands) return 'operand-roles';
  if (def.lazy) return 'lazy';
  if (def.scoped) return 'scoped';
  if (def.effects?.length) return 'effects';
  if (def.readsRandomFrame) return 'random-frame';
  if (def.evaluateAsync) return 'async-handler';
  if (def.threadsConditionals) return 'conditional-threading';
  if (def.canonical) return 'canonical';
  if (!def.evaluate) return 'no-handler';

  const t = def.signature.type;
  const arms =
    typeof t !== 'string' && t.kind === 'signature' ? [t] : overloadArms(t);
  if (!arms?.length) return 'not-signature';
  const layouts = new Map<number, Layout>();
  for (const arm of arms) {
    if (arm.effects?.length) return 'effects';
    if (arm.typeParams) return 'generic';
    if (arm.variadicArg) return 'variadic';
    if (arms.length > 1 && arm.optArgs) return 'optional-overload';
    const required = arm.args?.length ?? 0;
    if (!required) return 'no-required-operand';
    const result = valueCodec(arm.result);
    if (!result) return 'result-codec';
    const args: ValueCodec[] = [];
    for (const p of [...(arm.args ?? []), ...(arm.optArgs ?? [])]) {
      const codec = operandCodec(p.type);
      if (!codec) return 'operand-codec';
      if (def._mapsEveryOperand && codec.startsWith('list<'))
        return 'list-threading';
      args.push(codec);
    }
    for (let n = required; n <= args.length; n++) {
      if (layouts.has(n)) return 'overlapping-arity';
      layouts.set(n, { args: args.slice(0, n), result });
    }
  }
  return layouts;
}

export function valueLayouts(def: Definition, samples: readonly ValueCase[]) {
  const layouts = valueContract(def);
  if (typeof layouts === 'string')
    throw new TypeError('Unsupported value contract (' + layouts + ').');
  for (const n of layouts.keys())
    if (!samples.some((s) => s.args.length === n))
      throw new TypeError('Expected tested value arities.');
  return layouts;
}

export function valueKernel(ce: ComputeEngine, name: string, layout: Layout) {
  if (
    [...layout.args, layout.result].some((codec) => codec.startsWith('list<'))
  ) {
    const list = ce.lookupDefinition('List');
    if (!list || !('operator' in list) || !hasListTransport(list.operator))
      throw new TypeError('Stale Core list transport.');
  }
  const call = prepareEagerValueCall(ce, name, layout.args.length);
  return (...values: unknown[]) => {
    const args = layout.args.map((codec, i) => boxValue(ce, codec, values[i]));
    return readValue(ce, layout.result, call(args));
  };
}

// A real parameter can receive an exact literal in the interpreter and
// an inexact machine value in compiled code. Test both representations.
// Preserve negative zero, which an exact integer would lose.
function literal(ce: ComputeEngine, codec: ValueCodec, value: unknown) {
  const number = (x: number) =>
    Number.isSafeInteger(x) && !Object.is(x, -0)
      ? ce.number(x)
      : boxValue(ce, 'real', x);
  if (codec === 'real' && typeof value === 'number') return number(value);
  if (codec === 'list<real>' && Array.isArray(value))
    return ce._fn('List', value.map(number));
  return boxValue(ce, codec, value);
}

function agrees(result: unknown, expected: unknown) {
  if (Array.isArray(result) && Array.isArray(expected))
    return (
      result.length === expected.length &&
      result.every((x, i) => Object.is(x, expected[i]))
    );
  return Object.is(result, expected);
}

export function validateValues(
  ce: ComputeEngine,
  name: string,
  samples: readonly ValueCase[]
) {
  const binding = ce.lookupDefinition(name);
  if (!binding || !('operator' in binding))
    throw new TypeError('Missing value definition.');
  const layouts = valueLayouts(binding.operator, samples);
  for (const { args, expected } of samples) {
    const layout = layouts.get(args.length);
    if (!layout) throw new TypeError('Unexpected value test case.');
    const result = valueKernel(ce, name, layout)(...args);
    const actuals = layout.args.map((codec, i) => literal(ce, codec, args[i]));
    // A handler must depend on the ordered elements, even when the
    // interpreter supplies a view and the adapter supplies a literal.
    for (const [i, codec] of layout.args.entries()) {
      if (!codec.startsWith('list<')) continue;
      const inputs = [...actuals];
      const reversed = ce._fn('List', [...inputs[i].each()].reverse());
      inputs[i] = ce._fn('Reverse', [reversed]);
      // Ordinary evaluation can eagerly list a small view before dispatch.
      let answer = binding.operator.evaluate?.(inputs, {
        engine: ce,
        effects: ce.effects,
        expression: ce._fn(name, inputs),
      });
      if (!answer)
        throw new TypeError('Value view conformance failed for ' + name + '.');
      if (layout.result.startsWith('list<') && Array.isArray(expected)) {
        const items: Expression[] = [];
        for (const x of answer.each()) {
          items.push(x);
          if (items.length > expected.length) break;
        }
        answer = ce._fn('List', items);
      }
      if (!agrees(readValue(ce, layout.result, answer), expected))
        throw new TypeError('Value view conformance failed for ' + name + '.');
    }
    const reference = ce.function(name, actuals).evaluate();
    if (
      !agrees(result, expected) ||
      !agrees(readValue(ce, layout.result, reference), expected)
    )
      throw new TypeError('Value conformance failed for ' + name + '.');
  }
}
