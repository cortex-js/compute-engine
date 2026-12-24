import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  symbol,
  stringValue,
} from '../math-json/utils.js';
import {
  integerLiteral,
  simpleInitializer,
  type KernelFacts,
} from './machine-kernels.js';
import { initializer } from './machine-facts.js';

const preserving = new Set(
  `
Block Dictionary KeyValuePair Typed Element Declare Loop Assign ReplaceAt
Add Coalesce At Multiply Keys If Not And LessEqual Length Break Subtract
IndexOf Equal Tuple StringJoin Range Spread DictionaryFrom List Or
Characters Negate StringSplit Map Field
`
    .trim()
    .split(/\s+/)
);

// A denominator cannot be recovered from a rounded machine number.
// Only a row selected from a unary Kernel retains this projection.
export function basisRow(node: Node, facts: KernelFacts) {
  function source(x: Node) {
    const seen = new Set<number>();
    while (symbol(x) && facts.immutable(x)) {
      const index = facts.id(x);
      if (seen.has(index)) break;
      seen.add(index);
      const declaration = facts.definition(index);
      if (!declaration || operator(declaration) !== 'Declare') break;
      const value = simpleInitializer(declaration);
      if (value === undefined) break;
      x = value;
    }
    return x;
  }
  const row = source(node);
  const args = operands(row);
  if (
    facts.op(row) !== 'At' ||
    args.length !== 2 ||
    !Number.isSafeInteger(machineValue(args[1]))
  )
    return false;
  const call = source(args[0]);
  if (facts.op(call) !== 'Kernel' || operands(call).length !== 1) return false;

  // A floating literal such as 2.0 selects numerical row reduction in
  // Core even when its machine value and inferred type look integral.
  // For an indexed cell the type alone cannot exclude floating
  // integers. Trace the aggregate back to data and to producers built
  // only from integer-preserving operations. In a producer inspect the
  // whole body, including every assignment and recursive call.
  const producers = new Set<Node>();
  const active = new Set<Node>();
  function producer(fn: Node): boolean {
    if (producers.has(fn)) return true;
    if (
      operands(fn)
        .slice(1)
        .some((x) => operator(x) === 'Optional')
    )
      return false;
    producers.add(fn);
    return data(operands(fn)[0]);
  }
  function data(x: Node): boolean {
    if (active.has(x)) return false;
    active.add(x);
    const ok = safe(x);
    active.delete(x);

    return ok;
  }
  function safe(x: Node): boolean {
    const args = operands(x);
    const index = facts.id(x);
    const binding = facts.bindings[index];
    if (facts.op(x) === 'Element' && operator(facts.parents.get(x)!) === 'Loop')
      return data(args[1]);
    if (facts.op(x) === 'Comprehension') {
      // A generator variable used as a number needs its own range proof.
      return data(args[0]);
    }
    if (symbol(x) && facts.integerExpression(x)) return true;
    if (
      symbol(x) &&
      (symbol(x) === 'True' ||
        symbol(x) === 'False' ||
        (binding && binding.form !== 'loop' && producers.has(binding.owner)))
    )
      return true;
    if (
      facts.op(x) === 'Assign' &&
      operator(args[1]) === 'ReplaceAt' &&
      symbol(args[0]) &&
      symbol(args[0]) === symbol(operands(args[1])[0])
    )
      return data(args[0]) && data(operands(args[1]).at(-1)!);
    if (facts.op(x) === 'KeyValuePair') return data(args[1]);
    if (facts.op(x) === 'At' || facts.op(x) === 'Field') return data(args[0]);
    if (
      symbol(x) ||
      binding?.form === 'type' ||
      typeof facts.op(x) === 'number'
    ) {
      if (!facts.immutable(x)) return false;
      const def = facts.definition(index);
      if (def) {
        const value =
          operator(def) === 'DefineFunction'
            ? operands(def)[1]
            : initializer(def);
        if (value === undefined) return false;
        if (operator(value) === 'Function')
          return producer(value) && args.every(data);
        return !!symbol(x) && data(value);
      }
      const sources = facts.parameterSources(index);
      return !!symbol(x) && !!sources && sources.args.every(data);
    }
    if (!operator(x)) return integerLiteral(x) || stringValue(x) !== null;
    if (operator(x) === 'Function') return producer(x);
    return preserving.has(operator(x)) && args.every(data);
  }
  return data(operands(call)[0]);
}
