import type { Expression } from '../global-types.js';
import { asBigint } from './numerics.js';
import { isFunction, isString, isSymbol, sym } from './type-guards.js';

/**
 * The operands of the `Symbol` call `x`, also when it is qualified
 * (`std::symbol(nm)` is `Apply(Module(Symbol), nm)`). `undefined` for another
 * expression.
 */
export function nameCallParts(
  x: Expression
): readonly Expression[] | undefined {
  if (!isFunction(x)) return undefined;
  if (x.operator === 'Symbol') return x.ops;
  if (
    x.operator === 'Apply' &&
    isFunction(x.op1, 'Module') &&
    x.op1.nops === 1 &&
    isSymbol(x.op1.op1, 'Symbol')
  )
    return x.ops.slice(1);
  return undefined;
}

/** The depth of the calls of `readingNames()` that are running. */
let namesRead = 0;

/**
 * The value of `f()`, where the evaluation of a `Symbol` call gives the
 * symbol that it makes, not its value. A formula operator evaluates a list
 * of variables this way (`solve(eqs, ...[symbol("x{k}") for k in 1..2])`):
 * a variable is a name. `f` must be synchronous.
 */
export function readingNames<T>(f: () => T): T {
  namesRead += 1;
  try {
    return f();
  } finally {
    namesRead -= 1;
  }
}

/** Whether a `Symbol` call evaluates to its symbol (`readingNames()`). */
export function readsNames(): boolean {
  return namesRead > 0;
}

/**
 * The symbol whose name the operands `ops` of a `Symbol` call make, not its
 * value: the formula of `D` or `Integrate` reads it as a variable, and the
 * evaluation of the call reads its value.
 *
 * Each operand that is not a symbol is evaluated (`"x{k}"`, `String(nm)`):
 * its error is the result, and a value that is not a string, a symbol or an
 * integer is a type error. A symbol operand gives its value when that value
 * is a string (`Symbol(nm)` with `nm = "x"` is `x`), or an integer after the
 * first operand (`Symbol("x", k)` with `k = 2` is `x2`: a name does not start
 * with a digit), and its own name otherwise. The symbol operand is not
 * canonicalized, so reading its value does not declare it. The symbol is
 * made in the current context, so the name is resolved as if dynamically
 * scoped.
 */
export function symbolOfNameCall(ops: readonly Expression[]): Expression {
  const ce = ops[0].engine;
  let result = '';
  for (const [i, x] of ops.entries()) {
    const name = sym(x);
    if (name === undefined) {
      const value = x.evaluate();
      if (isFunction(value, 'Error')) return value;
      const text =
        sym(value) ??
        (isString(value) ? value.string : undefined) ??
        asBigint(value)?.toString();
      // Dropping the operand would make another symbol.
      if (text === undefined)
        return ce.typeError(
          { kind: 'union', types: ['string', 'integer'] },
          value.type,
          value
        );
      result += text;
      continue;
    }
    // The stored value can be another symbol, whose value is the text.
    const value = ce._getSymbolValue(name)?.evaluate();
    const text =
      value === undefined
        ? undefined
        : isString(value)
          ? value.string
          : i > 0
            ? asBigint(value)?.toString()
            : undefined;
    result += text ?? name;
  }
  return ce.symbol(result);
}
