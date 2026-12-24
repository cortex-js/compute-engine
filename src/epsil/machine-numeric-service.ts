import {
  ComputeEngine,
  isFunction,
  isNumber,
  isSymbol,
  type Expression,
} from '../compute-engine.js';
import { numericService } from '../compute-engine/library/machine-alternatives.js';
import { realGcd } from '../compute-engine/numerics/numeric.js';
import { list } from './machine-lists.js';

// A private engine owns the provider. It can only receive machine values.
// The linked operator is fixed before entry and no source names, syntax,
// callbacks or caller bindings can be transported.
export function numericProvider() {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  function operand(x: unknown): Expression {
    if (list(x)) return ce.function('List', x.map(operand));
    if (typeof x !== 'number' || !Number.isFinite(x))
      throw new TypeError('Expected a finite real operand.');
    if (Number.isInteger(x) && !Number.isSafeInteger(x))
      throw new RangeError('Unsafe integer operand.');
    return ce.number(x);
  }
  function result(x: Expression): unknown {
    if (isSymbol(x, 'True')) return true;
    if (isSymbol(x, 'False')) return false;
    if (isFunction(x, 'List')) return x.ops.map(result);
    if (isNumber(x) && x.im === 0) return x.re;
    throw new TypeError('Expected a numerical Core result.');
  }
  return (name: string) => {
    const binding = ce.lookupDefinition(name);
    const definition = binding && 'operator' in binding && binding.operator;
    const bounds = definition && numericService(definition);
    if (!bounds) throw new TypeError('Missing numerical service ' + name);
    if (name === 'GCD')
      return (a: unknown, b: unknown) =>
        typeof a === 'number' && typeof b === 'number'
          ? realGcd(a, b)
          : result(ce.function(name, [operand(a), operand(b)]).evaluate());
    const invoke = (args: unknown[], modulus?: number) => {
      if (args.length < bounds[0] || args.length > bounds[1])
        throw new TypeError('Unexpected arity for ' + name);
      const call = ce.function(name, args.map(operand));
      if (modulus !== undefined) {
        // Project the remainder while Core still owns the integer. An
        // intervening conversion to binary64 could discard the low bits.
        return result(ce.function('Mod', [call, ce.number(modulus)]).evaluate());
      }
      if (name === 'IntegerPartitions') {
        const count = call.count;
        if (typeof count !== 'number' || count > 100000)
          throw new RangeError('Expected a bounded partition list.');
        return Array.from(call.each(), result);
      }
      // A repeating tail can reconstruct a quadratic irrational. Only
      // the machine approximation crosses this numerical boundary.
      if (name === 'FromContinuedFraction') return result(call.evaluate().N());
      return result(call.evaluate());
    };
    return Object.assign((...args: unknown[]) => invoke(args), {
      mod: (modulus: number, ...args: unknown[]) => invoke(args, modulus),
    });
  };
}
