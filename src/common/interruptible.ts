/**
 * Machine-readable reason a `CancellationError` was thrown.
 *
 * These are the engine's own cap-breach codes; the union is intentionally
 * **extendable** (new caps add a member). An `AbortSignal`-driven cancellation
 * instead carries the signal's `reason` through `cause`, which may be any
 * value, so consumers should treat an unrecognized `cause` as opaque.
 *
 *  - `'timeout'`: an enclosing `ce.withTimeLimit(...)` span's deadline was
 *    exceeded.
 *  - `'step-budget'`: an enclosing `ce.withStepBudget(...)` span (or an
 *    internal step budget) was spent — a deterministic budget, not the clock.
 *  - `'allocation-limit'`: a span with an allocation limit
 *    (`ce.withAllocationLimit(...)`, or a run with the `allocationLimit`
 *    option of `executeEpsil()`) made collections with more elements in
 *    total than the limit (see `AllocationBudget`).
 *  - `'iteration-limit-exceeded'`: a loop/iterator exceeded
 *    `engine.iterationLimit`.
 *  - `'recursion-depth-exceeded'`: user-function recursion exceeded
 *    `engine.recursionLimit`.
 */
export type CancellationCause =
  | 'timeout'
  | 'step-budget'
  | 'allocation-limit'
  | 'iteration-limit-exceeded'
  | 'recursion-depth-exceeded';

/**
 * The engine's deadline state.
 *
 * A deadline is armed only by entering a span (`ce.withTimeLimit(...)`). The
 * frame is immutable: entering a span creates a new frame; exiting restores
 * the saved previous frame object.
 *
 *  - `at`: ms timestamp beyond which execution should not proceed, on the
 *    clock of the frame (`frameNow()`): `Date.now()`, minus the paused time
 *    of `paused` when the frame belongs to a debug run.
 *  - `owner`: label of the span whose deadline is the EFFECTIVE one (i.e. the
 *    span that owns `at`). `undefined` for an unlabelled span.
 *  - `spans`: labels of all active spans, outermost first. Unlabelled spans
 *    contribute nothing.
 *  - `budgets`: the step budgets of the active spans that have one,
 *    outermost first (see `StepBudget`).
 *  - `allocation`: the allocation budget of the innermost span that has one
 *    (see `AllocationBudget`). A span with no budget of its own keeps the
 *    budget of the enclosing frame.
 *  - `derivative`: the budget of nodes for the differentiations of the
 *    innermost span that has one (see `DerivativeBudget`), kept by a span
 *    with no such budget of its own, as `allocation` is.
 */
export interface DeadlineFrame {
  at: number;
  owner?: string;
  spans: string[];
  budgets?: StepBudget[];
  allocation?: AllocationBudget;
  derivative?: DerivativeBudget;
  /**
   * The pause clock of the debug run that the frame belongs to (see
   * `PauseClock`). The frame's clock is `Date.now()` minus the paused time
   * of the run, so the time a debugger keeps the run paused does not count
   * against `at`. Absent: the clock is `Date.now()`.
   */
  paused?: PauseClock;
  /**
   * Scratch counter for a strided deadline check (`checkDeadlineEvery`, and
   * the canonicalization walk in `boxed-expression/box.ts`). Several walks
   * share it; each checks when the counter reaches a multiple of its stride,
   * and every stride is a power of two.
   *
   * It lives on the FRAME rather than in a module-level variable so the stride
   * counts the nodes of the span that armed it, and only those. A module-level
   * counter is shared by every engine in the process, so a nested
   * canonicalization on a DIFFERENT engine — reachable because a canonical
   * handler runs arbitrary caller code — consumes stride boundaries while the
   * engine being checked at that moment has no frame armed. The check is then
   * a no-op and the engine that DOES have a budget waits up to another full
   * stride, so the residual overrun is not the one stride the walk claims.
   * A frame is created per span (`withTimeLimit`, `_withBudget`), so
   * per-frame ticking makes that bound exact, at the cost of one property
   * access.
   */
  tick?: number;
}

/**
 * A budget of steps, armed by an internal span (`engine._withBudget`).
 *
 * A wall-clock budget makes a result depend on the speed and the load of the
 * machine: the same integral closes on a fast machine and stays unevaluated on
 * a slow one. A step budget does not. Each call of `checkDeadline` with a
 * frame that holds this budget is one step, so the same computation on the
 * same engine state spends the same number of steps on every machine.
 *
 * A nested span shares the object with its parent, so a step counts against
 * every budget that is active. When `left` goes below zero, `checkDeadline`
 * throws a `CancellationError` with `cause: 'step-budget'` and the budget's
 * `owner` as its attribution. It is a budget expiry like the expiry of a
 * labelled `withTimeLimit` span, and `isTimeoutCancellation` answers `true`
 * for both, so the code that armed the budget can catch it and fall back,
 * and every other catch block lets it through (`throwIfCallerCancellation`);
 * the distinct cause lets a host tell a deterministic budget from the clock.
 * Once spent, a budget stays spent: each later check throws again.
 */
export interface StepBudget {
  left: number;
  readonly owner?: string;
  readonly spans: string[];
  /**
   * If true, a rule step (`checkDeadline(frame, true)`) counts against this
   * budget too. A rule step is one rule tried by `replace()`. Only the
   * budgets that were calibrated with rule steps set this, so that rule steps
   * do not change the step count of the other budgets.
   */
  readonly ruleSteps?: boolean;
  /**
   * True for a budget that the public `withStepBudget` created, false or
   * absent for one the engine opened for its own search (integration, Rubi,
   * contour integrals). `ce.stepsLeft` reads the last budget with this flag,
   * so host code that runs inside an engine search (an `evaluate` handler)
   * still reads the host's budget.
   */
  readonly host?: true;
}

/**
 * A budget of collection elements, armed by a span with an allocation limit
 * (`engine._withBudget({ allocation })`, `ce.withAllocationLimit()`, the
 * `allocationLimit` option of `executeEpsil()`).
 *
 * Each boxed collection that is made while the budget is in the deadline
 * frame of the engine, or in the frame of a run of `executeEpsilAsync()` in
 * progress (`engine._allocationFrame`), is charged its number of elements
 * (`chargeAllocation()`): the operands of a function expression (a list, a
 * tuple, a sum), the code units of a string, the cells of an array, the
 * entries of a dictionary and the fields of an object (at least one). A
 * lazy `Join` view is charged the elements of its operands, as if it copied
 * them, because a chain of views that share their operands stands for a
 * number of elements that grows faster than its nodes. The
 * charge is the total of what the span made,
 * not the size of what is still alive: a collection that is made and dropped
 * is charged too. A collection that the code of a compiled statement makes is
 * not a boxed expression and is not charged.
 *
 * A charge never throws, because a constructor that throws can leave a cache
 * of the engine half updated. When `left` goes below zero, the next
 * `checkDeadline` with the frame throws a `CancellationError` with
 * `cause: 'allocation-limit'`, and every later one throws again. The loops of
 * the evaluator check the deadline, so the overrun is the elements made since
 * the last check, which can be one whole collection that one operation made.
 * An operation that knows the size of a large storage before it allocates
 * it (`ArrayFrom`, `StringRepeat`) calls `checkAllocation()` with that size
 * first. `isTimeoutCancellation` answers `true` for the error, as for
 * any other spent budget.
 *
 * `parent` is the budget of the enclosing frame when there is one: a charge
 * counts against it too, so a nested limit cannot raise the limit of an
 * enclosing span.
 */
export interface AllocationBudget {
  left: number;
  /** The number of elements that the span may make. */
  readonly limit: number;
  /** The label of the span that armed the budget: the `attribution` of the
   * error when this budget is the one that is spent. */
  readonly owner?: string;
  readonly parent?: AllocationBudget;
}

/**
 * A budget of nodes for the symbolic differentiations of a span
 * (`ce.withDerivativeBudget`).
 *
 * The search for the closed form of a derivative costs time in proportion
 * to the nodes it builds, and only the host knows how many evaluations of
 * the closed form will repay it. The differentiator
 * (`symbolic/derivative.ts`) counts what each differentiation needs: the
 * nodes it measures, each node once, or the size of its largest result
 * when that is more. At the end of the differentiation it subtracts that
 * number from `left`, which stops at 0. A differentiation that needs more
 * than `left` declines as one over the fixed size limit does, and sets
 * `spent`. Nothing throws: the unevaluated derivative is the result.
 *
 * `parent` is the budget of the enclosing frame when there is one: a
 * differentiation is limited by the smallest `left` of the chain, and is
 * charged to each budget of it.
 */
export interface DerivativeBudget {
  left: number;
  /** True once a differentiation declined because of this budget. */
  spent: boolean;
  readonly parent?: DerivativeBudget;
}

/** Charge `count` elements against the allocation budget of `frame` and of
 * each enclosing budget. A frame with no allocation budget charges nothing.
 * See `AllocationBudget`. */
export function chargeAllocation(
  frame: DeadlineFrame | undefined,
  count: number
): void {
  let budget = frame?.allocation;
  while (budget !== undefined) {
    budget.left -= count;
    budget = budget.parent;
  }
}

/**
 * Throw the `allocation-limit` cancellation when the allocation budget of
 * `frame` is spent, or when `pending` more elements would spend it. Counts no
 * step. Charges nothing, except on a refusal of `pending`: then it charges
 * `pending`, so that the budget stays spent.
 *
 * A walk that gathers the elements of a collection in an array before it
 * makes the collection calls this as the array grows, with the length of the
 * array: the constructor charges the elements only at the end, so without
 * this check the array could exhaust the memory first.
 */
export function checkAllocation(
  frame: DeadlineFrame | undefined,
  pending = 0
): void {
  // The outermost budget that the check spends owns the error, as for a
  // step budget (`spendSteps()`).
  let spent: AllocationBudget | undefined;
  for (let b = frame?.allocation; b !== undefined; b = b.parent)
    if (b.left - pending < 0) spent = b;
  if (spent === undefined) return;
  // The refusal spends the budget, so that every later check, and
  // `frameExpired()` for a caller that reads it, sees it spent.
  chargeAllocation(frame, pending);
  throw new CancellationError({
    cause: 'allocation-limit',
    message: allocationLimitMessage(spent),
    attribution: spent.owner,
    spans: frame!.spans,
  });
}

function allocationLimitMessage(budget: AllocationBudget): string {
  return `The evaluation made collections with more than ${budget.limit} elements in total, the allocation limit`;
}

/** The innermost spent allocation budget of `budget` and its parents, or
 * `undefined` when none is spent. */
function spentAllocation(
  budget: AllocationBudget | undefined
): AllocationBudget | undefined {
  while (budget !== undefined) {
    if (budget.left < 0) return budget;
    budget = budget.parent;
  }
  return undefined;
}

/**
 * The paused time of one debug run of `executeEpsilAsync()`: the time while
 * at least one promise that a debug hook returned is pending
 * (`invokeDebugHookAsync()`). The deadline frames of the run refer to it, so
 * a time limit of the run counts running time only. Frames made outside the
 * run (another evaluation on the same engine, another engine) keep the
 * `Date.now()` clock.
 *
 *  - `totalMs`: the paused time of the intervals that have ended.
 *  - `active`: the number of pending hook promises. Overlapping pauses are
 *    one interval, so they count once.
 *  - `activeSince`: the `Date.now()` time when the current interval began.
 *  - `suspended`: the number of watches running (`EpsilDebugStatement
 *    .inScope()`). While it is not 0, the clock runs: the time of a watch is
 *    running time.
 */
export interface PauseClock {
  totalMs: number;
  active: number;
  activeSince: number;
  suspended: number;
}

export function makePauseClock(): PauseClock {
  return { totalMs: 0, active: 0, activeSince: 0, suspended: 0 };
}

/** The paused time of `clock`, in ms, the current interval included. */
export function pausedTime(clock: PauseClock | undefined): number {
  if (clock === undefined) return 0;
  return clock.active > 0 && clock.suspended === 0
    ? clock.totalMs + Date.now() - clock.activeSince
    : clock.totalMs;
}

/** End the current interval of `clock`, if one is running. */
function creditPause(clock: PauseClock): void {
  if (clock.active > 0 && clock.suspended === 0)
    clock.totalMs += Date.now() - clock.activeSince;
}

/** A hook promise of the run of `clock` is pending. `start` is the
 * `Date.now()` time when the hook returned it. */
export function beginPause(clock: PauseClock, start: number): void {
  if (clock.active === 0) clock.activeSince = start;
  clock.active += 1;
}

/** A hook promise of the run of `clock` has settled. */
export function endPause(clock: PauseClock): void {
  if (clock.active === 1) creditPause(clock);
  clock.active -= 1;
}

/** Run `fn` with the clock of `clock` running, during a pause too: the time
 * of a watch is running time, so a time limit of the watch expires. */
export function withPauseSuspended<T>(
  clock: PauseClock | undefined,
  fn: () => T
): T {
  if (clock === undefined) return fn();
  creditPause(clock);
  clock.suspended += 1;
  try {
    return fn();
  } finally {
    clock.suspended -= 1;
    if (clock.suspended === 0) clock.activeSince = Date.now();
  }
}

/** The current time on the clock of `frame`: `Date.now()` minus the paused
 * time of its run. Compare it with `frame.at`. */
export function frameNow(frame: DeadlineFrame): number {
  return Date.now() - pausedTime(frame.paused);
}

/** The deadline of `frame` as a `Date.now()` time, for code that compares it
 * with `Date.now()` (a worker, a compiled loop). It is exact until the next
 * pause of its run. */
export function frameWallDeadline(frame: DeadlineFrame): number {
  return frame.at + pausedTime(frame.paused);
}

/** A copy of `frame` on the clock of `clock`, with the same deadline now. */
export function frameOnClock(
  frame: DeadlineFrame,
  clock: PauseClock
): DeadlineFrame {
  return {
    ...frame,
    at: frameWallDeadline(frame) - pausedTime(clock),
    paused: clock,
  };
}

/** Has the time of `frame` passed, or has one of its step budgets or its
 * allocation budget been spent? Reads the budgets without counting a
 * step. */
export function frameExpired(frame: DeadlineFrame | undefined): boolean {
  if (frame === undefined) return false;
  if (frameNow(frame) >= frame.at) return true;
  if (spentAllocation(frame.allocation) !== undefined) return true;
  return frame.budgets?.some((b) => b.left < 0) ?? false;
}

/**
 * How many `iteration-limit-exceeded` cancellations have been RAISED over the
 * life of the process. Monotonic; only ever compared before and after a
 * computation, to answer "did this computation give up because of
 * `engine.iterationLimit`?". An answer produced under a breached limit is
 * limit-DEGRADED — a different `iterationLimit` could produce a different
 * answer — so a memo must not freeze it (the collection-facet memo's
 * settled-only gate consumes this, exactly like `cycleDetectionCount()`).
 * Counted at the single raise site (the constructor below) rather than at the
 * scattered catch sites that convert the error to an "unknown" answer.
 */
let _iterationLimitCancellations = 0;

/** See {@link _iterationLimitCancellations}. */
export function iterationLimitCancellationCount(): number {
  return _iterationLimitCancellations;
}

export class CancellationError<T = unknown> extends Error {
  /**
   * Machine-readable reason for the cancellation. Engine cap breaches set one
   * of the {@linkcode CancellationCause} codes; an `AbortSignal` abort carries
   * the signal's `reason` through instead (arbitrary value).
   */
  cause: CancellationCause | unknown;
  value?: T;

  /**
   * The label (`owner`) of the span whose deadline fired. Answers "was this my
   * budget or my caller's?" — compare directly against the label passed to
   * `withTimeLimit`. `undefined` for an unlabelled span.
   */
  attribution?: string;

  /** All active span labels when the deadline fired, outermost first. */
  spans?: string[];

  constructor({
    message,
    value,
    cause,
    attribution,
    spans,
  }: {
    message?: string;
    value?: T;
    cause?: CancellationCause | unknown;
    attribution?: string;
    spans?: string[];
  } = {}) {
    super(message ?? 'Operation canceled');
    if (value) this.value = value;
    this.cause = cause;
    if (attribution !== undefined) this.attribution = attribution;
    if (spans !== undefined) this.spans = spans;
    this.name = 'CancellationError';
    if (cause === 'iteration-limit-exceeded') _iterationLimitCancellations += 1;
  }
}

/**
 * The count of `Loop` passes that compiled code keeps when it is compiled with
 * the `iterationBudget` option. The JavaScript runtime (`_SYS`) and the interval
 * library (`_IA`) each hold one, so that every loop of a call adds to one total,
 * including a loop in the body of a user function, whose definition can live
 * outside the function that the host calls. The compiled code resets the total
 * when a call starts, and calls `countLoopPass` at the start of each pass.
 *
 * The check is a count, not a time, so the same call stops at the same pass on
 * every machine, and it reads no clock.
 */
export function makeLoopPassCounter(): {
  countLoopPass: (budget: number) => void;
  resetLoopPasses: () => void;
} {
  let passes = 0;
  return {
    countLoopPass: (budget: number): void => {
      passes += 1;
      if (passes > budget)
        throw new CancellationError({
          cause: 'iteration-limit-exceeded',
          message: `Compiled code ran more than ${budget} \`Loop\` passes in one call, the limit that the \`iterationBudget\` option sets`,
        });
    },
    resetLoopPasses: (): void => {
      passes = 0;
    },
  };
}

/**
 * Whether `e` is a `CancellationError` with the cause
 * `iteration-limit-exceeded`, which a compiled call throws over its
 * `iterationBudget`. The test reads the name of the error, because each bundle
 * has its own class. Another cancellation (a deadline, an abort) answers `false`.
 */
export function isIterationLimitCancellation(e: unknown): boolean {
  return (
    e instanceof Error &&
    e.name === 'CancellationError' &&
    (e as CancellationError).cause === 'iteration-limit-exceeded'
  );
}

/**
 * Throw a `CancellationError` if `deadline` (an absolute timestamp in
 * milliseconds, or a `DeadlineFrame`, i.e. `engine._deadline` /
 * `engine._deadlineFrame`) has passed.
 *
 * When passed a `DeadlineFrame`, the thrown error carries `attribution`
 * (the frame's `owner`) and `spans` so the catching code can tell which
 * budget fired.
 *
 * Call this periodically from long-running loops that cannot be expressed
 * as generators (where `run()`/`runAsync()` would apply). In tight loops,
 * amortize the cost with `checkDeadlineEvery(ce._deadlineFrame, 0x3ff)`,
 * which keeps its counter on the frame (a module-level counter would make
 * the step count of a step budget depend on earlier work).
 *
 * With `ruleStep`, the check is a rule step: it counts only against the
 * budgets that have `ruleSteps` set (see `StepBudget`). The time is checked
 * as usual.
 */
export function checkDeadline(
  deadline: number | DeadlineFrame | undefined,
  ruleStep = false
): void {
  if (deadline === undefined) return;
  const expired =
    typeof deadline === 'number'
      ? Date.now() >= deadline
      : frameNow(deadline) >= deadline.at;
  if (expired) {
    if (typeof deadline === 'number')
      throw new CancellationError({
        cause: 'timeout',
        message: 'Timeout exceeded',
      });
    throw new CancellationError({
      cause: 'timeout',
      message: 'Timeout exceeded',
      attribution: deadline.owner,
      spans: deadline.spans,
    });
  }
  if (typeof deadline === 'number') return;
  if (deadline.allocation !== undefined) checkAllocation(deadline);
  if (deadline.budgets === undefined) return;
  // One step against every active budget.
  spendSteps(deadline.budgets, deadline.spans, 1, ruleStep);
}

/**
 * Count `steps` steps against every step budget of `frame`, and throw the
 * `step-budget` cancellation when one is spent, as `checkDeadline` does for
 * one step. It reads no clock.
 *
 * A loop calls it after a unit of work whose cost grows with the size of the
 * data it works on, where one step per unit would make the count of a long
 * loop grow much slower than its time: one term of an exact `Sum` or
 * `Product` whose running value is a rational of thousands of digits, or a
 * `Multiply` of thousands of factors. `steps` is then a measure of that
 * cost. A `steps` of 0 or less counts nothing.
 */
export function chargeSteps(
  frame: DeadlineFrame | undefined,
  steps: number
): void {
  if (frame?.budgets === undefined || !(steps > 0)) return;
  spendSteps(frame.budgets, frame.spans, steps, false);
}

/** Count `steps` steps against `budgets`, the budgets of a frame whose
 * active spans are `spans` (with `ruleStep`, only against the budgets that
 * count rule steps), and throw when one is spent. When more than one is
 * spent, the outermost one owns the error, as the earliest deadline does for
 * time. */
function spendSteps(
  budgets: readonly StepBudget[],
  spans: string[],
  steps: number,
  ruleStep: boolean
): void {
  let spent: StepBudget | undefined;
  for (const b of budgets) {
    if (ruleStep && b.ruleSteps !== true) continue;
    b.left -= steps;
    if (b.left < 0 && spent === undefined) spent = b;
  }
  if (spent !== undefined)
    throw new CancellationError({
      cause: 'step-budget',
      message: 'Step budget exhausted',
      attribution: spent.owner,
      // All the spans active now, as for an expired time.
      spans,
    });
}

/**
 * Call `checkDeadline(frame)` once every `mask + 1` calls (`mask` is a power
 * of two minus one, such as `0x3ff`), to amortize its cost in a hot loop.
 *
 * The counter is the frame's `tick`, not a module-level variable. A frame is
 * created per span, so the checks fall at the same points of the work of a
 * span whatever ran before it. That keeps the step count of a step budget
 * (`StepBudget`) the same on every run of the same computation.
 */
export function checkDeadlineEvery(
  frame: DeadlineFrame | undefined,
  mask: number
): void {
  if (
    frame !== undefined &&
    ((frame.tick = (frame.tick ?? 0) + 1) & mask) === 0
  )
    checkDeadline(frame);
}

/**
 * True when `e` is a `CancellationError` raised by an expired budget — the
 * wall clock of a span (`cause: 'timeout'`), a spent step budget
 * (`cause: 'step-budget'`) or a spent allocation budget
 * (`cause: 'allocation-limit'`) — as opposed to an abort signal, an
 * iteration-limit or recursion-depth breach, or any other error.
 *
 * Only an expired budget licenses a caller to convert a throw into a
 * partial, in-band result; every other cancellation must propagate. An
 * allocation budget is shared by every span inside the span that armed it,
 * so `throwIfCallerCancellation` always finds it spent in the frame of the
 * caller and throws it again.
 *
 * Identified by NAME (and `cause`), never `instanceof`: plugin bundles
 * re-bundle engine code, so a `CancellationError` crossing a bundle boundary
 * is not an instance of the host's class.
 */
export function isTimeoutCancellation(e: unknown): boolean {
  if (!(e instanceof Error && e.name === 'CancellationError')) return false;
  const cause = (e as { cause?: unknown }).cause;
  return (
    cause === 'timeout' ||
    cause === 'step-budget' ||
    cause === 'allocation-limit'
  );
}

/**
 * Which budget an expired-budget cancellation names: `'step-budget'` for a
 * spent step budget, `'allocation-limit'` for a spent allocation budget,
 * `'timeout'` for everything else `isTimeoutCancellation` admits. The
 * spelling every route writes into an error value or a diagnostic
 * (`["Error", message, "step-budget"]`), so the Epsil, CLI and MCP routes
 * agree on it.
 */
export function budgetCauseOf(
  e: unknown
): 'timeout' | 'step-budget' | 'allocation-limit' {
  const cause = (e as { cause?: unknown }).cause;
  if (cause === 'step-budget' || cause === 'allocation-limit') return cause;
  return 'timeout';
}

/**
 * Throw when `e` is a cancellation that the caller must receive.
 *
 * Call this at the start of a `catch` block that changes an error into a
 * fallback result. Only the timeout of a time budget that the failed code
 * owns can become a fallback (see `isTimeoutCancellation`). So:
 *
 * - A `CancellationError` that is not a timeout (an abort signal, an
 *   iteration limit, a recursion-depth limit) is thrown again. The error is
 *   identified by its name, not by `instanceof`, because a plugin bundle has
 *   its own copy of the class.
 * - A timeout is thrown when `frame` has expired. `frame` is the deadline
 *   frame in effect around the code that failed (`engine._deadlineFrame`,
 *   read in the `catch` block, after any inner span has closed). Then the
 *   timeout belongs to the enclosing span (the caller), and `checkDeadline`
 *   throws the cancellation of that frame, with its attribution. An
 *   unlabelled span gives an error with no attribution, so the attribution of
 *   `e` alone cannot identify the caller's span. The expiry time of the frame
 *   can.
 *
 * In all other cases (an error that is not a cancellation, or a timeout
 * while `frame` has not expired) this returns, and the caller continues with
 * its fallback.
 */
export function throwIfCallerCancellation(
  e: unknown,
  frame: DeadlineFrame | undefined
): void {
  if (!(e instanceof Error && e.name === 'CancellationError')) return;
  if (!isTimeoutCancellation(e)) throw e;
  // Read the frame first: `checkDeadline` counts a step against its budgets,
  // which a test of the frame must not do.
  if (frameExpired(frame)) checkDeadline(frame);
}

/**
 * Ambient deadline for nested numeric routines.
 *
 * Compiled functions (`_SYS.integrate`, `_SYS.limit`, …) have no access to
 * the engine, so a deadline cannot be threaded through them explicitly. A
 * deadline-bounded numeric routine (Monte Carlo quadrature, Richardson
 * extrapolation) publishes its deadline here while it runs; a nested call
 * reached through compiled code inherits it. Single-threaded execution
 * makes the save/restore discipline safe.
 *
 * The deadline is an absolute timestamp or a `DeadlineFrame`. A frame keeps
 * the label of its `withTimeLimit` span, so a nested call that finds the
 * deadline expired throws a `CancellationError` with that label, as a call
 * given the frame directly does.
 */
let ambientDeadline: number | DeadlineFrame | undefined = undefined;

export function getAmbientDeadline(): number | DeadlineFrame | undefined {
  return ambientDeadline;
}

/** Run `fn` with the ambient deadline set to `deadline`. */
export function withAmbientDeadline<T>(
  deadline: number | DeadlineFrame | undefined,
  fn: () => T
): T {
  const saved = ambientDeadline;
  ambientDeadline = deadline;
  try {
    return fn();
  } finally {
    ambientDeadline = saved;
  }
}

/**
 * Executes a generator asynchronously with timeout and abort signal support.
 *
 * @param gen - The generator to execute.
 * @param timeLimitMs - The maximum time (in milliseconds) allowed for execution.
 * @param signal - An AbortSignal to cancel execution prematurely.
 * @returns The final value produced by the generator.
 * @throws CancellationError if the operation is canceled or times out.
 */
export async function runAsync<T>(
  gen: Generator<T, any, any>,
  timeLimitMs: number,
  signal?: AbortSignal,
  attribution?: DeadlineFrame | { owner?: string; spans?: string[] }
): Promise<Exclude<T, PromiseLike<unknown>>> {
  // The time limit is read on `Date.now()`, the clock of the deadline frames.
  const startTime = Date.now();
  // The time a debugger keeps the run paused does not count (`PauseClock`).
  const pausedAtStart = pausedMs(attribution);

  // The value handed back to the generator by the next `gen.next(...)`: the
  // settled value of a thenable it yielded (see below), `undefined` otherwise.
  let sent: unknown = undefined;

  // A throw between two steps closes the generator (`closeGenerator()`).
  try {
    while (true) {
      // eslint-disable-next-line no-restricted-globals
      const chunkStart = performance.now();
      const chunkDurationMs = 16; // Maximum chunk duration in milliseconds

      // Process a chunk of iterations
      // eslint-disable-next-line no-restricted-globals
      while (performance.now() - chunkStart < chunkDurationMs) {
        const { done, value } = gen.next(sent);
        sent = undefined;

        if (done) return value; // Exit successfully

        // A generator that must AWAIT in the middle of its work — a fold
        // whose per-term callback is asynchronous — yields the promise and
        // receives its settled value from the next `gen.next(...)`; the
        // synchronous `run` driver never sees one, because a synchronous
        // callback never returns a promise. The abort signal and the time
        // limit are checked after the await as after any other step.
        if (isThenable(value)) sent = await value;

        // Check for abort signal within the chunk
        if (signal?.aborted)
          throw new CancellationError({
            value,
            cause: (signal as any).reason,
          });

        // Check overall time limit
        if (
          Date.now() - startTime - (pausedMs(attribution) - pausedAtStart) >=
          timeLimitMs
        )
          throw new CancellationError({
            value,
            cause: 'timeout',
            message: `Timeout exceeded (${timeLimitMs}ms)`,
            attribution: attribution?.owner,
            spans: attribution?.spans,
          });
      }

      // Allow event loop to process other tasks
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  } finally {
    closeGenerator(gen);
  }
}

// Both drivers answer the generator's yield type minus any thenable: the
// asynchronous driver consumes a yielded thenable (awaits it and hands the
// settled value back to the generator), and a generator run by the
// synchronous driver never yields one, so a thenable is never the value.

/** The paused time of the debug run of `attribution`, when it is a deadline
 * frame of one (see `PauseClock`), and `0` otherwise. */
function pausedMs(
  attribution: DeadlineFrame | { owner?: string; spans?: string[] } | undefined
): number {
  return pausedTime((attribution as DeadlineFrame | undefined)?.paused);
}

/** Whether `x` is a thenable — a promise, or an object with a `then` method. */
export function isThenable(x: unknown): x is PromiseLike<unknown> {
  return (
    x !== null &&
    (typeof x === 'object' || typeof x === 'function') &&
    typeof (x as { then?: unknown }).then === 'function'
  );
}

export function run<T>(
  gen: Generator<T, any, any>,
  timeLimitMs: number,
  attribution?: DeadlineFrame | { owner?: string; spans?: string[] }
): Exclude<T, PromiseLike<unknown>> {
  const startTime = Date.now();
  const pausedAtStart = pausedMs(attribution);

  // A throw between two steps closes the generator (`closeGenerator()`).
  try {
    while (true) {
      const { done, value } = gen.next();

      if (done) return value; // Return the result if generator is done

      // Check for timeout. The time a debugger keeps the run paused does not
      // count (`PauseClock`).
      const elapsedTime =
        Date.now() - startTime - (pausedMs(attribution) - pausedAtStart);
      if (elapsedTime >= timeLimitMs) {
        throw new CancellationError({
          value,
          cause: 'timeout',
          message: `Timeout exceeded (${timeLimitMs}ms)`,
          attribution: attribution?.owner,
          spans: attribution?.spans,
        });
      }
    }
  } finally {
    closeGenerator(gen);
  }
}

/**
 * Close a generator when a driver stops, so that the `finally` blocks of the
 * generator run also when the driver throws between two steps (a timeout, an
 * abort, a rejected promise).
 *
 * A generator that is done ignores the close. An error that a `finally`
 * block of the generator throws during the close is ignored, so that the
 * error of the driver, or its result, is not replaced.
 */
function closeGenerator(gen: Generator<unknown, unknown, unknown>): void {
  try {
    gen.return(undefined);
  } catch {
    // The error or the result of the driver is kept.
  }
}

// Example usage
/*
function* factorial(n: number): Generator<number> {
  if (n === 0) return 1;
  
  for (let i = n - 1; i > 1; i--) {
    n *= i;
    yield n;
  }
  return n;
}

const controller = new AbortController();
(async () => {
  const signal = controller.signal;

  try {
    const result = await runAsync(factorial(200), 300, signal);
    console.log('Result:', result);
  } catch (error) {
    if (error instanceof CancellationError) {
      console.error('Cancelled:', error.message);
      console.error('Reason:', error.cause);
      console.error('Partial result:', error.value);
    } else if (error instanceof Error) {
      console.error('Error:', error.message);
    }
  }
})();

// Simulate an interruption after 200ms (less than the 300ms timeout)
setTimeout(() => {
  controller.abort('user canceled');
}, 200);

// Wait for 2000ms
await new Promise((resolve) => setTimeout(resolve, 2000));



*/

/** The default cap on iterations of a loop or lazy walk (`ce.iterationLimit`,
 * and the `iterationLimit` of a compiled-code runtime). */
export const DEFAULT_ITERATION_LIMIT = 1024;
