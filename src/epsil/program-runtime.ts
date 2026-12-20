import type { ComputeEngine, Expression } from '../compute-engine.js';
import { mulFactoredArray } from '../compute-engine/boxed-expression/arithmetic-mul-div.js';
import { expand } from '../compute-engine/boxed-expression/expand.js';
import { isSymbol } from '../compute-engine/boxed-expression/type-guards.js';

declare const handleBrand: unique symbol;
export type SymbolicHandle = { readonly [handleBrand]: true };
export type SymbolicValue = number | SymbolicHandle;

/** Only the caller can unwrap a result. Program code works with handles. */
export interface SymbolicServices {
  requireFree(name: string): void;
  symbol(name: string): SymbolicHandle;
  add(a: SymbolicValue, b: SymbolicValue): SymbolicHandle;
  multiply(a: SymbolicValue, b: SymbolicValue): SymbolicHandle;
  simplify(value: SymbolicValue): SymbolicHandle;
  expand(value: SymbolicValue): SymbolicHandle;
  owns(value: unknown): value is SymbolicHandle;
}

export function createProgramRuntime(ce: ComputeEngine): SymbolicServices & {
  unwrap(handle: SymbolicHandle): Expression;
} {
  const expressions = new WeakMap<SymbolicHandle, Expression>();

  function wrap(expr: Expression): SymbolicHandle {
    const handle = Object.freeze({}) as SymbolicHandle;
    expressions.set(handle, expr);
    return handle;
  }

  function requireFree(name: string): void {
    if (ce.lookupDefinition(name))
      throw new Error(`The name \`${name}\` is already defined`);
  }

  function unwrap(handle: SymbolicHandle): Expression {
    const expr = expressions.get(handle);
    if (!expr) throw new TypeError('Unknown symbolic handle');
    // The caller may have assigned a value since the handle was created.
    for (const name of expr.symbols) requireFree(name);
    return expr;
  }

  function operand(value: SymbolicValue): Expression {
    return typeof value === 'number' ? ce.number(value) : unwrap(value);
  }

  return {
    owns(value): value is SymbolicHandle {
      return expressions.has(value as SymbolicHandle);
    },
    unwrap,
    requireFree,
    symbol(name) {
      requireFree(name);
      const expr = ce.symbol(name);
      if (!isSymbol(expr, name))
        throw new Error(`Cannot use \`${name}\` as a free symbol`);
      return wrap(expr);
    },
    add: (a, b) => wrap(operand(a).add(operand(b))),
    // Expression.mul() distributes over sums. Preserve the product until
    // the program explicitly requests expansion, as Multiply does.
    multiply: (a, b) => wrap(mulFactoredArray([operand(a), operand(b)], true)),
    simplify: (value) => wrap(operand(value).simplify()),
    expand: (value) => wrap(expand(operand(value))),
  };
}
