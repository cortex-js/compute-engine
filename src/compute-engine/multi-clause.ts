import type {
  DeclarationOrigin,
  EffectSet,
  FunctionSignature,
  NamedElement,
  Type,
} from '../common/type/types.js';
import { lookupRecord } from './scoped-registry.js';
import {
  checkSameUnitClauseRedefinition,
  isSameStatementReRegistration,
} from './declaration-origin.js';
import {
  clauseEffectsExceededMessage,
  clauseSignatureOf as clauseSignatureOfType,
  noteSingleClauseDeclared,
  noteSingleClauseOrigin,
  sameParameterDomain,
  singleClauseDeclared,
  singleClauseOrigin,
} from './clause-identity.js';
// The canonicalization-time install marker lives in the same leaf, because the
// Epsil static checker reads it too — a clause the canonical route did not
// install is not this program's first definition of anything, and must not be
// reported as one (`src/epsil/static-diagnostics.ts`). Re-exported so the
// engine's own callers keep importing it from here.
export {
  canonInstallSkipped,
  noteCanonInstallSkipped,
} from './clause-identity.js';
import {
  isPureEffectSet,
  sameEffectSet,
  unionEffectSets,
} from '../common/type/effects.js';
import { isSubtype } from '../common/type/subtype.js';
import { provablyDisjointByTag } from '../common/type/utils.js';
import { isPolymorphicType } from '../common/type/instantiate.js';

import type {
  BoxedDefinition,
  BoxedValueDefinition,
  Expression,
  IComputeEngine,
  OperatorDefinition,
  Scope,
} from './global-types.js';

import {
  isDictionary,
  isFunction,
  isSymbol,
} from './boxed-expression/type-guards.js';
import { _BoxedOperatorDefinition } from './boxed-expression/boxed-operator-definition.js';
import { signatureMapsEveryPositionToCells } from './boxed-expression/callback-broadcast-admission.js';
import {
  BOUND_ROLE,
  HELD_ROLE,
  RAW_ROLE,
  VALUE_ROLE,
} from './library/operand-roles.js';
import {
  armAdmission,
  isMoreSpecific,
  triStateSelect,
} from './boxed-expression/overload.js';
import { beginCallVariables, callVariables } from './call-variables.js';
import {
  beginBindCall,
  endBindCall,
} from './boxed-expression/pending-values.js';
import { rewriteWithBinders } from './boxed-expression/binders.js';
import { endCallVariables } from './boxed-expression/ambient-chain.js';
import { carryLazyViewContexts } from './boxed-expression/lazy-view-context.js';
import { hasValueComponent } from './boxed-expression/value-membership.js';
import { typeToString } from '../common/type/serialize.js';
import { isLiteralParamName } from '../math-json/symbols.js';
import {
  isOperatorDef,
  isValueDef,
  rebindEscapingCurrentScope,
  updateDef,
} from './boxed-expression/utils.js';
import {
  functionLiteralDeclaredEffects,
  functionLiteralParameters,
  functionLiteralReturnType,
} from './boxed-expression/function-literal.js';
import {
  assertEffectContract,
  checkEffectContract,
  inferFunctionLiteralEffects,
} from './boxed-expression/effects-inference.js';
import {
  apply,
  exactArgumentSources,
  lookup,
  OPERATORS_WITH_POINT,
  recordsWrittenArguments,
  withVariableValues,
  type ApplyOptions,
} from './function-utils.js';
import { runWithEvaluationEffects } from './effects-registry.js';
import { copyContextStack } from './boxed-expression/evaluation-epoch.js';
import { isMintedConstructor } from './type-constructors.js';
import { isProtocolDispatcher } from './engine-protocols.js';
import { assertNotImportView } from './import-views.js';
import { assertWriteContained } from './contained-writes.js';
import {
  ascribeDeclaredParameterTypes,
  assignFn,
  assignValueAsOperatorDef,
  reconcileFunctionLiteralReturn,
  validationSignatureOf,
} from './engine-declarations.js';

/**
 * Multi-clause function definitions — the engine half of the contract in
 * `docs/TYPE-SYSTEM.md`.
 *
 * A `DefineFunction` statement ACCUMULATES clauses on a symbol's operator
 * definition; `Assign` keeps full-replace semantics everywhere (D6). The
 * definition's stored signature is the intersection of the clause
 * signatures — the standard overload-set encoding, so static validation,
 * result typing and diagnostics ride the existing overload machinery — and
 * its `evaluate` selects a clause per call with the tri-state admission
 * model (§4.4): most-specific admitted clause wins, an undecidable clause
 * that could outrank or tie the winner keeps the application INERT, and a
 * call every clause refutes is the `no-matching-clause` error value (D7).
 *
 * Modeled on `type-constructors.ts` (the minted constructor is itself an
 * overload-set operator definition with a selecting `evaluate`).
 */

export interface FunctionClause {
  /** The clause's signature: the literal's arrow (annotated or inferred),
   * effects stripped — the effect row lives on the SYMBOL (D5). */
  signature: FunctionSignature;
  /** The canonical `Function` literal (with its captured scope). */
  literal: Expression;
  /** REDEFINITION DISCIPLINE — which compilation unit and which defining
   * STATEMENT installed this clause, when it came in on the Epsil statement
   * route (`docs/TYPE-SYSTEM.md`). Present only
   * for a clause defined by an Epsil statement while a batch was live; a box-
   * route or host-API definition leaves it absent, which is what keeps those
   * routes freely replaceable. Consulted only when a later clause would
   * REPLACE this one — see `checkSameUnitClauseRedefinition`. */
  origin?: DeclarationOrigin;
  /** `true` for the clause of a **hold** function (Epsil `hold f(e) = …`,
   * or `f(hold e, n) = …` that holds only some parameters): the arguments
   * of the held parameters are bound to the parameters as WRITTEN —
   * canonical, bound in the caller's scope, unevaluated — and evaluate where
   * the body reads them (call-by-name). When every parameter is held, this
   * is the user-function spelling of an operator definition's `lazy` flag:
   * the installed definition is `lazy`. Otherwise the definition is not
   * lazy and gives the `held` role to the held operands (`heldPositions()`).
   * The selector applies the literal with `holdArguments`. A hold function
   * is SINGLE-CLAUSE — a literal-parameter clause admits on evaluated values,
   * which a held argument never has — so it always lives in clause storage
   * (never the plain `_lambdaLiteral` representation) and refuses a second
   * clause, hold or not. */
  hold?: boolean;
  /** The definition ATTRIBUTES this clause was installed with, beyond
   * `hold`: the bound-variable parameters (`bind`), the algebraic flags and
   * the doc-comment description. Kept on the clause so a same-domain
   * REDEFINITION (which replaces the clause) carries its own attributes and
   * `installClauseList` rebuilds the definition from the surviving clause. */
  attributes?: ClauseAttributes;
}

/**
 * The attributes of a function DEFINITION statement — the optional third
 * operand of `DefineFunction`, a dictionary (`["DefineFunction", "f",
 * ‹literal›, {hold: True, bind: ["i"], commutative: True, description: "…"}]`),
 * decoded. Every field is optional; an absent bag is an ordinary definition.
 *
 * - `hold` — `true`: the arguments are bound to the parameters unevaluated
 *   (`FunctionClause.hold`). A list of parameter NAMES (Epsil
 *   `f(hold e, n) = …`): only the arguments of these parameters are; each
 *   other argument is evaluated in the caller before the body runs, and is
 *   checked against the type of its parameter when the call is
 *   canonicalized and when it is evaluated, as in a function without
 *   `hold`. A list that names every parameter is `true`.
 * - `bind` — the NAMES of the parameters that are BOUND VARIABLES: `hold
 *   mySum(body, bind i, n) = Sum(body, i, 1, n)`. Each such parameter must
 *   receive a symbol; at the call the parameter is SUBSTITUTED by that symbol
 *   in the body (so `Sum` re-canonicalizes with the caller's symbol as its
 *   index), and the installed definition is a BINDER (the `bound` role at
 *   each such position), so the call node declares the symbol in its own
 *   scope exactly as `Sum` does. Requires `hold`: `true`, or a list of at
 *   least one name. A `bind` parameter is not evaluated, whether or not the
 *   list names it.
 * - `commutative` / `associative` / `idempotent` / `involution` — the
 *   algebraic flags of an operator definition, applied by the engine when a
 *   CALL is canonicalized (operand sorting, flattening, `f(f(x))` folds). An
 *   associative user function is binary; a flattened n-ary call is folded
 *   left by the clause selector. Incompatible with `hold` (the engine's
 *   `lazy` flag is).
 * - `description` — the doc comment (a `///` line comment or a `/**` block
 *   comment) written before the definition, surfaced as the definition's
 *   `description` (`About`, editor hovers).
 */
export type ClauseAttributes = {
  hold?: boolean | readonly string[];
  bind?: readonly string[];
  commutative?: boolean;
  associative?: boolean;
  idempotent?: boolean;
  involution?: boolean;
  description?: string;
};

const ALGEBRAIC_FLAGS = [
  'commutative',
  'associative',
  'idempotent',
  'involution',
] as const;

/** Whether the attributes hold some arguments: `hold: true`, or a list of
 * held parameters that is not empty. */
function holdsSomeArgument(attrs: ClauseAttributes): boolean {
  return (
    attrs.hold === true || (Array.isArray(attrs.hold) && attrs.hold.length > 0)
  );
}

/** Which arguments a definition holds: `true` for every one, `false` for
 * none, or one flag per parameter (`ApplyOptions.holdArguments`). */
type HeldArguments = boolean | readonly boolean[];

/**
 * Whether each parameter of `literal` is held under `attrs`, in parameter
 * order, or `true` when every parameter is: `hold: true`, or a list of held
 * parameters (`ClauseAttributes.hold`) that names each parameter that is not
 * a `bind` parameter. A `bind` parameter is held. `false` when no parameter
 * is held.
 */
function heldPositions(
  literal: Expression,
  attrs: ClauseAttributes
): HeldArguments {
  if (attrs.hold === true) return true;
  if (!Array.isArray(attrs.hold) || attrs.hold.length === 0) return false;
  const named = new Set<string>([...attrs.hold, ...(attrs.bind ?? [])]);
  const flags = functionLiteralParameters(literal).map((p) =>
    named.has(p.name)
  );
  return flags.every((x) => x) ? true : flags;
}

/** `sig` with the slot of each held parameter typed `any`. `held` has one
 * flag per parameter; the flag after the fixed parameters is the one of a
 * rest parameter, the variadic slot. */
function relaxHeldSlots(sig: Type, held: readonly boolean[]): Type {
  if (typeof sig !== 'object' || sig.kind !== 'signature') return sig;
  const args = sig.args ?? [];
  const optArgs = sig.optArgs ?? [];
  const relax = (a: NamedElement, i: number): NamedElement =>
    held[i] === true ? { ...a, type: 'any' } : a;
  return {
    ...sig,
    ...(sig.args !== undefined ? { args: args.map(relax) } : {}),
    ...(sig.optArgs !== undefined
      ? { optArgs: optArgs.map((a, i) => relax(a, args.length + i)) }
      : {}),
    ...(sig.variadicArg !== undefined &&
    held[args.length + optArgs.length] === true
      ? { variadicArg: { ...sig.variadicArg, type: 'any' } }
      : {}),
  };
}

/** True when the bag carries anything that only CLAUSE STORAGE can install:
 * `hold`, `bind`, or an algebraic flag. A bare `description` does not — the
 * plain single-clause representation takes it as a field. */
function needsClauseStorage(attrs: ClauseAttributes): boolean {
  return (
    holdsSomeArgument(attrs) ||
    (attrs.bind !== undefined && attrs.bind.length > 0) ||
    ALGEBRAIC_FLAGS.some((f) => attrs[f] === true)
  );
}

/** Symbol-level effect-row state (D5): `explicit` is the author-established
 * row, or `undefined` while unestablished (row = join of the clauses'
 * inferred effects). */
interface EffectRowState {
  explicit: EffectSet | undefined;
}

interface MultiClauseState {
  clauses: FunctionClause[];
  effectRow: EffectRowState;
  /** The symbol's author-DECLARED signature, when the clause set accumulates
   * onto a name that was declared before it was defined (§4.3a). The
   * declaration is authoritative: every clause is checked as an ARM of it and
   * it stays the definition's signature instead of the clause intersection —
   * so a recursive clause body types its self-call against the declaration
   * (the whole point of declare-then-define). */
  declared: FunctionSignature | undefined;
}

/** Marker on the INNER operator definition object (same pattern as
 * `_mintedTypeConstructor`): `updateDef()` replaces the inner definition
 * wholesale, so an `Assign` over the symbol drops the marker and the
 * clause list with it — full-replace falls out for free. */
const MULTI_CLAUSE = '_multiClauseFunction';

interface MultiClauseMarker {
  [MULTI_CLAUSE]?: MultiClauseState;
}

/** The clause state of a definition, when it is a multi-clause function WE
 * installed. */
export function multiClauseState(
  def: BoxedDefinition | undefined
): MultiClauseState | undefined {
  if (def === undefined || !isOperatorDef(def)) return undefined;
  return (def.operator as unknown as MultiClauseMarker)[MULTI_CLAUSE];
}

export class ClauseDefinitionError extends Error {
  constructor(
    readonly code:
      | 'invalid-clause-definition'
      | 'incompatible-clause-effects'
      | 'generic-clause-unsupported'
      // A `hold` definition (Epsil `hold f(e) = …`) is single-clause; a
      // second clause — hold or ordinary — at a DIFFERENT parameter domain
      // is refused (same domain is a redefinition and replaces).
      | 'hold-single-clause'
      // A `hold` definition where the mechanism has no meaning: a declared
      // type's constructor (applied to values), or a GENERIC literal (a
      // generic definition installs through the plain single-clause path,
      // which a hold definition cannot take — see the `!hold` gate on the
      // single-clause shortcut in `defineFunctionClause`).
      | 'hold-unsupported'
      // A `hold` definition with a value-typed (literal) parameter — `hold
      // f(0) = …` — which would select the clause by an argument's VALUE that
      // a hold function never has. The parser diagnoses the Epsil spelling
      // (`hold-literal-parameter`); this is the same rule on the MathJSON /
      // host route, where the attribute is written directly.
      | 'hold-literal-parameter'
      // A `bind` parameter naming a parameter the literal does not have; an
      // algebraic flag on a `hold` definition (the engine's `lazy` flag is
      // incompatible with them), on a constructor or a generic function, or
      // with the wrong arity; clauses disagreeing on their flags.
      | 'invalid-definition-attribute'
      // A `bind` parameter on a definition that is not `hold` — the same
      // rule the Epsil parser reports under this code, so the MathJSON route
      // and the statement route agree.
      | 'bind-requires-hold',
    message: string
  ) {
    super(message);
    this.name = 'ClauseDefinitionError';
  }
}

//
// ─── Clause derivation ────────────────────────────────────────────────────
//

/** The clause signature of a canonical `Function` literal: its arrow with
 * the effects specifier removed (D5 — effects are symbol-level). The rule
 * itself lives in `clause-identity.ts`, shared with the Epsil static checker. */
function clauseSignatureOf(literal: Expression): FunctionSignature {
  return clauseSignatureOfType(literal.type.type);
}

/** True when the effects of the body of `literal`, a clause of `id`, are
 * provably not in `row`. A call to `id` itself adds nothing. */
function clauseExceedsRow(
  ce: IComputeEngine,
  id: string,
  literal: Expression,
  row: EffectSet
): boolean {
  const terms = {
    stated: true,
    declared: row,
    scopeDefault: false,
    selfName: id,
  };
  return checkEffectContract(ce, literal, terms).refusal !== undefined;
}

/** Refuse `literal`, a clause of `id`, when it breaks the effects that the
 * declaration of `id` states: `stated`, the effects of the clause's own
 * specifier, and the effects of its body must be in `declared`. A body that
 * is within `declared` but exceeds `stated` breaks the clause's own
 * specifier.
 *
 * For `declared`, a call of `id` in the body adds nothing. For `stated`, it has
 * the declared effects, because it can select another clause. */
function assertClauseWithinDeclaredEffects(
  ce: IComputeEngine,
  id: string,
  literal: Expression,
  stated: EffectSet | undefined,
  declared: EffectSet
): void {
  assertEffectContract(ce, id, literal, {
    stated: true,
    declared,
    scopeDefault: false,
    selfName: id,
  });
  if (stated === undefined) return;
  const own = checkEffectContract(ce, literal, {
    stated: false,
    scopeDefault: false,
  });
  if (own.refusal !== undefined)
    throw new ClauseDefinitionError(
      'incompatible-clause-effects',
      clauseEffectsExceededMessage(id)
    );
}

//
// ─── Declare-then-define (§4.3a) ──────────────────────────────────────────
//

/**
 * The author-declared signature governing `id`, or `undefined` when the
 * binding carries none.
 *
 * "Declared" means the AUTHOR wrote the signature for the SYMBOL — the string
 * form `ce.declare(f, "(…) -> …")` (value slot) or the object form
 * `ce.declare(f, { signature: … })` (operator slot), with nothing defined
 * under it yet or with a function literal installed under it. A signature
 * DERIVED from an installed definition is NOT a declaration: an annotated
 * literal flips `inferredSignature` off (`assignValueAsOperatorDef`), and
 * without the `_derivedSignature` test a clause-1 install would look declared
 * and its own domain would refuse every later clause. Once a clause SET exists
 * the declaration travels on its state instead.
 *
 * Only a PLAIN signature counts: an intersection is either our own clause
 * encoding or an overload declaration, neither of which is an arm contract
 * in v1.
 */
export function declaredSignatureOf(
  def: BoxedDefinition | undefined
): FunctionSignature | undefined {
  if (def === undefined) return undefined;
  const state = multiClauseState(def);
  if (state !== undefined) return state.declared;
  // A LONE clause installed under a declaration keeps the plain single-function
  // representation (§4.2), so there is no clause state to carry `declared` —
  // the side-channel below remembers it. Without this the declaration became
  // invisible the moment clause 1 installed: clause 2 was neither ascribed nor
  // arm-checked, and `let f: (integer) -> integer` / `f(n) = 1` / `f(m) = 2`
  // built the nonsense intersection
  // `((n: integer) -> integer) & ((unknown) -> number)` instead of reporting
  // the redefinition. Same problem, and the same fix, as SINGLE_CLAUSE_ORIGIN.
  const remembered = singleClauseDeclared(def);
  if (remembered !== undefined) return remembered;
  // A function literal installed under a signature declared on the NAME
  // (`ce.declare(f, { signature, evaluate: literal })`, or
  // `ce.declare(f, "(…) -> …")` then `ce.assign(f, literal)`) is still
  // governed by that declaration: the host stated a contract, and a clause
  // outside it is refused exactly as after an Epsil `let f: (…) -> …`
  // (user decision 2026-10-18). Before, a definition that held a body never
  // counted as declared, so `function h(x: string) -> string { x }` after
  // `ce.declare('h', { signature: '(integer) -> integer', evaluate: … })`
  // added a second clause instead of being refused.
  //
  // Not a declaration: a signature DERIVED from an annotated literal at
  // assign time (`_derivedSignature`), which is a record of that literal, and
  // an opaque host operator with a native handler (no function literal).
  // When the declaration has `unknown` placeholder slots, the contract is the
  // declaration as written (`_signatureSkeleton`), not the signature refined
  // from the installed literal.
  let t: Type | undefined;
  if (isValueDef(def)) {
    if (def.value.inferredType) return undefined;
    const v = def.value.value;
    if (v === undefined) t = def.value.type.type;
    // The type of a constant is fixed from its value, not declared; a
    // constant is refused as such by `defineFunctionClause()`.
    else if (def.value.isConstant) return undefined;
    else if (isFunction(v, 'Function'))
      t = def.value._signatureSkeleton ?? def.value.type.type;
    else return undefined;
  } else if (isOperatorDef(def)) {
    if (def.operator.inferredSignature) return undefined;
    if (def.operator.evaluate === undefined) t = def.operator.signature.type;
    else if (
      !def.operator._derivedSignature &&
      (def.operator as { _lambdaLiteral?: Expression })._lambdaLiteral !==
        undefined
    ) {
      t = def.operator._signatureSkeleton ?? def.operator.signature.type;
      // With no declared effects, the effects on the signature are those of the
      // walk of the literal, or of a `pure` or `drawsRandom` flag. They
      // describe that literal, and do not bound the effects of the clauses.
      if (
        !def.operator.effectsDeclared &&
        typeof t === 'object' &&
        t.kind === 'signature' &&
        t.effects !== undefined
      ) {
        const { effects: _inferred, ...bare } = t;
        t = bare;
      }
    } else return undefined;
  }
  if (typeof t !== 'object' || t.kind !== 'signature') return undefined;
  // G2 (generic-function-literals design §2.6, rule 4): a `typeParams`-carrying
  // declaration is NOT an arm contract clause storage can check — every
  // `assertClauseFitsDeclared` comparison below would read the OPEN pattern
  // `T` as a ground type. Reporting "no declaration" hands the single-clause
  // case to `ce.assign`, which installs it through the generic boundary
  // (§2.4); a SECOND clause is refused outright by the G2 gate in
  // `defineFunctionClause`, so no polytype ever reaches clause storage.
  if (isPolymorphicType(t)) return undefined;
  return t;
}

/** True when a canonical `Function` literal states its own `where` clause
 * (the E1/E2/E4 spellings) — i.e. the incoming clause is GENERIC. */
export function isGenericClauseLiteral(literal: Expression): boolean {
  return isPolymorphicType(literal.type.type);
}

/** True when a clause carries a value-pattern (literal) parameter — a
 * parameter wearing the generated `literalParam_` name. Read from the NAME,
 * not from the annotation: erasure (§2.3) drops a quantified position's own
 * annotation, so by the time the clause arrives here the value type may be
 * gone while the generated name remains. */
function hasLiteralPatternParam(literal: Expression): boolean {
  return functionLiteralParameters(literal).some((p) =>
    isLiteralParamName(p.name)
  );
}

/** True when a clause has a VALUE-typed parameter — one whose declared type
 * has a value component (a literal type such as `0`, or a bounded numeric),
 * so admission depends on the argument's VALUE. Read from the TYPE, not the
 * name: on the MathJSON / host route a value-typed parameter is written as an
 * ordinary annotated one (`["Typed", "z", {str: "0"}]`) and carries no
 * generated `literalParam_` name. */
function hasValueParam(literal: Expression): boolean {
  return (
    clauseSignatureOf(literal).args?.some((a) => hasValueComponent(a.type)) ??
    false
  );
}

/**
 * REDEFINITION DISCIPLINE — the origin stamp of a SINGLE-clause definition,
 * which does not live in clause storage.
 *
 * §4.2 keeps a lone clause in the ordinary single-function representation
 * (`ce.assign`), so its stamp has nowhere to ride: `FunctionClause.origin`
 * only exists once a clause LIST does. Without this side-channel the very
 * shape the ruling targets — one function defined twice in one program,
 * `g(n) = 1` then `g(n) = 2` — would be invisible, because the second
 * definition reconstructs the first through {@link convertToClauseState},
 * which rebuilds the clause from the installed literal and would hand back a
 * clause with no origin to compare against.
 *
 * Weakly keyed on the definition RECORD, like {@link CANON_INSTALL_SKIPPED}:
 * it is mutated in place across installs and dies with its scope.
 */

/**
 * True when installing a clause onto `def` would produce a GENERIC target —
 * either because it already holds a generic function, or because it DECLARES
 * a polytype that a plain definition installs through (§2.4), which leaves
 * the target generic just the same.
 *
 * The distinction matters to a caller that must not install the same clause
 * twice: rule G2 refuses any clause onto a generic target, so an install that
 * makes the target generic cannot be repeated.
 * {@link holdsGenericDefinition} alone does not answer this — a bare
 * declaration has neither a value nor an evaluate handler, so it reads as
 * non-generic right up until the install that makes it generic.
 */
export function isGenericTarget(def: BoxedDefinition | undefined): boolean {
  if (def === undefined) return false;
  if (holdsGenericDefinition(def)) return true;
  if (isValueDef(def)) return isPolymorphicType(def.value.type.type);
  if (isOperatorDef(def)) return isPolymorphicType(def.operator.signature.type);
  return false;
}

export function holdsGenericDefinition(
  def: BoxedDefinition | undefined
): boolean {
  if (def === undefined) return false;
  const state = multiClauseState(def);
  if (state !== undefined)
    return state.clauses.some((c) => isPolymorphicType(c.signature));
  if (isValueDef(def))
    return (
      def.value.value !== undefined && isPolymorphicType(def.value.type.type)
    );
  if (isOperatorDef(def))
    return (
      def.operator.evaluate !== undefined &&
      isPolymorphicType(def.operator.signature.type)
    );
  return false;
}

/** True when `def` already holds a function BODY — clause state, a stored
 * value, or an evaluate handler. An incoming clause onto such a binding is
 * clause 2 (or a replacement of clause 1), i.e. multi-clause territory. */
export function holdsDefinition(def: BoxedDefinition | undefined): boolean {
  if (def === undefined) return false;
  if (multiClauseState(def) !== undefined) return true;
  if (isValueDef(def)) return def.value.value !== undefined;
  if (isOperatorDef(def)) return def.operator.evaluate !== undefined;
  return false;
}

/** The declared type of positional parameter `i` (required, then optional,
 * then variadic); `undefined` when the signature takes no such parameter. */
function declaredParamAt(sig: FunctionSignature, i: number): Type | undefined {
  const nArgs = sig.args?.length ?? 0;
  if (i < nArgs) return sig.args![i].type;
  const nOpt = sig.optArgs?.length ?? 0;
  if (i < nArgs + nOpt) return sig.optArgs![i - nArgs].type;
  return sig.variadicArg?.type;
}

/**
 * Check one clause against the symbol's declared signature — ARM-shaped, not
 * function-subtype.
 *
 * A clause is a NARROWED arm of the declaration (`(0, complex) -> complex`
 * under `(number, complex) -> complex`): it accepts a SUBSET of the declared
 * domain, which is precisely what makes it a clause. Function subtyping is
 * contravariant in the parameters, so checking a clause that way can never
 * pass — the clause SET, not any single clause, implements the declaration.
 * So: each parameter type must be a subtype of the declared type at that
 * position, and the result a subtype of the declared result.
 *
 * An UNANNOTATED parameter is the exception. It infers `unknown` — the top
 * type, a subtype of nothing — so the positional test would reject every clause
 * that leaves a parameter bare, and `let f: (integer) -> integer` followed by
 * `f(n) = 1` failed as "parameter 1 of type "unknown" is outside the declared
 * "integer"". A bare parameter states no narrowing at all, so the arm it
 * describes is the DECLARED parameter itself: it is accepted here and the
 * declaration governs the call, exactly as it already did on the single-function
 * route (`ce.declare('h', '(integer) -> integer')` followed by
 * `ce.assign('h', n ↦ 1)` has always been accepted, so refusing the same shape
 * on the clause route was a route inconsistency rather than a rule).
 *
 * This does NOT stamp the declared type onto the clause — the reason
 * `ascribeDeclaredParameterTypes` (`engine-declarations.ts`) documents for
 * staying off this route. Stamping would re-canonicalize the body against a
 * narrower parameter and, applied generally, would make this very check
 * vacuous. Only the check is relaxed, and only where the author narrowed
 * nothing: an ANNOTATED parameter, including one annotated `0` or `string`, is
 * still checked positionally, so every narrowing clause is verified as before.
 */
function assertClauseFitsDeclared(
  id: string,
  clause: FunctionSignature,
  declared: FunctionSignature,
  bareParams: readonly boolean[]
): void {
  const reject = (why: string): never => {
    throw new ClauseDefinitionError(
      'invalid-clause-definition',
      `The clause \`${typeToString(clause)}\` is not an arm of the declared type \`${typeToString(declared)}\` of \`${id}\`: ${why}`
    );
  };

  const params = clause.args ?? [];
  if ((clause.optArgs?.length ?? 0) > 0)
    reject('the clause does not cover the declared parameters');
  if (clause.variadicArg !== undefined) {
    // The clause's variadic tail is its REST parameter (`f(a, ...rest) = …`).
    // It covers a declaration that is variadic too, and only when the two
    // agree on the MINIMUM call arity — both then accept "N arguments or
    // more" for the same N. This mirrors the arity reconciliation of the
    // single-function route (`assertFunctionLiteralArity`,
    // `engine-declarations.ts`).
    if (
      declared.variadicArg === undefined ||
      params.length + (clause.variadicMin ?? 0) !==
        (declared.args?.length ?? 0) + (declared.variadicMin ?? 0)
    )
      reject('the clause does not cover the declared parameters');
  } else if (params.length < (declared.args?.length ?? 0))
    reject('the clause does not cover the declared parameters');

  for (let i = 0; i < params.length; i++) {
    const d = declaredParamAt(declared, i);
    if (d === undefined)
      reject(`the declaration takes no parameter at position ${i + 1}`);
    // A BARE parameter narrows nothing, so its arm IS the declared parameter.
    // Keyed on what the author WROTE, not on the resulting type: the ascription
    // stamps most bare parameters to the declared type, but not all of them (a
    // declared type mentioning a quantified variable, or `unknown`/`any`, is
    // deliberately left alone), so those still arrive as `unknown` and must
    // pass. An author-written `x: unknown` is a bare parameter too: the
    // canonical literal does not keep that annotation
    // (`canonicalFunctionLiteralArguments()`, `function-utils.ts`).
    else if (bareParams[i] === true) continue;
    else if (!isSubtype(params[i].type, d))
      reject(
        `parameter ${i + 1} of type \`${typeToString(params[i].type)}\` is outside the declared \`${typeToString(d)}\``
      );
  }

  if (!isSubtype(clause.result, declared.result))
    reject(
      `the result type \`${typeToString(clause.result)}\` is not a subtype of the declared \`${typeToString(declared.result)}\``
    );
}

//
// ─── Accumulation (§4.3) ──────────────────────────────────────────────────
//

/**
 * Accumulate one clause onto `id` in the current scope. The caller
 * (`DefineFunction`'s handlers) has already shape-checked `literal` as a
 * canonical `Function` literal — NEVER pass anything lifted through
 * `canonicalFunctionLiteral`'s shorthand path (a bare `5` lifts to a
 * constant lambda and would silently become a clause).
 *
 * Throws `ClauseDefinitionError` on rejection; the operator route converts
 * it to an `Error` value, the host route lets it propagate.
 */
export function defineFunctionClause(
  ce: IComputeEngine,
  id: string,
  literal: Expression,
  origin?: DeclarationOrigin,
  attributes: ClauseAttributes = {}
): void {
  // Whether some argument is held: every one (`hold: true`) or the
  // arguments of the parameters a list names.
  const hold = holdsSomeArgument(attributes);
  const bind = attributes.bind ?? [];
  const algebraic = ALGEBRAIC_FLAGS.filter((f) => attributes[f] === true);
  if (!isFunction(literal, 'Function') || !literal.isCanonical)
    throw new ClauseDefinitionError(
      'invalid-clause-definition',
      `The definition of \`${id}\` is not a function literal`
    );

  const scope = ce.context.lexicalScope;
  // A clause for an imported name is a write through the view.
  assertNotImportView(id, scope);
  assertWriteContained(ce, id, scope);

  // Constructor precedence (spec §4.7): a NOMINAL type declaration owns the
  // name engine-wide (types are registry-level, not scoped) — the
  // CONSTRUCTOR interpretation wins, and v1 has no constructor clauses.
  // Delegate to assignment: its constructor-function recognition installs
  // the smart constructor (nominal-types v2); re-defining it replaces the
  // constructor, the notebook re-run semantics that implementation pins. An
  // ALIAS's same-name function is an ordinary function (nominal spec §4.5),
  // so it falls through to normal clause accumulation below.
  const sameScopeType = lookupRecord(ce._typeRegistry, id, ce);
  if (sameScopeType?.def !== undefined && sameScopeType.alias !== true) {
    // A constructor is applied to VALUES (its arguments become the fields of
    // the instance), so it has no held form.
    if (hold)
      throw new ClauseDefinitionError(
        'hold-unsupported',
        `\`${id}\` is the constructor of a declared type; a type's constructor cannot be a hold function`
      );
    if (algebraic.length > 0)
      throw new ClauseDefinitionError(
        'invalid-definition-attribute',
        `\`${id}\` is the constructor of a declared type; a type's constructor cannot carry an algebraic attribute`
      );
    ce.assign(id, literal);
    return;
  }

  // Resolve the existing binding. A builtin (system-scope) definition is
  // SHADOWED in the current scope, never accumulated onto (same rule as
  // assignment).
  let existing = lookupInScope(ce, id);
  const systemScope = ce.contextStack[0]?.lexicalScope;
  const isBuiltin =
    existing !== undefined &&
    systemScope !== undefined &&
    systemScope.bindings.get(id) === existing &&
    scope !== systemScope;
  if (isBuiltin) existing = undefined;

  // A protocol DISPATCHER is shadowed the same way (protocols design P13,
  // Appendix A name-resolution step 1: "a lexically visible user definition of
  // the name shadows all protocol members"). Without this the dispatcher —
  // an operator definition with a native handler — would be read as an opaque
  // builtin below and REJECT the user's definition instead of replacing it.
  // The qualified form (`Comparable.compare(…)`) keeps reaching the protocol.
  //
  // Same-scope vs INHERITED, exactly as for a builtin: a dispatcher bound in
  // THIS scope is ours to replace (the top-level case), but one inherited from
  // an outer scope must be SHADOWED — and `ce.assign`, which the single-clause
  // path below delegates to, resolves the name through the whole scope chain
  // and mutates the definition it finds IN PLACE. A `function compare(…)`
  // inside a block would therefore replace the global dispatcher permanently,
  // the replacement outliving the block. `installClauseList` already declares
  // into the current scope when `existing` is undefined; only the single-clause
  // shortcut needs the flag.
  const shadowsDispatcher =
    isProtocolDispatcher(existing) && scope.bindings.get(id) !== existing;
  if (isProtocolDispatcher(existing)) existing = undefined;

  if (existing !== undefined && isMintedConstructor(existing)) {
    // A same-scope ALIAS's minted identity constructor is a placeholder:
    // the first clause replaces it (the single-clause `ce.assign` below
    // takes assignment's alias branch). Any OTHER minted constructor — an
    // outer scope's, or a nominal type's reached without the §4.7
    // delegation — cannot hold clauses.
    if (sameScopeType?.alias === true) existing = undefined;
    else
      throw new ClauseDefinitionError(
        'invalid-clause-definition',
        `\`${id}\` is the constructor of a declared type; a type's constructor cannot be defined by clauses`
      );
  }

  // G2 (generic-function-literals design §2.6, RULED — reject). Generic
  // clauses in a clause SET are out of scope for this milestone, in BOTH
  // directions, and the gate runs BEFORE any signature-assembly diagnostic so
  // the rejection names the real problem. A plain single-clause generic
  // definition is NOT rejected here: it falls through to the §4.2
  // single-clause rule below, which delegates to `ce.assign` and installs
  // through the generic declaration boundary (§2.4).
  //
  // Rule 1 — clause slot + literal parameter(s) (`function f<T>(0) { … }`) — is
  // refused at the FIRST definition, so it is deliberately NOT gated on
  // `existing`: value-clause machinery is multi-clause territory whether or not
  // anything is bound yet. Without it the §4.2 single-clause shortcut below
  // hands the literal to `ce.assign` unchecked, and erasure has already dropped
  // the value annotation at a quantified marker position — the value guard
  // would silently vanish.
  // A hold definition is refused where hold has no meaning or no
  // implementation: a value-typed (literal) parameter admits on an evaluated
  // VALUE, which a hold function never has; and a generic literal installs
  // only through the plain single-clause path (the G2 rule below), which a
  // hold definition cannot take (see the `!hold` gate on that shortcut).
  if (hold && (hasLiteralPatternParam(literal) || hasValueParam(literal)))
    throw new ClauseDefinitionError(
      'hold-literal-parameter',
      `\`${id}\` is a hold function; a hold function cannot have a literal parameter (it never evaluates its arguments)`
    );
  if (hold && isGenericClauseLiteral(literal))
    throw new ClauseDefinitionError(
      'hold-unsupported',
      `\`${id}\` is a generic function; a generic function cannot be a hold function`
    );

  // Attribute consistency (see `ClauseAttributes`).
  const paramNames = functionLiteralParameters(literal).map((p) => p.name);
  if (bind.length > 0 && !hold)
    throw new ClauseDefinitionError(
      'bind-requires-hold',
      `\`${id}\` has a bound-variable (bind) parameter, so it must be a hold function`
    );
  for (const b of bind)
    if (!paramNames.includes(b))
      throw new ClauseDefinitionError(
        'invalid-definition-attribute',
        `\`${id}\` has no parameter named \`${b}\` to bind`
      );
  if (Array.isArray(attributes.hold))
    for (const h of attributes.hold)
      if (!paramNames.includes(h))
        throw new ClauseDefinitionError(
          'invalid-definition-attribute',
          `\`${id}\` has no parameter named \`${h}\` to hold`
        );
  // A definition that holds only some parameters does not map over a list
  // argument: its calls take every argument whole. So an ordinary parameter
  // of it cannot be declared `broadcastable<T>`, which promises the map.
  if (Array.isArray(attributes.hold) && attributes.hold.length > 0)
    for (const p of functionLiteralParameters(literal)) {
      const t = p.type;
      if (
        typeof t === 'object' &&
        t.kind === 'broadcastable' &&
        !attributes.hold.includes(p.name) &&
        !bind.includes(p.name)
      )
        throw new ClauseDefinitionError(
          'hold-unsupported',
          `\`${id}\` has a held parameter, so its parameter \`${p.name}\` cannot be broadcastable: the arguments of a function with a held parameter are not mapped`
        );
    }
  if (algebraic.length > 0 && hold)
    throw new ClauseDefinitionError(
      'invalid-definition-attribute',
      `\`${id}\` cannot be both a hold function and ${algebraic.join('/')}: a hold function's arguments are not evaluated, so its calls are not reordered or flattened`
    );
  if (algebraic.length > 0 && isGenericClauseLiteral(literal))
    throw new ClauseDefinitionError(
      'invalid-definition-attribute',
      `\`${id}\` is a generic function; a generic function cannot carry an algebraic attribute`
    );
  if (
    (attributes.associative === true || attributes.commutative === true) &&
    paramNames.length < 2
  )
    throw new ClauseDefinitionError(
      'invalid-definition-attribute',
      `\`${id}\` is ${attributes.associative ? 'associative' : 'commutative'} but takes fewer than two parameters`
    );
  if (attributes.associative === true && paramNames.length !== 2)
    throw new ClauseDefinitionError(
      'invalid-definition-attribute',
      `\`${id}\` is associative, so it must be binary (a call with more arguments is folded pairwise)`
    );
  if (
    (attributes.idempotent === true || attributes.involution === true) &&
    paramNames.length !== 1
  )
    throw new ClauseDefinitionError(
      'invalid-definition-attribute',
      `\`${id}\` is ${attributes.idempotent ? 'idempotent' : 'an involution'}, so it must take exactly one parameter`
    );

  if (isGenericClauseLiteral(literal) && hasLiteralPatternParam(literal))
    throw new ClauseDefinitionError(
      'generic-clause-unsupported',
      `\`${id}\` cannot combine a generic clause with a literal parameter; generic functions are single-clause`
    );
  if (holdsGenericDefinition(existing))
    throw new ClauseDefinitionError(
      'generic-clause-unsupported',
      `\`${id}\` is defined by a generic function; it cannot be extended with clauses`
    );
  if (isGenericClauseLiteral(literal) && holdsDefinition(existing))
    throw new ClauseDefinitionError(
      'generic-clause-unsupported',
      `A generic clause cannot be added to \`${id}\`, which is already defined; generic functions are single-clause`
    );

  // §4.3a — declare-then-define (the prescribed shape for a recursive
  // definition). When `id` carries an author-declared signature, it is
  // authoritative: ascribe its result onto an unannotated clause body (the
  // same reconciliation `ce.assign` performs for a plain definition), then
  // check the clause as an ARM of it.
  const declared = declaredSignatureOf(existing);
  // Which parameter positions the author left BARE, captured BEFORE the
  // ascription below stamps them — afterwards a stamped parameter is
  // indistinguishable from one the author annotated. `assertClauseFitsDeclared`
  // needs the distinction: a bare parameter narrows nothing and its arm is the
  // declared parameter, but an annotated parameter is a stated arm and must
  // still be checked against the declared domain. A parameter annotated
  // `unknown` arrives bare: canonicalization removes that annotation, because
  // `unknown` is the type of a parameter with no declaration.
  const bareParams = isFunction(literal, 'Function')
    ? literal.ops.slice(1).map((p) => !isFunction(p, 'Typed'))
    : [];
  if (declared !== undefined) {
    // PARAMETERS first, then the result. A bare parameter otherwise types as
    // `unknown` inside the body, and everything computed from it widens: under
    // `let fact: (integer) -> integer`, `fact(n) = n * fact(n - 1)` read `n - 1`
    // as `number` and the self-call then violated the declaration it was
    // written against. Only BARE parameters are stamped — an annotated one is
    // the author's narrowing and is left alone, so `assertClauseFitsDeclared`
    // below still checks every clause that narrows.
    //
    // Ordering is load-bearing: the result reconciliation reads the body's
    // INFERRED result, so the body has to have been canonicalized against the
    // declared parameter types before it runs, or it reconciles against a
    // result derived from `unknown` parameters.
    literal = ascribeDeclaredParameterTypes(ce, literal, declared, {
      includeScalar: true,
    });
    literal = reconcileFunctionLiteralReturn(ce, literal, declared, id);
  }

  const incoming: FunctionClause = {
    signature: clauseSignatureOf(literal),
    literal,
    ...(origin !== undefined ? { origin } : {}),
    ...(hold ? { hold: true } : {}),
    ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
  };
  if (declared !== undefined)
    assertClauseFitsDeclared(id, incoming.signature, declared, bareParams);

  const incomingExplicit = functionLiteralDeclaredEffects(literal);

  // A constant is not redefinable, whatever it holds: a `const` bound to a
  // function literal would otherwise be converted into clause state below
  // and silently replaced (`const k = (n) => n` then `k(x) = x * 2`), while
  // the assignment routes refuse the same constant. A builtin was already
  // set aside above (`isBuiltin`): a clause on a system-scope name shadows
  // it in the current scope and is never a redefinition of it.
  if (
    existing !== undefined &&
    isValueDef(existing) &&
    existing.value.isConstant
  )
    throw new ClauseDefinitionError(
      'invalid-clause-definition',
      `\`${id}\` is a constant; it cannot be redefined`
    );

  // Existing clause state, or the conversion of a pre-existing single
  // user-function definition into its 1-clause equivalent.
  const state = multiClauseState(existing) ?? convertToClauseState(existing);

  if (state === undefined && existing !== undefined && !isBuiltin) {
    // The name is bound to something that cannot hold clauses (an opaque
    // host operator with a native handler, or a non-function value).
    if (
      isOperatorDef(existing) &&
      existing.operator.evaluate !== undefined &&
      (existing.operator as { _lambdaLiteral?: Expression })._lambdaLiteral ===
        undefined
    )
      throw new ClauseDefinitionError(
        'invalid-clause-definition',
        `\`${id}\` is an opaque function (native handler); it cannot be extended with clauses`
      );
    if (isValueDef(existing) && existing.value.value !== undefined)
      throw new ClauseDefinitionError(
        'invalid-clause-definition',
        `\`${id}\` already holds a non-function value; assign to replace it`
      );
  }

  // ── Build the PROSPECTIVE state (never mutate the installed state:
  // `multiClauseState` returns the LIVE marker object, and any check below
  // may still throw — a rejected clause must leave the installed definition
  // byte-identical, or a phantom effect row poisons every later
  // accumulation). Committed only by `installClauseList` at the end. ──
  const clauses = [...(state?.clauses ?? [])];
  const effectRow: EffectRowState = { explicit: state?.effectRow.explicit };

  // Replace (same parameter domain, position preserved) or append.
  //
  // REDEFINITION DISCIPLINE (user ruling 2026-08-14): a REPLACEMENT is refused
  // when the clause it would overwrite was defined by a different statement of
  // the SAME compilation unit. That is precisely the silent, value-changing
  // overwrite the ruling targets; an APPEND — a clause at a distinct parameter
  // list — is the multi-clause idiom and passes untouched. Across units the
  // replacement stands (the notebook re-run gesture), and both routes with no
  // origin stamp (box route, host API) are exempt.
  //
  // Checked BEFORE the prospective state is mutated, so a refused clause
  // leaves the installed definition byte-identical — the same discipline the
  // effect-row checks below observe.
  const at = clauses.findIndex(
    (c) =>
      (c.origin !== undefined &&
        origin !== undefined &&
        isSameStatementReRegistration(c.origin, origin)) ||
      sameParameterDomain(c.signature, incoming.signature)
  );
  if (at >= 0) {
    checkSameUnitClauseRedefinition(id, clauses[at].origin, origin);
    clauses[at] = incoming;
  } else clauses.push(incoming);

  // A hold function is single-clause (see `FunctionClause.hold`): a hold
  // clause cannot join an existing clause set, and an ordinary clause cannot
  // join a hold definition. Replacing the lone clause in place — the same
  // parameter domain — is a redefinition and passes, in either direction.
  if (clauses.length > 1 && clauses.some((c) => c.hold === true))
    throw new ClauseDefinitionError(
      'hold-single-clause',
      `A hold function is single-clause: \`${id}\` cannot combine a hold definition with another clause`
    );
  // The algebraic flags describe the OPERATOR, so every clause of a
  // definition must state the same ones (the flags are read at call
  // canonicalization, before any clause is selected).
  if (clauses.length > 1) {
    const flagsOf = (c: FunctionClause) =>
      ALGEBRAIC_FLAGS.filter((f) => c.attributes?.[f] === true).join(',');
    const first = flagsOf(clauses[0]);
    if (clauses.some((c) => flagsOf(c) !== first))
      throw new ClauseDefinitionError(
        'invalid-definition-attribute',
        `The clauses of \`${id}\` disagree on its algebraic attributes (commutative/associative/idempotent/involution); every clause must state the same ones`
      );
  }

  // Effects that the declaration of `id` states bound each clause. A clause can
  // have fewer effects, in its body and in its own specifier. This is checked
  // before the single-clause install below, which does not compare the body
  // with the specifier of the clause when the declaration states effects.
  if (declared?.effects !== undefined)
    assertClauseWithinDeclaredEffects(
      ce,
      id,
      literal,
      incomingExplicit,
      declared.effects
    );

  // §4.2: a SINGLE clause keeps today's single-function representation —
  // no behavior change until a second clause exists. Assignment installs
  // the ordinary user-function definition (operator slot, `_lambdaLiteral`),
  // so every consumer of that representation (differentiation, closure
  // capture, compile) is untouched; conversion to clause storage happens
  // when the second clause arrives.
  //
  // A clause that NARROWS a declared signature is the exception: installing
  // it as the plain definition would make the symbol total over the declared
  // domain (`J(5, z)` would apply the `J(0, z)` body), so it goes to clause
  // storage right away and a call outside its domain is the D7
  // `no-matching-clause` error. A clause covering the declared domain
  // exactly is the ordinary declare-then-assign shape and keeps it.
  //
  // A HOLD clause never takes the shortcut: the plain representation applies
  // the literal to EVALUATED arguments (its operator definition is not
  // `lazy`), and the declare-then-assign spelling stores the literal as a
  // VALUE, where no `lazy` flag exists at all. Clause storage is the one
  // representation whose dispatch (`selectAndApply`) can hand the literal its
  // arguments unevaluated.
  if (
    !needsClauseStorage(attributes) &&
    clauses.length === 1 &&
    multiClauseState(existing) === undefined &&
    (declared === undefined ||
      sameParameterDomain(incoming.signature, declared))
  ) {
    // A REDEFINITION restates the whole definition, its effect annotation
    // included. `ce.assign` installs a body, not a signature, so the previous
    // definition's annotation PROVENANCE would otherwise survive it: after
    // `function h(x: integer) pure -> integer { x }`, redeclaring
    // `function h(x: integer) -> integer { x }` kept `pure` on the signature,
    // and redeclaring it `random` was refused as `incompatible-type` against
    // the contract the author had just rewritten away. Cross-unit redefinition
    // has REPLACEMENT semantics (`docs/TYPE-SYSTEM.md`), so the incoming
    // statement is the whole
    // truth about its own effects.
    //
    // Only when there is no author DECLARATION in force: under
    // `let f: (integer) pure -> integer` the declaration is the contract and a
    // later clause is checked against it (§4.3a), which is the case `declared`
    // marks.
    //
    // To do this, the install is given the contract of the incoming literal
    // (`effectContract`): `assignFn()` checks the literal against it and
    // installs a new operator definition that carries it, instead of reading
    // the contract of the previous operator definition. The previous
    // operator definition is not changed, whether the install succeeds or is
    // refused. This is necessary because a binding other than this one can
    // hold it: the Epsil static check declares, in its own scope, a binding
    // that holds the operator definition of a function an earlier program
    // defined (`assignOverUserFunction()`, `src/epsil/static-diagnostics.ts`),
    // and `contractViolation` reads the `effectsDeclared` flag of that
    // definition.
    const effectContract =
      declared === undefined &&
      existing !== undefined &&
      isOperatorDef(existing)
        ? {
            declared: incomingExplicit !== undefined,
            effects: incomingExplicit,
          }
        : undefined;
    if (shadowsDispatcher) declareShadowingFunction(ce, id, literal);
    else assignFn(ce, id, literal, { effectContract });
    // The doc-comment description rides on the plain representation as a
    // field: written directly rather than through `_update()`, which would
    // rebuild the definition's evaluate handler for a one-string change.
    if (attributes.description !== undefined) {
      const plain = lookupInScope(ce, id);
      if (plain !== undefined && isOperatorDef(plain))
        plain.operator.description = attributes.description;
    }
    // Stamp the installed record so a SECOND definition of this same lone
    // clause, later in the same program, can see whose it was — the shape the
    // redefinition ruling targets. Read back by `convertToClauseState`.
    const installed = lookupInScope(ce, id);
    noteSingleClauseOrigin(installed, origin);
    // …and remember the DECLARATION the same way, so a later clause of this
    // same name is still ascribed and arm-checked against it (§4.3a). The
    // plain representation has nowhere else to keep it.
    noteSingleClauseDeclared(installed, declared);
    return;
  }

  // ── Effect-row state machine (D5) ──
  //
  // When the declaration of `id` states effects, they are the row, whatever
  // the clauses do: the installed signature is the declaration, so a row
  // computed from the clauses would disagree with it. The clause was checked
  // against it above.
  if (declared?.effects !== undefined) {
    effectRow.explicit = declared.effects;
  } else if (incomingExplicit !== undefined) {
    if (effectRow.explicit === undefined) {
      effectRow.explicit = incomingExplicit; // establish (prospective)
    } else if (!sameEffectSet(effectRow.explicit, incomingExplicit)) {
      throw new ClauseDefinitionError(
        'incompatible-clause-effects',
        `The clause's effect specifier conflicts with the established effects of \`${id}\``
      );
    }
  }
  // EVERY prospective clause must fit the (possibly just-established) row —
  // not only the incoming one: establishing a narrow explicit row over an
  // existing wider-effect clause would silently mark an effectful function
  // pure when the row is stamped onto the arms.
  //
  // The test walks the body with `id` as its self-name, as the plain route
  // does (`_update()`, `boxed-operator-definition.ts`): the arrow of the
  // boxed literal reads a recursive call to `id`, which has no definition
  // yet, as `any`.
  //
  // A row that the declaration states does not change, so each clause was
  // checked against it when it was added. It is not checked again: a clause
  // that was trusted because of an unresolved head stays trusted.
  if (declared?.effects === undefined && effectRow.explicit !== undefined)
    for (const c of clauses)
      if (clauseExceedsRow(ce, id, c.literal, effectRow.explicit))
        throw new ClauseDefinitionError(
          'incompatible-clause-effects',
          c === incoming
            ? clauseEffectsExceededMessage(id)
            : `The stated effects are narrower than the effects of an existing clause of \`${id}\``
        );

  // ── The default-`!scope` ceiling, for the CLAUSE route ──
  //
  // A named definition that states no effect contract promises it does not
  // mutate the world: an escaping write (an assignment to a variable the body
  // does not own, or an `Assume`) must be opted into with the `scope` effect —
  // `function f(…) scope { … }` or a `(…) scope -> …` signature. See
  // `docs/EFFECTS-MODEL.md`, "Scope is opt-in".
  //
  // The single-clause path gets this from the operator definition's
  // constructor, which walks the body it is handed. Clause storage cannot:
  // `installClauseList` builds `evaluate` as a JS dispatch function and hands
  // the definition an already-unioned effect row as an author-STATED one, so
  // the constructor's walk-and-gate never runs on a clause body. Hence this
  // gate — only for the clause the caller is admitting right now, since every
  // clause already in the list was gated when IT was admitted (the first one
  // by the `ce.assign` shortcut above).
  //
  // The trigger is the walk's PROVEN-mutation bit, never the `scope` label of
  // the inferred set: an unresolved forward-referenced head contributes `{any}`
  // without proving anything, and gating on that would break mutual recursion.
  // The gate is skipped entirely when the AUTHOR stated a row — an explicit
  // clause specifier or a symbol row established by an earlier clause (D5), or
  // an effect-carrying declared signature. Those are checked against every
  // clause by the subset test above instead.
  if (effectRow.explicit === undefined)
    assertEffectContract(ce, id, incoming.literal, {
      stated: false,
      scopeDefault: true,
      selfName: id,
    });

  installClauseList(ce, id, existing, clauses, effectRow, declared);
}

/** Convert a pre-existing single user-function definition — an operator
 * definition holding a function literal, or a value definition holding a
 * literal under a declared signature — into its 1-clause state. Returns
 * `undefined` when the definition holds no recoverable literal. */
function convertToClauseState(
  def: BoxedDefinition | undefined
): MultiClauseState | undefined {
  if (def === undefined)
    return {
      clauses: [],
      effectRow: { explicit: undefined },
      declared: undefined,
    };

  let literal: Expression | undefined;
  if (isOperatorDef(def))
    literal = (def.operator as { _lambdaLiteral?: Expression })._lambdaLiteral;
  else if (isValueDef(def)) {
    const v = def.value.value;
    if (v !== undefined && isFunction(v, 'Function')) literal = v;
  }
  if (literal === undefined) return undefined;
  const canonical = literal.isCanonical ? literal : literal.canonical;
  if (!isFunction(canonical, 'Function')) return undefined;

  // The reconstructed clause carries the origin the single-clause install
  // recorded on the side (`noteSingleClauseOrigin`), so a second definition of
  // the same lone clause within one program is seen as the redefinition it is.
  const origin = singleClauseOrigin(def);
  // A plain single-clause install keeps a doc-comment description on the
  // operator definition itself (`defineFunctionClause`, the shortcut path);
  // carry it onto the reconstructed clause so converting to clause storage —
  // a second overload arriving — does not lose it.
  const description =
    isOperatorDef(def) && typeof def.operator.description === 'string'
      ? def.operator.description
      : undefined;
  const stated = statedSignatureOf(def);
  return {
    clauses: [
      {
        signature: withStatedTypes(
          canonical,
          clauseSignatureOf(canonical),
          stated
        ),
        literal: canonical,
        ...(origin !== undefined ? { origin } : {}),
        ...(description !== undefined ? { attributes: { description } } : {}),
      },
    ],
    effectRow: {
      explicit:
        functionLiteralDeclaredEffects(canonical) ??
        (stated !== undefined && effectsDeclaredOn(def)
          ? (stated.effects ?? [])
          : undefined),
    },
    declared: declaredSignatureOf(def),
  };
}

/** The signature the HOST stated for a definition that holds a function
 * literal: the signature of an operator definition whose signature is not
 * inferred (`ce.declare(id, { signature, evaluate: literal })`), or the type
 * of a value definition whose type is not inferred
 * (`ce.declare(id, '(…) -> …')` then `ce.assign(id, literal)`). `undefined`
 * when the signature was inferred, or is not a monomorphic signature. Also
 * `undefined` for a signature DERIVED from an annotated literal at assign time
 * (`_derivedSignature`): that signature types each slot the literal left bare
 * from the uses of the parameter, which is a record of the body, not a
 * contract on the name. */
function statedSignatureOf(
  def: BoxedDefinition
): FunctionSignature | undefined {
  let t: Type | undefined;
  if (isOperatorDef(def)) {
    if (def.operator.inferredSignature || def.operator._derivedSignature)
      return undefined;
    t = def.operator.signature.type;
  } else if (isValueDef(def)) {
    if (def.value.inferredType) return undefined;
    t = def.value.type.type;
  }
  if (typeof t !== 'object' || t.kind !== 'signature') return undefined;
  if (isPolymorphicType(t)) return undefined;
  return t;
}

/** True when the definition's author stated the effects of its signature (a
 * specifier or the `pure` keyword), so that the effects are a contract. */
function effectsDeclaredOn(def: BoxedDefinition): boolean {
  if (isOperatorDef(def)) return def.operator.effectsDeclared === true;
  if (isValueDef(def)) return def.value.effectsDeclared === true;
  return false;
}

/**
 * The clause signature of a lone literal installed under a signature the host
 * stated. The literal's own type is not the contract of such a definition:
 * `ce.declare('h', { signature: '(integer) -> integer', evaluate: x ↦ 2x })`
 * admits only integer arguments, but the literal `x ↦ 2x` types as
 * `(unknown) -> number`. When this signature was used as the clause's
 * parameter domain, a later `function h(x: integer) -> integer { x }` did not
 * match it, so the statement added a second clause and `h` got the signature
 * `((unknown) -> number) & ((x: integer) -> integer)`, where the statement
 * has the same domain as the existing definition and replaces it.
 *
 * Each BARE parameter takes the stated type, and the result takes the stated
 * result when the literal has no return ascription. An annotated parameter
 * and an ascribed result keep the author's type of the literal. The stated
 * `unknown`/`any` states nothing and is not used. When the arity of the stated
 * signature and of the literal differ, the literal's own signature is kept.
 */
function withStatedTypes(
  literal: Expression,
  own: FunctionSignature,
  stated: FunctionSignature | undefined
): FunctionSignature {
  if (stated === undefined || !isFunction(literal, 'Function')) return own;
  const params = literal.ops.slice(1);
  const ownArgs = own.args ?? [];
  const statedArgs = stated.args ?? [];
  if (
    ownArgs.length !== params.length ||
    statedArgs.length !== params.length ||
    own.optArgs !== undefined ||
    stated.optArgs !== undefined ||
    own.variadicArg !== undefined ||
    stated.variadicArg !== undefined
  )
    return own;
  const informative = (t: Type) => t !== 'unknown' && t !== 'any';
  let changed = false;
  const args = ownArgs.map((a, i) => {
    const t = statedArgs[i].type;
    if (!isSymbol(params[i]) || !informative(t)) return a;
    changed = true;
    return { ...a, type: t };
  });
  let result = own.result;
  if (
    functionLiteralReturnType(literal) === undefined &&
    informative(stated.result)
  ) {
    result = stated.result;
    changed = true;
  }
  return changed ? { ...own, args, result } : own;
}

/** Look up `id` along the scope chain (read-only). */
function lookupInScope(
  ce: IComputeEngine,
  id: string
): BoxedDefinition | undefined {
  return lookup(id, ce.context.lexicalScope) ?? undefined;
}

/**
 * Give `id` a binding in the CURRENT scope when it only has one further out,
 * so that the clause `defineFunctionClause` is about to install lands here
 * instead of being written through to the enclosing definition.
 *
 * This is the RUNTIME half of the rule that a one-step function definition
 * written inside a block or a function body is block-local: it binds where it
 * is written, SHADOWS a same-named outer function rather than overwriting it,
 * and dies with the frame. `canonicalBlock` (library/control-structures.ts)
 * enforces the same rule at canonicalization time by hoisting the name into
 * the block's own scope; that hoisted binding is not in the chain at
 * evaluation time (a call frame is built from the parameters alone — see
 * `makeLambda` step 5 in function-utils.ts), which is why the runtime needs
 * its own shell. The two-step form `let f; f(x) = …` gets exactly this from
 * `Declare`'s evaluate handler, which declares its name in the current scope.
 *
 * Two names are deliberately left to write through:
 * - one already bound in the current scope — that is the accumulation target
 *   (a second clause, or a redefinition in the same scope);
 * - one owned by a declared nominal type, whose definition is a smart
 *   CONSTRUCTOR definition: the constructor is bound in the scope that
 *   declared the type, so the definition has to reach it there.
 *
 * A BUILTIN (a system-scope definition) gets the shell too, as the canonical
 * handler of `DefineFunction` gives it one at the top level. Without the
 * shell, the single-clause install of `defineFunctionClause` assigns through
 * the scope chain and reaches the builtin: for a library constant such as
 * `e` or `i`, the assignment is refused (`function o() { function i() { 2 };
 * i() }` gave the error `constant-assignment` on each call of `o`).
 */
export function declareLocalClauseTarget(ce: IComputeEngine, id: string): void {
  const scope = ce.context.lexicalScope;
  if (scope.bindings.has(id)) return;
  if (lookupRecord(ce._typeRegistry, id, ce)?.def !== undefined) return;
  const existing = lookupInScope(ce, id);
  if (existing === undefined) return;
  ce.declare(id, 'function');
}

/**
 * Install `literal` as a NEW definition in the CURRENT scope, leaving whatever
 * the enclosing scopes bind `id` to untouched. The definition is the one
 * `ce.assign` builds for a function literal — so a shadowing clause and a
 * replacing clause install the same representation — but it is DECLARED here
 * rather than assigned, and assignment is what walks the scope chain.
 */
function declareShadowingFunction(
  ce: IComputeEngine,
  id: string,
  literal: Expression
): void {
  const def = assignValueAsOperatorDef(ce, literal);
  // `assignValueAsOperatorDef` returns `undefined` only for values that are
  // not function literals — which the caller has already excluded — but a
  // shadowing install must never be the thing that drops a definition.
  if (def === undefined) ce.assign(id, literal);
  else ce.declare(id, def);
}

/**
 * Loosen the accumulation target's signature to the wide `'function'` while
 * a clause literal canonicalizes, returning a restore thunk. Mirrors
 * `loosenMintedConstructor`: a recursive clause body (`f(n) = f(n-1) + …`)
 * canonicalizes BEFORE the new intersection signature exists, and its
 * self-call must not validate against the PREVIOUS clauses' signature (a
 * 1-clause `(0) -> …` would bake `incompatible-type` into the body).
 * Only definitions clause accumulation targets are loosened: an existing
 * multi-clause definition, or a user function literal (operator slot).
 * Builtins are left alone (they get shadowed, not accumulated onto).
 */
export function loosenForClauseDefinition(
  ce: IComputeEngine,
  id: string
): (() => void) | undefined {
  const binding = lookupInScope(ce, id);
  if (binding === undefined || !isOperatorDef(binding)) return undefined;
  const systemScope = ce.contextStack[0]?.lexicalScope;
  if (
    systemScope !== undefined &&
    systemScope.bindings.get(id) === binding &&
    ce.context.lexicalScope !== systemScope
  )
    return undefined; // builtin: shadowed later, never loosened
  const isTarget =
    multiClauseState(binding) !== undefined ||
    (binding.operator as { _lambdaLiteral?: Expression })._lambdaLiteral !==
      undefined;
  if (!isTarget) return undefined;
  // A clause set accumulating onto a DECLARED signature keeps it: that
  // declaration is exactly what a recursive clause's self-call is meant to
  // validate (and type) against — loosening it to `'function'` would put the
  // self-call back at `unknown` (§4.3a).
  if (declaredSignatureOf(binding) !== undefined) return undefined;
  const saved = binding.operator;
  // This shell is temporary, not an installation. A committed update
  // would rebuild dependents against the shell and consume the dependency
  // before the final clause signature exists.
  (binding as { operator: unknown }).operator = new _BoxedOperatorDefinition(
    ce,
    id,
    { signature: 'function' }
  );
  return () => {
    (binding as { operator: unknown }).operator = saved;
  };
}

//
// ─── Installation ─────────────────────────────────────────────────────────
//

/** Build and install the operator definition for a clause list: intersection
 * signature (row stamped on every arm, D5) — or the author's DECLARED
 * signature when there is one (§4.3a) — plus the selecting `evaluate` and the
 * marker. */
function installClauseList(
  ce: IComputeEngine,
  id: string,
  existing: BoxedDefinition | undefined,
  clauses: FunctionClause[],
  effectRow: EffectRowState,
  declared: FunctionSignature | undefined
): void {
  // With no stated row, the row is the union of the walks of the bodies, with
  // `id` as the self-name: a recursive call adds nothing (an unresolved head
  // still adds `any`).
  const walks = clauses.map((c) =>
    inferFunctionLiteralEffects(ce, c.literal, { selfName: id })
  );
  const row =
    effectRow.explicit ??
    walks.reduce<EffectSet | undefined>(
      (acc, walk) => unionEffectSets(acc, walk.effects),
      undefined
    );

  const attrs0 = clauses[0].attributes ?? {};
  const arms: FunctionSignature[] = clauses.map((c) => {
    let sig: FunctionSignature =
      row === undefined || isPureEffectSet(row)
        ? c.signature
        : { ...c.signature, effects: row };
    // An ASSOCIATIVE function is written binary, but call canonicalization
    // flattens nested calls (`op(a, op(b, c))` → `op(a, b, c)`), so its
    // signature must admit any number of further operands of the second
    // parameter's type; `selectAndApply` folds them pairwise.
    if (
      attrs0.associative === true &&
      sig.args !== undefined &&
      sig.args.length === 2
    )
      sig = {
        ...sig,
        variadicArg: { type: sig.args[1].type },
        variadicMin: 0,
      };
    return sig;
  });
  const signature: Type =
    declared ??
    (arms.length === 1 ? arms[0] : { kind: 'intersection', types: arms });

  const frozen = [...clauses];
  // A hold definition is `lazy` — its operands reach `evaluate` unevaluated
  // (and, from the box or parse route, unbound) — and single-clause, so the
  // whole set is hold or none of it is; its attributes are the lone
  // clause's. The algebraic flags are uniform across clauses (checked
  // above), so the first clause's are the definition's.
  //
  // A definition that holds only some parameters (`f(hold e, n) = …`) is not
  // `lazy`: a held operand has the role `held` (canonical, not evaluated),
  // and every other operand is an ordinary `value` operand, checked against
  // the signature when the call is canonicalized and evaluated before
  // `evaluate` runs.
  const hold = clauses.some((c) => c.hold === true);
  const attrs = attrs0;
  const held = hold ? heldPositions(clauses[0].literal, attrs) : false;
  const bindPositions = (attrs.bind ?? []).map((name) =>
    functionLiteralParameters(clauses[0].literal).findIndex(
      (p) => p.name === name
    )
  );
  const flags = Object.fromEntries(
    ALGEBRAIC_FLAGS.filter((f) => attrs[f] === true).map((f) => [f, true])
  );
  // A single clause is in clause storage only because of its algebraic
  // flags (`function op(a, b) commutative { … }`). Its calls must accept the
  // same arguments as the calls of the same function without the flags. That
  // function validates a bare parameter as `any`
  // (`validationSignatureOf`, engine-declarations.ts), but the clause
  // signature types it `unknown`, which refuses an error value: with
  // `w = Ln("a")`, `op(z, w)` gave a new `incompatible-type` error ("expected
  // `unknown`, got `error`") in place of the error of `Ln`. Validate the
  // calls against the clause signature with each bare slot typed `any`, the
  // variadic slot of an associative function included.
  let validationSignature: Type | undefined;
  if (
    declared === undefined &&
    !hold &&
    clauses.length === 1 &&
    Object.keys(flags).length > 0
  ) {
    validationSignature = validationSignatureOf(clauses[0].literal, arms[0]);
    if (
      validationSignature !== undefined &&
      typeof validationSignature === 'object' &&
      validationSignature.kind === 'signature' &&
      validationSignature.variadicArg !== undefined &&
      functionLiteralParameters(clauses[0].literal)[1]?.type === undefined
    )
      validationSignature = {
        ...validationSignature,
        variadicArg: { type: 'any' },
      };
  }
  // A definition that holds only some parameters validates its calls as a
  // function without `hold` does (a bare parameter is `any`), with each held
  // slot typed `any` too: a held operand is an expression, and its type when
  // the call is canonicalized is not the type of its value. The run-time check
  // of the clause signature (`armAdmission()` in `selectClause()`) reads it
  // as for a definition that holds every parameter.
  if (Array.isArray(held))
    validationSignature = relaxHeldSlots(
      (declared === undefined
        ? validationSignatureOf(clauses[0].literal, arms[0])
        : undefined) ?? signature,
      held
    );
  // The description is the MOST RECENT documented clause's — a doc comment on
  // a later overload updates it — independently of the flags, which are the
  // first clause's (uniform across the set).
  const documented = [...clauses]
    .reverse()
    .find((c) => c.attributes?.description !== undefined);
  const bindRoles = Array.from(
    { length: Math.max(-1, ...bindPositions) + 1 },
    (_, i) => (bindPositions.includes(i) ? BOUND_ROLE : RAW_ROLE)
  );
  // The roles of a definition that holds only some parameters: `bound` for a
  // `bind` parameter, `held` for a held one, `value` for the others. An
  // operand after the last parameter is collected by a rest parameter, and
  // has its role.
  const partialRoles = Array.isArray(held)
    ? held.map((h, i) =>
        bindPositions.includes(i) ? BOUND_ROLE : h ? HELD_ROLE : VALUE_ROLE
      )
    : undefined;
  const literal0 = clauses[0].literal;
  const restRole =
    isFunction(literal0) && isFunction(literal0.ops.at(-1), 'Spread')
      ? partialRoles?.at(-1)
      : undefined;
  const def: OperatorDefinition = {
    description:
      documented?.attributes?.description ??
      (hold
        ? held === true
          ? 'Hold function (arguments are bound unevaluated)'
          : 'Hold function (held arguments are bound unevaluated)'
        : `Multi-clause function (${clauses.length} clause${clauses.length === 1 ? '' : 's'})`),
    ...(row !== undefined && !isPureEffectSet(row)
      ? { effects: row }
      : { pure: true }),
    lazy: held === true,
    // A `bind` parameter makes the definition a BINDER: its operand has
    // the role `bound`, and the call node declares the symbol passed at
    // that position in its own scope (the same mechanism `Sum`/`D` use), so
    // route parity and shadowing are the framework's, not improvised here.
    // The other operands of the hold (`lazy`) definition are `raw`, the
    // default role of a lazy operator. The handler gives the same array for
    // any operands, so that the declaration finds the `bound` roles when it
    // calls it with zero operands, also at a position after the third.
    ...(partialRoles !== undefined
      ? {
          operands: (ops: ReadonlyArray<Expression>) =>
            restRole === undefined || ops.length <= partialRoles.length
              ? partialRoles
              : [
                  ...partialRoles,
                  ...ops.slice(partialRoles.length).map(() => restRole),
                ],
        }
      : bindPositions.length > 0
        ? {
            operands: () => bindRoles,
          }
        : {}),
    ...flags,
    signature,
    _hasInferredSignatureParts: true,
    ...(validationSignature !== undefined
      ? { _validationSignature: validationSignature }
      : {}),
    // Lets the call-time broadcast arms treat this definition as user code
    // (see `_BoxedOperatorDefinition._isMultiClause`). The definition has
    // the marker from its construction: `updateDef()` derives again the
    // functions that call `id` right after it builds the definition, and
    // their parameter slots read the signatures of the clauses
    // (`wholeCollectionSlotArm()`, `effects-inference.ts`).
    _isMultiClause: true,
    // The random frame of an unfinished call is kept when a body draws or
    // reads the frame, also when the row is `any`, as for a function with one
    // definition.
    _observedDraws: walks.some((walk) => walk.draws),
    readsRandomFrame: walks.some((walk) => walk.readsRandomFrame),
    // The clauses of one name bind a collection argument whole (an overload
    // set is the exception to P3 of the parameter-binding model): the
    // argument selects the clause, so the annotation of one clause does not
    // split it. One signature maps: a signature of one arm, declared on the
    // name (`ce.declare('fib', '(broadcastable<integer>) -> integer')`) or
    // of a lone clause, whose every parameter is `broadcastable<T>` with a
    // `T` that holds no list and no tuple. Each element then selects its
    // clause. A hold or binder definition never maps.
    _mapsEveryOperand:
      !hold &&
      bindPositions.length === 0 &&
      signatureMapsEveryPositionToCells(signature),
    evaluate: selectingEvaluate(ce, id, frozen, held, attrs),
  };

  if (existing !== undefined) updateDef(ce, id, existing, def);
  else ce.declare(id, def);

  const installed = lookupInScope(ce, id);
  if (installed !== undefined && isOperatorDef(installed)) {
    (installed.operator as unknown as MultiClauseMarker)[MULTI_CLAUSE] = {
      clauses,
      effectRow,
      declared,
    };
  }
  // A multi-clause install mutates an operator definition in place.
  ce._noteStateEvent({
    kind: 'redefine',
    callableBefore: true,
    callableAfter: true,
  });
}

//
// ─── Runtime selector (§4.4) ──────────────────────────────────────────────
//

/**
 * Select and apply a clause. Operands arrive ALREADY EVALUATED (the
 * definition is not lazy), so admission and application consume the same
 * values — arguments are evaluated exactly once per call.
 *
 * Dispatch is `triStateSelect` (overload.ts) — the SAME decision procedure
 * static result typing consumes, so the two routes cannot diverge:
 * `selected` applies the winning clause, `blocked` (an undecidable clause
 * could outrank or tie the best admitted one) stays inert, `none` is the
 * D7 `no-matching-clause` error value.
 *
 * Returns `undefined` (inert) when no clause can be committed to yet.
 */
function selectAndApply(
  ce: IComputeEngine,
  id: string,
  clauses: ReadonlyArray<FunctionClause>,
  ops: ReadonlyArray<Expression>,
  options: { numericApproximation?: boolean; expression?: Expression },
  hold: HeldArguments = false,
  attrs: ClauseAttributes = {}
): Expression | undefined {
  // An ASSOCIATIVE user function is binary, but call canonicalization
  // flattens `op(a, op(b, c))` to `op(a, b, c)`: fold such a call pairwise
  // from the left, `op(op(a, b), c)`, so the literal always sees two
  // arguments. Each step re-enters the definition through the ordinary call
  // route, so the fold composes with the clause selection below.
  if (attrs.associative === true && ops.length > 2) {
    let acc = ce.function(id, [ops[0], ops[1]]).evaluate(options);
    for (let i = 2; i < ops.length; i++)
      acc = ce.function(id, [acc, ops[i]]).evaluate(options);
    return acc;
  }
  const choice = selectClause(ce, id, clauses, ops, options, hold, attrs);
  if (choice.kind === 'answer') return choice.value;
  const application = (): Expression | undefined =>
    apply(
      choice.literal,
      choice.ops,
      choice.options,
      'bubble',
      choice.declined
    );
  if (choice.options.bindParameters === undefined) return application();
  enterBindScope(ce, choice, options.expression);
  let value: Expression | undefined;
  beginBindCall();
  try {
    value = application();
  } finally {
    endBindCall();
  }
  return leavingBindScope(ce, value, choice, options.expression);
}

/** True when `value` holds a free symbol that has a name of `bindings` and
 * another definition. */
function holdsOtherVariable(
  value: Expression,
  bindings: Scope['bindings']
): boolean {
  let found = false;
  rewriteWithBinders(value, (sym, shadowed) => {
    const binding = bindings.get(sym.symbol);
    if (
      isValueDef(binding) &&
      !shadowed?.has(sym.symbol) &&
      sym.valueDefinition !== binding.value
    )
      found = true;
    return sym;
  });
  return found;
}

/** True when `value` holds a function that is not the formula of a calculus
 * operator or the function that `EvaluateAt` applies. */
function holdsFunctionValue(value: Expression): boolean {
  if (isDictionary(value)) return value.values.some(holdsFunctionValue);
  if (!isFunction(value)) return false;
  if (value.operator === 'Function') return true;
  if (
    value.operator === 'EvaluateAt' ||
    OPERATORS_WITH_POINT.includes(value.operator)
  )
    return false;
  return value.ops.some(holdsFunctionValue);
}

/** Record the variables that the call `call` binds before its body runs
 * (`beginCallVariables()`). Must run in the frame of the call. */
function enterBindScope(
  ce: IComputeEngine,
  choice: ClauseChoice & { kind: 'apply' },
  call: Expression | undefined
): void {
  if (
    choice.options.bindParameters !== undefined &&
    call?.localScope !== undefined
  )
    beginCallVariables(ce, call.localScope.bindings);
}

/**
 * `value`, the value of the application `choice` of a function with `bind`
 * parameters, with each occurrence of a variable that the call `call` binds
 * bound to the variable of that name around the call, as the value of a `D` is
 * an expression in the variable of the caller: with `hold same(e, bind v) = e`,
 * `same(x^2, x) - x^2` is 0.
 *
 * When that variable is a parameter of a running function, its argument is put
 * in the value, and the value is evaluated again around the call. The end of
 * the running function also replaces its parameters, but it does not evaluate
 * the result (`sin(x)` at 0 stays `sin(0)`), it keeps an occurrence that can
 * come from an argument with the same name (`x + 1`), and it keeps a function
 * value or a lazy collection that another function made, such as the value
 * `y => e + y` of a function with a `bind` parameter. This evaluation is
 * synchronous on the asynchronous route too, as for the value of a `D`: an
 * operator that has only an `evaluateAsync` handler stays unevaluated in it.
 *
 * Must run in the frame of the call. A declined application is the call as
 * written, which binds its variables again, so it is kept.
 *
 * `undefined`, so that the call stays unevaluated, when the value holds a
 * variable whose name is a constant that boxing replaces by its value around
 * the call: with `hold h(e, bind v) = D(e, v)`, the value `3i^2` of
 * `h(i^3, i)` would become `-3`.
 */
function leavingBindScope(
  ce: IComputeEngine,
  value: Expression | undefined,
  choice: ClauseChoice & { kind: 'apply' },
  call: Expression | undefined
): Expression | undefined {
  if (
    value === undefined ||
    value === choice.declined ||
    choice.options.bindParameters === undefined ||
    // The host can call the handler with no call: no scope was pushed.
    call?.localScope === undefined
  )
    return value;
  const activation = ce.context.lexicalScope;
  const around = activation.parent ?? undefined;
  // The variables of the call that hold a value: the body assigned it, or the
  // variable is a parameter of a running function, which holds it.
  const parameters: {
    name: string;
    definition: BoxedValueDefinition;
    value: Expression;
  }[] = [];
  const meanings = new Map<object, Expression>();
  // An operator with no closed form left in the value has its point at the value
  // of an index or of a local too. A function reads a local when it is applied.
  const isAtLocals =
    value.has(OPERATORS_WITH_POINT) && !holdsFunctionValue(value);
  for (const variable of callVariables(
    ce,
    activation,
    call.localScope.bindings
  )) {
    const { name, definition, assigned, held, outer } = variable;
    const local = isAtLocals && !isSymbol(outer, name) ? outer : undefined;
    const value = assigned ?? held ?? local;
    if (value !== undefined) parameters.push({ name, definition, value });
    meanings.set(definition, assigned ?? outer);
  }
  endCallVariables(activation, meanings);
  const substituted = withVariableValues(value, parameters);
  const callNames = call.localScope.bindings;
  let isReplaced = false;
  const rebound = rebindEscapingCurrentScope(ce, substituted, (name) => {
    if (callNames.has(name)) isReplaced = true;
  });
  if (isReplaced) return undefined;
  if (rebound === value) return value;
  // A lazy collection of the value keeps the activation it was made in: its
  // elements read the locals of the function there.
  carryLazyViewContexts(value, rebound);
  // A value that reads none of these variables stays as it is. One that still
  // names a variable is a value where the substitution would capture a name.
  // A value that already held the symbol of the caller has terms that combine
  // now: the `2w` of a cell (`storedOutsideCalls()`) and the `2w` of a `D`.
  if (
    substituted === value &&
    !parameters.some(({ name }) => rebound.has(name)) &&
    !holdsOtherVariable(value, callNames)
  )
    return rebound;
  return ce._inScope(around, () =>
    rebound.evaluate({
      numericApproximation: choice.options.numericApproximation,
    })
  );
}

/**
 * The asynchronous twin of `selectAndApply()`: the same clause is selected
 * (`selectClause`), and its literal is applied with its statements awaited
 * (`ApplyOptions.awaitStatements`). An application of an operator that has
 * only an `evaluateAsync` handler in the body of the clause is then
 * evaluated: with `h(n: integer) = AsyncOnly(n)`, `h(1).evaluateAsync()`
 * gave `AsyncOnly(1)` unevaluated, because the asynchronous route ran the
 * synchronous selector. The steps of an associative fold are awaited too.
 *
 * `options` carry the registry, the context stack and the precision window
 * of the evaluation (`selectingEvaluate` puts them there), and they go to
 * the application and to each step of the fold.
 */
async function selectAndApplyAwaiting(
  ce: IComputeEngine,
  id: string,
  clauses: ReadonlyArray<FunctionClause>,
  ops: ReadonlyArray<Expression>,
  options: ApplyOptions & { expression?: Expression },
  hold: HeldArguments,
  attrs: ClauseAttributes
): Promise<Expression | undefined> {
  const evaluation: ApplyOptions = {
    numericApproximation: options.numericApproximation,
    signal: options.signal,
    _effects: options._effects,
    _contextStack: options._contextStack,
    _precisionWindow: options._precisionWindow,
  };
  // The associative fold of `selectAndApply()`. The call of each later step
  // is built after an `await`, so it is built in the context of this
  // evaluation (`withEvaluationContext`).
  if (attrs.associative === true && ops.length > 2) {
    let acc = await ce.function(id, [ops[0], ops[1]]).evaluateAsync(evaluation);
    for (let i = 2; i < ops.length; i++) {
      const left = acc;
      acc = await ce
        .withEvaluationContext(evaluation, () =>
          ce.function(id, [left, ops[i]])
        )
        .evaluateAsync(evaluation);
    }
    return acc;
  }
  const choice = selectClause(ce, id, clauses, ops, options, hold, attrs);
  if (choice.kind === 'answer') return choice.value;
  ce.withEvaluationContext(evaluation, () =>
    enterBindScope(ce, choice, options.expression)
  );
  const isBindCall = choice.options.bindParameters !== undefined;
  let value: Expression | undefined;
  if (isBindCall) beginBindCall();
  try {
    value = await apply(
      choice.literal,
      choice.ops,
      { ...evaluation, ...choice.options, awaitStatements: true },
      'bubble',
      choice.declined
    );
  } finally {
    if (isBindCall) endBindCall();
  }
  return ce.withEvaluationContext(evaluation, () =>
    leavingBindScope(ce, value, choice, options.expression)
  );
}

/**
 * The `evaluate` handler of a clause list: it selects and applies a clause
 * (`selectAndApply`). The handler carries an `applyAwaiting` property, which
 * the asynchronous route of a call (`boxed-function.ts`, step 6) calls in
 * place of the handler: it selects the same clause and awaits its body
 * (`selectAndApplyAwaiting`). The handler of a single-literal user function
 * has the same property (`boxed-operator-definition.ts`), and this one
 * mirrors it: the application runs on a private copy of the
 * evaluation-context stack, so the frame of the call stays on it while the
 * application is suspended, and an application of another evaluation does
 * not see it.
 */
function selectingEvaluate(
  ce: IComputeEngine,
  id: string,
  clauses: ReadonlyArray<FunctionClause>,
  hold: HeldArguments,
  attrs: ClauseAttributes
): NonNullable<OperatorDefinition['evaluate']> {
  const evaluate = (
    ops: ReadonlyArray<Expression>,
    options: { numericApproximation?: boolean; expression?: Expression }
  ) => selectAndApply(ce, id, clauses, ops, options, hold, attrs);
  Object.defineProperty(evaluate, 'applyAwaiting', {
    value: (xs: ReadonlyArray<Expression>, options: ApplyOptions) => {
      const effects = options._effects ?? ce._evaluationEffects ?? ce.effects;
      const stack = copyContextStack(
        options._contextStack ?? ce._evalContextStack
      );
      const carried: ApplyOptions = {
        ...options,
        _effects: effects,
        _contextStack: stack,
      };
      return runWithEvaluationEffects(
        ce,
        effects,
        () => selectAndApplyAwaiting(ce, id, clauses, xs, carried, hold, attrs),
        stack,
        options._precisionWindow
      );
    },
  });
  return evaluate;
}

/** The decision of the clause selector for one call: an `answer` (a value,
 * an error value, or `undefined` for an inert call), or the literal of the
 * selected clause with the operands and the options to `apply()` it with,
 * and the expression that a declined application answers. */
type ClauseChoice =
  | { kind: 'answer'; value: Expression | undefined }
  | {
      kind: 'apply';
      literal: Expression;
      ops: ReadonlyArray<Expression>;
      options: ApplyOptions;
      declined: Expression;
    };

/**
 * The clause selection of `selectAndApply()`, shared by its synchronous and
 * its asynchronous routes (`selectAndApplyAwaiting`). The callers do the
 * associative fold before this runs.
 */
function selectClause(
  ce: IComputeEngine,
  id: string,
  clauses: ReadonlyArray<FunctionClause>,
  ops: ReadonlyArray<Expression>,
  options: { numericApproximation?: boolean; expression?: Expression },
  hold: HeldArguments,
  attrs: ClauseAttributes
): ClauseChoice {
  // A definition that is in clause storage ONLY because of its attributes —
  // hold, bind, or an algebraic flag on a lone clause — has nothing to
  // select between and is applied like the plain single-function
  // representation would apply it: unless an operand is REFUTED (wrong
  // arity, a type provably outside the parameter's), the literal runs, and
  // strict mode's own argument validation inside it does the rest.
  // `triStateSelect`'s tri-state verdict is not used here on purpose: it
  // keeps a call INERT ("blocked") when an operand's type is `unknown` —
  // the right caution when several clauses compete on evaluated values, and
  // for a lone clause that NARROWS a declared signature (which stays on the
  // selecting path below) — but for these definitions it would make
  // `op(x, y)` inert where `f(x, y)` without the flag evaluates, and for a
  // hold function, whose operands are unevaluated expressions and very often
  // `unknown`-typed, it would defeat the one thing the function exists to do.
  const permissive =
    hold || (clauses.length === 1 && needsClauseStorage(attrs));
  if (permissive) {
    // A hold definition is `lazy`, so its operands arrive as written — and
    // from the box or parse route still UNBOUND. `.canonical` binds their
    // structure (a value-safe step: no assigned symbol value is substituted)
    // so that admission reads real types and the literal binds real
    // expressions.
    if (hold) ops = ops.map((op) => op.canonical);
    // A `bind` parameter must receive a SYMBOL — it is the bound variable
    // the caller names (`mySum(k^2, k, 3)`); anything else is an error
    // value, exactly as `Sum(k^2, 3, 1, 3)` is.
    const bindNames = attrs.bind ?? [];
    if (bindNames.length > 0) {
      const params = functionLiteralParameters(clauses[0].literal);
      for (let i = 0; i < ops.length && i < params.length; i++)
        if (bindNames.includes(params[i].name) && !isSymbol(ops[i]))
          return {
            kind: 'answer',
            value: ce._fn('Error', [
              ce.string('bind-symbol-expected'),
              ce.function(id, [...ops], { form: 'raw' }),
            ]),
          };
    }
    // A declined application (a recursive definition re-entered with a
    // symbolic argument is not unrolled — `SymbolicRecursion`,
    // `function-utils.ts`) keeps its name over its operands, held ones as
    // written, rather than becoming an `Apply` of the clause's literal.
    // The lone clause is applied to an operand typed `error` that holds no
    // error value (a symbol declared `error` with no value) when its
    // parameter admits that operand on the reading of argument validation,
    // as a plain function literal is: with `f(a: number) = a + 1`, `f(e)`
    // is `e + 1`.
    // An argument of a parameter that is not held, in a definition that
    // holds only some parameters, is not read here: the application checks
    // its value, and a value of the wrong type is the `incompatible-type`
    // error, as in a function without `hold`.
    const admissionSignature = Array.isArray(hold)
      ? (relaxHeldSlots(
          clauses[0].signature,
          hold.map((h) => !h)
        ) as FunctionSignature)
      : clauses[0].signature;
    // Under `.N()`, the written operands of the parameters that are not held
    // are recorded behind their activations, as for a function with no held
    // parameter (`exactSources` in boxed-operator-definition.ts), so that a
    // jump in the body reads the exact value of its operand: with
    // `f(hold e, x: real) = Floor(x)`, `f(0, (25! − 1)/24!).N()` is 24, not
    // the 25 of the float. A held operand is not recorded: it is bound as
    // written, and the caller does not evaluate it, so it is not one of the
    // arguments whose effects `exactArgumentSources()` weighs. A rest
    // parameter's flag is the last one.
    const written = options.expression;
    let exactSources: (Expression | undefined)[] | undefined;
    if (
      Array.isArray(hold) &&
      written !== undefined &&
      isFunction(written) &&
      written.nops === ops.length &&
      recordsWrittenArguments(ce, options.numericApproximation)
    ) {
      const isHeld = (i: number) => hold[Math.min(i, hold.length - 1)];
      const recorded = exactArgumentSources(
        ce,
        written.ops.filter((_, i) => !isHeld(i))
      );
      let k = 0;
      exactSources = written.ops.map((_, i) =>
        isHeld(i) ? undefined : recorded[k++]
      );
    }
    if (armAdmission(ops, admissionSignature, /* relaxed */ true) !== 'refute')
      return {
        kind: 'apply',
        literal: clauses[0].literal,
        ops,
        options: {
          numericApproximation: options.numericApproximation,
          ...(exactSources !== undefined ? { exactSources } : {}),
          ...(hold ? { holdArguments: hold } : {}),
          ...(hold && attrs.bind !== undefined && attrs.bind.length > 0
            ? { bindParameters: attrs.bind }
            : {}),
        },
        declined: ce.function(id, [...ops], hold ? { form: 'raw' } : {}),
      };
    return {
      kind: 'answer',
      value: ce._fn('Error', [
        ce.string('no-matching-clause'),
        ce.function(id, [...ops], { form: 'raw' }),
      ]),
    };
  }

  const verdict = triStateSelect(
    ops,
    clauses.map((c) => c.signature)
  );

  if (verdict.kind === 'blocked') return { kind: 'answer', value: undefined }; // inert

  if (verdict.kind === 'selected')
    return {
      kind: 'apply',
      literal: clauses[verdict.index].literal,
      ops,
      options: { numericApproximation: options.numericApproximation },
      declined: ce.function(id, [...ops]),
    };

  // Every clause refuted: the function is not defined at this point (D7).
  //
  // Note on the §4.4 backstop: "statically admitted ⇒ ≥1 non-refuted clause
  // at runtime" is NOT assertable here — reaching this line after static
  // admission is a LEGITIMATE outcome when evaluation reveals a concrete
  // value (`g(k)` with `k` statically `integer`, evaluating to a value no
  // clause covers — the design's "miss revealed only after evaluation"
  // case). The anti-drift guarantee the backstop wanted is enforced by
  // CONSTRUCTION instead: `admissionOf` is one shared implementation for
  // the static filter and this selector, so they cannot diverge on the
  // same operand knowledge.
  return {
    kind: 'answer',
    value: ce._fn('Error', [
      ce.string('no-matching-clause'),
      ce.function(id, [...ops], { form: 'raw' }),
    ]),
  };
}

//
// ─── Clause listing (§4.6, `About`) ───────────────────────────────────────
//

/**
 * The clause listing of a multi-clause function — the `About` diagnostic
 * surface (design §4.6): one line per clause, signature in declaration
 * order (= tie-break order), with the two v1 annotations:
 *
 * - **tie overlap** — an earlier clause of equal specificity (incomparable
 *   parameter domains) whose domain overlaps: declaration order decides in
 *   the overlap;
 * - **finite coverage** — a clause whose domain is entirely covered by
 *   strictly more specific clauses over a finite/enumerable domain
 *   (boolean and value-type domains only; no general set-containment).
 *
 * Returns `undefined` when `id` is not bound to a multi-clause function in
 * the current scope chain.
 */
export function clauseListing(
  ce: IComputeEngine,
  id: string
): string[] | undefined {
  const state = multiClauseState(lookupInScope(ce, id));
  if (state === undefined) return undefined;

  const sigs = state.clauses.map((c) => c.signature);
  const lines: string[] = [];
  for (let j = 0; j < sigs.length; j++) {
    const notes: string[] = [];
    for (let i = 0; i < j; i++)
      if (tieOverlaps(sigs[i], sigs[j])) {
        notes.push(
          `overlaps clause ${i + 1}; declaration order decides in the overlap`
        );
        break;
      }
    if (coveredByMoreSpecific(ce, sigs, j)) notes.push('unreachable (covered)');

    lines.push(
      `clause ${j + 1}: ${clauseSignatureToString(sigs[j])}` +
        (notes.length > 0 ? ` — ${notes.join('; ')}` : '')
    );
  }
  return lines;
}

/** Render a clause signature, suppressing generated literal-parameter names
 * (`(literalParam_1: 0) -> integer` reads `(0) -> integer` — the literal
 * spelling IS the value type's text). Only value-typed parameters are
 * anonymized: a non-value-typed parameter merely wearing the reserved
 * prefix (box route) keeps its name. */
function clauseSignatureToString(sig: FunctionSignature): string {
  const anon: FunctionSignature = {
    ...sig,
    args: sig.args?.map((a) =>
      a.name !== undefined &&
      isLiteralParamName(a.name) &&
      hasValueComponent(a.type)
        ? { type: a.type }
        : a
    ),
  };
  return typeToString(anon);
}

/** Two clauses of equal specificity (incomparable parameter domains) whose
 * domains overlap — the §4.6 tie-overlap annotation. Restricted to plain
 * fixed-arity clauses; a position that is not PROVABLY disjoint counts as
 * overlapping (this is a diagnostic surface, not a dispatch decision). */
function tieOverlaps(a: FunctionSignature, b: FunctionSignature): boolean {
  const n = a.args?.length ?? 0;
  if ((b.args?.length ?? 0) !== n || n === 0) return false;
  if (
    (a.optArgs?.length ?? 0) > 0 ||
    (b.optArgs?.length ?? 0) > 0 ||
    a.variadicArg !== undefined ||
    b.variadicArg !== undefined
  )
    return false;
  // Comparable domains are ranked by specificity, not declaration order.
  if (isMoreSpecific(a, b, n) || isMoreSpecific(b, a, n)) return false;
  for (let i = 0; i < n; i++)
    if (provablyDisjointByTag(a.args![i].type, b.args![i].type)) return false;
  return true;
}

/** Whether clause `j`'s domain is entirely covered by strictly more specific
 * clauses — detected only over finite/enumerable domains (boolean, value
 * types, and unions of them; enumeration capped). */
function coveredByMoreSpecific(
  ce: IComputeEngine,
  sigs: ReadonlyArray<FunctionSignature>,
  j: number
): boolean {
  const sig = sigs[j];
  const args = sig.args ?? [];
  if (args.length === 0) return false;
  if ((sig.optArgs?.length ?? 0) > 0 || sig.variadicArg !== undefined)
    return false;

  const domains: Expression[][] = [];
  let total = 1;
  for (const a of args) {
    const d = enumerateFiniteDomain(ce, a.type);
    if (d === undefined) return false;
    total *= d.length;
    if (total > 32) return false; // enumeration cap — stay cheap
    domains.push(d);
  }

  const covering = sigs.filter(
    (s, i) => i !== j && isMoreSpecific(s, sig, args.length)
  );
  if (covering.length === 0) return false;

  let tuples: Expression[][] = [[]];
  for (const d of domains)
    tuples = tuples.flatMap((t) => d.map((v) => [...t, v]));

  return tuples.every((tuple) =>
    covering.some((s) => armAdmission(tuple, s) === 'admit')
  );
}

/** The finite enumeration of a parameter type: `boolean` → the two booleans,
 * a value type → its value, a union → the concatenation of its branches'
 * enumerations. `undefined` when the type is not finitely enumerable in v1. */
function enumerateFiniteDomain(
  ce: IComputeEngine,
  t: Type
): Expression[] | undefined {
  if (t === 'boolean') return [ce.True, ce.False];
  if (typeof t === 'object') {
    // A boolean VALUE type (`true`) is a one-element domain.
    if (t.kind === 'value' && typeof t.value === 'boolean')
      return [t.value ? ce.True : ce.False];
    if (t.kind === 'value') {
      const v = t.value;
      if (typeof v === 'number') return [ce.number(v)];
      if (typeof v === 'string') return [ce.string(v)];
      if (typeof v === 'boolean') return [v ? ce.True : ce.False];
      return undefined;
    }
    if (t.kind === 'union') {
      const out: Expression[] = [];
      for (const branch of t.types) {
        const d = enumerateFiniteDomain(ce, branch);
        if (d === undefined) return undefined;
        out.push(...d);
      }
      return out;
    }
  }
  return undefined;
}
