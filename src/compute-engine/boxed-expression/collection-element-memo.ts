import type {
  Expression,
  BoxedDefinition,
  BoxedOperatorDefinition,
  BoxedValueDefinition,
  IComputeEngine,
  Scope,
} from '../global-types.js';

import {
  isDictionary,
  isFunction,
  isObjectOrArray,
  isSymbol,
  isFreeName,
  isFreeCallHead,
  freeBinding,
} from './type-guards.js';
import {
  clauseLiterals,
  constructorFunctionLiteral,
  isValueDef,
  isOperatorDef,
} from './definition-guards.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { matchPatternReferences } from './pattern-utils.js';
import { bindingInContext, pointDefinition } from './binders.js';
import { WalkUnitWrites } from '../binding-unit.js';
import { pointVariableNames } from './binding-sites.js';
import {
  activationCodeOf,
  activationRecordOf,
  isActivatedDefinition,
} from './ambient-chain.js';
import { valueIsHidden } from './hidden-values.js';
import { CACHE_STATS, recordCache } from '../../common/cache-stats.js';
import {
  accumulateObjectDeps,
  beginObjectDeps,
  endObjectDeps,
  engineHasObjects,
  mergeObjectDeps,
  objectDepsValid,
  objectReadCount,
  stampObjectDepsAtEnd,
  stampObjectDepsOutsideOperation,
  type ObjectDeps,
} from './object-deps.js';
import { containsObject } from './object-walk.js';
import {
  isTransitivelyPure,
  subscriptEvaluateReads,
} from './transitive-purity.js';
import { beginStoreGuard, type StoreGuard } from './store-guard.js';
import {
  incompleteWalkCount,
  takeBackIncompleteWalks,
} from './incomplete-walks.js';
import { cacheOff } from '../../common/cache-switches.js';
import {
  CancellationError,
  isIterationLimitCancellation,
  isThenable,
} from '../../common/interruptible.js';
import { staticViewDiverges } from '../static-typing-view.js';

/**
 * Element memoization for lazy collection operators (Tycho item 126).
 *
 * Generalizes the `Comprehension` element memo (Tycho items 23.1/38, in
 * `library/control-structures.ts`) to any lazy operator that evaluates a
 * function per element (`Map`, `Filter`, `Tabulate`, …). An operator opts in
 * with the `elementMemo` flag on its collection handlers; the memo itself is
 * applied at the single consumption seam, `BoxedFunction.each()`/`at()`, so
 * the operators' own iterator handlers stay untouched.
 *
 * Invalidation is DEPENDENCY-PRECISE (2026-08-02,
 * `docs/COLLECTIONS-MODEL.md`). Every
 * engine input that can change what an element evaluates to now bumps a
 * counter — including the configuration inputs (`tolerance` bumps directly,
 * `precision`/`angularUnit` through `_reset()`) — so the memo needs exactly
 * two axes and nothing else:
 *
 * - `ce._worldVersion` equality — the RARE global events for which no
 *   per-dependency tracking exists: `assume`/`forget` (and assumption-dirty
 *   scope pops), operator/type redefinition, signature inference, `_reset()`,
 *   and configuration changes. Deliberately NOT bumped by value writes, so an
 *   unrelated `assign()` (a per-frame slider tick, Tycho item 127) does not
 *   cold every memo in the engine.
 * - Per-dependency checks — value writes, including ephemeral index writes,
 *   which bump only the index definition's `_writeVersion`, so a memoized
 *   instance that references an ENCLOSING binder's index (nested in a `Sum`)
 *   still refills per iteration.
 *
 * Where the Comprehension memo resolves dependencies by name through the
 * instance's own lexical scope, the flagged operators are not scoped (a
 * canonical `Map` has no `localScope`), so dependencies are keyed off each
 * free symbol OCCURRENCE's own binding — which is exactly the resolution
 * evaluation follows for a canonical symbol. A shadowing declaration
 * elsewhere does not change what the occurrence's binding resolves to, so it
 * needs no invalidation; an `updateDef` swap shows through
 * `occurrence.valueDefinition` identity, and value/type writes through the
 * definition's `_writeVersion`.
 *
 * The memo deliberately applies to IMPURE element bodies too (ruling,
 * 2026-08-02, `docs/RANDOMNESS-MODEL.md` §6): repeated reads of one instance
 * are one draw set. Coherence holds between semantic mutations — the memo is
 * a cache, not a replay guarantee.
 */

interface ElementMemoDep {
  /** A canonical symbol occurrence inside the instance. Re-read at
   * validation time: `occurrence.valueDefinition` resolves through the
   * occurrence's binding wrapper, so an `updateDef` swap of the inner
   * definition is an identity change here. */
  occurrence: Expression;
  /** The dependency's name — a symbol's spelling, or the operator name of a
   * value-bound application head. Used for the ambient-resolution axis. */
  name: string;
  /** The inner value definition at fill time. `undefined` for an
   * OPERATOR-ONLY dependency (a walked user-lambda head with no value-def
   * side — see `resolvedOperator`), whose validity rests on the resolution
   * re-check alone. */
  valueDef?: BoxedValueDefinition;
  /** `valueDef._writeVersion` at fill time (absent with `valueDef`). */
  version?: number;
  /** The binding the instance's RESOLUTION scope chain resolved `name` to
   * at fill time (`undefined` when the chain has no such binding).
   * A non-constant symbol's VALUE is read by walking the scope chain for
   * the innermost binding of its name, skipping only a call frame's
   * parameter activation of some other binding (`bindingInContext`,
   * `binders.ts`) — not through the occurrence's pinned binding — so a
   * shadowing declaration changes what a walk reads while bumping no
   * counter and touching no tracked definition. Re-resolving the same way
   * at validation catches it, and a foreign activation — which the walk
   * skips — does not invalidate. Which chain matters: a SCOPED instance
   * (`Comprehension`) walks under its own captured `localScope`, so an
   * ambient shadow is invisible to it and must not invalidate (a spurious
   * refill re-draws an impure body); an unscoped instance (`Map`) resolves
   * through the ambient chain at walk time. See `depResolutionScope`. */
  resolved: BoxedDefinition | undefined;
  /**
   * This entry tracks the binding the walk's resolution chain resolves
   * `name` to, which is NOT the occurrence's own binding — a declaration in
   * a scope the instance is evaluated in that shadows the occurrence's
   * binding with a value of its own. The walk reads the shadow, so its write
   * version and stored value are dependencies too. Validated by resolution:
   * the chain must still resolve the name to this binding, and the binding
   * must be unwritten since.
   */
  shadow?: true;
  /** For a definition whose value an activation holds, the record of its
   * value at fill time (`activationRecordOf()`): another evaluation of its
   * node holds another value. */
  record?: object;
  /** Set when the value of `valueDef` was hidden at fill time
   * (`withHiddenValues()`). A read of a hidden value finds none, and the write
   * version of the definition does not move, so an answer computed while the
   * value is hidden is valid only while it is hidden, and the other way
   * round. */
  hidden?: true;
  /** Set on an OPERATOR dependency — a walked user-lambda head, or a
   * FORWARD REFERENCE (the occurrence's pinned binding is a valueless
   * auto-declared value definition because the name was used before it was
   * defined, and the resolution chain heals it to an operator definition).
   * This is that operator definition: the INNER object of the resolved
   * tagged wrapper. Identity is compared at validation instead of the outer
   * wrapper's: `BoxedDefinition` wrappers are mutated IN PLACE on
   * redefinition (that is the tagged-literal design's stated purpose), so
   * an `assign('f', 5)` that swaps the wrapper's operator side for a value
   * leaves the outer identity intact while this inner identity changes —
   * and that kind swap advances NO version axis (`redefine
   * {callableAfter: false}` is zero-mask), so the identity comparison is
   * the ONLY thing that catches it. A same-kind redefinition is covered by
   * the `worldVersion` axis (`redefine {callableAfter: true}` advances
   * `world`). */
  resolvedOperator?: BoxedOperatorDefinition;
  /**
   * Set on a BINDING-SITE dependency, recorded only for a snapshot taken
   * with `bindingSites` (see `snapshotMemoDeps`). The occurrence is a
   * variable bound inside the instance: a parameter of a `Function` literal,
   * the index of a binder, or a parameter of a user function whose body the
   * walk reads. A value memo does not depend on such a variable, because the
   * evaluation installs its value. A TYPE read does: `BoxedSymbol.sgn` reads
   * the value of the variable by name through the current scope chain
   * (`bindingInContext`), and the type of the instance is derived without
   * the scope of the node that binds the variable. Inside a call frame
   * whose parameter has the same name, that read finds the parameter's
   * value: the type of `Map(x ↦ √x, [1, 2])` is `vector<real^2>` inside a
   * call `f(1)` with the parameter `x`, and `vector<complex^2>` outside.
   * This is the definition of the occurrence; validated by resolving the
   * name again from the current scope, which must give the same binding.
   */
  site?: BoxedValueDefinition;
  /** `site._writeVersion` at fill time, on a binding-site dependency. A type
   * read also reads the definition of the occurrence itself (`BoxedSymbol`
   * reads its type there, and a function literal derives its result type
   * from the type of its body), so a write of that definition (a retyped
   * parameter, an inference that narrows it, a loop-index write) changes
   * the type of the instance. */
  siteVersion?: number;
  /** Set on the dependency on a variable that the value of a node is a
   * function of, although the node binds it (`pointVariableNames()`). In
   * `D(w^2, w)` each `w` has the definition that the scope of the `D` holds,
   * which has no value, and the value of the node is `2w` with the `w` of the
   * caller. `def` is the definition of the name in `home`, the scope around
   * the node (`pointDefinition()`); validated by the same look-up, and
   * `valueDef`, `version` and `record` are those of `def`. */
  point?: { home: Scope; def: object | undefined };
  /** `resolvedOperator._writeVersion` at fill time, recorded only for a
   * snapshot taken with `bindingSites`. A write of the signature of an
   * operator (the public `signature` setter, which any operator definition
   * has, a library one included) changes the type of each application of
   * that operator, and advances only this counter of the definition and the
   * `any` cache axis, which a type memo keyed on the dependencies does not
   * read. */
  operatorVersion?: number;
}

interface ElementMemoCache {
  /** `ce._worldVersion` snapshot taken AFTER the fill, so any bump the walk
   * itself causes is absorbed. Covers the rare global events AND every
   * engine-configuration input (tolerance/precision/angular unit), which is
   * why no separate configuration stamps are kept. */
  worldVersion: number;
  /** Whether the assumptions were hidden (`ce._factsHidden()`) while
   * the elements were computed. A walk evaluates elements, and an element can
   * be shaped by an assumed value or by a symbol's effective type, so the same
   * instance has two element lists and an entry may only be served to a read
   * on the same side of a fact-blind bracket
   * (`docs/plans/2026-08-30-assumptions-memo-inventory.md`). A boolean rather
   * than a bit in `worldVersion`, because a suppression window moves no
   * axis. */
  factsHidden: boolean;
  deps: ElementMemoDep[];
  /** True when `elements` is the whole collection. `each()` serves only
   * complete entries; `at()`/`elementMemoFillTo` serve any covering prefix.
   * Partial entries are written by the fill-to-n path (`Comprehension`) and
   * by a recording walk that was abandoned or overflowed the cap. */
  complete: boolean;
  elements: Expression[];
  /** Elements computed one at a time by `at()` reads of a PURE instance,
   * keyed by their 1-based position, for the positions that `elements`
   * does not cover (`elementMemoComputeCell`). A view that reads its source
   * by position (`At(xs, I)`, `Zip(xs, …)`) reads each element of the
   * source through `at()`, and a chain of such views over one another read
   * each inner element again for every outer element: the cost grew by a
   * factor of about 40 for each level of the chain (CE-516). */
  cells?: Map<number, Expression>;
  /** The mutable objects whose FIELDS the walk read, with their versions at
   * read time (`object-deps.ts`). A store bumps no engine version and moves no
   * symbol dependency, so an element computed from `p.age` would otherwise be
   * served forever; these stamps are what invalidate it. Objects reached as
   * operands are refused outright by `snapshotDeps` — this covers the other
   * route, where the walk reaches one through a symbol's stored value. */
  objectDeps?: ObjectDeps;
}

/** The nodes of a body that contains a producer with effects. */
const BODY_NODES = new WeakMap<Expression, ReadonlySet<Expression>>();

function bodyNodes(body: Expression): ReadonlySet<Expression> {
  const known = BODY_NODES.get(body);
  if (known !== undefined) return known;
  const nodes = new Set<Expression>();
  const visit = (expr: Expression): void => {
    // A declaration carries its initializer in its dictionary of options.
    if (nodes.has(expr) || (!isFunction(expr) && !isDictionary(expr))) return;
    nodes.add(expr);
    for (const op of isDictionary(expr) ? expr.values : expr.ops) visit(op);
  };
  visit(body);
  BODY_NODES.set(body, nodes);
  return nodes;
}

type SampleKeys = WeakMap<Expression, object>;
const samples = new WeakMap<Scope, SampleKeys>();
const repetitions = new WeakMap<
  Scope,
  { body: Expression; keys: SampleKeys }
>();

/**
 * Repeat evaluates its operand synchronously in the caller's scope.
 * Each repetition owns the samples written in that operand, just as
 * each call owns the samples written in its body.
 */
export function evaluateRepetition(
  body: Expression,
  numericApproximation?: boolean
): Expression {
  const scope = body.engine.context.lexicalScope;
  const outer = repetitions.get(scope);
  repetitions.set(scope, { body, keys: new WeakMap() });
  try {
    return body.evaluate({ numericApproximation });
  } finally {
    if (outer) repetitions.set(scope, outer);
    else repetitions.delete(scope);
  }
}

function keyIn(keys: SampleKeys, expr: Expression): object {
  let key = keys.get(expr);
  if (!key) keys.set(expr, (key = {}));
  return key;
}

/**
 * A producer written in a function or loop body has one sample per
 * activation, even when it reads no parameter. A value passed to the
 * body keeps the identity it had in the caller (RANDOMNESS-MODEL §6).
 */
function sampleKey(expr: Expression): object {
  if (expr.isPure) return expr;
  const stack = expr.engine._evalContextStack;
  for (let i = stack.length - 1; i >= 0; i--) {
    const scope = stack[i].lexicalScope;
    const repeat = repetitions.get(scope);
    if (repeat && bodyNodes(repeat.body).has(expr))
      return keyIn(repeat.keys, expr);
    const body = activationCodeOf(scope);
    if (!body || !bodyNodes(body).has(expr)) continue;
    let keys = samples.get(scope);
    if (!keys) samples.set(scope, (keys = new WeakMap()));
    return keyIn(keys, expr);
  }
  return expr;
}

const elementMemoCaches = new WeakMap<object, ElementMemoCache>();

/** The impure instances whose complete walk the memo refused
 * (`impureCompleteWalk()`), with the stamps that validate the
 * refusal, the same as those of a cache entry. The memo refuses a walk for
 * its content: an element that holds a mutable object, more elements than
 * `ELEMENT_MEMO_CAP`, an element function that also runs host code that
 * states no purity (an operator that states `pure: false` is kept: its code
 * runs once per instance). These do not change until a dependency of the instance
 * changes, so while the record is valid a read by position computes its one
 * element, and does not walk the whole instance again at each read. */
const refusedCompleteWalks = new WeakMap<object, RefusedWalk>();

/** The impure instances whose complete asynchronous walk the asynchronous
 * memo refused (`asyncCompleteWalkCanKeep()`), validated as
 * `refusedCompleteWalks` is. */
const refusedAsyncCompleteWalks = new WeakMap<object, RefusedWalk>();

/** The stamps that validate a record of a refused complete walk, the same
 * as those of a cache entry. */
export type RefusedWalk = {
  worldVersion: number;
  factsHidden: boolean;
  deps: ElementMemoDep[];
};

/** `CE_DEBUG_DEPS`: log why `snapshotDeps` declares an instance ineligible
 * (which gate, which name). A diagnosis aid for "this instance never
 * memoizes" investigations — the facet-probe storm of Tycho item 182 was
 * root-caused with it. Env-gated like `CE_DEBUG_BINDINGS`; read once at
 * module load. */
const DEBUG_DEPS: boolean =
  typeof process !== 'undefined' &&
  process.env?.CE_DEBUG_DEPS !== undefined &&
  process.env.CE_DEBUG_DEPS !== '0';

/**
 * Debug canary (design §3): under `CE_MEMO_PARANOID=1`, the `each()` seam
 * cross-checks every served complete cache against a live re-walk (pure
 * bodies only) and `console.assert`s on divergence — a dependency-closure
 * leak that precise invalidation would otherwise convert into a silent
 * stale serve. Environment-gated like `CE_DEBUG_BINDINGS`; a testing aid,
 * not a semantic mode.
 */
export function elementMemoParanoid(): boolean {
  return (
    !paranoidCheckActive &&
    typeof process !== 'undefined' &&
    process.env?.CE_MEMO_PARANOID !== undefined &&
    process.env.CE_MEMO_PARANOID !== '0'
  );
}

/** Re-entrancy latch for the canary. The cross-check's own work can reach
 * `each()` again — an element body reading another memoized collection, or
 * anything that serializes the instance (`toString()` MATERIALIZES a
 * collection to render it) — and a canary-within-a-canary recurses
 * exponentially. While a check is running, `elementMemoParanoid()` reports
 * false. */
let paranoidCheckActive = false;

/** Begin a canary cross-check; returns false when one is already active
 * (caller must then skip). Pair with `exitParanoidCheck` in a `finally`. */
export function enterParanoidCheck(): boolean {
  if (paranoidCheckActive) return false;
  paranoidCheckActive = true;
  return true;
}

export function exitParanoidCheck(): void {
  paranoidCheckActive = false;
}

/**
 * Cap the memoized prefix: beyond this many elements the walk stops
 * buffering and never commits, so an enormous finite domain cannot pin an
 * arbitrarily large array in memory.
 */
export const ELEMENT_MEMO_CAP = 100_000;

/**
 * The value definitions a node BINDS for the walk: the parameter sites of a
 * `Function` literal, and the binding sites a BINDER operator declares (a
 * `Comprehension`'s indices, a `Series`' expansion variable — the
 * operator's own `bindingSites` selector is the authority). These are the
 * walk's own machinery, not dependencies: a parameter is supplied by the
 * walk itself (an activation copy in a fresh call scope), and a binder's
 * index is written during the walk and RESTORED to valueless afterwards
 * (`ComprehensionIndexFrame` save→install→restore). Tracking one would
 * either churn or trip the valueless-binding gate, which would mark every
 * lambda-bearing instance ineligible.
 *
 * Deliberately NOT included: the local bindings of scoped subexpressions. A
 * nested `Sum`'s index definition holds the value its last iteration wrote,
 * so it self-stabilizes as an ordinary dep (only this instance's own walks
 * write it); and an AUTO-DECLARED unknown living in the same scope (a free
 * symbol the body references but nothing has assigned) must stay visible to
 * the valueless-binding gate — a later `assign` of that name installs a
 * value in a different definition, which no version or counter tracks.
 *
 * The exclusion these definitions receive is POSITIONAL: it holds only
 * while the walk is inside the node that binds them (see `visit`). The same
 * static binding can occur elsewhere in the tree and mean something else
 * there. A call substitutes each parameter's value into its result
 * (`bindingKeyedSubs`, `function-utils.ts`), and a function value shares
 * the operands of its literal, so a `Fold`
 * whose step returns a lazy `Map` over its own state embeds, in each step's
 * literal, the previous step's value of the SAME `Map` lambda. The free `i`
 * in the step body and the parameter `i` of that embedded value carry one
 * binding: inside the value it is its parameter; outside it, it
 * denotes the enclosing call's activation — a dependency that changes with
 * every element of the `Map`. Excluding it for the whole tree let the
 * application memo serve one element's result for all of them (issue #438,
 * `test/compute-engine/collections/review-collection-regressions.test.ts`).
 */
function boundDefsOf(expr: Expression): BoxedValueDefinition[] {
  const out: BoxedValueDefinition[] = [];
  if (!isFunction(expr)) return out;
  if (expr.operator === 'Function') {
    for (let i = 1; i < expr.nops; i++) {
      const op = expr.ops[i];
      const site = isFunction(op, 'Typed') ? op.op1 : op;
      if (isSymbol(site) && site.valueDefinition !== undefined)
        out.push(site.valueDefinition);
    }
    return out;
  }
  const sites = expr.operatorDefinition?.bindingSites?.(expr.ops, 'post');
  if (sites)
    for (const s of sites) {
      let node: Expression | undefined = expr;
      for (const p of s.path) node = isFunction(node) ? node.ops[p] : undefined;
      if (isSymbol(node) && node.valueDefinition !== undefined)
        out.push(node.valueDefinition);
    }
  return out;
}

/**
 * The definitions of the locals that the `Declare` statements of the block
 * `e`, whose scope is `scope`, introduce. A read of such a local inside the
 * block gives what the same run of the block wrote, so it is not a
 * dependency, and each run writes it: recorded, a run of the body for one
 * instance (or for one read) made the entries of all the others outdated. A
 * name that the scope holds and no statement declares (an auto-declared
 * unknown) is not in the result: see `boundDefsOf`.
 */
function declaredLocalsOf(e: Expression, scope: Scope): BoxedValueDefinition[] {
  const out: BoxedValueDefinition[] = [];
  const add = (target: Expression): void => {
    if (isFunction(target, 'Tuple')) target.ops.forEach(add);
    else if (isSymbol(target)) {
      const def = scope.bindings.get(target.symbol);
      if (isValueDef(def)) out.push(def.value);
    }
  };
  if (isFunction(e))
    for (const op of e.ops)
      if (isFunction(op, 'Declare') && op.nops > 0) add(op.op1);
  return out;
}

/**
 * The scope chain an instance's WALK resolves free names through. A scoped
 * instance (`Comprehension`) pushes its own captured `localScope` around
 * every element (`ComprehensionIndexFrame`), so its resolution environment
 * is that chain — stable across callers, blind to ambient shadows. An
 * unscoped instance (`Map` — a canonical `Map` carries no scope of its own)
 * resolves through whatever chain is current at walk time, i.e. the ambient
 * one, signalled here by `undefined`.
 */
function depResolutionScope(expr: Expression): Scope | undefined {
  return isFunction(expr) && expr.isScoped ? expr.localScope : undefined;
}

/** The binding `scope`'s chain — or, when `scope` is `undefined`, the
 * engine's CURRENT chain — resolves `name` to; the same resolution
 * `_getSymbolValue` performs for a non-constant symbol's value. Inline
 * chain walk (importing `lookup` from `function-utils` would cycle). */
function resolveDepBinding(
  ce: IComputeEngine,
  scope: Scope | undefined,
  name: string,
  own?: BoxedValueDefinition
): BoxedDefinition | undefined {
  // A SYMBOL occurrence's value dependency resolves the way the evaluator
  // reads that occurrence's value (see `ElementMemoDep.resolved`); an
  // application head — a walked user-lambda operator, or a value-bound
  // head — is looked up by name, as applications are.
  if (own !== undefined)
    return bindingInContext(ce, name, own, scope ?? ce.context?.lexicalScope);
  let s: Scope | undefined = scope ?? ce.context?.lexicalScope;
  while (s) {
    const def = s.bindings.get(name);
    if (def) return def;
    s = s.parent ?? undefined;
  }
  return undefined;
}

/**
 * Snapshot the instance's dependencies: one entry per distinct value
 * definition (version-tracked via `_writeVersion`), plus one per walked
 * user-lambda operator head. Operator entries exist because the world axis
 * covers only SAME-KIND operator redefinitions — an operator→scalar kind
 * swap emits the zero-mask `redefine {callableAfter: false}` and advances
 * no version at all, so it is caught by re-resolving the name and comparing
 * the inner operator-definition identity instead (see
 * `ElementMemoDep.resolvedOperator`).
 *
 * Returns `undefined` when the instance is ineligible for memoization: a
 * symbol occurrence with no binding at all resolves dynamically through the
 * ambient context at walk time, which a per-instance cache cannot track.
 */
function snapshotDeps(
  expr: Expression,
  rawOperands = false,
  bindingSites = false,
  dictionaryValues = rawOperands,
  rawStatements = rawOperands,
  formulaOnly = false
): ElementMemoDep[] | undefined {
  const deps = snapshotDepsUnderChain(
    expr,
    rawOperands,
    bindingSites,
    dictionaryValues,
    rawStatements,
    formulaOnly
  );
  // A definition whose value an activation holds has a value for each
  // evaluation of its node: the record read now is a dependency too.
  const from = expr.engine.context?.lexicalScope;
  if (deps !== undefined)
    for (const d of deps) {
      if (d.valueDef === undefined) continue;
      if (isActivatedDefinition(d.valueDef))
        d.record = activationRecordOf(d.valueDef, from);
      if (valueIsHidden(d.valueDef)) d.hidden = true;
    }
  return deps;
}

/**
 * `rawOperands`: whether a DIRECT operand of `expr` that is a raw symbol —
 * a callback written as a bare name, `Filter(xs, isEven)` — is recorded as a
 * dependency on what the name resolves to, instead of making the instance
 * ineligible. Only the element memo asks for it: the instance it snapshots
 * is the lazy collection itself, whose walk resolves such an operand by name
 * through the scope chain at each application. The other memos that share
 * this snapshot keep the ineligibility. For a sequence's terms, a
 * function's applications and a symbol's stored value, the snapshotted
 * expression is not a lazy instance, and a raw symbol in it is not resolved
 * by a walk: when every snapshot resolved raw operands, the term memo of a
 * sequence served an outdated term. The collection-facet memo
 * (`BoxedFunction._memoizedFacet`) does snapshot the lazy instance itself,
 * and could opt in on the same terms; it stays conservative on purpose: its
 * reads of such an instance go through `each()`, which the element memo
 * already serves, so the facet of a named-callback instance costs one
 * served walk, and the opt-in is kept to the one memo that was measured.
 *
 * `dictionaryValues`: whether the values of a dictionary in `expr` are
 * walked for their dependencies, instead of making the instance ineligible.
 * The stored-value memo of a symbol asks for it (`snapshotMemoDeps()`), and
 * so does the element memo: `let y = v` in the body of a callback is
 * `Declare(y, {value: v})`, so without it the elements of a `Map` whose
 * function has a local are computed again at each read.
 *
 * `rawStatements`: whether three forms that keep their names raw are read,
 * instead of making the instance ineligible: the targets of a destructuring
 * (`isBlockLocalName`), the cases of a `Match` (`visitMatchCase`), and the
 * names of an operand that an operator holds as written, such as the `x` of
 * `PolynomialDegree(x^n, x)` (`visitRawTreeName`). The
 * element memo asks for it, and the stored-value memo does for a lazy
 * collection: without it, each read of a variable that holds a `Map` made a
 * new instance of the `Map`, whose element memo is empty.
 */
function snapshotDepsUnderChain(
  expr: Expression,
  rawOperands: boolean,
  bindingSites: boolean,
  dictionaryValues: boolean,
  rawStatements: boolean,
  formulaOnly: boolean
): ElementMemoDep[] | undefined {
  const ce = expr.engine;
  const depScope = depResolutionScope(expr);
  /** The bindings of the nodes the walk is currently inside (see
   * `boundDefsOf`): a parameter site of an enclosing literal, or an
   * enclosing binder's index. Entered and left with the node in `visit`. */
  let excluded = new Set<BoxedValueDefinition>();
  /** What the walk does with a dictionary it is inside (see the dictionary
   * step of `visit`). An expression that is defined independently is
   * walked with the rule of the caller again, except the function literal
   * of a constructor function, whose dictionary is always walked. */
  type DictionaryWalk = 'refuse' | 'pure' | 'walk';
  const callerDictionaryWalk: DictionaryWalk = dictionaryValues
    ? 'pure'
    : 'refuse';
  let dictionaryWalk: DictionaryWalk = callerDictionaryWalk;
  /** Walk an independently defined expression — a stored value, a user
   * operator's lambda body, a sequence handler's registered read — with NO
   * positional exclusion inherited from the occurrence that reached it: the
   * bindings of the literals and binders around that occurrence in the
   * instance tree do not enclose the expression, which is evaluated in its
   * own environment, so a binding of theirs occurring in it is a dependency
   * there. The expression's own literals and binders exclude their bindings
   * as usual, while the walk is inside them. */
  const visitAcrossDefinitionBoundary = (
    e: Expression,
    skipNames?: ReadonlySet<string>,
    dictionaries: DictionaryWalk = callerDictionaryWalk
  ): void => {
    const saved = excluded;
    const savedDictionaryWalk = dictionaryWalk;
    const savedBlockScopes = blockScopes;
    const savedHomeScope = homeScope;
    const savedInWriter = inWriter;
    excluded = new Set();
    dictionaryWalk = dictionaries;
    blockScopes = [];
    homeScope = undefined;
    inWriter = false;
    try {
      visit(e, skipNames);
    } finally {
      excluded = saved;
      dictionaryWalk = savedDictionaryWalk;
      blockScopes = savedBlockScopes;
      homeScope = savedHomeScope;
      inWriter = savedInWriter;
    }
  };

  const seen = new Set<BoxedValueDefinition>();
  /** User-defined operator heads whose lambda body was already walked —
   * terminates self- and mutually-recursive function definitions. */
  const seenOperators = new Set<object>();
  /** NAMES for which an operator dependency entry was already recorded.
   * Recording is deduplicated per NAME, not per operator object: two names
   * can be bound to the same operator definition, and rebinding whichever
   * name happened to be encountered second must still invalidate — the
   * `seenOperators` dedup above is about traversal cost only. */
  const seenOperatorNames = new Set<string>();
  const seenFreeNames = new Set<string>();
  /** The names of the free call heads already recorded, by home scope: two
   * calls of one name boxed in two scopes read two bindings. */
  const seenFreeHeads = new Map<object, Set<string>>();
  /** True the first time the dependency of `name` read through
   * `occurrence` is met: by name, or by name and home scope for a free call
   * head (`isFreeCallHead()`). */
  const firstSeen = (
    occurrence: Expression,
    name: string,
    byName: Set<string>
  ): boolean => {
    let seen = byName;
    if (isFreeCallHead(occurrence)) {
      const home = (occurrence as { _freeHeadScope?: object })._freeHeadScope!;
      seen = seenFreeHeads.get(home) ?? new Set();
      seenFreeHeads.set(home, seen);
    }
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  };
  /** The `subscriptEvaluate` handlers whose registered reads were already
   * walked — terminates a sequence whose recurrence reads the sequence, or
   * two sequences that read each other. */
  const seenHandlers = new Set<object>();
  const deps: ElementMemoDep[] = [];
  let eligible = true;

  /** The variables already recorded by `visitBindingSite`. */
  const seenSites = new Set<BoxedValueDefinition>();
  /** With `bindingSites`, record what the name of the bound variable
   * `occurrence` resolves to from the current scope (see
   * `ElementMemoDep.site`). When the name resolves to another binding that
   * holds a value, a read of the variable by name sees that value, and no
   * stamp of this snapshot follows it: the instance is ineligible. A
   * valueless other binding is recorded with its write version, since an
   * assignment to it gives the read a value. */
  const visitBindingSite = (occurrence: Expression): void => {
    if (!bindingSites || !isSymbol(occurrence)) return;
    const own = occurrence.valueDefinition;
    if (own === undefined) {
      eligible = false;
      return;
    }
    if (seenSites.has(own)) return;
    seenSites.add(own);
    const name = occurrence.symbol;
    const resolved = resolveDepBinding(ce, undefined, name, own);
    const other =
      isValueDef(resolved) && resolved.value !== own
        ? resolved.value
        : undefined;
    if (other !== undefined && other.value !== undefined) {
      if (DEBUG_DEPS)
        console.log(`[deps] ineligible: bound '${name}' reads a value`);
      eligible = false;
      return;
    }
    deps.push({
      occurrence,
      name,
      site: own,
      siteVersion: own._writeVersion,
      resolved,
      ...(other !== undefined
        ? { valueDef: other, version: other._writeVersion }
        : {}),
    });
  };

  /** Walk a USER-DEFINED operator's lambda body for transitive
   * dependencies, recording the operator itself as a dependency (shared by
   * the applied-head branch of `visit` and the forward-reference heal;
   * `recordDep: false` when the caller records its own entry for this
   * occurrence). The dep entry is what catches an operator→scalar KIND
   * SWAP: `redefine {callableAfter: false}` is a zero-mask event — it
   * advances NEITHER `worldVersion` nor any tracked `_writeVersion` — so
   * "redefinition always bumps the world axis" holds only for same-kind
   * redefinitions, and without the entry a memo kept serving a walked
   * lambda after `assign('f', 5)` replaced it with a scalar. Validation
   * re-resolves the name and compares the INNER operator identity (see
   * `ElementMemoDep.resolvedOperator`).
   * The body's free names are resolved against the INSTANCE's chain, like
   * every other occurrence: a call of a function value runs on the chain of
   * its activation, so that is the chain the walk actually reads —
   * see the resolution note on `visitValueDef`. */
  /** True when `opDef` is the operator of the binding of `name` in the
   * system scope, where the library is installed: a program cannot make it a
   * value, and the world axis follows its redefinition. */
  const isSystemOperator = (name: string, opDef: object): boolean => {
    const system = ce._evalContextStack[0]?.lexicalScope.bindings.get(name);
    return isOperatorDef(system) && system.operator === opDef;
  };
  const visitLambdaBody = (
    occurrence: Expression,
    name: string,
    opDef: NonNullable<Expression['operatorDefinition']>,
    recordDep: boolean
  ): void => {
    const lambda = opDef.lambda;
    // The constructor function of a nominal type has no lambda: its
    // `evaluate` handler applies a function literal that the definition
    // holds. The body of that literal reads what the body of a lambda
    // reads, so it is recorded and walked as one: `[scaled(3)]`, with
    // `function scaled(n) -> scaled { {x -> n * q} }`, depends on `q`.
    const constructorLiteral =
      lambda === undefined ? constructorFunctionLiteral(opDef) : undefined;
    // A function with `hold` parameters or with several clauses has no lambda
    // either: its definition holds the function literal of each clause.
    const literals =
      lambda !== undefined
        ? []
        : constructorLiteral !== undefined
          ? [constructorLiteral]
          : clauseLiterals(opDef);
    // A snapshot for a type read records every operator the instance
    // applies, with or without a lambda, with its write version (see
    // `ElementMemoDep.operatorVersion`). A value memo records the operators
    // with a lambda or a constructor literal, and the other operators that
    // are not the binding of the system scope: a host operator that
    // `ce.declare()` made can become a value (`g = 7`) with no move of the
    // world axis.
    if (
      lambda === undefined &&
      literals.length === 0 &&
      !bindingSites &&
      isSystemOperator(name, opDef)
    )
      return;
    if (recordDep && firstSeen(occurrence, name, seenOperatorNames)) {
      deps.push({
        occurrence,
        name,
        resolved: isFreeCallHead(occurrence)
          ? freeBinding(occurrence)
          : resolveDepBinding(ce, depScope, name),
        resolvedOperator: opDef,
        ...(bindingSites ? { operatorVersion: opDef._writeVersion } : {}),
      });
    }
    if (lambda === undefined && literals.length === 0) return;
    if (seenOperators.has(opDef)) return;
    seenOperators.add(opDef);
    if (lambda === undefined) {
      // The literal is walked whole, as a stored function value is: `visit`
      // excludes its parameters while the walk is inside it. The body of a
      // record constructor is a dictionary, and its values are walked
      // whatever the caller asked: a refusal would make every instance that
      // calls such a constructor ineligible.
      for (const literal of literals)
        visitAcrossDefinitionBoundary(literal, undefined, 'walk');
      return;
    }
    // A nested literal inside this body excludes its own parameters while
    // the walk is inside it (`visit`), so a helper that builds its own lazy
    // collection is not disqualified by the valueless gate seeing an inner
    // literal's parameter binding.
    // DEFINITION BOUNDARY (see the stored-value branch): the skip set
    // is built FRESH from this lambda's OWN parameters — never seeded
    // from the caller's, whose spellings mean something else in this
    // definition's environment.
    const bodySkip = new Set<string>();
    for (const p of lambda.parameters) bodySkip.add(p.name);
    visitAcrossDefinitionBoundary(lambda.body, bodySkip);
  };

  /** Record a value-definition dependency reached through `occurrence`
   * (a symbol operand, or an application whose head is value-bound). */
  const visitValueDef = (
    occurrence: Expression,
    valueDef: BoxedValueDefinition,
    /** `valueDef` is the binding the walk chain resolves the occurrence's
     * name to, not the occurrence's own (see `ElementMemoDep.shadow`). */
    viaChain = false
  ): void => {
    const name = isSymbol(occurrence) ? occurrence.symbol : occurrence.operator;
    // A valueless, non-constant binding needs the resolution chain's
    // testimony before it is trackable. Resolution here is deliberately the
    // INSTANCE's chain even for an occurrence deep inside a walked lambda
    // body: a call of a function value runs on the chain of its
    // activation, so a body's free names resolve through the chain current
    // at WALK time, not
    // through the canonicalization-time body scope — a dependency recorded
    // against the body's own chain would keep validating while an ambient
    // `assign` changed what the walk computes (measured: the Map
    // auto-compile re-enable test served a stale symbolic drain). Three
    // cases:
    if (valueDef.value === undefined && !valueDef.isConstant) {
      const resolved = resolveDepBinding(
        ce,
        depScope,
        name,
        isSymbol(occurrence) ? valueDef : undefined
      );
      // (1) FORWARD-REFERENCE HEAL: the occurrence pinned a valueless
      // auto-declared value binding (the name was used before it was
      // defined — `R := M ↦ R_xz(…)` parsed before `assign('R_xz', …)`),
      // and the chain now resolves the name to an OPERATOR definition. The
      // walk reads the name BY CHAIN, so the operator definition is the
      // real dependency, and it is trackable: a same-kind redefinition
      // bumps `worldVersion`, a kind swap or rebinding changes the inner
      // identity recorded in `resolvedOperator`, and the pinned valueless
      // binding is never written through (writes go by name to the chain
      // target). Its lambda body carries transitive symbol dependencies
      // exactly like an applied user-operator head, so walk it.
      if (isOperatorDef(resolved)) {
        seen.add(valueDef);
        // This entry carries the name's resolution, so the per-name
        // operator-dep dedup in `visitLambdaBody` must not add another.
        seenOperatorNames.add(name);
        deps.push({
          occurrence,
          name,
          valueDef,
          version: valueDef._writeVersion,
          resolved,
          resolvedOperator: resolved.operator,
          ...(bindingSites
            ? { operatorVersion: resolved.operator._writeVersion }
            : {}),
        });
        visitLambdaBody(occurrence, name, resolved.operator, false);
        return;
      }
      // (2) The chain resolves the name to NOTHING — an auto-declared free
      // of a lambda body (`R_xz`'s `c`), or any symbol used before any
      // reachable declaration. Trackable with `resolved: undefined`: the
      // walk currently reads the name as unbound, and the one event that
      // changes that — a binding for the name becoming reachable
      // (`assign`/`declare` at any level of the chain) — flips the
      // re-resolution from `undefined` to that binding and invalidates.
      // (This replaces the blanket ineligibility that made every
      // lambda-body free permanently uncacheable.)
      if (resolved === undefined) {
        seen.add(valueDef);
        deps.push({
          occurrence,
          name,
          valueDef,
          version: valueDef._writeVersion,
          resolved: undefined,
        });
        return;
      }
      // (3) The chain resolves to a DIFFERENT value binding than the pinned
      // one: `assign` would write the chain target while the occurrence keeps
      // reading its pinned def (or vice versa — which one the walk consults
      // depends on constness and route), so neither version stream alone is
      // trustworthy.
      //
      // That is an argument for tracking BOTH, not for giving up: a write to
      // either binding must invalidate, and recording two deps says exactly
      // that. Over-invalidation is safe here (it costs a refill), whereas
      // declaring the instance ineligible costs the memo entirely — measured
      // at 47,439 declines on ONE canonicalization of Tycho's item-186
      // witness, all of them this branch on a single lambda-body free, each
      // one re-running `scanIndependentClauses` and re-constructing broadcast
      // lambdas (Tycho item 186; the 182 storm's shape through the element
      // memo).
      //
      // Only when the chain target is itself a VALUE binding: its inner
      // definition carries the `_writeVersion` that makes the second stream
      // checkable. A chain target that is not a value binding leaves nothing
      // to compare, so that stays ineligible.
      if (isValueDef(resolved) && resolved.value !== valueDef) {
        seen.add(valueDef);
        // Stream 1 — the occurrence's PINNED binding.
        deps.push({
          occurrence,
          name,
          valueDef,
          version: valueDef._writeVersion,
          resolved,
        });
        // Stream 2 — the binding the chain actually resolves the name to.
        if (!seen.has(resolved.value))
          visitValueDef(occurrence, resolved.value, true);
        return;
      }
      if (!isValueDef(resolved)) {
        if (DEBUG_DEPS)
          console.log(
            `[deps] ineligible: valueless '${name}' not chain-resolved`
          );
        eligible = false;
        return;
      }
    }
    seen.add(valueDef);
    const chainResolved = resolveDepBinding(
      ce,
      depScope,
      name,
      isSymbol(occurrence) ? valueDef : undefined
    );
    deps.push({
      occurrence,
      name,
      valueDef,
      version: valueDef._writeVersion,
      resolved: chainResolved,
      ...(viaChain ? { shadow: true as const } : {}),
    });
    // The chain resolves the name to a DIFFERENT value binding than the
    // occurrence's own — a shadowing declaration in the scope the instance
    // is evaluated in. The walk reads that binding, so
    // it is a dependency of its own: its write version, and the free
    // symbols of its stored value.
    if (
      !viaChain &&
      isValueDef(chainResolved) &&
      chainResolved.value !== valueDef &&
      !seen.has(chainResolved.value)
    )
      visitValueDef(occurrence, chainResolved.value, true);
    // TRANSITIVE dependencies: a symbol bound by reference to a stored
    // value (a helper function literal, a bound list) pulls that value's
    // own free symbols into the instance's meaning — `Map(f, xs)` with
    // `f(x) = x + q` depends on `q`, which appears nowhere in the tree.
    // No global counter tracks a reassignment of `q` (a plain value write
    // never bumps `_worldVersion`; the DECLARE path a never-declared `q`
    // takes bumps nothing relevant either), so the value must be walked.
    // The `seen` set terminates self- and mutually-recursive definitions.
    const stored = valueDef.value;
    if (stored !== undefined) {
      // A stored value that is IMPURE to evaluate (`r := Random()`, which
      // draws again at each read of `r`) has a different value at each
      // read. No stamp of the definition can express that (a read writes
      // nothing), so an instance that reads such a symbol is not
      // memoizable: a memoized `f(1)`, with `f(x) := x + r`, would answer a
      // second `f(1)` of the same seeded frame with the first draw, where a
      // second evaluation draws again. A stored function literal is pure to
      // evaluate (applying it is another matter, and the walk of its body
      // below finds what it reads), so a helper function is not affected.
      if (!stored.isPure) {
        if (DEBUG_DEPS)
          console.log(`[deps] ineligible: '${name}' holds an impure value`);
        eligible = false;
        return;
      }
      // DEFINITION BOUNDARY: a stored value is an independently defined
      // expression that resolves names in ITS OWN environment — the
      // caller's parameter names must NOT be inherited, or a helper reading
      // a global that happens to share a caller-parameter's spelling would
      // have that dependency silently dropped (a stale serve under
      // epoch-only validation). The stored literal's own parameters are
      // excluded by `visit` while the walk is inside that literal, so no
      // name skips are needed here.
      visitAcrossDefinitionBoundary(stored, undefined);
    }
  };

  /** `skipNames` are the parameter names of the lambda bodies enclosing this
   * walk position: their occurrences bind to valueless body-scope
   * definitions that the valueless gate must not see. Scoped to the walk —
   * a same-named symbol elsewhere in the instance is still tracked. */
  /** Function nodes already walked, per skip set: a subtree reached through
   * several operands (a value that shares its operands — a user function
   * applied to its own previous result) records the same dependencies each
   * time, so it is walked once per skip set rather than once per path, which
   * is what keeps this walk linear in the number of distinct nodes instead of
   * exponential in the nesting depth. Keyed on the skip set's IDENTITY: one
   * set is carried through a whole lambda body, and `undefined` is the
   * instance's own tree.
   *
   * The value is the set of bindings that were EXCLUDED when the node was
   * walked (see `boundDefsOf`): every dependency of the subtree outside that
   * set is recorded. A second visit under an exclusion set that covers the
   * recorded one has nothing to add and is skipped. A second visit under a
   * smaller set — the same node reached inside a literal that binds `i` and
   * then outside it, where `i` is a dependency — walks the subtree again,
   * and the recorded set shrinks to the intersection, which is the set
   * outside of which every dependency is now recorded. The empty set is
   * shared, not copied: most nodes are walked under no exclusion at all. */
  const visited = new Map<Expression, Map<object, Set<BoxedValueDefinition>>>();
  /** The same record for the nodes walked in the operands of an operator that
   * can write a variable (`inWriter`), where a raw name can make the instance
   * ineligible: a visit outside such an operator does not cover one in it. */
  const visitedInWriter: typeof visited = new Map();
  const NO_SKIP = {};
  const NO_EXCLUSION: Set<BoxedValueDefinition> = new Set();
  /** The local scopes of the `Block` nodes of the current definition that the
   * walk is inside, innermost last (see `isBlockLocalName`). */
  let blockScopes: Scope[] = [];
  /** True while the walk is in the operands of an operator that can write a
   * variable of an enclosing scope (`canWriteVariable()`): a raw name there
   * can be the target of the write. */
  let inWriter = false;
  /** The scope that the walk is in outside every block: the scope of the
   * instance when it has one (a comprehension), and no known scope in the
   * definition of another name. */
  let homeScope: Scope | undefined = depScope;
  /** True when `ops[i]` is an operand of `e` that names something and reads
   * no binding: the target of a `Declare` or an `Assign` that names a local
   * of an enclosing `Block` (operand 0), and the type of such a `Declare`
   * when it is written as a symbol (operand 1, `Declare(c, unknown, v)`).
   * Both are held as raw symbols: the name of the local and the name of a
   * type, not reads. The statement declares or writes the local in the
   * scope of the block, and the canonical occurrences of the local in the
   * block read it, so they are the dependencies (the local itself is
   * tracked through its definition, as any other symbol). Without this
   * test, the raw target made the instance ineligible, and a block with
   * `Declare(c, "unknown", v)`, the form that a block local with a value
   * must have since language 3.4.4, had no memo entry. A target that no
   * enclosing block binds can be a write of an outer variable, and stays
   * ineligible.
   *
   * With `rawStatements`, the target can be a destructuring,
   * `let (a, b) = v`: each name in the `Tuple` must be a local. */
  const isBlockLocalName = (
    e: Expression,
    ops: ReadonlyArray<Expression>,
    i: number
  ): boolean => {
    if (i > 1 || (i === 1 && e.operator !== 'Declare')) return false;
    if (e.operator !== 'Declare' && e.operator !== 'Assign') return false;
    const target = ops[0];
    if (rawStatements && i === 0 && isFunction(target, 'Tuple'))
      return isLocalTuplePattern(target);
    if (
      !isSymbol(target) ||
      target.isCanonical !== false ||
      !blockScopes.some((scope) => scope.bindings.has(target.symbol))
    )
      return false;
    const op = ops[i];
    return isSymbol(op) && op.isCanonical === false;
  };
  /** Whether each leaf of the target `(a, (b, _))` of a destructuring is a
   * local of an enclosing block, or `_`, which binds nothing. */
  const isLocalTuplePattern = (
    target: Expression & { readonly ops: ReadonlyArray<Expression> }
  ): boolean =>
    target.ops.every((op) =>
      isFunction(op, 'Tuple')
        ? isLocalTuplePattern(op)
        : isSymbol(op) &&
          (op.symbol === '_' ||
            blockScopes.some((scope) => scope.bindings.has(op.symbol)))
    );
  /** Walk the `MatchCase` node `e`, whose pattern, guard and body are held as
   * raw trees: `Match` makes the guard and the body canonical each time it
   * runs the case, in the scope of the call, so each symbol and each head of
   * the trees is a name that is resolved then (`visitRawName`). A name that
   * the trees bind themselves (a local, an index) is recorded too, with the
   * binding that it has outside: the snapshot is then outdated more often
   * than it must be, never less. */
  const visitMatchCase = (
    e: Expression & { readonly ops: ReadonlyArray<Expression> },
    skipNames: ReadonlySet<string> | undefined
  ): void => {
    const captures = new Set(matchPatternReferences(e.ops[0]).captures);
    /** `locals`: the names that the raw blocks around `x` declared before it.
     * A write of one of them stays in the case. */
    const walk = (
      x: Expression,
      bound?: ReadonlySet<string>,
      locals?: ReadonlySet<string>
    ): void => {
      if (!eligible) return;
      if (isSymbol(x) && !x.isCanonical) {
        if (!bound?.has(x.symbol)) visitRawTreeName(x, x.symbol, skipNames);
      } else if (isFunction(x) && !x.isCanonical) {
        if (x.operator === 'Assign' && isRawNameIn(x.ops[0], locals)) {
          visitRawName(x, x.operator, skipNames);
          for (const op of x.ops.slice(1)) walk(op, bound, locals);
          return;
        }
        // A head that can write a variable makes an impure instance
        // ineligible here, so its operands need no `inWriter`.
        if (!bound?.has(x.operator)) visitRawTreeName(x, x.operator, skipNames);
        if (x.operator !== 'Block') {
          for (const op of x.ops) walk(op, bound, locals);
          return;
        }
        const inner = new Set(locals);
        for (const op of x.ops) {
          if (!isFunction(op, 'Declare') || op.isCanonical) {
            walk(op, bound, inner);
            continue;
          }
          const target = op.ops[0];
          if (!isSymbol(target)) {
            walk(op, bound, inner);
            continue;
          }
          visitRawName(op, 'Declare', skipNames);
          for (const operand of op.ops.slice(1)) walk(operand, bound, inner);
          inner.add(target.symbol);
        }
      } else visit(x, skipNames);
    };
    // The captures are bound in the guard and the body. A `Pin` in the
    // pattern reads the enclosing scope.
    walk(e.ops[0]);
    for (const op of e.ops.slice(1)) walk(op, captures);
  };
  /** Whether `x` is a raw symbol whose name is in `names`. */
  const isRawNameIn = (
    x: Expression | undefined,
    names: ReadonlySet<string> | undefined
  ): boolean =>
    isSymbol(x) && x.isCanonical === false && names?.has(x.symbol) === true;
  /** Record what the name `name` of a raw tree is bound to when the tree is
   * made canonical: the tree of a `Match` case, or an operand that an
   * operator holds as written (the `x` of `PolynomialDegree(x^n, x)`), which
   * its handler makes canonical when it runs, in the scope of the call.
   * `occurrence` is a raw symbol, or a raw application with this head. A
   * parameter or a local of the enclosing definition is not a dependency:
   * its initial value is walked where it is declared. */
  const visitRawName = (
    occurrence: Expression,
    name: string,
    skipNames: ReadonlySet<string> | undefined
  ): void => {
    if (skipNames?.has(name)) return;
    for (const def of excluded)
      if ((def as { name?: string }).name === name) return;
    if (blockScopes.some((scope) => scope.bindings.has(name))) return;
    // A dependency is validated with the scope chain of the reader, and the
    // call resolves the name from the scope of the definition. The instance
    // is ineligible when the two chains do not give the same binding, or when
    // the scope of the definition is not known.
    const resolved = resolveDepBinding(ce, depScope, name);
    const home = blockScopes.at(-1) ?? homeScope;
    if (
      home === undefined ||
      resolveDepBinding(ce, home, name) !== resolved ||
      // The expressions that such a handler reads are recorded only for a
      // canonical symbol (`visit`).
      (isValueDef(resolved) && resolved.value.subscriptEvaluate !== undefined)
    ) {
      if (DEBUG_DEPS) console.log(`[deps] ineligible: raw name '${name}'`);
      eligible = false;
      return;
    }
    if (resolved === undefined) {
      if (seenFreeNames.has(name)) return;
      seenFreeNames.add(name);
      deps.push({ occurrence, name, resolved: undefined });
    } else if (isOperatorDef(resolved)) {
      if (!seenOperatorNames.has(name)) {
        seenOperatorNames.add(name);
        deps.push({
          occurrence,
          name,
          resolved,
          resolvedOperator: resolved.operator,
        });
      }
      visitLambdaBody(occurrence, name, resolved.operator, false);
    } else if (isValueDef(resolved) && !seen.has(resolved.value))
      visitValueDef(occurrence, resolved.value, true);
  };
  /** Whether an application of the operator `def` can write a variable of an
   * enclosing scope: its effects hold `scope` (`Assign`, `Declare`,
   * `Assume`, a user function that assigns a global), or are not known. */
  const canWriteVariable = (
    def: BoxedOperatorDefinition | undefined
  ): boolean =>
    def?.effects === 'any' || (def?.effects?.includes('scope') ?? false);
  /** `visitRawName` for a name of a raw tree: an operand that an operator
   * holds as written, or a `Match` case.
   *
   * In an impure instance, the tree must not write a variable: the walk
   * finds a write of a variable by the raw name of its target, and the
   * instance is then ineligible. A raw name that is not in the operands of
   * an operator that can write (`inWriter`), and that does not name such an
   * operator, is only read, so the instance keeps its elements: the `x` of
   * `Random() + Integrate(x, Limits(x, 0, 1))`. The effects of the instance
   * do not tell the two apart, because a random draw is an effect too. */
  const visitRawTreeName = (
    occurrence: Expression,
    name: string,
    skipNames: ReadonlySet<string> | undefined
  ): void => {
    if (!expr.isPure) {
      const resolved = resolveDepBinding(ce, depScope, name);
      if (
        inWriter ||
        (isOperatorDef(resolved) && canWriteVariable(resolved.operator))
      ) {
        if (DEBUG_DEPS)
          console.log(`[deps] ineligible: raw '${name}' in a write`);
        eligible = false;
        return;
      }
    }
    visitRawName(occurrence, name, skipNames);
  };
  /** Whether the application `e`, with the operands `ops`, can write a
   * variable that is not a local of an enclosing block. The head of a raw
   * application is the operator that its name resolves to now. */
  const writesOuterVariable = (
    e: Expression,
    ops: ReadonlyArray<Expression>
  ): boolean => {
    let def = e.operatorDefinition;
    if (def === undefined && e.isCanonical === false) {
      const resolved = resolveDepBinding(ce, depScope, e.operator);
      if (isOperatorDef(resolved)) def = resolved.operator;
    }
    return canWriteVariable(def) && !isBlockLocalName(e, ops, 0);
  };
  /** Record the head `name` of a raw application in an operand that an
   * operator holds as written. The handler makes the tree canonical when it
   * runs, so the head is the binding that the name resolves to then.
   *
   * A head that resolves, from the scope of the instance and from the scope
   * of the definition when it is known, to the operator binding of the
   * system scope (a library operator, `Power`) is recorded by its
   * resolution only, with no walk and no purity test: the world axis follows
   * a redefinition of that binding, and a program cannot make it a value,
   * but a host can declare a new binding of the name after the fill
   * (`ce.declare('Sin', …)`, which moves no world axis), and the next call
   * reads that binding (CE-3563). A canonical library head is bound when it
   * is boxed, and is not recorded. Any other head, a host operator that
   * `ce.declare()` made included, can become a value with no move of the
   * world axis, so it is recorded with its body (`visitRawTreeName`). */
  const visitRawHead = (
    occurrence: Expression,
    name: string,
    skipNames: ReadonlySet<string> | undefined
  ): void => {
    const resolved = resolveDepBinding(ce, depScope, name);
    const home = blockScopes.at(-1) ?? homeScope;
    if (
      !isOperatorDef(resolved) ||
      !isSystemOperator(name, resolved.operator) ||
      (home !== undefined && resolveDepBinding(ce, home, name) !== resolved)
    ) {
      visitRawTreeName(occurrence, name, skipNames);
      return;
    }
    if (!seenOperatorNames.has(name)) {
      seenOperatorNames.add(name);
      deps.push({
        occurrence,
        name,
        resolved,
        resolvedOperator: resolved.operator,
      });
    }
  };
  /** The names already recorded by `visitPointVariables`, by scope. */
  const seenPoints = new Map<Scope, Set<string>>();
  /** Record what the variables of the node `e` that its value is a function
   * of (`pointVariableNames()`) are outside the node (see
   * `ElementMemoDep.point`). Must be called before the bindings of `e` are
   * excluded. */
  const visitPointVariables = (
    e: Expression,
    skipNames: ReadonlySet<string> | undefined
  ): void => {
    const home = isFunction(e) ? e.localScope?.parent : undefined;
    if (!home) return;
    for (const name of pointVariableNames(e) ?? []) {
      if (skipNames?.has(name)) continue;
      const seenHere = seenPoints.get(home) ?? new Set();
      if (seenHere.has(name)) continue;
      const def = pointDefinition(home, name);
      const valueDef = def !== undefined && 'value' in def ? def : undefined;
      if (valueDef !== undefined && excluded.has(valueDef)) continue;
      seenPoints.set(home, seenHere.add(name));
      deps.push({
        occurrence: e,
        name,
        resolved: undefined,
        point: { home, def },
        ...(valueDef !== undefined
          ? { valueDef, version: valueDef._writeVersion }
          : {}),
      });
      // As for the stored value of a symbol (`visitValueDef()`).
      const stored = valueDef?.value;
      if (stored === undefined) continue;
      if (!stored.isPure) {
        if (DEBUG_DEPS)
          console.log(`[deps] ineligible: '${name}' holds an impure value`);
        eligible = false;
        return;
      }
      visitAcrossDefinitionBoundary(stored, undefined);
    }
  };
  /** What the purity checks of the dictionary values have read
   * (`isTransitivelyPure()`): a value that several dictionaries hold is
   * checked once. */
  const pureValuesSeen = new Set<unknown>();
  const visit = (e: Expression, skipNames?: ReadonlySet<string>): void => {
    if (!eligible) return;
    // A dictionary of a stored value (`dictionaryValues`) is recorded as a
    // function node is: a dictionary that several values hold is walked
    // once per skip set. The dictionary of a constructor literal is not
    // recorded: its definition is walked once, and a record would let a
    // later visit of the same node skip the purity check of its values.
    if (isFunction(e) || (dictionaryWalk === 'pure' && isDictionary(e))) {
      const skipKey: object = skipNames ?? NO_SKIP;
      const walked = inWriter ? visitedInWriter : visited;
      let under = walked.get(e);
      if (under === undefined) {
        under = new Map();
        walked.set(e, under);
      }
      const walkedUnder = under.get(skipKey);
      if (walkedUnder !== undefined) {
        let covered = true;
        for (const def of walkedUnder)
          if (!excluded.has(def)) {
            covered = false;
            break;
          }
        if (covered) return;
        for (const def of walkedUnder)
          if (!excluded.has(def)) walkedUnder.delete(def);
      } else
        under.set(
          skipKey,
          excluded.size === 0 ? NO_EXCLUSION : new Set(excluded)
        );
    }
    if (isSymbol(e)) {
      if (skipNames?.has(e.symbol)) {
        visitBindingSite(e);
        return;
      }
      const valueDef = e.valueDefinition;
      if (valueDef !== undefined) {
        if (excluded.has(valueDef)) {
          visitBindingSite(e);
          return;
        }
        if (seen.has(valueDef)) return;
        visitValueDef(e, valueDef);
        // A symbol with a `subscriptEvaluate` handler, such as a sequence
        // `B` with `B_n = B_{n−1} + x`: `B_k` evaluates the expressions that
        // the handler registered (its recurrence, base values and
        // constraints), and the symbols that they read (`x`) are not in the
        // instance. Walk them as a stored value is walked: each is an
        // independent definition, so no parameter name of the caller is
        // skipped. A handler that registered nothing adds no dependency.
        const handler = valueDef.subscriptEvaluate;
        if (handler !== undefined && !seenHandlers.has(handler)) {
          seenHandlers.add(handler);
          for (const read of subscriptEvaluateReads(handler) ?? []) {
            if (read === undefined || read === null) continue;
            visitAcrossDefinitionBoundary(read, undefined);
          }
        }
      } else if (e.operatorDefinition !== undefined) {
        visitLambdaBody(e, e.symbol, e.operatorDefinition, true);
      } else if (
        rawStatements &&
        e.isCanonical === false &&
        !(rawOperands && isFunction(expr) && expr.ops.includes(e))
      ) {
        // A raw symbol in an operand that an operator holds as written: the
        // handler of the operator makes it canonical in the scope of the
        // call, as `Match` does with a case (`visitRawName`).
        visitRawTreeName(e, e.symbol, skipNames);
      } else if (e.isCanonical === false || isFreeName(e)) {
        // A free name (`isFreeName()`, `binding-unit.ts`) is canonical with
        // no definition: like a raw name, its current resolution is a
        // dependency.
        // Declared callbacks are canonical and tracked through their binding
        // above. An unresolved raw callback name can acquire a declaration
        // later, so its current resolution is a dependency too. Track a
        // resolved operator and its body, or the variable holding a literal;
        // an unresolved name keeps the instance ineligible for caching.
        // Only direct operands of the element memo use this compatibility
        // path. Without `rawStatements`, raw symbols nested in other
        // expressions stay ineligible.
        const free = isFreeName(e);
        const resolved =
          free || (rawOperands && isFunction(expr) && expr.ops.includes(e))
            ? resolveDepBinding(ce, depScope, e.symbol)
            : undefined;
        if (free && resolved === undefined) {
          // A free name that the chain does not resolve is case (2) of
          // `visitValueDef()`, at any depth: its dependency is the
          // resolution, which a declaration or an assignment changes.
          if (!seenFreeNames.has(e.symbol)) {
            seenFreeNames.add(e.symbol);
            deps.push({ occurrence: e, name: e.symbol, resolved: undefined });
          }
          return;
        }
        if (isOperatorDef(resolved)) {
          const name = e.symbol;
          if (!seenOperatorNames.has(name)) {
            seenOperatorNames.add(name);
            deps.push({
              occurrence: e,
              name,
              resolved,
              resolvedOperator: resolved.operator,
            });
          }
          visitLambdaBody(e, name, resolved.operator, false);
          return;
        }
        if (isValueDef(resolved)) {
          if (!excluded.has(resolved.value) && !seen.has(resolved.value))
            visitValueDef(e, resolved.value, true);
          return;
        }
        if (DEBUG_DEPS)
          console.log(`[deps] ineligible: unbound symbol '${e.symbol}'`);
        eligible = false;
      }
      return;
    }
    // A dictionary is not a function node, so the walk of the operands below
    // does not reach its values. By default (`refuse`) they are not walked:
    // a symbol in one of them would be a dependency that no entry records,
    // so the instance is ineligible.
    //
    // Otherwise each value is walked as an operand is, and these values
    // keep the instance ineligible:
    // - A value that is not canonical. A dictionary is canonical whatever
    //   its values are, and an evaluation binds the names of a raw value in
    //   the scope that is current then, which no dependency records.
    // - With `dictionaryValues` (`pure`), a value that is not transitively
    //   pure. The purity test that the stored-value memo runs on the whole
    //   instance (`isTransitivelyPure()`) does not read the values of a
    //   dictionary. The dictionary of a constructor literal (`walk`) has no
    //   such check, as the body of a lambda has none: the effects of the
    //   call are those of the literal, and each memo reads them on the call.
    if (isDictionary(e)) {
      if (dictionaryWalk === 'refuse') {
        if (DEBUG_DEPS) console.log('[deps] ineligible: dictionary operand');
        eligible = false;
        return;
      }
      for (const value of e.values) {
        if (
          !value.isCanonical ||
          (dictionaryWalk === 'pure' &&
            !isTransitivelyPure(value, pureValuesSeen))
        ) {
          if (DEBUG_DEPS)
            console.log('[deps] ineligible: raw or impure dictionary value');
          eligible = false;
          return;
        }
        visit(value, skipNames);
      }
      return;
    }
    // An OBJECT is mutable and identity-bearing: a memoized element derived
    // from one would be served after a store changed the field it read, and
    // the memo entry would keep the object alive for the engine's lifetime.
    // Neither the epoch key nor the symbol-dependency walk can express "this
    // object at this version", so an object operand is refused outright.
    // A mutable array is refused for the same reasons.
    if (isObjectOrArray(e)) {
      if (DEBUG_DEPS) console.log('[deps] ineligible: object operand');
      eligible = false;
      return;
    }
    if (!isFunction(e)) return;
    if (rawStatements && isLibraryOperator(e, 'MatchCase')) {
      visitMatchCase(e, skipNames);
      return;
    }
    // A raw application in an operand that an operator holds as written:
    // its head is a name that the handler resolves when it makes the tree
    // canonical (`visitRawHead`).
    if (rawStatements && e.isCanonical === false)
      visitRawHead(e, e.operator, skipNames);
    if (!eligible) return;
    if (!(formulaOnly && e === expr)) visitPointVariables(e, skipNames);
    if (!eligible) return;
    // The bindings this node declares — a literal's parameters, a binder's
    // indices — are excluded for the walk of ITS subtree only, and released
    // when the walk leaves it: the same binding outside this node is a
    // dependency (see `boundDefsOf`). A binding an enclosing node already
    // excluded stays excluded after this one is left.
    const entered: BoxedValueDefinition[] = [];
    const outerInWriter = inWriter;
    const blockScope =
      e.operator === 'Block' ? (e.localScope ?? undefined) : undefined;
    if (blockScope !== undefined) blockScopes.push(blockScope);
    const bound = boundDefsOf(e);
    if (rawStatements && blockScope !== undefined)
      bound.push(...declaredLocalsOf(e, blockScope));
    for (const def of bound)
      if (!excluded.has(def)) {
        excluded.add(def);
        entered.push(def);
      }
    try {
      // An application whose HEAD is a symbol bound to a value definition
      // (`Map(f, xs)` applied with `f` a stored literal) reaches that
      // binding through operator position, where no symbol operand appears —
      // track it like a symbol dependency.
      const headDef = e.valueDefinition;
      if (headDef !== undefined && !excluded.has(headDef) && !seen.has(headDef))
        visitValueDef(e, headDef);
      // A USER-DEFINED operator head (`f8(x)` after `ce.assign('f8', x ↦ …)`
      // creates an operator definition): its lambda BODY carries transitive
      // symbol dependencies exactly like a stored value, so walk it (with
      // its parameter names skipped: their occurrences bind to valueless
      // body-scope definitions, which are the walk's own bindings, not
      // dependencies) — and record the operator itself as a dependency,
      // because a same-kind redefinition bumps `_worldVersion` but an
      // operator→scalar KIND SWAP does not (see `visitLambdaBody`).
      // Built-in operators have no lambda: no walk, and an entry only in a
      // snapshot for a type read (`bindingSites`), which tracks the write
      // version of each applied operator's signature.
      const opDef = e.operatorDefinition;
      if (opDef !== undefined) visitLambdaBody(e, e.operator, opDef, true);
      // A free call head (`isFreeCallHead()`): the binding that its name
      // resolves to from its home scope (`freeBinding()`) is a dependency,
      // and the body of the function it resolves to is walked. The current
      // scope plays no part: a shadow there is not what the call reads.
      if (headDef === undefined && opDef === undefined && isFreeCallHead(e)) {
        const name = e.operator;
        const resolved = freeBinding(e);
        if (resolved === undefined) {
          if (firstSeen(e, name, seenFreeNames)) {
            deps.push({ occurrence: e, name, resolved: undefined });
          }
        } else if (isOperatorDef(resolved))
          visitLambdaBody(e, name, resolved.operator, true);
        else if (
          isValueDef(resolved) &&
          !excluded.has(resolved.value) &&
          !seen.has(resolved.value)
        )
          visitValueDef(e, resolved.value, true);
      }
      // A store-backed list (`ce.list()`) holds numbers only: no dependency
      // inside it, and reading its `ops` would box every element. Other
      // written-out data (a list of numbers and failed cells,
      // `_isLiteralData()`) holds no symbol, so no dependency either.
      if (e._numericStore !== undefined || e._isLiteralData()) return;
      // Other data that is its own value (a list of tagged values or of
      // booleans) holds no symbol but `True` and `False`, and its tagged
      // values add only their heads: one node for each distinct name
      // (`_valueDataReads()`) records the same dependencies as every element,
      // in a time that does not grow with the length of the list.
      const reads = e._valueDataReads();
      if (reads !== undefined) {
        for (const read of reads) visit(read, skipNames);
        return;
      }
      const ops = e.ops;
      // The operands of a statement that writes a local of an enclosing
      // block are not in a write of an outer variable.
      if (!inWriter && writesOuterVariable(e, ops)) inWriter = true;
      for (let i = 0; i < ops.length; i++)
        if (!isBlockLocalName(e, ops, i)) visit(ops[i], skipNames);
    } finally {
      inWriter = outerInWriter;
      for (const def of entered) excluded.delete(def);
      if (blockScope !== undefined) blockScopes.pop();
    }
  };
  visit(expr);

  return eligible ? deps : undefined;
}

/**
 * The dependency snapshot of `expr` for a dependency-precise memo, or
 * `undefined` when the instance is ineligible (see `snapshotDeps`). This is
 * the public entry to this module's dependency machinery. The element memo
 * does not call it: it calls `snapshotDeps` directly, with the same rules
 * except one: a direct raw-symbol operand of the instance (a callback named
 * bare) is a dependency for the element memo only (`rawOperands` of
 * `snapshotDepsUnderChain`), so the facet memo of such an instance stays
 * ineligible. The element memo also sets `dictionaryValues` and
 * `rawStatements`, which are options here. The returned value
 * is opaque: hold it and hand it back to `memoDepsStillValid`.
 *
 * `bindingSites`: also record, for each variable bound inside the instance,
 * the binding its name resolves to from the current scope (see
 * `ElementMemoDep.site`) with the write version of the variable's own
 * definition, and each operator the instance applies with the write version
 * of its definition (`ElementMemoDep.operatorVersion`). A memo of the TYPE
 * of the instance needs them; a memo of its value does not.
 *
 * `dictionaryValues`: walk the values of each dictionary in the instance for
 * their dependencies. Without it, an instance that holds a dictionary is
 * ineligible. With it, the instance is still ineligible when a value of a
 * dictionary is not canonical or not transitively pure. The stored-value
 * memo of a symbol asks for it: a variable that holds a record is read at
 * each use of one of its fields.
 *
 * `formulaOnly`: `expr` is a node whose value is a function of its variable
 * (`D(w^2, w)`), and the memo keeps the formula, `2w`, before the value of the
 * variable is put in it: the variable of the node is not a dependency.
 *
 * Many memos call this function: the collection-facet memo, the sequence
 * term memo (`sequence.ts`), the application memo (`function-utils.ts`), the
 * stored-value memo of a symbol (`boxed-symbol.ts`), the type memo of a
 * value definition (`boxed-value-definition.ts`), the derivative memo of a
 * `D` node (`library/calculus.ts`), the `Slice` bounds memo
 * (`library/collections.ts`) and the probe cache of `symbolic/limit.ts`. A
 * change to the eligibility rules here changes all of them: to let one memo
 * store more instances, widen the eligibility in that caller, not here.
 */
export function snapshotMemoDeps(
  expr: Expression,
  options?: {
    bindingSites?: boolean;
    dictionaryValues?: boolean;
    rawStatements?: boolean;
    formulaOnly?: boolean;
  }
): MemoDeps | undefined {
  return snapshotDeps(
    expr,
    false,
    options?.bindingSites === true,
    options?.dictionaryValues === true,
    options?.rawStatements === true,
    options?.formulaOnly === true
  );
}

/** Opaque dependency snapshot — see {@link snapshotMemoDeps}. */
export type MemoDeps = ElementMemoDep[];

/**
 * Are all of `deps` (a snapshot taken by {@link snapshotMemoDeps} on this
 * same `expr`) still current? Checks, per dependency: the occurrence still
 * resolves to the same inner value definition (an `updateDef` swap is an
 * identity change), the definition's `_writeVersion` is unmoved (value
 * writes, INCLUDING ephemeral loop-index writes — this loop is the
 * ephemeral-write detector, do not "optimize" it away behind a
 * `_semanticVersion` fast path), and the instance's resolution chain still
 * resolves the name to the same binding (shadowing declarations bump no
 * counter and touch no tracked definition, but change what a walk computes —
 * see `ElementMemoDep.resolved`), and the value of the definition is hidden now
 * if and only if it was hidden then (`ElementMemoDep.hidden`). Callers must ALSO check their entry's
 * `worldVersion` stamp against `ce._worldVersion`; that axis is not this
 * function's job.
 */
export function memoDepsStillValid(expr: Expression, deps: MemoDeps): boolean {
  return memoDepsStillValidUnderChain(expr, deps);
}

/** Whether the snapshots `a` and `b` were taken while the same dependencies
 * had their value hidden (`ElementMemoDep.hidden`). */
export function sameHiddenDeps(a: MemoDeps, b: MemoDeps): boolean {
  const hiddenIn = (deps: MemoDeps) =>
    new Set(deps.filter((d) => d.hidden).map((d) => d.valueDef));
  const x = hiddenIn(a);
  const y = hiddenIn(b);
  return x.size === y.size && [...x].every((def) => y.has(def));
}

function memoDepsStillValidUnderChain(
  expr: Expression,
  deps: MemoDeps
): boolean {
  const ce = expr.engine;
  const depScope = depResolutionScope(expr);
  const from = ce.context?.lexicalScope;
  for (const d of deps) {
    if (
      d.valueDef !== undefined &&
      valueIsHidden(d.valueDef) !== (d.hidden === true)
    )
      return false;
    if (
      d.valueDef !== undefined &&
      isActivatedDefinition(d.valueDef) &&
      activationRecordOf(d.valueDef, from) !== d.record
    )
      return false;
    if (d.point !== undefined) {
      if (pointDefinition(d.point.home, d.name) !== d.point.def) return false;
      if (d.valueDef !== undefined && d.valueDef._writeVersion !== d.version)
        return false;
      continue;
    }
    if (d.site !== undefined) {
      // A binding-site dependency: the name of the bound variable must
      // resolve from the current scope to the same binding as at fill time,
      // and a valueless other binding it resolved to must be unwritten.
      // The definition of the occurrence itself must be unwritten.
      if (d.site._writeVersion !== d.siteVersion) return false;
      const r = resolveDepBinding(ce, undefined, d.name, d.site);
      if (r !== d.resolved) return false;
      const other = isValueDef(r) && r.value !== d.site ? r.value : undefined;
      if (other !== d.valueDef) return false;
      if (other !== undefined && other._writeVersion !== d.version)
        return false;
      continue;
    }
    if (d.shadow === true && d.valueDef !== undefined) {
      // The binding the chain resolved to must be unwritten, and the chain
      // must still resolve the name to it.
      if (d.valueDef._writeVersion !== d.version) return false;
      const r = resolveDepBinding(
        ce,
        depScope,
        d.name,
        isSymbol(d.occurrence) ? d.occurrence.valueDefinition : undefined
      );
      if (!isValueDef(r) || r.value !== d.valueDef) return false;
      continue;
    }
    // An OPERATOR-ONLY dependency (no `valueDef`) has no pinned value
    // binding to compare or version to read; its validity is the resolution
    // re-check below.
    if (d.valueDef !== undefined) {
      if (d.occurrence.valueDefinition !== d.valueDef) {
        // The pinned binding's inner definition was replaced. When BOTH the
        // fill-time definition and the current one are VALUELESS, this is a
        // re-auto-declare, not a semantic change: a definition holding no
        // value never supplies what a walk reads — the name resolves through
        // the scope chain, which the re-resolution check below validates.
        // Bare-symbol canonicalization performs exactly such a swap on a
        // lambda-body free (`ce.symbol(name)` auto-declares the name and
        // `updateDef` replaces the shared wrapper's inner definition in
        // place), so failing on identity here made every snapshot that
        // walked such a body born-stale: each facet probe recomputed, the
        // recompute re-canonicalized the body and swapped the binding again,
        // and one `ce.parse` built ~460K broadcast lambdas before timing out
        // (ROADMAP.md "Tycho item 186"). Identity — and the `_writeVersion`
        // continuity that hangs off it — is load-bearing only when either
        // side holds a value.
        const cur = d.occurrence.valueDefinition;
        if (
          cur === undefined ||
          cur.value !== undefined ||
          d.valueDef.value !== undefined
        )
          return false;
      } else if (d.valueDef._writeVersion !== d.version) return false;
    }
    // A value dependency re-resolves through the occurrence's CURRENT binding
    // (the inner definition may have been swapped in place since the fill —
    // see above), exactly as the fill did through the one it had then.
    const r = isFreeCallHead(d.occurrence)
      ? freeBinding(d.occurrence)
      : resolveDepBinding(
          ce,
          depScope,
          d.name,
          d.resolvedOperator === undefined &&
            d.valueDef !== undefined &&
            isSymbol(d.occurrence)
            ? (d.occurrence.valueDefinition ?? d.valueDef)
            : undefined
        );
    if (d.resolvedOperator !== undefined) {
      // An operator dependency (a walked user lambda, or a healed forward
      // reference) compares the INNER operator-definition identity: the
      // outer tagged wrapper is mutated in place on redefinition, so its
      // identity proves nothing — an operator→scalar kind swap keeps the
      // wrapper and swaps the inner (and bumps no version axis at all).
      if (!isOperatorDef(r)) return false;
      if (r.operator !== d.resolvedOperator) return false;
      // In a snapshot for a type read, the signature must be unwritten.
      if (
        d.operatorVersion !== undefined &&
        d.resolvedOperator._writeVersion !== d.operatorVersion
      )
        return false;
    } else if (r !== d.resolved) return false;
  }
  return true;
}

/** The still-valid cache for this instance, or `undefined`. Check
 * `complete` before serving a whole-collection read — a partial prefix (from
 * `elementMemoFillTo`, or from an abandoned/overflowed recording walk) covers
 * only `at()`-style reads. */
export function validElementMemo(
  expr: Expression
): { elements: ReadonlyArray<Expression>; complete: boolean } | undefined {
  const entry = validEntryOf(expr);
  if (entry === undefined) return undefined;
  // Serving the entry performs no field reads, so an enclosing cache-backed
  // computation would commit dependency-free and go on serving these elements
  // after a store. Hand the (just validated) stamps outward.
  mergeObjectDeps(entry.objectDeps);
  return entry;
}

/** The still-valid entry for this instance, as `validElementMemo()` gives
 * it, but without handing its object stamps to the enclosing collectors: a
 * caller decides with it to serve a walk, and the walk calls
 * `validElementMemo()` at its first step, where the collectors of the
 * reader are open. */
export function peekElementMemo(
  expr: Expression
): { elements: ReadonlyArray<Expression>; complete: boolean } | undefined {
  return validEntryOf(expr);
}

/**
 * True when no entry is served or stored (see the store sites):
 * - inside a transient precision window (`_withTransientPrecision`, the
 *   window of a `N(x, p)` call), the elements that a read would compute have
 *   more digits than the ones a memo holds, and the ones a read inside the
 *   window would store would be served later at the precision of the engine;
 * - inside a type computation (`staticViewDiverges()`,
 *   `static-typing-view.ts`), a variable and a parameter of a function
 *   literal have no value, so an element computed there is not the element,
 *   and an entry stored there would be served to the evaluation
 *   (`Filter(L, k ↦ k < 3)` walked with `k` unbound).
 */
function memoSuspended(ce: Expression['engine']): boolean {
  return ce._atTransientConfiguration || staticViewDiverges(ce);
}

/** The still-valid cache entry for this instance, or `undefined`. Unlike
 * `validElementMemo`, this does not hand the entry's object dependencies to
 * the enclosing collectors: the caller does that only when it serves an
 * element of the entry. */
function validEntryOf(expr: Expression): ElementMemoCache | undefined {
  const ce = expr.engine;
  if (cacheOff('element')) return undefined;
  if (memoSuspended(ce)) return undefined;
  const entry = elementMemoCaches.get(sampleKey(expr));
  if (!entry) {
    if (CACHE_STATS) recordCache('elementMemo', 'missCold');
    return undefined;
  }
  if (entry.worldVersion !== ce._worldVersion) {
    if (CACHE_STATS) recordCache('elementMemo', 'missEpoch');
    return undefined;
  }
  if (entry.factsHidden !== ce._factsHidden()) {
    if (CACHE_STATS) recordCache('elementMemo', 'missEpoch');
    return undefined;
  }
  if (!memoDepsStillValid(expr, entry.deps)) {
    if (CACHE_STATS) recordCache('elementMemo', 'missDependency');
    return undefined;
  }
  // A store to a mutable object advances neither `_worldVersion` nor any
  // symbol dependency's `_writeVersion`, so an entry whose elements were
  // computed from object fields is validated against its own recorded
  // `(object, version)` stamps.
  if (!objectDepsValid(entry.objectDeps)) {
    if (CACHE_STATS) recordCache('elementMemo', 'missDependency');
    return undefined;
  }
  if (CACHE_STATS) recordCache('elementMemo', 'hit');
  return entry;
}

/**
 * The entry of the snapshot `deps` for the dependency that `d` records in
 * another snapshot of the same instance: the same definition, operator and
 * name, read in the same way. A callback can read a variable both directly and
 * as the variable of a `D` (`w + D(w^2, w)`): these are two entries, and the
 * scope around the `D` (`ElementMemoDep.point`) tells them apart.
 */
function sameDependency(
  deps: ElementMemoDep[],
  d: ElementMemoDep
): ElementMemoDep | undefined {
  return deps.find(
    (x) =>
      x.valueDef === d.valueDef &&
      x.resolvedOperator === d.resolvedOperator &&
      x.name === d.name &&
      x.point?.home === d.point?.home &&
      x.point?.def === d.point?.def
  );
}

/**
 * Did none of `endDeps` move relative to `startDeps`? Requires a start
 * snapshot, the same dependency count, and, for every end dependency, a start
 * entry for the same dependency (`sameDependency()`) with an equal `version`
 * and an identical resolved binding.
 */
function depsUnmoved(
  startDeps: ElementMemoDep[] | undefined,
  endDeps: ElementMemoDep[]
): boolean {
  if (startDeps === undefined) return false;
  if (startDeps.length !== endDeps.length) return false;
  for (const d of endDeps) {
    const s = sameDependency(startDeps, d);
    if (s === undefined) return false;
    if (s.version !== d.version) return false;
    if (s.resolved !== d.resolved) return false;
  }
  return true;
}

/**
 * Commit a recorded walk's buffer, if the walk is certifiable.
 *
 * `suspendedWrite` means the consumer bumped `_semanticVersion` while the
 * generator was suspended between two pulls. That alone does not condemn the
 * buffer: a write to a NON-dependency cannot mix it (a consumer loop that
 * assigns an unrelated accumulator between pulls must not permanently block
 * commits), so we diff the dependency snapshot taken before the walk against
 * the one taken after. A suspended write that DID move a dependency is
 * indistinguishable from a genuinely mixed before/after buffer — decline. A
 * body's own self-writes to a dependency raise no suspended flag and keep
 * committing, preserving the ruled absorb behavior.
 *
 * `suspendedEpochChange` — the consumer changed the world globally
 * (`assume`, a redefinition, a tolerance/precision change) between two pulls.
 * That has NO per-dependency counterpart to diff against, and the entry would
 * be stamped with the POST-change epoch, certifying a mixed buffer as valid
 * under the new world. Unconditionally fatal.
 */
function commitRecordedWalk(
  expr: Expression,
  buffer: Expression[],
  startDeps: ElementMemoDep[] | undefined,
  suspendedWrite: boolean,
  suspendedEpochChange: boolean,
  complete: boolean,
  objectDeps: ObjectDeps | undefined,
  guard: StoreGuard,
  transientPull: boolean
): void {
  // A partial entry with nothing in it would only churn the cache.
  if (!complete && buffer.length === 0) return;
  // The store guard (`store-guard.ts`), begun when the walk started. It
  // refuses: an element computed by host code that no memo
  // may keep a result across (`host-handler-changes.ts`); a read of a
  // sequence term that was stopped while the walk ran, so that an element
  // can hold the declined term, which a later read can give
  // (`sequence-read-stops.ts`); a walk that met an inner collection that it
  // could not walk (a `FlatMap` whose callback returned `Join([x], v)` for a
  // valueless `v`), so that the buffer misses elements
  // (`incomplete-walks.ts`). The consumer runs between two pulls, so an
  // event of the consumer also prevents the commit; that is only a missed
  // store. The other counts are accepted: see `ELEMENT_MEMO_ACCEPTED`.
  if (!guard.movedOnly(...ELEMENT_MEMO_ACCEPTED)) return;
  // An element that IS (or transitively holds) a mutable object is never
  // memoized: the entry would keep it alive for as long as the collection
  // instance lives (ruling B12), and its contents are not part of what the
  // version stamps validate.
  if (buffer.some(containsObject)) return;
  // PARTIAL entries are for PURE instances only. `each()` refuses partials,
  // so a later complete walk of an impure instance re-draws from scratch and
  // replaces the prefix — an `at(1)` read before and after that walk would
  // observe two different draws for the same element of the same instance,
  // breaking one-instance/one-draw-set coherence. A COMPLETE commit of an
  // impure walk is fine: it IS the instance's draw set.
  if (!complete && !expr.isPure) return;
  // The FIRST complete walk of an impure instance is its draw set. A read by
  // position made while a walk of the instance is suspended (the body of a
  // `Map` over `v` reads `v[1]`) makes a complete walk of its own and
  // commits it (`impureElementFromCompleteWalk()`); the first walk, when it
  // ends, does not replace that entry with its own set, so the reads made
  // during the first walk and every later read agree. (The consumer of the
  // first walk saw the elements of its own walk; that is the one read that
  // can differ.) A pure instance has one set of elements, so a replacement
  // changes nothing.
  if (complete && !expr.isPure && validEntryOf(expr)?.complete === true) return;
  if (suspendedEpochChange) return;
  const endDeps = snapshotDeps(expr, true);
  if (endDeps === undefined) return;
  if (suspendedWrite && !depsUnmoved(startDeps, endDeps)) return;
  // Never shrink coverage: a still-valid entry that already covers at least
  // as much (or is complete) outranks a prefix. A complete drain always wins.
  if (!complete) {
    const existing = validElementMemo(expr);
    if (
      existing &&
      (existing.complete || existing.elements.length >= buffer.length)
    )
      return;
  }
  // Elements computed inside a transient precision or angular-unit window
  // are not stored (see `validElementMemo`): a window open at the commit, or
  // one that was open when an element was pulled (`transientPull`). The
  // consumer can open and close a window between two pulls
  // (`_withTransientPrecision()`, `engine-numeric-configuration.ts`), and a
  // window moves no engine version, so the pulls themselves must record it.
  // Without this, a walk started outside a window, pulled inside it and
  // finished outside it stored elements computed at the precision of the
  // window (ROADMAP CE-645). The same holds for a type computation
  // (`memoSuspended()`).
  if (transientPull || memoSuspended(expr.engine)) return;
  elementMemoCaches.set(sampleKey(expr), {
    worldVersion: expr.engine._worldVersion,
    factsHidden: expr.engine._factsHidden(),
    deps: endDeps,
    complete,
    elements: buffer,
    objectDeps,
  });
}

/**
 * Buffer a walk of `iter` and commit it as this instance's element memo.
 *
 * A walk drained to completion without overflowing the cap commits a
 * `complete` entry. An abandoned walk (`Take`, `First`, a consumer `break`, a
 * thrown deadline) or one that overflowed the cap commits its buffer as a
 * `complete: false` PREFIX (Tycho item 127, ask 2): `each()` still re-walks —
 * it serves only complete entries — but `at()` and `elementMemoFillTo` serve
 * any covering prefix, so a budget-bounded sampling walk's work is not lost.
 *
 * The dependency snapshot and the epoch stamp are taken AFTER the drain:
 * bumps caused by the walk itself (parameter activations, a side-effecting
 * body) are absorbed, exactly as in the Comprehension memo. Writes made by
 * the CONSUMER while the generator is suspended are a different matter — see
 * `commitRecordedWalk`; the boundary flag below is what detects them.
 */
/**
 * The counts of the store guard that the element memo accepts. The memo
 * refuses a store only when host code ran, a sequence read was stopped, or a
 * walk missed elements, as it did before the store guard existed. The memo
 * defines a result: one instance of a collection gives one set of random
 * draws, and the host code of its elements that states its purity runs once
 * (`docs/RANDOMNESS-MODEL.md` §6). Refusing a store for one more count would
 * draw again, or call the host code again, on the next read, so narrowing
 * this list is a separate change, with a test that counts the draws and the
 * host calls.
 */
const ELEMENT_MEMO_ACCEPTED = [
  'cycle',
  'reentrantSignature',
  'iterationLimit',
  'lazyValueProvisional',
  'cellProvisional',
] as const;

/** The store guard that a recorded walk asks at its commit, begun when the
 * walk starts (`elementMemoWalkBaseline()`). */
export type ElementMemoWalkBaseline = StoreGuard;

/**
 * Begin the store guard that a recorded walk asks at its commit
 * (`store-guard.ts`). The caller begins it BEFORE it builds the iterator of
 * the walk: building it can evaluate an operand (the iterator of `Join`
 * walks its operands at once, and a finiteness read evaluates an eager
 * source), and host code that runs then is part of the walk
 * (`host-handler-changes.ts`). A generator cannot begin it itself: its body
 * runs at the first `next()`.
 */
export function elementMemoWalkBaseline(): ElementMemoWalkBaseline {
  return beginStoreGuard();
}

/**
 * Record a walk of `iter` (see the comment above `ElementMemoWalkBaseline`).
 *
 * This function is not a generator, so its body runs when the caller calls
 * it, and not at the first `next()`. It samples the dependency snapshot of
 * the instance, the semantic version, the world version and the lexical
 * scope at that time. The caller calls it after it built the iterator and
 * before it returns the stream to the consumer. An iterator that reads its
 * operands when it is built (`Join`, `Filter`) holds the elements of the
 * values it read, so a change made by the consumer between the return of
 * `each()` and the first pull must be compared like a change made between
 * two pulls: a write to a dependency moves it against this snapshot, and a
 * change of the world version or of the scope prevents the commit. Changes
 * made while the iterator was built are the walk's own and are absorbed, the
 * same as changes made inside `next()`.
 *
 * Without `baseline`, the counts are sampled here too.
 */
export function elementMemoRecordingStream(
  expr: Expression,
  iter: Iterator<Expression, undefined>,
  baseline?: ElementMemoWalkBaseline
): Generator<Expression> {
  const ce = expr.engine;
  return recordingStream(expr, iter, baseline ?? elementMemoWalkBaseline(), {
    // Dependencies are static in the tree, so a pre-walk snapshot is valid;
    // it is the baseline the end-of-walk snapshot is diffed against.
    deps: snapshotDeps(expr, true),
    semanticVersion: ce._semanticVersion,
    worldVersion: ce._worldVersion,
    scope: ce.context?.lexicalScope,
    unitWrites: new WalkUnitWrites(ce._boxingState),
  });
}

function* recordingStream(
  expr: Expression,
  iter: Iterator<Expression, undefined>,
  baseline: ElementMemoWalkBaseline,
  boundary: {
    deps: ElementMemoDep[] | undefined;
    semanticVersion: number;
    worldVersion: number;
    scope: unknown;
    unitWrites: WalkUnitWrites;
  }
): Generator<Expression> {
  const ce = expr.engine;
  const unitWrites = boundary.unitWrites;
  const impure = !expr.isPure;
  const startDeps = boundary.deps;
  const buffer: Expression[] = [];
  let overflow = false;
  let suspendedWrite = false;
  let suspendedEpochChange = false;
  /** The consumer changed the ambient scope while the generator was
   * suspended (a scope popped or pushed between two pulls). A scoped
   * instance reads a shadowing declaration of that scope, so the elements
   * pulled before and after the
   * change may come from two environments; such a buffer is never
   * committed. Neither engine version moves for an ordinary scope change.
   *
   * A change that leaves each dependency with its binding and its version is
   * not one: an entry is served in any scope where its dependencies are
   * valid, and the elements of a walk are the same in it. A `for` loop over
   * a view makes the view in one scope and reads it in the scope of the
   * loop. The snapshots are then also compared at the commit, as after a
   * write of the consumer. */
  let suspendedScopeChange = false;
  const noteScopeChange = (): void => {
    if (startDeps !== undefined && memoDepsStillValid(expr, startDeps))
      suspendedWrite = true;
    else suspendedScopeChange = true;
  };
  /** An element was pulled while a transient precision or angular-unit
   * window was open (`_atTransientConfiguration`), or inside a type
   * computation (`memoSuspended()`). The element then has the digits, or the
   * unit, of the window, not of the engine, or was computed with unbound
   * variables, and the buffer is not committed (`commitRecordedWalk`). The
   * test is made before each pull: a window that the element body opens
   * closes before its pull returns, and a window that the consumer opens
   * between two pulls is open when the next pull begins. */
  let transientPull = false;
  let drained = false;
  /** The mutable-object field reads made by the walk itself. A collector is
   * opened around each PULL rather than around the whole generator: the
   * generator suspends at every `yield`, and a collector left open across
   * that boundary would collect the CONSUMER's reads (which belong to the
   * consumer's own cache entry, not to this one) and would be popped out of
   * order by any collector the consumer opens. */
  let objectDeps: ObjectDeps | undefined;
  const pull = (): IteratorResult<Expression, undefined> => {
    beginObjectDeps(unitWrites.owns);
    try {
      return unitWrites.step(() => iter.next());
    } finally {
      const read = endObjectDeps();
      // An element that runs a `Match` case writes the types that the case
      // requires of its names, after it read them. The next walk starts from
      // that state, as the later elements of this one do, so the entry is
      // valid there. The state is recorded at the end of each pull: what the
      // consumer writes between two pulls is not a write of the elements.
      stampObjectDepsAtEnd(read, unitWrites.owns);
      if (impure) stampObjectDepsOutsideOperation(read);
      objectDeps = accumulateObjectDeps(objectDeps, read);
    }
  };
  // The boundary samples live OUTSIDE the try: an abrupt closure (a `break`
  // jumps from the yield straight into the `finally`) skips the loop's
  // post-yield comparison, so the `finally` must re-compare against the last
  // sample or a pull-mutate-break consumer would commit a prefix stamped
  // with the post-mutation state (the second reviewer-round catch).
  // The first sample is the one taken when the stream was created
  // (`elementMemoRecordingStream()`), so the gap between `each()` and the
  // first pull is compared like the gap between two pulls.
  let gen = boundary.semanticVersion;
  let epoch = boundary.worldVersion;
  let ambient: unknown = boundary.scope;
  try {
    if (ce._semanticVersion !== gen) suspendedWrite = true;
    if (ce._worldVersion !== epoch) suspendedEpochChange = true;
    if (ce.context?.lexicalScope !== ambient) noteScopeChange();
    if (memoSuspended(ce)) transientPull = true;
    let result = pull();
    // Bumps INSIDE `next()` are the walk's own and are absorbed; only a bump
    // observed across a yield boundary is the consumer's. Configuration
    // changes (tolerance/precision/angular unit/jit) bump
    // `_semanticVersion` too, so a mid-walk config change also raises
    // these flags.
    gen = ce._semanticVersion;
    epoch = ce._worldVersion;
    ambient = ce.context?.lexicalScope;
    while (!result.done) {
      if (buffer.length < ELEMENT_MEMO_CAP) buffer.push(result.value);
      else overflow = true;
      yield result.value;
      // Resumed: anything that moved while we were suspended was the
      // consumer, not the element body.
      if (ce._semanticVersion !== gen) suspendedWrite = true;
      if (ce._worldVersion !== epoch) suspendedEpochChange = true;
      if (ce.context?.lexicalScope !== ambient) noteScopeChange();
      if (memoSuspended(ce)) transientPull = true;
      result = pull();
      gen = ce._semanticVersion;
      epoch = ce._worldVersion;
      ambient = ce.context?.lexicalScope;
    }
    drained = true;
  } finally {
    // The final boundary: covers the suspended gap between the last yield
    // and this `finally` (abrupt closure), and — conservatively — a bump
    // made by an element evaluation that THREW (a deadline mid-`next()`);
    // declining that prefix loses nothing of value.
    if (ce._semanticVersion !== gen) suspendedWrite = true;
    if (ce._worldVersion !== epoch) suspendedEpochChange = true;
    if (ce.context?.lexicalScope !== ambient) noteScopeChange();
    // Forward early abandonment (`break`, `Take`, `.return()`) to the
    // wrapped iterator so a future handler with cleanup semantics is closed
    // deterministically rather than left suspended until GC.
    if (!drained) iter.return?.();
    // Runs during exception unwinding too (a thrown deadline): the elements
    // produced so far are valid, so they are committed as a prefix. Nothing
    // here returns or throws, so a propagating exception is not swallowed.
    commitRecordedWalk(
      expr,
      buffer,
      startDeps,
      suspendedWrite,
      suspendedEpochChange || suspendedScopeChange,
      drained && !overflow,
      objectDeps,
      baseline,
      transientPull
    );
  }
}

/**
 * Ensure the instance's memo holds at least the first `n` elements (or the
 * whole collection, if shorter) and return the prefix. The fill path for
 * operators with NO random access of their own (`Comprehension`): without a
 * prefix cache, `at(i)` called for i = 1…n costs O(n²) walks (Tycho item
 * 23.1).
 *
 * The stream is not resumable, so extending a valid-but-short prefix
 * restarts from scratch. A fill that stopped exactly at `n` therefore made a
 * SEQUENTIAL scan quadratic all the same: `[l[i] for i = 1…Length(l)]` over a
 * lazy `l` asked for prefixes of length 1, 2, 3, … and each ask re-ran the
 * body from the first element, 1 + 2 + … + n runs in all. A chain of such
 * helpers (a Desmos terrain: `d(s(u(d(s(u(b))))))`, each level four times
 * longer than the one below) paid that at every level — 10, 139 and 2186
 * body runs for lists of 4, 16 and 64 elements, and the four-level document
 * never finished. So the fill is GEOMETRIC: it takes the prefix to at least
 * twice the length it already holds, which makes the refills 1, 2, 4, 8, …
 * and a scan of `n` elements cost fewer than `2n` body runs, while a lone
 * `at(1)` on a long lazy collection still computes one element. A stream
 * shorter than the target simply completes, so nothing past the collection's
 * end is ever asked for.
 *
 * Fills at most `ELEMENT_MEMO_CAP` elements; a caller asking beyond the cap
 * should stream directly instead. The drain is synchronous (no yields), so
 * the suspended-write hazard of the recording stream does not apply; the
 * epoch stamp and dependency snapshot are taken AFTER the fill, absorbing the
 * walk's own bumps. An ineligible instance (see `snapshotDeps`) fills and
 * returns the prefix without committing anything.
 *
 * Coverage never shrinks: the early return above already keeps a valid entry
 * that is complete or at least `n` long, and any entry we do replace was
 * shorter than the elements this fill produces (or was invalid).
 */
export function elementMemoFillTo(
  expr: Expression,
  n: number,
  makeStream: () => Iterator<Expression, undefined>
): ReadonlyArray<Expression> {
  const cached = validElementMemo(expr);
  if (cached && (cached.complete || cached.elements.length >= n))
    return cached.elements;

  const limit = Math.min(
    Math.max(n, 2 * (cached?.elements.length ?? 0)),
    ELEMENT_MEMO_CAP
  );
  const elements: Expression[] = [];
  let complete = false;
  const guard = beginStoreGuard();
  const iter = makeStream();
  // The drain is synchronous and uninterrupted by consumer code, so ONE
  // collector brackets the whole of it: every mutable-object field read below
  // belongs to this entry. It is closed in the `finally` so a throw (a
  // deadline cancellation) discards it along with the uncommitted prefix.
  beginObjectDeps();
  let objectDeps: ObjectDeps | undefined;
  // The incomplete walks recorded before the current pull.
  let walks = 0;
  try {
    while (elements.length < limit) {
      walks = incompleteWalkCount();
      const r = iter.next();
      // The fill reads past `n`. A pull there that missed an element (the
      // guard of a comprehension is not decided for it) says nothing of the
      // `n` elements that the caller asked for.
      if (elements.length >= n && incompleteWalkCount() !== walks) {
        takeBackIncompleteWalks(walks);
        break;
      }
      if (r.done) {
        complete = true;
        break;
      }
      elements.push(r.value);
    }
  } catch (e) {
    // The fill reads past `n`. A walk that gives up there has found the `n`
    // elements that the caller asked for, and they are the answer.
    if (elements.length < n || !isIterationLimitCancellation(e)) throw e;
    takeBackIncompleteWalks(walks);
  } finally {
    objectDeps = endObjectDeps();
    if (!complete) iter.return?.();
  }

  // Same purity gate as `commitRecordedWalk`: a PARTIAL prefix of an impure
  // instance would be replaced by a later re-drawing complete walk, so
  // `at()` reads before and after would disagree — partials are pure-only.
  const deps = complete || expr.isPure ? snapshotDeps(expr, true) : undefined;
  // …and the same payload rule: an element holding a mutable object is never
  // memoized, because the entry would keep that object alive (ruling B12) and
  // its contents are not part of what the version stamps validate.
  // …and a fill that the store guard refuses is not committed
  // (`store-guard.ts`): host code ran, a read of a sequence term was stopped
  // (an element can hold the declined term, which a later read can give),
  // or the fill met an inner collection that it could not walk (it misses
  // elements). The other counts are accepted (`ELEMENT_MEMO_ACCEPTED`).
  if (
    deps !== undefined &&
    !elements.some(containsObject) &&
    guard.movedOnly(...ELEMENT_MEMO_ACCEPTED) &&
    // Elements computed inside a transient precision window or a type
    // computation are not stored (`memoSuspended()`).
    !memoSuspended(expr.engine)
  ) {
    const ce = expr.engine;
    // The types that the fill itself wrote: see `recordingStream`.
    stampObjectDepsAtEnd(objectDeps);
    if (!expr.isPure) stampObjectDepsOutsideOperation(objectDeps);
    elementMemoCaches.set(sampleKey(expr), {
      worldVersion: ce._worldVersion,
      factsHidden: ce._factsHidden(),
      deps,
      complete,
      elements,
      objectDeps,
    });
  }
  return elements;
}

/**
 * Whether the element memo can keep a complete walk of `expr` now: the
 * memo is on (`cacheOff('element')`), no transient precision window is
 * open and no type computation runs (`memoSuspended()`), and the memo can
 * follow every dependency of the instance (the snapshot that
 * `commitRecordedWalk()` takes). A walk can still be refused for its own
 * content (an element that holds a mutable object, a store guard that
 * moved, more than `ELEMENT_MEMO_CAP` elements).
 */
export function elementMemoCanKeep(expr: Expression): boolean {
  if (cacheOff('element') || memoSuspended(expr.engine)) return false;
  return snapshotDeps(expr, true) !== undefined;
}

/**
 * The element memo of the asynchronous walk (ROADMAP CE-111.4, T4,
 * `docs/plans/2026-10-31-ce111-4-async-lazy-iterator.md` section 6).
 *
 * A view whose callback can apply an operator that has only an
 * `evaluateAsync` handler gives an asynchronous walk
 * (`BoxedFunction._eachSteps()`), and its elements on that route can differ
 * from the elements of its synchronous walk (`6` against `AsyncOnly(1)`).
 * So a complete asynchronous walk is kept in a second memo, keyed on the
 * same instance and validated by the same stamps (the world version, the
 * fact-blind side, the dependencies of the instance, the object stamps),
 * and it serves only the next asynchronous walk. The synchronous memo
 * (`elementMemoCaches`) never serves the asynchronous walk, and this memo
 * never serves a synchronous read.
 *
 * Only a complete walk is kept: a partial walk, a walk that was closed, or
 * one that threw (an abort, the deadline) keeps nothing.
 */
const asyncElementMemoCaches = new WeakMap<object, ElementMemoCache>();

/** The asynchronous memo entry of `expr` when it is still valid (the
 * checks of `validEntryOf()`), or `undefined`. The object stamps of the
 * entry are not handed to the enclosing collectors. */
function validAsyncEntryOf(expr: Expression): ElementMemoCache | undefined {
  if (cacheOff('element')) return undefined;
  const ce = expr.engine;
  if (memoSuspended(ce)) return undefined;
  const entry = asyncElementMemoCaches.get(sampleKey(expr));
  if (
    entry === undefined ||
    entry.worldVersion !== ce._worldVersion ||
    entry.factsHidden !== ce._factsHidden() ||
    !memoDepsStillValid(expr, entry.deps) ||
    !objectDepsValid(entry.objectDeps)
  )
    return undefined;
  return entry;
}

/** The elements of the complete asynchronous walk of `expr` that the memo
 * keeps, when the entry is still valid (`validAsyncEntryOf()`), or
 * `undefined`. The object stamps of the entry are handed to the enclosing
 * collectors, as `validElementMemo()` does: call it in the step of the
 * reader that is served, not when its walk is made (an outer view makes
 * the walks of its sources before a collector of its own walk is open). */
export function validAsyncElementMemo(
  expr: Expression
): ReadonlyArray<Expression> | undefined {
  const entry = validAsyncEntryOf(expr);
  if (entry === undefined) return undefined;
  mergeObjectDeps(entry.objectDeps);
  return entry.elements;
}

/** The number of elements of the valid asynchronous memo entry of `expr`
 * (`validAsyncEntryOf()`), or `undefined`. It hands no object stamps to the
 * enclosing collectors: a caller decides with it to serve a walk, and the
 * walk calls `validAsyncElementMemo()` at its first step. */
export function asyncElementMemoCount(expr: Expression): number | undefined {
  return validAsyncEntryOf(expr)?.elements.length;
}

/** The cap of the asynchronous memo (`ELEMENT_MEMO_CAP`), lowered by a test
 * (`_setAsyncElementMemoCapForTest()`). */
let asyncElementMemoCap = ELEMENT_MEMO_CAP;

/** TEST-ONLY: set the number of elements above which the asynchronous memo
 * keeps no walk, or restore `ELEMENT_MEMO_CAP` with `undefined`. */
export function _setAsyncElementMemoCapForTest(cap: number | undefined): void {
  asyncElementMemoCap = cap ?? ELEMENT_MEMO_CAP;
}

/** The number of asynchronous walks that the memo did not keep for a cause
 * that may not hold for the next walk: a change while the walk was
 * suspended (another evaluation can run then), a change of the lexical
 * scope of the reader or of a resolution, a stopped read of a sequence
 * term, a transient precision window or a type computation. A read by
 * position records no refusal when it moved during its walk
 * (`recordRefusedAsyncWalk()`). */
let transientAsyncRefusals = 0;

/** The state that an asynchronous walk samples when it suspends, and
 * compares when it resumes. Another evaluation can run while the walk is
 * suspended (at the `await` of a callback, or of a time slice of its
 * driver), and its changes cannot be told from the walk's own changes. */
interface AcrossSuspension {
  semantic: number;
  world: number;
  /** The write version of the value definition of each dependency of the
   * instance. An ephemeral write (the index of a `Sum`) advances it, and
   * neither the semantic nor the world version. */
  writes: Array<number | undefined>;
  objectReads: number;
  /** The counts of the store guard, among them the count of the uncached
   * host calls (`host-handler-changes.ts`). */
  guard: StoreGuard;
}

function sampleAcrossSuspension(
  ce: IComputeEngine,
  deps: ElementMemoDep[]
): AcrossSuspension {
  return {
    semantic: ce._semanticVersion,
    world: ce._worldVersion,
    writes: deps.map((d) => d.valueDef?._writeVersion),
    objectReads: objectReadCount(),
    guard: beginStoreGuard(),
  };
}

/** Whether a stamp of `sample` moved. `ignoreHost` leaves out the count of
 * the uncached host calls. */
function movedAcrossSuspension(
  ce: IComputeEngine,
  deps: ElementMemoDep[],
  sample: AcrossSuspension,
  ignoreHost = false
): boolean {
  if (
    ce._semanticVersion !== sample.semantic ||
    ce._worldVersion !== sample.world ||
    objectReadCount() !== sample.objectReads ||
    !(ignoreHost
      ? sample.guard.movedOnly(...ELEMENT_MEMO_ACCEPTED, 'host')
      : sample.guard.movedOnly(...ELEMENT_MEMO_ACCEPTED))
  )
    return true;
  for (let i = 0; i < deps.length; i++)
    if (deps[i].valueDef?._writeVersion !== sample.writes[i]) return true;
  return false;
}

/**
 * The asynchronous walk `walk` of `expr`, recorded: when it ends, its
 * elements are kept in the asynchronous memo (`validAsyncElementMemo()`).
 * Returns `walk` itself when the memo cannot follow every dependency of the
 * instance (`snapshotDeps()`). The caller makes it when the instance has
 * the `elementMemo` flag and no valid entry, in the context of the view (the
 * dependencies are resolved there, as at the commit and at a serve), and
 * runs each call of its `next()`, `throw()` and `return()` in that context,
 * as it runs the steps of `walk`. `baseline` is the store guard that the caller began
 * before it made `walk` (`elementMemoWalkBaseline()`).
 *
 * The synchronous memo records a walk with a collector of object reads and
 * a store guard (`recordingStream()`), and treats a change made inside a
 * pull as the walk's own. Neither works across an `await`: a collector or a
 * guard open across a suspension sees the reads and the events of another
 * evaluation, and a write by another evaluation looks like the walk's own.
 * So the collector and the store guard are open around each synchronous
 * step only (from a resumption of the walk to its next `yield`), and the
 * walk samples, when it suspends, the semantic and the world versions, the
 * write version of each dependency, `objectReadCount()` and the counts of
 * the store guard (the count of uncached host calls among them). A walk in
 * which any of these moved while it was suspended is not kept. The `any`
 * version is not sampled: the application of a callback that awaits ends
 * while the walk is suspended, and the pop of its scope advances it. The
 * work that a callback does after its own first `await` runs while the
 * walk is suspended, so a callback that writes a dependency, reads an
 * object field or runs host code that states no purity there also prevents
 * the store: no entry is always safe.
 *
 * An engine that has made a mutable object (`engineHasObjects()`) keeps no
 * asynchronous walk. The suspended part of a callback can read a field of
 * an object that the dependencies of the view do not reach (an object
 * returned by host code that states its purity), or be served by a memo
 * whose object stamps then go to no collector, and such a read is not
 * always seen by the samples above: with `Who` a pure host function that
 * returns the object `p`, `v = Map(u ↦ AsyncPure(u + Who(u).age), [1, 2])`
 * and `w = Map(x ↦ x + AsyncPure(x), v)`, the walk of `w` was kept with no
 * stamp of `p`, and served after a store to `p.age`.
 *
 * The other rules of a commit are those of `commitRecordedWalk()`: no
 * element that holds a mutable object, at most `ELEMENT_MEMO_CAP` elements,
 * no store inside a transient precision window or a type computation
 * (`memoSuspended()`), the lexical scope of the reader unchanged between the
 * steps, each dependency resolved at the end to the binding it resolved to
 * when the walk was made (`sameResolutions()`), and the first complete walk
 * of an impure instance is its draw set (`docs/RANDOMNESS-MODEL.md`, "One
 * instance, one draw set").
 */
export function asyncElementMemoRecordingWalk(
  expr: Expression,
  walk: Iterator<Expression | PromiseLike<unknown>, undefined, unknown>,
  baseline?: ElementMemoWalkBaseline
): Iterator<Expression | PromiseLike<unknown>, undefined, unknown> {
  if (engineHasObjects(expr.engine)) return walk;
  const deps = snapshotDeps(expr, true);
  if (deps === undefined) return walk;
  // Sampled when the walk is made, not at its first step (the body of a
  // generator runs at its first `next()`): the reader can run other steps
  // before its first pull. The counts of the store guard are those of
  // `baseline` when the caller began it before it made `walk`.
  const across = sampleAcrossSuspension(expr.engine, deps);
  if (baseline !== undefined) across.guard = baseline;
  return recordingAsyncWalk(expr, walk, deps, across);
}

/** Whether each dependency of `end` resolves to the binding that the
 * dependency of `start` with the same value definition, operator and name
 * resolved to: a walk whose names resolved to other bindings when it ended
 * (a shadowing declaration, another activation) is not kept. */
function sameResolutions(
  start: ElementMemoDep[],
  end: ElementMemoDep[]
): boolean {
  if (start.length !== end.length) return false;
  for (const d of end) {
    const s = sameDependency(start, d);
    if (s === undefined || s.resolved !== d.resolved) return false;
  }
  return true;
}

function* recordingAsyncWalk(
  expr: Expression,
  walk: Iterator<Expression | PromiseLike<unknown>, undefined, unknown>,
  deps: ElementMemoDep[],
  made: AcrossSuspension
): Generator<Expression | PromiseLike<unknown>, undefined, unknown> {
  const ce = expr.engine;
  const buffer: Expression[] = [];
  let refused = false;
  let ended = false;
  let objectDeps: ObjectDeps | undefined;
  const unitWrites = new WalkUnitWrites(ce._boxingState);
  const impure = !expr.isPure;
  let across = made;
  let scope: unknown;
  let scoped = false;
  // Whether a cause of the refusal may not hold for the next walk
  // (`transientAsyncRefusals`).
  let transient = false;
  // One synchronous step of the walk. It runs from a resumption to the
  // next `yield`, so no collector and no guard stays open across a
  // suspension (rule 9 of the plan).
  const step = (
    fn: () => IteratorResult<Expression | PromiseLike<unknown>, undefined>
  ): IteratorResult<Expression | PromiseLike<unknown>, undefined> => {
    // An uncached host call made while the walk was suspended is counted
    // as the walk's own: a callback runs host code after its first `await`
    // then. Another evaluation can also make it: a read by position then
    // records a refusal that a later dependency change removes.
    if (movedAcrossSuspension(ce, deps, across)) {
      refused = true;
      if (movedAcrossSuspension(ce, deps, across, true)) transient = true;
    }
    if (memoSuspended(ce)) refused = transient = true;
    const current = ce.context?.lexicalScope;
    if (!scoped) {
      scope = current;
      scoped = true;
    } else if (current !== scope) refused = transient = true;
    const guard = beginStoreGuard();
    beginObjectDeps(unitWrites.owns);
    try {
      return unitWrites.step(fn);
    } finally {
      const read = endObjectDeps();
      if (impure) stampObjectDepsOutsideOperation(read);
      objectDeps = accumulateObjectDeps(objectDeps, read);
      if (!guard.movedOnly(...ELEMENT_MEMO_ACCEPTED)) refused = true;
      if (guard.moved('sequenceStop')) transient = true;
      across = sampleAcrossSuspension(ce, deps);
    }
  };
  let r = step(() => walk.next());
  try {
    while (!r.done) {
      const value = r.value;
      if (isThenable(value)) {
        let settled: unknown;
        try {
          settled = yield value;
        } catch (e) {
          if (walk.throw === undefined) throw e;
          r = step(() => walk.throw!(e));
          continue;
        }
        r = step(() => walk.next(settled));
        continue;
      }
      if (!refused) {
        if (buffer.length < asyncElementMemoCap)
          buffer.push(value as Expression);
        else refused = true;
      }
      yield value;
      r = step(() => walk.next());
    }
    ended = true;
  } finally {
    // A walk closed before its end, or one that threw (an abort, the
    // deadline, an error of a callback), keeps nothing.
    if (!ended) walk.return?.(undefined);
  }
  if (memoSuspended(ce) || cacheOff('element')) transient = true;
  const endDeps = snapshotDeps(expr, true);
  if (endDeps === undefined || !sameResolutions(deps, endDeps))
    transient = true;
  if (
    endDeps === undefined ||
    refused ||
    transient ||
    engineHasObjects(ce) ||
    buffer.some(containsObject) ||
    (!expr.isPure && validAsyncEntryOf(expr) !== undefined)
  ) {
    if (transient) transientAsyncRefusals += 1;
    return undefined;
  }
  asyncElementMemoCaches.set(sampleKey(expr), {
    worldVersion: ce._worldVersion,
    factsHidden: ce._factsHidden(),
    deps: endDeps,
    complete: true,
    elements: buffer,
    objectDeps,
  });
  return undefined;
}

/** TEST-ONLY: drop an instance's element memo, so a test of a layer BELOW
 * the memo (e.g. the map-auto-compile cache) can force a re-walk. */
export function _clearElementMemoForTest(expr: Expression): void {
  elementMemoCaches.delete(sampleKey(expr));
}

/**
 * Serve `at(index)` from a covering cached prefix. Returns `undefined` when
 * the cache does not cover the index — including a complete cache asked past
 * its end, where the caller's own `at` handler is the authority on
 * out-of-range behavior.
 */
export function elementMemoAt(
  expr: Expression,
  index: number
): Expression | undefined {
  if (!Number.isInteger(index) || index < 1) return undefined;
  const cached = validEntryOf(expr);
  if (!cached) return undefined;
  const value =
    cached.elements.length >= index
      ? cached.elements[index - 1]
      : cached.cells?.get(index);
  if (value === undefined) return undefined;
  mergeObjectDeps(cached.objectDeps);
  return value;
}

/**
 * Compute `at(index)` of an instance with `compute`, and keep the element
 * in the instance's memo so that the next `at(index)` is served by
 * `elementMemoAt` until a dependency of the instance changes. The memo is
 * validated by the same dependencies as a recorded walk (the free symbols
 * of the instance and, through their values, what those depend on), so a
 * write to a symbol that the element depends on (`ce.assign`) makes the
 * next read compute the element again. The declarations of the parameters
 * of a call do not change these dependencies, so a read made while a
 * callback runs can be served too.
 *
 * For a PURE instance only ONE element is computed: a first `at(n)` is not
 * made into a fill of the first `n` elements.
 *
 * An IMPURE instance (its element function draws a random number, or runs
 * another side effect) is read from one complete walk of its elements, which
 * the memo keeps, when the instance is finite by its form and the memo can
 * keep a walk (`impureElementFromCompleteWalk()`). A cell of an impure
 * instance is never kept: it would be replaced by a later complete walk that
 * draws again, and two reads of the same position would then differ (the
 * rule for partial prefixes in `commitRecordedWalk`). Without the complete
 * walk, each read by position drew again, and `(v[2], v[2], v)` for a random
 * `v` gave three different second elements (CE-1125).
 *
 * The element is not kept when:
 * - the instance is impure and the complete walk is not kept: the instance
 *   is not finite by its form, or has more than `ELEMENT_MEMO_CAP` elements,
 *   or the memo refuses the walk for its content;
 * - the read is in a transient precision window or a type computation
 *   (`memoSuspended()`);
 * - the element is, or holds, a mutable object (the rule of
 *   `commitRecordedWalk`);
 * - a read of a sequence term was stopped, or a walk missed elements, while
 *   the element was computed;
 * - the instance already holds `ELEMENT_MEMO_CAP` cells, so that the cells
 *   of an infinite collection read at many positions stay bounded.
 */
export function elementMemoComputeCell(
  expr: Expression,
  index: number,
  compute: () => Expression | undefined
): Expression | undefined {
  const ce = expr.engine;
  if (!Number.isInteger(index) || index < 1) return compute();
  if (memoSuspended(ce) || cacheOff('element')) return compute();
  if (!expr.isPure) {
    const fromWalk = impureElementFromCompleteWalk(expr, index);
    return fromWalk === null ? compute() : fromWalk;
  }
  const guard = beginStoreGuard();
  let value: Expression | undefined;
  let objectDeps: ObjectDeps | undefined;
  beginObjectDeps();
  try {
    value = compute();
  } finally {
    objectDeps = endObjectDeps();
  }
  if (
    value === undefined ||
    containsObject(value) ||
    // Host code ran, a sequence read was stopped, or a walk missed elements
    // (`store-guard.ts`; the other counts: `ELEMENT_MEMO_ACCEPTED`).
    !guard.movedOnly(...ELEMENT_MEMO_ACCEPTED) ||
    memoSuspended(ce)
  )
    return value;
  // The entry is validated AFTER the computation, so a dependency that the
  // computation itself wrote, or a change of the world version that it
  // caused, replaces the entry instead of adding a cell to it.
  const entry = validEntryOf(expr);
  if (entry !== undefined) {
    // A computation that filled a prefix itself (`Comprehension` reads its
    // elements through `elementMemoFillTo`) needs no cell.
    if (entry.elements.length >= index) return value;
    if ((entry.cells?.size ?? 0) >= ELEMENT_MEMO_CAP) return value;
    entry.cells ??= new Map();
    entry.cells.set(index, value);
    entry.objectDeps = accumulateObjectDeps(entry.objectDeps, objectDeps);
    // The types that the computation itself wrote: see `recordingStream`.
    stampObjectDepsAtEnd(entry.objectDeps);
    return value;
  }
  const deps = snapshotDeps(expr, true);
  if (deps === undefined) return value;
  stampObjectDepsAtEnd(objectDeps);
  elementMemoCaches.set(sampleKey(expr), {
    worldVersion: ce._worldVersion,
    factsHidden: ce._factsHidden(),
    deps,
    complete: false,
    elements: [],
    cells: new Map([[index, value]]),
    objectDeps,
  });
  return value;
}

/**
 * The element at `index` of an impure instance, read from one complete walk
 * of its elements that the memo keeps.
 *
 * One instance of a collection has one set of random draws
 * (`docs/RANDOMNESS-MODEL.md` §6, "One instance, one draw set"): the second
 * element read by position is the second element of the list. The memo
 * keeps a partial walk of a pure instance only, so a read by position of an
 * impure instance could not be served from a prefix: the walk here is
 * complete, with `each()`, which records the walk and commits it as the
 * memo of the instance (`commitRecordedWalk()`), and the element is then
 * read from that memo. Every later read by position, and every later walk,
 * is served from the same elements. A read made while a walk of the same
 * instance is suspended (the body of a `Map` over `v` reads `v[1]`) makes
 * this complete walk too, and the walk that was suspended does not replace
 * it when it ends (`commitRecordedWalk()`), so the later reads agree with
 * this one.
 *
 * Answers `null` when no complete walk is kept, and the caller computes the
 * one element as before (a new draw):
 * - the instance is not finite by its form (a `Map` over an infinite
 *   `Range`), or the memo cannot keep a walk now (`elementMemoCanKeep()`);
 * - the count, when the instance knows it without a walk, is above
 *   `ELEMENT_MEMO_CAP`;
 * - the memo refused the complete walk: the walk has more than
 *   `ELEMENT_MEMO_CAP` elements, or an element holds a mutable object, or
 *   the store guard moved (the element function also runs host code that
 *   states no purity). The refusal is recorded (`refusedCompleteWalks`)
 *   with the stamps of a cache entry, and while the record is valid no walk
 *   is made: a refused walk is not repeated at each read, which would make
 *   a loop over the positions of such an instance quadratic in its length;
 * - the walk stopped at the iteration limit, or a read of a sequence term
 *   was stopped while it ran: these causes do not follow the stamps of a
 *   record (a host can raise the limit, and a stopped read declines its term
 *   for that read only), so no refusal is recorded, and the next read walks
 *   again.
 *
 * Answers `undefined`, with no element computed, for an index past the end
 * of the kept walk: the walk is complete, so there is no such element. That
 * answer depends on the walk too, so it also records the object stamps of
 * the walk.
 */
function impureElementFromCompleteWalk(
  expr: Expression,
  index: number
): Expression | undefined | null {
  const elements = impureCompleteWalk(expr);
  if (elements === null) return null;
  if (index > elements.length) return undefined;
  return elements[index - 1];
}

/**
 * The elements of the complete walk of the impure instance `expr` that the
 * memo keeps, making that walk when the memo holds none, or `null` when no
 * complete walk is kept: the cases and the refusal record of
 * `impureElementFromCompleteWalk()`, which reads its element from these.
 */
export function impureCompleteWalk(
  expr: Expression
): ReadonlyArray<Expression> | null {
  if (expr.isFiniteCollection !== true || !elementMemoCanKeep(expr))
    return null;
  if (refusedWalkIsRecorded(expr)) return null;
  // The store guard of the count read and of the walk (`store-guard.ts`).
  const guard = beginStoreGuard();
  // A count that the instance knows without a walk (a `Map` over a `Range`)
  // saves a walk that the memo would refuse. The count of a `Filter`, or of
  // a comprehension with a random guard, is itself read from a walk of the
  // elements (`comprehensionCount()` in `library/control-structures.ts`)
  // that the memo keeps: the read below is then served from it. When the
  // memo refused that walk because the store guard moved, the walk is not
  // made a second time here: the refusal is recorded at once.
  const count = expr.count;
  if (typeof count === 'bigint') return null;
  if (typeof count === 'number' && count > ELEMENT_MEMO_CAP) return null;
  if (validEntryOf(expr)?.complete !== true) {
    if (!guard.movedOnly(...ELEMENT_MEMO_ACCEPTED, 'sequenceStop'))
      return recordRefusedWalk(expr);
    if (guard.moved('sequenceStop')) return null;
    try {
      let n = 0;
      for (const _ of expr.each()) if (++n > ELEMENT_MEMO_CAP) break;
    } catch (e) {
      if (
        e instanceof CancellationError &&
        e.cause === 'iteration-limit-exceeded'
      )
        return null;
      throw e;
    }
  }
  const kept = validEntryOf(expr);
  if (kept?.complete !== true) {
    // A stopped read of a sequence term is a cause of this read only.
    if (guard.moved('sequenceStop')) return null;
    return recordRefusedWalk(expr);
  }
  mergeObjectDeps(kept.objectDeps);
  return kept.elements;
}

/** Record that the memo refused the complete walk of `expr` that
 * `impureCompleteWalk()` made, validated as a cache entry is
 * (`validEntryOf()`), and answer `null` for that caller. No record is made
 * when the dependencies of the instance cannot be followed: the next read
 * then makes no walk either (`elementMemoCanKeep()`). `records` is
 * `refusedAsyncCompleteWalks` for a walk of the asynchronous route. */
function recordRefusedWalk(
  expr: Expression,
  records: WeakMap<object, RefusedWalk> = refusedCompleteWalks
): null {
  const deps = snapshotDeps(expr, true);
  if (deps === undefined) return null;
  const ce = expr.engine;
  records.set(sampleKey(expr), {
    worldVersion: ce._worldVersion,
    factsHidden: ce._factsHidden(),
    deps,
  });
  return null;
}

/** Whether a valid record says that the memo refused the complete walk of
 * `expr` (`refusedCompleteWalks`). A record that is no longer valid is
 * removed: a dependency of the instance changed, so the next walk can have
 * other content. `records` is `refusedAsyncCompleteWalks` for a walk of the
 * asynchronous route. */
function refusedWalkIsRecorded(
  expr: Expression,
  records: WeakMap<object, RefusedWalk> = refusedCompleteWalks
): boolean {
  const key = sampleKey(expr);
  const record = records.get(key);
  if (record === undefined) return false;
  const ce = expr.engine;
  if (
    record.worldVersion === ce._worldVersion &&
    record.factsHidden === ce._factsHidden() &&
    memoDepsStillValid(expr, record.deps)
  )
    return true;
  records.delete(key);
  return false;
}

/**
 * Whether a read by position of the impure instance `expr` on the
 * asynchronous route can make a complete asynchronous walk that the
 * asynchronous memo keeps (`asyncElementMemoRecordingWalk()`), as
 * `impureElementFromCompleteWalk()` does on the synchronous route: the
 * instance is finite by its form, the memo can keep a walk now
 * (`elementMemoCanKeep()`), the engine has made no mutable object, and no
 * valid record says that the memo refused such a walk
 * (`recordRefusedAsyncWalk()`). Call it in the activation of the view.
 */
export function asyncCompleteWalkCanKeep(expr: Expression): boolean {
  if (expr.isFiniteCollection !== true) return false;
  if (engineHasObjects(expr.engine) || !elementMemoCanKeep(expr)) return false;
  return !refusedWalkIsRecorded(expr, refusedAsyncCompleteWalks);
}

/** The stamps of `expr` before a read by position makes its complete
 * asynchronous walk (`recordRefusedAsyncWalk()`), or `undefined` when its
 * dependencies cannot be followed. Call it in the activation of the view. */
export function asyncRefusalBaseline(
  expr: Expression
): AsyncRefusalBaseline | undefined {
  const deps = snapshotDeps(expr, true);
  if (deps === undefined) return undefined;
  const ce = expr.engine;
  return {
    worldVersion: ce._worldVersion,
    factsHidden: ce._factsHidden(),
    deps,
    transientRefusals: transientAsyncRefusals,
  };
}

/** The stamps that `asyncRefusalBaseline()` takes. */
export type AsyncRefusalBaseline = RefusedWalk & { transientRefusals: number };

/** Record that the asynchronous memo refused the complete walk that a read
 * by position of `expr` made: while the record is valid, the next read by
 * position makes no walk (`asyncCompleteWalkCanKeep()`), so that a loop over
 * the positions of such an instance does not walk it once per position.
 * `baseline` holds the stamps taken before the walk
 * (`asyncRefusalBaseline()`). No refusal is recorded when a stamp moved
 * during the walk (a write to a dependency, a change of the world version),
 * or when a walk was refused for a cause that may not hold for the next
 * walk (`transientAsyncRefusals`; a refused walk of another view counts
 * too, which only makes the next read walk again): the next read then
 * walks again. Call it in the activation of the view. */
export function recordRefusedAsyncWalk(
  expr: Expression,
  baseline: AsyncRefusalBaseline | undefined
): void {
  if (baseline === undefined) return;
  const ce = expr.engine;
  if (
    baseline.transientRefusals !== transientAsyncRefusals ||
    baseline.worldVersion !== ce._worldVersion ||
    baseline.factsHidden !== ce._factsHidden() ||
    !memoDepsStillValid(expr, baseline.deps)
  )
    return;
  refusedAsyncCompleteWalks.set(sampleKey(expr), {
    worldVersion: baseline.worldVersion,
    factsHidden: baseline.factsHidden,
    deps: baseline.deps,
  });
}
