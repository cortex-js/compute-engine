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
 * `walk`, a generator whose body begins with `yield* opened()`, run to that
 * `yield`: its `try` is entered, so a `return()` before the first pull runs
 * its `finally`. A `return()` on a generator that never ran skips its body,
 * and a walk that holds the walk of a source, or an iterator of the host,
 * would leave it open (rule 6 of
 * `docs/plans/2026-10-31-ce111-4-async-lazy-iterator.md`).
 */
function started<G extends Generator<unknown, unknown, unknown>>(walk: G): G {
  walk.next();
  return walk;
}

/** The step at which `started()` stops a walk. */
function* opened(): Generator<never, void, unknown> {
  yield undefined as never;
}

/**
 * The walks made by `fn` (`noteOpenedWalk()`), and its result. When `fn`
 * throws, these walks are closed. A walk of a view keeps the walks that its
 * handler opened when it made it, and closes them when it is closed
 * (`steppedWalk()`), also when it is closed before its first pull: the
 * handler opened them, and its own walk, which would close them, never ran.
 */
export function openingWalks<T>(fn: () => T): [T, ElementSteps[]] {
  const outer = openingFrame;
  const opened: ElementSteps[] = [];
  openingFrame = opened;
  let result: T;
  try {
    result = fn();
  } catch (e) {
    openingFrame = outer;
    closeWalks(opened);
    throw e;
  }
  openingFrame = outer;
  return [result, opened];
}

/** The walks made in the current call of `openingWalks()`. */
let openingFrame: ElementSteps[] | undefined;

/** Record `walk` in the current call of `openingWalks()`, if any. */
export function noteOpenedWalk(walk: ElementSteps): void {
  openingFrame?.push(walk);
}

/** Close each walk of `walks`. Closing a finished walk does nothing. */
function closeWalks(walks: ReadonlyArray<ElementSteps>): void {
  for (const walk of walks) walk.return?.(undefined);
}

/**
 * A walk that gives the elements of `inner`, with each call of
 * `inner.next()`, `inner.throw()` and `inner.return()` run by `step`, and
 * each element passed through `finish` after its step. A promise that
 * `inner` yields is yielded as it is, outside `step`. When the walk is
 * closed, also before its first pull, it closes `inner`, then the walks of
 * `owned` (`openingWalks()`).
 */
export function steppedWalk(
  inner: ElementSteps,
  step: <T>(fn: () => T) => T,
  finish?: (element: Expression) => Expression,
  owned?: ReadonlyArray<ElementSteps>
): Generator<Expression | PromiseLike<unknown>, undefined, unknown> {
  return started(
    (function* () {
      try {
        yield* opened();
        for (;;) {
          const r = yield* pullElement(inner, step);
          if (r.done) return undefined;
          yield finish === undefined ? r.value : finish(r.value);
        }
      } finally {
        try {
          step(() => inner.return?.(undefined));
        } finally {
          if (owned !== undefined) closeWalks(owned);
        }
      }
    })()
  );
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

/**
 * The walk of `iterator`, the asynchronous iterator that the
 * `asyncIterator` handler of a host collection returned
 * (`types-definitions.ts`): each step yields the promise of one `next()`,
 * whose settled result gives the element that the walk yields next. When
 * the walk is closed before the iterator ended (a reader that stops early,
 * an abort or an error thrown into the walk), it calls `return()` on the
 * iterator, and does not await it (rule 6 of
 * `docs/plans/2026-10-31-ce111-4-async-lazy-iterator.md`). A `next()` that
 * throws or rejects ends the iterator: the error goes to the reader, and
 * `return()` is not called, as `for await` does.
 */
export function asyncIteratorSteps(
  iterator: AsyncIterator<Expression, undefined>
): Generator<Expression | PromiseLike<unknown>, undefined, unknown> {
  return started(iteratorSteps(iterator));
}

/** The body of `asyncIteratorSteps()`. */
function* iteratorSteps(
  iterator: AsyncIterator<Expression, undefined>
): Generator<Expression | PromiseLike<unknown>, undefined, unknown> {
  let open = true;
  try {
    yield* opened();
    for (;;) {
      let pending: PromiseLike<IteratorResult<Expression, undefined>>;
      try {
        // The rejection marks the iterator ended before any driver sees
        // it: a driver that throws it into the walk, and one that awaits it
        // outside the walk and then closes the walk (`runAsync()`).
        pending = Promise.resolve(iterator.next()).then(undefined, (e) => {
          open = false;
          throw e;
        });
      } catch (e) {
        open = false;
        throw e;
      }
      const r = (yield pending) as IteratorResult<Expression, undefined>;
      if (r.done) {
        open = false;
        return undefined;
      }
      yield r.value;
    }
  } finally {
    if (open) closeAsyncIterator(iterator);
  }
}

/** Call `return()` on `iterator`, if it has one, without awaiting it. An
 * error of `return()` is dropped: the walk is closed because the reader
 * stopped, and an error of the reader is the one that it reports. */
function closeAsyncIterator(iterator: AsyncIterator<Expression, undefined>) {
  try {
    const closing = iterator.return?.(undefined);
    if (isThenable(closing)) closing.then(undefined, () => {});
  } catch {
    // See above.
  }
}

/**
 * The element at a position, read with the `atAsync` handler of a host
 * collection (`types-definitions.ts`), as a computation that yields the
 * promise of the handler: `read` calls the handler. On the asynchronous
 * route the driver awaits the promise and hands back its settled value.
 */
export function* promisedElementSteps(
  read: () => PromiseLike<Expression | undefined>
): Generator<PromiseLike<unknown>, Expression | undefined, unknown> {
  return (yield read()) as Expression | undefined;
}
