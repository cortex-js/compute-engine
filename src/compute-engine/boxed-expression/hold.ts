import type { Expression } from '../global-types.js';

import {
  flatten,
  flattenKeepingNotationalProducts,
  type FlattenOperator,
} from './flatten.js';
import {
  isFunction,
  isContinuationOperand,
  containsContinuationOperand,
} from './type-guards.js';
import { EventLoopPacer } from '../../common/cooperative-steps.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { CancellationError } from '../../common/interruptible.js';

/** Apply the function `f` to each operand of the expression `expr`,
 * account for the 'lazy' property of the operator definition:
 *
 * Account for `Hold`, `ReleaseHold`, `Sequence`, `Symbol` and `Nothing`.
 *
 * The operands of a lazy operator are returned as they are, except a forced
 * operand of `IsSame` (`ReleaseHold(x)` or `Evaluate(x)`, see
 * `hasForcedOperand()`), which is replaced by `f` of its canonical form.
 *
 * If `f` returns `null`, the element is not added to the result
 *
 * The second argument of `f` is the position of the operand in `expr.ops`,
 * the operands as written before any flattening. An operand unwrapped from
 * `ReleaseHold` has the position of the `ReleaseHold` wrapper. An operand
 * lifted out of a nested application of an associative operator, or out of
 * a `Sequence`, has the position `-1`: it does not occupy a position of
 * `expr.ops` by itself. The operand objects cannot give the position (with
 * `indexOf`), because the same interned object (a symbol, a small integer)
 * can occur at more than one position.
 */
export function holdMap(
  expr: Expression,
  f: (x: Expression, index: number) => Expression | null
): ReadonlyArray<Expression> {
  if (!isFunction(expr)) return [];

  let xs = expr.ops;

  const def = expr.operatorDefinition;

  if (!def || xs.length === 0) return xs;

  // f(a, f(b, c), d) -> f(a, b, c, d)
  // Ellipsis fold barrier: a `ContinuationPlaceholder` operand marks a
  // notational sum/product; do not lift nested associative operands (it would
  // tear a coefficient out of an anchor like the `2n` in `Multiply(2, n)`).
  const hasContinuation = xs.some((x) => isContinuationOperand(x));
  let positions: ReadonlyArray<number> | undefined;
  if (def?.associative && !hasContinuation)
    [xs, positions] = flattenWithPositions(xs, expr);

  //
  // Apply the hold as necessary
  //
  if (def.lazy) {
    if (!hasForcedOperand(expr, xs)) return xs;
    const forced: Expression[] = [];
    for (const [k, x] of xs.entries()) {
      if (!isForcedOperand(x)) forced.push(x);
      else {
        const y = f(x.canonical, positions?.[k] ?? k);
        if (y !== null) forced.push(y);
      }
    }
    return forced;
  }

  // An operand whose role is not `value` (the `operands` handler of the
  // definition: a `statement`) is handed over as it is, as a `Hold` operand
  // is.
  const roles = def.operandRoles(expr.ops);
  const result: Expression[] = [];
  for (const [k, x] of xs.entries()) {
    const h = x.operator;
    const position = positions?.[k] ?? k;
    if (h === 'Hold' || !isValueRole(roles, position)) result.push(x);
    else {
      const op = h === 'ReleaseHold' && isFunction(x) ? x.op1 : x;
      if (op) {
        const y = f(op, position);
        if (y !== null) result.push(y);
      }
    }
  }
  return def?.associative && !hasContinuation
    ? flattenOperands(result, expr)
    : result;
}

/** The asynchronous twin of `holdMap()`. The second argument of `f` is the
 * position of the operand in `expr.ops`, as for `holdMap()`.
 *
 * An `await` of `f` gives a turn to the microtasks only: the event loop
 * runs no timer, no input and no rendering until the walk ends. So, when
 * about 8 ms passed since the walk started or since the last turn, the
 * walk waits for a macrotask (`EventLoopPacer`) before the next operand.
 * After that wait, an aborted `signal` stops the walk with a
 * `CancellationError` whose `cause` is the reason of the signal. A
 * `Tuple` or another operator that is not lazy with many slow operands
 * then lets a timer run, and an abort that a timer makes is seen within a
 * slice.
 *
 * `inContext` runs a function in the evaluation context of the caller
 * (`engine.withEvaluationContext()`). The walk recognizes and canonicalizes
 * a forced operand of `IsSame` in it. */
export async function holdMapAsync(
  expr: Expression,
  f: (x: Expression, index: number) => Promise<Expression | null>,
  signal?: AbortSignal,
  inContext: <T>(fn: () => T) => T = (fn) => fn()
): Promise<ReadonlyArray<Expression>> {
  if (!isFunction(expr)) return [];

  let xs = expr.ops;

  const def = expr.operatorDefinition;

  if (!def || xs.length === 0) return xs;

  // f(a, f(b, c), d) -> f(a, b, c, d)
  // Ellipsis fold barrier (see `holdMap`): a `ContinuationPlaceholder` operand
  // marks a notational sum/product; keep nested associative anchors intact.
  const hasContinuation = xs.some((x) => isContinuationOperand(x));
  let positions: ReadonlyArray<number> | undefined;
  if (def?.associative && !hasContinuation)
    [xs, positions] = flattenWithPositions(xs, expr);

  //
  // Apply the hold as necessary
  //
  // A forced operand is recognized and canonicalized in the evaluation
  // context (`inContext`): after an `await`, the context of the evaluation is
  // no longer installed, and a raw operand would be bound in another scope.
  if (def.lazy) {
    if (!inContext(() => hasForcedOperand(expr, xs))) return xs;
    const forced: Expression[] = [];
    for (const [k, x] of xs.entries()) {
      const op = inContext(() => (isForcedOperand(x) ? x.canonical : null));
      if (op === null) forced.push(x);
      else {
        const y = await f(op, positions?.[k] ?? k);
        if (y !== null) forced.push(y);
      }
    }
    return forced;
  }

  // An operand whose role is not `value` is handed over as it is (see
  // `holdMap`).
  const roles = def.operandRoles(expr.ops);
  const result: Expression[] = [];
  const pacer = new EventLoopPacer();
  for (const [k, x] of xs.entries()) {
    const h = x.operator;
    const position = positions?.[k] ?? k;
    if (h === 'Hold' || !isValueRole(roles, position)) result.push(x);
    else {
      const op = h === 'ReleaseHold' && isFunction(x) ? x.op1 : x;
      if (op) {
        const y = await f(op, position);
        if (y !== null) result.push(y);
      }
    }
    if (pacer.due) {
      await pacer.pace();
      if (signal?.aborted)
        throw new CancellationError({ cause: signal.reason });
    }
  }
  return def?.associative && !hasContinuation
    ? flattenOperands(result, expr)
    : result;
}

/** Whether `x`, an operand of an operator that forces its operands
 * (`hasForcedOperand()`), is forced: its operator is `ReleaseHold` or
 * `Evaluate`. A forced operand is evaluated in the current scope before the
 * handler runs, and the handler gets its value (`IsSame(Evaluate(a), 0)`
 * compares the value of `a`). Only an operand itself is forced, not an
 * expression nested in it. */
function isForcedOperand(x: Expression): boolean {
  const h = x.operator;
  return (
    (h === 'ReleaseHold' || h === 'Evaluate') &&
    isFunction(x) &&
    isLibraryOperator(x, h)
  );
}

/** Whether an operand of the lazy application `expr`, whose operands after
 * flattening are `xs`, is forced (`isForcedOperand()`).
 *
 * Only `IsSame` forces its operands: it holds them to compare them as
 * written, and never evaluates them itself. Another lazy operator holds an
 * operand to evaluate it later, under a context that it sets up first (the
 * scope of a `Block` with the statements before the operand, the index of a
 * `Sum`, the seed of `WithRandomSeed`), so a `ReleaseHold` or an `Evaluate`
 * operand there is evaluated by the operator, in that context. */
function hasForcedOperand(
  expr: Expression,
  xs: ReadonlyArray<Expression>
): boolean {
  return isLibraryOperator(expr, 'IsSame') && xs.some(isForcedOperand);
}

/** Whether the operand at `position` of `expr.ops` is evaluated before the
 * handler: its role in `roles` is `value`. Every operand is a value when the
 * definition has no `operands` handler (`roles` is `undefined`), and an
 * operand lifted out of a nested application (`position` is `-1`) is a
 * value. */
export function isValueRole(
  roles: ReadonlyArray<string> | undefined,
  position: number
): boolean {
  return roles === undefined || position < 0 || roles[position] === 'value';
}

/**
 * Lift the nested applications of `operator` and the `Sequence` operands of
 * `xs`, as `flatten()` does (a nested application is a call of the same
 * definition as the call `operator`: see `FlattenOperator`), but keep a
 * nested product with a direct `ContinuationPlaceholder` operand
 * (`2 · 4 · … · 2n`) whole. Such a product
 * is a notation, not an arithmetic value: when its operands are lifted into
 * the enclosing product, the last sample `2n` becomes the two factors `2` and
 * `n`, and `3(2 · 4 · … · 2n)` evaluates to `3 · 2 · 4 · … · 2 · n`. The
 * canonical form of `Multiply` keeps such a product whole for the same
 * reason (`canonicalMultiply()`, `arithmetic-mul-div.ts`). (ROADMAP CE-462.)
 */
function flattenOperands(
  xs: ReadonlyArray<Expression>,
  operator: FlattenOperator
): ReadonlyArray<Expression> {
  if (xs.some((x) => containsContinuationOperand(x)))
    return flattenKeepingNotationalProducts(xs, operator);
  return flatten(xs, operator, false);
}

/**
 * `flattenOperands(xs, operator)`, and for each resulting operand its
 * position in `xs`: the index of an operand that is kept as it is, and `-1`
 * for an operand lifted out of a nested `operator` application or a
 * `Sequence` (or the skipped `Nothing`, which has no result operand).
 * `flattenOperands` treats each operand by itself, so flattening the
 * operands one by one gives the same list as flattening them all at once.
 */
function flattenWithPositions(
  xs: ReadonlyArray<Expression>,
  operator: FlattenOperator
): [ReadonlyArray<Expression>, ReadonlyArray<number> | undefined] {
  const flat = flattenOperands(xs, operator);
  // Nothing to flatten: the positions are the indexes.
  if (flat === xs) return [xs, undefined];
  const ys: Expression[] = [];
  const positions: number[] = [];
  for (const [i, x] of xs.entries()) {
    const parts = flattenOperands([x], operator);
    const kept = parts.length === 1 && parts[0] === x;
    for (const y of parts) {
      ys.push(y);
      positions.push(kept ? i : -1);
    }
  }
  return [ys, positions];
}
