import { typeToIdentityKey } from '../../common/type/serialize.js';
import type {
  BoxedOperatorDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';
import { canonicalFunctionLiteralArguments } from '../function-utils.js';
import { isScratchBinding } from '../scratch-scopes.js';
import { scopeActivationTemplate } from './ambient-chain.js';
import { holdsFunction, isOperatorDef } from './definition-guards.js';
import { beforeDefinitionWrite } from './definition-restore-point.js';
import { isEffectContractError } from './effects-inference.js';
import { errorValue } from './error-value.js';
import {
  dependentLiteral,
  dependentName,
  installRebuiltLiteral,
} from './literal-installation.js';
import {
  hasProvisionalDependents,
  noteResolvedDependent,
  provisionalLiteral,
  registerProvisionalDependents,
  scopeOfBinding,
  setProvisionalLiteral,
  takeProvisionalDependents,
  takeResolvedDependents,
  type ProvisionalDependent,
} from './provisional-application.js';
import { withValueReads } from './literal-reads.js';
import {
  freeBinding,
  isFreeCallHead,
  isFunction,
  isSymbol,
} from './type-guards.js';
import { DependentRebuildError } from './type-compatibility-error.js';

interface RepairWave {
  repairing: Set<ProvisionalDependent>;
  rebuilds: Map<ProvisionalDependent, number>;
  deferred: {
    name: string;
    declaredIn: Scope | undefined;
    boundIn: Scope | undefined;
  }[];
}

// Installing a literal can trigger another repair. Only repairs on the same
// engine share guards, retry counts and the queue drained by the first call.
const activeRepairs = new WeakMap<ComputeEngine, RepairWave>();

/**
 * Make the operator definition `def` give no value: the rebuild of its body,
 * against the new definition of a name that the body reads, gave an invalid
 * body.
 *
 * The definition constructor refuses an invalid body, so `def` keeps its
 * previous literal, and it stays registered, so that a later definition of
 * the name retries it. But the previous literal was made when the name had no
 * definition, and an application of it reads the new definition of the name:
 * with `g(t) := 2a(t)` before `a(x, y) := x + y`, `g(1)` multiplied 2 by the
 * partial application of `a` and gave `2·(y ↦ 1 + y)`. In the other order,
 * the definition of `g` is refused and `g(1)` stays `g(1)`. So the
 * evaluation handlers of `def` are replaced by a handler that gives no value,
 * and an application of `def` stays unevaluated, as in the other order. A
 * later rebuild that succeeds installs a new body with `_update()`, which
 * replaces these handlers.
 *
 * This is an in-place change of a definition, as in `installRebuiltLiteral`:
 * it advances the version of the definition, and it is reported as a repair
 * event, so that a memoized result of an application of `def` is not used.
 */
function holdDependentWithInvalidBody(
  ce: ComputeEngine,
  def: BoxedOperatorDefinition
): void {
  beforeDefinitionWrite(def);
  def._writeVersion += 1;
  def.evaluate = () => undefined;
  def.evaluateAsync = undefined;
  ce._noteStateEvent({
    kind: 'binding-repair',
    ...(isScratchBinding(ce, def) ? { scratch: true } : {}),
  });
}

/** Whether `name`, looked up from `scope`, has an operator definition, or a
 * value definition of a function type or that holds a function. */
function resolvesToFunction(
  ce: ComputeEngine,
  name: string,
  scope: Scope | undefined
): boolean {
  const def = ce._inScope(scope, () => ce.lookupDefinition(name));
  if (def === undefined) return false;
  if (isOperatorDef(def)) return true;
  return def.value.type.matches('function') || holdsFunction(def);
}

/** Whether the scopes `a` and `b` stand for the same lexical level, for the
 * selection of `repairWave()`. Two scope objects do when they are the same
 * object, when they share their map of bindings (the copy of a scope that a
 * capture makes), or when one is a run of the other:
 * the activation that an evaluation pushes in place of the local scope of a
 * scoped node (`scopeActivationTemplate()`). A run has the parent of its
 * template as its parent, not the template, so the parent links alone do not
 * relate a binding in a call frame under a run to a literal that was
 * canonicalized in the template. */
function sameLexicalLevel(a: Scope, b: Scope): boolean {
  if (a === b || a.bindings === b.bindings) return true;
  const ta = scopeActivationTemplate(a);
  const tb = scopeActivationTemplate(b);
  return ta === b || tb === a || (ta !== undefined && ta === tb);
}

/** The scope that holds the definition `def` under `name`, for the repair
 * that follows a rebuild of `def`: that repair re-derives only the
 * definitions that can see `def`. `home` is the scope the literal of `def`
 * was canonicalized in. The binding is in `home` or in a scope above it (a
 * definition is made in the scope of its statement, and its literal is
 * canonicalized there), or else on the chain of the current scope.
 * `undefined` when neither chain holds it: the repair then takes every
 * waiting definition. */
function scopeOfDependent(
  ce: ComputeEngine,
  name: string,
  def: ProvisionalDependent,
  home: Scope | undefined
): Scope | undefined {
  const holds = (binding: { value?: unknown; operator?: unknown }): boolean =>
    binding.value === def || binding.operator === def;
  return (
    scopeOfBinding(home, name, holds) ??
    scopeOfBinding(ce.context?.lexicalScope, name, holds)
  );
}

// If outer reads both middle and base, a change to base may rebuild outer
// before middle. Allow a second pass once middle has its new signature.
// Cycles stay registered for future changes after the second pass.
const MAX_REBUILDS_PER_WAVE = 2;

/** An effects refusal takes precedence: assignment must roll back even
 * when another dependent already reported an invalid body. */
function rememberRebuildError(
  first: { error: unknown } | undefined,
  error: unknown
): { error: unknown } {
  if (
    first === undefined ||
    (isEffectContractError(error) && !isEffectContractError(first.error))
  )
    return { error };
  return first;
}

/**
 * `name` just became callable: re-derive every definition whose body read
 * `name` as a multiplication operand, from the raw operands recorded at
 * canonicalization time.
 *
 * Injected into `boxed-expression/provisional-application.ts` by
 * `init-lazy-refs.ts` — `updateDef` (`boxed-expression/utils.ts`) is the choke
 * point that fires it, and it cannot import this module.
 */
export function repairProvisionalDependents(
  ce: ComputeEngine,
  name: string,
  justInstalled?: ProvisionalDependent,
  declaredIn?: Scope,
  boundIn?: Scope
): void {
  const active = activeRepairs.get(ce);
  if (active !== undefined)
    return repairWave(ce, active, name, justInstalled, declaredIn, boundIn);

  const wave: RepairWave = {
    repairing: new Set(),
    rebuilds: new Map(),
    deferred: [],
  };
  activeRepairs.set(ce, wave);
  let firstError: { error: unknown } | undefined;
  try {
    try {
      repairWave(ce, wave, name, justInstalled, declaredIn, boundIn);
    } catch (error) {
      firstError = { error };
    }

    // Each repair releases its guards before the next batch. All skipped
    // definitions have re-registered, so fire each binding once per batch.
    while (wave.deferred.length > 0) {
      const batch = wave.deferred;
      wave.deferred = [];
      for (const { name, declaredIn, boundIn } of batch) {
        try {
          repairWave(ce, wave, name, undefined, declaredIn, boundIn);
        } catch (error) {
          firstError = rememberRebuildError(firstError, error);
        }
      }
    }
  } finally {
    activeRepairs.delete(ce);
  }
  if (firstError !== undefined) throw firstError.error;
}

function withinScope(home: Scope | undefined, scope: Scope): boolean {
  for (let s: Scope | null | undefined = home; s; s = s.parent)
    if (s === scope) return true;
  return false;
}

function installedProvisional(literal: Expression) {
  return (
    provisionalLiteral(literal) ??
    (isFunction(literal) ? provisionalLiteral(literal.ops[0]) : undefined)
  );
}

/**
 * The binding of `name` in `scope` was removed (`ce.undeclare()`): derive
 * again, from their raw operands, the definitions that a repair re-derived
 * because `name` gained a definition that they read through `scope`.
 *
 * The re-derived literal of such a definition resolved `name` and no longer
 * waits on it, so without this a later declaration of `name` did not derive
 * it again, and it kept the result type of the removed definition:
 * `f := x ↦ g(x) + 1`, then `g` declared `(integer) -> integer`, removed,
 * and declared `(real) -> real`, left `f` with the result `integer` where a
 * fresh engine gives `real` (CE-1247). Derived now, the literal reads `name`
 * as it reads an undeclared name, and waits on it again, as when it was
 * first made.
 *
 * Only a definition whose literal was canonicalized in `scope` or in a scope
 * under it is derived again: for the others `name` resolves as before.
 */
export function rederiveResolvedDependents(
  ce: ComputeEngine,
  name: string,
  scope: Scope
): void {
  const taken = takeResolvedDependents(ce, name, (home) =>
    withinScope(home, scope)
  );
  // Calls to inferred functions can still be waiting on the live
  // definition when it is removed. Include them in the same repair.
  if (taken === undefined && !hasProvisionalDependents(ce, name)) return;
  for (const { def, ops, scope: home, reads, installed } of taken ?? []) {
    // The literal installed on the definition now: mark it as waiting on
    // `name`, with the raw operands it was derived from, so that the repair
    // below takes it and derives it from them. A definition that holds
    // another literal than the one the repair installed was given a new
    // value since (an assignment writes the value of a function-typed value
    // definition in place), and the raw operands are not the operands of
    // that value: it is left as it is.
    const literal = dependentLiteral(def);
    if (literal === undefined || literal !== installed) continue;
    const current = installedProvisional(literal);
    const info = {
      ops,
      heads: new Set([...(current?.heads ?? []), name]),
      ...(current?.follows !== undefined ? { follows: current.follows } : {}),
      scope: home,
      reads,
    };
    setProvisionalLiteral(literal, info);
    if (isFunction(literal) && literal.ops[0] !== undefined)
      setProvisionalLiteral(literal.ops[0], info);
    registerProvisionalDependents(ce, literal, def);
  }
  repairProvisionalDependents(ce, name, undefined, scope);
}

/** Whether a literal canonicalized in `home` can resolve `name` to its binding
 * in `boundIn`: `boundIn` is on the chain of `home`, or a scope of that chain
 * shares the binding (an activation may share a binding with a scope outside
 * its parent chain). A binding in a scope UNDER `home` does not count: the
 * rebuild runs in `home`, so it cannot read that binding, and `name` there can
 * be another function, held by a sealed definition (CE-3694). */
function seesBinding(home: Scope, name: string, boundIn: Scope): boolean {
  const bound = boundIn.bindings.get(name);
  for (let s: Scope | null = home; s; s = s.parent) {
    if (sameLexicalLevel(s, boundIn)) return true;
    const seen = s.bindings.get(name);
    if (seen === undefined || bound === undefined) continue;
    if (seen === bound) return true;
    if (isOperatorDef(seen)) {
      if (isOperatorDef(bound) && seen.operator === bound.operator) return true;
    } else if (!isOperatorDef(bound) && seen.value === bound.value) return true;
  }
  return false;
}

/** What callers can learn from a link with unresolved effects. Without
 * parameters only the result matters. With parameters, keep the actual
 * call for a direct forwarder and decline the comparison for other bodies.
 * A draw or frame read matters even when the effect set says "any". */
function pendingCall(def: ProvisionalDependent) {
  if (
    !('signature' in def) ||
    !def.inferredSignature ||
    def._deriveEffects !== undefined ||
    def.effectsDeclared
  )
    return undefined;
  const t = def.signature.type;
  if (
    typeof t !== 'object' ||
    t.kind !== 'signature' ||
    t.optArgs !== undefined ||
    t.variadicArg !== undefined ||
    t.effects !== 'any' ||
    def.drawsRandom ||
    def.readsRandomFrame
  )
    return undefined;
  if (t.args === undefined) return typeToIdentityKey(t.result);

  const literal = def._lambdaLiteral;
  if (t.result !== 'unknown' || !isFunction(literal, 'Function'))
    return undefined;
  const body = literal.op1;
  if (!isFunction(body, 'Block') || body.ops.length !== 1) return undefined;
  const call = body.op1;
  if (!isFunction(call) || call.ops.length !== t.args.length) return undefined;
  for (const [i, arg] of t.args.entries()) {
    const param = literal.ops[i + 1];
    const operand = call.ops[i];
    if (
      arg.type !== 'unknown' ||
      !isSymbol(param) ||
      param.type.type !== 'unknown' ||
      !isSymbol(operand) ||
      operand.symbol !== param.symbol
    )
      return undefined;
  }
  return call;
}

/** In f(x) = g(x), defining g(x) = h(x) with h still unbound only moves
 * the unresolved call one step down the chain. Both links pass exactly
 * the same arguments through. Signature equality alone would miss the
 * result a caller can derive from a body such as (x, g(x)). */
function unchangedPendingCall(
  before: ReturnType<typeof pendingCall>,
  after: ReturnType<typeof pendingCall>,
  installed: ProvisionalDependent | undefined
): boolean {
  if (typeof before === 'string') return before === after;
  if (
    before === undefined ||
    after === undefined ||
    typeof after === 'string' ||
    installed === undefined ||
    !isFreeCallHead(before) ||
    before.operator !== after.operator ||
    before.ops.length !== after.ops.length ||
    after.operatorDefinition !== installed
  )
    return false;
  const tail = pendingCall(installed);
  return (
    tail !== undefined &&
    typeof tail !== 'string' &&
    isFreeCallHead(tail) &&
    freeBinding(tail) === undefined &&
    tail.ops.length === after.ops.length
  );
}

/** One re-derivation wave. See `repairProvisionalDependents`, which wraps it
 * with the deferred-queue drain. */
function repairWave(
  ce: ComputeEngine,
  wave: RepairWave,
  name: string,
  justInstalled?: ProvisionalDependent,
  declaredIn?: Scope,
  boundIn?: Scope
): void {
  const defs = takeProvisionalDependents(
    ce,
    name,
    declaredIn === undefined && boundIn === undefined
      ? undefined
      : (def) => {
          const home = provisionalLiteral(dependentLiteral(def))?.scope;
          if (home === undefined) return true;
          return declaredIn !== undefined
            ? withinScope(home, declaredIn)
            : seesBinding(home, name, boundIn!);
        }
  );
  if (defs === undefined) return;
  // A rebuild can THROW: the definition constructors validate (a violated
  // effect contract, an invalid body). The queue has already been drained, so
  // an error escaping the loop would lose every dependent not yet processed.
  // Each one is therefore rebuilt in isolation; a failed one keeps its previous
  // definition (`_update()` constructs before it swaps) and is RE-REGISTERED so
  // a later redefinition of `name` retries it; and the first error is rethrown
  // once the loop is done — a contract violation must still surface.
  let firstError: { error: unknown } | undefined;
  // Every definition this wave puts under the `wave.repairing` guard, released
  // together once the wave — INCLUDING the cascade below — is done. See the
  // cascade comment for why the release cannot happen per-definition.
  const guarded: ProvisionalDependent[] = [];
  // The definitions this wave actually re-installed, with the name each is
  // installed under. Collected during the loop and cascaded AFTER it (see
  // below), not fired per-rebuild.
  const cascade: {
    name: string;
    def: ProvisionalDependent;
    home: Scope | undefined;
  }[] = [];
  try {
    for (const def of defs) {
      if (wave.repairing.has(def)) {
        // Mid-repair further up the stack, or held under the guard until its
        // own wave's cascade finishes. Either way it must go BACK into the
        // registry: `takeProvisionalDependents` has already removed it, and
        // since the cascade keeps a definition guarded well after its own
        // rebuild re-registered it, dropping it here would leave it waiting on
        // nothing — permanently unrepairable by a later definition of `name`.
        registerProvisionalDependents(ce, dependentLiteral(def), def);
        // Re-registering alone does not retrigger it, so queue it for the
        // drain the outermost wave runs once the guards are released.
        if (
          (wave.rebuilds.get(def) ?? 0) < MAX_REBUILDS_PER_WAVE &&
          !wave.deferred.some(
            (entry) =>
              entry.name === name &&
              entry.declaredIn === declaredIn &&
              entry.boundIn === boundIn
          )
        )
          wave.deferred.push({ name, declaredIn, boundIn });
        continue;
      }
      // The definition just installed FOR `name` is dropped, not re-derived: it
      // is a recursive body waiting on itself, and re-canonicalizing it against
      // its own fresh definition cannot teach it anything (direct body evidence
      // was already captured in flight). Dropping rather than re-registering is
      // safe: a later redefinition of `name` registers fresh dependents.
      if (def === justInstalled) continue;
      const literal = dependentLiteral(def);
      const info = provisionalLiteral(literal);
      if (info === undefined) continue;
      if (!info.heads.has(name)) {
        if (info.follows?.has(name) !== true) continue;
        // The body read the value of `name` as a product operand
        // (`noteValueProduct()`). Only a function definition of `name`
        // changes that reading: until then, the definition keeps waiting.
        if (!resolvesToFunction(ce, name, info.scope)) {
          registerProvisionalDependents(ce, literal, def);
          continue;
        }
      }
      const { rebuilds } = wave;
      const spent = rebuilds.get(def) ?? 0;
      if (spent >= MAX_REBUILDS_PER_WAVE) {
        // Out of budget for this top-level wave. Back into the registry, so a
        // later definition still retries it.
        registerProvisionalDependents(ce, literal, def);
        continue;
      }
      rebuilds.set(def, spent + 1);
      wave.repairing.add(def);
      guarded.push(def);
      // Assigned in a callback, which the compiler does not follow.
      let rebuilt = undefined as Expression | undefined;
      try {
        // Re-canonicalized in the scope the literal was built in, and with the
        // constants and the variables it read then (`withValueReads()`): its
        // free symbols must resolve as they did, except for the ones that have
        // since become a function.
        const isNowFunction = (n: string): boolean =>
          n === name ||
          ((info.heads.has(n) || info.follows?.has(n) === true) &&
            resolvesToFunction(ce, n, info.scope));
        const installation = withValueReads(
          ce,
          info.scope,
          info.reads,
          isNowFunction,
          () => {
            const literalNow = ce._inScope(info.scope, () =>
              canonicalFunctionLiteralArguments(ce, info.ops)
            );
            rebuilt = literalNow;
            // A value definition gets the rebuilt literal even when it is
            // INVALID: a fresh parse made after `name` was defined produces
            // exactly that invalid application, and fresh-parse parity is the
            // contract. Keeping the stale product instead would silently
            // answer a different question. An operator definition does not:
            // its `_update()` throws for an invalid body, and the `catch`
            // below keeps the previous definition, re-registers it and
            // reports the error.
            if (literalNow === undefined || literalNow === literal)
              return undefined;
            // An operator whose literal was given as MathJSON accepts a body
            // that is invalid when it is bound, and its call gives the error
            // of the body. So does the previous literal, which calls the new
            // function: it stays, and waits for a later definition.
            if (
              !literalNow.isValid &&
              (def as { _writtenLiteral?: Expression })._writtenLiteral !==
                undefined
            ) {
              registerProvisionalDependents(ce, literal, def);
              return undefined;
            }
            const before = pendingCall(def);
            const installed = installRebuiltLiteral(ce, def, literalNow);
            return { before, after: pendingCall(def), installed };
          }
        );
        if (installation !== undefined) {
          const { before, after, installed } = installation;
          // The rebuilt literal is installed in place, without `updateDef`,
          // so this is the repair event for it. It advances the definition
          // version that memoized signatures key on
          // (`declaredResultMemoKey`): a signature derived from the old
          // literal may now be wrong. The `binding-repair` that `updateDef`
          // emits for a FRESH declaration relies on this advance, since it
          // does not advance the version itself. A dependent that is a
          // scratch binding (`scratch-scopes.ts`) is flagged, as in
          // `updateDef`.
          ce._noteStateEvent({
            kind: 'binding-repair',
            ...(isScratchBinding(ce, def) ? { scratch: true } : {}),
          });
          // When the rebuilt literal resolves `name` and no longer waits on
          // it, a removal of the binding of `name` derives it again
          // (`rederiveResolvedDependents()`). The literal is read back from
          // the definition: the install can box it again.
          const waits =
            installed === undefined
              ? undefined
              : installedProvisional(installed);
          // A record of `def` under another name already follows the new
          // literal (`installRebuiltLiteral()`).
          if (
            installed !== undefined &&
            waits?.heads.has(name) !== true &&
            waits?.follows?.has(name) !== true
          )
            noteResolvedDependent(ce, name, def, info, installed);
          // Keep the new body and its registrations even when the
          // callers have nothing new to learn.
          if (unchangedPendingCall(before, after, justInstalled)) continue;
          const installedName = dependentName(def);
          if (installedName !== undefined)
            cascade.push({ name: installedName, def, home: info.scope });
        }
      } catch (error) {
        // When the definition constructor refuses an invalid body, the error
        // carries the first error of the body, which the operator routes
        // give as the value of the statement (`DependentRebuildError`).
        const bodyError =
          rebuilt !== undefined && error instanceof Error
            ? errorValue(rebuilt)
            : undefined;
        const failure =
          bodyError !== undefined && !isEffectContractError(error)
            ? new DependentRebuildError(bodyError, (error as Error).message)
            : error;
        firstError = rememberRebuildError(firstError, failure);
        // The previous body is kept for a later retry, but it must not give
        // a value: a definition made now has the invalid rebuilt body. The
        // test is on the body itself, not on `bodyError`: `errorValue()`
        // does not report an error inside a collection literal, and
        // `(2, a(t, Error("missing")))` is invalid all the same.
        if (rebuilt !== undefined && !rebuilt.isValid && 'signature' in def)
          holdDependentWithInvalidBody(ce, def);
        registerProvisionalDependents(ce, literal, def);
      }
    }

    // A successful rebuild IS that definition's own name gaining a better
    // definition — `middle` now takes a list — but `installRebuiltLiteral`
    // mutates the definition in place (`def._update()` / `def.value = …`) and
    // never passes through `updateDef`, the choke point that fires the repair.
    // So fire it here, or a chain `outer → middle → inner` would leave `outer`
    // stale once `inner` arrives.
    //
    // COLLECT-THEN-FIRE, breadth-wise: the cascade runs after the whole loop
    // above, not inside it. In a diamond — `top` depending on `left` and
    // `right`, both depending on `base` — installing `base` rebuilds `left`
    // and `right` in this wave, and `top` is then rebuilt ONCE, against two
    // already-current forwarders, instead of once per forwarder. Error
    // isolation also stays per level: a cascaded wave that throws does not
    // cost this wave its remaining siblings.
    //
    // Each rebuilt definition is passed as `justInstalled` so it is not
    // re-derived against itself, exactly as on the `updateDef` route.
    for (const entry of cascade) {
      try {
        repairProvisionalDependents(
          ce,
          entry.name,
          entry.def,
          undefined,
          scopeOfDependent(ce, entry.name, entry.def, entry.home)
        );
      } catch (error) {
        firstError = rememberRebuildError(firstError, error);
      }
    }
  } finally {
    // Released only now. A definition must stay guarded through the cascade of
    // its OWN repair wave: that is what cuts a mutual forward reference. With
    // `pa` and `pb` waiting on each other, repairing `pb` cascades to `pa`,
    // whose cascade comes back to `pb` — still in `wave.repairing`, so it is skipped
    // and the recursion bottoms out. Deleting per-definition inside the loop
    // (as this did before the cascade existed) would make that cycle
    // unbounded.
    for (const def of guarded) wave.repairing.delete(def);
  }
  if (firstError !== undefined) throw firstError.error;
}
