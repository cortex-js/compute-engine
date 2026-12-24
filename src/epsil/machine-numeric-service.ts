import { Complex } from 'complex.js';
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
  // Project before conversion. A row can outlive the numerical call,
  // but its metadata must not keep it or the Core expression alive.
  const denominators = new WeakMap<unknown[], number[]>();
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
    const invoke = (args: unknown[], modulus?: number) => {
      if (args.length < bounds[0] || args.length > bounds[1])
        throw new TypeError('Unexpected arity for ' + name);
      if (bounds[2] === 'basis') {
        const row = args[0];
        const values = list(row) && denominators.get(row);
        if (!values) throw new TypeError('Expected a kernel basis row.');
        if (!values.every(Number.isSafeInteger))
          throw new RangeError('Expected safe integer denominators.');
        return values.slice();
      }
      if (
        name === 'GCD' &&
        args.length === 2 &&
        typeof args[0] === 'number' &&
        typeof args[1] === 'number'
      )
        return realGcd(args[0], args[1]);
      if (bounds[2] === 'complex') return complexCall(ce, name, args);
      const call = ce.function(name, args.map(operand));
      if (name === 'Kernel') {
        const basis = call.evaluate();
        if (!isFunction(basis, 'List'))
          throw new TypeError('Expected a basis.');
        return basis.ops.map((row) => {
          if (!isFunction(row, 'List'))
            throw new TypeError('Expected a basis row.');
          const vector = row.ops.map(result);
          denominators.set(
            vector,
            row.ops.map((x) => x.denominator.re)
          );
          return vector;
        });
      }
      if (modulus !== undefined) {
        // Project the remainder while Core still owns the integer. An
        // intervening conversion to binary64 could discard the low bits.
        return result(
          ce.function('Mod', [call, ce.number(modulus)]).evaluate()
        );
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

// The same conversion serves complex tensor kernels and scalar services.
// Evaluate the entire call in Core before exporting machine components.
export function complexCall(ce: ComputeEngine, name: string, args: unknown[]) {
  function input(x: unknown): Expression {
    if (list(x)) return ce.function('List', x.map(input));
    if (x instanceof Complex && Number.isFinite(x.re) && Number.isFinite(x.im))
      return ce.number(x);
    if (typeof x === 'number' && Number.isFinite(x)) return ce.number(x);
    throw new TypeError('Expected a finite number.');
  }
  function output(x: Expression): unknown {
    if (isFunction(x, 'List')) return x.ops.map(output);
    if (isNumber(x)) return x.im === 0 ? x.re : new Complex(x.re, x.im);
    throw new TypeError('Expected a numerical result.');
  }
  return output(ce.function(name, args.map(input)).N());
}
