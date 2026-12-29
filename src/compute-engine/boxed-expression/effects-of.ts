import { activeQuotationOperands } from './quotation-operands.js';
import type { EffectLabel, EffectSet, Type } from '../../common/type/types.js';
import type { ComputedEffects } from '../../common/type/effects.js';
import {
  hasDeclaredEffectLabel,
  isCoFiniteEffects,
  isPureComputedEffects,
  sameEffectSet,
  subtractEffects,
  unionComputedEffects,
  unionEffectSets,
} from '../../common/type/effects.js';
import {
  collectionElementType,
  functionResult,
  signatureArms,
  signatureEffects,
} from '../../common/type/utils.js';
import {
  isObjectType,
  isSubtype,
  objectLayoutOfType,
} from '../../common/type/subtype.js';
import { arrayCellType } from '../../common/type/array-storage.js';
import { INDEXED_COLLECTION_SHAPE_TYPE } from '../../common/type/primitive.js';
import { couldBeUnkeyedCollectionOperand } from '../collection-utils.js';
import {
  indexedProtocolsWithProperty,
  qualifiedProtocolRecord,
  visibleRecords,
} from '../protocol-member-index.js';
import { hasProtocolHeldEdges, protocolEdges } from '../conformance-store.js';
import { protocolMemberEffects } from './protocol-member-effects-hook.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { overloadArms, resolveOverload } from './overload.js';
import { waitingMemberDispatcher } from './definition-guards.js';
import { isStoredPlace, tuplePatternPlaces } from './tuple-pattern.js';
import type { ProtocolRecord } from '../types-engine.js';

import type {
  BoxedOperatorDefinition,
  BoxedValueDefinition,
  Expression,
  FunctionInterface,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';

import {
  isDictionary,
  isFreeCallHead,
  isFreeName,
  isFunction,
  isNumber,
  isString,
  sym,
} from './type-guards.js';
import {
  callFrameBodyOf,
  equivalentChains,
  isActivatedDefinition,
} from './ambient-chain.js';
import {
  beginEffectsDerivation,
  endEffectsDerivation,
  notePartialEffects,
} from './effects-derivations.js';

/**
 * # The runtime effect channel (`docs/EFFECTS-MODEL.md`, "Runtime counterpart")
 *
 * ONE expression-level computation implementing the projection rule
 *
 * ```
 * effects(op(a₁ … aₙ)) = ownEffects(op) ∪ ⋃ᵢ contribution(aᵢ)
 * ```
 *
 * where the **contribution** of an operand separates *producing* it from
 * *invoking/evaluating* it:
 *
 * - **eager, non-function**: its own effects (recurse);
 * - **eager, function-valued** (an inline literal, a symbol bound to a
 *   function — resolved through its CURRENT binding — or an opaque declared
 *   function): `effectsOf(aᵢ) ∪ (latent(aᵢ) − discharge(op, i))`. Production
 *   effects are never discharged: the draw behind `Use(MakeCallback())` fires
 *   when the operand is evaluated, whatever `Use` then does with the result.
 *   The latent half is gated PER POSITION by the `invokes` metadata (read
 *   through `invokesAt`): a non-invoking position only STORES or SELECTS the
 *   value, so `List(randomF)` and `If(c, randomF, pureF)` are pure to build;
 * - **held, may-evaluate** (the default for `lazy` positions — a `Sum` body,
 *   the `WithRandomSeed` body): `effectsOf(aᵢ) − discharge(op, i)`, where a
 *   discharge the operand provably ESCAPES does not apply — see
 *   {@link effectiveDischarge};
 * - **held, quote/store** (`holdClass: 'quote'` — `Hold`): only active
 *   escape arguments contribute during construction. The deferred effects
 *   resurface at forcing (`holdClass: 'release'` — `ReleaseHold`), which is
 *   itself an application: the projection strips one quote layer and recurses
 *   into the content there, resolving a symbol-bound held value through its
 *   binding like any callback.
 *
 * Two consumers are views of this channel: `isPure` (no impurity label — see
 * `boxed-function.ts`), and the pending-draw walk of `library/core.ts`, which
 * additionally keys on the two runtime frame fields.
 *
 * The computation is **write-free**: definitions are resolved by name (the
 * `isImpureHead` pattern of `library/map-broadcast-shape.ts`), nothing is bound
 * or canonicalized. Results are memoized on `BoxedFunction` (`_effects`)
 * behind the `ce._callableVersion` axis PLUS an `_effectsScope` identity
 * stamp — the pair is what keeps "resolve through the current binding"
 * honest: an event that can change what a name resolves to as a CALLABLE
 * advances the axis, while the scope stamp catches a re-resolution under a
 * different ambient chain (a clean scope pop then costs nothing). The
 * original spelling of this guard was the coarse `ce._anyVersion`; it moved
 * to the callable axis when `_effects` was re-keyed
 * (`docs/EFFECTS-MODEL.md` §6).
 *
 * A name can have no definition when
 * it is read (a free name: boxing declares nothing), and a later declaration
 * of it advances no axis. Each by-name lookup of this walk then goes through
 * {@link lookupByName}, which records the name and the definition it
 * resolves to in the lookup record of the effects computation in progress
 * ({@link EffectsLookups}): the `_effects` memo of a node, and the
 * dictionary memo below, are computed again when one of the names of their
 * record resolves to another definition. These records are private to the
 * effects memos: they do not go through the shared collectors of
 * `object-deps.ts`, so no other cache that encloses an effects computation
 * (the memo of a stored value, the element memo of a lazy collection)
 * depends on them.
 */

/** The names that one effects computation resolved by name, each with the
 * definition it resolved to (`undefined` for none), and the value
 * definitions whose value it read and whose values are held by activations
 * (`isActivatedDefinition()`, `ambient-chain.ts`), each with the value it
 * read. Two activations of one scope can hold two values of such a
 * definition, and the memos are served in every activation of a scope
 * whose chain is equivalent (`equivalentChains()`). */
export type EffectsLookups = Map<
  string | BoxedValueDefinition | HomeRead,
  unknown
>;

/** The key of a read of the name `name` of the node `node` from the scope
 * that the node was boxed in (`nodeDefinition()`), one for each node. */
class HomeRead {
  constructor(
    readonly node: Expression,
    readonly name: string
  ) {}
}
const homeReads = new WeakMap<Expression, HomeRead>();

/** One lookup record for each effects
 * computation in progress, the innermost last. */
const _effectsLookupStack: EffectsLookups[] = [];

/** The definition `name` resolves to in the current context, as
 * `ce.lookupDefinition()` gives it. The
 * read is recorded in the lookup record of the innermost effects computation
 * (see the note above). */
function lookupByName(
  ce: ComputeEngine,
  name: string
): ReturnType<ComputeEngine['lookupDefinition']> {
  const def = ce.lookupDefinition(name);
  // Only a name with no definition is recorded: its first declaration moves
  // no version that the memo is keyed on. A change of an existing
  // definition, or a declaration that hides it in another scope, changes
  // the key of the memo (the callable version, the lexical scope).
  if (def === undefined) {
    const top = _effectsLookupStack[_effectsLookupStack.length - 1];
    if (top !== undefined && !top.has(name)) top.set(name, def);
  }
  return def;
}

/**
 * The definition that the name `name` denotes for an expression boxed in
 * the scope `home`: the first binding of `name` on the chain of `home`. The
 * current scope plays no part. The chain is the static one: the call frame
 * that an application of a function literal puts above the body scope of
 * the literal while it runs is not on it.
 */
export function homeDefinition(
  name: string,
  home: Scope
): ReturnType<ComputeEngine['lookupDefinition']> {
  return homeBinding(name, home)?.def;
}

/** {@link homeDefinition}, with the scope that holds the definition. */
export function homeBinding(
  name: string,
  home: Scope
):
  | {
      def: NonNullable<ReturnType<ComputeEngine['lookupDefinition']>>;
      scope: Scope;
    }
  | undefined {
  let s: Scope | null | undefined = home;
  while (s != null) {
    const found = s.bindings.get(name);
    if (found !== undefined) return { def: found, scope: s };
    let next: Scope | null | undefined = s.parent;
    if (next != null && callFrameBodyOf(next) === s) next = next.parent;
    s = next;
  }
  return undefined;
}

/** The answer of `homeResolution()` for a node that records no scope. */
const NO_HOME = Symbol('no-home');

/**
 * The definition that the name `name` of the canonical node `node` (a
 * symbol, or the head of a call) reads from the scope the node was boxed
 * in, `undefined` when there is none, or {@link NO_HOME} for a node that
 * records no such scope (a node that is not canonical).
 *
 * - A symbol: the definition that its home chain gives
 *   (`_readDefinition()`), or its own definition when it reads an
 *   activation (a parameter, the variable of a binder, the local of a
 *   block), whose value is the value of the activation.
 * - A call bound to an operator definition, or to a value definition: that
 *   definition. A free call head: the definition that the chain of the
 *   scope the call was boxed in gives now (`homeDefinition()`).
 */
function homeResolution(
  node: Expression,
  name: string
): ReturnType<ComputeEngine['lookupDefinition']> | typeof NO_HOME {
  if (sym(node) === name) {
    const symbol = node as Expression & {
      _readDefinition?: () => ReturnType<ComputeEngine['lookupDefinition']>;
    };
    if (typeof symbol._readDefinition !== 'function') return NO_HOME;
    const read = symbol._readDefinition();
    if (read !== undefined) return read;
    const own = node.valueDefinition;
    if (own !== undefined) return { value: own };
    const operator = node.operatorDefinition;
    if (operator !== undefined) return { operator };
    return isFreeName(node) ? undefined : NO_HOME;
  }
  if (!isFunction(node) || node.operator !== name) return NO_HOME;
  const operator = node.operatorDefinition;
  if (operator !== undefined) return { operator };
  const own = node.valueDefinition;
  if (own !== undefined) return { value: own };
  const freeHead = (node as { _freeHeadScope?: Scope })._freeHeadScope;
  return freeHead === undefined ? NO_HOME : homeDefinition(name, freeHead);
}

/**
 * The definition that the name `name` of the node `node` (a symbol, or the
 * call whose head it is) denotes for the effects of the node: the
 * definition that the scope the node was boxed in gives
 * (`homeResolution()`), whatever scope is current. A node that records no
 * such scope (a held operand that is not canonical) reads `name` in the
 * current context (`lookupByName()`). A read that finds no definition is
 * recorded in the lookup record of the effects computation in progress: a
 * later declaration of the name is then read.
 */
function nodeDefinition(
  node: Expression,
  name: string
): ReturnType<ComputeEngine['lookupDefinition']> {
  const def = homeResolution(node, name);
  if (def === NO_HOME) return lookupByName(node.engine, name);
  if (def === undefined) {
    const top = _effectsLookupStack[_effectsLookupStack.length - 1];
    if (top !== undefined) {
      let key = homeReads.get(node);
      if (key === undefined) {
        key = new HomeRead(node, name);
        homeReads.set(node, key);
      }
      if (!top.has(key)) top.set(key, undefined);
    }
  }
  return def;
}

/** The statements of each block, as written (before they are
 * canonicalized), keyed by the scope of the block (`noteBlockStatements()`).
 * The static walk reads the literal of a local of a block from them
 * (`blockLocalLiteral()`, `effects-inference.ts`). A weak entry: it keeps
 * the statements alive as long as the scope. */
const blockStatements = new WeakMap<Scope, readonly Expression[]>();

/** The entry of a scope that two blocks with different statements were
 * canonicalized in (a rebuild that reuses the scope, `scopeForRebuild()`):
 * the locals of the scope are shared by both texts, so neither text says
 * what they hold, and they read as having no literal. */
const CONFLICTING_TEXTS: readonly Expression[] = Object.freeze([]);

/** Record the statements of the block whose scope is `scope`, as written.
 * The canonicalization of a block calls it before it canonicalizes them.
 * A block canonicalized again in the same scope with other statements
 * makes the entry {@link CONFLICTING_TEXTS}. */
export function noteBlockStatements(
  scope: Scope,
  statements: readonly Expression[]
): void {
  const prior = blockStatements.get(scope);
  if (
    prior === undefined ||
    (prior.length === statements.length &&
      prior.every((x, i) => x === statements[i] || x.isSame(statements[i])))
  ) {
    if (prior === undefined) blockStatements.set(scope, statements);
    return;
  }
  blockStatements.set(scope, CONFLICTING_TEXTS);
}

/** The statements of the block whose scope is `scope`, as written, or
 * `undefined` when `scope` is not the scope of a block. */
export function blockStatementsOf(
  scope: Scope
): readonly Expression[] | undefined {
  return blockStatements.get(scope);
}

/** Start the lookup record of an effects computation. MUST be paired with
 * exactly one {@link endEffectsLookups}, in a `finally`. */
export function beginEffectsLookups(): void {
  _effectsLookupStack.push(new Map());
}

/** End the lookup record of the innermost effects computation, add its
 * names to the record of the computation that encloses it (which depends on
 * them too), and return it, or `undefined` when it is empty. */
export function endEffectsLookups(): EffectsLookups | undefined {
  const record = _effectsLookupStack.pop();
  if (record === undefined || record.size === 0) return undefined;
  mergeEffectsLookups(record);
  return record;
}

/** True when each name of `record` still resolves to the definition it
 * resolved to when it was recorded. */
export function effectsLookupsValid(
  ce: ComputeEngine,
  record: EffectsLookups
): boolean {
  for (const [key, recorded] of record) {
    if (typeof key === 'string') {
      if (ce.lookupDefinition(key) !== recorded) return false;
    } else if (key instanceof HomeRead) {
      if (homeResolution(key.node, key.name) !== recorded) return false;
    } else if (key.value !== recorded) return false;
  }
  return true;
}

/** The value of the value definition `def`, read by the projection. When
 * the value is held by activations, the read is recorded in the lookup
 * record of the innermost effects computation. */
function readBindingValue(def: BoxedValueDefinition): Expression | undefined {
  const value = def.value;
  if (isActivatedDefinition(def)) {
    const top = _effectsLookupStack[_effectsLookupStack.length - 1];
    if (top !== undefined && !top.has(def)) top.set(def, value);
  }
  return value;
}

/** Add the names of `record` (a served memo's) to the record of the
 * innermost effects computation in progress, if any. */
export function mergeEffectsLookups(record: EffectsLookups): void {
  const top = _effectsLookupStack[_effectsLookupStack.length - 1];
  if (top === undefined) return;
  for (const [name, def] of record) if (!top.has(name)) top.set(name, def);
}

/**
 * The effects of evaluating `expr` — the projection rule above.
 *
 * `undefined` is the empty set (pure); `'any'` is the top (unknown effects); a
 * `{ not: […] }` value is the internal co-finite form produced by discharging
 * from `'any'`.
 */
export function effectsOf(expr: Expression): ComputedEffects {
  // A canonical dictionary is not an application, but evaluating it evaluates
  // every one of its values (`BoxedDictionary.evaluate`), so its effects are
  // the union of its values' effects: `{"value" -> Random()}` draws. A value
  // is only STORED in the dictionary, never invoked, so a function-valued
  // value adds no latent set (the same rule as a `List` cell). The RAW form,
  // `Dictionary(KeyValuePair(key, value), …)`, is an application and goes
  // through the projection rule below.
  if (isDictionary(expr)) return dictionaryEffects(expr);
  // Otherwise only an application has effects: a number, a string — and a
  // SYMBOL — merely produce a value. Reading a symbol is not an effect ("Reads
  // of non-local scope are not an effect"), and a symbol bound to an effectful
  // function contributes at the application that invokes it, through the latent
  // half of the rule below.
  if (!isFunction(expr)) return undefined;
  // The memo lives on `BoxedFunction` (generation-guarded, like `type` and
  // `sgn`); a raw/unbound function expression may not have it. The presence
  // test is on the METHOD: `undefined` is the memo's valid answer for a
  // pure application (the empty effect set), so falling back with `??` on
  // the call's result would recompute every pure node's whole subtree on
  // every read — exponential over a tree with shared operands. (Provenance:
  // Tycho item 225.)
  return typeof expr._effectsOf === 'function'
    ? expr._effectsOf()
    : applicationEffects(expr);
}

/**
 * Is the evaluation of `expr` pure when a call of a function that has no
 * definition (`isFreeCallHead()`) counts as pure? {@link effectsOf} gives such
 * a call the effect `any`, because a later definition can have any effect.
 * But while the function has no definition, the evaluation of the call only
 * evaluates its operands. A caller that keeps a value on this answer must
 * drop the value when one of these functions gets a definition.
 *
 * The body of each user function that `expr` applies is read too. Every other
 * node whose own effects are not pure makes the answer `false`, and so does a
 * quotation or a release of one.
 */
export function isPureBesideUndefinedCalls(
  expr: Expression,
  visited: Set<Expression> = new Set()
): boolean {
  if (isPureComputedEffects(effectsOf(expr))) return true;
  // A node that is being visited (a recursive function) adds no effect of its
  // own to those that its first visit finds.
  if (visited.has(expr)) return true;
  visited.add(expr);
  const visit = (e: Expression) => isPureBesideUndefinedCalls(e, visited);
  // Building a function literal is pure: its body is read where the literal
  // can be applied.
  const applies = (e: Expression) =>
    isPureComputedEffects(latentEffectsOf(e)) ||
    (isFunction(e, 'Function') && visit(e.op1));

  if (isDictionary(expr)) return expr.values.every(visit);
  if (!isFunction(expr)) return false;

  const def = operatorDefinitionOf(expr);
  if (def === undefined)
    return (
      isFreeCallHead(expr) &&
      nodeDefinition(expr, expr.operator) === undefined &&
      expr.ops.every(visit)
    );
  if (def.holdClass === 'quote' || def.holdClass === 'release') return false;

  const { _lambdaLiteral: literal, _multiClauseFunction: multiClause } =
    def as {
      _lambdaLiteral?: Expression;
      _multiClauseFunction?: {
        clauses?: ReadonlyArray<{ literal: Expression }>;
      };
    };
  const literals =
    literal !== undefined
      ? [literal]
      : (multiClause?.clauses ?? []).map((clause) => clause.literal);
  const own =
    literals.length > 0
      ? literals.every((x) => isFunction(x, 'Function') && visit(x.op1))
      : isPureComputedEffects(
          mutationEffects(expr, ownEffects(expr.engine, expr.ops, def))
        );
  return own && expr.ops.every((op) => visit(op) && applies(op));
}

/**
 * The effects of evaluating a canonical dictionary: the union of the effects
 * of its values, each read through {@link effectsOf}.
 *
 * Memoized per dictionary in {@link dictionaryEffectsMemo}. Without a memo, a
 * dictionary that holds the same dictionary under two keys, repeated level
 * after level, has a number of distinct nodes linear in its depth but a
 * number of paths exponential in it, and the memo of each application value
 * does not cut a dictionary-to-dictionary edge. The entry is stamped with the
 * same two keys as the `_effects` memo of `BoxedFunction`: the engine's
 * `_callableVersion` and the ambient lexical scope. A dictionary is
 * immutable, so only what its values resolve to can change, and those stamps
 * track exactly that. The entry also
 * keeps the lookup record of its computation (`deps`, see
 * {@link lookupByName}), as the `_effects` memo does.
 *
 * A result is stored only when its computation took no release step (see
 * {@link releaseSteps}). Following a binding at a `ReleaseHold` is the only
 * step of this walk that can reach an application whose computation is in
 * flight; that application then answers with a provisional `'any'`, and a
 * value derived from it must not be frozen into the memo — the same rule
 * `BoxedFunction._effectsOf` applies to its own memo. A purely structural
 * computation cannot reach an ancestor, because an expression has no cycles.
 */
function dictionaryEffects(
  dict: Expression & { readonly values: readonly Expression[] }
): ComputedEffects {
  const ce = dict.engine;
  const callable = ce._callableVersion;
  const scope = ce.context?.lexicalScope;
  const cached = dictionaryEffectsMemo.get(dict);
  if (
    cached !== undefined &&
    cached.callable === callable &&
    (cached.scope === scope || equivalentChains(cached.scope, scope)) &&
    (cached.deps === undefined || effectsLookupsValid(ce, cached.deps))
  ) {
    if (cached.deps !== undefined) mergeEffectsLookups(cached.deps);
    return cached.value;
  }

  const stepsBefore = releaseSteps;
  let effects: ComputedEffects = undefined;
  beginEffectsLookups();
  let deps: EffectsLookups | undefined;
  try {
    for (const value of dict.values) {
      // `'any'` absorbs under union.
      if (effects === 'any') break;
      effects = unionComputedEffects(effects, effectsOf(value));
    }
  } finally {
    deps = endEffectsLookups();
  }
  if (releaseSteps === stepsBefore)
    dictionaryEffectsMemo.set(dict, { callable, scope, value: effects, deps });
  return effects;
}

/** The {@link dictionaryEffects} memo, keyed by the dictionary object and
 * stamped on the callable version and the lexical scope it was computed
 * under. A `WeakMap`, so an entry lives only as long as its dictionary. */
const dictionaryEffectsMemo = new WeakMap<
  object,
  {
    callable: number;
    scope: Scope | undefined;
    value: ComputedEffects;
    deps: EffectsLookups | undefined;
  }
>();

/** Count of the release steps {@link applicationEffects} has taken: each time
 * it follows a `ReleaseHold` operand into the content it releases. Monotonic;
 * {@link dictionaryEffects} only compares it before and after a computation
 * to know whether that computation followed a binding. */
let releaseSteps = 0;

/**
 * The **public boundary** of the runtime effect channel: the value behind
 * `expr.effects`.
 *
 * Two internal distinctions are deliberately erased here, because neither is
 * something a consumer can act on:
 *
 * - a **co-finite** value ¬N — "provably lacks the labels in `N`, but carries
 *   unknown others" — maps to `'any'`. It is an internal computed form, never
 *   surface syntax and never serialized, and the honest public summary of it
 *   is "unknown effects": every consumer question a public caller can ask
 *   ("may I cache this?", "is this pure?") gets the same answer from `'any'`
 *   as from ¬N. (The one consumer that *does* profit from the precision — the
 *   seed-frame gate — reads the internal channel directly, and does so
 *   through `hasDeclaredEffectLabel`, for which ¬N and `'any'` already agree.)
 * - the **stated-pure `[]`** maps to `undefined`. This getter reports
 *   BEHAVIOR, not provenance: `[]` and `undefined` are the same set, and only
 *   a signature's serialization distinguishes them. Provenance lives on the
 *   type — `expr.type.effects`.
 */
export function publicEffects(
  effects: ComputedEffects
): ReadonlyArray<EffectLabel> | 'any' | undefined {
  if (effects === undefined) return undefined;
  if (effects === 'any') return 'any';
  if (isCoFiniteEffects(effects)) return 'any';
  return effects.length === 0 ? undefined : effects;
}

/** Nesting limit for quote-forcing positions — see the cycle note in
 * {@link applicationEffects}. Far above any real `ReleaseHold` nesting. */
const MAX_RELEASE_DEPTH = 16;

let releaseDepth = 0;

/**
 * The projection rule for one application. Public for the memo in
 * `boxed-function.ts`; every other consumer calls {@link effectsOf}.
 */
export function applicationEffects(expr: Expression): ComputedEffects {
  if (!isFunction(expr)) return undefined;

  // ── Literals are inference boundaries ───────────────────────────────────
  // Building a `Function` literal is pure: its effects live on its OWN arrow
  // (its latent set, stamped by the construction seam in
  // `effects-inference.ts`) and are contributed by whatever APPLIES it. Same
  // rule as the static walk, which also stops at `Function`.
  if (expr.operator === 'Function') return undefined;

  // A release accounts for both construction and execution. Keep direct
  // releases under the recursion guard below, including inline quotations.
  const reads = activeQuotationOperands(expr);
  if (reads !== undefined && expr.operator !== 'ReleaseHold') {
    if (reads.unknownRules) return 'any';
    let effects: ComputedEffects;
    for (const arg of reads)
      effects = unionComputedEffects(
        effects,
        reads.literal && arg === reads.literal.op1
          ? latentEffectsOf(reads.literal)
          : effectsOf(arg)
      );
    if (reads.predicates)
      for (const predicate of reads.predicates)
        effects = unionComputedEffects(effects, latentEffectsOf(predicate));
    return effects;
  }

  const def = operatorDefinitionOf(expr);
  if (def === undefined) {
    // No OPERATOR definition — but the head may still be bound to a function
    // VALUE: `ce.declare('fib', { type: '(number) -> number' })` followed by
    // `ce.assign('fib', body)` leaves a value definition, and the documented
    // declare-then-assign idiom would otherwise report `{any}` forever, even
    // for a provably pure body. Resolve through the CURRENT binding, exactly as
    // an operand position does, and project the operands with the DEFAULT
    // metadata a plain function value has (eager, invoking, discharging
    // nothing).
    const own = valueHeadEffects(expr);
    // A head that resolves to nothing callable stays `{any}`: conservative on
    // every axis EXCEPT frames, where `any` never pins (see the `any` ruling
    // under "Labels and lattice"). `hasDeclaredEffectLabel` is what enforces
    // that asymmetry for the walk.
    if (own === NOT_CALLABLE) return 'any';
    let effects: ComputedEffects = own;
    for (const op of expr.ops) {
      if (effects === 'any') return 'any';
      effects = unionComputedEffects(effects, effectsOf(op));
      effects = unionComputedEffects(effects, latentEffectsOf(op));
    }
    return effects;
  }

  // `ownEffects(op)`: the definition's effect set — the RESOLVED ARM's when the
  // definition is an overload set. For the writer operators (`Assign`,
  // `Declare`, `Assume`) that is `{scope}`, contributed UNCONDITIONALLY —
  // confinement analysis is inference-only, and the runtime channel stays a
  // sound over-approximation ("Scope writes", v5 finding 3).
  //
  // The store correction applies to THIS contribution and nowhere else. It is
  // emphatically not a correction of the total: the `Assign` arm REPLACES
  // `scope` with `state`, and the total also carries whatever the operands
  // contribute, so subtracting there would erase a right-hand side's own
  // binding write (`p.age = f()` with `f` declared `scope` must report both)
  // and would turn an operand's unknown `'any'` into the co-finite ¬{scope} —
  // a positive claim about an operand nobody has looked inside. Confining it to
  // `ownEffects` also keeps the two channels aligned: the static walk's `Assign`
  // arm likewise skips only its OWN `scopeWrite()` and still visits the
  // right-hand side.
  //
  // The correction is inside the memo, and it consults something the memo's key
  // does not name: the DECLARED TYPE of the symbol a `Field` target is rooted
  // at. `_effects` is stamped on `ce._callableVersion`, which
  // `callableAxisSelects` advances for events that change what a name resolves
  // to as a CALLABLE — so on paper a receiver acquiring an object type could
  // leave this node, and every ancestor that cached a projection through it,
  // reporting `scope` forever. Measured, it cannot: every route that gives a
  // symbol an object type advances that axis anyway. A `type` statement is a
  // `config` event and an inference write is an `inference` event, both of
  // which the selector takes unconditionally, and even the narrowest host
  // `ce.declare('p', 'P')` advances it. The coupling is real but currently
  // discharged, and `protocol-property-effects.test.ts` pins it directly
  // ("a node read BEFORE its receiver was typed re-reports afterwards") so that
  // narrowing the selector fails a test instead of silently freezing a label.
  // The receiver can be a free name
  // with no definition, and its first declaration advances no axis: the read
  // of the receiver is then recorded (`lookupByName()`), and the memo depends
  // on it.
  let effects: ComputedEffects = mutationEffects(
    expr,
    ownEffects(expr.engine, expr.ops, def)
  );

  // Other quote/store positions have no construction requests.
  if (def.holdClass === 'quote') return effects;

  // A forcing position evaluates the content of a quote: strip one quote layer
  // and recurse into it — this is where the effects `Hold` deferred resurface.
  if (def.holdClass === 'release') {
    // Following a BINDING is the one step of this walk that can cycle
    // (`h := Hold(ReleaseHold(h))`). Structural recursion into operands cannot.
    // Fail conservative — unknown effects — rather than overflow the stack.
    releaseSteps += 1;
    if (releaseDepth >= MAX_RELEASE_DEPTH) return 'any';
    releaseDepth += 1;
    try {
      for (const op of reads ?? expr.ops)
        effects = unionComputedEffects(
          effects,
          effectsOf(reads === undefined ? releasedContent(op) : op)
        );
    } finally {
      releaseDepth -= 1;
    }
    return effects;
  }

  const ops = expr.ops;
  for (let i = 0; i < ops.length; i++) {
    // `'any'` absorbs under union and a later position can only add, so the
    // answer cannot change once the top is reached.
    if (effects === 'any') return 'any';

    const op = ops[i];
    const discharge = effectiveDischarge(def.discharges?.[i], op);

    // The operand's OWN effects. Eager: producing the operand is never
    // dischargeable — the draw behind `Use(MakeCallback())` fires when the
    // operand is evaluated, whatever `Use` does with the result. Held
    // (may-evaluate): the evaluation happens UNDER the operator, so the
    // operator may discharge it.
    const own = effectsOf(op);
    effects = unionComputedEffects(
      effects,
      def.lazy ? subtractEffects(own, discharge) : own
    );

    // The LATENT half: what fires if the operator invokes a function-valued
    // operand. Held-ness is orthogonal — `Map` is `lazy` yet invokes its
    // callback per element — so this applies to both classes, and is always
    // subject to the position's discharge. Gated PER POSITION: a position that
    // only stores or selects the value (an `Assign` value, an `If` branch)
    // contributes the production effects above and no latent set.
    if (!def.invokesAt(i)) continue;
    if (i === 1 && expr.operator === 'Pipe' && isLibraryOperator(expr))
      effects = unionComputedEffects(effects, pipeBranchEffects(ops[i]));
    effects = unionComputedEffects(
      effects,
      subtractEffects(latentEffectsOf(op), discharge)
    );
  }

  return effects;
}

/**
 * The discharge that position actually applies to `op` — the declared set,
 * minus `random` when the operand **provably escapes the frame** as a lazy
 * drawing view (Tycho item 142, ruled 2026-08-02).
 *
 * A discharge says "bring it, I contain it", and a seed frame only contains the
 * draws that happen during its dynamic extent. A lazy view whose element work
 * draws is a COMPLETED value that strips the frame and draws from whatever
 * frame is active at materialization (`docs/RANDOMNESS-MODEL.md` §6, and the
 * "completed values strip the frame" rule of §2) — so
 * `WithRandomSeed(42, Map(x ↦ Random(), xs))` draws LIVE, and claiming the
 * discharge there would report a genuinely random expression pure.
 *
 * **Positive proof, optimistic otherwise**: only the provable frame-stripping
 * shape flips. An uncertain body — an unknown head, a materializer whose length
 * has not resolved, a view whose element work cannot be shown to draw — keeps
 * the discharge, exactly as before.
 */
export function effectiveDischarge(
  discharge: readonly EffectLabel[] | undefined,
  op: Expression
): readonly EffectLabel[] | undefined {
  if (discharge === undefined || !discharge.includes('random'))
    return discharge;
  if (!escapesAsDrawingLazyView(op)) return discharge;
  const rest = discharge.filter((label) => label !== 'random');
  return rest.length === 0 ? undefined : rest;
}

/**
 * True when `expr` PROVABLY denotes — or RETURNS — a lazy collection view whose
 * **element work** draws: the frame-escaping shape of
 * `docs/RANDOMNESS-MODEL.md` §6.
 *
 * The same discrimination the pending-draw walk of `library/core.ts` makes, and
 * keyed the same way — on operator flags, never on impurity in general:
 *
 * - the node is a lazy collection VIEW (`isLazyCollection`); a materializer
 *   around it (`ListFrom(Map(…))`, an index, a reducer) asked for the draws
 *   INSIDE the frame, so it is not this shape and keeps its discharge;
 * - its ELEMENT work draws. For an ordinary view that is the LATENT half of its
 *   own application — the callback it invokes per element
 *   ({@link shallowApplicationEffects}); for a view that BINDS its own
 *   variables (`Comprehension`, the shape `[… for k = …]` parses to) it is the
 *   operands that are not clauses, its body spelled without a `Function` node.
 *
 * A view's SOURCE is deliberately excluded on both paths: `Map(k ↦ k,
 * RandomShuffle(…))` draws when the view is built, inside the frame, and
 * stays discharged.
 *
 * VALUE POSITION propagates, exactly as it does in that walk: §2 states the
 * escape "stays a live-draw escape, whether the view is the result itself or a
 * cell of a returned list, tuple or dictionary" — so the cells of the literal
 * containers ({@link valueContainerCells}, the one definition the walk reads
 * too) are traversed. A `Block`'s LAST statement is traversed for the same
 * reason: it is what the block returns. (The walk needs no `Block` case of its
 * own — it runs on an EVALUATED body, where a block has already collapsed to
 * that statement; this channel classifies the unevaluated shape.) Everything
 * else is opaque and keeps the discharge — positive proof, optimistic
 * otherwise.
 *
 * `seen` holds the answer for each node this call has already classified. A
 * container can hold the same node in several cells, level after level, so
 * the number of paths through the body can be exponential in its depth while
 * the number of distinct nodes stays linear. Without the map, the walk visits
 * every path. The map lives for one call only, so it needs none of the
 * version stamps of the memos in this file: no binding can change during
 * the call.
 */
function escapesAsDrawingLazyView(
  expr: Expression,
  seen: Map<Expression, boolean> = new Map()
): boolean {
  const known = seen.get(expr);
  if (known !== undefined) return known;
  const result = escapesAsDrawingLazyViewUncached(expr, seen);
  seen.set(expr, result);
  return result;
}

function escapesAsDrawingLazyViewUncached(
  expr: Expression,
  seen: Map<Expression, boolean>
): boolean {
  if (isFunction(expr) && expr.isLazyCollection) {
    // The per-element callback of an ordinary view.
    if (hasDeclaredEffectLabel(shallowApplicationEffects(expr), 'random'))
      return true;

    // An operand of a view is in value position: the view holds it and reads
    // its elements only when the view itself is read. So an operand that is a
    // drawing lazy view escapes with the view that holds it, even when the
    // callback of the outer view does not draw. `[...a, 0]` is
    // `ListJoin(a, [0])`: evaluation lists a finite spread operand, but an
    // infinite one stays a lazy view, and it draws when the result is read,
    // outside the frame. `Join`, `Append`, `Take` and a `Map` over another
    // view hold their operands in the same way. The test applies only to an
    // operand that is itself a lazy view (or a container or a `Block` that
    // returns one). An operand that draws when it is evaluated, such as the
    // source in `Map(k ↦ k, RandomShuffle(…))`, draws when the view is built,
    // inside the frame, and keeps the discharge. The pending-draw walk of
    // `library/core.ts` (`hasPendingImpureApplication()`) also puts each
    // operand of a lazy view in value position.
    if (expr.ops.some((op) => escapesAsDrawingLazyView(op, seen))) return true;

    // A binder view: everything that is not a clause is per-element body.
    const clauses = binderClauseOperands(expr);
    if (clauses === undefined) return false;
    return expr.ops.some(
      (op, i) =>
        !clauses.has(i) && hasDeclaredEffectLabel(effectsOf(op), 'random')
    );
  }

  // Value position: the cells a literal container returns (a canonical
  // dictionary included, which is not an application)…
  const cells = valueContainerCells(expr);
  if (cells !== undefined)
    return cells.some((cell) => escapesAsDrawingLazyView(cell, seen));
  // …and the statement a `Block` returns. The earlier statements are evaluated
  // UNDER the frame, so whatever they draw is owed to it.
  if (isFunction(expr, 'Block'))
    return escapesAsDrawingLazyView(expr.ops[expr.ops.length - 1], seen);

  return false;
}

/**
 * The cells of `expr` when it is a literal CONTAINER, `undefined` otherwise.
 * A container merely holds its cells, so a value in a cell is in value
 * position and a lazy view there escapes with it (`docs/RANDOMNESS-MODEL.md`
 * §2: "whether the view is the result itself or a cell of a returned list,
 * tuple or dictionary"). A container never invokes a function-valued cell.
 *
 * The containers are:
 *
 * - the applications `List`, `Tuple`, and the `Pair` and `Triple` spellings
 *   of a tuple that a raw or structural expression keeps: the cells are the
 *   operands;
 * - a canonical dictionary (a `BoxedDictionary`, not an application): the
 *   cells are its values, read through the same accessor as
 *   {@link dictionaryEffects}. Its keys are strings and hold nothing;
 * - the raw or structural dictionary application `Dictionary(KeyValuePair(key,
 *   value), …)` and each `KeyValuePair` in it: the cells are the operands, so
 *   the walk reaches each value through its pair.
 *
 * The single definition of that set: the pending-draw walk of `library/core.ts`
 * reads it too, so the two cannot drift.
 */
export function valueContainerCells(
  expr: Expression
): readonly Expression[] | undefined {
  if (isDictionary(expr)) return expr.values;
  if (!isFunction(expr)) return undefined;
  const h = expr.operator;
  if (
    h === 'List' ||
    h === 'Tuple' ||
    h === 'Pair' ||
    h === 'Triple' ||
    h === 'Dictionary' ||
    h === 'KeyValuePair'
  )
    return expr.ops;
  return undefined;
}

/**
 * The operand indices of a binder node that are its CLAUSES — the operands
 * carrying the syntactic bound variables the node declares. Everything else is
 * body. `undefined` when the node is not a binder with syntactic bound
 * variables. Mirrors the helper of the same name in `library/core.ts`.
 */
function binderClauseOperands(
  expr: Expression & FunctionInterface
): Set<number> | undefined {
  const sites = operatorDefinitionOf(expr)?.bindingSites?.(expr.ops, 'post');
  if (sites === undefined || sites.length === 0) return undefined;
  return new Set(sites.map((site) => site.path[0]));
}

/**
 * The **latent-only** half of the projection for one application:
 * `ownEffects(op)` plus the latent effects of the function-valued operands this
 * operator may invoke — WITHOUT recursing into the operands' own effects.
 *
 * This is what the pending-draw walk (`library/core.ts`) keys on: that walk has
 * its own recursion, with the exception structure of `RANDOMNESS-MODEL.md` §2
 * and §6 (a lazy view in value position draws at materialization and is NOT a
 * pending draw), so it must ask each node what THAT node does, not what its
 * whole subtree does.
 */
/**
 * The parts that {@link shallowApplicationEffects} joins for a call whose head
 * has no operator definition: the effects of the head's own arrow, then the
 * latent effects of each operand it may invoke. `undefined` for a node that is
 * not such a call. A head that is not callable gives `'any'`.
 *
 * The join loses information: an `'any'` part (unknown effects) absorbs a
 * known `random` part. A caller that treats unknown effects differently from
 * known ones (the like-term collection of `Factor`, `factor.ts`) reads the
 * parts one by one.
 */
export function valueHeadEffectParts(
  expr: Expression
): ComputedEffects[] | undefined {
  if (!isFunction(expr) || expr.operator === 'Function') return undefined;
  if (operatorDefinitionOf(expr) !== undefined) return undefined;
  const own = valueHeadEffects(expr);
  return [
    own === NOT_CALLABLE ? 'any' : own,
    ...expr.ops.map((op) => latentEffectsOf(op)),
  ];
}

export function shallowApplicationEffects(expr: Expression): ComputedEffects {
  if (!isFunction(expr)) return undefined;
  if (expr.operator === 'Function') return undefined;
  const def = operatorDefinitionOf(expr);
  if (def === undefined) {
    // A function-VALUE head (the declare-then-assign idiom): its arrow is what
    // this node does — so a value-def head bound to a drawing function pins the
    // seed frame, exactly as the operator-definition route does.
    const own = valueHeadEffects(expr);
    if (own === NOT_CALLABLE) return 'any';
    let effects: ComputedEffects = own;
    for (const op of expr.ops) {
      if (effects === 'any') return 'any';
      effects = unionComputedEffects(effects, latentEffectsOf(op));
    }
    return effects;
  }

  // The same per-call-site correction {@link effectsOf} applies, for parity:
  // this variant answers "what does THIS node do", and a store is part of what
  // it does. Today's only consumer keys on `random`, so nothing observes the
  // difference — which is exactly why the two must not be allowed to drift.
  let effects: ComputedEffects = mutationEffects(
    expr,
    ownEffects(expr.engine, expr.ops, def)
  );
  if (def.holdClass === 'quote' || def.invokesNone) return effects;

  const ops = expr.ops;
  for (let i = 0; i < ops.length; i++) {
    if (effects === 'any') return 'any';
    if (!def.invokesAt(i)) continue;
    if (i === 1 && expr.operator === 'Pipe' && isLibraryOperator(expr))
      effects = unionComputedEffects(effects, pipeBranchEffects(ops[i]));
    effects = unionComputedEffects(
      effects,
      subtractEffects(latentEffectsOf(ops[i]), def.discharges?.[i])
    );
  }
  return effects;
}

/** What the evaluation of an operator that expects a function, or of a function literal
 * at a point (`EvaluateAt`), computes: its formula, and its points and bounds.
 * `undefined` for another expression. */
function formulaComputations(expr: Expression): Expression[] | undefined {
  if (isFunction(expr, 'EvaluateAt') && isFunction(expr.op1, 'Function'))
    return [expr.op1.op1, ...expr.ops.slice(1)];
  const reads = activeQuotationOperands(expr);
  return reads?.formula ? [...reads] : undefined;
}

/**
 * Can two occurrences of `expr` be merged into one (`e + e` → `2e`,
 * `e·e` → `e²`, `e/e` → `1`, `e − e` → `0`)? No when evaluating `expr` has a
 * known effect: two occurrences of `Random()` are two independent values,
 * and merging them changes the distribution of the result.
 *
 * `expr.isPure` is not the test. A call of a function that the engine knows
 * nothing about (`g(t)` with `g` undeclared) has the effects `any`, which
 * means "unknown", and so is not pure. (A function declared with a
 * signature and no stated effects counts as pure, so `isPure` already
 * merges it.) The like-term collection of `Add` and `Multiply` merges such
 * calls: `g(t) + g(t)` evaluates to `2g(t)`, and the transformers `Factor`,
 * `Together` and `Cancel` follow the same rule. A call whose effects are
 * stated or computed (`Random()`, a function declared with the `random`
 * effect, a function value whose body draws) is not merged. This is the rule
 * of the pending-draw walk too (`hasDeclaredEffectLabel()` in
 * `common/type/effects.ts`): an unknown effect does not count as a draw.
 *
 * Each node is examined by its OWN effects (`shallowApplicationEffects()`),
 * and the operands are examined in turn, so `g(Random())` is not merged.
 * `seen` holds the answer for each node already examined in this call: a
 * subexpression can be shared by several nodes.
 *
 * Every site that merges two terms found to be the same (the like-term
 * collections of `Add` and `Multiply`, the transformers, the simplify rules
 * that read two occurrences of a subexpression as one value, and the rule
 * application of `simplify()` for a repeated wildcard) asks this predicate.
 * The sites ask only after the two terms are found to be the same, so the
 * cost is paid only for a merge that would happen.
 *
 * The opposite rewrite asks it too: a rewrite that makes several copies of
 * a subexpression (the distribution of a product over a sum in `mul()` and
 * `Expand`, the expansion of a power of a sum, the distribution of a
 * denominator over the terms of a numerator, the falling-factorial form of
 * `Binomial(n, k)`, the angle identities of `TrigExpand` and `TrigToExp`)
 * does not copy one that draws, since each copy would be an independent
 * value. These sites ask before each copy, with no equality
 * test first. The cost is small for a pure expression, because the effects that
 * `isPure` reads are cached on each node; for a subexpression with unknown effects, each
 * call walks it again.
 */
export function isMergeable(
  expr: Expression,
  seen: Map<Expression, boolean> = new Map()
): boolean {
  if (expr.isPure) return true;
  if (!isFunction(expr)) return false;
  const known = seen.get(expr);
  if (known !== undefined) return known;
  const computed = formulaComputations(expr);
  if (computed) return computed.every((x) => isMergeable(x, seen));
  // A head with no operator definition: read the effects of the head and of
  // each callback it may invoke one by one, since their join lets an unknown
  // (`'any'`) part hide a known `random` part (`r(u)`, with `r` drawing and
  // `u` of unknown effects). Each part must be pure or unknown.
  const parts = valueHeadEffectParts(expr);
  const own = parts === undefined ? shallowApplicationEffects(expr) : undefined;
  const result =
    (parts !== undefined
      ? parts.every((e) => e === 'any' || isPureComputedEffects(e))
      : own !== 'any' && isPureComputedEffects(own)) &&
    expr.ops.every((op) => isMergeable(op, seen));
  seen.set(expr, result);
  return result;
}

/**
 * Does evaluating `expr` have an effect that a definition states or
 * implements? The compilation of a `Sum`/`Product` bound asks this
 * (`assertSafeBigOpBounds()` in `compilation/compile-folding.ts`): the
 * interpreter does not evaluate a bound that is not pure.
 *
 * `expr.isPure` is not the test. A call whose head has no definition of
 * what it does (a parameter, or a symbol declared with a function type and
 * neither stated effects nor a value) has the effects `any` at compile time,
 * and is not pure. But the interpreter evaluates such a bound once the
 * function has a value, so this predicate does not count it.
 *
 * `isMergeable()` is not the test either: it also accepts a call of a
 * function whose declared type STATES the effect `any`
 * (`(integer) any -> integer`). Under that stated contract the call is not
 * pure, so the interpreter leaves the big operator unevaluated, and this
 * predicate counts it.
 *
 * Each node is examined by its own effects, and every operand is examined in
 * turn, so `Random()` anywhere in `expr` counts. `seen` holds the answer for
 * each node already examined: a subexpression can be shared by several
 * nodes.
 */
export function hasDefinedEffect(
  expr: Expression,
  seen: Map<Expression, boolean> = new Map()
): boolean {
  if (expr.isPure) return false;
  if (!isFunction(expr)) return true;
  // Building a function literal has no effect: its body runs only where the
  // literal is applied.
  if (expr.operator === 'Function') return false;
  const known = seen.get(expr);
  if (known !== undefined) return known;
  seen.set(expr, false);
  const computed = formulaComputations(expr);
  if (computed) {
    const result = computed.some((x) => hasDefinedEffect(x, seen));
    seen.set(expr, result);
    return result;
  }
  let own: ComputedEffects;
  if (operatorDefinitionOf(expr) !== undefined) {
    // An operator definition states or implements its effects, `any`
    // included (the legacy `pure: false`).
    own = shallowApplicationEffects(expr);
  } else {
    // A value head: count the effects that its declared type states or that
    // its function value implements, and the latent effects of the function
    // values it is passed. A head with neither stated effects nor a value
    // (an unimplemented declaration, an undeclared name, a parameter) does
    // not count.
    const def = nodeDefinition(expr, expr.operator);
    const head =
      def !== undefined && 'value' in def
        ? valueBindingEffects(def.value)
        : NOT_CALLABLE;
    own = head === NOT_CALLABLE || head === UNIMPLEMENTED ? undefined : head;
    for (const op of expr.ops)
      own = unionComputedEffects(own, latentEffectsOf(op));
  }
  const result =
    !isPureComputedEffects(own) ||
    expr.ops.some((op) => hasDefinedEffect(op, seen));
  seen.set(expr, result);
  return result;
}

/**
 * `ownEffects(op)` for one application (`docs/EFFECTS-MODEL.md`, "Overloads").
 *
 * For a plain signature this is just the definition's effect set. For an
 * **overload set** the per-application effects are the **resolved arm's**: the
 * same write-free resolver used for typing is invoked here, with the same
 * admission policies, and the selection is RECOMPUTED — never stored (nothing
 * on `BoxedFunction` remembers an arm). When resolution does not succeed the
 * answer falls back to the definition-wide union, which is what the derived
 * getters report for a consumer with no application in hand.
 *
 * The arm is used only when the definition's effect set IS the union over the
 * arms — i.e. it came from the arrows. A definition whose effects were stated
 * some other way (the `effects:` field, or the legacy `pure: false` sugar
 * translating to `{any}`) has a set the arms do not carry, and an arm's empty
 * specifier must not be allowed to erase it.
 */
function ownEffects(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  def: BoxedOperatorDefinition
): ComputedEffects {
  const arms = overloadArms(def.signature.type);
  if (arms === undefined) return def.effects;
  if (!sameEffectSet(signatureEffects(def.signature.type), def.effects))
    return def.effects;
  const { selected } = resolveOverload(ce, ops, arms, {
    lazy: def.lazy,
    threadable: def._mapsEveryOperand,
    couldBeUnkeyedCollection: couldBeUnkeyedCollectionOperand,
    stripMissing: (i) => def.stripsMissingAt(i),
  });
  return selected === undefined ? def.effects : selected.effects;
}

/**
 * The effects of the AUTHORED accessor bodies a protocol property could
 * dispatch to — the union, over every registered conformance, of what the
 * `get`/`set` implementations of `name` do.
 *
 * The counterpart, for PROPERTY members, of what `derivedDispatcherEffects()`
 * (`engine-protocols.ts`) computes for FUNCTION members. It exists separately
 * because property members get no dispatcher to hang a deriver on
 * (`protocolsWithMember()` filters them out), and because this module may not
 * import `engine-protocols.ts` — that module imports `effects-inference.ts`,
 * which imports this one, so the import would close a dependency cycle.
 *
 * The effects are read off the stored literal's ARROW rather than by re-walking
 * its body, so a `get age(self: Self) { self.n + Random() }` reads
 * `(unknown) random -> unknown`. That arrow is computed ON DEMAND, not stamped
 * eagerly: a cold `.type` memo runs `functionLiteralSignatureType()`, which
 * runs the full `inferFunctionLiteralEffects()` walk — and that walk's
 * `ProtocolProperty` arm calls back into this function. An accessor whose body
 * reads or writes a property of the same protocol
 * (`get age(self: Self) -> integer { self.(A.age) }`) therefore recurses, and
 * the walk's own `MAX_LITERAL_DEPTH` does not catch it because each re-entry
 * starts a fresh walk at depth 0. {@link accessorEffectsInFlight} breaks the
 * cycle: a re-entrant request for a key already being resolved contributes
 * NOTHING rather than `'any'`. Same rule, and same soundness argument, as the
 * in-flight case of `makeDispatcherDeriver` (`engine-protocols.ts`) — an
 * accessor that reaches back through its own property contributes the union
 * under construction, and each of its other contributions has been unioned in
 * by the time the cycle closes. `'any'` would be the conservative reading, but
 * it would poison every computed-getter read on the cycle with unknown effects,
 * which is exactly the caching damage this design set out to avoid.
 *
 * Memoized per `(name, accessor)` on the two counters that can change the
 * answer, mirroring `makeDispatcherDeriver`: `ce._conformanceVersion` (a new
 * conformer enters the union) and `ce._callableVersion` (a conformer's body
 * calls a global that was reassigned). Without it this runs on every
 * `.effects`/`.isPure` read of a `ProtocolProperty` node — and it is not the
 * cheap lookup that phrasing suggests: it scans every protocol times every
 * conformance edge and forces each stored literal's `.type`, which on a cold
 * memo runs the inference walk described above.
 *
 * With no `protocol`, every protocol declaring `name` as a property
 * contributes: that is the UNQUALIFIED spelling `p.name = v`, which names no
 * protocol and selects one from the receiver's runtime type at every evaluation
 * (`protocolPropertyStore`, `engine-protocols.ts`), so the union has to cover
 * every accessor that selection can reach. A QUALIFIED site passes its
 * protocol, and the union narrows to it — dispatch there cannot reach any
 * other, so inheriting an unrelated protocol's setter effects would be a claim
 * about code that never runs. The protocol is part of the memo key.
 *
 * A HOST callback contributes the empty set: it carries no signature the engine
 * can read, and is trusted exactly as a host operator handler is. That includes
 * the accessors the engine synthesizes for a field-backed property, whose store
 * is already described by the `state` the call site contributes.
 *
 * KNOWN LIMITATION, and the reason a `set` body's own store is still invisible:
 * the stored literal declares its receiver as `Self`, which reaches the effect
 * walk typed `unknown`, so `self.n = v` inside a setter is not recognised as a
 * store and contributes nothing here. What does propagate is everything the
 * walk can see without resolving `Self` — a `Random()` draw, a write to an
 * outer binding, a call to an effectful function.
 */
export function protocolAccessorEffects(
  ce: ComputeEngine,
  name: string,
  accessor: 'get' | 'set',
  protocol?: string
): EffectSet | undefined {
  // The protocol rides in the memo key (and in the in-flight key) because it
  // selects a DIFFERENT union: a qualified site sees one protocol's accessors,
  // an unqualified one sees every protocol declaring the name.
  const memoKey = `${accessor}\u0000${protocol ?? ''}\u0000${name}`;
  const inFlight = accessorEffectsInFlight.get(memoKey);
  if (inFlight !== undefined) {
    notePartialEffects(inFlight);
    return undefined;
  }

  let perEngine = accessorEffectsMemo.get(ce);
  if (perEngine === undefined) {
    perEngine = new Map();
    accessorEffectsMemo.set(ce, perEngine);
  }
  const cached = perEngine.get(memoKey);
  // The union reads the protocols that the current scope sees, so the memo
  // is stamped with them. It is also stamped with the scope (held weakly)
  // when a protocol record holds edges for one of them: which of those edges
  // the scope sees depends on the scope.
  const records = accessorRecords(ce, name, protocol);
  const scope = records.some(hasProtocolHeldEdges)
    ? ce.context?.lexicalScope
    : undefined;
  if (
    cached !== undefined &&
    cached.conformance === ce._conformanceVersion &&
    cached.callable === ce._callableVersion &&
    sameRecords(cached.records, records) &&
    cached.scope?.deref() === scope
  )
    return cached.value;

  // Learns whether the union read the partial answer of an older
  // computation.
  const frame = beginEffectsDerivation(false);
  accessorEffectsInFlight.set(memoKey, frame.start);
  let union: EffectSet | undefined;
  try {
    union = accessorEffectsUnion(
      ce,
      `${accessor === 'get' ? '__get__' : '__set__'}${name}`,
      name,
      records
    );
  } finally {
    accessorEffectsInFlight.delete(memoKey);
    endEffectsDerivation(frame);
  }
  // A value computed while an outer resolution was in flight saw a partial
  // union — a cyclic accessor's union is a fixed point and cutting the cycle
  // truncates it — so it is returned but not stored, and the next read
  // recomputes against a warm arrow and converges. Same discipline
  // `BoxedFunction._effectsOf` applies to a provisional read. The consequence
  // to know: for a SELF-REFERENTIAL accessor the exact set can differ between
  // the first read and later ones.
  // Nor is one that read the partial answer of an older computation in
  // progress, such as a derivation (`EffectsDerivation.cut`).
  if (accessorEffectsInFlight.size === 0 && frame.cut === undefined)
    perEngine.set(memoKey, {
      conformance: ce._conformanceVersion,
      callable: ce._callableVersion,
      records,
      scope: scope === undefined ? undefined : new WeakRef(scope),
      value: union,
    });
  return union;
}

/** Keys (`accessor\0name`) whose union is currently being computed — the
 * cycle breaker described on {@link protocolAccessorEffects} — each with
 * the start of its computation (`startEffectsComputation()`). Module-level
 * rather than per-engine because the recursion it guards is a single
 * synchronous call stack. */
const accessorEffectsInFlight = new Map<string, number>();

/** The {@link protocolAccessorEffects} memo, per engine and per
 * `(accessor, name)`, stamped on the conformance and callable versions. */
const accessorEffectsMemo = new WeakMap<
  ComputeEngine,
  Map<
    string,
    {
      conformance: number;
      callable: number;
      records: readonly ProtocolRecord[];
      scope: WeakRef<object> | undefined;
      value: EffectSet | undefined;
    }
  >
>();

/** The protocols that {@link protocolAccessorEffects} reads, as the current
 * scope sees them: the protocol of a QUALIFIED site, or every protocol that
 * declares `name` as a property, as runtime dispatch selects among them
 * (`protocolsWithProperty()`, `engine-protocols.ts`). A QUALIFIED site names
 * its protocol, and dispatch is restricted to it, so the union is too: an
 * unrelated protocol that happens to declare a property of the same name can
 * never be selected there. */
function accessorRecords(
  ce: ComputeEngine,
  name: string,
  protocol: string | undefined
): readonly ProtocolRecord[] {
  if (protocol === undefined)
    return visibleRecords(
      ce,
      indexedProtocolsWithProperty(ce._protocolRegistry, name),
      name
    );
  const record = qualifiedProtocolRecord(ce, protocol, name);
  return record === undefined ? [] : [record];
}

/** Whether two lists hold the same records in the same order. */
function sameRecords(
  a: readonly ProtocolRecord[],
  b: readonly ProtocolRecord[]
): boolean {
  return a === b || (a.length === b.length && a.every((r, i) => r === b[i]));
}

/** The registry scan behind {@link protocolAccessorEffects}, with no memo and
 * no cycle guard of its own. */
function accessorEffectsUnion(
  ce: ComputeEngine,
  key: string,
  name: string,
  records: readonly ProtocolRecord[]
): EffectSet | undefined {
  let union: EffectSet | undefined = undefined;
  for (const record of records) {
    const member = record.members[name];
    if (member === undefined || member.kind === 'function') continue;
    for (const edge of protocolEdges(record, ce)) {
      // A PENDING edge is not a dispatch candidate, so its implementation is
      // never invoked and must not widen the union — the same exclusion
      // `derivedDispatcherEffects()` makes.
      if (edge.pending) continue;
      const impl = edge.impl?.[key];
      if (impl === undefined) continue;
      if (typeof (impl as { host?: unknown }).host === 'function') continue;
      union = unionEffectSets(
        union,
        signatureEffects((impl as Expression).type.type)
      );
      if (union === 'any') return 'any';
    }
  }
  return union;
}

/**
 * The parts of the target of an `Assign` that is a property STORE, or
 * `undefined` when it is not one.
 *
 * Two target shapes spell the same write. `Field(receiver, "name")` is the
 * unqualified `p.name = v`, whose protocol is chosen from the receiver at
 * evaluation; `ProtocolProperty(P, "name", receiver)` is the qualified
 * `p.(P.name) = v`, which names one. Both keep their shape through
 * canonicalization, so both reach the effect channels as an `Assign`, and
 * neither writes a binding — reading either as a `scope` write is what made a
 * qualified store trip the default-`!scope` ceiling.
 */
function propertyStoreTarget(
  target: Expression | undefined
): { receiver: Expression; name: string; protocol?: string } | undefined {
  if (isFunction(target, 'ProtocolProperty') && target.ops.length === 3) {
    const name = target.ops[1];
    const receiver = target.ops[2];
    if (!isString(name) || receiver === undefined) return undefined;
    const protocol = target.ops[0];
    return {
      receiver,
      name: name.string,
      protocol: isString(protocol) ? protocol.string : sym(protocol),
    };
  }
  if (!isObjectFieldStore(target)) return undefined;
  const name = (target as Expression & FunctionInterface).ops[1];
  const receiver = (target as Expression & FunctionInterface).ops[0];
  if (!isString(name) || receiver === undefined) return undefined;
  return { receiver, name: name.string };
}

/**
 * Does the RECEIVER's own object layout declare `name` as a stored field?
 *
 * When it does, the assignment is a slot store and no protocol accessor can
 * run: the layout wins the precedence (`objectLayoutOwnsField()` in
 * `library/collections.ts`, which decides the same question for
 * canonicalization and states why). Answers `false` whenever the layout cannot
 * be read, which keeps the accessor union — the conservative direction.
 *
 * The receiver is resolved by the same two rules as {@link isObjectFieldStore}:
 * a bare symbol off its DEFINITION (never by canonicalizing it, which would
 * fold a single-letter name into the library constant of that name), anything
 * else off its canonical type.
 */
function layoutDeclaresField(
  receiver: Expression | undefined,
  name: string
): boolean {
  if (receiver === undefined) return false;
  const layoutOf = (t: Type | undefined): boolean =>
    t !== undefined && objectLayoutOfType(t)?.elements[name] !== undefined;
  const root = sym(receiver);
  if (root !== undefined) {
    const def = nodeDefinition(receiver, root);
    if (def === undefined || !('value' in def)) return false;
    return layoutOf(def.value.type.type);
  }
  try {
    const canonical = receiver.canonical;
    return canonical.isValid && layoutOf(canonical.type.type);
  } catch {
    return false;
  }
}

/**
 * Could a `Field` assignment whose receiver has static type `t` be a STORE into
 * a mutable object?
 *
 * The one rule BOTH effect channels apply, exported so they cannot drift: this
 * module decides the runtime channel ({@link isObjectFieldStore}) and
 * `Walker.isFieldStore` in `effects-inference.ts` decides the static one, on
 * different evidence about the same question.
 *
 * `true` for an object type, and for everything that DECIDES NOTHING — no type
 * in hand, `unknown`, `any`. After the property rebinding sugar retired,
 * assignment through a `Field` target is a store and never a binding write, so
 * a receiver nothing is known about is either a heap store or a runtime error;
 * `state` is the sound over-approximation of both, and it is what stops
 * `function k(x) pure { x.id = "Z" }` from being accepted and mutating its
 * caller's object.
 *
 * A UNION counts when ANY arm is an object type. Two shapes reach here that
 * way: an INDEXED receiver carries the absence marker (`xs[i]` types
 * `(Inner) | missing`, because an out-of-range index has no element), and an
 * optional parameter is written `M | nothing`. The store is still a store — it
 * either writes the element's slot or faults, and neither outcome is the
 * binding write `scope` describes.
 *
 * `false` only for a type that is DECIDED and is not an object: `p.name = v` on
 * a record or a tuple is `immutable-value-assignment`, which changes nothing
 * and needs no label.
 */
export function mayStoreIntoReceiverOfType(t: Type | undefined): boolean {
  if (t === undefined || t === 'unknown' || t === 'any') return true;
  if (isObjectType(t)) return true;
  return (
    typeof t === 'object' &&
    t.kind === 'union' &&
    t.types.some((arm) => mayStoreIntoReceiverOfType(arm))
  );
}

/**
 * The per-call-site correction to a definition's declared effect set, for the
 * two operators that spell more than one operation and therefore cannot state
 * their effect on a single arrow.
 *
 * **`Assign`** spells a binding write (`x = 5`) and a HEAP STORE (`p.age =
 * 43`), and its declared arrow — `(symbol | expression, any) scope -> any` —
 * says `scope`, which describes only the first. A store into a field of a
 * mutable object overwrites a cell that every other reference to that object
 * sees, so its label is `state` ("Changing a field is an effect",
 * `docs/TYPE_SYSTEM_ROADMAP.md` Appendix B). The store is recognised by the
 * same evidence the static walk uses (`Walker.isFieldStore` in
 * `effects-inference.ts`): a `Field` target whose receiver's static type is an
 * object type. A destructuring target has the labels of each of its cells and
 * fields, and `scope` for its names. Every other assignment — a plain symbol, a
 * `Field` on a record or other immutable value (which is an error rather than a
 * write) — keeps `scope`.
 *
 * **`ProtocolProperty`** with FOUR operands is the setter invocation
 * (`ProtocolProperty(P, "name", receiver, value)`); with three it is the
 * qualified read. A writable property is meaningful only on a mutable object
 * (Appendix B, "Which types can conform"), so a set is a heap store and carries
 * `state` — whatever the selected handler turns out to do, and whether or not
 * any conformance has registered yet. On top of that
 * fixed contribution BOTH halves union in what the authored accessor bodies do
 * ({@link protocolAccessorEffects}), so a computed getter that draws reports
 * `random` at the call site; a field-backed accessor is a host callback and
 * adds nothing. The `ProtocolProperty` arm of `effects-inference.ts` decides
 * the static channel by these same two rules, reading the same two sources, so
 * the channels cannot drift.
 */
function mutationEffects(
  expr: Expression & FunctionInterface,
  declared: ComputedEffects
): ComputedEffects {
  // A member call that waits for the value of its receiver
  // (`canonicalMemberCall()` of `library/collections.ts`: a name that is a
  // protocol function member and a built-in member of a colour) does what
  // the function of that name does, the call it was before it waited: the
  // effects of that function, with the receiver first. The built-in member
  // it can also reach is pure.
  if (expr.operator === 'MemberCall') {
    const member = expr.ops[1];
    // The definition that the name denotes for the node, as for the head
    // of a call (`operatorDefinitionOf()`).
    const def = isString(member)
      ? nodeDefinition(expr, member.string)
      : undefined;
    // Another node that keeps this head (a constant of a Program that has
    // no value yet) calls a field, not this function.
    return isString(member) &&
      def !== undefined &&
      'operator' in def &&
      waitingMemberDispatcher(member.string, def.operator)
      ? unionComputedEffects(
          declared,
          ownEffects(
            expr.engine,
            [expr.ops[0], ...expr.ops.slice(2)],
            def.operator
          )
        )
      : declared;
  }
  // A qualified protocol call dispatches inside the one protocol it names:
  // it has the effects of that member of that protocol, not those of the
  // definition that the name of the member has at the call. The
  // `ProtocolMember` arm of `effects-inference.ts` reads the same source.
  // A function of the author named `ProtocolMember` dispatches nothing.
  if (
    expr.operator === 'ProtocolMember' &&
    isLibraryOperator(expr, 'ProtocolMember')
  ) {
    const protocol = expr.ops[0];
    const member = expr.ops[1];
    const protocolName = isString(protocol) ? protocol.string : sym(protocol);
    return protocolName !== undefined && isString(member)
      ? unionComputedEffects(
          declared,
          protocolMemberEffects(expr.engine, protocolName, member.string)
        )
      : declared;
  }
  if (expr.operator === 'ProtocolProperty') {
    const name = expr.ops[1];
    const isSet = expr.ops.length >= 4;
    let effects = isSet ? unionComputedEffects(declared, ['state']) : declared;
    // The protocol operand restricts dispatch, so it restricts the union too.
    const protocol = expr.ops[0];
    if (isString(name))
      effects = unionComputedEffects(
        effects,
        protocolAccessorEffects(
          expr.engine,
          name.string,
          isSet ? 'set' : 'get',
          isString(protocol) ? protocol.string : sym(protocol)
        )
      );
    return effects;
  }
  if (expr.operator !== 'Assign' && expr.operator !== 'AddTo') return declared;
  const target = expr.ops[0];
  if (expr.operator === 'Assign' && isFunction(target, 'Tuple')) {
    // Each cell and each field of a destructuring assignment has the labels
    // of a single store to it. `scope` is the label of its names.
    const places = tuplePatternPlaces(target);
    if (places.length === 0) return declared;
    return places.reduce<ComputedEffects>(
      (effects, place) =>
        unionComputedEffects(effects, storeEffects(expr, place, declared)),
      writesOnlyPlaces(target) ? subtractEffects(declared, ['scope']) : declared
    );
  }
  return storeEffects(expr, target, declared);
}

/** True when each leaf of the destructuring pattern `pattern` is a cell or a
 * field (`isStoredPlace()`), or `_`, which writes nothing. */
function writesOnlyPlaces(pattern: Expression): boolean {
  if (isFunction(pattern, 'Tuple')) return pattern.ops.every(writesOnlyPlaces);
  return isStoredPlace(pattern) || sym(pattern) === '_';
}

/** The effects of the write that the `Assign` or `AddTo` `expr` makes to
 * `target`, its target or a leaf of its destructuring target, where
 * `declared` is the declared effect set of the operator
 * (`mutationEffects()`). */
function storeEffects(
  expr: Expression & FunctionInterface,
  target: Expression | undefined,
  declared: ComputedEffects
): ComputedEffects {
  // The store of a cell, `Assign(At(x, p…), v)` or `AddTo(At(x, p…), e)`.
  if (isFunction(target, 'At') && target.nops >= 2) {
    const root = target.ops[0];
    const name = sym(root);
    let rootType: Type | undefined;
    if (name !== undefined) {
      const def = nodeDefinition(root, name);
      rootType =
        def !== undefined && 'value' in def ? def.value.type.type : undefined;
    } else rootType = root.type.type;
    const labels = cellStoreLabels(
      rootType,
      target.nops - 1,
      name !== undefined
    );
    let effects = labels.scope
      ? declared
      : subtractEffects(declared, ['scope']);
    if (labels.state) effects = unionComputedEffects(effects, ['state']);
    return effects;
  }
  if (expr.operator !== 'Assign') return declared;
  const store = propertyStoreTarget(target);
  if (store === undefined) return declared;
  // A store is not a binding write, so `scope` is REPLACED rather than joined:
  // reporting both would claim the statement also wrote a binding.
  let effects = unionComputedEffects(subtractEffects(declared, ['scope']), [
    'state',
  ]);
  // …plus whatever an AUTHORED `set` accessor's body does, for the same reason
  // the `ProtocolProperty` arm above unions it: the unqualified `p.name = v`
  // keeps its `Field` target, so a computed property's setter is reached
  // through THIS arm and its own draws and outer-binding writes would otherwise
  // vanish at the write site.
  //
  // Skipped when the receiver's own LAYOUT declares the name: dispatch is
  // settled there, the slot store wins, and no accessor runs at all
  // (`objectLayoutOwnsField()` in `library/collections.ts` states that
  // precedence). Unioning an unrelated setter's effects into a plain slot write
  // would attribute code that cannot execute.
  // A QUALIFIED store names its protocol and the union narrows to it; an
  // unqualified one takes the layout skip above (a qualified write never does:
  // it goes through the protocol view, whose accessor runs even for a
  // field-backed property).
  if (
    store.protocol !== undefined ||
    !layoutDeclaresField(store.receiver, store.name)
  )
    effects = unionComputedEffects(
      effects,
      protocolAccessorEffects(expr.engine, store.name, 'set', store.protocol)
    );
  return effects;
}

/**
 * The static type of the name `name` of the canonical symbol `node`, from
 * the definition of the scope that the node was boxed in
 * (`homeResolution()`): the type of a local or a parameter of a function
 * literal, as `mutationEffects()` reads it for the store of a cell. No read
 * is recorded. `undefined` when the node records no value definition.
 */
export function homeValueType(
  node: Expression,
  name: string
): Type | undefined {
  const def = homeResolution(node, name);
  if (def === NO_HOME || def === undefined || !('value' in def))
    return undefined;
  return def.value.type.type;
}

/**
 * The labels of the store of a cell, `Assign(At(x, p1, …, pk), v)` or
 * `AddTo(At(x, p1, …, pk), e)`, with `rootType` the static type of `x`
 * (`undefined` when it is not known), `depth` the number of positions `k`,
 * and `rootIsName` true when `x` is a name. The one rule of both effect
 * channels (`Walker` in `effects-inference.ts` decides the static one).
 *
 * - The base is an array (`x` for `k` 1, `At(x, p1, …, p(k−1))` otherwise):
 *   `state`, and not `scope`, since no binding is written.
 * - `x` is a name and the types prove that every base on the path is a list
 *   (an indexed collection): `scope`, the element write of a list variable.
 * - Otherwise the types do not decide: `state`, and `scope` when `x` is a
 *   name, which an element write of a list rebinds (spec
 *   `docs/plans/2026-11-25-mutable-arrays-spec.md`, section 6, "Rules").
 */
export function cellStoreLabels(
  rootType: Type | undefined,
  depth: number,
  rootIsName: boolean
): { state: boolean; scope: boolean } {
  let t = rootType;
  let provesList = rootIsName;
  for (let level = 0; level < depth; level++) {
    const last = level === depth - 1;
    if (
      t !== undefined &&
      t !== 'never' &&
      t !== 'error' &&
      isSubtype(t, 'array')
    ) {
      if (last) return { state: true, scope: false };
      provesList = false;
      t = arrayCellType(t);
      continue;
    }
    if (t === undefined || !isSubtype(t, INDEXED_COLLECTION_SHAPE_TYPE)) {
      provesList = false;
      t = undefined;
      continue;
    }
    if (!last) t = collectionElementType(t);
  }
  if (provesList) return { state: false, scope: true };
  return { state: true, scope: rootIsName };
}

/**
 * Whether `target` is, or may be, the left-hand side of a store into a mutable
 * object — `Field(receiver, "age")` where the receiver's static type is an
 * object type, or where nothing settles what that type is.
 *
 * The UNDECIDED case answers `true`, and that is the load-bearing half: after
 * the property rebinding sugar retired, assignment through a `Field` target is
 * a store and never a binding write, so a receiver nothing is known about is
 * either a heap store or a runtime error. `state` is the sound
 * over-approximation of both; `scope` would be a positive claim that a binding
 * was written, about a receiver no one has looked at.
 *
 * The FIELD NAME is not consulted. Assignment through a `Field` target is a
 * store and never a binding write (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B,
 * "Assigning to a property"), so on an object receiver every such assignment
 * either writes a slot, runs a protocol property's `set` accessor — which
 * exists only on objects, so it too is a heap write — or faults on a name the
 * object has neither way. `state` is the sound label for all three; `scope`
 * would be false for all three.
 *
 * A bare-symbol receiver is read off its DEFINITION, never by canonicalizing
 * it: `Assign` keeps its left operand RAW so that a single-letter target is not
 * folded into the library constant of that name (`i` would become
 * `ImaginaryUnit`), so the raw node's own type is `unknown` and decides
 * nothing. A COMPUTED receiver (`p.inner.age = v`, `xs[i].age = v`) has no
 * binding to read, so its type comes from canonicalizing it — the evaluator
 * stores through those targets exactly as it does through a bare one, and
 * labelling only the bare case would let a nested store pass as a `scope`
 * write.
 *
 * A receiver whose type IS decided and is not an object — a record, a tuple, a
 * number — answers `false`: `p.name = v` on one of those is
 * `immutable-value-assignment`, which changes nothing and needs no label, so
 * the `scope` the `Assign` definition declares stands.
 *
 * `objectLayoutOwnsField()` in `library/collections.ts` resolves the receiver
 * by the same two rules (bare symbol off its definition, anything else off its
 * canonical type). The logic is duplicated rather than shared because this
 * module may not import `library/` — the library imports the boxed-expression
 * layer, and the repository's budget for dependency cycles is zero.
 *
 * The two answer DIFFERENT questions, and they diverge on exactly one input: a
 * UNION receiver type, which is what an indexed receiver produces (`xs[i]`
 * types `(Inner) | missing`, the absence marker joined onto the element type).
 * That function asks "can the PRECEDENCE between a layout store and a protocol
 * property be settled statically", and a union cannot settle it, so it answers
 * `false` and its caller DEFERS to evaluation, where the instance's own pinned
 * layout decides — its doc comment names the union case as a deliberate
 * decline. Deferring is not available here: a label has to be produced now,
 * and the store does happen (`xs[i].age = 9` writes the element, on a literal
 * and on a variable index alike), so the sound direction is to claim `state`.
 * Keep the receiver-resolution rules in step; the union arm below is the one
 * place they are meant to differ.
 *
 * `Walker.isFieldStore` in `effects-inference.ts` decides the same question for
 * the static channel, by the same rule, on the evidence available there: inside
 * an unentered `Function` literal nothing can be canonicalized, so it resolves
 * the receiver structurally from the declared parameter types instead.
 */
function isObjectFieldStore(target: Expression | undefined): boolean {
  if (!isFunction(target, 'Field')) return false;
  if (!isString(target.ops[1])) return false;
  const receiver = target.ops[0];
  if (receiver === undefined) return false;
  const owns = mayStoreIntoReceiverOfType;

  const root = sym(receiver);
  if (root !== undefined) {
    const def = nodeDefinition(receiver, root);
    // The value-definition test is spelled inline rather than through
    // `isValueDef()` (`boxed-expression/utils.ts`) for the same layering reason
    // as the note above: importing that module here closes the cycle
    // `utils.ts → boxed-operator-definition.ts → effects-inference.ts →
    // effects-of.ts`, which `npx madge --circular` rejects. The predicate is
    // one property test, and `releasedContent()` below already spells it the
    // same way.
    // An unbound name, or one whose definition is not a value, establishes
    // nothing about the receiver — the undecided case, which is a store.
    if (def === undefined || !('value' in def)) return true;
    return owns(def.value.type.type);
  }

  try {
    const canonical = receiver.canonical;
    // A receiver whose canonical form is invalid decides nothing either.
    return !canonical.isValid || owns(canonical.type.type);
  } catch {
    return true;
  }
}

/**
 * The content a FORCING position will evaluate: the operand with one quote
 * layer stripped. A symbol resolves through its CURRENT binding — a symbol
 * whose value is a `Hold` is the shape `ReleaseHold(h)` is written for.
 * Anything else is returned unchanged: `ReleaseHold` of a non-quote operand
 * evaluates that operand.
 */
function releasedContent(op: Expression): Expression {
  const name = sym(op);
  if (name !== undefined) {
    const def = nodeDefinition(op, name);
    const value =
      def !== undefined && 'value' in def
        ? readBindingValue(def.value)
        : undefined;
    if (value !== undefined && isQuote(value)) return value.ops[0] ?? op;
    return op;
  }
  if (isQuote(op)) return op.ops[0] ?? op;
  return op;
}

/** True when `expr` is an application of a quoting operator (`Hold`) —
 * derived from the definition flag, never from the operator name. */
function isQuote(expr: Expression): expr is Expression & { ops: Expression[] } {
  return isFunction(expr) && operatorDefinitionOf(expr)?.holdClass === 'quote';
}

/** The head, or operand, resolves to nothing callable — the caller decides what
 * that means: `{any}` in head position (an unknown operator), and no latent
 * contribution at all in operand position (a bare value is not invoked). */
const NOT_CALLABLE = Symbol('not-callable');

/** Callable, but its arrow is UNSTATED and no value implements it — so nothing
 * has said what it does. The two positions answer this differently, which is
 * the polarity the model already commits to:
 *
 * - **operand**: the declared bare arrow IS the bound the operator will invoke
 *   against, and an opaque declaration is trusted there (`Map(opaquePure, xs)`
 *   is pure — the residual trust class of any opaque host declaration, pinned
 *   by `effects-contracts.test.ts`). Contribution: nothing;
 * - **head**: evaluating an application of something with no implementation is
 *   not a contract at all — a bare arrow is the INFERRED track — so there is
 *   nothing to be optimistic about and the answer is `'any'`. That is the
 *   pre-value-binding answer for this sub-case, and it keeps the channel from
 *   over-claiming purity to caching consumers. (`'any'` never pins a seed
 *   frame, so no frame behavior rides on this.) */
const UNIMPLEMENTED = Symbol('unimplemented');

/**
 * The arrow effects of a name bound to a function VALUE rather than to an
 * operator — the `ce.declare(name, { type: '(…) -> …' })` +
 * `ce.assign(name, body)` idiom, and the `{ signature: … }` spelling of it.
 *
 * Both arrows are read and UNIONED, because they can disagree: the binding's
 * declared arrow is the author's contract, while the stored value's arrow is
 * what the construction seam inferred from the body it currently holds.
 * Assigning a drawing body to a pure-declared binding leaves the declared arrow
 * pure (the definition-annotation check does not run on this route), and
 * reporting that body pure would silently release a seed frame. Taking the
 * union keeps the answer honest in the only direction that matters, and keeps
 * head position and operand position in agreement.
 *
 * `NOT_CALLABLE` when the name denotes no arrow at all — an undeclared name, or
 * a binding holding a plain value. Write-free: the stored value is consulted
 * only when the declared type could be callable, so an ordinary `x: number`
 * binding is never materialized.
 */
function valueBindingEffects(
  def: BoxedValueDefinition
): ComputedEffects | typeof NOT_CALLABLE | typeof UNIMPLEMENTED {
  const declared = def.type?.type;
  const declaredCallable = hasSignatureArm(declared);

  // 1. A STATED contract is trusted — implemented or not. `signatureEffects`
  //    distinguishes the two tracks by itself: a STATED set is a set (possibly
  //    the empty one, the `pure` slot), an UNSTATED arrow reads `undefined`.
  //    This is the declared-contract half of the model's polarity — optimistic
  //    in declared contracts, conservative in runtime accounting.
  if (declaredCallable) {
    const stated = signatureEffects(declared);
    if (stated !== undefined) return stated;
  }

  // 2. An actual function VALUE: its own arrow, which the construction seam
  //    stamped from the body it currently holds. It supersedes an unstated
  //    declared arrow — assigning a drawing body to a bare-arrow binding leaves
  //    that arrow pure (the definition-annotation check does not run on this
  //    route), and reporting the body pure would silently release a seed frame.
  //    The stored value is consulted only when the declared type could be
  //    callable, so an ordinary `x: number` binding is never materialized.
  if (couldBeCallable(declared)) {
    const valueType = readBindingValue(def)?.type?.type;
    if (hasSignatureArm(valueType)) return signatureEffects(valueType);
  }

  // 3. Declared callable, but UNSTATED and UNIMPLEMENTED: nothing has told us
  //    what it does. Position-dependent — see {@link UNIMPLEMENTED}.
  if (declaredCallable) return UNIMPLEMENTED;

  return NOT_CALLABLE;
}

/**
 * True when `t` denotes something callable whose arrow effects
 * {@link signatureEffects} can read — kept in LOCKSTEP with that reader, which
 * is what makes the gate safe to short-circuit on:
 *
 * - a signature;
 * - a UNION with at least one signature member (`((real) random -> real) |
 *   nothing` — the shape an `At` over a list of callbacks produces). The reader
 *   unions across members and non-signature ones contribute nothing, so a
 *   mixed union is callable, not opaque;
 * - an INTERSECTION, which is the overload-set representation, only when every
 *   member is a signature (`signatureArms`' own rule) — a mixed intersection is
 *   not a callable overload set and the reader declines it too.
 */
function hasSignatureArm(t: Type | undefined): boolean {
  if (t === undefined || typeof t === 'string') return false;
  if (t.kind === 'signature') return true;
  if (t.kind === 'union') return (t.types as Type[]).some(hasSignatureArm);
  if (t.kind === 'intersection') return signatureArms(t) !== undefined;
  return false;
}

/** {@link valueBindingEffects} for the HEAD of an application whose name has no
 * operator definition. An unimplemented declaration answers `'any'` here — see
 * {@link UNIMPLEMENTED} for why the two positions differ. */
function valueHeadEffects(
  expr: Expression & { operator: string }
): ComputedEffects | typeof NOT_CALLABLE {
  const def = nodeDefinition(expr, expr.operator);
  if (def === undefined || !('value' in def)) return NOT_CALLABLE;
  const effects = valueBindingEffects(def.value);
  return effects === UNIMPLEMENTED ? 'any' : effects;
}

/** A literal pipe fan-out invokes the functions stored in the stage.
 * Reading a dictionary with a nonfunction field is a lookup instead. */
export function pipeBranches(stage: Expression): readonly Expression[] {
  if (isFunction(stage, 'Tuple')) return stage.ops;
  if (
    isDictionary(stage) &&
    stage.values.every((v) => v.type.matches('function'))
  )
    return stage.values;
  return [];
}

function pipeBranchEffects(stage: Expression): ComputedEffects {
  let effects: ComputedEffects;
  for (const branch of pipeBranches(stage))
    effects = unionComputedEffects(effects, latentEffectsOf(branch));
  return effects;
}

/**
 * The **latent** effects of an operand: the effects on the arrow of the
 * function value it denotes — what fires if the operator invokes it.
 * `undefined` when the operand is not (known to be) function-valued.
 *
 * A symbol resolves through its CURRENT binding, which is the point of the
 * runtime channel: `Map(f, xs)` is `{random}` exactly while `f` is bound to a
 * drawing function. An undeclared symbol contributes nothing — the same
 * optimism the inference applies to an unannotated parameter, and the shipped
 * `isPure` behavior for a bare symbol operand.
 */
export function latentEffectsOf(op: Expression): ComputedEffects {
  // An inline literal: the effects of its own arrow, stamped by the
  // construction seam. A `BoxedFunction` computes them without the types of
  // the parameters and of the body when its type is not in its cache
  // (`_literalArrowEffects()`).
  if (isFunction(op, 'Function'))
    return typeof op._literalArrowEffects === 'function'
      ? op._literalArrowEffects()
      : signatureEffects(op.type.type);

  const name = sym(op);
  if (name !== undefined) {
    const def = nodeDefinition(op, name);
    if (def === undefined) return undefined;
    if ('operator' in def) return def.operator.effects;
    // A value binding: a stored literal, or an opaque function declared with a
    // full signature (`Declare(f, "(real) random -> real")`). Nothing callable
    // contributes no latent set — a bare value operand is not invoked — and an
    // unimplemented declaration is trusted at its bare arrow here (see
    // {@link UNIMPLEMENTED}).
    const effects = valueBindingEffects(def.value);
    return effects === NOT_CALLABLE || effects === UNIMPLEMENTED
      ? undefined
      : effects;
  }

  // A number, a string, a boolean, a dictionary — nothing callable.
  if (!isFunction(op)) return undefined;

  // An application PRODUCING a callback (`Map(makeCallback(), xs)`): its result
  // type carries the produced arrow. Reading `.type` may force a full type
  // computation of the operand's subtree, so gate it on the (free) declared
  // result type: an operator whose result cannot be callable never needs it.
  const def = operatorDefinitionOf(op);
  if (def === undefined) return undefined;
  if (!couldBeCallable(functionResult(def.signature.type))) return undefined;
  const type = op.type.type;
  if (hasBareFunctionArm(type))
    return unionComputedEffects(
      signatureEffects(type),
      heldValueArrowEffects(op)
    );
  return signatureEffects(type);
}

/** Whether `t` is the bare `function` type, or a union with that arm. */
function hasBareFunctionArm(t: Type): boolean {
  if (typeof t === 'string') return t === 'function';
  return t.kind === 'union' && t.types.some(hasBareFunctionArm);
}

/**
 * The latent effects of an element or a field read (`At(fs, 1)`,
 * `Field(r, "f")`, `First(fs)`, `Last(fs)`, at any depth) whose type has
 * the bare `function` arm,
 * read from the value that the root name holds now. The type of a local of
 * a block widens each arrow of its first value to `function`
 * (`widenLocalType()`), and that type keeps no effect: a closure in a local
 * list that writes a variable would read as pure.
 *
 * A literal index of a list or a tuple and a literal key of a dictionary
 * select their element of the value: `fs[1]()` has the effects of
 * `fs[1]` only. From the first index or key that is not a literal, or
 * that does not select an element, every arrow of the rest of the value
 * counts.
 */
function heldValueArrowEffects(op: Expression): ComputedEffects {
  // The selectors of each read, from the outermost read inward: a literal
  // index or key, or `undefined` for a selector that is not a literal.
  const path: (number | string | undefined)[][] = [];
  let root = op;
  while (isFunction(root)) {
    if (root.operator === 'At' || root.operator === 'Field')
      path.push(root.ops.slice(1).map(literalSelector));
    else if (root.operator === 'First') path.push([1]);
    else if (root.operator === 'Last') path.push([-1]);
    else break;
    root = root.op1;
  }
  const name = sym(root);
  if (name === undefined) return operandValueArrowEffects(root);
  if (path.length === 0) return undefined;
  const def = nodeDefinition(root, name);
  if (def === undefined || !('value' in def)) return undefined;
  let value = readBindingValue(def.value);
  if (value === undefined) return undefined;
  for (const selectors of path.reverse()) {
    for (const selector of selectors) {
      const selected = selectElement(value, selector);
      if (selected === undefined) return nestedArrowEffects(value.type.type);
      value = selected;
    }
  }
  return latentEffectsOf(value);
}

/**
 * The latent effects of a read whose root is not a name (`Rest(fs)`,
 * `Reverse(fs)`): the union of the effects of every arrow in the values
 * that the names of the root hold now. The operator between the value and
 * the read is not followed, so every arrow of each value counts.
 */
function operandValueArrowEffects(root: Expression): EffectSet | undefined {
  let effects: EffectSet | undefined = undefined;
  for (const name of root.symbols) {
    const def = nodeDefinition(root, name);
    if (def === undefined || !('value' in def)) continue;
    const value = readBindingValue(def.value);
    if (value === undefined) continue;
    effects = unionEffectSets(effects, nestedArrowEffects(value.type.type));
  }
  return effects;
}

/** The literal integer index or string key `x`, or `undefined`. */
function literalSelector(x: Expression): number | string | undefined {
  if (isString(x)) return x.string;
  if (isNumber(x) && Number.isInteger(x.re)) return x.re;
  return undefined;
}

/** The element of the value `value` that `selector` selects: an index of a
 * `List` or a `Tuple` (from the end when it is negative), or a key of a
 * dictionary. `undefined` for any other selector or value, or an index out
 * of range. */
function selectElement(
  value: Expression,
  selector: number | string | undefined
): Expression | undefined {
  if (typeof selector === 'string')
    return isDictionary(value) ? value.get(selector) : undefined;
  if (selector === undefined) return undefined;
  if (!isFunction(value, 'List') && !isFunction(value, 'Tuple'))
    return undefined;
  if (selector > 0) return value.ops[selector - 1];
  if (selector < 0) return value.ops[value.nops + selector];
  return undefined;
}

/** The union of the effects of the arrows of `t` and of its elements, its
 * fields and its values, at any depth. The parameters and the result of an
 * arrow are not read, and a nominal type is not unfolded. */
function nestedArrowEffects(t: Readonly<Type>): EffectSet | undefined {
  if (typeof t === 'string') return undefined;
  switch (t.kind) {
    case 'signature':
    case 'intersection':
      return signatureEffects(t);
    case 'union': {
      let effects: EffectSet | undefined = undefined;
      for (const member of t.types)
        effects = unionEffectSets(effects, nestedArrowEffects(member));
      return effects;
    }
    case 'list':
    case 'set':
    case 'collection':
    case 'indexed_collection':
    case 'broadcastable':
      return nestedArrowEffects(t.elements);
    case 'tuple': {
      let effects: EffectSet | undefined = undefined;
      for (const e of t.elements)
        effects = unionEffectSets(effects, nestedArrowEffects(e.type));
      return effects;
    }
    case 'record': {
      let effects: EffectSet | undefined = undefined;
      for (const field of Object.values(t.elements))
        effects = unionEffectSets(effects, nestedArrowEffects(field));
      return effects;
    }
    case 'dictionary':
      return nestedArrowEffects(t.values);
    default:
      return undefined;
  }
}

/** Whether a declared result type could denote a callable value. Deliberately
 * generous — `unknown` is the result type of most user functions — and only
 * ever used to skip a type computation that could not change the answer. */
function couldBeCallable(t: Type | undefined): boolean {
  if (t === undefined) return false;
  if (typeof t === 'string')
    return t === 'unknown' || t === 'any' || t === 'function' || t === 'symbol';
  // A union none of whose arms can hold a function is not callable. Every
  // other union is taken as callable, as before this test: an `expression`
  // arm counts, although a result declared `expression` alone does not (the
  // string test above).
  if (t.kind === 'union') return !t.types.every(cannotHoldFunction);
  return (
    t.kind === 'signature' ||
    t.kind === 'intersection' ||
    t.kind === 'reference'
  );
}

/** Whether no value of the type `t` is a function: a primitive type that does
 * not include `function` and is not `symbol` (a symbol can name a function),
 * a literal value, a numeric type, or a union of such types. Every other type
 * gives `false`. */
function cannotHoldFunction(t: Type): boolean {
  if (typeof t === 'string')
    return (
      t !== 'unknown' &&
      t !== 'any' &&
      t !== 'expression' &&
      t !== 'function' &&
      t !== 'symbol'
    );
  return (
    t.kind === 'value' ||
    t.kind === 'numeric' ||
    (t.kind === 'union' && t.types.every(cannotHoldFunction))
  );
}

/**
 * The operator definition of an application — WITHOUT binding it: the bound
 * definition when there is one, else the definition that its head reads
 * (`nodeDefinition()`: from the scope the call was boxed in, or by name for
 * an unbound node, the `isImpureHead` pattern). The by-name path is
 * load-bearing, not a fallback: on the box and
 * parse routes a held operand arrives UNBOUND, so `operatorDefinition` is
 * `undefined` throughout such a subtree.
 */
export function operatorDefinitionOf(
  expr: Expression
): BoxedOperatorDefinition | undefined {
  if (!isFunction(expr)) return undefined;
  const bound = expr.operatorDefinition;
  if (bound !== undefined) return bound;
  const def = nodeDefinition(expr, expr.operator);
  return def && 'operator' in def ? def.operator : undefined;
}
