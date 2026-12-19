import type { Expression } from '../global-types.js';
import { isFunction, isSymbol } from './type-guards.js';
import { isLibraryOperator } from '../library-shadowing.js';

/**
 * True when the evaluation of `x` can open a scope: `x` holds a call of a
 * user function or a scoped operator (a binder such as `Sum`, a `Block`, a
 * function literal), or names a user function as an operand that a library
 * operator can apply (`Sort(xs, cmp)`, `Partition(xs, p)`).
 *
 * A type handler must not evaluate such an expression: the scope that the
 * evaluation opens and closes changes the state of the engine
 * (`guardedTypeHandlerCall()`, `operand-descriptor.ts`).
 */
export function opensScope(
  x: Expression,
  seen = new Set<Expression>()
): boolean {
  if (isSymbol(x)) return namesUserFunction(x);
  // A node seen before is a shared operand that does not open a scope: the
  // walk stops at the first one that does.
  if (!isFunction(x) || seen.has(x)) return false;
  seen.add(x);
  return (
    !isLibraryOperator(x) ||
    x.operatorDefinition?.scoped === true ||
    x.ops.some((op) => opensScope(op, seen))
  );
}

/**
 * True when the evaluation of `x` can call a user function: `x` holds a call
 * of an operator that is not one of the library, or names a user function as
 * an operand that a library operator can apply (`Map(f, xs)`). The body of a
 * function literal is read too, but the literal alone (`Map(x ↦ 2x, xs)`)
 * does not make the answer true: it cannot be recursive. The value of a
 * symbol is not read: the answer is false for a variable that holds a lazy
 * `Map(f, xs)`, whose evaluation calls `f`.
 *
 * Pass the same set `seen` to check several expressions until one answer is
 * true: a node of it is not read again.
 */
export function callsUserFunction(
  x: Expression,
  seen = new Set<Expression>()
): boolean {
  if (isSymbol(x)) {
    const operatorDefinition = x.operatorDefinition;
    if (operatorDefinition === undefined) return namesUserFunction(x);
    // An operator that the host declared is not a function of the library,
    // by its name (`Map(src, xs)`) as in a call (`src(1)`).
    return !isLibraryOperator({
      operator: x.symbol,
      operatorDefinition,
      valueDefinition: undefined,
      engine: x.engine,
    });
  }
  if (!isFunction(x) || seen.has(x)) return false;
  seen.add(x);
  // Written-out data holds no call. The test is also true for a list that
  // holds its numbers unboxed, whose operands are costly to read.
  if (x._isLiteralData()) return false;
  return (
    !isLibraryOperator(x) || x.ops.some((op) => callsUserFunction(op, seen))
  );
}

/** True when the symbol `x` names a user function: a variable whose value
 * is a function (a `DefineFunction`, an Epsil `f(x) = …`), or an operator
 * that is not one of the library. A symbol that names a library operator
 * (`Greater`) is false. */
function namesUserFunction(x: Expression): boolean {
  const def = x.operatorDefinition;
  if (def !== undefined) return def.isUserFunctionDefinition;
  return x.valueDefinition !== undefined && x.type.matches('function');
}
