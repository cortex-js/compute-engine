import { activeQuotationOperands } from './quotation-operands.js';
import type {
  EffectLabel,
  EffectSet,
  FunctionSignature,
  TupleType,
  Type,
} from '../../common/type/types.js';
import { resultUnderDeclaredParameters } from './declared-parameter-result.js';
import { freeSymbolsFit } from './free-symbol-admission.js';
import { isIndexReadTuple } from './index-read-tuple.js';
import type { BoxedType } from '../../common/type/boxed-type.js';
import { withStaticTypingView } from '../static-typing-view.js';
import {
  broadcastableBaseMatches,
  collectionElementType,
  hasFunctionSignature,
  isWildcardFunctionType,
  resolveTypeAlias,
  signatureArms,
  signatureEffects,
  signatureSlotType,
  stripMissingFromType,
  stripNumericRanges,
  typeContainsMissing,
  unfoldAliasOnDescent,
  type AliasDescent,
} from '../../common/type/utils.js';
import {
  defaultedSlotsAsRequired,
  isSubtype,
  provablyAdmits,
  objectLayoutOfType,
  provablyDisjoint,
  widenAll,
  widen as widenTypes,
} from '../../common/type/subtype.js';
import {
  isRecordOrRecordUnionShapedType,
  isTupleOrTupleUnionShapedType,
} from '../collection-utils.js';
import {
  isAssignedLocal,
  programVariableStatementsOf,
} from './declared-local.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { skippedGenericClause } from '../clause-identity.js';
import { indexedProtocolsWithFunction } from '../protocol-member-index.js';
import { protocolEdges } from '../conformance-store.js';
import { protocolMemberEffects } from './protocol-member-effects-hook.js';
import { callableBindingInContext, readsActivationHalf } from './binders.js';
import { unwrapBroadcastableParams } from './callback-broadcast-admission.js';
import { writtenScopeOf } from './ambient-chain.js';
import { reduceType, typesOverlap } from '../../common/type/reduce.js';
import { parseType } from '../../common/type/parse.js';
import {
  computedEffectsInclude,
  isPureComputedEffects,
  isEffectSubset,
  isPureEffectSet,
  effectSetToString,
  hasDeclaredEffectLabel,
  isCoFiniteEffects,
  normalizeEffectSet,
  subtractEffects,
  unionEffectSets,
} from '../../common/type/effects.js';

import type {
  BoxedOperatorDefinition,
  Expression,
  FunctionInterface,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';

import {
  isAbsentSymbol,
  isDictionary,
  isFunction,
  isNumber,
  isString,
  isSymbol,
  sym,
} from './type-guards.js';
import { restrictionParts } from './conditional-value.js';
import {
  protocolDispatcherMarks,
  waitingMemberDispatcher,
} from './definition-guards.js';
import {
  effectsOf,
  cellStoreLabels,
  homeValueType,
  effectiveDischarge,
  blockStatementsOf,
  homeBinding,
  homeDefinition,
  mayStoreIntoReceiverOfType,
  protocolAccessorEffects,
  pipeBranches,
} from './effects-of.js';
import { typeAcceptsValue } from './value-membership.js';
import {
  declaredTypeError,
  failedElementRefusedBy,
  genericOverloadLiteralError,
} from './type-compatibility-error.js';
import { substituteDeclaredBounds } from './generic-instantiation.js';
import { isPolymorphicType } from '../../common/type/instantiate.js';
import {
  functionLiteralParameterName,
  functionLiteralParameterNames,
  destructuringParameterType,
  functionLiteralBody,
  functionLiteralBoundNames,
  functionLiteralDeclaredEffects,
  functionLiteralDeclaredSignature,
  functionLiteralParameters,
  functionLiteralReturnMarker,
  functionLiteralReturnType,
  inferredSignatureParameterName,
  isDestructuringParameter,
  isFunctionLiteralParameter,
  isScalarType,
  isWideParameterType,
  mentionsQuantifiedVariable,
  optionalParameterTarget,
  restParameterIndex,
  restParameterSignatureTail,
  signatureArgumentsOfSlots,
} from './function-literal.js';
import { signatureResultType } from './callee-type-derivation.js';
import { matchPatternReferences } from './pattern-utils.js';
import { isStoredPlace, tuplePatternPlaces } from './tuple-pattern.js';
import { heldArguments } from './undecided-juxtaposition.js';
import {
  notePartialEffects,
  startEffectsComputation,
} from './effects-derivations.js';

/**
 * # The `Function`-literal construction seam (`docs/EFFECTS-MODEL.md`, "Inference")
 *
 * Stage 2 requires ONE choke point: "The effect walk runs where a `Function`
 * literal's signature type is constructed. […] Stage 2 **must route them
 * through a single shared construction seam** that performs the walk, plus a
 * guard test that fails if a construction site bypasses it — a missed site
 * silently reintroduces the inline-callback gap."
 *
 * This module is that seam. Two exported entry points, and nothing else in the
 * engine may build a `Function` literal's arrow or re-implement the walk:
 *
 * - {@link functionLiteralSignatureType} — the literal's OWN arrow type,
 *   parameters + result + effect specifier. Every route (`ce.parse`, `ce.box`,
 *   `ce.function`, `ce._fn`, internal construction in `calculus.ts`,
 *   `collections.ts`, `match-dispatch.ts`, …) reaches it through the single
 *   `type()` computation in `boxed-function.ts`, because a construction site
 *   builds an *expression*: the arrow only ever materializes here.
 * - {@link inferFunctionLiteralEffects} — the walk itself, used by
 *   `boxed-operator-definition.ts` to stamp a user function's definition.
 *
 * The guard test is `test/compute-engine/evaluation/effects-seam.test.ts`.
 */

/** The outcome of the static effect walk over a `Function` literal's body. */
export interface InferredLiteralEffects {
  /** The latent effect set of the literal's arrow. */
  effects: EffectSet | undefined;
  /** The peer runtime field (NOT an effect — the noise-floor convention). */
  readsRandomFrame: boolean;
  /** Frame participation the walk POSITIVELY observed, retained across the
   * `any` collapse. See `_inferredDraws` in `boxed-operator-definition.ts`. */
  draws: boolean;
  /** True when the walk applied a named head with no resolvable definition.
   * Such a walk contributed `{any}` and, per the v5 dependency-order ruling,
   * DISABLES the definition-annotation check: the annotation installs as a
   * trusted contract instead (no dependency tracking, no revalidation). */
  unresolvedHead: boolean;
  /** `effects` without what the names with no definition contribute: neither
   * the `'any'` of a call of such a name, nor the effects of a callback given
   * to it, which it may never call. It is `'any'` when something else has
   * unknown effects, such as a defined function that states `any`.
   * `checkEffectContract()` compares it with a contract that is trusted for
   * those names. */
  known: EffectSet | undefined;
  /** True when the walk POSITIVELY proved a world mutation: an unconfined
   * write or `Assume` in the body, or an application of a resolved callee /
   * annotated callback parameter whose effect set concretely contains
   * `scope`. A callback given to a call is such a proof only when the call
   * is known to invoke it (`Walker.provesInvocation`); its effects join
   * {@link effects} either way. Unlike the `scope` label in
   * {@link effects}, this bit survives the `any` collapse AND is never set by conservatism (an unresolved head's
   * `{any}` does not set it) — it is the trigger of the default-`!scope`
   * ceiling on bare-slot definitions (`docs/EFFECTS-MODEL.md`, "Scope is
   * opt-in"; ruled 2026-08-15). */
  escapingWrite: boolean;
  /** True when the walk consulted an effect set that is itself LAZILY DERIVED
   * from the conformance registry, or the `Function` literal that a value
   * binding holds — see `WalkState.consultsRegistry`. A
   * definition stamped from such a walk installs a deriver of its own
   * (`_deriveEffects` in `boxed-operator-definition.ts`) instead of freezing
   * the value it saw. */
  consultsRegistry: boolean;
}

/** An assignment can widen a declared contract only through a literal.
 * A value with a contract can receive a literal later. For an operator
 * both the declaration and the body must be present. A deferred library
 * body counts until the definition is built.
 *
 * Never clear this flag. A popped scope can be pushed again and a
 * rollback can reinstate a definition. A stale positive costs a scan. */
const enginesWithContracts = new WeakSet<object>();

export function noteEffectContract(ce: object): void {
  enginesWithContracts.add(ce);
}

export function mayHaveEffectContracts(ce: object): boolean {
  return enginesWithContracts.has(ce);
}

/**
 * Raised when a definition's EXPLICIT effect annotation is violated by the
 * inference over its body (`inferred ⊄ declared`). The definition is not
 * installed; the `Assign` / `Declare` operator routes turn this into an error
 * value ({@link effectContractErrorValue}).
 */
export class EffectContractError extends Error {
  /** Identifies the class by STRING, not `instanceof`: a plugin bundle
   * re-bundles the engine, so a cross-bundle `instanceof` check fails (see the
   * cross-bundle identity hazard in ARCHITECTURE.md). */
  readonly name = 'EffectContractError';

  constructor(
    readonly symbol: string,
    readonly declared: EffectSet | undefined,
    readonly inferred: EffectSet | undefined,
    /** Where the violated contract was STATED, when the effects-axis
     * provenance history recorded it (a post-construction declaration —
     * `docs/EFFECTS-MODEL.md`). `undefined` for
     * a construction-stated contract, which records no entry. Used for
     * RENDERING only (the escape rule of the rollback-frame design): the
     * message and the Epsil diagnostic show its `toString()`, and no
     * consumer resolves bindings through it. */
    readonly declaredAt?: Expression,
    /** True when the violated bound is the IMPLICIT default rather than an
     * author-stated contract: a bare-slot definition whose body proved a
     * world mutation. Escaping writes are opt-in — the `scope` effect must
     * be declared (`docs/EFFECTS-MODEL.md`, "Scope is opt-in"; ruled
     * 2026-08-15). Changes the rendering of the throw, and the error code
     * of the value on the operator routes (`scope-not-declared`, see
     * {@link effectContractErrorValue}). */
    readonly scopeDefault?: boolean
  ) {
    super(
      scopeDefault
        ? `Operator Definition \`${symbol}\`: the body writes outside the function (an assignment to an outer variable, or an assumption), which requires declaring the \`scope\` effect — e.g. \`function ${symbol}(…) scope { … }\` or a \`(…) scope -> …\` signature. Inferred effects: \`${describeEffects(inferred)}\``
        : `Operator Definition \`${symbol}\`: the body infers the effects \`${describeEffects(inferred)}\`, which the declared effects \`${describeEffects(declared)}\`` +
            (declaredAt === undefined
              ? ''
              : ` (declared at \`${declaredAt.toString()}\`)`) +
            ` do not cover`
    );
  }
}

/** True when `e` is an {@link EffectContractError}, checked by name so the
 * test survives a host/plugin bundle boundary. */
export function isEffectContractError(e: unknown): e is EffectContractError {
  return (
    e instanceof Error &&
    (e as Error).name === 'EffectContractError' &&
    'declared' in e
  );
}

/**
 * The error VALUE a violated definition-annotation contract yields on the
 * `Assign` / `Declare` operator routes: `incompatible-type`, the same shape
 * and channel as the call-boundary type check
 * (`createTypeErrorExpression`). A definition with no effect annotation whose
 * body writes outside it (`scopeDefault`) yields
 * `["ErrorCode", "'scope-not-declared'", "'f'"]` instead, with the name of
 * the function as the payload. The JS `ce.assign` /
 * `ce.declare` API keeps the throw, matching every other registration-time
 * conflict.
 */
export function effectContractErrorValue(
  ce: ComputeEngine,
  e: EffectContractError
): Expression {
  // The declaring site travels as the error's `where` STRING — the legacy
  // string-context slot of the sited-error shape, rendered by
  // `describeError` on the Epsil static route. Deliberately a string, not
  // an expression operand: the effects note only ever renders the site
  // (never resolves bindings through it), and the public `ce.error` `where`
  // parameter is string-typed. The diagnostic dedup key is site-less by the
  // phase-1 design, so deduplication is unchanged.
  //
  // A definition with no effect annotation that writes outside itself has a
  // code of its own, `scope-not-declared`, with the name of the function as
  // its payload: the Epsil message names the declaration to write. The
  // "expected / got" sentence of `incompatible-type` has no slot for it.
  if (e.scopeDefault) return ce.error(['scope-not-declared', e.symbol]);
  return ce.error(
    [
      'incompatible-type',
      `${describeEffects(e.declared)} effects`,
      `${describeEffects(e.inferred)} effects`,
    ],
    e.declaredAt?.toString()
  );
}

/** The effect set spelled for a diagnostic; the empty set has no spelling. */
export function describeEffects(effects: EffectSet | undefined): string {
  return effects === undefined ? 'pure' : effectSetToString(effects);
}

/**
 * The effects attached to a signature type's arrow, if any — the compute-engine
 * layer's entry point for the question. ONE implementation lives in
 * `common/type/utils.ts` (the reader behind `BoxedType.effects`); this module
 * re-exports it so the two layers cannot drift. See that function for the
 * union / intersection / stated-empty rules.
 */
export { signatureEffects };

/**
 * `t` with the TOP-LEVEL arrow's effect specifier removed.
 *
 * Used where an INFERRED literal type is fed back as a definition's
 * `signature:` (`assignValueAsOperatorDef`, for a literal carrying a
 * return-type ascription or an annotated parameter). Such a signature is
 * inference-produced, not author-stated: leaving the specifier on it would set
 * the `effectsDeclared` provenance bit and turn the engine's own inference into
 * a contract it then checks against itself. A return-type-only `Typed(body, T)`
 * ascription carries NO effect contract (`docs/EFFECTS-MODEL.md`, "Annotation
 * provenance"); the walk re-derives the effects and stamps them back.
 *
 * Nested arrows keep their effects — an annotated parameter's declared
 * `(real) random -> real` is the author's, and only the outer specifier is
 * inferred.
 */
export function stripArrowEffects(t: Type): Type {
  if (typeof t === 'string') return t;
  if (t.kind !== 'signature' || t.effects === undefined) return t;
  const next = { ...t };
  delete next.effects;
  return next;
}

/**
 * `t` with `effects` set on its TOP-LEVEL arrow — the counterpart of
 * {@link stripArrowEffects}, a no-op when `t` is not a signature.
 *
 * Used where an AUTHOR-STATED effect set (a `Function` literal's
 * full-signature return marker) must ride onto a signature otherwise derived
 * from the inference-produced literal type, so that the operator definition
 * records it as a contract rather than as its own inference.
 */
export function withArrowEffects(t: Type, effects: EffectSet): Type {
  if (typeof t === 'string' || t.kind !== 'signature') return t;
  return { ...t, effects };
}

/**
 * The declared-type compatibility check, judged **per axis**
 * (`docs/EFFECTS-MODEL.md`, "Annotation provenance").
 *
 * A declaration written as a full signature declares its **type axes** —
 * parameters and result — unconditionally. Its **effects axis** is judged by
 * its own provenance, exactly as `inferredType` gates the type axes:
 *
 * - `effectsDeclared === false` (a bare specifier slot): effects are on the
 *   INFERRED track. Every `Function` literal's arrow carries the effects its
 *   body walk inferred, so a `{scope}` closure assigned to a declaration
 *   written `(number) -> number` must still fit — the check retries with the
 *   value's inferred top-level specifier removed. (Those closures are shipped,
 *   pinned idioms: `scope.test.ts`'s recursive-with-outer-variable function,
 *   `lambda-capture.test.ts`'s mutable closure.)
 * - `effectsDeclared === true`, or ANY effect set on the declared arrow
 *   (including the stated-empty `[]` a `pure` keyword builds): the effect set
 *   is a CONTRACT and is checked covariantly here too, `inferred ⊆ declared`.
 *
 * Only the TOP-LEVEL specifier is inferred; a nested arrow (an annotated
 * parameter's `(real) random -> real`) is the author's and is never stripped.
 */
/**
 * Refine `unknown` placeholder slots in a DECLARED ground signature with the
 * corresponding slots of the value's inferred signature, before the two are
 * compared.
 *
 * A declared `unknown` is a placeholder, not a contract: the following
 * definition supplies the information used to refine it. Comparing a body
 * directly against `(unknown) -> unknown` would fail contravariantly because
 * `unknown` is not a subtype of the inferred parameter type.
 *
 * `any` slots are not refined: `any` is a contract. The
 * identity function is `(any) -> any`, a promise to accept every value — so a
 * body must honor it.
 *
 * Only top-level parameter and result slots of a plain fixed-arity ground
 * signature are refined; polymorphic declarations, optional/variadic
 * signatures, and non-signature types pass through untouched.
 *
 * Exported for the install routes in `engine-declarations.ts`, which refine
 * BEFORE their reconciliation pipeline (so parameter ascription, the
 * compatibility check, and the binding of the arguments all see the concrete
 * signature) and persist the refined type onto the definition —
 * a check-time-only refinement here would accept the definition but leave the
 * stored `(unknown) -> …` signature as the one that its calls read.
 */
export function refineDeclaredPlaceholders(declared: Type, value: Type): Type {
  if (typeof declared !== 'object' || declared.kind !== 'signature')
    return declared;
  // A polymorphic declaration's slots are quantified variables with their own
  // machinery (§2.4 generic literals) — never placeholder-refined.
  if (isPolymorphicType(declared)) return declared;
  if (typeof value !== 'object' || value.kind !== 'signature') return declared;
  if ((declared.optArgs?.length ?? 0) > 0) return declared;
  if (declared.variadicArg !== undefined) return declared;
  const dArgs = declared.args ?? [];
  const vArgs = value.args ?? [];
  if (dArgs.length !== vArgs.length) return declared;

  let argsChanged = false;
  const args = dArgs.map((a, i) => {
    if (a.type !== 'unknown') return a;
    const v = vArgs[i]?.type;
    if (v === undefined || v === 'unknown') return a;
    argsChanged = true;
    return { ...a, type: v };
  });
  let resultChanged = false;
  let result = declared.result;
  if (result === 'unknown' && value.result !== 'unknown') {
    resultChanged = true;
    result = value.result;
  }
  if (!argsChanged && !resultChanged) return declared;
  // Replace only the slots that moved: a zero-arg signature spells its
  // parameter list as ABSENT (`args: undefined`), and fabricating an explicit
  // empty array changes the object shape the rest of the type machinery
  // canonicalized on.
  const refined = { ...declared, result };
  if (argsChanged) refined.args = args;
  return refined;
}

/**
 * True when {@link refineDeclaredPlaceholders} can move a slot of `t`: `t` is
 * a plain fixed-arity ground signature and at least one of its top-level
 * parameter slots or its result slot is `unknown`.
 *
 * A declaration of this shape is a SIGNATURE SKELETON. The value definition
 * keeps it as written and derives the refined signature from the current
 * function value on every read, so the refinement follows the body instead
 * of recording the body's type at the moment of the first assignment.
 */
export function hasSignaturePlaceholder(t: Type): boolean {
  if (typeof t !== 'object' || t.kind !== 'signature') return false;
  if (isPolymorphicType(t)) return false;
  if ((t.optArgs?.length ?? 0) > 0) return false;
  if (t.variadicArg !== undefined) return false;
  if (t.result === 'unknown') return true;
  return (t.args ?? []).some((a) => a.type === 'unknown');
}

/**
 * The MIRROR of {@link refineDeclaredPlaceholders}, deliberately NARROWER: a
 * VALUE's placeholder `unknown` slot adopts the expected signature's slot
 * only when that slot is a TOP type (`any` — adopting `unknown` is a no-op).
 * This is exactly the acceptance the `any`/`unknown` lattice repair
 * (2026-08-17) orphaned: `(x) => x`, inferred `(unknown) -> unknown`, must
 * still satisfy a parameter declared `(any) -> any`, which previously worked
 * only via the erroneous `any <: unknown` edge. It must go NO wider: adopting
 * a CONCRETE expected slot (`(number) -> number`) would silently ascribe a
 * result type nothing proved — a `(unknown) -> unknown` value was refused at
 * such a parameter before the repair, and still is.
 *
 * One more case is accepted, for a PARAMETER slot only: an expected slot that
 * admits the absence marker (`string | missing`). A bare parameter of a
 * function literal accepts an absent argument (the body runs with
 * `Missing`, user decision of 2026-09-30, pinned by
 * `test/compute-engine/binding/absent-argument-annotated-parameter.test.ts`), but its
 * placeholder type `unknown` excludes `missing`, so the contravariant check
 * `string | missing <: unknown` refused `s ↦ IsMissing(s)` under the
 * declaration `(string | missing) -> unknown`, which is the declaration a
 * host writes to accept an absent argument. The slot is read as
 * `unknown | missing`, which states what the bare parameter accepts and
 * ascribes nothing to the body.
 */
export function adoptTopPlaceholderSlots(value: Type, expected: Type): Type {
  if (typeof value !== 'object' || value.kind !== 'signature') return value;
  if (isPolymorphicType(value)) return value;
  if (typeof expected !== 'object' || expected.kind !== 'signature')
    return value;
  if ((value.optArgs?.length ?? 0) > 0) return value;
  if (value.variadicArg !== undefined) return value;
  const vArgs = value.args ?? [];
  const eArgs = expected.args ?? [];
  if (vArgs.length !== eArgs.length) return value;

  let argsChanged = false;
  const args = vArgs.map((a, i) => {
    if (a.type !== 'unknown') return a;
    const e = eArgs[i]?.type;
    if (e === 'any') {
      argsChanged = true;
      return { ...a, type: 'any' as Type };
    }
    // A TOP-LEVEL `missing` arm only: `list<integer | missing>` is already a
    // subtype of `unknown`, and its absent cells say nothing about an absent
    // argument.
    if (e !== undefined && provablyAdmits('missing', e)) {
      argsChanged = true;
      return {
        ...a,
        type: reduceType({ kind: 'union', types: ['unknown', 'missing'] }),
      };
    }
    return a;
  });
  let resultChanged = false;
  let result = value.result;
  if (result === 'unknown' && expected.result === 'any') {
    resultChanged = true;
    result = 'any';
  }
  if (!argsChanged && !resultChanged) return value;
  const refined = { ...value, result };
  if (argsChanged) refined.args = args;
  return refined;
}

/**
 * The value signature `value` with each parameter slot that admits every
 * argument the declared signature `expected` passes at that slot replaced by
 * the declared slot, so the ordinary contravariant check of the parameters
 * accepts it. Two slots are compared one by one:
 *
 * - A declared slot `broadcastable<T>` passes `T` to the function: a call
 *   with a collection of `T` applies the function to each element. So the
 *   slot is admitted when `T` is a subtype of the value's parameter type.
 *   A parameter that takes the collection whole (`p ↦ Length(p)` under
 *   `(broadcastable<real>) -> integer`) is still refused.
 * - A parameter typed by its index reads only (`isIndexReadTuple()`:
 *   `p ↦ p[1] + n` types `p` as `tuple<number>`) does not require a tuple of
 *   that length: the reads prove only the components they read. The slot is
 *   admitted when the declared tuple (or the `T` of a declared
 *   `broadcastable<T>`) has at least as many components, and each component
 *   that the reads typed admits the declared component at its position.
 *
 * `value` is returned unchanged when it is not a fixed-arity ground
 * signature with as many parameters as `expected`, or when no slot is
 * admitted this way.
 */
function adoptAdmittedDeclaredSlots(value: Type, expected: Type): Type {
  if (typeof value !== 'object' || value.kind !== 'signature') return value;
  if (isPolymorphicType(value)) return value;
  if (typeof expected !== 'object' || expected.kind !== 'signature')
    return value;
  if ((value.optArgs?.length ?? 0) > 0 || value.variadicArg !== undefined)
    return value;
  if ((expected.optArgs?.length ?? 0) > 0 || expected.variadicArg !== undefined)
    return value;
  const vArgs = value.args ?? [];
  const eArgs = expected.args ?? [];
  if (vArgs.length !== eArgs.length) return value;

  let changed = false;
  const args = vArgs.map((a, i) => {
    const declared = eArgs[i].type;
    const passed =
      typeof declared === 'object' && declared.kind === 'broadcastable'
        ? declared.elements
        : declared;
    if (
      (passed !== declared && isSubtype(passed, a.type)) ||
      indexReadTupleAdmits(a.type, passed)
    ) {
      changed = true;
      return { ...a, type: declared };
    }
    return a;
  });
  return changed ? { ...value, args } : value;
}

/**
 * True when `param` is a parameter type that index reads only made
 * (`isIndexReadTuple()`) and every argument of type `arg` satisfies those
 * reads: `arg` is a tuple with at least as many components, and each
 * component the reads typed admits the component of `arg` at its position.
 */
function indexReadTupleAdmits(param: Type, arg: Type): boolean {
  if (!isIndexReadTuple(param)) return false;
  const reads = (param as TupleType).elements;
  const t = resolveTypeAlias(arg);
  if (typeof t !== 'object' || t.kind !== 'tuple') return false;
  if (t.elements.length < reads.length) return false;
  return reads.every(
    (r, k) => r.type === 'unknown' || isSubtype(t.elements[k].type, r.type)
  );
}

/**
 * The type a RESTRICTION presents when its condition holds, as a union with
 * the `missing` arm it keeps — or `undefined` when the value is not one of
 * the narrow shape this refinement covers.
 *
 * A restriction such as `5 {a > 0}` holds the number 5 when its condition is
 * true and the absence marker when it is false. Its own type cannot say which
 * number: a type-handler result is widened back to ordinary types, because a
 * handler must not store an over-specific contract nobody wrote, so the
 * literal type `5` becomes the tier `integer` and the restriction types
 * `integer | missing`. A declared RANGE then refuses the restriction —
 * `integer` inhabits no range — although the value it holds does inhabit it,
 * and the identical ungated `5` is accepted. Reading the literal back off the
 * held operand restores that precision at the one place it is needed: the
 * check that admits a value into a declared type. (2026-09-22)
 *
 * The shape is deliberately narrow:
 * - the value's own type must be a union with a `missing` arm, which is the
 *   SCALAR restriction. A list-broadcast restriction types
 *   `list<T | missing>`, and there the held operand describes one cell rather
 *   than the whole value, so it keeps its own type.
 * - the held operand must be a number literal, the only operand whose type
 *   carries a value the widening erased.
 * - that literal type must be a subtype of what the restriction's own type
 *   already says, so this can narrow the check but never contradict it.
 */
function restrictionValueType(
  value: BoxedType,
  valueExpr: Expression | undefined
): Type | undefined {
  if (valueExpr === undefined) return undefined;
  const t = value.type;
  // Stacked restrictions canonicalize into one restriction, but a value that was
  // not canonicalized can still nest, so walk to the innermost held operand.
  let held: Expression = valueExpr;
  for (let r = restrictionParts(held); r; r = restrictionParts(held))
    held = r.value;
  if (held === valueExpr) return undefined;
  // A NUMERIC restriction is typed with a `nan` arm and no `missing` arm,
  // because it masks to `NaN` (user decision 2026-09-25): the type it
  // PRESENTS is the value it holds, `integer` for `5 {a > 0}`, which is what
  // an assumption (`v > 3`) or a declared range (`integer<3<..>`) is asked
  // about. This extends the 2026-09-22 rule (absence is a state every type
  // can take, so a `missing` arm is not held against the declared type) to
  // the `NaN` a masked number answers: a declared `integer<3<..>` symbol
  // holding `5 {a > 0}` evaluates to `NaN` once `a` fails, exactly as it
  // evaluated to `Missing` before. A list
  // MASK over numbers (`[10,20,30] {[1,2,3] > 2}`, `5 {[a > 0, b > 0]}`) is
  // typed `list<number>` for the same reason and presents the held list, or
  // a list of the held number's tier.
  if (isNumber(held) && isSubtype(t, 'number')) return held.type.type;
  if (
    typeof t === 'object' &&
    t.kind === 'list' &&
    isSubtype(t.elements, 'number')
  ) {
    if (isNumber(held)) return { kind: 'list', elements: held.type.type };
    if (isFunction(held, 'List') && isSubtype(held.type.type, 'list<number>'))
      return held.type.type;
    return undefined;
  }
  if (!isNumber(held)) return undefined;
  const literal = held.type.type;
  if (typeof t !== 'object' || t.kind !== 'union') return undefined;
  if (!t.types.includes('missing')) return undefined;
  if (!isSubtype(literal, stripMissingFromType(t))) return undefined;
  return reduceType({ kind: 'union', types: [literal, 'missing'] });
}

/**
 * The type a value PRESENTS to a constraint: the type it has when it is
 * there, with the `missing` arm removed and a literal held through a
 * restriction read back (see {@link restrictionValueType}).
 *
 * Absence is a state every type can take (ruled 2026-09-09), so a check that
 * asks what a value IS must ask it of the present arm. This is the same
 * reading {@link matchesDeclaredTypeAxes} applies to a declared type, shared
 * here for the assumption check in `assertAssignableValueDef`, which asks the
 * identical question of the type the facts in force prove. (2026-09-22)
 */
export function presentedValueType(
  ce: ComputeEngine,
  value: Expression
): BoxedType {
  const refined = restrictionValueType(value.type, value);
  const t = refined ?? value.type.type;
  if (!typeContainsMissing(t)) return refined ? ce.type(refined) : value.type;
  return ce.type(stripMissingFromType(t));
}

/**
 * The declared-type check of a STORE into a declared symbol (`ce.assign`, the
 * `Assign` operator, a `Declare` with a value, a typed Epsil `let` or
 * assignment): true when `value` fits `declared`, or when it is the marker
 * `Missing`, or when each of its parts fits `declared` except the parts that
 * are `Missing`.
 *
 * `Missing` is a result only: it cannot be declared, and a read out of range
 * or a selection with no match produces it whatever type the collection has
 * (`At(["a"], 5)` is `Missing`, and `(1, Missing) + (1, 1)` is
 * `(2, Missing)`). A declared type cannot say "or absent", so a declared
 * variable that may receive such a read must accept the marker where it
 * accepts a present value: `s: string` takes `At(["a"], 5)`, and
 * `t: tuple<integer, integer>` takes `(2, Missing)`. The `missing` arms of the
 * value's type, at the top and in every element or component, are removed
 * before the ordinary check (`matchesDeclaredTypeAxes`), so a value that is
 * wrong where it is present (`5` for `string`, `[5, Missing]` for
 * `list<string>`) is still refused.
 *
 * `BoxedType.matches` stays strict: `missing` is not a subtype of `string`.
 * This tolerance belongs only to the store routes above. A numeric position
 * holds `NaN`, not `Missing`, when it is absent, and `NaN` is not removed:
 * `x: real` refuses `At([1, 2], 5)`, which is `NaN`, as it refuses `0/0`.
 *
 * Source: `docs/ERROR-MODEL.md`, "`Missing` is a result only — user
 * decision of 2026-11-02", rule 5.
 */
export function matchesOrAbsent(
  ce: ComputeEngine,
  value: BoxedType,
  declared: BoxedType,
  effectsDeclared: EffectsAxis,
  valueExpr?: Expression,
  /** The symbol being declared/assigned, for the diagnostic. */
  symbol?: string
): boolean {
  if (valueExpr !== undefined && isAbsentSymbol(valueExpr)) return true;
  if (typeContainsMissing(value.type)) {
    const present = stripMissingFromType(value.type);
    // A value typed `missing` alone is absent wherever it is read.
    if (present === 'never') return true;
    value = ce.type(present);
  }
  return matchesDeclaredTypeAxes(
    ce,
    value,
    declared,
    effectsDeclared,
    valueExpr,
    symbol
  );
}

/**
 * The verdict of a STORE of `value` into a symbol whose type `declared` was
 * declared (`ce.assign`, the `Assign` operator, a `Declare` with a value):
 *
 * - `'match'`: the value fits the declared type (`matchesOrAbsent()`). A
 *   read of the symbol does not test its value.
 * - `'overlap'`: the value does not fit, but its type overlaps the declared
 *   type, so it can evaluate to a value of the declared type. The store
 *   accepts it, and each evaluation of the symbol tests the evaluated value
 *   (`overlapReadError()` in `store-admission.ts`). This is the rule of an argument of a user
 *   function, which is admitted when its type overlaps the parameter type
 *   (`typesOverlap()`, read by `liftedOperandCannotFit()` in `validate.ts`)
 *   and tested when it is bound. The type compared is the type the value
 *   presents (`presentedValueType()`). Example: with `a` declared `real`
 *   and `P` declared `tuple<real | signed_infinity | nan, real |
 *   signed_infinity | nan>`, the value `(-sqrt(1 - a^2), a)` is typed
 *   `tuple<complex, real>`.
 *   The store accepts it; a read with `a = 0.5` gives `(-0.866…, 0.5)`, and
 *   a read with `a = 5` gives an `incompatible-type` error, because the first
 *   component is then imaginary. A list of free symbols at `list<symbol>`,
 *   or a free symbol that `r^2` typed `number` at `symbol`, is also accepted
 *   so (`freeSymbolsFit()`): after `r := 2`, the read is an error.
 * - `'refuse'`: the store throws.
 *
 * Only a value that holds a symbol which is not a constant is admitted on
 * overlap: such a value can change when that symbol changes. A value made of
 * literals and constants is its own final value, so its type decides, and a
 * value that does not fit is refused at the store (`(1, 2.5)` for
 * `tuple<integer, integer>`). These are also refused at the store, whatever
 * their type: the symbol `Missing` at a type that excludes absence, an error
 * value, a collection that holds a failed element, a number literal held
 * through a restriction (`2 {a > 0}`), a value at a declared function
 * signature and a value at a polymorphic declared type. Each of these is
 * refused by its own rule, which an overlap must not replace.
 *
 * Source: ROADMAP CE-800, option 1 (user decision 2026-11-04).
 */
export function storeAdmission(
  ce: ComputeEngine,
  value: Expression,
  declared: BoxedType,
  effectsDeclared: EffectsAxis,
  /** The symbol being declared/assigned, for the diagnostic. */
  symbol?: string
): 'match' | 'overlap' | 'refuse' {
  if (matchesOrAbsent(ce, value.type, declared, effectsDeclared, value, symbol))
    return 'match';
  // A free symbol, or a list of them, at a declared type that holds symbols
  // (`let c: list<symbol> = [r, theta]`): the list is typed `vector<2>`, and
  // `r` is typed `number` after `r^2`, but the value is made of symbols. A read
  // tests the value again, because a symbol can get a value later. An
  // argument is admitted by the same rule.
  if (freeSymbolsFit(value, declared.type)) return 'overlap';
  return mayEvaluateIntoDeclaredType(ce, value, declared)
    ? 'overlap'
    : 'refuse';
}

/**
 * Whether `value`, which does not fit the declared type `declared`, is
 * admitted on overlap: see the `'overlap'` verdict of `storeAdmission()`.
 */
function mayEvaluateIntoDeclaredType(
  ce: ComputeEngine,
  value: Expression,
  declared: BoxedType
): boolean {
  if (declared.isPolymorphic || hasFunctionSignature(declared.type))
    return false;
  if (isAbsentSymbol(value) || !value.isValid) return false;
  if (failedElementRefusedBy(value, declared.type) !== undefined) return false;
  // A number literal held through a restriction (`2 {a > 0}`) is that number
  // or `Missing`, whatever value `a` takes: the literal decides, as for the
  // ungated literal (`restrictionValueType()`).
  if (restrictionValueType(value.type, value) !== undefined) return false;
  const variable = value.symbols.some((id) => {
    const def = ce.lookupDefinition(id);
    return def === undefined || !('value' in def) || !def.value.isConstant;
  });
  if (!variable) return false;
  return typesOverlap(presentedValueType(ce, value).type, declared.type);
}

/** How a comparison with a declared type judges the effects: whether the
 * declaration states them, or `'checked'` when `checkEffectContract()` has
 * already judged them, so that the comparison leaves them out. The type of a
 * literal cannot judge them again: it does not know the name being defined, and
 * reads a recursive call as a call of a name with no definition. */
export type EffectsAxis = boolean | 'checked';

export function matchesDeclaredTypeAxes(
  ce: ComputeEngine,
  value: BoxedType,
  declared: BoxedType,
  effectsDeclared: EffectsAxis,
  valueExpr?: Expression,
  /** The symbol being declared/assigned, for the D7 diagnostic. */
  symbol?: string
): boolean {
  if (effectsDeclared === 'checked') {
    declared = ce.type(stripArrowEffects(declared.type));
    effectsDeclared = false;
  }
  // A parameter of the declared signature with a default value is always
  // supplied when the symbol is called (the default is inserted), so the
  // value may require it: `(x, k) => x * k` is a value of
  // `(number, number = 2) -> number`.
  const required = defaultedSlotsAsRequired(declared.type);
  if (required !== declared.type) declared = ce.type(required);
  // A parameter declared `broadcastable<T>` binds a `T` at each call: the
  // call maps over a collection, and binds any other argument whole. The
  // value is a function of a `T` there: `p ↦ p[1] + p[2]`, of type
  // `(tuple<number, number>) -> number`, is a value of
  // `(broadcastable<tuple<number, number>>) -> number`. The parameters are
  // read one by one: a parameter of the value that is itself declared
  // `broadcastable<T>` (a literal annotated so, or a parameter stamped with
  // the declared type) is compared with the declared parameter as it is.
  const working = unwrapBroadcastableParams(declared.type)?.working;
  if (working !== undefined) {
    const valueSig = value.type;
    const declaredSig = declared.type as FunctionSignature;
    const keeps = (slots: 'args' | 'optArgs', i: number): boolean => {
      if (typeof valueSig !== 'object' || valueSig.kind !== 'signature')
        return false;
      const t = valueSig[slots]?.[i]?.type;
      return typeof t === 'object' && t.kind === 'broadcastable';
    };
    // A parameter of the value typed by the index reads of its body
    // (`isIndexReadTuple`: `p ↦ p[1] + n` reads `p` as `tuple<number>`)
    // takes any tuple whose components at those indexes fit: it is a value
    // of a declared `tuple<number, number>` there, as the stamped literal
    // of a parameter declared `tuple<number, number>` is.
    const readsFit = (slots: 'args' | 'optArgs', i: number, d: Type) => {
      if (typeof valueSig !== 'object' || valueSig.kind !== 'signature')
        return false;
      const v = valueSig[slots]?.[i]?.type;
      if (v === undefined || !isIndexReadTuple(v)) return false;
      const r = resolveTypeAlias(d);
      if (typeof v !== 'object' || v.kind !== 'tuple') return false;
      if (typeof r !== 'object' || r.kind !== 'tuple') return false;
      return (
        r.elements.length >= v.elements.length &&
        v.elements.every((e, k) => isSubtype(r.elements[k].type, e.type))
      );
    };
    const pick = (slots: 'args' | 'optArgs') =>
      (working as FunctionSignature)[slots]?.map((a, i) =>
        keeps(slots, i)
          ? declaredSig[slots]![i]
          : readsFit(slots, i, a.type)
            ? (valueSig as FunctionSignature)[slots]![i]
            : a
      );
    const mixed: FunctionSignature = { ...(working as FunctionSignature) };
    if (mixed.args) mixed.args = pick('args');
    if (mixed.optArgs) mixed.optArgs = pick('optArgs');
    if (
      declaredSig.variadicArg &&
      typeof valueSig === 'object' &&
      valueSig.kind === 'signature' &&
      typeof valueSig.variadicArg?.type === 'object' &&
      valueSig.variadicArg.type.kind === 'broadcastable'
    )
      mixed.variadicArg = declaredSig.variadicArg;
    declared = ce.type(mixed);
  }

  // A declared type is a contract on EVERY value the symbol takes (user
  // decision P1 of `docs/plans/2026-10-21-presence-contracts-and-assertion.md`,
  // 2026-10-21): the absence symbol `Missing` is refused
  // by a declaration that excludes absence, exactly as `5` is refused by
  // `string`. The value itself is tested first. A declaration
  // that admits absence (`string | missing`, `any`, a placeholder `unknown`)
  // takes the symbol.
  if (
    valueExpr !== undefined &&
    isAbsentSymbol(valueExpr) &&
    !isSubtype('missing', declared.type)
  )
    return false;

  // The same contract for a failed element of a collection literal. The
  // type of `[1, Error(…)]` leaves the failed element out (a type describes
  // the successful values), so it is `vector<integer^2>`, which a
  // `list<number>` admits. The value itself is read: a collection that holds
  // a failed element is refused unless the declared type admits `error` at
  // the position of that element (`failedElementRefusedBy`). The declared
  // type is read before its placeholders are refined from the value below,
  // so a declared `list<unknown>` still admits the value. A parameter
  // binding suspends this part of the check (`withoutFailedElementCheck`):
  // only a declared variable refuses the value.
  if (
    valueExpr !== undefined &&
    failedElementRefusedBy(valueExpr, declared.type) !== undefined
  )
    return false;

  // The mirror of the placeholder rule below, at whole-type granularity: a
  // value whose type is `unknown` states nothing about itself ("some value,
  // not stated which"), so a declaration has nothing to refute and admits it
  // UNCHECKED — no later verification happens, here or on dereference, which
  // is the same bargain the argument-position path in `validate.ts` already
  // strikes (an `unknown`-typed argument is admitted at a typed parameter and
  // never re-examined). Without this, a declared type was unwritable from any
  // expression the engine cannot type statically: `xs = f(0)` for an
  // undeclared `f` raised `incompatible-type list unknown` while the identical
  // value passed to a `list` PARAMETER was accepted. `any` is the opposite
  // case: it is a stated contract, is not `unknown`, and is still checked.
  //
  // A declared FUNCTION SIGNATURE is excluded, because admitting an unchecked
  // value there gives up more than one axis at once: the branches below judge
  // arity, the effects contract (`pure`) and polymorphic instantiation
  // separately, and a shapeless `unknown` would satisfy all of them at once
  // and install a definition that is CALLABLE under a contract nothing
  // proved. Those declarations keep refusing an `unknown` value, as they did
  // before this rule existed.
  if (value.isUnknown && !hasFunctionSignature(declared.type)) return true;

  // A restriction over a number literal presents that literal, not the tier
  // its own type shows — see `restrictionValueType` for why the two differ.
  // (2026-09-22)
  const restricted = restrictionValueType(value, valueExpr);
  if (restricted !== undefined) value = ce.type(restricted);

  // The value's `missing` member is NOT removed before the comparison (user
  // decision P1, 2026-10-21, which reverses the rule of 2026-09-09 that
  // read a declared type as the successes only): a value typed
  // `missing | tuple<integer, integer>` (a restricted point `(1, 2) {a > 0}`
  // while `a` is unbound) does not bind to a symbol declared
  // `tuple<number, number>`; the author declares `tuple<number, number> |
  // missing`, or discharges the absent case with `Coalesce`. A NUMERIC
  // restriction is unaffected: it masks to `NaN` and types `integer | nan`,
  // which `number` admits. The reader of a declared symbol can then trust
  // the declaration: a symbol declared `string` holds a string.
  //
  // A declared `unknown` slot is a placeholder the value refines, never a
  // constraint (see `refineDeclaredPlaceholders` above). Skipped for a
  // polymorphic declaration, whose slots are quantified variables with their
  // own machinery.
  if (!declared.isPolymorphic) {
    const refined = refineDeclaredPlaceholders(declared.type, value.type);
    if (refined !== declared.type) declared = ce.type(refined);
  }
  // The MIRROR reconciliation: the VALUE's own inferred signature can carry
  // placeholder `unknown` slots too (a lambda whose body did not constrain a
  // parameter types `(unknown) -> …`), and such a slot adopts a TOP-typed
  // declared slot before compatibility is judged — this is what lets
  // `vf: (any) -> any` accept `(y) => …`. Deliberately top-only (see
  // `adoptTopPlaceholderSlots`): adopting a concrete declared slot would
  // silently ascribe behavior nothing proved.
  if (!declared.isPolymorphic) {
    const refinedValue = adoptTopPlaceholderSlots(value.type, declared.type);
    if (refinedValue !== value.type) value = ce.type(refinedValue);
  }
  if (!declared.isPolymorphic) {
    const admitted = adoptAdmittedDeclaredSlots(value.type, declared.type);
    if (admitted !== value.type) value = ce.type(admitted);
  }
  // Declaration compatibility uses SUBTYPE semantics. `BoxedType.matches` on
  // a polymorphic pattern is the D12 existential QUERY ("does SOME
  // instantiation fit?"), which would accept an instance-shaped ground value
  // against a generic declaration — but a declaration promises EVERY
  // instantiation (`Ground <: Poly` is false, D3), so a polymorphic declared
  // type is held to `isSubtype` here, never the existential probe.
  if (
    declared.isPolymorphic
      ? isSubtype(value.type, declared.type)
      : value.matches(declared)
  )
    return true;

  // A value typed `broadcastable<R>` is the scalar `R` or an indexed
  // collection of `R`, and which one it is is known only when it is
  // evaluated: `Sin(P)`, with `P` declared `collection<number>` and no value,
  // is a number when `P` holds a set and a list when `P` holds a list. Where
  // `R` is admitted, such a value is admitted too, because its scalar arm may
  // be the value. This is the admission a typed PARAMETER gives the same
  // value (`broadcastableBaseMatches`, applied by `validateArguments` and
  // `checkType` in `validate.ts`), so a declared symbol and a parameter of
  // the same type accept the same expressions.
  if (
    !declared.isPolymorphic &&
    broadcastableBaseMatches(value.type, declared.type)
  )
    return true;

  // A `Function` LITERAL under a GENERIC declaration is judged by the
  // generic-literals acceptance rule (§2.4 of
  // `docs/TYPE-SYSTEM.md`), NOT by
  // `Ground <: Poly` — which is false (D3) and would reject every generic
  // literal, as the retired D7 gate did. Under erasure (G1) the literal is an
  // untyped lambda with the polytype as its call-site contract, so the axes
  // that CAN be checked at the boundary are checked here and the rest is a
  // trusted ascription (G10).
  //
  // Gated on an actual `Function` LITERAL, as the routes in
  // `engine-declarations.ts` are: any other callable value (a symbol bound to
  // a ground function, say) has no body to speak of and falls through to the
  // ordinary `matches` path below, whose honest verdict is
  // `Ground <: Poly = false` — a plain `incompatible-type`.
  if (
    declared.isPolymorphic &&
    isFunction(valueExpr, 'Function') &&
    isCallableType(value.type)
  )
    return acceptsGenericFunctionLiteral(symbol ?? '', valueExpr, declared);

  // A concrete value inhabiting a value-component declared type (`z: 0` with
  // `z := 0`): the synthesized type (`integer`) cannot witness
  // membership in the value type. See `value-membership.ts`.
  if (valueExpr !== undefined && typeAcceptsValue(valueExpr, declared.type))
    return true;
  if (effectsDeclared || signatureEffects(declared.type) !== undefined)
    return false;
  const stripped = ce.type(stripArrowEffects(value.type));
  return declared.isPolymorphic
    ? isSubtype(stripped.type, declared.type)
    : stripped.matches(declared);
}

/**
 * G11 (§2.4) — a function literal may implement a polymorphic declared type
 * only when that type is a SINGLE-ARM signature.
 *
 * Runs FIRST at every declaration-boundary site, ahead of the arity and
 * effects assertions: an overload set with a generic arm is not a shape one
 * erased body can implement at all, so a "wrong arity" diagnostic for it would
 * name the wrong problem.
 *
 * A no-op for a ground declared type and for a single generic signature.
 */
export function assertSingleArmPolytype(
  symbol: string,
  literal: Expression,
  declared: BoxedType
): void {
  if (!declared.isPolymorphic) return;
  const t = declared.type;
  if (typeof t === 'object' && t.kind === 'signature') return;
  throw genericOverloadLiteralError(symbol, literal.type, declared);
}

/**
 * `sig` reduced to its TYPE AXES — `typeParams`, argument types and result —
 * for the G9 α-equivalence comparison.
 *
 * Two axes are dropped. **Effects**, because they are governed solely by the
 * `inferred ⊆ declared` subset rule (§2.4 rule 2) and whole-signature
 * α-equality would penalize a literal for honestly stating a NARROWER set.
 * **Argument names**, because a marker's argument names are cosmetic — the
 * literal's operand names are the names of record (§2.3, the
 * `docs/EFFECTS-MODEL.md` mirror rule) — and the α-equivalence relation
 * compares dedup KEYS, which do spell names out (`(x: T) -> T`). Without this
 * a declaration written `(T) -> T where T` would refuse the E1 spelling of
 * its own implementation, whose sugar REQUIRES named arguments.
 *
 * `typeParams` is carried through (the rebuild invariant): the comparison is
 * α-equivalence, which needs the clause.
 */
function typeAxesOf(sig: FunctionSignature): Type {
  const t = stripArrowEffects(sig) as FunctionSignature;
  const anonymize = (a: { name?: string; type: Type }) => ({ type: a.type });
  return {
    ...t,
    ...(t.args !== undefined ? { args: t.args.map(anonymize) } : {}),
    ...(t.optArgs !== undefined ? { optArgs: t.optArgs.map(anonymize) } : {}),
    ...(t.variadicArg !== undefined
      ? { variadicArg: anonymize(t.variadicArg) }
      : {}),
  };
}

/**
 * The generic-literal ACCEPTANCE RULE (§2.4 of
 * `docs/TYPE-SYSTEM.md`), shared by every
 * declaration-boundary route.
 *
 * Rules 1 (arity, `assertFunctionLiteralArity`) and 2 (effects,
 * `assertDeclaredEffects`) are the SAME assertions a ground declared signature
 * runs — `signatureArms` and `signatureEffects` both read a clause-carrying
 * arrow — so the boundary sites in `engine-declarations.ts` already apply
 * them, unchanged, before the value definition is built and this check runs.
 * What is generic-specific is rule 0 (G11, {@link assertSingleArmPolytype}),
 * rule 3 and rule 4 below.
 *
 * Everything the erased body itself does — in particular whether it really
 * returns its argument's type — is a TRUSTED ascription (G10, ruled): under
 * erasure there is nothing to check it against.
 */
function acceptsGenericFunctionLiteral(
  symbol: string,
  literal: Expression,
  declared: BoxedType
): boolean {
  // Rule 0 — G11.
  assertSingleArmPolytype(symbol, literal, declared);
  const declaredSig = declared.type as FunctionSignature;

  // Rule 3 — own-contract agreement (G9). A literal that states its OWN
  // full-signature polytype (E1/E2/E4) must agree with the declaration on the
  // TYPE axes: `typeParams` modulo renaming, argument types, result. That is
  // exactly `isSubtype` between two polytypes (§5 rule 3 — α-equivalence).
  //
  // The EFFECTS axis is excluded — stripped from BOTH arrows first — and is
  // governed solely by the `inferred ⊆ declared` subset rule: a literal that
  // honestly states a NARROWER effect set (`pure` marker under a `random`
  // declaration) must not be penalized for being explicit where silence
  // passes. A plain (E3) literal carries no marker and always passes.
  const marker = functionLiteralDeclaredSignature(literal);
  if (marker !== undefined && (marker.typeParams?.length ?? 0) > 0) {
    if (!isSubtype(typeAxesOf(marker), typeAxesOf(declaredSig)))
      throw declaredTypeError(symbol, literal, declared);
  }

  // Rule 4 — ground annotations cover the domain (CONTRAVARIANT). A ground
  // implementation annotation sitting at a QUANTIFIED parameter position must
  // accept every instantiation the declaration admits, i.e.
  // `declaredBound <: annotation`. An unbounded variable is bounded by `any`,
  // so in practice only a wide `unknown`/`any` annotation passes — don't
  // annotate a quantified position. Ground annotations at GROUND positions
  // reconcile exactly as they do under a ground declaration.
  const args = declaredSig.args ?? [];
  const typeParams = declaredSig.typeParams;
  if (typeParams !== undefined && typeParams.length > 0) {
    // `substituteDeclaredBounds` leaves an UNBOUNDED variable alone; the
    // kind-level reading of one is `any`, so supply that bound explicitly.
    const bounded = typeParams.map((p) =>
      p.bound === undefined ? { ...p, bound: 'any' as Type } : p
    );
    const params = functionLiteralParameters(literal);
    for (let i = 0; i < params.length && i < args.length; i++) {
      const annotation = params[i].type;
      if (annotation === undefined) continue;
      const pattern = args[i].type;
      if (!mentionsQuantifiedVariable(pattern, declaredSig)) continue;
      if (!isSubtype(substituteDeclaredBounds(bounded, pattern), annotation))
        throw declaredTypeError(symbol, literal, declared);
    }
  }

  return true;
}

//
// ── The literal's own arrow ──────────────────────────────────────────────────
//

/**
 * Build the signature type of a `Function` literal — THE seam.
 *
 * Parameters + result type + the effect specifier produced by
 * {@link inferFunctionLiteralEffects} over the body. Called from exactly one
 * place, the `Function` case of `type()` in `boxed-function.ts`; every
 * construction route funnels through it because a construction site produces an
 * expression and the arrow is only ever materialized on `.type`.
 *
 * The literal's effects go on ITS OWN arrow — that is the Stage 2 boundary
 * rule: `makeCallback() := (() ↦ Random())` is itself pure, with result type
 * `() random -> …`.
 */
/**
 * The COLLECTION type inference gave a bare (unannotated) parameter, or
 * `undefined` to leave its arrow slot `unknown` as before.
 *
 * A parameter operand denotes the one binding the literal's body Block
 * declares for it (`bindParameterOperands`), so its `.type` is whatever the
 * body's uses inferred — `At(v, 1)` narrows `v` to `indexed_collection |
 * dictionary` through `At`'s signature, and the arrow shows it. A list
 * argument is APPLIED to the lambda whole (`h([3,4])` → `7`), as at every
 * parameter that is not declared `broadcastable<T>`.
 *
 * Deliberately narrow: the inferred type must EXCLUDE every scalar, so only a
 * parameter that cannot be a scalar is lifted. A parameter inferred `number`
 * (the overwhelmingly common case, `x ↦ 2x`) keeps an `unknown` slot, whose
 * call is typed from the body at each call site; so does a function-typed one (a
 * higher-order callback slot), and — the trap — so does an INDEX parameter:
 * `At`'s index slot is
 * `boolean | character | indexed_collection | number | string` (a gather
 * index may itself be a collection), so `(t) ↦ L[t] + 1` must keep
 * `t` unlifted even though one arm of that union is a collection.
 */
export function inferredCollectionParameterType(
  param: Expression | undefined
): Type | undefined {
  if (param === undefined || !isSymbol(param)) return undefined;
  const t = param.type.type;
  if (t === 'unknown' || t === 'any' || t === 'value' || t === 'nothing')
    return undefined;
  if (!excludesEveryScalar(t) || isSubtype(t, 'function')) return undefined;
  // A type `broadcastable<T>` that a use gave the parameter (an argument at
  // a parameter declared `broadcastable<T>` of the callee) is not a
  // contract: as a slot it would map a list, and a parameter of no stated
  // type binds its argument whole (P1 of
  // `docs/plans/2026-11-28-parameter-binding-model.md`). With
  // `L = (x: broadcastable<real>, y: broadcastable<real>) ↦ x + y`,
  // `Apply(z ↦ Apply(L, [1, 2], z), [10, 20])` is `[11, 22]`.
  if (hasBroadcastableArm(t)) return undefined;
  return t;
}

/** Whether `t`, or an arm of the union `t`, is a `broadcastable<T>`. */
function hasBroadcastableArm(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (typeof r !== 'object') return false;
  if (r.kind === 'broadcastable') return true;
  return r.kind === 'union' && r.types.some(hasBroadcastableArm);
}

/** True when NO value of `t` is a scalar — every arm of a union has to be
 * collection-like. (`isScalarType` of a union is the dual "every arm is a
 * scalar", which is not the question here.) A wide type (`any`,
 * `expression`, `value`) admits scalars, so it does not exclude them, even
 * though `isScalarType` reads it as "not scalar" (a parameter declared with
 * it receives a collection whole). */
function excludesEveryScalar(t: Type): boolean {
  if (isWideParameterType(t)) return false;
  if (typeof t === 'object' && t.kind === 'union')
    return t.types.every((m) => excludesEveryScalar(m));
  return !isScalarType(t);
}

/**
 * The signature type of a bare parameter that the body CONSUMES WHOLE, or
 * `undefined` when no use of the parameter does.
 *
 * A parameter with no declared type binds its argument whole (P1 of
 * `docs/plans/2026-11-28-parameter-binding-model.md`): the function applied
 * to a list gives the same value as its body with that list in place of
 * the parameter. The type that the uses give the parameter types the body
 * and the printed signature only. This function gives that type for a
 * parameter that a use reads as one data set: the body of
 * `function h(xs) { mean(xs) }` reads a list argument as one data set, so
 * the slot of `xs` admits a collection, and `h([1, 2, 3])` is `2`. A
 * parameter that is used both whole and element-wise (`mean(xs) + xs`) is
 * consumed whole too: the element-wise use broadcasts inside the body, and
 * `h([1, 2, 3])` is `[3, 4, 5]`.
 *
 * A use is WHOLE only when all of these hold:
 * - The operand REACHES the parameter: it is the parameter itself, or an
 *   application of an element-wise (`broadcastable`) operator with such an
 *   operand (`mean(xs^2)`, `variance(xs - c)`): with the list bound whole,
 *   the element-wise operator maps over it and the reducer reads the
 *   result, the mean of the squares. The compiled form of such a function
 *   follows: a call with a list argument at the lifted slot compiles a
 *   helper specialized to the argument's list type, whose body maps the
 *   element-wise operators over the array,
 *   so the two routes agree.
 * - The operand is the ONLY operand of that application: `mean(xs)`
 *   counts, `mean(x, 1)`, `max(x, 0)` and `hypot(x, 1)` do not. With several
 *   operands the operator reads each operand as one datum.
 * - The operator is not element-wise (`broadcastable`), and its declared
 *   slot type has a collection arm. A tuple, record or function arm does not
 *   count: a tuple is a point or a color read as one atomic value, which the
 *   broadcast never descends into. A slot typed only by a top type (`value`,
 *   `any`) does not count either: those are containers and structural
 *   operators such as `List`, `Tuple` or `Equal`, which hold any value as one
 *   element. The exceptions are
 *   the operators in {@link TOP_SLOT_WHOLE_COLLECTION_OPERATORS}.
 * - The operator is not `Norm`. Its slot (`number | tensor | tuple |
 *   list<tuple>`) has collection arms, but `Norm` gives one norm per point
 *   of a list of points: with `d(p) = norm(p)`, `d([(3, 4), (6, 8)])` is
 *   `[5, 10]`.
 *
 * So the operators covered are `Mean`, `Median`, `Variance`,
 * `StandardDeviation`, `Mode`, `Quartiles`, `Max`, `Min`, `GCD`, `LCM`,
 * `Sum`, `Product`, `Flatten`, `ListFrom`, `SetFrom` and `TupleFrom`.
 *
 * The returned slot is the unreduced union `collection<any> | value`. The
 * collection arm says that the slot admits a collection, which it binds
 * whole. The `value` arm admits
 * every argument the unlifted `unknown` slot admitted: the type the body's
 * uses infer for the parameter (often `real`) is not an argument contract,
 * so a point, a complex number or a string is still accepted and reaches
 * the body as before. Reducing the union would give `value`, which reads as
 * a scalar slot.
 *
 * A parameter with a declared type is never lifted: it is not a bare symbol
 * (it is a `Typed` operand of the `Function` literal), so this function
 * returns `undefined` for it and the declaration is the slot.
 *
 * Limitations:
 * - A parameter that the body writes (`Assign(n, …)`, at any depth) is never
 *   lifted, and no use of it is evidence, before or after the write.
 * - A copy of the parameter into a local is not a use of the parameter: in
 *   `function h(xs) { let ys = xs; mean(ys) }` the slot of `xs` is not
 *   lifted (the call `h([1, 2, 3])` still binds the list whole, and is
 *   `2`). A call to another user function is a
 *   use like any other: `k(xs) = h(xs)` is lifted when the slot of `h` is lifted, because
 *   that slot then has a collection arm. It is the only way the lift reaches
 *   through a function, and it reads the signature of `h` as it is when the
 *   signature of `k` is derived. A name declared with a signature, or
 *   declared `function` and assigned a literal or an operator, is read
 *   through its value definition ({@link calledValueSlotArm}). With `ce.assign()`, both definition orders
 *   give the same result: the definition of `h` derives the signature of
 *   `k` again (`repairProvisionalDependents()`, `provisional-repair.ts`). In a
 *   `Block`, `h` is read through the definition that the call dispatches to
 *   when the signature of `k` is derived ({@link calledOperatorDefinition}),
 *   and the `Assign` of `h` derives the signature of `k` again when an
 *   earlier statement of the same run of the block assigned `k`
 *   (`afterFunctionAssignment()`, `function-utils.ts`), so both orders give
 *   the same result there too. Two cases still depend on the order: a `k`
 *   with an annotated parameter, whose signature is derived from the type
 *   of its literal when it is assigned, and an `Assign` of `h` that is not
 *   a statement of the same list (inside an `If` or a nested `Block`). The
 *   tests in `test/compute-engine/binding/whole-collection-parameter.test.ts` pin
 *   both orders.
 * - A local of the body assigned a function literal before the call
 *   (`let h = (t) => count(t)` or `h = (t) => count(t)`, then `h(xs)`) is
 *   read through the record of that literal, made when the walk meets the
 *   assignment ({@link literalFirstSlotCollectionArm}): the call has no
 *   definition to read, because the signature of the enclosing function is
 *   derived before its body runs. The record is the last literal assigned
 *   to the name before the call in the order of the body. A record made
 *   inside a nested function literal or block ends with it. A plain
 *   assignment there (`h = …` in a branch of an `If`) also removes the
 *   record that the name had before, so a call after the `If` gives no
 *   evidence through it.
 *   `localFunctions` holds the records of an enclosing
 *   body, read when the body of one of its literals is walked (the chain
 *   `h = …; q = (a) => h(a)`).
 * - An operator whose signature is an overload set (an intersection of
 *   arms, such as `Take` and `Drop`) is not read. Those two check their
 *   operands with their own validation. A function defined by clauses has
 *   such a signature too, and it is read: the slot has the collection arms
 *   of every clause. With `h` defined by the clauses `xs ↦ xs + 10` and
 *   `xs ↦ Mean(xs)`, `k(xs) = h(xs)` gives `2` for `k([1, 2, 3])`, as
 *   `h([1, 2, 3])` does.
 */
export function wholeCollectionParameterType(
  param: Expression | undefined,
  body: Expression | undefined,
  localFunctions?: ReadonlyMap<string, Type>
): Type | undefined {
  if (param === undefined || body === undefined || !isSymbol(param))
    return undefined;
  const binding = param.valueDefinition;
  if (binding === undefined) return undefined;
  // A use of a parameter that the body writes describes no argument: the
  // boxing of the literal makes its type `unknown` for the same reason.
  if (isAssignedLocal(binding)) return undefined;

  // The locals of the body assigned a function literal whose first slot
  // has a collection arm, with that arm. When the body is boxed, the call
  // `h(xs)` is bound to the body-local placeholder of `h`, which has no
  // definition yet, so the call gives no evidence through a definition.
  // The record is copied from `localFunctions`: the locals of an enclosing
  // body that are visible here (the chain `let q = (a) => h(a)`).
  const localFunctionArms = new Map<string, Type>(localFunctions);
  // The local function names that an enclosing inner function literal binds
  // as its own parameters: inside it, that name is the inner parameter, not
  // the local function.
  let shadowed = new Set<string>();
  // Whether `e` reaches the parameter: it is the parameter, or an
  // element-wise (`broadcastable`) application with an operand that does
  // (`xs^2`, `xs - c`). A bound symbol is matched by its binding. A RAW
  // symbol (one with no binding: the operands of a canonical `Declare` are
  // held raw) is matched by name. The answer for an application is
  // memoized, so a shared subexpression is walked once.
  const reached = new Map<Expression, boolean>();
  const reaches = (e: Expression): boolean => {
    if (isSymbol(e))
      return e.valueDefinition === undefined
        ? e.symbol === param.symbol
        : e.valueDefinition === binding;
    if (!isFunction(e)) return false;
    const def = e.operatorDefinition;
    if (def === undefined || !def._mapsEveryOperand) return false;
    const known = reached.get(e);
    if (known !== undefined) return known;
    const result = e.ops.some(reaches);
    reached.set(e, result);
    return result;
  };

  // A shared subexpression is walked once.
  const seen = new Set<Expression>();
  const arms: Type[] = [];
  // A nested function literal or block is a scope: a helper that it
  // declares with `let` (`if c { let h = (t) => count(t) }`) is not the
  // local `h` of the body after it, so the records are put back as they
  // were when the walk leaves it. A plain assignment (`h = …`) in it can
  // write the local of the body, but only when the branch runs or the
  // literal is called, so after the scope the name has no record, and a
  // call of it gives no evidence. `scopeWrites` holds the names that a
  // plain assignment wrote in each scope that the walk is in.
  const scopeWrites: Set<string>[] = [];
  const visit = (expr: Expression): void => {
    if (!isFunction(expr, 'Function') && !isFunction(expr, 'Block')) {
      visitNode(expr);
      return;
    }
    const outer = [...localFunctionArms];
    // A local of this block hides any helper with the same name in the
    // enclosing block, including in the initializer of another local.
    if (isFunction(expr, 'Block'))
      for (const [name] of outer)
        if (expr.localScope?.bindings.has(name)) localFunctionArms.delete(name);
    const writes = new Set<string>();
    scopeWrites.push(writes);
    visitNode(expr);
    scopeWrites.pop();
    localFunctionArms.clear();
    for (const [name, arm] of outer) localFunctionArms.set(name, arm);
    for (const name of writes) {
      localFunctionArms.delete(name);
      scopeWrites.at(-1)?.add(name);
    }
  };
  const visitNode = (expr: Expression): void => {
    if (seen.has(expr)) return;
    const ops = walkedOperands(expr);
    if (ops === undefined) return;
    seen.add(expr);
    if (!isFunction(expr)) {
      for (const value of ops) visit(value);
      return;
    }
    // `h := …` is an `Assign`; the canonical `let h = …` of a block is a
    // `Declare` whose second operand is a dictionary with the entry
    // `value: …`.
    if (
      (expr.operator === 'Assign' || expr.operator === 'Declare') &&
      expr.nops === 2 &&
      isSymbol(expr.op1)
    ) {
      const value =
        expr.operator === 'Assign' ? expr.op2 : declaredValueOf(expr.op2);
      const local = expr.op1;
      // A local assigned a function literal (`let h = (t) => count(t)` or
      // `h = (t) => count(t)`) records the collection arm of the first slot
      // of that literal, read now, so that a later `h(xs)` reads it. Any
      // other value assigned to the name removes the record.
      localFunctionArms.delete(local.symbol);
      if (expr.operator === 'Assign') scopeWrites.at(-1)?.add(local.symbol);
      if (isFunction(value, 'Function')) {
        const arm = literalFirstSlotCollectionArm(value, localFunctionArms);
        if (arm !== undefined) localFunctionArms.set(local.symbol, arm);
      }
    }
    if (expr.nops === 1 && reaches(expr.op1)) {
      // A call bound to an operator definition (a library operator, or a
      // function declared with `function h(t) { … }`) is not a call of a
      // local assigned a literal, so it reads that definition.
      const localArm =
        expr.operatorDefinition !== undefined || shadowed.has(expr.operator)
          ? undefined
          : localFunctionArms.get(expr.operator);
      if (localArm !== undefined) arms.push(localArm);
      else {
        const def = expr.operatorDefinition ?? calledOperatorDefinition(expr);
        const arm =
          def === undefined
            ? calledValueSlotArm(expr)
            : wholeCollectionSlotArm(expr.operator, def);
        if (arm !== undefined) arms.push(arm);
      }
    }
    if (expr.operator === 'Function') {
      const names = expr.ops
        .slice(1)
        .flatMap((p) => functionLiteralParameterNames(p))
        .filter((n) => localFunctionArms.has(n));
      if (names.length > 0) {
        const outer = shadowed;
        shadowed = new Set([...outer, ...names]);
        for (const op of expr.ops) visit(op);
        shadowed = outer;
        return;
      }
    }
    for (const op of ops) visit(op);
  };
  visit(body);
  if (arms.length === 0) return undefined;
  return { kind: 'union', types: [widenAll(arms), 'value'] };
}

/**
 * The collection type of the slot that the bare parameter `param` fills
 * when the body `body` is one application of a function literal to which
 * `param` is passed as an argument, or `undefined`.
 *
 * The deferred residual of a partial application has this form: with
 * `F = (x, p) ↦ x + p[1] + p[2]`, `F(1)` is `(_1) ↦ Apply(F, 1, _1)`, where
 * `F` is the literal (`makeLambda` in `function-utils.ts`). The only use of
 * `_1` is an argument of `Apply`, so the other rules find no collection use
 * of it. The parameter takes the slot type that the same rules give to the
 * parameter of the called literal at its position (`p` here), so the
 * residual types its slot as the full call does: `Apply(F(1), [2, 3])` and
 * `F(1, [2, 3])` both bind the list whole to `p`, and are `6`. Like the
 * other inferred slot types, it is not an annotation, and an argument is
 * not validated against it.
 *
 * The parameter must be one operand of the application, and must not occur
 * in another operand. An operand before it that is a `Spread`, or a slot of
 * the called literal that is a rest parameter or an annotated or a
 * destructuring parameter, gives `undefined`.
 */
function forwardedCollectionParameterType(
  param: Expression | undefined,
  body: Expression | undefined
): Type | undefined {
  if (param === undefined || body === undefined || !isSymbol(param))
    return undefined;
  // The application, inside the scoped `Block` of the body and the
  // return-type marker of the literal.
  let call = body;
  while (
    (isFunction(call, 'Block') && call.nops === 1) ||
    (isFunction(call, 'Typed') && call.nops === 2)
  )
    call = call.op1;
  if (!isFunction(call, 'Apply') || !isFunction(call.op1, 'Function'))
    return undefined;
  const callee = call.op1;
  const operands = call.ops.slice(1);
  const isParam = (op: Expression): boolean =>
    isSymbol(op) &&
    (op.valueDefinition !== undefined
      ? op.valueDefinition === param.valueDefinition
      : op.symbol === param.symbol);
  const at = operands.findIndex(isParam);
  if (at < 0) return undefined;
  if (operands.slice(0, at).some((op) => isFunction(op, 'Spread')))
    return undefined;
  if (
    operands.some(
      (op, i) => i !== at && !isParam(op) && op.symbols.includes(param.symbol)
    ) ||
    operands.filter(isParam).length !== 1
  )
    return undefined;
  const calleeParams = callee.ops.slice(1);
  const restAt = restParameterIndex(calleeParams);
  if (restAt >= 0 && at >= restAt) return undefined;
  const slot = calleeParams[at];
  if (slot === undefined || !isSymbol(slot)) return undefined;
  const calleeBody = functionLiteralBody(callee);
  return (
    inferredCollectionParameterType(slot) ??
    wholeCollectionParameterType(slot, calleeBody) ??
    forwardedCollectionParameterType(slot, calleeBody)
  );
}

/**
 * The `value` entry of the dictionary operand of a canonical `Declare`
 * (`Declare(ys, {value: xs})`, the form of `let ys = xs` in a block: the
 * operand is a dictionary VALUE, written `Dictionary(KeyValuePair("value",
 * xs))` in MathJSON), or `undefined` when there is none.
 */
function declaredValueOf(spec: Expression): Expression | undefined {
  if (isDictionary(spec)) return spec.get('value');
  if (!isFunction(spec, 'Dictionary')) return undefined;
  for (const entry of spec.ops) {
    if (!isFunction(entry, 'KeyValuePair') || entry.nops !== 2) continue;
    const key = entry.op1;
    if (isString(key) && key.string === 'value') return entry.op2;
  }
  return undefined;
}

/**
 * The operator definition that the application `expr` dispatches to now,
 * when its operator name is bound to a VALUE definition, or `undefined`.
 *
 * A function that a `Block` assigns (`Assign(h, t ↦ Count(t))`) has no
 * definition when the block is boxed: the call `h(a)` in the body of a
 * second function of the same block is bound to the block-local value
 * placeholder of `h`, which has no value and no type. When the `Assign`
 * runs, it gives `h` an OPERATOR definition, and the evaluation of `h(a)`
 * dispatches through that definition (`applyFunctionLiteralWith()`,
 * `boxed-function.ts`). The same lookup here lets the signature of the
 * second function read the slot of `h`: with
 * `Block(Assign(h, t ↦ Count(t)), Assign(q, a ↦ h(a)), q([1, 2]))`, the slot
 * of `a` takes the collection arm of the slot of `t`, as it does when
 * `ce.assign()` defines both functions.
 *
 * The lookup reads the definitions in the current scope chain, so the
 * result depends on the time the signature is derived. When the callee has
 * no operator definition at that time (`h` is assigned AFTER `q` in the
 * block), the call gives no evidence, and the slot keeps the type of the
 * other uses until the `Assign` of `h` derives the signature of `q` again
 * (`afterFunctionAssignment()`, `function-utils.ts`).
 */
function calledOperatorDefinition(
  expr: Expression
): BoxedOperatorDefinition | undefined {
  const own = expr.valueDefinition;
  if (own === undefined) return undefined;
  const binding = callableBindingInContext(expr.engine, expr.operator, {
    value: own,
  });
  return binding !== undefined && 'operator' in binding
    ? binding.operator
    : undefined;
}

/**
 * The collection arm of the first slot of the function that the call `expr`
 * reads through a VALUE definition, or `undefined` when that slot has none.
 *
 * A name declared with a signature (`ce.declare('S', '(x: list) -> real')`,
 * or the type that a document gives a function row), or declared `function`
 * and assigned a literal, is a value definition, not an operator
 * definition, so {@link calledOperatorDefinition} finds nothing. The slot is
 * read from the declared signature, or, for a name declared `function`, from
 * the type of the function it holds now, as a call of the name is checked
 * (`calleeSignatureType()`, `box.ts`). Without it, `T(x) = S(x)` with
 * `S(x) = Mean(x)` kept an `unknown` slot, and `T([1, 2, 6])` was applied to
 * each element and gave `[1, 2, 6]`, where the same functions defined by
 * `ce.assign()` alone give `3` (CE-1696).
 */
function calledValueSlotArm(expr: Expression): Type | undefined {
  const def = expr.valueDefinition;
  if (def === undefined) return undefined;
  const declared = resolveTypeAlias(def.type.type);
  const wildcard = isWildcardFunctionType(declared);
  if (wildcard && def._programVariable) return undefined;
  // A name that holds an operator (`S := Norm`) is read as that operator, so
  // its exceptions (`Norm`, a broadcastable operator) still hold.
  const held = def._programVariable ? undefined : def.value;
  if (isSymbol(held) && held.operatorDefinition !== undefined)
    return wholeCollectionSlotArm(held.symbol, held.operatorDefinition);
  return firstSlotCollectionArm(
    wildcard ? held?.type.type : declared,
    undefined
  );
}

/**
 * The collection arm of the first slot of the function literal `literal`,
 * or `undefined` when that slot has none.
 *
 * It is the evidence that a call `h(xs)` gives when a function body assigns
 * the literal to the local `h` (`let h = (t) => count(t)` or
 * `h = (t) => count(t)`) before the call. The signature of the enclosing
 * function is derived when that function is defined, before its body runs,
 * so the call is bound to the body-local placeholder of `h`, which has no
 * definition, and {@link calledOperatorDefinition} finds none. With this
 * evidence, the slot of `xs` in
 * `function f(xs) { let h = (t) => count(t); h(xs) }` admits a collection,
 * as it does when `h` is declared with `function h(t) { count(t) }`; in both
 * cases `f([1, 2])` binds the list whole and is `2`.
 *
 * The slot is first read from the declared signature of the literal, or
 * from its parameter slots ({@link functionLiteralParameterSlots}), which
 * cover a declared parameter type and the rules of {@link
 * wholeCollectionParameterType} for a bare parameter. Neither reads the type
 * of the body of the literal, so the walk can run while an enclosing call
 * is being boxed. When the body of the
 * literal calls another local function of the same enclosing body (the chain
 * `let h = …; let q = (a) => h(a)`), the type of the literal does not know
 * the local, so a bare parameter is read again with `localFunctions`, the
 * records of the locals assigned before the literal. A record whose name is
 * a parameter of the literal is left out: inside the literal, that name is
 * the parameter.
 */
function literalFirstSlotCollectionArm(
  literal: Expression,
  localFunctions: ReadonlyMap<string, Type>
): Type | undefined {
  // A literal held raw (not canonical) has no type to read.
  if (!isFunction(literal, 'Function') || !literal.isCanonical)
    return undefined;
  const declared = functionLiteralDeclaredSignature(literal);
  if (declared !== undefined)
    return firstSlotCollectionArm(declared, undefined);
  const body = functionLiteralBody(literal);
  if (body === undefined) return undefined;
  const slot = functionLiteralParameterSlots(literal, body)?.[0];
  if (slot === undefined) return undefined;
  const arm = collectionArm(slot.type);
  if (arm !== undefined || localFunctions.size === 0) return arm;
  const params = literal.ops.slice(1);
  const target = optionalParameterTarget(params[0]);
  if (target === undefined || !isSymbol(target)) return undefined;
  const ownNames = new Set(
    params.flatMap((p) => functionLiteralParameterNames(p))
  );
  const visible = new Map(
    [...localFunctions].filter(([name]) => !ownNames.has(name))
  );
  if (visible.size === 0) return undefined;
  const t = wholeCollectionParameterType(target, body, visible);
  return t === undefined ? undefined : collectionArm(t);
}

/**
 * The operators whose slot type is a top type (`value` or `any`) but that
 * read a collection operand WHOLE: `Flatten`, `SetFrom` and `TupleFrom` take
 * the elements of the collection. Their signatures cannot say so: a slot
 * written `collection<any> | value` does mark the collection arm, but a FREE
 * symbol at that slot is then narrowed to that union, and an arithmetic use
 * of the symbol (`x + 1`) is then typed as a collection instead of `number`.
 * So the fact is recorded here, where only the signature of a user function
 * reads it.
 *
 * `Max`, `Min`, `GCD`, `LCM`, `Sum`, `Product` and `ListFrom` read a
 * collection operand whole too, and are listed. A compiled call with a list
 * argument at a lifted slot compiles a helper specialized to the argument's
 * list type, which reduces the array; where no such helper can be emitted the
 * compilation declines and the interpreter answers, so the two routes
 * agree. `SetFrom` and `TupleFrom` have no JavaScript lowering, and
 * `Flatten` declines an operand that is not typed as an indexed collection.
 */
const TOP_SLOT_WHOLE_COLLECTION_OPERATORS: ReadonlySet<string> = new Set([
  'Flatten',
  'SetFrom',
  'TupleFrom',
  'Max',
  'Min',
  'GCD',
  'LCM',
  'ListFrom',
  // `Sum(L)` and `Product(L)` with one operand reduce the collection; their
  // slot is `any` because the operand is a body under `Limits` otherwise.
  'Sum',
  'Product',
]);

/**
 * The collection arm of the slot that the LONE operand of an application of
 * `operator` (whose definition is `def`) fills, when that operand is consumed
 * WHOLE; `undefined` when the operand is element-wise or the slot has no
 * collection arm. See {@link wholeCollectionParameterType} for the rule.
 */
function wholeCollectionSlotArm(
  operator: string,
  def: BoxedOperatorDefinition
): Type | undefined {
  if (def._mapsEveryOperand || operator === 'Norm') return undefined;
  const sig = def.signature?.type;
  // The signature of a function defined by several clauses is the
  // intersection of the clause signatures. A call of the function binds a
  // list argument whole, so the slot has the union of the collection arms
  // of the clauses.
  // A library operator with an overload set (`Take`, `Drop`) is not read.
  if (
    def.isUserFunctionDefinition &&
    typeof sig === 'object' &&
    sig.kind === 'intersection'
  ) {
    const arms = sig.types
      .map((arm) => firstSlotCollectionArm(arm, operator))
      .filter((arm): arm is Type => arm !== undefined);
    return arms.length === 0 ? undefined : widenAll(arms);
  }
  return firstSlotCollectionArm(sig, operator);
}

/**
 * The collection arm of the first slot of the signature `sig`, or
 * `undefined`. `operator` is the name of the operator that has this
 * signature, or `undefined` for a function literal: a slot typed `value` or
 * `any` counts as a collection arm only for the operators in
 * {@link TOP_SLOT_WHOLE_COLLECTION_OPERATORS}.
 */
function firstSlotCollectionArm(
  sig: Type | undefined,
  operator: string | undefined
): Type | undefined {
  if (sig === undefined || typeof sig === 'string' || sig.kind !== 'signature')
    return undefined;
  const slot = signatureSlotType(sig, 0);
  if (slot === undefined) return undefined;
  const t = substituteDeclaredBounds(sig.typeParams, slot);
  if (
    (t === 'value' || t === 'any') &&
    operator !== undefined &&
    TOP_SLOT_WHOLE_COLLECTION_OPERATORS.has(operator)
  )
    return { kind: 'collection', elements: 'any' };
  return collectionArm(t);
}

/**
 * The union of the members of `t` that are collection types, or
 * `undefined` when no member is one.
 */
function collectionArm(t: Type): Type | undefined {
  const members = typeof t === 'object' && t.kind === 'union' ? t.types : [t];
  // A wide arm (`any`, `expression`, `value`) is not a collection arm:
  // `isScalarType` reads it as "not scalar" only because a parameter
  // declared with it receives a collection whole. The listed operators
  // above are the only ones whose wide slot is read as a whole collection.
  // A slot declared `broadcastable<T>` is not one either: the callee maps a
  // list there, so the call is no evidence that the argument is a
  // collection (and `T` can be a type variable of the callee's signature).
  const collections = members.filter(
    (m) =>
      !isWideParameterType(m) &&
      !hasBroadcastableArm(m) &&
      !isScalarType(m) &&
      !isSubtype(m, 'function') &&
      !isTupleOrTupleUnionShapedType(m) &&
      !isRecordOrRecordUnionShapedType(m)
  );
  return collections.length === 0 ? undefined : widenAll(collections);
}

/**
 * The signature of the function literal `expr` as a call site reads it
 * (`functionLiteralSignatureType()`). The type of an occurrence is read
 * through the definition that its name
 * resolves to in the current context, so the parameter and result types
 * are derived in the scope that the literal is written in, as its
 * evaluation reads that scope: with a global `P: list<real>` and
 * `angle := t ↦ P`, the result of `angle` read inside the body of a
 * function whose parameter is named `P` is still `list<real>`. The effects
 * are read from the scope the literal was boxed in, wherever they are
 * computed (`walkHome`).
 */
export function functionLiteralCallSignatureType(expr: Expression): Type {
  const ce = expr.engine;
  if (!isFunction(expr)) return functionLiteralSignatureType(expr);
  const body = expr.ops[0];
  const written = body?.isScoped ? body.localScope?.parent : undefined;
  if (!written || written === ce.context?.lexicalScope)
    return functionLiteralSignatureType(expr);
  // The scope of the literal first: the types that its derivation caches on
  // the body are those of that scope.
  const there = ce._inScope(written, () => functionLiteralSignatureType(expr));
  if (
    typeof there === 'object' &&
    there.kind === 'signature' &&
    there.typeParams === undefined
  ) {
    // The shape comes from the written scope; only effects are needed here.
    const effects = functionLiteralArrowEffects(expr);
    const { effects: _effects, ...shape } = there;
    return effects === undefined ? shape : { ...shape, effects };
  }
  const here = functionLiteralSignatureType(expr);
  if (
    typeof here !== 'object' ||
    here.kind !== 'signature' ||
    typeof there !== 'object' ||
    there.kind !== 'signature'
  )
    return here;
  const { effects: _effects, ...shape } = there;
  return here.effects === undefined
    ? shape
    : { ...shape, effects: here.effects };
}

/**
 * The parameters of the signature that `functionLiteralCallSignatureType()`
 * gives for the `Function` literal `expr` (the argument slots, the optional
 * slots and the variadic tail, derived in the scope the literal is written
 * in), with the result `any` and no effects. It does not read the type of the
 * body, so a check of the arguments of a call does not type the body.
 *
 * `undefined` when `expr` is not a valid `Function` literal, or when it has a
 * full-signature marker (a generic literal states its parameters there): the
 * caller reads the type of the literal.
 */
export function functionLiteralParameterSignature(
  expr: Expression
): Type | undefined {
  if (!isFunction(expr, 'Function') || !expr.isValid) return undefined;
  if (functionLiteralDeclaredSignature(expr) !== undefined) return undefined;
  const body = functionLiteralBody(expr);
  if (body === undefined) return undefined;
  const ce = expr.engine;
  const paramOps = expr.ops.slice(1);
  const build = (): Type => ({
    kind: 'signature',
    ...signatureArgumentsOfSlots(
      paramOps,
      functionLiteralParameterSlots(expr, body)
    ),
    ...restParameterSignatureTail(paramOps),
    result: 'any',
  });
  const scoped = expr.ops[0];
  const written = scoped?.isScoped ? scoped.localScope?.parent : undefined;
  return withStaticTypingView(ce, () =>
    written && written !== ce.context?.lexicalScope
      ? ce._inScope(written, build)
      : build()
  );
}

/** A bare parameter keeps its name for named calls. Its default has no
 * bearing on its type. Indexing (`v[1]`) can infer a collection directly.
 * A whole-collection use (`Mean(v)`) can lift a slot beyond the type used
 * to box the body, so `liftedSlotsResult` checks the result under it too.
 * Only the literal's arrow follows a parameter forwarded to another literal.
 */
export function inferredParameterSlot(
  param: Expression | undefined,
  body: Expression,
  source: 'literal' | 'definition'
): { name?: string; type: Type; lifted?: boolean } {
  if (param === undefined) return { type: 'unknown' };
  const target = optionalParameterTarget(param);
  const name = inferredSignatureParameterName(param);
  const evidence = inferredCollectionParameterType(target);
  let lifted: Type | undefined;
  if (evidence === undefined) {
    lifted = wholeCollectionParameterType(target, body);
    if (lifted === undefined && source === 'literal')
      lifted = forwardedCollectionParameterType(target, body);
  }
  const type: Type = evidence ?? lifted ?? 'unknown';
  const slot = name !== undefined ? { name, type } : { type };
  return lifted !== undefined ? { ...slot, lifted: true } : slot;
}

/**
 * The positional parameter slots of the `Function` literal `expr` with the
 * body `body`, or `undefined` when it has none. A rest parameter is not a
 * slot: `restParameterSignatureTail()` gives its variadic tail.
 *
 * This reads the parameters and the structure of the body, never the body's
 * type, so it can run while an enclosing call is being boxed.
 */
export function functionLiteralParameterSlots(
  expr: Expression,
  body: Expression
): { name?: string; type: Type; lifted?: boolean }[] | undefined {
  const params = functionLiteralParameters(expr);
  // Parameter slots: an annotated param carries its declared type, named
  // (`x: integer`); a bare param is `unknown` and keeps its name, so that a
  // named call can find the slot (`inferredSignatureParameterName`). The Type
  // OBJECT is carried through — never serialized and re-parsed: an annotation may name
  // a SCOPE-LOCAL type (resolved when the literal was canonicalized), and a
  // text round-trip here — possibly after that scope popped — either threw
  // `Unknown type` or silently dropped the annotation. Same hazard class as
  // the inferred-signature fix in `boxed-operator-definition.ts`.
  const paramOps = isFunction(expr, 'Function') ? expr.ops.slice(1) : [];
  // A REST parameter (`(a, ...rest) => …`) is not a positional slot: it
  // absorbs every argument from its position onwards, so it leaves the
  // signature's argument list and becomes the variadic tail.
  const restOp = restParameterIndex(paramOps);
  const fixedParams = restOp < 0 ? params : params.slice(0, restOp);
  if (fixedParams.length === 0) return undefined;
  return fixedParams.map((p, i) => {
    if (p.type !== undefined) return { name: p.name, type: p.type };
    // A DESTRUCTURING parameter (`((p, q)) => …`) states its own slot: the
    // tuple shape its pattern will match. See `destructuringParameterType`
    // for why the slot must not read as a bare `unknown` scalar.
    if (paramOps[i] !== undefined && isDestructuringParameter(paramOps[i]))
      return { type: destructuringParameterType(paramOps[i]) };
    return inferredParameterSlot(paramOps[i], body, 'literal');
  });
}

/** The number of `liftedSlotsResult` calls that are typing a body again. */
let liftDepth = 0;

/**
 * The result `result` of the function literal `literal`, joined with the
 * result of its body under the types of its `lifted` slots: the slots that
 * take a collection the body was not typed with (a parameter passed whole
 * to another function, `wholeCollectionParameterType`). The body was typed
 * with such a parameter at the arm its own uses give, and a list there can
 * change the result. With `S(x) := Mean(x)` and `T(x) := S(x) + x`, the body
 * of `T` is a `number` for a number `x`, and `T([1, 2, 6])` is the list
 * `[4, 5, 9]` (CE-1701). The body is typed again with the lifted slots
 * stamped on its parameters (`resultUnderDeclaredParameters`), as the body
 * `Mean(x) + x` written directly is typed. `result` when no slot is lifted.
 */
export function liftedSlotsResult(
  literal: Expression,
  slots: ReadonlyArray<{ type: Type; lifted?: boolean }> | undefined,
  result: Type
): Type {
  // An open result (`unknown`, a recursive function with no guess) stays
  // open.
  if (result === 'unknown' || !isFunction(literal, 'Function')) return result;
  // Only a parameter that the body typed as a scalar: a body that reads it
  // as a collection itself (`Mean(x) + x`) was typed with that arm.
  const params = literal.ops.slice(1);
  const lifts = (a: { lifted?: boolean }, i: number): boolean => {
    if (a.lifted !== true || params[i] === undefined) return false;
    const target = optionalParameterTarget(params[i]);
    return isSymbol(target) && isScalarType(target.type.type);
  };
  if (slots === undefined || !slots.some(lifts)) return result;
  // A literal met while another is typed again is not typed again itself:
  // a chain of literals that each pass their parameter whole to the next
  // (`a1 ↦ (a0 ↦ Map(…, a0))(a1)`, …) typed each body again at every level
  // above it, and the time doubled with each level. Its result is `any`,
  // which holds every value.
  if (liftDepth > 0) return 'any';
  // The body is typed again with the COLLECTION arms of the slot only
  // (`collection<number>` of `collection<number> | value`): `result`
  // already describes the scalar arm, and a `value` arm would make every
  // operation on the parameter `value`.
  const collectionArms = (t: Type): Type => {
    const r = resolveTypeAlias(t);
    if (typeof r !== 'object' || r.kind !== 'union') return t;
    const arms = r.types.filter((m) => isSubtype(m, 'collection'));
    return arms.length === 0
      ? t
      : arms.length === 1
        ? arms[0]
        : { kind: 'union', types: arms };
  };
  let lifted: Type | undefined;
  liftDepth += 1;
  try {
    lifted = resultUnderDeclaredParameters(literal.engine, literal, {
      kind: 'signature',
      args: slots.map((a, i) =>
        lifts(a, i) ? { type: collectionArms(a.type) } : { type: 'unknown' }
      ),
      result: 'unknown',
    });
  } finally {
    liftDepth -= 1;
  }
  // A literal that cannot be typed again with its slots stamped (a
  // parameter with a default value, a rest parameter) gives `any`: the body
  // is not typed under the collection, and `result` does not hold it.
  if (lifted === undefined) return 'any';
  if (isSubtype(lifted, result)) return result;
  return widenTypes(result, lifted);
}

export function functionLiteralSignatureType(expr: Expression): Type {
  const body = functionLiteralBody(expr);
  // A `Function` with no body (raw input held unbound by `Hold`) has no
  // signature to build: it is an error value, not a throw (CE-106).
  if (body === undefined) return 'error';

  // Result type: an explicit return-type ascription (the §4.2 marker) is
  // used verbatim, bypassing the widening rule. A Block's type is its last
  // statement's type, so `body.type` already surfaces the ascribed return.
  const ascribedReturn = functionLiteralReturnType(expr);
  // A FULL-SIGNATURE marker (`docs/EFFECTS-MODEL.md`, "Epsil surface") is the
  // trap here: `Typed`'s type handler surfaces the ascribed type verbatim, and
  // a Block's type is its last statement's, so `body.type` IS that whole
  // signature — meaningless as a body type. The last statement's OWN type
  // lives on the marker's first operand.
  const declaredSignature = functionLiteralDeclaredSignature(expr);
  const bodyTypeSource =
    declaredSignature === undefined
      ? body.type
      : functionLiteralReturnMarker(expr)!.op1.type;
  let bodyType: Type =
    declaredSignature !== undefined && ascribedReturn !== undefined
      ? ascribedReturn
      : bodyTypeSource.type;

  const paramOps = isFunction(expr, 'Function') ? expr.ops.slice(1) : [];
  const args = functionLiteralParameterSlots(expr, body);

  // A derived result reads a parameter of type `unknown` in a cell of a list
  // literal as a cell of unknown type, not as a number: `x ↦ [x]` has the
  // result `list`, not `vector<1>`, since `x` can receive any value
  // (`signatureResultType`). An ascribed result is the author's contract and
  // is kept.
  const sourceType = bodyType;
  if (ascribedReturn === undefined)
    bodyType = signatureResultType(
      declaredSignature === undefined
        ? body
        : functionLiteralReturnMarker(expr)!.op1,
      paramOps,
      bodyType
    );

  // The parameters of a bare function literal have unknown type, so a
  // finite-numeric body claim is unsound: the lambda may later be applied to
  // a non-finite argument — `(x ↦ x²)(∞) = +∞` — so widen a finite-numeric
  // result to the top numeric type `number`. (A nullary function has no such
  // parameter, so its exact body type is kept.)
  //
  // The widening fires only when at least ONE parameter slot could actually
  // inject a non-finite value into the body: a slot that stayed `unknown` (it
  // may bind anything), or one whose type overlaps `infinity` or `nan` (a
  // `number` slot, an `infinity` slot). Every other slot is provably unable to
  // bind a non-finite value and so gives the body no way to become non-finite:
  // since the finite-by-default flip the bare numeric names exclude the
  // infinities, so an `integer` parameter cannot bind `∞`; and a NON-numeric
  // slot — `collection`, `string`, `boolean` — is disjoint from the two
  // non-finite tiers as well, so a body such as `Length(r)` over
  // `r: collection` keeps its exact `integer` claim. The test reads the
  // ARROW's slots, computed above, so an inferred slot counts the same as an
  // annotated one.
  if (
    ascribedReturn === undefined &&
    args !== undefined &&
    (bodyType === sourceType
      ? bodyTypeSource.matches('complex')
      : isSubtype(bodyType, 'complex')) &&
    args.some(
      (a) =>
        !provablyDisjoint(a.type, 'infinity') ||
        !provablyDisjoint(a.type, 'nan')
    )
  )
    bodyType = 'number';

  // A DERIVED result type is a storage position: a NUMBER-LITERAL body's
  // type is literal cargo and projects to its tier (`() -> 21` types
  // `() -> integer`, not `() -> 21`; `() -> √2` types `() -> real`, not the
  // enclosure range — ruling O9's second half,
  // 2026-08-23). Any OTHER body keeps its type verbatim: a non-literal
  // body's type is already a stored/derived type (handler results are
  // widened where they are stored), and walking it here could rewrite a
  // NESTED authored contract (an inner ascribed `-> 0` in a returned
  // function literal). An ASCRIBED return is the author's contract and is
  // kept verbatim, literal or not (the same rule that keeps a declared
  // `(0) -> 0` signature).
  const derivedBodyExpr =
    declaredSignature === undefined
      ? body
      : functionLiteralReturnMarker(expr)!.op1;
  if (
    ascribedReturn === undefined &&
    derivedBodyExpr._literalType !== undefined
  )
    bodyType = stripNumericRanges(bodyType);

  if (ascribedReturn === undefined)
    bodyType = joinEarlyReturnTypes(derivedBodyExpr, args, bodyType);

  if (ascribedReturn === undefined && declaredSignature === undefined)
    bodyType = liftedSlotsResult(expr, args, bodyType);

  const effects = functionLiteralArrowEffects(expr);

  // A GENERIC marker (a `where` clause) is the literal's contract of record on
  // every TYPE axis: the clause, the argument types and the result are carried
  // VERBATIM. Under erasure the quantified parameter operands are bare symbols,
  // so the `args` assembled above would read `unknown` and the result would be
  // the body's ground type — both would silently drop the clause. Only the
  // EFFECTS axis is recomputed (`declared ∪ inferred`, above): the literal's own
  // arrow must stay a sound over-approximation even where the declared contract
  // is violated (`docs/EFFECTS-MODEL.md`). A closed polytype is a legal
  // `isPolymorphic` `BoxedType`.
  if (declaredSignature !== undefined && isGenericSignature(declaredSignature))
    return {
      ...declaredSignature,
      ...(effects !== undefined ? { effects } : {}),
    };

  return {
    kind: 'signature',
    // A parameter with a default value is an optional slot that carries the
    // default: `(x, k = 2) => x * k` types `(x: unknown, k: unknown = 2) ->
    // number`.
    ...signatureArgumentsOfSlots(paramOps, args),
    // The rest parameter's variadic tail, so `(a, ...rest) => …` types
    // `(unknown, any*) -> R`.
    ...restParameterSignatureTail(paramOps),
    ...(effects !== undefined ? { effects } : {}),
    result: bodyType,
  };
}

/**
 * The effects on the arrow of the function literal `expr`: the effect slot
 * of its signature type (`functionLiteralSignatureType()`, which calls this
 * function), computed without the types of the parameters and of the body.
 *
 * An inferred empty set is no slot (`undefined`): the author's `pure`
 * spelling is a statement, and inference states nothing
 * (`inferFunctionLiteralEffects()` collapses a `[]` accumulated from an
 * applied stated-pure callback).
 *
 * A full-signature marker states the effects of the arrow, so they join the
 * inferred set: the union keeps a stated `[]` (`[] ∪ undefined = []`,
 * spelled ` pure`) and, where the contract holds (`inferred ⊆ declared`),
 * equals the declared set. Where the contract is violated, the union is a
 * sound over-approximation, and the violation is reported at install time
 * by the definition-annotation check. While the body calls a name with no
 * definition, the stated effects are trusted for that name, as they are by that
 * check (`checkEffectContract()`): only the known effects join them.
 *
 * A literal with no body has the type `error`, which has no effect slot:
 * the result is `undefined`.
 *
 * Call it in the static view of the bindings (`withStaticTypingView()`), as
 * the type computation does, so that both give the same set.
 */
export function functionLiteralArrowEffects(
  expr: Expression
): EffectSet | undefined {
  if (functionLiteralBody(expr) === undefined) return undefined;
  const declaredEffects = functionLiteralDeclaredEffects(expr);
  const walk = inferFunctionLiteralEffects(expr.engine, expr);
  if (declaredEffects === undefined) return walk.effects;
  return unionEffectSets(
    declaredEffects,
    walk.unresolvedHead ? walk.known : walk.effects
  );
}

/**
 * The result type of a function whose body is `body`, whose positional
 * parameter slots are `args` and whose last value has the type `lastType`.
 *
 * A `Return` before the last statement gives the function its operand's
 * value, not the last statement's, so the result is the join of the two:
 * `x ↦ Block(If(x > 1, Return((x, x))), x^2)` gives a pair for `x = 1.5`,
 * and is typed `(unknown) -> number | tuple<number, number>`, not
 * `(unknown) -> number`. A returned value is widened by the rule for the
 * body of a function literal (`functionLiteralSignatureType()`): a finite
 * numeric type is `number` when a parameter can bind a non-finite value.
 * An `unknown` side stays `unknown`: the join would drop it. A `Return` with
 * no operand gives `Nothing`, and the join absorbs `nothing` too, so that
 * arm is added to the union after the join:
 * `x ↦ Block(If(x > 1, Return()), 2x)` is `(unknown) -> nothing | number`.
 *
 * Returns `lastType` when the body has no `Return`. Both the type of a
 * function literal and the signature that is derived when a literal becomes
 * an operator definition (`f(y) := …`, `boxed-operator-definition.ts`) read
 * this, so both include the types of the early `Return` values. The two
 * results can still differ in precision, not in soundness: each caller
 * widens the type of the last value and builds the parameter slots in its
 * own way (the literal widens a finite numeric last value to `number` when
 * a slot can bind a non-finite value; the derived signature does not), and
 * `args` decides the widening of the returned values here.
 */
export function joinEarlyReturnTypes(
  body: Expression,
  args: { type: Type }[] | undefined,
  lastType: Type
): Type {
  const returned = earlyReturnTypes(body).map((t) =>
    args !== undefined &&
    isSubtype(t, 'complex') &&
    args.some(
      (a) =>
        !provablyDisjoint(a.type, 'infinity') ||
        !provablyDisjoint(a.type, 'nan')
    )
      ? ('number' as Type)
      : stripNumericRanges(t)
  );
  if (returned.length === 0) return lastType;
  // The `nothing` arm is kept whether it comes from a `Return()` or from
  // the body itself, a fallthrough to an empty `Block()`:
  // `(c: boolean) ↦ Block(If(c, Return(1)), Block())` is
  // `-> integer | nothing`.
  const all = [lastType, ...returned];
  const values = all.filter((t) => t !== 'nothing');
  if (values.includes('unknown')) return 'unknown';
  const joined: Type = values.length === 0 ? 'nothing' : widenAll(values);
  return all.some((t) => provablyAdmits('nothing', t))
    ? reduceType({ kind: 'union', types: [joined, 'nothing'] })
    : joined;
}

/**
 * Whether the call `e` applies a function value: its head is bound to a
 * definition that holds a value or that declares a type. `Return` is not a
 * library operator: its head is bound, if at all, to the definition that
 * canonicalization infers for an unknown name, which holds no value and
 * whose type is inferred.
 */
function isCallOfFunctionValue(e: Expression): boolean {
  const own = e.valueDefinition;
  return own !== undefined && (own.value !== undefined || !own.inferredType);
}

/**
 * The types of the operands of the `Return` statements of a function body
 * (`nothing` for a `Return` with no operand), outside a nested function
 * literal (whose `Return` leaves that literal) and outside the operand of a
 * quoting operator (`holdClass: 'quote'`, such as `Hold`), which is never
 * run as part of the body.
 *
 * A call of a function-literal parameter named `Return` is not the
 * statement, also when the parameter has no type, and also when it is a
 * parameter of an enclosing literal: the parameter shadows `Return`, and
 * evaluation calls it (`isFunctionLiteralParameter()`). Without this,
 * `Return ↦ 1 + Return()` was typed
 * `(unknown) -> broadcastable<number> | nothing`.
 */
function earlyReturnTypes(body: Expression): Type[] {
  const types: Type[] = [];
  // A subexpression shared by several operands is visited once: a body can
  // be a DAG whose tree has exponentially many paths.
  const seen = new Set<Expression>();
  const visit = (e: Expression): void => {
    if (!isFunction(e) || e.operator === 'Function' || seen.has(e)) return;
    seen.add(e);
    if (e.operatorDefinition?.holdClass === 'quote') return;
    // A call of a function value named `Return` (a parameter declared
    // `() -> real`) is not the statement (`isCallOfFunctionValue`).
    if (
      e.operator === 'Return' &&
      !isCallOfFunctionValue(e) &&
      !isFunctionLiteralParameter(e.valueDefinition)
    )
      types.push(e.nops === 0 ? 'nothing' : e.op1.type.type);
    for (const op of e.ops) visit(op);
  };
  visit(body);
  return types;
}

/** True when a full-signature marker carries a non-empty `where` clause. */
function isGenericSignature(t: FunctionSignature): boolean {
  return (t.typeParams?.length ?? 0) > 0;
}

//
// ── The walk ─────────────────────────────────────────────────────────────────
//

/** What a definition promises about its effects, for
 * {@link checkEffectContract}. */
export interface EffectTerms {
  /** True when the declaration states the effects, also when they are the
   * empty set (`pure`). */
  stated: boolean;
  /** The effects that the declaration states. */
  declared?: EffectSet;
  /** True when a definition that states no effects must not write outside
   * itself (`docs/EFFECTS-MODEL.md`, "Scope is opt-in"). False for a local
   * function, which can write a local of its block, and for a member of a
   * protocol. */
  scopeDefault: boolean;
  /** The name being defined: a call of it in the body adds nothing. Left out
   * where such a call can run another definition of the name. */
  selfName?: string;
}

/** The answer of {@link checkEffectContract}. */
export interface EffectContractCheck {
  /** What the body does. */
  walk: InferredLiteralEffects;
  /** True when the body calls a name with no definition, so that the stated
   * effects are trusted for what that name does. */
  trusted: boolean;
  /** The contract that is broken, the effects that break it, and whether it
   * is the default one. Absent when the literal keeps its contract. */
  refusal?: {
    declared: EffectSet | undefined;
    inferred: EffectSet | undefined;
    scopeDefault: boolean;
  };
}

/**
 * The definition-annotation check: does the function `literal` keep the effects
 * that its definition states? This is the only place that has the rule
 * (`docs/EFFECTS-MODEL.md`, "Definition-annotation check", "Dependency order"
 * and "Scope is opt-in"); a route that defines a function calls it, and reports
 * the refusal in its own way.
 *
 * 1. The effects that the declaration states are the contract. When it states
 *    none, those that the literal states are. When both do, the ones of the
 *    literal must be in the ones of the declaration too.
 * 2. The effects of the body must be in the contract. When the body calls a
 *    name with no definition, what that name does is not known, and the contract
 *    is trusted for it. The effects of the rest of the body
 *    (`InferredLiteralEffects.known`) must still be in the contract.
 * 3. With no contract, a body that is proven to write outside the function is
 *    refused where `scopeDefault` holds.
 *
 * Nothing is thrown: see {@link assertEffectContract}.
 */
export function checkEffectContract(
  ce: ComputeEngine,
  literal: Expression,
  terms: EffectTerms
): EffectContractCheck {
  const own = functionLiteralDeclaredEffects(literal);
  const walk = inferFunctionLiteralEffects(ce, literal, {
    selfName: terms.selfName,
  });

  if (!terms.stated && own === undefined) {
    if (!terms.scopeDefault || !walk.escapingWrite)
      return { walk, trusted: false };
    const { effects: inferred } = walk;
    return {
      walk,
      trusted: false,
      refusal: { declared: undefined, inferred, scopeDefault: true },
    };
  }

  const trusted = walk.unresolvedHead;
  const body = trusted ? walk.known : walk.effects;
  const declared = terms.stated ? terms.declared : own;
  const inferred = terms.stated ? unionEffectSets(own, body) : body;
  if (isEffectSubset(inferred, declared)) return { walk, trusted };
  return {
    walk,
    trusted,
    refusal: { declared, inferred, scopeDefault: false },
  };
}

/** {@link checkEffectContract}, with the refusal thrown as the
 * {@link EffectContractError} of the definition `name`. `declaredAt` is where
 * the contract was stated, for the message. */
export function assertEffectContract(
  ce: ComputeEngine,
  name: string,
  literal: Expression,
  terms: EffectTerms,
  declaredAt?: Expression
): EffectContractCheck {
  const check = checkEffectContract(ce, literal, terms);
  if (check.refusal === undefined) return check;
  const { declared, inferred, scopeDefault } = check.refusal;
  throw new EffectContractError(
    name,
    declared,
    inferred,
    scopeDefault ? undefined : declaredAt,
    scopeDefault
  );
}

/** Whether the effects that the definition `def` states were trusted when its
 * literal was installed, because the literal called a name with no definition.
 * A later definition of that name does not check them. */
export function isContractTrusted(def: object): boolean {
  return (def as { _contractTrusted?: boolean })._contractTrusted === true;
}

/** Mutable accumulator of the walk. */
interface WalkState {
  /** A conditional asks about known effects of running a branch now.
   * Signature inference also counts unknown heads and quoted code. */
  deferredBranch?: boolean;
  effects: EffectSet | undefined;
  readsRandomFrame: boolean;
  draws: boolean;
  unresolvedHead: boolean;
  /** See {@link InferredLiteralEffects.known}. */
  known: EffectSet | undefined;
  escapingWrite: boolean;
  /** True when the walk read an effect set that is lazily DERIVED from the
   * conformance registry — a protocol dispatcher's union over the registered
   * conforming implementations of a bare requirement, or a callee whose own
   * stamp is itself derived. A definition stamped by such a walk must
   * RE-DERIVE rather than freeze: the next conformance can widen the union
   * under it (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B, "Changing a field is
   * an effect"). The walk of the `Function` literal that a value binding
   * holds sets it too: a later write can replace that literal. */
  consultsRegistry: boolean;
}

/** Per-branch context: the confinement frontier and the local literal bindings. */
interface WalkContext {
  /** Symbols provably `Declare`d on EVERY static path to this point, within
   * the literal. The dominance approximation — see {@link isConfinedTarget}. */
  declared: Set<string>;
}

/**
 * The context `ctx` with the index names of the scoped operator `expr` (a
 * `Loop`, a `Sum`, a comprehension: the `binderNames` of its scope) added to
 * its confinement frontier. Each such name is a binding of the scope of the
 * operator, so a write to it in an operand does not leave the operator:
 * `for k in [1, 2] { k = k * 10 }` writes the index, not a variable outside
 * the function.
 */
function withBinderIndices(expr: Expression, ctx: WalkContext): WalkContext {
  const names = expr.localScope?.binderNames;
  if (names === undefined || names.size === 0) return ctx;
  if ([...names].every((name) => ctx.declared.has(name))) return ctx;
  return { declared: new Set([...ctx.declared, ...names]) };
}

/**
 * Infer the effect set of a `Function` literal from its body.
 *
 * The normative rules (`docs/EFFECTS-MODEL.md`, "Inference" and "Scope writes"):
 *
 * - **Literals are inference boundaries.** A nested `Function` literal's
 *   effects go on its own arrow; the enclosing body adds them only where it
 *   APPLIES (or projects) the literal. Merely producing or storing a callback
 *   contributes ∅. Applications recognized statically: an immediately-applied
 *   literal (`Apply(Function(…), …)`) and a head that is a local symbol bound
 *   to a literal by a `Declare`/`Assign` earlier in the body. The literal of
 *   a `Declare` can be a positional operand or the `value` entry of its
 *   attributes dictionary (Epsil's `let f = …`). When the `Declare` has a
 *   type that states an effect set (`let f: () random -> number = …`),
 *   applying the local contributes the stated set, which is the contract,
 *   and the literal is not walked.
 * - **Applied parameters (ruling (c)).** An ANNOTATED function parameter
 *   contributes its declared arrow effects where the body applies it. An
 *   UNANNOTATED parameter (declared `unknown`) is treated pure — deliberate
 *   residual optimism, closable by annotation.
 * - **Dependency order (v5 ruling).** An UNRESOLVED named head contributes
 *   `{any}` and sets {@link InferredLiteralEffects.unresolvedHead}. A
 *   self-call is neutral: the definition under construction is the literal
 *   itself, not an unknown.
 * - **Confinement (dominance).** An `Assign` contributes no `scope` iff every
 *   static path from the literal's entry to it passes through a `Declare` of
 *   that symbol WITHIN the literal, and no nested `Function` literal WRITES
 *   the symbol. A nested literal that only READS the symbol does not change
 *   this: the body's own writes still die with the application, and the
 *   nested literal sees the value but cannot change it. A nested literal
 *   that writes the symbol (an `Assign`, `Declare` or `DefineFunction` of
 *   it, or a destructuring or `Field` target that has it as a component or
 *   base, at any depth of nesting) makes every write to the symbol in this
 *   body escaping, because the nested literal can outlive the application
 *   and keep the binding alive. The nested literal's own walk reports
 *   `scope` on its own arrow, and this body receives that `scope` where it
 *   applies the nested literal.
 *   `Assume` is never confined. Not provably confined ⇒ `scope`.
 *   Inference-only: the runtime `effectsOf` accounting stays conservative.
 * - **A local function that the body only calls** (CE-2902,
 *   `onlyCalledLocalLiterals()`) cannot outlive the application. Its own
 *   writes are not in the closure-capture set (the writes of the literals
 *   nested in it are), and where the body applies it, the literal is walked
 *   with the names declared before its declaration, less the captured ones,
 *   added to its own frontier: a write of it to one of them is confined.
 * - **Parameters are confined at entry.** A write to the literal's own
 *   parameter is call-local — the binding lives in the call frame and dies
 *   with the application; the caller's variable never changes (verified
 *   empirically: `f(x) := (x := x + 1; x)` returns 6 for `f(5)` and leaves
 *   the caller's `a := 5` untouched). Parameters therefore seed the
 *   dominance frontier. The rule about nested literals applies to
 *   parameters too: a parameter that a nested literal only reads stays
 *   confined, and a parameter that a nested literal writes is not confined.
 *
 * A quotation contributes the effects of its active escapes. A release
 * also demands the quoted code.
 *
 * The literal may arrive in `'raw'` form, so its nodes can be UNBOUND and
 * `operatorDefinition` `undefined` throughout — the lookup by name is the
 * load-bearing path, not a fallback.
 */
export function inferFunctionLiteralEffects(
  ce: ComputeEngine,
  literal: Expression,
  options?: { selfName?: string }
): InferredLiteralEffects {
  const state: WalkState = {
    effects: undefined,
    readsRandomFrame: false,
    draws: false,
    unresolvedHead: false,
    known: undefined,
    escapingWrite: false,
    consultsRegistry: false,
  };
  walkLiteral(ce, literal, state, options?.selfName, 0, new Set());
  // Inference produces an UNSTATED set: an empty result is the bare arrow,
  // never the author's `pure`. The walk can accumulate a stated `[]` from an
  // applied `(…) pure -> …` callback, so collapse it here — the one place the
  // inference/stated split is decided (`normalizeEffectSet` vs
  // `normalizeStatedEffectSet`, `common/type/effects.ts`).
  state.effects = normalizeEffectSet(state.effects);
  return state;
}

/**
 * Can evaluating this operand of an undecided conditional have an
 * observable effect? The runtime set includes writes to temporaries. For
 * a possible scope effect, use the same confinement frontier as a body
 * without parameters. Only declarations inside the operand can confine
 * a write. An unknown mathematical head leaves its arguments visible.
 */
export function hasDeferredEffect(arm: Expression): boolean {
  const effects = effectsOf(arm);
  if (isPureComputedEffects(effects)) return false;
  if (effects !== 'any' && !computedEffectsInclude(effects, 'scope'))
    return true;
  const state: WalkState = {
    deferredBranch: true,
    effects: undefined,
    readsRandomFrame: false,
    draws: false,
    unresolvedHead: false,
    known: undefined,
    escapingWrite: false,
    consultsRegistry: false,
  };
  const ce = arm.engine;
  const body = isFunction(arm, 'Block') ? arm : ce._fn('Block', [arm]);
  walkLiteral(ce, ce._fn('Function', [body]), state, undefined, 0, new Set());
  return !isPureEffectSet(state.effects);
}

/**
 * The stored function literals already walked into each accumulator by the
 * value-bound expansion of {@link Walker.applyNamed}, with the smallest depth
 * (the `depth` argument of {@link walkLiteral}) each was walked at.
 *
 * The `seen` map of a {@link Walker} skips a node reached again along another
 * path, but each expansion of a stored literal builds a new `Walker`, so a
 * body that calls the same stored function twice walked it twice, and a
 * chain of functions whose bodies each call the next one twice walked the
 * last one 2^depth times (89 794 reads of the declared signatures for a chain
 * of 12 functions declared `(unknown) -> unknown`, measured 2026-10-01; see
 * `tycho-item-336-nested-signature-derivation.test.ts`).
 *
 * Every contribution of a walk is a monotone union into the accumulator
 * (`WalkState`), and a walk of a literal at a smaller depth reaches every
 * literal a walk at a larger depth reaches, at smaller depths. So a repeat at
 * the same depth or a larger one adds nothing, and is skipped. A repeat at a
 * SMALLER depth is walked again: the earlier walk may have stopped at the
 * depth guard (`MAX_LITERAL_DEPTH`), which records `any` and sets none of the
 * others (`draws`, `unresolvedHead`, `consultsRegistry`,
 * `escapingWrite`), and the repeat sets them. A literal that is on the
 * expansion stack when it is reached again is walked to completion by the
 * walk that put it there, into the same accumulator.
 *
 * The one difference from walking every repeat: a skipped repeat that would
 * have reached the depth guard no longer collapses the effect set to `any`.
 * The result can then depend on the order of the calls (a direct call
 * before a deep chain to the same function keeps the precise set, the
 * reverse order still collapses), and is never less precise than before.
 * Keyed weakly on the accumulator, which a walk creates and drops.
 */
const expandedLiterals = new WeakMap<WalkState, Map<Expression, number>>();

/** The literals of the local functions that the body only calls already
 * walked into each accumulator, each with the smallest depth of its walks
 * (`Walker.applyLocal`). A walk at a smaller depth is done again, as for
 * `expandedLiterals`: the first one may have stopped at the depth guard. */
const walkedHelpers = new WeakMap<WalkState, Map<Expression, number>>();

/** Depth guard: a pathological self-referential literal must not recurse
 * forever through the applied-callback resolution. */
const MAX_LITERAL_DEPTH = 8;

function walkLiteral(
  ce: ComputeEngine,
  literal: Expression,
  state: WalkState,
  selfName: string | undefined,
  depth: number,
  /** Names of the VALUE bindings whose stored literal this walk is currently
   * inside — the cycle stack of {@link Walker.applyNamed}'s stored-literal
   * expansion. A head already on it is a recursive call back into a literal
   * being walked, which is neutral for the same reason a self-call is: the
   * rest of that body is what classifies it. Without the stack, a
   * self-recursive value binding (`R := (i) ↦ … R(i-1) …`) would expand into
   * itself until the depth guard collapsed it to `any`, reporting a pure
   * recursive body impure. */
  expanding: Set<string>,
  /** The scope that the names of `literal` are read from, when it is not
   * the scope of its body (`literalHome()`): the scope of the block that
   * declares a local with this literal (`blockLocalLiteral()`). */
  home?: Scope,
  /** Names of the enclosing body that a write of `literal` does not make
   * escaping: the locals that the body declares before a local function
   * that it only calls (`onlyCalledLocalLiterals()`). */
  inherited?: ReadonlySet<string>,
  /** For a local function that the body only calls, the other local
   * functions of that body that it can call (`HelperGroup`). */
  group?: HelperGroup
): void {
  if (depth > MAX_LITERAL_DEPTH) {
    state.effects = 'any';
    state.known = 'any';
    return;
  }

  // A parameter shadows any same-named operator for the whole body, so
  // `f(Random) := Random` must not be read as a draw.
  const params = new Map<string, EffectSet | undefined | null>();
  // The parameters' DECLARED types, kept separately from their arrow effects
  // above so that a write through a parameter can be classified by what the
  // parameter is declared to be. A store into a mutable object's own field
  // (`x.id = …` where `x: M` and `M` is an `object{…}` layout declaring `id`)
  // is a heap mutation and must carry `state`; the declaration is the only
  // place that says so, since canonicalizing the receiver inside a literal
  // reports a parameter's type as `unknown`. Unannotated parameters get no
  // entry, which keeps them on the conservative `scope` path.
  const paramTypes = new Map<string, Type>();
  for (const p of functionLiteralParameters(literal)) {
    // `null` marks an UNANNOTATED parameter: optimistically pure, no
    // contribution. An annotated one contributes its declared arrow effects.
    params.set(p.name, p.type === undefined ? null : signatureEffects(p.type));
    if (p.type !== undefined) paramTypes.set(p.name, p.type);
  }
  // A DESTRUCTURING parameter (`((p, q)) => …`) has no single name, so the
  // loop above entered only an empty one for it. Its leaves are parameters
  // like any other, and carry no annotation of their own — `null` throughout.
  if (isFunction(literal, 'Function'))
    for (const name of functionLiteralBoundNames(literal.ops.slice(1)))
      if (!params.has(name)) params.set(name, null);

  const body = functionLiteralBody(literal);
  if (body === undefined) return;

  // The names of the literal are read from the scope it was boxed in: its
  // body scope and the chain above it (`walkHome`).
  const outerHome = walkHome;
  // A literal with no scope of its own (a literal of the text of a block,
  // `blockLocalLiteral()`, or one nested in it) reads its names from the
  // home of the walk that encloses it; its parameters shadow them
  // (`params`).
  walkHome = home ?? literalHome(literal) ?? outerHome;
  try {
    walkBody(
      ce,
      body,
      state,
      params,
      paramTypes,
      selfName,
      depth,
      expanding,
      inherited,
      group
    );
  } finally {
    walkHome = outerHome;
  }
}

/**
 * The scope that the names of the function literal `literal` are read from
 * by the walk (`definitionOf()`): the scope of its body, whose chain holds
 * the scope the literal was boxed in. `undefined` for a literal whose body
 * has no scope (a literal that is not canonical): its names are then read
 * from the current scope.
 */
function literalHome(literal: Expression): Scope | undefined {
  if (!isFunction(literal, 'Function')) return undefined;
  const body = literal.ops[0];
  return isFunction(body) ? body.localScope : undefined;
}

/**
 * The scope that the walk in progress reads names from (`literalHome()` of
 * the literal being walked), or `undefined` to read them from the current
 * scope.
 */
let walkHome: Scope | undefined = undefined;

/**
 * The definition that `name` denotes in the literal being walked: the
 * binding that the chain of `walkHome` gives (`homeDefinition()`), not the
 * binding of the current scope. The answer of the walk is then the same
 * whatever scope is current when the effects of a literal are read.
 */
function definitionOf(
  ce: ComputeEngine,
  name: string
): ReturnType<ComputeEngine['lookupDefinition']> {
  return walkHome === undefined
    ? ce.lookupDefinition(name)
    : homeDefinition(name, walkHome);
}

/** The walk of the body of a literal, with the names of the literal read
 * from `walkHome`: see {@link walkLiteral}. */
function walkBody(
  ce: ComputeEngine,
  body: Expression,
  state: WalkState,
  params: Map<string, EffectSet | undefined | null>,
  paramTypes: Map<string, Type>,
  selfName: string | undefined,
  depth: number,
  expanding: Set<string>,
  inherited: ReadonlySet<string> | undefined,
  group: HelperGroup | undefined
): void {
  // A local function that the body only calls cannot outlive the
  // application, so its writes are judged where the body calls it
  // (`Walker.applyNamed`), not here.
  const helpers = onlyCalledLocalLiterals(body);

  // Closure capture: a symbol that a nested literal WRITES is shared between
  // this application and a closure that can outlive it, so a write to it is
  // never confined. A symbol that nested literals only READ is not in this
  // set: the closure observes the binding but cannot change it, so the
  // body's own writes to it still die with the application.
  const captured = new Set<string>();
  collectNestedLiteralWrites(body, captured, helpers);

  // Local symbols bound to a `Function` literal by a `Declare`/`Assign` in the
  // body: applying one of them projects the literal's latent effects, or the
  // effects its declaration states (see {@link LocalLiteral}).
  const localLiterals = new Map<string, LocalLiteral>();

  const walker = new Walker(
    ce,
    state,
    params,
    paramTypes,
    captured,
    localLiterals,
    helpers,
    selfName,
    depth,
    expanding,
    body,
    group
  );
  // Parameters seed the confinement frontier: a parameter is bound on every
  // static path at entry, and a write to it is call-local (see "Parameters
  // are confined at entry" above). A parameter that a nested literal writes
  // is still excluded by the `captured` check in `scopeWrite`. The names
  // `inherited` from the body that calls this literal seed it too.
  const declared = new Set(params.keys());
  if (inherited !== undefined) for (const name of inherited) declared.add(name);
  walker.sequence([body], { declared });
}

/**
 * The `Function` literals of the local functions of `body` that the body
 * only calls: a name that one `Declare` or `DefineFunction` statement at the
 * top level of `body` binds to a literal, and whose every other mention is
 * the head of a call (`f(…)` or `Apply(f, …)`) outside every nested literal,
 * with at least as many arguments as the literal has required parameters.
 * Such a function cannot be returned, stored, passed, rebound or partially
 * applied, so it cannot outlive an application of the body.
 *
 * A declaration of the name in a nested block, a branch or a loop excludes
 * it: the walk records local literals in one map for the whole body
 * (`Walker.recordLocalLiteral`), so a call after that block, of a function
 * of an outer scope with the same name, would be read as a call of the
 * local one. A mention of the name inside a nested literal excludes it too:
 * a closure that calls the helper can outlive the application. The
 * mentions inside a nested literal are read by
 * {@link collectLiteralMentions}, which enters the values of dictionaries
 * too: a parameter of the literal with the same name masks them, and the
 * name of an operator applied there is collected.
 *
 * One nested literal is read as the body is: the literal of a local
 * function (CE-3064). A call there of a local function, itself included,
 * runs only while the caller runs, so it keeps the callee when the caller
 * is kept. The result is the largest set closed under this rule: a local
 * function that an excluded one calls is excluded.
 *
 * A literal that a library operator applies only while it runs
 * ({@link appliesOnlyDuringCall}, CE-3208), as in `Count(xs, l ↦ go(l))`,
 * is read as the code that holds it: a call there runs only while that
 * code runs. A mention in its parameter list still excludes the name.
 */
function onlyCalledLocalLiterals(body: Expression): ReadonlySet<Expression> {
  // Without a candidate, there is no need to scan nested literals or
  // dictionary values for uses of a helper.
  const statements = topLevelStatements(body);
  if (
    !statements.some(
      (op) =>
        (isFunction(op, 'Declare') || isFunction(op, 'DefineFunction')) &&
        localLiteralValue(op) !== undefined
    )
  )
    return new Set();
  const topLevel = new Set(statements);
  const literals = new Map<string, Expression>();
  // The name that a top-level declaration binds to each literal.
  const owners = new Map<Expression, string>();
  const excluded = new Set<string>();
  // The local functions that the literal of each local function calls.
  const calls = new Map<string, Set<string>>();
  // Per owner (`undefined` for the body): a node shared between the body
  // and a literal of a local function is read in each.
  const seen = new Map<string | undefined, Set<Expression>>();
  const scan = (
    expr: Expression,
    callee: boolean,
    owner: string | undefined
  ): void => {
    const name = sym(expr);
    if (name !== undefined) {
      if (!callee) excluded.add(name);
      else if (owner !== undefined) noteEdge(owner, name);
      return;
    }
    if (isFunction(expr, 'Function')) {
      const local = owner === undefined ? owners.get(expr) : undefined;
      // The parameters are not scanned: a mention of one is not a mention
      // of a local function.
      if (local !== undefined) scan(expr.ops[0], false, local);
      else collectLiteralMentions(expr, new Set(), excluded);
      return;
    }
    const ops = walkedOperands(expr);
    if (ops === undefined) return;
    const declaration =
      (isFunction(expr, 'Declare') || isFunction(expr, 'DefineFunction')) &&
      sym(expr.ops[0]) !== undefined;
    // Before the check of `seen`: a node shared between the top level and a
    // nested block is a nested declaration too.
    if (declaration && !topLevel.has(expr)) excluded.add(sym(expr.ops[0])!);
    let seenHere = seen.get(owner);
    if (seenHere === undefined) {
      seenHere = new Set();
      seen.set(owner, seenHere);
    }
    if (seenHere.has(expr)) return;
    seenHere.add(expr);
    if (declaration && isFunction(expr)) {
      const target = sym(expr.ops[0])!;
      const literal = localLiteralValue(expr);
      if (literal === undefined || literals.has(target)) excluded.add(target);
      else {
        literals.set(target, literal);
        if (topLevel.has(expr) && owner === undefined)
          owners.set(literal, target);
      }
      for (const op of expr.ops.slice(1)) scan(op, false, owner);
      return;
    }
    if (isFunction(expr) && appliesFirstOperand(expr.operator)) {
      const callee = sym(expr.ops[0]);
      if (callee !== undefined)
        noteCall(
          callee,
          expr.operator === 'CallOrMultiply' ? 1 : expr.nops - 1
        );
      expr.ops.forEach((op, i) => scan(op, i === 0, owner));
      return;
    }
    if (isFunction(expr)) {
      noteCall(expr.operator, expr.nops);
      if (owner !== undefined) noteEdge(owner, expr.operator);
      // A literal that a library operator applies only while it runs is
      // read as the code around it (CE-3208); its parameter list is a
      // nested literal's.
      expr.ops.forEach((op, i) => {
        if (!isFunction(op, 'Function') || !appliesOnlyDuringCall(expr, i))
          scan(op, false, owner);
        else {
          for (const p of op.ops.slice(1))
            collectLiteralMentions(p, new Set(), excluded);
          scan(op.ops[0], false, owner);
        }
      });
      return;
    }
    for (const op of ops) scan(op, false, owner);
  };
  const noteEdge = (owner: string, name: string): void => {
    let callees = calls.get(owner);
    if (callees === undefined) {
      callees = new Set();
      calls.set(owner, callees);
    }
    callees.add(name);
  };
  // The fewest arguments in any call of a name. A call with fewer
  // arguments than the required parameters of the literal is a partial
  // application: it returns a function that keeps the helper.
  const minArity = new Map<string, number>();
  const noteCall = (name: string, count: number): void => {
    if (count < (minArity.get(name) ?? Infinity)) minArity.set(name, count);
  };
  scan(body, false, undefined);
  for (const [name, literal] of literals) {
    const required = functionLiteralParameters(literal).filter(
      (p) => !p.optional
    ).length;
    if ((minArity.get(name) ?? Infinity) < required) excluded.add(name);
  }
  // A local function that an excluded one calls can be called after the
  // application, through the excluded one.
  let changed = true;
  while (changed) {
    changed = false;
    for (const [owner, callees] of calls) {
      if (!excluded.has(owner)) continue;
      for (const name of callees)
        if (!excluded.has(name)) {
          excluded.add(name);
          changed = true;
        }
    }
  }
  const result = new Set<Expression>();
  for (const [name, literal] of literals)
    if (!excluded.has(name)) result.add(literal);
  return result;
}

/** Collect into `out` every name that `expr` mentions, as a symbol or as
 * the operator of a call, in function expressions and in the entry values
 * of dictionaries, at any depth. The parameters of each `Function` literal
 * mask the symbols of its subtree; `mask` holds those of the enclosing
 * literals. */
function collectLiteralMentions(
  expr: Expression,
  mask: ReadonlySet<string>,
  out: Set<string>,
  seen: Map<ReadonlySet<string>, Set<Expression>> = new Map()
): void {
  const name = sym(expr);
  if (name !== undefined) {
    if (!mask.has(name)) out.add(name);
    return;
  }
  const ops = walkedOperands(expr);
  if (ops === undefined) return;
  let seenForMask = seen.get(mask);
  if (seenForMask === undefined) {
    seenForMask = new Set();
    seen.set(mask, seenForMask);
  }
  if (seenForMask.has(expr)) return;
  seenForMask.add(expr);
  if (isFunction(expr)) out.add(expr.operator);
  let inner = mask;
  if (isFunction(expr, 'Function')) {
    const extended = new Set(mask);
    for (const bound of functionLiteralBoundNames(expr.ops.slice(1)))
      extended.add(bound);
    inner = extended;
  }
  for (const op of ops) collectLiteralMentions(op, inner, out, seen);
}

/** The statements of the top level of the body of a function literal: the
 * operands of its `Block`, through a `Typed` that states the signature, or
 * the body itself when it is not a block. */
function topLevelStatements(body: Expression): readonly Expression[] {
  const inner = isFunction(body, 'Typed') ? body.ops[0] : body;
  return isFunction(inner, 'Block') ? inner.ops : [inner];
}

/** The `Function` literal that the `Declare` or `DefineFunction` `expr`
 * binds its name to, read as {@link Walker.recordLocalLiteral} reads it:
 * an operand after the name, or the `value` entry of the attributes
 * dictionary that is the last operand of a `Declare`. */
function localLiteralValue(expr: Expression): Expression | undefined {
  if (!isFunction(expr)) return undefined;
  const ops = expr.ops.slice(1);
  for (const [i, op] of ops.entries()) {
    const literal = isFunction(op, 'Function')
      ? op
      : isFunction(expr, 'Declare') && i === ops.length - 1
        ? dictionaryEntry(op, 'value')
        : undefined;
    if (literal !== undefined && isFunction(literal, 'Function'))
      return literal;
  }
  return undefined;
}

/** The names of the symbols that some nested `Function` literal of `expr`
 * WRITES, at any depth of nesting inside that literal.
 *
 * A write is an `Assign`, `Declare` or `DefineFunction` node. Its target
 * symbols come from {@link assignTargets}, the same extraction
 * {@link Walker.scopeWrite} uses, so the two cannot disagree about what a
 * target names: a plain symbol, each component of a destructuring target,
 * and the base symbol of a `Field` target. A `Declare` inside a nested
 * literal binds a new local of that literal, and so does not write the outer
 * binding. It is counted anyway: this is the conservative direction, and it
 * keeps the scan a plain structural walk with no dominance reasoning of its
 * own.
 *
 * An expression that SHARES operands is a DAG: the same node object can be
 * reachable along exponentially many paths (`test/compute-engine/
 * dag-shared-walks.test.ts`). The scan only ADDS names to `out`, so visiting
 * a node a second time contributes nothing — the `seen` set makes the walk
 * linear in distinct nodes instead of in paths.
 *
 * The own writes of a literal of `skip` (a local function that the body
 * only calls, `onlyCalledLocalLiterals()`) are not collected; the writes of
 * the literals nested in it are, because the local function can return
 * one of them. */
function collectNestedLiteralWrites(
  expr: Expression,
  out: Set<string>,
  skip: ReadonlySet<Expression>,
  seen: Set<Expression> = new Set()
): void {
  if (isSymbol(expr)) return;
  const ops = walkedOperands(expr);
  if (ops === undefined) return;
  if (seen.has(expr)) return;
  seen.add(expr);
  if (isFunction(expr, 'Function')) {
    if (!skip.has(expr)) collectWritesMasked(expr, new Set(), out);
    else {
      const params = new Set(functionLiteralBoundNames(expr.ops.slice(1)));
      for (const op of expr.ops) collectLiteralsWritesMasked(op, params, out);
    }
    return;
  }
  for (const op of ops) collectNestedLiteralWrites(op, out, skip, seen);
}

/** Collect, as {@link collectWritesMasked} does under the mask `mask`, the
 * writes of every `Function` literal nested in `expr`, and not the writes of
 * `expr` outside them. */
function collectLiteralsWritesMasked(
  expr: Expression,
  mask: ReadonlySet<string>,
  out: Set<string>,
  seen: Set<Expression> = new Set()
): void {
  if (isFunction(expr, 'Function')) {
    collectWritesMasked(expr, mask, out);
    return;
  }
  const ops = walkedOperands(expr);
  if (ops === undefined || seen.has(expr)) return;
  seen.add(expr);
  for (const op of ops) collectLiteralsWritesMasked(op, mask, out, seen);
}

/**
 * Collect the target symbols of every write inside `expr`, masking each
 * `Function` literal's OWN parameter names within its subtree, in the same
 * way as {@link collectSymbolsMasked}: a write to a parameter of a nested
 * literal changes that literal's call-local binding, not a binding of the
 * enclosing body with the same spelling.
 *
 * A target that {@link assignTargets} cannot resolve to a symbol (an `At` or
 * `Subscript` target, for example) records every symbol spelling of the
 * target expression instead. This over-approximates, which only makes more
 * of the enclosing body's writes escaping.
 */
function collectWritesMasked(
  expr: Expression,
  mask: ReadonlySet<string>,
  out: Set<string>,
  /** Nodes already scanned UNDER THE SAME MASK OBJECT — see the parameter of
   * the same name on {@link collectSymbolsMasked}. */
  seen: Map<ReadonlySet<string>, Set<Expression>> = new Map(),
  /** Where the operator names that {@link collectSymbolsMasked} records go.
   * The mask does not apply to them. */
  operators: Set<string> = out
): void {
  if (!isFunction(expr) && !isDictionary(expr)) return;
  // The memo covers dictionaries too: a dictionary can hold the same
  // dictionary under several keys, and the scan must stay linear in distinct
  // nodes.
  let seenForMask = seen.get(mask);
  if (seenForMask === undefined) {
    seenForMask = new Set();
    seen.set(mask, seenForMask);
  }
  if (seenForMask.has(expr)) return;
  seenForMask.add(expr);
  if (isDictionary(expr)) {
    for (const value of expr.values)
      collectWritesMasked(value, mask, out, seen, operators);
    return;
  }
  if (!isFunction(expr)) return;
  if (expr.operator === 'Function') {
    // The writes of a literal depend only on its own tree, and a mask only
    // removes names, so the writes of a literal under the mask `M` are its
    // writes under an empty mask minus `M`. Those are computed once per
    // literal and stored. Without the memo, each literal of a nested chain
    // (`Map((x) ↦ Map((y) ↦ …, ys), xs)`) scanned every literal below it
    // again when its own effects were inferred, which is quadratic in the
    // depth (CE-347).
    const writes = literalWrites(expr);
    for (const name of writes.masked) if (!mask.has(name)) out.add(name);
    for (const name of writes.unmasked) operators.add(name);
    return;
  }
  if (
    expr.operator === 'Assign' ||
    expr.operator === 'AddTo' ||
    expr.operator === 'Declare' ||
    expr.operator === 'DefineFunction'
  ) {
    const targets = assignTargets(expr);
    if (targets.some((name) => name === undefined)) {
      const target = expr.ops[0];
      if (target !== undefined)
        collectSymbolsMasked(target, mask, out, new Map(), operators);
    }
    for (const name of targets)
      if (name !== undefined && !mask.has(name)) out.add(name);
  }
  for (const op of expr.ops)
    collectWritesMasked(op, mask, out, seen, operators);
}

/** The writes of the `Function` literal `fn` as {@link collectWritesMasked}
 * collects them under an empty mask: `masked` holds the names the mask of an
 * enclosing scan still filters (its own parameters are already removed),
 * `unmasked` the operator names that no mask filters. Computed once per
 * literal object: the operands of a function expression never change after
 * it is built, and the scan reads nothing else. */
function literalWrites(fn: Expression): LiteralWrites {
  let result = LITERAL_WRITES.get(fn);
  if (result !== undefined) return result;
  const params = new Set<string>();
  if (isFunction(fn))
    for (const name of functionLiteralBoundNames(fn.ops.slice(1)))
      params.add(name);
  const masked = new Set<string>();
  const unmasked = new Set<string>();
  const seen = new Map<ReadonlySet<string>, Set<Expression>>();
  if (isFunction(fn))
    for (const op of fn.ops)
      collectWritesMasked(op, params, masked, seen, unmasked);
  result = { masked, unmasked };
  LITERAL_WRITES.set(fn, result);
  return result;
}

type LiteralWrites = {
  readonly masked: ReadonlySet<string>;
  readonly unmasked: ReadonlySet<string>;
};

const LITERAL_WRITES = new WeakMap<Expression, LiteralWrites>();

/**
 * Collect symbol spellings, masking each `Function` literal's OWN parameter
 * names within its subtree: `(x) ↦ x` nested in a body whose enclosing
 * function also has an `x` parameter SHADOWS that parameter rather than
 * capturing it, and recording the spelling as captured wrongly un-confines
 * the enclosing body's writes to its own `x`. Deeper literals extend the
 * mask with their own parameters, subtree by subtree. Operator names are
 * still collected — harmless over-approximation for the membership checks
 * the `captured` set feeds. {@link collectWritesMasked} uses this for a
 * write target it cannot resolve to a symbol.
 */
function collectSymbolsMasked(
  expr: Expression,
  mask: ReadonlySet<string>,
  out: Set<string>,
  /** Nodes already collected UNDER THE SAME MASK OBJECT. The mask only
   * changes at a nested `Function` (which builds a new, extended set), so
   * within one mask a shared node's second mention adds nothing — the memo
   * keeps the collection linear in distinct nodes on a DAG that would
   * otherwise unfold once per path. */
  seen: Map<ReadonlySet<string>, Set<Expression>> = new Map(),
  /** Where the operator names go; the mask does not apply to them. */
  operators: Set<string> = out
): void {
  const name = sym(expr);
  if (name !== undefined) {
    if (!mask.has(name)) out.add(name);
    return;
  }
  if (!isFunction(expr)) return;
  let seenForMask = seen.get(mask);
  if (seenForMask === undefined) {
    seenForMask = new Set();
    seen.set(mask, seenForMask);
  }
  if (seenForMask.has(expr)) return;
  seenForMask.add(expr);
  operators.add(expr.operator);
  if (expr.operator === 'Function') {
    // Every name the parameter list binds, destructuring leaves included.
    const extended = new Set(mask);
    for (const name of functionLiteralBoundNames(expr.ops.slice(1)))
      extended.add(name);
    for (const op of expr.ops)
      collectSymbolsMasked(op, extended, out, seen, operators);
    return;
  }
  for (const op of expr.ops)
    collectSymbolsMasked(op, mask, out, seen, operators);
}

class Walker {
  constructor(
    private ce: ComputeEngine,
    private state: WalkState,
    private params: Map<string, EffectSet | undefined | null>,
    /** The declared type of each ANNOTATED parameter; see the field-store
     * classification in {@link Walker.isFieldStore}. */
    private paramTypes: Map<string, Type>,
    private captured: Set<string>,
    private localLiterals: Map<string, LocalLiteral>,
    /** The literals of the local functions that the body only calls
     * (`onlyCalledLocalLiterals()`). */
    private helpers: ReadonlySet<Expression>,
    private selfName: string | undefined,
    private depth: number,
    /** See the parameter of the same name on {@link walkLiteral}. */
    private expanding: Set<string>,
    /** The body of the literal. */
    private body: Expression,
    /** When the literal is a local function that its enclosing body only
     * calls, the group of the local functions of that body. */
    private outerGroup: HelperGroup | undefined
  ) {
    this.ownGroup = {
      members: localLiterals,
      active: new Set(),
      parent: outerGroup,
      binds: (name) => params.has(name) || this.reboundInBody().has(name),
    };
  }

  /** The local functions of this body that it only calls, for the walks
   * of their literals (`HelperGroup`). */
  private readonly ownGroup: HelperGroup;

  /** The cache of {@link Walker.reboundInBody}. */
  private rebound: ReadonlySet<string> | undefined;

  /**
   * Function nodes already visited, with the context they were visited under.
   *
   * A body that SHARES operands is a DAG: the same node object is reachable
   * along exponentially many paths (a depth-30 tower of `Max(e, e)` holds 31
   * distinct nodes that unfold to 2^30 — `test/compute-engine/
   * dag-shared-walks.test.ts`). Every write this walk performs is a monotone
   * union into the current accumulator (`this.state`, `this.localLiterals`),
   * so re-walking an identical node under an identical context can add
   * nothing, and skipping the repeat is exact, not an approximation.
   *
   * "Identical context" is four-part, and each part is a key or snapshot in
   * the map below:
   *
   * - the accumulator OBJECT — a {@link visitDischarged} sub-walk uses a
   *   fresh one, and its contributions are filtered before merging, so a
   *   node's contribution must be recomputed per accumulator (the
   *   {@link dischargedSubwalks} cache keeps that recomputation linear);
   * - the confinement-frontier SET object and its SIZE — {@link sequence}
   *   grows its frontier in place between statements, and a `Declare` that
   *   lands between two mentions of a node changes what a write inside it
   *   contributes;
   * - the {@link localLiteralsGen} generation — an `Assign(f, (…) ↦ …)`
   *   between two mentions of a shared `f(…)` node rebinds what applying
   *   `f` projects, without touching the frontier or the accumulator.
   *
   * The inner value is a SNAPSHOT (frontier size + generation), overwritten
   * on re-visit: both counters only advance, so a superseded snapshot can
   * never be a future context and keeping one entry per (node, accumulator,
   * frontier) suffices — and keeps the lookup O(1) rather than a scan over
   * every context the node was ever seen under.
   */
  private seen = new Map<
    Expression,
    Map<WalkState, Map<Set<string>, { size: number; gen: number }>>
  >();

  /**
   * Generation counter for {@link localLiterals}: advanced whenever
   * {@link recordLocalLiteral} rebinds a name to a different literal. Memo
   * entries snapshot it so that a binding change invalidates every node
   * visited under the previous bindings.
   */
  private localLiteralsGen = 0;

  /**
   * Completed sub-walk results for operands visited under a DISCHARGING
   * position, keyed by operand and frontier, snapshot-checked like
   * {@link seen}. {@link visitDischarged} walks its operand into a fresh
   * accumulator every time, so the `seen` memo (keyed on the accumulator
   * object) can never collapse two discharged mentions of a shared operand —
   * a tower with two distinct `WithRandomSeed(…, shared)` wrappers per level
   * would still unfold once per path. The RAW inner result is cached here
   * (before any label subtraction, so one entry serves every discharge set)
   * and replayed instead of re-walked. A result is only stored when the walk
   * left the local-literal bindings unchanged — a walk that rebound a name
   * computed with a mix of generations and is not replayable.
   */
  private dischargedSubwalks = new Map<
    Expression,
    Map<Set<string>, { size: number; gen: number; result: WalkState }>
  >();

  /** Straight-line dominance: a `Declare(n, …)` statement dominates the
   * statements that FOLLOW it in the same sequence, and nothing else. The
   * frontier is copied per sequence, so a `Declare` inside a nested `Block`
   * (or inside an `If` arm) does not leak to the enclosing sequence — the
   * `Block(If(flag, Declare(n, 0)), Assign(n, 5))` case, which must NOT be
   * confined. */
  sequence(ops: readonly Expression[], ctx: WalkContext): void {
    const declared = new Set(ctx.declared);
    for (const op of ops) {
      this.visit(op, { declared });
      if (isFunction(op, 'Declare') || isFunction(op, 'DefineFunction')) {
        // The names declared before the statement, which the literal of a
        // local function it declares can write without escaping.
        this.recordLocalLiteral(op, declared);
        for (const name of assignTargets(op)) {
          if (name === undefined) continue;
          declared.add(name);
        }
      } else if (isFunction(op, 'Assign')) this.recordLocalLiteral(op);
    }
  }

  /** Remember `name := (…) ↦ …` so a later application of `name` inside the
   * same body projects the literal's latent effects. `before` holds the
   * names declared before a `Declare` or `DefineFunction`. */
  private recordLocalLiteral(
    expr: Expression,
    before?: ReadonlySet<string>
  ): void {
    if (!isFunction(expr)) return;
    const name = sym(expr.ops[0]);
    if (name === undefined) return;
    const literal = localLiteralValue(expr);
    if (literal === undefined) return;
    const stated = isFunction(expr, 'Declare')
      ? declaredEffects(this.ce, expr)
      : undefined;
    // A name that a closure of the body writes is shared with a closure that
    // can outlive the application, so a write of the helper to it escapes.
    const inherited =
      this.helpers.has(literal) && before !== undefined
        ? new Set([...before].filter((n) => !this.captured.has(n)))
        : undefined;
    // A REBINDING invalidates the shared-node memos: a node visited under
    // the old binding may resolve this name differently now. Re-recording
    // the same literal changes nothing and keeps the memos.
    const prior = this.localLiterals.get(name);
    if (
      prior === undefined ||
      prior.literal !== literal ||
      !sameEffectSet(prior.stated, stated) ||
      !sameNames(prior.inherited, inherited)
    )
      this.localLiteralsGen++;
    this.localLiterals.set(name, { literal, stated, inherited });
  }

  visit(expr: Expression, ctx: WalkContext): void {
    if (!isFunction(expr) && !isDictionary(expr)) return;

    // Shared-node cutoff — see the {@link seen} field for why the skip is
    // exact. It applies to a dictionary as well as to a function expression:
    // a dictionary can hold the same dictionary under several keys, and
    // without the cutoff a tower of such dictionaries unfolds once per path.
    // Recorded before descending: an expression is a DAG (no cycles),
    // so the entry cannot be consulted mid-visit of the same node. The
    // snapshot carries the ENTRY generation; a descent that rebinds a local
    // literal advances the generation, so the stale snapshot simply never
    // matches again and the next mention re-walks.
    let byState = this.seen.get(expr);
    let byFrontier = byState?.get(this.state);
    const prior = byFrontier?.get(ctx.declared);
    if (
      prior !== undefined &&
      prior.size === ctx.declared.size &&
      prior.gen === this.localLiteralsGen
    )
      return;
    if (byState === undefined) {
      byState = new Map();
      this.seen.set(expr, byState);
    }
    if (byFrontier === undefined) {
      byFrontier = new Map();
      byState.set(this.state, byFrontier);
    }
    byFrontier.set(ctx.declared, {
      size: ctx.declared.size,
      gen: this.localLiteralsGen,
    });

    // A canonical `Dictionary` is not a function expression, but its entry
    // values are evaluated like operands: the `value` entry of
    // `Declare(x, Dictionary(value: Random()))` (Epsil's `let x = Random()`)
    // draws. Building the dictionary itself has no effect.
    if (isDictionary(expr)) {
      for (const value of expr.values) this.visit(value, ctx);
      return;
    }
    if (!isFunction(expr)) return;

    const head = expr.operator;

    // ── Literals are inference boundaries ────────────────────────────────
    // Producing or storing a nested literal contributes ∅; its effects live on
    // its own arrow.
    if (head === 'Function') return;

    if (!this.params.has(head) && !this.localLiterals.has(head)) {
      const reads = activeQuotationOperands(expr);
      if (reads !== undefined) {
        if (reads.unknownRules) this.noteContributorEffects('any');
        if (reads.predicates) this.projectOperands('Rule', reads.predicates, 0);
        for (const arg of reads) this.visit(arg, ctx);
        return;
      }
    }

    // The index of a loop, of a comprehension or of a big operator is a
    // binding of the scope of the operator (`binderNames`). An assignment to
    // it in the body writes that binding, which does not outlive the
    // operator, so the write is confined.
    ctx = withBinderIndices(expr, ctx);

    // A sequence: `Block` is the only straight-line construct the confinement
    // analysis reasons about.
    if (head === 'Block') {
      this.sequence(expr.ops, ctx);
      return;
    }

    // ── Applications ─────────────────────────────────────────────────────
    // `ApplyWhole` is `Apply` with its arguments bound whole (engine-internal,
    // `library/core.ts`): the same effects flow. `CallOrMultiply` can be the
    // call of its first operand.
    if (appliesFirstOperand(head)) {
      let unresolved = false;
      // A derivative `Derivative(f, n…)` evaluates at most `f` (its closed
      // form, or a stencil of `f` near the argument): its call has the
      // effects of a call of `f`, at any order and depth of nesting. A
      // `Derivative` of the author's own is a computed callee, and so is a
      // node that is not canonical: its head is bound to no definition, and
      // a parameter of the walk can shadow the library operator.
      let callee = expr.ops[0];
      while (
        isFunction(callee, 'Derivative') &&
        callee.isCanonical &&
        isLibraryOperator(callee, 'Derivative') &&
        callee.nops > 0
      ) {
        for (const order of callee.ops.slice(1)) this.visit(order, ctx);
        callee = callee.ops[0];
      }
      if (callee !== undefined) {
        // An immediately-applied literal: its latent effects DO flow into the
        // enclosing body. A literal node already walked into this accumulator
        // at this depth or a smaller one adds nothing (`expandedLiterals`): a
        // held argument with its caller's local functions inlined is a DAG
        // that applies one literal node at many places.
        if (isFunction(callee, 'Function')) {
          let walked = expandedLiterals.get(this.state);
          if (walked === undefined) {
            walked = new Map();
            expandedLiterals.set(this.state, walked);
          }
          const prior = walked.get(callee);
          if (prior === undefined || prior > this.depth + 1) {
            walked.set(callee, this.depth + 1);
            walkLiteral(
              this.ce,
              callee,
              this.state,
              this.selfName,
              this.depth + 1,
              this.expanding
            );
          }
        } else {
          const name = sym(callee);
          unresolved =
            name !== undefined
              ? this.applyNamed(name)
              : this.applyComputed(callee, ctx);
        }
      }
      // The callee is handled above; the remaining operands are ordinary
      // invoking positions (`Apply(hof, callback)`).
      // `CallOrMultiply` holds several arguments as one `Sequence`.
      const operands =
        head === 'CallOrMultiply'
          ? expr.ops.flatMap((op, i) => (i === 1 ? heldArguments(op) : [op]))
          : expr.ops;
      this.projectOperands(head, operands, 1, unresolved);
      for (const op of expr.ops.slice(1)) this.visit(op, ctx);
      return;
    }

    if (head === 'Assign') {
      this.assignTarget(expr, ctx);
      for (const op of expr.ops.slice(1)) this.visit(op, ctx);
      return;
    }

    if (head === 'AddTo') {
      // `AddTo(s, e)` and `AddTo(At(L, i), e)` rebind `s` or `L`, as the
      // `Assign` forms they stand for do (`evaluateAddTo()`,
      // `library/control-structures.ts`), so the write is judged on that
      // name: a write to a local of the literal is confined. The positions
      // of an `At` target and the value are evaluated. A target whose base
      // can be an array is the store of a cell (`cellStore()`).
      if (!this.cellStore(expr, ctx)) {
        this.scopeWrite(assignTargets(expr), ctx, /* confinable */ true);
        const target = expr.ops[0];
        if (isFunction(target, 'At'))
          for (const op of target.ops.slice(1)) this.visit(op, ctx);
      }
      for (const op of expr.ops.slice(1)) this.visit(op, ctx);
      return;
    }

    if (head === 'ProtocolProperty') {
      // `ProtocolProperty(P, "name", receiver, value)` — the FOUR-operand form
      // — invokes the protocol's `set` handler for the property; the
      // three-operand form is the qualified READ.
      //
      // A SET contributes `state`, unconditionally. Appendix B of
      // `docs/TYPE_SYSTEM_ROADMAP.md` (rule "Which types can conform", ruled
      // 2026-08-15) makes a WRITABLE property meaningful only on a mutable
      // object, so a property set is a heap store by definition: it overwrites
      // a cell that every other reference to the receiver sees. Like the field
      // store above it gets no confinement exemption, because a store into an
      // object the caller handed in outlives the call
      // ("Confinement does not apply to `state`", `docs/EFFECTS-MODEL.md`).
      //
      // The verdict deliberately does not consult the conformance registry to
      // ask what the selected setter actually does. A registry-derived answer
      // would report the set pure whenever the conformance was not registered
      // yet — an inference walk runs before, and independently of, conformance
      // registration — and would let a body annotated `pure` mutate its
      // caller's object.
      //
      // On top of that fixed contribution, BOTH halves union in what the
      // AUTHORED accessor bodies do (`protocolAccessorEffects`, `effects-of.ts`
      // — the property counterpart of the union `derivedDispatcherEffects`
      // performs for function members, which property members never reach
      // because they get no dispatcher). So a computed getter whose body draws
      // makes the enclosing function `random`, and a setter that writes an
      // outer binding makes it `scope`. That half IS registry-derived and
      // widens as conformances register, hence the `consultsRegistry` bit: it
      // makes the definition being stamped re-derive rather than freeze what
      // the registry happened to say when the body was walked.
      //
      // A field-backed accessor is a host callback and adds nothing — its store
      // is already described by the `state` above. A READ therefore contributes
      // nothing at all in the ordinary case.
      //
      // Returning here skips `projectOperands`, which the generic path would
      // otherwise run, and that is deliberate rather than an omission: neither
      // half of this operator INVOKES a function-valued operand (the operands
      // are the protocol name, the property name, the receiver and the value),
      // so there is no latent set to project. The definition spells the same
      // decision as `invokes: false` (`library/core.ts`), which is what stops
      // the runtime channel from consulting `invokesAt` here — the two channels
      // agree because both were told, not by coincidence.
      const isSet = expr.ops.length >= 4;
      if (isSet) this.noteContributorEffects(['state']);
      const property = expr.ops[1];
      if (isString(property)) {
        this.state.consultsRegistry = true;
        // The protocol operand restricts dispatch, so it restricts the union
        // too: an unrelated protocol declaring the same property name can never
        // be selected here.
        const protocol = expr.ops[0];
        this.noteContributorEffects(
          protocolAccessorEffects(
            this.ce,
            property.string,
            isSet ? 'set' : 'get',
            isString(protocol) ? protocol.string : sym(protocol)
          )
        );
      }
      for (const op of expr.ops) this.visit(op, ctx);
      return;
    }

    if (head === 'MatchCase') {
      // The captures of the pattern of a case are bindings of the case: a
      // write to one in the guard or the body does not leave the case.
      const { captures } = matchPatternReferences(expr.ops[0]);
      const inner =
        captures.length === 0
          ? ctx
          : { declared: new Set([...ctx.declared, ...captures]) };
      this.visit(expr.ops[0], ctx);
      for (const op of expr.ops.slice(1)) this.visit(op, inner);
      return;
    }

    if (head === 'Declare') {
      // A `Declare` inside the literal introduces a binding in a scope the
      // literal itself owns — it cannot write through to an outer binding, so
      // it never contributes `scope`.
      for (const op of expr.ops.slice(1)) this.visit(op, ctx);
      return;
    }

    if (head === 'Assume') {
      // Never confined: an assumption targets the ambient assumption store.
      this.noteContributorEffects(['scope']);
      for (const op of expr.ops) this.visit(op, ctx);
      return;
    }

    if (head === 'DefineFunction') {
      // A NESTED `DefineFunction` (Epsil's one-step inner definition,
      // `helper(x) = x + a` inside a body, lowers here) is BLOCK-LOCAL, so
      // it never contributes `scope` — categorically, exactly like the
      // `Declare` above. The definition binds in the block or call frame it
      // is written in and dies with it: after `function outer(n) { sq(m) =
      // m * m; sq(n) }` is defined and called, `sq` is still unresolved at
      // top level, and a same-named outer function is SHADOWED for the
      // duration of the frame rather than overwritten. The one-step and
      // two-step (`let sq; sq(m) = m * m`) forms are the same write.
      //
      // Not judged by a definition-visibility lookup: the verdict would flip
      // when the provisional-dependents cascade re-walks the body after a
      // runtime install has made a name visible. The generic operator path
      // is wrong too — it would union `DefineFunction`'s own declared
      // `{scope}`, which describes the TOP-LEVEL defining form.
      //
      // The literal operand is deliberately not visited: its body's effects
      // are latent until the helper is applied, and an application inside
      // this same body projects them through the `localLiterals` entry
      // `Walker.sequence` records for the statement.
      return;
    }

    // A qualified protocol call (`x.(P.m)()`, and a dot call `x.m()` whose
    // bare name `m` the author's own definition takes, a value of an inner
    // scope included) dispatches inside the one protocol it names: it has
    // the effects of that member of that protocol
    // (`protocolMemberEffects()`), as `mutationEffects()` of `effects-of.ts`
    // reads them, not those of the definition that the name `m` has here.
    // The protocol and its conformances are those that the scope of the
    // literal sees (`walkHome`), as for the other names of the walk. The
    // effects come from the registry, and a later conformance can widen
    // them. The operands take the generic path below.
    // A function of the author named `ProtocolMember` dispatches nothing.
    if (
      head === 'ProtocolMember' &&
      isLibraryOperator(expr, 'ProtocolMember')
    ) {
      const protocol = expr.ops[0];
      const member = expr.ops[1];
      const protocolName = isString(protocol) ? protocol.string : sym(protocol);
      if (protocolName !== undefined && isString(member)) {
        this.state.consultsRegistry = true;
        const effects = protocolMemberEffects(
          this.ce,
          protocolName,
          member.string,
          walkHome
        );
        // The draw bit, as `drawsRandom` of a dispatcher gives it in
        // `applyNamed()`.
        if (hasDeclaredEffectLabel(effects, 'random')) this.state.draws = true;
        this.noteContributorEffects(effects);
      }
    }

    // A member call that waits for the value of its receiver
    // (`canonicalMemberCall()` of `library/collections.ts`) does what the
    // function of its name does, as `mutationEffects()` of `effects-of.ts`
    // reads it: the call it was before it waited.
    // Its operands are those of that call, the receiver first: an argument
    // that is a function is invoked where the dispatcher invokes it.
    if (head === 'MemberCall') {
      const member = expr.ops[1];
      if (
        isString(member) &&
        waitingMemberDispatcher(
          member.string,
          operatorDefinitionOf(this.ce, member.string)
        )
      ) {
        const ops = [expr.ops[0], ...expr.ops.slice(2)];
        const unresolved = this.applyNamed(member.string);
        this.projectOperands(member.string, ops, 0, unresolved);
        for (const op of ops) this.visit(op, ctx);
        return;
      }
    }

    const unresolved = this.applyNamed(head);
    this.projectOperands(head, expr.ops, 0, unresolved);

    // DISCHARGE, mirroring the runtime channel (`effectsOf`, which applies
    // `subtractEffects(own, discharge)` at a held position of a `lazy`
    // definition). Without this the static walk stamps a literal's arrow with
    // labels the operator provably absorbs, so `(i) ↦ WithRandomSeed(42,
    // Random())` came out `random` — and every operator that reads a lambda's
    // LATENT set rather than the body directly inherited that: `Map` reported
    // impure for a body `Comprehension` reported pure.
    const def = operatorDefinitionOf(this.ce, head);
    if (this.state.deferredBranch && def?.holdClass === 'quote') return;
    // The contents of a stored quotation can change before a function
    // runs. A deferred branch can use the current binding, through the
    // runtime walk with its cycle guard.
    if (def?.holdClass === 'release' && isSymbol(expr.op1)) {
      if (!this.state.deferredBranch || !isPureComputedEffects(effectsOf(expr)))
        this.noteContributorEffects('any');
      return;
    }
    const discharges = def?.lazy ? def.discharges : undefined;
    if (discharges === undefined) {
      for (const op of expr.ops) this.visit(op, ctx);
      return;
    }
    for (let i = 0; i < expr.ops.length; i++) {
      const op = expr.ops[i];
      // …and mirroring it on the ESCAPE carve-out too (Tycho item 142, ruled
      // 2026-08-02): a `random` discharge does not apply to a body that
      // provably escapes the frame as a lazy drawing view, because those draws
      // happen at materialization, outside the frame
      // (`docs/RANDOMNESS-MODEL.md` §6). Reading the shared
      // `effectiveDischarge` is what keeps the two channels in lockstep — the
      // item-132 disagreement was exactly this rule differing between them.
      const discharge = effectiveDischarge(discharges[i], op);
      if (discharge === undefined || discharge.length === 0) {
        this.visit(op, ctx);
        continue;
      }
      this.visitDischarged(op, ctx, discharge);
    }
  }

  /**
   * Walk a held operand whose position DISCHARGES some labels, and merge back
   * only what survives the discharge.
   *
   * The accumulator is shared and mutable, so "what did this subtree add" is
   * not otherwise recoverable: swap in a fresh state for the sub-walk, subtract
   * there, then union. Only the EFFECT SET is filtered — `draws` /
   * `readsRandomFrame` are the randomness bookkeeping the pending-draw walk and
   * `RANDOMNESS-MODEL.md` key on (a seeded frame still draws, it just draws
   * reproducibly), and `unresolvedHead` is a resolution fact, not an effect.
   */
  private visitDischarged(
    op: Expression,
    ctx: WalkContext,
    discharge: readonly EffectLabel[]
  ): void {
    const outer = this.state;
    // Replay a completed sub-walk of the same operand under the same context
    // instead of re-walking it — see {@link dischargedSubwalks} for why the
    // `seen` memo cannot do this job. The cached result is read-only from
    // here on: the merge below only reads `inner`.
    const cached = this.dischargedSubwalks.get(op)?.get(ctx.declared);
    let inner: WalkState;
    if (
      cached !== undefined &&
      cached.size === ctx.declared.size &&
      cached.gen === this.localLiteralsGen
    ) {
      inner = cached.result;
    } else {
      const entryGen = this.localLiteralsGen;
      inner = {
        deferredBranch: outer.deferredBranch,
        effects: undefined,
        readsRandomFrame: false,
        draws: false,
        unresolvedHead: false,
        known: undefined,
        escapingWrite: false,
        consultsRegistry: false,
      };
      this.state = inner;
      try {
        this.visit(op, ctx);
      } finally {
        this.state = outer;
      }
      // Only a walk that left the local-literal bindings unchanged is
      // replayable — one that rebound a name computed under a mix of
      // generations, and the next mention must re-walk.
      if (this.localLiteralsGen === entryGen) {
        let byFrontier = this.dischargedSubwalks.get(op);
        if (byFrontier === undefined) {
          byFrontier = new Map();
          this.dischargedSubwalks.set(op, byFrontier);
        }
        byFrontier.set(ctx.declared, {
          size: ctx.declared.size,
          gen: entryGen,
          result: inner,
        });
      }
    }
    // `subtractEffects` works on the runtime `ComputedEffects` lattice, whose
    // co-finite form ("every label but `random`", from an operand with unknown
    // effects) has no spelling in the plain `EffectSet` of this walk: it is
    // `'any'` here.
    const kept = (effects: EffectSet | undefined): EffectSet | undefined => {
      const rest = subtractEffects(effects, discharge);
      return isCoFiniteEffects(rest) ? 'any' : rest;
    };
    outer.effects = unionEffectSets(outer.effects, kept(inner.effects));
    outer.readsRandomFrame ||= inner.readsRandomFrame;
    outer.draws ||= inner.draws;
    outer.unresolvedHead ||= inner.unresolvedHead;
    outer.known = unionEffectSets(outer.known, kept(inner.known));
    // A proven mutation survives a discharge of OTHER labels; a position that
    // discharges `scope` itself (none does today) would contain the write.
    outer.escapingWrite ||= inner.escapingWrite && !discharge.includes('scope');
    // Registry-dependence is a provenance fact about WHERE the sub-walk read
    // its numbers, not an effect: a discharge removes labels, never the need
    // to re-derive.
    outer.consultsRegistry ||= inner.consultsRegistry;
  }

  /**
   * PROJECTION of a callback passed as an OPERAND of an applied head.
   *
   * Worked example 1, the headline case: "the literal `(xs) ↦ Map(f, xs)` has
   * type `(list) random -> list` — the application's effects, stamped onto the
   * enclosing literal's own arrow by the static walk". The body adds a
   * callback's effects where it "APPLIES (or **projects**)" it, and handing `f`
   * to `Map` is projection. `applyNamed` covers the direct application
   * (`f(x)`); this covers the operand position, for all three kinds of function
   * value:
   *
   * - an **inline literal** — its latent set, walked here. This does NOT
   *   reopen "literals are inference boundaries": producing or STORING a
   *   literal still contributes ∅ (the `Function`, `Assign` and `Declare`
   *   branches of {@link visit} never reach this method); only an invoking
   *   position projects.
   * - an **annotated parameter** — its declared arrow effects. An UNANNOTATED
   *   one contributes nothing (ruling (c) optimism, unchanged).
   * - a **named symbol** resolving to a function value — its binding's arrow,
   *   a construction-time SNAPSHOT: signatures are constants, so a later
   *   reassignment does not re-stamp this arrow (the runtime `effectsOf`
   *   channel is the honest party there). An UNRESOLVED name contributes
   *   `{any}` per the dependency-order ruling — but only under a head that
   *   DECLARES a callback parameter ({@link acceptsCallable}), so an ordinary
   *   free symbol (`(x) ↦ x + freeVar`) stays optimistic rather than
   *   collapsing every literal with a free variable to the top.
   *
   * Gated throughout on the head's `invokes` metadata, exactly as `effectsOf`
   * gates the latent half of a contribution: a non-invoking position only
   * STORES or SELECTS the value, so `(g) ↦ List(g)` and `List(x ↦ Random())`
   * stay pure. The operator-level `invokesNone` is a cheap pre-gate; the
   * per-position `invokesAt` is what the loop consults, so an operator that
   * invokes at some positions and stores at others is handled exactly. An
   * unresolved head keeps the conservative default (`invokes: true`) — and has
   * already contributed `{any}` through {@link applyNamed}.
   *
   * (The gate below is per position for the operands of the head
   * ({@link acceptsCallableAt}: "does the parameter at THIS position take a
   * callback"), and position-insensitive for the arguments of an `Apply`
   * ({@link acceptsCallable}). Both differ from "does this position
   * invoke", which `invokesAt` answers.)
   *
   * @param start First operand index to consider — 1 for `Apply`, whose callee
   * is handled by {@link visit} itself.
   */
  private projectOperands(
    head: string,
    ops: readonly Expression[],
    start: number,
    /** True when the function that receives the operands has no definition. */
    unresolved = false
  ): void {
    const def = operatorDefinitionOf(this.ce, head);
    if (def !== undefined && def.invokesNone) return;

    for (let i = start; i < ops.length; i++) {
      if (def !== undefined && !def.invokesAt(i)) continue;
      const op = ops[i];
      if (head === 'Pipe' && i === 1 && !start) {
        const branches = pipeBranches(op);
        if (branches.length)
          this.projectOperands(head, [ops[0], ...branches], 1);
      }
      const literal = isFunction(op, 'Function');
      const name = sym(op);

      // An inline literal in an invoking position projects its latent set.
      // For a name, `applyNamed` already encodes every resolution rule —
      // parameter shadowing, local literals, the neutral self-reference,
      // operator definitions (with the `draws` / `readsRandomFrame` bits),
      // value bindings, and the unresolved-`{any}` case. Reuse it rather
      // than reimplement it; the guard below is only about WHICH names may
      // reach its unresolved arm.
      if (
        !literal &&
        (name === undefined ||
          !(
            this.params.has(name) ||
            this.localLiterals.has(name) ||
            name === this.selfName ||
            this.isFunctionValued(name) ||
            // At also takes ordinary indices in every selector position.
            // An unresolved local index (e.g. histogram[c]) gives no
            // evidence of invocation. Project predicates identified by
            // their local type as well as the bindings checked above.
            (start !== 0
              ? acceptsCallable(def)
              : head === 'At' || head === 'ReplaceAt'
                ? i > 0 &&
                  (head === 'At' || i < ops.length - 1) &&
                  isCallableType(op.type.type)
                : acceptsCallableAt(def, i))
          ))
      )
        continue;
      const project = (): void => {
        // The local functions of this body are visible to the walk of an
        // inline literal: a call there of one that the body only calls
        // (`onlyCalledLocalLiterals()`, which reads a literal that the
        // operator applies only while it runs as the body, CE-3208) is
        // walked as a call of the body is. A local function that the
        // literal can outlive is excluded there, and keeps the general rule.
        if (literal)
          walkLiteral(
            this.ce,
            op,
            this.state,
            this.selfName,
            this.depth + 1,
            this.expanding,
            undefined,
            undefined,
            this.ownGroup
          );
        else this.applyNamed(name);
      };

      // The latent set always joins the effects. It is PROOF of a mutation
      // (`escapingWrite`) only when the call is known to invoke the operand:
      // see {@link provesInvocation}. It is not a known effect when the
      // function has no definition.
      if (unresolved) this.withoutProof(project, /* known */ false);
      else if (
        this.state.escapingWrite ||
        this.provesInvocation(head, ops, i, start)
      )
        project();
      else this.withoutProof(project, /* known */ true);
    }
  }

  /**
   * Whether the call `head(ops)` is KNOWN to invoke its operand `i` during
   * the call, so that a mutation in the latent set of that operand is a
   * proven mutation of the body being walked (`docs/EFFECTS-MODEL.md`,
   * "Scope is opt-in", "Proof through a function that takes a callback").
   *
   * A function defined by a literal (a user function, a local, a value
   * binding) and a protocol member are known to invoke the operand only when
   * a body VISIBLY calls the parameter it binds ({@link literalCallsOperand}):
   * `function timer(ms, f) { register([ms, f]) }` keeps `f` and the host
   * calls it later, so `function scene() { timer(16, t => do { r = r + 1 }) }`
   * does not write `r`. An operator with no body to read (a library operator
   * such as `Map`, a host operator) keeps the answer of its `invokes`
   * metadata, which the caller has already read. A function that the walk
   * cannot read is no proof: a head with no definition yet (a function
   * defined later in the program), a variable that holds no function yet, a
   * parameter of this literal, a callee that is computed.
   *
   * @param start 1 for `Apply(f, …)`, whose function is the operand 0.
   */
  private provesInvocation(
    head: string,
    ops: readonly Expression[],
    i: number,
    start: number
  ): boolean {
    let name = head;
    let args = ops;
    let at = i;
    if (start === 1) {
      const callee = ops[0];
      args = ops.slice(1);
      at = i - 1;
      if (isFunction(callee, 'Function'))
        return literalCallsOperand(this.ce, callee, args, at);
      const calleeName = sym(callee);
      if (calleeName === undefined) return false;
      name = calleeName;
    }
    if (this.params.has(name)) return false;
    const local = this.localLiterals.get(name);
    if (local !== undefined)
      return literalCallsOperand(this.ce, local.literal, args, at);
    return headCallsOperand(this.ce, name, args, at, false);
  }

  /**
   * Run `project` with its contributions kept out of the proven-mutation
   * bit: the effects, the frame bits and the dependency bits that it adds
   * join this walk, and `escapingWrite` does not. The effects join the known
   * ones only when `known`.
   *
   * The projection writes to an accumulator of its own, which starts as a
   * copy of this one, with the literals this one has already walked
   * (`expandedLiterals`): the walk then stops and skips where a walk into
   * this accumulator would (the depth guard), so the effects are the
   * same. When the projection added nothing that is kept out, the literals it
   * walked are recorded for this accumulator too. When it did they are not:
   * this body walks such a literal again where it applies it at a position
   * that counts.
   */
  private withoutProof(project: () => void, known: boolean): void {
    const outer = this.state;
    const inner: WalkState = {
      ...outer,
      known: undefined,
      escapingWrite: false,
    };
    const outerWalked = expandedLiterals.get(outer);
    const innerWalked = new Map(outerWalked);
    expandedLiterals.set(inner, innerWalked);
    this.state = inner;
    try {
      project();
    } finally {
      this.state = outer;
    }
    outer.effects = unionEffectSets(outer.effects, inner.effects);
    if (known) outer.known = unionEffectSets(outer.known, inner.known);
    outer.readsRandomFrame ||= inner.readsRandomFrame;
    outer.draws ||= inner.draws;
    outer.unresolvedHead ||= inner.unresolvedHead;
    outer.consultsRegistry ||= inner.consultsRegistry;
    const keptOut =
      inner.escapingWrite ||
      (!known && !isEffectSubset(inner.known, undefined));
    if (!keptOut && innerWalked.size > 0) {
      if (outerWalked === undefined) expandedLiterals.set(outer, innerWalked);
      else
        for (const [literal, depth] of innerWalked) {
          const prior = outerWalked.get(literal);
          if (prior === undefined || prior > depth)
            outerWalked.set(literal, depth);
        }
    }
  }

  /** Whether `name` currently resolves to something callable — an operator
   * definition, or a value binding whose type is an arrow. A binding that is
   * not callable (`k := 5`) contributes nothing from an operand position. */
  private isFunctionValued(name: string): boolean {
    const def = definitionOf(this.ce, name);
    if (def === undefined) return false;
    if ('operator' in def) return true;
    const t = def.value.type?.type as Type | undefined;
    return t !== undefined && isCallableType(t);
  }

  /**
   * Contribution of applying a callee that is an expression, neither a name
   * nor a `Function` literal: `fs[1]()`, `make()()`. The callee is evaluated
   * first, so its own effects count. The walk does not know which function
   * it gives. For an index read of a name whose type is DECLARED (`fs[1]`,
   * `fs[i][j]`, with an annotated parameter `fs` or a binding whose type is
   * not inferred), the type of the callee is the element type of that
   * declaration, and the effects that its arrow states are the contract,
   * as for an annotated parameter. Every other callee, and an index read
   * whose type states no effects, is unresolved, as a block local with no
   * known literal (`valueSignatureOf`). An inferred type is not a contract:
   * the type of `[gs[1], us[1]]` with `us: unknown` is the type of `gs[1]`
   * only, and so is the type inferred for a name that holds that list.
   * Ruling (c) does not apply to these callees: they are not parameters.
   *
   * A member call on an unannotated parameter `p` of the literal
   * (`Apply(Field(p, "name"), …)`, `c => c.matches(ink, 0.02)`) keeps ruling
   * (c): the walk knows no more of the function that `p` gives than of `p`
   * itself, and a call of `p` is optimistically pure. The `Field` must be
   * the library operator of a canonical node, and no node of the body may
   * bind the name `p` again (`reboundInBody()`): otherwise the receiver is
   * not known to be the parameter. Unlike a call of `p`, no application
   * recovers the effects of the method: the operand of `h({m: () =>
   * print(1)})` is not a function whose latent effects are projected.
   *
   * A node that is not canonical (the body that the `parallel for` check
   * boxes raw) has the type `unknown`, so its call is unresolved too.
   */
  private applyComputed(callee: Expression, ctx: WalkContext): boolean {
    this.visit(callee, ctx);
    if (
      isFunction(callee, 'Field') &&
      callee.isCanonical &&
      isLibraryOperator(callee, 'Field') &&
      isSymbol(callee.op1)
    ) {
      const receiver = callee.op1.symbol;
      if (
        this.params.has(receiver) &&
        this.params.get(receiver) === null &&
        !this.reboundInBody().has(receiver)
      )
        return false;
    }
    // A field of a value whose type is declared (`c.rate(…)` with `c: ch`
    // and `type ch = record{rate: (integer) -> real}`) is called as a
    // parameter of the type of the field is: its arrow is the contract, and
    // a bare arrow is pure (CE-3066).
    if (isFunction(callee, 'Field') && callee.isCanonical) {
      const root = memberReadRoot(callee);
      if (
        root !== undefined &&
        this.hasDeclaredType(root) &&
        !this.reboundInBody().has(root)
      ) {
        const arrows = arrowArms(callee.type.type);
        if (arrows !== undefined) {
          for (const arrow of arrows)
            this.noteContributorEffects(signatureEffects(arrow));
          return false;
        }
      }
    }
    const root = indexReadRoot(callee);
    const stated =
      root !== undefined && this.hasDeclaredType(root)
        ? statedEffectsOfEveryArm(callee.type.type)
        : undefined;
    if (stated !== undefined) {
      this.noteContributorEffects(stated);
      return false;
    }
    this.state.effects = 'any';
    this.state.unresolvedHead = true;
    return true;
  }

  /** The names that a node of the body binds again (`reboundNames()`: a
   * `let` of a block, the variable of a loop; and every symbol of the
   * target of a `Declare`, a destructuring one included), outside the
   * nested `Function` literals, which have walks of their own. Computed on
   * the first use. */
  private reboundInBody(): ReadonlySet<string> {
    if (this.rebound !== undefined) return this.rebound;
    const names = new Set<string>();
    const seen = new Set<Expression>();
    const scan = (node: Expression): void => {
      if (seen.has(node)) return;
      seen.add(node);
      if (isDictionary(node)) {
        for (const value of node.values) scan(value);
        return;
      }
      if (!isFunction(node) || node.operator === 'Function') return;
      for (const name of reboundNames(node)) names.add(name);
      // A destructuring target (`let (c, d) = pair`) binds each of its
      // leaves, at any depth: every symbol of the target counts.
      if (
        (node.operator === 'Declare' || node.operator === 'DefineFunction') &&
        node.ops[0] !== undefined
      )
        for (const name of node.ops[0].symbols) names.add(name);
      for (const op of node.ops) scan(op);
    };
    scan(this.body);
    this.rebound = names;
    return names;
  }

  /** Whether the type of the name `name` is declared: an annotated
   * parameter of the literal, or a value binding whose type is not
   * inferred. An unannotated parameter can have an inferred type too
   * (`inferredCollectionParameterType`). */
  private hasDeclaredType(name: string): boolean {
    if (this.params.has(name)) return this.params.get(name) !== null;
    const def = definitionOf(this.ce, name);
    return def !== undefined && 'value' in def && !def.value.inferredType;
  }

  /** Contribution of applying the named head `name`. True when the name has no
   * definition. */
  private applyNamed(name: string | undefined): boolean {
    if (name === undefined) return false;

    // A parameter shadows any same-named operator.
    if (this.params.has(name)) {
      const declared = this.params.get(name);
      // `null` = unannotated: optimistically pure (ruling (c)).
      if (declared !== null) this.noteContributorEffects(declared);
      return false;
    }

    // A local symbol bound to a literal earlier in the body: project the
    // literal's latent effects.
    const local = this.localLiterals.get(name);
    if (local !== undefined) {
      this.applyLocal(local, this.ownGroup);
      return false;
    }

    // In the literal of a local function that its body only calls, a call
    // of another local function of that body, or of itself. In a literal
    // that a body runs only while it runs (CE-3208), a call of a local
    // function of that body, or of a body that encloses it. The nearest
    // group that binds the name answers: a parameter or a `let` of the
    // name in a body between, or in this body, hides the members of the
    // outer groups.
    for (
      let group =
        this.outerGroup !== undefined && !this.reboundInBody().has(name)
          ? this.outerGroup
          : undefined;
      group !== undefined;
      group = group.parent
    ) {
      const member = group.members.get(name);
      if (member === undefined) {
        if (group.binds(name)) break;
        continue;
      }
      if (member.inherited !== undefined) {
        this.applyLocal(member, group);
        return false;
      }
      break;
    }

    // A self-call is neutral: the definition under construction is this very
    // literal, and the rest of the body is what classifies it.
    if (name === this.selfName) return false;

    const def = operatorDefinitionOf(this.ce, name);
    if (def === undefined) {
      const t = valueSignatureOf(this.ce, name);
      if (t === 'undeclared') {
        // A generic function whose `function` statement has not run: the
        // canonical route did not install its clause (`isGenericTarget()`,
        // `multi-clause.ts`), and the run installs this literal. Its effects
        // are those of a call of the name: the effects that its signature
        // states and those of its body. A binding of the name (a block local
        // whose callable is not known) hides the generic function.
        const pending =
          definitionOf(this.ce, name) === undefined
            ? (skippedGenericClause(
                walkHome ?? this.ce.context.lexicalScope,
                name,
                this.ce._epsilBatchId
              ) as Expression | undefined)
            : undefined;
        if (pending !== undefined) {
          // A recursive call back into a literal this walk is inside is
          // neutral, as for a stored literal below.
          if (this.expanding.has(name)) return false;
          // A run installs the clause, and a later program can skip
          // another one of the name: the caller re-derives then.
          this.state.consultsRegistry = true;
          this.noteContributorEffects(functionLiteralDeclaredEffects(pending));
          // A literal already walked into this accumulator at this depth or
          // a smaller one adds nothing (`expandedLiterals`).
          let walked = expandedLiterals.get(this.state);
          if (walked === undefined) {
            walked = new Map();
            expandedLiterals.set(this.state, walked);
          }
          const prior = walked.get(pending);
          if (prior !== undefined && prior <= this.depth + 1) return false;
          walked.set(pending, this.depth + 1);
          this.expanding.add(name);
          try {
            walkLiteral(
              this.ce,
              pending,
              this.state,
              this.selfName,
              this.depth + 1,
              this.expanding
            );
          } finally {
            this.expanding.delete(name);
          }
          return false;
        }
        // Dependency order, ruled (v5): an unresolved named head infers
        // `{any}` — sound; the cost is caching for forward references. An
        // explicit annotation over such a walk installs as a TRUSTED contract.
        if (!this.state.deferredBranch) this.state.effects = 'any';
        this.state.unresolvedHead = true;
        return true;
      }
      // A binding whose declared arrow STATES an effect set (including the
      // stated-pure empty one) is a trusted contract: union it and stop. When
      // the arrow is UNSTATED — which is what the `ce.declare(g, '(…) -> …')`
      // then `ce.assign(g, literal)` idiom leaves behind — the contract says
      // nothing about what `g` does, and the only account of it is the
      // `Function` literal the binding currently holds. Walking that literal
      // into this state propagates its effects, its `draws` /
      // `readsRandomFrame` bits and — the reason this branch exists — its
      // `consultsRegistry` bit, so a caller that reaches a protocol dispatcher
      // through a value-bound hop re-derives when a later conformance widens
      // the derived union, instead of freezing the (empty) set it first saw.
      // This mirrors the runtime channel's `valueBindingEffects`
      // (`effects-of.ts`), which likewise trusts a stated declared arrow and
      // otherwise consults the stored value; the two channels must not
      // disagree about the same head. (`docs/TYPE_SYSTEM_ROADMAP.md`,
      // Appendix B, "Changing a field is an effect".)
      //
      // A head already on the expansion stack is a recursive call back into a
      // literal this walk is inside; it is neutral, exactly as a self-call is,
      // and falls through to contribute nothing.
      if (t === undefined && !this.expanding.has(name)) {
        const found = storedFunctionLiteral(this.ce, name);
        const stored = found?.literal;
        const home = found?.home;
        // A later write can give the binding another literal, or a first
        // one, and a stamp of the caller would then keep the effects of the
        // literal it saw: the caller re-derives instead, when
        // `_callableVersion` changes. The literal of a block local comes
        // from the text of its block, which a write does not change; the
        // literal of a variable of a program holds only until a run or the
        // host writes it.
        if (writableCallableBinding(this.ce, name))
          this.state.consultsRegistry = true;
        if (stored !== undefined) {
          // A stored literal already walked into this accumulator at this
          // depth or a smaller one adds nothing (see `expandedLiterals`).
          let walked = expandedLiterals.get(this.state);
          if (walked === undefined) {
            walked = new Map();
            expandedLiterals.set(this.state, walked);
          }
          const prior = walked.get(stored);
          if (prior !== undefined && prior <= this.depth + 1) return false;
          walked.set(stored, this.depth + 1);
          this.expanding.add(name);
          try {
            walkLiteral(
              this.ce,
              stored,
              this.state,
              this.selfName,
              this.depth + 1,
              this.expanding,
              home
            );
          } finally {
            this.expanding.delete(name);
          }
          return false;
        }
      }
      this.noteContributorEffects(t);
      return false;
    }

    // The callee's effect set may be LAZILY DERIVED rather than fixed — a
    // protocol dispatcher unions the inferred effects of the conformers
    // registered right now, and a later conformance can widen it. Reading
    // `def.effects` below goes through the refreshing accessor, so the number
    // this walk uses is current; recording that the walk depended on it is
    // what lets the definition being stamped re-derive instead of freezing
    // (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B, "Changing a field is an
    // effect").
    if (def._deriveEffects !== undefined) this.state.consultsRegistry = true;

    if (def.readsRandomFrame === true) this.state.readsRandomFrame = true;
    // Read from the callee's DERIVED getter, so an explicit `random`, a
    // frame-protocol head, and a callee whose own inference saw a draw all
    // propagate — the same composition rule as the effect union. This is the
    // pending-draw obligation ("a surviving nested `WithRandomSeed` owes the
    // outer frame"), and it rides the `draws` BIT.
    if (def.drawsRandom === true) this.state.draws = true;
    // …and it rides ONLY that bit: "the runtime frame-protocol role is a
    // separate field, NOT THE ARROW" (`docs/EFFECTS-MODEL.md`, "Randomness
    // shapes"). Contributing `{random}` to the enclosing literal's arrow here
    // put the frame-protocol role on the arrow, which stamped
    // `(i) ↦ WithRandomSeed(42, Random())` as `random` while the runtime
    // channel called the same expression PURE — and every operator that reads
    // a lambda's LATENT set inherited the disagreement (`Map` impure where
    // `Comprehension`, which sees the body directly, was pure). The body's own
    // draw is removed by the position's DISCHARGE in `visit`, mirroring
    // `effectsOf`; nothing needs to be added in its place.
    this.noteContributorEffects(def.effects);
    return false;
  }

  /**
   * The contribution of the write that the `Assign` `expr` makes to its
   * target. `target` is the target itself, or a leaf of a destructuring
   * target: each cell and each field of `(a[1], p.x, n) := v` is labelled as a
   * single store to it, and its names as a write of these names.
   *
   * `Assign` spells two different operations. When the target is a `Field`
   * whose receiver is declared to be a mutable object, it is a HEAP STORE:
   * it overwrites a field of the object the caller handed in, so the
   * mutation is observable to the caller and the function is not pure
   * ("Changing a field is an effect", `docs/TYPE_SYSTEM_ROADMAP.md`
   * Appendix B). It gets no confinement exemption — the confinement
   * analysis proves that a write cannot outlive the call, which is never
   * true of a store into someone else's object ("Confinement does not
   * apply to `state`", `docs/EFFECTS-MODEL.md`). Everything else — a plain
   * name, a receiver whose declared type does not establish an object — stays
   * on the `scope` path, where `assignTargets` judges the write on the base
   * symbol.
   */
  private assignTarget(
    expr: Expression & FunctionInterface,
    ctx: WalkContext,
    target: Expression | undefined = expr.ops[0]
  ): void {
    const places = isFunction(target, 'Tuple')
      ? tuplePatternPlaces(target)
      : [];
    if (places.length > 0) {
      for (const place of places) this.assignTarget(expr, ctx, place);
      const names = patternLeaves(target!, (leaf) =>
        isStoredPlace(leaf) ? [] : undefined
      );
      if (names.length > 0) this.scopeWrite(names, ctx, /* confinable */ true);
      return;
    }
    // The store of a cell, `Assign(At(x, p…), v)`: `state` for an array
    // base, both labels when the types do not decide (`cellStore()`).
    if (this.cellStore(expr, ctx, target)) return;
    // The receiver of a property is evaluated: `g().x = v` calls `g`.
    if (isFunction(target, 'Field')) this.visit(target.ops[0], ctx);
    if (isFunction(target, 'ProtocolProperty') && target.nops === 3)
      this.visit(target.ops[2], ctx);
    const store = this.propertyStoreTarget(target);
    if (store === undefined) {
      this.scopeWrite(writtenNames(target, true), ctx, /* confinable */ true);
      return;
    }
    this.noteContributorEffects(['state']);
    // …plus whatever the AUTHORED `set` accessor's body does, when the name
    // is answered by a computed property rather than a stored slot. The
    // unqualified `p.name = v` keeps its `Field` target through
    // canonicalization, so this arm — not the `ProtocolProperty` one — is
    // where a setter that draws, or writes an outer binding, has to be
    // accounted for. Union over every protocol declaring the name, since
    // which one answers is a runtime question; a field-backed accessor is a
    // host callback and adds nothing (`protocolAccessorEffects`,
    // `effects-of.ts`). Registry-derived, hence `consultsRegistry`: the set
    // widens as conformances register, and the definition being stamped
    // must re-derive rather than freeze what the registry said here.
    //
    // Skipped when the receiver's DECLARED layout owns the name: the slot
    // store wins that precedence and no accessor runs, so unioning one in
    // would attribute code that cannot execute. A QUALIFIED store never
    // skips — it goes through the protocol view, whose accessor runs even
    // for a field-backed property — and narrows the union to the protocol
    // it names.
    if (
      store.protocol !== undefined ||
      !this.layoutOwns(store.receiver, store.name)
    ) {
      this.state.consultsRegistry = true;
      this.noteContributorEffects(
        protocolAccessorEffects(this.ce, store.name, 'set', store.protocol)
      );
    }
  }

  /**
   * The parts of the target of an `Assign` if it is, or may be, a property
   * STORE — `undefined` when it is not one.
   *
   * Two target shapes spell the same write: `Field(receiver, "name")` is the
   * unqualified `p.name = v`, and `ProtocolProperty(P, "name", receiver)` is
   * the qualified `p.(P.name) = v`. Both keep their shape through
   * canonicalization, and neither writes a binding.
   *
   * For the unqualified shape the receiver's declared type decides: an object
   * type, or a declaration that establishes nothing about it.
   *
   * The UNDECIDED case is a `state` too, and that is the load-bearing half.
   * After the property rebinding sugar retired, assignment through a `Field`
   * target is a store and never a binding write, so a receiver nothing is known
   * about is either a heap store or a runtime error — `state` is the sound
   * over-approximation of both, and a `scope` label (or none at all) is a claim
   * about a receiver no one has looked at. Without it,
   * `function k(x) pure { x.id = "Z" }` was ACCEPTED and mutated its caller's
   * object behind the `pure` contract: an unannotated parameter yields no type,
   * the write fell to the `scope` path, and `assignTargets` attributed it to the
   * parameter `x`, which confinement then exempted.
   *
   * A receiver whose declared type IS decided and is not an object is not a
   * store: `p.name = v` on a record or a tuple is `immutable-value-assignment`,
   * which changes nothing and needs no label. (One over-approximation remains:
   * a decided non-object in the MIDDLE of a chain — `r.a.b = v` where `r.a` is
   * a record — is indistinguishable here from an undecided step, so it takes
   * the `state` branch. The program faults either way.)
   *
   * The FIELD NAME is not consulted, and does not need to be. Assignment
   * through a `Field` target is a store and never a binding write
   * (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B, "Assigning to a property"), so
   * on an object receiver it either writes a slot, runs a protocol property's
   * `set` accessor — which exists only on objects, so it too is a heap write —
   * or faults on a name the object has neither way. `state` is the sound label
   * for all three; `scope` would be false for all three.
   *
   * The receiver need not be a bare symbol: a field chain (`p.child.age = 3`)
   * and an indexed element (`xs[i].age = v`) store through to the same heap
   * cell, and {@link Walker.receiverType} resolves both structurally from the
   * declared parameter types.
   *
   * Those declared types are the only usable evidence here: inside a `Function`
   * literal the body is not yet in a frame that binds the parameters, so
   * canonicalizing the receiver and reading its type reports `unknown` and
   * decides nothing. Everything the declaration does not positively establish —
   * a parameter with no annotation, a step of the chain whose type is not an
   * object — answers `false` and takes the conservative `scope` path.
   *
   * `isObjectFieldStore()` in `effects-of.ts` decides the same question for the
   * runtime channel, by the same rule on the evidence available there (a bare
   * symbol off its definition, anything else off its canonical type). The two
   * must not disagree about the same assignment.
   */
  private propertyStoreTarget(
    target: Expression | undefined
  ): { receiver: Expression; name: string; protocol?: string } | undefined {
    // The QUALIFIED spelling `p.(P.name) = v` keeps its
    // `ProtocolProperty(P, "name", p)` target through canonicalization. It is
    // unconditionally a store: a protocol that declares a settable property
    // admits object conformers only, and the write goes to an accessor either
    // way. No receiver evidence is needed, and none is available inside an
    // unentered literal anyway.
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
    if (!isFunction(target, 'Field')) return undefined;
    const name = target.ops[1];
    const receiver = target.ops[0];
    if (!isString(name) || receiver === undefined) return undefined;
    // One predicate for both channels — see `mayStoreIntoReceiverOfType` in
    // `effects-of.ts` for the rule and why an undecided type, and a union with
    // an object arm, both count.
    if (!mayStoreIntoReceiverOfType(this.receiverType(receiver)))
      return undefined;
    return { receiver, name: name.string };
  }

  /**
   * Does the receiver's DECLARED layout own `name` as a stored field?
   *
   * The static counterpart of `layoutDeclaresField()` in `effects-of.ts`: when
   * the layout declares the name, the assignment is a slot store and no
   * protocol accessor can run (`objectLayoutOwnsField()` in
   * `library/collections.ts` states that precedence). `false` whenever the
   * declaration does not settle it, which keeps the accessor union — the
   * conservative direction.
   */
  private layoutOwns(receiver: Expression | undefined, name: string): boolean {
    const declared = this.receiverType(receiver);
    if (declared === undefined) return false;
    return objectLayoutOfType(declared)?.elements[name] !== undefined;
  }

  /**
   * The static type of an assignment target's RECEIVER, resolved structurally
   * from the declared parameter types — no canonicalization and no evaluation,
   * because inside an unentered `Function` literal neither is available.
   *
   * Three shapes, so that a store reaches the same verdict however deep the
   * receiver is written: a bare symbol is a parameter (`p.age = 3`), a `Field`
   * is one step down a chain (`p.child.age = 3`), and an `At` is an element of
   * an indexed collection (`xs[i].age = 3`). All three store through to the
   * very same heap cell — the evaluator walks the chain and stores at the end
   * — so labelling only the bare-symbol case would let a nested store pass as
   * a `scope` write.
   *
   * `undefined` for everything else, and for any step whose type is not an
   * object layout: the caller then takes the conservative path.
   */
  private receiverType(receiver: Expression | undefined): Type | undefined {
    if (receiver === undefined) return undefined;
    const name = sym(receiver);
    if (name !== undefined) return this.paramTypes.get(name);
    if (isFunction(receiver, 'Field')) {
      const base = this.receiverType(receiver.ops[0]);
      const field = receiver.ops[1];
      if (base === undefined || !isString(field)) return undefined;
      return objectLayoutOfType(base)?.elements[field.string];
    }
    if (isFunction(receiver, 'At')) {
      const base = this.receiverType(receiver.ops[0]);
      return base === undefined ? undefined : collectionElementType(base);
    }
    return undefined;
  }

  /**
   * The store of a cell, `Assign(At(x, p…), v)` or `AddTo(At(x, p…), e)`,
   * labelled by `cellStoreLabels()` (`effects-of.ts`), the rule of both
   * channels: `state` for an array base, `scope` (judged on the name `x`, as
   * the element write of a list variable) when the types prove a list, both
   * when they do not decide. The type of `x` is its declared parameter type,
   * the type of the local or the parameter that the node of `x` is bound to
   * (`homeValueType()`, the type that the run-time channel reads), or the
   * type of its definition. The positions of the target, and a root
   * that is not a name, are visited. False, with nothing recorded, for an
   * `AddTo` whose types prove a list: the caller judges it as a rebinding.
   */
  private cellStore(
    expr: Expression & FunctionInterface,
    ctx: WalkContext,
    target: Expression | undefined = expr.ops[0]
  ): boolean {
    if (!isFunction(target, 'At') || target.nops < 2) return false;
    const root = target.ops[0];
    const name = sym(root);
    let rootType: Type | undefined;
    if (name !== undefined) {
      rootType = this.paramTypes.get(name);
      if (rootType === undefined && ctx.declared.has(name))
        rootType = homeValueType(root, name);
      else if (rootType === undefined) {
        const def = definitionOf(this.ce, name);
        if (def !== undefined && 'value' in def) rootType = def.value.type.type;
      }
    } else rootType = this.receiverType(root);
    const labels = cellStoreLabels(
      rootType,
      target.nops - 1,
      name !== undefined
    );
    if (expr.operator === 'AddTo' && !labels.state) return false;
    if (labels.state) this.noteContributorEffects(['state']);
    if (labels.scope) this.scopeWrite([name], ctx, /* confinable */ true);
    if (name === undefined) this.visit(root, ctx);
    for (const op of target.ops.slice(1)) this.visit(op, ctx);
    return true;
  }

  /** An `Assign` that writes the names `targets` (`assignTargets()`):
   * `{scope}` unless provably confined. */
  private scopeWrite(
    targets: readonly (string | undefined)[],
    ctx: WalkContext,
    confinable: boolean
  ): void {
    // Destructuring / compound targets are judged per target symbol; any
    // target the analysis cannot resolve ⇒ `scope`.
    // NOTE (2026-08-15): an "implicit local declaration" exemption — treating
    // an `Assign` to a name with no visible outer binding as confined, since
    // evaluation creates a call-local binding — was tried here and REVERTED.
    // It is unsound for a literal that is walked standalone: a closure
    // writing a variable of its ENCLOSING literal (`makeCounter`'s
    // `count := count + 1`) sees the same "no visible binding" as a genuine
    // fresh temp, because the enclosing literal's lexical locals are not in
    // the definition registry — and the closure's arrow then claimed PURE
    // while every call returned a different value. Not provably confined ⇒
    // `scope` stays the rule; a fresh-temp body opts out with a `Declare`
    // (`let`) or a `scope` annotation.
    const confined =
      confinable &&
      targets.length > 0 &&
      targets.every(
        (name) =>
          name !== undefined &&
          ctx.declared.has(name) &&
          !this.captured.has(name)
      );
    if (!confined) {
      this.noteContributorEffects(['scope']);
    }
  }

  /**
   * Contribution of applying the local function `local`. `group` holds the
   * local functions of the body that declares it, which its literal can
   * call when the body only calls it.
   */
  private applyLocal(local: LocalLiteral, group: HelperGroup): void {
    const inherited = local.inherited;
    // Only scope can be discharged. A helper that cannot escape still
    // needs a walk to check its writes and record random draws.
    if (inherited === undefined) {
      if (local.stated !== undefined) this.noteContributorEffects(local.stated);
      else
        walkLiteral(
          this.ce,
          local.literal,
          this.state,
          this.selfName,
          this.depth + 1,
          this.expanding
        );
      return;
    }
    // A call back into a literal of the group that this walk is inside is
    // neutral, as a self-call is: the walk of that literal accounts for its
    // body. The effects of a recursive group are the union of the effects
    // of the bodies it reaches, each walked once.
    if (group.active.has(local.literal)) return;
    // A call inside a member of the group keeps the depth of its caller:
    // `active` stops a cycle, so a chain of members is bounded by the
    // number of members, and must not reach the depth guard.
    const depth = group === this.outerGroup ? this.depth : this.depth + 1;
    // A member already walked into this accumulator at this depth or a
    // smaller one adds nothing: its contribution is a union that only grows,
    // and its `inherited` names are fixed. A stated helper adds its contract
    // and the bits of its inner walk, which are the same at each call.
    // Without this, helpers that call the next one twice are walked once for
    // each call path (2^n).
    let walked = walkedHelpers.get(this.state);
    if (walked === undefined) {
      walked = new Map();
      walkedHelpers.set(this.state, walked);
    }
    const walkedAt = walked.get(local.literal);
    if (walkedAt !== undefined && walkedAt <= depth) return;
    walked.set(local.literal, depth);
    group.active.add(local.literal);
    try {
      if (local.stated !== undefined)
        this.applyStatedHelper(
          local.literal,
          local.stated,
          inherited,
          group,
          depth
        );
      else
        walkLiteral(
          this.ce,
          local.literal,
          this.state,
          this.selfName,
          depth,
          this.expanding,
          undefined,
          inherited,
          group
        );
    } finally {
      group.active.delete(local.literal);
    }
  }

  /**
   * Contribution of applying a local function that the body only calls
   * (`onlyCalledLocalLiterals()`) whose declaration states the effect set
   * `stated`. The stated set is the contract for every label other than
   * `scope`; `scope` is added only when the walk of `literal`, with the
   * names `inherited` from the body confined, finds a write that escapes or
   * cannot account for one (`any`). The walk runs into a state of its own,
   * so no label beyond the contract reaches the body; its other bits (the
   * random frame, the draws, an unresolved head, the registry) are kept, as
   * in a discharged sub-walk.
   */
  private applyStatedHelper(
    literal: Expression,
    stated: EffectSet,
    inherited: ReadonlySet<string>,
    group: HelperGroup,
    depth: number
  ): void {
    const inner: WalkState = {
      deferredBranch: this.state.deferredBranch,
      effects: undefined,
      readsRandomFrame: false,
      draws: false,
      unresolvedHead: false,
      known: undefined,
      escapingWrite: false,
      consultsRegistry: false,
    };
    walkLiteral(
      this.ce,
      literal,
      inner,
      this.selfName,
      depth,
      this.expanding,
      undefined,
      inherited,
      group
    );
    const outer = this.state;
    const writes =
      inner.effects === 'any' || (inner.effects?.includes('scope') ?? false);
    if (stated === 'any') {
      outer.effects = 'any';
      outer.known = 'any';
      outer.escapingWrite ||= inner.escapingWrite;
    } else {
      // The proven-mutation bit follows the kept labels, as it does for a
      // stated set in `noteContributorEffects`. A `scope` that is kept only
      // because the helper calls a name with no definition is not a known
      // effect, nor proof.
      const writesKnown =
        inner.known === 'any' || (inner.known?.includes('scope') ?? false);
      const kept = stated.filter((label) => label !== 'scope' || writesKnown);
      if (kept.length > 0) this.noteContributorEffects(kept);
      if (writes && !writesKnown && stated.includes('scope'))
        outer.effects = unionEffectSets(outer.effects, ['scope']);
    }
    outer.readsRandomFrame ||= inner.readsRandomFrame;
    outer.draws ||= inner.draws;
    outer.unresolvedHead ||= inner.unresolvedHead;
    outer.consultsRegistry ||= inner.consultsRegistry;
  }

  /**
   * Union a RESOLVED contributor's effect set into the walk, marking the
   * proven-mutation bit when the set concretely contains `scope`. The `any`
   * set deliberately does NOT mark it: `any` is conservatism (an unresolved
   * or collapsed account), and the default-`!scope` ceiling must never fire
   * on conservatism — only on a positively established world mutation.
   */
  private noteContributorEffects(set: EffectSet | undefined): void {
    this.state.effects = unionEffectSets(this.state.effects, set);
    this.state.known = unionEffectSets(this.state.known, set);
    if (Array.isArray(set) && set.includes('scope'))
      this.state.escapingWrite = true;
  }
}

/** The name `c` when `expr` reads a member of it through fields and
 * indexes (`Field(c, "f")`, `Field(At(c, i), "f")`), otherwise
 * `undefined`. */
function memberReadRoot(expr: Expression): string | undefined {
  if (isSymbol(expr)) return expr.symbol;
  if (!isFunction(expr, 'Field') && !isFunction(expr, 'At')) return undefined;
  return memberReadRoot(expr.op1);
}

/** The arrows of `t` when `t` is an arrow, or a union whose every member is
 * an arrow, through transparent aliases; otherwise `undefined`. A nominal
 * type is not an arrow. */
function arrowArms(
  t: Readonly<Type>,
  seen?: AliasDescent
): Readonly<Type>[] | undefined {
  // A self-referential alias stops at its first repeat.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return undefined;
  const type = unfolded.type;
  if (typeof type === 'string') return undefined;
  if (type.kind === 'signature') return [type];
  if (type.kind !== 'union') return undefined;
  const arms: Readonly<Type>[] = [];
  for (const member of type.types) {
    const inner = arrowArms(member, unfolded.seen);
    if (inner === undefined) return undefined;
    arms.push(...inner);
  }
  return arms;
}

/** The name `fs` when `expr` is an index read of it, `At(fs, i)` or
 * `At(At(fs, i), j)`, otherwise `undefined`. */
function indexReadRoot(expr: Expression): string | undefined {
  if (!isFunction(expr, 'At')) return undefined;
  return isSymbol(expr.op1) ? expr.op1.symbol : indexReadRoot(expr.op1);
}

/**
 * The effects that every arm of the type `t` of a callee states: the union
 * of the stated sets when `t` is an arrow that states its effects, or a
 * union or an intersection whose every member is such an arrow; otherwise
 * `undefined`. `signatureEffects()` drops an arm that states nothing, so
 * the callee `if c { pure } else { unstated }` would read as `pure`.
 */
function statedEffectsOfEveryArm(
  t: Readonly<Type>,
  seen?: AliasDescent
): EffectSet | undefined {
  // A self-referential alias (`F = F & (() pure -> number)`) stops at its
  // first repeat: that arm states nothing.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return undefined;
  const type = unfolded.type;
  if (typeof type === 'string') return undefined;
  if (type.kind === 'signature') return signatureEffects(type);
  if (type.kind !== 'union' && type.kind !== 'intersection') return undefined;
  let effects: EffectSet | undefined = [];
  for (const member of type.types) {
    const stated = statedEffectsOfEveryArm(member, unfolded.seen);
    if (stated === undefined) return undefined;
    effects = unionEffectSets(effects, stated);
  }
  return effects;
}

/**
 * Whether `t` denotes a callable value: the bare `function` primitive, an
 * arrow, or a union/intersection containing one.
 *
 * Deliberately NARROWER than the runtime channel's `couldBeCallable`: `unknown`
 * and `any` are excluded. This predicate arms the unresolved-operand `{any}`
 * rule, and most user-function parameters are typed `unknown` — admitting them
 * would collapse every literal that passes a free symbol to an ordinary head.
 * Only a position DECLARED callable (an arrow slot, the bare `function`
 * primitive, an explicit arrow parameter) says "this operand is a callback".
 *
 * An arrow slot counts — under compatibility admission (Design E §3) it is
 * primitive `function` for every admission and subtyping question, and this is
 * one of them.
 */
function isCallableType(t: Type): boolean {
  if (typeof t === 'string') return t === 'function';
  if (t.kind === 'signature') return true;
  if (t.kind === 'union' || t.kind === 'intersection')
    return (t.types as Type[]).some(isCallableType);
  return false;
}

/**
 * Whether `def` takes a callback in ANY parameter position — see
 * {@link isCallableType}; any arm of an overload set suffices.
 *
 * Position-insensitive: it answers "could an operand of this operator be a
 * callback at all", which keeps the unresolved-operand `{any}` rule off
 * `Add`, `Total` and every other callback-free operator. It is the gate for
 * the arguments of an `Apply`; the operands of a head use the per-position
 * {@link acceptsCallableAt} (CE-3066).
 */
function acceptsCallable(def: BoxedOperatorDefinition | undefined): boolean {
  if (def === undefined) return false;
  const t = def.signature.type;
  if (typeof t === 'string') return false;
  const arms =
    t.kind === 'signature'
      ? [t]
      : t.kind === 'intersection'
        ? (signatureArms(t) ?? [])
        : [];
  for (const arm of arms) {
    const params = [
      ...(arm.args ?? []),
      ...(arm.optArgs ?? []),
      ...(arm.variadicArg ? [arm.variadicArg] : []),
    ];
    if (params.some((p) => isCallableType(p.type))) return true;
  }
  return false;
}

/**
 * Whether `def` takes a callback at the operand `index` in some arm of its
 * signature: the parameter that the index names (a required, an optional or
 * the variadic parameter) has a callable type ({@link isCallableType}).
 *
 * The gate of an unresolved name at an operand of a library operator
 * (`Walker.projectOperands`). A name at a position that takes no callback is
 * not a callback, so it gives no `{any}`: `IndexWhere(xs, c => c > u)` with a
 * local list `xs` (CE-3066). A name that may hold a function (a parameter, a
 * local literal, a binding of a callable type) is still projected at every
 * invoking position.
 */
function acceptsCallableAt(
  def: BoxedOperatorDefinition | undefined,
  index: number
): boolean {
  if (def === undefined) return false;
  const t = def.signature.type;
  if (typeof t === 'string') return false;
  const arms =
    t.kind === 'signature'
      ? [t]
      : t.kind === 'intersection'
        ? (signatureArms(t) ?? [])
        : [];
  for (const arm of arms) {
    const fixed = [...(arm.args ?? []), ...(arm.optArgs ?? [])];
    const param =
      index < fixed.length ? fixed[index] : (arm.variadicArg ?? undefined);
    if (param !== undefined && isCallableType(param.type)) return true;
  }
  return false;
}

/**
 * Whether the call `expr` applies a function value that it receives at the
 * operand `index` only while it runs (CE-3208): `expr` is a call of a pure
 * operator of the standard library that can invoke that operand and
 * declares `keeps: false` there (`keepsAt()`). `Count(xs, p)`, `CountIf`,
 * `Any`, `All` and `IndexWhere` are such calls. `Map(xs, f)` is not: its
 * lazy result keeps `f`. `ForAll(p, S)` and `Limit(f, 0)` are not either:
 * staying unevaluated, with the literal, is their usual result.
 *
 * A call of an admitted operator that stays unevaluated (its collection has
 * no value or is unbounded, a verdict of the predicate is undecided, a limit
 * is reached) holds the literal, as `Hold(go(1))` holds a call of a local
 * function that the body only calls: both are read as calls during the
 * application.
 */
function appliesOnlyDuringCall(expr: Expression, index: number): boolean {
  if (!isFunction(expr) || !isLibraryOperator(expr)) return false;
  const def =
    expr.operatorDefinition ?? operatorDefinitionOf(expr.engine, expr.operator);
  if (def === undefined || !def.invokesAt(index) || def.keepsAt(index))
    return false;
  return def.effects === undefined || def.effects.length === 0;
}

/**
 * Whether a call of the name `name` with the operands `args` is known to
 * invoke its operand `at`.
 *
 * - A function defined by a literal: a body that visibly calls the parameter
 *   ({@link literalCallsOperand}).
 * - A protocol dispatcher: an implementation that visibly calls it, or a
 *   library twin that takes a callback.
 * - An operator with no body to read (a library or a host operator), at a
 *   position that its `invokes` metadata does not exclude: `true` for the
 *   call that the walk is projecting (`strict` false), which keeps the
 *   answer the metadata gave; inside the body of a wrapper (`strict` true),
 *   only an operator that declares a callback parameter
 *   ({@link acceptsCallable}), so that `ListFrom(args)` and `g + 1` are not
 *   calls of `g`.
 * - A name with no function that the walk can read (no definition yet, a
 *   variable that holds no function literal): `false`.
 */
function headCallsOperand(
  ce: ComputeEngine,
  name: string,
  args: readonly Expression[],
  at: number,
  strict: boolean
): boolean {
  const def = operatorDefinitionOf(ce, name);
  if (def !== undefined) {
    if (!def.invokesAt(at)) return false;
    if (def._lambdaLiteral !== undefined)
      return literalCallsOperand(ce, def._lambdaLiteral, args, at);
    const marks = protocolDispatcherMarks(def);
    if (marks.member !== undefined)
      return dispatcherCallsOperand(ce, marks.member, marks.twin, args, at);
    return strict ? acceptsCallable(def) : true;
  }
  const stored = storedFunctionLiteral(ce, name);
  if (stored !== undefined)
    return literalCallsOperand(ce, stored.literal, args, at, stored.home);
  return false;
}

/**
 * Whether a call of the protocol member `member` is known to invoke its
 * operand `at`: an implementation that a call can reach visibly calls the
 * parameter, or the library twin (the operator that a bare call falls back
 * to) takes a callback. A pending conformance is not a dispatch candidate.
 * A host implementation has no body to read, and is no proof.
 */
function dispatcherCallsOperand(
  ce: ComputeEngine,
  member: string,
  twin: string | undefined,
  args: readonly Expression[],
  at: number
): boolean {
  if (twin !== undefined) {
    const twinDef = ce.lookupDefinition(twin);
    if (
      twinDef !== undefined &&
      'operator' in twinDef &&
      twinDef.operator.invokesAt(at) &&
      acceptsCallable(twinDef.operator)
    )
      return true;
  }
  for (const record of indexedProtocolsWithFunction(
    ce._protocolRegistry,
    member
  )) {
    for (const edge of protocolEdges(record)) {
      if (edge.pending) continue;
      const impl = edge.impl?.[member];
      if (impl === undefined) continue;
      if (typeof (impl as { host?: unknown }).host === 'function') continue;
      if (literalCallsOperand(ce, impl as Expression, args, at)) return true;
    }
  }
  return false;
}

/**
 * Whether a call of the function literal `literal` with the operands `args`
 * visibly calls the function that its operand `at` binds: the parameter at
 * that position is one of {@link calledParameters}. After a `Spread` operand
 * the position does not name a parameter, and the answer is whether the body
 * calls any parameter.
 */
function literalCallsOperand(
  ce: ComputeEngine,
  literal: Expression,
  args: readonly Expression[],
  at: number,
  home?: Scope
): boolean {
  if (!isFunction(literal, 'Function')) return false;
  const called = calledParameters(ce, literal, home);
  if (called.size === 0) return false;
  for (let k = 0; k < at; k++) if (isFunction(args[k], 'Spread')) return true;
  const params = literal.ops.slice(1);
  const rest = restParameterIndex(params);
  const param = rest >= 0 && at >= rest ? params[rest] : params[at];
  if (param === undefined || isDestructuringParameter(param)) return false;
  return called.has(functionLiteralParameterName(param));
}

interface CalledParameters {
  readonly called: ReadonlySet<string>;
  readonly conformanceVersion: number;
  readonly callableVersion: number;
}

const CALLED_PARAMETERS = new WeakMap<Expression, CalledParameters>();

/**
 * The scans of {@link calledParameters} in progress, innermost last, each
 * with the literals that a back edge reached during it (its cuts). A cycle
 * (a function that passes its parameter to itself, two functions that pass
 * it to each other) answers "no call" at the back edge: the result of the
 * cut literal, and of every scan that started after it, is then one pass
 * over the cycle and can miss a call. Such a result depends on which scan
 * started first, so it is not kept after the query.
 */
const calledParametersInFlight: {
  literal: Expression;
  cuts: Set<Expression>;
  /** See `startEffectsComputation()`. */
  start: number;
}[] = [];

/**
 * The results of the scans of one query (the outermost call of
 * {@link calledParameters}), each with the cut literals it depends on that
 * are still being scanned. They are kept while the engine may discard what
 * it declared, when {@link CALLED_PARAMETERS} is not written, so that a
 * chain of functions in which each body calls the next one twice is scanned
 * once per function, not once per path. A result that depends on a cut is
 * removed when the scan of the cut literal ends: a later scan then sees the
 * finished result of that literal.
 */
let calledParametersQuery:
  | Map<Expression, { result: CalledParameters; cuts: ReadonlySet<Expression> }>
  | undefined = undefined;

/** Record that every scan in progress from the scan of `literal` on, and
 * every derivation of an effect set that started after it, depends on the
 * incomplete answer of `literal`. */
function noteCalledParametersCut(literal: Expression): void {
  const from = calledParametersInFlight.findIndex((f) => f.literal === literal);
  if (from < 0) return;
  notePartialEffects(calledParametersInFlight[from].start);
  for (let k = from; k < calledParametersInFlight.length; k++)
    calledParametersInFlight[k].cuts.add(literal);
}

/**
 * The parameters of the function literal `literal` that its body VISIBLY
 * calls during a call of the literal:
 *
 * - the parameter is the head of a call (`g(1)`), or the callee of an
 *   `Apply`;
 * - the parameter is an operand, as a symbol, of a call that is known to
 *   invoke that operand ({@link headCallsOperand}, strict): `map(g, xs)`,
 *   or a function whose body visibly calls the parameter that receives it;
 * - one of these holds in a nested literal that the call runs: a literal
 *   that is applied where it is written, or that is an operand of a call
 *   known to invoke it (`map(x => g(x), xs)`).
 *
 * Every other use is no proof of a call: the parameter in a list, bound to
 * a local, returned, passed to a function that keeps it or to a head with
 * no definition, mentioned in a literal that the body keeps or returns. The
 * scan reads the text of the body and follows no value, so a call through
 * an alias (`let h = g; h(1)`) is not seen.
 *
 * An answer in either direction gives a sound effect set: the scan decides
 * only whether a mutation by the callback is PROVEN for the caller.
 *
 * @param home The scope that the names of the literal are read from, when
 * it is not the scope of its body: see {@link walkLiteral}.
 */
function calledParameters(
  ce: ComputeEngine,
  literal: Expression & FunctionInterface,
  home?: Scope
): ReadonlySet<string> {
  const current = (c: CalledParameters | undefined): c is CalledParameters =>
    c !== undefined &&
    c.conformanceVersion === ce._conformanceVersion &&
    c.callableVersion === ce._callableVersion;
  const kept = CALLED_PARAMETERS.get(literal);
  if (current(kept)) return kept.called;
  const inQuery = calledParametersQuery?.get(literal);
  if (inQuery !== undefined && current(inQuery.result)) {
    // The scans in progress now depend on what this result depends on.
    for (const cut of inQuery.cuts) noteCalledParametersCut(cut);
    return inQuery.result.called;
  }
  if (calledParametersInFlight.some((f) => f.literal === literal)) {
    noteCalledParametersCut(literal);
    return new Set();
  }

  const outermost = calledParametersQuery === undefined;
  const query = (calledParametersQuery ??= new Map());
  const frame = {
    literal,
    cuts: new Set<Expression>(),
    start: startEffectsComputation(),
  };
  calledParametersInFlight.push(frame);
  try {
    const result: CalledParameters = {
      conformanceVersion: ce._conformanceVersion,
      callableVersion: ce._callableVersion,
      called: scanCalledParameters(ce, literal, home),
    };
    // The results that depend on the incomplete answer of this literal are
    // dropped: the next scan reads the finished one.
    for (const [other, entry] of query)
      if (entry.cuts.has(literal)) query.delete(other);
    const cycle = frame.cuts.size > 0;
    const pending = new Set(frame.cuts);
    pending.delete(literal);
    query.set(literal, { result, cuts: pending });
    // A result read while the engine may discard what it declared (the
    // Epsil static check, the trial of an overload arm) is not kept past
    // the query: the definitions it read may not survive.
    if (!cycle && !ce._resultMayBeDiscarded())
      CALLED_PARAMETERS.set(literal, result);
    return result.called;
  } finally {
    calledParametersInFlight.pop();
    if (outermost) calledParametersQuery = undefined;
  }
}

/**
 * The names that the node `node` binds again for its operands: the binders
 * of its scope (the variable of a loop, the index of a `Sum`), and the names
 * that a statement of a `Block` declares. The bindings of the scope are not
 * read: a scope also holds a binding for each outer name that its node only
 * uses.
 */
function reboundNames(node: Expression & FunctionInterface): string[] {
  const names: string[] = [...(node.localScope?.binderNames ?? [])];
  if (node.operator === 'Block')
    for (const statement of node.ops)
      if (
        isFunction(statement, 'Declare') ||
        isFunction(statement, 'DefineFunction')
      ) {
        const name = sym(statement.ops[0]);
        if (name !== undefined) names.push(name);
      }
  return names;
}

/**
 * The last walk of the body of a literal by {@link scanCalledParameters}:
 * the scope it read names from, each question it asked
 * (`operandIsCalled()`) with its answer, in order, and the parameters it
 * found. The walk reads the text of the body, which does not change, and
 * asks these questions, whose answers depend on the definitions: when the
 * same questions asked again in the same order get the same answers, a new
 * walk would take the same path and find the same parameters.
 */
interface CalledParametersLog {
  readonly home: Scope | undefined;
  readonly questions: readonly CalledParametersQuestion[];
  readonly called: ReadonlySet<string>;
}

interface CalledParametersQuestion {
  readonly node: Expression & FunctionInterface;
  readonly at: number;
  readonly scope: Scope | undefined;
  readonly answer: boolean;
}

const CALLED_PARAMETERS_LOG = new WeakMap<Expression, CalledParametersLog>();

/** The number of walks of a body by {@link scanCalledParameters}: a test
 * reads it to count work (CE-3074). @internal */
let calledParametersWalks = 0;

/** See {@link calledParametersWalks}. @internal */
export function calledParametersWalkCount(): number {
  return calledParametersWalks;
}

/**
 * The scan behind {@link calledParameters}, with no cycle guard of its own.
 *
 * The result of a scan is not kept across a change of the definitions
 * (`_callableVersion`), and is not kept at all in the static check, so the
 * scan runs again each time a definition reads the literal. It walks the
 * body only when its questions get other answers than in its last walk
 * ({@link CalledParametersLog}): otherwise it asks the questions again, in
 * the same order, and returns what the last walk found. A walk of each body
 * at each new definition made the time to check a program grow with the
 * square of the number of its functions (CE-3074).
 */
function scanCalledParameters(
  ce: ComputeEngine,
  literal: Expression & FunctionInterface,
  home: Scope | undefined
): Set<string> {
  // The names of the literal are read from the scope it was boxed in.
  const start = home ?? literalHome(literal) ?? walkHome;
  const log = CALLED_PARAMETERS_LOG.get(literal);
  let answers: boolean[] | undefined = undefined;
  if (log !== undefined && log.home === start) {
    const names = new Set(functionLiteralBoundNames(literal.ops.slice(1)));
    const outer = walkHome;
    let same = true;
    answers = [];
    try {
      for (const q of log.questions) {
        walkHome = q.scope;
        const answer = operandIsCalledBy(ce, names, q.node, q.at);
        answers.push(answer);
        if (answer !== q.answer) {
          same = false;
          break;
        }
      }
    } finally {
      walkHome = outer;
    }
    if (same) return new Set(log.called);
  }
  return walkCalledParameters(ce, literal, start, answers);
}

/** Whether the operator `head` applies its first operand to the ones that
 * follow. `CallOrMultiply(f, x)` does when `f` is a function. */
function appliesFirstOperand(head: string): boolean {
  return head === 'Apply' || head === 'ApplyWhole' || head === 'CallOrMultiply';
}

/**
 * Whether the call `node` of the body of a literal whose parameters are
 * `names` is known to invoke its operand `k` (`operandIsCalled()` of
 * {@link walkCalledParameters}).
 */
function operandIsCalledBy(
  ce: ComputeEngine,
  names: ReadonlySet<string>,
  node: Expression & FunctionInterface,
  k: number
): boolean {
  let name = node.operator;
  let args = node.ops;
  let at = k;
  if (appliesFirstOperand(name)) {
    const callee = node.ops[0];
    args = name === 'CallOrMultiply' ? node.ops.slice(1, 2) : node.ops.slice(1);
    at = k - 1;
    // `(h => h(1))(g)`: the literal is applied where it is written.
    if (isFunction(callee, 'Function'))
      return literalCallsOperand(ce, callee, args, at);
    const calleeName = sym(callee);
    if (calleeName === undefined) return false;
    name = calleeName;
  }
  // A parameter as the head is a function that the body does not know.
  if (names.has(name)) return false;
  return headCallsOperand(ce, name, args, at, true);
}

/** The walk of the body of {@link scanCalledParameters}, which records its
 * questions in {@link CALLED_PARAMETERS_LOG}. The first answers, when
 * `known` is given, are those that the scan has just asked again: the walk
 * asks the same questions first, and does not ask them a second time. */
function walkCalledParameters(
  ce: ComputeEngine,
  literal: Expression & FunctionInterface,
  start: Scope | undefined,
  known: readonly boolean[] | undefined
): Set<string> {
  calledParametersWalks += 1;
  const called = new Set<string>();
  const names = new Set(functionLiteralBoundNames(literal.ops.slice(1)));
  const body = functionLiteralBody(literal);
  const questions: CalledParametersQuestion[] = [];
  if (body === undefined || names.size === 0) {
    CALLED_PARAMETERS_LOG.set(literal, { home: start, questions, called });
    return called;
  }

  // A node reached again along another path, with the same live parameters,
  // adds nothing: the scan only adds names, and what a node adds depends on
  // the node and on the live parameters only.
  const seen = new Map<ReadonlySet<string>, Set<Expression>>();

  // `live` holds the parameters that no enclosing nested literal, block or
  // binder binds again.
  const scan = (node: Expression, live: ReadonlySet<string>): void => {
    if (called.size === names.size) return;
    // A literal that the body only produces is not run by the call.
    if (isFunction(node, 'Function')) return;
    const dictionary = isDictionary(node);
    if (!dictionary && !isFunction(node)) return;
    let visited = seen.get(live);
    if (visited === undefined) {
      visited = new Set();
      seen.set(live, visited);
    }
    if (visited.has(node)) return;
    visited.add(node);
    if (isDictionary(node)) {
      for (const v of node.values) scan(v, live);
      return;
    }
    if (!isFunction(node)) return;

    // A name that this node binds again (a `let` of a block, the variable
    // of a loop) is not the parameter in its operands.
    const rebound = reboundNames(node);
    if (rebound.some((n) => live.has(n)))
      live = new Set([...live].filter((n) => !rebound.includes(n)));

    const head = node.operator;
    if (live.has(head)) called.add(head);
    const apply = appliesFirstOperand(head);
    if (apply) {
      const callee = node.ops[0];
      const calleeName = sym(callee);
      if (calleeName !== undefined && live.has(calleeName))
        called.add(calleeName);
      if (isFunction(callee, 'Function')) scanLiteral(callee, live);
    }
    // The operands of a node with a scope of its own (a block, a loop) read
    // their names from that scope: a local function of a nested block is
    // found there.
    const outer = walkHome;
    if (node.localScope !== undefined) walkHome = node.localScope;
    try {
      node.ops.forEach((op, k) => {
        if (apply && k === 0) return;
        const name = sym(op);
        const parameter = name !== undefined && live.has(name);
        const nested = isFunction(op, 'Function');
        if ((parameter || nested) && operandIsCalled(node, k)) {
          if (parameter) called.add(name!);
          else scanLiteral(op, live);
        }
        if (!nested) scan(op, live);
      });
    } finally {
      walkHome = outer;
    }
  };

  const scanLiteral = (nested: Expression, live: ReadonlySet<string>): void => {
    if (!isFunction(nested, 'Function')) return;
    const bound = functionLiteralBoundNames(nested.ops.slice(1));
    const inner = bound.some((n) => live.has(n))
      ? new Set([...live].filter((n) => !bound.includes(n)))
      : live;
    const nestedBody = functionLiteralBody(nested);
    if (nestedBody !== undefined) scan(nestedBody, inner);
  };

  const operandIsCalled = (
    node: Expression & FunctionInterface,
    k: number
  ): boolean => {
    const i = questions.length;
    const answer =
      known !== undefined && i < known.length
        ? known[i]
        : operandIsCalledBy(ce, names, node, k);
    questions.push({ node, at: k, scope: walkHome, answer });
    return answer;
  };

  const outerHome = walkHome;
  walkHome = start;
  try {
    scan(body, names);
  } finally {
    walkHome = outerHome;
  }
  CALLED_PARAMETERS_LOG.set(literal, { home: start, questions, called });
  return new Set(called);
}

/**
 * A local symbol bound to a `Function` literal by a statement of the body
 * being walked (`Declare`, `Assign` or `DefineFunction`).
 *
 * `stated` is the effect set that the TYPE of a `Declare` states, when it
 * states one (`let f: () random -> number = …`). Applying the local then
 * contributes that set instead of walking the literal; for a local function
 * that the body only calls (`inherited` is set), the literal is walked for
 * its writes and the set bounds every other label
 * (`Walker.applyStatedHelper`). When the declaration
 * has no type, or a type that states no effects (`() -> number`,
 * `function`), `stated` is `undefined` and the literal is walked.
 */
interface LocalLiteral {
  literal: Expression;
  stated: EffectSet | undefined;
  /** For a local function that the body only calls
   * (`onlyCalledLocalLiterals()`), the names declared before its
   * declaration: a write of the literal to one of them does not escape the
   * application of the body. */
  inherited: ReadonlySet<string> | undefined;
}

/**
 * The local functions that one body only calls (`onlyCalledLocalLiterals()`),
 * read by the walks of their literals: such a literal can call another one,
 * or itself, and the call is walked as a call of the body is, with the names
 * that the body declares before the callee (`LocalLiteral.inherited`).
 */
interface HelperGroup {
  /** The local literals recorded by the walk of the body; only the entries
   * with `inherited` set are local functions that the body only calls. */
  members: ReadonlyMap<string, LocalLiteral>;
  /** The literals of the group that the walk is inside. */
  active: Set<Expression>;
  /** The group of the body that encloses this body, when this body is the
   * literal of a local function that the enclosing body only calls: a
   * literal that this body runs only while it runs (CE-3208) can call a
   * member of either group. */
  parent: HelperGroup | undefined;
  /** Whether the body binds `name` (a parameter, a `let`, a loop variable):
   * a binding there hides a member of a `parent` group of the same name. */
  binds: (name: string) => boolean;
}

/** True when `a` and `b` are both absent or hold the same names. */
function sameNames(
  a: ReadonlySet<string> | undefined,
  b: ReadonlySet<string> | undefined
): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a.size !== b.size) return false;
  for (const name of a) if (!b.has(name)) return false;
  return true;
}

/**
 * The sub-expressions an effect walk descends into: the operands of a
 * function expression, and the entry values of a canonical `Dictionary`.
 * `undefined` for a leaf.
 *
 * A canonical `Dictionary` is a separate kind of expression, not a function
 * expression, so a walk that only follows `ops` stops at it. That hides the
 * value of every `Declare(x, Dictionary(value: …))`, which is how Epsil
 * lowers `let x = …`.
 */
function walkedOperands(expr: Expression): readonly Expression[] | undefined {
  if (isFunction(expr)) return expr.ops;
  if (isDictionary(expr)) return expr.values;
  return undefined;
}

/**
 * The value of the entry `key` of a `Dictionary` operand, in either of its
 * two forms: a canonical dictionary, or a RAW
 * `["Dictionary", ["KeyValuePair", key, value], …]` function expression,
 * whose key is a symbol or a string. `undefined` when `op` is not a
 * dictionary or has no such entry.
 */
function dictionaryEntry(
  op: Expression | undefined,
  key: string
): Expression | undefined {
  if (op === undefined) return undefined;
  if (isDictionary(op)) return op.get(key);
  if (!isFunction(op, 'Dictionary')) return undefined;
  for (const kv of op.ops) {
    if (!isFunction(kv, 'KeyValuePair') || kv.nops !== 2) continue;
    const k = kv.ops[0];
    if ((isString(k) ? k.string : sym(k)) === key) return kv.ops[1];
  }
  return undefined;
}

/**
 * The effect set that the type of a `Declare` states, or `undefined` when the
 * declaration has no type, the type cannot be parsed, or the type states no
 * effects.
 *
 * The operand layout follows the `Declare` evaluate handler
 * (`library/core.ts`): after the symbol come an optional positional type and
 * value, and an optional trailing attributes dictionary. A positional type
 * wins over the dictionary's `type` entry.
 */
function declaredEffects(
  ce: ComputeEngine,
  declare: Expression
): EffectSet | undefined {
  if (!isFunction(declare)) return undefined;
  const rest = declare.ops.slice(1);
  const last = rest[rest.length - 1];
  const attrs =
    last !== undefined && (isDictionary(last) || isFunction(last, 'Dictionary'))
      ? last
      : undefined;
  const typeOp =
    rest.length > (attrs === undefined ? 0 : 1)
      ? rest[0]
      : dictionaryEntry(attrs, 'type');
  if (typeOp === undefined) return undefined;
  const source = isString(typeOp) ? typeOp.string : sym(typeOp);
  if (source === undefined) return undefined;
  try {
    return signatureEffects(parseType(source, ce._typeResolver));
  } catch {
    return undefined;
  }
}

/** Whether two effect sets are the same set. */
function sameEffectSet(
  a: EffectSet | undefined,
  b: EffectSet | undefined
): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  if (a === 'any' || b === 'any') return false;
  return a.length === b.length && a.every((label) => b.includes(label));
}

/**
 * The target symbols of an `Assign`/`Declare` first operand. A destructuring
 * `Tuple`/`List` yields one entry per leaf, at any depth of nesting
 * (`let (a, (b, c)) = …` yields `a`, `b` and `c`), with no entry for a `_`
 * leaf; a pattern of `_` leaves only yields none. `undefined` marks a
 * component the analysis cannot resolve to a symbol (e.g.
 * `Assign(At(f(x), 1), …)`), which forces the conservative `scope`.
 */
function assignTargets(expr: Expression): (string | undefined)[] {
  if (!isFunction(expr)) return [undefined];
  return writtenNames(
    expr.ops[0],
    expr.operator === 'AddTo' || expr.operator === 'Assign'
  );
}

/** The names that a write to `target` writes (`assignTargets()`). `stores`
 * is true for the target of an `Assign` or an `AddTo`, which can be a cell,
 * and for an `Assign`, a destructuring with cells and fields. */
function writtenNames(
  target: Expression | undefined,
  stores: boolean
): (string | undefined)[] {
  if (target === undefined) return [undefined];
  const name = sym(target);
  if (name !== undefined) return [name];
  if (isDestructuringPattern(target))
    return patternLeaves(target, (leaf) =>
      stores && isStoredPlace(leaf) ? writtenNames(leaf, stores) : undefined
    );
  // A `Field`-target write — `Assign(Field(p, "name"), v)` — is judged on its
  // BASE symbol. This path is reached only for a receiver whose declared type
  // is DECIDED and is not an object: `Walker.propertyStoreTarget` claims every
  // other `Field` target as a `state` store before `scopeWrite` is called at
  // all, including the ones nothing is known about. What is left writes
  // nothing — `p.name = v` on a record or a tuple is
  // `immutable-value-assignment` — so attributing it to the base binding costs
  // nothing and keeps the ordinary confinement judgement. ONLY `Field` gets
  // this:
  // `Assign(Subscript(L, i), v)` is a SEQUENCE DEFINITION (`L_0 := 1`
  // registers a base case in the engine-wide pending-sequence state — see
  // the Subscript branch of `Assign`'s evaluate in `library/core.ts`),
  // never a local rebind, and stays on the unresolvable-target fallback
  // below. An `At` target is judged on its base symbol (below).
  // A mutable-object STORE reuses the `Assign(Field(…))` spelling with heap
  // semantics, and it does not reach this branch: `Walker.isFieldStore`
  // recognizes it from the receiver's declared parameter type and contributes
  // `state` without consulting the confinement frontier at all, because heap
  // stores get no confinement exemption (`docs/EFFECTS-MODEL.md`,
  // "Confinement does not apply to `state`"). Any OTHER caller of
  // `assignTargets` on a `Field` target inherits the rebinding reading above,
  // so a new one must make the same distinction.
  if (isFunction(target, 'Field')) {
    const base = sym(target.ops[0]);
    if (base !== undefined) return [base];
  }
  // The `At` target of an `AddTo`, `AddTo(At(L, i), e)`, and of an
  // `Assign`, `Assign(At(L, i), v)`, rebinds the list `L` when `L` holds a
  // list (`evaluateAddTo()`, `library/control-structures.ts`, and
  // `cellAssignSteps()`, `library/core.ts`); a store of a cell of an array
  // is labelled `state` by `Walker.cellStore`.
  if (stores && isFunction(target, 'At')) {
    const base = sym(target.ops[0]);
    if (base !== undefined) return [base];
  }
  return [undefined];
}

/** True when `expr` is a destructuring pattern: a `Tuple`, `List`,
 * `Delimiter` or `Sequence` of targets. */
function isDestructuringPattern(expr: Expression): boolean {
  return (
    isFunction(expr, 'Tuple') ||
    isFunction(expr, 'List') ||
    isFunction(expr, 'Delimiter') ||
    isFunction(expr, 'Sequence')
  );
}

/** The leaves of the destructuring pattern `pattern`, in order, with each
 * nested `Tuple` replaced by its own leaves: the symbol of a leaf that is a
 * symbol, `undefined` for any other leaf. A `_` leaf binds nothing and is
 * left out. As `tuplePatternNames()`, the run time recurses only into a
 * nested `Tuple`: a nested `List` is a leaf it refuses, so it gives
 * `undefined` here. `names(leaf)`, when it gives an array, replaces the entry
 * of the leaf. */
function patternLeaves(
  pattern: Expression,
  names: (leaf: Expression) => (string | undefined)[] | undefined
): (string | undefined)[] {
  if (!isFunction(pattern)) return [undefined];
  return pattern.ops.flatMap((op) => {
    if (isFunction(op, 'Tuple')) return patternLeaves(op, names);
    const name = sym(op);
    return name === '_' ? [] : (names(op) ?? [name]);
  });
}

/** The operator definition bound to `name`, or `undefined` when `name` is
 * undeclared or holds a value rather than an operator. */
function operatorDefinitionOf(
  ce: ComputeEngine,
  name: string
): BoxedOperatorDefinition | undefined {
  const def = definitionOf(ce, name);
  return def && 'operator' in def ? def.operator : undefined;
}

/**
 * A head bound to a VALUE rather than to an operator: a function literal stored
 * under a declared signature (`Declare(f, "(…) -> …", (x) ↦ …)`) is the common
 * shape. Returns its arrow effects, or the sentinel `'undeclared'` when the
 * name has no binding at all — the dependency-order case.
 */
function valueSignatureOf(
  ce: ComputeEngine,
  name: string
): EffectSet | undefined | 'undeclared' {
  const def = definitionOf(ce, name);
  if (def === undefined) return 'undeclared';
  if (!('value' in def)) return undefined;
  // The arrow of an INFERRED binding type that came from the `Function`
  // literal the binding holds (`let g = (x) => speak(x)`) states no
  // contract: its effects are what a walk of the literal gave when the type
  // was read. Answer `undefined`, so that the caller walks the stored
  // literal (`storedFunctionLiteral`). That walk also records when the
  // literal reaches a set derived from the conformance registry
  // (`consultsRegistry`), so a caller re-derives its effects when a later
  // conformance adds one. Without this, a caller of `g` whose literal
  // already had an effect (`random`) read the effects of the arrow as a
  // contract and did not see a `scope` effect that a later conformance of
  // `speak` gave to `g`.
  if (def.value.inferredType && storedFunctionLiteral(ce, name) !== undefined)
    return undefined;
  const t = def.value.type?.type;
  const stated = signatureEffects(t as Type | undefined);
  // The local of a block holds its value only in a run of the block, and
  // the walk does not read it. With no effects stated by its type, the
  // literal that the text of its block gives it is walked
  // (`blockLocalLiteral()`); with no such literal, nothing says what it
  // does: it is unresolved, as a name with no definition. A host
  // declaration with no value keeps the optimistic reading
  // (`docs/EFFECTS-MODEL.md`, "Inference").
  if (
    stated === undefined &&
    def.value._blockLocal === true &&
    !def.value._programVariable &&
    storedFunctionLiteral(ce, name) === undefined
  )
    return 'undeclared';
  return stated;
}

/**
 * The `Function` literal a value binding currently HOLDS, when it holds one —
 * the body behind the `ce.declare(name, { type: '(…) -> …' })` +
 * `ce.assign(name, literal)` idiom, whose declared arrow states no effects.
 *
 * Reading the binding's value is gated on the declared type possibly denoting
 * something callable ({@link bindingCouldHoldFunction}): the value slot is a
 * lazy getter that materializes a dynamic value on first read, and an ordinary
 * `x: number` binding must never be materialized by an effect walk.
 */
function storedFunctionLiteral(
  ce: ComputeEngine,
  name: string
): { literal: Expression; home?: Scope } | undefined {
  // The local of a block holds a value only in a run of the block: the walk
  // reads the literal that the text of the block gives it, and never the
  // value of the activation that is current.
  const found = homeBinding(name, walkHome ?? ce.context.lexicalScope);
  if (
    found !== undefined &&
    'value' in found.def &&
    found.def.value._blockLocal === true &&
    !found.def.value._programVariable
  ) {
    // A node boxed in a run reads the local in the activation of the
    // block, or in the call frame when the block is the body of a function:
    // the text is the text of the block that the run evaluates.
    const block = writtenScopeOf(found.scope) ?? found.scope;
    const literal = blockLocalLiteral(name, block);
    return literal === undefined ? undefined : { literal, home: block };
  }
  const def = definitionOf(ce, name);
  if (def === undefined || !('value' in def)) return undefined;
  // A parameter and the variable of a binder hold a value only in an
  // activation: the walk reads their type, not the value of the activation
  // that is current.
  if (readsActivationHalf(def.value)) return undefined;
  if (!bindingCouldHoldFunction(def.value.type?.type as Type | undefined))
    return undefined;
  const value = def.value.value;
  // A variable of a program has no value before a run of the program: the
  // walk reads the literal that the statements of the program give it. A
  // canonical literal reads its names from the scope of its body; a literal
  // of the text, recorded before the program is canonicalized, reads them
  // from the scope of the program.
  if (value === undefined && def.value._programVariable) {
    const statements = programVariableStatementsOf(def.value);
    if (statements === undefined) return undefined;
    const literal = textLiteral(name, statements);
    if (literal === undefined) return undefined;
    if (literal.isCanonical) return { literal };
    const home = homeBinding(name, walkHome ?? ce.context.lexicalScope)?.scope;
    return home === undefined ? undefined : { literal, home };
  }
  if (value === undefined || !isFunction(value, 'Function')) return undefined;
  return { literal: value };
}

/**
 * True when a write can give the value binding `name` a `Function` literal:
 * the binding is not the local of a block or a binding that holds a value
 * only in an activation, and its declared type can denote something
 * callable. The conditions are those under which {@link storedFunctionLiteral}
 * reads the value of the binding.
 */
function writableCallableBinding(ce: ComputeEngine, name: string): boolean {
  const def = definitionOf(ce, name);
  if (def === undefined || !('value' in def)) return false;
  const value = def.value;
  if (value._blockLocal === true && !value._programVariable) return false;
  if (readsActivationHalf(value)) return false;
  return bindingCouldHoldFunction(value.type?.type as Type | undefined);
}

/** The answers of `textLiteral()`, for each list of statements that a
 * registry holds (`blockStatementsOf()`, `programVariableStatementsOf()`)
 * and each name (`null` for none). An entry of a registry that changes is a
 * new list, which starts with no answers. */
const textLiterals = new WeakMap<
  readonly Expression[],
  Map<string, Expression | null>
>();

/**
 * The function literal that the text of the block whose scope is `scope`
 * gives its local `name`, or `undefined`. There is one when a statement of
 * the block declares the local with a literal as its value
 * (`Declare(h, Function(…))`, `Declare(h, Dictionary(value: Function(…)))`,
 * `DefineFunction(h, Function(…))`), and no other node of the block, at any
 * depth, writes the local (an `Assign`, an `AddTo`, a second declaration, a
 * store through it). The statements are those written
 * (`blockStatementsOf()`), recorded before the block is canonicalized, so
 * the answer does not depend on when it is read. The literal is a fact of
 * the text, not of a run: the answer is the same inside a run of the block
 * and after it. Its walk, and the walk of a literal nested in it, reads
 * names from the scope of the block (`walkLiteral()`).
 */
function blockLocalLiteral(name: string, scope: Scope): Expression | undefined {
  const statements = blockStatementsOf(scope);
  return statements === undefined ? undefined : textLiteral(name, statements);
}

/**
 * The function literal that `statements`, the statements of a block or of a
 * program as written, give `name`: the literal of the declaration of `name`
 * when no other node of the statements writes it (`blockLocalLiteral()`), or
 * `undefined`.
 */
function textLiteral(
  name: string,
  statements: readonly Expression[]
): Expression | undefined {
  let memo = textLiterals.get(statements);
  if (memo === undefined) {
    memo = new Map();
    textLiterals.set(statements, memo);
  }
  const known = memo.get(name);
  if (known !== undefined) return known ?? undefined;
  let literal: Expression | undefined;
  for (const statement of statements) {
    if (
      !isFunction(statement, 'Declare') &&
      !isFunction(statement, 'DefineFunction')
    )
      continue;
    if (sym(statement.ops[0]) !== name) continue;
    const value = statement.ops[statement.ops.length - 1];
    literal = isFunction(value, 'Function')
      ? value
      : isFunction(statement, 'Declare')
        ? dictionaryEntry(value, 'value')
        : undefined;
  }
  if (literal !== undefined && !isFunction(literal, 'Function'))
    literal = undefined;
  if (literal !== undefined && writesOf(statements, name) !== 1)
    literal = undefined;
  memo.set(name, literal ?? null);
  return literal;
}

/**
 * Whether the text of the block whose scope is `scope` writes its local
 * `name` once: its declaration is the only node of the block, at any depth,
 * that writes the name (`writesOf()`). The value that a run of the block
 * gives such a local does not change after the declaration. `false` when
 * `scope` is not the scope of a block, or when two texts share it.
 */
export function blockLocalWrittenOnce(name: string, scope: Scope): boolean {
  const statements = blockStatementsOf(scope);
  return statements !== undefined && writtenOnce(name, statements);
}

/** Whether one node of `statements`, at any depth, writes `name`
 *  (`writesOf()`): `blockLocalWrittenOnce()` of the statements of a block
 *  with no scope of its own (a `Program`). With `def`, the definition of
 *  `name` that the statements declare, a write in a nested `Block` that binds
 *  `name` to another definition is a write of another variable. */
export function writtenOnce(
  name: string,
  statements: readonly Expression[],
  def?: object
): boolean {
  return writesOf(statements, name, def) === 1;
}

/** The number of nodes of `statements`, at any depth, that write `name`:
 * an `Assign`, `AddTo`, `Declare` or `DefineFunction` whose target is
 * `name`, or whose target mentions it (a store through it). `def`: see
 * `writtenOnce()`. */
function writesOf(
  statements: readonly Expression[],
  name: string,
  def?: object
): number {
  let count = 0;
  const seen = new Set<Expression>();
  const seenHidden = new Set<Expression>();
  // `hidden`: a `Block` around `expr` binds `name` to another definition than
  // `def`. The initial value of its declaration there still reads and writes
  // the variable `def`. The scope of another binder hides nothing: the source
  // of a `for name in …` loop is evaluated outside it.
  const visit = (expr: Expression, hidden: boolean): void => {
    const ops = walkedOperands(expr);
    if (ops === undefined || (hidden ? seenHidden : seen).has(expr)) return;
    (hidden ? seenHidden : seen).add(expr);
    if (def !== undefined && isFunction(expr, 'Block')) {
      const own = expr.localScope?.bindings.get(name);
      if (own !== undefined) hidden = !('value' in own) || own.value !== def;
    }
    if (hidden) {
      const declares =
        isFunction(expr, 'Declare') && assignTargets(expr).includes(name);
      for (const op of ops) visit(op, !declares);
      return;
    }
    if (
      isFunction(expr) &&
      (expr.operator === 'Assign' ||
        expr.operator === 'AddTo' ||
        expr.operator === 'Declare' ||
        expr.operator === 'DefineFunction')
    ) {
      const targets = assignTargets(expr);
      if (
        targets.includes(name) ||
        (targets.includes(undefined) &&
          expr.ops[0] !== undefined &&
          expr.ops[0].symbols.includes(name))
      )
        count += 1;
    }
    for (const op of ops) visit(op, false);
  };
  for (const statement of statements) visit(statement, false);
  return count;
}

/**
 * Whether a value binding's DECLARED type leaves room for the binding to hold a
 * function — the gate on reading the (lazy) value slot in
 * {@link storedFunctionLiteral}.
 *
 * Deliberately GENEROUS, and deliberately different from {@link isCallableType}
 * next door: an absent, `unknown` or `any` declared type counts, because a
 * binding assigned a literal before any type was declared reads that way. It
 * mirrors `couldBeCallable` in `effects-of.ts`, which gates the runtime
 * channel's read of the very same slot — the two gates decide which bindings
 * are worth consulting, and must not disagree. Being generous here only ever
 * costs a value read that answers "not a literal"; being narrow would silently
 * drop a stored literal's effects.
 */
function bindingCouldHoldFunction(t: Type | undefined): boolean {
  if (t === undefined) return true;
  if (typeof t === 'string')
    return t === 'unknown' || t === 'any' || t === 'function' || t === 'symbol';
  return (
    t.kind === 'signature' ||
    t.kind === 'intersection' ||
    t.kind === 'union' ||
    t.kind === 'reference'
  );
}
