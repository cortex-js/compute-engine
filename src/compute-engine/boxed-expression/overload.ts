import {
  isSubtype,
  provablyDisjoint,
  widen,
} from '../../common/type/subtype.js';
import { isEffectSubset } from '../../common/type/effects.js';
import { typeToIdentityKey } from '../../common/type/serialize.js';
import { reduceType, typesOverlap } from '../../common/type/reduce.js';
import {
  freeTypeVariables,
  paramAt,
  readTypeVariablesAsBounds,
  substituteTypeVariables,
  type TypeInferenceResult,
} from '../../common/type/instantiate.js';
import {
  contextualSlotSignature,
  hasCallbackParam,
  instantiateSolvedArm,
  isThreadableAt,
  solveArm,
  type Threadable,
} from './generic-instantiation.js';
import {
  collectionElementType,
  narrowingPreservesEffects,
  overlapsForDeferredValidation,
  provablyDisjointByTag,
  resolveTypeAlias,
  signatureArms,
  typeContainsMissing,
} from '../../common/type/utils.js';
import type {
  FunctionSignature,
  Type,
  TypeResolver,
} from '../../common/type/types.js';
import type {
  Expression,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';
import {
  isSymbol,
  hasInferredType,
  resolvedValueDefinition,
} from './type-guards.js';
import {
  freeSymbolAdmitted,
  isUndeclaredFreeSymbol,
} from './free-symbol-admission.js';
import {
  isErrorTypedOperand,
  isErrorTypedWithoutErrorValue,
} from './error-typed-operand.js';
import {
  indexReadTupleAtCollectionSlot,
  indexReadTupleExtension,
} from './index-read-tuple.js';
import {
  admitsThroughCarrier,
  armAdmitsKindsByType,
  hasCarrierKindArm,
} from './kind-admission.js';
import {
  admissionOf,
  hasValueComponent,
  type Admission,
} from './value-membership.js';

/**
 * Overload resolution for an **intersection of function signatures** — the
 * standard encoding of an overload set: the value inhabits every arm, i.e. it
 * is callable at each of them.
 *
 * See `docs/TYPE-SYSTEM.md`. Two contracts
 * from that document govern everything here:
 *
 * - **§4.2 — resolution leaves no writes behind.** Nothing in this file
 *   mutates a symbol definition. Since phase 2c
 *   (`docs/TYPE-SYSTEM.md`) the guarantee is
 *   kept by the trial itself: admission may run a caller-supplied TRIAL
 *   ({@link ArmTrialFn}) — `validateArguments` in trial mode, which runs
 *   no repair and skips its final operand inference, and whose
 *   requirements go in a trial environment that is thrown away — so a
 *   rejected arm leaves no trace. The trial-less paths (the cheap prefilter
 *   alone) remain write-free in the original, abstinence sense.
 * - **§4.3 — inference uses the JOIN over the surviving arms, not the winner.**
 *   Hence `resolveOverload` returns the whole `viable` set, not just
 *   `selected`: the result type is read off `selected` (most-specific-wins),
 *   while inference *into operands* must be weakened to the join. Those pull
 *   in opposite directions; conflating them reintroduces the §4.5
 *   unsoundness.
 *
 *   One exception on the result side: when the operand types do not decide
 *   the arm (an operand typed `unknown` or `any`, or one whose type only
 *   overlaps an arm's parameter), `selected` is only one of the arms the
 *   call can take at run time. When more than one arm is possible and their
 *   results differ, result typing JOINS their results
 *   (`OverloadResolution.undecidedResults`, read by `resolvedArm` in
 *   `boxed-function.ts`). Argument validation still uses `selected`.
 *
 * Selection is purely a **typing** concern (ratified 2026-07-25): it governs
 * argument validation and result typing. An operator's `evaluate` handler keeps
 * its own runtime discrimination and is never told which arm was picked.
 */

export interface OverloadResolution {
  /** The most-specific viable arm, AS DECLARED — a polytype arm keeps its
   * `where` clause; `undefined` when no arm fits. */
  selected: FunctionSignature | undefined;
  /** Every arm that survived arity + type filtering, in declaration order,
   * each one GROUND: a polytype arm is the instantiation solved at THIS call
   * (per-arm, §4.1 of the type-variables design), a ground arm is itself.
   *
   * This is what `joinParamAt` consumes, so operand inference never sees an
   * open type (§4.2 ground invariant).
   */
  viable: ReadonlyArray<FunctionSignature>;
  /** The arms of `viable`, in the same order, AS DECLARED: a polytype arm
   * keeps its `where` clause. The literal-element inference of
   * `validateArguments` reads a variable of such an arm as its bound,
   * because the variable is solved from the operands themselves. */
  viableDeclared: ReadonlyArray<FunctionSignature>;
  /** Set only when the operand types do not decide which arm the call takes
   * at run time, and the operator is not lazy: the results of the arms the
   * call can take, for result typing to JOIN instead of reading `selected`'s
   * (`resolvedArm` in `boxed-function.ts`). All are GROUND.
   *
   * The operand types do not decide the arm when one of these holds:
   *
   * - a valid operand is typed `unknown` or `any`: it refutes no arm
   *   (`prefilterAdmits`);
   * - an arm the call can take receives an operand whose type only
   *   OVERLAPS the parameter (not a subtype of it, but sharing a value with
   *   it on validation's reading, {@link canTakeAtRunTime}), as a
   *   `collection` operand at a `string` or an `indexed_collection<T>`
   *   parameter: the value may or may not be one that arm takes;
   * - a generic arm was refused only because an operand's type overlaps a
   *   variable's declared bound without satisfying it, as a `collection`
   *   operand at `T where T: string` (see {@link boundReadInstance}).
   *
   * The entries are the results of every arm the call can take at run time
   * ({@link undecidedJoin}), and not only of the `viable` arms. The first
   * pass of trial admission in validation is strict: when one arm takes the
   * operand, an arm that only overlaps it is not viable, so that validation
   * and operand inference keep the strict reading. At run time the value can
   * still be one that other arm takes, so result typing reads it. An arm
   * refused only by an overlapping bound is read at that bound. See
   * {@link undecidedResultOf} for how a type variable that only an `unknown`
   * or `any` operand bound is read.
   *
   * Recorded here, and not recomputed from the operands, because validation
   * can narrow an untyped symbol operand after the resolution ran: the
   * resolution attached to a call keeps the arms the operand was undecided
   * between. */
  undecidedResults?: ReadonlyArray<Type>;
  /** Set only when no arm is selected: a ground arm the call can take at run
   * time, with the join of the results of every such arm as its result (see
   * {@link unresolvedArm}). Result typing reads it for a call that is valid
   * although no arm was selected, in place of the result of the whole
   * intersection. */
  unresolved?: FunctionSignature;
  /** `selected`'s ground instantiation at this call (§6). `undefined` exactly
   * when `selected` is; for a ground arm it IS `selected`.
   *
   * Consumed by `resolvedArm`'s value-arm JOIN, which must never widen over an
   * OPEN result (§4.2). Result typing at large still re-derives its own
   * instantiation from `selected`: `.type` is a getter reached on paths that
   * never resolved, so `boxed-function.ts` recomputes the policies (and hence
   * the solve) deliberately — see `resolvedArm`'s docblock. */
  selectedInstance: FunctionSignature | undefined;
  /** The solve that produced `selectedInstance`, or `undefined` when
   * `selected` is ground (or absent). `validateArguments` consumes it instead
   * of re-solving the selected arm with the identical context.
   *
   * Everything else the resolution could expose — the declared form of each
   * viable arm, the per-arm bindings — had no consumer and is deliberately not
   * carried: the two real callers need the JOIN over `viable` (ground, §4.3)
   * and this one solve. */
  selectedSolution: TypeInferenceResult | undefined;
  /** NAMED CALLS ONLY (see the `named` parameter of {@link resolveOverload}):
   * the winning arm's permutation, source slot → declaration slot. `undefined`
   * for every all-positional call, where the permutation is the identity. */
  selectedPermutation?: number[];
  /** NAMED CALLS ONLY — sub-ruling R3: another arm survived whose permutation
   * of the written names DIFFERS from the winner's, and the winner does not
   * strictly outrank it. Selecting by declaration order would then also be
   * selecting an argument ORDER, so the caller must reject the call and steer
   * the author to a positional one. */
  permutationAmbiguous?: boolean;
}

/**
 * The arms of an overload set, or `undefined` when `t` is not one.
 *
 * Deliberately strict: an intersection is an overload set only when EVERY
 * member is a signature. A mixed intersection (`((number) -> real) &
 * list<boolean>`) is not a callable overload set, and returning `undefined`
 * keeps today's behavior for it rather than inventing a meaning.
 */
export function overloadArms(
  t: Readonly<Type> | undefined
): ReadonlyArray<FunctionSignature> | undefined {
  if (!t || typeof t === 'string') return undefined;
  // Only an INTERSECTION is an overload set. A union of signatures is a value
  // that is one of those functions without saying which — a call site can rely
  // on none of them individually, so it must not be resolved to an arm.
  if (t.kind !== 'intersection') return undefined;
  return signatureArms(t);
}

/**
 * The parameter an arm would bind to operand `index` — the order in which
 * `validateArguments` reads the parameters.
 *
 * Re-exported from `instantiate.ts`, which owns the single definition shared
 * with `parameterPositions` (the tabulated form the generic solver and Design
 * D's contextual callback pass read).
 */
export { paramAt };

/**
 * **R-D4 — resolve-then-stamp** (ruled 2026-08-09), at ARM granularity: the
 * single arm of an overload set that a Design D contextual stamp runs against,
 * or `undefined` when the application does not resolve to exactly one.
 *
 * Resolution runs BEFORE the stamp and uses only signals available before any
 * operand is boxed — the pass's whole contract is that the callback literal
 * canonicalizes once, already annotated:
 *
 * 1. **arity** — an arm that cannot take this many operands is not a
 *    candidate;
 * 2. **the contextual slot** — an arm that declares no contextual arrow slot cannot be
 *    stamped against at all, so it is not a candidate either. This is what
 *    makes `Map`'s two clauses (§6) resolve for free: at arity 2 only the
 *    unary clause declares a slot, and at arity ≥ 3 only the variadic clause
 *    survives the arity filter — and it declares none, which is exactly the
 *    re-ruled "the variadic form is NOT stamped".
 * 3. **the COMPETING arms** — filtering to the callback-bearing arms in step 2
 *    would otherwise let a stamp run while resolution has not actually chosen
 *    that arm: an overload with one contextual arm plus another arity-viable
 *    arm whose slot could equally take the function operand is genuinely
 *    ambiguous, and the operand's own type — which the stamp runs before
 *    reading — is what would decide it. So every OTHER arity-viable arm must
 *    provably be unable to accept a function at each slot the candidate
 *    declares contextual; otherwise the stamp declines. This is the
 *    arm-granularity twin of `contextualSlotCallback`'s union-sibling rule, and
 *    it is what `Partition`-shaped disjointness (`integer` vs `function`) still
 *    passes.
 *
 * Ambiguity DECLINES (two candidate arms leave the stamp unrun), and so does a
 * set no arm of which declares a slot — which is every user-defined overload
 * set, keeping their ratified conservative skip.
 *
 * Write-free, and box-free by construction: nothing here reads an operand.
 */
export function resolveContextualArm(
  arms: ReadonlyArray<FunctionSignature>,
  count: number
): FunctionSignature | undefined {
  let found: FunctionSignature | undefined;
  for (const arm of arms) {
    if (!arityAdmits(arm, count)) continue;
    if (!hasCallbackParam(arm)) continue;
    if (found !== undefined) return undefined;
    found = arm;
  }
  if (found === undefined) return undefined;

  // Step 3: the contextual slots of the candidate, and what every competing arm
  // puts there.
  const slots: number[] = [];
  for (let i = 0; i < count; i++) {
    const p = paramAt(found, i);
    // Design E: a plain-arrow slot is a contextual slot too (§6b) — this must
    // agree with `hasCallbackParam` above, or a resolved arm's slots would be
    // enumerated empty and the competing-arm audit vacuously pass.
    if (p !== undefined && contextualSlotSignature(p) !== undefined)
      slots.push(i);
  }
  for (const arm of arms) {
    if (arm === found) continue;
    if (!arityAdmits(arm, count)) continue;
    for (const i of slots)
      if (!provablyRejectsFunction(paramAt(arm, i))) return undefined;
  }

  return found;
}

/** Could a competing arm take a `Function` operand at this slot? Answered
 * conservatively — `undefined` (no such parameter) and an OPEN type both count
 * as "could", the latter because nothing says a function does not inhabit a
 * variable (and `provablyDisjoint` asserts on an open input). */
function provablyRejectsFunction(t: Type | undefined): boolean {
  if (t === undefined) return false;
  if (freeTypeVariables(t).size > 0) return false;
  return provablyDisjoint(t, 'function');
}

/**
 * True when `sig` can accept exactly `n` arguments. Mirrors how
 * `validateArguments` consumes operands: required parameters first, then
 * optional ones, then the remainder to the variadic parameter (which must
 * receive at least `variadicMin`).
 */
function arityAdmits(sig: FunctionSignature, n: number): boolean {
  const { min, max } = arityBounds(sig);
  return n >= min && n <= max;
}

/**
 * The inclusive range of argument counts `sig` accepts. `max` is `Infinity`
 * for a variadic signature.
 *
 * Note the variadic minimum stacks on top of the OPTIONAL parameters, not just
 * the required ones: `validateArguments` fills `optArgs` before it starts
 * feeding the variadic parameter, so a signature with 1 required, 2 optional
 * and `variadicMin: 1` needs 4 arguments before the variadic slot is
 * satisfied.
 */
export function arityBounds(sig: FunctionSignature): {
  min: number;
  max: number;
} {
  const required = sig.args?.length ?? 0;
  const optional = sig.optArgs?.length ?? 0;
  if (sig.variadicArg) {
    const variadicMin = sig.variadicMin ?? 0;
    // `variadicMin: 0` (the `T*` form) imposes nothing, so the optional
    // parameters stay optional and `required` alone suffices. A positive
    // minimum (`T+`) must clear the optional parameters first, since those
    // are filled before the variadic slot receives anything.
    return {
      min: variadicMin > 0 ? required + optional + variadicMin : required,
      max: Infinity,
    };
  }
  return { min: required, max: required + optional };
}

/**
 * True when `def` opts in with the `'surplus-operands'` broadcast exemption
 * and a call with `count` operands holds more operands than its signature
 * admits: a surplus past a fixed arity. Such a call evaluates to one
 * `unexpected-argument` error, so it is not broadcast over a surplus
 * collection operand, and its type is not lifted to a collection. The
 * expression route (`hasSurplusOperands()` in `boxed-function.ts`) and the
 * descriptor route (`deriveApplicationType()`) both read this test.
 */
export function exceedsSurplusArity(
  def: {
    readonly signature: { readonly type: Type };
    readonly broadcastExemptions: ReadonlyArray<string>;
  },
  count: number
): boolean {
  if (!def.broadcastExemptions.includes('surplus-operands')) return false;
  return count > maxOperandCount(def.signature.type);
}

/**
 * The largest number of operands that a call of an operator with the
 * signature `type` admits: `Infinity` for a variadic signature, and for a
 * type that is not one signature.
 */
export function maxOperandCount(type: Type): number {
  if (typeof type === 'string' || type.kind !== 'signature') return Infinity;
  return arityBounds(type).max;
}

/**
 * True when a callback of type `opType` could be applied at SOME call arity
 * the slot arm supplies: the two arity ranges INTERSECT. Both are contiguous,
 * so this is the ordinary overlap test.
 *
 * An operand whose arity cannot be read — a bare `function`, a mixed union —
 * is conservatively CAPABLE: the check declines rather than guesses.
 */
export function armArityCapable(arm: FunctionSignature, opType: Type): boolean {
  const opArms = signatureArms(opType);
  if (opArms === undefined) return true;
  const { min: lo, max: hi } = arityBounds(arm);
  return opArms.some((opArm) => {
    const { min: opLo, max: opHi } = arityBounds(opArm);
    return opLo <= hi && lo <= opHi;
  });
}

/**
 * A write-free version of the `devolveUnappliedOperator` repair's
 * precondition: a bare single-uppercase symbol bound to a standard-library
 * operator (`N`, `D`) used where a value is required almost always means a
 * variable. `validateArguments` repairs such an operand (it becomes a free
 * name read as a variable), so the filter must not refute an arm on its
 * account — but the filter cannot perform the repair itself (§4.2).
 *
 * Stays in lockstep with `devolveUnappliedOperator`: the operand must be bound
 * to an OPERATOR definition; a root-scope operator counts only when it is a
 * library builtin, not a user-assigned function literal (`ce.assign('F', x ↦
 * x²)` hoists into the same parentless scope as the library, and the repair
 * refuses it so that `F` used as a value surfaces `incompatible-type`); a
 * value binding does not count (a user-declared symbol keeps its
 * declared-type check). A precondition wider
 * than the repair would let an overload arm survive its trial and then fail
 * the real validation with no sibling arm tried.
 */
export function isRepairableOperatorSymbol(
  ce: ComputeEngine,
  op: Expression
): boolean {
  if (!isSymbol(op)) return false;
  const name = op.symbol;
  if (!/^[A-Z]$/.test(name)) return false;
  if (!op.operatorDefinition) return false;
  let scope: Scope | null = ce.context.lexicalScope;
  while (scope && !scope.bindings.has(name)) scope = scope.parent;
  if (!scope) return false;
  // Use the tagged union's discriminant directly: importing the general
  // definition guards from `./utils.js` would close a runtime cycle.
  const def = scope.bindings.get(name)!;
  if (!scope.parent) {
    if (!('operator' in def)) return false;
    // `_isLambda` is a field of the operator-definition class, not of its
    // public interface; read it structurally for the same cycle reason.
    return (def.operator as { _isLambda?: boolean })._isLambda !== true;
  }
  return false;
}

/** The caller policies the filter must mirror to stay faithful to
 * `validateArguments`. Each is optional; omitting one makes the corresponding
 * gate inactive, exactly as it is inactive for a caller that does not pass it.
 */
export interface AdmissionPolicies {
  lazy?: boolean;
  /** Per-position for a declared `broadcastable<T>` signature — see
   * {@link Threadable}. */
  threadable?: Threadable;
  couldBeUnkeyedCollection?: (op: Expression) => boolean;
  /** Strip-before-validate eligibility, per operand index (§3.B). */
  stripMissing?: (index: number) => boolean;
  /** A symbol whose collection requirement is supplied by this parameter. */
  untypedAtCollectionSlot?: (op: Expression, param: Type) => boolean;
  /** True when full validation admits `op` at `param` provisionally because
   * the type of the symbol `op` was inferred, not declared (a symbol at a
   * collection parameter of a library operator, see
   * `isProvisionalCollectionOperand` in `validate.ts`). */
  provisionalOperand?: (op: Expression, param: Type) => boolean;
}

/**
 * The cheap PREFILTER: true unless `op` **provably** cannot satisfy `param`
 * (phase 2c of `docs/TYPE-SYSTEM.md`).
 *
 * This replaced the write-free mirror filter (`operandAdmits`, sixteen
 * mirrored gate conditions kept in lockstep with `validateArguments` by
 * hand). Under trial-based resolution the filter no longer needs to predict
 * what validation will decide — the TRIAL is `validateArguments` itself, in
 * trial mode — so the only job left here is to prune arms that
 * cannot possibly fit, cheaply, before paying for a trial. Consequently the
 * rejection rule is minimal and PROOF-shaped:
 *
 * - reject only on `provablyDisjoint(operand type, param)` — sound by
 *   construction (true only when the intersection is provably empty), so
 *   every admission the old gates encoded by overlap (inferred-narrowing,
 *   value-membership undecidability, `broadcastable<T>` base match,
 *   overlap-deferred validation) is admitted here for free: overlapping
 *   types are never disjoint;
 * - and never on a slot the trial could still admit for a NON-type reason:
 *   a lazy operator (operands unbound), a threadable-collection operand, an
 *   invalid operand (full validation owns its error), an eligible
 *   strip-before-validate position, or an operand one of the two
 *   construction-level repairs' write-free preconditions rescues.
 *
 * This is also the ONLY admission rule on the trial-less cold path (result
 * typing via `resolvedArm` on a call that never validated): there the wider
 * candidate set is tolerated — result types JOIN over candidates.
 *
 * `param` is always GROUND: every caller runs the arm through
 * {@link instantiateArm} first (§4.1 per-arm instantiation), and
 * `provablyDisjoint` asserts on an open input.
 */
function prefilterAdmits(
  ce: ComputeEngine,
  op: Expression,
  param: Type,
  index: number,
  policies?: AdmissionPolicies
): boolean {
  // An already-invalid operand must not get a vote: let full validation
  // surface its own error rather than reporting "no matching overload".
  if (!op.isValid) return true;

  // A lazy operator's operands arrive unbound, so their types are not
  // meaningful — `validateArguments` pushes them through untouched.
  if (policies?.lazy) return true;

  // A valid operand typed `error` (a symbol that holds an error value) does
  // not get a vote either: it evaluates to its own error whatever arm is
  // selected, and argument validation passes it through at every parameter
  // (`isErrorTypedOperand()`, `error-typed-operand.ts`). This test comes
  // after the lazy test, because the type of an unbound operand cannot
  // always be read.
  if (isErrorTypedOperand(op)) return true;

  // A valid operand typed `error` that does not hold an error value (a
  // symbol declared `error` with no value, or an application such as `g(2)`
  // whose declared result type is `error`) does not get a vote either. The
  // type `error` is disjoint from `number` by the test below, but argument
  // validation admits such an operand at a scalar parameter, because
  // `typesOverlap()` reports that `error` overlaps every type, and it
  // refuses it at a collection parameter (`overlapAdmission()` in
  // `validate.ts`). The trial of each arm is that validation, so it decides
  // the arm as a single signature would: `((number) -> number) & ((string)
  // -> string)` admits the operand, as `(number) -> number` does (user
  // decision 2026-10-20). Without a trial (result typing of a call that was
  // never validated), every arm is a candidate, and the result types of the
  // candidates are joined, which is sound.
  if (isErrorTypedWithoutErrorValue(op)) return true;

  // An unknown/`any` operand never refutes an arm. This is why ambiguity is
  // always "eliminated nothing", never "picked wrong" (§4.1).
  if (op.type.isUnknown || op.type.type === 'any') return true;

  if (
    isThreadableAt(policies?.threadable, index) &&
    policies?.couldBeUnkeyedCollection?.(op)
  )
    return true;
  if (op.type.matches(param)) return true;

  // A value of a value kind declared with `admittedAs: 'real'` or
  // `'number'` is admitted where its carrier is (`admitsThroughCarrier()`,
  // `kind-admission.ts`): `(real) -> real` takes `UserMeasurement(2, 0.1)`.
  // The trial decides for a function with a body, which refuses it. A number
  // beside the kind value refutes no arm (`enclosure | nan` at `real`): the
  // trial decides, strictly in the first pass and on overlap in the second.
  if (
    admitsThroughCarrier(
      ce,
      op.type.type,
      param,
      isThreadableAt(policies?.threadable, index),
      policies?.stripMissing?.(index) === true,
      true
    )
  )
    return true;

  // A value-component parameter (`0`, `integer<0..10>`) is refutable by
  // MEMBERSHIP, which the type-level disjointness test below cannot see: a
  // literal `1` overlaps the TYPE of the parameter `0` (`0 ⊆ integer`)
  // while provably not being the value. `admissionOf`'s `'refute'` is a
  // proof of non-membership — the same tri-state the runtime clause dispatch
  // trusts (`armAdmission`) — so it is a legitimate "provably impossible"
  // rejection, and the named-argument faithfulness check
  // (`plainCallIsFaithful`) depends on it to keep a value-refuted clause out
  // of the candidate set.
  const valueRefuted =
    hasValueComponent(param) && admissionOf(op, param) === 'refute';

  // Effect-axis refutation (the deleted narrowing gate's DECLINING half): for
  // a callable operand that does not `matches(param)`, validation's only
  // admission route is the inferred-narrowing write, and validation declines
  // that narrow when it would erase proven effects
  // (`narrowingPreservesEffects` — a no-op unless both types are callable
  // with known arrows, so scalar operands never reach it). Trial-backed
  // resolution re-derives this verdict in full validation anyway; the
  // TRIAL-LESS consumers (the effects projection's per-application arm pick,
  // the named-argument seam) rely on this refutation so an arm whose effect
  // contract the operand cannot prove is never selected — selecting it would
  // report a call purer than its operand.
  const effectsRefuted =
    isSubtype(param, op.type.type) &&
    !narrowingPreservesEffects(op.type.type, param);

  if (
    !valueRefuted &&
    !effectsRefuted &&
    !provablyDisjoint(op.type.type, param)
  )
    return true;

  // Provably disjoint by TYPE. The rescues below remain, each a write-free
  // precondition of an admission full validation performs on other grounds:
  // a `missing`-carrying operand at a strip-eligible position (§3.B — a
  // scalar `Missing` strips to `never`, admissible everywhere), the two
  // construction-level repairs, and the tuple extension of a parameter that
  // only index reads typed.
  if (policies?.stripMissing?.(index) && typeContainsMissing(op.type.type))
    return true;
  if (isRepairableOperatorSymbol(ce, op)) return true;
  if (policies?.untypedAtCollectionSlot?.(op, param)) return true;
  if (policies?.provisionalOperand?.(op, param)) return true;
  // A free symbol that a use in arithmetic typed `number`, at a parameter that
  // admits a symbol: the second pass of validation admits it.
  if (freeSymbolAdmitted(op, param)) return true;
  // A bare parameter typed only by its index reads (`p[1] + 1` gives
  // `tuple<number>`) at a parameter that requires a LONGER tuple
  // (`tuple<number, number>`). The two tuples have different lengths, so
  // they are disjoint, but index reads do not prove the length of the
  // argument: validation gives the parameter the longer tuple and admits
  // the call (`indexReadTupleExtension()`, in `validateArguments`). The
  // conditions are the ones that validation tests, with no write. The same
  // parameter at a collection slot (`Drop(p, 2)`): a tuple is not a
  // collection, and validation gives it the collection the slot requires
  // (`indexReadTupleAtCollectionSlot()`).
  if (
    hasInferredType(op) &&
    resolvedValueDefinition(op)?.value === undefined &&
    ce._withoutFacts(
      () =>
        indexReadTupleExtension(op.type.type, param) ??
        indexReadTupleAtCollectionSlot(op.type.type, param)
    ) !== undefined
  )
    return true;

  return false;
}

/**
 * A caller-supplied TRIAL of one arm at one call — the dependency inversion
 * that keeps `overload.ts` from importing `validate.ts` (which imports this
 * module): `resolveOverload` keeps its fused
 * instantiate/filter/rank loop, and `validateArguments` passes a closure that
 * runs ITSELF on the single arm, in trial mode, in a trial environment that
 * is thrown away — so the trial leaves no inference write whatever the
 * outcome, and its verdict is exactly full validation's.
 *
 * Returns `null` when the arm ADMITS the call, or the operand indices (in
 * the arm's own — permuted, for a named call — order) the validation
 * refuted. The indices feed `diagnoseNoMatch`'s per-arm blame; admission
 * consumes only the null/non-null bit.
 */
export type ArmTrialFn = (
  declared: FunctionSignature,
  instance: FunctionSignature,
  solution: TypeInferenceResult | undefined,
  ops: ReadonlyArray<Expression>
) => ReadonlyArray<number> | null;

/**
 * True when this arm's trial is PROVABLY a pass, so the trial — a full
 * `validateArguments` run in trial mode — can be skipped without
 * changing the verdict. This is a proof, not a mirror: validation admits
 * an operand whose type matches the parameter at every position, except for the
 * two cases tested below (an operand typed `error` that holds no error, a
 * callback that no arm of the slot can apply). So an arity-admitted GROUND
 * instance whose valid operands all plainly match cannot fail validation —
 * and a LAZY operator's validation pushes every operand through untouched,
 * so its trial cannot fail either. Anything short of the proof (an invalid
 * operand, a non-matching position, a slot the arm does not bind) falls
 * through to the real trial.
 *
 * This is what keeps the exact-match fast path — the overwhelmingly common
 * call shape, and the one the pre-trial filter handled cheapest — at
 * near-filter cost: the trial machinery is paid for only by calls whose
 * admission is genuinely undecidable without validation.
 *
 * A GENERIC candidate is safe here too: the caller only consults this after
 * `instantiateArm` succeeded (`candidate.ok` — no bound failures), the trial
 * reuses that same solve verbatim (`internals.armSolution`), and `instance`
 * is its ground substitution — the same parameters validation's
 * `groundParam` projection produces.
 */
function trialGuaranteedToPass(
  ops: ReadonlyArray<Expression>,
  instance: FunctionSignature,
  policies?: AdmissionPolicies
): boolean {
  if (policies?.lazy) return true;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!op.isValid) return false;
    const param = paramAt(instance, i);
    if (param === undefined) return false;
    if (!op.type.matches(param)) return false;
    // An operand typed `error` with no error value matches a parameter
    // that reads `unknown` (`error <: unknown`, user decision D1,
    // 2026-10-21), but the strict trial refuses it there
    // (`strictTrialRefusesUnheldError`, `validate.ts`): the trial decides.
    if (isErrorTypedWithoutErrorValue(op)) return false;
    // A match is NOT a proof at an arrow-typed slot NO ARM of which can apply
    // the callback. Subtyping does not settle arity at such a slot: an arm
    // with an optional or variadic tail admits a callback wider than any call
    // it can make (`(number, number, number) -> number` is a subtype of
    // `(number, number?) -> number`), yet validation rejects that callback as
    // inapplicable. Proving the trial away on the strength of the match made
    // the arm viable, and being the more specific one it then WON, so the
    // call reported an arity error instead of resolving to a sibling arm that
    // does accept the callback. Only the arity question is asked here: a slot
    // arm that CAN apply the callback keeps the fast path, so a mismatch
    // anywhere else in the arrow still proves away exactly as it used to.
    const slotArms = signatureArms(param);
    if (
      slotArms !== undefined &&
      !slotArms.some((arm) => armArityCapable(arm, op.type.type))
    )
      return false;
  }
  return true;
}

/** A GROUND view of one arm at one call (§4.1 per-arm instantiation). */
interface ArmInstance {
  /** The arm as DECLARED — a polytype arm keeps its `where` clause. */
  declared: FunctionSignature;
  /** The arm with this call's solution substituted. Always ground. */
  instance: FunctionSignature;
  /** The solve that produced `instance`. `undefined` for a ground arm (no
   * clause, no solve). */
  solution: TypeInferenceResult | undefined;
  /** The arm carries a `where` clause (D11's generic-vs-ground test). */
  generic: boolean;
  /** False when the instantiation itself is unsatisfiable — a violated
   * declared bound, or conflicting upper bounds. Such an arm is NOT viable;
   * `instance` is then the D6 bound-reading, which is what makes the §8
   * diagnosis name the declared bound rather than the solution that violated
   * it. */
  ok: boolean;
  /** NAMED CALLS ONLY: this arm's map from the call's SOURCE slot (the
   * argument as written) to the declaration slot its name selects. `undefined`
   * for an all-positional call, where the map is the identity and every
   * position lookup below stays what it was. */
  permutation?: number[];
}

/** `ops` reordered into `permutation`'s target order: the operand written at
 * source slot `j` moves to declaration slot `permutation[j]`. A named call's
 * per-arm normalization guarantees a bijection over `[0, ops.length)`, so the
 * result has no holes. */
function permuteOps(
  ops: ReadonlyArray<Expression>,
  permutation: ReadonlyArray<number>
): ReadonlyArray<Expression> {
  const out = new Array<Expression>(ops.length);
  for (let j = 0; j < ops.length; j++) out[permutation[j]] = ops[j];
  return out;
}

/** Do two arms consume the written arguments in the same order? Two
 * `undefined`s (a positional call) agree by definition. */
function samePermutation(
  a: ReadonlyArray<number> | undefined,
  b: ReadonlyArray<number> | undefined
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * A named call's per-arm normalization, index-aligned with the `arms` passed to
 * {@link resolveOverload}: entry `k` is arm `k`'s permutation (source slot →
 * declaration slot), or `undefined` when the written names make that arm
 * INADMISSIBLE (an unknown name, a duplicate, an unsaturated required
 * parameter, an optional hole). Name compatibility filters arms BEFORE type
 * admission, mirroring the arity pre-filter.
 *
 * `docs/LANGUAGE-MODEL.md` Computed by
 * `named-arguments.ts`, which owns the per-arm algorithm; this module only
 * consumes the result.
 */
export type NamedCallPermutations = ReadonlyArray<number[] | undefined>;

/** Does this arm carry a `where` clause? O(1) — the gate that keeps a ground
 * overload set on the pre-generics path. */
function isGenericArm(arm: FunctionSignature): boolean {
  return arm.typeParams !== undefined && arm.typeParams.length > 0;
}

/**
 * `arm`, instantiated at this call (type-variables design §4.1/§6).
 *
 * Each arm is solved **independently**: the clause is per-arm, so the same
 * letter in two arms is two unrelated variables. Admissibility and specificity
 * are then computed on the INSTANTIATED arms — `isSubtype` answers `false` for
 * an open pattern, so comparing declared arms would report every generic arm
 * incomparable and silently fall through to declaration order.
 *
 * Write-free (the solver is), and O(1) for a ground arm: no clause, no solve,
 * and the instance is the arm itself.
 */
function instantiateArm(
  arm: FunctionSignature,
  ops: ReadonlyArray<Expression>,
  policies?: AdmissionPolicies,
  /** The conformance oracle for a `where T is P` slot — the CALLING engine's
   * resolver (protocols design P19). */
  resolver?: TypeResolver
): ArmInstance {
  if (!isGenericArm(arm))
    return {
      declared: arm,
      instance: arm,
      solution: undefined,
      generic: false,
      ok: true,
    };

  const solved = solveArm(arm, ops, {
    threadable: policies?.threadable,
    stripMissing: policies?.stripMissing,
    lazy: policies?.lazy,
    resolver,
  });

  // Substitution of a signature preserves its kind, so both branches below are
  // signatures.
  if (solved.failures.length > 0)
    return {
      declared: arm,
      instance: readTypeVariablesAsBounds(arm) as FunctionSignature,
      solution: solved,
      generic: true,
      ok: false,
    };

  return {
    declared: arm,
    instance: instantiateSolvedArm(arm, solved),
    solution: solved,
    generic: true,
    ok: true,
  };
}

/**
 * The result of one arm, for the undecided-operand result join
 * ({@link OverloadResolution.undecidedResults}): the result of the arm's
 * ground instance, except that each type variable that only an `unknown`- or
 * `any`-typed operand bound is read at its DECLARED bound.
 *
 * Such an operand says nothing about the variable. The solver records the
 * variable as ABSORBED: it binds it to the top type and satisfies the bound
 * provisionally, so validation admits the operand and leaves the check to
 * run time. That binding is right for admission, but its result erases what
 * the arm promises: `(value: T, start: number, end: number) -> T where T:
 * string` on an `unknown` operand has the result `unknown`, which `widen`
 * drops from a join. Read at its bound, the result is `string`, which is what
 * an untyped symbol operand already gets (an inferable symbol contributes no
 * lower bound, so the solver reads the variable at its bound).
 *
 * Only a variable that occurs as the WHOLE parameter at a position whose
 * operand is `unknown`, `any` or `error` is read at its bound. (An operand
 * typed `error` holds an error value: the solver absorbs it the same way,
 * because the call evaluates to that error.) A variable absorbed
 * from a nested `unknown` (`list<unknown>` at `list<T>`), and a variable
 * with no declared bound, keep the solved binding. The instance itself is
 * not changed, so admission, ranking and operand inference (which reads the
 * instances in `viable`) are not changed either.
 */
function undecidedResultOf(
  candidate: ArmInstance,
  /** The operands in the arm's declaration order (permuted for a named
   * call). */
  armOps: ReadonlyArray<Expression>
): Type {
  const { declared, solution } = candidate;
  if (!candidate.generic || solution === undefined)
    return candidate.instance.result;
  if (solution.absorbed.size === 0) return candidate.instance.result;
  let bindings: Record<string, Type> | undefined;
  for (const tp of declared.typeParams ?? []) {
    if (tp.bound === undefined || tp.kind === 'value') continue;
    if (!solution.absorbed.has(tp.name)) continue;
    const fromUndecidedOperand = armOps.some((op, i) => {
      if (!op?.isValid) return false;
      if (
        !op.type.isUnknown &&
        op.type.type !== 'any' &&
        !isErrorTypedOperand(op) &&
        !isErrorTypedWithoutErrorValue(op)
      )
        return false;
      const param = paramAt(declared, i);
      return (
        typeof param === 'object' &&
        param.kind === 'variable' &&
        param.name === tp.name
      );
    });
    if (!fromUndecidedOperand) continue;
    bindings ??= { ...(solution.resultBindings ?? solution.bindings) };
    bindings[tp.name] = tp.bound;
  }
  if (bindings === undefined) return candidate.instance.result;
  const result = substituteTypeVariables(declared.result, bindings);
  // The §4.2 ground invariant: an open type must never reach `widen`.
  return freeTypeVariables(result).size === 0
    ? result
    : candidate.instance.result;
}

/**
 * Every arm of `arms` in its GROUND form at this call — index-aligned with
 * `arms`, and `arms` itself (no allocation, no solve) when no arm is generic.
 *
 * For the callers that must rank or JOIN over the WHOLE declared set rather
 * than over `resolveOverload`'s `viable` subset — the value-arm tri-state
 * dispatch in `resolvedArm`, whose `nonRefuted` set is indexed against the
 * declared arms. Ranking or widening on the DECLARED arms there would hand an
 * open pattern to `isSubtype`/`widen`, which the §4.2 ground invariant forbids.
 */
export function instantiateArms(
  arms: ReadonlyArray<FunctionSignature>,
  ops: ReadonlyArray<Expression>,
  policies?: AdmissionPolicies,
  /** See {@link instantiateArm}: the calling engine's conformance oracle. */
  resolver?: TypeResolver
): ReadonlyArray<FunctionSignature> {
  if (!arms.some(isGenericArm)) return arms;
  return arms.map(
    (arm) => instantiateArm(arm, ops, policies, resolver).instance
  );
}

/**
 * How `a`'s ARGUMENT types compare to `b`'s at this call:
 *
 * - `'more'` — every position is a subtype of `b`'s and at least one is
 *   strictly so: `a` is more specific;
 * - `'equal'` — every position is mutually interchangeable: a tie;
 * - `undefined` — incomparable (a position where neither is a subtype, or a
 *   slot only one arm binds).
 *
 * The loop runs over the call's SOURCE slots — the arguments as the author
 * wrote them — not over declaration positions, because the two arms may bind
 * the same written argument to differently placed parameters. `permA`/`permB`
 * (source slot → declaration slot, from a named call's per-arm normalization)
 * translate; a positional call passes neither and every lookup is `paramAt(·,
 * i)`, exactly as before named arguments existed.
 */
function argSpecificity(
  a: FunctionSignature,
  b: FunctionSignature,
  arity: number,
  permA?: ReadonlyArray<number>,
  permB?: ReadonlyArray<number>
): 'more' | 'equal' | undefined {
  let strict = false;
  for (let i = 0; i < arity; i++) {
    const pa = paramAt(a, permA === undefined ? i : permA[i]);
    const pb = paramAt(b, permB === undefined ? i : permB[i]);
    // A missing slot on either side means the arms bind this call differently;
    // they are not comparable on specificity.
    if (pa === undefined || pb === undefined) return undefined;
    if (!isSubtype(pa, pb)) return undefined;
    if (!isSubtype(pb, pa)) strict = true;
  }
  return strict ? 'more' : 'equal';
}

/**
 * True when `a` is strictly more specific than `b`: every position's parameter
 * is a subtype of `b`'s, and the two are not mutually interchangeable. A
 * partial order — incomparable arms are ordered by declaration instead.
 *
 * **Effects break ties only** (`docs/EFFECTS-MODEL.md`, "Overloads"): when the
 * two arms are already equally specific by ARGUMENT type, a subset effect set
 * is more specific. Incomparable effect sets (`{random}` vs `{scope}`) are not
 * compared and fall through to the existing declaration-order tie-break — which
 * is why this returns `false` for them rather than an ordering.
 */
export function isMoreSpecific(
  a: FunctionSignature,
  b: FunctionSignature,
  arity: number,
  /** See {@link argSpecificity}: each arm's source-slot → declaration-slot map
   * for a named call. Omitted for a positional call. */
  permA?: ReadonlyArray<number>,
  permB?: ReadonlyArray<number>
): boolean {
  const byArgs = argSpecificity(a, b, arity, permA, permB);
  if (byArgs === 'more') return true;
  if (byArgs !== 'equal') return false;
  return (
    isEffectSubset(a.effects, b.effects) &&
    !isEffectSubset(b.effects, a.effects)
  );
}

/**
 * Does `a` beat `b` at this call? Specificity is compared on the INSTANTIATED
 * arms (§6 of the type-variables design).
 *
 * **D11 — generic-vs-ground tie (RULED ground-wins).** When the two arms are
 * IDENTICAL after instantiation (`((T) -> T where T) & ((integer) ->
 * integer)` at an `integer` operand), the GROUND declaration wins: "most
 * specific declaration" is why an author writes the specialized arm at all
 * (distinct handler, distinct effects). Without the rule, resolution falls
 * through to declaration order and order-independence breaks silently — §11
 * pins the tie with the arms declared in both orders.
 *
 * The rule is a TIE-break only: an instantiated-generic arm that is strictly
 * more specific by arguments, or by effects (`isMoreSpecific(b, a)` below),
 * still wins.
 */
function outranks(a: ArmInstance, b: ArmInstance, arity: number): boolean {
  const pa = a.permutation;
  const pb = b.permutation;
  if (isMoreSpecific(a.instance, b.instance, arity, pa, pb)) return true;
  return (
    !a.generic &&
    b.generic &&
    argSpecificity(a.instance, b.instance, arity, pa, pb) === 'equal' &&
    !isMoreSpecific(b.instance, a.instance, arity, pb, pa)
  );
}

/**
 * Resolve an application of `arms` to `ops` (§3 of the design): filter by
 * arity, instantiate each arm independently (§4.1 — a ground arm instantiates
 * to itself, at no cost), filter by operand type, then rank the survivors
 * most-specific-first, tie-breaking by D11 and then by declaration order.
 *
 * Never writes. `selected` is `undefined` exactly when `viable` is empty.
 *
 * **Named calls (§4).** With `named`, `ops` is the call as WRITTEN and each arm
 * consumes its own permutation of it: admission and generic solving run on the
 * arm's permuted operand array, and ranking compares the parameters that
 * receive the same written argument. `viable` is then a set of arms that need
 * not agree on which parameter sits at which source slot, so it must NOT be fed
 * to `joinParamAt` (whose index is a declaration position); the named caller
 * reads `selectedPermutation`, reorders the operands once, and every consumer
 * downstream sees an ordinary positional call.
 */
export function resolveOverload(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  arms: ReadonlyArray<FunctionSignature>,
  policies?: AdmissionPolicies,
  /** A named call's per-arm normalization; omitted for a positional call, which
   * then takes byte-identical code paths to the pre-feature ones. */
  named?: NamedCallPermutations,
  /** The trial admission (phase 2c): an arm that survives the cheap prefilter
   * is admitted iff its trial — full validation in trial mode,
   * supplied by `validateArguments` — returns `null`. Omitted on the
   * trial-less cold path (`resolvedArm` result typing), where the prefilter
   * alone decides and the wider candidate set is tolerated. */
  trial?: ArmTrialFn
): OverloadResolution {
  const arity = ops.length;

  // Note `prefilterAdmits` handles `lazy` itself (a lazy operator's operands
  // are unbound, so their types are not meaningful and refute nothing).
  // Keeping that inside the single admission rule is what makes the filter
  // and the diagnostic agree.

  // A GROUND overload set — every set in the library today — takes the
  // original path verbatim: no instantiation, no per-arm bookkeeping, and D11
  // cannot apply (it needs a generic arm). The gate is one flag read per arm.
  // A pure SPECIALIZATION of the general path below, not a second policy:
  // `instantiateArm` is the identity on a ground arm and `outranks` reduces to
  // `isMoreSpecific` when no arm is generic.
  //
  // A NAMED call skips the specialization and takes the general path below: it
  // needs per-arm permutations, which is exactly the per-arm bookkeeping this
  // shortcut exists to avoid. The gate reads `named` first, so a positional
  // call is unaffected.
  if (named === undefined && !arms.some(isGenericArm)) {
    const viable = arms.filter(
      (arm) =>
        arityAdmits(arm, arity) &&
        ops.every((op, i) => {
          const param = paramAt(arm, i);
          return (
            param !== undefined && prefilterAdmits(ce, op, param, i, policies)
          );
        }) &&
        // Trials run in declaration order inside the filter, after the cheap
        // prefilter — EVERY prefilter-surviving arm is trialed (not just up
        // to the first success), because `viable` must be complete for the
        // §4.3 join. An arm whose pass is PROVABLE (`trialGuaranteedToPass`)
        // skips the trial with the identical verdict.
        (trial === undefined ||
          trialGuaranteedToPass(ops, arm, policies) ||
          trial(arm, arm, undefined, ops) === null)
    );
    if (viable.length === 0)
      return {
        selected: undefined,
        selectedInstance: undefined,
        selectedSolution: undefined,
        viable,
        viableDeclared: viable,
        unresolved: unresolvedArm(
          ops,
          arms.map((arm) =>
            arityAdmits(arm, arity)
              ? { instance: arm, viable: false, result: arm.result }
              : undefined
          ),
          policies
        ),
      };
    const ranked = armsAdmittingKindsByType(ce, ops, viable, policies);
    let selected = ranked[0];
    for (let i = 1; i < ranked.length; i++)
      if (isMoreSpecific(ranked[i], selected, arity)) selected = ranked[i];
    return {
      selected,
      selectedInstance: selected,
      selectedSolution: undefined,
      viable,
      viableDeclared: viable,
      undecidedResults: undecidedJoin(
        ops,
        arms.map((arm) =>
          viable.includes(arm)
            ? { instance: arm, viable: true, result: arm.result }
            : arityAdmits(arm, arity)
              ? { instance: arm, viable: false, result: arm.result }
              : undefined
        ),
        policies
      ),
    };
  }

  let candidates: ArmInstance[] = [];
  // Every arity-admitted arm, for the undecided-operand result join (see
  // `OverloadResolution.undecidedResults`).
  const joinArms: JoinArm[] = [];
  for (let k = 0; k < arms.length; k++) {
    const arm = arms[k];
    const permutation = named?.[k];
    // A named call's name filter runs BEFORE arity and type admission: an arm
    // whose parameter names the call cannot fill is not a candidate at all.
    if (named !== undefined && permutation === undefined) continue;
    if (!arityAdmits(arm, arity)) continue;
    // Every index-keyed decision below — the generic solver's `actuals` array
    // and its `skip`/`inferable`/`lifted` callbacks, then the prefilter and
    // the trial — reads operands at DECLARATION positions, so the permutation
    // is applied here, once, before any of them runs.
    const armOps =
      permutation === undefined ? ops : permuteOps(ops, permutation);
    const candidate = instantiateArm(arm, armOps, policies, ce._typeResolver);
    // An unsatisfiable instantiation (violated bound) is not an arm this call
    // can take. Its result can still be one the call has at run time, when
    // the operand only overlaps the bound: result typing keeps it.
    if (!candidate.ok) {
      const instance = boundReadInstance(candidate);
      if (instance !== undefined)
        joinArms.push({
          instance,
          viable: false,
          result: instance.result,
          ops: armOps,
        });
      continue;
    }
    const admits =
      armOps.every((op, i) => {
        const param = paramAt(candidate.instance, i);
        return (
          param !== undefined && prefilterAdmits(ce, op, param, i, policies)
        );
      }) &&
      // The trial validates the DECLARED arm (validation re-instantiates it
      // through the shared solve, passed along so it is not recomputed). A
      // provable pass (`trialGuaranteedToPass`, on the ground instance)
      // skips it with the identical verdict.
      (trial === undefined ||
        trialGuaranteedToPass(armOps, candidate.instance, policies) ||
        trial(
          candidate.declared,
          candidate.instance,
          candidate.solution,
          armOps
        ) === null);
    if (admits) candidates.push({ ...candidate, permutation });
    joinArms.push({
      instance: candidate.instance,
      viable: admits,
      result: undecidedResultOf(candidate, armOps),
      ops: armOps,
    });
  }

  // An arm that only a subtype of the operand's type satisfies (`T` solved to
  // `number` at `where T is P`, when `integer` conforms) does not compete with
  // an arm that takes the operand for every value: `(T) -> string where T is
  // P` next to `(number) -> boolean` at a `number` operand. It stays in
  // `joinArms`: when another operand leaves the arm open, the values can still
  // choose it.
  if (candidates.some((c) => !c.solution?.undecidedConformance))
    candidates = candidates.filter((c) => !c.solution?.undecidedConformance);

  if (candidates.length === 0)
    return {
      selected: undefined,
      selectedInstance: undefined,
      selectedSolution: undefined,
      viable: [],
      viableDeclared: [],
      unresolved: unresolvedArm(ops, joinArms, policies),
    };

  // Rank: the first arm not beaten by any other wins. Scanning in declaration
  // order makes the tie-break fall out for free.
  // An arm that admits each kind operand by type is preferred over an arm
  // that admits one only through its carrier (`armsAdmittingKindsByType`).
  const byType = new Set(
    armsAdmittingKindsByType(
      ce,
      ops,
      candidates.map((c) => c.instance),
      policies,
      candidates.map((c) =>
        c.permutation === undefined ? ops : permuteOps(ops, c.permutation)
      )
    )
  );
  const ranked = candidates.filter((c) => byType.has(c.instance));
  let best = ranked[0];
  for (let i = 1; i < ranked.length; i++)
    if (outranks(ranked[i], best, arity)) best = ranked[i];

  // Sub-ruling R3: declaration order may break a tie between arms that consume
  // the written arguments in the SAME order — the pick is then only an
  // implementation. It may not break a tie between arms that consume them in
  // DIFFERENT orders, because that pick would silently choose which argument
  // goes to which parameter. Flag it and let the caller reject the call.
  const permutationAmbiguous =
    named !== undefined &&
    candidates.some(
      (c) =>
        c !== best &&
        !samePermutation(c.permutation, best.permutation) &&
        !outranks(best, c, arity)
    );

  return {
    selected: best.declared,
    selectedInstance: best.instance,
    selectedSolution: best.solution,
    viable: candidates.map((c) => c.instance),
    viableDeclared: candidates.map((c) => c.declared),
    selectedPermutation: best.permutation,
    permutationAmbiguous,
    undecidedResults: undecidedJoin(ops, joinArms, policies),
  };
}

/**
 * The arms of `arms` to rank for the call of `ops`: when an operand holds a
 * value of a value kind admitted through its carrier (`admittedAs`,
 * `kind-admission.ts`), the arms that admit every such operand BY TYPE
 * (`(real | umeasurement) -> …`), if there are any, else every arm. So an
 * arm that names the kind is chosen over an arm that admits it only through
 * the carrier (`(real) -> …`), even when the specificity rule would prefer
 * the narrower `real` (`docs/plans/2026-10-26-value-kinds.md`, section
 * 4.2). `armOps`, when given, holds the operands of each arm in its own
 * order (a named call).
 */
function armsAdmittingKindsByType<T extends FunctionSignature>(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  arms: ReadonlyArray<T>,
  policies: AdmissionPolicies | undefined,
  armOps?: ReadonlyArray<ReadonlyArray<Expression>>
): ReadonlyArray<T> {
  if (arms.length < 2 || policies?.lazy) return arms;
  if (!ops.some((op) => op.isValid && hasCarrierKindArm(ce, op.type.type)))
    return arms;
  const threadable = (i: number) => isThreadableAt(policies?.threadable, i);
  const byType = arms.filter((arm, k) =>
    armAdmitsKindsByType(
      ce,
      arm,
      (armOps?.[k] ?? ops).map((op) => op.type.type),
      threadable
    )
  );
  return byType.length > 0 ? byType : arms;
}

/** One arity-admitted arm, as the undecided-operand result join reads it. */
interface JoinArm {
  /** The GROUND instance: for an arm refused by a declared bound, the
   * instance read at that bound ({@link boundReadInstance}). */
  instance: FunctionSignature;
  /** The arm is in `viable`: the call takes it on the strict reading. */
  viable: boolean;
  /** The arm's result for the join (see {@link undecidedResultOf}). */
  result: Type;
  /** The operands in the arm's declaration order (permuted for a named
   * call). Omitted when they are the call's operands. */
  ops?: ReadonlyArray<Expression>;
}

/**
 * The results to JOIN for result typing when the operand types do not
 * decide which arm the call takes at run time, else `undefined` (see
 * `OverloadResolution.undecidedResults`). `arms` has one entry per declared
 * arm, `undefined` for an arm the call's arity refuses.
 *
 * An arm is one the call can take when it is viable, or when every operand
 * is `unknown`/`any` or {@link canTakeAtRunTime} at its parameter. The
 * operand types do not decide the arm when an operand is `unknown` or
 * `any`, or when one of these arms takes an operand only by overlap
 * ({@link takesByOverlap}).
 */
function undecidedJoin(
  ops: ReadonlyArray<Expression>,
  arms: ReadonlyArray<JoinArm | undefined>,
  policies?: AdmissionPolicies
): ReadonlyArray<Type> | undefined {
  if (policies?.lazy) return undefined;
  const takeable = takeableArms(ops, arms, policies);
  const undecided =
    hasUndecidedOperand(ops, policies) ||
    takeable.some((arm) =>
      takesByOverlap(arm.instance, arm.ops ?? ops, policies)
    );
  return undecided ? takeable.map((arm) => arm.result) : undefined;
}

/**
 * For a call where no arm was selected: the ground instance of the first arm
 * the call can take at run time ({@link takeableArms}), with the join of the
 * results of all those arms as its result (`unknown` when one of them is
 * `unknown`, because `widen` would drop it). `undefined` when no arm can
 * take the call, or when the operator is lazy.
 *
 * A call with no selected arm can still be valid: on the route of a function
 * held by a symbol, an operand whose type overlaps a parameter is kept
 * (`keepProvisionalOperands()` in `box.ts`). Example: with `r: real` and
 * `G: ((T) -> T where T: integer) & ((string) -> string)`, `G(r)` is valid.
 * The bound `integer` refuses `real`, so no arm is selected, but `r` can be
 * an integer at run time. The result type is then the result of that arm,
 * read at the bound (`integer`), not the result of the intersection as a
 * whole (which gave `string`).
 */
function unresolvedArm(
  ops: ReadonlyArray<Expression>,
  arms: ReadonlyArray<JoinArm | undefined>,
  policies?: AdmissionPolicies
): FunctionSignature | undefined {
  if (policies?.lazy) return undefined;
  const takeable = takeableArms(ops, arms, policies);
  if (takeable.length === 0) return undefined;
  const results = takeable.map((arm) => arm.result);
  return {
    ...takeable[0].instance,
    result: results.some((r) => r === 'unknown')
      ? 'unknown'
      : widen(...results),
  };
}

/**
 * The arms of `arms` the call can take at run time: the viable arms, and
 * the arms where every operand is `unknown`/`any`, holds an error value, or
 * {@link canTakeAtRunTime} at its parameter. See {@link undecidedJoin}.
 */
function takeableArms(
  ops: ReadonlyArray<Expression>,
  arms: ReadonlyArray<JoinArm | undefined>,
  policies?: AdmissionPolicies
): JoinArm[] {
  // A collection operand lifted at a threadable scalar position: the call
  // broadcasts, and its result type is built elsewhere. The arms the strict
  // reading refused are then not added.
  const lifted = ops.some(
    (op, i) =>
      isThreadableAt(policies?.threadable, i) &&
      policies?.couldBeUnkeyedCollection?.(op) === true
  );
  return arms.filter(
    (arm): arm is JoinArm =>
      arm !== undefined &&
      (arm.viable ||
        (!lifted &&
          (arm.ops ?? ops).every((op, i) => {
            if (!op.isValid) return false;
            if (
              op.type.isUnknown ||
              op.type.type === 'any' ||
              isErrorTypedOperand(op)
            )
              return true;
            // An operand typed `error` with no error value: only the arms
            // the trials admitted take it (they are `viable`). At run time
            // an arm that admits it on the strict reading (a parameter
            // typed `error` or `any`) is selected, and the other arms are
            // read only when none does (`triStateSelect()`), which is what
            // the two passes of the trials do too. A generic arm whose
            // instance reads the absorbed variable as `unknown` would
            // otherwise take it here even when its bound refuses it
            // (`(T) -> T where T: list`).
            if (isErrorTypedWithoutErrorValue(op)) return false;
            const param = paramAt(arm.instance, i);
            return param !== undefined && canTakeAtRunTime(op, param);
          })))
  );
}

/**
 * True when a value of the operand's type CAN be one the parameter takes,
 * on the reading argument validation uses for an operand whose type is not
 * a subtype of the parameter.
 *
 * - A parameter with a value component (`0`, `integer<0..10>`) is decided by
 *   the value-arm join in `resolvedArm`, and an arrow-typed parameter by the
 *   callback rules: neither counts here.
 * - A collection-kind parameter (`list`, `set`, `collection`,
 *   `indexed_collection`, `dictionary`, `tuple`, `record`) uses the deferred
 *   collection test `overlapsForDeferredValidation`, which is validation's
 *   authority for those kinds. `typesOverlap` would count the empty
 *   collection as a shared value (`list<number>` and `matrix` both hold
 *   `[]`).
 * - Any other parameter uses `typesOverlap`, the test of validation's
 *   overlap admission: the two types share a value (`collection` and
 *   `string`, `real` and `integer`).
 */
function canTakeAtRunTime(op: Expression, param: Type): boolean {
  if (op.type.matches(param)) return true;
  if (hasValueComponent(param) || isArrowParam(param)) return false;
  const t = op.type.type;
  if (overlapsForDeferredValidation(t, param)) return true;
  const r = resolveTypeAlias(param);
  const paramArms = typeof r !== 'string' && r.kind === 'union' ? r.types : [r];
  if (paramArms.every(isCollectionKind)) return false;
  return typesOverlap(t, param);
}

const COLLECTION_KINDS = new Set([
  'list',
  'set',
  'collection',
  'indexed_collection',
  'dictionary',
  'tuple',
  'record',
]);

function isCollectionKind(t: Type): boolean {
  return COLLECTION_KINDS.has(typeof t === 'string' ? t : t.kind);
}

/** True for a function-typed parameter: `function`, a signature, or a union
 * or intersection of them. */
function isArrowParam(param: Type): boolean {
  return param === 'function' || signatureArms(param) !== undefined;
}

/**
 * True when `arm` takes one of `ops` only by OVERLAP: the operand's type is
 * not a subtype of the parameter, so the value may or may not be one this
 * arm takes.
 *
 * Not counted as overlap, because other rules decide them: an invalid
 * operand, an `unknown` or `any` operand (handled by
 * {@link hasUndecidedOperand}), a collection operand lifted at a threadable
 * scalar position (the call broadcasts, and its result type is built
 * elsewhere), a parameter with a value component (`0`, `integer<0..10>`),
 * whose dispatch the value-arm join in `resolvedArm` decides, and an
 * arrow-typed parameter, where the callback rules decide.
 */
function takesByOverlap(
  arm: FunctionSignature,
  ops: ReadonlyArray<Expression>,
  policies?: AdmissionPolicies
): boolean {
  return ops.some((op, i) => {
    if (
      !op.isValid ||
      op.type.isUnknown ||
      op.type.type === 'any' ||
      isErrorTypedOperand(op)
    )
      return false;
    const param = paramAt(arm, i);
    if (param === undefined || hasValueComponent(param) || isArrowParam(param))
      return false;
    if (
      isThreadableAt(policies?.threadable, i) &&
      policies?.couldBeUnkeyedCollection?.(op)
    )
      return false;
    // An operand typed `error` with no error value at a parameter that reads
    // `unknown`: a subtype since `error <: unknown` (user decision D1,
    // 2026-10-21), but admitted by overlap, as the strict trial refuses it
    // there (`strictTrialRefusesUnheldError`, `validate.ts`), so the arm's
    // result is read at the bound of its variable (`undecidedResultOf`).
    if (isErrorTypedWithoutErrorValue(op)) {
      const r = resolveTypeAlias(param);
      const arms = typeof r !== 'string' && r.kind === 'union' ? r.types : [r];
      if (arms.some((a) => resolveTypeAlias(a) === 'unknown')) return true;
    }
    // A value of a value kind admitted through its carrier is a decided
    // admission, not an overlap (`admitsThroughCarrier()`).
    if (
      !op.type.matches(param) &&
      admitsThroughCarrier(
        op.engine as ComputeEngine,
        op.type.type,
        param,
        isThreadableAt(policies?.threadable, i),
        policies?.stripMissing?.(i) === true
      )
    )
      return false;
    return !op.type.matches(param);
  });
}

/**
 * For a generic arm whose instantiation failed (`candidate.ok === false`):
 * its ground instance with each failing variable read at its DECLARED bound,
 * when every failure is a declared bound, else `undefined`.
 *
 * Example: `(value: T, start: number, end: number) -> T where T: string` on
 * an operand typed `collection`. The solver binds `T := collection`, which
 * violates the bound, so the arm is not viable. But a `collection` can be a
 * string at run time, and the ground twin `(string, number, number) ->
 * string` would take it by overlap. Each failing variable is read at the
 * values its solution and its bound share ({@link boundReading}), the other
 * variables keep their solved binding, and
 * {@link undecidedJoin} then tests the operands against the resulting
 * parameters as it tests a ground arm: an operand that cannot be a string
 * (`list<integer>`) keeps the arm out.
 *
 * A failure of another kind (a callback's contravariant requirement, a
 * protocol slot) is not an overlap, and the arm stays out. The arm is never
 * made viable: validation, ranking and operand inference do not see it, and
 * only the undecided-operand result join reads its result.
 */
function boundReadInstance(
  candidate: ArmInstance
): FunctionSignature | undefined {
  const { declared, solution } = candidate;
  if (solution === undefined || solution.failures.length === 0)
    return undefined;
  const bindings: Record<string, Type> = { ...solution.bindings };
  for (const failure of solution.failures) {
    if (failure.kind !== 'bound') return undefined;
    const tp = declared.typeParams?.find((p) => p.name === failure.variable);
    if (tp?.bound === undefined || tp.kind === 'value') return undefined;
    bindings[tp.name] = boundReading(solution.bindings[tp.name], tp.bound);
  }
  const substituted = substituteTypeVariables(declared, bindings);
  // The §4.2 ground invariant: an open type must never reach `matches`,
  // `typesOverlap` or `widen`.
  if (freeTypeVariables(substituted).size > 0) return undefined;
  return substituted as FunctionSignature;
}

/**
 * The reading of a type variable whose solution violates its declared
 * bound, for {@link boundReadInstance}: the values the two share, as
 * closely as the type algebra can state them, and never wider than the
 * bound.
 *
 * - The meet of the two when the intersection reduces to a non-empty type:
 *   `collection` and `string` give `string`.
 * - A bare collection bound (`list`) whose meet does not reduce keeps the
 *   ELEMENT type of the solution: `indexed_collection<boolean>` and `list`
 *   give `list<boolean>`. Reading the bare bound would drop the element
 *   type from the result.
 * - Otherwise the bound itself.
 */
function boundReading(solution: Type | undefined, bound: Type): Type {
  if (solution === undefined) return bound;
  const meet = reduceType({ kind: 'intersection', types: [solution, bound] });
  if (meet !== 'never') return meet;
  // Only the constructors whose application has the `{ kind, elements }`
  // shape.
  if (
    bound === 'list' ||
    bound === 'set' ||
    bound === 'collection' ||
    bound === 'indexed_collection'
  ) {
    const element = collectionElementType(solution);
    if (element !== undefined && element !== 'unknown') {
      const typed = { kind: bound, elements: element } as Type;
      if (isSubtype(typed, bound)) return typed;
    }
  }
  return bound;
}

/**
 * True when a valid operand is typed `unknown` or `any`, or is a symbol
 * that holds an error value, and the operator is not lazy (a lazy
 * operator's operands arrive unbound, so their types say nothing). Such an
 * operand refutes no arm in `prefilterAdmits`, and the operand types then
 * do not decide the arm. An operand that holds an error value selects no
 * arm: the call evaluates to its error. See
 * {@link OverloadResolution.undecidedResults}.
 *
 * `prefilterAdmits` also lets through, at every arm, an operand typed
 * `error` that does not hold an error value (a symbol declared `error` with
 * no value). That operand is not counted here: the trials decide which
 * arms admit it, and the arms that admit it only by overlap make the join
 * through {@link takesByOverlap}.
 */
function hasUndecidedOperand(
  ops: ReadonlyArray<Expression>,
  policies?: AdmissionPolicies
): boolean {
  if (policies?.lazy) return false;
  return ops.some(
    (op) =>
      op.isValid &&
      (op.type.isUnknown || op.type.type === 'any' || isErrorTypedOperand(op))
  );
}

/**
 * True when argument validation admits, at the parameter `param`, a valid
 * operand typed `error` that does not hold an error value (see
 * `isErrorTypedWithoutErrorValue()`). The type `error` overlaps every type,
 * so a parameter admits such an operand when one of its union arms is
 * `unknown`, `any` or `error`, or is a type that is not a function type
 * and not a collection type (`number`, `string`, `boolean`, a value type
 * such as `0`). A parameter whose arms are all function types or
 * collection types (`list`, `tuple<number, number>`) refuses it, as
 * `overlapAdmission()` in `validate.ts` does.
 */
function admitsUnheldError(param: Type): boolean {
  const r = resolveTypeAlias(param);
  const arms =
    typeof r !== 'string' && r.kind === 'union'
      ? r.types.map((t) => resolveTypeAlias(t))
      : [r];
  return arms.some(
    (a) =>
      a === 'unknown' ||
      a === 'any' ||
      a === 'error' ||
      (!isArrowParam(a) && !isCollectionKind(a))
  );
}

/**
 * Tri-state admission of a whole arm for a call
 * (function-polymorphism design §4.4): refuted on arity, else the fold of
 * per-position `admissionOf`. ONE implementation shared by static result
 * typing (`resolvedArm`'s value-arm JOIN) and the runtime clause selector
 * (`multi-clause.ts`), so the two cannot diverge. Write-free.
 *
 * With `relaxed`, an operand typed `error` that does not hold an
 * error value (a symbol declared `error` with no value, see
 * `isErrorTypedWithoutErrorValue()`) is not refuted at a parameter that
 * argument validation admits it at ({@link admitsUnheldError}): nothing is
 * known about its value, so the arm is undecidable. This is the reading of
 * the second pass of overload resolution (`overlapTrial` in
 * `validate.ts`), and a caller uses it only when every arm refutes the call
 * on the strict reading (see {@link triStateSelect}). An arm that admits
 * the operand on the strict reading (a parameter typed `error` or `any`)
 * is then still selected. With `relaxed`, a free symbol whose type was
 * inferred is also admitted at a parameter that admits a symbol
 * ({@link freeSymbolAdmitted}).
 */
export function armAdmission(
  ops: ReadonlyArray<Expression>,
  arm: FunctionSignature,
  relaxed = false
): Admission {
  if (!arityAdmits(arm, ops.length)) return 'refute';
  let undecidable = false;
  for (let i = 0; i < ops.length; i++) {
    const param = paramAt(arm, i);
    if (param === undefined) return 'refute';
    if (ops[i].type.type === 'missing' && !hasValueComponent(param)) continue;
    let a = admissionOf(ops[i], param);
    // `admissionOf()` reads a nominal type through its definition, so it
    // leaves `box(1, 2)` undecidable at a parameter typed `node` when both
    // types are defined as `tuple<real, real>`. The tag of the value refutes
    // the arm.
    if (a === 'undecidable' && provablyDisjointByTag(ops[i].type.type, param))
      a = 'refute';
    if (relaxed && a === 'refute' && freeSymbolAdmitted(ops[i], param))
      a = 'admit';
    if (
      relaxed &&
      a === 'refute' &&
      isErrorTypedWithoutErrorValue(ops[i]) &&
      admitsUnheldError(param)
    )
      a = 'undecidable';
    if (a === 'refute') return 'refute';
    if (a === 'undecidable') undecidable = true;
  }
  return undecidable ? 'undecidable' : 'admit';
}

/** Does any PARAMETER of this arm carry a value-kind/bounded-numeric
 * component (so tri-state admission can answer differently from the boolean
 * filter)? */
export function armHasValueParam(arm: FunctionSignature): boolean {
  return [
    ...(arm.args ?? []),
    ...(arm.optArgs ?? []),
    ...(arm.variadicArg ? [arm.variadicArg] : []),
  ].some((p) => hasValueComponent(p.type));
}

/**
 * Tri-state selection over a set of arms (function-polymorphism design
 * §4.4) — THE shared dispatch decision, consumed by static result typing
 * (`resolvedArm`) and the runtime clause selector (`multi-clause.ts`):
 *
 * - `{ kind: 'selected', index }` — dispatch is DECIDED: the most-specific
 *   admitted arm (declaration order breaks ties), and no undecidable arm
 *   could outrank or tie it.
 * - `{ kind: 'blocked', nonRefuted }` — some undecidable arm could outrank
 *   or tie the best admitted arm (or nothing is admitted but something is
 *   undecidable): the call cannot commit; any non-refuted arm may win at
 *   runtime.
 * - `{ kind: 'none' }` — every arm is refuted.
 *
 * **Named calls (§4).** With `named`, `ops` is the call as WRITTEN and each arm
 * is admitted and ranked on its OWN permutation of it, exactly as in
 * {@link resolveOverload}: an arm the written names cannot fill (no
 * permutation) is not a candidate at all, which is what makes sub-ruling R5's
 * elimination survive into dispatch. `index` still indexes `arms`.
 *
 * Write-free.
 */
export function triStateSelect(
  ops: ReadonlyArray<Expression>,
  arms: ReadonlyArray<FunctionSignature>,
  /** A named call's per-arm normalization; omitted for a positional call,
   * which then takes byte-identical code paths to the pre-feature ones. */
  named?: NamedCallPermutations
):
  | { kind: 'selected'; index: number }
  | { kind: 'blocked'; nonRefuted: number[] }
  | { kind: 'none' } {
  const admissionsOf = (relaxed: boolean): Admission[] =>
    arms.map((a, k): Admission => {
      const permutation = named?.[k];
      if (named !== undefined && permutation === undefined) return 'refute';
      return armAdmission(
        permutation === undefined ? ops : permuteOps(ops, permutation),
        a,
        relaxed
      );
    });
  let admissions = admissionsOf(false);
  // When every arm refutes the call on the strict reading, and an operand is
  // typed `error` without holding an error value (a symbol declared `error`
  // with no value), read the arms again with that operand undecidable at
  // each parameter that argument validation admits it at, as the second
  // pass of overload resolution does. Every such arm is then undecidable,
  // so no arm is selected and the call stays unevaluated: with `f(a:
  // number) = a + 1` and `f(a: string) = "s"`, `f(e)` is `f(e)`, not the
  // `no-matching-clause` error. An arm that admits the operand on the strict
  // reading (`f(a: error) = …`, `f(a: any) = …`) is selected as before.
  // The same second reading admits a free symbol whose type was inferred at a
  // parameter that admits a symbol: after `r^2`, `f(r)` selects `f(a:
  // symbol)`, unless a clause admits a number.
  if (
    admissions.every((a) => a === 'refute') &&
    ops.some(
      (op) => isErrorTypedWithoutErrorValue(op) || isUndeclaredFreeSymbol(op)
    )
  )
    admissions = admissionsOf(true);

  let best = -1;
  for (let i = 0; i < arms.length; i++) {
    if (admissions[i] !== 'admit') continue;
    if (
      best < 0 ||
      isMoreSpecific(arms[i], arms[best], ops.length, named?.[i], named?.[best])
    )
      best = i;
  }

  // An undecidable arm blocks unless the best admitted arm is STRICTLY more
  // specific than it (dispatching a fallback while a more-specific value
  // arm is unresolved is the symbolic-divergence failure the design
  // rejects).
  let blocked = false;
  for (let i = 0; i < arms.length; i++) {
    if (admissions[i] !== 'undecidable') continue;
    if (
      best < 0 ||
      !isMoreSpecific(
        arms[best],
        arms[i],
        ops.length,
        named?.[best],
        named?.[i]
      )
    ) {
      blocked = true;
      break;
    }
  }

  if (!blocked && best >= 0) return { kind: 'selected', index: best };
  const nonRefuted: number[] = [];
  for (let i = 0; i < arms.length; i++)
    if (admissions[i] !== 'refute') nonRefuted.push(i);
  if (nonRefuted.length === 0) return { kind: 'none' };
  return { kind: 'blocked', nonRefuted };
}

/**
 * The parameter at `index` of a near-miss arm, as it should be DISPLAYED in
 * an `incompatible-type` message.
 *
 * Typing uses the arm's instantiation (`arm`), where a type variable that got
 * no call-site bound and carries no declared bound falls to `unknown` — so
 * the instantiated parameter reads `indexed_collection<unknown>`, an
 * impossible-looking requirement for what is really "any indexed
 * collection". For display only, such a variable is shown by its NAME, as
 * the declared signature wrote it (`indexed_collection<T>`; user decision
 * D5, 2026-10-21). This mirrors the single-signature path's `displayParam`
 * in `validate.ts` (§8), so an overload set diagnoses a bad operand with the
 * same words a plain signature would. The display type is printed, never
 * reduced or compared: nothing that types the call reads this.
 */
/**
 * The join of two DISPLAY types (`displayParamAt`) for a diagnostic that
 * names what several arms expected at one position. A display type can be
 * open (an unbound variable shown by its name, decision D5), and the type
 * algebra never sees an open type, so two types of which one is open are
 * joined as a plain union, members deduplicated by their spelling; two
 * ground types are joined by `widen` as before.
 */
function displayJoin(a: Type, b: Type): Type {
  if (freeTypeVariables(a).size === 0 && freeTypeVariables(b).size === 0)
    return widen(a, b);
  const members: Type[] = [];
  const seen = new Set<string>();
  const push = (t: Type): void => {
    const arms = typeof t === 'object' && t.kind === 'union' ? t.types : [t];
    for (const arm of arms) {
      const key = typeToIdentityKey(arm);
      if (seen.has(key)) continue;
      seen.add(key);
      members.push(arm);
    }
  };
  push(a);
  push(b);
  return members.length === 1 ? members[0] : { kind: 'union', types: members };
}

function displayParamAt(
  arm: FunctionSignature,
  declared: FunctionSignature,
  solution: TypeInferenceResult | undefined,
  index: number
): Type | undefined {
  const ground = paramAt(arm, index);
  if (ground === undefined) return undefined;
  if (solution === undefined || solution.unbound.size === 0) return ground;
  const pattern = paramAt(declared, index);
  if (pattern === undefined) return ground;
  const displayBindings: Record<string, Type> = Object.fromEntries(
    Object.entries(solution.bindings).filter(([v]) => !solution.unbound.has(v))
  );
  const t = substituteTypeVariables(pattern, displayBindings);
  return freeTypeVariables(t).size === 0 ? reduceType(t) : t;
}

/**
 * Diagnose a call that no arm accepts, so the caller can blame the operands
 * actually at fault instead of the whole list.
 *
 * - `arityViable` — the arms that accept `ops.length` arguments. Empty means
 *   the call failed on arity alone; `arityTarget` then says what to do.
 * - `arityTarget` — the argument count of the nearest arm, when the call failed
 *   on arity. Fewer than `ops.length` → the surplus operands are unexpected;
 *   more → the call is short and must be padded.
 * - `refuted` — index → the parameter type expected there, for the positions
 *   the diagnosis blames.
 *
 * **Blame is computed per ARM, never per column.** The obvious per-column rule
 * — "blame position `i` when no arm admits it" — is not the negation of the
 * selection rule, which requires ONE arm to admit EVERY position. When two arms
 * cross-satisfy a call (each rejects a different position, but every position
 * is admitted by someone) the per-column rule blames nothing, and a call that
 * no arm accepts is returned with all operands intact — reported valid, since
 * `isValid` is purely structural. That is the exact failure this feature exists
 * to catch.
 *
 * Instead: score every arity-viable arm by how many positions it refutes, keep
 * the arms that refute the fewest (the nearest misses), and blame the union of
 * THEIR refuted positions. Since no arm fits, every candidate refutes at least
 * one position, so the union is never empty and at least one error marker is
 * always emitted. Each blamed position reports the join of the parameters the
 * candidates expect there, which keeps the single-culprit diagnostics precise:
 * `Rnd([1,2,3], "x")` blames only the seed, and `Rnd("x")` still reports the
 * full `collection | number | set<real>`.
 */
export function diagnoseNoMatch(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  arms: ReadonlyArray<FunctionSignature>,
  options?: AdmissionPolicies,
  /** The same trial admission `resolveOverload` ran with (phase 2c). Each
   * arity-viable arm's refuted positions are the operands its TRIAL — full
   * validation in trial mode — actually errored on, which is
   * strictly more faithful than the old per-position filter probing. Runs
   * only on the already-failing path, so trial cost is not a concern here.
   * Without it (the trial-less cold path) the prefilter's per-position
   * verdicts are used instead. */
  trial?: ArmTrialFn
): {
  arityViable: ReadonlyArray<FunctionSignature>;
  arityTarget: number | undefined;
  refuted: ReadonlyMap<number, Type>;
} {
  const arityViable = arms.filter((a) => arityAdmits(a, ops.length));

  if (arityViable.length === 0) {
    // Failed on arity. Pick the nearest accepted count — NOT the global
    // min/max, which leaves a GAP unmarked: arms of arity 1 and 3 called with
    // 2 arguments sit inside [min, max] and would be waved through.
    let arityTarget: number | undefined;
    let best = Infinity;
    for (const arm of arms) {
      const { min, max } = arityBounds(arm);
      // The count this arm would need, clamped to its accepted range.
      const target = ops.length < min ? min : max;
      const distance = Math.abs(target - ops.length);
      // Ties prefer the SHORTER call (mark the surplus) over demanding more
      // arguments, and declaration order breaks a remaining tie.
      if (
        distance < best ||
        (distance === best && target < (arityTarget ?? 0))
      ) {
        best = distance;
        arityTarget = target;
      }
    }
    return { arityViable, arityTarget, refuted: new Map() };
  }

  // Score each arm by the positions it refutes; keep the nearest misses. As in
  // `resolveOverload`, each arm is scored on its INSTANTIATION at this call, so
  // the reported "expected" type is ground (§8 rule 1) — and an arm whose
  // instantiation failed is scored on its bound-reading, which is what names
  // the violated declared bound.
  let fewest = Infinity;
  let candidates: {
    arm: FunctionSignature;
    declared: FunctionSignature;
    solution: TypeInferenceResult | undefined;
    refutes: number[];
  }[] = [];
  for (const declared of arityViable) {
    const instantiated = instantiateArm(
      declared,
      ops,
      options,
      ce._typeResolver
    );
    const arm = instantiated.instance;
    const solution = instantiated.solution;
    let refutes: number[];
    if (trial !== undefined) {
      // The trial's verdict IS full validation's: the refuted positions are
      // the operands it errored on. `null` (the arm admits) cannot happen on
      // this path — the caller only diagnoses when no arm was selected — but
      // is mapped to "refutes nothing" defensively.
      refutes = [...(trial(declared, arm, instantiated.solution, ops) ?? [])];
    } else {
      refutes = [];
      ops.forEach((op, i) => {
        const param = paramAt(arm, i);
        if (param === undefined) return;
        if (!prefilterAdmits(ce, op, param, i, options)) refutes.push(i);
      });
    }
    if (refutes.length < fewest) {
      fewest = refutes.length;
      candidates = [{ arm, declared, solution, refutes }];
    } else if (refutes.length === fewest) {
      candidates.push({ arm, declared, solution, refutes });
    }
  }

  const refuted = new Map<number, Type>();
  for (const { arm, declared, solution, refutes } of candidates) {
    for (const i of refutes) {
      const param = displayParamAt(arm, declared, solution, i);
      if (param === undefined) continue;
      const prior = refuted.get(i);
      refuted.set(i, prior === undefined ? param : displayJoin(prior, param));
    }
  }
  return { arityViable, arityTarget: undefined, refuted };
}

/**
 * The type to infer into the operand at `index` (§4.3): the JOIN of the
 * surviving arms' parameters there.
 *
 * A call is well-typed iff the operand fits SOME viable arm, so the admissible
 * set at a position is exactly the union of those arms' parameters — no more,
 * no less. With a single viable arm this is definitionally that arm's
 * parameter, which keeps the single-signature path byte-identical.
 *
 * TRAP (§4.5): never the MEET, and never the most-specific candidate. That
 * would assume an arm was selected and over-constrain the symbol — if the
 * operand later proves to fit a different arm, the call is still legal but the
 * symbol has been narrowed past it. Inference constraints must be *weaker or
 * equal* to the truth.
 *
 * Known approximation (§4.6): computed per position independently, so the
 * result admits operand COMBINATIONS no single arm accepts. Imprecision, not
 * unsoundness — the constraint is weaker than the truth.
 */
export function joinParamAt(
  viable: ReadonlyArray<FunctionSignature>,
  index: number
): Type | undefined {
  const params: Type[] = [];
  for (const arm of viable) {
    const p = paramAt(arm, index);
    // A position no arm binds contributes nothing; a position only SOME arms
    // bind cannot be constrained at all (the others accept anything there by
    // not having a slot), so decline to infer.
    if (p === undefined) return undefined;
    // An arm whose parameter is `unknown` (an unannotated multi-clause
    // parameter, `g(0) = 0; g(n) = n^2` — the second arm is `(unknown) ->
    // number`) accepts anything at this position too, so the join is
    // unconstrained. `widen` cannot express that: it treats `unknown` as
    // "no information" and DROPS it (`widen(0, unknown)` is `0`), which
    // narrowed a bare `x` in `g(x)` to the literal type `0` and made the
    // call evaluate to `0` by selecting the `g(0)` clause.
    if (p === 'unknown') return undefined;
    params.push(p);
  }
  if (params.length === 0) return undefined;
  return params.length === 1 ? params[0] : widen(...params);
}
