import type { Expression } from '../global-types.js';
import { constructMath, isMathematicalLetter } from '../mathematical-scope.js';
import { isLibraryOperator, libraryFn } from '../library-shadowing.js';
import { isFunction, isNumber, isSymbol } from './type-guards.js';

/** Only arithmetic data, never a user call, binder or deferred operand. */
function arithmetic(x: Expression): boolean {
  switch (x.operator) {
    case 'Add':
    case 'Multiply':
    case 'Power':
    case 'Negate':
    case 'Divide':
      return isLibraryOperator(x);
    default:
      return false;
  }
}

// Transform each distinct node once. Preserve untouched paths and never
// expose a lazy collection's elements while looking for a letter.
function mapLetters(
  root: Expression,
  letter: (x: Expression & { symbol: string }) => Expression
): Expression {
  const done = new Map<Expression, Expression>();
  const pending = [root];
  while (pending.length) {
    const x = pending[pending.length - 1];
    if (!done.has(x)) {
      if (isSymbol(x)) done.set(x, letter(x));
      else if (isFunction(x) && arithmetic(x)) {
        const before = pending.length;
        for (const child of x.ops) if (!done.has(child)) pending.push(child);
        if (pending.length !== before) continue;
        done.set(
          x,
          x.ops.some((y) => done.get(y) !== y)
            ? libraryFn<Expression>(
                x.engine,
                x.operator,
                x.ops.map((y) => done.get(y)!)
              )
            : x
        );
      } else done.set(x, x);
    }
    pending.pop();
  }
  return done.get(root)!;
}

/** Open just the free mathematical occurrences. The value of a name
 * obtained during the subsequent evaluation stays a value. */
export function openPolynomial(
  value: Expression,
  lookup?: (name: string) => Expression | undefined
): Expression {
  function open(x: Expression & { symbol: string }) {
    if (!isMathematicalLetter(x)) return x;
    return lookup?.(x.symbol) ?? x.engine.symbol(x.symbol);
  }
  if (isSymbol(value)) return open(value);
  if (!isFunction(value) || !arithmetic(value)) return value;
  return mapLetters(value, open);
}

/** A producer has already chosen its mathematical variables. Only admit
 * a scalar polynomial if every remaining occurrence has a known role. */
function isScalarPolynomial(
  target: Expression,
  accepts: (x: Expression & { symbol: string }) => boolean
): boolean {
  if (!isFunction(target) && !isSymbol(target)) return false;
  const system = target.engine._evalContextStack[0].lexicalScope;
  let found = false;
  const seen = new Set<Expression>();
  const stack: Expression[] = [target];
  while (stack.length) {
    const x = stack.pop()!;
    if (seen.has(x)) continue;
    seen.add(x);
    if (isSymbol(x)) {
      if (system.bindings.has(x.symbol) || !accepts(x)) return false;
      found = true;
    } else if (isFunction(x) && arithmetic(x)) {
      if (
        x.operator === 'Power' &&
        (!isNumber(x.op2) ||
          !Number.isSafeInteger(x.op2.re) ||
          x.op2.re < 0 ||
          x.op2.im !== 0)
      )
        return false;
      if (x.operator === 'Divide' && !isNumber(x.op2)) return false;
      for (const child of x.ops) stack.push(child);
    } else if (!isNumber(x)) return false;
  }
  return found;
}

/** A factor can be built from a variable name without its occurrence.
 * Construct it with the same home as the prepared polynomial. */
export function factorInMathScope(
  target: Expression,
  variable: string | undefined,
  factor: (x: Expression) => Expression
): Expression {
  if (
    !isScalarPolynomial(
      target,
      (x) => x.symbol === variable || isMathematicalLetter(x)
    )
  )
    return factor(target);
  const ce = target.engine;
  return constructMath(ce, () =>
    factor(
      mapLetters(target, (x) =>
        isMathematicalLetter(x) ? x : ce.symbol(x.symbol)
      )
    )
  );
}
