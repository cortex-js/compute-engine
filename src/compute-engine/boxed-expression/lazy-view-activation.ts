/**
 * The record of the activation that each lazy collection keeps, and the read
 * of a collection in it (`lazy-view-context.ts` makes the records).
 *
 * This module imports only types, so that `implicit-variable-rule.ts`, which
 * `lazy-view-context.ts` imports through `binders.ts`, can read the records.
 */

import type { Expression, IComputeEngine, Scope } from '../global-types.js';

/** One frame of the engine's evaluation-context stack. */
export type EvalContext = IComputeEngine['_evalContextStack'][number];

/**
 * The activation of each lazy collection. `null` records a collection made
 * outside every activation: it is read in the context of its reader, which
 * resolves the same names (rule 1: a name resolves from its home scope).
 */
export const LAZY_VIEW_RECORDS = new WeakMap<Expression, Scope | null>();

/** The activation that the lazy collection `expr` keeps, or `undefined`. */
export function lazyViewActivationOf(expr: Expression): Scope | undefined {
  return LAZY_VIEW_RECORDS.get(expr) ?? undefined;
}

/** The context that a read of `expr` pushes, or `undefined` when the read
 * runs in the current context: `expr` has no activation, or the reader is
 * in it. `BoxedFunction.evaluate()` calls this function and `inContext()`
 * itself, not `inLazyViewContext()`: most evaluations push no context, and
 * the frames of the two functions would be on the JavaScript stack at every
 * level of a recursion. */
export function readContext(
  expr: Expression,
  stack: ReadonlyArray<EvalContext>
): EvalContext | undefined {
  const scope = LAZY_VIEW_RECORDS.get(expr);
  return scope == null ? undefined : contextOfScope(scope, stack);
}

/** The context that a read in `scope` pushes, or `undefined` when `scope` is
 * the current lexical scope. */
export function contextOfScope(
  scope: Scope,
  stack: ReadonlyArray<EvalContext>
): EvalContext | undefined {
  const top = stack[stack.length - 1];
  if (top === undefined || top.lexicalScope === scope) return undefined;
  return {
    lexicalScope: scope,
    name: 'lazy-view',
    assumptions: top.assumptions,
    assumedValues: top.assumedValues,
    _uncounted: true,
  } as EvalContext;
}

/**
 * Run `fn`, a read of the collection `expr`, with the activation of `expr`
 * as the lexical scope. A collection with no activation runs `fn` in the
 * current context.
 */
export function inLazyViewContext<T>(expr: Expression, fn: () => T): T {
  const ce = expr.engine as unknown as IComputeEngine;
  return inContext(ce, readContext(expr, ce._evalContextStack), fn);
}

/** Run `fn` with `context` on the evaluation-context stack. With no
 * `context`, run `fn` in the current context. */
export function inContext<T>(
  ce: IComputeEngine,
  context: EvalContext | undefined,
  fn: () => T
): T {
  if (context === undefined) return fn();
  const stack = ce._evalContextStack;
  stack.push(context);
  try {
    return fn();
  } finally {
    const i = stack.lastIndexOf(context);
    if (i >= 0) stack.splice(i, 1);
  }
}
