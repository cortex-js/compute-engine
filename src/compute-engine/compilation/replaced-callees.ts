// The functions that the calls of an expression reach through a variable of
// a program that a later program declared again.

import type {
  BoxedDefinition,
  BoxedValueDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import {
  callableBindingInContext,
  hasReplacedVariables,
} from '../boxed-expression/binders.js';
import {
  freeBinding,
  isDictionary,
  isFunction,
  isNumber,
  isObject,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { holdsFunction } from '../boxed-expression/definition-guards.js';
import { DefinitionRestorePoint } from '../boxed-expression/definition-restore-point.js';
import { isWildcardFunctionType } from '../../common/type/utils.js';
import { CompileDeclineError } from './diagnostics.js';

/**
 * The binding that the interpreter reads for `name`, the head of a call or a
 * function named as an operand, when it is not `own`, the definition that the
 * occurrence was boxed with: a later program declared the variable again in
 * the same scope. `undefined` otherwise.
 *
 * After `let f = (x) => x + 1` and `function g(u: real) { f(u) }`, a later
 * `let f = (x) => x + 100` makes a new definition of `f`. The call `f(u)` in
 * the body of `g` keeps the first one, and its evaluation reads the new one
 * (`callableBindingInContext()`).
 */
export function replacedCallee(
  ce: ComputeEngine,
  name: string,
  own: BoxedValueDefinition | undefined
): BoxedDefinition | undefined {
  if (!own?._programVariable || !hasReplacedVariables(ce)) return undefined;
  const current = callableBindingInContext(ce, name, { value: own });
  if (current === undefined) return undefined;
  return 'value' in current && current.value === own ? undefined : current;
}

/** The function literal that `def` holds, or `undefined`. */
export function literalOfBinding(
  def: BoxedDefinition | undefined
): Expression | undefined {
  if (def === undefined) return undefined;
  const literal =
    'operator' in def
      ? (def.operator as { _lambdaLiteral?: Expression })._lambdaLiteral
      : def.value.value;
  return isFunction(literal, 'Function') ? literal : undefined;
}

/** Whether the function of `current` can be compiled as the value of `own`,
 * the definition it replaced: the compiler reads the declared type of `own`
 * for the call. The type `function` (a `let` with no annotation) states no
 * parameter and no result, so any function whose literal states its own types
 * can be its value. The literal does not state the parameter types of an
 * annotated variable (`let f: (real) -> real = (x) => x`). */
function standsFor(
  own: BoxedValueDefinition,
  current: BoxedDefinition
): boolean {
  // The value of a constant cannot be written (`withCurrentCallees()`).
  if (own.isConstant) return false;
  if (
    'value' in current &&
    own.type.toString() === current.value.type.toString()
  )
    return true;
  return (
    isWildcardFunctionType(own.type.type) &&
    ('operator' in current || current.value.inferredType)
  );
}

/**
 * The replaced definitions that the calls of `expr` were boxed with
 * (`replacedCallee()`), each with the function that the interpreter calls
 * now: in `expr`, in the bodies of the functions that it reaches and in the
 * values that it reads. A `CompileDeclineError` when the current definition
 * has no function that can stand for the replaced one.
 */
function replacedCallees(
  expr: Expression
): Map<BoxedValueDefinition, Expression> | CompileDeclineError {
  const ce = expr.engine;
  const result = new Map<BoxedValueDefinition, Expression>();
  const seen = new Set<object>();
  const stack: Expression[] = [expr];
  while (stack.length > 0) {
    const e = stack.pop()!;
    if (seen.has(e)) continue;
    seen.add(e);
    if (isDictionary(e)) {
      for (const x of e.values) stack.push(x);
      continue;
    }
    if (isObject(e)) {
      for (const x of e._slots.values()) stack.push(x);
      continue;
    }
    const call = isFunction(e);
    if (!call && !isSymbol(e)) continue;
    // The elements of a list of numbers read no name.
    if (call && e._numericStore === undefined)
      for (const x of e.ops) if (!isNumber(x)) stack.push(x);

    const name = call ? e.operator : e.symbol;
    const current = replacedCallee(ce, name, e.valueDefinition);
    if (current !== undefined) {
      const own = e.valueDefinition!;
      if (!call && !holdsFunction(current) && !holdsFunction({ value: own })) {
        // A variable that is not a function: only its value can hold a call.
        if ('value' in current && current.value.value !== undefined)
          stack.push(current.value.value);
        continue;
      }
      if (seen.has(own)) continue;
      seen.add(own);
      const literal = literalOfBinding(current);
      if (literal === undefined || !standsFor(own, current)) {
        return new CompileDeclineError({
          code: 'compile-error',
          kind: 'capability',
          binding: name,
          message:
            `Could not compile: \`${name}\` was declared again after a ` +
            `function that uses it was defined, and its new definition ` +
            (literal === undefined
              ? `is not a single function.`
              : `has another declared type.`) +
            ` Define the function that uses \`${name}\` again.`,
        });
      }
      if (own.storedValue !== literal) result.set(own, literal);
      stack.push(literal);
      continue;
    }

    const free = freeBinding(e);
    const operator =
      e.operatorDefinition ??
      (free !== undefined && 'operator' in free ? free.operator : undefined);
    const value =
      e.valueDefinition ??
      (free !== undefined && 'value' in free ? free.value : undefined);
    if (operator !== undefined && !seen.has(operator)) {
      seen.add(operator);
      const literal = literalOfBinding({ operator });
      if (literal !== undefined) stack.push(literal);
    }
    if (value !== undefined && !seen.has(value)) {
      seen.add(value);
      const held = value.value;
      if (held !== undefined && !isNumber(held)) stack.push(held);
    }
  }
  return result;
}

/**
 * Run `fn`, one compilation of `expr`, with each replaced definition that
 * its calls were boxed with (`replacedCallees()`) holding the function that
 * the interpreter calls now. The compiler reads the definition of a call in
 * many places (its literal, its type, its captures), and each one then reads
 * the current function, as after an assignment to the variable.
 *
 * A `DefinitionRestorePoint` puts back the whole state of the definition: the
 * setter also records the types of the captured symbols again, which must
 * stay those of the first function (`capturedTypesWidened()`). The setter
 * and the event after the restore move the cache generation, so nothing
 * cached with one function is read with the other. The result is the
 * `CompileDeclineError`, and `fn` is not run, when no function can stand for
 * a replaced definition.
 */
export function withCurrentCallees<T>(
  expr: Expression,
  fn: () => T
): T | CompileDeclineError {
  const ce = expr.engine;
  if (!hasReplacedVariables(ce)) return fn();
  const replaced = replacedCallees(expr);
  if (replaced instanceof CompileDeclineError) return replaced;
  if (replaced.size === 0) return fn();
  const point = new DefinitionRestorePoint(ce);
  try {
    // The point is open for these writes only: a write of `fn` on another
    // definition (an inferred type) stays.
    point.open();
    try {
      for (const [def, literal] of replaced) def.value = literal;
    } finally {
      point.close();
    }
    return fn();
  } finally {
    point.restore();
    ce._noteStateEvent({
      kind: 'type-write',
      callableBefore: true,
      callableAfter: true,
    });
  }
}
