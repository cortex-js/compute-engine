import { activeQuotationOperands } from './quotation-operands.js';
import type { Expression, EvaluateOptions } from '../global-types.js';
import { isDictionary, isFunction, isSymbol } from './type-guards.js';
import { isOperatorDef, isValueDef } from './definition-guards.js';
import { exactSizeWithin } from './exact-size.js';
import { isTransitivelyPure } from './transitive-purity.js';

/**
 * Await the ASYNCHRONOUS-ONLY descendants of a lazy operator's held operands
 * before its synchronous handler runs — for an operator that demands every
 * held operand (the caller, in `boxed-function.ts`, keeps a selecting,
 * scoping or quoting operator away from this pass).
 *
 * A lazy operator's handler receives its operands unevaluated and evaluates
 * them itself, synchronously: a comparison compares `op.evaluate()`.
 * `evaluate()` cannot run an operator that has only an `evaluateAsync`
 * handler — a user-declared asynchronous operator — so such a descendant
 * stayed unevaluated inside the held operand, and
 * `Less(15, AsyncOnly(2)).evaluateAsync()` answered `15 < AsyncOnly(2)`. The
 * asynchronous route calls this first: every asynchronous-only application
 * inside a held operand is awaited, in operand order, and the operand is
 * rebuilt with the values in place, so the handler finds them already
 * evaluated. A node with no such descendant is returned as it is (the same
 * object) and its operand list is not copied, so a walk that changes nothing
 * costs the visit and no allocation.
 *
 * A node whose operator SELECTS among its held operands (`If`, `Which`, a
 * short-circuit connective) is not entered — its unselected arm must not
 * run — but it is awaited WHOLE through its own asynchronous handler, which
 * honors the selection, so an asynchronous-only application in the arm it
 * does take is still awaited; a selecting operator without an asynchronous
 * handler is left as it is. Two kinds of node are not entered at all: a
 * SCOPED operator (`Sum`, a comprehension, a function literal, a block),
 * which owns the evaluation of its body, where a bound index may still be
 * free; and an operator that QUOTES its operand, which holds it as data. An
 * asynchronous-only application under either stays for that operator to
 * handle. A quotation is awaited whole when an active escape needs an
 * asynchronous-only application. A `ReleaseHold` of a `Hold` evaluates
 * the held expression, so when that expression holds an asynchronous-only
 * application, the `ReleaseHold` is awaited whole.
 */
export async function awaitAsyncOnlyDescendants(
  ops: ReadonlyArray<Expression>,
  options: Partial<EvaluateOptions> | undefined
): Promise<ReadonlyArray<Expression>> {
  const result = await awaitAsyncOnlyInEach(ops, options);
  return result ?? ops;
}

/**
 * The operand `op` of a comparison under `.N()`, with the exact value of each
 * asynchronous-only application in place of the application.
 *
 * Where the floats of two operands cannot decide a comparison, it evaluates the
 * operands again exactly and synchronously, which an asynchronous-only operator
 * does not allow. The comparison uses the answer for its float and for its
 * exact form, so a handler that gives a value runs once. A handler that gives
 * none for the exact request is called again by the numeric evaluation.
 *
 * `op` itself is the answer when it has an effect: such an operand is not
 * evaluated again. An application whose exact evaluation can take much longer
 * than its approximation (`exactSizeWithin()`) stays in place. So does a chain
 * such as `2 < 1 < f()`, unless `entersChains`: its evaluation stops before
 * `f()`.
 */
export async function awaitAsyncOnlyExactly(
  op: Expression,
  options: Partial<EvaluateOptions> | undefined,
  entersChains = false
): Promise<Expression> {
  const ce = op.engine;
  if (!ce._hasAsyncOnlyOperator) return op;
  return ce.withEvaluationContext(options, () =>
    hasAsyncOnlyApplication(op) && isTransitivelyPure(op)
      ? awaitAsyncOnlyIn(
          op,
          { ...options, numericApproximation: false },
          {
            accepts: (x) =>
              ce.withEvaluationContext(options, () => exactSizeWithin(x)),
            entersChains,
          }
        )
      : op
  );
}

/** `awaitAsyncOnlyDescendants()` for the operands of a comparison under
 * `.N()`: the applications are awaited exactly where that is possible
 * (`awaitAsyncOnlyExactly()`). Each operand is complete before the next one
 * starts, because it can assign a variable that the next one reads. A chain
 * does not stop early here, as in `awaitAsyncOnlyDescendants()`. */
export async function awaitAsyncOnlyInComparison(
  ops: ReadonlyArray<Expression>,
  options: Partial<EvaluateOptions> | undefined
): Promise<Expression[]> {
  const result: Expression[] = [];
  for (const op of ops)
    result.push(
      await awaitAsyncOnlyIn(
        await awaitAsyncOnlyExactly(op, options, true),
        options
      )
    );
  return result;
}

/** What a walk that awaits exact values evaluates. */
interface ExactAwaiting {
  /** False for an application that is left in place, not evaluated. */
  accepts: (x: Expression) => boolean;
  /** False when a chain of comparisons is left in place. */
  entersChains: boolean;
}

/** The comparisons whose chains stop at the first pair that is false. */
const CHAINED_RELATIONS: ReadonlySet<string> = new Set([
  'ApproxEqual',
  'NotApproxEqual',
  'Equal',
  'Less',
  'LessEqual',
  'Greater',
  'GreaterEqual',
]);

/** The operands with their asynchronous-only descendants awaited, or
 * `undefined` when none changed (no copy is made then). */
async function awaitAsyncOnlyInEach(
  ops: ReadonlyArray<Expression>,
  options: Partial<EvaluateOptions> | undefined,
  exactly?: ExactAwaiting
): Promise<Expression[] | undefined> {
  let result: Expression[] | undefined;
  for (let i = 0; i < ops.length; i++) {
    const awaited = await awaitAsyncOnlyIn(ops[i], options, exactly);
    if (awaited !== ops[i] && result === undefined) result = ops.slice(0, i);
    if (result !== undefined) result.push(awaited);
  }
  return result;
}

/** `x` with its asynchronous-only descendants awaited. */
async function awaitAsyncOnlyIn(
  x: Expression,
  options: Partial<EvaluateOptions> | undefined,
  exactly?: ExactAwaiting
): Promise<Expression> {
  if (!isFunction(x)) return x;
  const evaluated = () =>
    exactly === undefined || exactly.accepts(x) ? x.evaluateAsync(options) : x;
  const reads = activeQuotationOperands(x);
  if (reads !== undefined) {
    if (reads.unknownRules) return evaluated();
    for (const arg of reads)
      if (containsAsyncOnly(arg, true, reads.predicates?.includes(arg)))
        return evaluated();
    return x;
  }
  if (
    exactly?.entersChains === false &&
    x.nops > 2 &&
    CHAINED_RELATIONS.has(x.operator)
  )
    return x;
  const def = x.operatorDefinition;
  if (def !== undefined) {
    if (def.evaluateAsync !== undefined && def.evaluate === undefined)
      return evaluated();
    if (def.selectsOperands)
      return def.evaluateAsync !== undefined ? evaluated() : x;
    if (def.scoped || def.holdClass === 'quote') return x;
  }
  const ops = await awaitAsyncOnlyInEach(x.ops, options, exactly);
  if (ops === undefined) return x;
  // A value-safe rebuild: the values stand where the applications stood, as
  // they would after the handler evaluated the operand itself.
  return x.engine.withEvaluationContext(options, () =>
    x.engine.function(x.operator, ops)
  );
}

/**
 * Whether `x` contains an application of an ASYNCHRONOUS-ONLY operator (one
 * with an `evaluateAsync` handler and no `evaluate` handler), at any depth
 * except in quoted syntax. Construction requests are active, and releasing
 * or replacing code can execute it. A computed rule can supply an
 * asynchronous replacement, so the caller takes its asynchronous route.
 * An engine that has never declared such an operator answers `false` at
 * once. The scoped operators that own the evaluation of their body (`Sum`,
 * `Product`, `Block`) ask this before taking their asynchronous per-term
 * route, so the synchronous fold stays the common path.
 */
export function hasAsyncOnlyApplication(
  x: Expression,
  includeSymbolCallbacks = false
): boolean {
  if (!x.engine._hasAsyncOnlyOperator) return false;
  return containsAsyncOnly(x, false, includeSymbolCallbacks);
}

/**
 * Whether the evaluation of `x`, or of a callback in it, applies an operator
 * that has only an `evaluateAsync` handler. As {@link hasAsyncOnlyApplication},
 * this finds the applications (`slowF(1)`) and the helpers whose bodies hold
 * one. A symbol that names such an operator counts too, except at a position
 * known to hold DATA, where its value is never applied:
 * - `x` itself: the value of a view or of an inner result is its elements;
 * - an operand of `List`, `Tuple` or `Set`, and a value of a dictionary,
 *   when that constructor is itself at a data position;
 * - the branches of an `If` and the last statement of a `Block` at a data
 *   position: their value is the value of the `If` or the `Block`;
 * - the body of a function literal at a data position (the function is not
 *   applied there), and the body of the callback of a `FlatMap` at a data
 *   position: the callback result is spliced into the elements of the view.
 * At every other position (an operand of `Map`, `Sort`, `Tabulate`,
 * `Iterate`, `Apply`, `First`, ...), an operator can apply the symbol, or
 * give it to an operator that applies it, so the symbol counts. So
 * `FlatMap([1, 2], x ↦ [x, slowF])` gives `slowF` as data, but
 * `FlatMap([1, 2], x ↦ Sort([x, 3], slowLess))` applies `slowLess`. A
 * symbol at a position that is not in the list above counts as applied,
 * also where its value is data, so the check can decline without need.
 *
 * The callback of a `FlatMap` at a data position is applied: a symbol there
 * counts when its own definition is asynchronous only, and its body (a user
 * function `f(x) := [x, slowF]`) is examined by the same rule, with the
 * result position as data. The value of a symbol (`alias := slowF`) is
 * examined at the position of the symbol.
 */
export function appliesAsyncOnlyOperator(x: Expression): boolean {
  if (!x.engine._hasAsyncOnlyOperator) return false;
  return containsAsyncOnly(x, false, false, true);
}

/**
 * Whether the emptiness of the view `x` can depend on an operator that has
 * only an `evaluateAsync` handler, for a walk that stops at the first
 * element of `x` (`finiteUncountedIsEmpty()`, `collection-utils.ts`). The
 * rule is the one of {@link appliesAsyncOnlyOperator}, with one more data
 * position: a `Map` at a data position has as many elements as its source,
 * whatever its callback gives, so its callback is not examined, and its
 * source is at a data position. So the emptiness of
 * `FlatMap([1, 2], x ↦ Map(slowF, Range(1, x)))` is decided by the walk
 * (the view is not empty), although its elements are known only when
 * `slowF` is awaited. The `isEmpty` facet of `Map` reads its source in the
 * same way.
 */
export function emptinessAppliesAsyncOnlyOperator(x: Expression): boolean {
  if (!x.engine._hasAsyncOnlyOperator) return false;
  return containsAsyncOnly(x, false, false, true, true);
}

/**
 * Whether `x` is an application of a collection operator of the host with
 * an asynchronous handler that reads its elements: `asyncIterator` or
 * `atAsync` (`types-definitions.ts`). The asynchronous route reads such a
 * collection with these handlers.
 */
export function isAsyncHostCollection(x: Expression): boolean {
  if (!isFunction(x)) return false;
  // The handlers are typed by `types-definitions.ts`; the definition of an
  // expression has the narrower mirror of `types-expression.ts`.
  const handlers = x.operatorDefinition?.collection as
    { asyncIterator?: unknown; atAsync?: unknown } | undefined;
  return (
    handlers !== undefined &&
    (handlers.asyncIterator !== undefined || handlers.atAsync !== undefined)
  );
}

/**
 * Whether `x` is a collection of the host with an asynchronous handler
 * (`isAsyncHostCollection()`), or a lazy view that reads one: an operand of
 * the view, or of a lazy view that is an operand, is such a collection, or
 * a symbol whose value is a lazy view that reads one. The view then gives
 * an asynchronous walk, and its element at a position, so that the host
 * handler is used (rule 3 of
 * `docs/plans/2026-10-31-ce111-4-async-lazy-iterator.md`: a custom
 * collection decides for itself). Unlike an operator that has only an
 * `evaluateAsync` handler, such a collection has the same elements on the
 * synchronous route, read with its `iterator` and `at`. An engine on which
 * the host has declared no such collection answers `false` with one field
 * read.
 */
export function readsAsyncHostCollection(x: Expression): boolean {
  if (!x.engine._hasAsyncHostCollection) return false;
  return readsHostCollection(x, new Set());
}

function readsHostCollection(x: Expression, seen: Set<Expression>): boolean {
  if (seen.has(x)) return false;
  seen.add(x);
  if (isSymbol(x)) {
    // A symbol whose value is a lazy view is read with the walk of that
    // value (`eachSteps()`, `boxed-function.ts`).
    const view = (
      x as { _lazyCollectionValue?: () => Expression | undefined }
    )._lazyCollectionValue?.();
    return view !== undefined && readsHostCollection(view, seen);
  }
  if (!isFunction(x)) return false;
  if (isAsyncHostCollection(x)) return true;
  if (!x.isLazyCollection) return false;
  // The walk of a `FlatMap` walks each result of its callback
  // (`First(FlatMap([1], x ↦ S()))`).
  if (
    x.operator === 'FlatMap' &&
    x.nops === 2 &&
    callbackResultReadsHostCollection(x.op2, seen)
  )
    return true;
  return x.ops.some((op) => readsHostCollection(op, seen));
}

/** Whether the result of the callback `f` of a `FlatMap` reads a collection
 * of the host (`readsHostCollection()`): the body of a function literal, or
 * of the function that a symbol names (its definition or its value). A
 * result position of the body (the last statement of a `Block`, a branch of
 * an `If`) is followed. */
function callbackResultReadsHostCollection(
  f: Expression,
  seen: Set<Expression>
): boolean {
  if (isFunction(f, 'Function')) return resultReadsHostCollection(f.op1, seen);
  if (!isSymbol(f)) return false;
  const def = f.operatorDefinition;
  const literal = def?._lambdaLiteral;
  if (literal !== undefined && literal !== f)
    return callbackResultReadsHostCollection(literal, seen);
  if (def?.lambda?.body !== undefined)
    return resultReadsHostCollection(def.lambda.body, seen);
  const value = f.valueDefinition?.value;
  return (
    value !== undefined &&
    isFunction(value, 'Function') &&
    callbackResultReadsHostCollection(value, seen)
  );
}

/** See `callbackResultReadsHostCollection()`. */
function resultReadsHostCollection(
  x: Expression,
  seen: Set<Expression>
): boolean {
  if (isFunction(x, 'Block') && x.nops > 0)
    return resultReadsHostCollection(x.ops[x.nops - 1], seen);
  if (isFunction(x, 'If'))
    return x.ops
      .slice(1)
      .some((branch) => resultReadsHostCollection(branch, seen));
  return readsHostCollection(x, seen);
}

/**
 * Whether the view `x` gives an asynchronous walk when its operator has a
 * `walkSteps` handler: it applies an operator that has only an
 * `evaluateAsync` handler (`appliesAsyncOnlyOperator()`), or reads a
 * collection of the host with an asynchronous handler
 * (`readsAsyncHostCollection()`). Any other view has the same elements on
 * both routes and is read with its synchronous iterator.
 */
export function walksAsynchronously(x: Expression): boolean {
  return appliesAsyncOnlyOperator(x) || readsAsyncHostCollection(x);
}

/** The operators whose operands keep the position of the operator: an
 * operand at a data position is data. */
const DATA_CONSTRUCTORS = new Set(['List', 'Tuple', 'Set']);

/**
 * `held` is `true` inside the operand of a released `Hold`. That operand is
 * not bound, so its applications carry no operator definition: the
 * definition is then looked up by name in the current scope.
 *
 * With `dataPositions` (see {@link appliesAsyncOnlyOperator}), a symbol
 * counts except at a data position; `includeSymbolCallbacks` is then not
 * read.
 */
function containsAsyncOnly(
  x: Expression,
  held = false,
  includeSymbolCallbacks = false,
  dataPositions = false,
  emptinessOnly = false
): boolean {
  // A released quote can reach the same raw node as an ordinary operand,
  // so keep those two resolution contexts separate. Shared nodes and
  // recursive helper definitions are each examined once per context.
  // With `dataPositions`, the same node can be at a data position at one
  // place and at another position elsewhere, and the body of a callback can
  // be a data position or not, so these are two more contexts.
  const seen = [0, 1, 2, 3, 4, 5, 6, 7].map(() => new Set<Expression>());
  // `data`: the value of `e` is data (see `appliesAsyncOnlyOperator()`).
  // `bodyIsData`: `e` is the callback of a `FlatMap` at a data position, so
  // the result position of its body is data.
  const visit = (
    e: Expression,
    inHeld: boolean,
    data = false,
    bodyIsData = false
  ): boolean => {
    const visited =
      seen[(inHeld ? 1 : 0) + (data ? 2 : 0) + (bodyIsData ? 4 : 0)];
    if (visited.has(e)) return false;
    visited.add(e);
    if (isDictionary(e))
      return e.values.some((v) => visit(v, inHeld, dataPositions && data));
    if (!isFunction(e) && !isSymbol(e)) return false;
    const reads = activeQuotationOperands(e);
    if (reads !== undefined) {
      if (reads.unknownRules) return true;
      for (const arg of reads) if (visit(arg, true)) return true;
      for (const predicate of reads.predicates ?? []) {
        if (!isSymbol(predicate)) continue;
        const binding = predicate.engine.lookupDefinition(predicate.symbol);
        const def =
          predicate.operatorDefinition ??
          (isOperatorDef(binding) ? binding.operator : undefined);
        if (def?.evaluateAsync && !def.evaluate) return true;
      }
      return false;
    }
    const name = isSymbol(e) ? e.symbol : e.operator;
    const symbolCounts =
      isSymbol(e) && (dataPositions ? !data : includeSymbolCallbacks);
    const binding =
      e.baseDefinition === undefined && (inHeld || symbolCounts)
        ? e.engine.lookupDefinition(name)
        : undefined;
    const def =
      e.operatorDefinition ??
      (isOperatorDef(binding) ? binding.operator : undefined);
    if (def !== undefined) {
      if (
        (isFunction(e) || symbolCounts) &&
        def.evaluateAsync !== undefined &&
        def.evaluate === undefined
      )
        return true;
      if (def.holdClass === 'quote') return false;
    }
    // A helper application can hide the only asynchronous application in
    // its body. Follow callable values and operator literals transitively.
    // The body of the callback of a `FlatMap` at a data position has its
    // result at a data position: a function literal is visited with
    // `bodyIsData`, and a bare body at a data position. This holds only when
    // `e` is a symbol: its definition is the callback. When `e` is an
    // application at the callback position (`mk(0)`, with
    // `mk := n ↦ slowEmpty`), the body of its definition computes the
    // callback, which can be applied, so the body has no data position.
    const calleeBodyIsData = bodyIsData && isSymbol(e);
    const valueDef =
      e.valueDefinition ?? (isValueDef(binding) ? binding.value : undefined);
    if (def?._lambdaLiteral !== undefined) {
      if (visit(def._lambdaLiteral, false, false, calleeBodyIsData))
        return true;
    } else if (def?.lambda?.body !== undefined) {
      if (visit(def.lambda.body, false, calleeBodyIsData)) return true;
    }
    // A multi-clause user function has no single body: its definition
    // selects one of the function literals of its clauses at each call, so
    // each of these literals is examined. The clause records are under the
    // key that `multi-clause.ts` stores them at. That module imports
    // `boxed-function.ts`, which imports this one, so the records are read
    // structurally here, as `appliesLiteral()` (`function-utils.ts`) does.
    const clauses = (
      def as
        | {
            _multiClauseFunction?: {
              clauses?: ReadonlyArray<{ literal: Expression }>;
            };
          }
        | undefined
    )?._multiClauseFunction?.clauses;
    if (clauses?.some((c) => visit(c.literal, false, false, calleeBodyIsData)))
      return true;
    // The value of a symbol is examined at the position of the symbol: an
    // alias `alias := slowF` at a callback position is applied. The value
    // of the operator of an application (`mk` in `mk(0)`) is the function
    // that the application calls, not the value of the application: it has
    // no data position.
    if (
      valueDef?.value !== undefined &&
      (isSymbol(e)
        ? visit(valueDef.value, false, data, bodyIsData)
        : visit(valueDef.value, false))
    )
      return true;
    if (!isFunction(e) || e._numericStore !== undefined) return false;
    if (dataPositions) {
      // See `emptinessAppliesAsyncOnlyOperator()`: the callback of a `Map`
      // at a data position does not change the count of the `Map`.
      // The shortcut holds when the callback is a function literal or a
      // symbol. Another callback expression (`mk(0)`) is evaluated to find
      // the function, so it is visited at a position that is not data.
      if (emptinessOnly && data && e.operator === 'Map' && e.nops === 2) {
        const callback = e.op1;
        if (!isFunction(callback, 'Function') && !isSymbol(callback)) {
          if (visit(callback, inHeld)) return true;
        }
        return visit(e.op2, inHeld, true);
      }
      return e.ops.some((op, i) =>
        visit(op, inHeld, ...operandPosition(e, i, data, bodyIsData))
      );
    }
    return e.ops.some((op) => visit(op, inHeld));
  };
  return visit(x, held, dataPositions);
}

/** The `data` and `bodyIsData` flags of the operand `i` of `e` (see
 * `containsAsyncOnly()`), when `e` is at a data position (`data`), or is the
 * callback of a `FlatMap` at a data position (`bodyIsData`). */
function operandPosition(
  e: Expression,
  i: number,
  data: boolean,
  bodyIsData: boolean
): [boolean, boolean] {
  if (!isFunction(e)) return [false, false];
  const op = e.operator;
  // The body of a function literal: its result is the callback result of
  // the `FlatMap`, or the function is data and its body is not applied.
  if (op === 'Function') return [i === 0 && (data || bodyIsData), false];
  if (!data) return [false, false];
  if (DATA_CONSTRUCTORS.has(op)) return [true, false];
  if (op === 'If') return [i > 0, false];
  if (op === 'Block') return [i === e.nops - 1, false];
  // The callback of a `FlatMap` is applied, and its result is data.
  if (op === 'FlatMap' && i === 1) return [false, true];
  return [false, false];
}
