import { withCallableBinding } from '../boxed-expression/binders.js';
import type {
  Expression,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';

import type { LoweredLevel } from './map-broadcast-shape.js';
import {
  hasAnnotatedParams,
  lowerLevel,
  sourceElementTypeKey,
} from './map-broadcast-shape.js';
import { mapAutoCompileRunner } from './map-auto-compile.js';
import {
  errorValue,
  withErrorFrames,
} from '../boxed-expression/error-value.js';
import { isNumber } from '../boxed-expression/type-guards.js';
import {
  definingActivation,
  registerCallFrame,
} from '../boxed-expression/ambient-chain.js';
import {
  lazyBroadcastOrigin,
  lazyOperatorBroadcastFrame,
  withExactElements,
} from '../collection-utils.js';
import {
  lazyViewActivationOf,
  readsActivatedName,
} from '../boxed-expression/lazy-view-context.js';

// The broadcast-shape walk moved to `map-broadcast-shape.js` (a leaf shared
// with `map-auto-compile.js`, which cannot import this module — it is imported
// BY it). Re-exported here so the lowering's public surface is unchanged.
export type { Slot, LoweredLevel } from './map-broadcast-shape.js';

/**
 * Drain-time lowering of a stacked lazy-`Map` broadcast chain
 * ("Map fusion" — `docs/COLLECTIONS-MODEL.md`, ratified
 * 2026-07-27).
 *
 * Broadcast arithmetic over a lazy collection stacks lazy `Map`s: the
 * item-103 witness `1 + Mod(Range(0,899) + 29, 900)` canonicalizes to THREE
 * nested `Map`s, so a 900-element drain performs 2,700 full `makeLambda`
 * applications. None of the invoke machinery (fresh `Scope`,
 * `declareParameterActivation`, `holdBodyLocals`,
 * binding-keyed substitution, own-bindings numeric pass) is needed when the
 * mapping function is the shape `lazyBroadcastMap` builds: ONE operator
 * application whose operands are the parameters and closed scalars.
 *
 * This module walks that spine at drain start and reduces each level to
 * `(operator, slot layout, numeric marker)`. The drain then serves an
 * element with `ce._fn(op, args).evaluate()` per level, bypassing `makeLambda`
 * entirely (R1: locus is the `Map` collection handlers — canonical forms,
 * `.json`, serialization, types and facet delegation are untouched).
 *
 * The gate is purely STRUCTURAL (R2): no operator allowlist, no name sets. A
 * level that doesn't match ends the spine there; everything below it drains
 * through the untouched general path.
 */

export interface LoweredSpine {
  /** The base source streams, drained via their own `each()`/`at()`. One
   * entry unless the innermost level is variadic. */
  bases: Expression[];
  /** Innermost FIRST: an element flows `levels[0]` → `levels[n-1]`. */
  levels: LoweredLevel[];
}

interface SpineMemo {
  /** `null` when the instance is not lowerable. */
  spine: LoweredSpine | null;
  /** The `Map` instances consulted by the walk whose mapping function carries
   * an ANNOTATED parameter — the levels whose outcome read a source TYPE.
   * Empty when the walk was purely structural, which makes the memo
   * permanent. */
  typeExprs: Expression[];
  /** The concatenated source element-type keys of `typeExprs` at record
   * time. */
  typeKey: string;
  /** `ce._semanticVersion` at record time (only consulted when `typeExprs`
   * is non-empty). */
  generation: number;
  /** Whether the assumptions were hidden (`ce._factsHidden()`) when
   * the walk ran. An admission on a parameter ANNOTATION reads a source's
   * EFFECTIVE type, which an assumption can narrow, so an outcome recorded
   * inside a fact-blind bracket must not be served to a read that can see the
   * facts, or the other way round
   * (`docs/plans/2026-08-30-assumptions-memo-inventory.md`). Separate from
   * `generation` because opening or closing such a bracket moves no version
   * axis. */
  factsHidden: boolean;
}

/**
 * Memo of the structural lowering, keyed on the `Map` instance the collection
 * handlers receive. Canonical expressions are structurally immutable, so a
 * purely structural outcome needs no invalidation (the same argument as the
 * `lazyMapNumericApproximation` rewrap memo). The NEGATIVE result is memoized
 * too, so a non-lowerable `Map` pays the shape check once.
 *
 * The ONE non-structural outcome — a level admitted (or declined) on a
 * parameter ANNOTATION, which reads the source's TYPE — is recorded together
 * with the source element-type keys the walk read (`sourceElementTypeKey`), at
 * every level of the spine that carries an annotation. A later ask on a NEW
 * mutation generation then REVALIDATES rather than re-derives: recomputing the
 * keys is a type read per source, against a full structural walk of the spine,
 * and an unrelated `ce.assign` leaves them untouched. Only a key that actually
 * MOVED re-derives — which is what the admission requires, since it stands in
 * for the enforcement the lowered path bypasses and must retract with the type
 * that justified it. `at()` makes this load-bearing rather than cosmetic: each
 * access is its own micro-drain, so an unmemoized annotated spine would re-walk
 * per element.
 */
const spineMemo = new WeakMap<Expression, SpineMemo>();

/** The recorded keys of `typeExprs`, recomputed. */
function typeKeyOf(typeExprs: ReadonlyArray<Expression>): string {
  let key = '';
  for (const x of typeExprs) key += sourceElementTypeKey(x) + ';';
  return key;
}

/**
 * Walk the `Map` spine from `expr` (the drained instance) down through
 * single-source lowerable levels. A multi-source lowerable level terminates
 * the walk: its sources become the base streams (a deeper `Map` among them
 * lowers its own spine inside its own iterator — one iterator hop, measured
 * ~free). Returns `undefined` when `expr` itself is not lowerable, in which
 * case the caller uses the untouched general path.
 *
 * Pure structural walk — never evaluates or materializes anything.
 */
export function lowerMapSpine(expr: Expression): LoweredSpine | undefined {
  const ce = expr.engine;
  const factsHidden = ce._factsHidden();
  const recorded = spineMemo.get(expr);
  const memo = recorded?.factsHidden === factsHidden ? recorded : undefined;
  if (memo !== undefined) {
    if (memo.typeExprs.length === 0) return memo.spine ?? undefined;
    if (memo.generation === ce._semanticVersion) return memo.spine ?? undefined;
    // A new generation: revalidate the TYPES the outcome was derived from
    // rather than the outcome itself. Unchanged — the common case, since any
    // `ce.assign` anywhere bumps the generation — the memo stands.
    if (typeKeyOf(memo.typeExprs) === memo.typeKey) {
      memo.generation = ce._semanticVersion;
      return memo.spine ?? undefined;
    }
  }

  // Every `Map` the walk consults whose mapping function carries an annotated
  // parameter, whether it is ADMITTED or DECLINED: a decline that an annotation
  // may have caused is not permanent either (the source's type can improve),
  // so it must be revalidated on the same terms.
  const typeExprs: Expression[] = [];
  if (hasAnnotatedParams(expr)) typeExprs.push(expr);

  const record = (spine: LoweredSpine | null): void => {
    spineMemo.set(expr, {
      spine,
      typeExprs,
      typeKey: typeKeyOf(typeExprs),
      generation: ce._semanticVersion,
      factsHidden,
    });
  };

  let level = lowerLevel(expr);
  if (!level) {
    record(null);
    return undefined;
  }

  const levels: LoweredLevel[] = [level];
  let bases: Expression[];
  // The lazy map of an element-wise application of a user function is not
  // fused with another level. As a source, it is a base: its cells are read
  // through its own handlers, which give a failed cell the error of the eager
  // loop (`lazyBroadcastCell()` in `collections.ts`), and a level of the
  // spine is applied without them. As the drained map, it is the one level
  // of its spine, so the base row is the row of its own sources, which those
  // handlers read.
  const single = lazyBroadcastOrigin(expr) !== undefined;
  // The activation in which the levels walked so far are read: the record of
  // the drained map, else the context of its reader (`undefined`). A source
  // map that keeps another activation (`lazy-view-context.ts`) is a base:
  // its callbacks and its own source read the names of that activation, and
  // a level of the spine runs in the context of the drained map. In
  // `[h(Map(f ↦ f, Filter(t, f ↦ f = c))) for c in …]` with
  // `h(rs) = Mean(Map(r ↦ r, rs))`, the argument keeps the activation of the
  // comprehension, where `c` has a value, and the map of `h` keeps the
  // activation of the call of `h`. A source that reads no name of its
  // activation (`readsActivatedName`) needs none, and is fused: a chain
  // `Map(x ↦ 2x, Map(f ↦ f + 1, L))` that a call returns stays one loop.
  const activation = lazyViewActivationOf(expr);
  for (;;) {
    // A numeric reader must get the original map's memoized elements.
    // Fusing its source would run the callback again (CE-5205).
    if (
      level.arity !== 1 ||
      single ||
      withExactElements(level.expr) !== level.expr
    ) {
      bases = [...level.sources];
      break;
    }
    const source = level.sources[0];
    const own = lazyViewActivationOf(source);
    if (
      lazyBroadcastOrigin(source) !== undefined ||
      (own !== undefined && own !== activation && readsActivatedName(source))
    ) {
      bases = [source];
      break;
    }
    if (hasAnnotatedParams(source)) typeExprs.push(source);
    const inner = lowerLevel(source);
    if (!inner) {
      bases = [source];
      break;
    }
    levels.push(inner);
    level = inner;
  }

  levels.reverse();
  const spine: LoweredSpine = { bases, levels };
  record(spine);
  return spine;
}

/**
 * The first `Error` value carried by a row of `level`, or `undefined` — the
 * lowered path's copy of `invoke`'s `firstErrorArg` (`function-utils.ts`),
 * down to calling `errorValue` with no frame so the bubbled error is
 * byte-identical to the unfused route's. `errorValue` short-circuits on
 * `isValid`, so a row of ordinary values costs one property read per element.
 *
 * When the level is the lazy map of an operator, the error gets the frame of
 * the operator and of the operand of the element, as the eager loop gives it
 * (`lazyOperatorBroadcastFrame()` in `collection-utils.ts`).
 */
function rowError(
  level: LoweredLevel,
  row: ReadonlyArray<Expression>
): Expression | undefined {
  for (const [k, x] of row.entries()) {
    const err = errorValue(x);
    if (err === undefined) continue;
    const frame = lazyOperatorBroadcastFrame(level.expr, k);
    return frame === undefined ? err : withErrorFrames(err, [frame]);
  }
  return undefined;
}

/**
 * The per-drain element runner for a lowered spine (R3/R4).
 *
 * Auto-compile keeps precedence, per level: each level's
 * `mapAutoCompileRunner` is resolved once here (a new runner set is a new
 * drain — the iterator creates one, each `at()` access creates its own
 * micro-drain) and consulted first per element — with the RAW row, exactly as
 * the general iterator consults it — with fallback to direct evaluation.
 *
 * `onLevelFailure` decides what a failed level application produces, because
 * the two general routes are ASYMMETRIC and each lowered route must mirror its
 * own:
 * - the ITERATOR emits the failing level's position-preserving
 *   `absenceMarker` as an ordinary element value, which then flows through the
 *   remaining levels (return the marker to continue);
 * - `at()` short-circuits the whole access (return `undefined` to abort, which
 *   the runner propagates to its caller).
 *
 * `applyGeneral` gives the element of a level for a row as the general route
 * computes it. It is used for a row with an element that holds an error.
 *
 * The returned function maps a base element row to the outer element.
 */
export function makeSpineRunner(
  ce: ComputeEngine,
  spine: LoweredSpine,
  onLevelFailure: (levelExpr: Expression) => Expression | undefined,
  applyGeneral: (
    levelExpr: Expression,
    row: ReadonlyArray<Expression>
  ) => Expression | undefined
): (row: ReadonlyArray<Expression>) => Expression | undefined {
  const levels = spine.levels;
  const runners = levels.map((l) =>
    mapAutoCompileRunner(l.expr, { drainStart: true })
  );
  // Under `.N()` (the numeric marker on the first level), the first level is
  // applied to the base row AS WRITTEN, not to its evaluated elements, and
  // the application is evaluated with `{ numericApproximation: true }`: the
  // element of `Map(f, [v]).N()` is then `f(v).N()`, the value of the direct
  // application. An exact evaluation of the element first can be slow: with
  // `H = Sum(1/k, k, 1, 6000)`, the exact element is a rational with
  // thousands of digits, and `Sin(H).N()` reads `H` numerically. A numeric
  // evaluation of the element first loses the exact structure that the
  // operator reads under `.N()`: `Sin(Pi).N()` is `0` (the float of π gives
  // `1.2e-16` at machine precision), `Floor((25! − 1)/24!).N()` is `24` (the
  // float of the element is `25`), and `Numerator(v).N()` is the numerator
  // of the exact `v`. A user-written `N(…)` body is not the marker, and a
  // level that reads a variable of an enclosing frame (`closureScope`) is
  // evaluated in another scope than its elements: both keep the exact
  // evaluation of the row.
  const writtenBase =
    levels.length > 0 &&
    levels[0].napprox &&
    levels[0].inexact !== true &&
    levels[0].closureScope === undefined;

  return (baseRow) => {
    let row: ReadonlyArray<Expression> = baseRow;
    // The base row arrives RAW from the source's `each()`/`at()`; every later
    // row holds the previous level's already-evaluated result.
    let rowEvaluated = false;
    for (let i = 0; i < levels.length; i++) {
      const level = levels[i];
      // `invoke` step 2 (rung 2 of the error-propagation design): an argument
      // that IS — or embeds — an `Error` makes the application evaluate to
      // that error value, and the body never runs. The lowered path must
      // mirror it exactly: an element that arrived as an error (an inner
      // enforcing level's per-element diagnostic, say) would otherwise be fed
      // to `ce._fn(op, …).evaluate()` and come back as NaN, laundering the
      // diagnostic the unfused route preserves. The error becomes the element's
      // result for this level and flows on through the remaining ones, where
      // this same check passes it along — exactly what the nested general
      // iterators do.
      let err = rowError(level, row);
      let v: Expression | undefined;
      if (err === undefined) v = runners[i]?.(row);
      if (err === undefined && v === undefined) {
        // Under `.N()`, the row as written is the operand row of the first
        // level (`writtenBase` above): the evaluation of the application
        // evaluates each operand.
        if (!rowEvaluated && !writtenBase) {
          // `makeLambda` step 4 evaluates every argument in the calling scope
          // before the body runs: a row of symbols carrying assigned values
          // would otherwise pass through raw. A second `.evaluate()` of a
          // symbolic value reuses its memo only for a non-lazy operator
          // (`_primeUnchangedResult`, `boxed-function.ts`); a lazy one (`Add`,
          // `Multiply`) is evaluated again.
          row = row.map((e) => e.evaluate());
          rowEvaluated = true;
          // `invoke` step 4: an argument that only became an error when
          // EVALUATED bubbles like a literal one.
          err = rowError(level, row);
        }
        // An argument that holds an error without being one: the general
        // route decides whether the body runs. It runs for a list, a set or a
        // dictionary, and the element is the error for a tuple. The direct
        // application below would stay unevaluated for a dictionary, because
        // its operand is the invalid value itself and not a parameter.
        if (err === undefined && row.some((e) => !e.isValid))
          v = applyGeneral(level.expr, row);
        else if (err === undefined) {
          if (level.identity) v = row[level.slots![0] as number];
          else {
            const slots = level.slots!;
            const args: Expression[] = [];
            for (const s of slots)
              args.push(typeof s === 'number' ? row[s] : (s as Expression));
            const opts = level.napprox
              ? { numericApproximation: true as const }
              : undefined;
            // A level whose operands closed over an enclosing frame must be
            // evaluated INSIDE that closure chain: the lowered path runs in the
            // ambient scope, where a captured variable is unbound once its
            // defining call has returned (a lazy `Map` outlives it). Levels
            // whose operands are all literals — the shape this fusion was built
            // for — record no scope and keep the original zero-scope-work path.
            //
            // Push the body scope's PARENT, not the body scope: the chain the
            // closed-over operand must resolve in starts one level OUT. The
            // body scope's own bindings are the literal's parameters — which
            // this path supplies positionally, never by name — plus whatever
            // canonicalization auto-declared there, and both are VALUELESS. A
            // free symbol of the body that the enclosing literal binds is
            // auto-declared into the inner scope too, so pushing the body
            // scope makes that valueless shadow win over the binding that
            // actually holds the value, and the element comes back symbolic
            // (Tycho item 160: `Min(Map(k ↦ Max(Map(j ↦ j·k, M)), L))`
            // evaluated to `Min(Max(k, 3k), …)` with `k` free). This mirrors
            // the general route, which pushes `freshScope` and reaches the
            // closure chain through its parent — `bodyScope` is never in
            // `makeLambda`'s lookup path for a non-parameter name either.
            //
            // Read at DRAIN time, not when the level was lowered: the spine is
            // memoized on the `Map` instance, and the activation that holds
            // the values is the one on the links from the current lexical
            // scope at the drain (see below).
            //
            // The frame is a NEW empty scope whose parent is the closure's
            // parent, not the closure's parent itself: popping a frame
            // disposes every value definition of its scope (see
            // `discardEvalContext()` in `engine-scope.ts`). Pushing the
            // closure's parent directly disposed its definitions after each
            // element — the global definitions when the function was written
            // at the top level, which dropped their assumptions and made
            // every memo that reads a global symbol outdated.
            //
            // An evaluation of a scoped node runs with an activation of the
            // node's local scope in place of the scope itself, and the
            // activation holds the values of the current iteration: the
            // chain starts at that activation when the closure's parent is
            // such a scope (`definingActivation`).
            //
            // The frame is registered as a call frame of the body scope, with
            // no binding and no value, as the general route registers the
            // frame of its call (`holdBodyLocals()` in `function-utils.ts`).
            // A function literal nested in an operand has the body scope as
            // the parent of its own scope, and its drain finds this frame on
            // the links: the chain from it reaches the values of the
            // enclosing call. Without the registration, the nested drain
            // starts at the body scope itself, whose parent is the valueless
            // scope of the enclosing literal: in
            // `q0 ↦ Sum(Map(q1 ↦ Sum(Map(q2 ↦ Distance(q0, q2), P)), P))`
            // `q0` had no value at the innermost level (CE-1331).
            //
            // The parent is found as the general route finds it
            // (`definingActivation()`): a scope that holds no values, the
            // frame of the outer names of a `let`, is copied onto the
            // activation of the block that holds the declaration (CE-3388).
            const closureParent = level.closureScope
              ? definingActivation(ce.context.lexicalScope, level.closureScope)
              : undefined;
            if (closureParent) {
              const frame: Scope = {
                parent: closureParent,
                bindings: new Map(),
              };
              registerCallFrame(frame, level.closureScope!, new Map());
              ce.pushScope(frame);
              try {
                v = (
                  level.application === undefined
                    ? ce._fn(level.op!, args)
                    : withCallableBinding(level.application, () =>
                        ce._fn(level.op!, args)
                      )
                ).evaluate(opts);
              } finally {
                ce.popScope();
              }
            } else
              v = (
                level.application === undefined
                  ? ce._fn(level.op!, args)
                  : withCallableBinding(level.application, () =>
                      ce._fn(level.op!, args)
                    )
              ).evaluate(opts);
            if (level.inexact === true && v !== undefined) v = inexact(ce, v);
          }
        }
      }
      // A level whose operator evaluated to an `Error` value answers with
      // that error, as the general route does: `makeLambda` gives the error
      // its body produced as the value of the application
      // (`bodyResultValue()` in `function-utils.ts`). Read as a level
      // failure instead, the error was replaced by the absence marker, so
      // `Map(x ↦ ToUpperCase(x), ["a", Missing])` held `Missing` where
      // `Map(ToUpperCase, ["a", Missing])` holds the `incompatible-type`
      // error.
      if (err === undefined && v !== undefined && v.isValid === false)
        err = errorValue(v);
      if (err !== undefined) {
        // Bubbled, not a level FAILURE: the error is the element's value on
        // both routes (the iterator emits it, `at()` returns it), so it must
        // not go through `onLevelFailure` (whose `at()` arm aborts the access).
        row = [err];
        rowEvaluated = true;
        continue;
      }
      // A value that holds an error without being one is the value of the
      // element, as on the general route: a list with a failed cell (the
      // broadcast `[(1, 2)] + 1` is `[<error>]`), or a dictionary with a
      // failed entry. The absence marker in its place would hide the error.
      if (v === undefined) {
        v = onLevelFailure(level.expr);
        if (v === undefined) return undefined;
      }
      row = [v];
      rowEvaluated = true;
    }
    return row[0];
  };
}

/**
 * The result of a level whose body was a one-operand user-written `N(…)`
 * (`LoweredLevel.inexact`). The level is evaluated with
 * `{ numericApproximation: true }`, as the `.N()` method does, and that keeps
 * an integer exact. The `N` operator always gives an inexact result, so
 * convert an exact finite number to a float, in the same way as the `N`
 * evaluate handler (`inexactResult()` in `library/core.ts`). The float follows
 * the working precision of the engine. Any other result (a list, a lazy
 * collection, a symbolic expression) goes through the `N` operator itself,
 * so the value is the same as on the general route.
 */
function inexact(ce: ComputeEngine, v: Expression): Expression {
  if (isNumber(v)) {
    if (!v.isExact || v.isFinite !== true) return v;
    const re = v.bignumRe ?? v.re;
    const im = v.im;
    return ce.number(ce._inexactNumericValue(im === 0 ? re : { re: v.re, im }));
  }
  return ce._fn('N', [v]).evaluate();
}
