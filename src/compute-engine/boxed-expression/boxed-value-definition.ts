import { recordTypeProvenance } from './type-provenance.js';
import { assertWritableImport } from './prepared-import-binding.js';
import { inStaticTypingView } from '../static-typing-view.js';
import { noteSelectionWrite } from './selection-versions.js';
import { activationRecordOf, isActivatedDefinition } from './ambient-chain.js';
import { valueIsHidden } from './hidden-values.js';
import type {
  Expression,
  ExpressionInput,
  ValueDefinition,
  BoxedValueDefinition,
  CollectionHandlers,
  IComputeEngine as ComputeEngine,
  TypeProvenanceEntry,
} from '../global-types.js';
import type { FunctionInterface } from '../types-expression.js';
import {
  callsReach,
  calleeHomesDeclarationCount,
  collectCalleeHomes,
  declaredResultMemoKey,
  noteCalleeHomes,
  inListHypothesisPass,
  resultUnderDeclaredParameters,
  verifiedListHypothesis,
  beginSignatureDerivation,
  endSignatureDerivation,
  noteReentrantSignatureRead,
  type SignatureDerivationFrame,
  withSignatureResult,
  type HomeScope,
} from './declared-parameter-result.js';
import {
  groupSignature,
  hasHomeScope,
  type SignatureGroupMember,
} from './signature-group.js';

import type {
  EffectSet,
  RecordType,
  Type,
  TypeString,
} from '../../common/type/types.js';
import { parseType } from '../../common/type/parse.js';
import { typeToString } from '../../common/type/serialize.js';
import {
  collectionElementType,
  containsSignatureArm,
  DECLARED_MISSING_MESSAGE,
  declaredTypeNamesMissing,
  functionResult,
  isValidType,
  isWildcardFunctionType,
  resolveTypeAlias,
  signatureEffects,
  widen,
} from '../../common/type/utils.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import { isPolymorphicType } from '../../common/type/instantiate.js';
import { reduceType } from '../../common/type/reduce.js';
import { isSubtype } from '../../common/type/subtype.js';

import { defaultCollectionHandlers } from '../collection-utils.js';
import { isInstallingStandardLibrary } from './host-handler-changes.js';
import {
  hasAsyncCollectionHandler,
  noteHostCollectionSource,
  withHostCollectionHandlers,
} from './shared-evaluation-memo.js';
import {
  type FactIndex,
  contextAssumedValues,
  hasAssumptions,
  exclusionsFor,
  getFactIndex,
  isDeclaredTypeOnly,
  isValueShielded,
  typedAs,
  typeFor,
} from './constraint-subject.js';
import type { LatexString } from '../latex-syntax/types.js';
import type { MathJsonExpression } from '../../math-json/types.js';

import { _BoxedExpression } from './abstract-boxed-expression.js';
import { isDictionary, isFunction, isNumber, isSymbol } from './type-guards.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { lazyViewActivationOf } from './lazy-view-context.js';
import {
  hasSignaturePlaceholder,
  inferFunctionLiteralEffects,
  noteEffectContract,
  matchesDeclaredTypeAxes,
  refineDeclaredPlaceholders,
  storeAdmission,
  withArrowEffects,
} from './effects-inference.js';
import { noteOverlapAdmitted } from './store-admission.js';
import {
  forgetProgramVariableStatements,
  noteProgramVariableStatements,
  programVariableStatementsOf,
  recordSingleFunctionSignature,
} from './declared-local.js';
import { isEffectSubset, unionEffectSets } from '../../common/type/effects.js';
import { declaredTypeError } from './type-compatibility-error.js';
import { installParameterDefaults } from './parameter-defaults.js';
import {
  functionLiteralDeclaredSignature,
  functionLiteralParameterName,
  functionLiteralParameterType,
  functionLiteralReturnType,
  isDestructuringParameter,
  isRestParameter,
  noteDefinitionCapturedTypes,
  signatureArgumentsOfSlots,
} from './function-literal.js';
import { asLatexString, isLatexString } from '../latex-syntax/utils.js';
import { parse as parseLatex } from '../latex-syntax/latex-syntax.js';
import { ConfigurationChangeListener } from '../../common/configuration-change.js';
import { CACHE_STATS, recordBump } from '../../common/cache-stats.js';
import { noteSymbolValue } from './residue-class-value-hook.js';
import {
  beforeDefinitionWrite,
  noteDefinitionCreated,
} from './definition-restore-point.js';

/**
 * ### THEORY OF OPERATIONS
 *
 * - The `_value` field IS the current value of the symbol. There is no
 *   separate "evaluation context" values map — the definition object is the
 *   single source of truth.
 *
 * - The `set value()` setter increments `ce._anyVersion` so that cached
 *   results depending on this symbol are invalidated.
 *
 * - The value or type of a constant cannot be changed.
 *
 * - When the type is changed, the value is preserved if it is compatible
 *   with the new type, otherwise it is reset to no value.
 *
 * - When the value is changed, the type is unaffected, and the setter does
 *   not check the value against the type: a definition declared `integer`
 *   keeps the string `"abc"` written to it. `ce.assign()` is the route that
 *   checks a value against the declared type (and types a function literal
 *   with the declared signature). A value written here that is not of the
 *   type is caught later, when a function literal that reads the symbol is
 *   called or compiled (`capturedValueMismatch()`, `function-utils.ts`).
 *
 */

/**
 * Does a trusted (standard-library) definition's value inhabit its declared
 * type? Decided EMPIRICALLY: the value is numericized and the concrete
 * result decides membership exactly (a literal's value always decides — the
 * 2026-08-12 admission ruling). Answers `true` — cannot refute — when the
 * value does not numericize to a number literal or evaluation fails (a
 * library-load ordering issue must not turn into a false alarm). Reached
 * only from inside a `console.assert`, so the production build never runs
 * it.
 */
function trustedValueInhabitsDeclaredType(
  ce: ComputeEngine,
  value: Expression,
  type: BoxedType
): boolean {
  try {
    const n = value.N();
    if (!isNumber(n)) return true;
    return matchesDeclaredTypeAxes(ce, n.type, type, false, n, '');
  } catch {
    return true;
  }
}

/** The definitions whose type is being read from the static type of their
 * stored value (`declaredType`). */
const STATIC_VALUE_TYPE_IN_FLIGHT = new Set<object>();

/** Whether a stored value reads a name or calls a user function, keyed by
 * the value object (a boxed value does not change). */
const READS_A_NAME = new WeakMap<object, boolean>();

/** True when `value`, stored in the variable `name`, is a formula: a symbol
 * other than `name`, or a function expression that reads a symbol or calls
 * a function that is not the library's (`f(1)`). The static type of such a
 * value follows the types of the names it reads (`declaredType`). */
function isFormulaValue(
  name: string,
  value: Expression | null | undefined
): boolean {
  if (value == null) return false;
  if (isSymbol(value)) return value.symbol !== name;
  if (!isFunction(value)) return false;
  let result = READS_A_NAME.get(value);
  if (result === undefined) {
    const visited = new Set<Expression>();
    const visit = (e: Expression): boolean => {
      if (isSymbol(e)) return true;
      if (isDictionary(e)) return e.values.some(visit);
      if (!isFunction(e) || visited.has(e)) return false;
      visited.add(e);
      if (!isLibraryOperator(e)) return true;
      if (e._numericStore !== undefined || e._isLiteralData()) return false;
      return e.ops.some(visit);
    };
    result = visit(value);
    READS_A_NAME.set(value, result);
  }
  return result;
}

/**
 * Preparations of the value of a value definition, keyed by the definition
 * object that is given to the constructor. See `prepareValueWhenBoxed()`.
 */
type ValuePreparation = (
  def: Partial<ValueDefinition>,
  value: Expression
) => Partial<ValueDefinition>;
const VALUE_PREPARATIONS = new WeakMap<object, ValuePreparation>();

/**
 * Prepare the value of `def` when a `_BoxedValueDefinition` is made from
 * `def`: the constructor first converts the value (LaTeX, MathJSON, or a
 * function that makes it) to an expression, then gives `def`, with the
 * converted value, and the converted value to `prepare`, and is made from the
 * definition that `prepare` returns (for example a reconciled function literal
 * and a refined type). `prepare` can also throw to refuse the value.
 *
 * The constructor converts the value in the declaring scope, after the
 * declaration installs the placeholder binding of the name, and with no
 * temporary assumption in force; a preparation made before the declaration
 * would see a different expression. A preparation that throws stops the
 * construction, and the declaration then restores the previous binding
 * (`declareSymbolValue()`). A constant keeps the original value as the one to
 * compute again on a configuration change, and that computation is not
 * prepared again.
 *
 * `def` must be an object that only this declaration uses: the preparation
 * stays with the object.
 */
export function prepareValueWhenBoxed(
  def: object,
  prepare: ValuePreparation
): void {
  VALUE_PREPARATIONS.set(def, prepare);
}

// A definition object that carries this key with `true` makes a value
// definition whose declared type is fixed: its value does not infer it.
export const preparedContractDeclaration = Symbol('prepared-contract');

/** On the definition given to the constructor: the effects of its function
 * literal were checked against the declared ones (`checkEffectContract()`), so
 * the constructor compares the other axes of the type only. `'trusted'` when the
 * check trusted the declared effects (`_contractTrusted`). */
export const checkedEffectContract = Symbol('checked-effect-contract');

export class _BoxedValueDefinition
  implements BoxedValueDefinition, ConfigurationChangeListener
{
  readonly name: string; /** Used for debugging and error messages */

  wikidata?: string;
  description?: string | string[];
  keywords?: string[];
  /** The usage examples, each one line of Epsil source. A definition may
   * give a single string; it is stored as a one-element list. */
  examples?: string[];
  url?: string;

  // `#private`, behind an accessor, as the `engine` of an expression is
  // (`_BoxedExpression`), so that an inspection or a deep comparison of an
  // expression stops at its definition.
  readonly #engine: ComputeEngine;
  private get _engine(): ComputeEngine {
    return this.#engine;
  }

  private _unsubscribeFromConfigurationChange?: () => void;

  // The defValue is the value as specified in the original definition.
  // It is used to update the actual value when the environment changes,
  // for example when the precision of the Compute Engine is changed.
  private _defValue?:
    | LatexString
    | ExpressionInput
    | ((ce: ComputeEngine) => ExpressionInput | null);

  // If `null`, the value needs to be recalculated from _defValue
  // If `undefined`, the value is not defined (for example, the symbol `True` does not have a value: the symbol itself *is* the value)
  private _value: Expression | undefined | null;

  // True when the declaration's value was accepted only because its type
  // overlaps the declared type (`storeAdmission()` gave `'overlap'`). A
  // constant computes its value again from `_defValue` after a configuration
  // change (precision, angular unit), which gives a new expression; that
  // expression is recorded as admitted on overlap too
  // (`noteOverlapAdmitted()`), so each read of the symbol still tests its
  // evaluated value against the declared type.
  private _overlapAdmitted = false;

  // True if `_value` refers to this symbol by name (a self-referential
  // binding like `a := a + 1`). Computed once whenever the value is set.
  private _isSelfReferential = false;

  // If `null`, the type is the type of the value
  // Note that `_type` may be different (wider) than the value's type
  private _type: BoxedType | undefined | null;

  // If true, the `_type` is inferred
  inferredType = false;

  /** True for a declaration binding that the shared sequence hoisted for a
   * `let` (or a block-introducing assignment) before the block's statements
   * were canonicalized, so that a reference from a nested block finds it. Such
   * a binding is `unknown`-typed until its statement runs or a literal
   * initializer types it; it is NOT a free mathematical symbol, so the
   * generic-symbol fold that reads an unknown bare symbol as a number
   * (`classifyCellD`, `library/collections.ts`) does not apply to it: in
   * `let c = match … ; out = join(out, [c])` the literal `[c]` is a `list`,
   * not a `vector<1>`, and `out` is not typed `list<number>` from it.
   * A Program uses the same declaration/admission rules; `_programVariable`
   * distinguishes its caller-owned lifetime from a Block activation.
   * @internal */
  _blockLocal = false;
  /** A persistent variable declared by a Program, without a Block activation. */
  _programVariable = false;

  /** The marks of a definition whose value an activation holds, of a
   * parameter of a function literal and of the variable of a binder
   * (`ambient-chain.ts`, `function-literal.ts`, `binders.ts`). Fields, so
   * that marking a definition does not change the shape of the object. */
  _activated?: true;
  _functionLiteralParameter?: true;
  _isBinderVariable?: true;

  /** The declared PLACEHOLDER SKELETON, when the declaration's type was a
   * bare collection constructor (`list`, `set`, `dictionary`, `collection`,
   * `indexed_collection` — each constrains collection kind without restricting
   * contents). The skeleton is the CONTRACT and never
   * moves; `_type` then carries the current element REFINEMENT, recomputed
   * from each assignment (`docs/INFERENCE_ROADMAP.md`, Phase 1 — ruled
   * 2026-08-18: re-refine on re-assignment; element only; `typeof` shows
   * the refinement). Assignment compatibility is checked against the
   * skeleton, so `a: list` still refuses `a = 42` after refining to
   * `list<integer>`, while `a = ["x"]` re-refines. `undefined` for
   * every other declaration. */
  _placeholderSkeleton: Type | undefined = undefined;

  /** The declared function signature as written, when it has `unknown`
   * slots (`hasSignaturePlaceholder`), such as `(unknown) -> unknown`. An
   * `unknown` slot is a placeholder, not a contract, so the signature this
   * definition reports is DERIVED on each read: the skeleton refined from
   * the current type of the stored function value
   * (`refineDeclaredPlaceholders`). Thus the result slot follows the body.
   * When a head that the body calls is bound after this assignment, the
   * reported result changes with the body's type, as it does for a symbol
   * declared with the bare `function` type. Each new assignment is checked
   * against the skeleton, not against an earlier refinement. `undefined`
   * for every other declaration. Read only while `inferredType` is false:
   * an inferred signature is the recorded one (`declaredType`). */
  _signatureSkeleton: Type | undefined = undefined;

  /** A sequence initializer or annotation fixed this binding's static contract. */
  _fixedInitializationType = false;

  /** The contract of this local is a dictionary type that its initializer
   * gave, widened from a dictionary or a record (`widenLocalType()`), not a
   * written annotation, or the type of a constant whose initializer is such
   * a local or a merge that spreads one (`_dictionaryInitializer`,
   * `initializeLocalContract()`).
   * Read by `widenedDictionaryLocalAdmission()`
   * (`validate.ts`). */
  _widenedDictionaryContract = false;

  /** See `types-definitions.ts`. */
  _dictionaryInitializer: Expression | undefined = undefined;

  /** See `types-definitions.ts`. */
  _requiresInitialization = false;

  /** See `types-definitions.ts`. */
  _initializedByDeclaration = false;

  /** See `BoxedValueDefinition._mappedNumberInitializer`. */
  _mappedNumberInitializer: Expression | undefined = undefined;

  /** Memo of the signature derived from `_signatureSkeleton`, keyed on the
   * identities of the skeleton and of the stored value's type object.
   */
  private _signatureMemo:
    | {
        skeleton: Type;
        value: Expression;
        /** The texts of the value's type that gave `type` under the same
         * versions, callee homes and definitions. A recursive body's type
         * can be read at several depths of its recursive calls, depending
         * on which body caches are warm, and each depth gives the same
         * signature. */
        valueTypes: Set<string>;
        versions: string;
        /** The home scopes of the declared functions the body calls,
         * transitively (`collectCalleeHomes`), and the declarations counted
         * along their chains when the result was derived. */
        calleeHomes: HomeScope[];
        calleeCount: number;
        type: BoxedType;
        /** The engine's semantic, world and definition versions when the
         * result was derived: they move when a value is written, and when a
         * function is redefined or retyped. */
        definitions: string;
        /** The definitions that the free symbols of the body resolved to
         * when the result was derived (`_freeSymbolDefinitions`). */
        freeDefinitions: ReadonlyArray<object | undefined>;
      }
    | undefined = undefined;

  /** True while `_deriveSignature` reads the stored value's type. A
   * transient re-entrancy guard, not state. */
  private _derivingSignature = false;

  /** The result type a RECURSIVE call of the stored function reads while
   * `_deriveSignature` verifies its list hypothesis: the re-entrant read
   * answers the recorded type with its result slot replaced by this type.
   * `undefined` outside that pass, where the re-entrant read answers the
   * recorded type unchanged. Transient, not state. */
  private _recursionResult: Type | undefined = undefined;

  /** True while a group derivation of a cycle of calls holds this
   * definition (`deriveSignatureGroup`, `signature-group.ts`). Transient,
   * not state. */
  private _inSignatureGroup = false;

  /** The skeleton that {@link _wildcardRecursiveSignature} derives the
   * signature from, with the function literal it was built for, or no
   * skeleton when that literal does not call itself (then with the engine
   * versions the answer was read at). Rebuilt when the stored literal
   * changes; the skeleton object stays the same between reads so that the
   * signature memo, which keys on its identity, can hit. Not state. */
  private _wildcardSkeleton:
    | {
        literal: Expression;
        versions: string;
        skeleton: BoxedType | undefined;
      }
    | undefined = undefined;

  // History of writes to this definition's type (see `TypeProvenanceEntry`
  // in `types-definitions.ts` and the phase-1 design in
  // `docs/TYPE-SYSTEM.md`). Declared here
  // — rather than assigned on demand — so recording provenance does not
  // change the object's shape; allocated on the first recorded write.
  // Explicit declarations and value-promoted types record no entry (they
  // are derivable from `inferredType`), so most definitions never allocate.
  _typeProvenance: TypeProvenanceEntry[] | undefined = undefined;

  // Annotation provenance on the EFFECTS axis of a function-typed declaration
  // — the effects-axis analog of `inferredType` (`docs/EFFECTS-MODEL.md`,
  // "Annotation provenance"). True when the declaration STATED the arrow's
  // effects (a non-empty specifier, or the `pure` keyword, which the type
  // itself cannot record). False — the default — leaves effects on the
  // inferred track.
  declare effectsDeclared: boolean;
  #effectsDeclared = false;

  /** The function literal whose declared effects were trusted when it was
   * installed. A definition that holds another value now has a contract that
   * is not trusted. See {@link _contractTrusted}. */
  private _trustedLiteral: Expression | undefined = undefined;

  /** True when the declared effects of this definition were installed over a
   * name that had no definition, as `_contractTrusted` of an operator
   * definition. A later definition of that name does not check them.
   * @internal */
  get _contractTrusted(): boolean {
    // The value of a constant can be computed again from its declaration, and
    // is then another object. It never becomes another function.
    return (
      this._trustedLiteral !== undefined &&
      (this._isConstant || this._trustedLiteral === this._heldValue())
    );
  }

  /** Record whether the check of the literal held now trusted the declared
   * effects. @internal */
  _noteContractTrust(trusted: boolean): void {
    this._trustedLiteral = trusted ? this._heldValue() : undefined;
  }

  // Keep the flag on a spread definition, including an explicit false.
  private static readonly _EFFECTS_DECLARED: PropertyDescriptor = {
    enumerable: true,
    configurable: true,
    get(this: _BoxedValueDefinition): boolean {
      return this.#effectsDeclared;
    },
    set(this: _BoxedValueDefinition, declared: boolean) {
      this.#effectsDeclared = declared;
      if (declared) noteEffectContract(this._engine);
    },
  };

  // If `true`, the value or type cannot be changed
  _isConstant = false;

  // Debug tombstone (`binding-tombstone.ts`): where and in which scope this
  // binding was discarded. Only ever set when `ce._debugBindings` is on;
  // declared here (rather than assigned on demand) so turning the flag on does
  // not change the object's shape.
  _deadStack: string | undefined = undefined;
  _deadScope: string | undefined = undefined;

  // The number of live evaluation contexts whose scope holds this definition
  // (`countHolders`, `engine-scope.ts`). The pop of a context disposes the
  // definition only when no other live context holds it.
  // It counts frames, not a state of the record.
  _holders = 0;

  // Bumped on every semantic change to THIS definition (value write, type
  // change, disposal). Used with binding-identity re-resolution to validate
  // per-dependency caches (the `Comprehension` element memo) without an
  // engine-global invalidation.
  _writeVersion = 0;

  // If 'never', the symbol is replaced by its value during canonicalization.
  // If 'evaluate', the symbol is replaced by its value during evaluation.
  // If 'N', the symbol is replaced during a numeric evaluation.
  holdUntil: 'never' | 'evaluate' | 'N' = 'evaluate';

  // The raw body of a macro definition (`ce.declare(name, { macro })`,
  // `macro.ts`). A macro definition has no value and the type `unknown`.
  // Set once, by the constructor, and only on a macro definition: `declare`
  // makes no own field on the others, so a spread of a definition carries no
  // `macro`, and a field snapshot has nothing to keep.
  declare macro?: MathJsonExpression;

  // Those optional handlers are used to compare the symbol with other
  // symbols or values. This is useful for example with sets
  eq?: (a: Expression) => boolean | undefined;
  neq?: (a: Expression) => boolean | undefined;
  cmp?: (a: Expression) => '=' | '>' | '<' | undefined;

  // This optional handler is used to do collection operations on the symbol
  collection?: CollectionHandlers;

  // This optional handler is used to evaluate subscripted expressions of this symbol
  subscriptEvaluate?: (
    subscript: Expression,
    options: { engine: ComputeEngine; numericApproximation?: boolean }
  ) => Expression | undefined;

  constructor(
    ce: ComputeEngine,
    name: string,
    def: Partial<ValueDefinition>,
    options?: {
      /** Set by the standard-library install route only
       * (`setSymbolDefinitions`): the library's declared types are
       * TRUSTED, so a value whose STATIC type cannot witness the
       * declaration (an unevaluated constant such as `GoldenRatio`'s
       * `(1+√5)/2` against a value-bracket range) is not refused — it is
       * validated EMPIRICALLY instead, under `console.assert`, which the
       * production build strips. User `ce.declare` never sets this and
       * keeps the throwing check. (User-ruled 2026-08-23.) */
      trustedLibraryDefinition?: boolean;
    }
  ) {
    noteDefinitionCreated(ce, this);
    Object.defineProperty(
      this,
      'effectsDeclared',
      _BoxedValueDefinition._EFFECTS_DECLARED
    );
    this.#engine = ce;
    this.name = name;
    this._fixedInitializationType =
      (def as { [preparedContractDeclaration]?: true })[
        preparedContractDeclaration
      ] === true;
    // A definition made during a boxing is narrowed by the uses of that
    // boxing (`binding-unit.ts`).
    ce._boxingState.noteDefinitionMade(this);
    // The whole constructor is a type WRITE: the `declare(name, { value })`
    // route derives `_type` from the value it is handed, and that derived type
    // is a contract the next `forget()` must not falsify. Running the body
    // with the assumptions hidden is what keeps `declare q real; assume q > 3;
    // declare M { type: list, value: [q] }` storing `list<real>` rather than
    // `list<real<3<..>>` (`docs/plans/2026-08-29-assumptions-as-facts-type.md`
    // §2.4). Everything else the body does — validation, handler copying — is
    // unaffected by the hiding, so the bracket spans the whole of it rather
    // than the derivation alone.
    ce._withoutFacts(() => this._construct(def, options));
  }

  private _construct(
    def: Partial<ValueDefinition>,
    options?: { trustedLibraryDefinition?: boolean }
  ): void {
    const ce = this._engine;

    // The value as the declaration gives it: a constant computes it again on
    // a configuration change.
    const givenValue = def.value;
    const prepare = VALUE_PREPARATIONS.get(def);
    if (prepare !== undefined) {
      const value = dynamicValue(ce, def.value);
      if (value !== undefined) def = prepare({ ...def, value }, value);
    }

    if (def.wikidata) this.wikidata = def.wikidata;
    if (def.description) this.description = def.description;
    if (def.keywords) this.keywords = def.keywords;
    if (def.examples !== undefined)
      this.examples =
        typeof def.examples === 'string' ? [def.examples] : [...def.examples];
    if (def.url) this.url = def.url;

    if (def.holdUntil) this.holdUntil = def.holdUntil;

    if (def.macro !== undefined) this.macro = def.macro;

    if (def.isConstant) {
      this._isConstant = def.isConstant;
      // Note it's OK for a constant to have no value (e.g. True)
      this._defValue = givenValue;
    }

    if (def.type) {
      // Note: the type can be narrowed or widened. The canonicalization
      // handlers cannot make assumptions based on the type.
      // A type STRING may name a type declared in this engine's scopes, so it
      // has to be parsed against the resolver — without it `{ type: "point" }`
      // fails to parse and reports the user type as invalid. And `isValidType`
      // takes a `Type`, not a `BoxedType`: handing it the wrapper made every
      // `{ type: ce.type(…) }` declaration report "invalid".
      const type =
        def.type instanceof BoxedType
          ? def.type.type
          : parseType(def.type, ce._typeResolver);
      if (!isValidType(type))
        throw new Error(
          [
            `Symbol \`${this.name}\``,
            `The type \`${def.type}\` is invalid `,
          ].join('\n|   ')
        );
      // A declared type may not name the marker `missing`: `Missing` is a
      // result only (`declaredTypeNamesMissing()`). The same channel as an
      // invalid type: the declaration throws. The library symbol `Missing`
      // itself is the one value whose declared type is `missing`.
      if (
        !def.inferred &&
        this.name !== 'Missing' &&
        declaredTypeNamesMissing(type)
      )
        throw new Error(
          [
            `Symbol \`${this.name}\``,
            `The type \`${typeToString(type)}\` is invalid: ${DECLARED_MISSING_MESSAGE}`,
          ].join('\n|   ')
        );

      // A declared function type can give its optional parameters default
      // values (`(number, number = 2) -> number`). They are checked and boxed
      // here, in the declaring scope; a default in any other position of a
      // declared type is refused. An inferred type is not checked: it is
      // derived from a value, not written by the author.
      if (!def.inferred)
        installParameterDefaults(ce, this, `Symbol \`${this.name}\``, type);

      this._type = new BoxedType(type, ce._typeResolver);
      this.inferredType = def.inferred ?? false;
      if (!this.inferredType && !this._fixedInitializationType)
        this._placeholderSkeleton = placeholderSkeletonOf(type);
      if (hasSignaturePlaceholder(type)) this._signatureSkeleton = type;
    }

    this.effectsDeclared = def.effectsDeclared ?? false;
    const checkedEffects = (
      def as { [checkedEffectContract]?: 'checked' | 'trusted' }
    )[checkedEffectContract];

    this._value = dynamicValue(this._engine, def.value);
    // As in the `value` setter: record the captured types of a function
    // literal that the definition is made with (`noteDefinitionCapturedTypes()`).
    if (this._value && isFunction(this._value, 'Function'))
      noteDefinitionCapturedTypes(this, this._value);
    this._isSelfReferential = isSelfReferentialValue(this.name, this._value);
    noteSymbolValue(this._engine, this._value);
    if (checkedEffects === 'trusted')
      this._trustedLiteral = this._value ?? undefined;

    if (this._value) {
      if (
        !this._type ||
        (this._type.isUnknown && !this._fixedInitializationType)
      ) {
        // Infer the type when no fixed contract has been specified.
        if (this.isConstant) {
          // If this is a constant, the type is exactly the type of the value
          this._type = this._value.type;
          this.inferredType = false;
        } else {
          // If this is a variable, we "promote" the inferred type based on the value's type
          this._type = inferTypeFromValue(ce, this._value);
          this.inferredType = true;
        }
      } else {
        // If the value is not compatible with the type, throw.
        //
        // Judged PER AXIS (`docs/EFFECTS-MODEL.md`, "Annotation provenance"):
        // parameters and result are the declared axes, but the effects axis is
        // judged by its own provenance. A `Function` literal's arrow always
        // carries the effects the body walk INFERRED, so a `{scope}` closure
        // stored under a declaration written `(number) -> number` — a bare
        // slot, i.e. the inferred track — must not fail the covariant
        // `matches()`. When the declaration STATED effects (a non-empty
        // specifier, or `pure`) they are a contract and are checked here too.
        //
        // A value whose type only OVERLAPS the declared type is accepted,
        // and each read of the symbol tests the evaluated value, as for an
        // assignment (`storeAdmission()`, `effects-inference.ts`). A
        // standard-library definition keeps the empirical check below.
        let verdict = storeAdmission(
          ce,
          this._value,
          this._type,
          checkedEffects === undefined ? this.effectsDeclared : 'checked',
          this.name
        );
        if (verdict === 'overlap' && options?.trustedLibraryDefinition)
          verdict = 'refuse';
        if (verdict === 'overlap') {
          this._overlapAdmitted = true;
          noteOverlapAdmitted(this._value);
        }
        if (verdict === 'refuse') {
          if (options?.trustedLibraryDefinition) {
            // A trusted (standard-library) declaration is the author's
            // knowledge, which may exceed what the value's static type can
            // witness — the whole point of a value-bracket type on an
            // expression-valued constant. Validate it empirically instead:
            // numericize the value and let the concrete result decide
            // membership exactly. Development builds get a loud assert on a
            // wrong bracket; the production build strips the call (and the
            // evaluation inside it) entirely.
            console.assert(
              trustedValueInhabitsDeclaredType(ce, this._value, this._type),
              `Symbol \`${this.name}\`: the standard-library value \`${this._value.toString()}\` does not inhabit the declared type \`${this._type.toString()}\``
            );
          } else {
            throw declaredTypeError(this.name, this._value, this._type);
          }
        }
        // A declared placeholder skeleton refines from the initializer,
        // exactly as it refines from an assignment (Phase 1 rulings, ruled
        // 2026-08-18): `let a: list = [1, 2, 3]` reports
        // `list<integer>` just as the split `let a: list; a = [1,2,3]`
        // does.
        if (this._placeholderSkeleton !== undefined) {
          const refined = refineConstructorPlaceholder(
            this._placeholderSkeleton,
            this._value.type.type
          );
          if (refined !== this._type.type)
            this._type = new BoxedType(refined, ce._typeResolver);
        }
      }
    }

    if (def.eq) this.eq = def.eq;
    if (def.neq) this.neq = def.neq;
    if (def.cmp) this.cmp = def.cmp;

    if (def.collection) {
      // The collection handlers of a symbol that the host declared are host
      // code, and a value definition cannot state its purity: each call
      // counts as host code that no memo keeps a result across
      // (`withHostCollectionHandlers`, `shared-evaluation-memo.ts`). The
      // handlers of a symbol of a standard library are not host code.
      if (isInstallingStandardLibrary())
        this.collection = defaultCollectionHandlers(def.collection);
      else {
        this.collection = defaultCollectionHandlers(
          withHostCollectionHandlers(ce, def.collection, () => true)
        );
        noteHostCollectionSource(this.collection, def.collection);
        if (hasAsyncCollectionHandler(this.collection))
          ce._hasAsyncHostCollection = true;
      }
    }

    if (def.subscriptEvaluate) this.subscriptEvaluate = def.subscriptEvaluate;

    if (this.holdUntil === 'never' && !this.isConstant)
      throw new Error(
        [
          `Symbol \`${this.name}\``,
          `The \`holdUntil\` property cannot be \`"never"\` for a non-constant symbol`,
        ].join('\n|   ')
      );

    // Only constants need to react to configuration changes: their value may
    // be precision-dependent (e.g. `Pi`, `EulerGamma`) and must be recomputed
    // from `_defValue` when the precision or angular unit changes. See
    // `onConfigurationChange()`. Non-constants and operator definitions don't
    // listen, which keeps engine construction cheap.
    if (this.isConstant)
      this._unsubscribeFromConfigurationChange =
        ce._listenToConfigurationChange(this);
  }

  /** For debugging */
  toJSON() {
    const result: Record<string, unknown> = {
      name: this.name,
      isConstant: this._isConstant,
    };
    if (this.wikidata) result.wikidata = this.wikidata;
    if (this.description) result.description = this.description;
    if (this.keywords) result.keywords = this.keywords;
    if (this.examples) result.examples = this.examples;
    if (this.url) result.url = this.url;
    if (this._type) result.type = this._type.toString();
    result.inferredType = this.inferredType;
    result.holdUntil = this.holdUntil;
    if (this.collection) result.collection = this.collection;

    return result;
  }

  get isConstant(): boolean {
    return this._isConstant;
  }

  get isSelfReferential(): boolean {
    return this._isSelfReferential;
  }

  /** The stored value when one is present now, or `undefined`. Unlike
   * {@link storedValue}, this does not compute a value again from the
   * declaration, so a type handler can read it: that computation can call a
   * host function or parse LaTeX, and it writes the definition.
   * @internal */
  get _presentValue(): Expression | undefined {
    return this._value ?? undefined;
  }

  /** Whether reading this constant can call its host value provider. */
  get _hasValueProvider(): boolean {
    return typeof this._defValue === 'function';
  }

  /** The value STORED on this definition — what `assign()`, a
   * `declare(name, { value })` or a library constant put here — with no
   * assumed value overlaid on it.
   *
   * This is the write path's read: a definition is USER-VALUED when this is
   * defined, and a value an `assume(x = …)` put in force is not stored here
   * at all (it lives in the context's assumed-value overlay, which the scope
   * that assumed it discards on its pop). */
  get storedValue(): Expression | undefined {
    // In a type computation, a definition whose value an activation holds
    // (a parameter, a local of a block) has no value, also a constant: its
    // value is the value of one run, and a type computed in the run would
    // be served after it. Tested first: the read of an activation walks the
    // scope chain.
    if (isActivatedDefinition(this) && inStaticTypingView(this._engine))
      return undefined;
    const v = this._heldValue();
    // A static type does not depend on a value: in a type computation
    // (`static-typing-view.ts`) a definition that is not a constant has no
    // value. The exception is a variable whose value is a function, or holds
    // one (`givesSignature()`): the signature of a user function comes from
    // its value, and a write of such a value moves the type version
    // (`typeRead` in the `value` setter).
    if (
      v !== undefined &&
      inStaticTypingView(this._engine) &&
      !this._isConstant &&
      !givesSignature(v)
    )
      return undefined;
    return v;
  }

  /** The value stored on this definition, as {@link storedValue} gives it
   * outside a type computation. */
  private _heldValue(): Expression | undefined {
    // While `_withTransientPrecision` runs a function, the precision is not
    // the working precision of the engine. The value of a constant (`Pi`)
    // is then computed again at the current precision and not stored: the
    // stored value keeps the working precision, and a value stored here
    // would be read later at the working precision.
    if (
      this._isConstant &&
      this._defValue !== undefined &&
      this._engine._atTransientConfiguration
    )
      return this._regeneratedValue();
    // The value of a definition of a scope that has activations is held by
    // the activation of the evaluation in progress (`activationRecordOf()`).
    // A type computation reads it as outside every call, where a parameter
    // and a local of the body of a function have no value
    // (`static-typing-view.ts`).
    if (isActivatedDefinition(this)) {
      const view = inStaticTypingView(this._engine);
      const from = this._engine.context?.lexicalScope;
      return activationRecordOf(this, from, view)?.get(this) as
        Expression | undefined;
    }
    if (this._value === null) this._value = this._regeneratedValue();
    return this._value;
  }

  /** The value of the declaration computed again from `_defValue`, recorded
   * as admitted on overlap when the declaration's value was
   * (`_overlapAdmitted`). */
  private _regeneratedValue(): Expression | undefined {
    const value = dynamicValue(this._engine, this._defValue);
    if (value !== undefined && this._overlapAdmitted)
      noteOverlapAdmitted(value);
    return value;
  }

  /** For a constant, its value computed again from `_defValue` at the
   * current precision. The result is not stored: the stored value keeps the
   * working precision of the engine. The assumed-value overlay of the
   * `value` getter is ignored on purpose: a constant has no assumed value.
   * Read it only inside `_withTransientPrecision` (the exact ordering in
   * `compare.ts`). */
  _valueAtCurrentPrecision(): Expression | undefined {
    if (!this._isConstant || valueIsHidden(this)) return undefined;
    return this._regeneratedValue();
  }

  /**
   * The value this definition has in the CURRENT state: the assumed value the
   * context puts in force, else the stored one.
   *
   * `undefined` while a recording-time shield hides this definition, so that
   * `assume()` records a predicate about the SYMBOL rather than folding it
   * through the value (`w := 5; assume(w > 0)`; see `withShieldedValues`).
   */
  private _effectiveValue(): Expression | undefined {
    if (isValueShielded(this)) return undefined;
    const overlay = contextAssumedValues(this._engine);
    if (overlay.size !== 0) {
      const assumed = overlay.get(this);
      if (assumed !== undefined) return assumed;
    }
    return this.storedValue;
  }

  get value(): Expression | undefined {
    // A value shield hides the value, not the type (`withHiddenValues()`).
    if (valueIsHidden(this)) return undefined;
    return this._effectiveValue();
  }

  set value(v: Expression | undefined) {
    assertWritableImport(this.name, this);
    // The value of a definition of a scope that has activations is written
    // in the activation of the evaluation in progress, when there is one. A
    // constant local of a block is written once in each activation.
    const record = isActivatedDefinition(this)
      ? activationRecordOf(this, this._engine.context?.lexicalScope)
      : undefined;
    if (
      this._isConstant &&
      (record === undefined || record.get(this) !== undefined)
    )
      throw new Error(`Cannot set value of constant \`${this.name}\``);
    // An activated definition has no value outside its activations, as its
    // read gives: a write with no activation on the links changes nothing.
    if (record === undefined && isActivatedDefinition(this)) return;
    noteSelectionWrite(this, record);
    // No-op dispatch guard (design §4, step 5): re-writing the IDENTICAL
    // value object is a state-identical write, and suppression is TOTAL —
    // no event, no axis advance, no `_writeVersion` (a spurious local bump
    // would cold the element memo's per-dependency entries). Object
    // identity ONLY: structural equality (`.isSame`) is syntactic, not
    // binding-identity, and must not suppress (design §4's predicate table).
    const prev =
      record !== undefined
        ? (record.get(this) as Expression | undefined)
        : this._value;
    if (v !== undefined && v === prev) return;
    beforeDefinitionWrite(this);
    // A fresh assignment has no provenance entry. Keep its type evidence
    // after assign(name, undefined) or forget(name), without keeping the value.
    if (
      v === undefined &&
      prev !== undefined &&
      record === undefined &&
      this.inferredType &&
      !this._typeProvenance?.some((entry) => entry.kind === 'value-derived')
    )
      recordTypeProvenance(this, {
        type: this.declaredType,
        kind: 'value-derived',
        axis: 'type',
      });
    // The static type of an inferred variable that holds a formula is the
    // type of the formula (`declaredType`): compared before and after the
    // write.
    const formulaTypeBefore =
      this.inferredType &&
      !this._isConstant &&
      record === undefined &&
      (isFormulaValue(this.name, prev) || isFormulaValue(this.name, v))
        ? this.declaredType
        : undefined;
    if (record !== undefined) record.set(this, v);
    else this._value = v;
    // A variable of a program holds what was written from now on, also no
    // value, not the literal of the statements of the program
    // (`storedFunctionLiteral()`).
    if (record === undefined && this._programVariable)
      forgetProgramVariableStatements(this);
    // The type of a definition that holds a function literal is inferred
    // from the literal now: record the types of the bindings that its body
    // reads from outside it, so that a call after one of them changed type
    // is checked (`capturedTypesWidened()`, `function-literal.ts`).
    // (User decision 2026-10-25, option (c) of CE-473 in `ROADMAP.md`.)
    if (v !== undefined && isFunction(v, 'Function'))
      noteDefinitionCapturedTypes(this, v);
    this._isSelfReferential = isSelfReferentialValue(this.name, v);
    noteSymbolValue(this._engine, v);

    const ephemeral = this._engine._ephemeralWriteDepth > 0;
    // `callable` classification (design §4): the write is callable-relevant
    // when either side is (or contains, one level down) a `Function`
    // literal, or the definition's EFFECTIVE type carries a signature arm
    // anywhere (deep — the R1 list-of-callbacks shape). A declared type is
    // authoritative for type-level reach; otherwise the effective type
    // derives from the value, on each side of the swap.
    //
    // Unconditional since migration step 3: the `callable` axis (which keys
    // `BoxedFunction._effects`) is this flag's live consumer, and the cost —
    // O(size of the traversed type/value fragment), a couple of property
    // reads for scalar writes — is budgeted in the design's §3 ("pay for
    // precision at write sites, never at read sites").
    let callable = holdsFunctionLiteral(prev) || holdsFunctionLiteral(v);
    if (!callable) {
      if (this._type != null) callable = containsSignatureArm(this._type.type);
      else
        callable =
          containsSignatureArm(prev?.type?.type) ||
          containsSignatureArm(v?.type?.type);
    }
    // A type computation reads the value of a constant that no activation
    // holds, and the value of a variable that holds a function literal
    // (`storedValue`). An inferred variable holding a formula also reads
    // the static result type of its body.
    let formulaTypeChanged = false;
    if (formulaTypeBefore !== undefined) {
      const after = this.declaredType;
      formulaTypeChanged =
        formulaTypeBefore.type !== after.type &&
        formulaTypeBefore.toString() !== after.toString();
    }
    const typeRead =
      (this._isConstant && !isActivatedDefinition(this)) ||
      (callable && !isActivatedDefinition(this)) ||
      formulaTypeChanged;
    this._engine._noteStateEvent({
      kind: 'value-write',
      ephemeral,
      callable,
      typeRead,
    });

    if (CACHE_STATS)
      recordBump(ephemeral ? 'ephemeralValueWrite' : 'valueWrite');
    this._writeVersion += 1;
    // Axis advancement comes from the `value-write` event above: ephemeral
    // loop-index writes (big-op/comprehension index assigns) advance the
    // `any` axis and this definition's `_writeVersion` but NOT `semantic` —
    // they must not invalidate mutation-keyed caches of expressions that
    // don't reference the index (the event's `ephemeral` flag carries this).
  }

  /** Snapshot the coupled type/value slots for an exact later restore —
   * see `_restoreTypeSlots`. The result is OPAQUE to callers (typed
   * `unknown` on the public interface): it captures private fields,
   * including states the public setters cannot express (`_type === null`
   * means "type derived from the value"), so peeking or constructing one
   * outside this class is meaningless.
   * @internal */
  _typeSlotSnapshot(): unknown {
    return {
      _type: this._type,
      _value: this._value,
      _defValue: this._defValue,
      inferredType: this.inferredType,
      _isSelfReferential: this._isSelfReferential,
      // The two skeletons are written by the same type setter as `_type`, so
      // a restore without them would leave a skeleton that no longer
      // matches the restored type.
      _placeholderSkeleton: this._placeholderSkeleton,
      _signatureSkeleton: this._signatureSkeleton,
      // Finalization is restored with the contract it protects.
      _fixedInitializationType: this._fixedInitializationType,
      _mappedNumberInitializer: this._mappedNumberInitializer,
      _widenedDictionaryContract: this._widenedDictionaryContract,
      _dictionaryInitializer: this._dictionaryInitializer,
      _requiresInitialization: this._requiresInitialization,
      _initializedByDeclaration: this._initializedByDeclaration,
      // Effects annotation provenance rides in the tuple: the typed-`let`
      // upgrade writes it alongside `type`/`inferredType`
      // (`docs/EFFECTS-MODEL.md`, rollback
      // completeness), so a restore without it would leave the contract
      // bit stale.
      effectsDeclared: this.effectsDeclared,
      _trustedLiteral: this._trustedLiteral,
    };
  }

  /** Restore the slots captured by `_typeSlotSnapshot`, verbatim and
   * setter-bypassing. The public `type` setter is a computed view — it
   * always allocates a fresh `BoxedType`, and writing `unknown` through it
   * WIPES `_value`/`_defValue` — so a faithful restore must write the
   * private fields directly. `_isSelfReferential` rides along because the
   * value setter recomputes it on every value write; restoring `_value`
   * without it would leave the recursion guard stale. `_writeVersion` is
   * deliberately bumped, not restored: monotone invalidation counters only
   * ever advance (over-invalidation is a recompute; resurrection of a
   * stale cache entry would be a wrong answer). Phase 2a of
   * `docs/TYPE-SYSTEM.md`.
   * @internal */
  _restoreTypeSlots(snapshot: unknown): void {
    const s = snapshot as {
      _type: BoxedType | undefined | null;
      _value: Expression | undefined | null;
      _defValue:
        | LatexString
        | ExpressionInput
        | ((ce: ComputeEngine) => ExpressionInput | null)
        | undefined;
      inferredType: boolean;
      _isSelfReferential: boolean;
      _placeholderSkeleton: Type | undefined;
      _signatureSkeleton: Type | undefined;
      _fixedInitializationType: boolean;
      _mappedNumberInitializer: Expression | undefined;
      _widenedDictionaryContract: boolean;
      _dictionaryInitializer: Expression | undefined;
      _requiresInitialization: boolean;
      _initializedByDeclaration: boolean;
      effectsDeclared: boolean;
      _trustedLiteral: Expression | undefined;
    };
    this._type = s._type;
    this._fixedInitializationType = s._fixedInitializationType;
    this._mappedNumberInitializer = s._mappedNumberInitializer;
    this._widenedDictionaryContract = s._widenedDictionaryContract;
    this._dictionaryInitializer = s._dictionaryInitializer;
    this._requiresInitialization = s._requiresInitialization;
    this._initializedByDeclaration = s._initializedByDeclaration;
    this._placeholderSkeleton = s._placeholderSkeleton;
    this._signatureSkeleton = s._signatureSkeleton;
    this._value = s._value;
    this._defValue = s._defValue;
    this.inferredType = s.inferredType;
    this._isSelfReferential = s._isSelfReferential;
    this.effectsDeclared = s.effectsDeclared;
    this._trustedLiteral = s._trustedLiteral;
    this._writeVersion += 1;
  }

  /**
   * Snapshot EVERY mutable field of this record. Deliberately
   * a different, wider tuple than {@link _typeSlotSnapshot}: that one covers
   * the six slots an inference re-derivation can move.
   *
   * **Review rule: adding a mutable field to this class means extending this
   * snapshot and its restore.** A field left out is silently carried across
   * a restore.
   *
   * Excluded, each for a stated reason: `name` and `_engine` are identity and
   * never move; `_writeVersion` is a monotone invalidation counter, which the
   * restore BUMPS rather than restores (over-invalidation is a recompute,
   * resurrecting a stale cache entry is a wrong answer); and
   * `_unsubscribeFromConfigurationChange` is a live subscription handle owned
   * by {@link dispose}, so writing an older one back would either double-
   * unsubscribe or strand a listener.
   *
   * The result is OPAQUE to callers (typed `unknown`): it captures private
   * fields and states no public setter can express — `_type === null` means
   * "type derived from the value" — so constructing or peeking at one outside
   * this class is meaningless.
   *
   * The value of an activated definition (a parameter, a local of a block, a
   * variable of a binder) is held by an activation, not by this record: the
   * snapshot also holds the activation that the current scope reads it from
   * and its entry there.
   * @internal */
  _fieldSnapshot(): unknown {
    const activation = isActivatedDefinition(this)
      ? activationRecordOf(this, this._engine.context?.lexicalScope)
      : undefined;
    return {
      activation,
      activationValue: activation?.get(this),
      wikidata: this.wikidata,
      description: this.description,
      keywords: this.keywords,
      examples: this.examples,
      url: this.url,
      _defValue: this._defValue,
      _value: this._value,
      _overlapAdmitted: this._overlapAdmitted,
      _isSelfReferential: this._isSelfReferential,
      _type: this._type,
      inferredType: this.inferredType,
      _blockLocal: this._blockLocal,
      _programVariable: this._programVariable,
      programStatements: programVariableStatementsOf(this),
      _placeholderSkeleton: this._placeholderSkeleton,
      _signatureSkeleton: this._signatureSkeleton,
      _fixedInitializationType: this._fixedInitializationType,
      _widenedDictionaryContract: this._widenedDictionaryContract,
      _dictionaryInitializer: this._dictionaryInitializer,
      _requiresInitialization: this._requiresInitialization,
      _initializedByDeclaration: this._initializedByDeclaration,
      _mappedNumberInitializer: this._mappedNumberInitializer,
      // COPIED, not aliased: provenance is appended to in place, so a
      // snapshot sharing the array would grow with the writes it exists to
      // undo and restore the post-write history.
      _typeProvenance: this._typeProvenance?.slice(),
      effectsDeclared: this.effectsDeclared,
      _trustedLiteral: this._trustedLiteral,
      _isConstant: this._isConstant,
      _deadStack: this._deadStack,
      _deadScope: this._deadScope,
      disposed: this.disposed,
      holdUntil: this.holdUntil,
      eq: this.eq,
      neq: this.neq,
      cmp: this.cmp,
      collection: this.collection,
      subscriptEvaluate: this.subscriptEvaluate,
    };
  }

  /** Restore the fields captured by {@link _fieldSnapshot}, verbatim and
   * setter-bypassing — the public `type` setter is a computed view that
   * allocates a fresh `BoxedType` and wipes `_value`/`_defValue` on a write
   * to `unknown`, so a faithful restore must write the private fields. The
   * record OBJECT is never replaced: live boxed expressions hold it by
   * identity.
   * @internal */
  _restoreFieldSnapshot(snapshot: unknown): void {
    const s = snapshot as ReturnType<_BoxedValueDefinition['_fieldSnapshot']> &
      Record<string, unknown>;
    this.wikidata = s.wikidata as string | undefined;
    this.description = s.description as string | string[] | undefined;
    this.keywords = s.keywords as string[] | undefined;
    this.examples = s.examples as string[] | undefined;
    this.url = s.url as string | undefined;
    this._defValue = s._defValue as typeof this._defValue;
    this._value = s._value as typeof this._value;
    this._overlapAdmitted = s._overlapAdmitted as boolean;
    this._isSelfReferential = s._isSelfReferential as boolean;
    this._type = s._type as typeof this._type;
    this.inferredType = s.inferredType as boolean;
    this._blockLocal = s._blockLocal as boolean;
    this._programVariable = s._programVariable as boolean;
    const programStatements = s.programStatements as
      readonly Expression[] | undefined;
    if (programStatements === undefined) forgetProgramVariableStatements(this);
    else noteProgramVariableStatements(this, programStatements);
    this._placeholderSkeleton = s._placeholderSkeleton as Type | undefined;
    this._signatureSkeleton = s._signatureSkeleton as Type | undefined;
    this._fixedInitializationType = s._fixedInitializationType as boolean;
    this._widenedDictionaryContract = s._widenedDictionaryContract as boolean;
    this._dictionaryInitializer = s._dictionaryInitializer as
      Expression | undefined;
    this._requiresInitialization = s._requiresInitialization as boolean;
    this._initializedByDeclaration = s._initializedByDeclaration as boolean;
    this._mappedNumberInitializer = s._mappedNumberInitializer as
      Expression | undefined;
    this._typeProvenance = s._typeProvenance as
      TypeProvenanceEntry[] | undefined;
    this.effectsDeclared = s.effectsDeclared as boolean;
    this._trustedLiteral = s._trustedLiteral as Expression | undefined;
    this._isConstant = s._isConstant as boolean;
    this._deadStack = s._deadStack as string | undefined;
    this._deadScope = s._deadScope as string | undefined;
    this.disposed = s.disposed as boolean;
    this.holdUntil = s.holdUntil as 'never' | 'evaluate' | 'N';
    this.eq = s.eq as typeof this.eq;
    this.neq = s.neq as typeof this.neq;
    this.cmp = s.cmp as typeof this.cmp;
    this.collection = s.collection as CollectionHandlers | undefined;
    this.subscriptEvaluate =
      s.subscriptEvaluate as typeof this.subscriptEvaluate;
    const activation = s.activation as Map<object, unknown> | undefined;
    if (activation?.has(this)) activation.set(this, s.activationValue);
    this._writeVersion += 1;
  }

  /**
   * The type this definition DECLARES — its contract. Built from the
   * declaration and the stored value only, never from an assumption, so a
   * type derived from it and stored elsewhere stays true when a fact is
   * retracted (`docs/plans/2026-08-29-assumptions-as-facts-type.md` §2.2).
   * In a window of `withTypedAs()`, it is the type that the window gives.
   */
  get declaredType(): BoxedType {
    const typed = typedAs(this);
    if (typed !== undefined) return typed;
    const t = this._type;
    if (this._fixedInitializationType) return t ?? BoxedType.unknown;
    // A static type does not depend on a value: a variable with no type is
    // `unknown`, whatever it holds.
    if (t === undefined || t === null)
      return this._isConstant
        ? (this.storedValue?.type ?? BoxedType.unknown)
        : BoxedType.unknown;
    if (this._signatureSkeleton !== undefined && !this.inferredType)
      return this._deriveSignature(t, this._signatureSkeleton);
    // A variable whose value is a literal keeps the type its assignment
    // recorded. A function literal's arrow follows the conformances that its
    // body reads (`_reviseLiteralArrowEffects`).
    if (this.inferredType && !this._isConstant && !this._isSelfReferential) {
      const v = this.storedValue;
      if (v !== undefined && isFunction(v, 'Function'))
        return this._reviseLiteralArrowEffects(t, v);
      // A variable whose stored value reads other names (a formula: `y :=
      // x + 1`, `y := x`, `C := Map(k ↦ k + 1, L)`, `f(1)`; `isFormulaValue`)
      // has the static type of that value:
      // it follows a change of the TYPE of those names, never their values.
      // The type of the value is computed in the static view and cached on
      // the type version. As a stored type, it is read with the assumptions
      // hidden and widened to its tier, as an inferred declaration is
      // (`inferTypeFromValue`). A definition held by activations (a block
      // local, a parameter, a binder variable) keeps its recorded type. A
      // cycle of such variables (`a := b + 1; b := a + 1`) answers the
      // recorded type.
      const held = isActivatedDefinition(this) ? undefined : this._heldValue();
      if (
        isFormulaValue(this.name, held) &&
        !STATIC_VALUE_TYPE_IN_FLIGHT.has(this)
      ) {
        STATIC_VALUE_TYPE_IN_FLIGHT.add(this);
        try {
          const ce = this._engine;
          const live = ce._withoutFacts(() => inferTypeFromValue(ce, held!));
          if (!live.isUnknown) return live;
        } finally {
          STATIC_VALUE_TYPE_IN_FLIGHT.delete(this);
        }
      }
    }
    return t;
  }

  /** The signature skeleton refined from the stored value's CURRENT type.
   * Nothing is written. The value is a function literal, or a symbol that
   * names a function (`f := g`). The value's type is itself a memo that a
   * new binding of a head it calls invalidates, so this reading follows that
   * binding. Without a value (declared, not yet assigned) the recorded type
   * is the answer.
   *
   * A recursive body reads its own definition's type while its type is
   * computed. The re-entrant read gets the recorded type and is not
   * memoized, so the cycle stops after one level. */
  private _deriveSignature(recorded: BoxedType, skeleton: Type): BoxedType {
    const v = this.storedValue;
    if (v === undefined) return recorded;
    if (this._derivingSignature) {
      noteReentrantSignatureRead(this);
      const candidate = this._recursionResult;
      if (candidate === undefined) return recorded;
      return new BoxedType(
        withSignatureResult(recorded.type, candidate),
        this._engine._typeResolver
      );
    }
    // A function of a cycle of calls is derived with the other functions of
    // the cycle (`groupSignature`, `signature-group.ts`).
    const member = this._signatureGroupMember();
    if (member !== undefined) {
      const grouped = groupSignature(this._engine, member);
      if (grouped !== undefined) return grouped;
    }
    const frame = beginSignatureDerivation(this);
    try {
      return this._deriveSignatureOnce(recorded, skeleton, v, frame);
    } finally {
      endSignatureDerivation(frame);
    }
  }

  /**
   * The signature of the RECURSIVE function literal held by a binding that is
   * declared with the bare `function` type, or `undefined` when the binding is
   * not declared `function`, holds no function literal, or the literal does
   * not call itself (directly or through the functions it calls).
   *
   * A bare `function` declaration has no signature of its own, so a call of
   * the binding is typed by the literal's own type. That type is computed
   * from the body, and the recursive call in the body reads the literal's
   * type again: the cache answers that re-entrant read with the type the
   * literal had before (`cachedValue`, `cache.ts`), which was computed when
   * the binding held no value. With `R(i) = {i = 0: 0, R(i−1) + S(1, 2,
   * R(i−1))}` and `S` a function whose body calls another user function,
   * that earlier type is wide, and `R(3)` was typed `any`, where the same
   * functions without the declaration type it `number`.
   *
   * The signature is derived as for a binding declared with a signature
   * whose slots are `unknown` (`ce.declare('R', '(unknown) -> unknown')`):
   * the skeleton has one slot per parameter of the literal (its annotation,
   * or `unknown`) and the result `unknown`, and {@link _deriveSignature}
   * types the body under it, with the recursive call reading the skeleton,
   * and verifies the result (`verifiedListHypothesis`). The effects of the
   * literal's own type are kept on the derived signature: the skeleton
   * declares none, and a pure signature for a body that draws a random
   * number would let a partial application be typed as a pure function.
   *
   * These literals keep their own type: one with a rest or a destructuring
   * parameter, one whose author wrote its result type or its full signature
   * (that is a contract, possibly a generic one `where T`), and one with a
   * parameter annotation that names a type variable. The skeleton has no
   * `where` clause, so a type variable copied into it is not quantified,
   * and building the derived type threw `unresolved-type-variable`.
   * @internal
   */
  _wildcardRecursiveSignature(): Type | undefined {
    const skeleton = this._wildcardSkeletonType();
    if (skeleton === undefined) return undefined;
    const literal = this.storedValue!;
    const derived = this._deriveSignature(skeleton, skeleton.type).type;
    // Inside a group derivation, a read of this signature answers the
    // candidate of the group, and the effects are read once the group is
    // derived.
    if (this._inSignatureGroup) return derived;
    const own = literal.type.type;
    if (
      typeof derived !== 'object' ||
      derived.kind !== 'signature' ||
      derived.effects !== undefined ||
      typeof own !== 'object' ||
      own.kind !== 'signature' ||
      own.effects === undefined
    )
      return derived;
    return { ...derived, effects: own.effects };
  }

  /** The skeleton of {@link _wildcardRecursiveSignature}: one `unknown` slot
   * per parameter of the literal (its annotation, or `unknown`) and the
   * result `unknown`, or `undefined` when this binding is not declared
   * with the bare `function` type, holds no function literal, or the
   * literal does not call itself. */
  private _wildcardSkeletonType(): BoxedType | undefined {
    if (this._fixedInitializationType) return undefined;
    const t = this._type;
    if (t === undefined || t === null || !isWildcardFunctionType(t.type))
      return undefined;
    const literal = this.storedValue;
    if (literal === undefined || !isFunction(literal, 'Function'))
      return undefined;
    // Whether the literal calls itself depends on the definitions of the
    // functions it calls, so the answer is kept with the engine versions
    // that a new definition or assignment moves (`declaredResultMemoKey`),
    // and read again when they move. The skeleton object is kept while the
    // answer stays the same, because the signature memo of
    // `_deriveSignature` keys on its identity.
    let cached = this._wildcardSkeleton;
    if (cached === undefined || cached.literal !== literal) {
      cached = { literal, versions: '', skeleton: undefined };
      this._wildcardSkeleton = cached;
    }
    const versions = declaredResultMemoKey(this._engine, literal);
    if (cached.versions !== versions) {
      const recursive = this._isDerivableRecursiveLiteral(literal);
      if (!recursive) cached.skeleton = undefined;
      else if (cached.skeleton === undefined)
        cached.skeleton = new BoxedType(
          {
            kind: 'signature',
            // A parameter with a default value is an optional slot, so a
            // recursive call that leaves it out is not an arity error.
            ...signatureArgumentsOfSlots(
              literal.ops.slice(1),
              literal.ops.slice(1).map((p) => ({
                type: functionLiteralParameterType(p) ?? 'unknown',
              }))
            ),
            result: 'unknown',
          },
          this._engine._typeResolver
        );
      cached.versions = versions;
    }
    return cached.skeleton;
  }

  /**
   * This definition as a member of a group derivation
   * (`signature-group.ts`), or `undefined` when its signature result is
   * not derived from a function literal: a binding declared with a
   * signature skeleton whose result is `unknown`, or with the bare
   * `function` type and holding a recursive literal
   * ({@link _wildcardRecursiveSignature}). The literal must have a home
   * scope, where the group types its body afresh.
   * @internal
   */
  _signatureGroupMember(): SignatureGroupMember | undefined {
    if (this._fixedInitializationType) return undefined;
    const literal = this.storedValue;
    if (literal === undefined || !isFunction(literal, 'Function'))
      return undefined;
    let recorded: BoxedType | undefined;
    if (this._signatureSkeleton !== undefined && !this.inferredType)
      recorded = this._type ?? undefined;
    else recorded = this._wildcardSkeletonType();
    if (recorded === undefined || typedAs(this) !== undefined) return undefined;
    const skeleton =
      this._signatureSkeleton !== undefined && !this.inferredType
        ? this._signatureSkeleton
        : recorded.type;
    if (
      typeof skeleton !== 'object' ||
      skeleton.kind !== 'signature' ||
      skeleton.result !== 'unknown' ||
      !hasHomeScope(literal)
    )
      return undefined;
    const rec = recorded;
    return {
      owner: this,
      name: this.name,
      literal,
      skeleton,
      recorded: rec,
      enter: (candidate) => {
        this._derivingSignature = true;
        this._inSignatureGroup = true;
        this._recursionResult = candidate;
      },
      leave: () => {
        this._derivingSignature = false;
        this._inSignatureGroup = false;
        this._recursionResult = undefined;
      },
      build: (literalType, result) => {
        const refined = refineDeclaredPlaceholders(
          skeleton,
          withSignatureResult(literalType.type, result)
        );
        return refined === rec.type
          ? rec
          : new BoxedType(refined, this._engine._typeResolver);
      },
      noted: (type, homes) => this._noted(type, homes),
      freeDefinitions: () => this._freeSymbolDefinitions(literal),
    };
  }

  /** True when `literal` calls the function this binding names, directly or
   * through the functions it calls, and its signature can be derived from a
   * skeleton of `unknown` slots (see {@link _wildcardRecursiveSignature}). */
  private _isDerivableRecursiveLiteral(
    literal: Expression & FunctionInterface
  ): boolean {
    const params = literal.ops.slice(1);
    if (params.some((p) => isRestParameter(p) || isDestructuringParameter(p)))
      return false;
    if (
      functionLiteralReturnType(literal) !== undefined ||
      functionLiteralDeclaredSignature(literal) !== undefined
    )
      return false;
    if (
      params.some((p) => {
        const annotation = functionLiteralParameterType(p);
        return annotation !== undefined && isPolymorphicType(annotation);
      })
    )
      return false;
    return callsReach(literal, this.name);
  }

  /** The body of {@link _deriveSignature}, run inside the derivation frame
   * `frame` (`beginSignatureDerivation`). */
  private _deriveSignatureOnce(
    recorded: BoxedType,
    skeleton: Type,
    v: Expression,
    frame: SignatureDerivationFrame
  ): BoxedType {
    let valueType: BoxedType;
    // The recursive calls in the body read the provisional signature while
    // the type of the stored literal is computed, and the types of the body
    // nodes computed from it are cached. With the skeleton's `unknown`
    // result, they are wider than the settled signature gives, and a later
    // reader gets them: with `R(i, x, y) := R(i − 1, x, y) + 0.5·S(x, y,
    // R(i − 1, x, y))`, after an evaluation moved the cache generation, a
    // compilation of the body read `0.5·S(…)` as `list<…> | number | tuple`
    // and declined it as "may be a collection at run time". So when an
    // earlier derivation of the same literal under the same skeleton
    // settled a result, the recursive calls of the stored literal read that
    // result instead (the hypothesis), and the cached body types are those
    // of the recursive calls typed by that earlier result.
    //
    // The result that this derivation stores is read from the type of the
    // stored literal, as in the first derivation, so when a hypothesis is
    // read it is computed under the hypothesis: f(H) for the earlier result
    // H. That is sound when f(H) contains the result of the body, which
    // holds when H does, that is, when H is still the result of the body:
    // the conditions below check that nothing H depends on has changed.
    // When f(H) differs from H, the next derivation reads f(H). The tests
    // (`census-head-new-declines.test.ts`: a nested list, a nested tuple,
    // the ndqj7hupta functions) find f(H) = H. Deriving the stored result on
    // a fresh boxing of the body instead (`rebox`), so that it never depends
    // on H, was measured and rejected: the fresh boxing reads the skeleton's
    // `unknown` for the recursive calls, and the signature of `r(n) :=
    // If(n ≤ 0, 0, s + r(n − 1))` became `unknown` instead of `number`
    // (`tycho-row-426-apply-lambda-type.test.ts`, case 12).
    //
    // When the signature is derived again and the earlier result is NOT
    // read, the stored result is derived on a fresh boxing of the body
    // (`rebox` below): the type of the stored literal can be outdated then.
    // With `a := 5`, `R(i) := If(i ≤ 0, 0, R(i − 1) + a)` and then `a := [1,
    // 2]`, the signature read from that type stayed `number` while `R(2)`
    // is a list.
    //
    // The earlier result is read only when nothing it depends on can have
    // changed since:
    // - no value was written and no function was redefined or retyped (the
    //   semantic, world and definition versions): after `a := [1, 2]` in the
    //   example above, the earlier `number` is outdated;
    // - no declaration was added in the home scopes of the functions the
    //   body calls (`calleeHomesDeclarationCount`);
    // - the free symbols of the body resolve to the same definitions from
    //   the scope of the read (`_freeSymbolDefinitions`). This is a
    //   conservative check: a scope that declares one of them again (a
    //   probe that declares it `broadcastable<…>`) does not read the earlier
    //   result, and a scope that declares other symbols (a `Block` with a
    //   local) does. The scope of the read itself is not compared: after a
    //   `Block` evaluated a call of `R`, the read in the scope of the block
    //   did not reuse the result, and the body types were wide again.
    // For a body whose result grows at each step (`R(i) := If(i ≤ 0, 0,
    // [R(i − 1)])`), the signature and the body types stay the same from
    // one cache generation to the next (`census-head-new-declines.test.ts`).
    const previous = this._signatureMemo;
    const sameLiteral =
      previous !== undefined &&
      previous.skeleton === skeleton &&
      previous.value === v;
    const typeInFlight = (
      v as { _isTypeInFlight?: () => boolean }
    )._isTypeInFlight?.();
    const directRecursion =
      (sameLiteral || typeInFlight) && callsItselfDirectly(v, this.name);
    const derivedBefore = sameLiteral && directRecursion;
    const hypothesis =
      derivedBefore &&
      previous.definitions === this._definitionsKey() &&
      calleeHomesDeclarationCount(previous.calleeHomes) ===
        previous.calleeCount &&
      sameDefinitions(previous.freeDefinitions, this._freeSymbolDefinitions(v))
        ? functionResult(previous.type.type)
        : undefined;
    // Typing the literal can reach this binding before signature derivation
    // starts. Its type cell still holds the signature from an earlier pass.
    // Use the same checked recursion hypothesis as the body, or its declared
    // skeleton on the first pass. Leave the completed signature to the caller
    // that can read the literal after its type computation returns. Limit
    // this to direct self-calls. A mutually recursive body uses the usual
    // literal type computation, including its reentrant cache read.
    if (typeInFlight && directRecursion) {
      noteReentrantSignatureRead();
      return hypothesis === undefined
        ? recorded
        : new BoxedType(
            withSignatureResult(recorded.type, hypothesis),
            this._engine._typeResolver
          );
    }
    this._derivingSignature = true;
    this._recursionResult = hypothesis;
    try {
      valueType = v.type;
    } finally {
      this._derivingSignature = false;
      this._recursionResult = undefined;
    }
    // The memo keys on the value's type by CONTENT: the object is rebuilt
    // whenever the cache generation moves, which the computation below does
    // itself. It also keys on the engine versions that move when the result
    // under the declared parameter types (below) can change, read AFTER the
    // computation so that its own declarations are included
    // (`declaredResultMemoKey`). Without both, the memo never hit, and every
    // read re-boxed the body and the bodies of the functions it calls.
    const valueTypeKey = typeToString(valueType.type);
    const memo = this._signatureMemo;
    if (
      memo !== undefined &&
      memo.skeleton === skeleton &&
      memo.value === v &&
      memo.valueTypes.has(valueTypeKey) &&
      memo.versions === declaredResultMemoKey(this._engine, v) &&
      calleeHomesDeclarationCount(memo.calleeHomes) === memo.calleeCount
    )
      return this._noted(memo.type, memo.calleeHomes);
    // The stored literal reads its scalar parameters as `unknown`; its
    // result under the DECLARED parameter types is the accurate one to
    // report (`resultUnderDeclaredParameters`).
    // Computing it boxes the body again, and a recursive body reads this
    // signature: the guard makes that read answer the recorded type, as for
    // the value's type above. Without it, each level boxed the body again,
    // without end.
    // The home scopes of the declared functions the body calls are recorded
    // while the result is derived (`collectCalleeHomes`).
    let typedResult: Type | undefined;
    let calleeHomes: HomeScope[];
    this._derivingSignature = true;
    try {
      ({ result: typedResult, homes: calleeHomes } = collectCalleeHomes(() =>
        resultUnderDeclaredParameters(
          this._engine,
          v,
          skeleton,
          derivedBefore && hypothesis === undefined
            ? { rebox: true }
            : undefined
        )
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
      this._engine,
      v,
      skeleton,
      this.name,
      typedResult ?? functionResult(valueType.type),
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
    const refined = refineDeclaredPlaceholders(
      skeleton,
      typedResult === undefined
        ? valueType.type
        : withSignatureResult(valueType.type, typedResult)
    );
    let type =
      refined === recorded.type
        ? recorded
        : new BoxedType(refined, this._engine._typeResolver);
    // A result f(H) derived under the hypothesis H that is EQUIVALENT to H
    // but written differently is not stored: the earlier signature is kept,
    // since H is then a fixed point. Storing such an f(H) made the next
    // derivation read f(H), and a body whose result type wraps the result
    // of its recursive call grew one level at each derivation without end:
    // with `P(n, x) := If(n = 0, x, Length(n) + P(n − 1, x))`, f(H) is
    // `broadcastable<H>`, equivalent to `H = broadcastable<any>` (CE-1501).
    // A narrower or a wider f(H) is stored, so that a later derivation can
    // reach a narrower fixed point, and so is `unknown`, which the subtype
    // test finds equivalent to `any`: a derivation under `unknown` can narrow.
    if (hypothesis !== undefined) {
      const result = functionResult(type.type);
      if (
        result !== undefined &&
        result !== 'unknown' &&
        typeToString(result) !== typeToString(hypothesis) &&
        isSubtype(result, hypothesis) &&
        isSubtype(hypothesis, result)
      )
        type = previous!.type;
    }
    // Not stored while a result may be discarded (`_resultMayBeDiscarded()`):
    // the static check puts back the definitions it wrote by raw writes that
    // advance no counter of the key, and a trial reads its own environment
    // first, so a result computed then would still match after.
    // Nor while a list-hypothesis pass of any definition runs: this
    // derivation may have read a hypothesis that is then refuted
    // (`inListHypothesisPass`). Nor when it read the provisional signature
    // of a function whose own derivation was still running
    // (`noteReentrantSignatureRead`).
    if (
      !this._engine._resultMayBeDiscarded() &&
      !inListHypothesisPass() &&
      !frame.tainted
    ) {
      // When this derivation gives the signature of the memo again under
      // the same conditions, only from another text of the value's type,
      // that text is added to the memo's texts instead of replacing them.
      // A recursive body's type comes back at several depths of its
      // recursive calls under the same hypothesis, and with one text only
      // every read missed several times (CE-1508).
      const versions = declaredResultMemoKey(this._engine, v);
      const definitions = this._definitionsKey();
      const freeDefinitions = this._freeSymbolDefinitions(v);
      const current = this._signatureMemo;
      if (
        current !== undefined &&
        current.skeleton === skeleton &&
        current.value === v &&
        current.versions === versions &&
        current.definitions === definitions &&
        sameDefinitions(current.freeDefinitions, freeDefinitions) &&
        sameDefinitions(current.calleeHomes, calleeHomes) &&
        calleeHomesDeclarationCount(calleeHomes) === current.calleeCount &&
        typeToString(current.type.type) === typeToString(type.type)
      ) {
        // A full set keeps its texts: the memo still holds this signature.
        if (current.valueTypes.size < MAX_SIGNATURE_MEMO_VALUE_TYPES)
          current.valueTypes.add(valueTypeKey);
        return this._noted(current.type, current.calleeHomes);
      }
      this._signatureMemo = {
        skeleton,
        value: v,
        valueTypes: new Set([valueTypeKey]),
        versions,
        calleeHomes,
        calleeCount: calleeHomesDeclarationCount(calleeHomes),
        type,
        definitions,
        freeDefinitions,
      };
    }
    return this._noted(type, calleeHomes);
  }

  /** The engine state that the reuse of an earlier derivation's result as
   * the hypothesis of the recursive calls depends on (see
   * {@link _deriveSignatureOnce}): the engine versions, and whether the
   * assumptions are hidden. A result derived with the assumptions visible
   * (`x > 0` makes `x > 0` the value `True`) must not be read while they
   * are hidden (`_withoutFacts()`), where the same call can also be
   * `False`; hiding them moves none of the versions. */
  private _definitionsKey(): string {
    const ce = this._engine;
    return `${ce._semanticVersion}:${ce._worldVersion}:${ce._definitionVersion}:${ce._factsHidden() ? 1 : 0}`;
  }

  /** The definitions that the free symbols of the function literal `v` (its
   * symbols other than its parameters) resolve to in the current scope, in
   * the order of `v.symbols`. */
  private _freeSymbolDefinitions(
    v: Expression
  ): ReadonlyArray<object | undefined> {
    const params = isFunction(v, 'Function')
      ? new Set(v.ops.slice(1).map((p) => functionLiteralParameterName(p)))
      : new Set<string | undefined>();
    return v.symbols
      .filter((name) => !params.has(name))
      .map((name) => this._engine.lookupDefinition(name));
  }

  /** `type`, after recording this function's home scope and the home scopes
   * its derived result depends on (`calleeHomes`) for a derivation of
   * another declared function that reads this signature
   * (`noteCalleeHomes`). */
  private _noted(
    type: BoxedType,
    calleeHomes: readonly HomeScope[]
  ): BoxedType {
    const literal = this.storedValue;
    if (literal !== undefined) noteCalleeHomes(literal, calleeHomes);
    return type;
  }

  get type(): BoxedType {
    return this.declaredType;
  }

  /** Refine a static type for a proof using the facts about this definition.
   * Only its declared type uses the definition's memo. A binding unit can
   * supply a narrower base for an individual occurrence. */
  _typeWithFacts(declared: BoxedType, memoize: boolean): BoxedType {
    const ce = this._engine;
    if (!hasAssumptions(ce)) return declared;
    // A constant is never a fact's subject (`soleSelfSubject` filters it out),
    // so there is nothing to merge — and answering before the `storedValue`
    // probe below matters: reading that value FORCES a constant's lazy value,
    // which for a precision-dependent constant such as `Pi` is a full
    // evaluation this getter has no need of.
    if (this._isConstant) return declared;
    // A symbol that holds a value keeps its declared type, in a type
    // computation too, where `storedValue` hides the value.
    if (this._heldValue() !== undefined) return declared;
    if (isDeclaredTypeOnly(this)) return declared;

    const index = getFactIndex(ce);
    let contributions = typeFor(index, this);
    // A read that supplies its own base (`memoize` false) also gets the
    // exclusions that need a base, when the base is not `unknown`
    // (`FactIndex.exclusionsByDefinition`).
    if (!memoize && !declared.isUnknown) {
      const exclusions = exclusionsFor(index, this);
      if (exclusions.length > 0)
        contributions = [...contributions, ...exclusions];
    }
    if (contributions.length === 0) return declared;

    // The index is rebuilt whenever the facts change (a new engine generation
    // or a mutation of the store), so keying on its identity is what heals
    // this cache on `assume()`, `forget()`, a scope change
    // alike; `_writeVersion` covers a write to the declaration.
    const cached = memoize ? this._effectiveType : undefined;
    if (
      cached !== undefined &&
      cached.index === index &&
      cached.writeVersion === this._writeVersion
    )
      return cached.type;

    const merged = new BoxedType(
      reduceType({
        kind: 'intersection',
        types: [declared.type, ...contributions],
      }),
      ce._typeResolver
    );
    if (memoize)
      this._effectiveType = {
        index,
        writeVersion: this._writeVersion,
        type: merged,
      };
    return merged;
  }

  /** Memo for the fact-refined reading, keyed on the fact index it was computed
   * from and on this record's own write counter. */
  private _effectiveType:
    { index: FactIndex; writeVersion: number; type: BoxedType } | undefined =
    undefined;

  /** The effects of a stored `Function` literal, when a walk of its body
   * reads an effect set that is derived from the conformance registry (a
   * protocol dispatcher) or a helper that a later write can change (a value
   * binding with no stated effects), memoized on the literal and on the
   * version of the registry, and, for such a walk, on `_callableVersion`.
   * `null` when the walk reads no such set. */
  private _literalRegistryEffects:
    | {
        literal: Expression;
        version: number;
        callable: number;
        effects: EffectSet | undefined | null;
      }
    | undefined = undefined;

  /**
   * The recorded inferred type of a binding that holds the `Function`
   * literal `v`, with the effects of its arrow brought up to date.
   *
   * The recorded type is the arrow of the literal when it was assigned. When
   * the body of the literal calls a protocol dispatcher, directly or through
   * other functions, the effects of the literal depend on the conformances
   * registered at the time of the call. A later conformance can add an
   * effect: with `let g = (x) => speak(x)`, a conformance whose `speak`
   * writes an outer variable makes `g` a `scope` function. So the effects of
   * the arrow are the union of the recorded effects and the effects of a new
   * walk of the body. The other parts of the recorded type do not change. A
   * literal whose walk reads no registry-derived set keeps the recorded
   * type, and its body is walked again only when the registry changes. The
   * same holds when the body calls a value binding whose effects are not
   * stated (`h` in `g = (x) => h(x)`): a write of `h` advances
   * `_callableVersion`, and the body is walked again.
   */
  private _reviseLiteralArrowEffects(
    recorded: BoxedType,
    v: Expression
  ): BoxedType {
    const ce = this._engine;
    const version = ce._conformanceVersion;
    const callable = ce._callableVersion;
    let memo = this._literalRegistryEffects;
    if (
      memo === undefined ||
      memo.literal !== v ||
      memo.version !== version ||
      (memo.effects !== null && memo.callable !== callable)
    ) {
      let effects: EffectSet | undefined | null = null;
      try {
        const inferred = inferFunctionLiteralEffects(ce, v, {
          selfName: this.name,
        });
        if (inferred.consultsRegistry) effects = inferred.effects;
      } catch {
        // A walk that cannot run says nothing new about the body.
        effects = null;
      }
      memo = { literal: v, version, callable, effects };
      this._literalRegistryEffects = memo;
    }
    if (memo.effects === null || memo.effects === undefined) return recorded;
    const before = signatureEffects(recorded.type);
    if (isEffectSubset(memo.effects, before)) return recorded;
    return new BoxedType(
      withArrowEffects(recorded.type, unionEffectSets(before, memo.effects)!),
      ce._typeResolver
    );
  }

  set type(t: Type | TypeString | BoxedType) {
    // The public accessor keeps its `Type`-valued shape and delegates to the
    // thunk API, so a caller cannot bypass the fact-blind bracket. A function
    // is never a `Type`, so one reaching here is a thunk handed to the wrong
    // entry point — say so instead of storing a nonsense type.
    if (typeof t === 'function')
      throw new Error(
        `The type of \`${this.name}\` was set to a function. Use \`_setType()\` to compute a type inside the write's fact-blind bracket.`
      );
    const callableBefore = containsSignatureArm(this._type?.type);
    this._setType(() => t);
    // Report the write, so that values cached against the engine's cache
    // generation (the `_type` and `_sgn` caches of expressions that read
    // this type) are computed again. `_setType()` reports no event, because
    // each internal caller reports its own event. A refused write throws
    // before this point and reports nothing.
    this._engine._noteStateEvent({
      kind: 'type-write',
      callableBefore,
      callableAfter: containsSignatureArm(this._type!.type),
    });
  }

  /** Write this definition's declared type, deriving it with the assumptions
   * hidden.
   *
   * This method reports no state event. The caller must report the event
   * that fits the write (`type-write`, `inference`, or none when a value
   * write that follows advances the cache axes). The public `type` setter
   * reports a `type-write` event.
   *
   * The thunk runs inside the bracket together with the write itself, so both
   * the type stored and the decisions that chose it are a function of the
   * declarations and the stored values alone
   * (`docs/plans/2026-08-29-assumptions-as-facts-type.md` §2.4). A caller
   * whose decision phase reads the incumbent type must read `declaredType`,
   * and must do so inside its own bracket or inside this thunk.
   * @internal */
  _setType(thunk: () => Type | TypeString | BoxedType): void {
    assertWritableImport(this.name, this, 'definition');
    beforeDefinitionWrite(this);
    this._engine._withoutFacts(() => this._writeType(thunk()));
  }

  private _writeType(t: Type | TypeString | BoxedType): void {
    if (
      this._isConstant &&
      !(
        this._blockLocal &&
        !this._fixedInitializationType &&
        this._value === undefined
      )
    )
      throw new Error(
        `The type of the constant \`${this.name}\` cannot be changed`
      );

    this._type =
      t instanceof BoxedType ? t : new BoxedType(t, this._engine._typeResolver);
    this._writeVersion += 1;

    // Maintain the placeholder skeleton on every EXPLICIT type write: a
    // retype to a bare constructor (re)establishes the placeholder, and a
    // retype to anything else CLEARS a stale one — without this, a symbol
    // declared `list`, refined, then explicitly retyped `list<integer>`
    // kept its old `list` skeleton, so later assignments were checked
    // against the stale bare contract and could re-refine right past the
    // new explicit one (review catch, 2026-08-18). Element-REFINEMENT
    // writes use `_setElementRefinement` below, which preserves the
    // skeleton by construction.
    this._placeholderSkeleton = placeholderSkeletonOf(this._type.type);
    // The same rule for a signature skeleton: a write of a signature with
    // `unknown` slots (re)establishes it, any other write clears it. The
    // skeleton is not gated on `inferredType` here, because some callers
    // write the type first and clear `inferredType` after the write
    // (`symbol.type = …`, the typed `let` upgrade); `declaredType` reads the
    // skeleton only when the type is not inferred.
    this._signatureSkeleton = hasSignaturePlaceholder(this._type.type)
      ? this._type.type
      : undefined;
    this._signatureMemo = undefined;

    // Are we resetting the type/value?
    if (this._type.isUnknown) {
      this._defValue = undefined;
      this._value = undefined;
    }
  }

  /** Install an element REFINEMENT of the placeholder skeleton
   * (`refineConstructorPlaceholder`) — a type write that must NOT disturb
   * `_placeholderSkeleton`, unlike the public `type` setter above.
   * @internal */
  _setElementRefinement(t: BoxedType): void {
    assertWritableImport(this.name, this, 'definition');
    beforeDefinitionWrite(this);
    // Fact-blind like every other type write, so that a refinement derived
    // from an assigned value keeps standing after the assumptions change. The
    // DECISION that produced `t` belongs to the caller's own bracket.
    this._engine._withoutFacts(() => {
      this._type = t;
      this._writeVersion += 1;
    });
  }

  onConfigurationChange(): void {
    // Force the value to be recalculated based on the original definition
    if (this.isConstant) this._value = null;
  }

  /** Set by `dispose()`.
   *
   * An assumption is recorded against a DEFINITION, so a definition whose
   * scope is gone leaves assertions about a value that no longer exists.
   * Among the readers of this flag: the fact index skips an assertion any of
   * whose subjects is disposed (`collectTypeContributions`,
   * `boxed-expression/constraint-subject.ts`); and the
   * `assume()` transaction's consistency pass ignores a disposed definition
   * when it re-reads what the applied facts prove (`assume.ts`). */
  disposed = false;

  dispose(): void {
    this.disposed = true;
    this._writeVersion += 1;
    this._unsubscribeFromConfigurationChange?.();
    this._unsubscribeFromConfigurationChange = undefined;
  }

  /** Stop listening to configuration changes, and do nothing else: unlike
   * `dispose()`, the definition is not marked as disposed. `updateDef()`
   * calls it on the value definition that a binding no longer holds (a
   * redefinition, or `ce.undeclare()`), because the engine's configuration
   * tracker holds each listener strongly and would otherwise keep the
   * replaced definition in memory for the engine's lifetime.
   *
   * Return `true` when a subscription was released. A restore point that
   * puts this definition back in its binding calls
   * {@link _resubscribeConfigurationChange} (`DefinitionRestorePoint`).
   * @internal */
  _releaseConfigurationChange(): boolean {
    const unsubscribe = this._unsubscribeFromConfigurationChange;
    if (unsubscribe === undefined) return false;
    unsubscribe();
    this._unsubscribeFromConfigurationChange = undefined;
    return true;
  }

  /** Listen to configuration changes again after
   * {@link _releaseConfigurationChange}, with the same listener (this
   * definition). The value is cleared, as for a configuration change, because
   * a change made while the definition was not listening was not seen. Does
   * nothing when the definition already listens or is disposed.
   * @internal */
  _resubscribeConfigurationChange(): void {
    if (this._unsubscribeFromConfigurationChange !== undefined) return;
    if (this.disposed || !this.isConstant) return;
    this._unsubscribeFromConfigurationChange =
      this._engine._listenToConfigurationChange(this);
    this.onConfigurationChange();
  }
}

/** The value of a value definition as an expression: a LaTeX string is
 * parsed, a function is called once, MathJSON is boxed, and an expression is
 * returned as it is. */
function dynamicValue(
  ce: ComputeEngine,
  value:
    | undefined
    | LatexString
    | ExpressionInput
    | ((ce: ComputeEngine) => ExpressionInput | null)
) {
  if (value === undefined) return undefined;

  // A LaTeX string is delimited by `$` or `$$`; the parser reads only what is
  // between the delimiters.
  if (isLatexString(value))
    return ce.expr(parseLatex(asLatexString(value) ?? '') ?? 'Missing');

  if (typeof value === 'function') return ce.expr(value(ce) ?? 'Missing');

  if (value instanceof _BoxedExpression) return value;

  return ce.expr(value);
}

/**
 * A binding is self-referential when its value mentions the symbol being
 * defined (e.g. `a := a + 1` over an unbound `a`). Resolving such a value
 * would re-resolve the symbol without end, overflowing the stack in `.N()`
 * and in collection-shape queries. We detect it once, at assignment time, by
 * a structural symbol scan — `.symbols` includes bound occurrences too, so
 * this over-approximates the pathological self-shadowing case
 * (`a := \sum_{a=…} a`), which then degrades to a symbolic result rather than
 * crashing. That trade is deliberate.
 */
function isSelfReferentialValue(
  name: string,
  value: Expression | undefined | null
): boolean {
  if (!value || isNumber(value)) return false;
  // A list of data (`_isValueData()`, decided once per node) holds no symbol
  // other than the constants `True` and `False`, and `symbols` visits every
  // element: a loop that appends to a list stores it at each turn (CE-3494).
  if (
    isFunction(value) &&
    value._isValueData() &&
    name !== 'True' &&
    name !== 'False'
  )
    return false;
  if (!value.symbols.includes(name)) return false;
  return mentionsOutsideActivations(name, value);
}

/** Whether `value` mentions `name` outside the lazy collections of `value`
 * that keep an activation: such a collection reads the name in its own
 * activation (`lazy-view-context.ts`), which is not the one being written. */
function mentionsOutsideActivations(name: string, value: Expression): boolean {
  const visited = new Set<Expression>();
  const visit = (e: Expression): boolean => {
    if (visited.has(e)) return false;
    visited.add(e);
    if (lazyViewActivationOf(e) !== undefined) return false;
    if (isSymbol(e, name)) return true;
    if (!e.symbols.includes(name)) return false;
    if (isDictionary(e)) return e.values.some(visit);
    return isFunction(e) && e.ops.some(visit);
  };
  return visit(value);
}

/**
 * The placeholder skeleton a declared type denotes, or `undefined` when the
 * declared type is a contract that never moves.
 *
 * A declaration whose contents are left to inference refines its element
 * part from each assignment while its kind stays the contract (user
 * decisions D2, D3 and rule R7 of
 * `docs/plans/2026-10-21-unknown-inference-marker.md`, 2026-10-21):
 *
 * - a bare collection family name: `list`, `set`, `dictionary`,
 *   `collection`, `indexed_collection`, and, since D3, `tuple` and `record`
 *   (the slot types, or the field types, come from the assigned value);
 * - the same families with an explicit `unknown` content argument
 *   (`list<unknown>`, `dictionary<unknown>`), an explicit request to infer
 *   that until D2 was read as a fixed content contract;
 * - a transparent alias of one of those (`type L = list`): an alias IS its
 *   definition, so it carries the definition's instruction.
 *
 * - a collection type with an `unknown` at a NESTED position
 *   (`tuple<unknown, integer>`, `list<list<unknown>>`, `record{a: unknown}`,
 *   `dictionary<list<unknown>>`). The skeleton is then the resolved type
 *   itself, and each assignment replaces only its `unknown` positions with
 *   the types the value has at those positions (the later slice of
 *   decision D2).
 *
 * An explicit content contract (`list<any>`, `list<integer>`,
 * `tuple<integer, string>`) is never a placeholder. The answer is the
 * resolved skeleton, which `refineConstructorPlaceholder` reads.
 */
export function placeholderSkeletonOf(t: Type): Type | undefined {
  const r = resolveTypeAlias(t);
  if (typeof r === 'string')
    return isConstructorPlaceholderType(r) ? r : undefined;
  switch (r.kind) {
    case 'list':
    case 'set':
    case 'collection':
    case 'indexed_collection':
      // A list with dimensions (`list<unknown^3>`) states a shape, which is
      // a contract on its own; only the shapeless spelling is a placeholder.
      if (r.kind === 'list' && r.dimensions !== undefined) return undefined;
      if (r.elements === 'unknown') return r.kind;
      break;
    case 'dictionary':
      if (r.values === 'unknown') return 'dictionary';
      break;
  }
  return hasNestedUnknownPosition(r) ? r : undefined;
}

/**
 * The type at each content position of a collection type that the nested
 * refinement reads: the elements of a shapeless list, set, collection or
 * indexed collection, the values of a dictionary, the slots of a tuple and
 * the fields of a record. A list with dimensions states a shape, and a
 * union, a function type or an alias at a nested position is a contract of
 * its own, so these have no content positions here.
 */
function contentPositions(t: Type): Type[] {
  if (typeof t === 'string') return [];
  switch (t.kind) {
    case 'list':
      return t.dimensions === undefined ? [t.elements] : [];
    case 'set':
    case 'collection':
    case 'indexed_collection':
      return [t.elements];
    case 'dictionary':
      return [t.values];
    case 'tuple':
      return t.elements.map((x) => x.type);
    case 'record':
      return Object.values(t.elements);
    default:
      return [];
  }
}

/** Is there an `unknown` at a content position of `t`, at any depth? */
function hasNestedUnknownPosition(t: Type): boolean {
  return contentPositions(t).some(
    (x) => x === 'unknown' || hasNestedUnknownPosition(x)
  );
}

/**
 * Refine a skeleton that has `unknown` at nested positions from the type of
 * an assigned value. Each `unknown` position takes the type the value has at
 * the same position, raw (not assignment-widened), as the element of a bare
 * `list` does. All other positions keep the skeleton's type, so the result
 * is always a subtype of the skeleton. When the value's type cannot be read
 * at a position, that position stays `unknown`. A value whose type is a
 * union is refined arm by arm, and the results are joined.
 */
function refineNestedUnknown(skeleton: Type, valueType: Type): Type {
  if (skeleton === 'unknown')
    return valueType === 'never' ? skeleton : valueType;
  if (typeof skeleton === 'string' || !hasNestedUnknownPosition(skeleton))
    return skeleton;
  valueType = resolveTypeAlias(valueType);
  if (typeof valueType !== 'string' && valueType.kind === 'union') {
    const arms = valueType.types.map((x) => refineNestedUnknown(skeleton, x));
    if (arms.some((x) => x === skeleton)) return skeleton;
    return widen(...arms);
  }
  switch (skeleton.kind) {
    case 'list':
    case 'set':
    case 'collection':
    case 'indexed_collection': {
      const elements = collectionElementType(valueType);
      if (elements === undefined) return skeleton;
      const refined = refineNestedUnknown(skeleton.elements, elements);
      if (refined === skeleton.elements) return skeleton;
      return { ...skeleton, elements: refined } as Type;
    }
    case 'dictionary': {
      if (typeof valueType === 'string') return skeleton;
      // A record type is closed: it lists every field of its values, so
      // the values of the dictionary are the join of its field types.
      const values =
        valueType.kind === 'dictionary'
          ? valueType.values
          : valueType.kind === 'record'
            ? widen(...Object.values(valueType.elements))
            : undefined;
      if (values === undefined) return skeleton;
      const refined = refineNestedUnknown(skeleton.values, values);
      if (refined === skeleton.values) return skeleton;
      return { kind: 'dictionary', values: refined };
    }
    case 'tuple': {
      if (
        typeof valueType === 'string' ||
        valueType.kind !== 'tuple' ||
        valueType.elements.length !== skeleton.elements.length
      )
        return skeleton;
      const vt = valueType;
      let changed = false;
      const elements = skeleton.elements.map((slot, i) => {
        const refined = refineNestedUnknown(slot.type, vt.elements[i].type);
        if (refined === slot.type) return slot;
        changed = true;
        return { ...slot, type: refined };
      });
      return changed ? { kind: 'tuple', elements } : skeleton;
    }
    case 'record': {
      if (typeof valueType === 'string' || valueType.kind !== 'record')
        return skeleton;
      const vt = valueType;
      let changed = false;
      const elements: Record<string, Type> = {};
      for (const [key, field] of Object.entries(skeleton.elements)) {
        const valueField = Object.prototype.hasOwnProperty.call(
          vt.elements,
          key
        )
          ? vt.elements[key]
          : undefined;
        const refined =
          valueField === undefined
            ? field
            : refineNestedUnknown(field, valueField);
        if (refined !== field) changed = true;
        elements[key] = refined;
      }
      // The optional keys of the skeleton stay optional.
      return changed ? { ...skeleton, elements } : skeleton;
    }
    default:
      return skeleton;
  }
}

/** Is this declared type a bare collection family whose element refinement
 * is tracked separately from its unrestricted declared contract? The
 * explicit `<unknown>` spellings and the transparent aliases are read by
 * `placeholderSkeletonOf`, which callers use; this predicate answers for the
 * primitive names alone. */
export function isConstructorPlaceholderType(t: Type): boolean {
  return (
    t === 'list' ||
    t === 'set' ||
    t === 'dictionary' ||
    t === 'collection' ||
    t === 'indexed_collection' ||
    t === 'tuple' ||
    t === 'record'
  );
  // NOTE deliberately NOT `t === 'function'`: a bare `function` declaration
  // is the WILDCARD-CALLEE contract, and its type deliberately stays bare
  // through every assignment — adopting the assigned signature would turn a
  // permissive forward declaration into an arity/parameter contract (no
  // currying, box-time `unexpected-argument`, callback-arity refusals) that
  // a later re-assignment would have to satisfy. See the wildcard-callee
  // block in `box.ts` (`isWildcardFunctionType`) and task P2 of
  // `docs/plans/2026-08-22-type-handlers-on-types.md` §4.6, which attempted
  // the adoption on 2026-08-22 and reverted it against those pins.
}

/**
 * The Phase 1 placeholder refinement (`docs/INFERENCE_ROADMAP.md`, ruled
 * 2026-08-18): a declared bare-constructor skeleton adopts the assigned
 * value's ELEMENT type — element only (rank and length stay open: the user
 * wrote `list`, so list-ness of any shape is the contract), raw (elements
 * are not assignment-widened, matching what an unannotated `b = [1,2,3]`
 * records). Returns the skeleton unchanged when the value's element type
 * cannot be read (the refinement is best-effort; the contract already
 * admitted the value).
 */
export function refineConstructorPlaceholder(
  skeleton: Type,
  valueType: Type
): Type {
  // The value's own type can be a transparent alias (`k: cyc := [1, 2]`
  // with `type alias cyc = cyc | list<integer>`); the refinement reads its
  // structure.
  valueType = resolveTypeAlias(valueType);
  // A skeleton with `unknown` at nested positions is a structured type, not
  // a family name (`placeholderSkeletonOf`).
  if (typeof skeleton !== 'string')
    return refineNestedUnknown(skeleton, valueType);
  switch (skeleton) {
    case 'list':
    case 'indexed_collection':
    case 'collection': {
      // `collectionElementType` also knows the PRIMITIVE indexed
      // collections' elements (`string` → `character`, `range` →
      // `integer`), so a string-form value type is not rejected up front:
      // `a: indexed_collection; a = "abc"` refines to
      // `indexed_collection<character>` (review catch, 2026-08-18).
      // An element type that is a bare `unknown` says nothing yet, so the
      // skeleton stays; a union with an `unknown` arm (`integer | unknown`,
      // what the join keeps for `[opq(1), 2]` under decision D4) is kept, as
      // it does say something about the resolved cells.
      const elements = collectionElementType(valueType);
      if (elements === undefined || elements === 'unknown') return skeleton;
      return { kind: skeleton, elements } as Type;
    }
    case 'set':
      if (
        typeof valueType === 'string' ||
        valueType.kind !== 'set' ||
        valueType.elements === 'unknown'
      )
        return skeleton;
      return { kind: 'set', elements: valueType.elements };
    case 'dictionary': {
      if (typeof valueType === 'string') return skeleton;
      // A record type is closed: it lists every field of its values, so
      // the values of the dictionary are the join of its field types.
      const values =
        valueType.kind === 'dictionary'
          ? valueType.values
          : valueType.kind === 'record'
            ? widen(...Object.values(valueType.elements))
            : undefined;
      if (values === undefined || values === 'unknown') return skeleton;
      return { kind: 'dictionary', values };
    }
    // A bare `tuple` takes the assigned tuple's slot types, names included
    // (`t: tuple := (1, Missing)` reports `tuple<integer, missing>`); the
    // next assignment re-refines, with another arity if it has one. A value
    // that is not a tuple (the declaration admits only tuples, so this is a
    // value whose static type is wider, such as `indexed_collection`) leaves
    // the skeleton. (User decision D3, 2026-10-21.)
    case 'tuple':
      if (typeof valueType === 'string' || valueType.kind !== 'tuple')
        return skeleton;
      return { kind: 'tuple', elements: valueType.elements };
    // A bare `record` takes the assigned record's type
    // (`r: record := {a: 1}` reports `record{a: integer}`). The declared
    // contract stays the bare `record`, so a later assignment of a record
    // with other fields is still admitted.
    case 'record':
      if (typeof valueType === 'string' || valueType.kind !== 'record')
        return skeleton;
      return valueType;
    default:
      return skeleton;
  }
}

/** The assignment-widening table at the TYPE level: the type a symbol's
 * inferred type takes when a value of type `t` is assigned to it. The same
 * table `inferTypeFromValue` applies to a value — factored out so the Epsil
 * static pre-pass can widen a DESTRUCTURED leaf, where only the component
 * TYPE (not a value expression) is in hand.
 *
 * Each rung widens the narrow type of a value to the TIER that names the kind
 * of value it is, so that a second assignment of the same kind does not have
 * to retype the symbol. `infinity` and `nan` need rungs of their own because
 * they are disjoint from `real` and from `complex`: an infinite value or a NaN
 * reaches none of the finite rungs. `x := oo` therefore takes `infinity`,
 * which keeps a later `x := -oo` legal, and `x := NaN` takes `nan` rather than
 * the wider `number`, which would hide the marker. */
export function widenAssignedType(ce: ComputeEngine, t: Type): Type {
  // `never` is the bottom type, so it matches every row of the table below,
  // and the first row read it as `integer`. A value typed `never` has no
  // value to widen: keep it, and let the caller decide what it means.
  if (t === 'never') return 'never';
  const bt = ce.type(t);
  if (bt.matches('integer')) return 'integer';
  if (bt.matches('rational')) return 'real';
  if (bt.matches('real')) return 'real';
  if (bt.matches('complex')) return 'number';
  if (bt.matches('infinity')) return 'infinity';
  if (bt.matches('nan')) return 'nan';
  // A boolean VALUE type (`true`, the claim of a proven comparison) widens
  // to the tier `boolean`: the claim is a proof over the symbols' types and
  // assumptions at assignment time, and a stored `true` would have no
  // rewind when `forget()` or a scope pop retracts one of those
  // assumptions (only the assumed symbol's own writes are rewound).
  if (bt.matches('boolean')) return 'boolean';
  return t;
}

export function inferTypeFromValue(
  ce: ComputeEngine,
  value: Expression | undefined
): BoxedType {
  if (!value) return ce.type('unknown');

  // The type is read once. The type of a symbol that holds a formula is
  // computed from its value at each read (`declaredType`), so a chain of
  // symbols that each hold the previous one would multiply the reads at each
  // level.
  const type = value.type;

  // Note: the order of the checks is important, we want to promote the type
  // to the most specific type possible based on the value's type.

  if (type.matches('integer')) {
    // An integer value, ranged or not, promotes to the bare tier `integer`:
    // x = 2 => integer
    return ce.type('integer');
  }

  if (type.matches('rational')) {
    // If the value matches a rational number, we promote the type to `real`
    // x = 1/2 => real
    return ce.type('real');
  }

  if (type.matches('real')) {
    // If the value matches a real number, we promote the type to `real`
    // x = 3.14 => real
    return ce.type('real');
  }

  if (type.matches('complex')) {
    // If the value is complex (3+2i) or imaginary (-4i), we promote the type to `number`
    // x = 3+2i => number
    return ce.type('number');
  }

  if (type.matches('infinity')) {
    // An infinite value is not a real number and not a complex number, so it
    // reaches none of the rungs above. It promotes to its own tier, which
    // keeps every infinity assignable to the same symbol.
    // x = oo => infinity, x = -oo => infinity, x = ~oo => infinity
    return ce.type('infinity');
  }

  if (type.matches('nan')) {
    // NaN promotes to its own tier as well. The wider `number` would admit
    // every finite value too, and so would hide the fact that the symbol
    // holds the not-a-number marker.
    // x = NaN => nan
    return ce.type('nan');
  }

  if (type.matches('boolean')) {
    // A boolean value type widens to `boolean` for the reason given at
    // `widenAssignedType`: the proof it records may be retracted later.
    // x = (a < b) => boolean
    return ce.type('boolean');
  }
  // No promotion for other types.
  // @todo: could consider promoting `list<T>` to `list` or...?
  return type;
}

/** The most texts of a value's type that one signature memo accepts
 * (`_deriveSignatureOnce`). The texts seen for a recursive body are a few
 * depths of its recursive calls (7 for the pair of CE-1508); the bound keeps
 * a body whose type text changes at every read from growing the set. */
const MAX_SIGNATURE_MEMO_VALUE_TYPES = 16;

/** True when the two lists hold the same objects, in the same order. */
function sameDefinitions(
  a: ReadonlyArray<object | undefined>,
  b: ReadonlyArray<object | undefined>
): boolean {
  return a.length === b.length && a.every((d, i) => d === b[i]);
}

/** True when the body of the function literal `v` calls `name` itself,
 * not only through another function. The reuse of an earlier result and the
 * fresh boxing of a re-derivation (`_deriveSignatureOnce`) apply to such a
 * literal only. For a mutually recursive pair (`F` calls `G`, `G` calls
 * `F`), the fresh boxing derives the signature of each function again
 * inside the derivation of the other, and the result printed differently
 * (`set<any>` instead of `set`, `recursive-function-result-type.test.ts`):
 * such a pair keeps the derivation it had without them. */
function callsItselfDirectly(v: Expression, name: string): boolean {
  if (!isFunction(v, 'Function')) return false;
  const seen = new Set<Expression>();
  const visit = (e: Expression): boolean => {
    if (!isFunction(e) || seen.has(e)) return false;
    if (e.operator === name) return true;
    seen.add(e);
    return e.ops.some(visit);
  };
  return visit(v.ops[0]);
}

/** True when `x` is, or holds as an operand, a `Function` literal. */
function holdsFunctionLiteral(x0: Expression | null | undefined): boolean {
  if (x0 == null) return false;
  const x = x0 as {
    operator?: string;
    ops?: ReadonlyArray<{ _kind?: string; operator?: string }> | null;
    _numericStore?: readonly number[];
  };
  if (x.operator === 'Function') return true;
  // A store-backed list (`ce.list()`) holds numbers only: no `Function`
  // literal inside, and reading its `ops` would box every element.
  if (x._numericStore !== undefined) return false;
  // Only an application can be a `Function` literal. The operator of a
  // number is computed from its value, at each read.
  return (
    x.ops?.some((o) => o._kind === 'function' && o.operator === 'Function') ??
    false
  );
}

/**
 * True when the value `v` gives the signature of a user function: `v` is a
 * `Function` literal, or it holds one as an operand and its type has a
 * signature (`[x ↦ x, x ↦ 2x]`). A value that applies a function literal
 * (`Filter(xs, k ↦ k < 3)`, `Apply(k ↦ k + 1, 2)`) is not a function: in a
 * type computation the variable that holds it has no value, as any other
 * variable. Its value read there would apply the literal with its
 * parameters unbound (`static-typing-view.ts`).
 */
function givesSignature(v: Expression): boolean {
  if (v.operator === 'Function') return true;
  if (!holdsFunctionLiteral(v)) return false;
  return containsSignatureArm(v.type.type);
}

/**
 * The type that a local of a block takes from its first value, the value
 * type `t` widened: every numeric type to `number`, a string type to
 * `string`, `character` to `character | string`, a boolean type to
 * `boolean`, and the element types of a list, a set and a tuple the same way
 * (a list loses its dimensions). A dictionary widens its value type, and a
 * record whose field types all widen to one type is a dictionary of that type
 * (`record{a: integer, b: real}` gives `dictionary<number>`): its keys are
 * not kept, so a local can hold a dictionary with other keys later
 * (`d["c"] = 2`), as a list can hold a longer list. A record with fields of
 * several widened types (`record{ok: boolean, x: integer}`, a result with
 * named parts) keeps its keys, and each field type is widened
 * (`record{ok: boolean, x: number}`): a read of each field keeps its own
 * type, and a later value can hold a real or a longer list in a field. Only
 * the type of the local (`top`) becomes a dictionary: a record or a
 * dictionary inside a list, a set or a tuple keeps its keys, and its field
 * or value types are widened (`list<record{x: integer}>` gives
 * `list<record{x: number}>`). Any other type is kept.
 */
export function widenLocalType(ce: ComputeEngine, t: Type, top = true): Type {
  if (t === 'never') return 'unknown';
  // The dictionary of a local is the target of `d["k"] = v`, so only the
  // type of the local itself, or of an arm of its union, becomes a
  // dictionary. A dictionary or a record in a list, a set or a tuple keeps
  // its keys, and its field or value types are widened: an element read
  // (`points[1]`) keeps the fields of its record. A transparent alias is
  // read as its definition.
  const own = top ? resolveTypeAlias(t) : t;
  if (top && typeof own === 'object') {
    if (own.kind === 'dictionary')
      return {
        kind: 'dictionary',
        values: widenLocalType(ce, own.values, false),
      };
    if (own.kind === 'record') {
      const fields = Object.values(own.elements).map((f) =>
        widenLocalType(ce, f, false)
      );
      if (fields.length === 0) return { kind: 'dictionary', values: 'unknown' };
      const key = typeToString(fields[0]);
      if (fields.some((f) => typeToString(f) !== key))
        return widenRecordFields(ce, own);
      return { kind: 'dictionary', values: fields[0] };
    }
  }
  if (typeof t === 'object') {
    if (t.kind === 'record') return widenRecordFields(ce, t);
    if (t.kind === 'dictionary')
      return {
        kind: 'dictionary',
        values: widenLocalType(ce, t.values, false),
      };
    if (t.kind === 'list') {
      // A list with n dimensions (a matrix `matrix<integer^(2x2)>` has two)
      // widens to n nested lists: `list<list<number>>`. The lengths are not
      // kept, so a local can hold a longer list later.
      let widened: Type = widenLocalType(ce, t.elements, false);
      const rank = Math.max(1, t.dimensions?.length ?? 1);
      for (let i = 0; i < rank; i++)
        widened = { kind: 'list', elements: widened };
      return widened;
    }
    if (t.kind === 'set')
      return {
        kind: 'set',
        elements: widenLocalType(ce, t.elements, false),
      };
    if (t.kind === 'tuple')
      return {
        kind: 'tuple',
        elements: t.elements.map((e) => ({
          ...e,
          type: widenLocalType(ce, e.type, false),
        })),
      };
    if (t.kind === 'union') {
      // The arms that widen to one type are one arm: `nan | real |
      // signed_infinity` widens to `number`.
      const arms: Type[] = [];
      const seen = new Set<string>();
      for (const x of t.types) {
        const widened = widenLocalType(ce, x, top);
        // `character` widens to the union `character | string`: its arms
        // join the others.
        const parts =
          typeof widened === 'object' && widened.kind === 'union'
            ? widened.types
            : [widened];
        for (const arm of parts) {
          const key = typeToString(arm);
          if (seen.has(key)) continue;
          seen.add(key);
          arms.push(arm);
        }
      }
      return arms.length === 1 ? arms[0] : { ...t, types: arms };
    }
    if (t.kind === 'signature') return 'function';
  }
  const bt = ce.type(t);
  if (bt.matches('number')) return 'number';
  if (bt.matches('string')) return 'string';
  // `character` and `string` are disjoint, so `string` would refuse the
  // value the local holds: a list element of a local `kept = Characters(s)`
  // typed `string` is refused at a parameter `list<string>` that the call
  // infers from the type of the local.
  if (bt.matches('character'))
    return { kind: 'union', types: ['character', 'string'] };
  if (bt.matches('boolean')) return 'boolean';
  return t;
}

/** The record type `t` with the type of each field widened as the type of a
 * local (`widenLocalType()`): the keys and the optional fields are kept. */
function widenRecordFields(ce: ComputeEngine, t: RecordType): RecordType {
  // No prototype: a field named `__proto__` is a key like any other.
  const elements: Record<string, Type> = Object.create(null);
  for (const [k, f] of Object.entries(t.elements))
    elements[k] = widenLocalType(ce, f, false);
  return { ...t, elements };
}

/** Whether `widened`, the contract that `widenLocalType()` gave for the
 * initializer type `type`, is a dictionary made from a dictionary or a
 * record. */
export function isWidenedDictionary(type: Type, widened: Type): boolean {
  if (typeof widened !== 'object' || widened.kind !== 'dictionary')
    return false;
  const own = resolveTypeAlias(type);
  // A union of records (`if c then {w -> 1} else {w -> 1, h -> 2}`) widens
  // to one dictionary too.
  const arms =
    typeof own === 'object' && own.kind === 'union' ? own.types : [own];
  return arms.every((a) => {
    const arm = resolveTypeAlias(a);
    return (
      typeof arm === 'object' &&
      (arm.kind === 'dictionary' || arm.kind === 'record')
    );
  });
}

/** Establish a sequence local's contract from its initializer, without
 * evaluating it.
 *
 * `dictionaryInitializer` is the initializer of a constant when it is a
 * dictionary whose keys are known only when the program runs
 * (`hasRunTimeDictionaryEntries()`, `validate.ts`). Such a constant keeps
 * its dictionary type, is marked `_widenedDictionaryContract` as the local
 * it reads, and keeps the initializer, whose written keys are known
 * (`_dictionaryInitializer`). */
export function initializeLocalContract(
  ce: ComputeEngine,
  name: string,
  type: Type,
  constant = false,
  changed?: Set<BoxedValueDefinition>,
  dictionaryInitializer?: Expression
): BoxedValueDefinition | undefined {
  const binding = ce.context.lexicalScope.bindings.get(name);
  if (!binding || !('value' in binding) || binding.value._blockLocal !== true)
    return undefined;
  const target = binding.value;
  if (target._fixedInitializationType && !changed) return undefined;
  if (changed && target._programVariable) return undefined;
  const next = constant ? type : widenLocalType(ce, type);
  const widened =
    (!constant || dictionaryInitializer !== undefined) &&
    isWidenedDictionary(type, next);
  const initializer = constant && widened ? dictionaryInitializer : undefined;
  if (changed) {
    const old = target.type;
    if (
      (old.type === next ||
        (old.toString() === typeToString(next) && old.is(next))) &&
      !!target._widenedDictionaryContract === widened &&
      target._dictionaryInitializer === initializer
    )
      return undefined;
    // A local constant can be typed only during initialization. Record its
    // fixed contract before reopening it for the new initializer type.
    beforeDefinitionWrite(target);
    target._fixedInitializationType = false;
  }
  // A local that holds one function literal for the whole block keeps the
  // signature of the literal for its named calls: the widened type
  // `function` gives no parameter names.
  if (typeof type === 'object' && type.kind === 'signature')
    recordSingleFunctionSignature(target, type);
  const wasCallable = containsSignatureArm(target.type.type);
  target._setType(() => ce.type(next));
  target._fixedInitializationType = true;
  target._widenedDictionaryContract = widened;
  target._dictionaryInitializer = initializer;
  // A precise constant arrow records inferred parameter requirements, not
  // authored annotations; calls keep the existing inferred-call admission.
  target.inferredType = constant && ce.type(next).matches('function');
  ce._noteStateEvent({
    kind: 'type-write',
    callableBefore: wasCallable,
    callableAfter: containsSignatureArm(next),
  });
  changed?.add(target);
  return target;
}
