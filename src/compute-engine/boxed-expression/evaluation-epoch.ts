/**
 * The number of the top-level evaluation that runs now: an evaluation that
 * is not nested in another evaluation.
 *
 * The sticky rule of a call whose head had no value reads it
 * (`EVALUATED_UNRESOLVED_CALLS`, `boxed-function.ts`).
 *
 * A synchronous evaluation reads the number of its engine.
 * `BoxedFunction.evaluate` gives the engine a new number when an evaluation
 * that is not nested in another one starts (`beginTopLevelEvaluation`). The
 * number is kept for each engine, so a top-level evaluation on another
 * engine (an evaluation on engine B inside a handler of an evaluation on
 * engine A) does not change the number that the evaluation on A reads.
 *
 * An asynchronous evaluation has its own number, which does not change while
 * it is pending, whatever other evaluations run on the engine between two of
 * its parts. The number is carried by the evaluation-context stack of the
 * evaluation (`EvaluateOptions._contextStack`): `BoxedFunction.evaluateAsync`
 * gives a new asynchronous evaluation its own copy of the stack
 * (`beginAsyncEvaluation`), each synchronous part of the evaluation puts
 * that copy in place of the engine's stack while it runs
 * (`runWithEvaluationEffects`, `effects-registry.ts`), and a copy of the
 * stack that the evaluation makes to push a frame of its own carries the
 * same number (`copyContextStack`). So two asynchronous evaluations that run
 * at the same time, and a synchronous evaluation that runs while an
 * asynchronous one is pending, each read their own number.
 */
import {
  frameWallDeadline,
  type DeadlineFrame,
} from '../../common/interruptible.js';
import type { UnitEnvironment } from '../binding-unit.js';
import { inheritSuspendedFrames } from './held-argument-reads.js';
import type { PrecisionWindow } from '../types-kernel-evaluation.js';
import {
  captureEpsilRun,
  isEpsilRunOn,
  type EpsilRunFields,
} from '../epsil-run-fields.js';

/**
 * The precision window in force on `engine` when an asynchronous evaluation
 * starts without one in its options: the working precision when the engine
 * is inside a transient window (`_withTransientPrecision`, the window of a
 * `N(x, p)` call), and the digits requested by the enclosing `N(x, p)` call.
 * `undefined` when neither is set.
 */
export function capturedPrecisionWindow(engine: {
  _atTransientPrecision: boolean;
  precision: number;
  _requestedPrecision: number | undefined;
}): PrecisionWindow | undefined {
  const working = engine._atTransientPrecision ? engine.precision : undefined;
  const requested = engine._requestedPrecision;
  if (working === undefined && requested === undefined) return undefined;
  return { working, requested };
}

const currentEpoch = new WeakMap<object, number>();

/** The last number given, for all the engines and all the asynchronous
 * evaluations, so that two evaluations never have the same number. */
let lastEpoch = 0;

/**
 * An asynchronous evaluation, shared by all the copies of its
 * evaluation-context stack.
 */
export type AsyncEvaluation = {
  /** The number of the evaluation. */
  epoch: number;
  /** True when the host started the evaluation: it is not nested in another
   * evaluation, and it is not a statement of a program block
   * (`beginAsyncStatement`). */
  startedByHost: boolean;
  /** How many `evaluateAsync()` calls of this evaluation are pending, the
   * call that started it included. */
  pending: number;
  /** How many of the `pending` calls are delegations: the `evaluateAsync()`
   * of an expression that is not canonical evaluates its canonical form in
   * its place (`delegateEvaluationAsync`, `boxed-function.ts`). */
  delegated: number;
  /** The deadline frame in force when the evaluation started: the frame of
   * the `ce.withTimeLimit()` span (or step budget) that encloses the
   * `evaluateAsync()` call. A span is armed and restored around a
   * synchronous call, so it has closed by the time the evaluation resumes
   * after its first `await`; each synchronous part of the evaluation puts
   * this frame back in place (`runWithEvaluationEffects`,
   * `effects-registry.ts`), so the time limit applies to the whole
   * evaluation. `undefined` when no span enclosed the call. */
  deadlineFrame?: DeadlineFrame;
  /**
   * The environment of the operation
   * that this evaluation is (rule 8 of
   * `docs/plans/2026-11-09-binding-units-slice-1-spec.md`), captured when
   * the evaluation starts. Each synchronous part of the evaluation that an
   * `evaluateAsync()` call starts puts it in place, and puts back the
   * previous one when it ends (`BoxedFunction.evaluateAsync()`): it is
   * never left in place across an `await`, because another evaluation can
   * run on the engine then.
   */
  operation?: UnitEnvironment;
  /** True when `operation` is the environment of an Epsil program and this
   * evaluation is the evaluation of a statement by its run driver: the
   * evaluations nested in it then write in the environment of the program
   * (rule 10). */
  programStatement?: boolean;
  /**
   * The state of the Epsil run in which the evaluation started
   * (`epsil-run-fields.ts`), captured when it starts, or `undefined` when
   * it started outside a run. Each synchronous part of the evaluation puts
   * it in place (`runWithEvaluationEffects()`), and puts back the state
   * outside when it ends: while the run waits for the evaluation, other
   * work on the engine does not see the fields of the run. One object,
   * shared by the evaluations nested in this one, so that a change that a
   * part makes (the declaration-route marker of a statement) is seen by
   * the next part.
   */
  epsilRun?: EpsilRunFields;
};

/** The asynchronous evaluation of each evaluation-context stack that one
 * owns. The engine's own stack has none. */
const asyncEvaluations = new WeakMap<object, AsyncEvaluation>();

/** The deadline frame of a context stack that is a part of an asynchronous
 * evaluation but has a shorter time limit (or more step budgets) than the
 * evaluation: the stack of an `evaluateAsync(options)` call that joins a
 * pending evaluation from inside a `ce.withTimeLimit()` span
 * (`joinAsyncEvaluation`). The frame is kept here, not on the shared
 * `AsyncEvaluation`, so that it applies to that call and to the stacks
 * copied from its stack, and not to the other parts of the evaluation. */
const stackDeadlineFrames = new WeakMap<object, DeadlineFrame>();

/**
 * The frame in force when the frame `inner` is put in place while the
 * frame `outer` is already in place: the earlier time limit, and the step
 * budgets of both frames, so that a step counts against each of them.
 * Returns `outer` (or `inner`) itself when it already ends at least as
 * soon as the other one and holds all its budgets and span labels, so a
 * frame that changes nothing keeps its identity (and its stride counter,
 * `DeadlineFrame.tick`).
 */
export function mergeDeadlineFrames(
  outer: DeadlineFrame | undefined,
  inner: DeadlineFrame | undefined
): DeadlineFrame | undefined {
  if (inner === undefined || inner === outer) return outer;
  if (outer === undefined) return inner;
  const outerBudgets = outer.budgets ?? [];
  const innerBudgets = inner.budgets ?? [];
  // Deadlines are compared on the `Date.now()` clock. A frame of a debug run
  // is on the pause clock of the run (`PauseClock`), and a later pause moves
  // its `Date.now()` deadline: a frame on one clock does not cover a frame
  // on another, and the merged frame of two frames on different clocks is on
  // `Date.now()`, with the earlier deadline now. It never ends later than
  // either frame.
  const sameClock = outer.paused === inner.paused;
  const covers = (a: DeadlineFrame, b: DeadlineFrame) =>
    (sameClock || a.paused === undefined) &&
    frameWallDeadline(a) <= frameWallDeadline(b) &&
    (b.budgets ?? []).every((x) => (a.budgets ?? []).includes(x)) &&
    chargesBudget(a.allocation, b.allocation) &&
    chargesBudget(a.derivative, b.derivative) &&
    b.spans.every((x) => a.spans.includes(x));
  if (covers(outer, inner)) return outer;
  if (covers(inner, outer)) return inner;
  const first =
    frameWallDeadline(inner) < frameWallDeadline(outer) ? inner : outer;
  const owner = first.owner;
  const frame: DeadlineFrame = {
    at: sameClock ? first.at : frameWallDeadline(first),
    spans: [
      ...outer.spans,
      ...inner.spans.filter((x) => !outer.spans.includes(x)),
    ],
  };
  if (owner !== undefined) frame.owner = owner;
  if (sameClock && first.paused !== undefined) frame.paused = first.paused;
  const budgets = [
    ...outerBudgets,
    ...innerBudgets.filter((x) => !outerBudgets.includes(x)),
  ];
  if (budgets.length > 0) frame.budgets = budgets;
  // A charge counts against a budget and its parents, so the budget whose
  // parents hold the other one charges both. Two budgets of which neither
  // holds the other cannot be charged together by one frame: the inner one
  // applies, as it is the budget of the code that runs now.
  const allocation = chargesBudget(inner.allocation, outer.allocation)
    ? inner.allocation
    : chargesBudget(outer.allocation, inner.allocation)
      ? outer.allocation
      : inner.allocation;
  if (allocation !== undefined) frame.allocation = allocation;
  // The same rule for the budget of nodes of the differentiations
  // (`DerivativeBudget`), which has the same chain of parents.
  const derivative = chargesBudget(inner.derivative, outer.derivative)
    ? inner.derivative
    : chargesBudget(outer.derivative, inner.derivative)
      ? outer.derivative
      : inner.derivative;
  if (derivative !== undefined) frame.derivative = derivative;
  return frame;
}

/** Does a charge of the budget `a` (an `AllocationBudget` or a
 * `DerivativeBudget`) also charge `b`: is `b` absent, `a` itself or one of
 * its parents? */
function chargesBudget<T extends { readonly parent?: T }>(
  a: T | undefined,
  b: T | undefined
): boolean {
  if (b === undefined) return true;
  for (let x = a; x !== undefined; x = x.parent) if (x === b) return true;
  return false;
}

/** Record the start of a synchronous top-level evaluation on `engine`. */
export function beginTopLevelEvaluation(engine: object): void {
  lastEpoch += 1;
  currentEpoch.set(engine, lastEpoch);
}

/**
 * The number of the evaluation that runs now on `engine`: the number of the
 * asynchronous evaluation whose context stack is in place of the engine's
 * stack, or else the number of the current (or last) synchronous top-level
 * evaluation on `engine`.
 */
export function topLevelEvaluationEpoch(engine: {
  _evalContextStack: object;
}): number {
  return (
    asyncEvaluations.get(engine._evalContextStack)?.epoch ??
    currentEpoch.get(engine) ??
    0
  );
}

/** The asynchronous evaluation that owns the context stack `stack`, if any. */
export function asyncEvaluationOf(
  stack: object | undefined
): AsyncEvaluation | undefined {
  return stack === undefined ? undefined : asyncEvaluations.get(stack);
}

/**
 * Start a new asynchronous evaluation on `engine`, and return it with its
 * own context stack: a copy of `stack`, or of the engine's stack when
 * `stack` is `undefined`.
 *
 * The evaluation is started by the host, and gets a new number, when the
 * caller gives no stack (a caller that gives one is a part of the engine,
 * never the host), no synchronous evaluation is in progress, and the
 * engine's stack is not the stack of a part of another asynchronous
 * evaluation. Otherwise it is nested (a handler started it), and it gets the
 * number of the evaluation that runs now, which it keeps after that
 * evaluation moves on to a new number.
 *
 * The test does not read the registry slot of the engine
 * (`_evaluationEffects`): a route that only puts a registry in place
 * around a part of its work (`ce.withEvaluationContext`, the asynchronous
 * evaluation of a symbol) is not an evaluation that runs. Such a route
 * starts the asynchronous evaluation itself, before it gives a stack to a
 * nested call (`BoxedSymbol.evaluateAsync`).
 */
export function beginAsyncEvaluation<T>(
  engine: {
    _evalContextStack: T[];
    _evaluationDepth: number;
    _deadlineFrame?: DeadlineFrame | undefined;
  } & Parameters<typeof captureEpsilRun>[0],
  stack: T[] | undefined
): { stack: T[]; evaluation: AsyncEvaluation } {
  const source = stack ?? engine._evalContextStack;
  const startedByHost =
    stack === undefined &&
    asyncEvaluations.get(engine._evalContextStack) === undefined &&
    engine._evaluationDepth === 0;
  let epoch: number;
  if (startedByHost) {
    lastEpoch += 1;
    epoch = lastEpoch;
  } else
    epoch =
      asyncEvaluations.get(source)?.epoch ?? topLevelEvaluationEpoch(engine);
  const own = [...source];
  // The deadline frame of the asynchronous evaluation whose stack this
  // copies (a nested call made after a span closed), merged with the frame
  // of the span that encloses the call.
  const deadlineFrame = mergeDeadlineFrames(
    deadlineFrameOf(source),
    engine._deadlineFrame
  );
  const evaluation: AsyncEvaluation = {
    epoch,
    startedByHost,
    pending: 0,
    delegated: 0,
  };
  if (deadlineFrame !== undefined) evaluation.deadlineFrame = deadlineFrame;
  // The Epsil run of the evaluation whose stack this copies, when the
  // caller gave that stack (a part of the evaluation) or when that run is
  // the one on the engine; or else the run in progress on the engine, if
  // any: a run that a host handler started in a part of another run has
  // its own state.
  const enclosing = asyncEvaluations.get(source);
  const epsilRun =
    enclosing !== undefined &&
    (stack !== undefined || isEpsilRunOn(enclosing.epsilRun, engine))
      ? enclosing.epsilRun
      : captureEpsilRun(engine);
  if (epsilRun !== undefined) evaluation.epsilRun = epsilRun;
  asyncEvaluations.set(own, evaluation);
  return { stack: own, evaluation };
}

/**
 * A new top-level evaluation for a statement of a program block that runs
 * asynchronously, after the first statement (`evaluateStatementsAsync`,
 * `function-utils.ts`): a copy of `stack`, the context stack of the block,
 * with a new number. An asynchronous evaluation that an earlier statement
 * started and did not await keeps the number of that statement.
 */
export function beginAsyncStatement<T>(stack: ReadonlyArray<T>): T[] {
  lastEpoch += 1;
  const own = [...stack];
  const evaluation: AsyncEvaluation = {
    epoch: lastEpoch,
    startedByHost: false,
    pending: 0,
    delegated: 0,
  };
  // A statement of the program keeps the time limit of the program.
  const deadlineFrame = deadlineFrameOf(stack);
  if (deadlineFrame !== undefined) evaluation.deadlineFrame = deadlineFrame;
  // And the operation environment of the program.
  const enclosing = asyncEvaluations.get(stack);
  if (enclosing?.operation !== undefined) {
    evaluation.operation = enclosing.operation;
    if (enclosing.programStatement) evaluation.programStatement = true;
  }
  // And the Epsil run of the program.
  if (enclosing?.epsilRun !== undefined)
    evaluation.epsilRun = enclosing.epsilRun;
  asyncEvaluations.set(own, evaluation);
  return own;
}

/** The deadline frame of the context stack `stack`: the frame of a call
 * that joined its evaluation inside a shorter span (`joinAsyncEvaluation`),
 * or else the frame that the asynchronous evaluation owning `stack`
 * captured when it started (`AsyncEvaluation.deadlineFrame`), if any. */
export function deadlineFrameOf(
  stack: object | undefined
): DeadlineFrame | undefined {
  if (stack === undefined) return undefined;
  return (
    stackDeadlineFrames.get(stack) ?? asyncEvaluations.get(stack)?.deadlineFrame
  );
}

/**
 * The context stack for an `evaluateAsync(options)` call that receives the
 * stack `stack` of a pending asynchronous evaluation, and so joins it.
 *
 * Usually `stack` itself. But when the call is made inside a
 * `ce.withTimeLimit()` (or step budget) span that ends sooner than the
 * frame of `stack`, or that has budgets this frame does not have, the span
 * has closed by the time the call resumes after its first `await`. So the
 * call gets a copy of `stack`, in the same evaluation, that carries the
 * merged frame (`mergeDeadlineFrames`): each later synchronous part of the
 * call puts that frame in place (`runWithEvaluationEffects`,
 * `effects-registry.ts`). The other parts of the evaluation keep the frame
 * of `stack`.
 */
export function joinAsyncEvaluation<T>(
  engine: { _deadlineFrame?: DeadlineFrame | undefined },
  stack: T[]
): T[] {
  const carried = deadlineFrameOf(stack);
  const frame = mergeDeadlineFrames(carried, engine._deadlineFrame);
  if (frame === carried || frame === undefined) return stack;
  const copy = copyContextStack(stack);
  stackDeadlineFrames.set(copy, frame);
  return copy;
}

/**
 * A copy of the context stack `stack` with `frames` pushed on it, for an
 * asynchronous evaluation that holds a frame of its own across an `await`.
 * The copy belongs to the same asynchronous evaluation as `stack`.
 */
export function copyContextStack<T>(
  stack: ReadonlyArray<T>,
  ...frames: T[]
): T[] {
  return contextStackLike(stack, [...stack, ...frames]);
}

// A formula request can suspend while it computes a symbol's name. Only
// that request and its descendants should read names across the suspension.
const nameReaders = new WeakSet<object>();

export function nameReadingStack<T>(stack: readonly T[]): T[] {
  const copy = copyContextStack(stack);
  nameReaders.add(copy);
  return copy;
}

export function stackReadsNames(stack: object): boolean {
  return nameReaders.has(stack);
}

/**
 * Make the new array `contexts` a context stack of the same asynchronous
 * evaluation as `stack`, with the same deadline frame, and return it. A
 * part of an evaluation that runs in other contexts than those of `stack`
 * (the evaluation of a lazy view in the context of the function call that
 * made it, `lazy-view-context.ts`) keeps the number and the time limit of
 * the evaluation. It also keeps the call frames that a read of a held
 * argument hides from the test of a recursion (`held-argument-reads.ts`).
 */
export function contextStackLike<T>(
  stack: ReadonlyArray<T>,
  contexts: T[]
): T[] {
  const evaluation = asyncEvaluations.get(stack);
  if (evaluation !== undefined) asyncEvaluations.set(contexts, evaluation);
  const frame = stackDeadlineFrames.get(stack);
  if (frame !== undefined) stackDeadlineFrames.set(contexts, frame);
  inheritSuspendedFrames(stack, contexts);
  if (nameReaders.has(stack)) nameReaders.add(contexts);
  return contexts;
}
