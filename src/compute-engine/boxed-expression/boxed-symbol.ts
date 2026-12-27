import { evaluatePreparedValue } from '../document-preparation/value-pass.js';
import { activationRecordOf, isActivatedDefinition } from './ambient-chain.js';
import { isDeclaredLocal } from './declared-local.js';
import { valueIsHidden } from './hidden-values.js';
import { isBeingDefined } from './declared-parameter-result.js';
import { anyMacroDeclared, expandMacro } from './macro.js';
import { isScratchBinding } from '../scratch-scopes.js';
import { noteKindTypeDeclaration } from './residue-class.js';
import { assertWritableImport } from './prepared-import-binding.js';
import { assertNotImportView } from '../import-views.js';
import { assertWriteContained } from '../contained-writes.js';
import type {
  MathJsonExpression,
  MathJsonSymbol,
} from '../../math-json/types.js';
import { isValidSymbol, validateSymbol } from '../../math-json/symbols.js';
import {
  hidesLibraryBinding,
  isLibraryConstant,
  isQualifiedName,
  libraryFn,
  libraryFunction,
  markQualifiedName,
  moduleQualifier,
} from '../library-shadowing.js';

import type { Type, TypeString } from '../../common/type/types.js';
import {
  isSignatureType,
  staticMembership,
  widen,
  narrow,
  containsSignatureArm,
  typeElementCount,
  signOfType,
} from '../../common/type/utils.js';
import { isSubtype } from '../../common/type/subtype.js';
import { EXTENDED_REAL_TYPE } from '../../common/type/primitive.js';
import type { OneOf } from '../../common/one-of.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import { parseType } from '../../common/type/parse.js';

import type { BigNum } from '../numerics/types.js';
import { NumericValue } from '../numeric-value/types.js';

import type {
  Expression,
  SimplifyOptions,
  ExplainOperation,
  ExplainOptions,
  Explanation,
  PatternMatchOptions,
  ReplaceOptions,
  BoxedValueDefinition,
  BoxedOperatorDefinition,
  IComputeEngine as ComputeEngine,
  Metadata,
  CanonicalOptions,
  BoxedBaseDefinition,
  BoxedSubstitution,
  EvaluateOptions,
  Rule,
  BoxedRule,
  BoxedRuleSet,
  Substitution,
  Sign,
  BoxedDefinition,
  CollectionHandlers,
  ExpressionInput,
  Scope,
  SymbolInterface,
  StaticShape,
  TypeProvenanceEntry,
  ParameterRecord,
} from '../global-types.js';

import { isFunctionLiteralParameter } from './function-literal.js';
import {
  UnitEnvironment,
  definitionHome,
  noteDefinitionHome,
  noteFreeNameMade,
  operationInput,
  substitutionInput,
  readUnitEntry,
  readsUnitVariable,
} from '../binding-unit.js';
import { contractTupleOfNarrow } from './index-read-tuple.js';
import {
  collectionTypeBesideAbsence,
  isTupleShapedType,
  isUnresolvedList,
  staticShapeOfType,
  typeCouldBeNumericCollection,
} from '../collection-utils.js';

import { mul, div } from './arithmetic-mul-div.js';
import {
  cacheNumericTuple,
  readCachedNumericTuple,
} from './numeric-tuple-source.js';

import { replace } from './rules.js';
import { simplifyValueBlind } from './simplify.js';
import { explainExpression } from './explain.js';
import { solveExpression, type Solution } from './solve-method.js';
import { negate } from './negate.js';

import { match } from './match.js';
import { _BoxedExpression } from './abstract-boxed-expression.js';
import { clearClauseProvenance } from '../clause-identity.js';
import {
  digest128,
  hashCode,
  isOperatorDef,
  isValueDef,
  updateDef,
  defIsCallableShaped,
  zeroProductReadsVariable,
} from './utils.js';
import { pow } from './arithmetic-power.js';
import { add } from './arithmetic-add.js';
import {
  positiveSign,
  nonPositiveSign,
  negativeSign,
  nonNegativeSign,
  meetSigns,
} from './sgn.js';
import { matchesSymbol } from '../../math-json/utils.js';
import { getSignFromAssumptions } from '../assume.js';
import {
  factsAreAbout,
  getFactIndex,
  hasAssumptions,
  typeWithFacts,
} from './constraint-subject.js';
import {
  isAbsentSymbol,
  isFunction,
  isNumber,
  isSymbol,
  hasInferredType,
} from './type-guards.js';
import { isKindValue } from './kind-compare.js';
import { realExponentValue } from './imaginary-part.js';
import {
  memoDepsStillValid,
  snapshotMemoDeps,
  type MemoDeps,
} from './collection-element-memo.js';
import {
  beginObjectDeps,
  endObjectDeps,
  mergeObjectDeps,
  objectDepsValid,
  type ObjectDeps,
} from './object-deps.js';
import { CACHE_STATS, recordCache } from '../../common/cache-stats.js';
import { checkDeadline } from '../../common/interruptible.js';
import { sameBinding } from './compare.js';
import {
  evaluateInOwnBindings,
  evaluateInOwnBindingsAsync,
  bindingInContext,
  currentDefinition,
  freeNameBindingAndScope,
  homeChainBinding,
  keptDefinition,
  readsActivation,
  ownBindingRewriteCount,
  assertLiveRead,
} from './binders.js';
import { containsObject } from './object-walk.js';
import { isLibraryDefinition } from './implicit-variable-rule.js';
import { isTransitivelyPure } from './transitive-purity.js';
import { normalizeCount, smallCount } from './collection-count.js';
import { beginStoreGuard } from './store-guard.js';
import {
  asyncEvaluationOf,
  beginAsyncEvaluation,
  capturedPrecisionWindow,
  copyContextStack,
} from './evaluation-epoch.js';
import { materializeFinalResultAsync } from './boxed-function.js';
import {
  releaseHostEagerSourceValues,
  releaseKeptEagerSourceValues,
} from './eager-source-values.js';
import { cacheOff } from '../../common/cache-switches.js';
import {
  checkParameterDefaultsUnboxed,
  installParameterDefaults,
} from './parameter-defaults.js';
import {
  CYCLE_DETECTED,
  CycleDepthQuery,
  CycleQuery,
  enterCycleDepthQuery,
  enterCycleQuery,
  exitCycleDepthQuery,
  exitCycleQuery,
} from './cycle-guard.js';
import {
  isOverlapAdmitted,
  isTestedAtRead,
  overlapReadError,
} from './store-admission.js';
import {
  beforeDefinitionWrite,
  registerDefinitionSideTable,
} from './definition-restore-point.js';

/** With `CE_TYPE_PARANOID` set, a cached name resolution (`_resolution`) is
 * compared with a new resolution, and a difference is reported. */
const RESOLUTION_PARANOID: boolean = (() => {
  if (typeof process === 'undefined') return false;
  const flag = process.env?.CE_TYPE_PARANOID;
  return flag !== undefined && flag !== '0';
})();

/**
 * The definition whose dereference a cycle has invalidated (`a = b + 1;
 * b = a + 1`), or `undefined` when no cycle is being unwound. Set at the
 * re-entry point and cleared by that definition's own frame — a flag rather
 * than a thrown sentinel, which the rule engine's blanket handlers would
 * absorb. See `BoxedSymbol._dereference`.
 */
let _dereferenceCycle: BoxedDefinition | undefined;

/** Nesting depth of `BoxedSymbol._dereference`. Identifies the frame at the TOP
 * of a dereference chain, which is the only one where a cycle's stored value is
 * the pinned residual rather than something to keep symbolic. */
let _dereferenceDepth = 0;

/**
 * ### BoxedSymbol
 *
 * A boxed symbol is a reference to a `BoxedDefinition`.
 *
 * A `BoxedDefinition` "owns" all the information about a symbol, its
 * type and various attributes (is it a constant?, etc...).
 *
 * Boxed symbols are bound to a definition during construction if they
 * are canonical.
 *
 * If a symbol is not canonical (and thus not bound to a definition),
 * some properties and methods will return `undefined`, for example
 * `isInteger`, `isRational`, `isExtendedReal`, etc...
 *
 * There is a single value definition for each symbol in each scope.
 * During recursion, fresh scopes are created per call so each
 * invocation has its own bindings (see `makeLambda` in function-utils.ts).
 *
 * The value of a symbol is stored in its `BoxedValueDefinition` — there
 * is no separate evaluation-context values map.
 *
 * The `value` property of a boxed symbol is the value found by walking
 * the scope chain from the current lexical scope. It is `undefined` if
 * the symbol is not bound to a definition or if the value is not known.
 *
 */
/**
 * The remembered result of evaluating a symbol's stored EXPRESSION value
 * (see `BoxedSymbol._dereferenceMemoized`), keyed by the stored expression
 * object — one entry for a plain `evaluate()`, one for
 * `evaluate({ numericApproximation: true })`. Weakly held: a reassignment
 * stores a new expression, and the old one's entry goes with it.
 */
interface StoredValueMemo {
  readonly worldVersion: number;
  readonly factsHidden: boolean;
  readonly deps: MemoDeps;
  readonly objectDeps: ObjectDeps | undefined;
  readonly result: Expression;
}
/** The three computations a stored value is read by, each with its own
 *  entry: `evaluate()`, `evaluate({ numericApproximation: true })` — both the
 *  own-binding dereference — and the `N()` read of `_N`, which also reads the
 *  value's own bindings but has no cycle bookkeeping of `_dereference`. */
type StoredValueRoute = 0 | 1 | 2;

const NUMERIC_APPROXIMATION = { numericApproximation: true } as const;

/** The last resolution of a symbol (`BoxedSymbol._resolution`). */
type SymbolResolution = {
  version: number;
  def: BoxedDefinition | undefined;
  scope: Scope | undefined;
};
const STORED_VALUE_MEMOS = new WeakMap<
  Expression,
  [
    StoredValueMemo | undefined,
    StoredValueMemo | undefined,
    StoredValueMemo | undefined,
  ]
>();

/** The value that the value half of `binding` holds, or `undefined` when
 *  there is no binding, the binding is an operator definition, or the value
 *  half holds no value. */
function valueOfBinding(
  binding: BoxedDefinition | undefined,
  skipProvider = false
): Expression | undefined {
  return binding !== undefined &&
    'value' in binding &&
    (!skipProvider || !binding.value._hasValueProvider)
    ? binding.value.value
    : undefined;
}

/**
 * For a value definition whose inferred type is a scalar numeric type: true
 * when every use that required a number was an operand of an operator that
 * maps over a collection (a `broadcastable` operator such as `Multiply`,
 * `Add` or `Sin`), false when at least one was not (the bound of `Range`,
 * the count of `Take`). No entry means that no such use was recorded.
 * `narrowInferredType` reads it.
 */
const SCALAR_USES_MAP = new WeakMap<object, boolean>();
registerDefinitionSideTable(SCALAR_USES_MAP);

/**
 * The type that a narrow write stores on a binding whose type is inferred,
 * from its current type `current` and the requirement `requirement` of a
 * new use. `scalarUsesMap` is true when every earlier use that gave the
 * binding a scalar numeric type was an operand of an operator that maps
 * over a collection (`SCALAR_USES_MAP`).
 *
 * This is the meet of the two types, with one exception. A numeric context
 * of a mapping operator (`x + 1`, `t·x`) infers a scalar numeric type, but
 * the operator maps over a numeric collection, so the use does not prove
 * that the value is a scalar. When a later use requires a collection that
 * can hold numbers (an index read `x[1]` requires
 * `indexed_collection<number>`), the meet is `never`, and the binding then
 * has a type that no value has. The requirement of the collection use is
 * stored instead. The other order of the two uses also gives a collection
 * type: a binding that already has a collection type is not given a scalar
 * type by a numeric context (`excludedFromScalarInference()`,
 * `validate.ts`). Without this rule, `(P, t) ↦ t·P/(P[1] − 1)` was typed
 * `(unknown, unknown) -> never`, while `(P, t) ↦ t·(P/(P[1] − 1))` was typed
 * correctly (ROADMAP CE-503).
 *
 * When one of the earlier uses requires a scalar and does not map (the bound
 * of `Range`, the count of `Take`), no value can satisfy both uses, and the
 * meet `never` is kept: `n ↦ Range(n) + n[1]` gives an `incompatible-type`
 * error for a list argument, and a collection type for `n` would type the
 * call with a value that it cannot have.
 */
function narrowInferredType(
  current: Type,
  requirement: Type,
  scalarUsesMap: boolean
): Type {
  const meet = contractTupleOfNarrow(narrow(current, requirement), requirement);
  if (
    scalarUsesMap &&
    meet === 'never' &&
    current !== 'never' &&
    isSubtype(current, 'number') &&
    typeCouldBeNumericCollection(requirement)
  )
    return requirement;
  return meet;
}

/** True when the operator that is being canonicalized while an inference
 * is written (`_inferenceCause`) maps over a collection operand: its
 * definition is `broadcastable`. A juxtaposition (`InvisibleOperator`, the
 * `t P` of a parsed `\frac{t P}{…}`) counts too: it writes a numeric type
 * on an operand only when it reads the juxtaposition as a product, and
 * `Multiply` maps. A write at a parameter declared `broadcastable<T>` of
 * any operator counts as well (`InferenceCauseContext.maps`): the call maps
 * at that position, as with `f: (broadcastable<number>) -> number`. */
function inferenceCauseMaps(ce: ComputeEngine): boolean {
  if (ce._inferenceCause?.maps === true) return true;
  const name = ce._inferenceCause?.operator;
  if (name === undefined) return false;
  if (name === 'InvisibleOperator') return true;
  const def = ce.lookupDefinition(name);
  return (
    def !== undefined && isOperatorDef(def) && def.operator._mapsEveryOperand
  );
}

export class BoxedSymbol extends _BoxedExpression implements SymbolInterface {
  override readonly _kind = 'symbol';

  private _hash: number | undefined;
  private _digest: string | undefined;

  /** The name of the symbol */
  protected _id: MathJsonSymbol;

  /**
   * The definition of the symbol, if the symbol is bound/canonical.
   */
  // This field and the other fields that reach a definition, a scope or an
  // environment are `#private`, behind an accessor, as `engine` is
  // (`_BoxedExpression`).
  readonly #def: BoxedDefinition | undefined;
  // The definition of a function that a later program declared again is the
  // new one (`currentDefinition()`). This getter is read many times for each
  // evaluation, so it tests one flag in the usual case.
  private get _def(): BoxedDefinition | undefined {
    const def = this.#def;
    if (!this.engine._hasReplacedFunction || !def || this._isFunctionValue)
      return def;
    return currentDefinition(this.engine, def);
  }

  /** `true` for a name that is the VALUE of an evaluation: the function that
   * the name held then (`_asFunctionValue()`).
   * @internal */
  _isFunctionValue = false;

  /** The value of the name of a function made with `function` (or by the
   * host) is the name, bound to a record of its own that holds the definition
   * of now. The variable, the list or the parameter that receives it keeps that
   * function when the name gets a new one: a `let` puts a new record in the
   * scope, and a `function` statement or an assignment writes in the record that
   * the scope holds. After `let h = f` and `f = (x) => h(x) + 10`, `h` is the
   * earlier function. The names of the library cannot be replaced, and their
   * shared symbols stay as they are. */
  private _asFunctionValue(): BoxedSymbol {
    const def = this._def;
    if (
      def === undefined ||
      !('operator' in def) ||
      this._isFunctionValue ||
      isLibraryDefinition(this.engine, this._id, def)
    )
      return this;
    const result = new BoxedSymbol(this.engine, this._id, {
      def: keptDefinition(def),
      defHome: this._defHome,
      env: this._env,
    });
    result._isFunctionValue = true;
    return result;
  }

  /**
   * True when this symbol was boxed in the structural form and bound to its
   * definition (`boxStructuralSymbol()`, `box.ts`). A bound symbol reports
   * `isCanonical`, so without this flag `subs()` could not tell a structural
   * symbol from a canonical one, and boxed its replacement canonically: with
   * `x: real`, the structural `x` with `x` replaced by the structural `t + i`
   * gave `t + (0 + 1i)`. Set only on an instance made for the structural
   * form (`_asStructural()`), never on a shared (interned) symbol. Optional,
   * so a plain symbol carries no own property for it.
   * @internal
   */
  _structuralForm?: boolean;

  /** The unmarked instance that `canonical` returns for a symbol marked
   * `_structuralForm`, made on the first read. */
  private _canonicalOfStructural: BoxedSymbol | undefined;

  /**
   * The environment of the binding unit of this occurrence: that of the
   * outermost boxing that made it (`binding-unit.ts`). A canonical symbol
   * made outside a boxing gets an environment of its own when it is made.
   * A field of every symbol, so that all symbols have one shape; it is
   * undefined for a symbol that is not canonical, and for a symbol that the
   * engine shares between all expressions (`ce.Pi`) and its copies (the
   * `env` option of the constructor).
   * @internal
   */
  #env: UnitEnvironment | undefined;
  get _env(): UnitEnvironment | undefined {
    return this.#env;
  }
  set _env(env: UnitEnvironment | undefined) {
    this.#env = env;
  }

  /**
   * The home scope of a free name (a canonical symbol with no definition).
   * It is set at construction: the
   * first scope up the chain that existed before the boxing and is not
   * `noAutoDeclare`, where a declaration of the name would go. The entry of
   * `_env` for a free name is keyed on (home scope, name). A symbol with a
   * definition has no home scope: its entry is keyed on (definition, name).
   * @internal
   */
  #homeScope: Scope | undefined;
  get _homeScope(): Scope | undefined {
    return this.#homeScope;
  }
  set _homeScope(scope: Scope | undefined) {
    this.#homeScope = scope;
  }

  /** True on a raw symbol that the walk of the raw operands of a lazy call
   * (`expandMacroOperands()`, `box.ts`) put in place of a macro name that
   * stays a name: a name at an operand that takes a name, or a name that a
   * binder binds. `canonical` does not expand it. Set on a fresh symbol
   * only, never on a symbol of the caller.
   * @internal */
  _keptName?: true;

  /** For an occurrence of a parameter in an arm of a type test of it: the
   * type that the test proves there, narrower than the declared type
   * (`type-test-narrowing.ts`). The binding and its type do not change. Set
   * on a fresh symbol only, when it is made.
   * @internal */
  _narrowedType?: BoxedType;

  /**
   * For a symbol with a definition: the scope whose chain gave the definition
   * when the symbol was made. The symbol resolves its name from this scope
   * (`homeChainBinding()`), so a declaration made later in this scope or in an
   * ancestor of it is read, and a declaration in any other scope is not.
   */
  #defHome: Scope | undefined;
  private get _defHome(): Scope | undefined {
    return this.#defHome;
  }
  private set _defHome(scope: Scope | undefined) {
    this.#defHome = scope;
  }

  /** The definition that the last resolution found, the scope that holds
   * it, and the type version it was found under (`_freeNameBinding()`,
   * `_homeBinding()`). */
  #resolution: SymbolResolution | undefined;
  private get _resolution(): SymbolResolution | undefined {
    return this.#resolution;
  }
  private set _resolution(resolution: SymbolResolution | undefined) {
    this.#resolution = resolution;
  }

  /** The cached resolution, when it was found under the type version
   * `version` and its scope still holds it (the end of the Epsil static
   * check puts back a scope entry, and need not move the type version). */
  private _cachedResolution(version: number): typeof this._resolution {
    const cached = this._resolution;
    if (cached === undefined || cached.version !== version) return undefined;
    if (
      cached.scope !== undefined &&
      cached.scope.bindings.get(this._id) !== cached.def
    )
      return undefined;
    return cached;
  }

  /** Note: to indicate that the symbol should be canonical, pass a def, or
   * a `homeScope` for a free name. */
  constructor(
    ce: ComputeEngine,
    name: MathJsonSymbol,
    options?: {
      metadata?: Metadata;
      def?: BoxedDefinition;
      /** The home scope of a free name (`binding-unit.ts`): the symbol is
       * canonical and has no definition. Read only when `def` is
       * undefined. */
      homeScope?: Scope;
      /** With `def`: the scope whose chain gave `def`. The current scope by
       * default. */
      defHome?: Scope;
      /** When the key is present: the environment of the occurrence, also
       * `undefined`, in place of the one that the constructor chooses. A
       * copy of an occurrence keeps its environment (`_unshared()`). A
       * symbol that the engine shares between all expressions (`ce.Pi`)
       * has none, so that the constructions that use it stay separate
       * units (`unitEnvironmentOfOperands()`). */
      env?: UnitEnvironment;
    }
  ) {
    super(ce, options?.metadata);

    if (!isValidSymbol(name))
      console.assert(
        false,
        `Invalid symbol \`${name}\`: ${validateSymbol(name)}`
      );
    this._id = name;
    this.#def = options?.def;
    if (options?.def !== undefined)
      this._defHome = options.defHome ?? ce.context?.lexicalScope;
    // A canonical symbol made outside a boxing gets an environment of its
    // own now, not at its first write: a type cached before that write
    // records the read of this environment, and a read recorded with no
    // environment does not see a later write in it.
    if (options !== undefined && 'env' in options) this._env = options.env;
    else {
      const env = ce._boxingState.unitEnvironment();
      if (env !== undefined) this._env = env;
      else if (options?.def !== undefined || options?.homeScope !== undefined)
        this._env = new UnitEnvironment();
    }
    if (options?.def === undefined && options?.homeScope !== undefined) {
      noteFreeNameMade(ce, name);
      // A free name that an operation makes takes the home scope of the
      // same name in the input of the operation, when the scope it is made
      // in is that scope or a descendant of it (rule 8 of
      // `docs/plans/2026-11-09-binding-units-slice-1-spec.md`): a name
      // made in a scope that the operation pushed is then the same binding
      // as the name of the input.
      const operation = ce._boxingState.currentOperation();
      this._homeScope =
        operation !== undefined
          ? operation.homeScopeOf(name, options.homeScope)
          : options.homeScope;
    }
  }

  /**
   * True for a free name: a canonical symbol that has no definition, made
   * when its name had no definition.
   * It stays true after a later declaration of the name: the occurrence then
   * reads that declaration (`_resolvedFreeDefinition()`).
   * @internal
   */
  get _isFreeName(): boolean {
    return this._def === undefined && this._homeScope !== undefined;
  }

  get json(): MathJsonExpression {
    const name = matchesSymbol(this._id) ? this._id : { sym: this._id };
    // A symbol bound to the library definition of its name, in a scope where
    // the name reads another definition (`Pi` assigned `3` in a block), is
    // written `["Module", "Pi"]`: the bare name would read the other
    // definition when the MathJSON is boxed again in that scope.
    if (hidesLibraryBinding(this.engine, this._id, this._def))
      return ['Module', name];
    // A name of a file module, where the bare name would read another
    // binding, is written `["Module", name, id]` (`moduleQualifier()`).
    const module = this._moduleQualifier();
    if (module !== undefined)
      return [
        'Module',
        matchesSymbol(module.name) ? module.name : { sym: module.name },
        `'${module.id}'`,
      ];
    return name;
  }

  /**
   * The identity of the file module whose scope binds this symbol, or is the
   * home scope of this free name, and the name of the symbol in the module,
   * when the bare name would read another binding where the MathJSON is
   * boxed again (`moduleQualifier()`).
   * @internal
   */
  _moduleQualifier(): { id: string; name: string } | undefined {
    return moduleQualifier(
      this.engine,
      this._id,
      this._def,
      this._def === undefined ? this._homeScope : undefined
    );
  }

  get hash(): number {
    this._hash ??= hashCode(this._id);
    return this._hash;
  }

  get digest(): string {
    // The name alone, as `.json` writes it: what the symbol is bound to
    // never enters the digest (see the `digest` contract).
    this._digest ??= digest128(`S\u001f${this._id}`);
    return this._digest;
  }

  override _unshared(): BoxedSymbol {
    // Constants (`Pi`, `True`, …) and common symbols are interned; return a
    // fresh copy so parse-time metadata does not leak onto the shared instance.
    const result = new BoxedSymbol(this.engine, this._id, {
      metadata: {
        latex: this.verbatimLatex,
        sourceOffsets: this.sourceOffsets,
      },
      def: this._def,
      defHome: this._defHome,
      // A copy is the same occurrence: it keeps the unit and the home scope.
      env: this._env,
    });
    if (this._homeScope !== undefined) result._homeScope = this._homeScope;
    result._parseScope = this._parseScope;
    // A copy for diagnostics keeps the structural form of its source.
    if (this._structuralForm) result._structuralForm = true;
    if (this._isFunctionValue) result._isFunctionValue = true;
    if (this._narrowedType !== undefined)
      result._narrowedType = this._narrowedType;
    // A copy of a qualified name (the canonical form of a `Module` node) is
    // qualified too: the structural form of a call keeps the binding of its
    // qualified callee.
    if (isQualifiedName(this)) markQualifiedName(result);
    return result;
  }

  /**
   * This symbol in the structural form: a symbol bound to a USER definition,
   * marked `_structuralForm`, so that `subs()` boxes a replacement in the
   * structural form. `inPlace` marks this instance (the boxing route, which
   * holds a fresh instance); otherwise a copy is marked, so a canonical
   * symbol that other expressions share is never changed.
   *
   * Returned unchanged: a symbol with no definition (`subs()` already boxes
   * its replacement raw), and a symbol bound to its library definition (the
   * binding of the system scope). The shared (interned) symbols (`Pi`,
   * `True`, `Nothing`, `Missing`, …) are library names, and engine code
   * compares them by identity (`=== ce.Nothing`).
   * @internal
   */
  _asStructural(inPlace: boolean): BoxedSymbol {
    const def = this._def;
    if (def === undefined || this._structuralForm) return this;
    const library = this.engine.contextStack[0]?.lexicalScope.bindings.get(
      this._id
    );
    if (library === def) return this;
    const result = inPlace ? this : this._unshared();
    result._structuralForm = true;
    return result;
  }

  override get structural(): Expression {
    return this._asStructural(false);
  }

  get isPure(): boolean {
    return true;
  }

  get isConstant(): boolean {
    const def = this._def;
    return (isValueDef(def) && def?.value.isConstant) ?? false;
  }

  _bind(): void {}

  _reset(): void {}

  get isCanonical(): boolean {
    return this._def !== undefined || this._isFreeName;
  }
  set isCanonical(val: boolean) {
    throw new Error(
      'Setting the isCanonical property is not allowed. Use the canonical() method instead.'
    );
  }

  get canonical(): Expression {
    // A symbol marked for the structural form gives an unmarked instance,
    // with the same definition: its `subs()` boxes a replacement in the
    // canonical form, as the caller asked.
    if (this._structuralForm) {
      if (this._canonicalOfStructural === undefined) {
        const plain = this._unshared();
        plain._structuralForm = undefined;
        this._canonicalOfStructural = plain;
      }
      return this._canonicalOfStructural;
    }
    // The symbol is canonical if it has a definition, or if it is a free
    // name (`binding-unit.ts`)
    if (this._def || this._isFreeName) return this;

    // Return a new canonical symbol, scoped in the current context. The
    // source position rides along (a bare-symbol statement is the idiomatic
    // Epsil return value; the debugger pauses on it by its offsets).
    // A name that resolves to a macro here is expanded in this scope
    // (`macro.ts`): a raw operand made canonical later, outside an
    // evaluation, is an occurrence of the input. During an evaluation
    // (`ReleaseHold`, the replacement of a rule) it is the name.
    return this._withParseScope(() => {
      const symbol = this.engine.symbol(
        this._id,
        this.sourceOffsets !== undefined
          ? { metadata: { sourceOffsets: this.sourceOffsets } }
          : undefined
      );
      const def = isSymbol(symbol) ? symbol.valueDefinition : undefined;
      // A name that the walk of the raw operands of a lazy call kept as a
      // name (`Solve(eq, A)`, an index) stays a name (`_keptName`).
      if (
        def?.macro === undefined ||
        this._keptName === true ||
        !anyMacroDeclared(this.engine)
      )
        return symbol;
      return expandMacro(this.engine, def, this._id, this.sourceOffsets, (x) =>
        this.engine.box(x)
      );
    });
  }

  is(
    other: Expression | number | bigint | boolean | string,
    tolerance?: number
  ): boolean {
    // Structural check (syntactic: `isSame` does NOT follow the binding)
    if (tolerance === undefined && this.isSame(other)) return true;

    // A value of a value kind makes the comparison, as `.is()` is
    // symmetric: it follows the value of this symbol. A quantity whose unit
    // is dimensionless compares with a number (`π` is `180 deg`), with the
    // exact value of a constant such as `π`.
    if (other instanceof _BoxedExpression && isKindValue(other))
      return other.is(this, tolerance);

    // The structural check never follows the binding, so if we have a bound
    // value, try the smart check on it (it may be a function expression).
    // Guarded: with an indirect cycle (`a := b`, `b := a`) each value is
    // another symbol whose `is()` leads straight back here.
    const val = this.value;
    if (!val || val === (this as unknown)) return false;
    if (isNumber(val)) return val.is(other, tolerance);
    const def = this._cycleKey();
    const guard = enterCycleQuery(def, CycleQuery.Is);
    if (guard === CYCLE_DETECTED) return false;
    try {
      return val.is(other, tolerance);
    } finally {
      exitCycleQuery(def, guard);
    }
  }

  isSame(other: Expression | number | bigint | boolean | string): boolean {
    if (this === (other as unknown)) return true;

    // The boolean primitives BOX to the `True`/`False` symbols, so they are
    // compared as symbols. This is a comparison of syntax, not of value: a
    // symbol whose assigned value happens to be `True` is not `True`.
    if (other === true) return this.symbol === 'True';
    if (other === false) return this.symbol === 'False';

    // Two symbols are the same symbol when they share a name AND denote the
    // same binding (see `sameBinding`). No binder can enclose this
    // comparison — it is the whole expression — so every occurrence here is
    // free and asks which binding it refers to.
    if (other instanceof _BoxedExpression && isSymbol(other))
      return this.symbol === other.symbol && sameBinding(this, other);

    // `other` is not a symbol: `isSame` is strictly syntactic, so this
    // symbol's value binding is NOT followed (`x := 5` leaves
    // `x.isSame(5)` false). Value equality is `.isEqual()`; identity in the
    // free variables is `.isIdenticallyEqual()`.
    return false;
  }

  toNumericValue(): [NumericValue, Expression] {
    // Structural symbols are bound and behave identically here; only raw
    // (unbound) expressions are excluded from arithmetic, matching
    // `BoxedFunction.toNumericValue()` and `Product.mul()`.
    console.assert(this.isCanonical || this.isStructural);
    const ce = this.engine;

    // A parameter with the name of one of these constants is not the constant
    // (`isLibraryConstant()`).
    if (isLibraryConstant(this, 'ImaginaryUnit'))
      return [ce._numericValue({ re: 0, im: 1 }), ce.One];
    if (
      isLibraryConstant(this, 'PositiveInfinity') ||
      (this.isInfinity && this.isPositive)
    )
      return [ce._numericValue(Infinity), ce.One];
    if (
      isLibraryConstant(this, 'NegativeInfinity') ||
      (this.isInfinity && this.isNegative)
    )
      return [ce._numericValue(-Infinity), ce.One];
    if (isLibraryConstant(this, 'NaN')) return [ce._numericValue(NaN), ce.One];

    return [ce._numericValue(1), this];
  }

  neg(): Expression {
    return negate(this);
  }

  inv(): Expression {
    // Bound to the library `Divide`, also in a scope where a user `Divide`
    // shadows it (`libraryFn()`).
    return libraryFn(this.engine, 'Divide', [this.engine.One, this]);
  }

  abs(): Expression {
    if (this.isNonNegative) return this;
    if (this.isNonPositive) return this.neg();
    return this.engine._fn('Abs', [this]);
  }

  add(rhs: number | Expression): Expression {
    // An absent symbol (`Missing`) plus a number is `Missing`: `Missing` is
    // a result only, and an operator over it gives `Missing`
    // (`docs/ERROR-MODEL.md`). An expression operand goes to `add()`, which
    // reads the absent term.
    if (typeof rhs === 'number' && isAbsentSymbol(this))
      return this.engine.Missing;
    if (rhs === 0) return this;
    return add(this, this.engine.expr(rhs));
  }

  mul(rhs: NumericValue | number | Expression): Expression {
    // An absent symbol times a number is `Missing`, for the reason given in
    // `add()`: the `· 0` and `· -1` fastpaths below would return `0` or
    // `-Missing`. An expression operand goes to `mul()`, which reads the
    // absent factor.
    if (
      (typeof rhs === 'number' || rhs instanceof NumericValue) &&
      isAbsentSymbol(this)
    )
      return this.engine.Missing;
    if (rhs === 1) return this;
    if (rhs === -1) return this.neg();

    // `x·0 = 0` only when `x` is finite. A constant with an infinite (or
    // NaN) value gives `∞·0 = NaN`. Free symbols (infinity unknown) keep the
    // conventional `·0 → 0`. A variable with an assigned value is not folded:
    // the product would keep the value the variable holds now after a later
    // reassignment (`w := NaN`, then `w := 4`), so it stays the product
    // `0·w` and `evaluate()` reads the value the variable holds then. This
    // guard covers the number-zero spelling of the call (`w.mul(0)`, a
    // machine `0` or a zero `NumericValue`); `w.mul(ce.Zero)` takes the
    // `mul()` function of `arithmetic-mul-div.ts`, which applies the same
    // rule.
    const isZeroRhs = rhs === 0 || (rhs instanceof NumericValue && rhs.isZero);
    if (isZeroRhs) {
      // A list with no value yet (`L: list<real>`) keeps the product too: it
      // is a list of zeros of the length of `L`. So does a tuple or a
      // quantity, whose product with 0 is not the number 0.
      if (
        zeroProductReadsVariable(this) ||
        isUnresolvedList(this) ||
        isTupleShapedType(this.type.type) ||
        this.type.matches('quantity')
      )
        return libraryFunction(this.engine, 'Multiply', [
          this.engine.Zero,
          this,
        ]);
      if (this.isNaN || this.isInfinity === true) return this.engine.NaN;
      return this.engine.Zero;
    }
    if (rhs instanceof NumericValue) {
      if (rhs.isOne) return this;
      if (rhs.isNegativeOne) return this.neg();
    }
    return mul(this, this.engine.expr(rhs));
  }

  div(rhs: number | Expression): Expression {
    return div(this, rhs);
  }

  pow(exp: number | Expression): Expression {
    return pow(this, exp, { numericApproximation: false });
  }

  root(n: number | Expression): Expression {
    // A float index is not read as a number, also when its value is an
    // integer: `x.root(2.0)` is `Root(x, 2.0)`, not the exact `Sqrt(x)`, as
    // `Root(x, 2.0)` canonicalizes.
    const e =
      typeof n === 'number'
        ? n
        : isNumber(n)
          ? n.isExact
            ? realExponentValue(n)
            : undefined
          : n.im === 0
            ? n.re
            : undefined;

    const ce = this.engine;
    if (isLibraryConstant(this, 'ComplexInfinity')) return ce.NaN;
    if (e === 0) return ce.NaN;
    if (e === 1) return this;
    if (e === 2) return this.sqrt();
    if (e === -1) return this.inv();

    // A negative root index denotes a reciprocal; normalize to
    // `1/Root(a, n)` rather than the nonstandard `Root(a, -n)` (#13).
    if (e !== undefined && e < 0 && Number.isInteger(e))
      return libraryFn(ce, 'Divide', [ce.One, this.root(-e)]);

    return libraryFn(ce, 'Root', [this, ce.expr(n)]);
  }

  sqrt(): Expression {
    const ce = this.engine;
    if (isLibraryConstant(this, 'ComplexInfinity')) return ce.NaN;
    // No value-following folds here (`.isSame(0|1|-1)` on a symbol follows
    // its value binding): a mutable symbol's transient value must not leak
    // into the structure this method builds. A number-valued symbol reduces
    // via BoxedNumber.sqrt() when it is evaluated.

    return libraryFn<Expression>(ce, 'Sqrt', [this]);
  }

  ln(semiBase?: number | Expression): Expression {
    const base = semiBase ? this.engine.expr(semiBase) : undefined;

    // No value-following folds (see sqrt() above): `Ln(x)` while `x` happens
    // to hold `1` must remain `Ln(x)`; BoxedNumber.ln() does the exact
    // reductions once the symbol's value flows in at evaluation.

    // ln(e) = 1 (natural log)
    // ln_c(e) = 1/ln(c) (for other bases)
    if (isLibraryConstant(this, 'ExponentialE')) {
      if (!base || isLibraryConstant(base, 'ExponentialE'))
        return this.engine.One;
      return this.engine.One.div(base.ln()); // log_c(e) = 1/ln(c)
    }

    if (base) {
      // Only an exact 10 is left out: a float base such as `10.0` stays,
      // because it asks for a numeric value at evaluation.
      if (isNumber(base) && base.isExact && base.isSame(10))
        return this.engine._fn('Log', [this]);
      return this.engine._fn('Log', [this, base]);
    }

    return this.engine._fn('Ln', [this]);
  }

  solve(
    vars?: Iterable<string> | string | Expression | Iterable<Expression>
  ): Solution {
    return solveExpression(this.canonical, vars);
  }

  get complexity(): number {
    return 7;
  }

  get operator(): MathJsonSymbol {
    return 'Symbol';
  }

  get symbol(): MathJsonSymbol {
    return this._id;
  }

  //  A base definition is the base class of both value and operator definition
  get baseDefinition(): BoxedBaseDefinition | undefined {
    return this.valueDefinition ?? this.operatorDefinition;
  }

  get valueDefinition(): BoxedValueDefinition | undefined {
    const def = this._def;
    if (isValueDef(def)) return def.value;
    return undefined;
  }

  get operatorDefinition(): BoxedOperatorDefinition | undefined {
    const def = this._def;
    if (isOperatorDef(def)) return def.operator;
    return undefined;
  }

  /**
   *
   * Assuming the symbol is used as an argument, subsequent inferences will
   * narrow the domain of the symbol:
   *
   * ```
   * f: real -> number, g: integer -> number
   * f(x) => x: inferred to real
   * g(x) => x: narrowed to integer
   * ```
   *
   * If the symbol is used as a return value, its domain should be widened:
   *
   * ```
   * f: number -> integer, g: number -> real
   * x = f(2) => x: inferred to integer
   * x = g(2) => x: widened to real
   * ```
   *
   * Arguments accumulate constraints and narrow.
   * Return values accumulate possibilities and widen.
   *
   * @inheritdoc
   */
  _infer(
    t: () => Type,
    inferenceMode: 'narrow' | 'widen' | 'replace' = 'narrow'
  ): boolean {
    if (!this._def) {
      // A free name (`binding-unit.ts`) has no definition to write on: the
      // requirement goes in the environment of its unit. Inside a
      // resolve-only region (serialization), a read writes nothing.
      if (!this._isFreeName || this.engine._resolveOnlyDepth > 0) return false;
      const home = this._homeScope!;
      return this.engine._withoutFacts(() =>
        this._inferInEnvironment(home, t(), inferenceMode)
      );
    }

    // Inside a resolve-only region (`ce._resolveOnly()`: partial forms,
    // serialization) a read must not write inference onto a definition —
    // every call site is fire-and-forget, so declining is safe.
    //
    // A binding declared under a scratch scope (`scratch-scopes.ts`) is the
    // exception: no cache that outlives the computation can read it, so the
    // write changes nothing that the region protects. The computation that
    // owns the scratch scope must give the same answer inside and outside
    // the region, because its caller memoizes it. The derivation of the
    // result of a function under its declared parameter types boxes a copy
    // of the literal in a scratch scope (`resultUnderDeclaredParameters`,
    // `declared-parameter-result.ts`). When a serialization read a type that
    // started that derivation, the parameters of the copy were not narrowed
    // by their uses: with `F := n ↦ If(n = 9, [(0, 0, −n)], ListJoin(
    // [(0, 0, −n)], F(n + 1)))`, the result of `F` was memoized as
    // `list<tuple<integer, integer, unknown>>` instead of
    // `list<tuple<integer, integer, number>>`, and a compile of a function
    // of `F(0)` declined after a read of its `.latex`.
    if (
      this.engine._resolveOnlyDepth > 0 &&
      !isScratchBinding(this.engine, this._def)
    )
      return false;

    // A use of the variable of a binder operator (the index `k` of
    // `Sum(2k, Limits(k, 1, 3))`) may reach this symbol while it still
    // carries the binding of an enclosing scope with the same name, a
    // parameter `k` of a function literal: on the `ce.box()` route the body
    // of the literal is bound before the binder's own scope exists. The
    // binder rebinds such an occurrence to its own variable afterwards
    // (`bindBindingSites`, `box.ts`), so the use says nothing about the
    // enclosing binding, and inferring a type on it there typed the
    // parameter `k` from the index (`k ↦ (Sum(2k, Limits(k, 1, 3)), k)`
    // gave `k` the type `number`).
    if (this.isShadowedByBinder()) return false;

    // Everything below — the caller's type computation, the incumbent read,
    // the narrow/widen and the no-op comparison — runs with the assumptions
    // hidden: what this method writes is stored on a definition and must stay
    // true after a `forget()`.
    return this.engine._withoutFacts(() =>
      this._inferWithoutFacts(t(), inferenceMode)
    );
  }

  /**
   * Write the requirement `t` of a use of this occurrence in the environment
   * of its unit, under the key (`home`, name) (`binding-unit.ts`): `home` is
   * the home scope of a free name, or the value definition of the
   * occurrence (`_unitWriteScope()`). The steps
   * are those of the write on a definition in `_inferWithoutFacts()`: the
   * narrowing of `narrowInferredType()` for a use, a widening for a result,
   * and a replacement for the Epsil static pre-pass. The entry holds only
   * what the uses of the unit require: it starts from `unknown`, not from
   * the type of a definition. A type read meets the two
   * (`_typeOfDefinitionInUnit()`).
   *
   * The result is that of `_infer()`: false when the requirement adds no
   * information.
   *
   * Inside an operation, the write goes in the environment of the
   * operation, and the requirement starts from the entry that the
   * occurrence reads (`_unitEntry()`): the environment of the occurrence
   * is not changed (rule 8 of
   * `docs/plans/2026-11-09-binding-units-slice-1-spec.md`).
   *
   * A write sends no engine-wide event (rule 9): it moves the counter of the
   * environment, and a type cached from an entry keeps the counter of each
   * environment that it read (`UnitEnvironment.lookup()`).
   *
   * During a trial (`EngineBoxingState.withTrial()`), the write goes in the
   * environment of the trial, which is thrown away when the trial ends
   * (rule 13).
   */
  private _inferInEnvironment(
    home: object,
    t: Type,
    inferenceMode: 'narrow' | 'widen' | 'replace',
    literal?: ParameterRecord
  ): boolean {
    const ce = this.engine;
    const state = ce._boxingState;
    const trial = state.trialEnvironment();
    const env =
      trial ??
      literal?.env ??
      state.currentOperation() ??
      (this._env ??= new UnitEnvironment());
    if (trial === undefined) state.noteUnitWrite(env);
    const name = this._id;
    const from = this._unitEntry(
      home,
      literal?.env ?? this._env,
      literal?.collectorDepth
    );
    const fromType: Type = from?.type ?? 'unknown';
    const to = ce.type(
      inferenceMode === 'replace'
        ? t
        : inferenceMode === 'widen'
          ? widen(fromType, t)
          : narrowInferredType(
              fromType,
              t,
              env.scalarUsesMap(home, name) === true
            )
    );
    // The record of the uses that require a number, as `SCALAR_USES_MAP`
    // keeps it for a definition. It is written before the no-op test, for
    // the same reason.
    if (inferenceMode === 'narrow') {
      if (isSubtype(t, 'number'))
        env.setScalarUsesMap(
          home,
          name,
          (env.scalarUsesMap(home, name) ?? true) && inferenceCauseMaps(ce)
        );
      else if (!isSubtype(to.type, 'number'))
        env.setScalarUsesMap(home, name, undefined);
    }
    if (to.isUnknown && inferenceMode !== 'replace') return false;
    // A requirement that the entry excludes (`q(t)` after `2q` in the same
    // unit: a function and a number) is not written: the entry keeps the
    // earlier requirement, and no occurrence reads the type `never`. In the
    // environment of a function literal (`literal`), the requirement of a
    // parameter is written as the write on its definition was: the
    // parameter is then typed `never`, and a call of the literal is an
    // error (`n ↦ Range(n) + n[1]`).
    if (
      inferenceMode === 'narrow' &&
      to.type === 'never' &&
      literal === undefined
    )
      return false;
    if (from !== undefined && to.type === from.type) return true;
    // In an operation, a first requirement on the value definition of this
    // occurrence that the inferred type of the definition already meets is
    // not written: an occurrence that resolves to the definition reads the
    // meet of that type and the entry (`_typeOfDefinitionInUnit()`), which
    // is that type with or without the entry. This is the index of a
    // comprehension in the body of a function, which a call rebuilds with
    // the type that the boxing of the body gave the index. Written, the
    // entry changed what the occurrences of the stored body read for the
    // rest of the operation: a value cached before the write was not valid
    // after it, and a value cached after it was not valid in the next
    // operation, which starts with no entry. A stored value that calls the
    // function was evaluated again at each read. The write of a boxing that
    // is not in an operation stays: `ce.infer()` reports its entries (rule
    // 11).
    // (`test/compute-engine/binding/binding-units-caches.test.ts`, "a stored value
    // whose call rebuilds the index of a comprehension")
    const def = this._def;
    if (
      trial === undefined &&
      env === state.currentOperation() &&
      from === undefined &&
      inferenceMode === 'narrow' &&
      def !== undefined &&
      isValueDef(def) &&
      def.value === home &&
      def.value.inferredType &&
      def.value.declaredType.type !== 'never' &&
      isSubtype(def.value.declaredType.type, to.type)
    )
      return true;
    env.set(home, name, to, ce._inferenceCause ?? undefined);
    return true;
  }

  /**
   * For a free name: the requirements that its unit wrote for it, oldest
   * first, in the form of the provenance history of a definition
   * (`_typeProvenance`), each with the expression whose boxing made it. A
   * diagnostic reads it to name the use that a type came from
   * (`provenanceNote()`, `src/epsil/signature-notes.ts`). `undefined` for a
   * symbol that is not a free name, and when the unit wrote none.
   */
  get _unitTypeProvenance(): TypeProvenanceEntry[] | undefined {
    if (!this._isFreeName) return undefined;
    const ce = this.engine;
    const home = this._homeScope!;
    const state = ce._boxingState;
    const writes =
      state.trialEnvironment()?.writes(home, this._id) ??
      state.currentOperation()?.writes(home, this._id) ??
      this._env?.writes(home, this._id);
    if (writes === undefined) return undefined;
    return writes.map(({ type, cause }) => {
      // The expression of the cause is made at the first read, as
      // `_noteInferenceWrite()` makes it (`index.ts`).
      const ctx = cause as NonNullable<ComputeEngine['_inferenceCause']>;
      ctx.expr ??= ce._fn(
        ctx.operator,
        ctx.ops.map((o) => ce.expr(o, { form: 'raw' })),
        { canonical: false }
      );
      return { type, kind: 'inferred', axis: 'type', cause: ctx.expr };
    });
  }

  /**
   * True when this occurrence is a free name that resolves to no definition,
   * and whose type is a number only because operators that map over a
   * collection required it (`2z`): its unit recorded only uses that map
   * (`setScalarUsesMap()` in `_inferInEnvironment()`), so the value of the
   * name can still be a list. The free-name counterpart of
   * `isMappedNumberParameter()` (`validate.ts`), read by
   * `isMappedNumberFreeName()` (`type-guards.ts`, CE-2195).
   */
  get _isMappedNumberFreeName(): boolean {
    if (!this._isFreeName || this._def !== undefined) return false;
    if (this._freeNameBinding() !== undefined) return false;
    const t = this.type.type;
    if (t === 'never' || !isSubtype(t, 'number')) return false;
    const home = this._homeScope!;
    const state = this.engine._boxingState;
    const uses =
      state.trialEnvironment()?.scalarUsesMap(home, this._id) ??
      state.currentOperation()?.scalarUsesMap(home, this._id) ??
      this._env?.scalarUsesMap(home, this._id);
    return uses === true;
  }

  /**
   * The entry that this occurrence reads under the key `key` (a home scope
   * or a value definition): the entry of the environment of the operation
   * in progress, through its parents, and else the entry of the environment
   * of the occurrence, through its parents (rule 8 of
   * `docs/plans/2026-11-09-binding-units-slice-1-spec.md`).
   *
   * The read is recorded for the caches of compound expressions, with the
   * entry that it found (`readUnitEntry()`): a cached type is computed
   * again when the same read, in the current trial and operation, finds
   * another entry. The definition that a free name resolves to is recorded in
   * `_unitType()`. Rule 4 of the spec also keys a cached type on a counter
   * of each name that it resolved; no such counter exists: the key of the
   * type cache (`ce._typeCacheGeneration()`), which a declaration and a
   * write on a definition move, stands for it.
   *
   * During a trial (`EngineBoxingState.withTrial()`), the entry of the
   * environment of the trial is read first (rule 13).
   */
  private _unitEntry(
    key: object,
    env: UnitEnvironment | undefined = this._env,
    fromCollector = 0
  ): BoxedType | undefined {
    return readUnitEntry(
      this.engine._boxingState,
      env,
      key,
      this._id,
      fromCollector
    );
  }

  /** True when the unit of this occurrence, or the operation in progress,
   * reads the name as a variable in the scope `home` (`N` in `N + 1`,
   * `UnitEnvironment.readsAsVariable()`). The read is recorded for the
   * caches (`readsUnitVariable()`). */
  private _readsAsVariable(home: object): boolean {
    return readsUnitVariable(
      this.engine._boxingState,
      this._env,
      home,
      this._id
    );
  }

  /**
   * The scope that holds the definition `def` of this occurrence, found by a
   * walk from the current scope, or `undefined` when `def` is not on the
   * chain of the current scope.
   */
  private _scopeOfDefinition(def: BoxedDefinition): Scope | undefined {
    for (
      let s: Scope | null | undefined = this.engine.context?.lexicalScope;
      s;
      s = s.parent
    )
      if (s.bindings.get(this._id) === def) return s;
    return undefined;
  }

  /**
   * The home scope under which a
   * requirement on the definition `def` of this occurrence is written in the
   * environment of the unit, or `undefined` when it is written on the
   * definition.
   *
   * Boxing writes no requirement on a definition that it did not make. A
   * definition that the root construction in progress made in a scope that
   * the construction created (the index of a `Sum`, a local of a block) is
   * still narrowed by its uses (a parameter of a function literal is not:
   * `_inferOnParameter()`): the
   * boxing state records each definition made during the
   * construction (`EngineBoxingState.noteDefinitionMade()`). A definition
   * that the construction made in a scope that existed before it outlives
   * the construction, and its uses write in the environment. The scope of a
   * made definition is found on the chain of the current scope; when it is
   * not there, on the lexical chains that existed when the construction
   * began (the chain of the engine and the chain of the `scope` option of
   * the boxing, `EngineBoxingState.persistentScopeOf()`). A made definition
   * that is on none of these chains is in a scope that the construction
   * created, and its uses narrow it. Every definition that the construction
   * did not make writes in the environment, also one that is not on the
   * chain of the current scope (a definition of a popped scope, or of a
   * scope that a `scope` option gave to an earlier boxing). A write outside
   * a boxing (during an evaluation) is made on the definition, also inside
   * an operation, although rule 8 of the spec writes every requirement of
   * an operation in its environment. Only a free name, and a boxing inside
   * an operation, write in the environment of the operation.
   *
   * The key of the entry is the value definition itself: it does not depend
   * on the context of the write or of the read. The scope that holds the
   * definition is recorded at the first write (`noteDefinitionHome()`):
   * `ce.infer()` reads it as the home scope of the key, also after that
   * scope was popped or the definition was replaced.
   */
  private _unitWriteScope(def: BoxedDefinition): object | undefined {
    if (!isValueDef(def)) return undefined;
    const state = this.engine._boxingState;
    if (!state.isRootActive) return undefined;
    let scope: Scope | undefined = undefined;
    if (state.isDefinitionMade(def.value)) {
      scope = this._scopeOfDefinition(def);
      const persistent =
        scope !== undefined
          ? state.isPersistentScope(scope) === true
          : state.persistentScopeOf(this._id, def) !== undefined;
      if (!persistent) return undefined;
    }
    if (definitionHome(def.value) === undefined) {
      scope ??=
        this._scopeOfDefinition(def) ?? state.persistentScopeOf(this._id, def);
      if (scope !== undefined) noteDefinitionHome(def.value, scope);
    }
    return def.value;
  }

  /**
   * The type of this occurrence when
   * it reads the environment of its unit, or `undefined` when it reads the
   * type of its definition (`binding-unit.ts`).
   *
   * - A free name reads the definition that its name resolves to from its
   *   home scope (`_freeNameBinding()`), met with the entry of its unit
   *   (`_typeOfDefinitionInUnit()`). With no definition, it reads the
   *   entry, or `unknown`.
   * - A parameter, a binder variable or a block local reads its own
   *   definition. Any other occurrence with a value definition reads the
   *   definition that its name resolves to from its home chain
   *   (`_homeBinding()`): a declaration made later on that chain hides its
   *   own, also for a constant or a definition with an explicit type. When
   *   that is another definition, the occurrence reads it, met with the
   *   entry of its unit.
   * - An occurrence whose own definition has an inferred type, or the type
   *   `unknown`, reads the meet of that type and the entry of its unit.
   * - Any other occurrence reads the type of its definition.
   */
  private _unitType(): BoxedType | undefined {
    const def = this._def;
    if (def === undefined) {
      if (!this._isFreeName) return undefined;
      const entry = this._unitEntry(this._homeScope!);
      // The type and the value read the same definition
      // (`_freeNameBinding()`).
      const resolved = this._freeNameBinding();
      if (resolved === undefined) return entry ?? BoxedType.unknown;
      if (isOperatorDef(resolved)) return resolved.operator.signature;
      return this._typeOfDefinitionInUnit(resolved.value, entry);
    }
    if (!isValueDef(def)) return undefined;
    const v = def.value;
    // The uses of a parameter of a function literal write their entries in
    // the environment of the literal while it is boxed, and an occurrence
    // reads them there (`_inferOnParameter()`). After the boxing, the
    // definition is read as any other definition with an inferred type.
    let entryEnv = this._env;
    let fromCollector = 0;
    if (isFunctionLiteralParameter(v)) {
      if (v._fixedInitializationType) return v.type;
      const record = this.engine._parameterRecord(v);
      if (record !== undefined) {
        entryEnv = record.env;
        fromCollector = record.collectorDepth;
      }
    }
    // A parameter, a binder variable and a block local mean the definition
    // that the boxing bound them to (rule 1 of
    // `docs/plans/2026-11-11-bound-once-spec.md`, C1): only their value is
    // read in an activation. Any other definition is read from its home
    // chain, where a later declaration can hide it (`_homeBinding()`).
    if (!readsActivation(def)) {
      const found = this._homeBinding(def);
      if (found !== undefined && found !== def) {
        if (isOperatorDef(found)) return found.operator.signature;
        return this._typeOfDefinitionInUnit(
          found.value,
          this._unitEntry(v, entryEnv, fromCollector)
        );
      }
    }
    if (!v.inferredType && !v.declaredType.isUnknown) return undefined;
    // With no environment and no operation in progress, `_unitEntry()` is
    // `undefined`, but the read is recorded: the type is computed again in
    // an operation.
    const entry = this._unitEntry(v, entryEnv, fromCollector);
    if (entry === undefined) return undefined;
    return this._typeOfDefinitionInUnit(v, entry);
  }

  /**
   * The type of an occurrence that resolves to the value definition `v`, with
   * `entry` the requirement of its unit:
   * - the type of `v`, when `v` has an explicit type (not inferred and not
   *   `unknown`), or when there is no entry;
   * - otherwise, their meet, or the declaration when the two conflict.
   */
  private _typeOfDefinitionInUnit(
    v: BoxedValueDefinition,
    entry: BoxedType | undefined
  ): BoxedType {
    if (entry === undefined) return v.type;
    const declared = v.declaredType;
    if (!v.inferredType && !declared.isUnknown) return v.type;
    const meet = narrow(declared.type, entry.type);
    return meet === 'never' ? declared : this.engine.type(meet);
  }

  /**
   * For a free name: a symbol bound to the value definition that its name
   * resolves to in the current context (`freeNameBindingInContext()`), which
   * an evaluation reads in its place. `undefined` when the name resolves to
   * no value definition: the free name then stays symbolic.
   */
  private _resolvedFreeSymbol(): BoxedSymbol | undefined {
    const resolved = this._freeNameBinding();
    if (resolved === undefined || !isValueDef(resolved)) return undefined;
    return new BoxedSymbol(this.engine, this._id, {
      def: resolved,
      defHome: this._homeScope,
    });
  }

  /**
   * For a free name: `result`, the evaluation of `resolved`
   * (`_resolvedFreeSymbol()`), or this occurrence when the evaluation gave
   * `resolved` itself (the definition has no value, or holds it). The
   * occurrence keeps the environment of its unit, and so the type that the
   * uses of the unit require; `resolved` is a new occurrence, which is not
   * in that unit.
   */
  private _orFreeName(resolved: BoxedSymbol, result: Expression): Expression {
    return result === resolved ? this : result;
  }

  /**
   * A free name of the same name as
   * this symbol, with the home scope `home`, that the unit of the boxing in
   * progress reads as a variable (`UnitEnvironment.setReadsAsVariable()`).
   * Its resolution skips the library operator of its name.
   *
   * This is the reading of a library operator name used as a value (`N` in
   * `N + 1`, `devolveUnappliedOperator()`, `validate.ts`).
   * @internal
   */
  _asFreeVariable(home: Scope): BoxedSymbol {
    const ce = this.engine;
    const result = new BoxedSymbol(ce, this._id, { homeScope: home });
    const env = (result._env ??= new UnitEnvironment());
    ce._boxingState.noteUnitWrite(env);
    env.setReadsAsVariable(home, this._id);
    return result;
  }

  /**
   * For a free name: the definition that its name resolves to from its home
   * scope (`freeNameBindingInContext()`). The resolution skips a library
   * operator when the unit of the occurrence reads the name as a variable
   * (`N` in `N + 1`, `UnitEnvironment.readsAsVariable()`).
   */
  private _freeNameBinding(): BoxedDefinition | undefined {
    const home = this._homeScope!;
    const version = this.engine._typeVersion;
    // Cache the unfiltered home-scope walk. Only a root operator can be
    // skipped, and there is no enclosing binding to find when it is.
    let cached = this._cachedResolution(version);
    if (cached === undefined) {
      const found = freeNameBindingAndScope(this.engine, this._id, home);
      cached = this._resolution = {
        version,
        def: found?.def,
        scope: found?.scope,
      };
    } else if (RESOLUTION_PARANOID) {
      const fresh = freeNameBindingAndScope(this.engine, this._id, home);
      // A declaration can install its binding before sending its state event.
      if (
        (fresh?.def !== cached.def || fresh?.scope !== cached.scope) &&
        !isBeingDefined(this.engine, this._id)
      )
        throw new Error(
          `CE_TYPE_PARANOID: outdated resolution served for free name \`${this._id}\``
        );
    }
    if (
      cached.scope !== undefined &&
      !cached.scope.parent &&
      cached.def !== undefined &&
      'operator' in cached.def &&
      this._readsAsVariable(home)
    )
      return undefined;
    return cached.def;
  }

  /**
   * For a symbol bound to `def`, a definition that is not read in an
   * activation (`readsActivation()`): the definition that its name resolves
   * to from its home chain (`homeChainBinding()`).
   */
  private _homeBinding(def: BoxedDefinition): BoxedDefinition | undefined {
    const home = this._defHome;
    if (home === undefined) return def;
    const version = this.engine._typeVersion;
    // As for a free name (`_freeNameBinding()`), the type version is the key.
    const cached = this._cachedResolution(version);
    if (cached !== undefined) {
      if (
        RESOLUTION_PARANOID &&
        homeChainBinding(this._id, def, home).def !== cached.def &&
        !isBeingDefined(this.engine, this._id)
      )
        throw new Error(
          `CE_TYPE_PARANOID: outdated resolution served for name \`${this._id}\``
        );
      return cached.def;
    }
    const found = homeChainBinding(this._id, def, home);
    this._resolution = { version, ...found };
    return found.def;
  }

  /**
   * The scope that this occurrence resolves its name from: the home scope
   * of a free name, or the scope whose chain gave the definition of a
   * symbol with a definition. `undefined` for an occurrence that reads an
   * activation (a parameter, the variable of a binder, the local of a
   * block), for a symbol with a definition that records no such scope,
   * and for a symbol that is not canonical. A compilation reads the names
   * of an expression from one of these scopes (`compilationScope()`,
   * `compilation/compile-scope.ts`).
   * @internal
   */
  _resolutionScope(): Scope | undefined {
    const def = this._def;
    if (def !== undefined)
      return readsActivation(def) ? undefined : this._defHome;
    return this._homeScope;
  }

  /**
   * For a free name: the definition that its name would resolve to with
   * `scope` as its home scope, with the skips of its own resolution
   * (`_freeNameBinding()`): a binder variable, a parameter, and a library
   * operator when its unit reads the name as a variable. `compilationScope()`
   * compares it with `_resolvedDefinition()`.
   * @internal
   */
  _freeNameBindingFrom(scope: Scope): BoxedDefinition | undefined {
    const variable = this._readsAsVariable(this._homeScope ?? scope);
    return freeNameBindingAndScope(this.engine, this._id, scope, variable)?.def;
  }

  /**
   * The definition whose type and stored value this occurrence reads, when
   * it does not read an activation: for a symbol with a definition, the
   * definition that its name resolves to from its home chain
   * (`_homeBinding()`: a declaration made later on that chain is read); for a
   * free name, the definition that its name resolves to (`_freeNameBinding()`:
   * a name that had no definition when it was boxed reads a declaration made
   * later). `undefined` for a parameter, the variable of a binder and the
   * local of a block, for a free name with no definition, and for a symbol
   * that is not canonical.
   * @internal
   */
  _readDefinition(): BoxedDefinition | undefined {
    const def = this._def;
    if (this._isFunctionValue) return def;
    if (def !== undefined)
      return readsActivation(def) ? undefined : this._homeBinding(def);
    if (!this._isFreeName) return undefined;
    return this._freeNameBinding();
  }

  /**
   * The definition that this occurrence reads: its own definition, or, for a
   * free name, the definition that its name resolves to in the current
   * context (`freeNameBindingInContext()`). `undefined` for a free name whose
   * name resolves to no definition, and for a symbol that is not canonical.
   * @internal
   */
  _resolvedDefinition(): BoxedDefinition | undefined {
    if (this._def !== undefined) return this._def;
    if (!this._isFreeName) return undefined;
    return this._freeNameBinding();
  }

  /**
   * The key of the cycle guard of a query that follows the value of this
   * symbol (`sgn`, `re`, `is()`, …): the definition that holds the value.
   * Two free names of different names resolve to different definitions, so
   * they do not share a guard. A symbol that reads no definition has no
   * value, and the callers return before they need a key: the symbol itself
   * is the key in that case.
   */
  private _cycleKey(): object {
    const def = this._resolvedDefinition();
    return def === undefined ? this : this._activationKey(def);
  }

  /**
   * The key of the cycle guard for a query that reads the value of `def`:
   * for a definition whose value an activation holds (a parameter, a binder
   * variable, a block local), the values of the activation that the read
   * finds, so that a read of the same definition in another activation (a
   * recursive call reading the argument that its caller made) is not a
   * cycle; `def` otherwise. The activation is found from `scope`, the
   * current lexical scope by default; an asynchronous read gives the scope
   * of its own context stack.
   */
  private _activationKey(
    def: object,
    scope: Scope | null | undefined = this.engine.context?.lexicalScope
  ): object {
    const half = (def as { value?: object }).value;
    if (half === undefined || !isActivatedDefinition(half)) return def;
    return activationRecordOf(half, scope) ?? def;
  }

  /**
   * For a free name: run a host write (`write`, from the `value` and `type`
   * setters) on a symbol bound to the definition that the name resolves to
   * from its home scope (`_homeScope`), not from the current context: the
   * home scope need not be on the current chain of scopes, and a scope
   * pushed after the boxing that declares the same name must not receive
   * the write. When the name resolves to no definition, it is declared in
   * its home scope, with the type `unknown`, inferred, as `ce.assign()` and
   * `ce.declare()` declare a name. The write runs in the scope
   * that holds the definition, so that a write by name (`ce.assign()`,
   * `ce.forget()`) reaches that definition.
   *
   * A home scope that is no longer on the current chain (it was popped)
   * throws `Unknown symbol`, as a write on a definition of a popped scope
   * throws: a
   * definition declared in a popped scope cannot be read again, so the
   * write would be lost with no error.
   */
  private _hostWrite(write: (target: BoxedSymbol) => void): void {
    const ce = this.engine;
    const home = this._homeScope!;
    let onChain = false;
    for (
      let s: Scope | null | undefined = ce.context?.lexicalScope;
      s;
      s = s.parent
    )
      if (s === home) {
        onChain = true;
        break;
      }
    if (!onChain) throw new Error(`Unknown symbol \`${this._id}\``);
    let found = freeNameBindingAndScope(
      ce,
      this._id,
      home,
      this._readsAsVariable(home)
    );
    if (found === undefined) {
      const def = ce._declareSymbolValue(
        this._id,
        { type: 'unknown', inferred: true },
        home
      );
      found = { def, scope: home };
    }
    const target = new BoxedSymbol(ce, this._id, { def: found.def });
    ce._inScope(found.scope, () => write(target));
  }

  /** True when the nearest scope of the current context that binds this
   * symbol's name is the scope of a binder operator, with a binding of that
   * name other than this symbol's (see `_infer`). */
  private isShadowedByBinder(): boolean {
    const name = this._id;
    for (
      let scope: Scope | null | undefined = this.engine.context?.lexicalScope;
      scope;
      scope = scope.parent
    ) {
      const binding = scope.bindings.get(name);
      if (binding === undefined) continue;
      return binding !== this._def && scope.binderNames?.has(name) === true;
    }
    return false;
  }

  /**
   * The requirement `t` of a use of this occurrence, a parameter of a
   * function literal whose value definition is `v` (decision D18 of
   * `docs/plans/2026-11-11-bound-once-spec.md`).
   *
   * While the literal is boxed, the requirement is written under `v` in the
   * environment of the literal (`ParameterRecord`, `_inferInEnvironment()`),
   * as for a definition that existed before the boxing: a later use of the
   * same boxing reads the meet of the type of `v` and the requirements so
   * far (`_unitType()`). The environment belongs to the literal, not to an
   * operation in progress: a type cached from that read stays valid in the
   * next operation. During a trial (the trial of an arm of an overloaded
   * operator) the write goes in the environment of the trial, which is
   * thrown away with it. The literal records, outside a trial, the type that
   * a read gives after the write, and writes it on `v` once, when the
   * boxing of the literal ends (`canonicalFunctionLiteralArguments()`).
   *
   * No write is made on `v` here, so there is no rollback record and no
   * state event. After the boxing of the literal, the definition is one
   * that existed before any later boxing: a use in a boxing writes its
   * requirement in the environment of that unit (`_unitWriteScope()`), and
   * a use outside a boxing adds nothing.
   */
  private _inferOnParameter(
    def: BoxedDefinition,
    v: BoxedValueDefinition,
    t: Type,
    inferenceMode: 'narrow' | 'widen' | 'replace'
  ): boolean {
    const ce = this.engine;
    const record = ce._parameterRecord(v);
    if (record === undefined) {
      const unitScope = this._unitWriteScope(def);
      return unitScope === undefined
        ? false
        : this._inferInEnvironment(unitScope, t, inferenceMode);
    }
    const { requirements, env } = record;
    const inTrial = ce._boxingState.trialEnvironment() !== undefined;
    // A widening (a result) is made only on the index of a loop, never on a
    // parameter (`control-structures.ts`).
    console.assert(
      inferenceMode !== 'widen',
      'A parameter of a function literal is not widened'
    );
    const written = this._inferInEnvironment(v, t, inferenceMode, record);
    if (written && !inTrial) {
      // The type that a read of the parameter gives now: the meet of the
      // starting type of `v` (the type that a caller inferred for it, or
      // `unknown`) and the entry.
      const entry = this._unitEntry(v, env, record.collectorDepth);
      const start = v.type.type;
      const read =
        entry === undefined ||
        start === 'unknown' ||
        inferenceMode === 'replace'
          ? entry
          : ce.type(narrow(start, entry.type));
      // The cause is that of the use that changed the type: a use that
      // requires what the record holds already leaves it, as a write on a
      // definition that lands on its type records no provenance.
      const previous = requirements.get(v);
      const type = read === undefined || read.type === 'never' ? entry : read;
      if (type !== undefined && previous?.type.type !== type.type)
        requirements.set(v, {
          type,
          cause: ce._inferenceCause ?? undefined,
          numeric:
            previous?.numeric ??
            (type.type !== 'never' && isSubtype(type.type, 'number')
              ? true
              : undefined),
        });
    }
    // A use that requires a number and does not map over a collection
    // (`Range(n)`) proves a scalar: no later use makes the literal box its
    // body again (`ParameterRequirement.numeric`).
    const after = requirements.get(v);
    if (
      after !== undefined &&
      !inTrial &&
      t !== 'never' &&
      isSubtype(t, 'number') &&
      !inferenceCauseMaps(ce)
    )
      requirements.set(v, { ...after, numeric: false });
    return written;
  }

  private _inferWithoutFacts(
    t: Type,
    inferenceMode: 'narrow' | 'widen' | 'replace'
  ): boolean {
    const def = this._def!;

    if (isValueDef(def)) {
      // The type of a constant cannot be changed, so it is never inferred,
      // even if it is unknown (e.g. `ContinuationPlaceholder`)
      if (def.value.isConstant) return false;

      if (def.value._fixedInitializationType || isDeclaredLocal(def.value))
        return false;

      // A block local declared `any` keeps its declared type: a use does
      // not narrow it (`isDeclaredLocal()`). Its assigned value can be any
      // value, and a narrower type can contradict it: with `xs: any`
      // assigned a string, `ReplaceAt(xs, i, "z")` narrowed `xs` to
      // `indexed_collection<string>`, which a string is not.
      if (
        inferenceMode === 'narrow' &&
        def.value.type.type === 'any' &&
        isDeclaredLocal(def.value)
      )
        return false;
      if (def.value.inferredType || def.value.type.isUnknown) {
        // A use of a parameter of a function literal writes nothing on its
        // definition (`_inferOnParameter()`).
        if (isFunctionLiteralParameter(def.value))
          return this._inferOnParameter(def, def.value, t, inferenceMode);
        // Boxing does not narrow,
        // widen or mark a definition that existed before it: the
        // requirement goes in the environment of the unit
        // (`binding-unit.ts`).
        const unitScope = this._unitWriteScope(def);
        if (unitScope !== undefined)
          return this._inferInEnvironment(unitScope, t, inferenceMode);
        // A trial writes on no definition: the requirement goes in the
        // environment of the trial, keyed by the definition, and a read in
        // the trial meets it with the type of the definition
        // (`_typeOfDefinitionInUnit()`). It is thrown away with the trial.
        if (this.engine._boxingState.trialEnvironment() !== undefined)
          return this._inferInEnvironment(def.value, t, inferenceMode);
        beforeDefinitionWrite(def.value);
        const previousType = def.value.type;
        // `replace` is LAST-WRITE-WINS — the Epsil static pre-pass uses it
        // to apply the type effect of a top-level assignment, whose runtime
        // counterpart replaces rather than merges (`x = f(); x = g()` leaves
        // `x` with `g`'s type, whatever `f`'s was).
        const inferred = this.engine.type(
          inferenceMode === 'replace'
            ? t
            : inferenceMode === 'widen'
              ? widen(def.value.type.type, t)
              : narrowInferredType(
                  def.value.type.type,
                  t,
                  SCALAR_USES_MAP.get(def.value) === true
                )
        );
        // Record whether the uses that require a number map over a
        // collection (`SCALAR_USES_MAP`). The record is written before the
        // no-op test below: a use of `Range` after `n + 1` does not change
        // the type `number`, but it is a use that does not map.
        if (inferenceMode === 'narrow') {
          if (isSubtype(t, 'number'))
            SCALAR_USES_MAP.set(
              def.value,
              (SCALAR_USES_MAP.get(def.value) ?? true) &&
                inferenceCauseMaps(this.engine)
            );
          else if (!isSubtype(inferred.type, 'number'))
            SCALAR_USES_MAP.delete(def.value);
        }
        // Inferring `unknown` adds no information — the argument's type is
        // still open. It is a no-op, so skip the write: assigning `unknown`
        // to the value definition's type triggers the value-reset in the type
        // setter, which would silently destroy an existing binding. This is
        // what un-assigned a value-holding symbol merely by *parsing* a call
        // that passes it as a bare argument to a callee with an `unknown`/`any`
        // parameter type (e.g. `f(S)` with `f: (unknown) -> unknown`).
        // A REPLACEMENT with `unknown` on a binding that holds no value is
        // the one safe case: there is no value for the setter to reset, and
        // the write forgets a guess (an inferred function declaration a
        // `resolveSymbol` handler contradicts, `invisible-operator.ts`). The
        // STORED value is what the setter would reset, so that is what the
        // guard reads — the effective value is hidden while a value is
        // shielded or overlaid by an assumption.
        if (
          inferred.isUnknown &&
          !(inferenceMode === 'replace' && def.value.storedValue === undefined)
        )
          return false;
        // A re-inference that lands on the type already recorded is a no-op:
        // skip the write, which would replace the definition's `BoxedType`
        // with a fresh object (defeating caches keyed on its identity, such
        // as the R-D5 display projection) and bump `_writeVersion` on every
        // use of an already-inferred symbol. `narrow`/`widen` often return
        // the recorded type object when nothing changes, so `===` is the
        // first test. They do not always: `widen` of a recorded `list<real>`
        // and an equal new `list<real>` object returns the new object.
        //
        // The second test compares the types by structure, when both are
        // objects: a type built as an object (not a primitive type or a
        // parsed type string, which are interned) is a new object at each
        // call, so a repeated write of the
        // same type would otherwise send a new state event each time. A
        // widening event advances the `any` cache axis at once, even inside a
        // running cached computation (`axisMaskOf`), so each repeated event
        // would make the computations in progress run again. The types are
        // equal when they print the same and each is a subtype of the other;
        // the subtype test guards against two types that print the same but
        // are not the same type. Such a write sends no state event, but it
        // is otherwise made as any other write (the rollback record, the
        // type write, the observers): a later inference depends on it.
        // Skipping the whole write made a parameter `p` read as
        // `p[1] + p[2]` and passed to a function of a
        // `tuple<number, number>` parameter typed `indexed_collection<number>`
        // (`parameter-index-read-inference.test.ts`).
        if (inferred.type === def.value.type.type) return true;
        const equalType =
          typeof inferred.type === 'object' &&
          typeof def.value.type.type === 'object' &&
          inferred.toString() === def.value.type.toString() &&
          isSubtype(inferred.type, def.value.type.type) &&
          isSubtype(def.value.type.type, inferred.type);
        def.value._setType(() => inferred);
        // A type this method writes is INFERRED, never a contract. Without
        // this the `type.isUnknown` arm of the guard above turned a guess
        // into a hard declaration: a binding created as
        // `ce.declare(x, 'unknown')` and then narrowed by a use (a loop or
        // comprehension index narrowed to the iterated collection's claimed
        // element type, say `integer`) kept `inferredType === false`, so a
        // later assignment of a wider value (`1/2`) was rejected by
        // `assertAssignableValueDef` (`engine-declarations.ts`) instead of
        // widening the type. On the inferred track the assignment widens, as
        // the provenance model requires — inferred means revisable, declared
        // means enforceable (`docs/EFFECTS-MODEL.md`, "Annotation
        // provenance"). A DECLARED concrete type is untouched: the guard
        // above only lets a write through when the type is already inferred
        // or still `unknown`.
        def.value.inferredType = true;
        // State event: a value-type inference (design §2b). It is sent AFTER
        // the write, because the cache advance it causes can run at once
        // (`noteStateEvent`): a type read and cached between an earlier
        // advance and the write would keep the old type of the symbol under
        // the new generation. `widening` says whether the new type is NOT a
        // subtype of the old one — a `widen` or `replace` write, or a
        // `narrow` whose meet is not below the previous type. Only a true
        // narrowing leaves the derived-signature memos merely loose; any
        // other write can leave them wrong, so it must advance the
        // definition version they key on (`noteStateEvent`).
        if (!equalType) {
          const widening =
            inferenceMode !== 'narrow' ||
            !isSubtype(inferred.type, previousType.type);
          this.engine._noteStateEvent({
            kind: 'inference',
            valueType: true,
            widening,
            // A binding under a scratch scope (`scratch-scopes.ts`) dies with
            // the computation that declared it: its inference advances no
            // version that a cache outliving that computation keys on.
            ...(isScratchBinding(this.engine, def) ? { scratch: true } : {}),
          });
        }
        // Record provenance and report narrowing at the write site.
        this.engine._noteInferenceWrite({
          name: this._id,
          binding: def,
          target: def.value,
          from: previousType,
          to: inferred,
          kind: 'inferred',
        });
        return true;
      }
      return false;
    }

    if (isOperatorDef(def)) {
      const previousType = def.operator.signature;
      const newType = this.engine.type(
        inferenceMode === 'widen'
          ? widen(def.operator.signature.type, t)
          : narrow(def.operator.signature.type, t)
      );
      // An incompatible constraint (e.g. a symbol bound to an operator
      // definition used where a number is expected) narrows to `never`.
      // Since `never` matches any type, it would be written into the
      // shared definition below, corrupting it engine-wide. Leave the
      // definition unchanged instead.
      if (newType.matches('never')) return false;
      // Unchanged signature (reference-preserving `narrow`/`widen`): skip the
      // no-op write — it would bump `_semanticVersion`/`_worldVersion`
      // engine-wide on every use of the symbol.
      if (newType.type === def.operator.signature.type) return true;
      if (newType.matches('function')) {
        // The function signature was modified
        def.operator._setSignature(() => newType);
        // Signature inference mutates a SHARED operator definition in place: a
        // semantic change other expressions may depend on.
        this.engine._noteStateEvent({
          kind: 'inference',
          ...(isScratchBinding(this.engine, def) ? { scratch: true } : {}),
        });
        this.engine._noteInferenceWrite({
          name: this._id,
          binding: def,
          target: def.operator,
          from: previousType,
          to: newType,
          kind: 'inferred',
        });
        return true;
      }
      // The type is no longer a function, use a value definition.
      // Zero-mask `type-write` (this caller bumps nothing today): an
      // inference-driven operator→value swap — callability leaves the
      // binding unless the narrowed type still carries an arm.
      updateDef(this.engine, this._id, def, { type: newType.type });
      this.engine._noteStateEvent({
        kind: 'type-write',
        callableBefore: true,
        callableAfter: containsSignatureArm(newType.type),
      });
      // `updateDef` swapped the binding's halves in place: the write landed
      // on the new value definition, which carries the type provenance.
      this.engine._noteInferenceWrite({
        name: this._id,
        binding: def,
        target: isValueDef(def) ? def.value : def.operator,
        from: previousType,
        to: newType,
        kind: 'inferred',
      });
      return true;
    }

    // The type was not modified
    return false;
  }

  /** Return the value of the symbol, undefined if an operator or not bound */
  get _value(): Expression | undefined {
    return this._readValue();
  }

  get _valueWithoutProvider(): Expression | undefined {
    if (this._isFreeName)
      return this._resolvedFreeSymbol()?._valueWithoutProvider;
    return this._readValue(true);
  }

  private _readValue(skipProvider = false): Expression | undefined {
    const def = this._def;
    if (!def || isOperatorDef(def)) return undefined;

    // If the symbol is a constant, the definition has the value
    if (def.value.isConstant) return valueOfBinding(def, skipProvider);

    // Guard (static): a value that mentions this symbol by name (`a := a + 1`)
    // forms a cycle — following it would re-resolve this symbol forever.
    // Treat it as unbound so resolution stays symbolic instead of overflowing
    // the stack. Detected once, when the value is assigned.
    if (def.value.isSelfReferential) return undefined;

    // Lookup the value by walking the scope chain
    return this._guardedValueOf(this._contextBinding(), skipProvider);
  }

  /**
   * The value that `binding` holds (see `_contextBinding`), or `undefined`
   * when it holds none or holds this symbol itself.
   *
   * Guard (dynamic): the resolved value IS this symbol (degenerate `a := a`,
   * or a function parameter bound in the call scope to an argument of the
   * same name — e.g. evaluating `f(x)` for `f(x) := 2x`). Such bindings are
   * created directly on the scope, bypassing the value setter, so the static
   * flag `isSelfReferential` does not see them; this O(1) check catches them.
   */
  private _guardedValueOf(
    binding: BoxedDefinition | undefined,
    skipProvider = false
  ): Expression | undefined {
    const result = valueOfBinding(binding, skipProvider);
    if (
      result !== undefined &&
      'symbol' in result &&
      result.symbol === this._id
    )
      return undefined;

    return result;
  }

  /**
   * The value this occurrence reads in the current runtime context: the
   * innermost binding of its name in the scope chain, except that a call
   * frame's parameter activation of some OTHER binding is skipped — inside a
   * function body whose parameter shares this symbol's name, that parameter
   * is not the symbol this node denotes. See `valueDefinitionInContext`
   * (`binders.ts`).
   */
  private _contextValue(): Expression | undefined {
    return valueOfBinding(this._contextBinding());
  }

  /**
   * The binding this occurrence reads in the current runtime context, which
   * `_contextValue` reads the value of. A caller that needs both the value
   * and the binding calls this once, so the
   * scope chain is walked once.
   */
  private _contextBinding(): BoxedDefinition | undefined {
    const def = this._def;
    if (def !== undefined && !readsActivation(def))
      return this._homeBinding(def);
    // A parameter, a binder variable or a local of a block reads its own
    // definition. Its value is held by the activation of its scope found on
    // the links from the activation of the evaluation in progress.
    if (def !== undefined && 'value' in def && isActivatedDefinition(def.value))
      return def;
    return bindingInContext(
      this.engine,
      this._id,
      def !== undefined && 'value' in def ? def.value : undefined
    );
  }

  /**
   * The debug check of dead bindings (`ce._debugBindings`) at a resolution
   * site: throw if this read uses a binding of a discarded scope
   * (`assertLiveRead`, `binders.ts`).
   */
  private _assertLiveRead(def: BoxedValueDefinition): void {
    assertLiveRead(this.engine, def, this._id);
  }

  get value(): Expression | undefined {
    // If the definition is an operator definition, return a special value
    // @todo:  not clear this is something useful... Could return a hash of the operator, and keep a map of hash to their definitions...
    if (isOperatorDef(this._def))
      return this.engine._fn('Operator', [this.engine.string(this._id)]);

    // A free name reads the value of the definition that its name resolves
    // to in the current context (`binding-unit.ts`).
    if (this._isFreeName) return this._resolvedFreeSymbol()?.value;

    return this._value;
  }

  set value(
    value:
      | boolean
      | string
      | BigNum
      | number[]
      | OneOf<
          [
            { re: number; im: number },
            { num: number; denom: number },
            Expression,
          ]
        >
      | number
      | _BoxedExpression
      | undefined
  ) {
    // A free name: a host write that declares the name in its home scope
    // when it has no definition (`_hostWrite()`). A wildcard (`_x`) is
    // written the same way.
    if (this._isFreeName) {
      this._hostWrite((target) => {
        target.value = value;
      });
      return;
    }
    if (!this._def)
      throw new Error(`Cannot set value of non-canonical ${this._id}`);
    // Refuse a write to a sealed binding before the assumptions are cleared.
    assertWritableImport(this._id, this._def);
    // The scope whose chain gave the definition, not the current scope: a
    // symbol boxed in an importing scope writes through its view from any
    // scope.
    assertNotImportView(
      this._id,
      this._defHome ?? this.engine.context.lexicalScope
    );
    assertWriteContained(
      this.engine,
      this._id,
      this._defHome ?? this.engine.context.lexicalScope
    );

    //
    // Clear assumptions about this symbol
    //
    // OUTSIDE the fact-blind bracket below, and first: this is a deliberate
    // state mutation (a write to a symbol RETRACTS what was assumed about it),
    // and a fact mutation made from inside the bracket throws.
    // forget(name) also clears the value in this scope. A rejected
    // replacement must leave that binding intact.
    const local = this.engine.context.lexicalScope.bindings.get(this._id);
    const previous = isValueDef(local) ? local.value.storedValue : undefined;
    this.engine.forget(this._id);

    // The derive-and-write phase runs with the assumptions hidden: what it
    // installs — a value, and through it a definition's type or signature — is
    // a contract that must stay true after the next `forget()`
    // (`docs/plans/2026-08-29-assumptions-as-facts-type.md` §2.4).
    try {
      this.engine._withoutFacts(() => this._writeValue(value));
    } catch (error) {
      if (
        previous !== undefined &&
        isValueDef(local) &&
        local.value.storedValue === undefined
      )
        local.value.value = previous;
      throw error;
    }
  }

  private _writeValue(
    value:
      | boolean
      | string
      | BigNum
      | number[]
      | OneOf<
          [
            { re: number; im: number },
            { num: number; denom: number },
            Expression,
          ]
        >
      | number
      | _BoxedExpression
      | undefined
  ): void {
    const ce = this.engine;
    // Non-null: the setter above refuses a non-canonical symbol before it
    // opens the bracket.
    const symbolDef = this._def!;

    //
    // Determine the new value
    //
    let v: Expression | undefined;
    if (typeof value === 'boolean') value = value ? ce.True : ce.False;
    if (typeof value === 'string') value = ce.string(value);
    if (typeof value === 'object' && value !== null) {
      // An already-boxed expression must be recognized BEFORE the
      // `{re, im}` sniff below: every Expression has `re`/`im`
      // getters, so the sniff used to convert a boxed non-numeric value
      // (a lambda, a symbol, a list) into a complex number whose parts
      // are NaN. `ce.expr()` below passes a boxed value through
      // unchanged.
      if (value instanceof _BoxedExpression) {
        // Handled by `ce.expr()` below.
      } else if (
        Array.isArray(value) &&
        value.every((x) => typeof x === 'number')
      )
        value = ce._fn(
          'List',
          value.map((x) => ce.expr(x))
        );
      else if (Array.isArray(value)) {
        // A MathJSON function expression such as `["Function", body, "x"]`
        // (an array of numbers is the List convenience above): boxed by
        // `ce.expr()` below.
      } else if ('re' in value && 'im' in value)
        // `ce.number()` keeps a `BigDecimal` part (`ce.complex()` would
        // round it to a double) and makes integer parts exact
        value = ce.number({ re: value.re ?? 0, im: value.im ?? 0 });
      else if ('num' in value && 'denom' in value)
        value = ce.number([value.num!, value.denom!]);
      // Any other object is a MathJSON object form (`{fn: …}`, `{num: …}`,
      // `{sym: …}`, `{str: …}`) handled by `ce.expr()` below. Note the two
      // deliberate consequences: `{num: 1}` WITHOUT `denom` is the MathJSON
      // number-object form and boxes to the plain number 1 (only the
      // `{num, denom}` pair is the rational shorthand), and an object
      // matching no MathJSON shape becomes an `unexpected-mathjson` error
      // EXPRESSION rather than a synchronous throw — `ce.expr()`'s
      // untrusted-input contract, which this setter now follows.
    }

    if (value !== undefined) {
      const boxedValue = ce.expr(value as Expression);
      v = boxedValue.evaluate();
    }

    //
    // Assign the value to the corresponding definition
    //
    // The constant guard runs BEFORE the function branch: both branches
    // replace the definition, and the setter's documented contract is that
    // writing a constant throws — for a lambda value as much as for `0`.
    if (isValueDef(symbolDef) && symbolDef.value.isConstant)
      throw new Error(
        `The value of the constant \`${this._id}\` cannot be changed`
      );

    if (v?.type.matches('function')) {
      // New operator definitions always completely replace an existing one.
      // This is assignment-shaped full replacement (design rule D6), so the
      // clause-provenance side channels keyed on the outer record must be
      // dropped first — a surviving origin stamp would read a later clause
      // as redefining a clause this replacement threw away.
      clearClauseProvenance(symbolDef);
      // Route the swap through `updateDef` so the operator half is a real
      // `_BoxedOperatorDefinition` — provenance carried over, rollback
      // journaling, provisional-dependent repair — rather than a raw object
      // literal missing the class entirely (which left the definition
      // without `_update`, effects derivation, or a `redefine` event).
      // No explicit `signature`: like `assignValueAsOperatorDef`'s untyped
      // branch (`engine-declarations.ts`), the signature is inferred from
      // the body (`inferredSignature = true`), so a later `ce.assign` can
      // full-replace it and no body-inferred effects specifier is promoted
      // to an author-declared contract.
      const callableBefore = defIsCallableShaped(symbolDef);
      updateDef(ce, this._id, symbolDef, {
        evaluate: v, // Evaluate as a lambda
      });
      // No value-setter write happens on this branch, so the `redefine`
      // event is the sole advance (semantic + world axes) — same discipline
      // as the `ce.assign` operator-install route in
      // `engine-declarations.ts`.
      ce._noteStateEvent({
        kind: 'redefine',
        callableBefore,
        callableAfter: true,
      });
      return;
    }

    // A value for a value definition that the current scope resolves for
    // this name goes through `ce.assign()`, so that the setter applies the
    // same type rules: a value that does not fit a declared type is refused,
    // and an inferred type is refined or widened to hold the value. A write
    // only to the value left the type unchanged: `n.value = 5` kept `n`
    // typed `unknown`, and a symbol typed `integer` could hold `"hi"`.
    // The assignment runs in the scope that holds this definition: when a
    // nested scope shadows the name, an assignment in the current scope
    // would write the other binding.
    if (v !== undefined && isValueDef(symbolDef)) {
      let scope: Scope | null = ce.context.lexicalScope;
      while (scope && scope.bindings.get(this._id) !== symbolDef)
        scope = scope.parent;
      if (scope) {
        ce._inScope(scope, () => ce.assign(this._id, v));
        return;
      }
    }

    ce._setSymbolValue(this._id, v);
  }

  /**
   * The type of the symbol.
   *
   * Note that the type of the value of the symbol may be more specific.'
   * For example, a symbol could have a type of 'number' but the value
   * could be 'integer'.
   *
   * If the symbol is not canonical (not bound to a definition), the type is
   * 'unknown'
   */
  get type(): BoxedType {
    // An occurrence in an arm of a type test of the symbol
    // (`type-test-narrowing.ts`).
    if (this._narrowedType !== undefined) return this._narrowedType;
    const unitType = this._unitType();
    if (unitType !== undefined) return unitType;
    const def = this._def;
    // The definition's own type, faithfully — Design E retired the R-D5
    // display projection with the `callback<S>` constructor: an honest arrow
    // slot displays as itself
    // (`docs/TYPE-SYSTEM.md`).
    if (isValueDef(def)) return def.value.type;
    if (isOperatorDef(def)) return def.operator.signature;
    return BoxedType.unknown;
  }

  set type(t: Type | TypeString | BoxedType) {
    // A free name: see the `value` setter. The type of a wildcard (`_x`)
    // cannot be changed, as for a wildcard that has a definition.
    if (this._isFreeName) {
      if (this._id[0] === '_')
        throw new Error(
          `The type of the wildcard \`${this._id}\` cannot be changed`
        );
      this._hostWrite((target) => {
        target.type = t;
      });
      return;
    }
    if (!this._def)
      throw new Error(
        `Cannot set type of non-canonical symbol \`${this._id}\``
      );
    // Refuse a retype of a sealed binding before any state changes below.
    assertWritableImport(this._id, this._def, 'definition');

    if (this._id[0] === '_')
      throw new Error(
        `The type of the wildcard \`${this._id}\` cannot be changed`
      );

    const newType = this.engine.type(t).type;

    // Refuse a type whose parameter defaults are misplaced or do not fit
    // before any state changes below (the kind gates, the assumptions), so
    // that a refused type leaves that state as it was. These checks box no
    // symbol; the defaults are boxed when the type is written
    // (`_writeType()`).
    checkParameterDefaultsUnboxed(
      this.engine,
      newType === 'function' || isSignatureType(newType)
        ? `Operator Definition \`${this._id}\``
        : `Symbol \`${this._id}\``,
      newType
    );

    // A type that can hold a value of a value kind (`r.type = 'residue'`,
    // a function type that returns `gf8`) lets an expression of the engine
    // hold such a value: the engine opens the gates of the kind type that
    // enable the recognition of its values, as a declaration does
    // (`engine-declarations.ts`, `residue-class.ts`).
    noteKindTypeDeclaration(this.engine, newType);

    // Clear assumptions about this symbol.
    //
    // OUTSIDE the fact-blind bracket below, and first, for the same reason as
    // in the value setter: retracting what was assumed is a deliberate state
    // mutation, and a fact mutation made from inside the bracket throws.
    this.engine.forget(this._id);

    // The derive-and-write phase runs with the assumptions hidden: the type
    // this setter installs is a contract, and the branch decisions it makes
    // read the incumbent type, which must be the DECLARED one.
    this.engine._withoutFacts(() => this._writeType(t));
  }

  private _writeType(t: Type | TypeString | BoxedType): void {
    // Non-null: the setter above refuses a non-canonical symbol and a
    // wildcard before it opens the bracket.
    const symbolDef = this._def!;

    if (typeof t === 'string') t = parseType(t);
    else if (t instanceof BoxedType) t = t.type;

    if (t === 'function' || isSignatureType(t)) {
      if (isOperatorDef(symbolDef)) {
        // We are changing the signature of a function.
        // State event: an in-place signature write with no legacy bump — a
        // bare route like §2c's, callable on both sides.
        this.engine._noteStateEvent({
          kind: 'type-write',
          callableBefore: true,
          callableAfter: true,
        });
        // The signature accessor stores what it is given as-is, so the raw
        // `Type` node has to be wrapped first: a bare node left in the
        // `signature` slot has no `matches`, `toString` or `type` member, so
        // every later read of the symbol's type fails on it (the symbol-type
        // branch below wraps for the same reason).
        const signature = this.engine.type(t);
        // Check and box the default values of the parameters of the new
        // signature before it is installed.
        installParameterDefaults(
          this.engine,
          symbolDef.operator,
          `Operator Definition \`${this._id}\``,
          signature.type
        );
        symbolDef.operator._setSignature(() => signature);
        // An explicit retype replaces the declaration, so a signature
        // skeleton kept from an earlier declaration must not refine it.
        symbolDef.operator._signatureSkeleton = undefined;
      } else {
        // We are changing a symbol to a function. A constant keeps its type:
        // the symbol-type branch below refuses it through the value
        // definition's own type writer, and this branch goes through
        // `updateDef`, which does not read the constant flag, so the refusal
        // is written here. Without it, `ce.symbol('k').type = '(integer) ->
        // integer'` replaced the constant `k` with a function, and a later
        // `Assign` to `k` was accepted.
        if (symbolDef.value.isConstant)
          throw new Error(
            `The type of the constant \`${this._id}\` cannot be changed`
          );
        // only legacy advance is `updateDef`'s internal G, emitted there as
        // `binding-repair`), so the event must carry a zero parity mask —
        // the callable axis selects `type-write{either side}` identically.
        const callableBefore = defIsCallableShaped(symbolDef);
        updateDef(this.engine, this._id, symbolDef, { signature: t });
        this.engine._noteStateEvent({
          kind: 'type-write',
          callableBefore,
          callableAfter: true,
        });
      }
    } else {
      if (isOperatorDef(symbolDef)) {
        // We are changing a function to a symbol — callability LEAVES the
        // binding (§2b). Zero-mask `type-write` for the same parity reason
        // as the symbol→function branch above.
        updateDef(this.engine, this._id, symbolDef, { type: t });
        this.engine._noteStateEvent({
          kind: 'type-write',
          callableBefore: true,
          callableAfter: containsSignatureArm(t as Type),
        });
      } else {
        // We are changing the type of a symbol — the bare route of §2c.
        // An explicit type is a declaration: check and box the default
        // values of its parameters before anything is written. A default in
        // a position where no definition uses it is refused.
        installParameterDefaults(
          this.engine,
          symbolDef.value,
          `Symbol \`${this._id}\``,
          t as Type
        );
        const before = containsSignatureArm(symbolDef.value.type?.type);
        this.engine._noteStateEvent({
          kind: 'type-write',
          callableBefore: before,
          callableAfter: containsSignatureArm(t as Type),
        });
        // `_setType()`, not the public setter: the event above reports this
        // write, and the public setter would report a second one.
        const type = this.engine.type(t);
        symbolDef.value._setType(() => type);
        // An explicit retype through this public setter is a DECLARATION,
        // not a guess: clear the inferred marker so nothing downstream
        // (the widening of an inferred type by an assignment) treats the
        // caller's stated type as revisable.
        symbolDef.value.inferredType = false;
      }
    }
  }

  has(x: MathJsonSymbol | MathJsonSymbol[]): boolean {
    if (typeof x === 'string') return this._id === x;
    return x.includes(this._id);
  }

  match(
    pattern: string | ExpressionInput,
    options?: PatternMatchOptions
  ): BoxedSubstitution | null {
    // An operation runs in an operation environment of its own (rule 8 of
    // `docs/plans/2026-11-09-binding-units-slice-1-spec.md`, see
    // `ce._opensOperation()`).
    if (this.engine._opensOperation(false))
      return this.engine._withOperation(operationInput(this, pattern), () =>
        this.match(pattern, options)
      );
    return match(this, pattern, options);
  }

  /** The shape of the tensor (dimensions), derived from the type */
  get shape(): number[] {
    const t = this.type.type;
    if (typeof t === 'object' && t.kind === 'list' && t.dimensions)
      return t.dimensions;
    return [];
  }

  /** The rank of the tensor (number of dimensions), derived from the type */
  get rank(): number {
    return this.shape.length;
  }

  // The scalar predicates below all delegate to the symbol's value, and a
  // value that leads (indirectly) back to this symbol would recurse forever.
  // The delegation is therefore wrapped in a cycle guard — EXCEPT when the
  // value is a number literal, a leaf that cannot refer to anything: that
  // keeps the hot `x := 5` case free of any bookkeeping (see
  // `cycle-guard.ts`).

  // The sign of the value of the symbol
  //
  // Membership facts follow the resolved definition. The sign query also
  // consults inequalities recorded under the symbol's name.
  get sgn(): Sign | undefined {
    // First check if there's an assigned value
    const value = this.value;
    if (value !== undefined) {
      if (isNumber(value)) return value.sgn;
      const def = this._cycleKey();
      const guard = enterCycleQuery(def, CycleQuery.Sgn);
      if (guard === CYCLE_DETECTED) return undefined;
      try {
        return value.sgn;
      } finally {
        exitCycleQuery(def, guard);
      }
    }

    // Otherwise, combine the sign that the assumptions about this symbol
    // give with the sign of its type, below: with `p: integer<1..>` and
    // `assume(p ≥ 0)`, the assumption gives only `non-negative`, and the
    // type gives `positive`. Before, an assumption hid the sign of the type.
    // The assumptions are found by name, so they are read only when they
    // are about the definition of this occurrence: the index `k` of a sum is
    // not the `k` of `assume(k > 0)`.
    const assumed = factsAreAbout(this)
      ? getSignFromAssumptions(this.engine, this.symbol)
      : undefined;

    // A RANGED declaration carries a sign: a symbol declared
    // `integer<1..>` is positive, `real<0..>` non-negative, `real<..0>`
    // non-positive, and `real<0..> & !0` (the intersection spelling of
    // "positive") combines the bound with the zero exclusion. Before this
    // read existed, a range-typed declaration answered `sgn: undefined`, so
    // `Sqrt(q)` with `q: integer<1..>` typed `complex` and
    // `Factorial(q)` typed `real` — the declaration's sign never
    // reached the sign channel (measured 2026-08-22; see the ROADMAP entry
    // "Ranged types should carry sign (and a literal's value) through type
    // derivation").
    return meetSigns(assumed, signOfType(typeWithFacts(this).type));
  }

  get isOdd(): boolean | undefined {
    const value = this.value;
    if (value === undefined) return undefined;
    if (isNumber(value)) return value.isOdd;
    const def = this._cycleKey();
    const guard = enterCycleQuery(def, CycleQuery.IsOdd);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      return value.isOdd;
    } finally {
      exitCycleQuery(def, guard);
    }
  }

  get isEven(): boolean | undefined {
    const value = this.value;
    if (value === undefined) return undefined;
    if (isNumber(value)) return value.isEven;
    const def = this._cycleKey();
    const guard = enterCycleQuery(def, CycleQuery.IsEven);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      return value.isEven;
    } finally {
      exitCycleQuery(def, guard);
    }
  }

  get isFinite(): boolean | undefined {
    const fromValue = this._valueIsFinite();
    if (fromValue !== undefined) return fromValue;
    // Type fallback (docs/fungrim/FUNGRIM-PLAN-3-ASSUMPTIONS.md §5.1e): a
    // `complex` refinement — e.g. from `assume(|q| < 1)` — entails
    // finiteness even without a value, `complex` being the widest FINITE
    // numeric type. Symmetrically, an infinite or NaN
    // type entails non-finiteness (see `get isInfinity`).
    const t = typeWithFacts(this);
    if (!t.isUnknown) {
      return t.facts.finite;
    }
    return undefined;
  }

  private _valueIsFinite(): boolean | undefined {
    const value = this.value;
    if (value === undefined) return undefined;
    if (isNumber(value)) return value.isFinite;
    const def = this._cycleKey();
    const guard = enterCycleQuery(def, CycleQuery.IsFinite);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      return value.isFinite;
    } finally {
      exitCycleQuery(def, guard);
    }
  }

  get isInfinity(): boolean | undefined {
    const fromValue = this._valueIsInfinity();
    if (fromValue !== undefined) return fromValue;
    // Type fallback, mirroring `BoxedFunction.isInfinity`: the static type can
    // prove non-finiteness where no value is available — e.g. a symbol
    // declared `infinity` or `+oo | -oo`.
    const t = typeWithFacts(this);
    if (!t.isUnknown) {
      // `infinity` is any value of infinite magnitude, which is exactly what
      // `isInfinity` asks; it covers the signed pair `+oo | -oo`
      // (`+oo`, `-oo`) and the unsigned `~oo` alike. A declared type that has
      // no value in common with `infinity` answers `false`: that is `nan` (a
      // NaN VALUE answers `false` here, so a `nan`-typed symbol does too),
      // and, now that the bare name `real` denotes the FINITE reals, every
      // finite numeric tier as well — a `real`-declared symbol is not an
      // infinity.
      return t.facts.infinityMembership;
    }
    return undefined;
  }

  private _valueIsInfinity(): boolean | undefined {
    const value = this.value;
    if (value === undefined) return undefined;
    if (isNumber(value)) return value.isInfinity;
    const def = this._cycleKey();
    const guard = enterCycleQuery(def, CycleQuery.IsInfinity);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      return value.isInfinity;
    } finally {
      exitCycleQuery(def, guard);
    }
  }

  get isNaN(): boolean | undefined {
    const fromValue = this._valueIsNaN();
    if (fromValue !== undefined) return fromValue;
    // Type fallback, as for `isFinite` and `isInfinity`: `nan` is the type of
    // the NaN singleton, and `infinity` (the infinite-magnitude values) is
    // disjoint from it, so both answers are decided by the declaration alone.
    const t = typeWithFacts(this);
    if (!t.isUnknown) {
      if (t.matches('nan')) return true;
      if (t.matches('infinity')) return false;
    }
    return undefined;
  }

  private _valueIsNaN(): boolean | undefined {
    const value = this.value;
    if (value === undefined) return undefined;
    if (isNumber(value)) return value.isNaN;
    const def = this._cycleKey();
    const guard = enterCycleQuery(def, CycleQuery.IsNaN);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      return value.isNaN;
    } finally {
      exitCycleQuery(def, guard);
    }
  }

  // x > 0
  get isPositive(): boolean | undefined {
    return positiveSign(this.sgn);
  }

  get isNonPositive(): boolean | undefined {
    return nonPositiveSign(this.sgn);
  }

  get isNegative(): boolean | undefined {
    return negativeSign(this.sgn);
  }

  get isNonNegative(): boolean | undefined {
    return nonNegativeSign(this.sgn);
  }

  get isNumber(): boolean | undefined {
    const t = typeWithFacts(this);
    if (t.isUnknown) return undefined;
    // Three-valued, like `isInteger` below: a symbol declared `number |
    // string` or `any` may hold a number, so it is undecided, not `false`.
    return t.facts.numberMembership;
  }

  // Three-valued discipline (D3), the same rule as `BoxedFunction`
  // (`staticMembership`): entailed → `true`; provably disjoint → `false`;
  // overlap → `undefined`. A symbol declared `complex` is undecided, not a
  // non-integer: `complex` contains the integers in this lattice, and a
  // `false` means "certainly not". `isExtendedReal` below reads a declared
  // `complex` the same way.
  get isInteger(): boolean | undefined {
    const t = typeWithFacts(this);
    if (t.isUnknown) return undefined;
    return staticMembership(t.type, 'integer');
  }

  get isRational(): boolean | undefined {
    const t = typeWithFacts(this);
    if (t.isUnknown) return undefined;
    return staticMembership(t.type, 'rational');
  }

  get isExtendedReal(): boolean | undefined {
    const t = typeWithFacts(this);
    if (t.isUnknown) return undefined;
    // `+oo | -oo` is admitted explicitly: the bare name `real` denotes
    // the FINITE reals, and this predicate means "on the EXTENDED real line",
    // so a symbol declared to be a signed infinity answers `true` — the
    // meaning the sign-aware folds (`1/±∞ = 0`) consume. `+oo | -oo`
    // is the signed pair `+∞ | -∞`, so the unsigned `~∞` is excluded: its own
    // singleton type shares no value with either disjunct and is refuted
    // further down. A symbol declared the TIER `infinity` stays undecided —
    // that tier admits `+∞` (an extended real) and `~∞` (not one) alike.
    //
    // The test is against the WHOLE extended real line, not against each
    // disjunct in turn: a symbol declared the union `real | +oo | -oo`
    // is below neither `real` nor `+oo | -oo` alone, so a member-wise
    // test left a value that is always an extended real undecided.
    if (isSubtype(t.type, EXTENDED_REAL_TYPE)) return true;

    // The type cannot prove real-ness. A stored `NotElement(x, RealNumbers)`
    // fact — e.g. derived from `assume(Im(x) > 0)` — refutes it
    // (docs/fungrim/FUNGRIM-PLAN-3-ASSUMPTIONS.md §5.1e): types cannot express negation.
    if (hasAssumptions(this.engine) && factsAreAbout(this)) {
      const facts = getFactIndex(this.engine).membership.get(this._id);
      if (facts?.notIn.some((s) => isSymbol(s, 'RealNumbers'))) return false;
    }

    // Otherwise the same three-valued rule as `isInteger` and `isRational`
    // (`staticMembership`): a type that shares no value with the extended
    // real line — `nan`, `~oo`, `imaginary`, a string, a list — refutes the
    // predicate; a type that merely overlaps it (`number`, bare `complex`,
    // `number | string`) leaves it undecided. A declared `complex` is not a
    // proof of a non-real value: `complex` contains the reals.
    return staticMembership(t.type, EXTENDED_REAL_TYPE);
  }

  get re(): number {
    const value = this.value;
    if (value === undefined) return NaN;
    if (isNumber(value)) return value.re;
    const def = this._cycleKey();
    const guard = enterCycleQuery(def, CycleQuery.Re);
    if (guard === CYCLE_DETECTED) return NaN;
    try {
      return value.re;
    } finally {
      exitCycleQuery(def, guard);
    }
  }

  get im(): number {
    const value = this.value;
    if (value === undefined) return NaN;
    if (isNumber(value)) return value.im;
    const def = this._cycleKey();
    const guard = enterCycleQuery(def, CycleQuery.Im);
    if (guard === CYCLE_DETECTED) return NaN;
    try {
      return value.im;
    } finally {
      exitCycleQuery(def, guard);
    }
  }

  get bignumRe(): BigNum | undefined {
    const value = this.value;
    if (value === undefined) return undefined;
    if (isNumber(value)) return value.bignumRe;
    const def = this._cycleKey();
    const guard = enterCycleQuery(def, CycleQuery.BignumRe);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      return value.bignumRe;
    } finally {
      exitCycleQuery(def, guard);
    }
  }

  get bignumIm(): BigNum | undefined {
    const value = this.value;
    if (value === undefined) return undefined;
    if (isNumber(value)) return value.bignumIm;
    const def = this._cycleKey();
    const guard = enterCycleQuery(def, CycleQuery.BignumIm);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      return value.bignumIm;
    } finally {
      exitCycleQuery(def, guard);
    }
  }

  simplify(options?: Partial<SimplifyOptions>): Expression {
    // An operation runs in an operation environment of its own (rule 8 of
    // `docs/plans/2026-11-09-binding-units-slice-1-spec.md`, see
    // `ce._opensOperation()`).
    if (this.engine._opensOperation(false))
      return this.engine._withOperation(this, () => this.simplify(options));
    return simplifyValueBlind(this, options).at(-1)?.value ?? this;
  }

  explain(operation?: ExplainOperation, options?: ExplainOptions): Explanation {
    return explainExpression(this, operation, options);
  }

  private _uninitializedRead(): Expression | undefined {
    const def = this.valueDefinition;
    if (!def?._requiresInitialization) return undefined;
    // A value shield (`HoldValues`) hides the value: the read is a symbol.
    if (valueIsHidden(def)) return undefined;
    const binding = this._contextBinding();
    if (
      !binding ||
      !('value' in binding) ||
      binding.value !== def ||
      binding.value.storedValue !== undefined
    )
      return undefined;
    return this.engine.error(['read-before-initialization', this._id]);
  }

  evaluate(options?: Partial<EvaluateOptions>): Expression {
    // An operation runs in an operation environment of its own (rule 8 of
    // `docs/plans/2026-11-09-binding-units-slice-1-spec.md`, see
    // `ce._opensOperation()`).
    if (this.engine._opensOperation(true))
      return this.engine._withOperation(this, () => this.evaluate(options));
    // A free name evaluates through the definition that its name resolves to
    // in the current context, and stays symbolic with none
    // (`binding-unit.ts`).
    if (this._isFreeName) {
      const resolved = this._resolvedFreeSymbol();
      if (resolved === undefined) return this;
      return this._orFreeName(resolved, resolved.evaluate(options));
    }
    const canonical = this._canonicalToEvaluate();
    if (canonical) return canonical.evaluate(options);

    const def = this.valueDefinition;
    if (!def) return this._asFunctionValue();
    const uninitialized = this._uninitializedRead();
    if (uninitialized) return uninitialized;
    // Debug invariant (§3 of the binder-mechanism design): a resolution site,
    // not the `valueDefinition` getter, which must stay a plain field read.
    if (this.engine._debugBindings) this._assertLiveRead(def);
    const hold = def.holdUntil;

    if (def.isConstant) {
      // The value of a constant is remembered as that of a variable is: a
      // `const` that holds a lazy collection gives one instance at each read,
      // and the elements that a read computed are kept by that instance.
      const value = def.value;
      if (value === undefined) return this;
      if (options?.numericApproximation) {
        if (hold === 'never' || hold === 'evaluate' || hold === 'N')
          return this._testedRead(
            value,
            this._dereferenceMemoized(value, { numericApproximation: true }),
            () => this._dereferenceMemoized(value)
          );
      } else if (hold === 'never' || hold === 'evaluate')
        return this._testedRead(
          value,
          this._dereferenceMemoized(value, options)
        );
    } else {
      if (
        hold === 'never' ||
        hold === 'evaluate' ||
        (hold === 'N' && options?.numericApproximation)
      ) {
        const binding = this._contextBinding();
        const expr = valueOfBinding(binding);
        if (expr === undefined) return this;
        // The exact evaluation, which a numeric read tests (`_testedRead()`).
        const exact = options?.numericApproximation
          ? { ...options, numericApproximation: false }
          : undefined;
        if (expr.operator === 'Unevaluated')
          return this._testedRead(
            expr,
            expr.evaluate(options) ?? this,
            exact && (() => expr.evaluate(exact) ?? this)
          );
        const prepared =
          isValueDef(binding) && binding.value._fixedInitializationType
            ? evaluatePreparedValue(
                this.engine,
                binding.value,
                expr,
                options,
                (value) => this._dereference(value, options)
              )
            : undefined;
        return this._testedRead(
          expr,
          prepared ?? this._dereferenceMemoized(expr, options),
          exact && (() => this._dereferenceMemoized(expr, exact))
        );
      }
    }
    return this;
  }

  /**
   * `result`, the evaluated value of the stored value `stored` of this
   * symbol, or an `incompatible-type` error when the store admitted `stored`
   * on overlap only and `result` is not a value of the declared type.
   *
   * A store into a symbol with a declared type accepts a value whose type
   * overlaps the declared type, as a call accepts such an argument
   * (`storeAdmission()`, `effects-inference.ts`), and the read tests the
   * evaluated value, as a call tests a bound argument. Example: with `a`
   * declared `real`, `P` declared `tuple<real, real>` and the value
   * `(-sqrt(1 - a^2), a)`, the read of `P` with `a = 5` is the error, since
   * the first component is then imaginary. A stored value that fits the
   * declared type is not tested: the test is one set lookup.
   *
   * A numeric read gives `exact`, which computes the exact evaluated value.
   * The declared type applies to the exact value, and the approximation of
   * a value of that type is the result of the read: with `a: real`,
   * `q: rational`, `q := 1/a` and `a = 3`, `q.N()` is the float
   * `0.333...`, although a float is typed `real` and is not a value of
   * `rational`. So when `result` is refused, the exact value is tested, and
   * `result` is given when the exact value is admitted. The exact value is
   * computed only when `result` is refused. With `k: integer`, `k := a/2`
   * and `a = 5`, the exact value `5/2` is refused too, and the read is the
   * error.
   */
  private _testedRead(
    stored: Expression | undefined,
    result: Expression,
    exact?: () => Expression
  ): Expression {
    const error = this._overlapReadError(stored, result);
    if (error === undefined) return result;
    if (exact === undefined) return error;
    return this._overlapReadError(stored, exact()) ?? result;
  }

  /**
   * The `incompatible-type` error of {@link _testedRead} for the evaluated
   * value `result` of the stored value `stored`, or `undefined` when the
   * read is not tested or `result` is admitted.
   */
  private _overlapReadError(
    stored: Expression | undefined,
    result: Expression
  ): Expression | undefined {
    if (stored === undefined || !isOverlapAdmitted(stored)) return undefined;
    const def = this.valueDefinition;
    if (def === undefined || !isTestedAtRead(def, stored)) return undefined;
    const ce = this.engine;
    const contract =
      def._placeholderSkeleton !== undefined
        ? ce.type(def._placeholderSkeleton)
        : def.type;
    return overlapReadError(ce, result, contract);
  }

  evaluateAsync(options?: Partial<EvaluateOptions>): Promise<Expression> {
    // The final result of an evaluation that this read starts, asked with
    // no `materialization` option, is materialized as in
    // `BoxedFunction.evaluateAsync()` (`materializeFinalResultAsync()`).
    const finalResult =
      options?.materialization === undefined &&
      asyncEvaluationOf(options?._contextStack) === undefined;
    options = this._inAsyncEvaluation(options);
    if (!finalResult)
      return this.engine.withEvaluationContext(options, () =>
        this._evaluateAsyncValue(options)
      );
    // The registry and the precision window of the evaluation are read now,
    // and the evaluation stays pending until the result is materialized, as
    // in `BoxedFunction.evaluateAsync()`.
    const ce = this.engine;
    const evaluation = asyncEvaluationOf(options._contextStack)!;
    const carried: Partial<EvaluateOptions> = {
      ...options,
      _effects: options._effects ?? ce._evaluationEffects ?? ce.effects,
      _precisionWindow: options._precisionWindow ?? capturedPrecisionWindow(ce),
    };
    ce._inFlightAsyncEvaluations += 1;
    evaluation.pending += 1;
    const done = () => {
      ce._inFlightAsyncEvaluations -= 1;
      evaluation.pending -= 1;
      releaseKeptEagerSourceValues(ce);
      if (evaluation.pending === 0)
        releaseHostEagerSourceValues(ce, evaluation.epoch);
    };
    let result: Promise<Expression>;
    try {
      result = ce.withEvaluationContext(options, () =>
        this._evaluateAsyncValue(options)
      );
    } catch (error) {
      done();
      throw error;
    }
    return result
      .then((value) => materializeFinalResultAsync(value, carried))
      .finally(done);
  }

  /** The asynchronous numeric read used by N, which has the same hold
   * semantics as this symbol's N() method rather than evaluate(). */
  _NAsync(options?: Partial<EvaluateOptions>): Promise<Expression> {
    const numeric = {
      ...this._inAsyncEvaluation(options),
      numericApproximation: true,
    };
    return this.engine.withEvaluationContext(numeric, () =>
      this._evaluateAsyncValue(numeric, true)
    );
  }

  /**
   * `options` with the context stack of the asynchronous evaluation that
   * this read is part of. When `options` carry the stack of no asynchronous
   * evaluation (a call of the host, or of a handler that gives no options),
   * the read starts one (`beginAsyncEvaluation`, `evaluation-epoch.ts`), so
   * that the value it evaluates is a part of it. Without this, the value of
   * the symbol received a copy of the engine's stack from the read, and its
   * evaluation was taken as nested: a `Block` that a symbol holds was not a
   * program on the asynchronous route, where it is one on the synchronous
   * route.
   */
  private _inAsyncEvaluation(
    options: Partial<EvaluateOptions> | undefined
  ): Partial<EvaluateOptions> {
    if (
      options !== undefined &&
      asyncEvaluationOf(options._contextStack) !== undefined
    )
      return options;
    const { stack, evaluation } = beginAsyncEvaluation(
      this.engine,
      options?._contextStack
    );
    // The evaluation is an operation
    // (rule 8 of `docs/plans/2026-11-09-binding-units-slice-1-spec.md`), as
    // in `BoxedFunction.evaluateAsync()`.
    this.engine._captureAsyncOperation(evaluation, this);
    return { ...options, _contextStack: stack };
  }

  private async _evaluateAsyncValue(
    options?: Partial<EvaluateOptions>,
    numericRead = false
  ): Promise<Expression> {
    // A free name: see `evaluate()`.
    if (this._isFreeName) {
      const resolved = this._resolvedFreeSymbol();
      if (resolved === undefined) return this;
      return this._orFreeName(
        resolved,
        await resolved._evaluateAsyncValue(options, numericRead)
      );
    }
    const canonical = this._canonicalToEvaluate();
    if (canonical) return canonical.evaluateAsync(options);
    const def = this.valueDefinition;
    if (!def) return this._asFunctionValue();
    const uninitialized = this._uninitializedRead();
    if (uninitialized) return uninitialized;
    if (this.engine._debugBindings) this._assertLiveRead(def);
    const numeric = options?.numericApproximation === true;
    if (
      !numericRead &&
      def.holdUntil !== 'never' &&
      def.holdUntil !== 'evaluate' &&
      !(numeric && def.holdUntil === 'N')
    )
      return this;
    // The binding the read finds. A numeric read follows `_value`, which
    // reads no binding for a self-referential value.
    const binding =
      def.isConstant || (numericRead && def.isSelfReferential)
        ? undefined
        : this._contextBinding();
    const value = def.isConstant
      ? def.value
      : numericRead
        ? this._guardedValueOf(binding)
        : valueOfBinding(binding);
    if (value === undefined) return this;
    if (isNumber(value))
      return numeric
        ? this._testedRead(value, value.N(), () => value.evaluate())
        : this._testedRead(value, value.evaluate(options));
    if (numericRead && !def.isConstant && value.symbols.includes(this._id))
      return value;

    const stack = options?._contextStack ?? this.engine._evalContextStack;
    let parent: AsyncDereference | undefined;
    for (let i = stack.length - 1; i >= 0; i--) {
      parent = asyncDereferences.get(stack[i]);
      if (parent !== undefined) break;
    }
    const definition = this._def;
    const activation =
      definition === undefined
        ? this
        : this._activationKey(
            definition,
            stack[stack.length - 1]?.lexicalScope
          );
    for (let node = parent; node !== undefined; node = node.parent) {
      if (node.definition !== definition || node.activation !== activation)
        continue;
      // Only the frames inside this cycle abandon their results. A sibling
      // evaluation on another context stack cannot poison this chain.
      for (let inner = parent; inner !== node; inner = inner!.parent)
        inner!.abandoned = true;
      node.cyclic = true;
      return this;
    }
    const node: AsyncDereference = { definition, activation, parent };
    const frame = { ...stack[stack.length - 1] };
    asyncDereferences.set(frame, node);
    const carried = {
      ...options,
      _contextStack: copyContextStack(stack, frame),
    };
    const result = await evaluateInOwnBindingsAsync(
      this.engine,
      value,
      carried
    );
    if (node.cyclic) return parent === undefined ? value : this;
    if (node.abandoned) return this;
    const error = this._overlapReadError(value, result);
    if (error === undefined) return result;
    if (!numeric) return error;
    // A numeric read tests the exact evaluated value, and gives `result`
    // when that value is admitted (see `_testedRead()`).
    const exact = await evaluateInOwnBindingsAsync(this.engine, value, {
      ...carried,
      numericApproximation: false,
    });
    return this._overlapReadError(value, exact) ?? result;
  }

  /**
   * `_dereference`, with the result of evaluating a stored EXPRESSION value
   * remembered across reads.
   *
   * A symbol assigned an unevaluated expression — the document manager of a
   * consumer stores each cell that way, so `h = d(s(u(d(s(u(b))))))` holds
   * that call chain — used to re-run the whole expression on every read: a
   * comprehension `[h[i] for i = 1…n]` evaluated the chain `n` times, and a
   * terrain of 8,192 points paid it 8,192 times. The lazy-collection memo of
   * `BoxedFunction` (`_memoizedLazyCollectionValue`) does not cover this: the
   * value may evaluate to a written-out list, which that memo excludes, and
   * its entry is keyed on the engine's write generation, which every loop
   * index assignment advances, so a read from inside a comprehension never
   * hit it.
   *
   * The entry here is keyed by the stored expression object (a reassignment
   * stores a new one) and validated the way an element memo is: the world
   * epoch and the fact-suppression stamp, the DEPENDENCY snapshot of the
   * expression — every value binding and every user-lambda head it reads,
   * transitively, each with the version it was read at
   * (`snapshotMemoDeps`/`memoDepsStillValid`, `collection-element-memo.ts`)
   * — and the mutable-object fields the evaluation read. A loop index the
   * expression never mentions does not appear in the snapshot, so a
   * comprehension's own index writes leave the entry valid; a write to a name
   * the expression reads, a call frame shadowing one, or a redefinition of a
   * helper it calls invalidates it. An expression whose dependencies cannot
   * be snapshotted (a name with no binding at all) and an IMPURE expression
   * (a `Random` draw must re-draw) take the uncached dereference, and so does
   * a dereference cut short by a cycle, whose result is provisional.
   *
   * Only the two option sets the evaluator uses are cached (a plain
   * `evaluate()`, which `{ numericApproximation: false }` also selects, and
   * `evaluate({ numericApproximation: true })`), as separate entries — and the `N()` read of `_N` as a third, since it computes the
   * value without the cycle bookkeeping of `_dereference`; any other option
   * set goes uncached.
   */
  private _dereferenceMemoized(
    value: Expression,
    options?: Partial<EvaluateOptions>
  ): Expression {
    // An option set whose only key is `numericApproximation` is one of the
    // two cached forms: `true` is the numeric entry, and `false` or
    // `undefined` is the same evaluation as no options (several handlers
    // pass `{ numericApproximation }` through unchanged). The abort signal
    // and the effects registry of an asynchronous evaluation (`signal`,
    // `_effects`) do not select a different form: they do not change the
    // value of a pure expression, and only a pure value is memoized
    // (`_memoizedStoredValue()`). Any other key takes the uncached
    // dereference.
    const numeric = options?.numericApproximation === true;
    if (
      options !== undefined &&
      Object.keys(options).some(
        (k) =>
          k !== 'numericApproximation' && k !== 'signal' && k !== '_effects'
      )
    )
      return this._dereference(value, options);
    return this._memoizedStoredValue(value, numeric ? 1 : 0, () =>
      this._dereference(value, options)
    );
  }

  /** The memo of {@link _dereferenceMemoized}, over any computation of the
   *  stored value `value` — the `evaluate` dereference, or the `N()` read of
   *  `_N`, which computes the value in its own bindings too but without the
   *  cycle bookkeeping of `_dereference`. */
  private _memoizedStoredValue(
    value: Expression,
    route: StoredValueRoute,
    compute: () => Expression
  ): Expression {
    if (!isFunction(value) || value.isPure !== true || cacheOff('storedvalue'))
      return compute();
    // Inside a transient precision window (`_withTransientPrecision`, the
    // raised-precision step of the exact ordering), a computed value carries
    // the raised precision, and the memo below is keyed on the world version,
    // which the window does not advance: storing it would serve a
    // raised-precision value at the working precision after the window.
    if (this.engine._atTransientConfiguration) return compute();
    // A list or a tuple that is written-out data (`_isLiteralData()`: its
    // elements are numbers, strings and such lists, or a store-backed numeric
    // list made by `ce.list`) is not remembered. It is its own value under a
    // plain evaluation; on a numeric route a list of exact numbers gets a new
    // node, but its approximation is one cheap pass over the numbers. The
    // test does not read the elements of a store-backed list, which stay
    // unboxed; the walks below would read them. Any other list or
    // tuple is remembered, because each read of the symbol evaluated each of
    // its elements again: a point `(f(u), g(u))` evaluated `f(u)` and `g(u)`,
    // and the value of `D(PointY(h(u)), u)` for a path `h` of 29 pieces, a
    // list of 29 symbolic elements, took about 40 ms at each read after an
    // assignment to any other symbol. The walks below are of the same order
    // as one evaluation of the elements.
    // A list of other data (`_isValueData()`: it holds booleans, records or
    // tagged values) is not remembered either when it is its own value on
    // this route: the walks below visited every element at each read of a
    // list that a loop appends to (CE-3494). On a numeric route, such a
    // list that holds an exact number is remembered: its approximation
    // evaluates each record.
    if (
      (value.operator === 'List' || value.operator === 'Tuple') &&
      (value._isLiteralData() ||
        value._isValueData(route === 0 ? undefined : NUMERIC_APPROXIMATION))
    )
      return compute();
    const ce = this.engine;
    const memos = STORED_VALUE_MEMOS.get(value);
    const entry = memos?.[route];
    if (
      entry !== undefined &&
      entry.worldVersion === ce._worldVersion &&
      entry.factsHidden === ce._factsHidden() &&
      memoDepsStillValid(value, entry.deps) &&
      objectDepsValid(entry.objectDeps)
    ) {
      // A hit reads nothing, so an enclosing cache-backed computation is
      // handed this entry's (just validated) object dependencies, as the
      // element memo does on a hit.
      mergeObjectDeps(entry.objectDeps);
      if (CACHE_STATS) recordCache('storedValue', 'hit');
      return readCachedNumericTuple(entry.result);
    }
    if (CACHE_STATS)
      recordCache(
        'storedValue',
        entry === undefined ? 'missCold' : 'missDependency'
      );

    const guard = beginStoreGuard();
    const rewritesBefore = ownBindingRewriteCount();
    beginObjectDeps();
    let objectDeps: ObjectDeps | undefined;
    let result: Expression;
    try {
      result = compute();
    } finally {
      objectDeps = endObjectDeps();
    }
    // Settled only (`store-guard.ts`): a dereference a cycle cut short
    // answered a provisional value, which must not be frozen. The same
    // applies to a value computed while a sequence read was stopped (too many
    // terms, or a recursion that is too deep): the declined term is a
    // provisional value too, and a later read, after the lower terms are
    // known, can give the term. A value computed with host code that does
    // not state its purity, or with a host handler that changed state, is
    // not kept either: the host code can read state that the stamps above do
    // not record (`host-handler-changes.ts`).
    if (result === this || !guard.allowsStore()) {
      if (CACHE_STATS) recordCache('storedValue', 'declineCycle');
      return result;
    }
    // The dependency snapshot resolves the value's free names through the
    // AMBIENT chain. An evaluation that re-pointed a name to the value's own
    // binding past an ordinary shadow (`evaluateInOwnBindings`) read a
    // binding the snapshot would not record, so a write to it would never
    // invalidate the entry: such a result is not stored. (An entry stored
    // without a shadow is safe to read under one: the re-resolution then
    // finds the shadow's binding, which is not the recorded one, and misses.)
    // Nor is a value that is impure THROUGH what it reads (`r + 1` over
    // `r = Random()`), a value whose result holds a mutable object (the
    // entry would keep the object alive, and its contents are outside what
    // the stamps validate — the rule every memo of this engine applies), or
    // a value whose dependencies cannot be snapshotted.
    if (
      ownBindingRewriteCount() !== rewritesBefore ||
      !isTransitivelyPure(value) ||
      containsObject(result)
    ) {
      if (CACHE_STATS) recordCache('storedValue', 'declineStore');
      return result;
    }
    // The values of a dictionary are walked for their dependencies
    // (`dictionaryValues`), so that a value that holds a dictionary is
    // remembered: a variable that holds a record is read at each use of one
    // of its fields, and each read evaluated the record again.
    // A lazy collection is remembered also when its function destructures a
    // tuple or has a `match`: the elements are kept by the instance that
    // this evaluation gives, and a new instance computes them again.
    const deps = snapshotMemoDeps(value, {
      dictionaryValues: true,
      rawStatements: value.isLazyCollection,
    });
    if (deps === undefined) {
      if (CACHE_STATS) recordCache('storedValue', 'declineStore');
      return result;
    }
    const fresh: StoredValueMemo = {
      worldVersion: ce._worldVersion,
      factsHidden: ce._factsHidden(),
      deps,
      objectDeps,
      result: route === 0 ? result : cacheNumericTuple(result),
    };
    const slot = memos ?? [undefined, undefined, undefined];
    slot[route] = fresh;
    STORED_VALUE_MEMOS.set(value, slot);
    return result;
  }

  /**
   * `evaluate()` yields a canonical value, so a symbol that is not canonical
   * must evaluate to the same value as its canonical form — exactly as a raw
   * or structural function node does (see
   * `BoxedFunction._canonicalToEvaluate()`). An unbound symbol has no
   * definition to resolve, so evaluating it in place always answers with the
   * symbol itself, even when a value is assigned to that name; canonicalizing
   * binds it in the current scope instead.
   *
   * Unlike a function node, a symbol's `_def` is either a definition or
   * `undefined` (never `null`): `isCanonical` and "has a binding" coincide,
   * so a bound symbol — which is all a structural symbol can be — is always
   * evaluated directly, through the `evaluateInOwnBindings` dereference path.
   *
   * Canonicalization is not guaranteed to produce a canonical expression (an
   * invalid symbol canonicalizes to an error). Requiring `isCanonical` of the
   * result, not merely a different node, is what keeps this from recursing
   * forever.
   *
   * Returns the expression to evaluate in our place, or `undefined` to
   * evaluate this symbol directly.
   */
  private _canonicalToEvaluate(): Expression | undefined {
    if (this._def !== undefined || this._isFreeName) return undefined;
    const canonical = this.canonical;
    return canonical.isCanonical ? canonical : undefined;
  }

  /**
   * Resolve `value` — this symbol's stored value — in the environment its own
   * free symbols denote, rather than returning it verbatim (stale) or
   * re-resolving it by name in the current context (captured). See
   * `evaluateInOwnBindings`.
   *
   * `value` is `undefined` for a declared-but-unassigned symbol, in which case
   * the symbol stays itself.
   *
   * The guard is keyed on this symbol's DEFINITION. A cycle abandons the
   * dereference of the RE-ENTERED definition — not merely the re-entered step,
   * and not the whole chain either — and its stored value is returned only at
   * the TOP of the chain, where a raw residual is the pinned answer; deeper, the
   * symbol stays symbolic so no part of a cycle is substituted into an
   * enclosing expression. Every variant below was measured, and the residuals
   * are pinned in `symbol-value-scoping.test.ts`:
   *
   * | on re-entry | `s = s+1; s` | `a = b+1; b = a+1; a` | `a = p+5; p = q+1; q = p+1; a` |
   * |:--|:--|:--|:--|
   * | resolve one more level | `s + 2` | `b + 5` | — |
   * | return the bare symbol | `s + 1` | `a + 2` | — |
   * | abandon the whole chain | `s + 1` | `b + 1` | `p + 5` — loses a's dereference |
   * | abandon the re-entered def, always returning its value | `s + 1` | `b + 3` | `q + 8` |
   * | **…returning its value only at the top of the chain** | `s + 1` | `b + 1` | `q + 6` |
   *
   * The last row is implemented. Two distinctions only show up beyond the
   * one-hop case: `a` is not itself cyclic, so abandoning ITS dereference (row
   * 3) silently reinstates the staleness this repair removes; and because
   * assignment is EAGER, `b = a + 1` with `a = b + 1` actually stores `b + 2`, so
   * returning a cyclic definition's stored value to an enclosing expression
   * (row 4) substitutes that extra level.
   *
   * Signalled by a module-level flag naming the re-entered definition, NOT by a
   * throw. A thrown sentinel is absorbed by the rule engine's blanket `catch`
   * handlers (`rules.ts` re-throws only `CancellationError` and otherwise treats
   * an exception as "this rule failed"), so a cyclic definition dereferenced
   * during `simplify()` would silently truncate the whole pass. It would also
   * make `Dereference` the one cycle-guard kind that throws, against the
   * invariant stated at the top of `cycle-guard.ts`. Failing closed keeps both
   * properties: the guard already bounds the recursion, so the frames between
   * the re-entry point and the re-entered definition merely compute a result
   * that is then discarded.
   */
  private _dereference(
    value: Expression | undefined,
    options?: Partial<EvaluateOptions>
  ): Expression {
    if (value === undefined) return this;
    const def = this._def;
    if (def === undefined) return value;
    const key = this._activationKey(def);
    const guard = enterCycleQuery(key, CycleQuery.Dereference);
    if (guard === CYCLE_DETECTED) {
      // Name the definition whose dereference must be abandoned, and stay
      // symbolic here so nothing of the cycle is substituted in the meantime.
      _dereferenceCycle = def;
      return this;
    }
    const outermost = _dereferenceDepth === 0;
    _dereferenceDepth += 1;
    try {
      const result = evaluateInOwnBindings(this.engine, value, options);
      // Reached by a cycle: this definition's own dereference is the one to
      // abandon, so return the stored value unresolved. Any other definition's
      // cycle propagates — the caller decides — and `result` is discarded there.
      if (_dereferenceCycle === def) {
        _dereferenceCycle = undefined;
        // The stored value is the pinned residual only when this is the top of
        // the chain (`s = s + 1; s` → `s + 1`). Deeper, returning it would
        // substitute a level of the cycle into the enclosing expression
        // (`a = b + 1; b = a + 1; a` → `b + 3`), so stay symbolic.
        return outermost ? value : this;
      }
      // Another definition's cycle is unwinding past this frame: stay symbolic
      // rather than returning the stored value, which would substitute one more
      // level of the cycle on the way out (`a = b+1; b = a+1; a` → `b + 3`).
      return _dereferenceCycle === undefined ? result : this;
    } finally {
      _dereferenceDepth -= 1;
      exitCycleQuery(key, guard);
      // Safety net: a cycle whose definition never gets its own frame back (its
      // guard was already exited) must not leave the flag set for unrelated
      // later work. The frame that opened the chain clears it.
      if (outermost) _dereferenceCycle = undefined;
    }
  }

  N(): Expression {
    // An operation runs in an operation environment of its own (rule 8 of
    // `docs/plans/2026-11-09-binding-units-slice-1-spec.md`, see
    // `ce._opensOperation()`).
    if (this.engine._opensOperation(true))
      return this.engine._withOperation(this, () => this.N());
    // A free name: see `evaluate()`.
    if (this._isFreeName) {
      const resolved = this._resolvedFreeSymbol();
      if (resolved === undefined) return this;
      return this._orFreeName(resolved, resolved.N());
    }
    const canonical = this._canonicalToEvaluate();
    if (canonical) return canonical.N();

    // An indirect cycle (`a := b`, `b := a`) is invisible to the
    // self-reference guards below: each value mentions only the OTHER symbol.
    // Stay symbolic rather than recursing forever (see `cycle-guard.ts`).
    const binding = this._def;
    if (binding !== undefined) {
      const guard = enterCycleQuery(binding, CycleQuery.N);
      if (guard === CYCLE_DETECTED) return this;
      try {
        return this._N();
      } finally {
        exitCycleQuery(binding, guard);
      }
    }
    return this._N();
  }

  private _N(): Expression {
    const uninitialized = this._uninitializedRead();
    if (uninitialized) return uninitialized;
    const def = this.valueDefinition;
    if (def && this.engine._debugBindings) this._assertLiveRead(def);
    // Note: `holdUntil: 'never'` means "substitute as early as possible" —
    // it never *prevents* numeric evaluation. (A previous version returned
    // `this` for 'never', which made `ImaginaryUnit.N()` a no-op and left
    // products like `0.25 * i` unfolded under N().)
    // For non-constants, resolve the scope-chain value via the guarded
    // `_value` (which returns `undefined` for a self-referential binding);
    // an unbound or self-referential symbol stays symbolic rather than
    // recursing forever.
    if (def && !def.isConstant) {
      // What `_value` reads.
      const binding = def.isSelfReferential
        ? undefined
        : this._contextBinding();
      const contextValue = this._guardedValueOf(binding);
      if (!contextValue) return this;
      // Self-referential CONTEXT binding: a call-frame parameter bound to an
      // argument mentioning the parameter's own name (`a(t + 1)` for
      // `a(t) := …` with `t` unbound in the caller). When symbol values were
      // still resolved by NAME in the current frame, recursing with `.N()`
      // re-resolved the argument's `t` as the parameter forever (Tycho item
      // 46). The value walk now skips a call frame's parameter activation of
      // any other binding (`_contextValue`), so the `t` inside the value
      // reaches the caller's `t` and the recursion ends on its own; this
      // guard stays as the backstop for the by-name fallback that walk keeps
      // for an occurrence whose own binding is no longer reachable. It
      // substitutes the value ONCE, without numericizing
      // through it — mirroring what plain `evaluate()` does for symbol
      // values. The number-literal short-circuit keeps the hot path (loop
      // indices, numeric call arguments) O(1). The scan uses `symbols`, which
      // over-approximates: an occurrence BOUND inside the value (a nested
      // big-op index sharing this name) also suppresses the recursion,
      // degrading to a symbolic result — the same deliberate trade as
      // `isSelfReferentialValue` (boxed-value-definition.ts). `freeVariables`
      // cannot be used here: it resolves bindings against the CURRENT eval
      // context, where this very call-frame binding makes the name look
      // bound, so the guard would never fire.
      if (isNumber(contextValue)) return contextValue.N();
      if (contextValue.symbols.includes(this._id)) return contextValue;
      // The names in a stored expression value mean the bindings they had
      // where the value was written, not a binding of the same name that
      // shadows it where the symbol is read: with `a := x + 1`, `x := 100`,
      // `a.N()` inside a block that declares its own `x := 7` is `101`, not
      // `8`. This is what `evaluate({ numericApproximation: true })` and the
      // asynchronous numeric read (`_NAsync`) compute, so the three agree
      // and `a + 5` under a numeric request reads `a` as `a` alone does.
      return this._testedRead(
        contextValue,
        this._memoizedStoredValue(contextValue, 2, () =>
          evaluateInOwnBindings(this.engine, contextValue, {
            numericApproximation: true,
          })
        ),
        () => evaluateInOwnBindings(this.engine, contextValue)
      );
    }
    const value = def?.value;
    return value === undefined
      ? this
      : this._testedRead(value, value.N(), () => value.evaluate());
  }

  replace(
    rules: Rule | (Rule | BoxedRule)[] | BoxedRuleSet,
    options?: Partial<ReplaceOptions>
  ): Expression | null {
    // An operation runs in an operation environment of its own (rule 8 of
    // `docs/plans/2026-11-09-binding-units-slice-1-spec.md`, see
    // `ce._opensOperation()`).
    if (this.engine._opensOperation(false))
      return this.engine._withOperation(operationInput(this, rules), () =>
        this.replace(rules, options)
      );
    return replace(this, rules, options).at(-1)?.value ?? null;
  }

  subs(
    sub: Substitution,
    options?: { canonical?: CanonicalOptions }
  ): Expression {
    // An operation runs in an operation environment of its own (rule 8 of
    // `docs/plans/2026-11-09-binding-units-slice-1-spec.md`, see
    // `ce._opensOperation()`).
    if (this.engine._opensOperation(false))
      return this.engine._withOperation(substitutionInput(this, sub), () =>
        this.subs(sub, options)
      );
    // A qualified name is a constant of the library or of a module, not the
    // variable of that name.
    if (isQualifiedName(this)) return this;
    // A structural symbol with no requested form keeps the structural form:
    // its replacement is boxed structurally, which keeps the written names
    // (`_structuralForm`).
    if (options?.canonical === undefined && this._structuralForm) {
      if (!Object.hasOwn(sub, this._id) || sub[this._id] === undefined)
        return this;
      return this.engine.expr(sub[this._id], { form: 'structural' });
    }
    const canonical = options?.canonical ?? this.isCanonical;
    // `Object.hasOwn`, not a bare index: a symbol name is arbitrary user text,
    // so a symbol named `constructor` or `toString` would otherwise read the
    // inherited property of a plain object and be replaced by a function.
    if (!Object.hasOwn(sub, this._id) || sub[this._id] === undefined)
      return canonical ? this.canonical : this;

    const form =
      canonical === true
        ? 'canonical'
        : canonical === false
          ? 'raw'
          : canonical;
    return this.engine.expr(sub[this._id], { form });
  }

  get _asCollection(): CollectionHandlers | undefined {
    // A free name answers the collection protocol below through the
    // definition that its name resolves to in the current context
    // (`_resolvedFreeSymbol()`, rule 7 of
    // `docs/plans/2026-11-09-binding-units-slice-1-spec.md`): with `ws`
    // assigned a list after `Map(f, ws)` was boxed, the view has the
    // elements of the list. With no value definition, it answers as a
    // symbol with no definition does.
    if (isValueDef(this._def)) return this._def.value.collection;
    return undefined;
  }

  get isCollection(): boolean {
    if (this._isFreeName)
      return this._resolvedFreeSymbol()?.isCollection ?? false;
    if (this._asCollection?.iterator !== undefined) return true;
    const def = this._def;
    if (def === undefined) return false;
    const key = this._activationKey(def);
    const guard = enterCycleQuery(key, CycleQuery.IsCollection);
    if (guard === CYCLE_DETECTED) return false;
    try {
      return this._value?.isCollection ?? false;
    } finally {
      exitCycleQuery(key, guard);
    }
  }

  get isIndexedCollection(): boolean {
    if (this._isFreeName)
      return this._resolvedFreeSymbol()?.isIndexedCollection ?? false;
    if (this._asCollection?.at !== undefined) return true;
    const def = this._def;
    if (def === undefined) return false;
    const key = this._activationKey(def);
    const guard = enterCycleQuery(key, CycleQuery.IsIndexedCollection);
    if (guard === CYCLE_DETECTED) return false;
    try {
      return this._value?.isIndexedCollection ?? false;
    } finally {
      exitCycleQuery(key, guard);
    }
  }

  get isLazyCollection(): boolean {
    if (this._isFreeName)
      return this._resolvedFreeSymbol()?.isLazyCollection ?? false;
    const def = this._def;
    if (def === undefined) return false;
    const key = this._activationKey(def);
    const guard = enterCycleQuery(key, CycleQuery.IsLazyCollection);
    if (guard === CYCLE_DETECTED) return false;
    try {
      return (
        this._asCollection?.isLazy?.(this._value ?? this) ??
        this._value?.isLazyCollection ??
        false
      );
    } finally {
      exitCycleQuery(key, guard);
    }
  }

  contains(rhs: Expression): boolean | undefined {
    if (this._isFreeName) return this._resolvedFreeSymbol()?.contains(rhs);
    const def = this._def;
    if (def === undefined) return undefined;
    const key = this._activationKey(def);
    const guard = enterCycleQuery(key, CycleQuery.Contains);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      return (
        this._asCollection?.contains?.(this._value ?? this, rhs) ??
        this._value?.contains?.(rhs)
      );
    } finally {
      exitCycleQuery(key, guard);
    }
  }

  // For a non-collection symbol these return `undefined` (the abstract-class
  // contract), not 0 / true — a plain symbol is not an empty collection.
  get count(): number | bigint | undefined {
    // A declared collection type pins the size even with no value to walk
    // (`vector<2>` has 2 elements by declaration), so it is the fallback when
    // neither the collection handlers nor a value can answer. It is only a
    // FALLBACK: a value that disagrees with its declared size is a type error
    // reported elsewhere, and the value is the more specific answer regardless.
    const fromType = typeElementCount(this.type.type);
    if (this._isFreeName) return this._resolvedFreeSymbol()?.count ?? fromType;
    const def = this._def;
    if (def === undefined) return fromType;
    const key = this._activationKey(def);
    const guard = enterCycleQuery(key, CycleQuery.Count);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      const count =
        normalizeCount(this._asCollection?.count(this._value ?? this)) ??
        this._value?.count;
      return count ?? fromType;
    } finally {
      exitCycleQuery(key, guard);
    }
  }

  // A symbol that holds a collection answers from its value (the base
  // getter). A symbol with no collection value answers the shape of its
  // declared type: a valueless `L: vector<2>` promises an indexed
  // collection of 2 elements. A type that the engine inferred from the uses
  // of an undeclared name (`inferredType`) is not a promise, nor is the type
  // of a free name that comes from the requirements of its unit
  // (`hasInferredType()`).
  get staticShape(): StaticShape | undefined {
    if (this.isCollection) return super.staticShape;
    if (hasInferredType(this)) return undefined;
    const t = collectionTypeBesideAbsence(this.type.type);
    return t === undefined ? undefined : staticShapeOfType(t);
  }

  get isEmptyCollection(): boolean | undefined {
    if (this._isFreeName) return this._resolvedFreeSymbol()?.isEmptyCollection;
    const def = this._def;
    if (def === undefined) return undefined;
    const key = this._activationKey(def);
    const guard = enterCycleQuery(key, CycleQuery.IsEmptyCollection);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      // Deliberately NO type-derived fallback here, unlike `count` above: see
      // the note on `_BoxedExpression.isEmptyCollection`. Library operators
      // treat a decided `isFiniteCollection`/`isEmptyCollection` as licence to
      // walk, and a valueless symbol's `each()` yields nothing, so answering
      // from the declared size turns an unresolved operand into a definite
      // empty result.
      const empty =
        this._asCollection?.isEmpty?.(this._value ?? this) ??
        this._value?.isEmptyCollection;
      return empty;
    } finally {
      exitCycleQuery(key, guard);
    }
  }

  get isFiniteCollection(): boolean | undefined {
    if (this._isFreeName) return this._resolvedFreeSymbol()?.isFiniteCollection;
    const def = this._def;
    if (def === undefined) return undefined;
    const key = this._activationKey(def);
    const guard = enterCycleQuery(key, CycleQuery.IsFiniteCollection);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      const finite =
        this._asCollection?.isFinite?.(this._value ?? this) ??
        this._value?.isFiniteCollection;
      return finite;
    } finally {
      exitCycleQuery(key, guard);
    }
  }

  /**
   * A symbol can be walked only through something that holds the elements:
   * its own collection handlers (a built-in set such as `Integers`), or its
   * value. A DECLARED but valueless symbol (`ce.declare('xs', 'list<integer>')`)
   * is the canonical non-enumerable source — its walk yields nothing, and
   * reading that as "empty" is what made `Filter(xs, p)` answer `[]` for a
   * list that a later `xs := [1, 5]` contradicts. Answer a definite `false`
   * so callers stay inert without evaluating.
   *
   * Only the ABSENCE of a value is definite. A symbol that HAS one relays that
   * value's own verdict verbatim, `undefined` included: collapsing it (`?? false`)
   * would report `xs := Characters("aab")` as unwalkable and leave
   * `Filter(xs, p)` inert, where the un-aliased `Filter(Characters("aab"), p)`
   * answers `["a","a"]` — the alias must not change the result.
   */
  get isEnumerableCollection(): boolean | undefined {
    if (this._isFreeName) {
      // With no value definition, `false`, as for a symbol with no
      // definition. Otherwise the answer of the definition, `undefined`
      // included (a `Sort(…)` value is undecided until it is evaluated).
      const resolved = this._resolvedFreeSymbol();
      return resolved === undefined ? false : resolved.isEnumerableCollection;
    }
    const def = this._def;
    if (def === undefined) return false;
    const key = this._activationKey(def);
    const guard = enterCycleQuery(key, CycleQuery.IsEnumerableCollection);
    // Fail closed: a binding that re-enters its own enumerability query
    // cannot be walked to a conclusion either.
    if (guard === CYCLE_DETECTED) return false;
    try {
      const handlers = this._asCollection;
      if (handlers !== undefined) {
        // A declared handler owns all three states (see `BoxedFunction`).
        if (handlers.isEnumerable === undefined) return true;
        return handlers.isEnumerable(this._value ?? this);
      }
      const value = this._value;
      if (value === undefined) return false;
      return value.isEnumerableCollection;
    } finally {
      exitCycleQuery(key, guard);
    }
  }

  /**
   * The value that `each()` and `at()` read, when it is a lazy collection
   * and this symbol has no collection handlers of its own: the
   * asynchronous walk of a reader reads that value with its own walk
   * (`eachSteps()` and `atSteps()`, `boxed-function.ts`; section 3 of
   * `docs/plans/2026-10-31-ce111-4-async-lazy-iterator.md`). `undefined`
   * otherwise: the symbol is then read with `each()` and `at()`.
   *
   * @internal
   */
  _lazyCollectionValue(): Expression | undefined {
    if (this._isFreeName)
      return this._resolvedFreeSymbol()?._lazyCollectionValue();
    if (this._def === undefined || this._asCollection !== undefined)
      return undefined;
    const value = this._value;
    return isFunction(value) && value.isLazyCollection ? value : undefined;
  }

  each(): Generator<Expression> {
    if (this._isFreeName)
      return this._resolvedFreeSymbol()?.each() ?? (function* () {})();
    // The guard spans this method's SYNCHRONOUS body only — that is where the
    // delegation to another symbol's `each()` happens, so it is enough to
    // break a cycle — and not the consumption of the returned generator, which
    // would otherwise stay "in progress" for as long as the caller holds it.
    const def = this._def;
    if (def === undefined) return (function* () {})();
    const key = this._activationKey(def);
    const guard = enterCycleQuery(key, CycleQuery.Each);
    if (guard === CYCLE_DETECTED) return (function* () {})();
    try {
      return this._each();
    } finally {
      exitCycleQuery(key, guard);
    }
  }

  private _each(): Generator<Expression> {
    const iter = this._asCollection?.iterator?.(this._value ?? this);
    if (iter) {
      const engine = this.engine;
      return (function* () {
        let result = iter.next();
        let i = 0;
        while (!result.done) {
          // Enumeration can be unbounded: respect the evaluation deadline.
          if ((++i & 0xff) === 0) checkDeadline(engine._deadlineFrame);
          yield result.value;
          result = iter.next();
        }
      })();
    }
    const value = this._value;
    return value?.each() ?? (function* () {})();
  }

  at(index: number): Expression | undefined {
    if (this._isFreeName) return this._resolvedFreeSymbol()?.at(index);
    const def = this._def;
    if (def === undefined) return undefined;
    const guard = enterCycleDepthQuery(def, CycleDepthQuery.At);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      return this._at(index);
    } finally {
      exitCycleDepthQuery(def, CycleDepthQuery.At, guard);
    }
  }

  private _at(index: number): Expression | undefined {
    // When dispatching to a value-def's own collection handler, centralize
    // negative-index normalization (mirroring `BoxedFunction.at`): the handler
    // gets a 1-based positive index. The `_value.at` fallback is left to
    // normalize itself (it dispatches to another expression's `at`).
    const handler = this._asCollection?.at;
    if (handler) {
      const target = this._value ?? this;
      if (index < 0) {
        if (this.isFiniteCollection !== true) return this._value?.at?.(index);
        const count = smallCount(this);
        if (count !== undefined && Number.isFinite(count)) {
          const normalized = count + 1 + index;
          if (normalized >= 1) {
            const result = handler(target, normalized);
            if (result !== undefined) return result;
          }
          return this._value?.at?.(index);
        }
        return this._value?.at?.(index);
      }
      const result = handler(target, index);
      if (result !== undefined) return result;
    }
    const value = this._value;
    return value?.at?.(index);
  }

  get(index: Expression | string): Expression | undefined {
    if (this._isFreeName) return this._resolvedFreeSymbol()?.get(index);
    const def = this._def;
    if (def === undefined) return undefined;
    const key = this._activationKey(def);
    const guard = enterCycleQuery(key, CycleQuery.Get);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      return this._value?.get?.(index);
    } finally {
      exitCycleQuery(key, guard);
    }
  }

  indexWhere(predicate: (element: Expression) => boolean): number | undefined {
    if (this._isFreeName)
      return this._resolvedFreeSymbol()?.indexWhere(predicate);
    const def = this._def;
    if (def === undefined) return undefined;
    const key = this._activationKey(def);
    const guard = enterCycleQuery(key, CycleQuery.IndexWhere);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      if (this._asCollection?.indexWhere)
        return this._asCollection.indexWhere(this._value ?? this, predicate);
      return this._value?.indexWhere(predicate);
    } finally {
      exitCycleQuery(key, guard);
    }
  }

  subsetOf(rhs: Expression, strict: boolean): boolean | undefined {
    if (this._isFreeName)
      return this._resolvedFreeSymbol()?.subsetOf(rhs, strict);
    // No definition, or a self-referential query: undecided rather than `no`
    // — an undeclared symbol may still be assigned a collection later.
    const def = this._def;
    if (def === undefined) return undefined;
    const key = this._activationKey(def);
    const guard = enterCycleQuery(key, CycleQuery.SubsetOf);
    if (guard === CYCLE_DETECTED) return undefined;
    try {
      return (
        this._asCollection?.subsetOf?.(this._value ?? this, rhs, strict) ??
        this._value?.subsetOf?.(rhs, strict)
      );
    } finally {
      exitCycleQuery(key, guard);
    }
  }
}

// A dereference chain travels with context frames, so asynchronous siblings
// and unrelated evaluations do not share the synchronous cycle flags. A read
// is a cycle of an enclosing read of the same `definition` in the same
// activation (`activation`, the activation key of `_activationKey()`): two
// applications of one literal share the definition of a parameter, and a
// read of the parameter in one of them is not a cycle of a read in the
// other (`id(id(x + 1))` with `hold id(e) = e`). The activation key alone is
// not enough: it is the record of a whole call, which all the parameters
// and locals of the call share.
type AsyncDereference = {
  definition: BoxedDefinition | undefined;
  activation: object;
  parent: AsyncDereference | undefined;
  cyclic?: boolean;
  abandoned?: boolean;
};
const asyncDereferences = new WeakMap<
  ComputeEngine['_evalContextStack'][number],
  AsyncDereference
>();
