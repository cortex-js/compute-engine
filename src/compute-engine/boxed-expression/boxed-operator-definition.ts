import type {
  EffectLabel,
  EffectSet,
  FunctionSignature,
  Type,
  TypeString,
} from '../../common/type/types.js';
import {
  calleeHomesDeclarationCount,
  collectCalleeHomes,
  declaredResultMemoKey,
  noteCalleeHomes,
  inListHypothesisPass,
  resultUnderDeclaredParameters,
  verifiedListHypothesis,
  cycleMemberDefinitions,
  withSignatureResult,
  beginSignatureDerivation,
  endSignatureDerivation,
  noteReentrantSignatureRead,
  type SignatureDerivationFrame,
  type HomeScope,
} from './declared-parameter-result.js';
import {
  groupSignature,
  hasHomeScope,
  type SignatureGroupMember,
} from './signature-group.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import { noteArithmeticDefinition } from './arithmetic-order-override.js';
import {
  hasDeclaredEffectLabel,
  isEffectSubset,
  isPureEffectSet,
  normalizeEffectSet,
  normalizeStatedEffectSet,
  sameEffectSet,
  sameEffectSetSpelling,
} from '../../common/type/effects.js';
import {
  EffectContractError,
  inferFunctionLiteralEffects,
  inferredParameterSlot,
  joinEarlyReturnTypes,
  liftedSlotsResult,
  noteEffectContract,
  signatureEffects,
  stripArrowEffects,
  refineDeclaredPlaceholders,
} from './effects-inference.js';
import { signatureResultType } from './callee-type-derivation.js';
import {
  beginEffectsDerivation,
  endEffectsDerivation,
  notePartialEffects,
  type EffectsDerivation,
} from './effects-derivations.js';
import { stackDependentAnswerCount } from '../static-typing-view.js';
import {
  installParameterDefaults,
  otherDeclaringScope,
} from './parameter-defaults.js';

import type {
  OperatorDefinition,
  OperatorTypeHandlerOnTypes,
  Expression,
  FunctionInterface,
  BoxedOperatorDefinition,
  LambdaDefinition,
  CollectionHandlers,
  ArithmeticDefinition,
  OperatorCompileHandler,
  OperatorDerivative,
  EvaluateOptions,
  EvaluateHandlerOptions,
  EvaluateModHandler,
  IComputeEngine as ComputeEngine,
  Scope,
  Sign,
  BroadcastExemption,
  OperandRole,
  TypeProvenanceEntry,
  ParameterDocumentation,
} from '../global-types.js';
import { operandRoleSites, type BindingSiteSelector } from './binding-sites.js';

import {
  anonymousParameters,
  applicable,
  capturedValueMismatchNow,
  exactArgumentSources,
  recordsWrittenArguments,
  isUndecidedLiteralApplication,
  declarationTypedFunctionLiteral,
  withCallerCapturedCheck,
  type ApplyOptions,
} from '../function-utils.js';
import { runWithEvaluationEffects } from '../effects-registry.js';
import { copyContextStack } from './evaluation-epoch.js';

import { DEFAULT_COMPLEXITY } from './constants.js';
import { isThenable } from '../../common/interruptible.js';
import {
  isDeclaredUnknownSymbol,
  isExpression,
  isFunction,
} from './type-guards.js';
import {
  functionLiteralBody,
  functionLiteralParameters,
  signatureArgumentsOfSlots,
  restParameterIndex,
  restParameterSignatureTail,
  capturedTypesWidened,
  noteDefinitionCapturedTypes,
  resultOutsideCallType,
  functionLiteralDeclaredSignature,
  functionLiteralReturnType,
} from './function-literal.js';
import {
  type BroadcastableSlotMask,
  marksEverySlot,
  signatureMapsEveryPositionToCells,
  signatureTakesNoCollectionWhole,
  unwrapBroadcastableParams,
  wrapBroadcastableParams,
} from './callback-broadcast-admission.js';
import {
  broadcastCellType,
  DECLARED_MISSING_MESSAGE,
  declaredTypeNamesMissing,
  functionResult,
  signatureArms,
  isNumericParameter,
} from '../../common/type/utils.js';
import { kindGeneration, kindTypeNames } from './value-kinds.js';
import { parseType } from '../../common/type/parse.js';
import { readTypeVariablesAsBounds } from '../../common/type/instantiate.js';
import { typeToString } from '../../common/type/serialize.js';
import { couldMatch, isSubtype } from '../../common/type/subtype.js';
import {
  COLLECTION_SHAPE_TYPE,
  INDEXED_COLLECTION_SHAPE_TYPE,
} from '../../common/type/primitive.js';
import { defaultCollectionHandlers } from '../collection-utils.js';
import { registerProvisionalDependents } from './provisional-application.js';
import { latestDeclaredEffectsSite } from './effects-provenance.js';
import { isLocalBinding } from './declared-local.js';
import { isInstallingStandardLibrary } from './host-handler-changes.js';
import {
  hasAsyncCollectionHandler,
  noteHostCollectionSource,
  withHostCollectionHandlers,
} from './shared-evaluation-memo.js';
import {
  numericCanonicalHandlerName,
  numericCanonicalProfile,
} from './numeric-canonical-registry.js';
import {
  beforeDefinitionWrite,
  noteDefinitionCreated,
} from './definition-restore-point.js';

const OPERATOR_DEF_KEYS = new Set([
  // Base
  'engine',
  'name',
  'description',
  'keywords',
  'examples',
  'parameters',
  'wikidata',
  'url',

  // Function Flags
  'lazy',
  'scoped',
  'bindingSites',
  'broadcastExemptions',
  'threadsConditionals',
  'inspectsErrors',
  'selectsOperands',
  'evaluatesOperands',
  'operands',
  'namedArgumentsRequired',
  'missingBehavior',
  'missingStrip',
  'nanBehavior',
  'partiality',
  'definedWhen',
  'requires',
  'associative',
  'commutative',
  'commutativeMatch',
  'commutativeOrder',
  'idempotent',
  'involution',
  'pure',
  'effects',
  'effectsDeclared',
  'frameProtocol',
  'invokes',
  'keeps',
  'discharges',
  'holdClass',
  'drawsRandom',
  'readsRandomFrame',

  'inferredSignature',
  'signature',
  'type',
  'sgn',
  'even',
  'complexity',

  'canonical',
  'evaluate',
  'evaluateAsync',
  'evaluateMod',
  'evalDimension',
  'compile',
  'derivative',

  'eq',
  'neq',
  'cmp',

  // Collection Handlers
  'collection',

  // Value kind
  'arithmetic',
  'canEnumerate',
  'elementCount',
  'elementAt',
  'inferOperandTypes',
]);

/**
 * Normalize a definition's `signature` to a `Type`/`TypeString` the local
 * bundle can box.
 *
 * When an operator definition is built by spreading an existing boxed
 * definition (`{ ...ce.lookupDefinition('At').operator, evaluate }`), its
 * `signature` field is a `BoxedType` instance. Detect it by duck-typing on its
 * inner `type` property and `matches` method — NOT `instanceof BoxedType`,
 * which fails across a host/plugin bundle boundary (see the cross-bundle
 * identity hazard in ARCHITECTURE.md) — and unwrap it to its inner `Type` so a fresh,
 * local `BoxedType` can be constructed from it. A plain `Type`/`TypeString` is
 * returned unchanged.
 */
function normalizeSignatureField(
  sig: BoxedType | Type | TypeString
): Type | TypeString {
  if (
    typeof sig === 'object' &&
    sig !== null &&
    'type' in sig &&
    typeof (sig as { matches?: unknown }).matches === 'function'
  )
    return (sig as BoxedType).type;
  return sig as Type | TypeString;
}

/**
 * True when `def` is a copy of a boxed definition (`{ ...boxed }`) that keeps
 * its signature. The copy holds the private `_signature` of the original, and
 * a copy with a new `signature` has a different value there. The original
 * accepted the signature, so the copy accepts it too, also when an inferred
 * result type has a parameter default. The `signature` of an original with a
 * signature skeleton is not its `_signature`: it is derived when it is read
 * (`DERIVED_SIGNATURES`).
 */
function copiesSignature(def: OperatorDefinition): boolean {
  const original = (def as { _signature?: unknown })._signature;
  if (original === undefined) return false;
  return (
    def.signature === original ||
    (def.signature instanceof BoxedType &&
      DERIVED_SIGNATURES.get(def.signature) === original)
  );
}

/** For each signature that the `signature` accessor returned in place of the
 * stored one (derived from a signature skeleton, or with refreshed effects),
 * the `_signature` of its definition before the read. See
 * {@link copiesSignature}. */
const DERIVED_SIGNATURES = new WeakMap<BoxedType, BoxedType>();

/**
 * True when every parameter of a function signature is a numeric type (subtype
 * of `number`). Mirrors the `allParamsNumeric` gate used for the numeric
 * canonicalization fast-path; a signature with no parameters (or a non-signature
 * type) returns `false`. Used for the default resolution of `missingBehavior`
 * (§3.A): an undeclared, non-inferred, all-numeric signature resolves to
 * `propagate`.
 */
/**
 * Whether an operator with this signature and no declared `missingBehavior`
 * PROPAGATES an absent operand (answers the marker of its codomain, `NaN` for
 * a number and `Missing` otherwise, `absentScalarMarker`): every parameter
 * is a number, a collection, or a function, and at least one is a number or
 * a collection. Numeric operators have always propagated (§3.A of
 * `docs/ERROR-MODEL.md`). Collection operators join them (user decision
 * 2026-09-25): `Reverse(Missing)`, `Map(f, Missing)` and `Filter(Missing, p)`
 * answer `Missing`, where they used to be `incompatible-type` errors, and
 * `Length(Missing)` answers `NaN` (declared on `Length` itself, whose
 * parameter is `any`). A function-typed parameter (the mapping of `Map`) is
 * neutral: it neither admits nor blocks the policy. An `any`-typed parameter
 * blocks it, because such an operator may mean to read the absent datum.
 */
function signatureParamsPropagateAbsence(
  ce: ComputeEngine,
  signature: Type
): boolean {
  // ONE arm of an intersection signature qualifying is enough (`Reverse`
  // has a string arm and a list arm; the absent operand belongs to neither,
  // and the marker is read off the application's type), and a type variable
  // is read as its bound (`T where T: list` is a list). A STRING parameter
  // is not a collection here: a string is a collection of characters in the
  // type lattice, but a string operator (`Characters`, `(string) -> string`)
  // keeps the pass-through default and refuses an absent operand, as before.
  const arms = signatureArms(readTypeVariablesAsBounds(signature));
  if (arms === undefined || arms.length === 0) return false;
  const isFunctionLike = (t: Type): boolean =>
    typeof t !== 'string' &&
    (t.kind === 'signature' ||
      (t.kind === 'union' && t.types.every((x) => isFunctionLike(x))));
  // A parameter that admits a kind value beside its numbers
  // (`complex | infinity | residue`, the arithmetic operators) is numeric
  // here: a class beside an absent operand gives `NaN`, as a number does.
  const kinds = kindTypeNames(ce);
  const isNumeric = (t: Type) => isNumericParameter(t, kinds);
  const isCollection = (t: Type) =>
    isSubtype(t, COLLECTION_SHAPE_TYPE) && !isSubtype(t, 'string');
  return arms.some((arm) => {
    // A parameter declared `broadcastable<T>` is read by its cells `T`.
    const params: Type[] = [
      ...(arm.args?.map((x) => broadcastCellOf(x.type)) ?? []),
      ...(arm.optArgs?.map((x) => broadcastCellOf(x.type)) ?? []),
      ...(arm.variadicArg ? [broadcastCellOf(arm.variadicArg.type)] : []),
    ];
    if (params.length === 0) return false;
    return (
      params.every(
        (t) => isNumeric(t) || isCollection(t) || isFunctionLike(t)
      ) && params.some((t) => isNumeric(t) || isCollection(t))
    );
  });
}

/**
 * The declared carrier type of parameter position `i` (0-based): the
 * required parameters first, then the optional ones, and past both every
 * position belongs to the variadic parameter. `undefined` for a
 * non-signature type and for a position beyond a non-variadic signature.
 * Used by the Contract B NaN-policy resolution
 * ({@link _BoxedOperatorDefinition.resolvedNanBehaviorAt}).
 *
 * An OVERLOAD SET deliberately answers `undefined` — and the resolution
 * therefore answers `'inert'`, the conservative floor: with several arms
 * there is no single carrier to derive a policy from, so the operator
 * keeps plain carrier semantics until it declares `nanBehavior`
 * explicitly (or until per-arm derivation lands — a Phase C/E item of
 * `docs/plans/2026-08-30-error-model-implementation.md`).
 */
/**
 * The carrier a type variable stands for, read from the signature's
 * `where` clause. A polytype parameter such as `(T) -> T where T: number`
 * has the variable `T` as its declared carrier, and the policy derivation
 * below compares carriers with `isSubtype`, which answers "not a subtype"
 * for a bare variable: without this step every generic head derived
 * `reject` for a NaN operand, and `Conjugate(NaN)`, `Chop(NaN)` and
 * `Remainder(NaN, 2)` answered an `unexpected-argument` error where the
 * bound `number` admits NaN. The BOUND is the contract the variable can
 * take, so it is the carrier: `T: number` admits `nan` (inert, the handler
 * owns it), `T: complex` excludes it (propagate or reject by the ordinary
 * rule). An unbounded variable admits every value, so it answers the top
 * type; a variable the clause does not name resolves to `undefined` (the
 * conservative `inert`).
 */
function resolveCarrierBound(
  signature: Type,
  carrier: Type | undefined
): Type | undefined {
  if (carrier === undefined || typeof carrier === 'string') return carrier;
  if (carrier.kind !== 'variable') return carrier;
  if (typeof signature === 'string' || signature.kind !== 'signature')
    return undefined;
  const param = signature.typeParams?.find((p) => p.name === carrier.name);
  if (param === undefined) return undefined;
  return param.bound ?? 'any';
}

/**
 * Whether a declared parameter type refuses an absent value under the
 * default of `refusesAbsentOperandAt`: it excludes absence (no `missing`
 * member, no `any`/`unknown`) and is read as data, not as a form (`expression`,
 * `symbol`), a number (`NaN` is its marker), a collection or a function
 * (the `propagate` rule), or a type variable (read at its use). A union
 * refuses only when every arm does.
 */
function parameterExcludesAbsence(t: Type): boolean {
  if (typeof t === 'object' && t.kind === 'variable') return false;
  if (typeof t === 'object' && t.kind === 'union')
    return t.types.every((arm) => parameterExcludesAbsence(arm));
  if (
    t === 'any' ||
    t === 'unknown' ||
    t === 'expression' ||
    t === 'symbol' ||
    t === 'never'
  )
    return false;
  if (isSubtype('missing', t)) return false;
  if (isSubtype(t, 'number')) return false;
  if (isSubtype(t, COLLECTION_SHAPE_TYPE) && !isSubtype(t, 'string'))
    return false;
  if (t === 'function' || (typeof t === 'object' && t.kind === 'signature'))
    return false;
  return true;
}

/** The cell type `T` of a parameter declared `broadcastable<T>`, and `t`
 * for any other parameter. The absence and `NaN` policies read the type of
 * one cell: an operator with a handler maps such a parameter by its
 * per-position plan (`handlerBroadcastPlan()`), so its handler sees a cell.
 * A library definition reads its working signature, where the parameter
 * is already `T`. */
function broadcastCellOf(t: Type): Type;
function broadcastCellOf(t: Type | undefined): Type | undefined;
function broadcastCellOf(t: Type | undefined): Type | undefined {
  return t !== undefined && typeof t !== 'string' && t.kind === 'broadcastable'
    ? t.elements
    : t;
}

/**
 * Whether the signature `sig` keeps the parameters `from`
 * (`parameterKey()`) for which a definition maps every operand: it has the
 * same parameter types, or it is an overload set whose first arms have them
 * and whose other arms take no list and no tuple whole
 * (`signatureTakesNoCollectionWhole()`). `addSignature` puts the arms of
 * the extended definition first: the calls that mapped still map, and a
 * call of an added arm gets its arguments as the arm declares them. An
 * added arm that takes a collection whole (`(list<real>) -> real`) ends
 * the operator-wide map: it would give that arm one element at a time.
 */
function keepsMappedParameters(from: string, sig: Type): boolean {
  if (parameterKey(sig) === from) return true;
  if (typeof sig === 'string' || sig.kind !== 'intersection') return false;
  for (let n = sig.types.length - 1; n >= 1; n--) {
    if (!signatureTakesNoCollectionWhole(sig.types[n])) return false;
    const arms = sig.types.slice(0, n);
    const head: Type = n === 1 ? arms[0] : { ...sig, types: arms };
    if (parameterKey(head) === from) return true;
  }
  return false;
}

/** The parameter types of the signature `sig`, written as a string: two
 * signatures with the same key have parameters of the same meaning, whatever
 * their effects and result (`_mapsEveryOperandFrom`). */
function parameterKey(sig: Type): string {
  if (typeof sig === 'string' || sig.kind !== 'signature')
    return typeToString(sig);
  const types = (xs: ReadonlyArray<{ type: Type }> | undefined) =>
    (xs ?? []).map((x) => typeToString(x.type)).join(', ');
  return `${types(sig.args)}; ${types(sig.optArgs)}; ${
    sig.variadicArg ? typeToString(sig.variadicArg.type) : ''
  }`;
}

function parameterTypeAt(signature: Type, i: number): Type | undefined {
  if (typeof signature === 'string') return undefined;
  if (signature.kind !== 'signature') return undefined;
  const req = signature.args ?? [];
  if (i < req.length) return req[i].type;
  const opt = signature.optArgs ?? [];
  if (i < req.length + opt.length) return opt[i - req.length].type;
  return signature.variadicArg?.type;
}

/** A whole argument such as the sample of Quantile cannot lift a scalar
 * marker. Only a collection at a mapped position can do that. */
function mapsPosition(def: BoxedOperatorDefinition, i: number): boolean {
  if (def._mapsEveryOperand) return true;
  const t = def.declaredParameterTypeAt(i);
  return typeof t === 'object' && t.kind === 'broadcastable';
}

export function hasMappedCollection(
  def: BoxedOperatorDefinition,
  ops: readonly Expression[],
  includeTuples = false
): boolean {
  return ops.some(
    (x, i) =>
      mapsPosition(def, i) &&
      (x.isCollection ||
        x.type.matches(COLLECTION_SHAPE_TYPE) ||
        (includeTuples && def._mapsEveryOperand && x.type.matches('tuple')))
  );
}

/** The table entry of each library binding whose definition is not built
 * yet (`deferredOperatorBinding()`, `library.ts`). */
const DEFERRED_LIBRARY_ENTRIES = new WeakMap<object, OperatorDefinition>();

/** Record that `binding` builds its definition from `entry` at the first
 * read of its `operator` accessor. */
export function noteDeferredLibraryEntry(
  ce: ComputeEngine,
  binding: object,
  entry: OperatorDefinition
): void {
  DEFERRED_LIBRARY_ENTRIES.set(binding, entry);
  if (entry.evaluate !== undefined && typeof entry.evaluate !== 'function')
    noteEffectContract(ce);
}

/** The table entry of `binding` while its `operator` is still the accessor
 * that builds the library definition. The `canonical` and `evaluate`
 * handlers of the entry are those that the definition will hold, so a reader
 * of the handlers need not build it. */
export function deferredLibraryEntry(
  binding: unknown
): OperatorDefinition | undefined {
  if (typeof binding !== 'object' || binding === null) return undefined;
  const entry = DEFERRED_LIBRARY_ENTRIES.get(binding);
  if (entry === undefined) return undefined;
  if (Object.getOwnPropertyDescriptor(binding, 'operator')?.get === undefined)
    return undefined;
  return entry;
}

/** Build the definition `name` of a standard library table as the engine
 * would have built it when it installed the table: the `operands` probes of
 * its construction get `undefined` placeholders, as they do while the engine
 * loads its libraries and `Nothing` does not exist yet. The caller restores
 * the rest of the install-time state (`deferredOperatorBinding()`). */
export function buildDeferredLibraryOperator(
  ce: ComputeEngine,
  name: string,
  def: OperatorDefinition
): _BoxedOperatorDefinition {
  return new _BoxedOperatorDefinition(ce, name, def, {
    installTimeProbes: true,
  });
}

export class _BoxedOperatorDefinition implements BoxedOperatorDefinition {
  // `#private`, behind an accessor, as the `engine` of an expression is
  // (`_BoxedExpression`), so that an inspection or a deep comparison of an
  // expression stops at its definition.
  readonly #engine: ComputeEngine;
  get engine(): ComputeEngine {
    return this.#engine;
  }

  name: string;
  description?: string | string[];
  keywords?: string[];
  /** The usage examples, each one line of Epsil source. A definition may
   * give a single string; it is stored as a one-element list. */
  examples?: string[];
  parameters?:
    | Readonly<Record<string, ParameterDocumentation>>
    | ReadonlyArray<ParameterDocumentation>;
  url?: string;
  wikidata?: string;

  /** An application of the operator maps over every collection operand, to
   * its cells: the operator-wide map. Derived from the signature in
   * `_update`; see `BoxedOperatorDefinition._mapsEveryOperand`.
   * @internal */
  _mapsEveryOperand = false;
  broadcastExemptions: ReadonlyArray<BroadcastExemption> = [];
  threadsConditionals: boolean | number[] = false;

  inspectsErrors = false;
  selectsOperands = false;
  evaluatesOperands = false;
  operands?: (ops: ReadonlyArray<Expression>) => ReadonlyArray<OperandRole>;
  namedArgumentsRequired = false;
  missingBehavior?: 'reject' | 'propagate' | 'handle';
  missingStrip: 'all' | number[] = 'all';
  /** Contract B per-parameter NaN policy (`docs/ERROR-MODEL.md` §4). A single
   * value applies to every slot; an array is per-slot with holes falling back
   * to the derived default. Read through {@link resolvedNanBehaviorAt}. */
  nanBehavior?:
    | 'reject'
    | 'propagate'
    | 'handle'
    | ReadonlyArray<'reject' | 'propagate' | 'handle' | undefined>;
  /** Contract B partiality claim; `undefined` resolves to `'may-marker'`,
   * the sound default. Read through {@link resolvedPartiality}. */
  partiality?: 'total' | 'may-marker';
  /** Named mathematical domain condition — `false` routes to the codomain
   * marker channel. Its presence IS the partiality declaration (asserted
   * mutually exclusive with `partiality: 'total'` in `_update`). */
  definedWhen?: (ops: ReadonlyArray<Expression>) => boolean | undefined;
  /** Contract precondition — `false` routes to the `Error` channel. */
  requires?: (ops: ReadonlyArray<Expression>) => boolean | undefined;
  associative = false;
  commutative = false;
  /** Backing store for `commutativeMatch`: `undefined` until EXPLICITLY
   * set, so the default can follow `commutative` however the two flags are
   * updated over time — a partial `_update({ commutative: … })` must never
   * clobber an explicit `commutativeMatch`, and vice versa. */
  private _commutativeMatch: boolean | undefined;
  /** Permutation matching without the canonical operand sort — see
   * `OperatorDefinition.commutativeMatch`. Defaults to `commutative`. */
  get commutativeMatch(): boolean {
    return this._commutativeMatch ?? this.commutative;
  }
  commutativeOrder: ((a: Expression, b: Expression) => number) | undefined;
  idempotent = false;
  involution = false;

  /** The canonical effect set, cached for getter speed. Kept in lockstep with
   * `signature.type.effects` by {@link _setEffects} — the signature is the one
   * source of truth and the two must never disagree.
   * @internal */
  private _effects: EffectSet | undefined = undefined;

  /** Set by the lambda-body inference when the walk POSITIVELY observed frame
   * participation — an explicit `random` in a head's effect set, or a
   * `frameProtocol: 'seed'` head — regardless of what the union then collapsed
   * to. `'any'` absorbs `{random}` and the derived {@link drawsRandom} requires
   * an EXPLICIT label, so a body mixing an `{any}` head (a legacy `pure: false`
   * declaration) with a real draw would otherwise report `drawsRandom: false`
   * and let `WithRandomSeed` release a frame with pending draws.
   *
   * NOT part of the effect set: the Stage 1 lattice has no carrier for
   * "definitely draws AND unknown else". An internal, inference-only bridge —
   * Stage 2's `effectsOf` runtime channel dissolves it. Never set from an
   * explicit declaration, which is authoritative on its own, and restamped in
   * lockstep with {@link _effects} so a re-inference cannot leave it stale.
   * @internal */
  private _inferredDraws = false;

  /** Annotation provenance (`docs/EFFECTS-MODEL.md`, "Annotation provenance"):
   * the EFFECTS-axis analog of {@link inferredSignature}. True when the AUTHOR
   * stated the effect set — an effect-bearing signature specifier, the `pure`
   * keyword in the specifier slot, or the `effects:` field (including
   * `effects: []`, "stated as pure") — rather than the body inference having
   * produced it. It is a cache of the one fact the SIGNATURE now records:
   * `signatureEffects(signature.type) !== undefined`, where the stated-pure
   * arrow carries `[]` and the unstated one carries nothing.
   *
   * What it gates: the definition-annotation check, and with it the revision
   * gate. `false` is the INFERRED track — a body assignment stamps, and a
   * re-assignment freely RE-stamps, whatever the walk infers. `true` makes the
   * set a CONTRACT: every assigned body must satisfy `inferred ⊆ declared`,
   * and the stored arrow keeps the DECLARED set rather than being re-stamped
   * to the tighter inferred one.
   *
   * The legacy `pure`/`drawsRandom` flags deliberately do NOT set it — they
   * are an override ("not pure"), not a contract, and a `pure: true`
   * declaration over a drawing body stays the documented escape hatch. A
   * return-type-only `Typed(body, T)` ascription likewise carries no effect
   * contract. */
  declare effectsDeclared: boolean;
  #effectsDeclared = false;

  // Keep the flag on a spread definition, including an explicit false.
  private static readonly _EFFECTS_DECLARED: PropertyDescriptor = {
    enumerable: true,
    configurable: true,
    get(this: _BoxedOperatorDefinition): boolean {
      return this.#effectsDeclared;
    },
    set(this: _BoxedOperatorDefinition, declared: boolean) {
      this.#effectsDeclared = declared;
      if (declared && this._lambdaLiteral !== undefined)
        noteEffectContract(this.engine);
    },
  };

  /** True when the definition STATED its purity: `pure: true` or
   * `pure: false`, `drawsRandom: true`, the `effects` field, or an effect
   * specifier on the signature (the `pure` keyword included). False when it
   * said nothing about its effects (`drawsRandom: false` alone says nothing),
   * so that it is pure by default.
   *
   * A memo of evaluated results keeps the result of an operator that the
   * host declared only when the host stated `pure: true` (user decision
   * 2026-10-28): a handler that is pure only by default is evaluated at each
   * occurrence (`BoxedFunction._isUncachedHostOperator`, ROADMAP CE-601).
   * The definitions of the standard libraries keep their own purity, and a
   * user function its inferred effects.
   * @internal */
  _purityStated = false;

  /** True when a standard library made this definition, while the engine
   * installed it (`isInstallingStandardLibrary`,
   * `host-handler-changes.ts`). Set when the definition is made, and never
   * changed: a definition that a standard library made stays library code
   * when another name reuses it, and a definition that a custom library made
   * is host code even when it is bound in the system scope.
   * @internal */
  readonly _standardLibrary: boolean = isInstallingStandardLibrary();

  /** The parameters that the declared signature of a standard-library
   * definition marks `broadcastable<T>`, or `undefined` when it marks none
   * (and for any other definition). The stored signature reads them as `T`
   * (`unwrapBroadcastableParams()`); {@link declaredSignature} reads them
   * as written.
   * @internal */
  _broadcastSlots: BroadcastableSlotMask | undefined = undefined;

  /** The parameters (`parameterKey()`) of the signature for which
   * `_mapsEveryOperand` is `true`, and `undefined` when it is `false`. A
   * spread of a boxed definition carries it: a copy or an update whose
   * parameters differ derives `_mapsEveryOperand` again, so a signature
   * that becomes mixed maps only its declared positions. A patch that
   * leaves the parameters alone (`pure: true`) keeps it.
   * @internal */
  _mapsEveryOperandFrom: string | undefined = undefined;

  private _declaredSignatureMemo:
    { working: BoxedType; declared: BoxedType } | undefined = undefined;

  /** The signature as the definition declares it, for printing: the
   * signature with each parameter that the declaration marks
   * `broadcastable<T>` (`_broadcastSlots`) written so. The same as
   * `signature` for every other definition. Validation and typing read
   * `signature`. */
  get declaredSignature(): BoxedType {
    const working = this.signature;
    const mask = this._broadcastSlots;
    if (mask === undefined) return working;
    const memo = this._declaredSignatureMemo;
    if (memo !== undefined && memo.working === working) return memo.declared;
    const t = wrapBroadcastableParams(working.type, mask);
    const declared =
      t === working.type
        ? working
        : new BoxedType(t, this.engine._typeResolver);
    this._declaredSignatureMemo = { working, declared };
    return declared;
  }

  /** The latent effects of applying this operator. `undefined` (and its
   * stated-pure twin `[]`) is the empty set (pure); `'any'` is the top
   * ("unknown effects"). */
  get effects(): EffectSet | undefined {
    this._refreshDerivedEffects();
    return this._effects;
  }

  /** Derived: "no impurity label is present". NOT set-emptiness — a future
   * non-impurity label (e.g. `async`) must not break caching by mere
   * set-nonemptiness. `'any'` reports conservatively (not pure). */
  get pure(): boolean {
    this._refreshDerivedEffects();
    return isPureEffectSet(this._effects);
  }

  /** Derived: `random` EXPLICITLY ∈ effects, ∨ `frameProtocol === 'seed'`. The
   * second term is `WithRandomSeed`, which delimits the frame rather than
   * drawing from it.
   *
   * `'any'` does NOT satisfy this — unlike {@link pure}, where it reports
   * conservatively impure. Frame participation requires explicit declaration:
   * conservatism inverts on the frame axis (pinning forever is the harm), and
   * not-pinning is the shipped `?? false` semantics of the pending-draw walk.
   * See the `any` ruling under "Labels and lattice".
   *
   * The third term is {@link _inferredDraws}: a draw the body inference
   * positively SAW is retained even when the union collapsed to `'any'`. That
   * is not a weakening of the ruling — `'any'` alone still never satisfies
   * this getter, only an observed draw does. */
  get drawsRandom(): boolean {
    this._refreshDerivedEffects();
    if (this.frameProtocol === 'seed') return true;
    if (this._inferredDraws) return true;
    return hasDeclaredEffectLabel(this._effects, 'random');
  }

  /** The frame protocol this operator delimits (`'seed'` for
   * `WithRandomSeed`), or `undefined`. Kind-valued, not boolean. */
  frameProtocol: 'seed' | undefined = undefined;

  /** Which operand positions may INVOKE a function-valued operand: a uniform
   * boolean (`false` for the pure containers and constructors, the storing
   * writers and the selecting conditionals), or a normalized map from 0-based
   * operand index to a boolean whose missing indices default to `true`. Read
   * through {@link invokesAt} / {@link invokesNone}, never directly. */
  invokes: boolean | { readonly [operandIndex: number]: boolean } = true;

  /** Whether the operator can apply a function value that it received at a
   * position after it returned: a uniform boolean, or a normalized map from
   * 0-based operand index to a boolean whose missing indices default to
   * `true`. Read through {@link keepsAt}. */
  keeps: boolean | { readonly [operandIndex: number]: boolean } = true;

  /** Per operand position (0-based), the effects this operator ABSORBS rather
   * than re-emits — `WithRandomSeed`'s `{ 1: ['random'] }` on its held body.
   * `undefined` (the default) discharges nothing, which is the sound default:
   * propagation is what gives `Map(f, xs)` per-call-site precision. */
  discharges:
    { readonly [operandIndex: number]: readonly EffectLabel[] } | undefined =
    undefined;

  /** How a HELD operand position is treated by the projection rule:
   * `'evaluate'` (may-evaluate — the operator may evaluate the operand under
   * itself, so it contributes, minus any discharge) or `'quote'` (`Hold` —
   * never evaluated, contribution ∅). */
  holdClass: 'evaluate' | 'quote' | 'release' = 'evaluate';

  readsRandomFrame = false;

  complexity = DEFAULT_COMPLEXITY;

  lazy = false;

  /** Normalized from the declaration's `scoped` flag: `true` for
   * `scoped: true`, and for a binder, whose `operands` handler gives a
   * `bound` or a `clause` role (see `bindingSites`). */
  scoped = false;

  /** The binding sites of a binder: the sites that the `bound` and
   * `clause` roles of the `operands` handler declare among the operands of
   * an application (`operandRoleSites()`). `undefined` for an operator that
   * is not a binder: a plain `scoped: true` (a scope with no syntactic bound
   * variables, `Block`) and an unscoped operator. The canonicalization hook
   * (`canonicalizeBinder()`, `box.ts`) and the walks that read the bound
   * names of a node call it. */
  bindingSites?: BindingSiteSelector;

  /** Read the `scoped` flag of a declaration. A binding-site selector (a
   * function) is refused: the bound variables of an operator are declared
   * with the `bound` and `clause` roles of its `operands` handler. */
  private setScoped(scoped: boolean | undefined): void {
    if (typeof scoped === 'function')
      throw new Error(
        `Operator Definition \`${this.name}\`: the \`scoped\` flag is a boolean. Declare the bound variables with the operand roles \`bound\` and \`clause\` of the \`operands\` handler`
      );
    if (scoped !== undefined) this.scoped = scoped;
  }

  /** Backing store for the {@link signature} accessor pair. Every read that
   * could run WHILE a derived-effects refresh is in progress must go through
   * this field, never through the accessor, or the refresh recurses. */
  private _signature!: BoxedType;

  /** The operator's arrow type, including its effect specifier.
   *
   * Reading it first runs {@link _refreshDerivedEffects}, so a definition
   * whose effect set is LAZILY DERIVED (see {@link _deriveEffects}) reports a
   * signature that reflects the current world rather than the one in force
   * when the definition was installed. The fast path — the overwhelmingly
   * common one — is a single `undefined` test on `_deriveEffects`.
   *
   * The accessor pair is installed as an OWN property of each instance (see
   * the constructor), not on the prototype: the documented
   * "spread a boxed definition and override a handler" idiom
   * (`{ ...ce.lookupDefinition('At').operator, evaluate }`, see
   * `test/compute-engine/binding/declare-spread-override.test.ts`) copies own
   * enumerable properties only, and it relies on the signature — the carrier
   * of both the parameter types and the effect specifier — surviving the
   * spread. */
  declare signature: BoxedType;
  inferredSignature = true;

  /** A lazily-evaluated override of this definition's effect set, or
   * `undefined` for the ordinary case where {@link _effects} is simply what
   * was declared or inferred at install time.
   *
   * Installed on exactly two kinds of definitions:
   *
   * - A PROTOCOL DISPATCHER. A protocol function requirement with a bare
   *   effect specifier imposes no bound; the dispatcher's effect set is the
   *   union of the inferred effects of the registered conforming
   *   implementations, which changes as conformances register
   *   (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B, "Changing a field is an
   *   effect"). `engine-protocols.ts` installs a deriver computing that
   *   union.
   * - A LAMBDA-BACKED definition whose body inference consulted such a
   *   derived union, directly or through a callee. Its install-time effect
   *   stamp would go stale the moment a later conformance widens the union,
   *   so it re-runs its own body inference instead of freezing.
   *
   * The closure owns its memoization — version-stamped on the engine's
   * `_conformanceVersion` and `_callableVersion` (and, for a lambda-backed
   * definition, `_staticCheckEpoch`) — and its own re-entrancy
   * guard; nothing here caches its result beyond the `_effects` it installs.
   * The getters apply what it returns through {@link _setEffects}, so
   * `_effects` and the signature's arrow stay in lockstep. */
  _deriveEffects: (() => EffectSet | undefined) | undefined = undefined;

  /** True while `installRebuiltLiteral()` (`literal-installation.ts`) re-derives
   * this definition from its literal. @internal */
  _rederiving = false;

  /** The literal of this definition as written, when it was given as MathJSON
   * (`_lambdaLiteral` is then the bound literal). An inferred signature is
   * derived from it, and stays when a repair or an extension installs the
   * bound literal: a signature derived from the bound literal would refuse
   * values that the first one accepts. @internal */
  _writtenLiteral?: Expression;

  /** True when the declared effects contract of this definition was
   * installed over a head that had no definition (the walk saw an
   * unresolved head): it is trusted, and a re-derivation keeps it so and
   * does not check it. @internal */
  _contractTrusted = false;

  /** Re-evaluate {@link _deriveEffects}, if any, and install its result.
   *
   * Called at the top of every getter whose answer depends on the effect set
   * ({@link effects}, {@link pure}, {@link drawsRandom}, {@link signature}).
   * The no-deriver fast path is one field test. */
  private _refreshDerivedEffects(): void {
    const derive = this._deriveEffects;
    if (derive === undefined) return;
    const derived = derive();
    if (!sameEffectSetSpelling(derived, this._effects))
      this._setEffects(derived);
  }

  // History of writes to this definition's signature — the operator-side
  // analog of `BoxedValueDefinition._typeProvenance` (see
  // `TypeProvenanceEntry` in `types-definitions.ts`). Declared upfront for
  // shape stability; allocated on the first recorded write. NOT a
  // user-definition key (`OPERATOR_DEF_KEYS` above): it is engine-written
  // state, never supplied by a definition author.
  _typeProvenance: TypeProvenanceEntry[] | undefined = undefined;

  /** See `OperatorDefinition._derivedSignature`. */
  _derivedSignature = false;

  /** A counter that increases at each change of this definition in place:
   * an update of its handlers or flags (`_update`), a write of its
   * signature (`_setSignature`), and a restore of a snapshot. A call of a
   * user function records this counter, with the identity of the
   * definition, when it is boxed (`BoxedFunction._calleeStamp`). When either
   * one is different when the type of the call is read or when the call is
   * evaluated, the call is boxed again against the definition as it is now.
   * The counter is never restored: a restore increases it, because a check
   * that runs without need costs only time, and a check that does not run
   * gives an out-of-date answer.
   * @internal */
  _writeVersion = 0;

  /** See `OperatorDefinition._validationSignature`. */
  _validationSignature: Type | undefined = undefined;

  /** True when the definition binds a local that a `Declare` statement
   * initializes (`markLocalBinding()`): the default-`!scope` ceiling does
   * not apply to it, as to a local declared with a value.
   * @internal */
  _bindsLocal = false;

  /** True if this operator definition was created from a user-defined
   * function literal (e.g. via `ce.assign('f', ce.parse('x \\mapsto x^2'))`).
   * @internal
   */
  _isLambda = false;

  /** When this operator definition was created from a user-defined function
   * literal (`_isLambda === true`), this holds the boxed `Function` literal
   * it was built from. Lets a *bare* symbol bound to this definition resolve
   * to a first-class function value in value position (e.g. returning a
   * locally-defined `helper` from a function body so it can escape its
   * defining scope). `undefined` for built-in operators.
   * @internal
   */
  _lambdaLiteral?: Expression;

  /** True if this operator definition is a user MULTI-CLAUSE function — a set
   * of `f(0) = …`, `f(n) = …` clauses installed by `defineFunctionClause`
   * (`multi-clause.ts`), dispatched at call time by clause selection. Set at
   * install time, alongside the clause-storage marker.
   *
   * Read by `isUserFunctionDef()` (`boxed-function.ts`): a multi-clause
   * function is user code exactly like a function-literal one (`_isLambda`),
   * so its arguments bind as those of a function literal do (P1 to P3 of
   * `docs/plans/2026-11-28-parameter-binding-model.md`): a collection
   * argument maps only at a parameter declared `broadcastable<T>`. Hold
   * (`lazy`) and binder (`scoped`) definitions are excluded by
   * the predicate, not by this flag: their operands are expressions/symbols,
   * never elements to map over.
   * @internal
   */
  _isMultiClause = false;

  /** Public, traversable view of a user-defined function literal: its
   * parameters and body. `undefined` for built-in operators. Backed by the
   * internal `_lambdaLiteral`. */
  get lambda(): LambdaDefinition | undefined {
    const literal = this._lambdaLiteral;
    if (literal === undefined || !isFunction(literal, 'Function'))
      return undefined;
    // The stored literal is canonical, unless its body is invalid when it is
    // bound (see `_update()`). Such a literal is canonicalized here, so that a
    // consumer of the body gets a canonical, scoped expression in all cases.
    const canonical = literal.canonical;
    if (!isFunction(canonical, 'Function')) return undefined;
    const body = functionLiteralBody(canonical);
    if (body === undefined) return undefined;
    return { parameters: functionLiteralParameters(canonical), body };
  }

  type?: OperatorTypeHandlerOnTypes;

  sgn?: (
    ops: ReadonlyArray<Expression>,
    options: { engine: ComputeEngine }
  ) => Sign | undefined;

  /** See `OperatorDefinition.eq` (types-definitions.ts) for `prover`. */
  eq?: (a: Expression, b: Expression, prover?: boolean) => boolean | undefined;
  neq?: (a: Expression, b: Expression) => boolean | undefined;

  /** The eager producer's enumerability precondition — see the
   * `canEnumerate` contract on `OperatorDefinition` (types-definitions.ts). */
  canEnumerate?: (expr: Expression) => boolean | undefined;

  /** The eager producer's element count — see the `elementCount` contract on
   * `OperatorDefinition` (types-definitions.ts). */
  elementCount?: (expr: Expression) => number | undefined;

  /** The eager producer's element read — see the `elementAt` contract on
   * `OperatorDefinition` (types-definitions.ts). */
  elementAt?: (expr: Expression, index: number) => Expression | undefined;

  /** Use-driven element inference — see the `inferOperandTypes` contract on
   * `OperatorDefinition` (types-definitions.ts). */
  inferOperandTypes?: (
    ops: ReadonlyArray<Expression>,
    requirement: Type
  ) => ReadonlyArray<Type | { readonly replace: Type } | undefined> | undefined;

  even?: (
    ops: ReadonlyArray<Expression>,
    options: { engine: ComputeEngine }
  ) => boolean | undefined;

  canonical?: (
    ops: ReadonlyArray<Expression>,
    options: { engine: ComputeEngine; scope: Scope | undefined }
  ) => Expression | null;

  evaluate?: (
    ops: ReadonlyArray<Expression>,
    options: EvaluateHandlerOptions
  ) => Expression | undefined;

  evaluateAsync?: (
    ops: ReadonlyArray<Expression>,
    options: EvaluateHandlerOptions
  ) => Promise<Expression | undefined>;

  evaluateMod?: EvaluateModHandler;

  evalDimension?: (
    ops: ReadonlyArray<Expression>,
    options: Partial<EvaluateOptions> & { engine: ComputeEngine }
  ) => Expression;

  compile?: OperatorCompileHandler;

  /** The partial derivatives of the operator, as given by the `derivative`
   * key of its definition: an array of function literals, one for each
   * argument, or a handler. Read by `differentiate()`
   * (`symbolic/derivative.ts`). See `OperatorDerivative`
   * (`types-definitions.ts`). */
  derivative?: OperatorDerivative;

  /** The scope in which `derivative` was given, for the names in its function
   * literals. The literals are bound each time they are used, not when the
   * operator is declared: they can call a function that is declared later.
   * @internal */
  _derivativeScope?: Scope;

  collection?: CollectionHandlers;

  /** The arithmetic of the value kind this operator constructs (the
   * `arithmetic` field of its definition). Stored as given; the kind
   * registry of the engine (`value-kinds.ts`) holds the checked
   * registration that dispatch reads. */
  arithmetic?: ArithmeticDefinition;

  /** The accessor pair installed as each instance's OWN `signature` property.
   * A single shared descriptor object, so every instance takes the same
   * hidden-class transition and reads stay monomorphic. */
  private static readonly _SIGNATURE_DESCRIPTOR: PropertyDescriptor = {
    enumerable: true,
    configurable: true,
    get(this: _BoxedOperatorDefinition): BoxedType {
      // A spread copies `_signature` before it reads this accessor, and the
      // refresh can replace `_signature`.
      const stored = this._signature;
      this._refreshDerivedEffects();
      const signature =
        this._signatureSkeleton !== undefined
          ? this._deriveSignature()
          : this._signature;
      if (signature !== stored) DERIVED_SIGNATURES.set(signature, stored);
      return signature;
    },
    set(this: _BoxedOperatorDefinition, value: BoxedType) {
      // The public accessor keeps its type-valued shape and delegates to the
      // thunk API, so no write can bypass the fact-blind bracket. A function
      // is never a signature, so one arriving here is a thunk handed to the
      // wrong entry point.
      if (typeof value === 'function')
        throw new Error(
          `The signature of \`${this.name}\` was set to a function. Use \`_setSignature()\` to compute a signature inside the write's fact-blind bracket.`
        );
      // An explicit signature: check and box the default values of its
      // parameters before it is installed.
      installParameterDefaults(
        this.engine,
        this,
        `Operator Definition \`${this.name}\``,
        value.type
      );
      this._setSignature(() => value);
      // Report the write, so that values cached against the engine's cache
      // generation (the type of an application of this operator) are
      // computed again. `_setSignature()` reports no event, because each
      // internal caller reports its own event. The definition stays an
      // operator definition, so it is callable before and after the write.
      this.engine._noteStateEvent({
        kind: 'type-write',
        callableBefore: true,
        callableAfter: true,
      });
    },
  };

  /** The declared signature as written, when it has `unknown` slots
   * (`hasSignaturePlaceholder`) and this definition holds a user lambda
   * assigned under it. The signature this definition reports is then
   * derived on each read: the stored signature with the skeleton's
   * placeholder slots refined again from the lambda's CURRENT type
   * (`refineDeclaredPlaceholders`), so the result slot follows the body when
   * a head that the body calls is bound later. Set only by the assignment
   * that installs the lambda (`engine-declarations.ts`); an explicit
   * signature write through {@link _update} clears it. `undefined` for every
   * other definition.
   * @internal */
  _signatureSkeleton: Type | undefined = undefined;

  /** Memo of {@link _deriveSignature}, keyed on the identities of the stored
   * signature, the skeleton and the lambda's type object. It is not state:
   * a change of any key makes the memo miss. */
  private _signatureMemo:
    | {
        stored: BoxedType;
        skeleton: Type;
        literal: Expression;
        lambdaType: string;
        versions: string;
        /** The home scopes of the declared functions the body calls,
         * transitively (`collectCalleeHomes`), and the declarations counted
         * along their chains when the result was derived. */
        calleeHomes: HomeScope[];
        calleeCount: number;
        type: BoxedType;
      }
    | undefined = undefined;

  /** True while {@link _deriveSignature} reads the lambda's type. A
   * transient re-entrancy guard, not state. */
  private _derivingSignature = false;

  /** The result type a RECURSIVE call of this function reads while
   * {@link _deriveSignature} runs its fixpoint: the re-entrant read answers
   * the stored signature with its result slot replaced by this type. It is
   * `undefined` outside the fixpoint, where the re-entrant read answers the
   * stored signature unchanged. Transient, not state. */
  private _recursionResult: Type | undefined = undefined;

  /** The stored signature with its result slot replaced by the current
   * recursion candidate, for a re-entrant read (see
   * {@link _recursionResult}). */
  private _recursiveReadSignature(): BoxedType {
    const stored = this._signature;
    const candidate = this._recursionResult;
    if (candidate === undefined) return stored;
    return new BoxedType(
      withSignatureResult(stored.type, candidate),
      this.engine._typeResolver
    );
  }

  private _deriveSignature(): BoxedType {
    const stored = this._signature;
    const skeleton = this._signatureSkeleton;
    const literal = this._lambdaLiteral;
    if (
      skeleton === undefined ||
      literal === undefined ||
      !this._isLambda ||
      this.inferredSignature
    )
      return stored;
    // A recursive body reads this signature while the lambda's type is
    // computed. The re-entrant read gets the stored signature (or, inside
    // the recursion fixpoint below, the stored signature with the current
    // candidate as its result) and is not memoized, so the cycle stops after
    // one level.
    if (this._derivingSignature) {
      noteReentrantSignatureRead(this);
      return this._recursiveReadSignature();
    }
    // A function of a cycle of calls is derived with the other functions of
    // the cycle (`groupSignature`, `signature-group.ts`).
    const member = this._signatureGroupMember();
    if (member !== undefined) {
      const grouped = groupSignature(this.engine, member);
      if (grouped !== undefined) return grouped;
    }
    const frame = beginSignatureDerivation(this);
    try {
      return this._deriveSignatureOnce(stored, skeleton, literal, frame);
    } finally {
      endSignatureDerivation(frame);
    }
  }

  /**
   * This definition as a member of a group derivation
   * (`signature-group.ts`), or `undefined` when its signature result is
   * not derived from a lambda literal: the signature skeleton must have the
   * result `unknown` and as many slots as the stored signature, and the
   * literal a home scope, where the group types its body afresh.
   * @internal
   */
  _signatureGroupMember(): SignatureGroupMember | undefined {
    const stored = this._signature;
    const skeleton = this._signatureSkeleton;
    const literal = this._lambdaLiteral;
    if (
      skeleton === undefined ||
      literal === undefined ||
      !this._isLambda ||
      this.inferredSignature ||
      typeof skeleton !== 'object' ||
      skeleton.kind !== 'signature' ||
      skeleton.result !== 'unknown' ||
      !hasHomeScope(literal)
    )
      return undefined;
    const t = stored.type;
    if (
      typeof t !== 'object' ||
      t.kind !== 'signature' ||
      (t.args?.length ?? 0) !== (skeleton.args?.length ?? 0)
    )
      return undefined;
    return {
      owner: this,
      name: this.name,
      literal,
      skeleton,
      recorded: stored,
      enter: (candidate) => {
        this._derivingSignature = true;
        this._recursionResult = candidate;
      },
      leave: () => {
        this._derivingSignature = false;
        this._recursionResult = undefined;
      },
      build: (literalType, result) => {
        // The placeholders are put back into the stored signature, which
        // keeps the effect specifier, then refined, as in
        // `_deriveSignatureOnce`.
        const base: FunctionSignature = { ...t, result: 'unknown' };
        if (t.args !== undefined)
          base.args = t.args.map((a, i) =>
            skeleton.args?.[i]?.type === 'unknown'
              ? { ...a, type: 'unknown' }
              : a
          );
        return new BoxedType(
          refineDeclaredPlaceholders(
            base,
            withSignatureResult(literalType.type, result)
          ),
          this.engine._typeResolver
        );
      },
      noted: (type, homes) => this._noted(type, homes),
      freeDefinitions: () => [],
    };
  }

  /** The body of {@link _deriveSignature}, run inside the derivation frame
   * `frame` (`beginSignatureDerivation`). */
  private _deriveSignatureOnce(
    stored: BoxedType,
    skeleton: Type,
    literal: Expression,
    frame: SignatureDerivationFrame
  ): BoxedType {
    let lambdaType: BoxedType;
    this._derivingSignature = true;
    try {
      lambdaType = literal.type;
    } finally {
      this._derivingSignature = false;
    }
    // The memo keys on the lambda's type by CONTENT: the object is rebuilt
    // whenever the cache generation moves, which the computation below does
    // itself. It also keys on the engine versions that move when the result
    // under the declared parameter types (below) can change, read AFTER the
    // computation so that its own declarations are included
    // (`declaredResultMemoKey`). Without both, the memo never hit, and every
    // read re-boxed the body and the bodies of the functions it calls.
    const lambdaTypeKey = typeToString(lambdaType.type);
    const memo = this._signatureMemo;
    if (
      memo !== undefined &&
      memo.stored === stored &&
      memo.skeleton === skeleton &&
      memo.literal === literal &&
      memo.lambdaType === lambdaTypeKey &&
      memo.versions === declaredResultMemoKey(this.engine, literal) &&
      calleeHomesDeclarationCount(memo.calleeHomes) === memo.calleeCount
    )
      return this._noted(memo.type, memo.calleeHomes);
    const t = stored.type;
    let type = stored;
    // The home scopes of the declared functions the body calls, recorded
    // while the result under the declared parameter types is derived
    // (`collectCalleeHomes`).
    let calleeHomes: HomeScope[] = [];
    if (
      typeof t === 'object' &&
      t.kind === 'signature' &&
      typeof skeleton === 'object' &&
      skeleton.kind === 'signature' &&
      (t.args?.length ?? 0) === (skeleton.args?.length ?? 0)
    ) {
      // Put the placeholders back into the stored signature, which keeps the
      // effect specifier the definition maintains, then refine them again
      // from the lambda.
      const base: FunctionSignature = {
        ...t,
        result: skeleton.result === 'unknown' ? 'unknown' : t.result,
      };
      if (t.args !== undefined)
        base.args = t.args.map((a, i) =>
          skeleton.args?.[i]?.type === 'unknown' ? { ...a, type: 'unknown' } : a
        );
      // When the lambda gives no evidence for a slot, the slot reads
      // `unknown` again: the answer is `base`, never an older refinement.
      // The lambda reads its scalar parameters as `unknown`; its result
      // under the DECLARED parameter types is the accurate one to report
      // (`resultUnderDeclaredParameters`). Computing it boxes the body
      // again, and a recursive body reads this signature: the guard makes
      // that read answer the stored signature, as for the lambda's type
      // above. Without it, each level boxed the body again, without end.
      let typedResult: Type | undefined;
      this._derivingSignature = true;
      try {
        ({ result: typedResult, homes: calleeHomes } = collectCalleeHomes(() =>
          resultUnderDeclaredParameters(this.engine, literal, skeleton)
        ));
      } finally {
        this._derivingSignature = false;
      }
      // A self-recursive body whose result is an abstract collection is
      // re-typed under the hypothesis that the result is a list, and the
      // hypothesis is kept only when that pass bears it out
      // (`verifiedListHypothesis`, which explains the rule). The re-entrant
      // read of a recursive call answers the hypothesis through
      // `_recursionResult`.
      const verified = verifiedListHypothesis(
        this.engine,
        literal,
        skeleton,
        this.name,
        typedResult ?? functionResult(lambdaType.type),
        (candidate, thunk) => {
          this._recursionResult = candidate;
          this._derivingSignature = true;
          try {
            return thunk();
          } finally {
            this._derivingSignature = false;
            this._recursionResult = undefined;
          }
        }
      );
      if (verified !== undefined) {
        typedResult = verified.result;
        calleeHomes = verified.homes;
      }
      type = new BoxedType(
        refineDeclaredPlaceholders(
          base,
          typedResult === undefined
            ? lambdaType.type
            : withSignatureResult(lambdaType.type, typedResult)
        ),
        this.engine._typeResolver
      );
    }
    // Not stored while a result may be discarded (`_resultMayBeDiscarded()`):
    // the static check puts back the definitions it wrote by raw writes that
    // advance no counter of the key, and a trial reads its own environment
    // first, so a result computed then would still match after (the memo of
    // `_makeLiteralEffectsDeriver()` keys on the static-check epoch, and does
    // not stamp in a trial, for the same reason).
    // Nor while a list-hypothesis pass of any definition runs: this
    // derivation may have read a hypothesis that is then refuted
    // (`inListHypothesisPass`). Nor when it read the provisional signature
    // of a function whose own derivation was still running
    // (`noteReentrantSignatureRead`).
    if (
      !this.engine._resultMayBeDiscarded() &&
      !inListHypothesisPass() &&
      !frame.tainted
    )
      this._signatureMemo = {
        stored,
        skeleton,
        literal,
        lambdaType: lambdaTypeKey,
        versions: declaredResultMemoKey(this.engine, literal),
        calleeHomes,
        calleeCount: calleeHomesDeclarationCount(calleeHomes),
        type,
      };
    return this._noted(type, calleeHomes);
  }

  /**
   * Refine the INFERRED signature of a self-recursive function literal whose
   * result is an abstract collection: the body is typed again under the
   * hypothesis that the result is a list, as for a declared placeholder
   * signature (`_deriveSignature`), and the hypothesis is kept only when
   * that pass bears it out (`verifiedListHypothesis`, which explains the
   * rule). During the pass, a recursive call reads this signature with the
   * candidate as its result.
   *
   * Without it, `G := (n, K) ↦ …join([n], G(n + 1, K))` assigned to an
   * undeclared name was typed `-> collection<number>`: the recursive call
   * is typed `unknown`, and an `unknown` operand of `Join` may hold a set.
   *
   * The caller installs this definition in its binding record first: the
   * recursive call of the body must resolve to this definition. Nothing is
   * written when the hypothesis does not apply or is refuted. The caller
   * reports the state event of the installation.
   * @internal
   */
  _refineRecursiveListResult(): void {
    const literal = this._lambdaLiteral;
    if (!this._isLambda || !this.inferredSignature || literal === undefined)
      return;
    const t = this._signature.type;
    if (typeof t !== 'object' || t.kind !== 'signature') return;
    const verified = verifiedListHypothesis(
      this.engine,
      literal,
      { ...t, result: 'unknown' },
      this.name,
      t.result,
      (candidate, thunk) => {
        const saved = this._signature;
        this._signature = new BoxedType(
          withSignatureResult(t, candidate),
          this.engine._typeResolver
        );
        try {
          return thunk();
        } finally {
          this._signature = saved;
        }
      }
    );
    if (verified === undefined) return;
    this._setSignature(
      () =>
        new BoxedType(
          withSignatureResult(t, verified.result),
          this.engine._typeResolver
        )
    );
  }

  /**
   * Refine again the inferred signatures of the other functions of the
   * cycle of calls of this function (`cycleMemberDefinitions`), as
   * {@link _refineRecursiveListResult} does for this one.
   *
   * A function installed before the other functions of its cycle exist is
   * not recursive yet, so its inferred signature is not verified then. With
   * `ha := n ↦ Map(x ↦ If(x < 1, 0, hb(x − 1)), [n])` assigned before
   * `hb := n ↦ Map(x ↦ If(x < 1, 0, ha(x − 1)), [n])`, `ha` kept
   * `-> list<number>`, and `ha(1)` is `[[0]]` (CE-479). The caller calls this
   * after it installed this definition, and reports the state event of the
   * installation.
   * @internal
   */
  _refineRecursiveCycleMembers(): void {
    const literal = this._lambdaLiteral;
    if (!this._isLambda || literal === undefined) return;
    for (const def of cycleMemberDefinitions(literal, this.name))
      if (def instanceof _BoxedOperatorDefinition && def !== this)
        def._refineRecursiveListResult();
  }

  /** The signature inferred from the function literal `boxedFn`, for a
   * definition with no declared signature (`inferredSignature`). Read inside
   * `_setSignature()`, whose bracket hides the assumptions. */
  private _inferredLambdaSignature(
    boxedFn: Expression & FunctionInterface
  ): BoxedType {
    // A literal with no parameter list whose body has anonymous
    // parameters (`_`, `_1`, `_2`, …) takes one argument for each of
    // them, as its application does (`canonicalFunctionLiteral()`
    // makes them the parameters): the handler `_ + 1` has the
    // signature `(unknown) -> unknown`, not `() -> unknown`, so that a
    // caller that reads the declared counts (`EvaluateAt`) can trust
    // them.
    const [body, params] =
      boxedFn.nops === 1
        ? anonymousParameters(boxedFn.ops[0])
        : [boxedFn.ops[0], boxedFn.ops.slice(1)];
    // The signature is assembled as a Type OBJECT, never as a string
    // that is re-parsed: a body type may REFERENCE a type declared
    // inside the body's own scope
    // (`function f(a) { type inner = …; inner(a, a) }`), and that name
    // is not resolvable from the declaration site the definition is
    // installed at — serializing it to `"(unknown) -> inner"` and
    // re-parsing here threw "Unknown type". The `TypeReference` object
    // carries its own `def`, so it stays usable wherever it escapes to.
    //
    // A REST parameter (`f(a, ...rest) = …`) has no positional slot: it
    // absorbs every argument from its own position onwards, so it is cut
    // from the argument list here and re-enters as the variadic tail —
    // the same shape the literal's own arrow carries
    // (`restParameterSignatureTail`). Counting it as one ordinary slot
    // gave an assigned `(a, ...rest) => Length(rest)` the arrow
    // `(unknown, unknown) -> integer`, a fixed arity the function does
    // not have.
    const restAt = restParameterIndex(params);
    const fixedParams = restAt < 0 ? params : params.slice(0, restAt);
    const slots = fixedParams.map((p) =>
      inferredParameterSlot(p, body, 'definition')
    );
    const signature: Type = {
      kind: 'signature',
      // The inferred slots type the body only. An unannotated parameter
      // binds its argument whole, and an optional slot keeps its default.
      ...signatureArgumentsOfSlots(params, slots),
      ...restParameterSignatureTail(params),
      // A parameter of type `unknown` in a cell of a list literal is a
      // cell of unknown type here, not a number, as in the literal's
      // own arrow: `f(x) := [x]` has the result `list`
      // (`signatureResultType`). A `Return` before the last statement
      // is joined into the result, as in the literal's own arrow
      // (`joinEarlyReturnTypes`): `g(y) := Block(If(y > 1,
      // Return((y, y))), y + 1)` returns a pair for `y = 2`, so its
      // result is `number | tuple<number, number>`, not `number`.
      // A slot that takes a collection the body was not typed with
      // joins the body's result under it (`liftedSlotsResult`,
      // CE-1701).
      result: liftedSlotsResult(
        boxedFn,
        slots,
        joinEarlyReturnTypes(
          body,
          slots,
          signatureResultType(body, params, body.type.type)
        )
      ),
    };
    return new BoxedType(signature, this.engine._typeResolver);
  }

  /**
   * Derive the result of the signature again from the function literal of
   * this definition, after a later program declared again a variable that
   * the body reads (`rederiveReadersOfRedeclared()`, `library/redeclaration.ts`).
   * A call of the function runs the body with the new variable, so the
   * result type that the earlier variable gave no longer describes the
   * call: with `let x = 3` and `function g(n: integer) { if n == 1 { x }
   * else { 0 } }`, then `let x = [1, 2]` in a later program, `g(1)` is
   * `[1, 2]`, and the result is now `integer | list<number>`, as when `g`
   * is defined after the new `x`.
   *
   * An inferred signature is inferred again whole, as at the install. A
   * signature derived from an annotated literal (`_derivedSignature`) takes
   * the result of the literal's type: its parameter slots are the
   * annotations of the literal. A result that the literal states
   * (`-> number`), a declared signature and a signature that follows a
   * declaration with placeholders (`_signatureSkeleton`) are not changed: the
   * first two are contracts, and the last is derived when it is read. A
   * literal that states only its effects (`function g() scope { x }`) has an
   * inferred result, and follows. A generic signature is not changed.
   *
   * Refresh inferred locals in declaration order before reading the result.
   *
   * `recursive` is `true` for a function of a cycle of calls: a signature
   * with placeholders then stores the result it derives, as the seed of its
   * recursive reads (`_rederiveRecursionSeed()`).
   *
   * Returns `true` when the signature changed. The caller reports the
   * state event.
   * @internal
   */
  _rederiveLambdaResult(
    refresh: (literal: Expression) => void,
    recursive = false
  ): boolean {
    const literal = this._lambdaLiteral;
    if (!isFunction(literal, 'Function')) return false;
    if (
      recursive &&
      this._signatureSkeleton !== undefined &&
      this._signatureGroupMember() !== undefined
    )
      return this._rederiveRecursionSeed(refresh, literal);
    if (!this._resultFollowsLiteral(literal)) return false;
    // A result cleared by `_clearRecursiveResult()` is compared with the
    // signature it replaced. The saved signature is kept until the new one
    // is written, so that `_restoreClearedResult()` puts it back after a
    // throw.
    const cleared = this._clearedSignature;
    const before = cleared ?? this._signature;
    refresh(literal);
    if (this.inferredSignature) {
      this._setSignature(() => this._inferredLambdaSignature(literal));
      this._clearedSignature = undefined;
      // A list-building recursion is typed again under the list hypothesis,
      // as after the install: its recursive call read the cleared result.
      this._refineRecursiveListResult();
      // The inferred arrow has no effects: the effects of the definition are
      // put back on it, as after the install.
      this._resyncEffects();
    } else {
      const result = functionResult(literal.type.type);
      const t = this._signature.type;
      if (
        result === undefined ||
        typeof t !== 'object' ||
        t.kind !== 'signature'
      ) {
        this._restoreClearedResult();
        return false;
      }
      this._setSignature(
        () =>
          new BoxedType(
            withSignatureResult(t, result),
            this.engine._typeResolver
          )
      );
      this._clearedSignature = undefined;
    }
    // The types of the bindings that the body reads now, for the check of
    // a later call (`capturedTypesWidened()`).
    noteDefinitionCapturedTypes(this, literal);
    return typeToString(this._signature.type) !== typeToString(before.type);
  }

  /**
   * Derive the inferred effects of this definition from its function literal
   * at each read from now on ({@link _deriveEffects}), after a later program
   * declared again a name that the body reads. The set inferred at the
   * install describes the earlier function, and the new name is a variable,
   * whose function an assignment can replace. Effects that the definition
   * states are not changed.
   *
   * Returns `true` when the definition did not derive its effects before: its
   * callers then need the same.
   * @internal
   */
  _followEffectsOfLiteral(): boolean {
    const literal = this._lambdaLiteral;
    if (
      this._deriveEffects !== undefined ||
      this.effectsDeclared ||
      this._purityStated ||
      !this._isLambda ||
      !isFunction(literal, 'Function')
    )
      return false;
    beforeDefinitionWrite(this);
    this._deriveEffects = this._makeLiteralEffectsDeriver(
      literal,
      this.readsRandomFrame !== true
    );
    return true;
  }

  /** The signature that {@link _clearRecursiveResult} replaced, until the
   * next {@link _rederiveLambdaResult} reads it. Transient, not state. */
  private _clearedSignature: BoxedType | undefined = undefined;

  /**
   * Set the result of the signature to `unknown` before
   * {@link _rederiveLambdaResult} derives it again, as a fresh definition
   * starts: a recursive call of the body then reads `unknown`, and not the
   * result that the earlier binding of a variable gave. Without it, after
   * `let x = 3` and `function g(n: integer) { if n == 0 { x } else {
   * g(n - 1) } }`, a later `let x = [1, 2]` joined the earlier result
   * `number` into the new one, and `g` had the result
   * `list<number> | number` (CE-3597). The caller calls this once for each
   * function of a cycle of calls, before the first call of
   * {@link _rederiveLambdaResult}, which compares the new signature with
   * the one replaced here, and then calls {@link _restoreClearedResult},
   * which puts it back when the derivation did not write a signature.
   *
   * Returns `true` when the result was cleared. The caller reports the
   * state event.
   * @internal
   */
  _clearRecursiveResult(): boolean {
    const literal = this._lambdaLiteral;
    if (
      !isFunction(literal, 'Function') ||
      (!this._resultFollowsLiteral(literal) &&
        this._signatureGroupMember() === undefined)
    )
      return false;
    const stored = this._signature;
    const t = stored.type;
    if (typeof t !== 'object' || t.kind !== 'signature') return false;
    this._clearedSignature = stored;
    this._setSignature(
      () =>
        new BoxedType(
          withSignatureResult(t, 'unknown'),
          this.engine._typeResolver
        )
    );
    return true;
  }

  /**
   * The part of {@link _rederiveLambdaResult} for a signature with
   * placeholders (`_signatureSkeleton`), whose result is derived when it is
   * read (`_deriveSignature()`). There, a recursive call reads the stored
   * signature, which {@link _clearRecursiveResult} has given the result
   * `unknown` before the first derivation. The derived result is then
   * stored, as the next recursive read starts from it. With
   * `function k(n: integer) { if n == 0 { f() } else { k(n - 1) } }`
   * defined before `function f() { x }`, the stored `-> number` that
   * `let x = 3` gave made `k` read `-> list<number> | number` after
   * `let x = [1, 2]`.
   */
  private _rederiveRecursionSeed(
    refresh: (literal: Expression) => void,
    literal: Expression
  ): boolean {
    const t = (this._clearedSignature ?? this._signature).type;
    refresh(literal);
    const result = functionResult(this.signature.type);
    if (
      result === undefined ||
      typeof t !== 'object' ||
      t.kind !== 'signature'
    ) {
      this._restoreClearedResult();
      return false;
    }
    this._setSignature(
      () =>
        new BoxedType(withSignatureResult(t, result), this.engine._typeResolver)
    );
    this._clearedSignature = undefined;
    noteDefinitionCapturedTypes(this, literal);
    return (
      typeToString(result) !== typeToString(functionResult(t) ?? 'unknown')
    );
  }

  /** Put back the signature that {@link _clearRecursiveResult} replaced,
   * when {@link _rederiveLambdaResult} has not read it. Returns `true` when
   * the signature was put back.
   * @internal */
  _restoreClearedResult(): boolean {
    const cleared = this._clearedSignature;
    if (cleared === undefined) return false;
    this._clearedSignature = undefined;
    this._setSignature(() => cleared);
    return true;
  }

  /** True when the result of the signature is derived from the function
   * literal of this definition (`_rederiveLambdaResult()`): an inferred
   * signature, or a signature derived from an annotated literal that states
   * no result and no type parameter. */
  private _resultFollowsLiteral(literal: Expression): boolean {
    if (!this._isLambda || this._signatureSkeleton !== undefined) return false;
    if (this.inferredSignature) return this._writtenLiteral === undefined;
    return (
      this._derivedSignature &&
      !this._signature.isPolymorphic &&
      functionLiteralReturnType(literal) === undefined &&
      (functionLiteralDeclaredSignature(literal)?.typeParams?.length ?? 0) === 0
    );
  }

  /** `type`, after recording this function's home scope and the home scopes
   * its derived result depends on (`calleeHomes`) for a derivation of
   * another declared function that reads this signature
   * (`noteCalleeHomes`). */
  private _noted(
    type: BoxedType,
    calleeHomes: readonly HomeScope[]
  ): BoxedType {
    const literal = this._lambdaLiteral;
    if (literal !== undefined) noteCalleeHomes(literal, calleeHomes);
    return type;
  }

  /** Write this definition's signature, deriving it with the assumptions
   * hidden.
   *
   * A signature is a CONTRACT: `assume(p > 3); f := x ↦ (p > 2)` must store
   * `(unknown) -> boolean`, not the `-> true` the fact would prove, because
   * the next statement can retract the fact while the stored signature stays
   * (`docs/plans/2026-08-29-assumptions-as-facts-type.md` §2.4). The thunk
   * runs inside the bracket with the write, so the derivation and the write
   * see the same, fact-free, state.
   *
   * This method reports no state event: the caller reports the event that
   * fits the write. The public `signature` setter reports a `type-write`
   * event.
   * @internal */
  _setSignature(thunk: () => BoxedType): void {
    beforeDefinitionWrite(this);
    this.engine._withoutFacts(() => {
      this._signature = thunk();
    });
    this._writeVersion += 1;
  }

  /** True while the constructor of a deferred library definition runs
   * `_update()`: the `operands` probes then get `undefined` placeholders
   * (`buildDeferredLibraryOperator()`). A later update of the definition
   * probes with `Nothing`, as an update of an eager definition does. */
  private _installTimeProbes = false;

  constructor(
    ce: ComputeEngine,
    name: string,
    def: OperatorDefinition,
    options?: { installTimeProbes?: boolean }
  ) {
    noteDefinitionCreated(ce, this);
    Object.defineProperty(
      this,
      'effectsDeclared',
      _BoxedOperatorDefinition._EFFECTS_DECLARED
    );
    Object.defineProperty(
      this,
      'signature',
      _BoxedOperatorDefinition._SIGNATURE_DESCRIPTOR
    );
    this.name = name;
    this.#engine = ce;

    if (def.signature) {
      this.inferredSignature = false;
      const signature = new BoxedType(
        normalizeSignatureField(def.signature),
        ce._typeResolver
      );
      // A parameter of a declared signature may not name the marker
      // `missing`: `Missing` is a result only (`declaredTypeNamesMissing()`).
      // The same channel as a signature that does not parse: it throws.
      if (declaredTypeNamesMissing(signature.type))
        throw new Error(
          `Operator \`${name}\`: the signature \`${signature.toString()}\` is invalid: ${DECLARED_MISSING_MESSAGE}`
        );
      this._setSignature(() => signature);
    } else {
      const signature = new BoxedType('(any*) -> unknown');
      this._setSignature(() => signature);
    }

    // Set at construction: `updateDef()` derives the callers of `name` again
    // right after it builds this definition, and they read
    // `isUserFunctionDefinition` (`wholeCollectionSlotArm()`,
    // `effects-inference.ts`).
    if (def._isMultiClause === true) this._isMultiClause = true;
    this._installTimeProbes = options?.installTimeProbes === true;
    this._update(def);
    this._installTimeProbes = false;
  }

  /** For debugging */
  toJSON() {
    const result: Record<string, unknown> = { name: this.name };
    if (this.wikidata) result.wikidata = this.wikidata;
    if (this.description) result.description = this.description;
    if (this.keywords) result.keywords = this.keywords;
    if (this.examples) result.examples = this.examples;
    if (this.parameters) result.parameters = this.parameters;
    if (this.url) result.url = this.url;
    result.broadcastExemptions = this.broadcastExemptions;
    result.associative = this.associative;
    result.commutative = this.commutative;
    // Only an EXPLICIT commutativeMatch is cloned; a derived one keeps
    // deriving from `commutative` in the clone.
    if (this._commutativeMatch !== undefined)
      result.commutativeMatch = this._commutativeMatch;
    result.idempotent = this.idempotent;
    result.involution = this.involution;
    result.pure = this.pure;
    result.drawsRandom = this.drawsRandom;
    result.readsRandomFrame = this.readsRandomFrame;
    result.lazy = this.lazy;
    result.complexity = this.complexity;
    result.scoped = this.scoped;
    // R-D5: GROUND display — see `typeToDisplayString`.
    result.signature = typeToString(this.signature.type);
    result.inferredSignature = this.inferredSignature;

    if (this.collection) result.collection = this.collection;

    return result;
  }

  /**
   * The *resolved* missing-value behavior (§3.A of the missing-value typing
   * design). Computed from the declared `missingBehavior` flag of
   * {@link OperatorDefinitionFlags} and the current signature.
   *
   * The signature-derived answer is memoized against the IDENTITY of the
   * signature type object and the `inferredSignature` flag. A signature
   * mutation (`_update()`, `BoxedFunction._infer()`) replaces that object,
   * so it is still reflected immediately; what the memo saves is the
   * subtype query per parameter the numeric-parameter scan costs, which
   * every type derivation paid — once per point of a 5,000-point list,
   * where that scan was the whole of the per-element subtype work.
   */
  get resolvedMissingBehavior():
    'reject' | 'propagate' | 'handle' | 'pass-through' {
    if (this.missingBehavior) return this.missingBehavior;
    const signature = this.signature.type;
    const inferred = this.inferredSignature === true;
    const lambda = this._isLambda;
    const memo = this._resolvedMissingBehaviorMemo;
    // The answer reads the kind types of the engine (a parameter that admits
    // a kind value beside its numbers is numeric), which a later
    // registration changes: the generation of the kind registry is part of
    // the key.
    const kindGen = kindGeneration(this.engine);
    if (
      memo !== undefined &&
      memo.signature === signature &&
      memo.inferred === inferred &&
      memo.lambda === lambda &&
      memo.kindGeneration === kindGen
    )
      return memo.behavior;
    // undeclared ∧ ¬inferredSignature ∧ every parameter numeric, collection or
    // function, one of them numeric or collection → propagate
    //
    // A function literal never propagates (user decision 2026-09-30). Its
    // application checks each argument against the parameter's annotation
    // (`apply()`, `function-utils.ts`), so an absent argument at a parameter
    // annotated `T` is an `incompatible-type` error, and at a bare parameter
    // the body runs with the absent value. With `propagate`, the absence
    // check answered the marker before the application ran: with
    // `f(p: tuple<number, number>) = p[1] + 1`, `f(Missing)` was `NaN`,
    // while the same function declared with `ce.declare` and a signature was
    // an error. The type of the call also gained a `missing` member, which
    // the compile targets decline (`Count` over `list<…> | missing`).
    const behavior =
      !inferred &&
      !lambda &&
      signatureParamsPropagateAbsence(this.engine, signature)
        ? 'propagate'
        : 'pass-through';
    this._resolvedMissingBehaviorMemo = {
      signature,
      inferred,
      lambda,
      kindGeneration: kindGen,
      behavior,
    };
    return behavior;
  }

  /** Memo of `resolvedMissingBehavior`, keyed by the signature object, the
   * `inferredSignature` flag, the `_isLambda` flag and the generation of the
   * kind registry it was computed from. */
  private _resolvedMissingBehaviorMemo:
    | {
        signature: Type;
        inferred: boolean;
        lambda: boolean;
        kindGeneration: number;
        behavior: 'propagate' | 'pass-through';
      }
    | undefined = undefined;

  /**
   * True for a function literal whose parameter annotations are enforced at
   * a call: the literal annotates at least one parameter, so its signature
   * is a contract and not an inference (`inferredSignature` is false).
   *
   * Two consequences at the call, both from the user decisions of
   * 2026-09-30. An argument that MAY be absent (typed `missing | T`) is
   * admitted at boxing when `T` fits the parameter, because its value is
   * usually present and is checked when the call runs; the box route passes
   * this flag as the `stripMissing` answer of `validateArguments()`. And the
   * Epsil static pre-pass, which is stricter than the engine, reports such an
   * argument at a parameter whose annotation admits neither `missing` nor
   * `nan` (`refusesAbsentArgument`, `validate.ts`), since an Epsil author can
   * remove the absent case with `??`. An argument typed `missing` alone is
   * refused there on every route.
   */
  get enforcesParameterAnnotations(): boolean {
    return (
      this._isLambda &&
      this.inferredSignature !== true &&
      this.missingBehavior === undefined
    );
  }

  stripsMissingAt(i: number): boolean {
    const b = this.resolvedMissingBehavior;
    if (b !== 'propagate' && b !== 'handle') return false;
    return this.missingStrip === 'all' || this.missingStrip.includes(i);
  }

  /** The declared type of parameter position `i` (0-based; see
   * `parameterTypeAt`), or `undefined` for an overload set, an inferred
   * signature, or a position past a non-variadic signature. */
  declaredParameterTypeAt(i: number): Type | undefined {
    return parameterTypeAt(this.signature.type, i);
  }

  /**
   * Whether an absent scalar operand (`Missing`) at position
   * `i` is refused at evaluation with an `incompatible-type` error naming
   * the parameter's type. This is the one default for a parameter that
   * excludes absence (rule R3, user decision P2 of
   * `docs/plans/2026-10-21-presence-contracts-and-assertion.md`,
   * 2026-10-21); a user function already answers the same error for the
   * same argument (`declaredScalarConformance`, `boxed-function.ts`).
   *
   * - A declared `missingBehavior: 'reject'` refuses at every position.
   * - A declared `handle` or a resolved `propagate` never refuses here: the
   *   handler owns the absent value, or the marker of the codomain answers.
   * - Otherwise (the `pass-through` resolution), position `i` refuses when
   *   its declared parameter type excludes absence and is not read as a
   *   form: not a numeric type (`NaN` is the numeric absence marker and is
   *   read as data), not a collection or a function (the `propagate` rule
   *   covers operators whose parameters are all of those), not
   *   `expression`, `symbol`, `any` or `unknown`, and not a union with such
   *   an arm. The operator must evaluate its operands: a `lazy` operator, a
   *   hold class other than `evaluate`, a function literal (its application
   *   checks its own arguments) and an inferred signature are exempt.
   *
   * Before this rule the handler of a `pass-through` operator received the
   * absent value and answered as it happened to: an `incompatible-type`
   * error value (`ToUpperCase`, `Trim`), a value computed from the marker as
   * if it were data (`Parse`, `IsSquareMatrix`), the marker itself
   * (`Expand`, `ToCNF`), or the unevaluated application.
   */
  refusesAbsentOperandAt(i: number): boolean {
    const b = this.resolvedMissingBehavior;
    if (b === 'reject') return true;
    if (b !== 'pass-through') return false;
    if (
      this.lazy ||
      this.holdClass !== 'evaluate' ||
      this._isLambda ||
      this.inferredSignature === true
    )
      return false;
    const p = broadcastCellOf(parameterTypeAt(this.signature.type, i));
    return p !== undefined && parameterExcludesAbsence(p);
  }

  threadsConditionalsAt(i: number): boolean {
    const t = this.threadsConditionals;
    return t === true || (Array.isArray(t) && t.includes(i));
  }

  operandRoles(
    ops: ReadonlyArray<Expression>
  ): ReadonlyArray<OperandRole['kind']> | undefined {
    const handler = this.operands;
    if (handler === undefined) return undefined;
    const roles = handler(ops);
    if (!Array.isArray(roles))
      throw new Error(
        `Operator Definition \`${this.name}\`: the \`operands\` handler must return an array of operand roles`
      );
    const fallback = this.lazy ? 'raw' : 'value';
    return ops.map((_, i) => {
      const role = roles[i];
      if (role === undefined) return fallback;
      checkOperandRole(
        this.name,
        role,
        this.lazy,
        this.bindingSites !== undefined
      );
      return role.kind;
    });
  }

  /**
   * The *resolved* Contract B NaN policy for parameter position `i`
   * (`docs/ERROR-MODEL.md` §4). For a USER-DEFINED callable the
   * higher-order conservative floor is ABSOLUTE — always `'inert'`, an
   * explicit declaration included: the callable's own application
   * machinery owns every exceptional operand, and the runtime gates
   * exclude user functions unconditionally, so honoring a declaration
   * here would split the type story from the runtime story. Otherwise an
   * explicit `nanBehavior` declaration wins, and the policy is derived
   * from the CURRENT signature — never cached, like
   * {@link resolvedMissingBehavior}:
   *
   * - An inferred signature carries no authored carrier, so it derives
   *   nothing: `'inert'`.
   * - A carrier that ADMITS `nan` (bare `number`, `any`, a union with
   *   `nan`) leaves the channel `'inert'`: `NaN` is an ordinary domain
   *   member there and the handler owns it — the status quo for every
   *   operator that has not migrated to a precise Contract B carrier.
   * - A precise carrier that excludes `nan` gets the §4 mechanical
   *   default: `'propagate'` when the carrier is a subtype of `complex`
   *   that is not a subtype of `integer` AND the result type is numeric
   *   (a quiet failure must speak the codomain's vocabulary);
   *   `'reject'` otherwise (an index, a digit count, a dimension).
   */
  resolvedNanBehaviorAt(
    i: number,
    /** The RESOLVED overload arm to derive from, when the caller has one
     * (the runtime gates read it off `_resolvedOverload`): per-arm
     * carriers give per-arm derived policies — the "attach per overload"
     * clause of `docs/ERROR-MODEL.md` §4 for everything derivable.
     * Explicit `nanBehavior` declarations remain operator-level. */
    armSignature?: Type
  ): 'reject' | 'propagate' | 'handle' | 'inert' {
    // The higher-order conservative floor (`docs/ERROR-MODEL.md` §4,
    // "Policies are part of a callable's contract"): a USER-DEFINED
    // callable has UNKNOWN NaN behavior, so nothing is derived from its
    // declared signature — its own application machinery (runtime
    // validation, clause dispatch) owns every exceptional operand. The
    // floor is ABSOLUTE — checked before an explicit declaration — so
    // that this resolution can never disagree with the runtime gates,
    // which exclude user functions unconditionally. Making the floor
    // structural HERE, rather than at each consumer, is what keeps the
    // boxing admission from carving a `NaN` into an annotated lambda's
    // precise carrier, and makes any future consumer floor-safe by
    // construction. The runtime-gate exclusions in `boxed-function.ts`
    // remain as the belt.
    if (this.isUserFunctionDefinition) return 'inert';
    const declared = this.nanBehavior;
    if (declared !== undefined) {
      if (typeof declared === 'string') return declared;
      const slot = declared[i];
      if (slot !== undefined) return slot;
    }
    if (this.inferredSignature) return 'inert';
    const sig = armSignature ?? this.signature.type;
    const carrier = resolveCarrierBound(
      sig,
      broadcastCellOf(parameterTypeAt(sig, i))
    );
    if (carrier === undefined) return 'inert';
    if (isSubtype('nan', carrier)) return 'inert';
    // A type variable in the result is read at its bound, as the carrier
    // is: `(x: T) -> T where T: real` derives the policy of
    // `(x: real) -> real`.
    const grounded = readTypeVariablesAsBounds(sig);
    const resultIsNumeric =
      typeof grounded !== 'string' &&
      grounded.kind === 'signature' &&
      isSubtype(grounded.result, 'number');
    if (
      resultIsNumeric &&
      isSubtype(carrier, 'complex') &&
      !isSubtype(carrier, 'integer')
    )
      return 'propagate';
    return 'reject';
  }

  /**
   * The *resolved* Contract B partiality of the declaration: a declared
   * `definedWhen` predicate IS the partiality condition (`'defined-when'`),
   * an explicit `partiality` claim stands, and the omitted default is the
   * sound `'may-marker'`.
   */
  get resolvedPartiality(): 'total' | 'may-marker' | 'defined-when' {
    if (this.definedWhen) return 'defined-when';
    return this.partiality ?? 'may-marker';
  }

  /**
   * True for a USER-DEFINED callable: a function-literal (lambda)
   * definition, or an unscoped strict multi-clause definition. These are
   * the sanctioned opt-outs of the Contract B machinery — their own
   * application machinery (runtime validation, clause dispatch) owns
   * every exceptional operand, and the higher-order conservative floor
   * (`docs/ERROR-MODEL.md` §4) says a consumer may assume nothing
   * sharper than `may-marker` with unknown NaN behavior about them.
   * The single source of truth for the predicate — the dispatch-site
   * `isUserFunctionDef` (`boxed-function.ts`) delegates here.
   */
  get isUserFunctionDefinition(): boolean {
    if (this._isLambda) return true;
    return this._isMultiClause && this.lazy !== true && !this.scoped;
  }

  /**
   * The Contract B adjustment to a derived application RESULT type
   * (`docs/ERROR-MODEL.md` §4: the application type is
   * `S | marker(S) | nan`, narrowing to exactly `S` only when both the
   * partiality and every propagating slot are discharged). Answers for the
   * CURRENT arguments:
   *
   * - `'is-marker'` — the declared `definedWhen` condition is provably
   *   false for these arguments: the value IS the codomain marker (§2
   *   rule 4 — `NaN` for a numeric codomain, `Missing` for a settled
   *   non-numeric one; the consumer maps the verdict to its codomain).
   * - `'widen-marker'` — a DECLARED partiality is undischarged
   *   (`definedWhen` undecided for these arguments, or an explicit
   *   `may-marker`): every cell of the result gains its marker arm.
   * - `'is-nan'` — a SCALAR argument in a `propagate` slot is a proven
   *   `NaN`: the value of the whole application is `NaN` whatever the
   *   codomain's shape (the NaN gate answers the bare marker before the
   *   handler runs — `AbsArg(NaN)` is `NaN`, not a tuple of markers).
   * - `'widen-nan'` — a scalar argument in a `propagate` slot may be
   *   `NaN`: the application gains a top-level `| nan` arm. A declared
   *   `total` discharges the partiality but never this arm.
   * - `'widen-nan-cells'` — the NaN evidence rides in the ELEMENTS of a
   *   broadcast operand (or a scalar operand of a broadcast lift): the
   *   propagated `NaN` lands in individual cells of the lifted result, so
   *   its numeric cells gain `| nan`.
   * - `'none'` — no adjustment.
   *
   * One deliberate scope guard, MEASURED not assumed: the UNDECLARED
   * partiality default (`may-marker` by omission) contributes NO arm —
   * binding it engine-wide broke 126 tests across 28 suites (the Phase C
   * measurement in `docs/plans/2026-08-30-error-model-implementation.md`)
   * by silently defeating `matches('integer')`-style type-keyed guards,
   * so the omitted default binds only through explicit declarations until
   * the Phase F migration.
   */
  contractBResultAdjustment(
    ops: ReadonlyArray<Expression>,
    /** The RESOLVED overload arm, when the caller has one: the NaN
     * evidence below derives per-slot policies from ITS carriers, keeping
     * the derived type in step with the runtime gates (which pass the
     * same arm to `resolvedNanBehaviorAt`). */
    armSignature?: Type
  ):
    | 'none'
    | 'is-nan'
    | 'widen-nan'
    | 'widen-nan-cells'
    | 'widen-marker'
    | 'is-marker' {
    // The higher-order conservative floor — see `resolvedNanBehaviorAt`,
    // whose ordering this mirrors: ABSOLUTE for user-defined callables,
    // explicit declarations included. A user callable's application types
    // through its own lambda and multi-clause arms; the floor forbids
    // ASSUMING anything sharper about it, the measured churn policy (the
    // Phase C note) forbids silently WIDENING it, and the runtime gates
    // never fire for it — so an adjustment here would put a claim in the
    // type that no runtime channel backs.
    if (this.isUserFunctionDefinition) return 'none';
    // Whether the application is a BROADCAST LIFT decides where a NaN
    // lands. The runtime NaN gate stands down for a broadcastable operator
    // with a collection-shaped operand (its test is mirrored here) and the
    // per-element re-entry applies the policy cell by cell, so under a
    // lift every NaN — a scalar operand's included (`Power(NaN, L)` is a
    // list of NaN cells) — is a per-cell fact. Without a lift the gate
    // answers the bare `NaN` for the whole application.
    const lifted = hasMappedCollection(this, ops);
    // The NaN policy row runs BEFORE the domain rows (the derived behavior
    // table of `docs/ERROR-MODEL.md` §4, and the runtime gate order: the
    // NaN gate answers before the partiality gate), so a PROVEN NaN in a
    // propagating slot decides the whole application before any declared
    // `definedWhen` is consulted: the value is the bare `NaN`, and the
    // sharp type is exactly `nan` — not the undischarged `S | nan` that a
    // predicate which cannot classify a NaN operand would report
    // (`Fract(NaN)` typed `real<0..1> | nan` while the gate answers `NaN`).
    // Only the scalar, unlifted case is decided here: under a lift a NaN
    // is a per-cell fact, and the marker arm below widens per cell too.
    // The bottom type is excluded: `never` is a subtype of everything, and
    // a `never`-typed operand means "no possible value" — a contradiction —
    // not "proven NaN". (`nan` is not a subtype of the NaN value singleton,
    // so the may-carry test below cannot stand in for this one.)
    const provenNan = (t: Type): boolean =>
      t !== 'never' && isSubtype(t, 'nan');
    if (!lifted) {
      for (let i = 0; i < ops.length; i++) {
        if (this.resolvedNanBehaviorAt(i, armSignature) !== 'propagate')
          continue;
        if (provenNan(ops[i].type.type)) return 'is-nan';
      }
    }
    if (this.definedWhen) {
      let v: boolean | undefined;
      try {
        v = this.definedWhen(ops);
      } catch {
        // This runs inside the cached `.type` derivation, which a
        // throwing predicate must not crash: an exception means the
        // condition could not be decided for these arguments, which is
        // exactly the undischarged verdict.
        v = undefined;
      }
      if (v === false) return 'is-marker';
      if (v === undefined) return 'widen-marker';
      // Proven defined: the partiality is discharged — fall through to
      // the NaN-evidence arm below.
    } else if (this.partiality === 'may-marker') return 'widen-marker';
    // No undischarged partiality claim: the only possible adjustment is
    // the NaN arm — a `propagate` slot whose argument may carry a `NaN`.
    for (let i = 0; i < ops.length; i++) {
      if (this.resolvedNanBehaviorAt(i, armSignature) !== 'propagate') continue;
      const opT = ops[i].type.type;
      // A PROVEN NaN in a propagating slot makes the application's value
      // NaN — the sharp type is exactly the marker, not a widened union
      // (`Heaviside(NaN).type` is `nan`, not `rational<0..1> | nan`).
      // Testing only the may-carry direction below missed this: a
      // proven-NaN argument derived NO arm and the stored type excluded
      // the very value the application has. (Reached for a lifted
      // application, and for an unlifted one whose partiality is
      // discharged — the early exit above already answered the other
      // unlifted cases.)
      if (provenNan(opT)) return lifted ? 'widen-nan-cells' : 'is-nan';
      if (isSubtype('nan', opT) || isDeclaredUnknownSymbol(ops[i]))
        return lifted ? 'widen-nan-cells' : 'widen-nan';
      // Broadcast operands carry their numbers in CELLS: for a
      // broadcastable operator a collection operand in a numeric
      // propagate slot is a broadcast lift, and the NaN evidence rides in
      // the ELEMENT type — `Sign(L)` for `L: list<number>` must widen its
      // per-cell claim, and `Sign([1, NaN])` puts a literal `NaN` in one
      // cell. The two subtype probes above see only the collection type
      // (`nan` is not a subtype of `list<number>`), so descend to the
      // cell type — `broadcastCellType`, the union-aware descent the
      // broadcast machinery itself uses, so a union of collection shapes
      // (`list<real> | list<nan>`) is covered too — and re-test. The
      // verdict for element-level evidence is always `widen-nan-cells`,
      // never `is-nan`: a NaN element makes ONE cell NaN, not the whole
      // application, and the widening is applied per cell
      // (`widenNumericCellsWithNan`).
      if (mapsPosition(this, i)) {
        const elT = broadcastCellType(opT);
        if (
          elT !== opT &&
          elT !== 'never' &&
          (isSubtype('nan', elT) || isSubtype(elT, 'nan'))
        )
          return 'widen-nan-cells';
      }
    }
    return 'none';
  }

  /** True if operand position `i` may INVOKE a function-valued operand.
   * A map's missing indices default to `true` — the conservative answer. */
  invokesAt(i: number): boolean {
    const invokes = this.invokes;
    if (typeof invokes === 'boolean') return invokes;
    return invokes[i] ?? true;
  }

  /** True if the operator can apply a function value received at position
   * `i` after it returned. A map's missing indices default to `true`. */
  keepsAt(i: number): boolean {
    const keeps = this.keeps;
    if (typeof keeps === 'boolean') return keeps;
    return keeps[i] ?? true;
  }

  /** True when NO position invokes. The only sound uniform answer: a map does
   * not know how many operands an application has, so it can never claim
   * "none" — `invokes: false` is the spelling for that. */
  get invokesNone(): boolean {
    return this.invokes === false;
  }

  /**
   * Install `effects` as the definition's effect set, attaching it to the
   * signature — the one source of truth — and refreshing the cache the derived
   * getters read.
   *
   * The signature `Type` is REBUILT, never mutated: types may be interned or
   * shared, so an in-place write would leak this operator's effects into every
   * other holder of the same object.
   *
   * The skip-rebuild guard compares SPELLINGS, not sets: a stated-pure `[]`
   * and an absent specifier denote the same set but serialize differently
   * (`(n) pure -> n` vs `(n) -> n`), so installing one over the other is a
   * real change the arrow has to record.
   * @internal
   */
  private _setEffects(effects: EffectSet | undefined): void {
    beforeDefinitionWrite(this);
    this._effects = effects;
    // Read the BACKING field, not the `signature` accessor: `_setEffects` runs
    // inside `_refreshDerivedEffects`, and the accessor's getter starts by
    // calling that refresh — going through it here would recurse.
    const t = this._signature.type;
    if (typeof t === 'string' || t.kind !== 'signature') return;
    if (sameEffectSetSpelling(t.effects, effects)) return;
    const next: FunctionSignature = { ...t };
    if (effects === undefined) delete next.effects;
    else next.effects = effects;
    this._setSignature(() => new BoxedType(next, this.engine._typeResolver));
  }

  /**
   * Re-attach the definition's current effect set to the signature after the
   * signature object was REPLACED by type inference
   * (`BoxedFunction._infer()`). The cached `_effects` is authoritative in that
   * situation: a rebuilt signature is assembled from the type-inference fields
   * alone, so without this the arrow would serialize pure while the definition
   * still reports its effects — the two must never disagree.
   * @internal
   */
  _resyncEffects(): void {
    this._setEffects(this._effects);
  }

  /**
   * Build the {@link _deriveEffects} closure for a lambda-backed definition
   * whose body inference consulted a conformance-registry-derived effect set.
   *
   * Re-running the walk over `literal` is the whole computation: everything
   * the body reads (a dispatcher's union, a callee's own derived stamp) is
   * read live through the refreshing accessors. Two things bound the cost:
   *
   * - **Memoization** on the monotone counters that can change the
   *   answer — the engine's conformance-registry version (a new conformer can
   *   widen a dispatcher's union), its `callable` version (reassigning an
   *   ordinary function re-derives its effects) and its static-check epoch
   *   (`_staticCheckEpoch`, below). Unchanged counters ⇒ the last result,
   *   which is exactly what `_effects` holds.
   * - **A re-entrancy guard**, returning the current `_effects` uncached: a
   *   body that reaches its own definition through a dispatcher would
   *   otherwise recurse, and the partially-built value is the sound answer
   *   for the cycle (every non-cyclic contribution is unioned on the way).
   *   A derivation that started after this one and read that partial set
   *   depends on what was in progress (`notePartialEffects()`,
   *   `effects-derivations.ts`): its memo is served only while this one is
   *   in progress, when the partial set is the same. A derivation that read
   *   another answer that depends on the computations in progress (the
   *   partial answer of a computation that is not a derivation,
   *   `noteStackDependentAnswer()` in `static-typing-view.ts`) is not
   *   memoized.
   *
   * `_inferredDraws` — and, when the definition's frame-participation bit is
   * inference-managed (`restampFrameRead`), `readsRandomFrame` — are updated
   * in lockstep with the returned set, exactly as the install-time stamp
   * does: a re-derivation must not leave either frame field describing an
   * older walk. A caller-declared `readsRandomFrame` is authoritative and is
   * never overwritten, mirroring the install-time `def.readsRandomFrame ===
   * undefined` gate.
   *
   * The Epsil static check puts back the definitions it wrote through raw
   * slot writes that advance no version counter. A memo stamped in the check
   * is kept while the check runs, where each read of a signature asks for
   * the set again (each derivation reads the sets of its callees, so a
   * check that did not keep them ran the inference once per path in the
   * call graph, CE-3192), and is not served afterwards: the epoch of the
   * stamp is then out of date. In the trial of an overload arm, which reads
   * its own environment first, the closure computes and applies, but does
   * NOT stamp: the first read afterwards recomputes and corrects every field
   * it touched.
   */
  private _makeLiteralEffectsDeriver(
    literal: Expression,
    restampFrameRead: boolean
  ): () => EffectSet | undefined {
    let stampedConformance = -1;
    let stampedCallable = -1;
    let stampedEpoch = -1;
    /** When the memo read the partial set of a derivation in progress: that
     * derivation. The memo is served only while it is in progress. */
    let stampedWhile: EffectsDerivation | undefined = undefined;
    /** The derivation in progress, if any. */
    let inFlight: EffectsDerivation | undefined = undefined;
    return (): EffectSet | undefined => {
      if (inFlight !== undefined) {
        notePartialEffects(inFlight);
        return this._effects;
      }
      const ce = this.engine;
      if (
        stampedConformance === ce._conformanceVersion &&
        stampedCallable === ce._callableVersion &&
        stampedEpoch === ce._staticCheckEpoch
      ) {
        if (stampedWhile === undefined) return this._effects;
        if (!stampedWhile.ended) {
          // The reader reads the same partial set.
          notePartialEffects(stampedWhile);
          return this._effects;
        }
      }
      beforeDefinitionWrite(this);
      const frame = beginEffectsDerivation();
      inFlight = frame;
      const stackDependent = stackDependentAnswerCount();
      // Read before the inference: a check that starts and ends during it
      // leaves a later epoch on a set read in the world of the check.
      const epoch = ce._staticCheckEpoch;
      try {
        const reInferred = inferFunctionLiteralEffects(ce, literal, {
          selfName: this.name,
        });
        this._inferredDraws = reInferred.draws;
        if (restampFrameRead)
          this.readsRandomFrame = reInferred.readsRandomFrame;
        if (
          frame.cut !== 'lasting' &&
          stackDependentAnswerCount() === stackDependent &&
          ce._staticCheckEpoch === epoch &&
          ce._boxingState.trialEnvironment() === undefined
        ) {
          stampedConformance = ce._conformanceVersion;
          stampedCallable = ce._callableVersion;
          stampedEpoch = epoch;
          stampedWhile = frame.cut;
        }
        return reInferred.effects;
      } finally {
        inFlight = undefined;
        endEffectsDerivation(frame);
      }
    };
  }

  /** Snapshot every field that a provisional re-derivation —
   * `installRebuiltLiteral` calling `_update({ evaluate: rebuilt })` on a
   * PRE-EXISTING definition (`literal-installation.ts`) — can mutate, for an
   * exact later restore (`DefinitionRestorePoint`). The result is
   * OPAQUE to callers (typed `unknown` on the public interface): it
   * captures private fields (`_effects`, `_inferredDraws`), so constructing
   * or peeking at one outside this class is meaningless. Only the fields an
   * `{ evaluate }`-only update can touch are captured: a redefinition goes
   * through `updateDef`, which replaces the halves of the binding record,
   * and the restore point records the record with its halves.
   * @internal */
  _rederivationSnapshot(): unknown {
    return this._captureRederivationState();
  }

  private _captureRederivationState() {
    return {
      signature: this._signature,
      inferredSignature: this.inferredSignature,
      _isLambda: this._isLambda,
      _lambdaLiteral: this._lambdaLiteral,
      _signatureSkeleton: this._signatureSkeleton,
      evaluate: this.evaluate,
      evaluateAsync: this.evaluateAsync,
      readsRandomFrame: this.readsRandomFrame,
      effectsDeclared: this.effectsDeclared,
      _purityStated: this._purityStated,
      _effects: this._effects,
      _inferredDraws: this._inferredDraws,
      _deriveEffects: this._deriveEffects,
      _contractTrusted: this._contractTrusted,
    };
  }

  /** Restore the fields captured by `_rederivationSnapshot`, verbatim. No
   * `_resyncEffects()` follows: the captured `signature`/`_effects` pair
   * was consistent when snapshotted, and a verbatim restore keeps it so —
   * re-syncing would rebuild the signature and defeat the
   * identity-preserving restore.
   * @internal */
  _restoreRederivationSnapshot(snapshot: unknown): void {
    const s = snapshot as ReturnType<
      _BoxedOperatorDefinition['_captureRederivationState']
    >;
    // The lazy effect deriver round-trips with the rest: the `_update()` being
    // undone may have installed one (its body inference consulted a
    // registry-derived union) or cleared one, and leaving that state behind
    // would keep re-deriving — or stop re-deriving — against the literal the
    // rollback just discarded.
    this._deriveEffects = s._deriveEffects;
    this._contractTrusted = s._contractTrusted;
    this._setSignature(() => s.signature);
    this.inferredSignature = s.inferredSignature;
    this._isLambda = s._isLambda;
    this._lambdaLiteral = s._lambdaLiteral;
    this._signatureSkeleton = s._signatureSkeleton;
    this.evaluate = s.evaluate;
    this.evaluateAsync = s.evaluateAsync;
    this.readsRandomFrame = s.readsRandomFrame;
    this.effectsDeclared = s.effectsDeclared;
    this._purityStated = s._purityStated;
    this._effects = s._effects;
    this._inferredDraws = s._inferredDraws;
  }

  /**
   * False when `handler` is the library `canonical` handler of an arithmetic
   * operator (`numeric-canonical-registry.ts`) and this definition, once
   * `def` is applied, is not a copy of that operator's library definition:
   * its name, signature, `lazy` flag or one of the `associative`/
   * `commutative`/`idempotent`/`involution` flags differs. True otherwise.
   *
   * Reads `lazy` and the four flags from this definition, so `_update` must
   * have applied them from `def` first. The signature is the one of `def`
   * when it has one, else the current one. Signatures are compared by their
   * canonical type string, so a copy whose signature is the library
   * `BoxedType` (a spread of the boxed definition) and the library string
   * compare equal.
   */
  private _keepsNumericCanonical(
    handler: unknown,
    def: OperatorDefinition
  ): boolean {
    const profile = numericCanonicalProfile(handler);
    if (profile === undefined) return true;
    if (profile.name !== this.name) return false;
    if (
      !!this.lazy !== profile.lazy ||
      !!this.associative !== profile.associative ||
      !!this.commutative !== profile.commutative ||
      !!this.idempotent !== profile.idempotent ||
      !!this.involution !== profile.involution
    )
      return false;
    if (profile.signature === undefined) return false;
    const resolver = this.engine._typeResolver;
    // A library signature is read as its working signature (each
    // `broadcastable<T>` parameter as `T`, `unwrapBroadcastableParams()`):
    // the boxed library definition stores that one, and a spread of it
    // carries it, while the profile holds the declared string.
    const typeString = (sig: BoxedType | Type | TypeString): string => {
      const t = new BoxedType(normalizeSignatureField(sig), resolver).type;
      const working = unwrapBroadcastableParams(t)?.working ?? t;
      return new BoxedType(working, resolver).toString();
    };
    const signature =
      def.signature !== undefined
        ? typeString(def.signature)
        : this._signature.toString();
    return (
      signature ===
      typeString(profile.signature as BoxedType | Type | TypeString)
    );
  }

  _update(def: OperatorDefinition): void {
    beforeDefinitionWrite(this);
    this._writeVersion += 1;
    this._bindsLocal = isLocalBinding(def);

    assertNoRemovedCompileKey(this.name, def);
    // The key `broadcastable` was removed: the signature says which
    // parameters map.
    if ((def as { broadcastable?: unknown }).broadcastable !== undefined)
      throwRemovedBroadcastFlag(this.name);

    if (this.engine.strict) {
      for (const key in def) {
        // Silently ignore private fields so that spreading an existing boxed
        // operator definition (`{ ...ce.lookupDefinition('At').operator }`) to
        // override a handler is accepted: such a spread carries private keys
        // (`_isLambda`, `_lambdaLiteral`, …) that are intentionally absent
        // from `OPERATOR_DEF_KEYS`. Its public engine-internal keys
        // (`engine`, `name`, `inferredSignature`) are already listed there and
        // need no carve-out. A genuine typo key (e.g. `evaluete`) is neither
        // private nor listed, and still throws.
        if (key.startsWith('_')) continue;
        if (!OPERATOR_DEF_KEYS.has(key))
          throw new Error(
            `Operator Definition \`${this.name}\`: unexpected key \`${key}\``
          );
      }
    }

    if ('name' in def && def.name !== this.name)
      throw new Error(
        `Operator Definition \`${this.name}\`: cannot change name to \`${def.name}\``
      );

    if ('engine' in def && def.engine !== this.engine)
      throw new Error(
        `Operator Definition \`${this.name}\`: cannot change engine`
      );

    this.lazy = def.lazy ?? this.lazy;
    this.setScoped(def.scoped);

    const idempotent = def.idempotent ?? this.idempotent;
    const involution = def.involution ?? this.involution;

    if (idempotent && involution)
      throw new Error(
        `Operator Definition \`${this.name}\`: the \`idempotent\` and \`involution\` flags are mutually exclusive`
      );
    this.idempotent = idempotent;
    this.involution = involution;

    this.description = def.description ?? this.description;
    this.keywords = def.keywords ?? this.keywords;
    if (def.examples !== undefined)
      this.examples =
        typeof def.examples === 'string' ? [def.examples] : [...def.examples];
    this.parameters = def.parameters ?? this.parameters;
    this.collection = def.collection ?? this.collection;
    // An in-place update that does not mention `arithmetic` keeps it. A
    // redeclaration builds a new definition, so it carries `arithmetic` only
    // when the new definition gives it.
    this.arithmetic = def.arithmetic ?? this.arithmetic;
    this.url = def.url ?? this.url;
    this.wikidata = def.wikidata ?? this.wikidata;

    // `_mapsEveryOperand` is derived at the end of `_update`, from the
    // parameters then known. Two inputs can decide it instead:
    // - a clause set or a function literal states it (`mapsStated`);
    // - a definition that maps keeps doing so while its parameters keep
    //   their types (`mapsFrom`, `keepsMappedParameters()`): an update in
    //   place (`pure: true`), and a spread of a boxed definition, which
    //   carries `_mapsEveryOperandFrom` of the original. A copy or an
    //   extension that changes the parameters is decided by its own
    //   `broadcastable<T>` parameters.
    const isCopy = '_mapsEveryOperandFrom' in def;
    const mapsStated = isCopy ? undefined : def._mapsEveryOperand;
    const mapsFrom =
      mapsStated !== undefined
        ? undefined
        : isCopy
          ? (def as { _mapsEveryOperandFrom?: string })._mapsEveryOperandFrom
          : this._mapsEveryOperandFrom;
    this._mapsEveryOperand = mapsStated ?? false;
    this.broadcastExemptions =
      def.broadcastExemptions ?? this.broadcastExemptions;
    this.threadsConditionals =
      def.threadsConditionals ?? this.threadsConditionals;
    this.inspectsErrors = def.inspectsErrors ?? this.inspectsErrors;
    this.selectsOperands = def.selectsOperands ?? this.selectsOperands;
    // `selectsOperands` says the operator decides at evaluation WHICH held
    // operands to evaluate, so it is meaningless without `lazy`: a strict
    // operator's operands are all evaluated before its handler is called, and
    // there is nothing left to select. Deferred error absorption keys on the
    // flag, so setting it on a strict operator would silently stop that
    // operator's operand errors from bubbling.
    // The message is built only when the condition fails: this runs for each
    // library operator of each new engine.
    if (this.selectsOperands && !this.lazy)
      console.assert(
        false,
        `Operator Definition \`${this.name}\`: \`selectsOperands\` requires \`lazy\``
      );
    this.evaluatesOperands = def.evaluatesOperands ?? this.evaluatesOperands;
    // A strict operator's operands are already evaluated when its handler
    // runs, so there is nothing left for the flag to do.
    if (this.evaluatesOperands && !this.lazy)
      console.assert(
        false,
        `Operator Definition \`${this.name}\`: \`evaluatesOperands\` requires \`lazy\``
      );
    this.operands = def.operands ?? this.operands;
    this.namedArgumentsRequired =
      def.namedArgumentsRequired ?? this.namedArgumentsRequired;
    this.missingBehavior = def.missingBehavior ?? this.missingBehavior;
    this.missingStrip = def.missingStrip ?? this.missingStrip;
    this.nanBehavior = def.nanBehavior ?? this.nanBehavior;
    this.partiality = def.partiality ?? this.partiality;
    this.definedWhen = def.definedWhen ?? this.definedWhen;
    this.requires = def.requires ?? this.requires;
    // `definedWhen` IS the partiality declaration (the named condition), so
    // combining it with the claim "no such condition exists" is contradictory.
    if (this.partiality === 'total' && this.definedWhen)
      throw new Error(
        `Operator Definition \`${this.name}\`: \`partiality: "total"\` and \`definedWhen\` are mutually exclusive — the \`definedWhen\` predicate IS the partiality condition`
      );
    this.associative = def.associative ?? this.associative;
    this.commutative = def.commutative ?? this.commutative;
    // A non-commutative `Add` or `Multiply` makes `sortOperands()` look up
    // the visible definition before it sorts the operands.
    noteArithmeticDefinition(this.engine, this.name, this.commutative);
    // Permutation matching WITHOUT canonical sorting. The default (follow
    // `commutative`) lives in the getter, so it tracks later `commutative`
    // updates; only an explicit value is stored here — a partial update
    // that touches `commutative` alone must never clobber it.
    if (def.commutativeMatch !== undefined)
      this._commutativeMatch = def.commutativeMatch;
    this.commutativeOrder = def.commutativeOrder ?? this.commutativeOrder;

    if (this.commutativeOrder && !this.commutative)
      throw new Error(
        `Operator Definition \`${this.name}\`: the \`commutativeOrder\` handler requires the \`commutative\` flag`
      );

    // If the lazy flag is set, the arguments are not canonicalized, so they
    // cannot be associative, commutative, idempotent, or involution
    // if (
    //   def.lazy &&
    //   (def.associative || def.commutative || def.idempotent || def.involution)
    // )
    //   throw new Error(
    //     `Operator Definition \`${name}\`: the 'lazy' flag is incompatible with the 'associative', 'commutative', 'idempotent', and 'involution' flags`
    //   );

    // The library `canonical` handler of an arithmetic operator
    // (`numeric-canonical-registry.ts`) computes the canonical form of that
    // operator, under that name, for the library signature, `lazy` flag and
    // `associative`/`commutative`/`idempotent`/`involution` flags. A
    // definition that holds it but differs in one of these (a copy declared
    // under another name, `ce.declare('MyLn', { ...lnDef, evaluate })`, or a
    // copy with another signature) is not a copy of the library operator:
    // the handler is removed, and the definition uses its own flags and the
    // generic boxing route, as a definition the user wrote does. Without
    // this, `MyLn(x)` would box to `Ln(x)`.
    const dropsNumericCanonical = !this._keepsNumericCanonical(
      def.canonical ?? this.canonical,
      def
    );
    // The library `Add` and `Multiply` are `lazy` only because their
    // numeric `canonical` handler canonicalizes the held operands itself. A
    // lazy definition with no `canonical` handler holds its operands unbound,
    // and parse grouping such as `Delimiter` then stays in the canonical
    // form. So when the handler is removed, the `lazy` flag that the library
    // definition had for it is removed too (below), and the operands are
    // canonicalized as those of a user operator. Example: after
    // `ce.declare('Add', { associative: false }, { extend: true })`,
    // `(a+b)+c` boxes to `["Add", ["Add", "a", "b"], "c"]`, the same as an
    // `Add` declared from scratch.
    const dropsLibraryLazy =
      dropsNumericCanonical &&
      numericCanonicalProfile(def.canonical ?? this.canonical)?.lazy === true;

    // A `canonical` handler replaces the flattening, sorting and
    // idempotent/involution steps that boxing applies for these flags, so a
    // handler together with a flag would silently ignore the flag at
    // canonicalization. Exception: the library handler of an arithmetic
    // operator, when it is kept (see above), does the flattening and the
    // ordering itself, and its flags are the library ones. `Add` and
    // `Multiply` set both, and a copy of their definition
    // (`ce.declare('Add', { ...ce.lookupDefinition('Add').operator })`) must
    // be accepted. A library handler that is not kept is removed, so there
    // is no handler left for the flags to conflict with.
    if (
      def.canonical &&
      numericCanonicalHandlerName(def.canonical) === undefined &&
      (def.associative || def.commutative || def.idempotent || def.involution)
    )
      throw new Error(
        `Operator Definition \`${this.name}\`: the \`canonical\` handler is incompatible with the \`associative\`, \`commutative\`, \`idempotent\`, and \`involution\` flags`
      );

    // --- Effects (`docs/EFFECTS-MODEL.md`, "One source of truth") ----------
    // The legacy `pure` / `drawsRandom` flags remain valid authoring sugar,
    // translated once here by the normative truth table. The `effects:` field
    // (or an effect-annotated signature string) is the precise surface; when
    // both are given and disagree this is a registration error, never silent
    // precedence.
    const legacy = legacyFlagEffects(this.name, def.pure, def.drawsRandom);
    // `effects: []` is the programmatic twin of the `pure` keyword: it states
    // the empty set, so it normalizes to `[]` (not `undefined`) and reaches
    // the signature as the stated spelling.
    let effects: StatedEffects =
      def.effects === undefined
        ? UNSTATED_EFFECTS
        : { stated: true, effects: normalizeStatedEffectSet(def.effects) };
    // Whether the body inference below positively observed a draw. Only an
    // inference sets it (that of a clause set runs before the definition is
    // made): an explicit declaration is authoritative on its own.
    let inferredDraws = def._observedDraws === true;
    // Annotation provenance (`docs/EFFECTS-MODEL.md`, "Annotation provenance").
    // The `effects:` field is one of the two spellings that make the effect set
    // a CONTRACT; the other — an effect-bearing specifier on the signature — is
    // detected below. Deliberately NOT set by the legacy `pure`/`drawsRandom`
    // sugar, which promises only "not pure" and is an override, not a contract.
    let declaresEffectsNow = def.effects !== undefined;

    this.frameProtocol = def.frameProtocol ?? this.frameProtocol;
    if (def.invokes !== undefined)
      this.invokes = normalizeInvokes(this.name, def.invokes);
    if (def.keeps !== undefined)
      this.keeps = normalizeInvokes(this.name, def.keeps, 'keeps');
    if (def.discharges !== undefined)
      this.discharges = normalizeDischarges(this.name, def.discharges);
    this.holdClass = def.holdClass ?? this.holdClass;
    this.readsRandomFrame = def.readsRandomFrame ?? this.readsRandomFrame;
    this.complexity = def.complexity ?? this.complexity;

    if (def.signature) {
      const oldSig = normalizeSignatureField(def.signature);
      const declaredType = parseType(oldSig, this.engine._typeResolver);
      // A standard-library definition whose every parameter is declared
      // `broadcastable<T>` validates and types its applications with its
      // WORKING signature: each parameter read as `T`. The declared
      // signature is kept for printing (`declaredSignature`), and makes the
      // definition map every operand (below). A mixed signature is the working
      // one, read through the per-position plan (`handlerBroadcastPlan()`).
      let split = this._standardLibrary
        ? unwrapBroadcastableParams(declaredType)
        : undefined;
      if (split !== undefined && !marksEverySlot(split.mask)) split = undefined;
      this._broadcastSlots = split?.mask;
      this._declaredSignatureMemo = undefined;
      const sigType = split?.working ?? declaredType;
      const newSig = this.engine.type(sigType);
      // Check the default values of the optional parameters and box them in
      // the declaring scope, before the signature is installed: a default
      // that is misplaced or does not fit its parameter refuses the whole
      // definition. A signature with parts derived from a function literal can
      // have a default in its result type: the literal returns a function
      // that has a default.
      installParameterDefaults(
        this.engine,
        this,
        `Operator Definition \`${this.name}\``,
        newSig.type,
        def._hasInferredSignatureParts === true || copiesSignature(def)
      );
      this._setSignature(() => newSig);
      this._signatureSkeleton = undefined;

      if ('inferredSignature' in def)
        this.inferredSignature = def.inferredSignature as boolean;

      if ('_derivedSignature' in def)
        this._derivedSignature = def._derivedSignature as boolean;

      // A signature write replaces the validation signature with the one the
      // new definition carries, or clears it: the previous one described the
      // parameters of the previous literal.
      this._validationSignature = def._validationSignature;

      // Effects written in the signature's specifier slot are the same
      // statement as the `effects:` field. (This is also how the effects of a
      // definition built by spreading a boxed one survive the spread: the
      // derived `pure`/`drawsRandom` getters live on the prototype and are not
      // copied, but the effect-bearing `signature` is.)
      // `pure` in the slot is the explicitly-stated EMPTY set — `effects: []`
      // on the arrow — so a stated specifier with no labels is still a
      // CONTRACT, the same input as the `effects: []` field. Stated-ness is
      // therefore just "the arrow carries an effect set at all".
      const sigEffects = signatureEffects(this.signature.type);
      if (sigEffects !== undefined) {
        if (effects.stated && !sameEffectSet(effects.effects, sigEffects))
          throw new Error(
            `Operator Definition \`${this.name}\`: the \`effects\` field and the effects on the signature \`${this.signature}\` disagree`
          );
        effects = { stated: true, effects: sigEffects };
        declaresEffectsNow = true;
      }

      assertArmsDistinguishableWithoutEffects(this.name, this.signature.type);
    }

    // Annotation provenance is REPLACED by an update that restates the effect
    // surface, never merged into it — the same rule the signature itself
    // follows. Redefining `function caller(t: T) -> integer { … }` with no
    // annotation RETRACTS the `pure` its previous definition declared; leaving
    // the old contract in force would make it impossible to widen an annotation
    // by rewriting the function, which is the only way an author can retire a
    // contract that is holding something else back (a conformance refused for
    // widening it, say). An update that supplies neither an `effects:` field nor
    // a signature is not restating anything, so it leaves the provenance alone.
    // `def.effects !== undefined` is not a second disjunct here: it already
    // implies `declaresEffectsNow`, so a SIGNATURE is the only thing that can
    // restate the surface without stating effects.
    if (declaresEffectsNow) this.effectsDeclared = true;
    else if (def.signature !== undefined) this.effectsDeclared = false;

    if (legacy.stated) {
      if (effects.stated) {
        if (!sameEffectSet(effects.effects, legacy.effects))
          throw new Error(
            `Operator Definition \`${this.name}\`: the declared effects and the \`pure\`/\`drawsRandom\` flags disagree`
          );
      } else effects = legacy;
    }

    // Restated like `effectsDeclared`: an update that states its purity
    // sets it, one that gives a signature with no effects clears it, and one
    // that says nothing keeps it. `drawsRandom: false` alone states nothing.
    if (
      def.pure !== undefined ||
      def.drawsRandom === true ||
      declaresEffectsNow
    )
      this._purityStated = true;
    else if (def.signature !== undefined) this._purityStated = false;

    if (def.type !== undefined) this.type = def.type;
    this.evaluateAsync = def.evaluateAsync ?? this.evaluateAsync;
    this.evaluateMod = def.evaluateMod ?? this.evaluateMod;
    this.canonical = dropsNumericCanonical
      ? undefined
      : (def.canonical ?? this.canonical);
    this.evalDimension = def.evalDimension ?? this.evalDimension;
    this.sgn = def.sgn ?? this.sgn;
    this.even = def.even ?? this.even;
    this.compile = def.compile ?? this.compile;
    if (def.derivative !== undefined) {
      assertValidDerivativeKey(this.name, def.derivative);
      this.derivative = def.derivative;
      this._derivativeScope =
        otherDeclaringScope(this.engine, this.name) ??
        this.engine.context.lexicalScope;
    }
    this.eq = def.eq ?? this.eq;
    this.neq = def.neq ?? this.neq;
    this.canEnumerate = def.canEnumerate ?? this.canEnumerate;
    this.elementCount = def.elementCount ?? this.elementCount;
    this.elementAt = def.elementAt ?? this.elementAt;
    this.inferOperandTypes = def.inferOperandTypes ?? this.inferOperandTypes;
    this.setScoped(def.scoped);
    this.lazy = dropsLibraryLazy ? false : (def.lazy ?? this.lazy);

    // The `operands` handler is called here with zero to three placeholder
    // operands (`Nothing`), so that a role the engine does not implement, or
    // a role that requires `lazy`, is refused when the operator is declared,
    // also for a handler that gives one role per operand (`ops.map(...)`).
    // A handler that throws on the placeholders, or gives roles that depend
    // on the operands themselves, is checked each time it gives roles
    // (`operandRoles()`). While the engine loads its libraries, `Nothing`
    // does not exist yet, and the placeholder operands are `undefined`: a
    // handler that reads them throws, and that call is ignored.
    //
    // These calls also find whether the operator is a BINDER: an operator
    // whose handler gives a `bound` or a `clause` role for one of them. A
    // binder has its own scope, as with `scoped: true`, and its binding
    // sites are the sites that these roles declare among the operands of an
    // application (`operandRoleSites()`). The engine must know this when the
    // operator is declared: the scope and the sites are read when an
    // application is canonicalized, and by the walks that read the names a
    // node binds.
    let binder = false;
    if (this.operands !== undefined) {
      const placeholder = this._installTimeProbes
        ? undefined
        : (this.engine.Nothing as Expression | undefined);
      const probes: ReadonlyArray<OperandRole | undefined>[] = [];
      for (let n = 0; n <= 3; n++) {
        let roles: unknown;
        try {
          roles = this.operands(
            Array<Expression | undefined>(n).fill(placeholder) as Expression[]
          );
        } catch {
          continue;
        }
        if (!Array.isArray(roles))
          throw new Error(
            `Operator Definition \`${this.name}\`: the \`operands\` handler must return an array of operand roles`
          );
        probes.push(roles as ReadonlyArray<OperandRole | undefined>);
        binder ||= roles.some(
          (role: OperandRole | undefined) =>
            role?.kind === 'bound' || role?.kind === 'clause'
        );
      }
      for (const roles of probes)
        for (const role of roles)
          if (role !== undefined)
            checkOperandRole(this.name, role, this.lazy, binder);
    }
    if (binder) {
      const handler = this.operands!;
      this.scoped = true;
      this.bindingSites = (ops) => {
        const roles = handler(ops);
        if (!Array.isArray(roles))
          throw new Error(
            `Operator Definition \`${this.name}\`: the \`operands\` handler must return an array of operand roles`
          );
        return operandRoleSites(roles, ops);
      };
    } else this.bindingSites = undefined;

    if (def.collection) {
      // The collection handlers of a host operator are host code: each call
      // counts as host code that no memo keeps a result across when the
      // definition does not state its purity, and is checked for a change of
      // state otherwise (`withHostCollectionHandlers`,
      // `shared-evaluation-memo.ts`).
      this.collection = defaultCollectionHandlers(
        this._standardLibrary
          ? def.collection
          : withHostCollectionHandlers(
              this.engine,
              def.collection,
              () => !this._purityStated
            )
      );
      if (!this._standardLibrary) {
        noteHostCollectionSource(this.collection, def.collection);
        if (hasAsyncCollectionHandler(this.collection))
          this.engine._hasAsyncHostCollection = true;
      }
    }

    // An `isCollection` handler declares that collection-ness is decided
    // per-instance from the operands (e.g. a restriction, a collection only when the
    // value it guards is one). Such an operator's result type is legitimately
    // not a collection type in general, so skip the static signature check.
    if (this.collection && !this.collection.isCollection) {
      // Every free type variable read as its declared bound (`unknown` when
      // unbounded) — the D6 bound-reading this SUBJECT-LESS check uses (§5.1
      // of the type-variables design). It is what makes a migrated identity
      // echo (`(T) -> T where T: indexed_collection`) count as possibly
      // indexed, and it keeps an open type out of `isSubtype`/`couldMatch`.
      const declaredType = readTypeVariablesAsBounds(this.signature.type);
      // If we have collection handlers, the result type must be a collection
      const resultType = functionResult(declaredType);
      if (!resultType)
        throw new Error(
          `Operator Definition \`${this.name}\`: a collection handler is defined, but the signature \`${this.signature}\` does not have a result type`
        );
      // A tuple is a value, not a collection, but its handlers read its
      // components (`docs/plans/2026-11-29-tuple-as-value.md`).
      if (
        !isSubtype(resultType, COLLECTION_SHAPE_TYPE) &&
        !isSubtype(resultType, 'tuple')
      )
        throw new Error(
          `Operator Definition \`${this.name}\`: a collection handler is defined, but the signature \`${this.signature}\` is not a collection type`
        );
      if (
        isSubtype(resultType, INDEXED_COLLECTION_SHAPE_TYPE) &&
        !this.collection.at
      ) {
        throw new Error(
          `Operator Definition \`${this.name}\` returns an indexed collection, but the \`at\` handler is missing`
        );
      }
      // The ARM-AWARE `at`-handler rule (§6 of the type-variables design).
      // The old blanket check ("a non-indexed result must not define `at`")
      // was disabled because `Map`/`Filter` return an indexed collection only
      // when their input is one — a conditional `at` handler is legitimate.
      // The honest rule is per ARM: an `at` handler is an error only when NO
      // arm could return an indexed collection. Mixed indexed/non-indexed arms
      // with one conditional handler are legal and produce no warning.
      if (
        this.collection.at &&
        !couldReturnIndexedCollection(declaredType) &&
        !isSubtype(resultType, 'tuple')
      )
        throw new Error(
          `Operator Definition \`${this.name}\`: an \`at\` handler is defined, but no arm of the signature \`${this.signature}\` can return an indexed collection`
        );
    }

    let evaluate: _BoxedOperatorDefinition['evaluate'] | undefined = undefined;
    if (def.evaluate && typeof def.evaluate !== 'function') {
      // If the function is scoped, create a local scope
      const scope: Scope | undefined = this.scoped
        ? {
            parent: this.engine.context.lexicalScope,
            bindings: new Map(),
          }
        : undefined;
      // A parameter that the declared signature types with a value kind
      // (`(real | umeasurement) -> …`, `(residue) -> residue`) is typed so
      // in the body too. The body of an untyped parameter is canonicalized
      // with the parameter `unknown`, which folds `x/x` to `1` before a
      // call can pass a kind value; typed by the signature, the parameter
      // holds a possible kind value and `x/x` is kept.
      // The typed form of a boxed literal keeps the bindings of the literal.
      // It is compared with the scope that binds it below, the scope of the
      // definition.
      const declaringScope = otherDeclaringScope(this.engine, this.name);
      const declaredType = this.signature.type;
      const kindTyped =
        this.inferredSignature || this._derivedSignature
          ? undefined
          : this.engine._inScope(declaringScope, () =>
              declarationTypedFunctionLiteral(
                this.engine,
                def.evaluate,
                declaredType
              )
            );
      const given = this.engine.expr(kindTyped ?? def.evaluate, {
        form: 'raw',
        scope,
      });
      // A repair of this definition, or a copy of a definition that keeps its
      // literal, gives the bound literal. The literal as written is then the
      // one that was kept with it.
      const copied = def as {
        _writtenLiteral?: Expression;
        _lambdaLiteral?: Expression;
      };
      const kept = this._rederiving
        ? this._writtenLiteral
        : copied._lambdaLiteral === def.evaluate
          ? copied._writtenLiteral
          : undefined;
      const written = kept ?? given;
      if (!given.isValid) throw Error(`Invalid function ${given.toString()}`);

      // A literal given as MathJSON is bound here, in the scope of the
      // definition, as a boxed literal already is. An operator that reads the
      // body of the function (`D`, `Integrate`, `Limit`, `Solve`) would
      // otherwise bind it in the scope of the caller: with `q := t ↦ i·t`,
      // the `i` of `D(q(i), i)` would be the variable. A literal whose body
      // is invalid when it is bound stays as written: its call gives the
      // error of the body.
      const bound = isFunction(given, 'Function')
        ? this.engine._inScope(declaringScope, () => given.canonical)
        : given;
      const boxedFn = bound.isValid ? bound : written;

      if (isFunction(boxedFn, 'Function') && isFunction(written, 'Function')) {
        this._writtenLiteral = written.isCanonical ? undefined : written;

        // The signature is inferred from the literal as written: `t ↦ a·t` has
        // the result `unknown`, and a call stays valid when `a` is assigned a
        // list after the declaration. A repair or a copy keeps it.
        //
        // Derive both the body and the parameter types with assumptions
        // hidden. Otherwise `assume(p > 3); f := x ↦ (p > 2)` stores a
        // result of `true` that survives `forget(p)`.
        if (this.inferredSignature && kept === undefined)
          this._setSignature(() =>
            this.engine._inScope(declaringScope, () =>
              this._inferredLambdaSignature(written)
            )
          );

        this._isLambda = true;
        this._lambdaLiteral = boxedFn;
        if (this.effectsDeclared) noteEffectContract(this.engine);
        // The types of the bindings that a call of the literal reads for its
        // captured symbols, for the check of a call after one of them
        // changed (`capturedTypesWidened()`). A copy gets the record of the
        // original (`copyDefinitionCapturedTypes()`).
        if (kept === undefined)
          this.engine._inScope(declaringScope, () =>
            noteDefinitionCapturedTypes(this, written)
          );

        // If the body froze a juxtaposition as multiplication only because its
        // leading symbol had no function definition yet, wait on that symbol:
        // definition order must not change semantics
        // (`provisional-application.ts`).
        registerProvisionalDependents(this.engine, boxedFn, this);

        // Derive the effect set from the BODY unless the caller stated it (as
        // `effects:`, as an effect-annotated signature, or as the legacy
        // `pure` / `drawsRandom` sugar). A user function is otherwise born
        // pure — the empty effect set — so `f() := Random()` would
        // claim to be a pure — hence CONSTANT — expression while drawing from
        // the stream on every call. Two things break on that lie:
        // `Add`/`Multiply` keep a PURE operand raw under `.N()` and
        // re-evaluate it (drawing twice, see `library/arithmetic.ts`), and
        // `WithRandomSeed`'s pending-draw gate is keyed on `drawsRandom`, so a
        // partially-evaluated body calling `f` loses its frame and silently
        // resumes with LIVE draws (the Tycho item 104 failure).
        // `readsRandomFrame` is inferred alongside them, for the same gate: a
        // body calling a stochastic ESTIMATOR (`Integrate`) depends on the
        // frame without consuming its indices, so a call that could not finish
        // must keep the frame too.
        const inferred = this.engine._inScope(declaringScope, () =>
          inferFunctionLiteralEffects(this.engine, boxedFn, {
            selfName: this.name,
          })
        );
        // The definition-annotation CHECK. An explicit effect annotation is a
        // contract, accepted iff `inferred ⊆ declared` (over-declaring
        // weakens, and is allowed). The contract is the set the AUTHOR stated
        // — this update's, or the one a previous update declared and this one
        // says nothing about (re-`Assign`ing a body must not silently rewrite
        // a declared contract into whatever the new body infers).
        //
        // The trusted-annotation escape (v5): when the walk saw an UNRESOLVED
        // named head the check cannot run — the head is opaque at this moment,
        // the same residual trust class as an opaque host declaration — so the
        // annotation installs as stated and is NOT revalidated when the head
        // later resolves (no dependency tracking).
        const declared: StatedEffects | undefined = this.effectsDeclared
          ? effects.stated
            ? effects
            : { stated: true, effects: this._effects }
          : undefined;
        if (declared !== undefined) {
          // A re-derivation of a contract that was trusted at install
          // (`_contractTrusted`) is not checked either.
          const trusted = this._rederiving && this._contractTrusted;
          if (!this._rederiving)
            this._contractTrusted = inferred.unresolvedHead;
          if (
            !inferred.unresolvedHead &&
            !trusted &&
            !isEffectSubset(inferred.effects, declared.effects)
          )
            throw new EffectContractError(
              this.name,
              declared.effects,
              inferred.effects,
              // This definition's OWN effects-axis history: correct for the
              // one in-place `_update()` (the provisional re-derivation
              // cascade, where `this` is the contract's prior holder), and
              // automatically `undefined` during construction (fresh
              // object, empty history) — which is also the right answer for
              // a construction-stated contract.
              latestDeclaredEffectsSite(this)
            );
          effects = declared;
          // A declared contract is authoritative on frame participation too,
          // but a draw the walk positively SAW is retained: an `any` contract
          // absorbs `{random}`, and `drawsRandom` requires an explicit label.
          inferredDraws = inferred.draws;
          // A declared contract never re-derives: the stated set is what
          // callers may rely on, and noticing that a later conformance has
          // made it false is the widening guard's job, not this cache's.
          this._deriveEffects = undefined;
        } else if (!effects.stated) {
          // The default-`!scope` ceiling (ruled 2026-08-15): a definition
          // with NO effect annotation guarantees it does not mutate the
          // world — escaping writes are opt-in via the `scope` label. The
          // trigger is the walk's PROVEN-mutation bit, never the `scope`
          // label of the inferred set: `{any}` from an unresolved
          // forward-referenced head must stay optimistic (the v5
          // dependency-order ruling), or mutual recursion breaks. Anonymous
          // literals are not gated — they have no annotation surface (the
          // lambda specifier slot is deferred) and are never installed here;
          // their arrows still carry the inferred `scope` honestly.
          if (inferred.escapingWrite && !this._bindsLocal)
            throw new EffectContractError(
              this.name,
              undefined,
              inferred.effects,
              undefined,
              /* scopeDefault */ true
            );
          effects = { stated: true, effects: inferred.effects };
          inferredDraws = inferred.draws;
          // If the walk consulted an effect set that is itself derived from
          // the conformance registry — a protocol dispatcher's union over the
          // conformers of a BARE requirement — freezing what it saw would go
          // stale the moment the next conformance widens that union. Install a
          // deriver that re-runs this very inference instead. Otherwise clear
          // any deriver a previous definition of this name installed: a
          // redefinition must not keep re-deriving from a discarded body.
          this._deriveEffects = inferred.consultsRegistry
            ? this._makeLiteralEffectsDeriver(
                boxedFn,
                def.readsRandomFrame === undefined
              )
            : undefined;
        } else this._deriveEffects = undefined;
        if (def.readsRandomFrame === undefined)
          this.readsRandomFrame = inferred.readsRandomFrame;
      }

      const applyLiteral = applicable(boxedFn);
      // When the type of an argument does not decide an annotation of the
      // literal, the handler declines: the call keeps its name and its binding
      // over the evaluated arguments, and a later evaluation checks the value.
      const fn: typeof applyLiteral = (xs, options) => {
        const result = applyLiteral(xs, options);
        if (isThenable(result))
          return (result as unknown as Promise<Expression | undefined>).then(
            (value) =>
              isUndecidedLiteralApplication(value, boxedFn) ? undefined : value
          ) as unknown as Expression;
        return isUndecidedLiteralApplication(result, boxedFn)
          ? undefined
          : result;
      };
      // Thread the caller's options (esp. `numericApproximation` from
      // `.N()`) into the lambda: the approximation is applied INSIDE the
      // function's scope frame (see makeLambda), never by re-evaluating
      // the result in the caller's dynamic context — which would break
      // lexical scoping.
      //
      // A `lazy` definition backed by a literal (a host `ce.declare('f', {
      // lazy: true, evaluate: ‹Function literal› })`) receives its operands
      // unevaluated; the literal must then bind them as written rather than
      // evaluate them itself, or the flag would be silently undone one level
      // down. Read at call time, so a later `_update({ lazy })` is honored.
      // The breadcrumb of a surplus argument names this definition
      // (`ApplyOptions.arityFrame`): `h(1, 2, 3)` for a two-parameter `h`
      // is `Error("unexpected-argument", "3")` with the frame `(h, 3)`.
      const arityFrame = { operator: this.name, firstArgumentIndex: 1 };
      // Under `.N()`, the written operands (`options.expression`, the node
      // being evaluated; `xs` holds their approximations) are recorded
      // behind the activations (`exactArgumentSources`), so that a jump in
      // the body reads the exact value of its operand where the float is
      // near the jump: `f((25! − 1)/24!).N()` for `f(x) := Floor(x)` was
      // 25 where `Floor((25! − 1)/24!).N()` is 24. A literal held as a
      // VALUE takes the same rule in `applyFunctionLiteralWith`
      // (`boxed-function.ts`). A lazy definition holds its operands.
      const exactSources = (
        xs: ReadonlyArray<Expression>,
        options: { numericApproximation?: boolean; expression?: Expression }
      ) =>
        options.expression !== undefined &&
        isFunction(options.expression) &&
        options.expression.nops === xs.length &&
        recordsWrittenArguments(this.engine, options.numericApproximation)
          ? exactArgumentSources(this.engine, options.expression.ops)
          : undefined;
      // The signature that the engine derived from the literal when the
      // definition was made is not derived again when a captured symbol of
      // the body changes type later (an assignment to `y` in
      // `g(x) := [-x, y]`), and a captured symbol can hold a value of
      // another type than the body was typed with. In both cases the value
      // of the call is compared with the static type of the call node, and
      // a value outside it is an `incompatible-type` error
      // (`resultOutsideCallType()`). The node type describes a mapped or a
      // partial application too. The literal does not refuse the call
      // itself while this check runs (`withCallerCapturedCheck()`).
      // (User decision 2026-10-25, option (c) of CE-473 in `ROADMAP.md`.)
      const capturedCheck = (): boolean =>
        isFunction(boxedFn, 'Function') &&
        ((this.inferredSignature && capturedTypesWidened(this)) ||
          capturedValueMismatchNow(boxedFn));
      const checkedCall = <T>(
        callNode: Expression | undefined,
        call: () => T
      ): T => {
        if (!capturedCheck()) return call();
        const callType =
          callNode?.type ??
          this.engine.type(functionResult(this.signature.type) ?? 'unknown');
        const check = (result: Expression | undefined) =>
          resultOutsideCallType(this.engine, callType, true, result) ?? result;
        const result: unknown = withCallerCapturedCheck(boxedFn, call);
        if (result instanceof Promise)
          return result.then((x: Expression | undefined) => check(x)) as T;
        return check(result as Expression | undefined) as T;
      };
      evaluate = (xs, options) => {
        const applyOptions: ApplyOptions = this.lazy
          ? { ...options, holdArguments: true, arityFrame }
          : {
              ...options,
              arityFrame,
              exactSources: exactSources(xs, options),
            };
        // The common case calls the literal directly: a recursion adds no
        // stack frame for the check.
        if (!capturedCheck()) return fn(xs, applyOptions);
        return checkedCall(options.expression, () => fn(xs, applyOptions));
      };
      Object.defineProperty(evaluate, 'toString', {
        value: () => boxedFn.toString(),
      }); // For debugging/_printScope
      // The asynchronous route applies the literal with its statements
      // awaited (`ApplyOptions.awaitStatements`), on a private copy of the
      // evaluation-context stack: the frame of the call stays on it while
      // the application is suspended, and an application of another
      // evaluation does not see it. It travels with the handler, so a
      // handler that replaces this one takes it away.
      Object.defineProperty(evaluate, 'applyAwaiting', {
        value: (xs: ReadonlyArray<Expression>, options: ApplyOptions) => {
          const engine = this.engine;
          const effects =
            options._effects ?? engine._evaluationEffects ?? engine.effects;
          const stack = copyContextStack(
            options._contextStack ?? engine._evalContextStack
          );
          const carried: ApplyOptions = {
            ...options,
            _effects: effects,
            _contextStack: stack,
            awaitStatements: true,
            arityFrame,
            exactSources: this.lazy
              ? undefined
              : exactSources(
                  xs,
                  options as {
                    numericApproximation?: boolean;
                    expression?: Expression;
                  }
                ),
          };
          const run = () =>
            runWithEvaluationEffects(
              engine,
              effects,
              () =>
                fn(
                  xs,
                  this.lazy ? { ...carried, holdArguments: true } : carried
                ),
              stack,
              options._precisionWindow
            );
          if (!capturedCheck()) return run();
          return checkedCall(
            (options as { expression?: Expression }).expression,
            run
          );
        },
      });
    } else if (typeof def.evaluate === 'function') {
      evaluate = def.evaluate;
    } else {
      evaluate = this.evaluate;
    }

    this.evaluate = evaluate;

    // A standard-library definition maps every operand when its declared
    // signature marks every parameter `broadcastable<T>` (`_broadcastSlots`;
    // `docs/plans/2026-11-28-binding-model-phase1-implementation.md`), and
    // so does an operator with a handler whose every parameter is
    // `broadcastable<T>` with cells that hold no list and no tuple. Any
    // other definition does not: a function literal, where the operator-wide
    // map would add leaf mapping to the one-rank mapping of
    // `broadcastable<value>`, and a mixed definition, where it would also
    // map a sibling slot that binds whole (`list<number>`); the
    // per-position plan maps the declared positions of both.
    // A definition that mapped before keeps doing so while its parameters
    // keep their meaning (`mapsFrom`).
    if (!this._mapsEveryOperand && !this._isLambda) {
      if (this._broadcastSlots !== undefined) this._mapsEveryOperand = true;
      else if (
        (mapsFrom !== undefined &&
          keepsMappedParameters(mapsFrom, this.signature.type)) ||
        (!this._isMultiClause &&
          this.lazy !== true &&
          !this.scoped &&
          (typeof def.evaluate === 'function' ||
            typeof def.evaluateAsync === 'function') &&
          signatureMapsEveryPositionToCells(this.signature.type))
      )
        this._mapsEveryOperand = true;
    }
    this._mapsEveryOperandFrom = this._mapsEveryOperand
      ? parameterKey(this.signature.type)
      : undefined;

    // An asynchronous-only operator is what the asynchronous route's held-
    // operand walk looks for; the engine records that one exists so that an
    // engine without any skips the walk. Both handlers are assigned by now.
    if (this.evaluateAsync !== undefined && this.evaluate === undefined)
      this.engine._hasAsyncOnlyOperator = true;

    // Attach the resolved effect set to the (possibly just-rebuilt) signature.
    // Re-stamping the retained set is what keeps a signature-only update from
    // silently dropping the effects.
    this._setEffects(effects.stated ? effects.effects : this._effects);
    // The inference-only draw bit moves in lockstep with the effect set: an
    // update that STATES effects (explicitly, or by re-running the body
    // inference) replaces it, so a redefinition cannot leave it stale; one that
    // states nothing retains it, exactly as it retains `_effects`.
    if (effects.stated) this._inferredDraws = inferredDraws;
  }
}

/** An effect set together with whether this declaration said anything about
 * effects at all — "unstated" and "stated as pure" are different inputs. */
type StatedEffects = { stated: boolean; effects: EffectSet | undefined };

const UNSTATED_EFFECTS: StatedEffects = { stated: false, effects: undefined };

/**
 * Translate the legacy `pure` / `drawsRandom` authoring flags into an effect
 * set. The normative truth table (`docs/EFFECTS-MODEL.md`, "One source of
 * truth — and the flag migration"):
 *
 * | `pure`          | `drawsRandom`    | effects                          |
 * |-----------------|------------------|----------------------------------|
 * | `true`/omitted  | `false`/omitted  | ∅ (pure)                         |
 * | `false`         | `true`           | `{random}`                       |
 * | omitted         | `true`           | `{random}`                       |
 * | `false`         | `false`/omitted  | `{any}` — unclassified impurity  |
 * | `true`          | `true`           | registration error               |
 *
 * The `{any}` row is deliberate: `pure: false` promises only "not pure", and
 * an opaque host function may be entropy or IO (`RandomExpression` is the live
 * counterexample). `{scope}` — and every other capability label — is only ever
 * assigned EXPLICITLY.
 *
 * Both flags omitted is not the first row: it is no statement at all, and must
 * not override an effect-annotated signature.
 */
function legacyFlagEffects(
  name: string,
  pure: boolean | undefined,
  drawsRandom: boolean | undefined
): StatedEffects {
  if (pure === undefined && drawsRandom === undefined) return UNSTATED_EFFECTS;
  if (pure === true && drawsRandom === true)
    throw new Error(
      `Operator Definition \`${name}\`: the \`pure\` and \`drawsRandom\` flags are contradictory — a draw from the random stream is not pure`
    );
  if (drawsRandom === true) return { stated: true, effects: ['random'] };
  if (pure === false) return { stated: true, effects: 'any' };
  return { stated: true, effects: undefined };
}

/**
 * True when SOME arm of `type` could return an indexed collection — the
 * arm-aware half of the `at`-handler check (§6 of the type-variables design).
 *
 * `couldMatch`, not `isSubtype`: the question is "could this ever be indexed",
 * so a `collection<…>` result (`Map`'s) counts. `type` must already carry the
 * D6 bound-reading (variables replaced by their bounds).
 */
function couldReturnIndexedCollection(type: Type): boolean {
  const arms = (typeof type !== 'string' && type.kind === 'intersection'
    ? signatureArms(type)
    : undefined) ?? [type];
  return arms.some((arm) => {
    const result = functionResult(arm);
    if (result === undefined) return false;
    return couldBeIndexed(result);
  });
}

/**
 * The per-result-node half of {@link couldReturnIndexedCollection}.
 *
 * `couldMatch` compares collection kinds LIKE WITH LIKE, so a parameterized
 * `collection<T>` result answers `false` against the bare `indexed_collection`
 * primitive even though `indexed_collection` is a SUBKIND of `collection`, not
 * a sibling (`Filter`'s bare `collection` result answers `true` only because
 * the fallback is assignability). Ask the question the rule means — could this
 * value be an indexed collection of its own element type.
 *
 * The repair must DISTRIBUTE over a union: `couldMatch` itself distributes, so
 * a result written `collection<number> | set<number>` answers `false` for the
 * `collection` member and would drop straight through a whole-node test — the
 * definition would then reject an `at` handler despite a possibly-indexed arm.
 */
function couldBeIndexed(result: Type): boolean {
  if (couldMatch(result, 'indexed_collection')) return true;
  if (typeof result !== 'object') return false;
  if (result.kind === 'collection')
    return couldMatch(result, {
      kind: 'indexed_collection',
      elements: result.elements,
    });
  if (result.kind === 'union') return result.types.some(couldBeIndexed);
  return false;
}

/**
 * Arms of an overload set that differ **only** by their effect specifier are a
 * definition error (`docs/EFFECTS-MODEL.md`, "Overloads").
 *
 * Selection is a typing concern driven by the ARGUMENT types; effects merely
 * break a tie between arms already equally specific there. Two arms identical
 * modulo effects therefore leave the tie-break as the only discriminator, and
 * it would silently pick the pure one at every call site — an overload set that
 * cannot express what its author wrote. Rejected at registration, like every
 * other definition contradiction.
 *
 * Only an INTERSECTION is an overload set (see `overloadArms`); a plain
 * signature has a single arm, and a union of signatures is not resolved to one.
 */
function assertArmsDistinguishableWithoutEffects(
  name: string,
  type: Type
): void {
  if (typeof type === 'string' || type.kind !== 'intersection') return;
  const arms = signatureArms(type);
  if (arms === undefined || arms.length < 2) return;
  // Pairwise, on the arms with their effect specifier stripped: identical
  // shapes are a conflict exactly when the effect sets differ (identical arms
  // are a plain duplicate, which the type reducer already collapses).
  const stripped = arms.map((arm) => typeToString(stripArrowEffects(arm)));
  for (let i = 0; i < arms.length; i++)
    for (let j = i + 1; j < arms.length; j++)
      if (
        stripped[i] === stripped[j] &&
        !sameEffectSet(arms[i].effects, arms[j].effects)
      )
        throw new Error(
          `Operator Definition \`${name}\`: the overload arms \`${typeToString(
            arms[i]
          )}\` and \`${typeToString(
            arms[j]
          )}\` differ only by their effects; overload arms must be distinguishable by their argument types`
        );
}

/**
 * Validate and canonicalize an `invokes:` declaration — a uniform boolean, or
 * a map from 0-based operand index to a boolean. A `keeps:` declaration has
 * the same form (`field`).
 *
 * Fails closed, like {@link normalizeDischarges}: a non-integer or negative
 * index, or a non-boolean value, is a registration error rather than a
 * silently ignored declaration that would leave the operator over- (or worse,
 * under-) reporting the latent half of its operands' effects.
 *
 * Entries that are `true` are the default and are dropped; a map that says
 * nothing else collapses to the uniform `true`.
 */
function normalizeInvokes(
  name: string,
  invokes: boolean | { readonly [operandIndex: number]: boolean },
  field: 'invokes' | 'keeps' = 'invokes'
): boolean | { readonly [operandIndex: number]: boolean } {
  if (typeof invokes === 'boolean') return invokes;
  const result: { [operandIndex: number]: boolean } = {};
  let count = 0;
  for (const key of Object.keys(invokes)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0)
      throw new Error(
        `Operator Definition \`${name}\`: the \`${field}\` field is keyed by operand index; \`${key}\` is not one`
      );
    const value = invokes[index];
    if (typeof value !== 'boolean')
      throw new Error(
        `Operator Definition \`${name}\`: the \`${field}\` entry at operand ${index} must be a boolean`
      );
    if (value) continue;
    result[index] = false;
    count += 1;
  }
  return count === 0 ? true : result;
}

/**
 * Validate and canonicalize a `discharges:` declaration — a map from 0-based
 * operand index to the labels the operator absorbs at that position.
 *
 * Fails closed, like {@link normalizeEffectSet}: a non-integer index, a
 * negative index, an unknown label or `'any'` (the top is not dischargeable —
 * a discharge set is finite by construction) is a registration error, never a
 * silently ignored declaration that would leave the operator propagating what
 * it claims to absorb.
 */
function normalizeDischarges(
  name: string,
  discharges: { readonly [operandIndex: number]: readonly EffectLabel[] }
): { readonly [operandIndex: number]: readonly EffectLabel[] } | undefined {
  const result: { [operandIndex: number]: readonly EffectLabel[] } = {};
  let count = 0;
  for (const key of Object.keys(discharges)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0)
      throw new Error(
        `Operator Definition \`${name}\`: the \`discharges\` field is keyed by operand index; \`${key}\` is not one`
      );
    const labels = normalizeEffectSet(discharges[index]);
    if (labels === undefined) continue;
    if (labels === 'any')
      throw new Error(
        `Operator Definition \`${name}\`: \`any\` cannot be discharged at operand ${index}; a discharge set is a finite set of labels`
      );
    result[index] = labels;
    count += 1;
  }
  return count === 0 ? undefined : result;
}

/**
 * Throw when `value`, the `derivative` key of the definition of the operator
 * `name`, has neither of the two forms of `OperatorDerivative`: a handler
 * function, or an array with one function literal per argument. Each entry
 * of the array is a `["Function", …]` MathJSON array or a boxed `Function`
 * expression.
 */
function assertValidDerivativeKey(name: string, value: unknown): void {
  if (typeof value === 'function') return;
  const isLiteral = (x: unknown): boolean =>
    (Array.isArray(x) && x[0] === 'Function') ||
    (isExpression(x) && x.operator === 'Function');
  if (Array.isArray(value)) {
    // A single function literal, not in an array: the most likely mistake.
    if (value[0] === 'Function')
      throw new Error(
        `Operator Definition \`${name}\`: the \`derivative\` key is a single function literal: wrap it in an array: one literal per argument`
      );
    const i = value.findIndex((entry) => !isLiteral(entry));
    if (i < 0) return;
    throw new Error(
      `Operator Definition \`${name}\`: entry ${i} of the \`derivative\` key is not a function literal (a ["Function", body, ...parameters] expression)`
    );
  }
  if (isExpression(value) && value.operator === 'Function')
    throw new Error(
      `Operator Definition \`${name}\`: the \`derivative\` key is a single function literal: wrap it in an array: one literal per argument`
    );
  throw new Error(
    `Operator Definition \`${name}\`: the \`derivative\` key must be a function, or an array with one function literal per argument`
  );
}

/**
 * Throw an error when `role`, a role that the `operands` handler of the
 * operator `name` returned, is not one that the engine implements, is `raw`
 * or `opaque` on an operator that is not lazy, is `held` on a lazy
 * operator, or is `bound` or `clause` on an operator that is not a
 * `binder`. A `raw` or an `opaque` operand is not canonicalized, and the
 * operands of an operator that is not lazy are all canonicalized before its
 * handlers run. A `held` operand is canonical but not evaluated, and a lazy
 * operator canonicalizes none of its operands: there, an operand that the
 * handler reads as written is `raw`. An operator is a binder when its
 * handler gives a `bound` or a `clause` role for one of the placeholder
 * operand lists of the declaration (`_update()`): a role that only an
 * application gives would declare a variable in a scope that the operator
 * does not have.
 */
function checkOperandRole(
  name: string,
  role: OperandRole,
  lazy: boolean,
  binder: boolean
): void {
  switch (role.kind) {
    case 'value':
    case 'statement':
      return;
    case 'raw':
    case 'opaque':
      if (lazy) return;
      throw new Error(
        `Operator Definition \`${name}\`: the operand role \`${role.kind}\` requires \`lazy\``
      );
    case 'held':
      if (!lazy) return;
      throw new Error(
        `Operator Definition \`${name}\`: the operand role \`held\` is not valid on a \`lazy\` operator, which canonicalizes none of its operands: use the role \`raw\``
      );
    case 'bound':
    case 'clause':
      if (binder) return;
      throw new Error(
        `Operator Definition \`${name}\`: the operand role \`${role.kind}\` is given for an application, but not for the operands that the engine gives the \`operands\` handler when the operator is declared (zero to three \`Nothing\` operands). Give the roles of the bound variables for these operands too, so that the operator is declared as a binder`
      );
    default:
      throw new Error(
        `Operator Definition \`${name}\`: unknown operand role \`${(role as { kind: unknown }).kind}\``
      );
  }
}

/**
 * Throw when `def` gives a key of the compilation that 0.194.0 removed:
 * `compileHelpers`, `compileShippable`, or the `compile` field of
 * `arithmetic`. A JavaScript caller gets this error, in every mode of the
 * engine, rather than a key that is silently ignored.
 */
function assertNoRemovedCompileKey(name: string, def: object): void {
  const removed = ['compileHelpers', 'compileShippable'].find(
    (k) => (def as Record<string, unknown>)[k] !== undefined
  );
  const arithmetic = (def as { arithmetic?: object }).arithmetic;
  const key =
    removed ??
    ((arithmetic as Record<string, unknown> | undefined)?.compile !== undefined
      ? 'arithmetic.compile'
      : undefined);
  if (key !== undefined)
    throw new Error(
      `Operator Definition \`${name}\`: the key \`${key}\` was removed in 0.194.0. A \`compile\` handler returns an expression, which the compiler lowers. See the migration note of 0.194.0 in the changelog.`
    );
}

/**
 * Refuse the key `broadcastable` of an operator definition, with either
 * value. A parameter declared `broadcastable<T>` maps the operator over a
 * collection argument at its own position, and a parameter of another type
 * takes its argument whole
 * (`docs/plans/2026-11-28-parameter-binding-model.md`, section 3).
 */
function throwRemovedBroadcastFlag(name: string): never {
  throw new Error(
    `Operator definition \`${name}\`: the key \`broadcastable\` was removed. ` +
      `Declare each parameter that maps over a collection as \`broadcastable<T>\` ` +
      `in the signature, for example "(x: broadcastable<number>) -> number".`
  );
}
