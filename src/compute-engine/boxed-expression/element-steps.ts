/**
 * The element walk of a lazy collection, shared by the synchronous and the
 * asynchronous routes (ROADMAP CE-111.4,
 * `docs/plans/2026-10-31-ce111-4-async-lazy-iterator.md`).
 *
 * A walk is an iterator that yields either an element of the collection or
 * a promise. A promise is the pending application of a callback of the view
 * on the asynchronous route: the driver of the walk awaits it and hands the
 * settled value back with the next `next(value)`, or throws its rejection
 * into the walk with `throw(error)`. A walk on the synchronous route applies
 * its callbacks with no options, so it never yields a promise, and it is an
 * ordinary iterator of elements.
 *
 * No engine-global frame (a broadcast-cell window, the activation of a
 * view, an evaluation context, an operation environment) stays open across
 * a `yield` of a promise: the code that drives a walk opens each frame
 * around one call of `next()` or `throw()`, and the walk suspends, so the
 * call returns, when it yields.
 */

import type { Expression } from '../global-types.js';
import { isThenable } from '../../common/interruptible.js';

/** See the header of this module. */
export type ElementSteps = Iterator<
  Expression | PromiseLike<unknown>,
  undefined,
  unknown
>;

/**
 * The next element of `walk`, as a step of a walk that reads it:
 * `const r = yield* pullElement(walk)`. Each promise that `walk` yields is
 * yielded to the driver of the reader, and its settled value (or its error)
 * is handed back to `walk`. `step` runs each call of `walk.next()` or
 * `walk.throw()` (the reader measures or wraps the synchronous steps of its
 * source with it).
 */
export function* pullElement(
  walk: ElementSteps,
  step: <T>(fn: () => T) => T = (fn) => fn()
): Generator<
  PromiseLike<unknown>,
  IteratorResult<Expression, undefined>,
  unknown
> {
  let r = step(() => walk.next());
  while (!r.done && isThenable(r.value)) {
    let settled: unknown;
    try {
      settled = yield r.value;
    } catch (e) {
      if (walk.throw === undefined) throw e;
      r = step(() => walk.throw!(e));
      continue;
    }
    r = step(() => walk.next(settled));
  }
  return r as IteratorResult<Expression, undefined>;
}

/**
 * A walk that gives the elements of `inner`, with each call of
 * `inner.next()`, `inner.throw()` and `inner.return()` run by `step`, and
 * each element passed through `finish` after its step. A promise that
 * `inner` yields is yielded as it is, outside `step`.
 */
export function* steppedWalk(
  inner: ElementSteps,
  step: <T>(fn: () => T) => T,
  finish?: (element: Expression) => Expression
): Generator<Expression | PromiseLike<unknown>, undefined, unknown> {
  try {
    for (;;) {
      const r = yield* pullElement(inner, step);
      if (r.done) return undefined;
      yield finish === undefined ? r.value : finish(r.value);
    }
  } finally {
    step(() => inner.return?.(undefined));
  }
}

/**
 * The result of `inner`, a computation that yields the promises of its
 * callbacks (the cell of a view at one position), with each call of
 * `inner.next()` and `inner.throw()` run by `step`. Each promise is
 * yielded to the driver outside `step`, and its settled value (or its
 * error) is handed back to `inner`. On the synchronous route `inner` yields
 * nothing, and its first step is its result.
 */
export function* steppedCall<R>(
  inner: Generator<PromiseLike<unknown>, R, unknown>,
  step: <T>(fn: () => T) => T
): Generator<PromiseLike<unknown>, R, unknown> {
  let r = step(() => inner.next());
  try {
    while (!r.done) {
      let settled: unknown;
      try {
        settled = yield r.value;
      } catch (e) {
        r = step(() => inner.throw(e));
        continue;
      }
      r = step(() => inner.next(settled));
    }
  } finally {
    if (!r.done) step(() => inner.return(undefined as R));
  }
  return r.value;
}
