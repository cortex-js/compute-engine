import type {
  Expression,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';

import type { Type } from '../../common/type/types.js';

import {
  isFreeCallHead,
  isFunction,
  isSymbol,
  sym,
} from '../boxed-expression/type-guards.js';
import { isQualifiedName } from '../library-shadowing.js';
import { functionLiteralDefiningScope } from '../function-utils.js';
import { isLiteralUnitOperand } from '../boxed-expression/operand-evaluation.js';
import { isQuotationPosition } from '../boxed-expression/quotation.js';
import { isValueDef } from '../boxed-expression/definition-guards.js';
import { functionLiteralParameterType } from '../boxed-expression/function-literal.js';
import { isSubtype } from '../../common/type/subtype.js';
import { withoutNothing } from '../../common/type/omission.js';
import { typeToIdentityKey } from '../../common/type/serialize.js';
import {
  collectionElementType,
  resolveTypeForCompilation,
} from '../../common/type/utils.js';

/**
 * The *broadcast shape* of a single lazy-`Map` level — the structural gate
 * shared by the two drain-time optimizations that key on it:
 *
 * - `map-lowering.ts` (Map fusion, 2026-07-27): walks a spine of such levels
 *   and serves each element with a direct application, bypassing
 *   `makeLambda`;
 * - `map-auto-compile.ts` (the exact-mode compile tier, 2026-07-31): proves
 *   an unmarked broadcast-shaped level integer-closed and overflow-free, then
 *   compiles it.
 *
 * This module is a LEAF (no imports from either consumer): `map-lowering.ts`
 * already imports `map-auto-compile.ts` for the per-level runner, so the
 * shape walk cannot live in either of them without a cycle.
 */

/** An operand of a lowered level: either a closed (parameter-free) operand of
 * the original canonical body — used as-is, so it carries its bindings — or
 * the 0-based index of the parameter it names within the level's element
 * row. */
export type Slot = Expression | number;

export interface LoweredLevel {
  /** Original call carries the lexical head binding through fusion. */
  application?: Expression;
  /** The level's own `Map` instance — the key `mapAutoCompileRunner` and the
   * compile caches are keyed on. */
  expr: Expression;
  /** The body is a bare parameter symbol: the element passes through
   * unchanged. Never set when `napprox` is true (the numeric marker must
   * still be applied). */
  identity: boolean;
  /** The applied operator (absent for an identity level). */
  op?: string;
  /** The operand layout (absent for an identity level; for an identity level
   * `slots[0]` is the pass-through row index). */
  slots?: Slot[];
  /** The body carried the `Block(NumericApproximation(…))` numeric marker or
   * a one-operand user-written `Block(N(…))`: this level evaluates with
   * `{ numericApproximation: true }`. */
  napprox: boolean;
  /** The body was a one-operand user-written `N(…)`. The `N` operator always
   * gives an inexact result, also when the value is an integer, so the drain
   * converts an exact number result of this level to a float, as the `N`
   * evaluate handler does. Set only when `napprox` is true. */
  inexact?: boolean;
  /** The number of source collections of this level (= parameter count). */
  arity: number;
  /** The level's source operands (everything but the mapping function). */
  sources: ReadonlyArray<Expression>;
  /** The mapping function's BODY scope, when a slot operand carries a FREE
   * SYMBOL — a variable the lambda closed over rather than a literal.
   *
   * The lowered path evaluates in the AMBIENT scope, so such an operand only
   * resolves while its defining frame is still current. A lazy `Map` returned
   * from a function outlives that frame: `f(k) = Map(x ↦ x + k, [1,2])` drained
   * by the caller resolved `k` to nothing and produced `[k+1, k+2]`. The
   * closure chain itself is intact (the callback keeps the activation it
   * was made in), so the fix is for the drain to evaluate INSIDE it.
   *
   * The drain pushes this scope's **parent**, not the scope itself, and reads
   * it at drain time rather than here — see `makeSpineRunner`. Both halves are
   * load-bearing; the reasons are recorded there.
   *
   * `undefined` when every slot operand is a literal — the shape the fusion
   * work was built for (`1 + Mod(Range(0,899) + 29, 900)`), which keeps the
   * original zero-scope-work path. */
  closureScope?: Scope;
  /** A parameter ANNOTATION was admitted on the evidence of a source's element
   * TYPE (see `annotationSatisfiedBySource`), so this outcome is not purely
   * structural: an INFERRED source type can retract under a reassignment, and
   * the admission — which stands in for the enforcement the lowered path
   * bypasses — must then be re-asked.
   *
   * The consumers' memos do not key on this flag (a DECLINED annotation is
   * just as impermanent, and produces no level to carry it): they record
   * {@link sourceElementTypeKey} for every consulted `Map` that
   * {@link hasAnnotatedParams}, and revalidate those keys on a new mutation
   * generation. The flag reports the provenance of an admitted level. */
  typeSensitive?: boolean;
}

/**
 * `true` when `e`, or an application in its operands, calls a function that
 * the user defined (`DefineFunction`, `h(k) = …`) outside the global scope,
 * or calls a symbol that holds a function value (`Assign(h, k ↦ …)`,
 * `Declare(g, 'unknown', x ↦ …)`) whose value definition is not the one that
 * the global scope binds.
 *
 * Such a function reads its free symbols in the scope where it was defined.
 * When that scope is a block that ran on the asynchronous route, its locals
 * are in a copy of the scope (an activation), and after the block ends a
 * call finds that copy only through the scope chain of the caller
 * (`definingScopeOf`, `function-utils.ts`). So the drain evaluates the
 * application inside the closure chain, as for a closed-over operand. In the
 * ambient scope,
 * `Block(Declare(c, 'real', 5), DefineFunction(h, k ↦ c + k), Map(k ↦ h(k), [1, 2]))`
 * gave `[c + 1, c + 2]` with `evaluateAsync()`, and `Map(k ↦ k + h(1), [1, 2])`
 * in the same block gave `[c + 2, c + 3]`. The test does not depend on
 * whether an asynchronous evaluation ran before: a function defined in any
 * scope other than the global scope is included.
 */
function callsLocalUserFunction(ce: ComputeEngine, e: Expression): boolean {
  if (!isFunction(e)) return false;
  const globalScope = ce._evalContextStack[1]?.lexicalScope;
  const literal = (
    e.operatorDefinition as { _lambdaLiteral?: Expression } | undefined
  )?._lambdaLiteral;
  const scope = functionLiteralDefiningScope(literal);
  if (scope !== undefined) {
    if (scope !== globalScope && scope !== globalScope?.parent) return true;
  }
  // The head is a symbol that holds a function value (`h := k ↦ c + k`, or
  // `Declare(g, 'unknown', x ↦ c + x)`), not a function definition. A local
  // of a block is not visible in the ambient scope, so the application
  // stays unevaluated there: in the ambient scope,
  // `Block(Assign(h, k ↦ 1 + k), Map(k ↦ h(k), [1, 2]))` gave `[h(1), h(2)]`
  // with `evaluate()` and with `evaluateAsync()`. Only a symbol bound in the
  // global scope can be called from the ambient scope.
  const valueDef = e.valueDefinition;
  if (valueDef !== undefined) {
    const isGlobal = [globalScope, globalScope?.parent].some((s) => {
      const binding = s?.bindings.get(e.operator);
      return (
        binding !== undefined &&
        isValueDef(binding) &&
        binding.value === valueDef
      );
    });
    if (!isGlobal) return true;
  }
  return e.ops.some((x) => callsLocalUserFunction(ce, x));
}

/**
 * `true` when the head of the application `body` is declared IMPURE. Read from
 * the node's own definition; the body of a `.N()` rewrap is re-boxed from
 * MathJSON and can arrive UNBOUND, so fall back to a by-name lookup rather
 * than canonicalizing (canonicalization would reorder the operands the slot
 * layout is read from).
 */
function isImpureHead(ce: ComputeEngine, body: Expression): boolean {
  const bound = body.operatorDefinition;
  if (bound) return bound.pure === false;
  const def = ce.lookupDefinition(body.operator);
  if (def && 'operator' in def) return def.operator.pure === false;
  return false;
}

// A lowered application has no call frame to own a nested sample.
// Sum(Map(i => Random(), xs)) must get a new sample for each outer row.
function needsSampleFrame(expr: Expression): boolean {
  return (
    isFunction(expr) &&
    !expr.isPure &&
    (expr.isCollection || expr.ops.some(needsSampleFrame))
  );
}

/**
 * Is the ANNOTATION on a mapping-function parameter provably a no-op for the
 * elements it will receive?
 *
 * The lowered/fused path evaluates the level's application directly, bypassing
 * the per-application `Typed`-parameter enforcement the interpreter performs
 * (`withEnforcedParams`). Under the annotation-as-contract ruling
 * (`docs/TYPE-SYSTEM.md`, ruling 2) an
 * annotated literal must error LOUDLY on a violating element, so the gate may
 * only accept an annotated parameter when that enforcement cannot fire: the
 * source's element type is provable AND every element it claims already
 * satisfies the annotation.
 *
 * Positive evidence only — an unprovable source element type
 * (`undefined`/`unknown`/`any`) declines, and so does an annotation NARROWER
 * than the element type (element `number` vs annotation `integer`): those keep
 * today's behavior and fall back to the unfused path that raises the error.
 */
function annotationSatisfiedBySource(
  param: Expression,
  source: Expression | undefined
): boolean {
  const declared = functionLiteralParameterType(param);
  if (declared === undefined) return false;
  const elt = sourceElementType(source);
  if (elt === undefined) return false;
  // The subtype question is asked on the UNRESOLVED element and annotation
  // types: NOMINAL opacity is a property of `isSubtype` (a nominal reference is
  // deliberately not a subtype of its definition, `subtype.ts`), and resolving
  // either side here would erase that identity and admit a level whose
  // enforcement DOES fire — silently, since the lowered path bypasses it.
  // `isSubtype` unfolds STRUCTURAL aliases (`{alias: true}`) on either side
  // itself, so an alias annotation is still discharged.
  return isSubtype(elt, declared);
}

/**
 * The PROVABLE element type of a `Map` source operand, or `undefined` when
 * there is no positive evidence (`unknown`/`any`/no collection type).
 *
 * Only the source's COLLECTION layer is resolved — a collection type spelled as
 * a type reference has to be unfolded before its element type can be read — and
 * the element type itself is returned as-is, so a nominal element keeps its
 * identity for the subtype question above.
 */
function sourceElementType(source: Expression | undefined): Type | undefined {
  if (source === undefined) return undefined;
  // A raw (unbound) operand reports nothing: read the type from the canonical
  // form, as the element-type inference hook does. Only reached for an
  // annotated parameter (or its revalidation), so the common bare-parameter
  // gate pays nothing.
  const src = source.isCanonical ? source : source.canonical;
  const elt = collectionElementType(resolveTypeForCompilation(src.type.type));
  if (elt === undefined || elt === 'unknown' || elt === 'any') return undefined;
  return withoutNothing(elt);
}

/**
 * A key over the ONE non-structural input {@link lowerLevel} reads: the element
 * TYPE of each source of a `Map` whose mapping function carries an annotated
 * parameter.
 *
 * The consumers' memos (`lowerMapSpine`, `exactTierShape`) record it alongside
 * the outcome, so a later ask on a new mutation generation REVALIDATES instead
 * of re-deriving: an unrelated `ce.assign` leaves every key untouched and the
 * memoized outcome stands, while a source type that actually moved changes its
 * key and forces the full walk (which then admits, or declines and errors
 * loudly, on the new evidence). Each `at()` access is its own micro-drain, so
 * that difference is the whole cost of the annotated spelling on the random-
 * access route.
 */
export function sourceElementTypeKey(expr: Expression): string {
  if (!isFunction(expr, 'Map') || expr.nops < 2) return '';
  let key = '';
  for (const source of expr.ops.slice(1)) {
    const elt = sourceElementType(source);
    key += (elt === undefined ? '?' : typeToIdentityKey(elt)) + '|';
  }
  return key;
}

/**
 * Does `expr`'s mapping function carry an ANNOTATED parameter? A cheap
 * syntactic test, asked by the consumers at EVERY level they consult to decide
 * whether that level's outcome needs a {@link sourceElementTypeKey} recorded:
 * an annotation makes the outcome of {@link lowerLevel} depend on the source's
 * TYPE, and neither verdict is permanent — assigning the source a value whose
 * element type satisfies the annotation admits a level that declined, and a
 * retraction revokes one that was admitted.
 */
export function hasAnnotatedParams(expr: Expression): boolean {
  if (!isFunction(expr, 'Map') || expr.nops < 2) return false;
  const fn = expr.op1;
  if (!isFunction(fn, 'Function')) return false;
  return fn.ops.slice(1).some((p) => isFunction(p, 'Typed'));
}

/**
 * The structural gate (§4, R2). A level is lowerable iff it is a `Map` whose
 * mapping function is *broadcast-shaped*: a canonical `Function` literal with
 * parameters that are bare symbols — or annotated symbols whose annotation the
 * source's element type provably satisfies — one per source, whose body — after
 * unwrapping a single-statement `Block` and then an optional numeric marker
 * (`NumericApproximation`) — is
 * either a bare parameter symbol or a single function application each of
 * whose operands is a parameter symbol or a parameter-free subexpression, and
 * whose head is not declared impure. {@link isImpureHead} performs that
 * scope-safety check.
 *
 * Side-effect free: nothing is evaluated or materialized.
 */
export function lowerLevel(expr: Expression): LoweredLevel | undefined {
  if (!isFunction(expr, 'Map')) return undefined;
  if (expr.nops < 2) return undefined;

  const fn = expr.op1;
  if (!isFunction(fn, 'Function')) return undefined;

  // The parameters must be symbols, one per source. A `["Typed", …]`
  // annotation is accepted — and treated as the bare inner symbol for
  // everything downstream, so the lowered level is structurally identical to
  // the bare-parameter case — only when the corresponding source's element type
  // provably satisfies it (see `annotationSatisfiedBySource`); any other
  // annotation declines the level.
  const params = fn.ops.slice(1);
  const sources = expr.ops.slice(1);
  const arity = sources.length;
  if (params.length !== arity) return undefined;
  const names: string[] = [];
  let typeSensitive = false;
  for (let i = 0; i < params.length; i++) {
    let p = params[i];
    if (isFunction(p, 'Typed')) {
      if (!annotationSatisfiedBySource(p, sources[i])) return undefined;
      typeSensitive = true;
      p = p.op1;
    }
    if (!isSymbol(p)) return undefined;
    const name = sym(p);
    if (name === undefined) return undefined;
    names.push(name);
  }

  let body = fn.ops[0];
  if (body === undefined) return undefined;

  // A canonical body is a scoped `Block`; only a SINGLE-statement block is
  // in shape. Keep its scope: it is the head of the literal's closure chain,
  // and a slot operand that closed over an enclosing frame can only be
  // resolved inside it.
  let bodyScope: Scope | undefined;
  if (isFunction(body, 'Block')) {
    if (body.nops !== 1) return undefined;
    bodyScope = body.localScope ?? undefined;
    body = body.op1;
  }
  let needsClosureScope = false;

  // The numeric marker (`Block(NumericApproximation(inner))`), from the `.N()`
  // method of a lazy `Map` (`lazyMapNumericApproximation`) and the numeric
  // element-wise sums and products (`lazyBroadcastMap` with
  // `numericApproximation`). A one-operand user-written `N(inner)` is lowered
  // in the same way, but its result is always inexact, which a level
  // evaluated with `{ numericApproximation: true }` does not give: the
  // `inexact` flag tells the drain to convert an exact result to a float. A
  // two-operand `N(inner, digits)` also rounds, and is not lowered.
  let napprox = false;
  let inexact = false;
  if (isFunction(body, 'NumericApproximation') && body.nops === 1) {
    napprox = true;
    body = body.op1;
  } else if (isFunction(body, 'N') && body.nops === 1) {
    napprox = true;
    inexact = true;
    body = body.op1;
  }

  if (isSymbol(body) && !isQualifiedName(body)) {
    const index = names.indexOf(sym(body) ?? '');
    if (index < 0) return undefined;
    // An identity body under the numeric marker is NOT a pass-through: the
    // marker must still be applied. Model it as an application of the marker
    // to the parameter. Under a user-written `N`, model it as an application
    // of `N` to the parameter.
    if (napprox)
      return {
        expr,
        identity: false,
        op: inexact ? 'N' : 'NumericApproximation',
        slots: [index],
        napprox,
        inexact,
        arity,
        sources,
        typeSensitive,
      };
    return {
      expr,
      identity: true,
      slots: [index],
      napprox,
      arity,
      sources,
      typeSensitive,
    };
  }

  if (!isFunction(body)) return undefined;

  // A body that owns a scope binds names (`Sum`, `Product`, `D`, `Integrate`,
  // a `Block` nested in the body). The lowered path rebuilds the application with
  // `ce._fn(op, args)`, a new node without that scope, so a bound name read
  // as a free one: `Max(Map(j ↦ Sum(k, Limits(k, 1, 3)), [10, 20]))` was
  // `Max(3k, 3k)` (CE-1316). The general path keeps the node.
  if (body.localScope !== undefined) return undefined;

  // A body whose head is a parameter (`w => w(1)` mapped over a list of
  // functions) applies the ELEMENT, so it is not an operator application. The
  // lowered path would evaluate `ce._fn('w', …)` in the ambient scope, where
  // `w` does not hold the element, and the call would stay unevaluated. The
  // general path binds the parameter to the element and applies it.
  if (names.includes(body.operator)) return undefined;

  // A body whose head had no definition when it was boxed (a free call head,
  // `isFreeCallHead()`) resolves its head when the call is evaluated. The
  // lowered path rebuilds the call with `ce._fn(op, args)`, which does not
  // record the home scope of the head, so the call was not canonical: in
  // `Length(Filter(Map(k ↦ g(k), 1..3), k ↦ k < 2.5))` with `g` not
  // declared, the comparison of `g(1)` threw "Not canonical" (CE-1753). The
  // general path keeps the node.
  if (isFreeCallHead(body)) return undefined;

  // Scope safety. The general path runs the body inside a FRESH function
  // frame; the lowered path evaluates the application in the AMBIENT scope. A
  // body whose head WRITES scope (`Assign`, `Declare`, `Assume`) would
  // therefore leak its mutation engine-wide. The gate is derived from the
  // operator DEFINITION — no name list: lower only when purity is not
  // `false`. Heads that are impure but scope-safe (`Random`, …) fall back to
  // the general path too: an accepted perf-only concession, not a
  // correctness one. A head with NO definition may pass — an unknown operator
  // cannot write scope and evaluates identically on both paths.
  if (isImpureHead(expr.engine, body)) return undefined;

  if (callsLocalUserFunction(expr.engine, body)) needsClosureScope = true;

  const slots: Slot[] = [];
  for (const o of body.ops) {
    // A name in a unit operand is the unit, also when a parameter has the same
    // name: the element does not replace the `m` of `m => 3 m`. The operand is
    // passed as written, and reads no variable of an enclosing scope.
    if (isLiteralUnitOperand(body, slots.length, o)) {
      slots.push(o);
      continue;
    }
    if (isSymbol(o) && !isQualifiedName(o)) {
      const index = names.indexOf(sym(o) ?? '');
      if (index >= 0) {
        // A slot would pass the element as a value. A quoted parameter
        // such as s in s => Rule(s, 2) must remain the written name.
        if (isQuotationPosition(body, slots.length)) return undefined;
        slots.push(index);
        continue;
      }
    }
    // A closed operand: kept as the ORIGINAL node so it carries its bindings
    // (reactivity) and its impurity (draw order) exactly as the interpreter's
    // body evaluation does. The `.N()` rewrap
    // (`lazyMapNumericApproximation`) re-boxes the body from MathJSON, so its
    // operands can arrive UNBOUND; bind them here, once per instance —
    // `.canonical` binds structure without substituting assigned symbol
    // values, so reactivity and impurity are preserved.
    //
    // An operand that is not canonical in a canonical body is an operand
    // that a lazy head holds as written, and its evaluate handler reads it
    // so: the stage of `Pipe` gets the piped value as its missing argument
    // only while it is not canonical (`pipeStageAsCall()` in `core.ts`).
    // Such an operand is passed as written, as the general path passes it.
    // Canonicalized, `Map(r ↦ r |> Take(2), xs)` gave the error of
    // `Take(2)` with a missing argument for each element (CE-1972).
    if (o.has(names)) return undefined;
    const operand = o.isCanonical || body.isCanonical ? o : o.canonical;
    if (needsSampleFrame(operand)) return undefined;
    // A free symbol here is a CLOSED-OVER variable, not a closed value: it
    // resolves by binding lookup, and the lowered path looks up in the ambient
    // scope. Record the body scope so the drain can evaluate inside the
    // closure chain (see `closureScope`).
    if (operand.symbols.length > 0) needsClosureScope = true;
    slots.push(operand);
  }

  return {
    expr,
    identity: false,
    op: body.operator,
    application: body,
    slots,
    napprox,
    inexact,
    arity,
    sources,
    closureScope: needsClosureScope ? bodyScope : undefined,
    typeSensitive,
  };
}
